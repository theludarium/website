// Pod actions for Cube drafts: rounds, results, the round timer, drops, late seats, moves between pods, a pod's Cube
// and reseats, plus the shared pod step players.ts also runs for a player's report and drop.
// Spec: docs/drafts/DATA-AND-API.md sections 2 (Pod, Round timer), 5 (Numbers), 6 (Pod actions, Seats after fire), 7 (Host actions: Pod; Player actions).
import { isId } from '../../lib/drafts/codes.ts';
import { DRAFTS_ENGINE_VERSION, type ActionDetail, type PodStatus, type TimerOp } from '../../lib/drafts/shared.ts';
import type { PodAction, PodState } from '../../lib/drafts/types.ts';
import { actionDetail } from '../../lib/drafts/validate.ts';
import type { D1Statement } from '../where-we-play/env.ts';
import { check, DRAFT_BY_SLUG, lines } from './db.ts';
import {
  applyPod,
  hostPodAction,
  moveActions,
  nightAfterFire,
  nightPlayer,
  podStatus,
  readPodState,
  reseatPod,
  runningCubes,
  seatAfterFire,
  seatsAfterCubeChange,
  seatsAfterCubeSwap,
  type ReportFlag,
} from './engine-io.ts';
import type { DraftsD1 } from './env.ts';
import type { HostBody, HostHandlers, HostWrite } from './staging.ts';
import type { Decision, Loaded, Plan, Scope, Unique, WriteContext, WriteRefusal } from './write.ts';

/** The version this batch's bump made: statements after the bump stamp with it (section 5, The guard). */
const NEW_VERSION = '(SELECT version FROM drafts WHERE id = ?1)';
const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;

/** A row as a load statement read it. */
type Row = Record<string, unknown>;

/** Decimal id text as a bound integer; anything else binds as null, which matches no row. */
const idOf = (id: string): number | null => (isId(id) ? Number(id) : null);
const textOf = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const gone = (): WriteRefusal => ({ error: 'gone' });
const bad = (): WriteRefusal => ({ error: 'bad' });
const isPlan = (decision: Decision): decision is Plan => 'statements' in decision;

/** The first row a load statement read, or undefined when it read none. */
const firstOf = (loaded: Loaded, name: string): Row | undefined => loaded.rows[name]?.[0];
const rowsOf = (loaded: Loaded, name: string): Row[] => loaded.rows[name] ?? [];

// ---------- the shared pod step (section 6, Pod actions) ----------

/**
 * One pod's row for a write's load batch (WriteAction.load), keyed by the slug as ?1 like every load statement, so a
 * pod of another draft reads no row. podStep reads this row, so every caller loads the pod here, not with its own SQL.
 */
export function podLoad(db: DraftsD1, slug: string, podId: string): D1Statement {
  return db
    .prepare(
      `SELECT id, flight_id, table_number, draft_cube_id, status, state, engine, timer_round, timer_state, length_ms, remaining_ms,
              ends_at, changed_version, finished_at
       FROM draft_pods WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
    )
    .bind(slug, isId(podId) ? Number(podId) : null);
}

/** What a caller lays into a changed pod's plan: draft_actions.detail from its body (actionDetail), and a player report's flag. */
export type PodStepExtra = { detail?: ActionDetail; flag?: ReportFlag | null };

/**
 * The pod row's new state, with its derived status, the engine version, updated_at, and finished_at: kept while the
 * pod stays finished, now when it becomes finished, NULL otherwise. The pod stamp is the plan's, not this statement's.
 */
function podRowWrite(db: DraftsD1, loaded: Loaded, pod: Row, state: PodState, status: PodStatus): D1Statement {
  const at = loaded.now.toISOString();
  const finishedAt = status === 'finished' ? (textOf(pod.finished_at) ?? at) : null;
  return db
    .prepare('UPDATE draft_pods SET state = ?3, status = ?4, engine = ?5, updated_at = ?6, finished_at = ?7 WHERE id = ?2 AND draft_id = ?1')
    .bind(loaded.draft.id, Number(pod.id), JSON.stringify(state), status, DRAFTS_ENGINE_VERSION, at, finishedAt);
}

/**
 * The shared pod step (section 6, Pod actions): applies one engine PodAction to a pod's row as podLoad read it, and
 * answers what a decide callback answers for it. `pod` undefined (no row at load) is 404 gone; an engine refusal comes
 * back as it is, with from 'pod'. When the state does not change (a same report), nothing is written: unchanged, with
 * the notices. Otherwise the plan section 6 gives: the pod row's state, status, engine, updated_at and finished_at, the
 * pod stamp, the notices, `extra.flag`, detail as `extra.detail` with `pod` set to the action as applied, and the pod
 * and its flight on the action row. A caller adds its own statements (timer columns, seats, the flight) to that plan;
 * move-to-pod runs the step once per pod. pods.ts runs it for every engine pod action, players.ts for report and drop.
 * Nothing a person sends makes it throw; a stored state that does not read is a server fault, which runWrite logs.
 */
export function podStep(db: DraftsD1, loaded: Loaded, pod: Record<string, unknown> | undefined, action: PodAction, extra: PodStepExtra = {}): Decision {
  if (pod === undefined) return gone();
  const applied = applyPod(readPodState(pod.state), action);
  if ('error' in applied) return applied;
  if (!applied.changed) return { nothing: true, notices: applied.notices };
  const podId = String(pod.id);
  return {
    statements: [podRowWrite(db, loaded, pod, applied.state, applied.status)],
    stamps: [{ scope: 'pod', podId }],
    notices: applied.notices,
    flag: extra.flag ?? null,
    detail: { ...extra.detail, pod: action },
    row: { flightId: String(pod.flight_id), podId },
  };
}

/** The pod step for a host action the engine takes, with the body's detail; `more` adds the action's own statements to a changed pod's plan. */
function hostStep(db: DraftsD1, loaded: Loaded, body: HostBody<PodKind>, more?: (pod: Row, plan: Plan) => Plan): Decision {
  const action = hostPodAction(body);
  if (action === null) return bad();
  const pod = firstOf(loaded, 'pod');
  const step = podStep(db, loaded, pod, action, { detail: actionDetail(body) });
  return isPlan(step) && pod !== undefined && more !== undefined ? more(pod, step) : step;
}

/** A plan with more statements after its own. */
const withStatements = (plan: Plan, statements: D1Statement[]): Plan => ({ ...plan, statements: [...plan.statements, ...statements] });

// ---------- the round timer (section 2, Round timer) ----------

/** A pod's timer columns as stored. */
type Timer = { round: number; state: string; lengthMs: number; remainingMs: number; endsAt: string | null };

const timerOf = (pod: Row): Timer => ({
  round: Number(pod.timer_round),
  state: String(pod.timer_state),
  lengthMs: Number(pod.length_ms),
  remainingMs: Number(pod.remaining_ms),
  endsAt: textOf(pod.ends_at),
});

const sameTimer = (a: Timer, b: Timer) =>
  a.round === b.round && a.state === b.state && a.lengthMs === b.lengthMs && a.remainingMs === b.remainingMs && a.endsAt === b.endsAt;

/** The timer columns, and nothing else: a timer change stamps nothing (section 5, Numbers). */
function timerWrite(db: DraftsD1, loaded: Loaded, pod: Row, timer: Timer): D1Statement {
  return db
    .prepare('UPDATE draft_pods SET timer_round = ?3, timer_state = ?4, length_ms = ?5, remaining_ms = ?6, ends_at = ?7 WHERE id = ?2 AND draft_id = ?1')
    .bind(loaded.draft.id, Number(pod.id), timer.round, timer.state, timer.lengthMs, timer.remainingMs, timer.endsAt);
}

/** A round's timer from round_minutes: idle, or running from now (start-round with startTimer, undo-round, reset). */
function roundTimer(loaded: Loaded, round: number, running: boolean): Timer {
  const length = loaded.draft.roundMinutes * MINUTE_MS;
  const endsAt = running ? new Date(loaded.now.getTime() + length).toISOString() : null;
  return { round, state: running ? 'running' : 'idle', lengthMs: length, remainingMs: length, endsAt };
}

/**
 * The timer after one op, or null when the op does not fit its state: start from idle, pause from running, resume
 * from paused; extend and reset from any. Extend never moves ends_at before now, nor the time left below 0. "Time is
 * up" is never stored: it is running with ends_at at or before now, so a pause then keeps 0.
 */
function timerAfter(timer: Timer, op: TimerOp, seconds: number, loaded: Loaded): Timer | null {
  const now = loaded.now.getTime();
  const iso = (ms: number) => new Date(ms).toISOString();
  const read = timer.endsAt === null ? Number.NaN : Date.parse(timer.endsAt);
  const endsMs = Number.isFinite(read) ? read : now;
  switch (op) {
    case 'start':
      return timer.state === 'idle' ? { ...timer, state: 'running', endsAt: iso(now + timer.remainingMs) } : null;
    case 'pause':
      return timer.state === 'running' ? { ...timer, state: 'paused', remainingMs: Math.max(0, endsMs - now), endsAt: null } : null;
    case 'resume':
      return timer.state === 'paused' ? { ...timer, state: 'running', endsAt: iso(now + timer.remainingMs) } : null;
    case 'extend':
      if (timer.state === 'running') return { ...timer, endsAt: iso(Math.max(now, endsMs + seconds * SECOND_MS)) };
      return { ...timer, remainingMs: Math.max(0, timer.remainingMs + seconds * SECOND_MS) };
    case 'reset':
      return roundTimer(loaded, timer.round, false);
    default:
      return null;
  }
}

/** The timer action (mode timer): the round named must be the timer's, and the op must fit its state; both else 409 timer. */
function timerDecision(db: DraftsD1, loaded: Loaded, body: HostBody<'timer'>): Decision {
  const pod = firstOf(loaded, 'pod');
  if (pod === undefined) return gone();
  // A finished pod takes no change but reopen, as in the engine and reseat: its clock stays idle at 0 until then.
  if (podStatus(readPodState(pod.state)) === 'finished') return { error: 'finished', from: 'pod' };
  const timer = timerOf(pod);
  // Naming the round makes a tap on an old view a refusal: the clock may belong to the next round by now.
  if (body.round !== timer.round) return { error: 'timer' };
  const next = timerAfter(timer, body.op, body.seconds ?? 0, loaded);
  if (next === null) return { error: 'timer' };
  if (sameTimer(timer, next)) return { nothing: true };
  return { statements: [timerWrite(db, loaded, pod, next)], detail: actionDetail(body), row: { flightId: String(pod.flight_id), podId: String(pod.id) } };
}

// ---------- reads for seats after fire (section 6, Seats after fire) ----------

/** The flight of the pod bound as ?2, in the draft of the slug bound as ?1. */
const FLIGHT_OF_POD = `(SELECT flight_id FROM draft_pods WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG})`;

const READ = {
  flight: `SELECT id, seed, status FROM draft_flights WHERE id = ${FLIGHT_OF_POD} AND draft_id = ${DRAFT_BY_SLUG}`,
  /** Each pod of the flight with the number of rounds it has paired, which move-to-pod reads (decision 49). */
  pods: `SELECT id, draft_cube_id, changed_version, json_array_length(state, '$.rounds') AS rounds
         FROM draft_pods WHERE flight_id = ${FLIGHT_OF_POD} AND draft_id = ${DRAFT_BY_SLUG} ORDER BY table_number`,
  entries: `SELECT player_id, ranking, avoid FROM draft_entries WHERE flight_id = ${FLIGHT_OF_POD} AND draft_id = ${DRAFT_BY_SLUG} ORDER BY player_id`,
  seats: `SELECT player_id, pod_id, rank, avoided, reason FROM draft_seats WHERE flight_id = ${FLIGHT_OF_POD} AND draft_id = ${DRAFT_BY_SLUG} ORDER BY player_id`,
  cubes: `SELECT id, cube_name FROM draft_cubes WHERE draft_id = ${DRAFT_BY_SLUG} ORDER BY id`,
  player: `SELECT id FROM draft_players WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
  seat: `SELECT pod_id FROM draft_seats WHERE flight_id = ${FLIGHT_OF_POD} AND player_id = ?3 AND draft_id = ${DRAFT_BY_SLUG}`,
} as const;

/** What a seat made or moved after fire reads, by the pod: its flight, the flight's pods and entries, and the draft's Cubes. */
function flightLoads(ctx: WriteContext, podId: string): Record<string, D1Statement> {
  const pod = idOf(podId);
  return {
    flight: ctx.db.prepare(READ.flight).bind(ctx.slug, pod),
    pods: ctx.db.prepare(READ.pods).bind(ctx.slug, pod),
    entries: ctx.db.prepare(READ.entries).bind(ctx.slug, pod),
    cubes: ctx.db.prepare(READ.cubes).bind(ctx.slug),
  };
}

/** A player's priority becomes the carry of the seat made or moved, as at fire. The player stamp is the plan's. */
function priorityWrite(db: DraftsD1, draftId: number, playerId: string, carry: number): D1Statement {
  return db.prepare('UPDATE draft_players SET priority = ?3 WHERE id = ?2 AND draft_id = ?1').bind(draftId, idOf(playerId), carry);
}

// ---------- add-late, remove-from-pod, move-to-pod ----------

/** add-late: the engine's add-late, the entry when the player has none, the seat with host-seated fields, and the priority. */
function addLate(db: DraftsD1, loaded: Loaded, body: HostBody<'add-late'>): Decision {
  const pod = firstOf(loaded, 'pod');
  const flight = firstOf(loaded, 'flight');
  if (pod === undefined || flight === undefined || firstOf(loaded, 'player') === undefined) return gone();
  if (firstOf(loaded, 'seat') !== undefined) return { error: 'seated' };
  return hostStep(db, loaded, body, (row, plan) => {
    const draftId = loaded.draft.id;
    const flightId = String(row.flight_id);
    const at = loaded.now.toISOString();
    const entries = rowsOf(loaded, 'entries');
    const night = nightAfterFire(flight, rowsOf(loaded, 'cubes'), entries);
    const seat = seatAfterFire(nightPlayer(night, body.playerId), String(row.draft_cube_id), runningCubes(rowsOf(loaded, 'pods')), 'host-seated');
    // A walk-up after fire has no entry yet; the entry is born at this version with no ballot (section 7, add-late).
    const entered = entries.some((entry) => String(entry.player_id) === body.playerId);
    const entry = db
      .prepare(
        `INSERT INTO draft_entries (draft_id, flight_id, player_id, ranking, avoid, entered_by, changed_version, created_at, updated_at)
         VALUES (?1, ?2, ?3, NULL, NULL, NULL, ${NEW_VERSION}, ?4, ?4)`,
      )
      .bind(draftId, idOf(flightId), idOf(body.playerId), at);
    const seatRow = db
      .prepare('INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, rank, avoided, carry, reason, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
      .bind(draftId, idOf(flightId), Number(row.id), idOf(body.playerId), seat.rank, seat.avoided ? 1 : 0, seat.carry, JSON.stringify(seat.reason), at);
    const stamps: Scope[] = [...(plan.stamps ?? []), { scope: 'player', playerId: body.playerId }];
    if (!entered) stamps.push({ scope: 'flight', flightId });
    return {
      ...withStatements(plan, [...(entered ? [] : [entry]), seatRow, priorityWrite(db, draftId, body.playerId, seat.carry)]),
      // A remove-players or leave landing after the load stamps no pod: the line makes it 409 stale, not a failed foreign key.
      checks: [...(plan.checks ?? []), check(lines.playersExist([body.playerId]), { error: 'stale' })],
      stamps,
      uniques: [seatTaken(db, draftId, flightId, body.playerId)],
    };
  });
}

/** Classify step 7 for a seat made after fire: a seat of this player already in the flight is 409 seated. */
function seatTaken(db: DraftsD1, draftId: number, flightId: string, playerId: string): Unique {
  return {
    read: db.prepare('SELECT pod_id FROM draft_seats WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ?1').bind(draftId, idOf(flightId), idOf(playerId)),
    found: () => ({ error: 'seated' }),
  };
}

/** move-to-pod: the engine's remove on one pod and add-late on the other, before any pod of the flight paired a round. */
function moveToPod(db: DraftsD1, loaded: Loaded, body: HostBody<'move-to-pod'>): Decision {
  const from = firstOf(loaded, 'pod');
  const to = firstOf(loaded, 'toPod');
  const flight = firstOf(loaded, 'flight');
  if (from === undefined || to === undefined || flight === undefined) return gone();
  // Both pods must sit in one flight; a Stage 1 draft has one flight, so only a hand-made body can name two.
  if (String(from.flight_id) !== String(to.flight_id)) return bad();
  const pods = rowsOf(loaded, 'pods');
  // A round paired at any pod of the flight refuses the move (decision 49). A pod finished before its round 1 paired
  // none, so it does not; the engine refuses a move from or to that pod with `finished`.
  if (pods.some((pod) => Number(pod.rounds) > 0)) return { error: 'started' };
  const moves = moveActions(body.playerId);
  const left = podStep(db, loaded, from, moves.from);
  if (!isPlan(left)) return left;
  const joined = podStep(db, loaded, to, moves.to);
  if (!isPlan(joined)) return joined;
  const draftId = loaded.draft.id;
  const flightId = String(from.flight_id);
  const night = nightAfterFire(flight, rowsOf(loaded, 'cubes'), rowsOf(loaded, 'entries'));
  const seat = seatAfterFire(nightPlayer(night, body.playerId), String(to.draft_cube_id), runningCubes(pods), 'host-moved');
  const seatMove = db
    .prepare('UPDATE draft_seats SET pod_id = ?4, rank = ?5, avoided = ?6, carry = ?7, reason = ?8 WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ?1')
    .bind(draftId, idOf(flightId), idOf(body.playerId), Number(to.id), seat.rank, seat.avoided ? 1 : 0, seat.carry, JSON.stringify(seat.reason));
  return {
    statements: [...left.statements, ...joined.statements, seatMove, priorityWrite(db, draftId, body.playerId, seat.carry)],
    checks: [check(lines.flightUnstarted(flightId), { error: 'started' })],
    stamps: [...(left.stamps ?? []), ...(joined.stamps ?? []), { scope: 'player', playerId: body.playerId }],
    notices: [...(left.notices ?? []), ...(joined.notices ?? [])],
    // Two engine actions ran, so the detail keeps the body's ids and names neither as `pod`.
    detail: actionDetail(body),
    row: { flightId, podId: String(from.id) },
  };
}

// ---------- set-pod-cube (decisions 61 and 62) ----------

/** Each seat's new private fields as one JSON list, read by one statement through json_each; the reason goes as JSON text. */
const seatList = (updates: readonly { playerId: string; rank: number; avoided: boolean; carry: number; reason: unknown }[]) =>
  JSON.stringify(updates.map((u) => ({ playerId: u.playerId, rank: u.rank, avoided: u.avoided ? 1 : 0, carry: u.carry, reason: JSON.stringify(u.reason) })));

/**
 * set-pod-cube: the pod's Cube; decided live, every seat of the flight, the priorities that change, lineup_by, and every
 * pod stamp of the flight. With `swapWith` the two pods trade Cubes in the one write (swapCubes), so a swap needs no
 * spare Cube.
 */
function setPodCube(db: DraftsD1, loaded: Loaded, body: HostBody<'set-pod-cube'>): Decision {
  const pod = firstOf(loaded, 'pod');
  const flight = firstOf(loaded, 'flight');
  const cubes = rowsOf(loaded, 'cubes');
  if (pod === undefined || flight === undefined || !cubes.some((cube) => String(cube.id) === body.cubeId)) return gone();
  const live = loaded.draft.status === 'live';
  const pods = rowsOf(loaded, 'pods');
  const podId = String(pod.id);
  // The pod a swap names must be another pod of this pod's flight: the reader refuses the pod itself, and `pods` holds only this flight's.
  const other = body.swapWith === undefined ? undefined : pods.find((row) => String(row.id) === body.swapWith);
  if (body.swapWith !== undefined && (other === undefined || String(other.id) === podId)) return gone();
  // Decided live, the carry and reasons it rewrites depend on every pod of the flight, so one changed after `seen` is
  // stale at once, before any rule, as seen mode answers for the pod's own stamp.
  if (live && pods.some((row) => Number(row.changed_version) > body.seen)) return { error: 'stale' };
  // A swap is decided from a view in which the other pod holds cubeId; when it does not, that view is old.
  if (other !== undefined && String(other.draft_cube_id) !== body.cubeId) return { error: 'stale' };
  if (String(pod.draft_cube_id) === body.cubeId) return { nothing: true };
  if (other === undefined && pods.some((row) => String(row.draft_cube_id) === body.cubeId)) return { error: 'in-use' };
  const draftId = loaded.draft.id;
  const flightId = String(pod.flight_id);
  const at = loaded.now.toISOString();
  const cubeWrite = (row: Row, cubeId: string) =>
    db.prepare('UPDATE draft_pods SET draft_cube_id = ?3, updated_at = ?4 WHERE id = ?2 AND draft_id = ?1').bind(draftId, Number(row.id), idOf(cubeId), at);
  const cubeWrites = other === undefined ? [cubeWrite(pod, body.cubeId)] : swapCubes(db, draftId, pod, other, cubeWrite);
  // A swap holds both pods' stamps to the values loaded (its read set), so neither Cube can have moved by the batch:
  // it needs no in-use line, and the Cube the other pod holds cannot be removed while it is there.
  const checks =
    other === undefined
      ? [check(lines.cubesExist([body.cubeId]), { error: 'stale' }), check(lines.cubeFreeInFlight(flightId, body.cubeId), { error: 'in-use' })]
      : [check(lines.cubesExist([body.cubeId, String(pod.draft_cube_id)]), { error: 'stale' })];
  const detail = actionDetail(body);
  const row = { flightId, podId };
  // In the fix window only the Cubes change: the close already cleared private seat fields, priorities and lineup_by.
  if (!live) {
    const stamps: Scope[] = other === undefined ? [{ scope: 'pod', podId }] : [{ scope: 'pod', podId }, { scope: 'pod', podId: String(other.id) }];
    return { statements: cubeWrites, checks, stamps, detail, row };
  }
  const night = nightAfterFire(flight, cubes, rowsOf(loaded, 'entries'));
  const seatRows = rowsOf(loaded, 'seats');
  const updates = other === undefined ? seatsAfterCubeChange(night, pods, seatRows, podId, body.cubeId) : seatsAfterCubeSwap(night, pods, seatRows, podId, String(other.id));
  if ('error' in updates) return updates;
  const list = seatList(updates);
  const seats = db
    .prepare(
      `UPDATE draft_seats
       SET rank = json_extract(u.value, '$.rank'), avoided = json_extract(u.value, '$.avoided'),
           carry = json_extract(u.value, '$.carry'), reason = json_extract(u.value, '$.reason')
       FROM json_each(?3) AS u
       WHERE draft_seats.draft_id = ?1 AND draft_seats.flight_id = ?2 AND draft_seats.player_id = CAST(json_extract(u.value, '$.playerId') AS INTEGER)`,
    )
    .bind(draftId, idOf(flightId), list);
  // Only players whose priority changes are written, so each changed player is stamped and no other.
  const priorities = db
    .prepare(
      `UPDATE draft_players SET priority = json_extract(u.value, '$.carry'), changed_version = ${NEW_VERSION}
       FROM json_each(?2) AS u
       WHERE draft_players.draft_id = ?1 AND draft_players.id = CAST(json_extract(u.value, '$.playerId') AS INTEGER)
         AND draft_players.priority IS NOT json_extract(u.value, '$.carry')`,
    )
    .bind(draftId, list);
  const lineupBy = db.prepare("UPDATE draft_flights SET lineup_by = 'host', updated_at = ?3 WHERE id = ?2 AND draft_id = ?1").bind(draftId, idOf(flightId), at);
  const podStamps = db.prepare(`UPDATE draft_pods SET changed_version = ${NEW_VERSION} WHERE draft_id = ?1 AND flight_id = ?2`).bind(draftId, idOf(flightId));
  return {
    statements: [...cubeWrites, seats, priorities, lineupBy, podStamps],
    checks: [...checks, check(lines.flightPods(flightId, body.seen), { error: 'stale' })],
    detail,
    row,
  };
}

/**
 * Two pods of one flight trade Cubes. The index draft_pods_cube allows a Cube at one pod of a flight and is checked
 * row by row, so no single statement can swap. The first pod steps aside to minus its own id, a value no Cube has, and
 * no other row holds; foreign keys are deferred to the end of the batch, where every pod names a real Cube again.
 * The pragma lasts for this batch's transaction only. If any statement fails, the whole batch rolls back.
 */
function swapCubes(db: DraftsD1, draftId: number, pod: Row, other: Row, cubeWrite: (row: Row, cubeId: string) => D1Statement): D1Statement[] {
  return [
    db.prepare('PRAGMA defer_foreign_keys = ON'),
    db.prepare('UPDATE draft_pods SET draft_cube_id = -id WHERE id = ?2 AND draft_id = ?1').bind(draftId, Number(pod.id)),
    cubeWrite(other, String(pod.draft_cube_id)),
    cubeWrite(pod, String(other.draft_cube_id)),
  ];
}

// ---------- finish, reopen, reseat ----------

/** The flight finishes with its last pod: inside the batch, after this pod's row changed (section 6, Pod actions). */
function flightFinish(db: DraftsD1, loaded: Loaded, pod: Row): D1Statement {
  return db
    .prepare(
      `UPDATE draft_flights SET status = 'finished', finished_at = ?3, updated_at = ?3, changed_version = ${NEW_VERSION}
       WHERE id = ?2 AND draft_id = ?1 AND status = 'running'
         AND NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND flight_id = ?2 AND status <> 'finished')`,
    )
    .bind(loaded.draft.id, Number(pod.flight_id), loaded.now.toISOString());
}

/** A reopened pod's flight runs again when it had finished. */
function flightReopen(db: DraftsD1, loaded: Loaded, pod: Row): D1Statement {
  return db
    .prepare(
      `UPDATE draft_flights SET status = 'running', finished_at = NULL, updated_at = ?3, changed_version = ${NEW_VERSION}
       WHERE id = ?2 AND draft_id = ?1 AND status = 'finished'`,
    )
    .bind(loaded.draft.id, Number(pod.flight_id), loaded.now.toISOString());
}

/** reseat: a new state from createPod with the seats in the order given, before any round or drop. */
function reseat(db: DraftsD1, loaded: Loaded, body: HostBody<'reseat'>): Decision {
  const pod = firstOf(loaded, 'pod');
  if (pod === undefined) return gone();
  const state = readPodState(pod.state);
  // A finished pod takes no change but reopen, as in the engine; a reseat would quietly unfinish it.
  if (podStatus(state) === 'finished') return { error: 'finished', from: 'pod' };
  const next = reseatPod(state, body.order);
  if ('error' in next) return next;
  if (JSON.stringify(next) === JSON.stringify(state)) return { nothing: true };
  const podId = String(pod.id);
  return {
    statements: [podRowWrite(db, loaded, pod, next, podStatus(next))],
    stamps: [{ scope: 'pod', podId }],
    detail: actionDetail(body),
    row: { flightId: String(pod.flight_id), podId },
  };
}

// ---------- the pod actions (section 7, Host actions: Pod) ----------

/** The pod actions, each answered by its handler in podHandlers. */
export type PodKind =
  | 'start-round'
  | 'timer'
  | 'set-result'
  | 'drop'
  | 'reinstate'
  | 'add-late'
  | 'remove-from-pod'
  | 'move-to-pod'
  | 'set-pod-cube'
  | 'undo-round'
  | 'repair'
  | 'set-rounds'
  | 'finish-pod'
  | 'reopen-pod'
  | 'reseat';

/** The read set of an action on one pod: the pod stamp. */
const podStamp = (podId: string) => [{ scope: 'pod', podId }] as const;

/** A pod action whose only write is the pod state (seen; set-result in the fix window too). */
function stateOnly(fixWindow: boolean) {
  return (body: HostBody<'set-result' | 'drop' | 'reinstate' | 'repair' | 'set-rounds'>, ctx: WriteContext): HostWrite => ({
    mode: 'seen',
    fixWindow,
    compare: podStamp(body.podId),
    load: { pod: podLoad(ctx.db, ctx.slug, body.podId) },
    decide: (loaded) => hostStep(ctx.db, loaded, body),
  });
}

/** start-round: the engine's round, and the timer for it, running when startTimer says so (section 2, Round timer). */
function startRound(db: DraftsD1, loaded: Loaded, body: HostBody<'start-round'>): Decision {
  return hostStep(db, loaded, body, (pod, plan) => withStatements(plan, [timerWrite(db, loaded, pod, roundTimer(loaded, body.round, body.startTimer === true))]));
}

/** undo-round: the engine's undo, and the timer idle at the round before, its length from round_minutes. */
function undoRound(db: DraftsD1, loaded: Loaded, body: HostBody<'undo-round'>): Decision {
  return hostStep(db, loaded, body, (pod, plan) => withStatements(plan, [timerWrite(db, loaded, pod, roundTimer(loaded, body.round - 1, false))]));
}

/** remove-from-pod: the engine's remove (before the pod's round 1), and the seat row deleted. */
function removeFromPod(db: DraftsD1, loaded: Loaded, body: HostBody<'remove-from-pod'>): Decision {
  return hostStep(db, loaded, body, (pod, plan) =>
    withStatements(plan, [
      db.prepare('DELETE FROM draft_seats WHERE pod_id = ?2 AND player_id = ?3 AND draft_id = ?1').bind(loaded.draft.id, Number(pod.id), idOf(body.playerId)),
    ]),
  );
}

/**
 * finish-pod's timer: idle with nothing left, so no phone counts down once the pod ends. The round and the length stay
 * as they stand at the batch, so a timer change landing after the load is not undone.
 */
function timerFinished(db: DraftsD1, loaded: Loaded, pod: Row): D1Statement {
  return db.prepare("UPDATE draft_pods SET timer_state = 'idle', remaining_ms = 0, ends_at = NULL WHERE id = ?2 AND draft_id = ?1").bind(loaded.draft.id, Number(pod.id));
}

/** finish-pod: the engine's finish, the timer idle with 0 left, and the flight when it was the last pod. */
function finishPod(db: DraftsD1, loaded: Loaded, body: HostBody<'finish-pod'>): Decision {
  return hostStep(db, loaded, body, (pod, plan) => withStatements(plan, [timerFinished(db, loaded, pod), flightFinish(db, loaded, pod)]));
}

/** One handler per pod action (section 7, Host actions: Pod). Every load is keyed by the slug and names the pod. */
export const podHandlers: HostHandlers<PodKind> = {
  'start-round': (body, ctx) => ({
    mode: 'fresh',
    compare: podStamp(body.podId),
    load: { pod: podLoad(ctx.db, ctx.slug, body.podId) },
    decide: (loaded) => startRound(ctx.db, loaded, body),
  }),
  timer: (body, ctx) => ({
    mode: 'timer',
    compare: [{ scope: 'timer', podId: body.podId }],
    load: { pod: podLoad(ctx.db, ctx.slug, body.podId) },
    decide: (loaded) => timerDecision(ctx.db, loaded, body),
  }),
  'set-result': stateOnly(true),
  drop: stateOnly(false),
  reinstate: stateOnly(false),
  'add-late': (body, ctx) => ({
    mode: 'seen',
    compare: podStamp(body.podId),
    load: {
      pod: podLoad(ctx.db, ctx.slug, body.podId),
      ...flightLoads(ctx, body.podId),
      player: ctx.db.prepare(READ.player).bind(ctx.slug, idOf(body.playerId)),
      seat: ctx.db.prepare(READ.seat).bind(ctx.slug, idOf(body.podId), idOf(body.playerId)),
    },
    decide: (loaded) => addLate(ctx.db, loaded, body),
  }),
  'remove-from-pod': (body, ctx) => ({
    mode: 'seen',
    compare: podStamp(body.podId),
    load: { pod: podLoad(ctx.db, ctx.slug, body.podId) },
    decide: (loaded) => removeFromPod(ctx.db, loaded, body),
  }),
  // A move to the pod it leaves is no move, so it needs no rows to refuse.
  'move-to-pod': (body, ctx) =>
    body.podId === body.toPodId
      ? bad()
      : {
          mode: 'seen',
          compare: [...podStamp(body.podId), ...podStamp(body.toPodId)],
          load: { pod: podLoad(ctx.db, ctx.slug, body.podId), toPod: podLoad(ctx.db, ctx.slug, body.toPodId), ...flightLoads(ctx, body.podId) },
          decide: (loaded) => moveToPod(ctx.db, loaded, body),
        },
  // A swap reads both pods, so both stamps are in its read set: neither Cube can move between the load and the batch.
  'set-pod-cube': (body, ctx) => ({
    mode: 'seen',
    fixWindow: true,
    compare: body.swapWith === undefined ? podStamp(body.podId) : [...podStamp(body.podId), ...podStamp(body.swapWith)],
    load: {
      pod: podLoad(ctx.db, ctx.slug, body.podId),
      ...flightLoads(ctx, body.podId),
      seats: ctx.db.prepare(READ.seats).bind(ctx.slug, idOf(body.podId)),
    },
    decide: (loaded) => setPodCube(ctx.db, loaded, body),
  }),
  'undo-round': (body, ctx) => ({
    mode: 'seen',
    compare: podStamp(body.podId),
    load: { pod: podLoad(ctx.db, ctx.slug, body.podId) },
    decide: (loaded) => undoRound(ctx.db, loaded, body),
  }),
  repair: stateOnly(false),
  'set-rounds': stateOnly(false),
  'finish-pod': (body, ctx) => ({
    mode: 'seen',
    fixWindow: true,
    compare: podStamp(body.podId),
    load: { pod: podLoad(ctx.db, ctx.slug, body.podId) },
    decide: (loaded) => finishPod(ctx.db, loaded, body),
  }),
  'reopen-pod': (body, ctx) => ({
    mode: 'seen',
    fixWindow: true,
    compare: podStamp(body.podId),
    load: { pod: podLoad(ctx.db, ctx.slug, body.podId) },
    decide: (loaded) => hostStep(ctx.db, loaded, body, (pod, plan) => withStatements(plan, [flightReopen(ctx.db, loaded, pod)])),
  }),
  reseat: (body, ctx) => ({
    mode: 'seen',
    compare: podStamp(body.podId),
    load: { pod: podLoad(ctx.db, ctx.slug, body.podId) },
    decide: (loaded) => reseat(ctx.db, loaded, body),
  }),
};
