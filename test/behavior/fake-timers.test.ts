import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { RateLimit } from "../../src/cloudflare/rate-limit.ts";

test("finds an element that a fake timer adds", async () => {
  vi.useFakeTimers();
  setTimeout(() => (document.body.innerHTML = "<p>later</p>"), 20);
  await expect.element(page.getByText("later")).toBeInTheDocument();
  await page.getByText("later").findElement({ timeout: 100 });
  vi.useRealTimers();
  document.body.innerHTML = "";
});

test("starts the period of a rate limit with the first call, not by the clock", async () => {
  const binding = new RateLimit({ limit: 2, period: 60 });
  const limit = async () => (await binding.limit({ key: "a" })).success;
  vi.useFakeTimers({ now: new Date("2026-01-01T00:00:59.900Z") });
  expect([await limit(), await limit()]).toEqual([true, true]);
  vi.advanceTimersByTime(200);
  expect(await limit()).toBe(false);
  vi.advanceTimersByTime(60_000);
  expect(await limit()).toBe(true);
  vi.useRealTimers();
});
