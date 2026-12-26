import { vi } from "vitest";

/** In a file of its own, as a suite shares it: Vite does not know it as a test file. */
export function closeOtherSites() {
  const ask = globalThis.fetch;
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const { origin } = new URL(input instanceof Request ? input.url : input, location.href);
    await Promise.resolve();
    return origin === location.origin ? ask(input, init) : new Response(`closed: ${origin}`);
  });
}
