import type { IncomingMessage } from "node:http";
import MagicString from "magic-string";
import { type Plugin, type Rolldown } from "vite";
import {
  ssrDynamicImportKey,
  ssrExportAllKey,
  ssrExportNameKey,
  ssrImportKey,
  ssrImportMetaKey,
  ssrModuleExportsKey,
} from "vite/module-runner";
import {
  type CoverageModule,
  coverageModulePath,
  coverageQuery,
} from "../page/dev-server-protocol.ts";
import { SERVER } from "./environments.ts";

// The app's browser code as it ran in the page, for the V8 coverage of Vitest,
// which asks the environment of the tests for the source and the source map of
// what the browser loaded: see src/page/coverage.ts.

/** What `new AsyncFunction()` has the browser run, line for line. */
const parameters = [
  ssrModuleExportsKey,
  ssrImportMetaKey,
  ssrImportKey,
  ssrDynamicImportKey,
  ssrExportAllKey,
  ssrExportNameKey,
];
const AsyncFunction = async function () {}.constructor as new (...args: string[]) => object;
const asItRan = (code: string) => String(new AsyncFunction(...parameters, `"use strict";${code}`));

export function coverage(): Plugin {
  const modules = new Map<string, { code: string; map: Rolldown.SourceMapInput }>();
  return {
    name: "tanstack-cloudflare:coverage",
    enforce: "pre",
    configureServer({ middlewares, environments }) {
      const { moduleGraph } = environments[SERVER]!;
      middlewares.use(async (request, response, next) => {
        if (request.url !== coverageModulePath) return next();
        try {
          const { file, code } = JSON.parse(await textOf(request)) as CoverageModule;
          const ran = asItRan(code);
          modules.set(file, { code: ran, map: sourceMapOf(code) ?? sourceMapOfItself(file, ran) });
          for (const module of moduleGraph.getModulesByFile(file) ?? []) {
            moduleGraph.invalidateModule(module);
          }
          response.writeHead(204).end();
        } catch (error) {
          next(error);
        }
      });
    },
    load(id) {
      if (this.environment.name !== SERVER) return;
      const [file, query] = id.split("?", 2);
      if (new URLSearchParams(query).has(coverageQuery)) return modules.get(fileOf(file!));
    },
  };
}

async function textOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString();
}

/** The one that Vite puts at the end of a module for a module runner: the last, as code can have one in a string. */
function sourceMapOf(code: string): Rolldown.SourceMapInput | undefined {
  const comments = /^\/\/# sourceMappingURL=data:application\/json;[^,\n]*base64,([\w+/=]+)$/gm;
  const base64 = [...code.matchAll(comments)].at(-1)?.[1];
  const map =
    base64 && (JSON.parse(Buffer.from(base64, "base64").toString()) as { mappings: string });
  return map && map.mappings ? (map as Rolldown.SourceMapInput) : undefined;
}

const sourceMapOfItself = (file: string, code: string): Rolldown.SourceMapInput =>
  new MagicString(code).generateMap({ source: `file://${file}`, includeContent: true });

/** The file of a module: Vitest asks by its path, or by the URL that the browser has for it. */
function fileOf(id: string): string {
  if (!/^(https?|file):\/\//.test(id)) return id.replace(/^\/@fs(?=\/)/, "");
  const path = decodeURIComponent(new URL(id).pathname).replace(/^\/@fs(?=\/)/, "");
  return path.replace(/^\/(?=[A-Za-z]:)/, "");
}
