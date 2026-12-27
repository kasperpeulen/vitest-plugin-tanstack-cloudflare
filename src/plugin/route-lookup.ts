import { type ESTree, normalizePath, parseAst, Visitor } from "vite";

// Which routes the code of a module names, for the lookup of related-tests.ts:
// `renderServer({ url: "/notes" })` of a test, and `<Link to="/notes/$id">`,
// `redirect({ to: "/sign-in" })` or `fetch("/api/notes")` of the app. They are
// all a string that is the path of a route, so that is all this looks for.

/** A route of the app: its path as `to` has it, its files, and those of the layouts around it. */
export type Route = { path: string; files: string[]; layouts: string[] };

/** What TanStack's generator says of a route file. */
type RouteNode = {
  fullPath: string;
  routePath?: string;
  /** What it adds to the path of its parent: nothing of a `_layout` or a `(group)`. */
  cleanedPath?: string;
  /** Whether it is only a layout, which no URL is of. */
  isNonPath?: boolean;
  /** Whether it has no file of its own, as when it is only lazy. */
  isVirtual?: boolean;
  parent?: RouteNode;
};
type RoutePieces = Record<string, Record<string, RouteNode | undefined>>;

/** The routes as TanStack's generator found them. */
export function routesOf(nodes: RouteNode[], root: RouteNode, pieces: RoutePieces): Route[] {
  const filesOf = (node: RouteNode) =>
    [
      ...(node.isVirtual ? [] : [node]),
      ...Object.values(pieces[node.routePath!] ?? {}).map((piece) => piece!),
    ].map(({ fullPath }) => normalizePath(fullPath));
  return nodes
    .filter(({ isNonPath }) => !isNonPath)
    .map((node) => {
      const layouts = filesOf(root);
      let path = node.cleanedPath ?? "";
      for (let { parent } = node; parent; parent = parent.parent) {
        layouts.push(...filesOf(parent));
        path = `${parent.cleanedPath ?? ""}${path}`;
      }
      return { path: segmentsOf(path).join("/"), files: filesOf(node), layouts };
    });
}

// TanStack takes a path in any case, unless a router says otherwise.
const segmentsOf = (path: string) => path.toLowerCase().split("/").filter(Boolean);

/** What an expression of a template literal is in a path. */
const PLACEHOLDER = "\0";
const parameter = /\{?-?\$/;

/** Whether a part of a path can be `own`, a part of a route. One like `${role}s` can only be what ends in an `s`. */
function canBe(segment: string, own: string): boolean {
  if (segment === own || parameter.test(own) || parameter.test(segment)) return true;
  const [start, ...others] = segment.split(PLACEHOLDER).map((text) => RegExp.escape(text));
  return others.length > 0 && new RegExp(`^${[start, ...others].join(".*")}$`).test(own);
}

/**
 * The routes that `path` can be: of a URL, of a template literal, or as `to` has it. A URL has
 * the `basepath` in front, and `to` does not. The path does not say which of the two it is.
 */
export function routesAt(path: string, routes: Route[], basepath = ""): Route[] {
  const segments = segmentsOf(path.replace(/[?#].*$/, ""));
  const base = segmentsOf(basepath);
  const found = routesOfPath(segments, routes);
  const isBase = base.every((own, i) => canBe(segments[i] ?? "", own));
  if (!base.length || !isBase) return found;
  return [...new Set([...found, ...routesOfPath(segments.slice(base.length), routes)])];
}

function routesOfPath(segments: string[], routes: Route[]): Route[] {
  const same = routes.filter((route) => route.path === segments.join("/"));
  const isIn = ({ files }: Route, { layouts }: Route) => files.some((it) => layouts.includes(it));
  // Only a layout: then a splat or an optional parameter in it can be of this path too.
  const found = same.some((route) => !routes.some((other) => isIn(route, other)))
    ? same
    : routes.filter((route) => matches(segmentsOf(route.path), segments));
  // The page of a layout with an index is that index.
  return found.filter(
    (route) => !found.some((other) => other.path === route.path && isIn(route, other)),
  );
}

function matches([own, ...others]: string[], segments: string[]): boolean {
  if (own === undefined) return segments.length === 0;
  if (isSplat(own)) return true;
  if (own.startsWith("{-$") && matches(others, segments)) return true;
  const [segment, ...rest] = segments;
  if (segment === undefined) return false;
  return canBe(segment, own) && matches(others, rest);
}

/** Of a route: the splat of the root takes any path, also one that a rewrite makes another route of. */
export const isSplat = (path: string): boolean => /^\{?\$\}?$/.test(path);

/** The functions of this package that open a URL. */
const opens = /^(renderServer|handleRequest)$/;

// Which code can call them. A test can have them from a helper, under any name of a module. The
// app does not import them, but often has a `handleRequest()` of its own.
const canOpen = [
  /\brenderServer\b|vitest-plugin-tanstack-cloudflare\/test/,
  /\b(import|export)\s*\{[^}]*\bhandleRequest\b[^}]*\}\s*from\b/,
  /\bimport\s*\*\s*as\s+([\w$]+)[^]*\b\1\.handleRequest\b/,
];

/**
 * The paths that the code of a module has, and those of the URLs it opens:
 * `undefined` for one that is not a string or a template literal in the call.
 */
export function pathsIn(
  code: string,
  ofTests = canOpen.some((pattern) => pattern.test(code)),
): { named: string[]; opened: (string | undefined)[] } {
  const named: string[] = [];
  const opened: (string | undefined)[] = [];
  const read = new Set<number>();
  const add = (node: ESTree.Node) => {
    const path = pathIn(node);
    // In the app that one is mostly something else, as in `split("/")`.
    if (path && (path !== "/" || ofTests)) named.push(path);
  };
  new Visitor({
    Literal: add,
    TemplateLiteral: add,
    Property({ key, value }) {
      if (/^(to|href|url)$/.test(nameOf(key)) && pathIn(value) === "/") named.push("/");
    },
    ImportSpecifier({ imported, local }) {
      if (nameOf(imported) === local.name) read.add(imported.start).add(local.start);
    },
    CallExpression({ callee, arguments: [argument] }) {
      const name = callee.type === "MemberExpression" ? callee.property : callee;
      if (!ofTests || !opens.test(nameOf(name))) return;
      read.add(name.start);
      const url = pathIn(nameOf(name) === "renderServer" ? urlOf(argument) : argument, false);
      opened.push(url);
    },
    // Passed on, or with another name: whoever calls it can open any URL.
    Identifier(node) {
      if (ofTests && opens.test(node.name) && !read.has(node.start)) opened.push(undefined);
    },
  }).visit(parseAst(code));
  return { named, opened };
}

const nameOf = (node: ESTree.Node) => (node.type === "Identifier" ? node.name : "");

/** The `url` of an object literal, unless a spread or a computed key can be another one. */
function urlOf(options: ESTree.Node | undefined): ESTree.Node | undefined {
  if (options?.type !== "ObjectExpression") return;
  let url: ESTree.Node | undefined;
  for (const property of options.properties) {
    if (property.type !== "Property" || property.computed) return;
    if (nameOf(property.key) === "url") url = property.value;
  }
  return url;
}

/** `/${id}/${name}` says as little as a variable. */
const onlyExpressions = /^(\/\0+)+\/?([?#]|$)/;

/** The path that a string or a template literal is. What comes before it can be an origin. */
function pathIn(node: ESTree.Node | undefined, afterExpression = true): string | undefined {
  const text =
    node?.type === "Literal"
      ? node.value
      : node?.type === "TemplateLiteral"
        ? node.quasis.map(({ value }) => value.cooked).join(PLACEHOLDER)
        : undefined;
  if (typeof text !== "string") return;
  const path = text.replace(
    afterExpression ? /^(https?:\/\/[^/]*|\0)(?=\/)/ : /^https?:\/\/[^/]*/,
    "",
  );
  return path.startsWith("/") && !onlyExpressions.test(path) ? path : undefined;
}
