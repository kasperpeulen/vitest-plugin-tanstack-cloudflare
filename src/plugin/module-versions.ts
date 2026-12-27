import type { DevEnvironment, EnvironmentModuleGraph, EnvironmentModuleNode } from "vite";

// The version of the modules of an environment, as Vite's module graph has
// them. A page keeps the modules it fetched for its next page loads for as
// long as the version stays: see src/page/modules.ts.

// When Vite last invalidated the module, or 0: for a change of its file, or
// of a module it imports, also through others, and when a plugin says so.
// Each invalidation takes a new time from Vite's clock, and a change of a
// file stamps its modules and their importers as Vite sees it, before its
// HMR does.
const invalidatedAt = (node: EnvironmentModuleNode) =>
  Math.max(node.lastInvalidationTimestamp, node.lastHMRTimestamp);

/** When Vite last invalidated a module of the graph, or 0. */
export function versionOf(graph: EnvironmentModuleGraph): number {
  let version = 0;
  for (const node of graph.idToModuleMap.values()) {
    version = Math.max(version, invalidatedAt(node));
  }
  return version;
}

/**
 * Calls `changed` in the microtask after Vite invalidated modules of the
 * environment: once, however many modules an invalidation reaches, like
 * `invalidateAll()` of the optimizer. So before any answer to the page that has
 * a module of after the invalidation, which the server sends after an `await`.
 *
 * Every invalidation that changes the code of a module goes through the
 * graph's `invalidateModule()`: for a change of a file that Vite's watcher
 * sees, one that Vitest's watcher tells the graph of itself, which a plugin
 * hears of in no hook, the optimizer's, and a plugin's own. So that is where
 * it is heard. Vite's HMR stamps a module that an update no longer imports
 * without it: that changes no code, but moves the version of `versionOf()`,
 * which the page then sees at its next question.
 */
export function onInvalidation({ moduleGraph }: DevEnvironment, changed: () => void): void {
  let pending = false;
  const invalidate = moduleGraph.invalidateModule;
  moduleGraph.invalidateModule = function (...args) {
    if (!pending) {
      pending = true;
      queueMicrotask(() => {
        pending = false;
        changed();
      });
    }
    return invalidate.apply(this, args);
  };
}
