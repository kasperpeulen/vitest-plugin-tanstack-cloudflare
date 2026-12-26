import { PlaywrightBrowserProvider, playwright } from "@vitest/browser-playwright";
import type { Page } from "playwright";
import type { BrowserProvider, TestProject } from "vitest/node";
import { endpoint } from "./browser.ts";

// How Vitest gets its pages for the screenshots. Chromium draws 60 times per
// second, and a capture waits for the next time, and for what other pages of
// the same browser draw. So here each tab has a browser of its own, which
// draws when it is told to: at once for a capture, and else as often as always.

// The same page has to give the same bytes on every machine. The container
// has the same Chromium and fonts everywhere, and the CPU is left.
const args = [
  // Skia picks its code by what the CPU can do, which rounds differently.
  "--disable-skia-runtime-opts",
  // Rasters a tile whole, not the part that changed, which anti-aliases ±1.
  "--disable-partial-raster",
  "--disable-gpu",
  "--disable-lcd-text",
  "--font-render-hinting=none",
  "--force-color-profile=srgb",
  "--force-device-scale-factor=1",
  // Draws only for `HeadlessExperimental.beginFrame`, and then all there is.
  "--enable-begin-frame-control",
  "--run-all-compositor-stages-before-draw",
];
const options = {
  // The server in the container starts a browser for every connection.
  connectOptions: { wsEndpoint: endpoint },
  contextOptions: { reducedMotion: "reduce" as const },
  launchOptions: { args },
};

export const screenshotProvider = () => ({
  ...playwright(options),
  providerFactory: browserPerTab,
});

function browserPerTab(project: TestProject): BrowserProvider {
  // Of Vitest's provider, which has one browser: one for each tab.
  const tabs = new Map<string, PlaywrightBrowserProvider>();
  const tab = (id: string) => {
    let provider = tabs.get(id);
    if (!provider) tabs.set(id, (provider = new PlaywrightBrowserProvider(project, options)));
    return provider;
  };
  // Without a tab, for what is the same for all.
  const { name, supportsParallelism, initScripts } = tab("none");
  return {
    name,
    supportsParallelism,
    initScripts,
    mocker: {
      register: (id, module) => tab(id).mocker!.register(id, module),
      delete: (id, module) => tab(id).mocker!.delete(id, module),
      clear: (id) => tab(id).mocker!.clear(id),
    },
    getCommandsContext: (id) => tab(id).getCommandsContext(id),
    getCDPSession: (id) => tab(id).getCDPSession(id),
    async openPage(id, url, how) {
      await tab(id).openPage(id, url, how);
      await drawFrames(tab(id).getPage(id));
    },
    async close(how) {
      await Promise.all(Array.from(tabs.values(), (provider) => provider.close(how)));
    },
  };
}

/** How long a frame may take: one of a page takes milliseconds. */
const frameTimeout = 10_000;

async function drawFrames(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  // One at a time, and none while the page gets another size: Chromium would
  // never finish either.
  let last: Promise<unknown> = Promise.resolve();
  const next = <T>(run: () => Promise<T>): Promise<T> => {
    const result = last.then(run);
    last = result.catch(() => {});
    return result;
  };
  const frame = (screenshot?: { format: "png" }) =>
    next(async () => {
      const { promise: late, reject } = Promise.withResolvers<never>();
      const timer = setTimeout(() => {
        reject(new Error(`Chromium did not draw a frame within ${frameTimeout / 1000}s.`));
      }, frameTimeout);
      try {
        const drawn = session.send("HeadlessExperimental.beginFrame", { screenshot });
        return await Promise.race([drawn, late]);
      } finally {
        clearTimeout(timer);
      }
    });

  const setViewportSize = page.setViewportSize.bind(page);
  page.setViewportSize = (size) => next(() => setViewportSize(size));
  page.screenshot = async () => {
    // What changed since the last frame, and then a picture of it.
    await frame();
    const { screenshotData } = await frame({ format: "png" });
    if (!screenshotData) throw new Error("Chromium drew a frame without a screenshot.");
    return Buffer.from(screenshotData, "base64");
  };

  // `requestAnimationFrame()` and observers run as part of a frame.
  const pump = setInterval(() => void frame().catch(() => {}), 1000 / 60);
  page.on("close", () => clearInterval(pump));
}
