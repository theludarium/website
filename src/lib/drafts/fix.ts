// Check and fix tools for a seating as it stands, staged or edited by hand: what blocks it, what the
// host should see, the rows to store, moves, swaps, adds, host edits and what changed. Pure.
// Spec: docs/drafts/SPEC.md; ENGINE.md sections 3, 10 and 11.
//
// Every tool but diffSeatings and editSeating reads the input again with readNight and answers its
// refusal when it has one. No input is changed: seatings and staged rows are copied before use.
import { avoidTableFor, fewestAvoided } from './avoids.ts';
import { carryFor, inputKey, readNight, stagingTotals } from './night.ts';
import { POD_MAX, POD_MIN } from './plan.ts';
import type {
  AddOption,
  CheckCode,
  CubeId,
  EditError,
  EditErrorCode,
  MoveBlockCode,
  MoveCheck,
  MoveOption,
  MoveWarningCode,
  Night,
  NightPlayer,
  PlayerId,
  ReasonCode,
  SeatChange,
  SeatedTable,
  Seating,
  SeatingBlockCode,
  SeatingEdit,
  SeatingProblem,
  SeatingWarningCode,
  SeatReason,
  SeatRow,
  StageError,
  StageInput,
  StageResult,
  StagingCheck,
  SwapOption,
} from './types.ts';

/** One plain sentence for each refusal of editSeating, for the host. */
export const EDIT_MESSAGES = {
  'unknown-player': 'That player is not in this seat plan.',
  'already-in': 'That player is already in this seat plan.',
  'unknown-table': 'There is no pod with that number.',
  'same-table': 'Pick a different pod.',
  'same-player': 'Pick two different players.',
  'unknown-cube': 'That Cube is not on offer.',
  'cube-in-use': 'Another pod already has that Cube.',
} as const satisfies Record<EditErrorCode, string>;

/** One plain sentence for each block and warning the check tools return, for the host. */
export const CHECK_MESSAGES = {
  'bad-table': 'Pods must be numbered 1, 2, 3 and on, in order.',
  'unknown-cube': 'A pod has a Cube that is not on offer.',
  'cube-twice': 'Two pods have the same Cube.',
  'table-too-small': 'A pod has fewer than 2 players.',
  'unknown-player': 'A player named here is not in this draft.',
  'seated-twice': 'A player appears more than once.',
  unseated: 'Some players have no seat.',
  'table-small': 'A pod has fewer than 6 players.',
  'table-large': 'A pod has more than 10 players.',
  'lock-broken': 'A placed player is not at their Cube.',
  'featured-moved': 'The featured player is not at pod 1, seat 1.',
  'more-avoided': 'More players sit at Cubes they avoid than these pods need.',
  'unknown-table': 'There is no pod with that number.',
  'same-table': 'The player is already at that pod.',
  avoided: 'The player marked that Cube to avoid.',
  locked: 'The player is placed at another Cube.',
  featured: 'The player has the featured seat.',
} as const satisfies Record<CheckCode, string>;

// ---------- small helpers ----------

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

const sizesOf = (seating: Seating): number[] => seating.tables.map((table) => table.seats.length);

function problem<Code>(code: Code, players: PlayerId[] = [], tables: number[] = []): SeatingProblem<Code> {
  return { code, players, tables };
}

/** Index of the first table that seats the player, or -1 when they sit at none. */
function tableIndexOf(seating: Seating, playerId: PlayerId): number {
  return seating.tables.findIndex((table) => table.seats.includes(playerId));
}

/** Index of the first table with this number, or -1. */
function tableNumbered(seating: Seating, number: number): number {
  return seating.tables.findIndex((table) => table.table === number);
}

function playersById(night: Night): Map<PlayerId, NightPlayer> {
  return new Map(night.players.map((player): [PlayerId, NightPlayer] => [player.id, player]));
}

/** A seat's cost for the fix tools: the rank there, C + 1 where unranked, C + 2 on a Cube the player marked. */
function seatCost(player: NightPlayer, cubeId: CubeId, cubeCount: number): number {
  if (player.avoid.includes(cubeId)) return cubeCount + 2;
  const rank = player.ranking.indexOf(cubeId) + 1;
  return rank > 0 ? rank : cubeCount + 1;
}

// ---------- checkStaging ----------

/**
 * Checks a seating as it stands against the input as it is now (ENGINE.md section 11): the blocks that
 * stop it firing, the warnings the host may accept, the rows to store, the totals, and how the Cubes
 * that run were chosen. staged is the staging the seating came from, or null; its reasons are kept
 * only while they are still true.
 */
export function checkStaging(input: StageInput, seating: Seating, staged: StageResult | null): StagingCheck | StageError {
  const night = readNight(input);
  if ('error' in night) return night;
  return checkNight(night, seating, staged);
}

function checkNight(night: Night, seating: Seating, staged: StageResult | null): StagingCheck {
  const running = seating.tables.map((table) => table.cubeId);
  const stagedCubes = staged === null ? [] : staged.seating.tables.map((table) => table.cubeId);
  // The tables hold the staging's Cubes when the two lists match in any table order.
  const sameCubes = staged !== null && sameList([...stagedCubes].sort(byText), [...running].sort(byText));
  // A forced-avoid says no seating of these Cubes does better: a claim about the staging's Cubes and input only.
  const claimHolds = sameCubes && staged !== null && staged.inputKey === inputKey(night);
  const rows = seatRows(night, seating, staged, running, claimHolds);
  const blocks = seatingBlocks(night, seating);
  const rowOf = new Map(rows.map((row): [PlayerId, SeatRow] => [row.playerId, row]));
  const unseated = night.players.filter((player) => !rowOf.has(player.id)).map((player) => player.id);

  const warnings: SeatingProblem<SeatingWarningCode>[] = [];
  if (unseated.length > 0) warnings.push(problem('unseated', unseated));
  const numbersWhere = (keep: (size: number) => boolean): number[] =>
    seating.tables.filter((table) => keep(table.seats.length)).map((table) => table.table);
  const small = seating.tables.length > 1 ? numbersWhere((size) => size >= 2 && size < POD_MIN) : [];
  if (small.length > 0) warnings.push(problem('table-small', [], small));
  const large = numbersWhere((size) => size > POD_MAX);
  if (large.length > 0) warnings.push(problem('table-large', [], large));
  const broken = night.players.filter((player) => {
    const row = rowOf.get(player.id);
    return player.lock !== null && row !== undefined && row.cubeId !== player.lock;
  });
  if (broken.length > 0) warnings.push(problem('lock-broken', broken.map((player) => player.id)));
  const featuredRow = night.featured === null ? undefined : rowOf.get(night.featured.playerId);
  if (featuredRow !== undefined && (featuredRow.table !== 1 || featuredRow.seat !== 1)) {
    warnings.push(problem('featured-moved', [featuredRow.playerId], [featuredRow.table]));
  }

  const totals = stagingTotals(night, rows, seating.tables.length);
  if (blocks.length === 0 && unseated.length === 0) {
    const fewest = fewestAt(night, seating, running, rowOf);
    totals.fewestAvoided = fewest;
    if (totals.avoided > fewest) {
      const avoided = rows.filter((row) => row.avoided).map((row) => row.playerId);
      warnings.push(problem('more-avoided', avoided.sort(byText)));
    }
  }
  return { blocks, warnings, rows, totals, lineupBy: staged !== null && sameCubes ? staged.lineupBy : 'host' };
}

/**
 * Blocks in their order: bad-table, then per table unknown-cube or cube-twice and table-too-small,
 * then unknown-player and seated-twice, with ids sorted.
 */
function seatingBlocks(night: Night, seating: Seating): SeatingProblem<SeatingBlockCode>[] {
  const blocks: SeatingProblem<SeatingBlockCode>[] = [];
  const numbers = seating.tables.map((table) => table.table);
  if (numbers.some((number, i) => number !== i + 1)) blocks.push(problem('bad-table', [], numbers));
  const offered = new Set(night.cubes);
  const used = new Set<CubeId>();
  for (const table of seating.tables) {
    if (!offered.has(table.cubeId)) blocks.push(problem('unknown-cube', [], [table.table]));
    else if (used.has(table.cubeId)) blocks.push(problem('cube-twice', [], [table.table]));
    used.add(table.cubeId);
    if (table.seats.length < 2) blocks.push(problem('table-too-small', [], [table.table]));
  }
  const inFlight = new Set(night.players.map((player) => player.id));
  const times = new Map<PlayerId, number>();
  const named = [...seating.tables.flatMap((table) => table.seats), ...seating.unseated];
  for (const id of named) times.set(id, (times.get(id) ?? 0) + 1);
  const unknown = [...times.keys()].filter((id) => !inFlight.has(id)).sort(byText);
  if (unknown.length > 0) blocks.push(problem('unknown-player', unknown));
  const twice = [...times.keys()].filter((id) => (times.get(id) ?? 0) > 1).sort(byText);
  if (twice.length > 0) blocks.push(problem('seated-twice', twice));
  return blocks;
}

/** One row per seated input player, in table then seat order; a player seated twice gets the first seat. */
function seatRows(
  night: Night,
  seating: Seating,
  staged: StageResult | null,
  running: readonly CubeId[],
  claimHolds: boolean,
): SeatRow[] {
  const players = playersById(night);
  const stagedRow = new Map<PlayerId, SeatRow>();
  for (const row of staged === null ? [] : staged.rows) if (!stagedRow.has(row.playerId)) stagedRow.set(row.playerId, row);
  const rows: SeatRow[] = [];
  const done = new Set<PlayerId>();
  for (const table of seating.tables) {
    for (let i = 0; i < table.seats.length; i += 1) {
      const id = table.seats[i];
      const player = players.get(id);
      if (player === undefined || done.has(id)) continue;
      done.add(id);
      const rank = player.ranking.indexOf(table.cubeId) + 1;
      rows.push({
        playerId: id,
        table: table.table,
        seat: i + 1,
        cubeId: table.cubeId,
        rank,
        avoided: player.avoid.includes(table.cubeId),
        carry: carryFor(player, table.cubeId, running),
        reason: reasonNow(night, player, table.cubeId, rank, running, stagedRow.get(id) ?? null, claimHolds),
      });
    }
  }
  return rows;
}

/**
 * Rules 1 to 4 of ENGINE.md section 11 for one seated player. The staged reason is kept only when the
 * code, the rank and the Cubes it misses are what the input gives now and every miss still fits the
 * Cubes at the tables; a forced-avoid also needs the staging's Cubes and input (claimHolds).
 */
function reasonNow(
  night: Night,
  player: NightPlayer,
  cubeId: CubeId,
  rank: number,
  running: readonly CubeId[],
  before: SeatRow | null,
  claimHolds: boolean,
): SeatReason {
  const ranked = player.ranking.length;
  const fresh = (code: ReasonCode): SeatReason => ({ code, rank, ranked, misses: [], line: null });
  if (before === null) return fresh('host-seated');
  if (before.cubeId !== cubeId) return fresh('host-moved');
  const code = codeNow(night, player, cubeId, rank, running);
  const staged = before.reason;
  // The Cubes the reason would miss: every ranked Cube above the seat, best first (none for a preset seat).
  const preset = code === 'featured' || code === 'locked';
  const above = preset ? [] : rank > 0 ? player.ranking.slice(0, rank - 1) : player.ranking;
  const same = code === staged.code && rank === staged.rank && sameList(staged.misses.map((miss) => miss.cubeId), above);
  // A Cube missed as not running is at no table; any other Cube missed is at one.
  const fits = staged.misses.every((miss) => (miss.why === 'not-running') !== running.includes(miss.cubeId));
  if (same && fits && (code !== 'forced-avoid' || claimHolds)) {
    return { code, rank, ranked, misses: staged.misses.map((miss) => ({ ...miss })), line: staged.line };
  }
  // Only a staging can claim that no seating does better.
  return fresh(code === 'forced-avoid' ? 'avoided-after-change' : code);
}

/** The reason code of ENGINE.md section 10, first match wins. running: the Cubes at the tables. */
function codeNow(night: Night, player: NightPlayer, cubeId: CubeId, rank: number, running: readonly CubeId[]): ReasonCode {
  if (night.featured !== null && night.featured.playerId === player.id) return 'featured';
  if (player.lock !== null) return 'locked';
  if (player.avoid.includes(cubeId)) {
    return running.every((id) => player.avoid.includes(id)) ? 'avoids-all-running' : 'forced-avoid';
  }
  if (!player.hasBallot) return 'no-ballot';
  if (player.ranking.length === 0) return 'no-ranking';
  if (rank === 1) return 'first-choice';
  return rank > 1 ? 'later-choice' : 'unranked';
}

/**
 * Fewest avoided seats for the Cubes at these tables at the sizes as they stand, keeping only the
 * locks the seating keeps: a locked player seated at another Cube than their lock (moved by the host,
 * or their lock Cube no longer runs) counts as unlocked. The seating is then one of the seatings
 * counted, so avoided is never below the answer. Called only with no block and nobody unseated, so
 * every input player has a row.
 */
function fewestAt(night: Night, seating: Seating, running: readonly CubeId[], rowOf: ReadonlyMap<PlayerId, SeatRow>): number {
  const players = night.players.map((player) =>
    player.lock !== null && rowOf.get(player.id)?.cubeId !== player.lock ? { ...player, lock: null } : player,
  );
  const table = avoidTableFor({ ...night, players });
  const sizes = sizesOf(seating);
  return fewestAvoided(table, running.map((id) => night.cubes.indexOf(id)), sizes, sizes);
}

// ---------- moves ----------

/**
 * What moving one player to the end of one table would do. Blocked (ok false, numbers 0, totalsAfter
 * null) for a player not in the input, a table that does not exist, or the table they sit at. A player
 * at no table (a walk-up) may move to any table.
 */
export function checkMove(input: StageInput, seating: Seating, playerId: PlayerId, toTable: number): MoveCheck | StageError {
  const night = readNight(input);
  if ('error' in night) return night;
  return moveCheck(night, seating, playerId, toTable);
}

function moveCheck(night: Night, seating: Seating, playerId: PlayerId, toTable: number): MoveCheck {
  const player = playersById(night).get(playerId);
  const from = tableIndexOf(seating, playerId);
  const to = tableNumbered(seating, toTable);
  const blocks: MoveBlockCode[] = [];
  if (player === undefined) blocks.push('unknown-player');
  if (to < 0) blocks.push('unknown-table');
  else if (from === to) blocks.push('same-table');
  if (player === undefined || blocks.length > 0) {
    const zeros = { rankNow: 0, rankAfter: 0, avoidedAfter: false, carryAfter: 0 };
    return { ok: false, blocks, warnings: [], ...zeros, sizesAfter: sizesOf(seating), totalsAfter: null };
  }
  const moved: Seating = {
    tables: seating.tables.map((table, i) => {
      const others = table.seats.filter((id) => id !== playerId);
      return { table: table.table, cubeId: table.cubeId, seats: i === to ? [...others, playerId] : others };
    }),
    unseated: seating.unseated.filter((id) => id !== playerId),
  };
  const check = checkNight(night, moved, null);
  const cubeId = seating.tables[to].cubeId;
  const sizesAfter = sizesOf(moved);
  const warnings: MoveWarningCode[] = [];
  if (player.avoid.includes(cubeId)) warnings.push('avoided');
  if (player.lock !== null && player.lock !== cubeId) warnings.push('locked');
  if (night.featured !== null && night.featured.playerId === playerId) warnings.push('featured');
  if (sizesAfter[to] > POD_MAX) warnings.push('table-large');
  // The old table and the new one are two tables, so the rule's "more than one table" always holds here.
  if (from >= 0 && sizesAfter[from] < POD_MIN) warnings.push('table-small');
  if (check.warnings.some((warning) => warning.code === 'more-avoided')) warnings.push('more-avoided');
  return {
    ok: true,
    blocks,
    warnings,
    rankNow: from >= 0 ? player.ranking.indexOf(seating.tables[from].cubeId) + 1 : 0,
    rankAfter: player.ranking.indexOf(cubeId) + 1,
    avoidedAfter: player.avoid.includes(cubeId),
    carryAfter: carryFor(player, cubeId, moved.tables.map((table) => table.cubeId)),
    sizesAfter,
    totalsAfter: check.totals,
  };
}

/**
 * Every other table a player could move to, as checkMove sees it, best for them first: by seat cost
 * (rank; unranked C + 1; avoided C + 2), then table number. Every table for a player at none; [] for
 * a player not in the input.
 */
export function moveOptions(input: StageInput, seating: Seating, playerId: PlayerId): MoveOption[] | StageError {
  const night = readNight(input);
  if ('error' in night) return night;
  const player = playersById(night).get(playerId);
  if (player === undefined) return [];
  const options: MoveOption[] = [];
  for (const table of seating.tables) {
    const move = moveCheck(night, seating, playerId, table.table);
    if (!move.ok) continue;
    const { rankAfter: rank, avoidedAfter: avoided, warnings } = move;
    options.push({ table: table.table, cubeId: table.cubeId, rank, avoided, warnings });
  }
  const cost = (option: MoveOption): number => seatCost(player, option.cubeId, night.cubes.length);
  return options.sort((a, b) => cost(a) - cost(b) || a.table - b.table);
}

// ---------- swaps and adds ----------

/**
 * Seat trades for one seated, unlocked player: every unlocked player at another table, when neither
 * would move onto a Cube they marked. Gains are seat cost steps. Both gain first, then neither loses,
 * then the rest; then the larger total gain, the larger smaller gain, table number and id. [] for a
 * player not in the input, at no table, or locked.
 */
export function potentialSwaps(input: StageInput, seating: Seating, playerId: PlayerId): SwapOption[] | StageError {
  const night = readNight(input);
  if ('error' in night) return night;
  const players = playersById(night);
  const me = players.get(playerId);
  const mine = tableIndexOf(seating, playerId);
  if (me === undefined || mine < 0 || me.lock !== null) return [];
  const myCube = seating.tables[mine].cubeId;
  const cubeCount = night.cubes.length;
  const options: SwapOption[] = [];
  for (let t = 0; t < seating.tables.length; t += 1) {
    const there = seating.tables[t];
    if (t === mine || me.avoid.includes(there.cubeId)) continue;
    for (const otherId of there.seats) {
      const other = players.get(otherId);
      if (other === undefined || otherId === playerId || other.lock !== null || other.avoid.includes(myCube)) continue;
      options.push({
        with: otherId,
        table: there.table,
        myRankThere: me.ranking.indexOf(there.cubeId) + 1,
        theirRankHere: other.ranking.indexOf(myCube) + 1,
        myGain: seatCost(me, myCube, cubeCount) - seatCost(me, there.cubeId, cubeCount),
        theirGain: seatCost(other, there.cubeId, cubeCount) - seatCost(other, myCube, cubeCount),
      });
    }
  }
  const tier = (o: SwapOption): number => (o.myGain > 0 && o.theirGain > 0 ? 0 : o.myGain >= 0 && o.theirGain >= 0 ? 1 : 2);
  return options.sort(
    (a, b) =>
      tier(a) - tier(b) ||
      b.myGain + b.theirGain - (a.myGain + a.theirGain) ||
      Math.min(b.myGain, b.theirGain) - Math.min(a.myGain, a.theirGain) ||
      a.table - b.table ||
      byText(a.with, b.with),
  );
}

/**
 * Players who could join a table: every input player not at it who did not mark its Cube, locked
 * players only when it holds their lock Cube. Players at no table first, then rank here (unranked
 * last), then the least happy where they sit, then draw number and id. [] for a table that does not exist.
 */
export function potentialAdds(input: StageInput, seating: Seating, table: number): AddOption[] | StageError {
  const night = readNight(input);
  if ('error' in night) return night;
  const target = tableNumbered(seating, table);
  if (target < 0) return [];
  const here: SeatedTable = seating.tables[target];
  const cubeCount = night.cubes.length;
  const draw = new Map<PlayerId, number>();
  const options: AddOption[] = [];
  for (const player of night.players) {
    const at = tableIndexOf(seating, player.id);
    if (at === target || player.avoid.includes(here.cubeId)) continue;
    if (player.lock !== null && player.lock !== here.cubeId) continue;
    const from = at >= 0 ? seating.tables[at] : null;
    draw.set(player.id, player.draw);
    options.push({
      player: player.id,
      from: from === null ? null : from.table,
      rankHere: player.ranking.indexOf(here.cubeId) + 1,
      costNow: from === null ? cubeCount + 3 : seatCost(player, from.cubeId, cubeCount),
      // A player at no table leaves no table small; with one table, anyone not at it sits at no table.
      leavesSmall: from !== null && from.seats.length - 1 < POD_MIN,
      makesBig: here.seats.length + 1 > POD_MAX,
    });
  }
  const rankOrder = (rank: number): number => (rank > 0 ? rank : cubeCount + 1);
  return options.sort(
    (a, b) =>
      Number(a.from !== null) - Number(b.from !== null) ||
      rankOrder(a.rankHere) - rankOrder(b.rankHere) ||
      b.costNow - a.costNow ||
      (draw.get(a.player) ?? 0) - (draw.get(b.player) ?? 0) ||
      byText(a.player, b.player),
  );
}

// ---------- seatings ----------

/**
 * Every player whose table number or Cube differs between two seatings, by id. null: not at a table.
 * Seat changes inside a table are not listed.
 */
export function diffSeatings(before: Seating, after: Seating): SeatChange[] {
  const was = placesOf(before);
  const now = placesOf(after);
  const ids = [...new Set([...was.keys(), ...now.keys()])].sort(byText);
  const changes: SeatChange[] = [];
  for (const id of ids) {
    const from = was.get(id) ?? null;
    const to = now.get(id) ?? null;
    if (from !== null && to !== null && from.table === to.table && from.cubeId === to.cubeId) continue;
    changes.push({ playerId: id, from, to });
  }
  return changes;
}

/** Where each player sits: the table number and Cube of the first table that seats them. */
function placesOf(seating: Seating): Map<PlayerId, { table: number; cubeId: CubeId }> {
  const places = new Map<PlayerId, { table: number; cubeId: CubeId }>();
  for (const table of seating.tables) {
    for (const id of table.seats) if (!places.has(id)) places.set(id, { table: table.table, cubeId: table.cubeId });
  }
  return places;
}

/**
 * Applies one host edit (ENGINE.md section 11) and returns a new seating with tables numbered 1 to T
 * in their order, or the first refusal of that edit. The seating given is never changed.
 */
export function editSeating(seating: Seating, edit: SeatingEdit, cubesOnOffer: readonly CubeId[]): Seating | EditError {
  const tables = seating.tables.map((table) => ({ cubeId: table.cubeId, seats: [...table.seats] }));
  let unseated = [...seating.unseated];
  const refuse = (error: EditErrorCode): EditError => ({ error });
  const done = (): Seating => ({
    tables: tables.map((table, i) => ({ table: i + 1, cubeId: table.cubeId, seats: table.seats })),
    unseated,
  });
  const numbered = (number: number): number => tableNumbered(seating, number);
  const seatedAt = (id: PlayerId): number => tableIndexOf(seating, id);
  const known = (id: PlayerId): boolean => seatedAt(id) >= 0 || unseated.includes(id);
  // Takes every mention of the player out, at tables and among the unseated.
  const takeOut = (id: PlayerId): void => {
    for (const table of tables) table.seats = table.seats.filter((seated) => seated !== id);
    unseated = unseated.filter((waiting) => waiting !== id);
  };
  const offered = (cubeId: CubeId): boolean => cubesOnOffer.includes(cubeId);

  switch (edit.kind) {
    case 'add-player': {
      if (known(edit.playerId)) return refuse('already-in');
      unseated.push(edit.playerId);
      return done();
    }
    case 'remove-player': {
      if (!known(edit.playerId)) return refuse('unknown-player');
      takeOut(edit.playerId);
      return done();
    }
    case 'seat': {
      if (!known(edit.playerId)) return refuse('unknown-player');
      const to = numbered(edit.table);
      if (to < 0) return refuse('unknown-table');
      if (seatedAt(edit.playerId) === to) return refuse('same-table');
      takeOut(edit.playerId);
      tables[to].seats.push(edit.playerId);
      return done();
    }
    case 'unseat': {
      if (seatedAt(edit.playerId) < 0) return refuse('unknown-player');
      takeOut(edit.playerId);
      unseated.push(edit.playerId);
      return done();
    }
    case 'swap': {
      if (edit.a === edit.b) return refuse('same-player');
      const at = seatedAt(edit.a);
      const bt = seatedAt(edit.b);
      if (at < 0 || bt < 0) return refuse('unknown-player');
      const aSeat = tables[at].seats.indexOf(edit.a);
      const bSeat = tables[bt].seats.indexOf(edit.b);
      tables[at].seats[aSeat] = edit.b;
      tables[bt].seats[bSeat] = edit.a;
      return done();
    }
    case 'set-cube': {
      const t = numbered(edit.table);
      if (t < 0) return refuse('unknown-table');
      if (!offered(edit.cubeId)) return refuse('unknown-cube');
      if (tables.some((table, i) => i !== t && table.cubeId === edit.cubeId)) return refuse('cube-in-use');
      tables[t].cubeId = edit.cubeId;
      return done();
    }
    case 'add-table': {
      if (!offered(edit.cubeId)) return refuse('unknown-cube');
      if (tables.some((table) => table.cubeId === edit.cubeId)) return refuse('cube-in-use');
      tables.push({ cubeId: edit.cubeId, seats: [] });
      return done();
    }
    case 'remove-table': {
      const t = numbered(edit.table);
      if (t < 0) return refuse('unknown-table');
      unseated.push(...tables[t].seats);
      tables.splice(t, 1);
      return done();
    }
    case 'swap-tables': {
      const a = numbered(edit.a);
      const b = numbered(edit.b);
      if (a < 0 || b < 0) return refuse('unknown-table');
      if (a === b) return refuse('same-table');
      const first = tables[a];
      tables[a] = tables[b];
      tables[b] = first;
      return done();
    }
  }
  // Only an edit of a kind types.ts does not list gets here. It names no table this seating has.
  return refuse('unknown-table');
}

/**
 * The seating less every player it names who is not in `input.players`, each taken out as the
 * `remove-player` edit does: tables keep their Cubes and their order, and nobody else moves (once
 * anyone is taken out, tables are numbered 1 to T, as every edit leaves them). With nobody gone the
 * answer is an equal copy. Fire and the host's review both check this seating, so the
 * page shows what the server will seat. Never throws, and the seating given is never changed.
 */
export function seatingInFlight(input: StageInput, seating: Seating): Seating {
  const inFlight = new Set<PlayerId>();
  for (const player of Array.isArray(input?.players) ? input.players : []) inFlight.add(player?.id);
  const cubeIds = (Array.isArray(input?.cubes) ? input.cubes : []).map((cube) => cube?.id);
  const tables = (Array.isArray(seating?.tables) ? seating.tables : []).filter((table) => typeof table === 'object' && table !== null);
  let next: Seating = {
    tables: tables.map((table) => ({ table: table.table, cubeId: table.cubeId, seats: Array.isArray(table.seats) ? [...table.seats] : [] })),
    unseated: Array.isArray(seating?.unseated) ? [...seating.unseated] : [],
  };
  // The ids are read once, before any edit, so the loop ends after one pass over the plan as given.
  const named = new Set<PlayerId>([...next.tables.flatMap((table) => table.seats), ...next.unseated]);
  for (const id of named) {
    if (inFlight.has(id)) continue;
    const edited = editSeating(next, { kind: 'remove-player', playerId: id }, cubeIds);
    if (!('error' in edited)) next = edited;
  }
  return next;
}
