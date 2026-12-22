// The engine bridge for Cube drafts: the only server file that builds engine inputs, calls the engine, or decides
// anything from what it returns. Action modules and view.ts call it; it reads no database and keeps no state.
// Spec: docs/drafts/DATA-AND-API.md section 6 (and section 3 for report flags).
import { checkStaging, editSeating, seatingInFlight } from '../../lib/drafts/fix.ts';
import { carryFor, cubeVotes, readNight, STAGE_LIMITS } from '../../lib/drafts/night.ts';
import { applyPodAction, createPod } from '../../lib/drafts/pod.ts';
import { drawNumber, podSeed } from '../../lib/drafts/random.ts';
import { DRAFTS_ENGINE_VERSION } from '../../lib/drafts/shared.ts';
import { stageFlight } from '../../lib/drafts/stage.ts';
import type { ErrorAnswer, HostAction, PlayerAction, PodStatus, StagingSummary, StoredProposal, Votes } from '../../lib/drafts/shared.ts';
import type {
  Actor,
  Ballot,
  CubeId,
  FlightPlayer,
  LineupBy,
  Lock,
  Night,
  NightPlayer,
  PlayerId,
  PodAction,
  PodNotice,
  PodState,
  ReasonCode,
  SeatedTable,
  Seating,
  SeatingEdit,
  SeatReason,
  SeatRow,
  Seed,
  StageErrorCode,
  StageInput,
  StageNote,
  StagingTotals,
} from '../../lib/drafts/types.ts';

/**
 * A refusal for the route to answer: a DRAFT_MESSAGES code, or an engine code with `from`; `blocks` comes with
 * `blocked`. Only what a person can cause comes back this way. A server fault (a stored value that does not read,
 * or an engine refusal section 6 rules out) throws, so runWrite logs it once and answers 503 unavailable.
 */
export type Refusal = Pick<ErrorAnswer, 'error' | 'from' | 'blocks'>;

// ---------- reading stored values ----------

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isOn = (value: unknown): boolean => value === 1 || value === true;
const textOr = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Stored JSON text, read; a value already read passes through. Null for NULL and for text that does not parse. */
function parsed(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** A stored list of ids, or null for NULL and anything that is not a list. Items that are not text are left out. */
function idList(value: unknown): string[] | null {
  const list = parsed(value);
  return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : null;
}

const lockOf = (value: unknown): Lock | null =>
  isObject(value) && typeof value.playerId === 'string' && typeof value.cubeId === 'string' ? { playerId: value.playerId, cubeId: value.cubeId } : null;

/** Stored locks; anything unreadable reads as none. */
export function locksOf(value: unknown): Lock[] {
  const list = parsed(value);
  return Array.isArray(list) ? list.map(lockOf).filter((lock): lock is Lock => lock !== null) : [];
}

/** Rows in the database's id order: by number, then by text for ids that are not numbers. */
function byRowId(a: unknown, b: unknown): number {
  const x = Number(a);
  const y = Number(b);
  if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return x - y;
  const p = String(a);
  const q = String(b);
  return p < q ? -1 : p > q ? 1 : 0;
}

// ---------- the staging input (section 6, Building the staging input) ----------

/** The flight columns stageInput reads (JSON as stored); other columns are ignored. */
export type FlightInputRow = { seed?: unknown; pod_count?: unknown; lineup?: unknown; locks?: unknown; featured?: unknown };
/** A draft_cubes row: `id` and `cube_name`. */
export type CubeInputRow = { id?: unknown; cube_name?: unknown };
/** A draft_entries row: `player_id`, and `ranking` and `avoid` as stored JSON. */
export type EntryInputRow = { player_id?: unknown; ranking?: unknown; avoid?: unknown };
/** A draft_players row: `id`, `handle` and `priority`. */
export type PlayerInputRow = { id?: unknown; handle?: unknown; priority?: unknown };

/** An entry's ballot: null when ranking is NULL, else the ranking and the marks (none when NULL). */
const ballotOf = (entry: EntryInputRow): Ballot | null =>
  entry.ranking === null || entry.ranking === undefined ? null : { ranking: idList(entry.ranking) ?? [], avoid: idList(entry.avoid) ?? [] };

/**
 * The StageInput of one flight from its rows: every Cube by id (the offer order); every entry by player id with
 * its ballot and its player's handle and priority (a player with no row: name '' and priority 0); the overrides
 * parsed, NULL left out (locks as []), and a lock or featured seat naming a player not entered left out.
 */
export function stageInput(
  flight: FlightInputRow,
  cubes: readonly CubeInputRow[],
  entries: readonly EntryInputRow[],
  players: readonly PlayerInputRow[],
): StageInput {
  const known = new Map(players.map((row): [string, PlayerInputRow] => [String(row.id), row]));
  const listed = [...entries].sort((a, b) => byRowId(a.player_id, b.player_id));
  const entered = new Set(listed.map((entry) => String(entry.player_id)));
  const input: StageInput = {
    seed: typeof flight.seed === 'number' ? flight.seed : Number.NaN,
    cubes: [...cubes].sort((a, b) => byRowId(a.id, b.id)).map((cube) => ({ id: String(cube.id), name: textOr(cube.cube_name) })),
    players: listed.map((entry) => {
      const id = String(entry.player_id);
      const row = known.get(id);
      return { id, name: textOr(row?.handle), ballot: ballotOf(entry), priority: typeof row?.priority === 'number' ? row.priority : 0 };
    }),
    locks: locksOf(flight.locks).filter((lock) => entered.has(lock.playerId)),
  };
  const lineup = idList(flight.lineup);
  const featured = lockOf(parsed(flight.featured));
  if (typeof flight.pod_count === 'number') input.podCount = flight.pod_count;
  if (lineup !== null) input.lineup = lineup;
  if (featured !== null && entered.has(featured.playerId)) input.featured = featured;
  return input;
}

/** set-flight's change, as its body carries it: a field left out keeps its value, null clears it. */
export type OverrideChange = { podCount?: number | null; lineup?: CubeId[] | null; locks?: Lock[]; featured?: Lock | null };

/** The input with set-flight's change applied. The input given is not changed. */
export function withOverrides(input: StageInput, change: OverrideChange): StageInput {
  const next: StageInput = { ...input };
  if (change.podCount === null) delete next.podCount;
  else if (change.podCount !== undefined) next.podCount = change.podCount;
  if (change.lineup === null) delete next.lineup;
  else if (change.lineup !== undefined) next.lineup = [...change.lineup];
  if (change.locks !== undefined) next.locks = change.locks.map((lock) => ({ playerId: lock.playerId, cubeId: lock.cubeId }));
  if (change.featured === null) delete next.featured;
  else if (change.featured !== undefined) next.featured = { playerId: change.featured.playerId, cubeId: change.featured.cubeId };
  return next;
}

/** The readNight codes that depend on the overrides alone; set-flight refuses only these (section 6, Calls). */
export const OVERRIDE_REFUSALS: readonly StageErrorCode[] = [
  'unknown-player',
  'unknown-cube',
  'duplicate-cube',
  'lock-conflict',
  'empty-lineup',
  'bad-pod-count',
  'too-few-cubes',
  'pods-lineup-mismatch',
  'lock-outside-lineup',
  'locks-need-pods',
];

/** set-flight's check of the input with the new overrides: the refusal (from 'stage'), or null to store them. */
export function overridesRefusal(input: StageInput): Refusal | null {
  const night = readNight(input);
  return 'error' in night && OVERRIDE_REFUSALS.includes(night.error) ? { error: night.error, from: 'stage' } : null;
}

// ---------- the stored proposal ----------

const isSeating = (value: unknown): boolean => isObject(value) && Array.isArray(value.tables) && Array.isArray(value.unseated);

const copySeating = (seating: Seating): Seating => ({
  tables: seating.tables.map((table) => ({ table: table.table, cubeId: table.cubeId, seats: [...table.seats] })),
  unseated: [...seating.unseated],
});

/** A stored proposal (JSON text or read), or null when it is NULL or lacks what checkStaging and editSeating read. */
export function readProposal(value: unknown): StoredProposal | null {
  const proposal = parsed(value);
  if (!isObject(proposal) || typeof proposal.engine !== 'number' || typeof proposal.edits !== 'number' || !isSeating(proposal.seating)) return null;
  const staged = proposal.staged;
  if (!isObject(staged) || !isSeating(staged.seating) || !Array.isArray(staged.rows) || !Array.isArray(staged.notes)) return null;
  if (typeof staged.inputKey !== 'number' || typeof staged.lineupBy !== 'string') return null;
  return proposal as unknown as StoredProposal;
}

/** stage: a new proposal from stageFlight with alternatives off, its seating a copy of the staging's; or the refusal. */
export function stageProposal(input: StageInput): StoredProposal | Refusal {
  const staged = stageFlight(input, { alternatives: false });
  if ('error' in staged) return { error: staged.error, from: 'stage' };
  return { engine: DRAFTS_ENGINE_VERSION, staged, seating: copySeating(staged.seating), edits: 0 };
}

/** A staged flight's proposal: `not-staged` when the flight is not staged, `restage` when the proposal does not read. */
export function stagedProposal(flight: { status?: unknown; proposal?: unknown }): StoredProposal | Refusal {
  if (flight.status !== 'staged') return { error: 'not-staged' };
  return readProposal(flight.proposal) ?? { error: 'restage' };
}

/** edit-seating: the proposal with one host edit applied and counted, or editSeating's refusal. `cubes`: the draft's Cubes. */
export function editProposal(proposal: StoredProposal, edit: SeatingEdit, cubes: readonly CubeInputRow[]): StoredProposal | Refusal {
  const seating = editSeating(proposal.seating, edit, cubes.map((cube) => String(cube.id)));
  if ('error' in seating) return { error: seating.error, from: 'edit' };
  return { engine: proposal.engine, staged: proposal.staged, seating, edits: proposal.edits + 1 };
}

// ---------- fire (section 6, Fire, step by step) ----------

/** The flight columns fire reads. */
export type FlightFireRow = { status?: unknown; proposal?: unknown; proposal_stale?: unknown };
/** One pod made at fire. */
export type FiredPod = { table: number; cubeId: CubeId; state: PodState };
/** What fire stores: the seats that fire (table, then seat order), one pod per table, votes, summary and lineup_by. */
export type Fired = { rows: SeatRow[]; pods: FiredPod[]; votes: Votes; summary: StagingSummary; lineupBy: LineupBy };

type Seated = { rows: SeatRow[]; tables: SeatedTable[]; totals: StagingTotals; notes: StageNote[]; lineupBy: LineupBy };

/**
 * Fire, steps 1 to 4. Refused with `fired` unless the flight is open or staged; when staged, `restage` for a
 * proposal of another engine version (or one that does not read), then `stale-proposal` without force; then
 * engine refusals (from 'stage') and `blocked` with the check's blocks.
 */
export function fire(input: StageInput, flight: FlightFireRow, force: boolean): Fired | Refusal {
  if (flight.status !== 'open' && flight.status !== 'staged') return { error: 'fired' };
  const proposal = flight.status === 'staged' ? readProposal(flight.proposal) : null;
  if (flight.status === 'staged') {
    if (proposal === null || proposal.engine !== DRAFTS_ENGINE_VERSION) return { error: 'restage' };
    if (isOn(flight.proposal_stale) && !force) return { error: 'stale-proposal' };
  }
  const night = readNight(input);
  if ('error' in night) return { error: night.error, from: 'stage' };
  const seated = proposal === null ? fromOpen(input) : fromProposal(input, proposal);
  if ('error' in seated) return seated;
  return {
    rows: seated.rows,
    pods: seated.tables.map((table) => ({ table: table.table, cubeId: table.cubeId, state: podAt(input.seed, table.table, seated.rows) })),
    votes: votesFrom(night),
    summary: summaryFrom(seated.totals, seated.notes, seated.rows),
    lineupBy: seated.lineupBy,
  };
}

function fromOpen(input: StageInput): Seated | Refusal {
  const staged = stageFlight(input, { alternatives: false });
  if ('error' in staged) return { error: staged.error, from: 'stage' };
  return { rows: staged.rows, tables: staged.seating.tables, totals: staged.totals, notes: staged.notes, lineupBy: staged.lineupBy };
}

/** The stored seating less players who left (seatingInFlight, which the host's review runs too), checked against the input now with the staging passed back unchanged. */
function fromProposal(input: StageInput, proposal: StoredProposal): Seated | Refusal {
  const seating = seatingInFlight(input, proposal.seating);
  const check = checkStaging(input, seating, proposal.staged);
  if ('error' in check) return { error: check.error, from: 'stage' };
  if (check.blocks.length > 0) return { error: 'blocked', blocks: check.blocks };
  return { rows: check.rows, tables: seating.tables, totals: check.totals, notes: proposal.staged.notes, lineupBy: check.lineupBy };
}

function podAt(seed: Seed, table: number, rows: readonly SeatRow[]): PodState {
  const players = rows.filter((row) => row.table === table).map((row) => ({ id: row.playerId, seat: row.seat }));
  const pod = createPod({ seed: podSeed(seed, table), players });
  if ('error' in pod) throw new Error(`Drafts: createPod refused table ${table} at fire (${pod.error}).`);
  return pod;
}

/** draft_flights.votes: players in the flight, ballots sent, and cubeVotes (set-aside marks not counted). */
export function votesFrom(night: Night): Votes {
  return { players: night.n, ballots: night.players.filter((player) => player.hasBallot).length, cubes: cubeVotes(night) };
}

/** Codes that say a seat was not placed by the staging that claimed it, so a `forced-avoid` claim cannot cover it. */
const UNCLAIMED: readonly ReasonCode[] = ['avoided-after-change', 'host-moved', 'host-seated'];

/**
 * draft_flights.summary: the totals of the rows that fire and the staging's notes, less a `forced-avoid` note
 * unless the rows put exactly its players on avoided seats and none of those rows is UNCLAIMED. A fresh staging
 * always keeps its note, since its rows are the ones it was made from.
 */
export function summaryFrom(totals: StagingTotals, notes: readonly StageNote[], rows: readonly SeatRow[]): StagingSummary {
  const avoided = rows.filter((row) => row.avoided);
  const onAvoided = new Set(avoided.map((row) => row.playerId));
  const holds = (note: StageNote): boolean => {
    const claimed = new Set(note.players);
    return claimed.size === onAvoided.size && [...claimed].every((id) => onAvoided.has(id)) && avoided.every((row) => !UNCLAIMED.includes(row.reason.code));
  };
  return {
    totals: { ...totals },
    notes: notes
      .filter((note) => note.code !== 'forced-avoid' || holds(note))
      .map((note) => ({ code: note.code, hostOnly: note.hostOnly, players: [...note.players], cubes: [...note.cubes], counts: [...note.counts] })),
  };
}

// ---------- seats after fire (section 6, Seats after fire) ----------

/** A draft_pods row: `id` and `draft_cube_id`. */
export type PodCubeRow = { id?: unknown; draft_cube_id?: unknown };
/** A draft_seats row: `player_id`, `pod_id`, and the private `rank`, `avoided` and `reason` (JSON) as stored. */
export type SeatInputRow = { player_id?: unknown; pod_id?: unknown; rank?: unknown; avoided?: unknown; reason?: unknown };
/** A seat's private fields. */
export type SeatFields = { rank: number; avoided: boolean; carry: number; reason: SeatReason };
/** New private fields for one player's seat. */
export type SeatUpdate = SeatFields & { playerId: PlayerId };

/** Ids no draft row can have, for the placeholder players that pad a fired flight's night to 2. */
const PLACEHOLDER_IDS: readonly PlayerId[] = ['0', '-1'];

/**
 * A fired flight's night: its entries, every priority 0, no overrides. Entries can fall below 2 after fire
 * (remove-from-pod, then remove-players or leave), so placeholders with no ballot pad it to 2; they change no
 * player's cleaned ballot, draw or carry. Read players from it only through nightPlayer. Any refusal left is a
 * server fault and throws.
 */
export function nightAfterFire(flight: FlightInputRow, cubes: readonly CubeInputRow[], entries: readonly EntryInputRow[]): Night {
  const input = stageInput({ seed: flight.seed }, cubes, entries, []);
  const pad = PLACEHOLDER_IDS.slice(0, Math.max(0, STAGE_LIMITS.minPlayers - input.players.length));
  const players = [...input.players, ...pad.map((id): FlightPlayer => ({ id, name: '', ballot: null, priority: 0 }))];
  const night = readNight({ ...input, players });
  if ('error' in night) throw new Error(`Drafts: a fired flight's night did not read (${night.error}).`);
  return night;
}

/** The player as the night reads them; one with no entry (not yet made by add-late) reads as no ballot, priority 0. */
export function nightPlayer(night: Night, playerId: PlayerId): NightPlayer {
  const found = night.players.find((player) => player.id === playerId);
  if (found !== undefined) return found;
  const draw = drawNumber(night.seed, 'draw', playerId);
  return { id: playerId, name: '', hasBallot: false, ranking: [], avoid: [], setAside: false, priority: 0, draw, lock: null };
}

/** The Cubes at a flight's pods, as engine ids. */
export const runningCubes = (pods: readonly PodCubeRow[]): CubeId[] => pods.map((pod) => String(pod.draft_cube_id));

/** A seat made (add-late: host-seated) or moved (move-to-pod, set-pod-cube: host-moved) after fire. running: the Cubes at the flight's pods. */
export function seatAfterFire(player: NightPlayer, cubeId: CubeId, running: readonly CubeId[], code: 'host-seated' | 'host-moved'): SeatFields {
  const rank = player.ranking.indexOf(cubeId) + 1;
  const reason: SeatReason = { code, rank, ranked: player.ranking.length, misses: [], line: null };
  return { rank, avoided: player.avoid.includes(cubeId), carry: carryFor(player, cubeId, running), reason };
}

/** Codes of a seat at a Cube its player marked. */
const MARKED: readonly ReasonCode[] = ['forced-avoid', 'avoids-all-running', 'avoided-after-change'];

/**
 * The reason of a seat whose Cube stayed while set-pod-cube moved another pod from oldCube to newCube; running:
 * the Cubes after. A marked seat becomes avoids-all-running when every running Cube is marked, else
 * avoided-after-change. Misses naming either Cube are cleared. A changed reason loses its misses and line.
 */
export function refitReason(reason: SeatReason, player: NightPlayer, oldCube: CubeId, newCube: CubeId, running: readonly CubeId[]): SeatReason {
  const allMarked = running.every((id) => player.avoid.includes(id));
  const code: ReasonCode = !MARKED.includes(reason.code) ? reason.code : allMarked ? 'avoids-all-running' : 'avoided-after-change';
  const stale = reason.misses.some((miss) => miss.cubeId === oldCube || miss.cubeId === newCube);
  if (code !== reason.code || stale) return { code, rank: reason.rank, ranked: reason.ranked, misses: [], line: null };
  return { code, rank: reason.rank, ranked: reason.ranked, misses: reason.misses.map((miss) => ({ ...miss })), line: reason.line };
}

function readReason(value: unknown): SeatReason | null {
  const reason = parsed(value);
  return isObject(reason) && typeof reason.code === 'string' && typeof reason.rank === 'number' && Array.isArray(reason.misses)
    ? (reason as unknown as SeatReason)
    : null;
}

/**
 * set-pod-cube while the flight runs: new fields for every seat of the flight. The pod's seats become host-moved
 * at cubeId; every other seat keeps rank and avoided, gets its carry with the new running Cubes and its reason
 * through refitReason. pods: the flight's pods before the change. No updates when the pod already has cubeId;
 * `gone` when podId is not among the pods. A stored seat that does not read is a server fault and throws.
 */
export function seatsAfterCubeChange(
  night: Night,
  pods: readonly PodCubeRow[],
  seats: readonly SeatInputRow[],
  podId: string,
  cubeId: CubeId,
): SeatUpdate[] | Refusal {
  const pod = pods.find((row) => String(row.id) === podId);
  if (pod === undefined) return { error: 'gone' };
  const oldCube = String(pod.draft_cube_id);
  if (oldCube === cubeId) return [];
  const cubeAt = new Map(pods.map((row): [string, CubeId] => [String(row.id), String(row.id) === podId ? cubeId : String(row.draft_cube_id)]));
  const running = [...cubeAt.values()];
  return seats.flatMap((seat): SeatUpdate[] => {
    const at = cubeAt.get(String(seat.pod_id));
    if (at === undefined) return [];
    const playerId = String(seat.player_id);
    const player = nightPlayer(night, playerId);
    if (String(seat.pod_id) === podId) return [{ playerId, ...seatAfterFire(player, cubeId, running, 'host-moved') }];
    const reason = readReason(seat.reason);
    if (reason === null || typeof seat.rank !== 'number') throw new Error(`Drafts: the seat of player ${playerId} does not read.`);
    const carry = carryFor(player, at, running);
    return [{ playerId, rank: seat.rank, avoided: isOn(seat.avoided), carry, reason: refitReason(reason, player, oldCube, cubeId, running) }];
  });
}

/**
 * set-pod-cube with `swapWith` while the flight runs: new fields for every seat of the flight after two of its pods
 * trade Cubes. The seats of both pods become host-moved at their pod's new Cube. Every other seat keeps its rank,
 * avoided mark and reason, since the Cubes that run are the same set; its carry is worked out again with them. pods:
 * the flight's pods before the swap. `gone` when either pod is not among them, or both are one pod. A stored seat that
 * does not read is a server fault and throws.
 */
export function seatsAfterCubeSwap(
  night: Night,
  pods: readonly PodCubeRow[],
  seats: readonly SeatInputRow[],
  podId: string,
  otherPodId: string,
): SeatUpdate[] | Refusal {
  const pod = pods.find((row) => String(row.id) === podId);
  const other = pods.find((row) => String(row.id) === otherPodId);
  if (pod === undefined || other === undefined || podId === otherPodId) return { error: 'gone' };
  const swapped = new Map<string, CubeId>([
    [podId, String(other.draft_cube_id)],
    [otherPodId, String(pod.draft_cube_id)],
  ]);
  const cubeAt = new Map(pods.map((row): [string, CubeId] => [String(row.id), swapped.get(String(row.id)) ?? String(row.draft_cube_id)]));
  const running = [...cubeAt.values()];
  return seats.flatMap((seat): SeatUpdate[] => {
    const at = cubeAt.get(String(seat.pod_id));
    if (at === undefined) return [];
    const playerId = String(seat.player_id);
    const player = nightPlayer(night, playerId);
    if (swapped.has(String(seat.pod_id))) return [{ playerId, ...seatAfterFire(player, at, running, 'host-moved') }];
    const reason = readReason(seat.reason);
    if (reason === null || typeof seat.rank !== 'number') throw new Error(`Drafts: the seat of player ${playerId} does not read.`);
    const kept: SeatReason = { code: reason.code, rank: reason.rank, ranked: reason.ranked, misses: reason.misses.map((miss) => ({ ...miss })), line: reason.line };
    return [{ playerId, rank: seat.rank, avoided: isOn(seat.avoided), carry: carryFor(player, at, running), reason: kept }];
  });
}

// ---------- pods (section 6, Pod actions) ----------

/** A stored pod state (JSON text or read). Only the server writes these, so one that does not read throws. */
export function readPodState(value: unknown): PodState {
  const state = parsed(value);
  const reads = isObject(state) && typeof state.seed === 'number' && typeof state.plannedRounds === 'number' && typeof state.finished === 'boolean';
  if (reads && Array.isArray(state.players) && Array.isArray(state.rounds)) return state as unknown as PodState;
  throw new Error('Drafts: a pod holds a state that does not read.');
}

/** finished when finished, else playing once a round exists, else seated. */
export function podStatus(state: PodState): PodStatus {
  if (state.finished) return 'finished';
  return state.rounds.length > 0 ? 'playing' : 'seated';
}

/** The engine action for a player's own report or drop (the player is actor and player), or null for any other action. */
export function playerPodAction(body: PlayerAction, playerId: PlayerId): PodAction | null {
  const actor: Actor = { role: 'player', id: playerId };
  if (body.action === 'report') return { type: 'report', actor, round: body.round, player: playerId, result: body.result };
  if (body.action !== 'drop') return null;
  return body.won === undefined ? { type: 'drop', actor, player: playerId } : { type: 'drop', actor, player: playerId, won: body.won };
}

/** The engine action for a host action on one pod, or null for one the engine does not take (timer, set-pod-cube, reseat, move-to-pod). */
export function hostPodAction(body: HostAction): PodAction | null {
  const actor: Actor = { role: 'host' };
  switch (body.action) {
    case 'start-round':
      return { type: 'start-round', actor, round: body.round };
    case 'set-result':
      return { type: 'set-result', actor, round: body.round, player: body.playerId, result: body.result };
    case 'drop':
      return body.won === undefined ? { type: 'drop', actor, player: body.playerId } : { type: 'drop', actor, player: body.playerId, won: body.won };
    case 'reinstate':
      return { type: 'reinstate', actor, player: body.playerId };
    case 'add-late':
      return body.seat === undefined ? { type: 'add-late', actor, player: body.playerId } : { type: 'add-late', actor, player: body.playerId, seat: body.seat };
    case 'remove-from-pod':
      return { type: 'remove', actor, player: body.playerId };
    case 'undo-round':
      return { type: 'undo-round', actor, round: body.round };
    case 'repair': {
      const repair: Extract<PodAction, { type: 'repair' }> = { type: 'repair', actor, round: body.round };
      if (body.reopen !== undefined) repair.reopen = [...body.reopen];
      if (body.pullIn !== undefined) repair.pullIn = [...body.pullIn];
      if (body.pairs !== undefined) repair.pairs = body.pairs.map((pair): [PlayerId, PlayerId | null] => [pair[0], pair[1]]);
      return repair;
    }
    case 'set-rounds':
      return { type: 'set-rounds', actor, rounds: body.rounds };
    case 'finish-pod':
      return { type: 'finish', actor };
    case 'reopen-pod':
      return { type: 'reopen', actor };
    default:
      return null;
  }
}

/** move-to-pod: `remove` on the pod the player leaves, `add-late` (one past the highest seat) on the pod they join. */
export const moveActions = (playerId: PlayerId): { from: PodAction; to: PodAction } => ({
  from: { type: 'remove', actor: { role: 'host' }, player: playerId },
  to: { type: 'add-late', actor: { role: 'host' }, player: playerId },
});

/** One engine action applied: the new state, notices, the derived status, and whether the state changed. */
export type Applied = { state: PodState; notices: PodNotice[]; status: PodStatus; changed: boolean };

/** applyPodAction, with an engine refusal as { error, from: 'pod' }. The state given is not changed. */
export function applyPod(state: PodState, action: PodAction): Applied | Refusal {
  const out = applyPodAction(state, action);
  if ('error' in out) return { error: out.error, from: 'pod' };
  return { state: out.state, notices: out.notices, status: podStatus(out.state), changed: JSON.stringify(out.state) !== JSON.stringify(state) };
}

/** reseat: a new pod, same seed and rounds, seats in `order`. `started` once a round is paired or anyone dropped; `order` unless it lists every player once. */
export function reseatPod(state: PodState, order: readonly PlayerId[]): PodState | Refusal {
  if (state.rounds.length > 0 || state.players.some((player) => player.droppedAfter !== null)) return { error: 'started' };
  const ids = new Set(state.players.map((player) => player.id));
  if (order.length !== ids.size || new Set(order).size !== order.length || !order.every((id) => ids.has(id))) return { error: 'order' };
  const pod = createPod({ seed: state.seed, plannedRounds: state.plannedRounds, players: order.map((id, i) => ({ id, seat: i + 1 })) });
  if ('error' in pod) throw new Error(`Drafts: createPod refused a reseat (${pod.error}).`);
  return pod;
}

// ---------- report flags (section 3, Contested holds) ----------

/** A draft_holds row: `player_id`, `device_hash`, `contested` and `released_at`. */
export type HoldInputRow = { player_id?: unknown; device_hash?: unknown; contested?: unknown; released_at?: unknown };
/** Why hosts should check a player's report. */
export type ReportFlag = 'contested' | 'same-browser' | 'unheld';

/** The player's opponent in one round of a pod: null for a bye, and when they are not paired in that round. */
export function opponentIn(state: PodState, round: number, playerId: PlayerId): PlayerId | null {
  const match = state.rounds.find((one) => one.number === round)?.matches.find((m) => m.a === playerId || m.b === playerId);
  if (match === undefined) return null;
  return match.a === playerId ? match.b : match.a;
}

/**
 * The flag on a player's own report, first match: contested when it came through a contested hold; same-browser
 * when this browser ever held the opponent in this draft (a live or released hold with its device hash); unheld
 * when the opponent has no clean live hold. Null otherwise, and when there is no opponent. holds: the draft's
 * holds; only the opponent's count.
 */
export function reportFlag(
  state: PodState,
  round: number,
  playerId: PlayerId,
  acting: { contested: boolean; deviceHash: string },
  holds: readonly HoldInputRow[],
): ReportFlag | null {
  if (acting.contested) return 'contested';
  const opponent = opponentIn(state, round, playerId);
  if (opponent === null) return null;
  const theirs = holds.filter((hold) => String(hold.player_id) === opponent);
  if (theirs.some((hold) => hold.device_hash === acting.deviceHash)) return 'same-browser';
  const clean = theirs.some((hold) => (hold.released_at === null || hold.released_at === undefined) && !isOn(hold.contested));
  return clean ? null : 'unheld';
}

// ---------- standings (what snapshots show) ----------

export { eventStandings, podStandings } from '../../lib/drafts/standings.ts';
