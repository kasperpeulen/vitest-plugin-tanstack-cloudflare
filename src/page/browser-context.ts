import { connectWebSockets } from "../cloudflare/web-sockets.ts";
import { isAppUrl, nativeFetch, pageFetch } from "./app-requests.ts";
import { tabCookie } from "./element-protocol.ts";
import { followNavigation } from "./document-loads.ts";
import { PageStore } from "./page-store.ts";
import { registry } from "./registry.ts";
import { handleByWorker } from "./server.ts";
import { PageStorage, storageOf } from "./storage.ts";

// The document's cookies, storage, requests and navigations as the app sees
// them, between `newBrowserContext()` and `cleanup()`; outside, the browser's
// own. A browser gives a page the cookie jar and the storage of its origin,
// which Vitest's own pages share. A browser context of the app has its own,
// like a new one of Playwright. After browser-context.ts of e2e-stories.

/** This tab, for the dev server. */
export const tab = crypto.randomUUID();
let contexts = 0;

export class BrowserContext {
  readonly id = String(++contexts);
  readonly store = new PageStore();
  readonly storage = new PageStorage();
}

let opened: BrowserContext | undefined;
const context = () => {
  if (!opened) throw new Error("vitest-plugin-tanstack-cloudflare: no browser context is open.");
  return opened;
};

const contextFetch = pageFetch(() => context().store);
const webSocket = connectWebSockets(
  isAppUrl,
  (request) => handleByWorker(request),
  (url) => {
    const { store } = context();
    const headers = new Headers(store.headers);
    headers.set("host", url.host);
    headers.set("origin", window.location.origin);
    const cookie = store.cookieHeader(url.pathname);
    if (cookie) headers.set("cookie", cookie);
    return headers;
  },
);

type Binding = { target: object; name: string; own: PropertyDescriptor };
const value = (value: unknown) => ({
  configurable: true,
  enumerable: true,
  writable: true,
  value,
});
const localStorage = storageOf(() => context().storage.localStorage);
const sessionStorage = storageOf(() => context().storage.sessionStorage);

const bindings: Binding[] = [
  { target: window, name: "fetch", own: value(contextFetch) },
  { target: window, name: "WebSocket", own: value(webSocket) },
  // A script of the page reads and writes the app's cookies with
  // `document.cookie`, as in a browser, where it is a view of the cookie jar.
  {
    target: document,
    name: "cookie",
    own: {
      configurable: true,
      get: () => context().store.documentCookie(registry.page ? location.pathname : "/"),
      // Without a page of the app, the URL is the test runner's.
      set: (cookie: unknown) =>
        context().store.write(String(cookie), registry.page ? location.pathname : "/"),
    },
  },
  { target: window, name: "localStorage", own: { configurable: true, get: () => localStorage } },
  {
    target: window,
    name: "sessionStorage",
    own: { configurable: true, get: () => sessionStorage },
  },
];
const saved = new Map<Binding, PropertyDescriptor | undefined>();

const nativeCookie = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;

function newContext(): BrowserContext {
  opened = new BrowserContext();
  // In the browser's own cookies, which the app does not see: an `<img>` sends
  // it, and so says which test it is of.
  nativeCookie.set!.call(document, `${tabCookie}=${tab}.${opened.id}; path=/`);
  return opened;
}

const followed = (event: Event) => followNavigation(event, context().store);

export const currentContext = (): BrowserContext | undefined => opened;

/** Opens a browser context of the app, unless one is open. */
export function openContext(): BrowserContext {
  if (opened) return opened;
  if (!window.navigation) {
    throw new Error(
      "vitest-plugin-tanstack-cloudflare: this browser has no Navigation API. Safari has it from 26.2 " +
        "(iOS 26.2), Chrome and Edge from 102, and Firefox from 147.",
    );
  }
  for (const binding of bindings) {
    const { target, name, own } = binding;
    saved.set(binding, Object.getOwnPropertyDescriptor(target, name));
    Object.defineProperty(target, name, own);
  }
  navigation.addEventListener("navigate", followed);
  return newContext();
}

/**
 * Opens another browser context in place of the one that is open. What the
 * document has for the app stays, and so does a spy of the test on it.
 */
export function replaceContext(): void {
  if (opened) newContext();
  else openContext();
}

/** Closes the browser context, and puts back what the document had. */
export function closeContext(): void {
  if (!opened) return;
  navigation.removeEventListener("navigate", followed);
  for (const binding of bindings) {
    const { target, name, own } = binding;
    const now = Object.getOwnPropertyDescriptor(target, name);
    // A patch of the test's own, like a spy that it did not restore, stays.
    if (now?.value !== own.value || now?.get !== own.get) continue;
    const before = saved.get(binding);
    if (before) Object.defineProperty(target, name, before);
    else Reflect.deleteProperty(target, name);
  }
  opened = undefined;
}

// The server's `fetch`. A request to the app itself is one the server makes
// while it handles another: it has no cookies of the browser, and does not
// wait in its queue: a spy on `fetch` that passes it on would have it wait for
// the request that makes it. For other sites, a test that replaces the global
// `fetch` means this one.
registry.serverFetch = async (input, init) => {
  const url = input instanceof Request ? input.url : new URL(input, window.location.href).href;
  if (isAppUrl(new URL(url))) return handleByWorker(new registry.Request(input, init), true);
  if (globalThis.fetch !== contextFetch && globalThis.fetch !== pageFetchAtStart) {
    return globalThis.fetch(input, init);
  }
  return nativeFetch(new registry.Request(input, init));
};
const pageFetchAtStart = globalThis.fetch;
