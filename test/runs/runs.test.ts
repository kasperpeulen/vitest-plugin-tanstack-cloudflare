import { execFile } from "node:child_process";
import { cp, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, onTestFinished, test } from "vitest";

// What only shows in a whole run: more test files in one tab, and what a run
// says at its end.

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const vitest = fileURLToPath(new URL("../vitest.mjs", import.meta.resolve("vitest")));

/** Runs the test files of a directory, in one tab. */
function run(directory: string, ...args: string[]): Promise<{ code: number; output: string }> {
  return runIn("fast", directory, ...args);
}

/** With the mode of the environment, which wins from the one of the config. */
function runIn(
  mode: "fast" | "fidelity",
  directory: string,
  ...args: string[]
): Promise<{ code: number; output: string }> {
  const { PATH, HOME, TMPDIR, NODE_COMPILE_CACHE, PLAYWRIGHT_BROWSERS_PATH } = process.env;
  const env = {
    PATH,
    HOME,
    TMPDIR,
    NODE_COMPILE_CACHE,
    PLAYWRIGHT_BROWSERS_PATH,
    RUN: directory,
    TANSTACK_CLOUDFLARE_MODE: mode,
  };
  const command = [vitest, "run", "-c", file("vitest.config.ts"), "--no-color", ...args];
  return new Promise((resolve) => {
    execFile(process.execPath, command, { env }, (error, stdout, stderr) =>
      resolve({ code: Number(error?.code ?? 0), output: stdout + stderr }),
    );
  });
}

test("a setup file that stops the clock runs for every test file", async () => {
  const { code, output } = await run("clock");
  expect(output).toMatch(/Tests +3 passed/);
  expect(code).toBe(0);
});

test("a page gets its full height at once, with its lazy images, and its sources once", async () => {
  onTestFinished(() => rm(file("resizes/__screenshots__"), { recursive: true, force: true }));
  const { code, output } = await run("resizes", "-u");
  expect(output).toMatch(/Tests +7 passed/);
  expect(code).toBe(0);
});

test.each(["fast", "fidelity"] as const)(
  "a page renders with its fonts in %s mode",
  async (mode) => {
    onTestFinished(() => rm(file("fonts/__screenshots__"), { recursive: true, force: true }));
    const { code, output } = await runIn(mode, "fonts", "-u");
    expect(output).toMatch(/Tests +8 passed/);
    expect(code).toBe(0);
  },
);

describe("the screenshots of a run", () => {
  const screenshots = file("images/__screenshots__");
  const one = `${screenshots}/sizes.test.ts/a-small-image-mobile.png`;
  beforeEach(() => rm(screenshots, { recursive: true, force: true }));

  test("do not depend on what the tab showed before", async () => {
    const directory = `${screenshots}/sizes.test.ts`;
    const read = (name: string) => readFile(`${directory}/${name}-mobile.png`, "base64");
    // In a tab of its own.
    await run("images", "-u", "-t", "a small image");
    const alone = await read("a-small-image");
    // With `-u`, to have the others: one that differs is written again.
    const { code, output } = await run("images", "-u");
    expect(output).toMatch(/Tests +4 passed/);
    expect(code).toBe(0);
    expect(await read("a-wide-image")).not.toBe(alone);
    expect(await read("a-small-image")).toBe(alone);
    expect(await read("a-wide-image-and-then-a-small-one")).toBe(alone);
  });

  test("are all compared, or the run fails", async () => {
    await run("images", "-u");
    await cp(one, `${screenshots}/sizes.test.ts/renamed-mobile.png`);
    const all = await run("images");
    expect(all.output).toMatch(/Tests +4 passed/);
    expect(all.output).toContain("sizes.test.ts/renamed-mobile.png");
    expect(all.code).toBe(1);
    // Not of a test that did not run.
    const part = await run("images", "-t", "then");
    expect(part.output).toContain("2 screenshots compared");
    expect(part.code).toBe(0);
    // Also when no other test file is next to it.
    const moved = file("images/moved/__screenshots__/gone.test.ts/a-small-image-mobile.png");
    await cp(one, moved);
    onTestFinished(() => rm(file("images/moved"), { recursive: true }));
    const gone = await run("images", "-t", "then");
    expect(gone.output).toContain("gone.test.ts/a-small-image-mobile.png");
    expect(gone.output).not.toContain("renamed");
    expect(gone.code).toBe(1);
  });
});
