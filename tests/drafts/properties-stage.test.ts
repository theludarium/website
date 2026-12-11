// Property tests for stage.ts, the staging step of the Cube drafts engine: ENGINE.md section 23,
// staging properties 1 to 17 and 22, on seeded random nights. Small nights have 1 to 6 Cubes and 2 to
// 40 players, big nights 3 to 8 Cubes and 12 to 80 players, and a few nights carry a host table count
// or lineup. Property 13 also runs S18, the fixed night where one mark moves the lineup. Every check
// names the seed of its night, and each extra draw comes from its own stream for that night.
// Spec: docs/drafts/ENGINE.md sections 5 to 10, 20 and 23.
// Run: node --test tests/drafts/properties-stage.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { avoidTableFor, lineupDeficits } from '../../src/lib/drafts/avoids.ts';
import { readNight } from '../../src/lib/drafts/night.ts';
import { hash32, seeded } from '../../src/lib/drafts/random.ts';
import { stageFlight } from '../../src/lib/drafts/stage.ts';
import type {
  CountStage,
  CountTie,
  CubeCount,
  CubeId,
  FlightPlayer,
  LineupBy,
  Night,
  NightPlayer,
  PlayerId,
  ReasonCode,
  SeatRow,
  SeededRandom,
  StageError,
  StageInput,
  StageOptions,
  StageResult,
} from '../../src/lib/drafts/types.ts';

// ---------- how many nights ----------

/**
 * Chosen to keep this file under 2 seconds: 300 small and 300 big nights, as in section 23, for
 * properties 1 to 17, each staged about ten more times across them. Property 22 stages each of its
 * nights about 25 more times, so it takes the first 150 small and 100 big.
 */
const SMALL_NIGHTS = 300;
const BIG_NIGHTS = 300;
const KEY_SMALL_NIGHTS = 150;
const KEY_BIG_NIGHTS = 100;

// ---------- helpers ----------

const MAX_SEED = 4_294_967_295;
const LETTERS = 'ABCDEFGH';

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A second generator for a night, one per use, so each property draws from its own stream. */
const extra = (label: string, use: string): SeededRandom => seeded(hash32(`${label}|${use}`));

function shuffle<T>(r: SeededRandom, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = r.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * A random night as ENGINE.md section 23 describes: about 1 in 12 players with no ballot, rankings of
 * random length, 0 to 2 marks on Cubes the player did not rank, priority 1 to 3 for about 1 in 5, a
 * lock in about 1 in 5 nights, a featured seat in about 1 in 10. About 1 night in 12 also has a host
 * table count and 1 in 12 a host lineup; some of these are refused.
 */
function randomInput(r: SeededRandom, big: boolean): StageInput {
  const cubeCount = big ? r.int(3, 8) : r.int(1, 6);
  const ids = LETTERS.slice(0, cubeCount).split('');
  const count = big ? r.int(12, 80) : r.int(2, 40);
  const players: FlightPlayer[] = [];
  for (let i = 1; i <= count; i += 1) {
    const id = `p${i}`;
    if (r.int(1, 12) === 1) {
      players.push({ id, name: id, ballot: null, priority: 0 });
      continue;
    }
    const order = shuffle(r, ids);
    const ranking = order.slice(0, r.int(0, cubeCount));
    const rest = order.slice(ranking.length);
    const avoid = rest.slice(0, r.int(0, Math.min(2, rest.length)));
    players.push({ id, name: id, ballot: { ranking, avoid }, priority: r.int(1, 5) === 1 ? r.int(1, 3) : 0 });
  }
  const input: StageInput = { seed: r.int(0, MAX_SEED), cubes: ids.map((id) => ({ id, name: `Cube ${id}` })), players: shuffle(r, players) };
  if (r.int(1, 5) === 1) input.locks = [{ playerId: r.pick(players).id, cubeId: r.pick(ids) }];
  if (r.int(1, 10) === 1) input.featured = { playerId: r.pick(players).id, cubeId: r.pick(ids) };
  const host = r.int(1, 12);
  if (host === 1) input.podCount = r.int(1, Math.min(4, cubeCount));
  if (host === 2) input.lineup = shuffle(r, ids).slice(0, r.int(1, Math.min(4, cubeCount)));
  return input;
}

type Outcome = StageResult | StageError | { threw: string };
type Case = { label: string; input: StageInput; before: StageInput; outcome: Outcome };
type Staged = { label: string; input: StageInput; r: StageResult; night: Night };

/** Stages each random night once, keeping a copy of its input and anything it threw. */
function makeCases(count: number, big: boolean): Case[] {
  const cases: Case[] = [];
  for (let seed = 1; seed <= count; seed += 1) {
    const label = `${big ? 'big' : 'small'} night, seed ${seed}`;
    const input = randomInput(seeded((big ? 1_000_000 : 0) + seed), big);
    const before = structuredClone(input);
    let outcome: Outcome;
    try {
      outcome = stageFlight(input);
    } catch (error) {
      outcome = { threw: String(error) };
    }
    cases.push({ label, input, before, outcome });
  }
  return cases;
}

/** The nights stageFlight accepted, with the night readNight makes of them. Narrowed here, outside the asserting loops. */
function acceptedOf(cases: readonly Case[]): Staged[] {
  const out: Staged[] = [];
  for (const c of cases) {
    const r = c.outcome;
    if ('threw' in r || 'error' in r) continue;
    const night = readNight(c.input);
    if ('error' in night) continue;
    out.push({ label: c.label, input: c.input, r, night });
  }
  return out;
}

/** stageFlight's result, or null when it refuses. */
function tryStage(input: StageInput, options: StageOptions = {}): StageResult | null {
  const r = stageFlight(input, options);
  return 'error' in r ? null : r;
}

/** stageFlight on an input it must accept. */
function stage(input: StageInput, label: string, options: StageOptions = {}): StageResult {
  const r = stageFlight(input, options);
  assert.ok(!('error' in r), `${label}: refused with ${JSON.stringify(r)}`);
  return r;
}

const cubesOf = (r: StageResult): string => r.seating.tables.map((t) => t.cubeId).join(',');

function rowOf(r: StageResult, id: PlayerId, label: string): SeatRow {
  const row = r.rows.find((x) => x.playerId === id);
  assert.ok(row, `${label}: no row for ${id}`);
  return row;
}

function playersById(night: Night): Map<PlayerId, NightPlayer> {
  return new Map(night.players.map((p): [PlayerId, NightPlayer] => [p.id, p]));
}

function nightPlayer(players: ReadonlyMap<PlayerId, NightPlayer>, id: PlayerId, label: string): NightPlayer {
  const p = players.get(id);
  assert.ok(p, `${label}: ${id} is not in the night`);
  return p;
}

const smallCases = makeCases(SMALL_NIGHTS, false);
const bigCases = makeCases(BIG_NIGHTS, true);
const cases = [...smallCases, ...bigCases];
const small = acceptedOf(smallCases);
const big = acceptedOf(bigCases);
const staged = [...small, ...big];

// ---------- properties 1 to 5: no harm, determinism, input order, noise ----------

test('property 1: staging never throws and never changes its input', (t) => {
  for (const c of cases) {
    assert.ok(!('threw' in c.outcome), `${c.label}: threw ${JSON.stringify(c.outcome)}`);
    assert.deepEqual(c.input, c.before, c.label);
  }
  const refused = cases.length - staged.length;
  t.diagnostic(`${cases.length} random nights: ${small.length} small and ${big.length} big staged, ${refused} refused`);
  assert.ok(staged.length >= 0.9 * cases.length, 'most random nights should stage');
});

test('property 2: the same input gives the same result', () => {
  for (const { label, input, r } of staged) assert.deepEqual(stageFlight(input), r, label);
});

test('property 3: any order of players gives the same result', () => {
  for (const { label, input, r } of staged) {
    const players = shuffle(extra(label, 'players'), input.players);
    assert.deepEqual(stageFlight({ ...input, players }), r, label);
  }
});

/** What property 4 compares: seats, rows, totals, alternatives, notes and the count outcome. */
function offerFree(r: StageResult): unknown {
  const outcome = r.count === null ? null : { elected: r.count.elected, excluded: r.count.excluded, runnersUp: r.count.runnersUp };
  return { seating: r.seating, rows: r.rows, totals: r.totals, alternatives: r.alternatives, notes: r.notes, outcome };
}

test('property 4: with no locks and no featured seat, any order of the offer gives the same staging', () => {
  let checked = 0;
  for (const { label, input, r } of staged) {
    if ((input.locks ?? []).length > 0 || (input.featured ?? null) !== null) continue;
    const cubes = shuffle(extra(label, 'cubes'), input.cubes);
    const again = stage({ ...input, cubes }, label);
    assert.deepEqual(offerFree(again), offerFree(r), label);
    // Tallies list the Cubes in offer order, so they follow it.
    const sorted = (x: StageResult) => [...x.tallies].sort((a, b) => byText(a.cubeId, b.cubeId));
    assert.deepEqual(sorted(again), sorted(r), `${label}: tallies`);
    checked += 1;
  }
  assert.ok(checked > staged.length / 2, `only ${checked} nights had no locks and no featured seat`);
});

/** An id list with Cubes not on offer and repeats mixed in. Repeats come after the first mention, so cleaning keeps the order. */
function withNoise(r: SeededRandom, list: readonly CubeId[]): CubeId[] {
  const out = [...list];
  if (r.int(1, 3) === 1) out.splice(r.int(0, out.length), 0, 'Q');
  if (r.int(1, 4) === 1) out.splice(r.int(0, out.length), 0, 'not a Cube');
  if (list.length > 0 && r.int(1, 2) === 1) {
    const id = r.pick(list);
    out.splice(r.int(out.indexOf(id) + 1, out.length), 0, id);
  }
  return out;
}

/** A priority that cleans to the same whole number from 0 to 3. */
function noisyPriority(r: SeededRandom, priority: number): number {
  if (priority === 0) return r.pick([0, -2, 0.4, Number.NaN, Number.NEGATIVE_INFINITY]);
  if (priority === 3) return r.pick([3, 7, 3.9]);
  return priority + 0.5;
}

function noisy(r: SeededRandom, input: StageInput): StageInput {
  const players = input.players.map((p) => ({
    ...p,
    priority: noisyPriority(r, p.priority),
    ballot: p.ballot === null ? null : { ranking: withNoise(r, p.ballot.ranking), avoid: withNoise(r, p.ballot.avoid) },
  }));
  return { ...input, players };
}

test('property 5: ballot noise changes nothing', () => {
  for (const { label, input, r } of staged) {
    const changed = noisy(extra(label, 'noise'), input);
    const before = structuredClone(changed);
    assert.deepEqual(stageFlight(changed), r, label);
    assert.deepEqual(changed, before, `${label}: the noisy input was changed`);
  }
});

// ---------- properties 6 to 11: the shape of a staging ----------

test('property 6: every player sits once, and rows match the seating in table and seat order', () => {
  for (const { label, input, r } of staged) {
    const seatOf = new Map<PlayerId, string>();
    r.seating.tables.forEach((table, t) => {
      assert.equal(table.table, t + 1, `${label}: table numbers`);
      table.seats.forEach((id, s) => {
        assert.ok(!seatOf.has(id), `${label}: ${id} sits twice`);
        seatOf.set(id, `${table.table} ${s + 1} ${table.cubeId}`);
      });
    });
    assert.equal(seatOf.size, input.players.length, `${label}: everyone seated`);
    assert.deepEqual(r.seating.unseated, [], label);
    assert.equal(r.rows.length, input.players.length, `${label}: one row each`);
    r.rows.forEach((row, i) => {
      assert.equal(`${row.table} ${row.seat} ${row.cubeId}`, seatOf.get(row.playerId), `${label}: ${row.playerId}`);
      const prev = r.rows[i - 1];
      if (prev !== undefined) assert.ok(prev.table < row.table || (prev.table === row.table && prev.seat < row.seat), `${label}: row order`);
    });
  }
});

test('property 7: table sizes equal plan.sizes, inside the bounds with 2 or more tables', () => {
  for (const { label, input, r } of staged) {
    const sizes = r.seating.tables.map((t) => t.seats.length);
    assert.deepEqual(sizes, r.plan.sizes, label);
    assert.equal(r.plan.planned.length, r.plan.tables, label);
    assert.equal(
      sizes.reduce((sum, size) => sum + size, 0),
      input.players.length,
      label,
    );
    if (r.plan.tables > 1) for (const size of sizes) assert.ok(size >= r.plan.lo && size <= r.plan.hi, `${label}: size ${size}`);
  }
});

test('property 8: the tables have k different Cubes on offer', () => {
  for (const { label, r, night } of staged) {
    const running = r.seating.tables.map((t) => t.cubeId);
    assert.equal(running.length, night.k, label);
    assert.equal(r.plan.tables, night.k, label);
    assert.equal(new Set(running).size, night.k, label);
    for (const id of running) assert.ok(night.cubes.includes(id), `${label}: ${id}`);
  }
});

test('property 9: every lock is kept, and the featured player is at table 1, seat 1, with the featured Cube', () => {
  for (const { label, input, r } of staged) {
    for (const lock of input.locks ?? []) assert.equal(rowOf(r, lock.playerId, label).cubeId, lock.cubeId, `${label}: ${lock.playerId}`);
    const featured = input.featured ?? null;
    if (featured === null) continue;
    const row = rowOf(r, featured.playerId, label);
    assert.deepEqual([row.table, row.seat, row.cubeId], [1, 1, featured.cubeId], label);
  }
});

test('property 10: carry is 0 to 3 and follows section 9; a long shot earns nothing', (t) => {
  let kept = 0;
  let moved = 0;
  for (const { label, input, r, night } of staged) {
    const players = playersById(night);
    const running = r.seating.tables.map((table) => table.cubeId);
    for (const row of r.rows) {
      const p = nightPlayer(players, row.playerId, label);
      const raised = Math.min(3, p.priority + 1);
      const best = p.ranking.find((id) => running.includes(id));
      const want = p.avoid.includes(row.cubeId) ? raised : best === undefined ? p.priority : best === row.cubeId ? 0 : raised;
      assert.ok(row.carry >= 0 && row.carry <= 3, `${label}: ${p.id} carry ${row.carry}`);
      assert.equal(row.carry, want, `${label}: ${p.id}`);
    }
    // A Cube that does not run, which the player neither ranked nor marked, goes to the top of one ranking.
    const draw = extra(label, 'long shot');
    const voters = input.players.filter((p) => p.ballot !== null);
    if (voters.length === 0) continue;
    const who = draw.pick(voters);
    const ballot = who.ballot;
    if (ballot === null) continue;
    const shots = input.cubes.map((c) => c.id).filter((id) => !running.includes(id) && !ballot.ranking.includes(id) && !ballot.avoid.includes(id));
    if (shots.length === 0) continue;
    const shot = draw.pick(shots);
    const longShot = { ranking: [shot, ...ballot.ranking], avoid: [...ballot.avoid] };
    const after = tryStage({ ...input, players: input.players.map((p) => (p.id === who.id ? { ...p, ballot: longShot } : p)) });
    if (after === null) continue;
    const was = rowOf(r, who.id, label);
    const now = rowOf(after, who.id, label);
    if (cubesOf(after) !== cubesOf(r) || now.cubeId !== was.cubeId) {
      moved += 1;
      continue;
    }
    kept += 1;
    assert.equal(now.carry, was.carry, `${label}: ${who.id} ranked ${shot} first`);
  }
  t.diagnostic(`long shots: ${kept} kept the lineup and the player's Cube, ${moved} did not`);
  assert.ok(kept > 0, 'no long shot was checked');
});

test('property 11: avoided seats are the fewest these Cubes allow, and match the rows', () => {
  for (const { label, r, night } of staged) {
    const players = playersById(night);
    for (const row of r.rows) assert.equal(row.avoided, nightPlayer(players, row.playerId, label).avoid.includes(row.cubeId), `${label}: ${row.playerId}`);
    assert.equal(r.totals.avoided, r.totals.fewestAvoided, label);
    assert.equal(r.totals.avoided, r.rows.filter((row) => row.avoided).length, label);
  }
});

// ---------- property 12: alternatives ----------

/** M: the smallest fewestAvoided over every lineup of k Cubes that holds the presets. */
function smallestFewest(night: Night): number {
  let presetMask = 0;
  for (const id of night.presets) presetMask |= 1 << night.cubes.indexOf(id);
  let fewest = Infinity;
  for (const deficit of lineupDeficits(avoidTableFor(night), night.k, presetMask, night.lo, night.hi)) fewest = Math.min(fewest, deficit.fewest);
  return fewest;
}

test('property 12: the fewer-avoids alternative appears exactly when avoided seats pass M, priced true', (t) => {
  let fewerNights = 0;
  let priced = 0;
  for (const { label, input, r, night } of staged) {
    const fewerNotes = r.notes.filter((n) => n.code === 'fewer-avoids-lineup');
    // Alternatives off: the same staging, with no alternative and no fewer-avoids note.
    const off = stageFlight(input, { alternatives: false });
    assert.deepEqual(off, { ...r, alternatives: [], notes: r.notes.filter((n) => n.code !== 'fewer-avoids-lineup') }, `${label}: alternatives off`);
    const sets = r.alternatives.map((option) => [...option.lineup].sort(byText).join());
    assert.equal(new Set(sets).size, sets.length, `${label}: two alternatives share a set of Cubes`);
    // Switching to an alternative gives exactly its price, with no alternative and no fewer-avoids note.
    for (const option of r.alternatives) {
      const switched = stage({ ...input, lineup: option.lineup }, `${label} ${option.kind}`);
      const { first, avoided, unranked } = switched.totals;
      assert.deepEqual({ first, avoided, unranked }, option.price, `${label}: ${option.kind} price`);
      assert.deepEqual(switched.alternatives, [], `${label}: ${option.kind} switched, no alternatives`);
      assert.ok(!switched.notes.some((n) => n.code === 'fewer-avoids-lineup'), `${label}: ${option.kind} switched, no fewer-avoids note`);
      priced += 1;
    }
    if (night.hostLineup !== null) {
      assert.deepEqual(r.alternatives, [], `${label}: host lineup`);
      assert.deepEqual(fewerNotes, [], `${label}: host lineup`);
      continue;
    }
    const m = smallestFewest(night);
    if (night.k === night.cubes.length) assert.equal(r.totals.avoided, m, `${label}: every Cube runs`);
    const fewer = r.alternatives.filter((option) => option.kind === 'fewer-avoids');
    assert.equal(fewer.length, r.totals.avoided > m ? 1 : 0, `${label}: avoided ${r.totals.avoided}, M ${m}`);
    assert.equal(fewerNotes.length, fewer.length, `${label}: the note comes with the alternative`);
    const option = fewer[0];
    const fewerNote = fewerNotes[0];
    if (option === undefined || fewerNote === undefined) continue;
    fewerNights += 1;
    assert.equal(r.alternatives[0], option, `${label}: fewer-avoids comes first`);
    assert.equal(option.price.avoided, m, `${label}: price`);
    assert.equal(option.lineup.length, night.k, label);
    assert.equal(new Set(option.lineup).size, night.k, label);
    for (const id of night.presets) assert.ok(option.lineup.includes(id), `${label}: preset ${id}`);
    if (night.featured !== null) assert.equal(option.lineup[0], night.featured.cubeId, `${label}: featured first`);
    const running = r.seating.tables.map((table) => table.cubeId);
    const added = option.lineup.filter((id) => !running.includes(id));
    const dropped = running.filter((id) => !option.lineup.includes(id));
    assert.deepEqual([option.in, option.out], [added, dropped], `${label}: in and out`);
    assert.equal(fewerNote.hostOnly, true, label);
    assert.deepEqual(fewerNote.players, [], label);
    // The added Cubes in the alternative's lineup order, which is the second count's (its featured Cube is never added).
    assert.deepEqual(fewerNote.cubes.slice(0, added.length), option.in, `${label}: note Cubes added`);
    assert.deepEqual(fewerNote.cubes.slice(added.length), dropped, `${label}: note Cubes dropped`);
    assert.deepEqual(fewerNote.counts, [added.length, r.totals.avoided, m, r.totals.first, option.price.first], `${label}: note counts`);
  }
  t.diagnostic(`fewer-avoids on ${fewerNights} nights; ${priced} alternatives priced by switching`);
  assert.ok(fewerNights > 0, 'no random night had a fewer-avoids alternative');
});

// ---------- property 13: marks move the lineup only through a stage that marks decided ----------

/** A count stage as text for comparing two counts. A tie note's Cubes are sorted: their order is for display only. */
function stageKey(stage: CountStage): string {
  const action = stage.action;
  const shown = action.kind === 'exclude' && action.tie !== null ? { ...action, tie: { by: action.tie.by, cubes: [...action.tie.cubes].sort(byText) } } : action;
  return JSON.stringify([stage.totals, stage.exhausted, shown]);
}

/** The first stage where two counts differ, or -1 when they never do. */
function firstDifference(a: readonly CountStage[], b: readonly CountStage[]): number {
  const length = Math.max(a.length, b.length);
  for (let s = 0; s < length; s += 1) if (s >= a.length || s >= b.length || stageKey(a[s]) !== stageKey(b[s])) return s;
  return -1;
}

const votesAt = (stage: CountStage, id: CubeId): number | null => stage.totals.find((v) => v.cubeId === id)?.votes ?? null;

/**
 * The pairs of Cubes that stage s picked between by avoid marks: the action picked the first over the
 * second (an exclusion over another hopeful Cube, an election over another Cube at the quota, a surplus
 * over another elected Cube over the quota whose surplus has not moved, or the order of a fill), the
 * two were level on votes at s and every stage before, and their marks differ.
 */
function decidedByMarks(count: CubeCount, marks: ReadonlyMap<CubeId, number>, s: number): [CubeId, CubeId][] {
  const stages = count.stages;
  const level = (x: CubeId, y: CubeId): boolean => {
    for (let u = 0; u <= s; u += 1) {
      const votes = votesAt(stages[u], x);
      if (votes === null || votes !== votesAt(stages[u], y)) return false;
    }
    return true;
  };
  const pairs = (x: CubeId, others: readonly CubeId[]): [CubeId, CubeId][] =>
    others.filter((y) => y !== x && marks.get(x) !== marks.get(y) && level(x, y)).map((y): [CubeId, CubeId] => [x, y]);
  // Replay the stages before s: which Cubes were elected and whose surplus had moved.
  const elected = new Set<CubeId>();
  const moved = new Set<CubeId>();
  for (let u = 0; u < s; u += 1) {
    const action = stages[u].action;
    if (action.kind === 'preset' || action.kind === 'fill') for (const id of action.cubes) elected.add(id);
    if (action.kind === 'elect') elected.add(action.cube);
    if (action.kind === 'surplus') moved.add(action.cube);
  }
  const stage = stages[s];
  const votes = (id: CubeId): number => votesAt(stage, id) ?? 0;
  const hopeful = stage.totals.map((v) => v.cubeId).filter((id) => !elected.has(id));
  const action = stage.action;
  switch (action.kind) {
    case 'preset':
      return [];
    case 'exclude':
      return pairs(action.cube, hopeful);
    case 'elect':
      return pairs(
        action.cube,
        hopeful.filter((id) => votes(id) >= count.quota && votes(id) > 0),
      );
    case 'surplus':
      return pairs(
        action.cube,
        [...elected].filter((id) => !moved.has(id) && votes(id) > count.quota),
      );
    case 'fill':
      return action.cubes.flatMap((x) => pairs(x, action.cubes));
  }
}

const marksOf = (r: StageResult): Map<CubeId, number> => new Map(r.tallies.map((t): [CubeId, number] => [t.cubeId, t.avoids]));

/**
 * Property 13 for two stagings whose inputs differ only in one ballot's marks. Where the counts first
 * differ, that stage is decided by marks in one of them, between two Cubes at least one of which had
 * its marks changed. With no difference, the Cubes at the tables stay the same. Null when it holds.
 */
function marksOnlyThroughTies(before: StageResult, after: StageResult): string | null {
  const marksBefore = marksOf(before);
  const marksAfter = marksOf(after);
  const changed = new Set([...marksBefore.keys()].filter((id) => marksBefore.get(id) !== marksAfter.get(id)));
  const first = firstDifference(before.count?.stages ?? [], after.count?.stages ?? []);
  if (first < 0) return cubesOf(before) === cubesOf(after) ? null : `the counts agree, but the Cubes moved from ${cubesOf(before)} to ${cubesOf(after)}`;
  const explains = (r: StageResult, marks: ReadonlyMap<CubeId, number>): boolean =>
    r.count !== null && first < r.count.stages.length && decidedByMarks(r.count, marks, first).some(([x, y]) => changed.has(x) || changed.has(y));
  if (explains(before, marksBefore) || explains(after, marksAfter)) return null;
  return `the counts first differ at stage ${first + 1}, and marks on a changed Cube did not decide it`;
}

test("property 13: changing one ballot's marks moves the lineup only through a stage that marks decided", (t) => {
  let differ = 0;
  let moved = 0;
  for (const { label, input, r } of staged) {
    const draw = extra(label, 'marks');
    const voters = input.players.filter((p) => p.ballot !== null);
    if (voters.length === 0) continue;
    const who = draw.pick(voters);
    const ballot = who.ballot;
    if (ballot === null) continue;
    // New marks on any Cubes the ballot does not rank, so the cleaned ranking stays the same.
    const unranked = shuffle(
      draw,
      input.cubes.map((c) => c.id).filter((id) => !ballot.ranking.includes(id)),
    );
    const avoid = unranked.slice(0, draw.int(0, Math.min(2, unranked.length)));
    const after = stage({ ...input, players: input.players.map((p) => (p.id === who.id ? { ...p, ballot: { ranking: [...ballot.ranking], avoid } } : p)) }, label);
    assert.equal(marksOnlyThroughTies(r, after), null, `${label}: ${who.id} marks ${avoid.join(', ') || 'nothing'}`);
    if (firstDifference(r.count?.stages ?? [], after.count?.stages ?? []) >= 0) differ += 1;
    if (cubesOf(r) !== cubesOf(after)) moved += 1;
  }
  t.diagnostic(`one ballot's marks changed: the counts differed on ${differ} nights and the lineup moved on ${moved}`);
});

/** S18's thirty players (ENGINE.md section 22.1): id, ranking, marks, priority. */
const S18_BALLOTS: [PlayerId, string | null, string, number][] = [
  ['p01', 'F>D>B', 'E', 0],
  ['p02', 'D>B>F', 'E', 0],
  ['p03', 'C', 'FB', 0],
  ['p04', 'D>C>F', '', 1],
  ['p05', null, '', 0],
  ['p06', 'A>B>E>F', '', 0],
  ['p07', 'D>C>F>B>A>E', '', 0],
  ['p08', 'A>E>D>B>C', 'F', 0],
  ['p09', '', 'B', 0],
  ['p10', 'C>D>A>F>E', 'B', 0],
  ['p11', null, '', 0],
  ['p12', 'B>D>E', 'CF', 3],
  ['p13', 'D', 'FE', 0],
  ['p14', null, '', 0],
  ['p15', 'C>E', 'AB', 3],
  ['p16', 'D>F>B>A>E>C', '', 0],
  ['p17', 'A>E>B>D>C', '', 0],
  ['p18', 'E>D', '', 0],
  ['p19', '', '', 0],
  ['p20', 'F>B', 'EA', 0],
  ['p21', 'C>D>B>A>E', 'F', 0],
  ['p22', 'A>E>B', 'FD', 0],
  ['p23', 'C>B>F', 'E', 0],
  ['p24', '', 'D', 3],
  ['p25', 'F>A>B>D>E>C', '', 0],
  ['p26', 'B>A', '', 3],
  ['p27', 'E>C', 'FB', 0],
  ['p28', 'B', 'D', 0],
  ['p29', 'A>F>C>D>E', '', 0],
  ['p30', '', 'C', 0],
];

function s18(changeP24: boolean): StageInput {
  const players = S18_BALLOTS.map(([id, ranking, avoid, priority]): FlightPlayer => {
    const marks = changeP24 && id === 'p24' ? '' : avoid;
    const ballot = ranking === null ? null : { ranking: ranking === '' ? [] : ranking.split('>'), avoid: marks.split('') };
    return { id, name: id, ballot, priority };
  });
  return { seed: 1657622685, cubes: 'ABCDEF'.split('').map((id) => ({ id, name: `Cube ${id}` })), players };
}

test('property 13 on S18: the lineup moves through an election order that marks decided, with no avoids tie note', () => {
  const r = stage(s18(false), 'S18');
  const after = stage(s18(true), 'S18 changed');
  assert.deepEqual([cubesOf(r), cubesOf(after)], ['C,D,A,B', 'D,C,A,F']);
  assert.ok(r.count !== null && after.count !== null);
  // The counts first differ at stage 2, which the first count decided by marks between C and D.
  assert.equal(firstDifference(r.count.stages, after.count.stages), 1);
  assert.deepEqual(decidedByMarks(r.count, marksOf(r), 1), [['C', 'D']]);
  assert.deepEqual(decidedByMarks(after.count, marksOf(after), 1), []);
  assert.equal(marksOnlyThroughTies(r, after), null);
  for (const count of [r.count, after.count]) {
    for (const step of count.stages) assert.ok(step.action.kind !== 'exclude' || step.action.tie?.by !== 'avoids', JSON.stringify(step));
  }
});

// ---------- properties 14 to 17 ----------

test('property 14: no two unlocked players at different Cubes would both rather trade', () => {
  for (const { label, r, night } of staged) {
    const players = playersById(night);
    const score = (p: NightPlayer, cubeId: CubeId): number => {
      if (p.avoid.includes(cubeId)) return 1000;
      const i = p.ranking.indexOf(cubeId);
      return i >= 0 ? i + 1 : 100;
    };
    const free = r.rows.map((row) => ({ row, p: nightPlayer(players, row.playerId, label) })).filter(({ p }) => p.lock === null);
    for (let i = 0; i < free.length; i += 1) {
      const x = free[i];
      for (let j = i + 1; j < free.length; j += 1) {
        const y = free[j];
        if (x.row.cubeId === y.row.cubeId) continue;
        const both = score(x.p, y.row.cubeId) < score(x.p, x.row.cubeId) && score(y.p, x.row.cubeId) < score(y.p, y.row.cubeId);
        if (both) assert.fail(`${label}: ${x.p.id} and ${y.p.id} would both rather trade`);
      }
    }
  }
});

test('property 15: one more player with no ballot never reorders the others at a Cube that runs in both', () => {
  for (const { label, input, r } of staged) {
    const more = tryStage({ ...input, players: [...input.players, { id: 'zz', name: 'zz', ballot: null, priority: 0 }] });
    if (more === null) continue;
    for (const table of more.seating.tables) {
      const was = r.seating.tables.find((t) => t.cubeId === table.cubeId);
      if (was === undefined) continue;
      const now = table.seats.filter((id) => was.seats.includes(id));
      const then = was.seats.filter((id) => table.seats.includes(id));
      assert.deepEqual(now, then, `${label}: ${table.cubeId}`);
    }
  }
});

test('property 16: the rank groups of the totals add up to the players', () => {
  for (const { label, input, r } of staged) {
    const { first, second, third, unranked, noRanking, noBallot } = r.totals;
    assert.equal(first + second + third + unranked + noRanking + noBallot, input.players.length, label);
    assert.equal(r.totals.players, input.players.length, label);
    assert.equal(r.totals.tables, r.plan.tables, label);
  }
});

/** The code a row should carry, first match wins (ENGINE.md section 10). */
function expectedCode(night: Night, p: NightPlayer, row: SeatRow, running: readonly CubeId[]): ReasonCode {
  if (night.featured !== null && night.featured.playerId === p.id) return 'featured';
  if (p.lock !== null) return 'locked';
  if (p.avoid.includes(row.cubeId)) return running.every((id) => p.avoid.includes(id)) ? 'avoids-all-running' : 'forced-avoid';
  if (!p.hasBallot) return 'no-ballot';
  if (p.ranking.length === 0) return 'no-ranking';
  if (row.rank === 1) return 'first-choice';
  return row.rank > 1 ? 'later-choice' : 'unranked';
}

/** lineupBy as section 10 defines it, read from the count and the tables. */
function expectedLineupBy(r: StageResult): LineupBy {
  const count = r.count;
  if (count === null || (count.stages.length === 1 && count.stages[0].action.kind === 'preset')) return 'host';
  if (count.valid === 0) return 'no-ballots';
  let tie: CountTie | null = null;
  for (const step of count.stages) if (step.action.kind === 'exclude') tie = step.action.tie;
  const running = r.seating.tables.map((table) => table.cubeId);
  if (running.length === 1 && tie !== null && tie.by !== 'earlier-count' && tie.cubes.includes(running[0])) return 'tie';
  return 'vote';
}

test('property 17: reason codes and misses agree with the rows, and lineupBy follows its rule', (t) => {
  const seen: Record<string, number> = {};
  for (const { label, r, night } of staged) {
    const players = playersById(night);
    const running = r.seating.tables.map((table) => table.cubeId);
    for (const row of r.rows) {
      const p = nightPlayer(players, row.playerId, label);
      const where = `${label}: ${p.id}`;
      const { code, rank, ranked, misses, line } = row.reason;
      assert.equal(code, expectedCode(night, p, row, running), where);
      assert.equal(rank, row.rank, where);
      assert.equal(row.rank, p.ranking.indexOf(row.cubeId) + 1, where);
      assert.equal(ranked, p.ranking.length, where);
      if (code === 'first-choice') assert.equal(row.rank, 1, where);
      if (code === 'later-choice') assert.ok(row.rank >= 2, where);
      if (code === 'unranked' || code === 'no-ranking' || code === 'no-ballot') assert.equal(row.rank, 0, where);
      const onMarked = code !== 'featured' && code !== 'locked' && row.avoided;
      assert.equal(code === 'forced-avoid' || code === 'avoids-all-running', onMarked, where);
      assert.equal(line !== null, code === 'forced-avoid', where);
      // Misses: every ranked Cube above the seat, best first; none for featured and locked players.
      const above = code === 'featured' || code === 'locked' ? [] : p.ranking.slice(0, row.rank > 0 ? row.rank - 1 : p.ranking.length);
      assert.deepEqual(
        misses.map((m) => m.cubeId),
        above,
        where,
      );
      for (const m of misses) {
        assert.equal(m.rank, p.ranking.indexOf(m.cubeId) + 1, where);
        assert.equal(m.why === 'not-running', !running.includes(m.cubeId), where);
        const rest = [m.by, m.lostTo, m.wanted, m.open];
        if (m.why === 'held') assert.deepEqual(rest, [null, null, null, null], where);
        if (m.why === 'full') assert.ok(m.by === null && m.lostTo !== null && m.wanted !== null && m.open !== null, where);
        if (m.why === 'not-running') assert.ok(m.by !== null && m.lostTo === null && m.wanted === null && m.open === null, where);
      }
    }
    assert.equal(r.lineupBy, expectedLineupBy(r), label);
    seen[r.lineupBy] = (seen[r.lineupBy] ?? 0) + 1;
  }
  t.diagnostic(`lineupBy: ${JSON.stringify(seen)}`);
});

// ---------- property 22: the input key ----------

/** The cleaned night as text with the names left out. Two inputs clean to the same night exactly when these match. */
function nightText(input: StageInput): string | null {
  const night = readNight(input);
  if ('error' in night) return null;
  return JSON.stringify([
    night.seed,
    night.cubes,
    night.players.map((p) => [p.id, p.hasBallot, p.ranking, p.avoid, p.setAside, p.priority, p.draw, p.lock]),
    night.n,
    night.featured,
    night.presets,
    night.hostLineup,
    night.k,
    night.rule,
    night.lo,
    night.hi,
    night.planned,
    night.notes,
  ]);
}

type Variant = { what: string; input: StageInput };

const replacePlayer = (input: StageInput, id: PlayerId, next: FlightPlayer): StageInput => ({
  ...input,
  players: input.players.map((p) => (p.id === id ? next : p)),
});

/** Changes that clean away, so the key stays the same. */
function sameKeyVariants(draw: SeededRandom, input: StageInput, r: StageResult): Variant[] {
  const out: Variant[] = [
    { what: 'players reordered', input: { ...input, players: shuffle(draw, input.players) } },
    {
      what: 'other names',
      input: {
        ...input,
        cubes: input.cubes.map((c) => ({ ...c, name: `Other ${c.id}` })),
        players: input.players.map((p) => ({ ...p, name: `Name of ${p.id}` })),
      },
    },
    { what: 'ballot noise', input: noisy(draw, input) },
  ];
  const locks = input.locks ?? [];
  if (locks.length > 0) out.push({ what: 'a lock listed twice', input: { ...input, locks: [...locks, ...locks] } });
  const featured = input.featured ?? null;
  if (featured !== null) out.push({ what: 'the featured seat also as a lock', input: { ...input, locks: [...locks, { ...featured }] } });
  const lineup = input.lineup ?? null;
  if (lineup !== null) out.push({ what: 'a table count equal to the lineup', input: { ...input, podCount: lineup.length } });
  else {
    // With no host lineup, set one both ways: alone, and with a table count equal to its length.
    const running = r.seating.tables.map((t) => t.cubeId);
    out.push({ what: 'the lineup with a matching table count', input: { ...input, lineup: running, podCount: running.length } });
  }
  return out;
}

/** Changes that survive cleaning, so the key changes. Some may be refused; those are skipped. */
function otherKeyVariants(draw: SeededRandom, input: StageInput, r: StageResult, night: Night): Variant[] {
  const out: Variant[] = [];
  const offerIds = input.cubes.map((c) => c.id);
  const running = r.seating.tables.map((t) => t.cubeId);
  const locked = new Set([...(input.locks ?? []).map((l) => l.playerId), ...(input.featured ? [input.featured.playerId] : [])]);
  const voters = input.players.filter((p) => p.ballot !== null);
  const voter = voters.length > 0 ? draw.pick(voters) : null;
  const ballot = voter?.ballot ?? null;
  if (voter !== null && ballot !== null) {
    const fresh = offerIds.filter((id) => !ballot.ranking.includes(id) && !ballot.avoid.includes(id));
    const set = (ranking: CubeId[], avoid: CubeId[]): StageInput => replacePlayer(input, voter.id, { ...voter, ballot: { ranking, avoid } });
    if (fresh.length > 0) {
      const id = draw.pick(fresh);
      out.push({ what: `${voter.id} ranks ${id} too`, input: set([...ballot.ranking, id], [...ballot.avoid]) });
      out.push({ what: `${voter.id} marks ${id} too`, input: set([...ballot.ranking], [...ballot.avoid, id]) });
    }
    if (ballot.ranking.length > 0) out.push({ what: `${voter.id} drops a ranked Cube`, input: set(ballot.ranking.slice(1), [...ballot.avoid]) });
    if (ballot.ranking.length > 1) {
      const [a, b, ...rest] = ballot.ranking;
      out.push({ what: `${voter.id} swaps two ranked Cubes`, input: set([b, a, ...rest], [...ballot.avoid]) });
    }
    if (ballot.avoid.length > 0) out.push({ what: `${voter.id} drops a mark`, input: set([...ballot.ranking], ballot.avoid.slice(1)) });
    out.push({ what: `${voter.id} sends no ballot`, input: replacePlayer(input, voter.id, { ...voter, ballot: null }) });
  }
  const silent = input.players.find((p) => p.ballot === null);
  if (silent !== undefined) out.push({ what: `${silent.id} sends an empty ballot`, input: replacePlayer(input, silent.id, { ...silent, ballot: { ranking: [], avoid: [] } }) });
  const empty = input.players.find((p) => p.ballot !== null && p.ballot.ranking.length === 0 && p.ballot.avoid.length === 0);
  if (empty !== undefined) out.push({ what: `${empty.id} sends no ballot for an empty one`, input: replacePlayer(input, empty.id, { ...empty, ballot: null }) });
  const someone = draw.pick(input.players);
  const cleaned = night.players.find((p) => p.id === someone.id)?.priority ?? 0;
  out.push({ what: `${someone.id} has another priority`, input: replacePlayer(input, someone.id, { ...someone, priority: (cleaned + 1) % 4 }) });
  out.push({ what: 'a player added', input: { ...input, players: [...input.players, { id: 'zz', name: 'zz', ballot: null, priority: 0 }] } });
  const free = input.players.filter((p) => !locked.has(p.id));
  if (free.length > 0) {
    const gone = draw.pick(free);
    out.push({ what: `${gone.id} removed`, input: { ...input, players: input.players.filter((p) => p.id !== gone.id) } });
    out.push({ what: `${gone.id} under another id`, input: replacePlayer(input, gone.id, { ...gone, id: `${gone.id}x` }) });
  }
  out.push({ what: 'a Cube added to the offer', input: { ...input, cubes: [...input.cubes, { id: 'X', name: 'Cube X' }] } });
  const used = new Set([...(input.locks ?? []).map((l) => l.cubeId), ...(input.featured ? [input.featured.cubeId] : []), ...(input.lineup ?? [])]);
  const spare = offerIds.filter((id) => !used.has(id));
  if (spare.length > 0) {
    const id = draw.pick(spare);
    out.push({ what: `${id} taken off the offer`, input: { ...input, cubes: input.cubes.filter((c) => c.id !== id) } });
  }
  if (offerIds.length > 1) out.push({ what: 'the offer reversed', input: { ...input, cubes: [...input.cubes].reverse() } });
  const lineup = input.lineup ?? null;
  const podCount = input.podCount ?? null;
  if (lineup === null && podCount === null) {
    out.push({ what: 'the table count the plan chose, set by the host', input: { ...input, podCount: night.k } });
    out.push({ what: 'the lineup set by the host', input: { ...input, lineup: running } });
  }
  if (lineup === null) out.push({ what: 'another table count', input: { ...input, podCount: night.k < offerIds.length ? night.k + 1 : night.k - 1 } });
  const lockable = free.length > 0 ? draw.pick(free) : null;
  if (lockable !== null) out.push({ what: `a lock on ${lockable.id}`, input: { ...input, locks: [...(input.locks ?? []), { playerId: lockable.id, cubeId: draw.pick(running) }] } });
  const featured = input.featured ?? null;
  const ownLocks = (input.locks ?? []).filter((l) => l.playerId !== featured?.playerId);
  if (ownLocks.length > 0) out.push({ what: 'the locks removed', input: { ...input, locks: (input.locks ?? []).filter((l) => l.playerId === featured?.playerId) } });
  if (featured === null && lockable !== null) {
    out.push({ what: `${lockable.id} featured`, input: { ...input, featured: { playerId: lockable.id, cubeId: draw.pick(running) } } });
  }
  if (featured !== null) {
    out.push({ what: 'the featured seat removed', input: { ...input, featured: null } });
    if (lockable !== null) out.push({ what: 'the featured seat moved', input: { ...input, featured: { playerId: lockable.id, cubeId: featured.cubeId } } });
  }
  out.push({ what: 'another seed', input: { ...input, seed: (input.seed + 1) % (MAX_SEED + 1) } });
  return out;
}

test('property 22: the input key stays for changes that clean away and moves for every change that survives', (t) => {
  const nights = [...small.slice(0, KEY_SMALL_NIGHTS), ...big.slice(0, KEY_BIG_NIGHTS)];
  let same = 0;
  let other = 0;
  for (const { label, input, r, night } of nights) {
    const draw = extra(label, 'keys');
    const text = nightText(input);
    assert.equal(stage(input, label, { alternatives: false }).inputKey, r.inputKey, `${label}: alternatives off`);
    for (const { what, input: changed } of sameKeyVariants(draw, input, r)) {
      const key = stage(changed, `${label}: ${what}`, { alternatives: false }).inputKey;
      if (what === 'the lineup with a matching table count') {
        assert.equal(key, stage({ ...changed, podCount: null }, `${label}: ${what}`, { alternatives: false }).inputKey, `${label}: ${what}`);
      } else {
        assert.equal(nightText(changed), text, `${label}: ${what} should clean to the same night`);
        assert.equal(key, r.inputKey, `${label}: ${what}`);
      }
      same += 1;
    }
    for (const { what, input: changed } of otherKeyVariants(draw, input, r, night)) {
      const changedText = nightText(changed);
      if (changedText === null) continue;
      assert.notEqual(changedText, text, `${label}: ${what} should change the night`);
      assert.notEqual(stage(changed, `${label}: ${what}`, { alternatives: false }).inputKey, r.inputKey, `${label}: ${what}`);
      other += 1;
    }
  }
  t.diagnostic(`input keys on ${nights.length} nights: ${same} changes kept the key, ${other} changes moved it`);
});
