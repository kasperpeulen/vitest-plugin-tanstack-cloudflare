import { Sqlite, toWorkerdError, type Rows, type TableWrites } from "./sqlite.ts";

// D1's API over SQLite in the page, after workerd's own client
// (cloudflare-internal:d1-api) and Miniflare's database. The conformance tests
// (test/conformance) run on this and on workerd.

type Param = string | number | null | number[];
type Query = {
  sql: string;
  params: Param[];
  /** Also says of which column of which table every column of the result is. */
  origins?: boolean;
};
/** Gets what every query of one transaction wrote, in the order of the queries. */
export type WriteWatcher = (writes: TableWrites[][]) => void;

export class D1Database {
  readonly #sqlite = new Sqlite();
  #writes = 0;
  readonly #watchers = new Set<WriteWatcher>();

  /** For the plugin: runs the migrations, and has `reset()` go back to here. */
  migrate(migrations: string[]): void {
    for (const migration of migrations) this.#sqlite.run(migration);
    this.#sqlite.save();
  }

  /** For the plugin: every test starts with this database. */
  save(): void {
    this.#sqlite.save();
  }

  restore(): void {
    this.#sqlite.restore();
  }

  reset(): void {
    this.#sqlite.reset();
    this.#writes = 0;
  }

  prepare(sql: string): D1PreparedStatement {
    return new D1PreparedStatement(this, sql);
  }

  async batch(statements: D1PreparedStatement[]) {
    return this.query(statements.map(({ statement, params }) => ({ sql: statement, params }))).map(
      withObjects,
    );
  }

  async exec(query: string) {
    const lines = query.split("\n").filter((line) => line.trim());
    const results = this.query(
      lines.map((sql) => ({ sql, params: [] })),
      (message) => `D1_EXEC_ERROR: Error in line 1: ${lines[0]}: ${message}`,
    );
    return {
      count: results.length,
      duration: results.reduce((sum, { meta }) => sum + meta.duration, 0),
    };
  }

  withSession(constraintOrBookmark?: string): D1DatabaseSession {
    return new D1DatabaseSession(this, constraintOrBookmark?.trim() || "first-unconstrained");
  }

  async dump(): Promise<never> {
    throw new Error("D1_DUMP_ERROR: Status + 404");
  }

  /** For a session: where in the history of the database it is. */
  bookmark(): string {
    const hex = (value: number, length: number) => value.toString(16).padStart(length, "0");
    return `${hex(this.#writes, 8)}-${hex(0, 8)}-${hex(0, 8)}-${hex(0, 32)}`;
  }

  /**
   * Calls `watcher` with the rows that were written, once they are committed and
   * before `query()` returns: never for a transaction that is rolled back. It
   * goes on after `reset()`, until the function that this returns is called.
   */
  watch(watcher: WriteWatcher): () => void {
    this.#watchers.add(watcher);
    this.#sqlite.watch(true);
    return () => {
      this.#watchers.delete(watcher);
      if (!this.#watchers.size) this.#sqlite.watch(false);
    };
  }

  /** Runs the queries in one transaction, as D1 does with every request. */
  query(queries: Query[], describe = (message: string) => `D1_ERROR: ${message}`) {
    const writes: TableWrites[][] = [];
    let results;
    try {
      results = this.#sqlite.transaction(() => queries.map((query) => this.#run(query, writes)));
    } catch (error) {
      const { message } = toWorkerdError(error);
      throw new Error(describe(message), { cause: new Error(message) });
    }
    if (writes.some((tables) => tables.length)) this.#tell(writes);
    return results;
  }

  #tell(writes: TableWrites[][]): void {
    for (const watcher of this.#watchers) {
      try {
        watcher(writes);
      } catch (error) {
        // As with a listener of an event: the query itself went well.
        reportError(error);
      }
    }
  }

  #run({ sql, params, origins: withOrigins }: Query, written: TableWrites[][]) {
    const lastRowId = this.#sqlite.lastRowId;
    const start = performance.now();
    const { columns, rows, changes, origins, writes } = this.#sqlite.run(
      sql,
      params.map((param) => (Array.isArray(param) ? new Uint8Array(param) : param)),
      withOrigins,
    );
    written.push(writes);
    const duration = performance.now() - start;
    const last_row_id = this.#sqlite.lastRowId;
    const changed_db = changes > 0 || last_row_id !== lastRowId;
    if (changed_db) this.#writes++;
    return {
      success: true as const,
      meta: {
        served_by: "vitest-plugin-tanstack-cloudflare",
        served_by_primary: true,
        total_attempts: 1,
        timings: { sql_duration_ms: duration },
        duration,
        changes,
        last_row_id,
        changed_db,
        size_after: changed_db ? this.#size(true) : this.#size(false),
        // What a deployment bills. SQLite in WebAssembly does not count what it scans.
        rows_read: rows.length,
        rows_written: changes,
      },
      results: {
        columns,
        rows: rows.map((row) =>
          row.map((value) =>
            value instanceof ArrayBuffer ? Array.from(new Uint8Array(value)) : value,
          ),
        ),
        ...(origins && { origins }),
      },
    };
  }

  #lastSize = 0;
  #size(changed: boolean): number {
    if (changed || !this.#lastSize) this.#lastSize = this.#sqlite.size;
    return this.#lastSize;
  }
}

type Result = ReturnType<D1Database["query"]>[number];
type Session = Pick<D1Database, "query">;

function withObjects({ results, ...result }: Result) {
  const { columns, rows } = results as Pick<Rows, "columns"> & { rows: unknown[][] };
  return {
    ...result,
    results: rows.map((row) => Object.fromEntries(row.map((cell, i) => [columns[i]!, cell]))),
  };
}

export class D1PreparedStatement {
  readonly #session: Session;
  readonly statement: string;
  readonly params: Param[];

  constructor(session: Session, statement: string, params: Param[] = []) {
    this.#session = session;
    this.statement = statement;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new D1PreparedStatement(this.#session, this.statement, values.map(toParam));
  }

  #query(): Result {
    return this.#session.query([{ sql: this.statement, params: this.params }])[0]!;
  }

  async first(column?: string): Promise<unknown> {
    const row = withObjects(this.#query()).results[0];
    if (!row) return null;
    if (column === undefined) return row;
    if (row[column] === undefined) {
      throw new Error(`D1_COLUMN_NOTFOUND: Column not found (${column})`, {
        cause: new Error("Column not found"),
      });
    }
    return row[column];
  }

  async run() {
    return withObjects(this.#query());
  }

  async all() {
    return withObjects(this.#query());
  }

  async raw(options?: { columnNames?: boolean }): Promise<unknown[][]> {
    const { columns, rows } = this.#query().results;
    return options?.columnNames ? [columns, ...rows] : rows;
  }
}

function toParam(value: unknown): Param {
  const type = typeof value;
  if (value === null || type === "number" || type === "string") return value as Param;
  if (type === "boolean") return value ? 1 : 0;
  if (value instanceof ArrayBuffer) return Array.from(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) return Array.from(value as Uint8Array);
  if (
    Array.isArray(value) &&
    value.every((byte) => typeof byte === "number" && byte >= 0 && byte < 256)
  ) {
    return value as number[];
  }
  const message = `Type '${type}' not supported for value '${String(value)}'`;
  throw new Error(`D1_TYPE_ERROR: ${message}`, { cause: new Error(message) });
}

/** A session of the Sessions API. There is one database and no replica: only its bookmark is its own. */
export class D1DatabaseSession {
  readonly #db: D1Database;
  #bookmark: string | null;

  constructor(db: D1Database, constraintOrBookmark: string) {
    this.#db = db;
    this.#bookmark = constraintOrBookmark.startsWith("first-") ? null : constraintOrBookmark;
  }

  query(queries: Query[]) {
    const results = this.#db.query(queries);
    const bookmark = this.#db.bookmark();
    if (this.#bookmark === null || this.#bookmark < bookmark) this.#bookmark = bookmark;
    return results;
  }

  prepare(sql: string): D1PreparedStatement {
    return new D1PreparedStatement(this, sql);
  }

  async batch(statements: D1PreparedStatement[]) {
    return this.query(statements.map(({ statement, params }) => ({ sql: statement, params }))).map(
      withObjects,
    );
  }

  getBookmark(): string | null {
    return this.#bookmark;
  }
}
