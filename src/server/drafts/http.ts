// Request trust for the drafts routes: answers and refusals with their headers, the capped JSON body, the device
// cookie and host header, the host environment and marker, the address a request counts under, and D1 error phrases.
// Spec: docs/drafts/SPEC.md; DATA-AND-API.md sections 3, 5, 7 and 9.
import {
  DEVICE_COOKIE,
  DRAFTS_HEADER,
  DRAFT_ERROR_STATUS,
  DRAFT_LIMITS,
  HOST_HEADER,
  TOKEN_PATTERN,
  type DraftErrorCode,
  type ErrorAnswer,
} from '../../lib/drafts/shared.ts';
import type { Tools } from './env.ts';

// ---------- answers ----------

/** Set on every drafts answer, refusals included: JSON, never cached, marked as drafts, never sniffed. */
const ANSWER_HEADERS: [string, string][] = [
  ['Content-Type', 'application/json; charset=utf-8'],
  ['Cache-Control', 'no-store'],
  [DRAFTS_HEADER, '1'],
  ['X-Content-Type-Options', 'nosniff'],
];

/**
 * A drafts answer: `body` as JSON with the drafts headers. `headers` (a Set-Cookie, say) are
 * added first, so they can never replace one of the drafts headers.
 */
export function answer(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  const all = new Headers(headers);
  for (const [name, value] of ANSWER_HEADERS) all.set(name, value);
  return new Response(JSON.stringify(body), { status, headers: all });
}

/**
 * A refusal from a server module as an answer: `'error' in result ? refuse(result) : answer(result)`.
 * The status comes from DRAFT_ERROR_STATUS; an engine refusal (with `from`) is always 409, and so
 * is a code the table does not hold. Only the fields of ErrorAnswer are copied, one by one, so
 * nothing else a server module kept on the object can reach the page.
 */
export function refuse(refusal: ErrorAnswer): Response {
  const body: ErrorAnswer = { error: refusal.error };
  if (refusal.from !== undefined) body.from = refusal.from;
  if (refusal.snapshot !== undefined) body.snapshot = refusal.snapshot;
  if (refusal.retryAfterMs !== undefined) body.retryAfterMs = refusal.retryAfterMs;
  if (refusal.playerId !== undefined) body.playerId = refusal.playerId;
  if (refusal.blocks !== undefined) body.blocks = refusal.blocks;
  return answer(body, statusOf(refusal));
}

/** The status of a refusal: 409 for an engine code (with `from`), else its row of DRAFT_ERROR_STATUS, else 409. */
function statusOf(refusal: ErrorAnswer): number {
  // Own keys only, so a stray name such as constructor can never become a status.
  if (refusal.from !== undefined || !Object.hasOwn(DRAFT_ERROR_STATUS, refusal.error)) return 409;
  return DRAFT_ERROR_STATUS[refusal.error as DraftErrorCode];
}

// ---------- the body ----------

/**
 * The JSON object a write carries, or null for anything else, which routes answer 400 `bad`. The
 * media type must be exactly application/json (parameters such as charset allowed; media types
 * ignore case), the bytes are read from the stream and cut off past 65,536 whatever
 * Content-Length says, the text must be UTF-8, and it must parse to an object.
 */
export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (mediaType(request.headers.get('Content-Type')) !== 'application/json') return null;
  const bytes = await readCapped(request.body, DRAFT_LIMITS.bodyBytes);
  if (!bytes) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** "Application/JSON; charset=utf-8" becomes "application/json". */
const mediaType = (header: string | null) => (header ?? '').split(';')[0].trim().toLowerCase();

/** Every byte of a stream, or null when there is none, it fails, or it runs past `cap`. */
async function readCapped(stream: ReadableStream<Uint8Array> | null, cap: number): Promise<Uint8Array | null> {
  if (!stream) return null;
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    // A read that does not end the stream almost always adds bytes, so cap + 1 reads bound even a
    // stream of empty chunks.
    for (let reads = 0; reads <= cap; reads += 1) {
      const { done, value } = await reader.read();
      if (done) return joined(chunks, size);
      size += value.byteLength;
      if (size > cap) break;
      chunks.push(value);
    }
  } catch {
    return null;
  }
  await reader.cancel().catch(() => undefined);
  return null;
}

function joined(chunks: Uint8Array[], size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

// ---------- the device cookie and the host header ----------

/** 400 days, the longest a browser keeps a cookie. */
const DEVICE_COOKIE_SECONDS = 34_560_000;

/**
 * Spaces and tabs at either end, the only whitespace RFC 6265 strips around a cookie's name and value. Not
 * String.trim, which also strips U+00A0 and other Unicode spaces that a browser keeps as part of a name.
 */
const COOKIE_SPACE = /^[ \t]+|[ \t]+$/g;

/**
 * The device token in this request's cookie, or null. The Cookie header is split on semicolons
 * and matched by exact name, with only spaces and tabs stripped around it, so a look-alike name
 * such as one led by a no-break space (which another site may set, free of the __Host- rules)
 * never counts; a name sent twice counts as no cookie, and the value must match TOKEN_PATTERN.
 */
export function readCookie(request: Request): string | null {
  const header = request.headers.get('Cookie');
  if (!header) return null;
  let value: string | null = null;
  let seen = 0;
  // One pass over the pairs of one header.
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=');
    if (eq < 0 || pair.slice(0, eq).replace(COOKIE_SPACE, '') !== DEVICE_COOKIE) continue;
    seen += 1;
    value = pair.slice(eq + 1).replace(COOKIE_SPACE, '');
  }
  return seen === 1 && value !== null && TOKEN_PATTERN.test(value) ? value : null;
}

/** The Set-Cookie value that keeps a device token: Secure, HttpOnly, Lax, for 400 days. `token` has passed TOKEN_PATTERN. */
export const deviceCookie = (token: string) => `${DEVICE_COOKIE}=${token}; Path=/; Max-Age=${DEVICE_COOKIE_SECONDS}; Secure; HttpOnly; SameSite=Lax`;

/**
 * The host token in X-Drafts-Host when it could be one, else null. A header that is sent but is
 * not a token is still a host claim: check `request.headers.has(HOST_HEADER)` to tell it from no header.
 */
export function readHostToken(request: Request): string | null {
  const token = request.headers.get(HOST_HEADER);
  return token !== null && TOKEN_PATTERN.test(token) ? token : null;
}

// ---------- the host environment and its marker ----------

/** Where a request came in: production only on the site's own two names. */
export type HostEnvironment = 'production' | 'preview';

const PRODUCTION_HOSTS = ['theludarium.com', 'www.theludarium.com'];

/** 'production' for theludarium.com and www.theludarium.com; every other host, pages.dev and localhost included, is 'preview'. */
export function hostEnvironment(request: Request): HostEnvironment {
  return PRODUCTION_HOSTS.includes(new URL(request.url).hostname) ? 'production' : 'preview';
}

/**
 * Why the database's marker (draft_meta 'environment') turns this request away: 'not-set-up'
 * when there is none, 'preview' when it names the other environment, null when it matches.
 */
export function markerProblem(marker: unknown, environment: HostEnvironment): 'not-set-up' | 'preview' | null {
  if (typeof marker !== 'string') return 'not-set-up';
  return marker === environment ? null : 'preview';
}

/**
 * markerProblem where a drafts route refuses the request: a missing marker is also written to console.error (section 9,
 * Missing setup), so the owner sees it in the Workers logs as well as in the owner list. A marker naming the other
 * environment is answered `preview` and not logged.
 */
export function markerRefusal(marker: unknown, environment: HostEnvironment): 'not-set-up' | 'preview' | null {
  const problem = markerProblem(marker, environment);
  if (problem === 'not-set-up') console.error('Drafts: the drafts database has no environment marker; add it (docs/drafts/SETUP.md, step 3).');
  return problem;
}

// ---------- who a request counts as ----------

/**
 * The address a request counts under for rate limits: `v4:203.0.113.7` for IPv4, the /64 as
 * `v6:2001:db8:a:b` for IPv6. CF-Connecting-IPv6 is read first (it holds the real address when
 * Pseudo IPv4 rewrites CF-Connecting-IP), then CF-Connecting-IP. An IPv4 address written as IPv6
 * (::ffff:203.0.113.7) counts as IPv4. With no readable address, 'unknown', shared by all such requests.
 */
export function subjectOf(request: Request): string {
  return addressSubject(request.headers.get('CF-Connecting-IPv6')) ?? addressSubject(request.headers.get('CF-Connecting-IP')) ?? 'unknown';
}

function addressSubject(raw: string | null): string | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  const v4 = ipv4(text);
  if (v4) return `v4:${v4.join('.')}`;
  const groups = ipv6(text);
  if (!groups) return null;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return `v4:${[groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join('.')}`;
  }
  return `v6:${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}`;
}

/** The four bytes of a dotted IPv4 address, each 0 to 255 in at most 3 digits, or null. */
function ipv4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return null;
  return parts.map(Number);
}

/** The longest IPv6 text: eight groups with an IPv4 tail. */
const IPV6_LENGTH = 45;

/** The eight 16-bit groups of an IPv6 address, with :: filled and a dotted IPv4 tail read, or null. */
function ipv6(text: string): number[] | null {
  if (text.length > IPV6_LENGTH || !/^[0-9A-Fa-f:.]+$/.test(text)) return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  if (halves.length === 1) {
    const groups = ipv6Groups(halves[0].split(':'));
    return groups && groups.length === 8 ? groups : null;
  }
  const head = halves[0] === '' ? [] : ipv6Groups(halves[0].split(':'), false);
  const tail = halves[1] === '' ? [] : ipv6Groups(halves[1].split(':'));
  // :: stands for at least one group of zeros.
  if (!head || !tail || head.length + tail.length > 7) return null;
  return [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

/** Groups of 1 to 4 hex digits, the last of them perhaps a dotted IPv4 address (two groups), or null. */
function ipv6Groups(parts: string[], ipv4Tail = true): number[] | null {
  const groups: number[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const v4 = ipv4Tail && i === parts.length - 1 ? ipv4(part) : null;
    if (v4) groups.push(v4[0] * 256 + v4[1], v4[2] * 256 + v4[3]);
    else if (/^[0-9A-Fa-f]{1,4}$/.test(part)) groups.push(parseInt(part, 16));
    else return null;
  }
  return groups;
}

/** What hosts see on each hold (draft_holds.platform), read from the User-Agent. */
export type Platform = 'iPhone' | 'iPad' | 'Android' | 'Mac' | 'Windows' | 'Linux' | 'other';

/** Checked in this order: iPhones say "like Mac OS X", and Android says "Linux". */
const PLATFORMS: [Platform, RegExp][] = [
  ['iPhone', /iPhone/],
  ['iPad', /iPad/],
  ['Android', /Android/],
  ['Mac', /Macintosh|Mac OS X/],
  ['Windows', /Windows/],
  ['Linux', /Linux/],
];

/** The platform a request came from, for hosts telling two phones apart; 'other' when the User-Agent says none of them. */
export function platformOf(request: Request): Platform {
  const agent = request.headers.get('User-Agent') ?? '';
  for (const [platform, pattern] of PLATFORMS) if (pattern.test(agent)) return platform;
  return 'other';
}

// ---------- database errors ----------

/** The text of anything thrown, or '' when even that fails. */
function errorText(err: unknown): string {
  try {
    return String(err instanceof Error ? err.message : err);
  } catch {
    return '';
  }
}

/** True when a failed batch says "constraint failed", which D1 and node:sqlite both say (section 5, classify step 8). */
export const isConstraintError = (err: unknown) => errorText(err).includes('constraint failed');

/** True when the drafts tables are missing, as when DRAFTS_DB is bound before the migration runs: routes answer 503 `not-set-up`. */
export const isMissingTable = (err: unknown) => errorText(err).includes('no such table');

// ---------- tools ----------

/**
 * The tools a route hands down: its one clock reading, random bytes from crypto, and fetch.
 * Workers refuse getRandomValues and fetch called as methods of another object, so both are wrapped.
 * The drafts server never makes arrays over shared memory, so every array here sits on an ArrayBuffer.
 */
export function liveTools(now: Date): Tools {
  return {
    now,
    random: (bytes) => crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>),
    fetch: (input, init) => fetch(input, init),
  };
}
