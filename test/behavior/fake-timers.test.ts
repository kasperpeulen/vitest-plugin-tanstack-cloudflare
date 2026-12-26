import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { renderServer } from "vitest-plugin-tanstack-cloudflare/test";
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

test("sets the time of a page, whose loader returns dates", async () => {
  const before = new Date();
  vi.setSystemTime("2026-01-02T03:04:05.000Z");
  expect(Date.name).toBe("Date");
  expect(new Date().toISOString()).toBe("2026-01-02T03:04:05.000Z");
  expect(Date.now()).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
  expect(Date()).toContain("2026");
  class SubDate extends Date {}
  const sub = new SubDate();
  expect(sub).toBeInstanceOf(SubDate);
  expect(sub).toBeInstanceOf(Date);
  for (const date of [before, new Date(), new Date(0), structuredClone(before)]) {
    expect(date).toBeInstanceOf(Date);
  }
  await renderServer({ url: "/styled", ssr: true });
  expect(document.querySelector("time")!.textContent).toBe("2026-01-02T03:04:05.000Z");
  vi.useRealTimers();
  expect(Math.abs(Date.now() - before.getTime())).toBeLessThan(60_000);
});
