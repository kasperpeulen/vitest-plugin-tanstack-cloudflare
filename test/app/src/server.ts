import handler from "@tanstack/react-start/server-entry";

export * from "./worker-exports.ts";

export default { fetch: (request: Request) => handler.fetch(request) };
