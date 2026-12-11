// The drafts error log: a thrown error goes to the console and, when the marker matches, into draft_errors
// (newest 500 kept), with secrets and token-like runs masked. Never throws. All draft_errors writes.
// Spec: docs/drafts/SPEC.md; DATA-AND-API.md sections 4 (draft_errors) and 9 (Error log).
import type { DraftsD1 } from './env.ts';
import type { HostEnvironment } from './http.ts';

/** draft_errors.detail is cut to this many characters. */
const DETAIL_LENGTH = 300;

/** Runs of base64url this long or longer are masked as tokens: device and host tokens, hashes. */
const TOKEN_RUN = /[A-Za-z0-9_-]{40,}/g;

/**
 * `text` with every secret replaced by [secret], longest first so a secret inside another goes
 * whole, then every run of 40 or more base64url characters by [token]. Secrets that are not
 * text, or are empty, are skipped.
 */
function masked(text: string, secrets: readonly unknown[]): string {
  const known = secrets.filter((secret): secret is string => typeof secret === 'string' && secret !== '').sort((a, b) => b.length - a.length);
  let out = text;
  for (const secret of known) out = out.split(secret).join('[secret]');
  return out.replace(TOKEN_RUN, '[token]');
}

/** The message of anything thrown, and its stack when it has one, both as text. */
function described(err: unknown): { message: string; stack: string } {
  try {
    const message = err instanceof Error ? String(err.message) : String(err);
    const stack = err instanceof Error && typeof err.stack === 'string' && err.stack ? err.stack : message;
    return { message, stack };
  } catch {
    return { message: 'unreadable error', stack: 'unreadable error' };
  }
}

/** Cut to `length` characters without leaving half of a surrogate pair at the end. */
function cut(text: string, length: number): string {
  const out = text.slice(0, length);
  return /[\uD800-\uDBFF]$/.test(out) ? out.slice(0, -1) : out;
}

/**
 * Logs a thrown error: one console.error line (route and the masked stack), then one batch that
 * inserts { route, code: 'thrown', detail, draft_id } only when the marker equals `env`, the host
 * environment of the request, and trims the table to its newest 500 rows. `detail` is the masked
 * message cut to 300 characters. `secrets` are every secret this request carried, as read: the
 * cookie token, the host token, the door code, the door key and the host key (anything that is
 * not text is skipped). Never throws; with no database, or one that fails, only the console line
 * is left.
 */
export async function logError(
  draftsDb: DraftsD1 | undefined,
  route: string,
  err: unknown,
  draftId: number | null,
  now: Date,
  env: HostEnvironment,
  secrets: readonly unknown[],
): Promise<void> {
  try {
    const { message, stack } = described(err);
    console.error(`Drafts: ${route} failed`, masked(stack, secrets));
    if (!draftsDb) return;
    const detail = cut(masked(message, secrets), DETAIL_LENGTH);
    await draftsDb.batch([
      draftsDb
        .prepare(
          `INSERT INTO draft_errors (route, code, detail, draft_id, created_at)
           SELECT ?1, 'thrown', ?2, ?3, ?4 WHERE (SELECT value FROM draft_meta WHERE name = 'environment') = ?5`,
        )
        .bind(route, detail, Number.isSafeInteger(draftId) ? draftId : null, now.toISOString(), env),
      // The trim checks the marker too, so a mismatch writes nothing at all.
      draftsDb
        .prepare(
          `DELETE FROM draft_errors WHERE id <= (SELECT max(id) FROM draft_errors) - 500
             AND (SELECT value FROM draft_meta WHERE name = 'environment') = ?1`,
        )
        .bind(env),
    ]);
  } catch {
    // A failing database or a missing table leaves only the console line.
  }
}
