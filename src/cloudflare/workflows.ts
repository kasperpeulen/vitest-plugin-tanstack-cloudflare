// Workflows in the page. An instance starts at once, its steps run one after
// the other, and nothing waits: a `sleep` is over at once, and a step that
// fails is tried again without its delay.

type Event = { payload: unknown; timestamp: Date; instanceId: string; workflowName: string };
type Config = { retries?: { limit: number } };
type Run = { run(event: Event, step: WorkflowStep): Promise<unknown> };
export type WorkflowClass = new (context: unknown, env: unknown) => Run;
type Status = { status: string; output?: unknown; error?: { name: string; message: string } };

export class NonRetryableError extends Error {
  constructor(message: string, name = "NonRetryableError") {
    super(message);
    this.name = name;
  }
}

export class Workflow {
  readonly #name: string;
  readonly #class: () => WorkflowClass;
  readonly #env: () => unknown;
  readonly #track: (work: unknown) => void;
  #instances = new Map<string, WorkflowInstance>();

  constructor(
    name: string,
    getClass: () => WorkflowClass,
    env: () => unknown,
    track: (work: unknown) => void,
  ) {
    this.#name = name;
    this.#class = getClass;
    this.#env = env;
    this.#track = track;
  }

  reset(): void {
    this.#instances.clear();
  }

  async create({ id = crypto.randomUUID(), params }: { id?: string; params?: unknown } = {}) {
    if (this.#instances.has(id)) throw new Error("instance.already_exists");
    const instance = new WorkflowInstance(id);
    this.#instances.set(id, instance);
    const event = {
      payload: structuredClone(params),
      timestamp: new Date(),
      instanceId: id,
      workflowName: this.#name,
    };
    const context = { waitUntil: this.#track, passThroughOnException() {} };
    this.#track(
      instance.start((step) => new (this.#class())(context, this.#env()).run(event, step)),
    );
    return instance;
  }

  async createBatch(batch: { id?: string; params?: unknown }[]) {
    const created = [];
    for (const options of batch) {
      if (!options.id || !this.#instances.has(options.id)) created.push(await this.create(options));
    }
    return created;
  }

  async get(id: string): Promise<WorkflowInstance> {
    const instance = this.#instances.get(id);
    if (!instance) throw new Error("instance.not_found");
    return instance;
  }
}

class WorkflowInstance {
  readonly id: string;
  #status: Status = { status: "queued" };
  #events: { type: string; payload: unknown }[] = [];
  #waiting = new Map<string, (payload: unknown) => void>();

  constructor(id: string) {
    this.id = id;
  }

  async start(run: (step: WorkflowStep) => Promise<unknown>): Promise<void> {
    // After `create()` has answered.
    await Promise.resolve();
    this.#status = { status: "running" };
    try {
      const output = await run(new WorkflowStep((type) => this.#event(type)));
      this.#status = { status: "complete", output };
    } catch (error) {
      const { name, message } = error as Error;
      this.#status = { status: "errored", error: { name, message } };
    }
  }

  async status(): Promise<Status> {
    return structuredClone(this.#status);
  }

  async sendEvent({ type, payload }: { type: string; payload?: unknown }): Promise<void> {
    const waiting = this.#waiting.get(type);
    this.#waiting.delete(type);
    if (waiting) waiting(payload);
    else this.#events.push({ type, payload });
  }

  async terminate(): Promise<void> {
    this.#status = { status: "terminated" };
  }

  #event(type: string): Promise<unknown> {
    const index = this.#events.findIndex((event) => event.type === type);
    if (index !== -1) return Promise.resolve(this.#events.splice(index, 1)[0]!.payload);
    this.#status = { status: "waiting" };
    return new Promise((resolve) => this.#waiting.set(type, resolve));
  }
}

class WorkflowStep {
  readonly #event: (type: string) => Promise<unknown>;

  constructor(event: (type: string) => Promise<unknown>) {
    this.#event = event;
  }

  async do<T>(name: string, ...args: [() => Promise<T>] | [Config, (context: object) => Promise<T>]) {
    const run = args.at(-1) as (context: object) => Promise<T>;
    const retries = args.length === 2 ? (args[0] as Config).retries?.limit : undefined;
    for (let attempt = 1; ; attempt++) {
      try {
        return structuredClone(await run({ attempt, step: { name, count: 1 } }));
      } catch (error) {
        const final = (error as Error)?.name === "NonRetryableError";
        if (final || attempt > (retries ?? 5)) throw error;
      }
    }
  }

  async sleep(_name: string, _duration: string | number): Promise<void> {}
  async sleepUntil(_name: string, _time: Date | number): Promise<void> {}

  async waitForEvent(_name: string, { type }: { type: string; timeout?: string | number }) {
    return { type, payload: await this.#event(type), timestamp: new Date() };
  }
}
