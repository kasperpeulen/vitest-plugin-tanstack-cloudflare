import { screenshots } from "vitest-plugin-tanstack-cloudflare/screenshots";
import { mergeConfig } from "vitest/config";
import config from "./vitest.config.ts";

// The same tests, with a screenshot of the page that each leaves open.
export default mergeConfig(config, { plugins: [screenshots()] });
