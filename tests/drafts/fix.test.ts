// Tests for the check and fix tools of the Cube drafts engine (src/lib/drafts/fix.ts): blocks and
// warnings in their order, the rows rule of ENGINE.md section 11 with the input key of section 10,
// lineupBy, moves, swaps, adds, every host edit and its refusals, seating diffs, and the messages.
// Most stagings here are built by hand from the section 22 fixtures. The last section stages the
// section 22.4 fixtures with stageFlight, checks that they are the stagings built by hand, and runs
// every section 22.4 check on them, with the section 22.3 sentences those checks lead to.
// Random cases are seeded and name their seed. The fix tool properties of section 23 (18 to 21) are
// in tests/drafts/properties-fix.test.ts.
// Spec: docs/drafts/ENGINE.md sections 10, 11 and 22.
// Run: node --test tests/drafts/fix.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fixModule from '../../src/lib/drafts/fix.ts';
import {
  CHECK_MESSAGES,
  checkMove,
  checkStaging,
  diffSeatings,
  EDIT_MESSAGES,
  editSeating,
  moveOptions,
  potentialAdds,
  potentialSwaps,
  seatingInFlight,
} from '../../src/lib/drafts/fix.ts';
import { carryFor, readNight, stagingTotals } from '../../src/lib/drafts/night.ts';
import { drawNumber, hash32, seeded } from '../../src/lib/drafts/random.ts';
import { stageFlight } from '../../src/lib/drafts/stage.ts';
import type {
  AddOption,
  CheckCode,
  CheckMoveFn,
  CheckStagingFn,
  CubeId,
  CubeOffer,
  DiffSeatingsFn,
  EditError,
  EditErrorCode,
  EditSeatingFn,
  FlightPlayer,
  LineupBy,
  Lock,
  Miss,
  MoveCheck,
  MoveOption,
  MoveOptionsFn,
  Names,
  Night,
  NightPlayer,
  PotentialAddsFn,
  PotentialSwapsFn,
  ReasonCode,
  ReasonText,
  Seating,
  SeatingEdit,
  SeatingInFlightFn,
  SeatReason,
  SeatRow,
  StageInput,
  StageResult,
  StagingCheck,
  StagingTotals,
  SwapOption,
} from '../../src/lib/drafts/types.ts';
import { reasonText, summaryText } from '../../src/lib/drafts/words.ts';

// ---------- helpers ----------

const MAX_SEED = 4_294_967_295;
/** En and em dashes, built from their code points so this file holds neither. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const NAMES: Record<string, string> = { A: 'Arcana', B: 'Bramble', C: 'Cinder', D: 'Drift', E: 'Ember', F: 'Fable', L: 'Lantern', T: 'Thicket' };

/** Cubes on offer from letters: 'AB' is Arcana and Bramble. */
const offer = (ids: string): CubeOffer[] => ids.split('').map((id) => ({ id, name: NAMES[id] ?? id }));

/** One player. ranking 'A>B' ranks A then B, '' ranks nothing, null sends no ballot; avoid 'BC' marks B and C. */
function player(id: string, ranking: string | null, avoid = '', priority = 0): FlightPlayer {
  const ballot = ranking === null ? null : { ranking: ranking === '' ? [] : ranking.split('>'), avoid: avoid === '' ? [] : avoid.split('') };
  return { id, name: id, ballot, priority };
}

/** count players named prefix1, prefix2 and on, with the same ballot. */
const many = (prefix: string, count: number, ranking: string | null, avoid = '', priority = 0): FlightPlayer[] =>
  Array.from({ length: count }, (_, i) => player(`${prefix}${i + 1}`, ranking, avoid, priority));

const lock = (playerId: string, cubeId: CubeId): Lock => ({ playerId, cubeId });

/** The input with one player's entry replaced (or removed when next is null). */
function withPlayer(input: StageInput, id: string, next: FlightPlayer | null): StageInput {
  const players = input.players.flatMap((p) => (p.id !== id ? [p] : next === null ? [] : [next]));
  return { ...input, players };
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Freezes an object and everything inside it, so a tool that changed its input would throw. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** A seating from one 'Cube: id id id' entry per table, numbered from 1, and the unseated ids. */
function seats(tables: string[], unseated: string[] = []): Seating {
  return {
    tables: tables.map((text, i) => {
      const [cubeId, list] = text.split(':');
      const ids = list.trim();
      return { table: i + 1, cubeId, seats: ids === '' ? [] : ids.split(' ') };
    }),
    unseated: [...unseated],
  };
}

const full = (cubeId: CubeId, rank: number, lostTo: Miss['lostTo'], wanted: number, open: number): Miss => ({
  cubeId,
  rank,
  why: 'full',
  by: null,
  lostTo,
  wanted,
  open,
});
const notRunning = (cubeId: CubeId, rank: number, by: Miss['by']): Miss => ({ cubeId, rank, why: 'not-running', by, lostTo: null, wanted: null, open: null });
const heldMiss = (cubeId: CubeId, rank: number): Miss => ({ cubeId, rank, why: 'held', by: null, lostTo: null, wanted: null, open: null });

const why = (code: ReasonCode, rank: number, ranked: number, misses: Miss[] = [], line: number | null = null): SeatReason => ({
  code,
  rank,
  ranked,
  misses,
  line,
});

const seatRow = (
  playerId: string,
  table: number,
  seat: number,
  cubeId: CubeId,
  rank: number,
  avoided: boolean,
  carry: number,
  reason: SeatReason,
): SeatRow => ({ playerId, table, seat, cubeId, rank, avoided, carry, reason });

/** Totals with every count not named at 0, and fewestAvoided null unless named. */
function totals(counts: Partial<StagingTotals>): StagingTotals {
  return { players: 0, tables: 0, first: 0, second: 0, third: 0, unranked: 0, noRanking: 0, noBallot: 0, avoided: 0, fewestAvoided: null, ...counts };
}

/** readNight on an input it must accept; label names the case or seed. */
function read(input: StageInput, label = 'fixture'): Night {
  const night = readNight(input);
  assert.ok(!('error' in night), `${label}: refused with ${JSON.stringify(night)}`);
  return night;
}

/** readNight, with null for a refusal (random inputs may be refused). */
function nightOrNull(input: StageInput): Night | null {
  const night = readNight(input);
  return 'error' in night ? null : night;
}

function someone(night: Night, id: string): NightPlayer {
  const found = night.players.find((p) => p.id === id);
  assert.ok(found, `no player ${id}`);
  return found;
}

/** The input key text of ENGINE.md section 10, written out again here from the spec. */
function keyText(night: Night): string {
  return JSON.stringify([
    night.cubes,
    night.players.map((p) => [p.id, p.hasBallot, p.ranking, p.avoid, p.setAside, p.priority]),
    night.players.filter((p) => p.lock !== null).map((p) => [p.id, p.lock]),
    night.featured === null ? null : [night.featured.playerId, night.featured.cubeId],
    night.hostLineup,
    night.k,
    night.rule,
    night.seed,
  ]);
}

const keyOf = (input: StageInput, label = 'fixture'): number => hash32(keyText(read(input, label)));

/**
 * A staged result built by hand for a seating, as stageFlight would give it: rows in table then seat
 * order with rank, avoided and carry read from the night, first-choice where the rank is 1, and the
 * given reasons for everyone else. inputKey is the section 10 key of the input.
 */
function staged(input: StageInput, seating: Seating, reasons: Record<string, SeatReason>, lineupBy: LineupBy = 'vote'): StageResult {
  const night = read(input, 'staged');
  const running = seating.tables.map((table) => table.cubeId);
  const rows: SeatRow[] = [];
  for (const table of seating.tables) {
    table.seats.forEach((id, i) => {
      const p = someone(night, id);
      const rank = p.ranking.indexOf(table.cubeId) + 1;
      const reason = reasons[id] ?? (rank === 1 ? why('first-choice', 1, p.ranking.length) : null);
      assert.ok(reason !== null, `${id} needs a reason`);
      const avoided = p.avoid.includes(table.cubeId);
      rows.push(seatRow(id, table.table, i + 1, table.cubeId, rank, avoided, carryFor(p, table.cubeId, running), reason));
    });
  }
  const sizes = seating.tables.map((table) => table.seats.length);
  const counted = stagingTotals(night, rows, sizes.length);
  return {
    seating: { tables: seating.tables.map((table) => ({ ...table, seats: [...table.seats] })), unseated: [...seating.unseated] },
    plan: { tables: sizes.length, rule: night.rule, planned: [...sizes], sizes, lo: night.lo, hi: night.hi },
    count: null,
    lineupBy,
    inputKey: hash32(keyText(night)),
    rows,
    totals: { ...counted, fewestAvoided: counted.avoided },
    alternatives: [],
    tallies: [],
    notes: [],
  };
}

/** The staged result with one row's reason replaced, or with another input key. */
function restaged(result: StageResult, change: { reasons?: Record<string, SeatReason>; inputKey?: number }): StageResult {
  const reasons = change.reasons ?? {};
  const rows = result.rows.map((row) => (reasons[row.playerId] === undefined ? row : { ...row, reason: reasons[row.playerId] }));
  return { ...result, rows, inputKey: change.inputKey ?? result.inputKey };
}

function check(input: StageInput, seating: Seating, stagedResult: StageResult | null, label = 'check'): StagingCheck {
  const result = checkStaging(input, seating, stagedResult);
  assert.ok(!('error' in result), `${label}: refused with ${JSON.stringify(result)}`);
  return result;
}

function move(input: StageInput, seating: Seating, playerId: string, toTable: number, label = 'move'): MoveCheck {
  const result = checkMove(input, seating, playerId, toTable);
  assert.ok(!('error' in result), `${label}: refused with ${JSON.stringify(result)}`);
  return result;
}

function options(input: StageInput, seating: Seating, playerId: string): MoveOption[] {
  const result = moveOptions(input, seating, playerId);
  assert.ok(Array.isArray(result), `moveOptions refused with ${JSON.stringify(result)}`);
  return result;
}

function swaps(input: StageInput, seating: Seating, playerId: string): SwapOption[] {
  const result = potentialSwaps(input, seating, playerId);
  assert.ok(Array.isArray(result), `potentialSwaps refused with ${JSON.stringify(result)}`);
  return result;
}

function adds(input: StageInput, seating: Seating, table: number): AddOption[] {
  const result = potentialAdds(input, seating, table);
  assert.ok(Array.isArray(result), `potentialAdds refused with ${JSON.stringify(result)}`);
  return result;
}

/** editSeating on an edit it must accept. */
function edited(seating: Seating, change: SeatingEdit, cubes = 'ABC'): Seating {
  const out = editSeating(seating, change, cubes.split(''));
  assert.ok(!('error' in out), `${JSON.stringify(change)}: refused with ${JSON.stringify(out)}`);
  return out;
}

/** The table numbers of an edit's result, or its refusal code. */
function outcome(out: Seating | EditError): number[] | EditErrorCode {
  return 'error' in out ? out.error : out.tables.map((table) => table.table);
}

function rowOf(result: { rows: SeatRow[] }, id: string): SeatRow {
  const row = result.rows.find((r) => r.playerId === id);
  assert.ok(row, `no row for ${id}`);
  return row;
}

const sizesOf = (seating: Seating): number[] => seating.tables.map((table) => table.seats.length);

// ---------- fixtures from ENGINE.md section 22 ----------

/** S6: seed 6. Offer A, B. Pia: A > B, priority 1. a1 to a10: A > B. b1 to b5: B > A. */
const S6 = deepFreeze<StageInput>({ seed: 6, cubes: offer('AB'), players: [player('Pia', 'A>B', '', 1), ...many('a', 10, 'A>B'), ...many('b', 5, 'B>A')] });
const S6_SEATS = deepFreeze(seats(['A: a2 Pia a3 a1 a9 a5 a4 a10', 'B: a6 b1 b3 a7 a8 b4 b5 b2']));
const S6_LATE = why('later-choice', 2, 2, [full('A', 1, 'draw', 11, 8)]);
const S6_STAGED = deepFreeze(staged(S6, S6_SEATS, { a6: S6_LATE, a7: S6_LATE, a8: S6_LATE }));
/** S6b: S6 after two ballots change. b1: A, avoid B. a6: B > A. */
const S6B = deepFreeze(withPlayer(withPlayer(S6, 'b1', player('b1', 'A', 'B')), 'a6', player('a6', 'B>A')));
/** S6 with a walk-up who sent no ranking. */
const S6W = deepFreeze<StageInput>({ ...S6, players: [...S6.players, player('w1', null)] });

/** S7: seed 8. Fay featured at C, Gus locked to B. */
const S7 = deepFreeze<StageInput>({
  seed: 8,
  cubes: offer('ABC'),
  players: [player('Fay', 'A>B'), player('Gus', 'A', 'B'), ...many('p', 6, 'A>B>C'), ...many('q', 6, 'B>A')],
  featured: lock('Fay', 'C'),
  locks: [lock('Gus', 'B')],
});
const S7_SEATS = deepFreeze(seats(['C: Fay p2 p4 p1 p3 p6', 'B: p5 q6 q1 q5 q4 Gus q2 q3']));
const S7_AT_C = why('later-choice', 3, 3, [notRunning('A', 1, 'host'), full('B', 2, 'draw', 6, 1)]);
const S7_STAGED = deepFreeze(
  staged(
    S7,
    S7_SEATS,
    {
      Fay: why('featured', 0, 2),
      Gus: why('locked', 0, 1),
      p1: S7_AT_C,
      p2: S7_AT_C,
      p3: S7_AT_C,
      p4: S7_AT_C,
      p6: S7_AT_C,
      p5: why('later-choice', 2, 3, [notRunning('A', 1, 'host')]),
    },
    'host',
  ),
);

/** S8: seed 9. Ada: B > A. Bo: A. Cy: B. One table. */
const S8 = deepFreeze<StageInput>({ seed: 9, cubes: offer('AB'), players: [player('Ada', 'B>A'), player('Bo', 'A'), player('Cy', 'B')] });
const S8_SEATS = deepFreeze(seats(['B: Bo Ada Cy']));
const S8_STAGED = deepFreeze(staged(S8, S8_SEATS, { Bo: why('unranked', 0, 1, [notRunning('A', 1, 'votes')]) }));

/** S9: seed 20. a1 to a10: A, avoid B and C. b1 to b10: B > C. */
const S9 = deepFreeze<StageInput>({ seed: 20, cubes: offer('ABC'), players: [...many('a', 10, 'A', 'BC'), ...many('b', 10, 'B>C')] });
const S9_SEATS = deepFreeze(seats(['A: a10 a9 a2 a7 a3 a5 a8 a6', 'B: b1 b9 b4 b7 b2 b5', 'C: a1 b6 b8 b3 a4 b10']));
const S9_LATE = why('later-choice', 2, 2, [full('B', 1, 'draw', 10, 6)]);
const S9_STAGED = deepFreeze(
  staged(S9, S9_SEATS, {
    a1: why('forced-avoid', 0, 1, [full('A', 1, 'draw', 10, 8)], 19),
    a4: why('forced-avoid', 0, 1, [full('A', 1, 'draw', 10, 8)], 20),
    b6: S9_LATE,
    b8: S9_LATE,
    b3: S9_LATE,
    b10: S9_LATE,
  }),
);

/** E1: seed 6. Offer A, B, C. a1 to a8: A > B. b1 to b6: B > A. */
const E1 = deepFreeze<StageInput>({ seed: 6, cubes: offer('ABC'), players: [...many('a', 8, 'A>B'), ...many('b', 6, 'B>A')] });
const E1_SEATS = deepFreeze(seats(['A: a6 a2 a7 a3 a8 a1 a5 a4', 'B: b1 b3 b4 b5 b6 b2']));
const E1_STAGED = deepFreeze(staged(E1, E1_SEATS, {}));

/** E2: seed 1. Offer A, B, C. b1 to b11: B, avoid A. p1: C > A. a1 to a4: A > B. */
const E2 = deepFreeze<StageInput>({ seed: 1, cubes: offer('ABC'), players: [...many('b', 11, 'B', 'A'), player('p1', 'C>A'), ...many('a', 4, 'A>B')] });
const E2_SEATS = deepFreeze(seats(['B: b4 b8 b11 b7 b9 b2 b10 b3 b1 b6', 'A: p1 a4 a2 a1 a3 b5']));
const E2_P1 = why('later-choice', 2, 2, [notRunning('C', 1, 'votes')]);
const E2_B5 = why('forced-avoid', 0, 1, [full('B', 1, 'draw', 11, 10)], 16);
const E2_STAGED = deepFreeze(staged(E2, E2_SEATS, { p1: E2_P1, b5: E2_B5 }));
/** E2 after b1 drops their mark: B with no marks. */
const E2_CHANGED = deepFreeze(withPlayer(E2, 'b1', player('b1', 'B')));

/** Inputs used only for their keys. */
const S2 = deepFreeze<StageInput>({ seed: 11, cubes: offer('ABC'), players: [...many('a', 11, 'A>C', 'B'), ...many('b', 5, 'B>A>C')] });
const S2B = deepFreeze<StageInput>({ ...S2, lineup: ['A', 'C'] });
const S3 = deepFreeze<StageInput>({ seed: 3, cubes: offer('ABC'), players: [...many('a', 12, 'A', 'B'), player('Xan', 'B', 'AC'), ...many('n', 3, null)] });
const S12B = deepFreeze<StageInput>({
  seed: 12,
  cubes: offer('LT'),
  players: [
    ...['Ana', 'Ben', 'Dov', 'Fox', 'Gil'].map((id) => player(id, 'L>T')),
    player('Cal', 'L'),
    player('Eve', 'L'),
    player('Hal', 'T', 'L'),
  ],
  lineup: ['L'],
});

/**
 * K, a night for the input key: seed 5, offer A, B, C, D. f1: B, featured at B. k1: A, locked to A.
 * x1: C > A, avoid B, seated at Bramble because Arcana is full of players who also mark Bramble.
 * a1 to a5: A, avoid B. b1 to b5: B > A. b6 ranks nothing.
 */
const K = deepFreeze<StageInput>({
  seed: 5,
  cubes: offer('ABCD'),
  players: [player('f1', 'B'), player('k1', 'A'), player('x1', 'C>A', 'B'), ...many('a', 5, 'A', 'B'), ...many('b', 5, 'B>A'), player('b6', '')],
  featured: lock('f1', 'B'),
  locks: [lock('k1', 'A')],
});
const K_SEATS = deepFreeze(seats(['B: f1 b1 b2 b3 b4 b5 b6 x1', 'A: k1 a1 a2 a3 a4 a5']));
const K_X1 = why('forced-avoid', 0, 2, [notRunning('C', 1, 'votes'), full('A', 2, 'draw', 7, 6)], 14);
const K_REASONS: Record<string, SeatReason> = { f1: why('featured', 1, 1), k1: why('locked', 1, 1), x1: K_X1, b6: why('no-ranking', 0, 0) };
const K_STAGED = deepFreeze(staged(K, K_SEATS, K_REASONS));

const EDIT_CODES: EditErrorCode[] = ['unknown-player', 'already-in', 'unknown-table', 'same-table', 'same-player', 'unknown-cube', 'cube-in-use'];
const CHECK_CODES: CheckCode[] = [
  'bad-table',
  'unknown-cube',
  'cube-twice',
  'table-too-small',
  'unknown-player',
  'seated-twice',
  'unseated',
  'table-small',
  'table-large',
  'lock-broken',
  'featured-moved',
  'more-avoided',
  'unknown-table',
  'same-table',
  'avoided',
  'locked',
  'featured',
];

// ---------- exports and messages ----------

test('fix: exports exactly the names of ENGINE.md section 3, with their signatures', () => {
  assert.deepEqual(Object.keys(fixModule).sort(), [
    'CHECK_MESSAGES',
    'EDIT_MESSAGES',
    'checkMove',
    'checkStaging',
    'diffSeatings',
    'editSeating',
    'moveOptions',
    'potentialAdds',
    'potentialSwaps',
    'seatingInFlight',
  ]);
  const typed: {
    checkStaging: CheckStagingFn;
    checkMove: CheckMoveFn;
    moveOptions: MoveOptionsFn;
    potentialSwaps: PotentialSwapsFn;
    potentialAdds: PotentialAddsFn;
    diffSeatings: DiffSeatingsFn;
    editSeating: EditSeatingFn;
    seatingInFlight: SeatingInFlightFn;
  } = fixModule;
  const fns = [typed.checkStaging, typed.checkMove, typed.moveOptions, typed.potentialSwaps, typed.potentialAdds, typed.diffSeatings, typed.editSeating, typed.seatingInFlight];
  for (const fn of fns) assert.equal(typeof fn, 'function');
});

test('EDIT_MESSAGES and CHECK_MESSAGES: the section 3 sentences, one for every code, in the order of the unions', () => {
  assert.deepEqual(Object.keys(EDIT_MESSAGES), EDIT_CODES);
  assert.deepEqual(EDIT_MESSAGES, {
    'unknown-player': 'That player is not in this seat plan.',
    'already-in': 'That player is already in this seat plan.',
    'unknown-table': 'There is no pod with that number.',
    'same-table': 'Pick a different pod.',
    'same-player': 'Pick two different players.',
    'unknown-cube': 'That Cube is not on offer.',
    'cube-in-use': 'Another pod already has that Cube.',
  });
  assert.deepEqual(Object.keys(CHECK_MESSAGES), CHECK_CODES);
  assert.deepEqual(CHECK_MESSAGES, {
    'bad-table': 'Pods must be numbered 1, 2, 3 and on, in order.',
    'unknown-cube': 'A pod has a Cube that is not on offer.',
    'cube-twice': 'Two pods have the same Cube.',
    'table-too-small': 'A pod has fewer than 2 players.',
    'unknown-player': 'A player named here is not in this draft.',
    'seated-twice': 'A player appears more than once.',
    unseated: 'Some players have no seat.',
    'table-small': 'A pod has fewer than 6 players.',
    'table-large': 'A pod has more than 10 players.',
    'lock-broken': 'A placed player is not at their Cube.',
    'featured-moved': 'The featured player is not at pod 1, seat 1.',
    'more-avoided': 'More players sit at Cubes they avoid than these pods need.',
    'unknown-table': 'There is no pod with that number.',
    'same-table': 'The player is already at that pod.',
    avoided: 'The player marked that Cube to avoid.',
    locked: 'The player is placed at another Cube.',
    featured: 'The player has the featured seat.',
  });
  // The dash check itself works.
  assert.match(`a${String.fromCharCode(0x2013)}b`, DASHES);
  assert.match(`a${String.fromCharCode(0x2014)}b`, DASHES);
  for (const [code, message] of [...Object.entries(EDIT_MESSAGES), ...Object.entries(CHECK_MESSAGES)]) {
    assert.doesNotMatch(message, DASHES, code);
    assert.doesNotMatch(message, /\bcubes?\b/, code);
    assert.match(message, /^[A-Z][^]*\.$/, code);
  }
});

// ---------- the input key ----------

test('input key: the section 10 text written out here gives the S8 and S7 texts and every key the spec prints', () => {
  const s8Text = '[["A","B"],[["Ada",true,["B","A"],[],false,0],["Bo",true,["A"],[],false,0],["Cy",true,["B"],[],false,0]],[],null,null,1,"one-table",9]';
  const s7Text = [
    '[["A","B","C"],[["Fay",true,["A","B"],[],false,0],["Gus",true,["A"],["B"],false,0],',
    '["p1",true,["A","B","C"],[],false,0],["p2",true,["A","B","C"],[],false,0],["p3",true,["A","B","C"],[],false,0],',
    '["p4",true,["A","B","C"],[],false,0],["p5",true,["A","B","C"],[],false,0],["p6",true,["A","B","C"],[],false,0],',
    '["q1",true,["B","A"],[],false,0],["q2",true,["B","A"],[],false,0],["q3",true,["B","A"],[],false,0],',
    '["q4",true,["B","A"],[],false,0],["q5",true,["B","A"],[],false,0],["q6",true,["B","A"],[],false,0]],',
    '[["Fay","C"],["Gus","B"]],["Fay","C"],null,2,"aim-eight",8]',
  ].join('');
  assert.equal(keyText(read(S8)), s8Text);
  assert.equal(hash32(s8Text), 1837561672);
  assert.equal(keyText(read(S7)), s7Text);
  assert.equal(hash32(s7Text), 2751887689);
  const keys: [string, StageInput, number][] = [
    ['S2', S2, 557112575],
    ['S2b', S2B, 409120872],
    ['S3', S3, 2245465395],
    ['S12b', S12B, 4119215277],
    ['S6', S6, 448504993],
    ['S6b', S6B, 2481382253],
    ['E2', E2, 3860172084],
    ['E2 with b1 changed', E2_CHANGED, 1752311106],
  ];
  for (const [label, input, key] of keys) assert.equal(keyOf(input, label), key, label);
  // The stagings built here carry those keys.
  assert.equal(S6_STAGED.inputKey, 448504993);
  assert.equal(S7_STAGED.inputKey, 2751887689);
  assert.equal(E2_STAGED.inputKey, 3860172084);
});

test('input key: a staged forced-avoid comes back only while the key of the input matches staged.inputKey (E2)', () => {
  const same = check(E2, E2_SEATS, E2_STAGED);
  assert.deepEqual(same.rows, E2_STAGED.rows);
  assert.deepEqual(rowOf(same, 'b5').reason, E2_B5);
  const other = check(E2, E2_SEATS, restaged(E2_STAGED, { inputKey: E2_STAGED.inputKey + 1 }));
  assert.deepEqual(rowOf(other, 'b5'), seatRow('b5', 2, 6, 'A', 0, true, 1, why('avoided-after-change', 0, 1)));
  // Only the forced-avoid row depends on the key.
  const rest = (rows: SeatRow[]): SeatRow[] => rows.filter((row) => row.playerId !== 'b5');
  assert.deepEqual(rest(other.rows), rest(E2_STAGED.rows));
  assert.deepEqual(other.totals, same.totals);
  assert.deepEqual(other.warnings, []);
});

test('input key: inputs that clean to the same night keep a staged forced-avoid; every single change that survives cleaning drops it (K)', () => {
  const keyK = keyOf(K, 'K');
  assert.deepEqual([read(K).k, read(K).rule], [2, 'aim-eight']);
  assert.deepEqual(check(K, K_SEATS, K_STAGED).rows, K_STAGED.rows);
  const keeps: [string, StageInput][] = [
    ['players in reverse order', { ...K, players: [...K.players].reverse() }],
    ['other names', { ...K, players: K.players.map((p) => ({ ...p, name: `${p.id} Quill` })) }],
    [
      'ballot noise',
      withPlayer(withPlayer(K, 'x1', { ...player('x1', null), ballot: { ranking: ['C', 'Zed', 'A', 'C'], avoid: ['B', 'B', 'Zed'] } }), 'b1', {
        ...player('b1', null),
        ballot: { ranking: ['B', 'A', 'B'], avoid: [] },
      }),
    ],
    [
      'priorities that clean to 0',
      { ...K, players: K.players.map((p) => (p.id === 'b1' ? { ...p, priority: 0.5 } : p.id === 'a1' ? { ...p, priority: -2 } : p)) },
    ],
    ['a lock listed twice', { ...K, locks: [lock('k1', 'A'), lock('k1', 'A')] }],
    ['the featured seat also given as a lock', { ...K, locks: [lock('k1', 'A'), lock('f1', 'B')] }],
  ];
  for (const [label, input] of keeps) {
    assert.equal(keyOf(input, label), keyK, label);
    assert.deepEqual(check(input, K_SEATS, K_STAGED, label).rows, K_STAGED.rows, label);
  }
  // With a host lineup, a table count equal to its length changes nothing either.
  const lineup = deepFreeze<StageInput>({ ...K, lineup: ['B', 'A'] });
  const lineupStaged = staged(lineup, K_SEATS, K_REASONS, 'host');
  const counted: StageInput = { ...lineup, podCount: 2 };
  assert.equal(keyOf(counted), keyOf(lineup));
  assert.deepEqual(rowOf(check(counted, K_SEATS, lineupStaged), 'x1').reason, K_X1);

  const drops: [string, StageInput][] = [
    ['a Cube ranked', withPlayer(K, 'b3', player('b3', 'B>A>D'))],
    ['a Cube dropped from a ranking', withPlayer(K, 'b4', player('b4', 'B'))],
    ['a Cube moved in a ranking', withPlayer(K, 'b2', player('b2', 'A>B'))],
    ['a mark added', withPlayer(K, 'b1', player('b1', 'B>A', 'C'))],
    ['a mark dropped', withPlayer(K, 'a5', player('a5', 'A'))],
    ['no ballot for an empty one', withPlayer(K, 'b6', player('b6', null))],
    ['a priority', withPlayer(K, 'b5', player('b5', 'B>A', '', 2))],
    ['a player added', { ...K, players: [...K.players, player('w1', null)] }],
    ['a player removed', withPlayer(K, 'b5', null)],
    ['a player given another id', withPlayer(K, 'b5', player('b5x', 'B>A'))],
    ['a Cube added to the offer', { ...K, cubes: offer('ABCDL') }],
    ['a Cube taken off the offer', { ...K, cubes: offer('ABC') }],
    ['the offer order', { ...K, cubes: offer('BACD') }],
    ['a table count set to the count the plan chose', { ...K, podCount: 2 }],
    ['a host lineup set', lineup],
    ['a lock added', { ...K, locks: [lock('k1', 'A'), lock('a1', 'A')] }],
    ['a lock removed', { ...K, locks: [] }],
    ['the featured seat moved', { ...K, featured: lock('b1', 'B') }],
    ['the featured seat removed', { ...K, featured: null }],
    ['the seed', { ...K, seed: 6 }],
  ];
  for (const [label, input] of drops) {
    assert.notEqual(keyOf(input, label), keyK, label);
    const row = rowOf(check(input, K_SEATS, K_STAGED, label), 'x1');
    assert.deepEqual(row, seatRow('x1', 1, 8, 'B', 0, true, 1, why('avoided-after-change', 0, 2)), label);
  }
});

/**
 * A random input: 2 to 6 Cubes, 6 to 30 players, marks on Cubes the player did not rank, and now and
 * then a lock, a featured seat, a table count or a lineup.
 */
function randomInput(seed: number): StageInput {
  const rnd = seeded(seed);
  const ids = 'ABCDEF'.slice(0, rnd.int(2, 6)).split('');
  const shuffle = (list: readonly string[]): string[] => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = rnd.int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const players: FlightPlayer[] = [];
  const count = rnd.int(6, 30);
  for (let i = 1; i <= count; i += 1) {
    if (rnd.next() < 0.08) {
      players.push(player(`p${i}`, null));
      continue;
    }
    const ranking = shuffle(ids).slice(0, rnd.int(0, ids.length));
    const rest = ids.filter((id) => !ranking.includes(id));
    const avoid = shuffle(rest).slice(0, rnd.int(0, Math.min(2, rest.length)));
    players.push({ id: `p${i}`, name: `P${i}`, ballot: { ranking, avoid }, priority: rnd.next() < 0.2 ? rnd.int(1, 3) : 0 });
  }
  const input: StageInput = { seed: rnd.int(0, MAX_SEED), cubes: offer(ids.join('')), players };
  if (rnd.next() < 0.2) input.locks = [lock(rnd.pick(players).id, rnd.pick(ids))];
  if (rnd.next() < 0.1) input.featured = lock(rnd.pick(players).id, rnd.pick(ids));
  const roll = rnd.next();
  if (roll < 0.1) input.podCount = rnd.int(1, 3);
  else if (roll < 0.2) input.lineup = shuffle(ids).slice(0, rnd.int(1, 3));
  return input;
}

/**
 * A seating of up to three tables with the first Cubes on offer, players dealt in turn, and one
 * unlocked player who marked a Cube at a table (but not every one) seated there, with the
 * forced-avoid row a staging would give them. null when the night has no such player.
 */
function forcedAvoidSetup(night: Night): { seating: Seating; row: SeatRow } | null {
  const count = Math.min(night.cubes.length, 3);
  const running = night.cubes.slice(0, count);
  const who = night.players.find((p) => p.lock === null && p.avoid.some((id) => running.includes(id)) && running.some((id) => !p.avoid.includes(id)));
  if (who === undefined) return null;
  const at = running.findIndex((id) => who.avoid.includes(id));
  const dealt: string[][] = running.map(() => []);
  night.players.filter((p) => p.id !== who.id).forEach((p, i) => dealt[i % count].push(p.id));
  dealt[at].push(who.id);
  const seating: Seating = { tables: running.map((cubeId, i) => ({ table: i + 1, cubeId, seats: dealt[i] })), unseated: [] };
  const misses = who.ranking.map((cubeId, i) => (running.includes(cubeId) ? full(cubeId, i + 1, 'draw', 9, 8) : notRunning(cubeId, i + 1, 'votes')));
  const reason = why('forced-avoid', 0, who.ranking.length, misses, night.players.length);
  const row = seatRow(who.id, at + 1, dealt[at].length, running[at], 0, true, carryFor(who, running[at], running), reason);
  return { seating, row };
}

/** A hand-built staging that holds one row. */
function stagingOf(seating: Seating, row: SeatRow, inputKey: number): StageResult {
  const sizes = sizesOf(seating);
  return {
    seating,
    plan: { tables: sizes.length, rule: 'aim-eight', planned: sizes, sizes, lo: 2, hi: 40 },
    count: null,
    lineupBy: 'vote',
    inputKey,
    rows: [row],
    totals: totals({ players: 1, tables: sizes.length, unranked: 1, avoided: 1, fewestAvoided: 1 }),
    alternatives: [],
    tallies: [],
    notes: [],
  };
}

/** The same night written another way: players reversed, other names, repeated and unknown ids, priorities with fractions. */
function sameNight(input: StageInput): StageInput {
  const players = [...input.players].reverse().map((p) => ({
    ...p,
    name: `${p.name} Quill`,
    priority: p.priority + 0.5,
    ballot: p.ballot === null ? null : { ranking: [...p.ballot.ranking, 'Zed', ...p.ballot.ranking], avoid: [...p.ballot.avoid, ...p.ballot.avoid] },
  }));
  return { ...input, players, ...(input.locks ? { locks: [...input.locks, ...input.locks] } : {}) };
}

test('input key: on seeded random nights the check keeps a forced-avoid with the section 10 key and drops it with any other', () => {
  let checked = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const input = randomInput(seed);
    const night = nightOrNull(input);
    const setup = night === null ? null : forcedAvoidSetup(night);
    if (night === null || setup === null) continue;
    checked += 1;
    const { seating, row } = setup;
    const key = hash32(keyText(night));
    const kept = rowOf(check(input, seating, stagingOf(seating, row, key), `seed ${seed}`), row.playerId);
    assert.deepEqual(kept, row, `seed ${seed}: kept`);
    const dropped = rowOf(check(input, seating, stagingOf(seating, row, (key + 1) % (MAX_SEED + 1)), `seed ${seed}`), row.playerId);
    assert.deepEqual(dropped.reason, why('avoided-after-change', 0, row.reason.ranked), `seed ${seed}: dropped`);
    // The same night written another way has the same key and keeps the row.
    const again = sameNight(input);
    assert.equal(hash32(keyText(read(again, `seed ${seed}`))), key, `seed ${seed}: same key`);
    assert.deepEqual(rowOf(check(again, seating, stagingOf(seating, row, key), `seed ${seed}`), row.playerId), row, `seed ${seed}: same night`);
    // Another player's priority changes the key and drops the row.
    const other = night.players.find((p) => p.id !== row.playerId);
    assert.ok(other, `seed ${seed}`);
    const changed = { ...input, players: input.players.map((p) => (p.id === other.id ? { ...p, priority: other.priority === 0 ? 1 : 0 } : p)) };
    assert.notEqual(hash32(keyText(read(changed, `seed ${seed}`))), key, `seed ${seed}: changed key`);
    const after = rowOf(check(changed, seating, stagingOf(seating, row, key), `seed ${seed}`), row.playerId);
    assert.equal(after.reason.code, 'avoided-after-change', `seed ${seed}: changed`);
  }
  assert.ok(checked >= 150, `only ${checked} of 300 nights had a player to seat on a marked Cube`);
});

// ---------- checkStaging: blocks and warnings ----------

test('checkStaging: on a staging there is no block and no warning, and the rows and totals come back (S6, S7, S8, S9, E1, E2)', () => {
  const cases: [string, StageInput, Seating, StageResult, StagingTotals][] = [
    ['S6', S6, S6_SEATS, S6_STAGED, totals({ players: 16, tables: 2, first: 13, second: 3, fewestAvoided: 0 })],
    ['S7', S7, S7_SEATS, S7_STAGED, totals({ players: 14, tables: 2, first: 6, second: 1, third: 5, unranked: 2, avoided: 1, fewestAvoided: 1 })],
    ['S8', S8, S8_SEATS, S8_STAGED, totals({ players: 3, tables: 1, first: 2, unranked: 1, fewestAvoided: 0 })],
    ['S9', S9, S9_SEATS, S9_STAGED, totals({ players: 20, tables: 3, first: 14, second: 4, unranked: 2, avoided: 2, fewestAvoided: 2 })],
    ['E1', E1, E1_SEATS, E1_STAGED, totals({ players: 14, tables: 2, first: 14, fewestAvoided: 0 })],
    ['E2', E2, E2_SEATS, E2_STAGED, totals({ players: 16, tables: 2, first: 14, second: 1, unranked: 1, avoided: 1, fewestAvoided: 1 })],
  ];
  for (const [label, input, seating, stagedResult, expected] of cases) {
    const result = check(input, seating, stagedResult, label);
    assert.deepEqual(result.blocks, [], label);
    assert.deepEqual(result.warnings, [], label);
    assert.deepEqual(result.rows, stagedResult.rows, label);
    assert.deepEqual(result.totals, expected, label);
    assert.deepEqual(result.totals, stagedResult.totals, label);
    assert.equal(result.lineupBy, stagedResult.lineupBy, label);
  }
});

test('checkStaging: blocks come in their order: bad-table, then per table a Cube problem and its size, then unknown and repeated players, sorted', () => {
  const messy: Seating = {
    tables: [
      { table: 1, cubeId: 'A', seats: ['a1', 'a2', 'a3', 'zz', 'a1'] },
      { table: 3, cubeId: 'Q', seats: ['a4'] },
      { table: 2, cubeId: 'A', seats: [] },
      { table: 4, cubeId: 'B', seats: ['yy', 'b1', 'b2'] },
    ],
    unseated: ['b2', 'xx'],
  };
  const result = check(S6, messy, null);
  assert.deepEqual(result.blocks, [
    { code: 'bad-table', players: [], tables: [1, 3, 2, 4] },
    { code: 'unknown-cube', players: [], tables: [3] },
    { code: 'table-too-small', players: [], tables: [3] },
    { code: 'cube-twice', players: [], tables: [2] },
    { code: 'table-too-small', players: [], tables: [2] },
    { code: 'unknown-player', players: ['xx', 'yy', 'zz'], tables: [] },
    { code: 'seated-twice', players: ['a1', 'b2'], tables: [] },
  ]);
  // Rows: input players only, the first seat of a player seated twice, seat numbers by position.
  assert.deepEqual(
    result.rows.map((row) => [row.playerId, row.table, row.seat, row.cubeId]),
    [
      ['a1', 1, 1, 'A'],
      ['a2', 1, 2, 'A'],
      ['a3', 1, 3, 'A'],
      ['a4', 3, 1, 'Q'],
      ['b1', 4, 2, 'B'],
      ['b2', 4, 3, 'B'],
    ],
  );
  assert.deepEqual(rowOf(result, 'a4'), seatRow('a4', 3, 1, 'Q', 0, false, 1, why('host-seated', 0, 2)));
  assert.deepEqual(result.warnings, [
    { code: 'unseated', players: ['Pia', 'a10', 'a5', 'a6', 'a7', 'a8', 'a9', 'b3', 'b4', 'b5'], tables: [] },
    { code: 'table-small', players: [], tables: [1, 4] },
  ]);
  assert.equal(result.totals.fewestAvoided, null);
});

test('checkStaging: each block alone, and none for an empty seating', () => {
  const swapped: Seating = { tables: S6_SEATS.tables.map((table, i) => ({ ...table, table: 2 - i })), unseated: [] };
  assert.deepEqual(check(S6, swapped, null).blocks, [{ code: 'bad-table', players: [], tables: [2, 1] }]);
  const gap: Seating = { tables: S9_SEATS.tables.map((table, i) => ({ ...table, table: i === 2 ? 4 : i + 1 })), unseated: [] };
  assert.deepEqual(check(S9, gap, null).blocks, [{ code: 'bad-table', players: [], tables: [1, 2, 4] }]);
  // A Cube not on offer is unknown at every table, never repeated.
  const twiceUnknown = seats(['Q: a1 a2 a3 a4 a5 a6 a7 a8', 'Q: a9 a10 Pia b1 b2 b3 b4 b5']);
  assert.deepEqual(check(S6, twiceUnknown, null).blocks, [
    { code: 'unknown-cube', players: [], tables: [1] },
    { code: 'unknown-cube', players: [], tables: [2] },
  ]);
  const twice = seats(['A: a1 a2 a3 a4 a5 a6 a7 a8', 'A: a9 a10 Pia b1 b2 b3 b4 b5']);
  assert.deepEqual(check(S6, twice, null).blocks, [{ code: 'cube-twice', players: [], tables: [2] }]);
  const lonely = seats(['A: a1 a2 a3 a4 a5 a6 a7 a8 a9 a10 Pia b1 b2 b3 b4', 'B: b5']);
  assert.deepEqual(check(S6, lonely, null).blocks, [{ code: 'table-too-small', players: [], tables: [2] }]);
  const strangers = seats(['A: a2 Pia a3 a1 a9 a5 a4 a10 Zed', 'B: a6 b1 b3 a7 a8 b4 b5 b2'], ['Abe']);
  assert.deepEqual(check(S6, strangers, null).blocks, [{ code: 'unknown-player', players: ['Abe', 'Zed'], tables: [] }]);
  const repeated = seats(['A: a2 Pia a3 a1 a9 a5 a4 a10 a2', 'B: a6 b1 b3 a7 a8 b4 b5 b2 Pia'], ['b2']);
  assert.deepEqual(check(S6, repeated, null).blocks, [{ code: 'seated-twice', players: ['Pia', 'a2', 'b2'], tables: [] }]);
  // No tables at all: nothing blocks, everyone is unseated.
  const empty = check(S6, { tables: [], unseated: [] }, null);
  assert.deepEqual(empty.blocks, []);
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.warnings, [{ code: 'unseated', players: read(S6).players.map((p) => p.id), tables: [] }]);
  assert.deepEqual(empty.totals, totals({}));
});

/**
 * W, a night for warnings: seed 4, offer A, B, C. f1: A, featured at A. k1: B, locked to B.
 * m1: A > B, avoid C. a1 to a5: A > B. b1 to b5: B > A. c1, c2: C.
 */
const W = deepFreeze<StageInput>({
  seed: 4,
  cubes: offer('ABC'),
  players: [
    player('f1', 'A'),
    player('k1', 'B'),
    player('m1', 'A>B', 'C'),
    ...many('a', 5, 'A>B'),
    ...many('b', 5, 'B>A'),
    player('c1', 'C'),
    player('c2', 'C'),
  ],
  featured: lock('f1', 'A'),
  locks: [lock('k1', 'B')],
});

test('checkStaging: warnings come in their order, and more-avoided needs everyone seated', () => {
  const all = seats(['C: m1 k1 c1', 'A: f1 a1 a2 a3 a4 a5 b1 b2 b3 b4 b5 c2']);
  const result = check(W, all, null);
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.warnings, [
    { code: 'table-small', players: [], tables: [1] },
    { code: 'table-large', players: [], tables: [2] },
    { code: 'lock-broken', players: ['k1'], tables: [] },
    { code: 'featured-moved', players: ['f1'], tables: [2] },
    { code: 'more-avoided', players: ['m1'], tables: [] },
  ]);
  assert.deepEqual(result.totals, totals({ players: 15, tables: 2, first: 7, second: 5, unranked: 3, avoided: 1, fewestAvoided: 0 }));
  // With c2 unseated: unseated first, and no more-avoided, since fewestAvoided is null.
  const short = seats(['C: m1 k1 c1', 'A: f1 a1 a2 a3 a4 a5 b1 b2 b3 b4 b5'], ['c2']);
  const missing = check(W, short, null);
  assert.deepEqual(missing.warnings, [
    { code: 'unseated', players: ['c2'], tables: [] },
    { code: 'table-small', players: [], tables: [1] },
    { code: 'table-large', players: [], tables: [2] },
    { code: 'lock-broken', players: ['k1'], tables: [] },
    { code: 'featured-moved', players: ['f1'], tables: [2] },
  ]);
  assert.equal(missing.totals.fewestAvoided, null);
});

test('checkStaging: table-small needs more than one table; table-large holds for one table too; each lists every table', () => {
  const crowd = deepFreeze<StageInput>({ seed: 3, cubes: offer('ABCD'), players: many('p', 32, 'A') });
  const ids = crowd.players.map((p) => p.id);
  const mixed: Seating = {
    tables: [
      { table: 1, cubeId: 'A', seats: ids.slice(0, 5) },
      { table: 2, cubeId: 'B', seats: ids.slice(5, 16) },
      { table: 3, cubeId: 'C', seats: ids.slice(16, 20) },
      { table: 4, cubeId: 'D', seats: ids.slice(20) },
    ],
    unseated: [],
  };
  assert.deepEqual(check(crowd, mixed, null).warnings, [
    { code: 'table-small', players: [], tables: [1, 3] },
    { code: 'table-large', players: [], tables: [2, 4] },
  ]);
  const eleven = deepFreeze<StageInput>({ seed: 3, cubes: offer('A'), players: many('p', 11, 'A') });
  const one = { tables: [{ table: 1, cubeId: 'A', seats: eleven.players.map((p) => p.id) }], unseated: [] };
  assert.deepEqual(check(eleven, one, null).warnings, [{ code: 'table-large', players: [], tables: [1] }]);
  const five = deepFreeze<StageInput>({ seed: 3, cubes: offer('A'), players: many('p', 5, 'A') });
  assert.deepEqual(check(five, { tables: [{ table: 1, cubeId: 'A', seats: five.players.map((p) => p.id) }], unseated: [] }, null).warnings, []);
});

test('checkStaging: lock-broken and featured-moved name only seated players (S7)', () => {
  const gusAtC = edited(S7_SEATS, { kind: 'seat', playerId: 'Gus', table: 1 });
  const moved = check(S7, gusAtC, S7_STAGED);
  assert.deepEqual(moved.warnings, [{ code: 'lock-broken', players: ['Gus'], tables: [] }]);
  assert.deepEqual(rowOf(moved, 'Gus'), seatRow('Gus', 1, 7, 'C', 0, false, 0, why('host-moved', 0, 1)));
  // Fay at her Cube but not seat 1: featured-moved only, and her staged reason stays.
  const faySecond = edited(S7_SEATS, { kind: 'swap', a: 'Fay', b: 'p2' });
  const second = check(S7, faySecond, S7_STAGED);
  assert.deepEqual(second.warnings, [{ code: 'featured-moved', players: ['Fay'], tables: [1] }]);
  assert.deepEqual(rowOf(second, 'Fay'), seatRow('Fay', 1, 2, 'C', 0, false, 1, why('featured', 0, 2)));
  // Fay at another Cube: her lock is the featured Cube, so lock-broken too.
  const fayAtB = check(S7, edited(S7_SEATS, { kind: 'seat', playerId: 'Fay', table: 2 }), S7_STAGED);
  assert.deepEqual(fayAtB.warnings, [
    { code: 'table-small', players: [], tables: [1] },
    { code: 'lock-broken', players: ['Fay'], tables: [] },
    { code: 'featured-moved', players: ['Fay'], tables: [2] },
  ]);
  // Unseated, they are only unseated.
  const out = edited(edited(S7_SEATS, { kind: 'unseat', playerId: 'Fay' }), { kind: 'unseat', playerId: 'Gus' });
  assert.deepEqual(check(S7, out, S7_STAGED).warnings, [
    { code: 'unseated', players: ['Fay', 'Gus'], tables: [] },
    { code: 'table-small', players: [], tables: [1] },
  ]);
});

test('checkStaging: more-avoided lists every player on an avoided seat, by id (S9 with a10 and b6 traded)', () => {
  const traded = edited(S9_SEATS, { kind: 'swap', a: 'a10', b: 'b6' });
  const result = check(S9, traded, S9_STAGED);
  assert.deepEqual(result.warnings, [{ code: 'more-avoided', players: ['a1', 'a10', 'a4'], tables: [] }]);
  assert.deepEqual(result.totals, totals({ players: 20, tables: 3, first: 13, second: 3, unranked: 4, avoided: 3, fewestAvoided: 2 }));
  // a1 and a4 still sit where the staging put them, with the same Cubes and input: their sentences stay.
  assert.deepEqual(rowOf(result, 'a1').reason, rowOf(S9_STAGED, 'a1').reason);
  assert.deepEqual(rowOf(result, 'a4').reason.line, 20);
  assert.deepEqual(rowOf(result, 'a10').reason, why('host-moved', 0, 1));
});

/** DIRTY_LOCK: seed 1, offer A, B. X: B, avoid A, locked to A (a dirty lock). Y: B, avoid A. p1 to p10: A > B. */
const DIRTY_LOCK = deepFreeze<StageInput>({
  seed: 1,
  cubes: offer('AB'),
  players: [player('X', 'B', 'A'), player('Y', 'B', 'A'), ...many('p', 10, 'A>B')],
  locks: [lock('X', 'A')],
});
/** CLEAN_LOCK: seed 2, offer A, B. X: A > B, locked to A. m1 to m6: A, avoid B. q1 to q5: B > A. */
const CLEAN_LOCK = deepFreeze<StageInput>({
  seed: 2,
  cubes: offer('AB'),
  players: [player('X', 'A>B'), ...many('m', 6, 'A', 'B'), ...many('q', 5, 'B>A')],
  locks: [lock('X', 'A')],
});

/** stageFlight with alternatives off, on an input it must accept. */
function stagedPlain(input: StageInput, label: string): StageResult {
  const result = stageFlight(input, { alternatives: false });
  assert.ok(!('error' in result), `${label}: refused with ${JSON.stringify(result)}`);
  return result;
}

/** The first player at the table with this Cube whose id starts with prefix. */
function firstAt(seating: Seating, cubeId: CubeId, prefix: string): string {
  const id = seating.tables.find((table) => table.cubeId === cubeId)?.seats.find((seated) => seated.startsWith(prefix));
  assert.ok(id !== undefined, `nobody named ${prefix} at ${cubeId}`);
  return id;
}

test('checkStaging: fewestAvoided keeps only the locks the seating keeps, so avoided is never below it (stress-fuzz r1)', () => {
  // The staging keeps the dirty lock: X at Arcana, which X marked, and Y at Bramble.
  const dirty = stagedPlain(DIRTY_LOCK, 'DIRTY_LOCK');
  assert.deepEqual([rowOf(dirty, 'X').cubeId, rowOf(dirty, 'Y').cubeId], ['A', 'B']);
  assert.deepEqual([dirty.totals.avoided, dirty.totals.fewestAvoided], [1, 1]);
  // X and Y trade places. X is off the lock, so it no longer binds: X and Y could both sit at Bramble.
  const traded = edited(dirty.seating, { kind: 'swap', a: 'X', b: 'Y' }, 'AB');
  const result = check(DIRTY_LOCK, traded, dirty);
  assert.deepEqual(result.warnings, [
    { code: 'lock-broken', players: ['X'], tables: [] },
    { code: 'more-avoided', players: ['Y'], tables: [] },
  ]);
  assert.deepEqual(result.totals, totals({ players: 12, tables: 2, first: 6, second: 5, unranked: 1, avoided: 1, fewestAvoided: 0 }));
  assert.equal(
    summaryText(result.totals),
    '6 of 12 players got their first choice, 5 their second and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid.',
  );
  // Y trades with a player at Bramble as well, at the same sizes and Cubes: nobody on a marked Cube.
  const both = edited(traded, { kind: 'swap', a: 'Y', b: firstAt(traded, 'B', 'p') }, 'AB');
  const clean = check(DIRTY_LOCK, both, dirty);
  assert.deepEqual(clean.warnings, [{ code: 'lock-broken', players: ['X'], tables: [] }]);
  assert.deepEqual([clean.totals.avoided, clean.totals.fewestAvoided], [0, 0]);

  // A clean lock: X takes a seat at Arcana, so one of the six m sits at Bramble, which they marked.
  const kept = stagedPlain(CLEAN_LOCK, 'CLEAN_LOCK');
  assert.equal(rowOf(kept, 'X').cubeId, 'A');
  assert.deepEqual([kept.totals.avoided, kept.totals.fewestAvoided], [1, 1]);
  // X trades with that m: every m at Arcana, X at Bramble, nobody on a marked Cube.
  const moved = edited(kept.seating, { kind: 'swap', a: 'X', b: firstAt(kept.seating, 'B', 'm') }, 'AB');
  const after = check(CLEAN_LOCK, moved, kept);
  assert.deepEqual(after.warnings, [{ code: 'lock-broken', players: ['X'], tables: [] }]);
  assert.deepEqual([after.totals.avoided, after.totals.fewestAvoided], [0, 0]);
});

// ---------- checkStaging: rows ----------

test('checkStaging: rows follow the tables as given, so numbers out of order still read the staged reasons', () => {
  const swapped: Seating = { tables: S6_SEATS.tables.map((table, i) => ({ ...table, table: 2 - i })), unseated: [] };
  const result = check(S6, swapped, S6_STAGED);
  assert.deepEqual(result.rows[0], seatRow('a2', 2, 1, 'A', 1, false, 0, why('first-choice', 1, 2)));
  assert.deepEqual(rowOf(result, 'a6'), seatRow('a6', 1, 1, 'B', 2, false, 1, S6_LATE));
  assert.deepEqual(result.warnings, []);
  assert.equal(result.totals.fewestAvoided, null);
  assert.equal(result.lineupBy, 'vote');
});

test('checkStaging: host-seated with no staging or no staged row; host-moved at another Cube (S6, E1)', () => {
  const bare = check(S6, S6_SEATS, null);
  assert.deepEqual(bare.blocks, []);
  assert.deepEqual(bare.warnings, []);
  assert.deepEqual(rowOf(bare, 'Pia'), seatRow('Pia', 1, 2, 'A', 1, false, 0, why('host-seated', 1, 2)));
  assert.deepEqual(rowOf(bare, 'a6'), seatRow('a6', 2, 1, 'B', 2, false, 1, why('host-seated', 2, 2)));
  assert.ok(bare.rows.every((row) => row.reason.code === 'host-seated'));
  assert.deepEqual(bare.totals, S6_STAGED.totals);
  assert.equal(bare.lineupBy, 'host');
  // Section 22.4: seat b1 at table 1.
  const b1At1 = edited(S6_SEATS, { kind: 'seat', playerId: 'b1', table: 1 }, 'AB');
  const moved = check(S6, b1At1, S6_STAGED);
  assert.deepEqual(moved.blocks, []);
  assert.deepEqual(moved.warnings, []);
  assert.deepEqual(moved.totals, totals({ players: 16, tables: 2, first: 12, second: 4, fewestAvoided: 0 }));
  assert.deepEqual(rowOf(moved, 'b1'), seatRow('b1', 1, 9, 'A', 2, false, 1, why('host-moved', 2, 2)));
  assert.equal(moved.lineupBy, 'vote');
  // E1 step 6: w1 was not in the staging.
  const e1w = deepFreeze<StageInput>({ ...E1, players: [...E1.players, player('w1', null)] });
  const step2 = edited(edited(E1_SEATS, { kind: 'add-player', playerId: 'w1' }), { kind: 'seat', playerId: 'w1', table: 2 });
  const six = check(e1w, step2, E1_STAGED);
  assert.deepEqual(six.blocks, []);
  assert.deepEqual(six.warnings, []);
  assert.deepEqual(rowOf(six, 'w1'), seatRow('w1', 2, 7, 'B', 0, false, 0, why('host-seated', 0, 0)));
  assert.deepEqual(
    six.rows.filter((row) => row.playerId !== 'w1'),
    E1_STAGED.rows,
  );
  assert.deepEqual(six.totals, totals({ players: 15, tables: 2, first: 14, noBallot: 1, fewestAvoided: 0 }));
});

test('checkStaging: S6b, two ballots changed after the staging', () => {
  const result = check(S6B, S6_SEATS, S6_STAGED);
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.warnings, [{ code: 'more-avoided', players: ['b1'], tables: [] }]);
  assert.deepEqual(result.totals, totals({ players: 16, tables: 2, first: 13, second: 2, unranked: 1, avoided: 1, fewestAvoided: 0 }));
  assert.deepEqual(rowOf(result, 'b1'), seatRow('b1', 2, 2, 'B', 0, true, 1, why('avoided-after-change', 0, 1)));
  assert.deepEqual(rowOf(result, 'a6'), seatRow('a6', 2, 1, 'B', 1, false, 0, why('first-choice', 1, 2)));
  assert.deepEqual(rowOf(result, 'a7'), seatRow('a7', 2, 4, 'B', 2, false, 1, S6_LATE));
  assert.equal(result.lineupBy, 'vote');
  // b1's own ballot changed, so even the staging's key would not keep a forced-avoid for b1.
  const sameKey = check(S6B, S6_SEATS, restaged(S6_STAGED, { inputKey: keyOf(S6B) }));
  assert.deepEqual(rowOf(sameKey, 'b1').reason, why('avoided-after-change', 0, 1));
});

test('checkStaging: a staged reason stays only when its code, rank and missed Cubes are what the input gives now (S7, S6)', () => {
  // A staged rank that is not the rank now is not kept, even with the same code and misses.
  const wrongRank = restaged(S6_STAGED, { reasons: { a7: why('later-choice', 3, 2, [full('A', 1, 'draw', 11, 8)]) } });
  assert.deepEqual(rowOf(check(S6, S6_SEATS, wrongRank), 'a7').reason, why('later-choice', 2, 2));
  assert.deepEqual(rowOf(check(S6, S6_SEATS, S6_STAGED), 'a7').reason, S6_LATE);
  const rankMoved = check(withPlayer(S7, 'p2', player('p2', 'B>C>A')), S7_SEATS, S7_STAGED);
  assert.deepEqual(rowOf(rankMoved, 'p2').reason, why('later-choice', 2, 3));
  const missesMoved = check(withPlayer(S7, 'p2', player('p2', 'B>A>C')), S7_SEATS, S7_STAGED);
  assert.deepEqual(rowOf(missesMoved, 'p2').reason, why('later-choice', 3, 3));
  // A staged reason that left out a miss is not kept either.
  const short = restaged(S7_STAGED, { reasons: { p2: why('later-choice', 3, 3, [notRunning('A', 1, 'host')]) } });
  assert.deepEqual(rowOf(check(S7, S7_SEATS, short), 'p2').reason, why('later-choice', 3, 3));
  // Another player's change leaves reasons other than forced-avoid alone.
  const otherChange = check(withPlayer(S7, 'q1', player('q1', 'B>A', '', 1)), S7_SEATS, S7_STAGED);
  assert.deepEqual(rowOf(otherChange, 'p2').reason, S7_AT_C);
  assert.deepEqual(rowOf(otherChange, 'Fay').reason, why('featured', 0, 2));
  assert.deepEqual(rowOf(otherChange, 'Gus').reason, why('locked', 0, 1));
  // rank and ranked are always recomputed, even on a reason that stays.
  const shorter = check(withPlayer(S7, 'q1', player('q1', 'B')), S7_SEATS, S7_STAGED);
  assert.deepEqual(rowOf(shorter, 'q1').reason, why('first-choice', 1, 1));
  const fayRanksC = check(withPlayer(S7, 'Fay', player('Fay', 'A>B>C')), S7_SEATS, S7_STAGED);
  assert.deepEqual(rowOf(fayRanksC, 'Fay'), seatRow('Fay', 1, 1, 'C', 3, false, 1, why('featured', 3, 3)));
});

test('checkStaging: a kept reason must fit the Cubes at the tables: not-running at none, full or held at one (S6)', () => {
  const held = restaged(S6_STAGED, { reasons: { a7: why('later-choice', 2, 2, [heldMiss('A', 1)]) } });
  assert.deepEqual(rowOf(check(S6, S6_SEATS, held), 'a7').reason, why('later-choice', 2, 2, [heldMiss('A', 1)]));
  // Without table 1, Arcana no longer runs: every miss on it goes, and carry follows the Cubes that run.
  const onlyB = edited(S6_SEATS, { kind: 'remove-table', table: 1 }, 'AB');
  const fromFull = check(S6, onlyB, S6_STAGED);
  assert.deepEqual(rowOf(fromFull, 'a7'), seatRow('a7', 1, 4, 'B', 2, false, 0, why('later-choice', 2, 2)));
  assert.deepEqual(rowOf(check(S6, onlyB, held), 'a7').reason, why('later-choice', 2, 2));
  assert.equal(fromFull.lineupBy, 'host');
  assert.deepEqual(fromFull.warnings, [{ code: 'unseated', players: ['Pia', 'a1', 'a10', 'a2', 'a3', 'a4', 'a5', 'a9'], tables: [] }]);
});

/** M, a night for avoids-all-running: seed 2, offer A, B, C. x1: C, avoid A and B. a1 to a7: A > B. b1 to b6: B > A. */
const M = deepFreeze<StageInput>({ seed: 2, cubes: offer('ABC'), players: [player('x1', 'C', 'AB'), ...many('a', 7, 'A>B'), ...many('b', 6, 'B>A')] });

test('checkStaging: avoids-all-running is read against the Cubes at the tables, and only forced-avoid becomes avoided-after-change (M)', () => {
  const allMarked = seats(['A: a1 a2 a3 a4 a5 a6 a7 x1', 'B: b1 b2 b3 b4 b5 b6']);
  const allStaged = staged(M, allMarked, { x1: why('avoids-all-running', 0, 1, [notRunning('C', 1, 'votes')]) });
  const kept = check(M, allMarked, allStaged);
  assert.deepEqual(kept.rows, allStaged.rows);
  assert.deepEqual(kept.warnings, []);
  // Table 2 becomes Cinder: x1 marked Arcana but not Cinder, so x1 would be forced-avoid, which only a staging may say.
  const toC = check(M, edited(allMarked, { kind: 'set-cube', table: 2, cubeId: 'C' }), allStaged);
  assert.deepEqual(rowOf(toC, 'x1'), seatRow('x1', 1, 8, 'A', 0, true, 1, why('avoided-after-change', 0, 1)));
  assert.deepEqual(rowOf(toC, 'b1').reason, why('host-moved', 0, 2));
  // The other way: a staged forced-avoid with Cinder running becomes avoids-all-running with Bramble.
  const someMarked = seats(['A: a1 a2 a3 a4 a5 a6 a7 x1', 'C: b1 b2 b3 b4 b5 b6']);
  const bAtC = why('unranked', 0, 2, [notRunning('B', 1, 'votes'), full('A', 2, 'draw', 8, 7)]);
  const someStaged = staged(M, someMarked, {
    x1: why('forced-avoid', 0, 1, [full('C', 1, 'draw', 7, 6)], 14),
    b1: bAtC,
    b2: bAtC,
    b3: bAtC,
    b4: bAtC,
    b5: bAtC,
    b6: bAtC,
  });
  assert.deepEqual(check(M, someMarked, someStaged).rows, someStaged.rows);
  const toB = check(M, edited(someMarked, { kind: 'set-cube', table: 2, cubeId: 'B' }), someStaged);
  assert.deepEqual(rowOf(toB, 'x1').reason, why('avoids-all-running', 0, 1));
});

test('checkStaging: a forced-avoid needs the staging Cubes even when its misses still fit (S9 without Bramble)', () => {
  const noB = edited(S9_SEATS, { kind: 'remove-table', table: 2 });
  const result = check(S9, noB, S9_STAGED);
  // a1 still marks Cinder and not Arcana, misses Arcana (still running) and has the same input key.
  assert.deepEqual(rowOf(result, 'a1'), seatRow('a1', 2, 1, 'C', 0, true, 1, why('avoided-after-change', 0, 1)));
  assert.deepEqual(rowOf(result, 'a4').reason, why('avoided-after-change', 0, 1));
  // b6 missed Bramble as full; Bramble no longer runs.
  assert.deepEqual(rowOf(result, 'b6').reason, why('later-choice', 2, 2));
  assert.deepEqual(result.warnings, [{ code: 'unseated', players: ['b1', 'b2', 'b4', 'b5', 'b7', 'b9'], tables: [] }]);
});

test('checkStaging: E2, a Cube changed by hand', () => {
  const toC = edited(E2_SEATS, { kind: 'set-cube', table: 1, cubeId: 'C' });
  const result = check(E2, toC, E2_STAGED);
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.totals, totals({ players: 16, tables: 2, first: 4, second: 1, unranked: 11, avoided: 1, fewestAvoided: 1 }));
  assert.equal(result.lineupBy, 'host');
  assert.deepEqual(rowOf(result, 'p1'), seatRow('p1', 2, 1, 'A', 2, false, 1, why('later-choice', 2, 2)));
  assert.deepEqual(rowOf(result, 'b5'), seatRow('b5', 2, 6, 'A', 0, true, 1, why('avoided-after-change', 0, 1)));
  assert.deepEqual(rowOf(result, 'b4'), seatRow('b4', 1, 1, 'C', 0, false, 0, why('host-moved', 0, 1)));
  assert.deepEqual(rowOf(result, 'a4'), seatRow('a4', 2, 2, 'A', 1, false, 0, why('first-choice', 1, 2)));
});

test("checkStaging: E2, another player's ballot changes, and a change that cleans away", () => {
  const result = check(E2_CHANGED, E2_SEATS, E2_STAGED);
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.warnings, [{ code: 'more-avoided', players: ['b5'], tables: [] }]);
  assert.deepEqual(result.totals, totals({ players: 16, tables: 2, first: 14, second: 1, unranked: 1, avoided: 1, fewestAvoided: 0 }));
  assert.equal(result.lineupBy, 'vote');
  assert.deepEqual(rowOf(result, 'b5'), seatRow('b5', 2, 6, 'A', 0, true, 1, why('avoided-after-change', 0, 1)));
  assert.deepEqual(rowOf(result, 'b1'), seatRow('b1', 1, 9, 'B', 1, false, 0, why('first-choice', 1, 1)));
  assert.deepEqual(rowOf(result, 'p1').reason, E2_P1);
  assert.deepEqual(swaps(E2_CHANGED, E2_SEATS, 'b5'), [{ with: 'b1', table: 1, myRankThere: 1, theirRankHere: 0, myGain: 4, theirGain: -3 }]);
  assert.deepEqual(swaps(E2, E2_SEATS, 'b5'), []);
  // b1 also ranks an id not on offer and marks Arcana twice: the same night, so the staged rows come back.
  const noisy = withPlayer(E2, 'b1', { ...player('b1', null), ballot: { ranking: ['B', 'Zed'], avoid: ['A', 'A'] } });
  assert.equal(keyOf(noisy), 3860172084);
  assert.deepEqual(check(noisy, E2_SEATS, E2_STAGED).rows, E2_STAGED.rows);
});

test("checkStaging: lineupBy is the staging's while the tables hold its Cubes in any order, else host", () => {
  assert.equal(check(S6, S6_SEATS, null).lineupBy, 'host');
  const tie = staged(S8, S8_SEATS, { Bo: why('unranked', 0, 1, [notRunning('A', 1, 'votes')]) }, 'tie');
  assert.equal(check(S8, S8_SEATS, tie).lineupBy, 'tie');
  const quiet = deepFreeze<StageInput>({ seed: 21, cubes: offer('AB'), players: many('n', 8, null) });
  const quietSeats = seats(['A: n1 n2 n3 n4 n5 n6 n7 n8']);
  const quietStaged = staged(quiet, quietSeats, Object.fromEntries(quiet.players.map((p) => [p.id, why('no-ballot', 0, 0)])), 'no-ballots');
  assert.equal(check(quiet, quietSeats, quietStaged).lineupBy, 'no-ballots');
  // Tables traded: the same Cubes, so the vote still stands and b5's sentence stays.
  const traded = check(E2, edited(E2_SEATS, { kind: 'swap-tables', a: 1, b: 2 }), E2_STAGED);
  assert.equal(traded.lineupBy, 'vote');
  assert.deepEqual(rowOf(traded, 'b5'), seatRow('b5', 1, 6, 'A', 0, true, 1, E2_B5));
  assert.deepEqual(traded.warnings, []);
  // Fewer or more tables, or another Cube: host.
  assert.equal(check(S6, edited(S6_SEATS, { kind: 'remove-table', table: 2 }, 'AB'), S6_STAGED).lineupBy, 'host');
  assert.equal(check(S9, edited(S9_SEATS, { kind: 'remove-table', table: 2 }), S9_STAGED).lineupBy, 'host');
  assert.equal(check(S7, edited(S7_SEATS, { kind: 'add-table', cubeId: 'A' }), S7_STAGED).lineupBy, 'host');
  assert.equal(check(E2, edited(E2_SEATS, { kind: 'set-cube', table: 2, cubeId: 'C' }), E2_STAGED).lineupBy, 'host');
});

// ---------- checkMove ----------

test('checkMove: S6 moves and edges from section 22.4', () => {
  assert.deepEqual(move(S6, S6_SEATS, 'a6', 1), {
    ok: true,
    blocks: [],
    warnings: [],
    rankNow: 2,
    rankAfter: 1,
    avoidedAfter: false,
    carryAfter: 0,
    sizesAfter: [9, 7],
    totalsAfter: totals({ players: 16, tables: 2, first: 14, second: 2, fewestAvoided: 0 }),
  });
  assert.deepEqual(move(S6, S6_SEATS, 'zz', 1), {
    ok: false,
    blocks: ['unknown-player'],
    warnings: [],
    rankNow: 0,
    rankAfter: 0,
    avoidedAfter: false,
    carryAfter: 0,
    sizesAfter: [8, 8],
    totalsAfter: null,
  });
});

test('checkMove: blocks in their order, and a blocked move reports zeros, even carry for a player with priority', () => {
  const blocked = (blocks: MoveCheck['blocks'], sizesAfter: number[]): MoveCheck => ({
    ok: false,
    blocks,
    warnings: [],
    rankNow: 0,
    rankAfter: 0,
    avoidedAfter: false,
    carryAfter: 0,
    sizesAfter,
    totalsAfter: null,
  });
  assert.deepEqual(move(S6, S6_SEATS, 'zz', 9), blocked(['unknown-player', 'unknown-table'], [8, 8]));
  assert.deepEqual(move(S6, S6_SEATS, 'a6', 9), blocked(['unknown-table'], [8, 8]));
  assert.deepEqual(move(S6, S6_SEATS, 'a6', 0), blocked(['unknown-table'], [8, 8]));
  // Pia has priority 1 and rank 1 where she sits; blocked, both are still 0.
  assert.deepEqual(move(S6, S6_SEATS, 'Pia', 1), blocked(['same-table'], [8, 8]));
});

/** MV, a night for move warnings: seed 3, offer A, B. f1: A, avoid B, featured at A. a1 to a5: A > B. b1 to b10: B > A. */
const MV = deepFreeze<StageInput>({
  seed: 3,
  cubes: offer('AB'),
  players: [player('f1', 'A', 'B'), ...many('a', 5, 'A>B'), ...many('b', 10, 'B>A')],
  featured: lock('f1', 'A'),
});

test('checkMove: warnings in their order', () => {
  const start = seats(['A: f1 a1 a2 a3 a4 a5', 'B: b1 b2 b3 b4 b5 b6 b7 b8 b9 b10']);
  assert.deepEqual(move(MV, start, 'f1', 2), {
    ok: true,
    blocks: [],
    warnings: ['avoided', 'locked', 'featured', 'table-large', 'table-small', 'more-avoided'],
    rankNow: 1,
    rankAfter: 0,
    avoidedAfter: true,
    carryAfter: 1,
    sizesAfter: [5, 11],
    totalsAfter: totals({ players: 16, tables: 2, first: 15, unranked: 1, avoided: 1, fewestAvoided: 0 }),
  });
  // Boundaries: an old table left at 6 and a new table at 10 are fine; one more player each way is not.
  const nineSeven = edited(S6_SEATS, { kind: 'seat', playerId: 'a6', table: 1 }, 'AB');
  const tenSix = move(S6, nineSeven, 'b1', 1);
  assert.deepEqual([tenSix.warnings, tenSix.sizesAfter], [[], [10, 6]]);
  const elevenFive = move(S6, edited(nineSeven, { kind: 'seat', playerId: 'b1', table: 1 }, 'AB'), 'b3', 1);
  assert.deepEqual([elevenFive.warnings, elevenFive.sizesAfter], [['table-large', 'table-small'], [11, 5]]);
  // A lock alone: Gus to Cinder.
  const gus = move(S7, S7_SEATS, 'Gus', 1);
  assert.deepEqual(gus.warnings, ['locked']);
  assert.deepEqual([gus.rankNow, gus.rankAfter, gus.avoidedAfter, gus.carryAfter, gus.sizesAfter], [0, 0, false, 0, [7, 7]]);
});

test('checkMove: a walk-up may move to any table, with no old table (S6 plus w1)', () => {
  const withW1 = edited(S6_SEATS, { kind: 'add-player', playerId: 'w1' }, 'AB');
  assert.deepEqual(withW1.unseated, ['w1']);
  assert.deepEqual(move(S6W, withW1, 'w1', 2), {
    ok: true,
    blocks: [],
    warnings: [],
    rankNow: 0,
    rankAfter: 0,
    avoidedAfter: false,
    carryAfter: 0,
    sizesAfter: [8, 9],
    totalsAfter: totals({ players: 17, tables: 2, first: 13, second: 3, noBallot: 1, fewestAvoided: 0 }),
  });
  assert.deepEqual(options(S6W, withW1, 'w1'), [
    { table: 1, cubeId: 'A', rank: 0, avoided: false, warnings: [] },
    { table: 2, cubeId: 'B', rank: 0, avoided: false, warnings: [] },
  ]);
  assert.deepEqual(swaps(S6W, withW1, 'w1'), []);
  const before = check(S6W, withW1, S6_STAGED);
  assert.deepEqual(before.warnings, [{ code: 'unseated', players: ['w1'], tables: [] }]);
  assert.equal(before.totals.fewestAvoided, null);
});

test('checkMove: sizes after follow the tables in their order, whatever their numbers', () => {
  const swapped: Seating = { tables: S6_SEATS.tables.map((table, i) => ({ ...table, table: 2 - i })), unseated: [] };
  const result = move(S6, swapped, 'a6', 2);
  assert.deepEqual([result.ok, result.rankNow, result.rankAfter, result.sizesAfter], [true, 2, 1, [9, 7]]);
  // The moved seating still has a bad-table block, so fewestAvoided is null.
  assert.equal(result.totalsAfter?.fewestAvoided, null);
});

// ---------- moveOptions ----------

test('moveOptions: S9 a1 from section 22.4; [] for an unknown player', () => {
  assert.deepEqual(options(S9, S9_SEATS, 'a1'), [
    { table: 1, cubeId: 'A', rank: 1, avoided: false, warnings: ['table-small'] },
    { table: 2, cubeId: 'B', rank: 0, avoided: true, warnings: ['avoided', 'table-small'] },
  ]);
  assert.deepEqual(options(S9, S9_SEATS, 'zz'), []);
});

test('moveOptions: by seat cost (rank, then unranked, then avoided), then table number, each as checkMove sees it', () => {
  const input = deepFreeze<StageInput>({ seed: 7, cubes: offer('ABCDLT'), players: [player('x', 'C>A', 'B'), ...many('p', 11, 'A')] });
  const seating = seats(['A: p1 p2', 'B: p3 p4', 'C: p5 p6', 'D: x p7', 'L: p8 p9', 'T: p10 p11']);
  const result = options(input, seating, 'x');
  assert.deepEqual(
    result.map((option) => [option.table, option.cubeId, option.rank, option.avoided]),
    [
      [3, 'C', 1, false],
      [1, 'A', 2, false],
      [5, 'L', 0, false],
      [6, 'T', 0, false],
      [2, 'B', 0, true],
    ],
  );
  for (const option of result) assert.deepEqual(option.warnings, move(input, seating, 'x', option.table).warnings, `table ${option.table}`);
  assert.deepEqual(result[4].warnings, ['avoided', 'table-small']);
});

// ---------- potentialSwaps ----------

test('potentialSwaps: [] for an unknown, unseated, locked or featured player, and for S9 a1', () => {
  assert.deepEqual(swaps(S6, S6_SEATS, 'zz'), []);
  assert.deepEqual(swaps(S7, S7_SEATS, 'Gus'), []);
  assert.deepEqual(swaps(S7, S7_SEATS, 'Fay'), []);
  assert.deepEqual(swaps(S9, S9_SEATS, 'a1'), []);
  assert.deepEqual(swaps(S9, S9_SEATS, 'a4'), []);
  // Locked and featured players are never offered as the other side either.
  assert.ok(swaps(S7, S7_SEATS, 'p2').every((option) => option.with !== 'Gus'));
  assert.ok(swaps(S7, S7_SEATS, 'q1').every((option) => option.with !== 'Fay'));
});

test('potentialSwaps: S6b, b1 can trade with everyone at Arcana', () => {
  const result = swaps(S6B, S6_SEATS, 'b1');
  assert.equal(result.length, 8);
  assert.deepEqual(result.slice(0, 3), [
    { with: 'Pia', table: 1, myRankThere: 1, theirRankHere: 2, myGain: 3, theirGain: -1 },
    { with: 'a1', table: 1, myRankThere: 1, theirRankHere: 2, myGain: 3, theirGain: -1 },
    { with: 'a10', table: 1, myRankThere: 1, theirRankHere: 2, myGain: 3, theirGain: -1 },
  ]);
});

/**
 * SW, a night for swap order: seed 1, offer A, B, C. m: B > C > A at Arcana. At Bramble: u1 A > B,
 * u2 B > A, u3 A, u4 ranks nothing, u5 no ballot, u7 A > C > B. At Cinder: v1 A > C, v2 C (avoid A),
 * v3 A, v4 C (locked to C).
 */
const SW = deepFreeze<StageInput>({
  seed: 1,
  cubes: offer('ABC'),
  players: [
    player('m', 'B>C>A'),
    player('f1', 'A'),
    player('f2', 'A'),
    player('u1', 'A>B'),
    player('u2', 'B>A'),
    player('u3', 'A'),
    player('u4', ''),
    player('u5', null),
    player('u7', 'A>C>B'),
    player('v1', 'A>C'),
    player('v2', 'C', 'A'),
    player('v3', 'A'),
    player('v4', 'C'),
  ],
  locks: [lock('v4', 'C')],
});
const SW_SEATS = deepFreeze(seats(['A: m f1 f2', 'B: u1 u2 u3 u4 u5 u7', 'C: v1 v2 v3 v4']));

test('potentialSwaps: both gain, then neither loses, then the rest; then total gain, smaller gain, table and id', () => {
  assert.deepEqual(swaps(SW, SW_SEATS, 'm'), [
    { with: 'u3', table: 2, myRankThere: 1, theirRankHere: 1, myGain: 2, theirGain: 3 },
    { with: 'u7', table: 2, myRankThere: 1, theirRankHere: 1, myGain: 2, theirGain: 2 },
    { with: 'v3', table: 3, myRankThere: 2, theirRankHere: 1, myGain: 1, theirGain: 3 },
    { with: 'u1', table: 2, myRankThere: 1, theirRankHere: 1, myGain: 2, theirGain: 1 },
    { with: 'v1', table: 3, myRankThere: 2, theirRankHere: 1, myGain: 1, theirGain: 1 },
    { with: 'u4', table: 2, myRankThere: 1, theirRankHere: 0, myGain: 2, theirGain: 0 },
    { with: 'u5', table: 2, myRankThere: 1, theirRankHere: 0, myGain: 2, theirGain: 0 },
    { with: 'u2', table: 2, myRankThere: 1, theirRankHere: 2, myGain: 2, theirGain: -1 },
  ]);
  // A tier beats a larger total, and the larger smaller gain beats the table number. Offer A to D, so
  // unranked costs 5 and avoided 6. z: C > D > B at Arcana. At Bramble: r1 A (avoid B), r2 B, r4 D.
  // At Cinder: s1 A > B > D > C, s4 C > A.
  const tiers = deepFreeze<StageInput>({
    seed: 1,
    cubes: offer('ABCD'),
    players: [
      player('z', 'C>D>B'),
      player('g1', 'A'),
      player('r1', 'A', 'B'),
      player('r2', 'B'),
      player('r4', 'D'),
      player('s1', 'A>B>D>C'),
      player('s4', 'C>A'),
    ],
  });
  assert.deepEqual(swaps(tiers, seats(['A: z g1', 'B: r1 r2 r4', 'C: s1 s4']), 'z'), [
    { with: 's1', table: 3, myRankThere: 1, theirRankHere: 1, myGain: 4, theirGain: 3 },
    { with: 'r1', table: 2, myRankThere: 3, theirRankHere: 1, myGain: 2, theirGain: 5 },
    { with: 'r4', table: 2, myRankThere: 3, theirRankHere: 0, myGain: 2, theirGain: 0 },
    { with: 's4', table: 3, myRankThere: 1, theirRankHere: 2, myGain: 4, theirGain: -1 },
    { with: 'r2', table: 2, myRankThere: 3, theirRankHere: 0, myGain: 2, theirGain: -4 },
  ]);
  // Equal gains and tiers go by table number before id.
  const even =deepFreeze<StageInput>({ seed: 1, cubes: offer('ABC'), players: ['n', 'g1', 'z9', 'g2', 'a1', 'g3'].map((id) => player(id, null)) });
  const evenSeats = seats(['A: n g1', 'B: z9 g2', 'C: a1 g3']);
  assert.deepEqual(
    swaps(even, evenSeats, 'n').map((option) => [option.with, option.table, option.myGain, option.theirGain]),
    [
      ['g2', 2, 0, 0],
      ['z9', 2, 0, 0],
      ['a1', 3, 0, 0],
      ['g3', 3, 0, 0],
    ],
  );
});

test('potentialSwaps: nobody moves onto a Cube they marked', () => {
  // m marks Cinder: no trade with anyone at Cinder.
  const marked = withPlayer(SW, 'm', player('m', 'B>A', 'C'));
  const result = swaps(marked, SW_SEATS, 'm');
  assert.deepEqual(result.map((option) => option.with).sort(byText), ['u1', 'u2', 'u3', 'u4', 'u5', 'u7']);
  // v2 marks Arcana, so v2 is never offered to m.
  assert.ok(swaps(SW, SW_SEATS, 'm').every((option) => option.with !== 'v2'));
});

// ---------- potentialAdds ----------

test('potentialAdds: S6 table 2 by draw number, from section 22.4; [] for a table that does not exist', () => {
  const result = adds(S6, S6_SEATS, 2);
  assert.deepEqual(
    result.slice(0, 3),
    ['a3', 'a1', 'a2'].map((id) => ({ player: id, from: 1, rankHere: 2, costNow: 1, leavesSmall: false, makesBig: false })),
  );
  const byDraw = [...S6_SEATS.tables[0].seats].sort((a, b) => drawNumber(6, 'draw', a) - drawNumber(6, 'draw', b) || byText(a, b));
  assert.deepEqual(
    result.map((option) => option.player),
    byDraw,
  );
  assert.deepEqual(adds(S6, S6_SEATS, 3), []);
  assert.deepEqual(adds(S6, S6_SEATS, 0), []);
});

/**
 * AD, a night for add order: seed 2, offer A, B, C, two tables set. w1 (no ballot) and w2 (A) are
 * unseated. At Bramble: t1 A > B, t2 B > A, t5 B (avoid A), t6 B (locked to B). At Cinder: t3 A
 * (avoid C), t4 ranks nothing, t7 A (locked to A). At Arcana: s1, s2.
 */
const AD = deepFreeze<StageInput>({
  seed: 2,
  cubes: offer('ABC'),
  players: [
    player('w1', null),
    player('w2', 'A'),
    player('t1', 'A>B'),
    player('t2', 'B>A'),
    player('t3', 'A', 'C'),
    player('t4', ''),
    player('t5', 'B', 'A'),
    player('t6', 'B'),
    player('t7', 'A'),
    player('s1', 'A'),
    player('s2', 'A'),
  ],
  locks: [lock('t6', 'B'), lock('t7', 'A')],
  podCount: 2,
});

test('potentialAdds: unseated first, then rank here (unranked last), then the least happy, then draw number and id', () => {
  const seating = seats(['A: s1 s2', 'B: t1 t2 t5 t6', 'C: t3 t4 t7'], ['w1', 'w2']);
  assert.deepEqual(adds(AD, seating, 1), [
    { player: 'w2', from: null, rankHere: 1, costNow: 6, leavesSmall: false, makesBig: false },
    { player: 'w1', from: null, rankHere: 0, costNow: 6, leavesSmall: false, makesBig: false },
    { player: 't3', from: 3, rankHere: 1, costNow: 5, leavesSmall: true, makesBig: false },
    { player: 't7', from: 3, rankHere: 1, costNow: 4, leavesSmall: true, makesBig: false },
    { player: 't1', from: 2, rankHere: 1, costNow: 2, leavesSmall: true, makesBig: false },
    { player: 't2', from: 2, rankHere: 2, costNow: 1, leavesSmall: true, makesBig: false },
    { player: 't4', from: 3, rankHere: 0, costNow: 4, leavesSmall: true, makesBig: false },
  ]);
  // The draw decides between equals, and it changes with the seed.
  const pair = (seed: number, ids: string[]): StageInput => ({
    seed,
    cubes: offer('AB'),
    players: [player('h1', 'A'), player('h2', 'A'), ...ids.map((id) => player(id, null))],
  });
  const twoSeats = seats(['A: h1 h2'], ['s1', 't1']);
  assert.ok(drawNumber(1, 'draw', 't1') < drawNumber(1, 'draw', 's1'));
  assert.ok(drawNumber(2, 'draw', 's1') < drawNumber(2, 'draw', 't1'));
  assert.deepEqual(
    adds(pair(1, ['s1', 't1']), twoSeats, 1).map((option) => option.player),
    ['t1', 's1'],
  );
  assert.deepEqual(
    adds(pair(2, ['s1', 't1']), twoSeats, 1).map((option) => option.player),
    ['s1', 't1'],
  );
  // Invented ids whose draw numbers collide for seed 1 (see random.test.ts): then the id decides.
  assert.equal(drawNumber(1, 'draw', 'ejqbgbo'), drawNumber(1, 'draw', 'jrtvspk'));
  const tied = seats(['A: h1 h2'], ['jrtvspk', 'ejqbgbo']);
  assert.deepEqual(
    adds(pair(1, ['jrtvspk', 'ejqbgbo']), tied, 1).map((option) => option.player),
    ['ejqbgbo', 'jrtvspk'],
  );
});

test('potentialAdds: leavesSmall under 6 (under 2 with one table) and makesBig over 10', () => {
  const crowd = deepFreeze<StageInput>({ seed: 3, cubes: offer('AB'), players: many('p', 17, 'A') });
  const ids = crowd.players.map((p) => p.id);
  const tenAndSeven: Seating = {
    tables: [
      { table: 1, cubeId: 'A', seats: ids.slice(0, 10) },
      { table: 2, cubeId: 'B', seats: ids.slice(10) },
    ],
    unseated: [],
  };
  const toTen = adds(crowd, tenAndSeven, 1);
  assert.equal(toTen.length, 7);
  assert.ok(toTen.every((option) => option.from === 2 && !option.leavesSmall && option.makesBig && option.costNow === 3));
  const toSeven = adds(crowd, tenAndSeven, 2);
  assert.equal(toSeven.length, 10);
  assert.ok(toSeven.every((option) => option.from === 1 && !option.leavesSmall && !option.makesBig));
  const nineAndEight = edited(tenAndSeven, { kind: 'seat', playerId: ids[0], table: 2 }, 'AB');
  assert.ok(adds(crowd, nineAndEight, 1).every((option) => !option.makesBig));
  const elevenAndSix = edited(tenAndSeven, { kind: 'seat', playerId: ids[10], table: 1 }, 'AB');
  assert.ok(adds(crowd, elevenAndSix, 1).every((option) => option.leavesSmall));
  // One table: only unseated players can join it, and they leave no table behind.
  const one = seats([`A: ${ids.slice(0, 3).join(' ')}`], ids.slice(3));
  assert.ok(adds(crowd, one, 1).every((option) => option.from === null && !option.leavesSmall));
});

// ---------- diffSeatings ----------

test('diffSeatings: E1 step 7, then only table or Cube changes, by id', () => {
  const step2 = edited(edited(E1_SEATS, { kind: 'add-player', playerId: 'w1' }), { kind: 'seat', playerId: 'w1', table: 2 });
  assert.deepEqual(diffSeatings(E1_SEATS, step2), [{ playerId: 'w1', from: null, to: { table: 2, cubeId: 'B' } }]);
  assert.deepEqual(diffSeatings(E1_SEATS, E1_SEATS), []);
  // Seat changes inside a table are not listed.
  assert.deepEqual(diffSeatings(E1_SEATS, edited(E1_SEATS, { kind: 'swap', a: 'a6', b: 'a4' })), []);
  // Tables traded: everyone's table number changes, the Cubes stay.
  const traded = diffSeatings(step2, edited(step2, { kind: 'swap-tables', a: 1, b: 2 }));
  assert.equal(traded.length, 15);
  assert.deepEqual(traded[0], { playerId: 'a1', from: { table: 1, cubeId: 'A' }, to: { table: 2, cubeId: 'A' } });
  assert.deepEqual(traded[8], { playerId: 'b1', from: { table: 2, cubeId: 'B' }, to: { table: 1, cubeId: 'B' } });
  assert.deepEqual(
    traded.map((change) => change.playerId),
    traded.map((change) => change.playerId).sort(byText),
  );
  // Another Cube at the same table, a player taken out, a player unseated.
  const changes = edited(edited(edited(E1_SEATS, { kind: 'set-cube', table: 2, cubeId: 'C' }), { kind: 'remove-player', playerId: 'a1' }), {
    kind: 'unseat',
    playerId: 'a2',
  });
  assert.deepEqual(diffSeatings(E1_SEATS, changes), [
    { playerId: 'a1', from: { table: 1, cubeId: 'A' }, to: null },
    { playerId: 'a2', from: { table: 1, cubeId: 'A' }, to: null },
    ...['b1', 'b2', 'b3', 'b4', 'b5', 'b6'].map((id) => ({ playerId: id, from: { table: 2, cubeId: 'B' }, to: { table: 2, cubeId: 'C' } })),
  ]);
  // Unseated in both: not listed. A player at two tables counts at the first.
  assert.deepEqual(diffSeatings(seats(['A: x y'], ['w']), seats(['A: x y'], ['w'])), []);
  assert.deepEqual(diffSeatings(seats(['A: x y', 'B: x z']), seats(['A: x y', 'B: z'])), []);
});

// ---------- editSeating ----------

test('editSeating: E1 steps 1 to 5 from section 22.4', () => {
  const step1 = edited(E1_SEATS, { kind: 'add-player', playerId: 'w1' });
  assert.deepEqual(step1, { tables: E1_SEATS.tables, unseated: ['w1'] });
  const step2 = edited(step1, { kind: 'seat', playerId: 'w1', table: 2 });
  assert.deepEqual(step2, seats(['A: a6 a2 a7 a3 a8 a1 a5 a4', 'B: b1 b3 b4 b5 b6 b2 w1']));
  assert.deepEqual(editSeating(step2, { kind: 'set-cube', table: 1, cubeId: 'B' }, ['A', 'B', 'C']), { error: 'cube-in-use' });
  assert.deepEqual(edited(step2, { kind: 'remove-table', table: 1 }), seats(['B: b1 b3 b4 b5 b6 b2 w1'], ['a6', 'a2', 'a7', 'a3', 'a8', 'a1', 'a5', 'a4']));
  assert.deepEqual(edited(step2, { kind: 'swap-tables', a: 1, b: 2 }), seats(['B: b1 b3 b4 b5 b6 b2 w1', 'A: a6 a2 a7 a3 a8 a1 a5 a4']));
});

test('editSeating: every refusal of the section 11 table, in its order', () => {
  const base = edited(E1_SEATS, { kind: 'add-player', playerId: 'w1' });
  const refusals: [SeatingEdit, EditErrorCode][] = [
    [{ kind: 'add-player', playerId: 'a1' }, 'already-in'],
    [{ kind: 'add-player', playerId: 'w1' }, 'already-in'],
    [{ kind: 'remove-player', playerId: 'zz' }, 'unknown-player'],
    [{ kind: 'seat', playerId: 'zz', table: 9 }, 'unknown-player'],
    [{ kind: 'seat', playerId: 'a1', table: 9 }, 'unknown-table'],
    [{ kind: 'seat', playerId: 'w1', table: 3 }, 'unknown-table'],
    [{ kind: 'seat', playerId: 'a1', table: 1 }, 'same-table'],
    [{ kind: 'unseat', playerId: 'zz' }, 'unknown-player'],
    [{ kind: 'unseat', playerId: 'w1' }, 'unknown-player'],
    [{ kind: 'swap', a: 'zz', b: 'zz' }, 'same-player'],
    [{ kind: 'swap', a: 'a1', b: 'a1' }, 'same-player'],
    [{ kind: 'swap', a: 'a1', b: 'zz' }, 'unknown-player'],
    [{ kind: 'swap', a: 'zz', b: 'a1' }, 'unknown-player'],
    [{ kind: 'swap', a: 'a1', b: 'w1' }, 'unknown-player'],
    [{ kind: 'set-cube', table: 9, cubeId: 'Q' }, 'unknown-table'],
    [{ kind: 'set-cube', table: 1, cubeId: 'Q' }, 'unknown-cube'],
    [{ kind: 'set-cube', table: 1, cubeId: 'B' }, 'cube-in-use'],
    [{ kind: 'add-table', cubeId: 'Q' }, 'unknown-cube'],
    [{ kind: 'add-table', cubeId: 'A' }, 'cube-in-use'],
    [{ kind: 'remove-table', table: 9 }, 'unknown-table'],
    [{ kind: 'remove-table', table: 0 }, 'unknown-table'],
    [{ kind: 'swap-tables', a: 1, b: 9 }, 'unknown-table'],
    [{ kind: 'swap-tables', a: 9, b: 1 }, 'unknown-table'],
    [{ kind: 'swap-tables', a: 9, b: 9 }, 'unknown-table'],
    [{ kind: 'swap-tables', a: 1, b: 1 }, 'same-table'],
  ];
  for (const [change, code] of refusals) assert.deepEqual(editSeating(base, change, ['A', 'B', 'C']), { error: code }, JSON.stringify(change));
  // Setting a table to the Cube it has is no change, not a refusal.
  assert.deepEqual(edited(base, { kind: 'set-cube', table: 1, cubeId: 'A' }), base);
});

test('editSeating: each edit does what the section 11 table says', () => {
  const start = seats(['A: a1 a2 a3', 'B: b1 b2', 'C: c1 c2'], ['w1', 'w2']);
  assert.deepEqual(edited(start, { kind: 'add-player', playerId: 'w3' }), seats(['A: a1 a2 a3', 'B: b1 b2', 'C: c1 c2'], ['w1', 'w2', 'w3']));
  assert.deepEqual(edited(start, { kind: 'remove-player', playerId: 'a2' }), seats(['A: a1 a3', 'B: b1 b2', 'C: c1 c2'], ['w1', 'w2']));
  assert.deepEqual(edited(start, { kind: 'remove-player', playerId: 'w1' }), seats(['A: a1 a2 a3', 'B: b1 b2', 'C: c1 c2'], ['w2']));
  assert.deepEqual(edited(start, { kind: 'seat', playerId: 'w2', table: 3 }), seats(['A: a1 a2 a3', 'B: b1 b2', 'C: c1 c2 w2'], ['w1']));
  assert.deepEqual(edited(start, { kind: 'seat', playerId: 'a1', table: 2 }), seats(['A: a2 a3', 'B: b1 b2 a1', 'C: c1 c2'], ['w1', 'w2']));
  assert.deepEqual(edited(start, { kind: 'unseat', playerId: 'b1' }), seats(['A: a1 a2 a3', 'B: b2', 'C: c1 c2'], ['w1', 'w2', 'b1']));
  assert.deepEqual(edited(start, { kind: 'swap', a: 'a2', b: 'c2' }), seats(['A: a1 c2 a3', 'B: b1 b2', 'C: c1 a2'], ['w1', 'w2']));
  assert.deepEqual(edited(start, { kind: 'swap', a: 'a1', b: 'a3' }), seats(['A: a3 a2 a1', 'B: b1 b2', 'C: c1 c2'], ['w1', 'w2']));
  assert.deepEqual(edited(start, { kind: 'set-cube', table: 2, cubeId: 'D' }, 'ABCD'), seats(['A: a1 a2 a3', 'D: b1 b2', 'C: c1 c2'], ['w1', 'w2']));
  assert.deepEqual(edited(start, { kind: 'add-table', cubeId: 'D' }, 'ABCD'), seats(['A: a1 a2 a3', 'B: b1 b2', 'C: c1 c2', 'D: '], ['w1', 'w2']));
  assert.deepEqual(edited(start, { kind: 'remove-table', table: 1 }), seats(['B: b1 b2', 'C: c1 c2'], ['w1', 'w2', 'a1', 'a2', 'a3']));
  assert.deepEqual(edited(start, { kind: 'swap-tables', a: 3, b: 1 }), seats(['C: c1 c2', 'B: b1 b2', 'A: a1 a2 a3'], ['w1', 'w2']));
});

test('editSeating: tables come back numbered 1 to T, the seating given never changes, and nothing is shared with it', () => {
  // Numbers as given find the tables; the result is numbered by position.
  const odd: Seating = deepFreeze({
    tables: [
      { table: 3, cubeId: 'A', seats: ['a1', 'a2'] },
      { table: 7, cubeId: 'B', seats: ['b1'] },
    ],
    unseated: ['w1'],
  });
  assert.deepEqual(edited(odd, { kind: 'seat', playerId: 'w1', table: 7 }), seats(['A: a1 a2', 'B: b1 w1']));
  assert.deepEqual(editSeating(odd, { kind: 'seat', playerId: 'w1', table: 2 }, ['A', 'B']), { error: 'unknown-table' });
  const kinds = ['add-player', 'remove-player', 'seat', 'unseat', 'swap', 'set-cube', 'add-table', 'remove-table', 'swap-tables'] as const;
  for (let seed = 1; seed <= 300; seed += 1) {
    const rnd = seeded(seed);
    const pool = Array.from({ length: 10 }, (_, i) => `p${i + 1}`);
    const tableCount = rnd.int(0, 4);
    const seating: Seating = {
      tables: Array.from({ length: tableCount }, (_, i) => ({
        table: rnd.next() < 0.9 ? i + 1 : rnd.int(0, 9),
        cubeId: rnd.pick(['A', 'B', 'C', 'D', 'E']),
        seats: Array.from({ length: rnd.int(0, 4) }, () => rnd.pick(pool)),
      })),
      unseated: Array.from({ length: rnd.int(0, 3) }, () => rnd.pick(pool)),
    };
    const kind = rnd.pick(kinds);
    const someoneId = rnd.pick([...pool, 'zz']);
    const number = rnd.int(0, tableCount + 1);
    const cube = rnd.pick(['A', 'B', 'C', 'D', 'Q']);
    const change: SeatingEdit =
      kind === 'add-player' || kind === 'remove-player' || kind === 'unseat'
        ? { kind, playerId: someoneId }
        : kind === 'seat'
          ? { kind, playerId: someoneId, table: number }
          : kind === 'swap'
            ? { kind, a: someoneId, b: rnd.pick(pool) }
            : kind === 'set-cube'
              ? { kind, table: number, cubeId: cube }
              : kind === 'add-table'
                ? { kind, cubeId: cube }
                : kind === 'remove-table'
                  ? { kind, table: number }
                  : { kind, a: number, b: rnd.int(0, tableCount + 1) };
    const before = JSON.stringify(seating);
    const out = editSeating(deepFreeze(seating), change, ['A', 'B', 'C', 'D', 'E']);
    assert.equal(JSON.stringify(seating), before, `seed ${seed}: input changed`);
    const got = outcome(out);
    if (typeof got === 'string') {
      assert.ok(EDIT_CODES.includes(got), `seed ${seed}: ${got}`);
    } else {
      assert.deepEqual(
        got,
        got.map((_, i) => i + 1),
        `seed ${seed}: numbering`,
      );
      // Fresh arrays: the caller may change the result without touching the frozen input.
      const result = out as Seating;
      assert.ok(!Object.isFrozen(result.unseated) && result.tables.every((table) => !Object.isFrozen(table.seats)), `seed ${seed}: shared arrays`);
    }
  }
});

// ---------- seatingInFlight: players who left, taken out of the plan ----------

test('seatingInFlight: with nobody gone the seating comes back equal, as a copy that shares nothing', () => {
  const out = seatingInFlight(S6, S6_SEATS);
  assert.deepEqual(out, S6_SEATS);
  assert.notEqual(out, S6_SEATS);
  assert.notEqual(out.tables, S6_SEATS.tables);
  assert.notEqual(out.tables[0].seats, S6_SEATS.tables[0].seats);
  assert.notEqual(out.unseated, S6_SEATS.unseated);
  // A walk-up who joined after the plan is in the input and not in the seating: the helper adds nobody.
  assert.deepEqual(seatingInFlight({ ...S6, players: [...S6.players, player('w1', null)] }, S6_SEATS), S6_SEATS);
  // Unseated players who are still in the flight stay unseated.
  const waiting = deepFreeze(seats(['A: a1 a2 a3', 'B: b1 b2'], ['a4', 'b3']));
  assert.deepEqual(seatingInFlight(S6, waiting), waiting);
});

test('seatingInFlight: a seated leaver, an unseated leaver and several at once are taken out; nobody else moves and tables keep their Cubes', () => {
  const less = (...ids: string[]): StageInput => ({ ...S6, players: S6.players.filter((p) => !ids.includes(p.id)) });
  // A seated player left: the seats behind them close up, in order.
  assert.deepEqual(seatingInFlight(less('a3'), S6_SEATS), seats(['A: a2 Pia a1 a9 a5 a4 a10', 'B: a6 b1 b3 a7 a8 b4 b5 b2']));
  // An unseated player left.
  const waiting = deepFreeze(seats(['A: a1 a2 a3', 'B: b1 b2'], ['a4', 'b3']));
  assert.deepEqual(seatingInFlight(less('b3'), waiting), seats(['A: a1 a2 a3', 'B: b1 b2'], ['a4']));
  // Several at once, seated and not, at both tables.
  assert.deepEqual(seatingInFlight(less('a1', 'b1', 'a4', 'b2'), waiting), seats(['A: a2 a3', 'B: '], ['b3']));
  // Everyone left: the tables stay, empty, with their Cubes, so the review can say what blocks the plan.
  assert.deepEqual(seatingInFlight({ ...S6, players: [] }, waiting), seats(['A: ', 'B: ']));
  // The same seating as taking each leaver out with the remove-player edit, which is what fire did before this helper.
  let byEdit: Seating = S6_SEATS;
  for (const id of ['Pia', 'a10', 'b4']) byEdit = edited(byEdit, { kind: 'remove-player', playerId: id });
  assert.deepEqual(seatingInFlight(less('Pia', 'a10', 'b4'), S6_SEATS), byEdit);
  // What fire checks: the plan less the leaver has no unknown-player block.
  const fired = check(less('a3'), seatingInFlight(less('a3'), S6_SEATS), S6_STAGED);
  assert.deepEqual(fired.blocks.map((block) => block.code).filter((code) => code === 'unknown-player'), []);
  assert.equal(fired.rows.some((row) => row.playerId === 'a3'), false);
});

test('seatingInFlight: never throws and never changes what it is given, whatever ids or shapes come in', () => {
  const snapshot = JSON.stringify([S6, S6_SEATS]);
  seatingInFlight(S6, S6_SEATS);
  assert.equal(JSON.stringify([S6, S6_SEATS]), snapshot);
  // Ids the input does not know, the same id twice, and an id at two tables: each is taken out wherever it sits.
  const odd = deepFreeze<Seating>({
    tables: [
      { table: 1, cubeId: 'A', seats: ['a1', 'zz', 'zz', 'a2'] },
      { table: 2, cubeId: 'Q', seats: ['zz', 'b1', ''] },
    ],
    unseated: ['yy', 'a3', 'yy'],
  });
  const out = seatingInFlight(S6, odd);
  const left = [...out.tables.flatMap((table) => table.seats), ...out.unseated];
  assert.deepEqual([...left].sort(byText), ['a1', 'a2', 'a3', 'b1']);
  assert.deepEqual(out.tables.map((table) => table.cubeId), ['A', 'Q'], 'a Cube not on offer is left for checkStaging to block');
  // Broken inputs, as a stored value or a page bug might hand over: an answer, never a throw.
  const broken: unknown[] = [null, undefined, {}, { players: null, cubes: null }, { players: [null, {}], cubes: [null] }, 7, 'x'];
  const seatings: unknown[] = [null, undefined, {}, { tables: null, unseated: null }, { tables: [null, 'x'], unseated: [] }, { tables: [{ table: 1, cubeId: 'A', seats: null }], unseated: 'x' }, S6_SEATS];
  for (const input of broken) {
    for (const seating of seatings) {
      const answer = seatingInFlight(input as StageInput, seating as Seating);
      assert.ok(Array.isArray(answer.tables) && Array.isArray(answer.unseated), JSON.stringify([input, seating]));
    }
  }
  for (const seating of seatings) assert.doesNotThrow(() => seatingInFlight(S6, seating as Seating));
  // A 120-player plan with everyone gone still ends.
  const crowd = seats([`A: ${Array.from({ length: 60 }, (_, i) => `x${i}`).join(' ')}`, `B: ${Array.from({ length: 60 }, (_, i) => `y${i}`).join(' ')}`]);
  assert.deepEqual(seatingInFlight(S6, crowd), seats(['A: ', 'B: ']));
});

test('editSeating: an edit of a kind it does not know is refused, never thrown', () => {
  const strange = { kind: 'paint', table: 1 } as unknown as SeatingEdit;
  assert.deepEqual(editSeating(E1_SEATS, strange, ['A', 'B', 'C']), { error: 'unknown-table' });
});

// ---------- refusals and inputs ----------

test('every tool that reads the input answers its readNight refusal (R7, and a lock on a player not in the flight)', () => {
  const r7: StageInput = { ...S6, seed: -1 };
  const ghostLock: StageInput = { ...S6, locks: [lock('Zed', 'A')] };
  for (const [input, code] of [
    [r7, 'bad-seed'],
    [ghostLock, 'unknown-player'],
  ] as const) {
    assert.deepEqual(checkStaging(input, S6_SEATS, S6_STAGED), { error: code });
    assert.deepEqual(checkStaging(input, S6_SEATS, null), { error: code });
    assert.deepEqual(checkMove(input, S6_SEATS, 'a6', 1), { error: code });
    assert.deepEqual(moveOptions(input, S6_SEATS, 'a6'), { error: code });
    assert.deepEqual(potentialSwaps(input, S6_SEATS, 'a6'), { error: code });
    assert.deepEqual(potentialAdds(input, S6_SEATS, 1), { error: code });
  }
});

test('no tool changes its input: frozen inputs, seatings and stagings go through every tool, and results share nothing with them', () => {
  const snapshot = JSON.stringify([S6B, S6_SEATS, S6_STAGED, E2_CHANGED, E2_SEATS, E2_STAGED]);
  for (const [input, seating, stagedResult] of [
    [S6B, S6_SEATS, S6_STAGED],
    [E2_CHANGED, E2_SEATS, E2_STAGED],
  ] as const) {
    check(input, seating, stagedResult);
    for (const id of ['a6', 'b1', 'b5', 'p1', 'zz']) {
      for (const table of [0, 1, 2, 3]) move(input, seating, id, table);
      options(input, seating, id);
      swaps(input, seating, id);
    }
    for (const table of [1, 2, 3]) adds(input, seating, table);
    diffSeatings(seating, stagedResult.seating);
  }
  assert.equal(JSON.stringify([S6B, S6_SEATS, S6_STAGED, E2_CHANGED, E2_SEATS, E2_STAGED]), snapshot);
  // A kept reason is a copy: its misses can be changed without touching the staging.
  const kept = rowOf(check(S6, S6_SEATS, S6_STAGED), 'a7').reason;
  assert.ok(!Object.isFrozen(kept) && !Object.isFrozen(kept.misses) && !Object.isFrozen(kept.misses[0]));
});

// ---------- ENGINE.md section 22.4 through stageFlight ----------

/** stageFlight on an input it must accept. */
function stage(input: StageInput, label = 'stage'): StageResult {
  const result = stageFlight(input);
  assert.ok(!('error' in result), `${label}: refused with ${JSON.stringify(result)}`);
  return result;
}

/** Names for the words: Cube names from the offer, player names as given (here equal to the ids). */
function namesOf(input: StageInput): Names {
  return {
    cubes: new Map(input.cubes.map((cube): [CubeId, string] => [cube.id, cube.name])),
    players: new Map(input.players.map((p): [string, string] => [p.id, p.name])),
  };
}

/** The player and host sentences for one row, with the facts its staging or check gives. */
function wordsFor(input: StageInput, result: StageResult | StagingCheck, id: string): ReasonText {
  const facts = { tables: result.totals.tables, players: result.totals.players, lineupBy: result.lineupBy };
  return reasonText(rowOf(result, id), namesOf(input), facts);
}

/** What checkMove answers for a blocked move: zeros, the sizes as they stand, and no totals. */
const blockedMove = (blocks: MoveCheck['blocks'], sizesAfter: number[]): MoveCheck => ({
  ok: false,
  blocks,
  warnings: [],
  rankNow: 0,
  rankAfter: 0,
  avoidedAfter: false,
  carryAfter: 0,
  sizesAfter,
  totalsAfter: null,
});

test('section 22.4: stageFlight gives the stagings built by hand above, and each checks clean (S6, S7, S8, S9, E1, E2)', () => {
  const cases: [string, StageInput, StageResult][] = [
    ['S6', S6, S6_STAGED],
    ['S7', S7, S7_STAGED],
    ['S8', S8, S8_STAGED],
    ['S9', S9, S9_STAGED],
    ['E1', E1, E1_STAGED],
    ['E2', E2, E2_STAGED],
  ];
  for (const [label, input, byHand] of cases) {
    const r = stage(input, label);
    assert.deepEqual(r.seating, byHand.seating, label);
    assert.deepEqual(r.rows, byHand.rows, label);
    assert.deepEqual(r.totals, byHand.totals, label);
    assert.equal(r.lineupBy, byHand.lineupBy, label);
    assert.equal(r.inputKey, byHand.inputKey, label);
    // Section 22: every fixture passes its own check with no block and no warning.
    const result = check(input, r.seating, r, label);
    assert.deepEqual([result.blocks, result.warnings, result.lineupBy], [[], [], r.lineupBy], label);
    assert.deepEqual(result.rows, r.rows, label);
    assert.deepEqual(result.totals, r.totals, label);
  }
});

test('section 22.4 on S6: a move, the adds for table 2, b1 seated at table 1 by hand, and the edge outputs', () => {
  const r = stage(S6, 'S6');
  assert.equal(r.inputKey, 448504993);
  assert.deepEqual(move(S6, r.seating, 'a6', 1), {
    ok: true,
    blocks: [],
    warnings: [],
    rankNow: 2,
    rankAfter: 1,
    avoidedAfter: false,
    carryAfter: 0,
    sizesAfter: [9, 7],
    totalsAfter: totals({ players: 16, tables: 2, first: 14, second: 2, fewestAvoided: 0 }),
  });
  assert.deepEqual(
    adds(S6, r.seating, 2).slice(0, 3),
    ['a3', 'a1', 'a2'].map((id) => ({ player: id, from: 1, rankHere: 2, costNow: 1, leavesSmall: false, makesBig: false })),
  );
  // b1 seated at table 1 by hand, then the check against the staging.
  const edited1 = edited(r.seating, { kind: 'seat', playerId: 'b1', table: 1 }, 'AB');
  const moved = check(S6, edited1, r);
  assert.deepEqual([moved.blocks, moved.warnings, moved.lineupBy], [[], [], 'vote']);
  assert.deepEqual(moved.totals, totals({ players: 16, tables: 2, first: 12, second: 4, fewestAvoided: 0 }));
  assert.deepEqual(rowOf(moved, 'b1'), seatRow('b1', 1, 9, 'A', 2, false, 1, why('host-moved', 2, 2)));
  assert.deepEqual(wordsFor(S6, moved, 'b1'), { player: 'The host moved you to Arcana.', host: 'b1 was moved to Arcana by hand.' });
  assert.equal(summaryText(moved.totals), '12 of 16 players got their first choice and 4 their second.');
  // Everyone else keeps the staged reason.
  assert.deepEqual(
    moved.rows.filter((row) => row.playerId !== 'b1').map((row) => [row.playerId, row.reason]),
    r.rows.filter((row) => row.playerId !== 'b1').map((row) => [row.playerId, row.reason]),
  );
  // The edge outputs.
  assert.deepEqual(swaps(S6, r.seating, 'zz'), []);
  assert.deepEqual(adds(S6, r.seating, 3), []);
  assert.deepEqual(move(S6, r.seating, 'zz', 1), blockedMove(['unknown-player'], [8, 8]));
});

test('section 22.4 on S6: a walk-up with no ballot may move to either table, and has no swaps', () => {
  const r = stage(S6, 'S6');
  const withW1 = edited(r.seating, { kind: 'add-player', playerId: 'w1' }, 'AB');
  assert.deepEqual(withW1, { tables: r.seating.tables, unseated: ['w1'] });
  assert.deepEqual(move(S6W, withW1, 'w1', 2), {
    ok: true,
    blocks: [],
    warnings: [],
    rankNow: 0,
    rankAfter: 0,
    avoidedAfter: false,
    carryAfter: 0,
    sizesAfter: [8, 9],
    totalsAfter: totals({ players: 17, tables: 2, first: 13, second: 3, noBallot: 1, fewestAvoided: 0 }),
  });
  assert.deepEqual(options(S6W, withW1, 'w1'), [
    { table: 1, cubeId: 'A', rank: 0, avoided: false, warnings: [] },
    { table: 2, cubeId: 'B', rank: 0, avoided: false, warnings: [] },
  ]);
  assert.deepEqual(swaps(S6W, withW1, 'w1'), []);
  // Seated by hand at table 2, w1 reads host-seated and the staged rows stay.
  const seated = check(S6W, edited(withW1, { kind: 'seat', playerId: 'w1', table: 2 }, 'AB'), r);
  assert.deepEqual([seated.blocks, seated.warnings], [[], []]);
  assert.deepEqual(rowOf(seated, 'w1'), seatRow('w1', 2, 9, 'B', 0, false, 0, why('host-seated', 0, 0)));
  assert.deepEqual(
    seated.rows.filter((row) => row.playerId !== 'w1'),
    r.rows,
  );
});

test('section 22.4, S6b: two ballots change after the staging', () => {
  const r = stage(S6, 'S6');
  assert.equal(r.inputKey, 448504993);
  assert.equal(stage(S6B, 'S6b').inputKey, 2481382253);
  const result = check(S6B, r.seating, r);
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.warnings, [{ code: 'more-avoided', players: ['b1'], tables: [] }]);
  assert.deepEqual(result.totals, totals({ players: 16, tables: 2, first: 13, second: 2, unranked: 1, avoided: 1, fewestAvoided: 0 }));
  assert.equal(result.lineupBy, 'vote');
  // Recomputed, b1 would be forced-avoid; only a staging may say that.
  assert.deepEqual(rowOf(result, 'b1'), seatRow('b1', 2, 2, 'B', 0, true, 1, why('avoided-after-change', 0, 1)));
  // The staged later-choice no longer matches a6's ballot.
  assert.deepEqual(rowOf(result, 'a6'), seatRow('a6', 2, 1, 'B', 1, false, 0, why('first-choice', 1, 2)));
  // a7's ballot is unchanged, so the staged reason stays.
  assert.deepEqual(rowOf(result, 'a7'), seatRow('a7', 2, 4, 'B', 2, false, 1, why('later-choice', 2, 2, [full('A', 1, 'draw', 11, 8)])));
  const options1 = swaps(S6B, r.seating, 'b1');
  assert.equal(options1.length, 8);
  assert.deepEqual(
    options1.slice(0, 3),
    ['Pia', 'a1', 'a10'].map((id) => ({ with: id, table: 1, myRankThere: 1, theirRankHere: 2, myGain: 3, theirGain: -1 })),
  );
  // b1's own ballot changed, so even a staging with the changed input's key would not keep a forced-avoid for b1.
  assert.deepEqual(rowOf(check(S6B, r.seating, { ...r, inputKey: 2481382253 }), 'b1').reason, why('avoided-after-change', 0, 1));
  // Section 22.3, with the check's facts.
  assert.equal(summaryText(result.totals), '13 of 16 players got their first choice, 2 their second and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid.');
  assert.deepEqual(wordsFor(S6B, result, 'b1'), {
    player: 'You are at Bramble, a Cube you marked to avoid. The seat plan was made before the latest changes.',
    host: 'b1 is at Bramble, a Cube b1 marked to avoid. The seat plan was made before the latest changes.',
  });
});

test("section 22.4: S9's fix tools for a1, and S7's locked Gus", () => {
  const r = stage(S9, 'S9');
  assert.deepEqual(rowOf(r, 'a1').reason.code, 'forced-avoid');
  // a1 sits on a Cube they marked, and on a staging no swap can free them.
  assert.deepEqual(swaps(S9, r.seating, 'a1'), []);
  assert.deepEqual(swaps(S9, r.seating, 'a4'), []);
  // moveOptions still lists their tables.
  assert.deepEqual(options(S9, r.seating, 'a1'), [
    { table: 1, cubeId: 'A', rank: 1, avoided: false, warnings: ['table-small'] },
    { table: 2, cubeId: 'B', rank: 0, avoided: true, warnings: ['avoided', 'table-small'] },
  ]);
  const r7 = stage(S7, 'S7');
  assert.equal(rowOf(r7, 'Gus').reason.code, 'locked');
  assert.deepEqual(swaps(S7, r7.seating, 'Gus'), []);
  // The featured player has no swaps either, and neither is anyone's partner.
  assert.deepEqual(swaps(S7, r7.seating, 'Fay'), []);
  for (const row of r7.rows) assert.ok(swaps(S7, r7.seating, row.playerId).every((option) => option.with !== 'Gus' && option.with !== 'Fay'), row.playerId);
});

test('section 22.4, E1: edits steps 1 to 7 on the staging', () => {
  const r = stage(E1, 'E1');
  assert.deepEqual(r.seating, seats(['A: a6 a2 a7 a3 a8 a1 a5 a4', 'B: b1 b3 b4 b5 b6 b2']));
  const cubes = 'ABC';
  // 1. A walk-up joins the unseated.
  const step1 = edited(r.seating, { kind: 'add-player', playerId: 'w1' }, cubes);
  assert.deepEqual(step1, { tables: r.seating.tables, unseated: ['w1'] });
  // 2. Seated at the end of table 2.
  const step2 = edited(step1, { kind: 'seat', playerId: 'w1', table: 2 }, cubes);
  assert.deepEqual(step2, seats(['A: a6 a2 a7 a3 a8 a1 a5 a4', 'B: b1 b3 b4 b5 b6 b2 w1']));
  // 3. Table 1 cannot take Bramble while table 2 has it.
  assert.deepEqual(editSeating(step2, { kind: 'set-cube', table: 1, cubeId: 'B' }, cubes.split('')), { error: 'cube-in-use' });
  // 4. Without table 1, its players join the unseated in seat order and Bramble becomes table 1.
  assert.deepEqual(edited(step2, { kind: 'remove-table', table: 1 }, cubes), seats(['B: b1 b3 b4 b5 b6 b2 w1'], ['a6', 'a2', 'a7', 'a3', 'a8', 'a1', 'a5', 'a4']));
  // 5. The two tables trade places.
  assert.deepEqual(edited(step2, { kind: 'swap-tables', a: 1, b: 2 }, cubes), seats(['B: b1 b3 b4 b5 b6 b2 w1', 'A: a6 a2 a7 a3 a8 a1 a5 a4']));
  // 6. The check with w1 in the input: w1 was seated by hand, and the staged rows stay.
  const e1w = deepFreeze<StageInput>({ ...E1, players: [...E1.players, player('w1', null)] });
  const six = check(e1w, step2, r);
  assert.deepEqual([six.blocks, six.warnings, six.lineupBy], [[], [], 'vote']);
  assert.deepEqual(rowOf(six, 'w1'), seatRow('w1', 2, 7, 'B', 0, false, 0, why('host-seated', 0, 0)));
  assert.deepEqual(
    six.rows.filter((row) => row.playerId !== 'w1'),
    r.rows,
  );
  // 7. The only change from the staging: w1, from no table to table 2, Bramble.
  assert.deepEqual(diffSeatings(r.seating, step2), [{ playerId: 'w1', from: null, to: { table: 2, cubeId: 'B' } }]);
});

test('section 22.4, E2: a Cube changed by hand', () => {
  const r = stage(E2, 'E2');
  assert.equal(r.inputKey, 3860172084);
  // The count elects Bramble over the quota, moves its surplus, excludes Cinder and fills Arcana.
  assert.ok(r.count !== null);
  assert.deepEqual([r.count.quota, r.count.elected, r.count.excluded], [8000000, ['B', 'A'], ['C']]);
  assert.deepEqual(
    r.count.stages.map((step) => step.action.kind),
    ['elect', 'surplus', 'exclude', 'fill'],
  );
  assert.equal(r.count.stages[0].totals.find((votes) => votes.cubeId === 'B')?.votes, 11000000);
  assert.deepEqual([r.plan.planned, r.plan.sizes], [
    [8, 8],
    [10, 6],
  ]);
  assert.ok(r.notes.some((n) => n.code === 'sizes-moved-for-avoids'));
  assert.deepEqual(r.seating, E2_SEATS);
  assert.equal(r.lineupBy, 'vote');
  assert.deepEqual(rowOf(r, 'p1'), seatRow('p1', 2, 1, 'A', 2, false, 0, E2_P1));
  assert.deepEqual(rowOf(r, 'b5'), seatRow('b5', 2, 6, 'A', 0, true, 1, E2_B5));

  const toC = edited(r.seating, { kind: 'set-cube', table: 1, cubeId: 'C' });
  const result = check(E2, toC, r);
  assert.deepEqual([result.blocks, result.warnings], [[], []]);
  assert.deepEqual(result.totals, totals({ players: 16, tables: 2, first: 4, second: 1, unranked: 11, avoided: 1, fewestAvoided: 1 }));
  // The tables no longer hold the staging's Cubes.
  assert.equal(result.lineupBy, 'host');
  // Code and rank match p1's staged reason, but its miss said Cinder did not run, and Cinder now runs.
  assert.deepEqual(rowOf(result, 'p1'), seatRow('p1', 2, 1, 'A', 2, false, 1, why('later-choice', 2, 2)));
  assert.equal(wordsFor(E2, result, 'p1').player, 'You got your second choice, Arcana.');
  // Recomputed, b5 would be forced-avoid again, but the staged claim was made for Bramble and Arcana.
  assert.deepEqual(rowOf(result, 'b5'), seatRow('b5', 2, 6, 'A', 0, true, 1, why('avoided-after-change', 0, 1)));
  assert.equal(wordsFor(E2, result, 'b5').player, 'You are at Arcana, a Cube you marked to avoid. The seat plan was made before the latest changes.');
});

test("section 22.4, E2: another player's ballot changes, and then a change that cleans away", () => {
  const r = stage(E2, 'E2');
  assert.equal(stage(E2_CHANGED, 'E2 changed').inputKey, 1752311106);
  const result = check(E2_CHANGED, r.seating, r);
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.warnings, [{ code: 'more-avoided', players: ['b5'], tables: [] }]);
  assert.deepEqual(result.totals, totals({ players: 16, tables: 2, first: 14, second: 1, unranked: 1, avoided: 1, fewestAvoided: 0 }));
  // The tables hold the staging's Cubes.
  assert.equal(result.lineupBy, 'vote');
  // b5's ballot and Cube are as staged, but the input key differs: b1 and b5 could now trade seats.
  assert.deepEqual(rowOf(result, 'b5'), seatRow('b5', 2, 6, 'A', 0, true, 1, why('avoided-after-change', 0, 1)));
  assert.equal(wordsFor(E2_CHANGED, result, 'b5').player, 'You are at Arcana, a Cube you marked to avoid. The seat plan was made before the latest changes.');
  assert.deepEqual(rowOf(result, 'b1'), seatRow('b1', 1, 9, 'B', 1, false, 0, why('first-choice', 1, 1)));
  assert.deepEqual(rowOf(result, 'p1').reason, E2_P1);
  assert.deepEqual(swaps(E2_CHANGED, r.seating, 'b5'), [{ with: 'b1', table: 1, myRankThere: 1, theirRankHere: 0, myGain: 4, theirGain: -3 }]);
  assert.deepEqual(swaps(E2, r.seating, 'b5'), []);
  // b1 also ranks an id not on offer and marks Arcana twice: cleaning removes both, so the key and the rows stay.
  const noisy = withPlayer(E2, 'b1', { ...player('b1', null), ballot: { ranking: ['B', 'Zed'], avoid: ['A', 'A'] } });
  assert.equal(stage(noisy, 'E2 noisy').inputKey, 3860172084);
  const again = check(noisy, r.seating, r);
  assert.deepEqual([again.blocks, again.warnings, again.lineupBy], [[], [], 'vote']);
  assert.deepEqual(again.rows, r.rows);
  assert.deepEqual(rowOf(again, 'b5').reason, why('forced-avoid', 0, 1, [full('B', 1, 'draw', 11, 10)], 16));
});
