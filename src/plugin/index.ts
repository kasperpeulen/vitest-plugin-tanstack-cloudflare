import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { normalizePath, type Plugin, type PluginOption } from "vite";
import {
  missingPackages,
  optimizerPlugin,
  own,
  serverCode,
  serverCodeKey,
  serverEnv,
  serverStyles,
  webWorkers,
} from "./server-code.ts";
import type { Bindings } from "../cloudflare/bindings.ts";
import { APP, type Environments, renameEnvironments, SERVER } from "./environments.ts";
import { cachedStyles } from "./cached-styles.ts";
import { corePlugins } from "./core.ts";
import { bundledRouter } from "./dependencies.ts";
import { elementRequests } from "./element-requests.ts";
import { resolveSpeedFeatures, type ModeOptions } from "./mode.ts";
import { relatedTests } from "./related-tests.ts";
import { type Route, routesOf } from "./route-lookup.ts";
import { staticBuild, type StaticBuild } from "./static-build.ts";

export type { Bindings };

export interface Options extends Bindings, ModeOptions {
  /**
   * The module of the Worker, from the root of the project: its default
   * export answers every request. Default: TanStack Start's own server entry,
   * which is `src/server.ts` when there is one.
   */
  main?: string;
  /** The options of TanStack Start's own Vite plugin, as in the app's `vite.config.ts`. */
  start?: Parameters<typeof tanstackStart>[0];
  /**
   * The Vite environment that a static build of your pages is, with the code
   * of the server in it. Default: `"client"`. A dev server and Vitest always
   * have it in `client`.
   */
  serverEnvironment?: string;
}

export type { Mode, SpeedOptions } from "./mode.ts";

const source = import.meta.url.endsWith(".ts");
const extension = source ? "ts" : "js";
const local = (file: string) => fileURLToPath(new URL(`../${file}.${extension}`, import.meta.url));

const asyncHooks = local("page/async-hooks");

const OPTIONS = "virtual:tanstack-cloudflare/options";
const FILES = "virtual:tanstack-cloudflare/files";
const MAIN = "virtual:tanstack-cloudflare/main";
const CLIENT = "virtual:tanstack-cloudflare/client";
const SERVER_ENTRY = "virtual:tanstack-start-server-entry";
const CLIENT_ENTRY = "virtual:tanstack-start-client-entry";
const START_MANIFEST = "tanstack-start-manifest:v";
const SERVER_FN_RESOLVER = "#tanstack-start-server-fn-resolver";

// What TanStack's compiler has to see, and what this package puts in the place
// of a module: Vite does not bundle these ahead.
const startPackages = [
  CLIENT_ENTRY,
  SERVER_ENTRY,
  "@tanstack/react-start",
  "@tanstack/start-client-core",
  "@tanstack/start-server-core",
  "@tanstack/start-storage-context",
  "node:async_hooks",
  "async_hooks",
  "node:stream",
  "cloudflare:workers",
  "cloudflare:workflows",
];

/** Runs a TanStack Start app on Cloudflare Workers in the tab of a Vitest Browser Mode test. */
export function tanstackCloudflare(options: Options = {}): PluginOption {
  const environments: Environments = { server: SERVER };
  const build = staticBuild(environments);
  let routes: Route[] = [];
  const start = withRoutes(options.start, (found) => (routes = found));
  return [
    page(options, environments, build),
    build.plugins,
    corePlugins(),
    elementRequests(sourcesOf(options)),
    cachedStyles(),
    renameEnvironments(tanstackStart(start), environments),
    serverEnv(environments),
    serverStyles(environments, sourcesOf(options)),
    serverCode(environments),
    webWorkers(environments, local("page/worker")),
    missingPackages(environments),
    bundledRouter(),
    relatedTests(({ root, publicDir }) => ({
      entries: [
        mainOf(options, root),
        CLIENT_ENTRY,
        "#tanstack-router-entry",
        "#tanstack-start-entry",
      ],
      routes,
      sources: `${normalizePath(path.resolve(root, sourcesOf(options)))}/`,
      basepath: options.start?.router?.basepath,
      routeTree: normalizePath(
        path.resolve(
          root,
          sourcesOf(options),
          options.start?.router?.generatedRouteTree ?? "routeTree.gen.ts",
        ),
      ),
      files: [
        // A global setup can still have to make them.
        ...migrationsOf(options, root).filter(existsSync).flatMap(migrationFiles),
        // Stylesheets, with their fonts and images. The imports show the rest.
        ...filesIn(path.resolve(root, sourcesOf(options))).filter(
          (file) => !/\.[cm]?[jt]sx?$/.test(file),
        ),
        ...filesIn(publicDir),
      ],
      directories: [...migrationsOf(options, root), ...(publicDir ? [publicDir] : [])],
      modules: [`\0${OPTIONS}`, `\0${FILES}`],
    })),
  ];
}

type StartOptions = NonNullable<Options["start"]>;

/** TanStack Start's options, with a plugin of its route generator that hands over the routes. */
function withRoutes(start: StartOptions = {}, found: (routes: Route[]) => void): StartOptions {
  const plugin: NonNullable<NonNullable<StartOptions["router"]>["plugins"]>[number] = {
    name: "tanstack-cloudflare:routes",
    onRouteTreeChanged: ({ routeNodes, rootRouteNode, acc }) =>
      found(routesOf(routeNodes, rootRouteNode, acc.routePiecesByPath)),
  };
  return {
    ...start,
    router: { ...start.router, plugins: [...(start.router?.plugins ?? []), plugin] },
  };
}

/** The module of the Worker, as another module can import it. */
const mainOf = ({ main }: Options, root: string) =>
  main ? path.resolve(root, main) : SERVER_ENTRY;

/** The directory of the app's sources, as it is in a URL: without `./` or a `/` at the end. */
const sourcesOf = ({ start }: Options) => path.posix.join(start?.srcDirectory ?? "src", ".");

type TestOptions = {
  setupFiles?: string | string[];
  browser?: { dependencySourcemaps?: boolean };
};

function page(options: Options, environments: Environments, build: StaticBuild): Plugin {
  let root = process.cwd();
  let start: string | undefined;
  return {
    name: "tanstack-cloudflare",
    enforce: "pre",
    config(config, { command }) {
      if (command === "build") environments.server = options.serverEnvironment ?? SERVER;
      root = path.resolve(config.root ?? process.cwd());
      // React and every other package run what they run on a deployment.
      process.env.NODE_ENV = "production";
      const sources = `${sourcesOf(options)}/**/*.{ts,tsx,js,jsx}`;
      // Before those of the project: their hooks after a test, which run in
      // reverse, still have its page.
      const test = ((config as { test?: TestOptions }).test ??= {});
      test.setupFiles = [local("page/setup"), ...[test.setupFiles ?? []].flat()];
      const alias = {
        "node:async_hooks": asyncHooks,
        async_hooks: asyncHooks,
        "cloudflare:workers": local("cloudflare/workers"),
        "cloudflare:workflows": local("cloudflare/workflows"),
        // TanStack's renderer imports it for Node.js, and does not use it here.
        "node:stream": local("page/node-stream"),
      };
      return {
        resolve: { alias },
        // Without the CSS that Vitest's own page has for `html` and `body`: a
        // browser does not have it, and it can win from the app's.
        test: {
          browser: {
            testerHtmlPath: fileURLToPath(new URL("../page/tester.html", import.meta.url)),
            // They are most of what a tab loads: 3 MB for SQLite alone.
            dependencySourcemaps: test.browser?.dependencySourcemaps ?? false,
          },
        },
        environments: {
          [environments.server]: {
            // `worker` before what a browser gets: React's server renderer for a
            // scheduler of messages, and TanStack's code for a server.
            resolve: { conditions: ["worker", "module", "production"] },
            optimizeDeps: {
              // Has TanStack add what it needs of React.
              noDiscovery: false,
              rolldownOptions: {
                plugins: [optimizerPlugin()],
                transform: {
                  define: {
                    // Vite keys its cache on this, and not on the plugins.
                    ...serverCodeKey,
                    // Vitest has Vite leave it in, and with it all of React's
                    // builds for development.
                    "process.env.NODE_ENV": '"production"',
                  },
                },
              },
              entries: [sources],
              exclude: [
                ...startPackages,
                "@sqlite.org/sqlite-wasm",
                // Of the page itself, where Vite does not look for them: it would find them as the
                // first page loads, bundle again, and reload that page.
                "@kasperpeulen/dom-locators",
                "vite/module-runner",
                "vitest-plugin-tanstack-cloudflare",
              ],
            },
          },
          [APP]: {
            consumer: "client",
            resolve: { conditions: ["browser", "module", "production"] },
            dev: { moduleRunnerTransform: true, preTransformRequests: false },
            optimizeDeps: { entries: [sources], exclude: startPackages },
          },
        },
      };
    },
    resolveId: {
      order: "pre",
      handler(id, importer) {
        if ([OPTIONS, MAIN, FILES].includes(id)) return `\0${id}`;
        // A file of this package under one URL. Vite adds the version of the
        // dependencies to some imports of a file in `node_modules`, which
        // would give the bindings of the test and the Worker's a copy each.
        const file = path.posix.resolve(path.posix.dirname(importer ?? "/"), id);
        if (/^[./]/.test(id) && file.startsWith(own)) return file;
        // Without the `#`, which would start the fragment of a URL.
        // A build has Start's own, with the ids of its compiler there.
        const { name, mode } = this.environment;
        if (id === SERVER_FN_RESOLVER && name === environments.server && mode !== "build") {
          return "\0virtual:tanstack-cloudflare/server-functions";
        }
        // Its scripts would load the app's browser code as the server's.
        if (id === START_MANIFEST) return `\0${START_MANIFEST}`;
        // Where Start's client hydrates: see src/browser/hydrate.ts.
        if (id === "@tanstack/router-core/ssr/client" && importer) {
          if (hydratesStart.test(importer)) {
            start = importer;
            return local("browser/hydrate");
          }
          // Start's own copy, which this package does not depend on.
          if (importer === local("browser/hydrate")) return this.resolve(id, start);
        }
        if (id === CLIENT) return local("browser/client");
      },
    },
    load(id) {
      if (id === `\0${MAIN}`) {
        const main = JSON.stringify(mainOf(options, root));
        return `export * from ${main};\nexport { default } from ${main};`;
      }
      if (id === `\0${OPTIONS}`) return optionsModule(options, root);
      if (id === `\0${FILES}`)
        return filesModule(this.environment.config, sourcesOf(options), build);
      if (id === `\0${START_MANIFEST}`) {
        return "export const tsrStartManifest = () => ({ routes: {} });";
      }
      if (id === "\0virtual:tanstack-cloudflare/server-functions") {
        return serverFunctionsModule;
      }
    },
  };
}

// TanStack's dev server checks an id with a request of its own before every
// call. The ids here come from the same compiler in the same tab.
const hydratesStart = /\/start-client-core\/.*\/client\/hydrateStart\.js/;

const serverFunctionsModule = `
const functions = new Map();
export function getServerFnById(id) {
  let fn = functions.get(id);
  if (!fn) {
    const { file, export: name } = JSON.parse(atob(id.replaceAll("-", "+").replaceAll("_", "/")));
    functions.set(id, (fn = import(/* @vite-ignore */ file).then((module) => module[name])));
  }
  return fn;
}`;

function optionsModule(options: Options, root: string): string {
  const { d1, r2, rateLimits, durableObjects, workflows, vars } = options;
  const migrations = Object.fromEntries(
    Object.entries(options.d1 ?? {}).map(([name, { migrations }]) => [
      name,
      migrationFiles(path.resolve(root, migrations)).map((file) => readFileSync(file, "utf8")),
    ]),
  );
  const value = {
    speedFeatures: resolveSpeedFeatures(options, process.env),
    bindings: { d1, r2, rateLimits, durableObjects, workflows, vars },
    migrations,
  };
  return `export default ${JSON.stringify(value)};`;
}

/** The directories with the migrations of the databases. */
const migrationsOf = ({ d1 = {} }: Options, root: string) =>
  Object.values(d1).map(({ migrations }) => path.resolve(root, migrations));

/** The migrations of drizzle-kit or wrangler in `directory`, in order. */
function migrationFiles(directory: string): string[] {
  return readdirSync(directory)
    .sort()
    .flatMap((entry) => {
      const file = path.join(directory, entry);
      if (entry.endsWith(".sql")) return [file];
      if (!statSync(file).isDirectory()) return [];
      return readdirSync(file)
        .filter((name) => name === "migration.sql")
        .map((name) => path.join(file, name));
    });
}

/** The files in `directory`, and in those in there. */
function filesIn(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return (
    readdirSync(directory, { recursive: true })
      .map((file) => path.join(directory, String(file)))
      // Not the directories: the app can have a page at the same path.
      .filter((file) => statSync(file, { throwIfNoEntry: false })?.isFile())
  );
}

function filesModule(
  { publicDir: directory, base, command }: { publicDir: string; base: string; command: string },
  sources: string,
  { pageInfo }: StaticBuild,
): string {
  const paths = filesIn(directory).map((file) =>
    path.posix.join(
      command === "build" ? base : "/",
      normalizePath(path.relative(directory, file)),
    ),
  );
  return `export const publicFiles = ${JSON.stringify(paths)};
export const sources = ${JSON.stringify(sources)};
export const build = ${JSON.stringify(pageInfo())};`;
}
