import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { renderServer } from "vitest-plugin-tanstack-cloudflare/test";

// Each test looks at what the screenshots of the one before it took: they are
// made after a test, when it cannot look anymore.

const sizes: [width: number, height: number][] = [];
const { viewport } = page;
page.viewport = (width, height) => {
  sizes.push([width, height]);
  return viewport.call(page, width, height);
};
const heights = (width: number) => sizes.filter((size) => size[0] === width).map(([, it]) => it);

test("a long page with a lazy image that has no size", async () => {
  await renderServer({ url: "/" });
  const space = document.createElement("div");
  space.style.height = "9000px";
  const image = new Image();
  image.loading = "lazy";
  image.src = "/wordmark.png";
  document.body.append(space, image);
});

let choices = 0;

test("a page that gets longer on a laptop, with a responsive image", async () => {
  // The last call on a phone puts the viewport back after the screenshots.
  expect(heights(390)).toEqual([expect.any(Number), 844]);
  expect(heights(390)[0]).toBeGreaterThan(9000);
  expect(heights(1366)).toEqual([expect.any(Number)]);
  sizes.length = 0;

  await renderServer({ url: "/" });
  const space = document.createElement("div");
  const image = new Image(128, 32);
  image.srcset = "/wordmark.png 1x";
  document.body.append(space, image);
  await image.decode();
  const { signal } = controller;
  window.addEventListener(
    "resize",
    () => (space.style.height = window.innerWidth === 1366 ? "2000px" : ""),
    { signal },
  );
  new MutationObserver((changes) => (choices += changes.length)).observe(image, {
    attributeFilter: ["srcset"],
  });
});
const controller = new AbortController();

test("chooses the source of that image once", () => {
  controller.abort();
  expect(heights(1366)).toHaveLength(2);
  expect(choices).toBe(1);
});
