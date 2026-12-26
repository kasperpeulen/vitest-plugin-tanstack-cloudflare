// What the tab and the dev server agree on for the requests of elements.

export const streamPath = "/__tanstack_cloudflare/requests";
export const answerPath = "/__tanstack_cloudflare/answer";
/** Says which tab a request is of: each has a browser context, and so cookies, of its own. */
export const tabCookie = "__tanstack_cloudflare_tab";

/** Whether the dev server answers a path: with a module, a file of `sources`, or for Vitest. */
export const isOfDevServer = (pathname: string, sources: string): boolean =>
  pathname.startsWith(`/${sources}/`) ||
  /^\/(@(vite|id|fs|react|tanstack)|node_modules\/|__vitest|__tanstack_cloudflare\/)/.test(
    pathname,
  );
