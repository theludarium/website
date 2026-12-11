// Request trust for Cube drafts (src/server/drafts/env.ts, http.ts, limits.ts and log.ts): the
// headers on every answer and the status of every refusal, the capped JSON body, the device cookie
// and the host header, the host environment and its marker, the address a request counts under,
// the limiter on real SQL (reserve and give back, the marker, counts inside a write batch, parallel bursts
// with every answer held back, clean-up), and the error log (masking, the marker, the trim to 500).
// Seeded cases name their seed; nothing reads the machine clock or Math.random.
// Spec: docs/drafts/DATA-AND-API.md sections 3, 5, 7, 8, 9 and 12.
// Run: node --test tests/drafts/request.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seeded } from '../../src/lib/drafts/random.ts';
import {
  DEVICE_COOKIE,
  DOOR_ALPHABET,
  DOOR_KEY_LENGTH,
  DOOR_LENGTH,
  DRAFT_ERROR_STATUS,
  DRAFT_LIMITS,
  DRAFTS_HEADER,
  HOST_HEADER,
  PER_HOUR,
  TOKEN_PATTERN,
  type DraftErrorCode,
  type ErrorAnswer,
} from '../../src/lib/drafts/shared.ts';
import type { SeededRandom } from '../../src/lib/drafts/types.ts';
import type { DraftsContext, DraftsD1, DraftsEnv, Tools } from '../../src/server/drafts/env.ts';
import {
  answer,
  deviceCookie,
  hostEnvironment,
  isConstraintError,
  isMissingTable,
  liveTools,
  markerProblem,
  platformOf,
  readBody,
  readCookie,
  readHostToken,
  refuse,
  subjectOf,
  type HostEnvironment,
  type Platform,
} from '../../src/server/drafts/http.ts';
import {
  EVERYONE,
  FLOOD_RETRY_MS,
  giveBack,
  limitHour,
  limitKey,
  limitLine,
  limitOf,
  limitRead,
  limitReached,
  limitUpsert,
  reserve,
  retryAfterMs,
  tidyLimits,
  type Limit,
  type LimitRefusal,
  type LimitScope,
  type MarkerRefusal,
  type Reservation,
} from '../../src/server/drafts/limits.ts';
import { logError } from '../../src/server/drafts/log.ts';
import { sha256Hex } from '../../src/server/where-we-play/http.ts';
import { draftsDb, metered, type DraftsTestDb } from './d1.ts';

const SITE = 'https://theludarium.com';
/** The request's one clock reading: 20 minutes into the 23:00 UTC hour, so a 429 says wait 40 minutes. */
const NOW = new Date('2026-12-09T23:20:00.000Z');
const HOUR = '2026-12-09T23:00:00.000Z';
const WAIT = 40 * 60_000;
const ENV: DraftsEnv = { WWP_HASH_SALT: 'test-salt' };
const HERE = 'v4:203.0.113.7';
const THERE = 'v4:198.51.100.9';
const NEAR = 'v6:2001:db8:a:b';
const BASE64URL = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'];
const DOOR_LETTERS = [...DOOR_ALPHABET];

/** A token of `length` base64url characters from the seeded generator. */
const tokenOf = (r: SeededRandom, length = 43) => Array.from({ length }, () => r.pick(BASE64URL)).join('');

/** A door code or door key of `length` letters of the door alphabet. */
const doorOf = (r: SeededRandom, length: number) => Array.from({ length }, () => r.pick(DOOR_LETTERS)).join('');

/** A request to a drafts route carrying these headers. */
const withHeaders = (headers: Record<string, string>, url = `${SITE}/api/drafts/BCDFGHJKMN`) => new Request(url, { headers });

/** A POST with this body, sent as `type`, or with no Content-Type at all when `type` is null. */
function post(body: BodyInit | null, type: string | null = 'application/json', headers: Record<string, string> = {}): Request {
  return new Request(`${SITE}/api/drafts/door`, { method: 'POST', headers: type === null ? headers : { 'Content-Type': type, ...headers }, body });
}

/** A POST whose body is this stream: chunked, with no Content-Length. */
const streamed = (stream: ReadableStream<Uint8Array>, type = 'application/json') =>
  new Request(`${SITE}/api/drafts/door`, { method: 'POST', headers: { 'Content-Type': type }, body: stream, duplex: 'half' } as RequestInit);

/** A stream that gives these chunks, one a read, then ends. */
function chunks(parts: Uint8Array[]): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (at < parts.length) controller.enqueue(parts[at]);
        else controller.close();
        at += 1;
      },
    },
    { highWaterMark: 0 },
  );
}

/** `bytes` cut into chunks of 1 to `most` bytes by the seeded generator. */
function cut(bytes: Uint8Array, r: SeededRandom, most: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let at = 0;
  // Each pass takes at least one byte, so there are at most bytes.length passes.
  while (at < bytes.length) {
    const size = r.int(1, most);
    out.push(bytes.slice(at, at + size));
    at += size;
  }
  return out;
}

const utf8 = (text: string) => new TextEncoder().encode(text);

/** `{"pad":"xx...x"}`, exactly `size` bytes of UTF-8 (10 or more). */
const padded = (size: number) => utf8(`{"pad":"${'x'.repeat(size - 10)}"}`);

/** The four headers every drafts answer carries, refusals included. */
function assertDraftsHeaders(res: Response, label: string): void {
  assert.deepEqual(
    [res.headers.get('Content-Type'), res.headers.get('Cache-Control'), res.headers.get(DRAFTS_HEADER), res.headers.get('X-Content-Type-Options')],
    ['application/json; charset=utf-8', 'no-store', '1', 'nosniff'],
    label,
  );
}

/** What a promise rejects with; fails the test when it resolves. */
async function failure(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (err) {
    return err;
  }
  return assert.fail('expected a failure');
}

const passed = (x: Reservation | LimitRefusal | MarkerRefusal): x is Reservation => 'keys' in x;

/** The stored count of one limiter row, 0 when there is none. */
const countOf = (db: DraftsTestDb, limit: Limit) =>
  Number(db.rows('SELECT count FROM draft_limits WHERE window_start = ?1 AND key_hash = ?2', limit.window, limit.key)[0]?.count ?? 0);

/**
 * The database with every batch answer held back until `n` batches have run, so every try lands
 * before any try reads its count: the worst order for a limiter, and the order check-then-count
 * loses. `landed(count)` settles once that many batches have run.
 */
function heldBack(db: DraftsD1, n: number): DraftsD1 & { landed: (count: number) => Promise<void> } {
  let ran = 0;
  const all = Promise.withResolvers<void>();
  const waiting: { count: number; resolve: () => void }[] = [];
  return {
    prepare: (sql) => db.prepare(sql),
    async batch(statements) {
      const answers = await db.batch(statements);
      ran += 1;
      for (const wait of waiting) if (ran >= wait.count) wait.resolve();
      if (ran >= n) all.resolve();
      await all.promise;
      return answers;
    },
    landed(count) {
      if (ran >= count) return Promise.resolve();
      const wait = Promise.withResolvers<void>();
      waiting.push({ count, resolve: wait.resolve });
      return wait.promise;
    },
  };
}

/** Adds `n` old rows to draft_errors, straight into the database. */
function fill(db: DraftsTestDb, n: number): void {
  const insert = db.raw.prepare("INSERT INTO draft_errors (route, code, detail, created_at) VALUES ('GET /api/drafts/:slug', 'thrown', ?1, '2026-12-08T12:00:00.000Z')");
  for (let i = 1; i <= n; i += 1) insert.run(`old ${i}`);
}

const errorRows = (db: DraftsTestDb) => db.rows('SELECT route, code, detail, draft_id, created_at FROM draft_errors ORDER BY id');

// ---------- env.ts ----------

test('env: the drafts stand-in is a DraftsD1, and a context and tools can be built by hand', async () => {
  const db = draftsDb();
  const typed: DraftsD1 = db;
  const env: DraftsEnv = { DRAFTS_DB: typed, DRAFTS_HOST_KEY: 'k'.repeat(24), DRAFTS_CREATE: 'key', DRAFTS_POLL_MS: '5000', WWP_HASH_SALT: 'test-salt' };
  const context: DraftsContext<{ slug: string }> = { request: withHeaders({}), env, params: { slug: 'BCDFGHJKMN' } };
  const tools: Tools = { now: NOW, random: (bytes) => bytes.fill(7), fetch: async () => new Response('{}') };
  const [marker] = await typed.batch([typed.prepare("SELECT value FROM draft_meta WHERE name = 'environment'")]);
  assert.deepEqual(marker.results, [{ value: 'preview' }]);
  assert.equal(context.env.DRAFTS_DB, db);
  assert.deepEqual([...tools.random(new Uint8Array(3))], [7, 7, 7]);
});

test('liveTools: the one clock reading, random bytes into the same array, and fetch passed through', async (t) => {
  const sent: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (input: unknown) => {
    sent.push(input);
    return new Response('{"success":true}');
  });
  const tools = liveTools(NOW);
  assert.equal(tools.now, NOW);
  const bytes = new Uint8Array(32);
  // Called on its own, not as a method of crypto: Workers refuse that, and so does Node.
  const random = tools.random;
  assert.equal(random(bytes), bytes);
  const fetchAlone = tools.fetch;
  const reply = await fetchAlone('https://example.com/verify', { method: 'POST' });
  assert.deepEqual(await reply.json(), { success: true });
  assert.deepEqual(sent, ['https://example.com/verify']);
});

// ---------- answers and refusals ----------

test('answer: JSON, no-store, X-Drafts: 1 and nosniff, and headers a route adds never replace them', async () => {
  const plain = answer({ ok: true, version: 3 });
  assert.equal(plain.status, 200);
  assertDraftsHeaders(plain, 'plain');
  assert.deepEqual(await plain.json(), { ok: true, version: 3 });

  const cookie = deviceCookie('a'.repeat(43));
  const added = answer({ ok: true }, 201, {
    'Set-Cookie': cookie,
    'Cache-Control': 'max-age=600',
    [DRAFTS_HEADER]: '0',
    'Content-Type': 'text/html',
    'X-Content-Type-Options': 'sniff',
  });
  assert.equal(added.status, 201);
  assertDraftsHeaders(added, 'added');
  assert.equal(added.headers.get('Set-Cookie'), cookie);
});

test('refuse: every code answers its DRAFT_ERROR_STATUS, with the drafts headers and { error } alone', async () => {
  const codes = Object.keys(DRAFT_ERROR_STATUS) as DraftErrorCode[];
  assert.ok(codes.length > 40, `${codes.length} codes`);
  for (const code of codes) {
    const res = refuse({ error: code });
    assert.equal(res.status, DRAFT_ERROR_STATUS[code], code);
    assertDraftsHeaders(res, code);
    assert.deepEqual(await res.json(), { error: code }, code);
  }
});

test('refuse: an engine refusal is always 409, and so is a code the table does not hold', async () => {
  for (const from of ['stage', 'edit', 'pod'] as const) {
    // bad and slow are 400 and 429 as drafts codes; from an engine they are the engine's, so 409.
    for (const error of ['too-few', 'bad', 'slow']) {
      const res = refuse({ error, from });
      assert.equal(res.status, 409, `${from} ${error}`);
      assertDraftsHeaders(res, `${from} ${error}`);
      assert.deepEqual(await res.json(), { error, from }, `${from} ${error}`);
    }
  }
  for (const error of ['no-such-code', 'constructor', 'toString', '__proto__', 'hasOwnProperty', '']) {
    assert.equal(refuse({ error }).status, 409, JSON.stringify(error));
  }
});

test('refuse: the fields of ErrorAnswer reach the page, and nothing else a server module kept', async () => {
  const snapshot = { version: 4 } as unknown as NonNullable<ErrorAnswer['snapshot']>;
  const blocks = [{ code: 'short-table' }] as unknown as NonNullable<ErrorAnswer['blocks']>;
  const busy = refuse({ error: 'busy', retryAfterMs: 1_000 });
  assert.deepEqual([busy.status, await busy.json()], [503, { error: 'busy', retryAfterMs: 1_000 }]);
  const taken = refuse({ error: 'name-taken', playerId: 'p7', snapshot });
  assert.deepEqual([taken.status, await taken.json()], [409, { error: 'name-taken', playerId: 'p7', snapshot: { version: 4 } }]);
  const blocked = refuse({ error: 'blocked', blocks, snapshot });
  assert.deepEqual(await blocked.json(), { error: 'blocked', blocks: [{ code: 'short-table' }], snapshot: { version: 4 } });
  const kept = { error: 'slow', retryAfterMs: WAIT, hostToken: 'a'.repeat(43), deviceHash: 'f'.repeat(64) };
  const slow = refuse(kept);
  assert.deepEqual([slow.status, await slow.json()], [429, { error: 'slow', retryAfterMs: WAIT }]);
  assert.deepEqual(Object.keys(kept), ['error', 'retryAfterMs', 'hostToken', 'deviceHash'], 'the refusal itself is untouched');
});

// ---------- the body ----------

test('readBody: the media type must be application/json, parameters allowed, any case; anything else is null', async () => {
  const accepted = ['application/json', 'application/json; charset=utf-8', 'application/json;charset=UTF-8', 'Application/JSON', 'application/json ; x=1'];
  for (const type of accepted) assert.deepEqual(await readBody(post('{"code":"K7QF9"}', type)), { code: 'K7QF9' }, type);
  const refused = [
    'text/plain;x=json',
    'text/plain',
    'text/plain; charset=application/json',
    'application/json-patch+json',
    'application/jsonx',
    'application/x-json',
    'application/ld+json',
    'text/json',
    'application/x-www-form-urlencoded',
    'multipart/form-data; boundary=x',
    'application/json, text/plain',
    'application /json',
    '',
  ];
  for (const type of refused) assert.equal(await readBody(post('{"code":"K7QF9"}', type)), null, JSON.stringify(type));
  // Bytes with no Content-Type at all.
  assert.equal(await readBody(post(utf8('{"code":"K7QF9"}'), null)), null);
});

test('readBody: only a JSON object passes; arrays, other values, broken JSON, bad UTF-8 and no body are null', async () => {
  assert.deepEqual(await readBody(post('{"a":1,"b":[1,2],"c":{"d":null}}')), { a: 1, b: [1, 2], c: { d: null } });
  assert.deepEqual(await readBody(post(' {} ')), {});
  assert.deepEqual(await readBody(post('{"name":"Ada","note":"café \u{1F3B2}"}')), { name: 'Ada', note: 'café \u{1F3B2}' });
  for (const text of ['[]', '[{"a":1}]', '1', '"text"', 'null', 'true', '', '{', '{"a":1', "{'a':1}", '{"a":1}x']) {
    assert.equal(await readBody(post(text)), null, JSON.stringify(text));
  }
  // {"a":"..."} with two bytes that are not UTF-8.
  assert.equal(await readBody(post(new Uint8Array([123, 34, 97, 34, 58, 34, 0xff, 0xfe, 34, 125]))), null);
  assert.equal(await readBody(post(null)), null);
});

test('readBody: 65,536 bytes pass and 65,537 are refused, counted in bytes, whatever Content-Length says', async () => {
  const cap = DRAFT_LIMITS.bodyBytes;
  assert.equal(cap, 65_536);
  assert.equal(padded(cap).byteLength, cap);
  const fits = await readBody(post(padded(cap)));
  assert.equal(fits?.pad, 'x'.repeat(cap - 10));
  assert.equal(await readBody(post(padded(cap + 1))), null);
  // Two bytes a letter: under the cap in characters, over it in bytes.
  const text = `{"pad":"${'é'.repeat((cap - 8) / 2)}"}`;
  const wide = utf8(text);
  assert.ok(wide.byteLength > cap && text.length < cap, `${text.length} characters, ${wide.byteLength} bytes`);
  assert.equal(await readBody(post(wide)), null);
  // A Content-Length that lies, either way, changes nothing: the stream is what counts.
  assert.equal(await readBody(post(padded(cap + 1), 'application/json', { 'Content-Length': '2' })), null);
  assert.deepEqual(await readBody(post('{"a":1}', 'application/json', { 'Content-Length': '999999' })), { a: 1 });
});

test('readBody: chunked bodies are cut off past the cap too, in seeded chunk sizes around it', async () => {
  const cap = DRAFT_LIMITS.bodyBytes;
  for (let seed = 1; seed <= 24; seed += 1) {
    const r = seeded(seed);
    const size = cap - 40 + r.int(0, 80);
    const body = await readBody(streamed(chunks(cut(padded(size), r, r.pick([1_000, 9_000, 30_000])))));
    assert.equal(body !== null, size <= cap, `seed ${seed}: ${size} bytes`);
    if (body) assert.equal(String(body.pad).length, size - 10, `seed ${seed}`);
  }
  // One byte a chunk, with a two-byte letter and a four-byte emoji split across chunks.
  const text = utf8('{"name":"Bay","note":"café \u{1F3B2}"}');
  assert.deepEqual(await readBody(streamed(chunks(Array.from(text, (b) => new Uint8Array([b]))))), { name: 'Bay', note: 'café \u{1F3B2}' });
  assert.equal(await readBody(streamed(chunks([utf8('{"a":1}')]), 'text/plain;x=json')), null);
});

test('readBody: a stream that never ends is read just past the cap and cancelled; one that fails is null', async () => {
  let pulls = 0;
  let cancelled = false;
  const endless = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(16_384).fill(32));
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  assert.equal(await readBody(streamed(endless)), null);
  assert.equal(cancelled, true);
  assert.ok(pulls <= 6, `${pulls} chunks pulled`);

  // Empty chunks forever: the reads are bounded too.
  let reads = 0;
  const empty = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        reads += 1;
        controller.enqueue(new Uint8Array(0));
      },
    },
    { highWaterMark: 0 },
  );
  assert.equal(await readBody(streamed(empty)), null);
  assert.ok(reads <= DRAFT_LIMITS.bodyBytes + 2, `${reads} reads`);

  const failing = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(utf8('{"a":'));
      controller.error(new Error('connection reset'));
    },
  });
  assert.equal(await readBody(streamed(failing)), null);
});

// ---------- the device cookie and the host header ----------

test('readCookie: the device cookie by exact name, once, with a token value; anything else is null', () => {
  const r = seeded(11);
  const token = tokenOf(r);
  const cookie = (header: string) => readCookie(withHeaders({ Cookie: header }));
  assert.equal(cookie(`${DEVICE_COOKIE}=${token}`), token);
  assert.equal(cookie(`theme=dark; ${DEVICE_COOKIE}=${token}; _ga=GA1.1.5`), token);
  assert.equal(cookie(`theme=dark;${DEVICE_COOKIE}=${token}`), token);
  // Names that only look alike, and the name inside another cookie's value.
  for (const name of [`${DEVICE_COOKIE}x`, `x${DEVICE_COOKIE}`, DEVICE_COOKIE.toLowerCase(), 'drafts-device', '__Secure-drafts-device', `${DEVICE_COOKIE}-old`]) {
    assert.equal(cookie(`${name}=${token}`), null, name);
  }
  assert.equal(cookie(`theme=${DEVICE_COOKIE}=${token}`), null);
  // A name twice counts as none: the same value, another token, or one good and one bad.
  assert.equal(cookie(`${DEVICE_COOKIE}=${token}; ${DEVICE_COOKIE}=${token}`), null);
  assert.equal(cookie(`${DEVICE_COOKIE}=${token}; ${DEVICE_COOKIE}=${tokenOf(r)}`), null);
  assert.equal(cookie(`${DEVICE_COOKIE}=${token}; ${DEVICE_COOKIE}=x`), null);
  // The value must be a token: 40 to 48 base64url characters, unquoted.
  for (const value of ['', 'a'.repeat(39), 'a'.repeat(49), `"${token}"`, `${token.slice(0, 42)}=`, `${token.slice(0, 42)}.`, `${token.slice(0, 42)}+`, `${token.slice(0, 42)}/`]) {
    assert.equal(cookie(`${DEVICE_COOKIE}=${value}`), null, value);
  }
  assert.equal(cookie(`${DEVICE_COOKIE}=${'a'.repeat(40)}`), 'a'.repeat(40));
  assert.equal(cookie(`${DEVICE_COOKIE}=${'Z'.repeat(48)}`), 'Z'.repeat(48));
  assert.equal(cookie(''), null);
  assert.equal(readCookie(withHeaders({})), null);
});

test('readCookie: only spaces and tabs are stripped around a name, so a name led by another space is not the device cookie', () => {
  const r = seeded(12);
  const token = tokenOf(r);
  const planted = tokenOf(r);
  const cookie = (header: string) => readCookie(withHeaders({ Cookie: header }));
  assert.equal(cookie(`\t${DEVICE_COOKIE} =${token}`), token, 'spaces and tabs');
  // U+00A0 reaches a Worker as the byte 0xA0. Such a name carries none of the __Host- rules, so another site may set it.
  const nbsp = String.fromCharCode(0xa0);
  assert.equal(cookie(`${nbsp}${DEVICE_COOKIE}=${planted}`), null, 'a name led by U+00A0');
  assert.equal(cookie(`${DEVICE_COOKIE}${nbsp}=${planted}`), null, 'a name ending in U+00A0');
  assert.equal(cookie(`${DEVICE_COOKIE}=${token}; ${nbsp}${DEVICE_COOKIE}=${planted}`), token, 'the real cookie beside the look-alike');
  assert.equal(cookie(`${DEVICE_COOKIE}=${nbsp}${token}`), null, 'a value led by U+00A0');
  // A runtime that reads header bytes as UTF-8 would give wider spaces; Request refuses them here, so a stub carries them.
  for (const code of [0x1680, 0x2000, 0x2003, 0x2028, 0x202f, 0x205f, 0x3000, 0xfeff]) {
    const header = `${String.fromCharCode(code)}${DEVICE_COOKIE}=${planted}`;
    const stub = { headers: new Map([['Cookie', header]]) } as unknown as Request;
    assert.equal(readCookie(stub), null, `a name led by U+${code.toString(16).toUpperCase()}`);
  }
});

test('readCookie: in seeded cookie jars, a token is found exactly when the name appears once with one', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const r = seeded(seed);
    const pairs: string[] = [];
    let ours = 0;
    let value = '';
    const count = r.int(0, 6);
    for (let i = 0; i < count; i += 1) {
      const kind = r.int(0, 3);
      if (kind === 0) {
        value = tokenOf(r, r.int(38, 50));
        pairs.push(`${DEVICE_COOKIE}=${value}`);
        ours += 1;
      } else if (kind === 1) pairs.push(`${r.pick(['theme', '_ga', 'drafts', '__Host-other'])}=${tokenOf(r, r.int(1, 50))}`);
      else if (kind === 2) pairs.push(`${DEVICE_COOKIE}${r.pick(['x', '-1', '_'])}=${tokenOf(r)}`);
      else pairs.push(`${r.pick(['x', 'theme'])}=${DEVICE_COOKIE}=${tokenOf(r)}`);
    }
    const expected = ours === 1 && TOKEN_PATTERN.test(value) ? value : null;
    const headers: Record<string, string> = pairs.length > 0 ? { Cookie: pairs.join(r.pick(['; ', ';'])) } : {};
    assert.equal(readCookie(withHeaders(headers)), expected, `seed ${seed}`);
  }
});

test('deviceCookie: Path=/, 400 days, Secure, HttpOnly, SameSite=Lax, no Domain, and readCookie reads it back', () => {
  const token = tokenOf(seeded(5));
  const header = deviceCookie(token);
  assert.equal(header, `__Host-drafts-device=${token}; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Lax`);
  assert.equal(34_560_000, 400 * 86_400);
  assert.doesNotMatch(header, /domain=/i);
  // The browser sends back the name=value part.
  assert.equal(readCookie(withHeaders({ Cookie: header.split(';')[0] })), token);
});

test('readHostToken: X-Drafts-Host when it holds a token, else null; a bad header is still a header', () => {
  const token = tokenOf(seeded(6), 44);
  assert.equal(readHostToken(withHeaders({ [HOST_HEADER]: token })), token);
  for (const value of ['', 'short', `Bearer ${token}`, `${token},${token}`, 'a'.repeat(49), `${token.slice(0, 43)}.`]) {
    assert.equal(readHostToken(withHeaders({ [HOST_HEADER]: value })), null, value);
  }
  assert.equal(readHostToken(withHeaders({})), null);
  const claim = withHeaders({ [HOST_HEADER]: 'not a token' });
  assert.deepEqual([readHostToken(claim), claim.headers.has(HOST_HEADER)], [null, true]);
});

// ---------- the host environment and its marker ----------

test('hostEnvironment: theludarium.com and www are production; every other host is a preview', () => {
  const environment = (url: string) => hostEnvironment(new Request(url));
  for (const url of [`${SITE}/api/drafts`, 'https://www.theludarium.com/api/drafts/BCDFGHJKMN', 'https://THELUDARIUM.COM/api/drafts', 'https://theludarium.com:443/api/drafts']) {
    assert.equal(environment(url), 'production', url);
  }
  const previews = [
    'https://theludarium.pages.dev/api/drafts',
    'https://drafts-preview.theludarium.pages.dev/api/drafts',
    'http://localhost:8788/api/drafts',
    'http://127.0.0.1:8788/api/drafts',
    'https://shop.theludarium.com/api/drafts',
    'https://theludarium.com.example.com/api/drafts',
    'https://www.theludarium.com.example.com/api/drafts',
    'https://theludarium.com./api/drafts',
    'https://example.com/api/drafts?host=theludarium.com',
  ];
  for (const url of previews) assert.equal(environment(url), 'preview', url);
});

test('markerProblem: no marker is not-set-up, the other environment is preview, a match is fine', () => {
  const cases: [unknown, HostEnvironment, 'not-set-up' | 'preview' | null][] = [
    ['preview', 'preview', null],
    ['production', 'production', null],
    ['production', 'preview', 'preview'],
    ['preview', 'production', 'preview'],
    ['', 'production', 'preview'],
    [null, 'preview', 'not-set-up'],
    [undefined, 'production', 'not-set-up'],
  ];
  for (const [marker, environment, problem] of cases) assert.equal(markerProblem(marker, environment), problem, `${String(marker)} on ${environment}`);
});

// ---------- who a request counts as ----------

test('subjectOf: IPv4 whole, IPv6 by its /64, the IPv6 header first; nothing readable is unknown', () => {
  const subject = (headers: Record<string, string>) => subjectOf(withHeaders(headers));
  assert.equal(subject({ 'CF-Connecting-IP': '203.0.113.7' }), HERE);
  assert.equal(subject({ 'CF-Connecting-IP': '198.51.100.9' }), THERE);
  const v6: [string, string][] = [
    ['2001:db8:a:b::1', NEAR],
    ['2001:0db8:000a:000b:0000:0000:0000:0001', NEAR],
    ['2001:DB8:A:B:C:D:E:F', NEAR],
    ['2001:db8:a:b:c::', NEAR],
    ['2001:db8:a:b:c:d:203.0.113.7', NEAR],
    ['2001:db8::1', 'v6:2001:db8:0:0'],
    ['2001:db8::', 'v6:2001:db8:0:0'],
    ['2001:db8:a::b:c', 'v6:2001:db8:a:0'],
    ['1:2:3:4:5:6:7::', 'v6:1:2:3:4'],
    ['::1', 'v6:0:0:0:0'],
    ['::', 'v6:0:0:0:0'],
    ['64:ff9b::203.0.113.7', 'v6:64:ff9b:0:0'],
  ];
  for (const [address, expected] of v6) assert.equal(subject({ 'CF-Connecting-IP': address }), expected, address);
  // Pseudo IPv4: CF-Connecting-IP holds a stand-in from 240.0.0.0/4; the real address is in CF-Connecting-IPv6.
  assert.equal(subject({ 'CF-Connecting-IPv6': '2001:db8:a:b::1', 'CF-Connecting-IP': '240.16.0.1' }), NEAR);
  assert.equal(subject({ 'CF-Connecting-IPv6': 'not an address', 'CF-Connecting-IP': '203.0.113.7' }), HERE);
  // An IPv4 address written as IPv6 counts as that IPv4 address.
  assert.equal(subject({ 'CF-Connecting-IP': '::ffff:203.0.113.7' }), HERE);
  assert.equal(subject({ 'CF-Connecting-IP': '::FFFF:cb00:7107' }), HERE);
  const unreadable = [
    '',
    'not an address',
    '203.0.113',
    '203.0.113.256',
    '203.0.113.7.1',
    '203.0.113.7::1',
    '2001:db8:::1',
    '2001:db8::a::1',
    '1:2:3:4:5:6:7:8:9',
    '1:2:3:4:5:6:7',
    '1:2:3:4:5:6:7::8',
    ':1:2:3:4:5:6:7',
    '12345::1',
    '2001:db8::g',
    'fe80::1%eth0',
    '[2001:db8::1]',
    '2001:db8:a:b:c:d:e:203.0.113.7',
  ];
  for (const address of unreadable) assert.equal(subject({ 'CF-Connecting-IP': address }), 'unknown', address);
  assert.equal(subject({}), 'unknown');
  assert.equal(subject({ 'X-Forwarded-For': '203.0.113.7', 'X-Real-IP': '198.51.100.9' }), 'unknown');
});

/** IPv6 text for eight groups, written one of the ways servers write it: case, leading zeros, and :: for a run of zeros. */
function written(groups: number[], r: SeededRandom): string {
  const parts = groups.map((group) => {
    const hex = r.int(0, 1) === 0 ? group.toString(16) : group.toString(16).padStart(4, '0');
    return r.int(0, 1) === 0 ? hex : hex.toUpperCase();
  });
  const zero = groups.indexOf(0);
  if (zero < 0 || r.int(0, 1) === 0) return parts.join(':');
  let end = zero;
  while (end < groups.length && groups[end] === 0) end += 1;
  return `${parts.slice(0, zero).join(':')}::${parts.slice(end).join(':')}`;
}

test('subjectOf: every address of one /64, however it is written, is one subject; the next /64 is another', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = seeded(seed);
    const prefix = [0x2001, 0x0db8, r.int(0, 2) === 0 ? 0 : r.int(1, 0xffff), r.int(0, 2) === 0 ? 0 : r.int(1, 0xffff)];
    const expected = `v6:${prefix.map((group) => group.toString(16)).join(':')}`;
    for (let i = 0; i < 4; i += 1) {
      const host = Array.from({ length: 4 }, () => (r.int(0, 2) === 0 ? 0 : r.int(1, 0xffff)));
      const text = written([...prefix, ...host], r);
      const header = r.int(0, 1) === 0 ? 'CF-Connecting-IP' : 'CF-Connecting-IPv6';
      assert.equal(subjectOf(withHeaders({ [header]: text })), expected, `seed ${seed}: ${text}`);
    }
    const next = [...prefix.slice(0, 3), (prefix[3] + 1) & 0xffff, 0, 0, 0, 1];
    assert.notEqual(subjectOf(withHeaders({ 'CF-Connecting-IP': written(next, r) })), expected, `seed ${seed}`);
  }
});

test('subjectOf: never throws, and always answers v4, a v6 /64 or unknown, for seeded junk', () => {
  const shape = /^(v4:\d{1,3}(\.\d{1,3}){3}|v6:[0-9a-f]{1,4}(:[0-9a-f]{1,4}){3}|unknown)$/;
  const letters = [...'0123456789abcdefABCDEF:.%[] gx'];
  for (let seed = 1; seed <= 500; seed += 1) {
    const r = seeded(seed);
    const junk = Array.from({ length: r.int(0, 50) }, () => r.pick(letters)).join('');
    assert.match(subjectOf(withHeaders({ 'CF-Connecting-IP': junk, 'CF-Connecting-IPv6': junk.slice(0, r.int(0, junk.length)) })), shape, `seed ${seed}: ${junk}`);
    const v4 = Array.from({ length: 4 }, () => r.int(0, 255)).join('.');
    assert.equal(subjectOf(withHeaders({ 'CF-Connecting-IP': v4 })), `v4:${v4}`, `seed ${seed}`);
  }
});

test('platformOf: iPhone, iPad, Android, Mac, Windows and Linux from the User-Agent, else other', () => {
  const agents: [string, Platform][] = [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 'iPhone'],
    ['Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1', 'iPad'],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', 'Android'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', 'Mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 'Windows'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Linux'],
    ['Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Linux'],
    ['curl/8.7.1', 'other'],
    ['', 'other'],
  ];
  for (const [agent, platform] of agents) assert.equal(platformOf(withHeaders({ 'User-Agent': agent })), platform, agent);
  assert.equal(platformOf(withHeaders({})), 'other');
});

// ---------- database errors ----------

test('isConstraintError and isMissingTable read their phrases from real stand-in errors, and never throw', async () => {
  const db = draftsDb();
  const unique = await failure(db.batch([db.prepare("INSERT INTO draft_meta (name, value) VALUES ('environment', 'production')")]));
  assert.match(String(unique), /UNIQUE constraint failed/);
  assert.deepEqual([isConstraintError(unique), isMissingTable(unique)], [true, false]);
  const notNull = await failure(db.batch([db.prepare('INSERT INTO draft_meta (name, value) VALUES (?1, NULL)').bind('extra')]));
  assert.match(String(notNull), /NOT NULL constraint failed/);
  assert.deepEqual([isConstraintError(notNull), isMissingTable(notNull)], [true, false]);
  const empty = draftsDb({ empty: true });
  const missing = await failure(empty.batch([empty.prepare('SELECT count FROM draft_limits')]));
  assert.deepEqual([isConstraintError(missing), isMissingTable(missing)], [false, true]);
  assert.equal(isConstraintError('NOT NULL constraint failed: draft_actions.base_version'), true);
  const odd = [undefined, null, 0, Symbol('odd'), Object.create(null), { toString: () => { throw new Error('no text'); } }];
  for (const value of odd) assert.deepEqual([isConstraintError(value), isMissingTable(value)], [false, false], typeof value);
});

// ---------- limits: keys and hours ----------

test('limitHour and retryAfterMs: the UTC hour, and the time to the next one, never 0', () => {
  const at = (iso: string) => new Date(iso);
  assert.equal(limitHour(NOW), HOUR);
  assert.equal(limitHour(at('2026-12-09T23:59:59.999Z')), HOUR);
  assert.equal(limitHour(at('2026-12-10T00:00:00.000Z')), '2026-12-10T00:00:00.000Z');
  assert.equal(retryAfterMs(NOW), WAIT);
  assert.equal(retryAfterMs(at('2026-12-09T23:00:00.000Z')), 3_600_000);
  assert.equal(retryAfterMs(at('2026-12-09T23:30:00.000Z')), 1_800_000);
  assert.equal(retryAfterMs(at('2026-12-09T23:59:59.999Z')), 1);
  assert.equal(FLOOD_RETRY_MS, 60_000);
  const start = Date.UTC(2026, 11, 9);
  for (let seed = 1; seed <= 300; seed += 1) {
    const now = new Date(start + seeded(seed).int(0, 7 * 86_400_000));
    const wait = retryAfterMs(now);
    assert.ok(wait >= 1 && wait <= 3_600_000, `seed ${seed}: ${wait}`);
    assert.equal(limitHour(new Date(now.getTime() + wait)), new Date(Date.parse(limitHour(now)) + 3_600_000).toISOString(), `seed ${seed}`);
    assert.equal(limitHour(new Date(now.getTime() + wait - 1)), limitHour(now), `seed ${seed}`);
  }
});

test('limitKey: sha256 of the salt, drafts-, the scope and the subject; wwp when the salt is unset', async () => {
  assert.equal(await limitKey({ WWP_HASH_SALT: 'pepper' }, 'door-fail', HERE), await sha256Hex(`pepper:drafts-door-fail:${HERE}`));
  assert.equal(await limitKey({}, 'join', NEAR), await sha256Hex(`wwp:drafts-join:${NEAR}`));
  assert.equal(await limitKey({ WWP_HASH_SALT: '' }, 'host', '42'), await sha256Hex('wwp:drafts-host:42'));
  assert.match(await limitKey(ENV, 'player', '7'), /^[0-9a-f]{64}$/);
  const keys = await Promise.all([
    limitKey(ENV, 'door-fail', HERE),
    limitKey(ENV, 'door-fail', THERE),
    limitKey(ENV, 'door-fail-all', EVERYONE),
    limitKey(ENV, 'key-fail', HERE),
    limitKey(ENV, 'join', HERE),
    limitKey(ENV, 'create', HERE),
    limitKey({ WWP_HASH_SALT: 'other-salt' }, 'door-fail', HERE),
  ]);
  assert.equal(new Set(keys).size, keys.length);
});

test('limitOf: each scope with its PER_HOUR limit in the hour of now, create by mode', async () => {
  const limits: [LimitScope, string, number][] = [
    ['door-fail', HERE, PER_HOUR.doorFail],
    ['door-fail-all', EVERYONE, PER_HOUR.doorFailAll],
    ['key-fail', HERE, PER_HOUR.keyFail],
    ['join', HERE, PER_HOUR.join],
    ['create', HERE, PER_HOUR.create.key],
    ['player', '7', PER_HOUR.player],
    ['host', '42', PER_HOUR.host],
  ];
  assert.deepEqual(
    limits.map(([, , limit]) => limit),
    [30, 150, 20, 150, 10, 240, 300],
  );
  for (const [scope, subject, limit] of limits) {
    assert.deepEqual(await limitOf(ENV, scope, subject, NOW), { window: HOUR, key: await limitKey(ENV, scope, subject), limit }, scope);
  }
  assert.equal((await limitOf(ENV, 'create', HERE, NOW, 'key')).limit, 10);
  assert.equal((await limitOf(ENV, 'create', HERE, NOW, 'open')).limit, 3);
  assert.equal((await limitOf(ENV, 'host', '42', NOW, 'open')).limit, 300);
});

// ---------- limits: reserve, then give back ----------

test('reserve and giveBack, door: the address row and the global row, one query each way, never below 0', async () => {
  const db = metered(draftsDb());
  const mine = await limitOf(ENV, 'door-fail', HERE, NOW);
  const all = await limitOf(ENV, 'door-fail-all', EVERYONE, NOW);
  const held = await reserve(db, ENV, 'door', HERE, NOW, 'preview');
  assert.deepEqual(held, { window: HOUR, keys: [mine.key, all.key] });
  assert.equal(db.meter.queries, 1);
  assert.deepEqual([countOf(db, mine), countOf(db, all)], [1, 1]);
  assert.ok(passed(held));
  db.meter.reset();
  await giveBack(db, held);
  assert.equal(db.meter.queries, 1);
  assert.deepEqual([countOf(db, mine), countOf(db, all)], [0, 0]);
  await giveBack(db, held);
  assert.deepEqual([countOf(db, mine), countOf(db, all)], [0, 0]);
});

test('reserve, door: 30 wrong codes an hour from one address, then slow; right codes give theirs back', async () => {
  const db = draftsDb();
  const mine = await limitOf(ENV, 'door-fail', HERE, NOW);
  const all = await limitOf(ENV, 'door-fail-all', EVERYONE, NOW);
  for (let i = 1; i < PER_HOUR.doorFail; i += 1) assert.ok(passed(await reserve(db, ENV, 'door', HERE, NOW, 'preview')), `wrong code ${i}`);
  for (let i = 1; i <= 5; i += 1) {
    const right = await reserve(db, ENV, 'door', HERE, NOW, 'preview');
    assert.ok(passed(right), `right code ${i}`);
    await giveBack(db, right);
  }
  assert.deepEqual([countOf(db, mine), countOf(db, all)], [29, 29]);
  assert.ok(passed(await reserve(db, ENV, 'door', HERE, NOW, 'preview')), 'wrong code 30');
  const before = db.dump();
  for (let i = 1; i <= 3; i += 1) assert.deepEqual(await reserve(db, ENV, 'door', HERE, NOW, 'preview'), { error: 'slow', retryAfterMs: WAIT }, `try ${30 + i}`);
  assert.deepEqual(db.dump(), before, 'a refused try is given back at once');
  assert.ok(passed(await reserve(db, ENV, 'door', THERE, NOW, 'preview')), 'another address is not slowed');
  assert.ok(passed(await reserve(db, ENV, 'door', HERE, new Date('2026-12-10T00:00:00.000Z'), 'preview')), 'the next hour starts over');
});

test('reserve, door: 150 wrong codes from everyone pause typed codes everywhere; host keys still count apart', async () => {
  const db = draftsDb();
  const all = await limitOf(ENV, 'door-fail-all', EVERYONE, NOW);
  for (let a = 1; a <= 5; a += 1) {
    for (let i = 1; i <= PER_HOUR.doorFail; i += 1) assert.ok(passed(await reserve(db, ENV, 'door', `v4:203.0.113.${a}`, NOW, 'preview')), `address ${a}, try ${i}`);
  }
  assert.equal(countOf(db, all), 150);
  const [before] = await db.batch([limitRead(db, all)]);
  assert.equal(limitReached(all, before.results[0]?.count), true);
  const fresh = await limitOf(ENV, 'door-fail', THERE, NOW);
  assert.deepEqual(await reserve(db, ENV, 'door', THERE, NOW, 'preview'), { error: 'door-paused', retryAfterMs: WAIT });
  assert.deepEqual([countOf(db, all), countOf(db, fresh)], [150, 0]);
  // An address past its own limit hears slow, and its try never reaches the count of everyone.
  assert.deepEqual(await reserve(db, ENV, 'door', 'v4:203.0.113.1', NOW, 'preview'), { error: 'slow', retryAfterMs: WAIT });
  assert.equal(countOf(db, all), 150);
  assert.ok(passed(await reserve(db, ENV, 'key', THERE, NOW, 'preview')));
  assert.ok(passed(await reserve(db, ENV, 'door', THERE, new Date('2026-12-10T00:00:00.000Z'), 'preview')), 'the next hour starts over');
});

test('reserve and giveBack, key: 20 wrong host keys an hour from one address, then slow', async () => {
  const db = draftsDb();
  const mine = await limitOf(ENV, 'key-fail', HERE, NOW);
  const held = await reserve(db, ENV, 'key', HERE, NOW, 'preview');
  assert.deepEqual(held, { window: HOUR, keys: [mine.key] });
  assert.ok(passed(held));
  await giveBack(db, held);
  assert.equal(countOf(db, mine), 0);
  for (let i = 1; i <= PER_HOUR.keyFail; i += 1) assert.ok(passed(await reserve(db, ENV, 'key', HERE, NOW, 'preview')), `wrong key ${i}`);
  assert.deepEqual(await reserve(db, ENV, 'key', HERE, NOW, 'preview'), { error: 'slow', retryAfterMs: WAIT });
  assert.equal(countOf(db, mine), 20);
  assert.equal(countOf(db, await limitOf(ENV, 'door-fail-all', EVERYONE, NOW)), 0, 'host keys never pause typed codes');
});

test('reserve and giveBack, join and create: their own rows and limits, create by mode', async () => {
  const db = draftsDb();
  const join = await limitOf(ENV, 'join', NEAR, NOW);
  const held = await reserve(db, ENV, 'join', NEAR, NOW, 'preview');
  assert.deepEqual(held, { window: HOUR, keys: [join.key] });
  assert.ok(passed(held));
  await giveBack(db, held);
  assert.equal(countOf(db, join), 0);
  for (let i = 1; i <= PER_HOUR.join; i += 1) assert.ok(passed(await reserve(db, ENV, 'join', NEAR, NOW, 'preview')), `join ${i}`);
  assert.deepEqual(await reserve(db, ENV, 'join', NEAR, NOW, 'preview'), { error: 'slow', retryAfterMs: WAIT });
  assert.equal(countOf(db, join), 150);

  const create = await limitOf(ENV, 'create', HERE, NOW);
  for (let i = 1; i <= PER_HOUR.create.open; i += 1) assert.ok(passed(await reserve(db, ENV, 'create', HERE, NOW, 'preview', 'open')), `open create ${i}`);
  assert.deepEqual(await reserve(db, ENV, 'create', HERE, NOW, 'preview', 'open'), { error: 'slow', retryAfterMs: WAIT });
  // One row per address whatever the mode: key mode allows 10 in all.
  for (let i = 4; i <= PER_HOUR.create.key; i += 1) assert.ok(passed(await reserve(db, ENV, 'create', HERE, NOW, 'preview')), `key create ${i}`);
  assert.deepEqual(await reserve(db, ENV, 'create', HERE, NOW, 'preview', 'key'), { error: 'slow', retryAfterMs: WAIT });
  assert.equal(countOf(db, create), 10);
  const last = { window: HOUR, keys: [create.key] };
  await giveBack(db, last);
  assert.ok(passed(await reserve(db, ENV, 'create', HERE, NOW, 'preview')), 'one given back lets one more in');
});

test('reserve: 200 parallel wrong codes from one address let exactly 30 through, in any order', async (t) => {
  const mine = await limitOf(ENV, 'door-fail', NEAR, NOW);
  const all = await limitOf(ENV, 'door-fail-all', EVERYONE, NOW);
  for (const order of ['as they come', 'every answer held back'] as const) {
    const db = metered(draftsDb());
    const target = order === 'as they come' ? db : heldBack(db, 200);
    const started = performance.now();
    const tries = await Promise.all(Array.from({ length: 200 }, () => reserve(target, ENV, 'door', NEAR, NOW, 'preview')));
    t.diagnostic(`${order}: 200 reservations in ${Math.round(performance.now() - started)} ms`);
    assert.equal(tries.filter(passed).length, 30, order);
    assert.ok(
      tries.every((x) => passed(x) || x.error === 'slow'),
      order,
    );
    assert.deepEqual([countOf(db, mine), countOf(db, all)], [30, 30], order);
    // One batch a try, and one give-back for each refused try.
    assert.equal(db.meter.queries, 200 + 170, order);
  }
});

test('reserve: a burst from one address never pauses typed codes for anyone else, even before it is given back', async () => {
  const db = draftsDb();
  const target = heldBack(db, 301);
  const flood = Promise.all(Array.from({ length: 300 }, () => reserve(target, ENV, 'door', HERE, NOW, 'preview')));
  // The other address tries after all 300 have landed and before any is given back.
  await target.landed(300);
  const other = await reserve(target, ENV, 'door', THERE, NOW, 'preview');
  const tries = await flood;
  assert.equal(tries.filter(passed).length, 30);
  assert.ok(tries.every((x) => passed(x) || x.error === 'slow'));
  assert.ok(passed(other), JSON.stringify(other));
  assert.equal(countOf(db, await limitOf(ENV, 'door-fail-all', EVERYONE, NOW)), 31);
});

test('reserve: 100 parallel wrong host keys let exactly 20 through, every answer held back', async () => {
  const db = draftsDb();
  const target = heldBack(db, 100);
  const tries = await Promise.all(Array.from({ length: 100 }, () => reserve(target, ENV, 'key', HERE, NOW, 'preview')));
  assert.equal(tries.filter(passed).length, 20);
  assert.equal(countOf(db, await limitOf(ENV, 'key-fail', HERE, NOW)), 20);
});

test('reserve: seeded parallel bursts from many addresses never pass a limit, and only passes stay counted', async () => {
  for (let seed = 1; seed <= 12; seed += 1) {
    const r = seeded(seed);
    const db = draftsDb();
    const addresses = Array.from({ length: r.int(2, 9) }, (_, i) => `v4:203.0.113.${i + 1}`);
    // Odd seeds stay under the global 150 in all; even seeds go well past it.
    const sent = Array.from({ length: seed % 2 === 1 ? r.int(60, 150) : r.int(200, 320) }, () => r.pick(addresses));
    const target = r.int(0, 1) === 0 ? db : heldBack(db, sent.length);
    const tries = await Promise.all(sent.map((address) => reserve(target, ENV, 'door', address, NOW, 'preview')));
    let total = 0;
    for (const address of addresses) {
      const mine = tries.filter((x, i) => sent[i] === address && passed(x)).length;
      total += mine;
      assert.ok(mine <= 30, `seed ${seed}: ${address} passed ${mine}`);
      assert.equal(countOf(db, await limitOf(ENV, 'door-fail', address, NOW)), mine, `seed ${seed}: ${address}`);
      if (sent.length <= 150) assert.equal(mine, Math.min(30, sent.filter((s) => s === address).length), `seed ${seed}: ${address}`);
    }
    assert.ok(total <= 150, `seed ${seed}: ${total} passed`);
    assert.equal(countOf(db, await limitOf(ENV, 'door-fail-all', EVERYONE, NOW)), total, `seed ${seed}`);
    const refusals = new Set(tries.filter((x): x is LimitRefusal => !passed(x)).map((x) => x.error));
    assert.ok([...refusals].every((error) => error === 'slow' || error === 'door-paused'), `seed ${seed}`);
    if (sent.length <= 150) assert.ok(!refusals.has('door-paused'), `seed ${seed}: under 150 tries in all, typed codes never pause`);
  }
});

test('reserve counts in the hour of the request clock reading, never the machine clock', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2031-06-01T12:34:00.000Z') });
  const db = draftsDb();
  const held = await reserve(db, ENV, 'door', HERE, NOW, 'preview');
  assert.ok(passed(held));
  assert.equal(held.window, HOUR);
  assert.deepEqual(
    db.rows('SELECT DISTINCT window_start FROM draft_limits').map((row) => row.window_start),
    [HOUR],
  );
});

test('reserve: a marker that does not match, or no marker, counts nothing and turns the try away before any compare', async () => {
  const cases: [string | null, HostEnvironment, MarkerRefusal['error']][] = [
    ['production', 'preview', 'preview'],
    ['preview', 'production', 'preview'],
    [null, 'preview', 'not-set-up'],
    [null, 'production', 'not-set-up'],
  ];
  for (const [marker, environment, error] of cases) {
    const db = metered(draftsDb({ marker }));
    // A count the database's own environment made earlier: within its limit, so only the marker keeps the global row still.
    const mine = await limitOf(ENV, 'door-fail', HERE, NOW);
    db.rows('INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, ?2, 3)', mine.window, mine.key);
    const before = db.dump();
    for (const kind of ['door', 'key', 'join', 'create'] as const) {
      assert.deepEqual(await reserve(db, ENV, kind, HERE, NOW, environment), { error }, `${String(marker)} marker, ${environment} address, ${kind}`);
    }
    assert.deepEqual(db.dump(), before, `${String(marker)} marker on a ${environment} address writes nothing`);
    assert.equal(db.meter.queries, 4, 'still one batch a try');
  }
  const production = draftsDb({ marker: 'production' });
  assert.ok(passed(await reserve(production, ENV, 'door', HERE, NOW, 'production')), 'a production marker on a production address counts');
  assert.equal(countOf(production, await limitOf(ENV, 'door-fail-all', EVERYONE, NOW)), 1);
});

// ---------- limits: counted inside a write batch ----------

test('limitUpsert: first in a write batch it answers the new count, and rolls back with the batch', async () => {
  const db = draftsDb();
  const limit = await limitOf(ENV, 'player', '7', NOW);
  const [first] = await db.batch([limitUpsert(db, limit), db.prepare('SELECT 1 AS one')]);
  assert.deepEqual(first.results, [{ count: 1 }]);
  const [second] = await db.batch([limitUpsert(db, limit)]);
  assert.deepEqual(second.results, [{ count: 2 }]);
  const before = db.dump();
  const clash = db.prepare("INSERT INTO draft_meta (name, value) VALUES ('environment', 'production')");
  assert.equal(isConstraintError(await failure(db.batch([limitUpsert(db, limit), clash]))), true);
  assert.deepEqual(db.dump(), before);
  assert.equal(countOf(db, limit), 2);
});

test('limitLine: the guard line holds while the new count is within the limit; past it the guarded write fails whole', async () => {
  const db = draftsDb();
  const limit = await limitOf(ENV, 'host', '42', NOW);
  const line = limitLine(limit, 3);
  assert.deepEqual(line, {
    sql: '(SELECT count FROM draft_limits WHERE window_start = ?3 AND key_hash = ?4) <= ?5',
    values: [HOUR, limit.key, 300],
  });
  // A guard as section 5 builds one: a NOT NULL column that gets NULL when a line is false.
  const guarded = () =>
    db
      .prepare(`INSERT INTO draft_errors (route, code, detail, created_at) VALUES (?1, 'guard', '', CASE WHEN ${line.sql} THEN ?2 ELSE NULL END)`)
      .bind('POST /api/drafts/:slug/host', NOW.toISOString(), ...line.values);
  db.rows('INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, ?2, 298)', limit.window, limit.key);
  await db.batch([limitUpsert(db, limit), guarded()]);
  await db.batch([limitUpsert(db, limit), guarded()]);
  assert.equal(countOf(db, limit), 300, 'the 300th host write lands');
  const before = db.dump();
  const err = await failure(db.batch([limitUpsert(db, limit), guarded()]));
  assert.match(String(err), /NOT NULL constraint failed/);
  assert.equal(isConstraintError(err), true);
  assert.deepEqual(db.dump(), before, 'the 301st rolls back, its count included');
  // Read back, as a failed batch is classified: the stored count has reached the limit.
  const [read] = await db.batch([limitRead(db, limit)]);
  assert.deepEqual(read.results, [{ count: 300 }]);
  assert.equal(limitReached(limit, read.results[0]?.count), true);
  // The next hour has its own row, so the same draft writes again.
  const later = await limitOf(ENV, 'host', '42', new Date('2026-12-10T00:05:00.000Z'));
  const laterLine = limitLine(later, 1);
  const [upserted, check] = await db.batch([limitUpsert(db, later), db.prepare(`SELECT ${laterLine.sql} AS ok`).bind(...laterLine.values)]);
  assert.deepEqual([upserted.results, check.results], [[{ count: 1 }], [{ ok: 1 }]]);
});

test('limitRead and limitReached: a missing row is 0; reached means one more would pass the limit', async () => {
  const db = draftsDb();
  const limit = await limitOf(ENV, 'door-fail-all', EVERYONE, NOW);
  const [none] = await db.batch([limitRead(db, limit)]);
  assert.deepEqual(none.results, []);
  for (const [count, reached] of [[undefined, false], [null, false], [0, false], [149, false], [150, true], [151, true], ['150', true]] as const) {
    assert.equal(limitReached(limit, count), reached, String(count));
  }
});

test('tidyLimits: deletes the hours that started more than two hours before now, and keeps the rest', async () => {
  const db = draftsDb();
  const hours = ['2026-12-09T19:00:00.000Z', '2026-12-09T20:00:00.000Z', '2026-12-09T21:00:00.000Z', '2026-12-09T22:00:00.000Z', HOUR];
  for (const hour of hours) db.rows('INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, ?2, 1)', hour, 'k');
  const [gone] = await db.batch([tidyLimits(db, NOW, 'preview')]);
  assert.equal(gone.meta.changes, 3);
  assert.deepEqual(
    db.rows('SELECT window_start FROM draft_limits ORDER BY window_start').map((row) => row.window_start),
    ['2026-12-09T22:00:00.000Z', HOUR],
  );
});

test('tidyLimits: a marker that does not match, or no marker, deletes nothing', async () => {
  const cases: [string | null, HostEnvironment][] = [
    ['production', 'preview'],
    ['preview', 'production'],
    [null, 'preview'],
    [null, 'production'],
  ];
  for (const [marker, environment] of cases) {
    const db = draftsDb({ marker });
    db.rows('INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, ?2, 1)', '2026-12-09T19:00:00.000Z', 'k');
    const before = db.dump();
    const [gone] = await db.batch([tidyLimits(db, NOW, environment)]);
    assert.equal(gone.meta.changes, 0, `${String(marker)} marker on a ${environment} address`);
    assert.deepEqual(db.dump(), before, `${String(marker)} marker on a ${environment} address`);
  }
});

// ---------- the error log ----------

test('logError: one console line and one row, with every secret of the request and every token-like run masked', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  const db = draftsDb();
  const r = seeded(21);
  const cookieToken = tokenOf(r, 43);
  const hostToken = tokenOf(r, 44);
  const doorCode = doorOf(r, DOOR_LENGTH);
  const doorKey = doorOf(r, DOOR_KEY_LENGTH);
  const hostKey = 'Cam+host/key=24-or-more-chars';
  const stray = tokenOf(r, 40);
  const short = 'b'.repeat(39);
  const err = new Error(`lookup failed: cookie ${cookieToken}, host ${hostToken}, code ${doorCode}, key ${doorKey}, host key ${hostKey}, hash ${stray}, short ${short}`);
  await logError(db, 'POST /api/drafts/door', err, 42, NOW, 'preview', [cookieToken, hostToken, doorCode, doorKey, hostKey]);
  assert.deepEqual(errorRows(db), [
    {
      route: 'POST /api/drafts/door',
      code: 'thrown',
      detail: `lookup failed: cookie [secret], host [secret], code [secret], key [secret], host key [secret], hash [token], short ${short}`,
      draft_id: 42,
      created_at: NOW.toISOString(),
    },
  ]);
  assert.equal(log.mock.callCount(), 1);
  const line = log.mock.calls[0].arguments.map(String).join(' ');
  assert.match(line, /POST \/api\/drafts\/door/);
  for (const secret of [cookieToken, hostToken, doorCode, doorKey, hostKey, stray]) assert.ok(!line.includes(secret), 'the console line is masked too');
});

test('logError: a secret inside another goes whole, empty secrets are skipped, and detail is cut to 300 characters', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const db = draftsDb();
  await logError(db, 'POST /api/drafts/:slug', new Error('key K7QF9MXYZW and code K7QF9'), 3, NOW, 'preview', ['K7QF9', 'K7QF9MXYZW']);
  await logError(db, 'POST /api/drafts/:slug', new Error('plain words'), null, NOW, 'preview', ['', null, undefined, 42, { a: 1 }]);
  await logError(db, 'POST /api/drafts/:slug', new Error('. '.repeat(400)), Number.NaN, NOW, 'preview', []);
  await logError(db, 'POST /api/drafts/:slug', new Error(`${'.'.repeat(299)}\u{1F3B2} and more`), 1.5, NOW, 'preview', []);
  const rows = errorRows(db);
  assert.deepEqual(
    rows.map((row) => [row.detail, row.draft_id]),
    [
      ['key [secret] and code [secret]', 3],
      ['plain words', null],
      ['. '.repeat(150), null],
      ['.'.repeat(299), null],
    ],
  );
});

test('logError: what is thrown can be anything, and the row says what it could', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  const db = draftsDb();
  const thrown = [undefined, null, 'a string', 42, Symbol('odd'), Object.create(null), { toString: () => { throw new Error('no text'); } }];
  for (const value of thrown) await logError(db, 'GET /api/drafts/:slug', value, null, NOW, 'preview', []);
  assert.deepEqual(
    errorRows(db).map((row) => row.detail),
    ['undefined', 'null', 'a string', '42', 'Symbol(odd)', 'unreadable error', 'unreadable error'],
  );
  assert.equal(log.mock.callCount(), thrown.length);
});

test('logError: a marker that does not match, or no marker, writes nothing at all, even past 500 rows', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const cases: [string | null, HostEnvironment][] = [
    ['production', 'preview'],
    ['preview', 'production'],
    [null, 'preview'],
    [null, 'production'],
  ];
  for (const [marker, environment] of cases) {
    const db = draftsDb({ marker });
    fill(db, 600);
    const before = db.dump();
    await logError(db, 'GET /api/drafts/:slug', new Error('boom'), 7, NOW, environment, []);
    assert.deepEqual(db.dump(), before, `${String(marker)} marker on a ${environment} address`);
  }
  const production = draftsDb({ marker: 'production' });
  await logError(production, 'GET /api/drafts/:slug', new Error('boom'), 7, NOW, 'production', []);
  assert.equal(errorRows(production).length, 1, 'a production marker on a production address writes');
});

test('logError: trims draft_errors to the newest 500 rows, from any starting size', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const db = draftsDb();
  fill(db, 600);
  await logError(db, 'POST /api/drafts/:slug', new Error('newest'), null, NOW, 'preview', []);
  assert.deepEqual(db.rows('SELECT min(id) AS low, max(id) AS high, count(*) AS n FROM draft_errors'), [{ low: 102, high: 601, n: 500 }]);
  assert.deepEqual(db.rows('SELECT detail FROM draft_errors WHERE id = 601'), [{ detail: 'newest' }]);
  for (let seed = 1; seed <= 8; seed += 1) {
    const r = seeded(seed);
    const size = r.pick([0, 1, r.int(2, 498), 499, 500, r.int(501, 700)]);
    const one = draftsDb();
    fill(one, size);
    await logError(one, 'POST /api/drafts/:slug', new Error(`seed ${seed}`), null, NOW, 'preview', []);
    const [shape] = one.rows('SELECT min(id) AS low, max(id) AS high, count(*) AS n FROM draft_errors');
    assert.deepEqual(shape, { low: Math.max(1, size + 2 - 500), high: size + 1, n: Math.min(size + 1, 500) }, `seed ${seed}: ${size} rows before`);
  }
});

test('logError never throws: no database, no tables, a throwing prepare, a failing batch', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  const real = draftsDb();
  const broken: DraftsD1[] = [
    draftsDb({ empty: true }),
    {
      prepare: () => {
        throw new Error('D1 is down');
      },
      batch: async () => [],
    },
    { prepare: (sql) => real.prepare(sql), batch: async () => Promise.reject(new Error('D1_ERROR: network lost')) },
  ];
  await logError(undefined, 'GET /api/drafts/:slug', new Error('no binding'), null, NOW, 'preview', []);
  for (const db of broken) await logError(db, 'GET /api/drafts/:slug', new Error('broken'), null, NOW, 'preview', []);
  assert.equal(log.mock.callCount(), 1 + broken.length, 'each still leaves its console line');
  assert.deepEqual(errorRows(real), []);
});

test('logError stamps the request clock reading, never the machine clock', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2031-06-01T12:34:00.000Z') });
  const db = draftsDb();
  await logError(db, 'POST /api/drafts/:slug', new Error('late'), 9, NOW, 'preview', []);
  assert.deepEqual(db.rows('SELECT created_at FROM draft_errors'), [{ created_at: NOW.toISOString() }]);
});
