import { env } from "cloudflare:workers";
import { expect, test } from "vitest";

const db = env.DB;
const add = (name: string) => db.prepare("INSERT INTO people (name) VALUES (?)").bind(name);

test("returns the rows and what a write did", async () => {
  const written = await add("Ada").run();
  expect(written).toMatchObject({ success: true, results: [] });
  expect(written.meta).toMatchObject({ changes: 1, last_row_id: 1, changed_db: true });

  const read = await db.prepare("SELECT id, name FROM people").all();
  expect(read.results).toEqual([{ id: 1, name: "Ada" }]);
  expect(read.meta).toMatchObject({ changes: 0, changed_db: false });
});

test("starts every test with an empty database", async () => {
  expect(await db.prepare("SELECT count(*) AS n FROM people").first("n")).toBe(0);
});

test("reads one row, one column, and rows as arrays", async () => {
  await db.batch([add("Ada"), add("Grace")]);
  const people = db.prepare("SELECT id, name FROM people ORDER BY id");
  expect(await people.first()).toEqual({ id: 1, name: "Ada" });
  expect(await people.first("name")).toBe("Ada");
  await expect(people.first("age")).rejects.toThrow(/D1_COLUMN_NOTFOUND/);
  expect(await people.raw()).toEqual([
    [1, "Ada"],
    [2, "Grace"],
  ]);
  expect(await people.raw({ columnNames: true })).toEqual([
    ["id", "name"],
    [1, "Ada"],
    [2, "Grace"],
  ]);
  expect(await db.prepare("SELECT 1 WHERE 0").first()).toBe(null);
});

test("binds numbers, null, booleans and bytes", async () => {
  const { results } = await db
    .prepare("SELECT ? AS n, ? AS f, ? AS none, ? AS yes, ? AS bytes, typeof(?1) AS type")
    .bind(1, 1.5, null, true, new Uint8Array([1, 2]))
    .all();
  expect(results).toEqual([
    { n: 1, f: 1.5, none: null, yes: 1, bytes: [1, 2], type: expect.any(String) },
  ]);
});

test("binds by number", async () => {
  const row = await db.prepare("SELECT ?2 AS b, ?1 AS a").bind("a", "b").first();
  expect(row).toEqual({ a: "a", b: "b" });
});

test("refuses undefined", () => {
  expect(() => add(undefined as never)).toThrow("D1_TYPE_ERROR");
});

test("rolls a batch back that fails", async () => {
  await expect(db.batch([add("Ada"), add("Ada")])).rejects.toThrow(
    /UNIQUE constraint failed: people.name/,
  );
  expect(await db.prepare("SELECT count(*) AS n FROM people").first("n")).toBe(0);
});

test("reports a wrong query, a wrong number of values and a broken constraint", async () => {
  await expect(db.prepare("SELECT * FROM missing").all()).rejects.toThrow(
    /D1_ERROR: no such table: missing/,
  );
  await expect(db.prepare("SELECT 1 FROMM people").all()).rejects.toThrow(
    'D1_ERROR: near "people": syntax error at offset 15: SQLITE_ERROR',
  );
  await expect(db.prepare("SELECT ?").all()).rejects.toThrow(/D1_ERROR/);
  await expect(
    db.prepare("INSERT INTO posts (person_id, title) VALUES (9, 'x')").run(),
  ).rejects.toThrow(/FOREIGN KEY constraint failed/);
});

test("deletes what refers to a row, and searches text", async () => {
  await add("Ada").run();
  await db.exec("INSERT INTO posts (person_id, title) VALUES (1, 'Notes')");
  await db.exec("DELETE FROM people");
  expect(await db.prepare("SELECT count(*) AS n FROM posts").first("n")).toBe(0);
  await db.exec("INSERT INTO posts_search (title) VALUES ('On the analytical engine')");
  const found = db.prepare("SELECT title FROM posts_search WHERE posts_search MATCH ?");
  expect((await found.bind("engine").all()).results).toHaveLength(1);
});

test("runs statements line by line, and says how many", async () => {
  const { count } = await db.exec(
    "INSERT INTO people (name) VALUES ('Ada')\n\nINSERT INTO people (name) VALUES ('Grace')\n",
  );
  expect(count).toBe(2);
});

test("has sessions", async () => {
  const session = db.withSession("first-primary");
  await session.prepare("INSERT INTO people (name) VALUES ('Ada')").run();
  expect(await session.prepare("SELECT name FROM people").first("name")).toBe("Ada");
  expect(session.getBookmark()).toEqual(expect.any(String));
});

test("keeps nothing of a statement that fails", async () => {
  await env.DB.exec("CREATE TABLE names (name TEXT UNIQUE)");
  const insert = env.DB.prepare("INSERT OR FAIL INTO names VALUES ('a'), ('a')");
  await expect(insert.run()).rejects.toThrow("UNIQUE constraint failed");
  expect(await env.DB.prepare("SELECT count(*) AS n FROM names").first("n")).toBe(0);
});

test("refuses transactions of its own, and what is outside of the database", async () => {
  const run = (sql: string) => env.DB.prepare(sql).run();
  for (const sql of ["BEGIN", "/* now */ commit", "-- now\r\nCOMMIT", "SAVEPOINT a", "ROLLBACK"]) {
    await expect(run(sql), sql).rejects.toThrow("D1_ERROR: To execute a transaction, please use");
  }
  for (const sql of [
    "CREATE TEMP TABLE t (a)",
    "CREATE/**/TEMP TABLE t (a)",
    "CREATE TABLE temp.t (a)",
    'CREATE TABLE "temp"."t" (a)',
    "CREATE VIRTUAL TABLE temp.t USING fts5(a)",
    "ATTACH ':memory:' AS b",
  ])
    await expect(run(sql), sql).rejects.toThrow("D1_ERROR: not authorized: SQLITE_AUTH");
});

test.for([1, 2])("starts without the settings of another test, visit %i", async () => {
  await env.DB.exec("CREATE TABLE ages (age INTEGER CHECK (age > 0))");
  const insert = env.DB.prepare("INSERT INTO ages VALUES (-1)");
  await expect(insert.run()).rejects.toThrow("CHECK constraint failed");
  await env.DB.prepare("PRAGMA ignore_check_constraints = ON").run();
});

// A relational query of Drizzle gives every column of a row two of them.
test("takes 127 arguments of a function", async () => {
  const count = (n: number) =>
    db.prepare(`SELECT json_array_length(json_array(${Array(n).fill(1)})) AS n`).first("n");
  expect(await count(127)).toBe(127);
  await expect(count(128)).rejects.toThrow("too many arguments on function json_array");
});
