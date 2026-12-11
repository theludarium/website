// Tests for seat.ts, the seating step of the Cube drafts engine: locks, passes by ballot rank and
// their misses, the guard and the players it relaxes, leftovers, and swaps. The fixture nights are
// ENGINE.md section 22.1's, built the way stage.ts builds its input. The guard is checked against a
// brute-force search on seeded small nights, and against Hall's theorem on larger ones. One night is
// staged whole, through stage.ts, to show a miss lost to the locks reaches the rows.
// Spec: docs/drafts/ENGINE.md section 6.
// Run: node --test tests/drafts/seat.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawNumber, seeded } from '../../src/lib/drafts/random.ts';
import { seatPlayers } from '../../src/lib/drafts/seat.ts';
import { stageFlight } from '../../src/lib/drafts/stage.ts';
import type { Miss, Placement, SeatMiss, SeatPlayer, SeatPlayersFn, SeatRun, SeededRandom } from '../../src/lib/drafts/types.ts';

type Case = { players: SeatPlayer[]; sizes: number[]; protect: number[] };

const byId = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
const range = (k: number): number[] => Array.from({ length: k }, (_, t) => t);
const run = (c: Case): SeatRun => seatPlayers(c.players, c.sizes, c.protect);
const miss = (table: number, rank: number, why: SeatMiss['why'], claimants: number, open: number, lostTo: SeatMiss['lostTo']): SeatMiss => ({
  table,
  rank,
  why,
  claimants,
  open,
  lostTo,
});

/** The protection line (ENGINE.md section 6): locked first, more priority, fewer marks on running Cubes, lower draw, smaller id. */
function protectionLine(players: readonly SeatPlayer[]): number[] {
  return range(players.length).sort((a, b) => {
    const x = players[a];
    const y = players[b];
    return Number(y.lock >= 0) - Number(x.lock >= 0) || y.priority - x.priority || x.avoid.length - y.avoid.length || x.draw - y.draw || byId(x.id, y.id);
  });
}

/** Pass order (ENGINE.md section 6): more priority, then the lower draw, then the smaller id. */
function passOrder(players: readonly SeatPlayer[]): number[] {
  return range(players.length).sort((a, b) => players[b].priority - players[a].priority || players[a].draw - players[b].draw || byId(players[a].id, players[b].id));
}

/** A hand-built player: tables they rank with ballot ranks, tables they avoid. */
const player = (id: string, ranking: number[], ranks: number[], draw: number, more: Partial<SeatPlayer> = {}): SeatPlayer => ({
  id,
  ranking,
  ranks,
  avoid: [],
  priority: 0,
  draw,
  lock: -1,
  ...more,
});

/** A hand-built night with the protection line worked out from the players. */
const handNight = (sizes: number[], players: SeatPlayer[]): Case => ({ players, sizes, protect: protectionLine(players) });

const indexOf = (c: Case, id: string): number => c.players.findIndex((p) => p.id === id);
const placementOf = (c: Case, r: SeatRun, id: string): Placement => r.placements[indexOf(c, id)];
const relaxedIds = (c: Case, r: SeatRun): string[] => r.relaxed.map((i) => c.players[i].id);
const lineOf = (c: Case, id: string): number => c.protect.indexOf(indexOf(c, id)) + 1;
const tableIds = (c: Case, r: SeatRun): string[][] =>
  range(c.sizes.length).map((t) =>
    c.players
      .filter((_, i) => r.placements[i].table === t)
      .map((p) => p.id)
      .sort(byId),
  );

/** Tables as ENGINE.md section 22.1 lists them, in seat order; sorted here, since seat order is stage.ts's. */
const listed = (...tables: string[]): string[][] => tables.map((t) => t.split(' ').sort(byId));

// ---------- fixture nights (ENGINE.md section 22.1) ----------

/** One fixture ballot: ranking 'A>C' best first and avoid 'BC', as Cube letters. */
type Ballot = { id: string; ranking?: string; avoid?: string; priority?: number; lock?: string };

/** "a1 to a9: A, avoid B" from ENGINE.md section 22. */
const many = (prefix: string, count: number, ranking: string, avoid = ''): Ballot[] => range(count).map((i) => ({ id: `${prefix}${i + 1}`, ranking, avoid }));

/**
 * A fixture night as stage.ts hands it to seatPlayers (ENGINE.md section 6, step 2): players in id
 * order, the running Cubes each ranked as table indexes with their ballot ranks (a marked Cube leaves
 * the ranking first), the tables they avoid, drawNumber(seed, 'draw', id), the lock table, and the
 * protection line. lineup: the Cube letters in table order. No fixture here marks every Cube on
 * offer, so no marks are set aside.
 */
function night(seed: number, lineup: string, sizes: number[], ballots: Ballot[]): Case {
  const tableOf = new Map([...lineup].map((cube, t): [string, number] => [cube, t]));
  const players = [...ballots]
    .sort((x, y) => byId(x.id, y.id))
    .map((b): SeatPlayer => {
      const avoid = [...(b.avoid ?? '')];
      const ranking: number[] = [];
      const ranks: number[] = [];
      const cleaned = (b.ranking ? b.ranking.split('>') : []).filter((cube) => !avoid.includes(cube));
      cleaned.forEach((cube, r) => {
        const t = tableOf.get(cube);
        if (t === undefined) return;
        ranking.push(t);
        ranks.push(r + 1);
      });
      return {
        id: b.id,
        ranking,
        ranks,
        avoid: avoid.flatMap((cube) => (tableOf.has(cube) ? [tableOf.get(cube)!] : [])),
        priority: b.priority ?? 0,
        draw: drawNumber(seed, 'draw', b.id),
        lock: b.lock === undefined ? -1 : tableOf.get(b.lock)!,
      };
    });
  return { players, sizes, protect: protectionLine(players) };
}

test('seatPlayers has the SeatPlayersFn signature', () => {
  const fn: SeatPlayersFn = seatPlayers;
  assert.equal(typeof fn, 'function');
});

test('fixtures S1 and S10: every first choice that fits, then a leftover for the one who missed', () => {
  const s1 = night(7, 'AB', [9, 7], [...many('a', 9, 'A', 'B'), ...many('b', 7, 'B>A')]);
  const r1 = run(s1);
  assert.deepEqual(tableIds(s1, r1), listed('a4 a8 a5 a9 a7 a3 a2 a1 a6', 'b3 b5 b2 b1 b7 b4 b6'));
  assert.ok(r1.placements.every((p) => p.how === 'pass' && p.pass === 1 && p.misses.length === 0 && !p.swapped));
  assert.deepEqual([r1.relaxed, r1.swaps], [[], 0]);

  // S10: Bramble runs at table 1 in ENGINE.md, index 0 here (the draw ordered the tie in the count), sizes 8/6.
  const s10 = night(14, 'BA', [8, 6], [...many('a', 7, 'A'), ...many('b', 7, 'B')]);
  const r10 = run(s10);
  assert.deepEqual(tableIds(s10, r10), listed('b6 b5 b1 a2 b3 b4 b2 b7', 'a4 a1 a6 a7 a5 a3'));
  assert.deepEqual(placementOf(s10, r10, 'a2'), { table: 0, how: 'leftover', pass: 0, swapped: false, misses: [miss(1, 1, 'full', 7, 6, 'draw')] });
  assert.deepEqual([r10.relaxed, r10.swaps], [[], 0]);
});

test('fixtures S2 and S2b: a relaxed player takes the open seat, and pass 3 finds a full table from an earlier pass', () => {
  const ballots = [...many('a', 11, 'A>C', 'B'), ...many('b', 5, 'B>A>C')];
  const s2 = night(11, 'AB', [10, 6], ballots);
  const r2 = run(s2);
  assert.deepEqual(tableIds(s2, r2), listed('a10 a5 a9 a1 a6 a11 a7 a4 a3 a8', 'b4 b1 b5 b3 b2 a2'));
  assert.deepEqual(relaxedIds(s2, r2), ['a2']);
  assert.equal(lineOf(s2, 'a2'), 16);
  assert.deepEqual(placementOf(s2, r2, 'a2'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 1, 'full', 11, 10, 'draw')] });
  assert.deepEqual(placementOf(s2, r2, 'b1'), { table: 1, how: 'pass', pass: 1, swapped: false, misses: [] });

  // S2b: the host's lineup A, C at 8/8. Cinder is a10's second choice and b1's third.
  const s2b = night(11, 'AC', [8, 8], ballots);
  const r2b = run(s2b);
  assert.deepEqual(tableIds(s2b, r2b), listed('a5 a9 a1 a6 a11 a7 a3 a8', 'a10 b4 b1 b5 b3 a4 b2 a2'));
  assert.deepEqual(placementOf(s2b, r2b, 'a10'), { table: 1, how: 'pass', pass: 2, swapped: false, misses: [miss(0, 1, 'full', 11, 8, 'draw')] });
  assert.deepEqual(placementOf(s2b, r2b, 'b1'), { table: 1, how: 'pass', pass: 3, swapped: false, misses: [miss(0, 2, 'full', 5, 0, 'earlier-pass')] });
  assert.deepEqual([r2b.relaxed, r2b.swaps], [[], 0]);
});

test('fixtures S3 and S3b: the last players in line are relaxed, and a player who avoids every running Cube is too', () => {
  const ballots = [...many('a', 12, 'A', 'B'), { id: 'Xan', ranking: 'B', avoid: 'AC' }, ...many('n', 3, '')];
  const s3 = night(3, 'AB', [10, 6], ballots);
  const r3 = run(s3);
  assert.deepEqual(tableIds(s3, r3), listed('a12 a5 a10 a4 a11 a1 a6 a8 a7 a9', 'n1 n2 a2 a3 Xan n3'));
  assert.deepEqual(relaxedIds(s3, r3), ['a2', 'a3']);
  assert.deepEqual([lineOf(s3, 'a2'), lineOf(s3, 'a3')], [15, 16]);
  assert.deepEqual(placementOf(s3, r3, 'a2'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 1, 'full', 12, 10, 'draw')] });
  assert.deepEqual(placementOf(s3, r3, 'Xan'), { table: 1, how: 'pass', pass: 1, swapped: false, misses: [] });
  assert.deepEqual(placementOf(s3, r3, 'n1'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [] });

  // S3b: with A and C running, Xan avoids both tables, so Xan is relaxed and lands on Cinder.
  const s3b = night(3, 'AC', [8, 8], ballots);
  const r3b = run(s3b);
  assert.deepEqual(tableIds(s3b, r3b), listed('a12 a10 a4 a11 a1 a6 a7 a9', 'a5 n1 n2 a2 a8 a3 Xan n3'));
  assert.deepEqual(relaxedIds(s3b, r3b), ['Xan']);
  assert.deepEqual(placementOf(s3b, r3b, 'Xan'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [] });
});

test('fixtures S6 and S7: priority goes first in a pass, and locks are seated before any pass', () => {
  const s6 = night(6, 'AB', [8, 8], [{ id: 'Pia', ranking: 'A>B', priority: 1 }, ...many('a', 10, 'A>B'), ...many('b', 5, 'B>A')]);
  const r6 = run(s6);
  assert.deepEqual(tableIds(s6, r6), listed('a2 Pia a3 a1 a9 a5 a4 a10', 'a6 b1 b3 a7 a8 b4 b5 b2'));
  assert.deepEqual(placementOf(s6, r6, 'Pia'), { table: 0, how: 'pass', pass: 1, swapped: false, misses: [] });
  for (const id of ['a6', 'a7', 'a8']) {
    assert.deepEqual(placementOf(s6, r6, id), { table: 1, how: 'pass', pass: 2, swapped: false, misses: [miss(0, 1, 'full', 11, 8, 'draw')] }, id);
  }
  assert.deepEqual(placementOf(s6, r6, 'b1'), { table: 1, how: 'pass', pass: 1, swapped: false, misses: [] });

  // S7: Fay has the featured seat at Cinder (table 1 in ENGINE.md, index 0 here), which seating reads as a
  // lock; Gus is locked to Bramble, a Cube Gus marked.
  const s7 = night(8, 'CB', [6, 8], [
    { id: 'Fay', ranking: 'A>B', lock: 'C' },
    { id: 'Gus', ranking: 'A', avoid: 'B', lock: 'B' },
    ...many('p', 6, 'A>B>C'),
    ...many('q', 6, 'B>A'),
  ]);
  const r7 = run(s7);
  assert.deepEqual(tableIds(s7, r7), listed('Fay p2 p4 p1 p3 p6', 'p5 q6 q1 q5 q4 Gus q2 q3'));
  assert.deepEqual(placementOf(s7, r7, 'Fay'), { table: 0, how: 'lock', pass: 0, swapped: false, misses: [] });
  assert.deepEqual(placementOf(s7, r7, 'Gus'), { table: 1, how: 'lock', pass: 0, swapped: false, misses: [] });
  assert.deepEqual(placementOf(s7, r7, 'p5'), { table: 1, how: 'pass', pass: 2, swapped: false, misses: [] });
  assert.deepEqual(placementOf(s7, r7, 'p1'), { table: 0, how: 'pass', pass: 3, swapped: false, misses: [miss(1, 2, 'full', 6, 1, 'draw')] });
  assert.deepEqual([r7.relaxed, r7.swaps], [[], 0]);
});

test('fixtures S9 and S17: relaxed players take the seats nobody else needs, and held seats wait for the players who need them', () => {
  const s9 = night(20, 'ABC', [8, 6, 6], [...many('a', 10, 'A', 'BC'), ...many('b', 10, 'B>C')]);
  const r9 = run(s9);
  assert.deepEqual(tableIds(s9, r9), listed('a10 a9 a2 a7 a3 a5 a8 a6', 'b1 b9 b4 b7 b2 b5', 'a1 b6 b8 b3 a4 b10'));
  assert.deepEqual(relaxedIds(s9, r9), ['a1', 'a4']);
  assert.deepEqual([lineOf(s9, 'a1'), lineOf(s9, 'a4')], [19, 20]);
  for (const id of ['a1', 'a4']) {
    assert.deepEqual(placementOf(s9, r9, id), { table: 2, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 1, 'full', 10, 8, 'draw')] }, id);
  }
  assert.deepEqual(placementOf(s9, r9, 'b3'), { table: 2, how: 'pass', pass: 2, swapped: false, misses: [miss(1, 1, 'full', 10, 6, 'draw')] });

  // S17: b8 asks for Arcana while its open seats are still needed by a1 to a6; b7 asks once it is full.
  const s17 = night(5, 'AB', [8, 8], [...many('a', 6, 'A', 'B'), ...many('b', 10, 'A>B')]);
  const r17 = run(s17);
  assert.deepEqual(tableIds(s17, r17), listed('a6 a1 a4 b2 a5 a2 a3 b10', 'b7 b1 b4 b3 b9 b6 b8 b5'));
  assert.deepEqual(placementOf(s17, r17, 'b8'), { table: 1, how: 'pass', pass: 2, swapped: false, misses: [miss(0, 1, 'held', 16, 8, null)] });
  assert.deepEqual(placementOf(s17, r17, 'b7'), { table: 1, how: 'pass', pass: 2, swapped: false, misses: [miss(0, 1, 'full', 16, 8, 'draw')] });
  assert.deepEqual([r17.relaxed, r17.swaps], [[], 0]);
});

// ---------- the rules one at a time ----------

test('locks: locked players take their lock table first, even one they avoid, and are never relaxed', () => {
  const c = handNight(
    [2, 2],
    [
      player('k1', [1], [1], 9, { avoid: [0], lock: 0 }),
      player('k2', [0], [1], 8, { lock: 1 }),
      player('x', [0], [1], 1),
      player('y', [0], [1], 2),
    ],
  );
  const r = run(c);
  assert.deepEqual(placementOf(c, r, 'k1'), { table: 0, how: 'lock', pass: 0, swapped: false, misses: [] });
  assert.deepEqual(placementOf(c, r, 'k2'), { table: 1, how: 'lock', pass: 0, swapped: false, misses: [] });
  // The lock left one seat at table 0: x has the lower draw.
  assert.deepEqual(placementOf(c, r, 'x'), { table: 0, how: 'pass', pass: 1, swapped: false, misses: [] });
  assert.deepEqual(placementOf(c, r, 'y'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 1, 'full', 2, 1, 'draw')] });
  assert.deepEqual([r.relaxed, r.swaps], [[], 0]);
});

test('passes go by ballot rank: a player whose first choice sat out claims in pass 2, with the second choices', () => {
  // s ranked a Cube that sat out first, so table 0 is s's rank 2, as it is g's. f takes the first seat in pass 1.
  const c = handNight([2, 2], [player('f', [0], [1], 9), player('g', [0], [2], 1), player('s', [0], [2], 2), player('h', [], [], 3)]);
  const r = run(c);
  assert.deepEqual(placementOf(c, r, 'f'), { table: 0, how: 'pass', pass: 1, swapped: false, misses: [] });
  assert.deepEqual(placementOf(c, r, 'g'), { table: 0, how: 'pass', pass: 2, swapped: false, misses: [] });
  assert.deepEqual(placementOf(c, r, 's'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 2, 'full', 2, 1, 'draw')] });
  assert.deepEqual(placementOf(c, r, 'h'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [] });
});

test('pass order: more priority first, then the lower draw, then the smaller id', () => {
  const withPriority = handNight([1, 2], [player('x', [0], [1], 5), player('y', [0], [1], 9, { priority: 1 }), player('z', [], [], 1)]);
  const r1 = run(withPriority);
  assert.equal(placementOf(withPriority, r1, 'y').table, 0);
  assert.deepEqual(placementOf(withPriority, r1, 'x').misses, [miss(0, 1, 'full', 2, 1, 'priority')]);

  // Equal draws fall to the smaller id; the input order does not matter.
  const sameDraw = handNight([1, 2], [player('x2', [0], [1], 3), player('x1', [0], [1], 3), player('w', [0], [1], 7)]);
  const r2 = run(sameDraw);
  assert.equal(placementOf(sameDraw, r2, 'x1').table, 0);
  assert.deepEqual(placementOf(sameDraw, r2, 'x2').misses, [miss(0, 1, 'full', 3, 1, 'draw')]);
  assert.deepEqual(placementOf(sameDraw, r2, 'w').misses, [miss(0, 1, 'full', 3, 1, 'draw')]);
});

test('full misses say what filled the table: an earlier pass, priority, or the draw', () => {
  // f fills table 0 in pass 1; s loses table 1 to g on the draw, then finds table 0 already full in pass 2.
  const earlier = handNight([1, 1, 2], [player('f', [0], [1], 9), player('g', [1], [1], 1), player('s', [1, 0], [1, 2], 2), player('h', [], [], 3)]);
  const r1 = run(earlier);
  assert.deepEqual(placementOf(earlier, r1, 's'), {
    table: 2,
    how: 'leftover',
    pass: 0,
    swapped: false,
    misses: [miss(1, 1, 'full', 2, 1, 'draw'), miss(0, 2, 'full', 1, 0, 'earlier-pass')],
  });

  // Two open seats. Players with more priority than x take both: priority.
  const outranked = handNight([2, 1], [player('y1', [0], [1], 8, { priority: 2 }), player('y2', [0], [1], 9, { priority: 1 }), player('x', [0], [1], 1)]);
  assert.deepEqual(placementOf(outranked, run(outranked), 'x').misses, [miss(0, 1, 'full', 3, 2, 'priority')]);

  // Two open seats, but only one went to a player with more priority than x2: the draw settled the other.
  const drawn = handNight([2, 1], [player('y1', [0], [1], 8, { priority: 2 }), player('x1', [0], [1], 1, { priority: 1 }), player('x2', [0], [1], 2, { priority: 1 })]);
  assert.deepEqual(placementOf(drawn, run(drawn), 'x2').misses, [miss(0, 1, 'full', 3, 2, 'draw')]);
});

test('full misses say locks when locked players hold every seat, and earlier-pass once a pass took one', () => {
  // k1 and k2 are locked to table 0 and fill it before any pass. x finds it full in pass 1, where
  // nobody can rank it higher, and y in pass 2: both lost it to the locks.
  const filled = handNight([2, 2], [player('k1', [1], [1], 8, { lock: 0 }), player('k2', [1], [1], 9, { lock: 0 }), player('x', [0, 1], [1, 2], 1), player('y', [0], [2], 2)]);
  const r1 = run(filled);
  assert.deepEqual(placementOf(filled, r1, 'x'), { table: 1, how: 'pass', pass: 2, swapped: false, misses: [miss(0, 1, 'full', 1, 0, 'locks')] });
  assert.deepEqual(placementOf(filled, r1, 'y'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 2, 'full', 1, 0, 'locks')] });

  // k holds one of table 0's two seats and f takes the other in pass 1, so s finds it full after an earlier pass.
  const partly = handNight([2, 2], [player('k', [], [], 9, { lock: 0 }), player('f', [0], [1], 1), player('s', [0], [2], 2), player('h', [], [], 3)]);
  const r2 = run(partly);
  assert.deepEqual(placementOf(partly, r2, 'f'), { table: 0, how: 'pass', pass: 1, swapped: false, misses: [] });
  assert.deepEqual(placementOf(partly, r2, 's'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 2, 'full', 1, 0, 'earlier-pass')] });
});

test('held: the guard keeps open seats for players with nowhere else to go', () => {
  // z avoids table 1, so z needs table 0's only seat; x asks for it first and is held off it.
  const c = handNight([1, 1], [player('x', [0], [1], 1), player('z', [], [], 2, { avoid: [1] })]);
  const r = run(c);
  assert.deepEqual(placementOf(c, r, 'x'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 1, 'held', 1, 1, null)] });
  assert.deepEqual(placementOf(c, r, 'z'), { table: 0, how: 'leftover', pass: 0, swapped: false, misses: [] });
  assert.deepEqual(r.relaxed, []);
});

test('relaxed players follow the protection line, not the pass order, and land on a Cube they avoid', () => {
  // u and v both avoid table 1 and want table 0's one seat. u is ahead in pass order (lower draw).
  const players = [player('u', [0], [1], 1, { avoid: [1] }), player('v', [0], [1], 2, { avoid: [1] })];
  const uFirst = run({ players, sizes: [1, 1], protect: [0, 1] });
  assert.deepEqual(uFirst.relaxed, [1]);
  assert.deepEqual(uFirst.placements[1], { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 1, 'full', 2, 1, 'draw')] });

  // With v ahead in line, u still asks first, but the seat is held for v, and u is the one relaxed.
  const vFirst = run({ players, sizes: [1, 1], protect: [1, 0] });
  assert.deepEqual(vFirst.relaxed, [0]);
  assert.deepEqual(vFirst.placements[0], { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [miss(0, 1, 'held', 2, 1, null)] });
  assert.deepEqual(vFirst.placements[1], { table: 0, how: 'pass', pass: 1, swapped: false, misses: [] });
});

test('leftovers take the accepted table with the most open seats, the lower number on a tie', () => {
  const seated = [player('p1', [0], [1], 90), player('p2', [0], [1], 91), player('p3', [1], [1], 92)];
  const leftovers = range(5).map((i) => player(`l${i + 1}`, [], [], i + 1));
  const plain = handNight([3, 3, 2], [...seated, ...leftovers]);
  const r1 = run(plain);
  assert.deepEqual(['l1', 'l2', 'l3', 'l4', 'l5'].map((id) => placementOf(plain, r1, id).table), [1, 2, 0, 1, 2]);
  assert.ok(['l1', 'l2', 'l3', 'l4', 'l5'].every((id) => placementOf(plain, r1, id).how === 'leftover'));

  // l1 avoids table 1, so it takes table 2, the most open of the tables it accepts.
  const avoiding = handNight([3, 3, 2], [...seated, { ...leftovers[0], avoid: [1] }, ...leftovers.slice(1)]);
  const r2 = run(avoiding);
  assert.deepEqual(['l1', 'l2', 'l3', 'l4', 'l5'].map((id) => placementOf(avoiding, r2, id).table), [2, 1, 0, 1, 2]);
});

test('one table: everyone sits at it, and a player who avoids it is relaxed', () => {
  const c = handNight([4], [player('a', [0], [1], 4), player('b', [], [], 3, { avoid: [0] }), player('c', [], [], 2), player('d', [0], [2], 1)]);
  const r = run(c);
  assert.ok(r.placements.every((p) => p.table === 0));
  assert.deepEqual(relaxedIds(c, r), ['b']);
  assert.deepEqual(
    c.players.map((p, i) => `${p.id} ${r.placements[i].how} ${r.placements[i].pass}`),
    ['a pass 1', 'b leftover 0', 'c leftover 0', 'd pass 2'],
  );
});

test('swaps: two players trade only when both gain strictly, and never a locked player', () => {
  // stage.ts never sends two tables at one rank, so the passes there leave no pair to swap. Here a
  // and b each rank a second table at rank 1 that no pass claims, so both end up as leftovers.
  const c = handNight([1, 1, 1], [player('c', [0], [1], 1), player('a', [0, 2], [1, 1], 2), player('b', [0, 1], [1, 1], 3)]);
  const r = run(c);
  assert.equal(r.swaps, 1);
  assert.deepEqual(placementOf(c, r, 'a'), { table: 2, how: 'leftover', pass: 0, swapped: true, misses: [miss(0, 1, 'full', 3, 1, 'draw')] });
  assert.deepEqual(placementOf(c, r, 'b'), { table: 1, how: 'leftover', pass: 0, swapped: true, misses: [miss(0, 1, 'full', 3, 1, 'draw')] });
  assert.deepEqual(placementOf(c, r, 'c'), { table: 0, how: 'pass', pass: 1, swapped: false, misses: [] });

  // b ranks only table 0 now, so tables 1 and 2 score the same for b: a would gain, b would not.
  const oneSided = handNight([1, 1, 1], [player('c', [0], [1], 1), player('a', [0, 2], [1, 1], 2), player('b', [0], [1], 3)]);
  const r2 = run(oneSided);
  assert.equal(r2.swaps, 0);
  assert.deepEqual([placementOf(oneSided, r2, 'a').table, placementOf(oneSided, r2, 'b').table], [1, 2]);

  // b is locked to table 2: both would gain, but a lock is the host's promise.
  const locked = handNight([1, 1, 1], [player('c', [0], [1], 1), player('a', [0, 2], [1, 1], 2), player('b', [1], [1], 3, { lock: 2 })]);
  const r3 = run(locked);
  assert.equal(r3.swaps, 0);
  assert.deepEqual([placementOf(locked, r3, 'a').table, placementOf(locked, r3, 'b').table], [1, 2]);
});

// ---------- the guard against a brute-force search ----------

/** Tables a player accepts: the lock table alone, else every table they do not avoid. */
const acceptOf = (p: SeatPlayer, k: number): number[] => (p.lock >= 0 ? [p.lock] : range(k).filter((t) => !p.avoid.includes(t)));

/**
 * Brute force: is there a seating in which each player with at[p] >= 0 sits at that table, every
 * other player sits at a table from accept[p], and each table holds exactly its size? It tries every
 * table for every free player in turn.
 */
function seatingExists(sizes: readonly number[], accept: readonly (readonly number[])[], at: readonly number[]): boolean {
  const room = [...sizes];
  for (const t of at) if (t >= 0) room[t] -= 1;
  if (room.some((x) => x < 0)) return false;
  const free = at.flatMap((t, p) => (t < 0 ? [p] : []));
  const fill = (i: number): boolean => {
    if (i === free.length) return room.every((x) => x === 0);
    for (const t of accept[free[i]]) {
      if (room[t] === 0) continue;
      room[t] -= 1;
      const done = fill(i + 1);
      room[t] += 1;
      if (done) return true;
    }
    return false;
  };
  return fill(0);
}

/** The relaxed players, walking the protection line with the brute-force search. */
function bruteRelaxed(c: Case): number[] {
  const k = c.sizes.length;
  const kept = new Set<number>();
  const relaxed: number[] = [];
  for (const p of c.protect) {
    const accept = c.players.map((q, i) => (i === p || kept.has(i) ? acceptOf(q, k) : range(k)));
    if (seatingExists(c.sizes, accept, c.players.map(() => -1))) kept.add(p);
    else relaxed.push(p);
  }
  return relaxed;
}

/** ENGINE.md section 6, step 2, items 1 to 4, written plainly, with every guard answer from the brute-force search. */
function bruteSeat(c: Case): SeatRun {
  const { players, sizes, protect } = c;
  const n = players.length;
  const k = sizes.length;
  const relaxed = bruteRelaxed(c);
  const accept = players.map((p, i) => (relaxed.includes(i) ? range(k) : acceptOf(p, k)));
  const at = players.map(() => -1);
  const placements = players.map((): Placement => ({ table: -1, how: 'leftover', pass: 0, swapped: false, misses: [] }));
  const open = (t: number): number => sizes[t] - at.filter((x) => x === t).length;
  const allowed = (p: number, t: number): boolean => open(t) > 0 && seatingExists(sizes, accept, at.map((x, q) => (q === p ? t : x)));
  const sit = (p: number, t: number, how: Placement['how'], pass: number): void => {
    at[p] = t;
    Object.assign(placements[p], { table: t, how, pass });
  };
  for (const p of protect) if (players[p].lock >= 0 && allowed(p, players[p].lock)) sit(p, players[p].lock, 'lock', 0);
  // Only locked players sit so far: a table with no open seat now is one its locked players fill.
  const filledByLocks = range(k).map((t) => sizes[t] > 0 && open(t) === 0);
  const order = passOrder(players);
  const highest = Math.max(0, ...players.flatMap((p) => p.ranks));
  for (let rank = 1; rank <= highest; rank += 1) {
    const want = players.map((p, i) => (at[i] >= 0 || !p.ranks.includes(rank) ? -1 : p.ranking[p.ranks.indexOf(rank)]));
    const claimants = range(k).map((t) => want.filter((x) => x === t).length);
    const openAtStart = range(k).map(open);
    const seatedNow: number[][] = range(k).map((): number[] => []);
    for (const p of order) {
      const t = want[p];
      if (t < 0) continue;
      if (allowed(p, t)) {
        sit(p, t, 'pass', rank);
        seatedNow[t].push(p);
        continue;
      }
      const full = open(t) === 0;
      const ahead = seatedNow[t].filter((q) => players[q].priority > players[p].priority).length;
      let lostTo: SeatMiss['lostTo'] = null;
      if (full) lostTo = filledByLocks[t] ? 'locks' : openAtStart[t] === 0 ? 'earlier-pass' : ahead >= openAtStart[t] ? 'priority' : 'draw';
      placements[p].misses.push(miss(t, rank, full ? 'full' : 'held', claimants[t], openAtStart[t], lostTo));
    }
  }
  for (const p of order) {
    if (at[p] >= 0) continue;
    const choices = accept[p].filter((t) => open(t) > 0).sort((x, y) => open(y) - open(x) || x - y);
    const t = choices.find((x) => allowed(p, x));
    if (t !== undefined) sit(p, t, 'leftover', 0);
  }
  const score = (p: number, t: number): number => {
    const q = players[p];
    if (q.avoid.includes(t)) return 1000;
    return q.ranking.includes(t) ? q.ranks[q.ranking.indexOf(t)] : 100;
  };
  let swaps = 0;
  while (swaps < n * n + 1) {
    let pair: [number, number] | null = null;
    for (let i = 0; i < n && pair === null; i += 1) {
      for (let j = i + 1; j < n && pair === null; j += 1) {
        const a = order[i];
        const b = order[j];
        const ta = placements[a].table;
        const tb = placements[b].table;
        if (players[a].lock < 0 && players[b].lock < 0 && ta !== tb && score(a, tb) < score(a, ta) && score(b, ta) < score(b, tb)) pair = [a, b];
      }
    }
    if (pair === null) break;
    const [a, b] = pair;
    [placements[a].table, placements[b].table] = [placements[b].table, placements[a].table];
    placements[a].swapped = true;
    placements[b].swapped = true;
    swaps += 1;
  }
  return { placements, relaxed, swaps };
}

/** A random order of 0 to count - 1. */
function shuffled(rnd: SeededRandom, count: number): number[] {
  const out = range(count);
  for (let i = count - 1; i > 0; i -= 1) {
    const j = rnd.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * A random night shaped like stage.ts's input: k tables adding up to n seats; ballots over k plus up
 * to 3 Cubes, so some ranked Cubes sit out and ranks have gaps; 0 to 2 marks on Cubes the player did
 * not rank, or all but one for about 1 in 5; priority for about 1 in 5; a few locks that fit their
 * tables. noise: the chance that a player ranks two tables at one rank, which stage.ts never sends,
 * so that the swap step gets work; a noisy night offers only the Cubes that run.
 */
function randomCase(rnd: SeededRandom, seed: number, n: number, k: number, sizes: number[], noise = 0): Case {
  const offer = noise > 0 ? k : k + rnd.int(0, 3);
  const locked = sizes.map(() => 0);
  const players = range(n).map((i): SeatPlayer => {
    const id = `p${String(i + 1).padStart(3, '0')}`;
    const cubes = shuffled(rnd, offer);
    const ranked = cubes.slice(0, rnd.int(0, offer));
    const rest = cubes.slice(ranked.length);
    let marks = rest.slice(0, rnd.next() < 0.2 ? rest.length - 1 : rnd.int(0, Math.min(2, rest.length)));
    if (marks.length === offer) marks = [];
    const ranking: number[] = [];
    const ranks: number[] = [];
    ranked.forEach((cube, r) => {
      if (cube >= k) return;
      ranking.push(cube);
      ranks.push(r + 1);
    });
    if (ranks.length > 1 && rnd.next() < noise) ranks[1] = ranks[0];
    let lock = -1;
    const t = rnd.int(0, k - 1);
    if (rnd.next() < 0.08 && locked[t] < sizes[t]) {
      lock = t;
      locked[t] += 1;
    }
    return { id, ranking, ranks, avoid: marks.filter((cube) => cube < k), priority: rnd.next() < 0.2 ? rnd.int(1, 3) : 0, draw: drawNumber(seed, 'draw', id), lock };
  });
  return { players, sizes, protect: protectionLine(players) };
}

/** n seats over k tables, each at least 1, at random. */
function randomSizes(rnd: SeededRandom, n: number, k: number): number[] {
  const sizes = range(k).map(() => 1);
  for (let i = k; i < n; i += 1) sizes[rnd.int(0, k - 1)] += 1;
  return sizes;
}

test('the guard against brute force: on 500 seeded small nights every decision matches, and nobody is stranded', (t) => {
  let held = 0;
  let locks = 0;
  let relaxed = 0;
  let swaps = 0;
  // Seeds 1 to 300 are shaped like stage.ts's input; 301 to 500 are noisy nights of three tables.
  for (let seed = 1; seed <= 500; seed += 1) {
    const rnd = seeded(seed);
    const noisy = seed > 300;
    const k = noisy ? 3 : rnd.int(1, 3);
    const n = rnd.int(Math.max(2, k), 8);
    const c = randomCase(rnd, seed, n, k, randomSizes(rnd, n, k), noisy ? 0.8 : 0);
    const r = run(c);
    assert.deepEqual(r, bruteSeat(c), `seed ${seed}`);
    // Nobody is stranded: stage.ts's unseated list (players at table -1) stays empty, and every table is full.
    assert.ok(r.placements.every((p) => p.table >= 0), `seed ${seed}: unseated`);
    const counts = range(k).map((table) => r.placements.filter((p) => p.table === table).length);
    assert.deepEqual(counts, c.sizes, `seed ${seed}: sizes`);
    held += r.placements.reduce((sum, p) => sum + p.misses.filter((m) => m.why === 'held').length, 0);
    locks += r.placements.reduce((sum, p) => sum + p.misses.filter((m) => m.lostTo === 'locks').length, 0);
    relaxed += r.relaxed.length;
    swaps += r.swaps;
  }
  t.diagnostic(`held misses ${held}, misses lost to locks ${locks}, relaxed players ${relaxed}, swaps ${swaps}`);
  assert.ok(held > 0 && locks > 0 && relaxed > 0 && swaps > 0, 'the small nights reach held seats, tables the locks fill, relaxed players and swaps');
});

// ---------- larger nights against Hall's theorem ----------

/**
 * The relaxed players by Hall's theorem, with no search at all: a set of players can all sit at
 * tables they accept exactly when no set of tables S has more of them who accept only tables in S
 * than S has seats. Walk the line and keep each player while the kept ones still pass.
 */
function hallRelaxed(c: Case): number[] {
  const k = c.sizes.length;
  const sets = 1 << k;
  const room = range(sets).map((set) => c.sizes.reduce((sum, size, t) => (set & (1 << t) ? sum + size : sum), 0));
  const inside = range(sets).map(() => 0);
  const relaxed: number[] = [];
  for (const p of c.protect) {
    const mask = acceptOf(c.players[p], k).reduce((m, t) => m | (1 << t), 0);
    const holders = range(sets).filter((set) => (set & mask) === mask);
    if (holders.every((set) => inside[set] < room[set])) for (const set of holders) inside[set] += 1;
    else relaxed.push(p);
  }
  return relaxed;
}

/** Even sizes, then a few seats moved, each table keeping at least 1. */
function evenSizes(rnd: SeededRandom, n: number, k: number): number[] {
  const sizes = range(k).map((t) => Math.floor(n / k) + (t < n % k ? 1 : 0));
  for (let i = 0; i < 3; i += 1) {
    const from = rnd.int(0, k - 1);
    if (sizes[from] > 1) {
      sizes[from] -= 1;
      sizes[rnd.int(0, k - 1)] += 1;
    }
  }
  return sizes;
}

test('larger nights: the relaxed players are the ones Hall picks, everyone sits, and every placement keeps the rules', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const rnd = seeded(10_000 + seed);
    const k = rnd.int(2, 12);
    const n = rnd.int(Math.max(12, k * 2), 120);
    const c = randomCase(rnd, seed, n, k, evenSizes(rnd, n, k));
    const r = run(c);
    const why = `seed ${seed}`;
    assert.deepEqual(r.relaxed, hallRelaxed(c), `${why}: relaxed`);
    assert.ok(r.placements.every((p) => p.table >= 0), `${why}: unseated`);
    assert.deepEqual(
      range(k).map((table) => r.placements.filter((p) => p.table === table).length),
      c.sizes,
      `${why}: sizes`,
    );
    const relaxed = new Set(r.relaxed);
    // Tables whose locked players hold every seat (every locked player sits at their lock, checked below).
    const filledByLocks = range(k).map((t) => c.players.filter((p) => p.lock === t).length === c.sizes[t]);
    c.players.forEach((p, i) => {
      const at = r.placements[i];
      const who = `${why}: ${p.id}`;
      if (p.lock >= 0) {
        assert.deepEqual([at.table, at.how, at.swapped], [p.lock, 'lock', false], who);
        return;
      }
      // A relaxed player always ends on a Cube they avoid; everyone else never does.
      assert.equal(p.avoid.includes(at.table), relaxed.has(i), `${who}: avoided`);
      // One miss per claim: every ranked table above the seat, in rank order.
      const claimed = at.how === 'pass' ? p.ranks.filter((rank) => rank < at.pass) : p.ranks;
      assert.deepEqual(
        at.misses.map((m) => [m.table, m.rank]),
        claimed.map((rank) => [p.ranking[p.ranks.indexOf(rank)], rank]),
        `${who}: misses`,
      );
      if (at.how === 'pass') assert.equal(at.table, p.ranking[p.ranks.indexOf(at.pass)], `${who}: pass table`);
      for (const m of at.misses) {
        assert.ok(m.claimants >= 1 && m.open >= 0, `${who}: counts`);
        assert.equal(m.lostTo === null, m.why === 'held', `${who}: lostTo`);
        assert.equal(m.lostTo === 'earlier-pass' || m.lostTo === 'locks', m.why === 'full' && m.open === 0, `${who}: earlier pass or locks`);
        assert.equal(m.lostTo === 'locks', filledByLocks[m.table], `${who}: locks`);
      }
    });
    // On input shaped like stage.ts's, the guard already leaves no pair who would both gain: one of
    // them would have missed a claim on the other's table, or been relaxed, while the swapped seating
    // shows the guard had to allow it.
    assert.equal(r.swaps, 0, `${why}: swaps`);
  }
});

test('swaps stop when no pair would both gain, well inside n * n + 1', () => {
  let swaps = 0;
  for (let seed = 1; seed <= 200; seed += 1) {
    const rnd = seeded(20_000 + seed);
    const k = rnd.int(2, 6);
    const n = rnd.int(k + 1, 30);
    const c = randomCase(rnd, seed, n, k, randomSizes(rnd, n, k), 0.8);
    const r = run(c);
    // Each swap lowers both players' scores, so nobody returns to a table and each player moves at most
    // k - 1 times: at most n * (k - 1) / 2 swaps. The n * n + 1 stop is only a safety net.
    assert.ok(r.swaps <= (n * (k - 1)) / 2, `seed ${seed}: bound`);
    swaps += r.swaps;
    const score = (p: number, t: number): number => {
      const q = c.players[p];
      if (q.avoid.includes(t)) return 1000;
      return q.ranking.includes(t) ? q.ranks[q.ranking.indexOf(t)] : 100;
    };
    for (let a = 0; a < n; a += 1) {
      for (let b = a + 1; b < n; b += 1) {
        const ta = r.placements[a].table;
        const tb = r.placements[b].table;
        if (c.players[a].lock >= 0 || c.players[b].lock >= 0 || ta === tb) continue;
        assert.ok(!(score(a, tb) < score(a, ta) && score(b, ta) < score(b, tb)), `seed ${seed}: ${c.players[a].id} and ${c.players[b].id} would both gain`);
      }
    }
  }
  assert.ok(swaps > 0, 'some nights swap');
});

// ---------- inputs ----------

test('input order: shuffling the players only reorders the placements', () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    const rnd = seeded(30_000 + seed);
    const k = rnd.int(1, 5);
    const n = rnd.int(Math.max(2, k), 30);
    const c = randomCase(rnd, seed, n, k, randomSizes(rnd, n, k));
    const moved = shuffled(rnd, n);
    const players = moved.map((i) => c.players[i]);
    const protect = c.protect.map((i) => moved.indexOf(i));
    const a = run(c);
    const b = seatPlayers(players, c.sizes, protect);
    assert.deepEqual(
      moved.map((i) => a.placements[i]),
      b.placements,
      `seed ${seed}: placements`,
    );
    assert.deepEqual(
      a.relaxed.map((i) => c.players[i].id),
      b.relaxed.map((i) => players[i].id),
      `seed ${seed}: relaxed`,
    );
  }
});

test('seatPlayers never changes its input', () => {
  const freeze = <T>(value: T): T => {
    if (value && typeof value === 'object') {
      for (const inner of Object.values(value)) freeze(inner);
      Object.freeze(value);
    }
    return value;
  };
  for (let seed = 1; seed <= 50; seed += 1) {
    const rnd = seeded(40_000 + seed);
    const k = rnd.int(1, 4);
    const n = rnd.int(Math.max(2, k), 20);
    const c = randomCase(rnd, seed, n, k, randomSizes(rnd, n, k), seed % 2 === 0 ? 0.8 : 0);
    const before = JSON.stringify(c);
    const expected = run(c);
    assert.deepEqual(seatPlayers(freeze(c.players), freeze(c.sizes), freeze(c.protect)), expected, `seed ${seed}`);
    assert.equal(JSON.stringify(c), before, `seed ${seed}`);
  }
});

test('a table both ranked and avoided counts only as avoided, as an avoid mark beats a rank', () => {
  // stage.ts cleans such a ballot first. Here a would ask for table 0 ahead of b if the rank counted.
  const c = handNight([1, 1], [player('a', [0], [1], 1, { avoid: [0] }), player('b', [0], [1], 2)]);
  const r = run(c);
  assert.deepEqual(placementOf(c, r, 'a'), { table: 1, how: 'leftover', pass: 0, swapped: false, misses: [] });
  assert.deepEqual(placementOf(c, r, 'b'), { table: 0, how: 'pass', pass: 1, swapped: false, misses: [] });
});

test('input stage.ts never sends: no throw, one placement per player, and no table past its size', () => {
  const p = (id: string, more: Partial<SeatPlayer> = {}): SeatPlayer => player(id, [], [], 1, more);
  const cases: [string, Case][] = [
    ['protect repeats, skips and overshoots', { players: [p('a'), p('b'), p('c')], sizes: [2, 1], protect: [1, 1, 7, -1, 0.5] }],
    ['tables out of range', { players: [p('a', { ranking: [5, -1, 0], ranks: [1, 2, 3], avoid: [9], lock: 4 }), p('b', { lock: 1.5 })], sizes: [1, 1], protect: [0, 1] }],
    ['ranks that are not whole numbers from 1', { players: [p('a', { ranking: [0, 1], ranks: [0, Number.NaN] }), p('b', { ranking: [1], ranks: [2.5] })], sizes: [1, 1], protect: [0, 1] }],
    ['a table both ranked and avoided', { players: [p('a', { ranking: [0], ranks: [1], avoid: [0] }), p('b', { ranking: [0], ranks: [1] })], sizes: [1, 1], protect: [1, 0] }],
    ['priority and draw that are not numbers', { players: [p('a', { priority: Number.NaN, draw: Infinity, ranking: [0], ranks: [1] }), p('b', { ranking: [0], ranks: [1] })], sizes: [1, 1], protect: [0, 1] }],
    ['more players than seats', { players: [p('a'), p('b'), p('c')], sizes: [1, 1], protect: [0, 1, 2] }],
    ['sizes that are not whole numbers', { players: [p('a'), p('b')], sizes: [Number.NaN, -2, 1.5, 2], protect: [0, 1] }],
    ['a lock table too small for its locks', { players: [p('a', { lock: 0 }), p('b', { lock: 0 }), p('c')], sizes: [1, 2], protect: [0, 1, 2] }],
    ['locked players behind others in line', { players: [p('a', { avoid: [1] }), p('b', { lock: 0 }), p('c')], sizes: [1, 2], protect: [0, 2, 1] }],
    ['no tables', { players: [p('a'), p('b')], sizes: [], protect: [0, 1] }],
    ['no players', { players: [], sizes: [2], protect: [] }],
  ];
  for (const [label, c] of cases) {
    const r = run(c);
    assert.equal(r.placements.length, c.players.length, label);
    for (const at of r.placements) assert.ok(at.table === -1 || (Number.isInteger(at.table) && at.table >= 0 && at.table < c.sizes.length), label);
    c.sizes.forEach((size, t) => {
      const room = Number.isInteger(size) && size > 0 ? size : 0;
      assert.ok(r.placements.filter((at) => at.table === t).length <= room, `${label}: table ${t}`);
    });
    // Every player gets a seat whenever the whole-number sizes hold them all.
    const seats = c.sizes.reduce((sum, size) => sum + (Number.isInteger(size) && size > 0 ? size : 0), 0);
    if (seats >= c.players.length) assert.ok(r.placements.every((at) => at.table >= 0), `${label}: seated`);
  }
});

// ---------- one night staged whole ----------

test('staging: when the host locks players who fill a Cube, its claimants lose it to the locks (stress-seating SS-3)', () => {
  // g1 to g8 rank Cinder then Bramble, and the host locks them to Arcana; u1 to u8 rank Arcana then
  // Bramble. Arcana and Cinder run at 8 each. The locks fill Arcana before pass 1, so none of its
  // seats went to a player who ranked it higher.
  const g = range(8).map((i) => `g${i + 1}`);
  const u = range(8).map((i) => `u${i + 1}`);
  const r = stageFlight({
    seed: 11,
    cubes: [
      { id: 'A', name: 'Arcana' },
      { id: 'B', name: 'Bramble' },
      { id: 'C', name: 'Cinder' },
    ],
    players: [
      ...g.map((id) => ({ id, name: id, ballot: { ranking: ['C', 'B'], avoid: [] }, priority: 0 })),
      ...u.map((id) => ({ id, name: id, ballot: { ranking: ['A', 'B'], avoid: [] }, priority: 0 })),
    ],
    locks: g.map((playerId) => ({ playerId, cubeId: 'A' })),
  });
  if ('error' in r) assert.fail(`refused with ${r.error}`);
  assert.deepEqual(
    r.seating.tables.map((t) => [t.cubeId, [...t.seats].sort(byId)]),
    [
      ['A', g],
      ['C', u],
    ],
  );
  // Each of u1 to u8 sits at Cinder, and their first miss is Arcana at rank 1, lost to the locks.
  const lostToLocks: Miss = { cubeId: 'A', rank: 1, why: 'full', by: null, lostTo: 'locks', wanted: 8, open: 0 };
  const rows = r.rows.filter((x) => u.includes(x.playerId)).sort((x, y) => byId(x.playerId, y.playerId));
  assert.deepEqual(
    rows.map((x) => [x.playerId, x.cubeId, x.reason.misses[0]]),
    u.map((id) => [id, 'C', lostToLocks]),
  );
});
