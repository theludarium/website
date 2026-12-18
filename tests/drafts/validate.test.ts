// Tests for reading and cleaning Cube drafts request bodies (src/lib/drafts/validate.ts): handles and one-line text,
// every player and host action shape of DATA-AND-API.md section 7 and its refusals, create and rescue bodies, the
// device cookie rule, ballots, the canonical body and its hash, and the detail kept with each action. Random bodies
// are seeded and every assert in a seeded loop names its seed.
// Spec: docs/drafts/DATA-AND-API.md sections 3, 5, 7, 9 and 12 (the validate.test.ts row).
// Run: node --test tests/drafts/validate.test.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { seeded } from '../../src/lib/drafts/random.ts';
import { DRAFT_LIMITS, type ActionDetail, type CreateBody, type HostAction, type PlayerAction } from '../../src/lib/drafts/shared.ts';
import type { SeededRandom } from '../../src/lib/drafts/types.ts';
import * as validate from '../../src/lib/drafts/validate.ts';
import {
  actionDetail,
  bodyHash,
  canonicalJson,
  cleanBallot,
  cleanHandle,
  cleanText,
  handleKey,
  readCreate,
  readHostAction,
  readPlayerAction,
  readRescue,
} from '../../src/lib/drafts/validate.ts';

type HostKind = HostAction['action'];
type PlayerKind = PlayerAction['action'];
type Body = Record<string, unknown>;

const ID = 'act-0123456789abcdef';
/** Invented tokens: 43 base64url characters, all different. */
const TOKEN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq';
const OTHER_TOKEN = 'qponmlkjihgfedcbaZYXWVUTSRQPONMLKJIHGFEDCBA';
const DEVICE = '0123456789_-abcdefghijklmnopqrstuvwxyzABCDE';
const WEAK_TOKEN = 'ab'.repeat(21) + 'c';
const KEY = 'AAECAwQFBgcICQoLDA0ODw';
const CLOSE = '2026-12-11T03:00:00.000Z';
const COOKIE = { cookie: true };
const NO_COOKIE = { cookie: false };

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const host = (action: string, fields: Body = {}): Body => ({ actionId: ID, seen: 3, action, ...fields });
const player = (action: string, fields: Body = {}): Body => ({ actionId: ID, action, ...fields });
/** A value of another type than `value`. */
const wrong = (value: unknown): unknown =>
  typeof value === 'string' ? 7 : typeof value === 'number' ? '7' : typeof value === 'boolean' ? 'true' : 'x';
const without = (body: Body, key: string): Body => Object.fromEntries(Object.entries(body).filter(([k]) => k !== key));

/** Freezes a JSON value all the way down (a few levels is all these bodies have). */
function frozen<T>(value: T, depth = 0): T {
  if (depth < 8 && typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) frozen(item, depth + 1);
    Object.freeze(value);
  }
  return value;
}

/** Every host action of section 7 with every field it can carry. */
const HOST_FULL: Record<HostKind, Body> = {
  settings: { title: 'Friday Cube', roundMinutes: 55, closesAt: CLOSE },
  door: { op: 'rotate' },
  cohost: { token: TOKEN, label: 'Bay' },
  revoke: { hostId: '2' },
  close: {},
  delete: {},
  'add-cube': { name: 'Bramble' },
  'remove-cube': { cubeId: '3' },
  'add-player': { handle: 'Ash' },
  'rename-player': { playerId: '4', handle: 'Bay' },
  'remove-players': { playerIds: ['4', '5'] },
  'remove-hold': { holdId: '9' },
  'confirm-hold': { holdId: '9' },
  'lock-player': { playerId: '4', locked: true },
  'set-ballot': { playerId: '4', flightId: '1', ranking: ['2', '1'], avoid: ['3'] },
  'set-flight': {
    flightId: '1',
    podCount: 2,
    lineup: ['1', '2'],
    locks: [{ playerId: '4', cubeId: '1' }],
    featured: { playerId: '5', cubeId: '2' },
  },
  stage: { flightId: '1' },
  unstage: { flightId: '1' },
  'edit-seating': { flightId: '1', edit: { kind: 'seat', playerId: '4', table: 2 } },
  fire: { flightId: '1', force: true },
  'start-round': { podId: '6', round: 1, startTimer: true },
  timer: { podId: '6', round: 1, op: 'extend', seconds: -300 },
  'set-result': { podId: '6', round: 1, playerId: '4', result: { kind: 'games', won: 2, lost: 1, drawn: 1 } },
  drop: { podId: '6', playerId: '4', won: 1 },
  reinstate: { podId: '6', playerId: '4' },
  'add-late': { podId: '6', playerId: '8', seat: 9 },
  'remove-from-pod': { podId: '6', playerId: '4' },
  'move-to-pod': { podId: '6', toPodId: '7', playerId: '4' },
  'set-pod-cube': { podId: '6', cubeId: '2', swapWith: '7' },
  'undo-round': { podId: '6', round: 2 },
  repair: { podId: '6', round: 2, reopen: ['4'], pullIn: ['8'], pairs: [['4', '8'], ['5', null]] },
  'set-rounds': { podId: '6', rounds: 4 },
  'finish-pod': { podId: '6' },
  'reopen-pod': { podId: '6' },
  reseat: { podId: '6', order: ['5', '4', '8'] },
};

/** Every host action with only the fields it cannot do without. */
const HOST_MINIMAL: Record<HostKind, Body> = {
  settings: {},
  door: { op: 'shut' },
  cohost: { token: TOKEN },
  revoke: { hostId: '2' },
  close: {},
  delete: {},
  'add-cube': { libraryId: '7' },
  'remove-cube': { cubeId: '3' },
  'add-player': { handle: 'Ash' },
  'rename-player': { playerId: '4', handle: 'Bay' },
  'remove-players': { playerIds: ['4'] },
  'remove-hold': { holdId: '9' },
  'confirm-hold': { holdId: '9' },
  'lock-player': { playerId: '4', locked: false },
  'set-ballot': { playerId: '4', flightId: '1', ranking: null },
  'set-flight': { flightId: '1' },
  stage: { flightId: '1' },
  unstage: { flightId: '1' },
  'edit-seating': { flightId: '1', edit: { kind: 'add-table', cubeId: '3' } },
  fire: { flightId: '1' },
  'start-round': { podId: '6', round: 1 },
  timer: { podId: '6', round: 0, op: 'pause' },
  'set-result': { podId: '6', round: 1, playerId: '4', result: null },
  drop: { podId: '6', playerId: '4' },
  reinstate: { podId: '6', playerId: '4' },
  'add-late': { podId: '6', playerId: '8' },
  'remove-from-pod': { podId: '6', playerId: '4' },
  'move-to-pod': { podId: '6', toPodId: '7', playerId: '4' },
  'set-pod-cube': { podId: '6', cubeId: '2' },
  'undo-round': { podId: '6', round: 1 },
  repair: { podId: '6', round: 1 },
  'set-rounds': { podId: '6', rounds: 1 },
  'finish-pod': { podId: '6' },
  'reopen-pod': { podId: '6' },
  reseat: { podId: '6', order: [] },
};

/** Every player action with every field it can carry. */
const PLAYER_FULL: Record<PlayerKind, Body> = {
  join: { code: 'BCD23', handle: 'Ash', deviceToken: DEVICE },
  reattach: { key: KEY, playerId: '4', switch: true, deviceToken: DEVICE },
  release: {},
  rename: { handle: 'Bay' },
  leave: {},
  ballot: { flightId: '1', ranking: ['2', '1'], avoid: ['3', '2'] },
  report: { podId: '6', round: 2, result: { kind: 'concede', won: 1 } },
  drop: { podId: '6', won: 0 },
};

/** Every player action with only the fields it cannot do without (join and reattach then lean on the cookie). */
const PLAYER_MINIMAL: Record<PlayerKind, Body> = {
  join: { code: 'BCD23', handle: 'Ash' },
  reattach: { key: KEY, playerId: '4' },
  release: {},
  rename: { handle: 'Bay' },
  leave: {},
  ballot: { flightId: '1', ranking: null },
  report: { podId: '6', round: 1, result: { kind: 'win' } },
  drop: { podId: '6' },
};

const HOST_KINDS = Object.keys(HOST_FULL) as HostKind[];
const PLAYER_KINDS = Object.keys(PLAYER_FULL) as PlayerKind[];

const CREATE_FULL: CreateBody = {
  actionId: ID,
  hostToken: TOKEN,
  hostKey: 'local-host-key-0000000000000000',
  turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
  cubes: [{ libraryId: '7' }, { name: 'Arcana' }],
  title: 'Friday Cube',
  roundMinutes: 50,
  closesAt: CLOSE,
  practice: true,
  host: { handle: 'Sam', deviceToken: DEVICE },
};

const RESCUE: Body = { action: 'rescue', actionId: ID, hostKey: 'local-host-key-0000000000000000', code: 'BCD23', token: TOKEN };

/** The body fields actionDetail may keep (section 5). */
const DETAIL_FROM_BODY = [
  'flightId',
  'podId',
  'toPodId',
  'swapWith',
  'playerId',
  'playerIds',
  'holdId',
  'hostId',
  'cubeId',
  'libraryId',
  'round',
  'rounds',
  'op',
  'seconds',
  'locked',
  'force',
  'switch',
  'won',
  'startTimer',
  'edit',
];

test('validate: exports the names of DATA-AND-API.md section 11, plus bodyHash for the body hash of section 5', () => {
  assert.deepEqual(Object.keys(validate).sort(), [
    'actionDetail',
    'bodyHash',
    'canonicalJson',
    'cleanBallot',
    'cleanHandle',
    'cleanText',
    'handleKey',
    'readCreate',
    'readHostAction',
    'readPlayerAction',
    'readRescue',
  ]);
});

// ---------- handles ----------

test('cleanHandle: NFKC, invisible and control characters removed, curly apostrophes straightened, spaces collapsed', () => {
  const cases: [string, string][] = [
    ['Sam', 'Sam'],
    ['  Sam   Ash  ', 'Sam Ash'],
    ['Sam\tAsh', 'Sam Ash'],
    ['Sam\nAsh', 'Sam Ash'],
    ['Sam\u00a0Ash', 'Sam Ash'],
    ['\uff33\uff41\uff4d', 'Sam'],
    ['\ufb01ona', 'fiona'],
    ['Sa\u200bm', 'Sam'],
    ['Sa\u200dm\u2060', 'Sam'],
    ['Sa\u00adm', 'Sam'],
    ['\u202eSam', 'Sam'],
    ['\ufeffSam', 'Sam'],
    ['Sa\u0007m', 'Sam'],
    ['Sa\u0085m', 'Sam'],
    ['O\u2019Neil', "O'Neil"],
    ['O\u2018Neil', "O'Neil"],
    ['Zoe\u0308', 'Zo\u00eb'],
    ['Jos\u00e9', 'Jos\u00e9'],
    ['\u0141ukasz', '\u0141ukasz'],
    ['Ada L.', 'Ada L.'],
    ['ada-l', 'ada-l'],
    ['Cam_2', 'Cam_2'],
    ['42', '42'],
    ['Sam' + '\u200b'.repeat(40), 'Sam'],
  ];
  for (const [typed, handle] of cases) assert.equal(cleanHandle(typed), handle, JSON.stringify(typed));
});

test('cleanHandle: only Latin letters, ASCII digits, space, dot, underscore, apostrophe and hyphen, from a letter or digit', () => {
  const refused: unknown[] = [
    'Sam\u{1F3B2}',
    '<b>Sam',
    'Sam!',
    'Sam@example.com',
    'Sam\u2014Ash',
    'Sam\u2013Ash',
    'Sam\u2010Ash',
    'q\u0301a',
    '.Sam',
    "'Sam",
    '-Sam',
    '_Sam',
    '\u0663\u0664',
    '\u5c71\u7530',
    '',
    '  ',
    '\u200b\u200b\u200b',
    7,
    null,
    undefined,
    ['Sam'],
  ];
  for (const typed of refused) assert.equal(cleanHandle(typed), null, JSON.stringify(typed));
});

test('cleanHandle: look-alike letters from other scripts are refused, not folded', () => {
  // Cyrillic A, Cyrillic Dze, Greek Alpha, and a Cyrillic small a inside an otherwise Latin name.
  for (const typed of ['\u0410da', '\u0405am', '\u0391da', 'Ad\u0430']) assert.equal(cleanHandle(typed), null, JSON.stringify(typed));
  // Wide Latin letters are the same letters, so NFKC folds them; that is not a look-alike.
  assert.equal(cleanHandle('\uff21da'), 'Ada');
});

test('cleanHandle: 2 to 24 characters, counted after cleaning', () => {
  assert.equal(cleanHandle('A'), null);
  assert.equal(cleanHandle('Ab'), 'Ab');
  assert.equal(cleanHandle('x'.repeat(24)), 'x'.repeat(24));
  assert.equal(cleanHandle('x'.repeat(25)), null);
  assert.equal(cleanHandle('A' + '\u200b'.repeat(30) + 'b'), 'Ab');
  assert.equal(cleanHandle('   ' + 'x'.repeat(24) + '   '), 'x'.repeat(24));
  assert.equal(cleanHandle('A\u200b'), null);
});

test('handleKey: NFKD, marks removed, lower case, letters and digits only, so handles that read alike collide', () => {
  const groups: string[][] = [
    ['Ada L.', 'ada-l', 'ADAL', "Ada'L", 'Ada_L', 'A d a L'],
    ['Zo\u00eb', 'zoe', 'Zoe\u0308', 'ZOE'],
    ["O'Neil", 'oneil', 'O\u2019Neil'],
    ['\ufb01ona', 'Fiona'],
    ['Jos\u00e9', 'jose'],
  ];
  for (const group of groups) {
    const keys = group.map(handleKey);
    assert.ok(keys.every((key) => key === keys[0]), `${JSON.stringify(group)} gave ${JSON.stringify(keys)}`);
  }
  assert.equal(handleKey('Ada L.'), 'adal');
  assert.notEqual(handleKey('Cam 2'), handleKey('Cam 3'));
  assert.notEqual(handleKey('Sam'), handleKey('Sym'));
  assert.equal(handleKey('Arcana \u2014 Cube'), handleKey('ARCANA-CUBE'));
});

// ---------- one-line text ----------

test('cleanText: an em or en dash with its spaces becomes a comma', () => {
  assert.equal(cleanText('Friday Cube \u2014 Arcana', 80), 'Friday Cube, Arcana');
  assert.equal(cleanText('Arcana\u2013Bramble', 80), 'Arcana, Bramble');
  assert.equal(cleanText('Arcana  \u2014  Bramble \u2013 night', 80), 'Arcana, Bramble, night');
  // A small em dash is an em dash once NFKC has run.
  assert.equal(cleanText('Arcana\ufe58Bramble', 80), 'Arcana, Bramble');
  assert.doesNotMatch(cleanText('a \u2014 b \u2013 c\u2014d', 80) ?? '', /[\u2013\u2014]/);
});

test('cleanText: angle brackets are removed, wide ones included', () => {
  assert.equal(cleanText('<b>Friday</b> Cube', 80), 'bFriday/b Cube');
  assert.equal(cleanText('a < b > c', 80), 'a b c');
  assert.equal(cleanText('\uff1cscript\uff1e', 80), 'script');
});

test('cleanText: one line, single spaces, no invisible or control characters', () => {
  assert.equal(cleanText('Friday\nCube\r\n\tnight', 80), 'Friday Cube night');
  assert.equal(cleanText('Fri\u200bday\u0000 Cube\u0007', 80), 'Friday Cube');
  assert.equal(cleanText('\u202eCube night\u2028two', 80), 'Cube night two');
  assert.equal(cleanText('\uff23ube', 80), 'Cube');
});

test('cleanText: half of a character pair on its own is removed, so the text stores as UTF-8 and keeps its length', () => {
  // A JSON body can carry a lone half as an escape (\ud800). Stored through json_extract it would become bytes that
  // are not UTF-8, and read back as three U+FFFD each; bound as a value it would become one U+FFFD.
  const high = String.fromCharCode(0xd800);
  const low = String.fromCharCode(0xdc00);
  assert.equal(cleanText(`B${high}`, DRAFT_LIMITS.cubeName), 'B');
  assert.equal(cleanText(`${low}Low${high}`, DRAFT_LIMITS.cubeName), 'Low');
  assert.equal(cleanText(`Low${high.repeat(57)}`, DRAFT_LIMITS.cubeName), 'Low');
  assert.equal(cleanText(`${low}${high}`, DRAFT_LIMITS.cubeName), '', 'a pair in the wrong order is two lone halves');
  assert.equal(cleanText(`${high} ${low}`, DRAFT_LIMITS.cubeName), '');
  // A whole pair is one character and stays.
  assert.equal(cleanText(`Dice \u{1F3B2}${high}`, DRAFT_LIMITS.cubeName), 'Dice \u{1F3B2}');
  for (const text of [`a${high}b`, `${low}`, `x${low}${high}y\u{1F3B2}`, `${'\u{1F3B2}'.slice(0, 1)} Cube`]) {
    assert.doesNotMatch(cleanText(text, 80) ?? '', /\p{Cs}/u, JSON.stringify(text));
  }
});

test('cleanText: null when not text or longer than max after cleaning; empty is allowed', () => {
  assert.equal(cleanText('x'.repeat(80), DRAFT_LIMITS.title), 'x'.repeat(80));
  assert.equal(cleanText('x'.repeat(81), DRAFT_LIMITS.title), null);
  assert.equal(cleanText('x'.repeat(40) + '\u200b'.repeat(10), DRAFT_LIMITS.label), 'x'.repeat(40));
  assert.equal(cleanText('  Bay  ', DRAFT_LIMITS.label), 'Bay');
  assert.equal(cleanText('   ', DRAFT_LIMITS.cubeName), '');
  for (const bad of [7, null, undefined, ['x'], { title: 'x' }]) assert.equal(cleanText(bad, 80), null, JSON.stringify(bad));
});

test('cleanText: everything else stays as typed', () => {
  for (const text of ['Cube night: 8 players & pizza!', '\u{1F3B2} Friday', 'Caf\u00e9 \u00ab Arcana \u00bb', "Sam's Cube"]) {
    assert.equal(cleanText(text, 80), text, text);
  }
});

// ---------- host actions ----------

test('readHostAction: every host action shape of section 7 reads back as itself, `set-pod-cube` included', () => {
  assert.equal(HOST_KINDS.length, 35);
  assert.ok(HOST_KINDS.includes('set-pod-cube'));
  for (const kind of HOST_KINDS) {
    for (const fields of [HOST_FULL[kind], HOST_MINIMAL[kind]]) {
      const body = host(kind, fields);
      assert.deepEqual(readHostAction(body), body, `${kind} ${JSON.stringify(fields)}`);
    }
  }
});

test('readHostAction: set-pod-cube takes an optional swapWith, another pod, never its own', () => {
  const plain = host('set-pod-cube', { podId: '6', cubeId: '2' });
  assert.deepEqual(readHostAction(plain), plain, 'the body an M1 page sends still reads');
  assert.equal('swapWith' in (readHostAction(plain) as object), false, 'left out, it is not added');
  const swap = host('set-pod-cube', { podId: '6', cubeId: '2', swapWith: '7' });
  assert.deepEqual(readHostAction(swap), swap);
  assert.deepEqual(readHostAction(host('set-pod-cube', { podId: '6', cubeId: '2', swapWith: '6' })), { error: 'bad' }, 'a pod cannot swap with itself');
  for (const wrongId of [7, '07', '', null, 'x', ['7'], '-7']) {
    assert.deepEqual(readHostAction(host('set-pod-cube', { podId: '6', cubeId: '2', swapWith: wrongId })), { error: 'bad' }, JSON.stringify(wrongId));
  }
  // The two bodies hash apart, so one action id cannot land as both.
  assert.notEqual(bodyHash(plain), bodyHash(swap));
  assert.deepEqual(actionDetail(swap), { podId: '6', cubeId: '2', swapWith: '7' });
  assert.deepEqual(actionDetail(plain), { podId: '6', cubeId: '2' });
  // No other action takes the field: it is left out of what is read, as every field a shape does not name.
  assert.deepEqual(readHostAction(host('move-to-pod', { podId: '6', toPodId: '7', playerId: '4', swapWith: '7' })), host('move-to-pod', { podId: '6', toPodId: '7', playerId: '4' }));
});

test('readHostAction: a field it cannot do without, left out or of the wrong type, is bad', () => {
  for (const kind of HOST_KINDS) {
    for (const key of Object.keys(HOST_MINIMAL[kind])) {
      assert.deepEqual(readHostAction(host(kind, without(HOST_MINIMAL[kind], key))), { error: 'bad' }, `${kind} without ${key}`);
    }
    for (const fields of [HOST_FULL[kind], HOST_MINIMAL[kind]]) {
      for (const [key, value] of Object.entries(fields)) {
        const body = host(kind, { ...fields, [key]: wrong(value) });
        assert.deepEqual(readHostAction(body), { error: 'bad' }, `${kind} with ${key}: ${JSON.stringify(wrong(value))}`);
      }
    }
  }
});

test('readHostAction: seen is a whole number from 1, and the action id is checked', () => {
  for (const seen of [0, -1, 1.5, '3', null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(readHostAction(host('close', { seen })), { error: 'bad' }, String(seen));
  }
  assert.deepEqual(readHostAction(without(host('close'), 'seen')), { error: 'bad' });
  assert.deepEqual(readHostAction(host('close', { seen: 1 })), host('close', { seen: 1 }));
  for (const actionId of ['short', 'system-close-123456', 'has space 0123456789', 42, undefined]) {
    assert.deepEqual(readHostAction(host('close', { actionId })), { error: 'bad' }, String(actionId));
  }
});

test('readHostAction: seconds come with extend only, from -3,600 to 3,600 and not 0', () => {
  const timer = (op: string, seconds?: unknown) => host('timer', { podId: '6', round: 2, op, ...(seconds === undefined ? {} : { seconds }) });
  for (const seconds of [-3600, -1, 1, 60, 3600]) assert.deepEqual(readHostAction(timer('extend', seconds)), timer('extend', seconds), String(seconds));
  for (const seconds of [0, -3601, 3601, 1.5, '60', null]) assert.deepEqual(readHostAction(timer('extend', seconds)), { error: 'bad' }, String(seconds));
  assert.deepEqual(readHostAction(timer('extend')), { error: 'bad' }, 'extend needs seconds');
  for (const op of ['start', 'pause', 'resume', 'reset']) {
    assert.deepEqual(readHostAction(timer(op)), timer(op), op);
    assert.deepEqual(readHostAction(timer(op, 60)), { error: 'bad' }, `${op} with seconds`);
  }
  assert.deepEqual(readHostAction(timer('stop')), { error: 'bad' });
});

test('readHostAction: `add-cube` carries exactly one of a Library id and a name', () => {
  assert.deepEqual(readHostAction(host('add-cube', { libraryId: '7' })), host('add-cube', { libraryId: '7' }));
  assert.deepEqual(readHostAction(host('add-cube', { name: 'Bramble' })), host('add-cube', { name: 'Bramble' }));
  assert.deepEqual(readHostAction(host('add-cube', { libraryId: '7', name: 'Bramble' })), { error: 'bad' });
  assert.deepEqual(readHostAction(host('add-cube')), { error: 'bad' });
  assert.deepEqual(readHostAction(host('add-cube', { libraryId: '07' })), { error: 'bad' });
});

test('readHostAction: remove-players names 1 to 20 different players', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
  assert.deepEqual(readHostAction(host('remove-players', { playerIds: ids(20) })), host('remove-players', { playerIds: ids(20) }));
  for (const playerIds of [[], ids(21), ['4', '5', '4'], ['4', 5], '4']) {
    assert.deepEqual(readHostAction(host('remove-players', { playerIds })), { error: 'bad' }, JSON.stringify(playerIds));
  }
});

test('readHostAction: lists hold at most 128 items', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
  const locks = (n: number) => ids(n).map((playerId) => ({ playerId, cubeId: '1' }));
  const pairs = (n: number) => ids(n).map((id) => [id, null]);
  const lists: [HostKind, string, (n: number) => unknown, Body][] = [
    ['set-ballot', 'ranking', ids, { playerId: '4', flightId: '1' }],
    ['set-ballot', 'avoid', ids, { playerId: '4', flightId: '1', ranking: null }],
    ['set-flight', 'lineup', ids, { flightId: '1' }],
    ['set-flight', 'locks', locks, { flightId: '1' }],
    ['repair', 'reopen', ids, { podId: '6', round: 1 }],
    ['repair', 'pullIn', ids, { podId: '6', round: 1 }],
    ['repair', 'pairs', pairs, { podId: '6', round: 1 }],
    ['reseat', 'order', ids, { podId: '6' }],
  ];
  for (const [kind, key, make, rest] of lists) {
    const fits = host(kind, { ...rest, [key]: make(128) });
    assert.deepEqual(readHostAction(fits), fits, `${kind} ${key} 128`);
    assert.deepEqual(readHostAction(host(kind, { ...rest, [key]: make(129) })), { error: 'bad' }, `${kind} ${key} 129`);
  }
});

test('readHostAction: whole numbers and their lower bounds; upper bounds with their own codes are left to the action', () => {
  const ok: Body[] = [
    host('start-round', { podId: '6', round: 11 }),
    host('timer', { podId: '6', round: 0, op: 'start' }),
    host('set-rounds', { podId: '6', rounds: 11 }),
    host('set-flight', { flightId: '1', podCount: 13 }),
    host('settings', { roundMinutes: 5 }),
    host('settings', { roundMinutes: 500 }),
  ];
  for (const body of ok) assert.deepEqual(readHostAction(body), body, JSON.stringify(body));
  const refused: Body[] = [
    host('start-round', { podId: '6', round: 0 }),
    host('start-round', { podId: '6', round: 1.5 }),
    host('timer', { podId: '6', round: -1, op: 'start' }),
    host('undo-round', { podId: '6', round: 0 }),
    host('set-rounds', { podId: '6', rounds: 0 }),
    host('add-late', { podId: '6', playerId: '8', seat: 0 }),
    host('set-flight', { flightId: '1', podCount: 0 }),
    host('set-flight', { flightId: '1', podCount: 2.5 }),
    host('settings', { roundMinutes: 50.5 }),
    host('settings', { roundMinutes: Number.NaN }),
    host('settings', { roundMinutes: Number.POSITIVE_INFINITY }),
    host('settings', { roundMinutes: 2 ** 53 }),
    host('drop', { podId: '6', playerId: '4', won: 2 }),
  ];
  for (const body of refused) assert.deepEqual(readHostAction(body), { error: 'bad' }, JSON.stringify(body));
});

test('readHostAction: set-flight keeps null, which clears an override, apart from a field left out', () => {
  const clears = host('set-flight', { flightId: '1', podCount: null, lineup: null, featured: null });
  assert.deepEqual(readHostAction(clears), clears);
  const read = readHostAction(host('set-flight', { flightId: '1', lineup: null }));
  assert.ok(!('error' in read) && read.action === 'set-flight');
  assert.deepEqual(Object.keys(read).sort(), ['action', 'actionId', 'flightId', 'lineup', 'seen']);
  assert.deepEqual(readHostAction(host('set-flight', { flightId: '1', locks: null })), { error: 'bad' }, 'locks has no null');
  assert.deepEqual(readHostAction(host('set-flight', { flightId: '1', featured: { playerId: '5' } })), { error: 'bad' });
});

test('readHostAction: repair pairs are pairs of players, the second one null for the bye', () => {
  const read = (pairs: unknown) => readHostAction(host('repair', { podId: '6', round: 2, pairs }));
  assert.deepEqual(read([['4', '5'], ['8', null]]), host('repair', { podId: '6', round: 2, pairs: [['4', '5'], ['8', null]] }));
  for (const pairs of [[['4']], [['4', '5', '8']], [[null, '4']], [['4', 5]], ['4'], [{ a: '4', b: '5' }]]) {
    assert.deepEqual(read(pairs), { error: 'bad' }, JSON.stringify(pairs));
  }
});

test('readHostAction: closesAt is a UTC ISO instant, answered as toISOString text', () => {
  const read = (closesAt: unknown) => readHostAction(host('settings', { closesAt }));
  assert.deepEqual(read('2026-12-11T03:00Z'), host('settings', { closesAt: CLOSE }));
  assert.deepEqual(read('2026-12-11T03:00:00Z'), host('settings', { closesAt: CLOSE }));
  assert.deepEqual(read('2026-12-11T03:00:00.5Z'), host('settings', { closesAt: '2026-12-11T03:00:00.500Z' }));
  const refused: unknown[] = [
    '2026-02-30T00:00:00Z',
    '2026-02-28T24:00:00Z',
    '2026-12-11T03:60:00Z',
    '2026-12-11T03:00:60Z',
    '2026-13-01T00:00:00Z',
    '2026-12-11 03:00:00Z',
    '2026-12-11T03:00:00+01:00',
    '2026-12-11T03:00:00',
    '2026-12-11',
    'tomorrow',
    Date.parse(CLOSE),
  ];
  for (const closesAt of refused) assert.deepEqual(read(closesAt), { error: 'bad' }, JSON.stringify(closesAt));
});

test('readHostAction: a result matches the engine ResultInput exactly; the score itself is left to the engine', () => {
  const read = (result: unknown) => readHostAction(host('set-result', { podId: '6', round: 1, playerId: '4', result }));
  const kept: unknown[] = [
    { kind: 'games', won: 2, lost: 0 },
    { kind: 'games', won: 1, lost: 1, drawn: 1 },
    { kind: 'games', won: 3, lost: 0 },
    { kind: 'win' },
    { kind: 'loss' },
    { kind: 'draw' },
    { kind: 'intentional-draw' },
    { kind: 'concede' },
    { kind: 'concede', won: 0 },
    { kind: 'concede', won: 1 },
    { kind: 'double-loss' },
    null,
  ];
  for (const result of kept) {
    const answer = read(result);
    assert.ok(!('error' in answer) && answer.action === 'set-result', JSON.stringify(result));
    assert.deepEqual(answer.result, result, JSON.stringify(result));
  }
  const refused: unknown[] = [
    { kind: 'games', won: 2 },
    { kind: 'games', won: -1, lost: 0 },
    { kind: 'games', won: 1.5, lost: 0 },
    { kind: 'games', won: '2', lost: 0 },
    { kind: 'games', won: 2, lost: 0, drawn: null },
    { kind: 'concede', won: 2 },
    { kind: 'forfeit' },
    { kind: 'toString' },
    { won: 2, lost: 0 },
    'win',
    [{ kind: 'win' }],
  ];
  for (const result of refused) assert.deepEqual(read(result), { error: 'bad' }, JSON.stringify(result));
  const extra = read({ kind: 'win', won: 2, note: 'x' });
  assert.ok(!('error' in extra) && extra.action === 'set-result');
  assert.deepEqual(extra.result, { kind: 'win' }, 'fields that are not in the union are left out');
});

test('readHostAction: a seating edit matches the engine SeatingEdit exactly', () => {
  const read = (edit: unknown) => readHostAction(host('edit-seating', { flightId: '1', edit }));
  const kept = [
    { kind: 'add-player', playerId: '4' },
    { kind: 'remove-player', playerId: '4' },
    { kind: 'seat', playerId: '4', table: 1 },
    { kind: 'unseat', playerId: '4' },
    { kind: 'swap', a: '4', b: '5' },
    { kind: 'set-cube', table: 2, cubeId: '3' },
    { kind: 'add-table', cubeId: '3' },
    { kind: 'remove-table', table: 2 },
    { kind: 'swap-tables', a: 1, b: 2 },
  ];
  assert.equal(kept.length, 9);
  for (const edit of kept) assert.deepEqual(read(edit), host('edit-seating', { flightId: '1', edit }), edit.kind);
  const refused: unknown[] = [
    { kind: 'seat', playerId: '4' },
    { kind: 'seat', playerId: '4', table: 0 },
    { kind: 'swap', a: 4, b: 5 },
    { kind: 'swap-tables', a: '1', b: '2' },
    { kind: 'set-cube', table: 1 },
    { kind: 'move', playerId: '4' },
    { kind: '__proto__' },
    { playerId: '4' },
    null,
  ];
  for (const edit of refused) assert.deepEqual(read(edit), { error: 'bad' }, JSON.stringify(edit));
  assert.deepEqual(read({ kind: 'unseat', playerId: '4', table: 2 }), host('edit-seating', { flightId: '1', edit: { kind: 'unseat', playerId: '4' } }));
});

test('readHostAction: rescue and player actions are not host actions', () => {
  for (const action of ['rescue', 'join', 'report', 'release', 'toString', '__proto__', 'constructor', '', 7]) {
    assert.deepEqual(readHostAction(host(String(action), HOST_FULL.revoke)), { error: 'bad' }, String(action));
  }
  assert.deepEqual(readHostAction({ ...RESCUE, seen: 3 }), { error: 'bad' });
});

// ---------- player actions ----------

test('readPlayerAction: every player action shape of section 7 reads back as itself', () => {
  assert.equal(PLAYER_KINDS.length, 8);
  for (const kind of PLAYER_KINDS) {
    for (const fields of [PLAYER_FULL[kind], PLAYER_MINIMAL[kind]]) {
      const body = player(kind, fields);
      assert.deepEqual(readPlayerAction(body, COOKIE), body, `${kind} ${JSON.stringify(fields)}`);
    }
    assert.deepEqual(readPlayerAction(player(kind, PLAYER_FULL[kind]), NO_COOKIE), player(kind, PLAYER_FULL[kind]), kind);
  }
});

test('readPlayerAction: a field it cannot do without, left out or of the wrong type, is bad', () => {
  for (const kind of PLAYER_KINDS) {
    for (const key of Object.keys(PLAYER_MINIMAL[kind])) {
      const body = player(kind, without(PLAYER_MINIMAL[kind], key));
      assert.deepEqual(readPlayerAction(body, COOKIE), { error: 'bad' }, `${kind} without ${key}`);
    }
    for (const fields of [PLAYER_FULL[kind], PLAYER_MINIMAL[kind]]) {
      for (const [key, value] of Object.entries(fields)) {
        const body = player(kind, { ...fields, [key]: wrong(value) });
        assert.deepEqual(readPlayerAction(body, COOKIE), { error: 'bad' }, `${kind} with ${key}: ${JSON.stringify(wrong(value))}`);
      }
    }
  }
});

test('readPlayerAction: join and reattach carry exactly one of a door code and a door key', () => {
  for (const kind of ['join', 'reattach'] as const) {
    const rest = without(without(PLAYER_FULL[kind], 'code'), 'key');
    const read = (door: Body) => readPlayerAction(player(kind, { ...rest, ...door }), COOKIE);
    assert.deepEqual(read({ code: 'BCD23' }), player(kind, { ...rest, code: 'BCD23' }), kind);
    assert.deepEqual(read({ key: KEY }), player(kind, { ...rest, key: KEY }), kind);
    assert.deepEqual(read({ code: 'BCD23', key: KEY }), { error: 'bad' }, `${kind} with both`);
    assert.deepEqual(read({}), { error: 'bad' }, `${kind} with neither`);
    for (const code of ['BCD2', 'BCO23', 5]) assert.deepEqual(read({ code }), { error: 'bad' }, `${kind} code ${code}`);
    for (const key of [KEY.slice(1), KEY + 'A', KEY.slice(1) + '+']) assert.deepEqual(read({ key }), { error: 'bad' }, `${kind} key ${key}`);
  }
});

test('readPlayerAction: a typed door code is answered cleaned, ready for the lookup', () => {
  const read = readPlayerAction(player('join', { code: ' bcd-23 ', handle: 'Ash' }), COOKIE);
  assert.deepEqual(read, player('join', { code: 'BCD23', handle: 'Ash' }));
});

test('join, reattach and create with a host need a valid device cookie or a deviceToken', () => {
  for (const kind of ['join', 'reattach'] as const) {
    const bare = player(kind, without(PLAYER_FULL[kind], 'deviceToken'));
    const withToken = player(kind, PLAYER_FULL[kind]);
    assert.deepEqual(readPlayerAction(bare, NO_COOKIE), { error: 'bad' }, `${kind} with neither`);
    assert.deepEqual(readPlayerAction(bare, COOKIE), bare, `${kind} with the cookie`);
    assert.deepEqual(readPlayerAction(withToken, NO_COOKIE), withToken, `${kind} with a deviceToken`);
    assert.deepEqual(readPlayerAction(withToken, COOKIE), withToken, `${kind} with both`);
    for (const deviceToken of [WEAK_TOKEN, TOKEN.slice(4), TOKEN + '+', 43]) {
      for (const request of [COOKIE, NO_COOKIE]) {
        const body = { ...bare, deviceToken };
        assert.deepEqual(readPlayerAction(body, request), { error: 'bad' }, `${kind} ${JSON.stringify(deviceToken)} cookie ${request.cookie}`);
      }
    }
  }
  // Other player actions need the hold, which the route checks; the reader does not ask for a cookie.
  assert.deepEqual(readPlayerAction(player('rename', { handle: 'Bay' }), NO_COOKIE), player('rename', { handle: 'Bay' }));

  const playing = { ...CREATE_FULL, host: { handle: 'Sam' } };
  assert.deepEqual(readCreate(playing, NO_COOKIE), { error: 'bad' }, 'create with a host and neither');
  assert.deepEqual(readCreate(playing, COOKIE), playing, 'create with a host and the cookie');
  assert.deepEqual(readCreate(CREATE_FULL, NO_COOKIE), CREATE_FULL, 'create with a host and a deviceToken');
  const watching = without(CREATE_FULL as Body, 'host');
  assert.deepEqual(readCreate(watching, NO_COOKIE), watching, 'create without a host needs neither');
  assert.deepEqual(readCreate({ ...CREATE_FULL, host: { handle: 'Sam', deviceToken: WEAK_TOKEN } }, COOKIE), { error: 'bad' });
});

test('readPlayerAction: ballots read as sent; cleaning against the Cubes is cleanBallot\'s job', () => {
  const body = player('ballot', { flightId: '1', ranking: ['9', '2', '2'], avoid: ['3', '9', '3'] });
  assert.deepEqual(readPlayerAction(body, COOKIE), body);
  for (const ranking of [undefined, ['x'], [2], 'all']) {
    const fields = ranking === undefined ? { flightId: '1' } : { flightId: '1', ranking };
    assert.deepEqual(readPlayerAction(player('ballot', fields), COOKIE), { error: 'bad' }, JSON.stringify(ranking));
  }
  assert.deepEqual(readPlayerAction(player('ballot', { flightId: '1', ranking: null, avoid: null }), COOKIE), { error: 'bad' });
});

test('readPlayerAction: host actions are not player actions', () => {
  for (const action of ['settings', 'set-ballot', 'rescue', 'toString', '__proto__', 'constructor', 'hasOwnProperty']) {
    assert.deepEqual(readPlayerAction(player(action, PLAYER_FULL.join), COOKIE), { error: 'bad' }, action);
  }
});

// ---------- create and rescue ----------

test('readCreate: a create body reads back as itself; the Cube count and the text are left to the action', () => {
  assert.deepEqual(readCreate(CREATE_FULL, COOKIE), CREATE_FULL);
  const least = { actionId: ID, hostToken: TOKEN, cubes: [] };
  assert.deepEqual(readCreate(least, NO_COOKIE), least);
  const many = { ...least, cubes: Array.from({ length: 128 }, (_, i) => ({ name: `Cube ${i}` })) };
  assert.deepEqual(readCreate(many, NO_COOKIE), many);
  assert.deepEqual(readCreate({ ...least, cubes: [...many.cubes, { name: 'one more' }] }, NO_COOKIE), { error: 'bad' });
});

test('readCreate: each Cube is exactly one of a Library id and a name, and the other fields keep their types', () => {
  const least = { actionId: ID, hostToken: TOKEN, cubes: [{ libraryId: '7' }] };
  const refused: Body[] = [
    { ...least, cubes: [{ libraryId: '7', name: 'Arcana' }] },
    { ...least, cubes: [{}] },
    { ...least, cubes: [{ libraryId: '07' }] },
    { ...least, cubes: [{ libraryId: 7 }] },
    { ...least, cubes: [{ name: 7 }] },
    { ...least, cubes: ['Arcana'] },
    { ...least, cubes: [null] },
    { ...least, cubes: 'Arcana' },
    without(least, 'cubes'),
    without(least, 'hostToken'),
    { ...least, hostToken: WEAK_TOKEN },
    { ...least, hostToken: TOKEN.slice(4) },
    { ...least, actionId: 'system-0123456789abcdef' },
    { ...least, title: 7 },
    { ...least, roundMinutes: '50' },
    { ...least, closesAt: '2026-02-30T00:00:00Z' },
    { ...least, practice: 'yes' },
    { ...least, hostKey: 7 },
    { ...least, turnstileToken: null },
    { ...least, host: null },
    { ...least, host: { deviceToken: DEVICE } },
    { ...least, host: 'Sam' },
  ];
  for (const body of refused) assert.deepEqual(readCreate(body, COOKIE), { error: 'bad' }, JSON.stringify(body));
  const extra = readCreate({ ...least, cubes: [{ libraryId: '7', owner: 'Bay' }], seen: 4, colour: 'green' }, NO_COOKIE);
  assert.deepEqual(extra, least, 'unknown fields are left out');
});

test('readRescue: the door code is answered cleaned and the token must pass isToken', () => {
  assert.deepEqual(readRescue(RESCUE), RESCUE);
  assert.deepEqual(readRescue({ ...RESCUE, code: 'bcd 23', label: 'Bay', seen: 2 }), { ...RESCUE, label: 'Bay' });
  const refused: Body[] = [
    { ...RESCUE, action: 'cohost' },
    without(RESCUE, 'action'),
    without(RESCUE, 'hostKey'),
    without(RESCUE, 'code'),
    without(RESCUE, 'token'),
    { ...RESCUE, hostKey: 7 },
    { ...RESCUE, code: 'BCD2' },
    { ...RESCUE, key: KEY, code: undefined },
    { ...RESCUE, token: WEAK_TOKEN },
    { ...RESCUE, label: 7 },
    { ...RESCUE, actionId: 'short' },
  ];
  for (const body of refused) assert.deepEqual(readRescue(body), { error: 'bad' }, JSON.stringify(body));
});

// ---------- every reader ----------

test('readers: bodies that are not plain objects are bad', () => {
  for (const body of [null, undefined, [], [host('close')], 'close', 5, true]) {
    assert.deepEqual(readHostAction(body), { error: 'bad' }, JSON.stringify(body));
    assert.deepEqual(readPlayerAction(body, COOKIE), { error: 'bad' }, JSON.stringify(body));
    assert.deepEqual(readCreate(body, COOKIE), { error: 'bad' }, JSON.stringify(body));
    assert.deepEqual(readRescue(body), { error: 'bad' }, JSON.stringify(body));
  }
});

test('readers: unknown fields are ignored and left out, __proto__ and constructor included', () => {
  const close = JSON.parse(`{"actionId":"${ID}","seen":3,"action":"close","title":"x","__proto__":{"polluted":true},"constructor":1}`);
  const read = readHostAction(close);
  assert.deepEqual(read, host('close'));
  assert.equal(Object.getPrototypeOf(read), Object.prototype);
  assert.equal(({} as Body).polluted, undefined);
  assert.deepEqual(readPlayerAction(player('release', { handle: 'Ash', seen: 3, code: 'nope' }), COOKIE), player('release'));
  // An inherited name is not a field: a body without its own `podId` lacks one.
  const inherited = Object.assign(Object.create({ podId: '6' }), host('finish-pod'));
  assert.deepEqual(readHostAction(inherited), { error: 'bad' });
});

test('readers: never change their input, and answer fresh lists and objects', () => {
  for (const kind of HOST_KINDS) {
    const body = frozen(structuredClone(host(kind, HOST_FULL[kind])));
    const read = readHostAction(body);
    assert.deepEqual(read, body, kind);
    for (const [key, value] of Object.entries(body)) {
      if (typeof value === 'object' && value !== null) assert.notEqual((read as Body)[key], value, `${kind} ${key} is a copy`);
    }
  }
  for (const kind of PLAYER_KINDS) {
    const body = frozen(structuredClone(player(kind, PLAYER_FULL[kind])));
    assert.deepEqual(readPlayerAction(body, NO_COOKIE), body, kind);
  }
  const create = frozen(structuredClone(CREATE_FULL));
  const read = readCreate(create, NO_COOKIE);
  assert.ok(!('error' in read));
  assert.deepEqual(read, create);
  assert.notEqual(read.cubes, create.cubes);
  assert.notEqual(read.cubes[0], create.cubes[0]);
  assert.notEqual(read.host, create.host);
  assert.deepEqual(readRescue(frozen(structuredClone(RESCUE))), RESCUE);
});

// ---------- ballots ----------

test('cleanBallot: a ranked and marked Cube stays in both lists', () => {
  assert.deepEqual(cleanBallot({ ranking: ['1', '2'], avoid: ['2'] }, ['1', '2', '3']), { ranking: ['1', '2'], avoid: ['2'] });
  assert.deepEqual(cleanBallot({ ranking: ['3'], avoid: ['3', '1'] }, ['1', '2', '3']), { ranking: ['3'], avoid: ['3', '1'] });
});

test('cleanBallot: ids that are not this draft\'s Cubes and repeats are dropped, nothing else', () => {
  const ballot = cleanBallot({ ranking: ['3', '9', '1', '3', '2', '1'], avoid: ['9', '2', '2'] }, ['1', '2', '3']);
  assert.deepEqual(ballot, { ranking: ['3', '1', '2'], avoid: ['2'] });
  assert.deepEqual(cleanBallot({ ranking: ['9', '8'] }, ['1', '2']), { ranking: [], avoid: [] });
});

test('cleanBallot: at most 2 marks, counted once unknown ids and repeats are gone', () => {
  const cubes = ['1', '2', '3', '4'];
  assert.deepEqual(cleanBallot({ ranking: [], avoid: ['1', '2', '3'] }, cubes), { error: 'avoid-limit' });
  assert.deepEqual(cleanBallot({ ranking: ['4'], avoid: ['1', '2', '9'] }, cubes), { ranking: ['4'], avoid: ['1', '2'] });
  assert.deepEqual(cleanBallot({ ranking: ['4'], avoid: ['1', '1', '2', '2'] }, cubes), { ranking: ['4'], avoid: ['1', '2'] });
});

test('cleanBallot: ranking null withdraws the ballot, whatever the marks', () => {
  assert.equal(cleanBallot({ ranking: null }, ['1']), null);
  assert.equal(cleanBallot({ ranking: null, avoid: ['1', '2', '3'] }, ['1', '2', '3']), null);
});

test('cleanBallot: an empty ranking is still a ballot; no avoid list means no marks', () => {
  assert.deepEqual(cleanBallot({ ranking: [] }, ['1']), { ranking: [], avoid: [] });
  assert.deepEqual(cleanBallot({ ranking: [], avoid: ['1'] }, ['1']), { ranking: [], avoid: ['1'] });
});

test('cleanBallot: never changes its input and answers new lists; a list past 128 items is bad', () => {
  const sent = frozen({ ranking: ['2', '1', '2'], avoid: ['1'] });
  const cubes = frozen(['1', '2']);
  const ballot = cleanBallot(sent, cubes);
  assert.deepEqual(ballot, { ranking: ['2', '1'], avoid: ['1'] });
  assert.ok(ballot !== null && !('error' in ballot));
  assert.notEqual(ballot.ranking, sent.ranking);
  assert.notEqual(ballot.avoid, sent.avoid);
  const long = Array.from({ length: 129 }, () => '1');
  assert.deepEqual(cleanBallot({ ranking: long }, ['1']), { error: 'bad' });
  assert.deepEqual(cleanBallot({ ranking: [], avoid: long }, ['1']), { error: 'bad' });
});

// ---------- canonical body and hash ----------

test('canonicalJson: keys sorted at every depth, arrays in order, numbers and strings as JSON writes them', () => {
  const value = { b: 1, a: [3, { d: 4, c: 'caf\u00e9' }], 10: true, 9: null, B: 'x' };
  assert.equal(canonicalJson(value), '{"10":true,"9":null,"B":"x","a":[3,{"c":"caf\u00e9","d":4}],"b":1}');
  assert.equal(canonicalJson({ n: 1e21, m: -0, f: 0.1, big: 2 ** 53 }), '{"big":9007199254740992,"f":0.1,"m":0,"n":1e+21}');
  const text = 'a"b\\c\n\u2028\u0007\ud800';
  assert.equal(canonicalJson({ text }), `{"text":${JSON.stringify(text)}}`);
  assert.equal(canonicalJson({ gone: undefined, list: [undefined, Number.NaN, () => 1], kept: false }), '{"kept":false,"list":[null,null,null]}');
  assert.equal(canonicalJson('Arcana'), '"Arcana"');
  assert.equal(canonicalJson([]), '[]');
  assert.equal(canonicalJson({}), '{}');
});

test('canonicalJson: keeps a __proto__ key, as JSON.parse makes it', () => {
  const parsed = JSON.parse('{"b":1,"__proto__":{"x":2},"a":0}');
  assert.equal(canonicalJson(parsed), '{"__proto__":{"x":2},"a":0,"b":1}');
  assert.notEqual(canonicalJson(parsed), canonicalJson(JSON.parse('{"b":1,"a":0}')));
});

test('canonicalJson: the same pairs in another order give the same text, as a plain recursive writer gives it', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = seeded(seed);
    const value = randomJson(r, 0);
    const shuffled = reorder(value, seeded(seed + 10_000), 0);
    assert.equal(canonicalJson(shuffled), canonicalJson(value), `seed ${seed}`);
    assert.equal(canonicalJson(value), referenceJson(value, 0), `seed ${seed}`);
  }
});

test('canonicalJson: deep nesting from a 64 KB body does not overflow the stack', () => {
  const arrays = '['.repeat(30_000) + ']'.repeat(30_000);
  assert.equal(canonicalJson(JSON.parse(arrays)), arrays);
  const objects = '{"a":'.repeat(10_000) + '1' + '}'.repeat(10_000);
  assert.equal(canonicalJson(JSON.parse(objects)), objects);
});

test('canonicalJson: no text for a bigint, a cycle, or a lone undefined', () => {
  const cycle: Body = { a: 1 };
  cycle.self = cycle;
  for (const value of [{ n: 10n }, [1n], cycle, undefined, () => 1, Symbol('x')]) {
    assert.equal(canonicalJson(value), null, String(typeof value));
  }
});

test('bodyHash: sha256 of the canonical body with the token hashed in', async () => {
  const body = { seen: 3, token: TOKEN, label: 'Bay', actionId: ID, action: 'cohost' };
  const text = `{"action":"cohost","actionId":"${ID}","label":"Bay","seen":3,"token":"${sha256(`drafts-body:${TOKEN}`)}"}`;
  assert.equal(await bodyHash(body), sha256(text));
  assert.match((await bodyHash(body)) ?? '', /^[0-9a-f]{64}$/);
});

test('bodyHash: changes with token, hostToken and deviceToken, and not with turnstileToken or hostKey', async () => {
  const cohost = host('cohost', { token: TOKEN });
  assert.notEqual(await bodyHash(cohost), await bodyHash({ ...cohost, token: OTHER_TOKEN }), 'token');

  const create = await bodyHash(CREATE_FULL);
  assert.notEqual(create, await bodyHash({ ...CREATE_FULL, hostToken: OTHER_TOKEN }), 'hostToken');
  assert.notEqual(create, await bodyHash({ ...CREATE_FULL, host: { handle: 'Sam', deviceToken: TOKEN } }), 'host.deviceToken');
  assert.equal(create, await bodyHash({ ...CREATE_FULL, turnstileToken: 'another human check' }), 'turnstileToken');
  assert.equal(create, await bodyHash(without(CREATE_FULL as Body, 'turnstileToken')), 'no turnstileToken');
  assert.equal(create, await bodyHash({ ...CREATE_FULL, hostKey: 'another-host-key-00000000000' }), 'hostKey');
  assert.equal(create, await bodyHash(without(CREATE_FULL as Body, 'hostKey')), 'no hostKey');

  const join = player('join', PLAYER_FULL.join);
  assert.notEqual(await bodyHash(join), await bodyHash({ ...join, deviceToken: TOKEN }), 'deviceToken');
  assert.notEqual(await bodyHash(join), await bodyHash({ ...join, handle: 'Bay' }), 'handle');
});

test('bodyHash: secrets never reach the hashed text, and key order does not matter', async () => {
  const create = { ...CREATE_FULL, host: { handle: 'Sam' } };
  const tokenHash = sha256(`drafts-body:${TOKEN}`);
  const text =
    `{"actionId":"${ID}","closesAt":"${CLOSE}","cubes":[{"libraryId":"7"},{"name":"Arcana"}],"host":{"handle":"Sam"},` +
    `"hostToken":"${tokenHash}","practice":true,"roundMinutes":50,"title":"Friday Cube"}`;
  assert.equal(await bodyHash(create), sha256(text));
  const reversed = Object.fromEntries(Object.entries(create).reverse());
  assert.equal(await bodyHash(reversed), sha256(text));
});

test('bodyHash: a __proto__ key counts, and a body with no canonical text or too many tokens has no hash', async () => {
  const plain = JSON.parse(`{"actionId":"${ID}","action":"leave"}`);
  const proto = JSON.parse(`{"actionId":"${ID}","action":"leave","__proto__":{"token":"x"}}`);
  assert.notEqual(await bodyHash(proto), await bodyHash(plain));
  assert.equal(await bodyHash({ actionId: ID, n: 1n }), null);
  const tokens = (n: number) => Array.from({ length: n }, (_, i) => ({ token: `t${i}` }));
  assert.match((await bodyHash({ list: tokens(8) })) ?? '', /^[0-9a-f]{64}$/);
  assert.equal(await bodyHash({ list: tokens(9) }), null);
});

// ---------- action detail ----------

test('actionDetail: keeps only the body fields of section 5, each with its right type', () => {
  const body: Body = {
    action: 'anything',
    actionId: ID,
    seen: 3,
    flightId: '1',
    podId: '6',
    toPodId: '7',
    swapWith: '8',
    playerId: '4',
    playerIds: ['4', '5'],
    holdId: '9',
    hostId: '2',
    cubeId: '3',
    libraryId: '7',
    round: 2,
    rounds: 4,
    op: 'extend',
    seconds: -300,
    locked: false,
    force: false,
    switch: false,
    won: 0,
    startTimer: false,
    edit: { kind: 'swap', a: '4', b: '5', note: 'x' },
    handle: 'Ash',
    title: 'Friday Cube',
    label: 'Bay',
    name: 'Arcana',
    code: 'BCD23',
    key: KEY,
    token: TOKEN,
    hostToken: TOKEN,
    deviceToken: DEVICE,
    hostKey: 'local-host-key-0000000000000000',
    turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
    ranking: ['1'],
    avoid: ['2'],
    result: { kind: 'win' },
    closesAt: CLOSE,
    lineup: ['1'],
    locks: [],
    featured: null,
    order: ['4'],
    pairs: [],
    reopen: ['4'],
    pullIn: ['5'],
    cubes: [{ name: 'Arcana' }],
    pod: { type: 'drop' },
    hostIds: ['1'],
    fields: ['title'],
    practice: true,
    host: { handle: 'Ash' },
  };
  assert.deepEqual(actionDetail(body), {
    flightId: '1',
    podId: '6',
    toPodId: '7',
    swapWith: '8',
    playerId: '4',
    playerIds: ['4', '5'],
    holdId: '9',
    hostId: '2',
    cubeId: '3',
    libraryId: '7',
    round: 2,
    rounds: 4,
    op: 'extend',
    seconds: -300,
    locked: false,
    force: false,
    switch: false,
    won: 0,
    startTimer: false,
    edit: { kind: 'swap', a: '4', b: '5' },
  });
  const detail = actionDetail(body);
  assert.notEqual(detail.playerIds, body.playerIds);
});

test('actionDetail: fields of the wrong type are left out', () => {
  const body = { flightId: 1, podId: '06', round: '2', seconds: 1.5, op: 'jump', locked: 'yes', won: 2, edit: { kind: 'seat' }, playerIds: ['x'] };
  assert.deepEqual(actionDetail(body), {});
  for (const notBody of [null, undefined, 'x', [{ podId: '6' }]]) assert.deepEqual(actionDetail(notBody), {}, JSON.stringify(notBody));
});

test('actionDetail: what the server adds is kept: new ids, the PodAction as applied, `hostIds`, `fields` and `cubes`', () => {
  assert.deepEqual(actionDetail(player('join', PLAYER_FULL.join), { playerId: '12' }), { playerId: '12' });
  assert.deepEqual(actionDetail(host('add-cube', { name: 'Bramble' }), { cubeId: '5' }), { cubeId: '5' });
  assert.deepEqual(actionDetail(host('cohost', { token: TOKEN, label: 'Bay' }), { hostId: '3' }), { hostId: '3' });
  assert.deepEqual(actionDetail(host('revoke', { hostId: '2' }), { hostIds: ['2', '5'] }), { hostId: '2', hostIds: ['2', '5'] });
  assert.deepEqual(actionDetail(host('settings', { title: 'Friday Cube', closesAt: CLOSE }), { fields: ['title', 'closesAt'] }), {
    fields: ['title', 'closesAt'],
  });
  assert.deepEqual(actionDetail(CREATE_FULL, { cubes: 2 }), { cubes: 2 });
  const pod = { type: 'drop', actor: { role: 'host' }, player: '4', won: 1 } as const;
  assert.deepEqual(actionDetail(host('drop', { podId: '6', playerId: '4', won: 1 }), { pod }), { podId: '6', playerId: '4', won: 1, pod });
  const smuggled = { handle: 'Ash', token: TOKEN } as unknown as ActionDetail;
  assert.deepEqual(actionDetail(host('close'), smuggled), {}, 'only ActionDetail fields are added');
});

test('actionDetail: never holds a token, key, door code, handle, title or ballot from any action shape', () => {
  const bodies: Body[] = [
    ...HOST_KINDS.map((kind) => host(kind, HOST_FULL[kind])),
    ...PLAYER_KINDS.map((kind) => player(kind, PLAYER_FULL[kind])),
    CREATE_FULL,
    RESCUE,
  ];
  for (const body of bodies) {
    const detail = actionDetail(body);
    for (const key of Object.keys(detail)) assert.ok(DETAIL_FROM_BODY.includes(key), `${String(body.action)}: ${key}`);
    const text = JSON.stringify(detail);
    for (const secret of [TOKEN, DEVICE, KEY, 'BCD23', 'Ash', 'Bay', 'Friday Cube', 'local-host-key']) {
      assert.ok(!text.includes(secret), `${String(body.action)} keeps ${secret}`);
    }
  }
});

// ---------- seeded random bodies ----------

const FIELD_NAMES = [
  'actionId',
  'action',
  'seen',
  'code',
  'key',
  'handle',
  'deviceToken',
  'playerId',
  'switch',
  'flightId',
  'ranking',
  'avoid',
  'podId',
  'round',
  'result',
  'won',
  'title',
  'roundMinutes',
  'closesAt',
  'op',
  'token',
  'label',
  'hostId',
  'libraryId',
  'name',
  'cubeId',
  'playerIds',
  'holdId',
  'locked',
  'podCount',
  'lineup',
  'locks',
  'featured',
  'edit',
  'force',
  'startTimer',
  'seconds',
  'seat',
  'toPodId',
  'reopen',
  'pullIn',
  'pairs',
  'rounds',
  'order',
  'hostToken',
  'hostKey',
  'turnstileToken',
  'cubes',
  'practice',
  'host',
  'kind',
  'table',
  'a',
  'b',
  'constructor',
  'toString',
];

/** A random value of any JSON type, with the strings and shapes the readers know, nested at most 3 deep. */
function junk(r: SeededRandom, depth: number): unknown {
  switch (r.int(0, depth >= 3 ? 8 : 10)) {
    case 0:
      return null;
    case 1:
      return r.pick([true, false]);
    case 2:
      return r.int(-3, 12);
    case 3:
      return r.pick([0.5, -0, 1e21, 2 ** 53 + 2, 3600, -3601, Number.NaN]);
    case 4:
      return r.pick(['1', '2', '07', '0', '', 'BCD23', 'bcd-23', KEY, TOKEN, WEAK_TOKEN, 'Ash', 'x'.repeat(30)]);
    case 5:
      return r.pick(['extend', 'pause', 'rotate', 'win', 'games', 'seat', 'swap-tables', 'concede', 'rescue', 'join', 'close']);
    case 6:
      return r.pick([CLOSE, '2026-02-30T00:00:00Z', ID, 'system-0123456789abcdef']);
    case 7:
      return r.pick([['1', '2'], ['1', '1'], [], ['x'], [['4', null]]]);
    case 8:
      return r.pick([{ kind: 'win' }, { kind: 'games', won: 2, lost: 0 }, { kind: 'seat', playerId: '4', table: 1 }, { playerId: '4', cubeId: '2' }, { libraryId: '7' }, { name: 'Arcana' }, { handle: 'Sam' }]);
    case 9:
      return Array.from({ length: r.int(0, 3) }, () => junk(r, depth + 1));
    default: {
      const object: Body = {};
      for (let i = r.int(0, 3); i > 0; i -= 1) object[r.pick(FIELD_NAMES)] = junk(r, depth + 1);
      return object;
    }
  }
}

/** A random body: a real shape or nothing, then up to 3 fields set to random values. */
function randomBody(r: SeededRandom): Body {
  const kind = r.pick([...HOST_KINDS, ...PLAYER_KINDS, 'rescue', 'create']);
  let body: Body;
  if (kind === 'rescue') body = { ...RESCUE };
  else if (kind === 'create') body = structuredClone(CREATE_FULL) as Body;
  else if (HOST_KINDS.includes(kind as HostKind)) body = host(kind, structuredClone(r.int(0, 1) ? HOST_FULL[kind as HostKind] : HOST_MINIMAL[kind as HostKind]));
  else body = player(kind, structuredClone(r.int(0, 1) ? PLAYER_FULL[kind as PlayerKind] : PLAYER_MINIMAL[kind as PlayerKind]));
  for (let i = r.int(0, 3); i > 0; i -= 1) body[r.pick(FIELD_NAMES)] = junk(r, 0);
  return body;
}

test('readers: 400 seeded random bodies never throw, and each answer is bad or a typed body that reads back the same', async () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const body = randomBody(seeded(seed));
    const label = `seed ${seed}: ${JSON.stringify(body)}`;
    const answers = [
      readHostAction(body),
      readPlayerAction(body, COOKIE),
      readPlayerAction(body, NO_COOKIE),
      readCreate(body, COOKIE),
      readRescue(body),
    ];
    for (const answer of answers) {
      if ('error' in answer) {
        assert.deepEqual(answer, { error: 'bad' }, label);
        continue;
      }
      if ('action' in answer) assert.equal(answer.action, body.action, label);
      assert.equal(answer.actionId, body.actionId, label);
    }
    const [asHost, asPlayer, , asCreate, asRescue] = answers;
    if (!('error' in asHost)) assert.deepEqual(readHostAction(asHost), asHost, label);
    if (!('error' in asPlayer)) assert.deepEqual(readPlayerAction(asPlayer, COOKIE), asPlayer, label);
    if (!('error' in asCreate)) assert.deepEqual(readCreate(asCreate, COOKIE), asCreate, label);
    if (!('error' in asRescue)) assert.deepEqual(readRescue(asRescue), asRescue, label);

    const detail = actionDetail(body);
    for (const key of Object.keys(detail)) assert.ok(DETAIL_FROM_BODY.includes(key), `${label}: ${key}`);
    const text = canonicalJson(body);
    assert.ok(text !== null, label);
    assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(body)), label);
    assert.match((await bodyHash(body)) ?? '', /^[0-9a-f]{64}$/, label);
  }
});

// ---------- helpers for the canonical JSON checks ----------

/** A random JSON value with no `__proto__` keys, nested at most 4 deep. */
function randomJson(r: SeededRandom, depth: number): unknown {
  switch (r.int(0, depth >= 4 ? 3 : 5)) {
    case 0:
      return null;
    case 1:
      return r.pick([true, false, 0, -7, 2.5, 1e-7, 123456789]);
    case 2:
      return r.pick(['', 'Arcana', 'caf\u00e9', 'a"b', '\u{1F3B2}', '10']);
    case 3:
      return r.pick([[], {}]);
    case 4:
      return Array.from({ length: r.int(0, 4) }, () => randomJson(r, depth + 1));
    default: {
      const object: Body = {};
      for (let i = r.int(0, 4); i > 0; i -= 1) object[r.pick(['a', 'b', 'B', '_', '10', '9', 'z', 'caf\u00e9', ''])] = randomJson(r, depth + 1);
      return object;
    }
  }
}

/** The same value with every object's keys inserted in a random order. */
function reorder(value: unknown, r: SeededRandom, depth: number): unknown {
  if (depth > 6 || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => reorder(item, r, depth + 1));
  const keys = Object.keys(value);
  for (let i = keys.length - 1; i > 0; i -= 1) {
    const j = r.int(0, i);
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  const out: Body = {};
  for (const key of keys) out[key] = reorder((value as Body)[key], r, depth + 1);
  return out;
}

/**
 * Canonical text written the plain recursive way, to check the real writer against. Not JSON.stringify of a
 * sorted copy: JSON.stringify always writes integer-like keys such as "9" first, before "" or "10".
 */
function referenceJson(value: unknown, depth: number): string {
  assert.ok(depth <= 6, 'randomJson nests at most 4 deep');
  if (Array.isArray(value)) return `[${value.map((item) => referenceJson(item, depth + 1)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const pairs = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${referenceJson((value as Body)[key], depth + 1)}`);
    return `{${pairs.join(',')}}`;
  }
  return JSON.stringify(value);
}
