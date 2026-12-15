// Door codes, door keys, slugs and flight seeds for Cube drafts, and the checks on typed codes, ids, action ids
// and tokens. Pure and fit for the browser: randomness comes in through `random`. Spec: docs/drafts/SPEC.md;
// DATA-AND-API.md sections 3, 5 and 9.
import { DOOR_ALPHABET, DOOR_KEY_LENGTH, DOOR_LENGTH, SLUG_LENGTH, TOKEN_PATTERN } from './shared.ts';
import type { Seed } from './types.ts';

/** Fills the array with random bytes and returns it: crypto.getRandomValues in production, seeded in tests. */
type RandomBytes = (bytes: Uint8Array) => Uint8Array;

/** Bytes below 252 = 28 x 9 make a symbol; the rest are drawn again, so each of the 28 symbols is equally likely. */
const ACCEPT_BELOW = DOOR_ALPHABET.length * Math.floor(256 / DOOR_ALPHABET.length);
/** Calls to `random` for one code or slug. A fair source needs one or two; running out means it is broken. */
const MAX_DRAWS = 64;
/** 16 random bytes are 22 base64url characters, DOOR_KEY_LENGTH. */
const DOOR_KEY_BYTES = 16;
/** 32 random bytes are 43 base64url characters, inside TOKEN_PATTERN. */
const TOKEN_BYTES = 32;
/** 16 random bytes are 22 base64url characters, inside the 16 to 64 an action id may have. */
const ACTION_ID_BYTES = 16;
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const DOOR_CODE = new RegExp(`^[${DOOR_ALPHABET}]{${DOOR_LENGTH}}$`);
const DOOR_KEY = new RegExp(`^[A-Za-z0-9_-]{${DOOR_KEY_LENGTH}}$`);
const SLUG = new RegExp(`^[${DOOR_ALPHABET}]{${SLUG_LENGTH}}$`);
/** Spaces, dots and hyphens typed inside a code. Dash look-alikes and the minus sign count as hyphens. */
const CODE_SEPARATORS = /[\s.\u2010-\u2015\u2212-]/g;
/** Ids in bodies are decimal text from 1, at most 15 digits, so every one is a safe integer. */
const ID = /^[1-9][0-9]{0,14}$/;
const ACTION_ID = /^[A-Za-z0-9_-]{16,64}$/;
/** Clean-up writes its own actions as system-close-<id> and system-freeze-<id>, so pages may not use the prefix. */
const SYSTEM_PREFIX = 'system-';
/** A host or device token uses at least this many different symbols. */
const TOKEN_SYMBOLS = 20;

// ---------- making codes, keys, slugs and seeds ----------

/** A new door code: 5 symbols of the door alphabet. Throws only when `random` is broken. */
export function newDoorCode(random: RandomBytes): string {
  return drawSymbols(random, DOOR_LENGTH);
}

/** A new door key: 16 random bytes in base64url, 22 characters. Throws only when `random` is broken. */
export function newDoorKey(random: RandomBytes): string {
  return base64url(takeBytes(random, DOOR_KEY_BYTES));
}

/** A new slug: 10 symbols of the door alphabet, public in links. Throws only when `random` is broken. */
export function newSlug(random: RandomBytes): string {
  return drawSymbols(random, SLUG_LENGTH);
}

/** A new flight seed: 4 random bytes read as an unsigned 32-bit number, 0 to 4294967295. Throws only when `random` is broken. */
export function newSeed(random: RandomBytes): Seed {
  const [a, b, c, d] = takeBytes(random, 4);
  return ((a * 256 + b) * 256 + c) * 256 + d;
}

/**
 * A new host or device token: 32 random bytes in base64url, 43 characters. Drawn again until isToken passes, which a
 * fair source does on the first draw (43 random symbols hold fewer than 20 different ones far less than once in
 * 10^9). Throws only when `random` is broken.
 */
export function newToken(random: RandomBytes): string {
  return drawUntil(random, TOKEN_BYTES, isToken);
}

/**
 * A new action id: 16 random bytes in base64url, 22 characters. Drawn again until isActionId passes, so it never
 * starts with the prefix clean-up keeps. Throws only when `random` is broken.
 */
export function newActionId(random: RandomBytes): string {
  return drawUntil(random, ACTION_ID_BYTES, isActionId);
}

/** `count` random bytes in base64url, drawn again until `passes` says yes, at most MAX_DRAWS calls in all. */
function drawUntil(random: RandomBytes, count: number, passes: (text: string) => boolean): string {
  for (let draw = 0; draw < MAX_DRAWS; draw += 1) {
    const text = base64url(takeBytes(random, count));
    if (passes(text)) return text;
  }
  throw new Error('The random source gave no usable bytes.');
}

/** `count` symbols of the door alphabet. Bytes of 252 and up are drawn again, at most MAX_DRAWS calls in all. */
function drawSymbols(random: RandomBytes, count: number): string {
  let out = '';
  for (let draw = 0; draw < MAX_DRAWS && out.length < count; draw += 1) {
    const want = count - out.length;
    const bytes = random(new Uint8Array(want));
    for (let i = 0; i < want && i < bytes.length; i += 1) {
      if (bytes[i] < ACCEPT_BELOW) out += DOOR_ALPHABET[bytes[i] % DOOR_ALPHABET.length];
    }
  }
  // Not something a person can cause: a fair source leaves a code short after 64 draws far less than once in 10^50.
  if (out.length < count) throw new Error('The random source gave no usable bytes.');
  return out;
}

/** Exactly `count` bytes from `random`. */
function takeBytes(random: RandomBytes, count: number): Uint8Array {
  const bytes = random(new Uint8Array(count));
  if (!(bytes instanceof Uint8Array) || bytes.length < count) throw new Error('The random source gave too few bytes.');
  return bytes.length === count ? bytes : bytes.slice(0, count);
}

/** base64url with no padding. */
function base64url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const left = bytes.length - i;
    const n = (bytes[i] << 16) | ((left > 1 ? bytes[i + 1] : 0) << 8) | (left > 2 ? bytes[i + 2] : 0);
    out += BASE64URL[(n >> 18) & 63] + BASE64URL[(n >> 12) & 63];
    if (left > 1) out += BASE64URL[(n >> 6) & 63];
    if (left > 2) out += BASE64URL[n & 63];
  }
  return out;
}

// ---------- checks on what people send ----------

/**
 * A typed door code made ready for the lookup: NFKC (so wide letters from some phone keyboards count),
 * upper case, and no spaces, dots or hyphens. Null unless exactly 5 symbols of the door alphabet are left.
 */
export function cleanDoorCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.normalize('NFKC').toUpperCase().replace(CODE_SEPARATORS, '');
  return DOOR_CODE.test(code) ? code : null;
}

/** True for 22 characters of base64url, the shape of a door key. Whether it opens a draft is the lookup's job. */
export function isDoorKey(value: unknown): value is string {
  return typeof value === 'string' && DOOR_KEY.test(value);
}

/** True for a slug as links carry it: exactly 10 symbols of the door alphabet. Whether a draft has it is the lookup's job. */
export function isSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG.test(value);
}

/** True for 16 to 64 characters of `[A-Za-z0-9_-]` that do not start with `system-`. */
export function isActionId(value: unknown): value is string {
  return typeof value === 'string' && ACTION_ID.test(value) && !value.startsWith(SYSTEM_PREFIX);
}

/** True for a host or device token: TOKEN_PATTERN from shared.ts and at least 20 different symbols. */
export function isToken(value: unknown): value is string {
  // The pattern caps the length at 48 first, so the set below is small.
  return typeof value === 'string' && TOKEN_PATTERN.test(value) && new Set(value).size >= TOKEN_SYMBOLS;
}

/** True for an id as bodies carry it: decimal text from 1, at most 15 digits. */
export function isId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}
