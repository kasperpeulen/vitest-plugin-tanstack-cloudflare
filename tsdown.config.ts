import { defineConfig } from "tsdown";

// File by file: the plugin hands Vite the path of a file, and modules that both
// graphs of the page evaluate stay the same module.
export default defineConfig({
  entry: ["src/**/*.ts", "!src/**/*.d.ts"],
  unbundle: true,
  dts: true,
  format: "esm",
  platform: "neutral",
  fixedExtension: false,
  copy: [{ from: "src/page/{tester.html,service-worker.js}", to: "dist/page" }],
  deps: { neverBundle: [/^[^./]/] },
});
