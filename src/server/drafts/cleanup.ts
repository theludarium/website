// Closing a draft as the server's own action, freezing a closed draft once its fix window has passed, and the
// clean-up run that does both for at most 10 drafts each and then tidies the limiter. A marker mismatch writes nothing.
// Spec: docs/drafts/DATA-AND-API.md sections 2 (Draft, Closing), 4 (What is cleared or deleted) and 9 (Clean-up).
import { DRAFT_LIMITS } from '../../lib/drafts/shared.ts';
import type { D1Statement } from '../where-we-play/env.ts';
import { CLEANUP_DRAFTS, bump, closeStatements, deleteUnkept, dueToClose, dueToFreeze, freezeStatements, guard, lines, readMarker } from './db.ts';
import type { DraftsD1 } from './env.ts';
import { isConstraintError, markerProblem, type HostEnvironment } from './http.ts';
import { tidyLimits } from './limits.ts';
import type { Line, Plan } from './write.ts';

const DAY_MS = 86_400_000;

/** draft_actions.body_hash of a system action, which has no body. Clients cannot send a `system-` id. */
const SYSTEM_BODY = 'system';

/** What one clean-up run did (OwnerList.cleanup when it did not fail). */
export type CleanupCounts = {
  /** Live drafts past their close, now closed. */
  closed: number;
  /** Closed drafts past the fix window, now frozen. */
  frozen: number;
  /** Drafts past the fix window that never fired, and practice drafts, now deleted. */
  deleted: number;
};

/** A draft as clean-up and runWrite know it when they close or freeze it. */
export type DraftRef = { id: number; version: number };

/**
 * The host's `close` (mode whole, host role): the close steps, with the bump's slide off so closes_at stays as it
 * was. A host action's decide returns it, with its detail added.
 */
export function closePlan(db: DraftsD1, draftId: number, now: Date): Plan {
  return { statements: closeStatements(db, draftId, now), slide: false };
}

/**
 * Closes a draft that is live past its closes_at, as the system action `system-close-<id>`: one batch of the guard
 * (the marker, and live and due), the bump, and the close steps. True when this call closed it; false when the
 * guard refused (another clean-up or a host closed it first, it is not due, or the marker does not match), which
 * writes nothing. Any other error is thrown.
 */
export function closeDraft(db: DraftsD1, draft: DraftRef, now: Date, env: HostEnvironment): Promise<boolean> {
  return systemWrite(db, draft, 'close', lines.closeDue(now.toISOString()), closeStatements(db, draft.id, now), now, env);
}

/** Freezes a draft closed at least 7 days ago, as `system-freeze-<id>`: holds and host links deleted, status frozen, version bumped. */
function freezeDraft(db: DraftsD1, draft: DraftRef, now: Date, env: HostEnvironment): Promise<boolean> {
  return systemWrite(db, draft, 'freeze', lines.freezeDue(weekBefore(now)), freezeStatements(db, draft.id), now, env);
}

const weekBefore = (now: Date) => new Date(now.getTime() - DRAFT_LIMITS.fixWindowDays * DAY_MS).toISOString();

/** One system action: [guard, bump with no slide, ...statements]. Its key makes two racing clean-ups write once. */
async function systemWrite(db: DraftsD1, draft: DraftRef, kind: 'close' | 'freeze', due: Line, statements: D1Statement[], now: Date, env: HostEnvironment): Promise<boolean> {
  const at = now.toISOString();
  const row = {
    draftId: draft.id,
    actionKey: `system-${kind}-${draft.id}`,
    kind,
    actor: 'system' as const,
    playerId: null,
    holdId: null,
    hostId: null,
    flightId: null,
    podId: null,
    base: draft.version,
    environment: env,
    bodyHash: SYSTEM_BODY,
    detail: '{}',
    flag: null,
    now: at,
  };
  try {
    await db.batch([guard(db, row, [due]), bump(db, draft.id, now, null), ...statements]);
    return true;
  } catch (err) {
    if (isConstraintError(err)) return false;
    throw err;
  }
}

/**
 * Clean-up (section 9), `env` the host environment. One batch reads the marker and what is due; on a mismatch
 * nothing is written. Then: close at most 10 live drafts past their close, soonest first; for at most 10 drafts
 * closed 7 or more days ago, oldest first, delete those that never fired and every practice draft, and freeze the
 * rest; then delete limiter rows older than 2 hours. Callers run it in their own try: a database error is thrown.
 */
export async function cleanUp(draftsDb: DraftsD1, now: Date, env: HostEnvironment): Promise<CleanupCounts> {
  const counts: CleanupCounts = { closed: 0, frozen: 0, deleted: 0 };
  const weekAgo = weekBefore(now);
  const [marker, closing, freezing] = await draftsDb.batch([readMarker(draftsDb), dueToClose(draftsDb, now.toISOString()), dueToFreeze(draftsDb, weekAgo)]);
  if (markerProblem(marker?.results[0]?.value, env)) return counts;

  for (const row of (closing?.results ?? []).slice(0, CLEANUP_DRAFTS)) {
    if (await closeDraft(draftsDb, { id: Number(row.id), version: Number(row.version) }, now, env)) counts.closed += 1;
  }
  for (const row of (freezing?.results ?? []).slice(0, CLEANUP_DRAFTS)) {
    const draft = { id: Number(row.id), version: Number(row.version) };
    if (Number(row.is_practice) === 1 || Number(row.fired) !== 1) {
      const gone = await deleteUnkept(draftsDb, draft.id, weekAgo, env).all();
      if (gone.results.length > 0) counts.deleted += 1;
    } else if (await freezeDraft(draftsDb, draft, now, env)) {
      counts.frozen += 1;
    }
  }
  await tidyLimits(draftsDb, now, env).run();
  return counts;
}
