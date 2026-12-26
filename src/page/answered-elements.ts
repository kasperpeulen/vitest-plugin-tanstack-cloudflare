// The URLs that the Worker answered for elements like an `<img>`.
const answered = new Set<string>();
const forgotten = new Set<string>();

export const elementAnswered = (url: string): unknown => answered.add(url);

// A test's own timers may be fake.
const setTimeout = globalThis.setTimeout;
/** How long a page that is left waits for an image. */
const loadTimeout = 1000;

/**
 * Waits for the images that a page still loads as it is left. The Worker
 * answers them, and a request that is on its way could else get there in the
 * next test. A lazy image may never load, so it is not waited for.
 */
export async function imagesLoaded(): Promise<void> {
  const loading = Array.from(document.images).filter(
    (image) => !image.complete && image.loading !== "lazy",
  );
  if (loading.length === 0) return;
  const loaded = loading.map((image) => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    for (const type of ["load", "error"]) image.addEventListener(type, resolve, { once: true });
    return promise;
  });
  await Promise.race([
    Promise.all(loaded),
    new Promise((resolve) => setTimeout(resolve, loadTimeout)),
  ]);
}

let loads: PerformanceObserver | undefined;
const forgetting = new Set<string>();

/**
 * Forgets every bitmap once it has loaded, so an `<img>` that comes later loads
 * it anew. From the same image in a larger size Chromium can make a smaller
 * one, which is a few shades off: how a page looks would depend on what the tab
 * showed before. Not for a background of the CSS, which stays with its style.
 */
export function forgetEveryBitmap(): void {
  if (loads) return;
  loads = new PerformanceObserver((list) => forget(bitmapsIn(list.getEntries())));
  loads.observe({ type: "resource", buffered: true });
}

const bitmapsIn = (entries: PerformanceEntryList) =>
  (entries as PerformanceResourceTiming[])
    .filter(({ name, contentType, initiatorType }) => {
      // Of `forget()` itself, and not a preload of the app.
      if (initiatorType === "link" && forgetting.delete(name)) return false;
      if (contentType === "image/svg+xml") return false;
      // Of another site only the element that asked is known.
      return contentType ? contentType.startsWith("image/") : initiatorType === "img";
    })
    .map(({ name }) => name);

/** Whether a request for a stylesheet can be one of `forgetElements()`, which needs no answer. */
export const isForgotten = (url: string): boolean => forgotten.has(url);

/** Has the next page ask again for what the Worker answered. */
export function forgetElements(): void {
  if (loads) forget(bitmapsIn(loads.takeRecords()));
  forget(answered);
  answered.clear();
}

/**
 * Chromium shows an image again that this document has had, also one with
 * `no-store`, until the document asks for its URL as something else than an image.
 */
function forget(urls: Iterable<string>): void {
  for (const url of new Set(urls)) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    document.head.append(link);
    link.remove();
    forgotten.add(link.href);
    if (loads) forgetting.add(link.href);
  }
}
