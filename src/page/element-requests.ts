/// <reference path="./virtual.d.ts" />
import { build } from "virtual:tanstack-cloudflare/files";
import pageHost from "virtual:vitest-plugin-rsc/page-host";
import { askDevServer } from "@kasperpeulen/vitest-plugin-rsc/internal/utils";
import { isAppUrl, sendRequest } from "./app-requests.ts";
import { elementAnswered } from "./answered-elements.ts";
import { currentContext, tab } from "./browser-context.ts";
import {
  answerEvent,
  type ElementAnswer,
  type ElementRequest,
  joinEvent,
  requestEvent,
} from "./element-protocol.ts";
import { registry } from "./registry.ts";

// The app's Worker answers the requests that no `fetch` makes, like those of an
// `<img>`, which the dev server passes on: see src/plugin/element-requests.ts. In a
// static build a Service Worker does: see service-worker.js.

// A test's own timers may be fake.
const { setTimeout } = globalThis;
const rejoinDelay = 1000;

/** Once per tab. Resolves when the first page can ask. */
export async function answerElements(): Promise<void> {
  if (build) await answerServiceWorker(build.serviceWorker);
  else await answerDevServer();
}

function answerDevServer(): Promise<void> {
  return new Promise((joined) => {
    // It fails when the connection closes, also as it opens. Then `missed()` has it try again.
    const join = () => askDevServer<void>(joinEvent, { tab }).then(joined, () => {});
    pageHost.listen?.({
      heard(event, data) {
        if (event === requestEvent) void answerElement(data as ElementRequest);
      },
      // The dev server forgot this tab.
      missed: () => void setTimeout(join, rejoinDelay),
    });
    void join();
  });
}

async function answerElement({ id, context, url, headers }: ElementRequest): Promise<void> {
  elementAnswered(url);
  const response = await answer(new URL(url, window.location.origin), headers, context);
  await askDevServer(answerEvent, {
    tab,
    of: id,
    status: response.status,
    headers: headersOf(response),
    body: new Uint8Array(await response.arrayBuffer()).toBase64(),
  } satisfies ElementAnswer);
}

function headersOf({ headers }: Response): Record<string, string> {
  const sent = Object.fromEntries(headers);
  // The cookies are in the store of the page by now, not for the browser's
  // own. The body comes as it is: its length is of what goes over this connection.
  for (const name of ["set-cookie", "content-encoding", "content-length", "transfer-encoding"]) {
    delete sent[name];
  }
  return sent;
}

/** How long the first page waits for the Service Worker: a browser can keep it from a page, after a hard reload. */
const controlTimeout = 5000;

async function answerServiceWorker(url: string): Promise<void> {
  const { serviceWorker } = navigator;
  const without = (why: unknown) =>
    console.warn(
      `vitest-plugin-tanstack-cloudflare: images and other elements do not reach the app's Worker. ${String(why)}`,
    );
  // Only at `https:` and `localhost`, and not in every private window.
  if (!serviceWorker) return without("This page has no Service Workers.");
  serviceWorker.addEventListener("message", async ({ data, ports }) => {
    const [port] = ports;
    // Of a Service Worker of the host.
    if (!port || typeof data?.url !== "string") return;
    const { url, headers } = data as { url: string; headers: Record<string, string> };
    // A file, which the Service Worker gets itself.
    if (!isAppUrl(new URL(url))) return port.postMessage(undefined);
    // Of `forgetElements()`. The Worker's own stylesheets are not here with a dev server either.
    if (headers["sec-fetch-dest"] === "style") return port.postMessage({ status: 204 });
    elementAnswered(url);
    const response = await answer(new URL(url), headers);
    const { status, statusText } = response;
    // The page can be left while the Worker writes.
    const body = await response.arrayBuffer().catch(() => undefined);
    if (!body) return port.postMessage({ status: 500, body });
    // A 204 or a 304 cannot have one, also not an empty one.
    const sent = response.body && body;
    port.postMessage({ status, statusText, headers: headersOf(response), body: sent }, [body]);
  });
  serviceWorker.startMessages();
  const late = new Promise((resolve) => setTimeout(resolve, controlTimeout, "late"));
  try {
    if ((await Promise.race([controlled(url), late])) === "late") {
      without("The Service Worker does not get this page. Load it again.");
    }
  } catch (error) {
    without(error);
  }
}

/** Resolves once the Service Worker at `url` gets the requests of this page, and knows that it answers. */
async function controlled(url: string): Promise<void> {
  const { serviceWorker } = navigator;
  await serviceWorker.register(url);
  const control = new Promise<unknown>((resolve) => {
    if (serviceWorker.controller) return resolve(undefined);
    serviceWorker.addEventListener("controllerchange", resolve, { once: true });
  });
  await holdLock(await clientId());
  await control;
}

/** What the Service Worker knows this page by. */
async function clientId(): Promise<string> {
  const { active } = await navigator.serviceWorker.ready;
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve) => {
    port1.onmessage = ({ data }) => {
      port1.close();
      resolve(data as string);
    };
    active!.postMessage(undefined, [port2]);
  });
}

/** By this the Service Worker knows that the page answers, for as long as it is there. */
function holdLock(id: string): Promise<void> {
  return new Promise((held) => {
    void navigator.locks.request(`tanstack-cloudflare:${id}`, () => {
      held();
      return new Promise(() => {});
    });
  });
}

async function answer(url: URL, headers: Record<string, string>, id?: string): Promise<Response> {
  const context = currentContext();
  // Of a test before this one, whose elements asked late.
  if (!context || (id && context.id !== id)) return new Response(null, { status: 404 });
  if (!isAppUrl(url)) return new Response(null, { status: 404 });
  try {
    return await sendRequest(new registry.Request(url, { headers }), { from: context.store });
  } catch (error) {
    // The page that asked was left.
    return new Response(String(error), { status: 500 });
  }
}
