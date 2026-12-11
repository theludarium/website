// Shared support for the Cube drafts server tests: a fresh world per test (the drafts and site databases, a fixed
// clock, seeded random bytes, a quiet console.error, the env a route reads), the lines logged, requests as a drafts
// page sends them, the cookie and host headers, tokens and action ids, reading answers and refusals, and a rival write
// for races.
// Spec: docs/drafts/SPEC.md; DATA-AND-API.md sections 11 (the helpers row) and 12. It runs no tests itself.
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { isToken } from '../../src/lib/drafts/codes.ts';
import { hash32, seeded } from '../../src/lib/drafts/random.ts';
import { DEVICE_COOKIE, HOST_HEADER, type ErrorAnswer } from '../../src/lib/drafts/shared.ts';
import type { DraftsEnv, Tools } from '../../src/server/drafts/env.ts';
import { liveTools } from '../../src/server/drafts/http.ts';
import type { D1Statement } from '../../src/server/where-we-play/env.ts';
import { testDb, type TestDb } from '../calendar/d1.ts';
import { draftsDb, metered, type DraftsDbOptions, type DraftsTestDb, type Meter } from './d1.ts';

// ---------- the fixed parts of every world ----------

/** Every test's clock: Saturday 2026-12-12, 12:20 pm in Indianapolis, 20 minutes into a UTC hour, so a 429 asks for 40 minutes. */
export const NOW = new Date('2026-12-12T18:20:00.000Z');

/** Where requests come from: wrangler's local address. It is a preview, which the stand-in's 'preview' marker matches. */
export const SITE = 'http://localhost:8788';

/** The address every request comes from unless a test says otherwise (a documentation address). */
export const IP = '203.0.113.7';

/** The test DRAFTS_HOST_KEY: 24 characters or more, so key mode and rescue are set up. Not a secret. */
export const HOST_KEY = 'test-host-key-0000000000000000';

/**
 * The Cube Library in every world's site database: six approved Cubes a draft can name by id, one still
 * waiting for review and one turned down. Ids are decimal text, as bodies send them.
 */
export const LIBRARY = {
  arcana: { id: '1', name: 'Arcana', owner: 'Ash', status: 'approved' },
  bramble: { id: '2', name: 'Bramble', owner: 'Bay', status: 'approved' },
  cinder: { id: '3', name: 'Cinder', owner: 'Ash', status: 'approved' },
  lantern: { id: '4', name: 'Lantern', owner: 'Dove', status: 'approved' },
  thicket: { id: '5', name: 'Thicket', owner: 'Fen', status: 'approved' },
  willow: { id: '6', name: 'Willow', owner: 'Ivy', status: 'approved' },
  mire: { id: '7', name: 'Mire', owner: 'Jo', status: 'pending' },
  hollow: { id: '8', name: 'Hollow', owner: 'Nell', status: 'rejected' },
} as const;

/** When the Library rows were listed and reviewed. */
const LISTED_AT = '2026-11-22T00:00:00.000Z';

/** The site database with only the Cube Library (migrations 0005 and 0007) and the LIBRARY rows, so no real Cube row reaches a test. */
function libraryDb(): TestDb {
  const site = testDb({ only: ['0005', '0007'] });
  const insert = site.raw.prepare(
    'INSERT INTO cubes (id, name, list_url, owner, location, status, ip_hash, created_at, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const cube of Object.values(LIBRARY)) {
    const reviewed = cube.status === 'pending' ? null : LISTED_AT;
    insert.run(Number(cube.id), cube.name, `https://example.com/cubes/${cube.id}`, cube.owner, 'Indianapolis', cube.status, 'test', LISTED_AT, reviewed);
  }
  return site;
}

/** Random bytes from a seed (mulberry32, through `seeded`), the same on every run. world() starts from seed 1. */
export function seededBytes(seed: number): Tools['random'] {
  const r = seeded(seed);
  return (bytes) => {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = r.int(0, 255);
    return bytes;
  };
}

// ---------- the world ----------

const quiet = (t: TestContext) => t.mock.method(console, 'error', () => {});

/** console.error while a world lasts: silenced, with every call kept on its mock. */
type ErrorLog = ReturnType<typeof quiet>;

/** One test's world. Its databases are its own; its mocks end with the test. */
export type World = {
  /** The drafts database (binding DRAFTS_DB), metered: `db.meter` counts the queries, statements and rows that reach it. */
  db: DraftsTestDb & { meter: Meter };
  /** The site database (binding DB): only the Cube Library table, holding LIBRARY. */
  site: TestDb;
  /** The env a route reads: both databases and the test host key. A test may change it. */
  env: DraftsEnv;
  /**
   * The random bytes routes get: world() puts this behind crypto.getRandomValues, which liveTools calls. Seeded; set
   * it to another function to script the bytes (a slug clash, say) instead of mocking crypto.getRandomValues again.
   */
  random: Tools['random'];
  /** console.error, silenced, with every call kept on its mock. `logLines(w.log)` shows what was logged. */
  log: ErrorLog;
  /** The Tools a route would make at this moment (liveTools at the mocked clock), for calling a server module directly. */
  tools(): Tools;
  /** A fresh action id for each write, valid for isActionId. Send the same one again to retry a write. */
  actionId(): string;
};

/** What world() takes besides the test. Leave any part out for the default. */
export type WorldOptions = {
  /** Bindings and settings laid over the default env. A key set to undefined takes that binding or setting away. */
  env?: DraftsEnv;
  /** For the drafts database: `{ marker: null }` for no marker, `{ marker: 'production' }`, `{ empty: true }` for no tables. */
  db?: DraftsDbOptions;
  /** The seed of `random`: 1 when left out. */
  seed?: number;
  /** The fixed instant: NOW when left out. */
  now?: Date;
};

/**
 * A fresh world for one test: new drafts and site databases, Date fixed at NOW (move it with
 * t.mock.timers.setTime), seeded random bytes behind crypto.getRandomValues, console.error silenced, and
 * an env with both databases and HOST_KEY (DRAFTS_CREATE unset, so key mode, and no Turnstile secret, which a
 * preview address may skip). Fetch is left to the test: mock it with t.mock.method(globalThis, 'fetch', ...).
 *
 * Call it once per test. It mocks Date, crypto.getRandomValues and console.error, and node:test restores a method
 * mocked twice in one test out of order, leaving the first mock in place; so change `w.random` instead of mocking
 * crypto.getRandomValues again, and read `w.log` instead of mocking console.error again.
 */
export function world(t: TestContext, options: WorldOptions = {}): World {
  t.mock.timers.enable({ apis: ['Date'], now: options.now ?? NOW });
  const db = metered(draftsDb(options.db));
  const site = libraryDb();
  let actions = 0;
  const w: World = {
    db,
    site,
    env: { DRAFTS_DB: db, DB: site, DRAFTS_HOST_KEY: HOST_KEY, ...options.env },
    random: seededBytes(options.seed ?? 1),
    log: quiet(t),
    tools: () => liveTools(new Date()),
    actionId: () => {
      actions += 1;
      return `test-action-${String(actions).padStart(6, '0')}`;
    },
  };
  // getRandomValues fills any integer array in place, so its bytes go to whatever w.random is at that moment.
  t.mock.method(crypto, 'getRandomValues', (array: ArrayBufferView) => {
    const view = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    const bytes = w.random(view);
    if (bytes !== view) view.set(bytes.subarray(0, view.length));
    return array;
  });
  return w;
}

/** A console.error mock as node:test makes it: `w.log`, or a test's own. */
type ConsoleMock = { mock: { calls: readonly { arguments: readonly unknown[] }[] } };

/**
 * The lines a console.error mock took, each call's arguments joined by spaces, leaving out Node's own warnings about
 * experimental features (node:sqlite, MockTimers). Node prints each of those once a run, and it can print them through
 * the mock of the first test that runs, so a test run alone with --test-name-pattern would see lines the same test in
 * the full run does not. Assert on these lines, never on the mock's raw call count.
 */
export function logLines(log: ConsoleMock): string[] {
  return log.mock.calls.map((call) => call.arguments.map(String).join(' ')).filter((line) => !line.includes('ExperimentalWarning'));
}

// ---------- requests ----------

/**
 * A request as a drafts page sends it. `path` is a path on SITE, or a whole URL (https://theludarium.com/... for the
 * production address). Every request comes from IP and says `Sec-Fetch-Site: same-origin`; a write also carries
 * its Origin, and a body adds `Content-Type: application/json`. Text, bytes and streams (sent chunked) go as they
 * are; anything else is sent as JSON. `headers` are laid over these, and a null value leaves one out.
 */
export function jsonRequest(method: string, path: string, body?: unknown, headers: Record<string, string | null> = {}): Request {
  const url = /^https?:\/\//.test(path) ? path : SITE + path;
  const all = new Headers({ 'CF-Connecting-IP': IP, 'Sec-Fetch-Site': 'same-origin' });
  if (method !== 'GET' && method !== 'HEAD') all.set('Origin', new URL(url).origin);
  if (body !== undefined) all.set('Content-Type', 'application/json');
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) all.delete(name);
    else all.set(name, value);
  }
  const init: RequestInit & { duplex?: 'half' } = { method, headers: all };
  if (body instanceof ReadableStream) {
    init.body = body;
    init.duplex = 'half';
  } else if (typeof body === 'string') init.body = body;
  // Tests make their bytes on a plain ArrayBuffer; TypeScript's body type will not take shared memory.
  else if (body instanceof Uint8Array) init.body = body as Uint8Array<ArrayBuffer>;
  else if (body !== undefined) init.body = JSON.stringify(body);
  return new Request(url, init);
}

/** The device cookie carrying `token`, to spread into jsonRequest's headers; nothing for null. */
export const cookieHeader = (token?: string | null): Record<string, string> => (token ? { Cookie: `${DEVICE_COOKIE}=${token}` } : {});

/** The host link header carrying `token`; nothing for null. */
export const hostHeader = (token?: string | null): Record<string, string> => (token ? { [HOST_HEADER]: token } : {});

const SYMBOLS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'];

/**
 * A device or host token for `label` ('sam-phone', 'host', 'cohost-1'): 43 base64url characters, as a browser
 * makes from 32 random bytes, and it passes isToken. The same label always gives the same token.
 */
export function token(label: string): string {
  const r = seeded(hash32(`token|${label}`));
  // 43 draws from 64 symbols use 20 or more of them almost always; the tries only make sure.
  for (let tries = 0; tries < 8; tries += 1) {
    let made = '';
    for (let i = 0; i < 43; i += 1) made += r.pick(SYMBOLS);
    if (isToken(made)) return made;
  }
  throw new Error(`token: no token came out for ${label}`);
}

// ---------- answers ----------

/** An answer as a test reads it. Refusal fields (error, from, snapshot, retryAfterMs, playerId, blocks) are typed on every body. */
export type Answer<T> = { status: number; headers: Headers; body: T & Partial<ErrorAnswer> };

/** Status, headers and the parsed JSON body of an answer (or of a route call still under way). Throws on a body that is not JSON. */
export async function read<T = unknown>(response: Response | Promise<Response>): Promise<Answer<T>> {
  const res = await response;
  const text = await res.text();
  let body: T & Partial<ErrorAnswer>;
  try {
    body = JSON.parse(text) as T & Partial<ErrorAnswer>;
  } catch {
    throw new Error(`read: expected a JSON answer, got ${res.status}: ${text.slice(0, 200)}`);
  }
  return { status: res.status, headers: res.headers, body };
}

/**
 * Asserts a refusal by its status and error: a code from DRAFT_MESSAGES, an engine code (check `from` too), or an
 * owner route's sentence. The rest (snapshot, retryAfterMs, playerId, blocks) is the test's to check.
 */
export function refused(answer: Answer<unknown>, status: number, error: string, note = ''): void {
  const got = JSON.stringify(answer.body).slice(0, 300);
  assert.deepEqual([answer.status, answer.body.error], [status, error], `${note ? `${note}: ` : ''}wanted ${status} ${error}, got ${answer.status} ${got}`);
}

// ---------- races ----------

/** Anything with D1's prepare and batch: the drafts database, the site database, or another wrapper around them. */
type D1Like = { prepare(sql: string): D1Statement; batch(statements: D1Statement[]): Promise<unknown[]> };

/** What withRival keeps: how many times the rival ran, and what it threw, if it threw. */
export type RivalState = { ran: number; error: unknown };

/**
 * The same database with a rival write: `rival` runs right after the first query that ran a statement whose SQL
 * matches `pattern` (a first, all or run, or a whole batch such as a write's load), before that query's answer
 * comes back, the way a second request lands between this one's read and its write batch. With `times` it runs
 * after each of the first `times` matching queries (Infinity: every one) and gets the count, so it can skip some.
 * It may be async, and it may send requests through this same database: its own queries never start it again.
 * A rival that throws fails the query it followed. Check `rival.ran` to be sure the pattern matched.
 */
export function withRival<T extends D1Like>(db: T, pattern: RegExp, rival: (count: number) => unknown, times = 1): T & { rival: RivalState } {
  // A copy without g or y, whose test() would otherwise remember where it stopped.
  const match = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
  const state: RivalState = { ran: 0, error: undefined };
  let running = false;
  const after = async <A>(matched: boolean, value: A): Promise<A> => {
    if (!matched || running || state.ran >= times) return value;
    running = true;
    state.ran += 1;
    try {
      await rival(state.ran);
    } catch (err) {
      state.error = err;
      throw err;
    } finally {
      running = false;
    }
    return value;
  };
  const inner = new WeakMap<object, D1Statement>();
  const matches = new WeakMap<object, boolean>();
  const wrap = (statement: D1Statement, matched: boolean): D1Statement => {
    const outer: D1Statement = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values), matched),
      first: async <R>() => after(matched, await statement.first<R>()),
      all: async <R>() => after(matched, await statement.all<R>()),
      run: async () => after(matched, await statement.run()),
    };
    inner.set(outer, statement);
    matches.set(outer, matched);
    return outer;
  };
  return {
    ...db,
    rival: state,
    prepare: (sql: string) => wrap(db.prepare(sql), match.test(sql)),
    batch: async (statements: D1Statement[]) => {
      const answers = await db.batch(statements.map((s) => inner.get(s) ?? s));
      return after(
        statements.some((s) => matches.get(s) === true),
        answers,
      );
    },
  } as T & { rival: RivalState };
}
