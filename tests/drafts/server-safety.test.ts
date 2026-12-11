// Safety rules of the Cube drafts server, across every route (DATA-AND-API.md section 9): missing setup (no
// DRAFTS_DB, no tables, no marker or the other place's marker, no site DB, settings that are missing or wrong), the
// drafts headers on every answer and none on the admin middleware's own refusals, request trust (media type, a
// capped chunked body, UTF-8, the exact cookie), the error log (one masked row per thrown error, trimmed to 500),
// query budgets measured with `metered`, and clean-up's bounds. Every answer a drafts route gives here is checked
// for the drafts headers as it is read. Each test builds its own world; random bytes are seeded, and the clash test
// scripts them.
// Spec: docs/drafts/DATA-AND-API.md sections 3, 5, 7, 9 and 12 (the server-safety.test.ts row).
// Run: node --test tests/drafts/server-safety.test.ts
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { onRequestGet as snapshotRoute, onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { onRequestGet as versionRoute } from '../../functions/api/drafts/[slug]/version.ts';
import { onRequestPost as doorRoute } from '../../functions/api/drafts/door.ts';
import { onRequestPost as createRoute } from '../../functions/api/drafts/index.ts';
import { onRequest as adminGuard } from '../../functions/api/where-we-play/admin/_middleware.ts';
import { onRequestDelete as ownerDeleteRoute } from '../../functions/api/where-we-play/admin/drafts/[id].ts';
import { onRequestGet as ownerListRoute } from '../../functions/api/where-we-play/admin/drafts/index.ts';
import {
  DEVICE_COOKIE,
  DOOR_ALPHABET,
  DRAFT_LIMITS,
  DRAFT_MESSAGES,
  DRAFTS_HEADER,
  PER_HOUR,
  type DoorAnswer,
  type OwnerDeleteAnswer,
  type OwnerList,
  type Snapshot,
  type VersionAnswer,
  type WriteAnswer,
} from '../../src/lib/drafts/shared.ts';
import type { DraftsD1 } from '../../src/server/drafts/env.ts';
import { limitHour, limitKey } from '../../src/server/drafts/limits.ts';
import type { D1Statement } from '../../src/server/where-we-play/env.ts';
import { sha256Hex } from '../../src/server/where-we-play/http.ts';
import { HOST_KEY, IP, LIBRARY, NOW, cookieHeader, hostHeader, jsonRequest, read, refused, token, world, type Answer, type World, type WorldOptions } from './helpers.ts';

// ---------- the fixed parts ----------

const ADMIN = '/api/where-we-play/admin/drafts';
const PRODUCTION = 'https://theludarium.com';
/** Invented settings; none is a real secret. */
const PREVIEW_TOKEN = 'test-admin-preview-token';
const TURNSTILE_SECRET = 'test-turnstile-secret';
const SALT = 'test-salt';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** An instant `ms` from NOW, as the database keeps instants. */
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
/** The error a failing D1 query throws here, unless a test words its own. */
const LOCKED = 'D1_ERROR: database is locked: SQLITE_BUSY';
/** A host key of the right length that is not the world's. */
const WRONG_KEY = 'not-the-host-key-000000000000';

/** A world whose owner routes pass the admin middleware by the preview token, as SETUP.md's preview checks do. */
function setUp(t: TestContext, options: WorldOptions = {}): World {
  const w = world(t, options);
  w.env.WWP_ADMIN_PREVIEW_TOKEN = PREVIEW_TOKEN;
  return w;
}

/** Turnstile's siteverify, passing every check. Call once per test. */
const turnstilePasses = (t: TestContext) => t.mock.method(globalThis, 'fetch', async () => Response.json({ success: true }));

const one = (w: World, sql: string, ...values: unknown[]): Record<string, unknown> => w.db.rows(sql, ...values)[0] ?? {};
const versionOf = (w: World, slug: string) => Number(one(w, 'SELECT version FROM drafts WHERE slug = ?', slug).version);
const consoleLines = (w: World) => w.log.mock.callCount();

// ---------- calling the routes ----------

/** Every drafts answer: JSON, never cached, `X-Drafts: 1` and nosniff (section 7, Rules every route follows; section 9). */
function drafted(got: Answer<unknown>, step: string): void {
  const headers = ['Content-Type', 'Cache-Control', DRAFTS_HEADER, 'X-Content-Type-Options'].map((name) => got.headers.get(name));
  assert.deepEqual(headers, ['application/json; charset=utf-8', 'no-store', '1', 'nosniff'], `${step} (${got.status}): the drafts headers`);
}

/** The admin middleware's own refusal: the site's fail(), with neither drafts header (section 7). */
function sitesOwn(got: Answer<unknown>, status: number, step: string): void {
  assert.equal(got.status, status, `${step}: ${JSON.stringify(got.body)}`);
  assert.equal(typeof got.body.error, 'string', step);
  assert.deepEqual([got.headers.get(DRAFTS_HEADER), got.headers.get('X-Content-Type-Options')], [null, null], `${step}: no drafts headers`);
}

/** An owner route's refusal: a whole sentence, never a drafts code (section 7, Owner routes). */
function sentence(got: Answer<unknown>, status: number, step: string): void {
  const error = got.body.error;
  assert.equal(got.status, status, `${step}: ${JSON.stringify(got.body)}`);
  assert.ok(typeof error === 'string' && /^[A-Z].*\.$/.test(error) && !(error in DRAFT_MESSAGES), `${step}: a sentence, got ${String(error)}`);
}

/** Where a request goes and what it carries beyond what jsonRequest adds: another address, the cookie, the host link. */
type Via = { base?: string; headers?: Record<string, string | null> };

const urlOf = (via: Via, path: string) => (via.base ?? '') + path;
const asPlayer = (device: string, via: Via = {}): Via => ({ ...via, headers: { ...via.headers, ...cookieHeader(device) } });
const asHost = (link: string, via: Via = {}): Via => ({ ...via, headers: { ...via.headers, ...hostHeader(link) } });

/** Reads a drafts answer and checks its headers. */
async function drafts<T>(step: string, response: Promise<Response>): Promise<Answer<T>> {
  const got = await read<T>(response);
  drafted(got, step);
  return got;
}

const create = (w: World, body: unknown, via: Via = {}) =>
  drafts<WriteAnswer>('POST /api/drafts', createRoute({ request: jsonRequest('POST', urlOf(via, '/api/drafts'), body, via.headers), env: w.env, params: {} }));
const door = (w: World, body: unknown, via: Via = {}) =>
  drafts<DoorAnswer>('POST /api/drafts/door', doorRoute({ request: jsonRequest('POST', urlOf(via, '/api/drafts/door'), body, via.headers), env: w.env, params: {} }));
const look = (w: World, slug: string, via: Via = {}) =>
  drafts<Snapshot>('GET /api/drafts/:slug', snapshotRoute({ request: jsonRequest('GET', urlOf(via, `/api/drafts/${slug}`), undefined, via.headers), env: w.env, params: { slug } }));
const poll = (w: World, slug: string, via: Via = {}) =>
  drafts<VersionAnswer>(
    'GET /api/drafts/:slug/version',
    versionRoute({ request: jsonRequest('GET', urlOf(via, `/api/drafts/${slug}/version`), undefined, via.headers), env: w.env, params: { slug } }),
  );
const play = (w: World, slug: string, body: unknown, via: Via = {}) =>
  drafts<WriteAnswer>('POST /api/drafts/:slug', playerRoute({ request: jsonRequest('POST', urlOf(via, `/api/drafts/${slug}`), body, via.headers), env: w.env, params: { slug } }));
const hostDo = (w: World, slug: string, body: unknown, via: Via = {}) =>
  drafts<WriteAnswer>('POST /api/drafts/:slug/host', hostRoute({ request: jsonRequest('POST', urlOf(via, `/api/drafts/${slug}/host`), body, via.headers), env: w.env, params: { slug } }));

/** A request through the admin middleware, as Pages runs it; `reached` says whether the route behind it ran. */
async function guarded(w: World, request: Request, route: () => Promise<Response>): Promise<{ got: Answer<unknown>; reached: boolean }> {
  let reached = false;
  const next = () => {
    reached = true;
    return route();
  };
  const got = await read(adminGuard({ request, env: w.env, params: {}, waitUntil: () => {}, next }));
  return { got, reached };
}

/** The owner list behind the middleware, signed in by the preview token. */
async function ownerList(w: World, via: Via = {}): Promise<Answer<OwnerList>> {
  const request = jsonRequest('GET', urlOf(via, ADMIN), undefined, { 'X-Admin-Token': PREVIEW_TOKEN, ...via.headers });
  const { got, reached } = await guarded(w, request, () => ownerListRoute({ request, env: w.env, params: {} }));
  assert.ok(reached, 'the owner list ran behind the middleware');
  drafted(got, 'GET owner list');
  return got as Answer<OwnerList>;
}

/** The owner delete behind the middleware, signed in by the preview token. */
async function ownerDelete(w: World, id: string, via: Via = {}): Promise<Answer<OwnerDeleteAnswer>> {
  const request = jsonRequest('DELETE', urlOf(via, `${ADMIN}/${id}`), undefined, { 'X-Admin-Token': PREVIEW_TOKEN, ...via.headers });
  const { got, reached } = await guarded(w, request, () => ownerDeleteRoute({ request, env: w.env, params: { id } }));
  assert.ok(reached, 'the owner delete ran behind the middleware');
  drafted(got, 'DELETE owner draft');
  return got as Answer<OwnerDeleteAnswer>;
}

/** A clean-up that wrote nothing: zeros, or a sentence saying why. */
function cleanedNothing(cleanup: OwnerList['cleanup'], step: string): void {
  if ('failed' in cleanup) assert.ok(cleanup.failed.length > 0, step);
  else assert.deepEqual(cleanup, { closed: 0, frozen: 0, deleted: 0 }, step);
}

// ---------- drafts to work on ----------

/** A draft as a test knows it: its slug and row id, its door, the host's link, and its Cube ids by name. */
type Draft = { slug: string; id: string; code: string; key: string; link: string; cubes: Record<string, string> };

let creates = 0;

/** A draft created through the route by a host who does not play: Arcana and Bramble, or the Cubes given. */
async function newDraft(w: World, via: Via = {}, cubes: unknown[] = [{ libraryId: LIBRARY.arcana.id }, { libraryId: LIBRARY.bramble.id }]): Promise<Draft> {
  creates += 1;
  const link = token(`host ${creates}`);
  const got = await create(w, { actionId: w.actionId(), hostToken: link, hostKey: HOST_KEY, turnstileToken: 'turnstile-pass', cubes, title: `Cube night ${creates}` }, via);
  assert.equal(got.status, 200, `create: ${JSON.stringify(got.body).slice(0, 300)}`);
  const doorNow = got.body.host?.door;
  assert.ok(doorNow?.code && doorNow.key, 'the host sees the door');
  const slug = got.body.draft.slug;
  return {
    slug,
    id: String(one(w, 'SELECT id FROM drafts WHERE slug = ?', slug).id),
    code: doorNow.code,
    key: doorNow.key,
    link,
    cubes: Object.fromEntries(got.body.cubes.map((cube) => [cube.name, cube.id])),
  };
}

/** A player joins from a browser of its own; answers that browser's device token. */
async function joined(w: World, d: Draft, handle: string, by: 'code' | 'key', via: Via = {}): Promise<string> {
  const device = token(`${d.slug} ${handle}`);
  const got = await play(w, d.slug, { actionId: w.actionId(), action: 'join', [by]: d[by], handle, deviceToken: device }, via);
  assert.equal(got.status, 200, `join ${handle}: ${JSON.stringify(got.body).slice(0, 300)}`);
  return device;
}

/** A typed code of the right shape that is not this draft's. */
const otherCode = (d: Draft) => (d.code === '22222' ? '33333' : '22222');

/**
 * One call to each drafts route and method but the poll, every body of the right shape, so only the setup can
 * refuse them: creates (a wrong host key included), door lookups (a code that matches nothing included), snapshots
 * as each viewer, joins, a ballot, host writes and rescues.
 */
function everyRoute(w: World, d: Draft, device: string, via: Via = {}): [string, () => Promise<Answer<unknown>>][] {
  const createBody = (hostKey: string, cubes: unknown[]) => ({ actionId: w.actionId(), hostToken: token(`another host ${w.actionId()}`), hostKey, turnstileToken: 'turnstile-pass', cubes });
  const cubeIds = Object.values(d.cubes);
  return [
    ['create with a Library Cube', () => create(w, createBody(HOST_KEY, [{ libraryId: LIBRARY.cinder.id }]), via)],
    ['create with an unlisted Cube', () => create(w, createBody(HOST_KEY, [{ name: 'Driftwood' }]), via)],
    ['create with a wrong host key', () => create(w, createBody(WRONG_KEY, [{ name: 'Driftwood' }]), via)],
    ['door by typed code', () => door(w, { code: d.code }, via)],
    ['door by a typed code that matches nothing', () => door(w, { code: otherCode(d) }, via)],
    ['door by key', () => door(w, { key: d.key }, via)],
    ['snapshot as a stranger', () => look(w, d.slug, via)],
    ['snapshot as a player', () => look(w, d.slug, asPlayer(device, via))],
    ['snapshot as the host', () => look(w, d.slug, asHost(d.link, via))],
    ['join by typed code', () => play(w, d.slug, { actionId: w.actionId(), action: 'join', code: d.code, handle: 'Nia', deviceToken: token('phone Nia') }, via)],
    ['join by a typed code that matches nothing', () => play(w, d.slug, { actionId: w.actionId(), action: 'join', code: otherCode(d), handle: 'Ola', deviceToken: token('phone Ola') }, via)],
    ['join by key', () => play(w, d.slug, { actionId: w.actionId(), action: 'join', key: d.key, handle: 'Pip', deviceToken: token('phone Pip') }, via)],
    ['ballot', () => play(w, d.slug, { actionId: w.actionId(), action: 'ballot', flightId: '1', ranking: cubeIds, avoid: [] }, asPlayer(device, via))],
    ['host door rotate', () => hostDo(w, d.slug, { actionId: w.actionId(), seen: 1, action: 'door', op: 'rotate' }, asHost(d.link, via))],
    ['host close', () => hostDo(w, d.slug, { actionId: w.actionId(), seen: 1, action: 'close' }, asHost(d.link, via))],
    ['rescue', () => hostDo(w, d.slug, { action: 'rescue', actionId: w.actionId(), hostKey: HOST_KEY, code: d.code, token: token('rescuer') }, via)],
    ['rescue with a wrong host key', () => hostDo(w, d.slug, { action: 'rescue', actionId: w.actionId(), hostKey: WRONG_KEY, code: d.code, token: token('rescuer 2') }, via)],
    ['rescue with a code that matches nothing', () => hostDo(w, d.slug, { action: 'rescue', actionId: w.actionId(), hostKey: HOST_KEY, code: otherCode(d), token: token('rescuer 3') }, via)],
  ];
}

/** A draft that no database holds, for routes that never reach one: the shapes are right and nothing else is. */
const NOWHERE: Draft = { slug: 'BCDFGHJKMN', id: '1', code: 'BCDFG', key: 'Kq3vX9wLp2Rt7Yb4Nf8Hs1', link: token('host nowhere'), cubes: { Arcana: '1', Bramble: '2' } };

/**
 * The drafts database, except that a query or batch holding a statement whose SQL `fails` matches throws `message`
 * before anything of it runs, as a D1 error would. Everything else goes through to `db`, its meter included.
 */
function failing(db: World['db'], fails: (sql: string) => boolean, message: string): DraftsD1 {
  const inner = new WeakMap<object, { statement: D1Statement; sql: string }>();
  const wrap = (statement: D1Statement, sql: string): D1Statement => {
    const guard = async <A>(work: () => Promise<A>): Promise<A> => {
      if (fails(sql)) throw new Error(message);
      return work();
    };
    const outer: D1Statement = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values), sql),
      first: <T>() => guard(() => statement.first<T>()),
      all: <T>() => guard(() => statement.all<T>()),
      run: () => guard(() => statement.run()),
    };
    inner.set(outer, { statement, sql });
    return outer;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql), sql),
    batch: async (statements: D1Statement[]) => {
      const found = statements.map((s) => inner.get(s) ?? { statement: s, sql: '' });
      if (found.some((f) => fails(f.sql))) throw new Error(message);
      return db.batch(found.map((f) => f.statement));
    },
  };
}

// ---------- missing setup ----------

test('no DRAFTS_DB: every drafts route and method answers 503 not-set-up with a console line, the poll included; the owner list answers 200 with its binding check false and no rows; the owner delete answers 503 with a sentence', async (t) => {
  const w = setUp(t, { env: { DRAFTS_DB: undefined } });
  const calls: [string, () => Promise<Answer<unknown>>][] = [...everyRoute(w, NOWHERE, token('phone Ada')), ['the poll', () => poll(w, NOWHERE.slug)]];
  for (const [step, send] of calls) {
    const logged = consoleLines(w);
    refused(await send(), 503, 'not-set-up', step);
    assert.ok(consoleLines(w) > logged, `${step}: logged to the console`);
  }
  const list = await ownerList(w);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.checks[0].ok, false, 'the first check is the binding');
  assert.match(list.body.checks[0].says, /DRAFTS_DB/);
  assert.deepEqual([list.body.drafts, list.body.errors], [[], []]);
  cleanedNothing(list.body.cleanup, 'clean-up without a database');
  sentence(await ownerDelete(w, '1'), 503, 'owner delete');
});

test('no drafts tables (bound before the migration): every drafts route answers 503 not-set-up with a console line; the owner list names the missing tables; the owner delete answers 503 with a sentence', async (t) => {
  const w = setUp(t, { db: { empty: true } });
  const calls: [string, () => Promise<Answer<unknown>>][] = [...everyRoute(w, NOWHERE, token('phone Ada')), ['the poll', () => poll(w, NOWHERE.slug)]];
  for (const [step, send] of calls) {
    const logged = consoleLines(w);
    refused(await send(), 503, 'not-set-up', step);
    assert.ok(consoleLines(w) > logged, `${step}: logged to the console`);
  }
  const list = await ownerList(w);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.checks[0].ok, true, 'the binding is there');
  assert.ok(
    list.body.checks.some((check) => !check.ok && /table/i.test(check.says)),
    'a check names the missing tables',
  );
  assert.deepEqual([list.body.drafts, list.body.errors], [[], []]);
  sentence(await ownerDelete(w, '1'), 503, 'owner delete');
  assert.deepEqual(w.db.dump(), {}, 'still no tables');
});

type MarkerCase = { marker: string | null; base?: string; error: 'not-set-up' | 'preview'; logs: boolean };

/**
 * Sets up a world while the marker matches (a draft with two players and a ballot, a draft past its close, a draft
 * closed 8 days ago, an old limiter row and 510 error rows), then stamps `c.marker` and sends every route to
 * `c.base`: every route but the poll and the owner list refuses with `c.error`, the owner list reads no draft or
 * error and names the marker, the owner delete answers 503 with a sentence, a thrown error leaves no error row,
 * and not one row of any table changes.
 */
async function markerRefuses(t: TestContext, c: MarkerCase): Promise<void> {
  const w = setUp(t, { env: { TURNSTILE_SECRET_KEY: TURNSTILE_SECRET, WWP_HASH_SALT: SALT } });
  turnstilePasses(t);
  const d = await newDraft(w);
  const ada = await joined(w, d, 'Ada', 'code');
  await joined(w, d, 'Bo', 'key');
  const ballot = await play(w, d.slug, { actionId: w.actionId(), action: 'ballot', flightId: '1', ranking: [d.cubes.Arcana], avoid: [] }, asPlayer(ada));
  assert.equal(ballot.status, 200);
  const due = await newDraft(w);
  w.db.rows('UPDATE drafts SET closes_at = ? WHERE slug = ?', at(-HOUR), due.slug);
  w.db.rows("INSERT INTO drafts (slug, title, status, closes_at, closed_at, created_at, updated_at) VALUES ('ZZZZZZZZZZ', 'Old night', 'closed', ?, ?, ?, ?)", at(-9 * DAY), at(-8 * DAY), at(-10 * DAY), at(-10 * DAY));
  w.db.rows('INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?, ?, 4)', limitHour(new Date(NOW.getTime() - 3 * HOUR)), 'an old limiter row');
  w.db.exec(
    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 510) INSERT INTO draft_errors (route, code, detail, created_at) SELECT 'GET /api/drafts/:slug', 'thrown', 'an old failure', '2026-12-11T00:00:00.000Z' FROM n;",
  );
  if (c.marker === null) w.db.rows("DELETE FROM draft_meta WHERE name = 'environment'");
  else w.db.rows("UPDATE draft_meta SET value = ? WHERE name = 'environment'", c.marker);
  const via: Via = { base: c.base };
  const before = w.db.dump();

  const calls: [string, () => Promise<Answer<unknown>>][] = [
    ...everyRoute(w, d, ada, via),
    ['a join to a draft past its close', () => play(w, due.slug, { actionId: w.actionId(), action: 'join', key: due.key, handle: 'Ike', deviceToken: token('phone Ike') }, via)],
    ['a host write to a draft past its close', () => hostDo(w, due.slug, { actionId: w.actionId(), seen: 1, action: 'settings', title: 'Late night' }, asHost(due.link, via))],
  ];
  const unlogged: string[] = [];
  for (const [step, send] of calls) {
    const logged = consoleLines(w);
    refused(await send(), 503, c.error, step);
    if (consoleLines(w) === logged) unlogged.push(step);
  }
  if (c.logs) assert.deepEqual(unlogged, [], 'each refusal for the missing marker is logged to the console (section 9, Missing setup)');

  // The poll reads no marker: it still answers, with the stored version and status.
  const polled = await poll(w, d.slug, via);
  assert.equal(polled.status, 200, JSON.stringify(polled.body));
  assert.deepEqual([polled.body.version, polled.body.status], [Number(before.drafts[0].version), 'live']);

  // The owner list reads no draft and no error, names the marker, and its clean-up writes nothing.
  const list = await ownerList(w, via);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual([list.body.drafts, list.body.errors], [[], []]);
  assert.ok(
    list.body.checks.some((check) => !check.ok && /mark|environment|draft_meta/i.test(check.says)),
    `a check names the marker: ${JSON.stringify(list.body.checks)}`,
  );
  cleanedNothing(list.body.cleanup, 'clean-up on the wrong marker');
  sentence(await ownerDelete(w, d.id, via), 503, 'owner delete');

  // A thrown error is answered 503 unavailable and logged to the console; the error log neither inserts nor trims.
  w.env.DRAFTS_DB = failing(w.db, (sql) => !sql.includes('draft_errors'), LOCKED);
  const logged = consoleLines(w);
  refused(await look(w, d.slug, via), 503, 'unavailable', 'a snapshot read that throws');
  assert.ok(consoleLines(w) > logged, 'the thrown error is on the console');
  w.env.DRAFTS_DB = w.db;

  assert.deepEqual(w.db.dump(), before, 'not one row written: writes, the owner delete, clean-up, the limiter and the error log');
}

test('no marker row: every route but the poll and the owner list answers 503 not-set-up with a console line, and nothing is written anywhere', async (t) => {
  await markerRefuses(t, { marker: null, error: 'not-set-up', logs: true });
});

test('a production marker on a preview address: every route but the poll and the owner list answers 503 preview, and nothing is written anywhere', async (t) => {
  await markerRefuses(t, { marker: 'production', error: 'preview', logs: false });
});

test('a preview marker on theludarium.com: every route but the poll and the owner list answers 503 preview, and nothing is written anywhere', async (t) => {
  await markerRefuses(t, { marker: 'preview', base: PRODUCTION, error: 'preview', logs: false });
});

test('the host environment: theludarium.com and www.theludarium.com are production; theludarium.pages.dev, a branch preview and localhost are previews', async (t) => {
  const w = setUp(t, { db: { marker: 'production' }, env: { TURNSTILE_SECRET_KEY: TURNSTILE_SECRET } });
  turnstilePasses(t);
  const d = await newDraft(w, { base: PRODUCTION });
  for (const base of [PRODUCTION, 'https://www.theludarium.com']) {
    assert.equal((await look(w, d.slug, { base })).status, 200, base);
    assert.equal((await door(w, { code: d.code }, { base })).status, 200, base);
  }
  for (const base of ['https://theludarium.pages.dev', 'https://cube-drafts.theludarium.pages.dev', 'http://localhost:8788']) {
    refused(await look(w, d.slug, { base }), 503, 'preview', base);
    refused(await door(w, { code: d.code }, { base }), 503, 'preview', base);
  }
});

test('no site DB: Library creates and add-cube by Library id answer 503 not-set-up; a pickup with unlisted Cubes and every other drafts route work; the admin middleware refuses the owner routes with its own sentence', async (t) => {
  const w = setUp(t, { env: { DB: undefined } });
  const logged = consoleLines(w);
  refused(await create(w, { actionId: w.actionId(), hostToken: token('library host'), hostKey: HOST_KEY, cubes: [{ libraryId: LIBRARY.arcana.id }] }), 503, 'not-set-up', 'a Library create');
  assert.ok(consoleLines(w) > logged, 'logged to the console');

  const d = await newDraft(w, {}, [{ name: 'Driftwood' }, { name: 'Ember' }]);
  assert.equal((await door(w, { code: d.code })).status, 200, 'door by code');
  assert.equal((await door(w, { key: d.key })).status, 200, 'door by key');
  const ada = await joined(w, d, 'Ada', 'code');
  await joined(w, d, 'Bo', 'key');
  assert.equal((await play(w, d.slug, { actionId: w.actionId(), action: 'ballot', flightId: '1', ranking: [d.cubes.Ember], avoid: [] }, asPlayer(ada))).status, 200, 'ballot');
  assert.equal((await look(w, d.slug, asHost(d.link))).status, 200, 'snapshot');
  assert.equal((await poll(w, d.slug)).status, 200, 'poll');
  const hosted = (body: Record<string, unknown>) => hostDo(w, d.slug, { actionId: w.actionId(), seen: versionOf(w, d.slug), ...body }, asHost(d.link));
  assert.equal((await hosted({ action: 'add-cube', name: 'Fen Cube' })).status, 200, 'add-cube by name');
  refused(await hosted({ action: 'add-cube', libraryId: LIBRARY.cinder.id }), 503, 'not-set-up', 'add-cube by Library id');
  assert.equal((await hostDo(w, d.slug, { action: 'rescue', actionId: w.actionId(), hostKey: HOST_KEY, code: d.code, token: token('rescuer') })).status, 200, 'rescue');
  assert.equal((await hosted({ action: 'close' })).status, 200, 'close');

  for (const request of [jsonRequest('GET', ADMIN, undefined, { 'X-Admin-Token': PREVIEW_TOKEN }), jsonRequest('DELETE', `${ADMIN}/${d.id}`, undefined, { 'X-Admin-Token': PREVIEW_TOKEN })]) {
    const { got, reached } = await guarded(w, request, () => ownerListRoute({ request, env: w.env, params: {} }));
    sitesOwn(got, 503, `${request.method} owner route without DB`);
    assert.equal(got.body.error, 'The DB binding is missing.');
    assert.equal(reached, false, 'the route never ran');
  }
});

test('missing or wrong settings: a host key under 24 characters stops key-mode creates and every rescue; a DRAFTS_CREATE other than key, open or closed stops creates (empty means key); open mode needs the Turnstile secret and the salt; key mode on theludarium.com needs the Turnstile secret', async (t) => {
  const w = setUp(t);
  const d = await newDraft(w);
  let n = 0;
  const createBody = (extra: Record<string, unknown> = {}) => {
    n += 1;
    return { actionId: w.actionId(), hostToken: token(`settings host ${n}`), hostKey: HOST_KEY, turnstileToken: 'turnstile-pass', cubes: [{ name: 'Driftwood' }], ...extra };
  };
  const rescue = () => hostDo(w, d.slug, { action: 'rescue', actionId: w.actionId(), hostKey: w.env.DRAFTS_HOST_KEY, code: d.code, token: token(`rescuer ${w.actionId()}`) });
  const notSetUp = async (step: string, send: () => Promise<Answer<unknown>>) => {
    const logged = consoleLines(w);
    refused(await send(), 503, 'not-set-up', step);
    assert.ok(consoleLines(w) > logged, `${step}: logged to the console`);
  };

  w.env.DRAFTS_HOST_KEY = HOST_KEY.slice(0, DRAFT_LIMITS.hostKey.min - 1);
  await notSetUp('key mode with a short host key', () => create(w, createBody({ hostKey: w.env.DRAFTS_HOST_KEY })));
  for (const mode of ['key', 'open', 'closed']) {
    w.env.DRAFTS_CREATE = mode;
    w.env.TURNSTILE_SECRET_KEY = TURNSTILE_SECRET;
    w.env.WWP_HASH_SALT = SALT;
    await notSetUp(`rescue in ${mode} mode with a short host key`, rescue);
  }
  w.env.DRAFTS_CREATE = undefined;
  w.env.TURNSTILE_SECRET_KEY = undefined;
  w.env.WWP_HASH_SALT = undefined;
  w.env.DRAFTS_HOST_KEY = HOST_KEY.slice(0, DRAFT_LIMITS.hostKey.min);
  assert.equal((await create(w, createBody({ hostKey: w.env.DRAFTS_HOST_KEY }))).status, 200, 'a host key of exactly 24 characters');
  w.env.DRAFTS_HOST_KEY = HOST_KEY;

  w.env.DRAFTS_CREATE = '';
  assert.equal((await create(w, createBody())).status, 200, 'an empty DRAFTS_CREATE is key mode');
  for (const mode of ['Key', 'sometimes', ' open']) {
    w.env.DRAFTS_CREATE = mode;
    await notSetUp(`DRAFTS_CREATE ${JSON.stringify(mode)}`, () => create(w, createBody()));
  }
  w.env.DRAFTS_CREATE = 'closed';
  refused(await create(w, createBody()), 403, 'creation-closed');
  assert.equal((await rescue()).status, 200, 'rescue works while creation is closed');

  turnstilePasses(t);
  w.env.DRAFTS_CREATE = 'open';
  w.env.WWP_HASH_SALT = SALT;
  await notSetUp('open mode without the Turnstile secret', () => create(w, createBody()));
  w.env.TURNSTILE_SECRET_KEY = TURNSTILE_SECRET;
  w.env.WWP_HASH_SALT = undefined;
  await notSetUp('open mode without the salt', () => create(w, createBody()));
  w.env.WWP_HASH_SALT = SALT;
  assert.equal((await create(w, createBody())).status, 200, 'open mode with both');

  // Key mode on theludarium.com, the marker stamped for production: the Turnstile secret is required.
  w.env.DRAFTS_CREATE = undefined;
  w.env.TURNSTILE_SECRET_KEY = undefined;
  w.db.rows("UPDATE draft_meta SET value = 'production' WHERE name = 'environment'");
  await notSetUp('key mode on theludarium.com without the Turnstile secret', () => create(w, createBody(), { base: PRODUCTION }));
  w.env.TURNSTILE_SECRET_KEY = TURNSTILE_SECRET;
  assert.equal((await create(w, createBody(), { base: PRODUCTION })).status, 200, 'with it');
});

// ---------- headers ----------

test('the drafts headers: every drafts refusal carries them (400, 401, 403, 404, 409, 429, 503), and so does every answer of the owner routes; refusals the admin middleware makes itself (cross-site, Access, the site DB) carry neither', async (t) => {
  const w = setUp(t);
  const d = await newDraft(w);
  const ada = await joined(w, d, 'Ada', 'code');
  // Each answer is read through drafts(), which checks the headers.
  refused(await door(w, '{"code":'), 400, 'bad');
  refused(await look(w, d.slug, asHost(token('a link from nowhere'))), 401, 'host');
  refused(await play(w, d.slug, { actionId: w.actionId(), action: 'release' }), 401, 'not-joined');
  refused(await play(w, d.slug, { actionId: w.actionId(), action: 'release' }, asPlayer(ada, { headers: { 'Sec-Fetch-Site': 'cross-site' } })), 403, 'cross-site');
  refused(await hostDo(w, d.slug, { actionId: w.actionId(), seen: 1, action: 'close' }, asHost(d.link, { headers: { 'Sec-Fetch-Site': 'same-site' } })), 403, 'cross-site');
  refused(await look(w, 'BCDFGHJKMN'), 404, 'gone');
  refused(await door(w, { code: otherCode(d) }), 404, 'door');
  refused(await play(w, d.slug, { actionId: w.actionId(), action: 'join', code: d.code, handle: 'Ada', deviceToken: token('another Ada') }), 409, 'name-taken');
  w.db.rows(
    'INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?, ?, ?) ON CONFLICT (window_start, key_hash) DO UPDATE SET count = excluded.count',
    limitHour(new Date()),
    await limitKey(w.env, 'door-fail', `v4:${IP}`),
    PER_HOUR.doorFail,
  );
  const slow = await door(w, { code: otherCode(d) });
  refused(slow, 429, 'slow');
  assert.ok(Number(slow.body.retryAfterMs) > 0, 'retryAfterMs');
  w.env.DRAFTS_CREATE = 'sometimes';
  refused(await create(w, { actionId: w.actionId(), hostToken: token('host 2'), hostKey: HOST_KEY, cubes: [{ name: 'Driftwood' }] }), 503, 'not-set-up');

  // The owner routes' own answers, success and refusal.
  assert.equal((await ownerList(w)).status, 200);
  sentence(await ownerDelete(w, '999'), 404, 'an unknown draft');
  assert.equal((await ownerDelete(w, '999')).body.error, 'No such draft.');
  assert.deepEqual((await ownerDelete(w, d.id)).body, { deleted: d.id });

  // The middleware's own refusals, before any owner route runs.
  const crossSite = jsonRequest('DELETE', `${ADMIN}/1`, undefined, { 'X-Admin-Token': PREVIEW_TOKEN, 'Sec-Fetch-Site': 'cross-site' });
  let guard = await guarded(w, crossSite, () => ownerDeleteRoute({ request: crossSite, env: w.env, params: { id: '1' } }));
  sitesOwn(guard.got, 403, 'a cross-site owner delete');
  assert.equal(guard.got.body.error, 'That request came from another site.');
  assert.equal(guard.reached, false);
  const noAccess = jsonRequest('GET', ADMIN);
  guard = await guarded(w, noAccess, () => ownerListRoute({ request: noAccess, env: w.env, params: {} }));
  sitesOwn(guard.got, 401, 'the owner list without Access');
  assert.equal(guard.reached, false);
  w.env.DB = undefined;
  const noDb = jsonRequest('GET', ADMIN, undefined, { 'X-Admin-Token': PREVIEW_TOKEN });
  guard = await guarded(w, noDb, () => ownerListRoute({ request: noDb, env: w.env, params: {} }));
  sitesOwn(guard.got, 503, 'the owner list without the site DB');
  assert.equal(guard.reached, false);
});

// ---------- request trust ----------

/** A body sent as a stream in 4 KB chunks with no Content-Length, as a chunked upload arrives. */
function chunked(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(sent, sent + 4096));
      sent += 4096;
    },
  });
}

const encode = (text: string) => new TextEncoder().encode(text);

test('request trust: the media type is exactly application/json in any case; a body is capped at 65,536 bytes even when chunked; bytes that are not UTF-8 are refused; the cookie is read by its exact name and a name sent twice counts as none', async (t) => {
  const w = setUp(t);
  const d = await newDraft(w);
  const ada = await joined(w, d, 'Ada', 'code');
  const before = w.db.dump();

  // Every POST route refuses any other media type with 400 bad, and nothing is written or counted.
  const posts: [string, (headers: Record<string, string | null>) => Promise<Answer<unknown>>][] = [
    ['create', (headers) => create(w, { actionId: w.actionId(), hostToken: token('host 2'), hostKey: HOST_KEY, cubes: [{ name: 'Driftwood' }] }, { headers })],
    ['door', (headers) => door(w, { code: otherCode(d) }, { headers })],
    ['join', (headers) => play(w, d.slug, { actionId: w.actionId(), action: 'join', code: otherCode(d), handle: 'Bo', deviceToken: token('phone Bo') }, { headers })],
    ['ballot', (headers) => play(w, d.slug, { actionId: w.actionId(), action: 'ballot', flightId: '1', ranking: [d.cubes.Arcana] }, asPlayer(ada, { headers }))],
    ['host', (headers) => hostDo(w, d.slug, { actionId: w.actionId(), seen: versionOf(w, d.slug), action: 'close' }, asHost(d.link, { headers }))],
    ['rescue', (headers) => hostDo(w, d.slug, { action: 'rescue', actionId: w.actionId(), hostKey: WRONG_KEY, code: otherCode(d), token: token('rescuer') }, { headers })],
  ];
  for (const type of ['text/plain;x=json', 'text/plain', 'text/json', 'application/x-json', 'application/jsonp', 'application/json-patch+json', 'multipart/form-data; boundary=json', null]) {
    for (const [route, send] of posts) refused(await send({ 'Content-Type': type }), 400, 'bad', `${route} sent as ${String(type)}`);
  }
  assert.deepEqual(w.db.dump(), before, 'refused bodies write and count nothing');
  assert.equal((await door(w, { code: d.code }, { headers: { 'Content-Type': 'Application/JSON; Charset=UTF-8' } })).status, 200, 'any case, with a parameter');

  // The cap counts the bytes of the stream, chunked and with no Content-Length.
  const padded = (bytes: number) => {
    const head = `{"code":"${d.code}","pad":"`;
    return encode(head + ' '.repeat(bytes - head.length - 2) + '"}');
  };
  assert.equal(padded(DRAFT_LIMITS.bodyBytes).length, 65_536);
  assert.equal((await door(w, chunked(padded(DRAFT_LIMITS.bodyBytes)))).status, 200, 'a chunked body of exactly 65,536 bytes');
  refused(await door(w, chunked(padded(DRAFT_LIMITS.bodyBytes + 1))), 400, 'bad', 'a chunked body one byte over');
  refused(await door(w, chunked(padded(4 * DRAFT_LIMITS.bodyBytes))), 400, 'bad', 'a chunked body of 256 KB');
  refused(await door(w, padded(DRAFT_LIMITS.bodyBytes + 1)), 400, 'bad', 'a whole body one byte over');

  // Bytes that are not UTF-8.
  for (const bad of [[0xc3, 0x28], [0xff], [0xed, 0xa0, 0x80]]) {
    const body = new Uint8Array([...encode(`{"code":"${d.code}","pad":"`), ...bad, ...encode('"}')]);
    refused(await door(w, body), 400, 'bad', `bytes ${bad.join(' ')}`);
  }

  // The cookie by its exact name: once, it holds Ada; twice, or under a near name, it holds no one.
  assert.equal((await look(w, d.slug, asPlayer(ada))).body.me?.playerId !== undefined, true, 'the cookie holds Ada');
  for (const cookie of [`${DEVICE_COOKIE}=${ada}; ${DEVICE_COOKIE}=${ada}`, `x${DEVICE_COOKIE}=${ada}`, `${DEVICE_COOKIE}x=${ada}`, `${DEVICE_COOKIE.toLowerCase()}=${ada}`]) {
    assert.equal((await look(w, d.slug, { headers: { Cookie: cookie } })).body.me, null, cookie);
    refused(await play(w, d.slug, { actionId: w.actionId(), action: 'release' }, { headers: { Cookie: cookie } }), 401, 'not-joined', cookie);
  }
  // A deviceToken that is sent must pass isToken, even when a valid cookie came with it.
  refused(await play(w, d.slug, { actionId: w.actionId(), action: 'join', code: d.code, handle: 'Ada', deviceToken: 'short' }, asPlayer(ada)), 400, 'bad', 'a bad deviceToken beside a valid cookie');
});

// ---------- the error log ----------

test('a thrown D1 error: 503 unavailable, one console line and one draft_errors row (with the draft id once loaded), every secret of the request masked, long runs masked as tokens, the detail cut to 300 with no part of a secret left', async (t) => {
  const w = setUp(t);
  const d = await newDraft(w);
  const ada = await joined(w, d, 'Ada', 'code');
  const db = w.db;
  const run = 'Q'.repeat(48);
  // The first secret starts at character 290 of the raw message, so a cut made before masking would leave part of it.
  const message = (secrets: string[]) => `D1_ERROR: ${run} ${'disk word '.repeat(23)}.${secrets.join(' ')} ${'tail '.repeat(40)}: SQLITE_IOERR`;
  assert.equal(message(['X']).indexOf('.X') + 1, 290);
  const actionsInsert = (sql: string) => /INSERT INTO draft_actions/i.test(sql);
  const cases: { step: string; secrets: string[]; fails: (sql: string) => boolean; draftId: number | null | undefined; send: () => Promise<Answer<unknown>> }[] = [
    {
      step: 'a player write',
      secrets: [ada],
      fails: actionsInsert,
      draftId: Number(d.id),
      send: () => play(w, d.slug, { actionId: w.actionId(), action: 'ballot', flightId: '1', ranking: [d.cubes.Arcana], avoid: [] }, asPlayer(ada)),
    },
    {
      step: 'a join by typed code',
      secrets: [d.code, token('phone Bo')],
      fails: actionsInsert,
      draftId: Number(d.id),
      send: () => play(w, d.slug, { actionId: w.actionId(), action: 'join', code: d.code, handle: 'Bo', deviceToken: token('phone Bo') }),
    },
    {
      step: 'a host write',
      secrets: [d.link],
      fails: actionsInsert,
      draftId: Number(d.id),
      send: () => hostDo(w, d.slug, { actionId: w.actionId(), seen: versionOf(w, d.slug), action: 'settings', title: 'Late Cube' }, asHost(d.link)),
    },
    {
      step: 'a create',
      secrets: [HOST_KEY, token('second host')],
      fails: (sql) => /INSERT INTO drafts\b/i.test(sql),
      draftId: null,
      send: () => create(w, { actionId: w.actionId(), hostToken: token('second host'), hostKey: HOST_KEY, cubes: [{ name: 'Driftwood' }] }),
    },
    {
      step: 'a snapshot read',
      secrets: [d.link],
      fails: (sql) => !sql.includes('draft_errors'),
      draftId: undefined,
      send: () => look(w, d.slug, asHost(d.link)),
    },
  ];
  for (const c of cases) {
    const rows = db.rows('SELECT id FROM draft_errors').length;
    const lines = consoleLines(w);
    w.env.DRAFTS_DB = failing(db, c.fails, message(c.secrets));
    refused(await c.send(), 503, 'unavailable', c.step);
    w.env.DRAFTS_DB = db;
    const added = db.rows('SELECT code, detail, draft_id FROM draft_errors ORDER BY id').slice(rows);
    assert.equal(added.length, 1, `${c.step}: one row`);
    const [row] = added;
    const detail = String(row.detail);
    assert.equal(row.code, 'thrown', c.step);
    if (c.draftId !== undefined) assert.equal(row.draft_id, c.draftId, `${c.step}: the draft id`);
    assert.ok(detail.length <= 300, `${c.step}: ${detail.length} characters`);
    assert.ok(detail.includes('[secret]') && detail.includes('[token]'), `${c.step}: masked: ${detail}`);
    assert.equal(w.log.mock.callCount() - lines, 1, `${c.step}: one console line`);
    const consoleText = w.log.mock.calls
      .slice(lines)
      .flatMap((call) => call.arguments.map((part) => (part instanceof Error ? `${part.message} ${part.stack}` : String(part))))
      .join(' ');
    for (const secret of c.secrets) {
      assert.ok(!detail.includes(secret.slice(0, Math.min(secret.length, 8))), `${c.step}: part of a secret in the detail: ${detail}`);
      assert.ok(!consoleText.includes(secret), `${c.step}: a secret on the console`);
    }
    assert.ok(!consoleText.includes(run), `${c.step}: the long run on the console`);
  }
});

test('the error log keeps the newest 500 rows: one more error trims the oldest', async (t) => {
  const w = setUp(t);
  const d = await newDraft(w);
  w.db.exec(
    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 600) INSERT INTO draft_errors (route, code, detail, created_at) SELECT 'GET /api/drafts/:slug', 'thrown', 'an old failure', '2026-12-11T00:00:00.000Z' FROM n;",
  );
  w.env.DRAFTS_DB = failing(w.db, (sql) => !sql.includes('draft_errors'), LOCKED);
  refused(await look(w, d.slug), 503, 'unavailable');
  w.env.DRAFTS_DB = w.db;
  assert.deepEqual(one(w, 'SELECT COUNT(*) AS n, MIN(id) AS first, MAX(id) AS last FROM draft_errors'), { n: 500, first: 102, last: 601 });
});

// ---------- budgets ----------

test('budgets: through a 24-player night every write, each action kind, stays under 10 queries and binds at most 100 values; the poll is 1 query of 1 row; a snapshot is 1 query for every viewer', async (t) => {
  const w = setUp(t);
  const m = w.db.meter;
  const spent: string[] = [];
  /** Sends one request on a fresh meter and checks its answer and its budget. */
  async function measure<T>(step: string, send: () => Promise<Answer<T>>, status = 200): Promise<Answer<T>> {
    m.reset();
    const got = await send();
    assert.equal(got.status, status, `${step}: ${JSON.stringify(got.body).slice(0, 300)}`);
    assert.ok(m.queries < 10, `${step}: ${m.queries} queries`);
    assert.ok(m.maxValues <= 100, `${step}: a statement bound ${m.maxValues} values`);
    spent.push(`${step}: ${m.queries}`);
    return got;
  }
  const link = token('host');
  const hosting = asHost(link);
  const made = await measure('create', () =>
    create(w, { actionId: w.actionId(), hostToken: link, hostKey: HOST_KEY, cubes: [{ libraryId: LIBRARY.arcana.id }, { libraryId: LIBRARY.bramble.id }, { name: 'Driftwood' }], title: 'Tuesday Cube' }),
  );
  const slug = made.body.draft.slug;
  let { code, key } = made.body.host!.door as { code: string; key: string };
  const flightId = made.body.flights[0].id;
  const cubeOf = (name: string, cubes: { id: string; name: string }[]) => cubes.find((cube) => cube.name === name)!.id;
  const devices = new Map<string, string>();
  const ids = new Map<string, string>();
  const handleOf = (id: string) => [...ids].find(([, value]) => value === id)![0];
  const playerId = (handle: string) => String(one(w, 'SELECT p.id FROM draft_players p JOIN drafts d ON d.id = p.draft_id WHERE d.slug = ? AND p.handle = ?', slug, handle).id);
  const holdOf = async (device: string) => String(one(w, 'SELECT id FROM draft_holds WHERE device_hash = ?', await sha256Hex(`drafts-device:${slug}:${device}`)).id);
  const as = (handle: string, step: string, body: Record<string, unknown>) => measure(step, () => play(w, slug, { actionId: w.actionId(), ...body }, asPlayer(devices.get(handle)!)));
  const send = (step: string, body: Record<string, unknown>, status = 200) => measure(step, () => hostDo(w, slug, { actionId: w.actionId(), seen: versionOf(w, slug), ...body }, hosting), status);

  // 25 joins, by typed code and by key; the door route; a rename and a leave.
  const handles = ['Ada', 'Ann', 'Ben', 'Bo', 'Cam', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ike', 'Jo', 'Kit', 'Lou', 'Max', 'Ned', 'Oz', 'Pia', 'Quin', 'Rex', 'Sam', 'Tia', 'Uma', 'Zed'];
  for (const [i, handle] of handles.entries()) {
    const device = token(`phone ${handle}`);
    devices.set(handle, device);
    const by = i % 2 === 0 ? { code } : { key };
    await measure(`join ${handle} by ${i % 2 === 0 ? 'code' : 'key'}`, () => play(w, slug, { actionId: w.actionId(), action: 'join', ...by, handle, deviceToken: device }));
    if (i % 2 === 0) assert.ok(m.queries <= 5, `a join by typed code: ${m.queries} queries (section 9 says 5)`);
    ids.set(handle, playerId(handle));
  }
  await measure('door by code', () => door(w, { code }));
  await measure('door by key', () => door(w, { key }));
  await as('Zed', 'rename', { action: 'rename', handle: 'Zed B' });
  await as('Zed', 'leave', { action: 'leave' });

  // Ada's other browsers: the tablet is contested, then confirmed; the laptop is contested, then removed, which locks
  // Ada; the host unlocks her; the tablet releases.
  const tablet = token('tablet Ada');
  const laptop = token('laptop Ada');
  await measure('reattach the tablet', () => play(w, slug, { actionId: w.actionId(), action: 'reattach', key, playerId: ids.get('Ada'), deviceToken: tablet }));
  m.reset();
  assert.equal((await look(w, slug, asPlayer(tablet))).body.me?.contested, true);
  assert.equal(m.queries, 1, 'a snapshot as a contested hold is 1 query');
  await send('confirm-hold', { action: 'confirm-hold', holdId: await holdOf(tablet) });
  await measure('reattach the laptop', () => play(w, slug, { actionId: w.actionId(), action: 'reattach', code, playerId: ids.get('Ada'), deviceToken: laptop }));
  await send('remove-hold', { action: 'remove-hold', holdId: await holdOf(laptop) });
  await send('lock-player', { action: 'lock-player', playerId: ids.get('Ada'), locked: false });
  await measure('release', () => play(w, slug, { actionId: w.actionId(), action: 'release' }, asPlayer(tablet)));

  // Ballots, one the host sets, settings, the door, links, Cubes and players.
  const cubes = made.body.cubes;
  for (const [i, handle] of handles.slice(0, 23).entries()) {
    const ranking = i % 2 === 0 ? [cubeOf('Arcana', cubes), cubeOf('Bramble', cubes)] : [cubeOf('Bramble', cubes), cubeOf('Driftwood', cubes)];
    await as(handle, `ballot ${handle}`, { action: 'ballot', flightId, ranking, avoid: [] });
  }
  await send('set-ballot', { action: 'set-ballot', playerId: ids.get('Uma'), flightId, ranking: [cubeOf('Driftwood', cubes)], avoid: [] });
  await send('settings', { action: 'settings', title: 'Tuesday Cube night', roundMinutes: 45 });
  const rotated = await send('door rotate', { action: 'door', op: 'rotate' });
  ({ code, key } = rotated.body.host!.door as { code: string; key: string });
  await send('door shut', { action: 'door', op: 'shut' });
  await send('door open', { action: 'door', op: 'open' });
  const cohost = token('cohost');
  await send('cohost', { action: 'cohost', token: cohost, label: 'Front table' });
  await send('revoke', { action: 'revoke', hostId: String(one(w, 'SELECT id FROM draft_hosts WHERE token_hash = ?', await sha256Hex(`drafts-host:${cohost}`)).id) });
  await send('add-cube by Library id', { action: 'add-cube', libraryId: LIBRARY.cinder.id });
  const ember = await send('add-cube by name', { action: 'add-cube', name: 'Ember' });
  await send('remove-cube', { action: 'remove-cube', cubeId: cubeOf('Ember', ember.body.cubes) });
  await send('add-player', { action: 'add-player', handle: 'Walk In' });
  await send('rename-player', { action: 'rename-player', playerId: playerId('Walk In'), handle: 'Walk In B' });
  await send('remove-players', { action: 'remove-players', playerIds: [playerId('Walk In B')] });

  // Staging and fire.
  await send('set-flight', { action: 'set-flight', flightId, podCount: 3, locks: [] });
  await send('stage', { action: 'stage', flightId });
  await send('unstage', { action: 'unstage', flightId });
  const staged = await send('stage again', { action: 'stage', flightId });
  const tables = staged.body.host!.flights[0].proposal!.seating.tables;
  await send('edit-seating', { action: 'edit-seating', flightId, edit: { kind: 'swap', a: tables[0].seats[0], b: tables[1].seats[0] } });
  const fired = await send('fire', { action: 'fire', flightId });
  assert.ok(m.queries <= 4, `fire with 24 players: ${m.queries} queries (section 9 says 3 or 4)`);
  assert.equal(fired.body.pods.length, 3);

  // Reads mid-night: the poll is 1 query of 1 row, a snapshot 1 query whoever asks.
  m.reset();
  assert.equal((await poll(w, slug)).status, 200);
  assert.deepEqual([m.queries, m.rows], [1, 1], 'the poll');
  for (const [viewer, via] of [['a stranger', {}], ['a player', asPlayer(devices.get('Sam')!)], ['the host', hosting]] as const) {
    m.reset();
    assert.equal((await look(w, slug, via)).status, 200, viewer);
    assert.equal(m.queries, 1, `a snapshot as ${viewer}`);
  }

  // Pod fixes before round 1, then rounds, the timer, a repair, reports, drops, and finishing.
  const podsNow = async () => (await look(w, slug)).body.pods.sort((a, b) => a.table - b.table);
  let [p1, p2] = await podsNow();
  const mover = p2.state.players[0].id;
  await send('move-to-pod', { action: 'move-to-pod', podId: p2.id, toPodId: p1.id, playerId: mover });
  await send('move-to-pod back', { action: 'move-to-pod', podId: p1.id, toPodId: p2.id, playerId: mover });
  [p1, p2] = await podsNow();
  const late = p2.state.players.find((player) => player.id !== mover)!.id;
  await send('remove-from-pod', { action: 'remove-from-pod', podId: p2.id, playerId: late });
  await send('add-late', { action: 'add-late', podId: p2.id, playerId: late });
  [p1, p2] = await podsNow();
  await send('reseat', { action: 'reseat', podId: p2.id, order: p2.state.players.map((player) => player.id).reverse() });
  const atPods = new Set((await podsNow()).map((pod) => pod.cubeId));
  const freeCube = (await look(w, slug)).body.cubes.find((cube) => !atPods.has(cube.id))!.id;
  await send('set-pod-cube', { action: 'set-pod-cube', podId: p1.id, cubeId: freeCube });
  await send('set-rounds', { action: 'set-rounds', podId: p1.id, rounds: 2 });
  await send('start-round', { action: 'start-round', podId: p1.id, round: 1, startTimer: true });
  await send('undo-round', { action: 'undo-round', podId: p1.id, round: 1 });
  await send('start-round again', { action: 'start-round', podId: p1.id, round: 1, startTimer: true });
  await send('timer pause', { action: 'timer', podId: p1.id, round: 1, op: 'pause' });
  await send('timer resume', { action: 'timer', podId: p1.id, round: 1, op: 'resume' });
  await send('timer extend', { action: 'timer', podId: p1.id, round: 1, op: 'extend', seconds: 60 });
  const openMatches = async () => (await podsNow()).find((pod) => pod.id === p1.id)!.state.rounds.at(-1)!.matches.filter((match) => match.b !== null);
  let matches = await openMatches();
  await send('repair', { action: 'repair', podId: p1.id, round: 1, reopen: [matches[0].a, matches[1].a] });
  matches = await openMatches();
  for (const match of matches.slice(0, -1)) {
    await as(handleOf(match.a), `report table ${match.table}`, { action: 'report', podId: p1.id, round: 1, result: { kind: 'games', won: 2, lost: 1 } });
    assert.ok(m.queries <= 4, `a report: ${m.queries} queries (section 9 says 3 or 4)`);
  }
  await send('set-result', { action: 'set-result', podId: p1.id, round: 1, playerId: matches.at(-1)!.a, result: { kind: 'win' } });
  const [dropper, other] = matches.map((match) => match.b!);
  await as(handleOf(dropper), 'drop', { action: 'drop', podId: p1.id });
  await send('reinstate', { action: 'reinstate', podId: p1.id, playerId: dropper });
  await send('host drop', { action: 'drop', podId: p1.id, playerId: other, won: 1 });
  await send('finish-pod', { action: 'finish-pod', podId: p1.id });
  await send('reopen-pod', { action: 'reopen-pod', podId: p1.id });
  await send('finish-pod again', { action: 'finish-pod', podId: p1.id });
  await send('close', { action: 'close' });

  // Delete (answered 404 gone) and rescue, on drafts of their own.
  const spareLink = token('spare host');
  const spare = await measure('create a second draft', () => create(w, { actionId: w.actionId(), hostToken: spareLink, hostKey: HOST_KEY, cubes: [{ name: 'Driftwood' }] }));
  await measure('delete', () => hostDo(w, spare.body.draft.slug, { actionId: w.actionId(), seen: spare.body.version, action: 'delete' }, asHost(spareLink)), 404);
  const third = await measure('create a third draft', () => create(w, { actionId: w.actionId(), hostToken: token('third host'), hostKey: HOST_KEY, cubes: [{ name: 'Driftwood' }] }));
  await measure('rescue', () =>
    hostDo(w, third.body.draft.slug, { action: 'rescue', actionId: w.actionId(), hostKey: HOST_KEY, code: third.body.host!.door.code, token: token('rescuer') }),
  );
  t.diagnostic(spent.join(', '));
});

test('budgets: a door rotate whose new code and key clash every time tries 6 times in all and answers 503 unavailable within 14 queries', async (t) => {
  const w = setUp(t);
  // The first draft is made from constant bytes, so its code and key are what those bytes always give.
  w.random = (bytes) => bytes.fill(7);
  await newDraft(w, {}, [{ name: 'Driftwood' }]);
  w.random = (bytes) => {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 37 + 11) % 251;
    return bytes;
  };
  const d = await newDraft(w, {}, [{ name: 'Ember' }]);
  let draws = 0;
  w.random = (bytes) => {
    draws += 1;
    return bytes.fill(7);
  };
  w.db.meter.reset();
  const got = await hostDo(w, d.slug, { actionId: w.actionId(), seen: versionOf(w, d.slug), action: 'door', op: 'rotate' }, asHost(d.link));
  refused(got, 503, 'unavailable');
  t.diagnostic(`${w.db.meter.queries} queries, ${draws} draws of random bytes`);
  assert.ok(draws >= 6, `a fresh code and key for each of 6 tries: ${draws} draws`);
  assert.ok(w.db.meter.queries <= 14, `${w.db.meter.queries} queries`);
  assert.ok(w.db.meter.maxValues <= 100);
  assert.deepEqual(one(w, 'SELECT door_code, door_key FROM drafts WHERE slug = ?', d.slug), { door_code: d.code, door_key: d.key }, 'the door is as it was');
});

// ---------- clean-up ----------

let planted = 0;

/** A draft row written with SQL, made 10 days ago; answers its id. Slugs are 10 symbols of the door alphabet. */
function plantDraft(w: World, row: { status?: 'live' | 'closed'; closesAt: string; closedAt?: string; practice?: boolean }): number {
  planted += 1;
  let slug = '';
  for (let n = planted, i = 0; i < 8; i += 1, n = Math.floor(n / DOOR_ALPHABET.length)) slug = DOOR_ALPHABET[n % DOOR_ALPHABET.length] + slug;
  const made = at(-10 * DAY);
  const [row0] = w.db.rows(
    'INSERT INTO drafts (slug, title, status, closes_at, closed_at, is_practice, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
    `ZZ${slug}`,
    'Cube night',
    row.status ?? 'live',
    row.closesAt,
    row.closedAt ?? null,
    row.practice ? 1 : 0,
    made,
    made,
  );
  return Number(row0.id);
}

/** Gives a planted draft what a fired flight leaves: a Cube, a finished flight, two players seated at one pod, a hold each, and the host's link. */
function plantFired(w: World, draft: number): void {
  const made = at(-10 * DAY);
  const id = (sql: string, ...values: unknown[]) => Number(one(w, `${sql} RETURNING id`, ...values).id);
  const cube = id('INSERT INTO draft_cubes (draft_id, cube_name, cube_owner, created_at) VALUES (?, ?, ?, ?)', draft, 'Driftwood', 'Ash', made);
  const flight = id(
    "INSERT INTO draft_flights (draft_id, number, status, seed, changed_version, proposal_version, overrides_version, created_at, updated_at) VALUES (?, 1, 'finished', 7, 1, 1, 1, ?, ?)",
    draft,
    made,
    made,
  );
  const pod = id(
    "INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, status, state, engine, length_ms, remaining_ms, changed_version, created_at, updated_at) VALUES (?, ?, 1, ?, 'finished', '{}', 1, 3000000, 0, 1, ?, ?)",
    draft,
    flight,
    cube,
    made,
    made,
  );
  for (const handle of ['Ash', 'Bay']) {
    const player = id('INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)', draft, handle, handle.toLowerCase(), made, made);
    w.db.rows('INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, created_at) VALUES (?, ?, ?, ?, ?)', draft, flight, pod, player, made);
    w.db.rows("INSERT INTO draft_holds (draft_id, player_id, device_hash, how, created_at, seen_at) VALUES (?, ?, ?, 'join', ?, ?)", draft, player, `hold-${draft}-${handle}`, made, made);
  }
  w.db.rows("INSERT INTO draft_hosts (draft_id, role, token_hash, how, created_at) VALUES (?, 'host', ?, 'create', ?)", draft, `link-${draft}`, made);
}

const countIn = (w: World, table: string, draft: number) => Number(one(w, `SELECT COUNT(*) AS n FROM ${table} WHERE draft_id = ?`, draft).n);
const statusOf = (w: World, draft: number) => (one(w, 'SELECT status FROM drafts WHERE id = ?', draft).status as string | undefined) ?? 'deleted';

test('budgets: a create whose clean-up has drafts to close, freeze and delete stays far under 50 queries, and clean-up handles at most 10 of each', async (t) => {
  const w = setUp(t);
  for (let i = 0; i < 12; i += 1) plantDraft(w, { closesAt: at(-HOUR - i * MINUTE) });
  for (let i = 0; i < 12; i += 1) {
    const draft = plantDraft(w, { status: 'closed', closesAt: at(-9 * DAY), closedAt: at(-8 * DAY - i * MINUTE), practice: i % 4 === 0 });
    if (i % 3 !== 0) plantFired(w, draft);
  }
  w.db.meter.reset();
  const made = await create(w, { actionId: w.actionId(), hostToken: token('host'), hostKey: HOST_KEY, cubes: [{ name: 'Driftwood' }] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(made.status, 200, JSON.stringify(made.body).slice(0, 300));
  const queries = w.db.meter.queries;
  t.diagnostic(`a create with a full clean-up: ${queries} queries`);
  assert.ok(queries < 50, `${queries} queries`);
  assert.ok(w.db.meter.maxValues <= 100);
  assert.equal(w.db.rows("SELECT id FROM drafts WHERE status = 'live' AND closes_at <= ?", at(0)).length, 2, 'two live drafts past their close are left for the next run');
  assert.equal(w.db.rows("SELECT id FROM drafts WHERE status = 'closed' AND closed_at <= ?", at(-7 * DAY)).length, 2, 'two drafts closed a week ago are left for the next run');
});

test('clean-up: each run closes at most 10 drafts past their close, soonest first, and takes at most 10 drafts closed a week ago, oldest first: never-fired and practice drafts are deleted, the rest frozen without holds or host links; limiter rows older than 2 hours go', async (t) => {
  const w = setUp(t);
  const due = Array.from({ length: 12 }, (_, i) => plantDraft(w, { closesAt: at(-3 * HOUR + i * MINUTE) }));
  const kinds = ['never fired', 'practice', 'fired'] as const;
  const old = Array.from({ length: 14 }, (_, i) => {
    const kind = kinds[i % 3];
    const draft = plantDraft(w, { status: 'closed', closesAt: at(-9 * DAY), closedAt: at(-8 * DAY - (14 - i) * MINUTE), practice: kind === 'practice' });
    if (kind !== 'never fired') plantFired(w, draft);
    return { draft, kind };
  });
  const hourAt = (ms: number) => limitHour(new Date(NOW.getTime() + ms));
  w.db.rows('INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?, ?, 1), (?, ?, 1), (?, ?, 1)', hourAt(-3 * HOUR), 'three hours ago', hourAt(-HOUR), 'an hour ago', hourAt(0), 'this hour');

  const first = await ownerList(w);
  assert.equal(first.status, 200);
  const taken = old.slice(0, 10);
  const deleted = taken.filter(({ kind }) => kind !== 'fired').length;
  assert.deepEqual(first.body.cleanup, { closed: 10, frozen: 10 - deleted, deleted });
  assert.deepEqual(
    due.map((draft) => statusOf(w, draft)),
    [...Array<string>(10).fill('closed'), 'live', 'live'],
    'the 10 soonest closes',
  );
  for (const draft of due.slice(0, 10)) assert.equal(countIn(w, 'draft_actions', draft), 1, 'a system close row');
  for (const { draft, kind } of taken) {
    if (kind !== 'fired') {
      assert.equal(statusOf(w, draft), 'deleted', `a ${kind} draft is deleted`);
      for (const table of ['draft_players', 'draft_pods', 'draft_holds', 'draft_hosts']) assert.equal(countIn(w, table, draft), 0, `${kind}: ${table}`);
      continue;
    }
    assert.deepEqual(one(w, 'SELECT status, version FROM drafts WHERE id = ?', draft), { status: 'frozen', version: 2 }, 'frozen with its version bumped');
    assert.deepEqual(
      ['draft_holds', 'draft_hosts', 'draft_pods', 'draft_seats', 'draft_players'].map((table) => countIn(w, table, draft)),
      [0, 0, 1, 2, 2],
      'holds and links go; pods, seats and players stay',
    );
    assert.deepEqual(w.db.rows('SELECT action_key FROM draft_actions WHERE draft_id = ?', draft), [{ action_key: `system-freeze-${draft}` }]);
  }
  for (const { draft } of old.slice(10)) assert.equal(statusOf(w, draft), 'closed', 'past the 10, left for the next run');
  assert.deepEqual(
    w.db.rows('SELECT key_hash FROM draft_limits ORDER BY window_start').map((row) => row.key_hash),
    ['an hour ago', 'this hour'],
  );

  const second = await ownerList(w);
  const rest = old.slice(10);
  const deletedNext = rest.filter(({ kind }) => kind !== 'fired').length;
  assert.deepEqual(second.body.cleanup, { closed: 2, frozen: rest.length - deletedNext, deleted: deletedNext });
  assert.deepEqual(
    due.map((draft) => statusOf(w, draft)),
    Array<string>(12).fill('closed'),
  );
});
