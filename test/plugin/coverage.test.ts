import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import type { ViteDevServer } from "vite";
import { expect, test, vi } from "vitest";
import { coverageModulePath, coverageQuery } from "../../src/page/dev-server-protocol.ts";
import { coverage } from "../../src/plugin/coverage.ts";

const file = "/app/src/note page.tsx";

function setup() {
  const plugin = coverage() as unknown as {
    configureServer(server: ViteDevServer): void;
    load(this: { environment: { name: string } }, id: string): unknown;
  };
  const module = {};
  const moduleGraph = { getModulesByFile: vi.fn(() => [module]), invalidateModule: vi.fn() };
  let handle!: (request: IncomingMessage, response: unknown, next: unknown) => Promise<void>;
  plugin.configureServer({
    middlewares: { use: (handler: typeof handle) => (handle = handler) },
    environments: { client: { moduleGraph } },
  } as unknown as ViteDevServer);
  const post = async (code: string) => {
    const response = { writeHead: vi.fn(() => response), end: vi.fn() };
    const body = Readable.from([Buffer.from(JSON.stringify({ file, code }))]);
    const next = vi.fn();
    await handle(Object.assign(body, { url: coverageModulePath }) as never, response, next);
    expect(next).not.toHaveBeenCalled();
    expect(response.writeHead).toHaveBeenCalledWith(204);
  };
  const load = (id: string, name = "client") => plugin.load.call({ environment: { name } }, id);
  return { post, load, module, moduleGraph };
}

type Loaded = { code: string; map: { sources: string[]; mappings: string } };

test("has what ran in the page by its coverage URL, and by nothing else", async () => {
  const { post, load, module, moduleGraph } = setup();
  await post("const answer = 42;\n");

  expect(load(file)).toBeUndefined();
  expect(load(`${file}?${coverageQuery}=1`, "react_client")).toBeUndefined();
  const loaded = load(`${file}?${coverageQuery}=1`) as Loaded;
  const url = `http://localhost:5173/@fs${encodeURI(file)}?${coverageQuery}=1`;
  expect(load(url)).toBe(loaded);
  expect(loaded.code).toContain("const answer = 42;");
  expect(loaded.map.sources).toEqual([`file://${file}`]);
  expect(moduleGraph.invalidateModule).toHaveBeenCalledWith(module);
});

test("keeps the source map of the module", async () => {
  const { post, load } = setup();
  const map = { version: 3, sources: ["note page.tsx"], names: [], mappings: ";;AAAA" };
  const base64 = Buffer.from(JSON.stringify(map)).toString("base64");
  await post(
    `const answer = "//# sourceMappingURL=data:application/json;base64,e30=";\n//# sourceMappingSource=vite-generated\n//# sourceMappingURL=data:application/json;charset=utf-8;base64,${base64}\n`,
  );
  expect((load(`${file}?${coverageQuery}=1`) as Loaded).map).toEqual(map);
});
