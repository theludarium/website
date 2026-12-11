// Standings for the Cube drafts engine: each player's counted rounds, the usual tournament tiebreakers
// as exact fractions, and the order of players in one pod or across a whole event. Pure.
// Spec: docs/drafts/SPEC.md; ENGINE.md sections 17 and 18.
//
// The order is match points, then opponents' match-win percentage (OMW), then game-win percentage
// (GWP), then opponents' game-win percentage (OGW). Every percentage is at least 33 percent and kept as
// an exact fraction, so two equal values always tie. Players level on all four share a place and are
// listed in the seed's lot order, which orders the list and never decides a place.
import { seededOrder } from './random.ts';
import type { Entry, MatchResult, PlayerId, PodStandings, PodState, Seed, StandingRow } from './types.ts';

// ---------- exact fractions ----------

/** A fraction in lowest terms with a denominator above 0. */
type Frac = { n: bigint; d: bigint };

/** The floor on every percentage, and the value with nothing to count. */
const FLOOR: Frac = { n: 33n, d: 100n };
const ZERO: Frac = { n: 0n, d: 1n };
/** The hard bound on Euclid's loop (section 21). */
const GCD_STEPS = 200;

/** Greatest common divisor; 1 for gcd(0, 0). */
function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  // Every call in this file has one argument no bigger than one player's own denominator (100, or 3
  // times their entries or games) or a count of opponents. Euclid needs about 1.44 steps per bit of
  // the smaller argument, so a call ends in a few dozen steps, far inside the bound.
  for (let step = 0; step < GCD_STEPS && y !== 0n; step += 1) {
    const rest = x % y;
    x = y;
    y = rest;
  }
  // A loop cut short may leave a number that does not divide both. Dividing by 1 keeps any value exact.
  return y !== 0n || x === 0n ? 1n : x;
}

/** n / d in lowest terms; d is above 0. */
function frac(n: bigint, d: bigint): Frac {
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

/** Below 0, 0 or above 0 as x is below, equal to or above y. Cross-multiplied, so exact. */
function compare(x: Frac, y: Frac): number {
  const left = x.n * y.d;
  const right = y.n * x.d;
  return left < right ? -1 : left > right ? 1 : 0;
}

const floored = (x: Frac): Frac => (compare(x, FLOOR) < 0 ? FLOOR : x);

/**
 * x + y in lowest terms, by Knuth's method for adding fractions. Each gcd takes one argument no bigger
 * than y's denominator, so a long sum never makes the reduction slow.
 */
function add(x: Frac, y: Frac): Frac {
  const g = gcd(x.d, y.d);
  if (g === 1n) return { n: x.n * y.d + y.n * x.d, d: x.d * y.d };
  const t = x.n * (y.d / g) + y.n * (x.d / g);
  const h = gcd(t, g);
  return { n: t / h, d: (x.d / g) * (y.d / h) };
}

/** The mean in lowest terms; 33/100 when there is nothing to average. */
function mean(values: readonly Frac[]): Frac {
  if (values.length === 0) return FLOOR;
  let sum = ZERO;
  for (const value of values) sum = add(sum, value);
  // sum is in lowest terms, so dividing by the count needs only the count's common part with sum.n.
  const count = BigInt(values.length);
  const g = gcd(sum.n, count);
  return { n: sum.n / g, d: sum.d * (count / g) };
}

/** Rounded half up to 4 places, in whole numbers until the last step: 133/300 is 0.4433, 11/32 is 0.3438. */
const rounded = (x: Frac): number => Number((x.n * 20000n + x.d) / (2n * x.d)) / 10000;

const written = (x: Frac): string => `${x.n}/${x.d}`;

// ---------- entries ----------

const BYE: Entry = { opp: null, points: 3, won: 2, lost: 0, drawn: 0, kind: 'bye' };
const MISSED: Entry = { opp: null, points: 0, won: 0, lost: 2, drawn: 0, kind: 'missed' };

/**
 * One side of a match result: 3 points for a win, 1 for a draw, 0 for a loss or a double loss, with
 * games from the result. A bare result counts 2-0 for a win, 1-1 for a draw and 0-2 for the rest.
 */
export function entryFor(result: MatchResult, side: 'a' | 'b', opp: PlayerId): Entry {
  const points = result.winner === side ? 3 : result.winner === 'draw' ? 1 : 0;
  const games = result.games;
  if (games) {
    const other = side === 'a' ? 'b' : 'a';
    return { opp, points, won: games[side], lost: games[other], drawn: games.drawn, kind: 'match' };
  }
  if (points === 3) return { opp, points, won: 2, lost: 0, drawn: 0, kind: 'match' };
  if (points === 1) return { opp, points, won: 1, lost: 1, drawn: 0, kind: 'match' };
  return { opp, points, won: 0, lost: 2, drawn: 0, kind: 'match' };
}

/**
 * Every counted round of every player in rounds 1 to upto (default: all), by player in seat order.
 * Per round a player gets at most one entry: the bye (3 points, 2-0), one side of a match with a
 * result, or a missed round (0 points, 0-2). A match with no result gives nothing. Every player of the
 * pod has a list, empty when nothing counts yet.
 */
export function podEntries(state: PodState, upto: number = Number.POSITIVE_INFINITY): Map<PlayerId, Entry[]> {
  const out = new Map<PlayerId, Entry[]>();
  for (const player of state.players) out.set(player.id, []);
  for (const round of state.rounds) {
    if (!(round.number <= upto)) continue;
    // Who already has this round settled. A player in a match is never also counted as missing it.
    const placed = new Set<PlayerId>();
    for (const match of round.matches) {
      if (match.b === null) {
        give(out, placed, match.a, { ...BYE });
      } else if (match.result) {
        give(out, placed, match.a, entryFor(match.result, 'a', match.b));
        give(out, placed, match.b, entryFor(match.result, 'b', match.a));
      } else {
        placed.add(match.a);
        placed.add(match.b);
      }
    }
    for (const player of state.players) {
      if (player.missed.includes(round.number)) give(out, placed, player.id, { ...MISSED });
    }
  }
  return out;
}

/** Adds one entry for a player not yet placed this round. */
function give(out: Map<PlayerId, Entry[]>, placed: Set<PlayerId>, id: PlayerId, entry: Entry): void {
  if (placed.has(id)) return;
  placed.add(id);
  const list = out.get(id);
  if (list) list.push(entry);
  else out.set(id, [entry]);
}

// ---------- ranking ----------

/** One player's totals and exact percentages. */
type Totals = {
  points: number;
  wins: number;
  losses: number;
  draws: number;
  byes: number;
  missed: number;
  games: { won: number; lost: number; drawn: number };
  /** The opponent of each match entry, once per meeting. */
  opps: PlayerId[];
  mwp: Frac;
  gwp: Frac;
  omw: Frac;
  ogw: Frac;
};

/** A count read from an entry: a whole number of at least 0, else 0, so odd data can never throw. */
const whole = (x: number): number => (Number.isSafeInteger(x) && x > 0 ? x : 0);

/** Totals and own percentages from one player's entries. OMW and OGW wait for everyone's own numbers. */
function totalsOf(list: readonly Entry[]): Totals {
  const t: Totals = {
    points: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    byes: 0,
    missed: 0,
    games: { won: 0, lost: 0, drawn: 0 },
    opps: [],
    mwp: FLOOR,
    gwp: FLOOR,
    omw: FLOOR,
    ogw: FLOOR,
  };
  for (const entry of list) {
    const points = whole(entry.points);
    t.points += points;
    // A bye is a win; a missed round or a double loss is a loss.
    if (points === 3) t.wins += 1;
    else if (points === 1) t.draws += 1;
    else if (points === 0) t.losses += 1;
    if (entry.kind === 'bye') t.byes += 1;
    else if (entry.kind === 'missed') t.missed += 1;
    else if (entry.kind === 'match' && typeof entry.opp === 'string') t.opps.push(entry.opp);
    t.games.won += whole(entry.won);
    t.games.lost += whole(entry.lost);
    t.games.drawn += whole(entry.drawn);
  }
  const played = t.games.won + t.games.lost + t.games.drawn;
  if (list.length > 0) t.mwp = floored(frac(BigInt(t.points), BigInt(3 * list.length)));
  if (played > 0) t.gwp = floored(frac(BigInt(3 * t.games.won + t.games.drawn), BigInt(3 * played)));
  return t;
}

/** Below 0 when x goes above y: more points, then higher OMW, GWP and OGW. 0 when level on all four. */
const ahead = (x: Totals, y: Totals): number =>
  y.points - x.points || compare(y.omw, x.omw) || compare(y.gwp, x.gwp) || compare(y.ogw, x.ogw);

/**
 * Rows for players from their entries, best first. OMW and OGW average each opponent's own MWP and GWP
 * over the player's match entries (a twice-met opponent counts twice; byes and missed rounds are left
 * out); an opponent with no entries here counts as 33/100. Players level on points, OMW, GWP and OGW
 * share a place and are listed in seededOrder(lotSeed, 'lot', ids) order. dropped marks rows only.
 */
export function rankEntries(entries: ReadonlyMap<PlayerId, Entry[]>, lotSeed: Seed, dropped: ReadonlySet<PlayerId>): StandingRow[] {
  const totals = new Map<PlayerId, Totals>();
  for (const [id, list] of entries) totals.set(id, totalsOf(list));
  for (const t of totals.values()) {
    const mwps: Frac[] = [];
    const gwps: Frac[] = [];
    for (const opp of t.opps) {
      const theirs = totals.get(opp);
      mwps.push(theirs ? theirs.mwp : FLOOR);
      gwps.push(theirs ? theirs.gwp : FLOOR);
    }
    t.omw = mean(mwps);
    t.ogw = mean(gwps);
  }
  const lot = new Map<PlayerId, number>();
  seededOrder(lotSeed, 'lot', [...totals.keys()]).forEach((id, i) => lot.set(id, i));
  const ids = [...totals.keys()].sort((x, y) => ahead(totals.get(x)!, totals.get(y)!) || lot.get(x)! - lot.get(y)!);
  const rows: StandingRow[] = [];
  for (const id of ids) {
    const t = totals.get(id)!;
    const before = rows.length > 0 ? rows[rows.length - 1] : null;
    rows.push({
      player: id,
      place: before !== null && ahead(totals.get(before.player)!, t) === 0 ? before.place : rows.length + 1,
      points: t.points,
      wins: t.wins,
      losses: t.losses,
      draws: t.draws,
      byes: t.byes,
      missed: t.missed,
      games: { won: t.games.won, lost: t.games.lost, drawn: t.games.drawn },
      mwp: rounded(t.mwp),
      omw: rounded(t.omw),
      gwp: rounded(t.gwp),
      ogw: rounded(t.ogw),
      exact: { mwp: written(t.mwp), omw: written(t.omw), gwp: written(t.gwp), ogw: written(t.ogw) },
      dropped: dropped.has(id),
    });
  }
  return rows;
}

/**
 * Pod standings after rounds 1 to upto (default: all), with the pod seed for the lot. A player who
 * dropped and has no entries in those rounds leaves the rows and is listed in didNotPlay, in seat
 * order. Every other player has a row, marked dropped when they dropped.
 */
export function podStandings(state: PodState, upto: number = Number.POSITIVE_INFINITY): PodStandings {
  const entries = podEntries(state, upto);
  const dropped = new Set<PlayerId>();
  const didNotPlay: PlayerId[] = [];
  for (const player of state.players) {
    if (player.droppedAfter === null) continue;
    dropped.add(player.id);
    if ((entries.get(player.id) ?? []).length === 0) {
      entries.delete(player.id);
      didNotPlay.push(player.id);
    }
  }
  return { rows: rankEntries(entries, state.seed, dropped), didNotPlay };
}

/**
 * Event standings: every counted round of every pod (pods in flight order) added up per player, then
 * ranked as in a pod with eventSeed for the lot, so opponent numbers use each opponent's event totals.
 * Players with no entries anywhere are left out. A player is marked dropped when they dropped in the
 * last pod they appear in.
 */
export function eventStandings(pods: readonly PodState[], eventSeed: Seed): StandingRow[] {
  const all = new Map<PlayerId, Entry[]>();
  const dropped = new Set<PlayerId>();
  for (const pod of pods) {
    for (const [id, list] of podEntries(pod)) {
      // Each podEntries call makes new lists, so adding to the first one changes nothing of the input.
      const into = all.get(id);
      if (!into) all.set(id, list);
      else for (const entry of list) into.push(entry);
    }
    // Pods come in flight order, so the last pod a player appears in sets their mark.
    for (const player of pod.players) {
      if (player.droppedAfter === null) dropped.delete(player.id);
      else dropped.add(player.id);
    }
  }
  const counted = new Map<PlayerId, Entry[]>();
  for (const [id, list] of all) if (list.length > 0) counted.set(id, list);
  return rankEntries(counted, eventSeed, dropped);
}
