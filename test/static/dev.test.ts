import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { createServer, type ViteDevServer, type WebSocketClient } from "vite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { browsers, hasCssOfComponent } from "./pages.ts";

// The same pages without Vitest on a dev server, as Turbobook has them while you work.

const join = "tanstack-cloudflare:join";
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
    let socket: WebSocketClient["socket"] | undefined;
    const joined = (_: unknown, client: WebSocketClient) => void (socket = client.socket);
    server.ws.on(join, joined);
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
    server.ws.off(join, joined);
    socket!.close();
    await expect.poll(ask).toBe(0);
    await expect.poll(ask, patient).toBe(30);
    await page.close();
  });

  test("starts when its connection closes at once", async () => {
    const close = (_: unknown, client: WebSocketClient) => {
      server.ws.off(join, close);
      client.socket.close();
    };
    server.ws.on(join, close);
    const page = await browser.newPage();
    await page.goto(`${origin}/story.html?url=/people&width=30`);
    await page.getByAltText("A photo in R2").waitFor();
    await page.close();
  });

  test("lets go of CSS that its module no longer imports, also behind the app", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/component.html`);
    await page.waitForFunction(() => globalThis.component);
    const css = () => page.evaluate(() => component.show());
    await expect.poll(css, patient).toEqual({ width: "123px", height: "45px" });
    await page.evaluate(() => component.open("/"));
    // As Vite does once the file is saved.
    server.ws.send({ type: "prune", paths: ["/src/box.css?tanstack-cloudflare-page"] });
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await page.evaluate(() => component.close());
    const { width, height } = await css();
    expect(width).not.toBe("123px");
    expect(height).toBe("45px");
    await page.close();
  });

  test("has the CSS that the page imports itself, except in the app", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/component.html`);
    await hasCssOfComponent(page, expect);
    await page.close();
  });
});
