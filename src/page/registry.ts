import type { SpeedFeatures } from "../plugin/mode.ts";

// The page has two module graphs of the app with one `window`: the server's,
// with the test files, and the browser's. What crosses between them is here,
// on a global that both read. After registry.ts of e2e-stories.

/** The page of the app that is open, as its browser code sees it. */
export interface OpenPage {
  /** Whether the document has HTML of the server, which the app hydrates. */
  readonly hydrates: boolean;
}

export interface Registry {
  /** A `Request` and `Response` that keep the headers a browser drops. */
  Request: typeof Request;
  Response: typeof Response;
  /** The `fetch` of the server's code, which calls `serverFetch` of browser-context.ts. */
  fetch: typeof fetch;
  serverFetch: typeof fetch;
  /** What the server's async functions are compiled to call: see asyncFunctions() of the plugin. */
  asyncFunctionHooks: unknown;
  speedFeatures: SpeedFeatures;
  page: OpenPage | undefined;
  /** Loads the fonts of the CSS that is there, before the app renders. Only with screenshots. */
  loadFonts?: () => Promise<void>;
  /** Finds what the screenshots of this test show, when that is not the whole page. */
  screenshotOf?: (() => Element) | undefined;
}

export const registryGlobal = "__tanstack_cloudflare__";

export const registry = ((globalThis as { [registryGlobal]?: Registry })[registryGlobal] ??=
  {} as Registry);
