// Flight actions through the host route (src/server/drafts/staging.ts): set-flight (stored, kept, cleared, and the
// refusals that depend on the overrides alone), stage and stage again, unstage, edit-seating and its stale flag, fire
// from open and from staged (pods, seats, priorities, votes through cubeVotes, the summary with its forced-avoid note
// kept or left out, and lineup_by), fire refused (blocked with its blocks, stale-proposal without force, restage,
// fired), and a 24-player night fired with force. Expected values come from the engine itself on the same input, with
// votes, totals and notes also written out by hand. Other writes are planted as section 5 stamps them.
// Spec: docs/drafts/DATA-AND-API.md sections 5, 6, 7 and 12 (the server-staging.test.ts row).
// Run: node --test tests/drafts/server-staging.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestPost } from '../../functions/api/drafts/[slug]/host.ts';
import { checkStaging, editSeating } from '../../src/lib/drafts/fix.ts';
import { cubeVotes, readNight } from '../../src/lib/drafts/night.ts';
import { createPod } from '../../src/lib/drafts/pod.ts';
import { podSeed } from '../../src/lib/drafts/random.ts';
import { DRAFTS_ENGINE_VERSION, type StagingSummary, type StoredProposal, type Votes, type WriteAnswer } from '../../src/lib/drafts/shared.ts';
import { stageFlight } from '../../src/lib/drafts/stage.ts';
import type { LineupBy, Lock, PodState, SeatReason, SeatRow, Seating, StageInput, StageNote, StageResult, StagingTotals } from '../../src/lib/drafts/types.ts';
import type { FlightKind } from '../../src/server/drafts/staging.ts';
import { sha256Hex } from '../../src/server/where-we-play/http.ts';
import { hostHeader, jsonRequest, logLines, NOW, read, refused, token, withRival, world, type Answer, type World } from './helpers.ts';

// ---------- the nights ----------

const SLUG = 'BCDFGHJKMN';
const HOST = token('host');
/** Flight 1's seed: any number from 0 to 4294967295. */
const SEED = 2_654_435_761;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const AT = NOW.toISOString();
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
/** A round of 50 minutes, the default, in milliseconds. */
const ROUND_MS = 50 * MINUTE;

/** A player of a planted night: Cubes by their number (1 is the first Cube), ranking null for no ballot. */
type Player = { id?: number; handle: string; ranking: number[] | null; avoid?: number[]; priority?: number };
type Night = { cubes: string[]; players: Player[] };

/** Twelve players and three Cubes: two tables of 6, Arcana and Bramble by the vote, Cinder sits out. */
const SMALL: Night = {
  cubes: ['Arcana', 'Bramble', 'Cinder'],
  players: [
    { handle: 'Ash', ranking: [1, 2] },
    { handle: 'Bay', ranking: [2, 1] },
    { handle: 'Sam', ranking: [1], avoid: [3] },
    { handle: 'Ada', ranking: [3, 1] },
    { handle: 'Cam', ranking: [2] },
    { handle: 'Dee', ranking: [1, 3] },
    { handle: 'Eli', ranking: [2, 3], avoid: [1] },
    { handle: 'Fay', ranking: null },
    { handle: 'Gus', ranking: [] },
    { handle: 'Hal', ranking: [3] },
    { handle: 'Ivy', ranking: [1, 2, 3] },
    { handle: 'Jo', ranking: [2], avoid: [3] },
  ],
};

/** Twenty-four players and five Cubes: three tables of 8. Ada, Cam, Dee and Kit carry priority from an earlier flight. */
const BIG: Night = {
  cubes: ['Arcana', 'Bramble', 'Cinder', 'Lantern', 'Thicket'],
  players: [
    { handle: 'Ash', ranking: [4, 2] },
    { handle: 'Bay', ranking: [2, 1] },
    { handle: 'Sam', ranking: [1], avoid: [5] },
    { handle: 'Ada', ranking: [2, 3], priority: 2 },
    { handle: 'Cam', ranking: [3, 2], avoid: [1], priority: 1 },
    { handle: 'Dee', ranking: [2], avoid: [4], priority: 1 },
    { handle: 'Eli', ranking: [1, 2] },
    { handle: 'Fay', ranking: null },
    { handle: 'Gus', ranking: [2, 4] },
    { handle: 'Hal', ranking: [5, 2] },
    { handle: 'Ivy', ranking: [4, 1] },
    { handle: 'Jo', ranking: [2, 1] },
    { handle: 'Kit', ranking: [3], priority: 2 },
    { handle: 'Lu', ranking: [] },
    { handle: 'Max', ranking: [1, 4] },
    { handle: 'Ned', ranking: [2, 5], avoid: [3] },
    { handle: 'Oz', ranking: [4, 2] },
    { handle: 'Pip', ranking: null },
    { handle: 'Quin', ranking: [2, 3] },
    { handle: 'Rae', ranking: [3, 2] },
    { handle: 'Sol', ranking: [1, 2], avoid: [4, 5] },
    { handle: 'Tam', ranking: [2, 4] },
    { handle: 'Uma', ranking: [5, 3] },
    { handle: 'Vic', ranking: [4, 3] },
  ],
};

/**
 * ENGINE.md's E2 night with our own ids and seed: eleven players (1 to 11) want Bramble and mark Arcana, one (12)
 * ranks Cinder then Arcana, four (13 to 16) want Arcana then Bramble. The vote runs Bramble at a table of 10 and
 * Arcana at a table of 6, so one Bramble player sits at Arcana: Dee (4), whose `forced-avoid` the staging's note names.
 */
const MARKS: Night = {
  cubes: ['Arcana', 'Bramble', 'Cinder'],
  players: [
    ...['Ash', 'Bay', 'Cam', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jo', 'Kit'].map((handle) => ({ handle, ranking: [2], avoid: [1] })),
    { handle: 'Lu', ranking: [3, 1] },
    ...['Max', 'Ned', 'Oz', 'Pip'].map((handle) => ({ handle, ranking: [1, 2] })),
  ],
};

const ids = (list: readonly number[]) => JSON.stringify(list.map(String));
const idOf = (player: Player, i: number) => player.id ?? i + 1;

/**
 * Draft 1 at version 1, as create and the joins would leave it: live for 20 more hours, the host's link, the Cubes
 * (ids 1 and up, not in the Library), flight 1 open with SEED, and each player (ids 1 and up unless given) with
 * their priority and a flight 1 entry holding their ballot. Every stamp is 1.
 */
async function plant(w: World, night: Night): Promise<void> {
  const made = ago(2 * HOUR);
  const raw = w.db.raw;
  raw
    .prepare(
      `INSERT INTO drafts (id, slug, title, status, door_code, door_key, door_open, version, changed_version, player_count, round_minutes,
                           is_practice, created_how, closes_at, created_at, updated_at)
       VALUES (1, ?, 'Cube draft', 'live', 'BCDFG', 'Ab3_Cd4-Ef5_Gh6-Ij7_Kl', 1, 1, 1, ?, 50, 0, 'key', ?, ?, ?)`,
    )
    .run(SLUG, night.players.length, ago(-20 * HOUR), made, made);
  raw.prepare("INSERT INTO draft_hosts (id, draft_id, role, token_hash, how, created_at) VALUES (1, 1, 'host', ?, 'create', ?)").run(await sha256Hex(`drafts-host:${HOST}`), made);
  const cube = raw.prepare("INSERT INTO draft_cubes (id, draft_id, cube_id, cube_name, cube_owner, created_at) VALUES (?, 1, NULL, ?, '', ?)");
  night.cubes.forEach((name, i) => cube.run(i + 1, name, made));
  raw
    .prepare("INSERT INTO draft_flights (id, draft_id, number, status, seed, changed_version, proposal_version, overrides_version, created_at, updated_at) VALUES (1, 1, 1, 'open', ?, 1, 1, 1, ?, ?)")
    .run(SEED, made, made);
  const player = raw.prepare("INSERT INTO draft_players (id, draft_id, handle, handle_key, added_by, priority, changed_version, created_at, updated_at) VALUES (?, 1, ?, ?, 'self', ?, 1, ?, ?)");
  const entry = raw.prepare('INSERT INTO draft_entries (draft_id, flight_id, player_id, ranking, avoid, entered_by, changed_version, created_at, updated_at) VALUES (1, 1, ?, ?, ?, ?, 1, ?, ?)');
  night.players.forEach((p, i) => {
    player.run(idOf(p, i), p.handle, p.handle.toLowerCase(), p.priority ?? 0, made, made);
    const sent = p.ranking !== null;
    entry.run(idOf(p, i), sent ? ids(p.ranking ?? []) : null, sent ? ids(p.avoid ?? []) : null, sent ? 'player' : null, made, made);
  });
}

/** The staging input the server should build for a night, with overrides laid over it (section 6, Building the staging input). */
function inputOf(night: Night, overrides: Partial<StageInput> = {}): StageInput {
  return {
    seed: SEED,
    cubes: night.cubes.map((name, i) => ({ id: String(i + 1), name })),
    players: night.players
      .map((p, i) => ({
        id: String(idOf(p, i)),
        name: p.handle,
        ballot: p.ranking === null ? null : { ranking: p.ranking.map(String), avoid: (p.avoid ?? []).map(String) },
        priority: p.priority ?? 0,
      }))
      .sort((a, b) => Number(a.id) - Number(b.id)),
    locks: [],
    ...overrides,
  };
}

/** Engine answers as JSON brings them back. */
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function staging(input: StageInput): StageResult {
  const result = stageFlight(input, { alternatives: false });
  if ('error' in result) throw new Error(`the night did not stage: ${result.error}`);
  return result;
}

// ---------- other writes, as section 5 stamps them ----------

const versionNow = (w: World): number => Number(w.db.rows('SELECT version FROM drafts WHERE id = 1')[0]?.version);

/**
 * Someone else's write landing: the version goes up by 1, `sql` runs with :v as the new version, and the flight's
 * input stamp takes it, which turns a staged proposal stale. Returns the new version.
 */
function landed(w: World, sql: string): number {
  const v = versionNow(w) + 1;
  w.db.exec(`UPDATE drafts SET version = ${v}, updated_at = '${AT}' WHERE id = 1;
    ${sql.replaceAll(':v', String(v))}
    UPDATE draft_flights SET changed_version = ${v}, proposal_stale = CASE WHEN status = 'staged' THEN 1 ELSE proposal_stale END WHERE id = 1 AND draft_id = 1;`);
  return v;
}

/** A join: a new player, entered in flight 1 with no ballot. */
const join = (w: World, id: number, handle: string) =>
  landed(
    w,
    `INSERT INTO draft_players (id, draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (${id}, 1, '${handle}', '${handle.toLowerCase()}', :v, '${AT}', '${AT}');
     INSERT INTO draft_entries (draft_id, flight_id, player_id, changed_version, created_at, updated_at) VALUES (1, 1, ${id}, :v, '${AT}', '${AT}');
     UPDATE drafts SET player_count = player_count + 1 WHERE id = 1;`,
  );

/** A ballot sent: the entry's ranking and marks, and its stamp. */
const ballot = (w: World, id: number, ranking: number[], avoid: number[] = []) =>
  landed(w, `UPDATE draft_entries SET ranking = '${ids(ranking)}', avoid = '${ids(avoid)}', entered_by = 'player', changed_version = :v WHERE flight_id = 1 AND player_id = ${id};`);

/** A player leaving: the player goes, their entry with them. */
const leave = (w: World, id: number) => landed(w, `DELETE FROM draft_players WHERE id = ${id}; UPDATE drafts SET player_count = player_count - 1 WHERE id = 1;`);

/** remove-cube of a Cube in no override and at no table: the Cube goes, with the draft stamp. */
const removeCube = (w: World, id: number) => landed(w, `DELETE FROM draft_cubes WHERE id = ${id}; UPDATE drafts SET changed_version = :v WHERE id = 1;`);

// ---------- the host route ----------

/** POST /api/drafts/:slug/host with the host's link, as the host page sends it. */
function send(w: World, body: Record<string, unknown>): Promise<Answer<WriteAnswer>> {
  const request = jsonRequest('POST', `/api/drafts/${SLUG}/host`, body, hostHeader(HOST));
  return read<WriteAnswer>(onRequestPost({ request, env: w.env, params: { slug: SLUG } }));
}

/** A flight action on flight 1: a fresh action id, and `seen` at the version now unless given. */
function act(w: World, action: FlightKind, fields: Record<string, unknown> = {}, seen = versionNow(w)): Promise<Answer<WriteAnswer>> {
  return send(w, { actionId: w.actionId(), seen, action, flightId: '1', ...fields });
}

function landedOk(res: Answer<WriteAnswer>, note: string): void {
  assert.equal(res.status, 200, `${note}: ${JSON.stringify(res.body).slice(0, 300)}`);
}

// ---------- reading what was stored ----------

const flightRow = (w: World) => w.db.rows('SELECT * FROM draft_flights WHERE id = 1')[0] ?? {};
const proposalOf = (w: World) => JSON.parse(String(flightRow(w).proposal)) as StoredProposal;
const hostFlight = (res: Answer<WriteAnswer>) => res.body.host?.flights[0] ?? res.body.snapshot?.host?.flights[0];
const details = (w: World, kind: string) => w.db.rows('SELECT detail FROM draft_actions WHERE kind = ? ORDER BY id', kind).map((row) => JSON.parse(String(row.detail)));
const actionCount = (w: World) => Number(w.db.rows('SELECT COUNT(*) AS n FROM draft_actions')[0]?.n);

/** The status and stamps of flight 1. */
function stamps(w: World) {
  const row = flightRow(w);
  return { status: row.status, stale: row.proposal_stale, changed: row.changed_version, proposal: row.proposal_version, overrides: row.overrides_version };
}

/** Every table but the limiter's and the error log's, to show a refusal wrote nothing. */
const tables = (w: World) => Object.fromEntries(Object.entries(w.db.dump()).filter(([name]) => name !== 'draft_limits' && name !== 'draft_errors'));

/** A 409 refusal carries the host's fresh snapshot at the version now. */
function withSnapshot(w: World, res: Answer<WriteAnswer>, note: string): void {
  assert.equal(res.body.snapshot?.version, versionNow(w), `${note}: the 409 carries the snapshot`);
  assert.ok(res.body.snapshot?.host, `${note}: the snapshot is the host's`);
}

/** What fire stores from: the rows that fire, the tables they sit at, and the summary's parts. */
type Firing = { rows: readonly SeatRow[]; tables: Seating['tables']; totals: StagingTotals; notes: readonly StageNote[]; lineupBy: LineupBy };

/** What fire should store for this input and firing, at this version and time: each pod, each seat, and the flight. */
function fired(input: StageInput, firing: Firing, version: number, at = AT) {
  const night = readNight(input);
  if ('error' in night) throw new Error(night.error);
  return {
    pods: firing.tables.map((table) => {
      const players = firing.rows.filter((row) => row.table === table.table).map((row) => ({ id: row.playerId, seat: row.seat }));
      const state = createPod({ seed: podSeed(SEED, table.table), players });
      if ('error' in state) throw new Error(state.error);
      return {
        table_number: table.table,
        draft_cube_id: Number(table.cubeId),
        status: 'seated',
        state: json(state),
        engine: DRAFTS_ENGINE_VERSION,
        timer_round: 0,
        timer_state: 'idle',
        length_ms: ROUND_MS,
        remaining_ms: ROUND_MS,
        ends_at: null,
        changed_version: version,
        created_at: at,
        finished_at: null,
      };
    }),
    seats: [...firing.rows]
      .sort((a, b) => Number(a.playerId) - Number(b.playerId))
      .map((row) => ({ player_id: Number(row.playerId), table_number: row.table, rank: row.rank, avoided: row.avoided ? 1 : 0, carry: row.carry, reason: json(row.reason) })),
    flight: {
      status: 'running',
      fired_at: at,
      votes: json({ players: input.players.length, ballots: input.players.filter((p) => p.ballot !== null).length, cubes: cubeVotes(night) }),
      summary: json({ totals: firing.totals, notes: firing.notes }),
      lineup_by: firing.lineupBy,
      engine: DRAFTS_ENGINE_VERSION,
      proposal: null,
      proposal_stale: 0,
      changed_version: version,
      proposal_version: version,
    },
  };
}

/** A draft_pods row with its state read; the other columns as stored. */
type PodStored = Record<string, unknown> & { table_number: number; draft_cube_id: number; state: PodState };
/** A draft_seats row with its pod's table and its reason read. */
type SeatStored = { player_id: number; table_number: number; rank: number | null; avoided: number | null; carry: number | null; reason: SeatReason };

/** What fire stored, in the shape `fired` gives. */
function stored(w: World) {
  const row = flightRow(w);
  return {
    pods: w.db
      .rows(
        `SELECT table_number, draft_cube_id, status, state, engine, timer_round, timer_state, length_ms, remaining_ms, ends_at, changed_version, created_at, finished_at
         FROM draft_pods WHERE flight_id = 1 ORDER BY table_number`,
      )
      .map((pod) => ({ ...pod, state: JSON.parse(String(pod.state)) }) as PodStored),
    seats: w.db
      .rows(
        `SELECT s.player_id, p.table_number, s.rank, s.avoided, s.carry, s.reason FROM draft_seats AS s JOIN draft_pods AS p ON p.id = s.pod_id
         WHERE s.flight_id = 1 AND s.draft_id = 1 ORDER BY s.player_id`,
      )
      .map((seat) => ({ ...seat, reason: JSON.parse(String(seat.reason)) }) as SeatStored),
    flight: {
      status: row.status,
      fired_at: row.fired_at,
      votes: JSON.parse(String(row.votes)) as Votes,
      summary: JSON.parse(String(row.summary)) as StagingSummary,
      lineup_by: row.lineup_by,
      engine: row.engine,
      proposal: row.proposal,
      proposal_stale: row.proposal_stale,
      changed_version: row.changed_version,
      proposal_version: row.proposal_version,
    },
  };
}

/** Each player's priority and stamp, by id. */
const priorities = (w: World) => w.db.rows('SELECT id, priority, changed_version FROM draft_players WHERE draft_id = 1 ORDER BY id');

// ---------- stage ----------

test('stage: stageFlight with alternatives off is stored as the proposal, with status staged and both flight stamps', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  const res = await act(w, 'stage', {}, 1);
  landedOk(res, 'stage');
  const staged = staging(inputOf(SMALL));
  assert.deepEqual(proposalOf(w), json({ engine: DRAFTS_ENGINE_VERSION, staged, seating: staged.seating, edits: 0 }));
  assert.deepEqual(stamps(w), { status: 'staged', stale: 0, changed: 2, proposal: 2, overrides: 1 });
  const row = flightRow(w);
  assert.deepEqual([row.engine, row.staged_at, row.fired_at, row.votes, row.summary, row.lineup_by], [DRAFTS_ENGINE_VERSION, AT, null, null, null, null]);
  // The answer is the host's fresh snapshot: the proposal, and the input it was staged from.
  assert.equal(res.body.version, 2);
  assert.equal(hostFlight(res)?.status, 'staged');
  assert.equal(hostFlight(res)?.stale, false);
  assert.deepEqual(hostFlight(res)?.proposal, proposalOf(w));
  assert.deepEqual(hostFlight(res)?.input, json(inputOf(SMALL)));
  assert.deepEqual(w.db.rows('SELECT kind, actor, host_id, flight_id, base_version, version_after FROM draft_actions'), [
    { kind: 'stage', actor: 'host', host_id: 1, flight_id: 1, base_version: 1, version_after: 2 },
  ]);
  assert.deepEqual(details(w, 'stage'), [{ flightId: '1' }]);
});

test('stage again: the same seed gives the same seating, an edited proposal goes back to the staging with edits 0, and a stale one is fresh', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  const first = proposalOf(w);
  landedOk(await act(w, 'edit-seating', { edit: { kind: 'swap', a: '3', b: '7' } }), 'swap');
  assert.equal(proposalOf(w).edits, 1);
  landedOk(await act(w, 'stage'), 'stage again');
  assert.deepEqual(proposalOf(w), first);
  assert.deepEqual(stamps(w), { status: 'staged', stale: 0, changed: 4, proposal: 4, overrides: 1 });
  // Wren walks in: the proposal turns stale. Staged again, it seats her and is fresh.
  join(w, 13, 'Wren');
  assert.equal(flightRow(w).proposal_stale, 1);
  const res = await act(w, 'stage');
  landedOk(res, 'stage after a join');
  const staged = staging(inputOf({ ...SMALL, players: [...SMALL.players, { handle: 'Wren', ranking: null }] }));
  assert.deepEqual(proposalOf(w), json({ engine: DRAFTS_ENGINE_VERSION, staged, seating: staged.seating, edits: 0 }));
  assert.equal(staged.seating.tables.some((table) => table.seats.includes('13')), true, 'Wren has a seat');
  assert.deepEqual(stamps(w), { status: 'staged', stale: 0, changed: 6, proposal: 6, overrides: 1 });
  assert.equal(hostFlight(res)?.stale, false);
});

test('stage: an input change landing between its load and its batch stores the new proposal stale, and joins never refuse it', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  const db = withRival(w.db, /FROM draft_entries AS e JOIN draft_players/, () => join(w, 13, 'Wren'));
  w.env.DRAFTS_DB = db;
  const res = await act(w, 'stage', {}, 1);
  landedOk(res, 'stage');
  assert.equal(db.rival.ran, 1);
  // Staged from the load, before Wren: stored stale, with the stage's own stamps (version 3; the join took 2).
  assert.deepEqual(proposalOf(w).staged, json(staging(inputOf(SMALL))));
  assert.deepEqual(stamps(w), { status: 'staged', stale: 1, changed: 3, proposal: 3, overrides: 1 });
  assert.equal(hostFlight(res)?.stale, true);
  assert.equal(hostFlight(res)?.input?.players.at(-1)?.name, 'Wren');
});

test('stage: engine refusals come back from stage with a snapshot; a running flight is fired; an unknown flight is gone', async (t) => {
  const w = world(t);
  await plant(w, { cubes: ['Arcana', 'Bramble', 'Cinder'], players: SMALL.players.slice(0, 3) });
  // Two tables for three players depends on who has arrived: set-flight stores it, and stage and fire report it.
  landedOk(await act(w, 'set-flight', { podCount: 2 }), 'set-flight');
  const before = tables(w);
  for (const kind of ['stage', 'fire'] as const) {
    const res = await act(w, kind);
    refused(res, 409, 'pods-too-small', kind);
    assert.equal(res.body.from, 'stage', kind);
    withSnapshot(w, res, kind);
  }
  assert.deepEqual(tables(w), before, 'nothing written');
  refused(await act(w, 'stage', { flightId: '99' }), 404, 'gone');
  landedOk(await act(w, 'set-flight', { podCount: null }), 'one table');
  landedOk(await act(w, 'fire'), 'fire');
  const res = await act(w, 'stage');
  refused(res, 409, 'fired');
  withSnapshot(w, res, 'stage a running flight');
});

test('stage: with one player, set-flight stores locks that conflict, since readNight stops first; stage reports too-few-players', async (t) => {
  const w = world(t);
  await plant(w, { cubes: ['Arcana', 'Bramble'], players: SMALL.players.slice(0, 1) });
  landedOk(await act(w, 'set-flight', { locks: [{ playerId: '1', cubeId: '1' }, { playerId: '1', cubeId: '2' }] }), 'set-flight');
  assert.equal(flightRow(w).locks, '[{"playerId":"1","cubeId":"1"},{"playerId":"1","cubeId":"2"}]');
  const res = await act(w, 'stage');
  refused(res, 409, 'too-few-players');
  assert.equal(res.body.from, 'stage');
});

test('stage: locks that overfill a table for the players here are stored by set-flight, reported by stage, and stage once two more arrive', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  // Eight of twelve locked to Arcana with two tables: the other table could not reach 6.
  const locks = Array.from({ length: 8 }, (_, i) => ({ playerId: String(i + 1), cubeId: '1' }));
  landedOk(await act(w, 'set-flight', { podCount: 2, locks }), 'set-flight');
  assert.deepEqual([flightRow(w).pod_count, JSON.parse(String(flightRow(w).locks))], [2, locks]);
  const before = tables(w);
  const res = await act(w, 'stage');
  refused(res, 409, 'locks-overfill');
  assert.equal(res.body.from, 'stage');
  withSnapshot(w, res, 'locks-overfill');
  assert.deepEqual(tables(w), before, 'nothing written');
  join(w, 13, 'Wren');
  join(w, 14, 'Yan');
  landedOk(await act(w, 'stage'), 'stage with fourteen');
  const players = [...SMALL.players, { handle: 'Wren', ranking: null }, { handle: 'Yan', ranking: null }];
  const staged = staging(inputOf({ ...SMALL, players }, { podCount: 2, locks }));
  assert.deepEqual(proposalOf(w).staged, json(staged));
  const arcana = staged.seating.tables.find((table) => table.cubeId === '1');
  assert.deepEqual(
    locks.filter((lock) => !arcana?.seats.includes(lock.playerId)),
    [],
    'every locked player sits at Arcana',
  );
});

// ---------- unstage ----------

test('unstage: the proposal goes and the flight is open again with both stamps; an open flight is refused not-staged', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  join(w, 13, 'Wren');
  assert.equal(flightRow(w).proposal_stale, 1);
  const res = await act(w, 'unstage');
  landedOk(res, 'unstage');
  assert.deepEqual(stamps(w), { status: 'open', stale: 0, changed: 4, proposal: 4, overrides: 1 });
  const row = flightRow(w);
  assert.deepEqual([row.proposal, row.engine, row.staged_at], [null, null, null]);
  assert.deepEqual([hostFlight(res)?.status, hostFlight(res)?.proposal, hostFlight(res)?.stale], ['open', null, false]);
  const before = tables(w);
  const again = await act(w, 'unstage');
  refused(again, 409, 'not-staged');
  withSnapshot(w, again, 'unstage an open flight');
  assert.deepEqual(tables(w), before, 'nothing written');
});

// ---------- set-flight ----------

test('set-flight: the overrides are stored; a field left out keeps its value, null and [] clear; the overrides and flight stamps move', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  const overrides = () => {
    const row = flightRow(w);
    return { podCount: row.pod_count, lineup: row.lineup, locks: row.locks, featured: row.featured };
  };
  const all = { podCount: 2, lineup: ['2', '1'], locks: [{ playerId: '1', cubeId: '1' }], featured: { playerId: '2', cubeId: '2' } };
  const res = await act(w, 'set-flight', all);
  landedOk(res, 'set all four');
  assert.deepEqual(overrides(), { podCount: 2, lineup: '["2","1"]', locks: '[{"playerId":"1","cubeId":"1"}]', featured: '{"playerId":"2","cubeId":"2"}' });
  assert.deepEqual(stamps(w), { status: 'open', stale: 0, changed: 2, proposal: 1, overrides: 2 });
  const shown = hostFlight(res);
  assert.deepEqual({ podCount: shown?.podCount, lineup: shown?.lineup, locks: shown?.locks, featured: shown?.featured }, all);
  assert.deepEqual(shown?.input, json(inputOf(SMALL, all)));

  // Each of the four is left out below while it holds a value, and keeps it.
  landedOk(await act(w, 'set-flight', { featured: { playerId: '3', cubeId: '1' } }), 'move the featured seat');
  assert.deepEqual(overrides(), { podCount: 2, lineup: '["2","1"]', locks: '[{"playerId":"1","cubeId":"1"}]', featured: '{"playerId":"3","cubeId":"1"}' });
  landedOk(await act(w, 'set-flight', { podCount: null, locks: [] }), 'clear the count and the locks');
  assert.deepEqual(overrides(), { podCount: null, lineup: '["2","1"]', locks: null, featured: '{"playerId":"3","cubeId":"1"}' });
  landedOk(await act(w, 'set-flight', { lineup: null, featured: null }), 'clear the lineup and the featured seat');
  assert.deepEqual(overrides(), { podCount: null, lineup: null, locks: null, featured: null });
  assert.deepEqual(stamps(w), { status: 'open', stale: 0, changed: 5, proposal: 1, overrides: 5 });
  assert.deepEqual(details(w, 'set-flight'), [{ flightId: '1' }, { flightId: '1' }, { flightId: '1' }, { flightId: '1' }]);
});

test('set-flight: overrides that stay as they are write nothing, and nothing moves', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  const before = tables(w);
  for (const fields of [{}, { podCount: null }, { lineup: null, locks: [], featured: null }]) {
    const res = await act(w, 'set-flight', fields);
    landedOk(res, JSON.stringify(fields));
    assert.equal(res.body.version, 1, JSON.stringify(fields));
  }
  assert.deepEqual(tables(w), before);
});

test('set-flight: a staged proposal turns stale; joins and ballots after the host view never refuse it', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  landedOk(await act(w, 'set-flight', { lineup: ['2', '1'] }), 'set-flight');
  assert.deepEqual(stamps(w), { status: 'staged', stale: 1, changed: 3, proposal: 2, overrides: 3 });
  const seen = versionNow(w);
  ballot(w, 8, [3]);
  join(w, 13, 'Wren');
  landedOk(await act(w, 'set-flight', { podCount: 2 }, seen), 'set-flight from the older view');
  assert.deepEqual(stamps(w), { status: 'staged', stale: 1, changed: 6, proposal: 2, overrides: 6 });
});

test('set-flight: refusals that depend on the overrides alone come back from stage, and write nothing', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  const lock = (playerId: string, cubeId: string): Lock => ({ playerId, cubeId });
  const cases: [string, Record<string, unknown>][] = [
    ['duplicate-cube', { lineup: ['1', '1'] }],
    ['lock-conflict', { locks: [lock('1', '1'), lock('1', '2')] }],
    ['lock-conflict', { featured: lock('1', '2'), locks: [lock('1', '1')] }],
    ['empty-lineup', { lineup: [] }],
    ['too-few-cubes', { podCount: 4 }],
    ['pods-lineup-mismatch', { podCount: 1, lineup: ['1', '2'] }],
    ['lock-outside-lineup', { lineup: ['1', '2'], locks: [lock('1', '3')] }],
    ['lock-outside-lineup', { lineup: ['1', '2'], featured: lock('1', '3') }],
    ['locks-need-pods', { podCount: 1, locks: [lock('1', '1'), lock('2', '2')] }],
  ];
  const before = tables(w);
  for (const [code, fields] of cases) {
    const res = await act(w, 'set-flight', fields);
    refused(res, 409, code, JSON.stringify(fields));
    assert.equal(res.body.from, 'stage', code);
    withSnapshot(w, res, code);
  }
  // A count of 0 never reaches the engine: the body reader refuses it, so bad-pod-count cannot come through the route.
  refused(await act(w, 'set-flight', { podCount: 0 }), 400, 'bad');
  assert.deepEqual(tables(w), before, 'nothing written');
  // A change to one field is checked with the stored others kept.
  landedOk(await act(w, 'set-flight', { lineup: ['1', '2'] }), 'a lineup of two');
  refused(await act(w, 'set-flight', { podCount: 3 }), 409, 'pods-lineup-mismatch', 'a count that disagrees with the kept lineup');
  assert.deepEqual(stamps(w), { status: 'open', stale: 0, changed: 2, proposal: 1, overrides: 2 });
  assert.equal(actionCount(w), 1);
});

test('set-flight: a lock or featured player not in the flight, and a Cube not in this draft, are 404 gone; a running flight is fired', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  // Kit is in the draft but has no entry in flight 1.
  w.db.exec(`INSERT INTO draft_players (id, draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (13, 1, 'Kit', 'kit', 1, '${AT}', '${AT}')`);
  const before = tables(w);
  const cases: Record<string, unknown>[] = [
    { locks: [{ playerId: '13', cubeId: '1' }] },
    { locks: [{ playerId: '99', cubeId: '1' }] },
    { featured: { playerId: '13', cubeId: '2' } },
    { featured: { playerId: '1', cubeId: '99' } },
    { locks: [{ playerId: '1', cubeId: '99' }] },
    { lineup: ['1', '99'] },
    { flightId: '99', podCount: 2 },
  ];
  for (const fields of cases) refused(await act(w, 'set-flight', fields), 404, 'gone', JSON.stringify(fields));
  assert.deepEqual(tables(w), before, 'nothing written');
  landedOk(await act(w, 'fire'), 'fire');
  const res = await act(w, 'set-flight', { podCount: 2 });
  refused(res, 409, 'fired');
  withSnapshot(w, res, 'set-flight on a running flight');
});

test('set-flight: after a placed player leaves, their stored lock is not shown to hosts and a list that still holds it lands without it', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  const ann = { playerId: '1', cubeId: '1' };
  const bob = { playerId: '2', cubeId: '2' };
  landedOk(await act(w, 'set-flight', { locks: [ann], featured: ann }), 'place and feature the first player');
  leave(w, 1);
  assert.equal(flightRow(w).locks, '[{"playerId":"1","cubeId":"1"}]', 'the stored lock outlives the player');
  // A page that read the old view sends the list back whole, with one more.
  const res = await act(w, 'set-flight', { locks: [ann, bob] });
  landedOk(res, 'place another player');
  assert.equal(flightRow(w).locks, '[{"playerId":"2","cubeId":"2"}]');
  assert.deepEqual(hostFlight(res)?.locks, [bob]);
  assert.equal(hostFlight(res)?.featured, null, 'a featured seat of a player who left is not shown');
  // A lock that was never stored for a player not entered is still refused.
  refused(await act(w, 'set-flight', { locks: [bob, { playerId: '1', cubeId: '2' }] }), 404, 'gone');
  // And clearing the one lock left works.
  landedOk(await act(w, 'set-flight', { locks: [] }), 'clear');
  assert.equal(flightRow(w).locks, null);
});

test('set-flight: a remove-cube of a Cube it names, landing between its load and its batch, is 409 stale with nothing written; sent again, 404 gone', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  const db = withRival(w.db, /FROM draft_entries AS e JOIN draft_players/, () => removeCube(w, 3));
  w.env.DRAFTS_DB = db;
  const res = await act(w, 'set-flight', { lineup: ['1', '3'] }, 1);
  refused(res, 409, 'stale');
  assert.equal(db.rival.ran, 1);
  withSnapshot(w, res, 'the Cubes exist line');
  assert.deepEqual(stamps(w), { status: 'open', stale: 0, changed: 2, proposal: 1, overrides: 1 });
  assert.equal(flightRow(w).lineup, null);
  assert.equal(actionCount(w), 0);
  refused(await act(w, 'set-flight', { lineup: ['1', '3'] }), 404, 'gone', 'sent again');
});

test('set-flight: a fire landing between its load and its batch is 409 fired (flight status), and the running flight takes no override', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  // Fire stamps the input and the proposal, not the overrides set-flight compares: only the flight status line holds it.
  const db = withRival(w.db, /FROM draft_entries AS e JOIN draft_players/, async () => landedOk(await act(w, 'fire'), 'the rival fire'));
  w.env.DRAFTS_DB = db;
  const res = await act(w, 'set-flight', { podCount: 2 }, 1);
  refused(res, 409, 'fired');
  assert.equal(db.rival.ran, 1);
  withSnapshot(w, res, 'the flight status line');
  assert.deepEqual(stamps(w), { status: 'running', stale: 0, changed: 2, proposal: 2, overrides: 1 });
  assert.equal(flightRow(w).pod_count, null);
  assert.deepEqual(details(w, 'set-flight'), [], 'no set-flight was logged');
});

// ---------- edit-seating ----------

test('edit-seating: the edited seating is stored and counted, the staging kept; only the proposal stamp moves', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  const before = proposalOf(w);
  const edit = { kind: 'swap', a: '3', b: '7' } as const;
  const res = await act(w, 'edit-seating', { edit });
  landedOk(res, 'swap');
  const seating = editSeating(before.seating, edit, ['1', '2', '3']);
  assert.ok(!('error' in seating));
  assert.deepEqual(proposalOf(w), { engine: before.engine, staged: before.staged, seating: json(seating), edits: 1 });
  assert.deepEqual(stamps(w), { status: 'staged', stale: 0, changed: 2, proposal: 3, overrides: 1 });
  assert.deepEqual(hostFlight(res)?.proposal, proposalOf(w));
  assert.deepEqual(details(w, 'edit-seating'), [{ flightId: '1', edit }]);
});

test('edit-seating: a host who has seen every input change clears the stale flag; one who has not leaves it set', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  const staged = versionNow(w);
  ballot(w, 8, [2]);
  assert.equal(flightRow(w).proposal_stale, 1);
  // A host whose view is from before the ballot: the edit lands (joins and ballots never refuse it), and stale stays.
  landedOk(await act(w, 'edit-seating', { edit: { kind: 'swap', a: '3', b: '7' } }, staged), 'older view');
  assert.deepEqual(stamps(w), { status: 'staged', stale: 1, changed: 3, proposal: 4, overrides: 1 });
  // A host who has seen the ballot: the flag clears.
  const res = await act(w, 'edit-seating', { edit: { kind: 'swap', a: '3', b: '7' } });
  landedOk(res, 'view after the ballot');
  assert.deepEqual(stamps(w), { status: 'staged', stale: 0, changed: 3, proposal: 5, overrides: 1 });
  assert.equal(hostFlight(res)?.stale, false);
});

test('edit-seating: engine refusals come back from edit; an open flight is not-staged; a proposal that does not read is restage', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  refused(await act(w, 'edit-seating', { edit: { kind: 'unseat', playerId: '1' } }), 409, 'not-staged', 'open');
  landedOk(await act(w, 'stage'), 'stage');
  const before = tables(w);
  const cases: [string, Record<string, unknown>][] = [
    ['already-in', { kind: 'add-player', playerId: '1' }],
    ['unknown-player', { kind: 'unseat', playerId: '99' }],
    ['same-player', { kind: 'swap', a: '3', b: '3' }],
    ['unknown-cube', { kind: 'set-cube', table: 1, cubeId: '99' }],
    ['cube-in-use', { kind: 'add-table', cubeId: '2' }],
    ['unknown-table', { kind: 'remove-table', table: 5 }],
    ['same-table', { kind: 'swap-tables', a: 1, b: 1 }],
  ];
  for (const [code, edit] of cases) {
    const res = await act(w, 'edit-seating', { edit });
    refused(res, 409, code, JSON.stringify(edit));
    assert.equal(res.body.from, 'edit', code);
    withSnapshot(w, res, code);
  }
  assert.deepEqual(tables(w), before, 'nothing written');
  w.db.exec(`UPDATE draft_flights SET proposal = '{"left":"by hand"}' WHERE id = 1`);
  refused(await act(w, 'edit-seating', { edit: { kind: 'unseat', playerId: '1' } }), 409, 'restage');
});

test("edit-seating: a rival removing an add-player edit's player between its load and its batch makes it 409 stale (players exist), writing and logging nothing; sent again it is 404 gone", async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  const before = proposalOf(w);
  // Kit walks up after the stage, so the proposal does not hold him; he leaves after the edit's load. A leave stamps
  // the input, never the proposal the edit compares, so only the players exist line can stop the edit.
  const seen = join(w, 13, 'Kit');
  const db = withRival(w.db, /^SELECT id FROM draft_players WHERE id = \?2/, () => leave(w, 13));
  w.env.DRAFTS_DB = db;
  const body = { actionId: w.actionId(), seen, action: 'edit-seating', flightId: '1', edit: { kind: 'add-player', playerId: '13' } };
  const res = await send(w, body);
  assert.equal(db.rival.ran, 1);
  refused(res, 409, 'stale');
  withSnapshot(w, res, 'the players exist line');
  assert.equal(versionNow(w), seen + 1, 'the version moved for the rival only');
  assert.deepEqual(proposalOf(w), before, 'the proposal names no removed player');
  assert.deepEqual(stamps(w), { status: 'staged', stale: 1, changed: seen + 1, proposal: 2, overrides: 1 });
  assert.deepEqual(details(w, 'edit-seating'), [], 'no edit-seating row');
  w.env.DRAFTS_DB = w.db;
  refused(await send(w, body), 404, 'gone', 'the same action sent again');
  assert.deepEqual(proposalOf(w), before);
  assert.deepEqual([logLines(w.log), w.db.rows('SELECT id FROM draft_errors').length], [[], 0], 'nothing logged');
});

// ---------- fire ----------

test('fire from open: stages and fires in one write; pods, seats, priorities, votes through cubeVotes, the summary and lineup_by are stored', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  const res = await act(w, 'fire', {}, 1);
  landedOk(res, 'fire');
  const input = inputOf(SMALL);
  const staged = staging(input);
  assert.equal(staged.lineupBy, 'vote');
  assert.deepEqual(stored(w), fired(input, { ...staged, tables: staged.seating.tables }, 2));
  // The same, counted by hand: Fay sent no ballot, Gus an empty one; Arcana and Bramble tie on first choices.
  const { votes, summary, lineup_by } = stored(w).flight;
  assert.deepEqual(votes, {
    players: 12,
    ballots: 11,
    cubes: [
      { cubeId: '1', byRank: [4, 2, 0], avoids: 1 },
      { cubeId: '2', byRank: [4, 2, 0], avoids: 0 },
      { cubeId: '3', byRank: [2, 2, 1], avoids: 2 },
    ],
  });
  assert.deepEqual(summary, {
    totals: { players: 12, tables: 2, first: 8, second: 1, third: 0, unranked: 1, noRanking: 1, noBallot: 1, avoided: 0, fewestAvoided: 0 },
    notes: [{ code: 'count-edge', hostOnly: true, players: [], cubes: [], counts: [2, 1, 2] }],
  });
  assert.equal(lineup_by, 'vote');
  assert.equal(flightRow(w).staged_at, AT, 'fired from open, so staged now too');
  // Every seated player's priority is their seat's carry, with the player stamp.
  const carry = new Map(staged.rows.map((row) => [Number(row.playerId), row.carry]));
  assert.deepEqual(
    priorities(w),
    SMALL.players.map((_, i) => ({ id: i + 1, priority: carry.get(i + 1), changed_version: 2 })),
  );
  // The answer: the pods seated with idle timers, the host's seats, votes, summary and lineupBy.
  assert.deepEqual(
    res.body.pods.map((pod) => [pod.table, pod.cubeId, pod.status, pod.timer.state, pod.timer.lengthMs]),
    [
      [1, '1', 'seated', 'idle', ROUND_MS],
      [2, '2', 'seated', 'idle', ROUND_MS],
    ],
  );
  assert.equal(res.body.host?.seats.length, 12);
  assert.deepEqual([hostFlight(res)?.status, hostFlight(res)?.lineupBy, hostFlight(res)?.proposal], ['running', 'vote', null]);
  assert.deepEqual(hostFlight(res)?.votes, stored(w).flight.votes);
  assert.deepEqual(hostFlight(res)?.summary, stored(w).flight.summary);
  assert.deepEqual(details(w, 'fire'), [{ flightId: '1' }]);
  // A second fire finds it running.
  const again = await act(w, 'fire');
  refused(again, 409, 'fired');
  withSnapshot(w, again, 'fire twice');
});

test('fire from staged: the edited seating fires with checkStaging rows; a set-cube edit makes lineup_by host; staged_at is kept', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  for (const edit of [
    { kind: 'swap', a: '3', b: '7' },
    { kind: 'set-cube', table: 2, cubeId: '3' },
  ]) {
    landedOk(await act(w, 'edit-seating', { edit }), edit.kind);
  }
  const proposal = proposalOf(w);
  const later = new Date(NOW.getTime() + 5 * MINUTE);
  t.mock.timers.setTime(later.getTime());
  const res = await act(w, 'fire');
  landedOk(res, 'fire');
  const input = inputOf(SMALL);
  const check = checkStaging(input, proposal.seating, proposal.staged);
  assert.ok(!('error' in check));
  assert.deepEqual(check.blocks, []);
  assert.equal(check.lineupBy, 'host');
  assert.deepEqual(stored(w), fired(input, { ...check, tables: proposal.seating.tables, notes: proposal.staged.notes }, 5, later.toISOString()));
  assert.deepEqual(
    stored(w)
      .seats.filter((seat) => seat.player_id === 3 || seat.player_id === 7)
      .map((seat) => seat.reason.code),
    ['host-moved', 'host-moved'],
  );
  assert.equal(flightRow(w).staged_at, AT, 'kept from the stage');
  const carry = new Map(check.rows.map((row) => [Number(row.playerId), row.carry]));
  assert.deepEqual(
    priorities(w).map((row) => row.priority),
    SMALL.players.map((_, i) => carry.get(i + 1)),
  );
});

test('fire: a seating with a problem is refused blocked with its blocks, even with force, and nothing is written', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  landedOk(await act(w, 'edit-seating', { edit: { kind: 'add-table', cubeId: '3' } }), 'an empty third table');
  const before = tables(w);
  for (const force of [false, true]) {
    const res = await act(w, 'fire', { force });
    refused(res, 409, 'blocked', `force ${force}`);
    assert.deepEqual(res.body.blocks, [{ code: 'table-too-small', players: [], tables: [3] }], `force ${force}`);
    withSnapshot(w, res, `force ${force}`);
  }
  assert.deepEqual(tables(w), before);
});

test('fire: a stale proposal is refused stale-proposal without force, and fires with force from the input as it is now', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  const proposal = proposalOf(w);
  // Fay sends a ballot after the staging: Cinder first, and she marks Bramble, where she sits.
  ballot(w, 8, [3], [2]);
  const before = tables(w);
  const res = await act(w, 'fire');
  refused(res, 409, 'stale-proposal');
  withSnapshot(w, res, 'stale-proposal');
  assert.equal(hostFlight(res)?.stale, true);
  assert.deepEqual(tables(w), before, 'nothing written');
  const forced = await act(w, 'fire', { force: true });
  landedOk(forced, 'fire with force');
  const input = inputOf({ ...SMALL, players: SMALL.players.map((p) => (p.handle === 'Fay' ? { handle: 'Fay', ranking: [3], avoid: [2] } : p)) });
  const check = checkStaging(input, proposal.seating, proposal.staged);
  assert.ok(!('error' in check));
  assert.deepEqual(stored(w), fired(input, { ...check, tables: proposal.seating.tables, notes: proposal.staged.notes }, 4));
  const fay = stored(w).seats.find((seat) => seat.player_id === 8);
  assert.deepEqual([fay?.avoided, fay?.reason.code], [1, 'avoided-after-change']);
  assert.deepEqual(details(w, 'fire'), [{ flightId: '1', force: true }]);
});

test('fire: the staging\'s forced-avoid note is stored while the rows that fire bear it out, after a ballot sent again unchanged too', async (t) => {
  const w = world(t);
  await plant(w, MARKS);
  landedOk(await act(w, 'stage'), 'stage');
  const proposal = proposalOf(w);
  assert.deepEqual(
    proposal.staged.notes.map((note) => [note.code, note.players]),
    [
      ['sizes-moved-for-avoids', []],
      ['forced-avoid', ['4']],
    ],
  );
  // Bay sends the ballot she sent before: the proposal turns stale, so fire needs force, but the input reads the same.
  ballot(w, 2, [2], [1]);
  refused(await act(w, 'fire'), 409, 'stale-proposal');
  const res = await act(w, 'fire', { force: true });
  landedOk(res, 'fire with force');
  const input = inputOf(MARKS);
  const check = checkStaging(input, proposal.seating, proposal.staged);
  assert.ok(!('error' in check));
  assert.deepEqual(stored(w), fired(input, { ...check, tables: proposal.seating.tables, notes: proposal.staged.notes }, versionNow(w)));
  assert.deepEqual(
    stored(w).flight.summary.notes.map((note) => note.code),
    ['sizes-moved-for-avoids', 'forced-avoid'],
  );
  const dee = stored(w).seats.find((seat) => seat.player_id === 4);
  assert.deepEqual([dee?.avoided, dee?.carry, dee?.reason.code, dee?.reason.line], [1, 1, 'forced-avoid', 16]);
  assert.deepEqual(hostFlight(res)?.summary, stored(w).flight.summary);
});

test('fire: the forced-avoid note is left out once another player\'s ballot change turns its row into avoided-after-change; other notes stay', async (t) => {
  const w = world(t);
  await plant(w, MARKS);
  landedOk(await act(w, 'stage'), 'stage');
  const proposal = proposalOf(w);
  // Bay drops her mark on Arcana after the staging: she and Dee could trade seats now, so the note's claim is false.
  ballot(w, 2, [2]);
  const res = await act(w, 'fire', { force: true });
  landedOk(res, 'fire with force');
  const input = inputOf({ ...MARKS, players: MARKS.players.map((p) => (p.handle === 'Bay' ? { handle: 'Bay', ranking: [2] } : p)) });
  const check = checkStaging(input, proposal.seating, proposal.staged);
  assert.ok(!('error' in check));
  assert.deepEqual([check.totals.avoided, check.totals.fewestAvoided, check.lineupBy], [1, 0, 'vote']);
  const notes = proposal.staged.notes.filter((note) => note.code !== 'forced-avoid');
  assert.deepEqual(stored(w), fired(input, { ...check, tables: proposal.seating.tables, notes }, versionNow(w)));
  assert.deepEqual(
    stored(w).flight.summary.notes.map((note) => note.code),
    ['sizes-moved-for-avoids'],
  );
  const dee = stored(w).seats.find((seat) => seat.player_id === 4);
  assert.deepEqual([dee?.avoided, dee?.carry, dee?.reason.code, dee?.reason.line, dee?.reason.misses], [1, 1, 'avoided-after-change', null, []]);
  assert.deepEqual(hostFlight(res)?.summary, stored(w).flight.summary);
});

test('fire: a proposal staged by another engine version is refused restage, even with force; staged again, it fires', async (t) => {
  const w = world(t);
  await plant(w, SMALL);
  landedOk(await act(w, 'stage'), 'stage');
  w.db.exec(`UPDATE draft_flights SET proposal = json_set(proposal, '$.engine', ${DRAFTS_ENGINE_VERSION - 1}) WHERE id = 1`);
  const before = tables(w);
  const res = await act(w, 'fire', { force: true });
  refused(res, 409, 'restage');
  withSnapshot(w, res, 'restage');
  assert.deepEqual(tables(w), before);
  landedOk(await act(w, 'stage'), 'stage again');
  assert.equal(proposalOf(w).engine, DRAFTS_ENGINE_VERSION);
  landedOk(await act(w, 'fire'), 'fire');
  assert.equal(flightRow(w).status, 'running');
});

// ---------- a 24-player night ----------

test('a 24-player night: ballots, a featured player and locks staged, priority read and carried, a stale proposal fired with force', async (t) => {
  const w = world(t);
  await plant(w, BIG);
  const overrides = {
    featured: { playerId: '1', cubeId: '4' },
    locks: [
      { playerId: '2', cubeId: '1' },
      { playerId: '3', cubeId: '1' },
    ],
  };
  landedOk(await act(w, 'set-flight', overrides), 'Ash featured at Lantern; Bay and Sam locked to Arcana');
  landedOk(await act(w, 'stage'), 'stage');
  const staged = staging(inputOf(BIG, overrides));
  assert.deepEqual(proposalOf(w).staged, json(staged));
  // Ash has table 1, seat 1, at Lantern; Bay and Sam sit at Arcana's table; three tables of 8.
  const [first] = staged.seating.tables;
  assert.deepEqual([first.table, first.cubeId, first.seats[0]], [1, '4', '1']);
  const cubeOf = (id: string) => staged.seating.tables.find((table) => table.seats.includes(id))?.cubeId;
  assert.deepEqual([cubeOf('2'), cubeOf('3')], ['1', '1']);
  assert.deepEqual(
    staged.seating.tables.map((table) => table.seats.length),
    [8, 8, 8],
  );
  // Priority is read: Kit, who ranked only Cinder and sits at Lantern, keeps the 2 he came in with.
  const kit = (rows: readonly SeatRow[]) => rows.find((row) => row.playerId === '13')?.carry;
  assert.equal(kit(staged.rows), 2);
  assert.equal(kit(staging(inputOf({ ...BIG, players: BIG.players.map((p) => ({ ...p, priority: 0 })) }, overrides)).rows), 0);

  // The host takes Ada out of the seating. Then Eli ranks again and marks Arcana, where he sits; Lu leaves; Wren walks in.
  landedOk(await act(w, 'edit-seating', { edit: { kind: 'unseat', playerId: '4' } }), 'unseat Ada');
  ballot(w, 7, [3, 2], [1]);
  leave(w, 14);
  join(w, 25, 'Wren');
  const refusedFire = await act(w, 'fire');
  refused(refusedFire, 409, 'stale-proposal');
  withSnapshot(w, refusedFire, 'stale');
  assert.equal(hostFlight(refusedFire)?.stale, true);

  const res = await act(w, 'fire', { force: true });
  landedOk(res, 'fire with force');
  const now: Night = {
    cubes: BIG.cubes,
    players: [...BIG.players.map((p, i) => ({ ...p, id: i + 1 })).filter((p) => p.handle !== 'Lu'), { id: 25, handle: 'Wren', ranking: null }].map((p) =>
      p.handle === 'Eli' ? { ...p, ranking: [3, 2], avoid: [1] } : p,
    ),
  };
  const input = inputOf(now, overrides);
  // The stored seating (Ada unseated) less Lu, who left, checked against the input as it is now.
  const cubeIds = ['1', '2', '3', '4', '5'];
  const edited = editSeating(staged.seating, { kind: 'unseat', playerId: '4' }, cubeIds);
  assert.ok(!('error' in edited));
  const seating = editSeating(edited, { kind: 'remove-player', playerId: '14' }, cubeIds);
  assert.ok(!('error' in seating));
  const check = checkStaging(input, seating, staged);
  assert.ok(!('error' in check));
  assert.deepEqual(check.blocks, []);
  assert.deepEqual(check.warnings.find((warning) => warning.code === 'unseated')?.players, ['25', '4']);
  const version = versionNow(w);
  assert.equal(version, 8);
  assert.deepEqual(stored(w), fired(input, { ...check, tables: seating.tables, notes: staged.notes }, version));
  const seats = stored(w).seats;
  assert.equal(seats.length, 22);
  assert.deepEqual(
    seats.filter((seat) => [4, 14, 25].includes(seat.player_id)),
    [],
    'Ada stays out, Lu left, and Wren waits for add-late',
  );
  const byId = new Map(seats.map((seat) => [seat.player_id, seat]));
  assert.deepEqual([byId.get(1)?.reason.code, byId.get(2)?.reason.code, byId.get(3)?.reason.code], ['featured', 'locked', 'locked']);
  assert.deepEqual([byId.get(7)?.avoided, byId.get(7)?.reason.code], [1, 'avoided-after-change']);
  assert.deepEqual(
    stored(w).pods.map((pod) => [pod.table_number, pod.draft_cube_id, pod.state.players.length]),
    [
      [1, 4, 8],
      [2, 1, 7],
      [3, 2, 7],
    ],
  );
  assert.deepEqual([stored(w).flight.votes.players, stored(w).flight.votes.ballots], [24, 21]);
  // Priority carried: each seated player now holds their seat's carry, with the fire's stamp. Players with no seat keep
  // theirs, stamp and all: Ada her 2, Wren the 0 she joined with.
  const after = new Map(priorities(w).map((row) => [Number(row.id), row]));
  for (const seat of seats) {
    assert.deepEqual([after.get(seat.player_id)?.priority, after.get(seat.player_id)?.changed_version], [seat.carry, version], `player ${seat.player_id}`);
  }
  assert.deepEqual(after.get(4), { id: 4, priority: 2, changed_version: 1 });
  assert.deepEqual(after.get(25), { id: 25, priority: 0, changed_version: version - 1 });
  assert.deepEqual(
    [4, 5, 7, 13].map((id) => after.get(id)?.priority),
    [2, 0, 1, 2],
    'Ada keeps hers unseated, Cam starts over, Eli on a Cube he marked goes up, Kit keeps his',
  );
  assert.equal(hostFlight(res)?.lineupBy, check.lineupBy);
  assert.equal(res.body.pods.length, 3);
});
