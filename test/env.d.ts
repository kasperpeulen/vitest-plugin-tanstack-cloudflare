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
