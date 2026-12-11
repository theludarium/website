// GET /api/drafts/:slug/version: the poll, one indexed row with the version, the effective status and the poll floor.
// It reads no cookie and no header, and it is the one drafts route that does not check the environment marker.
// Spec: docs/drafts/DATA-AND-API.md sections 7 (Routes) and 8; the work is in src/server/drafts/view.ts.
import type { DraftsContext } from '../../../../src/server/drafts/env.ts';
import { answer, hostEnvironment, isMissingTable, refuse } from '../../../../src/server/drafts/http.ts';
import { logError } from '../../../../src/server/drafts/log.ts';
import { versionAnswer } from '../../../../src/server/drafts/view.ts';

const ROUTE = 'GET /api/drafts/:slug/version';

export async function onRequestGet({ request, env, params }: DraftsContext): Promise<Response> {
  const now = new Date();
  const draftsDb = env.DRAFTS_DB;
  if (!draftsDb) {
    console.error(`Drafts: ${ROUTE} needs the DRAFTS_DB binding (docs/drafts/SETUP.md).`);
    return refuse({ error: 'not-set-up' });
  }
  try {
    const result = await versionAnswer(draftsDb, env, typeof params.slug === 'string' ? params.slug : '', now);
    return 'error' in result ? refuse(result) : answer(result);
  } catch (err) {
    if (isMissingTable(err)) {
      console.error(`Drafts: ${ROUTE} found no drafts tables; apply the drafts migration (docs/drafts/SETUP.md).`);
      return refuse({ error: 'not-set-up' });
    }
    await logError(draftsDb, ROUTE, err, null, now, hostEnvironment(request), []);
    return refuse({ error: 'unavailable' });
  }
}
