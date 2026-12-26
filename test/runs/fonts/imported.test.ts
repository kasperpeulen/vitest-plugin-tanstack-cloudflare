import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test("a page renders with a font of the CSS that its module imports", async () => {
  await renderServer({ url: "/fonts?font=Imported" });
  await expect.element(page.getByRole("status")).toHaveTextContent("40");
});
