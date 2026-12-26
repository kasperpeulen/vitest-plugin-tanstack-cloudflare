/// <reference path="./virtual.d.ts" />
import {
  checkFetchedModules,
  createEnvironmentRunner,
  environmentModule,
  forgetHeardVersions,
  versionOfModules,
} from "@kasperpeulen/vitest-plugin-rsc/internal/utils";
import { build } from "virtual:tanstack-cloudflare/files";
import type { EvaluatedModuleNode, ModuleRunner } from "vite/module-runner";
import { forgetElements, imagesLoaded } from "./answered-elements.ts";
import { sendRequest } from "./app-requests.ts";
import { BROWSER, CLIENT, ENTRY } from "./browser-entries.ts";
import {
  emptyDocument,
  loadDocument,
  restoreUrl,
  unloadDocument,
  unloadKeptApp,
  type HistoryEntry,
} from "./document.ts";
import { recordListeners, recordMessageChannels } from "./leftovers.ts";
import type { PageStore } from "./page-store.ts";
import { registry } from "./registry.ts";
import { settleRequests } from "./server.ts";

// The page of the app that is open in this document, from the request of its
// document until it is left. A page load makes it part by part, and leaving it
// takes those back, the last part first. After page.ts of e2e-stories.

type Client = typeof import("../browser/client.ts");

class Page {
  readonly #load = new AbortController();
  /** Aborts as the page is left. */
  readonly signal = this.#load.signal;
  readonly #releases: (() => void)[] = [];
  /** What leaving waits for: an app that still starts would go on in the next page. */
  started: Promise<unknown> = Promise.resolve();

  /** Runs `release` as the page is left, before what the load made before it. */
  defer(release: () => void): void {
    this.#releases.push(release);
  }

  async leave(): Promise<void> {
    const loaded = imagesLoaded();
    this.#load.abort(new DOMException("The page was left before it had loaded.", "AbortError"));
    await this.started.catch(() => {});
    await loaded;
    releaseAll(this.#releases);
  }
}

// The last first, also after one that throws.
function releaseAll(releases: (() => void)[]): void {
  let failed: { error: unknown } | undefined;
  for (const release of releases.splice(0).reverse()) {
    try {
      release();
    } catch (error) {
      failed ??= { error };
    }
  }
  if (failed) throw failed.error;
}

// The page of the latest load, from its first line until it is left.
let current: Page | undefined;

// The modules of the app's browser code that the pages of a test file share,
// with the speed feature `keepApp`, and their version.
let kept: { runner: ModuleRunner; modules: number; releases: (() => void)[] } | undefined;

/** Leaves the kept app, as the test file ends, or when a file has changed. */
export function leaveKeptApp(): void {
  const app = kept;
  kept = undefined;
  if (!app) return;
  releaseAll(app.releases);
  unloadKeptApp();
}

type PageDocument = { response: Response; html: string; after?: HistoryEntry };

export type Opening = { url: URL; headers: Headers; ssr: boolean };

/** Opens the page that a test asks for. */
export async function openPage({ url, headers, ssr }: Opening, from: PageStore) {
  await leaveForNext();
  if (!ssr) {
    await startPage(undefined, url.href);
    return undefined;
  }
  const page = (current = new Page());
  const loaded = await readDocument(
    await sendRequest(new registry.Request(url, { headers, signal: page.signal }), {
      from,
      navigation: true,
    }),
  );
  await startPage(loaded, loaded.response.url, page);
  return loaded.response;
}

// The page load that a navigation would replace: a later one stops it.
let navigating = new AbortController();

/**
 * A navigation of the app without its router, as a browser makes it. The page
 * that is open stays until the answer is there. With `push` the next page gets
 * an entry of the history of its own.
 */
export async function navigate(
  url: URL,
  init: RequestInit,
  from: PageStore,
  push: boolean,
): Promise<void> {
  navigating.abort(new DOMException("Another navigation took its place.", "AbortError"));
  navigating = new AbortController();
  const signal = AbortSignal.any([navigating.signal, ...(current ? [current.signal] : [])]);
  const after = push ? { url: window.location.href, state: window.history.state } : undefined;
  // In a kept app the router of the next page loads it. A form that posts is a
  // request to the Worker in either mode.
  if (kept && !init.method) {
    await leaveForNext();
    return startPage(undefined, url.href, new Page(), after);
  }
  const request = new registry.Request(url, { ...init, signal });
  const loaded = await readDocument(await sendRequest(request, { from, navigation: true }));
  signal.throwIfAborted();
  await leaveForNext();
  await startPage({ ...loaded, after }, loaded.response.url);
}

async function readDocument(response: Response): Promise<PageDocument> {
  const type = response.headers.get("content-type") ?? "no content type";
  if (!/^text\/html\b/i.test(type)) {
    throw new Error(
      `vitest-plugin-tanstack-cloudflare: ${response.url} responded with ${type}, which is not a ` +
        `page to open. Use handleRequest() to assert on the response itself.`,
    );
  }
  return { response, html: await response.clone().text() };
}

// Puts the document in place and runs the app's client entry in it: with HTML
// of the server in modules of its own, else in those of the kept app.
async function startPage(
  loaded: PageDocument | undefined,
  url: string,
  page = new Page(),
  after = loaded?.after,
): Promise<void> {
  current = page;
  const { signal } = page;
  const hydrates = loaded !== undefined;
  // In a build the modules are in chunks, and `forgetRouter()` cannot run one of them again.
  const keeps = !hydrates && !build;
  registry.page = { hydrates };
  page.defer(() => (registry.page = undefined));
  if (hydrates || (kept && kept.modules !== (await versionOfModules(BROWSER)))) leaveKeptApp();
  signal.throwIfAborted();
  let app = hydrates ? undefined : kept;
  if (!app) {
    await checkFetchedModules();
    const runner = createEnvironmentRunner(BROWSER);
    const own = {
      runner,
      modules: await versionOfModules(BROWSER),
      releases: [() => void runner.close()],
    };
    if (keeps) kept = own;
    else page.defer(() => releaseAll(own.releases));
    app = own;
  }
  const forgetReact = await loadDocument(loaded?.html ?? emptyDocument, url, after, keeps);
  signal.throwIfAborted();

  // What the app adds to the window and never takes back: a router's scroll
  // restoration, React's scheduler. A browser drops it with the document.
  const listeners = recordListeners(window);
  page.defer(() => listeners.remove());
  const { runner, releases } = app;
  const channels = recordMessageChannels();
  releases.push(() => channels.remove());
  const started = (async () => {
    const load = <T>(id: string) => runner.import<T>(environmentModule(BROWSER, id));
    const client = await load<Client>(CLIENT);
    if (keeps) forgetRouter(runner);
    const { unmount, leaveApp } = await client.start(() => load(ENTRY), signal);
    channels.stop();
    releases.push(leaveApp);
    page.defer(() => {
      const { __TSR_ROUTER__: router } = window as { __TSR_ROUTER__?: { history: History } };
      forgetReact();
      unmount();
      if (router) leaveHistory(router.history);
    });
  })();
  page.started = started;
  await started;
  signal.throwIfAborted();
}

type History = Record<"flush" | "destroy" | "push" | "replace", () => void>;

// The router of a page that is left can still navigate, when a loader or a
// server function that it waited for is done. In a browser it is gone by then.
function leaveHistory(history: History): void {
  // What it has queued calls the methods of `window.history` that `destroy()` puts back.
  history.flush();
  history.destroy();
  history.push = history.replace = () => {};
}

// `<StartClient>` keeps the router of its page in its module. For the next
// page of a kept app that module runs again, and those that import it: the
// client entry is one.
function forgetRouter({ evaluatedModules }: ModuleRunner): void {
  const forget = (module: EvaluatedModuleNode) => {
    if (!module.evaluated && !module.promise) return;
    const importers = [...module.importers];
    evaluatedModules.invalidateModule(module);
    for (const importer of importers) {
      const node = evaluatedModules.getModuleById(importer);
      if (node) forget(node);
    }
  };
  for (const module of evaluatedModules.idToModuleMap.values()) {
    if (/\/react-start-client\/.*\/StartClient\.js$/.test(module.file)) forget(module);
  }
}

// One at a time: a page that is being left is left before the next one is.
let leaving: Promise<void> = Promise.resolve();

/** Leaves the page, and waits for what the server still does for it. */
export async function leavePage(): Promise<void> {
  try {
    await leaveForNext();
  } finally {
    // Not when another page opened meanwhile.
    if (!current) restoreUrl();
  }
}

// Keeps the URL, which the next page replaces.
function leaveForNext(): Promise<void> {
  const left = current;
  current = undefined;
  const pageLeft = left?.leave();
  return (leaving = leaving
    .catch(() => {})
    .then(async () => {
      try {
        await pageLeft;
      } finally {
        try {
          unloadDocument();
          forgetElements();
        } finally {
          await settleRequests();
        }
      }
    }));
}

export { forgetHeardVersions };
