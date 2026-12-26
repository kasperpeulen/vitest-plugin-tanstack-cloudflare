// What a capture needs that no assertion covers: the fonts, images and CSS
// background images of the page are loaded. Each is a check that costs nothing
// once they are. Of mealdrop-lfs, test/screenshot-assets.ts.

// An image that neither loads nor fails is an error of the test, not a reason
// to wait for the hook's timeout.
const ASSET_TIMEOUT_MS = 5000;
// A test's own timers may be fake.
const { setTimeout, clearTimeout } = globalThis;

function collectImages(root: Document | ShadowRoot = document) {
  const images = Array.from(root.querySelectorAll("img"));
  const elements = Array.from(root.querySelectorAll("*"));

  for (const element of elements) {
    if (element.shadowRoot) {
      images.push(...collectImages(element.shadowRoot));
    }
  }

  return images;
}

// The <source>s of a <picture> choose the image's source, as its own srcset
// does elsewhere.
function sourcesOf(image: HTMLImageElement) {
  const picture = image.parentElement;
  if (picture?.tagName !== "PICTURE") return [];
  return Array.from(picture.children).filter(
    (child): child is HTMLSourceElement => child.tagName === "SOURCE",
  );
}

function isResponsive(image: HTMLImageElement) {
  return image.srcset !== "" || sourcesOf(image).some((source) => source.srcset !== "");
}

// Loaded and decoded: with `decoding="async"` a frame drawn right after the
// load can still show nothing where the image is.
async function waitForImage(image: HTMLImageElement) {
  if (!image.complete) {
    await new Promise<void>((resolve) => {
      const done = () => {
        image.removeEventListener("load", done);
        image.removeEventListener("error", done);
        resolve();
      };
      image.addEventListener("load", done);
      image.addEventListener("error", done);
    });
  }
  await image.decode().catch(() => {});
}

// The URLs of the CSS background images on the page. The browser draws one
// once it has loaded, as it does an <img>, but no element tells when.
function backgroundImageUrls() {
  const urls = new Set<string>();
  for (const element of document.querySelectorAll("*")) {
    const { backgroundImage } = getComputedStyle(element);
    if (backgroundImage === "none") continue;
    for (const [, url] of backgroundImage.matchAll(/url\("([^"]+)"\)/g)) urls.add(url!);
  }
  return [...urls];
}

// The same URL as an <img>: it shares the background's resource, and is
// complete and decoded when that is.
async function waitForBackgroundImage(url: string) {
  const image = new Image();
  image.src = url;
  await waitForImage(image);
}

function waitForImages(images: HTMLImageElement[]) {
  return Promise.all(
    images
      .filter((image) => image.currentSrc || image.src || isResponsive(image))
      .map((image) =>
        withinTimeout(
          waitForImage(image),
          () => `The image ${image.currentSrc || image.src} did not load`,
        ),
      ),
  );
}

export async function withinTimeout(wait: Promise<unknown>, what: () => string) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      wait,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`${what()} within ${ASSET_TIMEOUT_MS} ms`)),
          ASSET_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

// A lazy image loads once it is near the viewport, which for one below the
// fold is never: the capture shows the whole page, so it loads now.
function startLazyImages(images: HTMLImageElement[]) {
  const lazy = images.filter((image) => image.loading === "lazy" && !image.complete);
  for (const image of lazy) image.loading = "eager";
  return lazy;
}

// Before the page's height is measured first: one without a size in the HTML
// changes it when it loads, and the viewport would have to grow once more.
// Not a responsive one: this early Chromium can still have the larger source
// of the test before, and takes that.
export async function loadLazyImages() {
  const images = collectImages().filter((image) => !isResponsive(image));
  await waitForImages(startLazyImages(images));
}

// Before the page's height is measured again: an image that loads can
// change it.
// `widthChanged`: the viewport has a new width since the last capture.
export async function waitForAssets(widthChanged: boolean) {
  // A font starts loading when layout first needs it. Until a layout has run
  // since the render, the status is "loaded" while the text would be drawn in
  // the fallback font: the layout comes first.
  document.documentElement.getBoundingClientRect();
  if (document.fonts.status !== "loaded") await document.fonts.ready;
  const images = collectImages();
  const responsiveImages = images.filter(isResponsive);
  // An image with a srcset picks a source for a new width some frames later,
  // and a capture before that shows none. Setting the attribute again makes it
  // pick now; it loads in a microtask. The source may come from the memory
  // cache, complete at once but not decoded.
  if (widthChanged && responsiveImages.length > 0) {
    for (const image of responsiveImages) {
      for (const element of [image, ...sourcesOf(image)]) {
        const { srcset } = element;
        if (srcset !== "") element.srcset = srcset;
      }
    }
    await Promise.resolve();
  }
  // Those that the page rendered for its new size.
  startLazyImages(images);
  await waitForImages(
    images.filter((image) => !image.complete || (widthChanged && responsiveImages.includes(image))),
  );
  await Promise.all(
    backgroundImageUrls().map((url) =>
      withinTimeout(waitForBackgroundImage(url), () => `The background image ${url} did not load`),
    ),
  );
}
