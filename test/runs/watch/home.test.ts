import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test("shows the title", async () => {
  await renderServer({ url: "/" });
  await expect.element(page.getByRole("heading")).toHaveTextContent("Home");
});
