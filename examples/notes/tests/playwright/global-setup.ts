import { globSync, readFileSync } from "node:fs";
import { query } from "./database.ts";

// The tables, made by the first run, and emptied once per run.
export default async function setup() {
  const [made] = await query("select 1 from sqlite_master where name = 'users'");
  if (made) {
    for (const table of ["notes", "sessions", "users"]) await query(`delete from ${table}`);
    return;
  }
  for (const file of globSync("drizzle/*/migration.sql").sort()) {
    const statements = readFileSync(file, "utf8").split("--> statement-breakpoint");
    for (const statement of statements) await query(statement);
  }
}
