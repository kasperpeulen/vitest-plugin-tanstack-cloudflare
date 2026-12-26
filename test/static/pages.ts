import { chromium, webkit, type Page } from "playwright";
import type { ExpectStatic } from "vitest";

// The pages of the test app that run without Vitest, as files and on a dev server.

declare global {
  /** Of ../app/story.ts. */
  var story: {
    /** The HTML of the server. */
    opened: Promise<string>;
    /** Opens another one in the same document. */
    open(url: string, width: string): Promise<string>;
    handleRequest(url: string, init?: RequestInit): Promise<Response>;
  };
  /** Of ../app/component.ts. */
  var component: {
    show(): { width: string; height: string };
    open(url: string): Promise<void>;
    close(): Promise<void>;
  };
}

/** A server of Playwright for a system that has no WebKit: `playwright run-server`. */
const server = process.env.WEBKIT_SERVER;
export const browsers = {
  chromium: () => chromium.launch(),
  webkit: () => (server ? webkit.connect(server) : webkit.launch()),
};

/** A component has the CSS that component.ts imports for it. A page of the app has only its own. */
export async function hasCssOfComponent(page: Page, expect: ExpectStatic): Promise<void> {
  await page.waitForFunction(() => globalThis.component);
  const css = () => page.evaluate(() => component.show());
  await expect.poll(css, { timeout: 10_000 }).toEqual({ width: "123px", height: "45px" });
  await page.evaluate(() => component.open("/"));
  expect((await css()).width).not.toBe("123px");
  expect((await css()).height).not.toBe("45px");
  // Which has the same stylesheet.
  await page.evaluate(() => component.open("/styled"));
  await expect.poll(css, { timeout: 10_000 }).toMatchObject({ width: "123px", height: "10px" });
  await page.evaluate(() => component.close());
  await expect.poll(css, { timeout: 10_000 }).toEqual({ width: "123px", height: "45px" });
}
