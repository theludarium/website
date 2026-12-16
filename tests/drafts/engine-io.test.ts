// Tests for the engine bridge, src/server/drafts/engine-io.ts: the staging input built from database rows,
// the stored proposal, fire (rows, pods, votes, summary and lineupBy), seats after fire with refitReason,
// pod status and actions, report flags, and the standings view.ts shows. Pure code: no database and no
// clock. Nights use draft ids (Cube 1 is Arcana, 2 Bramble, 3 Cinder); random nights come from seeded(),
// and every check in a seeded loop names its seed.
// Spec: docs/drafts/DATA-AND-API.md sections 3, 6 and 12.
// Run: node --test tests/drafts/engine-io.test.ts
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { checkStaging, editSeating, seatingInFlight } from '../../src/lib/drafts/fix.ts';
import { carryFor, cubeVotes, inputKey, readNight } from '../../src/lib/drafts/night.ts';
import { applyPodAction, createPod } from '../../src/lib/drafts/pod.ts';
import { podSeed, seeded } from '../../src/lib/drafts/random.ts';
import { DRAFTS_ENGINE_VERSION } from '../../src/lib/drafts/shared.ts';
import { stageFlight } from '../../src/lib/drafts/stage.ts';
import * as engineStandings from '../../src/lib/drafts/standings.ts';
import {
  OVERRIDE_REFUSALS,
  applyPod,
  editProposal,
  eventStandings,
  fire,
  hostPodAction,
  moveActions,
  nightAfterFire,
  nightPlayer,
  opponentIn,
  overridesRefusal,
  playerPodAction,
  podStandings,
  podStatus,
  readPodState,
  readProposal,
  refitReason,
  reportFlag,
  reseatPod,
  runningCubes,
  seatAfterFire,
  seatsAfterCubeChange,
  seatsAfterCubeSwap,
  stagedProposal,
  stageInput,
  stageProposal,
  summaryFrom,
  votesFrom,
  withOverrides,
} from '../../src/server/drafts/engine-io.ts';
import type { HostAction, PlayerAction, StoredProposal } from '../../src/lib/drafts/shared.ts';
import type {
  Ballot,
  Night,
  NightPlayer,
  PodAction,
  PodState,
  ReasonCode,
  SeatReason,
  SeatRow,
  SeededRandom,
  StageErrorCode,
  StageInput,
  StageNote,
  StageResult,
  StagingTotals,
} from '../../src/lib/drafts/types.ts';
import type { Fired, FlightFireRow, OverrideChange, SeatUpdate } from '../../src/server/drafts/engine-io.ts';
import type { StandingsSource } from '../../src/server/drafts/view.ts';

// ---------- helpers ----------

const NAMES = ['Arcana', 'Bramble', 'Cinder', 'Drift', 'Ember', 'Fable'];
const LETTERS = 'ABCDEF';
const ACTION_ID = 'engine-io-test-0001';
const HOST = { role: 'host' } as const;

type Row = Record<string, unknown>;
/** One flight's rows as the database returns them. */
type NightRows = { flight: Row; cubes: Row[]; entries: Row[]; players: Row[] };

/** The draft_cubes id of a Cube letter, as engine text: A is '1', B is '2', and on. */
const cube = (letter: string): string => String(LETTERS.indexOf(letter) + 1);
/** Cube ids from letters, '>' skipped: 'B>A' is ['2', '1']. */
const cubes = (letters: string): string[] => letters.split('').filter((letter) => letter !== '>').map(cube);

/** Freezes a fixture all the way down, so code that changes its input throws. */
function deepFreeze<T>(value: T): T {
  const stack: unknown[] = [value];
  for (let step = 0; stack.length > 0 && step < 1_000_000; step += 1) {
    const item = stack.pop();
    if (typeof item !== 'object' || item === null || Object.isFrozen(item)) continue;
    Object.freeze(item);
    for (const child of Object.values(item)) stack.push(child);
  }
  return value;
}

/** draft_cubes rows for the first `count` Cubes, with columns stageInput does not read. */
const cubeRows = (count: number): Row[] =>
  NAMES.slice(0, count).map((name, i) => ({ id: i + 1, draft_id: 3, cube_id: null, cube_name: name, cube_owner: 'Ash' }));

/** One draft_entries row. ranking 'B>A' ranks Bramble then Arcana, '' ranks nothing, null sends no ballot; avoid 'C' marks Cinder. */
function entryRow(playerId: number, ranking: string | null, avoid = ''): Row {
  return {
    flight_id: 1,
    player_id: playerId,
    ranking: ranking === null ? null : JSON.stringify(cubes(ranking)),
    avoid: avoid === '' ? null : JSON.stringify(cubes(avoid)),
    entered_by: 'player',
    updated_at: '2026-12-10T19:00:00.000Z',
  };
}

const entryRows = (from: number, count: number, ranking: string | null, avoid = ''): Row[] =>
  Array.from({ length: count }, (_, i) => entryRow(from + i, ranking, avoid));

/** One draft_players row with an invented handle. */
const playerRow = (playerId: number, priority = 0, handle = `Guest ${playerId}`): Row => ({
  id: playerId,
  draft_id: 3,
  handle,
  handle_key: handle.toLowerCase(),
  priority,
  locked: 0,
  added_by: null,
  created_at: '2026-12-10T18:00:00.000Z',
});

/** A draft_flights row as loaded: open, overrides NULL unless changed. */
const flightRow = (seed: number, change: Row = {}): Row => ({
  id: 1,
  draft_id: 3,
  number: 1,
  status: 'open',
  seed,
  pod_count: null,
  lineup: null,
  locks: null,
  featured: null,
  proposal: null,
  proposal_stale: 0,
  lineup_by: null,
  changed_version: 4,
  ...change,
});

const nightRows = (flight: Row, cubeList: Row[], entries: Row[]): NightRows => ({
  flight,
  cubes: cubeList,
  entries,
  players: entries.map((entry) => playerRow(Number(entry.player_id))),
});

const inputOf = (rows: NightRows): StageInput => stageInput(rows.flight, rows.cubes, rows.entries, rows.players);

/**
 * E2 of ENGINE.md section 22.4 with draft ids, seed 1: players 11 to 21 rank Bramble and mark Arcana, 31 ranks
 * Cinder then Arcana, 41 to 44 rank Arcana then Bramble. Bramble holds 10 at most, so one of 11 to 21 sits at
 * Arcana as a forced-avoid.
 */
const E2 = deepFreeze(nightRows(flightRow(1), cubeRows(3), [...entryRows(11, 11, 'B', 'A'), entryRow(31, 'C>A'), ...entryRows(41, 4, 'A>B')]));
/** E2 with players 11 to 21 also marking Cinder (the refit case of the amendment). */
const E2_MARKS_AC = deepFreeze(
  nightRows(flightRow(1), cubeRows(3), [...entryRows(11, 11, 'B', 'AC'), entryRow(31, 'C>A'), ...entryRows(41, 4, 'A>B')]),
);
/** S4 with draft ids, seed 4: 51 to 53 rank Arcana then Bramble, 61 to 63 rank Bramble and mark Arcana. One table; marks settle the tie. */
const S4 = deepFreeze(nightRows(flightRow(4), cubeRows(2), [...entryRows(51, 3, 'A>B'), ...entryRows(61, 3, 'B', 'A')]));

function read(input: StageInput, label = 'fixture'): Night {
  const night = readNight(input);
  if ('error' in night) assert.fail(`${label}: readNight refused ${night.error}`);
  return night;
}

function staged(input: StageInput, label = 'fixture'): StoredProposal {
  const proposal = stageProposal(input);
  if ('error' in proposal) assert.fail(`${label}: stage refused ${JSON.stringify(proposal)}`);
  return proposal;
}

/** The engine's own staging with alternatives off, as stage and fire make it. Narrowed here, once, outside any loop. */
function stagedFresh(input: StageInput, label = 'fixture'): StageResult {
  const result = stageFlight(input, { alternatives: false });
  if ('error' in result) assert.fail(`${label}: stageFlight refused ${result.error}`);
  return result;
}

function edited(proposal: StoredProposal, edit: Parameters<typeof editProposal>[1], cubeList: Row[]): StoredProposal {
  const next = editProposal(proposal, edit, cubeList);
  if ('error' in next) assert.fail(`edit ${JSON.stringify(edit)} refused ${next.error}`);
  return next;
}

function fired(input: StageInput, flight: FlightFireRow, force = false, label = 'fire'): Fired {
  const out = fire(input, flight, force);
  if ('error' in out) assert.fail(`${label}: fire refused ${JSON.stringify(out)}`);
  return out;
}

/** The flight row of a staged flight holding this proposal, as stored JSON. */
const stagedFlight = (proposal: unknown, stale = 0): FlightFireRow => ({ status: 'staged', proposal: JSON.stringify(proposal), proposal_stale: stale });
const OPEN: FlightFireRow = { status: 'open', proposal: null, proposal_stale: 0 };

function rowFor(rows: readonly SeatRow[], playerId: string, label = 'rows'): SeatRow {
  const row = rows.find((one) => one.playerId === playerId);
  if (row === undefined) assert.fail(`${label}: no row for ${playerId}`);
  return row;
}

/** draft_pods rows as fire writes them; pod ids are 100 plus the table. */
const podRowsOf = (out: Fired): Row[] =>
  out.pods.map((pod) => ({ id: 100 + pod.table, flight_id: 1, table_number: pod.table, draft_cube_id: Number(pod.cubeId), state: JSON.stringify(pod.state) }));

/** draft_seats rows as fire writes them. */
const seatRowsOf = (out: Fired): Row[] =>
  out.rows.map((row) => ({
    flight_id: 1,
    pod_id: 100 + row.table,
    player_id: Number(row.playerId),
    rank: row.rank,
    avoided: row.avoided ? 1 : 0,
    carry: row.carry,
    reason: JSON.stringify(row.reason),
    created_at: '2026-12-10T19:30:00.000Z',
  }));

function updatesOf(out: SeatUpdate[] | { error: string }, label: string): Map<string, SeatUpdate> {
  if (!Array.isArray(out)) assert.fail(`${label}: refused ${out.error}`);
  return new Map(out.map((update): [string, SeatUpdate] => [update.playerId, update]));
}

const reason = (code: ReasonCode, rank = 0, ranked = 1, misses: SeatReason['misses'] = [], line: number | null = null): SeatReason => ({
  code,
  rank,
  ranked,
  misses,
  line,
});

const notRunning = (cubeId: string, rank: number): SeatReason['misses'][number] => ({
  cubeId,
  rank,
  why: 'not-running',
  by: 'votes',
  lostTo: null,
  wanted: null,
  open: null,
});

const full = (cubeId: string, rank: number): SeatReason['misses'][number] => ({
  cubeId,
  rank,
  why: 'full',
  by: null,
  lostTo: 'draw',
  wanted: 11,
  open: 10,
});

/** A NightPlayer built by hand, as readNight would give it. */
const person = (id: string, ranking: string[], avoid: string[] = [], hasBallot = true): NightPlayer => ({
  id,
  name: '',
  hasBallot,
  ranking,
  avoid,
  setAside: false,
  priority: 0,
  draw: 0,
  lock: null,
});

function shuffled<T>(rnd: SeededRandom, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = rnd.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A pod of players '1' to `count`, with round 1 paired. */
function podWithRound(count: number, seed = 9): PodState {
  const pod = createPod({ seed, players: Array.from({ length: count }, (_, i) => ({ id: String(i + 1), seat: i + 1 })) });
  if ('error' in pod) assert.fail(`createPod refused ${pod.error}`);
  const out = applyPodAction(pod, { type: 'start-round', actor: HOST, round: 1 });
  if ('error' in out) assert.fail(`start-round refused ${out.error}`);
  return out.state;
}

function applied(state: PodState, action: PodAction, label: string): PodState {
  const out = applyPodAction(state, action);
  if ('error' in out) assert.fail(`${label}: ${out.error}`);
  return out.state;
}

// ---------- the staging input ----------

test('stageInput: rows by column name, extra columns ignored, Cubes and entries in id order', () => {
  const cubeList = deepFreeze([
    { id: 10, draft_id: 3, cube_id: 'lib-7', cube_name: 'Drift', cube_owner: 'Ash' },
    { id: 2, draft_id: 3, cube_id: null, cube_name: 'Bramble', cube_owner: '' },
    { id: 9, draft_id: 3, cube_id: null, cube_name: 'Cinder', cube_owner: '' },
  ]);
  const entries = deepFreeze([
    { flight_id: 1, player_id: 12, ranking: '["9","2"]', avoid: '["10"]', entered_by: 'host', updated_at: '2026-12-10T19:00:00.000Z' },
    { flight_id: 1, player_id: 4, ranking: null, avoid: null, entered_by: 'player', updated_at: '2026-12-10T19:00:00.000Z' },
    { flight_id: 1, player_id: 7, ranking: '[]', avoid: null, entered_by: 'player', updated_at: '2026-12-10T19:00:00.000Z' },
  ]);
  const players = deepFreeze([
    { id: 12, handle: 'Bay', priority: 0, locked: 1, added_by: 'host' },
    { id: 4, handle: 'Ash', priority: 2, locked: 0, added_by: null },
    { id: 30, handle: 'Cove', priority: 3 },
  ]);
  assert.deepEqual(stageInput(flightRow(77), cubeList, entries, players), {
    seed: 77,
    // Numeric id order: 10 comes after 9.
    cubes: [
      { id: '2', name: 'Bramble' },
      { id: '9', name: 'Cinder' },
      { id: '10', name: 'Drift' },
    ],
    players: [
      { id: '4', name: 'Ash', ballot: null, priority: 2 },
      // No players row: no handle and priority 0, as view.ts's stand-in reads it.
      { id: '7', name: '', ballot: { ranking: [], avoid: [] }, priority: 0 },
      { id: '12', name: 'Bay', ballot: { ranking: ['9', '2'], avoid: ['10'] }, priority: 0 },
    ],
    locks: [],
  });
});

test('stageInput: a ballot is null only when ranking is NULL, and lists that do not read are empty', () => {
  const cases: [unknown, unknown, Ballot | null][] = [
    [null, null, null],
    [null, '["2"]', null],
    ['[]', null, { ranking: [], avoid: [] }],
    ['["2","1"]', '["3"]', { ranking: ['2', '1'], avoid: ['3'] }],
    ['["2",4,null]', '[1,"3"]', { ranking: ['2'], avoid: ['3'] }],
    ['not json', '{"a":1}', { ranking: [], avoid: [] }],
    ['"2"', '', { ranking: [], avoid: [] }],
  ];
  for (const [ranking, avoid, ballot] of cases) {
    const input = stageInput(flightRow(5), cubeRows(3), [{ player_id: 1, ranking, avoid }], []);
    assert.deepEqual(input.players[0].ballot, ballot, `ranking ${String(ranking)}, avoid ${String(avoid)}`);
  }
});

test('stageInput: overrides are parsed, NULL is left out, and a lock or featured seat of a player not entered is dropped', () => {
  const entries = [entryRow(4, 'A'), entryRow(12, 'B')];
  const plain = stageInput(flightRow(5), cubeRows(3), entries, []);
  assert.deepEqual(Object.keys(plain), ['seed', 'cubes', 'players', 'locks']);
  assert.deepEqual(plain.locks, []);

  const locks = '[{"playerId":"12","cubeId":"1"},{"playerId":"99","cubeId":"2"},{"playerId":"4"},7]';
  const change = { pod_count: 2, lineup: '["3","1"]', locks, featured: '{"playerId":"4","cubeId":"3"}' };
  const set = stageInput(flightRow(5, change), cubeRows(3), entries, []);
  assert.deepEqual(
    { podCount: set.podCount, lineup: set.lineup, locks: set.locks, featured: set.featured },
    { podCount: 2, lineup: ['3', '1'], locks: [{ playerId: '12', cubeId: '1' }], featured: { playerId: '4', cubeId: '3' } },
  );

  const left = stageInput(flightRow(5, { featured: '{"playerId":"99","cubeId":"3"}' }), cubeRows(3), entries, []);
  assert.equal('featured' in left, false, 'a featured player who left is dropped');
  const broken = stageInput(flightRow(5, { lineup: '[oops', locks: 'nope', featured: '{' }), cubeRows(3), entries, []);
  assert.deepEqual(Object.keys(broken), ['seed', 'cubes', 'players', 'locks'], 'text that does not read is NULL');
  assert.deepEqual(broken.locks, []);
  // An empty lineup is kept, so readNight refuses it as the host set it.
  const empty = stageInput(flightRow(5, { lineup: '[]' }), cubeRows(3), entries, []);
  assert.deepEqual(empty.lineup, []);
  assert.deepEqual(readNight(empty), { error: 'empty-lineup' });
});

test('stageInput: row order changes nothing, and rows as the write pipeline loads them type-check', () => {
  const want = inputOf(E2);
  const key = inputKey(read(want));
  for (let seed = 1; seed <= 20; seed += 1) {
    const rnd = seeded(seed);
    const input = stageInput(E2.flight, shuffled(rnd, E2.cubes), shuffled(rnd, E2.entries), shuffled(rnd, E2.players));
    assert.deepEqual(input, want, `seed ${seed}`);
    assert.equal(inputKey(read(input, `seed ${seed}`)), key, `seed ${seed}`);
  }
  // Loaded.rows in write.ts: rows by statement name, each a Record<string, unknown>.
  const loaded: Record<string, Record<string, unknown>[]> = { flight: [E2.flight], cubes: E2.cubes, entries: E2.entries, players: E2.players };
  assert.deepEqual(stageInput(loaded.flight[0], loaded.cubes, loaded.entries, loaded.players), want);
});

// ---------- the stored proposal ----------

test('proposal: stage stores the whole staging, and a JSON round trip keeps inputKey and lineupBy', () => {
  const input = deepFreeze(inputOf(E2));
  const proposal = staged(input);
  const expected = stagedFresh(input);
  assert.deepEqual(proposal, { engine: DRAFTS_ENGINE_VERSION, staged: expected, seating: expected.seating, edits: 0 });
  assert.notEqual(proposal.seating, proposal.staged.seating, 'edits never touch the staging');
  assert.equal(proposal.staged.inputKey, inputKey(read(input)));
  assert.equal(proposal.staged.lineupBy, 'vote');
  assert.deepEqual(proposal.staged.alternatives, []);

  const back = readProposal(JSON.stringify(proposal));
  assert.ok(back !== null);
  assert.deepEqual(back, proposal);
  const check = checkStaging(input, back.seating, back.staged);
  assert.ok(!('error' in check));
  assert.deepEqual([check.blocks, check.warnings, check.rows, check.lineupBy], [[], [], proposal.staged.rows, 'vote']);
  assert.deepEqual(stageProposal(stageInput(E2.flight, E2.cubes, E2.entries.slice(0, 1), [])), { error: 'too-few-players', from: 'stage' });
});

test('proposal: readProposal and stagedProposal refuse what checkStaging and editSeating cannot use', () => {
  const good = staged(inputOf(E2));
  const text = JSON.stringify(good);
  for (const bad of [null, undefined, '', 'not json', '[]', '7']) assert.equal(readProposal(bad), null, String(bad));
  const broken: [string, unknown][] = [
    ['engine as text', { ...good, engine: '1' }],
    ['no edits', { ...good, edits: null }],
    ['a seating with no unseated list', { ...good, seating: { tables: [] } }],
    ['no staged rows', { ...good, staged: { ...good.staged, rows: null } }],
    ['no staged notes', { ...good, staged: { ...good.staged, notes: {} } }],
    ['no staged seating', { ...good, staged: { ...good.staged, seating: null } }],
    ['no input key', { ...good, staged: { ...good.staged, inputKey: null } }],
    ['no lineupBy', { ...good, staged: { ...good.staged, lineupBy: 2 } }],
  ];
  for (const [label, value] of broken) assert.equal(readProposal(JSON.stringify(value)), null, label);
  assert.deepEqual(readProposal(good), good, 'a proposal already read passes through');

  assert.deepEqual(stagedProposal({ status: 'open', proposal: text }), { error: 'not-staged' });
  assert.deepEqual(stagedProposal({ status: 'running', proposal: text }), { error: 'not-staged' });
  assert.deepEqual(stagedProposal({ status: 'staged', proposal: null }), { error: 'restage' });
  assert.deepEqual(stagedProposal({ status: 'staged', proposal: '{"engine":1}' }), { error: 'restage' });
  assert.deepEqual(stagedProposal({ status: 'staged', proposal: text }), good);
});

test('proposal: editProposal applies one edit and counts it, and engine refusals come from edit', () => {
  const proposal = deepFreeze(staged(inputOf(E2)));
  const tables = proposal.seating.tables.map((table) => table.cubeId);
  assert.deepEqual(tables, [cube('B'), cube('A')]);
  const toC = edited(proposal, { kind: 'set-cube', table: 1, cubeId: cube('C') }, E2.cubes);
  assert.deepEqual([toC.engine, toC.edits], [DRAFTS_ENGINE_VERSION, 1]);
  assert.equal(toC.staged, proposal.staged, 'the staging is kept as staged');
  assert.deepEqual(toC.seating.tables.map((table) => table.cubeId), [cube('C'), cube('A')]);
  assert.equal(edited(toC, { kind: 'swap-tables', a: 1, b: 2 }, E2.cubes).edits, 2);
  assert.deepEqual(editProposal(proposal, { kind: 'set-cube', table: 1, cubeId: cube('A') }, E2.cubes), { error: 'cube-in-use', from: 'edit' });
  assert.deepEqual(editProposal(proposal, { kind: 'set-cube', table: 1, cubeId: '9' }, E2.cubes), { error: 'unknown-cube', from: 'edit' });
  assert.deepEqual(editProposal(proposal, { kind: 'remove-player', playerId: '99' }, E2.cubes), { error: 'unknown-player', from: 'edit' });
});

test('set-flight: withOverrides keeps, sets and clears, and overridesRefusal refuses only codes of the overrides', () => {
  const change = { pod_count: 2, lineup: '["1","2"]', featured: '{"playerId":"11","cubeId":"1"}', locks: '[{"playerId":"41","cubeId":"1"}]' };
  const input = deepFreeze(stageInput(flightRow(1, change), E2.cubes, E2.entries, E2.players));
  assert.deepEqual(withOverrides(input, {}), input);
  const cleared = withOverrides(input, { podCount: null, lineup: null, featured: null, locks: [] });
  assert.deepEqual(Object.keys(cleared).sort(), ['cubes', 'locks', 'players', 'seed']);
  assert.deepEqual(cleared.locks, []);
  const set = withOverrides(input, { podCount: 3, lineup: ['3', '2', '1'], featured: { playerId: '12', cubeId: '3' } });
  assert.deepEqual(
    { podCount: set.podCount, lineup: set.lineup, featured: set.featured, locks: set.locks },
    { podCount: 3, lineup: ['3', '2', '1'], featured: { playerId: '12', cubeId: '3' }, locks: input.locks },
  );

  const base = deepFreeze(inputOf(E2));
  const lock = (playerId: string, cubeId: string) => ({ playerId, cubeId });
  const cases: [OverrideChange, StageErrorCode | null][] = [
    [{}, null],
    [{ locks: [lock('99', '1')] }, 'unknown-player'],
    [{ locks: [lock('11', '9')] }, 'unknown-cube'],
    [{ locks: [lock('11', '1'), lock('11', '2')] }, 'lock-conflict'],
    [{ lineup: [] }, 'empty-lineup'],
    [{ lineup: ['1', '1'] }, 'duplicate-cube'],
    [{ podCount: 0 }, 'bad-pod-count'],
    [{ podCount: 4 }, 'too-few-cubes'],
    [{ podCount: 2, lineup: ['1'] }, 'pods-lineup-mismatch'],
    [{ lineup: ['1'], locks: [lock('11', '2')] }, 'lock-outside-lineup'],
    [{ podCount: 1, locks: [lock('11', '1'), lock('12', '2')] }, 'locks-need-pods'],
    [{ podCount: 3 }, null],
    // Codes that depend on who has arrived are stored and reported by stage.
    [{ locks: E2.entries.slice(0, 11).map((entry) => lock(String(entry.player_id), '1')) }, null],
  ];
  for (const [overrides, code] of cases) {
    const next = withOverrides(base, overrides);
    assert.deepEqual(overridesRefusal(next), code === null ? null : { error: code, from: 'stage' }, JSON.stringify(overrides));
    if (code !== null) assert.ok(OVERRIDE_REFUSALS.includes(code), code);
  }
  assert.equal(readNight(withOverrides(base, cases[cases.length - 1][0])).hasOwnProperty('error'), true, 'eleven locks on one Cube overfill it');
  const four = stageInput(flightRow(2), cubeRows(3), entryRows(70, 4, 'A'), []);
  assert.deepEqual(readNight(withOverrides(four, { podCount: 3 })), { error: 'pods-too-small' });
  assert.equal(overridesRefusal(withOverrides(four, { podCount: 3 })), null);
  const one = stageInput(flightRow(2), cubeRows(3), entryRows(70, 1, 'A'), []);
  assert.equal(overridesRefusal(withOverrides(one, { locks: [lock('99', '9')] })), null, 'with one player readNight stops at too-few-players');
});

// ---------- fire ----------

test('fire from open: the staging rows, one pod per table seeded by podSeed, votes, summary and lineupBy', () => {
  const input = deepFreeze(inputOf(E2));
  const out = fired(input, OPEN);
  const expected = stagedFresh(input);
  assert.deepEqual(out.rows, expected.rows);
  assert.equal(out.lineupBy, 'vote');
  assert.deepEqual(out.summary, { totals: expected.totals, notes: expected.notes });
  assert.ok(out.summary.notes.some((note) => note.code === 'forced-avoid'), 'a fresh staging keeps its forced-avoid note');
  assert.deepEqual(
    out.pods.map((pod) => [pod.table, pod.cubeId]),
    expected.seating.tables.map((table) => [table.table, table.cubeId]),
  );
  for (const pod of out.pods) {
    const players = expected.rows.filter((row) => row.table === pod.table).map((row) => ({ id: row.playerId, seat: row.seat }));
    assert.deepEqual(pod.state, createPod({ seed: podSeed(1, pod.table), players }), `table ${pod.table}`);
    assert.equal(podStatus(pod.state), 'seated');
  }
  assert.deepEqual(out.votes, {
    players: 16,
    ballots: 16,
    cubes: [
      { cubeId: '1', byRank: [4, 1, 0], avoids: 11 },
      { cubeId: '2', byRank: [11, 4, 0], avoids: 0 },
      { cubeId: '3', byRank: [1, 0, 0], avoids: 0 },
    ],
  });
  // Carry is the priority each seated player brings to the next flight.
  const night = read(input);
  for (const row of out.rows) {
    const player = night.players.find((one) => one.id === row.playerId);
    assert.ok(player !== undefined);
    assert.equal(row.carry, carryFor(player, row.cubeId, ['2', '1']), row.playerId);
  }
});

test('fire from a staging: unedited it fires the staged rows and lineupBy; after set-cube lineupBy is host', () => {
  const input = deepFreeze(inputOf(E2));
  const proposal = staged(input);
  const same = fired(input, stagedFlight(proposal));
  assert.deepEqual(same.rows, proposal.staged.rows);
  assert.equal(same.lineupBy, 'vote');
  assert.deepEqual(same.summary, { totals: proposal.staged.totals, notes: proposal.staged.notes });

  const toC = edited(proposal, { kind: 'set-cube', table: 1, cubeId: cube('C') }, E2.cubes);
  const out = fired(input, stagedFlight(toC));
  const check = checkStaging(input, toC.seating, proposal.staged);
  assert.ok(!('error' in check));
  assert.equal(out.lineupBy, 'host');
  assert.equal(check.lineupBy, 'host');
  assert.deepEqual(out.rows, check.rows);
  assert.deepEqual(out.summary.totals, check.totals, 'totals of the rows that fire');
  assert.deepEqual(out.pods.map((pod) => pod.cubeId), [cube('C'), cube('A')]);
  assert.deepEqual(out.summary.notes, proposal.staged.notes.filter((note) => note.code !== 'forced-avoid'));

  // Tables traded: the same Cubes, so the vote still stands.
  const traded = fired(input, stagedFlight(edited(proposal, { kind: 'swap-tables', a: 1, b: 2 }, E2.cubes)));
  assert.equal(traded.lineupBy, 'vote');
  assert.deepEqual(traded.pods.map((pod) => pod.cubeId), [cube('A'), cube('B')]);
});

test('fire: a one-table tie settled by avoid marks fires with lineupBy tie (S4)', () => {
  const input = deepFreeze(inputOf(S4));
  const out = fired(input, OPEN);
  assert.equal(out.lineupBy, 'tie');
  assert.deepEqual(out.pods.map((pod) => [pod.table, pod.cubeId, pod.state.players.length]), [[1, cube('B'), 6]]);
  assert.equal(fired(input, stagedFlight(staged(input))).lineupBy, 'tie');
});

test('fire summary: the staged forced-avoid note stays while nothing changed and goes once a ballot change makes its row avoided-after-change', () => {
  const input = deepFreeze(inputOf(E2));
  const proposal = staged(input);
  const forced = proposal.staged.rows.find((row) => row.reason.code === 'forced-avoid');
  assert.ok(forced !== undefined);
  const note = proposal.staged.notes.find((one) => one.code === 'forced-avoid');
  assert.deepEqual(note?.players, [forced.playerId]);

  const same = fired(input, stagedFlight(proposal));
  assert.deepEqual(same.summary.notes, proposal.staged.notes);
  assert.equal(rowFor(same.rows, forced.playerId).reason.code, 'forced-avoid');

  // Another Bramble player drops their mark on Arcana: the claim was made for the old ballots.
  const other = E2.entries.find((entry) => entry.avoid !== null && String(entry.player_id) !== forced.playerId);
  assert.ok(other !== undefined);
  const entries = E2.entries.map((entry) => (entry === other ? entryRow(Number(entry.player_id), 'B') : entry));
  const changed = deepFreeze(stageInput(E2.flight, E2.cubes, entries, E2.players));
  assert.notEqual(inputKey(read(changed)), proposal.staged.inputKey);
  assert.deepEqual(fire(changed, stagedFlight(proposal, 1), false), { error: 'stale-proposal' });
  const forcedOut = fired(changed, stagedFlight(proposal, 1), true);
  assert.equal(rowFor(forcedOut.rows, forced.playerId).reason.code, 'avoided-after-change');
  assert.deepEqual(forcedOut.summary.notes, proposal.staged.notes.filter((one) => one.code !== 'forced-avoid'));
  // A host edit that cleared proposal_stale does not bring the claim back: the key still differs.
  assert.deepEqual(fired(changed, stagedFlight(proposal, 0)).summary.notes, forcedOut.summary.notes);
});

test('fire summary: a hand edit keeps the note only while the same players sit on avoided seats and the claim holds', () => {
  const input = deepFreeze(inputOf(E2));
  const proposal = staged(input);
  const forced = proposal.staged.rows.find((row) => row.reason.code === 'forced-avoid');
  assert.ok(forced !== undefined);
  const hasNote = (out: Fired): boolean => out.summary.notes.some((note) => note.code === 'forced-avoid');

  assert.equal(hasNote(fired(input, stagedFlight(edited(proposal, { kind: 'swap-tables', a: 1, b: 2 }, E2.cubes)))), true, 'tables traded');
  const unseat = edited(proposal, { kind: 'unseat', playerId: forced.playerId }, E2.cubes);
  const back = fired(input, stagedFlight(edited(unseat, { kind: 'seat', playerId: forced.playerId, table: 2 }, E2.cubes)));
  assert.equal(rowFor(back.rows, forced.playerId).reason.code, 'forced-avoid');
  assert.equal(hasNote(back), true, 'unseated and seated again at the same table');

  // Traded with a Bramble player: someone else now sits on a marked Cube, by hand.
  const swapWith = proposal.staged.rows.find((row) => row.table === 1);
  assert.ok(swapWith !== undefined);
  const swapped = fired(input, stagedFlight(edited(proposal, { kind: 'swap', a: forced.playerId, b: swapWith.playerId }, E2.cubes)));
  assert.equal(rowFor(swapped.rows, swapWith.playerId).reason.code, 'host-moved');
  assert.equal(hasNote(swapped), false, 'swapped');
  // Left waiting: no row on a marked Cube is left for the note to describe.
  const waiting = fired(input, stagedFlight(unseat));
  assert.equal(waiting.rows.some((row) => row.playerId === forced.playerId), false);
  assert.equal(hasNote(waiting), false, 'unseated');
});

test('fire: players who left are taken out of the seating, and walk-ups stay unseated', () => {
  const proposal = deepFreeze(staged(inputOf(E2)));
  const leaver = proposal.staged.rows.find((row) => row.table === 2 && row.reason.code === 'first-choice');
  assert.ok(leaver !== undefined);
  const entries = [...E2.entries.filter((entry) => String(entry.player_id) !== leaver.playerId), entryRow(50, 'A')];
  const input = deepFreeze(stageInput(E2.flight, E2.cubes, entries, [...E2.players, playerRow(50, 2)]));
  const out = fired(input, stagedFlight(proposal, 1), true);
  assert.equal(out.rows.length, 15);
  assert.equal(out.rows.some((row) => row.playerId === leaver.playerId || row.playerId === '50'), false);
  // Fire takes leavers out with seatingInFlight, the helper the host's review runs: the tables that fire are that seating's.
  const kept = seatingInFlight(input, proposal.seating);
  assert.deepEqual(
    kept.tables.map((table) => [table.cubeId, [...table.seats].sort()]),
    out.pods.map((pod) => [pod.cubeId, out.rows.filter((row) => row.table === pod.table).map((row) => row.playerId).sort()]),
  );
  const atA = out.pods.find((pod) => pod.cubeId === cube('A'));
  assert.ok(atA !== undefined);
  assert.deepEqual(atA.state.players.map((player) => player.seat), [1, 2, 3, 4, 5]);
  assert.deepEqual([out.votes.players, out.votes.ballots], [16, 16]);
  assert.deepEqual(readProposal(JSON.stringify(proposal)), proposal, 'the stored proposal is not changed');
});

test('fire: refusals in order: fired, restage, stale-proposal, engine codes from stage, blocked', () => {
  const input = deepFreeze(inputOf(E2));
  const proposal = staged(input);
  assert.deepEqual(fire(input, { status: 'running', proposal: null, proposal_stale: 0 }, true), { error: 'fired' });
  assert.deepEqual(fire(input, { status: 'finished' }, true), { error: 'fired' });
  assert.deepEqual(fire(input, stagedFlight({ ...proposal, engine: DRAFTS_ENGINE_VERSION + 1 }), true), { error: 'restage' });
  assert.deepEqual(fire(input, { status: 'staged', proposal: null, proposal_stale: 0 }, true), { error: 'restage' });
  assert.deepEqual(fire(input, stagedFlight({ ...proposal, engine: 0 }, 1), false), { error: 'restage' }, 'restage before stale-proposal');
  assert.deepEqual(fire(input, stagedFlight(proposal, 1), false), { error: 'stale-proposal' });
  const lonely = deepFreeze(stageInput(E2.flight, E2.cubes, E2.entries.slice(0, 1), E2.players));
  assert.deepEqual(fire(lonely, stagedFlight(proposal, 1), false), { error: 'stale-proposal' }, 'stale-proposal before engine codes');
  assert.deepEqual(fire(lonely, stagedFlight(proposal, 1), true), { error: 'too-few-players', from: 'stage' });
  assert.deepEqual(fire(lonely, OPEN, false), { error: 'too-few-players', from: 'stage' });

  const withC = edited(proposal, { kind: 'add-table', cubeId: cube('C') }, E2.cubes);
  const lone = proposal.staged.rows.find((row) => row.table === 2);
  assert.ok(lone !== undefined);
  const blocked = edited(withC, { kind: 'seat', playerId: lone.playerId, table: 3 }, E2.cubes);
  assert.deepEqual(fire(input, stagedFlight(blocked), false), { error: 'blocked', blocks: [{ code: 'table-too-small', players: [], tables: [3] }] });
});

test('votes: from cubeVotes, set-aside marks not counted, one byRank entry per Cube', () => {
  // 71 ranks Bramble then Arcana; 72 marks both Cubes, which sets the marks aside; 73 ranks Bramble and marks Arcana; 74 sends nothing.
  const entries = [entryRow(71, 'B>A'), entryRow(72, '', 'AB'), entryRow(73, 'B', 'A'), entryRow(74, null)];
  const night = read(stageInput(flightRow(8), cubeRows(2), entries, []));
  const votes = votesFrom(night);
  assert.deepEqual(votes, {
    players: 4,
    ballots: 3,
    cubes: [
      { cubeId: '1', byRank: [0, 1], avoids: 1 },
      { cubeId: '2', byRank: [2, 0], avoids: 0 },
    ],
  });
  assert.deepEqual(votes.cubes, cubeVotes(night));
  const wide = votesFrom(read(stageInput(flightRow(8), cubeRows(5), entries, [])));
  assert.deepEqual(wide.cubes.map((one) => one.byRank.length), [5, 5, 5, 5, 5]);
});

test('summaryFrom: the forced-avoid note stays only for exactly its players, none moved, seated by hand or changed', () => {
  const totals: StagingTotals = { players: 3, tables: 1, first: 1, second: 0, third: 0, unranked: 0, noRanking: 0, noBallot: 0, avoided: 2, fewestAvoided: 2 };
  const row = (playerId: string, avoided: boolean, code: ReasonCode): SeatRow => ({
    playerId,
    table: 1,
    seat: Number(playerId),
    cubeId: '1',
    rank: avoided ? 0 : 1,
    avoided,
    carry: avoided ? 1 : 0,
    reason: reason(code, avoided ? 0 : 1, 1, [], code === 'forced-avoid' ? 3 : null),
  });
  const forcedNote: StageNote = { code: 'forced-avoid', hostOnly: true, players: ['5', '7'], cubes: [], counts: [2] };
  const lockNote: StageNote = { code: 'lock-on-avoided', hostOnly: true, players: ['7'], cubes: [], counts: [] };
  const notes = deepFreeze([forcedNote, lockNote]);
  const base = [row('5', true, 'forced-avoid'), row('7', true, 'locked'), row('8', false, 'first-choice')];
  const kept = summaryFrom(totals, notes, base);
  assert.deepEqual(kept, { totals, notes: [forcedNote, lockNote] });
  assert.notEqual(kept.notes[0], forcedNote, 'notes are copied');
  const cases: [string, SeatRow[], boolean][] = [
    ['avoids-all-running', [row('5', true, 'avoids-all-running'), base[1], base[2]], true],
    ['avoided-after-change', [row('5', true, 'avoided-after-change'), base[1], base[2]], false],
    ['host-moved', [row('5', true, 'host-moved'), base[1], base[2]], false],
    ['host-seated', [base[0], row('7', true, 'host-seated'), base[2]], false],
    ['one more avoided seat', [...base, row('9', true, 'avoids-all-running')], false],
    ['one less avoided seat', [base[0], row('7', false, 'locked'), base[2]], false],
  ];
  for (const [label, rows, keeps] of cases) {
    assert.deepEqual(summaryFrom(totals, notes, rows).notes, keeps ? [forcedNote, lockNote] : [lockNote], label);
  }
  const twice: StageNote = { ...forcedNote, players: ['5', '5'] };
  assert.deepEqual(summaryFrom(totals, [twice], base).notes, [], 'a player named twice still counts once');
});

// ---------- seats after fire ----------

test('seats after fire: host-seated and host-moved fields, carry with the Cubes at the flight pods', () => {
  const night = deepFreeze(nightAfterFire(E2.flight, E2.cubes, E2.entries));
  const running = runningCubes([{ id: 101, draft_cube_id: 2 }, { id: 102, draft_cube_id: 1 }]);
  assert.deepEqual(running, ['2', '1']);
  // 31 ranks Cinder then Arcana. Cinder does not run, so Arcana is their best running Cube.
  assert.deepEqual(seatAfterFire(nightPlayer(night, '31'), cube('A'), running, 'host-seated'), {
    rank: 2,
    avoided: false,
    carry: 0,
    reason: reason('host-seated', 2, 2),
  });
  assert.deepEqual(seatAfterFire(nightPlayer(night, '31'), cube('B'), running, 'host-moved'), {
    rank: 0,
    avoided: false,
    carry: 1,
    reason: reason('host-moved', 0, 2),
  });
  // With Cinder at a pod, Arcana is no longer their best running Cube.
  assert.equal(seatAfterFire(nightPlayer(night, '31'), cube('A'), [cube('C'), cube('A')], 'host-moved').carry, 1);
  assert.deepEqual(seatAfterFire(nightPlayer(night, '11'), cube('A'), running, 'host-moved'), {
    rank: 0,
    avoided: true,
    carry: 1,
    reason: reason('host-moved', 0, 1),
  });
  // No entry yet (add-late makes it in the same write): no ballot.
  assert.deepEqual(seatAfterFire(nightPlayer(night, '90'), cube('B'), running, 'host-seated'), {
    rank: 0,
    avoided: false,
    carry: 0,
    reason: reason('host-seated', 0, 0),
  });
  assert.equal(nightPlayer(night, '90').hasBallot, false);
});

test('seats after fire: nightAfterFire reads entries with priority 0 and no overrides, and a refusal throws', () => {
  const change = { pod_count: 9, lineup: '["7"]', locks: '[{"playerId":"11","cubeId":"9"}]', featured: '{"playerId":"12","cubeId":"9"}' };
  const night = nightAfterFire(flightRow(1, change), E2.cubes, E2.entries);
  assert.deepEqual([night.hostLineup, night.featured, night.n], [null, null, 16]);
  assert.ok(night.players.every((player) => player.priority === 0 && player.lock === null && player.name === ''));
  const priorities = stageInput(E2.flight, E2.cubes, E2.entries, E2.entries.map((entry) => playerRow(Number(entry.player_id), 3)));
  assert.ok(read(priorities).players.every((player) => player.priority === 3), 'the staging input carries priorities');
  // Refusals no person can cause still throw.
  assert.throws(() => nightAfterFire(flightRow(-1), E2.cubes, E2.entries), /did not read \(bad-seed\)/);
  assert.throws(() => nightAfterFire(E2.flight, [], E2.entries), /did not read \(no-cubes\)/);
});

test('seats after fire: a flight left with fewer than 2 entries reads, padded with placeholders that change nothing', () => {
  const full = nightAfterFire(E2.flight, E2.cubes, E2.entries);
  const running = runningCubes([{ id: 101, draft_cube_id: 2 }, { id: 102, draft_cube_id: 1 }]);
  const only31 = E2.entries.filter((entry) => entry.player_id === 31);
  const cases: [string, Row[], string[], string[]][] = [
    ['one entry', only31, ['31'], ['0']],
    ['no entry', [], [], ['0', '-1']],
  ];
  for (const [label, entries, kept, pads] of cases) {
    const night = nightAfterFire(E2.flight, E2.cubes, deepFreeze(entries));
    assert.equal(night.n, 2, label);
    assert.deepEqual(night.players.map((player) => player.id).filter((id) => !kept.includes(id)).sort(), [...pads].sort(), label);
    for (const id of pads) {
      assert.doesNotMatch(id, /^[1-9][0-9]{0,14}$/, `${label}: placeholder ${id} is no draft id`);
      assert.equal(nightPlayer(night, id).hasBallot, false, `${label}: placeholder ${id}`);
    }
    // 31 when entered, and 90, a walk-up whose entry add-late makes in the same batch, read as in the full flight.
    for (const id of [...kept, '90']) {
      assert.deepEqual(nightPlayer(night, id), nightPlayer(full, id), `${label}: player ${id}`);
      for (const code of ['host-seated', 'host-moved'] as const) {
        const want = seatAfterFire(nightPlayer(full, id), cube('A'), running, code);
        assert.deepEqual(seatAfterFire(nightPlayer(night, id), cube('A'), running, code), want, `${label}: player ${id}, ${code}`);
      }
    }
  }
  // set-pod-cube on a one-pod flight left with only 31: Bramble turns out to be Cinder, 31's first choice.
  const night = nightAfterFire(E2.flight, E2.cubes, only31);
  const pods = [{ id: 101, draft_cube_id: 2 }];
  const seats = [{ pod_id: 101, player_id: 31, rank: 0, avoided: 0, reason: JSON.stringify(reason('unranked', 0, 2)) }];
  assert.deepEqual(updatesOf(seatsAfterCubeChange(night, pods, seats, '101', cube('C')), 'one entry').get('31'), {
    playerId: '31',
    rank: 1,
    avoided: false,
    carry: 0,
    reason: reason('host-moved', 1, 2),
  });
});

test('refitReason: the rules of section 6 for a seat whose Cube stayed', () => {
  // The pod at Bramble (2) moves to Drift (4); Arcana (1) and Cinder (3) stay.
  const running = ['4', '1', '3'];
  const fit = (before: SeatReason, player: NightPlayer): SeatReason => refitReason(deepFreeze(before), player, '2', '4', running);
  const ranker = person('5', ['3', '1']);
  const kept = reason('later-choice', 2, 2, [full('3', 1)]);
  assert.deepEqual(fit(kept, ranker), kept);
  assert.notEqual(fit(kept, ranker).misses, kept.misses, 'a copy');
  assert.deepEqual(fit(reason('later-choice', 2, 3, [notRunning('4', 1)]), person('5', ['4', '1', '3'])), reason('later-choice', 2, 3));
  assert.deepEqual(fit(reason('unranked', 0, 1, [full('2', 1)]), person('5', ['2'])), reason('unranked', 0, 1));
  const marksOne = person('5', ['3'], ['1']);
  assert.deepEqual(fit(reason('forced-avoid', 0, 1, [full('3', 1)], 9), marksOne), reason('avoided-after-change', 0, 1));
  const marksAll = person('5', [], ['1', '3', '4']);
  assert.deepEqual(fit(reason('forced-avoid', 0, 0, [], 9), marksAll), reason('avoids-all-running', 0, 0));
  assert.deepEqual(fit(reason('avoids-all-running', 0, 0), marksAll), reason('avoids-all-running', 0, 0));
  const missesKept = reason('avoids-all-running', 0, 1, [notRunning('6', 1)]);
  assert.deepEqual(fit(missesKept, person('5', ['6'], ['1', '3', '4'])), missesKept);
  assert.deepEqual(fit(reason('avoids-all-running', 0, 0), person('5', [], ['1', '3'])), reason('avoided-after-change', 0, 0));
  assert.deepEqual(fit(reason('avoided-after-change', 0, 0), marksOne), reason('avoided-after-change', 0, 0));
  assert.deepEqual(fit(reason('avoided-after-change', 0, 0), marksAll), reason('avoids-all-running', 0, 0));
  for (const code of ['featured', 'locked', 'first-choice', 'no-ballot', 'no-ranking', 'host-moved', 'host-seated'] as const) {
    assert.deepEqual(fit(reason(code, 1, 1), marksAll), reason(code, 1, 1), code);
  }
});

test('set-pod-cube: the pod seats become host-moved, every other seat gets carry again and a refit reason (E2)', () => {
  const input = deepFreeze(inputOf(E2));
  const out = fired(input, OPEN);
  const forced = out.rows.find((row) => row.reason.code === 'forced-avoid');
  assert.ok(forced !== undefined);
  const night = nightAfterFire(E2.flight, E2.cubes, E2.entries);
  // Pod 101 holds Bramble; it turns out to have drafted Cinder.
  const updates = updatesOf(seatsAfterCubeChange(night, deepFreeze(podRowsOf(out)), deepFreeze(seatRowsOf(out)), '101', cube('C')), 'E2');
  assert.equal(updates.size, 16);
  for (const row of out.rows.filter((one) => one.table === 1)) {
    assert.deepEqual(updates.get(row.playerId), { playerId: row.playerId, rank: 0, avoided: false, carry: 0, reason: reason('host-moved', 0, 1) }, row.playerId);
  }
  // 31 ranked Cinder first: the miss saying it did not run goes, and Cinder now runs, so their carry rises.
  assert.deepEqual(updates.get('31'), { playerId: '31', rank: 2, avoided: false, carry: 1, reason: reason('later-choice', 2, 2) });
  assert.deepEqual(updates.get(forced.playerId), { playerId: forced.playerId, rank: 0, avoided: true, carry: 1, reason: reason('avoided-after-change', 0, 1) });
  for (const id of ['41', '42', '43', '44']) {
    assert.deepEqual(updates.get(id), { playerId: id, rank: 1, avoided: false, carry: 0, reason: reason('first-choice', 1, 2) }, id);
  }
  // The same seats as checkStaging gives for that edit before fire.
  const before = stagedFresh(input);
  const toC = editSeating(before.seating, { kind: 'set-cube', table: 1, cubeId: cube('C') }, cubes('ABC'));
  assert.ok(!('error' in toC));
  const check = checkStaging(input, toC, before);
  assert.ok(!('error' in check));
  for (const row of check.rows) {
    assert.deepEqual(updates.get(row.playerId), { playerId: row.playerId, rank: row.rank, avoided: row.avoided, carry: row.carry, reason: row.reason }, row.playerId);
  }
});

test('set-pod-cube: a seat at a Cube its player marked becomes avoids-all-running when every running Cube is marked', () => {
  const out = fired(inputOf(E2_MARKS_AC), OPEN);
  const forced = out.rows.find((row) => row.reason.code === 'forced-avoid');
  assert.ok(forced !== undefined);
  const night = nightAfterFire(E2_MARKS_AC.flight, E2_MARKS_AC.cubes, E2_MARKS_AC.entries);
  const updates = updatesOf(seatsAfterCubeChange(night, podRowsOf(out), seatRowsOf(out), '101', cube('C')), 'marks on A and C');
  assert.deepEqual(updates.get(forced.playerId)?.reason, reason('avoids-all-running', 0, 1));
  const moved = out.rows.find((row) => row.table === 1);
  assert.ok(moved !== undefined);
  assert.deepEqual(updates.get(moved.playerId), { playerId: moved.playerId, rank: 0, avoided: true, carry: 1, reason: reason('host-moved', 0, 1) });
});

test('set-pod-cube with swapWith: both pods become host-moved at their new Cube, and every other seat keeps its rank, mark and reason', () => {
  const input = deepFreeze(inputOf(E2));
  const out = fired(input, OPEN);
  const forced = out.rows.find((row) => row.reason.code === 'forced-avoid');
  assert.ok(forced !== undefined);
  assert.equal(forced.table, 2, 'the forced seat is at Arcana, the pod the swap leaves alone');
  const night = nightAfterFire(E2.flight, E2.cubes, E2.entries);
  // A third pod, 103, runs Cinder with one walk-up (90, no entry). Pods 101 (Bramble) and 103 trade Cubes.
  const pods = deepFreeze([...podRowsOf(out), { id: 103, flight_id: 1, table_number: 3, draft_cube_id: Number(cube('C')), state: '{}' }]);
  const seats = deepFreeze([...seatRowsOf(out), { flight_id: 1, pod_id: 103, player_id: 90, rank: 0, avoided: 0, carry: 0, reason: JSON.stringify(reason('host-seated', 0, 0)) }]);
  const updates = updatesOf(seatsAfterCubeSwap(night, pods, seats, '101', '103'), 'swap');
  assert.equal(updates.size, 17, 'every seat of the flight');
  // Pod 101 drafts Cinder now: its players ranked only Bramble, which still runs, so each carry rises.
  for (const row of out.rows.filter((one) => one.table === 1)) {
    assert.deepEqual(updates.get(row.playerId), { playerId: row.playerId, rank: 0, avoided: false, carry: 1, reason: reason('host-moved', 0, 1) }, row.playerId);
  }
  // Pod 103 drafts Bramble now.
  assert.deepEqual(updates.get('90'), { playerId: '90', rank: 0, avoided: false, carry: 0, reason: reason('host-moved', 0, 0) });
  // Pod 102 kept Arcana: rank, mark and reason are the stored ones, misses and the place in line included.
  for (const row of out.rows.filter((one) => one.table === 2)) {
    const update = updates.get(row.playerId);
    assert.ok(update !== undefined, row.playerId);
    assert.deepEqual([update.rank, update.avoided, update.reason], [row.rank, row.avoided, row.reason], row.playerId);
    assert.equal(update.carry, carryFor(nightPlayer(night, row.playerId), cube('A'), cubes('CAB')), `${row.playerId}: the carry is worked out again from the Cubes that run`);
  }
  assert.equal(updates.get(forced.playerId)?.reason.code, 'forced-avoid', 'a swap changes no Cube that runs, so the claim stands');
  // Named from the other pod, the swap is the same swap.
  assert.deepEqual(updatesOf(seatsAfterCubeSwap(night, pods, seats, '103', '101'), 'the other way'), updates);
});

test('set-pod-cube with swapWith: a real swap leaves every carry of the other pods as it was', () => {
  // Three pods before and after: the Cubes that run are the same set, so no seat outside the two pods changes at all.
  const out = fired(inputOf(E2), OPEN);
  const night = nightAfterFire(E2.flight, E2.cubes, E2.entries);
  const pods = podRowsOf(out);
  const seats = seatRowsOf(out);
  const updates = updatesOf(seatsAfterCubeSwap(night, pods, seats, '101', '102'), 'E2');
  assert.equal(updates.size, 16);
  for (const row of out.rows) {
    const update = updates.get(row.playerId);
    assert.ok(update !== undefined);
    const at = row.table === 1 ? cube('A') : cube('B');
    const player = nightPlayer(night, row.playerId);
    assert.deepEqual(
      update,
      { playerId: row.playerId, rank: player.ranking.indexOf(at) + 1, avoided: player.avoid.includes(at), carry: carryFor(player, at, cubes('AB')), reason: update.reason },
      row.playerId,
    );
    assert.deepEqual(update.reason, reason('host-moved', update.rank, player.ranking.length), row.playerId);
  }
  // The eleven who marked Arcana: ten now sit at it, and the forced one is off it.
  assert.equal([...updates.values()].filter((update) => update.avoided).length, 10);
});

test('set-pod-cube with swapWith: a pod not among the pods, or the pod itself, is gone; a kept seat that does not read throws; swapped seats need not read', () => {
  const out = fired(inputOf(E2), OPEN);
  const night = nightAfterFire(E2.flight, E2.cubes, E2.entries);
  const pods = [...podRowsOf(out), { id: 103, flight_id: 1, table_number: 3, draft_cube_id: Number(cube('C')), state: '{}' }];
  const seats = seatRowsOf(out);
  assert.deepEqual(seatsAfterCubeSwap(night, pods, seats, '101', '999'), { error: 'gone' });
  assert.deepEqual(seatsAfterCubeSwap(night, pods, seats, '999', '101'), { error: 'gone' });
  assert.deepEqual(seatsAfterCubeSwap(night, pods, seats, '101', '101'), { error: 'gone' });
  const stray = [...seats, { pod_id: 555, player_id: 90, rank: 0, avoided: 0, reason: null }];
  assert.equal(updatesOf(seatsAfterCubeSwap(night, pods, stray, '101', '103'), 'stray').has('90'), false, 'a seat at no pod of the flight is skipped');
  const atA = seats.find((seat) => seat.pod_id === 102);
  assert.ok(atA !== undefined);
  for (const broken of [{ reason: null }, { reason: '{' }, { rank: null }]) {
    const rows: Row[] = seats.map((seat): Row => (seat === atA ? { ...seat, ...broken } : seat));
    assert.throws(() => seatsAfterCubeSwap(night, pods, rows, '101', '103'), /does not read/, JSON.stringify(broken));
    // The same seat at a swapped pod is made fresh, so it need not read.
    assert.equal(updatesOf(seatsAfterCubeSwap(night, pods, rows, '101', '102'), 'fresh').size, 16);
  }
});

test('set-pod-cube: the same Cube changes nothing, an unknown pod is gone, and a stored seat that does not read throws', () => {
  const out = fired(inputOf(E2), OPEN);
  const night = nightAfterFire(E2.flight, E2.cubes, E2.entries);
  const pods = podRowsOf(out);
  const seats = seatRowsOf(out);
  assert.deepEqual(seatsAfterCubeChange(night, pods, seats, '101', cube('B')), []);
  assert.deepEqual(seatsAfterCubeChange(night, pods, seats, '999', cube('C')), { error: 'gone' });
  const stray = [...seats, { pod_id: 555, player_id: 90, rank: 0, avoided: 0, reason: null }];
  assert.equal(updatesOf(seatsAfterCubeChange(night, pods, stray, '101', cube('C')), 'stray').has('90'), false, 'a seat at no pod of the flight is skipped');
  const atA = seats.find((seat) => seat.pod_id === 102);
  assert.ok(atA !== undefined);
  for (const broken of [{ reason: null }, { reason: '{' }, { rank: null }]) {
    const rows = seats.map((seat) => (seat === atA ? { ...seat, ...broken } : seat));
    assert.throws(() => seatsAfterCubeChange(night, pods, rows, '101', cube('C')), /does not read/, JSON.stringify(broken));
  }
  // The pod's own seats are made fresh, so theirs need not read.
  const atB = seats.map((seat) => (seat.pod_id === 101 ? { ...seat, reason: null, rank: null } : seat));
  assert.equal(updatesOf(seatsAfterCubeChange(night, pods, atB, '101', cube('C')), 'fresh').size, 16);
});

// ---------- refitReason against checkStaging on random nights ----------

/** A random night as rows, after .notes/scratch/fix-amend/refit-check.ts: 2 to 6 Cubes, 4 to 40 players, some locks and a featured seat. */
function randomNight(rnd: SeededRandom): NightRows {
  const cubeList = cubeRows(rnd.int(2, 6));
  const ids = cubeList.map((row) => String(row.id));
  const n = rnd.int(4, 40);
  const entries: Row[] = [];
  const players: Row[] = [];
  for (let k = 0; k < n; k += 1) {
    const playerId = 100 + k;
    if (rnd.next() < 0.08) entries.push({ player_id: playerId, ranking: null, avoid: null });
    else {
      const ranking = shuffled(rnd, ids).slice(0, rnd.int(0, ids.length));
      const rest = ids.filter((id) => !ranking.includes(id));
      const avoid = shuffled(rnd, rest).slice(0, rnd.int(0, Math.min(2, rest.length)));
      entries.push({ player_id: playerId, ranking: JSON.stringify(ranking), avoid: avoid.length > 0 ? JSON.stringify(avoid) : null });
    }
    players.push(playerRow(playerId, rnd.next() < 0.2 ? rnd.int(1, 3) : 0));
  }
  const change: Row = {};
  if (rnd.next() < 0.2) change.locks = JSON.stringify([{ playerId: String(100 + rnd.int(0, n - 1)), cubeId: rnd.pick(ids) }]);
  if (rnd.next() < 0.1) change.featured = JSON.stringify({ playerId: String(100 + rnd.int(0, n - 1)), cubeId: rnd.pick(ids) });
  return { flight: flightRow(rnd.int(0, 0xffffffff), change), cubes: cubeList, entries, players };
}

/**
 * One seeded night both ways: (a) the host sets another Cube on a table of the staging and checkStaging gives the
 * rows that would fire; (b) the unedited staging fires and set-pod-cube moves the same pod to the same Cube. Each
 * seat must come out the same. Carry is compared where the input priority was 0, as the night after fire reads
 * every priority as 0. Null when the night refuses or every Cube already runs.
 */
function refitBothWays(seed: number): { seats: number; refit: number } | null {
  const rnd = seeded(seed);
  const rows = randomNight(rnd);
  const input = inputOf(rows);
  const proposal = stageProposal(input);
  if ('error' in proposal) return null;
  const tables = proposal.staged.seating.tables;
  const free = rows.cubes.map((row) => String(row.id)).filter((id) => !tables.some((table) => table.cubeId === id));
  if (free.length === 0) return null;
  const table = rnd.int(1, tables.length);
  const newCube = rnd.pick(free);
  const toNew = editProposal(proposal, { kind: 'set-cube', table, cubeId: newCube }, rows.cubes);
  if ('error' in toNew) assert.fail(`seed ${seed}: set-cube refused ${toNew.error}`);
  const check = checkStaging(input, toNew.seating, proposal.staged);
  if ('error' in check) assert.fail(`seed ${seed}: check refused ${check.error}`);

  const out = fire(input, stagedFlight(proposal), false);
  if ('error' in out) assert.fail(`seed ${seed}: fire refused ${JSON.stringify(out)}`);
  assert.deepEqual(out.rows, proposal.staged.rows, `seed ${seed}: an unedited staging fires its own rows`);
  const night = nightAfterFire(rows.flight, rows.cubes, rows.entries);
  const updates = updatesOf(seatsAfterCubeChange(night, podRowsOf(out), seatRowsOf(out), String(100 + table), newCube), `seed ${seed}`);
  assert.equal(updates.size, check.rows.length, `seed ${seed}: one update per seat`);
  const priority = new Map(input.players.map((player): [string, number] => [player.id, player.priority]));
  let refit = 0;
  for (const row of check.rows) {
    const got = updates.get(row.playerId);
    if (got === undefined) assert.fail(`seed ${seed}: no update for ${row.playerId}`);
    const carry = priority.get(row.playerId) === 0 ? row.carry : got.carry;
    const label = `seed ${seed}: player ${row.playerId} at table ${row.table}, Cube ${row.cubeId}`;
    assert.deepEqual(got, { playerId: row.playerId, rank: row.rank, avoided: row.avoided, carry, reason: row.reason }, label);
    const stagedRow = rowFor(proposal.staged.rows, row.playerId, `seed ${seed}`);
    if (row.table !== table && JSON.stringify(stagedRow.reason) !== JSON.stringify(row.reason)) refit += 1;
  }
  return { seats: check.rows.length, refit };
}

test('refitReason gives what checkStaging gives after set-cube, on seeded random nights', (t: TestContext) => {
  let nights = 0;
  let seats = 0;
  let refit = 0;
  for (let seed = 1; seed <= 500; seed += 1) {
    const result = refitBothWays(seed);
    if (result === null) continue;
    nights += 1;
    seats += result.seats;
    refit += result.refit;
  }
  t.diagnostic(`${nights} of 500 nights edited; ${seats} seats compared, ${refit} reasons refit at unchanged tables`);
  assert.ok(nights > 200 && refit > 0, `${nights} nights, ${refit} refit`);
});

// ---------- pods ----------

test('pod status: seated, then playing once a round exists, then finished', () => {
  const pod = createPod({ seed: 5, players: ['1', '2', '3', '4'].map((id, i) => ({ id, seat: i + 1 })) });
  assert.ok(!('error' in pod));
  assert.equal(podStatus(pod), 'seated');
  assert.equal(podStatus(applied(pod, { type: 'finish', actor: HOST }, 'finish')), 'finished');
  const playing = applied(pod, { type: 'start-round', actor: HOST, round: 1 }, 'start');
  assert.equal(podStatus(playing), 'playing');
  const undone = applied(playing, { type: 'undo-round', actor: HOST, round: 1 }, 'undo');
  assert.equal(podStatus(undone), 'seated');
  assert.equal(podStatus({ ...playing, finished: true }), 'finished');
});

test('pod actions: player and host bodies become engine actions with the right actor and player', () => {
  const report: PlayerAction = { actionId: ACTION_ID, action: 'report', podId: '7', round: 2, result: { kind: 'games', won: 2, lost: 1 } };
  assert.deepEqual(playerPodAction(report, '12'), {
    type: 'report',
    actor: { role: 'player', id: '12' },
    round: 2,
    player: '12',
    result: { kind: 'games', won: 2, lost: 1 },
  });
  assert.deepEqual(playerPodAction({ actionId: ACTION_ID, action: 'drop', podId: '7' }, '12'), { type: 'drop', actor: { role: 'player', id: '12' }, player: '12' });
  assert.deepEqual(playerPodAction({ actionId: ACTION_ID, action: 'drop', podId: '7', won: 1 }, '12'), {
    type: 'drop',
    actor: { role: 'player', id: '12' },
    player: '12',
    won: 1,
  });
  assert.equal(playerPodAction({ actionId: ACTION_ID, action: 'ballot', flightId: '1', ranking: null }, '12'), null);

  const host = (body: Record<string, unknown>): HostAction => ({ actionId: ACTION_ID, seen: 4, podId: '7', ...body }) as HostAction;
  const cases: [HostAction, PodAction | null][] = [
    [host({ action: 'start-round', round: 1, startTimer: true }), { type: 'start-round', actor: HOST, round: 1 }],
    [host({ action: 'set-result', round: 2, playerId: '12', result: null }), { type: 'set-result', actor: HOST, round: 2, player: '12', result: null }],
    [host({ action: 'set-result', round: 2, playerId: '12', result: { kind: 'win' } }), { type: 'set-result', actor: HOST, round: 2, player: '12', result: { kind: 'win' } }],
    [host({ action: 'drop', playerId: '12' }), { type: 'drop', actor: HOST, player: '12' }],
    [host({ action: 'drop', playerId: '12', won: 0 }), { type: 'drop', actor: HOST, player: '12', won: 0 }],
    [host({ action: 'reinstate', playerId: '12' }), { type: 'reinstate', actor: HOST, player: '12' }],
    [host({ action: 'add-late', playerId: '12' }), { type: 'add-late', actor: HOST, player: '12' }],
    [host({ action: 'add-late', playerId: '12', seat: 9 }), { type: 'add-late', actor: HOST, player: '12', seat: 9 }],
    [host({ action: 'remove-from-pod', playerId: '12' }), { type: 'remove', actor: HOST, player: '12' }],
    [host({ action: 'undo-round', round: 3 }), { type: 'undo-round', actor: HOST, round: 3 }],
    [host({ action: 'repair', round: 3 }), { type: 'repair', actor: HOST, round: 3 }],
    [
      host({ action: 'repair', round: 3, reopen: ['12'], pullIn: ['15'], pairs: [['12', '15'], ['13', null]] }),
      { type: 'repair', actor: HOST, round: 3, reopen: ['12'], pullIn: ['15'], pairs: [['12', '15'], ['13', null]] },
    ],
    [host({ action: 'set-rounds', rounds: 4 }), { type: 'set-rounds', actor: HOST, rounds: 4 }],
    [host({ action: 'finish-pod' }), { type: 'finish', actor: HOST }],
    [host({ action: 'reopen-pod' }), { type: 'reopen', actor: HOST }],
    [host({ action: 'timer', round: 1, op: 'pause' }), null],
    [host({ action: 'set-pod-cube', cubeId: '3' }), null],
    [host({ action: 'reseat', order: ['12', '13'] }), null],
    [host({ action: 'move-to-pod', toPodId: '8', playerId: '12' }), null],
    [host({ action: 'close' }), null],
  ];
  for (const [body, action] of cases) assert.deepEqual(hostPodAction(deepFreeze(body)), action, JSON.stringify(body));
  assert.deepEqual(moveActions('12'), {
    from: { type: 'remove', actor: HOST, player: '12' },
    to: { type: 'add-late', actor: HOST, player: '12' },
  });
});

test('pod actions: applyPod gives status and whether the state changed, and engine refusals come from pod', () => {
  const pod = deepFreeze(podWithRound(4));
  const match = pod.rounds[0].matches[0];
  assert.ok(match.b !== null);
  const action: PodAction = { type: 'report', actor: { role: 'player', id: match.a }, round: 1, player: match.a, result: { kind: 'win' } };
  const first = applyPod(pod, action);
  assert.ok(!('error' in first));
  assert.deepEqual([first.status, first.changed, first.notices], ['playing', true, []]);
  const again = applyPod(deepFreeze(first.state), action);
  assert.ok(!('error' in again));
  assert.deepEqual([again.changed, again.notices], [false, [{ kind: 'same-report' }]]);
  assert.deepEqual(applyPod(pod, { ...action, actor: { role: 'player', id: match.b } }), { error: 'not-your-match', from: 'pod' });
  assert.deepEqual(applyPod(pod, { type: 'start-round', actor: HOST, round: 2 }), { error: 'round-open', from: 'pod' });
  // move-to-pod's two halves, on two pods.
  const moved = moveActions('1');
  const fresh = createPod({ seed: 3, players: ['1', '2', '3'].map((id, i) => ({ id, seat: i + 1 })) });
  const other = createPod({ seed: 4, players: ['7', '8'].map((id, i) => ({ id, seat: i + 1 })) });
  assert.ok(!('error' in fresh) && !('error' in other));
  const left = applyPod(fresh, moved.from);
  const joined = applyPod(other, moved.to);
  assert.ok(!('error' in left) && !('error' in joined));
  assert.deepEqual(left.state.players.map((player) => player.id), ['2', '3']);
  assert.deepEqual(joined.state.players.map((player) => [player.id, player.seat]), [['7', 1], ['8', 2], ['1', 3]]);
});

test('pod actions: reseat keeps seed and rounds, and refuses started pods and orders that do not list everyone once', () => {
  const pod = createPod({ seed: 21, plannedRounds: 2, players: ['1', '2', '3', '4'].map((id, i) => ({ id, seat: i + 1 })) });
  assert.ok(!('error' in pod));
  deepFreeze(pod);
  const want = createPod({ seed: 21, plannedRounds: 2, players: ['3', '1', '4', '2'].map((id, i) => ({ id, seat: i + 1 })) });
  assert.deepEqual(reseatPod(pod, ['3', '1', '4', '2']), want);
  for (const order of [['1', '2', '3'], ['1', '2', '3', '3'], ['1', '2', '3', '9'], ['1', '2', '3', '4', '5'], []]) {
    assert.deepEqual(reseatPod(pod, order), { error: 'order' }, order.join(','));
  }
  assert.deepEqual(reseatPod(podWithRound(4), ['4', '3', '2', '1']), { error: 'started' });
  const dropped = applied(pod, { type: 'drop', actor: HOST, player: '2' }, 'drop');
  assert.deepEqual(reseatPod(dropped, ['4', '3', '2', '1']), { error: 'started' });
});

test('pod actions: readPodState reads stored text, and a state that does not read throws', () => {
  const pod = podWithRound(3);
  assert.deepEqual(readPodState(JSON.stringify(pod)), pod);
  assert.equal(readPodState(pod), pod);
  for (const bad of [null, '', '{', '[]', '{"seed":1}', JSON.stringify({ ...pod, rounds: null }), JSON.stringify({ ...pod, finished: 0 })]) {
    assert.throws(() => readPodState(bad), /does not read/, String(bad));
  }
});

// ---------- report flags ----------

test('report flags: contested first, then same-browser, then unheld; none without an opponent', () => {
  const state = deepFreeze(podWithRound(3));
  const match = state.rounds[0].matches.find((m) => m.b !== null);
  const bye = state.rounds[0].matches.find((m) => m.b === null);
  assert.ok(match !== undefined && match.b !== null && bye !== undefined);
  const me = match.a;
  const them = match.b;
  assert.deepEqual([opponentIn(state, 1, me), opponentIn(state, 1, them), opponentIn(state, 1, bye.a), opponentIn(state, 2, me)], [them, me, null, null]);
  const hold = (playerId: string, deviceHash: string, contested = 0, releasedAt: string | null = null): Row => ({
    id: 40,
    draft_id: 3,
    player_id: Number(playerId),
    device_hash: deviceHash,
    how: 'join',
    contested,
    platform: 'iPhone',
    created_at: '2026-12-10T18:00:00.000Z',
    released_at: releasedAt,
    released_by: releasedAt === null ? null : 'self',
  });
  const clean = { contested: false, deviceHash: 'hash-mine' };
  const theirs = hold(them, 'hash-theirs');
  const cases: [string, { contested: boolean; deviceHash: string }, string, Row[], string | null][] = [
    ['a clean report, opponent held elsewhere', clean, me, [theirs], null],
    ['through a contested hold', { contested: true, deviceHash: 'hash-mine' }, me, [theirs], 'contested'],
    ['contested beats same-browser', { contested: true, deviceHash: 'hash-mine' }, me, [hold(them, 'hash-mine')], 'contested'],
    ['this browser holds the opponent', clean, me, [theirs, hold(them, 'hash-mine')], 'same-browser'],
    ['this browser once held the opponent', clean, me, [theirs, hold(them, 'hash-mine', 0, '2026-12-10T18:30:00.000Z')], 'same-browser'],
    ['same-browser beats unheld', clean, me, [hold(them, 'hash-mine', 1, '2026-12-10T18:30:00.000Z')], 'same-browser'],
    ['the opponent has no hold', clean, me, [], 'unheld'],
    ['only a contested hold', clean, me, [hold(them, 'hash-theirs', 1)], 'unheld'],
    ['only a released hold', clean, me, [hold(them, 'hash-theirs', 0, '2026-12-10T18:30:00.000Z')], 'unheld'],
    ['another player held by this browser does not count', clean, me, [theirs, hold(bye.a, 'hash-mine')], null],
    ['holds of others do not hold the opponent', clean, me, [hold(bye.a, 'hash-theirs')], 'unheld'],
    ['the bye has no opponent', clean, bye.a, [], null],
    ['the bye, through a contested hold', { contested: true, deviceHash: 'hash-mine' }, bye.a, [], 'contested'],
  ];
  for (const [label, acting, playerId, holds, flag] of cases) {
    assert.equal(reportFlag(state, 1, playerId, acting, deepFreeze(holds)), flag, label);
  }
  assert.equal(reportFlag(state, 2, me, clean, []), null, 'a round that does not exist');
});

// ---------- standings ----------

test("standings: engine-io gives view.ts the engine's podStandings and eventStandings by the names it expects", () => {
  assert.equal(podStandings, engineStandings.podStandings);
  assert.equal(eventStandings, engineStandings.eventStandings);
  const engineIo = { podStandings, eventStandings, stageInput };
  const seam: StandingsSource = engineIo;
  assert.equal(seam.podStandings, engineStandings.podStandings);

  // Round 1 played in full, then player 1 drops during round 2: with upto 1 the dropped mark follows droppedAfter as it is now.
  let state = podWithRound(4, 12);
  for (const match of state.rounds[0].matches) {
    state = applied(state, { type: 'set-result', actor: HOST, round: 1, player: match.a, result: { kind: 'win' } }, 'round 1');
  }
  state = applied(state, { type: 'start-round', actor: HOST, round: 2 }, 'start 2');
  state = applied(state, { type: 'drop', actor: HOST, player: '1' }, 'drop');
  deepFreeze(state);
  const early = podStandings(state, 1);
  assert.equal(early.rows.length, 4);
  assert.equal(early.rows.find((row) => row.player === '1')?.dropped, true);
  assert.deepEqual(early.didNotPlay, []);
  const other = podWithRound(4, 13);
  assert.deepEqual(eventStandings([state, other], 1), engineStandings.eventStandings([state, other], 1));
});
