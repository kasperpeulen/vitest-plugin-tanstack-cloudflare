import path from "node:path";
import { createFilter, type DevEnvironment, normalizePath } from "vite";
import type { TestProject, Vitest } from "vitest/node";
import { own } from "./server-code.ts";

// Which tests a change runs in watch mode. The plugin's setup file imports the
// app, so by itself Vitest would run every test for a change of any of it. Here
// it asks the graph of related-tests.ts, as `vitest related` does.
//
// Vitest wants the answer at once, and compiles that graph only for `--changed`.
// So this compiles it after the first run, and again after every change. Until
// then, and for a file that no test reaches, Vitest decides as it would without.

export interface AppDirectories {
  /** Every file in there, also a new one, is of every test. */
  directories: string[];
  /** The modules of the plugin with what is in those directories. */
  modules: string[];
}

type Finder = {
  /** The tests to run for a change of `file`, or `undefined` as long as it does not know. */
  testsOf(file: string): string[] | undefined;
  /** Reads the graph anew. */
  read(): Promise<void>;
};

// One for all projects: an answer for one of them is the answer for all.
const findersOf = new WeakMap<Vitest["config"], Map<TestProject, Finder>>();

export function watchTests(vitest: Vitest, project: TestProject, app: AppDirectories): void {
  let finders = findersOf.get(vitest.config);
  if (!finders) {
    findersOf.set(vitest.config, (finders = new Map()));
    const all = finders;
    let reading: Promise<unknown> = Promise.resolve();
    // One after the other. What they knew stays, also when the server closes meanwhile.
    const read = () => {
      reading = reading.then(() =>
        Promise.all([...all.values()].map((finder) => finder.read().catch(() => {}))),
      );
    };
    (vitest.config.watchTriggerPatterns ??= []).push({
      pattern: /^/,
      testsToRun(file) {
        const tests = testsOfAll(vitest, all, normalizePath(file));
        read();
        return tests;
      },
    });
    // Vitest does not ask for a file that is gone.
    vitest.vite.watcher.on("unlink", read);
    vitest.config.reporters.push({ onWatcherStart: read });
  }
  finders.set(project, finderOf(vitest, project, app));
}

function testsOfAll(vitest: Vitest, finders: Map<TestProject, Finder>, file: string) {
  const { forceRerunTriggers: triggers } = vitest.config;
  if (triggers.length && createFilter(triggers)(file)) return;
  const tests = new Set<string>();
  for (const project of vitest.projects) {
    const finder = finders.get(project);
    if (finder) {
      const found = finder.testsOf(file);
      if (!found) return;
      for (const test of found) tests.add(test);
      // A project without this plugin has the file too, and Vitest knows for which of its tests.
    } else if (environmentsOf(project).some((it) => it.moduleGraph.getModulesByFile(file)?.size)) {
      return;
    }
  }
  return tests.size ? [...tests] : undefined;
}

const environmentsOf = ({ vite }: TestProject): DevEnvironment[] =>
  Object.values(vite.environments);

function finderOf(
  vitest: Vitest,
  project: TestProject,
  { directories, modules }: AppDirectories,
): Finder {
  const { client, ssr } = project.vite.environments as Record<string, DevEnvironment>;
  // What these import is of every test. Not the plugin's own, which imports the app.
  const setupFiles = project.config.setupFiles
    .map(normalizePath)
    .filter((file) => !file.startsWith(own) && !file.includes("/node_modules/"));
  let testFiles: Set<string> | undefined;
  const isInDirectory = (file: string) =>
    directories.some((directory) => file.startsWith(`${normalizePath(directory)}/`));
  // They can be outside of the root, which is all that Vite watches. Only the server of Vitest
  // itself does, and not those of its `projects`.
  vitest.vite.watcher.add(directories).on("all", (_, file) => {
    if (!isInDirectory(normalizePath(file))) return;
    for (const id of modules) {
      const module = client!.moduleGraph.getModuleById(id);
      if (module) client!.moduleGraph.invalidateModule(module);
    }
  });
  return {
    testsOf(file) {
      if (!testFiles) return;
      if (isInDirectory(file)) return [...testFiles];
      const reached = new Set(ssr!.moduleGraph.getModulesByFile(file));
      for (const { importers } of reached) for (const importer of importers) reached.add(importer);
      const files = [...reached].flatMap(({ file }) => file ?? []);
      if (setupFiles.some((file) => files.includes(file))) return [...testFiles];
      return files.filter((file) => testFiles!.has(file));
    },
    async read() {
      const { testFiles: found } = await project.globTestFiles();
      const seen = new Set<string>();
      const compile = async (url: string): Promise<void> => {
        if (seen.has(url) || url.includes("/node_modules/")) return;
        seen.add(url);
        // One that does not compile keeps what it imported before.
        await ssr!.transformRequest(url).catch(() => {});
        const module = await ssr!.moduleGraph.getModuleByUrl(url);
        const imported = [...(module?.importedModules ?? [])];
        // Not a file that is only watched.
        await Promise.all(
          imported.map(({ url, id }) => (id && path.isAbsolute(id) ? compile(url) : undefined)),
        );
      };
      await Promise.all([...setupFiles, ...found].map(compile));
      testFiles = new Set(found.map(normalizePath));
    },
  };
}
