import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "vite";
import { expect, onTestFinished, test } from "vitest";
import { onInvalidation, versionOf } from "../../src/plugin/module-versions.ts";

// A dev server of a project where `page.ts` imports `badge.ts`, which
// imports `label.ts`, and `note.ts` imports nothing, with the modules of an
// environment that a runner fetched.
async function serve() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "module-versions-")));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    "page.ts": 'export { badge } from "./badge.ts";\n',
    "badge.ts": 'import { label } from "./label.ts";\nexport const badge = label;\n',
    "label.ts": 'export const label = "Label";\n',
    "note.ts": 'export const note = "Note";\n',
  };
  for (const [name, code] of Object.entries(files)) fs.writeFileSync(path.join(root, name), code);
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false, watch: null },
  });
  onTestFinished(() => server.close());
  const environment = server.environments.ssr;
  for (const name of Object.keys(files)) await environment.transformRequest(`/${name}`);
  const { moduleGraph } = environment;
  const id = (name: string) => path.join(root, name);
  return { environment, moduleGraph, id };
}

test("is a new version for a change of a file, a plugin's invalidation and HMR", async () => {
  const { environment, moduleGraph, id } = await serve();
  const versions = [versionOf(moduleGraph)];
  expect(versions).toEqual([0]);

  moduleGraph.onFileChange(id("label.ts"));
  versions.push(versionOf(moduleGraph));
  moduleGraph.invalidateModule(moduleGraph.getModuleById(id("note.ts"))!);
  versions.push(versionOf(moduleGraph));
  await environment.reloadModule(moduleGraph.getModuleById(id("badge.ts"))!);
  versions.push(versionOf(moduleGraph));

  expect(new Set(versions).size).toBe(4);
  expect(versions).toEqual(versions.toSorted((a, b) => a - b));
});

test("tells of an invalidation once, after it, whatever made it", async () => {
  const { environment, moduleGraph, id } = await serve();
  const heard: number[] = [];
  onInvalidation(environment, () => heard.push(versionOf(moduleGraph)));

  // As Vitest's watcher does, without a hook of a plugin: the file's modules
  // and their importers.
  moduleGraph.onFileChange(id("label.ts"));
  expect(heard).toEqual([]);
  await Promise.resolve();
  expect(heard).toEqual([versionOf(moduleGraph)]);

  // As the optimizer does, every module of the graph: once.
  moduleGraph.invalidateAll();
  await Promise.resolve();
  // And Vite's HMR.
  await environment.reloadModule(moduleGraph.getModuleById(id("note.ts"))!);
  expect(heard).toHaveLength(3);
  expect(heard.at(-1)).toBe(versionOf(moduleGraph));
});
