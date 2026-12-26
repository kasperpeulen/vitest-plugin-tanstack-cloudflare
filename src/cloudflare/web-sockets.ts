import { registry } from "../page/registry.ts";

// workerd's WebSocketPair: two sockets that are connected to each other. A
// Response with status 101 gives one of them to who made the request.

const page = globalThis;

const bufferOf = (data: ArrayBuffer | ArrayBufferView) =>
  data instanceof ArrayBuffer
    ? data
    : (new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer as ArrayBuffer);

export class WorkerWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState: number = WorkerWebSocket.OPEN;
  #peer: WorkerWebSocket | undefined;
  #accepted = false;
  #waiting: (() => void)[] = [];
  #attachment: unknown = null;
  /** The Durable Object that accepted the socket with `ctx.acceptWebSocket()`. */
  handler: SocketHandler | undefined;

  static connect(a: WorkerWebSocket, b: WorkerWebSocket): void {
    a.#peer = b;
    b.#peer = a;
  }

  /** Events arrive from now on, also those of before. */
  accept(): void {
    this.#accepted = true;
    for (const deliver of this.#waiting.splice(0)) queueMicrotask(deliver);
  }

  send(message: string | ArrayBuffer | ArrayBufferView): void {
    if (this.readyState !== WorkerWebSocket.OPEN) {
      throw new TypeError("Can't call WebSocket send() after close().");
    }
    // A copy, as the sender can go on writing to its own.
    const data = typeof message === "string" ? message : structuredClone(bufferOf(message));
    this.#peer!.#receive(() => this.#peer!.#message(data));
  }

  close(code = 1005, reason = ""): void {
    if (this.readyState >= WorkerWebSocket.CLOSING) return;
    this.readyState = WorkerWebSocket.CLOSED;
    this.#peer!.#receive(() => this.#peer!.#closed(code, reason));
  }

  serializeAttachment(value: unknown): void {
    this.#attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.#attachment);
  }

  #receive(deliver: () => void): void {
    if (this.#accepted) queueMicrotask(deliver);
    else this.#waiting.push(deliver);
  }

  #message(data: string | ArrayBuffer): void {
    if (this.handler) this.handler.message(this, data);
    else this.dispatchEvent(new MessageEvent("message", { data }));
  }

  #closed(code: number, reason: string): void {
    this.readyState = WorkerWebSocket.CLOSED;
    if (this.handler) this.handler.close(this, code, reason);
    else this.dispatchEvent(new CloseEvent("close", { code, reason, wasClean: true }));
  }
}

export interface SocketHandler {
  message(socket: WorkerWebSocket, data: string | ArrayBuffer): void;
  close(socket: WorkerWebSocket, code: number, reason: string): void;
}

export class WebSocketPair {
  readonly 0 = new WorkerWebSocket();
  readonly 1 = new WorkerWebSocket();
  constructor() {
    WorkerWebSocket.connect(this[0], this[1]);
  }
}

export class WebSocketRequestResponsePair {
  readonly request: string;
  readonly response: string;
  constructor(request: string, response: string) {
    this.request = request;
    this.response = response;
  }
}

const native = page.WebSocket;

/** The `WebSocket` of the app in the browser: one to its own server gets there in the page. */
export function connectWebSockets(
  isApp: (url: URL) => boolean,
  send: (request: Request) => Promise<Response>,
  browserHeaders: (url: URL) => Headers,
): typeof WebSocket {
  async function connect(url: URL, protocols: string[]): Promise<WorkerWebSocket> {
    const address = new URL(url);
    address.protocol = location.protocol;
    const headers = browserHeaders(url);
    headers.set("upgrade", "websocket");
    if (protocols.length) headers.set("sec-websocket-protocol", protocols.join(", "));
    const response = await send(new registry.Request(address, { headers }));
    const { webSocket } = response as Response & { webSocket: WorkerWebSocket | null };
    if (!webSocket) throw new Error(`No WebSocket at ${url.href}: ${response.status}`);
    return webSocket;
  }
  class AppWebSocket extends EventTarget {
    readonly url: string;
    readonly CONNECTING = native.CONNECTING;
    readonly OPEN = native.OPEN;
    readonly CLOSING = native.CLOSING;
    readonly CLOSED = native.CLOSED;
    readyState: number = native.CONNECTING;
    readonly protocol = "";
    readonly extensions = "";
    readonly bufferedAmount = 0;
    binaryType: BinaryType = "blob";
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onclose: ((event: CloseEvent) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    #socket: WorkerWebSocket | undefined;

    constructor(url: URL, protocols: string[]) {
      super();
      this.url = url.href;
      connect(url, protocols).then(
        (socket) => {
          if (this.readyState !== native.CONNECTING) return socket.close(1006);
          this.#socket = socket;
          this.readyState = native.OPEN;
          socket.addEventListener("message", (event) => {
            const { data } = event as MessageEvent;
            const received =
              typeof data !== "string" && this.binaryType === "blob" ? new Blob([data]) : data;
            this.#fire(new MessageEvent("message", { data: received }));
          });
          socket.addEventListener("close", (event) => {
            const { code, reason } = event as CloseEvent;
            this.#close(code, reason);
          });
          this.#fire(new Event("open"));
          socket.accept();
        },
        () => {
          this.#fire(new Event("error"));
          this.#close(1006, "");
        },
      );
    }

    send(data: string | ArrayBuffer | ArrayBufferView): void {
      if (this.readyState === native.CONNECTING) {
        throw new DOMException("Still in CONNECTING state.", "InvalidStateError");
      }
      if (this.readyState === native.OPEN) this.#socket!.send(data);
    }

    close(code = 1005, reason = ""): void {
      if (this.readyState >= native.CLOSING) return;
      this.#socket?.close(code, reason);
      this.readyState = native.CLOSING;
      setTimeout(() => this.#close(code, reason));
    }

    #close(code: number, reason: string): void {
      if (this.readyState === native.CLOSED) return;
      this.readyState = native.CLOSED;
      this.#fire(new CloseEvent("close", { code, reason, wasClean: code !== 1006 }));
    }

    #fire(event: Event): void {
      this.dispatchEvent(event);
      const handler = this[`on${event.type}` as "onopen"];
      handler?.call(this, event);
    }
  }

  return new Proxy(native, {
    construct(target, [url, protocols = []]: [string | URL, (string | string[])?]) {
      const parsed = new URL(url, location.href);
      return isApp(parsed) && !String(protocols).startsWith("vite-")
        ? new AppWebSocket(parsed, [protocols].flat())
        : new target(url, protocols);
    },
  });
}
