import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Reporter, TestModule, TestProject, Vitest } from "vitest/node";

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
    const own = modules.filter(({ project }) => project.config.setupFiles.includes(this.#setup));
    const left = [...new Set(own.flatMap(leftOut))].sort();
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

const directoryOf = ({ config }: TestProject) =>
  config.browser.expect?.toMatchScreenshot?.screenshotDirectory ?? "__screenshots__";

/** The screenshots next to a test file that no test compared, once all of its tests have passed. */
function leftOut({ moduleId, project, children }: TestModule): string[] {
  const directory = path.dirname(moduleId);
  const screenshots = path.join(directory, directoryOf(project));
  if (!existsSync(screenshots)) return [];
  const tests = [...children.allTests()];
  const passed = tests.length > 0 && tests.every((test) => test.result().state === "passed");
  return readdirSync(screenshots, { recursive: true, encoding: "utf8" })
    .filter((name) => {
      if (!name.endsWith(".png") || compared.has(path.join(screenshots, name))) return false;
      const [testFile] = name.split(path.sep) as [string];
      return testFile === path.basename(moduleId)
        ? passed
        : !existsSync(path.join(directory, testFile));
    })
    .map((name) => path.join(screenshots, name));
}
