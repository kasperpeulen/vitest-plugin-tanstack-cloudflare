import { ASSET_TIMEOUT_MS } from "./assets.ts";

// A test's own timers may be fake.
const setTimeout = globalThis.setTimeout;

/**
 * Loads every font of the CSS in the document, before the app renders. A
 * browser starts to load one when a text needs it, and shows another until it
 * is there, which is what a page then measures as it renders. In fast mode only
 * the first page of a test file has that, as the CSS stays for the next with
 * its fonts: the order of the tests would show in their screenshots.
 */
export async function loadFonts(): Promise<void> {
  const fonts = Array.from(document.fonts).filter(({ status }) => status !== "loaded");
  if (fonts.length === 0) return;
  await Promise.race([
    // One that fails shows as the next of its `font-family`, as in a browser.
    Promise.allSettled(fonts.map((font) => font.load())),
    // One that never answers is for the capture to wait for.
    new Promise((resolve) => setTimeout(resolve, ASSET_TIMEOUT_MS)),
  ]);
}
