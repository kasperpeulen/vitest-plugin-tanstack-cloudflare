import path from "node:path";
import type { TestModule } from "vitest/node";

/** The test files of a run, by name, and whether they passed. */
export type Run = Record<string, boolean>;

/** Says of every run which test files it had, for watch.test.ts. */
export default class {
  #run: Run = {};
  onTestRunEnd(modules: readonly TestModule[]) {
    this.#run = Object.fromEntries(
      modules.map((module) => [path.basename(module.moduleId, ".test.ts"), module.ok()]),
    );
  }
  // Only now a change starts the next one.
  onWatcherStart() {
    process.stdout.write(`run: ${JSON.stringify(this.#run)}\n`);
  }
}
