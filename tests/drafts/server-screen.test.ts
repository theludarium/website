// What the big screen page (docs/drafts/PAGES.md section 10.1) leans on, through the routes as they stand: the door
// check it sends once a minute (POST /api/drafts/door by key, or by the typed code it was opened with), what that
// check answers after a rotate, a shut door and a close, and the snapshot a screen reads with and without a host link
// in the same browser. The screen adds no route and no field, so these tests hold the contract still.
// Spec: docs/drafts/DATA-AND-API.md sections 3 (Door code and door key, Rate limits), 7 (The big screen) and 12.
// Run: node --test tests/drafts/server-screen.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as doorModule from '../../functions/api/drafts/door.ts';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { onRequestGet as versionRoute } from '../../functions/api/drafts/[slug]/version.ts';
import { onRequestGet as snapshotRoute, onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as createRoute } from '../../functions/api/drafts/index.ts';
import * as ownerDeleteModule from '../../functions/api/where-we-play/admin/drafts/[id].ts';
import * as ownerListModule from '../../functions/api/where-we-play/admin/drafts/index.ts';
import { DOOR_ALPHABET, DRAFTS_HEADER, PER_HOUR, type DoorAnswer, type Snapshot, type VersionAnswer, type WriteAnswer } from '../../src/lib/drafts/shared.ts';
import { EVERYONE, limitHour, limitKey, type LimitScope } from '../../src/server/drafts/limits.ts';
import { HOST_KEY, IP, LIBRARY, hostHeader, jsonRequest, read, refused, token, world, type Answer, type World } from './helpers.ts';

// ---------- the parts every test uses ----------

/** A screen left on for an 8 hour day checks its door 480 times. */
const DAY_OF_CHECKS = 480;

type Night = { w: World; slug: string; id: number; host: string; code: string; key: string };

/** A draft made through POST /api/drafts in key mode, with two Cubes on offer. */
async function night(w: World): Promise<Night> {
  const host = token('host');
  const cubes = [{ libraryId: LIBRARY.arcana.id }, { libraryId: LIBRARY.bramble.id }];
  const request = jsonRequest('POST', '/api/drafts', { actionId: w.actionId(), hostToken: host, hostKey: HOST_KEY, cubes });
  const res = await read<WriteAnswer>(createRoute({ request, env: w.env, params: {} }));
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  const row = w.db.rows('SELECT id, door_code, door_key FROM drafts WHERE slug = ?', res.body.draft.slug)[0] ?? {};
  return { w, slug: res.body.draft.slug, id: Number(row.id), host, code: String(row.door_code), key: String(row.door_key) };
}

/** The door check, as the screen sends it: no cookie, no host header, the code or key in the JSON body. */
function door(w: World, body: unknown): Promise<Answer<DoorAnswer>> {
  return read<DoorAnswer>(doorModule.onRequestPost({ request: jsonRequest('POST', '/api/drafts/door', body), env: w.env, params: {} }));
}

/** GET /api/drafts/:slug with no cookie, and the host header only when given. */
function snapshot(n: Night, headers: Record<string, string> = {}): Promise<Answer<Snapshot>> {
  return read<Snapshot>(snapshotRoute({ request: jsonRequest('GET', `/api/drafts/${n.slug}`, undefined, headers), env: n.w.env, params: { slug: n.slug } }));
}

/** A host action at the version the draft is at now; it must answer 200. */
async function hostOk(n: Night, body: Record<string, unknown>): Promise<WriteAnswer> {
  const seen = Number(n.w.db.rows('SELECT version FROM drafts WHERE id = ?', n.id)[0]?.version);
  const request = jsonRequest('POST', `/api/drafts/${n.slug}/host`, { actionId: n.w.actionId(), seen, ...body }, hostHeader(n.host));
  const res = await read<WriteAnswer>(hostRoute({ request, env: n.w.env, params: { slug: n.slug } }));
  assert.equal(res.status, 200, `${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** The door as it stands in the database now. */
function doorNow(n: Night): { code: string; key: string } {
  const row = n.w.db.rows('SELECT door_code, door_key FROM drafts WHERE id = ?', n.id)[0] ?? {};
  return { code: String(row.door_code), key: String(row.door_key) };
}

/** A well formed code that opens nothing: the real one with one symbol moved along the alphabet. */
function wrongCode(n: Night, i: number): string {
  const at = i % n.code.length;
  const next = DOOR_ALPHABET[(DOOR_ALPHABET.indexOf(n.code[at]) + 1 + (Math.floor(i / n.code.length) % (DOOR_ALPHABET.length - 1))) % DOOR_ALPHABET.length];
  return n.code.slice(0, at) + next + n.code.slice(at + 1);
}

/** This hour's count of `scope` for `subject` (the test address when left out). */
async function counted(w: World, scope: LimitScope, subject = `v4:${IP}`): Promise<number> {
  const rows = w.db.rows('SELECT count FROM draft_limits WHERE window_start = ? AND key_hash = ?', limitHour(new Date()), await limitKey(w.env, scope, subject));
  return Number(rows[0]?.count ?? 0);
}

const limitRows = (w: World) => w.db.rows('SELECT window_start, key_hash, count FROM draft_limits ORDER BY key_hash');

/** The headers every drafts answer carries, and no cookie: a screen is given nothing to keep. */
function plainAnswer(res: Answer<unknown>, note: string): void {
  assert.equal(res.headers.get('Content-Type'), 'application/json; charset=utf-8', note);
  assert.equal(res.headers.get('Cache-Control'), 'no-store', note);
  assert.equal(res.headers.get(DRAFTS_HEADER), '1', note);
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff', note);
  assert.equal(res.headers.get('Set-Cookie'), null, `${note}: no cookie is set`);
}

// ---------- the door check ----------

test('screen door check by key: a day of checks answers { slug, title } alone, counts nothing, writes nothing and reads two statements each', async (t) => {
  const w = world(t);
  const n = await night(w);
  const before = limitRows(w);
  w.db.meter.reset();
  for (let i = 0; i < DAY_OF_CHECKS; i += 1) {
    const res = await door(w, { key: n.key });
    assert.equal(res.status, 200, `check ${i + 1}`);
    assert.deepEqual(res.body, { slug: n.slug, title: 'Cube draft' }, `check ${i + 1}`);
    if (i === 0) plainAnswer(res, 'a key that opens the draft');
  }
  assert.deepEqual(limitRows(w), before, 'no limiter row is made or changed');
  assert.equal(w.db.meter.sql.length, DAY_OF_CHECKS * 2, 'the marker and the lookup, nothing else');
  assert.ok(
    w.db.meter.sql.every((sql) => /^\s*SELECT\b/i.test(sql)),
    'every statement is a read',
  );
});

test('screen door check by typed code: a day of matching checks leaves no count, beside 29 wrong codes from the same room; past the address limit it hears 429 slow, never 404', async (t) => {
  const w = world(t);
  const n = await night(w);
  const wrongs = PER_HOUR.doorFail - 1;
  for (let i = 0; i < wrongs; i += 1) refused(await door(w, { code: wrongCode(n, i) }), 404, 'door', `wrong code ${i + 1}`);
  for (let i = 0; i < DAY_OF_CHECKS; i += 1) {
    const res = await door(w, { code: n.code });
    assert.equal(res.status, 200, `check ${i + 1}: ${JSON.stringify(res.body).slice(0, 200)}`);
    assert.deepEqual(res.body, { slug: n.slug, title: 'Cube draft' });
  }
  assert.equal(await counted(w, 'door-fail'), wrongs, 'each matching check gave its count back');
  assert.equal(await counted(w, 'door-fail-all', EVERYONE), wrongs);

  // One more wrong code from the room spends the address's hour. The screen's code is still right, and the answer
  // says "slow", not "door": a screen must not read that as a new code.
  refused(await door(w, { code: wrongCode(n, wrongs) }), 404, 'door', 'the 30th wrong code');
  const slow = await door(w, { code: n.code });
  refused(slow, 429, 'slow', 'the right code past the limit');
  assert.equal(typeof slow.body.retryAfterMs, 'number');
  plainAnswer(slow, 'a slow answer');
  assert.equal(await counted(w, 'door-fail'), PER_HOUR.doorFail, 'the refused check was given back');
  assert.deepEqual((await door(w, { key: n.key })).body, { slug: n.slug, title: 'Cube draft' }, 'a key is past every door limit');
});

test('screen door check after the host acts: a rotate is 404 door for the old key and code, a shut door is 409 door-shut with a public snapshot, a closed draft is 404 door', async (t) => {
  const w = world(t);
  const n = await night(w);

  await hostOk(n, { action: 'door', op: 'shut' });
  for (const body of [{ key: n.key }, { code: n.code }]) {
    const shut = await door(w, body);
    refused(shut, 409, 'door-shut', JSON.stringify(Object.keys(body)));
    plainAnswer(shut, 'door shut');
    assert.equal(shut.body.snapshot?.draft.slug, n.slug);
    assert.equal(shut.body.snapshot?.draft.doorOpen, false);
    assert.equal(shut.body.snapshot?.host ?? null, null, 'the snapshot is the public one');
    assert.equal(shut.body.snapshot?.me ?? null, null);
    const text = JSON.stringify(shut.body);
    assert.ok(!text.includes(n.key) && !text.includes(n.code), 'the answer repeats neither the key nor the code');
  }
  assert.equal(await counted(w, 'door-fail'), 0, 'a code that matched a shut door is given back');

  await hostOk(n, { action: 'door', op: 'open' });
  assert.equal((await door(w, { key: n.key })).status, 200, 'open again, same key');

  await hostOk(n, { action: 'door', op: 'rotate' });
  const fresh = doorNow(n);
  assert.notEqual(fresh.key, n.key);
  assert.notEqual(fresh.code, n.code);
  const oldKey = await door(w, { key: n.key });
  refused(oldKey, 404, 'door', 'the old key');
  assert.equal(oldKey.body.snapshot, undefined, 'a 404 names no draft');
  assert.equal(await counted(w, 'door-fail'), 0, 'an old key is never counted');
  refused(await door(w, { code: n.code }), 404, 'door', 'the old code');
  assert.equal(await counted(w, 'door-fail'), 1, 'an old typed code counts once, so a code-only screen stops at the first 404');
  assert.deepEqual((await door(w, { key: fresh.key })).body, { slug: n.slug, title: 'Cube draft' }, 'the new key');
  assert.deepEqual((await door(w, { code: fresh.code })).body, { slug: n.slug, title: 'Cube draft' }, 'the new code');

  await hostOk(n, { action: 'close' });
  refused(await door(w, { key: fresh.key }), 404, 'door', 'a closed draft, by key');
  const closed = await snapshot(n);
  assert.equal(closed.status, 200, 'the record still reads by its slug');
  assert.equal(closed.body.draft.status, 'closed');
});

// ---------- what a screen reads ----------

test('screen snapshot: with no cookie and no host link it is the public view, with no door code or key anywhere; with a host link in the same browser it carries host.door', async (t) => {
  const w = world(t);
  const n = await night(w);
  const join = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: w.actionId(), action: 'join', key: n.key, handle: 'Sam', deviceToken: token('sam-phone') });
  assert.equal((await read<WriteAnswer>(playerRoute({ request: join, env: w.env, params: { slug: n.slug } }))).status, 200);

  const plain = await snapshot(n);
  assert.equal(plain.status, 200);
  plainAnswer(plain, 'a public snapshot');
  assert.equal(plain.body.host ?? null, null);
  assert.equal(plain.body.me ?? null, null);
  assert.equal(plain.body.draft.doorOpen, true);
  const text = JSON.stringify(plain.body);
  assert.ok(!text.includes(n.key), 'no door key');
  assert.ok(!text.includes(`"${n.code}"`), 'no door code');
  assert.ok(!text.includes(n.host), 'no host token');

  const hosted = await snapshot(n, hostHeader(n.host));
  assert.equal(hosted.status, 200);
  assert.equal(hosted.body.host?.door.code, n.code);
  assert.equal(hosted.body.host?.door.key, n.key);
  assert.equal(hosted.headers.get('Set-Cookie'), null, 'reading as a host sets no cookie');

  const poll = await read<VersionAnswer>(versionRoute({ request: jsonRequest('GET', `/api/drafts/${n.slug}/version`), env: w.env, params: { slug: n.slug } }));
  assert.equal(poll.status, 200);
  assert.equal(poll.headers.get('Set-Cookie'), null);
  assert.ok(!JSON.stringify(poll.body).includes(n.key) && !JSON.stringify(poll.body).includes(`"${n.code}"`), 'the poll carries no door');
});

// ---------- methods ----------

test('milestone 3 adds no method: the door route takes POST alone, the owner list GET alone, the owner delete DELETE alone', () => {
  const handlers = (module: object) => Object.keys(module).filter((name) => name.startsWith('onRequest')).sort();
  assert.deepEqual(handlers(doorModule), ['onRequestPost']);
  assert.deepEqual(handlers(ownerListModule), ['onRequestGet']);
  assert.deepEqual(handlers(ownerDeleteModule), ['onRequestDelete']);
});
