import path from "node:path";
import { fileURLToPath } from "node:url";
import { playwright } from "@vitest/browser-playwright";
import { tanstackCloudflare } from "vitest-plugin-tanstack-cloudflare";
import { screenshots } from "vitest-plugin-tanstack-cloudflare/screenshots";
import type { Plugin } from "vite";
import { args } from "../../src/vrt/provider.ts";
import { defineConfig } from "vitest/config";

// The runs that runs.test.ts starts: the test files of one directory, in one tab.

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const directory = process.env.RUN!;
/** Those in a copy of the app, for a run that changes it: see watch.test.ts. */
const { APP: root = file("../app"), TESTS: tests = file(directory) } = process.env;
const withScreenshots = !["clock", "watch"].includes(directory);

/** The browser of this computer in place of the one in Docker: a run only compares with itself. */
const localBrowser: Plugin = {
  name: "local-browser",
  config({ test }) {
    test!.globalSetup = [];
    test!.browser!.provider = playwright({ launchOptions: { args } });
  },
};

/** CSS that takes a while to load, and its fonts after it, as over a network. */
const slowFonts: Plugin = {
  name: "slow-fonts",
  configureServer({ middlewares }) {
    middlewares.use(({ url }, _, next) => {
      const delay = url!.includes("?stuck") ? 7000 : 200;
      setTimeout(next, /linked-font\.css|\.ttf/.test(url!) ? delay : 0);
    });
  },
};

export default defineConfig({
  root,
  // Next to the runs of test/vitest.config.ts, which have other plugins.
  cacheDir: `node_modules/.vite-${directory}`,
  plugins: [
    tanstackCloudflare({
      main: "src/server.ts",
      mode: "fast",
      d1: { DB: { migrations: "migrations" } },
      r2: ["MEDIA"],
    }),
    withScreenshots ? [screenshots(), localBrowser] : [],
    directory === "fonts" ? slowFonts : [],
  ],
  test: {
    dir: tests,
    include: ["**/*.test.ts"],
    setupFiles: withScreenshots ? [] : [path.join(tests, "setup.ts")],
    isolate: false,
    maxWorkers: 1,
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
