// The snapshot cache for Cube drafts: the public part of a snapshot, kept in the Cache API under slug, version and
// effective status, so a room of phones that all fetch one new version reads the public rows once. It changes no
// answer. Only the public part is ever stored; `me` and `host` are read fresh for every viewer. A stored entry is our
// own record, never an answer: answers stay `Cache-Control: no-store`. Any cache trouble reads as a miss.
// Spec: docs/drafts/PAGES.md section 13.1; docs/drafts/DATA-AND-API.md section 5 (Reads) and decision 13.
import type { DraftStatus, PublicView } from '../../lib/drafts/shared.ts';

/** The two calls this file makes on a cache. The Cache API's `caches.default` fits, and so does a test stand-in. */
export type SnapshotCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};

/** Marks an entry this file stored. A hit without it is ignored, so nothing else at the same address can pass as one. */
export const CACHE_HEADER = 'X-Drafts-Cache';

/** The shape of a stored entry. Raise it when PublicView changes shape, so entries from an older deploy all miss. */
const SHAPE = 'v1';
/** How long an entry may live, in seconds. A version is fetched by every viewer within moments, so an hour is plenty. */
const KEEP_SECONDS = 3600;

/** What an entry holds: the public part, with the slug and version it was read at. */
type Entry = { slug: string; version: number; view: PublicView };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The key of one public part: a GET request on the site's own origin, with the slug, the version and the effective
 * status in its path. The status is there because the effective close and freeze change the public part with no new
 * version. No secret is in it: the slug is public in links.
 */
export function cacheKey(origin: string, slug: string, version: number, status: DraftStatus): Request {
  const path = [SHAPE, slug, String(version), status].map(encodeURIComponent).join('/');
  return new Request(`${origin}/api/drafts/_cache/${path}`, { method: 'GET' });
}

/**
 * The stored public part for `key`, or null. It counts only when the entry carries the marker header and its body
 * names the same slug and version, both beside the view and inside it. Anything else is a miss: no cache, no entry,
 * a forged or broken entry, or a cache that throws.
 */
export async function readPublic(cache: SnapshotCache | undefined, key: Request, want: { slug: string; version: number }): Promise<PublicView | null> {
  if (!cache) return null;
  try {
    const hit = await cache.match(key);
    if (!hit || !hit.ok || hit.headers.get(CACHE_HEADER) !== '1') return null;
    const entry: unknown = await hit.json();
    if (!isObject(entry) || entry.slug !== want.slug || entry.version !== want.version) return null;
    const view = entry.view;
    if (!isObject(view) || !isObject(view.draft) || view.draft.slug !== want.slug) return null;
    if (![view.cubes, view.players, view.flights, view.pods].every(Array.isArray)) return null;
    if (typeof view.standingsFinal !== 'boolean' || (view.standings !== null && !Array.isArray(view.standings))) return null;
    // Only the seven public parts leave here, in the order a whole read gives them, so nothing else an entry might
    // hold can reach an answer.
    const { draft, cubes, players, flights, pods, standings, standingsFinal } = view as unknown as PublicView;
    return { draft, cubes, players, flights, pods, standings, standingsFinal };
  } catch {
    return null;
  }
}

/**
 * Stores the public part under `key`, with the marker header. Pass only a PublicView: the entry is built field by
 * field from its seven parts, so a private part on the same object can never be stored. A cache that throws is
 * ignored.
 */
export async function storePublic(cache: SnapshotCache | undefined, key: Request, view: PublicView, version: number): Promise<void> {
  if (!cache) return;
  const entry: Entry = {
    slug: view.draft.slug,
    version,
    view: {
      draft: view.draft,
      cubes: view.cubes,
      players: view.players,
      flights: view.flights,
      pods: view.pods,
      standings: view.standings,
      standingsFinal: view.standingsFinal,
    },
  };
  try {
    await cache.put(
      key,
      new Response(JSON.stringify(entry), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${KEEP_SECONDS}`, [CACHE_HEADER]: '1' },
      }),
    );
  } catch {
    // A full or failing cache costs a read next time and nothing else.
  }
}

/** The Cache API's default cache where the runtime has one (Cloudflare), else undefined (Node, and tests that set none). */
export function defaultCache(): SnapshotCache | undefined {
  try {
    const found = (globalThis as { caches?: { default?: SnapshotCache } }).caches?.default;
    return found && typeof found.match === 'function' && typeof found.put === 'function' ? found : undefined;
  } catch {
    return undefined;
  }
}
