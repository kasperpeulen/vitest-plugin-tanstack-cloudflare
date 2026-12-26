import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test.each(["disabled=true", "media=print"])(
  "a stylesheet with %s does not apply",
  async (search) => {
    await renderServer({ url: `/fonts?${search}` });
    // As wide as the monospace of the system.
    await expect
      .poll(() => Number(page.getByRole("status").element().textContent))
      .toBeLessThan(20);
  },
);
