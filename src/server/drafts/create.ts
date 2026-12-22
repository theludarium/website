// Starting a Cube draft: the creation mode (and the public read of it), the host key and its count, which decide
// whether the draft is a key draft or an open one, Cubes from the Cube Library or by name, the
// retry check, the human check, then one guarded batch that makes the draft, its door, flight 1, the host link and,
// for a host who plays, their player, hold and flight 1 entry. Clean-up runs after, in its own try.
// Spec: docs/drafts/DATA-AND-API.md sections 2 (A pickup night), 3 (Who may create a draft, The device cookie, Host
// links, Rate limits), 5, 7 (POST /api/drafts), 9 (Missing setup, Clean-up) and 10.
import { newDoorCode, newDoorKey, newSeed, newSlug } from '../../lib/drafts/codes.ts';
import { DRAFT_LIMITS, type CreateBody, type CreateRule, type CreationMode, type WriteAnswer } from '../../lib/drafts/shared.ts';
import { bodyHash, cleanHandle, cleanText, handleKey, readCreate } from '../../lib/drafts/validate.ts';
import type { D1, D1Statement } from '../where-we-play/env.ts';
import { sameSecret, sha256Hex } from '../where-we-play/http.ts';
import { cleanUp } from './cleanup.ts';
import { readMarker } from './db.ts';
import type { DraftsD1, DraftsEnv, Tools } from './env.ts';
import { deviceCookie, isMissingTable, markerRefusal, type HostEnvironment, type Platform } from './http.ts';
import { giveBack, limitLine, limitOf, limitRead, limitReached, limitUpsert, reserve, retryAfterMs, type CreateMode, type Limit } from './limits.ts';
import { logError } from './log.ts';
import { readSnapshot } from './view.ts';
import type { WriteRefusal } from './write.ts';

const ROUTE = 'POST /api/drafts';
const HOUR_MS = 3_600_000;
/** A create sent again finds its draft for 15 minutes (section 14, decision 27). */
const RETRY_MS = 15 * 60_000;
/** A slug, door code or door key clash is tried again with fresh values up to 5 times (section 3, Collisions). */
const CLASH_RETRIES = 5;
const DEFAULT_TITLE = 'Cube draft';
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** The new draft's id inside its own batch, found by the slug bound as ?1. */
const DRAFT_ID = '(SELECT id FROM drafts WHERE slug = ?1)';

// ---------- what the route passes and gets ----------

/** What the route reads from the request for a create. */
export type CreateRequest = {
  /** readCookie(request): the device token of a valid cookie, or null. */
  cookie: string | null;
  /** hostEnvironment(request). */
  environment: HostEnvironment;
  /** subjectOf(request): the address the create and key-fail counts go under. */
  subject: string;
  /** CF-Connecting-IP, sent to Turnstile as remoteip; null when missing. */
  ip: string | null;
  /** platformOf(request), kept on the host's hold. */
  platform: Platform;
};

/** A create that landed, or one sent again: the answer, and the Set-Cookie value when the host plays, else null. */
export type Created = { answer: WriteAnswer; cookie: string | null };

// ---------- inside ----------

/**
 * How this site lets drafts start: the mode, and whether the human check runs. In key mode every create needs the
 * host key. In open mode a create may bring it: see howOf.
 */
type Rule = { mode: CreateMode; human: boolean };

/** A Cube to bring once its name is clean: a Library id to look up, or a name of its own. */
type Choice = { libraryId: number } | { name: string };

/** A draft_cubes row to make, in the order the body sent the Cubes. */
type CubeRow = { id: number | null; name: string; owner: string };

/** The body once every check that needs no database passed. */
type Plan = {
  title: string;
  roundMinutes: number;
  closesAt: string;
  practice: boolean;
  choices: Choice[];
  /** The host who plays: the handle, its fold, and the token the hold is made from. */
  host: { handle: string; handleKey: string; deviceToken: string } | null;
};

/** The link a host token already names, in any draft, with what the retry check reads. */
type Link = {
  slug: string;
  createdAt: string;
  live: boolean;
  /** The draft's own `host` link, made by create. */
  fromCreate: boolean;
  /** The draft's action row with this action id, if any. */
  actionKind: string | null;
  bodyHash: string | null;
  /** The hold that action made, if any. */
  deviceHash: string | null;
  /** How that draft was made: `open`, else `key`, as db.ts reads created_how. */
  createdHow: CreateMode;
};

/** What a read found: the marker, the link the token names, this hour's create count, and after a failed batch, a code clash. */
type Found = { marker: unknown; link: Link | null; count: unknown; clash: boolean };

type Judgment = { kind: 'go' } | { kind: 'retry' } | { kind: 'repeated'; link: Link } | { kind: 'refuse'; refusal: WriteRefusal };

/** One draw of fresh values for a try of the batch. */
type Codes = { slug: string; doorCode: string; doorKey: string; seed: number };

/** What one create carries before its key is looked at. */
type Asked = {
  db: DraftsD1;
  env: DraftsEnv;
  request: CreateRequest;
  tools: Tools;
  create: CreateBody;
  plan: Plan;
  rule: Rule;
  hash: string;
  tokenHash: string;
  /** Every secret this request carries, masked if an error is logged; each try adds its door code and key. */
  secrets: unknown[];
};

/** What one create carries through its steps once the key said which kind of draft this is. */
type Job = Asked & {
  /**
   * The kind of draft this create makes, stored as created_how: `key` when the host key passed, `open` when open
   * mode got no key. It picks the player cap (DRAFT_LIMITS.players) and the hour's create limit, never the site's mode alone.
   */
  how: CreateMode;
  /** The hour's create count for this address, with the limit of `how`. */
  limit: Limit;
};

/**
 * POST /api/drafts after the route's own checks. Order (section 3): the mode, then free checks (shape, body hash,
 * Cube count, names, title, minutes, close, handle), then the host key (reserve, compare, give back; open mode skips
 * it only when no key was sent), then one read
 * (marker, the token's link for the retry check, this hour's create count), then the Library, then Turnstile, then
 * the batch, retried on a code clash. Never throws: a database error is logged and answered `unavailable`.
 */
export async function createDraft(
  draftsDb: DraftsD1,
  siteDb: D1 | undefined,
  env: DraftsEnv,
  body: Record<string, unknown>,
  request: CreateRequest,
  tools: Tools,
): Promise<Created | WriteRefusal> {
  const rule = ruleOf(env, request.environment);
  if ('error' in rule) return rule;
  const create = readCreate(body, { cookie: request.cookie !== null });
  if ('error' in create) return create;
  const hash = await bodyHash(body);
  if (hash === null) return { error: 'bad' };
  const plan = planOf(create, request.cookie, tools.now);
  if ('error' in plan) return plan;
  const secrets: unknown[] = [request.cookie, create.hostToken, create.host?.deviceToken, create.hostKey, env.DRAFTS_HOST_KEY];
  try {
    const tokenHash = await sha256Hex(`drafts-host:${create.hostToken}`);
    return await run({ db: draftsDb, env, request, tools, create, plan, rule, hash, tokenHash, secrets }, siteDb);
  } catch (err) {
    if (isMissingTable(err)) {
      console.error(`Drafts: ${ROUTE} found a table missing; apply the migrations (docs/drafts/SETUP.md).`);
      return { error: 'not-set-up' };
    }
    await logError(draftsDb, ROUTE, err, null, tools.now, request.environment, secrets);
    return { error: 'unavailable' };
  }
}

async function run(asked: Asked, siteDb: D1 | undefined): Promise<Created | WriteRefusal> {
  const { db, env, create, plan, rule, request, tools } = asked;
  const how = await howOf(asked);
  if (typeof how !== 'string') return how;
  // The create count is one row per address in every mode; only its limit follows the kind of draft.
  const job: Job = { ...asked, how, limit: await limitOf(env, 'create', request.subject, tools.now, how) };
  const early = judge(job, await readFound(job, null));
  if (early.kind === 'repeated') return repeated(job, early.link);
  if (early.kind === 'refuse') return early.refusal;
  const cubes = await cubeRows(siteDb, plan.choices);
  if ('error' in cubes) return cubes;
  // Tokens work once, so the human check comes after every check a person can fix (section 3).
  if (rule.human && !(await isHuman(tools.fetch, job.env.TURNSTILE_SECRET_KEY ?? '', create.turnstileToken, request.ip))) return { error: 'verify' };
  const landed = await write(job, cubes);
  if ('error' in landed) return landed;
  if ('link' in landed) return repeated(job, landed.link);
  try {
    await cleanUp(db, tools.now, request.environment);
  } catch (err) {
    // The draft is made; a failing clean-up is logged and never fails the create (section 9).
    await logError(db, ROUTE, err, null, tools.now, request.environment, job.secrets);
  }
  const token = plan.host?.deviceToken ?? null;
  const snapshot = await readSnapshot(db, job.env, request.environment, landed.slug, { deviceToken: token ?? request.cookie, hostToken: create.hostToken }, tools.now);
  if ('error' in snapshot) return snapshot;
  return { answer: snapshot, cookie: token === null ? null : deviceCookie(token) };
}

// ---------- the mode and the free checks ----------

/** The creation mode and its setup (sections 3 and 9). Anything missing is 503 `not-set-up`, logged to the console. */
function ruleOf(env: DraftsEnv, environment: HostEnvironment): Rule | WriteRefusal {
  const mode = env.DRAFTS_CREATE || 'key';
  if (mode === 'closed') return { error: 'creation-closed' };
  if (mode === 'open') {
    if (!env.TURNSTILE_SECRET_KEY || !env.WWP_HASH_SALT) return notSetUp('open mode needs TURNSTILE_SECRET_KEY and WWP_HASH_SALT');
    return { mode: 'open', human: true };
  }
  if (mode !== 'key') return notSetUp('DRAFTS_CREATE must be key, open or closed');
  if ((env.DRAFTS_HOST_KEY ?? '').length < DRAFT_LIMITS.hostKey.min) return notSetUp(`key mode needs a DRAFTS_HOST_KEY of ${DRAFT_LIMITS.hostKey.min} or more characters`);
  if (env.TURNSTILE_SECRET_KEY) return { mode: 'key', human: true };
  // Only a preview host goes without the human check, for local work and tests.
  if (environment === 'production') return notSetUp('key mode on theludarium.com needs TURNSTILE_SECRET_KEY');
  return { mode: 'key', human: false };
}

/**
 * GET /api/drafts: the mode as the settings name it, for the start page. No database, no secret, no count, no log.
 * Unset or empty is key, as ruleOf reads it. Any other word is answered `closed` (a fixed word, never the setting
 * itself): no create would pass. It does not look at the rest of the setup, so it can never say whether a host key
 * or the human check is set; a mode that is missing a part still answers 503 `not-set-up` to the POST.
 */
export function createRule(env: DraftsEnv): CreateRule {
  const word = env.DRAFTS_CREATE || 'key';
  const mode: CreationMode = word === 'key' || word === 'open' ? word : 'closed';
  return { mode, players: mode === 'open' ? DRAFT_LIMITS.players.open : 0 };
}

function notSetUp(missing: string): WriteRefusal {
  console.error(`Drafts: ${ROUTE} is not set up: ${missing} (docs/drafts/SETUP.md).`);
  return { error: 'not-set-up' };
}

/** The content checks that need no database, in the order of the route's codes (section 7), and the defaults. */
function planOf(create: CreateBody, cookie: string | null, now: Date): Plan | WriteRefusal {
  if (create.cubes.length < 1 || create.cubes.length > DRAFT_LIMITS.cubes) return { error: 'cubes' };
  const choices: Choice[] = [];
  const ids = new Set<number>();
  const keys = new Set<string>();
  // At most 12, checked above.
  for (const cube of create.cubes) {
    if ('libraryId' in cube) {
      const id = Number(cube.libraryId);
      // The same Library Cube twice would put two Cubes of one name in the draft.
      if (ids.has(id)) return { error: 'cube-name' };
      ids.add(id);
      choices.push({ libraryId: id });
    } else {
      const name = cleanText(cube.name, DRAFT_LIMITS.cubeName);
      if (!name || keys.has(handleKey(name))) return { error: 'cube-name' };
      keys.add(handleKey(name));
      choices.push({ name });
    }
  }
  const title = cleanText(create.title ?? '', DRAFT_LIMITS.title);
  if (title === null) return { error: 'title' };
  const roundMinutes = create.roundMinutes ?? DRAFT_LIMITS.roundMinutes.default;
  if (roundMinutes < DRAFT_LIMITS.roundMinutes.min || roundMinutes > DRAFT_LIMITS.roundMinutes.max) return { error: 'minutes' };
  // A close that is sent must be later than the first close and at most 72 hours away.
  const firstClose = now.getTime() + DRAFT_LIMITS.closeHours.first * HOUR_MS;
  const closes = create.closesAt === undefined ? firstClose : Date.parse(create.closesAt);
  if (create.closesAt !== undefined && !(closes > firstClose && closes <= now.getTime() + DRAFT_LIMITS.closeHours.cap * HOUR_MS)) return { error: 'closes' };
  let host: Plan['host'] = null;
  if (create.host) {
    const handle = cleanHandle(create.host.handle);
    if (handle === null) return { error: 'name' };
    // The request's valid cookie, else the body's token (section 3, The device cookie). readCreate made sure of one.
    const deviceToken = cookie ?? create.host.deviceToken;
    if (deviceToken === undefined) return { error: 'bad' };
    host = { handle, handleKey: handleKey(handle), deviceToken };
  }
  return { title: title || DEFAULT_TITLE, roundMinutes, closesAt: new Date(closes).toISOString(), practice: create.practice === true, choices, host };
}

// ---------- the host key, the read, the Library and the human check ----------

/**
 * The kind of draft this create makes, by the host key (section 3, Who may create a draft; Rate limits).
 * Open mode with no key, or an empty one: an open draft, and the key count is never touched, so an address that
 * spent its key tries can still start one. Every other create counts the try, then compares: a wrong key stays
 * counted and is refused `host-key`, and so is a missing one in key mode; the right key is given back and makes a
 * key draft. A key sent in open mode is never ignored: a wrong one that fell back to an open draft would be a free
 * guess at the key. Only `undefined` and '' are no key; nothing is trimmed.
 */
async function howOf({ db, env, create, request, tools, rule }: Asked): Promise<CreateMode | WriteRefusal> {
  const sent = create.hostKey;
  if (rule.mode === 'open' && (sent === undefined || sent === '')) return 'open';
  const reservation = await reserve(db, env, 'key', request.subject, tools.now, request.environment);
  if ('error' in reservation) return reservation;
  const secret = env.DRAFTS_HOST_KEY ?? '';
  // Key mode never gets here with a short key (ruleOf). Open mode can: then no key is right, and the try stays counted.
  const ready = secret.length >= DRAFT_LIMITS.hostKey.min;
  if (!ready) console.error(`Drafts: ${ROUTE} got a host key in open mode, but DRAFTS_HOST_KEY is not set or is too short (docs/drafts/SETUP.md).`);
  if (typeof sent !== 'string' || !ready || !sameSecret(sent, secret)) return { error: 'host-key' };
  await giveBack(db, reservation);
  return 'key';
}

/** The link this token names in any draft, that draft's action row with this action id, and the hold it made. */
const LINK = `SELECT d.slug, d.created_at, d.created_how, h.role, h.how, h.revoked_at, a.kind, a.body_hash,
    (SELECT device_hash FROM draft_holds WHERE id = a.hold_id AND draft_id = h.draft_id) AS device_hash
  FROM draft_hosts h
  JOIN drafts d ON d.id = h.draft_id
  LEFT JOIN draft_actions a ON a.draft_id = h.draft_id AND a.action_key = ?2
  WHERE h.token_hash = ?1`;

/** Whether another draft already holds a try's slug, door code or door key. */
const CLASH = `SELECT EXISTS (SELECT 1 FROM drafts WHERE slug = ?1)
    OR EXISTS (SELECT 1 FROM drafts WHERE door_code = ?2)
    OR EXISTS (SELECT 1 FROM drafts WHERE door_key = ?3) AS clash`;

/** One batch: the marker, the token's link, this hour's create count, and after a failed try, whether its codes clash. */
async function readFound({ db, tokenHash, create, limit }: Job, tried: Codes | null): Promise<Found> {
  const statements = [readMarker(db), db.prepare(LINK).bind(tokenHash, create.actionId), limitRead(db, limit)];
  if (tried) statements.push(db.prepare(CLASH).bind(tried.slug, tried.doorCode, tried.doorKey));
  const [marker, link, count, clash] = await db.batch(statements);
  return { marker: marker?.results[0]?.value, link: linkOf(link?.results[0]), count: count?.results[0]?.count, clash: Number(clash?.results[0]?.clash) === 1 };
}

function linkOf(row: Record<string, unknown> | undefined): Link | null {
  if (!row) return null;
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    slug: String(row.slug),
    createdAt: String(row.created_at),
    live: row.revoked_at === null || row.revoked_at === undefined,
    fromCreate: row.role === 'host' && row.how === 'create',
    actionKind: text(row.kind),
    bodyHash: text(row.body_hash),
    deviceHash: text(row.device_hash),
    createdHow: row.created_how === 'open' ? 'open' : 'key',
  };
}

/**
 * The read, in the order of section 5's classify steps: a create sent again (decision 27: its own live link, its
 * action row with this body, under 15 minutes old), the marker, the hour's count, any other use of the token
 * (400 `bad`, so a clash tells nothing more), then a code clash. `go` when nothing stands in the way.
 * The body hash leaves the host key out, so in open mode a create sent again must also be the same kind of draft:
 * one that landed without the key and comes again with it (or the other way round) is not answered as that draft,
 * or a host would take a 40 player draft for a 120 player one. It falls through to 400 `bad`. Key mode is as it was.
 */
function judge({ hash, limit, tools, request, rule, how }: Job, found: Found): Judgment {
  const { link } = found;
  const age = link ? tools.now.getTime() - Date.parse(link.createdAt) : NaN;
  const sameKind = rule.mode === 'key' || link?.createdHow === how;
  if (link && link.live && link.fromCreate && link.actionKind === 'create' && link.bodyHash === hash && age < RETRY_MS && sameKind) return { kind: 'repeated', link };
  const problem = markerRefusal(found.marker, request.environment);
  if (problem) return { kind: 'refuse', refusal: { error: problem } };
  if (limitReached(limit, found.count)) return { kind: 'refuse', refusal: { error: 'slow', retryAfterMs: retryAfterMs(tools.now) } };
  if (link) return { kind: 'refuse', refusal: { error: 'bad' } };
  return found.clash ? { kind: 'retry' } : { kind: 'go' };
}

/** Section 10: approved Library Cubes only, read from the site database, which only a Library id needs. */
const LIBRARY = "SELECT id, name, owner FROM cubes WHERE status = 'approved' AND id IN (SELECT CAST(value AS INTEGER) FROM json_each(?1))";

/** The Cubes as rows to make, in the order sent; `cube` for an id that is not an approved Cube. */
async function cubeRows(siteDb: D1 | undefined, choices: readonly Choice[]): Promise<CubeRow[] | WriteRefusal> {
  const ids = choices.flatMap((choice) => ('libraryId' in choice ? [choice.libraryId] : []));
  const listed = new Map<number, { name: string; owner: string }>();
  if (ids.length > 0) {
    if (!siteDb) return notSetUp('Library Cubes need the DB binding');
    const { results } = await siteDb.prepare(LIBRARY).bind(JSON.stringify(ids)).all<Record<string, unknown>>();
    for (const row of results.slice(0, ids.length)) listed.set(Number(row.id), { name: String(row.name), owner: String(row.owner ?? '') });
  }
  const rows: CubeRow[] = [];
  for (const choice of choices) {
    if ('name' in choice) {
      rows.push({ id: null, name: choice.name, owner: '' });
      continue;
    }
    const cube = listed.get(choice.libraryId);
    if (!cube) return { error: 'cube' };
    rows.push({ id: choice.libraryId, ...cube });
  }
  // A Cube by name may not fold to a Library Cube's name in the draft either.
  const library = new Set(rows.filter((row) => row.id !== null).map((row) => handleKey(row.name)));
  return rows.some((row) => row.id === null && library.has(handleKey(row.name))) ? { error: 'cube-name' } : rows;
}

/** Turnstile through the injected fetch. No token, a failed check, or no answer: false, so it fails closed. */
async function isHuman(fetcher: Tools['fetch'], secret: string, token: string | undefined, ip: string | null): Promise<boolean> {
  if (!token) return false;
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  try {
    const res = await fetcher(SITEVERIFY, { method: 'POST', body: form });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: unknown };
    return data.success === true;
  } catch {
    return false;
  }
}

// ---------- the batch ----------

/**
 * Runs the batch with fresh codes each try. A failed batch is read back: the same create landed first (repeated),
 * the marker, the count, the token now in use, or a code clash, which tries again up to 5 times, then 503
 * `unavailable`, logged. A failure nothing explains is logged and answered `unavailable` too: there is no draft
 * to send back with a 409.
 */
async function write(job: Job, cubes: readonly CubeRow[]): Promise<{ slug: string } | { link: Link } | WriteRefusal> {
  const { db, plan, tools, request } = job;
  let failure: unknown = null;
  for (let attempt = 0; attempt <= CLASH_RETRIES; attempt += 1) {
    const codes: Codes = { slug: newSlug(tools.random), doorCode: newDoorCode(tools.random), doorKey: newDoorKey(tools.random), seed: newSeed(tools.random) };
    job.secrets.push(codes.doorCode, codes.doorKey);
    // The slug is in the hash (section 3), so each try hashes again.
    const deviceHash = plan.host ? await sha256Hex(`drafts-device:${codes.slug}:${plan.host.deviceToken}`) : null;
    try {
      await db.batch(statements(job, codes, cubes, deviceHash));
      return { slug: codes.slug };
    } catch (err) {
      failure = err;
      const verdict = judge(job, await readFound(job, codes));
      if (verdict.kind === 'repeated') return { link: verdict.link };
      if (verdict.kind === 'refuse') return verdict.refusal;
      if (verdict.kind === 'go') break;
    }
  }
  await logError(db, ROUTE, failure, null, tools.now, request.environment, job.secrets);
  return { error: 'unavailable' };
}

const INSERT_DRAFT = `INSERT INTO drafts (slug, title, status, door_code, door_key, door_open, version, changed_version, player_count,
    round_minutes, is_practice, created_how, closes_at, closed_at, created_at, updated_at)
  VALUES (?1, ?2, 'live', ?3, ?4, 1, 1, 1, ?5, ?6, ?7, ?8, ?9, NULL, ?10, ?10)`;

const INSERT_LINK = `INSERT INTO draft_hosts (draft_id, role, token_hash, label, how, made_by, created_at)
  VALUES (${DRAFT_ID}, 'host', ?2, '', 'create', NULL, ?3)`;

/** The Cubes from one JSON array, in its order, so their ids follow the order sent. */
const INSERT_CUBES = `INSERT INTO draft_cubes (draft_id, cube_id, cube_name, cube_owner, created_at)
  SELECT ${DRAFT_ID}, json_extract(value, '$.id'), json_extract(value, '$.name'), json_extract(value, '$.owner'), ?3
  FROM json_each(?2) ORDER BY key`;

/** Flight 1, open, with its seed drawn now (section 2, Flight). Rows are born at version 1. */
const INSERT_FLIGHT = `INSERT INTO draft_flights (draft_id, number, status, seed, changed_version, proposal_version, overrides_version, created_at, updated_at)
  VALUES (${DRAFT_ID}, 1, 'open', ?2, 1, 1, 1, ?3, ?3)`;

/** The host's own player: they joined from their own browser, so `self`. */
const INSERT_PLAYER = `INSERT INTO draft_players (draft_id, handle, handle_key, added_by, priority, locked, changed_version, created_at, updated_at)
  VALUES (${DRAFT_ID}, ?2, ?3, 'self', 0, 0, 1, ?4, ?4)`;

const HOST_PLAYER = `(SELECT id FROM draft_players WHERE draft_id = ${DRAFT_ID})`;

const INSERT_HOLD = `INSERT INTO draft_holds (draft_id, player_id, device_hash, how, contested, platform, created_at, seen_at)
  VALUES (${DRAFT_ID}, ${HOST_PLAYER}, ?2, 'create', 0, ?3, ?4, ?4)`;

/** The host's flight 1 entry with no ballot, so they are seated even if they never send one (decision 58). */
const INSERT_ENTRY = `INSERT INTO draft_entries (draft_id, flight_id, player_id, ranking, avoid, entered_by, changed_version, created_at, updated_at)
  VALUES (${DRAFT_ID}, (SELECT id FROM draft_flights WHERE draft_id = ${DRAFT_ID} AND number = 1), ${HOST_PLAYER}, NULL, NULL, NULL, 1, ?2, ?2)`;

/**
 * The guard (section 5): the create's action row, last, so it names the link, player and hold just made. Its NOT
 * NULL base_version is 0 (a create was checked against no version) only while the marker equals the host
 * environment and the hour's create count, after this batch's upsert, is within its limit; else the whole batch
 * rolls back, the count included. ?8 to ?10 are the limit line's.
 */
function guard(job: Job, slug: string, cubes: number): D1Statement {
  const { db, create, tokenHash, hash, request, tools, limit } = job;
  const count = limitLine(limit, 8);
  return db
    .prepare(
      `INSERT INTO draft_actions (draft_id, action_key, kind, actor, player_id, hold_id, host_id, flight_id, pod_id,
                                  base_version, version_after, body_hash, detail, flag, created_at)
       VALUES (${DRAFT_ID}, ?2, 'create', 'host', ${HOST_PLAYER},
         (SELECT id FROM draft_holds WHERE draft_id = ${DRAFT_ID}),
         (SELECT id FROM draft_hosts WHERE draft_id = ${DRAFT_ID} AND token_hash = ?3),
         NULL, NULL,
         (SELECT 0 WHERE (SELECT value FROM draft_meta WHERE name = 'environment') = ?4 AND ${count.sql}),
         (SELECT version FROM drafts WHERE slug = ?1),
         ?5, ?6, NULL, ?7)`,
    )
    .bind(slug, create.actionId, tokenHash, request.environment, hash, JSON.stringify({ cubes }), tools.now.toISOString(), ...count.values);
}

/** [create count, draft, host link, Cubes, flight 1, the host's player, hold and entry when they play, guard]. */
function statements(job: Job, codes: Codes, cubes: readonly CubeRow[], deviceHash: string | null): D1Statement[] {
  const { db, plan, how, tokenHash, request, limit } = job;
  const at = job.tools.now.toISOString();
  const { slug } = codes;
  const list: D1Statement[] = [
    limitUpsert(db, limit),
    db
      .prepare(INSERT_DRAFT)
      .bind(slug, plan.title, codes.doorCode, codes.doorKey, plan.host ? 1 : 0, plan.roundMinutes, plan.practice ? 1 : 0, how, plan.closesAt, at),
    db.prepare(INSERT_LINK).bind(slug, tokenHash, at),
    db.prepare(INSERT_CUBES).bind(slug, JSON.stringify(cubes), at),
    db.prepare(INSERT_FLIGHT).bind(slug, codes.seed, at),
  ];
  if (plan.host && deviceHash) {
    list.push(
      db.prepare(INSERT_PLAYER).bind(slug, plan.host.handle, plan.host.handleKey, at),
      db.prepare(INSERT_HOLD).bind(slug, deviceHash, request.platform, at),
      db.prepare(INSERT_ENTRY).bind(slug, at),
    );
  }
  list.push(guard(job, slug, cubes.length));
  return list;
}

// ---------- a create sent again ----------

/**
 * The draft a create sent again had made, with `repeated: true` (section 5 step 3). It sets the cookie again only
 * when the request's token (its valid cookie, else the body's) hashes to the hold that create made (section 3).
 */
async function repeated(job: Job, link: Link): Promise<Created | WriteRefusal> {
  const { db, env, request, create, plan, tools } = job;
  const token = plan.host?.deviceToken ?? null;
  const held = token !== null && link.deviceHash !== null && (await sha256Hex(`drafts-device:${link.slug}:${token}`)) === link.deviceHash;
  const snapshot = await readSnapshot(db, env, request.environment, link.slug, { deviceToken: token ?? request.cookie, hostToken: create.hostToken }, tools.now);
  if ('error' in snapshot) return snapshot;
  return { answer: { ...snapshot, repeated: true }, cookie: held && token !== null ? deviceCookie(token) : null };
}
