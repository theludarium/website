// Tests for src/lib/drafts/pairing.ts: round 1 across the table by seat; the five Swiss rules of
// ENGINE.md section 14 checked against every pairing of pools up to 10; the exact solver up to 20
// seats against an exact count of its own; the large-pod search above that (the limit between them,
// rules kept, its work bound, exact, a complete pairing within that bound even when every pairing costs
// Infinity, and its bound as the sum over the open seats, never NaN, so a search that has nothing left
// to beat finishes); hand-made extreme values no pod builds (a value below 0 or not finite reads as 0, so
// no total is NaN, everyone is paired, nothing throws, and the same input gives the same answer); tie
// order, output order, the facts the round notes read, the weights, and the pairings of the section
// 22.5 and 22.6 pods with inputs built by hand from their round lists.
// Seeded with seeded(); nothing here reads the clock.
// Spec: docs/drafts/ENGINE.md sections 13, 14, 21, 22.5 and 22.6.
// Run: node --test tests/drafts/pairing.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXACT_LIMIT, PAIRING_WEIGHTS, SEARCH_WORK, pairAcross, pairBySearch, pairSwiss, pairingCost } from '../../src/lib/drafts/pairing.ts';
import { seeded, seededOrder } from '../../src/lib/drafts/random.ts';
import type {
  PairAcrossFn,
  PairBySearchFn,
  PairSwissFn,
  Pairing,
  PairingCostFn,
  PairingInput,
  PairingNote,
  SeededRandom,
} from '../../src/lib/drafts/types.ts';

// ---------- helpers ----------

/** A pairing as plain data: pairs by index and the bye. */
type Shape = { pairs: [number, number][]; bye: number | null };
/** The rules of ENGINE.md section 14 as numbers, compared left to right, smaller is better. */
type Rules = [lateBye: number, secondBye: number, meetings: number, byeRank: number, gaps: number];

const RULE_NAMES = ['rule 1, a late player on a new bye', 'rule 2, a second bye', 'rule 3, earlier meetings', 'rule 4, bye placement', 'rule 5, point gaps'];

/** A pool by name. Meetings are [a, b, times]; byes and late flags default to none. */
function poolOf(ids: string[], points: number[], met: [string, string, number][] = [], byes?: number[], noBye?: boolean[]): PairingInput {
  const n = ids.length;
  const grid = new Array<number>(n * n).fill(0);
  for (const [a, b, times] of met) {
    const i = ids.indexOf(a);
    const j = ids.indexOf(b);
    grid[i * n + j] = times;
    grid[j * n + i] = times;
  }
  return { ids, points, byes: byes ?? new Array<number>(n).fill(0), noBye: noBye ?? new Array<boolean>(n).fill(false), met: grid };
}

/** Freezes every array of an input, so any change to it throws. */
function frozen(input: PairingInput): PairingInput {
  Object.freeze(input.ids);
  Object.freeze(input.points);
  Object.freeze(input.byes);
  Object.freeze(input.noBye);
  Object.freeze(input.met);
  return Object.freeze(input);
}

function rulesOf(input: PairingInput, shape: Shape): Rules {
  const n = input.ids.length;
  let meetings = 0;
  let gaps = 0;
  for (const [i, j] of shape.pairs) {
    meetings += input.met[i * n + j];
    gaps += (input.points[i] - input.points[j]) ** 2;
  }
  if (shape.bye === null) return [0, 0, meetings, 0, gaps];
  return [input.noBye[shape.bye] ? 1 : 0, input.byes[shape.bye], meetings, n - 1 - shape.bye, gaps];
}

/** The index of the first rule where x and y differ, or -1 when they agree on all five. */
function firstDifference(x: Rules, y: Rules): number {
  for (let k = 0; k < 5; k += 1) if (x[k] !== y[k]) return k;
  return -1;
}

const compareRules = (x: Rules, y: Rules): number => {
  const k = firstDifference(x, y);
  return k === -1 ? 0 : x[k] < y[k] ? -1 : 1;
};

/** Every pairing of n players, with one bye when n is odd. */
function everyPairing(n: number): Shape[] {
  const out: Shape[] = [];
  const pairs: [number, number][] = [];
  const walk = (open: number[], bye: number | null): void => {
    if (open.length === 0) {
      out.push({ pairs: pairs.map(([i, j]): [number, number] => [i, j]), bye });
      return;
    }
    const [i, ...rest] = open;
    for (let k = 0; k < rest.length; k += 1) {
      pairs.push([i, rest[k]]);
      walk(rest.filter((_, x) => x !== k), bye);
      pairs.pop();
    }
  };
  const all = Array.from({ length: n }, (_, i) => i);
  if (n % 2 === 0) walk(all, null);
  else for (const b of all) walk(all.filter((i) => i !== b), b);
  return out;
}

/** Each seat's partner; seat n is the bye seat when the count is odd. */
function partnersOf(n: number, shape: Shape): number[] {
  const partner = new Array<number>(n + (n % 2)).fill(-1);
  for (const [i, j] of shape.pairs) {
    partner[i] = j;
    partner[j] = i;
  }
  if (shape.bye !== null) {
    partner[shape.bye] = n;
    partner[n] = shape.bye;
  }
  return partner;
}

/** Seats in the tie order of ENGINE.md section 14: seededOrder of the ids, then the bye seat. */
function tieSeats(input: PairingInput, seed: number, label: string): number[] {
  const n = input.ids.length;
  const order = seededOrder(seed, label, input.ids).map((id) => input.ids.indexOf(id));
  if (n % 2 === 1) order.push(n);
  return order;
}

/** The walk back: each open seat, best-ranked first, takes the first partner in the tie order that a best pairing allows. */
function walkBack(best: number[][], order: readonly number[]): number[] {
  const seats = best[0].length;
  let left = best;
  const partner = new Array<number>(seats).fill(-1);
  for (let step = 0; step < seats; step += 1) {
    const i = partner.indexOf(-1);
    const j = order.find((s) => s !== i && partner[s] === -1 && left.some((p) => p[i] === s)) ?? -1;
    if (i === -1 || j === -1) break;
    partner[i] = j;
    partner[j] = i;
    left = left.filter((p) => p[i] === j);
  }
  return partner;
}

/** Pairs list the better-ranked player first and sort by that player; every player appears once; a bye only for an odd count. */
function assertShape(input: PairingInput, got: Pairing, message: string): void {
  const n = input.ids.length;
  const seen = new Array<number>(n).fill(0);
  let last = -1;
  for (const [a, b] of got.pairs) {
    assert.ok(a < b, `${message}: better-ranked player first`);
    assert.ok(a > last, `${message}: pairs sorted by their first player`);
    last = a;
    seen[a] += 1;
    seen[b] += 1;
  }
  if (got.bye !== null) seen[got.bye] += 1;
  assert.deepEqual(seen, new Array<number>(n).fill(1), `${message}: every player exactly once`);
  assert.equal(got.bye === null, n % 2 === 0, `${message}: a bye exactly when the count is odd`);
}

/** The notes pod.ts builds from a pairing (ENGINE.md section 14, Output): rematches, the bye, search-cut. */
function notesFor(input: PairingInput, got: Pairing): PairingNote[] {
  const n = input.ids.length;
  const notes: PairingNote[] = [];
  for (const [i, j] of got.pairs) {
    const times = input.met[i * n + j];
    if (times > 0) notes.push({ kind: 'rematch', a: input.ids[i], b: input.ids[j], times });
  }
  if (got.bye !== null) {
    let lowest = -1;
    for (let i = 0; i < n; i += 1) if (input.byes[i] === 0 && !input.noBye[i]) lowest = i;
    const why = input.byes[got.bye] > 0 ? 'second-bye' : got.bye === lowest ? 'lowest' : 'moved-up';
    notes.push({ kind: 'bye', player: input.ids[got.bye], why });
  }
  if (!got.exact) notes.push({ kind: 'search-cut' });
  return notes;
}

/** A pool after some rounds, ranked by points (ties by player number). Swiss rounds pair players level on points. */
function historyInput(rng: SeededRandom, n: number, rounds: number, swiss: boolean, noByeRate: number): PairingInput {
  const met = new Array<number>(n * n).fill(0);
  const points = new Array<number>(n).fill(0);
  const byes = new Array<number>(n).fill(0);
  for (let r = 0; r < rounds; r += 1) {
    const order = Array.from({ length: n }, (_, i) => i);
    for (let k = n - 1; k > 0; k -= 1) {
      const j = rng.int(0, k);
      [order[k], order[j]] = [order[j], order[k]];
    }
    if (swiss) order.sort((x, y) => points[y] - points[x]);
    if (n % 2 === 1) {
      const b = order.pop() ?? 0;
      byes[b] += 1;
      points[b] += 3;
    }
    for (let k = 0; k + 1 < order.length; k += 2) {
      const [i, j] = [order[k], order[k + 1]];
      met[i * n + j] += 1;
      met[j * n + i] += 1;
      const roll = rng.next();
      if (roll < 0.45) points[i] += 3;
      else if (roll < 0.9) points[j] += 3;
      else {
        points[i] += 1;
        points[j] += 1;
      }
    }
  }
  const rank = Array.from({ length: n }, (_, i) => i).sort((x, y) => points[y] - points[x] || x - y);
  const grid = new Array<number>(n * n).fill(0);
  for (let a = 0; a < n; a += 1) for (let b = 0; b < n; b += 1) grid[a * n + b] = met[rank[a] * n + rank[b]];
  return {
    ids: rank.map((i) => `p${i}`),
    points: rank.map((i) => points[i]),
    byes: rank.map((i) => byes[i]),
    noBye: rank.map(() => rng.next() < noByeRate),
    met: grid,
  };
}

/** A pool with no history behind it: any points, byes, late flags and meetings, so every rule gets pushed. */
function wildInput(rng: SeededRandom, n: number): PairingInput {
  const points = Array.from({ length: n }, () => rng.int(0, 9)).sort((x, y) => y - x);
  const byes = Array.from({ length: n }, () => (rng.next() < 0.4 ? rng.int(1, 2) : 0));
  const noBye = Array.from({ length: n }, () => rng.next() < 0.3);
  const met = new Array<number>(n * n).fill(0);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const times = rng.next() < 0.4 ? rng.int(1, 2) : 0;
      met[i * n + j] = times;
      met[j * n + i] = times;
    }
  }
  return { ids: Array.from({ length: n }, (_, i) => `w${i}`), points, byes, noBye, met };
}

/** The cheapest pairing by pairingCost over sets of open seats, then the walk back by tie order. */
function cheapestPairing(input: PairingInput, order: readonly number[]): { cost: number; partner: number[] } {
  const n = input.ids.length;
  const seats = n + (n % 2);
  const edge = new Array<number>(seats * seats).fill(0);
  for (let i = 0; i < seats; i += 1) {
    for (let j = i + 1; j < seats; j += 1) {
      const shape: Shape = j === n ? { pairs: [], bye: i } : { pairs: [[i, j]], bye: null };
      edge[i * seats + j] = pairingCost(input, { ...shape, exact: true });
      edge[j * seats + i] = edge[i * seats + j];
    }
  }
  const memo = new Map<number, number>([[0, 0]]);
  const least = (open: number): number => {
    const known = memo.get(open);
    if (known !== undefined) return known;
    let i = 0;
    while ((open & (1 << i)) === 0 && i < seats) i += 1;
    let value = Infinity;
    for (let j = i + 1; j < seats; j += 1) {
      if ((open & (1 << j)) !== 0) value = Math.min(value, edge[i * seats + j] + least(open & ~(1 << i) & ~(1 << j)));
    }
    memo.set(open, value);
    return value;
  };
  const partner = new Array<number>(seats).fill(-1);
  let open = (1 << seats) - 1;
  const cost = least(open);
  for (let step = 0; step < seats && open !== 0; step += 1) {
    const i = partner.indexOf(-1);
    const rest = open & ~(1 << i);
    const j = order.find((s) => (rest & (1 << s)) !== 0 && edge[i * seats + s] + least(rest & ~(1 << s)) === least(open)) ?? -1;
    if (j === -1) break;
    partner[i] = j;
    partner[j] = i;
    open = rest & ~(1 << j);
  }
  return { cost, partner };
}

/**
 * The search of ENGINE.md section 14 written out with its branch budget as a parameter: with an odd count
 * the bye seat goes first and takes each player in order of bye cost, then tie order; then the best-ranked
 * open seat is paired with each partner in order of cost, then tie order; each step that pairs a seat is
 * one branch, however many partners it tries, counted from the start once it passes the prune and the
 * stop. The first complete pairing is kept whatever it costs, Infinity included, and nothing is pruned or
 * cut before it. After it a branch whose cost so far plus the bound reaches the best total stops, only a
 * strictly cheaper pairing replaces the best, and the search is cut when the budget is spent. The bound
 * is section 14's sum, over the open seats, of half of each one's cheapest cost (its cost with its first
 * partner out of every other seat, fixed before the search), added up afresh at each step that needs it,
 * so it is Infinity while a seat whose cheapest cost is Infinity is open and is never NaN. (A bound carried
 * down by taking each pair's halves off the first sum, as both this model and pairing.ts did until
 * 2026-12-10, takes Infinity off Infinity once such a seat is paired: NaN, which never prunes.) A count
 * of every partner tried, or a cheapest cost over open seats only, fails the budget test below (section
 * 14 defines both). byeFirst false gives the order the spec had before the 2026-12-09 build fix, with the
 * bye seat paired last.
 */
function searchModel(input: PairingInput, seed: number, label: string, budget: number, byeFirst = true): { partner: number[]; cut: boolean; branches: number } {
  const n = input.ids.length;
  const seats = n + (n % 2);
  const cost = new Array<number>(seats * seats).fill(0);
  for (let i = 0; i < seats; i += 1) {
    for (let j = 0; j < seats; j += 1) {
      if (i === j) continue;
      const shape: Shape = j === n ? { pairs: [], bye: i } : i === n ? { pairs: [], bye: j } : { pairs: [[i, j]], bye: null };
      cost[i * seats + j] = pairingCost(input, { ...shape, exact: true });
    }
  }
  const place = new Array<number>(seats).fill(0);
  tieSeats(input, seed, label).forEach((s, k) => {
    place[s] = k;
  });
  const lists = Array.from({ length: seats }, (_, i) =>
    Array.from({ length: seats }, (_, j) => j)
      .filter((j) => j !== i)
      .sort((x, y) => cost[i * seats + x] - cost[i * seats + y] || place[x] - place[y]),
  );
  const cheapest = lists.map((list, i) => cost[i * seats + list[0]]);
  const used = new Array<boolean>(seats).fill(false);
  const partner = new Array<number>(seats).fill(-1);
  let kept = partner.slice();
  let found = false;
  let best = Infinity;
  let branches = 0;
  let cut = false;
  const bound = (): number => {
    let sum = 0;
    for (let s = 0; s < seats; s += 1) if (!used[s]) sum += cheapest[s] / 2;
    return sum;
  };
  const go = (spent: number, left: number): void => {
    if (left === 0) {
      if (!found || spent < best) {
        found = true;
        best = spent;
        kept = partner.slice();
      }
      return;
    }
    // The bound is 0 or more, so a cost so far at the best total or above stops without adding it up.
    if (found && (spent >= best || spent + bound() >= best)) return;
    if (found && branches >= budget) {
      cut = true;
      return;
    }
    branches += 1;
    const i = byeFirst && seats > n && !used[n] ? n : used.indexOf(false);
    used[i] = true;
    for (const j of lists[i]) {
      if (used[j]) continue;
      used[j] = true;
      partner[i] = j;
      partner[j] = i;
      go(spent + cost[i * seats + j], left - 2);
      used[j] = false;
      partner[i] = -1;
      partner[j] = -1;
      if (cut) break;
    }
    used[i] = false;
  };
  go(0, seats);
  return { partner: kept, cut, branches };
}

/** A pairing of these players with no earlier meeting, found by a short depth-first search, or false. */
function hasFreshPairing(input: PairingInput, players: number[]): boolean {
  const n = input.ids.length;
  const open = new Set(players);
  let work = 0;
  const go = (): boolean => {
    if (open.size === 0) return true;
    work += 1;
    if (work > 50_000) return false;
    const i = Math.min(...open);
    open.delete(i);
    for (const j of [...open]) {
      if (input.met[i * n + j] > 0) continue;
      open.delete(j);
      if (go()) return true;
      open.add(j);
    }
    open.add(i);
    return false;
  };
  return go();
}

// ---------- exports ----------

test('exports: the signatures of types.ts and the constants of ENGINE.md section 3', () => {
  const across: PairAcrossFn = pairAcross;
  const swiss: PairSwissFn = pairSwiss;
  const cost: PairingCostFn = pairingCost;
  const search: PairBySearchFn = pairBySearch;
  for (const fn of [across, swiss, cost, search]) assert.equal(typeof fn, 'function');
  assert.deepEqual({ ...PAIRING_WEIGHTS }, { noBye: 1e15, secondBye: 1e12, rematch: 1e9, byeRank: 1e5, gap: 1 });
  assert.equal(EXACT_LIMIT, 20);
  assert.equal(SEARCH_WORK, 400_000);
});

// ---------- round 1 ----------

test('round 1: across the table by seat, the bye sitting out', () => {
  const seats = (count: number): string[] => Array.from({ length: count }, (_, i) => `s${i + 1}`);
  assert.deepEqual(pairAcross(seats(8), null), [['s1', 's5'], ['s2', 's6'], ['s3', 's7'], ['s4', 's8']]);
  assert.deepEqual(pairAcross(seats(6), null), [['s1', 's4'], ['s2', 's5'], ['s3', 's6']]);
  assert.deepEqual(pairAcross(seats(2), null), [['s1', 's2']]);
  assert.deepEqual(pairAcross(seats(7), 's4'), [['s1', 's5'], ['s2', 's6'], ['s3', 's7']]);
  assert.deepEqual(pairAcross(['s1'], 's1'), []);
  assert.deepEqual(pairAcross([], null), []);
  // A seat left empty by a drop before round 1 keeps its number: 8 seats, seat 3 gone, bye at seat 6.
  assert.deepEqual(pairAcross(['s1', 's2', 's4', 's5', 's6', 's7', 's8'], 's6'), [['s1', 's5'], ['s2', 's7'], ['s4', 's8']]);
  // The caller always passes a bye for an odd count; without one the last seat is not paired.
  assert.deepEqual(pairAcross(seats(3), null), [['s1', 's2']]);
  // A bye that is not at the table changes nothing.
  assert.deepEqual(pairAcross(seats(4), 'nobody'), [['s1', 's3'], ['s2', 's4']]);
});

test('round 1: every pair sits as far apart around the table as it can, whichever seat has the bye', () => {
  for (let count = 2; count <= 12; count += 1) {
    const bySeat = Array.from({ length: count }, (_, i) => `s${i + 1}`);
    const byes = count % 2 === 0 ? [null] : bySeat;
    for (const bye of byes) {
      const before = [...bySeat];
      const pairs = pairAcross(Object.freeze(bySeat), bye);
      assert.deepEqual(bySeat, before, 'the seat list is left alone');
      assert.equal(pairs.length, Math.floor(count / 2), `${count} seats, bye ${bye}`);
      for (const [a, b] of pairs) {
        const gap = Math.abs(bySeat.indexOf(a) - bySeat.indexOf(b));
        assert.ok(bySeat.indexOf(a) < bySeat.indexOf(b), `${count} seats: lower seat first`);
        assert.equal(Math.min(gap, count - gap), Math.floor(count / 2), `${count} seats, bye ${bye}: ${a} v ${b}`);
      }
    }
  }
});

test('round 1 of the section 22.5 and 22.6 pods: the bye drawn from the pod seed, the rest across', () => {
  const pods: { name: string; seed: number; seats: string; bye: string | null; tables: string }[] = [
    { name: 'P1', seed: 2026, seats: 'Ash Bay Cove Dell Elm Fen Glen Heath', bye: null, tables: 'Ash-Elm Bay-Fen Cove-Glen Dell-Heath' },
    { name: 'P2', seed: 77, seats: 'Ash Bay Cove Dell Elm Fen Glen', bye: 'Glen', tables: 'Ash-Dell Bay-Elm Cove-Fen' },
    { name: 'P3', seed: 6, seats: 'Ash Bay Cove Dell Elm Fen', bye: null, tables: 'Ash-Dell Bay-Elm Cove-Fen' },
    { name: 'P4', seed: 909, seats: 'Ash Bay Cove Dell Elm Fen Glen Heath Ivy', bye: 'Glen', tables: 'Ash-Elm Bay-Fen Cove-Heath Dell-Ivy' },
    { name: 'P5', seed: 4, seats: 'Ash Bay Cove Dell', bye: null, tables: 'Ash-Cove Bay-Dell' },
    { name: 'P6', seed: 44, seats: 'Ash Bay Cove Dell', bye: null, tables: 'Ash-Cove Bay-Dell' },
    { name: 'P7', seed: 70, seats: 'Ash Bay Cove Dell Elm Fen Glen', bye: 'Bay', tables: 'Ash-Elm Cove-Fen Dell-Glen' },
    { name: 'P8 one', seed: 11, seats: 'Ash Bay Cove Dell', bye: null, tables: 'Ash-Cove Bay-Dell' },
    { name: 'P8 two', seed: 12, seats: 'Elm Ash Fen Bay Glen', bye: 'Fen', tables: 'Elm-Bay Ash-Glen' },
    { name: 'T1', seed: 31, seats: 'Ash Bay Cove Dell', bye: null, tables: 'Ash-Cove Bay-Dell' },
    { name: 'T3', seed: 33, seats: 'Ash Bay Cove Dell Elm', bye: 'Ash', tables: 'Bay-Dell Cove-Elm' },
    { name: 'T4', seed: 34, seats: 'Ash Bay', bye: null, tables: 'Ash-Bay' },
  ];
  for (const pod of pods) {
    const bySeat = pod.seats.split(' ');
    const draw = seededOrder(pod.seed, 'round 1 bye', bySeat);
    const bye = bySeat.length % 2 === 1 ? draw[draw.length - 1] : null;
    assert.equal(bye, pod.bye, `${pod.name}: the bye`);
    assert.deepEqual(pairAcross(bySeat, bye), pod.tables.split(' ').map((t) => t.split('-')), `${pod.name}: the tables`);
  }
});

// ---------- the Swiss rules ----------

test('swiss: the best pairing by the rule order and the tie order, against every pairing of pools up to 10', () => {
  const seen = { forcedLateBye: 0, forcedSecondBye: 0, forcedRematch: 0, movedUp: 0, lateSkipped: 0 };
  for (let seed = 1; seed <= 420; seed += 1) {
    const rng = seeded(seed);
    const n = 1 + (seed % 10);
    const input = frozen(seed % 3 === 0 ? wildInput(rng, n) : historyInput(rng, n, rng.int(0, 6), rng.next() < 0.5, 0.1));
    const label = rng.next() < 0.7 ? `round ${rng.int(2, 6)}` : `round ${rng.int(1, 6)} repair ${rng.int(1, 3)}`;
    const got = pairSwiss(input, seed, label);
    assertShape(input, got, `seed ${seed}`);
    assert.equal(got.exact, true, `seed ${seed}: exact up to ${EXACT_LIMIT} seats`);
    const all = everyPairing(n);
    const rules = all.map((shape) => rulesOf(input, shape));
    let best = rules[0];
    for (const r of rules) if (compareRules(r, best) < 0) best = r;
    const k = firstDifference(rulesOf(input, got), best);
    assert.equal(k, -1, `seed ${seed}: broke ${RULE_NAMES[k]}`);
    const optimal = all.filter((_, x) => compareRules(rules[x], best) === 0).map((shape) => partnersOf(n, shape));
    assert.deepEqual(partnersOf(n, got), walkBack(optimal, tieSeats(input, seed, label)), `seed ${seed}: ties settled by the tie order`);
    if (best[0] > 0) seen.forcedLateBye += 1;
    if (best[1] > 0) seen.forcedSecondBye += 1;
    if (best[2] > 0) seen.forcedRematch += 1;
    const bye = got.bye;
    if (bye !== null) {
      const notes = notesFor(input, got);
      if (notes.some((note) => note.kind === 'bye' && note.why === 'moved-up')) seen.movedUp += 1;
      if (input.noBye.some((late, i) => late && i > bye)) seen.lateSkipped += 1;
    }
  }
  // The sample reaches every rule: forced late byes, second byes and rematches, byes moved up, late players passed over.
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 0, `seeds 1 to 420: ${what} never came up`);
});

test('swiss: ties follow seededOrder(seed, label, ids), so a new label can change the pairing', () => {
  const pairsByTieOrder = (n: number, order: number[]): [number, number][] => {
    const open = new Set(Array.from({ length: n }, (_, i) => i));
    const pairs: [number, number][] = [];
    for (let step = 0; step * 2 < n; step += 1) {
      const i = Math.min(...open);
      open.delete(i);
      const j = order.find((s) => open.has(s)) ?? -1;
      open.delete(j);
      pairs.push([i, j]);
    }
    return pairs;
  };
  // Everyone level and nobody has met: every pairing costs 0, so the best-ranked open player meets the
  // first open player in the tie order. 24 players run the large-pod search, which settles ties the same way.
  for (const n of [8, 24]) {
    const ids = Array.from({ length: n }, (_, i) => `Guest ${i + 1}`);
    const level = frozen(poolOf(ids, new Array<number>(n).fill(0)));
    const found = new Set<string>();
    for (const label of ['round 2', 'round 3', 'round 2 repair 1', 'round 2 repair 2']) {
      const got = pairSwiss(level, 7, label);
      const order = seededOrder(7, label, ids).map((id) => ids.indexOf(id));
      assert.deepEqual(got, { pairs: pairsByTieOrder(n, order), bye: null, exact: true }, `seed 7, ${n} players, ${label}`);
      assert.deepEqual(pairSwiss(level, 7, label), got, `seed 7, ${n} players, ${label}: the same input gives the same pairing`);
      found.add(JSON.stringify(got.pairs));
    }
    assert.ok(found.size >= 2, `seed 7, ${n} players: different labels gave different pairings`);
  }
});

test('swiss: empty and tiny pools', () => {
  const empty: PairingInput = { ids: [], points: [], byes: [], noBye: [], met: [] };
  for (const pair of [pairSwiss, pairBySearch]) {
    assert.deepEqual(pair(empty, 1, 'round 2'), { pairs: [], bye: null, exact: true });
    assert.deepEqual(pair(poolOf(['Ash'], [3]), 1, 'round 2'), { pairs: [], bye: 0, exact: true });
    assert.deepEqual(pair(poolOf(['Ash', 'Bay'], [3, 0], [['Ash', 'Bay', 2]]), 1, 'round 3'), { pairs: [[0, 1]], bye: null, exact: true });
  }
});

test('swiss: inputs are never changed', () => {
  const rng = seeded(42);
  for (const n of [7, 12, 31]) {
    const input = historyInput(rng, n, 3, true, 0.1);
    const before = JSON.stringify(input);
    pairSwiss(input, 3, 'round 4');
    pairBySearch(input, 3, 'round 4');
    pairingCost(input, pairSwiss(input, 3, 'round 4'));
    assert.equal(JSON.stringify(input), before, `seed 42, ${n} players`);
  }
});

// ---------- the exact solver ----------

test('exact solver: the cheapest pairing, and the same walk back, from 11 to 20 seats', () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    const rng = seeded(1000 + seed);
    const n = 11 + (seed % 10);
    const input = frozen(seed % 4 === 0 ? wildInput(rng, n) : historyInput(rng, n, rng.int(1, 7), rng.next() < 0.5, 0.1));
    const label = `round ${rng.int(2, 8)}`;
    const got = pairSwiss(input, seed, label);
    assertShape(input, got, `seed ${seed}`);
    assert.equal(got.exact, true, `seed ${seed}`);
    const want = cheapestPairing(input, tieSeats(input, seed, label));
    assert.equal(pairingCost(input, got), want.cost, `seed ${seed}: ${n} players, the cheapest total`);
    assert.deepEqual(partnersOf(n, got), want.partner, `seed ${seed}: ties settled by the tie order`);
  }
});

// ---------- the large-pod search ----------

test('search: the limit counts seats, so 19 and 20 players take the exact solver and 21 and 22 the search', () => {
  // ENGINE.md sections 14 and 21: EXACT_LIMIT is 20 seats (players, plus one bye seat when odd). The two
  // solvers settle ties their own ways, and this sample holds pools where they pair differently on each
  // side of the limit, so moving it either way changes an answer here.
  const differ = { at20: 0, at22: 0 };
  for (let seed = 1; seed <= 24; seed += 1) {
    const rng = seeded(18000 + seed);
    const n = 19 + (seed % 4);
    const seats = n + (n % 2);
    const input = frozen(historyInput(rng, n, rng.int(1, 9), rng.next() < 0.5, 0.05));
    const label = `round ${rng.int(2, 10)}`;
    const got = pairSwiss(input, seed, label);
    const search = pairBySearch(input, seed, label);
    const exact = cheapestPairing(input, tieSeats(input, seed, label)).partner;
    const apart = JSON.stringify(partnersOf(n, search)) !== JSON.stringify(exact);
    if (seats <= EXACT_LIMIT) {
      assert.deepEqual([partnersOf(n, got), got.exact], [exact, true], `seed ${seed}: ${n} players, ${seats} seats, the exact solver`);
      if (apart) differ.at20 += 1;
    } else {
      assert.deepEqual(got, search, `seed ${seed}: ${n} players, ${seats} seats, the search`);
      if (apart) differ.at22 += 1;
    }
  }
  assert.ok(differ.at20 > 0 && differ.at22 > 0, `seeds 18001 to 18024: the solvers pair differently at 20 seats (${differ.at20}) and at 22 (${differ.at22})`);
});

test('search: above 20 seats it keeps rules 1 to 4, and exact means the best pairing', () => {
  let finished = 0;
  let cut = 0;
  // 21 and 22 players (22 seats), held against the cheapest pairing worked out in full.
  for (let seed = 1; seed <= 6; seed += 1) {
    const rng = seeded(7000 + seed);
    const n = rng.int(21, 22);
    const input = frozen(historyInput(rng, n, rng.int(1, 9), rng.next() < 0.5, 0.05));
    const label = `round ${rng.int(2, 10)}`;
    const got = pairSwiss(input, seed, label);
    assertShape(input, got, `seed ${seed}`);
    const best = cheapestPairing(input, tieSeats(input, seed, label));
    const bestPairs = best.partner.flatMap((j, i): [number, number][] => (i < j && j < n ? [[i, j]] : []));
    const bestRules = rulesOf(input, { pairs: bestPairs, bye: n % 2 === 1 ? best.partner[n] : null });
    const k = firstDifference(rulesOf(input, got), bestRules);
    if (got.exact) assert.equal(pairingCost(input, got), best.cost, `seed ${seed}: exact, so the cheapest`);
    else assert.ok(k === -1 || k >= 4, `seed ${seed}: a cut search broke ${RULE_NAMES[k]}`);
    if (got.exact) finished += 1;
    else cut += 1;
  }
  // 23 to 128 players: rules 1 and 2 have a best that is easy to work out, and when the other players
  // can all meet someone new with the lowest eligible player on the bye, rule 3's best is no rematch.
  for (let seed = 1; seed <= 24; seed += 1) {
    const rng = seeded(8000 + seed);
    const n = rng.int(23, 128);
    const input = frozen(historyInput(rng, n, rng.int(1, 9), rng.next() < 0.5, rng.pick([0, 0.02, 0.2])));
    const label = `round ${rng.int(2, 10)}`;
    const got = pairSwiss(input, seed, label);
    assertShape(input, got, `seed ${seed}`);
    let target: number | null = null;
    if (n % 2 === 1) {
      const everyone = input.ids.map((_, i) => i);
      const free = everyone.filter((i) => !input.noBye[i]);
      const pool = free.length > 0 ? free : everyone;
      const fewest = Math.min(...pool.map((i) => input.byes[i]));
      target = Math.max(...pool.filter((i) => input.byes[i] === fewest));
      const bye = got.bye ?? -1;
      assert.ok(free.length === 0 || !input.noBye[bye], `seed ${seed}: rule 1, a late player took the bye`);
      assert.equal(input.byes[bye], fewest, `seed ${seed}: rule 2, the bye went to a player with more byes`);
    }
    const others = input.ids.map((_, i) => i).filter((i) => i !== target);
    if (hasFreshPairing(input, others)) {
      const rematches = got.pairs.filter(([i, j]) => input.met[i * n + j] > 0).length;
      assert.equal(rematches, 0, `seed ${seed}: rule 3, a rematch when none was needed`);
      // The bye seat goes first, so a cut search keeps rule 4 too (the next test).
      if (target !== null) assert.equal(got.bye, target, `seed ${seed}: rule 4, the bye placement`);
    }
    if (got.exact) finished += 1;
    else cut += 1;
  }
  assert.ok(finished > 0 && cut > 0, `seeds 7001 to 7006 and 8001 to 8024: finished (${finished}) and cut (${cut}) searches`);
});

test('search: the bye seat goes first, so a cut search still gives the bye to the lowest player who can take it', () => {
  // Odd pods of 23 to 127 players where the others can all meet someone new with the lowest eligible
  // player on the bye. With the bye seat paired last (the order before the 2026-12-09 build fix) a cut
  // search put the bye higher on some of these pods (seeds 8107, 8114 and 8134 among them) though such a
  // pairing existed; with the bye first, every one keeps rules 1 to 4.
  let cut = 0;
  let checked = 0;
  let oldOrderMissed = 0;
  for (let s = 1; s <= 40; s += 1) {
    const rng = seeded(8100 + s);
    const drawn = rng.int(23, 128);
    const n = drawn % 2 === 1 ? drawn : drawn === 128 ? 127 : drawn + 1;
    const input = frozen(historyInput(rng, n, rng.int(1, 9), rng.next() < 0.5, rng.pick([0, 0.02, 0.2])));
    const label = `round ${rng.int(2, 10)}`;
    const everyone = input.ids.map((_, i) => i);
    const free = everyone.filter((i) => !input.noBye[i]);
    const pool = free.length > 0 ? free : everyone;
    const fewest = Math.min(...pool.map((i) => input.byes[i]));
    const target = Math.max(...pool.filter((i) => input.byes[i] === fewest));
    if (!hasFreshPairing(input, everyone.filter((i) => i !== target))) continue;
    checked += 1;
    const got = pairSwiss(input, s, label);
    assertShape(input, got, `seed ${8100 + s}`);
    assert.equal(got.pairs.filter(([i, j]) => input.met[i * n + j] > 0).length, 0, `seed ${8100 + s}: rule 3`);
    assert.equal(got.bye, target, `seed ${8100 + s}: rule 4, the bye to the lowest player who can take it`);
    if (!got.exact) cut += 1;
    const old = searchModel(input, s, label, Math.floor(SEARCH_WORK / (n + 1)), false);
    if (old.cut && old.partner[n] !== target) oldOrderMissed += 1;
  }
  assert.ok(checked >= 30 && cut >= 20, `seeds 8101 to 8140: ${checked} pods checked, ${cut} of them cut`);
  assert.ok(oldOrderMissed > 0, 'seeds 8101 to 8140: the bye seat paired last misses rule 4 on some cut searches');
});

test('search: it stops after SEARCH_WORK / seats branches, and exact is false only when it was cut', () => {
  let cut = 0;
  let finished = 0;
  let budgetBinds = 0;
  for (let seed = 1; seed <= 18; seed += 1) {
    const rng = seeded(9000 + seed);
    const n = seed <= 6 ? rng.int(4, 20) : rng.int(21, 128);
    const input = frozen(historyInput(rng, n, rng.int(1, 8), rng.next() < 0.5, 0.05));
    const label = `round ${rng.int(2, 9)}`;
    const seats = n + (n % 2);
    const budget = Math.floor(SEARCH_WORK / seats);
    const got = pairBySearch(input, seed, label);
    assertShape(input, got, `seed ${seed}`);
    const model = searchModel(input, seed, label, budget);
    assert.ok(model.branches <= budget, `seed ${seed}`);
    assert.deepEqual(partnersOf(n, got), model.partner, `seed ${seed}: ${n} players, the search stops where the budget says`);
    assert.equal(got.exact, !model.cut, `seed ${seed}: exact is false exactly when the search was cut`);
    assert.deepEqual(notesFor(input, got).some((note) => note.kind === 'search-cut'), model.cut, `seed ${seed}: search-cut note`);
    if (n > 20) {
      assert.deepEqual(pairSwiss(input, seed, label), got, `seed ${seed}: pairSwiss runs this search above ${EXACT_LIMIT} seats`);
    } else {
      const exact = pairSwiss(input, seed, label);
      assert.ok(pairingCost(input, got) >= pairingCost(input, exact), `seed ${seed}: never cheaper than the exact solver`);
      if (got.exact) assert.equal(pairingCost(input, got), pairingCost(input, exact), `seed ${seed}: a finished search finds the cheapest`);
    }
    if (!model.cut) {
      finished += 1;
      continue;
    }
    cut += 1;
    // With twice the work the search goes further: so the result above is where the budget stopped it.
    if (budgetBinds < 2) {
      const longer = searchModel(input, seed, label, 2 * budget);
      if (longer.cut !== model.cut || JSON.stringify(longer.partner) !== JSON.stringify(model.partner)) budgetBinds += 1;
    }
  }
  assert.ok(cut > 0 && finished > 0, `seeds 9001 to 9018: cut (${cut}) and finished (${finished}) searches`);
  assert.ok(budgetBinds > 0, 'seeds 9001 to 9018: some cut search would have gone on with more work');
});

test('search: everyone is paired within the budget even when every pairing costs Infinity', () => {
  // Points or meetings far past any pod's, which pairingInput never builds, can make every complete
  // pairing cost Infinity: one player on Number.MAX_VALUE points (a gap that squares to Infinity), every
  // pair met Number.MAX_VALUE times, or three players on those points in an even pool, so one of them
  // always meets someone across the gap. The search keeps its first complete pairing whatever it costs
  // and prunes or cuts only after it, so it still pairs everyone and stops within its budget. In the
  // first two shapes some seat's cheapest cost is Infinity, so the bound is Infinity while that seat is
  // open and the cost so far is Infinity once it is paired: every step after the first pairing reaches
  // the best total and stops, and the search finishes after its first descent, seats / 2 branches. The
  // three players on Number.MAX_VALUE points meet each other at no cost, so every cheapest cost is 0, the
  // bound is 0, steps with a finite cost so far go on, and the search is cut.
  type Huge = 'first' | 'met' | 'last three';
  const huge = (n: number, which: Huge): PairingInput => {
    const ids = Array.from({ length: n }, (_, i) => `Guest ${i + 1}`);
    const points = ids.map((_, i) => ((which === 'first' && i === 0) || (which === 'last three' && i >= n - 3) ? Number.MAX_VALUE : 0));
    const met = new Array<number>(n * n).fill(0);
    if (which === 'met') for (let k = 0; k < n * n; k += 1) if (Math.floor(k / n) !== k % n) met[k] = Number.MAX_VALUE;
    return frozen({ ids, points, byes: new Array<number>(n).fill(0), noBye: new Array<boolean>(n).fill(false), met });
  };
  const cases: { n: number; which: Huge; pair: PairSwissFn; cut: boolean }[] = [
    { n: 12, which: 'first', pair: pairBySearch, cut: false },
    { n: 12, which: 'met', pair: pairBySearch, cut: false },
    { n: 22, which: 'first', pair: pairSwiss, cut: false },
    { n: 22, which: 'last three', pair: pairSwiss, cut: true },
    { n: 128, which: 'first', pair: pairSwiss, cut: false },
    { n: 128, which: 'last three', pair: pairSwiss, cut: true },
  ];
  for (const { n, which, pair, cut } of cases) {
    const what = `seed 5, ${n} players, ${which} huge, ${pair === pairSwiss ? 'pairSwiss' : 'pairBySearch'}`;
    const input = huge(n, which);
    const budget = Math.floor(SEARCH_WORK / n);
    const got = pair(input, 5, 'round 3');
    assertShape(input, got, what);
    assert.equal(got.pairs.length, n / 2, `${what}: every player in a pair`);
    assert.equal(pairingCost(input, got), Infinity, `${what}: it costs Infinity, as every pairing of this pool does`);
    assert.deepEqual(pair(input, 5, 'round 3'), got, `${what}: the same input gives the same pairing`);
    const model = searchModel(input, 5, 'round 3', budget);
    assert.ok(model.branches <= budget, `${what}: ${model.branches} branches against a budget of ${budget}`);
    assert.deepEqual(partnersOf(n, got), model.partner, `${what}: the pairing the search keeps`);
    assert.deepEqual([model.cut, got.exact], [cut, !cut], `${what}: exact is false exactly when the search was cut`);
    if (!cut) assert.equal(model.branches, n / 2, `${what}: finished with its first descent`);
  }
});

test('search: the bound is the sum over the open seats and never NaN, so a search whose later steps all reach the best total finishes', () => {
  // ENGINE.md section 14: the bound is the sum, over the unpaired seats, of half of each one's cheapest
  // cost, and once a pairing is kept a step stops when the cost so far plus the bound is at least the best
  // total. Shapes no pod builds. The first or the last player on Number.MAX_VALUE points: every cost of
  // that seat is Infinity, so the bound is Infinity while it is open (the last player is paired last)
  // and the cost so far is Infinity once it is paired. Players 1 and 2 on x and 2x points, x = 1.3e154:
  // each one's cheapest cost is x * x, about 1.69e308 (player 1 meets player 2 or a player on 0; player
  // 2 meets player 1), finite, but the two add up past Number.MAX_VALUE; the best pairing puts them
  // together at x * x. Either way every step after the best pairing reaches its total, so the search
  // finishes within a descent or two (exact, no search-cut note). Until 2026-12-10 the bound was carried
  // down by taking (cheapest i + cheapest j) / 2 off the first sum: Infinity off Infinity once the seat on
  // Number.MAX_VALUE points was paired, NaN, and Infinity off a finite sum when players 1 and 2 met,
  // -Infinity. Neither ever prunes, so each of these searches ran to its budget and was cut (exact false,
  // the same pairs), and this test failed on every one of them. A bound that left out the seats whose
  // cheapest cost is Infinity fails on the last player's shape.
  const x = 1.3e154;
  const shapes: { name: string; points: (i: number, n: number) => number; total: number }[] = [
    { name: 'player 1 on Number.MAX_VALUE points', points: (i) => (i === 0 ? Number.MAX_VALUE : 0), total: Infinity },
    { name: 'the last player on Number.MAX_VALUE points', points: (i, n) => (i === n - 1 ? Number.MAX_VALUE : 0), total: Infinity },
    { name: 'players 1 and 2 on x and 2x points', points: (i) => (i === 0 ? x : i === 1 ? 2 * x : 0), total: x * x },
  ];
  const sizes: [number, PairSwissFn][] = [
    [16, pairBySearch],
    [22, pairSwiss],
    [64, pairSwiss],
    [128, pairSwiss],
  ];
  assert.ok(x * x < Number.MAX_VALUE && x * x + x * x === Infinity, 'x * x is finite and twice it is not');
  for (const shape of shapes) {
    for (const [n, pair] of sizes) {
      const what = `seed 5, ${n} players, ${shape.name}, ${pair === pairSwiss ? 'pairSwiss' : 'pairBySearch'}`;
      const ids = Array.from({ length: n }, (_, i) => `Guest ${i + 1}`);
      const input = frozen({ ids, points: ids.map((_, i) => shape.points(i, n)), byes: new Array<number>(n).fill(0), noBye: new Array<boolean>(n).fill(false), met: new Array<number>(n * n).fill(0) });
      const budget = Math.floor(SEARCH_WORK / n);
      const got = pair(input, 5, 'round 3');
      assertShape(input, got, what);
      const model = searchModel(input, 5, 'round 3', budget);
      assert.equal(model.cut, false, `${what}: the search of section 14 finishes`);
      assert.ok(model.branches <= n, `${what}: within a descent or two (${model.branches} branches)`);
      assert.deepEqual(partnersOf(n, got), model.partner, `${what}: the pairing the search keeps`);
      assert.equal(got.exact, true, `${what}: exact, since the search finished`);
      assert.equal(notesFor(input, got).some((note) => note.kind === 'search-cut'), false, `${what}: no search-cut note`);
      assert.equal(pairingCost(input, got), shape.total, `${what}: the best total`);
    }
  }
});

// ---------- hand-made extreme values ----------

test('extreme values: a huge point gap next to meetings at -Number.MAX_VALUE pairs everyone, since a value below 0 reads as 0', () => {
  // Pools no pod builds: one player on Number.MAX_VALUE points, and every pair, or one pair, met
  // -Number.MAX_VALUE times. While a value below 0 counted as itself, a pair across the gap cost
  // -Infinity plus Infinity, a total was NaN, and the exact solver's walk back found no partner:
  // pairSwiss gave 0 pairs on 6 and 12 players with every pair met. Now a meeting below 0 counts as none,
  // so every pairing costs Infinity (the gap) and no total is NaN. They all tie, so each seat, best-ranked
  // first, takes the first open seat in the tie order; the search lands on that pairing first and keeps
  // it, since none is cheaper, and finishes there: the gap's seat holds the bound at Infinity while it is
  // open, and once it is paired the cost so far is Infinity.
  const firstOpen = (n: number, order: readonly number[]): number[] => {
    const partner = new Array<number>(n).fill(-1);
    for (let step = 0; step * 2 < n; step += 1) {
      const i = partner.indexOf(-1);
      const j = order.find((s) => s !== i && partner[s] === -1) ?? -1;
      partner[i] = j;
      partner[j] = i;
    }
    return partner;
  };
  for (const n of [6, 12, 22]) {
    for (const every of [true, false]) {
      const ids = Array.from({ length: n }, (_, i) => `Guest ${i + 1}`);
      const met = new Array<number>(n * n).fill(0);
      for (let i = 0; i < n; i += 1) {
        for (let j = 0; j < n; j += 1) if (i !== j && (every || (Math.min(i, j) === 1 && Math.max(i, j) === 2))) met[i * n + j] = -Number.MAX_VALUE;
      }
      const points = ids.map((_, i) => (i === 0 ? Number.MAX_VALUE : 0));
      const input = frozen({ ids, points, byes: new Array<number>(n).fill(0), noBye: new Array<boolean>(n).fill(false), met });
      const want = firstOpen(n, tieSeats(input, 1, 'round 2'));
      for (const pair of [pairSwiss, pairBySearch]) {
        const name = pair === pairSwiss ? 'pairSwiss' : 'pairBySearch';
        const what = `seed 1, ${n} players, ${every ? 'every pair' : 'one pair'} met -Number.MAX_VALUE times, ${name}`;
        const got = pair(input, 1, 'round 2');
        assertShape(input, got, what);
        assert.deepEqual(partnersOf(n, got), want, `${what}: each seat takes the first open seat in the tie order`);
        assert.equal(pairingCost(input, got), Infinity, `${what}: the gap costs Infinity and the meetings nothing`);
        assert.equal(got.exact, true, `${what}: exact, the search at 22 players included, since it finishes`);
        assert.deepEqual(pair(input, 1, 'round 2'), got, `${what}: the same input gives the same pairing`);
      }
    }
  }
  // The rule on its own: a value below 0 or not a finite number costs what 0 costs.
  const odd = frozen(poolOf(['Ash', 'Bay', 'Cove'], [-6, 3, Number.NaN], [['Ash', 'Bay', -2], ['Bay', 'Cove', -Infinity]], [-1, 0, -0.5]));
  const zero = frozen(poolOf(['Ash', 'Bay', 'Cove'], [0, 3, 0], [], [0, 0, 0]));
  for (const shape of everyPairing(3)) {
    const pairing: Pairing = { ...shape, exact: true };
    assert.equal(pairingCost(odd, pairing), pairingCost(zero, pairing), JSON.stringify(shape));
  }
  assert.deepEqual(pairSwiss(odd, 1, 'round 2'), pairSwiss(zero, 1, 'round 2'));
});

test('extreme values: on small seeded pools everyone is paired once, nothing throws or changes, and the same input gives the same answer', () => {
  // Points, meetings and byes at Number.MAX_VALUE, -Number.MAX_VALUE, 1e308, Infinity, -Infinity, NaN and
  // other values no pod builds, mixed with normal ones, and in some pools the shape of the test above (a
  // huge gap next to meetings far below 0). Each pool pairs and costs exactly as the same pool with every
  // value below 0 or not finite set to 0. The inputs are frozen, so a change to one would throw.
  const EXTREME = [Number.MAX_VALUE, -Number.MAX_VALUE, 1e308, -1e308, Infinity, -Infinity, Number.NaN, 2 ** 512, 1e154, 2 ** 53, -1, -0.5, 0.5];
  const read = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);
  // The reading before 2026-12-10 kept a value below 0. A pair it made NaN is what left seats unpaired.
  const kept = (value: number): number => (Number.isFinite(value) ? value : 0);
  const nanBefore = (input: PairingInput): boolean => {
    const n = input.ids.length;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const gap = kept(input.points[i]) - kept(input.points[j]);
        if (Number.isNaN(kept(input.met[i * n + j]) * PAIRING_WEIGHTS.rematch + gap * gap)) return true;
      }
    }
    return false;
  };
  const attempt = (pair: PairSwissFn, input: PairingInput, seed: number, label: string, what: string): Pairing => {
    try {
      return pair(input, seed, label);
    } catch (error) {
      return assert.fail(`${what}: threw ${String(error)}`);
    }
  };
  const seen = { odd: 0, infinite: 0, nanBefore: 0 };
  for (let s = 1; s <= 300; s += 1) {
    const seed = 12_000 + s;
    const rng = seeded(seed);
    const n = rng.int(2, 12);
    const rate = rng.pick([0.1, 0.3, 0.6, 1]);
    const value = (normal: number): number => (rng.next() < rate ? rng.pick(EXTREME) : normal);
    const points = Array.from({ length: n }, () => value(rng.int(0, 30)));
    const byes = Array.from({ length: n }, () => value(rng.int(0, 2)));
    const met = Array.from({ length: n * n }, () => value(rng.int(0, 2)));
    if (rng.next() < 0.3) {
      points[rng.int(0, n - 1)] = Number.MAX_VALUE;
      for (let k = 0; k < n * n; k += 1) if (rng.next() < 0.5) met[k] = -Number.MAX_VALUE;
    }
    const ids = Array.from({ length: n }, (_, i) => `Guest ${i + 1}`);
    const noBye = Array.from({ length: n }, () => rng.next() < 0.2);
    const input = frozen({ ids, points, byes, noBye, met });
    const clean = frozen({ ids: [...ids], points: points.map(read), byes: byes.map(read), noBye: [...noBye], met: met.map(read) });
    const label = rng.next() < 0.7 ? `round ${rng.int(2, 10)}` : `round ${rng.int(1, 10)} repair ${rng.int(1, 3)}`;
    if (n % 2 === 1) seen.odd += 1;
    if (nanBefore(input)) seen.nanBefore += 1;
    for (const [name, pair] of [['pairSwiss', pairSwiss], ['pairBySearch', pairBySearch]] as const) {
      const what = `seed ${seed}, ${n} players, ${name}`;
      const got = attempt(pair, input, seed, label, what);
      assertShape(input, got, what);
      assert.deepEqual(attempt(pair, input, seed, label, what), got, `${what}: the same input gives the same answer`);
      const total = pairingCost(input, got);
      assert.ok(total >= 0, `${what}: the total ${total} is from 0 to Infinity, never NaN`);
      if (name === 'pairSwiss') assert.equal(got.exact, true, `${what}: the exact solver up to ${EXACT_LIMIT} seats`);
      assert.deepEqual(attempt(pair, clean, seed, label, what), got, `${what}: the pairing with every value below 0 or not finite set to 0`);
      assert.equal(pairingCost(clean, got), total, `${what}: and its total`);
      if (total === Infinity) seen.infinite += 1;
    }
  }
  // The sample reaches odd pools, totals of Infinity, and pools where the old reading made a pair cost NaN.
  for (const [what, count] of Object.entries(seen)) assert.ok(count >= 20, `seeds 12001 to 12300: ${what} came up ${count} times`);
});

// ---------- output and notes ----------

test('notes: rematches with their count, the bye as lowest, moved-up or second-bye, and search-cut', () => {
  const plain = (ids: string, points: number[], met: [string, string, number][], byes?: number[], noBye?: boolean[]): PairingInput =>
    frozen(poolOf(ids.split(' '), points, met, byes, noBye));
  // The lowest player without a bye takes it.
  const lowest = plain('Ash Bay Cove', [3, 3, 0], []);
  assert.deepEqual(notesFor(lowest, pairSwiss(lowest, 1, 'round 2')), [{ kind: 'bye', player: 'Cove', why: 'lowest' }]);
  // Cove on the bye would make Ash and Bay meet again, so the bye moves up to Bay.
  const movedUp = plain('Ash Bay Cove', [3, 3, 0], [['Ash', 'Bay', 1]]);
  const up = pairSwiss(movedUp, 1, 'round 2');
  assert.deepEqual(up, { pairs: [[0, 2]], bye: 1, exact: true });
  assert.deepEqual(notesFor(movedUp, up), [{ kind: 'bye', player: 'Bay', why: 'moved-up' }]);
  // Ash is late into a round that had no bye, and the others have had one: a second bye, to the lowest.
  const second = plain('Ash Bay Cove', [3, 3, 3], [], [0, 1, 1], [true, false, false]);
  const twice = pairSwiss(second, 1, 'round 3 repair 1');
  assert.equal(twice.bye, 2);
  assert.deepEqual(notesFor(second, twice), [{ kind: 'bye', player: 'Cove', why: 'second-bye' }]);
  // A late player at the bottom is passed over, and the next player up is the lowest who can take it.
  const late = plain('Ash Bay Cove', [3, 0, 0], [], [0, 0, 0], [false, false, true]);
  const passed = pairSwiss(late, 1, 'round 2 repair 1');
  assert.equal(passed.bye, 1);
  assert.deepEqual(notesFor(late, passed), [{ kind: 'bye', player: 'Bay', why: 'lowest' }]);
  // Two players who met twice meet a third time, and the note says so.
  const pair = plain('Ash Bay', [6, 0], [['Ash', 'Bay', 2]]);
  assert.deepEqual(notesFor(pair, pairSwiss(pair, 1, 'round 3')), [{ kind: 'rematch', a: 'Ash', b: 'Bay', times: 2 }]);
  // A cut search: the note comes last.
  const rng = seeded(9007);
  for (let k = 0; k < 20; k += 1) {
    const big = frozen(historyInput(rng, 101, 5, true, 0));
    const got = pairSwiss(big, k, 'round 6');
    if (got.exact) continue;
    const notes = notesFor(big, got);
    assert.deepEqual(notes[notes.length - 1], { kind: 'search-cut' }, `seed 9007, pod ${k}`);
    return;
  }
  assert.fail('seed 9007: no cut search came up for the search-cut note');
});

// ---------- the pods of ENGINE.md section 22.5 and 22.6 ----------

/** One Swiss pairing of a fixture pod. Names are space-separated; meetings and tables are "A-B" pairs. */
type Fixture = {
  name: string;
  seed: number;
  label: string;
  /** Players in standings order. */
  ids: string;
  points: number[];
  /** Players who have had a bye (one each). */
  byes?: string;
  /** Earlier meetings, once each. */
  met: string;
  tables: string;
  bye: string | null;
  notes: PairingNote[];
};

const FIXTURES: Fixture[] = [
  { name: 'P1 round 2', seed: 2026, label: 'round 2', ids: 'Fen Cove Ash Heath Dell Bay Elm Glen', points: [3, 3, 3, 1, 1, 0, 0, 0],
    met: 'Fen-Bay Cove-Glen Ash-Elm Heath-Dell', tables: 'Fen-Heath Cove-Ash Dell-Bay Elm-Glen', bye: null, notes: [] },
  { name: 'P1 round 3', seed: 2026, label: 'round 3', ids: 'Ash Fen Dell Cove Glen Heath Bay Elm', points: [6, 6, 4, 3, 3, 1, 0, 0],
    met: 'Ash-Cove Ash-Elm Fen-Heath Fen-Bay Dell-Heath Dell-Bay Cove-Glen Glen-Elm', tables: 'Ash-Fen Dell-Glen Cove-Heath Bay-Elm', bye: null, notes: [] },
  { name: 'P2 round 2', seed: 77, label: 'round 2', ids: 'Ash Cove Glen Elm Bay Fen Dell', points: [3, 3, 3, 3, 0, 0, 0], byes: 'Glen',
    met: 'Ash-Dell Cove-Fen Elm-Bay', tables: 'Ash-Elm Cove-Glen Bay-Fen', bye: 'Dell', notes: [{ kind: 'bye', player: 'Dell', why: 'lowest' }] },
  { name: 'P2 round 3', seed: 77, label: 'round 3', ids: 'Ash Cove Glen Dell Elm Bay Fen', points: [6, 6, 3, 3, 3, 3, 0], byes: 'Glen Dell',
    met: 'Ash-Dell Ash-Elm Cove-Glen Cove-Fen Elm-Bay Bay-Fen', tables: 'Ash-Cove Glen-Bay Dell-Elm', bye: 'Fen', notes: [{ kind: 'bye', player: 'Fen', why: 'lowest' }] },
  { name: 'P3 round 2', seed: 6, label: 'round 2', ids: 'Bay Dell Fen Cove Ash', points: [3, 3, 3, 0, 0],
    met: 'Dell-Ash Fen-Cove', tables: 'Bay-Cove Dell-Fen', bye: 'Ash', notes: [{ kind: 'bye', player: 'Ash', why: 'lowest' }] },
  { name: 'P3 round 3', seed: 6, label: 'round 3', ids: 'Dell Bay Ash Fen Cove', points: [6, 6, 3, 3, 0], byes: 'Ash',
    met: 'Dell-Ash Dell-Fen Bay-Cove Fen-Cove', tables: 'Dell-Bay Ash-Fen', bye: 'Cove', notes: [{ kind: 'bye', player: 'Cove', why: 'lowest' }] },
  { name: 'P4 round 2', seed: 909, label: 'round 2', ids: 'Ash Heath Ivy Glen Bay Elm Dell Cove Fen Jay', points: [3, 3, 3, 3, 3, 0, 0, 0, 0, 0], byes: 'Glen',
    met: 'Ash-Elm Heath-Cove Ivy-Dell Bay-Fen', tables: 'Ash-Heath Ivy-Elm Glen-Bay Dell-Cove Fen-Jay', bye: null, notes: [] },
  { name: 'P4 round 3', seed: 909, label: 'round 3', ids: 'Heath Bay Ivy Glen Ash Cove Jay Elm Dell Fen', points: [6, 6, 6, 3, 3, 3, 3, 0, 0, 0], byes: 'Glen',
    met: 'Heath-Ash Heath-Cove Bay-Glen Bay-Fen Ivy-Elm Ivy-Dell Ash-Elm Cove-Dell Jay-Fen', tables: 'Heath-Bay Ivy-Jay Glen-Cove Ash-Fen Elm-Dell', bye: null, notes: [] },
  { name: 'P5 round 2', seed: 4, label: 'round 2', ids: 'Ash Bay Dell Cove', points: [3, 3, 0, 0],
    met: 'Ash-Cove Bay-Dell', tables: 'Ash-Bay Dell-Cove', bye: null, notes: [] },
  { name: 'P5 round 3', seed: 4, label: 'round 3', ids: 'Bay Dell Ash Cove', points: [6, 3, 3, 0],
    met: 'Bay-Dell Bay-Ash Dell-Cove Ash-Cove', tables: 'Bay-Cove Dell-Ash', bye: null, notes: [] },
  { name: 'P6 round 2', seed: 44, label: 'round 2', ids: 'Dell Cove Ash Bay', points: [3, 3, 0, 0],
    met: 'Dell-Bay Cove-Ash', tables: 'Dell-Cove Ash-Bay', bye: null, notes: [] },
  { name: 'P6 round 3', seed: 44, label: 'round 3', ids: 'Cove Dell Ash Bay', points: [6, 3, 3, 0],
    met: 'Cove-Dell Cove-Ash Dell-Bay Ash-Bay', tables: 'Cove-Bay Dell-Ash', bye: null, notes: [] },
  // Everyone has met everyone: two rematches, each with its count.
  { name: 'P6 round 4', seed: 44, label: 'round 4', ids: 'Cove Ash Dell Bay', points: [9, 6, 3, 0],
    met: 'Cove-Ash Cove-Dell Cove-Bay Ash-Dell Ash-Bay Dell-Bay', tables: 'Cove-Ash Dell-Bay', bye: null,
    notes: [{ kind: 'rematch', a: 'Cove', b: 'Ash', times: 1 }, { kind: 'rematch', a: 'Dell', b: 'Bay', times: 1 }] },
  { name: 'P7 round 2', seed: 70, label: 'round 2', ids: 'Glen Bay Fen Ash Elm Cove Dell', points: [3, 3, 3, 3, 0, 0, 0], byes: 'Bay',
    met: 'Glen-Dell Fen-Cove Ash-Elm', tables: 'Glen-Fen Bay-Ash Elm-Cove', bye: 'Dell', notes: [{ kind: 'bye', player: 'Dell', why: 'lowest' }] },
  // The repair pool: Elm (whose opponent Cove dropped), Dell (off the bye) and Ivy (late, pulled in).
  // The round already had a bye, so Ivy may take the new one.
  { name: 'P7 round 2 repair', seed: 70, label: 'round 2 repair 1', ids: 'Elm Dell Ivy', points: [0, 0, 0],
    met: '', tables: 'Elm-Dell', bye: 'Ivy', notes: [{ kind: 'bye', player: 'Ivy', why: 'lowest' }] },
  { name: 'P7 round 3', seed: 70, label: 'round 3', ids: 'Bay Fen Ash Glen Elm Ivy Dell', points: [6, 6, 3, 3, 3, 3, 0], byes: 'Bay Ivy',
    met: 'Bay-Ash Fen-Glen Ash-Elm Glen-Dell Elm-Dell', tables: 'Bay-Fen Ash-Ivy Glen-Elm', bye: 'Dell', notes: [{ kind: 'bye', player: 'Dell', why: 'lowest' }] },
  { name: 'P8 one round 2', seed: 11, label: 'round 2', ids: 'Bay Ash Cove Dell', points: [3, 3, 0, 0],
    met: 'Bay-Dell Ash-Cove', tables: 'Bay-Ash Cove-Dell', bye: null, notes: [] },
  { name: 'P8 one round 3', seed: 11, label: 'round 3', ids: 'Bay Ash Dell Cove', points: [6, 3, 3, 0],
    met: 'Bay-Ash Bay-Dell Ash-Cove Dell-Cove', tables: 'Bay-Cove Ash-Dell', bye: null, notes: [] },
  { name: 'P8 two round 2', seed: 12, label: 'round 2', ids: 'Fen Ash Bay Elm Glen', points: [3, 3, 3, 0, 0], byes: 'Fen',
    met: 'Ash-Glen Bay-Elm', tables: 'Fen-Bay Ash-Elm', bye: 'Glen', notes: [{ kind: 'bye', player: 'Glen', why: 'lowest' }] },
  { name: 'P8 two round 3', seed: 12, label: 'round 3', ids: 'Ash Bay Glen Fen Elm', points: [6, 6, 3, 3, 0], byes: 'Glen Fen',
    met: 'Ash-Glen Ash-Elm Bay-Fen Bay-Elm', tables: 'Ash-Bay Glen-Fen', bye: 'Elm', notes: [{ kind: 'bye', player: 'Elm', why: 'lowest' }] },
  // T2 step 5: Elm missed round 1 (a loss), so sorts last and takes round 2's bye.
  { name: 'T2 round 2', seed: 32, label: 'round 2', ids: 'Ash Bay Dell Cove Elm', points: [3, 3, 0, 0, 0],
    met: 'Ash-Cove Bay-Dell', tables: 'Ash-Bay Dell-Cove', bye: 'Elm', notes: [{ kind: 'bye', player: 'Elm', why: 'lowest' }] },
];

test('pods of ENGINE.md section 22.5 and 22.6: later rounds and the repair pair as listed', () => {
  for (const f of FIXTURES) {
    const ids = f.ids.split(' ');
    const hadBye = new Set(f.byes ? f.byes.split(' ') : []);
    const met = f.met === '' ? [] : f.met.split(' ').map((m): [string, string, number] => [m.split('-')[0], m.split('-')[1], 1]);
    const input = frozen(poolOf(ids, f.points, met, ids.map((id) => (hadBye.has(id) ? 1 : 0))));
    const got = pairSwiss(input, f.seed, f.label);
    assert.equal(got.pairs.map(([i, j]) => `${ids[i]}-${ids[j]}`).join(' '), f.tables, `${f.name}: the tables`);
    assert.equal(got.bye === null ? null : ids[got.bye], f.bye, `${f.name}: the bye`);
    assert.deepEqual(notesFor(input, got), f.notes, `${f.name}: the notes`);
  }
});

// ---------- costs and weights ----------

test('pairingCost: a pair costs met * 1e9 plus the squared point gap; the bye noBye, byes * 1e12 and its rank from the bottom * 1e5', () => {
  const input = frozen(poolOf(['Ash', 'Bay', 'Cove'], [6, 3, 0], [['Ash', 'Bay', 2]], [0, 1, 0], [false, false, true]));
  assert.equal(pairingCost(input, { pairs: [[0, 1]], bye: 2, exact: true }), 1e15 + 2e9 + 9);
  assert.equal(pairingCost(input, { pairs: [[0, 2]], bye: 1, exact: true }), 36 + 1e12 + 1e5);
  assert.equal(pairingCost(input, { pairs: [[1, 2]], bye: 0, exact: true }), 9 + 2e5);
  assert.equal(pairingCost(input, { pairs: [[1, 0]], bye: 2, exact: true }), 1e15 + 2e9 + 9, 'either order inside a pair');
  // Random pairings of random pools against the formula, term by term.
  const W = PAIRING_WEIGHTS;
  for (let seed = 1; seed <= 200; seed += 1) {
    const rng = seeded(3000 + seed);
    const n = rng.int(2, 16);
    const pool = frozen(wildInput(rng, n));
    const order = Array.from({ length: n }, (_, i) => i);
    for (let k = n - 1; k > 0; k -= 1) {
      const j = rng.int(0, k);
      [order[k], order[j]] = [order[j], order[k]];
    }
    const bye = n % 2 === 1 ? (order.pop() ?? 0) : null;
    const pairs: [number, number][] = [];
    for (let k = 0; k + 1 < order.length; k += 2) pairs.push([Math.min(order[k], order[k + 1]), Math.max(order[k], order[k + 1])]);
    let want = 0;
    for (const [i, j] of pairs) want += pool.met[i * n + j] * W.rematch + (pool.points[i] - pool.points[j]) ** 2 * W.gap;
    if (bye !== null) want += (pool.noBye[bye] ? W.noBye : 0) + pool.byes[bye] * W.secondBye + (n - 1 - bye) * W.byeRank;
    assert.equal(pairingCost(pool, { pairs, bye, exact: true }), want, `seed ${seed}`);
  }
});

test('weights: one cost orders pairings like the rules in order, inside 128 players and 10 rounds', () => {
  const W = PAIRING_WEIGHTS;
  const players = 128;
  const rounds = 10;
  const pairs = players / 2;
  // Each rule's largest possible total, plus every later rule's, stays below that rule's weight.
  const gaps = pairs * (3 * rounds) ** 2 * W.gap;
  const byeRank = (players - 1) * W.byeRank + gaps;
  const meetings = pairs * rounds * W.rematch + byeRank;
  const secondByes = rounds * W.secondBye + meetings;
  const all = W.noBye + secondByes;
  assert.ok(gaps < W.byeRank, `squared gaps reach ${gaps}`);
  assert.ok(byeRank < W.rematch, `bye rank and gaps reach ${byeRank}`);
  assert.ok(meetings < W.secondBye, `meetings and below reach ${meetings}`);
  assert.ok(secondByes < W.noBye, `second byes and below reach ${secondByes}`);
  assert.ok(Number.isSafeInteger(all), `the largest total ${all} is a whole number below 2^53`);
  // Random pools at the edge of those limits: two pairings compare by cost exactly as by the rules.
  for (let seed = 1; seed <= 24; seed += 1) {
    const rng = seeded(4000 + seed);
    const n = rng.pick([players - 1, players]);
    // Some pools switch rules off, so the lower weights also meet each other at their largest.
    const late = rng.next() < 0.5;
    const extraByes = rng.next() < 0.5;
    const meet = rng.next() < 0.5;
    const points = Array.from({ length: n }, () => (rng.next() < 0.5 ? 0 : 3 * rounds)).sort((x, y) => y - x);
    const byes = Array.from({ length: n }, () => (extraByes ? rng.int(0, rounds) : 0));
    const noBye = Array.from({ length: n }, () => late && rng.next() < 0.5);
    const met = new Array<number>(n * n).fill(0);
    for (let i = 0; i < n && meet; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        met[i * n + j] = rng.int(0, rounds);
        met[j * n + i] = met[i * n + j];
      }
    }
    const input = frozen({ ids: Array.from({ length: n }, (_, i) => `e${i}`), points, byes, noBye, met });
    const order = Array.from({ length: n }, (_, i) => i);
    let previous: Shape | null = null;
    for (let step = 0; step < 30; step += 1) {
      // Swap two random places in the seating order: pairs change, and sometimes the bye.
      const a = rng.int(0, n - 1);
      const b = rng.int(0, n - 1);
      [order[a], order[b]] = [order[b], order[a]];
      const shape: Shape = { pairs: [], bye: n % 2 === 1 ? order[n - 1] : null };
      for (let k = 0; k + 1 < n; k += 2) shape.pairs.push([Math.min(order[k], order[k + 1]), Math.max(order[k], order[k + 1])]);
      const cost = pairingCost(input, { ...shape, exact: true });
      assert.ok(Number.isSafeInteger(cost), `seed ${seed} step ${step}: ${cost}`);
      if (previous !== null) {
        const byCost = Math.sign(cost - pairingCost(input, { ...previous, exact: true }));
        assert.equal(byCost, compareRules(rulesOf(input, shape), rulesOf(input, previous)), `seed ${seed} step ${step}`);
      }
      previous = shape;
    }
  }
});
