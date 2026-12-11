// Tests for reading a night in the Cube drafts engine (src/lib/drafts/night.ts): every refusal of
// ENGINE.md section 4 in its check order with R1 to R7, the plan and its notes, ballot cleaning and
// avoid notes, carry, votes per Cube, totals, the input key, and the messages. Fixture inputs and expected
// values come from ENGINE.md section 22 (the input key texts and keys from section 10); random cases are
// seeded and name their seed.
// Spec: docs/drafts/ENGINE.md sections 4, 7, 8, 9, 10 and 22.
// Run: node --test tests/drafts/night.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as nightModule from '../../src/lib/drafts/night.ts';
import { carryFor, cubeVotes, inputKey, readNight, STAGE_LIMITS, STAGE_MESSAGES, stagingTotals } from '../../src/lib/drafts/night.ts';
import { defaultPodCount, planSizes, sizeBounds } from '../../src/lib/drafts/plan.ts';
import { drawNumber, hash32, seeded } from '../../src/lib/drafts/random.ts';
import type {
  CarryForFn,
  CubeId,
  CubeOffer,
  CubeVotesFn,
  FlightPlayer,
  InputKeyFn,
  Lock,
  Night,
  NightPlayer,
  PlanRule,
  ReadNightFn,
  SeatRow,
  SeededRandom,
  StageErrorCode,
  StageInput,
  StageNote,
  StageNoteCode,
  StagingTotals,
  StagingTotalsFn,
} from '../../src/lib/drafts/types.ts';

// ---------- helpers ----------

const MAX_SEED = 4_294_967_295;
/** En and em dashes, built from their code points so this file holds neither. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const NAMES: Record<string, string> = { A: 'Arcana', B: 'Bramble', C: 'Cinder', D: 'Drift', L: 'Lantern', T: 'Thicket' };

/** Cubes on offer from letters: 'AB' is Arcana and Bramble. */
const offer = (ids: string): CubeOffer[] => ids.split('').map((id) => ({ id, name: NAMES[id] ?? id }));

/** One player. ranking 'A>B' ranks A then B, '' ranks nothing, null sends no ballot; avoid 'BC' marks B and C. */
function player(id: string, ranking: string | null, avoid = '', priority = 0): FlightPlayer {
  const ballot = ranking === null ? null : { ranking: ranking === '' ? [] : ranking.split('>'), avoid: avoid.split('') };
  return { id, name: id, ballot, priority };
}

/** count players named prefix1, prefix2 and on, with the same ballot. */
const many = (prefix: string, count: number, ranking: string | null, avoid = '', priority = 0): FlightPlayer[] =>
  Array.from({ length: count }, (_, i) => player(`${prefix}${i + 1}`, ranking, avoid, priority));

const lock = (playerId: string, cubeId: CubeId): Lock => ({ playerId, cubeId });

const note = (code: StageNoteCode, hostOnly: boolean, players: string[] = [], cubes: CubeId[] = [], counts: number[] = []): StageNote => ({
  code,
  hostOnly,
  players,
  cubes,
  counts,
});

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** readNight on an input it must accept; label names the case or seed. */
function read(input: StageInput, label = 'fixture'): Night {
  const night = readNight(input);
  assert.ok(!('error' in night), `${label}: refused with ${JSON.stringify(night)}`);
  return night;
}

function someone(night: Night, id: string): NightPlayer {
  const found = night.players.find((p) => p.id === id);
  assert.ok(found, `no player ${id}`);
  return found;
}

/** A seat row for a player at a Cube, with rank and avoided worked out from the cleaned ballot. */
function rowFor(p: NightPlayer, table: number, cubeId: CubeId, seat = 1): SeatRow {
  const rank = p.ranking.indexOf(cubeId) + 1;
  return {
    playerId: p.id,
    table,
    seat,
    cubeId,
    rank,
    avoided: p.avoid.includes(cubeId),
    carry: 0,
    reason: { code: 'host-seated', rank, ranked: p.ranking.length, misses: [], line: null },
  };
}

const rowAt = (night: Night, id: string, table: number, cubeId: CubeId, seat = 1): SeatRow => rowFor(someone(night, id), table, cubeId, seat);

function shuffle<T>(r: SeededRandom, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = r.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A random night as ENGINE.md section 23 describes, sometimes with a host count or lineup that may be refused. */
function randomInput(r: SeededRandom): StageInput {
  const cubes = offer('ABCDEF'.slice(0, r.int(1, 6)));
  const ids = cubes.map((cube) => cube.id);
  const players: FlightPlayer[] = [];
  const count = r.int(2, 40);
  for (let i = 1; i <= count; i += 1) {
    const id = `p${i}`;
    if (r.int(1, 12) === 1) {
      players.push({ id, name: id, ballot: null, priority: 0 });
      continue;
    }
    const order = shuffle(r, ids);
    const ranking = order.slice(0, r.int(0, ids.length));
    const rest = order.slice(ranking.length);
    // Now and then a player marks every Cube, which sets the marks aside.
    const avoid = r.int(1, 15) === 1 ? shuffle(r, ids) : rest.slice(0, r.int(0, Math.min(2, rest.length)));
    players.push({ id, name: id, ballot: { ranking, avoid }, priority: r.int(1, 5) === 1 ? r.int(1, 3) : 0 });
  }
  const input: StageInput = { seed: r.int(0, MAX_SEED), cubes, players: shuffle(r, players) };
  if (r.int(1, 5) === 1) input.locks = [lock(r.pick(players).id, r.pick(ids))];
  if (r.int(1, 10) === 1) input.featured = lock(r.pick(players).id, r.pick(ids));
  const host = r.int(1, 12);
  if (host === 1) input.podCount = r.int(1, 4);
  if (host === 2) input.lineup = shuffle(r, ids).slice(0, r.int(1, ids.length));
  return input;
}

type RandomNight = { seed: number; r: SeededRandom; night: Night };

/**
 * The random nights readNight accepts among seeds 1 to count, each with its seed and its generator for
 * more draws. Narrowing here, outside the asserting loops, also keeps tsc from going in circles.
 */
function randomNights(count: number): RandomNight[] {
  const out: RandomNight[] = [];
  for (let seed = 1; seed <= count; seed += 1) {
    const r = seeded(seed);
    const night = readNight(randomInput(r));
    if (!('error' in night)) out.push({ seed, r, night });
  }
  return out;
}

// ---------- fixtures (ENGINE.md section 22) ----------

const BASE: StageInput = { seed: 1, cubes: offer('AB'), players: many('p', 8, 'A>B') };
const S1: StageInput = { seed: 7, cubes: offer('AB'), players: [...many('a', 9, 'A', 'B'), ...many('b', 7, 'B>A')] };
const S2: StageInput = { seed: 11, cubes: offer('ABC'), players: [...many('a', 11, 'A>C', 'B'), ...many('b', 5, 'B>A>C')] };
const S3: StageInput = { seed: 3, cubes: offer('ABC'), players: [...many('a', 12, 'A', 'B'), player('Xan', 'B', 'AC'), ...many('n', 3, null)] };
const S4: StageInput = { seed: 4, cubes: offer('AB'), players: [...many('a', 3, 'A>B'), ...many('b', 3, 'B', 'A')] };
const S5: StageInput = { seed: 5, cubes: offer('ABC'), players: [...many('a', 7, 'A>B>C'), player('Xan', 'C', 'AB')] };
const S6: StageInput = { seed: 6, cubes: offer('AB'), players: [player('Pia', 'A>B', '', 1), ...many('a', 10, 'A>B'), ...many('b', 5, 'B>A')] };
const S7: StageInput = {
  seed: 8,
  cubes: offer('ABC'),
  players: [player('Fay', 'A>B'), player('Gus', 'A', 'B'), ...many('p', 6, 'A>B>C'), ...many('q', 6, 'B>A')],
  featured: lock('Fay', 'C'),
  locks: [lock('Gus', 'B')],
};
const S8: StageInput = { seed: 9, cubes: offer('AB'), players: [player('Ada', 'B>A'), player('Bo', 'A'), player('Cy', 'B')] };
const S9: StageInput = { seed: 20, cubes: offer('ABC'), players: [...many('a', 10, 'A', 'BC'), ...many('b', 10, 'B>C')] };
const S10: StageInput = { seed: 14, cubes: offer('AB'), players: [...many('a', 7, 'A'), ...many('b', 7, 'B')] };
const S11: StageInput = { seed: 21, cubes: offer('ABC'), players: many('n', 8, null) };
const S12: StageInput = {
  seed: 12,
  cubes: offer('LT'),
  players: [...['Ana', 'Ben', 'Dov', 'Fox', 'Gil'].map((id) => player(id, 'L>T')), player('Cal', 'L'), player('Eve', 'L'), player('Hal', 'T', 'L')],
};
const S13: StageInput = { seed: 13, cubes: offer('ABC'), players: [...many('a', 6, 'A>B'), player('Zed', 'C>A'), player('Yan', 'B>A')] };
const S14: StageInput = { seed: 15, cubes: offer('AB'), players: [player('Ana', 'A'), player('Ben', 'A'), player('Cal', 'B'), player('Dov', 'B')] };
const S15: StageInput = { seed: 2, cubes: offer('AB'), players: [player('Mia', '', 'A'), player('Ned', '', 'B'), ...many('n', 4, null)] };
const S16: StageInput = { seed: 4, cubes: offer('AB'), players: [...many('a', 3, 'A>B'), ...many('b', 3, 'B'), player('c1', '', 'A'), player('c2', '', 'B')] };
const S17: StageInput = { seed: 5, cubes: offer('AB'), players: [...many('a', 6, 'A', 'B'), ...many('b', 10, 'A>B')] };
const S18: StageInput = {
  seed: 1657622685,
  cubes: offer('ABCDEF'),
  players: [
    player('p01', 'F>D>B', 'E'),
    player('p02', 'D>B>F', 'E'),
    player('p03', 'C', 'FB'),
    player('p04', 'D>C>F', '', 1),
    player('p05', null),
    player('p06', 'A>B>E>F'),
    player('p07', 'D>C>F>B>A>E'),
    player('p08', 'A>E>D>B>C', 'F'),
    player('p09', '', 'B'),
    player('p10', 'C>D>A>F>E', 'B'),
    player('p11', null),
    player('p12', 'B>D>E', 'CF', 3),
    player('p13', 'D', 'FE'),
    player('p14', null),
    player('p15', 'C>E', 'AB', 3),
    player('p16', 'D>F>B>A>E>C'),
    player('p17', 'A>E>B>D>C'),
    player('p18', 'E>D'),
    player('p19', ''),
    player('p20', 'F>B', 'EA'),
    player('p21', 'C>D>B>A>E', 'F'),
    player('p22', 'A>E>B', 'FD'),
    player('p23', 'C>B>F', 'E'),
    player('p24', '', 'D', 3),
    player('p25', 'F>A>B>D>E>C'),
    player('p26', 'B>A', '', 3),
    player('p27', 'E>C', 'FB'),
    player('p28', 'B', 'D'),
    player('p29', 'A>F>C>D>E'),
    player('p30', '', 'C'),
  ],
};

const CODES: StageErrorCode[] = [
  'bad-seed',
  'no-cubes',
  'too-many-cubes',
  'duplicate-cube',
  'too-few-players',
  'too-many-players',
  'duplicate-player',
  'unknown-player',
  'unknown-cube',
  'lock-conflict',
  'empty-lineup',
  'bad-pod-count',
  'too-few-cubes',
  'pods-lineup-mismatch',
  'lock-outside-lineup',
  'locks-need-pods',
  'pods-too-small',
  'locks-overfill',
];

// ---------- exports and messages ----------

test('night: exports exactly the names of ENGINE.md section 3, with their signatures', () => {
  assert.deepEqual(Object.keys(nightModule).sort(), ['STAGE_LIMITS', 'STAGE_MESSAGES', 'carryFor', 'cubeVotes', 'inputKey', 'readNight', 'stagingTotals']);
  const typed: { readNight: ReadNightFn; carryFor: CarryForFn; cubeVotes: CubeVotesFn; stagingTotals: StagingTotalsFn; inputKey: InputKeyFn } = nightModule;
  for (const fn of [typed.readNight, typed.carryFor, typed.cubeVotes, typed.stagingTotals, typed.inputKey]) assert.equal(typeof fn, 'function');
});

test('STAGE_LIMITS and STAGE_MESSAGES: the section 3 values, one plain sentence for every code', () => {
  assert.deepEqual(STAGE_LIMITS, { minPlayers: 2, maxPlayers: 120, maxCubes: 12, priorityCap: 3 });
  assert.deepEqual(Object.keys(STAGE_MESSAGES), CODES);
  assert.deepEqual(STAGE_MESSAGES, {
    'bad-seed': 'The flight seed must be a whole number from 0 to 4294967295.',
    'no-cubes': 'Offer at least one Cube.',
    'too-many-cubes': 'Offer at most 12 Cubes.',
    'duplicate-cube': 'A Cube is listed twice.',
    'too-few-players': 'A flight needs at least 2 players.',
    'too-many-players': 'A flight holds at most 120 players.',
    'duplicate-player': 'A player is listed twice.',
    'unknown-player': 'A lock or the featured seat names a player who is not in this flight.',
    'unknown-cube': 'A lock, the featured seat, or the lineup names a Cube that is not on offer.',
    'lock-conflict': 'A player is locked to two different Cubes.',
    'empty-lineup': 'A lineup needs at least one Cube.',
    'bad-pod-count': 'The number of tables must be a whole number of at least 1.',
    'too-few-cubes': 'Each table needs its own Cube. Offer more Cubes or choose fewer tables.',
    'pods-lineup-mismatch': 'The number of tables and the lineup do not match.',
    'lock-outside-lineup': "A locked player's Cube is not in the lineup.",
    'locks-need-pods': 'The locks name more Cubes than there are tables.',
    'pods-too-small': 'Each table needs at least 2 players. Choose fewer tables.',
    'locks-overfill': 'Too many players are locked to one Cube for these table sizes.',
  });
  // The dash check itself works.
  assert.match(`a${String.fromCharCode(0x2013)}b`, DASHES);
  assert.match(`a${String.fromCharCode(0x2014)}b`, DASHES);
  for (const [code, message] of Object.entries(STAGE_MESSAGES)) {
    assert.doesNotMatch(message, DASHES, code);
    assert.doesNotMatch(message, /\bcubes?\b/, code);
    assert.match(message, /^[A-Z][^]*\.$/, code);
  }
});

// ---------- refusals ----------

test('readNight: the refusals R1 to R7 of ENGINE.md section 22.2', () => {
  const cases: [string, StageInput, StageErrorCode][] = [
    ['R1', { ...BASE, podCount: 2.5 }, 'bad-pod-count'],
    ['R2', { ...BASE, podCount: 3 }, 'too-few-cubes'],
    ['R3', { ...BASE, lineup: ['A'], locks: [lock('p1', 'B')] }, 'lock-outside-lineup'],
    ['R4', { ...BASE, locks: [lock('p1', 'A'), lock('p2', 'B')] }, 'locks-need-pods'],
    ['R5', { ...BASE, cubes: offer('ABCDL'), podCount: 5 }, 'pods-too-small'],
    ['R6', { seed: 1, cubes: offer('AB'), players: many('p', 12, 'A>B'), podCount: 2, locks: many('p', 8, 'A').map((p) => lock(p.id, 'A')) }, 'locks-overfill'],
    ['R7', { ...BASE, seed: -1 }, 'bad-seed'],
  ];
  for (const [name, input, error] of cases) assert.deepEqual(readNight(input), { error }, name);
  read(BASE);
});

test('readNight: refusals come in the check order of ENGINE.md section 4', () => {
  const cases: [string, StageInput, StageErrorCode][] = [
    // 1. The seed.
    ['a bad seed before an empty offer and no players', { seed: 1.5, cubes: [], players: [] }, 'bad-seed'],
    // 2. The offer.
    ['no Cubes before too few players', { seed: 1, cubes: [], players: [] }, 'no-cubes'],
    ['too many Cubes before a repeated Cube', { ...BASE, cubes: offer('ABCDEFGHIJKLA') }, 'too-many-cubes'],
    ['a repeated Cube before too few players', { seed: 1, cubes: offer('AA'), players: [] }, 'duplicate-cube'],
    // 3. The players.
    ['too few players before the locks', { ...BASE, players: [player('p1', 'A')], locks: [lock('zz', 'A')] }, 'too-few-players'],
    ['too many players before a repeated player', { ...BASE, players: [...many('p', 120, 'A'), player('p1', 'B')] }, 'too-many-players'],
    ['a repeated player before the locks', { ...BASE, players: [...BASE.players, player('p1', 'B')], locks: [lock('zz', 'A')] }, 'duplicate-player'],
    // 4. The featured seat, then each lock in order.
    ['the featured seat before the locks', { ...BASE, featured: lock('p1', 'Z'), locks: [lock('zz', 'A')] }, 'unknown-cube'],
    ['a featured player who is not in the flight', { ...BASE, featured: lock('zz', 'A') }, 'unknown-player'],
    ['an unknown player before an unknown Cube in one lock', { ...BASE, locks: [lock('zz', 'Z')] }, 'unknown-player'],
    ['the first lock before the second', { ...BASE, locks: [lock('p1', 'Z'), lock('zz', 'A')] }, 'unknown-cube'],
    ['the first lock before the second, the other way', { ...BASE, locks: [lock('zz', 'A'), lock('p1', 'Z')] }, 'unknown-player'],
    ['a player locked to two Cubes', { ...BASE, locks: [lock('p1', 'A'), lock('p1', 'B')] }, 'lock-conflict'],
    ['the featured seat counts as a lock', { ...BASE, featured: lock('p1', 'A'), locks: [lock('p1', 'B')] }, 'lock-conflict'],
    ['a lock conflict before an empty lineup', { ...BASE, locks: [lock('p1', 'A'), lock('p1', 'B')], lineup: [] }, 'lock-conflict'],
    ['a lock before the lineup', { ...BASE, locks: [lock('zz', 'A')], lineup: [] }, 'unknown-player'],
    // 5. The host lineup.
    ['an empty lineup before a bad count', { ...BASE, lineup: [], podCount: 2.5 }, 'empty-lineup'],
    ['an unknown lineup Cube before a repeat', { ...BASE, lineup: ['A', 'A', 'Z'] }, 'unknown-cube'],
    ['a repeated lineup Cube', { ...BASE, lineup: ['A', 'A'] }, 'duplicate-cube'],
    ['a repeated lineup Cube before a bad count', { ...BASE, lineup: ['A', 'A'], podCount: 2.5 }, 'duplicate-cube'],
    // 6. The host count.
    ['a bad count before a mismatch', { ...BASE, lineup: ['A'], podCount: 0 }, 'bad-pod-count'],
    ['too few Cubes before a mismatch', { ...BASE, lineup: ['A'], podCount: 3 }, 'too-few-cubes'],
    // 7. Both given.
    ['a count that does not match the lineup', { ...BASE, lineup: ['A'], podCount: 2 }, 'pods-lineup-mismatch'],
    ['a mismatch before a lock outside the lineup', { ...BASE, lineup: ['A'], podCount: 2, locks: [lock('p1', 'B')] }, 'pods-lineup-mismatch'],
    // 8. With the table count decided.
    ['a lock outside the lineup before too many lock Cubes', { ...BASE, lineup: ['A'], locks: [lock('p1', 'B'), lock('p2', 'A')] }, 'lock-outside-lineup'],
    ['the featured Cube outside the lineup', { ...BASE, lineup: ['A'], featured: lock('p1', 'B') }, 'lock-outside-lineup'],
    [
      'too many lock Cubes before tables too small',
      { seed: 1, cubes: offer('ABC'), players: many('p', 3, 'A'), podCount: 2, locks: [lock('p1', 'A'), lock('p2', 'B'), lock('p3', 'C')] },
      'locks-need-pods',
    ],
    [
      'tables too small before an overfill',
      { seed: 1, cubes: offer('AB'), players: many('p', 3, 'A'), podCount: 2, locks: [lock('p1', 'A'), lock('p2', 'A'), lock('p3', 'A')] },
      'pods-too-small',
    ],
    // 9. Overfill, with 2 or more tables: here a Cube holds more locked players than the largest table.
    [
      'thirteen locked to one Cube when a table holds at most 12',
      { seed: 1, cubes: offer('AB'), players: many('p', 24, 'A'), podCount: 2, locks: many('p', 13, 'A').map((p) => lock(p.id, 'A')) },
      'locks-overfill',
    ],
  ];
  for (const [what, input, error] of cases) assert.deepEqual(readNight(input), { error }, what);

  for (const seed of [-1, MAX_SEED + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(readNight({ ...BASE, seed }), { error: 'bad-seed' }, String(seed));
  }
  for (const podCount of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(readNight({ ...BASE, podCount }), { error: 'bad-pod-count' }, String(podCount));
  }
  assert.deepEqual(readNight({ ...BASE, players: [] }), { error: 'too-few-players' });
  assert.deepEqual(readNight({ ...BASE, players: many('p', 121, 'A') }), { error: 'too-many-players' });
  assert.deepEqual(readNight({ ...BASE, cubes: offer('ABCDEFGHIJKLM') }), { error: 'too-many-cubes' });

  const accepted: [string, StageInput][] = [
    ['seed 0', { ...BASE, seed: 0 }],
    ['the largest seed', { ...BASE, seed: MAX_SEED }],
    ['12 Cubes', { ...BASE, cubes: offer('ABCDEFGHIJKL') }],
    ['2 players', { ...BASE, players: many('p', 2, 'A') }],
    ['120 players', { ...BASE, players: many('p', 120, 'A>B') }],
    ['the same lock twice', { ...BASE, locks: [lock('p1', 'A'), lock('p1', 'A')] }],
    ['the featured seat and the same lock', { ...BASE, featured: lock('p1', 'A'), locks: [lock('p1', 'A')] }],
    ['a count that matches the lineup', { ...BASE, lineup: ['B'], podCount: 1 }],
    ['every player locked at one table', { ...BASE, locks: BASE.players.map((p) => lock(p.id, 'A')) }],
    [
      'twelve locked to one Cube when a table holds 12',
      { seed: 1, cubes: offer('AB'), players: many('p', 24, 'A'), podCount: 2, locks: many('p', 12, 'A').map((p) => lock(p.id, 'A')) },
    ],
    ['two tables of 2', { ...BASE, players: many('p', 4, 'A'), podCount: 2 }],
  ];
  for (const [what, input] of accepted) assert.ok(!('error' in readNight(input)), what);
});

// ---------- the plan and its notes ----------

test('readNight: the table count follows the Cube limit and the host overrides', () => {
  const plan = (night: Night) => ({ k: night.k, rule: night.rule, planned: night.planned, lo: night.lo, hi: night.hi });
  assert.deepEqual(plan(read(S1)), { k: 2, rule: 'aim-eight', planned: [8, 8], lo: 6, hi: 10 });
  assert.deepEqual(plan(read(S8)), { k: 1, rule: 'one-table', planned: [3], lo: 3, hi: 3 });
  // 24 players want 3 tables; 2 Cubes make 2 tables of 12.
  const crowded = read({ seed: 1, cubes: offer('AB'), players: many('p', 24, 'A>B') });
  assert.deepEqual(plan(crowded), { k: 2, rule: 'cubes-on-offer', planned: [12, 12], lo: 6, hi: 12 });
  // 12 players want 2 tables; 1 Cube makes one table.
  const twelve = many('p', 12, 'A');
  assert.deepEqual(plan(read({ seed: 1, cubes: offer('A'), players: twelve })), { k: 1, rule: 'cubes-on-offer', planned: [12], lo: 12, hi: 12 });
  // A host who wants one table of 12 sets the count.
  const oneTable = read({ seed: 1, cubes: offer('AB'), players: twelve, podCount: 1 });
  assert.deepEqual(plan(oneTable), { k: 1, rule: 'host-count', planned: [12], lo: 12, hi: 12 });
  assert.deepEqual(plan(read({ ...BASE, podCount: 2 })), { k: 2, rule: 'host-count', planned: [4, 4], lo: 4, hi: 10 });
  assert.deepEqual(plan(read({ ...S2, lineup: ['A', 'C'] })), { k: 2, rule: 'host-lineup', planned: [8, 8], lo: 6, hi: 10 });
  assert.deepEqual(plan(read({ ...BASE, lineup: ['B'], podCount: 1 })), { k: 1, rule: 'host-lineup', planned: [8], lo: 8, hi: 8 });
  // null and a missing field both mean no override.
  assert.deepEqual(read({ ...S7, podCount: null, lineup: null }), read(S7));
  assert.deepEqual(read({ ...S1, featured: null, locks: [] }), read(S1));
  // The same night (section 10's input key reads it): a count equal to the lineup's length, a lock
  // listed twice, and the featured seat also given as a lock.
  assert.deepEqual(read({ ...S2, lineup: ['A', 'C'], podCount: 2 }), read({ ...S2, lineup: ['A', 'C'] }));
  assert.deepEqual(read({ ...S7, locks: [lock('Gus', 'B'), lock('Gus', 'B')] }), read(S7));
  assert.deepEqual(read({ ...S7, locks: [lock('Fay', 'C'), lock('Gus', 'B')] }), read(S7));
  // A count set to the count the plan would choose is still the host's.
  assert.equal(read({ ...S1, podCount: 2 }).rule, 'host-count');
});

test('readNight: the plans of the section 22.1 fixtures', () => {
  const rows: [string, StageInput, number, PlanRule, number[], number, number][] = [
    ['S1', S1, 2, 'aim-eight', [8, 8], 6, 10],
    ['S2', S2, 2, 'aim-eight', [8, 8], 6, 10],
    ['S2b', { ...S2, lineup: ['A', 'C'] }, 2, 'host-lineup', [8, 8], 6, 10],
    ['S3b', { ...S3, lineup: ['A', 'C'] }, 2, 'host-lineup', [8, 8], 6, 10],
    ['S4', S4, 1, 'one-table', [6], 6, 6],
    ['S6', S6, 2, 'aim-eight', [8, 8], 6, 10],
    ['S7', S7, 2, 'aim-eight', [8, 6], 6, 10],
    ['S8', S8, 1, 'one-table', [3], 3, 3],
    ['S9', S9, 3, 'aim-eight', [8, 6, 6], 6, 10],
    ['S10', S10, 2, 'aim-eight', [8, 6], 6, 10],
    ['S11', S11, 1, 'one-table', [8], 8, 8],
    ['S12b', { ...S12, lineup: ['L'] }, 1, 'host-lineup', [8], 8, 8],
    ['S15', S15, 1, 'one-table', [6], 6, 6],
    ['S16', S16, 1, 'one-table', [8], 8, 8],
    ['S17', S17, 2, 'aim-eight', [8, 8], 6, 10],
    ['S18', S18, 4, 'aim-eight', [8, 8, 8, 6], 6, 10],
  ];
  for (const [name, input, k, rule, planned, lo, hi] of rows) {
    const night = read(input);
    assert.deepEqual([night.k, night.rule, night.planned, night.lo, night.hi], [k, rule, planned, lo, hi], name);
  }
});

test('readNight: plan notes come in order: too-few-cubes, count-edge, pod-large, small-pod', () => {
  const notes = (input: StageInput) => read(input).notes;
  // 24 players want 3 tables; 2 Cubes give 2 tables of 12. The neighbors are held to 2 tables too.
  assert.deepEqual(notes({ seed: 1, cubes: offer('AB'), players: many('p', 24, 'A>B') }), [
    note('too-few-cubes', false, [], [], [3]),
    note('pod-large', false, [], [], [12]),
  ]);
  assert.deepEqual(notes({ seed: 1, cubes: offer('A'), players: many('p', 12, 'A') }), [
    note('too-few-cubes', false, [], [], [2]),
    note('pod-large', false, [], [], [12]),
  ]);
  // 11 players make one table; one more would make two.
  assert.deepEqual(notes({ seed: 1, cubes: offer('AB'), players: many('p', 11, 'A') }), [
    note('count-edge', true, [], [], [1, 1, 2]),
    note('pod-large', false, [], [], [11]),
  ]);
  assert.deepEqual(notes({ seed: 1, cubes: offer('AB'), players: many('p', 12, 'A') }), [note('count-edge', true, [], [], [2, 1, 2])]);
  assert.deepEqual(read(S9).notes[0], note('count-edge', true, [], [], [3, 2, 3]));
  // count-edge is for the default rule only.
  assert.deepEqual(notes({ seed: 1, cubes: offer('AB'), players: many('p', 12, 'A'), podCount: 2 }), []);
  assert.deepEqual(notes({ seed: 1, cubes: offer('AB'), players: many('p', 11, 'A'), lineup: ['A'] }), [note('pod-large', false, [], [], [11])]);
  // A neighbor outside 2 to 120 players counts as the same count: 1 player for 2, 121 for 120.
  assert.deepEqual(notes({ ...BASE, players: many('p', 2, 'A') }), [note('small-pod', false, [], [], [2])]);
  assert.deepEqual(notes({ seed: 1, cubes: offer('ABCDEFGHIJKL'), players: many('p', 120, 'A') }), [note('too-few-cubes', false, [], [], [15])]);
  // A host count that crowds the tables.
  assert.deepEqual(notes({ seed: 1, cubes: offer('AB'), players: many('p', 30, 'A'), podCount: 2 }), [note('pod-large', false, [], [], [15])]);
  // small-pod for 5 players or fewer at one table.
  assert.deepEqual(read(S8).notes, [note('small-pod', false, [], [], [3])]);
  assert.deepEqual(read(S14).notes, [note('small-pod', false, [], [], [4])]);
  assert.deepEqual(notes({ ...BASE, players: many('p', 5, 'A') }), [note('small-pod', false, [], [], [5])]);
  assert.deepEqual(notes({ ...BASE, players: many('p', 6, 'A') }), []);
  // Its sentence says there is one table, so a host count or lineup that makes 2 tables gives none (section 4).
  assert.deepEqual(notes({ ...BASE, players: many('p', 4, 'A'), podCount: 2 }), []);
  assert.deepEqual(notes({ ...BASE, players: many('p', 5, 'A'), podCount: 2 }), []);
  assert.deepEqual(notes({ ...BASE, players: many('p', 4, 'A'), lineup: ['A', 'B'] }), []);
  assert.deepEqual(notes({ ...BASE, players: many('p', 4, 'A'), podCount: 1 }), [note('small-pod', false, [], [], [4])]);
  // The fixtures whose notes all come from staging.
  const quiet: [string, StageInput][] = [
    ['S1', S1],
    ['S2', S2],
    ['S4', S4],
    ['S6', S6],
    ['S7', S7],
    ['S10', S10],
    ['S11', S11],
    ['S12', S12],
    ['S13', S13],
    ['S15', S15],
    ['S16', S16],
    ['S17', S17],
    ['S18', S18],
  ];
  for (const [name, input] of quiet) assert.deepEqual(read(input).notes, [], name);
});

// ---------- ballots and avoid marks ----------

test('readNight: ballots are cleaned and never refused', () => {
  const night = read({
    seed: 9,
    cubes: offer('ABCD'),
    players: [
      { id: 'Ash', name: 'Ash', ballot: { ranking: ['Z', 'A', 'A', 'B', 'Z', 'C', 'B'], avoid: ['B', 'Y', 'B'] }, priority: 1 },
      { id: 'Bay', name: 'Bay', ballot: { ranking: ['C', 'D'], avoid: ['D'] }, priority: 2.9 },
      { id: 'Cove', name: 'Cove', ballot: { ranking: [], avoid: [] }, priority: -2 },
      { id: 'Dell', name: 'Dell', ballot: null, priority: 7 },
      { id: 'Elm', name: 'Elm', ballot: { ranking: ['Q'], avoid: [] }, priority: Number.NaN },
      { id: 'Fen', name: 'Fen', ballot: { ranking: ['A'], avoid: [] }, priority: Number.POSITIVE_INFINITY },
      { id: 'Glen', name: 'Glen', ballot: { ranking: ['B'], avoid: [] }, priority: '2' as unknown as number },
    ],
  });
  const view = night.players.map((p) => [p.id, p.hasBallot, p.ranking, p.avoid, p.setAside, p.priority]);
  assert.deepEqual(view, [
    // Unknown ids and repeats dropped; B is ranked and marked, so it counts only as marked.
    ['Ash', true, ['A', 'C'], ['B'], false, 1],
    ['Bay', true, ['C'], ['D'], false, 2],
    ['Cove', true, [], [], false, 0],
    ['Dell', false, [], [], false, 3],
    ['Elm', true, [], [], false, 0],
    ['Fen', true, ['A'], [], false, 0],
    ['Glen', true, ['B'], [], false, 0],
  ]);
});

test('readNight: ballot noise changes nothing', () => {
  // Unknown ids, repeats after the first mention, and priorities that clean to the same value.
  const noisy = (r: SeededRandom, p: FlightPlayer): FlightPlayer => {
    let priority = p.priority + r.pick([0, 0.25, 0.75]);
    if (p.priority === 0) priority = r.pick([0, -1, -0.5, 0.99, Number.NaN]);
    if (p.priority === 3) priority = r.pick([3, 3.5, 4, 99]);
    if (p.ballot === null) return { ...p, priority };
    const ranking = [...p.ballot.ranking];
    ranking.splice(r.int(0, ranking.length), 0, 'Zz');
    if (p.ballot.ranking.length > 0) ranking.push(r.pick(p.ballot.ranking));
    const avoid = [...p.ballot.avoid];
    avoid.splice(r.int(0, avoid.length), 0, 'Qq');
    if (p.ballot.avoid.length > 0) avoid.push(r.pick(p.ballot.avoid));
    return { ...p, ballot: { ranking, avoid }, priority };
  };
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = seeded(seed);
    const input = randomInput(r);
    const changed = { ...input, players: input.players.map((p) => noisy(r, p)) };
    assert.deepEqual(readNight(changed), readNight(input), `seed ${seed}`);
  }
});

test('readNight: marks on every Cube on offer are set aside, with a host note', () => {
  const night = read({
    seed: 2,
    cubes: offer('AB'),
    players: [
      player('Mia', 'A>B', 'AB'),
      player('Ned', 'B', 'A'),
      { id: 'Ola', name: 'Ola', ballot: { ranking: ['B'], avoid: ['B', 'Z', 'A'] }, priority: 0 },
      player('Pax', '', 'BA'),
    ],
  });
  const view = night.players.map((p) => [p.id, p.ranking, p.avoid, p.setAside]);
  // A player who ranks and marks every Cube keeps the ranking.
  assert.deepEqual(view, [
    ['Mia', ['A', 'B'], [], true],
    ['Ned', ['B'], ['A'], false],
    ['Ola', ['B'], [], true],
    ['Pax', [], [], true],
  ]);
  // Plan notes come first.
  assert.deepEqual(night.notes, [note('small-pod', false, [], [], [4]), note('avoids-everything', true, ['Mia', 'Ola', 'Pax'])]);
});

test('readNight: avoids-all-but-one names players who marked every Cube but one, with 3 or more Cubes', () => {
  assert.deepEqual(read(S3).notes, [note('avoids-all-but-one', true, ['Xan'])]);
  assert.deepEqual(read({ ...S3, lineup: ['A', 'C'] }).notes, [note('avoids-all-but-one', true, ['Xan'])]);
  assert.deepEqual(read(S5).notes, [note('avoids-all-but-one', true, ['Xan'])]);
  assert.deepEqual(read(S9).notes, [
    note('count-edge', true, [], [], [3, 2, 3]),
    note('avoids-all-but-one', true, ['a1', 'a10', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']),
  ]);
  // With 2 Cubes one mark is every Cube but one, and there is no note.
  assert.deepEqual(read(S4).notes, []);
  // Marks set aside are named only as avoids-everything.
  const both = read({
    seed: 3,
    cubes: offer('ABC'),
    players: [player('Ash', 'A', 'BC'), player('Bay', 'A', 'ABC'), player('Cove', 'B', 'A'), ...many('p', 5, 'A')],
  });
  assert.deepEqual(both.notes, [note('avoids-everything', true, ['Bay']), note('avoids-all-but-one', true, ['Ash'])]);
});

// ---------- presets, order and copies ----------

test('readNight: presets, locks, names, and copies of the host input', () => {
  const input: StageInput = {
    seed: 5,
    cubes: offer('ABCD'),
    players: many('p', 24, 'A>B'),
    featured: lock('p3', 'C'),
    locks: [lock('p9', 'D'), lock('p1', 'A'), lock('p2', 'D')],
  };
  const night = read(input);
  // The featured Cube first, then the other lock Cubes in offer order.
  assert.deepEqual(night.presets, ['C', 'A', 'D']);
  assert.deepEqual(read({ ...input, featured: null }).presets, ['A', 'D']);
  assert.deepEqual(read({ ...input, featured: lock('p2', 'D') }).presets, ['D', 'A']);
  const locked = night.players.filter((p) => p.lock !== null).map((p) => [p.id, p.lock]);
  assert.deepEqual(locked, [['p1', 'A'], ['p2', 'D'], ['p3', 'C'], ['p9', 'D']]);
  assert.deepEqual(night.featured, lock('p3', 'C'));
  assert.notEqual(night.featured, input.featured);
  assert.equal(night.hostLineup, null);
  const lineup = ['C', 'A'];
  const hosted = read({ ...S2, lineup });
  assert.deepEqual(hosted.hostLineup, ['C', 'A']);
  assert.notEqual(hosted.hostLineup, lineup);
  assert.deepEqual(night.cubeNames, new Map([['A', 'Arcana'], ['B', 'Bramble'], ['C', 'Cinder'], ['D', 'Drift']]));
  assert.deepEqual(read(S14).playerNames, new Map([['Ana', 'Ana'], ['Ben', 'Ben'], ['Cal', 'Cal'], ['Dov', 'Dov']]));
  assert.deepEqual([night.seed, night.cubes, night.n], [5, ['A', 'B', 'C', 'D'], 24]);
});

test('readNight: players come sorted by id with their draw numbers, and any input order gives the same night', () => {
  const night = read(S9);
  const ids = S9.players.map((p) => p.id).sort(byText);
  assert.deepEqual(night.players.map((p) => p.id), ids);
  assert.equal(ids[1], 'a10');
  for (const p of night.players) assert.equal(p.draw, drawNumber(20, 'draw', p.id), p.id);
  for (let seed = 1; seed <= 50; seed += 1) {
    const r = seeded(seed);
    assert.deepEqual(read({ ...S7, players: shuffle(r, S7.players) }, `seed ${seed}`), read(S7), `seed ${seed}`);
    assert.deepEqual(read({ ...S18, players: shuffle(r, S18.players) }, `seed ${seed}`), read(S18), `seed ${seed}`);
  }
});

test('readNight: random nights never throw or change their input, and agree with sections 4, 7 and 8', () => {
  const noteOrder: StageNoteCode[] = ['too-few-cubes', 'count-edge', 'pod-large', 'small-pod', 'avoids-everything', 'avoids-all-but-one'];
  let accepted = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const label = `seed ${seed}`;
    const input = randomInput(seeded(seed));
    const before = structuredClone(input);
    const night = readNight(input);
    assert.deepEqual(input, before, `${label}: the input changed`);
    if ('error' in night) {
      assert.ok(CODES.includes(night.error), `${label}: ${night.error}`);
      continue;
    }
    accepted += 1;
    const ids = input.cubes.map((cube) => cube.id);
    const n = input.players.length;
    assert.deepEqual([night.seed, night.cubes, night.n], [input.seed, ids, n], label);
    assert.deepEqual(night.players.map((p) => p.id), input.players.map((p) => p.id).sort(byText), label);
    const lockOf = new Map<string, CubeId>();
    for (const l of [...(input.featured ? [input.featured] : []), ...(input.locks ?? [])]) lockOf.set(l.playerId, l.cubeId);
    for (const p of night.players) {
      const given = input.players.find((q) => q.id === p.id);
      assert.ok(given, label);
      const marks = [...new Set((given.ballot?.avoid ?? []).filter((id) => ids.includes(id)))];
      const setAside = marks.length === ids.length;
      const avoid = setAside ? [] : marks;
      const ranking = [...new Set((given.ballot?.ranking ?? []).filter((id) => ids.includes(id)))].filter((id) => !avoid.includes(id));
      const priority = Number.isFinite(given.priority) ? Math.min(3, Math.max(0, Math.floor(given.priority))) : 0;
      assert.deepEqual(
        [p.hasBallot, p.ranking, p.avoid, p.setAside, p.priority, p.draw, p.lock],
        [given.ballot !== null, ranking, avoid, setAside, priority, drawNumber(input.seed, 'draw', p.id), lockOf.get(p.id) ?? null],
        `${label}: ${p.id}`,
      );
    }
    const wanted = defaultPodCount(n);
    const k = input.lineup ? input.lineup.length : input.podCount ?? Math.min(wanted, ids.length);
    const rule = input.lineup ? 'host-lineup' : input.podCount ? 'host-count' : k < wanted ? 'cubes-on-offer' : k === 1 ? 'one-table' : 'aim-eight';
    assert.deepEqual([night.k, night.rule, night.planned, night.lo, night.hi], [k, rule, planSizes(n, k), sizeBounds(n, k).lo, sizeBounds(n, k).hi], label);
    assert.ok(k === 1 || 2 * k <= n, `${label}: ${k} tables for ${n} players`);
    const lockCubes = ids.filter((id) => [...lockOf.values()].includes(id));
    const featuredCube = input.featured?.cubeId;
    const presets = featuredCube === undefined ? lockCubes : [featuredCube, ...lockCubes.filter((id) => id !== featuredCube)];
    assert.deepEqual(night.presets, presets, label);
    assert.ok(presets.length <= k, label);
    const places = night.notes.map((n) => noteOrder.indexOf(n.code));
    assert.ok(places.every((place, i) => place >= 0 && (i === 0 || places[i - 1] < place)), `${label}: ${night.notes.map((n) => n.code).join(', ')}`);
    const setAsideIds = night.players.filter((p) => p.setAside).map((p) => p.id);
    assert.deepEqual(night.notes.find((n) => n.code === 'avoids-everything')?.players ?? [], setAsideIds, label);
    // small-pod exactly when one table runs with 5 players or fewer.
    assert.equal(night.notes.some((x) => x.code === 'small-pod'), k === 1 && n < 6, `${label}: small-pod`);
  }
  assert.ok(accepted >= 200, `only ${accepted} of 300 random nights were accepted`);
});

// ---------- carry ----------

test('carryFor: the four rules of ENGINE.md section 9, first match wins', () => {
  const night = read({
    seed: 4,
    cubes: offer('ABCD'),
    players: [
      player('Ada', 'A>B', 'C', 1),
      player('Bo', '', '', 2),
      player('Cy', null, '', 3),
      player('Dee', 'A>B>C>D', 'ABCD'),
      player('Eli', 'C>A', '', 3),
      player('Fay', 'B', 'A', 3),
      ...many('p', 6, 'A'),
    ],
  });
  const cases: [string, CubeId, CubeId[], number, string][] = [
    ['Ada', 'C', ['A', 'C'], 2, 'rule 1: on a Cube she marked'],
    ['Ada', 'C', ['C', 'D'], 2, 'rule 1 comes before rule 2'],
    ['Ada', 'A', ['A', 'B'], 0, 'rule 3: at the best ranked Cube that runs'],
    ['Ada', 'A', ['B', 'A'], 0, 'the order of running does not matter'],
    ['Ada', 'B', ['B', 'D'], 0, 'rule 3: her first choice sat out, so her second is the best that runs'],
    ['Ada', 'B', ['A', 'B'], 2, 'rule 4: below the best ranked Cube that ran'],
    ['Ada', 'D', ['B', 'D'], 2, 'rule 4: an unranked Cube while a ranked one ran'],
    ['Ada', 'D', ['C', 'D'], 1, 'rule 2: none of her ranked Cubes runs'],
    ['Bo', 'A', ['A', 'B'], 2, 'rule 2: a ballot that ranks nothing'],
    ['Cy', 'B', ['A', 'B'], 3, 'rule 2: no ballot'],
    ['Dee', 'D', ['C', 'D'], 1, 'set-aside marks do not count, so rule 4'],
    ['Dee', 'C', ['C', 'D'], 0, 'set-aside marks do not count, so rule 3'],
    ['Eli', 'A', ['A', 'B'], 0, 'a long shot ranked first earns nothing'],
    ['Eli', 'B', ['A', 'B'], 3, 'one more is held to 3'],
    ['Fay', 'A', ['A', 'B'], 3, 'a marked Cube at priority 3 stays 3'],
  ];
  for (const [id, cubeId, running, carry, why] of cases) assert.equal(carryFor(someone(night, id), cubeId, running), carry, `${id} at ${cubeId}: ${why}`);
});

test('carryFor: the carries of the section 22 fixtures, with the Cubes at their tables as running', () => {
  const s2b = { ...S2, lineup: ['A', 'C'] };
  const s3b = { ...S3, lineup: ['A', 'C'] };
  const cases: [string, StageInput, string, CubeId, CubeId[], number][] = [
    ['S2', S2, 'a2', 'B', ['A', 'B'], 1],
    ['S2', S2, 'b1', 'B', ['A', 'B'], 0],
    ['S2b', s2b, 'b1', 'C', ['A', 'C'], 1],
    ['S2b', s2b, 'a10', 'C', ['A', 'C'], 1],
    ['S3', S3, 'a2', 'B', ['A', 'B'], 1],
    ['S3', S3, 'Xan', 'B', ['A', 'B'], 0],
    ['S3', S3, 'n1', 'B', ['A', 'B'], 0],
    ['S3b', s3b, 'Xan', 'C', ['A', 'C'], 1],
    ['S4', S4, 'a1', 'B', ['B'], 0],
    ['S4', S4, 'b1', 'B', ['B'], 0],
    ['S5', S5, 'Xan', 'A', ['A'], 1],
    ['S5', S5, 'a1', 'A', ['A'], 0],
    ['S6', S6, 'Pia', 'A', ['A', 'B'], 0],
    ['S6', S6, 'a6', 'B', ['A', 'B'], 1],
    ['S7', S7, 'Fay', 'C', ['C', 'B'], 1],
    ['S7', S7, 'Gus', 'B', ['C', 'B'], 1],
    ['S8', S8, 'Bo', 'B', ['B'], 0],
    ['S9', S9, 'a1', 'C', ['A', 'B', 'C'], 1],
    ['S10', S10, 'a2', 'B', ['B', 'A'], 1],
    ['S12', S12, 'Hal', 'L', ['L'], 1],
    ['S12', S12, 'Ana', 'L', ['L'], 0],
    ['S12', S12, 'Cal', 'L', ['L'], 0],
    ['S13', S13, 'Zed', 'A', ['A'], 0],
    ['S13', S13, 'Yan', 'A', ['A'], 0],
    ['S13', S13, 'a1', 'A', ['A'], 0],
    ['S14', S14, 'Cal', 'A', ['A'], 0],
    ['S14', S14, 'Ana', 'A', ['A'], 0],
    ['S15', S15, 'Ned', 'B', ['B'], 1],
    ['S15', S15, 'Mia', 'B', ['B'], 0],
    ['S16', S16, 'c1', 'A', ['A'], 1],
    ['S16', S16, 'b1', 'A', ['A'], 0],
    ['S16', S16, 'a1', 'A', ['A'], 0],
    ['S17', S17, 'b8', 'B', ['A', 'B'], 1],
    // E2 of section 22.4 after table 1 changed to Cinder: p1 (C > A) sits at Arcana while Cinder runs.
    ['E2', { seed: 1, cubes: offer('ABC'), players: [...many('b', 11, 'B', 'A'), player('p1', 'C>A'), ...many('a', 4, 'A>B')] }, 'p1', 'A', ['C', 'A'], 1],
  ];
  for (const [name, input, id, cubeId, running, carry] of cases) assert.equal(carryFor(someone(read(input), id), cubeId, running), carry, `${name} ${id}`);
  // Unchanged means unchanged: Bo in S8 and Cal in S14 keep a priority they brought.
  const withPriority = (input: StageInput, id: string, priority: number): StageInput => ({
    ...input,
    players: input.players.map((p) => (p.id === id ? { ...p, priority } : p)),
  });
  assert.equal(carryFor(someone(read(withPriority(S8, 'Bo', 2)), 'Bo'), 'B', ['B']), 2, 'S8 Bo at priority 2');
  assert.equal(carryFor(someone(read(withPriority(S14, 'Cal', 1)), 'Cal'), 'A', ['A']), 1, 'S14 Cal at priority 1');
});

test('carryFor: always 0 to 3, and a long shot ranked first changes nothing', () => {
  for (const { seed, r, night } of randomNights(200)) {
    const before = structuredClone(night);
    for (const p of night.players) {
      const running = shuffle(r, night.cubes).slice(0, r.int(1, night.cubes.length));
      const cubeId = r.pick(running);
      const carry = carryFor(p, cubeId, running);
      assert.ok(Number.isInteger(carry) && carry >= 0 && carry <= 3, `seed ${seed}: ${p.id} carry ${carry}`);
      // Put a Cube that does not run, and that the player neither ranked nor marked, at the top of the ranking.
      const longShot = night.cubes.find((id) => !running.includes(id) && !p.ranking.includes(id) && !p.avoid.includes(id));
      if (longShot !== undefined) {
        assert.equal(carryFor({ ...p, ranking: [longShot, ...p.ranking] }, cubeId, running), carry, `seed ${seed}: ${p.id} with ${longShot} first`);
      }
    }
    assert.deepEqual(night, before, `seed ${seed}: the night changed`);
  }
});

// ---------- votes per Cube ----------

test('cubeVotes: S9 and S18 in offer order, with byRank as long as the offer', () => {
  assert.deepEqual(cubeVotes(read(S9)), [
    { cubeId: 'A', byRank: [10, 0, 0], avoids: 0 },
    { cubeId: 'B', byRank: [10, 0, 0], avoids: 10 },
    { cubeId: 'C', byRank: [0, 10, 0], avoids: 10 },
  ]);
  const votes = cubeVotes(read(S18));
  assert.deepEqual(votes.map((v) => v.cubeId), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.ok(votes.every((v) => v.byRank.length === 6));
  // First choices are the stage 1 votes of S18's count, and the marks are its marks.
  assert.deepEqual(votes.map((v) => v.byRank[0]), [5, 3, 5, 5, 2, 3]);
  assert.deepEqual(votes.map((v) => v.byRank[1]), [2, 4, 3, 5, 4, 2]);
  assert.deepEqual(votes.map((v) => v.avoids), [2, 5, 2, 3, 5, 7]);
  // Then p24 drops the mark on D.
  const dropped = { ...S18, players: S18.players.map((p) => (p.id === 'p24' ? player('p24', '', '', 3) : p)) };
  assert.deepEqual(cubeVotes(read(dropped)).map((v) => v.avoids), [2, 5, 2, 2, 5, 7]);
  // Nobody ranks a Cube: one entry per Cube, all zeros.
  assert.deepEqual(cubeVotes(read(S11)), ['A', 'B', 'C'].map((cubeId) => ({ cubeId, byRank: [0, 0, 0], avoids: 0 })));
});

test('cubeVotes: set-aside marks are left out, and a Cube both ranked and marked counts only as marked', () => {
  const players = [player('Mia', 'A>B', 'ABC'), player('Ned', 'A>B>C', 'B'), player('Ola', 'Z>C'), player('Pax', null)];
  assert.deepEqual(cubeVotes(read({ seed: 2, cubes: offer('ABC'), players })), [
    { cubeId: 'A', byRank: [2, 0, 0], avoids: 0 },
    { cubeId: 'B', byRank: [0, 1, 0], avoids: 1 },
    { cubeId: 'C', byRank: [1, 1, 0], avoids: 0 },
  ]);
  // Offer order decides the order of the list, not the counts.
  assert.deepEqual(cubeVotes(read({ seed: 2, cubes: offer('CAB'), players })), [
    { cubeId: 'C', byRank: [1, 1, 0], avoids: 0 },
    { cubeId: 'A', byRank: [2, 0, 0], avoids: 0 },
    { cubeId: 'B', byRank: [0, 1, 0], avoids: 1 },
  ]);
});

test('cubeVotes: on random nights every rank and every counting mark is counted once', () => {
  for (const { seed, night } of randomNights(200)) {
    const before = structuredClone(night);
    const votes = cubeVotes(night);
    const size = night.cubes.length;
    assert.deepEqual(votes.map((v) => v.cubeId), night.cubes, `seed ${seed}`);
    for (let r = 0; r < size; r += 1) {
      const ranked = night.players.filter((p) => p.ranking.length > r).length;
      assert.equal(votes.reduce((sum, v) => sum + v.byRank[r], 0), ranked, `seed ${seed}: rank ${r + 1}`);
    }
    assert.ok(votes.every((v) => v.byRank.length === size), `seed ${seed}`);
    assert.equal(votes.reduce((sum, v) => sum + v.avoids, 0), night.players.reduce((sum, p) => sum + p.avoid.length, 0), `seed ${seed}`);
    assert.deepEqual(night, before, `seed ${seed}: the night changed`);
  }
});

// ---------- totals ----------

test('stagingTotals: each row counts in one group, avoided counts marked seats, and fewestAvoided is left null', () => {
  const night = read({
    seed: 6,
    cubes: offer('ABCD'),
    players: [
      player('f1', 'A>B'),
      player('s1', 'A>B'),
      player('t1', 'A>B>C'),
      player('t2', 'D>A>B>C'),
      player('u1', 'A'),
      player('r1', ''),
      player('n1', null),
      player('v1', 'A', 'C'),
    ],
  });
  const rows = [
    rowAt(night, 'f1', 1, 'A'),
    rowAt(night, 's1', 2, 'B'),
    rowAt(night, 't1', 3, 'C'),
    rowAt(night, 't2', 3, 'C', 2),
    rowAt(night, 'u1', 2, 'B', 2),
    rowAt(night, 'r1', 1, 'A', 2),
    rowAt(night, 'n1', 2, 'B', 3),
    rowAt(night, 'v1', 3, 'C', 3),
  ];
  const none: StagingTotals = {
    players: 0,
    tables: 0,
    first: 0,
    second: 0,
    third: 0,
    unranked: 0,
    noRanking: 0,
    noBallot: 0,
    avoided: 0,
    fewestAvoided: null,
  };
  // t1 sits at its third choice and t2 at its fourth; u1 and v1 sit at Cubes they did not rank, and v1 marked C.
  const expected = { ...none, players: 8, tables: 3, first: 1, second: 1, third: 2, unranked: 2, noRanking: 1, noBallot: 1, avoided: 1 };
  assert.deepEqual(stagingTotals(night, rows, 3), expected);
  // Players are the rows given: an unseated player is in no group.
  assert.deepEqual(stagingTotals(night, rows.slice(0, 3), 3), { ...none, players: 3, tables: 3, first: 1, second: 1, third: 1 });
  // A row whose player is not in the night counts by its rank alone.
  assert.deepEqual(stagingTotals(night, [{ ...rows[1], playerId: 'zz' }], 1), { ...none, players: 1, tables: 1, second: 1 });
  assert.deepEqual(stagingTotals(night, [], 0), none);
});

test('stagingTotals: the totals of the section 22.1 seatings', () => {
  const totals = (input: StageInput, tables: [CubeId, string][]) => {
    const night = read(input);
    const rows = tables.flatMap(([cubeId, seats], t) => seats.split(' ').map((id, s) => rowAt(night, id, t + 1, cubeId, s + 1)));
    assert.equal(rows.length, night.n, 'every player has a seat');
    return stagingTotals(night, rows, tables.length);
  };
  const expect = (tables: number, players: number, groups: Partial<StagingTotals>): StagingTotals => ({
    players,
    tables,
    first: 0,
    second: 0,
    third: 0,
    unranked: 0,
    noRanking: 0,
    noBallot: 0,
    avoided: 0,
    fewestAvoided: null,
    ...groups,
  });
  const all = (input: StageInput) => input.players.map((p) => p.id).join(' ');
  const cases: [string, StagingTotals, StagingTotals][] = [
    ['S1', totals(S1, [['A', 'a4 a8 a5 a9 a7 a3 a2 a1 a6'], ['B', 'b3 b5 b2 b1 b7 b4 b6']]), expect(2, 16, { first: 16 })],
    ['S2', totals(S2, [['A', 'a10 a5 a9 a1 a6 a11 a7 a4 a3 a8'], ['B', 'b4 b1 b5 b3 b2 a2']]), expect(2, 16, { first: 15, unranked: 1, avoided: 1 })],
    ['S2b', totals(S2, [['A', 'a5 a9 a1 a6 a11 a7 a3 a8'], ['C', 'a10 b4 b1 b5 b3 a4 b2 a2']]), expect(2, 16, { first: 8, second: 3, third: 5 })],
    [
      'S3',
      totals(S3, [['A', 'a12 a5 a10 a4 a11 a1 a6 a8 a7 a9'], ['B', 'n1 n2 a2 a3 Xan n3']]),
      expect(2, 16, { first: 11, unranked: 2, noBallot: 3, avoided: 2 }),
    ],
    [
      'S3b',
      totals(S3, [['A', 'a12 a10 a4 a11 a1 a6 a7 a9'], ['C', 'a5 n1 n2 a2 a8 a3 Xan n3']]),
      expect(2, 16, { first: 8, unranked: 5, noBallot: 3, avoided: 1 }),
    ],
    ['S4', totals(S4, [['B', 'a1 b3 b1 b2 a2 a3']]), expect(1, 6, { first: 3, second: 3 })],
    ['S5', totals(S5, [['A', 'Xan a6 a1 a7 a4 a5 a2 a3']]), expect(1, 8, { first: 7, unranked: 1, avoided: 1 })],
    ['S6', totals(S6, [['A', 'a2 Pia a3 a1 a9 a5 a4 a10'], ['B', 'a6 b1 b3 a7 a8 b4 b5 b2']]), expect(2, 16, { first: 13, second: 3 })],
    [
      'S7',
      totals(S7, [['C', 'Fay p2 p4 p1 p3 p6'], ['B', 'p5 q6 q1 q5 q4 Gus q2 q3']]),
      expect(2, 14, { first: 6, second: 1, third: 5, unranked: 2, avoided: 1 }),
    ],
    ['S8', totals(S8, [['B', 'Bo Ada Cy']]), expect(1, 3, { first: 2, unranked: 1 })],
    [
      'S9',
      totals(S9, [['A', 'a10 a9 a2 a7 a3 a5 a8 a6'], ['B', 'b1 b9 b4 b7 b2 b5'], ['C', 'a1 b6 b8 b3 a4 b10']]),
      expect(3, 20, { first: 14, second: 4, unranked: 2, avoided: 2 }),
    ],
    ['S10', totals(S10, [['B', 'b6 b5 b1 a2 b3 b4 b2 b7'], ['A', 'a4 a1 a6 a7 a5 a3']]), expect(2, 14, { first: 13, unranked: 1 })],
    ['S11', totals(S11, [['A', 'n5 n2 n6 n1 n8 n3 n4 n7']]), expect(1, 8, { noBallot: 8 })],
    ['S12', totals(S12, [['L', 'Dov Cal Ana Ben Eve Gil Hal Fox']]), expect(1, 8, { first: 7, unranked: 1, avoided: 1 })],
    ['S13', totals(S13, [['A', 'a5 Zed a1 Yan a3 a4 a6 a2']]), expect(1, 8, { first: 6, second: 2 })],
    ['S14', totals(S14, [['A', 'Ben Ana Cal Dov']]), expect(1, 4, { first: 2, unranked: 2 })],
    ['S15', totals(S15, [['B', 'n4 Ned n1 Mia n3 n2']]), expect(1, 6, { noRanking: 2, noBallot: 4, avoided: 1 })],
    ['S16', totals(S16, [['A', 'c2 a1 b3 b1 b2 a2 a3 c1']]), expect(1, 8, { first: 3, unranked: 3, noRanking: 2, avoided: 1 })],
    ['S17', totals(S17, [['A', 'a6 a1 a4 b2 a5 a2 a3 b10'], ['B', 'b7 b1 b4 b3 b9 b6 b8 b5']]), expect(2, 16, { first: 8, second: 8 })],
    // S18 gives no seats; with everyone at Cinder, its totals still add up.
    ['S18 at one table', totals(S18, [['C', all(S18)]]), expect(1, 30, { first: 5, second: 3, third: 5, unranked: 10, noRanking: 4, noBallot: 3, avoided: 2 })],
  ];
  for (const [name, actual, wanted] of cases) assert.deepEqual(actual, wanted, name);
});

test('stagingTotals: on random seatings the groups add up to the rows and avoided counts marked seats', () => {
  for (const { seed, r, night } of randomNights(200)) {
    const before = structuredClone(night);
    // Some players stay unseated.
    const rows = night.players.filter(() => r.int(0, 5) > 0).map((p, i) => rowFor(p, 1, r.pick(night.cubes), i + 1));
    const totals = stagingTotals(night, rows, night.k);
    const groups = totals.first + totals.second + totals.third + totals.unranked + totals.noRanking + totals.noBallot;
    assert.deepEqual([groups, totals.players, totals.tables], [rows.length, rows.length, night.k], `seed ${seed}`);
    assert.equal(totals.avoided, rows.filter((row) => row.avoided).length, `seed ${seed}`);
    assert.equal(totals.fewestAvoided, null, `seed ${seed}`);
    assert.deepEqual(night, before, `seed ${seed}: the night changed`);
  }
});

// ---------- the input key ----------

test('inputKey: hash32 of the section 10 text, with the keys ENGINE.md gives', () => {
  // The one place the text is built: stageFlight stores this key and checkStaging compares it (contract fix, engine wave 2).
  const s8Text = '[["A","B"],[["Ada",true,["B","A"],[],false,0],["Bo",true,["A"],[],false,0],["Cy",true,["B"],[],false,0]],[],null,null,1,"one-table",9]';
  const s7Players = [
    '["Fay",true,["A","B"],[],false,0]',
    '["Gus",true,["A"],["B"],false,0]',
    ...[1, 2, 3, 4, 5, 6].map((i) => `["p${i}",true,["A","B","C"],[],false,0]`),
    ...[1, 2, 3, 4, 5, 6].map((i) => `["q${i}",true,["B","A"],[],false,0]`),
  ];
  const s7Text = `[["A","B","C"],[${s7Players.join(',')}],[["Fay","C"],["Gus","B"]],["Fay","C"],null,2,"aim-eight",8]`;
  assert.deepEqual([hash32(s8Text), inputKey(read(S8))], [1837561672, 1837561672]);
  assert.deepEqual([hash32(s7Text), inputKey(read(S7))], [2751887689, 2751887689]);
  const keys: [string, StageInput, number][] = [
    ['S2', S2, 557112575],
    ['S2b', { ...S2, lineup: ['A', 'C'] }, 409120872],
    ['S3', S3, 2245465395],
    ['S12b', { ...S12, lineup: ['L'] }, 4119215277],
  ];
  for (const [label, input, key] of keys) assert.equal(inputKey(read(input, label)), key, label);
  // Inputs that clean to the same night share a key; a change staging reads gives another.
  const renamed = { ...S7, players: [...S7.players].reverse().map((p) => ({ ...p, name: `${p.name} the Bold` })) };
  assert.equal(inputKey(read(renamed)), 2751887689, 'other names, another order');
  assert.equal(inputKey(read({ ...S7, locks: [lock('Gus', 'B'), lock('Gus', 'B')] })), 2751887689, 'a lock listed twice');
  assert.notEqual(inputKey(read({ ...S8, seed: 10 })), 1837561672, 'the seed');
  assert.notEqual(inputKey(read({ ...S8, players: [player('Ada', 'B>A', '', 1), player('Bo', 'A'), player('Cy', 'B')] })), 1837561672, 'a priority');
});
