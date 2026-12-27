import { expect, onTestFinished, test, vi } from "vitest";
import {
  cleanup,
  handleRequest,
  newBrowserContext,
  renderServer,
} from "vitest-plugin-tanstack-cloudflare/test";
// @ts-expect-error: its types are of a Worker, and those here of a browser.
import { env } from "cloudflare:workers";

import { closeOtherSites } from "./spy-on-fetch.ts";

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

test("asks for a WebSocket with the headers of a browser", async () => {
  await renderServer({ url: "/", headers: { cookie: "a=1", "x-test": "yes" } });
  const socket = new WebSocket("/api/socket");
  const { data } = await new Promise<MessageEvent<string>>((resolve, reject) => {
    socket.onmessage = resolve;
    socket.onerror = reject;
  });
  expect(JSON.parse(data)).toMatchObject({
    host: location.host,
    origin: location.origin,
    cookie: "a=1",
    "x-test": "yes",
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

test("asks the database with the AsyncLocalStorage of whoever gave the query away", async () => {
  expect(await json("/api/store-lazy")).toEqual([
    "part,request",
    "part,part,request",
    "part,request",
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
  expect(await cookie("/api/headers")).toBe("here=1; short=1; locked=1");
  document.cookie = "locked=2; Path=/";
  expect(document.cookie).toBe("short=1");
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11_000 });
  expect(document.cookie).toBe("");
  document.cookie = "locked=2; Path=/";
  expect(document.cookie).toBe("locked=2");
  vi.useRealTimers();
});

test("shows a script nothing of a redirect that it does not follow", async () => {
  await renderServer({ url: "/" });
  const response = await fetch("/api/leave", { redirect: "manual" });
  for (const { type, status, headers } of [response, response.clone()]) {
    expect([type, status, [...headers]]).toEqual(["opaqueredirect", 0, []]);
  }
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

test("has a spy on fetch call the original, also for another visitor", async () => {
  const spy = closeOtherSites();
  onTestFinished(() => spy.mockRestore());
  for (const visitor of ["the first", "the second"]) {
    if (visitor === "the second") await newBrowserContext();
    await renderServer({ url: "/" });
    expect(await (await fetch("/api/headers")).json()).toMatchObject({ host: location.host });
    expect(await (await fetch("https://example.com/")).text()).toBe("closed: https://example.com");
  }
  expect(spy).toHaveBeenCalledTimes(4);
  // The Worker asks itself for the rest of it.
  expect(await (await fetch("/api/outer")).text()).toBe("soon");
});

test("gives a test the browser's own fetch, after one that left a spy", async () => {
  expect(vi.isMockFunction(fetch)).toBe(false);
  closeOtherSites();
  await cleanup();
  await newBrowserContext();
  expect(vi.isMockFunction(fetch)).toBe(false);
  vi.restoreAllMocks();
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
  expect(import.meta.env.SSR).toBe(false);
  expect(new Request("/", { headers: { cookie: "a=1" } }).headers.has("cookie")).toBe(false);
});

test("follows a redirect to a file of public/", async () => {
  await renderServer({ url: "/" });
  const response = await fetch("/api/to-public");
  expect(await response.text()).toContain("<svg");
});

test("asks the Worker for a path that is a directory in public/", async () => {
  expect(await (await handleRequest("/api/directory")).text()).toBe("the page");
});

test("stops a body that is aborted", async () => {
  await renderServer({ url: "/" });
  const abort = new AbortController();
  const response = await fetch("/api/slow-body", { signal: abort.signal });
  abort.abort();
  await expect(response.text()).rejects.toThrow();
});

const { ORDER, MEDIA, CONFIG } = env as {
  ORDER: { create(of: object): Promise<{ terminate(): Promise<void> }> };
  MEDIA: { list(): Promise<{ objects: { key: string }[] }> };
  CONFIG: { list: number[] };
};
test.for([1, 2])("starts without what another test left running, visit %i", async (visit) => {
  expect((await MEDIA.list()).objects).toEqual([]);
  expect((env as { CONFIG: typeof CONFIG }).CONFIG.list).toEqual([1]);
  (env as { CONFIG: typeof CONFIG }).CONFIG.list.push(visit);
  const instance = await ORDER.create({ id: "slow", params: { slow: true } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await instance.terminate();
});
