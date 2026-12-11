// Who sits where: locks, then passes by ballot rank, then leftovers, then swaps, all under a guard
// that always leaves a full seating open. Pure. Spec: docs/drafts/SPEC.md; ENGINE.md section 6.
//
// The guard keeps one full seating, the shadow, in step with every seat taken. A seat may be taken
// only if the shadow can make room for it with a chain of moves, so no player is ever left without
// a seat, and a player sits at a Cube they avoid only when no seating of these tables can spare them
// and everyone ahead of them in the protection line. stage.ts prepares the input (tables are
// indexes into the lineup) and gives out seat numbers.
import type { Placement, SeatMiss, SeatPlayer, SeatRun } from './types.ts';

/** Swap scores, lower is better. A ranked seat scores its ballot rank. */
const UNRANKED = 100;
const AVOIDED = 1000;
/** A table the chain search has not reached. */
const UNSEEN = -2;

/** A player as seating reads them: tables in range, each once, and no ranked table they avoid. */
type Player = {
  id: string;
  /** Lock table, or -1. */
  lock: number;
  /** Ranked tables, best first, with the ballot rank of each. */
  ranked: number[];
  ranks: number[];
  /** avoids[t] is true when the player avoids table t. */
  avoids: boolean[];
  priority: number;
  draw: number;
};

/**
 * One full seating kept beside the real one. A player with a real seat sits at that table in it;
 * every other player sits at a table they accept.
 */
type Shadow = {
  /** Seats at each table. */
  size: number[];
  /** The lock table alone, or every table the player does not avoid. A relaxed player accepts every table. */
  accept: number[][];
  /** Each player's table in the shadow, or -1. */
  at: number[];
  /** Players at each table in the shadow, in no set order. */
  members: number[][];
  /** Each player's index in the members list of their table. */
  slot: number[];
  /** True once the player has a real seat. */
  fixed: boolean[];
  /** Real seats taken at each table. */
  taken: number[];
};

/** A chain of moves: back[t] is the table the move into t comes from (-1 where the chain starts), via[t] who moves. */
type Chain = { end: number; back: number[]; via: number[] };

const filled = <T>(length: number, value: T): T[] => Array.from({ length }, () => value);
const byId = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
const finite = (x: number): number => (Number.isFinite(x) ? x : 0);
/** A whole number from 0 up to but not including length: a table or player index. */
const isIndex = (x: number, length: number): boolean => Number.isInteger(x) && x >= 0 && x < length;

/**
 * Reads one player. Tables out of range are ignored, a table both ranked and avoided counts only as
 * avoided (an avoid mark beats a rank, ENGINE.md section 7), and a rank must be a whole number from 1.
 */
function readPlayer(p: SeatPlayer, tables: number): Player {
  const avoids = filled(tables, false);
  for (const t of p.avoid) if (isIndex(t, tables)) avoids[t] = true;
  const ranked: number[] = [];
  const ranks: number[] = [];
  const length = Math.min(p.ranking.length, p.ranks.length);
  for (let i = 0; i < length; i += 1) {
    const t = p.ranking[i];
    const rank = p.ranks[i];
    if (!isIndex(t, tables) || avoids[t] || ranked.includes(t) || !Number.isInteger(rank) || rank < 1) continue;
    ranked.push(t);
    ranks.push(rank);
  }
  const lock = isIndex(p.lock, tables) ? p.lock : -1;
  return { id: p.id, lock, ranked, ranks, avoids, priority: finite(p.priority), draw: finite(p.draw) };
}

/** The protection line as given, each player once; anyone it leaves out follows in index order. */
function protectionLine(protect: readonly number[], n: number): number[] {
  const listed = filled(n, false);
  const line: number[] = [];
  for (const p of protect) {
    if (!isIndex(p, n) || listed[p]) continue;
    listed[p] = true;
    line.push(p);
  }
  for (let p = 0; p < n; p += 1) if (!listed[p]) line.push(p);
  return line;
}

/** Pass order: more priority first, then the lower draw number, then the smaller id. */
function passOrder(ps: readonly Player[]): number[] {
  return ps
    .map((_, i) => i)
    .sort((a, b) => ps[b].priority - ps[a].priority || ps[a].draw - ps[b].draw || byId(ps[a].id, ps[b].id) || a - b);
}

/** Every ballot rank some player gave a running Cube, lowest first. A pass for a rank nobody gave would be empty, so it is skipped. */
function passRanks(ps: readonly Player[]): number[] {
  const seen = new Set<number>();
  for (const p of ps) for (const rank of p.ranks) seen.add(rank);
  return [...seen].sort((a, b) => a - b);
}

function newShadow(ps: readonly Player[], size: number[]): Shadow {
  const tables = size.length;
  const accept = ps.map((p) => {
    if (p.lock >= 0) return [p.lock];
    const out: number[] = [];
    for (let t = 0; t < tables; t += 1) if (!p.avoids[t]) out.push(t);
    return out;
  });
  return {
    size,
    accept,
    at: filled(ps.length, -1),
    members: size.map((): number[] => []),
    slot: filled(ps.length, -1),
    fixed: filled(ps.length, false),
    taken: filled(tables, 0),
  };
}

function place(s: Shadow, p: number, t: number): void {
  s.at[p] = t;
  s.slot[p] = s.members[t].length;
  s.members[t].push(p);
}

function unplace(s: Shadow, p: number): void {
  const list = s.members[s.at[p]];
  const last = list.pop()!;
  if (last !== p) {
    list[s.slot[p]] = last;
    s.slot[last] = s.slot[p];
  }
  s.at[p] = -1;
  s.slot[p] = -1;
}

/**
 * Breadth-first search for a chain of moves in the shadow. It starts at the tables in starts and
 * steps from table x to table y when a player at x who has no real seat (and is not mover) accepts
 * y. It ends at a table with a free seat in the shadow, or at the table mover is about to leave.
 * Each table is reached once, so one search reads each player at most once. end is -1 when no
 * chain exists.
 */
function findChain(s: Shadow, starts: readonly number[], mover: number): Chain {
  const tables = s.size.length;
  const leaving = mover >= 0 ? s.at[mover] : -1;
  const back = filled(tables, UNSEEN);
  const via = filled(tables, -1);
  const ends = (t: number): boolean => t === leaving || s.members[t].length < s.size[t];
  const queue: number[] = [];
  for (const t of starts) {
    if (back[t] !== UNSEEN) continue;
    back[t] = -1;
    if (ends(t)) return { end: t, back, via };
    queue.push(t);
  }
  for (let head = 0; head < queue.length && head < tables; head += 1) {
    const x = queue[head];
    for (const q of s.members[x]) {
      if (q === mover || s.fixed[q]) continue;
      for (const y of s.accept[q]) {
        if (back[y] !== UNSEEN) continue;
        back[y] = x;
        via[y] = q;
        if (ends(y)) return { end: y, back, via };
        queue.push(y);
      }
    }
  }
  return { end: -1, back, via };
}

/** Makes the moves of a chain, the last one first, and returns the table where the chain starts, which now has a free seat. */
function shiftChain(s: Shadow, chain: Chain): number {
  let t = chain.end;
  for (let step = 0; step < s.size.length && chain.back[t] >= 0; step += 1) {
    const from = chain.back[t];
    const q = chain.via[t];
    unplace(s, q);
    place(s, q, t);
    t = from;
  }
  return t;
}

/** Adds a player to the shadow at a table they accept, moving others along a chain if needed. False when it cannot. */
function addToShadow(s: Shadow, p: number): boolean {
  const chain = findChain(s, s.accept[p], -1);
  if (chain.end < 0) return false;
  place(s, p, shiftChain(s, chain));
  return true;
}

/** A relaxed player accepts every table and takes the first free seat in the shadow. */
function relax(s: Shadow, p: number, every: number[]): void {
  s.accept[p] = every;
  const t = s.members.findIndex((list, i) => list.length < s.size[i]);
  if (t >= 0) place(s, p, t);
}

/**
 * The guard. Player p takes a real seat at table t only if a full seating still exists in which every
 * seated player keeps their table and everyone else sits at a table they accept. The shadow is such
 * a seating, so this is one chain search from t to the seat p leaves. True when p is seated.
 */
function takeSeat(s: Shadow, p: number, t: number): boolean {
  if (s.taken[t] >= s.size[t]) return false;
  if (s.at[p] !== t) {
    const chain = findChain(s, [t], p);
    if (chain.end < 0) return false;
    if (s.at[p] >= 0) unplace(s, p);
    shiftChain(s, chain);
    place(s, p, t);
  }
  s.fixed[p] = true;
  s.taken[t] += 1;
  return true;
}

function setSeat(placement: Placement, table: number, how: Placement['how'], pass: number): void {
  placement.table = table;
  placement.how = how;
  placement.pass = pass;
}

/**
 * One pass. Every unseated player whose rank r Cube runs claims that table. Then, in pass order,
 * each claimant takes a seat there if one is open and the guard allows it, or gets a miss: full when
 * no seat is open, held when the guard keeps the open seats for players with nowhere else to go.
 * openAfterLocks: each table's open seats once the locks were in; a table with seats and none open
 * then is one its locked players fill, so a full miss there is lost to the locks.
 */
function runPass(s: Shadow, ps: readonly Player[], order: readonly number[], rank: number, openAfterLocks: readonly number[], placements: Placement[]): void {
  const openAtStart = s.size.map((size, t) => size - s.taken[t]);
  const claimants = filled(s.size.length, 0);
  const want = filled(ps.length, -1);
  for (const p of order) {
    if (s.fixed[p]) continue;
    const i = ps[p].ranks.indexOf(rank);
    if (i < 0) continue;
    want[p] = ps[p].ranked[i];
    claimants[want[p]] += 1;
  }
  // Priorities of the players seated at each table in this pass, for a miss lost to priority.
  const won: number[][] = s.size.map((): number[] => []);
  for (const p of order) {
    const t = want[p];
    if (t < 0) continue;
    const open = s.size[t] - s.taken[t];
    if (open > 0 && takeSeat(s, p, t)) {
      setSeat(placements[p], t, 'pass', rank);
      won[t].push(ps[p].priority);
      continue;
    }
    let lostTo: SeatMiss['lostTo'] = null;
    if (open === 0) {
      const ahead = won[t].filter((priority) => priority > ps[p].priority).length;
      if (openAfterLocks[t] === 0 && s.size[t] > 0) lostTo = 'locks';
      else lostTo = openAtStart[t] === 0 ? 'earlier-pass' : ahead >= openAtStart[t] ? 'priority' : 'draw';
    }
    placements[p].misses.push({ table: t, rank, why: open === 0 ? 'full' : 'held', claimants: claimants[t], open: openAtStart[t], lostTo });
  }
}

/** A leftover takes the accepted table with the most open seats, the lower number on a tie, that the guard allows. */
function seatLeftover(s: Shadow, p: number, placement: Placement): void {
  const open = (t: number): number => s.size[t] - s.taken[t];
  const choices = s.accept[p].filter((t) => open(t) > 0).sort((a, b) => open(b) - open(a) || a - b);
  for (const t of choices) {
    if (takeSeat(s, p, t)) {
      setSeat(placement, t, 'leftover', 0);
      return;
    }
  }
}

/**
 * Swaps: the first pair in pass order, both unlocked and at different tables, where each scores the
 * other's table strictly lower than their own, trade tables; then the search starts again. Each swap
 * lowers the total score, and there are at most n * n + 1. Returns how many were made.
 */
function swapSeats(ps: readonly Player[], order: readonly number[], placements: Placement[], tables: number): number {
  const n = ps.length;
  const scores: number[] = [];
  for (const p of ps) {
    for (let t = 0; t < tables; t += 1) {
      const i = p.ranked.indexOf(t);
      scores.push(p.avoids[t] ? AVOIDED : i >= 0 ? p.ranks[i] : UNRANKED);
    }
  }
  const score = (p: number, t: number): number => scores[p * tables + t];
  const movable = (p: number): boolean => ps[p].lock < 0 && placements[p].table >= 0;
  const firstPair = (): [number, number] | null => {
    for (let i = 0; i < n; i += 1) {
      const a = order[i];
      if (!movable(a)) continue;
      const ta = placements[a].table;
      for (let j = i + 1; j < n; j += 1) {
        const b = order[j];
        const tb = placements[b].table;
        if (!movable(b) || tb === ta) continue;
        if (score(a, tb) < score(a, ta) && score(b, ta) < score(b, tb)) return [a, b];
      }
    }
    return null;
  };
  let swaps = 0;
  for (let round = 0; round < n * n + 1; round += 1) {
    const pair = firstPair();
    if (pair === null) break;
    const [a, b] = pair;
    const ta = placements[a].table;
    placements[a].table = placements[b].table;
    placements[b].table = ta;
    placements[a].swapped = true;
    placements[b].swapped = true;
    swaps += 1;
  }
  return swaps;
}

/**
 * Seats players at tables of fixed sizes (ENGINE.md section 6, step 2, items 1 to 4). players: one
 * per player, in id order. sizes: seats per table, adding up to the number of players. protect:
 * player indexes in protection line order, locked players first. Returns one placement per player in
 * input order, the relaxed players in line order, and the number of swaps. Seat order is stage.ts's.
 * Every player gets a table whenever the sizes hold them all; table -1 means the sizes ran out.
 */
export function seatPlayers(players: readonly SeatPlayer[], sizes: readonly number[], protect: readonly number[]): SeatRun {
  const tables = sizes.length;
  const ps = players.map((p) => readPlayer(p, tables));
  const s = newShadow(
    ps,
    sizes.map((size) => (Number.isInteger(size) && size > 0 ? size : 0)),
  );

  // Walk the protection line. A player stays protected while the shadow can hold them and every
  // protected player before them at tables they accept; otherwise they are relaxed. The shadow
  // only grows along the line, so who is relaxed depends only on the line.
  const line = protectionLine(protect, ps.length);
  const relaxed: number[] = [];
  for (const p of line) if (!addToShadow(s, p)) relaxed.push(p);
  const every = sizes.map((_, t) => t);
  for (const p of relaxed) relax(s, p, every);

  const order = passOrder(ps);
  const placements = ps.map((): Placement => ({ table: -1, how: 'leftover', pass: 0, swapped: false, misses: [] }));

  // 1. Locks.
  for (const p of line) {
    const lock = ps[p].lock;
    if (lock >= 0 && takeSeat(s, p, lock)) setSeat(placements[p], lock, 'lock', 0);
  }
  // 2. Passes by ballot rank, not by rank among the Cubes that run.
  const openAfterLocks = s.size.map((size, t) => size - s.taken[t]);
  for (const rank of passRanks(ps)) runPass(s, ps, order, rank, openAfterLocks, placements);
  // 3. Leftovers, in pass order.
  for (const p of order) if (!s.fixed[p]) seatLeftover(s, p, placements[p]);
  // 4. Swaps.
  const swaps = swapSeats(ps, order, placements, tables);
  return { placements, relaxed, swaps };
}
