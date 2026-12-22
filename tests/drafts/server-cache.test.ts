// The snapshot cache for Cube drafts (src/server/drafts/cache.ts, and the cache path of view.ts and the snapshot
// route). A small night runs through the real routes with a Cache API stand-in behind `caches.default`. At every
// moment each viewer reads the draft three ways: with no cache, on a miss and on a hit. The three answers must be the
// same bytes. Then: a new version misses; an effective close misses, and a timer it stops is never stored; no private
// field is ever in a stored body; and a forged or broken entry is ignored. The cache changes no answer.
// Spec: docs/drafts/PAGES.md section 13.1; docs/drafts/DATA-AND-API.md section 5 (Reads) and decision 13.
// Run: node --test tests/drafts/server-cache.test.ts
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { onRequestGet as snapshotRoute, onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { onRequestPost as createRoute } from '../../functions/api/drafts/index.ts';
import type { PublicView, Snapshot, WriteAnswer } from '../../src/lib/drafts/shared.ts';
import { CACHE_HEADER, cacheKey, defaultCache, readPublic, storePublic, type SnapshotCache } from '../../src/server/drafts/cache.ts';
import { HOST_KEY, NOW, SITE, cookieHeader, hostHeader, jsonRequest, read, token, world, type World } from './helpers.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const PUBLIC_KEYS = ['cubes', 'draft', 'flights', 'players', 'pods', 'standings', 'standingsFinal'];

/**
 * Keys that carry private or host-only data, or the names of secrets (DATA-AND-API.md section 8). None may appear
 * anywhere in a stored body.
 */
const PRIVATE_KEYS = new Set([
  'me',
  'host',
  'seed',
  'ballot',
  'ranking',
  'avoid',
  'rank',
  'avoided',
  'carry',
  'reason',
  'priority',
  'holds',
  'holdId',
  'lineupBy',
  'votes',
  'summary',
  'proposal',
  'input',
  'locks',
  'featured',
  'lineup',
  'podCount',
  'door',
  'code',
  'key',
  'links',
  'log',
  'flags',
  'trouble',
  'platform',
  'locked',
  'addedBy',
  'createdHow',
  'token',
  'tokenHash',
  'deviceHash',
  'hostKey',
]);

// ---------- the Cache API stand-in ----------

type Stored = { status: number; headers: [string, string][]; body: string };

/** A cache that keeps entries by URL and counts its calls. `fail` makes a call throw, as a broken cache would. */
type FakeCache = SnapshotCache & { entries: Map<string, Stored>; matches: number; found: number; puts: number; fail: { match: boolean; put: boolean } };

function fakeCache(): FakeCache {
  const cache: FakeCache = {
    entries: new Map(),
    matches: 0,
    found: 0,
    puts: 0,
    fail: { match: false, put: false },
    async match(request) {
      cache.matches += 1;
      if (cache.fail.match) throw new Error('the cache is down');
      const entry = cache.entries.get(request.url);
      if (!entry) return undefined;
      cache.found += 1;
      return new Response(entry.body, { status: entry.status, headers: entry.headers });
    },
    async put(request, response) {
      cache.puts += 1;
      if (cache.fail.put) throw new Error('the cache is full');
      assert.equal(request.method, 'GET', 'the Cache API only takes GET keys');
      cache.entries.set(request.url, { status: response.status, headers: [...response.headers], body: await response.text() });
    },
  };
  return cache;
}

type WithCaches = { caches?: { default?: SnapshotCache } };

/** Puts `cache` behind `caches.default`, where the route looks, or takes the global away for a read with no cache. */
function setCache(cache: SnapshotCache | undefined): void {
  if (cache) Object.defineProperty(globalThis, 'caches', { value: { default: cache }, configurable: true, writable: true });
  else delete (globalThis as WithCaches).caches;
}

// ---------- the night ----------

type Browser = { name: string; device: string | null; link: string | null; holds: boolean };

type Night = {
  w: World;
  slug: string;
  flightId: string;
  door: { code: string; key: string };
  cubes: Record<string, string>;
  host: Browser;
  /** Every viewer by name: a stranger, the players, a contested second browser, a cookie that holds nobody, the host. */
  browsers: Map<string, Browser>;
  /** Every cache a read used, to check what was stored. */
  caches: FakeCache[];
};

const headersOf = (b: Browser): Record<string, string> => ({ ...(b.device ? cookieHeader(b.device) : {}), ...hostHeader(b.link) });

type Got = { status: number; text: string; headers: [string, string][] };

/** GET /api/drafts/:slug as a browser sends it, with `cache` behind `caches.default` (or no cache at all). */
async function get(n: Night, b: Browser, cache: SnapshotCache | undefined, slug = n.slug): Promise<Got> {
  setCache(cache);
  try {
    const res = await snapshotRoute({ request: jsonRequest('GET', `/api/drafts/${slug}`, undefined, headersOf(b)), env: n.w.env, params: { slug } });
    return { status: res.status, text: await res.text(), headers: [...res.headers].sort() };
  } finally {
    setCache(undefined);
  }
}

/** A player action from a browser, which must answer 200. Writes never use the cache. */
async function played(n: Night, step: string, b: Browser, body: Record<string, unknown>): Promise<WriteAnswer> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: n.w.actionId(), ...body }, b.holds ? headersOf(b) : {});
  const res = await read<WriteAnswer>(playerRoute({ request, env: n.w.env, params: { slug: n.slug } }));
  assert.equal(res.status, 200, `${step}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** A host action sent from the version the host just read, which must answer 200. */
async function hosted(n: Night, step: string, body: Record<string, unknown>): Promise<WriteAnswer> {
  const seen = (JSON.parse((await get(n, n.host, undefined)).text) as Snapshot).version;
  const request = jsonRequest('POST', `/api/drafts/${n.slug}/host`, { actionId: n.w.actionId(), seen, ...body }, headersOf(n.host));
  const res = await read<WriteAnswer>(hostRoute({ request, env: n.w.env, params: { slug: n.slug } }));
  assert.equal(res.status, 200, `${step}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** A new draft with two Cubes, and its first viewers: the host, a stranger, and a cookie that holds nobody. */
async function newNight(w: World, label: string): Promise<Night> {
  const host: Browser = { name: 'host', device: null, link: token(`cache host ${label}`), holds: false };
  const body = { actionId: w.actionId(), hostToken: host.link, hostKey: HOST_KEY, cubes: [{ name: 'Lantern' }, { name: 'Thicket' }], title: `Cube night ${label}` };
  const created = await read<WriteAnswer>(createRoute({ request: jsonRequest('POST', '/api/drafts', body), env: w.env, params: {} }));
  assert.equal(created.status, 200, JSON.stringify(created.body).slice(0, 300));
  const door = created.body.host?.door;
  assert.ok(door?.code && door.key);
  return {
    w,
    slug: created.body.draft.slug,
    flightId: created.body.flights[0].id,
    door: { code: door.code, key: door.key },
    cubes: Object.fromEntries(created.body.cubes.map((cube) => [cube.name, cube.id])),
    host,
    browsers: new Map<string, Browser>([
      ['stranger', { name: 'stranger', device: null, link: null, holds: false }],
      ['passer-by', { name: 'passer-by', device: token(`cache passer-by ${label}`), link: null, holds: false }],
      ['host', host],
    ]),
    caches: [],
  };
}

/** Joins each handle from its own browser and sends its ranking and avoid marks, by Cube names. */
async function joinAll(n: Night, players: [string, string[], string[]][]): Promise<void> {
  for (const [handle, ranking, avoid] of players) {
    const b: Browser = { name: handle, device: token(`cache ${n.slug} ${handle}`), link: null, holds: false };
    await played(n, `join ${handle}`, b, { action: 'join', code: n.door.code, handle, deviceToken: b.device });
    b.holds = true;
    n.browsers.set(handle, b);
    await played(n, `ranking ${handle}`, b, { action: 'ballot', flightId: n.flightId, ranking: ranking.map((name) => n.cubes[name]), avoid: avoid.map((name) => n.cubes[name]) });
  }
}

const SIX: [string, string[], string[]][] = [
  ['Juniper', ['Lantern', 'Thicket'], []],
  ['Okafor', ['Thicket'], ['Lantern']],
  ['Marisol', ['Lantern'], []],
  ['Rook', ['Thicket', 'Lantern'], []],
  ['Sorrel', [], ['Thicket']],
  ['Kestrel', ['Lantern'], ['Thicket']],
];

/** Six players with rankings, and a second browser on Juniper, which makes her hold contested. */
async function lobby(w: World, label: string): Promise<Night> {
  const n = await newNight(w, label);
  await joinAll(n, SIX);
  const tablet: Browser = { name: 'Juniper tablet', device: token(`cache tablet ${label}`), link: null, holds: false };
  const juniper = (JSON.parse((await get(n, n.host, undefined)).text) as Snapshot).players.find((player) => player.handle === 'Juniper');
  assert.ok(juniper);
  await played(n, 'reattach', tablet, { action: 'reattach', key: n.door.key, playerId: juniper.id, deviceToken: tablet.device });
  tablet.holds = true;
  n.browsers.set(tablet.name, tablet);
  return n;
}

/** Fires the flight and starts round 1 with its clock. Answers the pod's id. */
async function fireAndStart(n: Night): Promise<string> {
  const fire = await hosted(n, 'fire', { action: 'fire', flightId: n.flightId });
  const podId = fire.pods[0].id;
  await hosted(n, 'start round 1', { action: 'start-round', podId, round: 1, startTimer: true });
  return podId;
}

/**
 * Every viewer reads the draft at one moment, each three ways with a cache of its own (no cache, a miss, a hit), and
 * then all of them through one shared cache. Every answer must equal the one with no cache, byte for byte, headers
 * included. `stored` says whether this moment's public part may be kept. Answers the plain answers by viewer.
 */
async function sameEveryWay(n: Night, step: string, stored = true): Promise<Map<string, Got>> {
  const plain = new Map<string, Got>();
  const shared = fakeCache();
  n.caches.push(shared);
  for (const b of n.browsers.values()) {
    const where = `${step} as ${b.name}`;
    n.w.db.meter.reset();
    const none = await get(n, b, undefined);
    const wholeRead = n.w.db.meter.statements;
    plain.set(b.name, none);
    const own = fakeCache();
    n.caches.push(own);
    const miss = await get(n, b, own);
    n.w.db.meter.reset();
    const hit = await get(n, b, own);
    const hitRead = n.w.db.meter.statements;
    assert.equal(miss.text, none.text, `${where}: a miss answers the same bytes`);
    assert.equal(hit.text, none.text, `${where}: a hit answers the same bytes`);
    assert.deepEqual([miss.status, miss.headers], [none.status, none.headers], `${where}: a miss answers the same status and headers`);
    assert.deepEqual([hit.status, hit.headers], [none.status, none.headers], `${where}: a hit answers the same status and headers`);
    assert.equal(new Headers(none.headers).get('Cache-Control'), 'no-store', `${where}: the answer is never stored by anyone else`);
    if (b.link !== null) {
      assert.deepEqual([own.matches, own.puts], [0, 0], `${where}: a host request never touches the cache`);
    } else if (none.status === 200 && stored) {
      assert.deepEqual([own.matches, own.found, own.puts], [2, 1, 1], `${where}: one miss that stores, then one hit`);
      assert.ok(hitRead < wholeRead, `${where}: a hit reads fewer statements (${hitRead}) than the whole batch (${wholeRead})`);
      assert.ok(hitRead <= 5, `${where}: a hit reads only the head batch (${hitRead} statements)`);
    } else if (none.status === 200) {
      assert.deepEqual([own.found, own.puts], [0, 0], `${where}: this public part is never stored`);
    }
    const viaShared = await get(n, b, shared);
    assert.equal(viaShared.text, none.text, `${where}: the shared cache answers the same bytes`);
  }
  // One public part serves the room: the first viewer stores it and nobody stores it again.
  if (stored && plain.get('stranger')?.status === 200) assert.equal(shared.puts, 1, `${step}: the shared cache stored once`);
  return plain;
}

const snapshotOf = (got: Got | undefined): Snapshot => JSON.parse(got?.text ?? 'null') as Snapshot;

/** Every key in a JSON value, with the path to it, depth first. */
function keysIn(value: unknown, path = '$', out: { path: string; key: string }[] = []): { path: string; key: string }[] {
  if (Array.isArray(value)) value.forEach((item, i) => keysIn(item, `${path}[${i}]`, out));
  else if (value !== null && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      out.push({ path: `${path}.${key}`, key });
      keysIn(inner, `${path}.${key}`, out);
    }
  }
  return out;
}

/** A whole night, read every way at each moment: lobby, fired, round 1 on the clock, a result in, closed, frozen. */
async function wholeNight(t: TestContext): Promise<Night> {
  const w = world(t);
  t.after(() => setCache(undefined));
  const n = await lobby(w, 'whole');
  const lobbyAnswers = await sameEveryWay(n, 'lobby');
  assert.ok(snapshotOf(lobbyAnswers.get('Okafor')).me?.entries[0].ballot, 'a player reads their own ranking in the lobby');
  assert.equal(snapshotOf(lobbyAnswers.get('Juniper tablet')).me?.contested, true, 'the second browser is contested');
  assert.deepEqual([snapshotOf(lobbyAnswers.get('stranger')).me, snapshotOf(lobbyAnswers.get('passer-by')).me], [null, null]);
  assert.ok(snapshotOf(lobbyAnswers.get('host')).host, 'the host reads the host part');

  const fire = await hosted(n, 'fire', { action: 'fire', flightId: n.flightId });
  const fired = await sameEveryWay(n, 'fired');
  assert.ok(snapshotOf(fired.get('Okafor')).me?.seats[0].reason, 'a player reads why they sit there');

  const podId = fire.pods[0].id;
  await hosted(n, 'start round 1', { action: 'start-round', podId, round: 1, startTimer: true });
  await sameEveryWay(n, 'round 1');
  // Time alone changes nothing a live public part holds: a minute later the same entry still gives the right bytes.
  t.mock.timers.setTime(NOW.getTime() + MINUTE);
  const later = await sameEveryWay(n, 'round 1, a minute on');
  assert.equal(snapshotOf(later.get('stranger')).now, new Date(NOW.getTime() + MINUTE).toISOString());

  const match = snapshotOf(later.get('stranger')).pods[0].state.rounds[0].matches.find((one) => one.b !== null);
  assert.ok(match);
  const reporter = [...n.browsers.values()].find((b) => b.holds && b.name !== 'Juniper tablet' && snapshotOf(later.get(b.name)).me?.playerId === match.a);
  assert.ok(reporter);
  await played(n, 'report', reporter, { action: 'report', podId, round: 1, result: { kind: 'games', won: 2, lost: 1 } });
  await sameEveryWay(n, 'a result in');

  await hosted(n, 'close', { action: 'close' });
  const closed = await sameEveryWay(n, 'closed');
  assert.equal(snapshotOf(closed.get('Okafor')).draft.status, 'closed');
  assert.equal(snapshotOf(closed.get('Okafor')).me?.seats[0].reason, null, 'private seat data is hidden once closed, on a hit too');

  t.mock.timers.setTime(NOW.getTime() + 8 * DAY);
  const frozen = await sameEveryWay(n, 'frozen');
  assert.equal(snapshotOf(frozen.get('stranger')).draft.status, 'frozen');
  assert.equal(snapshotOf(frozen.get('Okafor')).me, null, 'no hold is live once frozen, on a hit too');
  assert.equal(frozen.get('host')?.status, 401, 'no host link is live once frozen');
  return n;
}

// ---------- the tests ----------

test('a hit and a miss give byte-equal answers: every viewer, at every moment of a night, reads the same bytes with no cache, on a miss and on a hit', async (t) => {
  const n = await wholeNight(t);
  const stored = n.caches.flatMap((cache) => [...cache.entries.keys()]);
  assert.ok(stored.length >= 30, `the night stored public parts (${stored.length})`);
  for (const status of ['live', 'closed', 'frozen']) assert.ok(stored.some((url) => url.endsWith(`/${status}`)), `an entry was stored while ${status}`);
});

test('no private field is ever in a cached body: each entry holds the slug, the version and the seven public parts, and no secret', async (t) => {
  const n = await wholeNight(t);
  const secrets = [n.door.key, HOST_KEY, ...[...n.browsers.values()].flatMap((b) => [b.device, b.link]).filter((value) => value !== null)];
  let entries = 0;
  for (const cache of n.caches) {
    for (const [url, entry] of cache.entries) {
      entries += 1;
      assert.ok(url.startsWith(`${SITE}/api/drafts/_cache/`) && !url.includes('?'), `${url}: the key is a path on the site's own origin`);
      assert.equal(entry.status, 200, url);
      assert.equal(new Headers(entry.headers).get(CACHE_HEADER), '1', `${url}: the marker`);
      const body = JSON.parse(entry.body) as { slug: string; version: number; view: Record<string, unknown> };
      assert.deepEqual(Object.keys(body).sort(), ['slug', 'version', 'view'], url);
      assert.deepEqual(Object.keys(body.view).sort(), PUBLIC_KEYS, `${url}: only the public part`);
      assert.equal(body.slug, n.slug, url);
      assert.ok(url.includes(`/${n.slug}/${body.version}/`), `${url}: the key names the slug and the version in the body`);
      for (const { path, key } of keysIn(body)) assert.ok(!PRIVATE_KEYS.has(key), `${url}: the stored body holds ${path}`);
      for (const secret of secrets) assert.ok(!entry.body.includes(secret) && !url.includes(secret), `${url}: a token, a key or the host key is stored`);
    }
  }
  assert.ok(entries >= 30, `entries were checked (${entries})`);
});

test('storePublic keeps only the public part of whatever it is handed, and readPublic gives it back', async () => {
  const view: PublicView = {
    draft: { slug: 'BCD2345678', title: 'Lantern night', status: 'live', closesAt: '2026-12-13T06:20:00.000Z', closedAt: null, roundMinutes: 50, practice: false, doorOpen: true },
    cubes: [{ id: '1', libraryId: null, name: 'Lantern', owner: '' }],
    players: [{ id: '1', handle: 'Fen' }],
    flights: [{ id: '1', number: 1, status: 'open', entered: 1, ballots: 0 }],
    pods: [],
    standings: null,
    standingsFinal: false,
  };
  // A whole snapshot handed in by mistake: its private parts must not be stored.
  const whole = { ...view, version: 4, now: NOW.toISOString(), minPollMs: 5000, me: { playerId: '1', holdId: '9' }, host: { door: { code: 'BCD23' } } } as unknown as PublicView;
  const cache = fakeCache();
  const key = cacheKey(SITE, 'BCD2345678', 4, 'live');
  await storePublic(cache, key, whole, 4);
  const entry = cache.entries.get(key.url);
  assert.ok(entry);
  assert.deepEqual(JSON.parse(entry.body), { slug: 'BCD2345678', version: 4, view });
  assert.match(new Headers(entry.headers).get('Cache-Control') ?? '', /^public, max-age=\d+$/, 'the entry itself may be kept, unlike any answer');
  assert.deepEqual(await readPublic(cache, key, { slug: 'BCD2345678', version: 4 }), view);
  assert.equal(await readPublic(cache, key, { slug: 'BCD2345678', version: 5 }), null, 'another version');
  assert.equal(await readPublic(cache, key, { slug: 'BCD2345679', version: 4 }), null, 'another slug');
  assert.equal(await readPublic(cache, cacheKey(SITE, 'BCD2345678', 4, 'closed'), { slug: 'BCD2345678', version: 4 }), null, 'another status');
  // No cache at all is a miss and a store that does nothing.
  assert.equal(await readPublic(undefined, key, { slug: 'BCD2345678', version: 4 }), null);
  await storePublic(undefined, key, view, 4);
});

test('cacheKey: a GET on the given origin whose path names the slug, the version and the status, and nothing else', () => {
  const key = cacheKey('https://theludarium.com', 'BCD2345678', 12, 'live');
  assert.equal(key.method, 'GET');
  const url = new URL(key.url);
  assert.deepEqual([url.origin, url.search, url.hash], ['https://theludarium.com', '', '']);
  assert.ok(url.pathname.startsWith('/api/drafts/_cache/') && url.pathname.endsWith('/BCD2345678/12/live'), url.pathname);
  const others = [cacheKey('https://theludarium.com', 'BCD2345679', 12, 'live'), cacheKey('https://theludarium.com', 'BCD2345678', 13, 'live'), cacheKey('https://theludarium.com', 'BCD2345678', 12, 'closed'), cacheKey('https://theludarium.com', 'BCD2345678', 12, 'frozen'), cacheKey(SITE, 'BCD2345678', 12, 'live')];
  assert.equal(new Set([key.url, ...others.map((other) => other.url)]).size, 6, 'each part changes the key');
  // A slug is checked long before it gets here, but a hostile one still cannot leave its place in the path.
  assert.equal(new URL(cacheKey(SITE, '../../x?y#z', 1, 'live').url).pathname.split('/').length, url.pathname.split('/').length);
});

test('defaultCache: undefined where the runtime has no Cache API, and the default cache where it has one', (t) => {
  t.after(() => setCache(undefined));
  setCache(undefined);
  assert.equal(defaultCache(), undefined);
  const cache = fakeCache();
  setCache(cache);
  assert.equal(defaultCache(), cache);
  Object.defineProperty(globalThis, 'caches', { value: { default: { match: 'no' } }, configurable: true, writable: true });
  assert.equal(defaultCache(), undefined, 'something that is not a cache is not used');
});

test('a new version misses: after a write the old entry is not used, the new public part is stored, and the answer is the new one', async (t) => {
  const w = world(t);
  t.after(() => setCache(undefined));
  const n = await lobby(w, 'versions');
  const stranger = n.browsers.get('stranger')!;
  const okafor = n.browsers.get('Okafor')!;
  const cache = fakeCache();
  const first = await get(n, stranger, cache);
  assert.deepEqual([cache.puts, cache.found, cache.entries.size], [1, 0, 1]);
  assert.equal((await get(n, okafor, cache)).text, (await get(n, okafor, undefined)).text);
  assert.deepEqual([cache.puts, cache.found], [1, 1], 'the same version is a hit for the next viewer');

  // A player renames: one new version, a new public part.
  const renamed = await played(n, 'rename', okafor, { action: 'rename', handle: 'Okafor B' });
  assert.equal(renamed.version, snapshotOf(first).version + 1);
  const second = await get(n, stranger, cache);
  assert.deepEqual([cache.puts, cache.found, cache.entries.size], [2, 1, 2], 'the new version missed and was stored beside the old one');
  assert.equal(second.text, (await get(n, stranger, undefined)).text);
  assert.equal(snapshotOf(second).version, renamed.version);
  assert.ok(snapshotOf(second).players.some((player) => player.handle === 'Okafor B'), 'the answer is the new one');
  assert.ok(!snapshotOf(first).players.some((player) => player.handle === 'Okafor B'));
  const keys = [...cache.entries.keys()].sort();
  assert.deepEqual(keys, [cacheKey(SITE, n.slug, snapshotOf(first).version, 'live').url, cacheKey(SITE, n.slug, renamed.version, 'live').url].sort());

  // A write's own answer is read whole and never touches the cache.
  setCache(cache);
  const before = [cache.matches, cache.puts];
  const again = await read<WriteAnswer>(
    playerRoute({ request: jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: w.actionId(), action: 'rename', handle: 'Okafor' }, headersOf(okafor)), env: w.env, params: { slug: n.slug } }),
  );
  setCache(undefined);
  assert.equal(again.status, 200);
  assert.deepEqual([cache.matches, cache.puts], before, 'a write does not read or fill the cache');
});

test('an effective close misses: past closesAt the live entry is not used, and a timer the close stops is never stored', async (t) => {
  const w = world(t);
  t.after(() => setCache(undefined));

  // A fired night with round 1 on the clock, and a lobby that never fires. Both end 10 minutes from now.
  const fired = await lobby(w, 'timed');
  await fireAndStart(fired);
  const idle = await lobby(w, 'idle');
  const closesAt = new Date(NOW.getTime() + 10 * MINUTE).toISOString();
  w.db.exec(`UPDATE drafts SET closes_at = '${closesAt}'`);

  const caches = new Map([
    [fired, fakeCache()],
    [idle, fakeCache()],
  ]);
  for (const [n, cache] of caches) {
    for (const name of ['stranger', 'Okafor', 'Juniper tablet']) {
      const got = await get(n, n.browsers.get(name)!, cache);
      assert.equal(got.text, (await get(n, n.browsers.get(name)!, undefined)).text, `${name} while live`);
      assert.equal(snapshotOf(got).draft.status, 'live');
    }
    assert.deepEqual([cache.puts, cache.found, [...cache.entries.keys()].every((url) => url.endsWith('/live'))], [1, 2, true], 'stored once while live');
  }

  // Past closesAt the rows still say live and the version has not moved.
  t.mock.timers.setTime(NOW.getTime() + 20 * MINUTE);
  assert.equal(w.db.rows("SELECT id FROM drafts WHERE status = 'live'").length, 2, 'clean-up has not run');

  // The fired night: the close stops the running clock at the time left right now, so nothing is stored.
  const timedCache = caches.get(fired)!;
  const remaining: number[] = [];
  for (const minutes of [20, 21, 22]) {
    t.mock.timers.setTime(NOW.getTime() + minutes * MINUTE);
    for (const name of ['stranger', 'Okafor', 'Juniper tablet']) {
      const b = fired.browsers.get(name)!;
      const got = await get(fired, b, timedCache);
      assert.equal(got.text, (await get(fired, b, undefined)).text, `timed night as ${name}, ${minutes} minutes on`);
      const snapshot = snapshotOf(got);
      assert.deepEqual([snapshot.draft.status, snapshot.pods[0].timer.state, snapshot.pods[0].timer.endsAt], ['closed', 'idle', null], name);
      if (name === 'stranger') remaining.push(snapshot.pods[0].timer.remainingMs);
    }
  }
  assert.deepEqual(remaining, [30 * MINUTE, 29 * MINUTE, 28 * MINUTE], 'the time left is worked out at each read');
  assert.deepEqual([timedCache.puts, timedCache.found, timedCache.entries.size], [1, 2, 1], 'nothing was stored or found once effectively closed');

  // The lobby: no clock runs, so its closed public part is stored under the closed status and then found.
  const idleCache = caches.get(idle)!;
  for (const name of ['stranger', 'Okafor', 'Juniper tablet', 'passer-by']) {
    const b = idle.browsers.get(name)!;
    const got = await get(idle, b, idleCache);
    assert.equal(got.text, (await get(idle, b, undefined)).text, `idle night as ${name}`);
    const snapshot = snapshotOf(got);
    assert.deepEqual([snapshot.draft.status, snapshot.flights, snapshot.me?.entries ?? []], ['closed', [], []], `${name}: the flight that never fired is gone`);
  }
  assert.deepEqual([idleCache.puts, idleCache.found, idleCache.entries.size], [2, 5, 2], 'the effective close missed once, stored, and was then found');
  const version = snapshotOf(await get(idle, idle.browsers.get('stranger')!, undefined)).version;
  assert.deepEqual([...idleCache.entries.keys()].sort(), [cacheKey(SITE, idle.slug, version, 'closed').url, cacheKey(SITE, idle.slug, version, 'live').url].sort(), 'one version, two statuses');
});

test('a forged cache entry without the header is ignored, and so is any entry that does not name the same slug and version', async (t) => {
  const w = world(t);
  t.after(() => setCache(undefined));
  const n = await lobby(w, 'forged');
  const other = await lobby(w, 'other');
  const okafor = n.browsers.get('Okafor')!;
  const plain = await get(n, okafor, undefined);
  const real = snapshotOf(plain);
  const key = cacheKey(SITE, n.slug, real.version, 'live');
  const view = Object.fromEntries(PUBLIC_KEYS.map((name) => [name, (real as unknown as Record<string, unknown>)[name]])) as unknown as PublicView;
  const forgedView = { ...view, draft: { ...view.draft, title: 'Forged night' }, players: [] };
  const otherView = JSON.parse((await get(other, other.browsers.get('stranger')!, undefined)).text) as PublicView;
  const marked = { 'Content-Type': 'application/json', [CACHE_HEADER]: '1' };

  const forgeries: [string, Response][] = [
    ['no marker header', new Response(JSON.stringify({ slug: n.slug, version: real.version, view: forgedView }), { headers: { 'Content-Type': 'application/json' } })],
    ['a marker with another value', new Response(JSON.stringify({ slug: n.slug, version: real.version, view: forgedView }), { headers: { ...marked, [CACHE_HEADER]: 'yes' } })],
    ['another version in the body', new Response(JSON.stringify({ slug: n.slug, version: real.version + 1, view: forgedView }), { headers: marked })],
    ['a version as text', new Response(JSON.stringify({ slug: n.slug, version: String(real.version), view: forgedView }), { headers: marked })],
    ['another slug in the body', new Response(JSON.stringify({ slug: other.slug, version: real.version, view: forgedView }), { headers: marked })],
    ['another draft inside the view', new Response(JSON.stringify({ slug: n.slug, version: real.version, view: otherView }), { headers: marked })],
    ['no view', new Response(JSON.stringify({ slug: n.slug, version: real.version }), { headers: marked })],
    ['a view with parts missing', new Response(JSON.stringify({ slug: n.slug, version: real.version, view: { draft: forgedView.draft } }), { headers: marked })],
    ['a view with no standings parts', new Response(JSON.stringify({ slug: n.slug, version: real.version, view: { ...forgedView, standings: undefined, standingsFinal: undefined } }), { headers: marked })],
    ['a view whose standingsFinal is text', new Response(JSON.stringify({ slug: n.slug, version: real.version, view: { ...forgedView, standingsFinal: 'yes' } }), { headers: marked })],
    ['a body that is not JSON', new Response('<html>Forged night</html>', { headers: marked })],
    ['an error page with the marker', new Response(JSON.stringify({ slug: n.slug, version: real.version, view: forgedView }), { status: 404, headers: marked })],
    ['a bare snapshot with no slug and version beside it', new Response(JSON.stringify(forgedView), { headers: marked })],
  ];
  for (const [what, response] of forgeries) {
    const cache = fakeCache();
    await cache.put(key, response);
    const got = await get(n, okafor, cache);
    assert.equal(got.text, plain.text, `${what}: the answer is the real one`);
    assert.ok(!got.text.includes('Forged'), what);
    assert.deepEqual([cache.matches, cache.found, cache.puts], [1, 1, 2], `${what}: the entry was found, refused and replaced`);
    assert.equal(new Headers(cache.entries.get(key.url)?.headers).get(CACHE_HEADER), '1', `${what}: the real entry took its place`);
    assert.equal((await get(n, okafor, cache)).text, plain.text, `${what}: the next read is a hit on the real entry`);
  }

  // An entry with the marker, the right slug and version, and more than the seven public parts: it is a hit, and
  // only the seven parts reach the answer. A stranger still reads no `me`, and Okafor reads his own.
  const padded = fakeCache();
  const extras = { ...view, me: { playerId: '999', holdId: '999', holds: 1, contested: false, entries: [], seats: [] }, host: { door: { code: 'Forged' } }, version: 999, now: 'Forged', minPollMs: 1, extra: 'Forged' };
  await padded.put(key, new Response(JSON.stringify({ slug: n.slug, version: real.version, view: extras }), { headers: marked }));
  for (const b of [okafor, n.browsers.get('stranger')!, n.browsers.get('Juniper tablet')!]) {
    const got = await get(n, b, padded);
    assert.equal(got.text, (await get(n, b, undefined)).text, `extra keys in an entry, as ${b.name}`);
    assert.ok(!got.text.includes('Forged') && !got.text.includes('999'), b.name);
  }
  assert.deepEqual([padded.found, padded.puts], [3, 1], 'the padded entry was used as a hit, three times');
  assert.deepEqual(Object.keys((await readPublic(padded, key, { slug: n.slug, version: real.version })) ?? {}), ['draft', 'cubes', 'players', 'flights', 'pods', 'standings', 'standingsFinal']);

  // A cache that throws is a miss, and a store that throws costs nothing.
  const down = fakeCache();
  down.fail.match = true;
  assert.equal((await get(n, okafor, down)).text, plain.text, 'a cache that cannot be read');
  const full = fakeCache();
  full.fail.put = true;
  assert.equal((await get(n, okafor, full)).text, plain.text, 'a cache that cannot be written');
  assert.deepEqual([full.puts, full.entries.size], [1, 0]);
  assert.deepEqual(
    w.log.mock.calls.map((call) => call.arguments.map(String).join(' ')).filter((line) => line.includes('Drafts')),
    [],
    'cache trouble is no server error',
  );
});

test('refusals read the same with a cache: no such draft is gone, and a host claim never reaches the cache', async (t) => {
  const w = world(t);
  t.after(() => setCache(undefined));
  const n = await lobby(w, 'refusals');
  const stranger = n.browsers.get('stranger')!;
  const cache = fakeCache();

  for (const slug of ['ZZZZZZZZZZ', 'not a slug', '']) {
    const none = await get(n, stranger, undefined, slug);
    const got = await get(n, stranger, cache, slug);
    assert.deepEqual([got.status, got.text, got.headers], [none.status, none.text, none.headers], JSON.stringify(slug));
    assert.equal(got.status, 404, JSON.stringify(slug));
  }
  assert.deepEqual([cache.matches, cache.puts], [0, 0], 'a draft that is not there is never looked up or stored');

  // A host header that is no live link is refused as before, and a real one reads whole. Neither touches the cache.
  const stale: Browser = { name: 'stale link', device: null, link: token('cache stale link'), holds: false };
  const broken: Browser = { name: 'broken link', device: null, link: 'x', holds: false };
  for (const b of [stale, broken, n.host]) {
    const none = await get(n, b, undefined);
    const got = await get(n, b, cache);
    assert.deepEqual([got.status, got.text, got.headers], [none.status, none.text, none.headers], b.name);
    assert.equal(got.status, b === n.host ? 200 : 401, b.name);
  }
  assert.deepEqual([cache.matches, cache.puts], [0, 0], 'a host request skips the cache');

  // The wrong environment is refused before any cache lookup, even with an entry waiting.
  await get(n, stranger, cache);
  assert.deepEqual([cache.matches, cache.puts], [1, 1]);
  w.db.exec("UPDATE draft_meta SET value = 'production' WHERE name = 'environment'");
  const none = await get(n, stranger, undefined);
  const got = await get(n, stranger, cache);
  assert.deepEqual([got.status, got.text], [none.status, none.text]);
  assert.equal(got.status, 503);
  assert.deepEqual([cache.matches, cache.found], [1, 0], 'the marker is checked first');
});
