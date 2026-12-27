import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from "vitest";
import { createVitest, type Vitest } from "vitest/node";

// Which tests `vitest related` and `vitest --changed` find, with Vitest itself:
// that it reads the imports of a test file in the `ssr` environment is not
// something it promises. No test runs.

const directory = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Without the modules that Vitest keeps between runs: those can be of an older version of the plugin.
const start = (root: string, config?: string, fsModuleCachePath?: string) =>
  createVitest(
    "test",
    {
      root,
      config,
      watch: false,
      reporters: [{}],
      ...(fsModuleCachePath ? { fsModuleCachePath } : { fsModuleCache: false }),
    },
    { root },
  );

async function relatedTo(vitest: Vitest, file: string): Promise<string[]> {
  const changed = path.join(vitest.vite.config.root, file);
  expect(existsSync(changed)).toBe(true);
  vitest.config.related = [changed];
  return namesOf(await vitest.getRelevantTestSpecifications());
}

const namesOf = (specifications: { moduleId: string }[]) =>
  specifications.map(({ moduleId }) => path.basename(moduleId, ".test.ts")).sort();

function lookup(root: string, config?: string) {
  let vitest: Vitest;
  beforeAll(async () => {
    vitest = await start(root, config);
  });
  afterAll(() => vitest?.close());
  return {
    all: async () => namesOf(await vitest.globTestSpecifications()),
    related: (file: string) => relatedTo(vitest, file),
  };
}

describe("of examples/notes", () => {
  const { all, related } = lookup(directory("../../examples/notes"));

  test("a change of a route finds the tests that open it, or a page that links to it", async () => {
    const profile = await related("src/routes/profile.tsx");
    expect(profile).toContain("profile");
    expect(profile).not.toContain("notes-search");
    const edit = await related("src/routes/notes.$id.edit.tsx");
    // Opens it, and goes to it from the page of the note.
    expect(edit).toEqual(expect.arrayContaining(["note-edit", "note-page"]));
    expect(edit).not.toContain("notes-search");
    expect(edit).not.toContain("profile");
  });

  test("a change of a component finds the tests of the routes with it", async () => {
    const found = await related("src/components/note-form.tsx");
    expect(found).toEqual(expect.arrayContaining(["note-create", "note-edit"]));
    expect(found).not.toContain("sign-in");
  });

  test.each([
    ["the root layout", "src/routes/__root.tsx"],
    ["what the root layout imports", "src/lib/account.functions.ts"],
    ["the server code behind that", "src/lib/auth.server.ts"],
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

const runs = directory("../runs/vitest.config.ts");

describe("of the app of these tests", () => {
  vi.stubEnv("RUN", "watch");
  const { all, related } = lookup(directory("../app"), runs);

  // `any` opens a URL in a variable, which can be of any route.
  test.each([
    ["a route", "src/routes/people.tsx", ["any", "people"]],
    ["a route that no test opens", "src/routes/seen.tsx", ["any"]],
    ["a module elsewhere that a route imports", "title.ts", ["any", "home"]],
    ["what only a Web Worker imports", "src/shout.ts", ["any", "worker"]],
    ["a component of a page that is linked to", "src/box.tsx", ["any", "form"]],
    ["an API route that a page asks", "src/routes/api.$.ts", ["any", "form"]],
    ["a stylesheet of a route", "src/linked-font.css", ["any"]],
  ])("a change of %s finds the tests of that route", async (_, file, tests) => {
    expect(await related(file)).toEqual(tests);
  });

  test.each([
    ["the Worker", "src/server.ts"],
    ["what the Worker exports", "src/worker-exports.ts"],
    ["what a setup file imports", "../runs/watch/hook.ts"],
    ["a font of a stylesheet", "src/wide.ttf"],
    ["a file of public/", "public/dot.svg"],
  ])("a change of %s finds every test", async (_, file) => {
    expect(await all()).toHaveLength(5);
    expect(await related(file)).toEqual(await all());
  });
});

test("a new route is found, also with what Vitest kept of the run before", async () => {
  // Next to the app, which finds its packages from there.
  const copy = directory("../watched/cache");
  onTestFinished(() => rmSync(copy, { recursive: true, force: true }));
  const app = path.join(copy, "app");
  rmSync(copy, { recursive: true, force: true });
  cpSync(directory("../app"), app, {
    recursive: true,
    filter: (source) => path.basename(source) !== "node_modules",
  });
  const tests = path.join(copy, "tests");
  cpSync(directory("../runs/watch"), tests, { recursive: true });
  writeFileSync(
    path.join(tests, "extra.test.ts"),
    'import { renderServer } from "vitest-plugin-tanstack-cloudflare/test";\n' +
      'await renderServer({ url: "/extra" });\n',
  );
  vi.stubEnv("APP", app);
  vi.stubEnv("TESTS", tests);
  const find = async (file: string) => {
    const vitest = await start(app, runs, path.join(copy, "cache"));
    try {
      return await relatedTo(vitest, file);
    } finally {
      await vitest.close();
    }
  };

  // Of no route, so it can be any.
  expect(await find("src/routes/people.tsx")).toEqual(["any", "extra", "people"]);
  writeFileSync(
    path.join(app, "src/routes/extra.tsx"),
    'import { createFileRoute } from "@tanstack/react-router";\n' +
      'export const Route = createFileRoute("/extra")({ component: () => <h1>Extra</h1> });\n',
  );
  expect(await find("src/routes/people.tsx")).toEqual(["any", "people"]);
  expect(await find("src/routes/extra.tsx")).toEqual(["any", "extra"]);
});
