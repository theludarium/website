// What the drafts server reads from the Pages project and from the world: the drafts database,
// its settings, the tools a request hands down, and the slice of the request context routes use.
// Spec: docs/drafts/SPEC.md; DATA-AND-API.md section 8 (these types as written there) and section 11.
import type { D1Statement, WwpEnv } from '../where-we-play/env.ts';

/** D1 as drafts use it: the site's D1Statement, and a batch that says what each statement returned (rows for SELECT and RETURNING). */
export interface DraftsD1 {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<{ results: Record<string, unknown>[]; success: boolean; meta: { changes?: number; last_row_id?: number } }[]>;
}

/** The site's env plus the drafts bindings. Every field may be missing; routes check. */
export interface DraftsEnv extends WwpEnv {
  DRAFTS_DB?: DraftsD1;
  /** Secret, 24 characters or more, for key mode and rescue. */
  DRAFTS_HOST_KEY?: string;
  /** key (default), open or closed. */
  DRAFTS_CREATE?: string;
  /** Text holding a whole number; held to 2,000 to 60,000. */
  DRAFTS_POLL_MS?: string;
}

/** What the server reads from the world, injected so tests control it. The snapshot cache lives in cache.ts. */
export type Tools = {
  /** The request's one clock reading. */
  now: Date;
  /** Fills the array with random bytes: crypto.getRandomValues in production, seeded in tests. */
  random: (bytes: Uint8Array) => Uint8Array;
  /** For Turnstile; mocked in tests. */
  fetch: typeof fetch;
};

/** The part of a Pages context the drafts routes use. Tests build one by hand. */
export interface DraftsContext<Params = Record<string, string>> {
  request: Request;
  env: DraftsEnv;
  params: Params;
}
