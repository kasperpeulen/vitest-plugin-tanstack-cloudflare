import { expect, test, vi } from "vitest";
import { handleRequest, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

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

test("answers 500 for a handler that throws, and logs why", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await handleRequest("/api/fail")).status).toBe(500);
  expect(log).toHaveBeenCalled();
  log.mockRestore();
  expect((await handleRequest("/api/nothing")).status).toBe(404);
});
