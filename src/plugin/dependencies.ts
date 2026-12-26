import type { Plugin } from "vite";
import { APP, SERVER } from "./environments.ts";

const start = "@tanstack/react-start";
const core = `${start} > @tanstack/start-client-core > @tanstack/router-core`;
// Every entry that TanStack Start imports, from where it does: one that is
// missing here would be a second copy, next to the bundle. The router itself is
// always the app's, by the `dedupe` of TanStack Start's plugin.
const routerEntries = [
  "@tanstack/react-router",
  core,
  `${core}/isServer`,
  `${core}/ssr/client`,
  `${start} > @tanstack/start-client-core > seroval`,
];
const serverEntries = [
  "@tanstack/react-router/ssr/server",
  `${core}/ssr/server`,
  ...["@tanstack/history", "seroval", "cookie-es"].map(
    (name) => `${start} > @tanstack/start-server-core > ${name}`,
  ),
];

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
