// Tests for src/lib/drafts/standings.ts: entryFor points and bare results; podEntries (byes, missed
// rounds, matches with no result that give nothing, upto, at most one entry a round); the floors of
// 33/100; OMW and OGW that leave byes and missed rounds out and count a twice-met opponent twice; exact
// fractions in lowest terms; order, shared places and lot order; rows rounded half up to 4 places with
// the exact text; didNotPlay; the P1 to P7 tables of ENGINE.md section 22.5 from pod states built by
// hand from their round lists; eventStandings for P8 and the dropped rule of section 18; and seeded
// random pods and events checked against a plain reference. Nothing here reads the clock.
// Spec: docs/drafts/ENGINE.md sections 17, 18 and 22.5.
// Run: node --test tests/drafts/standings.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seeded, seededOrder } from '../../src/lib/drafts/random.ts';
import * as standings from '../../src/lib/drafts/standings.ts';
import { entryFor, eventStandings, podEntries, podStandings, rankEntries } from '../../src/lib/drafts/standings.ts';
import type {
  Entry,
  EntryForFn,
  EventStandingsFn,
  Match,
  MatchResult,
  PodEntriesFn,
  PodPlayer,
  PodStandingsFn,
  PodState,
  RankEntriesFn,
  Round,
  SeededRandom,
  StandingRow,
} from '../../src/lib/drafts/types.ts';

// ---------- pods built by hand ----------

/** Freezes a value and everything inside it, so any change to it throws. */
function frozen<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const inner of Object.values(value as object)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

/** Points before a round, as the round lists print them in brackets. */
type Before = [player: string, points: number][];
type Built = { state: PodState; before: Before[] };

const MATCH_TEXT = /^(\w+)(?: \((\d+)\))? v (\w+)(?: \((\d+)\))? (\d-\d(?:-\d)?|win|id|open)$/;

/** A result from what the first player of a match reports, their own games first. */
function resultOf(told: string): MatchResult | null {
  if (told === 'open') return null;
  if (told === 'win') return { winner: 'a', games: null };
  if (told === 'id') return { winner: 'draw', games: { a: 0, b: 0, drawn: 3 }, how: 'intentional-draw' };
  const [won, lost, drawn = 0] = told.split('-').map(Number);
  return { winner: won > lost ? 'a' : won < lost ? 'b' : 'draw', games: { a: won, b: lost, drawn } };
}

/**
 * One round as the section 22.5 round lists tell it, matches split by ", ": "Fen (3) v Heath (1) 2-0"
 * is reported by Fen from their side, with points before the round in brackets; "win" is a bare win for
 * the first player, "id" an intentional draw (0-0-3), "open" a match with no result, and "bye Glen" the
 * bye. Tables are numbered in the order given and the bye sits last.
 */
function roundOf(number: number, line: string): { round: Round; before: Before } {
  const matches: Match[] = [];
  const before: Before = [];
  for (const text of line.split(', ')) {
    if (text.startsWith('bye ')) {
      matches.push({ table: null, a: text.slice(4), b: null, result: { winner: 'a', games: { a: 2, b: 0, drawn: 0 } }, reportedBy: null, dispute: null });
      continue;
    }
    const read = MATCH_TEXT.exec(text);
    assert.ok(read, `cannot read the match "${text}"`);
    const [, a, aBefore, b, bBefore, told] = read;
    if (aBefore !== undefined) before.push([a, Number(aBefore)]);
    if (bBefore !== undefined) before.push([b, Number(bBefore)]);
    const result = resultOf(told);
    const table = matches.filter((m) => m.b !== null).length + 1;
    matches.push({ table, a, b, result, reportedBy: result ? a : null, dispute: null });
  }
  matches.sort((x, y) => Number(x.b === null) - Number(y.b === null));
  return { round: { number, matches, stale: false, repairs: 0, notes: [] }, before };
}

/** A pod from its seed, its players in seat order, its round lists, and changes to players (drops, missed rounds). */
function podOf(seed: number, seats: string, rounds: string[], changes: Record<string, Partial<PodPlayer>> = {}): Built {
  const players = seats.split(' ').map((id, i): PodPlayer => ({ id, seat: i + 1, missed: [], droppedAfter: null, ...changes[id] }));
  const read = rounds.map((line, i) => roundOf(i + 1, line));
  const state: PodState = { seed, plannedRounds: Math.max(1, rounds.length), players, rounds: read.map((x) => x.round), finished: true };
  return { state: frozen(state), before: read.map((x) => x.before) };
}

/** A match entry, for entries built by hand. */
const vs = (opp: string, points: number, won: number, lost: number, drawn = 0): Entry => ({ opp, points, won, lost, drawn, kind: 'match' });
const byeEntry = (): Entry => ({ opp: null, points: 3, won: 2, lost: 0, drawn: 0, kind: 'bye' });
const missedEntry = (): Entry => ({ opp: null, points: 0, won: 0, lost: 2, drawn: 0, kind: 'missed' });

/** A row by player, failing the test when it is missing. */
function rowOf(rows: readonly StandingRow[], player: string): StandingRow {
  const row = rows.find((x) => x.player === player);
  assert.ok(row, `no row for ${player}`);
  return row;
}

/** n/d rounded half up to 4 places, by the remainder, apart from the module's own formula. */
function roundHalfUp(exact: string): number {
  const [n, d] = exact.split('/').map(BigInt);
  const scaled = n * 10000n;
  const rest = scaled % d;
  return Number(2n * rest >= d ? scaled / d + 1n : scaled / d) / 10000;
}

/**
 * Checks rows against a standings table as section 22.5 prints it, column by column. Percentages are
 * printed times 100, so "44.33" is the row value 0.4433. In a pod table a player's notes give their
 * byes, the rounds they missed and their drop, and must match the pod state too. The event table (P8,
 * with no state) prints no notes.
 */
function checkTable(label: string, rows: readonly StandingRow[], table: string, state: PodState | null): void {
  const lines = table
    .trim()
    .split('\n')
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
  const [head, ...body] = lines;
  assert.equal(rows.length, body.length, `${label}: row count`);
  body.forEach((cells, i) => {
    const row = rows[i];
    const at = `${label} line ${i + 1}`;
    const cell = (name: string): string | null => (head.includes(name) ? cells[head.indexOf(name)] : null);
    const player = /^(\w+)(?: \((.*)\))?$/.exec(cell('Player') ?? '');
    assert.ok(player, `${at}: cannot read the player`);
    let byes = 0;
    let missed: number[] = [];
    let droppedAfter: number | null = null;
    for (const note of player[2] ? player[2].split(', ') : []) {
      const bye = /^(\d+) bye$/.exec(note);
      const miss = /^missed ([\d,]+)$/.exec(note);
      const drop = /^dropped after (\d+)$/.exec(note);
      if (bye) byes = Number(bye[1]);
      else if (miss) missed = miss[1].split(',').map(Number);
      else if (drop) droppedAfter = Number(drop[1]);
      else assert.fail(`${at}: cannot read the note "${note}"`);
    }
    assert.equal(row.player, player[1], at);
    assert.equal(row.place, Number(cell('Place')), `${at} place`);
    assert.equal(row.points, Number(cell('Pts')), `${at} points`);
    assert.equal(`${row.wins}-${row.losses}-${row.draws}`, cell('W-L-D'), `${at} record`);
    if (state) assert.deepEqual([row.byes, row.missed, row.dropped], [byes, missed.length, droppedAfter !== null], `${at} notes`);
    const games = cell('Games');
    if (games !== null) assert.equal(`${row.games.won}-${row.games.lost}-${row.games.drawn}`, games, `${at} games`);
    for (const [name, value] of [['MWP', row.mwp], ['OMW', row.omw], ['GWP', row.gwp], ['OGW', row.ogw]] as const) {
      assert.equal(value, Number(cell(name)!.replace('.', '')) / 10000, `${at} ${name}`);
    }
    const exactOmw = cell('Exact OMW');
    if (exactOmw !== null) assert.equal(row.exact.omw, exactOmw, `${at} exact OMW`);
    if (state) {
      const seat = state.players.find((p) => p.id === row.player);
      assert.ok(seat, `${at}: not in the pod`);
      assert.deepEqual([seat.missed, seat.droppedAfter], [missed, droppedAfter], `${at}: the pod state disagrees with the notes`);
    }
  });
}

// ---------- a plain reference for the random checks ----------

/** A fraction as [numerator, denominator] in lowest terms. */
type Q = [bigint, bigint];
const FLOOR_Q: Q = [33n, 100n];

function gcdOf(a: bigint, b: bigint): bigint {
  for (let i = 0; i < 100_000 && b !== 0n; i += 1) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
}

function lowest(n: bigint, d: bigint): Q {
  const g = gcdOf(n, d);
  return [n / g, d / g];
}

function qCompare(x: Q, y: Q): number {
  const left = x[0] * y[1];
  const right = y[0] * x[1];
  return left < right ? -1 : left > right ? 1 : 0;
}

const atLeastFloor = (x: Q): Q => (qCompare(x, FLOOR_Q) < 0 ? FLOOR_Q : x);
const qText = (x: Q): string => `${x[0]}/${x[1]}`;

/** One denominator for everything, reduced once at the end. */
function plainMean(values: readonly Q[]): Q {
  if (values.length === 0) return FLOOR_Q;
  let n = 0n;
  let d = 1n;
  for (const [a, b] of values) {
    n = n * b + a * d;
    d *= b;
  }
  return lowest(n, d * BigInt(values.length));
}

type Plain = {
  points: number;
  wins: number;
  losses: number;
  draws: number;
  byes: number;
  missed: number;
  rounds: number;
  won: number;
  lost: number;
  drawn: number;
  opps: string[];
  mwp: Q;
  gwp: Q;
  omw: Q;
  ogw: Q;
};

/**
 * Every player's record read straight from the pods, the way section 17 words it, without podEntries:
 * a bye is a 2-0 win, a match counts once it has a result, and a missed round is a 0-2 loss for a player
 * with no match that round.
 */
function plainRecords(pods: readonly PodState[]): Map<string, Plain> {
  const out = new Map<string, Plain>();
  const of = (id: string): Plain => {
    let p = out.get(id);
    if (!p) {
      p = { points: 0, wins: 0, losses: 0, draws: 0, byes: 0, missed: 0, rounds: 0, won: 0, lost: 0, drawn: 0, opps: [], mwp: FLOOR_Q, gwp: FLOOR_Q, omw: FLOOR_Q, ogw: FLOOR_Q };
      out.set(id, p);
    }
    return p;
  };
  const count = (p: Plain, points: number, won: number, lost: number, drawn: number) => {
    p.points += points;
    p.rounds += 1;
    if (points === 3) p.wins += 1;
    if (points === 1) p.draws += 1;
    if (points === 0) p.losses += 1;
    p.won += won;
    p.lost += lost;
    p.drawn += drawn;
  };
  for (const pod of pods) {
    for (const player of pod.players) of(player.id);
    for (const round of pod.rounds) {
      const inMatch = new Set<string>();
      for (const m of round.matches) {
        inMatch.add(m.a);
        if (m.b === null) {
          of(m.a).byes += 1;
          count(of(m.a), 3, 2, 0, 0);
          continue;
        }
        inMatch.add(m.b);
        const result = m.result;
        if (!result) continue;
        for (const [id, side, opp] of [[m.a, 'a', m.b], [m.b, 'b', m.a]] as const) {
          const points = result.winner === side ? 3 : result.winner === 'draw' ? 1 : 0;
          const g = result.games;
          const bare = points === 3 ? [2, 0, 0] : points === 1 ? [1, 1, 0] : [0, 2, 0];
          const [won, lost, drawn] = g ? [side === 'a' ? g.a : g.b, side === 'a' ? g.b : g.a, g.drawn] : bare;
          count(of(id), points, won, lost, drawn);
          of(id).opps.push(opp);
        }
      }
      for (const player of pod.players) {
        if (player.missed.includes(round.number) && !inMatch.has(player.id)) {
          of(player.id).missed += 1;
          count(of(player.id), 0, 0, 2, 0);
        }
      }
    }
  }
  for (const p of out.values()) {
    if (p.rounds > 0) p.mwp = atLeastFloor(lowest(BigInt(p.points), BigInt(3 * p.rounds)));
    const games = p.won + p.lost + p.drawn;
    if (games > 0) p.gwp = atLeastFloor(lowest(BigInt(3 * p.won + p.drawn), BigInt(3 * games)));
  }
  for (const p of out.values()) {
    p.omw = plainMean(p.opps.map((id) => out.get(id)!.mwp));
    p.ogw = plainMean(p.opps.map((id) => out.get(id)!.gwp));
  }
  return out;
}

/** Checks rows against the plain records: every field, the order of section 17, shared places and the lot. */
function checkRows(label: string, rows: readonly StandingRow[], plain: Map<string, Plain>, lotSeed: number, dropped: (id: string) => boolean): void {
  assert.deepEqual(rows.map((row) => row.player).sort(), [...plain.keys()].sort(), `${label}: who has a row`);
  const lot = seededOrder(lotSeed, 'lot', [...plain.keys()]);
  const ahead = (x: Plain, y: Plain) => y.points - x.points || qCompare(y.omw, x.omw) || qCompare(y.gwp, x.gwp) || qCompare(y.ogw, x.ogw);
  rows.forEach((row, i) => {
    const p = plain.get(row.player)!;
    const at = `${label}: ${row.player}`;
    assert.deepEqual([row.points, row.wins, row.losses, row.draws, row.byes, row.missed], [p.points, p.wins, p.losses, p.draws, p.byes, p.missed], at);
    assert.deepEqual(row.games, { won: p.won, lost: p.lost, drawn: p.drawn }, at);
    assert.deepEqual(row.exact, { mwp: qText(p.mwp), omw: qText(p.omw), gwp: qText(p.gwp), ogw: qText(p.ogw) }, at);
    for (const key of ['mwp', 'omw', 'gwp', 'ogw'] as const) assert.equal(row[key], roundHalfUp(row.exact[key]), `${at} ${key}`);
    assert.equal(row.dropped, dropped(row.player), `${at} dropped`);
    if (i === 0) {
      assert.equal(row.place, 1, at);
      return;
    }
    const before = rows[i - 1];
    const order = ahead(plain.get(before.player)!, p);
    assert.ok(order <= 0, `${at} is out of order`);
    if (order === 0) {
      assert.equal(row.place, before.place, `${at} shares the place`);
      assert.ok(lot.indexOf(before.player) < lot.indexOf(row.player), `${at} follows the lot`);
    } else {
      assert.equal(row.place, i + 1, `${at} place`);
    }
  });
}

const HANDLES = ['Ash', 'Bay', 'Cove', 'Dell', 'Elm', 'Fen', 'Glen', 'Heath', 'Ivy', 'Jay', 'Kit', 'Lark', 'Moss', 'Nell'];

/** Results a pod can hold, seen from side a. */
const RESULTS: MatchResult[] = frozen([
  { winner: 'a', games: { a: 2, b: 0, drawn: 0 } },
  { winner: 'a', games: { a: 2, b: 1, drawn: 0 } },
  { winner: 'b', games: { a: 1, b: 2, drawn: 0 } },
  { winner: 'b', games: { a: 0, b: 2, drawn: 0 } },
  { winner: 'a', games: { a: 2, b: 0, drawn: 1 } },
  { winner: 'draw', games: { a: 1, b: 1, drawn: 1 } },
  { winner: 'draw', games: { a: 0, b: 0, drawn: 1 } },
  { winner: 'draw', games: { a: 0, b: 0, drawn: 3 }, how: 'intentional-draw' },
  { winner: 'a', games: null },
  { winner: 'b', games: null },
  { winner: 'draw', games: null },
  { winner: 'neither', games: null },
  { winner: 'b', games: { a: 1, b: 2, drawn: 0 }, how: 'conceded' },
  { winner: 'a', games: null, how: 'dropped' },
]);

function shuffled<T>(r: SeededRandom, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = r.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * A random pod in the shapes pod.ts makes: players drop between rounds and keep their earlier rounds,
 * some miss a round, the rest pair up with a bye when odd, and the latest round may hold matches with no
 * result yet. Pairings are random, not Swiss: standings read any pairing.
 */
function randomPod(r: SeededRandom, ids: readonly string[]): PodState {
  const players: PodPlayer[] = ids.map((id, i) => ({ id, seat: i + 1, missed: [], droppedAfter: null }));
  const count = r.int(0, 5);
  const rounds: Round[] = [];
  for (let number = 1; number <= count; number += 1) {
    const playing: string[] = [];
    for (const p of players) {
      if (p.droppedAfter !== null) continue;
      if (r.next() < 0.08) p.droppedAfter = number - 1;
      else if (r.next() < 0.1) p.missed.push(number);
      else playing.push(p.id);
    }
    const order = shuffled(r, playing);
    const matches: Match[] = [];
    for (let i = 0; i + 1 < order.length; i += 2) {
      const result = number === count && r.next() < 0.25 ? null : r.pick(RESULTS);
      matches.push({ table: matches.length + 1, a: order[i], b: order[i + 1], result, reportedBy: result ? 'host' : null, dispute: null });
    }
    if (order.length % 2 === 1) {
      matches.push({ table: null, a: order[order.length - 1], b: null, result: { winner: 'a', games: { a: 2, b: 0, drawn: 0 } }, reportedBy: null, dispute: null });
    }
    rounds.push({ number, matches, stale: false, repairs: 0, notes: [] });
  }
  for (const p of players) if (p.droppedAfter === null && r.next() < 0.05) p.droppedAfter = count;
  return frozen({ seed: r.int(0, 4_294_967_295), plannedRounds: Math.max(1, count), players, rounds, finished: false });
}

// ---------- the pods of ENGINE.md section 22.5 ----------

type Fixture = { name: string; pod: Built; lot: string; table: string };

const P1: Fixture = {
  name: 'P1',
  pod: podOf(2026, 'Ash Bay Cove Dell Elm Fen Glen Heath', [
    'Ash v Elm 2-0, Bay v Fen 0-2, Cove v Glen 2-0, Dell v Heath 1-1-1',
    'Fen (3) v Heath (1) 2-0, Cove (3) v Ash (3) 1-2, Dell (1) v Bay (0) 2-1, Elm (0) v Glen (0) 1-2',
    'Ash (6) v Fen (6) 1-2, Dell (4) v Glen (3) win, Cove (3) v Heath (1) 2-1, Bay (0) v Elm (0) 2-1',
  ]),
  lot: 'Bay Heath Dell Fen Cove Ash Elm Glen',
  table: `
| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| 1 | Fen | 9 | 3-0-0 | 6-1-0 | 100.00 | 44.33 | 85.71 | 44.33 | 133/300 |
| 2 | Dell | 7 | 2-0-1 | 5-2-1 | 77.78 | 33.22 | 66.67 | 34.50 | 299/900 |
| 3 | Ash | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.56 | 62.50 | 60.40 | 599/900 |
| 4 | Cove | 6 | 2-1-0 | 5-3-0 | 66.67 | 44.33 | 62.50 | 42.83 | 133/300 |
| 5 | Bay | 3 | 1-2-0 | 3-5-0 | 33.33 | 70.26 | 37.50 | 61.79 | 1897/2700 |
| 6 | Glen | 3 | 1-2-0 | 2-5-0 | 33.33 | 59.15 | 33.00 | 54.06 | 1597/2700 |
| 7 | Heath | 1 | 0-2-1 | 2-5-1 | 33.00 | 81.48 | 33.00 | 71.63 | 22/27 |
| 8 | Elm | 0 | 0-3-0 | 2-6-0 | 33.00 | 44.44 | 33.00 | 44.33 | 4/9 |`,
};

const P2: Fixture = {
  name: 'P2',
  pod: podOf(77, 'Ash Bay Cove Dell Elm Fen Glen', [
    'Ash v Dell 2-0, Bay v Elm 1-2, Cove v Fen 2-0, bye Glen',
    'Ash (3) v Elm (3) 2-1, Cove (3) v Glen (3) 2-1, Bay (0) v Fen (0) 2-1, bye Dell',
    'Ash (6) v Cove (6) 1-2, Glen (3) v Bay (3) 2-0, Dell (3) v Elm (3) 0-2, bye Fen',
  ]),
  lot: 'Elm Ash Cove Fen Glen Bay Dell',
  table: `
| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| 1 | Cove | 9 | 3-0-0 | 6-2-0 | 100.00 | 55.56 | 75.00 | 58.93 | 5/9 |
| 2 | Glen (1 bye) | 6 | 2-1-0 | 5-2-0 | 66.67 | 66.67 | 71.43 | 56.25 | 2/3 |
| 3 | Ash | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.67 | 62.50 | 56.94 | 2/3 |
| 4 | Elm | 6 | 2-1-0 | 5-3-0 | 66.67 | 44.44 | 62.50 | 44.44 | 4/9 |
| 5 | Fen (1 bye) | 3 | 1-2-0 | 3-4-0 | 33.33 | 66.67 | 42.86 | 56.25 | 2/3 |
| 6 | Dell (1 bye) | 3 | 1-2-0 | 2-4-0 | 33.33 | 66.67 | 33.33 | 62.50 | 2/3 |
| 7 | Bay | 3 | 1-2-0 | 3-5-0 | 33.33 | 55.56 | 37.50 | 58.93 | 5/9 |`,
};

const P3: Fixture = {
  name: 'P3',
  pod: podOf(
    6,
    'Ash Bay Cove Dell Elm Fen',
    [
      'Ash v Dell 1-2, Bay v Elm 2-1, Cove v Fen 1-2',
      'Bay (3) v Cove (0) 2-1, Dell (3) v Fen (3) 2-1, bye Ash',
      'Dell (6) v Bay (6) 2-0, Ash (3) v Fen (3) 2-1, bye Cove',
    ],
    { Elm: { droppedAfter: 1 } },
  ),
  lot: 'Bay Cove Dell Fen Elm Ash',
  table: `
| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| 1 | Dell | 9 | 3-0-0 | 6-2-0 | 100.00 | 55.56 | 75.00 | 52.31 | 5/9 |
| 2 | Ash (1 bye) | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.67 | 62.50 | 59.72 | 2/3 |
| 3 | Bay | 6 | 2-1-0 | 4-4-0 | 66.67 | 55.44 | 50.00 | 52.78 | 499/900 |
| 4 | Fen | 3 | 1-2-0 | 4-5-0 | 33.33 | 66.67 | 44.44 | 62.50 | 2/3 |
| 5 | Cove (1 bye) | 3 | 1-2-0 | 4-4-0 | 33.33 | 50.00 | 50.00 | 47.22 | 1/2 |
| 6 | Elm (dropped after 1) | 0 | 0-1-0 | 1-2-0 | 33.00 | 66.67 | 33.33 | 50.00 | 2/3 |`,
};

const P4: Fixture = {
  name: 'P4',
  pod: podOf(
    909,
    'Ash Bay Cove Dell Elm Fen Glen Heath Ivy Jay',
    [
      'Ash v Elm 2-0, Bay v Fen 2-0, Cove v Heath 0-2, Dell v Ivy 0-2, bye Glen',
      'Ash (3) v Heath (3) 0-2, Ivy (3) v Elm (0) 2-0, Glen (3) v Bay (3) 0-2, Dell (0) v Cove (0) 0-2, Fen (0) v Jay (0) 0-2',
      'Heath (6) v Bay (6) 2-1, Ivy (6) v Jay (3) 1-2, Glen (3) v Cove (3) 1-2, Ash (3) v Fen (0) 2-0, Elm (0) v Dell (0) 2-1',
    ],
    { Jay: { missed: [1] } },
  ),
  lot: 'Ash Elm Heath Dell Ivy Glen Cove Fen Bay',
  table: `
| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| 1 | Heath | 9 | 3-0-0 | 6-1-0 | 100.00 | 66.67 | 85.71 | 65.08 | 2/3 |
| 2 | Bay | 6 | 2-1-0 | 5-2-0 | 66.67 | 55.44 | 71.43 | 53.86 | 499/900 |
| 3 | Ash | 6 | 2-1-0 | 4-2-0 | 66.67 | 55.44 | 66.67 | 50.57 | 499/900 |
| 4 | Cove | 6 | 2-1-0 | 4-3-0 | 66.67 | 55.44 | 57.14 | 53.86 | 499/900 |
| 5 | Jay (missed 1) | 6 | 2-1-0 | 4-3-0 | 66.67 | 49.83 | 57.14 | 52.21 | 299/600 |
| 6 | Ivy | 6 | 2-1-0 | 5-2-0 | 66.67 | 44.33 | 71.43 | 41.05 | 133/300 |
| 7 | Glen (1 bye) | 3 | 1-2-0 | 3-4-0 | 33.33 | 66.67 | 42.86 | 64.29 | 2/3 |
| 8 | Elm | 3 | 1-2-0 | 2-5-0 | 33.33 | 55.44 | 33.00 | 57.03 | 499/900 |
| 9 | Fen | 0 | 0-3-0 | 0-6-0 | 33.00 | 66.67 | 33.00 | 65.08 | 2/3 |
| 10 | Dell | 0 | 0-3-0 | 1-6-0 | 33.00 | 55.56 | 33.00 | 53.86 | 5/9 |`,
};

const P5: Fixture = {
  name: 'P5',
  pod: podOf(4, 'Ash Bay Cove Dell', [
    'Ash v Cove 2-1, Bay v Dell 2-1',
    'Ash (3) v Bay (3) 1-2, Dell (0) v Cove (0) 2-1',
    'Bay (6) v Cove (0) 2-0, Dell (3) v Ash (3) id',
  ]),
  lot: 'Dell Cove Ash Bay',
  table: `
| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| 1 | Bay | 9 | 3-0-0 | 6-2-0 | 100.00 | 40.63 | 75.00 | 40.63 | 1097/2700 |
| 2 | Dell | 4 | 1-1-1 | 3-3-3 | 44.44 | 59.15 | 44.44 | 50.81 | 1597/2700 |
| 2 | Ash | 4 | 1-1-1 | 3-3-3 | 44.44 | 59.15 | 44.44 | 50.81 | 1597/2700 |
| 4 | Cove | 0 | 0-3-0 | 2-6-0 | 33.00 | 62.96 | 33.00 | 54.63 | 17/27 |`,
};

const P6: Fixture = {
  name: 'P6',
  pod: podOf(44, 'Ash Bay Cove Dell', [
    'Ash v Cove 1-2, Bay v Dell 1-2',
    'Dell (3) v Cove (3) 1-2, Ash (0) v Bay (0) 2-1',
    'Cove (6) v Bay (0) 2-0, Dell (3) v Ash (3) 1-2',
    'Cove (9) v Ash (6) 2-1, Dell (3) v Bay (0) 2-1',
  ]),
  lot: 'Dell Cove Ash Bay',
  table: `
| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| 1 | Cove | 12 | 4-0-0 | 8-3-0 | 100.00 | 45.75 | 72.73 | 45.75 | 183/400 |
| 2 | Ash | 6 | 2-2-0 | 6-6-0 | 50.00 | 70.75 | 50.00 | 57.11 | 283/400 |
| 3 | Dell | 6 | 2-2-0 | 6-6-0 | 50.00 | 54.00 | 50.00 | 47.18 | 27/50 |
| 4 | Bay | 0 | 0-4-0 | 3-8-0 | 33.00 | 62.50 | 33.00 | 55.68 | 5/8 |`,
};

// Round 2 as the repair left it: Cove dropped during round 2, so counts as dropped after round 1, and
// Ivy, added late, was pulled in and took the bye, so only round 1 stays in Ivy's missed list.
const P7: Fixture = {
  name: 'P7',
  pod: podOf(
    70,
    'Ash Bay Cove Dell Elm Fen Glen Ivy',
    [
      'Ash v Elm 2-1, Cove v Fen 0-2, Dell v Glen 0-2, bye Bay',
      'Glen (3) v Fen (3) 0-2, Bay (3) v Ash (3) 2-1, Elm (0) v Dell (0) 2-1, bye Ivy',
      'Bay (6) v Fen (6) 1-2, Ash (3) v Ivy (3) 0-2, Glen (3) v Elm (3) 2-1, bye Dell',
    ],
    { Cove: { droppedAfter: 1 }, Ivy: { missed: [1] } },
  ),
  lot: 'Cove Glen Bay Ash Elm Dell Fen',
  table: `
| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| 1 | Fen | 9 | 3-0-0 | 6-1-0 | 100.00 | 55.44 | 85.71 | 50.88 | 499/900 |
| 2 | Bay (1 bye) | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.67 | 62.50 | 61.61 | 2/3 |
| 3 | Glen | 6 | 2-1-0 | 4-3-0 | 66.67 | 55.56 | 57.14 | 57.67 | 5/9 |
| 4 | Ivy (1 bye, missed 1) | 6 | 2-1-0 | 4-2-0 | 66.67 | 33.33 | 66.67 | 37.50 | 1/3 |
| 5 | Ash | 3 | 1-2-0 | 3-5-0 | 33.33 | 55.56 | 37.50 | 57.87 | 5/9 |
| 6 | Dell (1 bye) | 3 | 1-2-0 | 3-4-0 | 33.33 | 50.00 | 42.86 | 50.79 | 1/2 |
| 7 | Elm | 3 | 1-2-0 | 4-5-0 | 33.33 | 44.44 | 44.44 | 45.83 | 4/9 |
| 8 | Cove (dropped after 1) | 0 | 0-1-0 | 0-2-0 | 33.00 | 100.00 | 33.00 | 85.71 | 1/1 |`,
};

const POD_FIXTURES = [P1, P2, P3, P4, P5, P6, P7];

// P8: two flights. The host reports each result for the first player of the match, from their side.
const P8_ONE = podOf(11, 'Ash Bay Cove Dell', ['Ash v Cove 2-1, Bay v Dell 2-1', 'Bay v Ash 2-1, Cove v Dell 1-2', 'Bay v Cove 2-0, Ash v Dell 2-1']);
const P8_TWO = podOf(12, 'Elm Ash Fen Bay Glen', [
  'Elm v Bay 1-2, Ash v Glen 2-1, bye Fen',
  'Fen v Bay 1-2, Ash v Elm 2-0, bye Glen',
  'Ash v Bay 2-1, Glen v Fen 2-0, bye Elm',
]);
const P8_TABLE = `
| Place | Player | Pts | W-L-D | MWP | OMW | GWP | OGW |
| 1 | Ash | 15 | 5-1-0 | 83.33 | 55.50 | 64.71 | 53.52 |
| 2 | Bay | 15 | 5-1-0 | 83.33 | 49.94 | 64.71 | 48.76 |
| 3 | Glen | 6 | 2-1-0 | 66.67 | 58.33 | 71.43 | 53.78 |
| 4 | Elm | 3 | 1-2-0 | 33.33 | 83.33 | 42.86 | 64.71 |
| 5 | Fen | 3 | 1-2-0 | 33.33 | 75.00 | 42.86 | 68.07 |
| 6 | Dell | 3 | 1-2-0 | 33.33 | 66.56 | 44.44 | 54.14 |
| 7 | Cove | 0 | 0-3-0 | 33.00 | 66.67 | 33.00 | 57.95 |`;

// ---------- the module ----------

test('standings: exports exactly the names of ENGINE.md section 3, with their signatures', () => {
  assert.deepEqual(Object.keys(standings).sort(), ['entryFor', 'eventStandings', 'podEntries', 'podStandings', 'rankEntries']);
  const typed: { entryFor: EntryForFn; podEntries: PodEntriesFn; rankEntries: RankEntriesFn; podStandings: PodStandingsFn; eventStandings: EventStandingsFn } = standings;
  for (const fn of Object.values(typed)) assert.equal(typeof fn, 'function');
});

// ---------- entries ----------

test('entryFor: 3 points for a win, 1 for a draw, 0 for a loss or a double loss, games from the result', () => {
  const cases: [string, MatchResult, Entry, Entry][] = [
    ['2-1 for a', { winner: 'a', games: { a: 2, b: 1, drawn: 0 } }, vs('Bay', 3, 2, 1), vs('Ash', 0, 1, 2)],
    ['2-0 for b', { winner: 'b', games: { a: 0, b: 2, drawn: 0 } }, vs('Bay', 0, 0, 2), vs('Ash', 3, 2, 0)],
    ['a drawn 1-1-1', { winner: 'draw', games: { a: 1, b: 1, drawn: 1 } }, vs('Bay', 1, 1, 1, 1), vs('Ash', 1, 1, 1, 1)],
    ['time in game 1', { winner: 'draw', games: { a: 0, b: 0, drawn: 1 } }, vs('Bay', 1, 0, 0, 1), vs('Ash', 1, 0, 0, 1)],
    ['an intentional draw', { winner: 'draw', games: { a: 0, b: 0, drawn: 3 }, how: 'intentional-draw' }, vs('Bay', 1, 0, 0, 3), vs('Ash', 1, 0, 0, 3)],
    ['a concession after a game', { winner: 'b', games: { a: 1, b: 2, drawn: 0 }, how: 'conceded' }, vs('Bay', 0, 1, 2), vs('Ash', 3, 2, 1)],
    ['a bare win for a', { winner: 'a', games: null }, vs('Bay', 3, 2, 0), vs('Ash', 0, 0, 2)],
    ['a bare win for b', { winner: 'b', games: null }, vs('Bay', 0, 0, 2), vs('Ash', 3, 2, 0)],
    ['a bare draw', { winner: 'draw', games: null }, vs('Bay', 1, 1, 1), vs('Ash', 1, 1, 1)],
    ['a double loss', { winner: 'neither', games: null }, vs('Bay', 0, 0, 2), vs('Ash', 0, 0, 2)],
    ['a drop that gave the match up', { winner: 'a', games: null, how: 'dropped' }, vs('Bay', 3, 2, 0), vs('Ash', 0, 0, 2)],
  ];
  for (const [label, result, sideA, sideB] of cases) {
    const fixed = frozen(structuredClone(result));
    assert.deepEqual(entryFor(fixed, 'a', 'Bay'), sideA, `${label}, side a`);
    assert.deepEqual(entryFor(fixed, 'b', 'Ash'), sideB, `${label}, side b`);
    assert.notEqual(entryFor(fixed, 'a', 'Bay'), entryFor(fixed, 'a', 'Bay'), `${label}: each call makes a new entry`);
  }
});

test('podEntries: a bye is 3 points 2-0, a missed round 0 points 0-2, and a match with no result gives nothing', () => {
  const { state } = podOf(5, 'Ash Bay Cove Dell Elm', ['Ash v Bay 2-1, Cove v Dell open, bye Elm', 'Ash v Cove win, bye Bay'], { Dell: { missed: [2] }, Elm: { missed: [2] } });
  const entries = podEntries(state);
  assert.deepEqual([...entries.keys()], ['Ash', 'Bay', 'Cove', 'Dell', 'Elm'], 'every player, in seat order');
  assert.deepEqual(entries.get('Ash'), [vs('Bay', 3, 2, 1), vs('Cove', 3, 2, 0)]);
  assert.deepEqual(entries.get('Bay'), [vs('Ash', 0, 1, 2), byeEntry()]);
  assert.deepEqual(entries.get('Cove'), [vs('Ash', 0, 0, 2)]);
  assert.deepEqual(entries.get('Dell'), [missedEntry()]);
  assert.deepEqual(entries.get('Elm'), [byeEntry(), missedEntry()]);
  // Every entry is a new object, so changing one cannot change another.
  const all = [...entries.values()].flat();
  assert.equal(new Set(all).size, all.length);
});

test('podEntries: upto reads rounds 1 to upto, and every player keeps a list', () => {
  const { state } = podOf(5, 'Ash Bay Cove Dell Elm', ['Ash v Bay 2-1, Cove v Dell open, bye Elm', 'Ash v Cove win, bye Bay'], { Dell: { missed: [2] }, Elm: { missed: [2] } });
  const counts = (upto?: number) => [...podEntries(state, upto)].map(([id, list]) => `${id} ${list.length}`).join(', ');
  assert.equal(counts(), 'Ash 2, Bay 2, Cove 1, Dell 1, Elm 2');
  assert.equal(counts(2), counts());
  assert.equal(counts(9), counts());
  assert.equal(counts(1), 'Ash 1, Bay 1, Cove 0, Dell 0, Elm 1');
  assert.equal(counts(1.5), counts(1));
  for (const none of [0, -1, Number.NaN]) assert.equal(counts(none), 'Ash 0, Bay 0, Cove 0, Dell 0, Elm 0', String(none));
  assert.deepEqual([...podEntries(podOf(5, 'Ash Bay', []).state)], [['Ash', []], ['Bay', []]], 'before round 1');
});

test('podEntries: a player gets at most one entry a round, and a player in a match is never also missed', () => {
  // Shapes pod.ts never makes: Ash in two matches, Bay paired and listed as missed, and Dell in a match
  // with no result and listed as missed.
  const { state } = podOf(5, 'Ash Bay Cove Dell Elm', ['Ash v Bay 2-0, Ash v Cove 2-0, Dell v Elm open'], { Bay: { missed: [1] }, Dell: { missed: [1] } });
  const entries = podEntries(state);
  assert.deepEqual(entries.get('Ash'), [vs('Bay', 3, 2, 0)]);
  assert.deepEqual(entries.get('Bay'), [vs('Ash', 0, 0, 2)]);
  assert.equal(entries.get('Cove')!.length, 1);
  assert.deepEqual(entries.get('Dell'), []);
  assert.deepEqual(entries.get('Elm'), []);
});

// ---------- numbers ----------

test('standings: MWP and GWP are at least 33/100, and a player with nothing to count gets 33/100 everywhere', () => {
  const entries = new Map<string, Entry[]>([
    ['Ash', [byeEntry(), missedEntry(), missedEntry(), missedEntry()]],
    ['Bay', [byeEntry(), missedEntry(), missedEntry()]],
    ['Cove', []],
    ['Dell', [{ opp: null, points: 0, won: 2, lost: 5, drawn: 0, kind: 'missed' }]],
    ['Elm', [{ opp: null, points: 0, won: 2, lost: 4, drawn: 0, kind: 'missed' }]],
  ]);
  const rows = rankEntries(entries, 1, new Set());
  // 3/12 is below the floor; 1/3 is above it and stays.
  assert.deepEqual([rowOf(rows, 'Ash').exact.mwp, rowOf(rows, 'Ash').mwp], ['33/100', 0.33]);
  assert.deepEqual([rowOf(rows, 'Bay').exact.mwp, rowOf(rows, 'Bay').mwp], ['1/3', 0.3333]);
  // Games 2-5 give 6/21, below the floor; 2-4 give 1/3.
  assert.deepEqual([rowOf(rows, 'Dell').exact.gwp, rowOf(rows, 'Dell').gwp], ['33/100', 0.33]);
  assert.deepEqual([rowOf(rows, 'Elm').exact.gwp, rowOf(rows, 'Elm').gwp], ['1/3', 0.3333]);
  const cove = rowOf(rows, 'Cove');
  assert.deepEqual(cove.exact, { mwp: '33/100', omw: '33/100', gwp: '33/100', ogw: '33/100' });
  assert.deepEqual([cove.mwp, cove.omw, cove.gwp, cove.ogw, cove.points, cove.games], [0.33, 0.33, 0.33, 0.33, 0, { won: 0, lost: 0, drawn: 0 }]);
});

test('standings: OMW and OGW leave byes and missed rounds out and count a twice-met opponent twice', () => {
  const entries = new Map<string, Entry[]>([
    ['Ash', [vs('Bay', 3, 2, 0), vs('Bay', 3, 2, 1), vs('Cove', 0, 0, 2), byeEntry(), missedEntry()]],
    ['Bay', [vs('Ash', 0, 0, 2), vs('Ash', 0, 1, 2), vs('Dell', 3, 2, 1)]],
    ['Cove', [vs('Ash', 3, 2, 0), vs('Dell', 3, 2, 0)]],
    ['Dell', [vs('Bay', 0, 1, 2), vs('Cove', 0, 0, 2)]],
  ]);
  const ash = rowOf(rankEntries(entries, 3, new Set()), 'Ash');
  // Opponents Bay (MWP 1/3, GWP 3/8), Bay again, and Cove (1/1, 1/1): (1/3 + 1/3 + 1) / 3 is 5/9 and
  // (3/8 + 3/8 + 1) / 3 is 7/12. Bay once would give 2/3 and 11/16. The bye and the missed round are
  // not opponents, but they count in Ash's own record.
  assert.deepEqual(ash.exact, { mwp: '3/5', omw: '5/9', gwp: '6/11', ogw: '7/12' });
  assert.deepEqual([ash.points, ash.wins, ash.losses, ash.draws, ash.byes, ash.missed], [9, 3, 2, 0, 1, 1]);
  assert.deepEqual(ash.games, { won: 6, lost: 5, drawn: 0 });
  // P6: Ash met Cove twice; P6's table checks the rest.
  const p6 = rowOf(podStandings(P6.pod.state).rows, 'Ash');
  assert.deepEqual([p6.exact.omw, p6.exact.ogw], ['283/400', '2513/4400']);
});

test('standings: an opponent with no entries of their own counts as 33/100', () => {
  const [ash] = rankEntries(new Map([['Ash', [vs('Zed', 3, 2, 0)]]]), 1, new Set());
  assert.deepEqual(ash.exact, { mwp: '1/1', omw: '33/100', gwp: '1/1', ogw: '33/100' });
});

test('standings: exact values are fractions in lowest terms, rounded half up to 4 places for the rows', () => {
  const run = (wins: number, losses: number): Entry[] => [...Array.from({ length: wins }, byeEntry), ...Array.from({ length: losses }, missedEntry)];
  // 33/96 is 11/32 = 0.34375: half up gives 0.3438, where cutting the last digit would give 0.3437.
  // 39/96 is 13/32 = 0.40625: half up gives 0.4063, where rounding a half to even would give 0.4062.
  const rows = rankEntries(new Map([['Ash', run(11, 21)], ['Bay', run(13, 19)], ['Cove', run(6, 3)]]), 1, new Set());
  const ash = rowOf(rows, 'Ash');
  assert.deepEqual([ash.exact.mwp, ash.mwp, ash.exact.gwp, ash.gwp], ['11/32', 0.3438, '11/32', 0.3438]);
  assert.deepEqual([rowOf(rows, 'Bay').exact.mwp, rowOf(rows, 'Bay').mwp], ['13/32', 0.4063]);
  // 18/27 is written 2/3 and shown as 0.6667.
  assert.deepEqual([rowOf(rows, 'Cove').exact.mwp, rowOf(rows, 'Cove').mwp], ['2/3', 0.6667]);
  // A whole value keeps its denominator: 1 is "1/1".
  const cove = rowOf(podStandings(P7.pod.state).rows, 'Cove');
  assert.deepEqual([cove.exact.omw, cove.omw], ['1/1', 1]);
  // Every value of every section 22.5 row is in lowest terms, and its row number is its rounding.
  for (const { name, pod } of POD_FIXTURES) {
    for (const row of podStandings(pod.state).rows) {
      for (const key of ['mwp', 'omw', 'gwp', 'ogw'] as const) {
        const [n, d] = row.exact[key].split('/').map(BigInt);
        assert.ok(d > 0n && gcdOf(n, d) === 1n, `${name} ${row.player} ${key}: ${row.exact[key]}`);
        assert.equal(row[key], roundHalfUp(row.exact[key]), `${name} ${row.player} ${key}`);
      }
    }
  }
});

test('standings: a long average stays exact and in lowest terms', () => {
  // Ash meets 60 players whose game-win percentages have 60 different prime denominators, so the
  // common denominator of the sum grows to hundreds of bits. Every gcd still has a small argument.
  const primes: number[] = [];
  for (let n = 101; primes.length < 60 && n < 1000; n += 2) {
    let prime = true;
    for (let k = 3; k * k <= n; k += 2) if (n % k === 0) prime = false;
    if (prime) primes.push(n);
  }
  assert.equal(primes.length, 60);
  const entries = new Map<string, Entry[]>();
  const ash: Entry[] = [];
  primes.forEach((p, i) => {
    const won = (p + 1) / 2;
    entries.set(`o${i + 1}`, [vs('Ash', 3, won, p - won)]);
    ash.push(vs(`o${i + 1}`, 0, p - won, won));
  });
  entries.set('Ash', ash);
  const row = rowOf(rankEntries(entries, 7, new Set()), 'Ash');
  const expected = plainMean(primes.map((p) => lowest(BigInt((p + 1) / 2), BigInt(p))));
  assert.ok(expected[1] > 2n ** 400n, 'the denominator is long');
  assert.equal(row.exact.ogw, qText(expected));
  assert.equal(row.exact.omw, '1/1');
  assert.equal(row.ogw, roundHalfUp(row.exact.ogw));
});

// ---------- order and places ----------

test('standings: points, then OMW, then GWP, then OGW, whatever the lot says', () => {
  // Every pair here is settled by one of the four. Dell and Cove have higher OMW than Bay and Ash, so
  // they go first though their GWP is lower; Dell beats Cove on GWP (1/2 against 2/5); Bay beats Ash
  // on OGW (1/2 against 2/5) with OMW and GWP level; Elm beats Fen on GWP (1/3 against 33/100).
  const entries = new Map<string, Entry[]>([
    ['Ash', [vs('Cove', 3, 2, 0)]],
    ['Bay', [vs('Dell', 3, 2, 0)]],
    ['Cove', [vs('Ash', 0, 0, 2), vs('Elm', 3, 2, 1)]],
    ['Dell', [vs('Bay', 0, 0, 2), vs('Fen', 3, 2, 0)]],
    ['Elm', [vs('Cove', 0, 1, 2)]],
    ['Fen', [vs('Dell', 0, 0, 2)]],
  ]);
  const lots = new Set<string>();
  for (let seed = 1; seed <= 40; seed += 1) {
    const rows = rankEntries(entries, seed, new Set());
    assert.deepEqual(rows.map((row) => `${row.place} ${row.player}`), ['1 Dell', '2 Cove', '3 Bay', '4 Ash', '5 Elm', '6 Fen'], `seed ${seed}`);
    lots.add(seededOrder(seed, 'lot', [...entries.keys()]).join(' '));
  }
  assert.ok(lots.size > 10, 'the lot changed across the seeds');
});

test('standings: players level on all four share a place and are listed in lot order', () => {
  // P5: Dell and Ash are level on all four and share place 2; the lot lists Dell first; Cove is 4th.
  assert.deepEqual(podStandings(P5.pod.state).rows.map((row) => `${row.place} ${row.player}`), ['1 Bay', '2 Dell', '2 Ash', '4 Cove']);
  // Six players with nothing counted are level on everything: one shared place, in lot order, whatever
  // the order of the map.
  const ids = ['Ash', 'Bay', 'Cove', 'Dell', 'Elm', 'Fen'];
  for (let seed = 1; seed <= 40; seed += 1) {
    const r = seeded(seed);
    const rows = rankEntries(new Map(shuffled(r, ids).map((id): [string, Entry[]] => [id, []])), seed, new Set());
    assert.deepEqual(rows.map((row) => row.player), seededOrder(seed, 'lot', ids), `seed ${seed}`);
    assert.ok(rows.every((row) => row.place === 1), `seed ${seed}`);
  }
});

// ---------- section 22.5 and 22.6 ----------

test('podStandings: P1 to P7 of section 22.5, from pod states built by hand from their round lists', () => {
  for (const { name, pod, lot, table } of POD_FIXTURES) {
    // The lot order printed with each pod, for the players seated at the start.
    const listed = lot.split(' ');
    const seated = pod.state.players.map((p) => p.id).filter((id) => listed.includes(id));
    assert.deepEqual(seededOrder(pod.state.seed, 'lot', seated), listed, `${name} lot`);
    const result = podStandings(pod.state);
    checkTable(name, result.rows, table, pod.state);
    assert.deepEqual(result.didNotPlay, [], `${name} didNotPlay`);
    assert.deepEqual(result, podStandings(pod.state, pod.state.rounds.length), `${name}: all rounds is the default`);
  }
});

test('podStandings: points before each round match the brackets of the section 22.5 round lists', () => {
  for (const { name, pod } of POD_FIXTURES) {
    pod.before.forEach((brackets, i) => {
      const rows = podStandings(pod.state, i).rows;
      for (const [player, points] of brackets) assert.equal(rowOf(rows, player).points, points, `${name} round ${i + 1}: ${player}`);
    });
    // Standings after a round are the standings of the pod cut off after that round.
    for (let upto = 0; upto <= pod.state.rounds.length; upto += 1) {
      const cut: PodState = { ...pod.state, rounds: pod.state.rounds.slice(0, upto) };
      assert.deepEqual(podStandings(pod.state, upto), podStandings(cut), `${name} after round ${upto}`);
    }
  }
});

test('podStandings: exact MWP, GWP and OGW of some section 22.5 rows, worked out by hand', () => {
  const exact = (fixture: Fixture, player: string) => rowOf(podStandings(fixture.pod.state).rows, player).exact;
  // Fen's opponents: Bay (GWP 3/8), Heath (7/24, so 33/100) and Ash (5/8); (3/8 + 33/100 + 5/8) / 3.
  assert.deepEqual(exact(P1, 'Fen'), { mwp: '1/1', omw: '133/300', gwp: '6/7', ogw: '133/300' });
  // Dell drew Heath 1-1-1: games 5-2-1 give (15 + 1) / 24. Opponents' GWP: 33/100, 3/8 and 33/100.
  assert.deepEqual(exact(P1, 'Dell'), { mwp: '7/9', omw: '299/900', gwp: '2/3', ogw: '69/200' });
  // The intentional draw counts 0-0-3: Ash's games are 3-3-3, (9 + 3) / 27.
  assert.deepEqual(exact(P5, 'Ash'), { mwp: '4/9', omw: '1597/2700', gwp: '4/9', ogw: '343/675' });
  // Ivy missed round 1 (0-2), had the bye in round 2 (2-0) and beat Ash 2-0; only Ash is an opponent.
  assert.deepEqual(exact(P7, 'Ivy'), { mwp: '2/3', omw: '1/3', gwp: '2/3', ogw: '3/8' });
  // Cove dropped after losing to Fen, who won everything.
  assert.deepEqual(exact(P7, 'Cove'), { mwp: '33/100', omw: '1/1', gwp: '33/100', ogw: '6/7' });
});

test('podStandings: a player who dropped with nothing counted is listed in didNotPlay (T3), and T4', () => {
  // T3 after step 3: Ash held the round 1 bye and dropped; the repair gave the bye to Fen, added late.
  const t3 = podOf(33, 'Ash Bay Cove Dell Elm Fen', ['Bay v Dell open, Cove v Elm open, bye Fen'], { Ash: { droppedAfter: 0 } }).state;
  const { rows, didNotPlay } = podStandings(t3);
  assert.deepEqual(didNotPlay, ['Ash']);
  const levelAtTwo = seededOrder(33, 'lot', ['Bay', 'Cove', 'Dell', 'Elm']).map((id) => `2 ${id} 0`);
  assert.deepEqual(rows.map((row) => `${row.place} ${row.player} ${row.points}`), ['1 Fen 3', ...levelAtTwo]);
  assert.ok(rows.every((row) => !row.dropped));
  // T4 step 5: a bare win counts 2-0, so Ash's GWP is exactly 1/1, and Bay's 0/6 is floored.
  const t4 = podStandings(podOf(34, 'Ash Bay', ['Ash v Bay win']).state);
  assert.deepEqual(t4.rows.map((row) => [row.place, row.player, row.points, row.exact.gwp]), [[1, 'Ash', 3, '1/1'], [2, 'Bay', 0, '33/100']]);
  // A dropped player who played stays in the rows, marked (P3 Elm; the tables check P7 Cove too).
  assert.equal(rowOf(podStandings(P3.pod.state).rows, 'Elm').dropped, true);
  // Before anyone has played, Elm, who drops later, has nothing counted, and everyone else is level.
  const early = podStandings(P3.pod.state, 0);
  assert.deepEqual(early.didNotPlay, ['Elm']);
  assert.deepEqual(early.rows.map((row) => row.player), seededOrder(6, 'lot', ['Ash', 'Bay', 'Cove', 'Dell', 'Fen']));
  assert.ok(early.rows.every((row) => row.place === 1 && row.points === 0));
});

test('podStandings with upto: dropped marks and didNotPlay follow droppedAfter as it is now (section 17)', () => {
  // Dell played rounds 1 and 2, then dropped. Read up to round 1, Dell is marked dropped already; read up
  // to round 0, Dell has no entries and is listed in didNotPlay, while the others stay in the rows.
  const { state } = podOf(41, 'Ash Bay Cove Dell', ['Ash v Bay 2-0, Cove v Dell 2-1', 'Ash v Cove 2-0, Bay v Dell 2-0'], { Dell: { droppedAfter: 2 } });
  const one = podStandings(state, 1);
  assert.deepEqual(one.didNotPlay, []);
  assert.deepEqual(one.rows.filter((row) => row.dropped).map((row) => row.player), ['Dell']);
  assert.equal(rowOf(one.rows, 'Dell').points, 0);
  const none = podStandings(state, 0);
  assert.deepEqual(none.didNotPlay, ['Dell']);
  assert.deepEqual(none.rows.map((row) => row.player), seededOrder(41, 'lot', ['Ash', 'Bay', 'Cove']));
  assert.ok(none.rows.every((row) => !row.dropped));
});

test('eventStandings: P8 of section 22.5, with opponent numbers from event totals', () => {
  const rows = eventStandings([P8_ONE.state, P8_TWO.state], 2027);
  checkTable('P8', rows, P8_TABLE, null);
  // Ash's opponents: Cove (33/100), Bay (5/6), Dell (1/3), Glen (2/3), Elm (1/3), Bay again (5/6).
  assert.deepEqual(rowOf(rows, 'Ash').exact, { mwp: '5/6', omw: '111/200', gwp: '11/17', ogw: '343943/642600' });
  // Glen met Ash only in flight two, where Ash won every match. Ash's event MWP of 5/6, not the pod's
  // 1/1, goes into Glen's OMW: (5/6 + 1/3) / 2 is 7/12, where the pod alone would give 2/3.
  assert.equal(rowOf(rows, 'Glen').exact.omw, '7/12');
  assert.deepEqual(rowOf(rows, 'Bay').games, { won: 11, lost: 6, drawn: 0 });
  // The table prints no notes: Glen, Elm and Fen each had a bye in flight two, and nobody dropped.
  assert.deepEqual(rows.map((row) => `${row.player} ${row.byes} ${row.missed} ${row.dropped}`), [
    'Ash 0 0 false',
    'Bay 0 0 false',
    'Glen 1 0 false',
    'Elm 1 0 false',
    'Fen 1 0 false',
    'Dell 0 0 false',
    'Cove 0 0 false',
  ]);
});

test('eventStandings: dropped follows the last pod a player appears in, and players with no entries are left out', () => {
  const one = podOf(21, 'Ash Bay Cove Dell', ['Ash v Bay 2-0, Cove v Dell 2-1'], { Cove: { droppedAfter: 1 }, Dell: { droppedAfter: 1 } }).state;
  const two = podOf(22, 'Ash Cove Elm Fen Bay Gus', ['Ash v Cove 2-1, Elm v Fen 2-0'], {
    Ash: { droppedAfter: 1 },
    Bay: { droppedAfter: 0 },
    Gus: { droppedAfter: 0 },
  }).state;
  const marks = (pods: PodState[]) =>
    eventStandings(pods, 21)
      .map((row) => `${row.player} ${row.dropped ? 'dropped' : 'in'}`)
      .sort();
  // Ash dropped in pod two. Bay sat in pod two and dropped before playing there. Cove dropped in pod
  // one and played on in pod two. Dell dropped in pod one, their only pod. Gus never played: no row.
  assert.deepEqual(marks([one, two]), ['Ash dropped', 'Bay dropped', 'Cove in', 'Dell dropped', 'Elm in', 'Fen in']);
  // Pods come in flight order: listed the other way round, pod one is everyone's last.
  assert.deepEqual(marks([two, one]), ['Ash in', 'Bay in', 'Cove dropped', 'Dell dropped', 'Elm in', 'Fen in']);
  assert.deepEqual(eventStandings([], 5), []);
  assert.deepEqual(eventStandings([podOf(3, 'Ash Bay', []).state], 3), [], 'nobody has played');
});

test('eventStandings: the event seed sets the lot, and one pod gives that pod standings', () => {
  // Ash and Bay split two matches 2-1 and are level on all four.
  const one = podOf(8, 'Ash Bay', ['Ash v Bay 2-1']).state;
  const two = podOf(9, 'Bay Ash', ['Bay v Ash 2-1']).state;
  const firsts = new Set<string>();
  for (let seed = 1; seed <= 40; seed += 1) {
    const rows = eventStandings([one, two], seed);
    assert.deepEqual(rows.map((row) => row.player), seededOrder(seed, 'lot', ['Ash', 'Bay']), `seed ${seed}`);
    assert.deepEqual(rows.map((row) => row.place), [1, 1], `seed ${seed}`);
    firsts.add(rows[0].player);
  }
  assert.equal(firsts.size, 2, 'both orders turn up');
  for (const { name, pod } of POD_FIXTURES) assert.deepEqual(eventStandings([pod.state], pod.state.seed), podStandings(pod.state).rows, name);
});

// ---------- seeded random pods and events ----------

test('podStandings on seeded random pods: section 17 against a plain reference, never changing the pod', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const r = seeded(seed);
    const state = randomPod(r, HANDLES.slice(0, r.int(2, HANDLES.length)));
    const label = `seed ${seed}`;
    const result = podStandings(state);
    const everyone = plainRecords([state]);
    // didNotPlay: dropped with nothing counted, in seat order. Everyone else has a row.
    const gone = state.players.filter((p) => p.droppedAfter !== null && everyone.get(p.id)!.rounds === 0).map((p) => p.id);
    assert.deepEqual(result.didNotPlay, gone, `${label} didNotPlay`);
    const plain = new Map([...everyone].filter(([id]) => !gone.includes(id)));
    const droppedIds = new Set(state.players.filter((p) => p.droppedAfter !== null).map((p) => p.id));
    checkRows(label, result.rows, plain, state.seed, (id) => droppedIds.has(id));
    // Plain JSON, the same twice, and the same whatever the order of the players.
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result, label);
    assert.deepEqual(podStandings(state), result, label);
    assert.deepEqual(podStandings({ ...state, players: shuffled(r, state.players) }).rows, result.rows, label);
    // One pod as an event gives the same rows, less the players with no entries (section 18). They are
    // never ahead of anyone, so every other place stays, and the lot keeps the others' order.
    const played = result.rows.filter((row) => everyone.get(row.player)!.rounds > 0);
    assert.deepEqual(eventStandings([state], state.seed), played, label);
    // podEntries: at most one entry a round, and the points add up to the plain record.
    for (const [id, list] of podEntries(state)) {
      assert.ok(list.length <= state.rounds.length, `${label}: ${id} has more entries than rounds`);
      assert.equal(list.reduce((sum, e) => sum + e.points, 0), everyone.get(id)!.points, `${label}: ${id}`);
    }
  }
});

test('eventStandings on seeded random events: totals across pods, the dropped rule, and the order of section 17', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = seeded(seed);
    const pods: PodState[] = [];
    // One to three flights; each seats some players once, at one or two tables.
    for (let flight = r.int(1, 3); flight > 0; flight -= 1) {
      const seated = shuffled(r, HANDLES).slice(0, r.int(2, HANDLES.length));
      const split = seated.length >= 4 && r.next() < 0.5 ? r.int(2, seated.length - 2) : seated.length;
      pods.push(randomPod(r, seated.slice(0, split)));
      if (split < seated.length) pods.push(randomPod(r, seated.slice(split)));
    }
    const eventSeed = r.int(0, 4_294_967_295);
    const label = `seed ${seed}`;
    const rows = eventStandings(pods, eventSeed);
    const plain = new Map([...plainRecords(pods)].filter(([, p]) => p.rounds > 0));
    const droppedIn = (id: string) => {
      const last = [...pods].reverse().find((pod) => pod.players.some((p) => p.id === id))!;
      return last.players.find((p) => p.id === id)!.droppedAfter !== null;
    };
    checkRows(label, rows, plain, eventSeed, droppedIn);
    assert.deepEqual(eventStandings(pods, eventSeed), rows, label);
  }
});

test('rankEntries: never changes its entries, and the order of the map does not matter', () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    const r = seeded(seed);
    const state = randomPod(r, HANDLES.slice(0, r.int(2, 10)));
    const entries = podEntries(state);
    for (const list of entries.values()) frozen(list);
    const dropped = new Set(state.players.filter((p) => p.droppedAfter !== null).map((p) => p.id));
    const before = JSON.stringify([[...entries], [...dropped]]);
    const rows = rankEntries(entries, state.seed, dropped);
    assert.equal(JSON.stringify([[...entries], [...dropped]]), before, `seed ${seed}`);
    assert.deepEqual(rankEntries(new Map(shuffled(r, [...entries])), state.seed, dropped), rows, `seed ${seed}`);
  }
});

test('rankEntries: odd numbers in an entry count as 0 and never throw', () => {
  const odd: Entry[] = [
    { opp: 'Bay', points: 1.5, won: -1, lost: Number.NaN, drawn: Number.POSITIVE_INFINITY, kind: 'match' },
    { opp: 'Bay', points: 3, won: 2, lost: 0.5, drawn: 0, kind: 'match' },
  ];
  const ash = rowOf(rankEntries(new Map([['Ash', odd], ['Bay', []]]), 1, new Set()), 'Ash');
  assert.deepEqual([ash.points, ash.wins, ash.losses, ash.draws, ash.games], [3, 1, 1, 0, { won: 2, lost: 0, drawn: 0 }]);
  assert.deepEqual(ash.exact, { mwp: '1/2', omw: '33/100', gwp: '1/1', ogw: '33/100' });
});
