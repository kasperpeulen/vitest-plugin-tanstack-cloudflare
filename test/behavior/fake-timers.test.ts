import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";

test("finds an element that a fake timer adds", async () => {
  vi.useFakeTimers();
  setTimeout(() => (document.body.innerHTML = "<p>later</p>"), 20);
  await expect.element(page.getByText("later")).toBeInTheDocument();
  await page.getByText("later").findElement({ timeout: 100 });
  vi.useRealTimers();
  document.body.innerHTML = "";
});
