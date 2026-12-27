import { playwright } from "@vitest/browser-playwright";
import { endpoint } from "./browser.ts";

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

/** Vitest's own provider, with one browser for all tabs: the one in the container. */
export const screenshotProvider = () =>
  playwright({
    connectOptions: { wsEndpoint: endpoint },
    contextOptions: { reducedMotion: "reduce" },
    launchOptions: { args },
  });
