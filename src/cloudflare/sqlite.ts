import sqlite3InitModule, {
  type BindableValue,
  type Database,
  type PreparedStatement,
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
  /** Of every column, when `run` was asked for them. */
  origins?: (ColumnOrigin | null)[];
  /** What the statements wrote, while `watch(true)`. */
  writes: TableWrites[];
}

/** The column of a table that a column of a result is, whatever name the query gives it. */
export interface ColumnOrigin {
  table: string;
  column: string;
}

/** The rows of one table that a query wrote, those of its triggers and foreign keys included. */
export interface TableWrites {
  table: string;
  /** Without the generated columns that are not stored. */
  columns: string[];
  /** The first 100 of a statement. */
  rows: WrittenRow[];
  /** All of them, also the ones that are not in `rows`. */
  total: number;
}

/** A row before and after, with its values in the order of `columns`. */
export interface WrittenRow {
  type: "insert" | "update" | "delete";
  old: WrittenValue[] | null;
  new: WrittenValue[] | null;
}

export type WrittenValue = string | number | null | Uint8Array;

/** Of one table and one statement: more takes time, and nobody reads it. */
const maxRows = 100;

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
  /** While `watch(true)`: the function that SQLite calls before it writes a row. */
  #hook: number | undefined;
  /** What the statement that runs now wrote, by the address of the name of the table. */
  #written = new Map<number, { table: string; rows: WrittenRow[]; total: number }>();

  /** Runs every statement of `sql`; the rows are those of the last one. */
  run(sql: string, params: readonly unknown[] = [], withOrigins = false): Rows {
    const db = this.#db;
    const before = db.changes(true);
    let columns: string[] = [];
    let rows: Value[][] = [];
    let origins: Rows["origins"];
    const writes: TableWrites[] = [];
    const statements = split(sql);
    if (statements.length === 0) throw new Error("No SQL statements detected.");
    for (const [i, text] of statements.entries()) {
      refuse(text);
      this.#written.clear();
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
        if (withOrigins) origins = this.#originsOf(text, statement);
      } finally {
        statement.finalize();
      }
      // Now, as the next statement can change the columns.
      if (this.#written.size) writes.push(...this.#takeWrites());
    }
    const changes = Number(db.changes(true)) - Number(before);
    return { columns, rows, changes, origins, writes };
  }

  /** Whether `run` says what was written. Costs nothing while it does not. */
  watch(on: boolean): void {
    // A function of the memory of SQLite, and not of JavaScript: that gets the
    // names of the database and the table as text, for every row.
    if (on) this.#hook ??= wasm.installFunction("v(ppippjj)", this.#beforeWrite);
    setPreupdateHook(this.#db.pointer!, on ? this.#hook! : 0, 0);
    if (on || this.#hook === undefined) return;
    wasm.uninstallFunction(this.#hook);
    this.#hook = undefined;
  }

  // SQLite is halfway a statement here: an error that is thrown breaks the
  // database, and so does another query.
  #beforeWrite = (_: number, db: number, operation: number, _name: number, name: number): void => {
    try {
      let written = this.#written.get(name);
      if (!written) {
        written = { table: wasm.cstrToJs(name)!, rows: [], total: 0 };
        this.#written.set(name, written);
      }
      if (++written.total > maxRows) return;
      const isInsert = operation === capi.SQLITE_INSERT;
      const isDelete = operation === capi.SQLITE_DELETE;
      written.rows.push({
        type: isInsert ? "insert" : isDelete ? "delete" : "update",
        old: isInsert ? null : valuesOf(db, capi.sqlite3_preupdate_old),
        new: isDelete ? null : valuesOf(db, capi.sqlite3_preupdate_new),
      });
    } catch {
      // No memory for a value: the row is in `total`, and not in `rows`.
    }
  };

  /** Not of a table that is dropped, or one in which a virtual table keeps its own things. */
  #takeWrites(): TableWrites[] {
    const written = [...this.#written.values()];
    this.#written.clear();
    return written.flatMap(({ table, rows, total }) => {
      // Not `pragma_table_list()`: an app can have a table with that name.
      const name = `"${table.replaceAll('"', '""')}"`;
      if (this.#db.selectObject(`PRAGMA main.table_list(${name})`)?.type !== "table") return [];
      const columns = this.#db
        .selectObjects(`PRAGMA main.table_xinfo(${name})`)
        .filter(({ hidden }) => hidden !== 2);
      const stored = (values: WrittenValue[] | null) =>
        values && columns.map(({ cid }) => values[cid as number]!);
      return {
        table,
        columns: columns.map(({ name }) => name as string),
        rows: rows.map((row) => ({ ...row, old: stored(row.old), new: stored(row.new) })),
        total,
      };
    });
  }

  /**
   * `null` for an expression, and for a function like `json_each()`, whose values
   * are of another column. Also for every column when rows can come from more than
   * one `SELECT`: SQLite then has the origin of only one of them.
   */
  #originsOf(sql: string, { pointer, columnCount }: PreparedStatement): Rows["origins"] {
    const schema = this.#db.selectArrays("SELECT type, name, sql FROM sqlite_schema") as string[][];
    const tables = new Set(schema.flatMap(([type, name]) => (type === "table" ? name! : [])));
    const views = schema.filter(([type]) => type === "view");
    // The query, the views that it names, and those that they name.
    const texts = new Set([sql]);
    for (const text of texts) {
      for (const [, name, view] of views) if (bare(text).includes(bare(name!))) texts.add(view!);
    }
    const isCompound = [...texts].some(
      (text) =>
        /\b(UNION|INTERSECT|EXCEPT)\b/i.test(text) ||
        // Rows of `VALUES`, and not the ones that an `INSERT` writes.
        (/\bVALUES\b/i.test(text) && /\bSELECT\b|\bRETURNING\b[^]*\bVALUES\b/i.test(text)),
    );
    return Array.from({ length: columnCount }, (_, i) => {
      const table = capi.sqlite3_column_table_name(pointer!, i);
      const column = capi.sqlite3_column_origin_name(pointer!, i);
      return isCompound || !tables.has(table!) || !column ? null : { table: table!, column };
    });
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
      this.#db.exec(`${keep ? "" : `ROLLBACK TO ${name}; `}RELEASE ${name}`);
      // Not when that throws, for a deferred foreign key: it is still open then.
      this.#savepoints--;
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
    // The hook is of a connection.
    if (this.#hook !== undefined) this.watch(true);
  }
}

// Its type has no third argument, and no function of the memory of SQLite.
const setPreupdateHook = capi.sqlite3_preupdate_hook as unknown as (
  db: number,
  hook: number,
  context: number,
) => void;

/** The values of the row that SQLite is about to write. */
function valuesOf(db: number, read: typeof capi.sqlite3_preupdate_old): WrittenValue[] {
  const stack = wasm.pstack.pointer;
  try {
    const at = wasm.pstack.allocPtr() as number;
    return Array.from({ length: capi.sqlite3_preupdate_count(db) }, (_, i) => {
      // A generated column that is not stored has no value here.
      if (read(db, i, at)) return null;
      const pointer = wasm.peekPtr(at) as number;
      const value = capi.sqlite3_value_to_js(pointer, false);
      if (typeof value === "bigint") return Number(value);
      // It has `null` for a blob without bytes as well.
      const isEmpty = value === null && capi.sqlite3_value_type(pointer) === capi.SQLITE_BLOB;
      return isEmpty ? new Uint8Array() : (value as WrittenValue);
    });
  } finally {
    wasm.pstack.restore(stack);
  }
}

/** To find a name in a query, however it is quoted there. For SQLite only A to Z have a case. */
const bare = (text: string) =>
  text.replace(/["'`[\]]/g, "").replace(/[A-Z]/g, (letter) => letter.toLowerCase());

// What workerd does not let a query do: start a transaction of its own, or
// make what is not in the database, and so would stay after `reset()`.
const comments = /--[^\n]*|\/\*[\s\S]*?(\*\/|$)/g;
const ofTransaction = /^(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i;
const outside =
  /^((AT|DE)TACH\b|CREATE\s+TEMP(ORARY)?\b|CREATE\s+(\w+\s+)+["'`[]?temp["'`\]]?\s*\.)/i;

function refuse(sql: string): void {
  const statement = sql.replace(comments, " ").trim();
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

const isComment = (sql: string) => /^[\s;]*$/.test(sql.replace(comments, ""));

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
