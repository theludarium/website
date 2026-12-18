// Tests for Cube drafts door codes, door keys, slugs and seeds, and the checks on typed codes, ids, action ids and
// tokens (src/lib/drafts/codes.ts): only the door alphabet, rejection sampling driven by scripted bytes, typed-code
// cleaning, base64url keys against Node's encoder, isToken's 20 distinct symbols, action ids that refuse
// `system-`, and the makers pages share (newToken, newActionId) with isSlug. Every random case is seeded and names
// its seed.
// Spec: docs/drafts/SPEC.md; DATA-AND-API.md sections 3, 5, 6, 9, 11 and 12 (the codes.test.ts row); PAGES.md
// sections 13.1 and 15 (newToken, newActionId, isSlug).
// Run: node --test tests/drafts/codes.test.ts
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import * as codes from '../../src/lib/drafts/codes.ts';
import {
  cleanDoorCode,
  isActionId,
  isDoorKey,
  isId,
  isSlug,
  isToken,
  newActionId,
  newDoorCode,
  newDoorKey,
  newSeed,
  newSlug,
  newToken,
} from '../../src/lib/drafts/codes.ts';
import { seeded } from '../../src/lib/drafts/random.ts';
import { DOOR_ALPHABET, DOOR_KEY_LENGTH, DOOR_LENGTH, SLUG_LENGTH, TOKEN_PATTERN } from '../../src/lib/drafts/shared.ts';

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const CODE = new RegExp(`^[${DOOR_ALPHABET}]{${DOOR_LENGTH}}$`);
const SLUG = new RegExp(`^[${DOOR_ALPHABET}]{${SLUG_LENGTH}}$`);

/** A seeded stand-in for crypto.getRandomValues. */
function seededBytes(seed: number) {
  const r = seeded(seed);
  return (bytes: Uint8Array): Uint8Array => {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = r.int(0, 255);
    return bytes;
  };
}

/** A byte source that hands out `script` in order and counts its calls. Running dry is a test failure. */
function scripted(script: readonly number[]) {
  let at = 0;
  let calls = 0;
  const random = (bytes: Uint8Array): Uint8Array => {
    calls += 1;
    for (let i = 0; i < bytes.length; i += 1) {
      if (at >= script.length) throw new Error('the scripted bytes ran dry');
      bytes[i] = script[at];
      at += 1;
    }
    return bytes;
  };
  return { random, used: () => at, calls: () => calls };
}

/** A token of `length` characters cycling through the first `symbols` base64url symbols. */
const cycled = (symbols: number, length: number) => Array.from({ length }, (_, i) => BASE64URL[i % symbols]).join('');

test('codes: exports exactly the names of DATA-AND-API.md section 11 and PAGES.md section 15', () => {
  assert.deepEqual(Object.keys(codes).sort(), [
    'cleanDoorCode',
    'isActionId',
    'isDoorKey',
    'isId',
    'isSlug',
    'isToken',
    'newActionId',
    'newDoorCode',
    'newDoorKey',
    'newSeed',
    'newSlug',
    'newToken',
  ]);
});

// ---------- codes and slugs ----------

test('newDoorCode and newSlug: only symbols of the door alphabet, at their lengths', () => {
  assert.equal(DOOR_ALPHABET.length, 28);
  assert.doesNotMatch(DOOR_ALPHABET, /[0O1IL]|[AEU]/);
  for (let seed = 1; seed <= 300; seed += 1) {
    const random = seededBytes(seed);
    assert.match(newDoorCode(random), CODE, `seed ${seed}`);
    assert.match(newSlug(random), SLUG, `seed ${seed}`);
  }
});

test('newDoorCode: bytes of 252 and up are drawn again, and only the missing symbols are asked for', () => {
  const first = scripted([252, 253, 254, 255, 0, 1, 2, 3, 4]);
  assert.equal(newDoorCode(first.random), '23456');
  assert.equal(first.used(), 9);

  // 5 bytes asked for, 2 thrown away, then 2 more asked for.
  const second = scripted([0, 255, 1, 2, 252, 3, 27]);
  assert.equal(newDoorCode(second.random), '2345Z');
  assert.deepEqual([second.used(), second.calls()], [7, 2]);

  // 251 is the last byte kept: 251 = 28 x 8 + 27, the last symbol.
  assert.equal(newSlug(scripted([251, 28, 55, 56, 83, 84, 111, 112, 139, 140]).random), 'Z2Z2Z2Z2Z2');
});

test('newDoorCode: every symbol comes from exactly 9 of the 252 byte values kept', () => {
  const block = Array.from({ length: 256 }, (_, i) => i);
  const source = scripted([...block, ...block, ...block, ...block, ...block]);
  const counts = new Map<string, number>();
  // 5 blocks keep 5 x 252 = 1,260 bytes: 252 codes of 5 symbols.
  for (let i = 0; i < 252; i += 1) {
    for (const symbol of newDoorCode(source.random)) counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
  }
  assert.deepEqual([...counts.keys()].sort(), [...DOOR_ALPHABET].sort());
  for (const symbol of DOOR_ALPHABET) assert.equal(counts.get(symbol), 45, symbol);
});

test('newDoorCode and newSlug: a source that never gives a byte below 252 stops with an error', () => {
  let calls = 0;
  const broken = (bytes: Uint8Array) => {
    calls += 1;
    return bytes.fill(255);
  };
  assert.throws(() => newDoorCode(broken), /random source/);
  assert.ok(calls > 1 && calls <= 64, `${calls} calls`);
  calls = 0;
  assert.throws(() => newSlug(broken), /random source/);
  assert.ok(calls > 1 && calls <= 64, `${calls} calls`);
});

// ---------- keys and seeds ----------

test('newDoorKey: 16 bytes in base64url with no padding, 22 characters, as Node encodes them', () => {
  const counting = Array.from({ length: 16 }, (_, i) => i);
  assert.equal(newDoorKey(scripted(counting).random), Buffer.from(counting).toString('base64url'));
  assert.equal(newDoorKey(scripted(Array(16).fill(255)).random), Buffer.from(Array(16).fill(255)).toString('base64url'));
  for (let seed = 1; seed <= 200; seed += 1) {
    const key = newDoorKey(seededBytes(seed));
    const expected = Buffer.from(seededBytes(seed)(new Uint8Array(16))).toString('base64url');
    assert.equal(key, expected, `seed ${seed}`);
    assert.equal(key.length, DOOR_KEY_LENGTH, `seed ${seed}`);
    assert.ok(isDoorKey(key), `seed ${seed}`);
  }
});

test('newSeed: four bytes read as an unsigned 32-bit number', () => {
  assert.equal(newSeed(scripted([0, 0, 0, 0]).random), 0);
  assert.equal(newSeed(scripted([255, 255, 255, 255]).random), 4_294_967_295);
  assert.equal(newSeed(scripted([1, 2, 3, 4]).random), 0x01020304);
  assert.equal(newSeed(scripted([128, 0, 0, 0]).random), 2_147_483_648);
  for (let seed = 1; seed <= 300; seed += 1) {
    const value = newSeed(seededBytes(seed));
    assert.ok(Number.isInteger(value) && value >= 0 && value <= 4_294_967_295, `seed ${seed}: ${value}`);
  }
});

test('newDoorKey and newSeed: a source that gives too few bytes stops with an error', () => {
  const short = () => new Uint8Array(3);
  assert.throws(() => newDoorKey(short), /random source/);
  assert.throws(() => newSeed(short), /random source/);
});

// ---------- typed codes ----------

test('cleanDoorCode: upper-cases and drops spaces, dots and hyphens', () => {
  const cases: [unknown, string][] = [
    ['bcd23', 'BCD23'],
    ['BCD23', 'BCD23'],
    [' B c-d.2 3 ', 'BCD23'],
    ['b\tc\nd 2 3', 'BCD23'],
    ['BCD\u201323', 'BCD23'],
    ['BC\u2010D\u221223', 'BCD23'],
    // Wide letters and digits from some phone keyboards.
    ['\uff22\uff23\uff24\uff12\uff13', 'BCD23'],
    ['zz-zz-z', 'ZZZZZ'],
  ];
  for (const [typed, code] of cases) assert.equal(cleanDoorCode(typed), code, JSON.stringify(typed));
});

test('cleanDoorCode: anything that is not 5 symbols of the alphabet is null', () => {
  const refused: unknown[] = [
    'BCD2',
    'BCD234',
    'BCO23',
    'BC023',
    'BCI23',
    'BC123',
    'BCL23',
    'BCA23',
    'BCE23',
    'BC_23',
    'BC+23',
    'BCD23\u200b',
    '',
    '     ',
    12345,
    null,
    undefined,
    ['BCD23'],
    { code: 'BCD23' },
  ];
  for (const typed of refused) assert.equal(cleanDoorCode(typed), null, JSON.stringify(typed));
});

test('isDoorKey: 22 characters of base64url', () => {
  assert.ok(isDoorKey('AAECAwQFBgcICQoLDA0ODw'));
  assert.ok(isDoorKey('_-_-_-_-_-_-_-_-_-_-_-'));
  for (const bad of ['AAECAwQFBgcICQoLDA0OD', 'AAECAwQFBgcICQoLDA0ODwA', 'AAECAwQFBgcICQoLDA0OD+', 'AAECAwQFBgcICQoLDA0OD/', 'AAECAwQFBgcICQoLDA0O==', 22, null]) {
    assert.ok(!isDoorKey(bad), JSON.stringify(bad));
  }
});

// ---------- tokens, action ids and ids ----------

test('isToken: TOKEN_PATTERN and at least 20 different symbols', () => {
  assert.ok(isToken(cycled(43, 43)));
  assert.ok(isToken(cycled(20, 43)), '20 symbols');
  assert.ok(!isToken(cycled(19, 43)), '19 symbols');
  assert.ok(!isToken('a'.repeat(43)), 'one symbol');
  assert.ok(isToken(cycled(40, 40)), '40 characters');
  assert.ok(isToken(cycled(48, 48)), '48 characters');
  assert.ok(!isToken(cycled(39, 39)), '39 characters');
  assert.ok(!isToken(cycled(49, 49)), '49 characters');
  for (const symbol of ['+', '/', '=', ' ', '.']) {
    const token = cycled(42, 42) + symbol;
    assert.ok(!isToken(token), JSON.stringify(symbol));
  }
  for (const bad of [null, undefined, 43, ['x'], { token: cycled(43, 43) }]) assert.ok(!isToken(bad), JSON.stringify(bad));
});

test('isToken: every 32-byte base64url token from a fair source passes, and nothing passes that the pattern refuses', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const token = Buffer.from(seededBytes(seed)(new Uint8Array(32))).toString('base64url');
    assert.equal(token.length, 43, `seed ${seed}`);
    assert.ok(isToken(token), `seed ${seed}: ${token}`);
  }
  for (let length = 30; length <= 60; length += 1) {
    const token = cycled(64, length);
    assert.equal(isToken(token), TOKEN_PATTERN.test(token), `${length} characters`);
  }
});

test('isActionId: 16 to 64 characters of [A-Za-z0-9_-], never starting with system-', () => {
  const kept = ['0f8fad5b-d9cb-469f-a165-70867728950e', 'a'.repeat(16), 'Z'.repeat(64), 'act_ion-0123456789', 'System-0123456789ab'];
  for (const id of kept) assert.ok(isActionId(id), id);
  const refused: unknown[] = [
    'a'.repeat(15),
    'a'.repeat(65),
    'system-close-12345',
    'system-freeze-12345',
    'system-0123456789abcdef',
    'has space 0123456789',
    'dot.0123456789abcdef',
    '0f8fad5b-d9cb-469f-a165-70867728950\u00e9',
    '',
    1234567890123456,
    null,
  ];
  for (const id of refused) assert.ok(!isActionId(id), JSON.stringify(id));
});

test('isId: decimal text from 1, at most 15 digits', () => {
  for (const id of ['1', '9', '42', '100', '999999999999999']) assert.ok(isId(id), id);
  const refused: unknown[] = ['0', '01', '-1', '+1', '1.5', '1e3', ' 1', '1 ', '1000000000000000', '\u0663', '', 1, null, ['1']];
  for (const id of refused) assert.ok(!isId(id), JSON.stringify(id));
});

// ---------- the makers pages share ----------

test('newToken: 32 bytes in base64url, 43 characters, as Node encodes them, and every one passes isToken', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const made = newToken(seededBytes(seed));
    assert.equal(made, Buffer.from(seededBytes(seed)(new Uint8Array(32))).toString('base64url'), `seed ${seed}`);
    assert.equal(made.length, 43, `seed ${seed}`);
    assert.ok(isToken(made), `seed ${seed}`);
  }
  assert.notEqual(newToken(seededBytes(1)), newToken(seededBytes(2)));
});

test('newToken: a draw with fewer than 20 different symbols is thrown away and drawn again', () => {
  const fair = Array.from({ length: 32 }, (_, i) => i * 7 + 3);
  const source = scripted([...Array(32).fill(0), ...fair]);
  assert.equal(newToken(source.random), Buffer.from(fair).toString('base64url'));
  assert.deepEqual([source.used(), source.calls()], [64, 2]);
});

test('newActionId: 16 bytes in base64url, 22 characters, as Node encodes them, and every one passes isActionId', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const id = newActionId(seededBytes(seed));
    assert.equal(id, Buffer.from(seededBytes(seed)(new Uint8Array(16))).toString('base64url'), `seed ${seed}`);
    assert.equal(id.length, 22, `seed ${seed}`);
    assert.ok(isActionId(id), `seed ${seed}`);
  }
  const random = seededBytes(9);
  assert.notEqual(newActionId(random), newActionId(random), 'each call draws new bytes');
});

test('newActionId: a draw that starts with system- is thrown away and drawn again', () => {
  const kept = Buffer.from('system-AAAAAAAAAAAAAAA', 'base64url');
  assert.equal(kept.length, 16);
  assert.equal(kept.toString('base64url'), 'system-AAAAAAAAAAAAAAA');
  const fair = Array.from({ length: 16 }, (_, i) => i + 1);
  const source = scripted([...kept, ...fair]);
  assert.equal(newActionId(source.random), Buffer.from(fair).toString('base64url'));
  assert.deepEqual([source.used(), source.calls()], [32, 2]);
});

test('newToken and newActionId: a broken source stops with an error', () => {
  const short = () => new Uint8Array(3);
  assert.throws(() => newToken(short), /random source/);
  assert.throws(() => newActionId(short), /random source/);
  let calls = 0;
  const flat = (bytes: Uint8Array) => {
    calls += 1;
    return bytes.fill(0);
  };
  assert.throws(() => newToken(flat), /random source/);
  assert.ok(calls > 1 && calls <= 64, `${calls} calls`);
});

test('isSlug: exactly 10 symbols of the door alphabet', () => {
  for (let seed = 1; seed <= 100; seed += 1) assert.ok(isSlug(newSlug(seededBytes(seed))), `seed ${seed}`);
  assert.ok(isSlug('BCD2345678'));
  const refused: unknown[] = [
    'BCD234567',
    'BCD23456789',
    'bcd2345678',
    'BCD234567O',
    'BCD2345670',
    'BCD234567A',
    'BCD234567_',
    'BCD23 5678',
    'BCD2345678\n',
    ' BCD2345678',
    '../version',
    '',
    1234567892,
    null,
    undefined,
    ['BCD2345678'],
  ];
  for (const value of refused) assert.ok(!isSlug(value), JSON.stringify(value));
});
