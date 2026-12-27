import type { DevEnvironment, Plugin, ViteDevServer } from "vite";
import {
  answerEvent,
  invokeEvent,
  type ModuleAnswer,
  modulesChangedEvent,
  type PageAnswer,
  versionEvent,
  webSocketInfoPath,
  type WebSocketInfo,
  webSocketQuery,
} from "../page/dev-server-protocol.ts";
import { APP } from "./environments.ts";
import { onInvalidation, versionOf } from "./module-versions.ts";

// The dev server's side of the WebSocket of a page: it answers what the page
// asks, first of all the modules of the app's browser code, and tells the page
// when those changed. The page's side is src/page/dev-server.ts.

type Answers = Map<string, (question: object) => unknown>;
const answersOf = new WeakMap<ViteDevServer, Answers>();

/** Answers what the page asks at `event` with `answer()` as it is. */
function answerWith<Question extends object>(
  server: ViteDevServer,
  event: string,
  answer: (question: Question) => unknown,
): void {
  let answers = answersOf.get(server);
  if (!answers) answersOf.set(server, (answers = new Map()));
  answers.set(event, answer as (question: object) => unknown);
}

/** Answers what the page asks at `event` with `askDevServer()`. */
export function answerPage<Question extends object>(
  server: ViteDevServer,
  event: string,
  answer: (question: Question) => unknown,
): void {
  answerWith(server, event, async (question: Question): Promise<PageAnswer<unknown>> => {
    try {
      return { answer: await answer(question) };
    } catch (error) {
      server.config.logger.error(
        `vitest-plugin-tanstack-cloudflare: ${event} failed. ${String(error)}`,
      );
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });
}

type Invoke = Parameters<DevEnvironment["hot"]["handleInvoke"]>[0];
type Message = { type?: string; event?: string; data?: { id?: unknown } };

export function pageServer(): Plugin {
  return {
    name: "tanstack-cloudflare:page-server",
    configureServer(server) {
      const app = server.environments[APP]!;
      const pages = new Set<{ send(message: string): void }>();
      const messageOf = (event: string, data: unknown) =>
        JSON.stringify({ type: "custom", event, data });

      answerWith(server, invokeEvent, async ({ payload }: { payload: Invoke }) =>
        describe(app, await app.hot.handleInvoke(payload)),
      );
      answerWith(server, versionEvent, () => versionOf(app.moduleGraph));
      // Before any answer that the server makes after it, so the page compares
      // versions where it would ask for them.
      onInvalidation(app, () => {
        const message = messageOf(modulesChangedEvent, { version: versionOf(app.moduleGraph) });
        for (const page of pages) {
          // One that is closing asks again on its next socket.
          try {
            page.send(message);
          } catch {}
        }
      });

      server.ws.on("connection", (socket, { url }) => {
        if (!new URL(url ?? "/", "http://dev.server").searchParams.has(webSocketQuery)) return;
        pages.add(socket);
        socket.on("close", () => pages.delete(socket));
        socket.on("message", async (raw) => {
          let message: Message;
          try {
            message = JSON.parse(String(raw));
          } catch {
            return;
          }
          const { id, ...question } = message.data ?? {};
          const answer = answersOf.get(server)!.get(message.event!);
          if (message.type !== "custom" || typeof id !== "string" || !answer) return;
          const result = await answer(question);
          socket.send(messageOf(answerEvent, { id, result }));
        });
      });

      server.middlewares.use((request, response, next) => {
        if (request.url !== webSocketInfoPath) return next();
        // Vitest sets `server.hmr` to `false`, so the socket goes to the page's own host and port.
        const { webSocketToken: token, base: path } = server.config;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ token, path } satisfies WebSocketInfo));
      });
    },
  };
}

// With the answer for a module, what that module imports: the page asks for
// those right away, where Vite's module runner asks for each once the one
// before it has run. Not what it imports with `import()`, which it may never
// load. And whether it is a dependency, which has no source map to collect
// coverage with.
function describe<Result extends object>(
  environment: DevEnvironment,
  answer: Result,
): Result & ModuleAnswer {
  const { id, code } = (answer as { result?: { id?: unknown; code?: unknown } }).result ?? {};
  if (typeof id !== "string" || typeof code !== "string") return answer;
  const imports = environment.moduleGraph.getModuleById(id)?.transformResult?.deps;
  return { ...answer, imports, dependency: isDependency(environment, id) };
}

export const isDependency = ({ depsOptimizer }: DevEnvironment, id: string): boolean =>
  id.includes("/node_modules/") || !!depsOptimizer?.isOptimizedDepFile(id);
