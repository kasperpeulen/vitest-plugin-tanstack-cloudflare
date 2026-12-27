import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test("hears the Web Worker", async () => {
  await renderServer({ url: "/worker" });
  await expect.element(page.getByText("HELLO! function")).toBeInTheDocument();
});
