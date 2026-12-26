import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { toRunnerModule } from "@kasperpeulen/vitest-plugin-rsc/internal/static-build";
import { parseAst, type Plugin, type ResolvedConfig, type Rolldown, Visitor } from "vite";
import { CLIENT, ENTRY } from "../page/browser-entries.ts";
import { APP, type Environments } from "./environments.ts";

// `vite build` of a page that runs the app, like a story: files, and no server.
//
// The app's browser code is built first, in memory: TanStack Start's compiler
// then knows every server function by the time the server's code asks for them.
// Each chunk becomes what a dev server gives a module runner, and all of them
// one file, which the runner of the core reads (`virtual:vitest-plugin-rsc/layers`).
// The build of the page, the host, has the server's code, and writes that file
// and the assets with its own: so whoever empties the directory before it, like
// Turbobook, does not lose them.

type Chunk = Rolldown.OutputChunk & { viteMetadata?: { importedCss: Set<string> } };

type AppBuild = {
  /** The chunk of each entry, by the id that the page imports. */
  entries: Record<string, string>;
  /** The file with every module. */
  modules: string;
  /** What the build of the host writes. */
  files: Map<string, string | Uint8Array>;
  /** The stylesheets that the entries import: nothing else loads those. */
  styles: string[];
};

/** Where the Service Worker is: at the top of the build, so that it can serve every page of it. */
const serviceWorker = "tanstack-cloudflare-service-worker.js";
const serviceWorkerFile = new URL("../page/service-worker.js", import.meta.url);

const LAYERS = "virtual:vitest-plugin-rsc/layers";
const WORKER = "virtual:tanstack-cloudflare/main";
/** Vite's own, which a page that does not run the app can have too. */
const PRELOAD_HELPER = "\0vite/preload-helper.js";
const HOST_MODULES = "virtual:vitest-plugin-rsc/host-modules";

/** The name of the chunk with the app's Worker. */
const workerChunk = "worker";

const inputs = { client: CLIENT, entry: ENTRY };
const idOf = (url: string) => url.replace("/@id/", "");

export type StaticBuild = {
  plugins: Plugin[];
  /** What the page has to know of the build. Without one, `undefined`. */
  pageInfo(): { assets: string; styles: string[]; serviceWorker: string } | undefined;
};

export function staticBuild(environments: Environments): StaticBuild {
  let config: ResolvedConfig;
  let app: AppBuild | undefined;
  /** Every module that the app's Worker can load, also the ones it imports once it needs them. */
  const ofWorker = new Set<string>();
  const built = (): AppBuild => {
    if (app) return app;
    throw new Error(
      "vitest-plugin-tanstack-cloudflare: the browser code of the app is not built. Use `vite build`, " +
        "or `createBuilder()` and its `buildApp()`: Vite's `build()` skips it.",
    );
  };

  const first: Plugin = {
    name: "tanstack-cloudflare:static-build",
    enforce: "pre",
    config(user, { command }) {
      if (command !== "build") return;
      return {
        // One compiler for both environments: it has the server functions of both.
        builder: { sharedPlugins: true, sharedConfigBuild: true },
        environments: {
          [APP]: {
            build: {
              write: false,
              copyPublicDir: false,
              cssCodeSplit: true,
              manifest: false,
              modulePreload: false,
              sourcemap: false,
              rolldownOptions: { preserveEntrySignatures: "strict" },
            },
          },
          [environments.server]: {
            build: {
              // What an `import()` of the Worker needs is there already.
              ...(user.build?.modulePreload === undefined && {
                modulePreload: {
                  resolveDependencies: (_, files, { hostId }) =>
                    path.posix.basename(hostId).startsWith(`${workerChunk}-`) ? [] : files,
                },
              }),
              rolldownOptions: {
                output: {
                  // Also a module that ends up in another chunk runs in the order of the
                  // imports: what a Worker has before the code that reads it.
                  strictExecutionOrder: true,
                  // A Worker is one file on Cloudflare too. In chunks, every route that a page
                  // is the first to ask for would load a chain of them, one after the other.
                  codeSplitting: {
                    groups: [{ name: workerChunk, priority: 100, test: (id) => ofWorker.has(id) }],
                  },
                },
              },
            },
          },
        },
      };
    },
    configResolved(resolved) {
      config = resolved;
      if (config.command !== "build") return;
      if (!config.base.startsWith("/")) {
        throw new Error(
          `vitest-plugin-tanstack-cloudflare: a static build needs a \`base\` that starts with "/", and not ` +
            `${JSON.stringify(config.base)}: a page of the app changes the URL that it would be relative to.`,
        );
      }
      const { build } = config.environments[APP]!;
      if (build.watch) {
        throw new Error(
          "vitest-plugin-tanstack-cloudflare: a static build cannot watch. Build it again instead.",
        );
      }
      // An image is one file of both.
      build.assetsDir = config.environments[environments.server]!.build.assetsDir;
      // Not merged with an input of the host, which is for every environment.
      const input = Object.fromEntries(
        Object.entries(inputs).map(([name, url]) => [name, idOf(url)]),
      );
      build.rolldownOptions = { ...build.rolldownOptions, input };
    },
    buildApp: {
      order: "pre",
      async handler(builder) {
        if (!builder.environments[environments.server]) {
          throw new Error(
            `vitest-plugin-tanstack-cloudflare: the build has no environment "${environments.server}".`,
          );
        }
        app = undefined;
        await builder.build(builder.environments[APP]!);
      },
    },
    resolveId: {
      filter: { id: /^virtual:vitest-plugin-rsc\// },
      handler: (id) => (id === LAYERS || id === HOST_MODULES ? `\0${id}` : undefined),
    },
    load: {
      filter: { id: /virtual:vitest-plugin-rsc\// },
      handler(id) {
        if (id === `\0${HOST_MODULES}`) return "export default undefined;";
        if (id !== `\0${LAYERS}`) return;
        if (this.environment.mode !== "build") return "export default undefined;";
        const { entries, modules } = built();
        return `const base = new URL(${JSON.stringify(config.base)}, location.href).href;
export default { ${APP}: { base, ...${JSON.stringify({ entries, modules })} } };`;
      },
    },
    buildEnd() {
      if (this.environment.mode !== "build" || this.environment.name !== environments.server)
        return;
      ofWorker.clear();
      const main = `\0${WORKER}`;
      if (this.getModuleInfo(main)) ofWorker.add(main);
      for (const id of ofWorker) {
        const { importedIds, dynamicallyImportedIds } = this.getModuleInfo(id)!;
        for (const imported of [...importedIds, ...dynamicallyImportedIds]) {
          // Not one that is external.
          if (this.getModuleInfo(imported) && imported !== PRELOAD_HELPER) ofWorker.add(imported);
        }
      }
    },
    // The name of a file is made before `importWithinWorker()` changes it, so what that does is in it.
    augmentChunkHash({ moduleIds }) {
      if (moduleIds.includes(`\0${WORKER}`)) return `${importWithinWorker}${loadOf}`;
    },
    generateBundle: {
      order: "post",
      async handler(_, bundle) {
        if (this.environment.mode !== "build") return;
        if (this.environment.name === APP) app = await appBuild(bundle, config);
        if (this.environment.name !== environments.server) return;
        importWithinWorker(bundle);
        const files = new Map(built().files);
        files.set(serviceWorker, readFileSync(serviceWorkerFile, "utf8"));
        for (const [fileName, source] of files) {
          // An asset that the server's code has too, like an image, is the same file.
          if (!(fileName in bundle)) this.emitFile({ type: "asset", fileName, source });
        }
      },
    },
  };

  // After whoever has a build of its own that includes the host, like Turbobook.
  const last: Plugin = {
    name: "tanstack-cloudflare:static-build-host",
    buildApp: {
      order: "post",
      async handler(builder) {
        const host = builder.environments[environments.server]!;
        if (!host.isBuilt) await builder.build(host);
      },
    },
  };

  return {
    plugins: [first, last],
    pageInfo() {
      if (config.command !== "build") return;
      const inBase = (file: string) => path.posix.join(config.base, file);
      return {
        assets: `${inBase(config.environments[environments.server]!.build.assetsDir)}/`,
        styles: built().styles.map(inBase),
        serviceWorker: inBase(serviceWorker),
      };
    },
  };
}

/**
 * Rolldown gives a module that something imports with `import()` a file of its own, also when its
 * code is in the chunk of the Worker: the file then only starts the module there, and names its
 * exports. Every one of them is a request, after the one before it. Here the chunk does what the
 * file does.
 */
function importWithinWorker(bundle: Rolldown.OutputBundle): void {
  const chunks = Object.values(bundle).filter((output) => output.type === "chunk");
  const worker = chunks.find(({ moduleIds }) => moduleIds.includes(`\0${WORKER}`));
  if (!worker) return;
  const loads: string[] = [];
  const indexOf = new Map<string, number>();
  for (const chunk of chunks) {
    const load = chunk.moduleIds.length === 0 && loadOf(chunk, worker);
    if (load) indexOf.set(chunk.fileName, loads.push(load) - 1);
  }
  const directory = path.posix.dirname(worker.fileName);
  let name = "__inWorker";
  while (worker.code.includes(name)) name += "_";
  let { code } = worker;
  new Visitor({
    ImportExpression({ start, end, source }) {
      const specifier =
        source.type === "TemplateLiteral" ? source.quasis[0]!.value.cooked : literalOf(source);
      const index = indexOf.get(path.posix.join(directory, String(specifier)));
      if (index === undefined) return;
      const call = `${name}(${index})`;
      // As long as it was: the source map is right for what comes after it.
      if (call.length <= end - start) {
        code = code.slice(0, start) + call.padEnd(end - start) + code.slice(end);
      }
    },
  }).visit(parseAst(worker.code));
  if (code === worker.code) return;
  const self = JSON.stringify(`./${path.posix.basename(worker.fileName)}`);
  const own = `function ${name}(i){return ${name}[i]??=import(${self}).then([${loads.join()}][i])}`;
  // Where the source map is, is said last.
  const end = code.lastIndexOf("\n//# sourceMappingURL=");
  worker.code = end < 0 ? `${code}\n${own}\n` : `${code.slice(0, end)}\n${own}${code.slice(end)}`;
}

const literalOf = (node: object) => (node as { value?: unknown }).value;

/** What `chunk` does, as a function of the exports of the Worker's chunk. `undefined` when it does more than that. */
function loadOf(chunk: Rolldown.OutputChunk, worker: Rolldown.OutputChunk): string | undefined {
  const nameOf = (node: { type: string }) =>
    node.type === "Identifier"
      ? (node as unknown as { name: string }).name
      : String(literalOf(node));
  const imported = new Map<string, string>();
  const starts: string[] = [];
  const exported: string[] = [];
  for (const node of parseAst(chunk.code).body) {
    if (node.type === "ImportDeclaration") {
      const file = path.posix.join(path.posix.dirname(chunk.fileName), node.source.value);
      if (file !== worker.fileName) return;
      for (const specifier of node.specifiers) {
        if (specifier.type !== "ImportSpecifier") return;
        imported.set(specifier.local.name, `w[${JSON.stringify(nameOf(specifier.imported))}]`);
      }
    } else if (node.type === "ExpressionStatement") {
      const { expression } = node;
      const call = expression.type === "AwaitExpression" ? expression.argument : expression;
      if (call.type !== "CallExpression" || call.arguments.length > 0) return;
      const start = call.callee.type === "Identifier" && imported.get(call.callee.name);
      if (!start) return;
      starts.push(`await ${start}();`);
    } else if (node.type === "ExportDefaultDeclaration") {
      // Of CommonJS: what its `require` returns, the same every time.
      const { declaration: call } = node;
      if (call.type !== "CallExpression" || call.arguments.length > 0) return;
      const required = call.callee.type === "Identifier" && imported.get(call.callee.name);
      if (!required) return;
      exported.push(`default:${required}()`);
    } else if (node.type === "ExportNamedDeclaration" && !node.source && !node.declaration) {
      for (const { local, exported: name } of node.specifiers) {
        const value = imported.get(nameOf(local));
        if (!value) return;
        exported.push(`get ${JSON.stringify(nameOf(name))}(){return ${value}}`);
      }
    } else return;
  }
  return `async w=>{${starts.join("")}return{__proto__:null,${exported.join()}}}`;
}

async function appBuild(
  bundle: Rolldown.OutputBundle,
  { environments }: ResolvedConfig,
): Promise<AppBuild> {
  const files: AppBuild["files"] = new Map();
  const chunks: Chunk[] = [];
  for (const output of Object.values(bundle)) {
    if (output.type === "chunk") chunks.push(output);
    else files.set(output.fileName, output.source);
  }
  chunks.sort((a, b) => (a.fileName < b.fileName ? -1 : 1));
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const entries = Object.entries(inputs).map(([name, id]) => {
    const chunk = chunks.find((it) => it.isEntry && it.name === name)!;
    return [id, chunk] as const;
  });

  const styles = new Set<string>();
  const seen = new Set(entries.map(([, chunk]) => chunk));
  for (const chunk of seen) {
    for (const file of chunk.viteMetadata?.importedCss ?? []) styles.add(file);
    for (const name of chunk.imports) if (byName.has(name)) seen.add(byName.get(name)!);
  }

  const modules: Record<string, string> = {};
  for (const chunk of chunks) modules[`/${chunk.fileName}`] = await toRunnerModule(chunk);
  const json = JSON.stringify(modules);
  const hash = createHash("sha256").update(json).digest("hex").slice(0, 8);
  const file = path.posix.join(environments[APP]!.build.assetsDir, `modules-${hash}.json`);
  files.set(file, json);

  return {
    entries: Object.fromEntries(entries.map(([id, chunk]) => [id, chunk.fileName])),
    modules: file,
    files,
    styles: [...styles],
  };
}
