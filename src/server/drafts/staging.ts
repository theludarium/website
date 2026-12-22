// Flight actions for Cube drafts (set-flight, stage, unstage, edit-seating, fire), and the one handler shape the host
// route sends every flight and pod action through. Each flight handler loads its rows and decides through engine-io.ts.
// Spec: docs/drafts/DATA-AND-API.md sections 5 (Numbers; Modes; One write, one batch), 6 and 7 (Host actions: Flight).
import { isId } from '../../lib/drafts/codes.ts';
import { DRAFTS_ENGINE_VERSION, type FlightStatus, type HostAction } from '../../lib/drafts/shared.ts';
import type { CubeId, Lock, StageInput } from '../../lib/drafts/types.ts';
import { actionDetail } from '../../lib/drafts/validate.ts';
import type { D1Statement } from '../where-we-play/env.ts';
import { DRAFT_BY_SLUG, check, lines } from './db.ts';
import { editProposal, fire, locksOf, overridesRefusal, podStatus, stagedProposal, stageInput, stageProposal, withOverrides, type OverrideChange } from './engine-io.ts';
import type { DraftsD1 } from './env.ts';
import type { Decide, Decision, Loaded, WriteAction, WriteContext, WriteRefusal } from './write.ts';

// ---------- the handler shape: host.ts sends every flight and pod action through it ----------

/** The name of every host action: HostAction's `action`. */
export type HostKind = HostAction['action'];

/** One host action's body as readHostAction parsed it, narrowed to its kind. */
export type HostBody<K extends HostKind> = Extract<HostAction, { action: K }>;

/**
 * What a handler answers: the parts of the WriteAction that depend on the action (`mode`, `fixWindow`, the read set
 * in `compare`, the rows in `load`) and its decide callback. host.ts adds the parts every host action shares (`kind`
 * as body.action, `actionId`, `bodyHash`, `seen`), runs the write once through runWrite with the WriteContext it
 * built, and adds the snapshot to the answer, a 409 refusal included. No host action answers more than the snapshot
 * (a co-host link's token comes from the browser), so decide passes no data back.
 */
export type HostWrite = Omit<WriteAction, 'kind' | 'actionId' | 'bodyHash' | 'seen'> & { decide: Decide };

/**
 * One host action's handler (section 7, Host actions). It gets the body narrowed to its kind and the WriteContext
 * host.ts built for the request: its `load` statements are prepared on `ctx.db` and bound with `ctx.slug` as ?1, and
 * so are its plan's statements. It reads nothing itself: rows come through `load`, and the decision is made in
 * `decide`, which runWrite may call more than once (after a moved stamp or a code clash), so decide changes nothing
 * outside the plan it answers. A handler answers its HostWrite, or a refusal that needs no rows: host.ts answers that
 * at once, and the load batch never runs.
 */
export type HostHandler<K extends HostKind> = (body: HostBody<K>, ctx: WriteContext) => HostWrite | WriteRefusal;

/** A handler for each kind in K, keyed by action name, so a kind left out or one too many is a type error. */
export type HostHandlers<K extends HostKind> = { [P in K]: HostHandler<P> };

/**
 * The handler for `kind` in `handlers`, called with `body` and `ctx`. host.ts passes body.action as `kind`, so one
 * typed call serves every action in the map, with no cast.
 */
export function dispatch<K extends HostKind>(handlers: HostHandlers<K>, kind: K, body: HostBody<K>, ctx: WriteContext): HostWrite | WriteRefusal {
  return handlers[kind](body, ctx);
}

// ---------- SQL, fixed in code ----------

/** The version this batch's bump made, as db.ts stamps with it: statements after the bump read it. */
const NEW_VERSION = '(SELECT version FROM drafts WHERE id = ?1)';

/**
 * Load statements bind the slug as ?1 and the flight id as ?2, so a flight of another draft reads no row. Plan
 * statements bind the draft id as ?1 and the flight id as ?2, and always carry `draft_id = ?1`.
 */
const SQL = {
  /** The flight's own columns. Only edit-seating and fire read the proposal, which can be large. */
  flight: `SELECT id, status, seed, pod_count, lineup, locks, featured, changed_version FROM draft_flights WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
  flightProposal: `SELECT id, status, seed, pod_count, lineup, locks, featured, changed_version, proposal, proposal_stale
    FROM draft_flights WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
  /** Every Cube of the draft by id, the offer order: what stageInput and editSeating read. */
  cubes: `SELECT id, cube_name FROM draft_cubes WHERE draft_id = ${DRAFT_BY_SLUG} ORDER BY id`,
  /** The flight's entries, each with its player's id, handle and priority, so one row serves stageInput as entry and as player. */
  entries: `SELECT e.player_id, e.ranking, e.avoid, p.id, p.handle, p.priority
    FROM draft_entries AS e JOIN draft_players AS p ON p.id = e.player_id AND p.draft_id = e.draft_id
    WHERE e.flight_id = ?2 AND e.draft_id = ${DRAFT_BY_SLUG} ORDER BY e.player_id`,
  /** edit-seating's add-player: the player it names (?2), when it is a player of this draft. */
  player: `SELECT id FROM draft_players WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,

  /** set-flight: the four overrides as they stand after the write (?3 to ?6); the stamps follow as their own statements. */
  setFlight: 'UPDATE draft_flights SET pod_count = ?3, lineup = ?4, locks = ?5, featured = ?6, updated_at = ?7 WHERE id = ?2 AND draft_id = ?1',
  /**
   * stage: one UPDATE, whose SET reads the old row, so `proposal_stale` compares the input stamp as it stood before
   * this write with the one loaded (?6): an input change landing between the load and the batch stores the proposal stale.
   */
  stage: `UPDATE draft_flights
    SET proposal = ?3, status = 'staged', engine = ?4, staged_at = ?5, updated_at = ?5, proposal_stale = (changed_version <> ?6),
        changed_version = ${NEW_VERSION}, proposal_version = ${NEW_VERSION}
    WHERE id = ?2 AND draft_id = ?1`,
  /** unstage: the proposal and what describes it (its engine, when it was staged, its stale flag) go; the flight is open again. */
  unstage: `UPDATE draft_flights
    SET proposal = NULL, status = 'open', engine = NULL, staged_at = NULL, proposal_stale = 0, updated_at = ?3,
        changed_version = ${NEW_VERSION}, proposal_version = ${NEW_VERSION}
    WHERE id = ?2 AND draft_id = ?1`,
  /** edit-seating: the stale flag clears only for a host whose `seen` (?4) covers every input change. No input stamp. */
  editSeating: `UPDATE draft_flights SET proposal = ?3, proposal_stale = (changed_version > ?4), proposal_version = ${NEW_VERSION}, updated_at = ?5
    WHERE id = ?2 AND draft_id = ?1`,
  /** fire: one pod per table from the JSON list ?3 (ids as text), born at the new version, its timer idle at round 0 with a whole round left. */
  firePods: `INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, status, state, engine, timer_round, timer_state,
                                     length_ms, remaining_ms, ends_at, changed_version, created_at, updated_at, finished_at)
    SELECT ?1, ?2, json_extract(p.value, '$.table'), CAST(json_extract(p.value, '$.cubeId') AS INTEGER), json_extract(p.value, '$.status'),
           json_extract(p.value, '$.state'), ?4, 0, 'idle', d.round_minutes * 60000, d.round_minutes * 60000, NULL, d.version, ?5, ?5, NULL
    FROM json_each(?3) AS p JOIN drafts AS d ON d.id = ?1`,
  /** fire: one seat per row of the JSON list ?3, at the pod this batch made for its table. */
  fireSeats: `INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, rank, avoided, carry, reason, created_at)
    SELECT ?1, ?2, p.id, CAST(json_extract(r.value, '$.playerId') AS INTEGER), json_extract(r.value, '$.rank'), json_extract(r.value, '$.avoided'),
           json_extract(r.value, '$.carry'), json_extract(r.value, '$.reason'), ?4
    FROM json_each(?3) AS r JOIN draft_pods AS p ON p.draft_id = ?1 AND p.flight_id = ?2 AND p.table_number = json_extract(r.value, '$.table')`,
  /** fire: every seated player's priority becomes their seat's carry, read from the seats this batch wrote, with the player stamp. */
  firePriorities: `UPDATE draft_players
    SET priority = (SELECT s.carry FROM draft_seats AS s WHERE s.flight_id = ?2 AND s.player_id = draft_players.id AND s.draft_id = ?1),
        changed_version = ${NEW_VERSION}, updated_at = ?3
    WHERE draft_id = ?1 AND id IN (SELECT s.player_id FROM draft_seats AS s WHERE s.draft_id = ?1 AND s.flight_id = ?2)`,
  /** fire: the flight runs; votes, summary and lineup_by are frozen; the proposal goes; both flight stamps. */
  fireFlight: `UPDATE draft_flights
    SET status = 'running', fired_at = ?3, staged_at = COALESCE(staged_at, ?3), updated_at = ?3, votes = ?4, summary = ?5, lineup_by = ?6,
        engine = ?7, proposal = NULL, proposal_stale = 0, changed_version = ${NEW_VERSION}, proposal_version = ${NEW_VERSION}
    WHERE id = ?2 AND draft_id = ?1`,
} as const;

// ---------- loading and reading the rows ----------

/** Decimal id text as a bound integer; anything else binds as null, which matches no row. */
const idOf = (id: string): number | null => (isId(id) ? Number(id) : null);

const OPEN_OR_STAGED: readonly FlightStatus[] = ['open', 'staged'];
const openOrStaged = (status: unknown): boolean => status === 'open' || status === 'staged';

/** The rows a flight action loads beyond its flight row: the draft's Cubes, and the flight's entries with their players. */
type Extra = 'cubes' | 'entries';

/** The load statements: the flight (with its proposal when asked), then the extra rows named. */
function flightLoad(ctx: WriteContext, flightId: string, proposal: boolean, extra: readonly Extra[]): Record<string, D1Statement> {
  const id = idOf(flightId);
  const load: Record<string, D1Statement> = { flight: ctx.db.prepare(proposal ? SQL.flightProposal : SQL.flight).bind(ctx.slug, id) };
  if (extra.includes('cubes')) load.cubes = ctx.db.prepare(SQL.cubes).bind(ctx.slug);
  if (extra.includes('entries')) load.entries = ctx.db.prepare(SQL.entries).bind(ctx.slug, id);
  return load;
}

type Row = Record<string, unknown>;

/** What a decision reads: the flight row (undefined when it was missing at load), the Cubes and the entries. */
function rowsOf(loaded: Loaded): { flight: Row | undefined; cubes: Row[]; entries: Row[] } {
  return { flight: loaded.rows.flight?.[0], cubes: loaded.rows.cubes ?? [], entries: loaded.rows.entries ?? [] };
}

/** The flight's staging input (section 6): each entry row carries its player's id, handle and priority too. */
const inputOf = (flight: Row, cubes: readonly Row[], entries: readonly Row[]): StageInput => stageInput(flight, cubes, entries, entries);

/** What every flight action writes on its action row: the flight, and the detail from its body. */
const logged = (body: HostBody<FlightKind>) => ({ detail: actionDetail(body), row: { flightId: body.flightId } });

// ---------- set-flight ----------

/** The four override columns as they stand after a set-flight: a field left out keeps its stored value, null clears it. */
type Overrides = { podCount: unknown; lineup: unknown; locks: unknown; featured: unknown };

const lockText = (lock: Lock): string => JSON.stringify({ playerId: lock.playerId, cubeId: lock.cubeId });

function overridesAfter(flight: Row, body: HostBody<'set-flight'>): Overrides {
  const kept = (value: unknown) => value ?? null;
  return {
    podCount: body.podCount !== undefined ? body.podCount : kept(flight.pod_count),
    lineup: body.lineup !== undefined ? (body.lineup === null ? null : JSON.stringify(body.lineup)) : kept(flight.lineup),
    // No locks is stored as NULL, as close leaves it; `locks: []` clears them.
    locks: body.locks !== undefined ? (body.locks.length === 0 ? null : `[${body.locks.map(lockText).join(',')}]`) : kept(flight.locks),
    featured: body.featured !== undefined ? (body.featured === null ? null : lockText(body.featured)) : kept(flight.featured),
  };
}

const sameOverrides = (flight: Row, after: Overrides): boolean =>
  after.podCount === (flight.pod_count ?? null) &&
  after.lineup === (flight.lineup ?? null) &&
  after.locks === (flight.locks ?? null) &&
  after.featured === (flight.featured ?? null);

/** The Cubes an input's overrides hold, each once: the lineup, then the locks, then the featured seat. */
function cubesHeld(input: StageInput): CubeId[] {
  const held = [...(input.lineup ?? []), ...(input.locks ?? []).map((lock) => lock.cubeId), ...(input.featured ? [input.featured.cubeId] : [])];
  return [...new Set(held)];
}

/**
 * set-flight (section 7; section 6, Calls): open or staged, else `fired`. A lock or the featured seat the body sends
 * must name a player entered in this flight, and every Cube the overrides hold after the write must be this draft's
 * (404 `gone`; locks of players who left are not read, as stageInput leaves them out, and a sent lock that is stored
 * as it is for a player who has since left is dropped, not refused, so a page that sends the list back whole still
 * lands). Then readNight on the input with
 * the new overrides, refused only for the codes that depend on the overrides alone. Overrides that stay as they are
 * write nothing; otherwise the four columns, the overrides stamp, and the flight stamp, stale when staged, with the
 * Cubes exist line over every Cube the overrides hold after the write (no line when they hold none).
 */
function decideSetFlight(db: DraftsD1, body: HostBody<'set-flight'>, loaded: Loaded): Decision {
  const { flight, cubes, entries } = rowsOf(loaded);
  if (!flight) return { error: 'gone' };
  if (!openOrStaged(flight.status)) return { error: 'fired' };
  const entered = new Set(entries.map((row) => String(row.player_id)));
  if (body.locks !== undefined) {
    const stored = new Set(locksOf(flight.locks).map(lockText));
    const locks = body.locks.filter((lock) => entered.has(lock.playerId) || !stored.has(lockText(lock)));
    if (locks.length !== body.locks.length) body = { ...body, locks };
  }
  const sent = [...(body.locks ?? []), ...(body.featured ? [body.featured] : [])];
  if (!sent.every((lock) => entered.has(lock.playerId))) return { error: 'gone' };
  const change: OverrideChange = { podCount: body.podCount, lineup: body.lineup, locks: body.locks, featured: body.featured };
  const input = withOverrides(inputOf(flight, cubes, entries), change);
  const held = cubesHeld(input);
  const offered = new Set(cubes.map((row) => String(row.id)));
  if (!held.every((id) => offered.has(id))) return { error: 'gone' };
  const refusal = overridesRefusal(input);
  if (refusal) return refusal;
  const after = overridesAfter(flight, body);
  if (sameOverrides(flight, after)) return { nothing: true };
  const statement = db
    .prepare(SQL.setFlight)
    .bind(loaded.draft.id, idOf(body.flightId), after.podCount, after.lineup, after.locks, after.featured, loaded.now.toISOString());
  const checks = [check(lines.flightStatus(body.flightId, OPEN_OR_STAGED), { error: 'fired' })];
  if (held.length > 0) checks.push(check(lines.cubesExist(held), { error: 'stale' }));
  return {
    statements: [statement],
    checks,
    stamps: [
      { scope: 'overrides', flightId: body.flightId },
      { scope: 'flight', flightId: body.flightId, stale: true },
    ],
    ...logged(body),
  };
}

// ---------- stage and unstage ----------

/**
 * stage (section 6, Calls): open or staged, else `fired`; stageFlight with alternatives off, its refusals from
 * 'stage'. The new proposal (edits 0), status staged and both flight stamps in one UPDATE; the input is not compared,
 * so the proposal is stored stale when the input stamp moved after the load.
 */
function decideStage(db: DraftsD1, body: HostBody<'stage'>, loaded: Loaded): Decision {
  const { flight, cubes, entries } = rowsOf(loaded);
  if (!flight) return { error: 'gone' };
  if (!openOrStaged(flight.status)) return { error: 'fired' };
  const proposal = stageProposal(inputOf(flight, cubes, entries));
  if ('error' in proposal) return proposal;
  const at = loaded.now.toISOString();
  return {
    statements: [db.prepare(SQL.stage).bind(loaded.draft.id, idOf(body.flightId), JSON.stringify(proposal), proposal.engine, at, flight.changed_version ?? null)],
    checks: [check(lines.flightStatus(body.flightId, OPEN_OR_STAGED), { error: 'fired' })],
    ...logged(body),
  };
}

/** unstage: staged, else `not-staged`; the proposal goes and the flight is open again, with both flight stamps. */
function decideUnstage(db: DraftsD1, body: HostBody<'unstage'>, loaded: Loaded): Decision {
  const { flight } = rowsOf(loaded);
  if (!flight) return { error: 'gone' };
  if (flight.status !== 'staged') return { error: 'not-staged' };
  return { statements: [db.prepare(SQL.unstage).bind(loaded.draft.id, idOf(body.flightId), loaded.now.toISOString())], ...logged(body) };
}

// ---------- edit-seating ----------

/**
 * edit-seating: staged (`not-staged`) with a proposal that reads (`restage`); an `add-player` edit's player must be a
 * player of this draft (404 `gone`, section 6, Ids), since no engine rule checks it, and the players exist line holds
 * it there until the batch (409 `stale`); editSeating's refusals from 'edit'. The edited proposal and the proposal
 * stamp, and `proposal_stale` set from the input stamp against `seen`.
 */
function decideEditSeating(db: DraftsD1, body: HostBody<'edit-seating'>, loaded: Loaded): Decision {
  const { flight, cubes } = rowsOf(loaded);
  if (!flight) return { error: 'gone' };
  const proposal = stagedProposal(flight);
  if ('error' in proposal) return proposal;
  if (body.edit.kind === 'add-player' && (loaded.rows.player ?? []).length === 0) return { error: 'gone' };
  const edited = editProposal(proposal, body.edit, cubes);
  if ('error' in edited) return edited;
  const checks = [check(lines.flightStatus(body.flightId, ['staged']), { error: 'not-staged' })];
  // A remove-players or leave of that player landing after the load stamps no proposal, so only this line stops the
  // edit storing a removed player's id (as add-late's players exist line does).
  if (body.edit.kind === 'add-player') checks.push(check(lines.playersExist([body.edit.playerId]), { error: 'stale' }));
  return {
    statements: [db.prepare(SQL.editSeating).bind(loaded.draft.id, idOf(body.flightId), JSON.stringify(edited), body.seen, loaded.now.toISOString())],
    checks,
    ...logged(body),
  };
}

// ---------- fire ----------

/**
 * fire (section 6, Fire, step by step): engine-io's fire decides the rows, pods, votes, summary and lineupBy, or the
 * refusal (`fired`, `restage`, `stale-proposal` without force, an engine code from 'stage', `blocked` with its
 * blocks). One batch: the pods, the seats, each seated player's priority and stamp, and the flight row.
 */
function decideFire(db: DraftsD1, body: HostBody<'fire'>, loaded: Loaded): Decision {
  const { flight, cubes, entries } = rowsOf(loaded);
  if (!flight) return { error: 'gone' };
  const fired = fire(inputOf(flight, cubes, entries), flight, body.force === true);
  if ('error' in fired) return fired;
  const draftId = loaded.draft.id;
  const flightId = idOf(body.flightId);
  const at = loaded.now.toISOString();
  // States and reasons travel as JSON text inside the list, so each is stored exactly as JSON.stringify wrote it.
  const pods = fired.pods.map((pod) => ({ table: pod.table, cubeId: pod.cubeId, status: podStatus(pod.state), state: JSON.stringify(pod.state) }));
  const seats = fired.rows.map((row) => ({
    playerId: row.playerId,
    table: row.table,
    rank: row.rank,
    avoided: row.avoided ? 1 : 0,
    carry: row.carry,
    reason: JSON.stringify(row.reason),
  }));
  return {
    statements: [
      db.prepare(SQL.firePods).bind(draftId, flightId, JSON.stringify(pods), DRAFTS_ENGINE_VERSION, at),
      db.prepare(SQL.fireSeats).bind(draftId, flightId, JSON.stringify(seats), at),
      db.prepare(SQL.firePriorities).bind(draftId, flightId, at),
      db.prepare(SQL.fireFlight).bind(draftId, flightId, at, JSON.stringify(fired.votes), JSON.stringify(fired.summary), fired.lineupBy, DRAFTS_ENGINE_VERSION),
    ],
    checks: [check(lines.flightStatus(body.flightId, OPEN_OR_STAGED), { error: 'fired' })],
    ...logged(body),
  };
}

// ---------- the flight actions (section 7, Host actions: Flight) ----------

/** The flight actions, each answered by its handler in flightHandlers. */
export type FlightKind = 'set-flight' | 'stage' | 'unstage' | 'edit-seating' | 'fire';

/**
 * One handler per flight action, every one mode `seen` on its read set (section 7): set-flight the overrides stamp,
 * stage, unstage and edit-seating the proposal stamp, fire the input and proposal stamps. None refuses before load.
 */
export const flightHandlers: HostHandlers<FlightKind> = {
  'set-flight': (body, ctx) => ({
    mode: 'seen',
    compare: [{ scope: 'overrides', flightId: body.flightId }],
    load: flightLoad(ctx, body.flightId, false, ['cubes', 'entries']),
    decide: (loaded) => decideSetFlight(ctx.db, body, loaded),
  }),
  stage: (body, ctx) => ({
    mode: 'seen',
    compare: [{ scope: 'proposal', flightId: body.flightId }],
    load: flightLoad(ctx, body.flightId, false, ['cubes', 'entries']),
    decide: (loaded) => decideStage(ctx.db, body, loaded),
  }),
  unstage: (body, ctx) => ({
    mode: 'seen',
    compare: [{ scope: 'proposal', flightId: body.flightId }],
    load: flightLoad(ctx, body.flightId, false, []),
    decide: (loaded) => decideUnstage(ctx.db, body, loaded),
  }),
  'edit-seating': (body, ctx) => {
    const load = flightLoad(ctx, body.flightId, true, ['cubes']);
    if (body.edit.kind === 'add-player') load.player = ctx.db.prepare(SQL.player).bind(ctx.slug, idOf(body.edit.playerId));
    return { mode: 'seen', compare: [{ scope: 'proposal', flightId: body.flightId }], load, decide: (loaded) => decideEditSeating(ctx.db, body, loaded) };
  },
  fire: (body, ctx) => ({
    mode: 'seen',
    compare: [
      { scope: 'flight', flightId: body.flightId },
      { scope: 'proposal', flightId: body.flightId },
    ],
    load: flightLoad(ctx, body.flightId, true, ['cubes', 'entries']),
    decide: (loaded) => decideFire(ctx.db, body, loaded),
  }),
};
