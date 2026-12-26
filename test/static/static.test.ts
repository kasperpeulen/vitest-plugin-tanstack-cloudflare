import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { createBuilder, preview, type PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, test as base } from "vitest";
import { browsers, hasCssOfComponent } from "./pages.ts";

// A page that runs the app, built to files and served as files: by Vite's own
// build, and by a host that builds its pages itself, as Turbobook does.

const configFile = fileURLToPath(new URL("vite.config.ts", import.meta.url));

describe.each(["production", "host"])("built in mode %s", (mode) => {
  let files: PreviewServer;
  let origin: string;
  beforeAll(async () => {
    const builder = await createBuilder({ configFile, mode, logLevel: "error" });
    await builder.buildApp();
    const { root, build } = builder.config;
    // No page for a path without a file, as `mpa`: only the app has those.
    files = await preview({
      configFile: false,
      root,
      build: { outDir: build.outDir },
      appType: "mpa",
      logLevel: "error",
      preview: { port: 0 },
    });
    const { port } = files.httpServer.address() as { port: number };
    origin = `http://localhost:${port}`;
  });
  afterAll(() => files.close());

  describe.each(["chromium", "webkit"] as const)("in %s", { concurrent: true }, (name) => {
    let browser: Browser;
    beforeAll(async () => void (browser = await browsers[name]()));
    afterAll(() => browser.close());

    const test = base.extend<{
      open: (url: string, width?: number, opener?: Page) => Promise<Page>;
    }>({
      /** Opens the story, and fails the test for an error in it. */
      open: async ({}, use) => {
        const pages: Page[] = [];
        const errors: string[] = [];
        await use(async (url, width = 20, opener) => {
          const context = opener?.context() ?? (await browser.newContext());
          const page = await context.newPage();
          pages.push(page);
          page.on("pageerror", (error) => errors.push(String(error)));
          page.on("console", (message) => {
            if (message.type() === "log") return;
            // Advice of WebKit for a page that is open for some seconds, as on a slow computer.
            const unused = message.text().includes("was preloaded using link preload but not used");
            if (name === "webkit" && message.type() === "warning" && unused) return;
            errors.push(`${message.text()} ${message.location().url}`);
          });
          const query = new URLSearchParams({ url, width: String(width) });
          await page.goto(`${origin}/story.html?${query}`);
          await page.waitForFunction(() => globalThis.story?.opened);
          return page;
        });
        for (const page of pages) await page.context().close();
        expect(errors).toEqual([]);
      },
    });
    const widthOf = (page: Page, alt: string) =>
      page.getByAltText(alt).evaluate((image: HTMLImageElement) => image.naturalWidth);

    test("shows a page of the server, which the browser hydrates", async ({ open, expect }) => {
      const page = await open("/people");
      const html = await page.evaluate(() => story.opened);
      expect(html).toContain("<li>Ada</li>");
      await page.getByLabel("Name").fill("Grace");
      await page.getByRole("button", { name: "Add" }).click();
      await page.getByText("Grace").waitFor();
      expect(new URL(page.url()).pathname).toBe("/people");
      expect(await page.evaluate(() => document.cookie)).toBe("added=Grace");
      const names = await page.evaluate(async () => {
        const response = await story.handleRequest("/api/headers");
        return (await response.json()) as { cookie: string };
      });
      expect(names.cookie).toBe("added=Grace");
    });

    test("goes to another page with the router, and with a page load", async ({ open }) => {
      const page = await open("/");
      await page.getByRole("link", { name: "People" }).click();
      await page.getByRole("heading", { name: "People" }).waitFor();
      await page.evaluate(() => location.assign("/form"));
      await page.getByRole("link", { name: "Hard link" }).click();
      await page.getByRole("heading", { name: "Styled" }).waitFor();
    });

    test("has all code of the Worker with the first page", async ({ open, expect }) => {
      const page = await open("/");
      const scripts: string[] = [];
      page.on("request", (request) => {
        if (request.resourceType() === "script") scripts.push(request.url());
      });
      // Routes that the Worker imports once a page asks for them.
      for (const url of ["/people", "/styled", "/form"]) {
        await page.evaluate((url) => story.open(url, "20"), url);
        expect(new URL(page.url()).pathname).toBe(url);
      }
      const late = await page.evaluate(async () => {
        const response = await story.handleRequest("/api/late");
        return response.json() as Promise<unknown>;
      });
      expect(late).toEqual({ late: "late" });
      expect(scripts).toEqual([]);
    });

    test("has the CSS of the app's entries, and of the page", async ({ open, expect }) => {
      const page = await open("/");
      const rootCss = () =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--root-css"),
        );
      await page.getByRole("link", { name: "Styled" }).click();
      const box = page.getByTestId("box");
      await box.waitFor();
      expect(await rootCss()).toBe("loaded");
      expect(await box.evaluate((it) => getComputedStyle(it).width)).toBe("123px");
    });

    test("has the CSS that the page imports itself, except in the app", async ({ expect }) => {
      const page = await browser.newPage();
      await page.goto(`${origin}/component.html`);
      await hasCssOfComponent(page, expect);
      await page.close();
    });

    test("has what nodejs_compat has of node:async_hooks", async ({ open, expect }) => {
      const page = await open("/");
      const answer = await page.evaluate(async () => {
        const response = await story.handleRequest("/api/builtin?kept");
        return response.json() as Promise<unknown>;
      });
      expect(answer).toEqual(["?kept", true]);
    });

    test("has the Worker answer an <img>, and not a file of the build", async ({
      open,
      expect,
    }) => {
      const page = await open("/people", 33);
      await expect.poll(() => widthOf(page, "A photo in R2")).toBe(33);
      await expect.poll(() => widthOf(page, "Logo")).toBe(44);
      const dot = await page.evaluate(async () => {
        const image = document.body.appendChild(new Image());
        image.src = "/dot.svg";
        await image.decode();
        return image.naturalWidth;
      });
      expect(dot).toBeGreaterThan(0);
    });

    test("asks the page that has the <img>, also with two at once", async ({ open, expect }) => {
      const first = await open("/people", 50);
      const second = await open("/people", 60, first);
      await expect.poll(() => widthOf(second, "A photo in R2")).toBe(60);
      await expect.poll(() => widthOf(first, "A photo in R2")).toBe(50);
    });

    test("shows each frame of a page its own image at one URL", async ({ open, expect }) => {
      const page = await open("/");
      const widths = [40, 50, 60];
      const seen = () =>
        page.evaluate(() =>
          [...document.querySelectorAll("iframe")].map((frame) => {
            const image = frame.contentDocument!.querySelector("[alt='A photo in R2']");
            return (image as HTMLImageElement | null)?.naturalWidth;
          }),
        );
      // One after another: WebKit has frames that ask at the same time wait for one answer.
      for (const [i, width] of widths.entries()) {
        await page.evaluate((width) => {
          const frame = document.body.appendChild(document.createElement("iframe"));
          frame.src = `/story.html?url=/people&width=${width}`;
        }, width);
        await expect.poll(seen).toEqual(widths.slice(0, i + 1));
      }
    });

    test("asks again for the next story in the same document", async ({ open, expect }) => {
      const page = await open("/people", 50);
      await expect.poll(() => widthOf(page, "A photo in R2")).toBe(50);
      for (const width of ["60", "70"]) {
        await page.evaluate((width) => story.open("/people", width), width);
        await expect.poll(() => widthOf(page, "A photo in R2")).toBe(Number(width));
      }
    });

    test("asks again for the next document in the same tab", async ({ open, expect }) => {
      const page = await open("/people", 50);
      await expect.poll(() => widthOf(page, "A photo in R2")).toBe(50);
      await page.goto(new URL("/story.html?url=/people&width=60", page.url()).href);
      await page.getByRole("heading", { name: "People" }).waitFor();
      await expect.poll(() => widthOf(page, "A photo in R2")).toBe(60);
    });

    test("answers a player that asks for a part of a file", async ({ open, expect }) => {
      const page = await open("/");
      const { duration, range, status } = await page.evaluate(async () => {
        await story.opened;
        let range = "";
        navigator.serviceWorker.addEventListener("message", ({ data }) => {
          range ||= (data as { headers: { range: string } }).headers.range;
        });
        const audio = document.body.appendChild(document.createElement("audio"));
        const loaded = new Promise((resolve, reject) => {
          audio.onloadedmetadata = resolve;
          audio.onerror = () => reject(new Error(audio.error!.message));
        });
        audio.preload = "auto";
        audio.src = "/media/silence.wav";
        await loaded;
        const headers = range ? { range } : undefined;
        const { status } = await story.handleRequest(audio.src, { headers });
        return { duration: audio.duration, range, status };
      });
      expect(duration).toBe(1);
      // Safari does too, but not the WebKit that Playwright has on Linux.
      if (name !== "chromium") return;
      expect(range).toMatch(/^bytes=0-/);
      expect(status).toBe(206);
    });
  });
});
