import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { normalizePath, type Plugin, type ResolvedConfig } from "vite";
import type {} from "vitest/config";
import { isSplat, pathsIn, type Route, routesAt } from "./route-lookup.ts";
import { fileOf, own, testFiles } from "./server-code.ts";
import { type AppDirectories, watchTests } from "./watch-tests.ts";

// `vitest --changed` and `vitest related` find the test files of a change by
// what they import, and a test that opens a URL does not import the app. So a
// change of a route would find no test, and the run would pass.
//
// Vitest reads those imports in Vite's `ssr` environment, also for a test file
// of Browser Mode. Nothing runs there, as the app and its tests have other
// environments. So there, and only there, a module imports the routes that its
// code names: a test the pages it opens, and a page those it links to.
//
// Of a page that a test names, the pages it leads to count too, and no further:
// in most apps every page leads to every other one in a few steps. So a page
// that is led to is imported as one that leads nowhere, which `NOWHERE` in its
// id says, and in that of all it imports. The layouts around a page and the
// modules that the app starts with are too: a menu has links to everything.
//
// A helper of the tests often has the paths of many pages, and a test uses a few.
// So what a test file imports only counts for the pages it names if the test names
// none itself, and else for those it opens, like a `signIn()`. A setup file is of
// every test, and opens no page for them by naming it. And what the tests import of
// the app itself, like its schema, is no page.
//
// Watch mode asks the same graph: see watch-tests.ts. After related-lookup.ts
// of @kasperpeulen/vitest-plugin-rsc.

/** The Vite environment that Vitest reads the imports of a test file in. */
export const LOOKUP = "ssr";

export interface App extends AppDirectories {
  /** The modules that the app starts with, by the name that a test file can import them by. */
  entries: string[];
  /** The module that TanStack generates, which imports every route. */
  routeTree: string;
  /** None when TanStack's generator is off: then every test imports every route. */
  routes: Route[];
  /** The directory of its code. */
  sources: string;
  basepath?: string;
  /** Its files that are of every page, like its migrations and stylesheets. */
  files: string[];
}

const NOWHERE = "tanstack-cloudflare-nowhere";
const leadsNowhere = (id: string) => id.includes(NOWHERE);
const nowhere = (id: string) =>
  leadsNowhere(id) ? id : `${id}${id.includes("?") ? "&" : "?"}${NOWHERE}`;

const isDependency = (file: string) => file.includes("/node_modules/") || file.startsWith(own);
export const isScript = (file: string) => /\.[cm]?[jt]sx?$/.test(file);
// What a Worker imports as bytes or text:
// https://developers.cloudflare.com/workers/vite-plugin/reference/non-javascript-modules/
// Not a `.wasm`: for a browser that is a module, with imports of its own.
const isData = (id: string) => /\.(bin|html|sql|txt|wasm\?module)$/.test(id);

/** The files in `directory`, and in those in there. */
export function filesIn(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return (
    readdirSync(directory, { recursive: true })
      .map((file) => path.join(directory, String(file)))
      // Not the directories: the app can have a page at the same path.
      .filter((file) => statSync(file, { throwIfNoEntry: false })?.isFile())
  );
}

/** Has `vitest --changed`, `vitest related` and watch mode find the tests of a change of the app. */
export function relatedTests(appOf: (config: ResolvedConfig) => App): Plugin {
  let isTestFile: (file: string) => boolean;
  let isSetupFile: (file: string) => boolean;
  let app: App | undefined;
  /** The ids of the test files that name a page. */
  const knowsItsPages = new Set<string>();
  // Only `transform()` below imports one by its path.
  const isRoute = (id: string) => !!app?.routes.some(({ files }) => files.includes(id));
  const isInApp = (id: string) => !!app && normalizePath(id).startsWith(app.sources);
  const plugin: Plugin = {
    name: "tanstack-cloudflare:related-tests",
    apply: "serve",
    enforce: "post",
    applyToEnvironment: ({ name }) => name === LOOKUP,
    configResolved(config) {
      // Not a setup file: a change of what that imports would run every test.
      isTestFile = testFiles(config, []);
      const isOfTests = testFiles(config);
      isSetupFile = (file) => isOfTests(file) && !isTestFile(file);
    },
    // After TanStack's generator, which runs as the config is resolved.
    configureVitest({ vitest, project }) {
      app = appOf(project.vite.config);
      // Vitest can keep a compiled module by its code and the names of the plugins, and these
      // imports depend on the app too. Its `defineCacheKeyGenerator()` does nothing in Browser
      // Mode: https://github.com/vitest-dev/vitest/issues/12154
      const key = createHash("sha1").update(JSON.stringify(app)).digest("hex");
      plugin.name = `tanstack-cloudflare:related-tests:${key}`;
      if (vitest.config.watch) watchTests(vitest, project, app);
    },
    resolveId: {
      order: "pre",
      async handler(id, importer, options) {
        // Vite has an `index.html` import the URLs of a module that Vitest kept, which are as they should.
        if (!importer || importer.endsWith(".html") || leadsNowhere(id) || isRoute(id)) return;
        const ends =
          leadsNowhere(importer) || knowsItsPages.has(importer) || isSetupFile(fileOf(importer));
        // One in the app stays there.
        if (!ends && isInApp(importer) && !isTestFile(fileOf(importer))) return;
        const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });
        if (!resolved || !path.isAbsolute(resolved.id) || isDependency(resolved.id))
          return resolved;
        // Only a script names routes, and Vite knows a file like a `.json` by the end of its id.
        if (!isScript(fileOf(resolved.id)) || (!ends && !isInApp(resolved.id))) return resolved;
        return { ...resolved, id: nowhere(resolved.id) };
      },
    },
    load: {
      order: "pre",
      handler(id) {
        // Vite cannot read them as code, and Vitest counts what fails as changed: every test that
        // reaches one would run for any change.
        if (isData(id)) return "";
        // Tailwind watches every file that it finds a class in, so each of them
        // would be of its stylesheet, and that one is of every page.
        const file = fileOf(id);
        if (!app || !/\.(css|pcss|postcss)$/.test(file) || !path.isAbsolute(file)) return;
        if (isDependency(file) || !existsSync(file)) return;
        if (/tailwind/.test(readFileSync(file, "utf8"))) return "";
      },
    },
    async transform(code, id) {
      const file = fileOf(id);
      if (!app || !isScript(file) || !path.isAbsolute(file) || isDependency(file)) return;
      const { basepath, entries, files, routes, routeTree } = app;
      if (file === routeTree && routes.length) {
        return { code: "export const routeTree = {};", map: null };
      }
      const imports: string[] = [];
      const add = (pages: Route[], as = (file: string) => file) => {
        for (const { files, layouts } of pages) {
          // A route names itself.
          if (!files.includes(file)) imports.push(...files.map(as), ...layouts.map(nowhere));
        }
      };
      // What a Web Worker imports, which Vite compiles apart.
      if (/[?&](shared)?worker\b/.test(id)) imports.push(file);
      const isTest = isTestFile(file);
      const { named, opened } = pathsIn(code, isTest || !isInApp(file) || undefined);
      const pagesOf = (paths: (string | undefined)[]) =>
        paths.flatMap((path) => (path ? routesAt(path, routes, basepath) : []));
      const pages = pagesOf(opened);
      add(pages);
      if (!leadsNowhere(id) && !isSetupFile(file)) {
        const others = pagesOf(named);
        add(others, isTest ? undefined : nowhere);
        pages.push(...others);
      }
      const isKnown = isTest && pages.some(({ path }) => !isSplat(path));
      // A URL in a variable is one that the test names elsewhere. If it names none, it can be any.
      if (isTest && !isKnown && opened.length) add(routes);
      if (isKnown) knowsItsPages.add(id);
      else knowsItsPages.delete(id);
      if (isTest) {
        for (const entry of entries) {
          const resolved = await this.resolve(entry, id);
          if (resolved && path.isAbsolute(resolved.id)) imports.push(nowhere(resolved.id));
        }
        // A test next to the code it tests is not of the app.
        for (const file of files) if (!isTestFile(normalizePath(file))) this.addWatchFile(file);
        // Its references, for a change of one without a change of the page.
        const screenshots = path.join(path.dirname(file), "__screenshots__", path.basename(file));
        for (const image of filesIn(screenshots)) this.addWatchFile(image);
      }
      if (!imports.length) return;
      const lines = [...new Set(imports)].map((id) => `import(${JSON.stringify(id)})`);
      // At the end, so that every line of the module stays where it is.
      return { code: `${code}\nvoid (() => [${lines.join(", ")}]);\n`, map: null };
    },
  };
  return plugin;
}
