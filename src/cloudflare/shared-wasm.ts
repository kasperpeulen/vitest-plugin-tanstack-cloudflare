type Shared = typeof globalThis & {
  __tanstack_cloudflare_wasm__?: Map<string, Promise<WebAssembly.Module>>;
};

/**
 * The compiled module at `url`, one for all the frames of a tab: Safari keeps
 * the machine code of every compile, and a phone has room for few. The top
 * window compiles it, as it outlives its frames, and each frame gets a copy of
 * its own, which shares that code: PGlite hung in Safari on a module of another
 * window. `undefined` when that fails.
 */
export async function sharedModule(url: string): Promise<WebAssembly.Module | undefined> {
  const top = topWindow();
  // Also the map is of the top window: one of this frame would keep the frame.
  const modules = (top.__tanstack_cloudflare_wasm__ ??= new top.Map());
  try {
    let compiled = modules.get(url);
    if (!compiled) {
      compiled = top.WebAssembly.compileStreaming(top.fetch(url));
      modules.set(url, compiled);
    }
    return structuredClone(await compiled);
  } catch {
    modules.delete(url);
    return undefined;
  }
}

/** The top window, or this one in a page of another origin, whose properties throw. */
function topWindow(): Shared {
  try {
    const top = globalThis.top as Shared | null;
    if (top?.WebAssembly) return top;
  } catch {}
  return globalThis;
}
