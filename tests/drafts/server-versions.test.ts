// Versions, modes and stamps under races (DATA-AND-API.md section 5), through POST /api/drafts/:slug and
// /api/drafts/:slug/host. For every action kind, a rival write to each scope in its read set lands between the action's
// load and its batch (withRival on the load), and the action answers as its mode says: `seen` and `whole` give 409
// stale with a fresh snapshot, `fresh` decides again once (then 503 busy for a player, 409 stale for a host), `timer`
// gives 409 timer; a refused action writes nothing, and a rival in a scope the action did not read never refuses it.
// Then the named cases of the section 12 row: held values, joins at once, two hosts on the overrides, set-ballot, a
// late undo-round, the stale flag after edit-seating, repeated action ids, round 2 twice, a disputed match, busy, the
// timer, the lifetime of a draft and its fix window, and set-pod-cube against a close, another pod and a removed Cube.
//
// Every action kind of section 7, its mode and its read set ("held": found by the load and held by a held line):
//
//   action           route   mode            read set
//   join             player  fresh           none; held: flight 1's status
//   reattach         player  fresh           none
//   release          player  fresh           none
//   rename           player  fresh           none
//   leave            player  fresh           none
//   ballot           player  fresh           none
//   report           player  fresh           the pod
//   drop             player  fresh           the pod
//   settings         host    seen            the draft
//   door             host    seen            the draft
//   cohost           host    fresh           none
//   revoke           host    seen            the draft
//   close            host    whole           the draft's version
//   delete           host    whole           the draft's version
//   add-cube         host    fresh           none; held: flight 1's status
//   remove-cube      host    seen            the draft; held: flight 1's input and proposal
//   add-player       host    fresh           none; held: flight 1's status
//   rename-player    host    seen, fix       the player
//   remove-players   host    fresh           none
//   remove-hold      host    seen            held: the hold's player
//   confirm-hold     host    seen            held: the hold's player
//   lock-player      host    seen            the player
//   set-ballot       host    seen            the player's entry
//   set-flight       host    seen            the flight's overrides
//   stage            host    seen            the flight's proposal
//   unstage          host    seen            the flight's proposal
//   edit-seating     host    seen            the flight's proposal
//   fire             host    seen            the flight's input and proposal
//   start-round      host    fresh           the pod
//   timer            host    timer           the pod's four timer columns
//   set-result       host    seen, fix       the pod
//   drop             host    seen            the pod
//   reinstate        host    seen            the pod
//   add-late         host    seen            the pod
//   remove-from-pod  host    seen            the pod
//   move-to-pod      host    seen            both pods
//   set-pod-cube     host    seen, fix       the pod; decided live, every pod of its flight (the flight pods line)
//   undo-round       host    seen            the pod
//   repair           host    seen            the pod
//   set-rounds       host    seen            the pod
//   finish-pod       host    seen, fix       the pod
//   reopen-pod       host    seen, fix       the pod
//   reseat           host    seen            the pod
//   rescue           host    fresh           none
//
// Spec: docs/drafts/DATA-AND-API.md sections 2, 5, 6 and 7, and section 12 (the server-versions.test.ts row).
// Run: node --test tests/drafts/server-versions.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { onRequestPost as createRoute } from '../../functions/api/drafts/index.ts';
import { POLL, type StoredProposal, type WriteAnswer } from '../../src/lib/drafts/shared.ts';
import type { Match, PodState, ResultInput, SeatingEdit } from '../../src/lib/drafts/types.ts';
import { cleanUp } from '../../src/server/drafts/cleanup.ts';
import type { D1Statement } from '../../src/server/where-we-play/env.ts';
import { HOST_KEY, LIBRARY, NOW, cookieHeader, hostHeader, jsonRequest, logLines, read, refused, token, withRival, world, type Answer, type World } from './helpers.ts';

// ---------- the parts every test uses ----------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ARCANA = { libraryId: LIBRARY.arcana.id };
const BRAMBLE = { libraryId: LIBRARY.bramble.id };
const CINDER = { libraryId: LIBRARY.cinder.id };
const LANTERN = { libraryId: LIBRARY.lantern.id };
const THICKET = { libraryId: LIBRARY.thicket.id };

/** A write's load batch, and its read-back after a failed batch: each reads this action id's row (section 5, steps 2 and 7). */
const LOAD = /FROM draft_actions WHERE .*action_key = \?/s;

/** Host results told from side a, each different from the one before, so every rival result changes the pod. */
const RESULTS: ResultInput[] = [
  { kind: 'games', won: 2, lost: 0 },
  { kind: 'games', won: 2, lost: 1 },
  { kind: 'games', won: 1, lost: 2 },
  { kind: 'games', won: 0, lost: 2 },
];
const resultAt = (i: number): ResultInput => RESULTS[i % RESULTS.length];

/** One draft as its pages know it: the main host's link, a co-host's link (the second host phone that sends rival writes), the door, flight 1, its Cubes, and the version the host page last saw. */
type Night = { w: World; slug: string; id: number; host: string; co: string; key: string; code: string; flightId: string; cubes: string[]; seen: number };

/** Every row of every table. */
type Dump = Record<string, Record<string, unknown>[]>;

const one = (w: World, sql: string, ...values: unknown[]): Record<string, unknown> => w.db.rows(sql, ...values)[0] ?? {};
const version = (n: Night) => Number(one(n.w, 'SELECT version FROM drafts WHERE id = ?', n.id).version);
const flightRow = (n: Night) =>
  one(n.w, 'SELECT status, proposal_stale, changed_version, proposal_version, overrides_version, pod_count, lineup, featured FROM draft_flights WHERE id = ?', Number(n.flightId));
const proposalOf = (n: Night): StoredProposal => JSON.parse(String(one(n.w, 'SELECT proposal FROM draft_flights WHERE id = ?', Number(n.flightId)).proposal)) as StoredProposal;
const podState = (n: Night, podId: string): PodState => JSON.parse(String(one(n.w, 'SELECT state FROM draft_pods WHERE id = ?', Number(podId)).state)) as PodState;
const cubeAt = (n: Night, podId: string) => String(one(n.w, 'SELECT draft_cube_id FROM draft_pods WHERE id = ?', Number(podId)).draft_cube_id);
const seatsOf = (n: Night, podId: string) => podState(n, podId).players.map((player) => player.id);
const entered = (n: Night) => n.w.db.rows('SELECT player_id FROM draft_entries WHERE draft_id = ? ORDER BY player_id', n.id).map((row) => String(row.player_id));
const handles = (n: Night) => n.w.db.rows('SELECT handle FROM draft_players WHERE draft_id = ? ORDER BY id', n.id).map((row) => row.handle);

/** The matches of a round that have two players (the bye left out). */
function matchesOf(n: Night, podId: string, round: number): Match[] {
  return podState(n, podId).rounds[round - 1].matches.filter((match) => match.b !== null);
}

/** The draft's Cubes at no pod. */
function freeCubes(n: Night): string[] {
  const running = n.w.db.rows('SELECT draft_cube_id FROM draft_pods WHERE draft_id = ?', n.id).map((row) => String(row.draft_cube_id));
  return n.cubes.filter((cube) => !running.includes(cube));
}

/** base_version and version_after of this draft's newest action row of `kind`: the version it was decided on, and the version it made. */
function decided(n: Night, kind: string): [number, number] {
  const row = one(n.w, 'SELECT base_version, version_after FROM draft_actions WHERE draft_id = ? AND kind = ? ORDER BY id DESC', n.id, kind);
  return [Number(row.base_version), Number(row.version_after)];
}

// ---------- requests ----------

function hostPost(n: Night, body: Record<string, unknown>, link: string | null = n.host): Promise<Answer<WriteAnswer>> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}/host`, body, hostHeader(link));
  return read<WriteAnswer>(hostRoute({ request, env: n.w.env, params: { slug: n.slug } }));
}

/** A host action sent from the view at `seen`, with a fresh action id. */
const sendFrom = (n: Night, seen: number, body: Record<string, unknown>, link: string | null = n.host) => hostPost(n, { actionId: n.w.actionId(), seen, ...body }, link);

/** A host action from the page's last view; a 200 moves the view on. */
async function send(n: Night, body: Record<string, unknown>, link: string | null = n.host): Promise<Answer<WriteAnswer>> {
  const res = await sendFrom(n, n.seen, body, link);
  if (res.status === 200) n.seen = res.body.version;
  return res;
}

/** send(), which must answer 200. */
async function ok(n: Night, body: Record<string, unknown>, link: string | null = n.host): Promise<WriteAnswer> {
  const res = await send(n, body, link);
  assert.equal(res.status, 200, `${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

function playerPost(n: Night, device: string, body: Record<string, unknown>): Promise<Answer<WriteAnswer>> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, body, cookieHeader(token(device)));
  return read<WriteAnswer>(playerRoute({ request, env: n.w.env, params: { slug: n.slug } }));
}

/** A player action from the browser named `device` (its cookie), with a fresh action id. */
const play = (n: Night, device: string, body: Record<string, unknown>) => playerPost(n, device, { actionId: n.w.actionId(), ...body });

/** play(), which must answer 200; the host page sees the new version too. */
async function played(n: Night, device: string, body: Record<string, unknown>): Promise<WriteAnswer> {
  const res = await play(n, device, body);
  assert.equal(res.status, 200, `${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  n.seen = res.body.version;
  return res.body;
}

/** A player who joins with the door key from the browser named after them; their id. */
async function join(n: Night, handle: string): Promise<string> {
  const me = (await played(n, handle, { action: 'join', key: n.key, handle })).me;
  assert.ok(me, `${handle} joined`);
  return me.playerId;
}

/** A player a host adds, with no phone; their id. */
async function add(n: Night, handle: string): Promise<string> {
  const made = (await ok(n, { action: 'add-player', handle })).players.find((player) => player.handle === handle);
  assert.ok(made, handle);
  return made.id;
}

/** A draft made through POST /api/drafts in key mode with `cubes`, and a co-host link for the second host phone. */
async function night(w: World, label: string, cubes: { libraryId: string }[] = [ARCANA, BRAMBLE]): Promise<Night> {
  const host = token(`${label}-host`);
  const request = jsonRequest('POST', '/api/drafts', { actionId: w.actionId(), hostToken: host, hostKey: HOST_KEY, cubes });
  const res = await read<WriteAnswer>(createRoute({ request, env: w.env, params: {} }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const door = res.body.host?.door;
  assert.ok(door?.key && door.code, 'the host sees the door');
  const slug = res.body.draft.slug;
  const n: Night = {
    w,
    slug,
    id: Number(one(w, 'SELECT id FROM drafts WHERE slug = ?', slug).id),
    host,
    co: token(`${label}-co`),
    key: door.key,
    code: door.code,
    flightId: res.body.flights[0].id,
    cubes: res.body.cubes.map((cube) => cube.id),
    seen: res.body.version,
  };
  await ok(n, { action: 'cohost', token: n.co, label: 'Second phone' });
  return n;
}

/** Flight 1 fired from open, after setting `podCount` tables when given; the pod ids by table. */
async function fire(n: Night, podCount?: number): Promise<string[]> {
  if (podCount !== undefined) await ok(n, { action: 'set-flight', flightId: n.flightId, podCount });
  return (await ok(n, { action: 'fire', flightId: n.flightId })).pods.map((pod) => pod.id);
}

/** An edit that swaps the first two seated players of the stored proposal: always a change. */
function swap(n: Night): SeatingEdit {
  const seats = proposalOf(n).seating.tables.flatMap((table) => table.seats);
  return { kind: 'swap', a: seats[0], b: seats[1] };
}

// ---------- races ----------

/** A rival host write from the second host phone (the co-host link unless `link` says), sent from the newest version. It must land. */
async function rivalHost(n: Night, body: Record<string, unknown>, link: string = n.co): Promise<WriteAnswer> {
  const res = await hostPost(n, { actionId: n.w.actionId(), seen: version(n), ...body }, link);
  assert.equal(res.status, 200, `rival ${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** A rival player write from `device`. It must land. */
async function rivalPlay(n: Night, device: string, body: Record<string, unknown>): Promise<WriteAnswer> {
  const res = await play(n, device, body);
  assert.equal(res.status, 200, `rival ${String(body.action)}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** What a raced action answered, and every table as the last rival left it. */
type Raced = { answer: Answer<WriteAnswer>; left: Dump };

/**
 * Sends `action` with `rival` landing right after its load, before its batch; with `times` 2 the rival lands again
 * right after the read-back of the first failed batch, before the second batch. The rival gets its count.
 */
async function race(w: World, rival: (count: number) => unknown, action: () => Promise<Answer<WriteAnswer>>, times = 1): Promise<Raced> {
  let left: Dump = {};
  const db = withRival(
    w.db,
    LOAD,
    async (count) => {
      await rival(count);
      left = w.db.dump();
    },
    times,
  );
  w.env.DRAFTS_DB = db;
  try {
    const answer = await action();
    if (db.rival.error) throw db.rival.error;
    assert.equal(db.rival.ran, times, 'the rival landed between the load and the batch');
    return { answer, left };
  } finally {
    w.env.DRAFTS_DB = w.db;
  }
}

/**
 * The same database, where each write's load waits until `count` loads have run: `count` writes sent at once are all
 * decided from the same version before any of their batches lands.
 */
function together<T extends { prepare(sql: string): D1Statement; batch(statements: D1Statement[]): Promise<unknown[]> }>(db: T, count: number): T {
  let loads = 0;
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const inner = new WeakMap<object, D1Statement>();
  const loading = new WeakSet<object>();
  const wrap = (statement: D1Statement, load: boolean): D1Statement => {
    const outer: D1Statement = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values), load),
      first: <R>() => statement.first<R>(),
      all: <R>() => statement.all<R>(),
      run: () => statement.run(),
    };
    inner.set(outer, statement);
    if (load) loading.add(outer);
    return outer;
  };
  return {
    ...db,
    prepare: (sql: string) => wrap(db.prepare(sql), LOAD.test(sql)),
    batch: async (statements: D1Statement[]) => {
      const answers = await db.batch(statements.map((s) => inner.get(s) ?? s));
      if (statements.some((s) => loading.has(s)) && loads < count) {
        loads += 1;
        if (loads === count) open();
        await gate;
      }
      return answers;
    },
  } as T;
}

/** 409 `code` (stale unless named) with the fresh snapshot, and nothing of the action written: every table as the rival left it. */
function refusedAfter(n: Night, got: Raced, note: string, code = 'stale'): void {
  refused(got.answer, 409, code, note);
  assert.equal(got.answer.body.snapshot?.version, version(n), `${note}: the snapshot is fresh`);
  assert.deepEqual(n.w.db.dump(), got.left, `${note}: nothing of it is written`);
}

/** Landed, decided once on the load before the rival: it compared nothing the rival changed. */
function landedOnce(n: Night, got: Raced, kind: string, before: number, note: string): void {
  assert.equal(got.answer.status, 200, `${note}: ${JSON.stringify(got.answer.body).slice(0, 300)}`);
  assert.deepEqual(decided(n, kind), [before, before + 2], `${note}: decided once, on the version before the rival`);
}

/** Landed, decided again on the read-back after the rival (a fresh action whose compared or held value moved). */
function landedAgain(n: Night, got: Raced, kind: string, before: number, note: string): void {
  assert.equal(got.answer.status, 200, `${note}: ${JSON.stringify(got.answer.body).slice(0, 300)}`);
  assert.deepEqual(decided(n, kind), [before + 1, before + 2], `${note}: decided again, on the version the rival made`);
}

/** Write loads since the meter was last reset: one per write, plus one read-back for each batch that failed. */
const loads = (w: World) => w.db.meter.sql.filter((sql) => LOAD.test(sql)).length;

/** Lines logged (logLines: Node's own warnings left out), and rows in the error log. */
function logged(w: World): unknown[] {
  return [...logLines(w.log), ...w.db.rows('SELECT route, code, detail FROM draft_errors')];
}

// ---------- seen: the draft, the player, the entry, the overrides ----------

test('seen on the draft stamp: settings, door and revoke meet a co-host write to the draft between load and batch with 409 stale and a fresh snapshot, and write nothing; a join, which stamps no draft scope, does not refuse them', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const spare = (await ok(n, { action: 'cohost', token: token('spare-link') })).host?.links.at(-1)?.id;
  assert.ok(spare);
  // The door shuts last, so the joins sent as rivals before it still get in.
  const bodies = [
    { action: 'settings', title: 'Late Cube' },
    { action: 'revoke', hostId: spare },
    { action: 'door', op: 'shut' },
  ];
  for (const [i, body] of bodies.entries()) {
    const v = version(n);
    const got = await race(
      w,
      () => rivalHost(n, { action: 'settings', roundMinutes: 41 + i }),
      () => sendFrom(n, v, body),
    );
    refusedAfter(n, got, body.action);
    assert.equal(got.answer.body.snapshot?.draft.roundMinutes, 41 + i, `${body.action}: the snapshot holds the rival write`);
    assert.ok(got.answer.body.snapshot?.host, `${body.action}: the host part comes with it`);
  }
  for (const [i, body] of bodies.entries()) {
    const v = version(n);
    const got = await race(
      w,
      () => rivalPlay(n, `Guest ${i}`, { action: 'join', key: n.key, handle: `Guest ${i}` }),
      () => sendFrom(n, v, body),
    );
    assert.equal(got.answer.status, 200, `${body.action} after a join: ${JSON.stringify(got.answer.body).slice(0, 300)}`);
  }
  assert.deepEqual(one(w, 'SELECT title, door_open FROM drafts WHERE id = ?', n.id), { title: 'Late Cube', door_open: 0 });
});

test('whole: close and delete compare the draft version, so a join between load and batch, which stamps nothing they read, is 409 stale; the draft stays live and whole', async (t) => {
  const w = world(t);
  for (const kind of ['close', 'delete']) {
    const n = await night(w, kind);
    await join(n, 'Sam');
    const v = version(n);
    const got = await race(
      w,
      () => rivalPlay(n, 'Ada', { action: 'join', key: n.key, handle: 'Ada' }),
      () => sendFrom(n, v, { action: kind }),
    );
    refusedAfter(n, got, kind);
    assert.equal(got.answer.body.snapshot?.draft.status, 'live', kind);
    assert.deepEqual(handles(n), ['Sam', 'Ada'], kind);
  }
});

test("seen on the player stamp: rename-player and lock-player, and remove-hold and confirm-hold through the held player, meet the player's own write between load and batch with 409 stale; another player's write does not refuse them", async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const sam = await join(n, 'Sam');
  await join(n, 'Ada');
  // A second browser re-attaches to Sam while his phone holds him: a contested hold.
  const tablet = (await played(n, 'Sam tablet', { action: 'reattach', key: n.key, playerId: sam })).me;
  assert.ok(tablet?.contested, 'the second hold is contested');
  const bodies = [
    { action: 'rename-player', playerId: sam, handle: 'Samuel' },
    { action: 'lock-player', playerId: sam, locked: true },
    { action: 'remove-hold', holdId: tablet.holdId },
    { action: 'confirm-hold', holdId: tablet.holdId },
  ];
  for (const [i, body] of bodies.entries()) {
    const v = version(n);
    const got = await race(
      w,
      () => rivalPlay(n, 'Sam', { action: 'rename', handle: `Sam ${'ABCD'[i]}` }),
      () => sendFrom(n, v, body),
    );
    refusedAfter(n, got, body.action);
    assert.equal(handles(n)[0], `Sam ${'ABCD'[i]}`, `${body.action}: the player's own rename stands`);
  }
  // Sent from a view older than the player's own change, with no race: the held stamp is above seen, so the
  // refusal comes at once, on the load, with no batch tried.
  const old = version(n);
  await rivalPlay(n, 'Sam', { action: 'rename', handle: 'Sam E' });
  for (const body of [bodies[2], bodies[3]]) {
    w.db.meter.reset();
    refused(await sendFrom(n, old, body), 409, 'stale', `${body.action} from an older view`);
    assert.equal(loads(w), 1, `${body.action}: refused on the load`);
  }
  assert.equal(one(w, 'SELECT contested FROM draft_holds WHERE id = ?', Number(tablet.holdId)).contested, 1, 'still contested');
  // Another player's write refuses none of them; remove-hold goes last, after confirm-hold has used the hold.
  for (const [i, body] of [bodies[0], bodies[1], bodies[3], bodies[2]].entries()) {
    const v = version(n);
    const got = await race(
      w,
      () => rivalPlay(n, 'Ada', { action: 'rename', handle: `Ada ${'ABCD'[i]}` }),
      () => sendFrom(n, v, body),
    );
    assert.equal(got.answer.status, 200, `${body.action} after another player's rename: ${JSON.stringify(got.answer.body).slice(0, 300)}`);
  }
  assert.deepEqual(one(w, 'SELECT handle, locked FROM draft_players WHERE id = ?', Number(sam)), { handle: 'Samuel', locked: 1 });
  assert.deepEqual(one(w, 'SELECT contested, released_by FROM draft_holds WHERE id = ?', Number(tablet.holdId)), { contested: 0, released_by: 'host' }, 'confirmed, then removed');
});

test("seen on the entry stamp: set-ballot meets the player's own ballot between load and batch with 409 stale and leaves it; another player's ballot does not refuse it", async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const [a, b] = n.cubes;
  const sam = await join(n, 'Sam');
  const ada = await join(n, 'Ada');
  const ballot = (playerId: string) => one(w, 'SELECT ranking, entered_by FROM draft_entries WHERE player_id = ?', Number(playerId));
  let v = version(n);
  let got = await race(
    w,
    () => rivalPlay(n, 'Sam', { action: 'ballot', flightId: n.flightId, ranking: [b] }),
    () => sendFrom(n, v, { action: 'set-ballot', flightId: n.flightId, playerId: sam, ranking: [a] }),
  );
  refusedAfter(n, got, "the player's own ballot came first");
  assert.deepEqual(ballot(sam), { ranking: JSON.stringify([b]), entered_by: 'player' });

  v = version(n);
  got = await race(
    w,
    () => rivalPlay(n, 'Ada', { action: 'ballot', flightId: n.flightId, ranking: [b] }),
    () => sendFrom(n, v, { action: 'set-ballot', flightId: n.flightId, playerId: sam, ranking: [a] }),
  );
  assert.equal(got.answer.status, 200, JSON.stringify(got.answer.body).slice(0, 300));
  assert.deepEqual(
    [ballot(sam), ballot(ada)],
    [
      { ranking: JSON.stringify([a]), entered_by: 'host' },
      { ranking: JSON.stringify([b]), entered_by: 'player' },
    ],
  );

  // With no race: the player's own ballot landed after the host's view.
  const old = version(n);
  await rivalPlay(n, 'Ada', { action: 'ballot', flightId: n.flightId, ranking: [a] });
  refused(await sendFrom(n, old, { action: 'set-ballot', flightId: n.flightId, playerId: ada, ranking: [b] }), 409, 'stale', "after the player's own newer ballot");
  assert.deepEqual(ballot(ada), { ranking: JSON.stringify([a]), entered_by: 'player' });
});

test("seen on the overrides stamp: two hosts changing overrides, the one whose view is older than the other's change gets 409 stale, raced or not; joins and ballots never refuse set-flight", async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const [a, b] = n.cubes;
  await join(n, 'Sam');
  await join(n, 'Ada');
  let v = version(n);
  const got = await race(
    w,
    () => rivalHost(n, { action: 'set-flight', flightId: n.flightId, lineup: [a] }),
    () => sendFrom(n, v, { action: 'set-flight', flightId: n.flightId, podCount: 1 }),
  );
  refusedAfter(n, got, 'raced');
  assert.deepEqual([flightRow(n).lineup, flightRow(n).pod_count], [JSON.stringify([a]), null], "the other host's lineup stands");

  const old = version(n);
  await rivalHost(n, { action: 'set-flight', flightId: n.flightId, lineup: [b] });
  refused(await sendFrom(n, old, { action: 'set-flight', flightId: n.flightId, podCount: 1 }), 409, 'stale', 'sent from a view older than the other change');

  v = version(n);
  const afterJoin = await race(
    w,
    () => rivalPlay(n, 'Cam', { action: 'join', key: n.key, handle: 'Cam' }),
    () => sendFrom(n, v, { action: 'set-flight', flightId: n.flightId, podCount: 1 }),
  );
  assert.equal(afterJoin.answer.status, 200, `a join: ${JSON.stringify(afterJoin.answer.body).slice(0, 300)}`);
  v = version(n);
  const afterBallot = await race(
    w,
    () => rivalPlay(n, 'Sam', { action: 'ballot', flightId: n.flightId, ranking: [a] }),
    () => sendFrom(n, v, { action: 'set-flight', flightId: n.flightId, lineup: null }),
  );
  assert.equal(afterBallot.answer.status, 200, `a ballot: ${JSON.stringify(afterBallot.answer.body).slice(0, 300)}`);
  // Sent from a view older than a join and a ballot: neither is in its read set.
  const before = version(n);
  await join(n, 'Di');
  await played(n, 'Ada', { action: 'ballot', flightId: n.flightId, ranking: [b] });
  const late = await sendFrom(n, before, { action: 'set-flight', flightId: n.flightId, podCount: null });
  assert.equal(late.status, 200, JSON.stringify(late.body).slice(0, 300));
  assert.deepEqual([flightRow(n).lineup, flightRow(n).pod_count], [null, null]);
});

// ---------- seen: the flight's proposal and input ----------

test("seen on the proposal stamp: stage, unstage and edit-seating meet another host's edit between load and batch with 409 stale; a join does not refuse them, and a join between a stage's load and its batch leaves the new proposal stale", async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await join(n, handle);
  await ok(n, { action: 'stage', flightId: n.flightId });
  const bodies = [() => ({ action: 'edit-seating', flightId: n.flightId, edit: swap(n) }), () => ({ action: 'unstage', flightId: n.flightId }), () => ({ action: 'stage', flightId: n.flightId })];
  for (const body of bodies) {
    const v = version(n);
    const sent = body();
    const got = await race(
      w,
      () => rivalHost(n, { action: 'edit-seating', flightId: n.flightId, edit: swap(n) }),
      () => sendFrom(n, v, sent),
    );
    refusedAfter(n, got, sent.action);
    assert.equal(flightRow(n).status, 'staged', sent.action);
  }

  let v = version(n);
  const edited = await race(
    w,
    () => rivalPlay(n, 'Di', { action: 'join', key: n.key, handle: 'Di' }),
    () => sendFrom(n, v, { action: 'edit-seating', flightId: n.flightId, edit: swap(n) }),
  );
  assert.equal(edited.answer.status, 200, `edit-seating after a join: ${JSON.stringify(edited.answer.body).slice(0, 300)}`);
  assert.equal(flightRow(n).proposal_stale, 1, 'a join the host had not seen keeps the proposal stale');

  v = version(n);
  const staged = await race(
    w,
    () => rivalPlay(n, 'Eve', { action: 'join', key: n.key, handle: 'Eve' }),
    () => sendFrom(n, v, { action: 'stage', flightId: n.flightId }),
  );
  assert.equal(staged.answer.status, 200, `stage after a join: ${JSON.stringify(staged.answer.body).slice(0, 300)}`);
  const eve = n.w.db.rows("SELECT id FROM draft_players WHERE handle = 'Eve' AND draft_id = ?", n.id)[0]?.id;
  assert.deepEqual([flightRow(n).proposal_stale, staged.answer.body.host?.flights[0].stale], [1, true], 'the new proposal is stored stale');
  const seated = proposalOf(n).seating.tables.flatMap((table) => table.seats);
  assert.deepEqual([seated.length, seated.includes(String(eve)), entered(n).includes(String(eve))], [5, false, true], 'staged from the load, before Eve joined');
});

test('edit-seating by a host who has seen every input change clears proposal_stale; by one who has not, it stays set; neither moves the input stamp', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await join(n, handle);
  await ok(n, { action: 'stage', flightId: n.flightId });
  const old = n.seen;
  await join(n, 'Di');
  const input = flightRow(n).changed_version;
  assert.deepEqual([flightRow(n).proposal_stale, input], [1, version(n)], 'the join set the stale flag with the input stamp');

  const first = await sendFrom(n, old, { action: 'edit-seating', flightId: n.flightId, edit: swap(n) });
  assert.equal(first.status, 200, JSON.stringify(first.body).slice(0, 300));
  assert.deepEqual([flightRow(n).proposal_stale, flightRow(n).changed_version, flightRow(n).proposal_version], [1, input, first.body.version], 'not seen: still stale');

  const second = await sendFrom(n, first.body.version, { action: 'edit-seating', flightId: n.flightId, edit: swap(n) });
  assert.equal(second.status, 200, JSON.stringify(second.body).slice(0, 300));
  assert.deepEqual([flightRow(n).proposal_stale, flightRow(n).changed_version, flightRow(n).proposal_version], [0, input, second.body.version], 'seen: cleared');
  assert.equal(second.body.host?.flights[0].stale, false);
});

test("seen on the input and the proposal: fire meets a join or another host's edit between load and batch with 409 stale, from staged and from open, and makes no pod", async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await join(n, handle);
  await ok(n, { action: 'stage', flightId: n.flightId });
  let v = version(n);
  let got = await race(
    w,
    () => rivalPlay(n, 'Di', { action: 'join', key: n.key, handle: 'Di' }),
    () => sendFrom(n, v, { action: 'fire', flightId: n.flightId }),
  );
  refusedAfter(n, got, 'a join');
  v = version(n);
  got = await race(
    w,
    () => rivalHost(n, { action: 'edit-seating', flightId: n.flightId, edit: swap(n) }),
    () => sendFrom(n, v, { action: 'fire', flightId: n.flightId, force: true }),
  );
  refusedAfter(n, got, 'an edit');
  n.seen = version(n);
  await ok(n, { action: 'unstage', flightId: n.flightId });
  v = version(n);
  got = await race(
    w,
    () => rivalPlay(n, 'Eve', { action: 'join', key: n.key, handle: 'Eve' }),
    () => sendFrom(n, v, { action: 'fire', flightId: n.flightId }),
  );
  refusedAfter(n, got, 'from open, a join');
  assert.deepEqual([flightRow(n).status, w.db.rows('SELECT id FROM draft_pods').length], ['open', 0]);
});

test("remove-cube compares the draft stamp and holds flight 1's input and proposal stamps: a rival write to any of the three is 409 stale and the Cube stays; a player's rename does not refuse it", async (t) => {
  const w = world(t);
  const n = await night(w, 'n', [ARCANA, BRAMBLE, CINDER]);
  const [a, , c] = n.cubes;
  await join(n, 'Sam');
  await join(n, 'Ada');
  await ok(n, { action: 'set-flight', flightId: n.flightId, lineup: [a] });
  await ok(n, { action: 'stage', flightId: n.flightId });
  const rivals: [string, () => Promise<unknown>][] = [
    ['the draft stamp', () => rivalHost(n, { action: 'settings', roundMinutes: 45 })],
    ['the input stamp', () => rivalPlay(n, 'Cam', { action: 'join', key: n.key, handle: 'Cam' })],
    ['the proposal stamp', () => rivalHost(n, { action: 'edit-seating', flightId: n.flightId, edit: swap(n) })],
  ];
  for (const [note, rival] of rivals) {
    const v = version(n);
    refusedAfter(n, await race(w, rival, () => sendFrom(n, v, { action: 'remove-cube', cubeId: c })), note);
  }
  // Sent from a view older than a join or an edit, with no race: a held stamp above seen is 409 stale at once.
  const later: [string, () => Promise<unknown>][] = [
    ['the input stamp', () => rivalPlay(n, 'Di', { action: 'join', key: n.key, handle: 'Di' })],
    ['the proposal stamp', () => rivalHost(n, { action: 'edit-seating', flightId: n.flightId, edit: swap(n) })],
  ];
  for (const [note, rival] of later) {
    const old = version(n);
    await rival();
    w.db.meter.reset();
    refused(await sendFrom(n, old, { action: 'remove-cube', cubeId: c }), 409, 'stale', `from a view older than a change to ${note}`);
    assert.equal(loads(w), 1, `${note}: refused on the load`);
  }
  const v = version(n);
  const got = await race(
    w,
    () => rivalPlay(n, 'Sam', { action: 'rename', handle: 'Sammy' }),
    () => sendFrom(n, v, { action: 'remove-cube', cubeId: c }),
  );
  assert.equal(got.answer.status, 200, JSON.stringify(got.answer.body).slice(0, 300));
  assert.deepEqual(
    got.answer.body.cubes.map((cube) => cube.id),
    n.cubes.slice(0, 2),
  );
});

// ---------- fresh ----------

test('fresh host actions that compare no stamp: cohost, add-player, remove-players, rescue and add-cube land decided once when a rival writes elsewhere between their load and batch', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  await join(n, 'Sam');
  const ada = await join(n, 'Ada');
  const cases: [Record<string, unknown>, () => Promise<unknown>, string | null][] = [
    [{ action: 'cohost', token: token('third-phone') }, () => rivalPlay(n, 'Cam', { action: 'join', key: n.key, handle: 'Cam' }), n.host],
    [{ action: 'add-player', handle: 'Dee' }, () => rivalHost(n, { action: 'settings', roundMinutes: 45 }), n.host],
    [{ action: 'remove-players', playerIds: [ada] }, () => rivalPlay(n, 'Eve', { action: 'join', key: n.key, handle: 'Eve' }), n.host],
    [{ action: 'rescue', hostKey: HOST_KEY, code: n.code, token: token('rescue-phone') }, () => rivalHost(n, { action: 'settings', roundMinutes: 46 }), null],
    [{ action: 'add-cube', name: 'Driftwood' }, () => rivalPlay(n, 'Sam', { action: 'ballot', flightId: n.flightId, ranking: [n.cubes[0]] }), n.host],
  ];
  for (const [body, rival, link] of cases) {
    const v = version(n);
    const sent = body.action === 'rescue' ? { actionId: w.actionId(), ...body } : { actionId: w.actionId(), seen: v, ...body };
    const got = await race(w, rival, () => hostPost(n, sent, link));
    landedOnce(n, got, String(body.action), v, String(body.action));
  }
  assert.deepEqual(handles(n), ['Sam', 'Cam', 'Dee', 'Eve']);
});

test('held flight status: a stage landing between the load and the batch of a join, an add-player or an add-cube makes each decide again and land in the staged flight, which goes stale; moving twice gives 503 busy for the join and 409 stale for the host', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  await join(n, 'Sam');
  await join(n, 'Ada');
  const stage = () => rivalHost(n, { action: 'stage', flightId: n.flightId });
  const unstage = () => rivalHost(n, { action: 'unstage', flightId: n.flightId });

  let v = version(n);
  let got = await race(w, stage, () => play(n, 'Cam', { action: 'join', key: n.key, handle: 'Cam' }));
  landedAgain(n, got, 'join', v, 'join');
  const cam = got.answer.body.me?.playerId ?? '';
  assert.deepEqual([entered(n).includes(cam), flightRow(n).status, flightRow(n).proposal_stale], [true, 'staged', 1], 'join: entered in the staged flight');
  await unstage();

  v = version(n);
  got = await race(w, stage, () => sendFrom(n, v, { action: 'add-player', handle: 'Dee' }));
  landedAgain(n, got, 'add-player', v, 'add-player');
  const dee = got.answer.body.players.find((player) => player.handle === 'Dee')?.id ?? '';
  assert.deepEqual([entered(n).includes(dee), flightRow(n).proposal_stale], [true, 1], 'add-player: entered in the staged flight');
  await unstage();

  v = version(n);
  got = await race(w, stage, () => sendFrom(n, v, { action: 'add-cube', name: 'Driftwood' }));
  landedAgain(n, got, 'add-cube', v, 'add-cube');
  assert.deepEqual([got.answer.body.cubes.length, flightRow(n).proposal_stale], [3, 1], 'add-cube: the staged flight goes stale');
  await unstage();

  const twice = (count: number) => (count === 1 ? stage() : unstage());
  v = version(n);
  got = await race(w, twice, () => play(n, 'Eve', { action: 'join', key: n.key, handle: 'Eve' }), 2);
  refused(got.answer, 503, 'busy', 'a join whose flight moved before both tries');
  assert.equal(got.answer.body.retryAfterMs, POLL.busyRetryMs);
  assert.deepEqual(w.db.dump(), got.left, 'busy: nothing written');
  got = await race(w, twice, () => sendFrom(n, version(n), { action: 'add-player', handle: 'Fay' }), 2);
  refusedAfter(n, got, 'an add-player whose flight moved before both tries');
  assert.deepEqual(handles(n), ['Sam', 'Ada', 'Cam', 'Dee']);
});

test('held flight status: a fire landing between the load and the batch of a join or an add-player makes it decide again and land with no entry; an add-cube decided again is 409 fired', async (t) => {
  const w = world(t);
  for (const kind of ['join', 'add-player', 'add-cube']) {
    const n = await night(w, kind);
    await join(n, 'Sam');
    await join(n, 'Ada');
    const v = version(n);
    const fire = () => rivalHost(n, { action: 'fire', flightId: n.flightId });
    const action =
      kind === 'join'
        ? () => play(n, 'Cam', { action: 'join', key: n.key, handle: 'Cam' })
        : () => sendFrom(n, v, kind === 'add-player' ? { action: 'add-player', handle: 'Cam' } : { action: 'add-cube', name: 'Driftwood' });
    const got = await race(w, fire, action);
    assert.equal(flightRow(n).status, 'running', kind);
    if (kind === 'add-cube') {
      refusedAfter(n, got, kind, 'fired');
      continue;
    }
    landedAgain(n, got, kind, v, kind);
    assert.deepEqual([handles(n), entered(n).length], [['Sam', 'Ada', 'Cam'], 2], `${kind}: Cam is in the draft with no entry, waiting for add-late`);
  }
});

test('fresh on the pod: start-round decides again after a result changes between its load and its batch and pairs on the new result; two rival writes give 409 stale; two hosts posting the same round from one version make one round', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await add(n, handle);
  const [p] = await fire(n);
  await ok(n, { action: 'start-round', podId: p, round: 1 });
  for (const match of matchesOf(n, p, 1)) await ok(n, { action: 'set-result', podId: p, round: 1, playerId: match.a, result: resultAt(0) });
  const [m1] = matchesOf(n, p, 1);

  let v = version(n);
  let got = await race(
    w,
    () => rivalHost(n, { action: 'set-result', podId: p, round: 1, playerId: m1.a, result: resultAt(1) }),
    () => sendFrom(n, v, { action: 'start-round', podId: p, round: 2 }),
  );
  landedAgain(n, got, 'start-round', v, 'one rival');
  n.seen = version(n);
  assert.deepEqual(
    podState(n, p).rounds.map((round) => round.number),
    [1, 2],
  );
  assert.deepEqual(matchesOf(n, p, 1)[0].result?.games, { a: 2, b: 1, drawn: 0 }, 'the rival result stands');
  for (const match of matchesOf(n, p, 2)) await ok(n, { action: 'set-result', podId: p, round: 2, playerId: match.a, result: resultAt(0) });
  const [r2] = matchesOf(n, p, 2);

  v = version(n);
  got = await race(
    w,
    (count) => rivalHost(n, { action: 'set-result', podId: p, round: 2, playerId: r2.a, result: resultAt(count) }),
    () => sendFrom(n, v, { action: 'start-round', podId: p, round: 3 }),
    2,
  );
  refusedAfter(n, got, 'two rivals');
  assert.equal(podState(n, p).rounds.length, 2);

  v = version(n);
  got = await race(
    w,
    () => rivalHost(n, { action: 'start-round', podId: p, round: 3 }),
    () => sendFrom(n, v, { action: 'start-round', podId: p, round: 3 }),
  );
  refused(got.answer, 409, 'wrong-round', 'the second host');
  assert.equal(got.answer.body.from, 'pod');
  assert.deepEqual(w.db.dump(), got.left, 'the second round 3 wrote nothing');
  assert.deepEqual(
    podState(n, p).rounds.map((round) => round.number),
    [1, 2, 3],
  );
});

test('fresh on the pod for players: two reports of one match at once, the first stands and the second, decided again, raises a dispute; a drop decides again after one rival and is 503 busy with retryAfterMs after two', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const device = new Map<string, string>();
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) device.set(await join(n, handle), handle);
  const [p] = await fire(n);
  await ok(n, { action: 'start-round', podId: p, round: 1 });
  const [m1, m2] = matchesOf(n, p, 1);
  const by = (id: string | null) => device.get(String(id)) ?? '';

  let v = version(n);
  let got = await race(
    w,
    () => rivalPlay(n, by(m1.b), { action: 'report', podId: p, round: 1, result: { kind: 'win' } }),
    () => play(n, by(m1.a), { action: 'report', podId: p, round: 1, result: { kind: 'win' } }),
  );
  landedAgain(n, got, 'report', v, 'the later report');
  assert.deepEqual(got.answer.body.notices, [{ kind: 'dispute', round: 1, table: m1.table }]);
  const stored = matchesOf(n, p, 1)[0];
  assert.deepEqual([stored.result?.winner, stored.reportedBy, stored.dispute?.by, stored.dispute?.result.winner], ['b', m1.b, m1.a, 'a'], 'the first report stands; the second is the dispute');

  v = version(n);
  got = await race(
    w,
    (count) => rivalHost(n, { action: 'set-result', podId: p, round: 1, playerId: m2.a, result: resultAt(count) }),
    () => play(n, by(m2.b), { action: 'drop', podId: p }),
    2,
  );
  refused(got.answer, 503, 'busy', 'two rivals');
  assert.equal(got.answer.body.retryAfterMs, POLL.busyRetryMs);
  assert.deepEqual(w.db.dump(), got.left, 'busy: nothing written');

  v = version(n);
  got = await race(
    w,
    () => rivalHost(n, { action: 'set-result', podId: p, round: 1, playerId: m2.a, result: resultAt(3) }),
    () => play(n, by(m2.b), { action: 'drop', podId: p }),
  );
  landedAgain(n, got, 'drop', v, 'one rival');
  assert.equal(podState(n, p).players.find((player) => player.id === m2.b)?.droppedAfter, 1);
});

test('fresh player actions that compare no stamp: rename, ballot, leave, release, reattach and join land decided once when a rival writes elsewhere between their load and batch', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const [a, b] = n.cubes;
  const bo = await join(n, 'Bo');
  for (const handle of ['Sam', 'Ada', 'Cam']) await join(n, handle);
  const cases: [string, string, Record<string, unknown>, () => Promise<unknown>][] = [
    ['rename', 'Sam', { action: 'rename', handle: 'Sammy' }, () => rivalPlay(n, 'Ada', { action: 'rename', handle: 'Ada L' })],
    ['ballot', 'Sam', { action: 'ballot', flightId: n.flightId, ranking: [a] }, () => rivalPlay(n, 'Ada', { action: 'ballot', flightId: n.flightId, ranking: [b] })],
    ['leave', 'Cam', { action: 'leave' }, () => rivalHost(n, { action: 'settings', roundMinutes: 45 })],
    ['release', 'Bo', { action: 'release' }, () => rivalPlay(n, 'Ada', { action: 'rename', handle: 'Ada M' })],
    ['reattach', 'Bo tablet', { action: 'reattach', key: n.key, playerId: bo }, () => rivalHost(n, { action: 'settings', roundMinutes: 46 })],
    ['join', 'Di', { action: 'join', key: n.key, handle: 'Di' }, () => rivalPlay(n, 'Ada', { action: 'ballot', flightId: n.flightId, ranking: [a] })],
  ];
  for (const [kind, from, body, rival] of cases) {
    const v = version(n);
    const got = await race(w, rival, () => play(n, from, body));
    landedOnce(n, got, kind, v, kind);
  }
  assert.deepEqual(handles(n), ['Bo', 'Sammy', 'Ada M', 'Di']);
});

test('twenty joins sent at once all land with no retry: a join compares no stamp, so a crowd at the door never fails a batch', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const v = version(n);
  const names = Array.from({ length: 20 }, (_, i) => `Guest ${i + 1}`);
  w.db.meter.reset();
  // Every join is loaded before any batch lands: all twenty are decided from version v.
  w.env.DRAFTS_DB = together(w.db, names.length);
  const answers = await Promise.all(names.map((handle) => play(n, handle, { action: 'join', key: n.key, handle })));
  w.env.DRAFTS_DB = w.db;
  for (const [i, res] of answers.entries()) assert.equal(res.status, 200, `${names[i]}: ${JSON.stringify(res.body).slice(0, 200)}`);
  assert.equal(loads(w), 20, 'one load each and no read-back: no batch failed');
  const rows = w.db.rows("SELECT base_version, version_after FROM draft_actions WHERE draft_id = ? AND kind = 'join' ORDER BY id", n.id);
  assert.deepEqual(
    rows.map((row) => [Number(row.base_version), Number(row.version_after)]),
    names.map((_, i) => [v, v + i + 1]),
    'each decided once, on version v, and each landed',
  );
  assert.deepEqual([handles(n).length, entered(n).length, Number(one(w, 'SELECT player_count FROM drafts WHERE id = ?', n.id).player_count)], [20, 20, 20]);
});

// ---------- timer ----------

test('timer: two pauses at once give one pause and one 409 timer; a report during a timer change lands, and a timer change during a report does not refuse it', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const device = new Map<string, string>();
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) device.set(await join(n, handle), handle);
  const [p] = await fire(n);
  await ok(n, { action: 'start-round', podId: p, round: 1, startTimer: true });
  const [m1, m2] = matchesOf(n, p, 1);
  const timer = () => one(w, 'SELECT timer_round, timer_state, remaining_ms, ends_at FROM draft_pods WHERE id = ?', Number(p));
  assert.equal(timer().timer_state, 'running');

  let v = version(n);
  let got = await race(
    w,
    () => rivalHost(n, { action: 'timer', podId: p, round: 1, op: 'pause' }),
    () => sendFrom(n, v, { action: 'timer', podId: p, round: 1, op: 'pause' }),
  );
  refusedAfter(n, got, 'the second pause', 'timer');
  assert.equal(got.answer.body.snapshot?.pods[0].timer.state, 'paused');
  assert.equal(w.db.rows("SELECT id FROM draft_actions WHERE kind = 'timer' AND draft_id = ?", n.id).length, 1, 'one pause');

  v = version(n);
  got = await race(
    w,
    () => rivalPlay(n, device.get(m1.a) ?? '', { action: 'report', podId: p, round: 1, result: { kind: 'win' } }),
    () => sendFrom(n, v, { action: 'timer', podId: p, round: 1, op: 'resume' }),
  );
  landedOnce(n, got, 'timer', v, 'a resume while a report lands');
  assert.equal(timer().timer_state, 'running');

  v = version(n);
  got = await race(
    w,
    () => rivalHost(n, { action: 'timer', podId: p, round: 1, op: 'extend', seconds: 60 }),
    () => play(n, device.get(m2.a) ?? '', { action: 'report', podId: p, round: 1, result: { kind: 'win' } }),
  );
  landedOnce(n, got, 'report', v, 'a report while the timer is extended');
  assert.equal(matchesOf(n, p, 1)[1].result?.winner, 'a');

  v = version(n);
  got = await race(
    w,
    () => rivalHost(n, { action: 'timer', podId: p, round: 1, op: 'pause' }),
    () => sendFrom(n, v, { action: 'timer', podId: p, round: 1, op: 'extend', seconds: 120 }),
  );
  refusedAfter(n, got, 'an extend after a pause', 'timer');
  assert.equal(timer().timer_state, 'paused');
});

// ---------- seen: the pod ----------

test('seen on the pod before round 1: set-rounds, reseat, remove-from-pod, add-late, move-to-pod (from either pod) and set-pod-cube meet a rival write to their pod with 409 stale and write nothing; a write to the other pod does not refuse them', async (t) => {
  const w = world(t);
  const n = await night(w, 'n', [ARCANA, BRAMBLE, CINDER]);
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo', 'Di', 'Eli', 'Fay', 'Gus']) await add(n, handle);
  const [p1, p2] = await fire(n, 2);
  const late = await add(n, 'Hal');
  const [free] = freeCubes(n);
  const rounds = new Map<string, number>();
  /** A co-host's set-rounds on `pod`, 4 and 5 by turns, so every one changes the pod. */
  const rounding = (pod: string) => () => {
    const next = rounds.get(pod) === 4 ? 5 : 4;
    rounds.set(pod, next);
    return rivalHost(n, { action: 'set-rounds', podId: pod, rounds: next });
  };
  const [x] = seatsOf(n, p1);
  const cases: [Record<string, unknown>, string][] = [
    [{ action: 'set-rounds', podId: p1, rounds: 2 }, p1],
    [{ action: 'reseat', podId: p1, order: [...seatsOf(n, p1)].reverse() }, p1],
    [{ action: 'remove-from-pod', podId: p1, playerId: x }, p1],
    [{ action: 'add-late', podId: p1, playerId: late }, p1],
    [{ action: 'move-to-pod', podId: p1, toPodId: p2, playerId: x }, p1],
    [{ action: 'move-to-pod', podId: p1, toPodId: p2, playerId: x }, p2],
    [{ action: 'set-pod-cube', podId: p1, cubeId: free }, p1],
  ];
  for (const [body, pod] of cases) {
    const note = `${String(body.action)}, a rival on ${pod === p1 ? 'its pod' : 'the pod it moves to'}`;
    const v = version(n);
    refusedAfter(n, await race(w, rounding(pod), () => sendFrom(n, v, body)), note);
  }
  assert.deepEqual([seatsOf(n, p1).length, seatsOf(n, p2).length, cubeAt(n, p1) === free], [4, 4, false]);

  for (const body of [cases[0][0], cases[3][0]]) {
    const v = version(n);
    const got = await race(w, rounding(p2), () => sendFrom(n, v, body));
    assert.equal(got.answer.status, 200, `${String(body.action)} after a write to the other pod: ${JSON.stringify(got.answer.body).slice(0, 300)}`);
  }
  assert.deepEqual([podState(n, p1).plannedRounds, seatsOf(n, p1).includes(late)], [2, true]);
});

test('seen on the pod in a round: set-result, repair, drop, undo-round, reinstate and finish-pod meet a rival result in the pod with 409 stale, and reopen-pod a rival Cube fix; nothing of theirs is written, and a rename elsewhere does not refuse them', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const ids: string[] = [];
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) ids.push(await add(n, handle));
  const [p] = await fire(n);
  await ok(n, { action: 'start-round', podId: p, round: 1 });
  const [m1, m2] = matchesOf(n, p, 1);
  let turn = 0;
  const rivalResult = () => rivalHost(n, { action: 'set-result', podId: p, round: 1, playerId: m2.a, result: resultAt(turn++) });
  const raceStale = async (body: Record<string, unknown>, rival: () => Promise<unknown> = rivalResult) => {
    const v = version(n);
    refusedAfter(n, await race(w, rival, () => sendFrom(n, v, body)), String(body.action));
  };
  await raceStale({ action: 'set-result', podId: p, round: 1, playerId: m1.a, result: { kind: 'win' } });
  await raceStale({ action: 'repair', podId: p, round: 1, reopen: [m1.a] });
  await raceStale({ action: 'drop', podId: p, playerId: m1.a });
  await raceStale({ action: 'undo-round', podId: p, round: 1 });
  n.seen = version(n);
  await ok(n, { action: 'drop', podId: p, playerId: m1.b });
  await raceStale({ action: 'reinstate', podId: p, playerId: m1.b });
  await raceStale({ action: 'finish-pod', podId: p });
  const state = podState(n, p);
  assert.deepEqual([state.rounds.length, state.finished, state.players.find((player) => player.id === m1.b)?.droppedAfter], [1, false, 1]);
  assert.equal(matchesOf(n, p, 1)[0].result?.how, 'dropped', 'the drop concession stands');

  n.seen = version(n);
  await ok(n, { action: 'finish-pod', podId: p });
  const [other] = freeCubes(n);
  await raceStale({ action: 'reopen-pod', podId: p }, () => rivalHost(n, { action: 'set-pod-cube', podId: p, cubeId: other }));
  assert.equal(podState(n, p).finished, true);
  const v = version(n);
  const got = await race(
    w,
    () => rivalHost(n, { action: 'rename-player', playerId: ids[0], handle: 'Sammy' }),
    () => sendFrom(n, v, { action: 'reopen-pod', podId: p }),
  );
  assert.equal(got.answer.status, 200, `reopen-pod after a rename: ${JSON.stringify(got.answer.body).slice(0, 300)}`);
  assert.equal(podState(n, p).finished, false);
});

test('a late undo-round from a second device, after another host undid the round and started it again, is 409 stale, and the new round and its results stay', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await add(n, handle);
  const [p] = await fire(n);
  await ok(n, { action: 'start-round', podId: p, round: 1 });
  for (const match of matchesOf(n, p, 1)) await ok(n, { action: 'set-result', podId: p, round: 1, playerId: match.a, result: resultAt(0) });
  await ok(n, { action: 'start-round', podId: p, round: 2 });
  const late = n.seen;
  await rivalHost(n, { action: 'undo-round', podId: p, round: 2 });
  await rivalHost(n, { action: 'start-round', podId: p, round: 2 });
  const [first] = matchesOf(n, p, 2);
  await rivalHost(n, { action: 'set-result', podId: p, round: 2, playerId: first.a, result: resultAt(1) });
  const kept = podState(n, p);
  const res = await sendFrom(n, late, { action: 'undo-round', podId: p, round: 2 });
  refused(res, 409, 'stale');
  assert.equal(res.body.snapshot?.version, version(n));
  assert.deepEqual(podState(n, p), kept, 'the new round 2 and its result stay');
  assert.equal(matchesOf(n, p, 2)[0].result?.games?.b, 1);
});

test('set-pod-cube decided live meets a rival set-pod-cube, add-late or move-to-pod on another pod of its flight between its load and its batch with 409 stale (the flight pods line), and writes nothing', async (t) => {
  const w = world(t);
  const n = await night(w, 'n', [ARCANA, BRAMBLE, CINDER, LANTERN, THICKET]);
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo', 'Di', 'Eli']) await add(n, handle);
  const [p1, p2, p3] = await fire(n, 3);
  const late = await add(n, 'Fay');
  const [to, spare] = freeCubes(n);
  const mover = seatsOf(n, p2)[0];
  const rivals: [string, () => Promise<unknown>][] = [
    ['a set-pod-cube', () => rivalHost(n, { action: 'set-pod-cube', podId: p2, cubeId: spare })],
    ['an add-late', () => rivalHost(n, { action: 'add-late', podId: p2, playerId: late })],
    ['a move-to-pod', () => rivalHost(n, { action: 'move-to-pod', podId: p2, toPodId: p3, playerId: mover })],
  ];
  for (const [note, rival] of rivals) {
    const before = cubeAt(n, p1);
    const v = version(n);
    refusedAfter(n, await race(w, rival, () => sendFrom(n, v, { action: 'set-pod-cube', podId: p1, cubeId: to })), `${note} on another pod`);
    assert.equal(cubeAt(n, p1), before, note);
  }
  assert.deepEqual([cubeAt(n, p2), seatsOf(n, p2).includes(late), seatsOf(n, p3).includes(mover)], [spare, true, true], 'the rivals stand');
});

test("the Cube a set-pod-cube sets, removed between its load and its batch, or a rival remove-cube of a Cube a set-flight's overrides name, is 409 stale (the Cubes exist line, never a conflict) and writes nothing; sent again, it is 404 gone", async (t) => {
  const w = world(t);
  const n = await night(w, 'pods', [ARCANA, BRAMBLE, CINDER]);
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await add(n, handle);
  const [p] = await fire(n);
  const [to] = freeCubes(n);
  // Once flight 1 fires, a remove-cube is 409 fired (the offer is frozen at fire), so for set-pod-cube the line only
  // defends: the rival deletes the Cube straight in, with the draft and flight stamps a remove-cube writes.
  refused(await sendFrom(n, version(n), { action: 'remove-cube', cubeId: to }, n.co), 409, 'fired', 'a remove-cube after fire');
  const removedStraight = () => {
    const raw = w.db.raw;
    raw.prepare('UPDATE drafts SET version = version + 1, changed_version = version + 1 WHERE id = ?').run(n.id);
    raw.prepare('DELETE FROM draft_cubes WHERE id = ? AND draft_id = ?').run(Number(to), n.id);
    raw.prepare('UPDATE draft_flights SET changed_version = (SELECT version FROM drafts WHERE id = ?) WHERE id = ?').run(n.id, Number(n.flightId));
  };
  const v = version(n);
  refusedAfter(
    n,
    await race(w, removedStraight, () => sendFrom(n, v, { action: 'set-pod-cube', podId: p, cubeId: to })),
    'set-pod-cube',
  );
  n.seen = version(n);
  refused(await send(n, { action: 'set-pod-cube', podId: p, cubeId: to }), 404, 'gone', 'set-pod-cube sent again');

  const m = await night(w, 'flight', [ARCANA, BRAMBLE, CINDER, LANTERN]);
  const sam = await add(m, 'Sam');
  await add(m, 'Ada');
  const bodies = [
    { action: 'set-flight', flightId: m.flightId, lineup: [m.cubes[2]] },
    { action: 'set-flight', flightId: m.flightId, featured: { playerId: sam, cubeId: m.cubes[3] } },
  ];
  for (const [i, body] of bodies.entries()) {
    const cube = m.cubes[2 + i];
    const u = version(m);
    refusedAfter(
      m,
      await race(
        w,
        () => rivalHost(m, { action: 'remove-cube', cubeId: cube }),
        () => sendFrom(m, u, body),
      ),
      `set-flight naming Cube ${cube}`,
    );
    m.seen = version(m);
    refused(await send(m, body), 404, 'gone', `set-flight naming Cube ${cube}, sent again`);
  }
  assert.deepEqual([flightRow(m).lineup, flightRow(m).featured], [null, null]);
  assert.deepEqual(logged(w), [], 'nothing logged: no conflict');
});

test('add-late meets its player leaving, or removed by a co-host, between its load and its batch with 409 stale (players exist), never a logged conflict; sent again, it is 404 gone', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) await join(n, handle);
  const [p] = await fire(n);
  const di = await join(n, 'Di');
  let v = version(n);
  refusedAfter(
    n,
    await race(
      w,
      () => rivalPlay(n, 'Di', { action: 'leave' }),
      () => sendFrom(n, v, { action: 'add-late', podId: p, playerId: di }),
    ),
    'Di left',
  );
  n.seen = version(n);
  refused(await send(n, { action: 'add-late', podId: p, playerId: di }), 404, 'gone', 'Di, sent again');

  const eve = await add(n, 'Eve');
  v = version(n);
  refusedAfter(
    n,
    await race(
      w,
      () => rivalHost(n, { action: 'remove-players', playerIds: [eve] }),
      () => sendFrom(n, v, { action: 'add-late', podId: p, playerId: eve }),
    ),
    'Eve removed',
  );
  n.seen = version(n);
  refused(await send(n, { action: 'add-late', podId: p, playerId: eve }), 404, 'gone', 'Eve, sent again');
  assert.equal(seatsOf(n, p).length, 4);
  assert.deepEqual(logged(w), [], 'nothing logged');
});

// ---------- the fix window ----------

/** What close clears: seat private fields, priorities, and the flight's lineup_by (section 2, Closing). */
function privateRows(n: Night) {
  return {
    seats: n.w.db.rows('SELECT rank, avoided, carry, reason FROM draft_seats WHERE draft_id = ? ORDER BY player_id', n.id),
    priorities: n.w.db.rows('SELECT priority FROM draft_players WHERE draft_id = ? ORDER BY id', n.id).map((row) => row.priority),
    lineupBy: one(n.w, 'SELECT lineup_by FROM draft_flights WHERE draft_id = ?', n.id).lineup_by,
  };
}

test("set-pod-cube decided live whose batch meets a close (the host's, or clean-up's) is 409 stale and brings back no seat private field, priority or lineup_by; sent again on the closed draft, it changes only the Cube", async (t) => {
  const w = world(t);
  for (const closer of ['host', 'clean-up']) {
    const n = await night(w, closer, [ARCANA, BRAMBLE, CINDER]);
    const ids: string[] = [];
    for (const handle of ['Sam', 'Ada', 'Cam', 'Bo']) ids.push(await add(n, handle));
    // Everyone ranks the same two Cubes and two tables run them, so two players sit below their first choice and carry 1.
    for (const id of ids) await ok(n, { action: 'set-ballot', flightId: n.flightId, playerId: id, ranking: [n.cubes[0], n.cubes[1]] });
    const [p] = await fire(n, 2);
    const live = privateRows(n);
    assert.ok(live.lineupBy !== null && live.seats.every((seat) => seat.rank !== null && seat.reason !== null), `${closer}: fire stored the private fields`);
    assert.ok(
      live.priorities.some((priority) => priority !== 0),
      `${closer}: a priority was carried`,
    );
    const [to] = freeCubes(n);
    const was = cubeAt(n, p);
    const stamps = () => ({
      pods: w.db.rows('SELECT id, changed_version FROM draft_pods WHERE draft_id = ? ORDER BY id', n.id),
      players: w.db.rows('SELECT id, changed_version FROM draft_players WHERE draft_id = ? ORDER BY id', n.id),
    });
    const unstamped = stamps();
    const v = version(n);
    const close = async () => {
      if (closer === 'host') {
        await rivalHost(n, { action: 'close' }, n.host);
        return;
      }
      t.mock.timers.setTime(Date.parse(String(one(w, 'SELECT closes_at FROM drafts WHERE id = ?', n.id).closes_at)) + 1000);
      const counts = await cleanUp(w.db, new Date(), 'preview');
      assert.equal(counts.closed, 1, 'clean-up closed the draft');
    };
    const got = await race(w, close, () => sendFrom(n, v, { action: 'set-pod-cube', podId: p, cubeId: to }));
    refusedAfter(n, got, closer);
    assert.equal(got.answer.body.snapshot?.draft.status, 'closed', closer);
    assert.deepEqual(stamps(), unstamped, `${closer}: the close stamps no pod and no player, so only the live line refused the set-pod-cube`);
    const cleared = privateRows(n);
    assert.deepEqual(
      cleared,
      { seats: live.seats.map(() => ({ rank: null, avoided: null, carry: null, reason: null })), priorities: live.priorities.map(() => 0), lineupBy: null },
      `${closer}: the close stands`,
    );
    assert.equal(cubeAt(n, p), was, closer);

    n.seen = version(n);
    const before = w.db.dump();
    await ok(n, { action: 'set-pod-cube', podId: p, cubeId: to });
    const after = w.db.dump();
    assert.equal(cubeAt(n, p), to, `${closer}: sent again, it lands`);
    assert.deepEqual(privateRows(n), cleared, `${closer}: nothing private comes back`);
    for (const table of ['draft_seats', 'draft_players', 'draft_flights', 'draft_entries', 'draft_cubes', 'draft_holds', 'draft_hosts']) {
      assert.deepEqual(after[table], before[table], `${closer}: ${table} unchanged`);
    }
    const pods = (dump: Dump) => dump.draft_pods.map(({ draft_cube_id: _cube, changed_version: _stamp, updated_at: _at, ...rest }) => rest);
    assert.deepEqual(pods(after), pods(before), `${closer}: only the pod's Cube and its stamps`);
  }
});

test('lifetime: writes slide closes_at to 12 hours ahead with an hour of slack, never past 72 hours; a POST after closes_at closes the draft and answers closed', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
  const closes = () => String(one(w, 'SELECT closes_at FROM drafts WHERE id = ?', n.id).closes_at);
  assert.equal(closes(), at(24 * HOUR));
  const steps: [number, number][] = [
    [12 * HOUR + 59 * MINUTE, 24 * HOUR],
    [13 * HOUR + 30 * MINUTE, 25 * HOUR + 30 * MINUTE],
    [14 * HOUR, 25 * HOUR + 30 * MINUTE],
    [25 * HOUR, 37 * HOUR],
    [36 * HOUR, 48 * HOUR],
    [47 * HOUR, 59 * HOUR],
    [58 * HOUR, 70 * HOUR],
    [69 * HOUR, 72 * HOUR],
    [71 * HOUR, 72 * HOUR],
  ];
  for (const [i, [when, close]] of steps.entries()) {
    t.mock.timers.setTime(NOW.getTime() + when);
    await ok(n, { action: 'add-player', handle: `Guest ${i + 1}` });
    assert.equal(closes(), at(close), `a write at ${when / MINUTE} minutes`);
  }
  t.mock.timers.setTime(NOW.getTime() + 72 * HOUR + 1000);
  refused(await send(n, { action: 'add-player', handle: 'Late' }), 409, 'closed');
  assert.deepEqual(one(w, 'SELECT status, closed_at, closes_at FROM drafts WHERE id = ?', n.id), { status: 'closed', closed_at: at(72 * HOUR + 1000), closes_at: at(72 * HOUR) });
  assert.equal(w.db.rows("SELECT id FROM draft_actions WHERE action_key = ? AND actor = 'system'", `system-close-${n.id}`).length, 1, 'closed by the system');
});

test('the fix window: set-result 2 days after close passes, start-round after close is refused, and 7 days after close every write is refused', async (t) => {
  const w = world(t);
  const n = await night(w, 'n', [ARCANA, BRAMBLE, CINDER]);
  const sam = await join(n, 'Sam');
  for (const handle of ['Ada', 'Cam', 'Bo']) await add(n, handle);
  const [p] = await fire(n);
  await ok(n, { action: 'start-round', podId: p, round: 1 });
  const [m1, m2] = matchesOf(n, p, 1);
  const closesAt = Date.parse(String(one(w, 'SELECT closes_at FROM drafts WHERE id = ?', n.id).closes_at));

  t.mock.timers.setTime(closesAt + 1000);
  refused(await send(n, { action: 'add-player', handle: 'Late' }), 409, 'closed', 'a POST after closes_at');
  const closedAt = Date.parse(String(one(w, 'SELECT closed_at FROM drafts WHERE id = ?', n.id).closed_at));
  assert.equal(closedAt, closesAt + 1000);

  t.mock.timers.setTime(closedAt + 2 * DAY);
  n.seen = version(n);
  await ok(n, { action: 'set-result', podId: p, round: 1, playerId: m1.a, result: resultAt(0) });
  await ok(n, { action: 'set-result', podId: p, round: 1, playerId: m2.a, result: resultAt(1) });
  refused(await send(n, { action: 'start-round', podId: p, round: 2 }), 409, 'closed', 'start-round after close');
  assert.equal(podState(n, p).rounds.length, 1);

  t.mock.timers.setTime(closedAt + 7 * DAY + 1000);
  const before = w.db.dump();
  const [free] = freeCubes(n);
  const fixes = [
    { action: 'set-result', podId: p, round: 1, playerId: m1.a, result: resultAt(2) },
    { action: 'finish-pod', podId: p },
    { action: 'reopen-pod', podId: p },
    { action: 'set-pod-cube', podId: p, cubeId: free },
    { action: 'rename-player', playerId: sam, handle: 'Sammy' },
    { action: 'settings', title: 'Too late' },
  ];
  // Past the fix window the draft reads as frozen before clean-up runs (section 8): a host link is refused as at a
  // freeze, and a player's refusal carries no `me`.
  for (const body of fixes) refused(await send(n, body), 401, 'host', `${body.action} after 7 days`);
  const late = await play(n, 'Sam', { action: 'rename', handle: 'Sammy' });
  refused(late, 409, 'closed', 'a player write after 7 days');
  assert.deepEqual([late.body.snapshot?.draft.status, late.body.snapshot?.me], ['frozen', null]);
  const { draft_limits: _limits, ...rest } = w.db.dump();
  const { draft_limits: _was, ...kept } = before;
  assert.deepEqual(rest, kept, 'nothing written after the fix window');
});

// ---------- repeats ----------

test('a repeated action id with the same body is answered with repeated and leaves one action row; the same id with another body is 409 id-reused; for a host and for a player', async (t) => {
  const w = world(t);
  const n = await night(w, 'n');
  const body = { actionId: 'test-repeat-host-0001', seen: n.seen, action: 'add-player', handle: 'Sam' };
  const first = await hostPost(n, body);
  assert.equal(first.status, 200, JSON.stringify(first.body).slice(0, 300));
  const again = await hostPost(n, body);
  assert.deepEqual([again.status, again.body.repeated, again.body.version, again.body.players.length], [200, true, first.body.version, 1]);
  const reused = await hostPost(n, { ...body, handle: 'Ada' });
  refused(reused, 409, 'id-reused');
  assert.equal(reused.body.snapshot?.version, first.body.version);

  await join(n, 'Ada');
  const rename = { actionId: 'test-repeat-player-01', action: 'rename', handle: 'Ada L' };
  const renamed = await playerPost(n, 'Ada', rename);
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body).slice(0, 300));
  const twice = await playerPost(n, 'Ada', rename);
  assert.deepEqual([twice.status, twice.body.repeated, twice.body.version], [200, true, renamed.body.version]);
  refused(await playerPost(n, 'Ada', { ...rename, handle: 'Ada M' }), 409, 'id-reused');
  for (const key of [body.actionId, rename.actionId]) assert.equal(w.db.rows('SELECT id FROM draft_actions WHERE action_key = ?', key).length, 1, key);
  assert.deepEqual(handles(n), ['Sam', 'Ada L']);
});
