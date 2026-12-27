import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test("follows a link", async () => {
  await renderServer({ url: "/form" });
  await page.getByRole("link", { name: "Hard link" }).click();
  await expect.element(page.getByRole("heading")).toHaveTextContent("Styled");
});
