import { env } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/media/$")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const range = request.headers.has("range") ? request.headers : undefined;
        const file = await env.MEDIA.get(params._splat!, { range });
        if (!file) return new Response("Not found", { status: 404 });
        const headers = new Headers({ "accept-ranges": "bytes" });
        file.writeHttpMetadata(headers);
        if (!range) return new Response(file.body, { headers });
        const { offset, length } = file.range as { offset: number; length: number };
        headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${file.size}`);
        return new Response(file.body, { status: 206, headers });
      },
    },
  },
});
