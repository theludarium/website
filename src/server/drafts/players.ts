// Player actions for Cube drafts (join, reattach, release, rename, leave, ballot, report, drop) and the door lookup:
// each action's free checks, load, decision, guard lines and stamps, then the snapshot and the device cookie.
// Spec: docs/drafts/DATA-AND-API.md sections 3 (Identity and rights), 5, 7 (Routes, Player actions) and 8.
import { cleanDoorCode, isDoorKey } from '../../lib/drafts/codes.ts';
import {
  DRAFT_ERROR_STATUS,
  DRAFT_LIMITS,
  type DoorAnswer,
  type DraftErrorCode,
  type ErrorAnswer,
  type PlayerAction,
  type WriteAnswer,
} from '../../lib/drafts/shared.ts';
import { actionDetail, bodyHash, cleanBallot, cleanHandle, handleKey, readPlayerAction } from '../../lib/drafts/validate.ts';
import type { D1Statement } from '../where-we-play/env.ts';
import { sha256Hex } from '../where-we-play/http.ts';
import { check, comparedLine, DRAFT_BY_SLUG, heldLine, lines, readMarker, recountPlayers } from './db.ts';
import { playerPodAction, readPodState, reportFlag } from './engine-io.ts';
import type { DraftsD1, DraftsEnv, Tools } from './env.ts';
import { deviceCookie, isMissingTable, markerRefusal, type HostEnvironment, type Platform } from './http.ts';
import { FLOOD_RETRY_MS, giveBack, limitOf, reserve } from './limits.ts';
import { logError } from './log.ts';
import { podLoad, podStep } from './pods.ts';
import { readSnapshot } from './view.ts';
import {
  runWrite,
  type Actor,
  type Check,
  type Compared,
  type Decide,
  type DraftRow,
  type Scope,
  type Unique,
  type WriteRefusal,
} from './write.ts';

const ROUTE = 'POST /api/drafts/:slug';
const DOOR_ROUTE = 'POST /api/drafts/door';
const MINUTE_MS = 60_000;

// ---------- what the routes pass and get ----------

/** What the player route read from the request. */
export type PlayerRequest = {
  /** readCookie(request): the token of this browser's valid device cookie, or null. */
  cookie: string | null;
  /** hostEnvironment(request), held to the marker. */
  environment: HostEnvironment;
  /** subjectOf(request): the address typed door codes, joins by typed code and every reattach count under. */
  subject: string;
  /** platformOf(request), kept on a new hold so hosts can tell devices apart. */
  platform: Platform;
};

/** A player write answered 200: the fresh snapshot (with `repeated` or `notices` when so), and the Set-Cookie value or null. */
export type PlayerAnswer = { answer: WriteAnswer; cookie: string | null };

/** What the door route read from the request. */
export type DoorRequest = Pick<PlayerRequest, 'cookie' | 'environment' | 'subject'>;

type JoinBody = Extract<PlayerAction, { action: 'join' }>;
type ReattachBody = Extract<PlayerAction, { action: 'reattach' }>;
type BallotBody = Extract<PlayerAction, { action: 'ballot' }>;
type ReportBody = Extract<PlayerAction, { action: 'report' }>;
type DropBody = Extract<PlayerAction, { action: 'drop' }>;

/** The door a join or reattach came through: a typed code (cleaned) or a door key. */
type Door = { code: string } | { key: string };

/** This browser in this draft: its device hash (NO_DEVICE without a token) and its platform. */
type Device = { hash: string; platform: Platform };

/**
 * Whether the door code or key matched at some load, so a typed code's reservation is given back. Once true it stays
 * true: a rotation after that load does not make the code a failure (section 5, classify step 6: not counted again),
 * even when a moved held line makes the write decide again from a load that has the new code.
 */
type DoorSeen = { matched: boolean };

/** One player action ready for runWrite: its read set, its own load statements and its decision. */
type PlayerWrite = { compare?: Compared[]; load?: Record<string, D1Statement>; decide: Decide };

/** A browser with no valid cookie: a hash no hold has, so it loads no hold and hears 401 `not-joined`. */
const NO_DEVICE = '';

/** Which actions need a clean hold: a contested hold may still release and report (section 3). */
const CLEAN = { release: false, rename: true, leave: true, ballot: true, report: false, drop: true } as const;

// ---------- SQL, fixed in code ----------

/** The version this batch's bump made, as db.ts stamps with it: rows born in a write carry it. */
const NEW_VERSION = '(SELECT version FROM drafts WHERE id = ?1)';

/** Flight 1, which a new player enters while it is open or staged. */
const FLIGHT_ONE = `SELECT id, status FROM draft_flights WHERE number = 1 AND draft_id = ${DRAFT_BY_SLUG}`;
/** The player holding a handle key in the draft. */
const HANDLE_HOLDER = `SELECT id FROM draft_players WHERE handle_key = ?2 AND draft_id = ${DRAFT_BY_SLUG}`;
/** The device hash of the hold an earlier write with this action id made: a repeated join or reattach sets the cookie only for it. */
const MADE_HOLD = `SELECT h.device_hash FROM draft_actions a JOIN draft_holds h ON h.id = a.hold_id AND h.draft_id = a.draft_id
  WHERE a.action_key = ?2 AND a.draft_id = ${DRAFT_BY_SLUG}`;
/** The player to re-attach to, with the live holds on them. */
const TARGET = `SELECT p.id, p.locked,
    (SELECT COUNT(*) FROM draft_holds h WHERE h.draft_id = p.draft_id AND h.player_id = p.id AND h.released_at IS NULL) AS holds
  FROM draft_players p WHERE p.id = ?2 AND p.draft_id = ${DRAFT_BY_SLUG}`;
/** The player this browser's live hold holds (device hash ?2). */
const MY_PLAYER = `(SELECT player_id FROM draft_holds WHERE device_hash = ?2 AND released_at IS NULL AND draft_id = ${DRAFT_BY_SLUG})`;
/** A seat of that player in any flight. */
const MY_SEAT = `SELECT flight_id FROM draft_seats WHERE player_id = ${MY_PLAYER} AND draft_id = ${DRAFT_BY_SLUG} LIMIT 1`;
/** That player's entry in one flight (?3). */
const MY_ENTRY = `SELECT player_id FROM draft_entries WHERE flight_id = ?3 AND player_id = ${MY_PLAYER} AND draft_id = ${DRAFT_BY_SLUG}`;
/** One flight of the draft. */
const FLIGHT = `SELECT id, status FROM draft_flights WHERE id = ?2 AND draft_id = ${DRAFT_BY_SLUG}`;
/** The draft's Cube ids, at most DRAFT_LIMITS.cubes. */
const CUBE_IDS = `SELECT id FROM draft_cubes WHERE draft_id = ${DRAFT_BY_SLUG} ORDER BY id LIMIT ?2`;
/**
 * What a report's flag is decided from: the live holds of the players seated at pod ?3, then for each of them one
 * hold this browser ever had on them, if any (reportFlag asks only whether there is one, so a live hold that comes
 * twice changes nothing). A round's opponent always sits there, since players move between pods only before pairing.
 * Neither part walks a player's released holds: the live ones come by draft_holds_player, and at most one row per seated
 * player, live or released, by draft_holds_browser under LIMIT 1.
 */
const FLAG_HOLDS = `SELECT player_id, device_hash, contested, released_at FROM draft_holds
  WHERE released_at IS NULL
    AND player_id IN (SELECT player_id FROM draft_seats WHERE pod_id = ?3 AND draft_id = ${DRAFT_BY_SLUG})
    AND draft_id = ${DRAFT_BY_SLUG}
  UNION ALL
  SELECT h.player_id, h.device_hash, h.contested, h.released_at FROM draft_seats s
    JOIN draft_holds h ON h.id = (SELECT id FROM draft_holds WHERE draft_id = s.draft_id AND device_hash = ?2 AND player_id = s.player_id LIMIT 1)
  WHERE s.pod_id = ?3 AND s.draft_id = ${DRAFT_BY_SLUG}`;

/** A player who joined from their own browser, born at this write's version. */
const INSERT_PLAYER = `INSERT INTO draft_players (draft_id, handle, handle_key, added_by, priority, locked, changed_version, created_at, updated_at)
  VALUES (?1, ?2, ?3, 'self', 0, 0, ${NEW_VERSION}, ?4, ?4)`;
/** The new player's hold; the handle key finds the player the statement before made. */
const INSERT_JOIN_HOLD = `INSERT INTO draft_holds (draft_id, player_id, device_hash, how, contested, platform, created_at, seen_at)
  VALUES (?1, (SELECT id FROM draft_players WHERE draft_id = ?1 AND handle_key = ?3), ?2, 'join', 0, ?4, ?5, ?5)`;
/** The new player's entry in flight 1, with no ballot, born at this write's version. */
const INSERT_ENTRY = `INSERT INTO draft_entries (draft_id, flight_id, player_id, ranking, avoid, entered_by, changed_version, created_at, updated_at)
  VALUES (?1, ?2, (SELECT id FROM draft_players WHERE draft_id = ?1 AND handle_key = ?3), NULL, NULL, NULL, ${NEW_VERSION}, ?4, ?4)`;
/** A join's action row names the player and the hold it made, which did not exist when the guard ran. */
const JOIN_ROW = `UPDATE draft_actions
  SET player_id = (SELECT id FROM draft_players WHERE draft_id = ?1 AND handle_key = ?3),
      hold_id = (SELECT id FROM draft_holds WHERE draft_id = ?1 AND device_hash = ?4 AND released_at IS NULL)
  WHERE draft_id = ?1 AND action_key = ?2`;
/** A hold on an existing player, contested when that player has another live hold as it lands (section 3). */
const INSERT_REATTACH_HOLD = `INSERT INTO draft_holds (draft_id, player_id, device_hash, how, contested, platform, created_at, seen_at)
  VALUES (?1, ?2, ?3, 'reattach', EXISTS (SELECT 1 FROM draft_holds WHERE draft_id = ?1 AND player_id = ?2 AND released_at IS NULL), ?4, ?5, ?5)`;
/** A reattach's action row names the hold it made. */
const HOLD_ROW = `UPDATE draft_actions SET hold_id = (SELECT id FROM draft_holds WHERE draft_id = ?1 AND device_hash = ?3 AND released_at IS NULL)
  WHERE draft_id = ?1 AND action_key = ?2`;
/** This browser lets go of its hold; the row stays (section 2, Hold). */
const RELEASE = `UPDATE draft_holds SET released_at = ?3, released_by = 'self' WHERE id = ?2 AND draft_id = ?1 AND released_at IS NULL`;
/** When no clean live hold of the player is left, the oldest contested one turns clean; any others stay contested. */
const PROMOTE = `UPDATE draft_holds SET contested = 0
  WHERE id = (SELECT id FROM draft_holds WHERE draft_id = ?1 AND player_id = ?2 AND released_at IS NULL AND contested = 1 ORDER BY id LIMIT 1)
    AND draft_id = ?1
    AND NOT EXISTS (SELECT 1 FROM draft_holds WHERE draft_id = ?1 AND player_id = ?2 AND released_at IS NULL AND contested = 0)`;
const RENAME = 'UPDATE draft_players SET handle = ?3, handle_key = ?4, updated_at = ?5 WHERE id = ?2 AND draft_id = ?1';
/**
 * Before the delete takes the entries: each flight the player is entered in gets its input stamp, and a staged
 * proposal goes stale, as db.ts stamps one flight. One statement covers every flight.
 */
const STAMP_ENTERED = `UPDATE draft_flights
  SET changed_version = ${NEW_VERSION}, proposal_stale = CASE WHEN status = 'staged' THEN 1 ELSE proposal_stale END
  WHERE draft_id = ?1 AND id IN (SELECT flight_id FROM draft_entries WHERE draft_id = ?1 AND player_id = ?2)`;
/** Holds and entries go with the player (their foreign keys cascade); a seat would refuse it. */
const DELETE_PLAYER = 'DELETE FROM draft_players WHERE id = ?2 AND draft_id = ?1';
const SET_BALLOT = `UPDATE draft_entries SET ranking = ?4, avoid = ?5, entered_by = ?6, updated_at = ?7
  WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ?1`;

/** Classify step 7: the handle key's holder other than ?3 (NULL: anyone). */
const OTHER_HOLDER = 'SELECT id FROM draft_players WHERE draft_id = ?1 AND handle_key = ?2 AND id IS NOT ?3';
/** Classify step 7: this browser's live hold in the draft. */
const DEVICE_HOLD = 'SELECT id FROM draft_holds WHERE draft_id = ?1 AND device_hash = ?2 AND released_at IS NULL';

/** The draft a typed code or a door key leads to: live and not past its close, so a closed draft's door leads nowhere. */
const DOOR_BY_CODE = "SELECT slug, title, door_open FROM drafts WHERE door_code = ?1 AND status = 'live' AND closes_at > ?2";
const DOOR_BY_KEY = "SELECT slug, title, door_open FROM drafts WHERE door_key = ?1 AND status = 'live' AND closes_at > ?2";

// ---------- the player route ----------

/**
 * POST /api/drafts/:slug after the route's own checks. Free checks first (shape, body hash, handle), then for a
 * typed door code the reservation (section 3, Rate limits), then runWrite, then the give back once the code matched,
 * then the snapshot. A 409 carries the viewer's snapshot. Success sets the cookie again (join and reattach set it
 * from the body token when there is no valid cookie); a repeated join or reattach sets it only when the token hashes
 * to the hold the first write made. Never throws: a database error is logged and answered `unavailable`.
 */
export async function playerAction(
  db: DraftsD1,
  env: DraftsEnv,
  slug: string,
  body: Record<string, unknown>,
  request: PlayerRequest,
  tools: Tools,
): Promise<PlayerAnswer | ErrorAnswer> {
  const sent = readPlayerAction(body, { cookie: request.cookie !== null });
  if ('error' in sent) return sent;
  const hash = await bodyHash(body);
  if (hash === null) return { error: 'bad' };
  const handle = 'handle' in sent ? cleanHandle(sent.handle) : '';
  if (handle === null) return { error: 'name' };
  const door = doorOf(sent);
  // A valid cookie wins over the body's token, which only join and reattach carry (section 3, The device cookie).
  const token = request.cookie ?? bodyToken(sent);
  const secrets: unknown[] = [request.cookie, bodyToken(sent), body.code, body.key, door && 'code' in door ? door.code : null];
  let draftId: number | null = null;
  try {
    const device: Device = { hash: token === null ? NO_DEVICE : await sha256Hex(`drafts-device:${slug}:${token}`), platform: request.platform };
    const typed = door !== null && 'code' in door;
    const reservation = typed ? await reserve(db, env, 'door', request.subject, tools.now, request.environment) : null;
    if (reservation && 'error' in reservation) return reservation;
    const seen: DoorSeen = { matched: false };
    const job = writeOf(db, slug, sent, handle, device, seen);
    // `join` by address counts a join by typed code and every reattach, since each reattach that lands makes a hold row;
    // a join by door key counts under the join flood alone, so a room behind one address can still join by QR.
    const counted = typed || sent.action === 'reattach';
    const actor: Actor =
      sent.action === 'join' || sent.action === 'reattach'
        ? { as: 'device', deviceHash: device.hash, limit: counted ? await limitOf(env, 'join', request.subject, tools.now) : null }
        : { as: 'hold', deviceHash: device.hash, clean: CLEAN[sent.action] };
    const result = await runWrite(
      { db, env, tools, environment: request.environment, slug, actor, route: ROUTE, secrets },
      { kind: sent.action, actionId: sent.actionId, bodyHash: hash, mode: 'fresh', compare: job.compare, load: job.load },
      job.decide,
    );
    // A typed code that matched stays uncounted (only failures stay counted); a repeated write passed the door before.
    if (reservation && (seen.matched || (!('error' in result) && result.repeated))) await giveBack(db, reservation);
    if ('error' in result) return await withSnapshot(db, env, request.environment, slug, token, tools.now, result);
    draftId = result.draftId;
    const snapshot = await readSnapshot(db, env, request.environment, slug, { deviceToken: token, hostToken: null }, tools.now);
    if ('error' in snapshot) return snapshot;
    const answer: WriteAnswer = result.repeated ? { ...snapshot, repeated: true } : result.notices.length > 0 ? { ...snapshot, notices: result.notices } : snapshot;
    const madeHere = !result.repeated || door === null || result.loaded.rows.made?.[0]?.device_hash === device.hash;
    return { answer, cookie: token !== null && madeHere ? deviceCookie(token) : null };
  } catch (err) {
    if (isMissingTable(err)) {
      console.error(`Drafts: ${ROUTE} found no drafts tables; apply the drafts migration (docs/drafts/SETUP.md).`);
      return { error: 'not-set-up' };
    }
    await logError(db, ROUTE, err, draftId, tools.now, request.environment, secrets);
    return { error: 'unavailable' };
  }
}

/** The door a join or reattach names; null for every other action. The reader made sure of exactly one. */
function doorOf(sent: PlayerAction): Door | null {
  if (sent.action !== 'join' && sent.action !== 'reattach') return null;
  return sent.code !== undefined ? { code: sent.code } : { key: sent.key ?? '' };
}

/** The device token a join or reattach brought in its body, or null. */
const bodyToken = (sent: PlayerAction): string | null => (sent.action === 'join' || sent.action === 'reattach' ? (sent.deviceToken ?? null) : null);

function writeOf(db: DraftsD1, slug: string, sent: PlayerAction, handle: string, device: Device, seen: DoorSeen): PlayerWrite {
  switch (sent.action) {
    case 'join':
      return joinWrite(db, slug, sent, handle, device, seen);
    case 'reattach':
      return reattachWrite(db, slug, sent, device, seen);
    case 'release':
      return releaseWrite(db);
    case 'rename':
      return renameWrite(db, slug, handle);
    case 'leave':
      return leaveWrite(db, slug, device);
    case 'ballot':
      return ballotWrite(db, slug, sent, device);
    case 'report':
      return reportWrite(db, slug, sent, device);
    default:
      return dropWrite(db, slug, sent);
  }
}

// ---------- join and reattach ----------

/**
 * join: a new player with this handle and a live hold for this browser, entering flight 1 while it is open or staged
 * (section 3). Refusals in order: door 404, door-shut, this browser's hold (the same handle is a success with nothing
 * written, another player 409 `other-player`), name-taken with the holder's id, full. The guard holds the door, the
 * open door, the cap, the flood limit and flight 1's status as loaded.
 */
function joinWrite(db: DraftsD1, slug: string, sent: JoinBody, handle: string, device: Device, seen: DoorSeen): PlayerWrite {
  const door = doorOf(sent) ?? { key: '' };
  const key = handleKey(handle);
  return {
    load: {
      flight: db.prepare(FLIGHT_ONE).bind(slug),
      holder: db.prepare(HANDLE_HOLDER).bind(slug, key),
      made: db.prepare(MADE_HOLD).bind(slug, sent.actionId),
    },
    decide: (loaded) => {
      const { draft, now } = loaded;
      const shut = doorRefusal(draft, door, seen);
      if (shut) return shut;
      const holder = idText(loaded.rows.holder?.[0]?.id);
      if (loaded.hold) return holder === loaded.hold.playerId ? { nothing: true } : { error: 'other-player' };
      if (holder !== null) return { error: 'name-taken', playerId: holder };
      const cap = DRAFT_LIMITS.players[draft.createdHow];
      if (draft.playerCount >= cap) return { error: 'full' };
      const at = now.toISOString();
      const flight = loaded.rows.flight?.[0];
      const flightId = idText(flight?.id);
      const status = flight ? String(flight.status) : null;
      const enters = flightId !== null && (status === 'open' || status === 'staged');
      const statements = [db.prepare(INSERT_PLAYER).bind(draft.id, handle, key, at), db.prepare(INSERT_JOIN_HOLD).bind(draft.id, device.hash, key, device.platform, at)];
      if (enters) statements.push(db.prepare(INSERT_ENTRY).bind(draft.id, Number(flightId), key, at));
      statements.push(recountPlayers(db, draft.id), db.prepare(JOIN_ROW).bind(draft.id, sent.actionId, key, device.hash));
      const checks: Check[] = [
        ...doorChecks(door),
        check(lines.cap(cap), { error: 'full' }),
        check(lines.flood(minutesBefore(now, DRAFT_LIMITS.joinFlood.minutes)), { error: 'slow', retryAfterMs: FLOOD_RETRY_MS }),
      ];
      // Flight 1's status as loaded, held (section 5, The guard): a stage or fire landing after the load makes the join
      // decide again once (mode fresh), so no entry lands in a flight that fired; then 503 busy (section 7, join).
      if (flightId !== null && status !== null) checks.push(heldLine(comparedLine({ scope: 'flight-status', flightId }, status)));
      return {
        statements,
        checks,
        uniques: [holderUnique(db, draft.id, key, null), deviceUnique(db, draft.id, device.hash)],
        stamps: enters && flightId !== null ? [{ scope: 'flight', flightId, stale: true }] : [],
        newIds: ['playerId'],
        row: enters ? { flightId } : {},
      };
    },
  };
}

/**
 * reattach: a new live hold on an existing player (section 3). Refusals in order: door 404, door-shut, gone, this
 * browser's hold (the same player is a success with nothing written; another player 409 `other-player` unless
 * `switch`, which releases that hold in the same batch), player-locked, too-many-devices. The insert itself makes
 * the hold contested when the player has another live hold as it lands.
 */
function reattachWrite(db: DraftsD1, slug: string, sent: ReattachBody, device: Device, seen: DoorSeen): PlayerWrite {
  const door = doorOf(sent) ?? { key: '' };
  const playerId = sent.playerId;
  return {
    load: { target: db.prepare(TARGET).bind(slug, Number(playerId)), made: db.prepare(MADE_HOLD).bind(slug, sent.actionId) },
    decide: (loaded) => {
      const { draft, now, hold } = loaded;
      const shut = doorRefusal(draft, door, seen);
      if (shut) return shut;
      const target = loaded.rows.target?.[0];
      if (!target) return { error: 'gone' };
      if (hold && hold.playerId === playerId) return { nothing: true };
      if (hold && sent.switch !== true) return { error: 'other-player' };
      if (Number(target.locked) === 1) return { error: 'player-locked' };
      if (Number(target.holds) >= DRAFT_LIMITS.holdsPerPlayer) return { error: 'too-many-devices' };
      const at = now.toISOString();
      const statements: D1Statement[] = [];
      const stamps: Scope[] = [{ scope: 'player', playerId }];
      if (hold) {
        statements.push(db.prepare(RELEASE).bind(draft.id, Number(hold.id), at), db.prepare(PROMOTE).bind(draft.id, Number(hold.playerId)));
        stamps.push({ scope: 'player', playerId: hold.playerId });
      }
      statements.push(
        db.prepare(INSERT_REATTACH_HOLD).bind(draft.id, Number(playerId), device.hash, device.platform, at),
        db.prepare(HOLD_ROW).bind(draft.id, sent.actionId, device.hash),
      );
      return {
        statements,
        checks: [
          ...doorChecks(door),
          check(lines.playersExist([playerId]), { error: 'gone' }),
          check(lines.unlocked(playerId), { error: 'player-locked' }),
          check(lines.holdRoom(playerId), { error: 'too-many-devices' }),
        ],
        uniques: [deviceUnique(db, draft.id, device.hash)],
        stamps,
        detail: actionDetail(sent),
        row: { playerId },
      };
    },
  };
}

/** Records a match of the loaded door (a miss never clears an earlier match), then answers 404 `door` or 409 `door-shut`, or null to go on. */
function doorRefusal(draft: DraftRow, door: Door, seen: DoorSeen): WriteRefusal | null {
  const matched = 'code' in door ? draft.doorCode !== null && draft.doorCode === door.code : draft.doorKey !== null && draft.doorKey === door.key;
  if (!matched) return { error: 'door' };
  seen.matched = true;
  return draft.doorOpen ? null : { error: 'door-shut' };
}

/** The two door lines: the code or key still the draft's (404 `door`), then the door open (409 `door-shut`). */
function doorChecks(door: Door): Check[] {
  return [check('code' in door ? lines.doorCode(door.code) : lines.doorKey(door.key), { error: 'door' }), check(lines.doorOpen(), { error: 'door-shut' })];
}

// ---------- the actions of a live hold ----------

/** release: this browser lets go of its hold; the oldest contested hold of the player turns clean when no clean one is left. */
function releaseWrite(db: DraftsD1): PlayerWrite {
  return {
    decide: (loaded) => {
      const hold = loaded.hold;
      if (!hold) return { error: 'not-joined' };
      return {
        statements: [db.prepare(RELEASE).bind(loaded.draft.id, Number(hold.id), loaded.now.toISOString()), db.prepare(PROMOTE).bind(loaded.draft.id, Number(hold.playerId))],
        stamps: [{ scope: 'player', playerId: hold.playerId }],
      };
    },
  };
}

/** rename: a new handle for the held player; another player holding its key is 409 `name-taken` with their id. */
function renameWrite(db: DraftsD1, slug: string, handle: string): PlayerWrite {
  const key = handleKey(handle);
  return {
    load: { holder: db.prepare(HANDLE_HOLDER).bind(slug, key) },
    decide: (loaded) => {
      const hold = loaded.hold;
      if (!hold) return { error: 'not-joined' };
      const holder = idText(loaded.rows.holder?.[0]?.id);
      if (holder !== null && holder !== hold.playerId) return { error: 'name-taken', playerId: holder };
      return {
        statements: [db.prepare(RENAME).bind(loaded.draft.id, Number(hold.playerId), handle, key, loaded.now.toISOString())],
        uniques: [holderUnique(db, loaded.draft.id, key, hold.playerId)],
        stamps: [{ scope: 'player', playerId: hold.playerId }],
      };
    },
  };
}

/** leave: the held player goes, with their holds and entries; a seat in any flight is 409 `seated`. */
function leaveWrite(db: DraftsD1, slug: string, device: Device): PlayerWrite {
  return {
    load: { seat: db.prepare(MY_SEAT).bind(slug, device.hash) },
    decide: (loaded) => {
      const hold = loaded.hold;
      if (!hold) return { error: 'not-joined' };
      if ((loaded.rows.seat ?? []).length > 0) return { error: 'seated' };
      const id = Number(hold.playerId);
      return {
        statements: [db.prepare(STAMP_ENTERED).bind(loaded.draft.id, id), db.prepare(DELETE_PLAYER).bind(loaded.draft.id, id), recountPlayers(db, loaded.draft.id)],
        checks: [check(lines.unseated([hold.playerId]), { error: 'seated' })],
      };
    },
  };
}

/**
 * ballot: the held player's ranking and avoid marks in a flight that is open or staged, stored as cleanBallot leaves
 * them (ids not in the draft and repeats dropped, nothing else); `ranking: null` withdraws the ballot, marks and all.
 */
function ballotWrite(db: DraftsD1, slug: string, sent: BallotBody, device: Device): PlayerWrite {
  const flightId = sent.flightId;
  return {
    load: {
      flight: db.prepare(FLIGHT).bind(slug, Number(flightId)),
      entry: db.prepare(MY_ENTRY).bind(slug, device.hash, Number(flightId)),
      cubes: db.prepare(CUBE_IDS).bind(slug, DRAFT_LIMITS.cubes),
    },
    decide: (loaded) => {
      const hold = loaded.hold;
      if (!hold) return { error: 'not-joined' };
      const flight = loaded.rows.flight?.[0];
      if (!flight) return { error: 'gone' };
      if (flight.status !== 'open' && flight.status !== 'staged') return { error: 'fired' };
      if ((loaded.rows.entry ?? []).length === 0) return { error: 'not-entered' };
      const ballot = cleanBallot({ ranking: sent.ranking, avoid: sent.avoid }, (loaded.rows.cubes ?? []).map((row) => String(row.id)));
      if (ballot !== null && 'error' in ballot) return ballot;
      const statement = db
        .prepare(SET_BALLOT)
        .bind(
          loaded.draft.id,
          Number(flightId),
          Number(hold.playerId),
          ballot ? JSON.stringify(ballot.ranking) : null,
          ballot ? JSON.stringify(ballot.avoid) : null,
          ballot ? 'player' : null,
          loaded.now.toISOString(),
        );
      return {
        statements: [statement],
        checks: [check(lines.flightStatus(flightId, ['open', 'staged']), { error: 'fired' }), check(lines.entryExists(flightId, hold.playerId), { error: 'not-entered' })],
        stamps: [
          { scope: 'entry', flightId, playerId: hold.playerId },
          { scope: 'flight', flightId, stale: true },
        ],
        detail: actionDetail(sent),
        row: { flightId },
      };
    },
  };
}

/** report: the engine's report as this player, through the shared pod step, flagged from the holds read at load. */
function reportWrite(db: DraftsD1, slug: string, sent: ReportBody, device: Device): PlayerWrite {
  return {
    compare: [{ scope: 'pod', podId: sent.podId }],
    load: { pod: podLoad(db, slug, sent.podId), holds: db.prepare(FLAG_HOLDS).bind(slug, device.hash, Number(sent.podId)) },
    decide: (loaded) => {
      const hold = loaded.hold;
      if (!hold) return { error: 'not-joined' };
      const pod = loaded.rows.pod?.[0];
      if (!pod || loaded.compared[0] === null) return { error: 'gone' };
      const action = playerPodAction(sent, hold.playerId);
      if (!action) return { error: 'bad' };
      const flag = reportFlag(readPodState(pod.state), sent.round, hold.playerId, { contested: hold.contested, deviceHash: device.hash }, loaded.rows.holds ?? []);
      return podStep(db, loaded, pod, action, { detail: actionDetail(sent), flag });
    },
  };
}

/** drop: the engine's drop as this player, through the shared pod step. */
function dropWrite(db: DraftsD1, slug: string, sent: DropBody): PlayerWrite {
  return {
    compare: [{ scope: 'pod', podId: sent.podId }],
    load: { pod: podLoad(db, slug, sent.podId) },
    decide: (loaded) => {
      const hold = loaded.hold;
      if (!hold) return { error: 'not-joined' };
      const pod = loaded.rows.pod?.[0];
      if (!pod || loaded.compared[0] === null) return { error: 'gone' };
      const action = playerPodAction(sent, hold.playerId);
      if (!action) return { error: 'bad' };
      return podStep(db, loaded, pod, action, { detail: actionDetail(sent) });
    },
  };
}

// ---------- the door route ----------

/**
 * POST /api/drafts/door after the route's own checks: the draft a typed code or a door key leads to. Exactly one of
 * `code` (cleaned) and `key`, else 400 `bad`, never counted. A typed code is reserved first (429 `slow` or
 * `door-paused` past a limit) and given back when it matched; a key is never counted. No live draft is 404 `door`;
 * a shut door is 409 `door-shut` with the viewer's snapshot. Never throws.
 */
export async function doorLookup(db: DraftsD1, env: DraftsEnv, body: Record<string, unknown>, request: DoorRequest, tools: Tools): Promise<DoorAnswer | ErrorAnswer> {
  const door = readDoor(body);
  if (!door) return { error: 'bad' };
  const secrets: unknown[] = [request.cookie, body.code, body.key, 'code' in door ? door.code : null];
  try {
    const reservation = 'code' in door ? await reserve(db, env, 'door', request.subject, tools.now, request.environment) : null;
    if (reservation && 'error' in reservation) return reservation;
    const lookup = 'code' in door ? db.prepare(DOOR_BY_CODE).bind(door.code, tools.now.toISOString()) : db.prepare(DOOR_BY_KEY).bind(door.key, tools.now.toISOString());
    const [marker, found] = await db.batch([readMarker(db), lookup]);
    const problem = markerRefusal(marker?.results[0]?.value, request.environment);
    if (problem) return { error: problem };
    const row = found?.results[0];
    // A typed code that matches no live draft stays counted; a key that matches nothing was never counted.
    if (!row) return { error: 'door' };
    if (reservation) await giveBack(db, reservation);
    const slug = String(row.slug);
    if (Number(row.door_open) !== 1) return await withSnapshot(db, env, request.environment, slug, request.cookie, tools.now, { error: 'door-shut' });
    return { slug, title: String(row.title) };
  } catch (err) {
    if (isMissingTable(err)) {
      console.error(`Drafts: ${DOOR_ROUTE} found no drafts tables; apply the drafts migration (docs/drafts/SETUP.md).`);
      return { error: 'not-set-up' };
    }
    await logError(db, DOOR_ROUTE, err, null, tools.now, request.environment, secrets);
    return { error: 'unavailable' };
  }
}

/** A DoorBody: exactly one of a typed code (answered cleaned) and a door key, or null (400 `bad`). Unknown fields are ignored. */
function readDoor(body: Record<string, unknown>): Door | null {
  const code = Object.hasOwn(body, 'code') ? body.code : undefined;
  const key = Object.hasOwn(body, 'key') ? body.key : undefined;
  if ((code === undefined) === (key === undefined)) return null;
  if (code !== undefined) {
    const cleaned = cleanDoorCode(code);
    return cleaned === null ? null : { code: cleaned };
  }
  return isDoorKey(key) ? { key } : null;
}

// ---------- small helpers ----------

/** A 409 carries the viewer's fresh snapshot (section 7); any other refusal, or one whose snapshot does not read, goes as it is. */
async function withSnapshot(
  db: DraftsD1,
  env: DraftsEnv,
  environment: HostEnvironment,
  slug: string,
  deviceToken: string | null,
  now: Date,
  refusal: WriteRefusal,
): Promise<ErrorAnswer> {
  if (!isConflict(refusal)) return refusal;
  const snapshot = await readSnapshot(db, env, environment, slug, { deviceToken, hostToken: null }, now);
  return 'error' in snapshot ? refusal : { ...refusal, snapshot };
}

/** A refusal answered 409: an engine code, a code DRAFT_ERROR_STATUS does not hold, or one it gives 409 (as http.ts refuses). */
const isConflict = (refusal: WriteRefusal) =>
  refusal.from !== undefined || !Object.hasOwn(DRAFT_ERROR_STATUS, refusal.error) || DRAFT_ERROR_STATUS[refusal.error as DraftErrorCode] === 409;

/** Classify step 7: the handle key held by a player other than `self` is 409 `name-taken` with their id. */
function holderUnique(db: DraftsD1, draftId: number, key: string, self: string | null): Unique {
  return {
    read: db.prepare(OTHER_HOLDER).bind(draftId, key, self === null ? null : Number(self)),
    found: (row) => ({ error: 'name-taken', playerId: String(row.id) }),
  };
}

/** Classify step 7: this browser already holding a live hold in the draft is 409 `other-player`. */
function deviceUnique(db: DraftsD1, draftId: number, deviceHash: string): Unique {
  return { read: db.prepare(DEVICE_HOLD).bind(draftId, deviceHash), found: () => ({ error: 'other-player' }) };
}

const idText = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

const minutesBefore = (now: Date, minutes: number) => new Date(now.getTime() - minutes * MINUTE_MS).toISOString();
