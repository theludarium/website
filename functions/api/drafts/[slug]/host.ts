// POST /api/drafts/:slug/host: a host action through a live link in X-Drafts-Host, or rescue, which comes with no
// header. The answer is the draft's fresh snapshot for that link, as every write's is.
// Spec: docs/drafts/DATA-AND-API.md sections 3 (Host links, Rescue) and 7 (Routes, Host actions); the work is in src/server/drafts/host.ts.
import { HOST_HEADER } from '../../../../src/lib/drafts/shared.ts';
import type { DraftsContext } from '../../../../src/server/drafts/env.ts';
import { hostAction } from '../../../../src/server/drafts/host.ts';
import { answer, hostEnvironment, isMissingTable, liveTools, readBody, readCookie, readHostToken, refuse, subjectOf } from '../../../../src/server/drafts/http.ts';
import { logError } from '../../../../src/server/drafts/log.ts';
import { isCrossSiteWrite } from '../../../../src/server/where-we-play/access.ts';

const ROUTE = 'POST /api/drafts/:slug/host';

export async function onRequestPost({ request, env, params }: DraftsContext<{ slug: string }>): Promise<Response> {
  const now = new Date();
  const draftsDb = env.DRAFTS_DB;
  if (!draftsDb) {
    console.error(`Drafts: ${ROUTE} needs the DRAFTS_DB binding (docs/drafts/SETUP.md).`);
    return refuse({ error: 'not-set-up' });
  }
  const environment = hostEnvironment(request);
  const cookie = readCookie(request);
  const hostToken = readHostToken(request);
  try {
    if (isCrossSiteWrite(request)) return refuse({ error: 'cross-site' });
    const body = await readBody(request);
    if (!body) return refuse({ error: 'bad' });
    const facts = { cookie, hostSent: request.headers.has(HOST_HEADER), hostToken, environment, subject: subjectOf(request) };
    // The marker is checked inside: in the write's load, and for a rescue first in its host key count.
    const result = await hostAction(draftsDb, env.DB, env, String(params.slug), body, facts, liveTools(now));
    return 'error' in result ? refuse(result) : answer(result);
  } catch (err) {
    // runWrite logs what it catches; this is only for an error thrown outside it, such as a snapshot read.
    if (isMissingTable(err)) {
      console.error(`Drafts: ${ROUTE} found a table missing; apply the migrations (docs/drafts/SETUP.md).`);
      return refuse({ error: 'not-set-up' });
    }
    await logError(draftsDb, ROUTE, err, null, now, environment, [cookie, hostToken, env.DRAFTS_HOST_KEY]);
    return refuse({ error: 'unavailable' });
  }
}
