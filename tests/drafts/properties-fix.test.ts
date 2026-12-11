// Property tests for fix.ts, the check and fix tools of the Cube drafts engine: ENGINE.md section 23,
// properties 18 to 21, on seeded random nights staged with stageFlight. Small nights have 1 to 6 Cubes
// and 2 to 40 players, big nights 3 to 8 Cubes and 12 to 80 players, and on crowded nights most players
// mark the same Cube, so their stagings hold forced-avoid rows. Some small and big nights carry a host
// table count or lineup, the only way a table runs under 6 players. Every check names its night, and
// each extra draw comes from its own stream for that night.
// Spec: docs/drafts/ENGINE.md sections 10, 11 and 23.
// Run: node --test tests/drafts/properties-fix.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStaging, editSeating, potentialSwaps } from '../../src/lib/drafts/fix.ts';
import { inputKey, readNight } from '../../src/lib/drafts/night.ts';
import { hash32, seeded } from '../../src/lib/drafts/random.ts';
import { stageFlight } from '../../src/lib/drafts/stage.ts';
import type {
  Ballot,
  CubeId,
  EditErrorCode,
  FlightPlayer,
  Night,
  NightPlayer,
  PlayerId,
  ReasonCode,
  Seating,
  SeatingEdit,
  SeatReason,
  SeatRow,
  SeededRandom,
  StageInput,
  StageResult,
  StagingCheck,
} from '../../src/lib/drafts/types.ts';

// ---------- how many nights ----------

/**
 * Section 23 asks for a few hundred nights per property. Each night is staged once: 300 small, 100 big
 * and 300 crowded. Property 19 walks EDIT_STEPS edits from every staging, then takes each locked player
 * off their lock Cube, one edit at a time. Property 20 checks every staging after its ballots change and
 * after noise, and each crowded staging twice more.
 */
const SMALL_NIGHTS = 300;
const BIG_NIGHTS = 100;
const CROWDED_NIGHTS = 300;
const EDIT_STEPS = 6;
const RAW_SEATINGS = 300;

// ---------- random nights ----------

const MAX_SEED = 4_294_967_295;
const LETTERS = 'ABCDEFGH';
const EDIT_KINDS = ['add-player', 'remove-player', 'seat', 'unseat', 'swap', 'set-cube', 'add-table', 'remove-table', 'swap-tables'] as const;
const EDIT_CODES: readonly EditErrorCode[] = ['unknown-player', 'already-in', 'unknown-table', 'same-table', 'same-player', 'unknown-cube', 'cube-in-use'];

type Kind = 'small' | 'big' | 'crowded';
type Staged = { label: string; kind: Kind; input: StageInput; r: StageResult; night: Night };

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

/** A ballot as section 23 describes: none for about 1 in 12, a ranking of random length, 0 to 2 marks on Cubes it does not rank. */
function randomBallot(r: SeededRandom, ids: readonly CubeId[]): Ballot | null {
  if (r.int(1, 12) === 1) return null;
  const order = shuffle(r, ids);
  const ranking = order.slice(0, r.int(0, ids.length));
  const rest = order.slice(ranking.length);
  return { ranking, avoid: rest.slice(0, r.int(0, Math.min(2, rest.length))) };
}

/** On a crowded night 3 players in 5 mark the shunned Cube and rank some of the others; the rest vote at random. */
function crowdedBallot(r: SeededRandom, ids: readonly CubeId[], shunned: CubeId): Ballot | null {
  if (r.int(1, 5) > 3) return randomBallot(r, ids);
  const others = shuffle(r, ids.filter((id) => id !== shunned));
  return { ranking: others.slice(0, r.int(1, others.length)), avoid: [shunned] };
}

/**
 * A random night: priority 1 to 3 for about 1 in 5 players, a lock in about 1 in 5 nights, a featured seat
 * in about 1 in 10. About 1 small or big night in 8 has a host table count and 1 in 8 a host lineup; some
 * of these are refused.
 */
function randomInput(r: SeededRandom, kind: Kind): StageInput {
  const cubeCount = kind === 'big' ? r.int(3, 8) : kind === 'crowded' ? r.int(2, 4) : r.int(1, 6);
  const ids = LETTERS.slice(0, cubeCount).split('');
  const count = kind === 'big' ? r.int(12, 80) : kind === 'crowded' ? r.int(12, 40) : r.int(2, 40);
  const shunned = r.pick(ids);
  const players: FlightPlayer[] = [];
  for (let i = 1; i <= count; i += 1) {
    const ballot = kind === 'crowded' ? crowdedBallot(r, ids, shunned) : randomBallot(r, ids);
    players.push({ id: `p${i}`, name: `P${i}`, ballot, priority: r.int(1, 5) === 1 ? r.int(1, 3) : 0 });
  }
  const input: StageInput = { seed: r.int(0, MAX_SEED), cubes: ids.map((id) => ({ id, name: `Cube ${id}` })), players: shuffle(r, players) };
  if (r.int(1, 5) === 1) input.locks = [{ playerId: r.pick(players).id, cubeId: r.pick(ids) }];
  if (r.int(1, 10) === 1) input.featured = { playerId: r.pick(players).id, cubeId: r.pick(ids) };
  if (kind !== 'crowded') {
    const host = r.int(1, 8);
    if (host === 1) input.podCount = r.int(1, Math.min(4, cubeCount));
    if (host === 2) input.lineup = shuffle(r, ids).slice(0, r.int(1, Math.min(4, cubeCount)));
  }
  return input;
}

/** readNight on an input it must accept. */
function read(input: StageInput, label: string): Night {
  const night = readNight(input);
  assert.ok(!('error' in night), `${label}: refused with ${JSON.stringify(night)}`);
  return night;
}

/** Stages each random night of one kind once. */
function stageNights(kind: Kind, count: number, base: number): { staged: Staged[]; refused: number } {
  const staged: Staged[] = [];
  let refused = 0;
  for (let seed = 1; seed <= count; seed += 1) {
    const label = `${kind} night, seed ${seed}`;
    const input = randomInput(seeded(base + seed), kind);
    const r = stageFlight(input);
    if ('error' in r) {
      refused += 1;
      continue;
    }
    staged.push({ label, kind, input, r, night: read(input, label) });
  }
  return { staged, refused };
}

const small = stageNights('small', SMALL_NIGHTS, 0);
const big = stageNights('big', BIG_NIGHTS, 1_000_000);
const crowded = stageNights('crowded', CROWDED_NIGHTS, 2_000_000);
const everyStaging = [...small.staged, ...big.staged, ...crowded.staged];

// ---------- helpers ----------

function check(input: StageInput, seating: Seating, staged: StageResult | null, label: string): StagingCheck {
  const result = checkStaging(input, seating, staged);
  assert.ok(!('error' in result), `${label}: refused with ${JSON.stringify(result)}`);
  return result;
}

function rowOf(result: { rows: SeatRow[] }, id: PlayerId, label: string): SeatRow {
  const row = result.rows.find((x) => x.playerId === id);
  assert.ok(row, `${label}: no row for ${id}`);
  return row;
}

/** The input with one player's ballot replaced. */
const withBallot = (input: StageInput, id: PlayerId, ballot: Ballot | null): StageInput => ({
  ...input,
  players: input.players.map((p) => (p.id === id ? { ...p, ballot } : p)),
});

/** The cleaned night as text, names aside. Two inputs clean to the same night exactly when these match; it does not use the input key. */
const nightText = (night: Night): string =>
  JSON.stringify({ ...night, cubeNames: null, playerNames: null, players: night.players.map((p) => ({ ...p, name: '' })) });

/** True when two lists hold the same ids in the same order. */
const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i]);

/** True when two lists hold the same Cubes in any order. */
const sameCubes = (a: readonly CubeId[], b: readonly CubeId[]): boolean => sameList([...a].sort(byText), [...b].sort(byText));

/** Section 9 written out again: the carry for a seat at cubeId, with running the Cubes at the tables. */
function carryNow(p: NightPlayer, cubeId: CubeId, running: readonly CubeId[]): number {
  const raised = Math.min(3, p.priority + 1);
  if (p.avoid.includes(cubeId)) return raised;
  const best = p.ranking.find((id) => running.includes(id));
  if (best === undefined) return p.priority;
  return best === cubeId ? 0 : raised;
}

/** Section 10's reason code for a seat as the input is now, with avoided-after-change and forced-avoid read as one. */
function codeNow(night: Night, p: NightPlayer, cubeId: CubeId, running: readonly CubeId[]): ReasonCode {
  if (night.featured !== null && night.featured.playerId === p.id) return 'featured';
  if (p.lock !== null) return 'locked';
  if (p.avoid.includes(cubeId)) return running.every((id) => p.avoid.includes(id)) ? 'avoids-all-running' : 'forced-avoid';
  if (!p.hasBallot) return 'no-ballot';
  if (p.ranking.length === 0) return 'no-ranking';
  const rank = p.ranking.indexOf(cubeId) + 1;
  return rank === 1 ? 'first-choice' : rank > 1 ? 'later-choice' : 'unranked';
}

/** What a check's rows taught us, for the diagnostics. */
type RowTally = { kept: number; fresh: number; afterChange: number; forcedKept: number; hostMoved: number; hostSeated: number };
const newTally = (): RowTally => ({ kept: 0, fresh: 0, afterChange: 0, forcedKept: 0, hostMoved: 0, hostSeated: 0 });

/**
 * Property 20's rules for every row of a check, against the night as it is now and the staging it came
 * from: host-moved and host-seated exactly where the host placed someone; rank, ranked, avoided and carry
 * as the input gives them now; property 17 with avoided-after-change read as forced-avoid; line only on
 * forced-avoid; misses exactly the ranked Cubes above the seat, each fitting the Cubes at the tables; a
 * forced-avoid only while the tables hold the staging's Cubes and the input has the staging's key; and
 * the check's lineupBy. On top of the property, each reason at the staged Cube must be the one section 11
 * gives: the staged reason exactly when code, rank and missed Cubes match and it still fits, else a fresh one.
 */
function rowsAgree(label: string, night: Night, seating: Seating, staged: StageResult, result: StagingCheck, tally: RowTally): void {
  const players = new Map(night.players.map((p): [PlayerId, NightPlayer] => [p.id, p]));
  const running = seating.tables.map((table) => table.cubeId);
  const holdsStaged = sameCubes(running, staged.seating.tables.map((table) => table.cubeId));
  const sameKey = inputKey(night) === staged.inputKey;
  assert.equal(result.lineupBy, holdsStaged ? staged.lineupBy : 'host', `${label}: lineupBy`);
  const before = new Map(staged.rows.map((row): [PlayerId, SeatRow] => [row.playerId, row]));
  const counted = result.totals;
  assert.equal(counted.first + counted.second + counted.third + counted.unranked + counted.noRanking + counted.noBallot, counted.players, `${label}: totals`);
  assert.equal(counted.players, result.rows.length, `${label}: one row each`);
  for (const row of result.rows) {
    const where = `${label}: ${row.playerId}`;
    const p = players.get(row.playerId);
    assert.ok(p, `${where} is not in the night`);
    const was = before.get(row.playerId);
    const reason = row.reason;
    const code = reason.code;
    const rank = p.ranking.indexOf(row.cubeId) + 1;
    assert.deepEqual(
      [row.rank, reason.rank, reason.ranked, row.avoided, row.carry],
      [rank, rank, p.ranking.length, p.avoid.includes(row.cubeId), carryNow(p, row.cubeId, running)],
      `${where}: rank, ranked, avoided and carry`,
    );
    assert.equal(code === 'host-seated', was === undefined, `${where}: host-seated`);
    assert.equal(code === 'host-moved', was !== undefined && was.cubeId !== row.cubeId, `${where}: host-moved`);
    const fresh: SeatReason = { code, rank, ranked: p.ranking.length, misses: [], line: null };
    if (was === undefined || was.cubeId !== row.cubeId) {
      assert.deepEqual(reason, fresh, where);
      if (code === 'host-seated') tally.hostSeated += 1;
      else tally.hostMoved += 1;
      continue;
    }
    // Property 17 with the input as it is now; avoided-after-change stands where forced-avoid would.
    const expected = codeNow(night, p, row.cubeId, running);
    if (expected === 'forced-avoid') assert.ok(code === 'forced-avoid' || code === 'avoided-after-change', `${where}: ${code}`);
    else assert.equal(code, expected, where);
    assert.equal(reason.line !== null, code === 'forced-avoid', `${where}: line`);
    if (code === 'forced-avoid') {
      assert.ok(holdsStaged && sameKey, `${where}: a forced-avoid with other Cubes or another input`);
      tally.forcedKept += 1;
    }
    if (code === 'avoided-after-change') tally.afterChange += 1;
    const above = expected === 'featured' || expected === 'locked' ? [] : rank > 0 ? p.ranking.slice(0, rank - 1) : p.ranking;
    if (reason.misses.length > 0) {
      assert.deepEqual(
        reason.misses.map((miss) => [miss.cubeId, miss.rank]),
        above.map((id, i) => [id, i + 1]),
        `${where}: misses`,
      );
    }
    for (const miss of reason.misses) assert.equal(miss.why === 'not-running', !running.includes(miss.cubeId), `${where}: miss ${miss.cubeId} fits`);
    // Section 11 exactly: the staged reason (ranked recomputed) when it still holds, else a fresh one.
    const then = was.reason;
    const keeps =
      expected === then.code &&
      rank === then.rank &&
      sameList(then.misses.map((miss) => miss.cubeId), above) &&
      then.misses.every((miss) => (miss.why === 'not-running') !== running.includes(miss.cubeId)) &&
      (expected !== 'forced-avoid' || (holdsStaged && sameKey));
    const now: ReasonCode = expected === 'forced-avoid' ? 'avoided-after-change' : expected;
    assert.deepEqual(reason, keeps ? { ...then, ranked: p.ranking.length } : { ...fresh, code: now }, `${where}: section 11`);
    if (keeps) tally.kept += 1;
    else tally.fresh += 1;
  }
}

// ---------- property 18 ----------

test('property 18: a staging checks clean, with its own rows, totals and lineupBy and only the size warnings its plan allows', (t) => {
  let withSmall = 0;
  let withLarge = 0;
  for (const { label, input, r } of everyStaging) {
    const result = check(input, r.seating, r, label);
    assert.deepEqual(result.blocks, [], label);
    assert.deepEqual(result.rows, r.rows, `${label}: rows`);
    assert.deepEqual(result.totals, r.totals, `${label}: totals`);
    assert.equal(result.lineupBy, r.lineupBy, `${label}: lineupBy`);
    const numbers = (keep: (size: number) => boolean): number[] =>
      r.seating.tables.filter((table) => keep(table.seats.length)).map((table) => table.table);
    const smallTables = r.plan.tables > 1 ? numbers((size) => size >= 2 && size < 6) : [];
    const largeTables = numbers((size) => size > 10);
    const expected = [
      ...(smallTables.length > 0 ? [{ code: 'table-small', players: [], tables: smallTables }] : []),
      ...(largeTables.length > 0 ? [{ code: 'table-large', players: [], tables: largeTables }] : []),
    ];
    assert.deepEqual(result.warnings, expected, `${label}: warnings`);
    // table-small exactly when more than one table runs and plan.lo is under 6; table-large only with a pod-large note.
    assert.equal(smallTables.length > 0, r.plan.tables > 1 && r.plan.lo < 6, `${label}: table-small with lo ${r.plan.lo}`);
    if (largeTables.length > 0) assert.ok(r.notes.some((note) => note.code === 'pod-large'), `${label}: table-large with no pod-large note`);
    if (smallTables.length > 0) withSmall += 1;
    if (largeTables.length > 0) withLarge += 1;
  }
  const refused = small.refused + big.refused + crowded.refused;
  t.diagnostic(`${everyStaging.length} stagings (${refused} nights refused): table-small on ${withSmall}, table-large on ${withLarge}`);
  assert.ok(everyStaging.length >= 0.9 * (SMALL_NIGHTS + BIG_NIGHTS + CROWDED_NIGHTS), 'most random nights should stage');
  assert.ok(withSmall > 0 && withLarge > 0, 'the random nights should reach both size warnings');
});

// ---------- property 19 ----------

/** Every player named at a table or among the unseated, sorted. */
const everyone = (seating: Seating): PlayerId[] => [...seating.tables.flatMap((table) => table.seats), ...seating.unseated].sort(byText);

/** Freezes a seating and everything inside it, so an edit that changed its input would throw. */
function frozen(seating: Seating): Seating {
  for (const table of seating.tables) {
    Object.freeze(table.seats);
    Object.freeze(table);
  }
  Object.freeze(seating.tables);
  Object.freeze(seating.unseated);
  return Object.freeze(seating);
}

/** A random edit: mostly sensible, sometimes naming a player, table or Cube that is not there. */
function randomEdit(r: SeededRandom, seating: Seating, cubes: readonly CubeId[], walkUps: readonly PlayerId[]): SeatingEdit {
  const named = everyone(seating);
  const someone = (): PlayerId => (named.length > 0 && r.int(1, 6) > 1 ? r.pick(named) : r.pick([...walkUps, 'zz']));
  const table = (): number => r.int(0, seating.tables.length + 1);
  const cube = (): CubeId => r.pick([...cubes, 'Q']);
  const kind = r.pick(EDIT_KINDS);
  switch (kind) {
    case 'add-player':
      return { kind, playerId: r.int(1, 4) === 1 ? someone() : r.pick(walkUps) };
    case 'remove-player':
    case 'unseat':
      return { kind, playerId: someone() };
    case 'seat':
      // Half the time a player waiting to be seated, as a host seats walk-ups and players from a removed table.
      return { kind, playerId: seating.unseated.length > 0 && r.int(1, 2) === 1 ? r.pick(seating.unseated) : someone(), table: table() };
    case 'swap':
      return { kind, a: someone(), b: someone() };
    case 'set-cube':
      return { kind, table: table(), cubeId: cube() };
    case 'add-table':
      return { kind, cubeId: cube() };
    case 'remove-table':
      return { kind, table: table() };
    case 'swap-tables':
      return { kind, a: table(), b: table() };
  }
}

/** The players a seating should name after an edit it accepted, from a seating that names each player once. */
function expectedPlayers(before: readonly PlayerId[], edit: SeatingEdit): PlayerId[] {
  if (edit.kind === 'add-player') return [...before, edit.playerId].sort(byText);
  if (edit.kind === 'remove-player') return before.filter((id) => id !== edit.playerId);
  return [...before];
}

test('property 19: editSeating never changes its input, and every seating it returns has tables numbered 1 to T', (t) => {
  let accepted = 0;
  let refusedEdits = 0;
  let withFewest = 0;
  let brokenWithFewest = 0;
  const tally = newTally();
  for (const [n, s] of everyStaging.entries()) {
    const { label, r, night } = s;
    const draw = extra(label, 'edits');
    const walkUps = ['w1', 'w2'];
    // Every other walk checks against the input with the walk-ups in it, as a host adds them before seating them.
    const input: StageInput =
      n % 2 === 0 ? { ...s.input, players: [...s.input.players, ...walkUps.map((id) => ({ id, name: id, ballot: null, priority: 0 }))] } : s.input;
    let seating = frozen(structuredClone(r.seating));
    for (let step = 1; step <= EDIT_STEPS; step += 1) {
      const where = `${label}, edit ${step}`;
      const edit = randomEdit(draw, seating, night.cubes, walkUps);
      const before = JSON.stringify(seating);
      const out = editSeating(seating, edit, night.cubes);
      assert.equal(JSON.stringify(seating), before, `${where}: ${JSON.stringify(edit)} changed its input`);
      if ('error' in out) {
        assert.ok(EDIT_CODES.includes(out.error), `${where}: ${out.error}`);
        refusedEdits += 1;
        continue;
      }
      accepted += 1;
      assert.deepEqual(
        out.tables.map((table) => table.table),
        out.tables.map((_, i) => i + 1),
        `${where}: ${JSON.stringify(edit)} numbering`,
      );
      // From a staging every player is named once, and each edit keeps it so.
      assert.deepEqual(everyone(out), expectedPlayers(everyone(seating), edit), `${where}: ${JSON.stringify(edit)} players`);
      seating = frozen(out);
    }
    // The walk's seating checks without a throw, and its rows still agree with the input.
    const after = read(input, label);
    const result = check(input, seating, r, label);
    rowsAgree(`${label}, after the edits`, after, seating, r, result, tally);
    // Section 11: the seating as it stands is one of the seatings fewestAvoided counts, locked players moved off their lock included.
    const { avoided, fewestAvoided } = result.totals;
    if (fewestAvoided !== null) {
      assert.ok(avoided >= fewestAvoided, `${label}, after the edits: avoided ${avoided} is below fewestAvoided ${fewestAvoided}`);
      withFewest += 1;
      if (result.warnings.some((warning) => warning.code === 'lock-broken')) brokenWithFewest += 1;
    }
  }
  // Seatings no staging makes: numbers out of order, players named twice, empty tables.
  for (let seed = 1; seed <= RAW_SEATINGS; seed += 1) {
    const draw = seeded(3_000_000 + seed);
    const pool = Array.from({ length: 10 }, (_, i) => `p${i + 1}`);
    const tables = Array.from({ length: draw.int(0, 4) }, (_, i) => ({
      table: draw.int(1, 3) === 1 ? draw.int(0, 9) : i + 1,
      cubeId: draw.pick(['A', 'B', 'C', 'D', 'E']),
      seats: Array.from({ length: draw.int(0, 4) }, () => draw.pick(pool)),
    }));
    const seating = frozen({ tables, unseated: Array.from({ length: draw.int(0, 3) }, () => draw.pick(pool)) });
    const edit = randomEdit(draw, seating, ['A', 'B', 'C', 'D', 'E'], ['w1']);
    const before = JSON.stringify(seating);
    const out = editSeating(seating, edit, ['A', 'B', 'C', 'D', 'E']);
    assert.equal(JSON.stringify(seating), before, `raw seating, seed ${seed}: input changed`);
    if ('error' in out) assert.ok(EDIT_CODES.includes(out.error), `raw seating, seed ${seed}: ${out.error}`);
    else assert.deepEqual(out.tables.map((table) => table.table), out.tables.map((_, i) => i + 1), `raw seating, seed ${seed}: numbering`);
  }
  t.diagnostic(`${accepted} edits accepted and ${refusedEdits} refused on ${everyStaging.length} walks; rows after: ${JSON.stringify(tally)}`);
  t.diagnostic(`${withFewest} walks ended with a fewestAvoided, ${brokenWithFewest} of them with a lock broken`);
  assert.ok(tally.hostMoved > 0 && tally.hostSeated > 0, 'the walks should move and seat players by hand');
});

/**
 * The random walks above seldom end with everyone seated and a lock broken, so these edits break one
 * on purpose. For each locked player (the featured player included): a trade with a random player at
 * each other table, a move to the end of each other table, and their table given each Cube at no
 * table, so their lock Cube no longer runs.
 */
function lockEdits(draw: SeededRandom, night: Night, seating: Seating): [string, SeatingEdit][] {
  const edits: [string, SeatingEdit][] = [];
  const idle = night.cubes.filter((cubeId) => !seating.tables.some((table) => table.cubeId === cubeId));
  for (const p of night.players) {
    const home = p.lock === null ? undefined : seating.tables.find((table) => table.seats.includes(p.id));
    if (home === undefined) continue;
    for (const table of seating.tables) {
      if (table.table === home.table || table.seats.length === 0) continue;
      edits.push([`${p.id} traded to table ${table.table}`, { kind: 'swap', a: p.id, b: draw.pick(table.seats) }]);
      edits.push([`${p.id} moved to table ${table.table}`, { kind: 'seat', playerId: p.id, table: table.table }]);
    }
    for (const cubeId of idle) edits.push([`table ${home.table} given ${cubeId}`, { kind: 'set-cube', table: home.table, cubeId }]);
  }
  return edits;
}

test('property 19 on locked players: one edit that takes a locked player off their lock Cube never leaves avoided below fewestAvoided', (t) => {
  let checked = 0;
  let broken = 0;
  for (const { label, input, r, night } of everyStaging) {
    const start = frozen(structuredClone(r.seating));
    for (const [what, edit] of lockEdits(extra(label, 'lock edits'), night, start)) {
      const where = `${label}, ${what}`;
      const out = editSeating(start, edit, night.cubes);
      assert.ok(!('error' in out), `${where}: refused with ${JSON.stringify(out)}`);
      const result = check(input, out, r, where);
      const { avoided, fewestAvoided } = result.totals;
      if (fewestAvoided === null) continue;
      assert.ok(avoided >= fewestAvoided, `${where}: avoided ${avoided} is below fewestAvoided ${fewestAvoided}`);
      checked += 1;
      if (result.warnings.some((warning) => warning.code === 'lock-broken')) broken += 1;
    }
  }
  t.diagnostic(`${checked} lock edits gave a fewestAvoided, ${broken} of them with a lock broken`);
  assert.ok(broken > 0, 'the lock edits should leave a lock broken with everyone seated');
});

// ---------- property 20 ----------

/** About a quarter of the players send a new random ballot. */
function changeBallots(r: SeededRandom, input: StageInput, ids: readonly CubeId[]): StageInput {
  return { ...input, players: input.players.map((p) => (r.int(1, 4) === 1 ? { ...p, ballot: randomBallot(r, ids) } : p)) };
}

/** An id list with a Cube not on offer and a repeat after the first mention mixed in: cleaning removes both. */
function withNoise(r: SeededRandom, list: readonly CubeId[]): CubeId[] {
  const out = [...list];
  if (r.int(1, 2) === 1) out.splice(r.int(0, out.length), 0, 'Q');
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

/**
 * The same night written another way: players in another order with other names, ballot noise,
 * priorities that clean the same, every lock listed twice and the featured seat also given as a lock.
 */
function sameNightAnotherWay(r: SeededRandom, input: StageInput): StageInput {
  const players = shuffle(r, input.players).map((p) => ({
    ...p,
    name: `${p.name} Quill`,
    priority: noisyPriority(r, p.priority),
    ballot: p.ballot === null ? null : { ranking: withNoise(r, p.ballot.ranking), avoid: withNoise(r, p.ballot.avoid) },
  }));
  const locks = [...(input.locks ?? []), ...(input.locks ?? []), ...(input.featured ? [input.featured] : [])];
  return { ...input, cubes: input.cubes.map((cube) => ({ ...cube, name: `${cube.name} Two` })), players, locks };
}

test("property 20: after ballots change, and sometimes a table's Cube, the rows agree with the input as it is now", (t) => {
  const tally = newTally();
  let changedNights = 0;
  let cubeChanged = 0;
  let tablesTraded = 0;
  for (const { label, input, r, night } of everyStaging) {
    const draw = extra(label, 'change');
    const changedInput = changeBallots(draw, input, night.cubes);
    let seating = r.seating;
    const roll = draw.int(1, 10);
    const free = night.cubes.filter((id) => !seating.tables.some((table) => table.cubeId === id));
    let edit: SeatingEdit | null = null;
    if (roll <= 2 && free.length > 0) edit = { kind: 'set-cube', table: draw.int(1, seating.tables.length), cubeId: draw.pick(free) };
    else if (roll === 3 && seating.tables.length > 1) edit = { kind: 'swap-tables', a: 1, b: draw.int(2, seating.tables.length) };
    if (edit !== null) {
      const out = editSeating(seating, edit, night.cubes);
      assert.ok(!('error' in out), `${label}: ${JSON.stringify(edit)} refused`);
      seating = out;
      if (edit.kind === 'set-cube') cubeChanged += 1;
      else tablesTraded += 1;
    }
    const now = read(changedInput, label);
    const result = check(changedInput, seating, r, label);
    assert.deepEqual(result.blocks, [], label);
    rowsAgree(label, now, seating, r, result, tally);
    const changed = nightText(now) !== nightText(night);
    if (changed) {
      changedNights += 1;
      // After any change to the input, no row keeps a staged forced-avoid.
      assert.ok(!result.rows.some((row) => row.reason.code === 'forced-avoid'), `${label}: a forced-avoid stayed after the input changed`);
    } else if (edit === null) {
      assert.deepEqual(result.rows, r.rows, `${label}: unchanged`);
    }
  }
  // An input that cleans to the staging's night, at the staged seating, gives back the staged rows.
  let forcedBack = 0;
  for (const { label, input, r, night } of everyStaging) {
    const again = sameNightAnotherWay(extra(label, 'noise'), input);
    assert.equal(nightText(read(again, label)), nightText(night), `${label}: the noise changed the night`);
    const result = check(again, r.seating, r, label);
    assert.deepEqual([result.blocks, result.lineupBy], [[], r.lineupBy], label);
    assert.deepEqual(result.rows, r.rows, `${label}: rows after noise`);
    assert.deepEqual(result.totals, r.totals, `${label}: totals after noise`);
    forcedBack += r.rows.filter((row) => row.reason.code === 'forced-avoid').length;
  }
  t.diagnostic(
    `${everyStaging.length} checks after ballots changed (${changedNights} changed the night; ${cubeChanged} with a table's Cube changed, ${tablesTraded} with tables traded); rows: ${JSON.stringify(tally)}; ${forcedBack} staged forced-avoid rows came back after noise`,
  );
  assert.ok(tally.kept > 0 && tally.fresh > 0 && tally.afterChange > 0, 'the changes should keep some reasons and replace others');
  assert.ok(forcedBack > 0, 'the noise checks should reach staged forced-avoid rows');
});

/** A change to one ballot that survives cleaning: a ballot for none, marks dropped, a mark added, or the last ranked Cube dropped. */
function otherBallot(p: FlightPlayer, clean: NightPlayer, ids: readonly CubeId[]): Ballot {
  if (p.ballot === null) return { ranking: [], avoid: [] };
  if (clean.avoid.length > 0 || clean.setAside) return { ranking: p.ballot.ranking, avoid: [] };
  const free = ids.find((id) => !clean.ranking.includes(id));
  if (free !== undefined) return { ranking: p.ballot.ranking, avoid: [free] };
  return { ranking: clean.ranking.slice(0, -1), avoid: [] };
}

test("property 20 on crowded nights: staged forced-avoid rows come back after a change that cleans away, and become avoided-after-change after another player's ballot changes", (t) => {
  let nights = 0;
  let forcedRows = 0;
  let claimFalse = 0;
  const tally = newTally();
  for (const { label, input, r, night } of crowded.staged) {
    const forced = r.rows.filter((row) => row.reason.code === 'forced-avoid');
    if (forced.length === 0) continue;
    nights += 1;
    forcedRows += forced.length;
    const draw = extra(label, 'crowd');
    // A change cleaning removes: a Cube not on offer on one ranking, and a mark repeated. A forced row's player has a ballot.
    const voters = input.players.filter((p) => p.ballot !== null);
    const someone = draw.pick(voters);
    const ballot = someone.ballot;
    assert.ok(ballot !== null, label);
    const noop = withBallot(input, someone.id, { ranking: [...ballot.ranking, 'Q'], avoid: [...ballot.avoid, ...ballot.avoid] });
    assert.equal(inputKey(read(noop, label)), r.inputKey, `${label}: the key of a change that cleans away`);
    assert.deepEqual(check(noop, r.seating, r, label).rows, r.rows, `${label}: rows after a change that cleans away`);
    // Another player's ballot changes.
    const forcedIds = new Set(forced.map((row) => row.playerId));
    const others = input.players.filter((p) => !forcedIds.has(p.id));
    if (others.length === 0) continue;
    const other = draw.pick(others);
    const clean = night.players.find((p) => p.id === other.id);
    assert.ok(clean, label);
    const changedInput = withBallot(input, other.id, otherBallot(other, clean, night.cubes));
    const now = read(changedInput, label);
    assert.notEqual(inputKey(now), r.inputKey, `${label}: ${other.id}'s change kept the key`);
    const result = check(changedInput, r.seating, r, label);
    rowsAgree(`${label}, ${other.id} changed`, now, r.seating, r, result, tally);
    assert.ok(!result.rows.some((row) => row.reason.code === 'forced-avoid'), `${label}: a forced-avoid stayed`);
    for (const row of forced) {
      const fresh: SeatReason = { code: 'avoided-after-change', rank: row.rank, ranked: row.reason.ranked, misses: [], line: null };
      assert.deepEqual(rowOf(result, row.playerId, label), { ...row, reason: fresh }, `${label}: ${row.playerId}`);
    }
    // The staged claim is false outright when the check now finds a seating at these sizes that does better.
    if (result.warnings.some((warning) => warning.code === 'more-avoided')) claimFalse += 1;
  }
  t.diagnostic(`${nights} of ${crowded.staged.length} crowded stagings had ${forcedRows} forced-avoid rows; the claim became false on ${claimFalse} after one other ballot changed`);
  assert.ok(nights >= 50 && forcedRows >= 150, `only ${forcedRows} forced-avoid rows on ${nights} nights`);
});

// ---------- property 21 ----------

test('property 21: on a staging, a player at a Cube they marked has no swaps', (t) => {
  const seen: Record<string, number> = { 'forced-avoid': 0, 'avoids-all-running': 0 };
  for (const { label, input, r } of everyStaging) {
    for (const row of r.rows) {
      const code = row.reason.code;
      if (code !== 'forced-avoid' && code !== 'avoids-all-running') continue;
      const swaps = potentialSwaps(input, r.seating, row.playerId);
      assert.deepEqual(swaps, [], `${label}: ${row.playerId} (${code})`);
      seen[code] += 1;
    }
  }
  t.diagnostic(`${seen['forced-avoid']} forced-avoid and ${seen['avoids-all-running']} avoids-all-running rows had no swaps`);
  assert.ok(seen['forced-avoid'] >= 150 && seen['avoids-all-running'] > 0, JSON.stringify(seen));
});
