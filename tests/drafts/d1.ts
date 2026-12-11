// The drafts database in tests: a D1 stand-in on Node's built-in SQLite, made fresh from
// migrations-drafts/ with foreign keys on and the environment marker stamped 'preview'.
// Spec: docs/drafts/DATA-AND-API.md sections 4, 5, 11 and 12. It never imports tests/calendar/d1.ts.
//
// It keeps the D1 rules the drafts server leans on, so SQL that passes here behaves the same
// on Cloudflare. batch() runs in one transaction, answers rows for the statements that return
// them, and rolls everything back when one statement fails. Whole numbers bind as integers
// (Node's SQLite alone would bind 5 as 5.0), true and false as 1 and 0, and undefined,
// objects and BigInt are refused at bind(). A statement holds one SQL statement of at most
// 100 KB and takes exactly one value per parameter, 100 at most. Errors read
// "D1_ERROR: <SQLite message>: <code>", as D1 words them.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { D1Statement } from '../../src/server/where-we-play/env.ts';

const MIGRATIONS = new URL('../../migrations-drafts/', import.meta.url);

/** D1's limits on one statement (Cloudflare's D1 limits page). */
const MAX_VALUES = 100;
const MAX_SQL_BYTES = 100_000;

/** A value in the form Node's SQLite binds it. */
type SqlValue = null | number | bigint | string | Uint8Array;

/** What a statement runs: its SQL and its values, already in SQLite's form. */
type Plan = { sql: string; values: SqlValue[] };

/** What one statement changed, as D1's meta reports it. */
export type D1Meta = { changes: number; last_row_id: number };

/** What D1 answers for one statement: the rows it returned (none for a plain write) and what it changed. */
export type D1Answer = { results: Record<string, unknown>[]; success: true; meta: D1Meta };

/** A prepared statement, as D1 has it: bind() makes a new one, and nothing runs until first, all, run or batch. */
export type DraftsStatement = {
  bind(...values: unknown[]): DraftsStatement;
  /** The first row, or null when there is none. */
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: true; meta: D1Meta }>;
  /** The same answer as all(), as on D1: rows included when the statement returns them. */
  run<T = Record<string, unknown>>(): Promise<{ results: T[]; success: true; meta: D1Meta }>;
};

/** The drafts stand-in: the D1 face the server sees (prepare and batch), plus raw access for tests. */
export type DraftsTestDb = {
  prepare(sql: string): DraftsStatement;
  /** One transaction: every statement lands, or none does. Each answer carries its rows. */
  batch(statements: D1Statement[]): Promise<D1Answer[]>;
  /** The SQLite database underneath, for setup and for checking rows directly. */
  raw: DatabaseSync;
  /** Runs SQL that may hold several statements, outside the D1 rules. For setup only. */
  exec(sql: string): void;
  /** Rows as plain objects: raw rows have a null prototype, which assert.deepEqual refuses. */
  rows(sql: string, ...values: unknown[]): Record<string, unknown>[];
  /** Every row of every table, by table name, each table in rowid order: compare two to show nothing changed. */
  dump(): Record<string, Record<string, unknown>[]>;
};

export type DraftsDbOptions = {
  /** The environment marker to stamp: 'preview' when left out; null leaves draft_meta empty. */
  marker?: string | null;
  /** True for a database with no tables at all, as when DRAFTS_DB is bound before the migration runs. */
  empty?: boolean;
};

/** Every statement the stand-in made, with what it runs. Any stand-in's batch() can run any of them, as on D1. */
const PLANS = new WeakMap<object, Plan>();

let migrationFiles: string[] | null = null;

/** The text of each migration file, in name order, read once per test process. */
function migrations(): string[] {
  migrationFiles ??= readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFileSync(new URL(name, MIGRATIONS), 'utf8'));
  return migrationFiles;
}

const plain = (row: unknown): Record<string, unknown> => ({ ...(row as object) });

/** Text for an error message, even for a value that cannot become text by itself. */
function shown(value: unknown): string {
  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/**
 * A value as D1 binds it: true and false as 1 and 0, whole numbers as integers, and bytes
 * (an ArrayBuffer, a view of one, or an array of numbers from 0 to 255) as a blob.
 * D1 refuses anything else when it is bound, with this message.
 */
function toSql(value: unknown): SqlValue {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 1n : 0n;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value) && value.every((b) => Number.isInteger(b) && b >= 0 && b < 256)) return Uint8Array.from(value);
  throw new Error(`D1_TYPE_ERROR: Type '${typeof value}' not supported for value '${shown(value)}'`);
}

/** The index just past the first `close` at or after `from`, or the end of the text when there is none. */
function after(sql: string, close: string, from: number): number {
  const at = sql.indexOf(close, from);
  return at < 0 ? sql.length : at + close.length;
}

/** The index just past a quoted run that opens at `start`. A doubled quote stays inside the run. */
function afterQuote(sql: string, start: number): number {
  const quote = sql[start];
  let at = sql.indexOf(quote, start + 1);
  // Each pass moves at least two characters on, or stops, so the loop ends.
  while (at >= 0 && sql[at + 1] === quote) at = sql.indexOf(quote, at + 2);
  return at < 0 ? sql.length : at + 1;
}

const scans = new Map<string, { parameters: number; statements: number }>();

/**
 * Reads SQL the way SQLite counts it: `parameters` is the number of values it takes (its
 * largest ?NNN, where each bare ? takes the number after the largest so far), and `statements`
 * is how many statements it holds. Quoted text, quoted names and comments are skipped, so a
 * ? inside them is not a parameter and a semicolon on its own ends nothing.
 */
export function scanSql(sql: string): { parameters: number; statements: number } {
  const known = scans.get(sql);
  if (known) return known;
  let parameters = 0;
  let statements = 0;
  let open = false;
  let i = 0;
  // Each pass moves i forward by at least one character, so the loop ends.
  while (i < sql.length) {
    const c = sql[i];
    let next = i + 1;
    if (c === '-' && sql[i + 1] === '-') next = after(sql, '\n', i + 2);
    else if (c === '/' && sql[i + 1] === '*') next = after(sql, '*/', i + 2);
    else if (c === ';') open = false;
    else if (!' \t\n\r\f'.includes(c)) {
      if (!open) statements += 1;
      open = true;
      if (c === "'" || c === '"' || c === '`') next = afterQuote(sql, i);
      else if (c === '[') next = after(sql, ']', i + 1);
      else if (c === '?') {
        while (next < sql.length && sql[next] >= '0' && sql[next] <= '9') next += 1;
        parameters = next > i + 1 ? Math.max(parameters, Number(sql.slice(i + 1, next))) : parameters + 1;
      }
    }
    i = next;
  }
  const found = { parameters, statements };
  scans.set(sql, found);
  return found;
}

/** D1's own refusals for one statement, checked before SQLite sees it. */
function checkPlan({ sql, values }: Plan): void {
  if (sql.length * 3 > MAX_SQL_BYTES && new TextEncoder().encode(sql).length > MAX_SQL_BYTES) {
    throw new Error(`D1_ERROR: statement too long, over ${MAX_SQL_BYTES} bytes: SQLITE_TOOBIG`);
  }
  const { parameters, statements } = scanSql(sql);
  if (statements === 0) throw new Error('D1_ERROR: No SQL statements detected.');
  if (statements > 1) throw new Error('D1_ERROR: one prepared statement runs one SQL statement; send several with batch().');
  if (parameters > MAX_VALUES || values.length > MAX_VALUES) {
    throw new Error(`D1_ERROR: too many SQL variables, ${Math.max(parameters, values.length)} where D1 allows ${MAX_VALUES}: SQLITE_ERROR`);
  }
  if (values.length !== parameters) throw new Error('D1_ERROR: Wrong number of parameter bindings for SQL query.');
}

/** SQLite's primary result codes, by number, as D1 names them at the end of a message. */
const SQLITE_CODES: Record<number, string> = {
  1: 'SQLITE_ERROR',
  18: 'SQLITE_TOOBIG',
  19: 'SQLITE_CONSTRAINT',
  20: 'SQLITE_MISMATCH',
  25: 'SQLITE_RANGE',
};

/** An error as D1 words it, "D1_ERROR: <SQLite message>: <code>", with the original as its cause. */
function d1Error(err: unknown): Error {
  const message = err instanceof Error ? err.message : shown(err);
  if (message.startsWith('D1_')) return err as Error;
  const errcode = err !== null && typeof err === 'object' ? (err as { errcode?: unknown }).errcode : undefined;
  const code = typeof errcode === 'number' ? (SQLITE_CODES[errcode & 0xff] ?? 'SQLITE_ERROR') : 'SQLITE_ERROR';
  return new Error(`D1_ERROR: ${message}: ${code}`, { cause: err });
}

/** Runs one statement on one database, as D1 would, with rows when the statement returns them. */
function execute(raw: DatabaseSync, cache: Map<string, StatementSync>, plan: Plan): D1Answer {
  checkPlan(plan);
  const statement = prepared(raw, cache, plan.sql);
  if (statement.columns().length === 0) {
    const done = statement.run(...plan.values);
    return { results: [], success: true, meta: { changes: Number(done.changes), last_row_id: Number(done.lastInsertRowid) } };
  }
  // A statement with rows (SELECT, or a write with RETURNING) gives no counts of its own, so
  // read SQLite's: total_changes() tells a write that changed rows from a read, whose
  // changes() would still hold the last write's count.
  const before = counters(raw, cache).total;
  const results = statement.all(...plan.values).map(plain);
  const now = counters(raw, cache);
  return { results, success: true, meta: { changes: now.total === before ? 0 : now.changes, last_row_id: now.lastRowId } };
}

function prepared(raw: DatabaseSync, cache: Map<string, StatementSync>, sql: string): StatementSync {
  let statement = cache.get(sql);
  if (!statement) {
    statement = raw.prepare(sql);
    cache.set(sql, statement);
  }
  return statement;
}

function counters(raw: DatabaseSync, cache: Map<string, StatementSync>): { total: number; changes: number; lastRowId: number } {
  const row = prepared(raw, cache, 'SELECT total_changes() AS total, changes() AS changes, last_insert_rowid() AS lastRowId').get() as Record<string, number>;
  return { total: Number(row.total), changes: Number(row.changes), lastRowId: Number(row.lastRowId) };
}

function attempt(run: (plan: Plan) => D1Answer, plan: Plan): D1Answer {
  try {
    return run(plan);
  } catch (err) {
    throw d1Error(err);
  }
}

function makeStatement(run: (plan: Plan) => D1Answer, sql: string, values: SqlValue[]): DraftsStatement {
  const plan: Plan = { sql, values };
  const made: DraftsStatement = {
    bind: (...next: unknown[]) => makeStatement(run, sql, next.map(toSql)),
    async first<T = Record<string, unknown>>() {
      return (attempt(run, plan).results[0] ?? null) as T | null;
    },
    async all<T = Record<string, unknown>>() {
      return attempt(run, plan) as unknown as { results: T[]; success: true; meta: D1Meta };
    },
    async run<T = Record<string, unknown>>() {
      return attempt(run, plan) as unknown as { results: T[]; success: true; meta: D1Meta };
    },
  };
  PLANS.set(made, plan);
  return made;
}

function planOf(statement: D1Statement): Plan {
  const plan = PLANS.get(statement as object);
  if (!plan) throw new TypeError('batch() takes statements made by prepare()');
  return plan;
}

/**
 * A fresh drafts database (binding DRAFTS_DB) in memory: foreign keys on, every file in
 * migrations-drafts/ applied in name order, and the marker row stamped 'preview', as the
 * tests' localhost address needs. Each call is a new, separate database.
 */
export function draftsDb(options: DraftsDbOptions = {}): DraftsTestDb {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  if (!options.empty) {
    for (const sql of migrations()) raw.exec(sql);
    const marker = options.marker === undefined ? 'preview' : options.marker;
    if (marker !== null) raw.prepare("INSERT INTO draft_meta (name, value) VALUES ('environment', ?1)").run(marker);
  }
  const cache = new Map<string, StatementSync>();
  const run = (plan: Plan) => execute(raw, cache, plan);

  return {
    raw,
    exec: (sql: string) => raw.exec(sql),
    rows: (sql: string, ...values: unknown[]) =>
      raw
        .prepare(sql)
        .all(...values.map(toSql))
        .map(plain),
    dump() {
      const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all();
      const out: Record<string, Record<string, unknown>[]> = {};
      for (const { name } of tables) out[String(name)] = raw.prepare(`SELECT * FROM "${String(name)}" ORDER BY rowid`).all().map(plain);
      return out;
    },
    prepare: (sql: string) => makeStatement(run, sql, []),
    // D1 runs a batch as one transaction: all of it lands, or none of it. An empty batch is
    // refused here, since D1 does not document one; a write always has statements to send.
    async batch(statements: D1Statement[]) {
      const plans = statements.map(planOf);
      if (plans.length === 0) throw new Error('D1_ERROR: batch() was given no statements.');
      raw.exec('BEGIN');
      try {
        const answers = plans.map((plan) => run(plan));
        raw.exec('COMMIT');
        return answers;
      } catch (err) {
        try {
          raw.exec('ROLLBACK');
        } catch {
          // SQLite already rolled back on its own; nothing is left to undo.
        }
        throw d1Error(err);
      }
    },
  };
}

/** What metered() has counted since it was made or last reset. */
export type Meter = {
  /** Round trips to D1: one for each first, all or run, and one for a whole batch. */
  queries: number;
  /** Statements run, every member of a batch included. */
  statements: number;
  /**
   * Rows answered: every row in all(), run() and batch answers, and every row of a statement
   * read with first(), since D1 sends them all and first() keeps one.
   */
  rows: number;
  /** The most values bound to any one statement that ran. */
  maxValues: number;
  /** The SQL of every statement that ran, in order. */
  sql: string[];
  /** Back to zero, so a test can count one step at a time. */
  reset(): void;
};

/** Anything with D1's prepare and batch: the stand-in, or another wrapper around it. */
type D1Like = { prepare(sql: string): D1Statement; batch(statements: D1Statement[]): Promise<unknown[]> };

const rowsIn = (answer: unknown): number => {
  const results = answer !== null && typeof answer === 'object' ? (answer as { results?: unknown }).results : undefined;
  return Array.isArray(results) ? results.length : 0;
};

/**
 * The same database, counting what reaches it in `meter`: queries (a batch is one),
 * statements and rows returned. A statement bound with more than 100 values throws when it
 * would run, as D1 refuses it, and nothing of its query or batch runs. Everything else passes
 * through unchanged, `raw` and `exec` included. `db` is a plain object, such as draftsDb().
 */
export function metered<T extends D1Like>(db: T): T & { meter: Meter } {
  const meter: Meter = {
    queries: 0,
    statements: 0,
    rows: 0,
    maxValues: 0,
    sql: [],
    reset: () => {
      meter.queries = 0;
      meter.statements = 0;
      meter.rows = 0;
      meter.maxValues = 0;
      meter.sql = [];
    },
  };
  type Inner = { statement: D1Statement; sql: string; values: number };
  const inner = new WeakMap<object, Inner>();
  const refuse = ({ values }: Inner) => {
    if (values > MAX_VALUES) throw new Error(`D1_ERROR: too many SQL variables, ${values} bound where D1 allows ${MAX_VALUES}: SQLITE_ERROR`);
  };
  const count = ({ sql, values }: Inner) => {
    meter.statements += 1;
    meter.maxValues = Math.max(meter.maxValues, values);
    meter.sql.push(sql);
  };
  const wrap = (found: Inner): D1Statement => {
    const one = async <A>(work: () => Promise<A>): Promise<A> => {
      refuse(found);
      meter.queries += 1;
      count(found);
      return work();
    };
    const outer: D1Statement = {
      bind: (...values: unknown[]) => wrap({ statement: found.statement.bind(...values), sql: found.sql, values: values.length }),
      first: <R>() =>
        one(async () => {
          const answer = await found.statement.all<R>();
          meter.rows += rowsIn(answer);
          return answer.results[0] ?? null;
        }),
      all: <R>() =>
        one(async () => {
          const answer = await found.statement.all<R>();
          meter.rows += rowsIn(answer);
          return answer;
        }),
      run: () =>
        one(async () => {
          const answer = await found.statement.run();
          meter.rows += rowsIn(answer);
          return answer;
        }),
    };
    inner.set(outer, found);
    // Any stand-in's batch() can run the wrapped statement too, uncounted.
    const plan = PLANS.get(found.statement as object);
    if (plan) PLANS.set(outer, plan);
    return outer;
  };

  return {
    ...db,
    meter,
    prepare: (sql: string) => wrap({ statement: db.prepare(sql), sql, values: 0 }),
    batch: async (statements: D1Statement[]) => {
      const found = statements.map((s): Inner => {
        const plan = PLANS.get(s as object);
        return inner.get(s as object) ?? { statement: s, sql: plan?.sql ?? '(prepared outside metered)', values: plan?.values.length ?? 0 };
      });
      for (const f of found) refuse(f);
      meter.queries += 1;
      for (const f of found) count(f);
      const answers = await db.batch(found.map((f) => f.statement));
      for (const answer of answers) meter.rows += rowsIn(answer);
      return answers;
    },
  } as T & { meter: Meter };
}
