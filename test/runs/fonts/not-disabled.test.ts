import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test("a page has the font of a stylesheet with `disabled: false`", async () => {
  await renderServer({ url: "/fonts?disabled=false" });
  await expect.element(page.getByRole("status")).toHaveTextContent("40");
});
