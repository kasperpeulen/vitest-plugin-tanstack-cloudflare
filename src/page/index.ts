import "./platform.ts";
import type { Locator } from "@kasperpeulen/dom-locators";
import { backgroundWork, resetBindings } from "../cloudflare/workers.ts";
import { sendRequest } from "./app-requests.ts";
import { closeContext, openContext, replaceContext } from "./browser-context.ts";
import { leavePage, openPage } from "./page.ts";
import { registry } from "./registry.ts";

export { page, type Locator } from "@kasperpeulen/dom-locators";
export { runDurableObjectAlarm } from "../cloudflare/durable-objects.ts";
export { snapshot } from "../cloudflare/workers.ts";
export type { D1Database as LocalD1Database, WriteWatcher } from "../cloudflare/d1.ts";
export type { ColumnOrigin, TableWrites, WrittenRow, WrittenValue } from "../cloudflare/sqlite.ts";

export interface RenderServerOptions {
  /** The URL to open. Defaults to `/`. */
  url?: string;
  /**
   * Headers for the requests of the browser to the app, next to the ones a
   * browser sends, until the test opens something else, or ends. A `cookie`
   * header sets those cookies for the app, as a `Set-Cookie` would.
   */
  headers?: HeadersInit;
  /**
   * Whether the server renders the HTML of the page, which the app then
   * hydrates. Defaults to `true`, and to `false` with the speed feature
   * `keepApp`, on in fast mode.
   */
  ssr?: boolean;
}

export interface RenderServerResult {
  /** The answer of the server for the page, after its redirects. None without HTML of the server. */
  response: Response | undefined;
  /** Leaves the page. The cookies and the storage stay until the test ends. */
  unmount(): Promise<void>;
}

/**
 * Opens a page of the app, as a browser does: it asks the Worker for the
 * document, shows its HTML, and runs the app's client entry, which hydrates
 * it. From there the app's own router is in charge.
 *
 * Resolves once the page has rendered.
 */
export async function renderServer(options: RenderServerOptions = {}): Promise<RenderServerResult> {
  const { store } = openContext();
  const headers = new Headers(options.headers);
  const cookie = headers.get("cookie");
  headers.delete("cookie");
  if (cookie !== null) store.seed(cookie);
  store.headers = headers;
  const url = new URL(options.url ?? "/", window.location.origin);
  const ssr = options.ssr ?? !registry.speedFeatures.keepApp;
  const response = await openPage({ url, headers, ssr }, store);
  return { response, unmount: leavePage };
}

/**
 * Sends a request to the Worker of the app, like `fetch` from a page would,
 * with the app's cookies. Use it to assert on a response itself: its status,
 * its headers, `Set-Cookie` included, or its body.
 */
export function handleRequest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new registry.Request(
    typeof input === "string" ? new URL(input, window.location.href) : input,
    init,
  );
  return sendRequest(request, {
    from: openContext().store,
    credentials: request.credentials !== "omit",
  });
}

/**
 * Another visitor: leaves the page, and opens a browser context without
 * cookies and with an empty storage. The databases and other bindings stay, and
 * so does a spy on `fetch`.
 */
export async function newBrowserContext(): Promise<void> {
  await leavePage();
  replaceContext();
}

/**
 * The screenshots after this test show only this part of the page it leaves
 * open, on each viewport. For a test of one thing on a long page. A function is
 * for a part that no locator finds. Both look when the screenshot is made, so
 * the page may still render again. Without `screenshots()` it does nothing.
 */
export function screenshotOf(part: Locator | (() => Element)): void {
  registry.screenshotOf = typeof part === "function" ? part : () => part.element();
}

/** What the plugin does after every test: leaves the page and the browser context, and resets the bindings. */
export async function cleanup(): Promise<void> {
  await leavePage();
  await backgroundWork();
  closeContext();
  resetBindings();
  registry.screenshotOf = undefined;
}
