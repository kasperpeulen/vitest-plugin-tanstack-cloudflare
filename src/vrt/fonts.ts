import { registry } from "../page/registry.ts";

// A browser starts to load a font once a text needs it, and shows another one
// until then. A page that measures its text as it renders has the size of that
// one. In fast mode only the first page of a test file has this: the CSS stays
// for the next, and its fonts with it. So the order of the tests would show in
// their screenshots. Here a stylesheet has loaded once all of its fonts have:
// React and the router already wait for the stylesheets of a page.

/** How long a stylesheet waits for its fonts: one that never answers holds up nothing else. */
const FONT_TIMEOUT_MS = 5000;
// A test's own timers may be fake.
const setTimeout = globalThis.setTimeout;

const unloadedFonts = () =>
  Array.from(document.fonts).filter(({ status }) => status === "unloaded" || status === "loading");

/** Loads every font of the CSS in the document, also those that no text needs yet. */
async function loadFonts(): Promise<void> {
  const fonts = unloadedFonts();
  if (fonts.length === 0) return;
  await Promise.race([
    // One that fails shows as the next of its `font-family`, as in a browser.
    Promise.allSettled(fonts.map((font) => font.load())),
    new Promise((resolve) => setTimeout(resolve, FONT_TIMEOUT_MS)),
  ]);
}

/** Before those who wait for the stylesheet hear of it, which they do once its fonts are there. */
function holdForFonts(event: Event): void {
  const { target, isTrusted } = event;
  if (!isTrusted || !(target instanceof HTMLLinkElement) || target.rel !== "stylesheet") return;
  if (unloadedFonts().length === 0) return;
  event.stopImmediatePropagation();
  void loadFonts().then(() => target.dispatchEvent(new Event("load")));
}

/** Has every page of the app render with its fonts. */
export function renderWithFonts(): void {
  // The same function every time, so the document has it once.
  document.addEventListener("load", holdForFonts, true);
  // For CSS that a module imports: no stylesheet loads for that.
  registry.loadFonts = loadFonts;
}
