// Reads the staging input for the Cube drafts engine: refusals in their check order, the table plan,
// cleaned ballots and the notes found on the way; plus carry, votes per Cube, totals and the input key. Pure.
// Spec: docs/drafts/SPEC.md; ENGINE.md sections 4, 7, 8, 9 and 10.
import { defaultPodCount, planSizes, POD_MAX, POD_MIN, sizeBounds } from './plan.ts';
import { drawNumber, hash32 } from './random.ts';
import type {
  CubeId,
  CubeVote,
  FlightPlayer,
  Night,
  NightPlayer,
  PlanRule,
  PlayerId,
  SeatRow,
  Seed,
  StageError,
  StageErrorCode,
  StageInput,
  StageNote,
  StageNoteCode,
  StagingTotals,
} from './types.ts';

/** What one flight may hold (ENGINE.md section 21). */
export const STAGE_LIMITS = { minPlayers: 2, maxPlayers: 120, maxCubes: 12, priorityCap: 3 } as const;

/** One plain sentence for each refusal, for the host, in the pages' words: pod, placed, seat plan. Codes keep the engine's words. */
export const STAGE_MESSAGES = {
  'bad-seed': 'The seed must be a whole number from 0 to 4294967295.',
  'no-cubes': 'Offer at least one Cube.',
  'too-many-cubes': 'Offer at most 12 Cubes.',
  'duplicate-cube': 'A Cube is listed twice.',
  'too-few-players': 'A seat plan needs at least 2 players.',
  'too-many-players': 'A seat plan holds at most 120 players.',
  'duplicate-player': 'A player is listed twice.',
  'unknown-player': 'A placed or featured player is not in this draft.',
  'unknown-cube': 'A placed player, the featured seat, or the Cube slate names a Cube that is not on offer.',
  'lock-conflict': 'A player is placed at two different Cubes.',
  'empty-lineup': 'A Cube slate needs at least one Cube.',
  'bad-pod-count': 'The number of pods must be a whole number of at least 1.',
  'too-few-cubes': 'Each pod needs its own Cube. Offer more Cubes or choose fewer pods.',
  'pods-lineup-mismatch': 'The number of pods and the Cube slate do not match.',
  'lock-outside-lineup': "A placed player's Cube is not in the Cube slate.",
  'locks-need-pods': 'Placed players name more Cubes than there are pods.',
  'pods-too-small': 'Each pod needs at least 2 players. Choose fewer pods.',
  'locks-overfill': 'Too many players are placed at one Cube for these pod sizes.',
} as const satisfies Record<StageErrorCode, string>;

/** Seeds are unsigned 32-bit whole numbers. */
const MAX_SEED = 4_294_967_295;

const refuse = (error: StageErrorCode): StageError => ({ error });

const note = (
  code: StageNoteCode,
  hostOnly: boolean,
  players: PlayerId[] = [],
  cubes: CubeId[] = [],
  counts: number[] = [],
): StageNote => ({ code, hostOnly, players, cubes, counts });

const byId = (a: FlightPlayer, b: FlightPlayer): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// ---------- reading the night ----------

/**
 * Checks the staging input in the order of ENGINE.md section 4 and returns the first refusal, or the
 * night: the table plan, every ballot cleaned (players sorted by id), the presets, and the plan and
 * avoid notes in their order. Never refuses a ballot.
 */
export function readNight(input: StageInput): Night | StageError {
  const { seed } = input;
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) return refuse('bad-seed');
  const cubes = input.cubes.map((cube) => cube.id);
  if (cubes.length === 0) return refuse('no-cubes');
  if (cubes.length > STAGE_LIMITS.maxCubes) return refuse('too-many-cubes');
  const offered = new Set(cubes);
  if (offered.size !== cubes.length) return refuse('duplicate-cube');
  const n = input.players.length;
  if (n < STAGE_LIMITS.minPlayers) return refuse('too-few-players');
  if (n > STAGE_LIMITS.maxPlayers) return refuse('too-many-players');
  const ids = new Set(input.players.map((player) => player.id));
  if (ids.size !== n) return refuse('duplicate-player');

  // The featured seat counts as a lock and is checked first. The same lock twice is fine.
  const featured = input.featured ?? null;
  const locks = input.locks ?? [];
  const lockOf = new Map<PlayerId, CubeId>();
  for (const lock of featured === null ? locks : [featured, ...locks]) {
    if (!ids.has(lock.playerId)) return refuse('unknown-player');
    if (!offered.has(lock.cubeId)) return refuse('unknown-cube');
    const had = lockOf.get(lock.playerId);
    if (had !== undefined && had !== lock.cubeId) return refuse('lock-conflict');
    lockOf.set(lock.playerId, lock.cubeId);
  }

  const lineup = input.lineup ?? null;
  if (lineup !== null) {
    if (lineup.length === 0) return refuse('empty-lineup');
    if (lineup.some((id) => !offered.has(id))) return refuse('unknown-cube');
    if (new Set(lineup).size !== lineup.length) return refuse('duplicate-cube');
  }
  const podCount = input.podCount ?? null;
  if (podCount !== null) {
    if (!Number.isInteger(podCount) || podCount < 1) return refuse('bad-pod-count');
    if (podCount > cubes.length) return refuse('too-few-cubes');
  }
  if (lineup !== null && podCount !== null && podCount !== lineup.length) return refuse('pods-lineup-mismatch');

  // The table count: the host's lineup, else the host's count, else the default held to one Cube a table.
  const wanted = defaultPodCount(n);
  const k = lineup !== null ? lineup.length : podCount !== null ? podCount : Math.min(wanted, cubes.length);
  let rule: PlanRule = 'aim-eight';
  if (lineup !== null) rule = 'host-lineup';
  else if (podCount !== null) rule = 'host-count';
  else if (k < wanted) rule = 'cubes-on-offer';
  else if (k === 1) rule = 'one-table';

  const lockedAt = new Map<CubeId, number>();
  for (const cubeId of lockOf.values()) lockedAt.set(cubeId, (lockedAt.get(cubeId) ?? 0) + 1);
  const lockCubes = cubes.filter((id) => lockedAt.has(id));
  if (lineup !== null && lockCubes.some((id) => !lineup.includes(id))) return refuse('lock-outside-lineup');
  if (lockCubes.length > k) return refuse('locks-need-pods');
  if (k > 1 && 2 * k > n) return refuse('pods-too-small');
  const { lo, hi } = sizeBounds(n, k);
  if (k > 1 && locksOverfill(lockCubes.map((id) => lockedAt.get(id) ?? 0), k, n, lo, hi)) return refuse('locks-overfill');

  const planned = planSizes(n, k);
  const players = [...input.players].sort(byId).map((player) => readPlayer(player, seed, offered, lockOf));
  // Presets always run: the featured Cube first, then the other lock Cubes in offer order.
  const presets = featured === null ? lockCubes : [featured.cubeId, ...lockCubes.filter((id) => id !== featured.cubeId)];
  return {
    seed,
    cubes,
    cubeNames: new Map(input.cubes.map((cube): [CubeId, string] => [cube.id, cube.name])),
    playerNames: new Map(players.map((player): [PlayerId, string] => [player.id, player.name])),
    players,
    n,
    featured: featured === null ? null : { playerId: featured.playerId, cubeId: featured.cubeId },
    presets,
    hostLineup: lineup === null ? null : [...lineup],
    k,
    rule,
    lo,
    hi,
    planned,
    notes: [...planNotes(n, cubes.length, k, rule, wanted, planned), ...avoidNotes(players, cubes.length)],
  };
}

/** True when the locked players cannot fit: a Cube holds more than hi, or the least sizes they force pass n. */
function locksOverfill(lockedAt: readonly number[], k: number, n: number, lo: number, hi: number): boolean {
  let least = lo * (k - lockedAt.length);
  for (const locked of lockedAt) {
    if (locked > hi) return true;
    least += Math.max(lo, locked);
  }
  return least > n;
}

/** One player with the ballot cleaned (ENGINE.md sections 7 and 8). */
function readPlayer(
  player: FlightPlayer,
  seed: Seed,
  offered: ReadonlySet<CubeId>,
  lockOf: ReadonlyMap<PlayerId, CubeId>,
): NightPlayer {
  const ballot = player.ballot ?? null;
  const marks = offeredOnce(ballot?.avoid, offered);
  // Marks on every Cube on offer say nothing about where to sit, so the ballot is read as if it had none.
  const setAside = marks.length === offered.size;
  const avoid = setAside ? [] : marks;
  // An avoid mark beats a rank on the same Cube.
  const ranking = offeredOnce(ballot?.ranking, offered).filter((id) => !avoid.includes(id));
  return {
    id: player.id,
    name: player.name,
    hasBallot: ballot !== null,
    ranking,
    avoid,
    setAside,
    priority: cleanPriority(player.priority),
    draw: drawNumber(seed, 'draw', player.id),
    lock: lockOf.get(player.id) ?? null,
  };
}

/** The Cubes on offer named in a list, first mention kept. Unknown ids and repeats are dropped. */
function offeredOnce(list: readonly CubeId[] | undefined, offered: ReadonlySet<CubeId>): CubeId[] {
  const kept: CubeId[] = [];
  if (!Array.isArray(list)) return kept;
  for (const id of list) if (offered.has(id) && !kept.includes(id)) kept.push(id);
  return kept;
}

/** A whole number from 0 to 3. Anything that is not a finite number is 0. */
function cleanPriority(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(STAGE_LIMITS.priorityCap, Math.max(0, Math.floor(value)));
}

/** Plan notes in their order: too-few-cubes, count-edge (default rule only), pod-large, small-pod (one table only). */
function planNotes(
  n: number,
  cubeCount: number,
  k: number,
  rule: PlanRule,
  wanted: number,
  planned: readonly number[],
): StageNote[] {
  const notes: StageNote[] = [];
  if (rule === 'cubes-on-offer') notes.push(note('too-few-cubes', false, [], [], [wanted]));
  if (rule !== 'host-count' && rule !== 'host-lineup') {
    const fewer = tablesFor(n - 1, cubeCount, k);
    const more = tablesFor(n + 1, cubeCount, k);
    if (fewer !== k || more !== k) notes.push(note('count-edge', true, [], [], [k, fewer, more]));
  }
  if (planned[0] > POD_MAX) notes.push(note('pod-large', false, [], [], [planned[0]]));
  // Fewer players than the usual smallest table, all at one table. Its sentence says there is one table, so
  // a host count or lineup that splits them over 2 tables gets no note (checkStaging warns table-small).
  if (k === 1 && n < POD_MIN) notes.push(note('small-pod', false, [], [], [n]));
  return notes;
}

/** The default table count for a room after the Cube limit. A room outside 2 to 120 players gives fallback. */
function tablesFor(players: number, cubeCount: number, fallback: number): number {
  if (players < STAGE_LIMITS.minPlayers || players > STAGE_LIMITS.maxPlayers) return fallback;
  return Math.min(defaultPodCount(players), cubeCount);
}

/** Avoid notes for the host: marks set aside, then marks on every Cube but one (3 or more Cubes on offer). */
function avoidNotes(players: readonly NightPlayer[], cubeCount: number): StageNote[] {
  const notes: StageNote[] = [];
  const everything = players.filter((player) => player.setAside).map((player) => player.id);
  if (everything.length > 0) notes.push(note('avoids-everything', true, everything));
  // Set-aside marks are empty here, so they never count as all but one.
  if (cubeCount >= 3) {
    const allButOne = players.filter((player) => player.avoid.length === cubeCount - 1).map((player) => player.id);
    if (allButOne.length > 0) notes.push(note('avoids-all-but-one', true, allButOne));
  }
  return notes;
}

// ---------- carry, votes and totals ----------

/**
 * The priority a player brings to the next flight if this seat fires, with running the Cubes at the
 * tables. First match wins: one more (at most 3) on a Cube they marked; unchanged when none of their
 * ranked Cubes runs; 0 at the best-ranked Cube of theirs that runs; otherwise one more (at most 3).
 */
export function carryFor(player: NightPlayer, cubeId: CubeId, running: readonly CubeId[]): number {
  const raised = Math.min(STAGE_LIMITS.priorityCap, player.priority + 1);
  if (player.avoid.includes(cubeId)) return raised;
  // Only Cubes that run count, so a long shot ranked first earns nothing.
  const best = player.ranking.find((id) => running.includes(id));
  if (best === undefined) return player.priority;
  return best === cubeId ? 0 : raised;
}

/**
 * Votes per Cube on offer, in offer order. byRank[r] counts the cleaned rankings with the Cube at rank
 * r + 1, one entry per Cube on offer, zeros included. avoids counts the marks that count: set-aside
 * marks do not. The staging tallies and the server's stored vote totals both come from here.
 */
export function cubeVotes(night: Night): CubeVote[] {
  const size = night.cubes.length;
  const indexOf = new Map(night.cubes.map((id, i): [CubeId, number] => [id, i]));
  const byRank = night.cubes.map(() => Array.from({ length: size }, () => 0));
  const avoids = night.cubes.map(() => 0);
  for (const player of night.players) {
    const ranked = Math.min(player.ranking.length, size);
    for (let r = 0; r < ranked; r += 1) {
      const i = indexOf.get(player.ranking[r]);
      if (i !== undefined) byRank[i][r] += 1;
    }
    for (const id of player.avoid) {
      const i = indexOf.get(id);
      if (i !== undefined) avoids[i] += 1;
    }
  }
  return night.cubes.map((cubeId, i) => ({ cubeId, byRank: byRank[i], avoids: avoids[i] }));
}

/**
 * Headline numbers for rows: each row counts once in first, second, third (third choice or lower),
 * unranked, noRanking or noBallot, and avoided counts the rows on a Cube their player marked.
 * players is the number of rows. fewestAvoided is left null for the caller to fill.
 */
export function stagingTotals(night: Night, rows: readonly SeatRow[], tables: number): StagingTotals {
  const byPlayer = new Map(night.players.map((player): [PlayerId, NightPlayer] => [player.id, player]));
  const totals: StagingTotals = {
    players: rows.length,
    tables,
    first: 0,
    second: 0,
    third: 0,
    unranked: 0,
    noRanking: 0,
    noBallot: 0,
    avoided: 0,
    fewestAvoided: null,
  };
  for (const row of rows) {
    if (row.avoided) totals.avoided += 1;
    // A row whose player is not in the night counts by its rank alone.
    const player = byPlayer.get(row.playerId);
    if (player !== undefined && !player.hasBallot) totals.noBallot += 1;
    else if (player !== undefined && player.ranking.length === 0) totals.noRanking += 1;
    else if (row.rank === 1) totals.first += 1;
    else if (row.rank === 2) totals.second += 1;
    else if (row.rank >= 3) totals.third += 1;
    else totals.unranked += 1;
  }
  return totals;
}

// ---------- the input key ----------

/**
 * The input key of ENGINE.md section 10: hash32 of one text that lists, in a fixed order, every part of
 * the cleaned night that staging reads. Names and draws are left out; the rest of the night follows from
 * these parts. stageFlight stores it on the staging and checkStaging compares it, so both use this one.
 */
export function inputKey(night: Night): number {
  return hash32(
    JSON.stringify([
      night.cubes,
      night.players.map((p) => [p.id, p.hasBallot, p.ranking, p.avoid, p.setAside, p.priority]),
      night.players.filter((p) => p.lock !== null).map((p) => [p.id, p.lock]),
      night.featured === null ? null : [night.featured.playerId, night.featured.cubeId],
      night.hostLineup,
      night.k,
      night.rule,
      night.seed,
    ]),
  );
}
