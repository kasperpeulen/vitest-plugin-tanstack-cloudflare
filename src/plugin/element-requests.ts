import { statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Plugin } from "vite";
import { answerPath, isOfDevServer, streamPath, tabCookie } from "../page/element-protocol.ts";

// The requests that no `fetch` makes: an `<img>`, a `<video>`, a background of
// the CSS. They reach the dev server, where the app's Worker is in the tab. So
// the dev server asks the tab, over a stream that it opened: see
// src/page/element-requests.ts.

const elements = new Set(["image", "video", "audio", "track", "font", "object", "embed"]);

export function elementRequests(): Plugin {
  const tabs = new Map<string, ServerResponse>();
  const waiting = new Map<string, ServerResponse>();
  let last = 0;
  return {
    name: "tanstack-cloudflare:element-requests",
    enforce: "pre",
    configureServer(server) {
      const { publicDir } = server.config;
      const isPublic = (pathname: string) =>
        publicDir !== "" &&
        statSync(path.join(publicDir, decodeURI(pathname)), { throwIfNoEntry: false })?.isFile();
      server.middlewares.use((request: IncomingMessage, response: ServerResponse, next) => {
        const url = new URL(request.url ?? "/", "http://dev.server");
        if (url.pathname === streamPath) {
          const tab = url.searchParams.get("tab")!;
          response.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
          tabs.set(tab, response);
          response.on("close", () => tabs.get(tab) === response && tabs.delete(tab));
          return;
        }
        if (url.pathname === answerPath) {
          const id = url.searchParams.get("id")!;
          const answer = waiting.get(id);
          waiting.delete(id);
          const headers = JSON.parse(String(request.headers["x-headers"])) as object;
          // Another test can have something else at the same URL. Chromium still
          // shows an image again that this document has had.
          answer?.writeHead(Number(url.searchParams.get("status")), {
            ...headers,
            "cache-control": "no-store",
          });
          request.pipe(answer ?? response);
          request.on("end", () => response.end());
          return;
        }
        const { cookie = "", "sec-fetch-dest": destination, range } = request.headers;
        const tab = tabs.get(new RegExp(`${tabCookie}=([^;]+)`).exec(cookie)?.[1] ?? "");
        if (!tab || !elements.has(String(destination))) return next();
        if (isOfDevServer(url.pathname) || isPublic(url.pathname)) return next();
        const id = String(++last);
        waiting.set(id, response);
        response.on("close", () => waiting.delete(id));
        const accept = request.headers.accept ?? "*/*";
        const headers = { accept, ...(range && { range }), "sec-fetch-dest": destination };
        tab.write(`data: ${JSON.stringify({ id, url: url.pathname + url.search, headers })}\n\n`);
      });
    },
  };
}
