import path from "node:path";
import { fileURLToPath } from "node:url";
import { playwright } from "@vitest/browser-playwright";
import type { Plugin } from "vite";
import type {} from "vitest/config";
import { endpoint } from "./browser.ts";

const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
const local = (file: string) => fileURLToPath(new URL(`./${file}.${extension}`, import.meta.url));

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
];

/**
 * Compares the page that a test leaves open with its screenshots, on a phone
 * and on a laptop, to the pixel. For after `tanstackCloudflare()` in the
 * `plugins`. Chromium runs in Playwright's image, in Docker, so that every
 * machine captures the same.
 */
export function screenshots(): Plugin {
  return {
    name: "tanstack-cloudflare:screenshots",
    config: () => ({
      test: {
        globalSetup: [local("browser")],
        setupFiles: [local("setup")],
        // The browser in the container opens the servers of Vitest here.
        api: { host: "127.0.0.1" },
        browser: {
          provider: playwright({
            connectOptions: { wsEndpoint: endpoint },
            contextOptions: { reducedMotion: "reduce" },
            launchOptions: { args },
          }),
          viewport: { width: 390, height: 844 },
          screenshotFailures: false,
          commands: {
            parkPointer: ({ page }) => page.mouse.move(0, 0),
          },
          expect: {
            toMatchScreenshot: {
              comparatorName: "pixelmatch",
              // One pixel that differs, anti-aliased or not, fails.
              comparatorOptions: { threshold: 0, includeAA: true, allowedMismatchedPixels: 0 },
              // src/vrt/setup.ts does it once, and Playwright would in every capture.
              screenshotOptions: { animations: "allow", caret: "initial" },
              // Without the platform and browser, which are always the same.
              resolveScreenshotPath: (of) =>
                path.join(
                  of.root,
                  of.testFileDirectory,
                  of.screenshotDirectory,
                  of.testFileName,
                  `${of.arg}${of.ext}`,
                ),
            },
          },
        },
      },
    }),
  };
}
