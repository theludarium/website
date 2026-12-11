// End to end: every worked example of ENGINE.md section 22, run through the engine's public exports.
// The stagings S1 to S18 (with S2b, S3b, S12b and S18's second night) field by field, each checked again
// by checkStaging; the refusals R1 to R7 through stageFlight and every fix tool; the sentences of section
// 22.3 made from the staged rows; the check and fix tools of section 22.4 with S6b, E1 and E2; the pods P1
// to P8 and the edge cases T1 to T4 driven by actions, with their standings. Every sentence words.ts makes
// for these examples, and every engine message, is checked for dashes and for Cube in lowercase. Inputs
// are frozen before they go in, so a change to one throws. Nothing here reads the clock.
// Spec: docs/drafts/ENGINE.md sections 3, 10, 11, 22 and 23.
// Run: node --test tests/drafts/examples.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CHECK_MESSAGES,
  EDIT_MESSAGES,
  checkMove,
  checkStaging,
  diffSeatings,
  editSeating,
  moveOptions,
  potentialAdds,
  potentialSwaps,
} from '../../src/lib/drafts/fix.ts';
import { STAGE_MESSAGES, inputKey, readNight } from '../../src/lib/drafts/night.ts';
import { POD_MESSAGES, applyPodAction, createPod } from '../../src/lib/drafts/pod.ts';
import { hash32, seeded, seededOrder } from '../../src/lib/drafts/random.ts';
import { stageFlight } from '../../src/lib/drafts/stage.ts';
import { eventStandings, podStandings } from '../../src/lib/drafts/standings.ts';
import { noteText, pairingNoteText, reasonText, summaryText } from '../../src/lib/drafts/words.ts';
import type {
  Actor,
  AddOption,
  Alternative,
  ByeWhy,
  CountAction,
  CreatePodInput,
  CubeCount,
  CubeOffer,
  FlightPlayer,
  Games,
  LineupBy,
  Match,
  MatchResult,
  Miss,
  MoveCheck,
  MoveOption,
  Names,
  PairingNote,
  PlanRule,
  PodAction,
  PodErrorCode,
  PodNotice,
  PodPlan,
  PodState,
  ReasonCode,
  ReasonText,
  ResultInput,
  SeatRow,
  Seating,
  SeatingEdit,
  StageErrorCode,
  StageInput,
  StageNote,
  StageNoteCode,
  StageOptions,
  StageResult,
  StagingCheck,
  StagingTotals,
  StandingRow,
  SwapOption,
} from '../../src/lib/drafts/types.ts';

// ---------- the spec ----------

const ENGINE = readFileSync(new URL('../../docs/drafts/ENGINE.md', import.meta.url), 'utf8');

/** ENGINE.md from one marker up to the next marker after it. */
function docPart(from: string, to: string): string {
  const start = ENGINE.indexOf(from);
  const end = start < 0 ? -1 : ENGINE.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `ENGINE.md has ${from} and then ${to}`);
  return ENGINE.slice(start, end);
}

// ---------- notation of section 22 ----------

/** Cube names as section 22 gives them. E and F have none, so the words fall back to their ids. */
const CUBE_NAMES: Record<string, string> = { A: 'Arcana', B: 'Bramble', C: 'Cinder', D: 'Drift', L: 'Lantern', T: 'Thicket' };

/** Cubes on offer from 'A B C', in that order. */
const offer = (ids: string): CubeOffer[] => ids.split(' ').map((id) => ({ id, name: CUBE_NAMES[id] ?? '' }));

const split = (text: string, by: string): string[] => (text === '' ? [] : text.split(by));

/** A player named as their id: ranking 'A>B' ('' ranks nothing, null sends no ballot), avoid 'B,C', priority. */
function player(id: string, ranking: string | null, avoid = '', priority = 0): FlightPlayer {
  return { id, name: id, ballot: ranking === null ? null : { ranking: split(ranking, '>'), avoid: split(avoid, ',') }, priority };
}

/** Players prefix1 to prefixN, each with the same ballot. */
function many(prefix: string, count: number, ranking: string | null, avoid = ''): FlightPlayer[] {
  return Array.from({ length: count }, (_, i) => player(`${prefix}${i + 1}`, ranking, avoid));
}

const flight = (seed: number, cubes: string, players: FlightPlayer[], more: Partial<StageInput> = {}): StageInput => ({
  seed,
  cubes: offer(cubes),
  players,
  ...more,
});

/** The same input with one player's ballot replaced and their priority kept. */
const withBallot = (input: StageInput, id: string, ranking: string | null, avoid = ''): StageInput => ({
  ...input,
  players: input.players.map((p) => (p.id === id ? player(id, ranking, avoid, p.priority) : p)),
});

const namesOf = (input: StageInput): Names => ({
  cubes: new Map(input.cubes.map((cube): [string, string] => [cube.id, cube.name])),
  players: new Map(input.players.map((p): [string, string] => [p.id, p.name])),
});

const plan = (tables: number, rule: PlanRule, planned: number[], sizes: number[], lo: number, hi: number): PodPlan => ({
  tables,
  rule,
  planned,
  sizes,
  lo,
  hi,
});

const full = (cubeId: string, rank: number, lostTo: Miss['lostTo'], wanted: number, open: number): Miss => ({
  cubeId,
  rank,
  why: 'full',
  by: null,
  lostTo,
  wanted,
  open,
});
const notRunning = (cubeId: string, rank: number, by: Miss['by']): Miss => ({ cubeId, rank, why: 'not-running', by, lostTo: null, wanted: null, open: null });
const held = (cubeId: string, rank: number): Miss => ({ cubeId, rank, why: 'held', by: null, lostTo: null, wanted: null, open: null });

type RowFacts = { ranked: number; carry: number; avoided?: boolean; misses?: Miss[]; line?: number };

/** A seat row as section 22 lists it. The reason's rank is the row's rank; no misses and no line unless given. */
function seatRow(playerId: string, table: number, seat: number, cubeId: string, rank: number, code: ReasonCode, more: RowFacts): SeatRow {
  const reason = { code, rank, ranked: more.ranked, misses: more.misses ?? [], line: more.line ?? null };
  return { playerId, table, seat, cubeId, rank, avoided: more.avoided ?? false, carry: more.carry, reason };
}

/** Totals with every group named; the rest are 0. */
function totalsOf(players: number, tables: number, groups: Partial<StagingTotals>): StagingTotals {
  const none = { first: 0, second: 0, third: 0, unranked: 0, noRanking: 0, noBallot: 0, avoided: 0, fewestAvoided: 0 };
  return { players, tables, ...none, ...groups };
}

// ---------- results printed as section 22 prints them ----------

function actionLine(action: CountAction): string {
  if (action.kind === 'preset') return `preset ${action.cubes.join(', ')}`;
  if (action.kind === 'elect') return `elect ${action.cube}`;
  if (action.kind === 'surplus') return `surplus ${action.cube} ${action.surplus} of ${action.total}`;
  if (action.kind === 'fill') return `fill ${action.cubes.join(', ')}`;
  const why = action.why === 'avoids' ? ' for avoids' : '';
  const tie = action.tie === null ? '' : ` (tie ${action.tie.cubes.join(', ')} by ${action.tie.by})`;
  const kept = action.kept.length > 0 ? `, keeping ${action.kept.join(', ')}` : '';
  return `exclude ${action.cube}${why}${tie}${kept}`;
}

/** The count as lines: quota and valid ballots, each stage's votes (exhausted when above 0) and action, then the runners-up. */
function countLines(count: CubeCount | null): string[] | null {
  if (count === null) return null;
  const lines = [`quota ${count.quota}, valid ${count.valid}`];
  for (const step of count.stages) {
    const votes = step.totals.map((v) => `${v.cubeId} ${v.votes}`);
    if (step.exhausted > 0) votes.push(`exhausted ${step.exhausted}`);
    lines.push(`${votes.join(', ')}; ${actionLine(step.action)}`);
  }
  lines.push(`runners-up ${count.runnersUp.length > 0 ? count.runnersUp.join(', ') : 'none'}`);
  return lines;
}

const tableLines = (seating: Seating): string[] => seating.tables.map((table) => `${table.cubeId}: ${table.seats.join(' ')}`);
const lineupOf = (seating: Seating): string => seating.tables.map((table) => table.cubeId).join(' ');

/** Totals as section 22 writes them: the groups above 0, then avoided and fewest. */
function totalsLine(t: StagingTotals): string {
  const groups: [string, number][] = [
    ['first', t.first],
    ['second', t.second],
    ['third', t.third],
    ['unranked', t.unranked],
    ['no ranking', t.noRanking],
    ['no ballot', t.noBallot],
  ];
  const shown = groups.filter(([, n]) => n > 0).map(([label, n]) => `${label} ${n}`);
  return `${shown.join(', ')}; avoided ${t.avoided}, fewest ${t.fewestAvoided}`;
}

const alternativeLine = (a: Alternative): string =>
  `${a.kind} ${a.lineup.join(' ')} (out ${a.out.join(' ')}, in ${a.in.join(' ')}): first ${a.price.first}, avoided ${a.price.avoided}, unranked ${a.price.unranked}`;

/** A note: its code, '(host)' when host only, then its players, Cubes and counts when it has them. */
function noteLine(note: StageNote): string {
  const parts = [note.hostOnly ? `${note.code} (host)` : note.code];
  if (note.players.length > 0) parts.push(`players ${note.players.join(' ')}`);
  if (note.cubes.length > 0) parts.push(`Cubes ${note.cubes.join(' ')}`);
  if (note.counts.length > 0) parts.push(`counts ${note.counts.join(' ')}`);
  return parts.join(' ');
}

// ---------- calling the engine ----------

/** Freezes a value and everything inside it, so any change to it throws. */
function frozen<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const inner of Object.values(value as object)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

function stage(input: StageInput, options?: StageOptions): StageResult {
  const r = stageFlight(frozen(input), options === undefined ? undefined : frozen(options));
  if ('error' in r) assert.fail(`stageFlight refused: ${r.error}`);
  return r;
}

function checked(input: StageInput, seating: Seating, staged: StageResult | null): StagingCheck {
  const out = checkStaging(frozen(input), frozen(seating), staged === null ? null : frozen(staged));
  if ('error' in out) assert.fail(`checkStaging refused: ${out.error}`);
  return out;
}

function moved(input: StageInput, seating: Seating, playerId: string, table: number): MoveCheck {
  const out = checkMove(frozen(input), frozen(seating), playerId, table);
  if ('error' in out) assert.fail(`checkMove refused: ${out.error}`);
  return out;
}

function optionsFor(input: StageInput, seating: Seating, playerId: string): MoveOption[] {
  const out = moveOptions(frozen(input), frozen(seating), playerId);
  if ('error' in out) assert.fail(`moveOptions refused: ${out.error}`);
  return out;
}

function swapsFor(input: StageInput, seating: Seating, playerId: string): SwapOption[] {
  const out = potentialSwaps(frozen(input), frozen(seating), playerId);
  if ('error' in out) assert.fail(`potentialSwaps refused: ${out.error}`);
  return out;
}

function addsFor(input: StageInput, seating: Seating, table: number): AddOption[] {
  const out = potentialAdds(frozen(input), frozen(seating), table);
  if ('error' in out) assert.fail(`potentialAdds refused: ${out.error}`);
  return out;
}

function edited(seating: Seating, change: SeatingEdit, cubes: readonly string[]): Seating {
  const out = editSeating(frozen(seating), frozen(change), frozen(cubes));
  if ('error' in out) assert.fail(`editSeating refused ${change.kind}: ${out.error}`);
  return out;
}

function keyOf(input: StageInput): number {
  const night = readNight(frozen(input));
  if ('error' in night) assert.fail(`readNight refused: ${night.error}`);
  return inputKey(night);
}

function rowOf(rows: readonly SeatRow[], playerId: string): SeatRow {
  const row = rows.find((x) => x.playerId === playerId);
  assert.ok(row, `${playerId} has no row`);
  return row;
}

/** A copy of a list in an order drawn from the seed. */
function shuffled<T>(list: readonly T[], seed: number): T[] {
  const random = seeded(seed);
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = random.int(0, i);
    const kept = out[i];
    out[i] = out[j];
    out[j] = kept;
  }
  return out;
}

// ---------- sentences ----------

/** An en dash or an em dash, made from their codes so this file holds neither character. */
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

/** How many sentences and messages clean() has checked, for the last test's diagnostic. */
let cleaned = 0;

/** Checks one sentence: not empty, no em or en dash, Cube never in lowercase, and none of the hidden names in it. */
function clean(label: string, text: string, hidden: readonly string[] = []): string {
  cleaned += 1;
  assert.ok(text.trim() !== '', `${label}: empty`);
  assert.doesNotMatch(text, DASH, `${label}: a dash`);
  assert.doesNotMatch(text, /\bcubes?\b/, `${label}: a lowercase Cube`);
  for (const name of hidden) assert.ok(!new RegExp(`\\b${name}\\b`).test(text), `${label}: names ${name}`);
  return text;
}

/** What words.ts reads for one seating: its rows, totals and notes, the input for the names, and lineupBy for the facts. */
type Source = { label: string; input: StageInput; rows: readonly SeatRow[]; totals: StagingTotals; notes: readonly StageNote[]; lineupBy: LineupBy };

const fromStaging = (label: string, input: StageInput, r: StageResult): Source => ({ label, input, rows: r.rows, totals: r.totals, notes: r.notes, lineupBy: r.lineupBy });
const fromCheck = (label: string, input: StageInput, c: StagingCheck): Source => ({ label, input, rows: c.rows, totals: c.totals, notes: [], lineupBy: c.lineupBy });

/** One seat's sentences, with facts from the seating: tables running, players seated, and its lineupBy. */
function seatText(source: Source, playerId: string): ReasonText {
  const facts = { tables: source.totals.tables, players: source.rows.length, lineupBy: source.lineupBy };
  return reasonText(rowOf(source.rows, playerId), namesOf(source.input), facts);
}

/** Every sentence words.ts makes for a seating, each checked; player text names no player (section 10). Returns how many. */
function sayAll(source: Source): number {
  const names = namesOf(source.input);
  const hidden = source.input.players.map((p) => p.name);
  for (const row of source.rows) {
    const text = seatText(source, row.playerId);
    clean(`${source.label} ${row.playerId} player`, text.player, hidden);
    clean(`${source.label} ${row.playerId} host`, text.host);
  }
  clean(`${source.label} summary`, summaryText(source.totals));
  for (const note of source.notes) clean(`${source.label} ${note.code}`, noteText(note, names));
  return 2 * source.rows.length + 1 + source.notes.length;
}

// ---------- the stagings of section 22.1 ----------

type Staging = {
  title: string;
  input: StageInput;
  plan: PodPlan;
  /** As countLines prints it; null for a host lineup. */
  count: string[] | null;
  /** Cubes in table order. */
  lineup: string;
  /** Each table in seat order; null where the seats are not part of the example (S18). */
  tables: string[] | null;
  totals: string;
  alternatives: string[];
  notes: string[];
  /** The rows the example lists, whole. */
  rows: SeatRow[];
  lineupBy: LineupBy;
  key: number | null;
};

const S2_INPUT = flight(11, 'A B C', [...many('a', 11, 'A>C', 'B'), ...many('b', 5, 'B>A>C')]);
const S3_INPUT = flight(3, 'A B C', [...many('a', 12, 'A', 'B'), player('Xan', 'B', 'A,C'), ...many('n', 3, null)]);
const S6_INPUT = flight(6, 'A B', [player('Pia', 'A>B', '', 1), ...many('a', 10, 'A>B'), ...many('b', 5, 'B>A')]);
const S9_INPUT = flight(20, 'A B C', [...many('a', 10, 'A', 'B,C'), ...many('b', 10, 'B>C')]);
const S12_INPUT = flight(12, 'L T', [
  ...['Ana', 'Ben', 'Dov', 'Fox', 'Gil'].map((id) => player(id, 'L>T')),
  player('Cal', 'L'),
  player('Eve', 'L'),
  player('Hal', 'T', 'L'),
]);
const S18_INPUT = flight(1657622685, 'A B C D E F', [
  player('p01', 'F>D>B', 'E'),
  player('p02', 'D>B>F', 'E'),
  player('p03', 'C', 'F,B'),
  player('p04', 'D>C>F', '', 1),
  player('p05', null),
  player('p06', 'A>B>E>F'),
  player('p07', 'D>C>F>B>A>E'),
  player('p08', 'A>E>D>B>C', 'F'),
  player('p09', '', 'B'),
  player('p10', 'C>D>A>F>E', 'B'),
  player('p11', null),
  player('p12', 'B>D>E', 'C,F', 3),
  player('p13', 'D', 'F,E'),
  player('p14', null),
  player('p15', 'C>E', 'A,B', 3),
  player('p16', 'D>F>B>A>E>C'),
  player('p17', 'A>E>B>D>C'),
  player('p18', 'E>D'),
  player('p19', ''),
  player('p20', 'F>B', 'E,A'),
  player('p21', 'C>D>B>A>E', 'F'),
  player('p22', 'A>E>B', 'F,D'),
  player('p23', 'C>B>F', 'E'),
  player('p24', '', 'D', 3),
  player('p25', 'F>A>B>D>E>C'),
  player('p26', 'B>A', '', 3),
  player('p27', 'E>C', 'F,B'),
  player('p28', 'B', 'D'),
  player('p29', 'A>F>C>D>E'),
  player('p30', '', 'C'),
]);
const S18_SECOND = 'S18, p24 unmarked';

const STAGINGS: Record<string, Staging> = {
  S1: {
    title: 'two Cubes, sizes move for avoid marks',
    input: flight(7, 'A B', [...many('a', 9, 'A', 'B'), ...many('b', 7, 'B>A')]),
    plan: plan(2, 'aim-eight', [8, 8], [9, 7], 6, 10),
    count: ['quota 8000000, valid 16', 'A 9000000, B 7000000; fill A, B', 'runners-up none'],
    lineup: 'A B',
    tables: ['A: a4 a8 a5 a9 a7 a3 a2 a1 a6', 'B: b3 b5 b2 b1 b7 b4 b6'],
    totals: 'first 16; avoided 0, fewest 0',
    alternatives: [],
    notes: ['sizes-moved-for-avoids (host) Cubes A B'],
    rows: [],
    lineupBy: 'vote',
    key: null,
  },
  S2: {
    title: 'the vote picks the lineup, and the host sees the one with fewer avoided seats',
    input: S2_INPUT,
    plan: plan(2, 'aim-eight', [8, 8], [10, 6], 6, 10),
    count: [
      'quota 8000000, valid 16',
      'A 11000000, B 5000000, C 0; elect A',
      'A 11000000, B 5000000, C 0; surplus A 3000000 of 11000000',
      'A 8000003, B 5000000, C 2999997; exclude C',
      'A 8000003, B 5000000, exhausted 2999997; fill B',
      'runners-up C',
    ],
    lineup: 'A B',
    tables: ['A: a10 a5 a9 a1 a6 a11 a7 a4 a3 a8', 'B: b4 b1 b5 b3 b2 a2'],
    totals: 'first 15, unranked 1; avoided 1, fewest 1',
    alternatives: ['fewer-avoids A C (out B, in C): first 8, avoided 0, unranked 0'],
    notes: [
      'sizes-moved-for-avoids (host) Cubes A B',
      'forced-avoid (host) players a2 counts 1',
      'fewer-avoids-lineup (host) Cubes C B counts 1 1 0 15 8',
    ],
    rows: [
      seatRow('a2', 2, 6, 'B', 0, 'forced-avoid', {
        ranked: 2,
        carry: 1,
        avoided: true,
        misses: [full('A', 1, 'draw', 11, 10), notRunning('C', 2, 'votes')],
        line: 16,
      }),
      seatRow('b1', 2, 2, 'B', 1, 'first-choice', { ranked: 3, carry: 0 }),
    ],
    lineupBy: 'vote',
    key: 557112575,
  },
  S2b: {
    title: 'S2 after the host switches',
    input: { ...S2_INPUT, lineup: ['A', 'C'] },
    plan: plan(2, 'host-lineup', [8, 8], [8, 8], 6, 10),
    count: null,
    lineup: 'A C',
    tables: ['A: a5 a9 a1 a6 a11 a7 a3 a8', 'C: a10 b4 b1 b5 b3 a4 b2 a2'],
    totals: 'first 8, second 3, third 5; avoided 0, fewest 0',
    alternatives: [],
    notes: [],
    rows: [
      seatRow('b1', 2, 3, 'C', 3, 'later-choice', { ranked: 3, carry: 1, misses: [notRunning('B', 1, 'host'), full('A', 2, 'earlier-pass', 5, 0)] }),
      seatRow('a10', 2, 1, 'C', 2, 'later-choice', { ranked: 2, carry: 1, misses: [full('A', 1, 'draw', 11, 8)] }),
    ],
    lineupBy: 'host',
    key: 409120872,
  },
  S3: {
    title: 'forced avoided seats, and a lineup with fewer',
    input: S3_INPUT,
    plan: plan(2, 'aim-eight', [8, 8], [10, 6], 6, 10),
    count: [
      'quota 6500000, valid 13',
      'A 12000000, B 1000000, C 0; elect A',
      'A 12000000, B 1000000, C 0; surplus A 5500000 of 12000000',
      'A 6500004, B 1000000, C 0, exhausted 5499996; exclude C',
      'A 6500004, B 1000000, exhausted 5499996; fill B',
      'runners-up C',
    ],
    lineup: 'A B',
    tables: ['A: a12 a5 a10 a4 a11 a1 a6 a8 a7 a9', 'B: n1 n2 a2 a3 Xan n3'],
    totals: 'first 11, unranked 2, no ballot 3; avoided 2, fewest 2',
    alternatives: ['fewer-avoids A C (out B, in C): first 8, avoided 1, unranked 5'],
    notes: [
      'avoids-all-but-one (host) players Xan',
      'sizes-moved-for-avoids (host) Cubes A B',
      'forced-avoid (host) players a2 a3 counts 2',
      'fewer-avoids-lineup (host) Cubes C B counts 1 2 1 11 8',
    ],
    rows: [
      seatRow('a2', 2, 3, 'B', 0, 'forced-avoid', { ranked: 1, carry: 1, avoided: true, misses: [full('A', 1, 'draw', 12, 10)], line: 15 }),
      seatRow('a3', 2, 4, 'B', 0, 'forced-avoid', { ranked: 1, carry: 1, avoided: true, misses: [full('A', 1, 'draw', 12, 10)], line: 16 }),
      seatRow('Xan', 2, 5, 'B', 1, 'first-choice', { ranked: 1, carry: 0 }),
      seatRow('n1', 2, 1, 'B', 0, 'no-ballot', { ranked: 0, carry: 0 }),
    ],
    lineupBy: 'vote',
    key: 2245465395,
  },
  S3b: {
    title: 'S3 after the host switches',
    input: { ...S3_INPUT, lineup: ['A', 'C'] },
    plan: plan(2, 'host-lineup', [8, 8], [8, 8], 6, 10),
    count: null,
    lineup: 'A C',
    tables: ['A: a12 a10 a4 a11 a1 a6 a7 a9', 'C: a5 n1 n2 a2 a8 a3 Xan n3'],
    totals: 'first 8, unranked 5, no ballot 3; avoided 1, fewest 1',
    alternatives: [],
    notes: ['avoids-all-but-one (host) players Xan', 'forced-avoid (host) players Xan counts 1'],
    rows: [seatRow('Xan', 2, 7, 'C', 0, 'avoids-all-running', { ranked: 1, carry: 1, avoided: true, misses: [notRunning('B', 1, 'host')] })],
    lineupBy: 'host',
    key: null,
  },
  S4: {
    title: 'one table, an exact tie',
    input: flight(4, 'A B', [...many('a', 3, 'A>B'), ...many('b', 3, 'B', 'A')]),
    plan: plan(1, 'one-table', [6], [6], 6, 6),
    count: ['quota 6000000, valid 6', 'A 3000000, B 3000000; exclude A (tie B, A by avoids)', 'B 6000000; fill B', 'runners-up A'],
    lineup: 'B',
    tables: ['B: a1 b3 b1 b2 a2 a3'],
    totals: 'first 3, second 3; avoided 0, fewest 0',
    alternatives: ['runner-up A (out B, in A): first 3, avoided 3, unranked 3'],
    notes: [],
    rows: [
      seatRow('a1', 1, 1, 'B', 2, 'later-choice', { ranked: 2, carry: 0, misses: [notRunning('A', 1, 'avoids')] }),
      seatRow('b1', 1, 3, 'B', 1, 'first-choice', { ranked: 1, carry: 0 }),
    ],
    lineupBy: 'tie',
    key: null,
  },
  S5: {
    title: 'one table, an avoid mark does not veto',
    input: flight(5, 'A B C', [...many('a', 7, 'A>B>C'), player('Xan', 'C', 'A,B')]),
    plan: plan(1, 'one-table', [8], [8], 8, 8),
    count: [
      'quota 8000000, valid 8',
      'A 7000000, B 0, C 1000000; exclude B',
      'A 7000000, C 1000000; exclude C',
      'A 7000000, exhausted 1000000; fill A',
      'runners-up C, B',
    ],
    lineup: 'A',
    tables: ['A: Xan a6 a1 a7 a4 a5 a2 a3'],
    totals: 'first 7, unranked 1; avoided 1, fewest 1',
    alternatives: ['fewer-avoids C (out A, in C): first 1, avoided 0, unranked 0'],
    notes: ['avoids-all-but-one (host) players Xan', 'forced-avoid (host) players Xan counts 1', 'fewer-avoids-lineup (host) Cubes C A counts 1 1 0 7 1'],
    rows: [
      seatRow('Xan', 1, 1, 'A', 0, 'avoids-all-running', { ranked: 1, carry: 1, avoided: true, misses: [notRunning('C', 1, 'votes')] }),
      seatRow('a1', 1, 3, 'A', 1, 'first-choice', { ranked: 3, carry: 0 }),
    ],
    lineupBy: 'vote',
    key: null,
  },
  S6: {
    title: 'priority at a full table',
    input: S6_INPUT,
    plan: plan(2, 'aim-eight', [8, 8], [8, 8], 6, 10),
    count: ['quota 8000000, valid 16', 'A 11000000, B 5000000; fill A, B', 'runners-up none'],
    lineup: 'A B',
    tables: ['A: a2 Pia a3 a1 a9 a5 a4 a10', 'B: a6 b1 b3 a7 a8 b4 b5 b2'],
    totals: 'first 13, second 3; avoided 0, fewest 0',
    alternatives: [],
    notes: [],
    rows: [
      seatRow('Pia', 1, 2, 'A', 1, 'first-choice', { ranked: 2, carry: 0 }),
      seatRow('a6', 2, 1, 'B', 2, 'later-choice', { ranked: 2, carry: 1, misses: [full('A', 1, 'draw', 11, 8)] }),
      seatRow('a7', 2, 4, 'B', 2, 'later-choice', { ranked: 2, carry: 1, misses: [full('A', 1, 'draw', 11, 8)] }),
      seatRow('a8', 2, 5, 'B', 2, 'later-choice', { ranked: 2, carry: 1, misses: [full('A', 1, 'draw', 11, 8)] }),
      seatRow('b1', 2, 2, 'B', 1, 'first-choice', { ranked: 2, carry: 0 }),
    ],
    lineupBy: 'vote',
    key: 448504993,
  },
  S7: {
    title: 'a featured seat and a lock',
    input: flight(8, 'A B C', [player('Fay', 'A>B'), player('Gus', 'A', 'B'), ...many('p', 6, 'A>B>C'), ...many('q', 6, 'B>A')], {
      featured: { playerId: 'Fay', cubeId: 'C' },
      locks: [{ playerId: 'Gus', cubeId: 'B' }],
    }),
    plan: plan(2, 'aim-eight', [6, 8], [6, 8], 6, 10),
    count: ['quota 7000000, valid 14', 'A 8000000, B 6000000, C 0; preset C, B', 'runners-up A'],
    lineup: 'C B',
    tables: ['C: Fay p2 p4 p1 p3 p6', 'B: p5 q6 q1 q5 q4 Gus q2 q3'],
    totals: 'first 6, second 1, third 5, unranked 2; avoided 1, fewest 1',
    alternatives: [],
    notes: ['presets-took-lineup Cubes C B', 'forced-avoid (host) players Gus counts 1', 'lock-on-avoided (host) players Gus'],
    rows: [
      seatRow('Fay', 1, 1, 'C', 0, 'featured', { ranked: 2, carry: 1 }),
      seatRow('Gus', 2, 6, 'B', 0, 'locked', { ranked: 1, carry: 1, avoided: true }),
    ],
    lineupBy: 'host',
    key: 2751887689,
  },
  S8: {
    title: 'three players',
    input: flight(9, 'A B', [player('Ada', 'B>A'), player('Bo', 'A'), player('Cy', 'B')]),
    plan: plan(1, 'one-table', [3], [3], 3, 3),
    count: ['quota 3000000, valid 3', 'A 1000000, B 2000000; exclude A', 'B 2000000, exhausted 1000000; fill B', 'runners-up A'],
    lineup: 'B',
    tables: ['B: Bo Ada Cy'],
    totals: 'first 2, unranked 1; avoided 0, fewest 0',
    alternatives: ['runner-up A (out B, in A): first 1, avoided 0, unranked 1'],
    notes: ['small-pod counts 3'],
    rows: [seatRow('Bo', 1, 1, 'B', 0, 'unranked', { ranked: 1, carry: 0, misses: [notRunning('A', 1, 'votes')] })],
    lineupBy: 'vote',
    key: 1837561672,
  },
  S9: {
    title: 'twenty players, two avoided seats are the fewest',
    input: S9_INPUT,
    plan: plan(3, 'aim-eight', [8, 6, 6], [8, 6, 6], 6, 10),
    count: ['quota 6666666, valid 20', 'A 10000000, B 10000000, C 0; fill A, B, C', 'runners-up none'],
    lineup: 'A B C',
    tables: ['A: a10 a9 a2 a7 a3 a5 a8 a6', 'B: b1 b9 b4 b7 b2 b5', 'C: a1 b6 b8 b3 a4 b10'],
    totals: 'first 14, second 4, unranked 2; avoided 2, fewest 2',
    alternatives: [],
    notes: [
      'count-edge (host) counts 3 2 3',
      'avoids-all-but-one (host) players a1 a10 a2 a3 a4 a5 a6 a7 a8 a9',
      'forced-avoid (host) players a1 a4 counts 2',
    ],
    rows: [
      seatRow('a1', 3, 1, 'C', 0, 'forced-avoid', { ranked: 1, carry: 1, avoided: true, misses: [full('A', 1, 'draw', 10, 8)], line: 19 }),
      seatRow('a4', 3, 5, 'C', 0, 'forced-avoid', { ranked: 1, carry: 1, avoided: true, misses: [full('A', 1, 'draw', 10, 8)], line: 20 }),
    ],
    lineupBy: 'vote',
    key: null,
  },
  S10: {
    title: 'fourteen players, 8 and 6',
    input: flight(14, 'A B', [...many('a', 7, 'A'), ...many('b', 7, 'B')]),
    plan: plan(2, 'aim-eight', [8, 6], [8, 6], 6, 10),
    count: ['quota 7000000, valid 14', 'A 7000000, B 7000000; fill B, A', 'runners-up none'],
    lineup: 'B A',
    tables: ['B: b6 b5 b1 a2 b3 b4 b2 b7', 'A: a4 a1 a6 a7 a5 a3'],
    totals: 'first 13, unranked 1; avoided 0, fewest 0',
    alternatives: [],
    notes: [],
    rows: [seatRow('a2', 1, 4, 'B', 0, 'unranked', { ranked: 1, carry: 1, misses: [full('A', 1, 'draw', 7, 6)] })],
    lineupBy: 'vote',
    key: null,
  },
  S11: {
    title: 'no ballots',
    input: flight(21, 'A B C', many('n', 8, null)),
    plan: plan(1, 'one-table', [8], [8], 8, 8),
    count: [
      'quota 1, valid 0',
      'A 0, B 0, C 0; exclude B (tie A, C, B by draw)',
      'A 0, C 0; exclude C (tie A, C by draw)',
      'A 0; fill A',
      'runners-up C, B',
    ],
    lineup: 'A',
    tables: ['A: n5 n2 n6 n1 n8 n3 n4 n7'],
    totals: 'no ballot 8; avoided 0, fewest 0',
    alternatives: ['runner-up C (out A, in C): first 0, avoided 0, unranked 0'],
    notes: ['no-ballots'],
    rows: [seatRow('n1', 1, 4, 'A', 0, 'no-ballot', { ranked: 0, carry: 0 })],
    lineupBy: 'no-ballots',
    key: null,
  },
  S12: {
    title: 'one table, Lantern or Thicket',
    input: S12_INPUT,
    plan: plan(1, 'one-table', [8], [8], 8, 8),
    count: ['quota 8000000, valid 8', 'L 7000000, T 1000000; exclude T', 'L 7000000, exhausted 1000000; fill L', 'runners-up T'],
    lineup: 'L',
    tables: ['L: Dov Cal Ana Ben Eve Gil Hal Fox'],
    totals: 'first 7, unranked 1; avoided 1, fewest 1',
    alternatives: ['fewer-avoids T (out L, in T): first 1, avoided 0, unranked 2'],
    notes: ['forced-avoid (host) players Hal counts 1', 'fewer-avoids-lineup (host) Cubes T L counts 1 1 0 7 1'],
    rows: [
      seatRow('Hal', 1, 7, 'L', 0, 'avoids-all-running', { ranked: 1, carry: 1, avoided: true, misses: [notRunning('T', 1, 'votes')] }),
      seatRow('Ana', 1, 3, 'L', 1, 'first-choice', { ranked: 2, carry: 0 }),
      seatRow('Cal', 1, 2, 'L', 1, 'first-choice', { ranked: 1, carry: 0 }),
    ],
    lineupBy: 'vote',
    key: null,
  },
  S12b: {
    title: 'S12 with the host lineup',
    input: { ...S12_INPUT, lineup: ['L'] },
    plan: plan(1, 'host-lineup', [8], [8], 8, 8),
    count: null,
    lineup: 'L',
    tables: ['L: Dov Cal Ana Ben Eve Gil Hal Fox'],
    totals: 'first 7, unranked 1; avoided 1, fewest 1',
    alternatives: [],
    notes: ['forced-avoid (host) players Hal counts 1'],
    rows: [seatRow('Hal', 1, 7, 'L', 0, 'avoids-all-running', { ranked: 1, carry: 1, avoided: true, misses: [notRunning('T', 1, 'host')] })],
    lineupBy: 'host',
    key: 4119215277,
  },
  S13: {
    title: 'carry after a long shot first choice',
    input: flight(13, 'A B C', [...many('a', 6, 'A>B'), player('Zed', 'C>A'), player('Yan', 'B>A')]),
    plan: plan(1, 'one-table', [8], [8], 8, 8),
    count: [
      'quota 8000000, valid 8',
      'A 6000000, B 1000000, C 1000000; exclude B (tie C, B by draw)',
      'A 7000000, C 1000000; exclude C',
      'A 8000000; fill A',
      'runners-up C, B',
    ],
    lineup: 'A',
    tables: ['A: a5 Zed a1 Yan a3 a4 a6 a2'],
    totals: 'first 6, second 2; avoided 0, fewest 0',
    alternatives: ['runner-up C (out A, in C): first 1, avoided 0, unranked 7'],
    notes: [],
    rows: [
      seatRow('Zed', 1, 2, 'A', 2, 'later-choice', { ranked: 2, carry: 0, misses: [notRunning('C', 1, 'votes')] }),
      seatRow('Yan', 1, 4, 'A', 2, 'later-choice', { ranked: 2, carry: 0, misses: [notRunning('B', 1, 'votes')] }),
      seatRow('a1', 1, 3, 'A', 1, 'first-choice', { ranked: 2, carry: 0 }),
    ],
    lineupBy: 'vote',
    key: null,
  },
  S14: {
    title: 'one table, a tie only the draw settles',
    input: flight(15, 'A B', [player('Ana', 'A'), player('Ben', 'A'), player('Cal', 'B'), player('Dov', 'B')]),
    plan: plan(1, 'one-table', [4], [4], 4, 4),
    count: ['quota 4000000, valid 4', 'A 2000000, B 2000000; exclude B (tie A, B by draw)', 'A 2000000, exhausted 2000000; fill A', 'runners-up B'],
    lineup: 'A',
    tables: ['A: Ben Ana Cal Dov'],
    totals: 'first 2, unranked 2; avoided 0, fewest 0',
    alternatives: ['runner-up B (out A, in B): first 2, avoided 0, unranked 2'],
    notes: ['small-pod counts 4', 'lineup-by-draw (host) Cubes A B'],
    rows: [
      seatRow('Cal', 1, 3, 'A', 0, 'unranked', { ranked: 1, carry: 0, misses: [notRunning('B', 1, 'draw')] }),
      seatRow('Ana', 1, 2, 'A', 1, 'first-choice', { ranked: 1, carry: 0 }),
    ],
    lineupBy: 'tie',
    key: null,
  },
  S15: {
    title: 'one table, nobody ranks a Cube',
    input: flight(2, 'A B', [player('Mia', '', 'A'), player('Ned', '', 'B'), ...many('n', 4, null)]),
    plan: plan(1, 'one-table', [6], [6], 6, 6),
    count: ['quota 1, valid 0', 'A 0, B 0; exclude A (tie B, A by draw)', 'B 0; fill B', 'runners-up A'],
    lineup: 'B',
    tables: ['B: n4 Ned n1 Mia n3 n2'],
    totals: 'no ranking 2, no ballot 4; avoided 1, fewest 1',
    alternatives: ['runner-up A (out B, in A): first 0, avoided 1, unranked 0'],
    notes: ['no-ballots', 'forced-avoid (host) players Ned counts 1'],
    rows: [
      seatRow('Ned', 1, 2, 'B', 0, 'avoids-all-running', { ranked: 0, carry: 1, avoided: true }),
      seatRow('Mia', 1, 4, 'B', 0, 'no-ranking', { ranked: 0, carry: 0 }),
    ],
    lineupBy: 'no-ballots',
    key: null,
  },
  S16: {
    title: 'one table, a draw settles a tie, and a player sits at a Cube they marked',
    input: flight(4, 'A B', [...many('a', 3, 'A>B'), ...many('b', 3, 'B'), player('c1', '', 'A'), player('c2', '', 'B')]),
    plan: plan(1, 'one-table', [8], [8], 8, 8),
    count: ['quota 6000000, valid 6', 'A 3000000, B 3000000; exclude B (tie A, B by draw)', 'A 3000000, exhausted 3000000; fill A', 'runners-up B'],
    lineup: 'A',
    tables: ['A: c2 a1 b3 b1 b2 a2 a3 c1'],
    totals: 'first 3, unranked 3, no ranking 2; avoided 1, fewest 1',
    alternatives: ['runner-up B (out A, in B): first 3, avoided 1, unranked 0'],
    notes: ['lineup-by-draw (host) Cubes A B', 'forced-avoid (host) players c1 counts 1'],
    rows: [
      seatRow('c1', 1, 8, 'A', 0, 'avoids-all-running', { ranked: 0, carry: 1, avoided: true }),
      seatRow('b1', 1, 4, 'A', 0, 'unranked', { ranked: 1, carry: 0, misses: [notRunning('B', 1, 'draw')] }),
      seatRow('a1', 1, 2, 'A', 1, 'first-choice', { ranked: 2, carry: 0 }),
    ],
    lineupBy: 'tie',
    key: null,
  },
  S17: {
    title: 'seats held for players with nowhere else to go',
    input: flight(5, 'A B', [...many('a', 6, 'A', 'B'), ...many('b', 10, 'A>B')]),
    plan: plan(2, 'aim-eight', [8, 8], [8, 8], 6, 10),
    count: ['quota 8000000, valid 16', 'A 16000000, B 0; fill A, B', 'runners-up none'],
    lineup: 'A B',
    tables: ['A: a6 a1 a4 b2 a5 a2 a3 b10', 'B: b7 b1 b4 b3 b9 b6 b8 b5'],
    totals: 'first 8, second 8; avoided 0, fewest 0',
    alternatives: [],
    notes: [],
    rows: [
      seatRow('b8', 2, 7, 'B', 2, 'later-choice', { ranked: 2, carry: 1, misses: [held('A', 1)] }),
      seatRow('b7', 2, 1, 'B', 2, 'later-choice', { ranked: 2, carry: 1, misses: [full('A', 1, 'draw', 16, 8)] }),
    ],
    lineupBy: 'vote',
    key: null,
  },
  S18: {
    title: 'one mark moves the lineup, with no avoids tie note',
    input: S18_INPUT,
    plan: plan(4, 'aim-eight', [8, 8, 8, 6], [8, 8, 8, 6], 6, 10),
    count: [
      'quota 5750000, valid 23',
      'A 5000000, B 3000000, C 5000000, D 5000000, E 2000000, F 3000000; exclude E',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; elect C',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; elect D',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; surplus C 250000 of 6000000',
      'A 5041666, B 3083332, C 5750004, D 6000000, F 3000000, exhausted 124998; surplus D 250000 of 6000000',
      'A 5041666, B 3124998, C 5750004, D 5750004, F 3124998, exhausted 208330; exclude F (tie B, F by earlier-count)',
      'A 6041666, B 5208330, C 5750004, D 5750004, exhausted 249996; fill A, B',
      'runners-up F, E',
    ],
    lineup: 'C D A B',
    tables: null,
    totals: 'first 18, second 5, no ranking 4, no ballot 3; avoided 0, fewest 0',
    alternatives: ['runner-up C D A F (out B, in F): first 18, avoided 0, unranked 1'],
    notes: [],
    rows: [],
    lineupBy: 'vote',
    key: null,
  },
  [S18_SECOND]: {
    title: 'S18 after p24 takes away their mark on D',
    input: withBallot(S18_INPUT, 'p24', ''),
    plan: plan(4, 'aim-eight', [8, 8, 8, 6], [8, 8, 8, 6], 6, 10),
    count: [
      'quota 5750000, valid 23',
      'A 5000000, B 3000000, C 5000000, D 5000000, E 2000000, F 3000000; exclude E',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; elect D',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; elect C',
      'A 5000000, B 3000000, C 6000000, D 6000000, F 3000000; surplus D 250000 of 6000000',
      'A 5000000, B 3041666, C 6000000, D 5750004, F 3124998, exhausted 83332; surplus C 250000 of 6000000',
      'A 5041666, B 3124998, C 5750004, D 5750004, F 3124998, exhausted 208330; exclude B (tie F, B by earlier-count)',
      'A 6083332, C 5750004, D 5750004, F 3208330, exhausted 2208330; fill A, F',
      'runners-up B, E',
    ],
    lineup: 'D C A F',
    tables: null,
    totals: 'first 18, second 4, unranked 1, no ranking 4, no ballot 3; avoided 0, fewest 0',
    alternatives: ['runner-up D C A B (out F, in B): first 18, avoided 0, unranked 0'],
    notes: ['lineup-by-draw (host) Cubes D C'],
    rows: [],
    lineupBy: 'vote',
    key: null,
  },
};

const stagedCache = new Map<string, StageResult>();

/** The staging of one example, staged once and shared by the tests that read it. */
function staged(name: string): StageResult {
  const fixture = STAGINGS[name];
  assert.ok(fixture, `no staging example ${name}`);
  const known = stagedCache.get(name);
  if (known !== undefined) return known;
  const r = stage(fixture.input);
  stagedCache.set(name, r);
  return r;
}

/** What holds for every staging: seats, rows, totals, tallies and the count's lists agree with each other and with the input. */
function wellFormed(label: string, input: StageInput, r: StageResult): void {
  const ids = input.players.map((p) => p.id);
  const tables = r.seating.tables;
  assert.deepEqual(tables.map((t) => t.table), tables.map((_, i) => i + 1), `${label}: tables numbered 1 to T`);
  assert.deepEqual([tables.length, tables.map((t) => t.seats.length)], [r.plan.tables, r.plan.sizes], `${label}: tables and sizes as planned`);
  assert.deepEqual(r.seating.unseated, [], `${label}: nobody unseated`);
  assert.deepEqual(tables.flatMap((t) => t.seats).sort(), [...ids].sort(), `${label}: every player sits once`);
  assert.equal(new Set(tables.map((t) => t.cubeId)).size, tables.length, `${label}: a different Cube at each table`);
  const want = tables.flatMap((t) => t.seats.map((id, i) => `${id} ${t.table} ${i + 1} ${t.cubeId}`));
  assert.deepEqual(r.rows.map((row) => `${row.playerId} ${row.table} ${row.seat} ${row.cubeId}`), want, `${label}: rows follow the seating`);
  for (const row of r.rows) {
    const ballot = input.players.find((p) => p.id === row.playerId)?.ballot ?? null;
    const ranked = ballot === null ? 0 : ballot.ranking.length;
    assert.deepEqual([row.reason.rank, row.reason.ranked], [row.rank, ranked], `${label} ${row.playerId}: reason rank and ranked`);
  }
  const t = r.totals;
  assert.deepEqual([t.players, t.tables], [ids.length, r.plan.tables], `${label}: totals count the players and tables`);
  assert.equal(t.first + t.second + t.third + t.unranked + t.noRanking + t.noBallot, t.players, `${label}: each player in one group`);
  assert.deepEqual([t.avoided, t.fewestAvoided], [r.rows.filter((row) => row.avoided).length, t.avoided], `${label}: avoided seats`);
  const presets = new Set([
    ...(input.featured ? [input.featured.cubeId] : []),
    ...(input.locks ?? []).map((lock) => lock.cubeId),
    ...(input.lineup ?? []),
  ]);
  assert.deepEqual(r.tallies.map((tally) => tally.cubeId), input.cubes.map((cube) => cube.id), `${label}: one tally per Cube on offer`);
  for (const tally of r.tallies) {
    const here = r.rows.filter((row) => row.cubeId === tally.cubeId);
    const runs = tables.some((table) => table.cubeId === tally.cubeId);
    assert.deepEqual(
      [tally.runs, tally.preset, tally.seated, tally.seatedFirst],
      [runs, presets.has(tally.cubeId), here.length, here.filter((row) => row.rank === 1).length],
      `${label}: tally of ${tally.cubeId}`,
    );
  }
  if (r.count !== null) {
    const elected: string[] = [];
    const excluded: string[] = [];
    for (const step of r.count.stages) {
      const action = step.action;
      if (action.kind === 'preset' || action.kind === 'fill') elected.push(...action.cubes);
      if (action.kind === 'elect') elected.push(action.cube);
      if (action.kind === 'exclude') excluded.push(action.cube);
    }
    assert.deepEqual([r.count.seats, r.count.elected, r.count.excluded], [r.plan.tables, elected, excluded], `${label}: the count's lists follow its stages`);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r, `${label}: a plain JSON object`);
}

for (const [name, fixture] of Object.entries(STAGINGS)) {
  test(`staging ${name}: ${fixture.title}`, () => {
    const { input } = fixture;
    const r = staged(name);
    wellFormed(name, input, r);
    assert.deepEqual(r.plan, fixture.plan, `${name}: plan`);
    assert.deepEqual(countLines(r.count), fixture.count, `${name}: count`);
    assert.equal(lineupOf(r.seating), fixture.lineup, `${name}: Cubes in table order`);
    if (fixture.tables !== null) assert.deepEqual(tableLines(r.seating), fixture.tables, `${name}: tables in seat order`);
    assert.equal(totalsLine(r.totals), fixture.totals, `${name}: totals`);
    assert.deepEqual(r.alternatives.map(alternativeLine), fixture.alternatives, `${name}: alternatives`);
    assert.deepEqual(r.notes.map(noteLine), fixture.notes, `${name}: notes`);
    for (const row of fixture.rows) assert.deepEqual(rowOf(r.rows, row.playerId), row, `${name}: row of ${row.playerId}`);
    assert.equal(r.lineupBy, fixture.lineupBy, `${name}: lineupBy`);
    if (fixture.key !== null) assert.equal(r.inputKey, fixture.key, `${name}: input key`);

    // Checked as staged: no block, no warning, the same rows, totals and lineupBy (section 11; property 18).
    const check = checked(input, r.seating, r);
    assert.deepEqual([check.blocks, check.warnings, check.lineupBy], [[], [], r.lineupBy], `${name}: checkStaging`);
    assert.deepEqual([check.rows, check.totals], [r.rows, r.totals], `${name}: checkStaging rows and totals`);

    // With alternatives off: the same staging and key, no alternatives, and no fewer-avoids-lineup note.
    const bare = stage(input, { alternatives: false });
    assert.deepEqual(
      [bare.seating, bare.plan, bare.count, bare.lineupBy, bare.inputKey, bare.rows, bare.totals, bare.tallies],
      [r.seating, r.plan, r.count, r.lineupBy, r.inputKey, r.rows, r.totals, r.tallies],
      `${name}: alternatives off`,
    );
    assert.deepEqual([bare.alternatives, bare.notes], [[], r.notes.filter((note) => note.code !== 'fewer-avoids-lineup')], `${name}: alternatives off`);

    // Each alternative's price is what staging with its lineup as the host lineup gives (section 10).
    for (const alternative of r.alternatives) {
      const switched = stage({ ...input, lineup: alternative.lineup }).totals;
      const price = { first: switched.first, avoided: switched.avoided, unranked: switched.unranked };
      assert.deepEqual(alternative.price, price, `${name}: the price of ${alternative.lineup.join(' ')}`);
    }

    // Players in another order give the same staging (property 3).
    const seed = input.seed;
    assert.deepEqual(stage({ ...input, players: shuffled(input.players, seed) }), r, `${name}: players shuffled with seed ${seed}`);

    // On a staging no swap can free a player the staging could not keep off a Cube they marked (property 21).
    for (const row of r.rows) {
      if (row.reason.code === 'forced-avoid' || row.reason.code === 'avoids-all-running') {
        assert.deepEqual(swapsFor(input, r.seating, row.playerId), [], `${name}: no swap for ${row.playerId}`);
      }
    }

    assert.ok(sayAll(fromStaging(name, input, r)) > 0, `${name}: sentences`);
  });
}

test('staging S18: the two counts first differ at stage 2, where marks chose between C and D, and no exclusion ties on marks', () => {
  const first = staged('S18').count;
  const second = staged(S18_SECOND).count;
  assert.ok(first !== null && second !== null, 'both stagings count');
  const differ = first.stages.findIndex((step, i) => JSON.stringify(step) !== JSON.stringify(second.stages[i]));
  assert.equal(differ, 1, 'the counts first differ at stage 2');
  assert.deepEqual([first.stages[1].action, second.stages[1].action], [{ kind: 'elect', cube: 'C' }, { kind: 'elect', cube: 'D' }]);
  const ties = [...first.stages, ...second.stages].map((step) => (step.action.kind === 'exclude' ? step.action.tie : null));
  assert.ok(ties.every((tie) => tie === null || tie.by !== 'avoids'), 'no tie settled by avoid marks');
  assert.notEqual(staged('S18').inputKey, staged(S18_SECOND).inputKey, 'the mark is part of the input key');
  const marks = (name: string): string[] => staged(name).tallies.map((tally) => `${tally.cubeId} ${tally.avoids}`);
  assert.deepEqual(marks('S18'), ['A 2', 'B 5', 'C 2', 'D 3', 'E 5', 'F 7']);
  assert.deepEqual(marks(S18_SECOND), ['A 2', 'B 5', 'C 2', 'D 2', 'E 5', 'F 7']);
});

/** How each exclusion of the count was settled, in stage order: by votes, or by the tie's rule. */
const exclusionsOf = (r: StageResult): string[] =>
  (r.count?.stages ?? []).flatMap((step) => (step.action.kind === 'exclude' ? [`${step.action.cube} by ${step.action.tie?.by ?? 'votes'}`] : []));

test('S4 and S12: what one ballot\'s marks can and cannot move', () => {
  const s4 = STAGINGS.S4.input;
  const without = (input: StageInput, ids: string[]): StageInput => ids.reduce((night, id) => withBallot(night, id, 'B'), input);
  assert.deepEqual([lineupOf(staged('S4').seating), exclusionsOf(staged('S4'))], ['B', ['A by avoids']], 'S4');
  const b1Unmarked = stage(without(s4, ['b1']));
  assert.deepEqual([lineupOf(b1Unmarked.seating), exclusionsOf(b1Unmarked)], ['B', ['A by avoids']], 'S4 with b1 unmarked: Bramble still runs');
  const noMarks = stage(without(s4, ['b1', 'b2', 'b3']));
  assert.deepEqual([lineupOf(noMarks.seating), exclusionsOf(noMarks)], ['A', ['B by draw']], 'S4 with no marks: the draw runs Arcana');
  const b1Only = stage(without(s4, ['b2', 'b3']));
  assert.deepEqual([lineupOf(b1Only.seating), exclusionsOf(b1Only)], ['B', ['A by avoids']], 'S4 with only b1 marked: Bramble runs');

  assert.equal(lineupOf(stage(withBallot(S12_INPUT, 'Hal', 'T')).seating), 'L', 'S12 with Hal unmarked: Lantern still runs');
  const thicket = stage({ ...S12_INPUT, lineup: ['T'] });
  assert.deepEqual(thicket.totals, totalsOf(8, 1, { first: 1, second: 5, unranked: 2 }), 'S12 with Thicket, the host alternative');
});

test('input keys: the S8 and S7 texts of section 10 hash to their keys, which the stagings carry', () => {
  for (const name of ['S8', 'S7']) {
    const found = new RegExp(`${name} gives (?:the text )?\`([^\`]+)\` and the key (\\d+)`).exec(ENGINE);
    assert.ok(found, `ENGINE.md gives the ${name} text`);
    assert.equal(hash32(found[1]), Number(found[2]), `${name}: hash32 of the text`);
    assert.equal(staged(name).inputKey, Number(found[2]), `${name}: the staging's key`);
  }
});

// ---------- refusals, section 22.2 ----------

const BASE = flight(1, 'A B', many('p', 8, 'A>B'));

const REFUSALS: [string, StageInput, StageErrorCode][] = [
  ['R1', { ...BASE, podCount: 2.5 }, 'bad-pod-count'],
  ['R2', { ...BASE, podCount: 3 }, 'too-few-cubes'],
  ['R3', { ...BASE, lineup: ['A'], locks: [{ playerId: 'p1', cubeId: 'B' }] }, 'lock-outside-lineup'],
  ['R4', { ...BASE, locks: [{ playerId: 'p1', cubeId: 'A' }, { playerId: 'p2', cubeId: 'B' }] }, 'locks-need-pods'],
  ['R5', { ...BASE, cubes: offer('A B C D L'), podCount: 5 }, 'pods-too-small'],
  [
    'R6',
    { ...BASE, players: many('p', 12, 'A>B'), podCount: 2, locks: many('p', 8, 'A>B').map((p) => ({ playerId: p.id, cubeId: 'A' })) },
    'locks-overfill',
  ],
  ['R7', { ...BASE, seed: -1 }, 'bad-seed'],
];

test('R1 to R7: each refusal comes back alone from stageFlight and from every fix tool that reads the input', () => {
  const seating = stage(BASE).seating;
  for (const [name, input, code] of REFUSALS) {
    const want = { error: code };
    assert.deepEqual(stageFlight(frozen(input)), want, `${name}: stageFlight`);
    assert.deepEqual(stageFlight(frozen(input), { alternatives: false }), want, `${name}: stageFlight with alternatives off`);
    assert.deepEqual(checkStaging(frozen(input), frozen(seating), null), want, `${name}: checkStaging`);
    assert.deepEqual(checkMove(frozen(input), frozen(seating), 'p1', 1), want, `${name}: checkMove`);
    assert.deepEqual(moveOptions(frozen(input), frozen(seating), 'p1'), want, `${name}: moveOptions`);
    assert.deepEqual(potentialSwaps(frozen(input), frozen(seating), 'p1'), want, `${name}: potentialSwaps`);
    assert.deepEqual(potentialAdds(frozen(input), frozen(seating), 1), want, `${name}: potentialAdds`);
    clean(`${name} message`, STAGE_MESSAGES[code]);
  }
});

// ---------- words, section 22.3 ----------

/** The section 22.3 table, line for line: example, output, text. */
const WORDS: [string, string, string][] = [
  ['S1', 'summary', '16 of 16 players got their first choice.'],
  ['S1', 'note', 'Table sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble).'],
  [
    'S2',
    'summary',
    '15 of 16 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these tables allow.',
  ],
  [
    'S2',
    'notes',
    'Table sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble). / a2 sits at a Cube they marked to avoid. No seating with these Cubes does better. / With Cinder in place of Bramble, 0 players would sit at a Cube they marked to avoid (1 now) and 8 would get their first choice (15 now). You can switch to that lineup.',
  ],
  [
    'S2',
    'a2 player',
    'You are at Bramble, a Cube you marked to avoid. No seating of the Cubes that run could keep everyone off Cubes they marked, and other players were ahead of you in line.',
  ],
  [
    'S2',
    'a2 host',
    'a2 is at Bramble, a Cube a2 marked to avoid. No seating of the Cubes that run could keep everyone off Cubes they marked; a2 was 16 of 16 in line.',
  ],
  ['S2', 'b1 player', 'You got your first choice, Bramble.'],
  ['S2b', 'summary', '8 of 16 players got their first choice, 3 their second and 5 a later choice.'],
  [
    'S2b',
    'b1 player',
    'You got your third choice, Cinder. The host chose the Cubes, and Bramble is not one of them. Arcana filled with players who ranked it higher.',
  ],
  ['S2b', 'a10 player', 'You got your second choice, Cinder. Arcana had 8 open seats for 11 players, and the draw went to others.'],
  [
    'S3',
    'summary',
    '11 of 16 players got their first choice, 2 a Cube they did not rank and 3 ranked nothing. 2 sit at a Cube they marked to avoid, the fewest these tables allow.',
  ],
  [
    'S3',
    'notes',
    'Xan marked every Cube but one to avoid. / Table sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble). / a2 and a3 sit at a Cube they marked to avoid. No seating with these Cubes does better. / With Cinder in place of Bramble, 1 player would sit at a Cube they marked to avoid (2 now) and 8 would get their first choice (11 now). You can switch to that lineup.',
  ],
  [
    'S3',
    'a2 player',
    'You are at Bramble, a Cube you marked to avoid. No seating of the Cubes that run could keep everyone off Cubes they marked, and other players were ahead of you in line.',
  ],
  ['S3', 'Xan player', 'You got your first choice, Bramble.'],
  ['S3', 'n1 player', 'You sent no ballot, so you took an open seat at Bramble.'],
  [
    'S3b',
    'summary',
    '8 of 16 players got their first choice, 5 a Cube they did not rank and 3 ranked nothing. 1 sits at a Cube they marked to avoid, the fewest these tables allow.',
  ],
  ['S3b', 'Xan player', 'You are at Cinder. You marked every Cube that runs to avoid.'],
  ['S3b', 'Xan host', 'Xan is at Cinder. Xan marked every Cube that runs to avoid.'],
  ['S4', 'a1 player', 'You got your second choice, Bramble. Arcana tied for a table and lost the tiebreak.'],
  ['S4', 'a1 host', 'a1 got a second choice, Bramble. Arcana tied for a table and lost the tie on avoid marks.'],
  [
    'S5',
    'summary',
    '7 of 8 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these tables allow.',
  ],
  [
    'S5',
    'note',
    'With Cinder in place of Arcana, 0 players would sit at a Cube they marked to avoid (1 now) and 1 would get their first choice (7 now). You can switch to that lineup.',
  ],
  ['S5', 'Xan player', 'You are at Arcana, a Cube you marked to avoid. Arcana won the vote for the only table.'],
  ['S5', 'Xan host', 'Xan is at Arcana, a Cube Xan marked to avoid. Arcana won the vote for the only table.'],
  ['S6', 'a6 player', 'You got your second choice, Bramble. Arcana had 8 open seats for 11 players, and the draw went to others.'],
  ['S6', 'Pia host', 'Pia got a first choice, Arcana.'],
  ['S7', 'note', 'Featured and locked players fix the Cube at every table (Cinder and Bramble), so the vote did not pick any Cube.'],
  ['S7', 'Fay player', 'The host featured you at table 1 with Cinder.'],
  ['S7', 'Gus host', 'Gus is locked to Bramble.'],
  ['S7', 'p5 player', 'You got your second choice, Bramble. The host chose the Cubes, and Arcana is not one of them.'],
  ['S8', 'Bo player', 'You are at Bramble, a Cube you did not rank. Arcana did not get enough votes to run.'],
  ['S9', 'count-edge', 'One player fewer would make 2 tables.'],
  [
    'S9',
    'a1 player',
    'You are at Cinder, a Cube you marked to avoid. No seating of the Cubes that run could keep everyone off Cubes they marked, and other players were ahead of you in line.',
  ],
  [
    'S9',
    'a1 host',
    'a1 is at Cinder, a Cube a1 marked to avoid. No seating of the Cubes that run could keep everyone off Cubes they marked; a1 was 19 of 20 in line.',
  ],
  ['S9', 'b6 player', 'You got your second choice, Cinder. Bramble had 6 open seats for 10 players, and the draw went to others.'],
  [
    'S10',
    'a2 player',
    'You are at Bramble, a Cube you did not rank. You ranked only 1 Cube. Arcana had 6 open seats for 7 players, and the draw went to others.',
  ],
  [
    'S10',
    'a2 host',
    'a2 is at Bramble, a Cube a2 did not rank. a2 ranked only 1 Cube. Arcana had 6 open seats for 7 players, and the draw went to others.',
  ],
  ['S11', 'summary', '0 of 8 players got their first choice and 8 ranked nothing.'],
  ['S11', 'note', 'Nobody ranked a Cube, so the lineup came from avoid marks and the draw.'],
  [
    'S12',
    'summary',
    '7 of 8 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these tables allow.',
  ],
  [
    'S12',
    'note',
    'With Thicket in place of Lantern, 0 players would sit at a Cube they marked to avoid (1 now) and 1 would get their first choice (7 now). You can switch to that lineup.',
  ],
  ['S12', 'Hal player', 'You are at Lantern, a Cube you marked to avoid. Lantern won the vote for the only table.'],
  ['S12b', 'Hal player', 'You are at Lantern, a Cube you marked to avoid. The host chose Lantern for the only table.'],
  ['S12b', 'Hal host', 'Hal is at Lantern, a Cube Hal marked to avoid. The host chose Lantern for the only table.'],
  ['S13', 'Yan player', 'You got your second choice, Arcana. Bramble did not get enough votes to run.'],
  ['S14', 'note', 'A draw settled a tie between Arcana and Bramble. You can pick the lineup by hand.'],
  ['S14', 'Cal player', 'You are at Arcana, a Cube you did not rank. Bramble tied for a table and lost the tiebreak.'],
  ['S14', 'Cal host', 'Cal is at Arcana, a Cube Cal did not rank. Bramble tied for a table and lost the draw.'],
  [
    'S15',
    'summary',
    '0 of 6 players got their first choice and 6 ranked nothing. 1 sits at a Cube they marked to avoid, the fewest these tables allow.',
  ],
  ['S15', 'Ned player', 'You are at Bramble, a Cube you marked to avoid. Nobody ranked a Cube, so the lineup came from avoid marks and the draw.'],
  [
    'S16',
    'summary',
    '3 of 8 players got their first choice, 3 a Cube they did not rank and 2 ranked nothing. 1 sits at a Cube they marked to avoid, the fewest these tables allow.',
  ],
  ['S16', 'c1 player', 'You are at Arcana, a Cube you marked to avoid. Arcana tied for the only table and won the tiebreak.'],
  ['S16', 'c1 host', 'c1 is at Arcana, a Cube c1 marked to avoid. Arcana tied for the only table and won the tiebreak.'],
  ['S16', 'b1 player', 'You are at Arcana, a Cube you did not rank. Bramble tied for a table and lost the tiebreak.'],
  ['S16', 'b1 host', 'b1 is at Arcana, a Cube b1 did not rank. Bramble tied for a table and lost the draw.'],
  ['S17', 'b8 player', 'You got your second choice, Bramble. The last seats at Arcana were held for players who could not sit anywhere else.'],
  [
    'S6b',
    'summary',
    '13 of 16 players got their first choice, 2 their second and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid.',
  ],
  ['S6b', 'b1 player', 'You are at Bramble, a Cube you marked to avoid. The seating was made before the latest changes.'],
  ['S6b', 'b1 host', 'b1 is at Bramble, a Cube b1 marked to avoid. The seating was made before the latest changes.'],
];

/** For the table's "note" lines: which of the example's notes it is. */
const NOTE_FOR: Record<string, StageNoteCode> = {
  S1: 'sizes-moved-for-avoids',
  S5: 'fewer-avoids-lineup',
  S7: 'presets-took-lineup',
  S11: 'no-ballots',
  S12: 'fewer-avoids-lineup',
  S14: 'lineup-by-draw',
};

/** S6b: S6's input after b1 becomes A, avoid B, and a6 becomes B > A, checked against S6's staging. */
function changedS6(): { input: StageInput; check: StagingCheck } {
  const input = withBallot(withBallot(S6_INPUT, 'b1', 'A', 'B'), 'a6', 'B>A');
  return { input, check: checked(input, staged('S6').seating, staged('S6')) };
}

/** The words for one output of the table: the summary, every note, one note, or one seat for the player or the host. */
function spoken(source: Source, output: string): string {
  const names = namesOf(source.input);
  if (output === 'summary') return summaryText(source.totals);
  if (output === 'notes') return source.notes.map((note) => noteText(note, names)).join(' / ');
  if (output === 'note' || output === 'count-edge') {
    const code = output === 'note' ? NOTE_FOR[source.label] : 'count-edge';
    const found = source.notes.filter((note) => note.code === code);
    assert.equal(found.length, 1, `${source.label}: one ${code} note`);
    return noteText(found[0], names);
  }
  const [playerId, side] = output.split(' ');
  const text = seatText(source, playerId);
  return side === 'player' ? text.player : text.host;
}

test('words: every sentence of section 22.3, made from the staged rows with facts from each staging (from the check for S6b)', () => {
  const sources = new Map<string, Source>();
  for (const [name] of WORDS) {
    if (sources.has(name)) continue;
    if (name === 'S6b') {
      const { input, check } = changedS6();
      sources.set(name, fromCheck(name, input, check));
    } else {
      sources.set(name, fromStaging(name, STAGINGS[name].input, staged(name)));
    }
  }
  for (const [name, output, text] of WORDS) {
    const source = sources.get(name);
    assert.ok(source, name);
    assert.equal(clean(`${name} ${output}`, spoken(source, output)), text, `${name} ${output}`);
  }
});

// ---------- check and fix tools, section 22.4 ----------

test('S6: a move, the players who could join a table, a seat moved by hand, and the edge outputs', () => {
  const r = staged('S6');
  const { seating } = r;
  assert.deepEqual(moved(S6_INPUT, seating, 'a6', 1), {
    ok: true,
    blocks: [],
    warnings: [],
    rankNow: 2,
    rankAfter: 1,
    avoidedAfter: false,
    carryAfter: 0,
    sizesAfter: [9, 7],
    totalsAfter: totalsOf(16, 2, { first: 14, second: 2 }),
  });
  const adds = addsFor(S6_INPUT, seating, 2);
  assert.equal(adds.length, 8, 'everyone at table 1 could join table 2');
  const first = ['a3', 'a1', 'a2'].map((id) => ({ player: id, from: 1, rankHere: 2, costNow: 1, leavesSmall: false, makesBig: false }));
  assert.deepEqual(adds.slice(0, 3), first);

  const byHand = edited(seating, { kind: 'seat', playerId: 'b1', table: 1 }, ['A', 'B']);
  const check = checked(S6_INPUT, byHand, r);
  assert.deepEqual([check.blocks, check.warnings, check.lineupBy], [[], [], 'vote']);
  assert.deepEqual(check.totals, totalsOf(16, 2, { first: 12, second: 4 }));
  assert.deepEqual(rowOf(check.rows, 'b1'), seatRow('b1', 1, 9, 'A', 2, 'host-moved', { ranked: 2, carry: 1 }));
  const source = fromCheck('S6 moved', S6_INPUT, check);
  assert.equal(seatText(source, 'b1').player, 'The host moved you to Arcana.');
  assert.equal(summaryText(check.totals), '12 of 16 players got their first choice and 4 their second.');
  sayAll(source);

  assert.deepEqual(swapsFor(S6_INPUT, seating, 'zz'), []);
  assert.deepEqual(addsFor(S6_INPUT, seating, 3), []);
  assert.deepEqual(moved(S6_INPUT, seating, 'zz', 1), {
    ok: false,
    blocks: ['unknown-player'],
    warnings: [],
    rankNow: 0,
    rankAfter: 0,
    avoidedAfter: false,
    carryAfter: 0,
    sizesAfter: [8, 8],
    totalsAfter: null,
  });
});

test('S6: a walk-up added by hand may move to either table, and has no swap while unseated', () => {
  const input = { ...S6_INPUT, players: [...S6_INPUT.players, player('w1', null)] };
  const seating = edited(staged('S6').seating, { kind: 'add-player', playerId: 'w1' }, ['A', 'B']);
  assert.deepEqual(seating.unseated, ['w1']);
  assert.deepEqual(moved(input, seating, 'w1', 2), {
    ok: true,
    blocks: [],
    warnings: [],
    rankNow: 0,
    rankAfter: 0,
    avoidedAfter: false,
    carryAfter: 0,
    sizesAfter: [8, 9],
    totalsAfter: totalsOf(17, 2, { first: 13, second: 3, noBallot: 1 }),
  });
  assert.deepEqual(optionsFor(input, seating, 'w1'), [
    { table: 1, cubeId: 'A', rank: 0, avoided: false, warnings: [] },
    { table: 2, cubeId: 'B', rank: 0, avoided: false, warnings: [] },
  ]);
  assert.deepEqual(swapsFor(input, seating, 'w1'), []);
});

test('S6b: ballots that change after the staging leave no stale reason, and the swaps say who can help', () => {
  const r = staged('S6');
  const { input, check } = changedS6();
  assert.deepEqual([r.inputKey, keyOf(input)], [448504993, 2481382253]);
  assert.deepEqual([check.blocks, check.warnings, check.lineupBy], [[], [{ code: 'more-avoided', players: ['b1'], tables: [] }], 'vote']);
  assert.deepEqual(check.totals, totalsOf(16, 2, { first: 13, second: 2, unranked: 1, avoided: 1, fewestAvoided: 0 }));
  assert.deepEqual(rowOf(check.rows, 'b1'), seatRow('b1', 2, 2, 'B', 0, 'avoided-after-change', { ranked: 1, carry: 1, avoided: true }));
  assert.deepEqual(rowOf(check.rows, 'a6'), seatRow('a6', 2, 1, 'B', 1, 'first-choice', { ranked: 2, carry: 0 }));
  assert.deepEqual(rowOf(check.rows, 'a7'), rowOf(r.rows, 'a7'), 'a7 keeps the staged reason');
  assert.deepEqual(
    rowOf(check.rows, 'a7'),
    seatRow('a7', 2, 4, 'B', 2, 'later-choice', { ranked: 2, carry: 1, misses: [full('A', 1, 'draw', 11, 8)] }),
  );
  const swaps = swapsFor(input, r.seating, 'b1');
  assert.deepEqual(swaps.map((swap) => swap.with), ['Pia', 'a1', 'a10', 'a2', 'a3', 'a4', 'a5', 'a9']);
  for (const swap of swaps) {
    assert.deepEqual(swap, { with: swap.with, table: 1, myRankThere: 1, theirRankHere: 2, myGain: 3, theirGain: -1 }, swap.with);
  }
  sayAll(fromCheck('S6b', input, check));
});

test('S9 and S7: no swap for a seat the staging could not free or for a locked player, while moveOptions lists every table', () => {
  const r9 = staged('S9');
  assert.deepEqual(swapsFor(S9_INPUT, r9.seating, 'a1'), []);
  assert.deepEqual(optionsFor(S9_INPUT, r9.seating, 'a1'), [
    { table: 1, cubeId: 'A', rank: 1, avoided: false, warnings: ['table-small'] },
    { table: 2, cubeId: 'B', rank: 0, avoided: true, warnings: ['avoided', 'table-small'] },
  ]);
  assert.deepEqual(swapsFor(STAGINGS.S7.input, staged('S7').seating, 'Gus'), []);
});

test('E1: host edits on a staging, then checked and compared', () => {
  const input = flight(6, 'A B C', [...many('a', 8, 'A>B'), ...many('b', 6, 'B>A')]);
  const cubes = ['A', 'B', 'C'];
  const r = stage(input);
  wellFormed('E1', input, r);
  const staging = ['A: a6 a2 a7 a3 a8 a1 a5 a4', 'B: b1 b3 b4 b5 b6 b2'];
  assert.deepEqual(tableLines(r.seating), staging);
  const asStaged = checked(input, r.seating, r);
  assert.deepEqual([asStaged.blocks, asStaged.warnings, asStaged.rows, asStaged.lineupBy], [[], [], r.rows, r.lineupBy]);

  const step1 = edited(r.seating, { kind: 'add-player', playerId: 'w1' }, cubes);
  assert.deepEqual([tableLines(step1), step1.unseated], [staging, ['w1']]);
  const step2 = edited(step1, { kind: 'seat', playerId: 'w1', table: 2 }, cubes);
  const withW1 = ['A: a6 a2 a7 a3 a8 a1 a5 a4', 'B: b1 b3 b4 b5 b6 b2 w1'];
  assert.deepEqual([tableLines(step2), step2.unseated], [withW1, []]);
  assert.deepEqual(editSeating(frozen(step2), frozen({ kind: 'set-cube', table: 1, cubeId: 'B' }), cubes), { error: 'cube-in-use' });
  clean('the message for a Cube in use', EDIT_MESSAGES['cube-in-use']);
  const removed = edited(step2, { kind: 'remove-table', table: 1 }, cubes);
  assert.deepEqual(
    [removed.tables.map((t) => t.table), tableLines(removed), removed.unseated],
    [[1], ['B: b1 b3 b4 b5 b6 b2 w1'], ['a6', 'a2', 'a7', 'a3', 'a8', 'a1', 'a5', 'a4']],
  );
  const swapped = edited(step2, { kind: 'swap-tables', a: 1, b: 2 }, cubes);
  assert.deepEqual([swapped.tables.map((t) => t.table), tableLines(swapped), swapped.unseated], [[1, 2], [withW1[1], withW1[0]], []]);

  const walkUp = { ...input, players: [...input.players, player('w1', null)] };
  const check = checked(walkUp, step2, r);
  assert.deepEqual([check.blocks, check.warnings], [[], []]);
  assert.deepEqual(rowOf(check.rows, 'w1'), seatRow('w1', 2, 7, 'B', 0, 'host-seated', { ranked: 0, carry: 0 }));
  assert.deepEqual(check.rows.filter((row) => row.playerId !== 'w1'), r.rows, 'the other seats keep their staged rows');
  assert.equal(seatText(fromCheck('E1', walkUp, check), 'w1').player, 'The host seated you at Bramble.');
  sayAll(fromCheck('E1', walkUp, check));
  assert.deepEqual(diffSeatings(frozen(r.seating), frozen(step2)), [{ playerId: 'w1', from: null, to: { table: 2, cubeId: 'B' } }]);
});

test('E2: a Cube changed by hand, then another player changes their ballot, then ballot noise that cleans away', () => {
  const input = flight(1, 'A B C', [...many('b', 11, 'B', 'A'), player('p1', 'C>A'), ...many('a', 4, 'A>B')]);
  const r = stage(input);
  wellFormed('E2', input, r);
  assert.deepEqual(countLines(r.count), [
    'quota 8000000, valid 16',
    'A 4000000, B 11000000, C 1000000; elect B',
    'A 4000000, B 11000000, C 1000000; surplus B 3000000 of 11000000',
    'A 4000000, B 8000003, C 1000000, exhausted 2999997; exclude C',
    'A 5000000, B 8000003, exhausted 2999997; fill A',
    'runners-up C',
  ]);
  assert.deepEqual(
    [r.plan.sizes, tableLines(r.seating), r.lineupBy, r.inputKey],
    [[10, 6], ['B: b4 b8 b11 b7 b9 b2 b10 b3 b1 b6', 'A: p1 a4 a2 a1 a3 b5'], 'vote', 3860172084],
  );
  assert.ok(r.notes.some((note) => note.code === 'sizes-moved-for-avoids'), 'E2: sizes moved for avoid marks');
  const p1 = seatRow('p1', 2, 1, 'A', 2, 'later-choice', { ranked: 2, carry: 0, misses: [notRunning('C', 1, 'votes')] });
  assert.deepEqual(rowOf(r.rows, 'p1'), p1);
  const b5 = seatRow('b5', 2, 6, 'A', 0, 'forced-avoid', { ranked: 1, carry: 1, avoided: true, misses: [full('B', 1, 'draw', 11, 10)], line: 16 });
  assert.deepEqual(rowOf(r.rows, 'b5'), b5);
  const asStaged = checked(input, r.seating, r);
  assert.deepEqual([asStaged.blocks, asStaged.warnings, asStaged.rows, asStaged.totals], [[], [], r.rows, r.totals]);
  sayAll(fromStaging('E2', input, r));

  // Table 1's Cube set to Cinder by hand.
  const byHand = checked(input, edited(r.seating, { kind: 'set-cube', table: 1, cubeId: 'C' }, ['A', 'B', 'C']), r);
  assert.deepEqual([byHand.blocks, byHand.warnings, byHand.lineupBy], [[], [], 'host']);
  assert.deepEqual(byHand.totals, totalsOf(16, 2, { first: 4, second: 1, unranked: 11, avoided: 1, fewestAvoided: 1 }));
  assert.deepEqual(rowOf(byHand.rows, 'p1'), seatRow('p1', 2, 1, 'A', 2, 'later-choice', { ranked: 2, carry: 1 }));
  assert.deepEqual(rowOf(byHand.rows, 'b5'), seatRow('b5', 2, 6, 'A', 0, 'avoided-after-change', { ranked: 1, carry: 1, avoided: true }));
  const changedText = 'You are at Arcana, a Cube you marked to avoid. The seating was made before the latest changes.';
  const byHandSource = fromCheck('E2 by hand', input, byHand);
  assert.deepEqual(
    [seatText(byHandSource, 'p1').player, seatText(byHandSource, 'b5').player],
    ['You got your second choice, Arcana.', changedText],
  );
  sayAll(byHandSource);

  // From the staging with no edit, b1 drops their mark.
  const changed = withBallot(input, 'b1', 'B');
  assert.equal(keyOf(changed), 1752311106);
  const after = checked(changed, r.seating, r);
  assert.deepEqual([after.blocks, after.warnings, after.lineupBy], [[], [{ code: 'more-avoided', players: ['b5'], tables: [] }], 'vote']);
  assert.deepEqual(after.totals, totalsOf(16, 2, { first: 14, second: 1, unranked: 1, avoided: 1, fewestAvoided: 0 }));
  assert.deepEqual(rowOf(after.rows, 'b5'), seatRow('b5', 2, 6, 'A', 0, 'avoided-after-change', { ranked: 1, carry: 1, avoided: true }));
  assert.deepEqual(rowOf(after.rows, 'b1'), seatRow('b1', 1, 9, 'B', 1, 'first-choice', { ranked: 1, carry: 0 }));
  assert.deepEqual(rowOf(after.rows, 'p1'), p1, 'p1 keeps the staged reason');
  const afterSource = fromCheck('E2 changed', changed, after);
  assert.equal(seatText(afterSource, 'b5').player, changedText);
  sayAll(afterSource);
  assert.deepEqual(swapsFor(changed, r.seating, 'b5'), [{ with: 'b1', table: 1, myRankThere: 1, theirRankHere: 0, myGain: 4, theirGain: -3 }]);
  assert.deepEqual(swapsFor(input, r.seating, 'b5'), []);

  // Noise that cleans away: an id not on offer, and the same mark twice.
  const noisy = withBallot(input, 'b1', 'B>Z', 'A,A');
  assert.equal(keyOf(noisy), 3860172084);
  const same = checked(noisy, r.seating, r);
  assert.deepEqual([same.blocks, same.warnings, same.rows, same.totals, same.lineupBy], [[], [], r.rows, r.totals, 'vote']);
  assert.deepEqual(rowOf(same.rows, 'b5'), b5);
});

// ---------- pods, sections 22.5 and 22.6 ----------

const HOST: Actor = { role: 'host' };
/** A player acting in their own name. */
const as = (id: string): Actor => ({ role: 'player', id });
const start = (round: number): PodAction => ({ type: 'start-round', actor: HOST, round });
const FINISH: PodAction = { type: 'finish', actor: HOST };
const report = (actor: Actor, round: number, who: string, result: ResultInput): PodAction => ({ type: 'report', actor, round, player: who, result });
const bye = (who: string, why: ByeWhy): PairingNote => ({ kind: 'bye', player: who, why });
const rematch = (a: string, b: string, times: number): PairingNote => ({ kind: 'rematch', a, b, times });
const games = (a: number, b: number, drawn = 0): Games => ({ a, b, drawn });
const BYE_RESULT: MatchResult = { winner: 'a', games: games(2, 0) };

/** Pod players are named as their ids, so the names fall back to them. */
const PLAIN: Names = { cubes: new Map(), players: new Map() };

/** A pod being played: its first input, its state, and every accepted action, for the replay. */
type Pod = { input: CreatePodInput; state: PodState; log: PodAction[] };

/**
 * The pod rules of section 23 that hold after every accepted action: each player at most once in a round;
 * at most one bye, exactly when the round holds an odd number of players, holding its 2-0 win; every round
 * before the latest complete; no dropped player in an open match; and each player in each round exactly
 * once as playing it, missing it, or dropped before it.
 */
function podRules(state: PodState, label: string): void {
  const latest = state.rounds.length;
  for (const round of state.rounds) {
    const at = `${label}, round ${round.number}`;
    const ids = round.matches.flatMap((m) => (m.b === null ? [m.a] : [m.a, m.b]));
    assert.equal(new Set(ids).size, ids.length, `${at}: a player twice`);
    const byes = round.matches.filter((m) => m.b === null);
    assert.equal(byes.length, ids.length % 2, `${at}: one bye exactly when the round is odd`);
    for (const m of byes) assert.deepEqual([m.result, m.reportedBy, m.dispute], [BYE_RESULT, null, null], `${at}: the bye holds 2-0`);
    if (round.number < latest) assert.ok(round.matches.every((m) => m.result !== null), `${at}: an earlier round is complete`);
    for (const m of round.matches) {
      const waiting = m.result === null ? [m.a, m.b] : [];
      for (const id of waiting) {
        const seat = state.players.find((p) => p.id === id);
        assert.ok(seat !== undefined && seat.droppedAfter === null, `${at}: ${id} dropped and waits in an open match`);
      }
    }
    for (const seat of state.players) {
      const playing = ids.includes(seat.id);
      const missing = seat.missed.includes(round.number);
      const gone = seat.droppedAfter !== null && seat.droppedAfter < round.number;
      assert.equal(Number(playing) + Number(missing) + Number(gone), 1, `${at}: ${seat.id} plays it, misses it, or dropped before it`);
    }
  }
}

function newPod(seed: number, seats: string, plannedRounds?: number): Pod {
  const players = seats.split(' ').map((id, i) => ({ id, seat: i + 1 }));
  const input: CreatePodInput = plannedRounds === undefined ? { seed, players } : { seed, plannedRounds, players };
  const state = createPod(frozen(input));
  if ('error' in state) assert.fail(`createPod refused: ${state.error}`);
  podRules(state, 'createPod');
  return { input, state, log: [] };
}

/** Applies an action to frozen inputs; fails the test on a refusal. */
function applied(state: PodState, action: PodAction): { state: PodState; notices: PodNotice[] } {
  const out = applyPodAction(frozen(state), frozen(action));
  if ('error' in out) assert.fail(`${JSON.stringify(action)} was refused: ${out.error}`);
  return out;
}

/** An accepted action with exactly these notices, after which the pod rules hold. */
function act(pod: Pod, action: PodAction, notices: PodNotice[] = []): void {
  const out = applied(pod.state, action);
  assert.deepEqual(out.notices, notices, `${JSON.stringify(action)}: notices`);
  podRules(out.state, JSON.stringify(action));
  pod.state = out.state;
  pod.log.push(action);
}

/** A refused action: only its code comes back, and that code has a plain sentence. */
function refusal(pod: Pod, action: PodAction): PodErrorCode {
  const out = applyPodAction(frozen(pod.state), frozen(action));
  if (!('error' in out)) assert.fail(`${JSON.stringify(action)} was accepted`);
  assert.deepEqual(Object.keys(out), ['error'], `${JSON.stringify(action)}: a refusal holds only its code`);
  clean(`${out.error} message`, POD_MESSAGES[out.error]);
  return out.error;
}

/** Replaying the accepted actions on a fresh pod gives the same state (pods, property 10). */
function replayed(pod: Pod, label: string): void {
  const fresh = createPod(frozen(pod.input));
  if ('error' in fresh) assert.fail(`createPod refused: ${fresh.error}`);
  let state = fresh;
  for (const action of pod.log) state = applied(state, action).state;
  assert.deepEqual(state, pod.state, `${label}: the replay gives the same pod`);
}

function matchAt(state: PodState, r: number, table: number | null): Match {
  const found = state.rounds.find((x) => x.number === r)?.matches.find((m) => m.table === table);
  assert.ok(found, `round ${r} has no table ${table}`);
  return found;
}

function lotIs(pod: Pod, order: string): void {
  assert.deepEqual(seededOrder(pod.state.seed, 'lot', pod.state.players.map((p) => p.id)), order.split(' '), 'lot order');
}

const MATCH = /^(\w+)(?: \((\d+)\))? v (\w+)(?: \((\d+)\))?(?: (\d-\d(?:-\d)?|win|id))?$/;

type Listed = { a: string; b: string | null; before: [string, number][]; result: ResultInput | null };

/** What the first player of a match reports from their side: "2-1", "1-1-1", "win", or "id" for an intentional draw. */
function resultFrom(text: string): ResultInput {
  if (text === 'win') return { kind: 'win' };
  if (text === 'id') return { kind: 'intentional-draw' };
  const [won, lost, drawn] = text.split('-').map(Number);
  return drawn === undefined ? { kind: 'games', won, lost } : { kind: 'games', won, lost, drawn };
}

/**
 * One round as section 22.5 lists it, matches split by ", " in table order: "Fen (3) v Heath (1) 2-0" has
 * points before the round in brackets and the result Fen reports, both optional; "bye Glen" is the bye.
 */
function listed(line: string): Listed[] {
  return line.split(', ').map((text): Listed => {
    if (text.startsWith('bye ')) return { a: text.slice(4), b: null, before: [], result: null };
    const read = MATCH.exec(text);
    assert.ok(read, `cannot read the match "${text}"`);
    const [, a, aBefore, b, bBefore, result] = read;
    const before: [string, number][] = [];
    if (aBefore !== undefined) before.push([a, Number(aBefore)]);
    if (bBefore !== undefined) before.push([b, Number(bBefore)]);
    return { a, b, before, result: result === undefined ? null : resultFrom(result) };
  });
}

/** Round r is the list: matches at tables 1, 2, 3 in order, the bye last, the points before it, and the notes when given. */
function expectRound(pod: Pod, r: number, line: string, notes?: PairingNote[]): void {
  const round = pod.state.rounds.find((x) => x.number === r);
  assert.ok(round, `round ${r} is not paired`);
  const told = listed(line);
  const want: [number | null, string, string | null][] = told.filter((m) => m.b !== null).map((m, i) => [i + 1, m.a, m.b]);
  const holder = told.find((m) => m.b === null);
  if (holder !== undefined) want.push([null, holder.a, null]);
  assert.deepEqual(round.matches.map((m) => [m.table, m.a, m.b]), want, `round ${r}: pairings`);
  const before = podStandings(pod.state, r - 1).rows;
  for (const m of told) {
    for (const [id, points] of m.before) assert.equal(before.find((row) => row.player === id)?.points, points, `round ${r}: ${id} before it`);
  }
  if (notes !== undefined) assert.deepEqual(round.notes, notes, `round ${r}: notes`);
  for (const note of round.notes) clean(`round ${r} note`, pairingNoteText(note, PLAIN));
}

/** Each listed result of round r, reported by the first player of the match from their side, or by the host for them. */
function reportRound(pod: Pod, r: number, line: string, byHost = false): void {
  for (const m of listed(line)) {
    if (m.b !== null && m.result !== null) act(pod, report(byHost ? HOST : as(m.a), r, m.a, m.result));
  }
}

function playRound(pod: Pod, r: number, line: string, notes?: PairingNote[], byHost = false): void {
  act(pod, start(r));
  expectRound(pod, r, line, notes);
  reportRound(pod, r, line, byHost);
}

/** Rows are in order by points, OMW, GWP and OGW as exact fractions, and share a place exactly when all four are level. */
function ordered(label: string, rows: readonly StandingRow[]): void {
  const part = (text: string): [bigint, bigint] => {
    const [top, bottom] = text.split('/');
    return [BigInt(top), BigInt(bottom)];
  };
  const versus = (x: string, y: string): number => {
    const [a, b] = part(x);
    const [c, d] = part(y);
    return a * d > c * b ? 1 : a * d < c * b ? -1 : 0;
  };
  if (rows.length > 0) assert.equal(rows[0].place, 1, `${label}: first place`);
  for (let i = 1; i < rows.length; i += 1) {
    const up = rows[i - 1];
    const down = rows[i];
    const order =
      Math.sign(up.points - down.points) ||
      versus(up.exact.omw, down.exact.omw) ||
      versus(up.exact.gwp, down.exact.gwp) ||
      versus(up.exact.ogw, down.exact.ogw);
    assert.ok(order >= 0, `${label}: ${up.player} is above ${down.player}`);
    assert.equal(down.place, order === 0 ? up.place : i + 1, `${label}: ${down.player}'s place`);
  }
}

/**
 * A standings row as section 22.5 prints it. A pod table names each player's byes, missed rounds and drop
 * from the pod state and shows games and the exact OMW; the event table (state null) shows neither.
 */
function standingLine(row: StandingRow, state: PodState | null): string {
  const pct = (value: number): string => (value * 100).toFixed(2);
  const record = `${row.wins}-${row.losses}-${row.draws}`;
  const rates = [pct(row.mwp), pct(row.omw), pct(row.gwp), pct(row.ogw)];
  if (state === null) return `| ${[row.place, row.player, row.points, record, ...rates].join(' | ')} |`;
  const seat = state.players.find((p) => p.id === row.player);
  assert.ok(seat, `${row.player} is not in the pod`);
  assert.deepEqual([row.missed, row.dropped], [seat.missed.length, seat.droppedAfter !== null], `${row.player}: missed and dropped`);
  const notes: string[] = [];
  if (row.byes > 0) notes.push(`${row.byes} bye${row.byes === 1 ? '' : 's'}`);
  if (seat.missed.length > 0) notes.push(`missed ${seat.missed.join(',')}`);
  if (seat.droppedAfter !== null) notes.push(`dropped after ${seat.droppedAfter}`);
  const name = notes.length > 0 ? `${row.player} (${notes.join(', ')})` : row.player;
  const gamesText = `${row.games.won}-${row.games.lost}-${row.games.drawn}`;
  return `| ${[row.place, name, row.points, record, gamesText, ...rates, row.exact.omw].join(' | ')} |`;
}

/** Each shown rate is its exact fraction rounded half up to 4 places (types.ts, StandingRow). */
function roundedRates(label: string, row: StandingRow): void {
  for (const key of ['mwp', 'omw', 'gwp', 'ogw'] as const) {
    const [top, bottom] = row.exact[key].split('/').map((part) => BigInt(part));
    const tenThousandths = (2n * 10000n * top + bottom) / (2n * bottom);
    assert.equal(row[key], Number(tenThousandths) / 10000, `${label}: ${row.player}'s ${key} is ${row.exact[key]} to 4 places`);
  }
}

function standingsAre(label: string, rows: readonly StandingRow[], state: PodState | null, table: readonly string[]): void {
  ordered(label, rows);
  for (const row of rows) roundedRates(label, row);
  assert.deepEqual(
    rows.map((row) => standingLine(row, state)),
    table,
    `${label}: standings`,
  );
}

/** The section 22.5 standings tables, line for line. */
const STANDINGS: Record<string, string[]> = {
  P1: [
    '| 1 | Fen | 9 | 3-0-0 | 6-1-0 | 100.00 | 44.33 | 85.71 | 44.33 | 133/300 |',
    '| 2 | Dell | 7 | 2-0-1 | 5-2-1 | 77.78 | 33.22 | 66.67 | 34.50 | 299/900 |',
    '| 3 | Ash | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.56 | 62.50 | 60.40 | 599/900 |',
    '| 4 | Cove | 6 | 2-1-0 | 5-3-0 | 66.67 | 44.33 | 62.50 | 42.83 | 133/300 |',
    '| 5 | Bay | 3 | 1-2-0 | 3-5-0 | 33.33 | 70.26 | 37.50 | 61.79 | 1897/2700 |',
    '| 6 | Glen | 3 | 1-2-0 | 2-5-0 | 33.33 | 59.15 | 33.00 | 54.06 | 1597/2700 |',
    '| 7 | Heath | 1 | 0-2-1 | 2-5-1 | 33.00 | 81.48 | 33.00 | 71.63 | 22/27 |',
    '| 8 | Elm | 0 | 0-3-0 | 2-6-0 | 33.00 | 44.44 | 33.00 | 44.33 | 4/9 |',
  ],
  P2: [
    '| 1 | Cove | 9 | 3-0-0 | 6-2-0 | 100.00 | 55.56 | 75.00 | 58.93 | 5/9 |',
    '| 2 | Glen (1 bye) | 6 | 2-1-0 | 5-2-0 | 66.67 | 66.67 | 71.43 | 56.25 | 2/3 |',
    '| 3 | Ash | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.67 | 62.50 | 56.94 | 2/3 |',
    '| 4 | Elm | 6 | 2-1-0 | 5-3-0 | 66.67 | 44.44 | 62.50 | 44.44 | 4/9 |',
    '| 5 | Fen (1 bye) | 3 | 1-2-0 | 3-4-0 | 33.33 | 66.67 | 42.86 | 56.25 | 2/3 |',
    '| 6 | Dell (1 bye) | 3 | 1-2-0 | 2-4-0 | 33.33 | 66.67 | 33.33 | 62.50 | 2/3 |',
    '| 7 | Bay | 3 | 1-2-0 | 3-5-0 | 33.33 | 55.56 | 37.50 | 58.93 | 5/9 |',
  ],
  P3: [
    '| 1 | Dell | 9 | 3-0-0 | 6-2-0 | 100.00 | 55.56 | 75.00 | 52.31 | 5/9 |',
    '| 2 | Ash (1 bye) | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.67 | 62.50 | 59.72 | 2/3 |',
    '| 3 | Bay | 6 | 2-1-0 | 4-4-0 | 66.67 | 55.44 | 50.00 | 52.78 | 499/900 |',
    '| 4 | Fen | 3 | 1-2-0 | 4-5-0 | 33.33 | 66.67 | 44.44 | 62.50 | 2/3 |',
    '| 5 | Cove (1 bye) | 3 | 1-2-0 | 4-4-0 | 33.33 | 50.00 | 50.00 | 47.22 | 1/2 |',
    '| 6 | Elm (dropped after 1) | 0 | 0-1-0 | 1-2-0 | 33.00 | 66.67 | 33.33 | 50.00 | 2/3 |',
  ],
  P4: [
    '| 1 | Heath | 9 | 3-0-0 | 6-1-0 | 100.00 | 66.67 | 85.71 | 65.08 | 2/3 |',
    '| 2 | Bay | 6 | 2-1-0 | 5-2-0 | 66.67 | 55.44 | 71.43 | 53.86 | 499/900 |',
    '| 3 | Ash | 6 | 2-1-0 | 4-2-0 | 66.67 | 55.44 | 66.67 | 50.57 | 499/900 |',
    '| 4 | Cove | 6 | 2-1-0 | 4-3-0 | 66.67 | 55.44 | 57.14 | 53.86 | 499/900 |',
    '| 5 | Jay (missed 1) | 6 | 2-1-0 | 4-3-0 | 66.67 | 49.83 | 57.14 | 52.21 | 299/600 |',
    '| 6 | Ivy | 6 | 2-1-0 | 5-2-0 | 66.67 | 44.33 | 71.43 | 41.05 | 133/300 |',
    '| 7 | Glen (1 bye) | 3 | 1-2-0 | 3-4-0 | 33.33 | 66.67 | 42.86 | 64.29 | 2/3 |',
    '| 8 | Elm | 3 | 1-2-0 | 2-5-0 | 33.33 | 55.44 | 33.00 | 57.03 | 499/900 |',
    '| 9 | Fen | 0 | 0-3-0 | 0-6-0 | 33.00 | 66.67 | 33.00 | 65.08 | 2/3 |',
    '| 10 | Dell | 0 | 0-3-0 | 1-6-0 | 33.00 | 55.56 | 33.00 | 53.86 | 5/9 |',
  ],
  P5: [
    '| 1 | Bay | 9 | 3-0-0 | 6-2-0 | 100.00 | 40.63 | 75.00 | 40.63 | 1097/2700 |',
    '| 2 | Dell | 4 | 1-1-1 | 3-3-3 | 44.44 | 59.15 | 44.44 | 50.81 | 1597/2700 |',
    '| 2 | Ash | 4 | 1-1-1 | 3-3-3 | 44.44 | 59.15 | 44.44 | 50.81 | 1597/2700 |',
    '| 4 | Cove | 0 | 0-3-0 | 2-6-0 | 33.00 | 62.96 | 33.00 | 54.63 | 17/27 |',
  ],
  P6: [
    '| 1 | Cove | 12 | 4-0-0 | 8-3-0 | 100.00 | 45.75 | 72.73 | 45.75 | 183/400 |',
    '| 2 | Ash | 6 | 2-2-0 | 6-6-0 | 50.00 | 70.75 | 50.00 | 57.11 | 283/400 |',
    '| 3 | Dell | 6 | 2-2-0 | 6-6-0 | 50.00 | 54.00 | 50.00 | 47.18 | 27/50 |',
    '| 4 | Bay | 0 | 0-4-0 | 3-8-0 | 33.00 | 62.50 | 33.00 | 55.68 | 5/8 |',
  ],
  P7: [
    '| 1 | Fen | 9 | 3-0-0 | 6-1-0 | 100.00 | 55.44 | 85.71 | 50.88 | 499/900 |',
    '| 2 | Bay (1 bye) | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.67 | 62.50 | 61.61 | 2/3 |',
    '| 3 | Glen | 6 | 2-1-0 | 4-3-0 | 66.67 | 55.56 | 57.14 | 57.67 | 5/9 |',
    '| 4 | Ivy (1 bye, missed 1) | 6 | 2-1-0 | 4-2-0 | 66.67 | 33.33 | 66.67 | 37.50 | 1/3 |',
    '| 5 | Ash | 3 | 1-2-0 | 3-5-0 | 33.33 | 55.56 | 37.50 | 57.87 | 5/9 |',
    '| 6 | Dell (1 bye) | 3 | 1-2-0 | 3-4-0 | 33.33 | 50.00 | 42.86 | 50.79 | 1/2 |',
    '| 7 | Elm | 3 | 1-2-0 | 4-5-0 | 33.33 | 44.44 | 44.44 | 45.83 | 4/9 |',
    '| 8 | Cove (dropped after 1) | 0 | 0-1-0 | 0-2-0 | 33.00 | 100.00 | 33.00 | 85.71 | 1/1 |',
  ],
  P8: [
    '| 1 | Ash | 15 | 5-1-0 | 83.33 | 55.50 | 64.71 | 53.52 |',
    '| 2 | Bay | 15 | 5-1-0 | 83.33 | 49.94 | 64.71 | 48.76 |',
    '| 3 | Glen | 6 | 2-1-0 | 66.67 | 58.33 | 71.43 | 53.78 |',
    '| 4 | Elm | 3 | 1-2-0 | 33.33 | 83.33 | 42.86 | 64.71 |',
    '| 5 | Fen | 3 | 1-2-0 | 33.33 | 75.00 | 42.86 | 68.07 |',
    '| 6 | Dell | 3 | 1-2-0 | 33.33 | 66.56 | 44.44 | 54.14 |',
    '| 7 | Cove | 0 | 0-3-0 | 33.00 | 66.67 | 33.00 | 57.95 |',
  ],
};

/** Finishes a pod and checks its standings against the table, nobody left out, and the replay. */
function finished(label: string, pod: Pod): void {
  act(pod, FINISH);
  const standings = podStandings(pod.state);
  assert.deepEqual(standings.didNotPlay, [], `${label}: everyone played`);
  standingsAre(label, standings.rows, pod.state, STANDINGS[label]);
  replayed(pod, label);
}

test('P1: eight players, three rounds', () => {
  const pod = newPod(2026, 'Ash Bay Cove Dell Elm Fen Glen Heath');
  lotIs(pod, 'Bay Heath Dell Fen Cove Ash Elm Glen');
  playRound(pod, 1, 'Ash v Elm 2-0, Bay v Fen 0-2, Cove v Glen 2-0, Dell v Heath 1-1-1', []);
  playRound(pod, 2, 'Fen (3) v Heath (1) 2-0, Cove (3) v Ash (3) 1-2, Dell (1) v Bay (0) 2-1, Elm (0) v Glen (0) 1-2', []);
  playRound(pod, 3, 'Ash (6) v Fen (6) 1-2, Dell (4) v Glen (3) win, Cove (3) v Heath (1) 2-1, Bay (0) v Elm (0) 2-1', []);
  finished('P1', pod);
});

test('P2: seven players, a bye each round', () => {
  const pod = newPod(77, 'Ash Bay Cove Dell Elm Fen Glen');
  lotIs(pod, 'Elm Ash Cove Fen Glen Bay Dell');
  playRound(pod, 1, 'Ash v Dell 2-0, Bay v Elm 1-2, Cove v Fen 2-0, bye Glen', [bye('Glen', 'first-round')]);
  playRound(pod, 2, 'Ash (3) v Elm (3) 2-1, Cove (3) v Glen (3) 2-1, Bay (0) v Fen (0) 2-1, bye Dell', [bye('Dell', 'lowest')]);
  playRound(pod, 3, 'Ash (6) v Cove (6) 1-2, Glen (3) v Bay (3) 2-0, Dell (3) v Elm (3) 0-2, bye Fen', [bye('Fen', 'lowest')]);
  assert.deepEqual(
    [pairingNoteText(pod.state.rounds[0].notes[0], PLAIN), pairingNoteText(pod.state.rounds[1].notes[0], PLAIN)],
    ['Glen has the bye, chosen by the draw.', 'Dell has the bye as the lowest-ranked player without one.'],
  );
  finished('P2', pod);
});

test('P3: six players, a drop after round 1', () => {
  const pod = newPod(6, 'Ash Bay Cove Dell Elm Fen');
  lotIs(pod, 'Bay Cove Dell Fen Elm Ash');
  playRound(pod, 1, 'Ash v Dell 1-2, Bay v Elm 2-1, Cove v Fen 1-2', []);
  act(pod, { type: 'drop', actor: as('Elm'), player: 'Elm' });
  playRound(pod, 2, 'Bay (3) v Cove (0) 2-1, Dell (3) v Fen (3) 2-1, bye Ash', [bye('Ash', 'lowest')]);
  playRound(pod, 3, 'Dell (6) v Bay (6) 2-0, Ash (3) v Fen (3) 2-1, bye Cove', [bye('Cove', 'lowest')]);
  finished('P3', pod);
});

test('P4: nine players, a late arrival for round 2', () => {
  const pod = newPod(909, 'Ash Bay Cove Dell Elm Fen Glen Heath Ivy');
  lotIs(pod, 'Ash Elm Heath Dell Ivy Glen Cove Fen Bay');
  playRound(pod, 1, 'Ash v Elm 2-0, Bay v Fen 2-0, Cove v Heath 0-2, Dell v Ivy 0-2, bye Glen', [bye('Glen', 'first-round')]);
  act(pod, { type: 'add-late', actor: HOST, player: 'Jay', seat: 10 }, [{ kind: 'late', missed: [1] }]);
  playRound(pod, 2, 'Ash (3) v Heath (3) 0-2, Ivy (3) v Elm (0) 2-0, Glen (3) v Bay (3) 0-2, Dell (0) v Cove (0) 0-2, Fen (0) v Jay (0) 0-2', []);
  playRound(pod, 3, 'Heath (6) v Bay (6) 2-1, Ivy (6) v Jay (3) 1-2, Glen (3) v Cove (3) 1-2, Ash (3) v Fen (0) 2-0, Elm (0) v Dell (0) 2-1', []);
  finished('P4', pod);
});

test('P5: four players, three rounds are a round robin', () => {
  const pod = newPod(4, 'Ash Bay Cove Dell');
  lotIs(pod, 'Dell Cove Ash Bay');
  playRound(pod, 1, 'Ash v Cove 2-1, Bay v Dell 2-1', []);
  playRound(pod, 2, 'Ash (3) v Bay (3) 1-2, Dell (0) v Cove (0) 2-1', []);
  playRound(pod, 3, 'Bay (6) v Cove (0) 2-0, Dell (3) v Ash (3) id', []);
  assert.deepEqual(matchAt(pod.state, 3, 2).result, { winner: 'draw', games: games(0, 0, 3), how: 'intentional-draw' });
  finished('P5', pod);
});

test('P6: a rematch nobody can avoid', () => {
  const pod = newPod(44, 'Ash Bay Cove Dell', 4);
  lotIs(pod, 'Dell Cove Ash Bay');
  playRound(pod, 1, 'Ash v Cove 1-2, Bay v Dell 1-2', []);
  playRound(pod, 2, 'Dell (3) v Cove (3) 1-2, Ash (0) v Bay (0) 2-1', []);
  playRound(pod, 3, 'Cove (6) v Bay (0) 2-0, Dell (3) v Ash (3) 1-2', []);
  playRound(pod, 4, 'Cove (9) v Ash (6) 2-1, Dell (3) v Bay (0) 2-1', [rematch('Cove', 'Ash', 1), rematch('Dell', 'Bay', 1)]);
  assert.deepEqual(
    [pairingNoteText(pod.state.rounds[3].notes[0], PLAIN), pairingNoteText(rematch('Cove', 'Ash', 2), PLAIN)],
    ['Cove and Ash meet again.', 'Cove and Ash meet for the third time.'],
  );
  finished('P6', pod);
});

test('P7: a repair after a drop in the middle of a round and a late arrival', () => {
  const pod = newPod(70, 'Ash Bay Cove Dell Elm Fen Glen');
  lotIs(pod, 'Cove Glen Bay Ash Elm Dell Fen');
  playRound(pod, 1, 'Ash v Elm 2-1, Cove v Fen 0-2, Dell v Glen 0-2, bye Bay', [bye('Bay', 'first-round')]);
  act(pod, start(2));
  expectRound(pod, 2, 'Glen (3) v Fen (3), Bay (3) v Ash (3), Elm (0) v Cove (0), bye Dell', [bye('Dell', 'lowest')]);
  act(pod, { type: 'drop', actor: HOST, player: 'Cove' }, [{ kind: 'conceded', round: 2, winner: 'Elm' }]);
  act(pod, { type: 'add-late', actor: HOST, player: 'Ivy' }, [{ kind: 'late', missed: [1, 2] }]);
  act(pod, { type: 'repair', actor: HOST, round: 2, pullIn: ['Ivy'] });
  expectRound(pod, 2, 'Glen (3) v Fen (3), Bay (3) v Ash (3), Elm (0) v Dell (0), bye Ivy', [bye('Ivy', 'lowest')]);
  const seat = (id: string) => pod.state.players.find((p) => p.id === id);
  assert.deepEqual([pod.state.rounds[1].repairs, seat('Cove')?.droppedAfter, seat('Ivy')?.missed], [1, 1, [1]]);
  reportRound(pod, 2, 'Glen v Fen 0-2, Bay v Ash 2-1, Elm v Dell 2-1');
  playRound(pod, 3, 'Bay (6) v Fen (6) 1-2, Ash (3) v Ivy (3) 0-2, Glen (3) v Elm (3) 2-1, bye Dell', [bye('Dell', 'lowest')]);
  finished('P7', pod);
});

test('P8: event standings across two flights', () => {
  const one = newPod(11, 'Ash Bay Cove Dell');
  playRound(one, 1, 'Ash v Cove 2-1, Bay v Dell 2-1', [], true);
  playRound(one, 2, 'Bay v Ash 2-1, Cove v Dell 1-2', undefined, true);
  playRound(one, 3, 'Bay v Cove 2-0, Ash v Dell 2-1', undefined, true);
  act(one, FINISH);
  const two = newPod(12, 'Elm Ash Fen Bay Glen');
  playRound(two, 1, 'Elm v Bay 1-2, Ash v Glen 2-1, bye Fen', [bye('Fen', 'first-round')], true);
  playRound(two, 2, 'Fen v Bay 1-2, Ash v Elm 2-0, bye Glen', undefined, true);
  playRound(two, 3, 'Ash v Bay 2-1, Glen v Fen 2-0, bye Elm', undefined, true);
  act(two, FINISH);
  standingsAre('P8', eventStandings(frozen([one.state, two.state]), 2027), null, STANDINGS.P8);
  replayed(one, 'P8 pod one');
  replayed(two, 'P8 pod two');
});

test('T1: concessions, an agreeing report, a drop with a game won, and a score that is no score', () => {
  const pod = newPod(31, 'Ash Bay Cove Dell');
  assert.equal(pod.state.plannedRounds, 3);
  act(pod, start(1));
  expectRound(pod, 1, 'Ash v Cove, Bay v Dell', []);
  const conceded: MatchResult = { winner: 'b', games: games(1, 2), how: 'conceded' };
  act(pod, report(as('Ash'), 1, 'Ash', { kind: 'concede', won: 1 }));
  assert.deepEqual([matchAt(pod.state, 1, 1).result, matchAt(pod.state, 1, 1).reportedBy], [conceded, 'Ash']);
  act(pod, report(as('Cove'), 1, 'Cove', { kind: 'win' }), [{ kind: 'same-report' }]);
  assert.deepEqual(matchAt(pod.state, 1, 1).result, conceded);
  act(pod, { type: 'drop', actor: as('Bay'), player: 'Bay', won: 1 }, [{ kind: 'conceded', round: 1, winner: 'Dell' }]);
  assert.deepEqual(matchAt(pod.state, 1, 2).result, { winner: 'b', games: games(1, 2), how: 'dropped' });
  assert.equal(refusal(pod, report(as('Ash'), 1, 'Ash', { kind: 'games', won: 0, lost: 0 })), 'bad-score');
  replayed(pod, 'T1');
});

test('T2: a late player in a round with no bye waits for the next round', () => {
  const pod = newPod(32, 'Ash Bay Cove Dell');
  act(pod, start(1));
  act(pod, { type: 'add-late', actor: HOST, player: 'Elm' }, [{ kind: 'late', missed: [1] }]);
  assert.equal(refusal(pod, { type: 'repair', actor: HOST, round: 1, pullIn: ['Elm'] }), 'late-bye');
  for (const m of pod.state.rounds[0].matches) act(pod, report(HOST, 1, m.a, { kind: 'games', won: 2, lost: 1 }));
  assert.equal(refusal(pod, { type: 'repair', actor: HOST, round: 1, pullIn: ['Elm'] }), 'round-complete');
  assert.equal(refusal(pod, { type: 'set-rounds', actor: HOST, rounds: 4 }), 'rounds-locked');
  act(pod, start(2));
  expectRound(pod, 2, 'Ash v Bay, Dell v Cove, bye Elm', [bye('Elm', 'lowest')]);
  replayed(pod, 'T2');
});

test('T3: the bye holder drops, and a late player takes the round', () => {
  const pod = newPod(33, 'Ash Bay Cove Dell Elm');
  act(pod, start(1));
  expectRound(pod, 1, 'Bay v Dell, Cove v Elm, bye Ash', [bye('Ash', 'first-round')]);
  act(pod, { type: 'drop', actor: HOST, player: 'Ash' });
  act(pod, { type: 'add-late', actor: HOST, player: 'Fen' }, [{ kind: 'late', missed: [1] }]);
  act(pod, { type: 'repair', actor: HOST, round: 1, pullIn: ['Fen'] });
  expectRound(pod, 1, 'Bay v Dell, Cove v Elm, bye Fen', [bye('Fen', 'lowest')]);
  const seat = (id: string) => pod.state.players.find((p) => p.id === id);
  assert.deepEqual([seat('Ash')?.droppedAfter, podStandings(pod.state).didNotPlay, seat('Fen')?.missed], [0, ['Ash'], []]);
  replayed(pod, 'T3');
});

test('T4: draws, finish and reopen', () => {
  const pod = newPod(34, 'Ash Bay');
  assert.equal(pod.state.plannedRounds, 1);
  act(pod, start(1));
  act(pod, report(as('Ash'), 1, 'Ash', { kind: 'games', won: 0, lost: 0, drawn: 1 }));
  assert.deepEqual(matchAt(pod.state, 1, 1).result, { winner: 'draw', games: games(0, 0, 1) });
  act(pod, { type: 'set-result', actor: HOST, round: 1, player: 'Ash', result: { kind: 'intentional-draw' } });
  assert.deepEqual(matchAt(pod.state, 1, 1).result, { winner: 'draw', games: games(0, 0, 3), how: 'intentional-draw' });
  act(pod, FINISH);
  assert.equal(refusal(pod, report(HOST, 1, 'Ash', { kind: 'win' })), 'finished');
  act(pod, { type: 'reopen', actor: HOST });
  act(pod, { type: 'set-result', actor: HOST, round: 1, player: 'Ash', result: { kind: 'win' } });
  assert.deepEqual(matchAt(pod.state, 1, 1).result, { winner: 'a', games: null });
  const { rows } = podStandings(pod.state);
  ordered('T4', rows);
  for (const row of rows) roundedRates('T4', row);
  assert.deepEqual(
    rows.map((row) => [row.place, row.player, row.points, row.exact.gwp]),
    [
      [1, 'Ash', 3, '1/1'],
      [2, 'Bay', 0, '33/100'],
    ],
  );
  replayed(pod, 'T4');
});

// ---------- messages, and the examples as ENGINE.md prints them ----------

// Each object holds one message per code (the satisfies clauses in night.ts, fix.ts and pod.ts see to
// that), so this checks the words of every message, not their number.
test('messages: every engine message is a plain sentence, with no dash and Cube always capitalized', () => {
  const objects: [string, Record<string, string>][] = [
    ['STAGE_MESSAGES', STAGE_MESSAGES],
    ['EDIT_MESSAGES', EDIT_MESSAGES],
    ['CHECK_MESSAGES', CHECK_MESSAGES],
    ['POD_MESSAGES', POD_MESSAGES],
  ];
  for (const [name, messages] of objects) {
    assert.ok(Object.keys(messages).length > 0, `${name}: no messages`);
    for (const [code, text] of Object.entries(messages)) clean(`${name} ${code}`, text);
  }
  for (const code of ['more-avoided', 'unknown-player', 'table-small', 'avoided']) assert.ok(code in CHECK_MESSAGES, `${code} has a message`);
});

test('coverage: this file runs every example ENGINE.md section 22 prints, with its tables line for line', (t) => {
  const stagings = [...docPart('### 22.1 Staging', '### 22.2').matchAll(/^\*\*(S\d+b?)\. /gm)].map((m) => m[1]);
  assert.equal(stagings.length, 21);
  assert.deepEqual(stagings, Object.keys(STAGINGS).filter((name) => name !== S18_SECOND));

  const refusals = [...docPart('### 22.2 Refusals', '### 22.3').matchAll(/^\| (R\d) \| .+ \| `([a-z-]+)` \|$/gm)].map((m) => [m[1], m[2]]);
  assert.deepEqual(refusals, REFUSALS.map(([name, , code]) => [name, code]));

  const words = [...docPart('### 22.3 Words', '### 22.4').matchAll(/^\| (S\d+b?) \| ([^|]+?) \| (.+) \|$/gm)].map((m) => [m[1], m[2], m[3]]);
  assert.equal(words.length, 59);
  assert.deepEqual(words, WORDS);
  const pairing = docPart('Pairing notes:', '### 22.4');
  for (const text of [
    'Glen has the bye, chosen by the draw.',
    'Dell has the bye as the lowest-ranked player without one.',
    'Cove and Ash meet again.',
    'Cove and Ash meet for the third time.',
  ]) {
    assert.ok(pairing.includes(`"${text}"`), text);
  }

  const tools = [...docPart('### 22.4 Check and fix tools', '### 22.5').matchAll(/^\*\*(\w+)(?: fix tools)?\.(?: |\*\*)/gm)].map((m) => m[1]);
  assert.deepEqual(tools, ['S6b', 'S9', 'E1', 'E2']);

  for (let p = 1; p <= 8; p += 1) {
    const name = `P${p}`;
    const part = docPart(`**${name}. `, p < 8 ? `**P${p + 1}. ` : '### 22.6');
    const lines = part.split('\n').filter((line) => /^\| \d+ \|/.test(line));
    assert.deepEqual(lines, STANDINGS[name], `${name}: the standings table`);
  }
  const edges = [...docPart('### 22.6 Pod edge cases', '## 23.').matchAll(/^\*\*(T\d)\. /gm)].map((m) => m[1]);
  assert.deepEqual(edges, ['T1', 'T2', 'T3', 'T4']);
  t.diagnostic(`${cleaned} sentences and messages checked for dashes and for Cube in lowercase`);
});
