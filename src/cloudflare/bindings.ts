/** The bindings of the Worker, by their name in `env`. */
export interface Bindings {
  /** D1 databases, with the directory of their migrations: drizzle-kit's or wrangler's. */
  d1?: Record<string, { migrations: string }>;
  /** R2 buckets. */
  r2?: string[];
  /** Rate limits: `limit` calls with one key in `period` seconds. */
  rateLimits?: Record<string, { limit: number; period: 10 | 60 }>;
  /** Durable Objects, with the name of the class that `main` exports. */
  durableObjects?: Record<string, string>;
  /** Workflows, with the name of the class that `main` exports. */
  workflows?: Record<string, string>;
  /** Variables and secrets. */
  vars?: Record<string, unknown>;
}
