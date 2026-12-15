// GET /api/drafts/:slug answers the snapshot (the cookie adds `me`, X-Drafts-Host adds `host`); POST /api/drafts/:slug
// runs a player action (join, reattach, release, rename, leave, ballot, report, drop) and answers the fresh snapshot.
// A GET with no host header may take the public part of its answer from the snapshot cache (src/server/drafts/cache.ts),
// which changes no answer; host requests and writes never use it.
// Spec: docs/drafts/DATA-AND-API.md sections 7 (Routes, Player actions) and 8; docs/drafts/PAGES.md section 13.1; the
// work is in src/server/drafts/players.ts and view.ts.
import { HOST_HEADER } from '../../../src/lib/drafts/shared.ts';
import { defaultCache } from '../../../src/server/drafts/cache.ts';
import type { DraftsContext } from '../../../src/server/drafts/env.ts';
import { answer, hostEnvironment, isMissingTable, liveTools, platformOf, readBody, readCookie, refuse, subjectOf } from '../../../src/server/drafts/http.ts';
import { logError } from '../../../src/server/drafts/log.ts';
import { playerAction } from '../../../src/server/drafts/players.ts';
import { readSnapshot } from '../../../src/server/drafts/view.ts';
import { isCrossSiteWrite } from '../../../src/server/where-we-play/access.ts';

const GET_ROUTE = 'GET /api/drafts/:slug';
const POST_ROUTE = 'POST /api/drafts/:slug';

/** The slug from the path; anything that is not text reads as no draft. */
const slugOf = (params: Record<string, unknown>): string => (typeof params.slug === 'string' ? params.slug : '');

export async function onRequestGet({ request, env, params }: DraftsContext): Promise<Response> {
  const now = new Date();
  const draftsDb = env.DRAFTS_DB;
  if (!draftsDb) {
    console.error(`Drafts: ${GET_ROUTE} needs the DRAFTS_DB binding (docs/drafts/SETUP.md).`);
    return refuse({ error: 'not-set-up' });
  }
  const environment = hostEnvironment(request);
  const cookie = readCookie(request);
  // The header as sent: an empty or malformed one is still a host claim, refused 401 `host` (section 7).
  const hostToken = request.headers.get(HOST_HEADER);
  try {
    const caching = { cache: defaultCache(), origin: new URL(request.url).origin };
    const snapshot = await readSnapshot(draftsDb, env, environment, slugOf(params), { deviceToken: cookie, hostToken }, now, caching);
    return 'error' in snapshot ? refuse(snapshot) : answer(snapshot);
  } catch (err) {
    if (isMissingTable(err)) {
      console.error(`Drafts: ${GET_ROUTE} found no drafts tables; apply the drafts migration (docs/drafts/SETUP.md).`);
      return refuse({ error: 'not-set-up' });
    }
    await logError(draftsDb, GET_ROUTE, err, null, now, environment, [cookie, hostToken]);
    return refuse({ error: 'unavailable' });
  }
}

export async function onRequestPost({ request, env, params }: DraftsContext): Promise<Response> {
  const now = new Date();
  const draftsDb = env.DRAFTS_DB;
  if (!draftsDb) {
    console.error(`Drafts: ${POST_ROUTE} needs the DRAFTS_DB binding (docs/drafts/SETUP.md).`);
    return refuse({ error: 'not-set-up' });
  }
  const environment = hostEnvironment(request);
  const cookie = readCookie(request);
  try {
    if (isCrossSiteWrite(request)) return refuse({ error: 'cross-site' });
    const body = await readBody(request);
    if (!body) return refuse({ error: 'bad' });
    const facts = { cookie, environment, subject: subjectOf(request), platform: platformOf(request) };
    const result = await playerAction(draftsDb, env, slugOf(params), body, facts, liveTools(now));
    if ('error' in result) return refuse(result);
    return answer(result.answer, 200, result.cookie ? { 'Set-Cookie': result.cookie } : {});
  } catch (err) {
    if (isMissingTable(err)) {
      console.error(`Drafts: ${POST_ROUTE} found no drafts tables; apply the drafts migration (docs/drafts/SETUP.md).`);
      return refuse({ error: 'not-set-up' });
    }
    await logError(draftsDb, POST_ROUTE, err, null, now, environment, [cookie]);
    return refuse({ error: 'unavailable' });
  }
}
