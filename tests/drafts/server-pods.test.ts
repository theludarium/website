// The Cube drafts pod actions (src/server/drafts/pods.ts) through the routes a page posts to: rounds and the round
// timer, results, player reports and drops through the player route and the shared pod step, late seats, moves, a
// pod's Cube live and in the fix window with the races of decision 61, undo, repair, finish, reopen and reseat, and
// the budget of a 120-seat Cube change. Each test lays a fired draft into its own world; host actions go through
// POST /api/drafts/:slug/host with the host link, player actions through POST /api/drafts/:slug with a phone's cookie.
// Spec: docs/drafts/DATA-AND-API.md sections 2, 5, 6, 7 and 12 (the server-pods row).
// Run: node --test tests/drafts/server-pods.test.ts
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { createPod } from '../../src/lib/drafts/pod.ts';
import { podSeed } from '../../src/lib/drafts/random.ts';
import type { WriteAnswer } from '../../src/lib/drafts/shared.ts';
import type { Match, PodNotice, PodState, SeatReason } from '../../src/lib/drafts/types.ts';
import { podStandings, readPodState } from '../../src/server/drafts/engine-io.ts';
import type { DraftsD1 } from '../../src/server/drafts/env.ts';
import { sha256Hex } from '../../src/server/where-we-play/http.ts';
import { NOW, cookieHeader, hostHeader, jsonRequest, logLines, read, token, withRival, world, type Answer, type World } from './helpers.ts';

// ---------- the fixed world ----------

const SLUG = 'BCDFGHJKMN';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** round_minutes 50, as every fixture sets it. */
const ROUND_MS = 50 * MINUTE;
const AT = NOW.toISOString();
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const later = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
/** Every fixture's draft version, so a host's first action sends seen 20. */
const START = 20;
/** The stamp fire left on the flight, its pods and its players. */
const FIRED = 10;
/** The stamp of every entry made before fire. */
const ENTERED = 5;
/** The host link the draft was made with, sent in X-Drafts-Host. */
const HOST = token('host');

type Reason = SeatReason;
type Miss = Reason['misses'][number];

const reason = (code: Reason['code'], rank: number, ranked: number, misses: Miss[] = [], line: number | null = null): Reason => ({ code, rank, ranked, misses, line });
const full = (cubeId: string, lostTo: 'draw' | 'priority', wanted: number, open: number): Miss => ({ cubeId, rank: 1, why: 'full', by: null, lostTo, wanted, open });
const notRunning = (cubeId: string): Miss => ({ cubeId, rank: 1, why: 'not-running', by: 'votes', lostTo: null, wanted: null, open: null });

/** A seat as fire stored it: the pod, the private fields, and the reason. The player's priority is the carry. */
type Seat = { pod: number; rank: number; avoided: boolean; carry: number; reason: Reason };
type Person = { id: number; handle: string; ballot: { ranking: string[]; avoid: string[] } | null; seat: Seat | null };
type Fixture = { people: readonly Person[]; cubes: readonly string[]; pods: readonly { id: number; cube: number }[]; holds: boolean };

/**
 * The main night: four Cubes, flight 1 running with Arcana at pod 1 (Ash, Bay, Cam, Ada, Jo) and Bramble at pod 2
 * (Sam, Elm, Fen, Ivy), every seat with the fields fire gave it, and Kit and Rue entered after staging, unseated.
 * Every player holds their own phone.
 */
const NIGHT: Fixture = {
  cubes: ['Arcana', 'Bramble', 'Cinder', 'Lantern'],
  pods: [
    { id: 1, cube: 1 },
    { id: 2, cube: 2 },
  ],
  holds: true,
  people: [
    { id: 1, handle: 'Ash', ballot: { ranking: ['1', '2'], avoid: [] }, seat: { pod: 1, rank: 1, avoided: false, carry: 0, reason: reason('first-choice', 1, 2) } },
    {
      id: 2,
      handle: 'Bay',
      ballot: { ranking: ['2', '1'], avoid: [] },
      seat: { pod: 1, rank: 2, avoided: false, carry: 1, reason: reason('later-choice', 2, 2, [full('2', 'draw', 6, 4)]) },
    },
    {
      id: 3,
      handle: 'Cam',
      ballot: { ranking: ['3', '1'], avoid: [] },
      seat: { pod: 1, rank: 2, avoided: false, carry: 0, reason: reason('later-choice', 2, 2, [notRunning('3')]) },
    },
    { id: 4, handle: 'Ada', ballot: { ranking: [], avoid: ['1'] }, seat: { pod: 1, rank: 0, avoided: true, carry: 1, reason: reason('forced-avoid', 0, 0, [], 1) } },
    { id: 5, handle: 'Jo', ballot: { ranking: [], avoid: ['1', '3'] }, seat: { pod: 1, rank: 0, avoided: true, carry: 1, reason: reason('forced-avoid', 0, 0, [], 2) } },
    { id: 6, handle: 'Sam', ballot: { ranking: ['2'], avoid: [] }, seat: { pod: 2, rank: 1, avoided: false, carry: 0, reason: reason('first-choice', 1, 1) } },
    {
      id: 7,
      handle: 'Elm',
      ballot: { ranking: ['1', '2'], avoid: [] },
      seat: { pod: 2, rank: 2, avoided: false, carry: 1, reason: reason('later-choice', 2, 2, [full('1', 'priority', 7, 5)]) },
    },
    { id: 8, handle: 'Fen', ballot: null, seat: { pod: 2, rank: 0, avoided: false, carry: 0, reason: reason('no-ballot', 0, 0) } },
    {
      id: 9,
      handle: 'Ivy',
      ballot: { ranking: ['4', '2'], avoid: ['3'] },
      seat: { pod: 2, rank: 2, avoided: false, carry: 0, reason: reason('later-choice', 2, 2, [notRunning('4')]) },
    },
    { id: 10, handle: 'Kit', ballot: { ranking: ['2', '1'], avoid: ['3'] }, seat: null },
    { id: 11, handle: 'Rue', ballot: { ranking: [], avoid: ['2'] }, seat: null },
  ],
};

/** Two players at one pod drafting Arcana, with Bramble on offer and not running. */
const PAIR: Fixture = {
  cubes: ['Arcana', 'Bramble'],
  pods: [{ id: 1, cube: 1 }],
  holds: false,
  people: [
    { id: 1, handle: 'Ash', ballot: { ranking: ['1'], avoid: [] }, seat: { pod: 1, rank: 1, avoided: false, carry: 0, reason: reason('first-choice', 1, 1) } },
    {
      id: 2,
      handle: 'Bay',
      ballot: { ranking: ['2', '1'], avoid: [] },
      seat: { pod: 1, rank: 2, avoided: false, carry: 0, reason: reason('later-choice', 2, 2, [notRunning('2')]) },
    },
  ],
};

/** A seat at its first choice, as fire gives it to a player who ranked `ranked` Cubes. */
const firstChoice = (pod: number, ranked: number): Seat => ({ pod, rank: 1, avoided: false, carry: 0, reason: reason('first-choice', 1, ranked) });

/** Three pods of two before round 1: Arcana (Ash, Bay), Bramble (Sam, Elm) and Cinder (Kit, Rue), with Lantern on offer. */
const THREE: Fixture = {
  cubes: ['Arcana', 'Bramble', 'Cinder', 'Lantern'],
  pods: [
    { id: 1, cube: 1 },
    { id: 2, cube: 2 },
    { id: 3, cube: 3 },
  ],
  holds: false,
  people: [
    { id: 1, handle: 'Ash', ballot: { ranking: ['1', '2'], avoid: [] }, seat: firstChoice(1, 2) },
    { id: 2, handle: 'Bay', ballot: { ranking: ['1'], avoid: [] }, seat: firstChoice(1, 1) },
    { id: 3, handle: 'Sam', ballot: { ranking: ['2'], avoid: [] }, seat: firstChoice(2, 1) },
    { id: 4, handle: 'Elm', ballot: { ranking: ['2'], avoid: [] }, seat: firstChoice(2, 1) },
    { id: 5, handle: 'Kit', ballot: { ranking: ['3'], avoid: [] }, seat: firstChoice(3, 1) },
    { id: 6, handle: 'Rue', ballot: { ranking: ['3'], avoid: [] }, seat: firstChoice(3, 1) },
  ],
};

/** The biggest flight a draft holds: 120 players at 11 pods, Cubes 1 to 11 running and Cube 12 on offer. */
function crowd(): Fixture {
  const names = ['Arcana', 'Bramble', 'Cinder', 'Lantern', 'Thicket', 'Willow', 'Hollow', 'Mire', 'Ember', 'Fable', 'Glade', 'Harbor'];
  const people: Person[] = [];
  for (let i = 1; i <= 120; i += 1) {
    const ranking = [String(((i - 1) % 12) + 1), String((i % 12) + 1)];
    people.push({ id: i, handle: `Guest ${i}`, ballot: { ranking, avoid: [] }, seat: { pod: ((i - 1) % 11) + 1, rank: 0, avoided: false, carry: 0, reason: reason('unranked', 0, 2) } });
  }
  return { cubes: names, pods: names.slice(0, 11).map((_, i) => ({ id: i + 1, cube: i + 1 })), holds: false, people };
}

/** A fixture laid into a fresh world, with each holding player's cookie token by player id. */
type Night = { w: World; phones: Map<string, string> };

/**
 * A fresh world holding draft 1 live at version 20, closing 20 hours from NOW, round_minutes 50, with the host link,
 * the fixture's players (each with a clean hold on their own phone when the fixture says so), Cubes, flight 1 running
 * (seed 4242, lineup_by vote), its pods as createPod makes them, and its seats. These are rows fire and joins make,
 * so they go in directly; every pod action after that goes through a route.
 */
async function night(t: TestContext, fixture: Fixture = NIGHT): Promise<Night> {
  const w = world(t);
  const [t4, t2] = [ago(4 * HOUR), ago(2 * HOUR)];
  const run = (sql: string, ...values: (string | number | null)[]) => w.db.raw.prepare(sql).run(...values);
  run(
    `INSERT INTO drafts (id, slug, title, status, door_code, door_key, door_open, version, changed_version, player_count, round_minutes,
                         is_practice, created_how, closes_at, closed_at, created_at, updated_at)
       VALUES (1, ?, 'Cube draft', 'live', 'BCDFG', 'Ab3_Cd4-Ef5_Gh6-Ij7_Kl', 1, ?, 2, ?, 50, 0, 'key', ?, NULL, ?, ?)`,
    SLUG,
    START,
    fixture.people.length,
    later(20 * HOUR),
    t4,
    t2,
  );
  run("INSERT INTO draft_hosts (id, draft_id, role, token_hash, label, how, created_at) VALUES (1, 1, 'host', ?, '', 'create', ?)", await sha256Hex(`drafts-host:${HOST}`), t4);
  fixture.cubes.forEach((name, i) => run("INSERT INTO draft_cubes (id, draft_id, cube_id, cube_name, cube_owner, created_at) VALUES (?, 1, NULL, ?, '', ?)", i + 1, name, t4));
  run(
    `INSERT INTO draft_flights (id, draft_id, number, status, seed, engine, votes, summary, lineup_by, changed_version, proposal_version,
                                overrides_version, staged_at, fired_at, created_at, updated_at)
       VALUES (1, 1, 1, 'running', 4242, 1, '{}', '{"totals":{},"notes":[]}', 'vote', ?, ?, 3, ?, ?, ?, ?)`,
    FIRED,
    FIRED,
    t2,
    t2,
    t4,
    t2,
  );
  const phones = new Map<string, string>();
  for (const person of fixture.people) {
    run(
      "INSERT INTO draft_players (id, draft_id, handle, handle_key, added_by, priority, locked, changed_version, created_at, updated_at) VALUES (?, 1, ?, ?, 'self', ?, 0, ?, ?, ?)",
      person.id,
      person.handle,
      person.handle.toLowerCase(),
      person.seat?.carry ?? 0,
      FIRED,
      t4,
      t4,
    );
    const ballot = person.ballot;
    run(
      'INSERT INTO draft_entries (draft_id, flight_id, player_id, ranking, avoid, entered_by, changed_version, created_at, updated_at) VALUES (1, 1, ?, ?, ?, ?, ?, ?, ?)',
      person.id,
      ballot ? JSON.stringify(ballot.ranking) : null,
      ballot ? JSON.stringify(ballot.avoid) : null,
      ballot ? 'player' : null,
      ENTERED,
      t4,
      t4,
    );
    if (!fixture.holds) continue;
    // The phone's cookie token; the hold stores its hash as players.ts reads it. Hold ids match player ids.
    const phone = token(`${person.handle}-phone`);
    phones.set(String(person.id), phone);
    const device = await sha256Hex(`drafts-device:${SLUG}:${phone}`);
    run('INSERT INTO draft_holds (id, draft_id, player_id, device_hash, created_at, seen_at) VALUES (?, 1, ?, ?, ?, ?)', person.id, person.id, device, t4, t4);
  }
  for (const spec of fixture.pods) {
    const seated = fixture.people.filter((person) => person.seat?.pod === spec.id);
    const state = createPod({ seed: podSeed(4242, spec.id), players: seated.map((person, i) => ({ id: String(person.id), seat: i + 1 })) });
    assert.ok(!('error' in state), `pod ${spec.id} is made`);
    run(
      `INSERT INTO draft_pods (id, draft_id, flight_id, table_number, draft_cube_id, status, state, engine, timer_round, timer_state, length_ms,
                               remaining_ms, ends_at, changed_version, created_at, updated_at)
         VALUES (?, 1, 1, ?, ?, 'seated', ?, 1, 0, 'idle', ?, ?, NULL, ?, ?, ?)`,
      spec.id,
      spec.id,
      spec.cube,
      JSON.stringify(state),
      ROUND_MS,
      ROUND_MS,
      FIRED,
      t2,
      t2,
    );
    for (const person of seated) {
      const seat = person.seat;
      if (seat === null) continue;
      run(
        'INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, rank, avoided, carry, reason, created_at) VALUES (1, 1, ?, ?, ?, ?, ?, ?, ?)',
        spec.id,
        person.id,
        seat.rank,
        seat.avoided ? 1 : 0,
        seat.carry,
        JSON.stringify(seat.reason),
        t2,
      );
    }
  }
  return { w, phones };
}

// ---------- sending writes ----------

/** A write's answer as a page reads it: the status, the refusal code and its source, the notices, the snapshot's version. */
type Sent = { status: number; error: string | null; from: string | null; notices: PodNotice[]; version: number | null; answer: WriteAnswer | null };

function sentOf(res: Answer<WriteAnswer>): Sent {
  const body = res.body;
  if (res.status === 200) return { status: 200, error: null, from: null, notices: body.notices ?? [], version: body.version, answer: body };
  // Every 409 of a draft route carries the viewer's fresh snapshot (section 7, Error codes).
  if (res.status === 409) assert.ok(body.snapshot !== undefined, `a 409 ${String(body.error)} carries the snapshot`);
  return { status: res.status, error: body.error ?? null, from: body.from ?? null, notices: [], version: body.snapshot?.version ?? null, answer: null };
}

/**
 * A host pod action as the host's page posts it: POST /api/drafts/:slug/host with the host link, a fresh action id,
 * and `seen` the current version unless given, as a host who has seen every change sends it. `db` puts another
 * database behind the route, so a race can land a rival between this write's load and its batch.
 */
async function send(n: Night, action: Record<string, unknown>, options: { seen?: number; db?: DraftsD1 } = {}): Promise<Sent> {
  const body = { actionId: n.w.actionId(), seen: options.seen ?? version(n.w), ...action };
  const env = options.db === undefined ? n.w.env : { ...n.w.env, DRAFTS_DB: options.db };
  const request = jsonRequest('POST', `/api/drafts/${SLUG}/host`, body, hostHeader(HOST));
  return sentOf(await read<WriteAnswer>(hostRoute({ request, env, params: { slug: SLUG } })));
}

/** A player's report or drop as their phone posts it: POST /api/drafts/:slug with the phone's cookie and a fresh action id. */
async function play(n: Night, playerId: string, action: Record<string, unknown>): Promise<Sent> {
  const request = jsonRequest('POST', `/api/drafts/${SLUG}`, { actionId: n.w.actionId(), ...action }, cookieHeader(n.phones.get(playerId)));
  return sentOf(await read<WriteAnswer>(playerRoute({ request, env: n.w.env, params: { slug: SLUG } })));
}

function landed(sent: Sent, what: string): Sent {
  assert.equal(sent.status, 200, `${what}: wanted it to land, got ${JSON.stringify({ ...sent, answer: undefined })}`);
  return sent;
}

function refusedWith(sent: Sent, status: number, error: string, what: string): void {
  assert.deepEqual([sent.status, sent.error], [status, error], `${what}: got ${JSON.stringify({ ...sent, answer: undefined })}`);
}

// ---------- reading rows ----------

type Row = Record<string, unknown>;

function one(w: World, sql: string, ...values: unknown[]): Row {
  const row = w.db.rows(sql, ...values)[0];
  if (row === undefined) assert.fail(`no row for ${sql}`);
  return row;
}

const version = (w: World) => Number(one(w, 'SELECT version FROM drafts WHERE id = 1').version);
const podRow = (w: World, id: number) => one(w, 'SELECT * FROM draft_pods WHERE id = ?', id);
const stateOf = (w: World, id: number): PodState => readPodState(podRow(w, id).state);
const timerOf = (w: World, id: number) => {
  const row = podRow(w, id);
  return [row.timer_round, row.timer_state, row.length_ms, row.remaining_ms, row.ends_at];
};
const seatOf = (w: World, playerId: number) => {
  const row = one(w, 'SELECT pod_id, rank, avoided, carry, reason FROM draft_seats WHERE player_id = ?', playerId);
  return { pod: row.pod_id, rank: row.rank, avoided: row.avoided, carry: row.carry, reason: JSON.parse(String(row.reason)) as unknown };
};
const playerOf = (w: World, id: number) => one(w, 'SELECT priority, changed_version FROM draft_players WHERE id = ?', id);
const playerIdOf = (w: World, handle: string) => Number(one(w, 'SELECT id FROM draft_players WHERE handle_key = ?', handle.toLowerCase()).id);
const lastAction = (w: World) => one(w, 'SELECT kind, actor, player_id, hold_id, host_id, flight_id, pod_id, detail, flag FROM draft_actions ORDER BY id DESC LIMIT 1');
const actionCount = (w: World) => w.db.rows('SELECT id FROM draft_actions').length;

/** The matches of a round that pair two players, as [a, b]. */
function pairsOf(state: PodState, round: number): [string, string][] {
  const matches = state.rounds.find((one) => one.number === round)?.matches ?? [];
  return matches.flatMap((m): [string, string][] => (m.b === null ? [] : [[m.a, m.b]]));
}

function matchOf(state: PodState, round: number, playerId: string): Match {
  const found = state.rounds.find((one) => one.number === round)?.matches.find((m) => m.a === playerId || m.b === playerId);
  if (found === undefined) assert.fail(`player ${playerId} has no match in round ${round}`);
  return found;
}

// ---------- rounds, reports and results ----------

test('start-round pairs the round and starts its timer when asked; the same round sent again is refused by the engine', async (t) => {
  const n = await night(t);
  const started = landed(await send(n, { action: 'start-round', podId: '1', round: 1, startTimer: true }), 'start-round with the timer');
  assert.equal(started.version, START + 1);
  const row = podRow(n.w, 1);
  assert.equal(stateOf(n.w, 1).rounds.length, 1);
  assert.deepEqual([row.status, row.engine, row.changed_version, row.updated_at, row.finished_at], ['playing', 1, START + 1, AT, null]);
  assert.deepEqual(timerOf(n.w, 1), [1, 'running', ROUND_MS, ROUND_MS, later(ROUND_MS)]);
  // The answer is the fresh snapshot: pod 1 plays round 1 with its clock running.
  const shown = started.answer?.pods.find((pod) => pod.id === '1');
  assert.deepEqual([shown?.status, shown?.state.rounds.length, shown?.timer.round, shown?.timer.state, shown?.timer.endsAt], ['playing', 1, 1, 'running', later(ROUND_MS)]);
  const logged = lastAction(n.w);
  assert.deepEqual([logged.kind, logged.actor, logged.host_id, logged.flight_id, logged.pod_id, logged.flag], ['start-round', 'host', 1, 1, 1, null]);
  assert.deepEqual(JSON.parse(String(logged.detail)), { podId: '1', round: 1, startTimer: true, pod: { type: 'start-round', actor: { role: 'host' }, round: 1 } });

  landed(await send(n, { action: 'start-round', podId: '2', round: 1 }), 'start-round without the timer');
  assert.deepEqual(timerOf(n.w, 2), [1, 'idle', ROUND_MS, ROUND_MS, null]);

  // A second device starts round 1 again from the view it had: the round is named, so nothing pairs twice.
  const again = await send(n, { action: 'start-round', podId: '1', round: 1 }, { seen: START });
  refusedWith(again, 409, 'wrong-round', 'round 1 again');
  assert.deepEqual([again.from, again.version], ['pod', START + 2]);
  refusedWith(await send(n, { action: 'start-round', podId: '1', round: 2 }), 409, 'round-open', 'round 2 while round 1 is open');
  refusedWith(await send(n, { action: 'start-round', podId: '9', round: 1 }), 404, 'gone', 'a pod that is not there');
  assert.equal(version(n.w), START + 2);
});

test('a player report goes through the player route and the shared pod step: the first lands flagged, an agreeing one writes nothing, a different one is a dispute', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'start-round', podId: '2', round: 1 }), 'start-round');
  const [a, b] = pairsOf(stateOf(n.w, 2), 1)[0];
  // A re-attach from another browser left b's only hold contested, so b has no clean hold: a's report is flagged unheld.
  n.w.db.raw.prepare('UPDATE draft_holds SET contested = 1 WHERE player_id = ?').run(Number(b));
  const result = { kind: 'games', won: 2, lost: 1 };
  landed(await play(n, a, { action: 'report', podId: '2', round: 1, result }), 'the first report');
  const v = version(n.w);
  const first = matchOf(stateOf(n.w, 2), 1, a);
  assert.deepEqual([first.result?.winner, first.result?.games, first.reportedBy], ['a', { a: 2, b: 1, drawn: 0 }, a]);
  assert.equal(podRow(n.w, 2).changed_version, v);
  const logged = lastAction(n.w);
  assert.deepEqual(
    [logged.kind, logged.actor, logged.player_id, logged.hold_id, logged.host_id, logged.flight_id, logged.pod_id, logged.flag],
    ['report', 'player', Number(a), Number(a), null, 1, 2, 'unheld'],
  );
  assert.deepEqual(JSON.parse(String(logged.detail)), {
    podId: '2',
    round: 1,
    pod: { type: 'report', actor: { role: 'player', id: a }, round: 1, player: a, result },
  });

  // A contested hold may still report.
  const agreeing = landed(await play(n, b, { action: 'report', podId: '2', round: 1, result: { kind: 'games', won: 1, lost: 2 } }), 'the agreeing report');
  assert.deepEqual(agreeing.notices, [{ kind: 'same-report' }]);
  assert.equal(agreeing.version, v);
  assert.deepEqual([version(n.w), lastAction(n.w).player_id], [v, Number(a)], 'a report that changes nothing writes nothing');

  const disputed = landed(await play(n, b, { action: 'report', podId: '2', round: 1, result: { kind: 'games', won: 2, lost: 0 } }), 'the different report');
  assert.deepEqual(disputed.notices, [{ kind: 'dispute', round: 1, table: first.table }]);
  const after = matchOf(stateOf(n.w, 2), 1, a);
  assert.deepEqual([after.result?.winner, after.dispute?.by], ['a', b], 'the first result stands, with the dispute beside it');
  assert.deepEqual([lastAction(n.w).player_id, lastAction(n.w).flag], [Number(b), 'contested'], 'a report through a contested hold is flagged');
  assert.equal(version(n.w), v + 1);
});

test('set-result stores a result and null clears it; in the fix window after an expiry close it still lands', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'start-round', podId: '2', round: 1 }), 'start-round');
  const [a] = pairsOf(stateOf(n.w, 2), 1)[0];
  const win = { kind: 'games', won: 2, lost: 0 };
  landed(await send(n, { action: 'set-result', podId: '2', round: 1, playerId: a, result: win }), 'set-result');
  const set = matchOf(stateOf(n.w, 2), 1, a);
  assert.deepEqual([set.result?.winner, set.result?.games, set.reportedBy], ['a', { a: 2, b: 0, drawn: 0 }, 'host']);
  assert.equal(podRow(n.w, 2).changed_version, version(n.w));

  landed(await send(n, { action: 'set-result', podId: '2', round: 1, playerId: a, result: null }), 'set-result null');
  assert.deepEqual([matchOf(stateOf(n.w, 2), 1, a).result, matchOf(stateOf(n.w, 2), 1, a).reportedBy], [null, null]);
  landed(await send(n, { action: 'set-result', podId: '2', round: 1, playerId: a, result: win }), 'set-result again');

  // An hour past closes_at, the next write closes the draft first; set-result is a fix, so it goes ahead.
  const seen = version(n.w);
  t.mock.timers.setTime(NOW.getTime() + 21 * HOUR);
  landed(await send(n, { action: 'set-result', podId: '2', round: 1, playerId: a, result: { kind: 'games', won: 0, lost: 2 } }, { seen }), 'set-result in the fix window');
  assert.equal(one(n.w, 'SELECT status FROM drafts WHERE id = 1').status, 'closed');
  assert.equal(matchOf(stateOf(n.w, 2), 1, a).result?.winner, 'b');
  refusedWith(await send(n, { action: 'drop', podId: '2', playerId: a }), 409, 'closed', 'drop is no fix');
});

test('the timer starts, pauses, extends and resets as the clock moves, stamps nothing, and refuses a round or an op that does not fit', async (t) => {
  const n = await night(t);
  const timer = (op: string, extra: Record<string, unknown> = {}) => send(n, { action: 'timer', podId: '1', round: 0, op, ...extra });
  refusedWith(await send(n, { action: 'timer', podId: '1', round: 1, op: 'start' }), 409, 'timer', 'a round the timer is not on');
  refusedWith(await timer('pause'), 409, 'timer', 'pause while idle');
  refusedWith(await timer('resume'), 409, 'timer', 'resume while idle');
  assert.deepEqual(timerOf(n.w, 1), [0, 'idle', ROUND_MS, ROUND_MS, null], 'a refused op leaves the clock idle');

  landed(await timer('start'), 'start');
  assert.deepEqual(timerOf(n.w, 1), [0, 'running', ROUND_MS, ROUND_MS, later(ROUND_MS)]);
  const logged = lastAction(n.w);
  assert.deepEqual([logged.kind, logged.flight_id, logged.pod_id, JSON.parse(String(logged.detail))], ['timer', 1, 1, { podId: '1', round: 0, op: 'start' }]);

  t.mock.timers.setTime(NOW.getTime() + 10 * MINUTE);
  landed(await timer('pause'), 'pause');
  assert.deepEqual(timerOf(n.w, 1), [0, 'paused', ROUND_MS, 40 * MINUTE, null]);
  refusedWith(await timer('start'), 409, 'timer', 'start while paused');
  // A second pause, say from another device, would find no ends_at to count from; it is refused, and the clock keeps its 40 minutes.
  refusedWith(await timer('pause'), 409, 'timer', 'pause while paused');
  assert.deepEqual(timerOf(n.w, 1), [0, 'paused', ROUND_MS, 40 * MINUTE, null]);
  landed(await timer('extend', { seconds: 300 }), 'extend while paused');
  assert.deepEqual(timerOf(n.w, 1), [0, 'paused', ROUND_MS, 45 * MINUTE, null]);

  t.mock.timers.setTime(NOW.getTime() + 15 * MINUTE);
  landed(await timer('resume'), 'resume');
  assert.deepEqual(timerOf(n.w, 1), [0, 'running', ROUND_MS, 45 * MINUTE, later(60 * MINUTE)]);
  landed(await timer('extend', { seconds: 120 }), 'extend while running');
  assert.deepEqual(timerOf(n.w, 1)[4], later(62 * MINUTE));
  landed(await timer('extend', { seconds: -3600 }), 'take an hour off');
  assert.deepEqual(timerOf(n.w, 1)[4], later(15 * MINUTE), 'ends_at never moves before now');

  // Five minutes past ends_at the time is up; a pause then keeps nothing left.
  t.mock.timers.setTime(NOW.getTime() + 20 * MINUTE);
  landed(await timer('pause'), 'pause after the time is up');
  assert.deepEqual(timerOf(n.w, 1), [0, 'paused', ROUND_MS, 0, null]);
  const v = version(n.w);
  const below = landed(await timer('extend', { seconds: -60 }), 'extend below 0 while paused');
  assert.deepEqual(timerOf(n.w, 1)[3], 0, 'the time left never goes below 0');
  assert.deepEqual([below.version, version(n.w)], [v, v], 'nothing changed, so nothing is written');

  // A host changed round_minutes; reset takes the new length.
  n.w.db.exec('UPDATE drafts SET round_minutes = 30 WHERE id = 1');
  landed(await timer('reset'), 'reset');
  assert.deepEqual(timerOf(n.w, 1), [0, 'idle', 30 * MINUTE, 30 * MINUTE, null]);
  const w = version(n.w);
  const again = landed(await timer('reset'), 'reset again');
  assert.equal(again.version, w, 'a reset that changes nothing writes nothing');
  // start, pause, extend, resume, extend, extend, pause, reset: eight writes landed.
  assert.equal(version(n.w), START + 8);
  assert.equal(podRow(n.w, 1).changed_version, FIRED, 'timer writes never stamp the pod');
});

test('the timer takes no op on a finished pod, 409 finished from the pod, until the pod is reopened', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'finish-pod', podId: '1' }), 'finish pod 1');
  const clock = timerOf(n.w, 1);
  assert.deepEqual(clock, [0, 'idle', ROUND_MS, 0, null], 'finish left the clock idle with nothing left');
  const before = n.w.db.dump();
  for (const body of [{ op: 'start' }, { op: 'pause' }, { op: 'resume' }, { op: 'extend', seconds: 300 }, { op: 'reset' }]) {
    const sent = await send(n, { action: 'timer', podId: '1', round: 0, ...body });
    refusedWith(sent, 409, 'finished', `${body.op} on a finished pod`);
    assert.equal(sent.from, 'pod', 'the page reads the words for a finished pod');
  }
  // The finished check comes before the round check, so an old view of the round gets the same answer.
  refusedWith(await send(n, { action: 'timer', podId: '1', round: 1, op: 'start' }), 409, 'finished', 'a round the clock is not on');
  assert.deepEqual(n.w.db.dump(), before, 'nothing written');
  // Another pod of the flight, still playing, keeps its clock.
  landed(await send(n, { action: 'timer', podId: '2', round: 0, op: 'start' }), 'start at pod 2');
  landed(await send(n, { action: 'reopen-pod', podId: '1' }), 'reopen pod 1');
  landed(await send(n, { action: 'timer', podId: '1', round: 0, op: 'reset' }), 'reset after the reopen');
  landed(await send(n, { action: 'timer', podId: '1', round: 0, op: 'start' }), 'start after the reopen');
  assert.deepEqual(timerOf(n.w, 1), [0, 'running', ROUND_MS, ROUND_MS, later(ROUND_MS)]);
});

test("start-round takes the round's length from round_minutes as it is now, and a reset in round 1 leaves the clock idle on round 1", async (t) => {
  const n = await night(t);
  // The pods were fired with 50-minute rounds; a host has changed round_minutes to 30 since.
  n.w.db.exec('UPDATE drafts SET round_minutes = 30 WHERE id = 1');
  landed(await send(n, { action: 'start-round', podId: '1', round: 1, startTimer: true }), 'start-round with the timer');
  assert.deepEqual(timerOf(n.w, 1), [1, 'running', 30 * MINUTE, 30 * MINUTE, later(30 * MINUTE)]);

  t.mock.timers.setTime(NOW.getTime() + 10 * MINUTE);
  landed(await send(n, { action: 'timer', podId: '1', round: 1, op: 'reset' }), 'reset in round 1');
  assert.deepEqual(timerOf(n.w, 1), [1, 'idle', 30 * MINUTE, 30 * MINUTE, null], 'reset keeps the round');
  // So a host who names round 1, as the page shows it, can start the clock again.
  landed(await send(n, { action: 'timer', podId: '1', round: 1, op: 'start' }), 'start, naming round 1');
  assert.deepEqual(timerOf(n.w, 1), [1, 'running', 30 * MINUTE, 30 * MINUTE, later(40 * MINUTE)]);
});

test("drop concedes the dropped player's open match and reinstate reopens it; the player's own drop through the player route does the same", async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'start-round', podId: '2', round: 1 }), 'start-round');
  const [a, b] = pairsOf(stateOf(n.w, 2), 1)[0];
  const dropped = landed(await send(n, { action: 'drop', podId: '2', playerId: a, won: 1 }), 'drop');
  assert.deepEqual(dropped.notices, [{ kind: 'conceded', round: 1, winner: b }]);
  const after = stateOf(n.w, 2);
  const match = matchOf(after, 1, a);
  assert.deepEqual([after.players.find((p) => p.id === a)?.droppedAfter, match.result?.winner, match.result?.how], [1, 'b', 'dropped']);
  assert.equal(podRow(n.w, 2).changed_version, version(n.w));

  const back = landed(await send(n, { action: 'reinstate', podId: '2', playerId: a }), 'reinstate');
  assert.deepEqual(back.notices, [{ kind: 'reopened', round: 1, table: match.table }]);
  const reopened = stateOf(n.w, 2);
  assert.deepEqual([reopened.players.find((p) => p.id === a)?.droppedAfter, matchOf(reopened, 1, a).result], [null, null]);
  refusedWith(await send(n, { action: 'reinstate', podId: '2', playerId: a }), 409, 'not-dropped', 'reinstate twice');

  // The player drops from their own phone: the same shared pod step, with the player as actor.
  const own = landed(await play(n, a, { action: 'drop', podId: '2', won: 1 }), "the player's own drop");
  assert.deepEqual(own.notices, [{ kind: 'conceded', round: 1, winner: b }]);
  assert.equal(stateOf(n.w, 2).players.find((p) => p.id === a)?.droppedAfter, 1);
  const logged = lastAction(n.w);
  assert.deepEqual([logged.kind, logged.actor, logged.player_id, logged.hold_id, logged.host_id, logged.pod_id], ['drop', 'player', Number(a), Number(a), null, 2]);
  assert.deepEqual(JSON.parse(String(logged.detail)), { podId: '2', won: 1, pod: { type: 'drop', actor: { role: 'player', id: a }, player: a, won: 1 } });
});

// ---------- late seats and moves ----------

test('add-late seats a walk-up who takes losses, making the entry; entered players get host-seated rank, avoided and carry, and priority', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'start-round', podId: '1', round: 1 }), 'start-round');
  // A walk-up after fire is add-player first: a player row and no entry, since the flight has fired.
  landed(await send(n, { action: 'add-player', handle: 'Nell' }), 'add-player');
  const nell = playerIdOf(n.w, 'Nell');
  assert.equal(n.w.db.rows('SELECT player_id FROM draft_entries WHERE player_id = ?', nell).length, 0);

  const walkUp = landed(await send(n, { action: 'add-late', podId: '1', playerId: String(nell) }), 'add-late of the walk-up');
  const v = version(n.w);
  assert.deepEqual(walkUp.notices, [{ kind: 'late', missed: [1] }]);
  const state = stateOf(n.w, 1);
  assert.deepEqual(state.players.find((p) => p.id === String(nell)), { id: String(nell), seat: 6, missed: [1], droppedAfter: null });
  const standing = podStandings(state).rows.find((row) => row.player === String(nell));
  assert.deepEqual([standing?.losses, standing?.missed], [1, 1], 'the missed round counts as a loss');
  assert.deepEqual(one(n.w, 'SELECT ranking, avoid, entered_by, changed_version FROM draft_entries WHERE player_id = ?', nell), {
    ranking: null,
    avoid: null,
    entered_by: null,
    changed_version: v,
  });
  assert.equal(one(n.w, 'SELECT changed_version FROM draft_flights WHERE id = 1').changed_version, v, 'a new entry stamps the flight');
  assert.deepEqual(seatOf(n.w, nell), { pod: 1, rank: 0, avoided: 0, carry: 0, reason: reason('host-seated', 0, 0) });
  assert.deepEqual(playerOf(n.w, nell), { priority: 0, changed_version: v });
  assert.equal(podRow(n.w, 1).changed_version, v);
  assert.deepEqual(JSON.parse(String(lastAction(n.w).detail)), {
    podId: '1',
    playerId: String(nell),
    pod: { type: 'add-late', actor: { role: 'host' }, player: String(nell) },
  });

  // Kit ranked Bramble then Arcana: at Arcana, rank 2; Bramble runs, so the carry is 1.
  landed(await send(n, { action: 'add-late', podId: '1', playerId: '10' }), 'add-late of Kit');
  const w = version(n.w);
  assert.deepEqual(seatOf(n.w, 10), { pod: 1, rank: 2, avoided: 0, carry: 1, reason: reason('host-seated', 2, 2) });
  assert.deepEqual(playerOf(n.w, 10), { priority: 1, changed_version: w });
  assert.equal(one(n.w, 'SELECT changed_version FROM draft_entries WHERE player_id = 10').changed_version, ENTERED, 'an entry already there stays');
  assert.equal(one(n.w, 'SELECT changed_version FROM draft_flights WHERE id = 1').changed_version, v, 'no entry made, no flight stamp');

  // Rue marked Bramble: seated there at a free seat she is named for, avoided, with the carry raised.
  const rue = landed(await send(n, { action: 'add-late', podId: '2', playerId: '11', seat: 6 }), 'add-late of Rue');
  assert.deepEqual(rue.notices, []);
  assert.deepEqual(stateOf(n.w, 2).players.find((p) => p.id === '11'), { id: '11', seat: 6, missed: [], droppedAfter: null });
  assert.deepEqual(seatOf(n.w, 11), { pod: 2, rank: 0, avoided: 1, carry: 1, reason: reason('host-seated', 0, 0) });
  assert.equal(playerOf(n.w, 11).priority, 1);
});

test('add-late refuses a player seated in the flight, one not in the draft, a pod not there and a seat taken; a rival seat between load and batch is seated', async (t) => {
  const n = await night(t);
  const before = version(n.w);
  refusedWith(await send(n, { action: 'add-late', podId: '2', playerId: '1' }), 409, 'seated', 'Ash has a seat');
  refusedWith(await send(n, { action: 'add-late', podId: '2', playerId: '99' }), 404, 'gone', 'no such player');
  refusedWith(await send(n, { action: 'add-late', podId: '9', playerId: '10' }), 404, 'gone', 'no such pod');
  const taken = await send(n, { action: 'add-late', podId: '2', playerId: '10', seat: 1 });
  refusedWith(taken, 409, 'seat-taken', 'seat 1 is Sam');
  assert.equal(taken.from, 'pod');
  assert.equal(version(n.w), before);

  // Another host seats Kit at pod 1 after this add-late loaded: the seat index refuses the batch (classify step 7).
  const raced = withRival(n.w.db, /SELECT pod_id FROM draft_seats WHERE flight_id/, async () => {
    landed(await send(n, { action: 'add-late', podId: '1', playerId: '10' }), 'the rival add-late');
  });
  refusedWith(await send(n, { action: 'add-late', podId: '2', playerId: '10' }, { db: raced, seen: before }), 409, 'seated', 'the add-late that lost');
  assert.equal(raced.rival.ran, 1);
  assert.deepEqual([seatOf(n.w, 10).pod, version(n.w)], [1, before + 1]);
  assert.deepEqual(logLines(n.w.log), [], 'nothing logged');
});

test('add-late and set-pod-cube both land on a flight that remove-from-pod and remove-players left with one entry', async (t) => {
  const n = await night(t, PAIR);
  landed(await send(n, { action: 'remove-from-pod', podId: '1', playerId: '2' }), 'remove-from-pod');
  assert.equal(n.w.db.rows('SELECT player_id FROM draft_seats WHERE player_id = 2').length, 0);
  assert.deepEqual(stateOf(n.w, 1).players.map((p) => p.id), ['1']);
  assert.equal(playerOf(n.w, 2).priority, 0);
  // Unseated now, so remove-players may take the player away, and their entry goes with them.
  landed(await send(n, { action: 'remove-players', playerIds: ['2'] }), 'remove-players');
  assert.deepEqual(n.w.db.rows('SELECT player_id FROM draft_entries'), [{ player_id: 1 }]);

  landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '2' }), 'set-pod-cube with one entry');
  assert.deepEqual(seatOf(n.w, 1), { pod: 1, rank: 0, avoided: 0, carry: 0, reason: reason('host-moved', 0, 1) });
  landed(await send(n, { action: 'add-player', handle: 'Cam' }), 'add-player');
  const cam = playerIdOf(n.w, 'Cam');
  landed(await send(n, { action: 'add-late', podId: '1', playerId: String(cam) }), 'add-late with one entry');
  assert.deepEqual(seatOf(n.w, cam), { pod: 1, rank: 0, avoided: 0, carry: 0, reason: reason('host-seated', 0, 0) });
  landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '1' }), 'set-pod-cube back with two entries');
  assert.deepEqual(seatOf(n.w, 1), { pod: 1, rank: 1, avoided: 0, carry: 0, reason: reason('host-moved', 1, 1) });
  assert.deepEqual(logLines(n.w.log), [], 'nothing logged');
  assert.equal(n.w.db.rows('SELECT id FROM draft_errors').length, 0);
});

test('move-to-pod before round 1 moves the seat as host-moved and sets the priority; once a round is paired it is refused started', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'move-to-pod', podId: '1', toPodId: '2', playerId: '2' }), 'move Bay to pod 2');
  const v = version(n.w);
  assert.deepEqual(stateOf(n.w, 1).players.map((p) => p.id), ['1', '3', '4', '5']);
  assert.deepEqual(stateOf(n.w, 2).players.map((p) => [p.id, p.seat]), [['6', 1], ['7', 2], ['8', 3], ['9', 4], ['2', 5]]);
  // Bay ranked Bramble first, and Bramble runs: rank 1, carry 0, so her priority falls from 1.
  assert.deepEqual(seatOf(n.w, 2), { pod: 2, rank: 1, avoided: 0, carry: 0, reason: reason('host-moved', 1, 2) });
  assert.deepEqual(playerOf(n.w, 2), { priority: 0, changed_version: v });
  assert.deepEqual([podRow(n.w, 1).changed_version, podRow(n.w, 2).changed_version], [v, v]);
  const logged = lastAction(n.w);
  assert.deepEqual([logged.flight_id, logged.pod_id, JSON.parse(String(logged.detail))], [1, 1, { podId: '1', toPodId: '2', playerId: '2' }]);

  refusedWith(await send(n, { action: 'move-to-pod', podId: '2', toPodId: '2', playerId: '2' }), 400, 'bad', 'a move to the pod it leaves');
  refusedWith(await send(n, { action: 'move-to-pod', podId: '1', toPodId: '2', playerId: '6' }), 409, 'unknown-player', 'Sam is not at pod 1');
  refusedWith(await send(n, { action: 'move-to-pod', podId: '1', toPodId: '9', playerId: '1' }), 404, 'gone', 'no such pod');
  landed(await send(n, { action: 'start-round', podId: '2', round: 1 }), 'round 1 at pod 2');
  const after = version(n.w);
  refusedWith(await send(n, { action: 'move-to-pod', podId: '1', toPodId: '2', playerId: '1' }), 409, 'started', 'a move once a pod of the flight paired');
  assert.equal(version(n.w), after);
});

test("move-to-pod works out the moved seat's carry with the Cubes at every pod of the flight: a better choice running elsewhere raises it", async (t) => {
  const n = await night(t);
  // Ash ranked Arcana then Bramble. At Bramble she is at rank 2 while Arcana still runs at pod 1, so her carry is 1.
  landed(await send(n, { action: 'move-to-pod', podId: '1', toPodId: '2', playerId: '1' }), 'move Ash to pod 2');
  const v = version(n.w);
  assert.deepEqual(seatOf(n.w, 1), { pod: 2, rank: 2, avoided: 0, carry: 1, reason: reason('host-moved', 2, 2) });
  assert.deepEqual(playerOf(n.w, 1), { priority: 1, changed_version: v });
});

test('move-to-pod between two seated pods lands while a third pod finished before its round 1, which paired no round; the engine refuses a move from or to that pod as finished; once it pairs a round and finishes, every move is refused started', async (t) => {
  const n = await night(t, THREE);
  landed(await send(n, { action: 'finish-pod', podId: '3' }), 'pod 3 finished before its round 1');
  assert.deepEqual([podRow(n.w, 3).status, stateOf(n.w, 3).rounds], ['finished', []]);
  landed(await send(n, { action: 'move-to-pod', podId: '1', toPodId: '2', playerId: '1' }), 'a move between the seated pods');
  assert.deepEqual([stateOf(n.w, 1).players.map((p) => p.id), stateOf(n.w, 2).players.map((p) => p.id)], [['2'], ['3', '4', '1']]);
  // Ash ranked Arcana first, and Arcana still runs at pod 1.
  assert.deepEqual(seatOf(n.w, 1), { pod: 2, rank: 2, avoided: 0, carry: 1, reason: reason('host-moved', 2, 2) });

  const v = version(n.w);
  const from = await send(n, { action: 'move-to-pod', podId: '3', toPodId: '2', playerId: '5' });
  refusedWith(from, 409, 'finished', 'a move from the finished pod');
  const to = await send(n, { action: 'move-to-pod', podId: '2', toPodId: '3', playerId: '3' });
  refusedWith(to, 409, 'finished', 'a move to the finished pod');
  assert.deepEqual([from.from, to.from, version(n.w)], ['pod', 'pod', v]);

  // Reopened, pod 3 pairs round 1 and finishes again: a pod that paired a round counts, finished or not.
  landed(await send(n, { action: 'reopen-pod', podId: '3' }), 'reopen pod 3');
  landed(await send(n, { action: 'start-round', podId: '3', round: 1 }), 'round 1 at pod 3');
  for (const [a] of pairsOf(stateOf(n.w, 3), 1)) {
    landed(await send(n, { action: 'set-result', podId: '3', round: 1, playerId: a, result: { kind: 'games', won: 2, lost: 0 } }), `result for ${a}`);
  }
  landed(await send(n, { action: 'finish-pod', podId: '3' }), 'pod 3 finished after its round 1');
  assert.deepEqual([podRow(n.w, 3).status, stateOf(n.w, 3).rounds.length], ['finished', 1]);
  const after = version(n.w);
  refusedWith(await send(n, { action: 'move-to-pod', podId: '2', toPodId: '1', playerId: '1' }), 409, 'started', 'a move once a finished pod paired a round');
  assert.deepEqual([seatOf(n.w, 1).pod, version(n.w)], [2, after]);
});

test("a start-round on a third pod landing between a move-to-pod's load and its batch makes the move 409 started (flight unstarted), writing nothing", async (t) => {
  const n = await night(t, THREE);
  // The move loads and checks pods 1 and 2 and stamps only those two; the flight unstarted line sees pod 3 too.
  const raced = withRival(n.w.db, /SELECT id, seed, status FROM draft_flights/, async () => {
    landed(await send(n, { action: 'start-round', podId: '3', round: 1 }), 'the rival start-round at pod 3');
  });
  refusedWith(await send(n, { action: 'move-to-pod', podId: '1', toPodId: '2', playerId: '1' }, { db: raced, seen: START }), 409, 'started', 'the move after the rival');
  assert.equal(raced.rival.ran, 1);
  assert.deepEqual([stateOf(n.w, 1).players.map((p) => p.id), stateOf(n.w, 2).players.map((p) => p.id)], [['1', '2'], ['3', '4']]);
  assert.deepEqual([seatOf(n.w, 1).pod, playerOf(n.w, 1).changed_version, podRow(n.w, 3).status, version(n.w)], [1, FIRED, 'playing', START + 1]);
  assert.deepEqual(logLines(n.w.log), [], 'a refused move logs nothing');
});

// ---------- a pod's Cube (decisions 61 and 62) ----------

test('set-pod-cube decided live rewrites every seat of the flight, the priorities that change, lineup_by, and every pod stamp', async (t) => {
  const n = await night(t);
  const sent = landed(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '3' }), 'Cinder at pod 2');
  const v = START + 1;
  assert.equal(version(n.w), v);
  assert.equal(podRow(n.w, 2).draft_cube_id, 3);
  assert.equal(sent.answer?.pods.find((pod) => pod.id === '2')?.cubeId, '3', 'the answer shows the new Cube');
  // Running after the change: Arcana and Cinder.
  const want: Record<number, { pod: number; rank: number; avoided: number; carry: number; reason: Reason }> = {
    1: { pod: 1, rank: 1, avoided: 0, carry: 0, reason: reason('first-choice', 1, 2) },
    // Its miss named Bramble, which no longer runs; Arcana is now its best running choice.
    2: { pod: 1, rank: 2, avoided: 0, carry: 0, reason: reason('later-choice', 2, 2) },
    // Its miss named Cinder, which runs now: a better choice runs elsewhere, so the carry rises.
    3: { pod: 1, rank: 2, avoided: 0, carry: 1, reason: reason('later-choice', 2, 2) },
    // Marked seats: a forced-avoid claim was made for the old Cubes.
    4: { pod: 1, rank: 0, avoided: 1, carry: 1, reason: reason('avoided-after-change', 0, 0) },
    5: { pod: 1, rank: 0, avoided: 1, carry: 1, reason: reason('avoids-all-running', 0, 0) },
    // The pod's own seats are host-moved at Cinder.
    6: { pod: 2, rank: 0, avoided: 0, carry: 0, reason: reason('host-moved', 0, 1) },
    7: { pod: 2, rank: 0, avoided: 0, carry: 1, reason: reason('host-moved', 0, 2) },
    8: { pod: 2, rank: 0, avoided: 0, carry: 0, reason: reason('host-moved', 0, 0) },
    9: { pod: 2, rank: 0, avoided: 1, carry: 1, reason: reason('host-moved', 0, 2) },
  };
  for (const [id, seat] of Object.entries(want)) assert.deepEqual(seatOf(n.w, Number(id)), seat, `the seat of player ${id}`);
  // Priorities follow the carry; only the players whose priority changed are stamped.
  const stamped = new Set([2, 3, 9]);
  for (let id = 1; id <= 11; id += 1) {
    const carry = want[id]?.carry ?? 0;
    assert.deepEqual(playerOf(n.w, id), { priority: carry, changed_version: stamped.has(id) ? v : FIRED }, `player ${id}`);
  }
  const flight = one(n.w, 'SELECT lineup_by, changed_version FROM draft_flights WHERE id = 1');
  assert.deepEqual(flight, { lineup_by: 'host', changed_version: FIRED });
  assert.deepEqual([podRow(n.w, 1).changed_version, podRow(n.w, 2).changed_version], [v, v], 'every pod of the flight is stamped');
  const logged = lastAction(n.w);
  assert.deepEqual([logged.kind, logged.flight_id, logged.pod_id, JSON.parse(String(logged.detail))], ['set-pod-cube', 1, 2, { podId: '2', cubeId: '3' }]);
});

test('set-pod-cube refuses a Cube at another pod of the flight and one not in the draft, and writes nothing for the Cube already there', async (t) => {
  const n = await night(t);
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '1' }), 409, 'in-use', 'Arcana is at pod 1');
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '99' }), 404, 'gone', 'no such Cube');
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '9', cubeId: '3' }), 404, 'gone', 'no such pod');
  const same = landed(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '2' }), 'the Cube already there');
  assert.equal(same.version, START);
  assert.deepEqual([version(n.w), actionCount(n.w)], [START, 0]);
});

test('set-pod-cube in the fix window changes only the Cube', async (t) => {
  const n = await night(t);
  const seen = version(n.w);
  t.mock.timers.setTime(NOW.getTime() + 21 * HOUR);
  landed(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '3' }, { seen }), 'set-pod-cube after an expiry close');
  // The close is version 21; the fix is 22.
  assert.deepEqual(one(n.w, 'SELECT status, version FROM drafts WHERE id = 1'), { status: 'closed', version: START + 2 });
  assert.deepEqual([podRow(n.w, 2).draft_cube_id, podRow(n.w, 2).changed_version, podRow(n.w, 1).changed_version], [3, START + 2, FIRED]);
  assert.deepEqual(n.w.db.rows('SELECT DISTINCT rank, avoided, carry, reason FROM draft_seats'), [{ rank: null, avoided: null, carry: null, reason: null }]);
  assert.deepEqual(n.w.db.rows('SELECT DISTINCT priority, changed_version FROM draft_players'), [{ priority: 0, changed_version: FIRED }]);
  assert.equal(one(n.w, 'SELECT lineup_by FROM draft_flights WHERE id = 1').lineup_by, null);
});

test("set-pod-cube in the fix window holds only its own pod's stamp: after a result fixed at pod 1, a Cube fix at pod 2 from the same view lands", async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'start-round', podId: '1', round: 1 }), 'round 1 at pod 1');
  const seen = version(n.w);
  const [a] = pairsOf(stateOf(n.w, 1), 1)[0];
  t.mock.timers.setTime(NOW.getTime() + 21 * HOUR);
  landed(await send(n, { action: 'set-result', podId: '1', round: 1, playerId: a, result: { kind: 'games', won: 2, lost: 0 } }, { seen }), 'a result fixed after an expiry close');
  assert.ok(Number(podRow(n.w, 1).changed_version) > seen, 'pod 1 changed after the view');
  // A second host, whose view is from before the close and the result, fixes pod 2's Cube: pod 2 has not changed since.
  landed(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '3' }, { seen }), 'the Cube fix at pod 2');
  assert.deepEqual(one(n.w, 'SELECT status, version FROM drafts WHERE id = 1'), { status: 'closed', version: seen + 3 });
  assert.deepEqual([podRow(n.w, 2).draft_cube_id, podRow(n.w, 2).changed_version], [3, seen + 3]);
});

test('in the fix window, a rival set-pod-cube putting the same Cube at another pod between the load and the batch makes set-pod-cube 409 in-use, never a logged conflict', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'close' }), 'the host closes the draft');
  const seen = version(n.w);
  const raced = withRival(n.w.db, /SELECT player_id, pod_id, rank, avoided, reason FROM draft_seats/, async () => {
    landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '3' }), 'the rival puts Cinder at pod 1');
  });
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '3' }, { db: raced, seen }), 409, 'in-use', 'Cinder at pod 2 after the rival');
  assert.equal(raced.rival.ran, 1);
  assert.deepEqual([podRow(n.w, 1).draft_cube_id, podRow(n.w, 2).draft_cube_id, podRow(n.w, 2).changed_version, version(n.w)], [3, 2, FIRED, seen + 1]);
  assert.deepEqual([logLines(n.w.log), n.w.db.rows('SELECT id FROM draft_errors').length], [[], 0], 'an in-use refusal logs nothing');
});

// ---------- set-pod-cube with swapWith: two pods trade Cubes in one write ----------

const cubesAt = (w: World) => w.db.rows('SELECT id, draft_cube_id FROM draft_pods ORDER BY id').map((row) => row.draft_cube_id);

test('set-pod-cube with swapWith, decided live, trades the two Cubes with no spare: both pods are host-moved, other seats are kept, every pod is stamped', async (t) => {
  const n = await night(t, THREE);
  // No spare Cube: Lantern leaves the draft, so every Cube on offer sits at a pod.
  n.w.db.exec('DELETE FROM draft_cubes WHERE id = 4');
  const sent = landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '2', swapWith: '2' }), 'pods 1 and 2 trade Cubes');
  const v = START + 1;
  assert.equal(version(n.w), v);
  assert.deepEqual(cubesAt(n.w), [2, 1, 3]);
  assert.deepEqual(
    sent.answer?.pods.map((pod) => [pod.id, pod.cubeId]),
    [
      ['1', '2'],
      ['2', '1'],
      ['3', '3'],
    ],
    'the answer shows both new Cubes',
  );
  const want: Record<number, { pod: number; rank: number; avoided: number; carry: number; reason: Reason }> = {
    // Pod 1 drafts Bramble now. Ash ranked it second; Arcana, the first choice, still runs, so the carry rises.
    1: { pod: 1, rank: 2, avoided: 0, carry: 1, reason: reason('host-moved', 2, 2) },
    2: { pod: 1, rank: 0, avoided: 0, carry: 1, reason: reason('host-moved', 0, 1) },
    // Pod 2 drafts Arcana now.
    3: { pod: 2, rank: 0, avoided: 0, carry: 1, reason: reason('host-moved', 0, 1) },
    4: { pod: 2, rank: 0, avoided: 0, carry: 1, reason: reason('host-moved', 0, 1) },
    // Pod 3 kept its Cube, and the Cubes that run are the same three, so its seats read as before.
    5: { pod: 3, rank: 1, avoided: 0, carry: 0, reason: reason('first-choice', 1, 1) },
    6: { pod: 3, rank: 1, avoided: 0, carry: 0, reason: reason('first-choice', 1, 1) },
  };
  for (const [id, seat] of Object.entries(want)) assert.deepEqual(seatOf(n.w, Number(id)), seat, `the seat of player ${id}`);
  for (let id = 1; id <= 6; id += 1) {
    assert.deepEqual(playerOf(n.w, id), { priority: want[id].carry, changed_version: id <= 4 ? v : FIRED }, `player ${id}: only a changed priority is stamped`);
  }
  assert.deepEqual(one(n.w, 'SELECT lineup_by, changed_version FROM draft_flights WHERE id = 1'), { lineup_by: 'host', changed_version: FIRED });
  assert.deepEqual([1, 2, 3].map((id) => podRow(n.w, id).changed_version), [v, v, v], 'every pod of the flight is stamped');
  const logged = lastAction(n.w);
  assert.deepEqual([logged.kind, logged.flight_id, logged.pod_id, JSON.parse(String(logged.detail))], ['set-pod-cube', 1, 1, { podId: '1', cubeId: '2', swapWith: '2' }]);
  assert.deepEqual(n.w.db.rows('PRAGMA foreign_key_check'), [], 'every pod names a real Cube');
  assert.deepEqual([logLines(n.w.log), n.w.db.rows('SELECT id FROM draft_errors').length], [[], 0]);
  // Foreign keys are deferred for that batch only: a later write that breaks one still fails.
  assert.throws(() => n.w.db.exec('UPDATE draft_pods SET draft_cube_id = 99 WHERE id = 3'), /FOREIGN KEY/);
  // Swapping back from the new view lands too.
  landed(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '2', swapWith: '1' }), 'the swap back, named from pod 2');
  assert.deepEqual(cubesAt(n.w), [1, 2, 3]);
});

test('set-pod-cube with swapWith in the fix window trades only the two Cubes and stamps only the two pods', async (t) => {
  const n = await night(t, THREE);
  landed(await send(n, { action: 'close' }), 'the host closes the draft');
  const seen = version(n.w);
  landed(await send(n, { action: 'set-pod-cube', podId: '3', cubeId: '1', swapWith: '1' }), 'pods 3 and 1 trade Cubes after close');
  assert.deepEqual(one(n.w, 'SELECT status, version FROM drafts WHERE id = 1'), { status: 'closed', version: seen + 1 });
  assert.deepEqual(cubesAt(n.w), [3, 2, 1]);
  assert.deepEqual([1, 2, 3].map((id) => podRow(n.w, id).changed_version), [seen + 1, FIRED, seen + 1]);
  assert.deepEqual(n.w.db.rows('SELECT DISTINCT rank, avoided, carry, reason FROM draft_seats'), [{ rank: null, avoided: null, carry: null, reason: null }]);
  assert.equal(one(n.w, 'SELECT lineup_by FROM draft_flights WHERE id = 1').lineup_by, null);
  assert.deepEqual(n.w.db.rows('PRAGMA foreign_key_check'), []);
});

test('set-pod-cube with swapWith refuses a pod that is not in the flight (gone), a Cube the other pod does not hold (stale), and the pod itself (bad), writing nothing', async (t) => {
  const n = await night(t, THREE);
  // A pod of another flight of the same draft, holding Lantern.
  const [t4, t2] = [ago(4 * HOUR), ago(2 * HOUR)];
  n.w.db.raw
    .prepare(
      `INSERT INTO draft_flights (id, draft_id, number, status, seed, engine, votes, summary, lineup_by, changed_version, proposal_version,
                                  overrides_version, staged_at, fired_at, created_at, updated_at)
         VALUES (2, 1, 2, 'running', 77, 1, '{}', '{"totals":{},"notes":[]}', 'vote', ?, ?, 3, ?, ?, ?, ?)`,
    )
    .run(FIRED, FIRED, t2, t2, t4, t2);
  n.w.db.raw
    .prepare(
      `INSERT INTO draft_pods (id, draft_id, flight_id, table_number, draft_cube_id, status, state, engine, timer_round, timer_state, length_ms,
                               remaining_ms, ends_at, changed_version, created_at, updated_at)
         SELECT 8, 1, 2, 1, 4, 'seated', state, 1, 0, 'idle', length_ms, remaining_ms, NULL, changed_version, created_at, updated_at FROM draft_pods WHERE id = 1`,
    )
    .run();
  const before = n.w.db.dump();
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '4', swapWith: '8' }), 404, 'gone', 'a pod of another flight');
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '2', swapWith: '99' }), 404, 'gone', 'no such pod');
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '99', swapWith: '2' }), 404, 'gone', 'no such Cube');
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '3', swapWith: '2' }), 409, 'stale', 'Cinder is at pod 3, not pod 2');
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '4', swapWith: '2' }), 409, 'stale', 'a spare Cube named with a swap');
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '1', swapWith: '2' }), 409, 'stale', "the pod's own Cube named with a swap");
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '1', swapWith: '1' }), 400, 'bad', 'a pod swapping with itself');
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '2', swapWith: 'two' }), 400, 'bad', 'swapWith that is not an id');
  // Without swapWith the old rule stands: a Cube at another pod is in use.
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '2' }), 409, 'in-use', 'no swapWith');
  assert.deepEqual(n.w.db.dump(), before, 'nothing written');
});

test('two hosts swap the same two pods from one view: the first lands, the second is stale and writes nothing, live and in the fix window', async (t) => {
  for (const closed of [false, true]) {
    await t.test(closed ? 'in the fix window' : 'live', async (st) => {
      const n = await night(st, THREE);
      if (closed) landed(await send(n, { action: 'close' }), 'the host closes the draft');
      const seen = version(n.w);
      landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '2', swapWith: '2' }, { seen }), 'the first host');
      const before = n.w.db.dump();
      // The second host tapped the same swap from the other pod's card.
      const second = await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '1', swapWith: '1' }, { seen });
      refusedWith(second, 409, 'stale', 'the second host');
      assert.equal(second.version, seen + 1, 'the 409 brings the view with the first swap in it');
      assert.deepEqual(n.w.db.dump(), before, 'the second writes nothing, so the Cubes are not swapped back');
      assert.deepEqual(cubesAt(n.w), [2, 1, 3]);
    });
  }
});

test("a rival swap landing between a swap's load and its batch makes it stale, never a logged conflict, live and in the fix window", async (t) => {
  for (const closed of [false, true]) {
    await t.test(closed ? 'in the fix window' : 'live', async (st) => {
      const n = await night(st, THREE);
      if (closed) landed(await send(n, { action: 'close' }), 'the host closes the draft');
      const seen = version(n.w);
      // The rival trades pod 2's Cube with pod 3 while this write is deciding to trade it with pod 1.
      const raced = withRival(n.w.db, /SELECT player_id, pod_id, rank, avoided, reason FROM draft_seats/, async () => {
        landed(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '3', swapWith: '3' }), 'the rival trades pods 2 and 3');
      });
      refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '2', swapWith: '2' }, { db: raced, seen }), 409, 'stale', 'the swap after the rival');
      assert.equal(raced.rival.ran, 1);
      assert.deepEqual([cubesAt(n.w), version(n.w)], [[1, 3, 2], seen + 1], 'only the rival landed');
      assert.deepEqual([logLines(n.w.log), n.w.db.rows('SELECT id FROM draft_errors').length], [[], 0], 'a stale refusal logs nothing');
      assert.deepEqual(n.w.db.rows('PRAGMA foreign_key_check'), []);
    });
  }
});

test('a swap sent again with the same action id is answered repeated and is not run twice', async (t) => {
  const n = await night(t, THREE);
  const body = { actionId: n.w.actionId(), seen: version(n.w), action: 'set-pod-cube', podId: '1', cubeId: '2', swapWith: '2' };
  const post = () => read<WriteAnswer>(hostRoute({ request: jsonRequest('POST', `/api/drafts/${SLUG}/host`, body, hostHeader(HOST)), env: n.w.env, params: { slug: SLUG } }));
  const first = await post();
  assert.deepEqual([first.status, first.body.repeated ?? false], [200, false]);
  const again = await post();
  assert.deepEqual([again.status, again.body.repeated, again.body.version], [200, true, START + 1]);
  assert.deepEqual([cubesAt(n.w), version(n.w), actionCount(n.w)], [[2, 1, 3], START + 1, 1], 'the Cubes were traded once');
  // The same id with another body is refused, as for every action.
  const other = await read<WriteAnswer>(
    hostRoute({ request: jsonRequest('POST', `/api/drafts/${SLUG}/host`, { ...body, swapWith: '3', cubeId: '3' }, hostHeader(HOST)), env: n.w.env, params: { slug: SLUG } }),
  );
  assert.deepEqual([other.status, other.body.error], [409, 'id-reused']);
});

test('a swap on a 120-player flight still takes three queries and one statement for every seat', async (t) => {
  const n = await night(t, crowd());
  const seen = version(n.w);
  n.w.db.meter.reset();
  landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '2', swapWith: '2' }, { seen }), 'pods 1 and 2 trade Cubes');
  const { queries, maxValues, sql } = n.w.db.meter;
  assert.equal(queries, 3, 'the load, the write batch and the snapshot');
  assert.ok(maxValues <= 100, `at most 100 values, got ${maxValues}`);
  const runs = (pattern: RegExp) => sql.filter((text) => pattern.test(text)).length;
  assert.deepEqual([runs(/^\s*PRAGMA defer_foreign_keys = ON$/), runs(/^\s*UPDATE draft_seats\b/), runs(/^\s*UPDATE draft_players\b/)], [1, 1, 1]);
  // Pods 1 and 2 hold 11 players each; nobody else is host-moved.
  assert.equal(n.w.db.rows("SELECT player_id FROM draft_seats WHERE json_extract(reason, '$.code') = 'host-moved'").length, 22);
  assert.deepEqual(n.w.db.rows('SELECT p.id FROM draft_players p JOIN draft_seats s ON s.player_id = p.id WHERE p.priority IS NOT s.carry'), [], 'every priority equals its seat carry');
});

test('two set-pod-cube actions on different pods of one running flight from one seen: the first lands, the second is stale', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '3' }, { seen: START }), 'the first');
  const before = n.w.db.dump();
  const second = await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '4' }, { seen: START });
  refusedWith(second, 409, 'stale', 'the second');
  assert.equal(second.version, START + 1, 'the 409 brings the view with the first in it');
  assert.deepEqual(n.w.db.dump(), before, 'the second writes nothing');
  // Stale comes before every other rule, as for a pod's own stamp: even the Cube already there, named from the old view.
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '2' }, { seen: START }), 409, 'stale', 'the same Cube from the old view');
  landed(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '4' }), 'the second, sent again from the new view');
});

test('set-pod-cube, then add-late on another pod of the flight from the same seen: the add-late is stale', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '3' }, { seen: START }), 'set-pod-cube');
  const before = n.w.db.dump();
  refusedWith(await send(n, { action: 'add-late', podId: '2', playerId: '10' }, { seen: START }), 409, 'stale', 'the later add-late');
  assert.deepEqual(n.w.db.dump(), before);
});

test('add-late, then set-pod-cube on another pod of the flight from the same seen: the set-pod-cube is stale', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'add-late', podId: '2', playerId: '10' }, { seen: START }), 'add-late');
  const before = n.w.db.dump();
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '3' }, { seen: START }), 409, 'stale', 'the later set-pod-cube');
  assert.deepEqual(n.w.db.dump(), before);
});

test("a rival add-late on another pod landing between a live set-pod-cube's load and its batch makes it stale, writing nothing", async (t) => {
  const n = await night(t);
  const raced = withRival(n.w.db, /SELECT player_id, pod_id, rank, avoided, reason FROM draft_seats/, async () => {
    landed(await send(n, { action: 'add-late', podId: '2', playerId: '10' }), 'the rival add-late');
  });
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '3' }, { db: raced, seen: START }), 409, 'stale', 'set-pod-cube after the rival');
  assert.equal(raced.rival.ran, 1);
  assert.deepEqual([podRow(n.w, 1).draft_cube_id, one(n.w, 'SELECT lineup_by FROM draft_flights WHERE id = 1').lineup_by, version(n.w)], [1, 'vote', START + 1]);
  assert.deepEqual(seatOf(n.w, 3).reason, reason('later-choice', 2, 2, [notRunning('3')]), 'no seat of pod 1 changed');
  assert.deepEqual(logLines(n.w.log), [], 'a stale write logs nothing');
});

test("a rival set-pod-cube landing between an add-late's load and its batch makes the add-late stale, writing nothing", async (t) => {
  const n = await night(t);
  const raced = withRival(n.w.db, /SELECT pod_id FROM draft_seats WHERE flight_id/, async () => {
    landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '3' }), 'the rival set-pod-cube');
  });
  refusedWith(await send(n, { action: 'add-late', podId: '2', playerId: '10' }, { db: raced, seen: START }), 409, 'stale', 'add-late after the rival');
  assert.equal(raced.rival.ran, 1);
  assert.deepEqual([n.w.db.rows('SELECT player_id FROM draft_seats WHERE player_id = 10').length, version(n.w)], [0, START + 1]);
  assert.deepEqual(logLines(n.w.log), [], 'a stale write logs nothing');
});

test("a rival removing the player between an add-late's load and its batch makes it stale (players exist), never a conflict; sent again it is gone", async (t) => {
  const n = await night(t);
  const podStamp = podRow(n.w, 2).changed_version;
  const raced = withRival(n.w.db, /SELECT pod_id FROM draft_seats WHERE flight_id/, async () => {
    // Kit has no seat, so another host's remove-players lands; it stamps no pod.
    landed(await send(n, { action: 'remove-players', playerIds: ['10'] }), 'the rival remove-players');
  });
  refusedWith(await send(n, { action: 'add-late', podId: '2', playerId: '10' }, { db: raced, seen: START }), 409, 'stale', 'add-late after the player went');
  assert.equal(raced.rival.ran, 1);
  assert.deepEqual([n.w.db.rows('SELECT player_id FROM draft_seats WHERE player_id = 10').length, podRow(n.w, 2).changed_version, version(n.w)], [0, podStamp, START + 1]);
  refusedWith(await send(n, { action: 'add-late', podId: '2', playerId: '10' }), 404, 'gone', 'sent again');
  assert.deepEqual([logLines(n.w.log), n.w.db.rows('SELECT id FROM draft_errors').length], [[], 0]);
});

test("a Cube removed between a set-pod-cube's load and its batch makes it stale, never a conflict; sent again it is gone", async (t) => {
  const n = await night(t);
  // Once flight 1 fires, a remove-cube is 409 fired (the offer is frozen at fire), so the Cubes exist line only
  // defends: the rival deletes Cinder, at no pod, straight in, with the draft and flight stamps a remove-cube writes.
  refusedWith(await send(n, { action: 'remove-cube', cubeId: '3' }), 409, 'fired', 'a remove-cube after fire');
  const raced = withRival(n.w.db, /SELECT player_id, pod_id, rank, avoided, reason FROM draft_seats/, () => {
    n.w.db.exec(
      'UPDATE drafts SET version = version + 1, changed_version = version + 1 WHERE id = 1; DELETE FROM draft_cubes WHERE id = 3; UPDATE draft_flights SET changed_version = (SELECT version FROM drafts WHERE id = 1) WHERE id = 1',
    );
  });
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '3' }, { db: raced, seen: START }), 409, 'stale', 'set-pod-cube after the Cube went');
  assert.equal(raced.rival.ran, 1);
  assert.deepEqual([podRow(n.w, 1).draft_cube_id, n.w.db.rows('SELECT id FROM draft_cubes WHERE id = 3').length], [1, 0]);
  refusedWith(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '3' }), 404, 'gone', 'sent again');
  assert.deepEqual([logLines(n.w.log), n.w.db.rows('SELECT id FROM draft_errors').length], [[], 0]);
});

// ---------- undo, repair, finish, reopen, reseat ----------

test('undo-round takes the round away and leaves the timer idle at the round before, its length from round_minutes', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'start-round', podId: '1', round: 1, startTimer: true }), 'start-round');
  n.w.db.exec('UPDATE drafts SET round_minutes = 30 WHERE id = 1');
  landed(await send(n, { action: 'undo-round', podId: '1', round: 1 }), 'undo-round');
  const row = podRow(n.w, 1);
  assert.deepEqual([row.status, stateOf(n.w, 1).rounds.length, row.changed_version], ['seated', 0, version(n.w)]);
  assert.deepEqual(timerOf(n.w, 1), [0, 'idle', 30 * MINUTE, 30 * MINUTE, null]);
  refusedWith(await send(n, { action: 'undo-round', podId: '1', round: 1 }), 409, 'nothing-to-undo', 'nothing left to undo');
});

test('repair pulls a late player into the round in place of its bye; host pairs giving a late player a new bye are refused late-bye', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'start-round', podId: '1', round: 1 }), 'round 1 at pod 1');
  const bye = stateOf(n.w, 1).rounds[0].matches.find((m) => m.b === null);
  assert.ok(bye !== undefined, 'five players: round 1 has a bye');
  landed(await send(n, { action: 'add-late', podId: '1', playerId: '10' }), 'Kit arrives');
  landed(await send(n, { action: 'repair', podId: '1', round: 1, pullIn: ['10'] }), 'repair with Kit pulled in');
  const round = stateOf(n.w, 1).rounds[0];
  assert.deepEqual([round.repairs, round.matches.some((m) => m.b === null)], [1, false]);
  assert.deepEqual(stateOf(n.w, 1).players.find((p) => p.id === '10')?.missed, []);
  const kit = matchOf(stateOf(n.w, 1), 1, '10');
  assert.ok(kit.a === bye.a || kit.b === bye.a, 'Kit plays the player who had the bye');

  // Four players at pod 2: round 1 had no bye, so a late player may not take one.
  landed(await send(n, { action: 'start-round', podId: '2', round: 1 }), 'round 1 at pod 2');
  landed(await send(n, { action: 'add-late', podId: '2', playerId: '11' }), 'Rue arrives');
  const v = version(n.w);
  const refused = await send(n, { action: 'repair', podId: '2', round: 1, pullIn: ['11'], pairs: [['11', null]] });
  refusedWith(refused, 409, 'late-bye', 'host pairs with a new bye for Rue');
  assert.deepEqual([refused.from, version(n.w)], ['pod', v]);
});

test('finish-pod idles the timer at 0 and finishes the flight with its last pod; reopen-pod runs both again, in the fix window too', async (t) => {
  const n = await night(t);
  landed(await send(n, { action: 'start-round', podId: '1', round: 1, startTimer: true }), 'start-round');
  for (const [a] of pairsOf(stateOf(n.w, 1), 1)) {
    landed(await send(n, { action: 'set-result', podId: '1', round: 1, playerId: a, result: { kind: 'games', won: 2, lost: 0 } }), `result for ${a}`);
  }
  const finished = landed(await send(n, { action: 'finish-pod', podId: '1' }), 'finish pod 1');
  const row = podRow(n.w, 1);
  assert.deepEqual([row.status, row.finished_at, row.changed_version], ['finished', AT, version(n.w)]);
  assert.deepEqual(timerOf(n.w, 1), [1, 'idle', ROUND_MS, 0, null]);
  const shown = finished.answer?.pods.find((pod) => pod.id === '1')?.timer;
  assert.deepEqual([shown?.state, shown?.remainingMs, shown?.endsAt], ['idle', 0, null], 'no phone counts down');
  assert.equal(one(n.w, 'SELECT status FROM draft_flights WHERE id = 1').status, 'running', 'pod 2 still plays');

  landed(await send(n, { action: 'finish-pod', podId: '2' }), 'finish pod 2');
  assert.deepEqual(one(n.w, 'SELECT status, finished_at, changed_version FROM draft_flights WHERE id = 1'), { status: 'finished', finished_at: AT, changed_version: version(n.w) });
  refusedWith(await send(n, { action: 'finish-pod', podId: '2' }), 409, 'finished', 'finish twice');

  landed(await send(n, { action: 'reopen-pod', podId: '2' }), 'reopen pod 2');
  assert.deepEqual([podRow(n.w, 2).status, podRow(n.w, 2).finished_at], ['seated', null]);
  assert.deepEqual(timerOf(n.w, 2), [0, 'idle', ROUND_MS, 0, null], 'the timer stays idle');
  assert.deepEqual(one(n.w, 'SELECT status, finished_at, changed_version FROM draft_flights WHERE id = 1'), { status: 'running', finished_at: null, changed_version: version(n.w) });
  refusedWith(await send(n, { action: 'reopen-pod', podId: '2' }), 409, 'not-finished', 'reopen twice');

  // After an expiry close, both are still fixes.
  const seen = version(n.w);
  t.mock.timers.setTime(NOW.getTime() + 21 * HOUR);
  landed(await send(n, { action: 'reopen-pod', podId: '1' }, { seen }), 'reopen in the fix window');
  assert.equal(podRow(n.w, 1).status, 'playing');
  landed(await send(n, { action: 'finish-pod', podId: '1' }), 'finish in the fix window');
  assert.deepEqual([one(n.w, 'SELECT status FROM drafts WHERE id = 1').status, podRow(n.w, 1).status], ['closed', 'finished']);
});

test('reseat puts a pod in a new seat order before round 1; a bad order is 400 order, the same order writes nothing, a started or finished pod is refused', async (t) => {
  const n = await night(t);
  const before = stateOf(n.w, 2);
  landed(await send(n, { action: 'reseat', podId: '2', order: ['9', '8', '7', '6'] }), 'reseat');
  const after = stateOf(n.w, 2);
  assert.deepEqual(after.players.map((p) => [p.id, p.seat]), [['9', 1], ['8', 2], ['7', 3], ['6', 4]]);
  assert.deepEqual([after.seed, after.plannedRounds, after.rounds, after.finished], [before.seed, before.plannedRounds, [], false]);
  assert.equal(podRow(n.w, 2).changed_version, version(n.w));
  refusedWith(await send(n, { action: 'reseat', podId: '2', order: ['9', '8', '7'] }), 400, 'order', 'a player left out');
  const v = version(n.w);
  assert.equal(landed(await send(n, { action: 'reseat', podId: '2', order: ['9', '8', '7', '6'] }), 'the same order').version, v);
  landed(await send(n, { action: 'start-round', podId: '2', round: 1 }), 'round 1');
  refusedWith(await send(n, { action: 'reseat', podId: '2', order: ['6', '7', '8', '9'] }), 409, 'started', 'reseat after round 1');

  // A pod finished before any round takes no reseat, which would quietly unfinish it; reopen comes first.
  landed(await send(n, { action: 'finish-pod', podId: '1' }), 'finish pod 1 with no round played');
  const finished = await send(n, { action: 'reseat', podId: '1', order: ['5', '4', '3', '2', '1'] });
  refusedWith(finished, 409, 'finished', 'reseat a finished pod');
  assert.deepEqual([finished.from, podRow(n.w, 1).status], ['pod', 'finished']);
});

// ---------- the fix window (section 2) ----------

/** Pod 2's round 1 as fixWindowNight leaves it: a dropped, conceding to b, and c against d, still open. */
function roundOne(n: Night): { a: string; b: string; c: string; d: string } {
  const [[a, b], [c, d]] = pairsOf(stateOf(n.w, 2), 1);
  return { a, b, c, d };
}

/** The main night as fire left it, or with pod 2 in round 1 and one of its players dropped. */
async function fixWindowNight(t: TestContext, inRound: boolean): Promise<Night> {
  const n = await night(t);
  if (!inRound) return n;
  landed(await send(n, { action: 'start-round', podId: '2', round: 1 }), 'round 1 at pod 2');
  landed(await send(n, { action: 'drop', podId: '2', playerId: roundOne(n).a }), 'a drop in round 1');
  return n;
}

/** Every pod action that is no fix, each with a body that lands on the live draft in its night. */
const NOT_FIXES: { what: string; inRound: boolean; body: (n: Night) => Record<string, unknown> }[] = [
  { what: 'start-round', inRound: false, body: () => ({ action: 'start-round', podId: '1', round: 1 }) },
  { what: 'timer', inRound: false, body: () => ({ action: 'timer', podId: '1', round: 0, op: 'start' }) },
  { what: 'set-rounds', inRound: false, body: () => ({ action: 'set-rounds', podId: '1', rounds: 2 }) },
  { what: 'reseat', inRound: false, body: () => ({ action: 'reseat', podId: '2', order: ['9', '8', '7', '6'] }) },
  { what: 'add-late', inRound: false, body: () => ({ action: 'add-late', podId: '2', playerId: '10' }) },
  { what: 'remove-from-pod', inRound: false, body: () => ({ action: 'remove-from-pod', podId: '2', playerId: '9' }) },
  { what: 'move-to-pod', inRound: false, body: () => ({ action: 'move-to-pod', podId: '1', toPodId: '2', playerId: '2' }) },
  { what: 'drop', inRound: true, body: (n) => ({ action: 'drop', podId: '2', playerId: roundOne(n).c }) },
  { what: 'reinstate', inRound: true, body: (n) => ({ action: 'reinstate', podId: '2', playerId: roundOne(n).a }) },
  { what: 'repair', inRound: true, body: (n) => ({ action: 'repair', podId: '2', round: 1, reopen: [roundOne(n).c] }) },
  { what: 'undo-round', inRound: true, body: () => ({ action: 'undo-round', podId: '2', round: 1 }) },
];

test('after close only set-result, set-pod-cube, finish-pod, reopen-pod and rename-player land: every other pod action, each of which lands on the live draft, is 409 closed and writes nothing', async (t) => {
  for (const other of NOT_FIXES) {
    await t.test(`${other.what} lands while the draft is live`, async (st) => {
      const n = await fixWindowNight(st, other.inRound);
      const v = version(n.w);
      landed(await send(n, other.body(n)), other.what);
      assert.equal(version(n.w), v + 1, `${other.what} wrote`);
    });
  }
  for (const inRound of [false, true]) {
    await t.test(`after the host's close, ${inRound ? 'in round 1' : 'before round 1'}, each is 409 closed`, async (st) => {
      const n = await fixWindowNight(st, inRound);
      const others = NOT_FIXES.filter((other) => other.inRound === inRound);
      landed(await send(n, { action: 'close' }), 'the host closes the draft');
      const before = n.w.db.dump();
      for (const other of others) refusedWith(await send(n, other.body(n)), 409, 'closed', other.what);
      // Nothing written: no seat for Kit, no moved or removed player, no round, the timer idle and the drop kept.
      assert.deepEqual(n.w.db.dump(), before, 'nothing written');
      // The fix window is open all the while: a fix still lands.
      landed(await send(n, { action: 'set-pod-cube', podId: '2', cubeId: '3' }), 'a fix after the refusals');
    });
  }
});

// ---------- budgets (section 9) ----------

test('set-pod-cube on a 120-player flight takes three queries, one statement for every seat and one for every priority, at most 100 values each', async (t) => {
  const n = await night(t, crowd());
  const seen = version(n.w);
  n.w.db.meter.reset();
  landed(await send(n, { action: 'set-pod-cube', podId: '1', cubeId: '12' }, { seen }), 'Harbor at pod 1');
  const { queries, statements, maxValues, sql } = n.w.db.meter;
  t.diagnostic(`set-pod-cube over 120 seats, answer included: ${queries} queries, ${statements} statements, at most ${maxValues} values in one`);
  assert.equal(queries, 3, 'the load, the write batch and the snapshot, well under 10');
  assert.ok(maxValues <= 100, `at most 100 values, got ${maxValues}`);
  const runs = (pattern: RegExp) => sql.filter((text) => pattern.test(text)).length;
  assert.deepEqual([runs(/^\s*UPDATE draft_seats\b/), runs(/^\s*UPDATE draft_players\b/)], [1, 1], 'set-based through json_each, not one per seat');
  const v = version(n.w);
  assert.equal(n.w.db.rows("SELECT player_id FROM draft_seats WHERE json_extract(reason, '$.code') = 'host-moved'").length, 11);
  const off = n.w.db.rows('SELECT p.id FROM draft_players p JOIN draft_seats s ON s.player_id = p.id WHERE p.priority IS NOT s.carry');
  assert.deepEqual(off, [], 'every priority equals its seat carry');
  assert.ok(n.w.db.rows('SELECT id FROM draft_players WHERE changed_version = ?', v).length > 0, 'some priorities changed');
  assert.equal(n.w.db.rows('SELECT id FROM draft_pods WHERE changed_version = ?', v).length, 11, 'every pod is stamped');
});
