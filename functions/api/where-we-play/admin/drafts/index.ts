// GET /api/where-we-play/admin/drafts: the owner list, after the admin middleware (cross-site, Access, the DB check,
// no-store): setup checks in plain sentences, a clean-up run, and the newest drafts and errors.
// Spec: docs/drafts/DATA-AND-API.md sections 7 (Owner routes), 9 and 13 (step 7).
import { LIST_ROUTE, OWNER_ERRORS, ownerList } from '../../../../../src/server/drafts/admin.ts';
import type { DraftsContext } from '../../../../../src/server/drafts/env.ts';
import { answer, hostEnvironment } from '../../../../../src/server/drafts/http.ts';
import { logError } from '../../../../../src/server/drafts/log.ts';

export async function onRequestGet({ request, env }: DraftsContext): Promise<Response> {
  const now = new Date();
  const environment = hostEnvironment(request);
  try {
    return answer(await ownerList(env.DRAFTS_DB, env, environment, now));
  } catch (err) {
    await logError(env.DRAFTS_DB, LIST_ROUTE, err, null, now, environment, []);
    return answer({ error: OWNER_ERRORS.failed }, 503);
  }
}
