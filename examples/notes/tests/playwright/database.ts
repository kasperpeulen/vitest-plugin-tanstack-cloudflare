import { d1Codecs } from "drizzle-orm/d1";
import { drizzle } from "drizzle-orm/sqlite-proxy";

// The database of the Worker that `vite preview` runs, for the tests of
// Playwright, which are in Node.js: over the local API of Cloudflare's plugin.

export const port = 3300;
const api = `http://localhost:${port}/cdn-cgi/local/explorer/api/d1/database/DB-notes/raw`;

type Results = { columns: string[]; rows: unknown[][] };

async function send(sql: string, params: unknown[]): Promise<Results> {
  const response = await fetch(api, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // The API takes strings, which SQLite converts to the type of their column.
    body: JSON.stringify({ sql, params: params.map(String) }),
  });
  const answer = await response.json();
  if (!answer.success) throw new Error(JSON.stringify(answer.errors));
  return answer.result[0].results;
}

export async function query(sql: string, params: unknown[] = [], mode = "array") {
  const { columns, rows } = await send(sql, params);
  if (mode === "array") return rows;
  return rows.map((row) => Object.fromEntries(row.map((value, i) => [columns[i], value])));
}

export const db = drizzle(
  {
    all: query,
    get: async (sql, params, mode) => (await query(sql, params, mode))[0],
    run: query,
  },
  { codecs: d1Codecs },
);
