import { expect, test, vi } from "vitest";
import {
  cleanup,
  handleRequest,
  newBrowserContext,
  renderServer,
} from "vitest-plugin-tanstack-cloudflare/test";
// @ts-expect-error: its types are of a Worker, and those here of a browser.
import { env } from "cloudflare:workers";

const json = async (url: string) => (await handleRequest(url)).json() as Promise<unknown>;

test("sends what a browser sends", async () => {
  await renderServer({ url: "/", headers: { "accept-language": "nl" } });
  const headers = (await (await fetch("/api/headers")).json()) as Record<string, string>;
  expect(headers).toMatchObject({
    host: location.host,
    "accept-language": "nl",
    referer: `${location.origin}/`,
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
  });
});

test("answers with redirects, and all of their cookies", async () => {
  const response = await handleRequest("/api/leave", { redirect: "manual" });
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe("/form?left");
  expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/; HttpOnly"]);
});

test("keeps the AsyncLocalStorage of requests at once apart, also after a request to itself", async () => {
  const urls = ["/api/store?1", "/api/store?2", "/api/store?3"];
  expect(await Promise.all(urls.map(json))).toEqual([
    ["?1", "ok"],
    ["?2", "ok"],
    ["?3", "ok"],
  ]);
});

test("waits with the next request for what waitUntil() still does", async () => {
  await json("/api/photos");
  expect(await (await handleRequest("/api/later")).text()).toBe("soon");
  expect(await json("/api/photos")).toEqual(["later"]);
});

test("waits for what a request of the Worker to itself still does", async () => {
  await json("/api/photos");
  expect(await (await handleRequest("/api/outer")).text()).toBe("soon");
  expect(await json("/api/photos")).toEqual(["later"]);
});

test("sends a cookie to its path, until it ends", async () => {
  await renderServer({ url: "/" });
  const cookie = async (url: string) =>
    ((await (await fetch(url)).json()) as { cookie?: string }).cookie;
  await fetch("/api/private");
  expect(await cookie("/api/headers")).toBe("here=1; short=1");
  expect(document.cookie).toBe("short=1");
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11_000 });
  expect(document.cookie).toBe("");
  vi.useRealTimers();
});

test("shows a script nothing of a redirect that it does not follow", async () => {
  await renderServer({ url: "/" });
  const { type, status, headers } = await fetch("/api/leave", { redirect: "manual" });
  expect([type, status, [...headers]]).toEqual(["opaqueredirect", 0, []]);
});

test("lets go of a response that never ends, with the page", async () => {
  await handleRequest("/api/endless");
  const start = performance.now();
  await cleanup();
  expect(performance.now() - start).toBeLessThan(1000);
});

test("keeps the bindings for another visitor, who has no cookies", async () => {
  await env.MEDIA.put("from", "the first");
  document.cookie = "a=1";
  await newBrowserContext();
  expect(document.cookie).toBe("");
  expect(await (await env.MEDIA.get("from"))?.text()).toBe("the first");
});

test("answers 500 for a handler that throws, and logs why", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await handleRequest("/api/fail")).status).toBe(500);
  expect(log).toHaveBeenCalled();
  log.mockRestore();
  expect((await handleRequest("/api/nothing")).status).toBe(404);
});

test("is a test of the browser, not the Worker's code", () => {
  expect(typeof window).toBe("object");
  expect(new Request("/", { headers: { cookie: "a=1" } }).headers.has("cookie")).toBe(false);
});
