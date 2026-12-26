import { answerPage } from "@kasperpeulen/vitest-plugin-rsc/internal/page-bridge";
import { statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Plugin } from "vite";
import {
  answerEvent,
  type ElementAnswer,
  isOfDevServer,
  streamPath,
  tabCookie,
  waitPath,
} from "../page/element-protocol.ts";

// The requests that no `fetch` makes: an `<img>`, a `<video>`, a background of
// the CSS. They reach the dev server, where the app's Worker is in the tab. So
// the dev server asks the tab, over a stream that it opened: see
// src/page/element-requests.ts.

const elements = new Set(["image", "video", "audio", "track", "font", "object", "embed"]);

type Waiting = {
  tab: string;
  /** The connection that waits, unless the browser is about to ask again. */
  response?: ServerResponse;
  /** What the tab answered. */
  answer?: (response: ServerResponse) => void;
};

// A browser has six connections, and the elements of a page can take them all.
// The Worker answers them one by one, and can need one itself, for a module it
// has not loaded yet. So after this many milliseconds an element gives its
// connection back, and gets in line again. A browser does that 20 times.
const turn = 500;

export function elementRequests(sources: string): Plugin {
  const tabs = new Map<string, ServerResponse>();
  const waiting = new Map<string, Waiting>();
  let last = 0;

  /** Answers `id` on this connection, when the tab has, or lets the browser ask again. */
  function wait(id: string, response: ServerResponse) {
    const asked = waiting.get(id);
    if (!asked) return void response.writeHead(504).end();
    if (asked.answer) {
      waiting.delete(id);
      return asked.answer(response);
    }
    asked.response = response;
    const timer = setTimeout(() => {
      asked.response = undefined;
      const location = `${waitPath}?id=${id}`;
      response.writeHead(307, { location, "cache-control": "no-store" }).end();
    }, turn);
    response.on("close", () => {
      clearTimeout(timer);
      if (asked.response === response) waiting.delete(id);
    });
  }

  return {
    name: "tanstack-cloudflare:element-requests",
    enforce: "pre",
    configureServer(server) {
      const { publicDir } = server.config;
      const isPublic = (pathname: string) =>
        publicDir !== "" &&
        statSync(path.join(publicDir, decodeURI(pathname)), { throwIfNoEntry: false })?.isFile();
      answerPage(server, answerEvent, ({ tab, of, status, headers, body }: ElementAnswer) => {
        const asked = waiting.get(of);
        if (asked?.tab !== tab) return;
        // Another test can have something else at the same URL: see `forgetElements()` too.
        asked.answer = (response) =>
          void response
            .writeHead(status, { ...headers, "cache-control": "no-store" })
            .end(Buffer.from(body, "base64"));
        if (!asked.response) return;
        waiting.delete(of);
        asked.answer(asked.response);
      });
      server.middlewares.use((request: IncomingMessage, response: ServerResponse, next) => {
        const url = new URL(request.url ?? "/", "http://dev.server");
        if (url.pathname === streamPath) {
          const tab = url.searchParams.get("tab")!;
          response.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
          tabs.set(tab, response);
          response.on("close", () => {
            if (tabs.get(tab) === response) tabs.delete(tab);
            for (const [id, asked] of waiting) {
              if (asked.tab !== tab) continue;
              waiting.delete(id);
              asked.response?.writeHead(504).end();
            }
          });
          return;
        }
        if (url.pathname === waitPath) return wait(url.searchParams.get("id")!, response);
        const { cookie = "", "sec-fetch-dest": destination, range } = request.headers;
        const [tab = "", context] =
          new RegExp(`${tabCookie}=([^;]+)`).exec(cookie)?.[1]!.split(".") ?? [];
        const stream = tabs.get(tab);
        if (!stream || !elements.has(String(destination))) return next();
        if (isOfDevServer(url.pathname, sources) || isPublic(url.pathname)) return next();
        const id = String(++last);
        waiting.set(id, { tab });
        wait(id, response);
        const accept = request.headers.accept ?? "*/*";
        const headers = { accept, ...(range && { range }), "sec-fetch-dest": destination };
        stream.write(
          `data: ${JSON.stringify({ id, context, url: url.pathname + url.search, headers })}\n\n`,
        );
      });
    },
  };
}
