// DELETE /api/where-we-play/admin/drafts/:id: deletes one draft and everything in it, after the admin middleware
// (cross-site, Access, the DB check, no-store). Answers { deleted: id }, or a sentence.
// Spec: docs/drafts/DATA-AND-API.md sections 7 (Owner routes) and 9 (Previews).
import { DELETE_ROUTE, OWNER_ERRORS, ownerDelete } from '../../../../../src/server/drafts/admin.ts';
import type { DraftsContext } from '../../../../../src/server/drafts/env.ts';
import { answer, hostEnvironment } from '../../../../../src/server/drafts/http.ts';
import { logError } from '../../../../../src/server/drafts/log.ts';

export async function onRequestDelete({ request, env, params }: DraftsContext<{ id: string }>): Promise<Response> {
  const now = new Date();
  const environment = hostEnvironment(request);
  try {
    const result = await ownerDelete(env.DRAFTS_DB, params.id, environment, now);
    return 'error' in result ? answer({ error: result.error }, result.status) : answer(result);
  } catch (err) {
    await logError(env.DRAFTS_DB, DELETE_ROUTE, err, null, now, environment, []);
    return answer({ error: OWNER_ERRORS.failed }, 503);
  }
}
