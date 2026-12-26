// What the tab and the dev server agree on for the requests of elements.

export const streamPath = "/__tanstack_cloudflare/requests";
/** Where the browser asks again for what it still waits for. */
export const waitPath = "/__tanstack_cloudflare/wait";
/** What the tab answers, over its WebSocket: the elements that wait can have every connection. */
export const answerEvent = "tanstack-cloudflare:answer";
export type ElementAnswer = {
  tab: string;
  /** Of the request. */
  of: string;
  status: number;
  headers: Record<string, string>;
  /** In base64. */
  body: string;
};
/** Says which tab a request is of, and which browser context there: `<tab>.<context>`. */
export const tabCookie = "__tanstack_cloudflare_tab";

/** Whether the dev server answers a path: with a module, a file of `sources`, or for Vitest. */
export const isOfDevServer = (pathname: string, sources: string): boolean =>
  pathname.startsWith(`/${sources}/`) ||
  /^\/(@(vite|id|fs|react|tanstack)|node_modules\/|__vitest|__tanstack_cloudflare\/)/.test(
    pathname,
  );
