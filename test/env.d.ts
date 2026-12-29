declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    MEDIA: R2Bucket;
    LIMIT: RateLimit;
    ROOM: DurableObjectNamespace<import("./app/src/worker-exports.ts").Room>;
    ORDER: Workflow<object>;
    MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}

/** Of the types of Node.js only this, as the others clash with those of Workers. */
declare module "node:buffer" {
  const Buffer: {
    from(text: string): Uint8Array;
    prototype: { indexOf(bytes: Uint8Array, start: number): number };
  };
}
