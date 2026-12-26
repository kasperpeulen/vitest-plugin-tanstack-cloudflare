import "./platform.ts";
import { afterAll, afterEach, beforeEach, expect, vi } from "vitest";
import options from "virtual:tanstack-cloudflare/options";
import { fetchAppAhead } from "./browser-code.ts";
import { keepDates } from "./dates.ts";
import { registry } from "./registry.ts";

// The setup file of every test file, which the plugin registers.

const isFirstFile = registry.speedFeatures === undefined;
registry.speedFeatures = options.speedFeatures;
if (isFirstFile) {
  keepDates();
  void fetchAppAhead();
}
// After the platform, which the modules of the server read as they load. The
// app's Worker comes with the rest, which waits for SQLite.
const [
  { cleanup, newBrowserContext },
  { answerElements },
  { loadWorker },
  { restoreBindings },
  page,
  watch,
] = await Promise.all([
  import("./index.ts"),
  import("./element-requests.ts"),
  import("./server.ts"),
  import("../cloudflare/workers.ts"),
  import("./page.ts"),
  import("./watch-dom.ts"),
  import("virtual:tanstack-cloudflare/main"),
]);
// In the setup file, so that its first load does not count for a test's timeout.
await loadWorker();
restoreBindings();
if (isFirstFile) answerElements();
// A change of a file reached the dev server on a connection of Vitest's own.
page.forgetHeardVersions();

if (options.speedFeatures.watchDom) {
  const fakeTimers = () => vi.isFakeTimers();
  watch.watchPolls(expect, fakeTimers);
  watch.watchLocators(fakeTimers);
}

// Also before a test: Vitest skips the other `afterEach` hooks when one throws.
beforeEach(async () => {
  await cleanup();
  await newBrowserContext();
});
afterEach(() => cleanup());
afterAll(() => page.leaveKeptApp());
