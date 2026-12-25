import { registry } from "../page/registry.ts";

// A stub of a Durable Object or an entrypoint: every method is a call over
// Workers RPC, so it returns a promise, and what goes over it is a copy.

type Methods = Record<string | symbol, unknown>;

export function stub(open: () => Promise<object>, own: Record<string, unknown> = {}): Methods {
  return new Proxy(own as Methods, {
    get(target, name) {
      if (name in target) return target[name];
      // A stub is not a promise, also when it is awaited.
      if (name === "then" || typeof name === "symbol") return undefined;
      return async (...args: unknown[]) => {
        const object = (await open()) as Methods;
        if (name === "fetch") {
          const [input, init] = args as [RequestInfo, RequestInit?];
          const request =
            input instanceof registry.Request && !init ? input : new registry.Request(input, init);
          return (object.fetch as (request: Request) => unknown)(request);
        }
        const method = object[name];
        if (typeof method !== "function") {
          throw new TypeError(`The RPC receiver does not implement the method "${name}".`);
        }
        return copy(await method.apply(object, args.map(copy)));
      };
    },
  });
}

function copy<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    // What RPC passes on as itself: a function, a stream, a Request.
    return value;
  }
}
