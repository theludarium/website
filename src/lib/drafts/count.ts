// Which Cubes run: a single transferable vote count in whole micro-votes. Presets go in first, a Cube
// with a quota of votes is elected and its surplus moves on, and the weakest Cube goes out until the
// tables are filled. Pure. Spec: docs/drafts/SPEC.md; ENGINE.md section 5 (bounds in section 21).
//
// stage.ts counts with no family to pick the lineup, and with a family only to find the fewer-avoids
// alternative. Its draw check also counts again with one draw turned the other way (`flip`): at one
// exclusion, election or surplus, a Cube only the draw set apart from the one it picked is picked
// instead. Every number is a whole number of micro-votes, so the count is the same on every machine.
import type { CountAction, CountArgs, CountStage, CountTie, CubeCount, CubeId, CubeVotes } from './types.ts';

/** One vote in micro-votes. Every ballot starts at this weight. */
export const COUNT_UNIT = 1_000_000;

/**
 * Exact floor(a / b) for whole numbers below 2^53, with b at least 1. The float quotient is checked
 * and moved at most 4 steps each way, so the answer never rests on rounding.
 */
export function floorDiv(a: number, b: number): number {
  let q = Math.floor(a / b);
  for (let i = 0; i < 4 && q * b > a; i += 1) q -= 1;
  for (let i = 0; i < 4 && (q + 1) * b <= a; i += 1) q += 1;
  return q;
}

const HOPEFUL = 0;
const ELECTED = 1;
const EXCLUDED = 2;

/** The count as it runs. Cubes are indexes in offer order. Internal; never returned. */
type CountState = {
  cubes: readonly CubeId[];
  marks: readonly number[];
  /** Draw numbers; a new array, never the input's, once a flip elects a Cube or moves its surplus out of draw order. */
  draws: readonly number[];
  family: readonly number[] | null;
  /** The draw turned the other way at one stage: there, this Cube (an index) goes out, is elected or moves its surplus. Null for none. */
  flip: { stage: number; cube: number } | null;
  seats: number;
  quota: number;
  /** Each ballot's Cubes, best first. */
  ballots: number[][];
  /** Micro-votes each ballot carries now. */
  weight: number[];
  /** Where each ballot sits in its ranking; -1 once it is exhausted. */
  at: number[];
  /** HOPEFUL, ELECTED or EXCLUDED per Cube. */
  status: number[];
  /** What a Cube kept once its surplus moved; -1 before that. */
  keeps: number[];
  exhausted: number;
  elected: number[];
  excluded: number[];
  /** Every Cube's votes at each stage so far, earliest first. */
  history: number[][];
};

/**
 * Which Cubes run, with every stage of the count. With `family` null any lineup can win; with a
 * family the count is held to those lineups. Never throws; inputs are left as they are.
 */
export function countCubes(args: CountArgs): CubeCount {
  const index = new Map<CubeId, number>();
  for (let c = 0; c < args.cubes.length; c += 1) if (!index.has(args.cubes[c])) index.set(args.cubes[c], c);
  const ballots = readBallots(args.rankings, index);
  const state: CountState = {
    cubes: args.cubes,
    marks: args.marks,
    draws: args.draws,
    family: args.family,
    flip: readFlip(args, index),
    seats: args.seats,
    // Step 2: the quota. No tables means nothing can be elected; the quota is then 1.
    quota: args.seats >= 1 ? Math.max(1, floorDiv(ballots.length * COUNT_UNIT, args.seats)) : 1,
    ballots,
    weight: ballots.map(() => COUNT_UNIT),
    at: ballots.map(() => 0),
    status: args.cubes.map(() => HOPEFUL),
    keeps: args.cubes.map(() => -1),
    exhausted: 0,
    elected: [],
    excluded: [],
    history: [],
  };
  const stages: CountStage[] = [];

  // Step 3: presets first, in preset order. A repeat, a Cube not on offer, or one past the tables is skipped.
  for (const id of args.presets) {
    const c = index.get(id);
    if (c !== undefined && state.status[c] === HOPEFUL && state.elected.length < state.seats) elect(state, c);
  }
  if (state.elected.length > 0) {
    const now = votesNow(state);
    state.history.push(now);
    stages.push({ totals: shown(state, now), exhausted: state.exhausted, action: { kind: 'preset', cubes: names(state, state.elected) } });
  }

  // Step 6: at most 4 * C + 4 stages in all (section 21). Each stage records the votes, then acts once.
  // s is the index the stage takes in `stages`.
  const maxStages = 4 * state.cubes.length + 4;
  for (let s = stages.length; s < maxStages && state.elected.length < state.seats; s += 1) {
    const now = votesNow(state);
    state.history.push(now);
    const totals = shown(state, now);
    const lost = state.exhausted;
    const action = act(state, now, s);
    stages.push({ totals, exhausted: lost, action });
    if (action.kind === 'fill') break;
  }

  // Step 9: runners-up are the Cubes still hopeful, strongest first, then the excluded, last out first.
  const still = hopefulByStrength(state, votesNow(state));
  return {
    seats: args.seats,
    quota: state.quota,
    valid: ballots.length,
    elected: names(state, state.elected),
    excluded: names(state, state.excluded),
    runnersUp: names(state, [...still, ...[...state.excluded].reverse()]),
    stages,
  };
}

/** The flip as a Cube index, or null: none given, a family given, or a Cube not on offer. */
function readFlip(args: CountArgs, index: ReadonlyMap<CubeId, number>): { stage: number; cube: number } | null {
  const flip = args.flip;
  if (flip === undefined || flip === null || args.family !== null) return null;
  const cube = index.get(flip.cube);
  return cube === undefined ? null : { stage: flip.stage, cube };
}

/** Step 1: each ranking as Cube indexes, best first. Ids not on offer and repeats are dropped; an empty ranking casts no ballot. */
function readBallots(rankings: readonly (readonly CubeId[])[], index: ReadonlyMap<CubeId, number>): number[][] {
  const ballots: number[][] = [];
  for (const ranking of rankings) {
    const list: number[] = [];
    for (const id of ranking) {
      const c = index.get(id);
      if (c !== undefined && !list.includes(c)) list.push(c);
    }
    if (list.length > 0) ballots.push(list);
  }
  return ballots;
}

/** One stage's action: the first of fill, avoids, elect, surplus and exclude that applies (step 6). stage is its index. */
function act(state: CountState, now: readonly number[], stage: number): CountAction {
  const hopeful = hopefulByStrength(state, now);
  if (state.elected.length + hopeful.length <= state.seats) {
    for (const c of hopeful) elect(state, c);
    return { kind: 'fill', cubes: names(state, hopeful) };
  }
  const live = liveLineups(state);
  if (live !== null) {
    // A hopeful Cube that no live lineup holds can never run with the Cubes elected so far.
    const dead = hopeful.filter((c) => !live.some((mask) => (mask & (1 << c)) !== 0));
    if (dead.length > 0) {
      const weakest = dead[dead.length - 1];
      exclude(state, weakest);
      return { kind: 'exclude', cube: state.cubes[weakest], why: 'avoids', tie: null, kept: [] };
    }
  }
  const reached = hopeful.find((c) => now[c] >= state.quota && now[c] > 0);
  if (reached !== undefined) {
    const first = electedFirst(state, reached, stage);
    elect(state, first);
    return { kind: 'elect', cube: state.cubes[first] };
  }
  const over = strongestOverQuota(state, now);
  if (over >= 0) {
    const first = surplusFirst(state, over, now, stage);
    const total = now[first];
    moveSurplus(state, first, total);
    return { kind: 'surplus', cube: state.cubes[first], surplus: total - state.quota, total };
  }
  return excludeWeakest(state, hopeful, live, now, stage);
}

/**
 * The Cube an election stage elects: the strongest at the quota, or at the flip's stage the flip's Cube
 * when it is hopeful and only the draw set it apart from that one (`drawnWith`). That Cube then takes the
 * draw place just ahead of the other (`placeAhead`), so its surplus moves before the other's.
 */
function electedFirst(state: CountState, reached: number, stage: number): number {
  const flip = state.flip;
  if (flip === null || flip.stage !== stage || flip.cube === reached || state.status[flip.cube] !== HOPEFUL) return reached;
  return drawnWith(state, flip.cube, reached) ? placeAhead(state, flip.cube, reached) : reached;
}

/**
 * The Cube whose surplus a surplus stage moves: the strongest elected Cube over the quota whose surplus
 * has not moved, or at the flip's stage the flip's Cube when it is such a Cube too and only the draw set
 * it apart from that one (`drawnWith`). That Cube then takes the draw place just ahead of the other
 * (`placeAhead`), as at an election.
 */
function surplusFirst(state: CountState, over: number, now: readonly number[], stage: number): number {
  const flip = state.flip;
  if (flip === null || flip.stage !== stage || flip.cube === over || state.status[flip.cube] !== ELECTED) return over;
  if (state.keeps[flip.cube] >= 0 || now[flip.cube] <= state.quota) return over;
  return drawnWith(state, flip.cube, over) ? placeAhead(state, flip.cube, over) : over;
}

/**
 * One draw turned at an election or a surplus: Cube a takes the draw place just ahead of Cube b for the
 * rest of the count, as if its draw number were b's less one half. So a is now stronger than b and than
 * every Cube b was stronger than on the draw, and every other pair keeps its draw order; among level
 * Cubes, surpluses still move in election order. The count's input is not changed. Returns a.
 */
function placeAhead(state: CountState, a: number, b: number): number {
  const place = state.draws[b] - 0.5;
  state.draws = state.draws.map((draw, c) => (c === a ? place : draw));
  return a;
}

/**
 * Exclude the weakest hopeful Cube that some live lineup leaves out. The weaker Cubes skipped on the way
 * are kept, weakest first. With no family, or when every live lineup holds every hopeful Cube, the
 * weakest goes and nothing is kept. At the flip's stage, when the flip's Cube is in the pool and only the
 * draw set it apart from the weakest (`drawnWith`), that Cube goes out instead; the tie note stays the same.
 */
function excludeWeakest(
  state: CountState,
  hopeful: readonly number[],
  live: readonly number[] | null,
  now: readonly number[],
  stage: number,
): CountAction {
  let pick = hopeful.length - 1;
  if (live !== null) {
    for (let i = hopeful.length - 1; i >= 0; i -= 1) {
      const bit = 1 << hopeful[i];
      if (live.some((mask) => (mask & bit) === 0)) {
        pick = i;
        break;
      }
    }
  }
  const pool = hopeful.slice(0, pick + 1);
  const kept = hopeful.slice(pick + 1).reverse();
  const tie = tieFor(state, hopeful[pick], pool, now);
  const flip = state.flip;
  const flipped = flip !== null && flip.stage === stage && flip.cube !== hopeful[pick] && pool.includes(flip.cube) && drawnWith(state, flip.cube, hopeful[pick]);
  const loser = flipped ? flip.cube : hopeful[pick];
  exclude(state, loser);
  return { kind: 'exclude', cube: state.cubes[loser], why: 'fewest-votes', tie, kept: names(state, kept) };
}

/**
 * Step 8: the Cubes in the pool on the same votes now as the excluded one, strongest first, and the first
 * rule that set it apart from some of them. Null when no other Cube was level with it.
 */
function tieFor(state: CountState, loser: number, pool: readonly number[], now: readonly number[]): CountTie | null {
  const level = pool.filter((c) => now[c] === now[loser]);
  if (level.length < 2) return null;
  const others = level.filter((c) => c !== loser);
  const cubes = names(state, level);
  if (state.history.some((votes) => others.some((c) => votes[c] !== votes[loser]))) return { cubes, by: 'earlier-count' };
  if (others.some((c) => state.marks[c] !== state.marks[loser])) return { cubes, by: 'avoids' };
  return { cubes, by: 'draw' };
}

/**
 * True when Cubes a and b are level on votes at every stage so far, this one included, and on avoid marks:
 * between them only the draw decides (ENGINE.md section 5, drawn Cubes).
 */
function drawnWith(state: CountState, a: number, b: number): boolean {
  return state.marks[a] === state.marks[b] && state.history.every((votes) => votes[a] === votes[b]);
}

/** The strongest elected Cube over the quota whose surplus has not moved, or -1. */
function strongestOverQuota(state: CountState, now: readonly number[]): number {
  let best = -1;
  for (const c of state.elected) {
    if (state.keeps[c] >= 0 || now[c] <= state.quota) continue;
    if (best < 0 || compare(state, c, best, now) < 0) best = c;
  }
  return best;
}

/**
 * Step 5, negative when Cube a is stronger than Cube b: more votes now, then more at the earliest stage
 * where the two differ, then fewer avoid marks, then the lower draw number, then the smaller id.
 */
function compare(state: CountState, a: number, b: number, now: readonly number[]): number {
  if (now[a] !== now[b]) return now[b] - now[a];
  for (const votes of state.history) if (votes[a] !== votes[b]) return votes[b] - votes[a];
  if (state.marks[a] !== state.marks[b]) return state.marks[a] - state.marks[b];
  if (state.draws[a] !== state.draws[b]) return state.draws[a] - state.draws[b];
  return state.cubes[a] < state.cubes[b] ? -1 : state.cubes[a] > state.cubes[b] ? 1 : 0;
}

/** Hopeful Cubes, strongest first. A new array. */
function hopefulByStrength(state: CountState, now: readonly number[]): number[] {
  const hopeful: number[] = [];
  for (let c = 0; c < state.cubes.length; c += 1) if (state.status[c] === HOPEFUL) hopeful.push(c);
  return hopeful.sort((a, b) => compare(state, a, b, now));
}

/** Family members that hold every elected Cube and no excluded one; null when the count has no family. */
function liveLineups(state: CountState): number[] | null {
  if (state.family === null) return null;
  let electedMask = 0;
  let excludedMask = 0;
  for (const c of state.elected) electedMask |= 1 << c;
  for (const c of state.excluded) excludedMask |= 1 << c;
  return state.family.filter((mask) => (mask & electedMask) === electedMask && (mask & excludedMask) === 0);
}

/** Step 4: each Cube's votes, from the ballots at it, or what it kept once its surplus moved. */
function votesNow(state: CountState): number[] {
  const votes = state.cubes.map(() => 0);
  for (let b = 0; b < state.ballots.length; b += 1) if (state.at[b] >= 0) votes[state.ballots[b][state.at[b]]] += state.weight[b];
  for (let c = 0; c < state.cubes.length; c += 1) if (state.keeps[c] >= 0) votes[c] = state.keeps[c];
  return votes;
}

/** A stage's totals: every Cube not yet excluded, in offer order. */
function shown(state: CountState, now: readonly number[]): CubeVotes[] {
  const totals: CubeVotes[] = [];
  for (let c = 0; c < state.cubes.length; c += 1) if (state.status[c] !== EXCLUDED) totals.push({ cubeId: state.cubes[c], votes: now[c] });
  return totals;
}

function names(state: CountState, list: readonly number[]): CubeId[] {
  return list.map((c) => state.cubes[c]);
}

function elect(state: CountState, c: number): void {
  state.status[c] = ELECTED;
  state.elected.push(c);
}

/** Exclude a Cube. The ballots at it move on. */
function exclude(state: CountState, c: number): void {
  state.status[c] = EXCLUDED;
  state.excluded.push(c);
  for (let b = 0; b < state.ballots.length; b += 1) if (state.at[b] >= 0 && state.ballots[b][state.at[b]] === c) moveOn(state, b);
}

/**
 * Move the surplus of an elected Cube with `total` votes: each ballot at it takes weight * surplus / total,
 * rounded down, and moves on. The Cube keeps the total less the weights that moved.
 */
function moveSurplus(state: CountState, c: number, total: number): void {
  const surplus = total - state.quota;
  let moved = 0;
  for (let b = 0; b < state.ballots.length; b += 1) {
    if (state.at[b] < 0 || state.ballots[b][state.at[b]] !== c) continue;
    state.weight[b] = floorDiv(state.weight[b] * surplus, total);
    moved += state.weight[b];
    moveOn(state, b);
  }
  state.keeps[c] = total - moved;
}

/** Step 7: a ballot moves on to the next Cube in its ranking that is still hopeful. With none left its weight is lost. */
function moveOn(state: CountState, b: number): void {
  const ranking = state.ballots[b];
  for (let p = state.at[b] + 1; p < ranking.length; p += 1) {
    if (state.status[ranking[p]] === HOPEFUL) {
      state.at[b] = p;
      return;
    }
  }
  state.exhausted += state.weight[b];
  state.weight[b] = 0;
  state.at[b] = -1;
}
