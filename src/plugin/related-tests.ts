import { normalizePath, type Plugin, type ResolvedConfig } from "vite";
import type {} from "vitest/config";
import { fileOf, own, testFiles } from "./server-code.ts";

// `vitest --changed` and `vitest related` find the test files of a change by
// what they import, and a test that opens a URL does not import the app. The
// plugin's setup file does, but it is in `node_modules`, where Vitest does not
// look. So a change of a route would find no test, and the run would pass.
//
// Vitest reads those imports in Vite's `ssr` environment, also for a test file
// of Browser Mode. Nothing runs there, as the app and its tests have other
// environments. So there, and only there, a test file imports the app too. All
// of it, as every tab loads the whole Worker, and a test can go to any page.
// After related-lookup.ts of @kasperpeulen/vitest-plugin-rsc.

/** The Vite environment that Vitest reads the imports of a test file in. */
const LOOKUP = "ssr";

export interface App {
  /** The modules that the app starts with, by the name that a test file can import them by. */
  entries: string[];
  /** Its files, also those that no import shows, like its migrations. */
  files: string[];
}

/** Has `vitest --changed` and `vitest related` find the tests of a change of the app. */
export function relatedTests(appOf: (config: ResolvedConfig) => App): Plugin {
  let isTestFile: (file: string) => boolean;
  let app: App | undefined;
  return {
    name: "tanstack-cloudflare:related-tests",
    enforce: "post",
    applyToEnvironment: ({ name }) => name === LOOKUP,
    configResolved(config) {
      const isOfTests = testFiles(config);
      // Not the plugin's own setup file: where it is not in `node_modules`,
      // as here, every test file would seem to import what it imports.
      isTestFile = (file) => isOfTests(file) && !file.startsWith(own);
    },
    // Vitest can keep a compiled module by its code, and the files are not in there.
    configureVitest: ({ defineCacheKeyGenerator }) =>
      defineCacheKeyGenerator(({ environment, id }) =>
        environment.name === LOOKUP && isTestFile(fileOf(id)) ? false : undefined,
      ),
    transform(code, id) {
      if (!isTestFile(fileOf(id))) return;
      const { entries, files } = (app ??= appOf(this.environment.getTopLevelConfig()));
      // A test next to the code it tests is not of the app.
      for (const file of files) if (!isTestFile(normalizePath(file))) this.addWatchFile(file);
      const imports = entries.map((entry) => `import(${JSON.stringify(entry)})`);
      // At the end, so that every line of the test stays where it is.
      return { code: `${code}\nvoid (() => [${imports.join(", ")}]);\n`, map: null };
    },
  };
}
