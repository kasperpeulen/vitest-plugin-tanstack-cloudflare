import { expect, test } from "vitest";
import { pathsIn, routesAt, routesOf } from "../../src/plugin/route-lookup.ts";

const file = (routePath: string, parent?: object) => ({
  fullPath: `/app${routePath}.tsx`,
  routePath,
  ...(parent && { parent: parent as { fullPath: string } }),
});

const signedIn = file("/_signed-in");
const routes = routesOf(
  [
    file("/"),
    signedIn,
    file("/_signed-in/notes/", signedIn),
    file("/notes/new"),
    file("/notes/$id"),
    file("/notes_/$id/edit"),
    file("/(shop)/{-$locale}/cart"),
    file("/files/$"),
    { ...file("/lazy"), isVirtual: true },
  ],
  file("/__root"),
  { "/lazy": { lazy: { fullPath: "/app/lazy.lazy.tsx" } } },
);
const at = (path: string) => routesAt(path, routes).flatMap(({ files }) => files);

test("a route has its files, and those of the layouts around it", () => {
  expect(routesAt("/notes", routes)).toEqual([
    {
      path: "notes",
      files: ["/app/_signed-in/notes/.tsx"],
      layouts: ["/app/__root.tsx", "/app/_signed-in.tsx"],
    },
  ]);
  expect(at("/lazy")).toEqual(["/app/lazy.lazy.tsx"]);
});

test.each([
  ["/", ["/app/.tsx", "/app/_signed-in.tsx"]],
  ["/notes/?q=milk#first", ["/app/_signed-in/notes/.tsx"]],
  ["/notes/new", ["/app/notes/new.tsx"]],
  ["/notes/1", ["/app/notes/$id.tsx"]],
  // As `to` has it.
  ["/notes/$id/edit", ["/app/notes_/$id/edit.tsx"]],
  // As a template literal, which can be `/files/cart` too.
  ["/files/\0", ["/app/(shop)/{-$locale}/cart.tsx", "/app/files/$.tsx"]],
  ["/cart", ["/app/(shop)/{-$locale}/cart.tsx"]],
  ["/nl/cart", ["/app/(shop)/{-$locale}/cart.tsx"]],
  ["/files/a/b.txt", ["/app/files/$.tsx"]],
  ["/nothing", []],
])("%j is %j", (path, files) => {
  expect(at(path)).toEqual(files);
});

test("reads the paths that code names", () => {
  const { named, opened } = pathsIn(`
    import { redirect } from "@tanstack/react-router";
    jsx(Link, { to: "/notes/$id" });
    redirect({ to: "/" });
    fetch(\`\${origin}/api/notes/\${id}?full=1\`);
    new URL("https://example.com/docs");
    "a/b".split("/");
    setCookie("name", { path: "/" });
  `);
  expect(named).toEqual(["/notes/$id", "/", "/api/notes/\0?full=1", "/docs"]);
  expect(opened).toEqual([]);
});

test.each([
  ['renderServer({ url: "/notes", ssr: true })', ["/notes"]],
  ["renderServer({ url: `/notes/${id}` })", ["/notes/\0"]],
  ['app.handleRequest("/api/notes", { method: "POST" })', ["/api/notes"]],
  ["renderServer({ url })", [undefined]],
  ['renderServer({ url: "/notes", ...options })', [undefined]],
  ["renderServer(options)", [undefined]],
  ['handleRequest("/notes/" + id)', [undefined]],
  // Whoever gets it can open anything.
  ["export const open = renderServer", [undefined]],
  ['export { renderServer } from "vitest-plugin-tanstack-cloudflare/test"', [undefined, undefined]],
  ['import { renderServer as open } from "x"', [undefined]],
  ['import { renderServer } from "x"', []],
])("%s opens %j", (code, urls) => {
  expect(pathsIn(code).opened).toEqual(urls);
});
