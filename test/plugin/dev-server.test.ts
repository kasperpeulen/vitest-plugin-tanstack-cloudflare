import { afterAll, expect, test, vi } from "vitest";
import { answerEvent } from "../../src/page/dev-server-protocol.ts";

/** A socket that opens by itself, and whose close the test tells of. */
class Socket extends EventTarget {
  static OPEN = 1;
  static all: Socket[] = [];
  readyState = 1;
  sent: { data: { id: string } }[] = [];
  constructor() {
    super();
    Socket.all.push(this);
    queueMicrotask(() => this.dispatchEvent(new Event("open")));
  }
  send(message: string) {
    this.sent.push(JSON.parse(message));
  }
}

afterAll(() => vi.unstubAllGlobals());

test("a connection that closes late only fails what was asked on it", async () => {
  vi.stubGlobal("window", { location: new URL("http://localhost:5173/") });
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("fetch", async () => Response.json({ token: "token", path: "/" }));
  const { listen, request } = await import("../../src/page/dev-server.ts");
  const missed = vi.fn();
  listen({ heard() {}, missed });

  const first = request("ask", {}).catch((error: Error) => error.message);
  await vi.waitFor(() => expect(Socket.all[0]?.sent).toHaveLength(1));
  Socket.all[0]!.readyState = 2;
  const second = request("ask", {});
  await vi.waitFor(() => expect(Socket.all[1]?.sent).toHaveLength(1));

  Socket.all[0]!.dispatchEvent(new Event("close"));
  expect(await first).toContain("closed");
  expect(missed).toHaveBeenCalledOnce();
  const { id } = Socket.all[1]!.sent[0]!.data;
  const data = JSON.stringify({ type: "custom", event: answerEvent, data: { id, result: "yes" } });
  Socket.all[1]!.dispatchEvent(new MessageEvent("message", { data }));
  expect(await second).toBe("yes");
});
