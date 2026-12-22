// The pure logic of the Seats tab past the M1 preview (M2, plan lane). It runs the real engine in the browser for
// the vote chart and the other lineups, reads a stored seat plan the way fire will (the players who left taken out
// with `seatingInFlight`, then `checkStaging`), and works out the tools of one seat or one pod of the plan only
// when their sheet is open. Every answer carries a key, so the controller can pass the last answer back and get the
// same object when nothing changed. Every engine call sits in a try. Results are shown, never sent (rule R12).
// Host pages only (rule R10).
// Spec: docs/drafts/PAGES.md sections 4.5 and 15.
import { checkMove, checkStaging, diffSeatings, moveOptions, potentialAdds, potentialSwaps, seatingInFlight } from '../fix.ts';
import { readNight, STAGE_MESSAGES } from '../night.ts';
import type { HostFlightView, HostView } from '../shared.ts';
import { stageFlight } from '../stage.ts';
import type { AddOption, Alternative, CubeId, CubeTally, Lock, MoveCheck, MoveOption, PlayerId, SeatChange, Seating, SeatingEdit, StageInput, StageResult, StagingCheck, StagingTotals, SwapOption } from '../types.ts';
import type { HostSheet } from './model.ts';

/** Shown when the engine throws: the page and the server no longer agree. */
export const PLAN_OUT_OF_DATE = 'This page is out of date. Reload it to see the seat plan.';

/** One text for a value. Equal values give equal texts; '' when it cannot be written. */
function textOf(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
}

/** The engine's own sentence for a refusal code, or the out-of-date line for a code this page does not know. */
function stageWords(code: string): string {
  return Object.hasOwn(STAGE_MESSAGES, code) ? STAGE_MESSAGES[code as keyof typeof STAGE_MESSAGES] : PLAN_OUT_OF_DATE;
}

// ---------- the vote chart and the other lineups ----------

/** The vote chart and the other lineups of an open or staged flight. `inputKey` names the input they were made from. */
export type PlanExtras = { inputKey: string; tallies: CubeTally[]; alternatives: Alternative[] };

/** Runs `stageFlight(input, { alternatives: true })`. Returns `last` when its `inputKey` still fits. Null with no input or a refusal. */
export function planExtras(flight: HostFlightView, last: PlanExtras | null): PlanExtras | null {
  const input = flight?.input;
  if (input === null || input === undefined) return null;
  const inputKey = textOf(input);
  if (last !== null && inputKey !== '' && last.inputKey === inputKey) return last;
  try {
    const result = stageFlight(input, { alternatives: true });
    if ('error' in result) return null;
    return { inputKey, tallies: result.tallies, alternatives: result.alternatives };
  } catch {
    return null;
  }
}

// ---------- the review of a stored plan ----------

/**
 * A staged plan as fire would read it. `seating` is the stored seating less the players who left (`gone`);
 * `waiting` are players of the flight the plan does not name; `check` is `checkStaging` of that seating; `fresh` is
 * what planning again would give, and `changes` is who would move (`diffSeatings`), both only when the plan is stale.
 */
export type PlanReview =
  | { ok: true; key: string; seating: Seating; gone: PlayerId[]; waiting: PlayerId[]; check: StagingCheck; fresh: StageResult | null; changes: SeatChange[] }
  | { ok: false; key: string; error: string; message: string };

/** Every player a seating names, at a pod or with no seat. */
function namedIn(seating: Seating): Set<PlayerId> {
  const named = new Set<PlayerId>();
  for (const table of Array.isArray(seating?.tables) ? seating.tables : []) for (const id of Array.isArray(table?.seats) ? table.seats : []) named.add(id);
  for (const id of Array.isArray(seating?.unseated) ? seating.unseated : []) named.add(id);
  return named;
}

function reviewKey(flight: HostFlightView): string {
  const proposal = flight.proposal;
  if (proposal === null || proposal === undefined) return '';
  return textOf([flight.id, flight.stale === true, proposal.engine, proposal.edits, proposal.staged?.inputKey ?? null, proposal.seating, flight.input]);
}

/** Returns `last` when its `key` still fits. Null when the flight is not staged. */
export function reviewPlan(flight: HostFlightView, last: PlanReview | null): PlanReview | null {
  if (flight === null || flight === undefined || flight.status !== 'staged') return null;
  const proposal = flight.proposal;
  const input = flight.input;
  if (proposal === null || proposal === undefined || input === null || input === undefined) return null;
  const key = reviewKey(flight);
  if (last !== null && key !== '' && last.key === key) return last;
  try {
    const inFlight = new Set<PlayerId>(input.players.map((player) => player.id));
    const gone = [...namedIn(proposal.seating)].filter((id) => !inFlight.has(id));
    // The same step fire takes, from the same helper, so the page checks the seating the server will seat.
    const seating = seatingInFlight(input, proposal.seating);
    const named = namedIn(seating);
    const waiting = input.players.map((player) => player.id).filter((id) => !named.has(id));
    const check = checkStaging(input, seating, proposal.staged);
    if ('error' in check) return { ok: false, key, error: String(check.error), message: stageWords(String(check.error)) };
    let fresh: StageResult | null = null;
    let changes: SeatChange[] = [];
    if (flight.stale === true) {
      const again = stageFlight(input, { alternatives: false });
      if (!('error' in again)) {
        fresh = again;
        changes = diffSeatings(seating, again.seating);
      }
    }
    return { ok: true, key, seating, gone, waiting, check, fresh, changes };
  } catch {
    return { ok: false, key, error: 'out-of-date', message: PLAN_OUT_OF_DATE };
  }
}

/** What made a plan stale, as far as the page can tell: who joined after it, how many left, and whose ranking reads differently now. */
export type PlanChanges = { joined: PlayerId[]; left: number; reranked: PlayerId[] };

const CHANGES = new WeakMap<object, PlanChanges>();

/**
 * Who changed since the plan was made. `joined` is `review.waiting`, `left` counts `review.gone`, and `reranked`
 * holds the players whose rank or avoid mark at the Cube the plan gave them, or whose count of ranked Cubes, is not
 * what the plan stored. A change of ranking below a player's seat that keeps all three is not seen, so a host
 * setting or such a ranking can make a plan stale with every list here empty. Worked out once for each review.
 */
export function planChanges(flight: HostFlightView, review: PlanReview): PlanChanges {
  const none: PlanChanges = { joined: [], left: 0, reranked: [] };
  if (review === null || review === undefined || !review.ok) return none;
  const known = CHANGES.get(review);
  if (known !== undefined) return known;
  const out: PlanChanges = { joined: [...review.waiting], left: review.gone.length, reranked: [] };
  try {
    const input = flight.input;
    const staged = flight.proposal?.staged;
    const night = input === null || input === undefined ? null : readNight(input);
    if (night !== null && !('error' in night) && staged !== undefined) {
      const now = new Map(night.players.map((player) => [player.id, player] as const));
      const seen = new Set<PlayerId>();
      for (const row of staged.rows) {
        const player = now.get(row.playerId);
        if (player === undefined || seen.has(row.playerId)) continue;
        seen.add(row.playerId);
        const rank = player.ranking.indexOf(row.cubeId) + 1;
        if (rank !== row.rank || player.ranking.length !== row.reason.ranked || player.avoid.includes(row.cubeId) !== row.avoided) out.reranked.push(row.playerId);
      }
    }
  } catch {
    out.reranked = [];
  }
  CHANGES.set(review, out);
  return out;
}

// ---------- the tools of one seat and one pod ----------

/** Where one player of the plan could move (`moveOptions`) and who they could swap with (`potentialSwaps`). */
export type SeatTools = { key: string; playerId: PlayerId; moves: MoveOption[]; swaps: SwapOption[] };

/** For one player only, on the tap that opens their sheet. Returns `last` when its key still fits. Null when it cannot be worked out. */
export function seatTools(flight: HostFlightView, review: PlanReview, playerId: PlayerId, last: SeatTools | null): SeatTools | null {
  const input = flight?.input;
  if (input === null || input === undefined || review === null || review === undefined || !review.ok) return null;
  const key = `${review.key}|seat|${playerId}`;
  if (last !== null && review.key !== '' && last.key === key) return last;
  try {
    const moves = moveOptions(input, review.seating, playerId);
    if ('error' in moves) return null;
    const swaps = potentialSwaps(input, review.seating, playerId);
    if ('error' in swaps) return null;
    return { key, playerId, moves, swaps };
  } catch {
    return null;
  }
}

/** Who could join one pod of the plan (`potentialAdds`). `table` is the pod's number in the plan. */
export type TableTools = { key: string; table: number; adds: AddOption[] };

/** For one pod only, on the tap that opens its sheet. Returns `last` when its key still fits. Null when it cannot be worked out. */
export function tableTools(flight: HostFlightView, review: PlanReview, table: number, last: TableTools | null): TableTools | null {
  const input = flight?.input;
  if (input === null || input === undefined || review === null || review === undefined || !review.ok) return null;
  const key = `${review.key}|pod|${table}`;
  if (last !== null && review.key !== '' && last.key === key) return last;
  try {
    const adds = potentialAdds(input, review.seating, table);
    if ('error' in adds) return null;
    return { key, table, adds };
  } catch {
    return null;
  }
}

/** `checkMove` for one player to one pod of the plan, or null when it cannot be worked out. */
export function moveCheckFor(flight: HostFlightView, review: PlanReview, playerId: PlayerId, table: number): MoveCheck | null {
  const input = flight?.input;
  if (input === null || input === undefined || review === null || review === undefined || !review.ok) return null;
  try {
    const check = checkMove(input, review.seating, playerId, table);
    return 'error' in check ? null : check;
  } catch {
    return null;
  }
}

// ---------- small tools for the controller ----------

/** A short text of a long one: its length and a 32-bit hash. Two different inputs may share one; that only keeps a banner down. */
function shortKey(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${text.length.toString(36)}.${(hash >>> 0).toString(36)}`;
}

/** A text that changes whenever the stale plan's input changes, for `ui.planKept`. Short, and it holds no name. */
export function planKeptKey(flight: HostFlightView): string {
  if (flight === null || flight === undefined) return '';
  return `${flight.id}:${shortKey(textOf([flight.input, flight.proposal?.edits ?? 0]))}`;
}

/** The flight's locks, copied, less any of a player who is no longer entered: the server refuses a new lock like that. */
function locksOf(flight: HostFlightView): Lock[] {
  const entered = new Set((flight?.entries ?? []).map((entry) => entry.playerId));
  return (Array.isArray(flight?.locks) ? flight.locks : []).filter((lock) => entered.has(lock.playerId)).map((lock) => ({ playerId: lock.playerId, cubeId: lock.cubeId }));
}

/** The flight's locks with this one added; any other lock of the same player is replaced. */
export function locksWith(flight: HostFlightView, lock: Lock): Lock[] {
  return [...locksOf(flight).filter((item) => item.playerId !== lock.playerId), { playerId: lock.playerId, cubeId: lock.cubeId }];
}

/** The flight's locks without that player's. */
export function locksWithout(flight: HostFlightView, playerId: PlayerId): Lock[] {
  return locksOf(flight).filter((item) => item.playerId !== playerId);
}

/**
 * The edits that seat a player at a pod of the plan: `add-player` first when the plan does not name them, then
 * `seat`. Empty when the review is not ok, the pod is not in the plan, or the player already sits there.
 */
export function addEdits(review: PlanReview, playerId: PlayerId, table: number): SeatingEdit[] {
  if (review === null || review === undefined || !review.ok) return [];
  const target = review.seating.tables.find((item) => item.table === table);
  if (target === undefined || target.seats.includes(playerId)) return [];
  const edits: SeatingEdit[] = [];
  if (!namedIn(review.seating).has(playerId)) edits.push({ kind: 'add-player', playerId });
  edits.push({ kind: 'seat', playerId, table });
  return edits;
}

// ---------- the lineup sheet's preview ----------

/** What a lineup picked by hand would give: the totals, or the engine's refusal. */
export type LineupTry = { key: string } & ({ ok: true; totals: StagingTotals; pods: number } | { ok: false; error: string; message: string });

let lastTry: LineupTry | null = null;

/**
 * The seat plan the engine would make with exactly these Cubes running, in this pod order. The last answer is kept,
 * so drawing the lineup sheet again runs nothing until the host taps a Cube or the input changes. Null with no
 * input or no Cube picked.
 */
export function lineupTry(flight: HostFlightView, lineup: readonly CubeId[]): LineupTry | null {
  const input = flight?.input;
  if (input === null || input === undefined || lineup.length === 0) return null;
  const tried: StageInput = { ...input, lineup: [...lineup] };
  const key = textOf(tried);
  if (lastTry !== null && key !== '' && lastTry.key === key) return lastTry;
  let answer: LineupTry;
  try {
    const result = stageFlight(tried, { alternatives: false });
    answer = 'error' in result ? { key, ok: false, error: String(result.error), message: stageWords(String(result.error)) } : { key, ok: true, totals: result.totals, pods: result.seating.tables.length };
  } catch {
    answer = { key, ok: false, error: 'out-of-date', message: PLAN_OUT_OF_DATE };
  }
  lastTry = answer;
  return answer;
}

// ---------- everything the model holds, in one call ----------

/** The plan fields of the host model: what `HostModel` calls `extras`, `review`, `seatTools`, `tableTools` and `moveCheck`. */
export type PlanModel = { extras: PlanExtras | null; review: PlanReview | null; seatTools: SeatTools | null; tableTools: TableTools | null; moveCheck: MoveCheck | null };

/**
 * The plan fields for one host part, tab and open sheet, each worked out only while something on screen reads it:
 * the vote chart and the other lineups while the Seats tab shows a flight that is open or staged, the review while
 * a plan is staged, and the tools of one seat or one pod only while their sheet is open. `last` is the answer
 * before, so nothing that still fits is worked out again. The controller, the gallery and the tests all call this,
 * so the three cannot drift. Never throws.
 */
export function planModel(host: HostView | null | undefined, ui: { tab: string; sheet: HostSheet | null }, last: PlanModel | null): PlanModel {
  const none: PlanModel = { extras: null, review: null, seatTools: null, tableTools: null, moveCheck: null };
  if (host === null || host === undefined || !Array.isArray(host.flights)) return none;
  try {
    const staged = host.flights.find((flight) => flight.status === 'staged') ?? null;
    const flight = staged ?? host.flights.find((item) => item.status === 'open') ?? null;
    if (flight === null) return none;
    const sheet = ui.sheet;
    const extras = ui.tab === 'seats' ? planExtras(flight, last?.extras ?? null) : null;
    const review = staged === null ? null : reviewPlan(staged, last?.review ?? null);
    const usable = staged !== null && review !== null && review.ok;
    return {
      extras,
      review,
      seatTools: usable && sheet !== null && sheet.kind === 'seat' ? seatTools(staged, review, sheet.playerId, last?.seatTools ?? null) : null,
      tableTools: usable && sheet !== null && sheet.kind === 'table' ? tableTools(staged, review, sheet.table, last?.tableTools ?? null) : null,
      moveCheck: usable && sheet !== null && sheet.kind === 'seat-move' ? moveCheckFor(staged, review, sheet.playerId, sheet.table) : null,
    };
  } catch {
    return none;
  }
}
