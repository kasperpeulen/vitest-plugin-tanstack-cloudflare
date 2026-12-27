import * as viteClient from "virtual:tanstack-cloudflare/vite-client";
import {
  createDefaultImportMeta,
  type ModuleEvaluator,
  ModuleRunner,
  type ModuleRunnerImportMeta,
  ssrDynamicImportKey,
  ssrExportAllKey,
  ssrExportNameKey,
  ssrImportKey,
  ssrImportMetaKey,
  ssrModuleExportsKey,
} from "vite/module-runner";
import {
  builtUrl,
  entryOf,
  type InvokePayload,
  type InvokeResult,
  invokeBuild,
  isBuilt,
} from "./built-modules.ts";
import { withCoverage } from "./coverage.ts";
import {
  invokeEvent,
  type ModuleAnswer,
  modulesChangedEvent,
  versionEvent,
} from "./dev-server-protocol.ts";
import { listen, request } from "./dev-server.ts";

// The app's browser code, which the page evaluates with Vite's module runner,
// next to the server's modules, which the browser itself imports. A page load
// evaluates it again, in a runner of its own. What the dev server answered
// stays in the tab, as in the HTTP cache of a browser.

// Vite's client is one for the whole page: see vite-client.ts of the plugin.
(
  globalThis as { __tanstack_cloudflare_vite_client__?: unknown }
).__tanstack_cloudflare_vite_client__ = viteClient;

type FetchedModule = {
  code: string;
  file: string;
  id?: string;
  url?: string;
  invalidate?: boolean;
};
/** What a runner asks: `fetchModule` with a URL, its importer and whether the runner has it, or `getBuiltins`. */
type Asked = {
  data: { name: string; data: [string?, string?, { cached?: boolean; startOffset?: number }?] };
};

/** A runner with a module graph of its own. Call `checkFetchedModules()` before, or a file that changed goes unnoticed. */
export function createRunner(): ModuleRunner {
  let first: FetchedModules | undefined;
  const runner: ModuleRunner = new ModuleRunner(
    {
      sourcemapInterceptor: false,
      hmr: false,
      transport: {
        async invoke(payload) {
          if (isBuilt) return invokeBuild(payload);
          const modules = await (fetchedModules ?? askForModules());
          first ??= modules;
          // A runner that has modules of before a file changed asks the server
          // itself, which says of each whether the runner has to evaluate it again.
          return modules === first ? invokeOnce(payload, modules) : invoke(payload);
        },
      },
      createImportMeta: (file) => ({ ...importMetaOf(file) }),
    },
    evaluatorOf(() => runner.isClosed()),
  );
  return runner;
}

/** Imports the module that the page knows by `id`. */
export const importModule = <T>(runner: ModuleRunner, id: string): Promise<T> =>
  runner.import<T>(entryOf(id));

// Once per file: Vite's runner would parse the URL for every module of every page load.
const importMetas = new Map<string, ModuleRunnerImportMeta>();
function importMetaOf(file: string): ModuleRunnerImportMeta {
  let meta = importMetas.get(file);
  if (!meta) {
    meta = createDefaultImportMeta(file);
    // From which a module of a build names the files of the build, like its CSS.
    meta.url = builtUrl(file) ?? meta.url;
    importMetas.set(file, meta);
  }
  return meta;
}

// Coverage is collected for the modules the browser itself runs.
const invoke = async (payload: InvokePayload): Promise<InvokeResult> =>
  withCoverage((await request(invokeEvent, { payload })) as InvokeResult & ModuleAnswer);

// --- The modules that were fetched, for as long as the server has the same ones ---

type FetchedModules = { version: number; results: Map<string, Promise<InvokeResult>> };
let fetchedModules: Promise<FetchedModules> | undefined;

// The version of the modules as the page last heard of it from the dev server,
// which tells the page of every change before any answer it makes after it.
//
// The page reads it here once it has asked for it, and asks again after
// `forgetHeardVersion()`. A change that reaches the server through another
// connection than the page's, like Vitest's own, is ordered by such a question:
// its answer comes after every change the server made before it.
let heard: number | undefined;
let asking: { version?: Promise<number>; answered?: true } = {};

/** Has the page ask the dev server for the version of its modules again. */
export function forgetHeardVersion(): void {
  // A question that is on its way counts for the version of before.
  asking = {};
}

listen({
  heard(event, data) {
    if (event === modulesChangedEvent) heard = (data as { version: number }).version;
  },
  missed: forgetHeardVersion,
});

/** When the dev server last invalidated one of the modules. */
export async function versionOfModules(): Promise<number> {
  // The modules of a build do not change.
  if (isBuilt) return 0;
  const own = asking;
  if (own.answered) return heard!;
  return (own.version ??= (async () => {
    try {
      heard = (await request(versionEvent, {})) as number;
      own.answered = true;
      return heard;
    } finally {
      own.version = undefined;
    }
  })());
}

// In place at once: a runner that asks for a module meanwhile waits for the answer.
function askForModules(before?: Promise<FetchedModules>): Promise<FetchedModules> {
  const known = before?.catch(() => undefined);
  const own = Promise.all([known, versionOfModules()]).then(([known, version]) =>
    known?.version === version ? known : { version, results: new Map() },
  );
  fetchedModules = own;
  // Not kept: the next module asks again. Modules that were fetched stay, and the next page load asks.
  own.catch(async () => {
    const modules = await known;
    if (fetchedModules === own) fetchedModules = modules && Promise.resolve(modules);
  });
  return own;
}

/** Before a page load: a file can change while the tests run. */
export async function checkFetchedModules(): Promise<void> {
  if (!isBuilt) await askForModules(fetchedModules);
}

/** What is asked of the server, and what its answer is kept by. */
type Request = { payload: InvokePayload; key: string };

// The server resolves a path by itself, and anything else from its importer.
const keyOf = (name: string, url?: string, importer?: string) =>
  [name, url, url && /^[./]/.test(url) ? undefined : importer].join("\n");

async function invokeOnce(payload: InvokePayload, modules: FetchedModules): Promise<InvokeResult> {
  const { name, data } = (payload as Asked).data;
  if (name !== "fetchModule" && name !== "getBuiltins") return invoke(payload);
  const [url, importer, options] = data;
  const answer = await fetchOnce({ payload, key: keyOf(name, url, importer) }, modules.results);
  // The answer to a runner that has the module, which this one may not.
  if (isCached(answer) && !options?.cached) return invoke(payload);
  // As the server answers for a module that the runner says it has.
  return options?.cached && moduleOf(answer) ? { result: { cache: true } } : answer;
}

// Vite's module runner asks for the imports of a module one after the other,
// each once the one before it has run: a round trip to the server for every
// module of a page, in a row. The server says what a module imports, so those
// are asked for right away, all at once, and theirs when they arrive.
function fetchOnce(
  { payload, key }: Request,
  results: FetchedModules["results"],
): Promise<InvokeResult> {
  const known = results.get(key);
  if (known) return known;
  const forget = () => {
    if (results.get(key) === fetching) results.delete(key);
  };
  const fetching: Promise<InvokeResult> = invoke(payload).then((answer) => {
    // Not what the runner already has, or an error: that is an answer to this one request.
    if (!("result" in answer) || isCached(answer)) {
      forget();
      return answer;
    }
    const fetched = moduleOf(answer);
    if (!fetched) return answer;
    // A runner evaluates a module it has again when the server says that it compiled the module
    // anew. This answer is for every runner that asks, and for every URL of the module.
    fetched.invalidate = false;
    // A runner knows a module by the URL the server has for it, also when it asked for another one.
    const url = fetched.url && keyOf("fetchModule", fetched.url);
    if (url && !results.has(url)) results.set(url, fetching);
    for (const imported of importsOf(answer, fetched)) {
      // A runner that asks for it gets the error.
      fetchOnce(imported, results).catch(() => {});
    }
    return answer;
  });
  results.set(key, fetching);
  fetching.catch(forget);
  return fetching;
}

/** As a runner asks for `url`. */
function requestFor(url: string, importer?: string): Request {
  const data = [url, importer, { cached: false, startOffset }];
  return {
    payload: {
      type: "custom",
      event: "vite:invoke",
      data: { id: "send:ahead", name: "fetchModule", data },
    } as InvokePayload,
    key: keyOf("fetchModule", url, importer),
  };
}

/** What a module imports, but for what it imports with `import()`. */
const importsOf = (answer: InvokeResult & ModuleAnswer, { file, id }: FetchedModule): Request[] =>
  (answer.imports ?? []).map((url) => requestFor(url, file || id));

/**
 * Fetches the module `id` and every module it imports, without evaluating any: the next page load
 * takes them from the tab. Resolves once every one has arrived, or failed, which that page load says.
 */
export async function fetchModulesAhead(id: string): Promise<void> {
  if (isBuilt) return;
  // Not the modules of before a file changed, which the next page load would not take.
  await checkFetchedModules();
  const { results } = await fetchedModules!;
  const seen = new Set<string>();
  const fetch = async (request: Request): Promise<void> => {
    if (seen.has(request.key)) return;
    seen.add(request.key);
    const answer = await fetchOnce(request, results).catch(() => undefined);
    const fetched = answer && moduleOf(answer);
    if (!fetched) return;
    try {
      // Parsed too, as the page load would.
      if (fetched.id) compiledOf(fetched.code, fetched.id, fetched);
    } catch {
      // A module that does not compile says so as a page load runs it.
    }
    await Promise.all(importsOf(answer, fetched).map(fetch));
  };
  await fetch(requestFor(id));
}

function moduleOf(answer: InvokeResult): FetchedModule | undefined {
  const result = "result" in answer ? (answer.result as Partial<FetchedModule> | null) : undefined;
  return typeof result?.code === "string" ? (result as FetchedModule) : undefined;
}
const isCached = (answer: InvokeResult): boolean =>
  "result" in answer &&
  typeof answer.result === "object" &&
  answer.result !== null &&
  "cache" in answer.result;

// --- Running them ---

const AsyncFunction = async function () {}.constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<unknown>;
const contextKeys = [
  ssrModuleExportsKey,
  ssrImportMetaKey,
  ssrImportKey,
  ssrDynamicImportKey,
  ssrExportAllKey,
  ssrExportNameKey,
] as const;
const strict = '"use strict";';

// The lines of the function before the code of the module.
const startOffset = (() => {
  const source = String(new AsyncFunction("a", "b", `${strict}/*code*/`));
  return source.slice(0, source.indexOf("/*code*/")).split("\n").length - 1;
})();

type Compiled = (...args: unknown[]) => Promise<unknown>;
const compiled = new WeakMap<object, Compiled>();

// Compiles a module once, by the answer of the server that the pages share.
// What a module is, its exports and its state, is in what it is called with,
// so every page still gets its own.
function compiledOf(code: string, id: string, shared?: object): Compiled {
  let run = shared && compiled.get(shared);
  if (!run) {
    // A dependency comes without a source map, which names the module.
    // On a line of its own: React has it in a string.
    if (!/^\/\/# sourceURL=/m.test(code)) code += `\n//# sourceURL=${id}`;
    run = new AsyncFunction(...contextKeys, strict + code);
    if (shared) compiled.set(shared, run);
  }
  return run;
}

function evaluatorOf(isClosed: () => boolean): ModuleEvaluator {
  // A page that has been left settles no more `import()` of its modules, as a browser drops what a
  // page loads once the page has gone: also one that it started before, and one that fails because
  // the runner is closed.
  const dropped = () => new Promise<never>(() => {});
  return {
    startOffset,
    async runInlinedModule(context, code, module) {
      // The answer of the server, which the pages share.
      const fetched = module.meta as { code?: string } | undefined;
      const run = compiledOf(code, module.id, fetched?.code === code ? fetched : undefined);
      const load = context[ssrDynamicImportKey];
      const own: typeof context = {
        ...context,
        [ssrDynamicImportKey]: (...args) =>
          load(...args).then(
            (loaded) => (isClosed() ? dropped() : loaded),
            (error: unknown) => {
              if (isClosed()) return dropped();
              throw error;
            },
          ),
      };
      await run(...contextKeys.map((key) => own[key]));
      Object.seal(context[ssrModuleExportsKey]);
    },
    runExternalModule: (file) => import(/* @vite-ignore */ file),
  };
}
