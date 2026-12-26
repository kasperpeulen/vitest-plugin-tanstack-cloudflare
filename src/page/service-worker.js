// The Service Worker of a static build: it has the page answer what its
// elements ask for, like an `<img>`, as the app's Worker runs in the page. It
// only passes on, so it can stop and start at any time. The other half is in
// element-requests.ts.

// A stylesheet too, for `forgetElements()` of answered-elements.ts.
const elements = ["image", "video", "audio", "track", "font", "style"];

addEventListener("install", () => skipWaiting());
// A page says that it answers, and hears which client it is. The first page is
// there before this is, and has to be claimed.
addEventListener("message", (event) => {
  const { source, ports } = event;
  event.waitUntil(clients.claim().then(() => ports[0].postMessage(source.id)));
});

addEventListener("fetch", (event) => {
  const { request, clientId } = event;
  if (!elements.includes(request.destination)) return;
  if (new URL(request.url).origin !== location.origin) return;
  event.respondWith(askPage(request, clientId).then((answer) => answer ?? fetch(request)));
});

/** The answer of the page, or `undefined` for a file, and for a page that does not run the app. */
async function askPage(request, clientId) {
  // Such a page would never answer. One that does holds this lock.
  const { held } = await navigator.locks.query();
  if (!held.some(({ name }) => name === `tanstack-cloudflare:${clientId}`)) return;
  const page = await clients.get(clientId);
  if (!page) return;
  const { port1, port2 } = new MessageChannel();
  const answered = new Promise((resolve) => {
    port1.onmessage = ({ data }) => resolve(data);
  });
  const headers = { ...Object.fromEntries(request.headers), "sec-fetch-dest": request.destination };
  page.postMessage({ url: request.url, headers }, [port2]);
  const answer = await answered;
  if (!answer) return;
  const response = new Response(answer.body, answer);
  // Another page, or the next one here, can have something else at this URL.
  // Without this a browser shows the image it has, also after a `max-age` of the
  // Worker, and WebKit does with `no-store` too.
  response.headers.set("vary", "*");
  return response;
}
