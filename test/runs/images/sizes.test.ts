import { test } from "vitest";
import { renderServer } from "vitest-plugin-tanstack-cloudflare/test";

async function show(width: number, height: number) {
  const image = new Image(width, height);
  image.src = "/wordmark.png";
  document.body.append(image);
  await image.decode();
  // Until Chromium has drawn it.
  await new Promise((resolve) => setTimeout(resolve, 100));
  return image;
}

test("a small image", async () => {
  await renderServer({ url: "/" });
  await show(112, 28);
});

test("a wide image, and then a small one", async () => {
  await renderServer({ url: "/" });
  (await show(128, 32)).remove();
  await show(112, 28);
});

test("a wide image", async () => {
  await renderServer({ url: "/" });
  await show(128, 32);
});

test("a small image, after another test", async () => {
  await renderServer({ url: "/" });
  await show(112, 28);
});
