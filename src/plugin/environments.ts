import type { Plugin, PluginOption } from "vite";

// Vitest Browser Mode runs test files in Vite's `client` environment. Here a
// test file is server code: it seeds the database and calls what the server
// calls. So `client` is the app's server, and the app's browser code gets an
// environment of its own, `react_client`, which the page evaluates next to it.
//
// TanStack Start's plugins know their environments by name: `client` for the
// browser and `ssr` for the server. They run unchanged, and see these names.

/** The environment of the server and the test files: the one Vitest runs. */
export const SERVER = "client";
/** Which environment has the server's code: `SERVER`, or in a static build one of the host's. */
export type Environments = { server: string };
/** The environment of the app's browser code. */
export const APP = "react_client";

/** The name that TanStack Start's plugins know an environment by. */
function startName(name: string, { server }: Environments): string {
  if (name === server) return "ssr";
  if (name === APP) return "client";
  return name === "ssr" || name === "client" ? "unused" : name;
}

type AnyFunction = (this: unknown, ...args: any[]) => any;

/** `target` with some properties replaced, and its methods still called on it. */
function override<T extends object>(target: T, properties: Record<string, unknown>): T {
  return new Proxy(target, {
    get(_, key) {
      if (typeof key === "string" && key in properties) return properties[key];
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === "function" ? (value as AnyFunction).bind(target) : value;
    },
  });
}

const renamed = new WeakMap<object, object>();

function asStart<T extends { name: string }>(environment: T, environments: Environments): T {
  let result = renamed.get(environment) as T | undefined;
  if (!result) {
    const name = startName(environment.name, environments);
    renamed.set(environment, (result = override(environment, { name })));
  }
  return result;
}

function renameKeys<T>(record: Record<string, T>, names: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(record).map(([name, value]) => [names[name] ?? name, value]),
  );
}

/** Replaces a hook in place: a plugin can hold on to its own hook object, to set its filter. */
function wrapHook(plugin: Plugin, name: keyof Plugin, wrap: (hook: AnyFunction) => AnyFunction) {
  const hook = plugin[name] as unknown;
  if (typeof hook === "function") (plugin[name] as unknown) = wrap(hook as AnyFunction);
  else if (hook && typeof (hook as { handler?: unknown }).handler === "function") {
    const object = hook as { handler: AnyFunction };
    object.handler = wrap(object.handler);
  }
}

// The hooks that run for an environment, which they read from `this`.
const environmentHooks = [
  "buildStart",
  "resolveId",
  "load",
  "transform",
  "watchChange",
  "hotUpdate",
] as const;

/**
 * Has Start compile the app and do nothing else, as in a run of Vitest: also
 * for a page that runs the app without Vitest, and in a static build of one.
 */
const inTestRun = (hook: AnyFunction): AnyFunction =>
  function (this: unknown, config, env) {
    const { VITEST } = process.env;
    process.env.VITEST = "true";
    try {
      return hook.call(this, config, { ...env, command: "serve", mode: "test" });
    } finally {
      if (VITEST === undefined) delete process.env.VITEST;
      else process.env.VITEST = VITEST;
    }
  };

// Those that a test run does not leave out, and that are only for a build of the app.
const ofAppBuild = [
  "tanstack-start:start-manifest-capture-client-build",
  "tanstack-start-core:post-build",
];

function renamePlugin(plugin: Plugin, environments: Environments): Plugin {
  for (const name of environmentHooks) {
    wrapHook(plugin, name, (hook) => {
      return function (this: unknown, ...args) {
        const context = this as { environment?: { name: string } };
        if (!context?.environment) return hook.apply(this, args);
        return hook.apply(
          override(context, { environment: asStart(context.environment, environments) }),
          args,
        );
      };
    });
  }
  wrapHook(plugin, "applyToEnvironment", (hook) => {
    return function (this: unknown, environment) {
      return hook.call(this, asStart(environment, environments));
    };
  });
  wrapHook(plugin, "configEnvironment", (hook) => {
    return function (this: unknown, name: string, ...args) {
      return hook.call(this, startName(name, environments), ...args);
    };
  });
  if (typeof plugin.apply === "function") wrapHook(plugin, "apply", inTestRun);
  wrapHook(plugin, "config", (hook) => {
    return async function (this: unknown, ...args) {
      const viteNames = { ssr: environments.server, client: APP };
      const config = await inTestRun(hook).apply(this, args);
      if (!config?.environments) return config;
      return { ...config, environments: renameKeys(config.environments, viteNames) };
    };
  });
  wrapHook(plugin, "configureServer", (hook) => {
    return function (this: unknown, server) {
      const renamed = Object.fromEntries(
        Object.values(server.environments as Record<string, { name: string }>).map((it) => {
          const environment = asStart(it, environments);
          return [environment.name, environment];
        }),
      );
      return hook.call(this, override(server, { environments: renamed }));
    };
  });
  // What decides whether a module is kept in Vitest's cache, by its environment.
  wrapHook(plugin, "configureVitest" as keyof Plugin, (hook) => {
    return function (this: unknown, context) {
      const defineCacheKeyGenerator = (generate: AnyFunction) =>
        context.defineCacheKeyGenerator((of: { environment: { name: string } }) =>
          generate({ ...of, environment: asStart(of.environment, environments) }),
        );
      return hook.call(this, override(context, { defineCacheKeyGenerator }));
    };
  });
  return plugin;
}

/** TanStack Start's plugins, with the environments of this package under the names they know. */
export async function renameEnvironments(
  option: PluginOption,
  environments: Environments,
): Promise<Plugin[]> {
  const plugin = await option;
  if (!plugin) return [];
  if (Array.isArray(plugin)) {
    return (await Promise.all(plugin.map((it) => renameEnvironments(it, environments)))).flat();
  }
  if (ofAppBuild.includes((plugin as Plugin).name)) return [];
  return [renamePlugin(plugin as Plugin, environments)];
}
