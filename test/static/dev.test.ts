import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { browsers, hasCssOfComponent } from "./pages.ts";

// The same pages without Vitest on a dev server, as Turbobook has them while you work.

const configFile = fileURLToPath(new URL("vite.config.ts", import.meta.url));

/** The first page waits for Vite to bundle the dependencies. */
const patient = { timeout: 10_000 };

let server: ViteDevServer;
let origin: string;
beforeAll(async () => {
  server = await createServer({ configFile, logLevel: "error", server: { port: 0 } });
  await server.listen();
  const { port } = server.httpServer!.address() as { port: number };
  origin = `http://localhost:${port}`;
});
afterAll(() => server.close());

describe.each(["chromium", "webkit"] as const)("in %s", (name) => {
  let browser: Browser;
  beforeAll(async () => void (browser = await browsers[name]()));
  afterAll(() => browser.close());

  const imagesOf = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll("iframe")].map((frame) => {
        const image = frame.contentDocument!.querySelector("[alt='A photo in R2']");
        return (image as HTMLImageElement | null)?.naturalWidth;
      }),
    );

  test("has more frames than a browser has connections, whose elements the Worker answers", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/dot.svg`);
    await page.goto(`${origin}/component.html`);
    const widths = [30, 40, 50, 60, 70, 80, 90, 100];
    // WebKit has the frames of a page share an image of one URL.
    const shown = name === "webkit" ? widths.map(() => widths[0]) : widths;
    // One after another: they share the cookie that says whose element asks.
    for (const [i, width] of widths.entries()) {
      await page.evaluate((width) => {
        const frame = document.body.appendChild(document.createElement("iframe"));
        frame.src = `/story.html?url=/people&width=${width}`;
      }, width);
      await expect.poll(() => imagesOf(page), patient).toEqual(shown.slice(0, i + 1));
    }
    // And there is a connection left.
    expect(await page.evaluate(async () => (await fetch("/dot.svg")).status)).toBe(200);
    await page.close();
  });

  test("lets go of a page that is closed", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/story.html?url=/people&width=30`);
    await page.getByAltText("A photo in R2").waitFor();
    // Has the cookie of the story, whose Worker is gone: the dev server answers.
    await page.goto(`${origin}/dot.svg`);
    const answered = page.waitForResponse(`${origin}/media/photo`);
    await page.evaluate(() => void (new Image().src = "/media/photo"));
    expect((await answered).status()).not.toBe(307);
    await page.close();
  });

  test("answers again after its connection closed", async () => {
    let socket: { close(): void } | undefined;
    server.ws.on("tanstack-cloudflare:join", (_, client) => void (socket = client.socket));
    const page = await browser.newPage();
    await page.goto(`${origin}/story.html?url=/people&width=30`);
    await page.getByAltText("A photo in R2").waitFor();
    const ask = () =>
      page.evaluate(async () => {
        const image = new Image();
        image.src = `/media/photo?${Math.random()}`;
        await image.decode().catch(() => {});
        return image.naturalWidth;
      });
    expect(await ask()).toBe(30);
    socket!.close();
    await expect.poll(ask).toBe(0);
    await expect.poll(ask, patient).toBe(30);
    await page.close();
  });

  test("has the CSS that the page imports itself, except in the app", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/component.html`);
    await hasCssOfComponent(page);
    await page.close();
  });

  test("has what nodejs_compat has of node:async_hooks", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/story.html`);
    await page.waitForFunction(() => globalThis.story?.opened);
    const answer = await page.evaluate(async () => {
      const response = await story.handleRequest("/api/builtin?kept");
      return response.json() as Promise<unknown>;
    });
    expect(answer).toEqual(["?kept", true]);
    await page.close();
  });
});
