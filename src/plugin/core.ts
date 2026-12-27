import "./compile-cache.ts";
import { normalizePath, type Plugin } from "vite";
import { coverage } from "./coverage.ts";
import { dependencyTransformPlugin } from "./dependency-transforms.ts";
import { APP, SERVER } from "./environments.ts";
import { mswDependenciesPlugin } from "./msw-dependencies.ts";
import { isDependency, pageServer } from "./page-server.ts";
import { own } from "./server-code.ts";
import { viteClient } from "./vite-client.ts";

// An environment that a module runner in the tab evaluates, next to the one of
// the tests: its channel to the dev server, and what makes both fast. It
// started as the core of @kasperpeulen/vitest-plugin-rsc.

export const corePlugins = (): Plugin[] => [
  viteClient(),
  pageServer(),
  mswDependenciesPlugin(),
  dependencySourceMaps(),
  dependencyTransformPlugin(),
  coverage(),
  appOptimizer(),
];

// The page gets a module of the app's browser code with its source map in it,
// and a dependency has megabytes of those: more than its code. They are also
// what takes Vite longest when it compiles a pre-bundled dependency for a
// module runner. So a dependency goes without. An error in one is reported at
// its place in the compiled dependency.
//
// The browser gets a module over HTTP with its source map in it too, which
// Vite encodes again for every response, and every page asks for every
// module. Without a source map there goes what has none to lose: a
// pre-bundled dependency, which keeps the URL of its own map file, and the
// built files and the virtual modules of this package, for each of which Vite
// would make one of the module itself.
function dependencySourceMaps(): Plugin {
  const isBuilt = !import.meta.url.endsWith(".ts");
  const isOwn = (id: string) =>
    id.startsWith("\0virtual:tanstack-cloudflare/") ||
    (isBuilt && normalizePath(id).startsWith(own));
  return {
    name: "tanstack-cloudflare:dependency-source-maps",
    // Before a plugin with a source map of its own, which Vite then drops
    // without combining the two.
    enforce: "pre",
    transform(code, id) {
      const { environment } = this;
      if (environment.mode !== "dev") return;
      const withoutSourceMap =
        environment.name === APP
          ? isDependency(environment, id)
          : environment.name === SERVER &&
            (!!environment.depsOptimizer?.isOptimizedDepFile(id) || isOwn(id));
      if (!withoutSourceMap) return;
      // What Rollup takes for a module without a source map. Vite keeps the
      // source map of the file when a module comes out of its plugins as it
      // went in, so it does not: a line more at the end moves nothing.
      return { code: `${code}\n`, map: { mappings: "" } };
    },
  };
}

/** The environment has a dependency optimizer of its own, which leaves out what Vitest's does. */
function appOptimizer(): Plugin {
  return {
    name: "tanstack-cloudflare:app-optimizer",
    // Vitest has the excludes once the config is resolved. Optimizers start on
    // listen, after this.
    configureServer({ config: { environments } }) {
      const { optimizeDeps } = environments[APP]!;
      const excluded = [environments[SERVER]!.optimizeDeps.exclude, optimizeDeps.exclude];
      optimizeDeps.exclude = [...new Set(excluded.flatMap((ids) => ids ?? []))];
    },
  };
}
