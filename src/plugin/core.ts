import { vitestPluginRSC } from "@kasperpeulen/vitest-plugin-rsc";
import type { Plugin } from "vite";

// The core of e2e-stories, @kasperpeulen/vitest-plugin-rsc: an environment of
// the page that a module runner in the tab evaluates, its channel to the dev
// server, and what makes both fast. It comes with React Server Components,
// which TanStack Start's server does not render. So this takes the plugins
// that know nothing of them.

const core = [
  "rsc:page-vite-client",
  "vitest-plugin-rsc:static-build",
  "rsc:run-in-browser",
  "rsc:msw-dependencies",
  "rsc:dependency-source-map",
  "rsc:dependency-transforms",
  "rsc:react-client-coverage",
  "rsc:runner-environment-optimizer:react_client",
];

/** The environment that the core evaluates in the page, next to Vitest's `client`. */
export const BROWSER = "react_client";

export function corePlugins(): Plugin[] {
  const plugins = vitestPluginRSC().filter(({ name }) => core.includes(name));
  const missing = core.filter((name) => !plugins.some((plugin) => plugin.name === name));
  if (missing.length) {
    throw new Error(`@kasperpeulen/vitest-plugin-rsc has no plugin ${missing.join(", ")}.`);
  }
  // Its config of the environments has the conditions of React Server Components.
  return plugins.map((plugin) =>
    plugin.name === "rsc:run-in-browser" ? { ...plugin, config: undefined } : plugin,
  );
}
