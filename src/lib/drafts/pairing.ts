// Pairs the players of one pod: round 1 across the table by seat, then later rounds and repairs by
// the five Swiss rules, ties settled by the pod seed. Pure. pod.ts calls it and builds the round notes
// from the result. Spec: docs/drafts/SPEC.md; ENGINE.md sections 13, 14 and 21.
//
// The rules, in order (an earlier rule always beats every later one): a late player pulled into a
// round that had no bye never takes the new bye; nobody gets a second bye while someone without one
// can take it; as few earlier meetings as possible; the bye goes to the lowest-ranked player who can
// take it; opponents' records as close as possible. PAIRING_WEIGHTS turns them into one number per
// pairing, and the cheapest pairing wins.
import { drawNumber } from './random.ts';
import type { Pairing, PairingInput, PlayerId, Seed } from './types.ts';

/**
 * One cost per pairing that compares like the rules in order. A pair costs `met * rematch + gap * gap`;
 * the bye for player i (0 is best) costs `noBye + byes * secondBye + (n - 1 - i) * byeRank`. Inside 128
 * players and 10 rounds each rule's largest total stays below the next rule's weight, and every total
 * is a whole number below 2^53, so plain number sums are exact.
 */
export const PAIRING_WEIGHTS = { noBye: 1e15, secondBye: 1e12, rematch: 1e9, byeRank: 1e5, gap: 1 } as const;
/** The exact solver takes pools of up to this many seats (players, plus one bye seat for an odd count). */
export const EXACT_LIMIT = 20;
/** The large-pod search stops after SEARCH_WORK / seats branches. */
export const SEARCH_WORK = 400_000;

// ---------- round 1 ----------

/**
 * Round 1: the players in seat order without the bye, split in half, so with 2m players the ith of the
 * first half meets the ith of the second. Lower seat first in each pair. The caller passes a bye
 * for an odd count; if an odd number is left anyway, the last one in seat order is not paired.
 */
export function pairAcross(bySeat: readonly PlayerId[], byeId: PlayerId | null): [PlayerId, PlayerId][] {
  const rest = bySeat.filter((id) => id !== byeId);
  const half = Math.floor(rest.length / 2);
  const pairs: [PlayerId, PlayerId][] = [];
  for (let i = 0; i < half; i += 1) pairs.push([rest[i], rest[i + half]]);
  return pairs;
}

// ---------- costs ----------

/** Seats and the cost of every pair of seats. Seat n is the bye seat when the count is odd. */
type Board = { n: number; seats: number; cost: Float64Array };

// Engine-built inputs are small whole numbers from 0 (pairingInput). A value below 0 or not a finite
// number reads as 0, so every cost is from 0 to Infinity. Hand-made values far past any pod's can make a
// cost Infinity, but never -Infinity, so no total is NaN: the exact solver's walk back always finds a
// partner, and the search pairs everyone too (solveSearch).
const finite = (value: number | undefined): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

// Earlier meetings are read once per pair, from the row of the better-ranked player.
function pairCost(input: PairingInput, i: number, j: number): number {
  const n = input.ids.length;
  const a = Math.min(i, j);
  const b = Math.max(i, j);
  const gap = finite(input.points[a]) - finite(input.points[b]);
  return finite(input.met[a * n + b]) * PAIRING_WEIGHTS.rematch + gap * gap * PAIRING_WEIGHTS.gap;
}

function byeCost(input: PairingInput, i: number): number {
  const n = input.ids.length;
  const noBye = input.noBye[i] === true ? PAIRING_WEIGHTS.noBye : 0;
  return noBye + finite(input.byes[i]) * PAIRING_WEIGHTS.secondBye + (n - 1 - i) * PAIRING_WEIGHTS.byeRank;
}

function boardFor(input: PairingInput): Board {
  const n = input.ids.length;
  const seats = n % 2 === 1 ? n + 1 : n;
  const cost = new Float64Array(seats * seats);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const c = pairCost(input, i, j);
      cost[i * seats + j] = c;
      cost[j * seats + i] = c;
    }
    if (seats > n) {
      const c = byeCost(input, i);
      cost[i * seats + n] = c;
      cost[n * seats + i] = c;
    }
  }
  return { n, seats, cost };
}

/** The weighted total of a pairing: every pair's cost plus the bye's, by PAIRING_WEIGHTS. */
export function pairingCost(input: PairingInput, pairing: Pairing): number {
  let total = 0;
  for (const [i, j] of pairing.pairs) total += pairCost(input, i, j);
  if (pairing.bye !== null) total += byeCost(input, pairing.bye);
  return total;
}

// ---------- tie order ----------

const compareText = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

// Seats in tie order: players in the order of seededOrder(seed, label, ids) (draw number, then id),
// then the bye seat last. The index breaks the tie between two equal ids, which the engine never sends.
function tieOrder(input: PairingInput, seed: Seed, label: string, seats: number): number[] {
  const n = input.ids.length;
  const draws = input.ids.map((id) => drawNumber(seed, label, id));
  const order: number[] = [];
  for (let i = 0; i < n; i += 1) order.push(i);
  order.sort((x, y) => draws[x] - draws[y] || compareText(input.ids[x], input.ids[y]) || x - y);
  if (seats > n) order.push(n);
  return order;
}

// ---------- the exact solver ----------

const lowestSeat = (set: number): number => 31 - Math.clz32(set & -set);

// The cheapest pairing by dynamic programming over sets of unpaired seats (bit masks), always pairing
// the best-ranked unpaired seat next, so few sets come up (10,946 at 20 seats). Then a walk back down:
// each unpaired seat, best-ranked first, takes the first partner in the tie order that keeps the best
// total. Sums of whole numbers below 2^53 are exact, so the comparison with === is safe. Hand-made
// values far past any pod's can round a sum or make it Infinity, but the walk back works out each total
// exactly as best() did and none is NaN (finite), so the partner that gave the best total still matches.
function solveExact(board: Board, order: readonly number[]): Int32Array {
  const { seats, cost } = board;
  const memo = new Map<number, number>([[0, 0]]);
  // Each call removes two seats from the set, so the recursion is at most seats / 2 deep.
  const best = (set: number): number => {
    const known = memo.get(set);
    if (known !== undefined) return known;
    const i = lowestSeat(set);
    const rest = set & ~(1 << i);
    let least = Infinity;
    for (let j = i + 1; j < seats; j += 1) {
      if ((rest & (1 << j)) === 0) continue;
      const total = cost[i * seats + j] + best(rest & ~(1 << j));
      if (total < least) least = total;
    }
    memo.set(set, least);
    return least;
  };
  const partner = new Int32Array(seats).fill(-1);
  let set = (1 << seats) - 1;
  for (let step = 0; step * 2 < seats && set !== 0; step += 1) {
    const i = lowestSeat(set);
    const rest = set & ~(1 << i);
    const goal = best(set);
    for (const j of order) {
      if ((rest & (1 << j)) === 0) continue;
      const left = rest & ~(1 << j);
      if (cost[i * seats + j] + best(left) === goal) {
        partner[i] = j;
        partner[j] = i;
        set = left;
        break;
      }
    }
  }
  return partner;
}

// ---------- the large-pod search ----------

// Depth first. With an odd count the bye seat goes first: it takes each player in order of bye cost,
// then tie order. Then the best-ranked unpaired seat is paired with each partner in order of cost, then
// tie order. The first complete pairing is kept whatever it costs, and nothing is pruned or cut before
// it, so the first descent always lands one within seats / 2 branches (64 of the 3,125 a pod of 128 may
// use), even when every pairing costs Infinity (hand-made points or meetings far past any pod's, which
// pairingInput never builds). After it, a branch stops when its cost so far plus the bound (half of each
// unpaired seat's cheapest cost, summed) is at least the best total found, only a strictly cheaper
// complete pairing replaces the best, and after floor(SEARCH_WORK / seats) branches in all the search is
// cut. The first pairing's bye is the one rules 1, 2 and 4 pick, and a later pairing replaces it only
// when strictly cheaper, so rules 1 and 2 hold however early the search is cut.
//
// The bound is carried down as two numbers: the sum of the finite halves of the unpaired seats, and how
// many unpaired seats have a cheapest cost of Infinity (hand-made input only). While that count is above
// 0 the bound is Infinity, as a sum holding Infinity is. Pairing such a seat lowers the count; taking its
// half off a sum of Infinity would leave Infinity minus Infinity, which is NaN, and a NaN bound never
// prunes, so such a search would run to its budget and be cut. Each pair's two halves are added before
// they are taken off: each is at most half of Number.MAX_VALUE, so that sum stays finite, where the sum of
// two cheapest costs can pass Number.MAX_VALUE and become Infinity. On engine inputs every half is a
// multiple of 0.5 and every sum of them is below 2^52, so each sum is exact and the carried sum is the
// sum over the unpaired seats. When the finite halves of all seats add up past Number.MAX_VALUE (only
// hand-made values near it), the carried sum is Infinity from the start and stays so; the cost so far
// plus the sum over the unpaired seats is then past Number.MAX_VALUE at every step too, since each pair
// made costs at least its two halves.
function solveSearch(board: Board, order: readonly number[]): { partner: Int32Array; cut: boolean } {
  const { n, seats, cost } = board;
  const tieRank = new Int32Array(seats);
  for (let k = 0; k < order.length; k += 1) tieRank[order[k]] = k;
  const partners: number[][] = [];
  // Half of each seat's cheapest cost (its cost with its first partner), or 0 with the seat counted in
  // `infinite` when that cost is Infinity.
  const half = new Float64Array(seats);
  const infinite = new Uint8Array(seats);
  for (let i = 0; i < seats; i += 1) {
    const list: number[] = [];
    for (let j = 0; j < seats; j += 1) if (j !== i) list.push(j);
    list.sort((x, y) => cost[i * seats + x] - cost[i * seats + y] || tieRank[x] - tieRank[y]);
    partners.push(list);
    const cheapest = cost[i * seats + list[0]];
    if (cheapest === Infinity) infinite[i] = 1;
    else half[i] = cheapest / 2;
  }
  const budget = Math.floor(SEARCH_WORK / seats);
  const used = new Uint8Array(seats);
  const partner = new Int32Array(seats).fill(-1);
  let kept = partner.slice();
  let found = false;
  let best = Infinity;
  let branches = 0;
  let cut = false;
  // Each call pairs two more seats, so the recursion is at most seats / 2 deep. Each call that pairs a
  // seat counts as one branch, from the very first; the prune and the cut wait for the first complete
  // pairing. `found`, not `best`, says one is kept, since Infinity < Infinity is false. `halves` and
  // `infiniteLeft` carry the bound for the seats still unpaired (above).
  const descend = (spent: number, halves: number, infiniteLeft: number, left: number): void => {
    if (left === 0) {
      if (!found || spent < best) {
        found = true;
        best = spent;
        kept = partner.slice();
      }
      return;
    }
    if (found && spent + (infiniteLeft > 0 ? Infinity : halves) >= best) return;
    if (found && branches >= budget) {
      cut = true;
      return;
    }
    branches += 1;
    // The bye seat (seat n, only when the count is odd) first, then the best-ranked unpaired seat.
    let i = seats > n && used[n] === 0 ? n : 0;
    while (i < seats && used[i] === 1) i += 1;
    if (i === seats) return;
    used[i] = 1;
    for (const j of partners[i]) {
      if (used[j] === 1) continue;
      used[j] = 1;
      partner[i] = j;
      partner[j] = i;
      descend(spent + cost[i * seats + j], halves - (half[i] + half[j]), infiniteLeft - infinite[i] - infinite[j], left - 2);
      used[j] = 0;
      partner[i] = -1;
      partner[j] = -1;
      if (cut) break;
    }
    used[i] = 0;
  };
  let halves = 0;
  let infiniteLeft = 0;
  for (let i = 0; i < seats; i += 1) {
    halves += half[i];
    infiniteLeft += infinite[i];
  }
  descend(0, halves, infiniteLeft, seats);
  return { partner: kept, cut };
}

// ---------- pairings ----------

// Pairs by index, better-ranked player first, sorted by that player; the bye apart.
function toPairing(board: Board, partner: Int32Array, exact: boolean): Pairing {
  const pairs: [number, number][] = [];
  let bye: number | null = null;
  for (let i = 0; i < board.n; i += 1) {
    const j = partner[i];
    if (board.seats > board.n && j === board.n) bye = i;
    else if (i < j) pairs.push([i, j]);
  }
  return { pairs, bye, exact };
}

/**
 * Later rounds and repairs: the cheapest pairing by PAIRING_WEIGHTS, ties settled by
 * seededOrder(seed, label, ids) with the bye seat last. Exact up to EXACT_LIMIT seats; above that a
 * bounded search that chooses the bye first, with exact false when it stopped before it proved the best.
 */
export function pairSwiss(input: PairingInput, seed: Seed, label: string): Pairing {
  const board = boardFor(input);
  if (board.seats === 0) return { pairs: [], bye: null, exact: true };
  const order = tieOrder(input, seed, label, board.seats);
  if (board.seats <= EXACT_LIMIT) return toPairing(board, solveExact(board, order), true);
  const found = solveSearch(board, order);
  return toPairing(board, found.partner, !found.cut);
}

/** The large-pod search on a pool of any size, so tests can hold it against the exact solver. */
export function pairBySearch(input: PairingInput, seed: Seed, label: string): Pairing {
  const board = boardFor(input);
  if (board.seats === 0) return { pairs: [], bye: null, exact: true };
  const found = solveSearch(board, tieOrder(input, seed, label, board.seats));
  return toPairing(board, found.partner, !found.cut);
}
