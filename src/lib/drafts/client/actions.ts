// Pure body builders for the Cube drafts pages: one per action a page can send, the seal that adds the action id
// (and `seen` for hosts) at the tap, and the policy row for each action. A sealed body is frozen and never changes:
// a resend carries the same id and the same bytes (rule R3). Every body here is fed to the server's own readers in
// `tests/drafts/client/actions.test.ts`. Spec: docs/drafts/PAGES.md sections 6.4 and 15.
import { readResult } from '../pod-read.ts';
import { DRAFT_LIMITS } from '../shared.ts';
import type { CreateBody, DoorBody, HostAction, PlayerAction, RescueBody, TimerOp } from '../shared.ts';
import type { CubeId, Lock, MatchResult, PlayerId, ResultInput, SeatingEdit } from '../types.ts';
import { SCORE_KEYS } from './acts.ts';
import type { TIMING } from './app.ts';
import type { PodFix } from './diff.ts';
import type { NewModel } from './model.ts';
import type { Door, StoredWrite } from './store.ts';

export type PlayerBody = PlayerAction extends infer A ? (A extends unknown ? Omit<A, 'actionId'> : never) : never;
export type HostBody = HostAction extends infer A ? (A extends unknown ? Omit<A, 'actionId' | 'seen'> : never) : never;
export type Ids = { actionId(): string; token(): string };
export type Policy = {
  /** Where an unsent write is kept (section 6.4). */
  tier: 'lasting' | 'tab' | 'memory';
  /** How long the write tries by itself before it is held or dropped. */
  tryFor: keyof typeof TIMING.tryForMs | 'never';
  /** A newer unsent write of the same kind takes this one's place (a ranking). */
  replaces: boolean;
  /** A 409 `stale` is checked against the pod fix mark and may be sent again by itself. */
  podFix: boolean;
  /** Every tap adds something, so the button stays off until the answer. */
  adds: boolean;
  /** After a reload the page always asks before it sends this again. */
  askAfterReload: boolean;
  /**
   * When its tries run out the write is dropped, never held for "Send now". For a write that would do harm sent
   * late by one tap: a co-host link whose one-time token the page has already let go, and a delete.
   */
  dropLate: boolean;
};

// ---------- the policy table ----------

const row = (tier: Policy['tier'], tryFor: Policy['tryFor'], more: Partial<Policy> = {}): Policy =>
  Object.freeze({ tier, tryFor, replaces: false, podFix: false, adds: false, askAfterReload: false, dropLate: false, ...more });

/** A host action nobody keeps past the tab: two minutes of tries, then the held line. */
const HOST_PLAIN = row('memory', 'host');
/** A host action where late is worse than a question: 20 seconds of tries. */
const HOST_QUICK = row('memory', 'hostQuick');
/** A pod fix kept only in memory. */
const HOST_FIX = row('memory', 'host', { podFix: true });

/** One row per action. `actions.test.ts` asserts a row for every action the server reads. */
export const POLICY: {
  readonly player: Readonly<Record<PlayerAction['action'], Policy>>;
  readonly host: Readonly<Record<HostAction['action'], Policy>>;
} = Object.freeze({
  player: Object.freeze({
    join: row('tab', 'join'),
    reattach: row('tab', 'join'),
    release: row('memory', 'join'),
    rename: row('memory', 'join'),
    leave: row('memory', 'join'),
    ballot: row('lasting', 'result', { replaces: true }),
    report: row('lasting', 'result'),
    drop: row('lasting', 'result', { askAfterReload: true }),
  }),
  host: Object.freeze({
    settings: HOST_PLAIN,
    door: HOST_PLAIN,
    cohost: row('memory', 'host', { adds: true, dropLate: true }),
    revoke: HOST_PLAIN,
    close: HOST_QUICK,
    delete: row('memory', 'hostQuick', { dropLate: true }),
    'add-cube': HOST_PLAIN,
    'remove-cube': HOST_PLAIN,
    'add-player': HOST_PLAIN,
    'rename-player': HOST_PLAIN,
    'remove-players': HOST_PLAIN,
    'remove-hold': HOST_PLAIN,
    'confirm-hold': HOST_PLAIN,
    'lock-player': HOST_PLAIN,
    'set-ballot': HOST_PLAIN,
    'set-flight': HOST_PLAIN,
    stage: HOST_PLAIN,
    unstage: HOST_PLAIN,
    'edit-seating': HOST_PLAIN,
    fire: HOST_QUICK,
    'start-round': HOST_QUICK,
    timer: row('memory', 'hostQuick', { adds: true }),
    'set-result': row('lasting', 'host', { podFix: true }),
    drop: HOST_FIX,
    reinstate: HOST_FIX,
    'add-late': HOST_FIX,
    'remove-from-pod': HOST_PLAIN,
    'move-to-pod': HOST_PLAIN,
    'set-pod-cube': HOST_FIX,
    'undo-round': HOST_PLAIN,
    repair: HOST_PLAIN,
    'set-rounds': HOST_PLAIN,
    'finish-pod': HOST_PLAIN,
    'reopen-pod': HOST_PLAIN,
    reseat: HOST_PLAIN,
  }),
});

/** The policy row for a kind on a route, or null for a kind this page does not know. */
export function policyFor(route: 'player' | 'host', kind: string): Policy | null {
  const table: Readonly<Record<string, Policy>> = POLICY[route];
  return Object.hasOwn(table, kind) ? table[kind] : null;
}

// ---------- sealing ----------

/** Freezes a body and every list or object inside it. */
function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) freezeDeep(inner);
    Object.freeze(value);
  }
  return value;
}

/** A plain copy, so freezing the sealed body never freezes what the caller still holds. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Adds the action id at the tap. The answer is frozen. */
export function sealPlayer(body: PlayerBody, ids: Ids): PlayerAction {
  return freezeDeep({ ...copy(body), actionId: ids.actionId() } as PlayerAction);
}

/** Adds the action id and the version on screen at the tap (rule R5). The answer is frozen. */
export function sealHost(body: HostBody, seen: number, ids: Ids): HostAction {
  return freezeDeep({ ...copy(body), seen, actionId: ids.actionId() } as HostAction);
}

// ---------- player bodies ----------

/** Draws the deviceToken. The server uses it only when the browser has no valid cookie. */
export function joinBody(door: Door, handle: string, ids: Ids): PlayerBody {
  return { action: 'join', ...door, handle, deviceToken: ids.token() };
}

/** Draws the deviceToken. `switch` lets go of this browser's other player in the same write. */
export function reattachBody(door: Door, playerId: PlayerId, ids: Ids, opts?: { switch?: boolean }): PlayerBody {
  const body: PlayerBody = { action: 'reattach', ...door, playerId, deviceToken: ids.token() };
  return opts?.switch === true ? { ...body, switch: true } : body;
}

/** Each id once, in the order given. */
function once(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

/**
 * Null when there is nothing to send: both lists empty and nothing stored. Both lists empty with a ranking stored
 * takes the ranking back (`ranking: null`).
 */
export function ballotBody(flightId: string, ranking: readonly CubeId[], avoid: readonly CubeId[], stored: boolean): PlayerBody | null {
  const ranked = once(ranking);
  const avoided = once(avoid);
  if (ranked.length === 0 && avoided.length === 0) return stored ? { action: 'ballot', flightId, ranking: null } : null;
  return avoided.length === 0 ? { action: 'ballot', flightId, ranking: ranked } : { action: 'ballot', flightId, ranking: ranked, avoid: avoided };
}

/**
 * The result a score button stands for, or the three pickers when `extra` is given. Null for a key that is not a
 * score key and for numbers that do not fit a best-of-three match.
 */
function resultFor(key: string, extra: { won: number; lost: number; drawn: number } | undefined): ResultInput | null {
  let result: ResultInput;
  if (extra !== undefined) {
    result = extra.drawn === 0 ? { kind: 'games', won: extra.won, lost: extra.lost } : { kind: 'games', won: extra.won, lost: extra.lost, drawn: extra.drawn };
  } else if (Object.hasOwn(SCORE_KEYS, key)) {
    result = { ...SCORE_KEYS[key] };
  } else {
    return null;
  }
  return readResult(result, 'a') === null ? null : result;
}

/** Through `SCORE_KEYS` in acts.ts and `readResult`. `both-lose` is on the host pad only, so it is null here. */
export function reportBody(podId: string, round: number, key: string, extra?: { won: number; lost: number; drawn: number }): PlayerBody | null {
  if (extra === undefined && key === 'both-lose') return null;
  const result = resultFor(key, extra);
  return result === null ? null : { action: 'report', podId, round, result };
}

/**
 * The stored result told again from one side, for "Agree". A score with games goes back as those games; a bare
 * result goes back as the same bare result. Null for a result a player cannot send (both lost) and for games that
 * do not fit a match.
 */
export function agreeBody(podId: string, round: number, stored: MatchResult, side: 'a' | 'b'): PlayerBody | null {
  if (stored.how === 'intentional-draw') return reportBody(podId, round, 'id');
  if (stored.games !== null) {
    const won = side === 'a' ? stored.games.a : stored.games.b;
    const lost = side === 'a' ? stored.games.b : stored.games.a;
    return reportBody(podId, round, '', { won, lost, drawn: stored.games.drawn });
  }
  if (stored.winner === 'draw') return reportBody(podId, round, 'draw');
  if (stored.winner === 'neither') return null;
  if (stored.winner !== side) return reportBody(podId, round, 'concede:0');
  return { action: 'report', podId, round, result: { kind: 'win' } };
}

export function releaseBody(): PlayerBody {
  return { action: 'release' };
}

/** `won` is 1 when the player won a game of the match they leave. */
export function playerDropBody(podId: string, won: 0 | 1): PlayerBody {
  return won === 1 ? { action: 'drop', podId, won: 1 } : { action: 'drop', podId };
}

/** M2. "Change my name". The handle goes as given: the caller cleans it with `cleanHandle` first. */
export function renameBody(handle: string): PlayerBody {
  return { action: 'rename', handle };
}

/** M2. "Leave the draft", before a seat. */
export function leaveBody(): PlayerBody {
  return { action: 'leave' };
}

// ---------- host bodies ----------

export function doorBody(op: 'rotate' | 'shut' | 'open'): HostBody {
  return { action: 'door', op };
}

export function addPlayerBody(handle: string): HostBody {
  return { action: 'add-player', handle };
}

/** A null ranking takes the ranking back. */
export function setBallotBody(playerId: PlayerId, flightId: string, ranking: readonly CubeId[] | null, avoid: readonly CubeId[] = []): HostBody {
  if (ranking === null) return { action: 'set-ballot', playerId, flightId, ranking: null };
  const avoided = once(avoid);
  const body: HostBody = { action: 'set-ballot', playerId, flightId, ranking: once(ranking) };
  return avoided.length === 0 ? body : { ...body, avoid: avoided };
}

/** Each player once. The server takes 1 to 20. */
export function removePlayersBody(playerIds: readonly PlayerId[]): HostBody {
  return { action: 'remove-players', playerIds: once(playerIds) };
}

export function confirmHoldBody(holdId: string): HostBody {
  return { action: 'confirm-hold', holdId };
}

export function removeHoldBody(holdId: string): HostBody {
  return { action: 'remove-hold', holdId };
}

export function lockPlayerBody(playerId: PlayerId, locked: boolean): HostBody {
  return { action: 'lock-player', playerId, locked };
}

/** A Cube from the Library by id, or any Cube by its typed name. */
export function addCubeBody(cube: { libraryId: string } | { name: string }): HostBody {
  return 'libraryId' in cube ? { action: 'add-cube', libraryId: cube.libraryId } : { action: 'add-cube', name: cube.name };
}

export function removeCubeBody(cubeId: CubeId): HostBody {
  return { action: 'remove-cube', cubeId };
}

/** The pod count only. Null hands the count back to the engine. The other overrides go through `flightOverridesBody`. */
export function setFlightBody(flightId: string, podCount: number | null): HostBody {
  return { action: 'set-flight', flightId, podCount };
}

export function fireBody(flightId: string, force = false): HostBody {
  return force ? { action: 'fire', flightId, force: true } : { action: 'fire', flightId };
}

export function unstageBody(flightId: string): HostBody {
  return { action: 'unstage', flightId };
}

export function setRoundsBody(podId: string, rounds: number): HostBody {
  return { action: 'set-rounds', podId, rounds };
}

/** `round` is the next round's number, so a second tap is refused. */
export function startRoundBody(podId: string, round: number, startTimer: boolean): HostBody {
  return startTimer ? { action: 'start-round', podId, round, startTimer: true } : { action: 'start-round', podId, round };
}

/** `round` is the timer's round as the host saw it. `seconds` goes with `extend` only, is never 0, and is at most an hour either way. */
export function timerBody(podId: string, round: number, op: TimerOp, seconds?: number): HostBody | null {
  if (op !== 'extend') return { action: 'timer', podId, round, op };
  if (seconds === undefined || !Number.isInteger(seconds) || seconds === 0 || Math.abs(seconds) > DRAFT_LIMITS.timerExtendSeconds) return null;
  return { action: 'timer', podId, round, op, seconds };
}

/**
 * A result told from `playerId`'s side, by score key or by the three pickers. A null key clears the result. Null
 * for a key that is not a score key and for numbers that do not fit.
 */
export function setResultBody(
  podId: string,
  round: number,
  playerId: PlayerId,
  key: string | null,
  extra?: { won: number; lost: number; drawn: number },
): HostBody | null {
  if (key === null) return { action: 'set-result', podId, round, playerId, result: null };
  const result = resultFor(key, extra);
  return result === null ? null : { action: 'set-result', podId, round, playerId, result };
}

export function dropBody(podId: string, playerId: PlayerId, won: 0 | 1): HostBody {
  return won === 1 ? { action: 'drop', podId, playerId, won: 1 } : { action: 'drop', podId, playerId };
}

export function reinstateBody(podId: string, playerId: PlayerId): HostBody {
  return { action: 'reinstate', podId, playerId };
}

export function undoRoundBody(podId: string, round: number): HostBody {
  return { action: 'undo-round', podId, round };
}

/** With no seat the server gives one past the highest. */
export function addLateBody(podId: string, playerId: PlayerId, seat?: number): HostBody {
  return seat === undefined ? { action: 'add-late', podId, playerId } : { action: 'add-late', podId, playerId, seat };
}

export function finishPodBody(podId: string): HostBody {
  return { action: 'finish-pod', podId };
}

export function reopenPodBody(podId: string): HostBody {
  return { action: 'reopen-pod', podId };
}

export function closeBody(): HostBody {
  return { action: 'close' };
}

// ---------- host bodies, M2 ----------

/** The handle goes as given: the caller cleans it with `cleanHandle` first. Also in the fix window. */
export function renamePlayerBody(playerId: PlayerId, handle: string): HostBody {
  return { action: 'rename-player', playerId, handle };
}

/**
 * The host overrides of a flight. Only the fields named in `change` are sent, so every other override keeps its
 * value; null clears one. `locks` is the whole list (an empty list clears them), one lock a player at most.
 */
export function flightOverridesBody(
  flightId: string,
  change: { podCount?: number | null; lineup?: readonly CubeId[] | null; locks?: readonly Lock[]; featured?: Lock | null },
): HostBody {
  const body: Extract<HostBody, { action: 'set-flight' }> = { action: 'set-flight', flightId };
  if (change.podCount !== undefined) body.podCount = change.podCount;
  if (change.lineup !== undefined) body.lineup = change.lineup === null ? null : once(change.lineup);
  if (change.locks !== undefined) {
    const byPlayer = new Map<PlayerId, Lock>();
    for (const lock of change.locks) byPlayer.set(lock.playerId, { playerId: lock.playerId, cubeId: lock.cubeId });
    body.locks = [...byPlayer.values()];
  }
  if (change.featured !== undefined) body.featured = change.featured === null ? null : { playerId: change.featured.playerId, cubeId: change.featured.cubeId };
  return body;
}

/** Plan seats, or plan them again. */
export function stageBody(flightId: string): HostBody {
  return { action: 'stage', flightId };
}

/** One edit to the stored seat plan, with only the fields that edit has. */
export function editSeatingBody(flightId: string, edit: SeatingEdit): HostBody {
  return { action: 'edit-seating', flightId, edit: seatingEdit(edit) };
}

function seatingEdit(edit: SeatingEdit): SeatingEdit {
  switch (edit.kind) {
    case 'add-player':
    case 'remove-player':
    case 'unseat':
      return { kind: edit.kind, playerId: edit.playerId };
    case 'seat':
      return { kind: 'seat', playerId: edit.playerId, table: edit.table };
    case 'swap':
      return { kind: 'swap', a: edit.a, b: edit.b };
    case 'set-cube':
      return { kind: 'set-cube', table: edit.table, cubeId: edit.cubeId };
    case 'add-table':
      return { kind: 'add-table', cubeId: edit.cubeId };
    case 'remove-table':
      return { kind: 'remove-table', table: edit.table };
    case 'swap-tables':
      return { kind: 'swap-tables', a: edit.a, b: edit.b };
    default:
      return edit;
  }
}

/** Before the pod's round 1. */
export function removeFromPodBody(podId: string, playerId: PlayerId): HostBody {
  return { action: 'remove-from-pod', podId, playerId };
}

/** Before any pod of the flight pairs a round. Null for a move to the pod the player is in. */
export function moveToPodBody(podId: string, toPodId: string, playerId: PlayerId): HostBody | null {
  return podId === toPodId ? null : { action: 'move-to-pod', podId, toPodId, playerId };
}

/**
 * The Cube this pod ends with. With `swapWith`, that Cube is at the pod named now, and the two pods trade Cubes in
 * one write. A `swapWith` that names the pod itself is left out. Also in the fix window.
 */
export function setPodCubeBody(podId: string, cubeId: CubeId, swapWith?: string): HostBody {
  return swapWith === undefined || swapWith === podId ? { action: 'set-pod-cube', podId, cubeId } : { action: 'set-pod-cube', podId, cubeId, swapWith };
}

/**
 * Pair the open part of the pod's latest round again. An empty list is left out; with no `pairs` the engine pairs.
 * A null second player of a pair is the bye.
 */
export function repairBody(
  podId: string,
  round: number,
  opts: { reopen?: readonly PlayerId[]; pullIn?: readonly PlayerId[]; pairs?: readonly (readonly [PlayerId, PlayerId | null])[] } = {},
): HostBody {
  const body: Extract<HostBody, { action: 'repair' }> = { action: 'repair', podId, round };
  if (opts.reopen !== undefined && opts.reopen.length > 0) body.reopen = once(opts.reopen);
  if (opts.pullIn !== undefined && opts.pullIn.length > 0) body.pullIn = once(opts.pullIn);
  if (opts.pairs !== undefined && opts.pairs.length > 0) body.pairs = opts.pairs.map(([a, b]): [PlayerId, PlayerId | null] => [a, b]);
  return body;
}

/** Every player of the pod once, in the new seat order. */
export function reseatBody(podId: string, order: readonly PlayerId[]): HostBody {
  return { action: 'reseat', podId, order: once(order) };
}

/**
 * Draws the new link's token, a new one on every call, so the caller keeps `body.token` in memory to build the link
 * once the answer is in. A label left empty is left out, so the server names the link.
 */
export function cohostBody(ids: Ids, label?: string): HostBody {
  const token = ids.token();
  return label === undefined || label.trim() === '' ? { action: 'cohost', token } : { action: 'cohost', token, label: label.trim() };
}

export function revokeBody(hostId: string): HostBody {
  return { action: 'revoke', hostId };
}

/** Only the fields set are sent. Null when nothing is set. */
export function settingsBody(change: { title?: string; roundMinutes?: number; closesAt?: string }): HostBody | null {
  const body: Extract<HostBody, { action: 'settings' }> = { action: 'settings' };
  if (change.title !== undefined) body.title = change.title;
  if (change.roundMinutes !== undefined) body.roundMinutes = change.roundMinutes;
  if (change.closesAt !== undefined) body.closesAt = change.closesAt;
  return Object.keys(body).length === 1 ? null : body;
}

/** Main host only, before seats are out. */
export function deleteBody(): HostBody {
  return { action: 'delete' };
}

/** The target a pod fix is checked against after a 409 `stale` (section 6.5), or null for any other action. */
export function fixFor(body: HostBody): PodFix | null {
  switch (body.action) {
    case 'set-result':
      return { kind: 'match', podId: body.podId, round: body.round, playerId: body.playerId };
    case 'drop':
    case 'reinstate':
      return { kind: 'player', podId: body.podId, playerId: body.playerId };
    case 'add-late':
      return { kind: 'late', podId: body.podId, playerId: body.playerId };
    case 'set-pod-cube':
      return body.swapWith === undefined ? { kind: 'pod-cube', podId: body.podId } : { kind: 'pod-cube', podId: body.podId, withPodId: body.swapWith };
    default:
      return null;
  }
}

// ---------- the door and create ----------

/** The body of the door lookup, from a typed code or a door key. */
export function doorLookupBody(door: Door): DoorBody {
  return 'key' in door ? { key: door.key } : { code: door.code };
}

/**
 * Draws the ids once: the action id, the host token and, when the host plays, a device token. A field left empty
 * on the form is left out, so the server's defaults apply. The host key and the Turnstile token ride along and are
 * never stored (see `storedCreate`).
 */
export function createBody(model: NewModel, hostKey: string, turnstileToken: string | null, ids: Ids): CreateBody {
  const body: CreateBody = {
    actionId: ids.actionId(),
    hostToken: ids.token(),
    cubes: model.picks.map((pick) => ('libraryId' in pick ? { libraryId: pick.libraryId } : { name: pick.name })),
  };
  const title = model.title.trim();
  if (title !== '') body.title = title;
  if (Number.isInteger(model.minutes)) body.roundMinutes = model.minutes;
  const closes = model.closesAt === null ? Number.NaN : Date.parse(model.closesAt);
  if (Number.isFinite(closes)) body.closesAt = new Date(closes).toISOString();
  if (model.practice) body.practice = true;
  if (model.playing) body.host = { handle: model.handle, deviceToken: ids.token() };
  return withSecrets(body, hostKey, turnstileToken);
}

function withSecrets(body: CreateBody, hostKey: string, turnstileToken: string | null): CreateBody {
  const { hostKey: _oldKey, turnstileToken: _oldCheck, ...rest } = body;
  const next: CreateBody = { ...rest };
  if (hostKey !== '') next.hostKey = hostKey;
  if (turnstileToken !== null && turnstileToken !== '') next.turnstileToken = turnstileToken;
  return next;
}

/** A create as the tab tier keeps it: the same ids, with no host key and no Turnstile token. */
export function storedCreate(body: CreateBody, label: string, bornAt: number): StoredWrite {
  const { hostKey: _key, turnstileToken: _check, ...rest } = body;
  return { id: body.actionId, route: 'create', kind: 'create', body: copy(rest), label, bornAt, holdId: null };
}

/** A resend: the same ids, fresh secrets. */
export function withCreateSecrets(stored: StoredWrite, hostKey: string, turnstileToken: string | null): CreateBody {
  return withSecrets(copy(stored.body) as CreateBody, hostKey, turnstileToken);
}

/** M2. A rescue: the host key and the door code as typed, with a new action id and a new token on every tap. */
export function rescueBody(hostKey: string, code: string, ids: Ids, label?: string): RescueBody {
  const body: RescueBody = { action: 'rescue', actionId: ids.actionId(), hostKey, code, token: ids.token() };
  return label === undefined || label.trim() === '' ? body : { ...body, label: label.trim() };
}
