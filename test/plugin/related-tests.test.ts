import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createVitest, type Vitest } from "vitest/node";

// Which tests `vitest related` and `vitest --changed` find, with Vitest itself:
// that it reads the imports of a test file in the `ssr` environment is not
// something it promises. No test runs.

const directory = (path: string) => fileURLToPath(new URL(path, import.meta.url));

function lookup(root: string, config?: string) {
  let vitest: Vitest;
  const namesOf = (specifications: { moduleId: string }[]) =>
    specifications.map(({ moduleId }) => path.basename(moduleId, ".test.ts")).sort();
  beforeAll(async () => {
    vitest = await createVitest("test", { root, config, watch: false, reporters: [{}] }, { root });
  });
  afterAll(() => vitest?.close());
  return {
    all: async () => namesOf(await vitest.globTestSpecifications()),
    async related(file: string) {
      const changed = path.join(root, file);
      expect(existsSync(changed)).toBe(true);
      vitest.config.related = [changed];
      return namesOf(await vitest.getRelevantTestSpecifications());
    },
  };
}

describe("of examples/notes", () => {
  const { all, related } = lookup(directory("../../examples/notes"));

  test.each([
    ["a route", "src/routes/notes.new.tsx"],
    ["a component", "src/components/field.tsx"],
    ["a module of the server", "src/lib/auth.server.ts"],
    ["a stylesheet with a query", "src/styles.css"],
    ["the router", "src/router.tsx"],
    ["a migration", "drizzle/20261225225029_productive_madame_hydra/migration.sql"],
  ])("a change of %s finds every test", async (_, file) => {
    expect((await all()).length).toBeGreaterThan(20);
    expect(await related(file)).toEqual(await all());
  });

  test("a change of a test finds that one, and of its helper those that import it", async () => {
    expect(await related("tests/vitest/profile.test.ts")).toEqual(["profile"]);
    const signedIn = await related("test/sign-in.ts");
    expect(signedIn).toContain("profile");
    expect(signedIn).not.toContain("flow-account");
  });

  test("a change of what the app does not have finds none", async () => {
    expect(await related("tests/playwright/profile.spec.ts")).toEqual([]);
    expect(await related("drizzle.config.ts")).toEqual([]);
  });
});

describe("of the app of these tests", () => {
  vi.stubEnv("RUN", "fonts");
  const { all, related } = lookup(directory("../app"), directory("../runs/vitest.config.ts"));

  test.each([
    ["what only a Web Worker imports", "src/shout.ts"],
    ["a font of a stylesheet", "src/wide.ttf"],
    ["a file of public/", "public/dot.svg"],
    ["a module elsewhere that the app imports", "title.ts"],
  ])("a change of %s finds every test", async (_, file) => {
    expect(await all()).toContain("linked");
    expect(await related(file)).toEqual(await all());
  });
});
