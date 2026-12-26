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

export function elementRequests(sources: string): Plugin {
  const tabs = new Map<string, ServerResponse>();
  const waiting = new Map<string, { tab: string; answer: ServerResponse }>();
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
          response.on("close", () => {
            if (tabs.get(tab) === response) tabs.delete(tab);
            for (const of of waiting.values()) if (of.tab === tab) of.answer.writeHead(504).end();
          });
          return;
        }
        if (url.pathname === answerPath) {
          const id = url.searchParams.get("id")!;
          const asked = waiting.get(id);
          if (asked?.tab !== url.searchParams.get("tab")) return void response.writeHead(404).end();
          const headers = JSON.parse(String(request.headers["x-headers"])) as object;
          const { answer } = asked;
          waiting.delete(id);
          // Another test can have something else at the same URL: see `forgetElements()` too.
          answer.writeHead(Number(url.searchParams.get("status")), {
            ...headers,
            "cache-control": "no-store",
          });
          request.pipe(answer);
          request.on("end", () => response.end());
          return;
        }
        const { cookie = "", "sec-fetch-dest": destination, range } = request.headers;
        const [tab = "", context] =
          new RegExp(`${tabCookie}=([^;]+)`).exec(cookie)?.[1]!.split(".") ?? [];
        const stream = tabs.get(tab);
        if (!stream || !elements.has(String(destination))) return next();
        if (isOfDevServer(url.pathname, sources) || isPublic(url.pathname)) return next();
        const id = String(++last);
        waiting.set(id, { tab, answer: response });
        response.on("close", () => waiting.delete(id));
        const accept = request.headers.accept ?? "*/*";
        const headers = { accept, ...(range && { range }), "sec-fetch-dest": destination };
        stream.write(
          `data: ${JSON.stringify({ id, context, url: url.pathname + url.search, headers })}\n\n`,
        );
      });
    },
  };
}
