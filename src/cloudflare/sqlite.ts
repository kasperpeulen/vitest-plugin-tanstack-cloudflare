import sqlite3InitModule, {
  type BindableValue,
  type Database,
  type Sqlite3Static,
} from "@sqlite.org/sqlite-wasm";
import { sharedModule } from "./shared-wasm.ts";
import wasmUrl from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url";

// SQLite in the page, in memory, as D1 and Durable Objects have it: the same
// engine, with their limits. Every call is synchronous.

const shared = await sharedModule(new URL(wasmUrl, globalThis.location.href).href);
type InstantiateWasm = (
  imports: WebAssembly.Imports,
  done: (instance: WebAssembly.Instance) => void,
) => void;
const init = sqlite3InitModule as (options?: {
  instantiateWasm: InstantiateWasm;
}) => Promise<Sqlite3Static>;
// Without options, SQLite fetches and compiles its own.
export const sqlite3: Sqlite3Static = shared
  ? await init({
      instantiateWasm: (imports, done) => done(new WebAssembly.Instance(shared, imports)),
    }).catch(() => init())
  : await init();
const { capi, wasm } = sqlite3;

// https://github.com/cloudflare/workerd/blob/main/src/workerd/util/sqlite.c++
const limits = [
  [capi.SQLITE_LIMIT_LENGTH, 2_200_000],
  [capi.SQLITE_LIMIT_SQL_LENGTH, 100_000],
  [capi.SQLITE_LIMIT_COLUMN, 100],
  [capi.SQLITE_LIMIT_EXPR_DEPTH, 100],
  [capi.SQLITE_LIMIT_COMPOUND_SELECT, 5],
  [capi.SQLITE_LIMIT_FUNCTION_ARG, 127],
  [capi.SQLITE_LIMIT_LIKE_PATTERN_LENGTH, 50],
  [capi.SQLITE_LIMIT_VARIABLE_NUMBER, 100],
  [capi.SQLITE_LIMIT_TRIGGER_DEPTH, 10],
] as const;

export type Value = string | number | null | ArrayBuffer;

export interface Rows {
  columns: string[];
  rows: Value[][];
  /** Rows that the statement inserted, updated or deleted, those of its triggers included. */
  changes: number;
}

function open(): Database {
  const db = new sqlite3.oo1.DB(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const [id, value] of limits) capi.sqlite3_limit(db.pointer!, id, value);
  return db;
}

export class Sqlite {
  #db = open();
  /** The database as `reset()` puts it back: a copy in the memory of SQLite, and its size. */
  #snapshot: { pointer: number; size: number } | undefined;
  #first: { pointer: number; size: number } | undefined;
  #savepoints = 0;

  /** Runs every statement of `sql`; the rows are those of the last one. */
  run(sql: string, params: readonly unknown[] = []): Rows {
    const db = this.#db;
    const before = db.changes(true);
    let columns: string[] = [];
    let rows: Value[][] = [];
    const statements = split(sql);
    if (statements.length === 0) throw new Error("No SQL statements detected.");
    for (const [i, text] of statements.entries()) {
      refuse(text);
      const statement = prepare(db, text);
      try {
        const bound = i === statements.length - 1 ? params : [];
        if (bound.length !== statement.parameterCount) {
          throw new Error(`Wrong number of parameter bindings for SQL query.`);
        }
        if (bound.length) statement.bind(bound as BindableValue[]);
        columns = statement.columnCount ? statement.getColumnNames() : [];
        rows = [];
        while (statement.step()) rows.push(statement.get([]).map(fromSqlite));
      } finally {
        statement.finalize();
      }
    }
    return { columns, rows, changes: Number(db.changes(true)) - Number(before) };
  }

  /** All of `run`, or nothing of it when it throws. */
  transaction<T>(run: () => T): T {
    const end = this.begin();
    try {
      const result = run();
      end(true);
      return result;
    } catch (error) {
      end(false);
      throw error;
    }
  }

  /** Starts a transaction, and returns what ends it: keeps what was written since, or does not. */
  begin(): (keep: boolean) => void {
    const name = `t${this.#savepoints++}`;
    this.#db.exec(`SAVEPOINT ${name}`);
    return (keep) => {
      this.#savepoints--;
      this.#db.exec(`${keep ? "" : `ROLLBACK TO ${name}; `}RELEASE ${name}`);
    };
  }

  get lastRowId(): number {
    return Number(capi.sqlite3_last_insert_rowid(this.#db.pointer!));
  }

  get size(): number {
    return Number(
      this.#db.selectValue(
        "SELECT page_count * page_size FROM pragma_page_count, pragma_page_size",
      ),
    );
  }

  /** For a database that is dropped: SQLite does not know when nothing uses it. */
  close(): void {
    this.#db.close();
  }

  /** `reset()` goes back to the database as it is now. */
  save(): void {
    if (this.#snapshot && this.#snapshot !== this.#first) wasm.dealloc(this.#snapshot.pointer);
    const bytes = capi.sqlite3_js_db_export(this.#db.pointer!);
    const pointer = wasm.alloc(bytes.length);
    wasm.heap8u().set(bytes, pointer);
    this.#snapshot = { pointer, size: bytes.length };
    this.#first ??= this.#snapshot;
  }

  /** `reset()` goes back to the database of the first `save()`. */
  restore(): void {
    if (this.#snapshot === this.#first) return;
    wasm.dealloc(this.#snapshot!.pointer);
    this.#snapshot = this.#first;
  }

  /** The database of the last `save()`: a copy of its bytes, however much was written since. */
  reset(): void {
    if (!this.#snapshot) return;
    const { pointer, size } = this.#snapshot;
    const copy = wasm.alloc(size);
    wasm.heap8u().copyWithin(copy, pointer, pointer + size);
    const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
    // A connection of its own: a `PRAGMA` of a test is a setting of that.
    this.#db.close();
    this.#db = open();
    this.#db.checkRc(capi.sqlite3_deserialize(this.#db.pointer!, "main", copy, size, size, flags));
  }
}

// What workerd does not let a query do: start a transaction of its own, or
// make what is not in the database, and so would stay after `reset()`.
const leading = /^(\s|--.*\n|\/\*[\s\S]*?\*\/)+/;
const ofTransaction = /^(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i;
const outside =
  /^((AT|DE)TACH\b|CREATE\s+TEMP(ORARY)?\b|CREATE\s+(\w+\s+)+["'`[]?temp["'`\]]?\s*\.)/i;

function refuse(sql: string): void {
  const statement = sql.replace(leading, "");
  if (outside.test(statement)) throw new Error("not authorized: SQLITE_AUTH");
  if (!ofTransaction.test(statement)) return;
  throw new Error(
    "To execute a transaction, please use the state.storage.transaction() or state.storage.transactionSync() APIs instead of the SQL BEGIN TRANSACTION or SAVEPOINT statements. The JavaScript API is safer because it will automatically roll back on exceptions, and because it interacts correctly with Durable Objects' automatic atomic write coalescing.",
  );
}

/** The statements of `sql`. SQLite says where each ends: a trigger has a `;` in it. */
function split(sql: string): string[] {
  const single = sql.trim();
  if (!single) return [];
  // Most queries are one statement: no `;`, but for one at the end.
  const end = single.indexOf(";");
  if (end === -1 || end === single.length - 1) return isComment(single) ? [] : [single];
  const statements: string[] = [];
  let rest = "";
  for (const part of single.split(/(?<=;)/)) {
    rest += part;
    if (capi.sqlite3_complete(rest)) {
      if (!isComment(rest)) statements.push(rest);
      rest = "";
    }
  }
  if (rest.trim() && !isComment(rest)) statements.push(rest);
  return statements;
}

const isComment = (sql: string) =>
  /^[\s;]*$/.test(sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""));

function prepare(db: Database, sql: string) {
  try {
    return db.prepare(sql);
  } catch (error) {
    // -1 for an error that is not at one place.
    throw toWorkerdError(error, capi.sqlite3_error_offset(db.pointer!));
  }
}

function fromSqlite(value: unknown): Value {
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Uint8Array) return value.slice().buffer;
  return value as Value;
}

/** SQLite's error with the text that workerd gives it: `UNIQUE constraint failed: a.b: SQLITE_CONSTRAINT`. */
export function toWorkerdError(error: unknown, offset = -1): Error {
  if (!(error instanceof sqlite3.SQLite3Error)) return error as Error;
  const code = error.resultCode;
  const message = error.message.replace(/^.*?sqlite3 result code \d+: /, "");
  const primary = capi.sqlite3_js_rc_str(code & 0xff);
  const extended = capi.sqlite3_js_rc_str(code);
  const suffix = extended && extended !== primary ? ` (extended: ${extended})` : "";
  const at = offset < 0 ? "" : ` at offset ${offset}`;
  return new Error(`${message}${at}: ${primary}${suffix}`);
}
