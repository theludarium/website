// The owner's drafts routes (src/server/drafts/admin.ts, functions/api/where-we-play/admin/drafts/), behind the admin
// middleware, which they reuse as it is. The owner list names each missing piece of setup in a sentence (the binding,
// the tables, the newest migration, the marker, what the creation mode needs, rescue, the salt, recent errors) and runs
// clean-up first. Delete answers "No such draft." for an unknown id, 403 at the middleware for a cross-site request,
// and 503 with nothing deleted when the marker does not match. Drafts and errors are written with SQL; nothing is random.
// Spec: docs/drafts/DATA-AND-API.md sections 7 (Owner routes), 9 (Missing setup, Previews, Clean-up), 12 and 13 (step 7).
// Run: node --test tests/drafts/server-owner.test.ts
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { onRequest as adminGuard } from '../../functions/api/where-we-play/admin/_middleware.ts';
import { onRequestDelete as deleteRoute } from '../../functions/api/where-we-play/admin/drafts/[id].ts';
import { onRequestGet as listRoute } from '../../functions/api/where-we-play/admin/drafts/index.ts';
import { DRAFT_LIMITS, DRAFTS_HEADER, type OwnerDeleteAnswer, type OwnerList } from '../../src/lib/drafts/shared.ts';
import { CLEANUP_NOTES, DELETE_ROUTE, DRAFT_TABLES, LIST_ROUTE, NEWEST_MIGRATION, OWNER_ERRORS } from '../../src/server/drafts/admin.ts';
import type { DraftsEnv } from '../../src/server/drafts/env.ts';
import type { D1Statement } from '../../src/server/where-we-play/env.ts';
import type { DraftsDbOptions } from './d1.ts';
import { NOW, jsonRequest, logLines, read, refused, world, type Answer, type World } from './helpers.ts';

const ADMIN = '/api/where-we-play/admin/drafts';
/** The same route on the production address. */
const PRODUCTION = `https://theludarium.com${ADMIN}`;

const HOUR_MS = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR_MS).toISOString();
const WEEK_HOURS = 7 * 24;

/** Invented settings; none is a real secret. */
const SALT = 'test-salt';
const TURNSTILE = 'test-turnstile-secret';
const PREVIEW_TOKEN = 'test-admin-preview-token';
const ADMIN_HEADERS = { 'X-Admin-Token': PREVIEW_TOKEN };

/** Where each check sits in OwnerList.checks. */
const AT = { binding: 0, tables: 1, migration: 2, marker: 3, creation: 4, rescue: 5, salt: 6, errors: 7 } as const;
type Line = keyof typeof AT;
const LINES = Object.keys(AT) as Line[];

/** The error a failing batch throws here: a D1 error that is not a missing table. */
const LOCKED = 'D1_ERROR: database is locked: SQLITE_BUSY';

// ---------- worlds and rows ----------

type Setup = {
  env?: DraftsEnv;
  db?: DraftsDbOptions;
  /** The files recorded in d1_migrations, oldest first; null for no d1_migrations table. The drafts migration when left out. */
  migrations?: string[] | null;
};

/**
 * A world set up as SETUP.md asks unless `setup` says otherwise: both databases, the test host key, the salt, the
 * preview marker, and the drafts migration recorded as wrangler records it. Key mode, with no Turnstile secret.
 */
function setUp(t: TestContext, setup: Setup = {}): World {
  const w = world(t, { env: { WWP_HASH_SALT: SALT, ...setup.env }, db: setup.db });
  const migrations = setup.migrations === undefined ? [NEWEST_MIGRATION] : setup.migrations;
  if (migrations !== null) {
    // Wrangler's own table (getCreateMigrationsTableQuery in wrangler 4), with each file an hour apart.
    w.db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);');
    migrations.forEach((name, i) => w.db.rows('INSERT INTO d1_migrations (name, applied_at) VALUES (?1, ?2)', name, ago(migrations.length - i)));
  }
  return w;
}

let slugs = 0;

type DraftRow = { status?: 'live' | 'closed' | 'frozen'; closesAt?: string; closedAt?: string | null; practice?: boolean; title?: string };

/** One draft written with SQL, live and closing 12 hours from now unless `row` says otherwise; answers its id. */
function addDraft(w: World, row: DraftRow = {}): number {
  slugs += 1;
  const [made] = w.db.rows(
    `INSERT INTO drafts (slug, title, status, closes_at, closed_at, is_practice, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7) RETURNING id`,
    `S${String(slugs).padStart(9, '0')}`,
    row.title ?? 'Cube night',
    row.status ?? 'live',
    row.closesAt ?? ago(-12),
    row.closedAt ?? null,
    row.practice ? 1 : 0,
    ago(WEEK_HOURS * 2),
  );
  return Number(made.id);
}

/** A draft closed `hours` ago, its closes_at an hour before that. */
const closedRow = (hours: number, practice = false): DraftRow => ({ status: 'closed', closesAt: ago(hours + 1), closedAt: ago(hours), practice });

/**
 * Gives a draft what a fired flight leaves: a Cube (Arcana), flight 1 running, two players (Ash and Bay) seated at one
 * pod, and the host's link. Clean-up then freezes the draft instead of deleting it.
 */
function fire(w: World, draft: number): void {
  const at = ago(WEEK_HOURS * 2);
  const id = (sql: string, ...values: unknown[]) => Number(w.db.rows(`${sql} RETURNING id`, ...values)[0].id);
  const cube = id('INSERT INTO draft_cubes (draft_id, cube_name, cube_owner, created_at) VALUES (?1, ?2, ?3, ?4)', draft, 'Arcana', 'Ada', at);
  const flight = id(
    `INSERT INTO draft_flights (draft_id, number, status, seed, changed_version, proposal_version, overrides_version, created_at, updated_at)
     VALUES (?1, 1, 'running', 7, 1, 1, 1, ?2, ?2)`,
    draft,
    at,
  );
  const players = ['Ash', 'Bay'].map((handle) =>
    id('INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?4)', draft, handle, handle.toLowerCase(), at),
  );
  const pod = id(
    `INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, state, engine, length_ms, remaining_ms, changed_version, created_at, updated_at)
     VALUES (?1, ?2, 1, ?3, '{}', 1, 3000000, 3000000, 1, ?4, ?4)`,
    draft,
    flight,
    cube,
    at,
  );
  for (const player of players) w.db.rows('INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)', draft, flight, pod, player, at);
  id("INSERT INTO draft_hosts (draft_id, role, token_hash, how, created_at) VALUES (?1, 'host', ?2, 'create', ?3)", draft, `host-hash-${draft}`, at);
}

/** One error row, as logError writes them. */
function addError(w: World, at: string, draftId: number | null = null): void {
  w.db.rows("INSERT INTO draft_errors (route, code, detail, draft_id, created_at) VALUES ('POST /api/drafts/:slug', 'thrown', 'a failure', ?1, ?2)", draftId, at);
}

/** Tables whose rows belong to one draft and go with it. draft_errors keeps its rows when a draft goes, on purpose. */
const OWNED = DRAFT_TABLES.filter((name) => !['drafts', 'draft_errors', 'draft_limits', 'draft_meta'].includes(name));

/** How many rows of each table belong to `draft`, its drafts row included. */
function rowsOf(w: World, draft: number): Record<string, number> {
  const counts: Record<string, number> = { drafts: Number(w.db.rows('SELECT COUNT(*) AS n FROM drafts WHERE id = ?1', draft)[0].n) };
  for (const table of OWNED) counts[table] = Number(w.db.rows(`SELECT COUNT(*) AS n FROM ${table} WHERE draft_id = ?1`, draft)[0].n);
  return counts;
}

/** Binds a database whose first batch fails with LOCKED before anything runs; every later batch goes through. */
function failFirstBatch(w: World): void {
  const db = w.db;
  let batches = 0;
  w.env.DRAFTS_DB = {
    prepare: (sql: string) => db.prepare(sql),
    batch: async (statements: D1Statement[]) => {
      batches += 1;
      if (batches === 1) throw new Error(LOCKED);
      return db.batch(statements);
    },
  };
}

// ---------- calling the routes ----------

/** An en dash or an em dash, made from their code points so this file holds neither. */
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

/** No em or en dash and no lowercase Cube in any sentence the owner reads (the house rules). */
function plainWords(texts: string[], note: string): void {
  for (const text of texts) {
    assert.ok(!DASH.test(text), `${note}: a dash in "${text}"`);
    assert.ok(!/\bcubes?\b/.test(text), `${note}: a lowercase Cube in "${text}"`);
  }
}

/** Every answer of these routes carries the drafts headers (section 7, Rules every route follows). */
function drafted(got: Answer<unknown>): void {
  assert.deepEqual([got.headers.get(DRAFTS_HEADER), got.headers.get('X-Content-Type-Options'), got.headers.get('Cache-Control')], ['1', 'nosniff', 'no-store']);
}

/** GET the owner list through its route, as the calendar's admin tests call theirs. `url` is a path or a whole URL. */
async function list(w: World, url = ADMIN): Promise<Answer<OwnerList>> {
  const got = await read<OwnerList>(listRoute({ request: jsonRequest('GET', url), env: w.env, params: {} }));
  drafted(got);
  if (got.status === 200) {
    assert.equal(got.body.checks.length, LINES.length, 'one check per line');
    const cleanup = 'failed' in got.body.cleanup ? [got.body.cleanup.failed] : [];
    plainWords([...got.body.checks.map((line) => line.says), ...cleanup], 'owner list');
  }
  return got;
}

/** DELETE one draft through its route; `base` is the list's path or whole URL. */
async function remove(w: World, id: string, base = ADMIN): Promise<Answer<OwnerDeleteAnswer>> {
  const got = await read<OwnerDeleteAnswer>(deleteRoute({ request: jsonRequest('DELETE', `${base}/${id}`), env: w.env, params: { id } }));
  drafted(got);
  if (got.body.error !== undefined) plainWords([got.body.error], 'delete');
  return got;
}

/** Sends a request through the admin middleware, as the calendar's admin tests do; `reached` counts calls to the route. */
async function guarded(w: World, request: Request, route: () => Promise<Response>): Promise<{ got: Answer<unknown>; reached: number }> {
  let reached = 0;
  const next = async () => {
    reached += 1;
    return route();
  };
  const response = await adminGuard({ request, env: w.env, params: {}, waitUntil: () => {}, next });
  return { got: await read(response), reached };
}

const says = (body: OwnerList, line: Line) => body.checks[AT[line]].says;

// ---------- the admin middleware in front ----------

test('admin middleware: the owner list needs Access or the preview token, and is never cached', async (t) => {
  const w = setUp(t, { env: { WWP_ADMIN_PREVIEW_TOKEN: PREVIEW_TOKEN } });
  const send = (headers: Record<string, string>) => {
    const request = jsonRequest('GET', ADMIN, undefined, headers);
    return guarded(w, request, () => listRoute({ request, env: w.env, params: {} }));
  };
  const outsiders: Record<string, string>[] = [{}, { 'X-Admin-Token': 'not-the-preview-token' }];
  for (const headers of outsiders) {
    const out = await send(headers);
    refused(out.got, 401, 'Sign in through Cloudflare Access to use the admin routes.', JSON.stringify(headers));
    assert.equal(out.reached, 0, 'the route never runs');
  }
  const inside = await send(ADMIN_HEADERS);
  assert.deepEqual([inside.got.status, inside.got.headers.get('Cache-Control'), inside.got.headers.get(DRAFTS_HEADER), inside.reached], [200, 'no-store', '1', 1]);
});

test('admin middleware: a cross-site delete is refused with 403 before the route runs, and nothing is deleted', async (t) => {
  const w = setUp(t, { env: { WWP_ADMIN_PREVIEW_TOKEN: PREVIEW_TOKEN } });
  const draft = addDraft(w);
  fire(w, draft);
  const before = w.db.dump();
  const send = (headers: Record<string, string | null>) => {
    const request = jsonRequest('DELETE', `${ADMIN}/${draft}`, undefined, { ...ADMIN_HEADERS, ...headers });
    return guarded(w, request, () => deleteRoute({ request, env: w.env, params: { id: String(draft) } }));
  };
  const crossSite: [string, Record<string, string | null>][] = [
    ['Sec-Fetch-Site says cross-site', { 'Sec-Fetch-Site': 'cross-site' }],
    ['Sec-Fetch-Site says same-site', { 'Sec-Fetch-Site': 'same-site' }],
    ['no Sec-Fetch-Site, and an Origin from another site', { 'Sec-Fetch-Site': null, Origin: 'https://example.com' }],
  ];
  for (const [name, headers] of crossSite) {
    const out = await send(headers);
    refused(out.got, 403, 'That request came from another site.', name);
    assert.equal(out.reached, 0, `${name}: the route never runs`);
  }
  assert.deepEqual(w.db.dump(), before, 'nothing deleted');

  // The same delete from the owner's own page goes through.
  const own = await send({});
  assert.deepEqual([own.got.status, own.got.body, own.reached], [200, { deleted: String(draft) }, 1]);
});

test('admin middleware: without the site DB every owner route is refused before it runs, so the list needs no DB check', async (t) => {
  const w = setUp(t, { env: { WWP_ADMIN_PREVIEW_TOKEN: PREVIEW_TOKEN, DB: undefined } });
  const draft = addDraft(w);
  const get = jsonRequest('GET', ADMIN, undefined, ADMIN_HEADERS);
  const del = jsonRequest('DELETE', `${ADMIN}/${draft}`, undefined, ADMIN_HEADERS);
  const answers = [
    await guarded(w, get, () => listRoute({ request: get, env: w.env, params: {} })),
    await guarded(w, del, () => deleteRoute({ request: del, env: w.env, params: { id: String(draft) } })),
  ];
  for (const { got, reached } of answers) {
    refused(got, 503, 'The DB binding is missing.');
    assert.equal(reached, 0);
  }
  assert.equal(rowsOf(w, draft).drafts, 1);
});

// ---------- the owner list ----------

test('owner list: set up in full on a preview, every check is ok, and it holds the newest drafts and errors', async (t) => {
  const w = setUp(t);
  const draft = addDraft(w, { title: 'Friday Cube night' });
  addError(w, ago(30), draft);
  w.db.meter.reset();
  const got = await list(w);
  assert.equal(got.status, 200);
  assert.deepEqual(
    got.body.checks.map((line) => [line.ok, line.says]),
    [
      [true, 'DRAFTS_DB is bound.'],
      [true, 'All 13 drafts tables exist.'],
      [true, 'The newest applied migration is 0001_drafts.sql, as this code expects.'],
      [true, 'The environment marker says preview, which matches this address.'],
      [true, 'Creation mode is key: hosts with DRAFTS_HOST_KEY can start drafts, and this preview skips Turnstile.'],
      [true, 'Rescue works: DRAFTS_HOST_KEY has 24 or more characters.'],
      [true, 'WWP_HASH_SALT is set.'],
      [true, 'No errors in the last 24 hours.'],
    ],
  );
  assert.deepEqual(got.body.cleanup, { closed: 0, frozen: 0, deleted: 0 });
  assert.deepEqual(
    got.body.drafts.map((row) => [row.id, row.title, row.status, row.createdHow, row.practice]),
    [[String(draft), 'Friday Cube night', 'live', 'key', false]],
  );
  assert.deepEqual(
    got.body.errors.map((row) => [row.route, row.code, row.detail, row.draftId, row.at]),
    [['POST /api/drafts/:slug', 'thrown', 'a failure', String(draft), ago(30)]],
  );
  // Clean-up (its read and the limiter tidy), the tables, the marker with the migration, and the rows.
  assert.deepEqual([w.db.meter.queries, w.db.meter.maxValues <= 100], [5, true]);
  assert.deepEqual(logLines(w.log), [], 'nothing logged');
});

test('owner list: set up in full on theludarium.com, with Turnstile, every check is ok', async (t) => {
  const w = setUp(t, { env: { TURNSTILE_SECRET_KEY: TURNSTILE }, db: { marker: 'production' } });
  const got = await list(w, PRODUCTION);
  assert.deepEqual(got.body.checks.filter((line) => !line.ok), []);
  assert.equal(says(got.body, 'marker'), 'The environment marker says production, which matches this address.');
  assert.equal(says(got.body, 'creation'), 'Creation mode is key: hosts with DRAFTS_HOST_KEY can start drafts, checked by Turnstile.');
});

type Case = Setup & {
  name: string;
  url?: string;
  prepare?: (w: World) => void;
  /** The lines that are not ok, each with text its sentence must hold. Every other line is ok. */
  fails: Partial<Record<Line, string>>;
  /** Text that lines which stay ok must hold. */
  holds?: Partial<Record<Line, string>>;
  /** OwnerList.cleanup's sentence when clean-up does not answer counts. */
  cleanup?: string;
};

const UNBOUND = 'cannot be checked until DRAFTS_DB is bound';
const NO_TABLES = 'cannot be checked until the drafts tables exist';
const UNMARKED = 'Recent errors cannot be checked until the environment marker matches this address.';

/** One setup gap each (section 9, Missing setup), and the line that names it. */
const CASES: Case[] = [
  {
    name: 'no DRAFTS_DB binding',
    env: { DRAFTS_DB: undefined },
    fails: { binding: 'bind the ludarium-drafts database as DRAFTS_DB', tables: UNBOUND, migration: UNBOUND, marker: UNBOUND, errors: UNBOUND },
    cleanup: CLEANUP_NOTES.notBound,
  },
  {
    name: 'the database bound before the migration ran',
    db: { empty: true },
    migrations: null,
    fails: { tables: 'The drafts tables do not exist yet', migration: 'no d1_migrations table', marker: NO_TABLES, errors: NO_TABLES },
    cleanup: CLEANUP_NOTES.noTables,
  },
  {
    name: 'one table missing',
    prepare: (w) => w.db.exec('DROP TABLE draft_seats;'),
    fails: { tables: '1 of the 13 drafts tables is missing (draft_seats)', errors: NO_TABLES },
  },
  { name: 'no record of applied migrations', migrations: null, fails: { migration: 'no d1_migrations table' } },
  { name: 'an empty record of applied migrations', migrations: [], fails: { migration: 'D1 has recorded no applied migration' } },
  {
    name: 'a newer migration applied than this code knows',
    migrations: [NEWEST_MIGRATION, '0002_later.sql'],
    fails: { migration: 'The newest applied migration is 0002_later.sql, but this code expects 0001_drafts.sql.' },
  },
  { name: 'no environment marker', db: { marker: null }, fails: { marker: 'has no environment marker', errors: UNMARKED }, cleanup: CLEANUP_NOTES.marker },
  {
    name: 'a production marker on a preview address',
    db: { marker: 'production' },
    fails: { marker: 'says production, but this address is a preview', errors: UNMARKED },
    cleanup: CLEANUP_NOTES.marker,
  },
  {
    name: 'a preview marker on theludarium.com',
    url: PRODUCTION,
    env: { TURNSTILE_SECRET_KEY: TURNSTILE },
    fails: { marker: 'says preview, but this address is theludarium.com', errors: UNMARKED },
    cleanup: CLEANUP_NOTES.marker,
  },
  { name: 'a marker that names neither environment', db: { marker: 'staging' }, fails: { marker: 'neither production nor preview', errors: UNMARKED }, cleanup: CLEANUP_NOTES.marker },
  {
    name: 'key mode with no DRAFTS_HOST_KEY',
    env: { DRAFTS_HOST_KEY: undefined },
    fails: { creation: 'Creation mode is key, but it needs a DRAFTS_HOST_KEY of 24 or more characters, so no one can start a draft.', rescue: 'Rescue is off' },
  },
  {
    name: 'key mode with a DRAFTS_HOST_KEY one character under DRAFT_LIMITS.hostKey.min',
    env: { DRAFTS_HOST_KEY: 'k'.repeat(DRAFT_LIMITS.hostKey.min - 1) },
    fails: { creation: 'a DRAFTS_HOST_KEY of 24 or more characters', rescue: 'fewer than 24 characters' },
  },
  {
    name: 'key mode with a DRAFTS_HOST_KEY of exactly DRAFT_LIMITS.hostKey.min characters',
    env: { DRAFTS_HOST_KEY: 'k'.repeat(DRAFT_LIMITS.hostKey.min) },
    fails: {},
    holds: { creation: 'Creation mode is key', rescue: 'Rescue works: DRAFTS_HOST_KEY has 24 or more characters.' },
  },
  {
    name: 'key mode on theludarium.com without TURNSTILE_SECRET_KEY',
    url: PRODUCTION,
    db: { marker: 'production' },
    fails: { creation: 'Creation mode is key, but it needs TURNSTILE_SECRET_KEY, so no one can start a draft.' },
  },
  {
    name: 'key mode on theludarium.com with neither the host key nor TURNSTILE_SECRET_KEY',
    url: PRODUCTION,
    db: { marker: 'production' },
    env: { DRAFTS_HOST_KEY: undefined },
    fails: { creation: 'it needs a DRAFTS_HOST_KEY of 24 or more characters and TURNSTILE_SECRET_KEY', rescue: 'Rescue is off' },
  },
  { name: 'key mode on a preview with TURNSTILE_SECRET_KEY set', env: { TURNSTILE_SECRET_KEY: TURNSTILE }, fails: {}, holds: { creation: 'checked by Turnstile' } },
  { name: 'an empty DRAFTS_CREATE, which reads as key', env: { DRAFTS_CREATE: '' }, fails: {}, holds: { creation: 'Creation mode is key' } },
  {
    name: 'open mode without TURNSTILE_SECRET_KEY or WWP_HASH_SALT',
    env: { DRAFTS_CREATE: 'open', WWP_HASH_SALT: undefined },
    fails: { creation: 'Creation mode is open, but it needs TURNSTILE_SECRET_KEY and WWP_HASH_SALT, so no one can start a draft.', salt: 'WWP_HASH_SALT is not set' },
  },
  { name: 'open mode without TURNSTILE_SECRET_KEY, even on a preview', env: { DRAFTS_CREATE: 'open' }, fails: { creation: 'it needs TURNSTILE_SECRET_KEY, so' } },
  {
    name: 'open mode set up, with no host key, so rescue is off',
    env: { DRAFTS_CREATE: 'open', TURNSTILE_SECRET_KEY: TURNSTILE, DRAFTS_HOST_KEY: undefined },
    fails: { rescue: 'Rescue is off' },
    holds: { creation: 'anyone can start a draft of up to 40 players, checked by Turnstile; drafts of up to 120 are off until DRAFTS_HOST_KEY is set.' },
  },
  {
    name: 'open mode set up, with the host key for bigger nights',
    env: { DRAFTS_CREATE: 'open', TURNSTILE_SECRET_KEY: TURNSTILE },
    fails: {},
    holds: { creation: 'anyone can start a draft of up to 40 players, checked by Turnstile; a host with DRAFTS_HOST_KEY can start one of up to 120.' },
  },
  {
    name: 'closed mode, with no host key',
    env: { DRAFTS_CREATE: 'closed', DRAFTS_HOST_KEY: undefined },
    fails: { rescue: 'Rescue is off' },
    holds: { creation: 'Creation mode is closed: no one can start a draft, and running drafts keep working.' },
  },
  { name: 'a DRAFTS_CREATE that names no mode', env: { DRAFTS_CREATE: 'Open' }, fails: { creation: 'DRAFTS_CREATE is not key, open or closed' } },
  { name: 'no WWP_HASH_SALT in key mode', env: { WWP_HASH_SALT: undefined }, fails: { salt: 'WWP_HASH_SALT is not set' } },
  {
    name: 'two errors in the last 24 hours, and one older',
    prepare: (w) => {
      for (const hours of [1, 23, 25]) addError(w, ago(hours));
    },
    fails: { errors: '2 errors in the last 24 hours; the newest are listed under errors.' },
  },
  { name: 'one error in the last 24 hours', prepare: (w) => addError(w, ago(2)), fails: { errors: '1 error in the last 24 hours' } },
  {
    name: 'more errors in the last 24 hours than the list reads',
    prepare: (w) => {
      for (let i = 0; i < 21; i += 1) addError(w, ago(1));
    },
    fails: { errors: '20 or more errors in the last 24 hours' },
  },
];

for (const c of CASES) {
  test(`owner list names it: ${c.name}`, async (t) => {
    const w = setUp(t, c);
    c.prepare?.(w);
    const got = await list(w, c.url);
    assert.equal(got.status, 200, c.name);
    const failing = LINES.filter((line) => !got.body.checks[AT[line]].ok);
    assert.deepEqual(failing, LINES.filter((line) => line in c.fails), `${c.name}: the lines that are not ok`);
    for (const [line, text] of Object.entries({ ...c.holds, ...c.fails }) as [Line, string][]) {
      assert.ok(says(got.body, line).includes(text), `${c.name}, ${line}: "${says(got.body, line)}" should hold "${text}"`);
    }
    assert.deepEqual(got.body.cleanup, c.cleanup ? { failed: c.cleanup } : { closed: 0, frozen: 0, deleted: 0 }, `${c.name}: clean-up`);
  });
}

test('owner list: clean-up runs first, so the list shows what it closed, froze and deleted', async (t) => {
  const w = setUp(t);
  const due = addDraft(w, { closesAt: ago(2) });
  const unfired = addDraft(w, closedRow(WEEK_HOURS + 24));
  const practice = addDraft(w, closedRow(WEEK_HOURS + 24, true));
  fire(w, practice);
  const fired = addDraft(w, closedRow(WEEK_HOURS + 24));
  fire(w, fired);
  const recent = addDraft(w, closedRow(48));
  fire(w, recent);
  const live = addDraft(w);
  // A limiter row from three hours ago goes; this hour's stays.
  for (const hour of ['2026-12-12T15:00:00.000Z', '2026-12-12T18:00:00.000Z']) w.db.rows("INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, 'test-key', 3)", hour);

  const got = await list(w);
  assert.deepEqual(got.body.cleanup, { closed: 1, frozen: 1, deleted: 2 });
  assert.deepEqual(
    got.body.drafts.map((row) => [row.id, row.status]),
    [
      [String(live), 'live'],
      [String(recent), 'closed'],
      [String(fired), 'frozen'],
      [String(due), 'closed'],
    ],
  );
  assert.deepEqual(w.db.rows('SELECT status, closed_at FROM drafts WHERE id = ?1', due), [{ status: 'closed', closed_at: NOW.toISOString() }]);
  for (const gone of [unfired, practice]) assert.ok(Object.values(rowsOf(w, gone)).every((n) => n === 0), `draft ${gone} is deleted with its rows`);
  assert.deepEqual([rowsOf(w, fired).draft_hosts, rowsOf(w, fired).draft_pods, rowsOf(w, recent).draft_hosts], [0, 1, 1], 'freezing deletes the links and keeps the pods');
  assert.deepEqual(w.db.rows('SELECT window_start FROM draft_limits'), [{ window_start: '2026-12-12T18:00:00.000Z' }]);
  assert.deepEqual(got.body.checks.filter((line) => !line.ok), []);
});

/** A marker that does not match the address (section 9, Previews), and the base URL to send from. */
const MISMATCHES: { name: string; marker: string | null; base: string }[] = [
  { name: 'no marker', marker: null, base: ADMIN },
  { name: 'a production marker on a preview address', marker: 'production', base: ADMIN },
  { name: 'a preview marker on theludarium.com', marker: 'preview', base: PRODUCTION },
];

for (const m of MISMATCHES) {
  test(`owner list, ${m.name}: clean-up writes nothing, and no draft or error is read`, async (t) => {
    const w = setUp(t, { db: { marker: m.marker } });
    addDraft(w, { closesAt: ago(2) });
    addDraft(w, closedRow(WEEK_HOURS + 24));
    addError(w, ago(1));
    w.db.rows("INSERT INTO draft_limits (window_start, key_hash, count) VALUES ('2026-12-12T15:00:00.000Z', 'test-key', 3)");
    const before = w.db.dump();
    const got = await list(w, m.base);
    assert.deepEqual(w.db.dump(), before, `${m.name}: nothing written`);
    assert.deepEqual([got.status, got.body.cleanup, got.body.drafts, got.body.errors], [200, { failed: CLEANUP_NOTES.marker }, [], []], m.name);
    assert.deepEqual([got.body.checks[AT.marker].ok, says(got.body, 'errors')], [false, UNMARKED], m.name);
  });
}

test('owner list: a clean-up that throws is logged, and the list still answers with its checks', async (t) => {
  const w = setUp(t);
  failFirstBatch(w);
  const got = await list(w);
  assert.deepEqual([got.status, got.body.cleanup], [200, { failed: CLEANUP_NOTES.failed }]);
  assert.deepEqual(
    got.body.errors.map((row) => [row.route, row.code, row.detail, row.draftId, row.at]),
    [[LIST_ROUTE, 'thrown', LOCKED, null, NOW.toISOString()]],
  );
  assert.deepEqual(
    got.body.checks.filter((line) => !line.ok).map((line) => line.says),
    ['1 error in the last 24 hours; the newest are listed under errors.'],
  );
  const [line = ''] = logLines(w.log);
  assert.ok(line.startsWith(`Drafts: ${LIST_ROUTE} failed `), line);
});

test('owner list: a D1 error outside clean-up answers 503 with a sentence and is logged', async (t) => {
  const w = setUp(t);
  const db = w.db;
  w.env.DRAFTS_DB = {
    prepare: (sql: string) => {
      if (sql.includes('sqlite_master')) throw new Error(LOCKED);
      return db.prepare(sql);
    },
    batch: (statements: D1Statement[]) => db.batch(statements),
  };
  refused(await list(w), 503, OWNER_ERRORS.failed);
  assert.deepEqual(w.db.rows('SELECT route, code, detail, draft_id FROM draft_errors'), [{ route: LIST_ROUTE, code: 'thrown', detail: LOCKED, draft_id: null }]);
});

test('NEWEST_MIGRATION is the newest file in migrations-drafts/, and DRAFT_TABLES are the tables it makes', (t) => {
  const files = readdirSync(new URL('../../migrations-drafts/', import.meta.url))
    .filter((name) => name.endsWith('.sql'))
    .sort();
  assert.equal(files.at(-1), NEWEST_MIGRATION);
  const w = setUp(t, { migrations: null });
  const made = w.db.rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").map((row) => String(row.name));
  assert.deepEqual(made, [...DRAFT_TABLES].sort());
});

// ---------- delete ----------

test('delete: removes the draft and every row in it in one query; the other draft and the error log stay', async (t) => {
  const w = setUp(t);
  const gone = addDraft(w);
  fire(w, gone);
  const kept = addDraft(w);
  fire(w, kept);
  addError(w, ago(1), gone);
  const keptRows = rowsOf(w, kept);
  assert.deepEqual(
    ['drafts', 'draft_hosts', 'draft_players', 'draft_cubes', 'draft_flights', 'draft_pods', 'draft_seats'].map((table) => rowsOf(w, gone)[table] > 0),
    [true, true, true, true, true, true, true],
  );
  w.db.meter.reset();
  const got = await remove(w, String(gone));
  assert.deepEqual([got.status, got.body], [200, { deleted: String(gone) }]);
  assert.equal(w.db.meter.queries, 1, 'the marker and the delete in one batch');
  assert.ok(Object.values(rowsOf(w, gone)).every((n) => n === 0), JSON.stringify(rowsOf(w, gone)));
  assert.deepEqual(rowsOf(w, kept), keptRows);
  assert.equal(w.db.rows('SELECT COUNT(*) AS n FROM draft_errors WHERE draft_id = ?1', gone)[0].n, 1, 'errors outlive their draft');

  // A retry finds no row: "No such draft.", and the draft is gone either way.
  refused(await remove(w, String(gone)), 404, OWNER_ERRORS.noDraft);
});

test('delete: an unknown id is "No such draft.", and so is a malformed one, with no query', async (t) => {
  const w = setUp(t);
  const draft = addDraft(w);
  refused(await remove(w, String(draft + 1)), 404, OWNER_ERRORS.noDraft);
  w.db.meter.reset();
  for (const id of ['0', '01', '-1', '1.5', '1e3', 'abc', '1234567890123456', '']) refused(await remove(w, id), 404, OWNER_ERRORS.noDraft, `id "${id}"`);
  assert.equal(w.db.meter.queries, 0);
  assert.equal(rowsOf(w, draft).drafts, 1);
});

for (const m of MISMATCHES) {
  test(`delete, ${m.name}: 503 with a sentence, and nothing deleted`, async (t) => {
    const w = setUp(t, { db: { marker: m.marker } });
    const draft = addDraft(w);
    fire(w, draft);
    const before = w.db.dump();
    const sentence = m.marker === null ? OWNER_ERRORS.noMarker : OWNER_ERRORS.otherMarker;
    refused(await remove(w, String(draft), m.base), 503, sentence, m.name);
    // An unknown id gets the same answer: the marker decides first.
    refused(await remove(w, String(draft + 1), m.base), 503, sentence, `${m.name}, unknown id`);
    assert.deepEqual(w.db.dump(), before, `${m.name}: nothing deleted`);
  });
}

test('delete: with no DRAFTS_DB binding, 503 names it', async (t) => {
  const w = setUp(t, { env: { DRAFTS_DB: undefined } });
  refused(await remove(w, '1'), 503, OWNER_ERRORS.notBound);
  assert.equal(logLines(w.log).length, 1, 'one console line');
});

test('delete: with no drafts tables, 503 names them', async (t) => {
  const w = setUp(t, { db: { empty: true }, migrations: null });
  refused(await remove(w, '1'), 503, OWNER_ERRORS.noTables);
  assert.equal(logLines(w.log).length, 1, 'one console line');
});

test('delete: a D1 error answers 503, is logged with the draft id, and deletes nothing', async (t) => {
  const w = setUp(t);
  const draft = addDraft(w);
  failFirstBatch(w);
  refused(await remove(w, String(draft)), 503, OWNER_ERRORS.failed);
  assert.deepEqual(w.db.rows('SELECT route, code, detail, draft_id FROM draft_errors'), [{ route: DELETE_ROUTE, code: 'thrown', detail: LOCKED, draft_id: draft }]);
  assert.equal(rowsOf(w, draft).drafts, 1);
});
