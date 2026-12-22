// POST /api/drafts and createDraft (src/server/drafts/create.ts): who may create in each creation mode, the host key
// and its count, the human check (fetch mocked), Library Cubes and Cubes by name, the content codes, the create count,
// the retry check, the host who plays (cookie, hold, flight 1 entry), code clashes with scripted random bytes, races,
// clean-up after a create, the route's own checks and the query budget. Every test builds its own world.
// Spec: docs/drafts/DATA-AND-API.md sections 2, 3, 5, 7, 9, 10 and 12 (the server-create.test.ts row).
// Run: node --test tests/drafts/server-create.test.ts
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test, type TestContext } from 'node:test';
import { onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestGet, onRequestPost } from '../../functions/api/drafts/index.ts';
import { newDoorCode, newDoorKey, newSeed, newSlug } from '../../src/lib/drafts/codes.ts';
import {
  DEVICE_COOKIE,
  DOOR_ALPHABET,
  DOOR_KEY_LENGTH,
  DOOR_LENGTH,
  DRAFT_LIMITS,
  PER_HOUR,
  SLUG_LENGTH,
  type CreateBody,
  type WriteAnswer,
} from '../../src/lib/drafts/shared.ts';
import { bodyHash } from '../../src/lib/drafts/validate.ts';
import { lineRead, lines } from '../../src/server/drafts/db.ts';
import type { DraftsEnv } from '../../src/server/drafts/env.ts';
import { limitHour, limitKey, type LimitScope } from '../../src/server/drafts/limits.ts';
import { sha256Hex } from '../../src/server/where-we-play/http.ts';
import { draftsDb } from './d1.ts';
import { HOST_KEY, IP, LIBRARY, NOW, cookieHeader, jsonRequest, logLines, read, refused, seededBytes, token, withRival, world, type Answer, type World } from './helpers.ts';

// ---------- the parts every test uses ----------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const PATH = '/api/drafts';
const PRODUCTION = 'https://theludarium.com/api/drafts';
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_SECRET = 'test-turnstile-secret';
const OTHER_IP = '198.51.100.9';
/** Open mode, set up: Turnstile's secret and the salt. */
const OPEN: DraftsEnv = { DRAFTS_CREATE: 'open', TURNSTILE_SECRET_KEY: TURNSTILE_SECRET, WWP_HASH_SALT: 'test-salt' };
const SLUG = new RegExp(`^[${DOOR_ALPHABET}]{${SLUG_LENGTH}}$`);
const DOOR_CODE = new RegExp(`^[${DOOR_ALPHABET}]{${DOOR_LENGTH}}$`);
const DOOR_KEY = new RegExp(`^[A-Za-z0-9_-]{${DOOR_KEY_LENGTH}}$`);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';

const later = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const cookieOf = (deviceToken: string) => `${DEVICE_COOKIE}=${deviceToken}; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Lax`;

/** A key-mode create body: Arcana from the Library and a Cube by name, a fresh action id, and a host token of its own. */
function body(w: World, over: Partial<CreateBody> = {}): CreateBody {
  const actionId = w.actionId();
  return { actionId, hostToken: token(`host ${actionId}`), hostKey: HOST_KEY, cubes: [{ libraryId: LIBRARY.arcana.id }, { name: 'Driftwood Pile' }], ...over };
}

/** POST /api/drafts through the route, from IP on the test site unless `url` is a whole address. */
async function create(w: World, sent: unknown, headers: Record<string, string | null> = {}, url = PATH): Promise<Answer<WriteAnswer>> {
  return read<WriteAnswer>(onRequestPost({ request: jsonRequest('POST', url, sent, headers), env: w.env, params: {} }));
}

const count = (w: World, table: string) => Number(w.db.rows(`SELECT COUNT(*) AS n FROM ${table}`)[0]?.n);

/** Every table but the limiter's and the error log's, to show a request wrote nothing else. */
function tables(w: World): Record<string, unknown> {
  return Object.fromEntries(Object.entries(w.db.dump()).filter(([name]) => name !== 'draft_limits' && name !== 'draft_errors'));
}

/** A draft_limits count for this hour: key-fail or create from IP unless another subject is named. */
async function counted(w: World, scope: LimitScope, subject = `v4:${IP}`): Promise<number> {
  const rows = w.db.rows('SELECT count FROM draft_limits WHERE window_start = ? AND key_hash = ?', limitHour(new Date()), await limitKey(w.env, scope, subject));
  return Number(rows[0]?.count ?? 0);
}

type Verify = { checks: { url: string; secret: unknown; response: unknown; remoteip: unknown }[]; answer: boolean | 'throw' };

/** fetch as Turnstile's siteverify: each check is kept, and `answer` (changeable) says how it ends. Call once per test. */
function turnstile(t: TestContext, answer: Verify['answer'] = true): Verify {
  const verify: Verify = { checks: [], answer };
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const form = init?.body instanceof FormData ? init.body : null;
    verify.checks.push({ url: String(input), secret: form?.get('secret') ?? null, response: form?.get('response') ?? null, remoteip: form?.get('remoteip') ?? null });
    if (verify.answer === 'throw') throw new Error('siteverify did not answer');
    return Response.json({ success: verify.answer });
  });
  return verify;
}

/** A draft row put straight into the database: a slug, door code or door key for a create to clash with, or a draft due to close. */
function plant(w: World, row: { slug: string; doorCode?: string; doorKey?: string; status?: 'live' | 'closed'; closesAt?: string }): void {
  w.db.raw
    .prepare("INSERT INTO drafts (slug, title, status, door_code, door_key, closes_at, closed_at, created_at, updated_at) VALUES (?, 'Planted', ?, ?, ?, ?, ?, ?, ?)")
    .run(row.slug, row.status ?? 'live', row.doorCode ?? null, row.doorKey ?? null, row.closesAt ?? later(24 * HOUR), row.status === 'closed' ? NOW.toISOString() : null, later(-HOUR), later(-HOUR));
}

/** Players put straight into a draft, as joins would add them. */
function addPlayers(w: World, draftId: number, howMany: number): void {
  const start = Number(w.db.rows('SELECT COUNT(*) AS n FROM draft_players WHERE draft_id = ?', draftId)[0]?.n);
  const insert = w.db.raw.prepare("INSERT INTO draft_players (draft_id, handle, handle_key, added_by, changed_version, created_at, updated_at) VALUES (?, ?, ?, 'self', 1, ?, ?)");
  for (let i = start; i < start + howMany; i += 1) insert.run(draftId, `Player ${i}`, `player${i}`, NOW.toISOString(), NOW.toISOString());
}

/** What a create draws on each try, in order, from `seed`: slug, door code, door key, flight seed. */
function draws(seed: number, tries: number): { slug: string; code: string; key: string; seed: number }[] {
  const random = seededBytes(seed);
  return Array.from({ length: tries }, () => ({ slug: newSlug(random), code: newDoorCode(random), key: newDoorKey(random), seed: newSeed(random) }));
}

// ---------- key mode ----------

test('key mode: the right key makes the draft, its door, flight 1, the host link and the Cubes in one batch', async (t) => {
  const w = world(t);
  const verify = turnstile(t);
  const sent = body(w);
  const res = await create(w, sent);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.headers.get('Set-Cookie'), null, 'no cookie when the host does not play');
  assert.equal(res.headers.get('X-Drafts'), '1');
  assert.equal(verify.checks.length, 0, 'a preview host without the secret skips the human check');
  const answer = res.body;
  assert.equal(answer.repeated, undefined);
  assert.equal(answer.version, 1);
  assert.match(answer.draft.slug, SLUG);
  assert.deepEqual(answer.draft, {
    slug: answer.draft.slug,
    title: 'Cube draft',
    status: 'live',
    closesAt: later(24 * HOUR),
    closedAt: null,
    roundMinutes: 50,
    practice: false,
    doorOpen: true,
  });
  assert.deepEqual(answer.cubes, [
    { id: '1', libraryId: '1', name: 'Arcana', owner: 'Ash' },
    { id: '2', libraryId: null, name: 'Driftwood Pile', owner: '' },
  ]);
  assert.deepEqual(answer.players, []);
  assert.deepEqual(answer.flights, [{ id: '1', number: 1, status: 'open', entered: 0, ballots: 0 }]);
  assert.equal(answer.me, null);
  assert.ok(answer.host, 'the new link sees the host part');
  assert.equal(answer.host.role, 'host');
  assert.match(answer.host.door.code ?? '', DOOR_CODE);
  assert.match(answer.host.door.key ?? '', DOOR_KEY);
  assert.deepEqual(answer.host.links, [{ id: '1', role: 'host', label: '', how: 'create', madeBy: null, createdAt: NOW.toISOString(), revokedAt: null }]);
  assert.deepEqual(
    answer.host.log.map((entry) => [entry.kind, entry.actor, entry.hostId, entry.playerId, entry.detail]),
    [['create', 'host', '1', null, { cubes: 2 }]],
  );

  const at = NOW.toISOString();
  const tokenHash = await sha256Hex(`drafts-host:${sent.hostToken}`);
  assert.deepEqual(w.db.rows('SELECT * FROM drafts'), [
    {
      id: 1,
      slug: answer.draft.slug,
      title: 'Cube draft',
      status: 'live',
      door_code: answer.host.door.code,
      door_key: answer.host.door.key,
      door_open: 1,
      version: 1,
      changed_version: 1,
      player_count: 0,
      round_minutes: 50,
      is_practice: 0,
      created_how: 'key',
      closes_at: later(24 * HOUR),
      closed_at: null,
      created_at: at,
      updated_at: at,
    },
  ]);
  assert.deepEqual(w.db.rows('SELECT * FROM draft_hosts'), [
    { id: 1, draft_id: 1, role: 'host', token_hash: tokenHash, label: '', how: 'create', made_by: null, created_at: at, revoked_at: null },
  ]);
  assert.deepEqual(w.db.rows('SELECT * FROM draft_cubes'), [
    { id: 1, draft_id: 1, cube_id: 1, cube_name: 'Arcana', cube_owner: 'Ash', created_at: at },
    { id: 2, draft_id: 1, cube_id: null, cube_name: 'Driftwood Pile', cube_owner: '', created_at: at },
  ]);
  const [flight] = w.db.rows('SELECT number, status, seed, changed_version, proposal_version, overrides_version, proposal, pod_count FROM draft_flights');
  assert.ok(Number.isSafeInteger(flight.seed) && Number(flight.seed) >= 0 && Number(flight.seed) <= 0xffffffff, `seed ${String(flight.seed)}`);
  assert.deepEqual({ ...flight, seed: 'drawn' }, { number: 1, status: 'open', seed: 'drawn', changed_version: 1, proposal_version: 1, overrides_version: 1, proposal: null, pod_count: null });
  assert.deepEqual(w.db.rows('SELECT * FROM draft_actions'), [
    {
      id: 1,
      draft_id: 1,
      action_key: sent.actionId,
      kind: 'create',
      actor: 'host',
      player_id: null,
      hold_id: null,
      host_id: 1,
      flight_id: null,
      pod_id: null,
      base_version: 0,
      version_after: 1,
      body_hash: await bodyHash(sent),
      detail: '{"cubes":2}',
      flag: null,
      created_at: at,
    },
  ]);
  assert.equal(count(w, 'draft_players') + count(w, 'draft_holds') + count(w, 'draft_entries'), 0);
  assert.equal(await counted(w, 'key-fail'), 0, 'the right key is given back');
  assert.equal(await counted(w, 'create'), 1);
  const text = JSON.stringify(answer);
  for (const secret of [sent.hostToken, tokenHash, HOST_KEY]) assert.ok(!text.includes(secret), 'no token, token hash or host key in the answer');
});

test('key mode: a wrong or missing key is 403 host-key and stays counted; the 21st try in the hour is 429', async (t) => {
  const w = world(t);
  for (let i = 1; i <= PER_HOUR.keyFail; i += 1) {
    const hostKey = i === 1 ? undefined : `wrong-host-key-${String(i).padStart(12, '0')}`;
    refused(await create(w, body(w, { hostKey })), 403, 'host-key', `try ${i}`);
  }
  assert.equal(await counted(w, 'key-fail'), PER_HOUR.keyFail);
  const past = await create(w, body(w, { hostKey: 'still-the-wrong-host-key-000' }));
  refused(past, 429, 'slow');
  assert.equal(past.body.retryAfterMs, 40 * MINUTE, 'until the next hour');
  refused(await create(w, body(w)), 429, 'slow', 'even the right key waits out the hour');
  assert.equal(await counted(w, 'key-fail'), PER_HOUR.keyFail, 'tries past the limit are given back');
  assert.equal(count(w, 'drafts'), 0);
  assert.equal((await create(w, body(w), { 'CF-Connecting-IP': OTHER_IP })).status, 200, 'another address has its own tries');
  t.mock.timers.setTime(NOW.getTime() + 40 * MINUTE);
  assert.equal((await create(w, body(w))).status, 200, 'the next hour starts again');
});

test('key mode: a host key under 24 characters, or none, is 503 not-set-up and counts nothing', async (t) => {
  const w = world(t);
  for (const key of ['short-host-key-00000000', '', undefined]) {
    w.env.DRAFTS_HOST_KEY = key;
    refused(await create(w, body(w)), 503, 'not-set-up', `host key ${JSON.stringify(key)}`);
  }
  assert.equal(logLines(w.log).length, 3, 'each is a console line');
  assert.equal(count(w, 'draft_limits') + count(w, 'drafts'), 0);
});

test('key mode: the host key minimum is DRAFT_LIMITS.hostKey.min, shared with the owner list and rescue', async (t) => {
  const w = world(t);
  const key = 'k'.repeat(DRAFT_LIMITS.hostKey.min);
  assert.equal(DRAFT_LIMITS.hostKey.min, 24, 'decision 28');
  w.env.DRAFTS_HOST_KEY = key.slice(1);
  refused(await create(w, body(w, { hostKey: key.slice(1) })), 503, 'not-set-up', 'one character short');
  w.env.DRAFTS_HOST_KEY = key;
  assert.equal((await create(w, body(w, { hostKey: key }))).status, 200, 'exactly the minimum');
});

test('an empty DRAFTS_CREATE reads as key mode, as the owner list says', async (t) => {
  const w = world(t, { env: { DRAFTS_CREATE: '' } });
  refused(await create(w, body(w, { hostKey: 'not-the-host-key-00000000000' })), 403, 'host-key');
  assert.equal((await create(w, body(w))).status, 200);
});

test('key mode on theludarium.com without TURNSTILE_SECRET_KEY is 503 not-set-up; with it, the human check runs', async (t) => {
  const w = world(t, { db: { marker: 'production' } });
  const verify = turnstile(t);
  refused(await create(w, body(w), {}, PRODUCTION), 503, 'not-set-up');
  assert.equal(logLines(w.log).length, 1);
  w.env.TURNSTILE_SECRET_KEY = TURNSTILE_SECRET;
  refused(await create(w, body(w), {}, PRODUCTION), 403, 'verify', 'no token');
  assert.equal(verify.checks.length, 0, 'no token, no call');
  const res = await create(w, body(w, { turnstileToken: 'turnstile-pass' }), {}, PRODUCTION);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(verify.checks, [{ url: SITEVERIFY, secret: TURNSTILE_SECRET, response: 'turnstile-pass', remoteip: IP }]);
});

test('key mode on a preview host skips the human check without the secret, and runs it with the secret', async (t) => {
  const w = world(t);
  const verify = turnstile(t, false);
  assert.equal((await create(w, body(w, { turnstileToken: 'ignored' }))).status, 200);
  assert.equal(verify.checks.length, 0);
  w.env.TURNSTILE_SECRET_KEY = TURNSTILE_SECRET;
  refused(await create(w, body(w, { turnstileToken: 'turnstile-fail' })), 403, 'verify');
  assert.equal(verify.checks.length, 1);
  assert.equal(count(w, 'drafts'), 1);
});

test('key mode: 10 creates an hour from one address; the 11th is 429', async (t) => {
  const w = world(t);
  for (let i = 1; i <= PER_HOUR.create.key; i += 1) assert.equal((await create(w, body(w))).status, 200, `create ${i}`);
  const eleventh = await create(w, body(w));
  refused(eleventh, 429, 'slow');
  assert.equal(eleventh.body.retryAfterMs, 40 * MINUTE);
  assert.equal(await counted(w, 'create'), PER_HOUR.create.key);
  assert.equal(await counted(w, 'key-fail'), 0, 'every right key was given back');
  assert.equal((await create(w, body(w), { 'CF-Connecting-IP': OTHER_IP })).status, 200, 'another address');
});

// ---------- open and closed modes ----------

test('open mode: no key, and Turnstile on every create (fetch mocked), after every check a person can fix', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);
  refused(await create(w, body(w, { hostKey: undefined, title: 'T'.repeat(81), turnstileToken: 'pass-1' })), 400, 'title');
  refused(await create(w, body(w, { hostKey: undefined, cubes: [{ libraryId: '99' }], turnstileToken: 'pass-2' })), 400, 'cube');
  refused(await create(w, body(w, { hostKey: undefined })), 403, 'verify', 'no token');
  assert.equal(verify.checks.length, 0, 'none of these spent a Turnstile token');

  const res = await create(w, body(w, { hostKey: undefined, turnstileToken: 'turnstile-pass' }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(verify.checks, [{ url: SITEVERIFY, secret: TURNSTILE_SECRET, response: 'turnstile-pass', remoteip: IP }]);
  assert.deepEqual(w.db.rows('SELECT created_how FROM drafts'), [{ created_how: 'open' }]);
  verify.answer = false;
  refused(await create(w, body(w, { hostKey: undefined, turnstileToken: 'turnstile-fail' })), 403, 'verify', 'a failed check');
  verify.answer = 'throw';
  refused(await create(w, body(w, { hostKey: '', turnstileToken: 'turnstile-pass' })), 403, 'verify', 'siteverify does not answer');
  assert.equal(count(w, 'drafts'), 1);
  assert.equal(await counted(w, 'create'), 1, 'only the create that landed counts');
  assert.equal(await counted(w, 'key-fail'), 0, 'no key, so the key count was never touched');
});

test('open mode fails closed without the Turnstile secret or the salt', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);
  w.env.TURNSTILE_SECRET_KEY = undefined;
  refused(await create(w, body(w, { turnstileToken: 'turnstile-pass' })), 503, 'not-set-up', 'no secret');
  w.env.TURNSTILE_SECRET_KEY = TURNSTILE_SECRET;
  w.env.WWP_HASH_SALT = '';
  refused(await create(w, body(w, { turnstileToken: 'turnstile-pass' })), 503, 'not-set-up', 'no salt');
  assert.equal(verify.checks.length, 0);
  assert.equal(logLines(w.log).length, 2);
  assert.equal(count(w, 'drafts') + count(w, 'draft_limits'), 0);
});

test('open mode: 3 creates an hour from one address; the 4th is 429 before the human check', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);
  for (let i = 1; i <= PER_HOUR.create.open; i += 1) assert.equal((await create(w, body(w, { hostKey: undefined, turnstileToken: `pass-${i}` }))).status, 200, `create ${i}`);
  const fourth = await create(w, body(w, { hostKey: undefined, turnstileToken: 'pass-4' }));
  refused(fourth, 429, 'slow');
  assert.equal(fourth.body.retryAfterMs, 40 * MINUTE);
  assert.equal(verify.checks.length, PER_HOUR.create.open, 'the 4th spent no Turnstile token');
  assert.equal((await create(w, body(w, { hostKey: undefined, turnstileToken: 'pass-5' }), { 'CF-Connecting-IP': OTHER_IP })).status, 200, 'another address');
  assert.equal(await counted(w, 'key-fail'), 0, 'a create with no key never touches the key count');
});

test('the create count is checked inside the batch: a create that lands first takes the last place in the hour', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  for (let i = 1; i < PER_HOUR.create.open; i += 1) assert.equal((await create(w, body(w, { hostKey: undefined, turnstileToken: `pass-${i}` }))).status, 200, `create ${i}`);
  // The rival lands between this create's read (which saw room) and its batch.
  const raced = withRival(w.db, /LEFT JOIN draft_actions/, async () => {
    assert.equal((await create(w, body(w, { hostKey: undefined, turnstileToken: 'rival-pass' }))).status, 200, 'the rival lands');
  });
  w.env.DRAFTS_DB = raced;
  const late = await create(w, body(w, { hostKey: undefined, turnstileToken: 'late-pass' }));
  assert.equal(raced.rival.ran, 1);
  refused(late, 429, 'slow');
  assert.equal(late.body.retryAfterMs, 40 * MINUTE);
  assert.equal(count(w, 'drafts'), PER_HOUR.create.open);
  assert.equal(await counted(w, 'create'), PER_HOUR.create.open, 'the refused batch took its count back');
});

test('open mode drafts allow 40 players, key mode drafts 120', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  assert.equal((await create(w, body(w, { hostKey: undefined, turnstileToken: 'pass-open' }))).status, 200);
  w.env.DRAFTS_CREATE = 'key';
  assert.equal((await create(w, body(w, { turnstileToken: 'pass-key' }))).status, 200);
  assert.deepEqual(w.db.rows('SELECT id, created_how FROM drafts ORDER BY id'), [
    { id: 1, created_how: 'open' },
    { id: 2, created_how: 'key' },
  ]);
  // The join guard's cap line, with the cap of each draft's stored creation mode.
  const room = async (draftId: number) => {
    const how = w.db.rows('SELECT created_how FROM drafts WHERE id = ?', draftId)[0]?.created_how === 'open' ? 'open' : 'key';
    return (await lineRead(w.db, draftId, lines.cap(DRAFT_LIMITS.players[how])).first<{ ok: number }>())?.ok === 1;
  };
  addPlayers(w, 1, 39);
  addPlayers(w, 2, 39);
  assert.equal(await room(1), true, 'the 40th player still fits an open draft');
  addPlayers(w, 1, 1);
  addPlayers(w, 2, 1);
  assert.equal(await room(1), false, 'the 41st does not');
  assert.equal(await room(2), true, 'a key draft has room up to 120');
  addPlayers(w, 2, 80);
  assert.equal(await room(2), false, 'and not past 120');
});

test('open mode: the join route takes a 40th player; the 41st join is 409 full, in the guard when another join takes the last place first, and at load', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  const made = await create(w, body(w, { hostKey: undefined, turnstileToken: 'pass-open' }));
  assert.equal(made.status, 200, JSON.stringify(made.body).slice(0, 300));
  const slug = made.body.draft.slug;
  const key = made.body.host?.door?.key;
  assert.ok(key, 'the host sees the door key');
  const draftId = Number(w.db.rows('SELECT id FROM drafts WHERE slug = ?', slug)[0]?.id);
  const cap = DRAFT_LIMITS.players.open;
  addPlayers(w, draftId, cap - 1);
  w.db.raw.prepare('UPDATE drafts SET player_count = (SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1) WHERE id = ?1').run(draftId);
  const join = (handle: string) => {
    const sent = { actionId: w.actionId(), action: 'join', key, handle, deviceToken: token(`${handle} phone`) };
    return read<WriteAnswer>(playerRoute({ request: jsonRequest('POST', `/api/drafts/${slug}`, sent), env: w.env, params: { slug } }));
  };

  // Ash's load reads 39 players; Bay's join lands before Ash's batch and takes the 40th place.
  const plain = w.db;
  const raced = withRival(plain, /^SELECT id FROM draft_players WHERE handle_key = \?2/, async () => {
    const bay = await join('Bay');
    assert.equal(bay.status, 200, `the 40th join lands: ${JSON.stringify(bay.body).slice(0, 200)}`);
  });
  w.env.DRAFTS_DB = raced;
  const ash = await join('Ash');
  w.env.DRAFTS_DB = plain;
  assert.equal(raced.rival.ran, 1);
  refused(ash, 409, 'full', 'in the guard');
  refused(await join('Cam'), 409, 'full', 'at load');
  assert.equal(count(w, 'draft_players'), cap);
  assert.equal(w.db.rows('SELECT player_count FROM drafts WHERE id = ?', draftId)[0]?.player_count, cap);
});

// ---------- open mode with the host key ----------

test('open mode: no key or an empty one makes an open draft and never touches the key count', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  for (const hostKey of [undefined, '']) {
    const res = await create(w, body(w, { hostKey, turnstileToken: `pass-${String(hostKey)}` }));
    assert.equal(res.status, 200, `host key ${JSON.stringify(hostKey)}: ${JSON.stringify(res.body).slice(0, 200)}`);
  }
  assert.deepEqual(w.db.rows('SELECT created_how FROM drafts ORDER BY id'), [{ created_how: 'open' }, { created_how: 'open' }]);
  assert.equal(await counted(w, 'key-fail'), 0);
  assert.equal(await counted(w, 'create'), 2);
  assert.equal(w.db.rows('SELECT * FROM draft_limits').length, 1, 'only the create row exists');
});

test('open mode: the right key makes a key draft, still passes the human check, and is given back', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);
  refused(await create(w, body(w)), 403, 'verify', 'the right key does not skip the human check');
  assert.equal(verify.checks.length, 0, 'no token, no call');
  const res = await create(w, body(w, { turnstileToken: 'turnstile-pass' }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(verify.checks, [{ url: SITEVERIFY, secret: TURNSTILE_SECRET, response: 'turnstile-pass', remoteip: IP }]);
  assert.deepEqual(w.db.rows('SELECT created_how FROM drafts'), [{ created_how: 'key' }]);
  assert.equal(await counted(w, 'key-fail'), 0, 'the right key is given back');
  assert.equal(await counted(w, 'create'), 1);
  assert.ok(!JSON.stringify(res.body).includes(HOST_KEY), 'no host key in the answer');
});

test('open mode: a wrong key is 403 host-key, counted, and never falls back to an open draft; the 21st try is 429', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);
  const before = tables(w);
  for (let i = 1; i <= PER_HOUR.keyFail; i += 1) {
    // A key of the wrong length, one of the right length, one that is only spaces, and the right key with a space.
    const hostKey = i === 1 ? ' ' : i === 2 ? `${HOST_KEY} ` : i === 3 ? HOST_KEY.slice(1) : `wrong-host-key-${String(i).padStart(15, '0')}`;
    refused(await create(w, body(w, { hostKey, turnstileToken: `pass-${i}` })), 403, 'host-key', `try ${i}`);
    assert.equal(await counted(w, 'key-fail'), i, `try ${i} stays counted`);
  }
  assert.deepEqual(tables(w), before, 'no draft and nothing else written');
  assert.equal(await counted(w, 'create'), 0, 'a wrong key never counts as a create');
  assert.equal(verify.checks.length, 0, 'a wrong key never spends a Turnstile token');
  const past = await create(w, body(w, { hostKey: 'still-the-wrong-host-key-000', turnstileToken: 'pass-21' }));
  refused(past, 429, 'slow');
  assert.equal(past.body.retryAfterMs, 40 * MINUTE, 'until the next hour');
  refused(await create(w, body(w, { turnstileToken: 'pass-22' })), 429, 'slow', 'even the right key waits out the hour');
  assert.equal(await counted(w, 'key-fail'), PER_HOUR.keyFail, 'tries past the limit are given back');
  assert.equal(count(w, 'drafts'), 0);
  // The lockout is on the key alone: the same address can still start a draft with no key.
  const keyless = await create(w, body(w, { hostKey: undefined, turnstileToken: 'pass-23' }));
  assert.equal(keyless.status, 200, JSON.stringify(keyless.body).slice(0, 200));
  assert.deepEqual(w.db.rows('SELECT created_how FROM drafts'), [{ created_how: 'open' }]);
  assert.equal((await create(w, body(w, { turnstileToken: 'pass-24' }), { 'CF-Connecting-IP': OTHER_IP })).status, 200, 'another address has its own tries');
});

test('open mode: a wrong key that is not text is refused as a bad body or a wrong key, never as no key', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  for (const hostKey of [0, null, false, [], {}]) {
    const res = await create(w, { ...body(w, { turnstileToken: 'pass' }), hostKey });
    assert.ok(res.status === 400 || res.status === 403, `host key ${JSON.stringify(hostKey)} answered ${res.status}`);
  }
  assert.equal(count(w, 'drafts'), 0);
});

test('open mode: the right key has the key limit of 10 creates an hour, on the same row as creates with no key', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);
  for (let i = 1; i <= PER_HOUR.create.open; i += 1) assert.equal((await create(w, body(w, { hostKey: undefined, turnstileToken: `open-${i}` }))).status, 200, `keyless ${i}`);
  refused(await create(w, body(w, { hostKey: undefined, turnstileToken: 'open-4' })), 429, 'slow', 'the 4th with no key');
  for (let i = PER_HOUR.create.open + 1; i <= PER_HOUR.create.key; i += 1) assert.equal((await create(w, body(w, { turnstileToken: `key-${i}` }))).status, 200, `create ${i}, with the key`);
  const eleventh = await create(w, body(w, { turnstileToken: 'key-11' }));
  refused(eleventh, 429, 'slow');
  assert.equal(eleventh.body.retryAfterMs, 40 * MINUTE);
  refused(await create(w, body(w, { hostKey: undefined, turnstileToken: 'open-5' })), 429, 'slow', 'no key still waits');
  assert.equal(verify.checks.length, PER_HOUR.create.key, 'a refused create spent no Turnstile token');
  assert.equal(await counted(w, 'create'), PER_HOUR.create.key);
  assert.equal(await counted(w, 'key-fail'), 0);
  assert.equal(count(w, 'drafts'), PER_HOUR.create.key);
});

test('open mode: after 3 creates with the key, one with no key from that address is 429', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  for (let i = 1; i <= PER_HOUR.create.open; i += 1) assert.equal((await create(w, body(w, { turnstileToken: `key-${i}` }))).status, 200, `with the key ${i}`);
  refused(await create(w, body(w, { hostKey: undefined, turnstileToken: 'open-1' })), 429, 'slow');
  assert.equal((await create(w, body(w, { turnstileToken: 'key-4' }))).status, 200, 'the key still has room');
});

test('open mode with no host key set, or a short one: no key starts an open draft, and any key sent is wrong and counted', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  const short = 'short-host-key-00000000';
  assert.equal(short.length, DRAFT_LIMITS.hostKey.min - 1);
  let tries = 0;
  for (const secret of [undefined, '', short]) {
    w.env.DRAFTS_HOST_KEY = secret;
    for (const hostKey of [short, HOST_KEY, ' ']) {
      refused(await create(w, body(w, { hostKey, turnstileToken: 'pass' })), 403, 'host-key', `secret ${JSON.stringify(secret)}, sent ${JSON.stringify(hostKey)}`);
      tries += 1;
    }
  }
  assert.equal(await counted(w, 'key-fail'), tries, 'every one stays counted');
  assert.equal(count(w, 'drafts'), 0, 'never a key draft, never a fallback');
  assert.equal(logLines(w.log).length, tries, 'each is a console line for the owner');
  for (const line of logLines(w.log)) assert.ok(!line.includes(short) && !line.includes(HOST_KEY), 'the line names no key');
  const res = await create(w, body(w, { hostKey: undefined, turnstileToken: 'pass-open' }));
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 200));
  assert.deepEqual(w.db.rows('SELECT created_how FROM drafts'), [{ created_how: 'open' }]);
});

test('open mode: a draft started with the key holds 120 players, one started with no key holds 40', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  const made: Record<'key' | 'open', { slug: string; key: string; id: number }> = { key: { slug: '', key: '', id: 0 }, open: { slug: '', key: '', id: 0 } };
  for (const how of ['open', 'key'] as const) {
    const res = await create(w, body(w, { hostKey: how === 'key' ? HOST_KEY : undefined, turnstileToken: `pass-${how}` }));
    assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 200));
    const slug = res.body.draft.slug;
    const row = w.db.rows('SELECT id, created_how FROM drafts WHERE slug = ?', slug)[0];
    assert.equal(row?.created_how, how);
    made[how] = { slug, key: String(res.body.host?.door?.key), id: Number(row?.id) };
  }
  const fill = (draftId: number, upTo: number) => {
    addPlayers(w, draftId, upTo - Number(w.db.rows('SELECT COUNT(*) AS n FROM draft_players WHERE draft_id = ?', draftId)[0]?.n));
    w.db.raw.prepare('UPDATE drafts SET player_count = (SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1) WHERE id = ?1').run(draftId);
  };
  const join = (how: 'key' | 'open', handle: string) => {
    const { slug, key } = made[how];
    const sent = { actionId: w.actionId(), action: 'join', key, handle, deviceToken: token(`${handle} phone`) };
    return read<WriteAnswer>(playerRoute({ request: jsonRequest('POST', `/api/drafts/${slug}`, sent), env: w.env, params: { slug } }));
  };
  fill(made.open.id, DRAFT_LIMITS.players.open);
  fill(made.key.id, DRAFT_LIMITS.players.open);
  refused(await join('open', 'Ash'), 409, 'full', 'player 41 of a draft with no key');
  assert.equal((await join('key', 'Bay')).status, 200, 'player 41 of a draft with the key');
  fill(made.key.id, DRAFT_LIMITS.players.key - 1);
  assert.equal((await join('key', 'Cam')).status, 200, 'player 120');
  refused(await join('key', 'Dove'), 409, 'full', 'player 121');
});

test('open mode: a create sent again must be the same kind of draft, so a 40 player draft is never taken for a 120 player one', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);
  const keyed = body(w, { turnstileToken: 'pass-keyed' });
  const keyless = body(w, { hostKey: undefined, turnstileToken: 'pass-keyless' });
  assert.equal(await bodyHash({ ...keyed }), await bodyHash({ ...keyed, hostKey: undefined }), 'the body hash leaves the key out, so the hash cannot tell them apart');
  assert.equal((await create(w, keyed)).status, 200);
  assert.equal((await create(w, keyless)).status, 200);
  const before = tables(w);
  const checks = verify.checks.length;

  const again = await create(w, keyed);
  assert.equal(again.body.repeated, true, 'with the same key: the same draft');
  refused(await create(w, { ...keyed, hostKey: undefined }), 400, 'bad', 'landed with the key, sent again with none');
  refused(await create(w, { ...keyed, hostKey: '' }), 400, 'bad', 'landed with the key, sent again with an empty one');
  assert.equal((await create(w, keyless)).body.repeated, true, 'with no key again: the same draft');
  refused(await create(w, { ...keyless, hostKey: HOST_KEY }), 400, 'bad', 'landed with no key, sent again with the right one');
  assert.equal(await counted(w, 'key-fail'), 0);
  refused(await create(w, { ...keyless, hostKey: 'not-the-host-key-00000000000' }), 403, 'host-key', 'landed with no key, sent again with a wrong one');
  refused(await create(w, { ...keyed, hostKey: 'not-the-host-key-00000000000' }), 403, 'host-key', 'landed with the key, sent again with a wrong one');
  assert.equal(await counted(w, 'key-fail'), 2, 'wrong keys stay counted');
  assert.deepEqual(tables(w), before, 'no second draft, nothing written');
  assert.equal(verify.checks.length, checks, 'none of these spent a Turnstile token');
  assert.equal(await counted(w, 'create'), 2);
});

test('key mode: a create sent again is found whatever kind of draft landed, as before open mode took keys', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  const sent = body(w, { hostKey: undefined, turnstileToken: 'pass' });
  assert.equal((await create(w, sent)).status, 200);
  Object.assign(w.env, { DRAFTS_CREATE: 'key' });
  refused(await create(w, sent), 403, 'host-key', 'key mode needs the key');
  assert.equal((await create(w, { ...sent, hostKey: HOST_KEY })).body.repeated, true);
});

test('open mode: the other marker, or none, refuses a key before anything is counted', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);
  for (const marker of [null, 'production'] as const) {
    const db = draftsDb({ marker });
    w.env.DRAFTS_DB = db;
    for (const hostKey of [HOST_KEY, 'not-the-host-key-00000000000', undefined]) {
      refused(await create(w, body(w, { hostKey, turnstileToken: 'pass' })), 503, marker === null ? 'not-set-up' : 'preview', `marker ${String(marker)}, key ${String(hostKey)}`);
    }
    assert.equal(db.rows('SELECT * FROM draft_limits').length, 0, 'nothing counted');
    assert.equal(db.rows('SELECT * FROM drafts').length, 0);
  }
  assert.equal(verify.checks.length, 0);
});

test('open mode: a wrong host key never reaches the error log or the console', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  const wrong = 'a-wrong-host-key-to-look-for-0001';
  // The Library read throws after the key was refused or passed, so an error is logged with this request's secrets masked.
  refused(await create(w, body(w, { hostKey: wrong, turnstileToken: 'pass' })), 403, 'host-key');
  w.env.DB = { prepare: () => { throw new Error(`the site database broke near ${HOST_KEY}`); } } as unknown as DraftsEnv['DB'];
  refused(await create(w, body(w, { turnstileToken: 'pass' })), 503, 'unavailable');
  const kept = JSON.stringify(w.db.rows('SELECT * FROM draft_errors')) + logLines(w.log).join('\n');
  assert.ok(w.db.rows('SELECT * FROM draft_errors').length >= 1, 'the error was logged');
  assert.ok(!kept.includes(wrong) && !kept.includes(HOST_KEY), 'no key, wrong or right, in what was kept');
});

// ---------- GET /api/drafts: the mode, for the start page ----------

/** GET /api/drafts through the route. */
async function rule(env: DraftsEnv, headers: Record<string, string | null> = {}, url = PATH): Promise<Answer<Record<string, unknown>>> {
  return read<Record<string, unknown>>(onRequestGet({ request: jsonRequest('GET', url, undefined, headers), env, params: {} }));
}

test('GET /api/drafts answers only the mode and the cap of a draft with no key, in every mode and every setup', async (t) => {
  const w = world(t);
  const verify = turnstile(t);
  const before = w.db.dump();
  w.db.meter.reset();
  const cases: [string | undefined, string, number][] = [
    [undefined, 'key', 0],
    ['', 'key', 0],
    ['key', 'key', 0],
    ['open', 'open', DRAFT_LIMITS.players.open],
    ['closed', 'closed', 0],
    // Not a mode: no create would pass, and the setting itself is never sent back.
    ['Open', 'closed', 0],
    ['sometimes', 'closed', 0],
    ['<script>', 'closed', 0],
  ];
  // Every setup: nothing set, everything set, and each mode missing what it needs. The answer never follows it.
  const setups: DraftsEnv[] = [
    { DRAFTS_HOST_KEY: undefined },
    { DRAFTS_HOST_KEY: 'short' },
    { DRAFTS_HOST_KEY: HOST_KEY, TURNSTILE_SECRET_KEY: TURNSTILE_SECRET, WWP_HASH_SALT: 'test-salt-to-look-for' },
    { DRAFTS_HOST_KEY: HOST_KEY, DRAFTS_DB: undefined, DB: undefined },
  ];
  for (const [setting, mode, players] of cases) {
    const answers = new Set<string>();
    for (const setup of setups) {
      const env = { ...w.env, ...setup, DRAFTS_CREATE: setting };
      for (const url of [PATH, PRODUCTION]) {
        const res = await rule(env, {}, url);
        assert.equal(res.status, 200, `DRAFTS_CREATE ${JSON.stringify(setting)}`);
        assert.deepEqual(res.body, { mode, players }, `DRAFTS_CREATE ${JSON.stringify(setting)}`);
        assert.deepEqual(Object.keys(res.body).sort(), ['mode', 'players']);
        assert.equal(res.headers.get('X-Drafts'), '1');
        assert.equal(res.headers.get('Cache-Control'), 'no-store');
        assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
        assert.equal(res.headers.get('Access-Control-Allow-Origin'), null, 'no other site may read it');
        assert.equal(res.headers.get('Set-Cookie'), null);
        const text = JSON.stringify(res.body) + JSON.stringify([...res.headers]);
        for (const secret of [HOST_KEY, TURNSTILE_SECRET, 'test-salt-to-look-for', 'short']) assert.ok(!text.includes(secret), 'no secret in the answer');
        answers.add(JSON.stringify(res.body));
      }
    }
    assert.equal(answers.size, 1, 'the same answer whatever else is set, so it says nothing about the host key or the human check');
  }
  assert.equal(DRAFT_LIMITS.players.open, 40);
  assert.equal(w.db.meter.queries, 0, 'no database query');
  assert.deepEqual(w.db.dump(), before, 'nothing written');
  assert.equal(verify.checks.length, 0);
  assert.equal(logLines(w.log).length, 0, 'nothing logged');
});

test('GET /api/drafts reads no cookie, no host link and no other site, and answers each the same', async (t) => {
  const w = world(t, { env: OPEN });
  const plain = await rule(w.env);
  for (const headers of [cookieHeader(token('a phone')), { 'X-Drafts-Host': token('a host link') }, { Origin: 'https://example.com', 'Sec-Fetch-Site': 'cross-site' }]) {
    const res = await rule(w.env, headers);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, plain.body);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  }
  assert.deepEqual(plain.body, { mode: 'open', players: 40 });
});

test('GET /api/drafts and POST agree: what the read calls open takes no key, key needs one, closed takes none', async (t) => {
  const w = world(t, { env: OPEN });
  turnstile(t);
  const keyless = () => create(w, body(w, { hostKey: undefined, turnstileToken: 'pass' }));
  assert.equal((await rule(w.env)).body.mode, 'open');
  assert.equal((await keyless()).status, 200);
  w.env.DRAFTS_CREATE = 'key';
  assert.equal((await rule(w.env)).body.mode, 'key');
  refused(await keyless(), 403, 'host-key');
  for (const setting of ['closed', 'sometimes']) {
    w.env.DRAFTS_CREATE = setting;
    assert.equal((await rule(w.env)).body.mode, 'closed');
    assert.notEqual((await keyless()).status, 200, `${setting}: no draft`);
    assert.notEqual((await create(w, body(w, { turnstileToken: 'pass' }))).status, 200, `${setting}: no draft with the key either`);
  }
  assert.equal(count(w, 'drafts'), 1);
});

test('closed mode is 403 creation-closed and touches nothing; an unknown mode is 503 not-set-up', async (t) => {
  const w = world(t, { env: { DRAFTS_CREATE: 'closed' } });
  const verify = turnstile(t);
  const before = w.db.dump();
  refused(await create(w, body(w)), 403, 'creation-closed');
  refused(await create(w, body(w, { hostKey: 'not-the-host-key-00000000000' })), 403, 'creation-closed', 'a wrong key is not even counted');
  assert.deepEqual(w.db.dump(), before);
  assert.equal(verify.checks.length, 0);
  w.env.DRAFTS_CREATE = 'sometimes';
  refused(await create(w, body(w)), 503, 'not-set-up');
  assert.deepEqual(w.db.dump(), before);
});

// ---------- the Cubes and the content codes ----------

test('Library ids are checked against the site database: pending, turned down and unknown Cubes are refused', async (t) => {
  const w = world(t);
  const before = tables(w);
  const refusedIds = [
    [LIBRARY.mire.id, 'pending'],
    [LIBRARY.hollow.id, 'turned down'],
    ['99', 'unknown'],
  ] as const;
  for (const [libraryId, note] of refusedIds) {
    refused(await create(w, body(w, { cubes: [{ libraryId: LIBRARY.bramble.id }, { libraryId }] })), 400, 'cube', note);
  }
  assert.deepEqual(tables(w), before, 'nothing written');
  const res = await create(w, body(w, { cubes: [{ libraryId: LIBRARY.willow.id }, { libraryId: LIBRARY.bramble.id }] }));
  assert.equal(res.status, 200);
  assert.deepEqual(w.db.rows('SELECT id, cube_id, cube_name, cube_owner FROM draft_cubes ORDER BY id'), [
    { id: 1, cube_id: 6, cube_name: 'Willow', cube_owner: 'Ivy' },
    { id: 2, cube_id: 2, cube_name: 'Bramble', cube_owner: 'Bay' },
  ]);
});

test('Cubes not in the Library: names cleaned and kept without a Library id, never two of one name', async (t) => {
  const w = world(t);
  const res = await create(w, body(w, { cubes: [{ name: '  Driftwood \n Pile ' }, { name: 'Harbor   Cube' }] }));
  assert.equal(res.status, 200);
  assert.deepEqual(w.db.rows('SELECT cube_id, cube_name, cube_owner FROM draft_cubes ORDER BY id'), [
    { cube_id: null, cube_name: 'Driftwood Pile', cube_owner: '' },
    { cube_id: null, cube_name: 'Harbor Cube', cube_owner: '' },
  ]);
  const cases: [CreateBody['cubes'], string][] = [
    [[{ name: '   ' }], 'empty once cleaned'],
    [[{ name: 'x'.repeat(DRAFT_LIMITS.cubeName + 1) }], '61 characters'],
    [[{ name: 'Driftwood Pile' }, { name: 'driftwood-pile' }], 'two names that fold together'],
    [[{ libraryId: LIBRARY.arcana.id }, { name: 'ARCANA' }], 'a name that folds to a Library Cube in the draft'],
    [[{ libraryId: LIBRARY.arcana.id }, { libraryId: LIBRARY.arcana.id }], 'the same Library Cube twice'],
  ];
  for (const [cubes, note] of cases) refused(await create(w, body(w, { cubes })), 400, 'cube-name', note);
  assert.equal((await create(w, body(w, { cubes: [{ name: 'y'.repeat(DRAFT_LIMITS.cubeName) }] }))).status, 200, '60 characters fit');
  assert.equal(count(w, 'drafts'), 2);
});

test('a Cube name sent with lone halves of character pairs is stored as UTF-8 without them, and reads back as cleaned', async (t) => {
  const w = world(t);
  // JSON carries each lone half as an escape such as \ud800; json_extract would have stored it as bytes that are not UTF-8.
  const high = String.fromCharCode(0xd800);
  const res = await create(w, body(w, { cubes: [{ name: `Low${high.repeat(57)}` }, { name: `${String.fromCharCode(0xdc00)}Tide \u{1F3B2}` }] }));
  assert.equal(res.status, 200);
  assert.deepEqual(w.db.rows('SELECT cube_name, hex(cube_name) AS hex FROM draft_cubes ORDER BY id'), [
    { cube_name: 'Low', hex: Buffer.from('Low').toString('hex').toUpperCase() },
    { cube_name: 'Tide \u{1F3B2}', hex: Buffer.from('Tide \u{1F3B2}').toString('hex').toUpperCase() },
  ]);
  assert.deepEqual(res.body.cubes.map((cube) => cube.name), ['Low', 'Tide \u{1F3B2}']);
});

test('1 to 12 Cubes; 13 or none is 400 `cubes`', async (t) => {
  const w = world(t);
  const library = Object.values(LIBRARY)
    .filter((cube) => cube.status === 'approved')
    .map((cube) => ({ libraryId: cube.id }));
  const named = ['Ember', 'Harbor', 'Juniper', 'Kestrel', 'Meadow', 'Quarry', 'Saltmarsh'].map((name) => ({ name: `${name} Cube` }));
  const twelve = [...library, ...named.slice(0, 6)];
  assert.equal(twelve.length, DRAFT_LIMITS.cubes);
  const res = await create(w, body(w, { cubes: twelve }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.cubes.length, 12);
  refused(await create(w, body(w, { cubes: [...twelve, named[6]] })), 400, 'cubes', '13 Cubes');
  refused(await create(w, body(w, { cubes: [] })), 400, 'cubes', 'no Cubes');
});

test('a create with no Library id works without the site DB; with one it is 503 not-set-up', async (t) => {
  const w = world(t, { env: { DB: undefined } });
  assert.equal((await create(w, body(w, { cubes: [{ name: 'Driftwood Pile' }] }))).status, 200);
  refused(await create(w, body(w)), 503, 'not-set-up');
  assert.equal(logLines(w.log).length, 1, 'a console line');
  assert.equal(count(w, 'drafts'), 1);
});

test('title, round length, close and practice: cleaned, defaulted or refused before anything is counted', async (t) => {
  const w = world(t);
  const res = await create(w, body(w, { title: '  Friday \n Night   Cube ', roundMinutes: 10, closesAt: later(72 * HOUR), practice: true }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { title, roundMinutes, closesAt, practice } = res.body.draft;
  assert.deepEqual({ title, roundMinutes, closesAt, practice }, { title: 'Friday Night Cube', roundMinutes: 10, closesAt: later(72 * HOUR), practice: true });
  assert.deepEqual(w.db.rows('SELECT is_practice, round_minutes, closes_at FROM drafts'), [{ is_practice: 1, round_minutes: 10, closes_at: later(72 * HOUR) }]);
  const cases: [Partial<CreateBody>, string][] = [
    [{ title: 'T'.repeat(DRAFT_LIMITS.title + 1) }, 'title'],
    [{ roundMinutes: DRAFT_LIMITS.roundMinutes.min - 1 }, 'minutes'],
    [{ roundMinutes: DRAFT_LIMITS.roundMinutes.max + 1 }, 'minutes'],
    [{ closesAt: later(24 * HOUR) }, 'closes'],
    [{ closesAt: later(72 * HOUR + 1_000) }, 'closes'],
    [{ closesAt: later(-HOUR) }, 'closes'],
    [{ host: { handle: 'A', deviceToken: token('ada-phone') } }, 'name'],
  ];
  for (const [over, code] of cases) refused(await create(w, body(w, over)), 400, code, JSON.stringify(over));
  assert.equal(await counted(w, 'key-fail'), 0);
  assert.equal(count(w, 'drafts'), 1);
  const edges = await create(w, body(w, { title: ' ', roundMinutes: DRAFT_LIMITS.roundMinutes.max, closesAt: later(24 * HOUR + MINUTE) }));
  assert.equal(edges.status, 200, JSON.stringify(edges.body));
  assert.equal(edges.body.draft.title, 'Cube draft', 'an empty title takes the default');
});

// ---------- the retry check ----------

test('the retry check: the same token, action id and body under 15 minutes old answer the same draft, made once', async (t) => {
  const w = world(t);
  const sent = body(w);
  const first = await create(w, sent);
  assert.equal(first.status, 200);
  const before = tables(w);
  t.mock.timers.setTime(NOW.getTime() + 14 * MINUTE);
  for (const pass of [1, 2]) {
    const again = await create(w, sent);
    assert.equal(again.status, 200, `retry ${pass}`);
    assert.equal(again.body.repeated, true, `retry ${pass}`);
    assert.equal(again.body.draft.slug, first.body.draft.slug, `retry ${pass}`);
    assert.equal(again.body.version, 1, `retry ${pass}`);
    assert.ok(again.body.host, `retry ${pass} still sees the host part`);
  }
  assert.deepEqual(tables(w), before, 'nothing written again');
});

test('the retry check: after 15 minutes, with another body, after revoke, or under a new action id, the token is 400 bad', async (t) => {
  const w = world(t);
  const kept = body(w);
  const revoked = body(w);
  assert.equal((await create(w, kept)).status, 200);
  assert.equal((await create(w, revoked)).status, 200);
  w.db.raw.prepare('UPDATE draft_hosts SET revoked_at = ? WHERE token_hash = ?').run(NOW.toISOString(), await sha256Hex(`drafts-host:${revoked.hostToken}`));
  refused(await create(w, revoked), 400, 'bad', 'after revoke');
  refused(await create(w, { ...kept, title: 'Another title' }), 400, 'bad', 'another body');
  refused(await create(w, { ...kept, actionId: w.actionId() }), 400, 'bad', 'a new action id');
  assert.equal((await create(w, kept)).body.repeated, true, 'the same body still repeats');
  t.mock.timers.setTime(NOW.getTime() + 15 * MINUTE);
  refused(await create(w, kept), 400, 'bad', '15 minutes on');
  assert.equal(count(w, 'drafts'), 2);
});

test('open mode: a create sent again is answered before the human check', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);
  const sent = body(w, { hostKey: undefined, turnstileToken: 'turnstile-pass' });
  assert.equal((await create(w, sent)).status, 200);
  const again = await create(w, sent);
  assert.equal(again.status, 200);
  assert.equal(again.body.repeated, true);
  assert.equal(verify.checks.length, 1, 'the used Turnstile token is not sent again');
});

test('two copies of one create at once: one makes the draft, the other is answered as repeated', async (t) => {
  const w = world(t);
  const sent = body(w, { host: { handle: 'Ada', deviceToken: token('ada-phone') } });
  const box: { twin: Answer<WriteAnswer> | null } = { twin: null };
  const raced = withRival(w.db, /LEFT JOIN draft_actions/, async () => {
    box.twin = await create(w, sent);
  });
  w.env.DRAFTS_DB = raced;
  const res = await create(w, sent);
  const twin = box.twin;
  assert.ok(twin, 'the twin ran');
  assert.equal(twin.status, 200);
  assert.equal(twin.body.repeated, undefined);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.repeated, true);
  assert.equal(res.body.draft.slug, twin.body.draft.slug);
  assert.equal(res.headers.get('Set-Cookie'), cookieOf(token('ada-phone')));
  assert.equal(count(w, 'drafts'), 1);
});

// ---------- the host who plays ----------

test('the host who plays: cookie with every attribute, a player, a hold and a flight 1 entry with no ballot', async (t) => {
  const w = world(t);
  const phone = token('ada-phone');
  const sent = body(w, { host: { handle: '  Ada  ', deviceToken: phone } });
  const res = await create(w, sent, { 'User-Agent': IPHONE });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.headers.get('Set-Cookie'), cookieOf(phone));
  const slug = res.body.draft.slug;
  const at = NOW.toISOString();
  assert.deepEqual(res.body.players, [{ id: '1', handle: 'Ada' }]);
  assert.deepEqual(res.body.flights, [{ id: '1', number: 1, status: 'open', entered: 1, ballots: 0 }]);
  assert.deepEqual(res.body.me, {
    playerId: '1',
    holdId: '1',
    holds: 1,
    contested: false,
    entries: [{ flightId: '1', hasBallot: false, ballot: null, enteredBy: null }],
    seats: [],
  });
  assert.deepEqual(w.db.rows('SELECT * FROM draft_players'), [
    { id: 1, draft_id: 1, handle: 'Ada', handle_key: 'ada', added_by: 'self', priority: 0, locked: 0, changed_version: 1, created_at: at, updated_at: at },
  ]);
  assert.deepEqual(w.db.rows('SELECT * FROM draft_holds'), [
    {
      id: 1,
      draft_id: 1,
      player_id: 1,
      device_hash: await sha256Hex(`drafts-device:${slug}:${phone}`),
      how: 'create',
      contested: 0,
      platform: 'iPhone',
      created_at: at,
      seen_at: at,
      released_at: null,
      released_by: null,
    },
  ]);
  assert.deepEqual(w.db.rows('SELECT * FROM draft_entries'), [
    { draft_id: 1, flight_id: 1, player_id: 1, ranking: null, avoid: null, entered_by: null, changed_version: 1, created_at: at, updated_at: at },
  ]);
  assert.deepEqual(w.db.rows('SELECT player_count FROM drafts'), [{ player_count: 1 }]);
  assert.deepEqual(w.db.rows('SELECT player_id, hold_id, host_id FROM draft_actions'), [{ player_id: 1, hold_id: 1, host_id: 1 }]);
  assert.ok(!JSON.stringify(res.body).includes(phone), 'the device token only travels in the cookie');
});

test('the host who plays: a valid cookie wins over the body token; neither is 400 bad; a bad body token is 400 bad', async (t) => {
  const w = world(t);
  const browser = token('ada-browser');
  const res = await create(w, body(w, { host: { handle: 'Ada', deviceToken: token('ada-other') } }), cookieHeader(browser));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Set-Cookie'), cookieOf(browser));
  assert.deepEqual(w.db.rows('SELECT device_hash FROM draft_holds'), [{ device_hash: await sha256Hex(`drafts-device:${res.body.draft.slug}:${browser}`) }]);
  const alone = await create(w, body(w, { host: { handle: 'Bay' } }), cookieHeader(browser));
  assert.equal(alone.status, 200, 'a cookie alone is enough');
  assert.equal(alone.headers.get('Set-Cookie'), cookieOf(browser));
  refused(await create(w, body(w, { host: { handle: 'Cam' } })), 400, 'bad', 'no cookie and no token');
  refused(await create(w, body(w, { host: { handle: 'Cam', deviceToken: 'short-token' } }), cookieHeader(browser)), 400, 'bad', 'a body token that is not one');
  assert.equal(count(w, 'drafts'), 2);
});

test('a create sent again after its answer was lost sets the cookie again, only for the browser that made the hold', async (t) => {
  const w = world(t);
  const phone = token('sam-phone');
  const sent = body(w, { host: { handle: 'Sam', deviceToken: phone } });
  const first = await create(w, sent);
  assert.equal(first.status, 200);
  // The answer never reached the browser, so it sends the same create again, still with no cookie.
  const again = await create(w, sent);
  assert.equal(again.status, 200);
  assert.equal(again.body.repeated, true);
  assert.equal(again.headers.get('Set-Cookie'), cookieOf(phone));
  assert.equal(again.body.me?.playerId, '1');
  // The same body from a browser whose cookie holds another token: that browser holds nothing here.
  const other = await create(w, sent, cookieHeader(token('bay-phone')));
  assert.equal(other.status, 200);
  assert.equal(other.body.repeated, true);
  assert.equal(other.headers.get('Set-Cookie'), null);
  assert.equal(other.body.me, null);
  assert.equal(count(w, 'draft_holds'), 1);
});

// ---------- code clashes ----------

test('a slug, door code or door key clash is tried again with fresh values (scripted random bytes)', async (t) => {
  const w = world(t);
  const kinds = [
    { name: 'slug', seed: 101, clash: (d: { slug: string }) => ({ slug: d.slug, status: 'closed' as const }) },
    { name: 'door code', seed: 202, clash: (d: { code: string }) => ({ slug: 'PLANTED-01', doorCode: d.code }) },
    { name: 'door key', seed: 303, clash: (d: { key: string }) => ({ slug: 'PLANTED-02', doorKey: d.key }) },
  ];
  for (const { name, seed, clash } of kinds) {
    const [first, second] = draws(seed, 2);
    plant(w, clash(first));
    w.random = seededBytes(seed);
    const res = await create(w, body(w));
    assert.equal(res.status, 200, `${name} clash, seed ${seed}: ${JSON.stringify(res.body)}`);
    const drawn = { slug: res.body.draft.slug, code: res.body.host?.door.code, key: res.body.host?.door.key };
    assert.deepEqual(drawn, { slug: second.slug, code: second.code, key: second.key }, `${name} clash, seed ${seed}: the second draw`);
    const [flight] = w.db.rows('SELECT seed FROM draft_flights WHERE draft_id = (SELECT id FROM drafts WHERE slug = ?)', second.slug);
    assert.equal(flight?.seed, second.seed, `${name} clash, seed ${seed}: the flight seed is drawn again too`);
  }
  assert.equal(count(w, 'drafts'), 6);
});

test('six clashes in a row are 503 unavailable, logged once, with nothing written', async (t) => {
  const w = world(t);
  // The same bytes every time, so every try draws the codes of the draft made first.
  w.random = (bytes) => bytes.fill(7);
  const first = await create(w, body(w));
  assert.equal(first.status, 200);
  assert.equal(first.body.draft.slug, '9'.repeat(SLUG_LENGTH));
  const before = tables(w);
  w.db.meter.reset();
  const res = await create(w, body(w));
  refused(res, 503, 'unavailable');
  assert.equal(w.db.meter.sql.filter((sql) => sql.startsWith('INSERT INTO drafts (')).length, 6, 'the first try and 5 more');
  assert.deepEqual(tables(w), before);
  assert.deepEqual(
    w.db.rows('SELECT route, code FROM draft_errors'),
    [{ route: 'POST /api/drafts', code: 'thrown' }],
  );
  assert.equal(logLines(w.log).length, 1, 'one console line');
});

// ---------- clean-up ----------

test('clean-up runs after a create, and a clean-up that throws does not fail it', async (t) => {
  const w = world(t);
  plant(w, { slug: 'PLANTED-03', closesAt: later(-MINUTE) });
  assert.equal((await create(w, body(w))).status, 200);
  assert.deepEqual(w.db.rows("SELECT status FROM drafts WHERE slug = 'PLANTED-03'"), [{ status: 'closed' }], 'the draft past its close was closed');

  const raced = withRival(w.db, /ORDER BY closes_at LIMIT/, () => {
    throw new Error('clean-up broke');
  });
  w.env.DRAFTS_DB = raced;
  const res = await create(w, body(w));
  assert.equal(raced.rival.ran, 1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.version, 1);
  assert.equal(count(w, 'drafts'), 3);
  assert.deepEqual(w.db.rows('SELECT route, code, detail FROM draft_errors'), [{ route: 'POST /api/drafts', code: 'thrown', detail: 'clean-up broke' }]);
});

// ---------- the route ----------

test('the route: cross-site writes, bodies that are not JSON objects, and tokens that are not tokens', async (t) => {
  const w = world(t);
  const cross = await create(w, body(w), { 'Sec-Fetch-Site': 'cross-site' });
  refused(cross, 403, 'cross-site');
  assert.equal(cross.headers.get('X-Drafts'), '1');
  assert.equal(cross.headers.get('Cache-Control'), 'no-store');
  refused(await create(w, body(w), { 'Content-Type': 'text/plain' }), 400, 'bad', 'text/plain');
  refused(await create(w, [body(w)]), 400, 'bad', 'an array');
  refused(await create(w, { ...body(w), hostToken: 'too-short' }), 400, 'bad', 'a host token that is not one');
  refused(await create(w, { ...body(w), actionId: 'system-close-1-000' }), 400, 'bad', 'a system action id');
  assert.equal(count(w, 'draft_limits') + count(w, 'drafts'), 0, 'nothing counted');
});

test('the route: no DRAFTS_DB, no tables, no marker, or the other marker is 503, in both modes', async (t) => {
  const w = world(t);
  const verify = turnstile(t);
  const settings = [{}, OPEN];
  for (const setting of settings) {
    Object.assign(w.env, { DRAFTS_CREATE: undefined, TURNSTILE_SECRET_KEY: undefined, WWP_HASH_SALT: undefined }, setting);
    const mode = w.env.DRAFTS_CREATE ?? 'key';
    const sent = () => body(w, { turnstileToken: 'turnstile-pass' });
    w.env.DRAFTS_DB = undefined;
    refused(await create(w, sent()), 503, 'not-set-up', `${mode}: no binding`);
    w.env.DRAFTS_DB = draftsDb({ empty: true });
    refused(await create(w, sent()), 503, 'not-set-up', `${mode}: no tables`);
    w.env.DRAFTS_DB = draftsDb({ marker: null });
    refused(await create(w, sent()), 503, 'not-set-up', `${mode}: no marker`);
    const production = draftsDb({ marker: 'production' });
    w.env.DRAFTS_DB = production;
    refused(await create(w, sent()), 503, 'preview', `${mode}: a preview address on the production database`);
    assert.equal(production.rows('SELECT * FROM draft_limits').length, 0, `${mode}: nothing counted there`);
  }
  assert.equal(verify.checks.length, 0, 'no human check before the database says yes');
});

// ---------- budget ----------

test('a create stays under 10 queries, and no statement binds more than 100 values', async (t) => {
  const w = world(t);
  const twelve = [
    ...Object.values(LIBRARY)
      .filter((cube) => cube.status === 'approved')
      .map((cube) => ({ libraryId: cube.id })),
    ...['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((name) => ({ name: `Cube ${name}` })),
  ];
  w.db.meter.reset();
  const res = await create(w, body(w, { cubes: twelve, host: { handle: 'Ada', deviceToken: token('ada-phone') } }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(w.db.meter.queries < 10, `${w.db.meter.queries} queries`);
  assert.ok(w.db.meter.maxValues <= 100, `${w.db.meter.maxValues} values in one statement`);
});

// ---------- open mode, one night from the read to the last seat ----------

test('open mode end to end: the read, a draft with no key, 40 joins and the 41st refused, the key for 120, a wrong key, and the 4th draft in the hour', async (t) => {
  const w = world(t, { env: OPEN });
  const verify = turnstile(t);

  // 1. The start page's read: open, and 40 players without a key. Nothing else, and nothing written.
  const rule = await read<{ mode: string; players: number }>(onRequestGet({ request: jsonRequest('GET', PATH), env: w.env, params: {} }));
  assert.equal(rule.status, 200);
  assert.deepEqual(rule.body, { mode: 'open', players: DRAFT_LIMITS.players.open });
  assert.equal(DRAFT_LIMITS.players.open, 40);
  assert.equal(DRAFT_LIMITS.players.key, 120);
  assert.equal(count(w, 'drafts'), 0);

  // 2. A stranger starts a draft with no key. The human check runs; the key count is never touched.
  const made = await create(w, body(w, { hostKey: undefined, turnstileToken: 'pass-1' }));
  assert.equal(made.status, 200, JSON.stringify(made.body).slice(0, 300));
  assert.equal(verify.checks.length, 1);
  const slug = made.body.draft.slug;
  const doorKey = made.body.host?.door?.key;
  assert.ok(doorKey, 'the host gets the door');
  assert.deepEqual(w.db.rows('SELECT created_how FROM drafts WHERE slug = ?', slug), [{ created_how: 'open' }]);
  assert.equal(await counted(w, 'key-fail'), 0);

  // 3. Players join through the join route, each from a phone of their own: 40 get in, the 41st is told it is full.
  const join = (target: { slug: string; key: string }, handle: string, n: number) => {
    const sent = { actionId: w.actionId(), action: 'join', key: target.key, handle, deviceToken: token(`${handle} phone`) };
    const from = { 'CF-Connecting-IP': `203.0.113.${n}` };
    return read<WriteAnswer>(playerRoute({ request: jsonRequest('POST', `/api/drafts/${target.slug}`, sent, from), env: w.env, params: { slug: target.slug } }));
  };
  const open = { slug, key: String(doorKey) };
  for (let n = 1; n <= DRAFT_LIMITS.players.open; n += 1) {
    const joined = await join(open, `Guest ${n}`, n);
    assert.equal(joined.status, 200, `join ${n}: ${JSON.stringify(joined.body).slice(0, 200)}`);
  }
  refused(await join(open, 'Guest 41', 41), 409, 'full', 'the 41st player of a draft with no key');
  assert.equal(Number(w.db.rows('SELECT player_count FROM drafts WHERE slug = ?', slug)[0]?.player_count), 40);

  // 4. A host with the key, on the same open site: a key draft, which takes its 41st player and holds 120.
  const big = await create(w, body(w, { turnstileToken: 'pass-2' }));
  assert.equal(big.status, 200, JSON.stringify(big.body).slice(0, 300));
  const bigRow = w.db.rows('SELECT id, created_how FROM drafts WHERE slug = ?', big.body.draft.slug)[0];
  assert.equal(bigRow?.created_how, 'key');
  assert.equal(await counted(w, 'key-fail'), 0, 'the right key is given back');
  const bigDoor = { slug: big.body.draft.slug, key: String(big.body.host?.door?.key) };
  const bigId = Number(bigRow?.id);
  const fill = (upTo: number) => {
    addPlayers(w, bigId, upTo - Number(w.db.rows('SELECT COUNT(*) AS n FROM draft_players WHERE draft_id = ?', bigId)[0]?.n));
    w.db.raw.prepare('UPDATE drafts SET player_count = (SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1) WHERE id = ?1').run(bigId);
  };
  fill(DRAFT_LIMITS.players.open);
  assert.equal((await join(bigDoor, 'Big 41', 51)).status, 200, 'player 41 of a draft with the key');
  fill(DRAFT_LIMITS.players.key - 1);
  assert.equal((await join(bigDoor, 'Big 120', 52)).status, 200, 'player 120');
  refused(await join(bigDoor, 'Big 121', 53), 409, 'full', 'player 121');

  // 5. A wrong key: refused, counted, no draft made, no open draft in its place, and no Turnstile token spent.
  const drafts = count(w, 'drafts');
  const checks = verify.checks.length;
  refused(await create(w, body(w, { hostKey: 'not-the-host-key-0000000000000', turnstileToken: 'pass-3' })), 403, 'host-key');
  assert.equal(await counted(w, 'key-fail'), 1, 'the wrong key stays counted');
  assert.equal(count(w, 'drafts'), drafts);
  assert.equal(verify.checks.length, checks);

  // 6. The hour's limit for drafts with no key is 3 from one address. Two are spent (one open, one key), so one
  // more lands and the next is refused, before the human check.
  assert.equal(PER_HOUR.create.open, 3);
  assert.equal(await counted(w, 'create'), 2);
  assert.equal((await create(w, body(w, { hostKey: undefined, turnstileToken: 'pass-4' }))).status, 200, 'the 3rd create of the hour');
  const spent = verify.checks.length;
  const fourth = await create(w, body(w, { hostKey: '', turnstileToken: 'pass-5' }));
  refused(fourth, 429, 'slow', 'the 4th create with no key');
  assert.ok(Number(fourth.body.retryAfterMs) > 0);
  assert.equal(verify.checks.length, spent, 'refused before the human check');
  assert.equal(count(w, 'drafts'), 3);
  // Another address is not held back by it, and the read still says the same two things.
  assert.equal((await create(w, body(w, { hostKey: undefined, turnstileToken: 'pass-6' }), { 'CF-Connecting-IP': OTHER_IP })).status, 200);
  const after = await read<{ mode: string; players: number }>(onRequestGet({ request: jsonRequest('GET', PATH), env: w.env, params: {} }));
  assert.deepEqual(after.body, { mode: 'open', players: 40 });
});
