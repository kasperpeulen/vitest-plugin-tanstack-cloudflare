import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import type {} from "vitest/config";
import { screenshotProvider } from "./provider.ts";
import { comparing, reportScreenshots } from "./report.ts";

const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
const local = (file: string) => fileURLToPath(new URL(`./${file}.${extension}`, import.meta.url));

/**
 * Compares the page that a test leaves open with its screenshots, on a phone
 * and on a laptop, to the pixel. For after `tanstackCloudflare()` in the
 * `plugins`. Chromium runs in Docker, always in the same image, so that every
 * machine captures the same.
 */
export function screenshots(): Plugin {
  return {
    name: "tanstack-cloudflare:screenshots",
    config: ({ cacheDir = "node_modules/.vite" }) => ({
      // Vite makes its cache anew for another list of plugins, also while the
      // tests without screenshots run from it.
      cacheDir: `${cacheDir}-screenshots`,
      test: {
        globalSetup: [local("browser")],
        setupFiles: [local("setup")],
        // The browser in the container opens the servers of Vitest here.
        api: { host: "127.0.0.1" },
        browser: {
          provider: screenshotProvider(),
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
                comparing(
                  path.join(
                    of.root,
                    of.testFileDirectory,
                    of.screenshotDirectory,
                    of.testFileName,
                    `${of.arg}${of.ext}`,
                  ),
                ),
            },
          },
        },
      },
    }),
    configureVitest: ({ vitest }) => reportScreenshots(vitest, local("setup")),
    // With `optional` a font only shows if it is there within 100 ms. The
    // capture waits for the others.
    transform: {
      filter: { id: /\.(css|less|sass|scss|styl|stylus|pcss|postcss)($|\?)/, code: "font-display" },
      handler: (code) => ({
        code: code.replace(/(font-display:\s*)optional/g, "$1swap"),
        map: null,
      }),
    },
  };
}
