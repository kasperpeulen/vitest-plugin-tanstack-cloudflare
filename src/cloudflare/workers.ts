/// <reference path="../page/virtual.d.ts" />
import { SequentialAsyncLocalStorage } from "@kasperpeulen/vitest-plugin-rsc/internal/async-local-storage";
// `cloudflare:workers` in the page: `env` and `exports` of the app's Worker,
// and the classes that it extends.

import options from "virtual:tanstack-cloudflare/options";
import type { Bindings } from "./bindings.ts";
import { D1Database } from "./d1.ts";
import { DurableObjectNamespace, type DurableObjectClass } from "./durable-objects.ts";
import { R2Bucket } from "./r2.ts";
import { RateLimit } from "./rate-limit.ts";
import { stub } from "./rpc.ts";
import { Workflow, type WorkflowClass } from "./workflows.ts";

type Resettable = { reset(): void };

export const env: Record<string, unknown> = {};
let configured: Record<string, unknown> = {};
let initial = configured;
let main: Record<string, unknown> = {};

const resettable = new Set<Resettable>();
const own = <T extends Resettable>(binding: T): T => {
  resettable.add(binding);
  return binding;
};

// What goes on after a response: `waitUntil()`, also of a Durable Object, and
// the runs of the workflows.
export type RequestWork = Set<Promise<unknown>>;
const background: RequestWork = new Set();
const requestWork = new SequentialAsyncLocalStorage<RequestWork>();

function track(work: RequestWork, promise: unknown): void {
  const tracked = Promise.resolve(promise)
    .catch((error: unknown) => console.error(error))
    .finally(() => work.delete(tracked));
  work.add(tracked);
}
const trackInBackground = (promise: unknown) => track(background, promise);

/** Of the request that calls it, whose next one waits for it. */
export function waitUntil(promise: unknown): void {
  track(requestWork.getStore() ?? background, promise);
}

/** Runs `run` as a request of the Worker, whose `waitUntil()` adds to `work`. */
export function runRequest<T>(work: RequestWork, run: (context: object) => T): T {
  return requestWork.run(work, () => run(context(work)));
}

// A test's own timers may be fake.
const setTimeout = globalThis.setTimeout;
const now = performance.now.bind(performance);

/** Waits until `work` is empty, also for what is added meanwhile. Not past the deadline. */
export async function untilDone(
  work: () => Iterable<Promise<unknown>>,
  deadline: number,
): Promise<boolean> {
  for (let waiting = [...work()]; waiting.length > 0; waiting = [...work()]) {
    const late = Symbol("late");
    const timeout = new Promise((resolve) => setTimeout(resolve, deadline - now(), late));
    if ((await Promise.race([Promise.all(waiting), timeout])) === late) return false;
  }
  return true;
}

/** Resolves when nothing goes on in the background, also not what that started in turn. */
export async function backgroundWork(): Promise<void> {
  if (await untilDone(() => background, now() + 5000)) return;
  background.clear();
  console.warn(
    "vitest-plugin-tanstack-cloudflare: a workflow or other background work still ran 5s after " +
      "the test. What comes next runs anyway.",
  );
}

class Entrypoint {
  readonly ctx: unknown;
  readonly env: unknown;
  constructor(ctx: unknown, bindings: unknown) {
    this.ctx = ctx;
    this.env = bindings;
  }
}
export class DurableObject extends Entrypoint {}
export class WorkerEntrypoint extends Entrypoint {}
export class WorkflowEntrypoint extends Entrypoint {}
export class RpcTarget {}

const namespaces = new Map<string, DurableObjectNamespace>();
const workflows = new Map<string, Workflow>();

function once<T>(map: Map<string, T>, name: string, make: () => T): T {
  let value = map.get(name);
  if (!value) map.set(name, (value = make()));
  return value;
}

const exported = <T>(name: string) => {
  const value = main[name];
  if (!value) throw new Error(`The Worker exports no "${name}".`);
  return value as T;
};

const durableObject = (name: string) =>
  once(namespaces, name, () =>
    own(
      new DurableObjectNamespace(
        name,
        () => exported<DurableObjectClass>(name),
        () => env,
        trackInBackground,
      ),
    ),
  );
const workflow = (name: string) =>
  once(workflows, name, () =>
    own(
      new Workflow(
        name,
        () => exported<WorkflowClass>(name),
        () => env,
        trackInBackground,
      ),
    ),
  );

const context = (work?: RequestWork) => ({
  waitUntil: (promise: unknown) => (work ? track(work, promise) : waitUntil(promise)),
  passThroughOnException() {},
  props: {},
  exports,
});

/** What the Worker exports, as bindings to itself: `exports.ChatRoom.getByName("a")`. */
export const exports: Record<string, unknown> = new Proxy(
  {},
  {
    get(_, name) {
      if (typeof name !== "string" || !(name in main)) return undefined;
      const value = main[name] as { prototype?: unknown };
      if (value.prototype instanceof DurableObject) return durableObject(name);
      if (value.prototype instanceof WorkflowEntrypoint) return workflow(name);
      if (value.prototype instanceof WorkerEntrypoint) {
        const Class = value as unknown as new (ctx: unknown, env: unknown) => object;
        return stub(async () => new Class(context(), env));
      }
      const handler = value as { fetch?: (...args: unknown[]) => unknown };
      return stub(async () => ({
        fetch: (request: Request) => handler.fetch!(request, env, context()),
      }));
    },
  },
);

/** Makes the bindings of the options. A test file or a setup file can add its own to `env`. */
function createBindings(
  { d1, r2 = [], rateLimits, durableObjects, workflows: flows, vars }: Bindings,
  migrations: Record<string, string[]>,
): void {
  for (const name of Object.keys(d1 ?? {})) {
    const database = own(new D1Database());
    database.migrate(migrations[name]!);
    env[name] = database;
  }
  for (const name of r2) env[name] = own(new R2Bucket());
  for (const [name, limit] of Object.entries(rateLimits ?? {}))
    env[name] = own(new RateLimit(limit));
  for (const [name, className] of Object.entries(durableObjects ?? {})) {
    env[name] = durableObject(className);
  }
  for (const [name, className] of Object.entries(flows ?? {})) env[name] = workflow(className);
  Object.assign(env, structuredClone(vars));
  initial = configured = { ...env };
}

/** The Worker: the module that `exports` and the classes of the bindings come from. */
export function setMain(module: Record<string, unknown>): void {
  main = module;
}

// Before the app: a module of its server can read `env` as it loads.
createBindings(options.bindings, options.migrations);

/** Copies of the variables of `from`: a test can change what is in one. */
function copiesOfVars(from: Record<string, unknown>): Record<string, unknown> {
  const names = Object.keys(options.bindings.vars ?? {}).filter((name) => name in from);
  return Object.fromEntries(names.map((name) => [name, copyOf(from[name])]));
}

function copyOf(value: unknown): unknown {
  try {
    return structuredClone(value);
  } catch {
    // A fake with functions, in place of the variable.
    return value;
  }
}

/** Every binding as the test found it. */
export function resetBindings(): void {
  for (const binding of resettable) binding.reset();
  for (const name of Object.keys(env)) if (!(name in initial)) delete env[name];
  Object.assign(env, initial);
  Object.assign(env, copiesOfVars(initial));
}

/**
 * From now on, every test of this file starts with the databases and the `env`
 * as they are now, instead of right after the migrations.
 */
export function snapshot(): void {
  for (const binding of resettable) if (binding instanceof D1Database) binding.save();
  initial = { ...env, ...copiesOfVars(env) };
}

/** Drops the `snapshot()` of the test file before. */
export function restoreBindings(): void {
  for (const binding of resettable) if (binding instanceof D1Database) binding.restore();
  initial = { ...configured };
  resetBindings();
}
