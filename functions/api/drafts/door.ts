// POST /api/drafts/door: the draft a typed door code or a door key leads to, so the page can ask for a handle.
// Typed codes are counted and given back when they match; keys are never counted.
// Spec: docs/drafts/DATA-AND-API.md sections 3 (Door code and door key, Rate limits) and 7 (Routes); the work is in src/server/drafts/players.ts.
import type { DraftsContext } from '../../../src/server/drafts/env.ts';
import { answer, hostEnvironment, isMissingTable, liveTools, readBody, readCookie, refuse, subjectOf } from '../../../src/server/drafts/http.ts';
import { logError } from '../../../src/server/drafts/log.ts';
import { doorLookup } from '../../../src/server/drafts/players.ts';
import { isCrossSiteWrite } from '../../../src/server/where-we-play/access.ts';

const ROUTE = 'POST /api/drafts/door';

export async function onRequestPost({ request, env }: DraftsContext): Promise<Response> {
  const now = new Date();
  const draftsDb = env.DRAFTS_DB;
  if (!draftsDb) {
    console.error(`Drafts: ${ROUTE} needs the DRAFTS_DB binding (docs/drafts/SETUP.md).`);
    return refuse({ error: 'not-set-up' });
  }
  const environment = hostEnvironment(request);
  const cookie = readCookie(request);
  try {
    if (isCrossSiteWrite(request)) return refuse({ error: 'cross-site' });
    const body = await readBody(request);
    if (!body) return refuse({ error: 'bad' });
    const result = await doorLookup(draftsDb, env, body, { cookie, environment, subject: subjectOf(request) }, liveTools(now));
    return 'error' in result ? refuse(result) : answer(result);
  } catch (err) {
    if (isMissingTable(err)) {
      console.error(`Drafts: ${ROUTE} found no drafts tables; apply the drafts migration (docs/drafts/SETUP.md).`);
      return refuse({ error: 'not-set-up' });
    }
    await logError(draftsDb, ROUTE, err, null, now, environment, [cookie]);
    return refuse({ error: 'unavailable' });
  }
}
