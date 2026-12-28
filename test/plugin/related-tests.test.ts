import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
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

  // `any` names no path, and opens a URL in a variable: that can be of any route.
  test.each([
    ["a route", "src/routes/people.tsx", ["any", "people"]],
    ["a route that no test opens", "src/routes/seen.tsx", ["any"]],
    ["a module elsewhere that a route imports", "title.ts", ["any", "home"]],
    ["what only a Web Worker imports", "src/shout.ts", ["any", "worker"]],
    ["a component of a page that is linked to", "src/box.tsx", ["any", "form"]],
    ["an API route that a page asks", "src/routes/api.$.ts", ["any", "form"]],
  ])("a change of %s finds the tests of that route", async (_, file, tests) => {
    expect(await related(file)).toEqual(tests);
  });

  test.each([
    ["the Worker", "src/server.ts"],
    ["what the Worker exports", "src/worker-exports.ts"],
    ["what a setup file imports", "../runs/watch/hook.ts"],
    ["a stylesheet", "src/linked-font.css"],
    ["a font of a stylesheet", "src/wide.ttf"],
    ["a file of public/", "public/dot.svg"],
  ])("a change of %s finds every test", async (_, file) => {
    expect(await all()).toHaveLength(5);
    expect(await related(file)).toEqual(await all());
  });
});

describe("of a copy of that app", () => {
  // Next to the app, which finds its packages from there.
  const copy = directory("../watched/copy");
  const app = path.join(copy, "app");
  const write = (files: Record<string, string>) => {
    for (const [name, code] of Object.entries(files)) writeFileSync(path.join(copy, name), code);
  };
  const route = (name: string, code = "component: () => null") => ({
    [`app/src/routes/${name}.tsx`]:
      'import { createFileRoute } from "@tanstack/react-router";\n' +
      `export const Route = createFileRoute("/")({ ${code} });\n`,
  });
  const opens = (url: string) =>
    'import { renderServer } from "vitest-plugin-tanstack-cloudflare/test";\n' +
    `await renderServer({ url: "${url}" });\n`;
  const find = async (...files: string[]) => {
    const vitest = await start(app, runs, path.join(copy, "cache"));
    const found = [];
    for (const file of files) found.push(await relatedTo(vitest, file));
    await vitest.close();
    return found;
  };

  beforeEach(() => {
    rmSync(copy, { recursive: true, force: true });
    cpSync(directory("../app"), app, {
      recursive: true,
      filter: (source) => path.basename(source) !== "node_modules",
    });
    cpSync(directory("../runs/watch"), path.join(copy, "tests"), { recursive: true });
    vi.stubEnv("APP", app);
    vi.stubEnv("TESTS", path.join(copy, "tests"));
  });
  afterEach(() => rmSync(copy, { recursive: true, force: true }));

  test("a new route is found, also with what Vitest kept of the run before", async () => {
    write({ "tests/extra.test.ts": opens("/extra") });
    // Of no route, so it can be any.
    expect(await find("src/routes/people.tsx")).toEqual([["any", "extra", "people"]]);
    write(route("extra"));
    expect(await find("src/routes/people.tsx", "src/routes/extra.tsx")).toEqual([
      ["any", "people"],
      ["any", "extra"],
    ]);
  });

  test("what a page leads to is found again with what Vitest kept", async () => {
    // Also of a test file in the directory of the app.
    vi.stubEnv("TESTS", app);
    write({
      "app/setup.ts": "",
      "app/src/form.test.ts": opens("/form"),
      "app/src/people.test.ts": opens("/people"),
    });
    for (const _ of ["cold", "warm"]) {
      expect(await find("src/routes/styled.tsx", "src/routes/people.tsx")).toEqual([
        ["form"],
        ["people"],
      ]);
    }
  });

  test("the routes that TanStack makes of other files are found", async () => {
    write({
      ...route("files"),
      ...route("files.$"),
      ...route("_signed-in", 'beforeLoad: () => fetch("/worker")'),
      ...route("_signed-in.settings"),
      ...route("[_]internal"),
      ...route("__root.lazy"),
      "tests/files.test.ts": opens("/files"),
      "tests/settings.test.ts": opens("/settings"),
      "tests/internal.test.ts": opens("/_internal"),
    });
    const all = ["any", "files", "form", "home", "internal", "people", "settings", "worker"];
    const names = ["files.$", "_signed-in", "_signed-in.settings", "[_]internal", "__root.lazy"];
    expect(await find(...names.map((name) => `src/routes/${name}.tsx`))).toEqual([
      ["any", "files"],
      ["any", "settings"],
      ["any", "settings"],
      ["any", "internal"],
      all,
    ]);
  });

  test("a stylesheet of Tailwind has none of the files that it finds a class in", async () => {
    write({
      "app/src/root.css": '@import "tailwindcss";\n',
      "app/src/routes/__root.tsx":
        'import "../root.css";\n' + readFileSync(path.join(app, "src/routes/__root.tsx"), "utf8"),
    });
    expect(await find("src/routes/people.tsx", "src/root.css")).toEqual([
      ["any", "people"],
      ["any", "form", "home", "people", "worker"],
    ]);
  });

  test("what is not a script stays what it is, wherever it is imported", async () => {
    write({
      "app/src/words.json": '{ "title": "People" }',
      "app/src/routes/__root.tsx":
        'import "../words.json";\nimport.meta.glob("../*.json");\n' +
        readFileSync(path.join(app, "src/routes/__root.tsx"), "utf8"),
    });
    const [none, people, all] = await find(
      "component.html",
      "src/routes/people.tsx",
      "src/words.json",
    );
    // One that Vite cannot read would be of every test, whatever the change.
    expect(none).toEqual([]);
    expect(people).toEqual(["any", "people"]);
    expect(all).toHaveLength(5);
  });

  test("a change of a screenshot finds its test", async () => {
    const directory = "tests/__screenshots__/people.test.ts";
    mkdirSync(path.join(copy, directory), { recursive: true });
    write({ [`${directory}/people-mobile.png`]: "", [`${directory}/people-desktop.png`]: "" });
    for (const _ of ["cold", "warm"]) {
      expect(await find(`../${directory}/people-mobile.png`)).toEqual([["people"]]);
    }
  });

  test("data that a Worker imports is of the tests that reach it", async () => {
    const names = ["model.bin", "mail.html", "words.txt", "all.sql"];
    writeFileSync(path.join(copy, "tests/model.bin"), Buffer.from("00ff80081a", "hex"));
    write({
      "tests/mail.html": "<p>Hello</p>\n",
      "tests/words.txt": "It's a text\n",
      "tests/all.sql": "select * from notes;\n",
      "app/src/routes/people.tsx":
        `export const files = [${names.map((name) => `() => import("../../../tests/${name}")`).join()}];\n` +
        readFileSync(path.join(app, "src/routes/people.tsx"), "utf8"),
    });
    const found = await find("component.html", ...names.map((name) => `../tests/${name}`));
    expect(found).toEqual([[], ...names.map(() => ["any", "people"])]);
  });

  test("a helper opens the page that a test names, and only a test that names none has all of its paths", async () => {
    write({
      ...route("extra"),
      "app/src/schema.ts": 'export const kinds = { form: "/form" };\n',
      "tests/pages.ts": 'export const PAGES = ["/", "/seen", "/worker", `/${kind}s/${id}`];\n',
      "tests/open.ts":
        'import { renderServer } from "vitest-plugin-tanstack-cloudflare/test";\n' +
        'import "../app/src/schema.ts";\nimport { PAGES } from "./pages.ts";\n' +
        "export const open = (url) => renderServer({ url });\n" +
        "export const openAll = () => PAGES.map(open);\n",
      "tests/sign-in.ts":
        'import { renderServer } from "vitest-plugin-tanstack-cloudflare/test";\n' +
        'export const signIn = () => renderServer({ url: "/people" });\n',
      "tests/setup.ts": 'import "./open.ts";\nexport const first = "/seen";\n',
      "tests/named.test.ts":
        'import { open } from "./open.ts";\nimport { signIn } from "./sign-in.ts";\n' +
        'await signIn();\nawait open("/extra");\n',
      "tests/listed.test.ts": 'import { openAll } from "./open.ts";\nawait openAll();\n',
    });
    const names = ["extra", "seen", "index", "people", "form"];
    const found = await find(...names.map((name) => `src/routes/${name}.tsx`));
    // Not of every test, as the setup file only names them, and so does the schema.
    expect(found).toEqual([
      ["any", "named"],
      ["any", "listed"],
      ["any", "home", "listed"],
      ["any", "named", "people"],
      ["any", "form"],
    ]);
  });

  test("what the Worker or a test imports of the app is no page", async () => {
    vi.stubEnv("TESTS", app);
    write({
      "app/setup.ts": "",
      "app/src/schema.ts": 'export const kinds = { form: "/form" };\n',
      "app/src/schema.test.ts": 'import "./schema.ts";\n',
      "app/src/server.ts":
        readFileSync(path.join(app, "src/server.ts"), "utf8") + 'export const first = "/seen";\n',
    });
    expect(
      await find("src/routes/form.tsx", "src/routes/seen.tsx", "src/schema.ts", "src/server.ts"),
    ).toEqual([[], [], ["schema"], ["schema"]]);
  });

  test("a test that names a page leads to it, also with others in a variable", async () => {
    const code = 'for (const url of ["/people", "/seen"]) await renderServer({ url });\n';
    const library = 'import { renderServer } from "vitest-plugin-tanstack-cloudflare/test";\n';
    write({ "tests/some.test.ts": library + code });
    expect(
      await find("src/routes/people.tsx", "src/routes/seen.tsx", "src/routes/form.tsx"),
    ).toEqual([
      ["any", "people", "some"],
      ["any", "some"],
      ["any", "form"],
    ]);
  });

  test("a directory of migrations can still have to be made", async () => {
    rmSync(path.join(app, "migrations"), { recursive: true });
    expect(await find("src/routes/people.tsx")).toEqual([["any", "people"]]);
  });
});
