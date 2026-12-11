// Stages one flight of a Cube draft night: the vote picks the Cubes, then table sizes, seats and a reason
// for every seat, with totals, tallies, notes and priced alternatives for the host. Pure.
// Spec: docs/drafts/SPEC.md; ENGINE.md sections 5, 6, 7 and 10 (bounds in section 21).
//
// readNight (night.ts) checks and cleans the input. The count (count.ts) picks the Cubes unless the host
// set them, avoids.ts sizes the tables, and seat.ts seats the players. This file wires them together and
// explains the result. No input is changed, and nothing a person can send makes it throw.
import { avoidTableFor, fewestAvoided, fitSizes, lineupDeficits, tableBounds } from './avoids.ts';
import { countCubes } from './count.ts';
import { carryFor, cubeVotes, inputKey, readNight, stagingTotals } from './night.ts';
import { drawNumber } from './random.ts';
import { seatPlayers } from './seat.ts';
import type {
  Alternative,
  AvoidTable,
  CountArgs,
  CountTie,
  CubeCount,
  CubeId,
  CubeTally,
  LineupBy,
  Miss,
  Night,
  NightPlayer,
  Placement,
  PlayerId,
  Price,
  ReasonCode,
  SeatedTable,
  Seating,
  SeatPlayer,
  SeatRow,
  SeatRun,
  StageError,
  StageInput,
  StageNote,
  StageNoteCode,
  StageOptions,
  StageResult,
  StagingTotals,
} from './types.ts';

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const note = (
  code: StageNoteCode,
  hostOnly: boolean,
  players: PlayerId[] = [],
  cubes: CubeId[] = [],
  counts: number[] = [],
): StageNote => ({ code, hostOnly, players, cubes, counts });

const miss = (
  cubeId: CubeId,
  rank: number,
  why: Miss['why'],
  by: Miss['by'],
  lostTo: Miss['lostTo'] = null,
  wanted: number | null = null,
  open: number | null = null,
): Miss => ({ cubeId, rank, why, by, lostTo, wanted, open });

/** True when the presets filled every table, so the count's only stage is the preset one. */
const presetsFilled = (count: CubeCount): boolean => count.stages.length === 1 && count.stages[0].action.kind === 'preset';

/**
 * Stages one flight. A refusal comes back as { error }. Otherwise: the Cubes (the vote's, or the host's
 * lineup), table sizes, every seat with its reason, totals, tallies, notes and the alternatives.
 * { alternatives: false } skips the alternatives and their note; nothing else changes.
 */
export function stageFlight(input: StageInput, options: StageOptions = {}): StageResult | StageError {
  const night = readNight(input);
  if ('error' in night) return night;
  return stageNight(night, options?.alternatives !== false);
}

// ---------- the staging ----------

function stageNight(night: Night, withAlternatives: boolean): StageResult {
  const marks = night.cubes.map((id) => night.players.filter((p) => p.avoid.includes(id)).length);
  const avoidTable = avoidTableFor(night);
  // Section 5: with no host lineup the vote picks the Cubes, at every table count. Marks reach it only by settling exact ties.
  const args = countArgs(night, marks, null);
  const count = night.hostLineup === null ? countCubes(args) : null;
  const lineup = featuredFirst(night, count === null ? (night.hostLineup ?? []) : count.elected);
  const tableOf = new Map(lineup.map((id, t): [CubeId, number] => [id, t]));
  const choices = count === null ? [] : levelChoices(count, args);

  const sized = sizeTables(night, avoidTable, lineup, tableOf);
  const players = seatInput(night, tableOf);
  const line = protectionLine(players);
  const run = seatPlayers(players, sized.sizes, line);
  const seating = seatTables(night, lineup, run);
  const rows = seatRows(night, count, choices, lineup, tableOf, run, seating, line);
  const totals = stagingTotals(night, rows, night.k);
  totals.fewestAvoided = sized.target;

  const notes = [...night.notes, ...countNotes(night, count, choices, lineup, args)];
  if (sized.note !== null) notes.push(sized.note);
  notes.push(...avoidNotes(night, rows));
  let alternatives: Alternative[] = [];
  if (withAlternatives && count !== null) {
    const found = alternativesFor(night, count, marks, avoidTable, lineup, totals);
    alternatives = found.alternatives;
    if (found.note !== null) notes.push(found.note);
  }
  return {
    seating,
    plan: { tables: night.k, rule: night.rule, planned: sized.planned, sizes: sized.sizes, lo: night.lo, hi: night.hi },
    count,
    lineupBy: lineupByOf(count, lineup),
    inputKey: inputKey(night),
    rows,
    totals,
    alternatives,
    tallies: talliesOf(night, lineup, rows),
    notes,
  };
}

/** The count's input. family null lets the vote pick any lineup; a family holds it to those lineups. */
function countArgs(night: Night, marks: number[], family: number[] | null): CountArgs {
  return {
    cubes: night.cubes,
    rankings: night.players.map((p) => p.ranking),
    seats: night.k,
    presets: night.presets,
    family,
    draws: night.cubes.map((id) => drawNumber(night.seed, 'cube', id)),
    marks,
  };
}

/** The lineup in table order: the featured Cube moves to table 1. */
function featuredFirst(night: Night, lineup: readonly CubeId[]): CubeId[] {
  const featured = night.featured;
  if (featured === null || !lineup.includes(featured.cubeId)) return [...lineup];
  return [featured.cubeId, ...lineup.filter((id) => id !== featured.cubeId)];
}

/**
 * A stage where the count picked one of several Cubes level on votes at every stage so far (ENGINE.md
 * section 5): an exclusion on fewest votes or an election, among hopeful Cubes, or a surplus, among
 * elected Cubes over the quota whose surplus has not moved. `cube` is the Cube it put out, elected or
 * whose surplus it moved, on `votes` now. `level` holds it and every other such Cube, strongest first;
 * `drawn` those of them also on its avoid marks, the Cubes only the draw set apart from it.
 */
type LevelChoice = { stage: number; kind: 'exclude' | 'elect' | 'surplus'; cube: CubeId; votes: number; level: CubeId[]; drawn: CubeId[] };

/**
 * Every stage of the count that picked between level Cubes, in stage order, read from the stages' totals
 * and the count's marks and draw numbers. Among Cubes level on votes at every stage, strength is fewer
 * marks, then the lower draw number, then the smaller id (count.ts, step 5).
 */
function levelChoices(count: CubeCount, args: CountArgs): LevelChoice[] {
  const at = new Map(args.cubes.map((id, c): [CubeId, number] => [id, c]));
  const markOf = (id: CubeId): number => args.marks[at.get(id) ?? -1] ?? 0;
  const drawOf = (id: CubeId): number => args.draws[at.get(id) ?? -1] ?? 0;
  const seen: Map<CubeId, number>[] = [];
  const elected = new Set<CubeId>();
  const moved = new Set<CubeId>();
  const choices: LevelChoice[] = [];
  for (let s = 0; s < count.stages.length; s += 1) {
    const { totals, action } = count.stages[s];
    const now = new Map(totals.map((v): [CubeId, number] => [v.cubeId, v.votes]));
    seen.push(now);
    if ((action.kind === 'exclude' && action.why === 'fewest-votes') || action.kind === 'elect' || action.kind === 'surplus') {
      const cube = action.cube;
      const votes = now.get(cube) ?? 0;
      // The Cubes the stage picked among: hopeful ones, or for a surplus the elected ones whose surplus has
      // not moved (one on the same votes is over the quota too).
      const among = (id: CubeId): boolean => (action.kind === 'surplus' ? elected.has(id) && !moved.has(id) : !elected.has(id));
      // Every such Cube on its votes now and at each stage before.
      const level = totals
        .filter((v) => among(v.cubeId) && v.votes === votes && seen.every((then) => then.get(v.cubeId) === then.get(cube)))
        .map((v) => v.cubeId)
        .sort((a, b) => markOf(a) - markOf(b) || drawOf(a) - drawOf(b) || byText(a, b));
      if (level.length > 1) choices.push({ stage: s, kind: action.kind, cube, votes, level, drawn: level.filter((id) => markOf(id) === markOf(cube)) });
    }
    if (action.kind === 'preset' || action.kind === 'fill') for (const id of action.cubes) elected.add(id);
    if (action.kind === 'elect') elected.add(action.cube);
    if (action.kind === 'surplus') moved.add(action.cube);
  }
  return choices;
}

/**
 * The count note, at most one (ENGINE.md section 5): presets-took-lineup when the presets fill every table
 * and some Cubes sit out; else no-ballots when nobody ranked a Cube and some sit out; else lineup-by-draw
 * when a draw decided which Cubes run.
 */
function countNotes(night: Night, count: CubeCount | null, choices: readonly LevelChoice[], lineup: readonly CubeId[], args: CountArgs): StageNote[] {
  if (count === null) return [];
  const sitOut = night.k < night.cubes.length;
  // The presets fixed every table, so no ballot and no draw chose a Cube.
  if (night.presets.length === night.k && sitOut) return [note('presets-took-lineup', false, [], [...night.presets])];
  if (count.valid === 0 && sitOut) return [note('no-ballots', false)];
  // The drawn Cubes of every draw that left some of them running and some not, in stage order, each once:
  // an exclusion whose drawn Cubes hold a running Cube, or an election that filled the last table first
  // (a surplus never does: its Cubes are all elected).
  const direct: CubeId[] = [];
  for (const choice of choices) {
    if (choice.drawn.length < 2 || !choice.drawn.some((id) => lineup.includes(id)) || choice.drawn.every((id) => lineup.includes(id))) continue;
    for (const id of choice.drawn) if (!direct.includes(id)) direct.push(id);
  }
  if (direct.length > 0) return [note('lineup-by-draw', true, [], direct)];
  const moved = drawThroughBallots(count, args, choices);
  return moved === null ? [] : [note('lineup-by-draw', true, [], moved)];
}

/**
 * A draw between Cubes that all go out, or all run, can still pick the lineup: through where the ballots
 * of the Cubes that went out move next, or the order the elected Cubes' surpluses move in (ENGINE.md
 * section 5). For each such draw, in stage order, count again with each other drawn Cube picked in the
 * draw's place, one at a time, and give the drawn Cubes of the first draw where that elects another set
 * of Cubes. Some draws need no count (`needsNoCount`), and neither do some flips of a surplus draw
 * (`madeAtElection`). At most C counts in all (section 21); when they run out with a flip still to try,
 * its draw is given. Null when no draw mattered. Called only when no draw split its Cubes.
 */
function drawThroughBallots(count: CubeCount, args: CountArgs, choices: readonly LevelChoice[]): CubeId[] | null {
  const elected = new Set(count.elected);
  const first = count.stages[0]?.action;
  const presets = first?.kind === 'preset' ? first.cubes : [];
  let left = args.cubes.length;
  for (const choice of choices) {
    if (choice.drawn.length < 2 || needsNoCount(count, choice)) continue;
    for (const cube of choice.drawn) {
      if (cube === choice.cube || madeAtElection(choice, cube, presets)) continue;
      if (left === 0) return [...choice.drawn];
      left -= 1;
      const again = countCubes({ ...args, flip: { stage: choice.stage, cube } });
      if (again.elected.length !== elected.size || again.elected.some((id) => !elected.has(id))) return [...choice.drawn];
    }
  }
  return null;
}

/**
 * Two kinds of draw need no count. An exclusion on 0 votes: no vote sits at its Cubes, so they go out one
 * after another before any vote moves. An election none of whose drawn Cubes moves a surplus later: their
 * order changes no vote.
 */
function needsNoCount(count: CubeCount, choice: LevelChoice): boolean {
  if (choice.kind === 'exclude') return choice.votes === 0;
  return choice.kind === 'elect' && !surplusLater(count, choice);
}

/**
 * True for a flip of a surplus draw between two Cubes that are not presets. Two such Cubes level at every
 * stage were drawn together at the election of the first of them, and turning that election to the other
 * is the same count but for the order of the elections, which the check has made already. So only a flip
 * with a preset on one side needs a count.
 */
function madeAtElection(choice: LevelChoice, cube: CubeId, presets: readonly CubeId[]): boolean {
  return choice.kind === 'surplus' && !presets.includes(cube) && !presets.includes(choice.cube);
}

/** True when a stage after this election moves the surplus of one of its drawn Cubes. */
function surplusLater(count: CubeCount, choice: LevelChoice): boolean {
  for (let s = choice.stage + 1; s < count.stages.length; s += 1) {
    const action = count.stages[s].action;
    if (action.kind === 'surplus' && choice.drawn.includes(action.cube)) return true;
  }
  return false;
}

// ---------- sizes and seats ----------

type Sized = { planned: number[]; sizes: number[]; target: number; note: StageNote | null };

/**
 * Step 1 of ENGINE.md section 6. The planned sizes, largest first, go to the tables in demand order.
 * When a planned size is outside its bounds or the sizes miss the fewest avoided seats the lineup
 * allows, fitSizes moves them and a host note names the tables that moved.
 */
function sizeTables(night: Night, avoidTable: AvoidTable, lineup: readonly CubeId[], tableOf: ReadonlyMap<CubeId, number>): Sized {
  const demand = lineup.map(() => 0);
  for (const p of night.players) {
    // A locked player counts at their lock, anyone else at the best-ranked Cube of theirs that runs.
    const want = p.lock ?? p.ranking.find((id) => tableOf.has(id));
    const t = want === undefined ? undefined : tableOf.get(want);
    if (t !== undefined) demand[t] += 1;
  }
  const order = lineup.map((_, t) => t).sort((a, b) => demand[b] - demand[a] || a - b);
  const planned = lineup.map(() => 0);
  order.forEach((t, i) => {
    planned[t] = night.planned[i];
  });
  const cubes = lineup.map((id) => night.cubes.indexOf(id));
  const bounds = tableBounds(avoidTable, cubes, night.lo, night.hi);
  const target = fewestAvoided(avoidTable, cubes, bounds.lo, bounds.hi);
  const inBounds = planned.every((size, t) => size >= bounds.lo[t] && size <= bounds.hi[t]);
  if (inBounds && fewestAvoided(avoidTable, cubes, planned, planned) === target) {
    return { planned, sizes: [...planned], target, note: null };
  }
  const sizes = fitSizes(avoidTable, cubes, planned, order, bounds.lo, bounds.hi, target);
  const moved = lineup.filter((_, t) => sizes[t] !== planned[t]);
  return { planned, sizes, target, note: note(inBounds ? 'sizes-moved-for-avoids' : 'sizes-moved-for-locks', true, [], moved) };
}

/** One SeatPlayer per player, in id order. Tables are indexes into the lineup; ranks are ballot ranks. */
function seatInput(night: Night, tableOf: ReadonlyMap<CubeId, number>): SeatPlayer[] {
  return night.players.map((p) => {
    const ranking: number[] = [];
    const ranks: number[] = [];
    p.ranking.forEach((id, r) => {
      const t = tableOf.get(id);
      if (t === undefined) return;
      ranking.push(t);
      ranks.push(r + 1);
    });
    const avoid: number[] = [];
    for (const id of p.avoid) {
      const t = tableOf.get(id);
      if (t !== undefined && !avoid.includes(t)) avoid.push(t);
    }
    const lock = p.lock === null ? -1 : (tableOf.get(p.lock) ?? -1);
    return { id: p.id, ranking, ranks, avoid, priority: p.priority, draw: p.draw, lock };
  });
}

/** The protection line: locked first, then more priority, fewer marks on running Cubes, the lower draw, the smaller id. */
function protectionLine(players: readonly SeatPlayer[]): number[] {
  return players
    .map((_, i) => i)
    .sort((a, b) => {
      const x = players[a];
      const y = players[b];
      return Number(y.lock >= 0) - Number(x.lock >= 0) || y.priority - x.priority || x.avoid.length - y.avoid.length || x.draw - y.draw || byText(x.id, y.id);
    });
}

/** Tables in lineup order, numbered from 1, with seats in seat order: the featured player, then the 'seat' draw, then id. */
function seatTables(night: Night, lineup: readonly CubeId[], run: SeatRun): Seating {
  const featured = night.featured?.playerId ?? null;
  const first = night.players.map((p) => Number(p.id === featured));
  const draw = night.players.map((p) => drawNumber(night.seed, 'seat', p.id));
  const tables = lineup.map((cubeId, t): SeatedTable => {
    const here: number[] = [];
    run.placements.forEach((placement, i) => {
      if (placement.table === t) here.push(i);
    });
    here.sort((a, b) => first[b] - first[a] || draw[a] - draw[b] || byText(night.players[a].id, night.players[b].id));
    return { table: t + 1, cubeId, seats: here.map((i) => night.players[i].id) };
  });
  // Empty on every staging: the sizes always hold every player.
  const unseated = night.players.filter((_, i) => lineup[run.placements[i].table] === undefined).map((p) => p.id);
  return { tables, unseated };
}

// ---------- rows and reasons ----------

/** One row per seated player, sorted by table, then seat (ENGINE.md section 10). */
function seatRows(
  night: Night,
  count: CubeCount | null,
  choices: readonly LevelChoice[],
  lineup: readonly CubeId[],
  tableOf: ReadonlyMap<CubeId, number>,
  run: SeatRun,
  seating: Seating,
  line: readonly number[],
): SeatRow[] {
  const seatOf = new Map<PlayerId, number>();
  for (const table of seating.tables) table.seats.forEach((id, s) => seatOf.set(id, s + 1));
  const placeInLine = new Map(line.map((i, place): [number, number] => [i, place + 1]));
  const lostBy = notRunningBy(count, choices, lineup);
  const rows: SeatRow[] = [];
  night.players.forEach((p, i) => {
    const placement = run.placements[i];
    const cubeId = lineup[placement.table];
    const seat = seatOf.get(p.id);
    if (cubeId === undefined || seat === undefined) return;
    const rank = p.ranking.indexOf(cubeId) + 1;
    const code = reasonCode(night, p, cubeId, rank, lineup);
    const misses = code === 'featured' || code === 'locked' ? [] : missesFor(p, rank, placement, tableOf, lostBy);
    const line = code === 'forced-avoid' ? (placeInLine.get(i) ?? null) : null;
    rows.push({
      playerId: p.id,
      table: placement.table + 1,
      seat,
      cubeId,
      rank,
      avoided: p.avoid.includes(cubeId),
      carry: carryFor(p, cubeId, lineup),
      reason: { code, rank, ranked: p.ranking.length, misses, line },
    });
  });
  return rows.sort((a, b) => a.table - b.table || a.seat - b.seat);
}

/** The reason code, first match wins (ENGINE.md section 10). */
function reasonCode(night: Night, p: NightPlayer, cubeId: CubeId, rank: number, lineup: readonly CubeId[]): ReasonCode {
  if (night.featured !== null && night.featured.playerId === p.id) return 'featured';
  if (p.lock !== null) return 'locked';
  if (p.avoid.includes(cubeId)) return lineup.every((id) => p.avoid.includes(id)) ? 'avoids-all-running' : 'forced-avoid';
  if (!p.hasBallot) return 'no-ballot';
  if (p.ranking.length === 0) return 'no-ranking';
  if (rank === 1) return 'first-choice';
  return rank > 1 ? 'later-choice' : 'unranked';
}

/**
 * How each Cube that does not run lost (ENGINE.md section 10): the host's choice when the host set the
 * lineup or the presets filled every table. Else what set it apart from a running Cube it tied with, at
 * the exclusion that put it out or at an election that filled the last table before it: the draw when
 * the two were level on votes at every stage and on avoid marks, the marks when level on votes at every
 * stage; else the votes (an earlier count, or no running Cube on its votes).
 */
function notRunningBy(count: CubeCount | null, choices: readonly LevelChoice[], lineup: readonly CubeId[]): (cubeId: CubeId) => Miss['by'] {
  if (count === null || presetsFilled(count)) return () => 'host';
  const runs = (id: CubeId): boolean => lineup.includes(id);
  const by = new Map<CubeId, Miss['by']>();
  for (const choice of choices) {
    // A surplus picks among elected Cubes, and every one of them runs.
    if (choice.kind === 'surplus') continue;
    if (choice.kind === 'exclude') {
      by.set(choice.cube, choice.drawn.some(runs) ? 'draw' : choice.level.some(runs) ? 'avoids' : 'votes');
      continue;
    }
    // The elected Cube runs; a level Cube still hopeful when the tables filled lost to it.
    for (const id of choice.level) if (!runs(id) && by.get(id) !== 'draw') by.set(id, choice.drawn.includes(id) ? 'draw' : 'avoids');
  }
  for (const stage of count.stages) {
    const action = stage.action;
    if (action.kind === 'exclude' && action.why === 'avoids') by.set(action.cube, 'avoids');
  }
  return (cubeId) => by.get(cubeId) ?? 'votes';
}

/** One miss per ranked Cube above the seat (every ranked Cube when the seat is unranked), best first. */
function missesFor(
  p: NightPlayer,
  rank: number,
  placement: Placement,
  tableOf: ReadonlyMap<CubeId, number>,
  lostBy: (cubeId: CubeId) => Miss['by'],
): Miss[] {
  const misses: Miss[] = [];
  const above = rank > 0 ? rank - 1 : p.ranking.length;
  for (let r = 0; r < above; r += 1) {
    const cubeId = p.ranking[r];
    const t = tableOf.get(cubeId);
    if (t === undefined) {
      misses.push(miss(cubeId, r + 1, 'not-running', lostBy(cubeId)));
      continue;
    }
    // A player claims each running Cube they ranked while unseated, so a pass record exists for it.
    const record = placement.misses.find((m) => m.table === t);
    if (record?.why === 'full') misses.push(miss(cubeId, r + 1, 'full', null, record.lostTo, record.claimants, record.open));
    else if (record?.why === 'held') misses.push(miss(cubeId, r + 1, 'held', null));
  }
  return misses;
}

/** forced-avoid: players who sit at a Cube they marked (relaxed players and dirty locks); lock-on-avoided: dirty locks. */
function avoidNotes(night: Night, rows: readonly SeatRow[]): StageNote[] {
  const avoided = new Set(rows.filter((row) => row.avoided).map((row) => row.playerId));
  const forced = night.players.filter((p) => avoided.has(p.id)).map((p) => p.id);
  const dirty = night.players.filter((p) => p.lock !== null && p.avoid.includes(p.lock)).map((p) => p.id);
  const notes: StageNote[] = [];
  if (forced.length > 0) notes.push(note('forced-avoid', true, forced, [], [forced.length]));
  if (dirty.length > 0) notes.push(note('lock-on-avoided', true, dirty));
  return notes;
}

/**
 * How the Cubes that run were chosen: host when the host set the lineup or the presets filled every
 * table; no-ballots when no ballot ranked a Cube; tie when one table runs and the last exclusion's tie,
 * settled by the draw or by marks, held the running Cube; else vote.
 */
function lineupByOf(count: CubeCount | null, lineup: readonly CubeId[]): LineupBy {
  if (count === null || presetsFilled(count)) return 'host';
  if (count.valid === 0) return 'no-ballots';
  if (lineup.length === 1) {
    const tie = lastExclusionTie(count);
    if (tie !== null && tie.by !== 'earlier-count' && tie.cubes.includes(lineup[0])) return 'tie';
  }
  return 'vote';
}

function lastExclusionTie(count: CubeCount): CountTie | null {
  for (let s = count.stages.length - 1; s >= 0; s -= 1) {
    const action = count.stages[s].action;
    if (action.kind === 'exclude') return action.tie;
  }
  return null;
}

/** One tally per Cube on offer, in offer order: its votes from cubeVotes, then what the staging did with it. */
function talliesOf(night: Night, lineup: readonly CubeId[], rows: readonly SeatRow[]): CubeTally[] {
  const preset = new Set([...night.presets, ...(night.hostLineup ?? [])]);
  return cubeVotes(night).map((vote) => {
    const here = rows.filter((row) => row.cubeId === vote.cubeId);
    return {
      ...vote,
      runs: lineup.includes(vote.cubeId),
      preset: preset.has(vote.cubeId),
      seated: here.length,
      seatedFirst: here.filter((row) => row.rank === 1).length,
    };
  });
}

// ---------- alternatives ----------

/**
 * The host's alternatives in their order, at most one per set of Cubes, each priced: fewer-avoids, then
 * runner-up. Also the fewer-avoids-lineup note, which comes only with its alternative.
 */
function alternativesFor(
  night: Night,
  count: CubeCount,
  marks: number[],
  avoidTable: AvoidTable,
  lineup: readonly CubeId[],
  totals: StagingTotals,
): { alternatives: Alternative[]; note: StageNote | null } {
  const alternatives: Alternative[] = [];
  const seen = new Set<string>();
  const add = (kind: Alternative['kind'], alt: CubeId[]): Alternative | null => {
    const key = JSON.stringify([...alt].sort(byText));
    if (seen.has(key)) return null;
    seen.add(key);
    const out = lineup.filter((id) => !alt.includes(id));
    const entry: Alternative = { kind, lineup: alt, out, in: alt.filter((id) => !lineup.includes(id)), price: priceOf(night, alt) };
    alternatives.push(entry);
    return entry;
  };
  let fewerNote: StageNote | null = null;
  const fewer = fewerAvoidsCount(night, marks, avoidTable, totals.avoided);
  const entry = fewer === null ? null : add('fewer-avoids', featuredFirst(night, fewer));
  if (fewer !== null && entry !== null) {
    // The Cubes it adds in that count's order, then the Cubes it drops in lineup order.
    const added = fewer.filter((id) => !lineup.includes(id));
    const dropped = lineup.filter((id) => !fewer.includes(id));
    const counts = [added.length, totals.avoided, entry.price.avoided, totals.first, entry.price.first];
    fewerNote = note('fewer-avoids-lineup', true, [], [...added, ...dropped], counts);
  }
  const runnerUp = runnerUpLineup(night, count, lineup);
  if (runnerUp !== null) add('runner-up', runnerUp);
  return { alternatives, note: fewerNote };
}

/**
 * The Cubes the count elects when held to the lineups with the fewest avoided seats (M) among every
 * lineup of k Cubes that holds the presets. Null when some Cubes do not sit out, or this staging
 * already seats only M players at Cubes they marked.
 */
function fewerAvoidsCount(night: Night, marks: number[], avoidTable: AvoidTable, avoided: number): CubeId[] | null {
  if (night.k >= night.cubes.length) return null;
  let presetMask = 0;
  for (const id of night.presets) presetMask |= 1 << night.cubes.indexOf(id);
  const deficits = lineupDeficits(avoidTable, night.k, presetMask, night.lo, night.hi);
  let fewest = Infinity;
  for (const deficit of deficits) fewest = Math.min(fewest, deficit.fewest);
  if (!(avoided > fewest)) return null;
  const family = deficits.filter((deficit) => deficit.fewest === fewest).map((deficit) => deficit.mask);
  const elected = countCubes(countArgs(night, marks, family)).elected;
  return elected.length === night.k ? elected : null;
}

/** The lineup with the last elected Cube that is not a preset swapped for the strongest Cube left out, at the same table. */
function runnerUpLineup(night: Night, count: CubeCount, lineup: readonly CubeId[]): CubeId[] | null {
  if (night.k >= night.cubes.length) return null;
  const out = [...count.elected].reverse().find((id) => !night.presets.includes(id));
  const into = count.runnersUp[0];
  if (out === undefined || into === undefined || lineup.includes(into)) return null;
  return lineup.map((id) => (id === out ? into : id));
}

/** What a lineup gives: the same night staged with it as the host lineup and alternatives off. */
function priceOf(night: Night, lineup: CubeId[]): Price {
  const staged = stageNight({ ...night, hostLineup: lineup, rule: 'host-lineup', notes: [] }, false);
  return { first: staged.totals.first, avoided: staged.totals.avoided, unranked: staged.totals.unranked };
}
