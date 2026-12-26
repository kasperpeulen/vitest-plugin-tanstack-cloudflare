import { withinTimeout } from "./assets.ts";

/**
 * Loads every font of the CSS in the document, before the app renders. A
 * browser starts to load one when a text needs it, and shows another until it
 * is there, which is what a page then measures as it renders. In fast mode only
 * the first page of a test file has that, as the CSS stays for the next with
 * its fonts: the order of the tests would show in their screenshots.
 */
export async function loadFonts(): Promise<void> {
  const fonts = Array.from(document.fonts).filter(
    ({ status }) => status === "unloaded" || status === "loading",
  );
  await Promise.all(
    fonts.map((font) =>
      withinTimeout(
        // One that fails shows as the next of its `font-family`, as in a browser.
        font.load().catch(() => {}),
        () => `The font ${font.family} ${font.weight} did not load`,
      ),
    ),
  );
}
