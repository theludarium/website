// Host actions for Cube drafts: the one switch every host action goes through (a live link in X-Drafts-Host, or rescue,
// which comes with no header), the draft and player actions, and rescue. Flight and pod actions live in staging.ts and pods.ts.
// Spec: docs/drafts/DATA-AND-API.md sections 3 (Host links, Rescue, Who may do what), 5 (Modes) and 7 (Host actions).
import { newDoorCode, newDoorKey } from '../../lib/drafts/codes.ts';
import { DRAFT_ERROR_STATUS, DRAFT_LIMITS, type ActionDetail, type DraftErrorCode, type ErrorAnswer, type HostAction, type WriteAnswer } from '../../lib/drafts/shared.ts';
import { actionDetail, bodyHash, cleanBallot, cleanHandle, cleanText, handleKey, readHostAction, readRescue } from '../../lib/drafts/validate.ts';
import type { D1, D1Statement } from '../where-we-play/env.ts';
import { sameSecret, sha256Hex } from '../where-we-play/http.ts';
import { closePlan } from './cleanup.ts';
import { DRAFT_BY_SLUG, check, closeCapOf, comparedLine, heldLine, lines, recountPlayers } from './db.ts';
import { readProposal } from './engine-io.ts';
import type { DraftsD1, DraftsEnv, Tools } from './env.ts';
import type { HostEnvironment } from './http.ts';
import { giveBack, reserve } from './limits.ts';
import { podHandlers, type PodKind } from './pods.ts';
import { dispatch, flightHandlers, type FlightKind, type HostHandler, type HostHandlers, type HostKind } from './staging.ts';
import { readSnapshot, type Viewer } from './view.ts';
import { runWrite, type Check, type Plan, type Scope, type WriteContext, type WriteRefusal, type WriteResult } from './write.ts';

// ---------- what the route passes ----------

/** What the route reads from the request for a host action or a rescue. */
export type HostRequest = {
  /** readCookie(request): a valid device cookie's token, or null. The answer's `me` comes from it. */
  cookie: string | null;
  /** request.headers.has(HOST_HEADER): a host claim, even when its value could not be a token. */
  hostSent: boolean;
  /** readHostToken(request): the header's token, or null when there is none or it is not shaped like one. */
  hostToken: string | null;
  /** hostEnvironment(request). */
  environment: HostEnvironment;
  /** subjectOf(request): the address a rescue's host key and door code tries count under. */
  subject: string;
};

const ROUTE = 'POST /api/drafts/:slug/host';
const DEFAULT_TITLE = 'Cube draft';
/** Only the link made at create may do these (section 3, Host links). */
const HOST_ROLE: readonly HostKind[] = ['revoke', 'close', 'delete'];
const DRAFT_STAMP: Scope = { scope: 'draft' };

type Row = Record<string, unknown>;

// ---------- SQL, fixed in code ----------

/** Loads take the slug as ?1 and find the draft by it; a plan's statements take the draft id as ?1. */
const D = DRAFT_BY_SLUG;
/** The version this batch's bump made, as db.ts stamps with it: a row born in the batch takes it. */
const NEW_VERSION = '(SELECT version FROM drafts WHERE id = ?1)';
const inIds = (p: string) => `SELECT CAST(value AS INTEGER) FROM json_each(${p})`;

const SQL = {
  flight: `SELECT id, status FROM draft_flights WHERE draft_id = ${D} AND number = 1`,
  flightUse: `SELECT id, status, changed_version, proposal_version, lineup, locks, featured, proposal FROM draft_flights WHERE draft_id = ${D} AND number = 1`,
  flightById: `SELECT id, status FROM draft_flights WHERE id = ?2 AND draft_id = ${D}`,
  cubes: `SELECT id, cube_id, cube_name FROM draft_cubes WHERE draft_id = ${D} ORDER BY id`,
  cube: `SELECT id, EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ${D} AND draft_cube_id = ?2) AS at_pod FROM draft_cubes WHERE id = ?2 AND draft_id = ${D}`,
  links: `SELECT id, made_by, revoked_at FROM draft_hosts WHERE draft_id = ${D} ORDER BY id LIMIT ?2`,
  holder: `SELECT id FROM draft_players WHERE draft_id = ${D} AND handle_key = ?2`,
  player: `SELECT handle, locked FROM draft_players WHERE id = ?2 AND draft_id = ${D}`,
  playerIn: `SELECT id FROM draft_players WHERE id = ?2 AND draft_id = ${D}`,
  players: `SELECT id FROM draft_players WHERE draft_id = ${D} AND id IN (${inIds('?2')})`,
  seated: `SELECT DISTINCT player_id FROM draft_seats WHERE draft_id = ${D} AND player_id IN (${inIds('?2')})`,
  hold: `SELECT h.player_id, h.contested, h.released_at, p.changed_version
    FROM draft_holds h JOIN draft_players p ON p.id = h.player_id AND p.draft_id = h.draft_id WHERE h.id = ?2 AND h.draft_id = ${D}`,
  entry: `SELECT ranking, avoid, entered_by FROM draft_entries WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ${D}`,
  fired: `SELECT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ${D}) AS fired`,

  settings: `UPDATE drafts SET title = COALESCE(?2, title), round_minutes = COALESCE(?3, round_minutes),
      closes_at = CASE WHEN ?4 IS NULL THEN closes_at ELSE max(closes_at, ?4) END
    WHERE id = ?1`,
  doorOpen: 'UPDATE drafts SET door_open = ?2 WHERE id = ?1',
  rotate: 'UPDATE drafts SET door_code = ?2, door_key = ?3 WHERE id = ?1',
  doorClash: 'SELECT id FROM drafts WHERE (door_code = ?1 OR door_key = ?2) AND id <> ?3 LIMIT 1',
  // An empty label takes "Co-host N", N counted inside the batch so two links made at once still read in order.
  newLink: `INSERT INTO draft_hosts (draft_id, role, token_hash, label, how, made_by, created_at)
    VALUES (?1, 'cohost', ?2,
      CASE WHEN ?3 <> '' THEN ?3 ELSE 'Co-host ' || ((SELECT COUNT(*) FROM draft_hosts WHERE draft_id = ?1 AND role = 'cohost') + 1) END,
      ?4, ?5, ?6)`,
  tokenUsed: 'SELECT id FROM draft_hosts WHERE token_hash = ?1',
  revoke: `UPDATE draft_hosts SET revoked_at = ?2 WHERE draft_id = ?1 AND revoked_at IS NULL AND id IN (${inIds('?3')})`,
  deleteDraft: 'DELETE FROM drafts WHERE id = ?1',
  newCube: 'INSERT INTO draft_cubes (draft_id, cube_id, cube_name, cube_owner, created_at) VALUES (?1, ?2, ?3, ?4, ?5)',
  cubeTwice: 'SELECT id FROM draft_cubes WHERE draft_id = ?1 AND cube_id = ?2',
  deleteCube: 'DELETE FROM draft_cubes WHERE id = ?2 AND draft_id = ?1',
  newPlayer: `INSERT INTO draft_players (draft_id, handle, handle_key, added_by, priority, locked, changed_version, created_at, updated_at)
    VALUES (?1, ?2, ?3, 'host', 0, 0, ${NEW_VERSION}, ?4, ?4)`,
  newEntry: `INSERT INTO draft_entries (draft_id, flight_id, player_id, ranking, avoid, entered_by, changed_version, created_at, updated_at)
    VALUES (?1, ?2, (SELECT id FROM draft_players WHERE draft_id = ?1 AND handle_key = ?3), NULL, NULL, NULL, ${NEW_VERSION}, ?4, ?4)`,
  /** Who holds a handle key, other than player ?3 (NULL: anyone). */
  handleTaken: 'SELECT id FROM draft_players WHERE draft_id = ?1 AND handle_key = ?2 AND id IS NOT ?3',
  rename: 'UPDATE draft_players SET handle = ?3, handle_key = ?4, updated_at = ?5 WHERE id = ?2 AND draft_id = ?1',
  // Run before the delete: every flight that holds an entry of a player going takes the new version, stale when staged.
  stampEntered: `UPDATE draft_flights
    SET changed_version = ${NEW_VERSION}, proposal_stale = CASE WHEN status = 'staged' THEN 1 ELSE proposal_stale END
    WHERE draft_id = ?1 AND id IN (SELECT flight_id FROM draft_entries WHERE draft_id = ?1 AND player_id IN (${inIds('?2')}))`,
  deletePlayers: `DELETE FROM draft_players WHERE draft_id = ?1 AND id IN (${inIds('?2')})`,
  release: "UPDATE draft_holds SET released_at = ?3, released_by = 'host' WHERE id = ?2 AND draft_id = ?1 AND released_at IS NULL",
  lock: 'UPDATE draft_players SET locked = ?3, updated_at = ?4 WHERE id = ?2 AND draft_id = ?1',
  // The oldest contested live hold of player ?2 turns clean once no clean live hold of theirs is left (section 3).
  // Oldest is the lowest id, the first to land, as players.ts PROMOTE picks it for release and switch and as host
  // views list holds; created_at is when a request started, which two racing re-attaches can hold in the other order.
  turnClean: `UPDATE draft_holds SET contested = 0
    WHERE id = (SELECT id FROM draft_holds WHERE draft_id = ?1 AND player_id = ?2 AND released_at IS NULL AND contested = 1 ORDER BY id LIMIT 1)
      AND draft_id = ?1
      AND NOT EXISTS (SELECT 1 FROM draft_holds WHERE draft_id = ?1 AND player_id = ?2 AND released_at IS NULL AND contested = 0)`,
  confirm: 'UPDATE draft_holds SET contested = 0 WHERE id = ?2 AND draft_id = ?1 AND released_at IS NULL',
  ballot: 'UPDATE draft_entries SET ranking = ?4, avoid = ?5, entered_by = ?6, updated_at = ?7 WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ?1',
} as const;

/** Section 10: an approved Cube Library row, read from the site database. */
const LIBRARY = "SELECT id, name, owner FROM cubes WHERE status = 'approved' AND id = ?1";

// ---------- small helpers ----------

/** A load statement: the slug as ?1, then `values`. */
const loadOf = (ctx: WriteContext, sql: string, ...values: unknown[]): D1Statement => ctx.db.prepare(sql).bind(ctx.slug, ...values);

const isOpen = (flight: Row | undefined): flight is Row => flight !== undefined && (flight.status === 'open' || flight.status === 'staged');

/** A flight's input stamp that turns a staged proposal stale: who or what it seats changed. */
const inputStamp = (flight: Row): Scope => ({ scope: 'flight', flightId: String(flight.id), stale: true });

/**
 * An open or staged flight's status held to its loaded value (section 5, The guard): a stage or fire landing first
 * makes the action, mode fresh, decide again once, so no entry or stamp lands on a flight that fired.
 */
const statusHeld = (flight: Row): Check => heldLine(comparedLine({ scope: 'flight-status', flightId: String(flight.id) }, String(flight.status)));

/**
 * A stamp the decision read whose id the body does not carry, so it cannot be in the read set: above `seen` it is
 * 409 stale at once, as a compared stamp would be; else a held line holds it to the value loaded (409 stale in mode seen).
 */
function heldStamp(scope: Scope, loaded: unknown, seen: number): Check | WriteRefusal {
  const stamp = Number(loaded);
  return stamp > seen ? { error: 'stale' } : heldLine(comparedLine(scope, stamp));
}

/** Stored JSON text, read; null for NULL and for text that does not parse. */
function jsonOf(text: unknown): unknown {
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Whether a flight's lineup, locks, featured seat or proposed seating names the Cube (section 7, remove-cube). */
function namesCube(flight: Row, cubeId: string): boolean {
  const named = (item: unknown) => item === cubeId || (typeof item === 'object' && item !== null && (item as Row).cubeId === cubeId);
  const tables = readProposal(flight.proposal)?.seating.tables ?? [];
  const lists = [jsonOf(flight.lineup), jsonOf(flight.locks), [jsonOf(flight.featured)], tables];
  return lists.some((list) => Array.isArray(list) && list.slice(0, DRAFT_LIMITS.arrayItems).some(named));
}

/** A Cube Library row, or `cube` for an id that is not an approved Cube; no site database is 503 not-set-up. */
async function libraryCube(siteDb: D1 | undefined, libraryId: string): Promise<{ id: number; name: string; owner: string } | WriteRefusal> {
  if (!siteDb) {
    console.error(`Drafts: ${ROUTE} needs the DB binding to add a Library Cube (docs/drafts/SETUP.md).`);
    return { error: 'not-set-up' };
  }
  const row = await siteDb.prepare(LIBRARY).bind(Number(libraryId)).first<Row>();
  return row ? { id: Number(row.id), name: String(row.name), owner: String(row.owner ?? '') } : { error: 'cube' };
}

/** A new co-host link, made by `cohost` or `rescue`: room for it (409 links), a token used nowhere (400 bad), the draft stamp. */
function linkPlan(ctx: WriteContext, draftId: number, link: { tokenHash: string; label: string; how: 'cohost' | 'rescue'; madeBy: string | null }, now: Date, detail: ActionDetail): Plan {
  const madeBy = link.madeBy === null ? null : Number(link.madeBy);
  return {
    statements: [ctx.db.prepare(SQL.newLink).bind(draftId, link.tokenHash, link.label, link.how, madeBy, now.toISOString())],
    checks: [check(lines.linkRoom(), { error: 'links' })],
    uniques: [{ read: ctx.db.prepare(SQL.tokenUsed).bind(link.tokenHash), found: () => ({ error: 'bad' }) }],
    stamps: [DRAFT_STAMP],
    newIds: ['hostId'],
    detail,
  };
}

// ---------- draft actions (section 7, Draft and players) ----------

/** Title, round length and a later close. The close only moves later: past now and the current close, at most 72 hours after creation. */
const settings: HostHandler<'settings'> = (body, ctx) => {
  const title = body.title === undefined ? null : cleanText(body.title, DRAFT_LIMITS.title);
  if (body.title !== undefined && title === null) return { error: 'title' };
  const minutes = body.roundMinutes ?? null;
  if (minutes !== null && (minutes < DRAFT_LIMITS.roundMinutes.min || minutes > DRAFT_LIMITS.roundMinutes.max)) return { error: 'minutes' };
  return {
    mode: 'seen',
    compare: [DRAFT_STAMP],
    decide: ({ draft, now }) => {
      const closes = body.closesAt ?? null;
      if (closes !== null) {
        const at = Date.parse(closes);
        const cap = Date.parse(closeCapOf(draft.createdAt) ?? '');
        if (!(at > now.getTime() && at > Date.parse(draft.closesAt) && at <= cap)) return { error: 'closes' };
      }
      const named = title === null ? null : title || DEFAULT_TITLE;
      const fields: string[] = [];
      if (named !== null && named !== draft.title) fields.push('title');
      if (minutes !== null && minutes !== draft.roundMinutes) fields.push('roundMinutes');
      if (closes !== null) fields.push('closesAt');
      if (fields.length === 0) return { nothing: true };
      // The bump may already have slid closes_at later than the close sent; max() keeps the later one.
      const sets = [fields.includes('title') ? named : null, fields.includes('roundMinutes') ? minutes : null, closes];
      return { statements: [ctx.db.prepare(SQL.settings).bind(draft.id, ...sets)], stamps: [DRAFT_STAMP], detail: actionDetail(body, { fields }) };
    },
  };
};

/** Rotate draws a new code and key (drawn again on a clash, up to 5 times); shut and open set door_open. */
const door: HostHandler<'door'> = (body, ctx) => ({
  mode: 'seen',
  compare: [DRAFT_STAMP],
  decide: ({ draft }) => {
    const detail = actionDetail(body);
    if (body.op !== 'rotate') {
      const open = body.op === 'open';
      if (draft.doorOpen === open) return { nothing: true };
      return { statements: [ctx.db.prepare(SQL.doorOpen).bind(draft.id, open ? 1 : 0)], stamps: [DRAFT_STAMP], detail };
    }
    // Fresh values on every pass: runWrite decides again after a clash.
    const code = newDoorCode(ctx.tools.random);
    const key = newDoorKey(ctx.tools.random);
    return {
      statements: [ctx.db.prepare(SQL.rotate).bind(draft.id, code, key)],
      uniques: [{ read: ctx.db.prepare(SQL.doorClash).bind(code, key, draft.id), found: () => 'retry' }],
      stamps: [DRAFT_STAMP],
      detail,
    };
  },
});

/** A co-host link made from the browser's token, labelled or numbered, `made_by` the acting link. */
const cohost: HostHandler<'cohost'> = (body, ctx) => {
  const label = cleanText(body.label ?? '', DRAFT_LIMITS.label);
  if (label === null) return { error: 'label' };
  return {
    mode: 'fresh',
    decide: async ({ draft, host, now }) => {
      const tokenHash = await sha256Hex(`drafts-host:${body.token}`);
      return linkPlan(ctx, draft.id, { tokenHash, label, how: 'cohost', madeBy: host?.id ?? null }, now, actionDetail(body));
    },
  };
};

/** Revokes a link and every link it made, and theirs (a walk over at most 20 links), in one statement. */
const revoke: HostHandler<'revoke'> = (body, ctx) => ({
  mode: 'seen',
  compare: [DRAFT_STAMP],
  load: { links: loadOf(ctx, SQL.links, DRAFT_LIMITS.linksEver) },
  decide: ({ draft, host, rows, now }) => {
    const links = rows.links.slice(0, DRAFT_LIMITS.linksEver).map((row) => ({
      id: String(row.id),
      madeBy: row.made_by === null || row.made_by === undefined ? null : String(row.made_by),
      live: row.revoked_at === null || row.revoked_at === undefined,
    }));
    if (!links.some((link) => link.id === body.hostId)) return { error: 'gone' };
    const reached = [body.hostId];
    // Each id enters once, so the walk visits at most every link loaded.
    for (let i = 0; i < reached.length && i < DRAFT_LIMITS.linksEver; i += 1) {
      for (const link of links) if (link.madeBy === reached[i] && !reached.includes(link.id)) reached.push(link.id);
    }
    if (host !== null && reached.includes(host.id)) return { error: 'own-link' };
    const hostIds = links.filter((link) => link.live && reached.includes(link.id)).map((link) => link.id);
    if (hostIds.length === 0) return { nothing: true };
    return {
      statements: [ctx.db.prepare(SQL.revoke).bind(draft.id, now.toISOString(), JSON.stringify(hostIds))],
      stamps: [DRAFT_STAMP],
      detail: actionDetail(body, { hostIds }),
    };
  },
});

/** The close steps (section 2), with the bump's slide off. */
const close: HostHandler<'close'> = (body, ctx) => ({
  mode: 'whole',
  decide: ({ draft, now }) => ({ ...closePlan(ctx.db, draft.id, now), detail: actionDetail(body) }),
});

/** Deletes a draft no flight of which has fired; everything in it goes with it. */
const remove: HostHandler<'delete'> = (body, ctx) => ({
  mode: 'whole',
  load: { fired: loadOf(ctx, SQL.fired) },
  decide: ({ draft, rows }) => {
    if (Number(rows.fired[0]?.fired) === 1) return { error: 'fired' };
    return { statements: [ctx.db.prepare(SQL.deleteDraft).bind(draft.id)], checks: [check(lines.noPods(), { error: 'fired' })], detail: actionDetail(body) };
  },
});

/**
 * A Cube from the Library by id, or one by name, while flight 1 is open or staged (409 fired after it fires). A name
 * may not fold to another Cube's name; a Library Cube may not fold to an unlisted one's (two Library Cubes may share
 * a name, as at create). Flight 1's input stamp, and its status held to the one loaded.
 */
const addCube: HostHandler<'add-cube'> = (body, ctx) => {
  const name = body.name === undefined ? null : cleanText(body.name, DRAFT_LIMITS.cubeName);
  if (body.name !== undefined && !name) return { error: 'cube-name' };
  return {
    mode: 'fresh',
    load: { cubes: loadOf(ctx, SQL.cubes), flight: loadOf(ctx, SQL.flight) },
    decide: async ({ draft, rows, now }) => {
      const flight = rows.flight[0];
      if (!isOpen(flight)) return { error: 'fired' };
      const cubes = rows.cubes.slice(0, DRAFT_LIMITS.cubes + 1);
      if (cubes.length >= DRAFT_LIMITS.cubes) return { error: 'cubes' };
      let cube = { id: null as number | null, name: name ?? '', owner: '' };
      if (body.libraryId !== undefined) {
        if (cubes.some((row) => String(row.cube_id) === body.libraryId)) return { error: 'cube-twice' };
        const listed = await libraryCube(ctx.env.DB, body.libraryId);
        if ('error' in listed) return listed;
        cube = listed;
      }
      const key = handleKey(cube.name);
      if (cubes.some((row) => (cube.id === null || row.cube_id === null) && handleKey(String(row.cube_name)) === key)) return { error: 'cube-name' };
      return {
        statements: [ctx.db.prepare(SQL.newCube).bind(draft.id, cube.id, cube.name, cube.owner, now.toISOString())],
        checks: [check(lines.cubeRoom(), { error: 'cubes' }), statusHeld(flight)],
        uniques: cube.id === null ? [] : [{ read: ctx.db.prepare(SQL.cubeTwice).bind(draft.id, cube.id), found: () => ({ error: 'cube-twice' }) }],
        stamps: [DRAFT_STAMP, inputStamp(flight)],
        newIds: ['cubeId'],
        detail: actionDetail(body),
      };
    },
  };
};

/**
 * Deletes a Cube at no pod and named by none of flight 1's overrides or proposed seating (409 in-use), while flight 1
 * is open or staged (409 fired: the offer is frozen at fire, as for add-cube). The decision reads flight 1's input and
 * proposal, so both are held to what the host saw, and a fire landing after the load moves both (409 stale); the
 * Cubes are part of the input, so the flight is stamped, stale when staged.
 */
const removeCube: HostHandler<'remove-cube'> = (body, ctx) => ({
  mode: 'seen',
  compare: [DRAFT_STAMP],
  load: { cube: loadOf(ctx, SQL.cube, Number(body.cubeId)), flight: loadOf(ctx, SQL.flightUse) },
  decide: ({ draft, rows }) => {
    const cube = rows.cube[0];
    const flight = rows.flight[0];
    if (!cube || !flight) return { error: 'gone' };
    const flightId = String(flight.id);
    const stamps: [Scope, unknown][] = [
      [{ scope: 'flight', flightId }, flight.changed_version],
      [{ scope: 'proposal', flightId }, flight.proposal_version],
    ];
    const held: Check[] = [];
    for (const [scope, value] of stamps) {
      const line = heldStamp(scope, value, body.seen);
      if ('error' in line) return line;
      held.push(line);
    }
    if (Number(cube.at_pod) === 1 || namesCube(flight, body.cubeId)) return { error: 'in-use' };
    // The fired votes, seat reasons and notes may name any Cube on offer, so none goes once flight 1 fires (section 6).
    if (!isOpen(flight)) return { error: 'fired' };
    return {
      statements: [ctx.db.prepare(SQL.deleteCube).bind(draft.id, Number(body.cubeId))],
      // The held stamps are read at classify step 5, before Cube free at step 6, so a fire landing first is stale, not in-use.
      checks: [...held, check(lines.cubeFree(body.cubeId), { error: 'in-use' })],
      stamps: [DRAFT_STAMP, inputStamp(flight)],
      detail: actionDetail(body),
    };
  },
});

// ---------- player actions (section 7, Draft and players) ----------

/** A player with no phone (`added_by` host), born at the new version and entered in flight 1 while it is open or staged. */
const addPlayer: HostHandler<'add-player'> = (body, ctx) => {
  const handle = cleanHandle(body.handle);
  if (handle === null) return { error: 'name' };
  const key = handleKey(handle);
  return {
    mode: 'fresh',
    load: { holder: loadOf(ctx, SQL.holder, key), flight: loadOf(ctx, SQL.flight) },
    decide: ({ draft, rows, now }) => {
      const holder = rows.holder[0];
      if (holder) return { error: 'name-taken', playerId: String(holder.id) };
      const cap = DRAFT_LIMITS.players[draft.createdHow];
      if (draft.playerCount >= cap) return { error: 'full' };
      const flight = rows.flight[0];
      const open = isOpen(flight);
      const at = now.toISOString();
      return {
        statements: [
          ctx.db.prepare(SQL.newPlayer).bind(draft.id, handle, key, at),
          ...(open ? [ctx.db.prepare(SQL.newEntry).bind(draft.id, Number(flight.id), key, at)] : []),
          recountPlayers(ctx.db, draft.id),
        ],
        checks: [check(lines.cap(cap), { error: 'full' }), ...(open ? [statusHeld(flight)] : [])],
        uniques: [{ read: ctx.db.prepare(SQL.handleTaken).bind(draft.id, key, null), found: (row) => ({ error: 'name-taken', playerId: String(row.id) }) }],
        stamps: open ? [inputStamp(flight)] : [],
        newIds: ['playerId'],
        row: open ? { flightId: String(flight.id) } : {},
        detail: actionDetail(body),
      };
    },
  };
};

/** A new handle by the handle rules; live or in the fix window. */
const renamePlayer: HostHandler<'rename-player'> = (body, ctx) => {
  const handle = cleanHandle(body.handle);
  if (handle === null) return { error: 'name' };
  const key = handleKey(handle);
  const playerId = Number(body.playerId);
  return {
    mode: 'seen',
    fixWindow: true,
    compare: [{ scope: 'player', playerId: body.playerId }],
    load: { player: loadOf(ctx, SQL.player, playerId), holder: loadOf(ctx, SQL.holder, key) },
    decide: ({ draft, rows, now }) => {
      const player = rows.player[0];
      if (!player) return { error: 'gone' };
      const holder = rows.holder[0];
      if (holder && String(holder.id) !== body.playerId) return { error: 'name-taken', playerId: String(holder.id) };
      if (player.handle === handle) return { nothing: true };
      return {
        statements: [ctx.db.prepare(SQL.rename).bind(draft.id, playerId, handle, key, now.toISOString())],
        uniques: [{ read: ctx.db.prepare(SQL.handleTaken).bind(draft.id, key, playerId), found: (row) => ({ error: 'name-taken', playerId: String(row.id) }) }],
        stamps: [{ scope: 'player', playerId: body.playerId }],
        detail: actionDetail(body),
      };
    },
  };
};

/**
 * Deletes 1 to 20 players with no seat, their holds and entries going with them (409 seated: use drop or
 * remove-from-pod). Each flight that loses an entry is stamped in the batch itself, stale when staged.
 */
const removePlayers: HostHandler<'remove-players'> = (body, ctx) => {
  const ids = JSON.stringify(body.playerIds);
  return {
    mode: 'fresh',
    load: { players: loadOf(ctx, SQL.players, ids), seated: loadOf(ctx, SQL.seated, ids) },
    decide: ({ draft, rows }) => {
      if (rows.players.length !== body.playerIds.length) return { error: 'gone' };
      if (rows.seated.length > 0) return { error: 'seated' };
      return {
        statements: [ctx.db.prepare(SQL.stampEntered).bind(draft.id, ids), ctx.db.prepare(SQL.deletePlayers).bind(draft.id, ids), recountPlayers(ctx.db, draft.id)],
        // A player another host removed first is stale; one seated first is seated.
        checks: [check(lines.playersExist(body.playerIds), { error: 'stale' }), check(lines.unseated(body.playerIds), { error: 'seated' })],
        detail: actionDetail(body),
      };
    },
  };
};

/**
 * Releases any hold of this draft (`released_by` host). A contested hold also locks its player; and when no clean
 * live hold of that player is left, their oldest contested hold turns clean. Compares the hold's player.
 */
const removeHold: HostHandler<'remove-hold'> = (body, ctx) => ({
  mode: 'seen',
  load: { hold: loadOf(ctx, SQL.hold, Number(body.holdId)) },
  decide: ({ draft, rows, now }) => {
    const hold = rows.hold[0];
    if (!hold) return { error: 'gone' };
    const playerId = String(hold.player_id);
    const stamp = heldStamp({ scope: 'player', playerId }, hold.changed_version, body.seen);
    if ('error' in stamp) return stamp;
    if (hold.released_at !== null) return { nothing: true };
    const at = now.toISOString();
    const contested = Number(hold.contested) === 1;
    return {
      statements: [
        ctx.db.prepare(SQL.release).bind(draft.id, Number(body.holdId), at),
        ...(contested ? [ctx.db.prepare(SQL.lock).bind(draft.id, Number(playerId), 1, at)] : []),
        ctx.db.prepare(SQL.turnClean).bind(draft.id, Number(playerId)),
      ],
      checks: [stamp],
      stamps: [{ scope: 'player', playerId }],
      detail: actionDetail(body, { playerId }),
    };
  },
});

/** A live contested hold turns clean. A released hold, or one of another draft, is 404 gone; a clean one changes nothing. */
const confirmHold: HostHandler<'confirm-hold'> = (body, ctx) => ({
  mode: 'seen',
  load: { hold: loadOf(ctx, SQL.hold, Number(body.holdId)) },
  decide: ({ draft, rows }) => {
    const hold = rows.hold[0];
    if (!hold) return { error: 'gone' };
    const playerId = String(hold.player_id);
    const stamp = heldStamp({ scope: 'player', playerId }, hold.changed_version, body.seen);
    if ('error' in stamp) return stamp;
    if (hold.released_at !== null) return { error: 'gone' };
    if (Number(hold.contested) !== 1) return { nothing: true };
    return {
      statements: [ctx.db.prepare(SQL.confirm).bind(draft.id, Number(body.holdId))],
      checks: [stamp],
      stamps: [{ scope: 'player', playerId }],
      detail: actionDetail(body, { playerId }),
    };
  },
});

/** Locks a player against new holds by re-attach, or unlocks them. */
const lockPlayer: HostHandler<'lock-player'> = (body, ctx) => ({
  mode: 'seen',
  compare: [{ scope: 'player', playerId: body.playerId }],
  load: { player: loadOf(ctx, SQL.player, Number(body.playerId)) },
  decide: ({ draft, rows, now }) => {
    const player = rows.player[0];
    if (!player) return { error: 'gone' };
    if ((Number(player.locked) === 1) === body.locked) return { nothing: true };
    return {
      statements: [ctx.db.prepare(SQL.lock).bind(draft.id, Number(body.playerId), body.locked ? 1 : 0, now.toISOString())],
      stamps: [{ scope: 'player', playerId: body.playerId }],
      detail: actionDetail(body),
    };
  },
});

/**
 * The ballot rules for any entered player, `entered_by` host; `seen` on the entry, so a ballot the player sent later
 * wins (409 stale). A flight or player of another draft is 404 gone; a player of this draft not in the flight, not-entered.
 */
const setBallot: HostHandler<'set-ballot'> = (body, ctx) => {
  const [flightId, playerId] = [Number(body.flightId), Number(body.playerId)];
  return {
    mode: 'seen',
    compare: [{ scope: 'entry', flightId: body.flightId, playerId: body.playerId }],
    load: {
      flight: loadOf(ctx, SQL.flightById, flightId),
      player: loadOf(ctx, SQL.playerIn, playerId),
      cubes: loadOf(ctx, SQL.cubes),
      entry: loadOf(ctx, SQL.entry, flightId, playerId),
    },
    decide: ({ draft, rows, now }) => {
      const flight = rows.flight[0];
      if (!flight || !rows.player[0]) return { error: 'gone' };
      if (!isOpen(flight)) return { error: 'fired' };
      const entry = rows.entry[0];
      if (!entry) return { error: 'not-entered' };
      const ballot = cleanBallot(body, rows.cubes.slice(0, DRAFT_LIMITS.cubes).map((cube) => String(cube.id)));
      if (ballot !== null && 'error' in ballot) return ballot;
      const sets = ballot === null ? [null, null, null] : [JSON.stringify(ballot.ranking), JSON.stringify(ballot.avoid), 'host'];
      if (entry.ranking === sets[0] && entry.avoid === sets[1] && entry.entered_by === sets[2]) return { nothing: true };
      return {
        statements: [ctx.db.prepare(SQL.ballot).bind(draft.id, flightId, playerId, ...sets, now.toISOString())],
        checks: [check(lines.flightStatus(body.flightId, ['open', 'staged']), { error: 'fired' })],
        stamps: [{ scope: 'entry', flightId: body.flightId, playerId: body.playerId }, inputStamp(flight)],
        row: { flightId: body.flightId },
        detail: actionDetail(body),
      };
    },
  };
};

// ---------- the switch (section 7; unit skel's dispatch) ----------

/** host.ts's own handlers: the draft and player actions (section 7, Draft and players). */
const draftHandlers: HostHandlers<Exclude<HostKind, FlightKind | PodKind>> = {
  settings,
  door,
  cohost,
  revoke,
  close,
  delete: remove,
  'add-cube': addCube,
  'remove-cube': removeCube,
  'add-player': addPlayer,
  'rename-player': renamePlayer,
  'remove-players': removePlayers,
  'remove-hold': removeHold,
  'confirm-hold': confirmHold,
  'lock-player': lockPlayer,
  'set-ballot': setBallot,
};

/** Every host action's handler in one map: a kind left out, or one no HostAction has, is a type error. */
const HANDLERS: HostHandlers<HostKind> = { ...flightHandlers, ...podHandlers, ...draftHandlers };

/** One host write: the handler's parts, plus the parts every host action shares, through runWrite once. */
async function hostWrite(ctx: WriteContext, body: HostAction, bodyHash: string): Promise<WriteResult | WriteRefusal> {
  const write = dispatch(HANDLERS, body.action, body, ctx);
  if ('error' in write) return write;
  const { decide, ...parts } = write;
  return runWrite(ctx, { ...parts, kind: body.action, actionId: body.actionId, bodyHash, seen: body.seen }, decide);
}

/**
 * POST /api/drafts/:slug/host after the route's own checks. With X-Drafts-Host: the link must be live in this draft
 * (401 host) and may be the main host's for revoke, close and delete (403 host-role); the action goes through its
 * handler and runWrite. With no header, only rescue. The answer is the fresh snapshot for that link, with `repeated`
 * and the engine's notices; a 409 carries the snapshot too. `siteDb` is the site database (Library Cubes).
 * Errors outside runWrite (a snapshot read) are thrown for the route to log.
 */
export async function hostAction(
  draftsDb: DraftsD1,
  siteDb: D1 | undefined,
  env: DraftsEnv,
  slug: string,
  body: Record<string, unknown>,
  request: HostRequest,
  tools: Tools,
): Promise<WriteAnswer | ErrorAnswer> {
  if (!request.hostSent) return body.action === 'rescue' ? rescue(draftsDb, { ...env, DB: siteDb }, slug, body, request, tools) : { error: 'host' };
  if (request.hostToken === null) return { error: 'host' };
  const action = readHostAction(body);
  if ('error' in action) return action;
  const hash = await bodyHash(body);
  if (hash === null) return { error: 'bad' };
  const ctx: WriteContext = {
    db: draftsDb,
    // The handlers read the Library through ctx.env.DB.
    env: { ...env, DB: siteDb },
    tools,
    environment: request.environment,
    slug,
    actor: { as: 'host', tokenHash: await sha256Hex(`drafts-host:${request.hostToken}`), hostRole: HOST_ROLE.includes(action.action) },
    route: ROUTE,
    secrets: [request.cookie, request.hostToken, action.action === 'cohost' ? action.token : null, env.DRAFTS_HOST_KEY],
  };
  return answerOf(ctx, await hostWrite(ctx, action, hash), { deviceToken: request.cookie, hostToken: request.hostToken });
}

/**
 * Rescue (section 3): a DRAFTS_HOST_KEY of 24 or more characters in every creation mode (else 503 not-set-up), the
 * right host key (a wrong one stays counted under key-fail), then the draft's live door code, shut door or not (a
 * code that matches nothing stays counted under door-fail), then a co-host link made from `token`, `how` rescue.
 * Mode fresh, with no link to load or guard. The answer is the host snapshot for the new link.
 */
async function rescue(draftsDb: DraftsD1, env: DraftsEnv, slug: string, body: Record<string, unknown>, request: HostRequest, tools: Tools): Promise<WriteAnswer | ErrorAnswer> {
  const sent = readRescue(body);
  if ('error' in sent) return sent;
  const hash = await bodyHash(body);
  if (hash === null) return { error: 'bad' };
  const label = cleanText(sent.label ?? '', DRAFT_LIMITS.label);
  if (label === null) return { error: 'label' };
  const secret = env.DRAFTS_HOST_KEY ?? '';
  if (secret.length < DRAFT_LIMITS.hostKey.min) {
    console.error(`Drafts: ${ROUTE} rescue needs a DRAFTS_HOST_KEY of ${DRAFT_LIMITS.hostKey.min} or more characters (docs/drafts/SETUP.md).`);
    return { error: 'not-set-up' };
  }
  const keyTry = await reserve(draftsDb, env, 'key', request.subject, tools.now, request.environment);
  if ('error' in keyTry) return keyTry;
  if (!sameSecret(sent.hostKey, secret)) return { error: 'host-key' };
  await giveBack(draftsDb, keyTry);
  const doorTry = await reserve(draftsDb, env, 'door', request.subject, tools.now, request.environment);
  if ('error' in doorTry) return doorTry;

  const ctx: WriteContext = {
    db: draftsDb,
    env,
    tools,
    environment: request.environment,
    slug,
    actor: { as: 'rescue' },
    route: ROUTE,
    secrets: [request.cookie, sent.token, sent.hostKey, secret, sent.code],
  };
  /** Whether the code matched the draft's at a load: then the try is given back, as a right code is. */
  const door = { matched: false };
  const result = await runWrite(ctx, { kind: 'rescue', actionId: sent.actionId, bodyHash: hash, mode: 'fresh' }, async ({ draft, now }) => {
    if (draft.doorCode !== sent.code) return { error: 'door' };
    door.matched = true;
    const tokenHash = await sha256Hex(`drafts-host:${sent.token}`);
    const plan = linkPlan(ctx, draft.id, { tokenHash, label, how: 'rescue', madeBy: null }, now, actionDetail(sent));
    return { ...plan, checks: [check(lines.doorCode(sent.code), { error: 'door' }), ...(plan.checks ?? [])] };
  });
  // A repeat landed before with this body, so with this code.
  if (door.matched || (!('error' in result) && result.repeated)) await giveBack(draftsDb, doorTry);
  return answerOf(ctx, result, { deviceToken: request.cookie, hostToken: 'error' in result ? null : sent.token });
}

// ---------- answers ----------

/** 409 for an engine code (with `from`) and for a code DRAFT_ERROR_STATUS does not hold, as refuse() decides. */
function isConflict(refusal: WriteRefusal): boolean {
  if (refusal.from !== undefined || !Object.hasOwn(DRAFT_ERROR_STATUS, refusal.error)) return true;
  return DRAFT_ERROR_STATUS[refusal.error as DraftErrorCode] === 409;
}

/**
 * The answer to a write: the viewer's fresh snapshot, with `repeated` and the notices; a 409 refusal with that
 * snapshot; any other refusal as it is. When the snapshot itself is refused (the draft deleted, as by `delete`, or the
 * link revoked since), that refusal is the answer, since it is the newer truth.
 */
async function answerOf(ctx: WriteContext, result: WriteResult | WriteRefusal, viewer: Viewer): Promise<WriteAnswer | ErrorAnswer> {
  if ('error' in result && !isConflict(result)) return result;
  const snapshot = await readSnapshot(ctx.db, ctx.env, ctx.environment, ctx.slug, viewer, ctx.tools.now);
  if ('error' in snapshot) return snapshot;
  if ('error' in result) return { ...result, snapshot };
  const answer: WriteAnswer = { ...snapshot };
  if (result.repeated) answer.repeated = true;
  if (result.notices.length > 0) answer.notices = result.notices;
  return answer;
}
