import { expect, onTestFinished, test, vi } from "vitest";
import { cleanup, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test("goes from page to page without the URL of the test in between", async () => {
  const runner = location.href;
  const replaceState = vi.spyOn(history, "replaceState");
  onTestFinished(() => replaceState.mockRestore());
  const urls = () => replaceState.mock.calls.map(([, , url]) => url);
  await renderServer({ url: "/" });
  await renderServer({ url: "/form" });
  expect(urls()).not.toContain(runner);
  await cleanup();
  expect(location.href).toBe(runner);
  expect(urls().filter((url) => url === runner)).toHaveLength(1);
});

test("says which browsers have the Navigation API", async () => {
  await cleanup();
  const navigation = vi.spyOn(window, "navigation", "get");
  navigation.mockReturnValue(undefined as never);
  onTestFinished(() => navigation.mockRestore());
  await expect(renderServer({ url: "/" })).rejects.toThrow("Safari has it from 26.2");
});

test("compiles SQLite once for the frames of a tab", async () => {
  type Shared = { __tanstack_cloudflare_wasm__: Map<string, Promise<WebAssembly.Module>> };
  const shared = (top as unknown as Shared).__tanstack_cloudflare_wasm__;
  expect(top).not.toBe(window);
  expect([...shared.keys()]).toEqual([expect.stringContaining("sqlite3.wasm")]);
  // Of the top window, where this frame has a copy.
  expect(await [...shared.values()][0]).not.toBeInstanceOf(WebAssembly.Module);
});
