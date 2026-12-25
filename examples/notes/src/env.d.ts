// The bindings of cloudflare.config.ts. Not the types of all of Workers, which
// are not those of the browser, that this app is for too.
declare module "cloudflare:workers" {
  export const env: { DB: import("@cloudflare/workers-types").D1Database };
}
