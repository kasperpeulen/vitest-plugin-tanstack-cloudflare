import path from "node:path";
import { expect, test } from "vitest";
import { pathsIn, type Route, routesAt, routesOf } from "../../src/plugin/route-lookup.ts";

// As TanStack's generator has them.
const node = (name: string, routePath: string, cleanedPath: string, more: object = {}) => ({
  fullPath: `/app/${name}.tsx`,
  routePath,
  cleanedPath,
  ...more,
});
const root = { fullPath: "/app/__root.tsx", routePath: "/__root" };
const signedIn = node("_signed-in", "/_signed-in", "", { isNonPath: true });
const files = node("files", "/files", "/files");
const nodes = [
  node("index", "/", "/"),
  signedIn,
  node("_signed-in.notes.index", "/_signed-in/notes/", "/notes/", { parent: signedIn }),
  node("notes.new", "/notes/new", "/notes/new"),
  node("notes.$id", "/notes/$id", "/notes/$id"),
  node("notes_.$id.edit", "/notes_/$id/edit", "/notes/$id/edit"),
  node("(shop).{-$locale}.cart", "/(shop)/{-$locale}/cart", "/{-$locale}/cart"),
  files,
  node("files.$", "/files/$", "/$", { parent: files }),
  node("[_]internal", "/_internal", "/_internal"),
  node("lazy.lazy", "/lazy", "/lazy", { isVirtual: true }),
];
const pieces = {
  "/__root": { lazy: { fullPath: "/app/__root.lazy.tsx" } },
  "/lazy": { lazy: { fullPath: "/app/lazy.lazy.tsx" } },
};
const routes = routesOf(nodes, root, pieces);
const namesOf = (found: Route[]) =>
  found.flatMap(({ files }) => files.map((file) => path.basename(file, ".tsx")));
const at = (url: string) => namesOf(routesAt(url, routes));

test("a route has its files, and those of the layouts around it", () => {
  expect(routesAt("/notes", routes)).toEqual([
    {
      path: "notes",
      files: ["/app/_signed-in.notes.index.tsx"],
      layouts: ["/app/__root.tsx", "/app/__root.lazy.tsx", "/app/_signed-in.tsx"],
    },
  ]);
  expect(at("/lazy")).toEqual(["lazy.lazy"]);
});

test.each([
  ["/", ["index"]],
  ["/notes/?q=milk#first", ["_signed-in.notes.index"]],
  ["/Notes/New", ["notes.new"]],
  ["/notes/1", ["notes.$id"]],
  // As `to` has it.
  ["/notes/$id/edit", ["notes_.$id.edit"]],
  // As a template literal, which can be `/notes/cart` too.
  ["/notes/\0", ["notes.new", "notes.$id", "(shop).{-$locale}.cart"]],
  // As one with text around the expression.
  ["/\0s/new", ["notes.new", "notes.$id", "files.$"]],
  ["/n\0s/\0", ["notes.new", "notes.$id", "(shop).{-$locale}.cart"]],
  ["/\0x/new", []],
  ["/cart", ["(shop).{-$locale}.cart"]],
  ["/nl/cart", ["(shop).{-$locale}.cart"]],
  // Of the splat in the layout.
  ["/files", ["files.$"]],
  ["/files/a/b.txt", ["files.$"]],
  ["/_internal", ["[_]internal"]],
  ["/nothing", []],
])("%j is %j", (url, names) => {
  expect(at(url)).toEqual(names);
});

test("the page of a layout is what is in it", () => {
  const admin = node("admin/route", "/admin", "/admin");
  const inAdmin = [
    admin,
    node("admin/index", "/admin/", "/", { parent: admin }),
    node("admin/jobs", "/admin/jobs", "/jobs", { parent: admin }),
  ];
  const found = routesAt("/admin", routesOf(inAdmin, root, pieces));
  expect(namesOf(found)).toEqual(["index"]);
  expect(found[0]!.layouts).toContain("/app/admin/route.tsx");
});

test("a URL has the basepath, and `to` does not", () => {
  const based = routesOf(
    [
      ...nodes,
      node("team.$id", "/team/$id", "/team/$id"),
      node("app.team.admin", "/app/team/admin", "/app/team/admin"),
      node("$", "/$", "/$"),
    ],
    root,
    pieces,
  );
  expect(namesOf(routesAt("/app/notes/new", based, "/app"))).toEqual(["$", "notes.new"]);
  expect(namesOf(routesAt("/notes/new", based, "/app"))).toEqual(["notes.new"]);
  expect(namesOf(routesAt("/app/team/admin", based, "/app"))).toEqual([
    "app.team.admin",
    "team.$id",
    "$",
  ]);
  // As a template literal, which can be the basepath.
  expect(namesOf(routesAt("/\0/team/admin", based, "/app"))).toContain("team.$id");
});

test("reads the paths that code names", () => {
  const { named, opened } = pathsIn(`
    import { redirect } from "@tanstack/react-router";
    jsx(Link, { to: "/notes/$id" });
    redirect({ to: "/" });
    fetch(\`\${origin}/api/notes/\${id}?full=1\`);
    new URL("https://example.com/docs");
    "a/b".split("/");
    link(\`\${base}/\${id}/\${name}\`);
    setCookie("name", { path: "/" });
  `);
  expect(named).toEqual(["/notes/$id", "/", "/api/notes/\0?full=1", "/docs"]);
  expect(opened).toEqual([]);
  // In a test that one is a page.
  expect(pathsIn('expect(location.pathname).toBe("/")', true).named).toEqual(["/"]);
});

test("a function of the app can have the name of one that opens a URL", () => {
  const code =
    'import * as schema from "./schema"; export * from "./schema"; schema.parse("a/b".split("/"));' +
    "const handleRequest = (request) => handler(request); handleRequest(request);";
  expect(pathsIn(code)).toEqual({ named: [], opened: [] });
});

test.each([
  'import { handleRequest } from "vitest-plugin-tanstack-cloudflare/test"; handleRequest(url);',
  'import { handleRequest } from "#test/library"; handleRequest(url);',
  'import * as library from "#test/library"; library.handleRequest(url);',
  'import { renderServer } from "#test/library"; renderServer({ url });',
])("a helper of the tests has them from any module: %s", (code) => {
  expect(pathsIn(code).opened).toEqual([undefined]);
});

test.each([
  ['renderServer({ url: "/notes", ssr: true })', ["/notes"]],
  ["renderServer({ url: `/notes/${id}` })", ["/notes/\0"]],
  ["renderServer({ url: `/${kind}/${id}?full` })", ["/\0/\0?full"]],
  ["renderServer()", ["/"]],
  ["renderServer({ ssr: true })", ["/"]],
  ['app.handleRequest("/api/notes", { method: "POST" })', ["/api/notes"]],
  ["renderServer({ url })", [undefined]],
  ['renderServer({ url: "/notes", ...options })', [undefined]],
  ['renderServer({ ...options, url: "/notes" })', ["/notes"]],
  ["renderServer({ ...options })", [undefined]],
  ["renderServer(options)", [undefined]],
  // Not an origin, or not for sure.
  ["renderServer({ url: `${note}/edit` })", [undefined]],
  ['handleRequest("/notes/" + id)', [undefined]],
  // Whoever gets it can open anything.
  ["export const open = renderServer", [undefined]],
  ['export { renderServer } from "vitest-plugin-tanstack-cloudflare/test"', [undefined, undefined]],
  ['import { renderServer as open } from "x"', [undefined]],
  ['import { renderServer } from "x"', []],
])("%s opens %j", (code, urls) => {
  expect(pathsIn(code, true).opened).toEqual(urls);
});
