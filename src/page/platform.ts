import * as asyncHooks from "node:async_hooks";
import { asyncFunctionHooks } from "@kasperpeulen/vitest-plugin-rsc/internal/async-local-storage";
import { md5 } from "../cloudflare/md5.ts";
import { WebSocketPair, WebSocketRequestResponsePair } from "../cloudflare/web-sockets.ts";
import { registry } from "./registry.ts";

// What a Worker has that a browser does not. It loads before any module of
// the app's server. After globals.ts of e2e-stories.

// A browser drops `cookie` from the headers of a Request and `set-cookie` from
// those of a Response. A server has to see both, so its code is compiled to
// use these subclasses, which keep the headers they were given.
const { Request: NativeRequest, Response: NativeResponse, Headers } = globalThis;

function headersOf(init: { headers?: HeadersInit } | undefined, input?: unknown): Headers {
  if (init?.headers) return new Headers(init.headers);
  return new Headers(input instanceof NativeRequest ? input.headers : undefined);
}

class ServerRequest extends NativeRequest {
  #headers: Headers;

  constructor(input: RequestInfo | URL, init?: RequestInit) {
    // A browser wants `duplex` for a streamed body. A server does not.
    super(input, init?.body ? ({ duplex: "half", ...init } as RequestInit) : init);
    this.#headers = headersOf(init, input);
    // The content type of a body like FormData, with the boundary of its parts.
    const contentType = super.headers.get("content-type");
    if (contentType && !this.#headers.has("content-type")) {
      this.#headers.set("content-type", contentType);
    }
  }

  override get headers(): Headers {
    return this.#headers;
  }

  override clone(): ServerRequest {
    return new ServerRequest(super.clone(), { headers: this.#headers });
  }

  // Any request is one of these; subclasses keep the regular check.
  static override [Symbol.hasInstance](value: unknown): boolean {
    return Function.prototype[Symbol.hasInstance].call(
      this === ServerRequest ? NativeRequest : this,
      value,
    );
  }
}

type ServerResponseInit = ResponseInit & { webSocket?: unknown };

class ServerResponse extends NativeResponse {
  #headers: Headers;
  #upgraded: boolean;
  /** workerd's: the socket of a response that upgrades the connection. */
  readonly webSocket: unknown;

  constructor(body?: BodyInit | null, init: ServerResponseInit = {}) {
    // A browser makes no response with status 101.
    const upgraded = init.status === 101;
    super(body, upgraded ? undefined : init);
    this.#upgraded = upgraded;
    this.webSocket = init.webSocket ?? null;
    this.#headers = headersOf(init);
    const contentType = super.headers.get("content-type");
    if (contentType && !this.#headers.has("content-type")) {
      this.#headers.set("content-type", contentType);
    }
  }

  override get headers(): Headers {
    return this.#headers;
  }

  override get status(): number {
    return this.#upgraded ? 101 : super.status;
  }

  override clone(): ServerResponse {
    const clone = super.clone();
    return new ServerResponse(clone.body, {
      status: clone.status,
      statusText: clone.statusText,
      headers: this.#headers,
    });
  }

  // The browser's `json()` makes a browser Response, which drops `set-cookie`.
  static override json(data: unknown, init?: ResponseInit): ServerResponse {
    const json = NativeResponse.json(data, init);
    const headers = headersOf(init);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    const { status, statusText } = json;
    return new ServerResponse(json.body, { status, statusText, headers });
  }

  // Headers that can change, as those of a response of workerd's `redirect()`
  // cannot: Start copies it before it sets a cookie on it.
  static override redirect(url: string | URL, status = 302): ServerResponse {
    // Not relative to the page, which a Worker does not have.
    return new ServerResponse(null, { status, headers: { location: new URL(url).href } });
  }

  // Any response is one of these; subclasses keep the regular check.
  static override [Symbol.hasInstance](value: unknown): boolean {
    return Function.prototype[Symbol.hasInstance].call(
      this === ServerResponse ? NativeResponse : this,
      value,
    );
  }
}

registry.Request = ServerRequest;
registry.Response = ServerResponse;
// A module of the server can keep `fetch` as it loads, before browser-context.ts
// is there. Calling it that early is an error in workerd too.
registry.serverFetch ??= async () => {
  throw new Error("Disallowed operation called within global scope: fetch() as a module loads.");
};
registry.fetch = (input, init) => registry.serverFetch(input, init);
registry.asyncFunctionHooks = asyncFunctionHooks;

Object.assign(globalThis, { WebSocketPair, WebSocketRequestResponsePair });

// As in workerd with `nodejs_compat`. Better Auth asks for `node:async_hooks`
// this way: a build leaves its `import()` of it to the browser, which fails.
// With an `env`, as code that finds a `process` reads that without a check.
type Process = { env: object; getBuiltinModule?(id: string): unknown };
const { process = { env: {} } } = globalThis as { process?: Process };
const { getBuiltinModule } = process;
process.getBuiltinModule = (id) =>
  /^(node:)?async_hooks$/.test(id) ? asyncHooks : getBuiltinModule?.(id);
Object.assign(globalThis, { process });

// Web Crypto of a Worker has MD5 too.
const digest = crypto.subtle.digest.bind(crypto.subtle);
crypto.subtle.digest = async (algorithm, data) => {
  const { name } = typeof algorithm === "string" ? { name: algorithm } : algorithm;
  if (name.toUpperCase() !== "MD5") return digest(algorithm, data);
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
  return md5(bytes).buffer;
};
