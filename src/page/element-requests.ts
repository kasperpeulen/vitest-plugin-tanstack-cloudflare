import { isAppUrl, nativeFetch, sendRequest } from "./app-requests.ts";
import { currentContext } from "./browser-context.ts";
import { answerPath, streamPath, tabCookie } from "./element-protocol.ts";
import { registry } from "./registry.ts";

// The app's Worker answers the requests that no `fetch` makes, like those of an
// `<img>`, which the dev server passes on: see src/plugin/element-requests.ts.

type ElementRequest = { id: string; url: string; headers: Record<string, string> };

const answered = new Set<string>();

/**
 * Has the next page ask again for what the Worker answered. Chromium shows an
 * image again that this document has had, also one with `no-store`, until the
 * document asks for its URL as something else than an image.
 */
export function forgetElements(): void {
  for (const url of answered) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    document.head.append(link);
    link.remove();
  }
  answered.clear();
}

/** Once per tab. */
export function answerElements(): void {
  const tab = crypto.randomUUID();
  document.cookie = `${tabCookie}=${tab}; path=/`;
  const stream = new EventSource(`${streamPath}?tab=${tab}`);
  stream.onmessage = async ({ data }: MessageEvent<string>) => {
    const { id, url, headers } = JSON.parse(data) as ElementRequest;
    answered.add(url);
    const response = await answer(new URL(url, window.location.origin), headers);
    const query = new URLSearchParams({ tab, id, status: String(response.status) });
    const sent = Object.fromEntries(response.headers);
    // The cookies are in the store of the page by now, not for the browser's
    // own. The body comes as it is: its length is of what goes over this connection.
    for (const name of ["set-cookie", "content-encoding", "content-length", "transfer-encoding"]) {
      delete sent[name];
    }
    await nativeFetch(`${answerPath}?${query}`, {
      method: "POST",
      headers: { "x-headers": JSON.stringify(sent) },
      body: await response.arrayBuffer(),
    });
  };
}

async function answer(url: URL, headers: Record<string, string>): Promise<Response> {
  const context = currentContext();
  if (!context || !isAppUrl(url)) return new Response(null, { status: 404 });
  try {
    return await sendRequest(new registry.Request(url, { headers }), { from: context.store });
  } catch (error) {
    // The page that asked was left.
    return new Response(String(error), { status: 500 });
  }
}
