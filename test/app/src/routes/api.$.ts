import { AsyncLocalStorage } from "node:async_hooks";
import { createFileRoute } from "@tanstack/react-router";
import { env, waitUntil } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { int, sqliteTable } from "drizzle-orm/sqlite-core";

const storage = new AsyncLocalStorage<string>();
let done: string[] = [];
const people = sqliteTable("people", { id: int().primaryKey() });

const html = (body: string) =>
  new Response(`<!DOCTYPE html><html><body>${body}</body></html>`, {
    headers: { "content-type": "text/html" },
  });
// As wide as the cookie says.
const photo = (request: Request) => {
  const width = /width=(\d+)/.exec(request.headers.get("cookie") ?? "")?.[1] ?? 20;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"/>`;
};

export const Route = createFileRoute("/api/$")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const url = new URL(request.url);
        switch (params._splat) {
          case "photo":
            done.push(url.search);
            return new Response(photo(request), {
              headers: {
                "content-type": "image/svg+xml",
                ...(!url.search && { "set-cookie": "photo=seen; Path=/" }),
              },
            });
          case "photos":
            return Response.json(done.splice(0).sort());
          case "headers":
            return Response.json(Object.fromEntries(request.headers));
          case "leave":
            return new Response(null, {
              status: 302,
              headers: [
                ["location", "/form?left"],
                ["set-cookie", "a=1; Path=/"],
                ["set-cookie", "b=2; Path=/; HttpOnly"],
              ],
            });
          case "store":
            return storage.run(url.search, async () => {
              await new Promise((resolve) => setTimeout(resolve, 5));
              const inner = await fetch(new URL("/api/store-inner", url));
              return Response.json([storage.getStore(), await inner.text()]);
            });
          case "store-lazy": {
            // The database is only asked once somebody waits for the query.
            const asked: (string | undefined)[] = [];
            const logger = { logQuery: () => void asked.push(storage.getStore()) };
            const db = drizzle((env as { DB: D1Database }).DB, { logger });
            const find = async () => db.select().from(people);
            const both = () => Promise.all([db.select().from(people), db.$count(people)]);
            return storage.run("request", async () => {
              const seen = [];
              for (const part of [find, both, async () => await db.select().from(people)]) {
                await storage.run("part", part);
                await db.select().from(people);
                seen.push(asked.splice(0).join());
              }
              return Response.json(seen);
            });
          }
          case "store-inner":
            return new Response("ok");
          case "late": {
            const { default: late } = (await import("../late.cjs")) as {
              default: { late: string };
            };
            return Response.json(late);
          }
          case "builtin": {
            // As Better Auth has it: what stays an import in a build is for Node.js.
            const { AsyncLocalStorage: Builtin } =
              globalThis.process?.getBuiltinModule?.("node:async_hooks") ??
              ((await import(/* @vite-ignore */ "node:async_hooks")) as never);
            const builtin = new Builtin<string>();
            return builtin.run(url.search, async () => {
              await new Promise((resolve) => setTimeout(resolve, 5));
              return Response.json([builtin.getStore(), Builtin === AsyncLocalStorage]);
            });
          }
          case "endless":
            return new Response(
              new ReadableStream({ start: (it) => it.enqueue(new Uint8Array(1)) }),
            );
          case "lazy":
            await new Promise((resolve) => setTimeout(resolve, 100));
            return new Response((await import("../lazy.ts")).default);
          case "directory":
            return new Response("the page");
          case "to-public":
            return new Response(null, { status: 302, headers: { location: "/dot.svg" } });
          case "slow-body":
            return new Response(
              new ReadableStream({
                async start(it) {
                  it.enqueue(new TextEncoder().encode("first"));
                  await new Promise((resolve) => setTimeout(resolve, 50));
                  it.enqueue(new TextEncoder().encode("last"));
                  it.close();
                },
              }),
            );
          case "outer":
            return fetch(new URL("/api/later", url));
          case "private":
            return new Response("ok", {
              headers: [
                ["set-cookie", "secret=1; Path=/api/private"],
                ["set-cookie", "short=1; Path=/; Max-Age=10"],
                ["set-cookie", "here=1"],
                ["set-cookie", "locked=1; Path=/; Max-Age=10; HttpOnly"],
              ],
            });
          case "later":
            waitUntil(
              new Promise<void>((resolve) => setTimeout(resolve, 20)).then(
                () => void done.push("later"),
              ),
            );
            return new Response("soon");
          case "fail":
            throw new Error("The handler fails.");
          default:
            return new Response("Not found", { status: 404 });
        }
      },
      POST: async ({ request }) => {
        const form = await request.formData();
        const type = request.headers.get("content-type")!.split(";")[0];
        return html(
          `<h1>Hello ${form.get("name")}</h1><p>${type}, ${form.get("by")}, ${request.headers.get("origin")}</p>`,
        );
      },
    },
  },
});
