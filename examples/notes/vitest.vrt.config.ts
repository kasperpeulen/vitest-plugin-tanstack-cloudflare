import { screenshots } from "vitest-plugin-tanstack-cloudflare/screenshots";
import { mergeConfig } from "vitest/config";
import config from "./vitest.config.ts";

// The same tests, with a screenshot of the page that each leaves open. The tabs
// share one Chromium, which more than four of them hardly make any faster.
export default mergeConfig(config, {
  plugins: [screenshots()],
  test: { maxWorkers: 4 },
});
