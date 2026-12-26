import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { tanstackCloudflare } from "vitest-plugin-tanstack-cloudflare";
import { defineConfig } from "vitest/config";

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const migrations = file("app/migrations");

const tab = (mode: "fidelity" | "fast", include: string[]) => ({
  root: file("app"),
  plugins: [
    tanstackCloudflare({
      main: "src/server.ts",
      mode,
      d1: { DB: { migrations } },
      r2: ["MEDIA"],
      rateLimits: { LIMIT: { limit: 2, period: 60 as const } },
      durableObjects: { ROOM: "Room" },
      workflows: { ORDER: "OrderFlow" },
      vars: { SECRET: "s3cret", CONFIG: { list: [1] } },
    }),
  ],
  resolve: { alias: { "cloudflare:test": "vitest-plugin-tanstack-cloudflare/test" } },
  test: {
    name: mode,
    dir: file("."),
    include,
    isolate: false,
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      instances: [{ browser: "chromium" as const, name: `${mode} ` }],
    },
  },
});

export default defineConfig({
  test: {
    // workerd reports what a Durable Object throws to its caller here as well.
    onUnhandledError: ({ message }) => (message === "out of range" ? false : undefined),
    projects: [
      // The same tests of the bindings in the tab and in workerd.
      tab("fidelity", ["conformance/*.test.ts", "behavior/*.test.ts"]),
      tab("fast", ["behavior/*.test.ts"]),
      {
        root: file("."),
        plugins: [
          cloudflareTest(async () => ({
            main: file("app/src/worker.ts"),
            additionalExports: { Greeter: "WorkerEntrypoint" },
            miniflare: {
              compatibilityDate: "2026-12-17",
              bindings: { MIGRATIONS: await readD1Migrations(migrations) },
              d1Databases: ["DB"],
              r2Buckets: ["MEDIA"],
              ratelimits: { LIMIT: { namespace_id: "1", simple: { limit: 2, period: 60 } } },
              durableObjects: { ROOM: { className: "Room", useSQLite: true } },
              workflows: { ORDER: { name: "order", className: "OrderFlow" } },
            },
          })),
        ],
        test: {
          name: "workerd",
          include: ["conformance/*.test.ts"],
          setupFiles: [file("workerd-setup.ts")],
        },
      },
    ],
  },
});
