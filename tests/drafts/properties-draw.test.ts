// Property tests for the draw check of ENGINE.md section 5 (count notes), staging property 23 of section
// 23: on seeded nights the lineup-by-draw note appears exactly when one draw turned the other way would
// change the set of Cubes the count elects. A draw is a stage that picked one of several Cubes only the
// draw set apart, level on votes at every stage so far and on marks (the drawn Cubes): an exclusion, an
// election, or a surplus. The flips come from a brute force in this file: every draw, every other drawn
// Cube, each counted again with countCubes on draw numbers moved so that Cube is the one picked at that
// stage. It calls neither stage.ts's check nor the count's own flip. Small nights are as in section 23;
// tie-heavy nights (short rankings, one or two tables, few marks) make exclusion draws common, so the
// check also meets its cap and its skip of 0-vote draws; quota-heavy nights (two to four tables, blocks of
// equal ballots) make election draws common, with its skip of elections whose order moves no vote; and
// the same nights with one of those blocks' Cubes preset make surplus draws with a preset common, where
// a surplus flip between two Cubes that are not presets is the same count as an election flip.
// The check's work is counted too (section 21: at most C more counts, stopping at the first flip that
// changes the set): a second copy of stage.ts, loaded through a module hook, calls a countCubes that
// counts its calls. Four nights show what the check finds and where it stops: two draws that pick the
// lineup only together get no note; a draw between two Cubes at the quota for the last table gets one
// with no count; a draw that orders two surpluses gets one after one count; and so does a draw that
// orders a preset's surplus and an elected Cube's.
// Spec: docs/drafts/ENGINE.md sections 5, 21 and 23.
// Run: node --test tests/drafts/properties-draw.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { countCubes } from '../../src/lib/drafts/count.ts';
import { readNight } from '../../src/lib/drafts/night.ts';
import { drawNumber, seeded } from '../../src/lib/drafts/random.ts';
import { stageFlight } from '../../src/lib/drafts/stage.ts';
import type {
  CountAction,
  CountArgs,
  CountStage,
  CubeCount,
  CubeId,
  FlightPlayer,
  Night,
  SeededRandom,
  StageFlightFn,
  StageInput,
  StageNote,
  StageResult,
} from '../../src/lib/drafts/types.ts';

// ---------- how many nights ----------

/** Section 23's small nights, tie-heavy nights where most exclusion draws are, quota-heavy ones for elections, then with a preset among the level Cubes. */
const SMALL_NIGHTS = 300;
const TIE_NIGHTS = 1500;
const QUOTA_NIGHTS = 800;
const PRESET_NIGHTS = 400;

// ---------- counting the counts ----------

// stage.ts loaded a second time with its import of count.ts swapped for a module that counts each call
// to countCubes and passes it on. The hook acts only on that one import and is removed once the copy is
// loaded, so every other import in this file is the plain engine.
const COUNT_URL = new URL('../../src/lib/drafts/count.ts', import.meta.url).href;
const COUNTED_STAGE_URL = new URL('../../src/lib/drafts/stage.ts?counted', import.meta.url).href;
const COUNTER_URL = 'drafts-test:counted-count';
const calls = globalThis as typeof globalThis & { draftsCountCalls?: number };
calls.draftsCountCalls = 0;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === COUNTER_URL) return { url: COUNTER_URL, shortCircuit: true };
    const resolved = nextResolve(specifier, context);
    return resolved.url === COUNT_URL && context.parentURL === COUNTED_STAGE_URL ? { url: COUNTER_URL, shortCircuit: true } : resolved;
  },
  load(url, context, nextLoad) {
    if (url !== COUNTER_URL) return nextLoad(url, context);
    const real = JSON.stringify(COUNT_URL);
    const source = [
      `import { countCubes as counted } from ${real};`,
      `export * from ${real};`,
      'export function countCubes(args) {',
      '  globalThis.draftsCountCalls += 1;',
      '  return counted(args);',
      '}',
    ].join('\n');
    return { format: 'module', source, shortCircuit: true };
  },
});
const counted = (await import(COUNTED_STAGE_URL)) as { stageFlight: StageFlightFn };
hooks.deregister();

/** The staging with alternatives off, as the server runs it, and how many times it called countCubes. */
function countsMade(input: StageInput, label: string): { result: StageResult; counts: number } {
  const before = calls.draftsCountCalls ?? 0;
  const result = counted.stageFlight(input, { alternatives: false });
  assert.ok(!('error' in result), `${label}: refused with ${JSON.stringify(result)}`);
  return { result, counts: (calls.draftsCountCalls ?? 0) - before };
}

// ---------- random nights ----------

const LETTERS = 'ABCDEFGH';

function shuffle<T>(r: SeededRandom, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = r.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * A small night as section 23 describes: 1 to 6 Cubes, 2 to 40 players, about 1 in 12 with no ballot,
 * rankings of random length, 0 to 2 marks on Cubes the player did not rank, priority for about 1 in 5,
 * a lock in about 1 in 5 nights and a featured seat in about 1 in 10. This file also gives about 1 night
 * in 12 a host table count.
 */
function smallInput(r: SeededRandom): StageInput {
  const cubeCount = r.int(1, 6);
  const ids = LETTERS.slice(0, cubeCount).split('');
  const players: FlightPlayer[] = [];
  const count = r.int(2, 40);
  for (let i = 1; i <= count; i += 1) {
    const id = `p${i}`;
    if (r.int(1, 12) === 1) {
      players.push({ id, name: id, ballot: null, priority: 0 });
      continue;
    }
    const order = shuffle(r, ids);
    const ranking = order.slice(0, r.int(0, cubeCount));
    const rest = order.slice(ranking.length);
    players.push({ id, name: id, ballot: { ranking, avoid: rest.slice(0, r.int(0, Math.min(2, rest.length))) }, priority: r.int(1, 5) === 1 ? r.int(1, 3) : 0 });
  }
  const input: StageInput = { seed: r.int(0, 4294967295), cubes: ids.map((id) => ({ id, name: `Cube ${id}` })), players: shuffle(r, players) };
  if (r.int(1, 5) === 1) input.locks = [{ playerId: r.pick(players).id, cubeId: r.pick(ids) }];
  if (r.int(1, 10) === 1) input.featured = { playerId: r.pick(players).id, cubeId: r.pick(ids) };
  if (r.int(1, 12) === 1) input.podCount = r.int(1, Math.min(4, cubeCount));
  return input;
}

/**
 * A tie-heavy night, one of two shapes, half and half. Deep: 4 to 7 Cubes, 6 to 14 players, each ranking
 * 1 to 3 Cubes, where a draw most often moves votes that matter later. Shallow: 5 to 8 Cubes, 4 to 16
 * players, each ranking 1 or 2, where long runs of ties reach the cap. In both, 1 in 12 sends no ballot,
 * about 1 in 8 marks a Cube, one table on about 7 nights in 10 and two on the rest, a lock in 1 in 10.
 */
function tieInput(r: SeededRandom): StageInput {
  const deep = r.int(1, 2) === 1;
  const cubeCount = deep ? r.int(4, 7) : r.int(5, 8);
  const ids = LETTERS.slice(0, cubeCount).split('');
  const players: FlightPlayer[] = [];
  const count = deep ? r.int(6, 14) : r.int(4, 16);
  for (let i = 1; i <= count; i += 1) {
    const id = `p${String(i).padStart(2, '0')}`;
    if (r.int(1, 12) === 1) {
      players.push({ id, name: id, ballot: null, priority: 0 });
      continue;
    }
    const order = shuffle(r, ids);
    const ranking = order.slice(0, r.int(1, deep ? 3 : 2));
    const avoid = r.int(1, 8) === 1 ? order.slice(ranking.length, ranking.length + 1) : [];
    players.push({ id, name: id, ballot: { ranking, avoid }, priority: 0 });
  }
  const input: StageInput = { seed: r.int(0, 4294967295), cubes: ids.map((id) => ({ id, name: `Cube ${id}` })), players, podCount: r.next() < 0.7 ? 1 : 2 };
  if (r.int(1, 10) === 1) input.locks = [{ playerId: r.pick(players).id, cubeId: r.pick(ids) }];
  return input;
}

/**
 * A quota-heavy night: 2 to 4 tables and 3 to 8 Cubes. Two or three twin Cubes get blocks of the same
 * number of first choices, enough for the quota; most blocks move on to one other Cube, a different one
 * for each twin when there are enough, and the rest anywhere. The other Cubes get 0 to 2 first choices
 * each, mostly the same number. So the twins often reach the quota level at every stage and on marks,
 * and the draw orders their elections and surpluses. A player with no ballot is locked to one of the
 * other Cubes on about 1 night in 2, which takes a table first, so the draw can also pick the last
 * table. About 1 player in 10 marks a Cube they did not rank. With `lockTwin` that player is always
 * there and locked to a twin instead, a preset level with the other twins, so the draw orders the
 * preset's surplus too.
 */
function quotaInput(r: SeededRandom, lockTwin = false): StageInput {
  const k = r.int(2, 4);
  const cubeCount = r.int(k + 1, Math.min(8, k + 4));
  const ids = LETTERS.slice(0, cubeCount).split('');
  const order = shuffle(r, ids);
  const twins = order.slice(0, r.int(2, Math.min(3, k)));
  const others = order.slice(twins.length);
  const players: FlightPlayer[] = [];
  const add = (ranking: string[] | null): void => {
    const id = `p${String(players.length + 1).padStart(2, '0')}`;
    const free = ids.filter((c) => ranking === null || !ranking.includes(c));
    const avoid = ranking !== null && free.length > 0 && r.int(1, 10) === 1 ? [r.pick(free)] : [];
    players.push({ id, name: id, ballot: ranking === null ? null : { ranking, avoid }, priority: 0 });
  };
  const same = r.int(0, 2);
  let rest = 0;
  for (const other of others) {
    const n = r.int(1, 4) !== 1 ? same : r.int(0, 2);
    rest += n;
    for (let i = 0; i < n; i += 1) add([other, ...shuffle(r, ids.filter((c) => c !== other)).slice(0, r.int(0, 2))]);
  }
  // Twins on more than rest / (k - twins) votes each reach the quota; with every table theirs, rest is 0.
  const room = k - twins.length;
  const size = room === 0 ? r.int(2, 5) : Math.floor(rest / room) + r.int(rest === 0 ? 2 : 1, 3);
  const nexts = shuffle(r, others);
  twins.forEach((twin, t) => {
    const next = nexts.length >= twins.length ? [nexts[t]] : shuffle(r, others).slice(0, r.int(1, 2));
    const fixed = r.int(1, 4) !== 1;
    for (let i = 0; i < size; i += 1) add([twin, ...(fixed ? next : shuffle(r, others).slice(0, r.int(0, 2)))]);
  });
  const extra = r.int(0, 2);
  for (let i = 0; i < extra; i += 1) add(null);
  while (players.length < 2 * k) add(null);
  const input: StageInput = { seed: r.int(0, 4294967295), cubes: ids.map((id) => ({ id, name: `Cube ${id}` })), players: shuffle(r, players), podCount: k };
  if (lockTwin || (others.length > 0 && r.int(1, 2) === 1)) {
    const id = `p${String(players.length + 1).padStart(2, '0')}`;
    input.players = [...input.players, { id, name: id, ballot: null, priority: 0 }];
    input.locks = [{ playerId: id, cubeId: r.pick(lockTwin ? twins : others) }];
  }
  return input;
}

// ---------- the brute force ----------

/** The count's input as section 5 builds it from the cleaned night: draw numbers per Cube, marks per Cube. */
function argsOf(night: Night): CountArgs {
  return {
    cubes: night.cubes,
    rankings: night.players.map((p) => p.ranking),
    seats: night.k,
    presets: night.presets,
    family: null,
    draws: night.cubes.map((id) => drawNumber(night.seed, 'cube', id)),
    marks: night.cubes.map((id) => night.players.filter((p) => p.avoid.includes(id)).length),
  };
}

const actionKey = (action: CountAction): string =>
  `${action.kind} ${action.kind === 'preset' || action.kind === 'fill' ? action.cubes.join(',') : action.cube}`;

const sameSet = (a: readonly CubeId[], b: readonly CubeId[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

const votesIn = (stage: CountStage, id: CubeId): number | undefined => stage.totals.find((v) => v.cubeId === id)?.votes;

/**
 * One draw of the count: its stage index, whether it excluded, elected or moved a surplus, the Cube it
 * picked, its drawn Cubes strongest first (the picked one among them), and the picked Cube's votes then.
 */
type Draw = { stage: number; kind: 'exclude' | 'elect' | 'surplus'; pick: CubeId; cubes: CubeId[]; votes: number };

/** One flip: `cube` picked in place of the draw's pick, and whether that elects another set of Cubes. */
type Flip = { draw: Draw; cube: CubeId; changes: boolean };

/**
 * Every draw of the count, read from its stages as section 5 defines them. At an exclusion on fewest
 * votes: the Cubes of its tie note level with the excluded one on votes at every stage so far and on
 * marks, in the tie note's order. At an election: the elected Cube, then every hopeful Cube level with it
 * the same way, by draw number. At a surplus: the Cube whose surplus moves, then every elected Cube whose
 * surplus has not moved level with it the same way, by draw number. A stage with no other such Cube is
 * no draw.
 */
function drawsOf(args: CountArgs, count: CubeCount): Draw[] {
  const markOf = (id: CubeId): number => args.marks[args.cubes.indexOf(id)];
  const drawOf = (id: CubeId): number => args.draws[args.cubes.indexOf(id)];
  const draws: Draw[] = [];
  const elected: CubeId[] = [];
  const moved: CubeId[] = [];
  count.stages.forEach((stage, s) => {
    const action = stage.action;
    const soFar = count.stages.slice(0, s + 1);
    const level = (a: CubeId, b: CubeId): boolean => markOf(a) === markOf(b) && soFar.every((st) => votesIn(st, a) === votesIn(st, b));
    if (action.kind === 'exclude' && action.tie !== null) {
      const cubes = action.tie.cubes.filter((id) => level(id, action.cube));
      if (cubes.length > 1) draws.push({ stage: s, kind: 'exclude', pick: action.cube, cubes, votes: votesIn(stage, action.cube) ?? -1 });
    }
    if (action.kind === 'elect') {
      const others = stage.totals.map((v) => v.cubeId).filter((id) => id !== action.cube && !elected.includes(id) && level(id, action.cube));
      others.sort((a, b) => drawOf(a) - drawOf(b));
      if (others.length > 0) draws.push({ stage: s, kind: 'elect', pick: action.cube, cubes: [action.cube, ...others], votes: votesIn(stage, action.cube) ?? -1 });
    }
    if (action.kind === 'surplus') {
      const others = elected.filter((id) => id !== action.cube && !moved.includes(id) && level(id, action.cube));
      others.sort((a, b) => drawOf(a) - drawOf(b));
      if (others.length > 0) draws.push({ stage: s, kind: 'surplus', pick: action.cube, cubes: [action.cube, ...others], votes: votesIn(stage, action.cube) ?? -1 });
      moved.push(action.cube);
    }
    if (action.kind === 'preset' || action.kind === 'fill') elected.push(...action.cubes);
    if (action.kind === 'elect') elected.push(action.cube);
  });
  return draws;
}

/**
 * Every single flip, found by counting again with the flipped Cube's draw number moved: just past the
 * excluded Cube's at an exclusion, just ahead of the elected Cube's at an election or of the Cube whose
 * surplus moves at a surplus. The drawn Cubes are level on votes at every stage so far and on marks, so
 * that Cube is then the one picked at the draw's stage and the earlier stages do not change (draw numbers
 * are distinct, and a Cube that went out or was elected earlier on the draw had a number on the same side
 * of both), but at a surplus: there the moved number can also elect the Cube before a level Cube the draw
 * elected first, and elections move no votes, so only their order changes. After it the count goes by
 * the draw numbers as moved: a Cube out has no use for one, and an elected Cube keeps its lead. Each flip
 * checks that it did exactly that.
 */
function flipsOf(args: CountArgs, count: CubeCount, label: string): Flip[] {
  const flips: Flip[] = [];
  for (const draw of drawsOf(args, count)) {
    const at = args.draws[args.cubes.indexOf(draw.pick)];
    const moved = draw.kind === 'exclude' ? at + 0.5 : at - 0.5;
    for (const cube of draw.cubes) {
      if (cube === draw.pick) continue;
      const again = countCubes({ ...args, draws: args.cubes.map((id, i) => (id === cube ? moved : args.draws[i])) });
      const where = `${label}: ${cube} ${draw.kind === 'exclude' ? 'out' : draw.kind === 'elect' ? 'elected' : 'moving its surplus'} in place of ${draw.pick} at stage ${draw.stage + 1}`;
      const key = (action: CountAction): string => (draw.kind === 'surplus' && action.kind === 'elect' ? 'elect' : actionKey(action));
      const keys = (c: CubeCount): string[] => c.stages.slice(0, draw.stage).map((st) => key(st.action));
      assert.deepEqual(keys(again), keys(count), `${where}: earlier stages`);
      assert.equal(actionKey(again.stages[draw.stage].action), `${draw.kind} ${cube}`, where);
      flips.push({ draw, cube, changes: !sameSet(again.elected, count.elected) });
    }
  }
  return flips;
}

/** True when the draw's Cubes are split: some run and some do not. Such a draw gets the note with no count. */
const splits = (count: CubeCount, draw: Draw): boolean =>
  draw.cubes.some((id) => count.elected.includes(id)) && !draw.cubes.every((id) => count.elected.includes(id));

/**
 * True for a draw the check passes over with no count: an exclusion on 0 votes, or an election none of
 * whose drawn Cubes moves a surplus at a later stage.
 */
function skipped(count: CubeCount, draw: Draw): boolean {
  if (draw.kind === 'exclude') return draw.votes === 0;
  if (draw.kind === 'surplus') return false;
  return !count.stages.slice(draw.stage + 1).some((st) => st.action.kind === 'surplus' && draw.cubes.includes(st.action.cube));
}

/**
 * True for a flip of a surplus draw between two Cubes that are not presets, which the check makes no count
 * for: it is the same count as a flip of the election that drew both (checkNight checks that it gives the
 * same answer).
 */
function sameAsElectionFlip(count: CubeCount, flip: Flip): boolean {
  const first = count.stages[0]?.action;
  const presets = first?.kind === 'preset' ? first.cubes : [];
  return flip.draw.kind === 'surplus' && !presets.includes(flip.cube) && !presets.includes(flip.draw.pick);
}

/**
 * The count notes section 5 gives, worked out from the brute force. capped: the C counts ran out first.
 * counts: how many counts the check makes (section 21), one per flip it tries, at most C.
 */
function expectedCountNotes(night: Night, count: CubeCount, draws: readonly Draw[], flips: readonly Flip[]): { notes: StageNote[]; capped: boolean; counts: number } {
  const note = (code: StageNote['code'], hostOnly: boolean, cubes: CubeId[] = []): StageNote => ({ code, hostOnly, players: [], cubes, counts: [] });
  const sitOut = night.k < night.cubes.length;
  if (night.presets.length === night.k && sitOut) return { notes: [note('presets-took-lineup', false, [...night.presets])], capped: false, counts: 0 };
  if (count.valid === 0 && sitOut) return { notes: [note('no-ballots', false)], capped: false, counts: 0 };
  const direct: CubeId[] = [];
  for (const draw of draws) {
    if (!splits(count, draw)) continue;
    for (const id of draw.cubes) if (!direct.includes(id)) direct.push(id);
  }
  if (direct.length > 0) return { notes: [note('lineup-by-draw', true, direct)], capped: false, counts: 0 };
  const most = night.cubes.length;
  let left = most;
  for (const flip of flips) {
    if (skipped(count, flip.draw) || sameAsElectionFlip(count, flip)) continue;
    if (left === 0) return { notes: [note('lineup-by-draw', true, [...flip.draw.cubes])], capped: true, counts: most };
    left -= 1;
    if (flip.changes) return { notes: [note('lineup-by-draw', true, [...flip.draw.cubes])], capped: false, counts: most - left };
  }
  return { notes: [], capped: false, counts: most - left };
}

const COUNT_NOTES = ['presets-took-lineup', 'no-ballots', 'lineup-by-draw'];

type Seen = {
  nights: number;
  /** Nights with an exclusion draw, with an election draw, and with a surplus draw that holds a preset. */
  excludeDraws: number;
  electDraws: number;
  presetSurplusDraws: number;
  /** Notes with no count, from a split exclusion and from a split election. */
  direct: number;
  directElect: number;
  directOverFlip: number;
  /** Notes from a flip of an exclusion draw, of an election draw and of a surplus draw, and at the cap. */
  byFlip: number;
  byElectFlip: number;
  bySurplusFlip: number;
  capped: number;
  /**
   * Draws passed over with no count: exclusions on 0 votes, elections whose order moves no vote; and surplus
   * flips between two Cubes that are not presets, each the same as an election flip.
   */
  zeroTies: number;
  quietElections: number;
  surplusAsElection: number;
  flips: number;
};

const noneSeen = (): Seen => ({
  nights: 0,
  excludeDraws: 0,
  electDraws: 0,
  presetSurplusDraws: 0,
  direct: 0,
  directElect: 0,
  directOverFlip: 0,
  byFlip: 0,
  byElectFlip: 0,
  bySurplusFlip: 0,
  capped: 0,
  zeroTies: 0,
  quietElections: 0,
  surplusAsElection: 0,
  flips: 0,
});

function checkNight(input: StageInput, label: string, seen: Seen): void {
  const r = stageFlight(input);
  if ('error' in r) return;
  const night = readNight(input);
  assert.ok(!('error' in night), `${label}: readNight refused what stageFlight took`);
  const count = r.count;
  if (count === null) return;
  seen.nights += 1;
  const args = argsOf(night);
  assert.equal(new Set(args.draws).size, args.draws.length, `${label}: draw numbers are distinct`);
  assert.deepEqual(countCubes(args), count, `${label}: the count's input`);
  const draws = drawsOf(args, count);
  const flips = flipsOf(args, count, label);
  const expected = expectedCountNotes(night, count, draws, flips);
  const got = r.notes.filter((n) => COUNT_NOTES.includes(n.code));
  assert.deepEqual(got, expected.notes, label);

  // The work (section 21): with alternatives off the staging counts once, then once per flip the check
  // tries, at most C, stopping at the first flip that changes the set. The notes are the same.
  const made = countsMade(input, label);
  assert.equal(made.counts, 1 + expected.counts, `${label}: counts made`);
  assert.ok(made.counts <= 1 + night.cubes.length, `${label}: ${made.counts} counts with ${night.cubes.length} Cubes`);
  assert.deepEqual(made.result.notes.filter((n) => COUNT_NOTES.includes(n.code)), got, `${label}: the same count notes with alternatives off`);

  // Property 23 as one sentence: with neither presets-took-lineup nor no-ballots, and the cap not reached,
  // the note comes exactly when some single flip changes the set.
  const other = got.some((n) => n.code !== 'lineup-by-draw');
  if (!other && !expected.capped) assert.equal(got.length > 0, flips.some((f) => f.changes), `${label}: a note exactly when a flip matters`);
  // A draw passed over with no count is safe only if no flip of it ever matters.
  for (const flip of flips) if (skipped(count, flip.draw) && !splits(count, flip.draw)) assert.ok(!flip.changes, `${label}: skipped flip of ${flip.cube}`);
  // A surplus flip between two Cubes that are not presets is passed over because the election that elected
  // the picked Cube drew the other one too, and that election's flip to it gives the same answer.
  for (const flip of flips) {
    if (!sameAsElectionFlip(count, flip)) continue;
    const twin = flips.find((f) => f.draw.kind === 'elect' && f.draw.pick === flip.draw.pick && f.cube === flip.cube);
    assert.ok(twin !== undefined && !skipped(count, twin.draw), `${label}: surplus flip of ${flip.cube} at stage ${flip.draw.stage + 1} has an election flip`);
    assert.equal(twin.changes, flip.changes, `${label}: surplus flip of ${flip.cube} at stage ${flip.draw.stage + 1} against its election flip`);
  }
  // A flip that puts a running Cube out, or elects one that does not run, always changes the set, so the
  // direct note is a case of the same rule.
  for (const flip of flips) {
    const runs = count.elected.includes(flip.cube);
    if (flip.draw.kind === 'exclude' ? runs : !runs) assert.ok(flip.changes, `${label}: flip of ${flip.cube} across the split`);
  }

  if (draws.some((d) => d.kind === 'exclude')) seen.excludeDraws += 1;
  if (draws.some((d) => d.kind === 'elect')) seen.electDraws += 1;
  if (flips.some((f) => f.draw.kind === 'surplus' && !sameAsElectionFlip(count, f))) seen.presetSurplusDraws += 1;
  if (!other && got.length > 0) {
    const split = draws.filter((d) => splits(count, d));
    if (split.length > 0) {
      if (split.some((d) => d.kind === 'exclude')) seen.direct += 1;
      if (split.some((d) => d.kind === 'elect')) seen.directElect += 1;
      // The direct note stands even where a draw that splits nothing would also have given one.
      if (flips.some((f) => f.changes && !splits(count, f.draw))) seen.directOverFlip += 1;
    } else if (expected.capped) seen.capped += 1;
    else {
      const kind = flips.find((f) => f.changes && !skipped(count, f.draw) && !sameAsElectionFlip(count, f))?.draw.kind;
      if (kind === 'elect') seen.byElectFlip += 1;
      else if (kind === 'surplus') seen.bySurplusFlip += 1;
      else seen.byFlip += 1;
    }
  }
  seen.zeroTies += draws.filter((d) => d.kind === 'exclude' && skipped(count, d)).length;
  seen.quietElections += draws.filter((d) => d.kind === 'elect' && skipped(count, d)).length;
  seen.surplusAsElection += flips.filter((f) => sameAsElectionFlip(count, f)).length;
  seen.flips += flips.length;
}

const report = (seen: Seen): string =>
  `${seen.nights} counted nights, ${seen.excludeDraws} with an exclusion draw, ${seen.electDraws} with an election draw and ${seen.presetSurplusDraws} with a surplus draw holding a preset; ` +
  `notes: ${seen.direct} direct from an exclusion and ${seen.directElect} from an election (${seen.directOverFlip} where a flip of another draw also matters), ` +
  `${seen.byFlip} by an exclusion flip, ${seen.byElectFlip} by an election flip, ${seen.bySurplusFlip} by a surplus flip, ${seen.capped} at the cap; ` +
  `${seen.flips} flips, ${seen.zeroTies} exclusions on 0 votes, ${seen.quietElections} elections whose order moves no vote, ${seen.surplusAsElection} surplus flips the same as an election flip`;

// ---------- property 23 ----------

test('property 23: on small nights the lineup-by-draw note comes exactly when one draw turned the other way changes the Cubes that run', (t) => {
  const seen = noneSeen();
  for (let seed = 1; seed <= SMALL_NIGHTS; seed += 1) checkNight(smallInput(seeded(2_300_000 + seed)), `small night, seed ${seed}`, seen);
  t.diagnostic(report(seen));
});

test('property 23: on tie-heavy nights too, with the cap of C counts and the skip of exclusions on 0 votes', (t) => {
  const seen = noneSeen();
  for (let seed = 1; seed <= TIE_NIGHTS; seed += 1) checkNight(tieInput(seeded(2_310_000 + seed)), `tie-heavy night, seed ${seed}`, seen);
  t.diagnostic(report(seen));
  // The nights must reach every branch of the rule, or the property says little.
  assert.ok(seen.byFlip >= 10 && seen.capped >= 2 && seen.direct >= 100 && seen.directOverFlip >= 1 && seen.zeroTies >= 100, report(seen));
});

test('property 23: on quota-heavy nights, where the draw orders elections and surpluses', (t) => {
  const seen = noneSeen();
  for (let seed = 1; seed <= QUOTA_NIGHTS; seed += 1) checkNight(quotaInput(seeded(2_320_000 + seed)), `quota-heavy night, seed ${seed}`, seen);
  t.diagnostic(report(seen));
  assert.ok(seen.electDraws >= 300 && seen.directElect >= 10 && seen.byElectFlip >= 20 && seen.quietElections >= 100, report(seen));
});

test('property 23: on quota-heavy nights with a preset among the level Cubes, where the draw orders its surplus', (t) => {
  const seen = noneSeen();
  for (let seed = 1; seed <= PRESET_NIGHTS; seed += 1) checkNight(quotaInput(seeded(2_330_000 + seed), true), `preset night, seed ${seed}`, seen);
  t.diagnostic(report(seen));
  assert.ok(seen.presetSurplusDraws >= 100 && seen.bySurplusFlip >= 20 && seen.surplusAsElection >= 20, report(seen));
});

// ---------- the check's work and its limit ----------

/** A player: ranking as letters, best first ('' ranks nothing, null sends no ballot), avoid as letters. */
const voter = (id: string, ranking: string | null, avoid = ''): FlightPlayer => ({
  id,
  name: id,
  ballot: ranking === null ? null : { ranking: ranking.split(''), avoid: avoid.split('') },
  priority: 0,
});
const voters = (prefix: string, count: number, ranking: string | null): FlightPlayer[] =>
  Array.from({ length: count }, (_, i) => voter(`${prefix}${i + 1}`, ranking));
const offer = (letters: string): StageInput['cubes'] => letters.split('').map((id) => ({ id, name: `Cube ${id}` }));

/** SS-4 of stage.test.ts: Bramble and Cinder tie on 1 vote, and the first to go out hands its vote on first. */
const ss4 = (seed: number, cubes = 'ABCD'): StageInput => ({
  seed,
  cubes: offer(cubes),
  players: [...voters('a', 3, 'A'), ...voters('d', 3, 'D'), voter('Bea', 'BD'), voter('Cal', 'CA')],
});

/** The cap night of stage.test.ts: Arcana on 3 votes, every other Cube on 1 until only Arcana is left. */
const capNight = (cubes: string): StageInput => ({
  seed: 3,
  cubes: offer(cubes),
  players: [...voters('a', 3, 'A'), ...cubes.slice(1).split('').map((id) => voter(`${id.toLowerCase()}1`, id))],
});

/** Two tables. A lock on Arcana, whose player sends no ballot, presets it; Drift and Lantern reach the quota, 6 votes. */
const quotaNight = (seed: number): StageInput => ({
  seed,
  cubes: offer('ADL'),
  players: [voter('n1', null), ...voters('d', 6, 'D'), ...voters('l', 6, 'L')],
  locks: [{ playerId: 'n1', cubeId: 'A' }],
});

/**
 * Three tables. Arcana and Cinder each have 5 first choices, over the quota of 14 / 3 votes, and level;
 * Arcana's move on to Bramble, Cinder's to Drift, and Bramble and Drift have 2 each. Both surpluses
 * move, so Bramble and Drift end level, and the earlier count favors whichever got its share first: the
 * Cube after the one the draw elected first. With `atQuota`, Bramble has 3 and Drift 1 instead and the
 * quota is 4: Arcana and Cinder move no surplus, so their order moves no vote.
 */
const surplusNight = (seed: number, atQuota = false): StageInput => ({
  seed,
  podCount: 3,
  cubes: offer('ABCD'),
  players: [...voters('a', atQuota ? 4 : 5, 'AB'), ...voters('c', atQuota ? 4 : 5, 'CD'), ...voters('b', atQuota ? 3 : 2, 'B'), ...voters('d', atQuota ? 1 : 2, 'D')],
});

/**
 * Three tables. A lock on Pine (P), whose player sends no ballot, presets it, and Ember (E) is elected:
 * both have 5 first choices, over the quota of 13 / 3 votes, and level. Pine's move on to Rook (R) and
 * Ember's to Sable (S), which have 1 each beside Tide's (T) 1. The draw picks whose surplus moves first,
 * and the Cube that gets its share first leads on the earlier count: Rook or Sable runs. No exclusion or
 * election draw holds Pine and Ember (the 2026-12-10 oracle review).
 */
const presetNight = (seed: number): StageInput => ({
  seed,
  podCount: 3,
  cubes: offer('EPRST'),
  players: [...voters('p', 5, 'PR'), ...voters('e', 5, 'ES'), voter('r1', 'R'), voter('s1', 'S'), voter('t1', 'T'), voter('n1', null)],
  locks: [{ playerId: 'n1', cubeId: 'P' }],
});

test('the draw check counts at most C more times, and stops at the first flip that changes the Cubes (section 21)', () => {
  // Each night with alternatives off: [label, input, counts made in all, lineup-by-draw Cubes or null].
  const nights: [string, StageInput, number, string | null][] = [
    ['SS-4 seed 1: the first flip elects Arcana in place of Drift', ss4(1), 2, 'CB'],
    ['SS-4 seed 2: the first flip elects Drift in place of Arcana', ss4(2), 2, 'BC'],
    ['four Cubes: 3 flips of the 4 allowed, none matters', capNight('ABCD'), 4, null],
    ['five Cubes: all 5 counts used, the third tie named', capNight('ABCDE'), 6, 'BD'],
    ['six Cubes: all 6 counts used inside the second tie, which is named', capNight('ABCDEF'), 7, 'BFDE'],
    ['SS-4 with five Cubes nobody ranks: their 0-vote ties take no count', ss4(1, 'ABCDEFGHI'), 2, 'CB'],
    ['a draw tie that holds the running Cube: noted with no check', { seed: 14, cubes: offer('AB'), players: [...voters('a', 2, 'A'), ...voters('b', 2, 'B')] }, 1, 'BA'],
    ['two Cubes at the quota for the last table, seed 0: noted with no check', quotaNight(0), 1, 'LD'],
    ['two Cubes at the quota for the last table, seed 7: noted with no check', quotaNight(7), 1, 'DL'],
    ['an election draw whose surplus order picks the last table, seed 0: one count', surplusNight(0), 2, 'AC'],
    ['an election draw whose surplus order picks the last table, seed 6: one count', surplusNight(6), 2, 'CA'],
    ['an election draw with no surplus after it: no count', surplusNight(0, true), 1, null],
    ['a surplus draw of a preset and an elected Cube, seed 0: one count', presetNight(0), 2, 'PE'],
    ['a surplus draw of a preset and an elected Cube, seed 1: one count', presetNight(1), 2, 'EP'],
    ['no draw tie: the count alone', { seed: 5, cubes: offer('AB'), players: [...voters('a', 3, 'A'), voter('b1', 'B')] }, 1, null],
    ['nobody ranks a Cube: no-ballots, no check', { seed: 11, cubes: offer('AB'), players: [...voters('n', 3, null), voter('m1', '')] }, 1, null],
    ['the presets fill every table: no check', { seed: 1, cubes: offer('ABC'), players: voters('n', 4, null), locks: [{ playerId: 'n1', cubeId: 'A' }] }, 1, null],
    ['a host lineup: no count at all', { ...ss4(1), lineup: ['A'] }, 0, null],
  ];
  for (const [label, input, counts, drawn] of nights) {
    const made = countsMade(input, label);
    assert.equal(made.counts, counts, `${label}: counts made`);
    const note = made.result.notes.find((n) => n.code === 'lineup-by-draw');
    assert.equal(note === undefined ? null : note.cubes.join(''), drawn, `${label}: lineup-by-draw`);
  }
});

test('the check turns one draw at a time, so two draws that pick the Cubes only together give no note (section 5)', () => {
  // One table, Cubes A to F. D, E and F tie on 1 vote at stage 1 and the draw puts them out in the order
  // F, E, D. Each order differs in where their three votes move on (D's to B, E's to A, F's to C), and
  // B, A and C then meet at 3 votes each, settled by the earlier count. The check turns one draw: D or E
  // out at stage 1, or D at stage 2, three orders that keep C running. Turning both draws runs B or A.
  const input: StageInput = {
    seed: 1926902681,
    podCount: 1,
    cubes: offer('ABCDEF'),
    players: [
      voter('p01', 'DBC'),
      voter('p02', 'C'),
      voter('p03', 'B'),
      voter('p04', 'AD', 'B'),
      voter('p05', 'B'),
      voter('p06', 'CF'),
      voter('p07', 'AC'),
      voter('p08', 'EA'),
      voter('p09', null),
      voter('p10', 'FC'),
      voter('p11', null),
      voter('p12', ''),
    ],
  };
  const r = stageFlight(input);
  assert.ok(!('error' in r) && r.count !== null);
  const steps = r.count.stages.map((st) => {
    const action = st.action;
    if (action.kind !== 'exclude') return actionKey(action);
    return `${actionKey(action)}${action.tie === null ? '' : ` (tie ${action.tie.cubes.join(', ')} by ${action.tie.by})`}`;
  });
  assert.deepEqual(steps, ['exclude F (tie D, E, F by draw)', 'exclude E (tie D, E by draw)', 'exclude D', 'exclude B (tie C, A, B by earlier-count)', 'exclude A', 'fill C']);
  assert.deepEqual(r.notes.map((n) => n.code), ['pod-large']);
  const night = readNight(input);
  assert.ok(!('error' in night));
  const args = argsOf(night);
  assert.ok(flipsOf(args, r.count, 'two draws').every((flip) => !flip.changes), 'no single flip changes the Cubes');
  // Every order of D, E and F, first out first, by draw numbers moved above every other Cube's.
  const top = Math.max(...args.draws);
  const runs = (order: string): string => {
    const draws = args.cubes.map((id, i) => (order.includes(id) ? top + order.length - order.indexOf(id) : args.draws[i]));
    const count = countCubes({ ...args, draws });
    assert.equal(count.excluded.filter((id) => order.includes(id)).join(''), order, `order ${order}`);
    return count.elected.join('');
  };
  assert.deepEqual(
    ['FED', 'DFE', 'EFD', 'FDE', 'DEF', 'EDF'].map((order) => `${order} ${runs(order)}`),
    // The draw's order, the three the check tries, then the two it does not, which run B and A.
    ['FED C', 'DFE C', 'EFD C', 'FDE C', 'DEF B', 'EDF A'],
  );
});

test('a draw between two Cubes at the quota for the last table is noted, and the Cube it leaves out lost the draw (section 5)', () => {
  // Drift and Lantern both reach the quota with one table left: the draw elects one, and nothing is
  // excluded. Each seed notes both, the one elected first, and the other's players miss it by the draw.
  const runs = [0, 7].map((seed) => {
    const r = stageFlight(quotaNight(seed));
    assert.ok(!('error' in r) && r.count !== null, `seed ${seed}`);
    assert.deepEqual(r.count.stages.map((st) => st.action.kind), ['preset', 'elect'], `seed ${seed}: stages`);
    const lineup = r.count.elected.join('');
    const out = lineup === 'AL' ? 'D' : 'L';
    assert.deepEqual(r.notes.filter((n) => COUNT_NOTES.includes(n.code)).map((n) => `${n.code} ${n.cubes.join('')}`), [`lineup-by-draw ${lineup[1]}${out}`], `seed ${seed}: count note`);
    const misses = r.rows.flatMap((row) => row.reason.misses.map((m) => `${m.cubeId} ${m.why} ${m.by}`));
    assert.deepEqual([...new Set(misses)], [`${out} not-running draw`], `seed ${seed}: misses`);
    assert.equal(r.lineupBy, 'vote', `seed ${seed}`);
    return lineup;
  });
  assert.deepEqual(runs, ['AL', 'AD']);
});
