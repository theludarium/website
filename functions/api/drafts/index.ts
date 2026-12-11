// POST /api/drafts: start a Cube draft. The page sends the Cubes, a host token it made, the host key or nothing (by
// creation mode), the human check, and the host's handle when they play; the answer is the new draft's snapshot.
// Spec: docs/drafts/DATA-AND-API.md section 7 (Routes); the work is in src/server/drafts/create.ts.
import { createDraft } from '../../../src/server/drafts/create.ts';
import type { DraftsContext } from '../../../src/server/drafts/env.ts';
import { answer, hostEnvironment, isMissingTable, liveTools, platformOf, readBody, readCookie, refuse, subjectOf } from '../../../src/server/drafts/http.ts';
import { logError } from '../../../src/server/drafts/log.ts';
import { isCrossSiteWrite } from '../../../src/server/where-we-play/access.ts';

const ROUTE = 'POST /api/drafts';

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
    const facts = { cookie, environment, subject: subjectOf(request), ip: request.headers.get('CF-Connecting-IP'), platform: platformOf(request) };
    // The marker is checked inside, in the create's first database batch (the host key count in key mode).
    const result = await createDraft(draftsDb, env.DB, env, body, facts, liveTools(now));
    if ('error' in result) return refuse(result);
    return answer(result.answer, 200, result.cookie ? { 'Set-Cookie': result.cookie } : {});
  } catch (err) {
    // createDraft logs what it catches; this is only for an error thrown outside it.
    if (isMissingTable(err)) {
      console.error(`Drafts: ${ROUTE} found a table missing; apply the migrations (docs/drafts/SETUP.md).`);
      return refuse({ error: 'not-set-up' });
    }
    await logError(draftsDb, ROUTE, err, null, now, environment, [cookie, env.DRAFTS_HOST_KEY]);
    return refuse({ error: 'unavailable' });
  }
}
