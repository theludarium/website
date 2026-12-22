// Cleaning and reading what pages send to the Cube drafts API: handles and one-line text, the body readers,
// ballots, the canonical body and its hash, and the detail kept with each action. Pure, except that bodyHash
// uses crypto.subtle. Spec: docs/drafts/SPEC.md; DATA-AND-API.md sections 5, 7 and 9.
//
// Readers check shape only (section 7): types, whole numbers, lower bounds, list sizes, ids, door codes, tokens,
// and the rules that tie two fields together. Content checks with their own codes stay with the actions:
// handles (`name`), titles, labels and Cube names (`title`, `label`, `cube-name`), the Cube count (`cubes`),
// round minutes (`minutes`), the close (`closes`), avoid marks (`avoid-limit`), and the engine's own ranges.
import { cleanDoorCode, isActionId, isDoorKey, isId, isToken } from './codes.ts';
import {
  DRAFT_LIMITS,
  type ActionDetail,
  type CreateBody,
  type HostAction,
  type PlayerAction,
  type RescueBody,
  type TimerOp,
} from './shared.ts';
import type { Ballot, CubeId, Lock, PlayerId, ResultInput, SeatingEdit } from './types.ts';

type Fields = Record<string, unknown>;
type Bad = { error: 'bad' };

const bad = (): Bad => ({ error: 'bad' });
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasOwn = (body: object, key: string) => Object.prototype.hasOwnProperty.call(body, key);
/** An own field of a body. Inherited names such as `toString` read as missing. */
const own = (body: Fields, key: string): unknown => (hasOwn(body, key) ? body[key] : undefined);
const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

// ---------- handles and one-line text (section 9) ----------

/** Zero-width spaces and joiners, soft hyphens, direction marks and overrides, variation selectors. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;
/** Control characters. Tab, line feed, vertical tab, form feed and carriage return are left to count as spaces. */
const CONTROLS = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g;
/**
 * Half of a character pair on its own (with the u flag a whole pair is one character, never matched). A JSON body
 * can carry one as an escape; it is not text, and SQLite would store it as bytes that are not UTF-8.
 */
const LONE_HALVES = /\p{Cs}/gu;
const SPACES = /\s+/g;
const CURLY_APOSTROPHES = /[\u2018\u2019\u201b\u02bc]/g;
/** Latin letters (accented ones included), ASCII digits, space, dot, underscore, apostrophe and hyphen. */
const HANDLE_TEXT = /^(?:(?=\p{L})\p{Script=Latin}|[0-9 ._'-])+$/u;
const HANDLE_START = /^(?:(?=\p{L})\p{Script=Latin}|[0-9])/u;
const MARKS = /\p{M}/gu;
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]/gu;
const ANGLE_BRACKETS = /[<>]/g;
/** An em or en dash with the spaces around it. */
const DASHES = /\s*[\u2013\u2014]\s*/g;

/**
 * A handle by the handle rules: NFKC; invisible and control characters removed; curly apostrophes made
 * straight; spaces collapsed; then only Latin letters, ASCII digits, space, `.`, `_`, `'` and `-`, starting
 * with a letter or digit, 2 to 24 characters. Look-alike letters from other scripts are refused, not folded.
 * Null when the handle breaks a rule (the action answers 400 `name`).
 */
export function cleanHandle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const handle = raw
    .normalize('NFKC')
    .replace(IGNORABLE, '')
    .replace(CONTROLS, '')
    .replace(CURLY_APOSTROPHES, "'")
    .replace(SPACES, ' ')
    .trim();
  if (handle.length < DRAFT_LIMITS.handle.min || handle.length > DRAFT_LIMITS.handle.max) return null;
  return HANDLE_TEXT.test(handle) && HANDLE_START.test(handle) ? handle : null;
}

/**
 * The fold behind the one-handle rule, also used for Cube names that are not in the Library: NFKD, marks
 * removed, lower case, letters and digits only. "Ada L." and "ada-l" give the same key.
 */
export function handleKey(text: string): string {
  if (typeof text !== 'string') return '';
  return text.normalize('NFKD').replace(MARKS, '').toLowerCase().replace(NOT_LETTER_OR_DIGIT, '');
}

/**
 * A title, link label or Cube name made into one tidy line: lone halves of character pairs removed; NFKC;
 * invisible and control characters removed; line breaks and runs of spaces made one space; `<` and `>` removed;
 * an em or en dash with its spaces made ", ". Null when it is not text or is longer than `max` after cleaning. It
 * may be empty: the action applies its default (a title, a label) or refuses it (a Cube name).
 */
export function cleanText(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw
    .replace(LONE_HALVES, '')
    .normalize('NFKC')
    .replace(IGNORABLE, '')
    .replace(CONTROLS, '')
    .replace(ANGLE_BRACKETS, '')
    .replace(DASHES, ', ')
    .replace(SPACES, ' ')
    .trim();
  return text.length <= max ? text : null;
}

// ---------- ballots (section 7) ----------

/**
 * A ballot as stored: each list as sent minus ids that are not this draft's Cubes and repeats, nothing else,
 * so a Cube both ranked and marked stays in both lists (the engine's readNight decides). Null withdraws the
 * ballot (`ranking: null`). `avoid-limit` past 2 marks once cleaned; `bad` for a list past 128 items.
 */
export function cleanBallot(
  sent: { ranking: readonly CubeId[] | null; avoid?: readonly CubeId[] },
  cubeIds: readonly CubeId[],
): Ballot | null | { error: 'avoid-limit' | 'bad' } {
  if (sent.ranking === null) return null;
  const known = new Set<unknown>(cubeIds);
  const ranking = keepKnown(sent.ranking, known);
  const avoid = keepKnown(sent.avoid ?? [], known);
  if (ranking === null || avoid === null) return { error: 'bad' };
  if (avoid.length > DRAFT_LIMITS.avoidMarks) return { error: 'avoid-limit' };
  return { ranking, avoid };
}

/** The ids of `list` that are in `known`, first time each, in the order sent. Null for a list past 128. */
function keepKnown(list: readonly unknown[], known: ReadonlySet<unknown>): CubeId[] | null {
  if (!Array.isArray(list) || list.length > DRAFT_LIMITS.arrayItems) return null;
  const kept: CubeId[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const id: unknown = list[i];
    if (typeof id === 'string' && known.has(id) && !kept.includes(id)) kept.push(id);
  }
  return kept;
}

// ---------- field checks ----------

/** What a check returns for a value of the wrong shape. A symbol, so it never clashes with a real value. */
const INVALID: unique symbol = Symbol('invalid');
type Invalid = typeof INVALID;
/** A field check: the value (a fresh copy for lists and objects) or INVALID. */
type Check<T> = (value: unknown) => T | Invalid;
type Need<T> = { optional: false; check: Check<T> };
type Maybe<T> = { optional: true; check: Check<T> };
type Rule = Need<unknown> | Maybe<unknown>;
type RuleSet = { readonly [field: string]: Rule };
/** One rule per field of T: optional fields of T take `maybe`, the rest `need`. A field left out of T does not fit. */
type Shape<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? Maybe<Exclude<T[K], undefined>> : Need<T[K]> };
/** A shape per member of a union told apart by `key`, without that key and `drop`. */
type ShapesBy<T, Key extends keyof T & string, Drop extends string> = {
  [K in T[Key] & string]: Shape<Omit<Extract<T, Record<Key, K>>, Key | Drop>>;
};

const need = <T>(check: Check<T>): Need<T> => ({ optional: false, check });
const maybe = <T>(check: Check<T>): Maybe<T> => ({ optional: true, check });

/** The fields of `shape` read from `body` into a new object; optional fields left out stay out. */
function readShape(body: Fields, shape: RuleSet): Fields | Invalid {
  const read: Fields = {};
  // The keys are the shape's own field names, a fixed handful, never a key from the body.
  const fields = Object.keys(shape);
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i];
    const rule = shape[field];
    const value = own(body, field);
    if (value === undefined) {
      if (rule.optional) continue;
      return INVALID;
    }
    const checked = rule.check(value);
    if (checked === INVALID) return INVALID;
    read[field] = checked;
  }
  return read;
}

function asShape<T>(shape: RuleSet): Check<T> {
  return (value) => {
    if (!isFields(value)) return INVALID;
    const read = readShape(value, shape);
    return read === INVALID ? INVALID : (read as T);
  };
}

/** A member of a union told apart by `kind`, read by that kind's shape. */
function asKind<T>(shapes: { readonly [kind: string]: RuleSet }): Check<T> {
  return (value) => {
    if (!isFields(value)) return INVALID;
    const kind = own(value, 'kind');
    if (typeof kind !== 'string' || !hasOwn(shapes, kind)) return INVALID;
    const read = readShape(value, shapes[kind]);
    return read === INVALID ? INVALID : ({ kind, ...read } as T);
  };
}

function listOf<T>(check: Check<T>, max: number): Check<T[]> {
  return (value) => {
    if (!Array.isArray(value) || value.length > max) return INVALID;
    const list: T[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const item = check(value[i]);
      if (item === INVALID) return INVALID;
      list.push(item);
    }
    return list;
  };
}

const orNull =
  <T>(check: Check<T>): Check<T | null> =>
  (value) =>
    value === null ? null : check(value);

const asOneOf =
  <T extends string>(list: readonly T[]): Check<T> =>
  (value) =>
    typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : INVALID;

const asWhole =
  (min: number, max = Number.MAX_SAFE_INTEGER): Check<number> =>
  (value) =>
    isWhole(value, min, max) ? value : INVALID;

const asText: Check<string> = (value) => (typeof value === 'string' ? value : INVALID);
const asBool: Check<boolean> = (value) => (typeof value === 'boolean' ? value : INVALID);
const asId: Check<string> = (value) => (isId(value) ? value : INVALID);
const asActionId: Check<string> = (value) => (isActionId(value) ? value : INVALID);
const asToken: Check<string> = (value) => (isToken(value) ? value : INVALID);
const asDoorKey: Check<string> = (value) => (isDoorKey(value) ? value : INVALID);
/** A typed door code, cleaned: the action compares the cleaned code. */
const asDoorCode: Check<string> = (value) => cleanDoorCode(value) ?? INVALID;
const asWon: Check<0 | 1> = (value) => (value === 0 || value === 1 ? value : INVALID);
/** Whole numbers of at least 0: games in a score, the timer's round (round 0 is the drafting). */
const asCount = asWhole(0);
/** Whole numbers of at least 1: rounds, seats, tables, table counts. */
const asPositive = asWhole(1);
/** Any whole number: round minutes, whose range has its own code (`minutes`). */
const asWholeNumber = asWhole(Number.MIN_SAFE_INTEGER);
const asSeconds = asWhole(-DRAFT_LIMITS.timerExtendSeconds, DRAFT_LIMITS.timerExtendSeconds);
const asIds = listOf(asId, DRAFT_LIMITS.arrayItems);

/** `remove-players`: 1 to 20 ids, each once, so the players-exist guard line can count them. */
const asRemovals: Check<PlayerId[]> = (value) => {
  const ids = listOf(asId, DRAFT_LIMITS.removePlayers)(value);
  if (ids === INVALID || ids.length === 0) return INVALID;
  return new Set(ids).size === ids.length ? ids : INVALID;
};

/** A UTC ISO instant: date and time with `Z`, seconds and milliseconds optional. Answered as toISOString text. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/;
const asInstant: Check<string> = (value) => {
  if (typeof value !== 'string' || !INSTANT.test(value)) return INVALID;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return INVALID;
  // Date.parse rolls 2026-02-30 over into March and 24:00 into the next day; the round trip refuses both.
  const iso = new Date(ms).toISOString();
  return iso.slice(0, 16) === value.slice(0, 16) ? iso : INVALID;
};

const LOCK_SHAPE: Shape<Lock> = { playerId: need(asId), cubeId: need(asId) };
const asLock = asShape<Lock>(LOCK_SHAPE);

const asPair: Check<[PlayerId, PlayerId | null]> = (value) => {
  if (!Array.isArray(value) || value.length !== 2) return INVALID;
  const a: unknown = value[0];
  const b: unknown = value[1];
  return isId(a) && (b === null || isId(b)) ? [a, b] : INVALID;
};

/** The engine's ResultInput exactly (ENGINE.md section 15); the engine refuses scores that do not fit (`bad-score`). */
const RESULT_SHAPES: ShapesBy<ResultInput, 'kind', never> = {
  games: { won: need(asCount), lost: need(asCount), drawn: maybe(asCount) },
  win: {},
  loss: {},
  draw: {},
  'intentional-draw': {},
  concede: { won: maybe(asWon) },
  'double-loss': {},
};
const asResult = asKind<ResultInput>(RESULT_SHAPES);

/** The engine's SeatingEdit exactly (ENGINE.md section 11); the engine refuses tables and players it lacks. */
const EDIT_SHAPES: ShapesBy<SeatingEdit, 'kind', never> = {
  'add-player': { playerId: need(asId) },
  'remove-player': { playerId: need(asId) },
  seat: { playerId: need(asId), table: need(asPositive) },
  unseat: { playerId: need(asId) },
  swap: { a: need(asId), b: need(asId) },
  'set-cube': { table: need(asPositive), cubeId: need(asId) },
  'add-table': { cubeId: need(asId) },
  'remove-table': { table: need(asPositive) },
  'swap-tables': { a: need(asPositive), b: need(asPositive) },
};
const asEdit = asKind<SeatingEdit>(EDIT_SHAPES);

/** A Cube to bring: exactly one of a Library id and a name. */
const asCubeChoice: Check<{ libraryId: string } | { name: string }> = (value) => {
  if (!isFields(value)) return INVALID;
  const libraryId = own(value, 'libraryId');
  const name = own(value, 'name');
  if ((libraryId === undefined) === (name === undefined)) return INVALID;
  if (libraryId !== undefined) return isId(libraryId) ? { libraryId } : INVALID;
  return typeof name === 'string' ? { name } : INVALID;
};

type CreateHost = NonNullable<CreateBody['host']>;
const HOST_PLAYER_SHAPE: Shape<CreateHost> = { handle: need(asText), deviceToken: maybe(asToken) };

const TIMER_OPS = ['start', 'pause', 'resume', 'extend', 'reset'] as const satisfies readonly TimerOp[];
const DOOR_OPS = ['rotate', 'shut', 'open'] as const;

// ---------- body readers (section 7) ----------

const CREATE_SHAPE: Shape<CreateBody> = {
  actionId: need(asActionId),
  hostToken: need(asToken),
  hostKey: maybe(asText),
  turnstileToken: maybe(asText),
  cubes: need(listOf(asCubeChoice, DRAFT_LIMITS.arrayItems)),
  title: maybe(asText),
  roundMinutes: maybe(asWholeNumber),
  closesAt: maybe(asInstant),
  practice: maybe(asBool),
  host: maybe(asShape<CreateHost>(HOST_PLAYER_SHAPE)),
};

const PLAYER_SHAPES: ShapesBy<PlayerAction, 'action', 'actionId'> = {
  join: { code: maybe(asDoorCode), key: maybe(asDoorKey), handle: need(asText), deviceToken: maybe(asToken) },
  reattach: {
    code: maybe(asDoorCode),
    key: maybe(asDoorKey),
    playerId: need(asId),
    switch: maybe(asBool),
    deviceToken: maybe(asToken),
  },
  release: {},
  rename: { handle: need(asText) },
  leave: {},
  ballot: { flightId: need(asId), ranking: need(orNull(asIds)), avoid: maybe(asIds) },
  report: { podId: need(asId), round: need(asPositive), result: need(asResult) },
  drop: { podId: need(asId), won: maybe(asWon) },
};

const HOST_SHAPES: ShapesBy<HostAction, 'action', 'actionId' | 'seen'> = {
  settings: { title: maybe(asText), roundMinutes: maybe(asWholeNumber), closesAt: maybe(asInstant) },
  door: { op: need(asOneOf(DOOR_OPS)) },
  cohost: { token: need(asToken), label: maybe(asText) },
  revoke: { hostId: need(asId) },
  close: {},
  delete: {},
  'add-cube': { libraryId: maybe(asId), name: maybe(asText) },
  'remove-cube': { cubeId: need(asId) },
  'add-player': { handle: need(asText) },
  'rename-player': { playerId: need(asId), handle: need(asText) },
  'remove-players': { playerIds: need(asRemovals) },
  'remove-hold': { holdId: need(asId) },
  'confirm-hold': { holdId: need(asId) },
  'lock-player': { playerId: need(asId), locked: need(asBool) },
  'set-ballot': { playerId: need(asId), flightId: need(asId), ranking: need(orNull(asIds)), avoid: maybe(asIds) },
  'set-flight': {
    flightId: need(asId),
    podCount: maybe(orNull(asPositive)),
    lineup: maybe(orNull(asIds)),
    locks: maybe(listOf(asLock, DRAFT_LIMITS.arrayItems)),
    featured: maybe(orNull(asLock)),
  },
  stage: { flightId: need(asId) },
  unstage: { flightId: need(asId) },
  'edit-seating': { flightId: need(asId), edit: need(asEdit) },
  fire: { flightId: need(asId), force: maybe(asBool) },
  'start-round': { podId: need(asId), round: need(asPositive), startTimer: maybe(asBool) },
  timer: { podId: need(asId), round: need(asCount), op: need(asOneOf(TIMER_OPS)), seconds: maybe(asSeconds) },
  'set-result': { podId: need(asId), round: need(asPositive), playerId: need(asId), result: need(orNull(asResult)) },
  drop: { podId: need(asId), playerId: need(asId), won: maybe(asWon) },
  reinstate: { podId: need(asId), playerId: need(asId) },
  'add-late': { podId: need(asId), playerId: need(asId), seat: maybe(asPositive) },
  'remove-from-pod': { podId: need(asId), playerId: need(asId) },
  'move-to-pod': { podId: need(asId), toPodId: need(asId), playerId: need(asId) },
  'set-pod-cube': { podId: need(asId), cubeId: need(asId), swapWith: maybe(asId) },
  'undo-round': { podId: need(asId), round: need(asPositive) },
  repair: {
    podId: need(asId),
    round: need(asPositive),
    reopen: maybe(asIds),
    pullIn: maybe(asIds),
    pairs: maybe(listOf(asPair, DRAFT_LIMITS.arrayItems)),
  },
  'set-rounds': { podId: need(asId), rounds: need(asPositive) },
  'finish-pod': { podId: need(asId) },
  'reopen-pod': { podId: need(asId) },
  reseat: { podId: need(asId), order: need(asIds) },
};

const RESCUE_SHAPE: Shape<RescueBody> = {
  action: need(asOneOf(['rescue'] as const)),
  actionId: need(asActionId),
  hostKey: need(asText),
  code: need(asDoorCode),
  token: need(asToken),
  label: maybe(asText),
};

/**
 * A create body, or `bad`. `cookie` says whether the request carries a valid device cookie: a host who plays
 * (`host`) needs it or a `host.deviceToken`. Every list and object in the answer is a fresh copy.
 */
export function readCreate(body: unknown, request: { cookie: boolean }): CreateBody | Bad {
  const read = isFields(body) ? readShape(body, CREATE_SHAPE) : INVALID;
  if (read === INVALID) return bad();
  const create = read as CreateBody;
  return create.host === undefined || request.cookie || create.host.deviceToken !== undefined ? create : bad();
}

/**
 * A player action, or `bad`. `join` and `reattach` carry exactly one of a door code (answered cleaned) and a
 * door key, and need a valid device cookie (`cookie`) or a `deviceToken`. Unknown fields are left out.
 */
export function readPlayerAction(body: unknown, request: { cookie: boolean }): PlayerAction | Bad {
  if (!isFields(body)) return bad();
  const actionId = own(body, 'actionId');
  const action = own(body, 'action');
  if (!isActionId(actionId) || typeof action !== 'string' || !hasOwn(PLAYER_SHAPES, action)) return bad();
  const read = readShape(body, PLAYER_SHAPES[action as PlayerAction['action']]);
  if (read === INVALID) return bad();
  // The shape table is typed per action, so these fields fit the variant `action` names.
  const typed = { actionId, action, ...read } as PlayerAction;
  if (typed.action === 'join' || typed.action === 'reattach') {
    if ((typed.code === undefined) === (typed.key === undefined)) return bad();
    if (!request.cookie && typed.deviceToken === undefined) return bad();
  }
  return typed;
}

/**
 * A host action, or `bad`. `seen` is a whole number from 1 (the action checks it against the version);
 * `add-cube` carries exactly one of a Library id and a name; `seconds` comes with `extend` only, from -3,600
 * to 3,600 and not 0; `set-pod-cube` may name another pod in `swapWith`, never its own. `rescue` is not a host action: read it with readRescue.
 */
export function readHostAction(body: unknown): HostAction | Bad {
  if (!isFields(body)) return bad();
  const actionId = own(body, 'actionId');
  const seen = own(body, 'seen');
  const action = own(body, 'action');
  if (!isActionId(actionId) || !isWhole(seen, 1, Number.MAX_SAFE_INTEGER)) return bad();
  if (typeof action !== 'string' || !hasOwn(HOST_SHAPES, action)) return bad();
  const read = readShape(body, HOST_SHAPES[action as HostAction['action']]);
  if (read === INVALID) return bad();
  // The shape table is typed per action, so these fields fit the variant `action` names.
  const typed = { actionId, seen, action, ...read } as HostAction;
  if (typed.action === 'add-cube' && (typed.libraryId === undefined) === (typed.name === undefined)) return bad();
  if (typed.action === 'timer') {
    const fits = typed.op === 'extend' ? typed.seconds !== undefined && typed.seconds !== 0 : typed.seconds === undefined;
    if (!fits) return bad();
  }
  // A pod cannot swap Cubes with itself.
  if (typed.action === 'set-pod-cube' && typed.swapWith === typed.podId) return bad();
  return typed;
}

/** A rescue body, or `bad`: the door code is answered cleaned, and the token must pass isToken. */
export function readRescue(body: unknown): RescueBody | Bad {
  const read = isFields(body) ? readShape(body, RESCUE_SHAPE) : INVALID;
  return read === INVALID ? bad() : (read as RescueBody);
}

// ---------- the canonical body and its hash (section 5) ----------

/** Steps the canonical writer may take. A 64 KB body has fewer than 65,536 values, each opened and closed once. */
const CANONICAL_STEPS = DRAFT_LIMITS.bodyBytes * 4;
/** Different token values one body may carry before it is refused. A real body has at most two. */
const BODY_TOKENS = 8;
/** Left out of the hash at any depth: secrets that must never be stored, even hashed. */
const DROPPED_FIELDS: readonly string[] = ['hostKey', 'turnstileToken'];
/** Replaced at any depth by sha256Hex('drafts-body:' + value), so a retry with a new token is a new write. */
const TOKEN_FIELDS: readonly string[] = ['hostToken', 'deviceToken', 'token'];

type Frame =
  | { kind: 'array'; items: readonly unknown[]; next: number }
  | { kind: 'object'; body: Fields; keys: string[]; next: number; written: number };

/**
 * Canonical JSON text: object keys sorted by code unit at every depth, arrays in order, numbers and strings as
 * JSON writes them, members with no JSON value left out as JSON.stringify does. Built directly from the key and
 * value pairs, never by copying into a new object, so a key such as `__proto__` is kept. No recursion, so depth
 * cannot overflow the stack. `swap` may change or drop (undefined) a member's value by its key.
 */
function canonicalText(root: unknown, swap?: (key: string, value: unknown) => unknown): string | null {
  const parts: string[] = [];
  const stack: Frame[] = [];
  const open = (value: unknown): boolean => {
    if (value === null) parts.push('null');
    else if (typeof value === 'string') parts.push(JSON.stringify(value));
    else if (typeof value === 'number') parts.push(Number.isFinite(value) ? JSON.stringify(value) : 'null');
    else if (typeof value === 'boolean') parts.push(value ? 'true' : 'false');
    else if (Array.isArray(value)) {
      parts.push('[');
      stack.push({ kind: 'array', items: value, next: 0 });
    } else if (typeof value === 'object') {
      parts.push('{');
      stack.push({ kind: 'object', body: value as Fields, keys: Object.keys(value).sort(), next: 0, written: 0 });
    } else return false;
    return true;
  };
  if (!open(root)) return null;
  for (let step = 0; stack.length > 0; step += 1) {
    // Only a value built in code, a cycle or a huge object, gets here; no 64 KB body does.
    if (step >= CANONICAL_STEPS) return null;
    const top = stack[stack.length - 1];
    if (top.kind === 'array') {
      if (top.next >= top.items.length) {
        parts.push(']');
        stack.pop();
        continue;
      }
      if (top.next > 0) parts.push(',');
      const item = top.items[top.next];
      top.next += 1;
      if (item === undefined || typeof item === 'function' || typeof item === 'symbol') parts.push('null');
      else if (!open(item)) return null;
    } else {
      if (top.next >= top.keys.length) {
        parts.push('}');
        stack.pop();
        continue;
      }
      const key = top.keys[top.next];
      top.next += 1;
      const value = swap ? swap(key, top.body[key]) : top.body[key];
      if (value === undefined || typeof value === 'function' || typeof value === 'symbol') continue;
      if (top.written > 0) parts.push(',');
      top.written += 1;
      parts.push(JSON.stringify(key), ':');
      if (!open(value)) return null;
    }
  }
  return parts.join('');
}

/** Canonical JSON text of a JSON value (see canonicalText), or null when it has none (a bigint, a cycle). */
export function canonicalJson(value: unknown): string | null {
  return canonicalText(value);
}

/**
 * `draft_actions.body_hash`: sha256 hex of the canonical body, with `hostKey` and `turnstileToken` left out
 * and `hostToken`, `deviceToken` and `token` text replaced by sha256Hex('drafts-body:' + value), at any depth.
 * Takes the body as parsed, unknown fields included. Null when the body has no canonical text or carries more
 * than 8 different token values (answer 400 `bad`).
 */
export async function bodyHash(body: unknown): Promise<string | null> {
  const tokens: string[] = [];
  let tooMany = false;
  const found = canonicalText(body, (key, value) => {
    if (TOKEN_FIELDS.includes(key) && typeof value === 'string' && !tokens.includes(value)) {
      if (tokens.length < BODY_TOKENS) tokens.push(value);
      else tooMany = true;
    }
    return value;
  });
  if (found === null || tooMany) return null;
  const hashed = new Map<string, string>();
  for (let i = 0; i < tokens.length && i < BODY_TOKENS; i += 1) {
    hashed.set(tokens[i], await sha256Hex(`drafts-body:${tokens[i]}`));
  }
  const text = canonicalText(body, (key, value) => {
    if (DROPPED_FIELDS.includes(key)) return undefined;
    if (TOKEN_FIELDS.includes(key) && typeof value === 'string') return hashed.get(value);
    return value;
  });
  return text === null ? null : sha256Hex(text);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let hex = '';
  for (let i = 0; i < digest.length; i += 1) hex += digest[i].toString(16).padStart(2, '0');
  return hex;
}

// ---------- action detail (section 5) ----------

const DETAIL_IDS = ['flightId', 'podId', 'toPodId', 'swapWith', 'playerId', 'holdId', 'hostId', 'cubeId', 'libraryId'] as const;
const DETAIL_NUMBERS = ['round', 'rounds', 'seconds'] as const;
const DETAIL_FLAGS = ['locked', 'force', 'switch', 'startTimer'] as const;
const DETAIL_OPS = [...TIMER_OPS, ...DOOR_OPS] as const;
/** Every field of ActionDetail: what the server may add. */
const DETAIL_KEYS = [
  ...DETAIL_IDS,
  'playerIds',
  ...DETAIL_NUMBERS,
  'op',
  ...DETAIL_FLAGS,
  'won',
  'edit',
  'pod',
  'hostIds',
  'fields',
  'cubes',
] as const satisfies readonly (keyof ActionDetail)[];

/**
 * The detail stored with an action (`draft_actions.detail`): from the body, only flightId, podId, toPodId,
 * playerId, playerIds, holdId, hostId, cubeId, libraryId, round, rounds, op, seconds, locked, force, switch,
 * won, startTimer and edit, each kept only with its right type (false and 0 included); then what the server
 * adds (`added`: a new player, Cube or link id, the PodAction as applied, `hostIds`, `fields`, `cubes`).
 * Never a token, key, door code, handle, title or ballot.
 */
export function actionDetail(body: unknown, added: ActionDetail = {}): ActionDetail {
  const detail: ActionDetail = {};
  if (isFields(body)) {
    for (const key of DETAIL_IDS) {
      const value = own(body, key);
      if (isId(value)) detail[key] = value;
    }
    const playerIds = asIds(own(body, 'playerIds'));
    if (playerIds !== INVALID) detail.playerIds = playerIds;
    for (const key of DETAIL_NUMBERS) {
      const value = own(body, key);
      if (isWhole(value, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)) detail[key] = value;
    }
    const op = asOneOf(DETAIL_OPS)(own(body, 'op'));
    if (op !== INVALID) detail.op = op;
    for (const key of DETAIL_FLAGS) {
      const value = own(body, key);
      if (typeof value === 'boolean') detail[key] = value;
    }
    const won = asWon(own(body, 'won'));
    if (won !== INVALID) detail.won = won;
    const edit = asEdit(own(body, 'edit'));
    if (edit !== INVALID) detail.edit = edit;
  }
  const into = detail as Fields;
  for (const key of DETAIL_KEYS) {
    const value: unknown = added[key];
    if (value !== undefined) into[key] = Array.isArray(value) ? [...value] : value;
  }
  return detail;
}
