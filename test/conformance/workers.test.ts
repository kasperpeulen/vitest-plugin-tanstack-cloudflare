import { runDurableObjectAlarm } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect, test } from "vitest";

const room = (name = "lobby") => env.ROOM.getByName(name);

test("limits per key", async () => {
  const limit = async (key: string) => (await env.LIMIT.limit({ key })).success;
  expect([await limit("a"), await limit("a"), await limit("a")]).toEqual([true, true, false]);
  expect(await limit("b")).toBe(true);
});

test("has one Durable Object per name, that keeps its state", async () => {
  expect(await room().count()).toBe(1);
  expect(await room().count()).toBe(2);
  expect(await room("other").count()).toBe(1);
  expect(await room().ownName()).toBe("lobby");
});

test("has the same id for a name", () => {
  const id = env.ROOM.idFromName("lobby");
  expect(id.toString()).toMatch(/^[0-9a-f]{64}$/);
  expect(id.equals(env.ROOM.idFromName("lobby"))).toBe(true);
  expect(env.ROOM.idFromString(id.toString()).equals(id)).toBe(true);
  expect(env.ROOM.newUniqueId().equals(id)).toBe(false);
});

test("stores values and rows, for one test", async () => {
  expect(await room().startedAs()).toBe("new");
  expect(await room().rename("hall")).toEqual([["name", "hall"]]);
  expect(await room().say("hi")).toEqual({ id: 1, body: "hi" });
  expect(await room().said()).toEqual([{ body: "hi" }]);
  expect(await room().sayAndFail("never")).toBe(1);
});

test("starts a Durable Object anew in every test", async () => {
  expect(await room().startedAs()).toBe("new");
  expect(await room().said()).toEqual([]);
});

test("passes copies and errors over RPC", async () => {
  const value = { list: [] as number[] };
  expect(await room().change(value)).toEqual({ list: [1] });
  expect(value.list).toEqual([]);
  await expect(room().fail()).rejects.toThrow("out of range");
});

test("takes back all of a transaction that fails", async () => {
  expect(await room().writeAndFail("a")).toEqual([0, undefined, null]);
});

test("answers fetch()", async () => {
  const response = await room().fetch("https://room/path", { method: "POST" });
  expect(await response.text()).toBe("POST /path");
});

test("runs an alarm when the test says so", async () => {
  const at = Date.now() + 60_000;
  expect(await runDurableObjectAlarm(room())).toBe(false);
  expect(await room().wake(at)).toBe(at);
  expect(await runDurableObjectAlarm(room())).toBe(true);
  expect(await room().said()).toEqual([{ body: "woke up" }]);
  expect(await runDurableObjectAlarm(room())).toBe(false);
});

test("connects WebSockets", async () => {
  const connect = async (from: string) => {
    const headers = { upgrade: "websocket", "x-from": from };
    const { status, webSocket } = await room().fetch("https://room/", { headers });
    expect(status).toBe(101);
    const messages: unknown[] = [];
    webSocket!.addEventListener("message", ({ data }) => messages.push(data));
    webSocket!.accept();
    return { socket: webSocket!, messages };
  };
  const ada = await connect("ada");
  const grace = await connect("grace");
  ada.socket.send("hello");
  await expect.poll(() => grace.messages).toEqual(["ada: hello"]);
  await expect.poll(() => ada.messages).toEqual(["ada: hello"]);
  ada.socket.close(1000, "bye");
});

test("exports its entrypoints to itself", async () => {
  const { Greeter } = exports as unknown as { Greeter: Fetcher & { greet(n: string): string } };
  expect(await Greeter.greet("Ada")).toBe("Hello Ada");
  expect(await (await Greeter.fetch("https://greeter/x")).text()).toBe("greeter /x");
});

test("digests MD5", async () => {
  const bytes = new TextEncoder().encode("-ada-").subarray(1, 4);
  const digest = await crypto.subtle.digest("MD5", bytes);
  expect(new Uint8Array(digest).toHex()).toBe("8c8d357b5e872bbacd45197626bd5759");
});
