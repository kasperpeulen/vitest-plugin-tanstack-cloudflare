import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { renderServer } from "vitest-plugin-tanstack-cloudflare/test";

// Each test looks at what the screenshots of the one before it took: they are
// made after a test, when it cannot look anymore.

const sizes: [width: number, height: number][] = [];
let beforeLaptop: (() => void) | undefined;
const { viewport } = page;
page.viewport = (width, height) => {
  if (width === 1366) {
    beforeLaptop?.();
    beforeLaptop = undefined;
  }
  sizes.push([width, height]);
  return viewport.call(page, width, height);
};
const heights = (width: number) => sizes.filter((size) => size[0] === width).map(([, it]) => it);

const lazy = new Image();

test("a long page with a lazy image that has no size", async () => {
  await renderServer({ url: "/" });
  const space = document.createElement("div");
  space.style.height = "9000px";
  lazy.loading = "lazy";
  lazy.src = "/wordmark.png";
  document.body.append(space, lazy);
});

const responsive = new Image(128, 32);
let choices = 0;

test("a page that gets longer on a laptop, with a responsive image", async () => {
  // The last call on a phone puts the viewport back after the screenshots.
  expect(heights(390)).toEqual([expect.any(Number), 844]);
  expect(lazy.naturalHeight).toBeGreaterThan(0);
  expect(heights(390)[0]).toBeGreaterThan(9000 + lazy.naturalHeight);
  expect(heights(1366)).toEqual([expect.any(Number)]);
  sizes.length = 0;

  await renderServer({ url: "/" });
  const space = document.createElement("div");
  responsive.srcset = "/wordmark.png 390w, /wordmark.png?wide 1366w";
  document.body.append(space, responsive);
  await responsive.decode();
  expect(responsive.currentSrc).toMatch(/wordmark\.png$/);
  const { signal } = controller;
  window.addEventListener(
    "resize",
    () => (space.style.height = window.innerWidth === 1366 ? "2000px" : ""),
    { signal },
  );
  new MutationObserver((changes) => (choices += changes.length)).observe(responsive, {
    attributeFilter: ["srcset"],
  });
});
const controller = new AbortController();

test("chooses the source of that image once", () => {
  controller.abort();
  expect(heights(1366)).toHaveLength(2);
  expect(responsive.currentSrc).toMatch(/\?wide$/);
  expect(responsive.naturalWidth).toBeGreaterThan(0);
  expect(choices).toBe(1);
});

// Chromium takes the large source while it still has that, from the screenshot
// on a laptop of the test before: a test would show what others leave behind.
const onPhone: string[] = [];

test.each([1, 2, 3])("a page with a lazy responsive image, time %i", async () => {
  await renderServer({ url: "/" });
  const space = document.createElement("div");
  space.style.height = "3000px";
  const image = new Image();
  image.loading = "lazy";
  image.sizes = "100vw";
  image.srcset = "/wordmark.png?small 400w, /wordmark.png?large 1400w";
  document.body.append(space, image);
  beforeLaptop = () => onPhone.push(new URL(image.currentSrc).search);
});

test("shows its small source on a phone each time", () => {
  expect(onPhone).toEqual(["?small", "?small", "?small"]);
});
