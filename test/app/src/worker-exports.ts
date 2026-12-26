import {
  DurableObject,
  WorkerEntrypoint,
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";

// What the Worker of the test app exports next to its `fetch()`.

/** A Durable Object with everything the conformance tests ask of one. */
export class Room extends DurableObject {
  calls = 0;
  started = "";

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    void ctx.blockConcurrencyWhile(async () => {
      this.started = (await ctx.storage.get<string>("name")) ?? "new";
    });
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, body TEXT)");
  }

  count() {
    return ++this.calls;
  }
  startedAs() {
    return this.started;
  }
  ownName() {
    return this.ctx.id.name;
  }
  async rename(name: string) {
    await this.ctx.storage.put("name", name);
    return [...(await this.ctx.storage.list({ prefix: "na" })).entries()];
  }
  say(body: string) {
    const [row] = this.ctx.storage.sql
      .exec<{ id: number; body: string }>(
        "INSERT INTO messages (body) VALUES (?) RETURNING *",
        body,
      )
      .toArray();
    return row!;
  }
  said() {
    return this.ctx.storage.sql.exec<{ body: string }>("SELECT body FROM messages").toArray();
  }
  sayAndFail(body: string) {
    try {
      this.ctx.storage.transactionSync(() => {
        this.say(body);
        throw new Error("no");
      });
    } catch {}
    return this.said().length;
  }
  async writeAndFail(body: string) {
    try {
      await this.ctx.storage.transaction(async () => {
        this.say(body);
        await this.ctx.storage.put("name", body);
        await this.ctx.storage.setAlarm(Date.now() + 60_000);
        throw new Error("no");
      });
    } catch {}
    const { storage } = this.ctx;
    return [this.said().length, await storage.get("name"), await storage.getAlarm()];
  }
  fail() {
    throw new RangeError("out of range");
  }
  change(value: { list: number[] }) {
    value.list.push(1);
    return value;
  }
  async wake(at: number) {
    await this.ctx.storage.setAlarm(at);
    return this.ctx.storage.getAlarm();
  }
  override async alarm() {
    this.say("woke up");
  }
  override async fetch(request: Request) {
    if (request.headers.get("upgrade") !== "websocket") {
      return new Response(`${request.method} ${new URL(request.url).pathname}`);
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, ["all"]);
    server.serializeAttachment({ from: request.headers.get("x-from") });
    return new Response(null, { status: 101, webSocket: client });
  }
  override webSocketMessage(socket: WebSocket, message: string) {
    const { from } = socket.deserializeAttachment() as { from: string };
    for (const each of this.ctx.getWebSockets("all")) each.send(`${from}: ${message}`);
  }
}

export class Greeter extends WorkerEntrypoint {
  greet(name: string) {
    return `Hello ${name}`;
  }
  override async fetch(request: Request) {
    return new Response(`greeter ${new URL(request.url).pathname}`);
  }
}

type Order = { failAt?: string; tries?: number; wait?: boolean; slow?: boolean };

/** Logs what happens to `env.MEDIA`, which the tests read. */
export class OrderFlow extends WorkflowEntrypoint<{ MEDIA: R2Bucket }, Order> {
  override async run(event: WorkflowEvent<Order>, step: WorkflowStep) {
    const { failAt, tries = 0, wait, slow } = event.payload;
    const log = async (line: string) => {
      const key = `log/${event.instanceId}`;
      const before = await (await this.env.MEDIA.get(key))?.text();
      await this.env.MEDIA.put(key, before ? `${before}\n${line}` : line);
    };
    const reserved = await step.do(
      "reserve",
      async () => {
        await log("reserve");
        return { id: 7 };
      },
      { rollback: async ({ output, error }) => log(`release ${output?.id}: ${error.message}`) },
    );
    await step.sleep("a while", "1 second");
    const attempts = await step.do(
      "charge",
      { retries: { limit: 2, delay: 1 } },
      async ({ attempt }) => {
        if (slow) await new Promise((resolve) => setTimeout(resolve, 60));
        await log(`charge ${attempt}`);
        if (failAt === "charge") throw new NonRetryableError("card declined");
        if (attempt <= tries) throw new Error("try again");
        return attempt;
      },
      { rollback: async ({ output }) => log(`refund ${output}`) },
    );
    const paid = wait && (await step.waitForEvent<{ by: string }>("paid", { type: "paid" }));
    if (paid) await step.do("ship", () => log("ship"));
    return { ...reserved, attempts, ...(paid && { by: paid.payload.by }) };
  }
}
