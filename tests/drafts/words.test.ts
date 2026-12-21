// Tests for the words of the Cube drafts engine (src/lib/drafts/words.ts): every line of the ENGINE.md
// section 22.3 table, from rows, totals and notes built by hand from the section 22.1 values (S6b from
// section 22.4), the pairing note sentences under that table, and the sentences section 22.4 quotes;
// then ordinal, lists, plurals, the "ranked only" sentence, the one-table sentence for each lineupBy,
// the tiebreak misses, name fallbacks, a sentence for every code, and seeded random rows, summaries and
// notes that keep the writing rules (no dash, Cube with a capital C, player text that names nobody).
// Spec: docs/drafts/ENGINE.md sections 10 and 22.
// Run: node --test tests/drafts/words.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seeded } from '../../src/lib/drafts/random.ts';
import * as wordsModule from '../../src/lib/drafts/words.ts';
import { noteText, ordinal, pairingNoteText, reasonText, summaryText } from '../../src/lib/drafts/words.ts';
import type {
  ByeWhy,
  CubeId,
  LineupBy,
  Miss,
  Names,
  NoteTextFn,
  OrdinalFn,
  PairingNote,
  PairingNoteTextFn,
  PlayerId,
  ReasonCode,
  ReasonFacts,
  ReasonText,
  ReasonTextFn,
  SeatRow,
  SeededRandom,
  StageNote,
  StageNoteCode,
  StagingTotals,
  SummaryTextFn,
} from '../../src/lib/drafts/types.ts';

ordinal satisfies OrdinalFn;
reasonText satisfies ReasonTextFn;
summaryText satisfies SummaryTextFn;
noteText satisfies NoteTextFn;
pairingNoteText satisfies PairingNoteTextFn;

// ---------- helpers ----------

/** En and em dashes, built from their code points so this file holds neither. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

/** The writing rules every sentence keeps: no dash, Cube with a capital C, nothing left blank or doubled. */
function assertClean(text: string, label: string): void {
  assert.ok(text.length > 0, `${label}: empty`);
  assert.doesNotMatch(text, DASHES, `${label}: a dash`);
  assert.doesNotMatch(text, /\bcubes?\b/, `${label}: a lowercase Cube`);
  assert.doesNotMatch(text, /\b(undefined|null|NaN)\b|\[object/, `${label}: a value left unfilled`);
  assert.doesNotMatch(text, /\s{2}|^\s|\s$/, `${label}: stray spaces`);
  assert.match(text, /\.$/, `${label}: no period at the end`);
}

/** How many sentences a text holds: every period that ends the text or comes before a space. */
const sentenceCount = (text: string): number => (text.match(/\.(?= |$)/g) ?? []).length;

const CUBE_NAMES = new Map<CubeId, string>([
  ['A', 'Arcana'],
  ['B', 'Bramble'],
  ['C', 'Cinder'],
  ['D', 'Drift'],
  ['L', 'Lantern'],
  ['T', 'Thicket'],
]);

/** Every player the section 22.3 table quotes. */
const FIXTURE_PLAYERS = ['a1', 'a2', 'a3', 'a6', 'a10', 'b1', 'b6', 'b8', 'Bo', 'c1', 'Cal', 'Fay', 'Gus', 'Hal', 'n1', 'Ned', 'p5', 'Pia', 'Xan', 'Yan'];

/** Names as section 22.3 reads them: Cube names from the notation, player names equal to their ids. */
const FIXTURE_NAMES: Names = { cubes: CUBE_NAMES, players: new Map(FIXTURE_PLAYERS.map((id): [PlayerId, string] => [id, id])) };

type RowFields = {
  table: number;
  seat: number;
  cube: CubeId;
  rank: number;
  ranked: number;
  carry: number;
  code: ReasonCode;
  avoided?: boolean;
  misses?: Miss[];
  line?: number;
};

/** A seat row as section 22.1 lists it. The reason repeats the row's rank, as a staging's does. */
function row(playerId: PlayerId, fields: RowFields): SeatRow {
  return {
    playerId,
    table: fields.table,
    seat: fields.seat,
    cubeId: fields.cube,
    rank: fields.rank,
    avoided: fields.avoided ?? false,
    carry: fields.carry,
    reason: { code: fields.code, rank: fields.rank, ranked: fields.ranked, misses: fields.misses ?? [], line: fields.line ?? null },
  };
}

/** A ranked Cube that did not run, and how it lost. */
const notRunning = (cubeId: CubeId, rank: number, by: 'votes' | 'draw' | 'avoids' | 'host'): Miss => ({
  cubeId,
  rank,
  why: 'not-running',
  by,
  lostTo: null,
  wanted: null,
  open: null,
});

/** A ranked Cube that filled: what filled it, its claimants in that pass, and its open seats as the pass began. */
const full = (cubeId: CubeId, rank: number, lostTo: 'locks' | 'earlier-pass' | 'priority' | 'draw', wanted: number, open: number): Miss => ({
  cubeId,
  rank,
  why: 'full',
  by: null,
  lostTo,
  wanted,
  open,
});

/** A ranked Cube whose last seats were held for players with nowhere else to go. */
const held = (cubeId: CubeId, rank: number): Miss => ({ cubeId, rank, why: 'held', by: null, lostTo: null, wanted: null, open: null });

/** Totals with every group left out at 0. */
function totals(players: number, tables: number, groups: Partial<StagingTotals> = {}): StagingTotals {
  return { players, tables, first: 0, second: 0, third: 0, unranked: 0, noRanking: 0, noBallot: 0, avoided: 0, fewestAvoided: 0, ...groups };
}

const note = (code: StageNoteCode, hostOnly: boolean, players: PlayerId[] = [], cubes: CubeId[] = [], counts: number[] = []): StageNote => ({
  code,
  hostOnly,
  players,
  cubes,
  counts,
});

const facts = (tables: number, players: number, lineupBy: LineupBy): ReasonFacts => ({ tables, players, lineupBy });

/** Player p1 is Wren; the Cubes have their names. */
const WREN: Names = { cubes: CUBE_NAMES, players: new Map([['p1', 'Wren']]) };

/** Wren's seat at Arcana with one reason code. */
const at = (code: ReasonCode, fields: Partial<RowFields> = {}): SeatRow =>
  row('p1', { table: 1, seat: 3, cube: 'A', rank: 0, ranked: 2, carry: 0, code, ...fields });

// ---------- the module ----------

test('words: exports exactly the names of ENGINE.md section 3, with their signatures', () => {
  assert.deepEqual(Object.keys(wordsModule).sort(), ['noteText', 'ordinal', 'pairingNoteText', 'reasonText', 'summaryText']);
  for (const fn of Object.values(wordsModule)) assert.equal(typeof fn, 'function');
});

// ---------- the section 22.1 fixtures, as the words need them ----------
// facts: the tables running, the players seated, and each staging's lineupBy (section 22.1 lists them:
// vote except host in S2b, S3b, S7 and S12b, tie in S4, S14 and S16, no-ballots in S11 and S15).

// S1, seed 7: a1 to a9 A, avoid B; b1 to b7 B > A.
const S1 = {
  totals: totals(16, 2, { first: 16 }),
  notes: [note('sizes-moved-for-avoids', true, [], ['A', 'B'])],
};

// S2, seed 11: a1 to a11 A > C, avoid B; b1 to b5 B > A > C. The vote runs Arcana and Bramble.
const S2 = {
  facts: facts(2, 16, 'vote'),
  totals: totals(16, 2, { first: 15, unranked: 1, avoided: 1, fewestAvoided: 1 }),
  notes: [
    note('sizes-moved-for-avoids', true, [], ['A', 'B']),
    note('forced-avoid', true, ['a2'], [], [1]),
    note('fewer-avoids-lineup', true, [], ['C', 'B'], [1, 1, 0, 15, 8]),
  ],
  a2: row('a2', {
    table: 2,
    seat: 6,
    cube: 'B',
    rank: 0,
    ranked: 2,
    carry: 1,
    code: 'forced-avoid',
    avoided: true,
    line: 16,
    misses: [full('A', 1, 'draw', 11, 10), notRunning('C', 2, 'votes')],
  }),
  b1: row('b1', { table: 2, seat: 2, cube: 'B', rank: 1, ranked: 3, carry: 0, code: 'first-choice' }),
};

// S2b: S2 with the host's lineup A, C.
const S2b = {
  facts: facts(2, 16, 'host'),
  totals: totals(16, 2, { first: 8, second: 3, third: 5 }),
  b1: row('b1', {
    table: 2,
    seat: 3,
    cube: 'C',
    rank: 3,
    ranked: 3,
    carry: 1,
    code: 'later-choice',
    misses: [notRunning('B', 1, 'host'), full('A', 2, 'earlier-pass', 5, 0)],
  }),
  a10: row('a10', { table: 2, seat: 1, cube: 'C', rank: 2, ranked: 2, carry: 1, code: 'later-choice', misses: [full('A', 1, 'draw', 11, 8)] }),
};

// S3, seed 3: a1 to a12 A, avoid B; Xan B, avoid A and C; n1 to n3 no ballot.
const S3 = {
  facts: facts(2, 16, 'vote'),
  totals: totals(16, 2, { first: 11, unranked: 2, noBallot: 3, avoided: 2, fewestAvoided: 2 }),
  notes: [
    note('avoids-all-but-one', true, ['Xan']),
    note('sizes-moved-for-avoids', true, [], ['A', 'B']),
    note('forced-avoid', true, ['a2', 'a3'], [], [2]),
    note('fewer-avoids-lineup', true, [], ['C', 'B'], [1, 2, 1, 11, 8]),
  ],
  a2: row('a2', {
    table: 2,
    seat: 3,
    cube: 'B',
    rank: 0,
    ranked: 1,
    carry: 1,
    code: 'forced-avoid',
    avoided: true,
    line: 15,
    misses: [full('A', 1, 'draw', 12, 10)],
  }),
  Xan: row('Xan', { table: 2, seat: 5, cube: 'B', rank: 1, ranked: 1, carry: 0, code: 'first-choice' }),
  n1: row('n1', { table: 2, seat: 1, cube: 'B', rank: 0, ranked: 0, carry: 0, code: 'no-ballot' }),
};

// S3b: S3 with the host's lineup A, C.
const S3b = {
  facts: facts(2, 16, 'host'),
  totals: totals(16, 2, { first: 8, unranked: 5, noBallot: 3, avoided: 1, fewestAvoided: 1 }),
  Xan: row('Xan', {
    table: 2,
    seat: 7,
    cube: 'C',
    rank: 0,
    ranked: 1,
    carry: 1,
    code: 'avoids-all-running',
    avoided: true,
    misses: [notRunning('B', 1, 'host')],
  }),
};

// S4, seed 4: a1 to a3 A > B; b1 to b3 B, avoid A. One table; Arcana loses an exact tie on avoid marks.
const S4 = {
  facts: facts(1, 6, 'tie'),
  a1: row('a1', { table: 1, seat: 1, cube: 'B', rank: 2, ranked: 2, carry: 0, code: 'later-choice', misses: [notRunning('A', 1, 'avoids')] }),
};

// S5, seed 5: a1 to a7 A > B > C; Xan C, avoid A and B. One table runs Arcana.
const S5 = {
  facts: facts(1, 8, 'vote'),
  totals: totals(8, 1, { first: 7, unranked: 1, avoided: 1, fewestAvoided: 1 }),
  notes: [
    note('avoids-all-but-one', true, ['Xan']),
    note('forced-avoid', true, ['Xan'], [], [1]),
    note('fewer-avoids-lineup', true, [], ['C', 'A'], [1, 1, 0, 7, 1]),
  ],
  Xan: row('Xan', {
    table: 1,
    seat: 1,
    cube: 'A',
    rank: 0,
    ranked: 1,
    carry: 1,
    code: 'avoids-all-running',
    avoided: true,
    misses: [notRunning('C', 1, 'votes')],
  }),
};

// S6, seed 6: Pia A > B with priority 1; a1 to a10 A > B; b1 to b5 B > A.
const S6 = {
  facts: facts(2, 16, 'vote'),
  a6: row('a6', { table: 2, seat: 1, cube: 'B', rank: 2, ranked: 2, carry: 1, code: 'later-choice', misses: [full('A', 1, 'draw', 11, 8)] }),
  Pia: row('Pia', { table: 1, seat: 2, cube: 'A', rank: 1, ranked: 2, carry: 0, code: 'first-choice' }),
};

// S7, seed 8: Fay A > B, featured at C; Gus A, avoid B, locked to B; p1 to p6 A > B > C; q1 to q6 B > A.
const S7 = {
  facts: facts(2, 14, 'host'),
  notes: [note('presets-took-lineup', false, [], ['C', 'B']), note('forced-avoid', true, ['Gus'], [], [1]), note('lock-on-avoided', true, ['Gus'])],
  Fay: row('Fay', { table: 1, seat: 1, cube: 'C', rank: 0, ranked: 2, carry: 1, code: 'featured' }),
  Gus: row('Gus', { table: 2, seat: 6, cube: 'B', rank: 0, ranked: 1, carry: 1, code: 'locked', avoided: true }),
  p5: row('p5', { table: 2, seat: 1, cube: 'B', rank: 2, ranked: 3, carry: 0, code: 'later-choice', misses: [notRunning('A', 1, 'host')] }),
};

// S8, seed 9: Ada B > A; Bo A; Cy B. One table runs Bramble.
const S8 = {
  facts: facts(1, 3, 'vote'),
  Bo: row('Bo', { table: 1, seat: 1, cube: 'B', rank: 0, ranked: 1, carry: 0, code: 'unranked', misses: [notRunning('A', 1, 'votes')] }),
};

// S9, seed 20: a1 to a10 A, avoid B and C; b1 to b10 B > C. Three tables.
const S9 = {
  facts: facts(3, 20, 'vote'),
  notes: [
    note('count-edge', true, [], [], [3, 2, 3]),
    note('avoids-all-but-one', true, ['a1', 'a10', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']),
    note('forced-avoid', true, ['a1', 'a4'], [], [2]),
  ],
  a1: row('a1', {
    table: 3,
    seat: 1,
    cube: 'C',
    rank: 0,
    ranked: 1,
    carry: 1,
    code: 'forced-avoid',
    avoided: true,
    line: 19,
    misses: [full('A', 1, 'draw', 10, 8)],
  }),
  // b6's row is not in section 22.1, but its seat is: second at Cinder, its second choice, after the draw gave
  // Bramble's 6 open seats to others of b1 to b10.
  b6: row('b6', { table: 3, seat: 2, cube: 'C', rank: 2, ranked: 2, carry: 1, code: 'later-choice', misses: [full('B', 1, 'draw', 10, 6)] }),
};

// S10, seed 14: a1 to a7 A; b1 to b7 B. Bramble is table 1.
const S10 = {
  facts: facts(2, 14, 'vote'),
  a2: row('a2', { table: 1, seat: 4, cube: 'B', rank: 0, ranked: 1, carry: 1, code: 'unranked', misses: [full('A', 1, 'draw', 7, 6)] }),
};

// S11, seed 21: n1 to n8 no ballot. One table.
const S11 = {
  totals: totals(8, 1, { noBallot: 8 }),
  notes: [note('no-ballots', false)],
};

// S12, seed 12: Ana, Ben, Dov, Fox, Gil L > T; Cal, Eve L; Hal T, avoid L. One table runs Lantern.
const S12 = {
  facts: facts(1, 8, 'vote'),
  totals: totals(8, 1, { first: 7, unranked: 1, avoided: 1, fewestAvoided: 1 }),
  notes: [note('forced-avoid', true, ['Hal'], [], [1]), note('fewer-avoids-lineup', true, [], ['T', 'L'], [1, 1, 0, 7, 1])],
  Hal: row('Hal', {
    table: 1,
    seat: 7,
    cube: 'L',
    rank: 0,
    ranked: 1,
    carry: 1,
    code: 'avoids-all-running',
    avoided: true,
    misses: [notRunning('T', 1, 'votes')],
  }),
};

// S12b: S12 with the host's lineup L.
const S12b = {
  facts: facts(1, 8, 'host'),
  Hal: row('Hal', {
    table: 1,
    seat: 7,
    cube: 'L',
    rank: 0,
    ranked: 1,
    carry: 1,
    code: 'avoids-all-running',
    avoided: true,
    misses: [notRunning('T', 1, 'host')],
  }),
};

// S13, seed 13: a1 to a6 A > B; Zed C > A; Yan B > A. One table runs Arcana.
const S13 = {
  facts: facts(1, 8, 'vote'),
  Yan: row('Yan', { table: 1, seat: 4, cube: 'A', rank: 2, ranked: 2, carry: 0, code: 'later-choice', misses: [notRunning('B', 1, 'votes')] }),
};

// S14, seed 15: Ana, Ben A; Cal, Dov B. One table; the draw settles the tie for Arcana.
const S14 = {
  facts: facts(1, 4, 'tie'),
  notes: [note('small-pod', false, [], [], [4]), note('lineup-by-draw', true, [], ['A', 'B'])],
  Cal: row('Cal', { table: 1, seat: 3, cube: 'A', rank: 0, ranked: 1, carry: 0, code: 'unranked', misses: [notRunning('B', 1, 'draw')] }),
};

// S15, seed 2: Mia ranks nothing, avoid A; Ned ranks nothing, avoid B; n1 to n4 no ballot. One table runs Bramble.
const S15 = {
  facts: facts(1, 6, 'no-ballots'),
  totals: totals(6, 1, { noRanking: 2, noBallot: 4, avoided: 1, fewestAvoided: 1 }),
  Ned: row('Ned', { table: 1, seat: 2, cube: 'B', rank: 0, ranked: 0, carry: 1, code: 'avoids-all-running', avoided: true }),
};

// S16, seed 4: a1 to a3 A > B; b1 to b3 B; c1 ranks nothing, avoid A; c2 ranks nothing, avoid B. One table.
const S16 = {
  facts: facts(1, 8, 'tie'),
  totals: totals(8, 1, { first: 3, unranked: 3, noRanking: 2, avoided: 1, fewestAvoided: 1 }),
  c1: row('c1', { table: 1, seat: 8, cube: 'A', rank: 0, ranked: 0, carry: 1, code: 'avoids-all-running', avoided: true }),
  b1: row('b1', { table: 1, seat: 4, cube: 'A', rank: 0, ranked: 1, carry: 0, code: 'unranked', misses: [notRunning('B', 1, 'draw')] }),
};

// S17, seed 5: a1 to a6 A, avoid B; b1 to b10 A > B. The guard holds Arcana's last seats.
const S17 = {
  facts: facts(2, 16, 'vote'),
  b8: row('b8', { table: 2, seat: 7, cube: 'B', rank: 2, ranked: 2, carry: 1, code: 'later-choice', misses: [held('A', 1)] }),
};

// S6b (section 22.4): S6 checked after b1 became A, avoid B, and a6 became B > A. The check's lineupBy is vote.
const S6b = {
  facts: facts(2, 16, 'vote'),
  totals: totals(16, 2, { first: 13, second: 2, unranked: 1, avoided: 1, fewestAvoided: 0 }),
  b1: row('b1', { table: 2, seat: 2, cube: 'B', rank: 0, ranked: 1, carry: 1, code: 'avoided-after-change', avoided: true }),
};

const say = (seat: SeatRow, f: ReasonFacts): ReasonText => reasonText(seat, FIXTURE_NAMES, f);
const one = (n: StageNote): string => noteText(n, FIXTURE_NAMES);
const all = (notes: StageNote[]): string => notes.map(one).join(' / ');

const FORCED_PLAYER =
  'No seat plan for the Cubes that run could keep everyone off Cubes they marked, and other players were ahead of you in line.';

/** Every line of the section 22.3 table: fixture, output, the words made here, and the text there. */
const TABLE_22_3: [string, string, () => string, string][] = [
  ['S1', 'summary', () => summaryText(S1.totals), '16 of 16 players got their first choice.'],
  ['S1', 'note', () => one(S1.notes[0]), 'Pod sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble).'],
  [
    'S2',
    'summary',
    () => summaryText(S2.totals),
    '15 of 16 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these pods allow.',
  ],
  [
    'S2',
    'notes',
    () => all(S2.notes),
    'Pod sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble). / a2 sits at a Cube they marked to avoid. No seat plan with these Cubes does better. / With Cinder in place of Bramble, 0 players would sit at a Cube they marked to avoid (1 now) and 8 would get their first choice (15 now). You can switch to that slate.',
  ],
  ['S2', 'a2 player', () => say(S2.a2, S2.facts).player, `You are at Bramble, a Cube you marked to avoid. ${FORCED_PLAYER}`],
  [
    'S2',
    'a2 host',
    () => say(S2.a2, S2.facts).host,
    'a2 is at Bramble, a Cube a2 marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked; a2 was 16th in line.',
  ],
  ['S2', 'b1 player', () => say(S2.b1, S2.facts).player, 'You got your first choice, Bramble.'],
  ['S2b', 'summary', () => summaryText(S2b.totals), '8 of 16 players got their first choice, 3 their second and 5 a later choice.'],
  [
    'S2b',
    'b1 player',
    () => say(S2b.b1, S2b.facts).player,
    'You got your third choice, Cinder. The host chose the Cubes, and Bramble is not one of them. Arcana filled with players who ranked it higher.',
  ],
  [
    'S2b',
    'a10 player',
    () => say(S2b.a10, S2b.facts).player,
    'You got your second choice, Cinder. Arcana had 8 open seats for 11 players, and the draw went to others.',
  ],
  [
    'S3',
    'summary',
    () => summaryText(S3.totals),
    '11 of 16 players got their first choice, 2 a Cube they did not rank and 3 ranked nothing. 2 sit at a Cube they marked to avoid, the fewest these pods allow.',
  ],
  [
    'S3',
    'notes',
    () => all(S3.notes),
    'Xan marked every Cube but one to avoid. / Pod sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble). / a2 and a3 sit at a Cube they marked to avoid. No seat plan with these Cubes does better. / With Cinder in place of Bramble, 1 player would sit at a Cube they marked to avoid (2 now) and 8 would get their first choice (11 now). You can switch to that slate.',
  ],
  ['S3', 'a2 player', () => say(S3.a2, S3.facts).player, `You are at Bramble, a Cube you marked to avoid. ${FORCED_PLAYER}`],
  ['S3', 'Xan player', () => say(S3.Xan, S3.facts).player, 'You got your first choice, Bramble.'],
  ['S3', 'n1 player', () => say(S3.n1, S3.facts).player, 'You sent no ranking, so you took an open seat at Bramble.'],
  [
    'S3b',
    'summary',
    () => summaryText(S3b.totals),
    '8 of 16 players got their first choice, 5 a Cube they did not rank and 3 ranked nothing. 1 sits at a Cube they marked to avoid, the fewest these pods allow.',
  ],
  ['S3b', 'Xan player', () => say(S3b.Xan, S3b.facts).player, 'You are at Cinder. You marked every Cube that runs to avoid.'],
  ['S3b', 'Xan host', () => say(S3b.Xan, S3b.facts).host, 'Xan is at Cinder. Xan marked every Cube that runs to avoid.'],
  ['S4', 'a1 player', () => say(S4.a1, S4.facts).player, 'You got your second choice, Bramble. Arcana tied for a pod and lost the tiebreak.'],
  ['S4', 'a1 host', () => say(S4.a1, S4.facts).host, 'a1 got a second choice, Bramble. Arcana tied for a pod and lost the tie on avoid marks.'],
  [
    'S5',
    'summary',
    () => summaryText(S5.totals),
    '7 of 8 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these pods allow.',
  ],
  [
    'S5',
    'note',
    () => one(S5.notes[2]),
    'With Cinder in place of Arcana, 0 players would sit at a Cube they marked to avoid (1 now) and 1 would get their first choice (7 now). You can switch to that slate.',
  ],
  ['S5', 'Xan player', () => say(S5.Xan, S5.facts).player, 'You are at Arcana, a Cube you marked to avoid. Arcana won the vote for the only pod.'],
  ['S5', 'Xan host', () => say(S5.Xan, S5.facts).host, 'Xan is at Arcana, a Cube Xan marked to avoid. Arcana won the vote for the only pod.'],
  [
    'S6',
    'a6 player',
    () => say(S6.a6, S6.facts).player,
    'You got your second choice, Bramble. Arcana had 8 open seats for 11 players, and the draw went to others.',
  ],
  ['S6', 'Pia host', () => say(S6.Pia, S6.facts).host, 'Pia got a first choice, Arcana.'],
  [
    'S7',
    'note',
    () => one(S7.notes[0]),
    'Featured and placed players fix the Cube at every pod (Cinder and Bramble), so the vote did not pick any Cube.',
  ],
  ['S7', 'Fay player', () => say(S7.Fay, S7.facts).player, 'The host featured you at pod 1 with Cinder.'],
  ['S7', 'Gus host', () => say(S7.Gus, S7.facts).host, 'Gus is placed at Bramble.'],
  ['S7', 'p5 player', () => say(S7.p5, S7.facts).player, 'You got your second choice, Bramble. The host chose the Cubes, and Arcana is not one of them.'],
  ['S8', 'Bo player', () => say(S8.Bo, S8.facts).player, 'You are at Bramble, a Cube you did not rank. Arcana did not get enough votes to run.'],
  ['S9', 'count-edge', () => one(S9.notes[0]), 'One player fewer would make 2 pods.'],
  ['S9', 'a1 player', () => say(S9.a1, S9.facts).player, `You are at Cinder, a Cube you marked to avoid. ${FORCED_PLAYER}`],
  [
    'S9',
    'a1 host',
    () => say(S9.a1, S9.facts).host,
    'a1 is at Cinder, a Cube a1 marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked; a1 was 19th in line.',
  ],
  [
    'S9',
    'b6 player',
    () => say(S9.b6, S9.facts).player,
    'You got your second choice, Cinder. Bramble had 6 open seats for 10 players, and the draw went to others.',
  ],
  [
    'S10',
    'a2 player',
    () => say(S10.a2, S10.facts).player,
    'You are at Bramble, a Cube you did not rank. You ranked only 1 Cube. Arcana had 6 open seats for 7 players, and the draw went to others.',
  ],
  [
    'S10',
    'a2 host',
    () => say(S10.a2, S10.facts).host,
    'a2 is at Bramble, a Cube a2 did not rank. a2 ranked only 1 Cube. Arcana had 6 open seats for 7 players, and the draw went to others.',
  ],
  ['S11', 'summary', () => summaryText(S11.totals), '0 of 8 players got their first choice and 8 ranked nothing.'],
  ['S11', 'note', () => one(S11.notes[0]), 'Nobody ranked a Cube, so the Cubes that run came from avoid marks and the draw.'],
  [
    'S12',
    'summary',
    () => summaryText(S12.totals),
    '7 of 8 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these pods allow.',
  ],
  [
    'S12',
    'note',
    () => one(S12.notes[1]),
    'With Thicket in place of Lantern, 0 players would sit at a Cube they marked to avoid (1 now) and 1 would get their first choice (7 now). You can switch to that slate.',
  ],
  ['S12', 'Hal player', () => say(S12.Hal, S12.facts).player, 'You are at Lantern, a Cube you marked to avoid. Lantern won the vote for the only pod.'],
  ['S12b', 'Hal player', () => say(S12b.Hal, S12b.facts).player, 'You are at Lantern, a Cube you marked to avoid. The host chose Lantern for the only pod.'],
  ['S12b', 'Hal host', () => say(S12b.Hal, S12b.facts).host, 'Hal is at Lantern, a Cube Hal marked to avoid. The host chose Lantern for the only pod.'],
  ['S13', 'Yan player', () => say(S13.Yan, S13.facts).player, 'You got your second choice, Arcana. Bramble did not get enough votes to run.'],
  ['S14', 'note', () => one(S14.notes[1]), 'A draw settled a tie between Arcana and Bramble. You can pick the Cube slate by hand.'],
  ['S14', 'Cal player', () => say(S14.Cal, S14.facts).player, 'You are at Arcana, a Cube you did not rank. Bramble tied for a pod and lost the tiebreak.'],
  ['S14', 'Cal host', () => say(S14.Cal, S14.facts).host, 'Cal is at Arcana, a Cube Cal did not rank. Bramble tied for a pod and lost the draw.'],
  [
    'S15',
    'summary',
    () => summaryText(S15.totals),
    '0 of 6 players got their first choice and 6 ranked nothing. 1 sits at a Cube they marked to avoid, the fewest these pods allow.',
  ],
  [
    'S15',
    'Ned player',
    () => say(S15.Ned, S15.facts).player,
    'You are at Bramble, a Cube you marked to avoid. Nobody ranked a Cube, so the Cubes that run came from avoid marks and the draw.',
  ],
  [
    'S16',
    'summary',
    () => summaryText(S16.totals),
    '3 of 8 players got their first choice, 3 a Cube they did not rank and 2 ranked nothing. 1 sits at a Cube they marked to avoid, the fewest these pods allow.',
  ],
  ['S16', 'c1 player', () => say(S16.c1, S16.facts).player, 'You are at Arcana, a Cube you marked to avoid. Arcana tied for the only pod and won the tiebreak.'],
  ['S16', 'c1 host', () => say(S16.c1, S16.facts).host, 'c1 is at Arcana, a Cube c1 marked to avoid. Arcana tied for the only pod and won the tiebreak.'],
  ['S16', 'b1 player', () => say(S16.b1, S16.facts).player, 'You are at Arcana, a Cube you did not rank. Bramble tied for a pod and lost the tiebreak.'],
  ['S16', 'b1 host', () => say(S16.b1, S16.facts).host, 'b1 is at Arcana, a Cube b1 did not rank. Bramble tied for a pod and lost the draw.'],
  [
    'S17',
    'b8 player',
    () => say(S17.b8, S17.facts).player,
    'You got your second choice, Bramble. The last seats at Arcana were held for players who could not sit anywhere else.',
  ],
  [
    'S6b',
    'summary',
    () => summaryText(S6b.totals),
    '13 of 16 players got their first choice, 2 their second and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid.',
  ],
  ['S6b', 'b1 player', () => say(S6b.b1, S6b.facts).player, 'You are at Bramble, a Cube you marked to avoid. The seat plan was made before the latest changes.'],
  ['S6b', 'b1 host', () => say(S6b.b1, S6b.facts).host, 'b1 is at Bramble, a Cube b1 marked to avoid. The seat plan was made before the latest changes.'],
];

test('words: every line of the ENGINE.md section 22.3 table', () => {
  assert.equal(TABLE_22_3.length, 59, 'the table has 59 lines');
  const seen = new Set<string>();
  for (const [fixture, output, make, expected] of TABLE_22_3) {
    const label = `${fixture} ${output}`;
    assert.ok(!seen.has(label), `${label} is listed once`);
    seen.add(label);
    const text = make();
    assert.equal(text, expected, label);
    for (const part of text.split(' / ')) assertClean(part, label);
  }
});

test('pairingNoteText: the pairing note sentences under the section 22.3 table', () => {
  const names: Names = { cubes: CUBE_NAMES, players: new Map(['Glen', 'Dell', 'Cove', 'Ash'].map((id): [PlayerId, string] => [id, id])) };
  const cases: [PairingNote, string][] = [
    [{ kind: 'bye', player: 'Glen', why: 'first-round' }, 'Glen has the bye, chosen by the draw.'],
    [{ kind: 'bye', player: 'Dell', why: 'lowest' }, 'Dell has the bye as the lowest-ranked player without one.'],
    [{ kind: 'rematch', a: 'Cove', b: 'Ash', times: 1 }, 'Cove and Ash meet again.'],
    [{ kind: 'rematch', a: 'Cove', b: 'Ash', times: 2 }, 'Cove and Ash meet for the third time.'],
  ];
  for (const [pairingNote, expected] of cases) {
    const text = pairingNoteText(pairingNote, names);
    assert.equal(text, expected, JSON.stringify(pairingNote));
    assertClean(text, JSON.stringify(pairingNote));
  }
});

test('words: the sentences section 22.4 quotes, after a move and after a Cube changed by hand', () => {
  // S6, then b1 moved by hand to table 1: Arcana, b1's second choice. The tables still hold S6's Cubes.
  const moved = row('b1', { table: 1, seat: 9, cube: 'A', rank: 2, ranked: 2, carry: 1, code: 'host-moved' });
  assert.deepEqual(reasonText(moved, FIXTURE_NAMES, facts(2, 16, 'vote')), {
    player: 'The host moved you to Arcana.',
    host: 'b1 was moved to Arcana by hand.',
  });
  assert.equal(summaryText(totals(16, 2, { first: 12, second: 4 })), '12 of 16 players got their first choice and 4 their second.');
  // E2, then table 1 set to Cinder: p1 keeps later-choice without its stale miss; b5's claim is gone.
  const e2 = facts(2, 16, 'host');
  const p1 = row('p1', { table: 2, seat: 1, cube: 'A', rank: 2, ranked: 2, carry: 1, code: 'later-choice' });
  const b5 = row('b5', { table: 2, seat: 6, cube: 'A', rank: 0, ranked: 1, carry: 1, code: 'avoided-after-change', avoided: true });
  assert.equal(reasonText(p1, FIXTURE_NAMES, e2).player, 'You got your second choice, Arcana.');
  assert.equal(reasonText(b5, FIXTURE_NAMES, e2).player, 'You are at Arcana, a Cube you marked to avoid. The seat plan was made before the latest changes.');
});

// ---------- ordinal, lists and plurals ----------

test('ordinal: first, second, third, then 4th and on, with 21st, 22nd and 23rd for a place in line', () => {
  assert.deepEqual([1, 2, 3].map(ordinal), ['first', 'second', 'third']);
  for (let n = 4; n <= 20; n += 1) assert.equal(ordinal(n), `${n}th`, String(n));
  // A place in line reaches 120, the most players a flight holds.
  assert.deepEqual(
    [21, 22, 23, 24, 30, 31, 42, 53, 100, 101, 102, 103, 104, 111, 112, 113, 114, 120].map(ordinal),
    ['21st', '22nd', '23rd', '24th', '30th', '31st', '42nd', '53rd', '100th', '101st', '102nd', '103rd', '104th', '111th', '112th', '113th', '114th', '120th'],
  );
  for (let n = 1; n <= 120; n += 1) assert.match(ordinal(n), /^(first|second|third|\d+(st|nd|rd|th))$/, String(n));
});

test('reasonText: the host reads a forced seat\'s place in line as an ordinal with no count, so it cannot read "16 of 15"', () => {
  const at = (line: number | null) => reasonText(row('p1', { table: 2, seat: 1, cube: 'B', rank: 0, ranked: 1, avoided: true, carry: 1, code: 'forced-avoid', line: line ?? undefined }), WREN, facts(2, 15, 'vote'));
  const claim = 'Wren is at Bramble, a Cube Wren marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked';
  assert.equal(at(1).host, `${claim}; Wren was first in line.`);
  // 16th of the 16 who were staged, read after one of them left: the sentence names no count to be wrong.
  assert.equal(at(16).host, `${claim}; Wren was 16th in line.`);
  assert.equal(at(21).host, `${claim}; Wren was 21st in line.`);
  assert.equal(at(120).host, `${claim}; Wren was 120th in line.`);
  // The facts no longer change the sentence.
  for (const players of [1, 15, 16, 120]) {
    const text = reasonText(row('p1', { table: 2, seat: 1, cube: 'B', rank: 0, ranked: 1, avoided: true, carry: 1, code: 'forced-avoid', line: 16 }), WREN, facts(2, players, 'vote'));
    assert.equal(text.host, at(16).host, `players ${players}`);
    assert.doesNotMatch(text.host, / of \d+ in line/);
  }
  // A stored reason with no place in line says nothing about the line, and never prints "null".
  assert.equal(at(null).host, `${claim}.`);
  // The player never reads their place.
  for (const line of [1, 16, null]) assert.doesNotMatch(at(line).player, /\d|first in line/);
});

test('reasonText: a later choice reads "an" before 8th and 11th and "a" before every other ordinal (section 10)', () => {
  const expected = ['a second', 'a third', 'a 4th', 'a 5th', 'a 6th', 'a 7th', 'an 8th', 'a 9th', 'a 10th', 'an 11th', 'a 12th'];
  for (let rank = 2; rank <= 12; rank += 1) {
    const seat = row('p1', { table: 1, seat: 1, cube: 'A', rank, ranked: 12, carry: 1, code: 'later-choice' });
    const text = reasonText(seat, WREN, facts(2, 16, 'vote'));
    assert.equal(text.host, `Wren got ${expected[rank - 2]} choice, Arcana.`, `rank ${rank}`);
    assert.equal(text.player, `You got your ${ordinal(rank)} choice, Arcana.`, `rank ${rank}`);
  }
  // Ranks stop at 12, the Cube limit, so the rule names only 8th and 11th. A row built by hand with a higher
  // rank follows it too (stress-fuzz-4, conf-staging-2).
  for (const rank of [13, 18, 80, 81, 88, 89, 100]) {
    const seat = row('p1', { table: 1, seat: 1, cube: 'A', rank, ranked: rank, carry: 1, code: 'later-choice' });
    assert.equal(reasonText(seat, WREN, facts(2, 16, 'vote')).host, `Wren got a ${ordinal(rank)} choice, Arcana.`, `rank ${rank}`);
  }
});

test('noteText: lists read "A", "A and B", "A, B and C" and on', () => {
  const ids = ['u1', 'u2', 'u3', 'u4'];
  const names: Names = { cubes: CUBE_NAMES, players: new Map([['u1', 'Ash'], ['u2', 'Bay'], ['u3', 'Cove'], ['u4', 'Dell']]) };
  const lists = ['Ash', 'Ash and Bay', 'Ash, Bay and Cove', 'Ash, Bay, Cove and Dell'];
  for (let size = 1; size <= 4; size += 1) {
    const text = noteText(note('avoids-all-but-one', true, ids.slice(0, size)), names);
    assert.equal(text, `${lists[size - 1]} marked every Cube but one to avoid.`, `${size} players`);
  }
  const cubes = ['Arcana', 'Arcana and Bramble', 'Arcana, Bramble and Cinder'];
  for (let size = 1; size <= 3; size += 1) {
    const text = noteText(note('sizes-moved-for-locks', true, [], ['A', 'B', 'C'].slice(0, size)), names);
    assert.equal(text, `Pod sizes moved from the plan to fit placed players (${cubes[size - 1]}).`, `${size} Cubes`);
  }
});

test('words: "sits" for one player and "sit" for more, in the summary and the notes', () => {
  assert.equal(summaryText(totals(8, 1, { first: 7, unranked: 1 })), '7 of 8 players got their first choice and 1 a Cube they did not rank.');
  assert.equal(
    summaryText(totals(8, 1, { first: 7, unranked: 1, avoided: 1, fewestAvoided: 1 })),
    '7 of 8 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these pods allow.',
  );
  assert.equal(
    summaryText(totals(8, 1, { first: 6, unranked: 2, avoided: 2, fewestAvoided: 1 })),
    '6 of 8 players got their first choice and 2 a Cube they did not rank. 2 sit at a Cube they marked to avoid.',
  );
  // checkStaging leaves fewestAvoided null when a seating has a block: no claim then either.
  assert.equal(
    summaryText(totals(8, 1, { first: 6, unranked: 2, avoided: 2, fewestAvoided: null })),
    '6 of 8 players got their first choice and 2 a Cube they did not rank. 2 sit at a Cube they marked to avoid.',
  );
  const names: Names = { cubes: CUBE_NAMES, players: new Map([['u1', 'Ash'], ['u2', 'Bay']]) };
  assert.equal(noteText(note('forced-avoid', true, ['u1'], [], [1]), names), 'Ash sits at a Cube they marked to avoid. No seat plan with these Cubes does better.');
  assert.equal(
    noteText(note('forced-avoid', true, ['u1', 'u2'], [], [2]), names),
    'Ash and Bay sit at a Cube they marked to avoid. No seat plan with these Cubes does better.',
  );
  assert.equal(noteText(note('lock-on-avoided', true, ['u1']), names), 'Ash is placed at a Cube they marked to avoid.');
  assert.equal(noteText(note('lock-on-avoided', true, ['u1', 'u2']), names), 'Ash and Bay are placed at a Cube they marked to avoid.');
  // The fewer-avoids note says "player" for one.
  assert.match(noteText(note('fewer-avoids-lineup', true, [], ['C', 'B'], [1, 2, 1, 11, 8]), names), /, 1 player would sit /);
  assert.match(noteText(note('fewer-avoids-lineup', true, [], ['C', 'B'], [1, 3, 2, 11, 8]), names), /, 2 players would sit /);
});

test('summaryText: each group shows only when it has players, joined as a list', () => {
  const cases: [StagingTotals, string][] = [
    [totals(16, 2, { first: 16 }), '16 of 16 players got their first choice.'],
    [totals(16, 2, { first: 12, second: 4 }), '12 of 16 players got their first choice and 4 their second.'],
    [totals(16, 2, { first: 10, third: 6 }), '10 of 16 players got their first choice and 6 a later choice.'],
    [totals(16, 2, { first: 9, noRanking: 3, noBallot: 4 }), '9 of 16 players got their first choice and 7 ranked nothing.'],
    [
      totals(20, 2, { first: 9, second: 4, third: 3, unranked: 2, noRanking: 1, noBallot: 1 }),
      '9 of 20 players got their first choice, 4 their second, 3 a later choice, 2 a Cube they did not rank and 2 ranked nothing.',
    ],
  ];
  for (const [t, expected] of cases) {
    assert.equal(summaryText(t), expected, expected);
    assertClean(summaryText(t), expected);
  }
});

test('reasonText: "You ranked only" shows exactly when 0 < ranked < tables', () => {
  for (let tables = 1; tables <= 4; tables += 1) {
    for (let ranked = 0; ranked <= 4; ranked += 1) {
      const seat = row('p1', { table: 1, seat: 1, cube: 'A', rank: 0, ranked, carry: 0, code: 'unranked' });
      const text = reasonText(seat, WREN, facts(tables, 16, 'vote'));
      const short = ranked > 0 && ranked < tables;
      const label = `ranked ${ranked}, tables ${tables}`;
      const only = ranked === 1 ? '1 Cube' : `${ranked} Cubes`;
      assert.equal(text.player, `You are at Arcana, a Cube you did not rank.${short ? ` You ranked only ${only}.` : ''}`, label);
      assert.equal(text.host, `Wren is at Arcana, a Cube Wren did not rank.${short ? ` Wren ranked only ${only}.` : ''}`, label);
    }
  }
});

// ---------- every code ----------

test('reasonText: every reason code has its player and host sentence (two or more tables)', () => {
  const marked = 'No seat plan for the Cubes that run could keep everyone off Cubes they marked';
  const table: Record<ReasonCode, [SeatRow, string, string]> = {
    featured: [at('featured', { seat: 1 }), 'The host featured you at pod 1 with Arcana.', 'Wren is featured at pod 1 with Arcana.'],
    locked: [at('locked'), 'The host placed you at Arcana.', 'Wren is placed at Arcana.'],
    'first-choice': [at('first-choice', { rank: 1 }), 'You got your first choice, Arcana.', 'Wren got a first choice, Arcana.'],
    'later-choice': [
      at('later-choice', { rank: 2, misses: [full('B', 1, 'earlier-pass', 6, 0)] }),
      'You got your second choice, Arcana. Bramble filled with players who ranked it higher.',
      'Wren got a second choice, Arcana. Bramble filled with players who ranked it higher.',
    ],
    unranked: [
      at('unranked', { ranked: 1, misses: [notRunning('B', 1, 'votes')] }),
      'You are at Arcana, a Cube you did not rank. You ranked only 1 Cube. Bramble did not get enough votes to run.',
      'Wren is at Arcana, a Cube Wren did not rank. Wren ranked only 1 Cube. Bramble did not get enough votes to run.',
    ],
    'no-ranking': [at('no-ranking', { ranked: 0 }), 'You ranked no Cubes, so you took an open seat at Arcana.', 'Wren ranked no Cubes and took an open seat at Arcana.'],
    'no-ballot': [at('no-ballot', { ranked: 0 }), 'You sent no ranking, so you took an open seat at Arcana.', 'Wren sent no ranking and took an open seat at Arcana.'],
    'forced-avoid': [
      at('forced-avoid', { avoided: true, line: 3, misses: [full('B', 1, 'draw', 9, 6)] }),
      `You are at Arcana, a Cube you marked to avoid. ${marked}, and other players were ahead of you in line.`,
      `Wren is at Arcana, a Cube Wren marked to avoid. ${marked}; Wren was third in line.`,
    ],
    'avoids-all-running': [
      at('avoids-all-running', { avoided: true, misses: [notRunning('B', 1, 'votes')] }),
      'You are at Arcana. You marked every Cube that runs to avoid.',
      'Wren is at Arcana. Wren marked every Cube that runs to avoid.',
    ],
    'host-moved': [at('host-moved', { rank: 2 }), 'The host moved you to Arcana.', 'Wren was moved to Arcana by hand.'],
    'host-seated': [at('host-seated'), 'The host seated you at Arcana.', 'Wren was seated at Arcana by hand.'],
    'avoided-after-change': [
      at('avoided-after-change', { avoided: true }),
      'You are at Arcana, a Cube you marked to avoid. The seat plan was made before the latest changes.',
      'Wren is at Arcana, a Cube Wren marked to avoid. The seat plan was made before the latest changes.',
    ],
  };
  assert.equal(Object.keys(table).length, 12);
  for (const [code, [seat, player, host]] of Object.entries(table)) {
    const text = reasonText(seat, WREN, facts(2, 16, 'vote'));
    assert.deepEqual(text, { player, host }, code);
    assertClean(text.player, `${code} player`);
    assertClean(text.host, `${code} host`);
  }
});

test('reasonText: with one table, a player at a Cube they marked hears how the Cube was chosen, for each lineupBy', () => {
  const why: Record<LineupBy, string> = {
    vote: 'Arcana won the vote for the only pod.',
    tie: 'Arcana tied for the only pod and won the tiebreak.',
    host: 'The host chose Arcana for the only pod.',
    'no-ballots': 'Nobody ranked a Cube, so the Cubes that run came from avoid marks and the draw.',
  };
  const seat = at('avoids-all-running', { avoided: true, ranked: 1, misses: [notRunning('B', 1, 'votes')] });
  for (const [lineupBy, sentence] of Object.entries(why)) {
    const text = reasonText(seat, WREN, facts(1, 8, lineupBy as LineupBy));
    assert.equal(text.player, `You are at Arcana, a Cube you marked to avoid. ${sentence}`, lineupBy);
    assert.equal(text.host, `Wren is at Arcana, a Cube Wren marked to avoid. ${sentence}`, lineupBy);
  }
  // With 2 or more tables the sentence is the same for every lineupBy: it never reads it.
  for (const tables of [2, 3, 12]) {
    for (const lineupBy of Object.keys(why)) {
      const text = reasonText(seat, WREN, facts(tables, 24, lineupBy as LineupBy));
      assert.deepEqual(
        text,
        { player: 'You are at Arcana. You marked every Cube that runs to avoid.', host: 'Wren is at Arcana. Wren marked every Cube that runs to avoid.' },
        `${tables} tables, ${lineupBy}`,
      );
    }
  }
});

test('reasonText: every miss has its sentence, and a tie lost on marks reads to the player like one lost on the draw', () => {
  const misses: [string, Miss, string, string][] = [
    ['not running, votes', notRunning('B', 1, 'votes'), 'Bramble did not get enough votes to run.', 'Bramble did not get enough votes to run.'],
    ['not running, draw', notRunning('B', 1, 'draw'), 'Bramble tied for a pod and lost the tiebreak.', 'Bramble tied for a pod and lost the draw.'],
    [
      'not running, avoids',
      notRunning('B', 1, 'avoids'),
      'Bramble tied for a pod and lost the tiebreak.',
      'Bramble tied for a pod and lost the tie on avoid marks.',
    ],
    [
      'not running, host',
      notRunning('B', 1, 'host'),
      'The host chose the Cubes, and Bramble is not one of them.',
      'The host chose the Cubes, and Bramble is not one of them.',
    ],
    ['full, locks', full('B', 1, 'locks', 8, 0), 'Bramble filled with players the host placed there.', 'Bramble filled with players the host placed there.'],
    ['full, earlier-pass', full('B', 1, 'earlier-pass', 6, 0), 'Bramble filled with players who ranked it higher.', 'Bramble filled with players who ranked it higher.'],
    ['full, priority', full('B', 1, 'priority', 9, 2), 'Bramble filled with players who had priority.', 'Bramble filled with players who had priority.'],
    [
      'full, draw',
      full('B', 1, 'draw', 11, 8),
      'Bramble had 8 open seats for 11 players, and the draw went to others.',
      'Bramble had 8 open seats for 11 players, and the draw went to others.',
    ],
    [
      'full, draw, one seat',
      full('B', 1, 'draw', 3, 1),
      'Bramble had 1 open seat for 3 players, and the draw went to others.',
      'Bramble had 1 open seat for 3 players, and the draw went to others.',
    ],
    [
      'held',
      held('B', 1),
      'The last seats at Bramble were held for players who could not sit anywhere else.',
      'The last seats at Bramble were held for players who could not sit anywhere else.',
    ],
  ];
  for (const [label, miss, player, host] of misses) {
    const later = reasonText(at('later-choice', { rank: 2, misses: [miss] }), WREN, facts(2, 16, 'vote'));
    assert.deepEqual(later, { player: `You got your second choice, Arcana. ${player}`, host: `Wren got a second choice, Arcana. ${host}` }, label);
    const unranked = reasonText(at('unranked', { ranked: 1, misses: [miss] }), WREN, facts(1, 8, 'vote'));
    assert.deepEqual(
      unranked,
      { player: `You are at Arcana, a Cube you did not rank. ${player}`, host: `Wren is at Arcana, a Cube Wren did not rank. ${host}` },
      label,
    );
    assertClean(later.player, label);
    assertClean(later.host, label);
    // Player text about a miss never mentions marks.
    assert.doesNotMatch(player, /mark|avoid/i, label);
  }
  const byDraw = reasonText(at('later-choice', { rank: 2, misses: [notRunning('B', 1, 'draw')] }), WREN, facts(1, 8, 'tie'));
  const byMarks = reasonText(at('later-choice', { rank: 2, misses: [notRunning('B', 1, 'avoids')] }), WREN, facts(1, 8, 'tie'));
  assert.equal(byDraw.player, byMarks.player);
  assert.notEqual(byDraw.host, byMarks.host);
});

test('reasonText: a player who ranked first a Cube that locked players filled hears that the host placed players there', () => {
  // Contract fix, engine testers (SS-3). Seed 11; Arcana, Bramble and Cinder; g1 to g8 rank Cinder then Bramble and are
  // locked to Arcana; u1 to u8 rank Arcana then Bramble. This is u1's row as stageFlight gives it (seat.test.ts stages
  // the night and checks the miss of u1 to u8). Before the fix the miss read "Arcana had 0 open seats for 8 players".
  const u1 = row('u1', {
    table: 2,
    seat: 1,
    cube: 'C',
    rank: 0,
    ranked: 2,
    carry: 1,
    code: 'unranked',
    misses: [full('A', 1, 'locks', 8, 0), notRunning('B', 2, 'votes')],
  });
  const names: Names = { cubes: CUBE_NAMES, players: new Map([['u1', 'Ash']]) };
  const text = reasonText(u1, names, facts(2, 16, 'vote'));
  assert.deepEqual(text, {
    player: 'You are at Cinder, a Cube you did not rank. Arcana filled with players the host placed there. Bramble did not get enough votes to run.',
    host: 'Ash is at Cinder, a Cube Ash did not rank. Arcana filled with players the host placed there. Bramble did not get enough votes to run.',
  });
  assertClean(text.player, 'u1 player');
  assertClean(text.host, 'u1 host');
});

test('reasonText: misses follow in order, one sentence each', () => {
  const seat = at('later-choice', {
    rank: 4,
    ranked: 4,
    misses: [notRunning('B', 1, 'draw'), full('C', 2, 'priority', 7, 3), held('D', 3)],
  });
  assert.deepEqual(reasonText(seat, WREN, facts(3, 24, 'vote')), {
    player:
      'You got your 4th choice, Arcana. Bramble tied for a pod and lost the tiebreak. Cinder filled with players who had priority. The last seats at Drift were held for players who could not sit anywhere else.',
    host: 'Wren got a 4th choice, Arcana. Bramble tied for a pod and lost the draw. Cinder filled with players who had priority. The last seats at Drift were held for players who could not sit anywhere else.',
  });
});

test('noteText: every note code has its sentence', () => {
  const names: Names = { cubes: CUBE_NAMES, players: new Map([['u1', 'Ash'], ['u2', 'Bay'], ['u3', 'Cove']]) };
  const table: Record<StageNoteCode, [StageNote, string]> = {
    'small-pod': [note('small-pod', false, [], [], [4]), 'Only 4 players, so one small pod.'],
    'pod-large': [note('pod-large', false, [], [], [11]), 'A pod has 11 players, more than the usual 10.'],
    'too-few-cubes': [
      note('too-few-cubes', false, [], [], [3]),
      'The room wants 3 pods, but each pod needs its own Cube, so the pods are larger.',
    ],
    'count-edge': [note('count-edge', true, [], [], [3, 2, 4]), 'One player fewer would make 2 pods. One more player would make 4 pods.'],
    'avoids-everything': [note('avoids-everything', true, ['u1']), 'Ash marked every Cube to avoid. Those marks are set aside.'],
    'avoids-all-but-one': [note('avoids-all-but-one', true, ['u1', 'u2']), 'Ash and Bay marked every Cube but one to avoid.'],
    'no-ballots': [note('no-ballots', false), 'Nobody ranked a Cube, so the Cubes that run came from avoid marks and the draw.'],
    'lineup-by-draw': [
      note('lineup-by-draw', true, [], ['A', 'B', 'C']),
      'A draw settled a tie between Arcana, Bramble and Cinder. You can pick the Cube slate by hand.',
    ],
    'presets-took-lineup': [
      note('presets-took-lineup', false, [], ['C']),
      'Featured and placed players fix the Cube at every pod (Cinder), so the vote did not pick any Cube.',
    ],
    'sizes-moved-for-avoids': [
      note('sizes-moved-for-avoids', true, [], ['A', 'B']),
      'Pod sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble).',
    ],
    'sizes-moved-for-locks': [note('sizes-moved-for-locks', true, [], ['B']), 'Pod sizes moved from the plan to fit placed players (Bramble).'],
    'forced-avoid': [
      note('forced-avoid', true, ['u1', 'u2', 'u3'], [], [3]),
      'Ash, Bay and Cove sit at a Cube they marked to avoid. No seat plan with these Cubes does better.',
    ],
    'lock-on-avoided': [note('lock-on-avoided', true, ['u3']), 'Cove is placed at a Cube they marked to avoid.'],
    'fewer-avoids-lineup': [
      note('fewer-avoids-lineup', true, [], ['C', 'D', 'A', 'B'], [2, 3, 1, 9, 6]),
      'With Cinder and Drift in place of Arcana and Bramble, 1 player would sit at a Cube they marked to avoid (3 now) and 6 would get their first choice (9 now). You can switch to that slate.',
    ],
  };
  assert.equal(Object.keys(table).length, 14);
  for (const [code, [stageNote, expected]] of Object.entries(table)) {
    const text = noteText(stageNote, names);
    assert.equal(text, expected, code);
    assertClean(text, code);
  }
  // count-edge: each sentence only when that count differs from the count now.
  assert.equal(noteText(note('count-edge', true, [], [], [2, 1, 2]), names), 'One player fewer would make 1 pod.');
  assert.equal(noteText(note('count-edge', true, [], [], [2, 2, 3]), names), 'One more player would make 3 pods.');
});

test('pairingNoteText: every pairing note has its sentence', () => {
  const names: Names = { cubes: CUBE_NAMES, players: new Map([['u1', 'Ash'], ['u2', 'Bay']]) };
  const byes: Record<ByeWhy, string> = {
    'first-round': 'Ash has the bye, chosen by the draw.',
    lowest: 'Ash has the bye as the lowest-ranked player without one.',
    'moved-up': 'Ash has the bye. Giving it to a lower-ranked player would have meant a rematch.',
    'second-bye': 'Ash has a second bye. Every other player already had one or cannot take one.',
    host: 'The host gave Ash the bye.',
  };
  for (const [why, expected] of Object.entries(byes)) {
    const text = pairingNoteText({ kind: 'bye', player: 'u1', why: why as ByeWhy }, names);
    assert.equal(text, expected, why);
    assertClean(text, why);
  }
  const others: [PairingNote, string][] = [
    [{ kind: 'rematch', a: 'u1', b: 'u2', times: 1 }, 'Ash and Bay meet again.'],
    [{ kind: 'rematch', a: 'u1', b: 'u2', times: 2 }, 'Ash and Bay meet for the third time.'],
    [{ kind: 'rematch', a: 'u1', b: 'u2', times: 3 }, 'Ash and Bay meet for the 4th time.'],
    [{ kind: 'rematch', a: 'u2', b: 'u1', times: 9 }, 'Bay and Ash meet for the 10th time.'],
    [{ kind: 'search-cut' }, 'This pod is large, so the pairing search stopped early. The pairing keeps the rules but may not be the best one.'],
  ];
  for (const [pairingNote, expected] of others) {
    const text = pairingNoteText(pairingNote, names);
    assert.equal(text, expected, JSON.stringify(pairingNote));
    assertClean(text, JSON.stringify(pairingNote));
  }
});

// ---------- names ----------

test('words: a missing or empty name falls back to the id', () => {
  const none: Names = { cubes: new Map(), players: new Map() };
  const blank: Names = { cubes: new Map([['A', ''], ['B', '']]), players: new Map([['p1', ''], ['u2', '']]) };
  for (const [label, names] of [['missing', none], ['empty', blank]] as const) {
    const seat = at('later-choice', { rank: 2, misses: [notRunning('B', 1, 'votes')] });
    assert.deepEqual(
      reasonText(seat, names, facts(2, 16, 'vote')),
      { player: 'You got your second choice, A. B did not get enough votes to run.', host: 'p1 got a second choice, A. B did not get enough votes to run.' },
      label,
    );
    assert.equal(
      noteText(note('forced-avoid', true, ['p1', 'u2'], [], [2]), names),
      'p1 and u2 sit at a Cube they marked to avoid. No seat plan with these Cubes does better.',
      label,
    );
    assert.equal(noteText(note('lineup-by-draw', true, [], ['A', 'B']), names), 'A draw settled a tie between A and B. You can pick the Cube slate by hand.', label);
    assert.equal(pairingNoteText({ kind: 'rematch', a: 'p1', b: 'u2', times: 1 }, names), 'p1 and u2 meet again.', label);
    assert.equal(pairingNoteText({ kind: 'bye', player: 'u2', why: 'host' }, names), 'The host gave u2 the bye.', label);
  }
  // A map with some names uses them and falls back only for the others.
  const some: Names = { cubes: new Map([['A', 'Arcana']]), players: new Map([['p1', 'Wren']]) };
  assert.equal(noteText(note('lock-on-avoided', true, ['p1', 'u2']), some), 'Wren and u2 are placed at a Cube they marked to avoid.');
  assert.equal(noteText(note('lineup-by-draw', true, [], ['A', 'Q']), some), 'A draw settled a tie between Arcana and Q. You can pick the Cube slate by hand.');
});

test('words: a code this version does not know gives a plain true sentence or nothing, and never throws', () => {
  const first = at('first-choice', { rank: 1 });
  const retired = { ...first, reason: { ...first.reason, code: 'retired-code' as unknown as ReasonCode } };
  assert.deepEqual(reasonText(retired, WREN, facts(2, 16, 'vote')), { player: 'You are at Arcana.', host: 'Wren is at Arcana.' });
  const oddMiss = { ...notRunning('B', 1, 'votes'), why: 'retired' as unknown as Miss['why'] };
  assert.deepEqual(reasonText(at('later-choice', { rank: 2, misses: [oddMiss] }), WREN, facts(2, 16, 'vote')), {
    player: 'You got your second choice, Arcana.',
    host: 'Wren got a second choice, Arcana.',
  });
  assert.deepEqual(reasonText(at('avoids-all-running', { avoided: true }), WREN, facts(1, 8, 'retired' as unknown as LineupBy)), {
    player: 'You are at Arcana, a Cube you marked to avoid.',
    host: 'Wren is at Arcana, a Cube Wren marked to avoid.',
  });
  assert.equal(noteText(note('retired-code' as unknown as StageNoteCode, true), WREN), '');
  assert.equal(pairingNoteText({ kind: 'retired' } as unknown as PairingNote, WREN), '');
  assert.equal(pairingNoteText({ kind: 'bye', player: 'p1', why: 'retired' as unknown as ByeWhy }, WREN), 'Wren has the bye.');
});

// ---------- seeded random rows, summaries and notes ----------

const CODES: ReasonCode[] = [
  'featured',
  'locked',
  'first-choice',
  'later-choice',
  'unranked',
  'no-ranking',
  'no-ballot',
  'forced-avoid',
  'avoids-all-running',
  'host-moved',
  'host-seated',
  'avoided-after-change',
];
const NOTE_CODES: StageNoteCode[] = [
  'small-pod',
  'pod-large',
  'too-few-cubes',
  'count-edge',
  'avoids-everything',
  'avoids-all-but-one',
  'no-ballots',
  'lineup-by-draw',
  'presets-took-lineup',
  'sizes-moved-for-avoids',
  'sizes-moved-for-locks',
  'forced-avoid',
  'lock-on-avoided',
  'fewer-avoids-lineup',
];
const LINEUP_BYS: LineupBy[] = ['vote', 'tie', 'host', 'no-ballots'];
/** Codes whose sentences are about a Cube the player marked. Every other player sentence leaves marks out. */
const MARKED_CODES: ReadonlySet<ReasonCode> = new Set<ReasonCode>(['forced-avoid', 'avoids-all-running', 'avoided-after-change']);
/** Twelve invented Cubes, the most a night offers. */
const POOL_CUBES: [CubeId, string][] = [
  ['A', 'Arcana'],
  ['B', 'Bramble'],
  ['C', 'Cinder'],
  ['D', 'Drift'],
  ['E', 'Ember'],
  ['F', 'Fable'],
  ['G', 'Gloam'],
  ['H', 'Harbor'],
  ['J', 'Juniper'],
  ['K', 'Kestrel'],
  ['L', 'Lantern'],
  ['T', 'Thicket'],
];
/** Invented handles. Neither a name nor an id may show in a player's sentence. */
const POOL_PLAYERS: [PlayerId, string][] = [
  ['x1', 'Ash'],
  ['x2', 'Bay'],
  ['x3', 'Cove'],
  ['x4', 'Dell'],
  ['x5', 'Elm'],
  ['x6', 'Fen'],
  ['x7', 'Glen'],
  ['x8', 'Wren'],
];

const wordRe = (word: string): RegExp => new RegExp(`\\b${word}\\b`);

/**
 * A miss as a staging writes it: locks and earlier-pass misses had no open seat, draw misses had more claimants
 * than open seats, and held misses carry no numbers.
 */
function randomMiss(r: SeededRandom, cubeId: CubeId, rank: number): Miss {
  const kind = r.int(0, 2);
  if (kind === 0) return notRunning(cubeId, rank, r.pick(['votes', 'draw', 'avoids', 'host'] as const));
  if (kind === 1) {
    const lostTo = r.pick(['locks', 'earlier-pass', 'priority', 'draw'] as const);
    const open = lostTo === 'locks' || lostTo === 'earlier-pass' ? 0 : r.int(1, 10);
    return full(cubeId, rank, lostTo, open + r.int(1, 12), open);
  }
  return held(cubeId, rank);
}

/** Names for the pools; sometimes the seated player or one Cube has none, so the id shows. */
function randomNames(r: SeededRandom, playerId: PlayerId): Names {
  const players = new Map(POOL_PLAYERS);
  if (r.next() < 0.25) players.delete(playerId);
  const cubes = new Map(POOL_CUBES);
  if (r.next() < 0.25) cubes.delete(r.pick(POOL_CUBES)[0]);
  return { cubes, players };
}

/** A seat row that keeps the contract of types.ts: rank, ranked, misses and line fit its code. */
function randomSeat(r: SeededRandom): { seat: SeatRow; facts: ReasonFacts; names: Names } {
  const code = r.pick(CODES);
  const cubeCount = r.int(code === 'later-choice' ? 2 : 1, 12);
  const offer = POOL_CUBES.slice(0, cubeCount).map(([id]) => id);
  const players = r.int(2, 120);
  let ranked = r.int(0, cubeCount);
  let rank = 0;
  let missCount = 0;
  if (code === 'first-choice') {
    ranked = Math.max(ranked, 1);
    rank = 1;
  } else if (code === 'later-choice') {
    ranked = r.int(2, cubeCount);
    rank = r.int(2, ranked);
    missCount = rank - 1;
  } else if (code === 'unranked') {
    ranked = Math.max(ranked, 1);
    missCount = ranked;
  } else if (code === 'no-ranking' || code === 'no-ballot') {
    ranked = 0;
  } else if (code === 'forced-avoid' || code === 'avoids-all-running') {
    missCount = r.int(0, ranked);
  } else if (code !== 'avoided-after-change') {
    rank = r.int(0, ranked);
  }
  const misses: Miss[] = [];
  for (let i = 1; i <= missCount; i += 1) misses.push(randomMiss(r, r.pick(offer), i));
  const [playerId] = r.pick(POOL_PLAYERS);
  const seat = row(playerId, {
    table: r.int(1, 12),
    seat: r.int(1, 10),
    cube: r.pick(offer),
    rank,
    ranked,
    carry: r.int(0, 3),
    code,
    avoided: MARKED_CODES.has(code) || r.next() < 0.1,
    misses,
    line: code === 'forced-avoid' ? r.int(1, players) : undefined,
  });
  return { seat, facts: facts(r.int(1, cubeCount), players, r.pick(LINEUP_BYS)), names: randomNames(r, playerId) };
}

test('reasonText: on 400 seeded random seats, player text names nobody and keeps marks to itself', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const r = seeded(seed);
    const { seat, facts: f, names } = randomSeat(r);
    const code = seat.reason.code;
    const label = `seed ${seed} (${code})`;
    const text = reasonText(seat, names, f);
    assertClean(text.player, `${label} player`);
    assertClean(text.host, `${label} host`);
    // Player text speaks to the player and names nobody, not even the player.
    assert.match(text.player, /^(You|The host) /, label);
    for (const [id, name] of POOL_PLAYERS) {
      assert.doesNotMatch(text.player, wordRe(name), `${label}: names ${name}`);
      assert.doesNotMatch(text.player, wordRe(id), `${label}: shows ${id}`);
    }
    // Host text names the player in the third person.
    assert.match(text.host, wordRe(names.players.get(seat.playerId) || seat.playerId), label);
    assert.doesNotMatch(text.host, /\byou\b/i, label);
    // Only a seat at a Cube the player marked talks about marks to the player.
    if (!MARKED_CODES.has(code)) assert.doesNotMatch(text.player, /mark|avoid/i, label);
    // A tie lost on avoid marks reads to the player exactly like one lost on the draw.
    const asDraw: SeatRow = {
      ...seat,
      reason: { ...seat.reason, misses: seat.reason.misses.map((m): Miss => (m.by === 'avoids' ? { ...m, by: 'draw' } : m)) },
    };
    assert.equal(reasonText(asDraw, names, f).player, text.player, label);
    const showsMisses = code === 'later-choice' || code === 'unranked';
    if (showsMisses && seat.reason.misses.some((m) => m.by === 'avoids')) assert.notEqual(reasonText(asDraw, names, f).host, text.host, label);
    // One sentence for the seat, one for "ranked only" when it shows, and one per miss.
    if (showsMisses) {
      const short = code === 'unranked' && seat.reason.ranked > 0 && seat.reason.ranked < f.tables ? 1 : 0;
      assert.equal(sentenceCount(text.player), 1 + short + seat.reason.misses.length, label);
      assert.equal(sentenceCount(text.host), 1 + short + seat.reason.misses.length, label);
    }
    // Only the one-table sentence for a player at a Cube they marked reads lineupBy.
    const texts = LINEUP_BYS.map((lineupBy) => reasonText(seat, names, { ...f, lineupBy }));
    const reads = code === 'avoids-all-running' && f.tables === 1;
    assert.equal(new Set(texts.map((t) => t.player)).size, reads ? 4 : 1, label);
    assert.equal(new Set(texts.map((t) => t.host)).size, reads ? 4 : 1, label);
  }
});

test('summaryText: on 300 seeded random totals, every player counts once and only groups with players show', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const r = seeded(seed);
    const group = (): number => (r.next() < 0.4 ? 0 : r.int(1, 30));
    const t = totals(0, r.int(1, 12), { first: group(), second: group(), third: group(), unranked: group(), noRanking: group(), noBallot: group() });
    t.players = t.first + t.second + t.third + t.unranked + t.noRanking + t.noBallot;
    if (t.players < 2) {
      t.first += 2 - t.players;
      t.players = 2;
    }
    t.avoided = r.next() < 0.4 ? 0 : r.int(1, t.players);
    t.fewestAvoided = r.next() < 0.2 ? null : r.int(0, t.avoided);
    const label = `seed ${seed}`;
    const text = summaryText(t);
    assertClean(text, label);
    const [head, tail, ...rest] = text.split('. ');
    assert.equal(rest.length, 0, label);
    assert.ok(head.startsWith(`${t.first} of ${t.players} players got their first choice`), label);
    // After "first of players", the numbers shown are the other groups, none of them 0, adding up to the rest.
    const shown = (head.match(/\d+/g) ?? []).slice(2).map(Number);
    const groups = [t.second, t.third, t.unranked, t.noRanking + t.noBallot].filter((n) => n > 0);
    assert.deepEqual(shown, groups, label);
    assert.equal(t.first + shown.reduce((sum, n) => sum + n, 0), t.players, label);
    // Joined as a list: one "and" before the last group, commas before the others.
    assert.equal((head.match(/ and /g) ?? []).length, groups.length > 0 ? 1 : 0, label);
    assert.equal((head.match(/, /g) ?? []).length, Math.max(0, groups.length - 1), label);
    if (t.avoided === 0) {
      assert.equal(tail, undefined, label);
      continue;
    }
    assert.ok(tail, `${label}: no sentence for the avoided seats`);
    assert.ok(tail.startsWith(`${t.avoided} ${t.avoided === 1 ? 'sits' : 'sit'} at a Cube they marked to avoid`), label);
    assert.equal(tail.endsWith(', the fewest these pods allow.'), t.avoided === t.fewestAvoided, label);
  }
});

test('noteText: on 300 seeded random notes, names show in order and verbs agree', () => {
  const names: Names = { cubes: new Map(POOL_CUBES), players: new Map(POOL_PLAYERS) };
  for (let seed = 1; seed <= 300; seed += 1) {
    const r = seeded(seed);
    const code = r.pick(NOTE_CODES);
    const playerCount = r.int(1, POOL_PLAYERS.length);
    const players = POOL_PLAYERS.slice(0, playerCount).map(([id]) => id);
    const cubes = POOL_CUBES.slice(0, r.int(2, POOL_CUBES.length)).map(([id]) => id);
    let counts = [r.int(1, 120)];
    if (code === 'count-edge') {
      // At least one neighbor differs, as readNight writes the note.
      const now = r.int(2, 15);
      counts = r.next() < 0.5 ? [now, now - 1, now] : [now, r.pick([now - 1, now]), now + 1];
    }
    const added = r.int(1, cubes.length - 1);
    if (code === 'fewer-avoids-lineup') counts = [added, r.int(1, 60), r.int(0, 60), r.int(0, 120), r.int(0, 120)];
    const text = noteText(note(code, true, players, cubes, counts), names);
    const label = `seed ${seed} (${code})`;
    assertClean(text, label);
    /** True when every word shows in the text, each after the one before. */
    const inOrder = (inside: string, words: string[]): boolean => {
      const places = words.map((word) => inside.search(wordRe(word)));
      return places.every((place, i) => place >= 0 && (i === 0 || place > places[i - 1]));
    };
    const playerNames = POOL_PLAYERS.slice(0, playerCount).map(([, name]) => name);
    const cubeNames = cubes.map((id) => names.cubes.get(id) ?? id);
    if (['avoids-everything', 'avoids-all-but-one', 'forced-avoid', 'lock-on-avoided'].includes(code)) {
      assert.ok(inOrder(text, playerNames), label);
      assert.ok(text.startsWith(playerNames[0]), label);
    }
    if (['lineup-by-draw', 'presets-took-lineup', 'sizes-moved-for-avoids', 'sizes-moved-for-locks'].includes(code)) {
      assert.ok(inOrder(text, cubeNames), label);
    }
    if (code === 'forced-avoid') assert.match(text, playerCount === 1 ? / sits at / : / sit at /, label);
    if (code === 'lock-on-avoided') assert.match(text, playerCount === 1 ? / is placed / : / are placed /, label);
    if (code === 'count-edge') {
      assert.equal(text.includes('One player fewer'), counts[1] !== counts[0], label);
      assert.equal(text.includes('One more player'), counts[2] !== counts[0], label);
    }
    if (code === 'fewer-avoids-lineup') {
      // The Cubes it adds come before "in place of", the ones it drops after, each in its order.
      const [ins, rest] = text.split(' in place of ');
      assert.ok(ins && rest, `${label}: no "in place of"`);
      const outs = rest.slice(0, rest.indexOf(' would sit '));
      assert.ok(inOrder(ins, cubeNames.slice(0, added)), label);
      assert.ok(inOrder(outs, cubeNames.slice(added)), label);
      for (const name of cubeNames.slice(0, added)) assert.doesNotMatch(outs, wordRe(name), label);
      assert.match(text, counts[2] === 1 ? /, 1 player would sit / : new RegExp(`, ${counts[2]} players would sit `), label);
    }
  }
});
