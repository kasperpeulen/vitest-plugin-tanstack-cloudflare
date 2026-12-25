import { applyD1Migrations, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach } from "vitest";

// Every test starts with empty bindings, as in the tab.
const { MIGRATIONS } = env as never as { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
beforeEach(() => applyD1Migrations(env.DB, MIGRATIONS));
afterEach(() => reset());
