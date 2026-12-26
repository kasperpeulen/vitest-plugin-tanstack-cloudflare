// @ts-expect-error: its types are of a Worker, and those here of a browser.
import { env } from "cloudflare:workers";
import { expect, onTestFinished, test, vi } from "vitest";
import {
  cleanup,
  type LocalD1Database,
  type TableWrites,
} from "vitest-plugin-tanstack-cloudflare/test";

const db = env.DB as LocalD1Database;
const run = (...queries: string[]) => db.query(queries.map((sql) => ({ sql, params: [] })));

/** What is written from now on, by transaction. */
function watch() {
  const seen: TableWrites[][][] = [];
  const stop = db.watch((writes) => seen.push(writes));
  onTestFinished(stop);
  return { seen, stop };
}

const people = { table: "people", columns: ["id", "name", "photo"] };
const posts = { table: "posts", columns: ["id", "person_id", "title"] };
const inserted = (...values: unknown[]) => ({ type: "insert", old: null, new: values });
const deleted = (...values: unknown[]) => ({ type: "delete", old: values, new: null });

test("watches the rows that a query inserts, updates and deletes", async () => {
  const { seen } = watch();
  const photo = new Uint8Array([1, 2]);
  await env.DB.prepare("INSERT INTO people (name, photo) VALUES (?, ?)").bind("Ada", photo).run();
  await env.DB.prepare("UPDATE people SET name = 'Grace'").run();
  await env.DB.prepare("SELECT * FROM people").all();
  await env.DB.prepare("DELETE FROM people").run();
  expect(seen).toEqual([
    [[{ ...people, total: 1, rows: [inserted(1, "Ada", photo)] }]],
    [
      [
        {
          ...people,
          total: 1,
          rows: [{ type: "update", old: [1, "Ada", photo], new: [1, "Grace", photo] }],
        },
      ],
    ],
    [[{ ...people, total: 1, rows: [deleted(1, "Grace", photo)] }]],
  ]);
});

test("watches what triggers, foreign keys and REPLACE write", () => {
  run(
    "CREATE TABLE log (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT)",
    "CREATE TRIGGER logs AFTER INSERT ON posts BEGIN INSERT INTO log (title) VALUES (new.title); END",
    "INSERT INTO people (name) VALUES ('Ada')",
  );
  const { seen } = watch();
  run("INSERT INTO posts (person_id, title) VALUES (1, 'Notes')");
  run("INSERT OR REPLACE INTO people (id, name) VALUES (2, 'Ada')");
  const log = { table: "log", columns: ["id", "title"] };
  expect(seen).toEqual([
    [
      [
        { ...posts, total: 1, rows: [inserted(1, 1, "Notes")] },
        { ...log, total: 1, rows: [inserted(1, "Notes")] },
      ],
    ],
    [
      expect.toSatisfy(
        (tables: TableWrites[]) => tables.length === 2,
        "the person that is replaced, and their post",
      ),
    ],
  ]);
  const [replaced] = seen[1]!;
  expect(replaced).toContainEqual({
    ...people,
    total: 2,
    rows: [deleted(1, "Ada", null), inserted(2, "Ada", null)],
  });
  expect(replaced).toContainEqual({ ...posts, total: 1, rows: [deleted(1, 1, "Notes")] });
});

test("has what every query of a batch wrote, once it is committed", () => {
  const { seen } = watch();
  run(
    "INSERT INTO people (name) VALUES ('Ada')",
    "SELECT 1",
    "INSERT INTO people (name) VALUES ('Grace')",
  );
  expect(seen).toEqual([
    [
      [{ ...people, total: 1, rows: [inserted(1, "Ada", null)] }],
      [],
      [{ ...people, total: 1, rows: [inserted(2, "Grace", null)] }],
    ],
  ]);
});

test("has nothing of a transaction that is rolled back", () => {
  const { seen } = watch();
  const add = "INSERT INTO people (name) VALUES ('Ada')";
  expect(() => run(add, add)).toThrow("UNIQUE constraint failed");
  expect(() => run("INSERT OR FAIL INTO people (name) VALUES ('Ada'), ('Ada')")).toThrow("UNIQUE");
  // This one fails when it is committed.
  const orphan = "INSERT INTO posts (person_id, title) VALUES (9, 'Notes')";
  expect(() => run("PRAGMA defer_foreign_keys = ON", orphan)).toThrow("FOREIGN KEY");
  expect(seen).toEqual([]);
  run(add);
  expect(seen).toEqual([[[{ ...people, total: 1, rows: [inserted(1, "Ada", null)] }]]]);
});

test("goes on after a reset, until it is stopped", async () => {
  const { seen, stop } = watch();
  const add = "INSERT INTO people (name) VALUES ('Ada')";
  run(add);
  await cleanup();
  await cleanup();
  run(add);
  expect(seen).toHaveLength(2);
  expect(seen[1]).toEqual(seen[0]);
  stop();
  run("DELETE FROM people");
  await cleanup();
  run(add);
  expect(seen).toHaveLength(2);
});

test("keeps the first 100 rows of a table for each statement, and counts them all", () => {
  const { seen } = watch();
  const [result] = run(
    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) INSERT INTO people (name) SELECT 'Reader ' || i FROM n",
  );
  expect(result!.meta.changes).toBe(5000);
  const [[[written]]] = seen as [[[TableWrites]]];
  expect(written.total).toBe(5000);
  expect(written.rows).toHaveLength(100);
  expect(written.rows[99]).toEqual(inserted(100, "Reader 100", null));
});

test("has the columns as they were at that statement, and none that is not stored", () => {
  const { seen } = watch();
  run(
    "CREATE TABLE prices (cents INT, euros AS (cents / 100), label TEXT AS (cents || ' ct') STORED, note TEXT)",
    "INSERT INTO prices (cents, note) VALUES (250, 'Tea')",
    "ALTER TABLE prices RENAME COLUMN note TO title",
    "UPDATE prices SET title = 'Coffee'",
    "DROP TABLE prices",
  );
  const prices = (name: string) => ({
    table: "prices",
    columns: ["cents", "label", name],
    total: 1,
  });
  const tea = [250, "250 ct", "Tea"];
  expect(seen).toEqual([
    [
      [],
      [{ ...prices("note"), rows: [inserted(...tea)] }],
      [],
      [
        {
          ...prices("title"),
          rows: [{ type: "update", old: tea, new: [250, "250 ct", "Coffee"] }],
        },
      ],
      [],
    ],
  ]);
});

test("leaves out what a search index keeps for itself", () => {
  const { seen } = watch();
  run("INSERT INTO posts_search (title) VALUES ('On the analytical engine')");
  expect(seen).toEqual([]);
});

test("a watcher that throws does not fail the query, or the next watcher", () => {
  const report = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
  onTestFinished(() => report.mockRestore());
  const error = new Error("of the watcher");
  onTestFinished(
    db.watch(() => {
      throw error;
    }),
  );
  const { seen } = watch();
  expect(run("INSERT INTO people (name) VALUES ('Ada')")[0]!.success).toBe(true);
  expect(report).toHaveBeenCalledExactlyOnceWith(error);
  expect(seen).toHaveLength(1);
});

const originsOf = (sql: string) =>
  db
    .query([{ sql, params: [], origins: true }])[0]!
    .results.origins!.map((origin) => origin && `${origin.table}.${origin.column}`);

test("says of which column every column of a result is", () => {
  run(
    "CREATE TABLE session (id INTEGER PRIMARY KEY, token TEXT)",
    "CREATE VIEW keys AS SELECT token AS k FROM session",
  );
  expect(originsOf("SELECT token AS t, p.name AS token FROM session, people p")).toEqual([
    "session.token",
    "people.name",
  ]);
  expect(originsOf("SELECT * FROM (SELECT token AS a FROM session)")).toEqual(["session.token"]);
  expect(originsOf("WITH c AS (SELECT token AS a FROM session) SELECT a AS b FROM c")).toEqual([
    "session.token",
  ]);
  expect(originsOf("SELECT k AS name FROM keys")).toEqual(["session.token"]);
  expect(originsOf("INSERT INTO session (token) VALUES ('x') RETURNING id, token AS t")).toEqual([
    "session.id",
    "session.token",
  ]);
  expect(originsOf("SELECT upper(token) AS name, 1 AS one FROM session")).toEqual([null, null]);
  expect(originsOf("DELETE FROM session")).toEqual([]);
  expect(run("SELECT token FROM session")[0]!.results).not.toHaveProperty("origins");
});

test("does not say it of rows that can be of more than one SELECT", () => {
  run(
    "CREATE TABLE session (id INTEGER PRIMARY KEY, token TEXT)",
    "CREATE VIEW both AS SELECT name FROM people UNION ALL SELECT token FROM session",
    "CREATE VIEW Outer AS SELECT name AS n FROM both",
  );
  // For SQLite these are all `people.name`, or all `session.token`.
  for (const sql of [
    "SELECT name FROM people UNION SELECT token FROM session",
    "SELECT * FROM both",
    'SELECT n FROM "outer"',
    "SELECT * FROM (VALUES ((SELECT name FROM people)), ((SELECT token FROM session)))",
  ]) {
    expect(originsOf(sql), sql).toEqual([null]);
  }
});
