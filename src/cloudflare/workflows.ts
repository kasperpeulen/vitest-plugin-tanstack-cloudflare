// Workflows in the page. An instance starts at once, its steps run one after
// the other, and nothing waits: a `sleep` is over at once, and a step that
// fails is tried again without its delay. Also `cloudflare:workflows`, for the
// one class it exports.

type Event = { payload: unknown; timestamp: Date; instanceId: string; workflowName: string };
type Config = { retries?: { limit: number; delay?: unknown }; timeout?: unknown };
type StepContext = { step: { name: string; count: number }; attempt: number; config: Config };
type Rollback = {
  rollback(of: { ctx: StepContext; error: Error; output: unknown }): Promise<void>;
  rollbackConfig?: Config;
};
/** What a step throws after a `NonRetryableError`, in the words of workerd. */
class FatalError extends Error {}
const fatal = {
  name: "WorkflowFatalError",
  message:
    "The execution of the Workflow instance was terminated, as a step threw an NonRetryableError and it was not handled",
};

/** Undoes a step of the workflow that failed. */
type Undo = (error: Error) => Promise<unknown>;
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
  #undo: Undo[] = [];

  constructor(id: string) {
    this.id = id;
  }

  async start(run: (step: WorkflowStep) => Promise<unknown>): Promise<void> {
    // After `create()` has answered.
    await Promise.resolve();
    this.#set({ status: "running" });
    try {
      const output = await run(new WorkflowStep((type) => this.#event(type), this.#undo));
      this.#set({ status: "complete", output });
    } catch (error) {
      await this.#rollback(error as Error);
      const { name, message } = error instanceof FatalError ? fatal : (error as Error);
      this.#set({ status: "errored", output: null, error: { name, message } });
    }
  }

  // One that was terminated stays so.
  #set(status: Status): void {
    if (this.#status.status !== "terminated") this.#status = status;
  }

  // The last step that started first. One that cannot be undone ends it.
  async #rollback(error: Error): Promise<void> {
    try {
      for (const undo of this.#undo.splice(0).reverse()) await undo(error);
    } catch (failed) {
      console.error(failed);
    }
  }

  async status(): Promise<Status> {
    return structuredClone(this.#status);
  }

  async sendEvent({ type, payload }: { type: string; payload?: unknown }): Promise<void> {
    const waiting = this.#waiting.get(type);
    this.#waiting.delete(type);
    if (waiting) this.#set({ status: "running" });
    if (waiting) waiting(payload);
    else this.#events.push({ type, payload });
  }

  async terminate({ rollback = false } = {}): Promise<void> {
    if (rollback) await this.#rollback(new Error("The instance was terminated."));
    this.#status = { status: "terminated" };
  }

  #event(type: string): Promise<unknown> {
    const index = this.#events.findIndex((event) => event.type === type);
    if (index !== -1) return Promise.resolve(this.#events.splice(index, 1)[0]!.payload);
    this.#set({ status: "waiting" });
    return new Promise((resolve) => this.#waiting.set(type, resolve));
  }
}

// What a step has when its config leaves it out.
const defaults = {
  retries: { limit: 5, delay: 10_000, backoff: "exponential" },
  timeout: "10 minutes",
};

async function attempt<T>(config: Config | undefined, run: (attempt: number) => Promise<T>) {
  const { limit } = config?.retries ?? defaults.retries;
  for (let count = 1; ; count++) {
    try {
      return await run(count);
    } catch (error) {
      const { name, message } = error as Error;
      if (name === "NonRetryableError") throw new FatalError(`${name}: ${message}`);
      if (count > limit) throw error;
    }
  }
}

class WorkflowStep {
  readonly #event: (type: string) => Promise<unknown>;
  readonly #undo: Undo[];
  #counts = new Map<string, number>();

  constructor(event: (type: string) => Promise<unknown>, undo: Undo[]) {
    this.#event = event;
    this.#undo = undo;
  }

  /** `do(name, run)`, with a config before `run`, and how to roll the step back after it. */
  async do<T>(name: string, ...args: unknown[]): Promise<T> {
    const config = typeof args[0] === "function" ? undefined : (args.shift() as Config);
    const [run, options] = args as [(context: StepContext) => Promise<T>, Rollback?];
    const count = (this.#counts.get(name) ?? 0) + 1;
    this.#counts.set(name, count);
    const context = { step: { name, count }, attempt: 1, config: { ...defaults, ...config } };
    let output: T | undefined;
    if (options?.rollback) {
      this.#undo.push((error) =>
        attempt(options.rollbackConfig, () => options.rollback({ ctx: context, error, output })),
      );
    }
    return (output = await attempt(config, async (count) => {
      context.attempt = count;
      return structuredClone(await run(context));
    }));
  }

  async sleep(_name: string, _duration: string | number): Promise<void> {}
  async sleepUntil(_name: string, _time: Date | number): Promise<void> {}

  async waitForEvent(_name: string, { type }: { type: string; timeout?: string | number }) {
    return { type, payload: await this.#event(type), timestamp: new Date() };
  }
}
