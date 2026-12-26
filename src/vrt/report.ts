import { existsSync, globSync } from "node:fs";
import path from "node:path";
import type { Reporter, TestModule, TestProject, Vitest } from "vitest/node";
import { viewports } from "./viewports.ts";

// Says how many screenshots a run compared, and fails one that left some out.
// A screenshot is only compared by a hook after its test: without that hook, or
// that test, a run would pass that has not looked.

const compared = new Set<string>();

/** Keeps that a test compares `file`, or writes it. */
export function comparing(file: string): string {
  compared.add(path.normalize(file));
  return file;
}

/** Reports on the test files of the projects with the setup file `setup`. */
export function reportScreenshots(vitest: Vitest, setup: string): void {
  const reporters = vitest.config.reporters as unknown[];
  if (!reporters.some((reporter) => reporter instanceof Report)) {
    reporters.push(new Report(vitest, setup));
  }
}

class Report implements Reporter {
  #vitest: Vitest;
  #setup: string;

  constructor(vitest: Vitest, setup: string) {
    this.#vitest = vitest;
    this.#setup = setup;
  }

  onTestRunStart(): void {
    compared.clear();
  }

  onTestRunEnd(modules: readonly TestModule[]): void {
    const { config, logger } = this.#vitest;
    // The runs that it merges have reported on theirs.
    if (config.mergeReports) return;
    const projects = new Set(modules.map(({ project }) => project));
    const own = [...projects].filter((it) => it.config.setupFiles.includes(this.#setup));
    if (own.length === 0) return;
    const left = [...new Set(own.flatMap((project) => leftOut(project, modules)))].sort();
    // Not on stdout, where a reporter can write JSON.
    logger.error(`${compared.size} screenshots compared`);
    if (left.length === 0) return;
    const files = left.map((file) => `  ${path.relative(config.root, file)}`);
    logger.error(
      [
        `No test compared ${left.length} others. Of a test that is gone, delete them:`,
        ...files,
      ].join("\n"),
    );
    if (!config.watch) process.exitCode = 1;
  }
}

/**
 * The screenshots of `project` that no test compared: of a test file whose tests
 * have all passed, and of one that is gone.
 */
function leftOut(project: TestProject, modules: readonly TestModule[]): string[] {
  const { browser, dir, root } = project.config;
  const directory = browser.expect?.toMatchScreenshot?.screenshotDirectory ?? "__screenshots__";
  // Those of src/vrt/setup.ts: a test can have written others here itself.
  const names = viewports.map(({ name }) => name).join(",");
  const files = globSync(`**/${directory}/**/*-{${names}}.png`, {
    cwd: dir ?? root,
    exclude: ["**/node_modules/**"],
  });
  const passed = new Map(
    modules
      .filter((module) => module.project === project)
      .map(({ moduleId, children }) => {
        const tests = [...children.allTests()];
        const all = tests.length > 0 && tests.every((test) => test.result().state === "passed");
        return [path.normalize(moduleId), all];
      }),
  );
  return files
    .map((file) => path.resolve(dir ?? root, file))
    .filter((file) => {
      if (compared.has(file)) return false;
      const [before, after] = file.split(`${path.sep}${directory}${path.sep}`) as [string, string];
      const testFile = path.join(before, after.split(path.sep)[0]!);
      if (existsSync(testFile)) return passed.get(testFile);
      return project.matchesTestGlob(testFile, () => "");
    });
}
