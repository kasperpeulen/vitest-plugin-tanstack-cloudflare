import { PlaywrightBrowserProvider, playwright } from "@vitest/browser-playwright";
import type { BrowserProvider, TestProject } from "vitest/node";
import { endpoint } from "./browser.ts";

// How Vitest gets its pages for the screenshots. A capture waits for the next
// frame that Chromium draws, and for what other pages of the same browser
// draw. So each tab has a browser of its own here.

// The same page has to give the same bytes on every machine. The container
// has the same Chromium and fonts everywhere, and the CPU is left.
export const args = [
  // Skia picks its code by what the CPU can do, which rounds differently.
  "--disable-skia-runtime-opts",
  // Rasters a tile whole, not the part that changed, which anti-aliases ±1.
  "--disable-partial-raster",
  "--disable-gpu",
  "--disable-lcd-text",
  "--font-render-hinting=none",
  "--force-color-profile=srgb",
  "--force-device-scale-factor=1",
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
    if (!provider) {
      // Each listens to the end of the process, which is no leak.
      process.setMaxListeners(process.getMaxListeners() + 1);
      tabs.set(id, (provider = new PlaywrightBrowserProvider(project, options)));
    }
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
    // Vitest's commands ask the provider for the page too.
    getCommandsContext: (id) => ({ ...tab(id).getCommandsContext(id), provider: tab(id) }),
    getCDPSession: (id) => tab(id).getCDPSession(id),
    openPage: (id, url, how) => tab(id).openPage(id, url, how),
    async close(how) {
      await Promise.all(Array.from(tabs.values(), (provider) => provider.close(how)));
    },
  };
}
