import { defineConfig, devices } from "@playwright/test";
import { port } from "./tests/playwright/database.ts";

// The tests of tests/playwright/, against the Worker of `vite build`, which
// `vite preview` runs in workerd.
export default defineConfig({
  testDir: "./tests/playwright",
  globalSetup: "./tests/playwright/global-setup.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: "line",
  use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${port}` },
  webServer: {
    command: `vite preview --port ${port} --strictPort --logLevel error`,
    port,
    reuseExistingServer: false,
  },
});
