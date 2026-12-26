import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createVitest, type Vitest } from "vitest/node";

// Which tests of examples/notes `vitest related` and `vitest --changed` find,
// with Vitest itself: that it reads the imports of a test file in the `ssr`
// environment is not something it promises. No test runs.

const root = fileURLToPath(new URL("../../examples/notes", import.meta.url));
let vitest: Vitest;
let all: string[];

const namesOf = (specifications: { moduleId: string }[]) =>
  specifications.map(({ moduleId }) => path.basename(moduleId, ".test.ts")).sort();

beforeAll(async () => {
  vitest = await createVitest("test", { root, watch: false, reporters: [{}] }, { root });
  all = namesOf(await vitest.globTestSpecifications());
});
afterAll(() => vitest?.close());

async function related(file: string): Promise<string[]> {
  vitest.config.related = [path.join(root, file)];
  return namesOf(await vitest.getRelevantTestSpecifications());
}

test.each([
  ["a route", "src/routes/notes.new.tsx"],
  ["a component", "src/components/field.tsx"],
  ["a module of the server", "src/lib/auth.server.ts"],
  ["a server function", "src/lib/notes.functions.ts"],
  ["a stylesheet with a query", "src/styles.css"],
  ["the router", "src/router.tsx"],
  ["a migration", "drizzle/20261225225029_productive_madame_hydra/migration.sql"],
])("a change of %s finds every test", async (_, file) => {
  expect(all.length).toBeGreaterThan(20);
  expect(await related(file)).toEqual(all);
});

test("a change of a test finds that one, and a change of its helper those that import it", async () => {
  expect(await related("tests/vitest/profile.test.ts")).toEqual(["profile"]);
  const signedIn = await related("test/sign-in.ts");
  expect(signedIn).toContain("profile");
  expect(signedIn).not.toContain("flow-account");
});

test("a change of what the app does not have finds none", async () => {
  expect(await related("tests/playwright/profile.spec.ts")).toEqual([]);
  expect(await related("drizzle.config.ts")).toEqual([]);
});
