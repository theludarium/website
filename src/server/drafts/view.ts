// Snapshots and polls for Cube drafts: the one read batch behind every snapshot, composed field by field into
// the public part, `me` and `host`, with effective close and freeze and the poll floor; the version answer; and the draft
// and error rows of the owner list. Standings and the host's staging input come from engine-io.ts. A GET from a
// stranger or a player may take the public part from the snapshot cache (cache.ts), which changes no answer.
// Spec: docs/drafts/DATA-AND-API.md sections 2, 5 (Reads), 6, 7, 8 and 11; docs/drafts/PAGES.md section 13.1.
import {
  DRAFT_LIMITS,
  POLL,
  TOKEN_PATTERN,
  type ActionDetail,
  type DraftStatus,
  type FlightStatus,
  type HostFlightView,
  type HostView,
  type LogEntry,
  type MeView,
  type OwnerList,
  type PodStatus,
  type PublicView,
  type Snapshot,
  type StagingSummary,
  type StoredProposal,
  type VersionAnswer,
  type Votes,
} from '../../lib/drafts/shared.ts';
import type { Ballot, EventStandingsFn, LineupBy, Lock, PodStandingsFn, PodState, SeatReason, StageInput } from '../../lib/drafts/types.ts';
import { sha256Hex } from '../where-we-play/http.ts';
import { cacheKey, readPublic, storePublic, type SnapshotCache } from './cache.ts';
import { eventStandings, podStandings, stageInput } from './engine-io.ts';
import type { DraftsD1, DraftsEnv } from './env.ts';
import { markerProblem, markerRefusal, type HostEnvironment } from './http.ts';
import { EVERYONE, limitOf, limitRead, limitReached, type Limit, type MarkerRefusal } from './limits.ts';

// ---------- what callers pass and get ----------

/** Who asks. A token that is not a live hold or a live link of this draft reads nothing private. */
export type Viewer = {
  /** readCookie(request), or on a write that sets the cookie, the device token in its body. Null: no `me`. */
  deviceToken: string | null;
  /**
   * The X-Drafts-Host value as sent (request.headers.get(HOST_HEADER)), or the new link's token after create or rescue.
   * Null: no `host`. Any other value that is not a live link of this draft, a malformed one included, is refused with `host`.
   */
  hostToken: string | null;
};

/**
 * The snapshot cache a GET may use (PAGES.md section 13.1): the cache, or undefined where the runtime has none, and
 * the site's own origin for the keys. Writes pass none, so the answer to a write is always read whole.
 */
export type SnapshotCaching = { cache: SnapshotCache | undefined; origin: string };

/** Why no snapshot: the marker (503), no such draft (404), or a host claim that is not a live link of this draft (401). */
export type SnapshotRefusal = MarkerRefusal | { error: 'gone' | 'host' };

/**
 * The standings view.ts takes from engine-io.ts, by the names D section 11 gives them. Snapshots call the
 * imports directly; engine-io.test.ts checks the bridge's exports against this type.
 */
export type StandingsSource = { podStandings: PodStandingsFn; eventStandings: EventStandingsFn };

// ---------- SQL, fixed in code ----------

/** The draft named by the slug. Every snapshot read is keyed by it, so the whole batch reads one draft. */
const DRAFT = '(SELECT id FROM drafts WHERE slug = ?1)';
/** True only while ?2 is the token hash of a live link of this draft: host reads carry it, so a bad link reads nothing. */
const HOST_LIVE = `EXISTS (SELECT 1 FROM draft_hosts WHERE token_hash = ?2 AND draft_id = ${DRAFT} AND revoked_at IS NULL)`;
/** The player this browser's live hold holds (device hash ?2), or NULL. */
const MY_PLAYER = `(SELECT player_id FROM draft_holds WHERE draft_id = ${DRAFT} AND device_hash = ?2 AND released_at IS NULL)`;
const ACTION_COLUMNS = 'id, kind, actor, player_id, hold_id, host_id, flight_id, pod_id, detail, flag, created_at';
const HOLD_COLUMNS = 'id, player_id, how, platform, contested, created_at, seen_at, released_at, released_by';

const SQL = {
  draft: 'SELECT slug, title, status, door_open, version, player_count, round_minutes, is_practice, closes_at, closed_at FROM drafts WHERE slug = ?1',
  marker: "SELECT value FROM draft_meta WHERE name = 'environment'",
  cubes: `SELECT id, cube_id, cube_name, cube_owner FROM draft_cubes WHERE draft_id = ${DRAFT} ORDER BY id`,
  players: `SELECT id, handle FROM draft_players WHERE draft_id = ${DRAFT} ORDER BY id`,
  // The seed is read for event standings only; it never reaches the public part.
  flights: `SELECT f.id, f.number, f.status, f.seed,
      (SELECT COUNT(*) FROM draft_entries e WHERE e.flight_id = f.id AND e.draft_id = f.draft_id) AS entered,
      (SELECT COUNT(*) FROM draft_entries e WHERE e.flight_id = f.id AND e.draft_id = f.draft_id AND e.ranking IS NOT NULL) AS ballots
    FROM draft_flights f WHERE f.draft_id = ${DRAFT} ORDER BY f.number`,
  // Flight ids grow with flight numbers, so this is flight then table.
  pods: `SELECT id, flight_id, table_number, draft_cube_id, status, state, timer_round, timer_state, length_ms, remaining_ms, ends_at
    FROM draft_pods WHERE draft_id = ${DRAFT} ORDER BY flight_id, table_number`,
  myHold: `SELECT h.id, h.player_id, h.contested,
      (SELECT COUNT(*) FROM draft_holds o WHERE o.draft_id = h.draft_id AND o.player_id = h.player_id AND o.released_at IS NULL) AS holds
    FROM draft_holds h WHERE h.draft_id = ${DRAFT} AND h.device_hash = ?2 AND h.released_at IS NULL`,
  myEntries: `SELECT flight_id, ranking, avoid, entered_by FROM draft_entries WHERE draft_id = ${DRAFT} AND player_id = ${MY_PLAYER} ORDER BY flight_id`,
  mySeats: `SELECT s.flight_id, s.pod_id, s.rank, s.avoided, s.carry, s.reason, f.lineup_by
    FROM draft_seats s JOIN draft_flights f ON f.id = s.flight_id AND f.draft_id = s.draft_id
    WHERE s.draft_id = ${DRAFT} AND s.player_id = ${MY_PLAYER} ORDER BY s.flight_id`,
  // ?3 is 10 minutes ago (the join flood window), ?4 an hour ago, ?5 the flood size. Recent joins are the rows the
  // flood line counts (db.ts), held to the flood size the same way.
  door: `SELECT d.door_code, d.door_key,
      (SELECT COUNT(*) FROM (SELECT 1 FROM draft_actions WHERE draft_id = ${DRAFT} AND kind = 'join' AND created_at > ?3 LIMIT ?5)) AS recent_joins,
      (SELECT COUNT(*) FROM draft_errors r WHERE r.draft_id = d.id AND r.created_at > ?4) AS trouble
    FROM drafts d WHERE d.slug = ?1 AND ${HOST_LIVE}`,
  link: `SELECT id, role FROM draft_hosts WHERE token_hash = ?2 AND draft_id = ${DRAFT} AND revoked_at IS NULL`,
  links: `SELECT id, role, label, how, made_by, created_at, revoked_at FROM draft_hosts WHERE draft_id = ${DRAFT} AND ${HOST_LIVE} ORDER BY id`,
  // The handle is read again here so these rows carry what stageInput reads (id, handle, priority).
  hostPlayers: `SELECT id, handle, added_by, priority, locked, created_at FROM draft_players WHERE draft_id = ${DRAFT} AND ${HOST_LIVE} ORDER BY id`,
  // Every live hold and the 30 released most recently (ties by id), listed by id: each re-attach that lands can leave
  // a released row, so hosts see the newest, as they see the newest 30 actions and 20 flags. Two parts, so each reads
  // only its own rows through draft_holds_released: the live ones, then 30 released ones read newest first.
  holds: `SELECT ${HOLD_COLUMNS} FROM draft_holds WHERE draft_id = ${DRAFT} AND released_at IS NULL AND ${HOST_LIVE}
    UNION ALL
    SELECT * FROM (SELECT ${HOLD_COLUMNS} FROM draft_holds WHERE draft_id = ${DRAFT} AND released_at IS NOT NULL AND ${HOST_LIVE}
                   ORDER BY released_at DESC, id DESC LIMIT 30)
    ORDER BY id`,
  hostFlights: `SELECT id, status, seed, pod_count, lineup, locks, featured, proposal, proposal_stale, votes, summary, lineup_by
    FROM draft_flights WHERE draft_id = ${DRAFT} AND ${HOST_LIVE} ORDER BY number`,
  entries: `SELECT flight_id, player_id, ranking, avoid, entered_by, updated_at
    FROM draft_entries WHERE draft_id = ${DRAFT} AND ${HOST_LIVE} ORDER BY flight_id, player_id`,
  seats: `SELECT flight_id, pod_id, player_id, rank, avoided, carry, reason
    FROM draft_seats WHERE draft_id = ${DRAFT} AND ${HOST_LIVE} ORDER BY flight_id, pod_id, player_id`,
  flags: `SELECT ${ACTION_COLUMNS} FROM draft_actions WHERE draft_id = ${DRAFT} AND flag IS NOT NULL AND ${HOST_LIVE} ORDER BY id DESC LIMIT 20`,
  log: `SELECT ${ACTION_COLUMNS} FROM draft_actions WHERE draft_id = ${DRAFT} AND ${HOST_LIVE} ORDER BY id DESC LIMIT 30`,
  poll: 'SELECT version, status, closes_at, closed_at, player_count FROM drafts WHERE slug = ?1',
  ownerDrafts: 'SELECT id, slug, title, status, created_how, is_practice, player_count, created_at, closes_at, closed_at FROM drafts ORDER BY id DESC LIMIT 50',
  ownerErrors: 'SELECT id, route, code, detail, draft_id, created_at FROM draft_errors ORDER BY id DESC LIMIT 20',
} as const;

/** Host reads after the door and the paused count, in this order in the batch. */
const HOST_READS = [SQL.link, SQL.links, SQL.hostPlayers, SQL.holds, SQL.hostFlights, SQL.entries, SQL.seats, SQL.flags, SQL.log];

// ---------- rows, as the SELECTs above name them ----------

type DraftRow = {
  slug: string;
  title: string;
  status: DraftStatus;
  door_open: number;
  version: number;
  player_count: number;
  round_minutes: number;
  is_practice: number;
  closes_at: string;
  closed_at: string | null;
};
type CubeRow = { id: number; cube_id: number | null; cube_name: string; cube_owner: string };
type PlayerRow = { id: number; handle: string };
type FlightRow = { id: number; number: number; status: FlightStatus; seed: number; entered: number; ballots: number };
type PodRow = {
  id: number;
  flight_id: number;
  table_number: number;
  draft_cube_id: number;
  status: PodStatus;
  state: string;
  timer_round: number;
  timer_state: 'idle' | 'running' | 'paused';
  length_ms: number;
  remaining_ms: number;
  ends_at: string | null;
};
type HoldRow = { id: number; player_id: number; contested: number; holds: number };
type EntryRow = { flight_id: number; player_id: number; ranking: string | null; avoid: string | null; entered_by: 'player' | 'host' | null; updated_at: string };
type SeatRow = {
  flight_id: number;
  pod_id: number;
  player_id: number;
  rank: number | null;
  avoided: number | null;
  carry: number | null;
  reason: string | null;
  lineup_by: string | null;
};
type DoorRow = { door_code: string | null; door_key: string | null; recent_joins: number; trouble: number };
type LinkRow = {
  id: number;
  role: 'host' | 'cohost';
  label: string;
  how: 'create' | 'cohost' | 'rescue';
  made_by: number | null;
  created_at: string;
  revoked_at: string | null;
};
type HostPlayerRow = { id: number; handle: string; added_by: 'self' | 'host'; priority: number; locked: number; created_at: string };
type HostHoldRow = {
  id: number;
  player_id: number;
  how: 'join' | 'reattach' | 'create';
  platform: string;
  contested: number;
  created_at: string;
  seen_at: string;
  released_at: string | null;
  released_by: 'self' | 'host' | null;
};
type HostFlightRow = {
  id: number;
  status: FlightStatus;
  seed: number;
  pod_count: number | null;
  lineup: string | null;
  locks: string | null;
  featured: string | null;
  proposal: string | null;
  proposal_stale: number;
  votes: string | null;
  summary: string | null;
  lineup_by: string | null;
};
type ActionRow = {
  id: number;
  kind: string;
  actor: LogEntry['actor'];
  player_id: number | null;
  hold_id: number | null;
  host_id: number | null;
  flight_id: number | null;
  pod_id: number | null;
  detail: string;
  flag: LogEntry['flag'];
  created_at: string;
};
type PollRow = { version: number; status: DraftStatus; closes_at: string; closed_at: string | null; player_count: number };
type OwnerDraftRow = {
  id: number;
  slug: string;
  title: string;
  status: DraftStatus;
  created_how: 'key' | 'open';
  is_practice: number;
  player_count: number;
  created_at: string;
  closes_at: string;
  closed_at: string | null;
};
type ErrorRow = { id: number; route: string; code: string; detail: string; draft_id: number | null; created_at: string };

type Answer = { results: Record<string, unknown>[] };

/** The rows one statement of a batch returned. */
function rowsOf<T>(answer: Answer | undefined): T[] {
  return (answer?.results ?? []) as unknown as T[];
}

// ---------- status and the poll floor ----------

/**
 * The status answers show (section 8, Effective close and Effective freeze): a live row whose closesAt is at or
 * before now reads as closed, and a closed row whose fix window has ended (closedAt at or before now less
 * DRAFT_LIMITS.fixWindowDays, the moment clean-up may freeze it) reads as frozen.
 */
export function effectiveStatus(status: DraftStatus, closesAt: string, now: Date, closedAt: string | null = null): DraftStatus {
  if (status === 'live') return closesAt <= now.toISOString() ? 'closed' : status;
  const windowStart = new Date(now.getTime() - DRAFT_LIMITS.fixWindowDays * 86_400_000).toISOString();
  return status === 'closed' && closedAt !== null && closedAt <= windowStart ? 'frozen' : status;
}

/**
 * The poll floor (section 8): 60,000 once closed or frozen. While live, DRAFTS_POLL_MS (a whole number, held to
 * 2,000 to 60,000; unset, blank or anything else gives 5,000) times 1 up to 16 players, 2 up to 40, 4 above.
 */
export function minPollMs(env: DraftsEnv, status: DraftStatus, players: number): number {
  if (status !== 'live') return POLL.closedMs;
  const text = (env.DRAFTS_POLL_MS ?? '').trim();
  const base = /^[0-9]+$/.test(text) ? Math.min(POLL.maxMs, Math.max(POLL.minMs, Number(text))) : POLL.defaultMs;
  return base * (POLL.times.find((band) => players <= band.upTo)?.times ?? POLL.timesAbove);
}

// ---------- the version poll ----------

/** GET /api/drafts/:slug/version: one indexed row, and no marker check (section 7). */
export async function versionAnswer(db: DraftsD1, env: DraftsEnv, slug: string, now: Date): Promise<VersionAnswer | { error: 'gone' }> {
  const row = await db.prepare(SQL.poll).bind(slug).first<PollRow>();
  if (!row) return { error: 'gone' };
  const status = effectiveStatus(row.status, row.closes_at, now, row.closed_at);
  return { version: row.version, status, minPollMs: minPollMs(env, status, row.player_count), now: now.toISOString() };
}

// ---------- the snapshot ----------

/**
 * GET /api/drafts/:slug, and the answer to every write: one batch read at one version (section 5, Reads), then
 * composed. The marker is checked first, then the draft, then a host claim. `environment` is the host
 * environment. Standings are engine-io.ts's, from each pod's whole stored state.
 *
 * With `caching` and no host claim, a small head batch is read first: the draft row, the marker and the viewer's
 * private rows, all at one version. The public part for that version and effective status is then looked up in the
 * cache. A hit answers from the head batch and the stored public part, which is what the whole batch would have
 * composed at that version. A miss runs the whole batch as before, answers from it alone, and stores its public part.
 * Host requests never touch the cache, and private parts are never stored.
 */
export async function readSnapshot(
  db: DraftsD1,
  env: DraftsEnv,
  environment: HostEnvironment,
  slug: string,
  viewer: Viewer,
  now: Date,
  caching?: SnapshotCaching,
): Promise<Snapshot | SnapshotRefusal> {
  const device = isTokenText(viewer.deviceToken) ? await sha256Hex(`drafts-device:${slug}:${viewer.deviceToken}`) : null;
  const host = isTokenText(viewer.hostToken) ? await sha256Hex(`drafts-host:${viewer.hostToken}`) : null;
  const cache = viewer.hostToken === null ? caching?.cache : undefined;
  if (cache && caching) {
    const head = await db.batch([
      db.prepare(SQL.draft).bind(slug),
      db.prepare(SQL.marker),
      ...(device ? [SQL.myHold, SQL.myEntries, SQL.mySeats].map((sql) => db.prepare(sql).bind(slug, device)) : []),
    ]);
    // The same checks in the same order as below, so a refusal reads the same on either path.
    const headProblem = markerRefusal(head[1]?.results[0]?.value, environment);
    if (headProblem) return { error: headProblem };
    const row = rowsOf<DraftRow>(head[0])[0];
    if (!row) return { error: 'gone' };
    const headStatus = effectiveStatus(row.status, row.closes_at, now, row.closed_at);
    const stored = await readPublic(cache, cacheKey(caching.origin, row.slug, row.version, headStatus), { slug: row.slug, version: row.version });
    if (stored && stored.draft.status === headStatus) {
      // The flights the stored public part lists are the flights kept at this status.
      const keptIds = new Set(stored.flights.map((flight) => Number(flight.id)));
      return {
        ...stored,
        version: row.version,
        now: now.toISOString(),
        minPollMs: minPollMs(env, headStatus, row.player_count),
        me: device && headStatus !== 'frozen' ? meView(head.slice(2, 5), headStatus !== 'live', keptIds) : null,
        host: null,
      };
    }
  }
  const paused = host ? await limitOf(env, 'door-fail-all', EVERYONE, now) : null;
  const answers = await db.batch([
    db.prepare(SQL.draft).bind(slug),
    db.prepare(SQL.marker),
    ...[SQL.cubes, SQL.players, SQL.flights, SQL.pods].map((sql) => db.prepare(sql).bind(slug)),
    ...(device ? [SQL.myHold, SQL.myEntries, SQL.mySeats].map((sql) => db.prepare(sql).bind(slug, device)) : []),
    ...(host && paused
      ? [
          db.prepare(SQL.door).bind(slug, host, minutesBefore(now, DRAFT_LIMITS.joinFlood.minutes), minutesBefore(now, 60), DRAFT_LIMITS.joinFlood.joins),
          limitRead(db, paused),
          ...HOST_READS.map((sql) => db.prepare(sql).bind(slug, host)),
        ]
      : []),
  ]);
  const problem = markerRefusal(answers[1]?.results[0]?.value, environment);
  if (problem) return { error: problem };
  const draft = rowsOf<DraftRow>(answers[0])[0];
  if (!draft) return { error: 'gone' };
  const hostAnswers = answers.slice(device ? 9 : 6);
  const link = host ? rowsOf<Pick<LinkRow, 'id' | 'role'>>(hostAnswers[2])[0] : undefined;
  const status = effectiveStatus(draft.status, draft.closes_at, now, draft.closed_at);
  // Past the fix window a closed draft reads as the freeze leaves it (section 8): no host link and no hold is live.
  const frozen = status === 'frozen';
  if (viewer.hostToken !== null && (!link || frozen)) return { error: 'host' };

  const closed = status !== 'live';
  const cubes = rowsOf<CubeRow>(answers[2]);
  const players = rowsOf<PlayerRow>(answers[3]);
  // Once closed, composed as the stored close would leave it at now (section 8, Effective close): flights that never
  // fired go, with their entries, and a running timer stops. On rows the close already wrote, nothing changes.
  const flights = rowsOf<FlightRow>(answers[4]).filter((flight) => !closed || !neverFired(flight.status));
  const kept = new Set(flights.map((flight) => flight.id));
  const storedPods = rowsOf<PodRow>(answers[5]);
  const pods = storedPods.map((pod) => (closed ? stopped(pod, now) : pod));
  const states = pods.map(podStateOf);
  const eventSeed = flights.find((flight) => flight.number === 1)?.seed;
  const view: PublicView = {
    draft: {
      slug: draft.slug,
      title: draft.title,
      status,
      closesAt: draft.closes_at,
      closedAt: draft.closed_at,
      roundMinutes: draft.round_minutes,
      practice: draft.is_practice === 1,
      doorOpen: !closed && draft.door_open === 1,
    },
    cubes: cubes.map((cube) => ({ id: String(cube.id), libraryId: idOrNull(cube.cube_id), name: cube.cube_name, owner: cube.cube_owner })),
    players: players.map((player) => ({ id: String(player.id), handle: player.handle })),
    flights: flights.map((flight) => ({
      id: String(flight.id),
      number: flight.number,
      status: flight.status,
      entered: flight.entered,
      ballots: closed ? 0 : flight.ballots,
    })),
    pods: pods.map((pod, i) => ({
      id: String(pod.id),
      flightId: String(pod.flight_id),
      table: pod.table_number,
      cubeId: String(pod.draft_cube_id),
      status: pod.status,
      // The seed stays on the server: the state goes out field by field without it.
      state: { plannedRounds: states[i].plannedRounds, players: states[i].players, rounds: states[i].rounds, finished: states[i].finished },
      timer: { round: pod.timer_round, state: pod.timer_state, lengthMs: pod.length_ms, remainingMs: pod.remaining_ms, endsAt: pod.ends_at },
      // The whole state: the pod seed decides the lot among players level on every tiebreaker.
      standings: podStandings(states[i]),
    })),
    standings: states.length >= 2 && eventSeed !== undefined ? eventStandings(states, eventSeed) : null,
    standingsFinal: pods.every((pod) => pod.status === 'finished') && flights.every((flight) => flight.status === 'finished'),
  };
  // A timer that the effective close stops shows the time left at this very moment, so that public part is not the
  // same a second later and is never stored. Every other public part depends only on the version and the status.
  if (cache && caching && !(closed && storedPods.some((pod) => pod.timer_state === 'running'))) {
    await storePublic(cache, cacheKey(caching.origin, draft.slug, draft.version, status), view, draft.version);
  }
  return {
    ...view,
    version: draft.version,
    now: now.toISOString(),
    minPollMs: minPollMs(env, status, draft.player_count),
    me: device && !frozen ? meView(answers.slice(6, 9), closed, kept) : null,
    host: link && paused ? hostView(link, hostAnswers, paused, { draft, cubes }, closed, kept) : null,
  };
}

/**
 * The cookie's player, with entries in the flights `kept`: ballots, seat private fields and lineupBy are null when
 * the hold is contested or the draft closed; once closed, no entry has a ballot or enteredBy.
 */
function meView(answers: Answer[], closed: boolean, kept: Set<number>): MeView | null {
  const hold = rowsOf<HoldRow>(answers[0])[0];
  if (!hold) return null;
  const hidden = closed || hold.contested === 1;
  return {
    playerId: String(hold.player_id),
    holdId: String(hold.id),
    holds: hold.holds,
    contested: hold.contested === 1,
    entries: rowsOf<Omit<EntryRow, 'player_id' | 'updated_at'>>(answers[1])
      .filter((entry) => kept.has(entry.flight_id))
      .map((entry) => ({
        flightId: String(entry.flight_id),
        hasBallot: !closed && entry.ranking !== null,
        ballot: hidden ? null : ballotOf(entry),
        enteredBy: closed ? null : entry.entered_by,
      })),
    seats: rowsOf<Omit<SeatRow, 'player_id'>>(answers[2]).map((seat) => ({
      flightId: String(seat.flight_id),
      podId: String(seat.pod_id),
      ...seatPrivate(seat, hidden),
      lineupBy: hidden ? null : lineupByOf(seat.lineup_by),
    })),
  };
}

/**
 * A live link's view, with the flights `kept`. `answers`: door, paused count, link, links, players, holds, flights,
 * entries, seats, flags, log.
 */
function hostView(
  link: Pick<LinkRow, 'id' | 'role'>,
  answers: Answer[],
  paused: Limit,
  base: { draft: DraftRow; cubes: CubeRow[] },
  closed: boolean,
  kept: Set<number>,
): HostView {
  const door = rowsOf<DoorRow>(answers[0])[0];
  const players = rowsOf<HostPlayerRow>(answers[4]);
  // Grouping is all a host view takes from the holds (live, and the newest 30 released): no count is made from them.
  const holds = groupBy(rowsOf<HostHoldRow>(answers[5]), (hold) => hold.player_id);
  const entries = groupBy(rowsOf<EntryRow>(answers[7]), (entry) => entry.flight_id);
  return {
    hostId: String(link.id),
    role: link.role,
    door: {
      code: closed ? null : (door?.door_code ?? null),
      key: closed ? null : (door?.door_key ?? null),
      open: !closed && base.draft.door_open === 1,
      paused: limitReached(paused, answers[1]?.results[0]?.count),
      recentJoins: door?.recent_joins ?? 0,
    },
    links: rowsOf<LinkRow>(answers[3]).map((row) => ({
      id: String(row.id),
      role: row.role,
      label: row.label,
      how: row.how,
      madeBy: idOrNull(row.made_by),
      createdAt: row.created_at,
      revokedAt: row.revoked_at,
    })),
    players: players.map((player) => ({
      id: String(player.id),
      addedBy: player.added_by,
      priority: closed ? 0 : player.priority,
      locked: player.locked === 1,
      joinedAt: player.created_at,
      holds: (holds.get(player.id) ?? []).map((hold) => ({
        id: String(hold.id),
        how: hold.how,
        platform: hold.platform,
        contested: hold.contested === 1,
        createdAt: hold.created_at,
        seenAt: hold.seen_at,
        releasedAt: hold.released_at,
        releasedBy: hold.released_by,
      })),
    })),
    flights: rowsOf<HostFlightRow>(answers[6])
      .filter((flight) => kept.has(flight.id))
      .map((flight) => {
        const entered = entries.get(flight.id) ?? [];
        // stageInput over these same rows (section 6), so the host page checks the input the server would stage.
        const staging = !closed && neverFired(flight.status);
        return hostFlight(flight, entered, staging ? stageInput(flight, base.cubes, entered, players) : null, closed);
      }),
    seats: rowsOf<Omit<SeatRow, 'lineup_by'>>(answers[8]).map((seat) => ({
      flightId: String(seat.flight_id),
      podId: String(seat.pod_id),
      playerId: String(seat.player_id),
      ...seatPrivate(seat, closed),
    })),
    flags: rowsOf<ActionRow>(answers[9]).map(logEntry),
    log: rowsOf<ActionRow>(answers[10]).map(logEntry),
    trouble: door?.trouble ?? 0,
  };
}

/**
 * One flight for hosts, overrides as stored, less a lock or featured seat of a player no longer entered (staging
 * does not read those, and set-flight refuses a new one). Once closed, as the close leaves it: the overrides, proposal
 * and lineupBy null (locks empty), summary notes empty (totals stay), and no entry with a ballot or enteredBy.
 */
function hostFlight(row: HostFlightRow, entries: EntryRow[], input: StageInput | null, closed: boolean): HostFlightView {
  const summary = objectOf<StagingSummary>(row.summary);
  const entered = new Set(entries.map((entry) => String(entry.player_id)));
  const featured = closed ? null : lockOf(parsed(row.featured));
  return {
    id: String(row.id),
    status: row.status,
    seed: row.seed,
    podCount: closed ? null : row.pod_count,
    lineup: closed ? null : idListOrNull(row.lineup),
    locks: closed ? [] : locksOf(row.locks).filter((lock) => entered.has(lock.playerId)),
    featured: featured !== null && entered.has(featured.playerId) ? featured : null,
    input,
    proposal: closed ? null : objectOf<StoredProposal>(row.proposal),
    stale: row.proposal_stale === 1,
    votes: objectOf<Votes>(row.votes),
    summary: summary && { totals: summary.totals, notes: closed ? [] : summary.notes },
    lineupBy: closed ? null : lineupByOf(row.lineup_by),
    entries: entries.map((entry) => ({
      playerId: String(entry.player_id),
      hasBallot: !closed && entry.ranking !== null,
      enteredBy: closed ? null : entry.entered_by,
      updatedAt: entry.updated_at,
    })),
  };
}

// ---------- the owner list rows ----------

/** The newest 50 drafts and the newest 20 errors for GET /api/where-we-play/admin/drafts, status effective; checks and clean-up are admin.ts's. */
export async function ownerRows(db: DraftsD1, environment: HostEnvironment, now: Date): Promise<Pick<OwnerList, 'drafts' | 'errors'> | MarkerRefusal> {
  const [marker, drafts, errors] = await db.batch([db.prepare(SQL.marker), db.prepare(SQL.ownerDrafts), db.prepare(SQL.ownerErrors)]);
  const problem = markerProblem(marker?.results[0]?.value, environment);
  if (problem) return { error: problem };
  return {
    drafts: rowsOf<OwnerDraftRow>(drafts).map((row) => ({
      id: String(row.id),
      slug: row.slug,
      title: row.title,
      status: effectiveStatus(row.status, row.closes_at, now, row.closed_at),
      createdHow: row.created_how,
      practice: row.is_practice === 1,
      players: row.player_count,
      createdAt: row.created_at,
      closesAt: row.closes_at,
      closedAt: row.closed_at,
    })),
    errors: rowsOf<ErrorRow>(errors).map((row) => ({
      id: String(row.id),
      route: row.route,
      code: row.code,
      detail: row.detail,
      draftId: idOrNull(row.draft_id),
      at: row.created_at,
    })),
  };
}

// ---------- small readers ----------

const isTokenText = (value: string | null): value is string => value !== null && TOKEN_PATTERN.test(value);
const idOrNull = (id: number | null) => (id === null ? null : String(id));
const minutesBefore = (now: Date, minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A flight that never fired, which close deletes with its entries. */
const neverFired = (status: FlightStatus) => status === 'open' || status === 'staged';

/** A pod as close leaves it (section 2, Closing): a running timer idle, with the time left at now (never below 0), endsAt null. */
function stopped(pod: PodRow, now: Date): PodRow {
  if (pod.timer_state !== 'running') return pod;
  const endsAt = pod.ends_at === null ? Number.NaN : Date.parse(pod.ends_at);
  return { ...pod, timer_state: 'idle', remaining_ms: Number.isFinite(endsAt) ? Math.max(0, endsAt - now.getTime()) : pod.remaining_ms, ends_at: null };
}

/** JSON text as stored, or null for NULL and for text that does not parse. */
function parsed(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** A stored JSON object, or null for NULL, text that does not parse, or a value that is not an object. */
function objectOf<T>(text: string | null): T | null {
  const value = parsed(text);
  return isObject(value) ? (value as unknown as T) : null;
}

/** A stored JSON list of ids, or null for NULL and anything that is not a list. Items that are not text are left out. */
function idListOrNull(text: string | null): string[] | null {
  const value = parsed(text);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : null;
}

const lockOf = (value: unknown): Lock | null =>
  isObject(value) && typeof value.playerId === 'string' && typeof value.cubeId === 'string' ? { playerId: value.playerId, cubeId: value.cubeId } : null;

/** Stored locks; anything unreadable reads as none. */
function locksOf(text: string | null): Lock[] {
  const value = parsed(text);
  return Array.isArray(value) ? value.map(lockOf).filter((lock) => lock !== null) : [];
}

/** An entry's ballot: null with no ranking, else the ranking and the avoid marks (none when NULL). */
const ballotOf = (entry: { ranking: string | null; avoid: string | null }): Ballot | null =>
  entry.ranking === null ? null : { ranking: idListOrNull(entry.ranking) ?? [], avoid: idListOrNull(entry.avoid) ?? [] };

const LINEUP_BY: readonly LineupBy[] = ['vote', 'tie', 'host', 'no-ballots'];
const lineupByOf = (value: string | null): LineupBy | null => LINEUP_BY.find((by) => by === value) ?? null;

/** A seat's private fields, every one null when hidden. */
function seatPrivate(seat: { rank: number | null; avoided: number | null; carry: number | null; reason: string | null }, hidden: boolean) {
  return {
    rank: hidden ? null : seat.rank,
    avoided: hidden || seat.avoided === null ? null : seat.avoided === 1,
    carry: hidden ? null : seat.carry,
    reason: hidden ? null : objectOf<SeatReason>(seat.reason),
  };
}

/**
 * A stored pod state. Only the server writes these, from the engine, so one that does not read is a server fault:
 * thrown, then logged and answered 503 by the route.
 */
function podStateOf(pod: PodRow): PodState {
  const state = objectOf<PodState>(pod.state);
  if (!state || !Array.isArray(state.players) || !Array.isArray(state.rounds)) throw new Error(`Pod ${pod.id} holds a state that does not read.`);
  return state;
}

const logEntry = (row: ActionRow): LogEntry => ({
  id: String(row.id),
  kind: row.kind,
  actor: row.actor,
  playerId: idOrNull(row.player_id),
  holdId: idOrNull(row.hold_id),
  hostId: idOrNull(row.host_id),
  flightId: idOrNull(row.flight_id),
  podId: idOrNull(row.pod_id),
  detail: objectOf<ActionDetail>(row.detail) ?? {},
  flag: row.flag,
  at: row.created_at,
});

/** Rows grouped by a numeric key, each group in row order. */
function groupBy<T>(rows: T[], key: (row: T) => number): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}
