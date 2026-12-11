// POST /api/drafts/:slug/host and hostAction (src/server/drafts/host.ts): host links (none, malformed, unknown, another
// draft's, revoked), co-host rights and the main host's role, revoke and its cascade, a write whose link is revoked in
// flight, answers for a link that died before they were composed (a revoked co-host's retry, a frozen draft), rescue
// with its key and door counts, and every draft and player action a host sends. Every test builds its
// own world; drafts are made through POST /api/drafts, and rows no host action makes (holds, pods) are put in directly.
// Spec: docs/drafts/DATA-AND-API.md sections 3, 5, 7 and 12 (the server-hosts.test.ts row).
// Run: node --test tests/drafts/server-hosts.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as createRoute } from '../../functions/api/drafts/index.ts';
import { newDoorCode, newDoorKey } from '../../src/lib/drafts/codes.ts';
import { HOST_HEADER, PER_HOUR, type WriteAnswer } from '../../src/lib/drafts/shared.ts';
import { cleanUp } from '../../src/server/drafts/cleanup.ts';
import { EVERYONE, hostSubject, limitHour, limitKey, type LimitScope } from '../../src/server/drafts/limits.ts';
import { sha256Hex } from '../../src/server/where-we-play/http.ts';
import { HOST_KEY, IP, LIBRARY, NOW, cookieHeader, hostHeader, jsonRequest, logLines, read, refused, seededBytes, token, withRival, world, type Answer, type World } from './helpers.ts';

// ---------- the parts every test uses ----------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const AT = NOW.toISOString();
const later = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

/** One draft as its host's page knows it: the slug, its row id, the host link, and the version last seen. */
type Night = { w: World; slug: string; id: number; host: string; seen: number };

/** A draft made through POST /api/drafts in key mode: Arcana and Bramble from the Library, and the host link of `label`. */
async function night(w: World, label = 'host'): Promise<Night> {
  const host = token(label);
  const cubes = [{ libraryId: LIBRARY.arcana.id }, { libraryId: LIBRARY.bramble.id }];
  const request = jsonRequest('POST', '/api/drafts', { actionId: w.actionId(), hostToken: host, hostKey: HOST_KEY, cubes });
  const res = await read<WriteAnswer>(createRoute({ request, env: w.env, params: {} }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const id = Number(one(w, 'SELECT id FROM drafts WHERE slug = ?', res.body.draft.slug).id);
  return { w, slug: res.body.draft.slug, id, host, seen: res.body.version };
}

/** POST /api/drafts/:slug/host as a page sends it, with `link` in X-Drafts-Host (no header for null). */
function post(n: Night, body: unknown, link: string | null = n.host, headers: Record<string, string | null> = {}): Promise<Answer<WriteAnswer>> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}/host`, body, { ...hostHeader(link), ...headers });
  return read<WriteAnswer>(hostRoute({ request, env: n.w.env, params: { slug: n.slug } }));
}

/** A host action with a fresh action id and the version the page last saw; a 200 moves that on. */
async function send(n: Night, body: Record<string, unknown>, link: string | null = n.host): Promise<Answer<WriteAnswer>> {
  const res = await post(n, { actionId: n.w.actionId(), seen: n.seen, ...body }, link);
  if (res.status === 200) n.seen = res.body.version;
  return res;
}

/** send(), which must answer 200. */
async function ok(n: Night, body: Record<string, unknown>, link: string | null = n.host): Promise<WriteAnswer> {
  const res = await send(n, body, link);
  assert.equal(res.status, 200, `${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** The same action sent from an older view: `seen` as given, a fresh action id. */
const sendFrom = (n: Night, seen: number, body: Record<string, unknown>, link: string | null = n.host) => post(n, { actionId: n.w.actionId(), seen, ...body }, link);

const one = (w: World, sql: string, ...values: unknown[]): Record<string, unknown> => w.db.rows(sql, ...values)[0] ?? {};
const version = (n: Night) => Number(one(n.w, 'SELECT version FROM drafts WHERE id = ?', n.id).version);
const stamp = (n: Night) => Number(one(n.w, 'SELECT changed_version FROM drafts WHERE id = ?', n.id).changed_version);
const flightRow = (n: Night) => one(n.w, 'SELECT id, status, changed_version, proposal_stale FROM draft_flights WHERE draft_id = ?', n.id);

/** The newest action row of `kind`: its detail, read. */
const detailOf = (w: World, kind: string): unknown => JSON.parse(String(one(w, 'SELECT detail FROM draft_actions WHERE kind = ? ORDER BY id DESC', kind).detail));

/** A host link's row id, found by its token. */
const linkId = async (w: World, link: string) => String(one(w, 'SELECT id FROM draft_hosts WHERE token_hash = ?', await sha256Hex(`drafts-host:${link}`)).id);

/** Every table but the limiter's and the error log's, to show a request wrote nothing else. */
function tables(w: World): Record<string, unknown> {
  return Object.fromEntries(Object.entries(w.db.dump()).filter(([name]) => name !== 'draft_limits' && name !== 'draft_errors'));
}

/** This hour's count of `scope` for `subject` (the test address when left out). */
async function counted(w: World, scope: LimitScope, subject = `v4:${IP}`): Promise<number> {
  const rows = w.db.rows('SELECT count FROM draft_limits WHERE window_start = ? AND key_hash = ?', limitHour(new Date()), await limitKey(w.env, scope, subject));
  return Number(rows[0]?.count ?? 0);
}

/** A live hold put straight in, as a join or re-attach from another browser makes one, `minutes` from now; its id. */
function plantHold(n: Night, playerId: string, device: string, contested: boolean, minutes: number): string {
  const made = later(minutes * MINUTE);
  const info = n.w.db.raw
    .prepare("INSERT INTO draft_holds (draft_id, player_id, device_hash, how, contested, platform, created_at, seen_at) VALUES (?, ?, ?, 'reattach', ?, 'iPhone', ?, ?)")
    .run(n.id, Number(playerId), device.repeat(32), contested ? 1 : 0, made, made);
  return String(info.lastInsertRowid);
}

/** Flight 1 fired straight in: running, with one pod at table 1 drafting `cubeId` and the players seated there. */
function plantPod(n: Night, cubeId: string, playerIds: string[]): void {
  const raw = n.w.db.raw;
  const flight = Number(flightRow(n).id);
  const state = JSON.stringify({ seed: 7, plannedRounds: 3, players: playerIds.map((id, i) => ({ id, seat: i + 1, missed: [], droppedAfter: null })), rounds: [], finished: false });
  raw.prepare("UPDATE draft_flights SET status = 'running' WHERE id = ?").run(flight);
  const pod = raw
    .prepare('INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, state, engine, length_ms, remaining_ms, changed_version, created_at, updated_at) VALUES (?, ?, 1, ?, ?, 1, 3000000, 3000000, 1, ?, ?)')
    .run(n.id, flight, Number(cubeId), state, AT, AT);
  const seat = raw.prepare('INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, created_at) VALUES (?, ?, ?, ?, ?)');
  for (const id of playerIds) seat.run(n.id, flight, pod.lastInsertRowid, Number(id), AT);
}

// ---------- host links ----------

test('host links: no header, a malformed or empty one, an unknown link, another draft\'s and a revoked one are 401 host, and nothing is written', async (t) => {
  const w = world(t);
  const n = await night(w);
  const other = await night(w, 'other-host');
  const co = token('cohost-1');
  await ok(n, { action: 'cohost', token: co });
  await ok(n, { action: 'revoke', hostId: await linkId(w, co) });
  const before = tables(w);
  const add = { action: 'add-player', handle: 'Sam' };
  refused(await send(n, add, null), 401, 'host', 'no header');
  refused(await post(n, { actionId: w.actionId(), seen: n.seen, ...add }, null, { [HOST_HEADER]: 'not a token' }), 401, 'host', 'malformed');
  refused(await post(n, { actionId: w.actionId(), seen: n.seen, ...add }, null, { [HOST_HEADER]: '' }), 401, 'host', 'empty');
  refused(await send(n, add, token('stranger')), 401, 'host', 'unknown link');
  refused(await send(n, add, other.host), 401, 'host', "another draft's live link");
  refused(await send(n, add, co), 401, 'host', 'revoked link');
  // Rescue is the one action that comes without the header; with it, it is not a host action at all.
  refused(await send(n, { action: 'rescue', hostKey: HOST_KEY, code: 'BCDFG', token: token('rescue-1') }), 400, 'bad', 'rescue with a header');
  assert.deepEqual(tables(w), before);
});

test('co-host rights: a co-host link does table work and makes co-host links; revoke, close and delete are 403 host-role for it', async (t) => {
  const w = world(t);
  const n = await night(w);
  const co = token('cohost-1');
  const made = await ok(n, { action: 'cohost', token: co, label: 'Bay' });
  const coId = await linkId(w, co);
  assert.deepEqual(
    made.host?.links.map((link) => [link.id, link.role, link.label, link.how, link.madeBy]),
    [
      ['1', 'host', '', 'create', null],
      [coId, 'cohost', 'Bay', 'cohost', '1'],
    ],
  );
  const work = [
    { action: 'add-player', handle: 'Sam' },
    { action: 'add-cube', name: 'Driftwood' },
    { action: 'settings', title: 'Thursday Cube' },
    { action: 'door', op: 'shut' },
    { action: 'cohost', token: token('cohost-2') },
  ];
  for (const body of work) {
    const answer = await ok(n, body, co);
    assert.deepEqual([answer.host?.role, answer.host?.hostId], ['cohost', coId], body.action);
  }
  assert.deepEqual(
    w.db.rows("SELECT kind, actor, host_id FROM draft_actions WHERE kind <> 'create' AND host_id = ? ORDER BY id", Number(coId)).map((row) => row.kind),
    work.map((body) => body.action),
    "each action row names the co-host's link",
  );
  const madeByCo = await linkId(w, token('cohost-2'));
  assert.equal(one(w, 'SELECT made_by FROM draft_hosts WHERE id = ?', Number(madeByCo)).made_by, Number(coId), 'a co-host link made by a co-host');

  const before = tables(w);
  for (const body of [{ action: 'revoke', hostId: madeByCo }, { action: 'close' }, { action: 'delete' }]) refused(await send(n, body, co), 403, 'host-role', body.action);
  assert.deepEqual(tables(w), before);
});

test('revoke: the host revokes a link with every link it made, and theirs, in one write; its own link is 409 own-link; a co-host may not (403)', async (t) => {
  const w = world(t);
  const n = await night(w);
  const [a, b, c, d] = ['co-a', 'co-b', 'co-c', 'co-d'].map((label) => token(label));
  await ok(n, { action: 'cohost', token: a });
  await ok(n, { action: 'cohost', token: b }, a);
  await ok(n, { action: 'cohost', token: c }, b);
  await ok(n, { action: 'cohost', token: d });
  const [aId, bId, cId, dId] = await Promise.all([a, b, c, d].map((link) => linkId(w, link)));
  refused(await send(n, { action: 'revoke', hostId: cId }, d), 403, 'host-role', 'a co-host');

  const answer = await ok(n, { action: 'revoke', hostId: aId });
  assert.equal(stamp(n), answer.version, 'the draft stamp');
  assert.deepEqual(
    answer.host?.links.map((link) => [link.id, link.revokedAt]),
    [
      ['1', null],
      [aId, AT],
      [bId, AT],
      [cId, AT],
      [dId, null],
    ],
  );
  assert.deepEqual(detailOf(w, 'revoke'), { hostId: aId, hostIds: [aId, bId, cId] });
  refused(await send(n, { action: 'add-player', handle: 'Sam' }, c), 401, 'host', 'a link made by a revoked link');

  const unchanged = n.seen;
  assert.equal((await ok(n, { action: 'revoke', hostId: bId })).version, unchanged, 'a revoked link revoked again: nothing written');
  const own = await send(n, { action: 'revoke', hostId: '1' });
  refused(own, 409, 'own-link');
  assert.equal(own.body.snapshot?.version, unchanged, 'a 409 carries the fresh snapshot');
  refused(await send(n, { action: 'revoke', hostId: '99' }), 404, 'gone');
  // A link made after the host's view moves the draft stamp, so a revoke from that view is stale.
  await ok(n, { action: 'cohost', token: token('co-e') }, d);
  refused(await sendFrom(n, unchanged, { action: 'revoke', hostId: dId }), 409, 'stale');
});

test("host count: co-host links spend the draft's hour together, never the main host's, so the main host can still revoke a rogue co-host", async (t) => {
  const w = world(t);
  const n = await night(w);
  const co = token('cohost-1');
  await ok(n, { action: 'cohost', token: co });
  const coId = await linkId(w, co);
  await ok(n, { action: 'add-player', handle: 'Sam' }, co);
  assert.deepEqual([await counted(w, 'host', hostSubject(n.id, true)), await counted(w, 'host', hostSubject(n.id, false))], [1, 1], 'one row each');
  // The co-host has spent the hour that co-host links and rescue share.
  const shared = await limitKey(w.env, 'host', hostSubject(n.id, false));
  w.db.raw.prepare('UPDATE draft_limits SET count = ? WHERE window_start = ? AND key_hash = ?').run(PER_HOUR.host, limitHour(new Date()), shared);
  const slow = await send(n, { action: 'add-player', handle: 'Bay' }, co);
  refused(slow, 429, 'slow');
  assert.equal(slow.body.retryAfterMs, HOUR - (NOW.getTime() % HOUR));
  // The main host still has its own hour: the revoke lands, and the rogue link is gone.
  await ok(n, { action: 'revoke', hostId: coId });
  await ok(n, { action: 'door', op: 'shut' });
  refused(await send(n, { action: 'add-player', handle: 'Bay' }, co), 401, 'host');
  assert.deepEqual([await counted(w, 'host', hostSubject(n.id, true)), await counted(w, 'host', hostSubject(n.id, false))], [3, PER_HOUR.host]);
});

test('a write in flight when its link is revoked does not land: 401 host, and nothing of it is written', async (t) => {
  const w = world(t);
  const n = await night(w);
  const co = token('cohost-1');
  await ok(n, { action: 'cohost', token: co });
  const coId = await linkId(w, co);
  const body = { actionId: w.actionId(), seen: n.seen, action: 'add-player', handle: 'Sam' };
  // The host revokes the co-host's link after the co-host's write has loaded it, before its batch runs.
  const rivalDb = withRival(w.db, /SELECT id, role, revoked_at FROM draft_hosts/, async () => {
    const res = await send(n, { action: 'revoke', hostId: coId });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });
  w.env.DRAFTS_DB = rivalDb;
  refused(await post(n, body, co), 401, 'host');
  assert.equal(rivalDb.rival.ran, 1);
  assert.deepEqual(w.db.rows('SELECT handle FROM draft_players'), []);
  assert.equal(version(n), n.seen, 'only the revoke landed');
  assert.deepEqual(
    w.db.rows("SELECT kind FROM draft_actions WHERE kind <> 'create' ORDER BY id").map((row) => row.kind),
    ['cohost', 'revoke'],
  );
});

// A host answer carries the acting link's snapshot, composed after the pipeline; a link no longer live by then is
// refused as the snapshot route refuses it, whatever the pipeline decided (section 5, after the pipeline).

test("a co-host's write that landed, sent again after its link was revoked, is 401 host, not 200 repeated, and nothing is written", async (t) => {
  const w = world(t);
  const n = await night(w);
  await ok(n, { action: 'add-player', handle: 'Ada' });
  const co = token('cohost-1');
  await ok(n, { action: 'cohost', token: co });
  const body = { actionId: w.actionId(), seen: n.seen, action: 'rename-player', playerId: '1', handle: 'Adaline' };
  const first = await post(n, body, co);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  n.seen = first.body.version;
  const again = await post(n, body, co);
  assert.deepEqual([again.status, again.body.repeated], [200, true], 'sent again while the link is live: repeated');

  await ok(n, { action: 'revoke', hostId: await linkId(w, co) });
  const before = w.db.dump();
  const retry = await post(n, body, co);
  refused(retry, 401, 'host', 'the same action id and body after the revoke');
  assert.equal(retry.body.snapshot, undefined, 'a 401 carries no snapshot');
  assert.deepEqual(w.db.dump(), before, 'nothing written');
  assert.equal(one(w, 'SELECT handle FROM draft_players WHERE id = 1').handle, 'Adaline', 'the rename stands');
  assert.equal(w.db.rows("SELECT id FROM draft_actions WHERE kind = 'rename-player'").length, 1, 'one action row: it landed once');
});

test('a host POST to a frozen draft is 401 host, not 409 closed: its links went at freeze, and nothing is written', async (t) => {
  const w = world(t);
  const n = await night(w);
  const sam = (await ok(n, { action: 'add-player', handle: 'Sam' })).players[0].id;
  plantPod(n, '1', [sam]);
  const closed = await ok(n, { action: 'close' });
  refused(await send(n, { action: 'add-player', handle: 'Ada' }), 409, 'closed', 'closed, before the freeze');

  t.mock.timers.setTime(Date.parse(String(closed.draft.closedAt)) + 7 * 24 * HOUR + MINUTE);
  assert.deepEqual(await cleanUp(w.db, new Date(), 'preview'), { closed: 0, frozen: 1, deleted: 0 }, 'clean-up past 7 days freezes the fired draft');
  assert.deepEqual([one(w, 'SELECT status FROM drafts WHERE id = ?', n.id).status, w.db.rows('SELECT id FROM draft_hosts WHERE draft_id = ?', n.id).length], ['frozen', 0]);
  n.seen = version(n);
  const before = w.db.dump();
  for (const body of [{ action: 'add-player', handle: 'Ada' }, { action: 'rename-player', playerId: sam, handle: 'Sammy' }]) {
    const res = await send(n, body);
    refused(res, 401, 'host', `${body.action} on the frozen draft`);
    assert.equal(res.body.snapshot, undefined, `${body.action}: a 401 carries no snapshot`);
  }
  assert.deepEqual(w.db.dump(), before, 'nothing written');
});

// ---------- rescue ----------

/** A rescue body for `n`: the host key, the draft's live door code, and a token of its own. */
function rescueBody(n: Night, over: Record<string, unknown> = {}): Record<string, unknown> {
  const code = String(one(n.w, 'SELECT door_code FROM drafts WHERE id = ?', n.id).door_code);
  return { action: 'rescue', actionId: n.w.actionId(), hostKey: HOST_KEY, code, token: token('rescue-1'), ...over };
}

test('rescue: the right host key and the live door code, door shut or not, add a co-host link made by rescue and answer its host snapshot', async (t) => {
  const w = world(t);
  const n = await night(w);
  await ok(n, { action: 'door', op: 'shut' });
  const before = n.seen;
  const fresh = token('rescue-1');
  const code = String(one(w, 'SELECT door_code FROM drafts').door_code);
  // Typed as a person reads it off a screen: lower case, with a dash; the reader cleans it.
  const body = rescueBody(n, { code: ` ${code.slice(0, 2).toLowerCase()}-${code.slice(2)} `, token: fresh });
  const res = await post(n, body, null);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const newId = await linkId(w, fresh);
  assert.deepEqual([res.body.host?.role, res.body.host?.hostId], ['cohost', newId], 'the host part is the new link');
  assert.deepEqual(res.body.host?.links.at(-1), { id: newId, role: 'cohost', label: 'Co-host 1', how: 'rescue', madeBy: null, createdAt: AT, revokedAt: null });
  assert.equal(res.body.draft.doorOpen, false, 'a shut door does not stop a rescue');
  assert.deepEqual(one(w, "SELECT actor, host_id, base_version, version_after, detail FROM draft_actions WHERE kind = 'rescue'"), {
    actor: 'host',
    host_id: null,
    base_version: before,
    version_after: before + 1,
    detail: JSON.stringify({ hostId: newId }),
  });
  assert.equal(stamp(n), before + 1, 'the draft stamp');
  assert.deepEqual([await counted(w, 'key-fail'), await counted(w, 'door-fail'), await counted(w, 'door-fail-all', EVERYONE)], [0, 0, 0], 'a right key and code are given back');

  n.seen = res.body.version;
  await ok(n, { action: 'add-player', handle: 'Sam' }, fresh);
  const again = await post(n, body, null);
  assert.deepEqual([again.status, again.body.repeated, again.body.host?.hostId], [200, true, newId], 'sent again after a lost answer: repeated');
  assert.equal(Number(one(w, 'SELECT COUNT(*) AS n FROM draft_hosts').n), 2, 'no second link');
  refused(await post(n, { ...body, actionId: w.actionId() }, null), 400, 'bad', 'a token in use');
  refused(await post(n, rescueBody(n, { token: token('rescue-2'), label: 'x'.repeat(41) }), null), 400, 'label');
  const labelled = await post(n, rescueBody(n, { token: token('rescue-3'), label: ' Cam  at the door ' }), null);
  assert.equal(labelled.body.host?.links.at(-1)?.label, 'Cam at the door');
  assert.deepEqual([await counted(w, 'key-fail'), await counted(w, 'door-fail')], [0, 0]);
});

test('rescue: a wrong host key is 403 host-key and stays counted under key-fail; a code that matches nothing is 404 door and stays counted under door-fail', async (t) => {
  const w = world(t);
  const n = await night(w);
  const code = String(rescueBody(n).code);
  const wrong = code === 'BBBBB' ? 'CCCCC' : 'BBBBB';
  const before = tables(w);
  refused(await post(n, rescueBody(n, { hostKey: 'not-the-host-key-0000000000' }), null), 403, 'host-key');
  assert.deepEqual([await counted(w, 'key-fail'), await counted(w, 'door-fail')], [1, 0], 'a wrong key stops before the door');
  refused(await post(n, rescueBody(n, { code: wrong }), null), 404, 'door');
  assert.deepEqual([await counted(w, 'key-fail'), await counted(w, 'door-fail'), await counted(w, 'door-fail-all', EVERYONE)], [1, 1, 1]);
  // A slug with no draft: the code matched nothing there either.
  refused(await post({ ...n, slug: 'BCDFGHJKMN' }, rescueBody(n), null), 404, 'gone');
  assert.equal(await counted(w, 'door-fail'), 2);
  assert.deepEqual(tables(w), before);
  // A rotated door: the old code matches nothing.
  await ok(n, { action: 'door', op: 'rotate' });
  refused(await post(n, rescueBody(n, { code }), null), 404, 'door');
  assert.equal(await counted(w, 'door-fail'), 3);
  // Past 20 wrong keys in the hour, the address hears 429 slow, even with the right key.
  w.db.raw.prepare('UPDATE draft_limits SET count = 20 WHERE key_hash = ?').run(await limitKey(w.env, 'key-fail', `v4:${IP}`));
  const slow = await post(n, rescueBody(n), null);
  refused(slow, 429, 'slow');
  assert.equal(slow.body.retryAfterMs, 40 * MINUTE);
});

test('rescue: with no DRAFTS_HOST_KEY of 24 or more characters it is 503 not-set-up in every creation mode and counts nothing; closed mode still rescues', async (t) => {
  const w = world(t);
  const n = await night(w);
  for (const mode of ['key', 'open', 'closed', '']) {
    for (const key of [undefined, 'k'.repeat(23)]) {
      w.env.DRAFTS_CREATE = mode;
      w.env.DRAFTS_HOST_KEY = key;
      refused(await post(n, rescueBody(n, { hostKey: key ?? HOST_KEY }), null), 503, 'not-set-up', `${mode || 'empty'} mode, key ${key ?? 'unset'}`);
    }
  }
  assert.deepEqual([await counted(w, 'key-fail'), await counted(w, 'door-fail')], [0, 0]);
  w.env.DRAFTS_CREATE = 'closed';
  w.env.DRAFTS_HOST_KEY = HOST_KEY;
  const res = await post(n, rescueBody(n), null);
  assert.deepEqual([res.status, res.body.host?.role], [200, 'cohost']);
});

// ---------- draft actions ----------

test('settings: a cleaned title, round minutes and a later close; the close only moves later, up to 72 hours after the draft began', async (t) => {
  const w = world(t);
  const n = await night(w);
  const first = await ok(n, { action: 'settings', title: '  Friday\n  Cube ', roundMinutes: 45, closesAt: later(30 * HOUR) });
  assert.deepEqual([first.draft.title, first.draft.roundMinutes, first.draft.closesAt], ['Friday Cube', 45, later(30 * HOUR)]);
  assert.deepEqual(detailOf(w, 'settings'), { fields: ['title', 'roundMinutes', 'closesAt'] });
  assert.equal(stamp(n), first.version, 'the draft stamp');
  assert.equal((await ok(n, { action: 'settings', title: 'Friday Cube', roundMinutes: 45 })).version, first.version, 'the same values: nothing written');
  assert.equal((await ok(n, { action: 'settings', title: ' ' })).draft.title, 'Cube draft', 'an empty title takes the default');

  for (const closesAt of [later(30 * HOUR), later(29 * HOUR), later(-MINUTE), later(72 * HOUR + 1000)]) {
    refused(await send(n, { action: 'settings', closesAt }), 400, 'closes', closesAt);
  }
  assert.equal((await ok(n, { action: 'settings', closesAt: later(72 * HOUR) })).draft.closesAt, later(72 * HOUR), 'the cap itself');
  for (const roundMinutes of [9, 121]) refused(await send(n, { action: 'settings', roundMinutes }), 400, 'minutes', String(roundMinutes));
  refused(await send(n, { action: 'settings', title: 'x'.repeat(81) }), 400, 'title');

  const old = n.seen;
  await ok(n, { action: 'door', op: 'shut' });
  const stale = await sendFrom(n, old, { action: 'settings', roundMinutes: 30 });
  refused(stale, 409, 'stale');
  assert.equal(stale.body.snapshot?.draft.roundMinutes, 45);
  refused(await sendFrom(n, n.seen + 1, { action: 'settings', roundMinutes: 30 }), 400, 'bad', 'seen above the version');
});

test('door: shut and open set door_open; rotate draws a new code and key, drawn again when another draft holds them', async (t) => {
  const w = world(t);
  const n = await night(w);
  const shut = await ok(n, { action: 'door', op: 'shut' });
  assert.deepEqual([shut.draft.doorOpen, shut.host?.door.open, stamp(n)], [false, false, shut.version]);
  assert.equal((await ok(n, { action: 'door', op: 'shut' })).version, shut.version, 'shut twice: nothing written');
  assert.equal((await ok(n, { action: 'door', op: 'open' })).draft.doorOpen, true);

  const old = one(w, 'SELECT door_code, door_key FROM drafts WHERE id = ?', n.id);
  // Script the bytes: the first draw's code belongs to another draft, so the rotate draws again.
  const script = seededBytes(77);
  const first = { code: newDoorCode(script), key: newDoorKey(script) };
  const second = { code: newDoorCode(script), key: newDoorKey(script) };
  w.db.raw
    .prepare("INSERT INTO drafts (slug, title, status, door_code, door_key, closes_at, created_at, updated_at) VALUES ('ZZZZZZZZZZ', 'Planted', 'live', ?, NULL, ?, ?, ?)")
    .run(first.code, later(24 * HOUR), AT, AT);
  w.random = seededBytes(77);
  const rotated = await ok(n, { action: 'door', op: 'rotate' });
  assert.deepEqual([rotated.host?.door.code, rotated.host?.door.key], [second.code, second.key]);
  assert.notDeepEqual([second.code, second.key], [old.door_code, old.door_key]);
  assert.deepEqual(one(w, 'SELECT door_code, door_key FROM drafts WHERE id = ?', n.id), { door_code: second.code, door_key: second.key });
  assert.deepEqual(detailOf(w, 'door'), { op: 'rotate' });
  assert.equal(stamp(n), rotated.version);
  assert.equal(w.db.rows('SELECT id FROM draft_errors').length, 0, 'a clash drawn again is not an error');
});

test('cohost: a label cleaned or numbered; a token in use anywhere is 400 bad; 6 live co-host links, then 409 links; 20 links in all', async (t) => {
  const w = world(t);
  const n = await night(w);
  const other = await night(w, 'other-host');
  const labels = async () => (await ok(n, { action: 'settings', roundMinutes: 50 + n.seen })).host?.links.map((link) => link.label);
  await ok(n, { action: 'cohost', token: token('co-1'), label: '  Bay   <at the door> ' });
  await ok(n, { action: 'cohost', token: token('co-2') });
  assert.deepEqual(await labels(), ['', 'Bay at the door', 'Co-host 2']);
  assert.deepEqual(detailOf(w, 'cohost'), { hostId: await linkId(w, token('co-2')) });
  refused(await send(n, { action: 'cohost', token: token('co-3'), label: 'x'.repeat(41) }), 400, 'label');
  refused(await send(n, { action: 'cohost', token: n.host }), 400, 'bad', "the host link's own token");
  refused(await send(n, { action: 'cohost', token: other.host }), 400, 'bad', "another draft's token");
  refused(await send(n, { action: 'cohost', token: 'too-short' }), 400, 'bad', 'not a token');

  for (let i = 3; i <= 6; i += 1) await ok(n, { action: 'cohost', token: token(`co-${i}`) });
  const full = await send(n, { action: 'cohost', token: token('co-7') });
  refused(full, 409, 'links', 'a seventh live co-host link');
  assert.equal(full.body.snapshot?.host?.links.length, 7);
  // Revoking two makes room; links never come back, so the draft can still make 20 in all.
  await ok(n, { action: 'revoke', hostId: await linkId(w, token('co-1')) });
  await ok(n, { action: 'revoke', hostId: await linkId(w, token('co-2')) });
  const plant = w.db.raw.prepare("INSERT INTO draft_hosts (draft_id, role, token_hash, label, how, made_by, created_at, revoked_at) VALUES (?, 'cohost', ?, '', 'cohost', 1, ?, ?)");
  for (let i = 0; i < 12; i += 1) plant.run(n.id, `planted-${i}`, AT, AT);
  await ok(n, { action: 'cohost', token: token('co-20') });
  assert.equal(Number(one(w, 'SELECT COUNT(*) AS n FROM draft_hosts WHERE draft_id = ?', n.id).n), 20);
  refused(await send(n, { action: 'cohost', token: token('co-21') }), 409, 'links', 'the 21st link, with live room left');
});

test('add-cube: a Library Cube by id or a Cube by name, with the draft stamp and flight 1\'s, which goes stale when staged', async (t) => {
  const w = world(t);
  const n = await night(w);
  const added = await ok(n, { action: 'add-cube', libraryId: LIBRARY.cinder.id });
  assert.deepEqual(added.cubes.at(-1), { id: '3', libraryId: '3', name: 'Cinder', owner: 'Ash' });
  assert.deepEqual([stamp(n), flightRow(n).changed_version], [added.version, added.version]);
  assert.deepEqual(detailOf(w, 'add-cube'), { libraryId: '3', cubeId: '3' });
  refused(await send(n, { action: 'add-cube', libraryId: LIBRARY.arcana.id }), 409, 'cube-twice');
  for (const id of [LIBRARY.mire.id, LIBRARY.hollow.id, '99']) refused(await send(n, { action: 'add-cube', libraryId: id }), 400, 'cube', id);
  for (const name of ['  ', 'x'.repeat(61), 'ÁRCANA!', 'cinder']) refused(await send(n, { action: 'add-cube', name }), 400, 'cube-name', name);

  w.db.raw.prepare("UPDATE draft_flights SET status = 'staged', proposal_stale = 0 WHERE draft_id = ?").run(n.id);
  const named = await ok(n, { action: 'add-cube', name: '  Driftwood   Pile ' });
  assert.deepEqual(named.cubes.at(-1), { id: '4', libraryId: null, name: 'Driftwood Pile', owner: '' });
  assert.deepEqual([flightRow(n).changed_version, flightRow(n).proposal_stale], [named.version, 1], 'a staged flight goes stale');
  assert.deepEqual(detailOf(w, 'add-cube'), { cubeId: '4' });

  w.env.DB = undefined;
  refused(await send(n, { action: 'add-cube', libraryId: LIBRARY.lantern.id }), 503, 'not-set-up', 'no site database');
  await ok(n, { action: 'add-cube', name: 'Tide Pool' });
  for (let i = 1; i <= 7; i += 1) await ok(n, { action: 'add-cube', name: `Spare ${i}` });
  assert.equal(Number(one(w, 'SELECT COUNT(*) AS n FROM draft_cubes WHERE draft_id = ?', n.id).n), 12);
  refused(await send(n, { action: 'add-cube', name: 'Spare 8' }), 400, 'cubes');
  w.db.raw.prepare('DELETE FROM draft_cubes WHERE id = 12').run();
  w.db.raw.prepare("UPDATE draft_flights SET status = 'running' WHERE draft_id = ?").run(n.id);
  refused(await send(n, { action: 'add-cube', name: 'Spare 8' }), 409, 'fired', 'flight 1 has fired');
});

test('remove-cube: a free Cube goes, with the draft and flight stamps; one at a pod or named by the lineup, a lock, the featured seat or the proposed seating is 409 in-use; after fire one at no pod is 409 fired and stays', async (t) => {
  const w = world(t);
  const n = await night(w);
  await ok(n, { action: 'add-cube', name: 'Driftwood' });
  await ok(n, { action: 'add-cube', name: 'Tide Pool' });
  w.db.raw.prepare("UPDATE draft_flights SET status = 'staged', proposal_stale = 0 WHERE draft_id = ?").run(n.id);
  const removed = await ok(n, { action: 'remove-cube', cubeId: '3' });
  assert.deepEqual(
    removed.cubes.map((cube) => cube.id),
    ['1', '2', '4'],
  );
  assert.deepEqual([stamp(n), flightRow(n).changed_version, flightRow(n).proposal_stale], [removed.version, removed.version, 1]);
  assert.deepEqual(detailOf(w, 'remove-cube'), { cubeId: '3' });
  refused(await send(n, { action: 'remove-cube', cubeId: '3' }), 404, 'gone');

  const seating = { tables: [{ table: 1, cubeId: '4', seats: [] }], unseated: [] };
  const proposal = { engine: 1, edits: 0, seating, staged: { seating, rows: [], notes: [], inputKey: 1, lineupBy: 'vote' } };
  const uses: [string, string][] = [
    ['lineup', '["4"]'],
    ['locks', '[{"playerId":"1","cubeId":"4"}]'],
    ['featured', '{"playerId":"1","cubeId":"4"}'],
    ['proposal', JSON.stringify(proposal)],
  ];
  for (const [column, value] of uses) {
    w.db.raw.prepare(`UPDATE draft_flights SET ${column} = ? WHERE draft_id = ?`).run(value, n.id);
    const res = await send(n, { action: 'remove-cube', cubeId: '4' });
    refused(res, 409, 'in-use', column);
    assert.equal(res.body.snapshot?.cubes.length, 3, `${column}: the 409 carries the snapshot`);
    w.db.raw.prepare(`UPDATE draft_flights SET ${column} = NULL WHERE draft_id = ?`).run(n.id);
  }
  // A player added after the host's view moves flight 1's input stamp, which the decision read.
  const old = n.seen;
  const sam = (await ok(n, { action: 'add-player', handle: 'Sam' })).players[0].id;
  refused(await sendFrom(n, old, { action: 'remove-cube', cubeId: '4' }), 409, 'stale');

  plantPod(n, '4', [sam]);
  refused(await send(n, { action: 'remove-cube', cubeId: '4' }), 409, 'in-use', 'at a pod');
  // The offer is frozen at fire (section 6): the fired votes, seat reasons and notes may name any Cube on offer.
  const before = tables(w);
  const flightStamp = flightRow(n).changed_version;
  const fired = await send(n, { action: 'remove-cube', cubeId: '2' });
  refused(fired, 409, 'fired', 'after fire, a Cube at no pod');
  assert.deepEqual(
    fired.body.snapshot?.cubes.map((cube) => cube.id),
    ['1', '2', '4'],
    'the 409 carries the snapshot, and Cube 2 stays',
  );
  assert.deepEqual([flightRow(n).changed_version, flightRow(n).status], [flightStamp, 'running'], 'the flight stamp does not move');
  assert.deepEqual(tables(w), before, 'nothing written');
});

test('remove-cube: a fire landing between its load and its batch is 409 stale, not in-use, and the Cube stays', async (t) => {
  const w = world(t);
  const n = await night(w);
  await ok(n, { action: 'add-player', handle: 'Sam' });
  // The rival fires flight 1 with Bramble at a pod: a new version, and both flight stamps take it, as fire writes them.
  const raced = withRival(w.db, /AS at_pod FROM draft_cubes/, () => {
    plantPod(n, LIBRARY.bramble.id, ['1']);
    w.db.raw.prepare('UPDATE drafts SET version = version + 1 WHERE id = ?').run(n.id);
    const v = version(n);
    w.db.raw.prepare('UPDATE draft_flights SET changed_version = ?, proposal_version = ? WHERE draft_id = ?').run(v, v, n.id);
  });
  w.env.DRAFTS_DB = raced;
  refused(await send(n, { action: 'remove-cube', cubeId: '2' }), 409, 'stale', 'the fire came first');
  assert.equal(raced.rival.ran, 1);
  assert.equal(w.db.rows('SELECT id FROM draft_cubes WHERE id = 2').length, 1);
  n.seen = version(n);
  refused(await send(n, { action: 'remove-cube', cubeId: '2' }), 409, 'in-use', 'sent again from the new view');
  assert.deepEqual(logLines(w.log), [], 'nothing logged');
});

// ---------- player actions ----------

test('add-player: a player with no phone, born at the new version and entered in flight 1 while it is open; 400 name, 409 name-taken, 409 full', async (t) => {
  const w = world(t);
  const n = await night(w);
  const body = { actionId: w.actionId(), seen: n.seen, action: 'add-player', handle: '  Sam  ' };
  const res = await post(n, body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const v = res.body.version;
  n.seen = v;
  assert.deepEqual(res.body.players, [{ id: '1', handle: 'Sam' }]);
  assert.equal(res.body.host?.players[0].addedBy, 'host');
  assert.deepEqual(one(w, 'SELECT added_by, changed_version FROM draft_players'), { added_by: 'host', changed_version: v });
  assert.deepEqual(one(w, 'SELECT flight_id, player_id, ranking, entered_by, changed_version FROM draft_entries'), {
    flight_id: 1,
    player_id: 1,
    ranking: null,
    entered_by: null,
    changed_version: v,
  });
  assert.deepEqual([flightRow(n).changed_version, one(w, 'SELECT player_count FROM drafts WHERE id = ?', n.id).player_count], [v, 1]);
  assert.deepEqual(detailOf(w, 'add-player'), { playerId: '1' });
  assert.equal(one(w, "SELECT flight_id FROM draft_actions WHERE kind = 'add-player'").flight_id, 1, 'the hosts log names the flight entered');
  const again = await post(n, body);
  assert.deepEqual([again.status, again.body.repeated, again.body.version, again.body.players.length], [200, true, v, 1], 'sent again: repeated');

  refused(await send(n, { action: 'add-player', handle: 'S' }), 400, 'name');
  const taken = await send(n, { action: 'add-player', handle: 'sam' });
  refused(taken, 409, 'name-taken');
  assert.deepEqual([taken.body.playerId, taken.body.snapshot?.version], ['1', v]);

  const plant = w.db.raw.prepare("INSERT INTO draft_players (draft_id, handle, handle_key, added_by, changed_version, created_at, updated_at) VALUES (?, ?, ?, 'self', 1, ?, ?)");
  for (let i = 0; i < 39; i += 1) plant.run(n.id, `Player ${i}`, `player${i}`, AT, AT);
  w.db.raw.prepare("UPDATE drafts SET created_how = 'open', player_count = 40 WHERE id = ?").run(n.id);
  refused(await send(n, { action: 'add-player', handle: 'Ada' }), 409, 'full', 'an open-mode draft holds 40');
  w.db.raw.prepare("UPDATE drafts SET created_how = 'key' WHERE id = ?").run(n.id);
  plantPod(n, '1', ['1']);
  const late = await ok(n, { action: 'add-player', handle: 'Ada' });
  assert.equal(late.players.at(-1)?.handle, 'Ada');
  assert.equal(w.db.rows('SELECT player_id FROM draft_entries').length, 1, 'after fire a new player waits for add-late, with no entry');
  assert.equal(one(w, "SELECT flight_id FROM draft_actions WHERE kind = 'add-player' ORDER BY id DESC").flight_id, null, 'no flight entered');
});

test('add-player and add-cube: a fire landing between the load and the batch moves the held flight status, so each is decided again: the player lands with no entry, the Cube is 409 fired', async (t) => {
  const w = world(t);
  /** A new draft whose flight 1 fires right after the action's load reads it (section 5, The guard: a held line). */
  const firedOnLoad = async (label: string) => {
    const n = await night(w, label);
    const raced = withRival(w.db, /^SELECT id, status FROM draft_flights WHERE draft_id = .* AND number = 1$/, () => {
      w.db.raw.prepare("UPDATE draft_flights SET status = 'running' WHERE draft_id = ?").run(n.id);
    });
    w.env.DRAFTS_DB = raced;
    return { n, raced };
  };

  const forPlayer = await firedOnLoad('host-1');
  const sam = await ok(forPlayer.n, { action: 'add-player', handle: 'Sam' });
  assert.equal(forPlayer.raced.rival.ran, 1);
  assert.deepEqual(
    sam.players.map((player) => player.handle),
    ['Sam'],
  );
  assert.equal(w.db.rows('SELECT player_id FROM draft_entries WHERE draft_id = ?', forPlayer.n.id).length, 0, 'decided again after the fire: no entry');
  assert.equal(one(w, "SELECT flight_id FROM draft_actions WHERE kind = 'add-player' AND draft_id = ?", forPlayer.n.id).flight_id, null, 'no flight entered');

  const forCube = await firedOnLoad('host-2');
  refused(await send(forCube.n, { action: 'add-cube', name: 'Driftwood' }), 409, 'fired', 'decided again after the fire');
  assert.equal(forCube.raced.rival.ran, 1);
  assert.equal(Number(one(w, 'SELECT COUNT(*) AS n FROM draft_cubes WHERE draft_id = ?', forCube.n.id).n), 2, 'no Cube added');
  assert.deepEqual(logLines(w.log), [], 'nothing logged');
});

test('rename-player: the handle rules and name-taken, a stale player stamp, and the fix window after close', async (t) => {
  const w = world(t);
  const n = await night(w);
  await ok(n, { action: 'add-player', handle: 'Sam' });
  await ok(n, { action: 'add-player', handle: 'Ada' });
  const renamed = await ok(n, { action: 'rename-player', playerId: '1', handle: 'Sammy' });
  assert.deepEqual(one(w, 'SELECT handle, handle_key, changed_version FROM draft_players WHERE id = 1'), { handle: 'Sammy', handle_key: 'sammy', changed_version: renamed.version });
  assert.deepEqual(detailOf(w, 'rename-player'), { playerId: '1' });
  const taken = await send(n, { action: 'rename-player', playerId: '1', handle: 'ADA' });
  refused(taken, 409, 'name-taken');
  assert.equal(taken.body.playerId, '2');
  assert.equal((await ok(n, { action: 'rename-player', playerId: '1', handle: 'SAMMY' })).players[0].handle, 'SAMMY', 'the same key, new text');
  assert.equal((await ok(n, { action: 'rename-player', playerId: '1', handle: 'SAMMY' })).version, n.seen, 'the same handle: nothing written');
  refused(await send(n, { action: 'rename-player', playerId: '1', handle: 'x' }), 400, 'name');
  refused(await send(n, { action: 'rename-player', playerId: '99', handle: 'Cam' }), 404, 'gone');

  const old = n.seen;
  await ok(n, { action: 'lock-player', playerId: '1', locked: true });
  refused(await sendFrom(n, old, { action: 'rename-player', playerId: '1', handle: 'Sam' }), 409, 'stale', "the player's stamp moved");

  await ok(n, { action: 'close' });
  refused(await send(n, { action: 'add-player', handle: 'Cam' }), 409, 'closed');
  const fixed = await ok(n, { action: 'rename-player', playerId: '2', handle: 'Ada L' });
  assert.deepEqual([fixed.draft.status, fixed.players[1].handle], ['closed', 'Ada L'], 'a fix in the fix window');
  t.mock.timers.setTime(NOW.getTime() + 8 * 24 * HOUR);
  // Past the fix window the draft reads as frozen before clean-up runs, so the link is refused as at a freeze (section 8).
  refused(await send(n, { action: 'rename-player', playerId: '2', handle: 'Ada M' }), 401, 'host', 'past the fix window');
});

test('remove-players: unseated players go with their holds and entries, each flight that held an entry stamped (stale when staged); a seated one is 409 seated; an unknown one 404 gone', async (t) => {
  const w = world(t);
  const n = await night(w);
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await ok(n, { action: 'add-player', handle });
  plantHold(n, '2', 'a1', false, 0);
  w.db.raw.prepare("UPDATE draft_flights SET status = 'staged', proposal_stale = 0 WHERE draft_id = ?").run(n.id);
  const res = await ok(n, { action: 'remove-players', playerIds: ['1', '2'] });
  assert.deepEqual(res.players, [
    { id: '3', handle: 'Cam' },
    { id: '4', handle: 'Bo' },
  ]);
  assert.deepEqual(
    w.db.rows('SELECT player_id FROM draft_entries').map((row) => row.player_id),
    [3, 4],
  );
  assert.equal(w.db.rows('SELECT id FROM draft_holds').length, 0, 'the hold went with its player');
  const flight = flightRow(n);
  assert.deepEqual([one(w, 'SELECT player_count FROM drafts').player_count, flight.changed_version, flight.proposal_stale], [2, res.version, 1]);
  assert.deepEqual(detailOf(w, 'remove-players'), { playerIds: ['1', '2'] });
  refused(await send(n, { action: 'remove-players', playerIds: ['1'] }), 404, 'gone');

  // After fire: Bo is entered with no seat (as after remove-from-pod), and Di, added after fire, has no entry.
  plantPod(n, '1', ['3']);
  const di = (await ok(n, { action: 'add-player', handle: 'Di' })).players.at(-1)?.id ?? '';
  const before = flightRow(n).changed_version;
  await ok(n, { action: 'remove-players', playerIds: [di] });
  assert.equal(flightRow(n).changed_version, before, 'no entry went: the flight keeps its stamp');
  const bo = await ok(n, { action: 'remove-players', playerIds: ['4'] });
  assert.deepEqual([flightRow(n).changed_version, flightRow(n).status], [bo.version, 'running'], 'an entry went: the running flight is stamped');
  const seated = await send(n, { action: 'remove-players', playerIds: ['3'] });
  refused(seated, 409, 'seated');
  assert.equal(seated.body.snapshot?.players.length, 1);
});

/** A player's own ballot landing as players.ts writes it: a new version, the entry and flight stamped with it. */
function playerBallot(n: Night, playerId: string, ranking: string): void {
  const raw = n.w.db.raw;
  raw.prepare('UPDATE drafts SET version = version + 1 WHERE id = ?').run(n.id);
  raw
    .prepare("UPDATE draft_entries SET ranking = ?, avoid = '[]', entered_by = 'player', changed_version = (SELECT version FROM drafts WHERE id = ?) WHERE player_id = ? AND draft_id = ?")
    .run(ranking, n.id, Number(playerId), n.id);
  raw.prepare('UPDATE draft_flights SET changed_version = (SELECT version FROM drafts WHERE id = ?) WHERE draft_id = ?').run(n.id, n.id);
}

test("set-ballot: an entered player's ballot sent by a host (entered_by host), the entry and flight stamped; a ballot the player sent after the host's view is 409 stale", async (t) => {
  const w = world(t);
  const n = await night(w);
  await ok(n, { action: 'add-player', handle: 'Sam' });
  await ok(n, { action: 'add-player', handle: 'Ada' });
  await ok(n, { action: 'add-cube', name: 'Driftwood' });
  const ballot = { action: 'set-ballot', flightId: '1', playerId: '1' };
  const entry = (playerId: number) => one(w, 'SELECT ranking, avoid, entered_by, changed_version FROM draft_entries WHERE player_id = ?', playerId);
  const sent = await ok(n, { ...ballot, ranking: ['2', '1', '9', '2'], avoid: ['1', '1'] });
  assert.deepEqual(entry(1), { ranking: '["2","1"]', avoid: '["1"]', entered_by: 'host', changed_version: sent.version });
  assert.equal(flightRow(n).changed_version, sent.version);
  assert.deepEqual(detailOf(w, 'set-ballot'), { flightId: '1', playerId: '1' });
  assert.equal(one(w, "SELECT flight_id FROM draft_actions WHERE kind = 'set-ballot'").flight_id, 1);
  refused(await send(n, { ...ballot, ranking: [], avoid: ['1', '2', '3'] }), 400, 'avoid-limit');

  // Another player's ballot after the host's view does not refuse it; this player's own does.
  const old = n.seen;
  playerBallot(n, '2', '["1"]');
  const landed = await sendFrom(n, old, { ...ballot, ranking: ['1'] });
  assert.equal(landed.status, 200, JSON.stringify(landed.body));
  const seen = landed.body.version;
  playerBallot(n, '1', '["2"]');
  refused(await sendFrom(n, seen, { ...ballot, ranking: ['1'] }), 409, 'stale', "the player's own ballot came later");
  assert.deepEqual([entry(1).ranking, entry(1).entered_by], ['["2"]', 'player']);

  n.seen = version(n);
  await ok(n, { ...ballot, ranking: null });
  assert.deepEqual([entry(1).ranking, entry(1).avoid, entry(1).entered_by], [null, null, null], 'withdrawn');
  w.db.raw.prepare('DELETE FROM draft_entries WHERE player_id = 2').run();
  refused(await send(n, { ...ballot, playerId: '2', ranking: ['1'] }), 409, 'not-entered');
  refused(await send(n, { ...ballot, playerId: '99', ranking: ['1'] }), 404, 'gone', 'no such player');
  refused(await send(n, { ...ballot, flightId: '9', ranking: ['1'] }), 404, 'gone');
  w.db.raw.prepare("UPDATE draft_flights SET status = 'running' WHERE draft_id = ?").run(n.id);
  refused(await send(n, { ...ballot, ranking: ['1'] }), 409, 'fired');
});

test('holds: remove-hold releases any hold, a contested one locking its player, and the oldest contested hold turns clean once no clean one is left; confirm-hold; lock-player', async (t) => {
  const w = world(t);
  const n = await night(w);
  await ok(n, { action: 'add-player', handle: 'Sam' });
  const clean = plantHold(n, '1', 'a1', false, -30);
  const second = plantHold(n, '1', 'b2', true, -20);
  const third = plantHold(n, '1', 'c3', true, -10);
  const holds = () => w.db.rows('SELECT id, contested, released_at, released_by FROM draft_holds ORDER BY id').map((row) => [String(row.id), row.contested, row.released_by]);
  const locked = () => one(w, 'SELECT locked FROM draft_players WHERE id = 1').locked;

  const removed = await ok(n, { action: 'remove-hold', holdId: second });
  assert.deepEqual(holds(), [
    [clean, 0, null],
    [second, 1, 'host'],
    [third, 1, null],
  ]);
  assert.deepEqual([locked(), removed.host?.players[0].locked], [1, true], 'removing a contested hold locks the player');
  assert.equal(one(w, 'SELECT changed_version FROM draft_players WHERE id = 1').changed_version, removed.version, 'the player stamp');
  assert.deepEqual(detailOf(w, 'remove-hold'), { holdId: second, playerId: '1' });
  await ok(n, { action: 'remove-hold', holdId: clean });
  assert.deepEqual(holds(), [
    [clean, 0, 'host'],
    [second, 1, 'host'],
    [third, 0, null],
  ]);
  const v = n.seen;
  assert.equal((await ok(n, { action: 'remove-hold', holdId: clean })).version, v, 'a released hold: nothing written');

  const fourth = plantHold(n, '1', 'd4', true, -5);
  await ok(n, { action: 'confirm-hold', holdId: fourth });
  assert.deepEqual(holds().at(-1), [fourth, 0, null]);
  assert.deepEqual(detailOf(w, 'confirm-hold'), { holdId: fourth, playerId: '1' });
  const confirmed = n.seen;
  assert.equal((await ok(n, { action: 'confirm-hold', holdId: fourth })).version, confirmed, 'a clean hold: nothing written');
  refused(await send(n, { action: 'confirm-hold', holdId: clean }), 404, 'gone', 'released');
  refused(await send(n, { action: 'confirm-hold', holdId: '99' }), 404, 'gone', 'unknown');

  await ok(n, { action: 'lock-player', playerId: '1', locked: false });
  assert.equal(locked(), 0);
  assert.deepEqual(detailOf(w, 'lock-player'), { playerId: '1', locked: false });
  assert.equal((await ok(n, { action: 'lock-player', playerId: '1', locked: false })).version, n.seen, 'unlocked twice: nothing written');
  refused(await send(n, { action: 'lock-player', playerId: '99', locked: true }), 404, 'gone');

  const old = n.seen;
  await ok(n, { action: 'lock-player', playerId: '1', locked: true });
  refused(await sendFrom(n, old, { action: 'remove-hold', holdId: third }), 409, 'stale', "the hold's player changed");
  refused(await sendFrom(n, old, { action: 'confirm-hold', holdId: third }), 409, 'stale');
  refused(await sendFrom(n, old, { action: 'lock-player', playerId: '1', locked: false }), 409, 'stale');
});

test('the oldest contested hold is the first to land: a release and a remove-hold turn the same one clean, even when a hold that landed later started first', async (t) => {
  const w = world(t);
  const n = await night(w);
  await ok(n, { action: 'add-player', handle: 'Sam' });
  await ok(n, { action: 'add-player', handle: 'Ada' });
  // Sam's phone holds him through a real device hash, so it can release through the player route.
  const phone = token('sam-phone');
  const made = later(-30 * MINUTE);
  w.db.raw
    .prepare("INSERT INTO draft_holds (draft_id, player_id, device_hash, how, contested, platform, created_at, seen_at) VALUES (?, 1, ?, 'join', 0, 'iPhone', ?, ?)")
    .run(n.id, await sha256Hex(`drafts-device:${n.slug}:${phone}`), made, made);
  const adaPhone = plantHold(n, '2', 'a1', false, -30);
  // Two contested holds per player. The first to land (the lower id) has the later created_at, as when a re-attach
  // that started a second later lands before one that started first.
  const samFirst = plantHold(n, '1', 'b2', true, -10);
  const samSecond = plantHold(n, '1', 'c3', true, -20);
  const adaFirst = plantHold(n, '2', 'd4', true, -10);
  const adaSecond = plantHold(n, '2', 'e5', true, -20);
  const live = (playerId: string) =>
    w.db.rows('SELECT id, contested FROM draft_holds WHERE player_id = ? AND released_at IS NULL ORDER BY id', Number(playerId)).map((row) => [String(row.id), row.contested]);

  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: w.actionId(), action: 'release' }, cookieHeader(phone));
  const released = await read<WriteAnswer>(playerRoute({ request, env: w.env, params: { slug: n.slug } }));
  assert.equal(released.status, 200, JSON.stringify(released.body).slice(0, 300));
  assert.deepEqual(
    live('1'),
    [
      [samFirst, 0],
      [samSecond, 1],
    ],
    'release: the first contested hold to land turns clean',
  );

  await ok(n, { action: 'remove-hold', holdId: adaPhone });
  assert.deepEqual(
    live('2'),
    [
      [adaFirst, 0],
      [adaSecond, 1],
    ],
    'remove-hold: the same one, by the same rule',
  );
});

test("close: in whole mode any write since the host's view is 409 stale; the close steps run, and later writes are 409 closed", async (t) => {
  const w = world(t);
  const n = await night(w);
  await ok(n, { action: 'add-player', handle: 'Sam' });
  await ok(n, { action: 'set-ballot', flightId: '1', playerId: '1', ranking: ['1'] });
  const old = n.seen;
  await ok(n, { action: 'door', op: 'shut' });
  refused(await sendFrom(n, old, { action: 'close' }), 409, 'stale');
  const closed = await ok(n, { action: 'close' });
  assert.deepEqual([closed.draft.status, closed.draft.closedAt, closed.draft.closesAt], ['closed', AT, later(24 * HOUR)], 'no slide on close');
  assert.deepEqual(one(w, 'SELECT status, door_code, door_key, door_open, changed_version FROM drafts WHERE id = ?', n.id), {
    status: 'closed',
    door_code: null,
    door_key: null,
    door_open: 0,
    changed_version: closed.version,
  });
  assert.deepEqual([w.db.rows('SELECT id FROM draft_flights').length, w.db.rows('SELECT player_id FROM draft_entries').length], [0, 0], 'flight 1 never fired');
  assert.deepEqual(detailOf(w, 'close'), {});
  refused(await send(n, { action: 'add-player', handle: 'Ada' }), 409, 'closed');
  refused(await send(n, { action: 'close' }), 409, 'closed');
});

test('delete: a draft none of whose flights fired goes with everything in it, answered 404 gone; one with a pod is 409 fired', async (t) => {
  const w = world(t);
  const n = await night(w);
  const kept = await night(w, 'other-host');
  await ok(n, { action: 'add-player', handle: 'Sam' });
  plantHold(n, '1', 'a1', false, 0);
  await ok(n, { action: 'cohost', token: token('cohost-1') });
  await ok(n, { action: 'set-ballot', flightId: '1', playerId: '1', ranking: ['1'] });
  const old = n.seen;
  await ok(n, { action: 'door', op: 'shut' });
  refused(await sendFrom(n, old, { action: 'delete' }), 409, 'stale');
  const keptBefore = w.db.rows('SELECT * FROM draft_actions WHERE draft_id = ?', kept.id);

  const body = { actionId: w.actionId(), seen: n.seen, action: 'delete' };
  refused(await post(n, body), 404, 'gone', 'the draft is gone, so its snapshot is');
  const tablesWithDraftId = ['draft_hosts', 'draft_players', 'draft_holds', 'draft_cubes', 'draft_flights', 'draft_entries', 'draft_actions'];
  assert.equal(w.db.rows('SELECT id FROM drafts WHERE id = ?', n.id).length, 0);
  for (const table of tablesWithDraftId) assert.equal(w.db.rows(`SELECT draft_id FROM ${table} WHERE draft_id = ?`, n.id).length, 0, table);
  assert.deepEqual(w.db.rows('SELECT * FROM draft_actions WHERE draft_id = ?', kept.id), keptBefore, 'the other draft is untouched');
  refused(await post(n, body), 404, 'gone', 'sent again');

  const ada = (await ok(kept, { action: 'add-player', handle: 'Ada' })).players[0].id;
  plantPod(kept, String(one(w, 'SELECT id FROM draft_cubes WHERE draft_id = ?', kept.id).id), [ada]);
  refused(await send(kept, { action: 'delete' }), 409, 'fired');
});

// ---------- the route ----------

test('the route: cross-site 403, a body that is not JSON 400 bad, no DRAFTS_DB 503 not-set-up; every answer carries X-Drafts', async (t) => {
  const w = world(t);
  const n = await night(w);
  const body = { actionId: w.actionId(), seen: n.seen, action: 'add-player', handle: 'Sam' };
  const cross = await post(n, body, n.host, { 'Sec-Fetch-Site': 'cross-site' });
  refused(cross, 403, 'cross-site');
  refused(await post(n, 'not json', n.host), 400, 'bad');
  refused(await post(n, body, n.host, { 'Content-Type': 'text/plain' }), 400, 'bad');
  const fine = await post(n, body);
  assert.deepEqual([fine.status, fine.headers.get('X-Drafts'), fine.headers.get('Cache-Control')], [200, '1', 'no-store']);
  assert.equal(cross.headers.get('X-Drafts'), '1');
  w.env.DRAFTS_DB = undefined;
  refused(await post(n, { ...body, actionId: w.actionId() }), 503, 'not-set-up');
});
