type Shared = { __tanstack_cloudflare_wasm__?: Map<string, Promise<WebAssembly.Module>> };

/**
 * The compiled module at `url`, one for all the frames of a tab: Safari keeps
 * the machine code of every compile, and a phone has room for few. The top
 * window compiles it, as it outlives its frames. Each frame gets a copy through
 * a `MessageChannel`: it shares that code, and belongs to the frame. `undefined`
 * when that fails.
 */
export async function sharedModule(url: string): Promise<WebAssembly.Module | undefined> {
  const top = topWindow();
  const modules = (top.__tanstack_cloudflare_wasm__ ??= new Map());
  let compiled = modules.get(url);
  if (!compiled) {
    compiled = top.WebAssembly.compileStreaming(top.fetch(url));
    modules.set(url, compiled);
  }
  const { port1, port2 } = new MessageChannel();
  try {
    const copy = new Promise<WebAssembly.Module>((resolve, reject) => {
      port2.onmessage = ({ data }) => resolve(data);
      port2.onmessageerror = reject;
    });
    port1.postMessage(await compiled);
    return await copy;
  } catch {
    modules.delete(url);
    return undefined;
  } finally {
    port1.close();
  }
}

/** The top window, or this one in a page of another origin, whose properties throw. */
function topWindow(): typeof globalThis & Shared {
  try {
    const top = globalThis.top as (typeof globalThis & Shared) | null;
    if (top?.WebAssembly) return top;
  } catch {}
  return globalThis;
}
