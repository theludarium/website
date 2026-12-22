// The owner's drafts routes, behind Access: the list (setup checks in plain sentences, a clean-up run, the newest
// drafts and errors) and deleting one draft. Refusals are whole sentences, as on the other admin routes.
// Spec: docs/drafts/DATA-AND-API.md sections 7 (Owner routes), 9 (Missing setup, Previews, Clean-up) and 13 (step 7).
import { isId } from '../../lib/drafts/codes.ts';
import { DRAFT_LIMITS, type OwnerDeleteAnswer, type OwnerList } from '../../lib/drafts/shared.ts';
import { cleanUp } from './cleanup.ts';
import { readMarker } from './db.ts';
import type { DraftsD1, DraftsEnv } from './env.ts';
import { isMissingTable, markerProblem, type HostEnvironment } from './http.ts';
import { logError } from './log.ts';
import { ownerRows } from './view.ts';

/** The two routes, as the error log and the console name them. */
export const LIST_ROUTE = 'GET /api/where-we-play/admin/drafts';
export const DELETE_ROUTE = 'DELETE /api/where-we-play/admin/drafts/:id';

/** The newest file in migrations-drafts/. server-owner.test.ts fails when a newer file is added and this is not. */
export const NEWEST_MIGRATION = '0001_drafts.sql';

/** The 13 drafts tables (section 4), in the migration's order. */
export const DRAFT_TABLES = [
  'drafts',
  'draft_hosts',
  'draft_players',
  'draft_holds',
  'draft_cubes',
  'draft_flights',
  'draft_entries',
  'draft_pods',
  'draft_seats',
  'draft_actions',
  'draft_errors',
  'draft_limits',
  'draft_meta',
] as const;

/** Wrangler's record of the migrations it applied, made by the first `wrangler d1 migrations apply`. */
const MIGRATIONS_TABLE = 'd1_migrations';

/** Key mode and rescue need a DRAFTS_HOST_KEY at least this long (section 3). */
const HOST_KEY_MIN = DRAFT_LIMITS.hostKey.min;

/** ownerRows reads the newest 20 errors (section 7), so a count that fills them reads "20 or more". */
const ERRORS_READ = 20;

const DAY_MS = 86_400_000;

const SQL = {
  /** Which of the named tables exist; the names go in as one JSON list. */
  tables: "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (SELECT value FROM json_each(?1))",
  /** Read only once the table is known to exist. */
  newestMigration: 'SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1',
  /** The marker is tested inside the statement, so a mismatch deletes nothing (section 9, Previews). */
  remove: "DELETE FROM drafts WHERE id = ?1 AND (SELECT value FROM draft_meta WHERE name = 'environment') = ?2 RETURNING id",
} as const;

/** The owner's refusals, whole sentences as on the other admin routes (section 7, Owner routes). */
export const OWNER_ERRORS = {
  noDraft: 'No such draft.',
  notBound: 'The DRAFTS_DB binding is missing.',
  noTables: 'The drafts tables are missing; apply the drafts migration.',
  noMarker: 'The drafts database has no environment marker yet.',
  otherMarker: 'The drafts database is marked for the other environment, so this address cannot change it.',
  failed: 'The drafts database failed; try again soon.',
} as const;

/** OwnerList.cleanup when clean-up did not run, wrote nothing on purpose, or failed. */
export const CLEANUP_NOTES = {
  notBound: 'Clean-up did not run: DRAFTS_DB is not bound.',
  noTables: 'Clean-up did not run: the drafts tables are missing.',
  marker: 'Clean-up wrote nothing: the environment marker is missing or names the other environment.',
  failed: 'Clean-up failed and was logged; it runs again on the next load.',
} as const;

/** A refused delete: the sentence and its status. */
export type OwnerRefusal = { error: string; status: 404 | 503 };

// ---------- the list ----------

type Check = OwnerList['checks'][number];

const check = (ok: boolean, says: string): Check => ({ ok, says });

/** A check that has to wait for an earlier one. */
const waiting = (what: string, until: string): Check => check(false, `${what} cannot be checked until ${until}.`);

/**
 * The owner list (section 7, Owner routes): clean-up first, in its own try, then the checks, one sentence each and
 * always in this order: the binding, the 13 tables, the newest applied migration, the marker, the creation mode and
 * what it needs, rescue, the salt, and errors in the last 24 hours. Then the newest drafts and errors, read only when
 * every table exists and the marker matches. Whatever is missing, the list still answers and names it (section 9,
 * Missing setup); setup gaps are reported here, not logged, and a clean-up that throws is logged. Any other database
 * error is thrown to the route. The route passes env.DRAFTS_DB as `draftsDb` (section 7); `env` is read only for the
 * settings the checks name.
 */
export async function ownerList(draftsDb: DraftsD1 | undefined, env: DraftsEnv, environment: HostEnvironment, now: Date): Promise<OwnerList> {
  const settings = [creationCheck(env, environment), rescueCheck(env), saltCheck(env)];
  const db = draftsDb;
  if (!db) {
    const until = 'DRAFTS_DB is bound';
    return {
      checks: [
        bindingCheck(false),
        waiting('The drafts tables', until),
        waiting('The applied migrations', until),
        waiting('The environment marker', until),
        ...settings,
        waiting('Recent errors', until),
      ],
      drafts: [],
      errors: [],
      cleanup: { failed: CLEANUP_NOTES.notBound },
    };
  }

  let cleanup = await cleanUpFor(db, now, environment);
  const setup = await readSetup(db);
  const tablesReady = DRAFT_TABLES.every((name) => setup.tables.has(name));
  const rows = tablesReady ? await ownerRows(db, environment, now) : null;
  const read = rows && !('error' in rows) ? rows : null;
  // cleanUp writes nothing on a marker mismatch and says so only with zeros; name the reason instead.
  const marked = setup.hasMeta && markerProblem(setup.marker, environment) === null;
  if (!marked && !('failed' in cleanup) && cleanup.closed + cleanup.frozen + cleanup.deleted === 0) cleanup = { failed: CLEANUP_NOTES.marker };

  let recent: Check;
  if (read) recent = errorsCheck(read.errors, now);
  else if (rows) recent = waiting('Recent errors', 'the environment marker matches this address');
  else recent = waiting('Recent errors', 'the drafts tables exist');
  return {
    checks: [
      bindingCheck(true),
      tablesCheck(setup.tables),
      migrationCheck(setup.hasMigrations, setup.newest),
      setup.hasMeta ? markerCheck(setup.marker, environment) : waiting('The environment marker', 'the drafts tables exist'),
      ...settings,
      recent,
    ],
    drafts: read ? read.drafts : [],
    errors: read ? read.errors : [],
    cleanup,
  };
}

/** Clean-up in its own try (section 9): its counts, or why it did not run or did not finish. */
async function cleanUpFor(db: DraftsD1, now: Date, environment: HostEnvironment): Promise<OwnerList['cleanup']> {
  try {
    return await cleanUp(db, now, environment);
  } catch (err) {
    if (isMissingTable(err)) return { failed: CLEANUP_NOTES.noTables };
    await logError(db, LIST_ROUTE, err, null, now, environment, []);
    return { failed: CLEANUP_NOTES.failed };
  }
}

/** What the setup checks read: which tables exist, the marker, and the newest applied migration. */
type Setup = { tables: Set<string>; hasMeta: boolean; marker: unknown; hasMigrations: boolean; newest: unknown };

/**
 * Two queries: the tables from sqlite_master, then the marker and the newest migration, each only when its table
 * exists, since naming a missing table fails a whole batch. They read setup, never a draft, so they need no marker.
 */
async function readSetup(db: DraftsD1): Promise<Setup> {
  const names: string[] = [...DRAFT_TABLES, MIGRATIONS_TABLE];
  const found = await db.prepare(SQL.tables).bind(JSON.stringify(names)).all();
  const tables = new Set((found.results ?? []).slice(0, names.length).map((row) => String(row.name)));
  const hasMeta = tables.has('draft_meta');
  const hasMigrations = tables.has(MIGRATIONS_TABLE);
  const reads = [...(hasMeta ? [readMarker(db)] : []), ...(hasMigrations ? [db.prepare(SQL.newestMigration)] : [])];
  const answers = reads.length > 0 ? await db.batch(reads) : [];
  return {
    tables,
    hasMeta,
    marker: hasMeta ? answers[0]?.results[0]?.value : undefined,
    hasMigrations,
    newest: hasMigrations ? answers[hasMeta ? 1 : 0]?.results[0]?.name : undefined,
  };
}

const bindingCheck = (bound: boolean): Check =>
  bound ? check(true, 'DRAFTS_DB is bound.') : check(false, 'DRAFTS_DB is not bound: bind the ludarium-drafts database as DRAFTS_DB (docs/drafts/SETUP.md, step 4).');

function tablesCheck(tables: ReadonlySet<string>): Check {
  const missing = DRAFT_TABLES.filter((name) => !tables.has(name));
  if (missing.length === 0) return check(true, `All ${DRAFT_TABLES.length} drafts tables exist.`);
  if (missing.length === DRAFT_TABLES.length) return check(false, 'The drafts tables do not exist yet: apply the drafts migration (docs/drafts/SETUP.md, step 2).');
  const verb = missing.length === 1 ? 'is' : 'are';
  return check(false, `${missing.length} of the ${DRAFT_TABLES.length} drafts tables ${verb} missing (${missing.join(', ')}): apply the drafts migration (docs/drafts/SETUP.md, step 2).`);
}

function migrationCheck(recorded: boolean, newest: unknown): Check {
  if (!recorded) {
    return check(false, 'D1 has no record of applied migrations (no d1_migrations table), so the tables were not made by wrangler d1 migrations apply (docs/drafts/SETUP.md, step 2).');
  }
  if (typeof newest !== 'string') return check(false, 'D1 has recorded no applied migration: apply the drafts migration (docs/drafts/SETUP.md, step 2).');
  if (newest === NEWEST_MIGRATION) return check(true, `The newest applied migration is ${NEWEST_MIGRATION}, as this code expects.`);
  return check(false, `The newest applied migration is ${newest.slice(0, 80)}, but this code expects ${NEWEST_MIGRATION}.`);
}

function markerCheck(marker: unknown, environment: HostEnvironment): Check {
  if (typeof marker !== 'string') return check(false, 'The drafts database has no environment marker: add one (docs/drafts/SETUP.md, step 3).');
  if (marker === environment) return check(true, `The environment marker says ${environment}, which matches this address.`);
  if (marker === 'production') {
    return check(false, 'The environment marker says production, but this address is a preview: bind the production database under Production only (docs/drafts/SETUP.md, step 4).');
  }
  if (marker === 'preview') {
    return check(false, 'The environment marker says preview, but this address is theludarium.com: change it to production (docs/drafts/SETUP.md, When drafts stop working).');
  }
  return check(false, 'The environment marker says neither production nor preview: change it (docs/drafts/SETUP.md, When drafts stop working).');
}

/** DRAFTS_CREATE as section 3 reads it: unset, or empty as the other optional settings are, means key; null for any other value. */
function creationMode(env: DraftsEnv): 'key' | 'open' | 'closed' | null {
  const mode = env.DRAFTS_CREATE;
  if (mode === undefined || mode === '') return 'key';
  return mode === 'key' || mode === 'open' || mode === 'closed' ? mode : null;
}

const filled = (value: unknown) => typeof value === 'string' && value !== '';

const hostKeyReady = (env: DraftsEnv) => typeof env.DRAFTS_HOST_KEY === 'string' && env.DRAFTS_HOST_KEY.length >= HOST_KEY_MIN;

/** The creation mode and what it needs (section 3, Who may create a draft; section 9, Missing setup). */
function creationCheck(env: DraftsEnv, environment: HostEnvironment): Check {
  const mode = creationMode(env);
  if (mode === null) return check(false, 'DRAFTS_CREATE is not key, open or closed: set one of those, or remove it for key (docs/drafts/SETUP.md, step 5).');
  if (mode === 'closed') return check(true, 'Creation mode is closed: no one can start a draft, and running drafts keep working.');
  const turnstile = filled(env.TURNSTILE_SECRET_KEY);
  const needs: string[] = [];
  if (mode === 'key' && !hostKeyReady(env)) needs.push(`a DRAFTS_HOST_KEY of ${HOST_KEY_MIN} or more characters`);
  // Key mode skips Turnstile only on a preview with no secret; open mode always needs it.
  if (!turnstile && (mode === 'open' || environment === 'production')) needs.push('TURNSTILE_SECRET_KEY');
  if (mode === 'open' && !filled(env.WWP_HASH_SALT)) needs.push('WWP_HASH_SALT');
  if (needs.length > 0) return check(false, `Creation mode is ${mode}, but it needs ${needs.join(' and ')}, so no one can start a draft.`);
  if (mode === 'open') {
    // The key is not needed to start a draft in open mode; with it a host gets the key rules for that draft.
    const big = hostKeyReady(env) ? `a host with DRAFTS_HOST_KEY can start one of up to ${DRAFT_LIMITS.players.key}` : `drafts of up to ${DRAFT_LIMITS.players.key} are off until DRAFTS_HOST_KEY is set`;
    return check(true, `Creation mode is open: anyone can start a draft of up to ${DRAFT_LIMITS.players.open} players, checked by Turnstile; ${big}.`);
  }
  return check(true, `Creation mode is key: hosts with DRAFTS_HOST_KEY can start drafts, ${turnstile ? 'checked by Turnstile' : 'and this preview skips Turnstile'}.`);
}

/** Rescue needs the host key in every creation mode (section 3, Rescue and the owner's link). */
const rescueCheck = (env: DraftsEnv): Check =>
  hostKeyReady(env)
    ? check(true, `Rescue works: DRAFTS_HOST_KEY has ${HOST_KEY_MIN} or more characters.`)
    : check(false, `Rescue is off: DRAFTS_HOST_KEY is not set or has fewer than ${HOST_KEY_MIN} characters (docs/drafts/SETUP.md, step 5).`);

const saltCheck = (env: DraftsEnv): Check =>
  filled(env.WWP_HASH_SALT)
    ? check(true, 'WWP_HASH_SALT is set.')
    : check(false, 'WWP_HASH_SALT is not set: open mode needs it, and the rate limits are safer with it (docs/drafts/SETUP.md, step 5).');

/** Errors in the last 24 hours, counted in the newest errors the list reads. */
function errorsCheck(errors: OwnerList['errors'], now: Date): Check {
  const since = now.getTime() - DAY_MS;
  const shown = errors.slice(0, ERRORS_READ);
  const recent = shown.filter((row) => Date.parse(row.at) > since).length;
  if (recent === 0) return check(true, 'No errors in the last 24 hours.');
  const count = recent >= ERRORS_READ ? `${ERRORS_READ} or more errors` : recent === 1 ? '1 error' : `${recent} errors`;
  return check(false, `${count} in the last 24 hours; the newest are listed under errors.`);
}

// ---------- delete ----------

/**
 * Deletes one draft and, through its foreign keys, every row in it (section 7, Owner routes): one batch of the marker
 * and the delete, which tests the marker itself. When nothing was deleted, the marker decides between 503 and
 * "No such draft.". A malformed id is "No such draft." with no query. It takes no body and no action id: a retry
 * finds no row and answers "No such draft.", and the draft is gone either way. Never throws.
 */
export async function ownerDelete(draftsDb: DraftsD1 | undefined, id: unknown, environment: HostEnvironment, now: Date): Promise<OwnerDeleteAnswer | OwnerRefusal> {
  if (!draftsDb) {
    console.error(`Drafts: ${DELETE_ROUTE} found no DRAFTS_DB binding (docs/drafts/SETUP.md, step 4).`);
    return { error: OWNER_ERRORS.notBound, status: 503 };
  }
  if (!isId(id)) return { error: OWNER_ERRORS.noDraft, status: 404 };
  let marker: unknown;
  let deleted: boolean;
  try {
    const [read, removed] = await draftsDb.batch([readMarker(draftsDb), draftsDb.prepare(SQL.remove).bind(Number(id), environment)]);
    marker = read?.results[0]?.value;
    deleted = (removed?.results.length ?? 0) > 0;
  } catch (err) {
    if (isMissingTable(err)) {
      console.error(`Drafts: ${DELETE_ROUTE} found no drafts tables; apply the drafts migration (docs/drafts/SETUP.md, step 2).`);
      return { error: OWNER_ERRORS.noTables, status: 503 };
    }
    await logError(draftsDb, DELETE_ROUTE, err, Number(id), now, environment, []);
    return { error: OWNER_ERRORS.failed, status: 503 };
  }
  if (deleted) return { deleted: id };
  const problem = markerProblem(marker, environment);
  if (problem === 'not-set-up') {
    console.error(`Drafts: ${DELETE_ROUTE} found no environment marker (docs/drafts/SETUP.md, step 3).`);
    return { error: OWNER_ERRORS.noMarker, status: 503 };
  }
  if (problem === 'preview') return { error: OWNER_ERRORS.otherMarker, status: 503 };
  return { error: OWNER_ERRORS.noDraft, status: 404 };
}
