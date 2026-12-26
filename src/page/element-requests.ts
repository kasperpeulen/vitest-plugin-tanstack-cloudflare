import { isAppUrl, nativeFetch, sendRequest } from "./app-requests.ts";
import { elementAnswered } from "./answered-elements.ts";
import { currentContext, tab } from "./browser-context.ts";
import { answerPath, streamPath } from "./element-protocol.ts";
import { registry } from "./registry.ts";

// The app's Worker answers the requests that no `fetch` makes, like those of an
// `<img>`, which the dev server passes on: see src/plugin/element-requests.ts.

type ElementRequest = { id: string; context: string; url: string; headers: Record<string, string> };

/** Once per tab. */
export function answerElements(): void {
  const stream = new EventSource(`${streamPath}?tab=${tab}`);
  stream.onmessage = async ({ data }: MessageEvent<string>) => {
    const { id, context, url, headers } = JSON.parse(data) as ElementRequest;
    elementAnswered(url);
    const response = await answer(new URL(url, window.location.origin), headers, context);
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

async function answer(url: URL, headers: Record<string, string>, id: string): Promise<Response> {
  const context = currentContext();
  // Of a test before this one, whose elements asked late.
  if (context?.id !== id) return new Response(null, { status: 404 });
  if (!isAppUrl(url)) return new Response(null, { status: 404 });
  try {
    return await sendRequest(new registry.Request(url, { headers }), { from: context.store });
  } catch (error) {
    // The page that asked was left.
    return new Response(String(error), { status: 500 });
  }
}
