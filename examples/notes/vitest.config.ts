import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { tanstackCloudflare } from "vitest-plugin-tanstack-cloudflare";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Vite's cache is of the runtime that made it: see "On Bun" in the README.
  cacheDir: process.versions.bun ? "node_modules/.vite-bun" : undefined,
  plugins: [tanstackCloudflare({ d1: { DB: { migrations: "drizzle" } } }), react()],
  test: {
    include: ["tests/vitest/*.test.ts"],
    isolate: false,
    maxWorkers: "50%",
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
