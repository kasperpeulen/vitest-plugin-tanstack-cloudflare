import app from "virtual:tanstack-cloudflare/app-build";
import type { ModuleRunnerTransport } from "vite/module-runner";

// A static build has no dev server to ask for a module. The app's browser code
// was built into the format that a module runner evaluates, in one file with
// every module of it, by its id: see src/plugin/static-build.ts. A tab fetches
// that file once, and its runners evaluate from it. The id of a module is the
// path that it would have as a file of the build, so what it names by its URL,
// like its CSS, is where it says.

/** The app's browser code in a static build. */
export type AppBuild = {
  /** The URL of the directory of the build, which ends in a slash. */
  base: string;
  /** The path of each entry in that directory, by the id that the page imports it by. */
  entries: Record<string, string>;
  /** The file with the code of every module, by its id. */
  modules: string;
};

export type InvokePayload = Parameters<NonNullable<ModuleRunnerTransport["invoke"]>>[0];
export type InvokeResult = Awaited<ReturnType<NonNullable<ModuleRunnerTransport["invoke"]>>>;
type BuiltModule = { code: string; file: string; id: string; url: string; invalidate: false };

/** Whether this page is one of a static build. */
export const isBuilt = app !== undefined;

/** The id of an entry in the build, or with a dev server `id` itself. */
export function entryOf(id: string): string {
  const entry = app?.entries[id];
  return entry ? `/${entry}` : id;
}

/** The URL of a file of the build, by its path from the directory of the build. */
export function builtUrl(file: string): string | undefined {
  return app && new URL(file.replace(/^\/+/, ""), app.base).href;
}

// Before anything replaces it.
const nativeFetch = globalThis.fetch;
// The same object for a module every time: what is compiled of it is kept by that.
let fetched: Promise<Map<string, BuiltModule>> | undefined;

function modules(): Promise<Map<string, BuiltModule>> {
  if (fetched) return fetched;
  const own = (fetched = fetchModules());
  // Not kept when it fails: the next page load asks again.
  own.catch(() => {
    if (fetched === own) fetched = undefined;
  });
  return own;
}

async function fetchModules(): Promise<Map<string, BuiltModule>> {
  const url = builtUrl(app!.modules)!;
  // Its name can stay the same as its content changes: ask the server whether
  // the copy of the browser is still the one it serves.
  const response = await nativeFetch(url, { cache: "no-cache" });
  if (!response.ok) {
    throw new Error(`vitest-plugin-tanstack-cloudflare: ${url} responded with ${response.status}.`);
  }
  // A site that answers with a page of its own for a file it does not have says so with this URL.
  const codes = (await response.json().catch((cause: unknown) => {
    throw new Error(`vitest-plugin-tanstack-cloudflare: ${url} is not the app's modules.`, {
      cause,
    });
  })) as Record<string, string>;
  return new Map(
    Object.entries(codes).map(([id, code]) => [
      id,
      { code, file: id, id, url: id, invalidate: false },
    ]),
  );
}

// At once: every page runs it. A runner gets the error.
if (app) modules().catch(() => {});

function safeDecodeURI(id: string): string {
  try {
    return decodeURI(id);
  } catch {
    return id;
  }
}

/** What a dev server answers a module runner, from the build. */
export async function invokeBuild(payload: InvokePayload): Promise<InvokeResult> {
  const { name, data } = (payload as { data: { name: string; data: unknown[] } }).data;
  if (name === "getBuiltins") return { result: [] };
  try {
    if (name !== "fetchModule") throw new Error(`A build has no "${name}".`);
    const id = data[0] as string;
    const all = await modules();
    // Also by a URL of it, which encodes what a path does not.
    const found = all.get(id) ?? all.get(safeDecodeURI(id));
    if (!found) throw new Error(`The build has no module ${id}.`);
    return { result: found };
  } catch (error) {
    return { error: { message: String(error instanceof Error ? error.message : error) } };
  }
}
