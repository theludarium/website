// The write pipeline every drafts action runs through: load in one batch keyed by slug, answer early, let the action
// decide, run one guarded batch, and classify a failed batch in order, trying again where the mode allows.
// Spec: docs/drafts/DATA-AND-API.md sections 5 (Versioning and safe retries), 2 (Lifetime) and 9 (Clean-up, Error log).
import { isActionId, isId } from '../../lib/drafts/codes.ts';
import { DRAFT_LIMITS, POLL, type ActionDetail, type DraftStatus, type ErrorAnswer } from '../../lib/drafts/shared.ts';
import type { PodNotice } from '../../lib/drafts/types.ts';
import type { D1Statement } from '../where-we-play/env.ts';
import { closeDraft } from './cleanup.ts';
import {
  bump,
  clearedHash,
  closeCapOf,
  comparedIds,
  comparedLine,
  guard,
  holdSeen,
  lineRead,
  lines,
  loadStatements,
  newIdDetail,
  parseLoad,
  stampStatement,
  type Load,
} from './db.ts';
import type { DraftsD1, DraftsEnv, Tools } from './env.ts';
import { isConstraintError, isMissingTable, markerRefusal, type HostEnvironment } from './http.ts';
import { hostSubject, limitOf, limitRead, limitReached, limitUpsert, retryAfterMs, type Limit } from './limits.ts';
import { logError } from './log.ts';

// ---------- the types every action module writes against (keep them stable) ----------

/** A value bound to SQL: ids as whole numbers, instants as UTC ISO text, JSON as text. */
export type SqlValue = string | number | null;

/**
 * One check of the guard (section 5, Guard lines): true lets the write land. `sql(first)` names the draft id as ?1
 * and binds `values`, in order, from ?first on, so a line sits anywhere in the guard and reads back alone as
 * `SELECT (sql(2))`. Build lines with `lines` in db.ts, so no table or column name ever comes from a request.
 */
export type Line = {
  sql: (first: number) => string;
  values: readonly SqlValue[];
};

/**
 * A line an action adds to its guard, and the refusal it gives when a failed batch reads it back false (classify step 6).
 * `held` (heldLine in db.ts): the line holds a value the decision found through its load, which the read set cannot
 * name (section 5, The guard), to the value loaded; read back false it is a moved compared value at classify step 5,
 * answered by mode, and its refusal is not used.
 */
export type Check = Line & { refusal: WriteRefusal; held?: true };

/**
 * A unique index an action leans on (classify step 7). `read` runs in the read-back batch; a row means the index
 * refused the batch, and `found` says what that means: a refusal (`name-taken` with the holder's playerId,
 * `other-player`, `seated`, `cube-twice`, `bad`), or 'retry' to decide again with fresh values (a door code or door
 * key clash; up to 5 times, then 503 `unavailable`).
 */
export type Unique = {
  read: D1Statement;
  found: (row: Record<string, unknown>) => WriteRefusal | 'retry';
};

/**
 * A scope stamp (section 5, Numbers): the column holding the version of the last write that changed the scope.
 * Ids are decimal text. In a plan's `stamps`, `stale` on a flight's input also marks a staged proposal stale.
 */
export type Scope =
  | { scope: 'draft' }
  | { scope: 'player'; playerId: string }
  | { scope: 'flight'; flightId: string; stale?: true }
  | { scope: 'proposal'; flightId: string }
  | { scope: 'overrides'; flightId: string }
  | { scope: 'entry'; flightId: string; playerId: string }
  | { scope: 'pod'; podId: string };

/**
 * One item of an action's read set (section 7, Stamps compared): a stamp, a flight's status as loaded, or a pod's four
 * timer columns. The guard holds each to the value loaded; a missing row loads as null, and decide refuses it.
 */
export type Compared = Scope | { scope: 'flight-status'; flightId: string } | { scope: 'timer'; podId: string };

/** A pod's timer columns as loaded. */
export type TimerColumns = { round: number; state: string; endsAt: string | null; remainingMs: number };

/** A compared item as loaded: a stamp, a flight status, the timer columns, or null when its row is missing. */
export type ComparedValue = number | string | TimerColumns | null;

/**
 * How a write is checked (section 5, Modes). `seen`: host decisions; every compared stamp must be at most `seen`.
 * `whole`: close and delete; drafts.version must equal `seen`. `fresh`: player writes and six host actions; when a
 * compared value moved, load and decide again once, then 503 `busy` (a player) or 409 `stale` (a host). `timer`:
 * the timer columns; when they moved, 409 `timer`.
 */
export type WriteMode = 'seen' | 'whole' | 'fresh' | 'timer';

/**
 * Who acts, with the hash their row is loaded by. `hold`: a player write through this browser's live hold, counted
 * per hold (`clean`: a contested hold is 409 `ask-host`). `device`: join and reattach, which load this browser's
 * live hold when there is one and count only `limit` (the `join` count by address for a join by typed code and for
 * every re-attach, by typed code or door key; null for a join by door key, which only the join flood counts).
 * `host`: a live link, counted per draft, the main host's link on a row of its own (`hostRole` for revoke, close and
 * delete). `rescue`: no link to load or guard (the host key and door code are checked before runWrite); counted per
 * draft with the co-host links.
 */
export type Actor =
  | { as: 'hold'; deviceHash: string; clean: boolean }
  | { as: 'device'; deviceHash: string; limit: Limit | null }
  | { as: 'host'; tokenHash: string; hostRole: boolean }
  | { as: 'rescue' };

/** What runWrite works with: the drafts database, settings, tools, the host environment, the slug, the actor, and what logError needs. */
export type WriteContext = {
  db: DraftsD1;
  env: DraftsEnv;
  tools: Tools;
  environment: HostEnvironment;
  /** The draft's slug from the URL; the load batch is keyed by it. */
  slug: string;
  actor: Actor;
  /** For logError, for example "POST /api/drafts/:slug/host". */
  route: string;
  /** Every secret the request carried (cookie token, host token, door code, door key, host key), masked when logged. */
  secrets: readonly unknown[];
};

/** The action as parsed: what it is, its id and body hash, its mode and read set, and the rows it decides from. */
export type WriteAction = {
  /** The action name, stored as draft_actions.kind, for example 'report' or 'start-round'. */
  kind: string;
  actionId: string;
  /** bodyHash(body); a body without one is 400 `bad` before this. */
  bodyHash: string;
  mode: WriteMode;
  /** Every host action but rescue: the version the host saw. Above the loaded version is 400 `bad`. */
  seen?: number;
  /** set-result, reopen-pod, finish-pod, set-pod-cube and rename-player: allowed for 7 days after close. */
  fixWindow?: boolean;
  /** The read set, in order: at most 8 items (section 7 names 3 at most), so the guard stays far under D1's 100 bound values. */
  compare?: readonly Compared[];
  /** Rows the decision reads, by name: statements bound with the slug as ?1 (DRAFT_BY_SLUG in db.ts), run in the load batch. */
  load?: Readonly<Record<string, D1Statement>>;
};

/** The draft row as loaded. */
export type DraftRow = {
  id: number;
  slug: string;
  title: string;
  status: DraftStatus;
  version: number;
  /** The draft stamp: settings, door, Cubes, host links. */
  changedVersion: number;
  doorCode: string | null;
  doorKey: string | null;
  doorOpen: boolean;
  playerCount: number;
  roundMinutes: number;
  practice: boolean;
  createdHow: 'key' | 'open';
  closesAt: string;
  closedAt: string | null;
  createdAt: string;
};

/** A live hold: the acting one, or for a `device` actor this browser's live hold in the draft. Ids are decimal text. */
export type HoldRow = { id: string; playerId: string; contested: boolean };

/** The acting host link, live. */
export type HostRow = { id: string; role: 'host' | 'cohost' };

/** What decide gets: one consistent load, after every early answer passed. */
export type Loaded = {
  /** The request's one clock reading. */
  now: Date;
  draft: DraftRow;
  hold: HoldRow | null;
  host: HostRow | null;
  /** Each item of `compare` as loaded, in its order. */
  compared: ComparedValue[];
  /** The rows of each statement in `load`, by name. */
  rows: Record<string, Record<string, unknown>[]>;
  /** 1, then 2 and on when a moved stamp or a code clash makes the pipeline decide again. */
  attempt: number;
};

/**
 * What a decision writes. The batch runs [limiter upsert, guard, bump, ...statements, stamps, new ids, the hold's
 * seen_at]. Statements carry `draft_id = ?1` and stamp with `changed_version = (SELECT version FROM drafts WHERE id = ?1)`,
 * the version the bump made; `stamps` adds a stamp statement for each scope listed.
 */
export type Plan<T = undefined> = {
  statements: D1Statement[];
  /** Extra guard lines (section 7, Extra guard lines), in the order classify reads them. */
  checks?: Check[];
  /** Unique indexes the statements lean on, for classify step 7. */
  uniques?: Unique[];
  /** Scopes this write changes (section 5, Numbers), stamped after the statements. */
  stamps?: Scope[];
  /** draft_actions.detail: ids and small values only (ActionDetail). */
  detail?: ActionDetail;
  /** draft_actions.flag for a player report hosts should check: contested, unheld, same-browser. */
  flag?: string | null;
  /** draft_actions columns; player, hold and host default to the acting hold or link. */
  row?: { playerId?: string | null; holdId?: string | null; hostId?: string | null; flightId?: string | null; podId?: string | null };
  /** Ids this write made, added to detail from the newest row of the draft: a new player's, Cube's or link's. */
  newIds?: ('playerId' | 'cubeId' | 'hostId')[];
  /** false for a close: the bump then leaves closes_at as it is. */
  slide?: boolean;
  notices?: PodNotice[];
  /** Passed back in the result. */
  data?: T;
};

/** A decision that changes nothing: nothing is written and the version stays (section 5, One write, one batch). */
export type Unchanged<T = undefined> = { nothing: true; notices?: PodNotice[]; data?: T };

/** A refusal as an action module returns it; the route adds the snapshot to a 409. */
export type WriteRefusal = Omit<ErrorAnswer, 'snapshot'>;

export type Decision<T = undefined> = Plan<T> | Unchanged<T> | WriteRefusal;

/** Pure code and the engine; called once per pass, so it must not count on being called only once. */
export type Decide<T = undefined> = (loaded: Loaded) => Decision<T> | Promise<Decision<T>>;

/** What runWrite gives back when nothing refused. The action module reads the snapshot and answers it. */
export type WriteResult<T = undefined> = {
  draftId: number;
  /** drafts.version after this write; as loaded when nothing was written; the landed write's when repeated. */
  version: number;
  /** This action id had landed before with the same body: answer the snapshot with `repeated: true`. */
  repeated: boolean;
  /** True when this call's batch landed. */
  wrote: boolean;
  /** The load the decision saw (for a repeated action, the load that found it). */
  loaded: Loaded;
  /** The rows each of the plan's statements returned, in order; none when nothing was written. */
  results: Record<string, unknown>[][];
  notices: PodNotice[];
  data: T | undefined;
};

// ---------- the pipeline ----------

const DAY_MS = 86_400_000;
/** Fresh writes try twice in all (section 5, Classifying a failed batch). */
const MOVED_RETRIES = 1;
/** A door code or door key clash is tried again with fresh values up to 5 times (section 3, Collisions). */
const CLASH_RETRIES = 5;
/** Each pass decides and runs one batch: the first, one fresh retry, and the clash retries. */
const MAX_PASSES = 1 + MOVED_RETRIES + CLASH_RETRIES;
/** The longest read set an action may name. */
const MAX_COMPARED = 8;

/** What the early answers (and classify steps 1 to 4) decide. */
type Gate =
  | { kind: 'go'; draft: DraftRow }
  | { kind: 'refuse'; refusal: WriteRefusal }
  | { kind: 'repeated'; draft: DraftRow; version: number }
  | { kind: 'expired'; draft: DraftRow };

/** What classify decides about a failed batch. */
type Verdict =
  | { kind: 'refuse'; refusal: WriteRefusal; log: boolean }
  | { kind: 'repeated'; load: Load; draft: DraftRow; version: number }
  | { kind: 'retry'; why: 'moved' | 'clash'; load: Load };

const refused = (error: string): Gate => ({ kind: 'refuse', refusal: { error } });

/** The instant 7 days before now: the fix window (section 2). */
const weekBefore = (now: Date) => new Date(now.getTime() - DRAFT_LIMITS.fixWindowDays * DAY_MS).toISOString();

/**
 * Runs one write (section 5, One write, one batch): free checks, the load, the early answers, `decide`, the batch,
 * and on a failed batch the read-back and classify steps 1 to 8, with one more try for a `fresh` write whose
 * compared values moved and up to 5 for a code clash. A draft found live past closes_at is closed first (a system
 * action); then the write is refused `closed`, unless it is a fix-window action, which goes ahead. Nothing a person
 * can cause throws: a database error is logged with the draft id and answered `unavailable`, missing tables
 * `not-set-up`. Never builds a snapshot.
 */
export async function runWrite<T = undefined>(ctx: WriteContext, action: WriteAction, decide: Decide<T>): Promise<WriteResult<T> | WriteRefusal> {
  const now = ctx.tools.now;
  if (!wellFormed(action)) return { error: 'bad' };
  let draftId: number | null = null;
  try {
    let load = await readLoad(ctx, action);
    let closedHere = false;
    let moves = 0;
    let clashes = 0;
    for (let pass = 1; pass <= MAX_PASSES; pass += 1) {
      let gate = admit(ctx, action, load, now);
      if (gate.kind === 'expired' && !closedHere) {
        closedHere = true;
        await closeDraft(ctx.db, gate.draft, now, ctx.environment);
        if (!action.fixWindow) return { error: 'closed' };
        load = await readLoad(ctx, action);
        gate = admit(ctx, action, load, now);
      }
      if (gate.kind === 'expired') return { error: 'closed' };
      if (gate.kind === 'refuse') return gate.refusal;
      const id = gate.draft.id;
      draftId = id;
      const loaded = loadedOf(load, gate.draft, now, pass);
      if (gate.kind === 'repeated') return repeatedResult<T>(loaded, gate.version);
      const early = seenProblem(action, gate.draft, load);
      if (early) return early;

      const decision = await decide(loaded);
      if ('error' in decision) return decision;
      if ('nothing' in decision) {
        return { draftId: id, version: gate.draft.version, repeated: false, wrote: false, loaded, results: [], notices: decision.notices ?? [], data: decision.data };
      }
      const limit = await limitFor(ctx, loaded);
      const write = compose(ctx, action, load, loaded, decision, limit);
      try {
        const answers = await ctx.db.batch(write.statements);
        const bumped = answers[write.bumpAt]?.results[0]?.version;
        return {
          draftId: id,
          version: typeof bumped === 'number' ? bumped : gate.draft.version + 1,
          repeated: false,
          wrote: true,
          loaded,
          results: answers.slice(write.planAt, write.planAt + decision.statements.length).map((answer) => answer.results ?? []),
          notices: decision.notices ?? [],
          data: decision.data,
        };
      } catch (err) {
        const verdict = await classify(ctx, action, load, id, decision, limit, err);
        if (verdict.kind === 'repeated') return repeatedResult<T>(loadedOf(verdict.load, verdict.draft, now, pass), verdict.version);
        if (verdict.kind === 'refuse') {
          if (verdict.log) await logError(ctx.db, ctx.route, err, draftId, now, ctx.environment, ctx.secrets);
          return verdict.refusal;
        }
        if (verdict.why === 'moved') {
          if (moves >= MOVED_RETRIES) return ctx.actor.as === 'hold' || ctx.actor.as === 'device' ? { error: 'busy', retryAfterMs: POLL.busyRetryMs } : { error: 'stale' };
          moves += 1;
        } else {
          if (clashes >= CLASH_RETRIES) {
            await logError(ctx.db, ctx.route, err, draftId, now, ctx.environment, ctx.secrets);
            return { error: 'unavailable' };
          }
          clashes += 1;
        }
        // The read-back holds a whole load, so the next pass decides from it without reading again.
        load = verdict.load;
      }
    }
    return { error: 'unavailable' };
  } catch (err) {
    if (isMissingTable(err)) {
      console.error(`Drafts: ${ctx.route} found no drafts tables; apply the drafts migration (docs/drafts/SETUP.md).`);
      return { error: 'not-set-up' };
    }
    await logError(ctx.db, ctx.route, err, draftId, now, ctx.environment, ctx.secrets);
    return { error: 'unavailable' };
  }
}

/** Free checks before any read: the action id, the body hash, `seen` where the mode needs it, and the read set and its ids. */
function wellFormed(action: WriteAction): boolean {
  if (!isActionId(action.actionId) || typeof action.kind !== 'string' || action.kind === '') return false;
  if (typeof action.bodyHash !== 'string' || action.bodyHash === '') return false;
  const seen = action.seen;
  if (seen !== undefined && !(Number.isSafeInteger(seen) && seen >= 1)) return false;
  if ((action.mode === 'seen' || action.mode === 'whole') && seen === undefined) return false;
  const compare = action.compare ?? [];
  return compare.length <= MAX_COMPARED && compare.every((item) => comparedIds(item).every((id) => isId(id)));
}

async function readLoad(ctx: WriteContext, action: WriteAction): Promise<Load> {
  return parseLoad(await ctx.db.batch(loadStatements(ctx.db, ctx.slug, ctx.actor, action)), ctx.actor, action);
}

/**
 * Section 5 step 3 up to the actor, and classify steps 1 to 4, in order: this action id's row (repeated or
 * id-reused), the marker, the draft and whether it is open for this action, the actor. `heldId` (classify only) is
 * the hold the guard named: a different live hold means that one was released.
 */
function admit(ctx: WriteContext, action: WriteAction, load: Load, now: Date, heldId?: string): Gate {
  const draft = load.draft;
  if (load.action && draft) {
    // Close clears a ballot's hash (section 4), so a ballot sent again after close is matched by its kind alone.
    const same = load.action.bodyHash === action.bodyHash || load.action.bodyHash === clearedHash(action.kind);
    return same ? { kind: 'repeated', draft, version: load.action.versionAfter } : refused('id-reused');
  }
  const problem = markerRefusal(load.marker, ctx.environment);
  if (problem) return refused(problem);
  if (!draft) return refused('gone');
  if (draft.status === 'live' && draft.closesAt <= now.toISOString()) return { kind: 'expired', draft };
  const fixable = action.fixWindow === true && draft.status === 'closed' && draft.closedAt !== null && draft.closedAt > weekBefore(now);
  if (draft.status !== 'live' && !fixable) return refused('closed');
  const { actor } = ctx;
  if (actor.as === 'hold') {
    if (!load.hold || (heldId !== undefined && load.hold.id !== heldId)) return refused('not-joined');
    if (actor.clean && load.hold.contested) return refused('ask-host');
  }
  if (actor.as === 'host') {
    if (!load.host || load.host.revoked) return refused('host');
    if (actor.hostRole && load.host.role !== 'host') return refused('host-role');
  }
  return { kind: 'go', draft };
}

/** The rest of step 3: `seen` above the loaded version is 400 `bad`; then the `whole` and `seen` checks give 409 `stale`. */
function seenProblem(action: WriteAction, draft: DraftRow, load: Load): WriteRefusal | null {
  const seen = action.seen;
  if (seen === undefined) return null;
  if (seen > draft.version) return { error: 'bad' };
  if (action.mode === 'whole' && draft.version !== seen) return { error: 'stale' };
  if (action.mode === 'seen') {
    const compare = action.compare ?? [];
    for (let i = 0; i < compare.length; i += 1) {
      const value = load.compared[i];
      if (compare[i].scope !== 'flight-status' && typeof value === 'number' && value > seen) return { error: 'stale' };
    }
  }
  return null;
}

function loadedOf(load: Load, draft: DraftRow, now: Date, attempt: number): Loaded {
  const host = load.host ? { id: load.host.id, role: load.host.role } : null;
  return { now, draft, hold: load.hold, host, compared: load.compared, rows: load.rows, attempt };
}

function repeatedResult<T>(loaded: Loaded, version: number): WriteResult<T> {
  return { draftId: loaded.draft.id, version, repeated: true, wrote: false, loaded, results: [], notices: [], data: undefined };
}

/**
 * The count this write adds to (section 3, Rate limits): per hold for a player; per draft for a host or a rescue, the
 * main host's link on a row of its own; the device's own for join and reattach.
 */
async function limitFor(ctx: WriteContext, loaded: Loaded): Promise<Limit | null> {
  const { actor, env, tools } = ctx;
  if (actor.as === 'hold' && loaded.hold) return limitOf(env, 'player', loaded.hold.id, tools.now);
  if (actor.as === 'host' || actor.as === 'rescue') {
    return limitOf(env, 'host', hostSubject(loaded.draft.id, actor.as === 'host' && loaded.host?.role === 'host'), tools.now);
  }
  if (actor.as === 'device') return actor.limit;
  return null;
}

/** Decimal id text as a bound integer, or null. */
const idOf = (id: string | null | undefined): number | null => (typeof id === 'string' && isId(id) ? Number(id) : null);

/** The batch: [limiter upsert, guard, bump, ...statements, stamps, new ids, the hold's seen_at]. */
function compose(ctx: WriteContext, action: WriteAction, load: Load, loaded: Loaded, plan: Plan<unknown>, limit: Limit | null) {
  const { db, actor } = ctx;
  const { draft, now } = loaded;
  const at = now.toISOString();
  const held = actor.as === 'hold' ? loaded.hold : null;
  // A fix decided on the live draft keeps the live line, so a close landing before its batch refuses it (section 5, The guard).
  const checks: Line[] = [action.fixWindow && draft.status === 'closed' ? lines.fixable(at, weekBefore(now)) : lines.live(at)];
  if (action.mode === 'whole') checks.push(lines.whole(action.seen ?? 0));
  if (held && actor.as === 'hold') checks.push(lines.hold(held.id, held.playerId, actor.clean));
  if (loaded.host && actor.as === 'host') checks.push(lines.host(loaded.host.id, actor.hostRole));
  if (limit) checks.push(lines.limit(limit));
  const compare = action.compare ?? [];
  for (let i = 0; i < compare.length; i += 1) checks.push(comparedLine(compare[i], load.compared[i] ?? null));
  checks.push(...(plan.checks ?? []));

  const row = plan.row ?? {};
  const statements: D1Statement[] = limit ? [limitUpsert(db, limit)] : [];
  statements.push(
    guard(
      db,
      {
        draftId: draft.id,
        actionKey: action.actionId,
        kind: action.kind,
        actor: actor.as === 'host' || actor.as === 'rescue' ? 'host' : 'player',
        playerId: idOf(row.playerId !== undefined ? row.playerId : held?.playerId),
        holdId: idOf(row.holdId !== undefined ? row.holdId : held?.id),
        hostId: idOf(row.hostId !== undefined ? row.hostId : loaded.host?.id),
        flightId: idOf(row.flightId),
        podId: idOf(row.podId),
        base: action.mode === 'seen' || action.mode === 'whole' ? (action.seen ?? draft.version) : draft.version,
        environment: ctx.environment,
        bodyHash: action.bodyHash,
        detail: JSON.stringify(plan.detail ?? {}),
        flag: plan.flag ?? null,
        now: at,
      },
      checks,
    ),
  );
  const bumpAt = statements.length;
  statements.push(bump(db, draft.id, now, plan.slide === false ? null : closeCapOf(draft.createdAt)));
  const planAt = statements.length;
  statements.push(...plan.statements);
  for (const scope of plan.stamps ?? []) statements.push(stampStatement(db, draft.id, scope));
  for (const field of plan.newIds ?? []) statements.push(newIdDetail(db, draft.id, action.actionId, field));
  if (held) statements.push(holdSeen(db, draft.id, held.id, at));
  return { statements, bumpAt, planAt };
}

/**
 * Classifies a failed batch (section 5): reads back, in one batch, a whole load (this action id's row, the marker,
 * the draft, the actor, the read set and the action's rows), the limiter row, each extra line and each unique read,
 * then answers by steps 1 to 8 in order. Only the phrase "constraint failed" is read from the error (step 8);
 * anything else is thrown to runWrite, which logs it and answers `unavailable`.
 */
async function classify(ctx: WriteContext, action: WriteAction, prev: Load, draftId: number, plan: Plan<unknown>, limit: Limit | null, err: unknown): Promise<Verdict> {
  const { db } = ctx;
  const now = ctx.tools.now;
  const loadAll = loadStatements(db, ctx.slug, ctx.actor, action);
  const checks = plan.checks ?? [];
  const uniques = plan.uniques ?? [];
  const extra: D1Statement[] = [...(limit ? [limitRead(db, limit)] : []), ...checks.map((check) => lineRead(db, draftId, check)), ...uniques.map((unique) => unique.read)];
  const answers = await db.batch([...loadAll, ...extra]);
  const back = parseLoad(answers.slice(0, loadAll.length), ctx.actor, action);
  const rest = answers.slice(loadAll.length);

  // Steps 1 to 4: the action row, the marker, the draft (gone, or not open for this action), the actor.
  const gate = admit(ctx, action, back, now, ctx.actor.as === 'hold' ? prev.hold?.id : undefined);
  if (gate.kind === 'repeated') return { kind: 'repeated', load: back, draft: gate.draft, version: gate.version };
  if (gate.kind === 'refuse') return { kind: 'refuse', refusal: gate.refusal, log: false };
  if (gate.kind === 'expired') return { kind: 'refuse', refusal: { error: 'closed' }, log: false };
  if (gate.draft.id !== draftId) return { kind: 'refuse', refusal: { error: 'gone' }, log: false };

  // Step 4, last: the hourly count, read back without this write. Before the stamps: a write past its limit cannot
  // land this hour, so deciding it again, or answering stale or busy for the page to send again, only spends requests.
  let at = 0;
  if (limit) {
    const count = rest[at]?.results[0]?.count;
    at += 1;
    if (limitReached(limit, count)) return { kind: 'refuse', refusal: { error: 'slow', retryAfterMs: retryAfterMs(now) }, log: false };
  }

  // Each extra line as read back: true when it holds.
  const holds = checks.map((_, i) => Number(rest[at + i]?.results[0]?.ok) === 1);
  at += checks.length;

  // Step 5: a compared value moved (a held line read back false among them), or a close landed under a fix decided
  // live, by mode; a timer column moved, `timer`.
  const moved = movedBetween(action, prev, back) ?? (checks.some((check, i) => check.held === true && !holds[i]) ? 'stamp' : null);
  if (moved === 'timer' || (moved === 'stamp' && action.mode === 'timer')) return { kind: 'refuse', refusal: { error: 'timer' }, log: false };
  if (moved === 'stamp') return action.mode === 'fresh' ? { kind: 'retry', why: 'moved', load: back } : { kind: 'refuse', refusal: { error: 'stale' }, log: false };

  // Step 6: the action's extra lines in its own order (a held line was read at step 5).
  for (let i = 0; i < checks.length; i += 1) {
    if (checks[i].held !== true && !holds[i]) return { kind: 'refuse', refusal: checks[i].refusal, log: false };
  }

  // Step 7: the unique indexes the write leans on.
  for (const unique of uniques) {
    const row = rest[at]?.results[0];
    at += 1;
    if (!row) continue;
    const found = unique.found(row);
    return found === 'retry' ? { kind: 'retry', why: 'clash', load: back } : { kind: 'refuse', refusal: found, log: false };
  }

  // Step 8: nothing explains it.
  if (isConstraintError(err)) return { kind: 'refuse', refusal: { error: 'conflict' }, log: true };
  throw err;
}

/**
 * Whether a compared value moved between the load and the read-back: 'timer' for timer columns, 'stamp' for the rest,
 * the version in `whole` mode, and the draft's status for a fix-window action decided on the live draft.
 */
function movedBetween(action: WriteAction, prev: Load, back: Load): 'stamp' | 'timer' | null {
  if (action.mode === 'whole' && back.draft?.version !== action.seen) return 'stamp';
  if (action.fixWindow && prev.draft?.status === 'live' && back.draft?.status !== 'live') return 'stamp';
  const compare = action.compare ?? [];
  for (let i = 0; i < compare.length; i += 1) {
    if (!sameValue(prev.compared[i] ?? null, back.compared[i] ?? null)) return compare[i].scope === 'timer' ? 'timer' : 'stamp';
  }
  return null;
}

function sameValue(a: ComparedValue, b: ComparedValue): boolean {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  return a.round === b.round && a.state === b.state && a.endsAt === b.endsAt && a.remainingMs === b.remainingMs;
}
