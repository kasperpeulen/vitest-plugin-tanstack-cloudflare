import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

// The fonts take a while to load: see ../vitest.config.ts. A page has them as
// it renders, the first one of the file as well, where fast mode loads the CSS.

test.each(["the first page", "a later page"])("%s renders with its font", async () => {
  await renderServer({ url: "/fonts" });
  await expect.element(page.getByRole("status")).toHaveTextContent("40");
});

test("so does one with a font that no page before it had", async () => {
  await renderServer({ url: "/fonts?weight=700" });
  await expect.element(page.getByRole("status")).toHaveTextContent("40");
});
