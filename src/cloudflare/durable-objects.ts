import { md5 } from "./md5.ts";
import { Sqlite, toWorkerdError, type Value } from "./sqlite.ts";
import type { WebSocketRequestResponsePair, WorkerWebSocket } from "./web-sockets.ts";
import { stub } from "./rpc.ts";

// Durable Objects in the page: one instance of the class per id, with storage
// of its own, until the test is over.

type Handlers = {
  fetch?(request: Request): Promise<Response>;
  alarm?(info: { retryCount: number; isRetry: boolean }): unknown;
  webSocketMessage?(socket: WorkerWebSocket, message: string | ArrayBuffer): unknown;
  webSocketClose?(socket: WorkerWebSocket, code: number, reason: string, clean: boolean): unknown;
};
export type DurableObjectClass = new (state: DurableObjectState, env: unknown) => Handlers;

class DurableObjectId {
  readonly #hex: string;
  readonly name?: string;
  constructor(hex: string, name?: string) {
    this.#hex = hex;
    if (name !== undefined) this.name = name;
  }
  toString(): string {
    return this.#hex;
  }
  equals(other: DurableObjectId): boolean {
    return other.toString() === this.#hex;
  }
}

const states = new WeakMap<object, () => Promise<DurableObjectState>>();

/**
 * Runs the alarm of a Durable Object now, if it has set one, and says whether
 * it had, as `cloudflare:test` does. Here an alarm never goes off by itself,
 * so no test waits for one, or gets the one of another.
 */
export async function runDurableObjectAlarm(object: object): Promise<boolean> {
  const open = states.get(object);
  if (!open) throw new TypeError("runDurableObjectAlarm() takes the stub of a Durable Object.");
  const { storage, instance } = await open();
  if ((await storage.getAlarm()) === null) return false;
  await storage.deleteAlarm();
  if (!instance.alarm) throw new Error("The Durable Object has no alarm() handler.");
  await instance.alarm({ retryCount: 0, isRetry: false });
  return true;
}

const hex = (text: string) => md5(new TextEncoder().encode(text)).toHex();

export class DurableObjectNamespace {
  readonly #name: string;
  readonly #class: () => DurableObjectClass;
  readonly #env: () => unknown;
  readonly #track: (work: unknown) => void;
  #objects = new Map<string, DurableObjectState>();

  constructor(
    name: string,
    getClass: () => DurableObjectClass,
    env: () => unknown,
    track: (work: unknown) => void,
  ) {
    this.#name = name;
    this.#class = getClass;
    this.#env = env;
    this.#track = track;
  }

  reset(): void {
    for (const { storage } of this.#objects.values()) storage.close();
    this.#objects.clear();
  }

  idFromName(name: string) {
    return new DurableObjectId(hex(`${this.#name}/${name}`) + hex(name), name);
  }

  idFromString(id: string) {
    if (!/^[0-9a-f]{64}$/.test(id)) {
      throw new TypeError("Invalid Durable Object ID: must be 64 hex digits");
    }
    return new DurableObjectId(id);
  }

  newUniqueId() {
    return new DurableObjectId(hex(crypto.randomUUID()) + hex(crypto.randomUUID()));
  }

  getByName(name: string) {
    return this.get(this.idFromName(name));
  }

  get(id: DurableObjectId) {
    // Not made before the first call, as in workerd.
    const object = stub(async () => (await this.#open(id)).instance, { id, name: id.name });
    states.set(object, () => this.#open(id));
    return object;
  }

  async #open(id: DurableObjectId): Promise<DurableObjectState> {
    let state = this.#objects.get(String(id));
    if (!state) {
      state = new DurableObjectState(id, this.#track);
      this.#objects.set(String(id), state);
      state.instance = new (this.#class())(state, this.#env());
    }
    await state.ready;
    return state;
  }
}

export class DurableObjectState {
  readonly id: DurableObjectId;
  readonly storage: DurableObjectStorage;
  instance!: Handlers;
  /** Settles when what the constructor started with `blockConcurrencyWhile()` is done. */
  ready: Promise<unknown> = Promise.resolve();
  readonly waitUntil: (work: unknown) => void;
  #sockets = new Map<WorkerWebSocket, string[]>();
  #autoResponse: WebSocketRequestResponsePair | null = null;

  constructor(id: DurableObjectId, track: (work: unknown) => void) {
    this.id = id;
    this.waitUntil = track;
    this.storage = new DurableObjectStorage();
  }

  blockConcurrencyWhile<T>(run: () => Promise<T>): Promise<T> {
    const result = this.ready.then(run);
    this.ready = result.catch(() => {});
    return result;
  }

  acceptWebSocket(socket: WorkerWebSocket, tags: string[] = []): void {
    this.#sockets.set(socket, tags);
    socket.handler = {
      message: (_, data) => {
        if (this.#autoResponse && data === this.#autoResponse.request) {
          socket.send(this.#autoResponse.response);
        } else this.waitUntil(this.instance.webSocketMessage?.(socket, data));
      },
      close: (_, code, reason) => {
        this.#sockets.delete(socket);
        this.waitUntil(this.instance.webSocketClose?.(socket, code, reason, true));
      },
    };
    socket.accept();
  }

  getWebSockets(tag?: string): WorkerWebSocket[] {
    return [...this.#sockets]
      .filter(([, tags]) => tag === undefined || tags.includes(tag))
      .map(([socket]) => socket);
  }

  getTags(socket: WorkerWebSocket): string[] {
    return this.#sockets.get(socket) ?? [];
  }

  setWebSocketAutoResponse(pair?: WebSocketRequestResponsePair): void {
    this.#autoResponse = pair ?? null;
  }

  getWebSocketAutoResponse(): WebSocketRequestResponsePair | null {
    return this.#autoResponse;
  }
}

type ListOptions = {
  prefix?: string;
  start?: string;
  end?: string;
  limit?: number;
  reverse?: boolean;
};

class DurableObjectStorage {
  #values = new Map<string, unknown>();
  #alarm: number | null = null;
  #sqlite: Sqlite | undefined;

  readonly sql = {
    exec: (query: string, ...params: unknown[]) => {
      this.#sqlite ??= new Sqlite();
      try {
        return new SqlStorageCursor(this.#sqlite.run(query, params));
      } catch (error) {
        throw toWorkerdError(error);
      }
    },
  };

  transactionSync<T>(run: () => T): T {
    this.#sqlite ??= new Sqlite();
    return this.#sqlite.transaction(run);
  }

  async transaction<T>(run: (storage: this) => Promise<T>): Promise<T> {
    const before = new Map(this.#values);
    const alarm = this.#alarm;
    const end = (this.#sqlite ??= new Sqlite()).begin();
    try {
      const result = await run(this);
      end(true);
      return result;
    } catch (error) {
      end(false);
      this.#values = before;
      this.#alarm = alarm;
      throw error;
    }
  }

  async get(key: string | string[]): Promise<unknown> {
    if (!Array.isArray(key)) return structuredClone(this.#values.get(key));
    return new Map(
      key
        .filter((it) => this.#values.has(it))
        .map((it) => [it, structuredClone(this.#values.get(it))]),
    );
  }

  async put(key: string | Record<string, unknown>, value?: unknown): Promise<void> {
    const entries = typeof key === "string" ? [[key, value] as const] : Object.entries(key);
    for (const [name, it] of entries) this.#values.set(name, structuredClone(it));
  }

  async delete(key: string | string[]): Promise<boolean | number> {
    if (!Array.isArray(key)) return this.#values.delete(key);
    return key.filter((it) => this.#values.delete(it)).length;
  }

  async deleteAll(): Promise<void> {
    this.#values.clear();
    this.#alarm = null;
    this.close();
  }

  /** For the plugin: the memory of its database. */
  close(): void {
    this.#sqlite?.close();
    this.#sqlite = undefined;
  }

  async list({ prefix = "", start, end, limit = Infinity, reverse }: ListOptions = {}) {
    const keys = [...this.#values.keys()]
      .filter(
        (key) =>
          key.startsWith(prefix) &&
          (start === undefined || key >= start) &&
          (end === undefined || key < end),
      )
      .sort();
    if (reverse) keys.reverse();
    return new Map(
      keys.slice(0, limit).map((key) => [key, structuredClone(this.#values.get(key))]),
    );
  }

  async getAlarm(): Promise<number | null> {
    return this.#alarm;
  }

  async setAlarm(at: number | Date): Promise<void> {
    this.#alarm = Number(at);
  }

  async deleteAlarm(): Promise<void> {
    this.#alarm = null;
  }

  async sync(): Promise<void> {}
}

class SqlStorageCursor {
  readonly columnNames: string[];
  readonly rowsWritten: number;
  readonly rowsRead: number;
  readonly #rows: Iterator<Value[]>;

  constructor({ columns, rows, changes }: ReturnType<Sqlite["run"]>) {
    this.columnNames = columns;
    this.rowsWritten = changes;
    this.rowsRead = rows.length;
    this.#rows = rows[Symbol.iterator]();
  }

  #object = (row: Value[]) =>
    Object.fromEntries(row.map((value, i) => [this.columnNames[i]!, value]));

  next() {
    const { done, value } = this.#rows.next();
    return done ? { done: true as const } : { done: false as const, value: this.#object(value) };
  }

  *[Symbol.iterator]() {
    for (let row = this.next(); !row.done; row = this.next()) yield row.value;
  }

  *raw() {
    for (let row = this.#rows.next(); !row.done; row = this.#rows.next()) yield row.value;
  }

  toArray() {
    return [...this];
  }

  one() {
    const rows = this.toArray();
    if (rows.length === 1) return rows[0]!;
    throw new Error(
      `Expected exactly one result from SQL query, but got ${rows.length ? "multiple results" : "no results"}.`,
    );
  }
}
