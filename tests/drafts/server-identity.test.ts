// POST /api/drafts/door, GET and POST /api/drafts/:slug and GET /api/drafts/:slug/version (src/server/drafts/players.ts,
// with view.ts for the snapshot and the poll): the door and its limits, join, re-attach, release, contested holds and
// locked players, the plans of every hold read on a long hold history, the device cookie, and every player action
// through the route. Drafts are made through POST /api/drafts and host actions go through the host route; a fired pod
// is laid in directly, since no player action makes one.
// Spec: docs/drafts/DATA-AND-API.md sections 3, 4, 7, 8 and 12 (the server-identity.test.ts row).
// Run: node --test tests/drafts/server-identity.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestPost as doorRoute } from '../../functions/api/drafts/door.ts';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { onRequestGet as versionRoute } from '../../functions/api/drafts/[slug]/version.ts';
import { onRequestGet as snapshotRoute, onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as createRoute } from '../../functions/api/drafts/index.ts';
import { applyPodAction, createPod } from '../../src/lib/drafts/pod.ts';
import {
  DEVICE_COOKIE,
  DOOR_ALPHABET,
  DOOR_LENGTH,
  DRAFT_LIMITS,
  HOST_HEADER,
  PER_HOUR,
  type DoorAnswer,
  type Snapshot,
  type VersionAnswer,
  type WriteAnswer,
} from '../../src/lib/drafts/shared.ts';
import type { PodState } from '../../src/lib/drafts/types.ts';
import { EVERYONE, FLOOD_RETRY_MS, limitHour, limitKey, type LimitScope } from '../../src/server/drafts/limits.ts';
import { sha256Hex } from '../../src/server/where-we-play/http.ts';
import { scanSql } from './d1.ts';
import { HOST_KEY, IP, LIBRARY, NOW, cookieHeader, hostHeader, jsonRequest, read, refused, token, withRival, world, type Answer, type World } from './helpers.ts';

// ---------- the parts every test uses ----------

const MINUTE = 60_000;
/** NOW is 18:20 UTC, so every hourly count starts again in 40 minutes. */
const TO_NEXT_HOUR = 40 * MINUTE;

type HeaderValues = Record<string, string | null>;

/** One draft as the tests know it: its slug and row id, the host link, and the door code and key as they stand. */
type Night = { w: World; slug: string; id: number; host: string; code: string; key: string };

/** A draft made through POST /api/drafts in key mode, offering Arcana, Bramble and Cinder, with the host link of `label`. */
async function night(w: World, label = 'host'): Promise<Night> {
  const host = token(label);
  const cubes = [{ libraryId: LIBRARY.arcana.id }, { libraryId: LIBRARY.bramble.id }, { libraryId: LIBRARY.cinder.id }];
  const request = jsonRequest('POST', '/api/drafts', { actionId: w.actionId(), hostToken: host, hostKey: HOST_KEY, cubes });
  const res = await read<WriteAnswer>(createRoute({ request, env: w.env, params: {} }));
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  const row = one(w, 'SELECT id, door_code, door_key FROM drafts WHERE slug = ?', res.body.draft.slug);
  return { w, slug: res.body.draft.slug, id: Number(row.id), host, code: String(row.door_code), key: String(row.door_key) };
}

/** POST /api/drafts/:slug with `body` as given and `headers` laid over jsonRequest's. */
function post(n: Night, body: unknown, headers: HeaderValues = {}): Promise<Answer<WriteAnswer>> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, body, headers);
  return read<WriteAnswer>(playerRoute({ request, env: n.w.env, params: { slug: n.slug } }));
}

/** A player action with a fresh action id, from the browser whose cookie holds token(device) (null: no cookie). */
function act(n: Night, device: string | null, body: Record<string, unknown>, headers: HeaderValues = {}): Promise<Answer<WriteAnswer>> {
  return post(n, { actionId: n.w.actionId(), ...body }, { ...cookieHeader(device === null ? null : token(device)), ...headers });
}

/** act(), which must answer 200. */
async function ok(n: Night, device: string | null, body: Record<string, unknown>): Promise<WriteAnswer> {
  const res = await act(n, device, body);
  assert.equal(res.status, 200, `${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** A first visit: `join` by the door key with the device token in the body and no cookie yet. Answers the player id. */
async function join(n: Night, handle: string, device = `${handle.toLowerCase()}-phone`): Promise<string> {
  const res = await ok(n, null, { action: 'join', key: n.key, handle, deviceToken: token(device) });
  assert.ok(res.me, `${handle} holds a player`);
  return res.me.playerId;
}

/** `reattach` to `playerId` by the door key from a browser with no cookie yet, its token in the body. */
function reattach(n: Night, device: string, playerId: string, more: Record<string, unknown> = {}): Promise<Answer<WriteAnswer>> {
  return act(n, null, { action: 'reattach', key: n.key, playerId, deviceToken: token(device), ...more });
}

/** A host action through POST /api/drafts/:slug/host at the version the draft is at now; it must answer 200. */
async function hostOk(n: Night, body: Record<string, unknown>): Promise<WriteAnswer> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}/host`, { actionId: n.w.actionId(), seen: version(n), ...body }, hostHeader(n.host));
  const res = await read<WriteAnswer>(hostRoute({ request, env: n.w.env, params: { slug: n.slug } }));
  assert.equal(res.status, 200, `${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** POST /api/drafts/door. */
function door(w: World, body: unknown, headers: HeaderValues = {}): Promise<Answer<DoorAnswer>> {
  return read<DoorAnswer>(doorRoute({ request: jsonRequest('POST', '/api/drafts/door', body, headers), env: w.env, params: {} }));
}

/** GET /api/drafts/:slug from the browser whose cookie holds token(device) (null: no cookie). */
function snapshot(n: Night, device: string | null, headers: HeaderValues = {}, slug = n.slug): Promise<Answer<Snapshot>> {
  const request = jsonRequest('GET', `/api/drafts/${slug}`, undefined, { ...cookieHeader(device === null ? null : token(device)), ...headers });
  return read<Snapshot>(snapshotRoute({ request, env: n.w.env, params: { slug } }));
}

/** GET /api/drafts/:slug/version. */
function poll(w: World, slug: string, headers: HeaderValues = {}): Promise<Answer<VersionAnswer>> {
  return read<VersionAnswer>(versionRoute({ request: jsonRequest('GET', `/api/drafts/${slug}/version`, undefined, headers), env: w.env, params: { slug } }));
}

const one = (w: World, sql: string, ...values: unknown[]): Record<string, unknown> => w.db.rows(sql, ...values)[0] ?? {};
const count = (w: World, table: string) => Number(one(w, `SELECT COUNT(*) AS n FROM ${table}`).n);
const version = (n: Night) => Number(one(n.w, 'SELECT version FROM drafts WHERE id = ?', n.id).version);
const flightOne = (n: Night) => String(one(n.w, 'SELECT id FROM draft_flights WHERE draft_id = ? AND number = 1', n.id).id);
const cubeIds = (n: Night) => n.w.db.rows('SELECT id FROM draft_cubes WHERE draft_id = ? ORDER BY id', n.id).map((row) => String(row.id));
const setFlight = (n: Night, status: string) => n.w.db.raw.prepare('UPDATE draft_flights SET status = ? WHERE draft_id = ?').run(status, n.id);
const podState = (n: Night, podId: string) => JSON.parse(String(one(n.w, 'SELECT state FROM draft_pods WHERE id = ?', Number(podId)).state)) as PodState;

/** Every hold of a player, oldest first. */
const holdsOf = (n: Night, playerId: string | undefined) =>
  n.w.db.rows('SELECT id, device_hash, how, contested, released_at, released_by FROM draft_holds WHERE draft_id = ? AND player_id = ? ORDER BY id', n.id, Number(playerId));

/** The device hash a browser's token gives in this draft. */
const deviceHash = (n: Night, device: string) => sha256Hex(`drafts-device:${n.slug}:${token(device)}`);

/** The Set-Cookie a player write answers for the browser holding token(device). */
const cookieFor = (device: string) => `${DEVICE_COOKIE}=${token(device)}; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Lax`;

/** Every draft_limits row: the create that made the draft already counted its own. */
const limits = (w: World) => w.db.rows('SELECT window_start, key_hash, count FROM draft_limits ORDER BY key_hash');

/** This hour's count of `scope` for `subject` (the test address when left out). */
async function counted(w: World, scope: LimitScope, subject = `v4:${IP}`): Promise<number> {
  const rows = w.db.rows('SELECT count FROM draft_limits WHERE window_start = ? AND key_hash = ?', limitHour(new Date()), await limitKey(w.env, scope, subject));
  return Number(rows[0]?.count ?? 0);
}

/** A well-formed typed code that is not the draft's: the i-th code of the alphabet, nudged when it is the real one. */
function wrongCode(n: Night, i: number): string {
  let code = '';
  let rest = i;
  for (let d = 0; d < DOOR_LENGTH; d += 1) {
    code += DOOR_ALPHABET[rest % DOOR_ALPHABET.length];
    rest = Math.floor(rest / DOOR_ALPHABET.length);
  }
  return code === n.code ? `${code[0] === '2' ? '3' : '2'}${code.slice(1)}` : code;
}

/** A well-formed door key that opens nothing: the draft's with its last character changed. */
const otherKey = (n: Night) => `${n.key.slice(0, -1)}${n.key.endsWith('A') ? 'B' : 'A'}`;

/** The code in full-width letters and digits, as some phone keyboards type it. */
const wide = (code: string) => [...code].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('');

/** Players put straight in, `added_by` as given and made `minutesAgo`; player_count recounted. */
function addPlayers(n: Night, label: string, total: number, addedBy: 'self' | 'host', minutesAgo: number): void {
  const at = new Date(NOW.getTime() - minutesAgo * MINUTE).toISOString();
  const insert = n.w.db.raw.prepare(
    'INSERT INTO draft_players (draft_id, handle, handle_key, added_by, priority, locked, changed_version, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, 1, ?, ?)',
  );
  for (let i = 1; i <= total; i += 1) insert.run(n.id, `${label} ${i}`, `${label.toLowerCase()}${i}`, addedBy, at, at);
  n.w.db.raw.prepare('UPDATE drafts SET player_count = (SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1) WHERE id = ?1').run(n.id);
}

/**
 * Flight 1 fired straight in: running, one pod at table 1 drafting the first Cube with `playerIds` seated and round 1
 * paired by the engine, stamped at the draft's version. Answers the pod id.
 */
function plantPod(n: Night, playerIds: string[]): string {
  const raw = n.w.db.raw;
  const at = NOW.toISOString();
  const made = createPod({ seed: 7, players: playerIds.map((id, i) => ({ id, seat: i + 1 })) });
  if ('error' in made) throw new Error(`createPod: ${made.error}`);
  const started = applyPodAction(made, { type: 'start-round', actor: { role: 'host' }, round: 1 });
  if ('error' in started) throw new Error(`start-round: ${started.error}`);
  const flight = Number(flightOne(n));
  setFlight(n, 'running');
  const pod = raw
    .prepare(
      `INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, status, state, engine, timer_round, length_ms, remaining_ms, changed_version, created_at, updated_at)
       VALUES (?, ?, 1, ?, 'playing', ?, 1, 1, 3000000, 3000000, ?, ?, ?)`,
    )
    .run(n.id, flight, Number(cubeIds(n)[0]), JSON.stringify(started.state), version(n), at, at);
  const seat = raw.prepare('INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, created_at) VALUES (?, ?, ?, ?, ?)');
  for (const id of playerIds) seat.run(n.id, flight, pod.lastInsertRowid, Number(id), at);
  return String(pod.lastInsertRowid);
}

// ---------- the door route and its limits ----------

test('door route: a typed code is cleaned and its count given back when it matches; malformed bodies are 400 bad and never counted; keys are never counted', async (t) => {
  const w = world(t);
  const n = await night(w);
  const malformed: unknown[] = [
    {},
    { code: n.code, key: n.key },
    { code: n.code.slice(0, 4) },
    { code: `${n.code}2` },
    { code: 'AEIOU' },
    { code: 23456 },
    { code: null },
    { key: n.key.slice(1) },
    { key: `${n.key.slice(1)}!` },
    [n.code],
    JSON.stringify(n.code),
  ];
  const before = limits(w);
  for (const body of malformed) refused(await door(w, body), 400, 'bad', JSON.stringify(body));
  refused(await door(w, JSON.stringify({ code: n.code }), { 'Content-Type': 'text/plain' }), 400, 'bad', 'text/plain');
  assert.deepEqual(limits(w), before, 'a malformed body counts nothing');

  const found = { slug: n.slug, title: 'Cube draft' };
  const typed = [` ${n.code.toLowerCase()} `, `${n.code.slice(0, 2)}-${n.code.slice(2)}`, `${n.code.slice(0, 2)}\u2013${n.code.slice(2)}`, `${n.code.slice(0, 3)}.${n.code.slice(3)}`, wide(n.code)];
  for (const code of typed) {
    const res = await door(w, { code });
    assert.equal(res.status, 200, JSON.stringify(code));
    assert.deepEqual(res.body, found, JSON.stringify(code));
  }
  assert.equal(await counted(w, 'door-fail'), 0, 'a right code gives its reservation back');
  assert.equal(await counted(w, 'door-fail-all', EVERYONE), 0);

  refused(await door(w, { code: wrongCode(n, 0) }), 404, 'door', 'a wrong code');
  assert.equal(await counted(w, 'door-fail'), 1, 'a wrong code stays counted');
  assert.equal(await counted(w, 'door-fail-all', EVERYONE), 1);
  refused(await door(w, { key: otherKey(n) }), 404, 'door', 'a key that opens nothing');
  assert.deepEqual((await door(w, { key: n.key })).body, found);
  assert.equal(await counted(w, 'door-fail'), 1, 'keys are never counted');
});

test('door route: 200 wrong codes at once from one address let exactly 30 reach the lookup; the other 170 are 429 slow', async (t) => {
  const w = world(t);
  const n = await night(w);
  w.db.meter.reset();
  const answers = await Promise.all(Array.from({ length: 200 }, (_, i) => door(w, { code: wrongCode(n, i) })));
  assert.equal(w.db.meter.sql.filter((sql) => sql.includes('WHERE door_code = ?1')).length, 30, 'lookups');
  assert.equal(answers.filter((a) => a.status === 404 && a.body.error === 'door').length, 30);
  const slow = answers.filter((a) => a.status === 429 && a.body.error === 'slow');
  assert.equal(slow.length, 170);
  assert.ok(
    slow.every((a) => a.body.retryAfterMs === TO_NEXT_HOUR),
    'each waits for the next hour',
  );
  assert.equal(await counted(w, 'door-fail'), 30, 'the refused tries were given back');
  assert.equal(await counted(w, 'door-fail-all', EVERYONE), 30);
});

test('door route: every address in one IPv6 /64 counts as one subject, read from CF-Connecting-IPv6 first', async (t) => {
  const w = world(t);
  const n = await night(w);
  for (let i = 0; i < 30; i += 1) {
    // The last try comes through Pseudo IPv4: CF-Connecting-IP holds a made-up IPv4 address, CF-Connecting-IPv6 the real one.
    const from: HeaderValues = i < 29 ? { 'CF-Connecting-IP': `2001:db8:a:b:${(i + 1).toString(16)}::7` } : { 'CF-Connecting-IP': '198.51.100.9', 'CF-Connecting-IPv6': '2001:db8:a:b:ffff::9' };
    refused(await door(w, { code: wrongCode(n, i) }, from), 404, 'door', `try ${i + 1}`);
  }
  assert.equal(await counted(w, 'door-fail', 'v6:2001:db8:a:b'), 30);
  assert.equal(await counted(w, 'door-fail', 'v4:198.51.100.9'), 0);
  const past = await door(w, { code: n.code }, { 'CF-Connecting-IP': '2001:db8:a:b:9999:8888:7777:6666' });
  refused(past, 429, 'slow', 'even a right code, from the same /64');
  assert.equal(past.body.retryAfterMs, TO_NEXT_HOUR);
  assert.equal((await door(w, { code: n.code }, { 'CF-Connecting-IP': '2001:db8:a:c::7' })).status, 200, 'another /64 is its own subject');
  assert.equal(await counted(w, 'door-fail', 'v6:2001:db8:a:b'), 30, 'the refused try was given back');
});

test('door route: only failures from 5 addresses reach the global cap; then typed codes pause for everyone, while a door key still joins', async (t) => {
  const w = world(t);
  const n = await night(w);
  const from = (last: number) => ({ 'CF-Connecting-IP': `198.51.100.${last}` });
  // Four addresses send 40 wrong codes each: 30 count, 10 are slow, and everyone's count stops at 120.
  for (let a = 1; a <= 4; a += 1) {
    const answers = await Promise.all(Array.from({ length: 40 }, (_, i) => door(w, { code: wrongCode(n, a * 100 + i) }, from(a))));
    assert.equal(answers.filter((x) => x.status === 404).length, 30, `address ${a}`);
    assert.equal(answers.filter((x) => x.status === 429 && x.body.error === 'slow').length, 10, `address ${a}`);
  }
  assert.equal(await counted(w, 'door-fail-all', EVERYONE), 120);
  assert.equal((await door(w, { code: n.code }, from(5))).status, 200, 'four addresses cannot pause typed codes');
  // A fifth address's failures reach the cap.
  for (let i = 0; i < 30; i += 1) refused(await door(w, { code: wrongCode(n, 500 + i) }, from(5)), 404, 'door', `fifth address, try ${i + 1}`);
  assert.equal(await counted(w, 'door-fail-all', EVERYONE), 150);

  const paused = await door(w, { code: n.code }, from(6));
  refused(paused, 429, 'door-paused', 'a right code from a new address');
  assert.equal(paused.body.retryAfterMs, TO_NEXT_HOUR);
  refused(await act(n, null, { action: 'join', code: n.code, handle: 'Ash', deviceToken: token('ash-phone') }, from(7)), 429, 'door-paused', 'join by typed code');
  refused(await act(n, null, { action: 'reattach', code: n.code, playerId: '1', deviceToken: token('ash-phone') }, from(7)), 429, 'door-paused', 'reattach by typed code');
  assert.equal(await counted(w, 'door-fail-all', EVERYONE), 150, 'a paused try counts nothing');
  assert.equal(await counted(w, 'door-fail', 'v4:198.51.100.6'), 0);

  assert.deepEqual((await door(w, { key: n.key }, from(6))).body, { slug: n.slug, title: 'Cube draft' }, 'a key skips every door limit');
  const joined = await act(n, null, { action: 'join', key: n.key, handle: 'Ash', deviceToken: token('ash-phone') }, from(6));
  assert.equal(joined.status, 200, JSON.stringify(joined.body).slice(0, 200));
  assert.equal((await snapshot(n, null, hostHeader(n.host))).body.host?.door.paused, true, 'hosts see typed codes paused');
});

// ---------- join ----------

test('join by typed code: a new player, a live hold, an entry in flight 1 and the cookie, in 5 queries; the code is given back and the join counted', async (t) => {
  const w = world(t);
  const n = await night(w);
  const before = version(n);
  w.db.meter.reset();
  const res = await act(n, null, { action: 'join', code: ` ${n.code.toLowerCase()} `, handle: '  Sam  ', deviceToken: token('sam-phone') });
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  assert.equal(w.db.meter.queries, 5, 'reserve, load, batch, give back, snapshot');
  assert.ok(w.db.meter.maxValues <= 100);
  assert.equal(res.headers.get('Set-Cookie'), cookieFor('sam-phone'));
  const sam = String(one(w, "SELECT id FROM draft_players WHERE handle = 'Sam'").id);
  assert.equal(res.body.version, before + 1);
  assert.deepEqual(res.body.me && { ...res.body.me, holdId: '' }, {
    playerId: sam,
    holdId: '',
    holds: 1,
    contested: false,
    entries: [{ flightId: flightOne(n), hasBallot: false, ballot: null, enteredBy: null }],
    seats: [],
  });
  assert.deepEqual(
    one(w, 'SELECT added_by, changed_version FROM draft_players WHERE id = ?', Number(sam)),
    { added_by: 'self', changed_version: before + 1 },
    'born at the version of the join',
  );
  const holds = holdsOf(n, sam);
  assert.deepEqual(
    holds.map((h) => [h.how, h.contested, h.released_at, h.device_hash]),
    [['join', 0, null, await deviceHash(n, 'sam-phone')]],
  );
  assert.equal(String(holds[0].id), res.body.me?.holdId);
  const flight = one(w, 'SELECT changed_version FROM draft_flights WHERE id = ?', Number(flightOne(n)));
  assert.equal(flight.changed_version, before + 1, 'the flight input stamp');
  assert.equal(one(w, 'SELECT player_count FROM drafts WHERE id = ?', n.id).player_count, 1);
  const action = one(w, "SELECT actor, player_id, hold_id, flight_id, detail FROM draft_actions WHERE kind = 'join'");
  assert.deepEqual(action, { actor: 'player', player_id: Number(sam), hold_id: holds[0].id, flight_id: Number(flightOne(n)), detail: JSON.stringify({ playerId: sam }) });
  assert.equal(await counted(w, 'door-fail'), 0);
  assert.equal(await counted(w, 'door-fail-all', EVERYONE), 0);
  assert.equal(await counted(w, 'join'), 1);
});

test('join: the same handle from the same browser writes nothing; another handle is 409 other-player; a taken handle is 409 name-taken with the holder; a bad handle is 400 name', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const at = version(n);
  const again = await act(n, 'sam-phone', { action: 'join', key: n.key, handle: 'sam' });
  assert.equal(again.status, 200);
  assert.equal(again.body.version, at, 'nothing written');
  assert.equal(again.body.me?.playerId, sam);
  assert.equal(again.headers.get('Set-Cookie'), cookieFor('sam-phone'));
  const other = await act(n, 'sam-phone', { action: 'join', key: n.key, handle: 'Bay' });
  refused(other, 409, 'other-player');
  assert.equal(other.body.snapshot?.me?.playerId, sam, 'a 409 carries the snapshot');
  const taken = await act(n, null, { action: 'join', key: n.key, handle: 'S A M', deviceToken: token('ash-phone') });
  refused(taken, 409, 'name-taken');
  assert.equal(taken.body.playerId, sam, 'so the page can offer to re-attach');
  assert.equal(taken.body.snapshot?.me, null);
  for (const handle of ['S', '   ', 'x'.repeat(25)]) refused(await act(n, null, { action: 'join', key: n.key, handle, deviceToken: token('ash-phone') }), 400, 'name', JSON.stringify(handle));
  refused(await act(n, null, { action: 'join', key: n.key, handle: 42, deviceToken: token('ash-phone') }), 400, 'bad', 'a handle that is not text');
  assert.equal(version(n), at, 'nothing was written');
  assert.equal(count(w, 'draft_players'), 1);
});

test('join: a staged flight 1 goes stale; after fire a new player gets no entry; a fire between load and batch is decided again, then 503 busy', async (t) => {
  const w = world(t);
  const n = await night(w);
  setFlight(n, 'staged');
  const ash = await join(n, 'Ash');
  const v = version(n);
  assert.deepEqual(one(w, 'SELECT proposal_stale, changed_version FROM draft_flights WHERE draft_id = ?', n.id), { proposal_stale: 1, changed_version: v });
  assert.equal(one(w, 'SELECT changed_version FROM draft_entries WHERE player_id = ?', Number(ash)).changed_version, v, 'the entry is born at the join');
  setFlight(n, 'running');
  const bay = await join(n, 'Bay');
  assert.equal(w.db.rows('SELECT * FROM draft_entries WHERE player_id = ?', Number(bay)).length, 0);
  assert.deepEqual(one(w, 'SELECT changed_version FROM draft_flights WHERE draft_id = ?', n.id), { changed_version: v }, 'no entry, no flight stamp');

  // Flight 1 fires after Cam's load and before her batch: her held status line fails the batch, classify step 5
  // counts it as a moved compared value, and the join (mode fresh) is decided again from the read-back: she joins
  // with no entry, and the flight stamp stays.
  setFlight(n, 'open');
  const db = withRival(w.db, /^SELECT id, status FROM draft_flights WHERE number = 1/, () => setFlight(n, 'running'));
  w.env.DRAFTS_DB = db;
  const cam = await post(n, { actionId: w.actionId(), action: 'join', key: n.key, handle: 'Cam', deviceToken: token('cam-phone') });
  assert.equal(db.rival.ran, 1);
  assert.equal(cam.status, 200, JSON.stringify(cam.body));
  assert.deepEqual(cam.body.me?.entries, []);
  assert.equal(count(w, 'draft_players'), 3);
  assert.deepEqual(one(w, 'SELECT changed_version FROM draft_flights WHERE draft_id = ?', n.id), { changed_version: v }, 'no entry, no flight stamp');

  // The status moves after the load and again after the read-back (staged, then running), so both tries fail: 503
  // busy, nothing written; the same request sent again joins Dee with no entry.
  setFlight(n, 'open');
  const twice = withRival(w.db, /^SELECT id, status FROM draft_flights WHERE number = 1/, (ran) => setFlight(n, ran === 1 ? 'staged' : 'running'), 2);
  w.env.DRAFTS_DB = twice;
  const sent = { actionId: w.actionId(), action: 'join', key: n.key, handle: 'Dee', deviceToken: token('dee-phone') };
  const busy = await post(n, sent);
  assert.equal(twice.rival.ran, 2);
  refused(busy, 503, 'busy');
  assert.equal(busy.body.retryAfterMs, 1_000);
  assert.equal(count(w, 'draft_players'), 3, 'nothing written');
  const again = await post(n, sent);
  assert.equal(again.status, 200);
  assert.equal(again.body.repeated, undefined, 'the first try wrote nothing to repeat');
  assert.deepEqual(again.body.me?.entries, []);
});

test('join by typed code: a code that matched at the load stays uncounted when the door is rotated before the batch, also when a fire makes the join decide again from the new code', async (t) => {
  const w = world(t);
  // Each case sends Sam's join with the code his load reads; a rival changes the draft between his load and his batch.
  const raced = async (n: Night, rival: () => Promise<unknown>): Promise<Answer<WriteAnswer>> => {
    const plain = w.db;
    const db = withRival(plain, /^SELECT id FROM draft_players WHERE handle_key = \?2/, rival);
    w.env.DRAFTS_DB = db;
    const res = await act(n, null, { action: 'join', code: n.code, handle: 'Sam', deviceToken: token(`sam-${n.slug}`) });
    w.env.DRAFTS_DB = plain;
    assert.equal(db.rival.ran, 1, 'the rival ran between the load and the batch');
    return res;
  };

  // The rotation alone: the door line fails, classify step 6 answers 404 door, and the code is not counted again.
  const a = await night(w, 'host-a');
  refused(
    await raced(a, () => hostOk(a, { action: 'door', op: 'rotate' })),
    404,
    'door',
    'rotated alone',
  );
  assert.equal(await counted(w, 'door-fail'), 0, 'rotated alone: the right code is given back');

  // A fire and the rotation: the held flight status fails first (step 5), so the join decides again from the read-back,
  // which holds the new code. The code was right when it was typed, so it is given back all the same.
  const b = await night(w, 'host-b');
  refused(
    await raced(b, async () => {
      setFlight(b, 'running');
      await hostOk(b, { action: 'door', op: 'rotate' });
    }),
    404,
    'door',
    'decided again',
  );
  assert.equal(await counted(w, 'door-fail'), 0, 'decided again: the right code is given back too');
  assert.equal(await counted(w, 'door-fail-all', EVERYONE), 0);
  assert.equal(count(w, 'draft_players'), 0, 'nothing written');
});

test('join: a full draft is 409 full, at load and, when another join takes the last place first, in the guard', async (t) => {
  const w = world(t);
  const n = await night(w);
  addPlayers(n, 'Guest', 119, 'host', 60);
  // Ash's load reads 119 players; Bay's join lands before Ash's batch and takes the last place.
  const db = withRival(w.db, /^SELECT id FROM draft_players WHERE handle_key = \?2/, () => join(n, 'Bay'));
  w.env.DRAFTS_DB = db;
  const ash = await act(n, null, { action: 'join', key: n.key, handle: 'Ash', deviceToken: token('ash-phone') });
  assert.equal(db.rival.ran, 1);
  refused(ash, 409, 'full', 'in the guard');
  assert.equal(ash.body.snapshot?.me, null);
  assert.equal(count(w, 'draft_players'), 120);
  refused(await act(n, null, { action: 'join', key: n.key, handle: 'Cam', deviceToken: token('cam-phone') }), 409, 'full', 'at load');
  assert.equal(one(w, 'SELECT player_count FROM drafts WHERE id = ?', n.id).player_count, 120);
});

test('join flood: 60 joins in 10 minutes stop the 61st, 429 slow, though every joiner left again, in the guard when the 60th lands after its load; a repeat still answers, a host still adds, hosts see 60', async (t) => {
  const w = world(t);
  const n = await night(w);
  const flood = DRAFT_LIMITS.joinFlood.joins;
  const joinRows = () => Number(one(w, "SELECT COUNT(*) AS n FROM draft_actions WHERE draft_id = ? AND kind = 'join'", n.id).n);
  // 60 browsers behind one address each join by the door key and leave at once, half a second apart.
  let last: Record<string, unknown> = {};
  const cycle = async (i: number): Promise<void> => {
    t.mock.timers.setTime(NOW.getTime() + (i - 1) * 500);
    last = { actionId: w.actionId(), action: 'join', key: n.key, handle: `Guest ${i}`, deviceToken: token(`guest-${i}`) };
    assert.equal((await post(n, last)).status, 200, `join ${i}`);
    await ok(n, `guest-${i}`, { action: 'leave' });
  };
  for (let i = 1; i < flood; i += 1) await cycle(i);
  // Ash's load runs with 59 joins in the window; the 60th lands before Ash's batch, so the flood line in Ash's guard
  // counts 60 and refuses him. A count taken at the load would let both in.
  t.mock.timers.setTime(NOW.getTime() + (flood - 1) * 500);
  const raced = withRival(w.db, /^SELECT id FROM draft_players WHERE handle_key = \?2/, () => cycle(flood));
  w.env.DRAFTS_DB = raced;
  const ash = await act(n, null, { action: 'join', key: n.key, handle: 'Ash', deviceToken: token('ash-phone') });
  w.env.DRAFTS_DB = w.db;
  assert.equal(raced.rival.ran, 1, 'the 60th landed between the load and the batch');
  refused(ash, 429, 'slow', 'raced at 59');
  assert.equal(ash.body.retryAfterMs, FLOOD_RETRY_MS);
  assert.equal(joinRows(), flood, 'the 60 joins, and none for Ash');
  assert.equal(count(w, 'draft_players'), 0, 'every joiner left');
  t.mock.timers.setTime(NOW.getTime() + 30_000);
  const at = version(n);
  const late = await act(n, null, { action: 'join', key: n.key, handle: 'Guest 61', deviceToken: token('guest-61') });
  refused(late, 429, 'slow', 'the 61st join in 10 minutes');
  assert.equal(late.body.retryAfterMs, FLOOD_RETRY_MS);
  assert.deepEqual([version(n), count(w, 'draft_players')], [at, 0], 'nothing written');
  // The 60th join sent again, as when its answer was lost: a repeat is answered before any line is read.
  const again = await post(n, last);
  assert.equal(again.status, 200);
  assert.equal(again.body.repeated, true);
  // A host adds a player by hand while the flood is full: add-player is not a join.
  await hostOk(n, { action: 'add-player', handle: 'Hal' });
  assert.equal((await snapshot(n, null, hostHeader(n.host))).body.host?.door.recentJoins, flood, 'the joins of players who left, and no add');
  // The first join turns 10 minutes old: one place comes free, and only one.
  t.mock.timers.setTime(NOW.getTime() + 10 * MINUTE);
  await join(n, 'Guest 61');
  refused(await act(n, null, { action: 'join', key: n.key, handle: 'Guest 62', deviceToken: token('guest-62') }), 429, 'slow', 'the window is full again');
  // Once the window has passed the burst, joins land again.
  t.mock.timers.setTime(NOW.getTime() + 10 * MINUTE + 30_000);
  await join(n, 'Guest 62');
});

// ---------- reattach ----------

test('reattach: the same player again writes nothing; another player is 409 other-player unless switch, which releases the old hold in the same batch', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const bay = await join(n, 'Bay');
  const at = version(n);
  const same = await act(n, 'sam-phone', { action: 'reattach', key: n.key, playerId: sam });
  assert.equal(same.status, 200);
  assert.equal(same.body.version, at, 'nothing written');
  refused(await act(n, 'sam-phone', { action: 'reattach', key: n.key, playerId: bay }), 409, 'other-player');
  refused(await act(n, 'sam-phone', { action: 'reattach', key: n.key, playerId: '999' }), 404, 'gone');
  refused(await act(n, 'sam-phone', { action: 'reattach', key: otherKey(n), playerId: bay, switch: true }), 404, 'door');
  assert.equal(version(n), at);

  const switched = await ok(n, 'sam-phone', { action: 'reattach', key: n.key, playerId: bay, switch: true });
  assert.equal(switched.version, at + 1, 'one write');
  assert.equal(switched.me?.playerId, bay);
  assert.equal(switched.me?.contested, true, "Bay's own phone still holds her");
  assert.equal(switched.me?.holds, 2);
  const old = holdsOf(n, sam);
  assert.deepEqual(
    old.map((h) => [h.how, h.released_by, typeof h.released_at]),
    [['join', 'self', 'string']],
    'the old hold is released, and its row stays',
  );
  const hash = await deviceHash(n, 'sam-phone');
  assert.deepEqual(
    holdsOf(n, bay).map((h) => [h.how, h.device_hash === hash, h.contested, h.released_at]),
    [
      ['join', false, 0, null],
      ['reattach', true, 1, null],
    ],
  );
  for (const id of [sam, bay]) assert.equal(one(w, 'SELECT changed_version FROM draft_players WHERE id = ?', Number(id)).changed_version, at + 1, `player ${id} stamped`);
  const action = one(w, "SELECT player_id, hold_id, detail FROM draft_actions WHERE kind = 'reattach'");
  assert.deepEqual(action, { player_id: Number(bay), hold_id: holdsOf(n, bay)[1].id, detail: JSON.stringify({ playerId: bay, switch: true }) });
});

test('reattach: a player takes at most 4 live holds; a locked player is 409 player-locked', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  for (const device of ['sam-tablet', 'sam-laptop', 'sam-watch']) assert.equal((await reattach(n, device, sam)).status, 200, device);
  const fifth = await reattach(n, 'sam-desk', sam);
  refused(fifth, 409, 'too-many-devices');
  assert.equal(fifth.body.snapshot?.me, null);
  await ok(n, 'sam-watch', { action: 'release' });
  assert.equal((await reattach(n, 'sam-desk', sam)).status, 200, 'a released hold frees its place');
  await hostOk(n, { action: 'lock-player', playerId: sam, locked: true });
  await ok(n, 'sam-desk', { action: 'release' });
  refused(await reattach(n, 'sam-watch', sam), 409, 'player-locked');
  assert.equal(holdsOf(n, sam).filter((h) => h.released_at === null).length, 3);
});

test('reattach: two browsers that both load a player with no live hold cannot both come out clean; the insert decides', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  await ok(n, 'sam-phone', { action: 'release' });
  // The tablet's load sees no live hold on Sam; the laptop's re-attach lands before the tablet's batch.
  const db = withRival(w.db, /^SELECT p\.id, p\.locked/, async () => {
    const laptop = await reattach(n, 'sam-laptop', sam);
    assert.equal(laptop.body.me?.contested, false, 'the first to land is clean');
  });
  w.env.DRAFTS_DB = db;
  const tablet = await reattach(n, 'sam-tablet', sam);
  assert.equal(db.rival.ran, 1);
  assert.equal(tablet.status, 200);
  assert.equal(tablet.body.me?.contested, true, 'the insert saw the hold that landed after this load');
  assert.deepEqual(
    holdsOf(n, sam)
      .filter((h) => h.released_at === null)
      .map((h) => h.contested),
    [0, 1],
  );
});

test('reattach: every re-attach counts under join by address, by door key as by typed code; the 151st in an hour is 429 slow and writes nothing; a join by door key is not counted', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const bay = await join(n, 'Bay');
  assert.equal(await counted(w, 'join'), 0, 'a join by door key counts under the flood limit alone');
  // One browser switches between Sam and Bay, by the door key and by the typed code: one count for the address.
  assert.equal((await reattach(n, 'eve-phone', sam)).status, 200, 'by door key');
  assert.equal(await counted(w, 'join'), 1, 'a re-attach by door key counts');
  await ok(n, 'eve-phone', { action: 'reattach', code: n.code, playerId: bay, switch: true });
  assert.equal(await counted(w, 'join'), 2, 'a re-attach by typed code adds to the same count');
  // 147 more from this address this hour, set as the write batches count them; the 150th lands, the 151st does not.
  const joinKey = await limitKey(w.env, 'join', `v4:${IP}`);
  w.db.raw.prepare('UPDATE draft_limits SET count = ? WHERE window_start = ? AND key_hash = ?').run(PER_HOUR.join - 1, limitHour(new Date()), joinKey);
  await ok(n, 'eve-phone', { action: 'reattach', key: n.key, playerId: sam, switch: true });
  assert.equal(await counted(w, 'join'), PER_HOUR.join, 'the 150th landed');
  const at = version(n);
  const holds = count(w, 'draft_holds');
  const byKey = await act(n, 'eve-phone', { action: 'reattach', key: n.key, playerId: bay, switch: true });
  refused(byKey, 429, 'slow', 'the 151st, by door key');
  assert.equal(byKey.body.retryAfterMs, TO_NEXT_HOUR);
  const byCode = await act(n, 'eve-phone', { action: 'reattach', code: n.code, playerId: bay, switch: true });
  refused(byCode, 429, 'slow', 'by typed code, the same count');
  assert.equal(byCode.body.retryAfterMs, TO_NEXT_HOUR);
  assert.deepEqual([version(n), count(w, 'draft_holds'), await counted(w, 'join')], [at, holds, PER_HOUR.join], 'nothing written; the refused tries rolled their counts back');
  assert.equal(await counted(w, 'door-fail'), 0, 'the typed code matched, so it was given back');
  await join(n, 'Cam');
  assert.equal(await counted(w, 'join'), PER_HOUR.join, 'a join by door key from the same address still lands, uncounted');
  t.mock.timers.setTime(NOW.getTime() + TO_NEXT_HOUR);
  assert.equal((await act(n, 'eve-phone', { action: 'reattach', key: n.key, playerId: bay, switch: true })).status, 200, 'the next hour counts again');
});

// ---------- contested holds, release, locks ----------

test('a contested hold cannot ballot, rename, leave or drop (409 ask-host); it can report, flagged contested, and release', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const bay = await join(n, 'Bay');
  const tablet = await reattach(n, 'sam-tablet', sam);
  assert.equal(tablet.body.me?.contested, true);
  assert.equal(tablet.body.me?.holds, 2);
  const asks: Record<string, unknown>[] = [{ action: 'ballot', flightId: flightOne(n), ranking: [cubeIds(n)[0]] }, { action: 'rename', handle: 'Samwise' }, { action: 'leave' }];
  for (const body of asks) {
    const res = await act(n, 'sam-tablet', body);
    refused(res, 409, 'ask-host', String(body.action));
    assert.equal(res.body.snapshot?.me?.contested, true);
  }
  const pod = plantPod(n, [sam, bay]);
  const at = version(n);
  refused(await act(n, 'sam-tablet', { action: 'drop', podId: pod }), 409, 'ask-host', 'drop');
  assert.equal(version(n), at, 'nothing written');

  const reported = await ok(n, 'sam-tablet', { action: 'report', podId: pod, round: 1, result: { kind: 'win' } });
  const holdId = Number(tablet.body.me?.holdId);
  assert.deepEqual(one(w, "SELECT flag, player_id, hold_id, pod_id FROM draft_actions WHERE kind = 'report'"), {
    flag: 'contested',
    player_id: Number(sam),
    hold_id: holdId,
    pod_id: Number(pod),
  });
  assert.equal(reported.version, at + 1);
  const released = await ok(n, 'sam-tablet', { action: 'release' });
  assert.equal(released.me, null);
});

test('a contested hold can reattach with switch: one write releases it, and the new hold is contested while its player holds themself, clean when nobody does', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const bay = await join(n, 'Bay');
  const tablet = await reattach(n, 'sam-tablet', sam);
  assert.equal(tablet.body.me?.contested, true, "Sam's phone holds him");
  const at = version(n);
  const hash = await deviceHash(n, 'sam-tablet');

  // Bay's phone holds her, so the tablet's new hold on Bay is contested, as any re-attach to her would be.
  const switched = await ok(n, 'sam-tablet', { action: 'reattach', key: n.key, playerId: bay, switch: true });
  assert.equal(switched.version, at + 1, 'one write');
  assert.deepEqual([switched.me?.playerId, switched.me?.contested, switched.me?.holds], [bay, true, 2]);
  assert.deepEqual(
    holdsOf(n, sam).map((h) => [h.how, h.device_hash === hash, h.contested, h.released_by, typeof h.released_at]),
    [
      ['join', false, 0, null, 'object'],
      ['reattach', true, 1, 'self', 'string'],
    ],
    "the tablet's hold on Sam is released by self, and Sam's phone stays clean",
  );
  assert.deepEqual(
    holdsOf(n, bay).map((h) => [h.how, h.device_hash === hash, h.contested, h.released_at]),
    [
      ['join', false, 0, null],
      ['reattach', true, 1, null],
    ],
  );
  for (const id of [sam, bay]) assert.equal(one(w, 'SELECT changed_version FROM draft_players WHERE id = ?', Number(id)).changed_version, at + 1, `player ${id} stamped`);
  assert.deepEqual(one(w, "SELECT player_id, hold_id FROM draft_actions WHERE kind = 'reattach' ORDER BY id DESC LIMIT 1"), {
    player_id: Number(bay),
    hold_id: holdsOf(n, bay)[1].id,
  });
  refused(await act(n, 'sam-tablet', { action: 'rename', handle: 'Bea' }), 409, 'ask-host', 'the new hold is still contested');

  // Nobody holds Cam, whom a host added: the switch gives a clean hold, as a release and then a re-attach would.
  const cam = (await hostOk(n, { action: 'add-player', handle: 'Cam' })).players.find((player) => player.handle === 'Cam')?.id;
  assert.ok(cam, 'Cam is added');
  const clean = await ok(n, 'sam-tablet', { action: 'reattach', key: n.key, playerId: cam, switch: true });
  assert.deepEqual([clean.me?.playerId, clean.me?.contested, clean.me?.holds], [cam, false, 1]);
  assert.deepEqual(
    holdsOf(n, bay).map((h) => [h.contested, h.released_by]),
    [
      [0, null],
      [1, 'self'],
    ],
    "Bay's phone stays clean",
  );
  assert.deepEqual(
    holdsOf(n, cam).map((h) => [h.how, h.device_hash === hash, h.contested, h.released_at]),
    [['reattach', true, 0, null]],
  );
});

test('report flags: same-browser when this browser once held the opponent; unheld when the opponent has no clean live hold', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const bay = await join(n, 'Bay');
  // Sam's phone holds Bay for a moment, then switches back to Sam.
  await ok(n, 'sam-phone', { action: 'reattach', key: n.key, playerId: bay, switch: true });
  const back = await ok(n, 'sam-phone', { action: 'reattach', key: n.key, playerId: sam, switch: true });
  assert.equal(back.me?.contested, false, 'nobody else holds Sam');
  const pod = plantPod(n, [sam, bay]);
  await ok(n, 'sam-phone', { action: 'report', podId: pod, round: 1, result: { kind: 'win' } });
  assert.equal(one(w, "SELECT flag FROM draft_actions WHERE kind = 'report' AND draft_id = ?", n.id).flag, 'same-browser');

  const m = await night(w, 'host-2');
  const ash = await join(m, 'Ash');
  const cam = await join(m, 'Cam');
  await ok(m, 'cam-phone', { action: 'release' });
  const other = plantPod(m, [ash, cam]);
  await ok(m, 'ash-phone', { action: 'report', podId: other, round: 1, result: { kind: 'loss' } });
  assert.equal(one(w, "SELECT flag FROM draft_actions WHERE kind = 'report' AND draft_id = ?", m.id).flag, 'unheld');
});

test('releasing the clean hold clears only the oldest contested hold; confirm-hold clears another; a released hold keeps its row', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  await reattach(n, 'sam-tablet', sam);
  await reattach(n, 'sam-laptop', sam);
  const released = await ok(n, 'sam-phone', { action: 'release' });
  assert.equal(released.me, null);
  const holds = holdsOf(n, sam);
  assert.deepEqual(
    holds.map((h) => [h.how, h.contested, h.released_by]),
    [
      ['join', 0, 'self'],
      ['reattach', 0, null],
      ['reattach', 1, null],
    ],
  );
  assert.equal(holds[0].released_at, NOW.toISOString(), 'the row stays, released');
  assert.equal(one(w, 'SELECT changed_version FROM draft_players WHERE id = ?', Number(sam)).changed_version, released.version, 'the player is stamped');
  assert.equal((await snapshot(n, 'sam-tablet')).body.me?.contested, false);

  refused(await act(n, 'sam-laptop', { action: 'rename', handle: 'Samwise' }), 409, 'ask-host');
  await hostOk(n, { action: 'confirm-hold', holdId: String(holds[2].id) });
  assert.equal(holdsOf(n, sam)[2].contested, 0);
  const renamed = await ok(n, 'sam-laptop', { action: 'rename', handle: 'Samwise' });
  assert.equal(renamed.players.find((p) => p.id === sam)?.handle, 'Samwise');

  refused(await act(n, 'sam-phone', { action: 'release' }), 401, 'not-joined', 'a released hold does nothing');
  assert.equal((await snapshot(n, 'sam-phone')).body.me, null);
  assert.deepEqual((await reattach(n, 'sam-phone', sam)).body.me?.contested, true, 'coming back is a new hold, contested while others hold Sam');
});

test('a host who removes a contested hold also locks the player against re-attach, until lock-player unlocks them', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const tablet = await reattach(n, 'sam-tablet', sam);
  await hostOk(n, { action: 'remove-hold', holdId: tablet.body.me?.holdId });
  assert.equal(one(w, 'SELECT locked FROM draft_players WHERE id = ?', Number(sam)).locked, 1);
  assert.deepEqual(
    holdsOf(n, sam).map((h) => [h.how, h.contested, h.released_by]),
    [
      ['join', 0, null],
      ['reattach', 1, 'host'],
    ],
  );
  refused(await act(n, 'sam-tablet', { action: 'release' }), 401, 'not-joined');
  refused(await reattach(n, 'sam-laptop', sam), 409, 'player-locked');
  assert.equal((await ok(n, 'sam-phone', { action: 'rename', handle: 'Samwise' })).me?.playerId, sam, 'the clean hold goes on');
  await hostOk(n, { action: 'lock-player', playerId: sam, locked: false });
  assert.equal((await reattach(n, 'sam-laptop', sam)).body.me?.contested, true);
});

test('door shut and rotate: a shut door refuses joins and re-attaches 409 door-shut; rotate stops the old code and key at once, and holds stay', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  await hostOk(n, { action: 'door', op: 'shut' });
  const shut = await act(n, null, { action: 'join', key: n.key, handle: 'Bay', deviceToken: token('bay-phone') });
  refused(shut, 409, 'door-shut');
  assert.equal(shut.body.snapshot?.draft.doorOpen, false);
  refused(await act(n, null, { action: 'join', code: n.code, handle: 'Bay', deviceToken: token('bay-phone') }), 409, 'door-shut', 'by typed code');
  refused(await reattach(n, 'sam-tablet', sam), 409, 'door-shut', 'reattach');
  const looked = await door(w, { code: n.code });
  refused(looked, 409, 'door-shut', 'door route');
  assert.equal(looked.body.snapshot?.draft.slug, n.slug);
  assert.equal(await counted(w, 'door-fail'), 0, 'a code that matched a shut door is given back');

  await hostOk(n, { action: 'door', op: 'open' });
  await join(n, 'Bay');
  await hostOk(n, { action: 'door', op: 'rotate' });
  const fresh = one(w, 'SELECT door_code, door_key FROM drafts WHERE id = ?', n.id);
  assert.notEqual(fresh.door_code, n.code);
  assert.notEqual(fresh.door_key, n.key);
  refused(await act(n, null, { action: 'join', code: n.code, handle: 'Cam', deviceToken: token('cam-phone') }), 404, 'door', 'the old code');
  assert.equal(await counted(w, 'door-fail'), 1, 'the old code counts as a failure');
  refused(await act(n, null, { action: 'join', key: n.key, handle: 'Cam', deviceToken: token('cam-phone') }), 404, 'door', 'the old key');
  refused(await door(w, { key: n.key }), 404, 'door', 'the old key, door route');
  assert.equal(await counted(w, 'door-fail'), 1, 'keys are never counted');
  assert.equal((await snapshot(n, 'sam-phone')).body.me?.playerId, sam, 'holds made through the old door stay');

  // A rotate that lands between a join's load and its batch: the door line refuses it, 404 door, and the code,
  // which matched at load, is not counted again.
  n.code = String(fresh.door_code);
  n.key = String(fresh.door_key);
  const db = withRival(w.db, /^SELECT id FROM draft_players WHERE handle_key = \?2/, () => hostOk(n, { action: 'door', op: 'rotate' }));
  w.env.DRAFTS_DB = db;
  refused(await act(n, null, { action: 'join', code: n.code, handle: 'Cam', deviceToken: token('cam-phone') }), 404, 'door', 'rotated in flight');
  assert.equal(db.rival.ran, 1);
  assert.equal(await counted(w, 'door-fail'), 1);
  assert.equal(count(w, 'draft_players'), 2);
});

// ---------- hold history ----------

/**
 * How a plan step may reach draft_holds without walking a hold history: the live holds of a player or of the draft
 * (released_at pinned to NULL), a browser's live hold, one browser's holds of one player (FLAG_HOLDS reads one, under
 * LIMIT 1), or a hold by its id.
 */
const LIVE_OR_ONE = [
  'draft_holds_player (draft_id=? AND player_id=? AND released_at=?)',
  'draft_holds_released (draft_id=? AND released_at=?)',
  'draft_holds_device (draft_id=? AND device_hash=?)',
  'draft_holds_browser (draft_id=? AND device_hash=? AND player_id=?)',
  'INTEGER PRIMARY KEY (rowid=?)',
];
/** The released holds newest first: bounded only with no temp B-tree beside it, so that LIMIT 30 ends the walk. */
const NEWEST_RELEASED = 'draft_holds_released (draft_id=? AND released_at>?)';

/** The plan steps of `sql` that walk a hold history: a table scan, any other search of draft_holds, or a sorted walk. */
function historyWalks(w: World, sql: string): string[] {
  const values = Array.from({ length: scanSql(sql).parameters }, () => 1);
  const plan = w.db.rows(`EXPLAIN QUERY PLAN ${sql}`, ...values).map((row) => ({ parent: Number(row.parent), detail: String(row.detail) }));
  const sorted = (parent: number) => plan.some((step) => step.parent === parent && step.detail.startsWith('USE TEMP B-TREE'));
  const walks = (step: { parent: number; detail: string }): boolean => {
    if (step.detail.startsWith('SCAN ')) return !/^SCAN (CONSTANT ROW|\(subquery-\d+\))$/.test(step.detail) && !step.detail.includes(' VIRTUAL TABLE');
    if (!/\bdraft_holds\b|INDEX draft_holds_/.test(step.detail) || LIVE_OR_ONE.some((end) => step.detail.endsWith(end))) return false;
    return !step.detail.endsWith(NEWEST_RELEASED) || sorted(step.parent);
  };
  return plan.filter(walks).map((step) => step.detail);
}

test('hold history: on 20,000 released holds, 10,000 of them on one player, no statement the routes make walks a history or sorts one', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const bay = await join(n, 'Bay');
  const pod = plantPod(n, [sam, bay]);
  // One browser switched between Sam and Bay 20,000 times, a minute ago.
  const ago = new Date(NOW.getTime() - MINUTE).toISOString();
  w.db.raw
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
       INSERT INTO draft_holds (draft_id, player_id, device_hash, how, contested, platform, created_at, seen_at, released_at, released_by)
       SELECT ?1, CASE i % 2 WHEN 0 THEN ?2 ELSE ?3 END, ?4, 'reattach', 0, 'other', ?5, ?5, ?5, 'self' FROM n`,
    )
    .run(n.id, Number(sam), Number(bay), 'e'.repeat(64), ago);
  assert.equal(Number(one(w, 'SELECT COUNT(*) AS n FROM draft_holds WHERE player_id = ? AND released_at IS NOT NULL', Number(sam)).n), 10_000);

  // Every route that reads holds: both snapshots, a contested re-attach, a report, a release that turns the contested
  // hold clean, a switch, confirm-hold, remove-hold, and a join and a leave.
  w.db.meter.reset();
  assert.equal((await snapshot(n, null, hostHeader(n.host))).body.host?.players.flatMap((p) => p.holds).length, 32, '2 live and the newest 30');
  assert.equal((await snapshot(n, 'sam-phone')).body.me?.playerId, sam);
  assert.equal((await reattach(n, 'sam-tablet', sam)).body.me?.contested, true);
  await ok(n, 'bay-phone', { action: 'report', podId: pod, round: 1, result: { kind: 'win' } });
  await ok(n, 'sam-phone', { action: 'release' });
  const tablet = await ok(n, 'sam-tablet', { action: 'reattach', key: n.key, playerId: bay, switch: true });
  await hostOk(n, { action: 'confirm-hold', holdId: tablet.me?.holdId });
  await hostOk(n, { action: 'remove-hold', holdId: String(one(w, 'SELECT id FROM draft_holds WHERE player_id = ? AND released_at IS NULL ORDER BY id LIMIT 1', Number(bay)).id) });
  await join(n, 'Cam');
  await ok(n, 'cam-phone', { action: 'leave' });

  const reads = [...new Set(w.db.meter.sql)].filter((sql) => /\bdraft_holds\b/.test(sql));
  const walking = reads.map((sql) => ({ sql: sql.replace(/\s+/g, ' '), steps: historyWalks(w, sql) })).filter((read) => read.steps.length > 0);
  assert.deepEqual(walking, []);
  // Among them: the host's holds read, myHold's count, the hold room line, the report's flag read, the turn to clean.
  for (const shape of [/ORDER BY released_at DESC, id DESC LIMIT 30/, /AS holds\s+FROM draft_holds h/, /released_at IS NULL\) < \?\d+/, /JOIN draft_holds h ON h\.id = \(SELECT id FROM draft_holds/, /contested = 1 ORDER BY id LIMIT 1/]) {
    assert.ok(reads.some((sql) => shape.test(sql)), String(shape));
  }
  // The check is real: the reads these indexes replaced walk the history, and a newest 30 by an unindexed order sorts it.
  for (const old of [
    `SELECT id FROM draft_holds WHERE draft_id = ?1 AND (released_at IS NULL OR id IN (SELECT id FROM draft_holds WHERE draft_id = ?1 AND released_at IS NOT NULL ORDER BY released_at DESC, id DESC LIMIT 30)) ORDER BY id`,
    `SELECT player_id FROM draft_holds WHERE (released_at IS NULL OR device_hash = ?2) AND player_id IN (SELECT player_id FROM draft_seats WHERE pod_id = ?3 AND draft_id = ?1) AND draft_id = ?1`,
    `SELECT COUNT(*) FROM draft_holds WHERE draft_id = ?1 AND player_id = ?2 AND contested = 0`,
    `SELECT id FROM draft_holds WHERE draft_id = ?1 AND released_at IS NOT NULL ORDER BY seen_at DESC LIMIT 30`,
  ]) {
    assert.notDeepEqual(historyWalks(w, old), [], old);
  }
});

// ---------- the device cookie ----------

test('the device cookie: set again on every successful player write and on no refusal; a cookie name sent twice counts as none', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  await join(n, 'Bay');
  const renamed = await act(n, 'sam-phone', { action: 'rename', handle: 'Samwise' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.headers.get('Set-Cookie'), cookieFor('sam-phone'), 'same token, fresh Max-Age');
  const taken = await act(n, 'sam-phone', { action: 'rename', handle: 'Bay' });
  refused(taken, 409, 'name-taken');
  assert.equal(taken.headers.get('Set-Cookie'), null);

  const twice = { Cookie: `${DEVICE_COOKIE}=${token('sam-phone')}; theme=dark; ${DEVICE_COOKIE}=${token('sam-phone')}` };
  refused(await act(n, null, { action: 'rename', handle: 'Sammy' }, twice), 401, 'not-joined');
  refused(await act(n, null, { action: 'join', key: n.key, handle: 'Sammy' }, twice), 400, 'bad', 'no cookie and no body token');
  assert.equal((await snapshot(n, null, twice)).body.me, null);
  const among = { Cookie: `theme=dark; x${DEVICE_COOKIE}=${token('bay-phone')}; ${DEVICE_COOKIE}=${token('sam-phone')}` };
  assert.equal((await snapshot(n, null, among)).body.me?.playerId, sam, 'found by its exact name among others');
});

test('the device cookie wins over a body token, which must still be well formed; join and reattach with neither are 400 bad', async (t) => {
  const w = world(t);
  const n = await night(w);
  const before = limits(w);
  const res = await act(n, 'sam-phone', { action: 'join', key: n.key, handle: 'Sam', deviceToken: token('stray-phone') });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Set-Cookie'), cookieFor('sam-phone'));
  const sam = res.body.me?.playerId;
  assert.equal(holdsOf(n, sam)[0].device_hash, await deviceHash(n, 'sam-phone'));
  assert.equal((await snapshot(n, 'stray-phone')).body.me, null, 'the body token made nothing');

  for (const deviceToken of ['short', `${token('x').slice(1)}!`, 'a'.repeat(43), 42]) {
    refused(await act(n, 'sam-phone', { action: 'join', key: n.key, handle: 'Sam', deviceToken }), 400, 'bad', `join ${JSON.stringify(deviceToken)}`);
    refused(await act(n, 'sam-phone', { action: 'reattach', key: n.key, playerId: sam, deviceToken }), 400, 'bad', `reattach ${JSON.stringify(deviceToken)}`);
  }
  refused(await act(n, null, { action: 'join', code: n.code, handle: 'Bay' }), 400, 'bad', 'join with neither');
  refused(await act(n, null, { action: 'reattach', code: n.code, playerId: sam }), 400, 'bad', 'reattach with neither');
  refused(await act(n, null, { action: 'join', code: n.code, handle: 'Bay' }, { Cookie: `${DEVICE_COOKIE}=short` }), 400, 'bad', 'a cookie value that is not a token');
  refused(await act(n, null, { action: 'join', code: n.code, handle: 'Bay', deviceToken: 'short' }), 400, 'bad', 'typed code, malformed token');
  assert.deepEqual(limits(w), before, 'refused before anything is counted');
});

test('a repeated join or reattach sets the cookie when its token hashes to the hold the first write made, and none when it does not', async (t) => {
  const w = world(t);
  const n = await night(w);
  // Sam's join lands but its answer is lost; the page sends the same request again.
  const first = { actionId: w.actionId(), action: 'join', key: n.key, handle: 'Sam', deviceToken: token('sam-phone') };
  assert.equal((await post(n, first)).status, 200);
  const at = version(n);
  const again = await post(n, first);
  assert.equal(again.status, 200);
  assert.equal(again.body.repeated, true);
  assert.equal(again.body.version, at);
  assert.equal(again.headers.get('Set-Cookie'), cookieFor('sam-phone'));
  const sam = again.body.me?.playerId;
  assert.ok(sam);
  // The same request beside a valid cookie of another token: that token made no hold, so no cookie.
  const beside = await post(n, first, cookieHeader(token('bay-phone')));
  assert.equal(beside.body.repeated, true);
  assert.equal(beside.headers.get('Set-Cookie'), null);
  // Bay's join is made with her cookie, then retried without it: the body token never made the hold.
  const bay = { actionId: w.actionId(), action: 'join', key: n.key, handle: 'Bay', deviceToken: token('bay-tablet') };
  assert.equal((await post(n, bay, cookieHeader(token('bay-phone')))).headers.get('Set-Cookie'), cookieFor('bay-phone'));
  const lost = await post(n, bay);
  assert.equal(lost.body.repeated, true);
  assert.equal(lost.headers.get('Set-Cookie'), null);
  assert.equal(lost.body.me, null);

  // reattach by typed code: the same rules, and the repeat passed the door before, so its count is given back.
  const re = { actionId: w.actionId(), action: 'reattach', code: n.code, playerId: sam, deviceToken: token('sam-tablet') };
  assert.equal((await post(n, re)).status, 200);
  const reAgain = await post(n, re);
  assert.equal(reAgain.body.repeated, true);
  assert.equal(reAgain.headers.get('Set-Cookie'), cookieFor('sam-tablet'));
  const reBeside = await post(n, re, cookieHeader(token('sam-laptop')));
  assert.equal(reBeside.body.repeated, true);
  assert.equal(reBeside.headers.get('Set-Cookie'), null);
  assert.equal(version(n), at + 2, 'no repeat wrote anything');
  assert.equal(await counted(w, 'door-fail'), 0);
  assert.equal(await counted(w, 'join'), 1, 'only the write that landed counts');
});

// ---------- player actions through the route ----------

test('rename and leave through the route: a taken handle is 409 name-taken; a seated player cannot leave; leaving takes holds and entries and recounts', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const bay = await join(n, 'Bay');
  const ash = await join(n, 'Ash');
  w.db.meter.reset();
  const renamed = await ok(n, 'sam-phone', { action: 'rename', handle: '  Samwise  ' });
  assert.equal(w.db.meter.queries, 3, 'load, batch, snapshot');
  assert.equal(renamed.players.find((p) => p.id === sam)?.handle, 'Samwise');
  assert.equal(one(w, 'SELECT changed_version FROM draft_players WHERE id = ?', Number(sam)).changed_version, renamed.version);
  const taken = await act(n, 'sam-phone', { action: 'rename', handle: 'BAY' });
  refused(taken, 409, 'name-taken');
  assert.equal(taken.body.playerId, bay);
  refused(await act(n, 'sam-phone', { action: 'rename', handle: 'x' }), 400, 'name');
  assert.equal((await ok(n, 'sam-phone', { action: 'rename', handle: 'SAMWISE' })).players.find((p) => p.id === sam)?.handle, 'SAMWISE', 'its own handle in another case');
  refused(await act(n, null, { action: 'rename', handle: 'Sammy' }), 401, 'not-joined', 'no cookie');

  const left = await ok(n, 'ash-phone', { action: 'leave' });
  assert.equal(left.me, null);
  assert.equal(
    left.players.some((p) => p.id === ash),
    false,
  );
  assert.equal(one(w, 'SELECT player_count FROM drafts WHERE id = ?', n.id).player_count, 2);
  assert.equal(w.db.rows('SELECT * FROM draft_holds WHERE player_id = ?', Number(ash)).length, 0);
  assert.equal(w.db.rows('SELECT * FROM draft_entries WHERE player_id = ?', Number(ash)).length, 0);
  assert.equal(one(w, 'SELECT changed_version FROM draft_flights WHERE draft_id = ?', n.id).changed_version, left.version, 'the flight input stamp');
  assert.equal(left.flights[0].entered, 2);
  refused(await act(n, 'ash-phone', { action: 'leave' }), 401, 'not-joined');

  plantPod(n, [sam, bay]);
  const seated = await act(n, 'bay-phone', { action: 'leave' });
  refused(seated, 409, 'seated');
  assert.equal(seated.body.snapshot?.me?.playerId, bay);
});

test('ballot through the route: stored as sent less unknown ids and repeats, at most 2 marks, null withdraws; not-entered, fired and gone', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const flight = flightOne(n);
  const [arcana, bramble, cinder] = cubeIds(n);
  const sent = await ok(n, 'sam-phone', { action: 'ballot', flightId: flight, ranking: [bramble, '999', arcana, bramble], avoid: [bramble] });
  assert.deepEqual(one(w, 'SELECT ranking, avoid, entered_by, changed_version FROM draft_entries WHERE player_id = ?', Number(sam)), {
    ranking: JSON.stringify([bramble, arcana]),
    avoid: JSON.stringify([bramble]),
    entered_by: 'player',
    changed_version: sent.version,
  });
  assert.deepEqual(sent.me?.entries, [{ flightId: flight, hasBallot: true, ballot: { ranking: [bramble, arcana], avoid: [bramble] }, enteredBy: 'player' }]);
  assert.equal(sent.flights[0].ballots, 1);
  assert.equal(one(w, 'SELECT changed_version FROM draft_flights WHERE id = ?', Number(flight)).changed_version, sent.version);

  refused(await act(n, 'sam-phone', { action: 'ballot', flightId: flight, ranking: [], avoid: [arcana, bramble, cinder] }), 400, 'avoid-limit');
  const two = await ok(n, 'sam-phone', { action: 'ballot', flightId: flight, ranking: [cinder], avoid: [arcana, '999', bramble, arcana] });
  assert.deepEqual(two.me?.entries[0].ballot, { ranking: [cinder], avoid: [arcana, bramble] }, 'marks are counted after cleaning');
  const withdrawn = await ok(n, 'sam-phone', { action: 'ballot', flightId: flight, ranking: null, avoid: [arcana] });
  assert.deepEqual(withdrawn.me?.entries, [{ flightId: flight, hasBallot: false, ballot: null, enteredBy: null }]);
  assert.deepEqual(one(w, 'SELECT ranking, avoid, entered_by FROM draft_entries WHERE player_id = ?', Number(sam)), { ranking: null, avoid: null, entered_by: null });

  refused(await act(n, 'sam-phone', { action: 'ballot', flightId: '999', ranking: [] }), 404, 'gone');
  setFlight(n, 'running');
  await join(n, 'Bay');
  refused(await act(n, 'sam-phone', { action: 'ballot', flightId: flight, ranking: [arcana] }), 409, 'fired');
  setFlight(n, 'open');
  const missing = await act(n, 'bay-phone', { action: 'ballot', flightId: flight, ranking: [arcana] });
  refused(missing, 409, 'not-entered', 'Bay joined after fire');
  assert.deepEqual(missing.body.snapshot?.me?.entries, []);
});

test('report and drop through the route: the engine applies them as this player; a same report writes nothing; a pod not in the draft is gone', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const bay = await join(n, 'Bay');
  await join(n, 'Ash');
  const pod = plantPod(n, [sam, bay]);
  const result = { kind: 'games', won: 2, lost: 1 };
  w.db.meter.reset();
  const reported = await ok(n, 'sam-phone', { action: 'report', podId: pod, round: 1, result });
  assert.equal(w.db.meter.queries, 3, 'load, batch, snapshot');
  const match = podState(n, pod).rounds[0].matches[0];
  const samIsA = match.a === sam;
  assert.deepEqual(
    [match.reportedBy, match.result],
    [sam, { winner: samIsA ? 'a' : 'b', games: samIsA ? { a: 2, b: 1, drawn: 0 } : { a: 1, b: 2, drawn: 0 } }],
  );
  const row = one(w, "SELECT player_id, flight_id, pod_id, flag, detail FROM draft_actions WHERE kind = 'report'");
  assert.deepEqual(
    { ...row, detail: JSON.parse(String(row.detail)) },
    {
      player_id: Number(sam),
      flight_id: Number(flightOne(n)),
      pod_id: Number(pod),
      flag: null,
      detail: { podId: pod, round: 1, pod: { type: 'report', actor: { role: 'player', id: sam }, round: 1, player: sam, result } },
    },
    'Bay holds her own player, so no flag',
  );
  assert.equal(one(w, 'SELECT changed_version FROM draft_pods WHERE id = ?', Number(pod)).changed_version, reported.version, 'the pod stamp');

  const same = await ok(n, 'sam-phone', { action: 'report', podId: pod, round: 1, result });
  assert.equal(same.version, reported.version, 'a same report writes nothing');
  const stranger = await act(n, 'ash-phone', { action: 'report', podId: pod, round: 1, result: { kind: 'win' } });
  assert.equal(stranger.status, 409);
  assert.equal(stranger.body.from, 'pod', 'the engine refuses a player not in the pod');
  refused(await act(n, 'sam-phone', { action: 'report', podId: '999', round: 1, result }), 404, 'gone');
  refused(await act(n, 'sam-phone', { action: 'report', podId: pod, round: 0, result }), 400, 'bad');

  const dropped = await ok(n, 'bay-phone', { action: 'drop', podId: pod });
  assert.equal(dropped.version, reported.version + 1);
  assert.notEqual(podState(n, pod).players.find((p) => p.id === bay)?.droppedAfter, null);
  assert.equal(JSON.parse(String(one(w, "SELECT detail FROM draft_actions WHERE kind = 'drop'").detail)).pod.type, 'drop');
  refused(await act(n, 'bay-phone', { action: 'drop', podId: '999' }), 404, 'gone');
});

// ---------- the snapshot and the version poll ----------

test('snapshot and version poll: me comes from the cookie; a host header naming no live link is 401; 503 before 404 before 401; the poll reads no cookie, header or marker', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = await join(n, 'Sam');
  const unknown = n.slug === 'BCDFGHJKMN' ? 'BCDFGHJKMP' : 'BCDFGHJKMN';
  const mine = await snapshot(n, 'sam-phone');
  assert.equal(mine.status, 200);
  assert.equal(mine.headers.get('Cache-Control'), 'no-store');
  assert.equal(mine.body.me?.playerId, sam);
  assert.equal(mine.body.host, null);
  assert.equal(mine.body.version, version(n));
  const anyone = await snapshot(n, null);
  assert.equal(anyone.body.me, null);
  assert.deepEqual(
    anyone.body.players.map((p) => p.handle),
    ['Sam'],
  );
  assert.equal((await snapshot(n, null, hostHeader(n.host))).body.host?.role, 'host');
  for (const value of ['', 'not a token', token('stranger')]) refused(await snapshot(n, null, { [HOST_HEADER]: value }), 401, 'host', JSON.stringify(value));
  refused(await snapshot(n, null, {}, unknown), 404, 'gone');
  refused(await snapshot(n, null, { [HOST_HEADER]: 'not a token' }, unknown), 404, 'gone', '404 before 401');

  const odd = { [HOST_HEADER]: 'not a token', Cookie: `${DEVICE_COOKIE}=short` };
  assert.deepEqual((await poll(w, n.slug, odd)).body, { version: version(n), status: 'live', minPollMs: 5_000, now: NOW.toISOString() });
  refused(await poll(w, unknown), 404, 'gone');

  // Past closesAt, both read closed before any clean-up has run.
  const closesAt = String(one(w, 'SELECT closes_at FROM drafts WHERE id = ?', n.id).closes_at);
  t.mock.timers.setTime(Date.parse(closesAt) + MINUTE);
  const closedPoll = await poll(w, n.slug);
  assert.deepEqual([closedPoll.body.status, closedPoll.body.minPollMs], ['closed', 60_000]);
  assert.equal((await snapshot(n, 'sam-phone')).body.draft.status, 'closed');
  t.mock.timers.setTime(NOW.getTime());

  w.db.raw.prepare("UPDATE draft_meta SET value = 'production' WHERE name = 'environment'").run();
  refused(await snapshot(n, 'sam-phone'), 503, 'preview');
  refused(await snapshot(n, null, { [HOST_HEADER]: 'not a token' }, unknown), 503, 'preview', '503 before 404');
  refused(await act(n, 'sam-phone', { action: 'rename', handle: 'Samwise' }), 503, 'preview');
  refused(await door(w, { key: n.key }), 503, 'preview');
  assert.equal((await poll(w, n.slug)).status, 200, 'the poll does not check the marker');
});
