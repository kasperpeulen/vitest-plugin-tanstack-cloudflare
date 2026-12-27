import {
  answerEvent,
  type PageAnswer,
  webSocketInfoPath,
  type WebSocketInfo,
  webSocketQuery,
} from "./dev-server-protocol.ts";

// The page's side of its WebSocket to the dev server, which brings the modules
// of the app's browser code. A `fetch()` for those would be a request through
// a Service Worker of the app too, like MSW's.

/** What the page hears of the dev server unasked. */
type News = {
  /** A piece of news, at `event`. */
  heard(event: string, data: unknown): void;
  /** The page may have missed news: its connection closed. */
  missed(): void;
};
type Pending = {
  socket: WebSocket;
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
  timeout: ReturnType<typeof setTimeout> | undefined;
};
type Message = { type?: string; event?: string; data?: unknown };

// Before anything replaces it, like a mock of the network.
const nativeFetch = globalThis.fetch;
// A test's own timers may be fake.
const { setTimeout, clearTimeout } = globalThis;
const now = performance.now.bind(performance);

const silence = 30_000;
// When the server last answered. A page asks for its modules at once, and a
// dev server that compiles them for the first time answers them one by one:
// a request waits for the ones before it, so it times out when the server has
// been silent, not when it is old.
let lastAnswer = 0;

let webSocket: WebSocket | undefined;
let opening: Promise<WebSocket> | undefined;
let lastId = 0;
const pending = new Map<string, Pending>();
const listeners = new Set<News>();

/**
 * Hands `news` what the dev server tells the page unasked, in the order the
 * server sent it, also between the answers to `request()`.
 */
export function listen(news: News): void {
  listeners.add(news);
}

/** Asks the dev server what a plugin answers at `event`: see `answerPage()` of page-server.ts. */
export async function askDevServer<T>(event: string, question: object): Promise<T> {
  // Without a timeout, as a request of HTTP: one question can take a while.
  const result = (await request(event, question, false)) as PageAnswer<T>;
  if ("error" in result) {
    throw new Error(
      `vitest-plugin-tanstack-cloudflare: the dev server failed to answer ${event}: ${result.error}`,
    );
  }
  return result.answer;
}

/**
 * Sends `data` to the dev server at `event`, and resolves with what it answers.
 * Rejects once the server has sent nothing for a while, unless it does not `expire`.
 */
export async function request(event: string, data: object, expires = true): Promise<unknown> {
  const socket = await connected();
  const id = String(++lastId);
  return new Promise((resolve, reject) => {
    const sent = now();
    const own: Pending = {
      socket,
      resolve,
      reject,
      timeout: expires ? setTimeout(expire, silence) : undefined,
    };
    function expire() {
      const silent = now() - Math.max(sent, lastAnswer);
      if (silent < silence) {
        own.timeout = setTimeout(expire, silence - silent);
        return;
      }
      pending.delete(id);
      reject(
        new Error(`vitest-plugin-tanstack-cloudflare: the dev server did not answer ${event}.`),
      );
    }
    pending.set(id, own);
    try {
      socket.send(JSON.stringify({ type: "custom", event, data: { id, ...data } }));
    } catch (error) {
      clearTimeout(own.timeout);
      pending.delete(id);
      reject(error);
    }
  });
}

async function connected(): Promise<WebSocket> {
  if (webSocket?.readyState === WebSocket.OPEN) return webSocket;
  return (opening ??= open().finally(() => (opening = undefined)));
}

async function open(): Promise<WebSocket> {
  const { token, path } = await webSocketInfo();
  const url = new URL(path, window.location.origin);
  url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("token", token);
  url.searchParams.set(webSocketQuery, "1");
  const socket = new WebSocket(url, "vite-hmr");
  socket.addEventListener("message", receive);
  socket.addEventListener("close", () => {
    // Also one that closes after the next has opened: it may have missed news.
    for (const { missed } of listeners) missed();
    if (webSocket === socket) webSocket = undefined;
    const closed = new Error(
      "vitest-plugin-tanstack-cloudflare: the connection to the dev server closed.",
    );
    for (const [id, asked] of pending) {
      if (asked.socket !== socket) continue;
      clearTimeout(asked.timeout);
      pending.delete(id);
      asked.reject(closed);
    }
  });
  await new Promise<void>((resolve, reject) => {
    const fail = () =>
      reject(
        new Error("vitest-plugin-tanstack-cloudflare: no connection to the dev server opened."),
      );
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", fail, { once: true });
    socket.addEventListener("close", fail, { once: true });
  });
  return (webSocket = socket);
}

async function webSocketInfo(): Promise<WebSocketInfo> {
  const response = await nativeFetch(webSocketInfoPath);
  if (response.ok) return response.json() as Promise<WebSocketInfo>;
  throw new Error(
    `vitest-plugin-tanstack-cloudflare: ${webSocketInfoPath} responded with ${response.status}.`,
  );
}

function receive({ data: raw }: MessageEvent): void {
  const { type, event, data } = parse(raw);
  if (type !== "custom" || typeof event !== "string") return;
  if (event !== answerEvent) {
    for (const { heard } of listeners) heard(event, data);
    return;
  }
  const { id, result } = (data ?? {}) as { id?: string; result?: unknown };
  lastAnswer = now();
  const asked = pending.get(id!);
  if (!asked) return;
  clearTimeout(asked.timeout);
  pending.delete(id!);
  asked.resolve(result);
}

function parse(raw: unknown): Message {
  try {
    return (JSON.parse(String(raw)) as Message | null) ?? {};
  } catch {
    return {};
  }
}
