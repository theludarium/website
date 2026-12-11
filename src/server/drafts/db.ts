// The write path's shared SQL: the load batch keyed by slug, the guard and its lines, the bump, stamps, a line read
// back on its own, and the close and freeze statements. Every SQL text is fixed here; only values are bound.
// Spec: docs/drafts/DATA-AND-API.md sections 2 (Closing), 4 (What is cleared or deleted), 5 and 9 (Clean-up).
import { isId } from '../../lib/drafts/codes.ts';
import { DRAFT_LIMITS, type FlightStatus } from '../../lib/drafts/shared.ts';
import type { D1Statement } from '../where-we-play/env.ts';
import type { DraftsD1 } from './env.ts';
import type { HostEnvironment } from './http.ts';
import { limitLine, type Limit } from './limits.ts';
import type { Actor, Check, Compared, ComparedValue, DraftRow, HoldRow, HostRow, Line, Scope, SqlValue, WriteAction, WriteRefusal } from './write.ts';

const HOUR_MS = 3_600_000;

/** The draft id of the slug bound as ?1. Every statement of a load batch is keyed by the slug, so the load is one batch. */
export const DRAFT_BY_SLUG = '(SELECT id FROM drafts WHERE slug = ?1)';

/** The version this batch's bump made. Statements after the bump stamp with it. */
const NEW_VERSION = '(SELECT version FROM drafts WHERE id = ?1)';

/** Where the guard's lines start binding: ?1 to ?15 are the action row (section 5, The guard). */
const GUARD_FIRST = 16;

/** Drafts each clean-up step handles in one run (section 9). */
export const CLEANUP_DRAFTS = 10;

/** Decimal id text as a bound integer; anything else binds as null, which matches no row. */
const idOf = (id: string): number | null => (isId(id) ? Number(id) : null);

const hoursAfter = (now: Date, hours: number) => new Date(now.getTime() + hours * HOUR_MS).toISOString();

// ---------- the load batch (section 5, step 2) ----------

/** What one load read: the marker, the draft, this action id's row, the actor's row, the read set, the action's rows. */
export type Load = {
  /** draft_meta 'environment', or undefined when there is no row. */
  marker: unknown;
  draft: DraftRow | null;
  action: { bodyHash: string; versionAfter: number } | null;
  /** The acting hold (`hold`), or this browser's live hold in the draft (`device`). */
  hold: HoldRow | null;
  /** The link the host token names in this draft, revoked or not. */
  host: (HostRow & { revoked: boolean }) | null;
  compared: ComparedValue[];
  rows: Record<string, Record<string, unknown>[]>;
};

const DRAFT_COLUMNS =
  'id, slug, title, status, version, changed_version, door_code, door_key, door_open, player_count, round_minutes, is_practice, created_how, closes_at, closed_at, created_at';

/** Each read-set item: its load (the slug as ?1, its ids from ?2) and its guard line (?1 the draft id; its ids, then the loaded value). */
const COMPARED: Record<Compared['scope'], { load: string; line: (p: (i: number) => string) => string }> = {
  draft: {
    load: 'SELECT changed_version AS v FROM drafts WHERE slug = ?1',
    line: (p) => `(SELECT changed_version FROM drafts WHERE id = ?1) IS ${p(0)}`,
  },
  player: {
    load: `SELECT changed_version AS v FROM draft_players WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
    line: (p) => `(SELECT changed_version FROM draft_players WHERE id = ${p(0)} AND draft_id = ?1) IS ${p(1)}`,
  },
  flight: {
    load: `SELECT changed_version AS v FROM draft_flights WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
    line: (p) => `(SELECT changed_version FROM draft_flights WHERE id = ${p(0)} AND draft_id = ?1) IS ${p(1)}`,
  },
  proposal: {
    load: `SELECT proposal_version AS v FROM draft_flights WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
    line: (p) => `(SELECT proposal_version FROM draft_flights WHERE id = ${p(0)} AND draft_id = ?1) IS ${p(1)}`,
  },
  overrides: {
    load: `SELECT overrides_version AS v FROM draft_flights WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
    line: (p) => `(SELECT overrides_version FROM draft_flights WHERE id = ${p(0)} AND draft_id = ?1) IS ${p(1)}`,
  },
  'flight-status': {
    load: `SELECT status AS v FROM draft_flights WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
    line: (p) => `(SELECT status FROM draft_flights WHERE id = ${p(0)} AND draft_id = ?1) IS ${p(1)}`,
  },
  entry: {
    load: `SELECT changed_version AS v FROM draft_entries WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ${DRAFT_BY_SLUG}`,
    line: (p) => `(SELECT changed_version FROM draft_entries WHERE flight_id = ${p(0)} AND player_id = ${p(1)} AND draft_id = ?1) IS ${p(2)}`,
  },
  pod: {
    load: `SELECT changed_version AS v FROM draft_pods WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
    line: (p) => `(SELECT changed_version FROM draft_pods WHERE id = ${p(0)} AND draft_id = ?1) IS ${p(1)}`,
  },
  timer: {
    load: `SELECT timer_round, timer_state, ends_at, remaining_ms FROM draft_pods WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`,
    line: (p) =>
      `(SELECT timer_round = ${p(1)} AND timer_state = ${p(2)} AND ends_at IS ${p(3)} AND remaining_ms = ${p(4)} FROM draft_pods WHERE id = ${p(0)} AND draft_id = ?1)`,
  },
};

/** The ids a read-set item names, in the order its SQL binds them. */
export function comparedIds(item: Compared): string[] {
  switch (item.scope) {
    case 'draft':
      return [];
    case 'player':
      return [item.playerId];
    case 'entry':
      return [item.flightId, item.playerId];
    case 'pod':
    case 'timer':
      return [item.podId];
    default:
      return [item.flightId];
  }
}

/**
 * The load batch: the marker, the draft row, this action id's row, the actor's row (hold by device hash, or link by
 * token hash), each read-set item, then the action's own statements. All keyed by the slug, so they agree at one version.
 */
export function loadStatements(db: DraftsD1, slug: string, actor: Actor, action: WriteAction): D1Statement[] {
  const statements = [
    db.prepare("SELECT value FROM draft_meta WHERE name = 'environment'"),
    db.prepare(`SELECT ${DRAFT_COLUMNS} FROM drafts WHERE slug = ?1`).bind(slug),
    db.prepare(`SELECT body_hash, version_after FROM draft_actions WHERE draft_id = ${DRAFT_BY_SLUG} AND action_key = ?2`).bind(slug, action.actionId),
  ];
  if (actor.as === 'hold' || actor.as === 'device') {
    statements.push(
      db
        .prepare(`SELECT id, player_id, contested FROM draft_holds WHERE draft_id = ${DRAFT_BY_SLUG} AND device_hash = ?2 AND released_at IS NULL`)
        .bind(slug, actor.deviceHash),
    );
  } else if (actor.as === 'host') {
    statements.push(db.prepare(`SELECT id, role, revoked_at FROM draft_hosts WHERE token_hash = ?2 AND draft_id = ${DRAFT_BY_SLUG}`).bind(slug, actor.tokenHash));
  }
  for (const item of action.compare ?? []) statements.push(db.prepare(COMPARED[item.scope].load).bind(slug, ...comparedIds(item).map(idOf)));
  const own = action.load ?? {};
  for (const name of Object.keys(own)) statements.push(own[name]);
  return statements;
}

type Answer = { results: Record<string, unknown>[] };

/** Reads a load batch's answers, in the order loadStatements made them. */
export function parseLoad(answers: readonly Answer[], actor: Actor, action: WriteAction): Load {
  const first = (i: number): Record<string, unknown> | null => answers[i]?.results[0] ?? null;
  let at = 3;
  let hold: HoldRow | null = null;
  let host: Load['host'] = null;
  if (actor.as === 'hold' || actor.as === 'device') {
    const row = first(at);
    at += 1;
    if (row) hold = { id: String(row.id), playerId: String(row.player_id), contested: Number(row.contested) === 1 };
  } else if (actor.as === 'host') {
    const row = first(at);
    at += 1;
    if (row) host = { id: String(row.id), role: row.role === 'host' ? 'host' : 'cohost', revoked: row.revoked_at !== null && row.revoked_at !== undefined };
  }
  const compare = action.compare ?? [];
  const compared = compare.map((item, i) => comparedValue(item, first(at + i)));
  at += compare.length;
  const rows: Record<string, Record<string, unknown>[]> = {};
  for (const name of Object.keys(action.load ?? {})) {
    rows[name] = answers[at]?.results ?? [];
    at += 1;
  }
  const actionRow = first(2);
  return {
    marker: first(0)?.value,
    draft: draftOf(first(1)),
    action: actionRow ? { bodyHash: String(actionRow.body_hash), versionAfter: Number(actionRow.version_after) } : null,
    hold,
    host,
    compared,
    rows,
  };
}

function draftOf(row: Record<string, unknown> | null): DraftRow | null {
  if (!row) return null;
  const status = row.status;
  const text = (value: unknown) => (value === null || value === undefined ? null : String(value));
  return {
    id: Number(row.id),
    slug: String(row.slug),
    title: String(row.title),
    // A status the code does not know is read as frozen, so it refuses every write.
    status: status === 'live' || status === 'closed' ? status : 'frozen',
    version: Number(row.version),
    changedVersion: Number(row.changed_version),
    doorCode: text(row.door_code),
    doorKey: text(row.door_key),
    doorOpen: Number(row.door_open) === 1,
    playerCount: Number(row.player_count),
    roundMinutes: Number(row.round_minutes),
    practice: Number(row.is_practice) === 1,
    createdHow: row.created_how === 'open' ? 'open' : 'key',
    closesAt: String(row.closes_at),
    closedAt: text(row.closed_at),
    createdAt: String(row.created_at),
  };
}

function comparedValue(item: Compared, row: Record<string, unknown> | null): ComparedValue {
  if (!row) return null;
  if (item.scope === 'timer') {
    const endsAt = row.ends_at === null || row.ends_at === undefined ? null : String(row.ends_at);
    return { round: Number(row.timer_round), state: String(row.timer_state), endsAt, remainingMs: Number(row.remaining_ms) };
  }
  return item.scope === 'flight-status' ? String(row.v) : Number(row.v);
}

// ---------- the guard and its lines (section 5) ----------

/** A line whose own values bind from ?first on; `sql` gets `p(i)`, the parameter of its i-th value. */
function line(values: SqlValue[], sql: (p: (i: number) => string) => string): Line {
  return { values, sql: (first) => sql((i) => `?${first + i}`) };
}

/** A line an action adds, with the refusal it gives when read back false (classify step 6). */
export const check = (one: Line, refusal: WriteRefusal): Check => ({ sql: one.sql, values: one.values, refusal });

/**
 * A held line (section 5, The guard): a comparedLine for a value the decision found through its load, such as flight
 * 1's status or a hold's player stamp, whose id the body does not carry. Read back false, classify step 5 counts it as
 * a moved compared value, by mode: `fresh` decides again once, `seen` is 409 stale.
 */
export const heldLine = (one: Line): Check => ({ sql: one.sql, values: one.values, refusal: { error: 'stale' }, held: true });

/** The guard line holding a read-set item to its loaded value (null too: `IS`, so a row that appeared or vanished counts as moved). */
export function comparedLine(item: Compared, value: ComparedValue): Line {
  const ids = comparedIds(item).map(idOf);
  if (item.scope === 'timer') {
    const timer = value !== null && typeof value === 'object' ? value : null;
    return line([...ids, timer?.round ?? null, timer?.state ?? null, timer?.endsAt ?? null, timer?.remainingMs ?? null], COMPARED.timer.line);
  }
  return line([...ids, value !== null && typeof value === 'object' ? null : value], COMPARED[item.scope].line);
}

/**
 * The guard lines of section 5 (Guard lines), each naming the draft id as ?1. Actions add theirs with `check(line,
 * refusal)`, with the refusal section 7 gives (cap 409 `full`, flood 429 `slow` with FLOOD_RETRY_MS, unseated
 * `seated`, unlocked `player-locked`, hold room `too-many-devices`, link room `links`, Cube free `in-use`, Cubes exist
 * and flight pods `stale`, no pods `fired`, flight unstarted `started`, entry exists `not-entered`). The spec's door
 * line is doorCode or doorKey, refused `door`, and doorOpen, refused `door-shut`.
 */
export const lines = {
  /** Live and not past its close: every write but the fix-window actions. */
  live: (now: string) => line([now], (p) => `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND status = 'live' AND closes_at > ${p(0)})`),
  /** Live, or closed less than 7 days ago: the fix-window actions. */
  fixable: (now: string, weekAgo: string) =>
    line(
      [now, weekAgo],
      (p) => `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND ((status = 'live' AND closes_at > ${p(0)}) OR (status = 'closed' AND closed_at > ${p(1)})))`,
    ),
  /** Clean-up: live and past its close. */
  closeDue: (now: string) => line([now], (p) => `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND status = 'live' AND closes_at <= ${p(0)})`),
  /** Clean-up: closed at least 7 days ago. */
  freezeDue: (weekAgo: string) => line([weekAgo], (p) => `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND status = 'closed' AND closed_at <= ${p(0)})`),
  whole: (seen: number) => line([seen], (p) => `(SELECT version FROM drafts WHERE id = ?1) = ${p(0)}`),
  host: (hostId: string, hostRole: boolean) =>
    hostRole
      ? line([idOf(hostId)], (p) => `EXISTS (SELECT 1 FROM draft_hosts WHERE id = ${p(0)} AND draft_id = ?1 AND revoked_at IS NULL AND role = 'host')`)
      : line([idOf(hostId)], (p) => `EXISTS (SELECT 1 FROM draft_hosts WHERE id = ${p(0)} AND draft_id = ?1 AND revoked_at IS NULL)`),
  hold: (holdId: string, playerId: string, clean: boolean) =>
    clean
      ? line(
          [idOf(holdId), idOf(playerId)],
          (p) => `EXISTS (SELECT 1 FROM draft_holds WHERE id = ${p(0)} AND draft_id = ?1 AND player_id = ${p(1)} AND released_at IS NULL AND contested = 0)`,
        )
      : line(
          [idOf(holdId), idOf(playerId)],
          (p) => `EXISTS (SELECT 1 FROM draft_holds WHERE id = ${p(0)} AND draft_id = ?1 AND player_id = ${p(1)} AND released_at IS NULL)`,
        ),
  /** The count after this batch's upsert is within its limit (limits.ts owns the draft_limits SQL). */
  limit: (limit: Limit): Line => ({ sql: (first) => limitLine(limit, first).sql, values: limitLine(limit, GUARD_FIRST).values }),
  doorCode: (code: string) => line([code], (p) => `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND door_code = ${p(0)})`),
  doorKey: (key: string) => line([key], (p) => `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND door_key = ${p(0)})`),
  doorOpen: () => line([], () => 'EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND door_open = 1)'),
  /** The flight's status is one of `statuses` (at most the four there are). */
  flightStatus: (flightId: string, statuses: readonly FlightStatus[]) =>
    line([idOf(flightId), ...statuses], (p) => `(SELECT status FROM draft_flights WHERE id = ${p(0)} AND draft_id = ?1) IN (${statuses.map((_, i) => p(i + 1)).join(', ')})`),
  cap: (cap: number) => line([cap], (p) => `(SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1) < ${p(0)}`),
  /**
   * Fewer than 60 joins landed since `since` (10 minutes ago): their guard rows, kind 'join', which no leave or
   * removal deletes. Reads at most 60 rows. 'join' stays a literal, so SQLite uses the partial index draft_actions_joins.
   */
  flood: (since: string) =>
    line(
      [since, DRAFT_LIMITS.joinFlood.joins],
      (p) => `(SELECT COUNT(*) FROM (SELECT 1 FROM draft_actions WHERE draft_id = ?1 AND kind = 'join' AND created_at > ${p(0)} LIMIT ${p(1)})) < ${p(1)}`,
    ),
  unseated: (playerIds: readonly string[]) =>
    line(
      [JSON.stringify(playerIds)],
      (p) => `NOT EXISTS (SELECT 1 FROM draft_seats WHERE draft_id = ?1 AND player_id IN (SELECT CAST(value AS INTEGER) FROM json_each(${p(0)})))`,
    ),
  /** Every id is a player of this draft; the ids come without repeats. */
  playersExist: (playerIds: readonly string[]) =>
    line(
      [JSON.stringify(playerIds), playerIds.length],
      (p) => `(SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1 AND id IN (SELECT CAST(value AS INTEGER) FROM json_each(${p(0)}))) = ${p(1)}`,
    ),
  unlocked: (playerId: string) => line([idOf(playerId)], (p) => `(SELECT locked FROM draft_players WHERE id = ${p(0)} AND draft_id = ?1) = 0`),
  holdRoom: (playerId: string) =>
    line(
      [idOf(playerId), DRAFT_LIMITS.holdsPerPlayer],
      (p) => `(SELECT COUNT(*) FROM draft_holds WHERE draft_id = ?1 AND player_id = ${p(0)} AND released_at IS NULL) < ${p(1)}`,
    ),
  linkRoom: () =>
    line(
      [DRAFT_LIMITS.cohostLinks, DRAFT_LIMITS.linksEver],
      (p) => `(SELECT COUNT(*) FROM draft_hosts WHERE draft_id = ?1 AND role = 'cohost' AND revoked_at IS NULL) < ${p(0)} AND (SELECT COUNT(*) FROM draft_hosts WHERE draft_id = ?1) < ${p(1)}`,
    ),
  cubeRoom: () => line([DRAFT_LIMITS.cubes], (p) => `(SELECT COUNT(*) FROM draft_cubes WHERE draft_id = ?1) < ${p(0)}`),
  /** Every id is a Cube of this draft (a Cube removed since the load fails it, 409 `stale`); the ids come without repeats. */
  cubesExist: (cubeIds: readonly string[]) =>
    line(
      [JSON.stringify(cubeIds), cubeIds.length],
      (p) => `(SELECT COUNT(*) FROM draft_cubes WHERE draft_id = ?1 AND id IN (SELECT CAST(value AS INTEGER) FROM json_each(${p(0)}))) = ${p(1)}`,
    ),
  cubeFree: (cubeId: string) => line([idOf(cubeId)], (p) => `NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND draft_cube_id = ${p(0)})`),
  cubeFreeInFlight: (flightId: string, cubeId: string) =>
    line([idOf(flightId), idOf(cubeId)], (p) => `NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND flight_id = ${p(0)} AND draft_cube_id = ${p(1)})`),
  /** No pod of the flight changed after `seen`: `set-pod-cube` decided on a live draft (409 `stale`). */
  flightPods: (flightId: string, seen: number) =>
    line([idOf(flightId), seen], (p) => `NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND flight_id = ${p(0)} AND changed_version > ${p(1)})`),
  noPods: () => line([], () => 'NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1)'),
  /** No pod of the flight has a round paired (decision 49): a pod finished before its round 1 does not count, as a status test would. */
  flightUnstarted: (flightId: string) =>
    line([idOf(flightId)], (p) => `NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND flight_id = ${p(0)} AND json_array_length(state, '$.rounds') > 0)`),
  entryExists: (flightId: string, playerId: string) =>
    line([idOf(flightId), idOf(playerId)], (p) => `EXISTS (SELECT 1 FROM draft_entries WHERE flight_id = ${p(0)} AND player_id = ${p(1)} AND draft_id = ?1)`),
};

/** draft_actions columns ?1 to ?15 of the guard. Ids are bound as integers. */
export type GuardRow = {
  draftId: number;
  actionKey: string;
  kind: string;
  actor: 'player' | 'host' | 'system';
  playerId: number | null;
  holdId: number | null;
  hostId: number | null;
  flightId: number | null;
  podId: number | null;
  /** ?10: the version the write was checked against. */
  base: number;
  /** ?11: the host environment, held to the marker. */
  environment: HostEnvironment;
  bodyHash: string;
  /** JSON text. */
  detail: string;
  flag: string | null;
  /** ?15, UTC ISO. */
  now: string;
};

/**
 * The guard (section 5): the action row, whose NOT NULL base_version comes from a subquery that is NULL unless the
 * marker equals the host environment and every line is true. A false line fails the insert, and D1 rolls the whole
 * batch back, the limiter count included; a repeated action id fails the unique index draft_actions_key.
 */
export function guard(db: DraftsD1, row: GuardRow, guardLines: readonly Line[]): D1Statement {
  const parts = ["(SELECT value FROM draft_meta WHERE name = 'environment') = ?11"];
  const values: SqlValue[] = [];
  for (const one of guardLines) {
    parts.push(one.sql(GUARD_FIRST + values.length));
    values.push(...one.values);
  }
  return db
    .prepare(
      `INSERT INTO draft_actions (draft_id, action_key, kind, actor, player_id, hold_id, host_id, flight_id, pod_id,
                                  base_version, version_after, body_hash, detail, flag, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9,
         (SELECT ?10 WHERE ${parts.join('\n                       AND ')}),
         (SELECT version + 1 FROM drafts WHERE id = ?1),
         ?12, ?13, ?14, ?15)`,
    )
    .bind(
      row.draftId,
      row.actionKey,
      row.kind,
      row.actor,
      row.playerId,
      row.holdId,
      row.hostId,
      row.flightId,
      row.podId,
      row.base,
      row.environment,
      row.bodyHash,
      row.detail,
      row.flag,
      row.now,
      ...values,
    );
}

/** One line on its own, for the read-back: `ok` is 1 when it holds. ?1 is bound even when the line does not name it. */
export function lineRead(db: DraftsD1, draftId: number, one: Line): D1Statement {
  return db.prepare(`SELECT (${one.sql(2)}) AS ok, ?1 AS draft_id`).bind(draftId, ...one.values);
}

// ---------- the bump and stamps ----------

/** The latest closes_at a draft may reach: created_at plus 72 hours, or null when created_at does not read as an instant. */
export function closeCapOf(createdAt: string): string | null {
  const created = Date.parse(createdAt);
  return Number.isFinite(created) ? new Date(created + DRAFT_LIMITS.closeHours.cap * HOUR_MS).toISOString() : null;
}

/**
 * Adds exactly 1 to the version and answers it. With a cap, a live draft whose closes_at is earlier than now plus 11
 * hours moves to now plus 12, never past the cap (section 2, Lifetime); a closed draft keeps its closes_at. With no
 * cap (a close, a freeze, or an unreadable created_at), closes_at stays as it is.
 */
export function bump(db: DraftsD1, draftId: number, now: Date, cap: string | null): D1Statement {
  if (cap === null) return db.prepare('UPDATE drafts SET version = version + 1, updated_at = ?2 WHERE id = ?1 RETURNING version').bind(draftId, now.toISOString());
  const { slide, slack } = DRAFT_LIMITS.closeHours;
  return db
    .prepare(
      `UPDATE drafts SET version = version + 1, updated_at = ?2,
         closes_at = CASE WHEN status = 'live' AND closes_at < ?3 THEN min(?4, ?5) ELSE closes_at END
       WHERE id = ?1 RETURNING version`,
    )
    .bind(draftId, now.toISOString(), hoursAfter(now, slide - slack), hoursAfter(now, slide), cap);
}

/** Each stamp's statement, run after the bump: the scope's column takes the new version. */
const STAMP: Record<Scope['scope'], string> = {
  draft: 'UPDATE drafts SET changed_version = version WHERE id = ?1',
  player: `UPDATE draft_players SET changed_version = ${NEW_VERSION} WHERE id = ?2 AND draft_id = ?1`,
  flight: `UPDATE draft_flights SET changed_version = ${NEW_VERSION} WHERE id = ?2 AND draft_id = ?1`,
  proposal: `UPDATE draft_flights SET proposal_version = ${NEW_VERSION} WHERE id = ?2 AND draft_id = ?1`,
  overrides: `UPDATE draft_flights SET overrides_version = ${NEW_VERSION} WHERE id = ?2 AND draft_id = ?1`,
  entry: `UPDATE draft_entries SET changed_version = ${NEW_VERSION} WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ?1`,
  pod: `UPDATE draft_pods SET changed_version = ${NEW_VERSION} WHERE id = ?2 AND draft_id = ?1`,
};

/** A flight's input stamp that also turns a staged proposal stale (section 2, Flight). */
const STAMP_STALE = `UPDATE draft_flights SET changed_version = ${NEW_VERSION}, proposal_stale = CASE WHEN status = 'staged' THEN 1 ELSE proposal_stale END
  WHERE id = ?2 AND draft_id = ?1`;

/** Stamps one scope with the version this batch's bump made. */
export function stampStatement(db: DraftsD1, draftId: number, scope: Scope): D1Statement {
  const sql = scope.scope === 'flight' && scope.stale ? STAMP_STALE : STAMP[scope.scope];
  return db.prepare(sql).bind(draftId, ...comparedIds(scope).map(idOf));
}

/** Recounts drafts.player_count, after any write that adds or removes players. */
export function recountPlayers(db: DraftsD1, draftId: number): D1Statement {
  return db.prepare('UPDATE drafts SET player_count = (SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1) WHERE id = ?1').bind(draftId);
}

/** draft_holds.seen_at: the last write through a hold. Not a stamp. */
export function holdSeen(db: DraftsD1, draftId: number, holdId: string, now: string): D1Statement {
  return db.prepare('UPDATE draft_holds SET seen_at = ?3 WHERE id = ?2 AND draft_id = ?1').bind(draftId, idOf(holdId), now);
}

/** Adds the id a write made to its own action row's detail: the newest row of the draft in that table, made by this batch. */
const NEW_ID = {
  playerId: `UPDATE draft_actions SET detail = json_set(detail, '$.playerId', (SELECT CAST(max(id) AS TEXT) FROM draft_players WHERE draft_id = ?1))
    WHERE draft_id = ?1 AND action_key = ?2`,
  cubeId: `UPDATE draft_actions SET detail = json_set(detail, '$.cubeId', (SELECT CAST(max(id) AS TEXT) FROM draft_cubes WHERE draft_id = ?1))
    WHERE draft_id = ?1 AND action_key = ?2`,
  hostId: `UPDATE draft_actions SET detail = json_set(detail, '$.hostId', (SELECT CAST(max(id) AS TEXT) FROM draft_hosts WHERE draft_id = ?1))
    WHERE draft_id = ?1 AND action_key = ?2`,
} as const;

export function newIdDetail(db: DraftsD1, draftId: number, actionKey: string, field: keyof typeof NEW_ID): D1Statement {
  return db.prepare(NEW_ID[field]).bind(draftId, actionKey);
}

// ---------- close and freeze (sections 2, 4 and 9) ----------

/** What close writes before the kind in the body_hash of a ballot's action row (section 4). */
const CLEARED = 'cleared-';

/** The body_hash close leaves on an action row of this kind: a retry of it still finds its row (section 5, step 3). */
export const clearedHash = (kind: string) => `${CLEARED}${kind}`;

/** The marker row on its own. */
export const readMarker = (db: DraftsD1) => db.prepare("SELECT value FROM draft_meta WHERE name = 'environment'");

/**
 * The close steps (section 2, Closing; section 4), run after a guard and a bump with no slide: flights that never
 * fired go, with their entries; ballots, private seat data, priorities and hosts-only staging are cleared, summary
 * notes emptied with the totals kept; running timers go idle keeping the time left; the door code and key are
 * freed and the door shut; status closed. Pods stay as they are. It stamps the draft, every flight left (input,
 * proposal and overrides) and each entry whose ballot it cleared; never a pod or a player, so a fix-window action
 * after an expiry close is not stale for it. The body hash of each ballot's action row goes too (clearedHash): a
 * ballot has few possible values, so its hash could be matched against guesses once the ballot itself is gone.
 */
export function closeStatements(db: DraftsD1, draftId: number, now: Date): D1Statement[] {
  const at = now.toISOString();
  return [
    db.prepare("DELETE FROM draft_flights WHERE draft_id = ?1 AND status IN ('open', 'staged')").bind(draftId),
    db.prepare(`UPDATE draft_actions SET body_hash = '${CLEARED}' || kind WHERE draft_id = ?1 AND kind IN ('ballot', 'set-ballot')`).bind(draftId),
    db
      .prepare(
        `UPDATE draft_entries SET ranking = NULL, avoid = NULL, entered_by = NULL, changed_version = ${NEW_VERSION}
         WHERE draft_id = ?1 AND (ranking IS NOT NULL OR avoid IS NOT NULL OR entered_by IS NOT NULL)`,
      )
      .bind(draftId),
    db.prepare('UPDATE draft_seats SET rank = NULL, avoided = NULL, carry = NULL, reason = NULL WHERE draft_id = ?1').bind(draftId),
    db.prepare('UPDATE draft_players SET priority = 0 WHERE draft_id = ?1 AND priority <> 0').bind(draftId),
    db
      .prepare(
        `UPDATE draft_flights
         SET proposal = NULL, lineup = NULL, locks = NULL, featured = NULL, pod_count = NULL, lineup_by = NULL,
             summary = CASE WHEN json_valid(summary) THEN json_set(summary, '$.notes', json('[]')) ELSE NULL END,
             changed_version = ${NEW_VERSION}, proposal_version = ${NEW_VERSION}, overrides_version = ${NEW_VERSION}, updated_at = ?2
         WHERE draft_id = ?1`,
      )
      .bind(draftId, at),
    db
      .prepare(
        `UPDATE draft_pods
         SET timer_state = 'idle', remaining_ms = max(0, CAST(round((julianday(ends_at) - julianday(?2)) * 86400000) AS INTEGER)), ends_at = NULL
         WHERE draft_id = ?1 AND timer_state = 'running'`,
      )
      .bind(draftId, at),
    db
      .prepare(
        `UPDATE drafts SET status = 'closed', closed_at = ?2, door_code = NULL, door_key = NULL, door_open = 0, changed_version = version
         WHERE id = ?1 AND status = 'live'`,
      )
      .bind(draftId, at),
  ];
}

/** The freeze steps after a guard and a bump: holds and host links deleted, status frozen. Nothing changes again. */
export function freezeStatements(db: DraftsD1, draftId: number): D1Statement[] {
  return [
    db.prepare('DELETE FROM draft_holds WHERE draft_id = ?1').bind(draftId),
    db.prepare('DELETE FROM draft_hosts WHERE draft_id = ?1').bind(draftId),
    db.prepare("UPDATE drafts SET status = 'frozen' WHERE id = ?1 AND status = 'closed'").bind(draftId),
  ];
}

/** Deletes a draft past its fix window that never fired, or a practice draft, only while the marker matches; answers its id when it went. */
export function deleteUnkept(db: DraftsD1, draftId: number, weekAgo: string, environment: HostEnvironment): D1Statement {
  return db
    .prepare(
      `DELETE FROM drafts
       WHERE id = ?1 AND status = 'closed' AND closed_at <= ?2
         AND (is_practice = 1 OR NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1))
         AND (SELECT value FROM draft_meta WHERE name = 'environment') = ?3
       RETURNING id`,
    )
    .bind(draftId, weekAgo, environment);
}

/** Clean-up step 1: live drafts past their close, soonest first, at most 10. */
export function dueToClose(db: DraftsD1, now: string): D1Statement {
  return db.prepare("SELECT id, version FROM drafts WHERE status = 'live' AND closes_at <= ?1 ORDER BY closes_at LIMIT ?2").bind(now, CLEANUP_DRAFTS);
}

/** Clean-up step 2: drafts closed at least 7 days ago, oldest first, at most 10, with whether they are practice or ever fired. */
export function dueToFreeze(db: DraftsD1, weekAgo: string): D1Statement {
  return db
    .prepare(
      `SELECT id, version, is_practice, EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = drafts.id) AS fired
       FROM drafts WHERE status = 'closed' AND closed_at <= ?1 ORDER BY closed_at LIMIT ?2`,
    )
    .bind(weekAgo, CLEANUP_DRAFTS);
}
