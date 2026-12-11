// Tests for which Cubes run (src/lib/drafts/count.ts): exact floor division, each step of the count
// (presets, fill, avoids, elect, surplus, exclude with kept Cubes, exhausted ballots), tie notes and
// runners-up on small hand-built counts, the count of every staging fixture in ENGINE.md section 22.1
// from hand-built CountArgs, the fewer-avoids counts of S2, S3, S5 and S12 with their families, the
// flip stage.ts's draw check uses (SS-4, a tie noted avoids, an election in S18, a surplus of a preset,
// three Cubes level at the quota, where it is ignored, and on seeded counts the same count as a moved
// draw number), and properties on seeded random counts (at most 4 * C + 4 stages among them).
// Spec: docs/drafts/ENGINE.md sections 5, 21 and 22.1.
// Run: node --test tests/drafts/count.test.ts
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import * as countModule from '../../src/lib/drafts/count.ts';
import { COUNT_UNIT, countCubes, floorDiv } from '../../src/lib/drafts/count.ts';
import { drawNumber, seeded } from '../../src/lib/drafts/random.ts';
import type {
  CountAction,
  CountArgs,
  CountCubesFn,
  CountStage,
  CountTie,
  CubeCount,
  CubeVotes,
  FloorDivFn,
  SeededRandom,
} from '../../src/lib/drafts/types.ts';

countCubes satisfies CountCubesFn;
floorDiv satisfies FloorDivFn;

const MAX = Number.MAX_SAFE_INTEGER; // 2^53 - 1
const LETTERS = 'ABCDEFGHIJKL';

// ---------- building inputs ----------

/** count copies of one cleaned ranking: 'B>A' is B then A, '' ranks nothing. */
const many = (count: number, ranking: string): string[][] =>
  Array.from({ length: count }, () => (ranking === '' ? [] : ranking.split('>')));

/** CountArgs with plain defaults: no presets, no family, no marks, and draws that put the offer order first. */
function countArgs(cubes: string, seats: number, rankings: string[][], over: Partial<CountArgs> = {}): CountArgs {
  const ids = cubes.split('');
  return { cubes: ids, rankings, seats, presets: [], family: null, draws: ids.map((_, i) => i + 1), marks: ids.map(() => 0), ...over };
}

/** CountArgs for a section 22.1 night: draws are drawNumber(seed, 'cube', id); marks per Cube, 0 when left out. */
function fixture(seed: number, cubes: string, seats: number, rankings: string[][], marks: Record<string, number> = {}): CountArgs {
  const ids = cubes.split('');
  return countArgs(cubes, seats, rankings, {
    draws: ids.map((id) => drawNumber(seed, 'cube', id)),
    marks: ids.map((id) => marks[id] ?? 0),
  });
}

/** A lineup as a bit mask over the offer: bit i is the Cube at place i. */
const lineup = (cubes: string, ids: string): number => ids.split('').reduce((mask, id) => mask | (1 << cubes.indexOf(id)), 0);

// ---------- building expected values ----------

/** Stage votes from text, in offer order: 'A 9000000, B 7000000'. */
const votes = (text: string): CubeVotes[] =>
  text.split(', ').map((part) => {
    const [cubeId, amount] = part.split(' ');
    return { cubeId, votes: Number(amount) };
  });
const stage = (totals: string, exhausted: number, action: CountAction): CountStage => ({ totals: votes(totals), exhausted, action });
const preset = (...cubes: string[]): CountAction => ({ kind: 'preset', cubes });
const fill = (...cubes: string[]): CountAction => ({ kind: 'fill', cubes });
const elect = (cube: string): CountAction => ({ kind: 'elect', cube });
const surplus = (cube: string, amount: number, total: number): CountAction => ({ kind: 'surplus', cube, surplus: amount, total });
/** An exclusion on fewest votes, with its tie note and the weaker Cubes kept. */
const out = (cube: string, tie: CountTie | null = null, kept: string[] = []): CountAction => ({ kind: 'exclude', cube, why: 'fewest-votes', tie, kept });
/** An exclusion in a count with a family: no live lineup holds the Cube. */
const dead = (cube: string): CountAction => ({ kind: 'exclude', cube, why: 'avoids', tie: null, kept: [] });
const tie = (by: CountTie['by'], ...cubes: string[]): CountTie => ({ cubes, by });
const ids = (text: string): string[] => text.split('');

/** A whole count. elected, excluded and runnersUp are Cube letters in order. */
function result(seats: number, quota: number, valid: number, elected: string, excluded: string, runnersUp: string, stages: CountStage[]): CubeCount {
  return { seats, quota, valid, elected: ids(elected), excluded: ids(excluded), runnersUp: ids(runnersUp), stages };
}

// ---------- module and floorDiv ----------

test('count.ts exports exactly COUNT_UNIT, floorDiv and countCubes', () => {
  assert.deepEqual(Object.keys(countModule).sort(), ['COUNT_UNIT', 'countCubes', 'floorDiv']);
  assert.equal(COUNT_UNIT, 1_000_000);
});

/** Exact floor(a / b) through BigInt, for b of at least 1. */
function exactFloor(a: number, b: number): number {
  const x = BigInt(a);
  const y = BigInt(b);
  const q = x / y;
  return Number(x % y !== 0n && x < 0n ? q - 1n : q);
}

/** A whole number from 0 to 2^bits - 1, for bits from 0 to 53. */
function wholeBelow(r: SeededRandom, bits: number): number {
  const low = r.int(0, 2 ** 32 - 1);
  if (bits <= 32) return low % 2 ** bits;
  return r.int(0, 2 ** (bits - 32) - 1) * 2 ** 32 + low;
}

test('floorDiv: the exact floor on edge values', () => {
  const cases: [number, number, number][] = [
    [0, 1, 0],
    [0, 7, 0],
    [6, 7, 0],
    [7, 7, 1],
    [8, 7, 1],
    [13, 7, 1],
    [14, 7, 2],
    [MAX, 1, MAX],
    [MAX, 2, 4503599627370495],
    [MAX, 3, 3002399751580330],
    [MAX, MAX, 1],
    [MAX - 1, MAX, 0],
    [MAX - 1, 2, 4503599627370495],
    [2 ** 52 + 1, 2, 2 ** 51],
    [-1, 2, -1],
    [-7, 2, -4],
    [-8, 2, -4],
    [-MAX, 3, -3002399751580331],
    // Numbers the count itself uses: S9's quota, and the surplus weights of S2, S3 and S18.
    [20 * COUNT_UNIT, 3, 6666666],
    [COUNT_UNIT * 3_000_000, 11_000_000, 272727],
    [COUNT_UNIT * 5_500_000, 12_000_000, 458333],
    [COUNT_UNIT * 250_000, 6_000_000, 41666],
    [COUNT_UNIT * 119_999_999, 120_000_000, 999999],
  ];
  for (const [a, b, q] of cases) assert.equal(floorDiv(a, b), q, `${a} / ${b}`);
});

test('floorDiv: matches exact integer division on seeded values below 2^53', () => {
  const r = seeded(31);
  for (let i = 0; i < 4000; i += 1) {
    const whole = wholeBelow(r, r.int(0, 53));
    const a = r.next() < 0.1 ? 0 - whole : whole; // 0 - 0 is 0, where -0 would not be
    const b = Math.max(1, wholeBelow(r, r.int(0, 53)));
    assert.equal(floorDiv(a, b), exactFloor(a, b), `seed 31, case ${i}: ${a} / ${b}`);
  }
});

test('floorDiv: matches exact integer division across the count range (weights times surpluses)', () => {
  const r = seeded(32);
  for (let i = 0; i < 4000; i += 1) {
    const total = r.int(2, 120 * COUNT_UNIT);
    const weight = r.int(0, COUNT_UNIT);
    const moved = r.int(1, total - 1);
    assert.equal(floorDiv(weight * moved, total), exactFloor(weight * moved, total), `seed 32, case ${i}: ${weight} * ${moved} / ${total}`);
    const valid = r.int(0, 120);
    const seats = r.int(1, 12);
    assert.equal(floorDiv(valid * COUNT_UNIT, seats), exactFloor(valid * COUNT_UNIT, seats), `seed 32, case ${i}: quota ${valid} / ${seats}`);
  }
});

test('floorDiv: each correction stops after 4 steps, so input past 2^53 still returns', () => {
  // At 2^56 adding 1 cannot move a float. Math.floor(2^56 / 3) passes the upward check, and a loop
  // with no bound would spin forever; this one gives up after 4 steps and keeps the estimate.
  const q = Math.floor(2 ** 56 / 3);
  assert.ok((q + 1) * 3 <= 2 ** 56 && q + 1 === q);
  assert.equal(floorDiv(2 ** 56, 3), q);
  for (const [a, b] of [[1, 0], [0, 0], [Number.NaN, 3], [Number.POSITIVE_INFINITY, 2], [1e300, 7]]) {
    assert.equal(typeof floorDiv(a, b), 'number', `${a} / ${b}`);
  }
});

// ---------- each step of the count, on hand-built nights ----------

test('quota: the larger of 1 and floor(valid ballots * COUNT_UNIT / tables); empty rankings cast no ballot', () => {
  const cases: [number, number, number][] = [
    [0, 1, 1],
    [0, 3, 1],
    [7, 1, 7_000_000],
    [16, 2, 8_000_000],
    [13, 2, 6_500_000],
    [20, 3, 6_666_666],
    [23, 4, 5_750_000],
    [1, 12, 83_333],
    [120, 12, 10_000_000],
  ];
  for (const [valid, seats, quota] of cases) {
    const count = countCubes(countArgs(LETTERS.slice(0, Math.max(2, seats)), seats, [...many(valid, 'A'), ...many(3, '')]));
    assert.deepEqual([count.seats, count.valid, count.quota], [seats, valid, quota], `${valid} ballots, ${seats} tables`);
  }
});

test('ballots: ids not on offer and repeats are dropped, and a ranking of only unknown ids casts no ballot', () => {
  const clean = countCubes(countArgs('ABC', 1, [['A', 'B'], ['B'], ['C', 'A']]));
  const noisy = countCubes(countArgs('ABC', 1, [['Z', 'A', 'A', 'B', 'Z'], ['B', 'B'], ['C', 'Q', 'A', 'C'], ['Z', 'Y'], []]));
  assert.deepEqual(noisy, clean);
  assert.equal(noisy.valid, 3);
});

test('presets: elected first in preset order; a repeat, an id not on offer and a Cube past the tables are skipped', () => {
  const count = countCubes(countArgs('ABCD', 2, [...many(3, 'A'), ...many(2, 'B'), ...many(1, 'C'), ...many(1, 'D')], { presets: ['C', 'C', 'Z', 'B', 'A'] }));
  assert.deepEqual(
    count,
    result(2, 3_500_000, 7, 'CB', '', 'AD', [stage('A 3000000, B 2000000, C 1000000, D 1000000', 0, preset('C', 'B'))]),
  );
  const none = countCubes(countArgs('ABCD', 2, many(3, 'A'), { presets: ['Z'] }));
  assert.notEqual(none.stages[0].action.kind, 'preset');
});

test('presets: the count goes on for the other tables, and runners-up list hopeful Cubes before excluded ones', () => {
  // E is the preset and has no votes. D goes out and its ballot reaches A, which then has the quota.
  const count = countCubes(countArgs('ABCDE', 2, [...many(4, 'A'), ...many(3, 'B'), ...many(2, 'C'), ...many(1, 'D>A')], { presets: ['E'] }));
  assert.deepEqual(
    count,
    result(2, 5_000_000, 10, 'EA', 'D', 'BCD', [
      stage('A 4000000, B 3000000, C 2000000, D 1000000, E 0', 0, preset('E')),
      stage('A 4000000, B 3000000, C 2000000, D 1000000, E 0', 0, out('D')),
      stage('A 5000000, B 3000000, C 2000000, E 0', 0, elect('A')),
    ]),
  );
});

test('presets: a preset over the quota moves its surplus like any elected Cube', () => {
  const count = countCubes(countArgs('ABC', 2, [...many(8, 'A>B'), ...many(2, 'C')], { presets: ['A'] }));
  assert.deepEqual(
    count,
    result(2, 5_000_000, 10, 'AB', 'C', 'C', [
      stage('A 8000000, B 0, C 2000000', 0, preset('A')),
      stage('A 8000000, B 0, C 2000000', 0, surplus('A', 3_000_000, 8_000_000)),
      stage('A 5000000, B 3000000, C 2000000', 0, out('C')),
      stage('A 5000000, B 3000000', 2_000_000, fill('B')),
    ]),
  );
});

test('elect: of two Cubes at the quota the stronger goes first, here by fewer avoid marks', () => {
  const count = countCubes(countArgs('ABC', 2, [...many(5, 'A'), ...many(5, 'B')], { marks: [1, 0, 0] }));
  assert.deepEqual(
    count,
    result(2, 5_000_000, 10, 'BA', '', 'C', [
      stage('A 5000000, B 5000000, C 0', 0, elect('B')),
      stage('A 5000000, B 5000000, C 0', 0, elect('A')),
    ]),
  );
});

test('surplus: each ballot takes weight * surplus / total rounded down, and the Cube keeps the rest', () => {
  // 7 ballots at A, quota 5000000: each moves floor(1000000 * 2000000 / 7000000) = 285714, so
  // 1999998 moves to B and A keeps 5000002. Votes are never lost to rounding.
  const count = countCubes(countArgs('ABC', 2, [...many(7, 'A>B'), ...many(2, 'B'), ...many(1, 'C')]));
  assert.deepEqual(
    count,
    result(2, 5_000_000, 10, 'AB', 'C', 'C', [
      stage('A 7000000, B 2000000, C 1000000', 0, elect('A')),
      stage('A 7000000, B 2000000, C 1000000', 0, surplus('A', 2_000_000, 7_000_000)),
      stage('A 5000002, B 3999998, C 1000000', 0, out('C')),
      stage('A 5000002, B 3999998', 1_000_000, fill('B')),
    ]),
  );
});

test('exclude with a family: a weaker Cube every live lineup needs is kept, and dead Cubes go out on avoids', () => {
  // Every allowed lineup holds D. D is the weakest, so it is kept and C goes out instead. Once B is
  // elected only B and D can run together, so A is dead.
  const family = [lineup('ABCD', 'AD'), lineup('ABCD', 'BD'), lineup('ABCD', 'CD')];
  const count = countCubes(countArgs('ABCD', 2, [...many(4, 'A'), ...many(3, 'B'), ...many(2, 'C>B'), ...many(1, 'D')], { family }));
  assert.deepEqual(
    count,
    result(2, 5_000_000, 10, 'BD', 'CA', 'AC', [
      stage('A 4000000, B 3000000, C 2000000, D 1000000', 0, out('C', null, ['D'])),
      stage('A 4000000, B 5000000, D 1000000', 0, elect('B')),
      stage('A 4000000, B 5000000, D 1000000', 0, dead('A')),
      stage('B 5000000, D 1000000', 4_000_000, fill('D')),
    ]),
  );
});

test('tie notes leave out kept Cubes', () => {
  // B, C and D are level. D is kept, so the note on C's exclusion names B and C only, settled by
  // marks (B has none, C has one). On the next stage B and D are level, but D is kept again: no note.
  const family = [lineup('ABCD', 'AD'), lineup('ABCD', 'BD'), lineup('ABCD', 'CD')];
  const count = countCubes(countArgs('ABCD', 2, [...many(4, 'A'), ...many(2, 'B'), ...many(2, 'C'), ...many(2, 'D')], { family, marks: [0, 0, 1, 2] }));
  assert.deepEqual(
    count,
    result(2, 5_000_000, 10, 'AD', 'CB', 'BC', [
      stage('A 4000000, B 2000000, C 2000000, D 2000000', 0, out('C', tie('avoids', 'B', 'C'), ['D'])),
      stage('A 4000000, B 2000000, D 2000000', 2_000_000, out('B', null, ['D'])),
      stage('A 4000000, D 2000000', 4_000_000, fill('A', 'D')),
    ]),
  );
});

test('tie notes: earlier-count when the excluded Cube trailed any of them at an earlier stage', () => {
  // A's surplus lifts C and D to B's 2000000. C trailed B at stage 1 and differs from D only by its
  // mark, and the note still says earlier-count: the first rule that set C apart from some of them.
  const rankings = [...many(4, 'A>C'), ...many(4, 'A>D'), ...many(2, 'B'), ...many(1, 'C'), ...many(1, 'D')];
  const count = countCubes(countArgs('ABCD', 2, rankings, { marks: [0, 0, 1, 0] }));
  assert.deepEqual(
    count,
    result(2, 6_000_000, 12, 'AB', 'CD', 'DC', [
      stage('A 8000000, B 2000000, C 1000000, D 1000000', 0, elect('A')),
      stage('A 8000000, B 2000000, C 1000000, D 1000000', 0, surplus('A', 2_000_000, 8_000_000)),
      stage('A 6000000, B 2000000, C 2000000, D 2000000', 0, out('C', tie('earlier-count', 'B', 'D', 'C'))),
      stage('A 6000000, B 2000000, D 2000000', 2_000_000, out('D', tie('earlier-count', 'B', 'D'))),
      stage('A 6000000, B 2000000', 4_000_000, fill('B')),
    ]),
  );
});

test('tie notes: avoids when marks set the excluded Cube apart from some, even if the draw split it from others', () => {
  // B, C and D are level with no history. C has no mark; B and D have one each, and the draw puts D
  // last. D differs from C by marks, so the note says avoids.
  const rankings = [...many(5, 'A'), ...many(1, 'B'), ...many(1, 'C'), ...many(1, 'D')];
  const count = countCubes(countArgs('ABCD', 1, rankings, { marks: [0, 1, 0, 1], draws: [1, 1, 1, 2] }));
  assert.deepEqual(
    count,
    result(1, 8_000_000, 8, 'A', 'DBC', 'CBD', [
      stage('A 5000000, B 1000000, C 1000000, D 1000000', 0, out('D', tie('avoids', 'C', 'B', 'D'))),
      stage('A 5000000, B 1000000, C 1000000', 1_000_000, out('B', tie('avoids', 'C', 'B'))),
      stage('A 5000000, C 1000000', 2_000_000, out('C')),
      stage('A 5000000', 3_000_000, fill('A')),
    ]),
  );
});

test('tie notes: draw when only the draw differs, and equal draw numbers fall back to the id', () => {
  const byDraw = countCubes(countArgs('AB', 1, [['A'], ['B']], { draws: [9, 4] }));
  assert.deepEqual(byDraw.stages[0].action, out('A', tie('draw', 'B', 'A')));
  const byId = countCubes(countArgs('AB', 1, [['A'], ['B']], { draws: [5, 5] }));
  assert.deepEqual(byId.stages[0].action, out('B', tie('draw', 'A', 'B')));
});

test('exclude: when every live lineup holds every hopeful Cube, the weakest goes and nothing is kept', () => {
  // A lineup of two Cubes for one table cannot come from stage.ts (its lineups have one Cube per
  // table), but the count still ends. C is dead at once. Then the only lineup holds both A and B, so
  // neither can be left out, and the weaker goes as it would with no family.
  const count = countCubes(countArgs('ABC', 1, [...many(2, 'A'), ...many(1, 'B'), ...many(1, 'C')], { family: [lineup('ABC', 'AB')] }));
  assert.deepEqual(
    count,
    result(1, 4_000_000, 4, 'A', 'CB', 'BC', [
      stage('A 2000000, B 1000000, C 1000000', 0, dead('C')),
      stage('A 2000000, B 1000000', 1_000_000, out('B')),
      stage('A 2000000', 2_000_000, fill('A')),
    ]),
  );
});

test('odd input never throws and the count stays bounded', () => {
  const nights: CountArgs[] = [
    countArgs('ABC', 0, many(3, 'A')),
    countArgs('ABC', 5, many(3, 'B')),
    countArgs('ABC', 1, many(3, 'A'), { family: [] }),
    countArgs('ABC', 2, [['Q'], [], ['A', 'Q', 'A']], { presets: ['Q', 'C'] }),
    countArgs('', 1, many(2, 'A')),
  ];
  for (const [i, args] of nights.entries()) {
    const count = countCubes(args);
    assert.ok(count.stages.length <= 4 * args.cubes.length + 4, `night ${i}`);
    assert.ok(count.elected.every((id) => args.cubes.includes(id)), `night ${i}`);
    assert.ok(Number.isInteger(count.quota) && count.quota >= 1, `night ${i}`);
  }
  assert.deepEqual(countCubes(countArgs('ABC', 0, many(3, 'A'))), result(0, 1, 3, '', '', 'ABC', []));
});

// ---------- the staging fixtures of ENGINE.md section 22.1, family null ----------

test('S1: both Cubes fill, the one with more votes first', () => {
  const count = countCubes(fixture(7, 'AB', 2, [...many(9, 'A'), ...many(7, 'B>A')], { B: 9 }));
  assert.deepEqual(count, result(2, 8_000_000, 16, 'AB', '', '', [stage('A 9000000, B 7000000', 0, fill('A', 'B'))]));
});

const S2 = fixture(11, 'ABC', 2, [...many(11, 'A>C'), ...many(5, 'B>A>C')], { B: 11 });

test('S2: Arcana is elected, its surplus moves to Cinder, Cinder goes out and Bramble fills', () => {
  assert.deepEqual(
    countCubes(S2),
    result(2, 8_000_000, 16, 'AB', 'C', 'C', [
      stage('A 11000000, B 5000000, C 0', 0, elect('A')),
      stage('A 11000000, B 5000000, C 0', 0, surplus('A', 3_000_000, 11_000_000)),
      stage('A 8000003, B 5000000, C 2999997', 0, out('C')),
      stage('A 8000003, B 5000000', 2_999_997, fill('B')),
    ]),
  );
});

const S3 = fixture(3, 'ABC', 2, [...many(12, 'A'), ['B'], ...many(3, '')], { A: 1, B: 12, C: 1 });

test('S3: the surplus of ballots ranking only Arcana is lost, and Bramble fills', () => {
  assert.deepEqual(
    countCubes(S3),
    result(2, 6_500_000, 13, 'AB', 'C', 'C', [
      stage('A 12000000, B 1000000, C 0', 0, elect('A')),
      stage('A 12000000, B 1000000, C 0', 0, surplus('A', 5_500_000, 12_000_000)),
      stage('A 6500004, B 1000000, C 0', 5_499_996, out('C')),
      stage('A 6500004, B 1000000', 5_499_996, fill('B')),
    ]),
  );
});

test('S4: one table, an exact tie settled by avoid marks', () => {
  const count = countCubes(fixture(4, 'AB', 1, [...many(3, 'A>B'), ...many(3, 'B')], { A: 3 }));
  assert.deepEqual(
    count,
    result(1, 6_000_000, 6, 'B', 'A', 'A', [
      stage('A 3000000, B 3000000', 0, out('A', tie('avoids', 'B', 'A'))),
      stage('B 6000000', 0, fill('B')),
    ]),
  );
});

const S5 = fixture(5, 'ABC', 1, [...many(7, 'A>B>C'), ['C']], { A: 1, B: 1 });

test('S5: one table, the weakest goes out until Arcana is left, whatever Xan marked', () => {
  assert.deepEqual(
    countCubes(S5),
    result(1, 8_000_000, 8, 'A', 'BC', 'CB', [
      stage('A 7000000, B 0, C 1000000', 0, out('B')),
      stage('A 7000000, C 1000000', 0, out('C')),
      stage('A 7000000', 1_000_000, fill('A')),
    ]),
  );
});

test('S6: both Cubes fill', () => {
  const count = countCubes(fixture(6, 'AB', 2, [...many(11, 'A>B'), ...many(5, 'B>A')]));
  assert.deepEqual(count, result(2, 8_000_000, 16, 'AB', '', '', [stage('A 11000000, B 5000000', 0, fill('A', 'B'))]));
});

test('S7: the featured Cube and the lock Cube fill both tables as presets', () => {
  const rankings = [['A', 'B'], ['A'], ...many(6, 'A>B>C'), ...many(6, 'B>A')];
  const count = countCubes({ ...fixture(8, 'ABC', 2, rankings, { B: 1 }), presets: ['C', 'B'] });
  assert.deepEqual(count, result(2, 7_000_000, 14, 'CB', '', 'A', [stage('A 8000000, B 6000000, C 0', 0, preset('C', 'B'))]));
});

test('S8: three players, Arcana goes out and Bramble fills', () => {
  const count = countCubes(fixture(9, 'AB', 1, [['B', 'A'], ['A'], ['B']]));
  assert.deepEqual(
    count,
    result(1, 3_000_000, 3, 'B', 'A', 'A', [stage('A 1000000, B 2000000', 0, out('A')), stage('B 2000000', 1_000_000, fill('B'))]),
  );
});

test('S9: all three Cubes fill; marks order Arcana before Bramble on equal votes', () => {
  const count = countCubes(fixture(20, 'ABC', 3, [...many(10, 'A'), ...many(10, 'B>C')], { B: 10, C: 10 }));
  assert.deepEqual(count, result(3, 6_666_666, 20, 'ABC', '', '', [stage('A 10000000, B 10000000, C 0', 0, fill('A', 'B', 'C'))]));
});

test('S10: the draw orders a tie in the fill, so Bramble comes first', () => {
  const count = countCubes(fixture(14, 'AB', 2, [...many(7, 'A'), ...many(7, 'B')]));
  assert.deepEqual(count, result(2, 7_000_000, 14, 'BA', '', '', [stage('A 7000000, B 7000000', 0, fill('B', 'A'))]));
});

test('S11: no ballots, the draw settles every exclusion', () => {
  const count = countCubes(fixture(21, 'ABC', 1, many(8, '')));
  assert.deepEqual(
    count,
    result(1, 1, 0, 'A', 'BC', 'CB', [
      stage('A 0, B 0, C 0', 0, out('B', tie('draw', 'A', 'C', 'B'))),
      stage('A 0, C 0', 0, out('C', tie('draw', 'A', 'C'))),
      stage('A 0', 0, fill('A')),
    ]),
  );
});

const S12 = fixture(12, 'LT', 1, [...many(5, 'L>T'), ...many(2, 'L'), ['T']], { L: 1 });

test('S12: one table, Thicket goes out and Lantern runs', () => {
  assert.deepEqual(
    countCubes(S12),
    result(1, 8_000_000, 8, 'L', 'T', 'T', [stage('L 7000000, T 1000000', 0, out('T')), stage('L 7000000', 1_000_000, fill('L'))]),
  );
});

test('S13: the draw settles a tie between two long shots', () => {
  const count = countCubes(fixture(13, 'ABC', 1, [...many(6, 'A>B'), ['C', 'A'], ['B', 'A']]));
  assert.deepEqual(
    count,
    result(1, 8_000_000, 8, 'A', 'BC', 'CB', [
      stage('A 6000000, B 1000000, C 1000000', 0, out('B', tie('draw', 'C', 'B'))),
      stage('A 7000000, C 1000000', 0, out('C')),
      stage('A 8000000', 0, fill('A')),
    ]),
  );
});

test('S14: one table, a tie only the draw settles', () => {
  const count = countCubes(fixture(15, 'AB', 1, [...many(2, 'A'), ...many(2, 'B')]));
  assert.deepEqual(
    count,
    result(1, 4_000_000, 4, 'A', 'B', 'B', [
      stage('A 2000000, B 2000000', 0, out('B', tie('draw', 'A', 'B'))),
      stage('A 2000000', 2_000_000, fill('A')),
    ]),
  );
});

test('S15: one table, nobody ranks a Cube, one mark each, so the draw decides', () => {
  const count = countCubes(fixture(2, 'AB', 1, many(6, ''), { A: 1, B: 1 }));
  assert.deepEqual(
    count,
    result(1, 1, 0, 'B', 'A', 'A', [stage('A 0, B 0', 0, out('A', tie('draw', 'B', 'A'))), stage('B 0', 0, fill('B'))]),
  );
});

test('S16: one table, a tie the draw settles with one mark on each Cube', () => {
  const count = countCubes(fixture(4, 'AB', 1, [...many(3, 'A>B'), ...many(3, 'B'), [], []], { A: 1, B: 1 }));
  assert.deepEqual(
    count,
    result(1, 6_000_000, 6, 'A', 'B', 'B', [
      stage('A 3000000, B 3000000', 0, out('B', tie('draw', 'A', 'B'))),
      stage('A 3000000', 3_000_000, fill('A')),
    ]),
  );
});

test('S17: both Cubes fill, Bramble with no votes', () => {
  const count = countCubes(fixture(5, 'AB', 2, [...many(6, 'A'), ...many(10, 'A>B')], { B: 6 }));
  assert.deepEqual(count, result(2, 8_000_000, 16, 'AB', '', '', [stage('A 16000000, B 0', 0, fill('A', 'B'))]));
});

// S18: p01 to p30 in order, cleaned (no player ranks a Cube they marked). p05, p11 and p14 sent no
// ballot; p09, p19, p24 and p30 rank nothing.
const S18_RANKINGS = [
  'F>D>B', 'D>B>F', 'C', 'D>C>F', '', 'A>B>E>F', 'D>C>F>B>A>E', 'A>E>D>B>C', '', 'C>D>A>F>E',
  '', 'B>D>E', 'D', '', 'C>E', 'D>F>B>A>E>C', 'A>E>B>D>C', 'E>D', '', 'F>B',
  'C>D>B>A>E', 'A>E>B', 'C>B>F', '', 'F>A>B>D>E>C', 'B>A', 'E>C', 'B', 'A>F>C>D>E', '',
].map((text) => (text === '' ? [] : text.split('>')));
const S18_MARKS = { A: 2, B: 5, C: 2, D: 3, E: 5, F: 7 };

test('S18: Cinder and Drift are level at every stage, so marks elect Cinder first', () => {
  const count = countCubes(fixture(1657622685, 'ABCDEF', 4, S18_RANKINGS, S18_MARKS));
  assert.deepEqual(
    count,
    result(4, 5_750_000, 23, 'CDAB', 'EF', 'FE', [
      stage('A 5000000, B 3000000, C 5000000, D 5000000, E 2000000, F 3000000', 0, out('E')),
      stage('A 5000000, B 3000000, C 6000000, D 6000000, F 3000000', 0, elect('C')),
      stage('A 5000000, B 3000000, C 6000000, D 6000000, F 3000000', 0, elect('D')),
      stage('A 5000000, B 3000000, C 6000000, D 6000000, F 3000000', 0, surplus('C', 250_000, 6_000_000)),
      stage('A 5041666, B 3083332, C 5750004, D 6000000, F 3000000', 124_998, surplus('D', 250_000, 6_000_000)),
      stage('A 5041666, B 3124998, C 5750004, D 5750004, F 3124998', 208_330, out('F', tie('earlier-count', 'B', 'F'))),
      stage('A 6041666, B 5208330, C 5750004, D 5750004', 249_996, fill('A', 'B')),
    ]),
  );
});

test('S18 after p24 drops the mark on Drift: the draw elects Drift first and Cube F runs in place of Bramble', () => {
  const before = countCubes(fixture(1657622685, 'ABCDEF', 4, S18_RANKINGS, S18_MARKS));
  const after = countCubes(fixture(1657622685, 'ABCDEF', 4, S18_RANKINGS, { ...S18_MARKS, D: 2 }));
  assert.deepEqual(
    after,
    result(4, 5_750_000, 23, 'DCAF', 'EB', 'BE', [
      stage('A 5000000, B 3000000, C 5000000, D 5000000, E 2000000, F 3000000', 0, out('E')),
      stage('A 5000000, B 3000000, C 6000000, D 6000000, F 3000000', 0, elect('D')),
      stage('A 5000000, B 3000000, C 6000000, D 6000000, F 3000000', 0, elect('C')),
      stage('A 5000000, B 3000000, C 6000000, D 6000000, F 3000000', 0, surplus('D', 250_000, 6_000_000)),
      stage('A 5000000, B 3041666, C 6000000, D 5750004, F 3124998', 83_332, surplus('C', 250_000, 6_000_000)),
      stage('A 5041666, B 3124998, C 5750004, D 5750004, F 3124998', 208_330, out('B', tie('earlier-count', 'F', 'B'))),
      stage('A 6083332, C 5750004, D 5750004, F 3208330', 2_208_330, fill('A', 'F')),
    ]),
  );
  // The two counts first differ at stage 2, an election between two Cubes level on votes so far.
  assert.deepEqual(after.stages[0], before.stages[0]);
  assert.deepEqual([before.stages[1].action, after.stages[1].action], [elect('C'), elect('D')]);
});

// ---------- the fewer-avoids counts (section 5), each with its family ----------
// Section 22.1 prints the alternatives, not the families. Each family here is the set of lineups at
// the fewest avoided seats, M, as the amend prototype's lineupDeficits gives it for that night.

test('S2 fewer-avoids: family {Arcana, Cinder} (0 avoided seats; the other pairs have 1), so Bramble is dead at once', () => {
  const count = countCubes({ ...S2, family: [lineup('ABC', 'AC')] });
  assert.deepEqual(
    count,
    result(2, 8_000_000, 16, 'AC', 'B', 'B', [stage('A 11000000, B 5000000, C 0', 0, dead('B')), stage('A 16000000, C 0', 0, fill('A', 'C'))]),
  );
});

test('S3 fewer-avoids: family {Arcana, Cinder} (1 avoided seat; the other pairs have 2), and Xan\'s ballot is lost', () => {
  const count = countCubes({ ...S3, family: [lineup('ABC', 'AC')] });
  assert.deepEqual(
    count,
    result(2, 6_500_000, 13, 'AC', 'B', 'B', [
      stage('A 12000000, B 1000000, C 0', 0, dead('B')),
      stage('A 12000000, C 0', 1_000_000, fill('A', 'C')),
    ]),
  );
});

test('S5 fewer-avoids: family {Cinder}, the one Cube nobody marked, so Bramble and Arcana go out on avoids', () => {
  const count = countCubes({ ...S5, family: [lineup('ABC', 'C')] });
  assert.deepEqual(
    count,
    result(1, 8_000_000, 8, 'C', 'BA', 'AB', [
      stage('A 7000000, B 0, C 1000000', 0, dead('B')),
      stage('A 7000000, C 1000000', 0, dead('A')),
      stage('C 8000000', 0, fill('C')),
    ]),
  );
});

test('S12 fewer-avoids: family {Thicket}, the one Cube nobody marked, so Lantern goes out on avoids', () => {
  const count = countCubes({ ...S12, family: [lineup('LT', 'T')] });
  assert.deepEqual(
    count,
    result(1, 8_000_000, 8, 'T', 'L', 'L', [stage('L 7000000, T 1000000', 0, dead('L')), stage('T 6000000', 2_000_000, fill('T'))]),
  );
});

// ---------- the flip (section 5, count notes) ----------
// stage.ts's draw check counts again with one draw turned the other way: at one exclusion or election, a
// Cube level with the one the stage picks on votes at every stage so far and on marks (a drawn Cube) is
// picked instead. SS-4 (engine stress tests): one table; Bramble and Cinder tie on 1 vote, and whichever
// goes out first hands its ballot on first (Bramble's to Drift, Cinder's to Arcana), so that Cube leads
// at stage 2 and wins the tie at 4 votes each.

const SS4 = (seed: number): CountArgs => fixture(seed, 'ABCD', 1, [...many(3, 'A'), ...many(3, 'D'), ['B', 'D'], ['C', 'A']]);

test('flip: SS-4 counted with Cinder out in Bramble\'s place elects Arcana, as the other draw does', () => {
  assert.deepEqual(countCubes(SS4(1)).elected, ['D']);
  const flipped = countCubes({ ...SS4(1), flip: { stage: 0, cube: 'C' } });
  assert.deepEqual(
    flipped,
    result(1, 8_000_000, 8, 'A', 'CBD', 'DBC', [
      stage('A 3000000, B 1000000, C 1000000, D 3000000', 0, out('C', tie('draw', 'C', 'B'))),
      stage('A 4000000, B 1000000, D 3000000', 0, out('B')),
      stage('A 4000000, D 4000000', 0, out('D', tie('earlier-count', 'A', 'D'))),
      stage('A 4000000', 4_000_000, fill('A')),
    ]),
  );
  // Seed 2's draw puts Cinder out by itself: the same count but for the order of the first tie note.
  const other = countCubes(SS4(2));
  assert.deepEqual(other.stages[0].action, out('C', tie('draw', 'B', 'C')));
  assert.deepEqual({ ...other, stages: other.stages.slice(1) }, { ...flipped, stages: flipped.stages.slice(1) });
});

test('flip: in a tie noted avoids, a Cube level with the excluded one on votes and on marks goes out in its place', () => {
  // The tie notes case above, with distinct draw numbers: D goes out of a tie noted avoids, since Cinder
  // has no mark, yet Bramble has one mark like D and only the draw set the two apart.
  const args = countArgs('ABCD', 1, [...many(5, 'A'), ...many(1, 'B'), ...many(1, 'C'), ...many(1, 'D')], { marks: [0, 1, 0, 1], draws: [1, 3, 2, 4] });
  const base = countCubes(args);
  assert.deepEqual(base.stages[0].action, out('D', tie('avoids', 'C', 'B', 'D')));
  assert.deepEqual(
    countCubes({ ...args, flip: { stage: 0, cube: 'B' } }),
    result(1, 8_000_000, 8, 'A', 'BDC', 'CDB', [
      stage('A 5000000, B 1000000, C 1000000, D 1000000', 0, out('B', tie('avoids', 'C', 'B', 'D'))),
      stage('A 5000000, C 1000000, D 1000000', 1_000_000, out('D', tie('avoids', 'C', 'D'))),
      stage('A 5000000, C 1000000', 2_000_000, out('C')),
      stage('A 5000000', 3_000_000, fill('A')),
    ]),
  );
  // Cinder is level on votes at every stage but not on marks: the flip leaves it alone.
  assert.deepEqual(countCubes({ ...args, flip: { stage: 0, cube: 'C' } }), base);
});

test('flip: ignored unless the Cube is hopeful and only the draw sets it apart from the Cube the stage picks, and with a family', () => {
  const args = SS4(1);
  const base = countCubes(args);
  const cases: [string, CountArgs][] = [
    ['left out', args],
    ['null', { ...args, flip: null }],
    ['the Cube the draw put out', { ...args, flip: { stage: 0, cube: 'B' } }],
    ['a Cube not in the tie', { ...args, flip: { stage: 0, cube: 'A' } }],
    ['a Cube not on offer', { ...args, flip: { stage: 0, cube: 'Z' } }],
    ['an exclusion with no tie', { ...args, flip: { stage: 1, cube: 'A' } }],
    ['a tie an earlier count settled', { ...args, flip: { stage: 2, cube: 'D' } }],
    ['the fill', { ...args, flip: { stage: 3, cube: 'A' } }],
    ['a stage past the end', { ...args, flip: { stage: 9, cube: 'C' } }],
    ['a stage below 0', { ...args, flip: { stage: -1, cube: 'C' } }],
    ['a stage between two', { ...args, flip: { stage: 0.5, cube: 'C' } }],
  ];
  for (const [label, given] of cases) assert.deepEqual(countCubes(given), base, label);
  // One mark on Bramble settles the tie by avoid marks, and the flip leaves that alone.
  const marked: CountArgs = { ...args, marks: [0, 1, 0, 0] };
  const markedCount = countCubes(marked);
  assert.deepEqual(markedCount.stages[0].action, out('B', tie('avoids', 'C', 'B')));
  assert.deepEqual(countCubes({ ...marked, flip: { stage: 0, cube: 'C' } }), markedCount, 'avoids');
  // A family that allows every lineup counts as no family, so this shows the flip is ignored with one.
  const family = ['A', 'B', 'C', 'D'].map((id) => lineup('ABCD', id));
  assert.deepEqual(countCubes({ ...args, family, flip: { stage: 0, cube: 'C' } }), base, 'family');
});

test('flip: at an election, a Cube level with the elected one on votes and on marks is elected first, and its surplus moves first', () => {
  // S18 after p24 drops the mark on Drift: the draw elects Drift, then Cinder, and Drift's surplus moves
  // first. Elected first, Cinder counts as the stronger of the two, so the count is the one the mark gave.
  const after = fixture(1657622685, 'ABCDEF', 4, S18_RANKINGS, { ...S18_MARKS, D: 2 });
  const marked = fixture(1657622685, 'ABCDEF', 4, S18_RANKINGS, S18_MARKS);
  assert.deepEqual(countCubes({ ...after, flip: { stage: 1, cube: 'C' } }), countCubes(marked));
  const base = countCubes(after);
  assert.deepEqual(base.elected, ['D', 'C', 'A', 'F']);
  const cases: [string, CountArgs][] = [
    ['the Cube the draw elected', { ...after, flip: { stage: 1, cube: 'D' } }],
    ['a Cube elected at an earlier stage', { ...after, flip: { stage: 2, cube: 'D' } }],
    ['a Cube below the quota', { ...after, flip: { stage: 1, cube: 'A' } }],
    ['a surplus, to a Cube whose surplus has moved', { ...after, flip: { stage: 4, cube: 'D' } }],
  ];
  for (const [label, given] of cases) assert.deepEqual(countCubes(given), base, label);
  // With p24's mark on Drift, marks elect Cinder first: the flip leaves that alone.
  assert.deepEqual(countCubes({ ...marked, flip: { stage: 1, cube: 'D' } }), countCubes(marked), 'marks');
  // Turned at the surplus instead, Cinder's surplus moves first: the same count as turning the election,
  // but for the order of the two elections.
  const atSurplus = countCubes({ ...after, flip: { stage: 3, cube: 'C' } });
  const atElection = countCubes({ ...after, flip: { stage: 1, cube: 'C' } });
  assert.deepEqual(atSurplus.stages.slice(0, 3), base.stages.slice(0, 3));
  assert.deepEqual(atSurplus.stages.slice(3), atElection.stages.slice(3));
  assert.deepEqual([atSurplus.elected, atElection.elected], [ids('DCAB'), ids('CDAB')]);
});

// A preset over the quota, level with an elected Cube: the draw picks whose surplus moves first, and no
// election draw holds the two (oracle review of 2026-12-10). Three tables; Pine (P) is the preset and
// Ember (E) reaches the quota, 5 votes each; Pine's ballots go on to Rook (R) and Ember's to Sable (S), and
// the Cube that gets its share first leads Rook against Sable on the earlier count.
const PRESET_SURPLUS = (draws: number[], marks = [0, 0, 0, 0, 0]): CountArgs =>
  countArgs('EPRST', 3, [...many(5, 'P>R'), ...many(5, 'E>S'), ['R'], ['S'], ['T']], { presets: ['P'], draws, marks });

test('flip: at a surplus, a Cube level with the one whose surplus moves, on votes and on marks, moves its surplus first', () => {
  const args = PRESET_SURPLUS([2, 1, 3, 4, 5]);
  const base = countCubes(args);
  assert.deepEqual(
    base,
    result(3, 4_333_333, 13, 'PER', 'TS', 'ST', [
      stage('E 5000000, P 5000000, R 1000000, S 1000000, T 1000000', 0, preset('P')),
      stage('E 5000000, P 5000000, R 1000000, S 1000000, T 1000000', 0, elect('E')),
      stage('E 5000000, P 5000000, R 1000000, S 1000000, T 1000000', 0, surplus('P', 666_667, 5_000_000)),
      stage('E 5000000, P 4333335, R 1666665, S 1000000, T 1000000', 0, surplus('E', 666_667, 5_000_000)),
      stage('E 4333335, P 4333335, R 1666665, S 1666665, T 1000000', 0, out('T')),
      stage('E 4333335, P 4333335, R 1666665, S 1666665', 1_000_000, out('S', tie('earlier-count', 'R', 'S'))),
      stage('E 4333335, P 4333335, R 1666665', 2_666_665, fill('R')),
    ]),
  );
  // Turned at stage 3, Ember's surplus moves first and Sable runs: the same count as Ember's draw number
  // moved just ahead of Pine's.
  const flipped = countCubes({ ...args, flip: { stage: 2, cube: 'E' } });
  assert.deepEqual(flipped, countCubes({ ...args, draws: [0.5, 1, 3, 4, 5] }));
  assert.deepEqual([flipped.stages[2].action, flipped.elected], [surplus('E', 666_667, 5_000_000), ids('PES')]);
  const cases: [string, CountArgs][] = [
    ['the Cube whose surplus the draw moved', { ...args, flip: { stage: 2, cube: 'P' } }],
    ['a hopeful Cube', { ...args, flip: { stage: 2, cube: 'R' } }],
    ['a Cube whose surplus has moved', { ...args, flip: { stage: 3, cube: 'P' } }],
  ];
  for (const [label, given] of cases) assert.deepEqual(countCubes(given), base, label);
  // One mark on Pine moves Ember's surplus first by marks: the flip leaves that alone.
  const marked = PRESET_SURPLUS([2, 1, 3, 4, 5], [0, 1, 0, 0, 0]);
  assert.deepEqual(countCubes(marked).stages[2].action, surplus('E', 666_667, 5_000_000));
  assert.deepEqual(countCubes({ ...marked, flip: { stage: 2, cube: 'P' } }), countCubes(marked), 'marks');
});

test('flip: with three Cubes level at the quota, the Cube elected out of draw order takes the draw place just ahead of the one the draw picked', () => {
  // Four tables. Arcana, Bramble and Cinder each have 4 votes, over the quota of 3.5, and the draw orders them
  // Bramble, Arcana, Cinder. Every other pair keeps its draw order, so surpluses still move in election order.
  const args = countArgs('ABCPRW', 4, [...many(4, 'A>P'), ...many(2, 'B>P'), ...many(2, 'B>R'), ...many(4, 'C>R'), ['P'], ['R']], { draws: [2, 1, 3, 4, 5, 6] });
  const order = (count: CubeCount): string =>
    count.stages.map((st) => (st.action.kind === 'elect' ? `elect ${st.action.cube}` : st.action.kind === 'surplus' ? `surplus ${st.action.cube}` : '')).filter((x) => x !== '').join(', ');
  assert.equal(order(countCubes(args)), 'elect B, elect A, elect C, surplus B, surplus A, surplus C');
  // Cinder in Bramble's place at the first election: Cinder, Bramble, Arcana.
  assert.equal(order(countCubes({ ...args, flip: { stage: 0, cube: 'C' } })), 'elect C, elect B, elect A, surplus C, surplus B, surplus A');
  // Cinder in Arcana's place at the second: Bramble stays first, then Cinder, Arcana.
  assert.equal(order(countCubes({ ...args, flip: { stage: 1, cube: 'C' } })), 'elect B, elect C, elect A, surplus B, surplus C, surplus A');
});

test('flip: the input stays as it was, frozen or not', () => {
  const given: CountArgs = Object.freeze({ ...frozen(SS4(1)), flip: Object.freeze({ stage: 0, cube: 'C' }) });
  const before = JSON.stringify(given);
  assert.deepEqual(countCubes(given).elected, ['A']);
  assert.equal(JSON.stringify(given), before);
});

/** A count with each tie note's Cubes in id order, for comparing counts whose draw numbers differ. */
function tiesAsSets(count: CubeCount): CubeCount {
  const stages = count.stages.map((st): CountStage => {
    const action = st.action;
    if (action.kind !== 'exclude' || action.tie === null) return st;
    return { ...st, action: { ...action, tie: { ...action.tie, cubes: [...action.tie.cubes].sort() } } };
  });
  return { ...count, stages };
}

/**
 * The drawn Cubes of a stage other than the one it picked: at an exclusion, the Cubes of its tie note level
 * with the excluded one on votes at every stage so far and on marks; at an election, the hopeful Cubes
 * level with the elected one the same way; at a surplus, the elected Cubes whose surplus has not moved,
 * level with the one whose surplus moves. None at any other stage.
 */
function drawnAt(args: CountArgs, count: CubeCount, s: number): string[] {
  const action = count.stages[s].action;
  if (action.kind !== 'exclude' && action.kind !== 'elect' && action.kind !== 'surplus') return [];
  const markOf = (id: string): number => args.marks[args.cubes.indexOf(id)];
  const votesAt = (st: CountStage, id: string): number | undefined => st.totals.find((v) => v.cubeId === id)?.votes;
  const soFar = count.stages.slice(0, s + 1);
  const level = (id: string): boolean => id !== action.cube && markOf(id) === markOf(action.cube) && soFar.every((st) => votesAt(st, id) === votesAt(st, action.cube));
  if (action.kind === 'exclude') return action.tie === null ? [] : action.tie.cubes.filter(level);
  const before = count.stages.slice(0, s).flatMap((st) => (st.action.kind === 'elect' ? [st.action.cube] : st.action.kind === 'preset' ? st.action.cubes : []));
  if (action.kind === 'elect') return count.stages[s].totals.map((v) => v.cubeId).filter((id) => !before.includes(id) && level(id));
  const moved = count.stages.slice(0, s).flatMap((st) => (st.action.kind === 'surplus' ? [st.action.cube] : []));
  return before.filter((id) => !moved.includes(id) && level(id));
}

/** A count with each election's Cube left out and `elected` in id order, for counts whose elections differ only in order. */
function electionsAsSets(count: CubeCount): CubeCount {
  const stages = count.stages.map((st): CountStage => (st.action.kind === 'elect' ? { ...st, action: { kind: 'elect', cube: '' } } : st));
  return { ...count, elected: [...count.elected].sort(), stages };
}

/**
 * Every flip of one count, checked against a count with plain draw numbers: the flipped Cube's number moved
 * just past the excluded Cube's, or just ahead of the elected Cube's or of the Cube whose surplus moves.
 * With distinct numbers that Cube is then the one the stage picks, and the move changes no pick at an
 * earlier stage (a Cube the draw put out or elected earlier had a number on the same side of both), but
 * at a surplus: there the moved number can also elect the Cube before a level Cube the draw elected
 * first, which changes only the order of elections. After it, the number of a Cube that is out is read
 * no more, and an elected one keeps its lead. So the two counts match, but for the order of Cubes inside
 * tie notes up to that stage, and at a surplus the order of elections.
 */
function checkFlips(args: CountArgs, label: string): { exclude: number; elect: number; surplus: number } {
  const base = countCubes(args);
  const made = { exclude: 0, elect: 0, surplus: 0 };
  for (const [s, st] of base.stages.entries()) {
    const action = st.action;
    if (action.kind !== 'exclude' && action.kind !== 'elect' && action.kind !== 'surplus') continue;
    const at = args.draws[args.cubes.indexOf(action.cube)];
    const moved = action.kind === 'exclude' ? at + 0.5 : at - 0.5;
    for (const cube of drawnAt(args, base, s)) {
      const picked = action.kind === 'exclude' ? 'out' : action.kind === 'elect' ? 'elected' : 'moving its surplus';
      const where: string = `${label}: ${cube} ${picked} in place of ${action.cube} at stage ${s + 1}`;
      const flipped = countCubes({ ...args, flip: { stage: s, cube } });
      checkCount(args, flipped, where);
      assert.deepEqual(flipped.stages.slice(0, s), base.stages.slice(0, s), `${where}: earlier stages`);
      assert.deepEqual(flipped.stages[s], { ...st, action: { ...action, cube } }, `${where}: the same stage but for the Cube`);
      const plain = countCubes({ ...args, draws: args.cubes.map((id, i) => (id === cube ? moved : args.draws[i])) });
      if (action.kind === 'surplus') assert.deepEqual(electionsAsSets(tiesAsSets(flipped)), electionsAsSets(tiesAsSets(plain)), where);
      else assert.deepEqual(tiesAsSets(flipped), tiesAsSets(plain), where);
      made[action.kind] += 1;
    }
  }
  return made;
}

test('flip: on seeded counts, the same count as moving the flipped Cube\'s draw number past the excluded Cube\'s or ahead of the picked one\'s', (t) => {
  const flips = { exclude: 0, elect: 0, surplus: 0 };
  for (let seed = 4001; seed <= 4600; seed += 1) {
    const r = seeded(seed);
    const drawn = seed <= 4450 ? randomArgs(r, 6, 20) : randomArgs(r, 12, 40);
    // Distinct draw numbers 8 apart, so a moved number never meets another; no marks on 2 nights in 3, so
    // more ties reach the draw.
    const draws = shuffled(r, drawn.cubes.map((_, i) => (i + 1) * 8));
    const marks = r.next() < 1 / 3 ? drawn.marks : drawn.cubes.map(() => 0);
    const made = checkFlips({ ...drawn, draws, marks }, `seed ${seed}`);
    flips.exclude += made.exclude;
    flips.elect += made.elect;
    flips.surplus += made.surplus;
  }
  t.diagnostic(`${flips.exclude} exclusion flips, ${flips.elect} election flips and ${flips.surplus} surplus flips checked`);
  assert.ok(flips.exclude >= 300 && flips.elect >= 30 && flips.surplus >= 10, `${flips.exclude} exclusion flips, ${flips.elect} election flips, ${flips.surplus} surplus flips`);
});

// ---------- properties on seeded random counts ----------

/** A new array in a seeded random order. */
function shuffled<T>(r: SeededRandom, list: readonly T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = r.int(0, i);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** A random count: small marks and short rankings so ties are common; presets on about 3 in 10. */
function randomArgs(r: SeededRandom, maxCubes: number, maxBallots: number): CountArgs {
  const cubes = LETTERS.slice(0, r.int(1, maxCubes)).split('');
  const seats = r.int(1, cubes.length);
  const rankings: string[][] = [];
  const players = r.int(0, maxBallots);
  for (let p = 0; p < players; p += 1) rankings.push(shuffled(r, cubes).slice(0, r.int(0, Math.min(cubes.length, 4))));
  const presets: string[] = [];
  const presetCount = r.next() < 0.3 ? r.int(1, seats) : 0;
  for (let i = 0; i < presetCount; i += 1) presets.push(r.pick(cubes));
  const smallDraws = r.next() < 0.3;
  return {
    cubes,
    rankings,
    seats,
    presets,
    family: null,
    draws: cubes.map(() => (smallDraws ? r.int(0, 2) : r.int(0, 2 ** 32 - 1))),
    marks: cubes.map(() => r.int(0, 2)),
  };
}

const bitCount = (mask: number): number => {
  let n = 0;
  for (let m = mask; m !== 0; m &= m - 1) n += 1;
  return n;
};

/** Every lineup of `seats` Cubes that holds the presets, as masks: the family that allows any lineup. */
function everyLineup(args: CountArgs): number[] {
  const need = args.presets.reduce((mask, id) => mask | (1 << args.cubes.indexOf(id)), 0);
  const all: number[] = [];
  for (let mask = 0; mask < 1 << args.cubes.length; mask += 1) {
    if (bitCount(mask) === args.seats && (mask & need) === need) all.push(mask);
  }
  return all;
}

/** Checks every count must pass. label names the seed. */
function checkCount(args: CountArgs, count: CubeCount, label: string): void {
  const C = args.cubes.length;
  const valid = args.rankings.filter((ranking) => ranking.length > 0).length;
  assert.equal(count.valid, valid, label);
  assert.equal(count.quota, Math.max(1, floorDiv(valid * COUNT_UNIT, args.seats)), label);
  assert.ok(count.stages.length <= 4 * C + 4, `${label}: ${count.stages.length} stages for ${C} Cubes`);
  assert.equal(count.elected.length, args.seats, label);
  assert.deepEqual([...count.elected, ...count.runnersUp].sort(), [...args.cubes].sort(), `${label}: every Cube once`);
  assert.deepEqual(count.runnersUp.slice(count.runnersUp.length - count.excluded.length), [...count.excluded].reverse(), label);
  const presets = [...new Set(args.presets)];
  assert.deepEqual(count.elected.slice(0, presets.length), presets, `${label}: presets first`);
  assert.equal(count.stages[0]?.action.kind === 'preset', presets.length > 0, label);

  const gone: string[] = [];
  const moved = new Set<string>();
  let lost = 0;
  for (const [i, st] of count.stages.entries()) {
    const where = `${label}, stage ${i + 1}`;
    const votesOf = (id: string): number => st.totals.find((v) => v.cubeId === id)?.votes ?? -1;
    assert.deepEqual(
      st.totals.map((v) => v.cubeId),
      args.cubes.filter((id) => !gone.includes(id)),
      `${where}: Cubes not yet excluded, in offer order`,
    );
    assert.equal(st.totals.reduce((sum, v) => sum + v.votes, 0) + st.exhausted, valid * COUNT_UNIT, `${where}: no vote made or lost`);
    assert.ok(st.exhausted >= lost, where);
    lost = st.exhausted;
    const action = st.action;
    if (action.kind === 'preset') assert.equal(i, 0, where);
    if (action.kind === 'fill') assert.equal(i, count.stages.length - 1, where);
    if (action.kind === 'elect') assert.ok(votesOf(action.cube) >= count.quota, where);
    if (action.kind === 'surplus') {
      assert.equal(action.total, votesOf(action.cube), where);
      assert.equal(action.surplus, action.total - count.quota, where);
      assert.ok(action.surplus > 0 && !moved.has(action.cube), where);
      moved.add(action.cube);
    }
    if (action.kind === 'exclude') {
      gone.push(action.cube);
      if (args.family === null) assert.equal(action.why, 'fewest-votes', where);
      if (action.why === 'avoids') assert.deepEqual([action.tie, action.kept], [null, []], where);
      if (args.family === null) assert.deepEqual(action.kept, [], where);
      if (action.tie !== null) {
        assert.ok(action.tie.cubes.length >= 2 && action.tie.cubes.includes(action.cube), where);
        for (const id of action.tie.cubes) assert.equal(votesOf(id), votesOf(action.cube), `${where}: ${id} level`);
        assert.ok(action.tie.cubes.every((id) => !action.kept.includes(id)), where);
      }
    }
  }
  assert.deepEqual(gone, count.excluded, label);
  if (args.family !== null) {
    const elected = count.elected.reduce((mask, id) => mask | (1 << args.cubes.indexOf(id)), 0);
    assert.ok(args.family.includes(elected), `${label}: the elected lineup is in the family`);
  }
}

/** Freeze an input all the way down, so any change to it throws. */
function frozen(args: CountArgs): CountArgs {
  const copy = structuredClone(args);
  for (const ranking of copy.rankings) Object.freeze(ranking);
  for (const list of [copy.cubes, copy.rankings, copy.presets, copy.draws, copy.marks]) Object.freeze(list);
  if (copy.family !== null) Object.freeze(copy.family);
  return Object.freeze(copy);
}

function runProperties(t: TestContext, firstSeed: number, nights: number, maxCubes: number, maxBallots: number): void {
  let longest = 0;
  let withFamily = 0;
  for (let seed = firstSeed; seed < firstSeed + nights; seed += 1) {
    const r = seeded(seed);
    const args = randomArgs(r, maxCubes, maxBallots);
    const label = `seed ${seed}`;
    const before = JSON.stringify(args);
    const count = countCubes(args);
    assert.equal(JSON.stringify(args), before, `${label}: input unchanged`);
    checkCount(args, count, label);
    longest = Math.max(longest, count.stages.length);
    assert.deepEqual(countCubes(frozen(args)), count, `${label}: same count again, from a frozen input`);
    assert.deepEqual(countCubes({ ...args, rankings: [...args.rankings].reverse() }), count, `${label}: ballot order does not matter`);

    // The offer order changes only the order of each stage's totals (no family here).
    const order = shuffled(r, args.cubes.map((_, i) => i));
    const reordered = countCubes({
      ...args,
      cubes: order.map((i) => args.cubes[i]),
      draws: order.map((i) => args.draws[i]),
      marks: order.map((i) => args.marks[i]),
    });
    const byId = (list: CubeVotes[]) => [...list].sort((a, b) => (a.cubeId < b.cubeId ? -1 : 1));
    assert.deepEqual(
      { ...reordered, stages: reordered.stages.map((st) => ({ ...st, totals: byId(st.totals) })) },
      { ...count, stages: count.stages.map((st) => ({ ...st, totals: byId(st.totals) })) },
      `${label}: offer order`,
    );

    // A family that allows every lineup counts the same as no family.
    const every = everyLineup(args);
    assert.deepEqual(countCubes({ ...args, family: every }), count, `${label}: every lineup allowed`);

    // A random part of that family: the count stays inside it.
    const family = every.filter(() => r.next() < 0.4);
    if (family.length === 0) family.push(r.pick(every));
    const held = { ...args, family };
    const before2 = JSON.stringify(held);
    const heldCount = countCubes(held);
    assert.equal(JSON.stringify(held), before2, `${label}: family input unchanged`);
    checkCount(held, heldCount, `${label} with a family of ${family.length}`);
    longest = Math.max(longest, heldCount.stages.length);
    if (heldCount.stages.some((st) => st.action.kind === 'exclude' && st.action.why === 'avoids')) withFamily += 1;
  }
  t.diagnostic(`${nights} nights: longest count ${longest} stages; avoids exclusions on ${withFamily} family counts`);
}

test('properties: small counts (1 to 6 Cubes, up to 20 ballots, many ties)', (t) => {
  runProperties(t, 1, 300, 6, 20);
});

test('properties: large counts (up to 12 Cubes and 120 ballots), never more than 4 * C + 4 stages', (t) => {
  runProperties(t, 1001, 150, 12, 120);
});
