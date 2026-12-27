import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createFilter,
  normalizePath,
  transformWithOxc,
  type Plugin,
  type ResolvedConfig,
} from "vite";
import { configDefaults } from "vitest/config";
import { registryGlobal } from "../page/registry.ts";
import { mayWait, transformAsyncFunctions } from "./async-functions.ts";
import type { Environments } from "./environments.ts";

// The code of the app's server, which runs in the page: it is compiled to use
// a Worker's `fetch`, `Request` and `Response` in place of the browser's (see
// platform.ts and browser-context.ts of the page), and its async functions to
// keep their `AsyncLocalStorage` after an `await`, which a tab does not: see
// async-functions.ts. After server-code.ts of e2e-stories.

const serverGlobals = Object.fromEntries(
  ["Request", "Response", "fetch"].flatMap((name) => {
    const own = `globalThis.${registryGlobal}.${name}`;
    return [name, `globalThis.${name}`].map((use) => [use, own]);
  }),
);

// What a build for a server does too.
const noBrowser = Object.fromEntries(
  ["window", "document", "location", "localStorage", "sessionStorage"].map((name) => [
    `typeof ${name}`,
    '"undefined"',
  ]),
);

/** For the `define` of the optimizer, which Vite keys its cache on: another value bundles again. */
export const serverCodeKey = { __tanstack_cloudflare_server_code__: JSON.stringify("3") };

/** The directory of this package. */
export const own = normalizePath(fileURLToPath(new URL("../", import.meta.url)));
// What runs the tests: none of it is the app's.
const ofTests =
  /\/node_modules\/(@?vitest|vite|@kasperpeulen|@sqlite\.org|chai|tinyspy|tinyrainbow|expect-type|loupe|@testing-library)(\/|-)/;
const mentions = new RegExp(
  `${mayWait.source}|\\btypeof\\b|\\bfetch\\b|\\bRequest\\b|\\bResponse\\b`,
);

async function compile(code: string, id: string) {
  const { code: compiled, map } = await transformWithOxc(code, id, {
    lang: "js",
    define: { ...serverGlobals, ...noBrowser },
  });
  const hooks = `globalThis.${registryGlobal}.asyncFunctionHooks`;
  return transformAsyncFunctions(compiled, id, hooks) ?? { code: compiled, map };
}

/** For the dependencies that Vite bundles for the server, file by file. */
export function optimizerPlugin() {
  return {
    name: "tanstack-cloudflare:server-dependencies",
    async transform(this: { warn(message: string): void }, code: string, id: string) {
      if (!/\.[cm]?js$/.test(id) || !mentions.test(code) || ofTests.test(normalizePath(id))) return;
      try {
        return await compile(code, id);
      } catch (error) {
        this.warn(`${id} is not compiled as code of the server. ${String(error)}`);
      }
    },
  };
}

/**
 * `import.meta.env.SSR` is `true` on a server, where Vite takes this
 * environment for a browser's. Before Vitest replaces `import.meta.env`.
 */
export function serverEnv(environments: Environments): Plugin {
  let isTestFile: (file: string) => boolean;
  return {
    name: "tanstack-cloudflare:server-env",
    enforce: "pre",
    applyToEnvironment: ({ name }) => name === environments.server,
    configResolved: (config) => void (isTestFile = testFiles(config)),
    transform: {
      filter: { code: "import.meta.env.SSR" },
      handler(code, id) {
        if (webWorker.test(id) || isTestFile(fileOf(id)) || importsVitest.test(code)) return;
        return { code: code.replaceAll("import.meta.env.SSR", "true"), map: null };
      },
    },
  };
}

const styles = /\.(css|less|sass|scss|styl|stylus|pcss|postcss)($|\?)/;

/** On the id of a stylesheet of the page. The app can import the same one, which Vite's client then keeps apart. */
const ofPage = "tanstack-cloudflare-page";

/**
 * CSS that a component imports. On a server that does nothing: the browser's
 * copy of the component adds it to the page. Here Vite would add it to the
 * document as the Worker loads, and to every page. So only a module of the
 * page itself adds its CSS, like one with the stories of a component.
 */
export function serverStyles(environments: Environments, sources: string): Plugin {
  const nothing = "\0tanstack-cloudflare:server-style";
  let directory: string;
  return {
    name: "tanstack-cloudflare:server-styles",
    enforce: "post",
    applyToEnvironment: ({ name }) => name === environments.server,
    configResolved({ root }) {
      directory = `${normalizePath(path.resolve(root, sources))}/`;
    },
    resolveId: {
      order: "pre",
      filter: { id: { include: styles, exclude: /\?/ } },
      async handler(id, importer, options) {
        if (!importer) return;
        const file = fileOf(importer);
        const ofApp = file.startsWith(directory) || file.includes("/node_modules/");
        if (this.environment.mode === "build") {
          // It would be a stylesheet of the host, also under another page of the app.
          return ofApp && !/\.module\.\w+$/.test(id) ? nothing : undefined;
        }
        if (ofApp) return;
        const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });
        // Not one that a plugin makes, which knows it by its id.
        if (resolved && existsSync(resolved.id)) return `${resolved.id}?${ofPage}`;
      },
    },
    load: { filter: { id: new RegExp(nothing) }, handler: () => "export default undefined;" },
    transform: {
      filter: {
        id: { include: styles, exclude: new RegExp(`\\?${ofPage}$`) },
        code: /__vite__updateStyle\(/,
      },
      handler: (code) => ({
        code: code.replace("__vite__updateStyle(__vite__id, __vite__css)", ""),
        map: null,
      }),
    },
  };
}

/**
 * A package that a dependency can do without, and that is not installed, like
 * `import("@opentelemetry/api")` in a `try`. Importing it fails as the code
 * runs, as in a Worker, where Vite would not serve the module that asks.
 */
export function missingPackages(environments: Environments): Plugin {
  const prefix = "\0tanstack-cloudflare:missing:";
  return {
    name: "tanstack-cloudflare:missing-packages",
    enforce: "post",
    applyToEnvironment: ({ name }) => name === environments.server,
    resolveId: {
      order: "post",
      filter: { id: /^[@\w]/ },
      handler(id, importer) {
        if (importer && normalizePath(importer).includes("/node_modules/")) return prefix + id;
      },
    },
    load(id) {
      if (!id.startsWith(prefix)) return;
      const message = `Cannot find package "${id.slice(prefix.length)}".`;
      return `throw new Error(${JSON.stringify(message)});`;
    },
  };
}

/** What a test file imports, like a helper with a spy on `fetch`, is code of the tests as well. */
const importsVitest = /\b(?:from|import)\s*\(?\s*["']vitest[/"']/;

type TestFiles = { dir?: string; include?: string[]; setupFiles?: string | string[] };

export const fileOf = (id: string) => normalizePath(id.replace(/\?.*$/, ""));

/** Says which files are those of the tests: code of the browser, next to the server's. */
export function testFiles(
  config: ResolvedConfig,
  setupFiles = (config as { test?: TestFiles }).test?.setupFiles ?? [],
): (file: string) => boolean {
  const { test = {} } = config as { test?: TestFiles };
  const { dir = config.root, include = configDefaults.include } = test;
  return createFilter([
    ...include.map((file) => path.resolve(config.root, dir, file)),
    ...[setupFiles].flat().map((file) => path.resolve(config.root, file)),
  ]);
}

const webWorker = /[?&]worker_file\b/;

/**
 * A Web Worker of the app. The dev server has one environment for what a
 * browser asks for, and that is the server's here. So the modules that the
 * worker imports are compiled for a server, and it needs what those call.
 */
export function webWorkers(environments: Environments, globals: string): Plugin {
  return {
    name: "tanstack-cloudflare:web-workers",
    enforce: "post",
    applyToEnvironment: ({ name }) => name === environments.server,
    transform: {
      // One of `type=classic` has no imports.
      filter: { id: /[?&]worker_file&type=module\b/ },
      handler: (code) => ({ code: `import ${JSON.stringify(globals)};${code}`, map: null }),
    },
  };
}

/** For the other modules of the server. Not one of the tests: that is the browser's, with its `fetch`. */
export function serverCode(environments: Environments): Plugin {
  let isTestFile: (file: string) => boolean = () => false;
  let cacheDir = "";
  return {
    name: "tanstack-cloudflare:server-code",
    enforce: "post",
    applyToEnvironment: ({ name }) => name === environments.server,
    configResolved(config) {
      cacheDir = `${normalizePath(path.resolve(config.root, config.cacheDir))}/`;
      isTestFile = testFiles(config);
    },
    transform: {
      filter: { code: mentions },
      handler(code, id) {
        const file = fileOf(id);
        if (webWorker.test(id)) return;
        if (!/\.[cm]?[jt]sx?$/.test(file) || file.startsWith(own) || file.startsWith(cacheDir))
          return;
        if (ofTests.test(file) || isTestFile(file) || importsVitest.test(code)) return;
        return compile(code, id);
      },
    },
  };
}
