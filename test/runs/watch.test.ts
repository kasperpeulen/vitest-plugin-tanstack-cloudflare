import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";
import type { Run } from "./watch-reporter.ts";

// Which tests a change runs in watch mode, and that they see the change: a
// whole `vitest --watch`, on a copy of the app.

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const vitest = fileURLToPath(new URL("../vitest.mjs", import.meta.resolve("vitest")));

async function watch(mode: "fast" | "fidelity") {
  // Next to the app, which finds its packages from there.
  const directory = file(`../watched/${mode}`);
  const app = path.join(directory, "app");
  const tests = path.join(directory, "tests");
  await rm(directory, { recursive: true, force: true });
  await cp(file("../app"), app, {
    recursive: true,
    filter: (source) => path.basename(source) !== "node_modules",
  });
  await cp(file("watch"), tests, { recursive: true });

  const args = [
    "--watch",
    "-c",
    file("vitest.config.ts"),
    "--testTimeout=3000",
    "--reporter",
    file("watch-reporter.ts"),
  ];
  const child = spawn(process.execPath, [vitest, ...args], {
    env: {
      ...process.env,
      VITEST: "",
      RUN: "watch",
      APP: app,
      TESTS: tests,
      TANSTACK_CLOUDFLARE_MODE: mode,
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  onTestFinished(async () => {
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await exited;
    await rm(directory, { recursive: true, force: true });
  });
  const lines = createInterface(child.stdout)[Symbol.asyncIterator]();
  /** The tests of the next run, with whether they passed. */
  const next = async (): Promise<Run> => {
    for (;;) {
      const { value, done } = await lines.next();
      if (done) throw new Error("Vitest stopped.");
      if (value.startsWith("run: ")) return JSON.parse(value.slice(5)) as Run;
    }
  };
  return {
    next,
    /** Changes a file, or makes it, and gives the run after it. */
    async change(name: string, edit: (code: string) => string) {
      const changed = path.join(directory, name);
      const code = await readFile(changed, "utf8").catch(() => "");
      await mkdir(path.dirname(changed), { recursive: true });
      await writeFile(changed, edit(code));
      return next();
    },
    remove: (name: string) => rm(path.join(directory, name)),
  };
}

test.each(["fast", "fidelity"] as const)("a change runs its tests in %s mode", async (mode) => {
  const { next, change, remove } = await watch(mode);
  const all = { any: true, form: true, home: true, people: true, worker: true };
  expect(await next()).toEqual(all);

  // Of a route, once Vitest has read what the tests import. Before that: every test.
  // `any` opens a URL in a variable, which can be of any route.
  await expect
    .poll(() => change("app/src/routes/people.tsx", (code) => `${code}\n`), { timeout: 20_000 })
    .toEqual({ any: true, people: true });
  const rename = (from: string, to: string) => (code: string) => code.replace(from, to);
  const people = "app/src/routes/people.tsx";
  expect(await change(people, rename("<h1>People", "<h1>Persons"))).toEqual({
    any: true,
    people: false,
  });
  expect(await change(people, rename("<h1>Persons", "<h1>People"))).toEqual({
    any: true,
    people: true,
  });

  // Of a page that the page of the test links to.
  expect(await change("app/src/routes/styled.tsx", rename("<h1>Styled", "<h1>Plain"))).toEqual({
    any: true,
    form: false,
  });
  expect(await change("app/src/routes/styled.tsx", rename("<h1>Plain", "<h1>Styled"))).toEqual({
    any: true,
    form: true,
  });

  // Of a test.
  expect(await change("tests/home.test.ts", rename('"Home"', '"Another"'))).toEqual({
    home: false,
  });

  // Of the database, for every test.
  const migration = "app/migrations/0002_grace.sql";
  const insert = () => "INSERT INTO people (name) VALUES ('Grace');";
  expect(await change(migration, insert)).toEqual({ ...all, home: false, people: false });
  // Vitest runs nothing for a file that is gone. The next run is without it.
  await remove(migration);
  expect(await change("tests/people.test.ts", (code) => `${code}\n`)).toEqual({ people: true });
});
