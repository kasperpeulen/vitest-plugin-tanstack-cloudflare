import handler from "@tanstack/react-start/server-entry";

export * from "./worker-exports.ts";

/** A socket that says with which headers it was asked for. */
function sayHeaders(request: Request) {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.send(JSON.stringify(Object.fromEntries(request.headers)));
  return new Response(null, { status: 101, webSocket: client });
}

export default {
  fetch: (request: Request) =>
    request.headers.get("upgrade") === "websocket" ? sayHeaders(request) : handler.fetch(request),
};
