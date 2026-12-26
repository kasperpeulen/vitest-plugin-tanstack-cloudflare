import { expect, test } from "vitest";
import { cleanup, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test("a page does not open without a font that takes too long", async () => {
  await expect(renderServer({ url: "/fonts?font=Stuck" })).rejects.toThrow(
    "The font Stuck 400 did not load within 5000 ms",
  );
  // Nothing to make a screenshot of.
  await cleanup();
});
