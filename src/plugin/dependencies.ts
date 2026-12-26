import type { Plugin } from "vite";
import { APP, SERVER } from "./environments.ts";

/**
 * No source map for the packages that Vite serves file by file. It would make
 * one for each file and put it in the response: 3 MB for that of SQLite, for
 * every tab. After `rsc:dependency-source-map` of the core, for `react_client`.
 */
export function dependencySourceMaps(): Plugin {
  return {
    name: "tanstack-cloudflare:dependency-source-maps",
    enforce: "pre",
    applyToEnvironment: ({ name }) => name === SERVER,
    transform: {
      filter: { id: /\/node_modules\// },
      handler: (code) => ({ code, map: { mappings: "" } }),
    },
  };
}

const router = "@tanstack/react-start > @tanstack/react-router";
const core = `${router} > @tanstack/router-core`;
// Every entry that TanStack Start imports. One that is missing here would be a
// second copy of the router, next to the bundle.
const routerEntries = [
  router,
  core,
  `${core}/isServer`,
  `${core}/ssr/client`,
  `${core} > @tanstack/history`,
  `${core} > seroval`,
];
const serverEntries = [`${router}/ssr/server`, `${core}/ssr/server`, `${core} > cookie-es`];

/**
 * TanStack Router as one bundle, with what only it needs, in place of 110
 * files for every tab. TanStack Start's plugin has Vite leave it out, for its
 * compiler, which finds nothing to compile in it.
 */
export function bundledRouter(): Plugin {
  return {
    name: "tanstack-cloudflare:bundled-router",
    configEnvironment(name, { optimizeDeps }) {
      if (name !== APP && name !== SERVER) return;
      if (optimizeDeps?.exclude) {
        optimizeDeps.exclude = optimizeDeps.exclude.filter((id) => id !== "@tanstack/react-router");
      }
      return {
        optimizeDeps: {
          include: name === SERVER ? [...routerEntries, ...serverEntries] : routerEntries,
        },
      };
    },
  };
}
