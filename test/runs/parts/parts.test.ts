import { test } from "vitest";
import { page, renderServer, screenshotOf } from "vitest-plugin-tanstack-cloudflare/test";

/** A part of 300 by 100 pixels, far below the fold and not on a whole pixel. */
function show() {
  const space = document.createElement("div");
  space.style.height = "3000.5px";
  const part = document.createElement("section");
  part.ariaLabel = "Part";
  part.style.cssText = "width: 300px; height: 100px; background: coral";
  document.body.append(space, part);
  return part;
}

test("a part of a long page", async () => {
  await renderServer({ url: "/" });
  show();
  screenshotOf(page.getByRole("region", { name: "Part" }));
});

test("a part that renders again", async () => {
  await renderServer({ url: "/" });
  const first = show();
  screenshotOf(() => document.querySelector("section[aria-label=Part]")!);
  first.remove();
  show().style.height = "50px";
});

test("the whole page after a part", async () => {
  await renderServer({ url: "/" });
  show();
});

test("a dialog half as high as the screen, on a long page", async () => {
  await renderServer({ url: "/" });
  show();
  const dialog = document.createElement("dialog");
  dialog.style.cssText = "box-sizing: border-box; width: 200px; height: 50vh";
  document.body.append(dialog);
  dialog.showModal();
  screenshotOf(page.getByRole("dialog"));
});
