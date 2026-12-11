// Tests for src/lib/drafts/pod.ts: createPod and its refusals; readResult for every kind of report; every
// action of ENGINE.md section 12 with its refusals in check order and its notices; reports that agree,
// disagree, correct and clear; stale rounds; disputes that block only finish; drops, reinstates, late
// players, undo and repair (section 16); null read as left out in createPod's plannedRounds and in
// repair's reopen, pullIn and pairs (sections 12 and 16); pairingInput; the pods P1 to P8 of section
// 22.5 driven by actions, checked round by round and against the standings tables printed there; the
// edge cases T1 to T4 of section 22.6 step by step; and the messages. Every state and action is frozen
// before it goes in, so any change to an input throws. Nothing here reads the clock.
// Spec: docs/drafts/ENGINE.md sections 12 to 16, 22.5 and 22.6.
// Run: node --test tests/drafts/pod.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pairSwiss } from '../../src/lib/drafts/pairing.ts';
import * as pod from '../../src/lib/drafts/pod.ts';
import {
  MAX_POD_PLAYERS,
  MAX_ROUNDS,
  POD_MESSAGES,
  applyPodAction,
  createPod,
  defaultRounds,
  pairingInput,
  readResult,
} from '../../src/lib/drafts/pod.ts';
import { seededOrder } from '../../src/lib/drafts/random.ts';
import { eventStandings, podStandings } from '../../src/lib/drafts/standings.ts';
import type {
  Actor,
  ApplyPodActionFn,
  ByeWhy,
  CreatePodFn,
  CreatePodInput,
  DefaultRoundsFn,
  Match,
  MatchResult,
  PairingInputFn,
  PairingNote,
  PodAction,
  PodErrorCode,
  PodNotice,
  PodOutcome,
  PodPlayer,
  PodState,
  ReadResultFn,
  ResultInput,
  StandingRow,
} from '../../src/lib/drafts/types.ts';

// ---------- helpers ----------

const HOST: Actor = { role: 'host' };
/** A player acting in their own name. */
const as = (id: string): Actor => ({ role: 'player', id });

/** Freezes a value and everything inside it, so any change to it throws. */
function frozen<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const inner of Object.values(value as object)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

/** Applies an action to frozen inputs and returns the new state. Fails on a refusal or on other notices. */
function step(state: PodState, action: PodAction, notices: PodNotice[] = []): PodState {
  const out = applyPodAction(frozen(state), frozen(action));
  if ('error' in out) assert.fail(`${JSON.stringify(action)} was refused: ${out.error}`);
  assert.deepEqual(out.notices, notices, `${JSON.stringify(action)}: notices`);
  return out.state;
}

/** The code of a refused action, checked to be all the refusal holds. Fails when the action is accepted. */
function refused(state: PodState, action: PodAction): PodErrorCode {
  const out = applyPodAction(frozen(state), frozen(action));
  if (!('error' in out)) assert.fail(`${JSON.stringify(action)} was accepted`);
  assert.deepEqual(Object.keys(out), ['error'], `${JSON.stringify(action)}: a refusal holds only its code`);
  return out.error;
}

/** A pod from createPod, failing the test on a refusal. */
function created(input: CreatePodInput): PodState {
  const out = createPod(frozen(input));
  if ('error' in out) assert.fail(`createPod refused: ${out.error}`);
  return out;
}

/** A pod from its seed and its players in seat order ('Ash Bay Cove'), seats from 1. */
const podOf = (seed: number, seats: string, plannedRounds?: number): PodState =>
  created({ seed, plannedRounds, players: seats.split(' ').map((id, i) => ({ id, seat: i + 1 })) });

const guests = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `Guest ${i + 1}`, seat: i + 1 }));

const start = (round: number): PodAction => ({ type: 'start-round', actor: HOST, round });
const finish: PodAction = { type: 'finish', actor: HOST };
const report = (actor: Actor, round: number, player: string, result: ResultInput = { kind: 'win' }): PodAction => ({
  type: 'report',
  actor,
  round,
  player,
  result,
});
/** A player's own report in round 1. */
const says = (player: string, result: ResultInput): PodAction => report(as(player), 1, player, result);
const setResult = (actor: Actor, round: number, player: string, result: ResultInput | null = { kind: 'win' }): PodAction => ({
  type: 'set-result',
  actor,
  round,
  player,
  result,
});
const repair = (actor: Actor, round: number, more: { reopen?: string[]; pullIn?: string[]; pairs?: [string, string | null][] } = {}): PodAction => ({
  type: 'repair',
  actor,
  round,
  ...more,
});

const bye = (player: string, why: ByeWhy): PairingNote => ({ kind: 'bye', player, why });
const rematch = (a: string, b: string, times: number): PairingNote => ({ kind: 'rematch', a, b, times });
const games = (a: number, b: number, drawn = 0) => ({ a, b, drawn });
const BYE_RESULT: MatchResult = { winner: 'a', games: games(2, 0) };

function player(state: PodState, id: string): PodPlayer {
  const found = state.players.find((p) => p.id === id);
  assert.ok(found, `${id} is not in the pod`);
  return found;
}

/** Match number `table` of round r, or the bye for table null. */
function matchAt(state: PodState, r: number, table: number | null): Match {
  const found = state.rounds.find((x) => x.number === r)?.matches.find((m) => m.table === table);
  assert.ok(found, `round ${r} has no table ${table}`);
  return found;
}

/** The host reports a 2-1 win for the first player of every open match in round r. */
function hostWins(state: PodState, r: number): PodState {
  let s = state;
  for (const m of s.rounds[r - 1].matches) {
    if (m.b !== null && m.result === null) s = step(s, report(HOST, r, m.a, { kind: 'games', won: 2, lost: 1 }));
  }
  return s;
}

// ---------- rounds as section 22.5 lists them ----------

const MATCH_TEXT = /^(\w+)(?: \((\d+)\))? v (\w+)(?: \((\d+)\))?(?: (\d-\d(?:-\d)?|win|id))?$/;

type Told = { a: string; b: string | null; before: [string, number][]; result: ResultInput | null };

/** What the first player of a match reports from their side: "2-1", "1-1-1", "win", or "id" for an intentional draw. */
function inputOf(told: string): ResultInput {
  if (told === 'win') return { kind: 'win' };
  if (told === 'id') return { kind: 'intentional-draw' };
  const [won, lost, drawn] = told.split('-').map(Number);
  return drawn === undefined ? { kind: 'games', won, lost } : { kind: 'games', won, lost, drawn };
}

/**
 * One round as the section 22.5 lists tell it, matches split by ", " in table order: "Fen (3) v Heath (1)
 * 2-0" has points before the round in brackets and the result Fen reports, both optional; "bye Glen" is
 * the bye.
 */
function readRound(line: string): Told[] {
  return line.split(', ').map((text): Told => {
    if (text.startsWith('bye ')) return { a: text.slice(4), b: null, before: [], result: null };
    const read = MATCH_TEXT.exec(text);
    assert.ok(read, `cannot read the match "${text}"`);
    const [, a, aBefore, b, bBefore, told] = read;
    const before: [string, number][] = [];
    if (aBefore !== undefined) before.push([a, Number(aBefore)]);
    if (bBefore !== undefined) before.push([b, Number(bBefore)]);
    return { a, b, before, result: told === undefined ? null : inputOf(told) };
  });
}

/** Round r is the list: matches at tables 1, 2, 3 in order and the bye last, the bracketed points before it, and the notes when given. */
function expectRound(state: PodState, r: number, line: string, notes?: PairingNote[]): void {
  const round = state.rounds.find((x) => x.number === r);
  assert.ok(round, `round ${r} is not paired`);
  const told = readRound(line);
  const byeHolder = told.find((m) => m.b === null);
  const want = told.filter((m) => m.b !== null).map((m, i) => [i + 1, m.a, m.b]);
  if (byeHolder) want.push([null, byeHolder.a, null]);
  assert.deepEqual(round.matches.map((m) => [m.table, m.a, m.b]), want, `round ${r} pairings`);
  for (const m of round.matches) {
    if (m.b === null) assert.deepEqual([m.result, m.reportedBy, m.dispute], [BYE_RESULT, null, null], `round ${r}: the bye holds its 2-0 win`);
  }
  const rows = podStandings(state, r - 1).rows;
  for (const m of told) {
    for (const [id, points] of m.before) assert.equal(rows.find((row) => row.player === id)?.points, points, `round ${r}: ${id} before it`);
  }
  if (notes) assert.deepEqual(round.notes, notes, `round ${r} notes`);
}

/** Each match of round r with a result in the list, reported by its first player from their side, or by the host for them. */
function reportRound(state: PodState, r: number, line: string, byHost = false): PodState {
  let s = state;
  for (const m of readRound(line)) {
    if (m.b !== null && m.result !== null) s = step(s, report(byHost ? HOST : as(m.a), r, m.a, m.result));
  }
  return s;
}

/** Starts round r, checks it against the list, and reports its results. */
function playRound(state: PodState, r: number, line: string, notes?: PairingNote[], byHost = false): PodState {
  const s = step(state, start(r));
  expectRound(s, r, line, notes);
  return reportRound(s, r, line, byHost);
}

/** The pod's lot order is the one the fixture prints. */
function lotIs(state: PodState, order: string): void {
  assert.deepEqual(seededOrder(state.seed, 'lot', state.players.map((p) => p.id)), order.split(' '), 'lot order');
}

// ---------- standings tables, read from ENGINE.md ----------

const ENGINE = readFileSync(new URL('../../docs/drafts/ENGINE.md', import.meta.url), 'utf8');

/** The standings table printed under one fixture of ENGINE.md section 22.5, header first, without its rule line. */
function docTable(name: string): string {
  const from = ENGINE.indexOf(`**${name}. `);
  assert.ok(from > 0, `ENGINE.md has no fixture ${name}`);
  const lines = ENGINE.slice(from).split('\n');
  const first = lines.findIndex((line) => line.startsWith('| Place |'));
  assert.ok(first > 0, `${name} has no table`);
  const table: string[] = [];
  for (let i = first; i < lines.length && lines[i].startsWith('|'); i += 1) if (!lines[i].startsWith('| ---')) table.push(lines[i]);
  return table.join('\n');
}

/**
 * Checks rows against a standings table as section 22.5 prints it, column by column. Percentages are
 * printed times 100, so "44.33" is the row value 0.4433. In a pod table a player's notes give their byes,
 * the rounds they missed and their drop, and must match the pod state too. The event table (P8, with no
 * state) prints no notes.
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
    const named = /^(\w+)(?: \((.*)\))?$/.exec(cell('Player') ?? '');
    assert.ok(named, `${at}: cannot read the player`);
    let byes = 0;
    let missed: number[] = [];
    let droppedAfter: number | null = null;
    for (const note of named[2] ? named[2].split(', ') : []) {
      const byeNote = /^(\d+) bye$/.exec(note);
      const miss = /^missed ([\d,]+)$/.exec(note);
      const drop = /^dropped after (\d+)$/.exec(note);
      if (byeNote) byes = Number(byeNote[1]);
      else if (miss) missed = miss[1].split(',').map(Number);
      else if (drop) droppedAfter = Number(drop[1]);
      else assert.fail(`${at}: cannot read the note "${note}"`);
    }
    assert.equal(row.player, named[1], at);
    assert.equal(row.place, Number(cell('Place')), `${at} place`);
    assert.equal(row.points, Number(cell('Pts')), `${at} points`);
    assert.equal(`${row.wins}-${row.losses}-${row.draws}`, cell('W-L-D'), `${at} record`);
    const gameCell = cell('Games');
    if (gameCell !== null) assert.equal(`${row.games.won}-${row.games.lost}-${row.games.drawn}`, gameCell, `${at} games`);
    for (const [name, value] of [['MWP', row.mwp], ['OMW', row.omw], ['GWP', row.gwp], ['OGW', row.ogw]] as const) {
      assert.equal(value, Number(cell(name)!.replace('.', '')) / 10000, `${at} ${name}`);
    }
    const exactOmw = cell('Exact OMW');
    if (exactOmw !== null) assert.equal(row.exact.omw, exactOmw, `${at} exact OMW`);
    if (state) {
      assert.deepEqual([row.byes, row.missed, row.dropped], [byes, missed.length, droppedAfter !== null], `${at} notes`);
      const seat = player(state, row.player);
      assert.deepEqual([seat.missed, seat.droppedAfter], [missed, droppedAfter], `${at}: the pod state disagrees with the notes`);
    }
  });
}

// ---------- the module ----------

test('pod: exports exactly the names of ENGINE.md section 3, with their signatures', () => {
  assert.deepEqual(Object.keys(pod).sort(), [
    'MAX_POD_PLAYERS',
    'MAX_ROUNDS',
    'POD_MESSAGES',
    'applyPodAction',
    'createPod',
    'defaultRounds',
    'pairingInput',
    'readResult',
  ]);
  const typed: [CreatePodFn, DefaultRoundsFn, ReadResultFn, PairingInputFn, ApplyPodActionFn] = [createPod, defaultRounds, readResult, pairingInput, applyPodAction];
  for (const fn of typed) assert.equal(typeof fn, 'function');
  assert.deepEqual([MAX_ROUNDS, MAX_POD_PLAYERS], [10, 128]);
});

test('messages: every refusal code has the sentence of ENGINE.md section 12, in its order', () => {
  const from = ENGINE.indexOf('**`POD_MESSAGES`:**');
  const to = ENGINE.indexOf('## 13. Round 1 pairing');
  assert.ok(from > 0 && to > from, 'ENGINE.md prints the POD_MESSAGES table');
  const table = [...ENGINE.slice(from, to).matchAll(/^\| `([a-z-]+)` \| (.+) \|$/gm)].map((line) => [line[1], line[2]]);
  assert.equal(table.length, 32);
  assert.deepEqual(Object.entries(POD_MESSAGES), table);
});

test('messages: plain sentences with no em or en dashes, and Cube always capitalized', () => {
  for (const [code, message] of Object.entries(POD_MESSAGES)) {
    assert.match(message, /^[A-Z].*\.$/, code);
    assert.doesNotMatch(message, /[\u2013\u2014]/, code);
    assert.doesNotMatch(message, /\bcubes?\b/, code);
  }
});

test('defaultRounds: one round for two players, three for any other count', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 8, 128].map((n) => defaultRounds(n)), [3, 3, 1, 3, 3, 3, 3]);
});

test('applyPodAction: a stray action is refused, never thrown', () => {
  const s = podOf(31, 'Ash Bay Cove Dell');
  for (const stray of [null, 'start-round', { type: 'shuffle', actor: HOST }]) {
    assert.deepEqual(applyPodAction(s, stray as unknown as PodAction), { error: 'no-such-round' }, JSON.stringify(stray));
  }
});

// ---------- createPod ----------

test('createPod: players in seat order with nothing played, rounds by default or as given', () => {
  const out = created({ seed: 2026, players: [{ id: 'Cove', seat: 3 }, { id: 'Ash', seat: 1 }, { id: 'Bay', seat: 7 }] });
  assert.deepEqual(out, {
    seed: 2026,
    plannedRounds: 3,
    players: [
      { id: 'Ash', seat: 1, missed: [], droppedAfter: null },
      { id: 'Cove', seat: 3, missed: [], droppedAfter: null },
      { id: 'Bay', seat: 7, missed: [], droppedAfter: null },
    ],
    rounds: [],
    finished: false,
  });
  // Two players play one round unless the host sets more. The seed is kept as an unsigned 32-bit number.
  const two = created({ seed: 4_294_967_297, players: [{ id: 'Ash', seat: 1 }, { id: 'Bay', seat: 2 }] });
  assert.deepEqual([two.seed, two.plannedRounds], [1, 1]);
  assert.equal(created({ seed: 9, plannedRounds: 5, players: [{ id: 'Ash', seat: 1 }, { id: 'Bay', seat: 2 }] }).plannedRounds, 5);
  // plannedRounds null reads as left out (section 12): the default rounds, and the same pod.
  for (const count of [2, 8]) {
    const got = created({ seed: 9, plannedRounds: null as unknown as number, players: guests(count) });
    assert.deepEqual(got, created({ seed: 9, players: guests(count) }), `${count} players`);
    assert.equal(got.plannedRounds, defaultRounds(count), `${count} players`);
  }
  // The limits themselves are fine, and so is an empty pod (it cannot start a round).
  const full = created({ seed: 1, plannedRounds: MAX_ROUNDS, players: guests(MAX_POD_PLAYERS) });
  assert.deepEqual([full.players.length, full.plannedRounds], [128, 10]);
  assert.equal(created({ seed: 1, players: [{ id: 'Ash', seat: Number.MAX_SAFE_INTEGER }] }).players[0].seat, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(created({ seed: 1, players: [] }), { seed: 1, plannedRounds: 3, players: [], rounds: [], finished: false });
});

test('createPod: bad-pod for repeated ids or seats, a bad seat, the id host, bad rounds, more than 128 players, or players that are not a list of entries with text ids', () => {
  const seats = (...list: [unknown, unknown][]) => list.map(([id, seat]) => ({ id, seat }));
  const bad: unknown[] = [
    { seed: 1, players: seats(['Ash', 1], ['Ash', 2]) },
    { seed: 1, players: seats(['Ash', 1], ['Bay', 1]) },
    // A seat is a whole number from 1 to Number.MAX_SAFE_INTEGER (section 12).
    ...[0, -1, 1.5, '2', Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 1e300, null, undefined].map((seat) => ({ seed: 1, players: seats(['Ash', 1], ['Bay', seat]) })),
    { seed: 1, players: seats(['host', 1]) },
    // Shapes types.ts rules out, refused rather than thrown (section 1): an id that is not text, an entry
    // that is not an object, players that are not a list (left out, null, an object, text), no input.
    { seed: 1, players: seats([7, 1]) },
    { seed: 1, players: seats([null, 1], ['Bay', 2]) },
    { seed: 1, players: [null] },
    { seed: 1, players: [null, { id: 'Bay', seat: 2 }] },
    ...[0, 11, 2.5, '3', Number.NaN, -1].map((plannedRounds) => ({ seed: 1, plannedRounds, players: seats(['Ash', 1], ['Bay', 2]) })),
    { seed: 1, players: guests(MAX_POD_PLAYERS + 1) },
    { seed: 1, players: null },
    { seed: 1, players: {} },
    { seed: 1, players: 'Ash' },
    { seed: 1 },
    null,
  ];
  for (const input of bad) {
    assert.deepEqual(createPod(frozen(input) as CreatePodInput), { error: 'bad-pod' }, JSON.stringify(input)?.slice(0, 120) ?? String(input));
  }
});

// ---------- readResult ----------

test('readResult: games told from either side become a result seen from side a', () => {
  const cases: [ResultInput, 'a' | 'b', MatchResult][] = [
    [{ kind: 'games', won: 2, lost: 0 }, 'a', { winner: 'a', games: games(2, 0) }],
    [{ kind: 'games', won: 2, lost: 0 }, 'b', { winner: 'b', games: games(0, 2) }],
    [{ kind: 'games', won: 2, lost: 1 }, 'b', { winner: 'b', games: games(1, 2) }],
    [{ kind: 'games', won: 1, lost: 2 }, 'a', { winner: 'b', games: games(1, 2) }],
    [{ kind: 'games', won: 0, lost: 2 }, 'b', { winner: 'a', games: games(2, 0) }],
    [{ kind: 'games', won: 1, lost: 1 }, 'a', { winner: 'draw', games: games(1, 1) }],
    [{ kind: 'games', won: 1, lost: 1, drawn: 1 }, 'b', { winner: 'draw', games: games(1, 1, 1) }],
    [{ kind: 'games', won: 0, lost: 0, drawn: 1 }, 'a', { winner: 'draw', games: games(0, 0, 1) }],
    [{ kind: 'games', won: 1, lost: 0 }, 'a', { winner: 'a', games: games(1, 0) }],
    [{ kind: 'games', won: 1, lost: 0, drawn: 1 }, 'b', { winner: 'b', games: games(0, 1, 1) }],
    [{ kind: 'games', won: 0, lost: 1, drawn: 2 }, 'a', { winner: 'b', games: games(0, 1, 2) }],
    // The rule as section 15 writes it: each count inside its own limit.
    [{ kind: 'games', won: 2, lost: 1, drawn: 3 }, 'a', { winner: 'a', games: games(2, 1, 3) }],
  ];
  for (const [input, side, result] of cases) assert.deepEqual(readResult(frozen(input), side), result, `${JSON.stringify(input)} from ${side}`);
});

test('readResult: bare results, intentional draws, concessions and double losses', () => {
  const cases: [ResultInput, 'a' | 'b', MatchResult][] = [
    [{ kind: 'win' }, 'a', { winner: 'a', games: null }],
    [{ kind: 'win' }, 'b', { winner: 'b', games: null }],
    [{ kind: 'loss' }, 'a', { winner: 'b', games: null }],
    [{ kind: 'loss' }, 'b', { winner: 'a', games: null }],
    [{ kind: 'draw' }, 'b', { winner: 'draw', games: null }],
    [{ kind: 'intentional-draw' }, 'a', { winner: 'draw', games: games(0, 0, 3), how: 'intentional-draw' }],
    [{ kind: 'intentional-draw' }, 'b', { winner: 'draw', games: games(0, 0, 3), how: 'intentional-draw' }],
    [{ kind: 'concede' }, 'a', { winner: 'b', games: null, how: 'conceded' }],
    [{ kind: 'concede', won: 0 }, 'b', { winner: 'a', games: null, how: 'conceded' }],
    [{ kind: 'concede', won: 1 }, 'a', { winner: 'b', games: games(1, 2), how: 'conceded' }],
    [{ kind: 'concede', won: 1 }, 'b', { winner: 'a', games: games(2, 1), how: 'conceded' }],
    [{ kind: 'double-loss' }, 'a', { winner: 'neither', games: null }],
    [{ kind: 'double-loss' }, 'b', { winner: 'neither', games: null }],
  ];
  // deepEqual is strict, so a result with no how must have no how key at all.
  for (const [input, side, result] of cases) assert.deepEqual(readResult(frozen(input), side), result, `${JSON.stringify(input)} from ${side}`);
});

test('readResult: null for anything that is not a best-of-three report', () => {
  const bad: unknown[] = [
    { kind: 'games', won: 0, lost: 0 },
    { kind: 'games', won: 0, lost: 0, drawn: 0 },
    { kind: 'games', won: 2, lost: 2 },
    { kind: 'games', won: 2, lost: 2, drawn: 1 },
    { kind: 'games', won: 3, lost: 0 },
    { kind: 'games', won: 0, lost: 3 },
    { kind: 'games', won: 1, lost: 0, drawn: 4 },
    { kind: 'games', won: -1, lost: 2 },
    { kind: 'games', won: 2, lost: 0, drawn: -1 },
    { kind: 'games', won: 1.5, lost: 0 },
    { kind: 'games', won: '2', lost: 0 },
    { kind: 'games', won: Number.NaN, lost: 0 },
    { kind: 'games', won: 2 },
    // drawn is 0 only when left out: null is no whole number (section 15).
    { kind: 'games', won: 1, lost: 1, drawn: null },
    { kind: 'games', won: 2, lost: 0, drawn: null },
    { kind: 'games', won: 1, lost: 0, drawn: '1' },
    { kind: 'tie' },
    { won: 2, lost: 0 },
    'win',
    null,
    undefined,
  ];
  for (const input of bad) assert.equal(readResult(input as ResultInput, 'a'), null, JSON.stringify(input) ?? String(input));
  assert.equal(readResult({ kind: 'win' }, 'c' as 'a'), null, 'a side that is neither a nor b');
  // drawn left out, or set to undefined, counts as 0.
  assert.deepEqual(readResult({ kind: 'games', won: 1, lost: 1, drawn: undefined }, 'a'), { winner: 'draw', games: games(1, 1) });
});

test('report: a games report with drawn null is refused with bad-score, never read as a draw', () => {
  // Round 1: T1 Ash v Cove, T2 Bay v Dell.
  const s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  const nullDrawn = { kind: 'games', won: 1, lost: 1, drawn: null } as unknown as ResultInput;
  assert.equal(refused(s, says('Ash', nullDrawn)), 'bad-score');
  assert.equal(refused(s, report(HOST, 1, 'Ash', nullDrawn)), 'bad-score');
  assert.equal(refused(s, setResult(HOST, 1, 'Ash', nullDrawn)), 'bad-score');
  assert.deepEqual(matchAt(step(s, says('Ash', { kind: 'games', won: 1, lost: 1 })), 1, 1).result, { winner: 'draw', games: games(1, 1) });
});

// ---------- start-round ----------

test('start-round: round 1 pairs across the table by seat, the drawn bye last with its 2-0 win', () => {
  const s = step(podOf(77, 'Ash Bay Cove Dell Elm Fen Glen'), start(1));
  const open = (table: number, a: string, b: string): Match => ({ table, a, b, result: null, reportedBy: null, dispute: null });
  assert.deepEqual(s.rounds, [
    {
      number: 1,
      matches: [open(1, 'Ash', 'Dell'), open(2, 'Bay', 'Elm'), open(3, 'Cove', 'Fen'), { table: null, a: 'Glen', b: null, result: BYE_RESULT, reportedBy: null, dispute: null }],
      stale: false,
      repairs: 0,
      notes: [bye('Glen', 'first-round')],
    },
  ]);
  // On any seed the bye is the last of the 'round 1 bye' draw, and the rest pair across in seat order.
  const ids = ['Ash', 'Bay', 'Cove', 'Dell', 'Elm'];
  for (let seed = 1; seed <= 40; seed += 1) {
    const one = step(podOf(seed, ids.join(' ')), start(1)).rounds[0];
    const drawn = seededOrder(seed, 'round 1 bye', ids)[4];
    const rest = ids.filter((id) => id !== drawn);
    assert.deepEqual(one.matches.map((m) => [m.table, m.a, m.b]), [[1, rest[0], rest[2]], [2, rest[1], rest[3]], [null, drawn, null]], `seed ${seed}`);
  }
});

test('start-round: players who dropped before round 1 sit out, and late players added before it play', () => {
  let s = podOf(33, 'Ash Bay Cove Dell Elm');
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay' });
  assert.equal(player(s, 'Bay').droppedAfter, 0);
  s = step(s, { type: 'add-late', actor: HOST, player: 'Fen' });
  assert.deepEqual(player(s, 'Fen'), { id: 'Fen', seat: 6, missed: [], droppedAfter: null });
  s = step(s, start(1));
  const seated = ['Ash', 'Cove', 'Dell', 'Elm', 'Fen'];
  const drawn = seededOrder(33, 'round 1 bye', seated)[4];
  const rest = seated.filter((id) => id !== drawn);
  expectRound(s, 1, `${rest[0]} v ${rest[2]}, ${rest[1]} v ${rest[3]}, bye ${drawn}`, [bye(drawn, 'first-round')]);
});

test('start-round: host-only, wrong-round, round-open, all-rounds-played, too-few-players, in that order', () => {
  const fresh = podOf(31, 'Ash Bay Cove Dell', 1);
  assert.equal(refused(fresh, { type: 'start-round', actor: as('Ash'), round: 2 }), 'host-only');
  for (const round of [0, 2, -1, 1.5]) assert.equal(refused(fresh, start(round)), 'wrong-round', String(round));
  const one = step(fresh, start(1));
  // A second tap names a round that is no longer next.
  assert.equal(refused(one, start(1)), 'wrong-round');
  assert.equal(refused(one, start(2)), 'round-open');
  assert.equal(refused(hostWins(one, 1), start(2)), 'all-rounds-played');
  // T4's pod: its one round played and Bay dropped after it, so both apply and all-rounds-played comes first.
  const alone = step(hostWins(step(podOf(34, 'Ash Bay'), start(1)), 1), { type: 'drop', actor: HOST, player: 'Bay' });
  assert.equal(refused(alone, start(2)), 'all-rounds-played');
  assert.equal(refused(podOf(1, 'Ash'), start(1)), 'too-few-players');
  assert.equal(refused(created({ seed: 1, players: [] }), start(1)), 'too-few-players');
  assert.equal(refused(step(podOf(1, 'Ash Bay'), { type: 'drop', actor: as('Bay'), player: 'Bay' }), start(1)), 'too-few-players');
});

test('start-round: three players in four rounds, a rematch and a second bye nobody can avoid, noted in that order', () => {
  // Section 19: with 3 rounds each of 3 players has one bye and meets each other player once.
  let s = podOf(3, 'Ash Bay Cove', 4);
  for (let r = 1; r <= 3; r += 1) s = hostWins(step(s, start(r)), r);
  const holders = s.rounds.map((round) => matchAt(s, round.number, null).a);
  assert.deepEqual([...holders].sort(), ['Ash', 'Bay', 'Cove']);
  s = step(s, start(4));
  const [match, byeMatch] = s.rounds[3].matches;
  assert.ok(match.b !== null && byeMatch.b === null);
  assert.deepEqual(s.rounds[3].notes, [rematch(match.a, match.b, 1), bye(byeMatch.a, 'second-bye')]);
});

test('start-round: a rematch note counts every earlier meeting', () => {
  // Section 14 Output: times is how often the pair met before, so the third meeting says times 2.
  let s = podOf(9, 'Ash Bay', 3);
  for (let r = 1; r <= 2; r += 1) s = step(step(s, start(r)), setResult(HOST, r, 'Ash'));
  assert.deepEqual(s.rounds[1].notes, [rematch('Ash', 'Bay', 1)]);
  s = step(s, start(3));
  expectRound(s, 3, 'Ash (6) v Bay (0)', [rematch('Ash', 'Bay', 2)]);
});

test('start-round: the bye note lowest names the last player in ids without a bye, not the last player', () => {
  // Section 14 Output. Round 1: T1 Bay v Dell, T2 Cove v Elm, bye Ash; Bay and Cove win.
  let s = step(podOf(1, 'Ash Bay Cove Dell Elm', 4), start(1));
  s = step(step(s, setResult(HOST, 1, 'Bay')), setResult(HOST, 1, 'Cove'));
  s = playRound(s, 2, 'Ash (3) v Elm (0), Bay (3) v Cove (3), bye Dell', [bye('Dell', 'lowest')]);
  s = step(step(s, setResult(HOST, 2, 'Ash', { kind: 'loss' })), setResult(HOST, 2, 'Bay', { kind: 'loss' }));
  // Dell sorts last but has had a bye, as has Ash above him, so Bay is the lowest who can take one.
  const input = pairingInput(s, 2, s.players.map((p) => p.id));
  assert.deepEqual([input.ids, input.byes], [['Cove', 'Elm', 'Bay', 'Ash', 'Dell'], [0, 0, 0, 1, 1]]);
  s = step(s, start(3));
  expectRound(s, 3, 'Cove (6) v Ash (3), Elm (3) v Dell (3), bye Bay', [bye('Bay', 'lowest')]);
});

test('start-round: above 20 seats a search cut short adds the note search-cut, after the bye note', () => {
  for (const [n, cut] of [[22, false], [25, true]] as const) {
    let s = created({ seed: 1, players: guests(n) });
    s = step(s, start(1));
    for (const m of s.rounds[0].matches) if (m.b !== null) s = step(s, report(HOST, 1, m.a, { kind: 'games', won: 2, lost: 0 }));
    const input = pairingInput(s, 1, s.players.map((p) => p.id));
    const want = pairSwiss(input, 1, 'round 2');
    assert.equal(want.exact, !cut, `${n} players`);
    s = step(s, start(2));
    const matches: (string | number | null)[][] = want.pairs.map(([i, j], k) => [k + 1, input.ids[i], input.ids[j]]);
    if (want.bye !== null) matches.push([null, input.ids[want.bye], null]);
    assert.deepEqual(s.rounds[1].matches.map((m) => [m.table, m.a, m.b]), matches, `${n} players: the pairing as pairSwiss made it`);
    const notes = s.rounds[1].notes;
    assert.equal(notes.length > 0 && notes[notes.length - 1].kind === 'search-cut', cut, `${n} players: ${JSON.stringify(notes)}`);
  }
  // 25 guests, seed 1: the bye note, then search-cut.
  let s = step(created({ seed: 1, players: guests(25) }), start(1));
  for (const m of s.rounds[0].matches) if (m.b !== null) s = step(s, report(HOST, 1, m.a, { kind: 'games', won: 2, lost: 0 }));
  assert.deepEqual(step(s, start(2)).rounds[1].notes, [bye('Guest 21', 'lowest'), { kind: 'search-cut' }]);
});

// ---------- report and set-result ----------

test('report: no-such-round, unknown-player, not-paired, bye, not-your-match, round-closed, bad-score, in that order', () => {
  // Round 1: T1 Bay v Dell, T2 Cove v Elm, bye Ash; Fen arrives late.
  let s = step(podOf(33, 'Ash Bay Cove Dell Elm'), start(1));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Fen' }, [{ kind: 'late', missed: [1] }]);
  assert.equal(refused(s, report(as('Zed'), 2, 'Zed')), 'no-such-round');
  assert.equal(refused(s, report(HOST, 0, 'Bay')), 'no-such-round');
  assert.equal(refused(s, report(as('Zed'), 1, 'Zed')), 'unknown-player');
  assert.equal(refused(s, report(as('Fen'), 1, 'Fen')), 'not-paired');
  assert.equal(refused(s, report(as('Bay'), 1, 'Ash')), 'bye');
  assert.equal(refused(s, report(as('Bay'), 1, 'Dell')), 'not-your-match');
  assert.equal(refused(s, report(as('Bay'), 1, 'Bay', { kind: 'games', won: 3, lost: 0 })), 'bad-score');
  assert.equal(refused(s, report(HOST, 1, 'Bay', { kind: 'games', won: 3, lost: 0 })), 'bad-score');
  // A report has no null: only set-result clears.
  assert.equal(refused(s, report(HOST, 1, 'Bay', null as unknown as ResultInput)), 'bad-score');
  s = step(hostWins(s, 1), start(2));
  assert.equal(refused(s, report(as('Cove'), 1, 'Bay')), 'not-your-match');
  assert.equal(refused(s, report(as('Bay'), 1, 'Bay', { kind: 'games', won: 3, lost: 0 })), 'round-closed');
  assert.equal(refused(s, report(as('Bay'), 1, 'Bay')), 'round-closed');
  // The host may report in any round (here a new score, so round 2 is stale).
  step(s, report(HOST, 1, 'Bay', { kind: 'games', won: 2, lost: 0 }), [{ kind: 'stale', rounds: [2] }]);
});

test('set-result: no-such-round, unknown-player, not-paired, bye, host-only, past-round-clear, bad-score, in that order', () => {
  let s = step(podOf(33, 'Ash Bay Cove Dell Elm'), start(1));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Fen' }, [{ kind: 'late', missed: [1] }]);
  assert.equal(refused(s, setResult(as('Bay'), 2, 'Bay')), 'no-such-round');
  assert.equal(refused(s, setResult(as('Bay'), 1, 'Zed')), 'unknown-player');
  assert.equal(refused(s, setResult(as('Fen'), 1, 'Fen')), 'not-paired');
  assert.equal(refused(s, setResult(as('Ash'), 1, 'Ash')), 'bye');
  assert.equal(refused(s, setResult(as('Bay'), 1, 'Bay')), 'host-only');
  assert.equal(refused(s, setResult(HOST, 1, 'Bay', { kind: 'games', won: 2, lost: 2 })), 'bad-score');
  s = step(hostWins(s, 1), start(2));
  assert.equal(refused(s, setResult(as('Bay'), 1, 'Bay', null)), 'host-only');
  assert.equal(refused(s, setResult(HOST, 1, 'Bay', null)), 'past-round-clear');
  assert.equal(refused(s, setResult(HOST, 1, 'Bay', { kind: 'games', won: 0, lost: 0 })), 'bad-score');
});

test('reports: a first report, agreeing ones, a dispute, corrections, and the host settles it', () => {
  // Round 1: T1 Ash v Cove, T2 Bay v Dell.
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, says('Ash', { kind: 'games', won: 2, lost: 1 }));
  const first: Match = { table: 1, a: 'Ash', b: 'Cove', result: { winner: 'a', games: games(2, 1) }, reportedBy: 'Ash', dispute: null };
  assert.deepEqual(matchAt(s, 1, 1), first);
  // Reports that agree change nothing: the same winner, and the same games or one of them bare.
  s = step(s, says('Cove', { kind: 'loss' }), [{ kind: 'same-report' }]);
  s = step(s, says('Cove', { kind: 'games', won: 1, lost: 2 }), [{ kind: 'same-report' }]);
  s = step(s, says('Ash', { kind: 'win' }), [{ kind: 'same-report' }]);
  assert.deepEqual(matchAt(s, 1, 1), first);
  // Cove disagrees: a dispute, and nothing else changes.
  s = step(s, says('Cove', { kind: 'win' }), [{ kind: 'dispute', round: 1, table: 1 }]);
  const disputed = { result: { winner: 'b', games: null }, by: 'Cove' };
  assert.deepEqual(matchAt(s, 1, 1), { ...first, dispute: disputed });
  // Ash agreeing with the stored result again does not end a dispute Cove raised.
  s = step(s, says('Ash', { kind: 'win' }), [{ kind: 'same-report' }]);
  assert.deepEqual(matchAt(s, 1, 1), { ...first, dispute: disputed });
  // Ash may correct the result. A correction that does not agree with the disputed result leaves the dispute.
  s = step(s, says('Ash', { kind: 'games', won: 2, lost: 0 }));
  assert.deepEqual(matchAt(s, 1, 1), { ...first, result: { winner: 'a', games: games(2, 0) }, dispute: disputed });
  // One that agrees with it clears the dispute.
  s = step(s, says('Ash', { kind: 'loss' }));
  assert.deepEqual(matchAt(s, 1, 1), { ...first, result: { winner: 'b', games: null }, dispute: null });

  // T2: Dell disputes Bay's report, then agrees after all: the dispute clears with no notice.
  s = step(s, says('Bay', { kind: 'games', won: 2, lost: 0 }));
  s = step(s, says('Dell', { kind: 'games', won: 2, lost: 1 }), [{ kind: 'dispute', round: 1, table: 2 }]);
  s = step(s, says('Dell', { kind: 'games', won: 0, lost: 2 }));
  assert.deepEqual(matchAt(s, 1, 2), { table: 2, a: 'Bay', b: 'Dell', result: { winner: 'a', games: games(2, 0) }, reportedBy: 'Bay', dispute: null });
  // Dell disputes again; set-result stores the host's word and clears the dispute.
  s = step(s, says('Dell', { kind: 'win' }), [{ kind: 'dispute', round: 1, table: 2 }]);
  s = step(s, setResult(HOST, 1, 'Dell', { kind: 'games', won: 2, lost: 1 }));
  const settled: Match = { table: 2, a: 'Bay', b: 'Dell', result: { winner: 'b', games: games(1, 2) }, reportedBy: 'host', dispute: null };
  assert.deepEqual(matchAt(s, 1, 2), settled);
  // A player who disagrees with the host raises a dispute too, and a host report settles it like set-result.
  s = step(s, says('Bay', { kind: 'win' }), [{ kind: 'dispute', round: 1, table: 2 }]);
  assert.deepEqual(matchAt(s, 1, 2), { ...settled, dispute: { result: { winner: 'a', games: null }, by: 'Bay' } });
  s = step(s, report(HOST, 1, 'Bay', { kind: 'win' }));
  assert.deepEqual(matchAt(s, 1, 2), { ...settled, result: { winner: 'a', games: null } });
});

test('reports: a bare result takes the score of an agreeing report, keeping its how or taking the new one', () => {
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, says('Ash', { kind: 'concede' }));
  s = step(s, says('Cove', { kind: 'games', won: 2, lost: 0 }), [{ kind: 'same-report' }]);
  assert.deepEqual(matchAt(s, 1, 1), { table: 1, a: 'Ash', b: 'Cove', result: { winner: 'b', games: games(0, 2), how: 'conceded' }, reportedBy: 'Ash', dispute: null });
  s = step(s, says('Bay', { kind: 'draw' }));
  s = step(s, says('Dell', { kind: 'intentional-draw' }), [{ kind: 'same-report' }]);
  assert.deepEqual(matchAt(s, 1, 2).result, { winner: 'draw', games: games(0, 0, 3), how: 'intentional-draw' });
  assert.equal(matchAt(s, 1, 2).reportedBy, 'Bay');
});

test('reports: a bare drop concession takes the score of an agreeing report and stays a drop concession', () => {
  // Section 15 keeps the stored how when both have one; the how decides what a reinstate reopens (section 16).
  // Round 1: T1 Ash v Cove, T2 Bay v Dell. Bay drops himself, then reports a concession with a game won.
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  s = step(s, says('Bay', { kind: 'concede', won: 1 }), [{ kind: 'same-report' }]);
  assert.deepEqual(matchAt(s, 1, 2), { table: 2, a: 'Bay', b: 'Dell', result: { winner: 'b', games: games(1, 2), how: 'dropped' }, reportedBy: 'Bay', dispute: null });
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Bay' }, [{ kind: 'reopened', round: 1, table: 2 }]);
  assert.deepEqual(matchAt(s, 1, 2), { table: 2, a: 'Bay', b: 'Dell', result: null, reportedBy: null, dispute: null });
});

test('reports: a second disagreeing report replaces the open dispute', () => {
  // Section 15: each later report that disagrees raises a dispute with its own result, so the host settles the latest claim.
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, says('Ash', { kind: 'games', won: 2, lost: 1 }));
  s = step(s, says('Cove', { kind: 'win' }), [{ kind: 'dispute', round: 1, table: 1 }]);
  s = step(s, says('Cove', { kind: 'draw' }), [{ kind: 'dispute', round: 1, table: 1 }]);
  assert.deepEqual(matchAt(s, 1, 1), {
    table: 1,
    a: 'Ash',
    b: 'Cove',
    result: { winner: 'a', games: games(2, 1) },
    reportedBy: 'Ash',
    dispute: { result: { winner: 'draw', games: null }, by: 'Cove' },
  });
});

test('reports: a correction that agrees with the disputed result clears it, the same as the other order', () => {
  // Section 15, as fixed at build time (engine testers). Round 1: T1 Ash v Cove, T2 Bay v Dell.
  const base = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  /** Ash's first report, Cove's that disagrees, then Ash's correction; and the correction first, Cove's after it. */
  const both = (first: ResultInput, cove: ResultInput, correction: ResultInput): [PodState, PodState] => {
    let s = step(base, says('Ash', first));
    s = step(s, says('Cove', cove), [{ kind: 'dispute', round: 1, table: 1 }]);
    s = step(s, says('Ash', correction));
    const other = step(step(base, says('Ash', correction)), says('Cove', cove), [{ kind: 'same-report' }]);
    return [s, other];
  };
  const agreed = (result: MatchResult): Match => ({ table: 1, a: 'Ash', b: 'Cove', result, reportedBy: 'Ash', dispute: null });
  // Ash reports 2-1, Cove a bare win, Ash corrects to 1-2: the correction is stored as given.
  let [s, other] = both({ kind: 'games', won: 2, lost: 1 }, { kind: 'win' }, { kind: 'games', won: 1, lost: 2 });
  assert.deepEqual([matchAt(s, 1, 1), matchAt(other, 1, 1)], [agreed({ winner: 'b', games: games(1, 2) }), agreed({ winner: 'b', games: games(1, 2) })]);
  // No dispute is left, so finish waits only for T2.
  assert.equal(refused(s, finish), 'round-open');
  assert.equal(step(step(s, says('Bay', { kind: 'win' })), finish).finished, true);
  // Ash reports 2-0, Cove 2-1, Ash corrects to a bare loss: the stored result takes Cove's score.
  [s, other] = both({ kind: 'games', won: 2, lost: 0 }, { kind: 'games', won: 2, lost: 1 }, { kind: 'loss' });
  assert.deepEqual([matchAt(s, 1, 1), matchAt(other, 1, 1)], [agreed({ winner: 'b', games: games(1, 2) }), agreed({ winner: 'b', games: games(1, 2) })]);
  assert.equal(step(step(s, says('Bay', { kind: 'win' })), finish).finished, true);
  // A bare correction keeps its own how, or takes the disputed one's.
  [s, other] = both({ kind: 'games', won: 2, lost: 0 }, { kind: 'games', won: 2, lost: 1 }, { kind: 'concede' });
  assert.deepEqual([matchAt(s, 1, 1), matchAt(other, 1, 1)], [agreed({ winner: 'b', games: games(1, 2), how: 'conceded' }), agreed({ winner: 'b', games: games(1, 2), how: 'conceded' })]);
  [s, other] = both({ kind: 'games', won: 2, lost: 0 }, { kind: 'intentional-draw' }, { kind: 'draw' });
  const drawn = agreed({ winner: 'draw', games: games(0, 0, 3), how: 'intentional-draw' });
  assert.deepEqual([matchAt(s, 1, 1), matchAt(other, 1, 1)], [drawn, drawn]);
  // A correction with its own score is stored as given, how included.
  [s, other] = both({ kind: 'games', won: 2, lost: 0 }, { kind: 'win' }, { kind: 'concede', won: 1 });
  assert.deepEqual([matchAt(s, 1, 1), matchAt(other, 1, 1)], [agreed({ winner: 'b', games: games(1, 2), how: 'conceded' }), agreed({ winner: 'b', games: games(1, 2), how: 'conceded' })]);
});

test('set-result: null clears a result, its reporter and a dispute, in the latest round only', () => {
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, says('Ash', { kind: 'games', won: 2, lost: 1 }));
  s = step(s, says('Cove', { kind: 'win' }), [{ kind: 'dispute', round: 1, table: 1 }]);
  s = step(s, setResult(HOST, 1, 'Cove', null));
  assert.deepEqual(matchAt(s, 1, 1), { table: 1, a: 'Ash', b: 'Cove', result: null, reportedBy: null, dispute: null });
  // Anyone in the match may report afresh.
  s = step(s, says('Cove', { kind: 'win' }));
  assert.deepEqual([matchAt(s, 1, 1).result, matchAt(s, 1, 1).reportedBy], [{ winner: 'b', games: null }, 'Cove']);
  s = step(hostWins(s, 1), start(2));
  assert.equal(refused(s, setResult(HOST, 1, 'Cove', null)), 'past-round-clear');
});

test('set-result: a match with a dropped player keeps a result, so no dropped player waits in an open match', () => {
  // Pods property 5 (ENGINE.md section 23). The host can change such a result, or reinstate the player.
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  assert.equal(refused(s, setResult(HOST, 1, 'Dell', null)), 'dropped');
  assert.equal(refused(s, setResult(HOST, 1, 'Bay', null)), 'dropped');
  assert.deepEqual(matchAt(step(s, setResult(HOST, 1, 'Dell', { kind: 'games', won: 2, lost: 0 })), 1, 2).result, { winner: 'b', games: games(0, 2) });
  // A player who drops after their match was reported.
  s = step(s, says('Ash', { kind: 'games', won: 2, lost: 0 }));
  s = step(s, { type: 'drop', actor: as('Ash'), player: 'Ash' });
  assert.equal(refused(s, setResult(HOST, 1, 'Cove', null)), 'dropped');
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Ash' });
  s = step(s, setResult(HOST, 1, 'Cove', null));
  assert.equal(matchAt(s, 1, 1).result, null);
  // In a finished round past-round-clear comes first, though Bay has dropped (section 12 order, engine wave 2).
  s = step(hostWins(s, 1), start(2));
  assert.equal(refused(s, setResult(HOST, 1, 'Dell', null)), 'past-round-clear');
});

test('stale: a changed winner or score in an earlier round marks every later round, and says which', () => {
  let s = podOf(31, 'Ash Bay Cove Dell', 4);
  s = step(hostWins(step(hostWins(step(s, start(1)), 1), start(2)), 2), start(3));
  // The same result again changes nothing.
  s = step(s, setResult(HOST, 1, 'Ash', { kind: 'games', won: 2, lost: 1 }));
  assert.deepEqual(s.rounds.map((round) => round.stale), [false, false, false]);
  // Only the score changes: still a change.
  const leader = s.rounds[1].matches[0].a;
  s = step(s, setResult(HOST, 2, leader, { kind: 'games', won: 2, lost: 0 }), [{ kind: 'stale', rounds: [3] }]);
  assert.deepEqual(s.rounds.map((round) => round.stale), [false, false, true]);
  // The winner changes in round 1: rounds 2 and 3, the one already stale included.
  s = step(s, report(HOST, 1, 'Ash', { kind: 'loss' }), [{ kind: 'stale', rounds: [2, 3] }]);
  assert.deepEqual(s.rounds.map((round) => round.stale), [false, true, true]);
  // A change in the latest round makes nothing stale. Nothing is paired again by itself.
  const third = s.rounds[2].matches.map((m) => [m.a, m.b]);
  s = step(s, report(HOST, 3, s.rounds[2].matches[0].a, { kind: 'loss' }));
  assert.deepEqual(s.rounds[2].matches.map((m) => [m.a, m.b]), third);
  // A stale round does not block the next one.
  s = step(hostWins(s, 3), start(4));
  assert.deepEqual(s.rounds.map((round) => round.stale), [false, true, true, false]);
});

test('stale: a change two rounds back marks both later rounds, neither stale before', () => {
  // Section 15: every later round, not only the next one. Round 1: T1 Ash v Cove, T2 Bay v Dell.
  let s = playRound(podOf(4, 'Ash Bay Cove Dell'), 1, 'Ash v Cove 2-1, Bay v Dell 2-1', [], true);
  s = playRound(s, 2, 'Ash (3) v Bay (3) 2-1, Dell (0) v Cove (0) 2-1', [], true);
  s = step(s, start(3));
  assert.deepEqual(s.rounds.map((round) => round.stale), [false, false, false]);
  s = step(s, setResult(HOST, 1, 'Ash', { kind: 'loss' }), [{ kind: 'stale', rounds: [2, 3] }]);
  assert.deepEqual(s.rounds.map((round) => round.stale), [false, true, true]);
});

test('disputes: an open dispute blocks only finish', () => {
  let s = step(podOf(31, 'Ash Bay Cove Dell', 2), start(1));
  s = step(s, says('Ash', { kind: 'games', won: 2, lost: 0 }));
  s = step(s, says('Cove', { kind: 'win' }), [{ kind: 'dispute', round: 1, table: 1 }]);
  s = step(s, says('Bay', { kind: 'games', won: 2, lost: 0 }));
  // The disputed match has a result, so round 1 is complete and round 2 starts.
  s = hostWins(step(s, start(2)), 2);
  assert.equal(refused(s, finish), 'open-dispute');
  s = step(s, setResult(HOST, 1, 'Ash', { kind: 'games', won: 2, lost: 0 }));
  assert.equal(step(s, finish).finished, true);
});

// ---------- drop and reinstate ----------

test('drop: the opponent wins a match still in play, 2-1 when the player won a game, reported by whoever dropped them', () => {
  // Round 1: T1 Ash v Cove, T2 Bay v Dell.
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay', won: 1 }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  assert.deepEqual(matchAt(s, 1, 2), { table: 2, a: 'Bay', b: 'Dell', result: { winner: 'b', games: games(1, 2), how: 'dropped' }, reportedBy: 'Bay', dispute: null });
  s = step(s, { type: 'drop', actor: HOST, player: 'Cove' }, [{ kind: 'conceded', round: 1, winner: 'Ash' }]);
  assert.deepEqual(matchAt(s, 1, 1), { table: 1, a: 'Ash', b: 'Cove', result: { winner: 'a', games: null, how: 'dropped' }, reportedBy: 'host', dispute: null });
  // The rounds so far still count for them, and they are not paired again.
  assert.deepEqual(s.players.map((p) => [p.id, p.droppedAfter]), [['Ash', null], ['Bay', 1], ['Cove', 1], ['Dell', null]]);
  s = step(s, start(2));
  assert.deepEqual(s.rounds[1].matches.map((m) => [m.a, m.b]), [['Ash', 'Dell']]);
  const rows = podStandings(s, 1).rows;
  const rowOf = (id: string) => rows.find((row) => row.player === id);
  assert.deepEqual(['Ash', 'Bay', 'Cove', 'Dell'].map((id) => [id, rowOf(id)?.points, rowOf(id)?.dropped]), [
    ['Ash', 3, false],
    ['Bay', 0, true],
    ['Cove', 0, true],
    ['Dell', 3, false],
  ]);
  // A drop after the match has a result changes no result.
  s = step(s, report(as('Ash'), 2, 'Ash', { kind: 'games', won: 2, lost: 0 }));
  s = step(s, { type: 'drop', actor: as('Dell'), player: 'Dell' });
  assert.deepEqual(matchAt(s, 2, 1).result, { winner: 'a', games: games(2, 0) });
});

test('drop: a bye stays with a player who drops, and a drop before round 1 counts as after round 0', () => {
  let s = step(podOf(33, 'Ash Bay Cove Dell Elm'), start(1));
  s = step(s, { type: 'drop', actor: as('Ash'), player: 'Ash' });
  assert.deepEqual([matchAt(s, 1, null).a, matchAt(s, 1, null).result, player(s, 'Ash').droppedAfter], ['Ash', BYE_RESULT, 1]);
  assert.equal(step(podOf(33, 'Ash Bay'), { type: 'drop', actor: HOST, player: 'Bay' }).players[1].droppedAfter, 0);
});

test('drop: unknown-player, host-only, dropped, in that order', () => {
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  assert.equal(refused(s, { type: 'drop', actor: as('Ash'), player: 'Zed' }), 'unknown-player');
  assert.equal(refused(s, { type: 'drop', actor: as('Ash'), player: 'Bay' }), 'host-only');
  s = step(s, { type: 'drop', actor: HOST, player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  assert.equal(refused(s, { type: 'drop', actor: as('Ash'), player: 'Bay' }), 'host-only');
  assert.equal(refused(s, { type: 'drop', actor: as('Bay'), player: 'Bay' }), 'dropped');
  assert.equal(refused(s, { type: 'drop', actor: HOST, player: 'Bay' }), 'dropped');
});

test('reinstate: a drop in the latest round reopens its concession while it is still one', () => {
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  const open: Match = { table: 2, a: 'Bay', b: 'Dell', result: null, reportedBy: null, dispute: null };
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay', won: 1 }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Bay' }, [{ kind: 'reopened', round: 1, table: 2 }]);
  assert.deepEqual([matchAt(s, 1, 2), player(s, 'Bay')], [open, { id: 'Bay', seat: 2, missed: [], droppedAfter: null }]);
  // Dell confirming it with a score keeps it a drop concession, so it reopens.
  s = step(s, { type: 'drop', actor: HOST, player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  s = step(s, says('Dell', { kind: 'games', won: 2, lost: 0 }), [{ kind: 'same-report' }]);
  assert.deepEqual(matchAt(s, 1, 2).result, { winner: 'b', games: games(0, 2), how: 'dropped' });
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Bay' }, [{ kind: 'reopened', round: 1, table: 2 }]);
  assert.deepEqual(matchAt(s, 1, 2), open);
  // A dispute on the concession goes with it: the match is open again, as if never reported.
  s = step(s, { type: 'drop', actor: HOST, player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  s = step(s, says('Dell', { kind: 'loss' }), [{ kind: 'dispute', round: 1, table: 2 }]);
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Bay' }, [{ kind: 'reopened', round: 1, table: 2 }]);
  assert.deepEqual(matchAt(s, 1, 2), open);
  // Once the host has set another result it stays.
  s = step(s, { type: 'drop', actor: HOST, player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  s = step(s, setResult(HOST, 1, 'Dell', { kind: 'games', won: 2, lost: 1 }));
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Bay' });
  assert.deepEqual(matchAt(s, 1, 2).result, { winner: 'b', games: games(1, 2) });
});

test('reinstate: the concession stands when the opponent has dropped since', () => {
  // Reopening it would leave a dropped player in an open match (pods property 5).
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  s = step(s, { type: 'drop', actor: as('Dell'), player: 'Dell' });
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Bay' });
  assert.deepEqual([matchAt(s, 1, 2).result, player(s, 'Bay').droppedAfter], [{ winner: 'b', games: null, how: 'dropped' }, null]);
});

test('reinstate: with both players dropped, reinstating the opponent first reopens the concession', () => {
  // The host's way to reopen it (sections 15 and 16, as fixed at build time, engine wave 2): a clear is refused.
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  s = step(s, { type: 'drop', actor: as('Dell'), player: 'Dell' });
  assert.equal(refused(s, setResult(HOST, 1, 'Bay', null)), 'dropped');
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Dell' });
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Bay' }, [{ kind: 'reopened', round: 1, table: 2 }]);
  assert.deepEqual(matchAt(s, 1, 2), { table: 2, a: 'Bay', b: 'Dell', result: null, reportedBy: null, dispute: null });
});

test('reinstate: rounds after the drop with no match count as missed, and the player is paired again', () => {
  // Round 1: T1 Bay v Dell, T2 Cove v Elm, bye Ash.
  let s = hostWins(step(podOf(33, 'Ash Bay Cove Dell Elm'), start(1)), 1);
  s = step(s, { type: 'drop', actor: as('Cove'), player: 'Cove' });
  s = step(s, start(2));
  assert.equal(s.rounds[1].matches.some((m) => m.a === 'Cove' || m.b === 'Cove'), false);
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Cove' }, [{ kind: 'late', missed: [2] }]);
  assert.deepEqual(player(s, 'Cove'), { id: 'Cove', seat: 3, missed: [2], droppedAfter: null });
  s = hostWins(s, 2);
  // A drop between rounds, reinstated before the next round starts, misses nothing.
  s = step(s, { type: 'drop', actor: as('Ash'), player: 'Ash' });
  assert.equal(player(s, 'Ash').droppedAfter, 2);
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Ash' });
  assert.deepEqual(player(s, 'Ash').missed, []);
  s = step(s, start(3));
  const third = s.rounds[2].matches.flatMap((m) => [m.a, m.b]);
  assert.deepEqual([third.includes('Cove'), third.includes('Ash')], [true, true]);
  const row = podStandings(s, 2).rows.find((x) => x.player === 'Cove');
  assert.deepEqual([row?.missed, row?.points], [1, 3]);
});

test('reinstate: notice late only when rounds join missed, and then with the whole missed list', () => {
  // Section 16, as fixed at build time (engine wave 2). Elm arrives late, so round 1 is already missed.
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Elm' }, [{ kind: 'late', missed: [1] }]);
  s = hostWins(step(hostWins(s, 1), start(2)), 2);
  // Dropped and reinstated between rounds: no round joins, so no notice, though Elm still has a missed round.
  s = step(s, { type: 'drop', actor: as('Elm'), player: 'Elm' });
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Elm' });
  assert.deepEqual(player(s, 'Elm').missed, [1]);
  // Dropped again and reinstated after round 3 is paired: round 3 joins, and the notice lists every missed round.
  s = step(step(s, { type: 'drop', actor: as('Elm'), player: 'Elm' }), start(3));
  s = step(s, { type: 'reinstate', actor: HOST, player: 'Elm' }, [{ kind: 'late', missed: [1, 3] }]);
});

test('reinstate: host-only, unknown-player, not-dropped, in that order', () => {
  const s = step(podOf(31, 'Ash Bay Cove Dell'), { type: 'drop', actor: HOST, player: 'Bay' });
  assert.equal(refused(s, { type: 'reinstate', actor: as('Bay'), player: 'Zed' }), 'host-only');
  assert.equal(refused(s, { type: 'reinstate', actor: HOST, player: 'Zed' }), 'unknown-player');
  assert.equal(refused(s, { type: 'reinstate', actor: HOST, player: 'Ash' }), 'not-dropped');
  assert.equal(step(s, { type: 'reinstate', actor: HOST, player: 'Bay' }).players[1].droppedAfter, null);
});

// ---------- add-late, remove, set-rounds ----------

test('add-late: one past the highest seat or a free one, players kept in seat order, every round so far missed', () => {
  let s = created({ seed: 5, players: [{ id: 'Ash', seat: 1 }, { id: 'Bay', seat: 2 }, { id: 'Cove', seat: 4 }, { id: 'Dell', seat: 7 }] });
  s = step(s, { type: 'add-late', actor: HOST, player: 'Elm', seat: 3 });
  s = step(s, { type: 'add-late', actor: HOST, player: 'Fen' });
  assert.deepEqual(s.players.map((p) => [p.id, p.seat, p.missed]), [
    ['Ash', 1, []],
    ['Bay', 2, []],
    ['Elm', 3, []],
    ['Cove', 4, []],
    ['Dell', 7, []],
    ['Fen', 8, []],
  ]);
  s = step(s, start(1));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Glen' }, [{ kind: 'late', missed: [1] }]);
  s = step(hostWins(s, 1), start(2));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Heath', seat: 5 }, [{ kind: 'late', missed: [1, 2] }]);
  assert.deepEqual([player(s, 'Glen').seat, player(s, 'Heath').seat, player(s, 'Heath').missed], [9, 5, [1, 2]]);
  // Each missed round counts as a 0-2 loss.
  const row = podStandings(s).rows.find((x) => x.player === 'Heath');
  assert.deepEqual([row?.missed, row?.losses, row?.games], [2, 2, { won: 0, lost: 4, drawn: 0 }]);
});

test('add-late: host-only, duplicate-player, bad-pod, pod-full, seat-taken, in that order', () => {
  const s = podOf(31, 'Ash Bay Cove Dell');
  const late = (actor: Actor, id: string, seat?: number): PodAction => ({ type: 'add-late', actor, player: id, seat });
  assert.equal(refused(s, late(as('Ash'), 'Ash')), 'host-only');
  assert.equal(refused(s, late(HOST, 'Ash', 1)), 'duplicate-player');
  assert.equal(refused(step(s, { type: 'drop', actor: HOST, player: 'Bay' }), late(HOST, 'Bay')), 'duplicate-player');
  assert.equal(refused(s, late(HOST, 'host', 1)), 'bad-pod');
  assert.equal(refused(s, late(HOST, 5 as unknown as string)), 'bad-pod');
  // A seat given that is not a whole number of at least 1 is no seat, as createPod refuses it; checked before pod-full.
  for (const seat of [0, -2, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '3']) {
    assert.equal(refused(s, late(HOST, 'Zed', seat as number)), 'bad-pod', String(seat));
  }
  const full = created({ seed: 1, players: guests(MAX_POD_PLAYERS) });
  assert.equal(refused(full, late(HOST, 'Zed', 0)), 'bad-pod');
  assert.equal(refused(full, late(HOST, 'Zed', 1)), 'pod-full');
  assert.equal(refused(full, late(HOST, 'Zed')), 'pod-full');
  // seat-taken only for a seat a player in the pod holds, a dropped player included.
  for (const seat of [1, 4]) assert.equal(refused(s, late(HOST, 'Zed', seat)), 'seat-taken', String(seat));
  assert.equal(refused(step(s, { type: 'drop', actor: HOST, player: 'Bay' }), late(HOST, 'Zed', 2)), 'seat-taken');
  // With no seat given (missing or null) the late player takes one past the highest.
  const lastSeat = step(created({ seed: 1, players: guests(MAX_POD_PLAYERS - 1) }), late(HOST, 'Zed'));
  assert.deepEqual([lastSeat.players.length, player(lastSeat, 'Zed').seat], [MAX_POD_PLAYERS, MAX_POD_PLAYERS]);
  assert.equal(player(step(s, { type: 'add-late', actor: HOST, player: 'Zed', seat: null as unknown as number }), 'Zed').seat, 5);
  // One past the highest must be a seat number too.
  const top = created({ seed: 1, players: [{ id: 'Ash', seat: Number.MAX_SAFE_INTEGER }] });
  assert.equal(refused(top, late(HOST, 'Zed')), 'bad-pod');
  assert.equal(player(step(top, late(HOST, 'Zed', 1)), 'Zed').seat, 1);
});

test('add-late: a seat freed by remove before round 1 is free again', () => {
  // Section 16: a free seat is one no player in the pod holds.
  const s = step(podOf(31, 'Ash Bay Cove'), { type: 'remove', actor: HOST, player: 'Cove' });
  assert.equal(player(step(s, { type: 'add-late', actor: HOST, player: 'Dell' }), 'Dell').seat, 3);
  assert.equal(player(step(s, { type: 'add-late', actor: HOST, player: 'Dell', seat: 3 }), 'Dell').seat, 3);
});

test('remove: only before round 1, and only a player in the pod', () => {
  const s = podOf(31, 'Ash Bay Cove Dell');
  assert.equal(refused(s, { type: 'remove', actor: as('Ash'), player: 'Ash' }), 'host-only');
  assert.equal(refused(s, { type: 'remove', actor: HOST, player: 'Zed' }), 'unknown-player');
  assert.deepEqual(step(s, { type: 'remove', actor: HOST, player: 'Bay' }).players.map((p) => p.id), ['Ash', 'Cove', 'Dell']);
  const started = step(s, start(1));
  assert.equal(refused(started, { type: 'remove', actor: HOST, player: 'Zed' }), 'rounds-started');
  assert.equal(refused(started, { type: 'remove', actor: HOST, player: 'Bay' }), 'rounds-started');
});

test('set-rounds: 1 to 10, set before round 1 only', () => {
  const s = podOf(31, 'Ash Bay Cove Dell');
  for (const rounds of [1, 5, 10]) assert.equal(step(s, { type: 'set-rounds', actor: HOST, rounds }).plannedRounds, rounds);
  for (const rounds of [0, 11, 2.5, -3, Number.NaN]) assert.equal(refused(s, { type: 'set-rounds', actor: HOST, rounds }), 'bad-rounds', String(rounds));
  assert.equal(refused(s, { type: 'set-rounds', actor: as('Ash'), rounds: 5 }), 'host-only');
  assert.equal(refused(step(s, start(1)), { type: 'set-rounds', actor: HOST, rounds: 99 }), 'rounds-locked');
});

// ---------- undo-round ----------

test('undo-round: takes away the latest round, its missed entries, and drops during it', () => {
  // Round 1: T1 Bay v Dell, T2 Cove v Elm, bye Ash.
  let s = step(hostWins(step(podOf(33, 'Ash Bay Cove Dell Elm'), start(1)), 1), start(2));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Fen' }, [{ kind: 'late', missed: [1, 2] }]);
  const { a: dropper, b: opponent } = matchAt(s, 2, 1);
  assert.ok(opponent !== null);
  s = step(s, { type: 'drop', actor: HOST, player: dropper }, [{ kind: 'conceded', round: 2, winner: opponent }]);
  s = step(s, { type: 'undo-round', actor: HOST, round: 2 });
  assert.deepEqual([s.rounds.length, player(s, 'Fen').missed, player(s, dropper).droppedAfter], [1, [1], 1]);
  // A second tap names a round that is gone.
  assert.equal(refused(s, { type: 'undo-round', actor: HOST, round: 2 }), 'wrong-round');
  // Round 2 again, with Fen and without the player who dropped.
  s = step(s, start(2));
  const playing = s.rounds[1].matches.flatMap((m) => [m.a, m.b]);
  assert.deepEqual([playing.includes('Fen'), playing.includes(dropper)], [true, false]);
  s = step(step(s, { type: 'undo-round', actor: HOST, round: 2 }), { type: 'undo-round', actor: HOST, round: 1 });
  assert.deepEqual([s.rounds, player(s, 'Fen').missed, player(s, dropper).droppedAfter], [[], [], 0]);
  assert.equal(refused(s, { type: 'undo-round', actor: as('Ash'), round: 1 }), 'host-only');
  assert.equal(refused(s, { type: 'undo-round', actor: HOST, round: 1 }), 'nothing-to-undo');
});

// ---------- repair ----------

test('repair: host-only, no-such-round, wrong-round, round-complete, then the pool, in that order', () => {
  const fresh = podOf(33, 'Ash Bay Cove Dell Elm');
  assert.equal(refused(fresh, repair(as('Ash'), 1)), 'host-only');
  assert.equal(refused(fresh, repair(HOST, 1)), 'no-such-round');
  // Round 1: T1 Bay v Dell, T2 Cove v Elm, bye Ash; Fen arrives late.
  let s = step(fresh, start(1));
  // Once a round is paired, any other number is wrong-round, whether that round was undone or never paired (section 12).
  for (const round of [2, 0, 7]) assert.equal(refused(s, repair(HOST, round)), 'wrong-round', String(round));
  const undone = step(step(hostWins(s, 1), start(2)), { type: 'undo-round', actor: HOST, round: 2 });
  assert.equal(refused(undone, repair(HOST, 2)), 'wrong-round');
  s = step(s, { type: 'add-late', actor: HOST, player: 'Fen' }, [{ kind: 'late', missed: [1] }]);
  s = step(s, report(as('Bay'), 1, 'Bay'));
  // reopen names a player with a match this round; a match with a result stays.
  assert.equal(refused(s, repair(HOST, 1, { reopen: ['Zed'] })), 'unknown-player');
  assert.equal(refused(s, repair(HOST, 1, { reopen: ['Fen'] })), 'not-paired');
  assert.equal(refused(s, repair(HOST, 1, { reopen: ['Dell'], pullIn: ['Zed'] })), 'match-has-result');
  // pullIn names a player who has not dropped and missed this round.
  assert.equal(refused(s, repair(HOST, 1, { pullIn: ['Zed'] })), 'unknown-player');
  assert.equal(refused(s, repair(HOST, 1, { pullIn: ['Cove'] })), 'in-round');
  assert.equal(refused(step(s, { type: 'drop', actor: HOST, player: 'Fen' }), repair(HOST, 1, { pullIn: ['Fen'] })), 'dropped');
  // A bye named in reopen is skipped, and the pool is checked before the bye joins it.
  assert.equal(refused(s, repair(HOST, 1, { reopen: ['Ash'] })), 'nothing-to-repair');
  assert.equal(refused(s, repair(HOST, 1)), 'nothing-to-repair');
  // A complete round is refused before anything in the lists is looked at.
  s = step(s, report(as('Cove'), 1, 'Cove'));
  assert.equal(refused(s, repair(HOST, 1, { reopen: ['Zed'], pullIn: ['Fen'] })), 'round-complete');
});

test('repair: reopened matches are paired again on their own tables, labeled by repair count', () => {
  // Round 1: T1 Ash v Dell, T2 Bay v Elm, T3 Cove v Fen.
  let s = step(podOf(6, 'Ash Bay Cove Dell Elm Fen'), start(1));
  s = step(s, report(as('Bay'), 1, 'Bay', { kind: 'games', won: 2, lost: 1 }));
  for (const n of [1, 2]) {
    const pool = ['Ash', 'Dell', 'Cove', 'Fen'];
    // Naming both players of a match reopens it once.
    s = step(s, repair(HOST, 1, { reopen: ['Ash', 'Cove', 'Dell'] }));
    const input = pairingInput(s, 0, pool);
    const want = pairSwiss(input, 6, `round 1 repair ${n}`);
    const [x, y] = want.pairs.map(([i, j]) => [input.ids[i], input.ids[j]]);
    const round = s.rounds[0];
    assert.deepEqual(round.matches.map((m) => [m.table, m.a, m.b, m.result]), [
      [1, x[0], x[1], null],
      [2, 'Bay', 'Elm', { winner: 'a', games: games(2, 1) }],
      [3, y[0], y[1], null],
    ], `repair ${n}`);
    assert.deepEqual([round.repairs, round.notes], [n, []], `repair ${n}`);
  }
});

test('repair: a late player in a round with a bye takes a new table after the highest', () => {
  // Round 1: T1 Ash v Dell, T2 Bay v Elm, T3 Cove v Fen, bye Glen.
  let s = step(podOf(77, 'Ash Bay Cove Dell Elm Fen Glen'), start(1));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Heath' }, [{ kind: 'late', missed: [1] }]);
  s = step(s, repair(HOST, 1, { pullIn: ['Heath'] }));
  const [a, b] = seededOrder(77, 'lot', ['Glen', 'Heath']);
  expectRound(s, 1, `Ash v Dell, Bay v Elm, Cove v Fen, ${a} v ${b}`, []);
  assert.deepEqual([player(s, 'Heath').missed, s.rounds[0].repairs], [[], 1]);
});

test('repair: when the freed tables run out, new ones come after the highest table, freed ones included', () => {
  // Section 16 step 8. P1's round 1: T1 Ash v Elm, T2 Bay v Fen, T3 Cove v Glen, T4 Dell v Heath; Ivy and Jay arrive late.
  let s = step(podOf(2026, 'Ash Bay Cove Dell Elm Fen Glen Heath'), start(1));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Ivy' }, [{ kind: 'late', missed: [1] }]);
  s = step(s, { type: 'add-late', actor: HOST, player: 'Jay' }, [{ kind: 'late', missed: [1] }]);
  // Reopening T3 and T4 frees two tables for three new matches: the third takes T5, after the freed T4.
  s = step(s, repair(HOST, 1, { reopen: ['Cove', 'Dell'], pullIn: ['Ivy', 'Jay'] }));
  assert.deepEqual(pairingInput(s, 0, ['Cove', 'Glen', 'Dell', 'Heath', 'Ivy', 'Jay'], new Set(['Ivy', 'Jay'])).ids, ['Heath', 'Dell', 'Ivy', 'Cove', 'Jay', 'Glen']);
  expectRound(s, 1, 'Ash v Elm, Bay v Fen, Heath v Cove, Dell v Jay, Ivy v Glen', []);
  assert.deepEqual([s.rounds[0].repairs, player(s, 'Ivy').missed, player(s, 'Jay').missed], [1, [], []]);
});

test('repair: the notes list rematches across the whole round, kept matches included', () => {
  // Section 16 step 8. P6 through round 3, then round 4: T1 Cove v Ash, T2 Dell v Bay, both rematches.
  let s = playRound(podOf(44, 'Ash Bay Cove Dell', 4), 1, 'Ash v Cove 1-2, Bay v Dell 1-2', []);
  s = playRound(s, 2, 'Dell (3) v Cove (3) 1-2, Ash (0) v Bay (0) 2-1', []);
  s = playRound(s, 3, 'Cove (6) v Bay (0) 2-0, Dell (3) v Ash (3) 1-2', []);
  const notes = [rematch('Cove', 'Ash', 1), rematch('Dell', 'Bay', 1)];
  s = step(s, start(4));
  expectRound(s, 4, 'Cove (9) v Ash (6), Dell (3) v Bay (0)', notes);
  // The host reopens T2 only; T1 is kept and keeps its note.
  s = step(s, repair(HOST, 4, { reopen: ['Dell'] }));
  expectRound(s, 4, 'Cove v Ash, Dell v Bay', notes);
  assert.equal(s.rounds[3].repairs, 1);
});

test('repair: the bye note lowest skips a late player below the holder who may not take the bye', () => {
  // Section 14 Output: lowest is the last player in ids with no bye and no noBye.
  // Round 1: T1 Ash v Cove, T2 Bay v Dell; Ash and Bay win. Round 2 has no bye; Elm arrives late.
  let s = playRound(podOf(31, 'Ash Bay Cove Dell'), 1, 'Ash v Cove 2-1, Bay v Dell 2-1', [], true);
  s = step(s, start(2));
  expectRound(s, 2, 'Bay (3) v Ash (3), Cove (0) v Dell (0)', []);
  s = step(s, { type: 'add-late', actor: HOST, player: 'Elm' }, [{ kind: 'late', missed: [1, 2] }]);
  // Reopening T1 and pulling Elm in: Elm sorts last but has noBye, so Ash is the lowest who can take it.
  assert.deepEqual(pairingInput(s, 1, ['Bay', 'Ash', 'Elm'], new Set(['Elm'])).ids, ['Bay', 'Ash', 'Elm']);
  s = step(s, repair(HOST, 2, { reopen: ['Bay'], pullIn: ['Elm'] }));
  expectRound(s, 2, 'Bay v Elm, Cove v Dell, bye Ash', [bye('Ash', 'lowest')]);
});

test('repair: a drop in the round frees the opponent; a concession whose winner dropped too stays', () => {
  // Round 1: T1 Ash v Cove, T2 Bay v Dell. With no bye and two players, the freed pair meets again.
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  const kept = step(s, { type: 'drop', actor: as('Dell'), player: 'Dell' });
  assert.equal(refused(kept, repair(HOST, 1)), 'nothing-to-repair');
  // Dell alone in the pool would take a bye in a round that had none: Dell is no late player, so that is allowed.
  s = step(s, repair(HOST, 1));
  expectRound(s, 1, 'Ash v Cove, bye Dell', [bye('Dell', 'lowest')]);
  assert.deepEqual([player(s, 'Bay').droppedAfter, podStandings(s).didNotPlay], [0, ['Bay']]);
});

test('repair: a concession whose loser was reinstated stays, and the loser stays in the pod', () => {
  // Section 16 step 1, as fixed at build time (engine wave 2): only a loser still dropped after this round gives the match up.
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay' }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  s = step(s, { type: 'drop', actor: as('Dell'), player: 'Dell' });
  // Dell has dropped, so Bay's concession stands; Dell's reinstate reopens nothing, since the match is not Dell's concession.
  s = step(step(s, { type: 'reinstate', actor: HOST, player: 'Bay' }), { type: 'reinstate', actor: HOST, player: 'Dell' });
  const conceded = matchAt(s, 1, 2);
  assert.deepEqual(conceded.result, { winner: 'b', games: null, how: 'dropped' });
  s = step(s, repair(HOST, 1, { reopen: ['Ash'] }));
  assert.deepEqual([matchAt(s, 1, 2), player(s, 'Bay').droppedAfter, player(s, 'Dell').droppedAfter], [conceded, null, null]);
  assert.deepEqual(s.rounds[0].matches.map((m) => [m.table, m.a, m.b]), [[1, 'Cove', 'Ash'], [2, 'Bay', 'Dell']]);
});

test('repair: host pairs are a set, put in pairSwiss order (better-ranked player first), with the bye note host', () => {
  // Section 16 steps 7 and 8. P5 round 2 is T1 Ash v Bay, T2 Dell v Cove; the host pairs the round 1 opponents again.
  let s = step(reportRound(step(podOf(4, 'Ash Bay Cove Dell'), start(1)), 1, 'Ash v Cove 2-1, Bay v Dell 2-1'), start(2));
  expectRound(s, 2, 'Ash (3) v Bay (3), Dell (0) v Cove (0)', []);
  const rematches = step(s, repair(HOST, 2, { reopen: ['Ash', 'Dell'], pairs: [['Cove', 'Ash'], ['Bay', 'Dell']] }));
  expectRound(rematches, 2, 'Ash v Cove, Bay v Dell', [rematch('Ash', 'Cove', 1), rematch('Bay', 'Dell', 1)]);
  // Neither the host's order of the pairs nor the sides they give are kept: any order gives the same round.
  for (const pairs of [[['Bay', 'Dell'], ['Cove', 'Ash']], [['Ash', 'Cove'], ['Dell', 'Bay']], [['Dell', 'Bay'], ['Ash', 'Cove']]] as [string, string][][]) {
    assert.deepEqual(step(s, repair(HOST, 2, { reopen: ['Ash', 'Dell'], pairs })), rematches, JSON.stringify(pairs));
  }
  // An odd pool: the host names the bye.
  let odd = step(podOf(77, 'Ash Bay Cove Dell Elm Fen Glen'), start(1));
  odd = step(odd, repair(HOST, 1, { reopen: ['Dell'], pairs: [['Glen', 'Ash'], ['Dell', null]] }));
  const [first, second] = seededOrder(77, 'lot', ['Ash', 'Glen']);
  expectRound(odd, 1, `${first} v ${second}, Bay v Elm, Cove v Fen, bye Dell`, [bye('Dell', 'host')]);
});

test('repair: host pairs must cover each open player once, with a bye only for an odd pool', () => {
  // Round 1: T1 Ash v Dell, T2 Bay v Elm, T3 Cove v Fen, bye Glen. Reopening T1 opens Ash, Dell and Glen.
  const s = step(podOf(77, 'Ash Bay Cove Dell Elm Fen Glen'), start(1));
  const tries: unknown[] = [
    [],
    [['Ash', 'Dell']],
    [['Ash', 'Dell'], ['Glen', 'Ash']],
    [['Ash', 'Dell'], ['Glen', 'Glen']],
    [['Ash', null], ['Dell', null], ['Glen', null]],
    [['Ash', 'Dell'], ['Glen', 'Zed']],
    [['Ash', 'Dell'], ['Bay', null]],
    [['Ash', 'Dell'], [null, 'Glen']],
    [['Ash', 'Dell', 'Glen']],
    [['Ash', 'Dell'], 'Glen'],
    'Ash',
  ];
  for (const pairs of tries) {
    assert.equal(refused(s, repair(HOST, 1, { reopen: ['Ash'], pairs: pairs as [string, string | null][] })), 'bad-pairs', JSON.stringify(pairs));
  }
  // An even pool has no bye: round 1 of this pod has none, and reopening both matches opens four players.
  const even = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  assert.equal(refused(even, repair(HOST, 1, { reopen: ['Ash', 'Bay'], pairs: [['Ash', 'Cove'], ['Bay', null], ['Dell', null]] })), 'bad-pairs');
  step(even, repair(HOST, 1, { reopen: ['Ash', 'Bay'], pairs: [['Ash', 'Dell'], ['Bay', 'Cove']] }));
});

test('repair: a late player pulled into a round with no bye never takes the new bye, host pairs included', () => {
  // Round 1: T1 Ash v Cove, T2 Bay v Dell. Elm arrives late.
  let s = step(podOf(32, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Elm' }, [{ kind: 'late', missed: [1] }]);
  assert.equal(refused(s, repair(HOST, 1, { reopen: ['Ash'], pullIn: ['Elm'], pairs: [['Ash', 'Cove'], ['Elm', null]] })), 'late-bye');
  const hosted = step(s, repair(HOST, 1, { reopen: ['Ash'], pullIn: ['Elm'], pairs: [['Ash', 'Elm'], ['Cove', null]] }));
  assert.deepEqual(hosted.rounds[0].notes, [bye('Cove', 'host')]);
  // Automatic: Elm plays and one of the reopened pair takes the bye.
  const auto = step(s, repair(HOST, 1, { reopen: ['Ash'], pullIn: ['Elm'] }));
  const byeNote = auto.rounds[0].notes.find((note) => note.kind === 'bye');
  assert.ok(byeNote && byeNote.kind === 'bye' && byeNote.player !== 'Elm', JSON.stringify(auto.rounds[0].notes));
  assert.deepEqual(auto.rounds[0].matches.filter((m) => m.b !== null).map((m) => m.table), [1, 2]);
});

test('repair: null in reopen, pullIn or pairs reads as left out, and a reopen or pullIn that is not a list as empty', () => {
  // Section 16. The server never sends these; the engine reads them and never throws.
  // Round 1: T1 Ash v Dell, T2 Bay v Elm, T3 Cove v Fen, bye Glen. Heath arrives late.
  let s = step(podOf(77, 'Ash Bay Cove Dell Elm Fen Glen'), start(1));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Heath' }, [{ kind: 'late', missed: [1] }]);
  const base = frozen(s);
  const outcome = (more: Record<string, unknown>, what: string): PodOutcome => {
    try {
      return applyPodAction(base, frozen({ type: 'repair', actor: HOST, round: 1, ...more } as unknown as PodAction));
    } catch (error) {
      return assert.fail(`${what}: threw ${String(error)}`);
    }
  };
  const pulled = outcome({ pullIn: ['Heath'] }, 'pullIn Heath');
  const reopened = outcome({ reopen: ['Ash'] }, 'reopen Ash');
  assert.ok(!('error' in pulled) && !('error' in reopened), 'both plain repairs are accepted');
  for (const odd of [null, 42, {}, true, 'x']) {
    const what = JSON.stringify(odd);
    assert.deepEqual(outcome({ reopen: odd, pullIn: ['Heath'] }, `reopen ${what}`), pulled, `reopen ${what} reads as empty`);
    assert.deepEqual(outcome({ reopen: ['Ash'], pullIn: odd }, `pullIn ${what}`), reopened, `pullIn ${what} reads as empty`);
    assert.deepEqual(outcome({ reopen: odd, pullIn: odd }, `both ${what}`), { error: 'nothing-to-repair' }, `reopen and pullIn ${what}: an empty pool`);
  }
  // pairs null is no host pairs: the Swiss rules pair Ash, Dell and Glen (off the bye), and the bye note
  // is theirs. The host pairing the same pool gets the note host.
  const byeWhy = (out: PodOutcome): string => {
    if ('error' in out) return out.error;
    const note = out.state.rounds[0].notes.find((x) => x.kind === 'bye');
    return note?.kind === 'bye' ? note.why : 'no bye';
  };
  assert.deepEqual(outcome({ reopen: ['Ash'], pairs: null }, 'pairs null'), reopened);
  assert.equal(byeWhy(reopened), 'lowest');
  assert.equal(byeWhy(outcome({ reopen: ['Ash'], pairs: [['Ash', 'Dell'], ['Glen', null]] }, 'host pairs')), 'host');
});

// ---------- finish and reopen ----------

test('finish and reopen: host only; finish needs the latest round complete and no dispute; reopen only a finished pod', () => {
  let s = podOf(31, 'Ash Bay Cove Dell');
  assert.equal(refused(s, { type: 'reopen', actor: as('Ash') }), 'host-only');
  assert.equal(refused(s, { type: 'reopen', actor: HOST }), 'not-finished');
  s = step(s, start(1));
  assert.equal(refused(s, { type: 'finish', actor: as('Ash') }), 'host-only');
  assert.equal(refused(s, finish), 'round-open');
  s = step(s, says('Ash', { kind: 'games', won: 2, lost: 0 }));
  s = step(s, says('Cove', { kind: 'win' }), [{ kind: 'dispute', round: 1, table: 1 }]);
  assert.equal(refused(s, finish), 'round-open');
  s = step(s, says('Bay', { kind: 'games', won: 2, lost: 0 }));
  assert.equal(refused(s, finish), 'open-dispute');
  s = step(s, setResult(HOST, 1, 'Cove', { kind: 'win' }));
  // Fewer rounds than planned is fine.
  const done = step(s, finish);
  assert.equal(done.finished, true);
  const others: PodAction[] = [
    start(2),
    report(HOST, 1, 'Ash'),
    setResult(HOST, 1, 'Ash', null),
    { type: 'drop', actor: HOST, player: 'Ash' },
    { type: 'reinstate', actor: HOST, player: 'Ash' },
    { type: 'add-late', actor: HOST, player: 'Elm' },
    { type: 'remove', actor: HOST, player: 'Ash' },
    { type: 'set-rounds', actor: HOST, rounds: 3 },
    { type: 'undo-round', actor: HOST, round: 1 },
    repair(HOST, 1),
    finish,
    { type: 'finish', actor: as('Ash') },
  ];
  for (const action of others) assert.equal(refused(done, action), 'finished', action.type);
  assert.equal(refused(done, { type: 'reopen', actor: as('Ash') }), 'host-only');
  assert.deepEqual(step(done, { type: 'reopen', actor: HOST }), { ...done, finished: false });
});

// ---------- pairingInput ----------

test('pairingInput: the pool by standings then lot, with points, byes, meetings and noBye', () => {
  let s = podOf(77, 'Ash Bay Cove Dell Elm Fen Glen');
  s = playRound(s, 1, 'Ash v Dell 2-0, Bay v Elm 1-2, Cove v Fen 2-0, bye Glen');
  s = playRound(s, 2, 'Ash (3) v Elm (3) 2-1, Cove (3) v Glen (3) 2-1, Bay (0) v Fen (0) 2-1, bye Dell');
  const pool = ['Fen', 'Bay', 'Glen', 'Ash', 'Elm'];
  const met = (pairs: string[][]) => (x: string, y: string) => (pairs.some(([p, q]) => (p === x && q === y) || (p === y && q === x)) ? 1 : 0);
  const cases = [
    { upto: 2, points: { Ash: 6, Bay: 3, Elm: 3, Fen: 0, Glen: 3 }, met: met([['Bay', 'Elm'], ['Ash', 'Elm'], ['Bay', 'Fen']]) },
    { upto: 1, points: { Ash: 3, Bay: 0, Elm: 3, Fen: 0, Glen: 3 }, met: met([['Bay', 'Elm']]) },
  ];
  for (const one of cases) {
    const input = pairingInput(frozen(s), one.upto, frozen(pool), new Set(['Glen']));
    const order = podStandings(s, one.upto).rows.map((row) => row.player).filter((id) => pool.includes(id));
    assert.deepEqual(input, {
      ids: order,
      points: order.map((id) => one.points[id as keyof typeof one.points]),
      byes: order.map((id) => (id === 'Glen' ? 1 : 0)),
      noBye: order.map((id) => id === 'Glen'),
      met: order.flatMap((x) => order.map((y) => one.met(x, y))),
    }, `upto ${one.upto}`);
  }
  assert.deepEqual(pairingInput(s, 2, pool).noBye, [false, false, false, false, false]);
  // Players missing from the standings (no entries and dropped, or not in the pod) sort last, by the lot,
  // not by id: under seed 33 the lot puts Cy before Ash, and Ash before Zed.
  const t3 = step(step(step(podOf(33, 'Ash Bay Cove Dell Elm'), start(1)), { type: 'drop', actor: HOST, player: 'Ash' }), { type: 'undo-round', actor: HOST, round: 1 });
  assert.deepEqual(seededOrder(33, 'lot', ['Ash', 'Cy', 'Zed']), ['Cy', 'Ash', 'Zed']);
  assert.deepEqual(pairingInput(t3, 0, ['Zed', 'Cy', 'Ash', 'Bay']).ids, ['Bay', 'Cy', 'Ash', 'Zed']);
});

// ---------- the pods of ENGINE.md section 22.5 ----------

test('pods: P1, eight players and three rounds', () => {
  let s = podOf(2026, 'Ash Bay Cove Dell Elm Fen Glen Heath');
  lotIs(s, 'Bay Heath Dell Fen Cove Ash Elm Glen');
  s = playRound(s, 1, 'Ash v Elm 2-0, Bay v Fen 0-2, Cove v Glen 2-0, Dell v Heath 1-1-1', []);
  s = playRound(s, 2, 'Fen (3) v Heath (1) 2-0, Cove (3) v Ash (3) 1-2, Dell (1) v Bay (0) 2-1, Elm (0) v Glen (0) 1-2', []);
  s = playRound(s, 3, 'Ash (6) v Fen (6) 1-2, Dell (4) v Glen (3) win, Cove (3) v Heath (1) 2-1, Bay (0) v Elm (0) 2-1', []);
  s = step(s, finish);
  checkTable('P1', podStandings(s).rows, docTable('P1'), s);
});

test('pods: P2, seven players and a bye each round', () => {
  let s = podOf(77, 'Ash Bay Cove Dell Elm Fen Glen');
  lotIs(s, 'Elm Ash Cove Fen Glen Bay Dell');
  s = playRound(s, 1, 'Ash v Dell 2-0, Bay v Elm 1-2, Cove v Fen 2-0, bye Glen', [bye('Glen', 'first-round')]);
  s = playRound(s, 2, 'Ash (3) v Elm (3) 2-1, Cove (3) v Glen (3) 2-1, Bay (0) v Fen (0) 2-1, bye Dell', [bye('Dell', 'lowest')]);
  s = playRound(s, 3, 'Ash (6) v Cove (6) 1-2, Glen (3) v Bay (3) 2-0, Dell (3) v Elm (3) 0-2, bye Fen', [bye('Fen', 'lowest')]);
  s = step(s, finish);
  checkTable('P2', podStandings(s).rows, docTable('P2'), s);
});

test('pods: P3, six players and a drop after round 1', () => {
  let s = podOf(6, 'Ash Bay Cove Dell Elm Fen');
  lotIs(s, 'Bay Cove Dell Fen Elm Ash');
  s = playRound(s, 1, 'Ash v Dell 1-2, Bay v Elm 2-1, Cove v Fen 1-2', []);
  s = step(s, { type: 'drop', actor: as('Elm'), player: 'Elm' });
  s = playRound(s, 2, 'Bay (3) v Cove (0) 2-1, Dell (3) v Fen (3) 2-1, bye Ash', [bye('Ash', 'lowest')]);
  s = playRound(s, 3, 'Dell (6) v Bay (6) 2-0, Ash (3) v Fen (3) 2-1, bye Cove', [bye('Cove', 'lowest')]);
  s = step(s, finish);
  checkTable('P3', podStandings(s).rows, docTable('P3'), s);
});

test('pods: P4, nine players and a late arrival for round 2', () => {
  let s = podOf(909, 'Ash Bay Cove Dell Elm Fen Glen Heath Ivy');
  lotIs(s, 'Ash Elm Heath Dell Ivy Glen Cove Fen Bay');
  s = playRound(s, 1, 'Ash v Elm 2-0, Bay v Fen 2-0, Cove v Heath 0-2, Dell v Ivy 0-2, bye Glen', [bye('Glen', 'first-round')]);
  s = step(s, { type: 'add-late', actor: HOST, player: 'Jay', seat: 10 }, [{ kind: 'late', missed: [1] }]);
  s = playRound(s, 2, 'Ash (3) v Heath (3) 0-2, Ivy (3) v Elm (0) 2-0, Glen (3) v Bay (3) 0-2, Dell (0) v Cove (0) 0-2, Fen (0) v Jay (0) 0-2', []);
  s = playRound(s, 3, 'Heath (6) v Bay (6) 2-1, Ivy (6) v Jay (3) 1-2, Glen (3) v Cove (3) 1-2, Ash (3) v Fen (0) 2-0, Elm (0) v Dell (0) 2-1', []);
  s = step(s, finish);
  checkTable('P4', podStandings(s).rows, docTable('P4'), s);
});

test('pods: P5, four players in three rounds are a round robin', () => {
  let s = podOf(4, 'Ash Bay Cove Dell');
  lotIs(s, 'Dell Cove Ash Bay');
  s = playRound(s, 1, 'Ash v Cove 2-1, Bay v Dell 2-1', []);
  s = playRound(s, 2, 'Ash (3) v Bay (3) 1-2, Dell (0) v Cove (0) 2-1', []);
  s = playRound(s, 3, 'Bay (6) v Cove (0) 2-0, Dell (3) v Ash (3) id', []);
  s = step(s, finish);
  checkTable('P5', podStandings(s).rows, docTable('P5'), s);
});

test('pods: P6, a rematch nobody can avoid', () => {
  let s = podOf(44, 'Ash Bay Cove Dell', 4);
  lotIs(s, 'Dell Cove Ash Bay');
  s = playRound(s, 1, 'Ash v Cove 1-2, Bay v Dell 1-2', []);
  s = playRound(s, 2, 'Dell (3) v Cove (3) 1-2, Ash (0) v Bay (0) 2-1', []);
  s = playRound(s, 3, 'Cove (6) v Bay (0) 2-0, Dell (3) v Ash (3) 1-2', []);
  s = playRound(s, 4, 'Cove (9) v Ash (6) 2-1, Dell (3) v Bay (0) 2-1', [rematch('Cove', 'Ash', 1), rematch('Dell', 'Bay', 1)]);
  s = step(s, finish);
  checkTable('P6', podStandings(s).rows, docTable('P6'), s);
});

test('pods: P7, a repair after a mid-round drop and a late arrival', () => {
  let s = podOf(70, 'Ash Bay Cove Dell Elm Fen Glen');
  lotIs(s, 'Cove Glen Bay Ash Elm Dell Fen');
  s = playRound(s, 1, 'Ash v Elm 2-1, Cove v Fen 0-2, Dell v Glen 0-2, bye Bay', [bye('Bay', 'first-round')]);
  s = step(s, start(2));
  expectRound(s, 2, 'Glen (3) v Fen (3), Bay (3) v Ash (3), Elm (0) v Cove (0), bye Dell', [bye('Dell', 'lowest')]);
  s = step(s, { type: 'drop', actor: HOST, player: 'Cove' }, [{ kind: 'conceded', round: 2, winner: 'Elm' }]);
  s = step(s, { type: 'add-late', actor: HOST, player: 'Ivy' }, [{ kind: 'late', missed: [1, 2] }]);
  s = step(s, repair(HOST, 2, { pullIn: ['Ivy'] }));
  expectRound(s, 2, 'Glen (3) v Fen (3), Bay (3) v Ash (3), Elm (0) v Dell (0), bye Ivy', [bye('Ivy', 'lowest')]);
  assert.deepEqual([s.rounds[1].repairs, player(s, 'Cove').droppedAfter, player(s, 'Ivy').missed], [1, 1, [1]]);
  s = reportRound(s, 2, 'Glen v Fen 0-2, Bay v Ash 2-1, Elm v Dell 2-1');
  s = playRound(s, 3, 'Bay (6) v Fen (6) 1-2, Ash (3) v Ivy (3) 0-2, Glen (3) v Elm (3) 2-1, bye Dell', [bye('Dell', 'lowest')]);
  s = step(s, finish);
  checkTable('P7', podStandings(s).rows, docTable('P7'), s);
});

test('pods: P8, event standings across two flights', () => {
  let one = podOf(11, 'Ash Bay Cove Dell');
  one = playRound(one, 1, 'Ash v Cove 2-1, Bay v Dell 2-1', [], true);
  one = playRound(one, 2, 'Bay v Ash 2-1, Cove v Dell 1-2', undefined, true);
  one = playRound(one, 3, 'Bay v Cove 2-0, Ash v Dell 2-1', undefined, true);
  let two = podOf(12, 'Elm Ash Fen Bay Glen');
  two = playRound(two, 1, 'Elm v Bay 1-2, Ash v Glen 2-1, bye Fen', [bye('Fen', 'first-round')], true);
  two = playRound(two, 2, 'Fen v Bay 1-2, Ash v Elm 2-0, bye Glen', undefined, true);
  two = playRound(two, 3, 'Ash v Bay 2-1, Glen v Fen 2-0, bye Elm', undefined, true);
  checkTable('P8', eventStandings([step(one, finish), step(two, finish)], 2027), docTable('P8'), null);
});

// ---------- the edge cases of ENGINE.md section 22.6 ----------

test('pods: T1, concessions', () => {
  let s = step(podOf(31, 'Ash Bay Cove Dell'), start(1));
  assert.equal(s.plannedRounds, 3);
  expectRound(s, 1, 'Ash v Cove, Bay v Dell', []);
  s = step(s, says('Ash', { kind: 'concede', won: 1 }));
  assert.deepEqual(matchAt(s, 1, 1).result, { winner: 'b', games: games(1, 2), how: 'conceded' });
  s = step(s, says('Cove', { kind: 'win' }), [{ kind: 'same-report' }]);
  assert.deepEqual(matchAt(s, 1, 1).result, { winner: 'b', games: games(1, 2), how: 'conceded' });
  s = step(s, { type: 'drop', actor: as('Bay'), player: 'Bay', won: 1 }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  assert.deepEqual(matchAt(s, 1, 2).result, { winner: 'b', games: games(1, 2), how: 'dropped' });
  assert.equal(refused(s, says('Ash', { kind: 'games', won: 0, lost: 0 })), 'bad-score');
});

test('pods: T2, a late player in a round with no bye', () => {
  let s = step(podOf(32, 'Ash Bay Cove Dell'), start(1));
  s = step(s, { type: 'add-late', actor: HOST, player: 'Elm' }, [{ kind: 'late', missed: [1] }]);
  assert.equal(refused(s, repair(HOST, 1, { pullIn: ['Elm'] })), 'late-bye');
  s = hostWins(s, 1);
  assert.equal(refused(s, repair(HOST, 1, { pullIn: ['Elm'] })), 'round-complete');
  assert.equal(refused(s, { type: 'set-rounds', actor: HOST, rounds: 4 }), 'rounds-locked');
  s = step(s, start(2));
  expectRound(s, 2, 'Ash v Bay, Dell v Cove, bye Elm', [bye('Elm', 'lowest')]);
});

test('pods: T3, the bye holder drops and a late player takes the round', () => {
  let s = step(podOf(33, 'Ash Bay Cove Dell Elm'), start(1));
  expectRound(s, 1, 'Bay v Dell, Cove v Elm, bye Ash', [bye('Ash', 'first-round')]);
  s = step(s, { type: 'drop', actor: HOST, player: 'Ash' });
  s = step(s, { type: 'add-late', actor: HOST, player: 'Fen' }, [{ kind: 'late', missed: [1] }]);
  s = step(s, repair(HOST, 1, { pullIn: ['Fen'] }));
  expectRound(s, 1, 'Bay v Dell, Cove v Elm, bye Fen', [bye('Fen', 'lowest')]);
  assert.deepEqual([player(s, 'Ash').droppedAfter, podStandings(s).didNotPlay, player(s, 'Fen').missed], [0, ['Ash'], []]);
});

test('pods: T4, draws, finish and reopen', () => {
  let s = podOf(34, 'Ash Bay');
  assert.equal(s.plannedRounds, 1);
  s = step(s, start(1));
  s = step(s, says('Ash', { kind: 'games', won: 0, lost: 0, drawn: 1 }));
  assert.deepEqual(matchAt(s, 1, 1).result, { winner: 'draw', games: games(0, 0, 1) });
  s = step(s, setResult(HOST, 1, 'Ash', { kind: 'intentional-draw' }));
  assert.deepEqual(matchAt(s, 1, 1).result, { winner: 'draw', games: games(0, 0, 3), how: 'intentional-draw' });
  s = step(s, finish);
  assert.equal(refused(s, report(HOST, 1, 'Ash')), 'finished');
  s = step(s, { type: 'reopen', actor: HOST });
  s = step(s, setResult(HOST, 1, 'Ash', { kind: 'win' }));
  assert.deepEqual(matchAt(s, 1, 1).result, { winner: 'a', games: null });
  const { rows } = podStandings(s);
  assert.deepEqual(rows.map((row) => [row.place, row.player, row.points, row.exact.gwp]), [
    [1, 'Ash', 3, '1/1'],
    [2, 'Bay', 0, '33/100'],
  ]);
});
