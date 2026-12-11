// Scope (DATA-AND-API.md section 6, Ids): ids are global and public, so a body can carry the id of a player, a hold,
// a host link, a Cube, a flight or a pod of another draft. Every id from a body is bound with the URL's draft. Here
// every player and host action that names an id is replayed through POST /api/drafts/:slug and /api/drafts/:slug/host
// with ids borrowed from a second draft, one id at a time, and no row of either draft changes. The home draft's own
// ids are checked to be its own, and the same actions with them land afterwards, so each refusal comes from the
// borrowed id alone.
//
// An id the action loads (a flight, pod, hold, link, Cube or player row, edit-seating's add-player included) answers
// 404 gone. An id the action only checks against what it loaded for this draft (an edit's other players and its
// Cubes, a pod action's player, repair's lists, reseat's order) is refused as any id outside that seating or pod is:
// the engine's code with `from` (409 unknown-player, unknown-cube or bad-pairs), or 400 order for reseat. A ballot's
// Cube ids that are not in the draft are dropped (section 7, ballot and set-ballot), so the last test checks they are
// dropped and never stored.
//
// Spec: docs/drafts/DATA-AND-API.md sections 2 (composite keys), 6 (Ids) and 7, and section 12 (the server-scope.test.ts row).
// Run: node --test tests/drafts/server-scope.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { onRequestPost as createRoute } from '../../functions/api/drafts/index.ts';
import type { MeView, StoredProposal, WriteAnswer } from '../../src/lib/drafts/shared.ts';
import type { Match, PodState, SeatingEdit } from '../../src/lib/drafts/types.ts';
import { HOST_KEY, LIBRARY, cookieHeader, hostHeader, jsonRequest, logLines, read, token, world, type Answer, type World } from './helpers.ts';

// ---------- drafts ----------

const CUBES = [{ libraryId: LIBRARY.arcana.id }, { libraryId: LIBRARY.bramble.id }, { libraryId: LIBRARY.cinder.id }];

/** One draft as its host page knows it: the main host's link, the door key, flight 1, its Cubes, and the version last seen. */
type Night = { w: World; slug: string; id: number; host: string; key: string; flightId: string; cubes: string[]; seen: number };

/** Every row of every table. */
type Dump = Record<string, Record<string, unknown>[]>;

const one = (w: World, sql: string, ...values: unknown[]): Record<string, unknown> => w.db.rows(sql, ...values)[0] ?? {};
const podState = (n: Night, podId: string): PodState => JSON.parse(String(one(n.w, 'SELECT state FROM draft_pods WHERE id = ?', Number(podId)).state)) as PodState;
const seatsOf = (n: Night, podId: string) => podState(n, podId).players.map((player) => player.id);
const coLink = (n: Night) => String(one(n.w, "SELECT id FROM draft_hosts WHERE draft_id = ? AND role = 'cohost' ORDER BY id", n.id).id);

/** A result a host enters, told from the side of the player named. */
const WIN = { kind: 'games', won: 2, lost: 0 };

/** The players at tables in the stored proposal, table by table. */
function seated(n: Night): string[] {
  const proposal = JSON.parse(String(one(n.w, 'SELECT proposal FROM draft_flights WHERE id = ?', Number(n.flightId)).proposal)) as StoredProposal;
  return proposal.seating.tables.flatMap((table) => table.seats);
}

/** The draft's Cubes at no pod. */
function freeCubes(n: Night): string[] {
  const running = n.w.db.rows('SELECT draft_cube_id FROM draft_pods WHERE draft_id = ?', n.id).map((row) => String(row.draft_cube_id));
  return n.cubes.filter((cube) => !running.includes(cube));
}

/** The matches of a round that have two players. */
function matchesOf(n: Night, podId: string, round: number): Match[] {
  return podState(n, podId).rounds[round - 1].matches.filter((match) => match.b !== null);
}

/** Asserts that each id names a row of `table` that belongs to draft `n`. */
function mine(n: Night, table: string, ids: string[]): void {
  for (const id of ids) {
    assert.match(id, /^[1-9][0-9]*$/, `${table}: ${id} is an id`);
    assert.equal(Number(one(n.w, `SELECT draft_id FROM ${table} WHERE id = ?`, Number(id)).draft_id), n.id, `${table} ${id} belongs to draft ${n.id}`);
  }
}

/** The rows of one draft: its drafts row and every row that names it. */
function rowsOf(w: World, draftId: number): Dump {
  const dump: Dump = w.db.dump();
  return Object.fromEntries(Object.entries(dump).map(([table, rows]) => [table, rows.filter((row) => (table === 'drafts' ? row.id : row.draft_id) === draftId)]));
}

// ---------- requests ----------

function hostPost(n: Night, body: Record<string, unknown>): Promise<Answer<WriteAnswer>> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}/host`, body, hostHeader(n.host));
  return read<WriteAnswer>(hostRoute({ request, env: n.w.env, params: { slug: n.slug } }));
}

/** A host action from the page's last view, with a fresh action id; a 200 moves the view on. */
async function send(n: Night, body: Record<string, unknown>): Promise<Answer<WriteAnswer>> {
  const res = await hostPost(n, { actionId: n.w.actionId(), seen: n.seen, ...body });
  if (res.status === 200) n.seen = res.body.version;
  return res;
}

/** send(), which must answer 200. */
async function ok(n: Night, body: Record<string, unknown>): Promise<WriteAnswer> {
  const res = await send(n, body);
  assert.equal(res.status, 200, `${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** A player action from the browser named `device` (its cookie), with a fresh action id. */
function play(n: Night, device: string, body: Record<string, unknown>): Promise<Answer<WriteAnswer>> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: n.w.actionId(), ...body }, cookieHeader(token(device)));
  return read<WriteAnswer>(playerRoute({ request, env: n.w.env, params: { slug: n.slug } }));
}

/** play(), which must answer 200; the host page sees the new version too. Answers this browser's view of itself. */
async function played(n: Night, device: string, body: Record<string, unknown>): Promise<MeView> {
  const res = await play(n, device, body);
  assert.equal(res.status, 200, `${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  assert.ok(res.body.me, `${String(body.action)}: the browser holds a player`);
  n.seen = res.body.version;
  return res.body.me;
}

/** A player who joins with the door key from the browser named after them. */
const join = (n: Night, handle: string) => played(n, handle, { action: 'join', key: n.key, handle });

/** A player a host adds, with no phone; their id. */
async function add(n: Night, handle: string): Promise<string> {
  const made = (await ok(n, { action: 'add-player', handle })).players.find((player) => player.handle === handle);
  assert.ok(made, handle);
  return made.id;
}

/** A draft made through POST /api/drafts in key mode with three Cubes, and a co-host link. */
async function night(w: World, label: string): Promise<Night> {
  const host = token(`${label}-host`);
  const request = jsonRequest('POST', '/api/drafts', { actionId: w.actionId(), hostToken: host, hostKey: HOST_KEY, cubes: CUBES });
  const res = await read<WriteAnswer>(createRoute({ request, env: w.env, params: {} }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const key = res.body.host?.door?.key;
  assert.ok(key, 'the host sees the door key');
  const slug = res.body.draft.slug;
  const n: Night = {
    w,
    slug,
    id: Number(one(w, 'SELECT id FROM drafts WHERE slug = ?', slug).id),
    host,
    key,
    flightId: res.body.flights[0].id,
    cubes: res.body.cubes.map((cube) => cube.id),
    seen: res.body.version,
  };
  await ok(n, { action: 'cohost', token: token(`${label}-co`) });
  return n;
}

/** Flight 1 fired, after setting `podCount` tables when given; the pod ids by table. */
async function fire(n: Night, podCount?: number): Promise<string[]> {
  if (podCount !== undefined) await ok(n, { action: 'set-flight', flightId: n.flightId, podCount });
  return (await ok(n, { action: 'fire', flightId: n.flightId })).pods.map((pod) => pod.id);
}

// ---------- the draft the ids come from ----------

/** The other draft and the ids every test borrows from it. */
type Other = { n: Night; players: string[]; clean: string; contested: string; link: string; cubes: string[]; flightId: string; pods: string[] };

/** The other draft: Lu and Max on phones, a second browser contesting Max, Ned and Oli added, a co-host link, three Cubes, flight 1 fired into two pods, and round 1 paired in the first. */
async function other(w: World): Promise<Other> {
  const n = await night(w, 'other');
  const lu = await join(n, 'Lu');
  const max = await join(n, 'Max');
  const tablet = await played(n, 'Max tablet', { action: 'reattach', key: n.key, playerId: max.playerId });
  assert.ok(tablet.contested, 'the second browser on Max is contested');
  const players = [lu.playerId, max.playerId, await add(n, 'Ned'), await add(n, 'Oli')];
  const pods = await fire(n, 2);
  await ok(n, { action: 'start-round', podId: pods[0], round: 1 });
  const o: Other = { n, players, clean: lu.holdId, contested: tablet.holdId, link: coLink(n), cubes: n.cubes, flightId: n.flightId, pods };
  mine(n, 'draft_players', players);
  mine(n, 'draft_holds', [o.clean, o.contested]);
  mine(n, 'draft_hosts', [o.link]);
  mine(n, 'draft_cubes', o.cubes);
  mine(n, 'draft_flights', [o.flightId]);
  mine(n, 'draft_pods', pods);
  return o;
}

/** A request that borrows one id from the other draft. */
type Case = [string, () => Promise<Answer<WriteAnswer>>];

/** What a case answered (status, error, and the engine's `from` when there is one) and the tables it changed. */
type Outcome = { note: string; answer: string; changed: string[] };

async function outcome(w: World, [note, request]: Case): Promise<Outcome> {
  const before = w.db.dump();
  const res = await request();
  const after = w.db.dump();
  const changed = Object.keys(after).filter((table) => !isDeepStrictEqual(after[table], before[table]));
  const from = res.body.from ? ` from ${res.body.from}` : '';
  return { note, answer: `${res.status} ${res.body.error ?? ''}${from}`.trim(), changed };
}

/**
 * Sends each case in order: every one answers as its `expected` says (for example '404 gone', or '409 unknown-player
 * from edit') and changes no row of either draft. All are sent before the one assert, so a failure lists every case
 * that went wrong.
 */
async function allRefused(w: World, cases: [string, () => Promise<Answer<WriteAnswer>>, string][]): Promise<void> {
  const outcomes: Outcome[] = [];
  for (const [note, request] of cases) outcomes.push(await outcome(w, [note, request]));
  assert.deepEqual(
    outcomes,
    cases.map(([note, , answer]) => ({ note, answer, changed: [] })),
    'each borrowed id is refused as the spec says and writes nothing',
  );
}

/** allRefused, where every case answers 404 gone: the ids each action loads. */
const allGone = (w: World, cases: Case[]): Promise<void> => allRefused(w, cases.map(([note, request]) => [note, request, '404 gone']));

/** Lines logged (logLines: Node's own warnings left out), and rows in the error log. */
function logged(w: World): unknown[] {
  return [...logLines(w.log), ...w.db.rows('SELECT route, code, detail FROM draft_errors')];
}

// ---------- tests ----------

test('while the flight is open: reattach, ballot, revoke, remove-cube, rename-player, remove-players, remove-hold, confirm-hold, lock-player, set-ballot, set-flight, stage and fire with an id of another draft answer 404 gone and change neither draft', async (t) => {
  const w = world(t);
  const o = await other(w);
  const a = await night(w, 'home');
  const [a1, , a3] = a.cubes;
  const sam = await join(a, 'Sam');
  const ada = await join(a, 'Ada');
  const tablet = await played(a, 'Ada tablet', { action: 'reattach', key: a.key, playerId: ada.playerId });
  const cam = await add(a, 'Cam');
  const bo = await add(a, 'Bo');
  const link = coLink(a);
  mine(a, 'draft_players', [sam.playerId, ada.playerId, cam, bo]);
  mine(a, 'draft_holds', [sam.holdId, tablet.holdId]);
  mine(a, 'draft_hosts', [link]);
  mine(a, 'draft_cubes', a.cubes);
  mine(a, 'draft_flights', [a.flightId]);
  const [lu] = o.players;
  const [b1] = o.cubes;
  const flight = (fields: Record<string, unknown>) => () => send(a, { action: 'set-flight', flightId: a.flightId, ...fields });

  await allGone(w, [
    ['reattach to a player of another draft', () => play(a, 'Cam phone', { action: 'reattach', key: a.key, playerId: lu })],
    ['ballot in a flight of another draft', () => play(a, 'Sam', { action: 'ballot', flightId: o.flightId, ranking: [a1] })],
    ['revoke a link of another draft', () => send(a, { action: 'revoke', hostId: o.link })],
    ['remove-cube', () => send(a, { action: 'remove-cube', cubeId: b1 })],
    ['rename-player', () => send(a, { action: 'rename-player', playerId: lu, handle: 'Renamed' })],
    ['remove-players', () => send(a, { action: 'remove-players', playerIds: [lu] })],
    ['remove-players with one of each draft', () => send(a, { action: 'remove-players', playerIds: [bo, lu] })],
    ['remove-hold, a clean hold', () => send(a, { action: 'remove-hold', holdId: o.clean })],
    ['remove-hold, a contested hold', () => send(a, { action: 'remove-hold', holdId: o.contested })],
    ['confirm-hold', () => send(a, { action: 'confirm-hold', holdId: o.contested })],
    ['lock-player', () => send(a, { action: 'lock-player', playerId: lu, locked: true })],
    ['set-ballot, the player', () => send(a, { action: 'set-ballot', flightId: a.flightId, playerId: lu, ranking: [a1] })],
    ['set-ballot, the flight', () => send(a, { action: 'set-ballot', flightId: o.flightId, playerId: cam, ranking: [a1] })],
    ['set-flight, the flight', () => send(a, { action: 'set-flight', flightId: o.flightId, podCount: 1 })],
    ['set-flight, a lineup Cube', flight({ lineup: [b1] })],
    ['set-flight, a locked player', flight({ locks: [{ playerId: lu, cubeId: a1 }] })],
    ["set-flight, a lock's Cube", flight({ locks: [{ playerId: sam.playerId, cubeId: b1 }] })],
    ['set-flight, the featured player', flight({ featured: { playerId: lu, cubeId: a1 } })],
    ['set-flight, the featured Cube', flight({ featured: { playerId: sam.playerId, cubeId: b1 } })],
    ['stage', () => send(a, { action: 'stage', flightId: o.flightId })],
    ['fire', () => send(a, { action: 'fire', flightId: o.flightId })],
  ]);

  // The same actions with the home draft's own ids land.
  await played(a, 'Sam', { action: 'ballot', flightId: a.flightId, ranking: [a1] });
  await played(a, 'Cam phone', { action: 'reattach', key: a.key, playerId: cam });
  await ok(a, { action: 'rename-player', playerId: cam, handle: 'Cammy' });
  await ok(a, { action: 'lock-player', playerId: cam, locked: true });
  await ok(a, { action: 'set-ballot', flightId: a.flightId, playerId: cam, ranking: [a1] });
  await ok(a, { action: 'confirm-hold', holdId: tablet.holdId });
  await ok(a, { action: 'remove-hold', holdId: tablet.holdId });
  await ok(a, { action: 'revoke', hostId: link });
  await ok(a, { action: 'remove-cube', cubeId: a3 });
  await ok(a, { action: 'remove-players', playerIds: [bo] });
  await ok(a, { action: 'set-flight', flightId: a.flightId, lineup: [a1], locks: [{ playerId: sam.playerId, cubeId: a1 }], featured: { playerId: ada.playerId, cubeId: a1 } });
  await ok(a, { action: 'stage', flightId: a.flightId });
  await ok(a, { action: 'fire', flightId: a.flightId });
  assert.deepEqual(logged(w), [], 'nothing logged');
});

test('while the flight is staged: unstage, edit-seating and fire naming a flight of another draft answer 404 gone and change neither draft', async (t) => {
  const w = world(t);
  const o = await other(w);
  const a = await night(w, 'home');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await add(a, handle);
  await ok(a, { action: 'stage', flightId: a.flightId });
  const [x, y] = seated(a);
  mine(a, 'draft_players', [x, y]);

  await allGone(w, [
    ['unstage', () => send(a, { action: 'unstage', flightId: o.flightId })],
    ['edit-seating', () => send(a, { action: 'edit-seating', flightId: o.flightId, edit: { kind: 'swap', a: x, b: y } })],
    ['fire', () => send(a, { action: 'fire', flightId: o.flightId })],
  ]);

  await ok(a, { action: 'edit-seating', flightId: a.flightId, edit: { kind: 'swap', a: x, b: y } });
  await ok(a, { action: 'unstage', flightId: a.flightId });
  await ok(a, { action: 'stage', flightId: a.flightId });
  await ok(a, { action: 'fire', flightId: a.flightId });
  assert.deepEqual(logged(w), [], 'nothing logged');
});

test('edit-seating adding a player of another draft as a walk-up answers 404 gone, and the stored seating never names that player', async (t) => {
  const w = world(t);
  const o = await other(w);
  const a = await night(w, 'home');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await add(a, handle);
  await ok(a, { action: 'stage', flightId: a.flightId });
  const [lu] = o.players;

  await allGone(w, [
    ['edit-seating, add-player', () => send(a, { action: 'edit-seating', flightId: a.flightId, edit: { kind: 'add-player', playerId: lu } })],
    ['edit-seating, add-player of an id no draft has', () => send(a, { action: 'edit-seating', flightId: a.flightId, edit: { kind: 'add-player', playerId: '999999' } })],
  ]);

  // A walk-up of this draft, entered after the staging, is added the same way.
  const eve = await add(a, 'Eve');
  mine(a, 'draft_players', [eve]);
  await ok(a, { action: 'edit-seating', flightId: a.flightId, edit: { kind: 'add-player', playerId: eve } });
  const proposal = JSON.parse(String(one(w, 'SELECT proposal FROM draft_flights WHERE id = ?', Number(a.flightId)).proposal)) as StoredProposal;
  assert.deepEqual(proposal.seating.unseated, [eve], 'the seating names only players of this draft');
  assert.deepEqual(logged(w), [], 'nothing logged');
});

test('edit-seating whose edit moves, swaps or removes a player of another draft, or names its Cube, is refused as an id outside the seating (409 from edit) and changes neither draft', async (t) => {
  const w = world(t);
  const o = await other(w);
  const a = await night(w, 'home');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await add(a, handle);
  await ok(a, { action: 'stage', flightId: a.flightId });
  const [x, y] = seated(a);
  mine(a, 'draft_players', [x, y]);
  const [lu] = o.players;
  const [b1] = o.cubes;
  // Section 6 (Ids): these ids are only checked against the stored seating and the draft's Cubes, so editSeating
  // refuses them as it refuses any id outside them.
  const edits: [string, SeatingEdit, string][] = [
    ['remove-player', { kind: 'remove-player', playerId: lu }, '409 unknown-player from edit'],
    ['seat', { kind: 'seat', playerId: lu, table: 1 }, '409 unknown-player from edit'],
    ['unseat', { kind: 'unseat', playerId: lu }, '409 unknown-player from edit'],
    ['swap', { kind: 'swap', a: x, b: lu }, '409 unknown-player from edit'],
    ['set-cube', { kind: 'set-cube', table: 1, cubeId: b1 }, '409 unknown-cube from edit'],
    ['add-table', { kind: 'add-table', cubeId: b1 }, '409 unknown-cube from edit'],
  ];
  await allRefused(
    w,
    edits.map(([note, edit, answer]) => [`edit-seating, ${note}`, () => send(a, { action: 'edit-seating', flightId: a.flightId, edit }), answer]),
  );

  await ok(a, { action: 'edit-seating', flightId: a.flightId, edit: { kind: 'swap', a: x, b: y } });
  await ok(a, { action: 'fire', flightId: a.flightId });
  assert.deepEqual(logged(w), [], 'nothing logged');
});

test('before round 1: start-round, set-rounds, reseat, remove-from-pod, add-late, move-to-pod and set-pod-cube naming a pod of another draft, add-late its player, or set-pod-cube its Cube answer 404 gone and change neither draft', async (t) => {
  const w = world(t);
  const o = await other(w);
  const a = await night(w, 'home');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo', 'Di']) await add(a, handle);
  const [p1, p2] = await fire(a, 2);
  const eve = await add(a, 'Eve');
  const [free] = freeCubes(a);
  const order = seatsOf(a, p1);
  const [x] = order;
  mine(a, 'draft_pods', [p1, p2]);
  mine(a, 'draft_players', [...order, eve]);
  mine(a, 'draft_cubes', [free]);
  const [lu] = o.players;
  const [, q2] = o.pods;
  const [b1] = o.cubes;

  await allGone(w, [
    ['start-round', () => send(a, { action: 'start-round', podId: q2, round: 1 })],
    ['set-rounds', () => send(a, { action: 'set-rounds', podId: q2, rounds: 2 })],
    ['reseat', () => send(a, { action: 'reseat', podId: q2, order })],
    ['remove-from-pod', () => send(a, { action: 'remove-from-pod', podId: q2, playerId: x })],
    ['add-late, the pod', () => send(a, { action: 'add-late', podId: q2, playerId: eve })],
    ['add-late, the player', () => send(a, { action: 'add-late', podId: p1, playerId: lu })],
    ['move-to-pod, the pod', () => send(a, { action: 'move-to-pod', podId: q2, toPodId: p2, playerId: x })],
    ['move-to-pod, the pod to move to', () => send(a, { action: 'move-to-pod', podId: p1, toPodId: q2, playerId: x })],
    ['set-pod-cube, the pod', () => send(a, { action: 'set-pod-cube', podId: q2, cubeId: free })],
    ['set-pod-cube, the Cube', () => send(a, { action: 'set-pod-cube', podId: p1, cubeId: b1 })],
  ]);

  await ok(a, { action: 'set-rounds', podId: p1, rounds: 2 });
  await ok(a, { action: 'reseat', podId: p1, order: [...order].reverse() });
  await ok(a, { action: 'set-pod-cube', podId: p1, cubeId: free });
  await ok(a, { action: 'add-late', podId: p1, playerId: eve });
  await ok(a, { action: 'move-to-pod', podId: p1, toPodId: p2, playerId: x });
  await ok(a, { action: 'remove-from-pod', podId: p2, playerId: x });
  await ok(a, { action: 'start-round', podId: p1, round: 1 });
  assert.deepEqual(logged(w), [], 'nothing logged');
});

test('in play: report, a player drop, timer, set-result, drop, reinstate, repair, undo-round, finish-pod and reopen-pod naming a pod of another draft answer 404 gone and change neither draft', async (t) => {
  const w = world(t);
  const o = await other(w);
  const a = await night(w, 'home');
  const sam = (await join(a, 'Sam')).playerId;
  const ada = (await join(a, 'Ada')).playerId;
  const cam = await add(a, 'Cam');
  await add(a, 'Bo');
  const [p] = await fire(a);
  await ok(a, { action: 'start-round', podId: p, round: 1, startTimer: true });
  const rest = matchesOf(a, p, 1).find((match) => match.a !== sam && match.b !== sam);
  assert.ok(rest, 'a match without Sam');
  mine(a, 'draft_pods', [p]);
  mine(a, 'draft_players', [sam, ada, cam]);
  const [q1] = o.pods;

  await allGone(w, [
    ['report', () => play(a, 'Sam', { action: 'report', podId: q1, round: 1, result: { kind: 'win' } })],
    ['a player drop', () => play(a, 'Ada', { action: 'drop', podId: q1 })],
    ['timer', () => send(a, { action: 'timer', podId: q1, round: 1, op: 'pause' })],
    ['set-result', () => send(a, { action: 'set-result', podId: q1, round: 1, playerId: rest.a, result: WIN })],
    ['drop', () => send(a, { action: 'drop', podId: q1, playerId: cam })],
    ['reinstate', () => send(a, { action: 'reinstate', podId: q1, playerId: cam })],
    ['repair', () => send(a, { action: 'repair', podId: q1, round: 1, reopen: [rest.a] })],
    ['undo-round', () => send(a, { action: 'undo-round', podId: q1, round: 1 })],
  ]);

  await ok(a, { action: 'timer', podId: p, round: 1, op: 'pause' });
  await played(a, 'Sam', { action: 'report', podId: p, round: 1, result: { kind: 'win' } });
  await ok(a, { action: 'set-result', podId: p, round: 1, playerId: rest.a, result: WIN });
  await ok(a, { action: 'drop', podId: p, playerId: cam });
  await ok(a, { action: 'reinstate', podId: p, playerId: cam });
  await played(a, 'Ada', { action: 'drop', podId: p });

  await allGone(w, [['finish-pod', () => send(a, { action: 'finish-pod', podId: q1 })]]);
  await ok(a, { action: 'finish-pod', podId: p });
  await allGone(w, [['reopen-pod', () => send(a, { action: 'reopen-pod', podId: q1 })]]);
  await ok(a, { action: 'reopen-pod', podId: p });
  assert.deepEqual(logged(w), [], 'nothing logged');
});

test("pod actions naming a player of another draft (remove-from-pod, move-to-pod, reseat's order, set-result, drop, reinstate, and repair's reopen, pullIn and pairs) are refused as a player outside the pod (409 from pod, or 400 order) and change neither draft", async (t) => {
  const w = world(t);
  const o = await other(w);
  // Before round 1, two pods.
  const a = await night(w, 'home');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo', 'Di']) await add(a, handle);
  const [p1, p2] = await fire(a, 2);
  const order = seatsOf(a, p1);
  // In round 1, one pod.
  const c = await night(w, 'third');
  for (const handle of ['Eve', 'Fay', 'Gus', 'Hal']) await add(c, handle);
  const [p] = await fire(c);
  await ok(c, { action: 'start-round', podId: p, round: 1 });
  const [m1, m2] = matchesOf(c, p, 1);
  assert.ok(m1.b && m2.b, 'two matches');
  mine(a, 'draft_pods', [p1, p2]);
  mine(a, 'draft_players', order);
  mine(c, 'draft_pods', [p]);
  mine(c, 'draft_players', [m1.a, m1.b, m2.a]);
  const [lu] = o.players;

  // Section 6 (Ids): the engine checks these players against the pod it was handed, and reseat's order against the
  // pod's players, so each is refused as any player outside the pod is.
  await allRefused(w, [
    ['remove-from-pod', () => send(a, { action: 'remove-from-pod', podId: p1, playerId: lu }), '409 unknown-player from pod'],
    ['move-to-pod', () => send(a, { action: 'move-to-pod', podId: p1, toPodId: p2, playerId: lu }), '409 unknown-player from pod'],
    ['reseat, a player in the order', () => send(a, { action: 'reseat', podId: p1, order: [...order.slice(1), lu] }), '400 order'],
    ['set-result', () => send(c, { action: 'set-result', podId: p, round: 1, playerId: lu, result: WIN }), '409 unknown-player from pod'],
    ['drop', () => send(c, { action: 'drop', podId: p, playerId: lu }), '409 unknown-player from pod'],
    ['reinstate', () => send(c, { action: 'reinstate', podId: p, playerId: lu }), '409 unknown-player from pod'],
    ['repair, reopen', () => send(c, { action: 'repair', podId: p, round: 1, reopen: [lu] }), '409 unknown-player from pod'],
    ['repair, pullIn', () => send(c, { action: 'repair', podId: p, round: 1, pullIn: [lu] }), '409 unknown-player from pod'],
    [
      'repair, pairs',
      () =>
        send(c, {
          action: 'repair',
          podId: p,
          round: 1,
          reopen: [m1.a],
          pairs: [
            [m1.a, lu],
            [m1.b, null],
          ],
        }),
      '409 bad-pairs from pod',
    ],
  ]);

  const [x] = order;
  await ok(a, { action: 'move-to-pod', podId: p1, toPodId: p2, playerId: x });
  await ok(a, { action: 'reseat', podId: p1, order: [...seatsOf(a, p1)].reverse() });
  await ok(a, { action: 'remove-from-pod', podId: p2, playerId: x });
  await ok(c, { action: 'drop', podId: p, playerId: m2.a });
  await ok(c, { action: 'reinstate', podId: p, playerId: m2.a });
  await ok(c, { action: 'set-result', podId: p, round: 1, playerId: m1.a, result: WIN });
  assert.deepEqual(logged(w), [], 'nothing logged');
});

test('a ballot or set-ballot ranking or avoiding Cubes of another draft lands with those ids dropped, as the ballot rule says, stores none of them, and changes no row of the other draft', async (t) => {
  const w = world(t);
  const o = await other(w);
  const a = await night(w, 'home');
  const [a1, a2] = a.cubes;
  const [b1, b2, b3] = o.cubes;
  const sam = (await join(a, 'Sam')).playerId;
  const cam = await add(a, 'Cam');
  const theirs = rowsOf(w, o.n.id);
  const ballot = (playerId: string) => {
    const row = one(w, 'SELECT ranking, avoid FROM draft_entries WHERE player_id = ?', Number(playerId));
    return { ranking: JSON.parse(String(row.ranking)) as unknown, avoid: JSON.parse(String(row.avoid ?? '[]')) as unknown };
  };

  const me = await played(a, 'Sam', { action: 'ballot', flightId: a.flightId, ranking: [b1, a1, b2], avoid: [b3] });
  assert.deepEqual(ballot(sam), { ranking: [a1], avoid: [] });
  assert.deepEqual(me.entries[0].ballot?.ranking, [a1], 'the player sees the cleaned ballot');
  await ok(a, { action: 'set-ballot', flightId: a.flightId, playerId: cam, ranking: [b2, a2], avoid: [b1] });
  assert.deepEqual(ballot(cam), { ranking: [a2], avoid: [] });
  assert.deepEqual(rowsOf(w, o.n.id), theirs, 'no row of the other draft changed');
  assert.deepEqual(logged(w), [], 'nothing logged');
});
