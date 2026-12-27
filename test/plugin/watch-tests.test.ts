import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test, vi } from "vitest";
import { createVitest } from "vitest/node";

// What the plugin answers when Vitest asks for the tests of a change. No test
// runs: ../runs/watch.test.ts has a whole run.

const directory = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const root = directory("../app");

test("leaves a change to Vitest until it knows, and for what another project has too", async () => {
  vi.stubEnv("RUN", "watch");
  const vitest = await createVitest(
    "test",
    {
      root,
      config: false,
      watch: true,
      fsModuleCache: false,
      reporters: [{}],
      projects: [directory("../runs/vitest.config.ts"), { root, test: { name: "unit" } }],
    },
    { root },
  );
  onTestFinished(() => vitest.close());
  const testsOf = (file: string) => {
    const changed = path.join(root, file);
    const [{ pattern, testsToRun }] = vitest.config.watchTriggerPatterns as [
      NonNullable<typeof vitest.config.watchTriggerPatterns>[number],
    ];
    const tests = testsToRun(changed, pattern.exec(changed)!);
    return (
      tests &&
      [tests]
        .flat()
        .map((test) => path.basename(test, ".test.ts"))
        .sort()
    );
  };

  expect(testsOf("title.ts")).toBeUndefined();
  await expect.poll(() => testsOf("title.ts")).toEqual(["any", "home"]);
  expect(testsOf("migrations/0002_new.sql")).toHaveLength(5);
  expect(testsOf("../runs/watch/hook.ts")).toHaveLength(5);
  expect(testsOf("src/not-imported.ts")).toBeUndefined();
  vitest.config.forceRerunTriggers.push("**/title.ts");
  expect(testsOf("title.ts")).toBeUndefined();
  vitest.config.forceRerunTriggers.pop();

  const unit = vitest.projects.find(({ name }) => name === "unit")!;
  await unit.vite.environments.ssr.transformRequest("/title.ts");
  expect(testsOf("title.ts")).toBeUndefined();
  expect(testsOf("src/routes/people.tsx")).toEqual(["any", "people"]);

  // Only the server of Vitest itself watches files, and not that of a project.
  const { client } = vitest.projects.find((project) => project !== unit)!.vite.environments;
  const options = "virtual:tanstack-cloudflare/options";
  await client!.transformRequest(options);
  const module = client!.moduleGraph.getModuleById(`\0${options}`)!;
  expect(module.transformResult).not.toBeNull();
  vitest.vite.watcher.emit("all", "add", path.join(root, "migrations/0002_new.sql"));
  expect(module.transformResult).toBeNull();
});
