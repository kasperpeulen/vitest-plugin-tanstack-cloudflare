// A page load, without loading a page: the test runs in this document and has
// to stay in it. So the document the server sends is moved into this one.
// What the test runner needs stays: its scripts, its preloads and its `<style>`s. The rest
// of what is in the document steps aside for as long as the page is there.
//
// A browser shows none of a page before the stylesheets in its `<head>` have
// loaded, so the `<head>` comes first, and the rest once they have.
//
// A page gets a `<body>` of its own, as it does in a browser: React adds its
// listeners to the body when a portal renders there. And what React DOM keeps
// in properties of the document goes with the page.
//
// After document.ts of e2e-stories, without what is Next's: its payload, its
// redirects in a `<meta>`, a node in a container and the kept app's root.

/// <reference path="./virtual.d.ts" />
import { build } from "virtual:tanstack-cloudflare/files";

/** An entry of the history: its URL and its state. */
export type HistoryEntry = { url: string; state: unknown };

const elements = (of: Document) => [of.documentElement, of.head, of.body];
const attributesOf = (element: Element) =>
  Array.from(element.attributes, ({ name, value }) => [name, value] as const);

let unload: (() => void) | undefined;

// The URL of the document without a page.
let runnerUrl: string | undefined;

/**
 * Has the current entry of the history be this one. WebKit throws after
 * 100 calls in 10 seconds of all the frames of a tab, so not when it is already.
 */
function replaceEntry(url: string, state: unknown): void {
  if (window.location.href === url && window.history.state === state) return;
  window.history.replaceState(state, "", url);
}

/** Puts back the URL that the document had before its pages. */
export function restoreUrl(): void {
  if (runnerUrl !== undefined && window.location.href !== runnerUrl) {
    window.history.replaceState(null, "", runnerUrl);
  }
  runnerUrl = undefined;
}

// What the browser code of a kept app added to the `<head>`: its CSS. It stays as its pages are left, until the app is.
const keptNodes = new Set<ChildNode>();

// The CSS that a module of the app imports is in a `<style>` that Vite's client
// adds as the module evaluates, so it is the page's, or the kept app's. The
// client removes it, or it would not add it again.
type ViteClient = { removeStyle(id: string): void };
const isViteStyle = (node: Node) =>
  node instanceof HTMLStyleElement && node.hasAttribute("data-vite-dev-id");

// A preload too: it does nothing to a page, and WebKit asks for the file again
// when the link comes back.
const staysDuringPage = (node: Node) =>
  node instanceof HTMLScriptElement ||
  node instanceof HTMLStyleElement ||
  (node instanceof HTMLLinkElement && /^(module)?preload$/.test(node.rel));

function removeNode(node: ChildNode): void {
  const { __tanstack_cloudflare_vite_client__: client } = globalThis as {
    __tanstack_cloudflare_vite_client__?: ViteClient;
  };
  if (isViteStyle(node)) client?.removeStyle((node as HTMLElement).dataset.viteDevId!);
  node.remove();
}

const isStylesheet = (node: Node): node is HTMLLinkElement =>
  node instanceof HTMLLinkElement && node.rel === "stylesheet" && node.hasAttribute("href");

// A stylesheet holds up what comes after it. One that fails holds up nothing.
function stylesheetLoaded(link: HTMLLinkElement): Promise<void> {
  return new Promise((resolve) => {
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener("error", () => resolve(), { once: true });
  });
}

// What React's inline scripts and Start's set on `window` for the page.
const globalsOfThePage = ["$RB", "$RC", "$RM", "$RR", "$RS", "$RT", "$RV", "$RX", "$R", "$_TSR"];
const startGlobals = ["__TSR_ROUTER__", "__TSS_START_OPTIONS__"];

// The properties in which React DOM keeps what it knows of a node.
const reactProperty = /^_+react/;

// A node of a page can outlive the page, like the one under the pointer.
// Through React DOM's properties of it, it would keep the whole page.
function forgetReact(root: Node): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
  for (let node: Node | null = root; node; node = walker.nextNode()) {
    for (const key of Object.keys(node)) {
      if (reactProperty.test(key)) Reflect.deleteProperty(node, key);
    }
  }
}

function setAttributes(element: Element, attributes: Iterable<readonly [string, string]>): void {
  for (const { name } of Array.from(element.attributes)) element.removeAttribute(name);
  for (const [name, value] of attributes) element.setAttribute(name, value);
}

/** A page without HTML of the server: the app renders all of it. */
export const emptyDocument = "<!DOCTYPE html><html><head></head><body></body></html>";

/**
 * Replaces the page in this document with the one of `html`, at `url`: its
 * `<head>` first, the rest once its stylesheets have loaded, and runs its
 * inline scripts in order. The page takes the entry of the history that the
 * document is at, or with `after` gets one of its own after that. With
 * `inKeptApp`, leaving the page leaves what the app added to the `<head>`.
 *
 * Returns what takes React DOM's properties off the nodes of this page, to
 * call before its root unmounts.
 */
export async function loadDocument(
  html: string,
  url: string,
  after?: HistoryEntry,
  inKeptApp = false,
): Promise<() => void> {
  unloadDocument();

  // What was here before the page. Everything else is the page's to lose.
  runnerUrl ??= window.location.href;
  const runnerBody = document.body;
  const runnerAttributes = elements(document).map(attributesOf);
  const reactTargets: object[] = [document, document.documentElement, document.head];
  const runnerProperties = reactTargets.map((target) => new Set(Reflect.ownKeys(target)));
  const runnerAdopted = Array.from(document.adoptedStyleSheets);
  const runnerScripts = new Set(document.querySelectorAll("script"));
  const before = new Set<Node>(
    [...document.head.childNodes, ...runnerBody.childNodes].filter((node) => !keptNodes.has(node)),
  );
  const brought = new Set<Node>();
  const parked: Node[] = [];
  const turnedOff: Element[] = [];
  const pageBody = document.createElement("body");

  let leaveNow!: () => void;
  const left = new Promise<void>((resolve) => (leaveNow = resolve));
  const pageNodes = () =>
    [document.head, pageBody].flatMap((parent) =>
      Array.from(parent.childNodes).filter((node) => !before.has(node)),
    );
  const leave = () => {
    leaveNow();
    if (!inKeptApp) pageNodes().forEach(forgetReact);
    for (const parent of [document.head, pageBody]) {
      for (const node of Array.from(parent.childNodes)) {
        if (before.has(node)) continue;
        const isCss = isStylesheet(node) || isViteStyle(node);
        if (inKeptApp && isCss && !brought.has(node)) keptNodes.add(node);
        else removeNode(node);
      }
    }
    document.head.append(...parked);
    for (const style of turnedOff) style.removeAttribute("media");
    runnerBody.append(...pageBody.childNodes);
    // A body that never showed has no parent: the runner's stays.
    pageBody.replaceWith(runnerBody);
    elements(document).forEach((element, i) => setAttributes(element, runnerAttributes[i]!));
    document.adoptedStyleSheets = runnerAdopted;
    // Those of a kept app stay: its React goes on listening to the document,
    // and knows the stylesheets it added.
    if (!inKeptApp) forgetProperties(reactTargets, runnerProperties);
    for (const name of [...globalsOfThePage, ...startGlobals]) {
      Reflect.deleteProperty(window, name);
    }
  };
  unload = leave;
  const forget = () => {
    if (!inKeptApp && unload === leave) pageNodes().forEach(forgetReact);
  };

  // A parsed document has no scripting, so its scripts do not run, also not
  // once they are moved.
  const page = new DOMParser().parseFromString(html, "text/html");
  // The CSS of the app's entries, which Vite's client adds with a dev server.
  for (const href of build?.styles ?? []) {
    const link = page.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    page.head.append(link);
  }
  const loaded = (parent: Element) =>
    Promise.race([
      Promise.all(
        Array.from(parent.querySelectorAll("link"))
          // One that is `disabled` does not load.
          .filter((link) => isStylesheet(link) && !link.disabled)
          .map(stylesheetLoaded),
      ),
      left,
    ]);
  // Before the page is in the document, which resolves its relative URLs
  // against it, and before its scripts run.
  if (after) {
    replaceEntry(after.url, after.state);
    window.history.pushState(null, "", url);
  } else {
    replaceEntry(url, null);
  }

  const headLoaded = page.head.querySelector("link") ? loaded(page.head) : undefined;
  const head = Array.from(page.head.childNodes);
  for (const node of head) brought.add(node);
  document.head.append(...head);
  if (headLoaded) await headLoaded;
  if (unload !== leave) return forget;

  // The page shows, in place of what was there, in one go.
  for (const node of runnerBody.childNodes) before.add(node);
  for (const node of Array.from(document.head.childNodes)) {
    if (!before.has(node)) continue;
    // CSS that a module of the document's own imports, which a page of the app
    // does not have. It stays in its place, where Vite's client looks for it.
    if (isViteStyle(node)) {
      (node as Element).setAttribute("media", "not all");
      turnedOff.push(node as Element);
    }
    if (staysDuringPage(node)) continue;
    parked.push(node);
    node.remove();
  }
  const staying = Array.from(runnerBody.childNodes).filter(staysDuringPage);
  document.documentElement.replaceChild(pageBody, runnerBody);
  pageBody.append(...staying);
  elements(page).forEach((element, i) =>
    setAttributes(elements(document)[i]!, attributesOf(element)),
  );
  const bodyLoaded = page.body.querySelector("link") ? loaded(page.body) : undefined;
  pageBody.append(...page.body.childNodes);
  if (bodyLoaded) await bodyLoaded;
  if (unload !== leave) return forget;

  // The inline scripts: React's and Start's. Each as a real script in its
  // place, as Start's look at `document.currentScript` and what is next to it.
  // A script with a `src` is the app's client entry, which page.ts runs.
  for (const inert of document.querySelectorAll("script")) {
    if (runnerScripts.has(inert) || inert.src) continue;
    if (inert.type && inert.type !== "text/javascript") continue;
    const script = document.createElement("script");
    setAttributes(script, attributesOf(inert));
    script.text = inert.text;
    inert.replaceWith(script);
  }
  revealStreamedContent();
  return forget;
}

// React's scripts do not put streamed content in place right away: `$RC`
// queues it, and `$RV` moves it after a frame, or 300 ms after the last time.
// A browser has done that by the time the app starts.
function revealStreamedContent(): void {
  const { $RB: queued, $RV: reveal } = window as {
    $RB?: unknown[];
    $RV?: (queued: unknown[]) => void;
  };
  if (queued?.length) reveal?.(queued);
}

function forgetProperties(targets: object[], keep: Set<PropertyKey>[]): void {
  targets.forEach((target, i) => {
    for (const key of Reflect.ownKeys(target)) {
      // One that is not configurable cannot be deleted, and stays.
      if (!keep[i]!.has(key)) Reflect.deleteProperty(target, key);
    }
  });
}

// Leaves the page that is there, if any. Once, also when it throws.
export function unloadDocument(): void {
  const leave = unload;
  unload = undefined;
  leave?.();
}

/** Takes back what a kept app left in the document, once the app is left. */
export function unloadKeptApp(): void {
  for (const node of keptNodes) removeNode(node);
  keptNodes.clear();
  for (const target of [document, document.documentElement, document.head]) {
    for (const key of Object.keys(target)) {
      if (reactProperty.test(key)) Reflect.deleteProperty(target, key);
    }
  }
}
