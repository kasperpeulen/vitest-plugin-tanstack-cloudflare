/// <reference path="./virtual.d.ts" />
import { build, publicFiles, sources } from "virtual:tanstack-cloudflare/files";
import { isOfDevServer } from "./element-protocol.ts";
import { PageStore } from "./page-store.ts";
import { registry } from "./registry.ts";
import { handleByWorker } from "./server.ts";

// The tab's requests to the app: which ones are the app's, and what a browser
// does around them. After app-requests.ts of e2e-stories.

/** The page's own `fetch`: for the dev server, and for other origins. */
export const nativeFetch: typeof fetch = globalThis.fetch.bind(globalThis);

/**
 * Whether the app's Worker answers `url`, and not another origin, or what the
 * app's origin has too: the dev server, or the files of a static build.
 */
export function isAppUrl(url: URL): boolean {
  if (url.host !== window.location.host || !/^(http|ws)s?:$/.test(url.protocol)) return false;
  const isFile = build
    ? url.pathname.startsWith(build.assets)
    : isOfDevServer(url.pathname, sources);
  return !isFile && !publicFiles.includes(decoded(url.pathname));
}

/** `pathname` as the name of a file. One like `/100%` is of none. */
function decoded(pathname: string): string {
  try {
    return decodeURI(pathname);
  } catch {
    return pathname;
  }
}

// A page of another origin is not the app's: a browser would leave the app for
// it, and this document has the test to keep.
export function leftTheApp(url: URL): Error {
  return new Error(
    `vitest-plugin-tanstack-cloudflare: the app navigated to another origin: ${url.href}. ` +
      `A browser would leave the app for it, which a test cannot do.`,
  );
}

type Sending = {
  /** The store of the browser: the headers and cookies it sends, and where those it gets go. */
  from: PageStore;
  /** Not with `credentials: "omit"`. */
  credentials?: boolean;
  /** A page load: what the browser says of it, and it cannot leave the app. */
  navigation?: boolean;
};

// What a browser adds to a request for the app's origin.
function browserHeaders(
  sent: Headers,
  url: URL,
  method: string,
  { from, credentials = true, navigation = false }: Sending,
): Headers {
  const headers = new Headers(sent);
  const add = (name: string, value: string) => headers.has(name) || headers.set(name, value);
  from.headers.forEach((value, name) => add(name, value));
  add("host", url.host);
  add("accept", navigation ? "text/html" : "*/*");
  add("accept-language", navigator.languages.join(","));
  add("user-agent", navigator.userAgent);
  add("referer", window.location.href);
  add("sec-fetch-site", "same-origin");
  add("sec-fetch-mode", navigation ? "navigate" : "cors");
  add("sec-fetch-dest", navigation ? "document" : "empty");
  if (method !== "GET" && method !== "HEAD") add("origin", url.origin);
  if (credentials) {
    const cookie = from.cookieHeader(url.pathname);
    if (cookie) add("cookie", cookie);
  }
  return headers;
}

const redirects = new Set([301, 302, 303, 307, 308]);

/**
 * The network between the browser and the Worker: sends the cookies, stores
 * the ones that come back, and follows redirects.
 */
export async function sendRequest(request: Request, sending: Sending): Promise<Response> {
  const { from, credentials = true, navigation = false } = sending;
  let url = new URL(request.url);
  let { method } = request;
  let sent = new Headers(request.headers);
  // Read once: a 307 or 308 sends the body again.
  let body = request.body ? new Uint8Array(await request.arrayBuffer()) : null;
  let redirected = false;

  for (let count = 0; ; count++) {
    // A redirect to another origin, or a file of `public/`.
    const elsewhere = url.origin !== window.location.origin;
    if (elsewhere ? redirected : !isAppUrl(url)) {
      if (elsewhere && navigation) throw leftTheApp(url);
      if (elsewhere) sent.delete("authorization");
      return nativeFetch(url, { method, headers: sent, body, signal: request.signal });
    }
    const headers = browserHeaders(sent, url, method, sending);
    const response = await unlessAborted(
      handleByWorker(new registry.Request(url, { method, headers, body, signal: request.signal })),
      request.signal,
    );
    if (credentials) from.receive(response.headers.getSetCookie(), url.pathname);

    const location = redirects.has(response.status) ? response.headers.get("location") : null;
    if (location === null || request.redirect === "manual") {
      return withProperties(response, { url: url.href, redirected });
    }
    if (request.redirect === "error" || count === 20) throw new TypeError("Failed to fetch");
    url = new URL(location, url);
    // As in `fetch`: a 301 or 302 turns a POST into a GET, a 303 anything but
    // a GET or HEAD. The headers of a body go with the body.
    const { status } = response;
    if (
      ((status === 301 || status === 302) && method === "POST") ||
      (status === 303 && method !== "GET" && method !== "HEAD")
    ) {
      method = "GET";
      body = null;
      for (const name of ["encoding", "language", "location", "type"]) {
        sent.delete(`content-${name}`);
      }
    }
    redirected = true;
  }
}

/** What only the browser can say of a response, also of its clones. */
function withProperties(response: Response, properties: Partial<Response>): Response {
  const clone = response.clone.bind(response);
  const all = { ...properties, clone: () => withProperties(clone(), properties) };
  for (const [name, value] of Object.entries(all)) Object.defineProperty(response, name, { value });
  return response;
}

// As with `fetch`, what waits on a signal rejects as soon as it aborts.
function unlessAborted(answer: Promise<Response>, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      reject(signal.reason as Error);
      answer.then((late) => late.body?.cancel()).catch(() => {});
    };
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/** The browser's `fetch` while a browser context of the app is open. */
export function pageFetch(store: () => PageStore): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, window.location.href);
    if (!isAppUrl(url)) return nativeFetch(input, init);
    // The browser's `Request`, which drops a `cookie` header, as in a browser.
    const request = new Request(input, init);
    const response = await sendRequest(request, {
      from: store(),
      credentials: request.credentials !== "omit",
    });
    // Nor what a redirect is that it does not follow.
    if (request.redirect === "manual" && redirects.has(response.status)) {
      return withProperties(Response.error(), { type: "opaqueredirect", url: request.url });
    }
    // A browser never shows a script the `Set-Cookie` headers.
    if (response.headers.has("set-cookie")) response.headers.delete("set-cookie");
    return response;
  };
}
