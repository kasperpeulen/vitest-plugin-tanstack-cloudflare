import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "@tanstack/react-start/server-entry" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "notes",
    entrypoint,
    compatibilityDate: "2026-12-17",
    env: { DB: bindings.d1({ name: "notes" }) },
  },
});
