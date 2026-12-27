// What the page and the dev server share of the WebSocket between them, next
// to Vite's own: the page sends `{ type: "custom", event, data: { id, ... } }`,
// and the server answers at `answerEvent` with `{ id, result }`. Names and
// types only: the page imports this file too. Its side is dev-server.ts, and
// the server's is src/plugin/page-server.ts.

/** Where the page asks for the token and the path of the socket. */
export const webSocketInfoPath = "/@tanstack-cloudflare/web-socket";
export type WebSocketInfo = { token: string; path: string };
/** The query that tells the socket of the page from Vite's own. */
export const webSocketQuery = "tanstack-cloudflare-page";
/** Where the page asks for a module of the app's browser code. */
export const invokeEvent = "tanstack-cloudflare:invoke";
/** Where the page asks for the version of those modules: see module-versions.ts of the plugin. */
export const versionEvent = "tanstack-cloudflare:version";
/** Where the dev server tells the page that some of them changed, with their version from then on. */
export const modulesChangedEvent = "tanstack-cloudflare:modules-changed";
/** Where the dev server answers what the page asks. */
export const answerEvent = "tanstack-cloudflare:answer";

/** What `answerPage()` sends: the answer, or why there is none. */
export type PageAnswer<T> = { answer: T } | { error: string };

/** What the server says of a module next to it. */
export type ModuleAnswer = {
  /** What it imports, but for what it imports with `import()`. */
  imports?: string[];
  dependency?: boolean;
};

/** Where the page posts a module that it is about to run, when Vitest collects coverage. */
export const coverageModulePath = "/@tanstack-cloudflare/coverage";
/** On the URL that such a module runs by, and that Vitest asks the dev server for its source with. */
export const coverageQuery = "tanstack-cloudflare-coverage";
export type CoverageModule = { file: string; code: string };
