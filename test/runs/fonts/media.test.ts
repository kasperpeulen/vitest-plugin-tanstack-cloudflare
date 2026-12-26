import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test("a page has the font of a stylesheet with a `media` that matches", async () => {
  await renderServer({ url: "/fonts?media=screen" });
  await expect.element(page.getByRole("status")).toHaveTextContent("40");
});
