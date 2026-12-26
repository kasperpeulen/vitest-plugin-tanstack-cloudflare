/// <reference path="./virtual.d.ts" />
import {
  enterAmbientScope,
  resetAsyncLocalStorage,
} from "@kasperpeulen/vitest-plugin-rsc/internal/async-local-storage";
import {
  env,
  runRequest,
  setMain,
  untilDone,
  waitUntil,
  type RequestWork,
} from "../cloudflare/workers.ts";
import { registry } from "./registry.ts";

// The Worker of the app in the tab, with one request of the browser at a
// time: a tab does not carry `AsyncLocalStorage` along as workerd does, so
// two requests at once could read each other's. After ssr.ts of e2e-stories.

type Worker = { fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> };

let worker: Promise<Worker> | undefined;

export function setWorker(main: { default: Worker }): Promise<Worker> {
  setMain(main);
  return (worker = Promise.resolve(main.default));
}

/** Loads the app's Worker, once per tab. */
export function loadWorker(): Promise<Worker> {
  return (worker ??= import("virtual:tanstack-cloudflare/main").then(setWorker));
}

// A test's own timers may be fake.
const setTimeout = globalThis.setTimeout;
const now = performance.now.bind(performance);
/** How long a request keeps the next one waiting for its body and its `waitUntil()` work. */
const finishTimeout = 5000;

let queue: Promise<unknown> = Promise.resolve();
// Changes when the test moves on, for the requests that were still waiting.
let generation = 0;

/**
 * Has the Worker answer a request. `nested` for one that the server makes to
 * itself while it handles another, which cannot wait for that one to finish.
 */
export function handleByWorker(request: Request, nested = false): Promise<Response> {
  if (nested) {
    const handled = handle(request);
    // The request that made it is not done before this one is.
    waitUntil(handled.then(({ finished }) => finished));
    return handled.then(({ response }) => response);
  }
  const requested = generation;
  const result = queue.then(() => {
    if (requested !== generation) {
      throw new DOMException("The page was left before the server responded.", "AbortError");
    }
    return handle(request);
  });
  // The next request waits for the body too, which the server writes as it
  // renders, long after the response is there, and for the work after it.
  queue = result.then(
    ({ finished }) => finished,
    () => {},
  );
  return result.then(({ response }) => response);
}

type Handled = { response: Response; finished: Promise<unknown> };

async function handle(request: Request): Promise<Handled> {
  const { fetch } = await loadWorker().then((worker) => ({
    fetch: worker.fetch.bind(worker) as Worker["fetch"],
  }));
  const endScope = enterAmbientScope();
  const work: RequestWork = new Set();
  let response: Response;
  try {
    response = await runRequest(work, (context) => fetch(request, env, context));
  } catch (error) {
    // As workerd: the client hears nothing of it, and the log everything.
    console.error(error);
    response = new registry.Response("Internal Server Error", { status: 500 });
  }
  const { body, written } = drained(response, request.signal);
  const finished = written.then(async () => {
    const { pathname } = new URL(request.url);
    if (!(await untilDone(() => work, now() + finishTimeout))) {
      console.warn(
        `vitest-plugin-tanstack-cloudflare: the waitUntil() work of ${request.method} ${pathname} ` +
          `still ran ${finishTimeout / 1000}s after its response. The next request runs anyway.`,
      );
    }
    endScope();
  });
  if (!body) return { response, finished };
  const { status, statusText, headers } = response;
  return { response: new registry.Response(body, { status, statusText, headers }), finished };
}

// The bodies that the server still writes.
const writing = new Set<ReadableStreamDefaultReader<Uint8Array>>();

/**
 * The body of a response, read to its end also when nobody reads it, like the
 * one of a redirect: the server writes all of it, and the next request waits.
 */
function drained(
  { body }: Response,
  signal: AbortSignal,
): { body: ReadableStream | null; written: Promise<unknown> } {
  if (!body) return { body, written: Promise.resolve() };
  const reader = body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  writing.add(reader);
  let written!: Promise<void>;
  const copy = new ReadableStream<Uint8Array>({
    start(controller) {
      // As `fetch` does, also once the response is there.
      const abort = () => {
        controller.error(signal.reason);
        reader.cancel(signal.reason).catch(() => {});
      };
      signal.addEventListener("abort", abort, { once: true });
      written = (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
          if (!signal.aborted) controller.close();
        } catch (error) {
          controller.error(error);
        } finally {
          signal.removeEventListener("abort", abort);
          writing.delete(reader);
        }
      })();
    },
    cancel: (reason) => reader.cancel(reason),
  });
  // A stream that stays open, like one of events, does not keep the server.
  const timeout = new Promise((resolve) => setTimeout(resolve, finishTimeout));
  return { body: copy, written: Promise.race([written, timeout]) };
}

/** Ends the requests of a test: waits for those the server handles, and drops the others. */
export async function settleRequests(): Promise<void> {
  generation++;
  // Nobody reads on, as when a browser leaves the page.
  for (const reader of writing) reader.cancel().catch(() => {});
  await queue;
  resetAsyncLocalStorage();
}
