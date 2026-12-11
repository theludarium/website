// Rate limits for drafts in the drafts database's own table, draft_limits (one row per key and UTC hour): reserve
// and give back for typed codes and host keys, the in-batch count and its guard line for writes. All draft_limits SQL.
// Spec: docs/drafts/SPEC.md; DATA-AND-API.md sections 3 (Rate limits), 5 and 9 (Clean-up, Previews).
import { PER_HOUR } from '../../lib/drafts/shared.ts';
import type { D1Statement } from '../where-we-play/env.ts';
import { sha256Hex } from '../where-we-play/http.ts';
import type { DraftsD1, DraftsEnv } from './env.ts';
import { markerRefusal, type HostEnvironment } from './http.ts';

const HOUR_MS = 3_600_000;

/** Every hourly count, and the limit it may reach (PER_HOUR). `create` has one limit per creation mode. */
const PER_SCOPE = {
  /** Typed codes that match nothing, per address. Past it: 429 `slow` for typed codes from there. */
  'door-fail': PER_HOUR.doorFail,
  /** The same failures from every address together (subject EVERYONE). Past it: 429 `door-paused`. */
  'door-fail-all': PER_HOUR.doorFailAll,
  /** Wrong host keys at create and rescue, per address. */
  'key-fail': PER_HOUR.keyFail,
  /** Joins by typed code and every re-attach (typed code or door key) that pass the door, per address. */
  join: PER_HOUR.join,
  /** Player writes, per hold id. */
  player: PER_HOUR.player,
  /** Host writes per draft: the main host's link on a row of its own (subject from hostSubject), every co-host link and rescue together on the draft id's row. */
  host: PER_HOUR.host,
} as const;

/** What a draft_limits row counts. Its subject is an address from subjectOf, EVERYONE, a hold id, or a draft id (hostSubject). */
export type LimitScope = keyof typeof PER_SCOPE | 'create';

/** The creation mode, which sets the create limit. */
export type CreateMode = keyof typeof PER_HOUR.create;

/** The subject of the one row that counts typed-code failures from every address together. */
export const EVERYONE = 'all';

/** One draft_limits row for this hour, and the most its count may reach. */
export type Limit = {
  /** draft_limits.window_start: the start of the UTC hour, as ISO. */
  window: string;
  /** draft_limits.key_hash: the salted hash of the scope and the subject. */
  key: string;
  /** The count may reach this and no more. */
  limit: number;
};

/** The start of the UTC hour `now` falls in, as ISO: the window every hourly count is kept under. */
export const limitHour = (now: Date) => new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS).toISOString();

/** retryAfterMs on a 429 from an hourly count: the time until the next hour starts every count again. */
export const retryAfterMs = (now: Date) => Math.floor(now.getTime() / HOUR_MS) * HOUR_MS + HOUR_MS - now.getTime();

/**
 * retryAfterMs on a 429 from the join flood, which looks back 10 minutes, not by the hour. A hint only: the next join
 * gets in once the oldest join in the window is 10 minutes old.
 */
export const FLOOD_RETRY_MS = 60_000;

/**
 * The subject of a host write's `host` row: `<draft id>:host` for the main host's link, so co-host links can never
 * spend the hour the main host needs to revoke them (decision 25), else the draft id, shared by co-host links and rescue.
 */
export const hostSubject = (draftId: number, mainHost: boolean) => (mainHost ? `${draftId}:host` : String(draftId));

/** The row key: sha256Hex(salt + ':drafts-' + scope + ':' + subject), with WWP_HASH_SALT as the salt, or 'wwp' when it is unset. */
export const limitKey = (env: DraftsEnv, scope: LimitScope, subject: string) => sha256Hex(`${env.WWP_HASH_SALT || 'wwp'}:drafts-${scope}:${subject}`);

/** The row that counts `scope` for `subject` in the hour of `now`, with its limit. `mode` matters only for create. */
export async function limitOf(env: DraftsEnv, scope: LimitScope, subject: string, now: Date, mode: CreateMode = 'key'): Promise<Limit> {
  return {
    window: limitHour(now),
    key: await limitKey(env, scope, subject),
    limit: scope === 'create' ? PER_HOUR.create[mode] : PER_SCOPE[scope],
  };
}

// ---------- counted inside a write batch (player, host, join, create) ----------

/**
 * Adds 1 to the row and returns its new count. A write batch runs it first, so the count is rolled
 * back with everything else when the batch fails; reserve() runs it on its own.
 */
export function limitUpsert(db: DraftsD1, limit: Limit): D1Statement {
  return db
    .prepare(
      `INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, ?2, 1)
       ON CONFLICT (window_start, key_hash) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(limit.window, limit.key);
}

/**
 * The guard line for a count (section 5, Guard lines: limit): true while the count, after this
 * batch's upsert, is within the limit. Its three values bind as ?first, ?first + 1 and ?first + 2.
 */
export function limitLine(limit: Limit, first: number): { sql: string; values: [string, string, number] } {
  return {
    sql: `(SELECT count FROM draft_limits WHERE window_start = ?${first} AND key_hash = ?${first + 1}) <= ?${first + 2}`,
    values: [limit.window, limit.key, limit.limit],
  };
}

/** Reads a row's count back (null when there is no row), for classifying a failed batch or showing hosts that typed codes are paused. */
export function limitRead(db: DraftsD1, limit: Limit): D1Statement {
  return db.prepare('SELECT count FROM draft_limits WHERE window_start = ?1 AND key_hash = ?2').bind(limit.window, limit.key);
}

/**
 * True when a stored count (from limitRead, a missing row read as 0) has reached the limit, so one
 * more would pass it: a failed batch's limit line was false, or typed codes are paused.
 */
export const limitReached = (limit: Limit, count: unknown) => Number(count ?? 0) >= limit.limit;

// ---------- reserve, then give back (typed codes, host keys) ----------

/** What reserve() can count: a typed door code (from this address and from everyone), a host key, a join, a create. */
export type Reserved = 'door' | 'key' | 'join' | 'create';

/** The rows each kind of reservation counts on, the address row first. */
const RESERVED: Record<Reserved, readonly LimitScope[]> = {
  door: ['door-fail', 'door-fail-all'],
  key: ['key-fail'],
  join: ['join'],
  create: ['create'],
};

/** Counts held for a try in flight, to give back with giveBack() when the code or key matches. */
export type Reservation = {
  /** The hour they were counted in. */
  window: string;
  /** The rows counted, one or two. */
  keys: string[];
};

/** A reservation past its limit, ready for refuse(): 429 `door-paused` when typed codes from everyone are paused, else 429 `slow`. */
export type LimitRefusal = { error: 'slow' | 'door-paused'; retryAfterMs: number };

/** A try turned away because the marker does not match the host environment (section 9): 503, and nothing was counted. */
export type MarkerRefusal = { error: 'not-set-up' | 'preview' };

/**
 * Adds 1 to the address row only while the marker matches `environment`, and returns the new count;
 * no row when it does not, so a preview bound to the production database counts nothing there.
 */
function reserveUpsert(db: DraftsD1, limit: Limit, environment: HostEnvironment): D1Statement {
  return db
    .prepare(
      `INSERT INTO draft_limits (window_start, key_hash, count)
       SELECT ?1, ?2, 1 WHERE (SELECT value FROM draft_meta WHERE name = 'environment') = ?3
       ON CONFLICT (window_start, key_hash) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(limit.window, limit.key, environment);
}

/**
 * Adds 1 to `limit`'s row only while the address row `within` is inside its own limit, after this
 * batch's upsert of it, and the marker matches `environment`; returns the new count, or no row. So
 * tries an address makes past its own limit never reach the count of everyone, even for the moment
 * before they are given back.
 */
function limitUpsertWithin(db: DraftsD1, limit: Limit, within: Limit, environment: HostEnvironment): D1Statement {
  return db
    .prepare(
      `INSERT INTO draft_limits (window_start, key_hash, count)
       SELECT ?1, ?2, 1 WHERE (SELECT count FROM draft_limits WHERE window_start = ?1 AND key_hash = ?3) <= ?4
         AND (SELECT value FROM draft_meta WHERE name = 'environment') = ?5
       ON CONFLICT (window_start, key_hash) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(limit.window, limit.key, within.key, within.limit, environment);
}

/** The count a RETURNING statement answered, or null when it returned no row. */
function countIn(answer: { results: Record<string, unknown>[] } | undefined): number | null {
  const count = answer?.results[0]?.count;
  return typeof count === 'number' ? count : null;
}

/**
 * Counts one try before the code or key is compared: one batch reads the marker and, only while it
 * matches `environment` (the request's host environment), adds 1 to the address row and, for a typed
 * door code while that row is within its limit, to the row of everyone, and reads the new counts
 * back, so a burst of parallel tries can never pass a limit. A marker that does not match counts
 * nothing and answers `not-set-up` or `preview` before anything is compared. Past a limit, the try is
 * refused and what it counted is given back at once, since it was never compared: only failures stay
 * counted. An address past its own limit hears `slow`; a try within it, when typed codes from
 * everyone are past theirs, hears `door-paused`. `subject` is the address (subjectOf); `mode`
 * matters only for create.
 */
export async function reserve(
  db: DraftsD1,
  env: DraftsEnv,
  kind: Reserved,
  subject: string,
  now: Date,
  environment: HostEnvironment,
  mode: CreateMode = 'key',
): Promise<Reservation | LimitRefusal | MarkerRefusal> {
  const scopes = RESERVED[kind];
  const limits = await Promise.all(scopes.map((scope) => limitOf(env, scope, scope === 'door-fail-all' ? EVERYONE : subject, now, mode)));
  const [marker, ...answers] = await db.batch([
    db.prepare("SELECT value FROM draft_meta WHERE name = 'environment'"),
    ...limits.map((limit, i) => (i === 0 ? reserveUpsert(db, limit, environment) : limitUpsertWithin(db, limit, limits[0], environment))),
  ]);
  // The upserts carry the same test, so a marker that does not match has counted nothing.
  const problem = markerRefusal(marker?.results[0]?.value, environment);
  if (problem) return { error: problem };
  const counts = limits.map((_, i) => countIn(answers[i]));
  const counted: Reservation = { window: limitHour(now), keys: limits.filter((_, i) => counts[i] !== null).map((limit) => limit.key) };
  // A count that did not come back is read as past its limit, so a surprise refuses rather than lets a try through.
  const pastAt = limits.findIndex((limit, i) => counts[i] === null || (counts[i] ?? 0) > limit.limit);
  if (pastAt < 0) return counted;
  if (counted.keys.length > 0) await giveBack(db, counted);
  return { error: scopes[pastAt] === 'door-fail-all' ? 'door-paused' : 'slow', retryAfterMs: retryAfterMs(now) };
}

/**
 * Takes a reservation back from its rows in one statement, never below 0. Call it once, when the code or key matched.
 * It needs no marker test: it only follows a reservation that passed one, in the same request.
 */
export async function giveBack(db: DraftsD1, reservation: Reservation): Promise<void> {
  await db
    .prepare('UPDATE draft_limits SET count = count - 1 WHERE window_start = ?1 AND key_hash IN (?2, ?3) AND count > 0')
    .bind(reservation.window, reservation.keys[0] ?? null, reservation.keys[1] ?? null)
    .run();
}

// ---------- clean-up ----------

/**
 * Deletes rows of hours that started more than 2 hours before `now` (section 9, Clean-up step 3), only while
 * the marker matches `environment`, the host environment, so a mismatch deletes nothing.
 */
export function tidyLimits(db: DraftsD1, now: Date, environment: HostEnvironment): D1Statement {
  return db
    .prepare("DELETE FROM draft_limits WHERE window_start < ?1 AND (SELECT value FROM draft_meta WHERE name = 'environment') = ?2")
    .bind(new Date(now.getTime() - 2 * HOUR_MS).toISOString(), environment);
}
