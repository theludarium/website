// Tests for stage.ts, the staging step of the Cube drafts engine: every staging fixture of ENGINE.md
// section 22.1 field by field (plan, count stages, tables in seat order, totals, alternatives with
// prices, notes, lineupBy and the rows it lists), the count notes of section 5 (with the draw check: SS-4,
// its cap of C counts, ties on 0 votes, drawn Cubes inside ties noted avoids or earlier-count with their
// misses and host sentences, S18's election draw, and a surplus draw between a preset and an elected
// Cube) and the order of the fewer-avoids Cubes, the input keys of section 10 with S6b and E2 from
// section 22.4, the refusals R1 to R7 of section 22.2, and every fixture again with alternatives off.
// Spec: docs/drafts/ENGINE.md sections 5, 6, 7, 10 and 22.
// Run: node --test tests/drafts/stage.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hash32 } from '../../src/lib/drafts/random.ts';
import * as stageModule from '../../src/lib/drafts/stage.ts';
import { stageFlight } from '../../src/lib/drafts/stage.ts';
import { reasonText } from '../../src/lib/drafts/words.ts';
import type {
  Alternative,
  CountAction,
  CountStage,
  CubeId,
  CubeOffer,
  CubeTally,
  FlightPlayer,
  Lock,
  Miss,
  PlanRule,
  PlayerId,
  PodPlan,
  ReasonCode,
  StageErrorCode,
  StageFlightFn,
  StageInput,
  StageNote,
  StageNoteCode,
  StageOptions,
  StageResult,
  StagingTotals,
} from '../../src/lib/drafts/types.ts';

// ---------- helpers ----------

const NAMES: Record<string, string> = { A: 'Arcana', B: 'Bramble', C: 'Cinder', D: 'Drift', L: 'Lantern', T: 'Thicket' };

/** Cube ids from letters: 'AC' is ['A', 'C']. */
const ids = (letters: string): CubeId[] => letters.split('');

/** Cubes on offer from letters: 'AB' is Arcana and Bramble. */
const offer = (letters: string): CubeOffer[] => ids(letters).map((id) => ({ id, name: NAMES[id] ?? id }));

/** One player. ranking 'A>B' ranks A then B, '' ranks nothing, null sends no ballot; avoid 'BC' marks B and C. */
function player(id: PlayerId, ranking: string | null, avoid = '', priority = 0): FlightPlayer {
  const ballot = ranking === null ? null : { ranking: ranking === '' ? [] : ranking.split('>'), avoid: ids(avoid) };
  return { id, name: id, ballot, priority };
}

/** count players named prefix1, prefix2 and on, with the same ballot. */
const many = (prefix: string, count: number, ranking: string | null, avoid = '', priority = 0): FlightPlayer[] =>
  Array.from({ length: count }, (_, i) => player(`${prefix}${i + 1}`, ranking, avoid, priority));

const lock = (playerId: PlayerId, cubeId: CubeId): Lock => ({ playerId, cubeId });

/** stageFlight on an input it must accept. */
function stage(input: StageInput, options: StageOptions = {}, label = 'fixture'): StageResult {
  const r = stageFlight(input, options);
  assert.ok(!('error' in r), `${label}: refused with ${JSON.stringify(r)}`);
  return r;
}

/** Tables as 'number Cube: seats in seat order'. */
const tablesOf = (r: StageResult): string[] => r.seating.tables.map((t) => `${t.table} ${t.cubeId}: ${t.seats.join(' ')}`);

function actionText(action: CountAction): string {
  switch (action.kind) {
    case 'preset':
      return `preset ${action.cubes.join(', ')}`;
    case 'elect':
      return `elect ${action.cube}`;
    case 'surplus':
      return `surplus ${action.cube} ${action.surplus} of ${action.total}`;
    case 'fill':
      return `fill ${action.cubes.join(', ')}`;
    case 'exclude': {
      let text = `exclude ${action.cube}`;
      if (action.why === 'avoids') text += ' (avoids)';
      if (action.tie !== null) text += ` (tie ${action.tie.cubes.join(', ')} by ${action.tie.by})`;
      if (action.kept.length > 0) text += ` kept ${action.kept.join(', ')}`;
      return text;
    }
  }
}

/** A count stage as one line, the way ENGINE.md section 22 writes it: votes, exhausted when above 0, then the action. */
function stageLine(stage: CountStage): string {
  const parts = stage.totals.map((v) => `${v.cubeId} ${v.votes}`);
  if (stage.exhausted > 0) parts.push(`exhausted ${stage.exhausted}`);
  return `${parts.join(', ')}; ${actionText(stage.action)}`;
}

type CountView = { quota: number; valid: number; elected: CubeId[]; excluded: CubeId[]; runnersUp: CubeId[]; stages: string[] };

function countOf(r: StageResult): CountView {
  assert.ok(r.count !== null, 'the staging has no count');
  const { quota, valid, elected, excluded, runnersUp, stages } = r.count;
  return { quota, valid, elected, excluded, runnersUp, stages: stages.map(stageLine) };
}

const count = (quota: number, valid: number, elected: string, excluded: string, runnersUp: string, stages: string[]): CountView => ({
  quota,
  valid,
  elected: ids(elected),
  excluded: ids(excluded),
  runnersUp: ids(runnersUp),
  stages,
});

const plan = (rule: PlanRule, planned: number[], sizes: number[], lo: number, hi: number): PodPlan => ({
  tables: planned.length,
  rule,
  planned,
  sizes,
  lo,
  hi,
});

/** Totals with every group not given at 0; fewestAvoided defaults to avoided. */
const totals = (players: number, tables: number, groups: Partial<StagingTotals> = {}): StagingTotals => ({
  players,
  tables,
  first: 0,
  second: 0,
  third: 0,
  unranked: 0,
  noRanking: 0,
  noBallot: 0,
  avoided: 0,
  ...groups,
  fewestAvoided: groups.fewestAvoided ?? groups.avoided ?? 0,
});

const note = (code: StageNoteCode, hostOnly: boolean, players: PlayerId[] = [], cubes = '', counts: number[] = []): StageNote => ({
  code,
  hostOnly,
  players,
  cubes: ids(cubes),
  counts,
});

const alt = (kind: Alternative['kind'], lineup: string, out: string, into: string, first: number, avoided: number, unranked: number): Alternative => ({
  kind,
  lineup: ids(lineup),
  out: ids(out),
  in: ids(into),
  price: { first, avoided, unranked },
});

const notRunning = (cubeId: CubeId, rank: number, by: Miss['by']): Miss => ({ cubeId, rank, why: 'not-running', by, lostTo: null, wanted: null, open: null });
const full = (cubeId: CubeId, rank: number, lostTo: Miss['lostTo'], wanted: number, open: number): Miss => ({
  cubeId,
  rank,
  why: 'full',
  by: null,
  lostTo,
  wanted,
  open,
});
const held = (cubeId: CubeId, rank: number): Miss => ({ cubeId, rank, why: 'held', by: null, lostTo: null, wanted: null, open: null });

type RowSpec = {
  table: number;
  seat: number;
  cube: CubeId;
  rank: number;
  carry: number;
  code: ReasonCode;
  avoided?: boolean;
  misses?: Miss[];
  line?: number;
};

/** Checks one player's row field by field. ranked comes from the fixture ballot, which is already clean. */
function expectRow(input: StageInput, r: StageResult, id: PlayerId, spec: RowSpec): void {
  const row = r.rows.find((x) => x.playerId === id);
  assert.ok(row, `no row for ${id}`);
  const ballot = input.players.find((p) => p.id === id)?.ballot ?? null;
  assert.deepEqual(
    row,
    {
      playerId: id,
      table: spec.table,
      seat: spec.seat,
      cubeId: spec.cube,
      rank: spec.rank,
      avoided: spec.avoided ?? false,
      carry: spec.carry,
      reason: { code: spec.code, rank: spec.rank, ranked: ballot === null ? 0 : ballot.ranking.length, misses: spec.misses ?? [], line: spec.line ?? null },
    },
    id,
  );
}

/** A tally of one Cube, for the hand-worked tallies below. */
const tally = (cubeId: CubeId, byRank: number[], avoids: number, runs: boolean, preset: boolean, seated: number, seatedFirst: number): CubeTally => ({
  cubeId,
  byRank,
  avoids,
  runs,
  preset,
  seated,
  seatedFirst,
});

/** The same input with one player's ballot replaced. */
function withBallot(input: StageInput, id: PlayerId, ranking: string | null, avoid = ''): StageInput {
  return { ...input, players: input.players.map((p) => (p.id === id ? player(id, ranking, avoid, p.priority) : p)) };
}

const cubesOf = (r: StageResult): string => r.seating.tables.map((t) => t.cubeId).join('');

// ---------- fixture inputs (ENGINE.md sections 22.1 and 22.4) ----------

const S1: StageInput = { seed: 7, cubes: offer('AB'), players: [...many('a', 9, 'A', 'B'), ...many('b', 7, 'B>A')] };
const S2: StageInput = { seed: 11, cubes: offer('ABC'), players: [...many('a', 11, 'A>C', 'B'), ...many('b', 5, 'B>A>C')] };
const S2b: StageInput = { ...S2, lineup: ids('AC') };
const S3: StageInput = {
  seed: 3,
  cubes: offer('ABC'),
  players: [...many('a', 12, 'A', 'B'), player('Xan', 'B', 'AC'), ...many('n', 3, null)],
};
const S3b: StageInput = { ...S3, lineup: ids('AC') };
const S4: StageInput = { seed: 4, cubes: offer('AB'), players: [...many('a', 3, 'A>B'), ...many('b', 3, 'B', 'A')] };
const S5: StageInput = { seed: 5, cubes: offer('ABC'), players: [...many('a', 7, 'A>B>C'), player('Xan', 'C', 'AB')] };
const S6: StageInput = {
  seed: 6,
  cubes: offer('AB'),
  players: [player('Pia', 'A>B', '', 1), ...many('a', 10, 'A>B'), ...many('b', 5, 'B>A')],
};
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
  players: [
    ...['Ana', 'Ben', 'Dov', 'Fox', 'Gil'].map((id) => player(id, 'L>T')),
    player('Cal', 'L'),
    player('Eve', 'L'),
    player('Hal', 'T', 'L'),
  ],
};
const S12b: StageInput = { ...S12, lineup: ids('L') };
const S13: StageInput = { seed: 13, cubes: offer('ABC'), players: [...many('a', 6, 'A>B'), player('Zed', 'C>A'), player('Yan', 'B>A')] };
const S14: StageInput = { seed: 15, cubes: offer('AB'), players: [player('Ana', 'A'), player('Ben', 'A'), player('Cal', 'B'), player('Dov', 'B')] };
const S15: StageInput = { seed: 2, cubes: offer('AB'), players: [player('Mia', '', 'A'), player('Ned', '', 'B'), ...many('n', 4, null)] };
const S16: StageInput = {
  seed: 4,
  cubes: offer('AB'),
  players: [...many('a', 3, 'A>B'), ...many('b', 3, 'B'), player('c1', '', 'A'), player('c2', '', 'B')],
};
const S17: StageInput = { seed: 5, cubes: offer('AB'), players: [...many('a', 6, 'A', 'B'), ...many('b', 10, 'A>B')] };

/** S18's thirty players (ENGINE.md section 22.1): id, ranking, marks, priority. */
const S18_BALLOTS: [PlayerId, string | null, string, number][] = [
  ['p01', 'F>D>B', 'E', 0],
  ['p02', 'D>B>F', 'E', 0],
  ['p03', 'C', 'FB', 0],
  ['p04', 'D>C>F', '', 1],
  ['p05', null, '', 0],
  ['p06', 'A>B>E>F', '', 0],
  ['p07', 'D>C>F>B>A>E', '', 0],
  ['p08', 'A>E>D>B>C', 'F', 0],
  ['p09', '', 'B', 0],
  ['p10', 'C>D>A>F>E', 'B', 0],
  ['p11', null, '', 0],
  ['p12', 'B>D>E', 'CF', 3],
  ['p13', 'D', 'FE', 0],
  ['p14', null, '', 0],
  ['p15', 'C>E', 'AB', 3],
  ['p16', 'D>F>B>A>E>C', '', 0],
  ['p17', 'A>E>B>D>C', '', 0],
  ['p18', 'E>D', '', 0],
  ['p19', '', '', 0],
  ['p20', 'F>B', 'EA', 0],
  ['p21', 'C>D>B>A>E', 'F', 0],
  ['p22', 'A>E>B', 'FD', 0],
  ['p23', 'C>B>F', 'E', 0],
  ['p24', '', 'D', 3],
  ['p25', 'F>A>B>D>E>C', '', 0],
  ['p26', 'B>A', '', 3],
  ['p27', 'E>C', 'FB', 0],
  ['p28', 'B', 'D', 0],
  ['p29', 'A>F>C>D>E', '', 0],
  ['p30', '', 'C', 0],
];
const S18: StageInput = {
  seed: 1657622685,
  cubes: offer('ABCDEF'),
  players: S18_BALLOTS.map(([id, ranking, avoid, priority]) => player(id, ranking, avoid, priority)),
};
/** S18 after p24 drops their only mark, on D. */
const S18_CHANGED = withBallot(S18, 'p24', '', '');

const E2: StageInput = { seed: 1, cubes: offer('ABC'), players: [...many('b', 11, 'B', 'A'), player('p1', 'C>A'), ...many('a', 4, 'A>B')] };

const FIXTURES: [string, StageInput][] = [
  ['S1', S1],
  ['S2', S2],
  ['S2b', S2b],
  ['S3', S3],
  ['S3b', S3b],
  ['S4', S4],
  ['S5', S5],
  ['S6', S6],
  ['S7', S7],
  ['S8', S8],
  ['S9', S9],
  ['S10', S10],
  ['S11', S11],
  ['S12', S12],
  ['S12b', S12b],
  ['S13', S13],
  ['S14', S14],
  ['S15', S15],
  ['S16', S16],
  ['S17', S17],
  ['S18', S18],
  ['S18 changed', S18_CHANGED],
  ['E2', E2],
];

// ---------- the module ----------

test('stage.ts exports exactly stageFlight, with the contract signature', () => {
  assert.deepEqual(Object.keys(stageModule).sort(), ['stageFlight']);
  const fn: StageFlightFn = stageFlight satisfies StageFlightFn;
  assert.equal(typeof fn, 'function');
});

// ---------- section 22.1, staging ----------

test('S1: two Cubes, sizes move for avoid marks', () => {
  const r = stage(S1);
  assert.deepEqual(r.plan, plan('aim-eight', [8, 8], [9, 7], 6, 10));
  assert.deepEqual(countOf(r), count(8000000, 16, 'AB', '', '', ['A 9000000, B 7000000; fill A, B']));
  assert.deepEqual(tablesOf(r), ['1 A: a4 a8 a5 a9 a7 a3 a2 a1 a6', '2 B: b3 b5 b2 b1 b7 b4 b6']);
  assert.deepEqual(r.totals, totals(16, 2, { first: 16 }));
  assert.deepEqual(r.alternatives, []);
  assert.deepEqual(r.notes, [note('sizes-moved-for-avoids', true, [], 'AB')]);
  assert.equal(r.lineupBy, 'vote');
});

test('S2: the vote picks the lineup, and the host sees the one with fewer avoided seats', () => {
  const r = stage(S2);
  assert.deepEqual(r.plan, plan('aim-eight', [8, 8], [10, 6], 6, 10));
  assert.deepEqual(
    countOf(r),
    count(8000000, 16, 'AB', 'C', 'C', [
      'A 11000000, B 5000000, C 0; elect A',
      'A 11000000, B 5000000, C 0; surplus A 3000000 of 11000000',
      'A 8000003, B 5000000, C 2999997; exclude C',
      'A 8000003, B 5000000, exhausted 2999997; fill B',
    ]),
  );
  assert.deepEqual(tablesOf(r), ['1 A: a10 a5 a9 a1 a6 a11 a7 a4 a3 a8', '2 B: b4 b1 b5 b3 b2 a2']);
  assert.deepEqual(r.totals, totals(16, 2, { first: 15, unranked: 1, avoided: 1 }));
  // The runner-up is the same lineup, so it is not listed twice.
  assert.deepEqual(r.alternatives, [alt('fewer-avoids', 'AC', 'B', 'C', 8, 0, 0)]);
  assert.deepEqual(r.notes, [
    note('sizes-moved-for-avoids', true, [], 'AB'),
    note('forced-avoid', true, ['a2'], '', [1]),
    note('fewer-avoids-lineup', true, [], 'CB', [1, 1, 0, 15, 8]),
  ]);
  expectRow(S2, r, 'a2', {
    table: 2,
    seat: 6,
    cube: 'B',
    rank: 0,
    avoided: true,
    carry: 1,
    code: 'forced-avoid',
    line: 16,
    misses: [full('A', 1, 'draw', 11, 10), notRunning('C', 2, 'votes')],
  });
  expectRow(S2, r, 'b1', { table: 2, seat: 2, cube: 'B', rank: 1, carry: 0, code: 'first-choice' });
  expectRow(S2, r, 'a10', { table: 1, seat: 1, cube: 'A', rank: 1, carry: 0, code: 'first-choice' });
  assert.equal(r.lineupBy, 'vote');
  // Tallies, worked by hand: byRank per rank 1 to 3, then avoid marks, runs, preset, seated, first choices seated.
  assert.deepEqual(r.tallies, [
    tally('A', [11, 5, 0], 0, true, false, 10, 10),
    tally('B', [5, 0, 0], 11, true, false, 6, 5),
    tally('C', [0, 11, 5], 0, false, false, 0, 0),
  ]);
});

test('S2b: S2 after the host switches to the fewer-avoids lineup', () => {
  const r = stage(S2b);
  assert.deepEqual(r.plan, plan('host-lineup', [8, 8], [8, 8], 6, 10));
  assert.equal(r.count, null);
  assert.deepEqual(tablesOf(r), ['1 A: a5 a9 a1 a6 a11 a7 a3 a8', '2 C: a10 b4 b1 b5 b3 a4 b2 a2']);
  // S2's price for the alternative.
  assert.deepEqual(r.totals, totals(16, 2, { first: 8, second: 3, third: 5 }));
  assert.deepEqual(r.alternatives, []);
  assert.deepEqual(r.notes, []);
  expectRow(S2b, r, 'b1', {
    table: 2,
    seat: 3,
    cube: 'C',
    rank: 3,
    carry: 1,
    code: 'later-choice',
    misses: [notRunning('B', 1, 'host'), full('A', 2, 'earlier-pass', 5, 0)],
  });
  expectRow(S2b, r, 'a10', { table: 2, seat: 1, cube: 'C', rank: 2, carry: 1, code: 'later-choice', misses: [full('A', 1, 'draw', 11, 8)] });
  assert.equal(r.lineupBy, 'host');
  assert.deepEqual(
    r.tallies.map((t) => [t.cubeId, t.runs, t.preset]),
    [
      ['A', true, true],
      ['B', false, false],
      ['C', true, true],
    ],
  );
});

test('S3: forced avoided seats, and a lineup with fewer', () => {
  const r = stage(S3);
  assert.deepEqual(r.plan, plan('aim-eight', [8, 8], [10, 6], 6, 10));
  assert.deepEqual(
    countOf(r),
    count(6500000, 13, 'AB', 'C', 'C', [
      'A 12000000, B 1000000, C 0; elect A',
      'A 12000000, B 1000000, C 0; surplus A 5500000 of 12000000',
      'A 6500004, B 1000000, C 0, exhausted 5499996; exclude C',
      'A 6500004, B 1000000, exhausted 5499996; fill B',
    ]),
  );
  assert.deepEqual(tablesOf(r), ['1 A: a12 a5 a10 a4 a11 a1 a6 a8 a7 a9', '2 B: n1 n2 a2 a3 Xan n3']);
  assert.deepEqual(r.totals, totals(16, 2, { first: 11, unranked: 2, noBallot: 3, avoided: 2 }));
  assert.deepEqual(r.alternatives, [alt('fewer-avoids', 'AC', 'B', 'C', 8, 1, 5)]);
  assert.deepEqual(r.notes, [
    note('avoids-all-but-one', true, ['Xan']),
    note('sizes-moved-for-avoids', true, [], 'AB'),
    note('forced-avoid', true, ['a2', 'a3'], '', [2]),
    note('fewer-avoids-lineup', true, [], 'CB', [1, 2, 1, 11, 8]),
  ]);
  const forced = (seat: number, line: number): RowSpec => ({
    table: 2,
    seat,
    cube: 'B',
    rank: 0,
    avoided: true,
    carry: 1,
    code: 'forced-avoid',
    line,
    misses: [full('A', 1, 'draw', 12, 10)],
  });
  expectRow(S3, r, 'a2', forced(3, 15));
  expectRow(S3, r, 'a3', forced(4, 16));
  expectRow(S3, r, 'Xan', { table: 2, seat: 5, cube: 'B', rank: 1, carry: 0, code: 'first-choice' });
  expectRow(S3, r, 'n1', { table: 2, seat: 1, cube: 'B', rank: 0, carry: 0, code: 'no-ballot' });
  assert.equal(r.lineupBy, 'vote');
});

test('S3b: S3 after the host switches', () => {
  const r = stage(S3b);
  assert.deepEqual(r.plan, plan('host-lineup', [8, 8], [8, 8], 6, 10));
  assert.equal(r.count, null);
  assert.deepEqual(tablesOf(r), ['1 A: a12 a10 a4 a11 a1 a6 a7 a9', '2 C: a5 n1 n2 a2 a8 a3 Xan n3']);
  // S3's price for the alternative.
  assert.deepEqual(r.totals, totals(16, 2, { first: 8, unranked: 5, noBallot: 3, avoided: 1 }));
  assert.deepEqual(r.alternatives, []);
  assert.deepEqual(r.notes, [note('avoids-all-but-one', true, ['Xan']), note('forced-avoid', true, ['Xan'], '', [1])]);
  expectRow(S3b, r, 'Xan', {
    table: 2,
    seat: 7,
    cube: 'C',
    rank: 0,
    avoided: true,
    carry: 1,
    code: 'avoids-all-running',
    misses: [notRunning('B', 1, 'host')],
  });
  assert.equal(r.lineupBy, 'host');
});

test('S4: one table, an exact tie settled by avoid marks', () => {
  const r = stage(S4);
  assert.deepEqual(r.plan, plan('one-table', [6], [6], 6, 6));
  assert.deepEqual(countOf(r), count(6000000, 6, 'B', 'A', 'A', ['A 3000000, B 3000000; exclude A (tie B, A by avoids)', 'B 6000000; fill B']));
  assert.deepEqual(tablesOf(r), ['1 B: a1 b3 b1 b2 a2 a3']);
  assert.deepEqual(r.totals, totals(6, 1, { first: 3, second: 3 }));
  // No fewer-avoids: Bramble already has the fewest avoided seats.
  assert.deepEqual(r.alternatives, [alt('runner-up', 'A', 'B', 'A', 3, 3, 3)]);
  assert.deepEqual(r.notes, []);
  expectRow(S4, r, 'a1', { table: 1, seat: 1, cube: 'B', rank: 2, carry: 0, code: 'later-choice', misses: [notRunning('A', 1, 'avoids')] });
  expectRow(S4, r, 'b1', { table: 1, seat: 3, cube: 'B', rank: 1, carry: 0, code: 'first-choice' });
  assert.equal(r.lineupBy, 'tie');
});

test('S4: one ballot moves the lineup only by settling an exact tie', () => {
  // Without b1's mark, Bramble still runs.
  assert.equal(cubesOf(stage(withBallot(S4, 'b1', 'B'))), 'B');
  // Without all three marks the tie goes to the draw, and Arcana runs.
  const unmarked = ['b1', 'b2', 'b3'].reduce((input, id) => withBallot(input, id, 'B'), S4);
  assert.equal(cubesOf(stage(unmarked)), 'A');
  // One mark alone settles the tie: with only b1's mark, Bramble runs.
  const onlyB1 = ['b2', 'b3'].reduce((input, id) => withBallot(input, id, 'B'), S4);
  assert.equal(cubesOf(stage(onlyB1)), 'B');
});

test('S5: one table, an avoid mark does not veto', () => {
  const r = stage(S5);
  assert.deepEqual(r.plan, plan('one-table', [8], [8], 8, 8));
  assert.deepEqual(
    countOf(r),
    count(8000000, 8, 'A', 'BC', 'CB', ['A 7000000, B 0, C 1000000; exclude B', 'A 7000000, C 1000000; exclude C', 'A 7000000, exhausted 1000000; fill A']),
  );
  assert.deepEqual(tablesOf(r), ['1 A: Xan a6 a1 a7 a4 a5 a2 a3']);
  assert.deepEqual(r.totals, totals(8, 1, { first: 7, unranked: 1, avoided: 1 }));
  assert.deepEqual(r.alternatives, [alt('fewer-avoids', 'C', 'A', 'C', 1, 0, 0)]);
  assert.deepEqual(r.notes, [
    note('avoids-all-but-one', true, ['Xan']),
    note('forced-avoid', true, ['Xan'], '', [1]),
    note('fewer-avoids-lineup', true, [], 'CA', [1, 1, 0, 7, 1]),
  ]);
  expectRow(S5, r, 'Xan', {
    table: 1,
    seat: 1,
    cube: 'A',
    rank: 0,
    avoided: true,
    carry: 1,
    code: 'avoids-all-running',
    misses: [notRunning('C', 1, 'votes')],
  });
  expectRow(S5, r, 'a1', { table: 1, seat: 3, cube: 'A', rank: 1, carry: 0, code: 'first-choice' });
  assert.equal(r.lineupBy, 'vote');
});

test('S6: priority at a full table', () => {
  const r = stage(S6);
  assert.deepEqual(r.plan, plan('aim-eight', [8, 8], [8, 8], 6, 10));
  assert.deepEqual(countOf(r), count(8000000, 16, 'AB', '', '', ['A 11000000, B 5000000; fill A, B']));
  assert.deepEqual(tablesOf(r), ['1 A: a2 Pia a3 a1 a9 a5 a4 a10', '2 B: a6 b1 b3 a7 a8 b4 b5 b2']);
  assert.deepEqual(r.totals, totals(16, 2, { first: 13, second: 3 }));
  assert.deepEqual(r.alternatives, []);
  assert.deepEqual(r.notes, []);
  expectRow(S6, r, 'Pia', { table: 1, seat: 2, cube: 'A', rank: 1, carry: 0, code: 'first-choice' });
  for (const [id, seat] of [
    ['a6', 1],
    ['a7', 4],
    ['a8', 5],
  ] as const) {
    expectRow(S6, r, id, { table: 2, seat, cube: 'B', rank: 2, carry: 1, code: 'later-choice', misses: [full('A', 1, 'draw', 11, 8)] });
  }
  expectRow(S6, r, 'b1', { table: 2, seat: 2, cube: 'B', rank: 1, carry: 0, code: 'first-choice' });
  assert.equal(r.lineupBy, 'vote');
});

test('S7: a featured seat and a lock fill every table', () => {
  const r = stage(S7);
  assert.deepEqual(r.plan, plan('aim-eight', [6, 8], [6, 8], 6, 10));
  assert.deepEqual(countOf(r), count(7000000, 14, 'CB', '', 'A', ['A 8000000, B 6000000, C 0; preset C, B']));
  assert.deepEqual(tablesOf(r), ['1 C: Fay p2 p4 p1 p3 p6', '2 B: p5 q6 q1 q5 q4 Gus q2 q3']);
  assert.deepEqual(r.totals, totals(14, 2, { first: 6, second: 1, third: 5, unranked: 2, avoided: 1 }));
  assert.deepEqual(r.alternatives, []);
  assert.deepEqual(r.notes, [
    note('presets-took-lineup', false, [], 'CB'),
    note('forced-avoid', true, ['Gus'], '', [1]),
    note('lock-on-avoided', true, ['Gus']),
  ]);
  expectRow(S7, r, 'Fay', { table: 1, seat: 1, cube: 'C', rank: 0, carry: 1, code: 'featured' });
  expectRow(S7, r, 'Gus', { table: 2, seat: 6, cube: 'B', rank: 0, avoided: true, carry: 1, code: 'locked' });
  expectRow(S7, r, 'p5', { table: 2, seat: 1, cube: 'B', rank: 2, carry: 0, code: 'later-choice', misses: [notRunning('A', 1, 'host')] });
  assert.equal(r.lineupBy, 'host');
  assert.deepEqual(r.tallies, [
    tally('A', [8, 6, 0], 0, false, false, 0, 0),
    tally('B', [6, 7, 0], 1, true, true, 8, 6),
    tally('C', [0, 0, 6], 0, true, true, 6, 0),
  ]);
});

test('S7 with its Cubes as the host lineup: no count, so no presets-took-lineup note (section 5)', () => {
  // Contract fix, engine wave 2: the note comes only with a count, though the presets cover every table here too.
  const r = stage({ ...S7, lineup: ['C', 'B'] });
  assert.equal(r.count, null);
  assert.deepEqual(r.notes, [note('forced-avoid', true, ['Gus'], '', [1]), note('lock-on-avoided', true, ['Gus'])]);
  assert.equal(r.lineupBy, 'host');
});

test('S8: three players', () => {
  const r = stage(S8);
  assert.deepEqual(r.plan, plan('one-table', [3], [3], 3, 3));
  assert.deepEqual(countOf(r), count(3000000, 3, 'B', 'A', 'A', ['A 1000000, B 2000000; exclude A', 'B 2000000, exhausted 1000000; fill B']));
  assert.deepEqual(tablesOf(r), ['1 B: Bo Ada Cy']);
  assert.deepEqual(r.totals, totals(3, 1, { first: 2, unranked: 1 }));
  assert.deepEqual(r.alternatives, [alt('runner-up', 'A', 'B', 'A', 1, 0, 1)]);
  assert.deepEqual(r.notes, [note('small-pod', false, [], '', [3])]);
  // Arcana, the only Cube Bo ranked, sat out, so Bo keeps priority 0.
  expectRow(S8, r, 'Bo', { table: 1, seat: 1, cube: 'B', rank: 0, carry: 0, code: 'unranked', misses: [notRunning('A', 1, 'votes')] });
  assert.equal(r.lineupBy, 'vote');
});

test('S9: twenty players, two avoided seats are the fewest', () => {
  const r = stage(S9);
  assert.deepEqual(r.plan, plan('aim-eight', [8, 6, 6], [8, 6, 6], 6, 10));
  assert.deepEqual(countOf(r), count(6666666, 20, 'ABC', '', '', ['A 10000000, B 10000000, C 0; fill A, B, C']));
  assert.deepEqual(tablesOf(r), ['1 A: a10 a9 a2 a7 a3 a5 a8 a6', '2 B: b1 b9 b4 b7 b2 b5', '3 C: a1 b6 b8 b3 a4 b10']);
  assert.deepEqual(r.totals, totals(20, 3, { first: 14, second: 4, unranked: 2, avoided: 2 }));
  assert.deepEqual(r.alternatives, []);
  assert.deepEqual(r.notes, [
    note('count-edge', true, [], '', [3, 2, 3]),
    note('avoids-all-but-one', true, ['a1', 'a10', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']),
    note('forced-avoid', true, ['a1', 'a4'], '', [2]),
  ]);
  const forced = (seat: number, line: number): RowSpec => ({
    table: 3,
    seat,
    cube: 'C',
    rank: 0,
    avoided: true,
    carry: 1,
    code: 'forced-avoid',
    line,
    misses: [full('A', 1, 'draw', 10, 8)],
  });
  expectRow(S9, r, 'a1', forced(1, 19));
  expectRow(S9, r, 'a4', forced(5, 20));
  assert.equal(r.lineupBy, 'vote');
});

test('S10: fourteen players, 8 and 6, the draw orders a tie', () => {
  const r = stage(S10);
  assert.deepEqual(r.plan, plan('aim-eight', [8, 6], [8, 6], 6, 10));
  assert.deepEqual(countOf(r), count(7000000, 14, 'BA', '', '', ['A 7000000, B 7000000; fill B, A']));
  assert.deepEqual(tablesOf(r), ['1 B: b6 b5 b1 a2 b3 b4 b2 b7', '2 A: a4 a1 a6 a7 a5 a3']);
  assert.deepEqual(r.totals, totals(14, 2, { first: 13, unranked: 1 }));
  assert.deepEqual(r.alternatives, []);
  assert.deepEqual(r.notes, []);
  expectRow(S10, r, 'a2', { table: 1, seat: 4, cube: 'B', rank: 0, carry: 1, code: 'unranked', misses: [full('A', 1, 'draw', 7, 6)] });
  assert.equal(r.lineupBy, 'vote');
});

test('S11: no ballots', () => {
  const r = stage(S11);
  assert.deepEqual(r.plan, plan('one-table', [8], [8], 8, 8));
  assert.deepEqual(
    countOf(r),
    count(1, 0, 'A', 'BC', 'CB', ['A 0, B 0, C 0; exclude B (tie A, C, B by draw)', 'A 0, C 0; exclude C (tie A, C by draw)', 'A 0; fill A']),
  );
  assert.deepEqual(tablesOf(r), ['1 A: n5 n2 n6 n1 n8 n3 n4 n7']);
  assert.deepEqual(r.totals, totals(8, 1, { noBallot: 8 }));
  assert.deepEqual(r.alternatives, [alt('runner-up', 'C', 'A', 'C', 0, 0, 0)]);
  assert.deepEqual(r.notes, [note('no-ballots', false)]);
  expectRow(S11, r, 'n1', { table: 1, seat: 4, cube: 'A', rank: 0, carry: 0, code: 'no-ballot' });
  assert.equal(r.lineupBy, 'no-ballots');
});

test('S12: one table, Lantern or Thicket', () => {
  const r = stage(S12);
  assert.deepEqual(r.plan, plan('one-table', [8], [8], 8, 8));
  assert.deepEqual(countOf(r), count(8000000, 8, 'L', 'T', 'T', ['L 7000000, T 1000000; exclude T', 'L 7000000, exhausted 1000000; fill L']));
  assert.deepEqual(tablesOf(r), ['1 L: Dov Cal Ana Ben Eve Gil Hal Fox']);
  assert.deepEqual(r.totals, totals(8, 1, { first: 7, unranked: 1, avoided: 1 }));
  assert.deepEqual(r.alternatives, [alt('fewer-avoids', 'T', 'L', 'T', 1, 0, 2)]);
  assert.deepEqual(r.notes, [note('forced-avoid', true, ['Hal'], '', [1]), note('fewer-avoids-lineup', true, [], 'TL', [1, 1, 0, 7, 1])]);
  expectRow(S12, r, 'Hal', {
    table: 1,
    seat: 7,
    cube: 'L',
    rank: 0,
    avoided: true,
    carry: 1,
    code: 'avoids-all-running',
    misses: [notRunning('T', 1, 'votes')],
  });
  expectRow(S12, r, 'Ana', { table: 1, seat: 3, cube: 'L', rank: 1, carry: 0, code: 'first-choice' });
  expectRow(S12, r, 'Cal', { table: 1, seat: 2, cube: 'L', rank: 1, carry: 0, code: 'first-choice' });
  assert.equal(r.lineupBy, 'vote');
});

test('S12: one mark does not move the night, and Thicket is one action away', () => {
  assert.equal(cubesOf(stage(withBallot(S12, 'Hal', 'T'))), 'L');
  const thicket = stage({ ...S12, lineup: ids('T') });
  assert.deepEqual(thicket.totals, totals(8, 1, { first: 1, second: 5, unranked: 2 }));
});

test('S12b: S12 with the host lineup', () => {
  const r = stage(S12b);
  assert.deepEqual(r.plan, plan('host-lineup', [8], [8], 8, 8));
  assert.equal(r.count, null);
  assert.deepEqual(tablesOf(r), ['1 L: Dov Cal Ana Ben Eve Gil Hal Fox']);
  assert.deepEqual(r.totals, totals(8, 1, { first: 7, unranked: 1, avoided: 1 }));
  assert.deepEqual(r.alternatives, []);
  assert.deepEqual(r.notes, [note('forced-avoid', true, ['Hal'], '', [1])]);
  expectRow(S12b, r, 'Hal', {
    table: 1,
    seat: 7,
    cube: 'L',
    rank: 0,
    avoided: true,
    carry: 1,
    code: 'avoids-all-running',
    misses: [notRunning('T', 1, 'host')],
  });
  assert.equal(r.lineupBy, 'host');
  // A Cube in the host lineup is a preset in its tally.
  assert.deepEqual(r.tallies, [tally('L', [7, 0], 1, true, true, 8, 7), tally('T', [1, 5], 0, false, false, 0, 0)]);
});

test('S13: carry after a long-shot first choice', () => {
  const r = stage(S13);
  assert.deepEqual(r.plan, plan('one-table', [8], [8], 8, 8));
  assert.deepEqual(
    countOf(r),
    count(8000000, 8, 'A', 'BC', 'CB', [
      'A 6000000, B 1000000, C 1000000; exclude B (tie C, B by draw)',
      'A 7000000, C 1000000; exclude C',
      'A 8000000; fill A',
    ]),
  );
  assert.deepEqual(tablesOf(r), ['1 A: a5 Zed a1 Yan a3 a4 a6 a2']);
  assert.deepEqual(r.totals, totals(8, 1, { first: 6, second: 2 }));
  assert.deepEqual(r.alternatives, [alt('runner-up', 'C', 'A', 'C', 1, 0, 7)]);
  // The draw tie held no running Cube, and counted with Cinder out in Bramble's place Arcana still runs, so
  // no lineup-by-draw note.
  assert.deepEqual(r.notes, []);
  expectRow(S13, r, 'Zed', { table: 1, seat: 2, cube: 'A', rank: 2, carry: 0, code: 'later-choice', misses: [notRunning('C', 1, 'votes')] });
  expectRow(S13, r, 'Yan', { table: 1, seat: 4, cube: 'A', rank: 2, carry: 0, code: 'later-choice', misses: [notRunning('B', 1, 'votes')] });
  expectRow(S13, r, 'a1', { table: 1, seat: 3, cube: 'A', rank: 1, carry: 0, code: 'first-choice' });
  assert.equal(r.lineupBy, 'vote');
});

test('S14: one table, a tie only the draw settles', () => {
  const r = stage(S14);
  assert.deepEqual(r.plan, plan('one-table', [4], [4], 4, 4));
  assert.deepEqual(countOf(r), count(4000000, 4, 'A', 'B', 'B', ['A 2000000, B 2000000; exclude B (tie A, B by draw)', 'A 2000000, exhausted 2000000; fill A']));
  assert.deepEqual(tablesOf(r), ['1 A: Ben Ana Cal Dov']);
  assert.deepEqual(r.totals, totals(4, 1, { first: 2, unranked: 2 }));
  assert.deepEqual(r.alternatives, [alt('runner-up', 'B', 'A', 'B', 2, 0, 2)]);
  assert.deepEqual(r.notes, [note('small-pod', false, [], '', [4]), note('lineup-by-draw', true, [], 'AB')]);
  expectRow(S14, r, 'Cal', { table: 1, seat: 3, cube: 'A', rank: 0, carry: 0, code: 'unranked', misses: [notRunning('B', 1, 'draw')] });
  expectRow(S14, r, 'Ana', { table: 1, seat: 2, cube: 'A', rank: 1, carry: 0, code: 'first-choice' });
  assert.equal(r.lineupBy, 'tie');
});

test('S15: one table, nobody ranks a Cube', () => {
  const r = stage(S15);
  assert.deepEqual(r.plan, plan('one-table', [6], [6], 6, 6));
  assert.deepEqual(countOf(r), count(1, 0, 'B', 'A', 'A', ['A 0, B 0; exclude A (tie B, A by draw)', 'B 0; fill B']));
  assert.deepEqual(tablesOf(r), ['1 B: n4 Ned n1 Mia n3 n2']);
  assert.deepEqual(r.totals, totals(6, 1, { noRanking: 2, noBallot: 4, avoided: 1 }));
  // No fewer-avoids: either Cube puts one player on a Cube they marked.
  assert.deepEqual(r.alternatives, [alt('runner-up', 'A', 'B', 'A', 0, 1, 0)]);
  assert.deepEqual(r.notes, [note('no-ballots', false), note('forced-avoid', true, ['Ned'], '', [1])]);
  expectRow(S15, r, 'Ned', { table: 1, seat: 2, cube: 'B', rank: 0, avoided: true, carry: 1, code: 'avoids-all-running' });
  expectRow(S15, r, 'Mia', { table: 1, seat: 4, cube: 'B', rank: 0, carry: 0, code: 'no-ranking' });
  assert.equal(r.lineupBy, 'no-ballots');
});

test('S16: one table, a draw settles a tie, and a player sits at a Cube they marked', () => {
  const r = stage(S16);
  assert.deepEqual(r.plan, plan('one-table', [8], [8], 8, 8));
  assert.deepEqual(countOf(r), count(6000000, 6, 'A', 'B', 'B', ['A 3000000, B 3000000; exclude B (tie A, B by draw)', 'A 3000000, exhausted 3000000; fill A']));
  assert.deepEqual(tablesOf(r), ['1 A: c2 a1 b3 b1 b2 a2 a3 c1']);
  assert.deepEqual(r.totals, totals(8, 1, { first: 3, unranked: 3, noRanking: 2, avoided: 1 }));
  assert.deepEqual(r.alternatives, [alt('runner-up', 'B', 'A', 'B', 3, 1, 0)]);
  assert.deepEqual(r.notes, [note('lineup-by-draw', true, [], 'AB'), note('forced-avoid', true, ['c1'], '', [1])]);
  expectRow(S16, r, 'c1', { table: 1, seat: 8, cube: 'A', rank: 0, avoided: true, carry: 1, code: 'avoids-all-running' });
  expectRow(S16, r, 'b1', { table: 1, seat: 4, cube: 'A', rank: 0, carry: 0, code: 'unranked', misses: [notRunning('B', 1, 'draw')] });
  expectRow(S16, r, 'a1', { table: 1, seat: 2, cube: 'A', rank: 1, carry: 0, code: 'first-choice' });
  assert.equal(r.lineupBy, 'tie');
});

test('S17: seats held for players with nowhere else to go', () => {
  const r = stage(S17);
  assert.deepEqual(r.plan, plan('aim-eight', [8, 8], [8, 8], 6, 10));
  assert.deepEqual(countOf(r), count(8000000, 16, 'AB', '', '', ['A 16000000, B 0; fill A, B']));
  assert.deepEqual(tablesOf(r), ['1 A: a6 a1 a4 b2 a5 a2 a3 b10', '2 B: b7 b1 b4 b3 b9 b6 b8 b5']);
  assert.deepEqual(r.totals, totals(16, 2, { first: 8, second: 8 }));
  assert.deepEqual(r.alternatives, []);
  assert.deepEqual(r.notes, []);
  // The guard kept Arcana's open seats for a1 to a6, so b8's miss is held, with no wanted or open.
  expectRow(S17, r, 'b8', { table: 2, seat: 7, cube: 'B', rank: 2, carry: 1, code: 'later-choice', misses: [held('A', 1)] });
  expectRow(S17, r, 'b7', { table: 2, seat: 1, cube: 'B', rank: 2, carry: 1, code: 'later-choice', misses: [full('A', 1, 'draw', 16, 8)] });
  assert.equal(r.lineupBy, 'vote');
});

test('S18: one mark moves the lineup through an election that marks decided', () => {
  const r = stage(S18);
  assert.deepEqual(r.plan, plan('aim-eight', [8, 8, 8, 6], [8, 8, 8, 6], 6, 10));
  assert.deepEqual(
    countOf(r),
    count(5750000, 23, 'CDAB', 'EF', 'FE', [
      'A 5000000, B 3000000, C 5000000, D 5000000, E 2000000, F 3000000; exclude E',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; elect C',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; elect D',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; surplus C 250000 of 6000000',
      'A 5041666, B 3083332, C 5750004, D 6000000, F 3000000, exhausted 124998; surplus D 250000 of 6000000',
      'A 5041666, B 3124998, C 5750004, D 5750004, F 3124998, exhausted 208330; exclude F (tie B, F by earlier-count)',
      'A 6041666, B 5208330, C 5750004, D 5750004, exhausted 249996; fill A, B',
    ]),
  );
  assert.deepEqual(
    r.tallies.map((t) => `${t.cubeId} ${t.avoids}`),
    ['A 2', 'B 5', 'C 2', 'D 3', 'E 5', 'F 7'],
  );
  assert.equal(cubesOf(r), 'CDAB');
  assert.deepEqual(
    r.seating.tables.map((t) => t.seats.length),
    [8, 8, 8, 6],
  );
  assert.deepEqual(r.totals, totals(30, 4, { first: 18, second: 5, noRanking: 4, noBallot: 3 }));
  assert.deepEqual(r.alternatives, [alt('runner-up', 'CDAF', 'B', 'F', 18, 0, 1)]);
  assert.deepEqual(r.notes, []);
  assert.equal(r.lineupBy, 'vote');

  // p24 drops their mark on D: stage 2 elects D by the draw, and at stage 6 the earlier count favors F. The
  // draw that put D's surplus first picked F over B: counted with C elected first, B runs. So the host gets
  // the note, naming D and C in election order (section 5), though no exclusion tie holds them.
  const moved = stage(S18_CHANGED);
  assert.deepEqual(
    countOf(moved),
    count(5750000, 23, 'DCAF', 'EB', 'BE', [
      'A 5000000, B 3000000, C 5000000, D 5000000, E 2000000, F 3000000; exclude E',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; elect D',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; elect C',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; surplus D 250000 of 6000000',
      'A 5000000, B 3041666, C 6000000, D 5750004, F 3124998, exhausted 83332; surplus C 250000 of 6000000',
      'A 5041666, B 3124998, C 5750004, D 5750004, F 3124998, exhausted 208330; exclude B (tie F, B by earlier-count)',
      'A 6083332, C 5750004, D 5750004, F 3208330, exhausted 2208330; fill A, F',
    ]),
  );
  assert.equal(moved.tallies.find((t) => t.cubeId === 'D')?.avoids, 2);
  assert.equal(cubesOf(moved), 'DCAF');
  assert.deepEqual(moved.totals, totals(30, 4, { first: 18, second: 4, unranked: 1, noRanking: 4, noBallot: 3 }));
  assert.deepEqual(moved.alternatives, [alt('runner-up', 'DCAB', 'F', 'B', 18, 0, 0)]);
  assert.deepEqual(moved.notes, [note('lineup-by-draw', true, [], 'DC')]);
  assert.equal(moved.lineupBy, 'vote');
  // No exclusion in either count has an avoids tie note: the move came through an election order.
  for (const staged of [r, moved]) {
    assert.ok(staged.count !== null);
    for (const step of staged.count.stages) assert.ok(step.action.kind !== 'exclude' || step.action.tie?.by !== 'avoids', stageLine(step));
  }
});

test('E2 staging (section 22.4): the count elects Bramble and fills Arcana', () => {
  const r = stage(E2);
  assert.deepEqual(r.plan, plan('aim-eight', [8, 8], [10, 6], 6, 10));
  assert.deepEqual(
    countOf(r),
    count(8000000, 16, 'BA', 'C', 'C', [
      'A 4000000, B 11000000, C 1000000; elect B',
      'A 4000000, B 11000000, C 1000000; surplus B 3000000 of 11000000',
      'A 4000000, B 8000003, C 1000000, exhausted 2999997; exclude C',
      'A 5000000, B 8000003, exhausted 2999997; fill A',
    ]),
  );
  assert.deepEqual(tablesOf(r), ['1 B: b4 b8 b11 b7 b9 b2 b10 b3 b1 b6', '2 A: p1 a4 a2 a1 a3 b5']);
  assert.deepEqual(r.totals, totals(16, 2, { first: 14, second: 1, unranked: 1, avoided: 1 }));
  assert.deepEqual(r.alternatives, [alt('fewer-avoids', 'BC', 'A', 'C', 9, 0, 7)]);
  assert.deepEqual(r.notes, [
    note('sizes-moved-for-avoids', true, [], 'BA'),
    note('forced-avoid', true, ['b5'], '', [1]),
    note('fewer-avoids-lineup', true, [], 'CA', [1, 1, 0, 14, 9]),
  ]);
  expectRow(E2, r, 'p1', { table: 2, seat: 1, cube: 'A', rank: 2, carry: 0, code: 'later-choice', misses: [notRunning('C', 1, 'votes')] });
  expectRow(E2, r, 'b5', {
    table: 2,
    seat: 6,
    cube: 'A',
    rank: 0,
    avoided: true,
    carry: 1,
    code: 'forced-avoid',
    line: 16,
    misses: [full('B', 1, 'draw', 11, 10)],
  });
  assert.equal(r.lineupBy, 'vote');
});

// ---------- section 5, count notes and the fewer-avoids order ----------

test('count notes: presets that fill every table give presets-took-lineup alone, even when nobody ranked a Cube', () => {
  // Contract fix, engine testers (SS-1, conf-staging-1): no-ballots would say avoid marks and the draw chose the
  // lineup, but the presets did. Each night: no ballot ranks a Cube, the presets fill every table, a Cube sits out.
  const twelve = Array.from({ length: 12 }, (_, i) => player(`n${String(i + 1).padStart(2, '0')}`, i % 2 === 0 ? null : ''));
  const nights: [string, StageInput, StageNote[]][] = [
    [
      'one table, one lock',
      { seed: 1, cubes: offer('ABC'), players: many('n', 4, null), locks: [lock('n1', 'A')] },
      [note('small-pod', false, [], '', [4]), note('presets-took-lineup', false, [], 'A')],
    ],
    [
      'two tables, a lock and a featured seat',
      { seed: 2, cubes: offer('ABC'), players: twelve, locks: [lock('n01', 'A')], featured: lock('n02', 'B') },
      [note('count-edge', true, [], '', [2, 1, 2]), note('presets-took-lineup', false, [], 'BA')],
    ],
    [
      'one table, a featured seat, and a player on a Cube they marked',
      { seed: 31, cubes: offer('AB'), players: [player('Fay', null), player('Mia', '', 'A'), ...many('n', 4, null)], featured: lock('Fay', 'A') },
      [note('presets-took-lineup', false, [], 'A'), note('forced-avoid', true, ['Mia'], '', [1])],
    ],
  ];
  for (const [label, input, notes] of nights) {
    const r = stage(input, {}, label);
    assert.ok(r.count !== null, label);
    assert.deepEqual([r.count.valid, r.count.stages.map((step) => step.action.kind)], [0, ['preset']], label);
    assert.deepEqual(r.notes, notes, label);
    assert.equal(r.lineupBy, 'host', label);
  }
});

/** The tie notes of a staging's count, one line each: 'B, C by draw'. */
const tiesOf = (r: StageResult): string[] =>
  (r.count?.stages ?? []).flatMap((step) => (step.action.kind === 'exclude' && step.action.tie !== null ? [`${step.action.tie.cubes.join(', ')} by ${step.action.tie.by}`] : []));

/** SS-4 from the engine stress tests: Bramble and Cinder tie on 1 vote; Bea's ballot moves on to Drift, Cal's to Arcana. */
const SS4 = (seed: number, cubes = 'ABCD'): StageInput => ({
  seed,
  cubes: offer(cubes),
  players: [...many('a', 3, 'A'), ...many('d', 3, 'D'), player('Bea', 'B>D'), player('Cal', 'C>A')],
});

test('count notes: a draw between two Cubes that both go out still picks the lineup through their ballots (SS-4)', () => {
  // Whichever of Bramble and Cinder the draw puts out first hands its ballot on first, so that Cube leads at
  // stage 2 and wins the tie at 4 votes each on the earlier count. Neither tied Cube runs, yet the draw chose
  // the lineup, so both nights note it, naming the tied Cubes; lineupBy stays vote.
  const nights: [number, string, string[], StageNote][] = [
    [
      1,
      'D',
      [
        'A 3000000, B 1000000, C 1000000, D 3000000; exclude B (tie C, B by draw)',
        'A 3000000, C 1000000, D 4000000; exclude C',
        'A 4000000, D 4000000; exclude A (tie D, A by earlier-count)',
        'D 4000000, exhausted 4000000; fill D',
      ],
      note('lineup-by-draw', true, [], 'CB'),
    ],
    [
      2,
      'A',
      [
        'A 3000000, B 1000000, C 1000000, D 3000000; exclude C (tie B, C by draw)',
        'A 4000000, B 1000000, D 3000000; exclude B',
        'A 4000000, D 4000000; exclude D (tie A, D by earlier-count)',
        'A 4000000, exhausted 4000000; fill A',
      ],
      note('lineup-by-draw', true, [], 'BC'),
    ],
  ];
  for (const [seed, runs, stages, drawNote] of nights) {
    const r = stage(SS4(seed), {}, `seed ${seed}`);
    assert.deepEqual(countOf(r).stages, stages, `seed ${seed}`);
    assert.equal(cubesOf(r), runs, `seed ${seed}`);
    assert.deepEqual(r.notes, [drawNote], `seed ${seed}`);
    assert.equal(r.lineupBy, 'vote', `seed ${seed}`);
  }
});

test('count notes: the draw check counts again at most once per Cube on offer, then names the tie it could not finish', () => {
  // One table: a1 to a3 rank Arcana, and one player ranks each other Cube alone. Those Cubes tie on 1 vote at
  // every stage until only Arcana is left, so Arcana runs whatever the draw does, but proving it takes one count
  // per Cube a tie could put out instead: 2 + 1 with 4 Cubes, 3 + 2 + 1 with 5, 4 + 3 + 2 + 1 with 6.
  const night = (cubes: string): StageInput => ({
    seed: 3,
    cubes: offer(cubes),
    players: [...many('a', 3, 'A'), ...ids(cubes.slice(1)).map((id) => player(`${id.toLowerCase()}1`, id))],
  });
  const cases: [string, string[], StageNote[]][] = [
    // 3 counts of the 4 allowed: every flip checked, none changes the lineup, no note.
    ['ABCD', ['B, D, C by draw', 'B, D by draw'], []],
    // 5 counts check the first two ties; none is left for the third, so it is named.
    ['ABCDE', ['B, D, E, C by draw', 'B, D, E by draw', 'B, D by draw'], [note('lineup-by-draw', true, [], 'BD')]],
    // 4 counts check the first tie and 2 of the second's 3; that tie is named.
    ['ABCDEF', ['B, F, D, E, C by draw', 'B, F, D, E by draw', 'B, F, D by draw', 'B, F by draw'], [note('lineup-by-draw', true, [], 'BFDE')]],
  ];
  for (const [cubes, ties, notes] of cases) {
    const r = stage(night(cubes), {}, cubes);
    assert.deepEqual(tiesOf(r), ties, cubes);
    assert.equal(cubesOf(r), 'A', cubes);
    assert.deepEqual(r.notes, notes, cubes);
    assert.equal(r.lineupBy, 'vote', cubes);
  }
});

test('count notes: ties on 0 votes need no count, so Cubes nobody ranked do not use up the draw check', () => {
  // SS-4 with five more Cubes nobody ranks. They go out first, four times on the draw at 0 votes; no vote sits on
  // them, so their order cannot change the lineup. Counting those flips would take 4 + 3 + 2 + 1 = 10 counts, more
  // than the 9 allowed, and the note would name two of them. With the skip, the check reaches Bramble and Cinder.
  const nights: [number, string, string[], StageNote][] = [
    [1, 'D', ['E, F, G, H, I by draw', 'E, F, G, H by draw', 'E, F, G by draw', 'E, F by draw', 'C, B by draw', 'D, A by earlier-count'], note('lineup-by-draw', true, [], 'CB')],
    [2, 'A', ['G, F, H, I, E by draw', 'G, F, H, I by draw', 'G, F, H by draw', 'G, F by draw', 'B, C by draw', 'A, D by earlier-count'], note('lineup-by-draw', true, [], 'BC')],
  ];
  for (const [seed, runs, ties, drawNote] of nights) {
    const r = stage(SS4(seed, 'ABCDEFGHI'), {}, `seed ${seed}`);
    assert.deepEqual(tiesOf(r), ties, `seed ${seed}`);
    assert.equal(cubesOf(r), runs, `seed ${seed}`);
    assert.deepEqual(r.notes, [drawNote], `seed ${seed}`);
  }
});

// The drawn Cubes of an exclusion (section 5): the excluded Cube and every Cube of its tie level with it on
// votes at every stage so far and on avoid marks. Inside a tie noted avoids or earlier-count, only the draw
// set those apart, so the draw can pick the lineup there too (the 2026-12-10 draw review).

/** The misses of one player's row. */
const missesOf = (r: StageResult, id: PlayerId): Miss[] => r.rows.find((row) => row.playerId === id)?.reason.misses ?? [];

/** The host's sentences for one player's row, with the names of the review nights. */
function hostText(r: StageResult, id: PlayerId): string {
  const row = r.rows.find((x) => x.playerId === id);
  assert.ok(row, `no row for ${id}`);
  const names = { cubes: new Map([...Object.entries(NAMES), ['E', 'Ember']]), players: new Map<PlayerId, string>() };
  return reasonText(row, names, { tables: r.plan.tables, players: r.rows.length, lineupBy: r.lineupBy }).host;
}

test('count notes: a tie noted avoids can hold Cubes only the draw set apart, and when one runs the draw is noted and the miss reads draw', () => {
  // Two tables. Arcana, Bramble and Ember each have 4 first choices; e4 also marks Arcana and Bramble, so
  // Ember wins the tie on marks, and only the draw sets Arcana and Bramble apart: it picks the second table.
  const night = (seed: number): StageInput => ({
    seed,
    cubes: [...offer('AB'), { id: 'E', name: 'Ember' }],
    players: [...many('a', 4, 'A'), ...many('b', 4, 'B'), ...many('e', 3, 'E'), player('e4', 'E', 'AB')],
  });
  const nights: [number, string, string, PlayerId, string][] = [
    [0, 'EA', 'A 4000000, B 4000000, E 4000000; exclude B (tie E, A, B by avoids)', 'b2', 'AB'],
    [2, 'EB', 'A 4000000, B 4000000, E 4000000; exclude A (tie E, B, A by avoids)', 'a4', 'BA'],
  ];
  for (const [seed, runs, first, id, drawn] of nights) {
    const r = stage(night(seed), {}, `seed ${seed}`);
    assert.equal(countOf(r).stages[0], first, `seed ${seed}`);
    assert.equal(cubesOf(r), runs, `seed ${seed}`);
    assert.deepEqual(
      r.notes,
      [note('count-edge', true, [], '', [2, 1, 2]), note('avoids-all-but-one', true, ['e4']), note('lineup-by-draw', true, [], drawn)],
      `seed ${seed}`,
    );
    const out = drawn[1];
    assert.deepEqual(missesOf(r, id), [notRunning(out, 1, 'draw')], `seed ${seed}`);
    assert.match(hostText(r, id), new RegExp(`${NAMES[out]} tied for a table and lost the draw\\.$`), `seed ${seed}`);
    assert.equal(r.lineupBy, 'vote', `seed ${seed}`);
  }
});

test('count notes: a draw inside a tie noted avoids whose drawn Cubes all go out still picks the lineup through their ballots', () => {
  // One table. Arcana and Drift have 3 votes; Bramble, Cinder and Ember 1 each. m1 ranks nothing and marks
  // Bramble and Cinder, so Ember wins the first tie on marks and the draw puts out Bramble or Cinder first:
  // that Cube's vote moves on first (Bramble's to Drift, Cinder's to Arcana), and the Cube that gets it wins
  // the last tie on the earlier count, as in SS-4. Neither drawn Cube runs, and no miss reads draw.
  const night = (seed: number): StageInput => ({
    seed,
    cubes: [...offer('ABCD'), { id: 'E', name: 'Ember' }],
    players: [...many('a', 3, 'A'), ...many('d', 3, 'D'), player('b1', 'B>D'), player('c1', 'C>A'), player('e1', 'E'), player('m1', '', 'BC')],
  });
  const nights: [number, string, string[], string][] = [
    [0, 'D', ['E, C, B by avoids', 'E, C by avoids', 'D, A by earlier-count'], 'CB'],
    [2, 'A', ['E, B, C by avoids', 'E, B by avoids', 'A, D by earlier-count'], 'BC'],
  ];
  for (const [seed, runs, ties, drawn] of nights) {
    const r = stage(night(seed), {}, `seed ${seed}`);
    assert.deepEqual(tiesOf(r), ties, `seed ${seed}`);
    assert.equal(cubesOf(r), runs, `seed ${seed}`);
    assert.deepEqual(r.notes, [note('lineup-by-draw', true, [], drawn)], `seed ${seed}`);
    assert.deepEqual(missesOf(r, 'b1')[0], notRunning('B', 1, 'votes'), `seed ${seed}`);
    assert.equal(r.lineupBy, 'vote', `seed ${seed}`);
  }
});

test('count notes: a tie noted earlier-count can hold Cubes only the draw set apart, and when one runs the draw is noted', () => {
  // Three tables. Arcana and Drift have 4 votes, Bramble and Cinder 3, Ember 2 (one ballot moving on to each
  // of Bramble and Cinder). After Ember goes out four Cubes tie on 4 votes; the earlier count puts Bramble and
  // Cinder below Arcana and Drift, and only the draw sets the two apart for the third table.
  const night = (seed: number): StageInput => ({
    seed,
    podCount: 3,
    cubes: [...offer('ABCD'), { id: 'E', name: 'Ember' }],
    players: [...many('a', 4, 'A'), ...many('d', 4, 'D'), ...many('b', 3, 'B'), ...many('c', 3, 'C'), player('e1', 'E>B'), player('e2', 'E>C'), ...many('n', 2, null)],
  });
  const nights: [number, string, string, PlayerId, string][] = [
    [0, 'ADC', 'A, D, C, B by earlier-count', 'b1', 'CB'],
    [2, 'DAB', 'D, A, B, C by earlier-count', 'c1', 'BC'],
  ];
  for (const [seed, runs, tie, id, drawn] of nights) {
    const r = stage(night(seed), {}, `seed ${seed}`);
    assert.deepEqual(tiesOf(r), [tie], `seed ${seed}`);
    assert.equal(cubesOf(r), runs, `seed ${seed}`);
    assert.deepEqual(r.notes, [note('lineup-by-draw', true, [], drawn)], `seed ${seed}`);
    const out = drawn[1];
    assert.deepEqual(missesOf(r, id), [notRunning(out, 1, 'draw')], `seed ${seed}`);
    assert.match(hostText(r, id), new RegExp(`${NAMES[out]} tied for a table and lost the draw\\.$`), `seed ${seed}`);
    assert.equal(r.lineupBy, 'vote', `seed ${seed}`);
  }
});

test('count notes: a draw between a preset and an elected Cube over the quota picks the lineup through the order their surpluses move in', () => {
  // Three tables. A lock on Pine presets it and Ember is elected, 5 votes each and level on marks, so the draw
  // moves one surplus first: Pine's goes on to Rook, Ember's to Sable, and the Cube that gets its share first
  // wins the last tie on the earlier count. No exclusion or election draw holds Pine and Ember (oracle review,
  // 2026-12-10), so the check turns the surplus itself. The Cube left out lost on the earlier count: votes.
  const night = (seed: number): StageInput => ({
    seed,
    podCount: 3,
    cubes: ['Ember', 'Pine', 'Rook', 'Sable', 'Tide'].map((name) => ({ id: name[0], name })),
    players: [...many('p', 5, 'P>R'), ...many('e', 5, 'E>S'), player('r1', 'R'), player('s1', 'S'), player('t1', 'T'), player('n1', null)],
    locks: [lock('n1', 'P')],
  });
  const nights: [number, string, string, string, PlayerId][] = [
    [0, 'surplus P 666667 of 5000000', 'PER', 'PE', 's1'],
    [1, 'surplus E 666667 of 5000000', 'PES', 'EP', 'r1'],
  ];
  for (const [seed, third, runs, drawn, id] of nights) {
    const r = stage(night(seed), {}, `seed ${seed}`);
    assert.equal(countOf(r).stages[2], `E 5000000, P 5000000, R 1000000, S 1000000, T 1000000; ${third}`, `seed ${seed}`);
    assert.equal(cubesOf(r), runs, `seed ${seed}`);
    assert.deepEqual(r.notes, [note('lineup-by-draw', true, [], drawn)], `seed ${seed}`);
    assert.deepEqual(missesOf(r, id), [notRunning(runs.includes('R') ? 'S' : 'R', 1, 'votes')], `seed ${seed}`);
    assert.equal(r.lineupBy, 'vote', `seed ${seed}`);
  }
});

test('fewer-avoids: the note and the alternative list the added Cubes in the order the second count elects them', () => {
  // Test gap, engine testers (conf-staging-3). The vote runs Arcana and Bramble, and x1, who marked both, sits on
  // one. Every lineup but Cinder and Drift puts someone on a Cube they marked, so the second count is held to those
  // two: Bramble goes out on avoid marks (b1 to b3 move to Cinder), then Arcana (a1 to a4 move to Drift), and the fill
  // elects Drift (6) before Cinder (3), against the offer's order.
  const input: StageInput = {
    seed: 3,
    cubes: offer('ABCD'),
    players: [
      ...many('a', 4, 'A>D'),
      ...many('b', 3, 'B>C'),
      player('x1', 'D', 'AB'),
      player('y1', 'B', 'AC'),
      player('y2', 'B', 'AD'),
      player('y3', 'A', 'BC'),
      player('y4', 'A', 'BD'),
      player('z1', 'D>C'),
    ],
  };
  const r = stage(input);
  assert.deepEqual(
    countOf(r),
    count(6500000, 13, 'AB', 'CD', 'DC', [
      'A 6000000, B 5000000, C 0, D 2000000; exclude C',
      'A 6000000, B 5000000, D 2000000; exclude D',
      'A 6000000, B 5000000, exhausted 2000000; fill A, B',
    ]),
  );
  assert.deepEqual(r.totals, totals(13, 2, { first: 11, unranked: 2, avoided: 1 }));
  assert.deepEqual(r.alternatives, [alt('fewer-avoids', 'DC', 'AB', 'DC', 2, 0, 5), alt('runner-up', 'AD', 'B', 'D', 8, 1, 5)]);
  assert.deepEqual(r.notes, [note('forced-avoid', true, ['x1'], '', [1]), note('fewer-avoids-lineup', true, [], 'DCAB', [2, 1, 0, 11, 2])]);
  // The note's Cubes are the alternative's in, then its out.
  const [fewer] = r.alternatives;
  const fewerNote = r.notes[1];
  assert.deepEqual(fewerNote.cubes, [...fewer.in, ...fewer.out]);
  // Switching to it gives its price, with Drift at table 1.
  const switched = stage({ ...input, lineup: fewer.lineup });
  assert.deepEqual([cubesOf(switched), switched.totals.first, switched.totals.avoided, switched.totals.unranked], ['DC', 2, 0, 5]);
});

// ---------- section 10, the input key ----------

const S8_TEXT = '[["A","B"],[["Ada",true,["B","A"],[],false,0],["Bo",true,["A"],[],false,0],["Cy",true,["B"],[],false,0]],[],null,null,1,"one-table",9]';
const S7_TEXT =
  '[["A","B","C"],[["Fay",true,["A","B"],[],false,0],["Gus",true,["A"],["B"],false,0],' +
  '["p1",true,["A","B","C"],[],false,0],["p2",true,["A","B","C"],[],false,0],["p3",true,["A","B","C"],[],false,0],' +
  '["p4",true,["A","B","C"],[],false,0],["p5",true,["A","B","C"],[],false,0],["p6",true,["A","B","C"],[],false,0],' +
  '["q1",true,["B","A"],[],false,0],["q2",true,["B","A"],[],false,0],["q3",true,["B","A"],[],false,0],' +
  '["q4",true,["B","A"],[],false,0],["q5",true,["B","A"],[],false,0],["q6",true,["B","A"],[],false,0]],' +
  '[["Fay","C"],["Gus","B"]],["Fay","C"],null,2,"aim-eight",8]';

test('input key: the S8 and S7 texts of section 10 hash to their stagings keys', () => {
  assert.equal(hash32(S8_TEXT), 1837561672);
  assert.equal(stage(S8).inputKey, 1837561672);
  assert.equal(hash32(S7_TEXT), 2751887689);
  assert.equal(stage(S7).inputKey, 2751887689);
});

test('input key: the keys of section 10 and 22.4, the same with alternatives off', () => {
  const keys: [string, StageInput, number][] = [
    ['S2', S2, 557112575],
    ['S2b', S2b, 409120872],
    ['S3', S3, 2245465395],
    ['S6', S6, 448504993],
    ['S7', S7, 2751887689],
    ['S8', S8, 1837561672],
    ['S12b', S12b, 4119215277],
    ['E2', E2, 3860172084],
  ];
  for (const [label, input, key] of keys) {
    assert.equal(stage(input, {}, label).inputKey, key, label);
    assert.equal(stage(input, { alternatives: false }, label).inputKey, key, `${label} with alternatives off`);
  }
});

test('input key: the other fixtures match the prototype that made section 22', () => {
  const keys: [string, StageInput, number][] = [
    ['S3b', S3b, 4235797186],
    ['S4', S4, 3962884305],
    ['S5', S5, 1740921837],
    ['S12', S12, 1718595238],
    ['S13', S13, 899985082],
    ['S14', S14, 336587048],
    ['S15', S15, 2445718355],
    ['S16', S16, 2552571502],
    ['S17', S17, 78710355],
  ];
  for (const [label, input, key] of keys) assert.equal(stage(input, {}, label).inputKey, key, label);
});

test('input key: a changed ballot gives another key, and a change that cleans away gives the same', () => {
  // S6b: b1 becomes A, avoid B; a6 becomes B > A.
  const s6b = withBallot(withBallot(S6, 'b1', 'A', 'B'), 'a6', 'B>A');
  assert.equal(stage(s6b).inputKey, 2481382253);
  // E2: b1 drops their mark.
  assert.equal(stage(withBallot(E2, 'b1', 'B')).inputKey, 1752311106);
  // E2: b1 also ranks a Cube not on offer and marks Arcana twice. Cleaning removes both.
  const noisy: StageInput = {
    ...E2,
    players: E2.players.map((p) => (p.id === 'b1' ? { ...p, ballot: { ranking: ['B', 'Z'], avoid: ['A', 'A'] } } : p)),
  };
  const r = stage(E2);
  const again = stage(noisy);
  assert.equal(again.inputKey, 3860172084);
  assert.deepEqual(again.rows, r.rows);
});

// ---------- section 22.2, refusals ----------

test('R1 to R7: stageFlight refuses with the code of section 22.2', () => {
  const base: StageInput = { seed: 1, cubes: offer('AB'), players: many('p', 8, 'A>B') };
  const cases: [string, StageInput, StageErrorCode][] = [
    ['R1', { ...base, podCount: 2.5 }, 'bad-pod-count'],
    ['R2', { ...base, podCount: 3 }, 'too-few-cubes'],
    ['R3', { ...base, lineup: ids('A'), locks: [lock('p1', 'B')] }, 'lock-outside-lineup'],
    ['R4', { ...base, locks: [lock('p1', 'A'), lock('p2', 'B')] }, 'locks-need-pods'],
    ['R5', { ...base, cubes: offer('ABCDL'), podCount: 5 }, 'pods-too-small'],
    [
      'R6',
      { ...base, players: many('p', 12, 'A>B'), podCount: 2, locks: many('p', 8, null).map((p) => lock(p.id, 'A')) },
      'locks-overfill',
    ],
    ['R7', { ...base, seed: -1 }, 'bad-seed'],
  ];
  for (const [label, input, error] of cases) {
    const before = structuredClone(input);
    assert.deepEqual(stageFlight(input), { error }, label);
    assert.deepEqual(input, before, `${label} left its input alone`);
  }
});

// ---------- every fixture ----------

test('every fixture: alternatives off gives the same staging with no alternatives and no fewer-avoids note', () => {
  for (const [label, input] of FIXTURES) {
    const r = stage(input, {}, label);
    const off = stage(input, { alternatives: false }, label);
    const expected = { ...r, alternatives: [], notes: r.notes.filter((n) => n.code !== 'fewer-avoids-lineup') };
    assert.deepEqual(off, expected, label);
    assert.deepEqual(stage(input, { alternatives: true }, label), r, `${label} with alternatives on`);
  }
});

test('every fixture: the input is left as it was, and staging again gives the same result', () => {
  for (const [label, input] of FIXTURES) {
    const before = structuredClone(input);
    const r = stage(input, {}, label);
    assert.deepEqual(input, before, label);
    assert.deepEqual(stage(input, {}, label), r, `${label} again`);
  }
});

test('every fixture: each alternative is priced by staging its lineup as the host lineup', () => {
  for (const [label, input] of FIXTURES) {
    for (const option of stage(input, {}, label).alternatives) {
      const switched = stage({ ...input, lineup: option.lineup }, { alternatives: false }, `${label} ${option.kind}`);
      const { first, avoided, unranked } = switched.totals;
      assert.deepEqual({ first, avoided, unranked }, option.price, `${label} ${option.kind}`);
    }
  }
});
