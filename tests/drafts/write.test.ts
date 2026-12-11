// The Cube drafts write core (src/server/drafts/db.ts, write.ts and cleanup.ts) on real SQL with stub decide
// callbacks: the guard and every line, repeated action ids, the bump and the lifetime, the early answers, classify
// steps 1 to 8 in order with rivals landing between a load and its batch, the modes and their retries, writes that
// change nothing, closing, freezing and clean-up, and the query budget. Seeded cases name their seed; nothing reads
// the machine clock or Math.random.
// Spec: docs/drafts/DATA-AND-API.md sections 2, 4, 5, 9 and 12.
// Run: node --test tests/drafts/write.test.ts
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { seeded } from '../../src/lib/drafts/random.ts';
import { DRAFT_LIMITS, PER_HOUR, POLL } from '../../src/lib/drafts/shared.ts';
import { cleanUp, closeDraft, closePlan } from '../../src/server/drafts/cleanup.ts';
import { DRAFT_BY_SLUG, bump, check, closeCapOf, comparedLine, guard, heldLine, lineRead, lines, recountPlayers, type GuardRow } from '../../src/server/drafts/db.ts';
import type { DraftsD1, DraftsEnv, Tools } from '../../src/server/drafts/env.ts';
import { FLOOD_RETRY_MS, hostSubject, limitOf, limitUpsert } from '../../src/server/drafts/limits.ts';
import {
  runWrite,
  type Actor,
  type Decide,
  type Line,
  type Plan,
  type WriteAction,
  type WriteContext,
  type WriteRefusal,
  type WriteResult,
} from '../../src/server/drafts/write.ts';
import type { D1Statement } from '../../src/server/where-we-play/env.ts';
import { draftsDb, metered, type DraftsStatement, type DraftsTestDb } from './d1.ts';
import { logLines } from './helpers.ts';

// ---------- the fixed world ----------

/** Every test's clock: 20 minutes into a UTC hour, so a 429 from an hourly count asks for 40 minutes. */
const NOW = new Date('2026-12-12T18:20:00.000Z');
const AT = NOW.toISOString();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const later = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

const ENV: DraftsEnv = { WWP_HASH_SALT: 'test-salt' };
const ROUTE = 'POST /api/drafts/:slug';
const SLUG = 'BCDFGHJKMN';
const CODE = 'BCDFG';
const KEY = 'Ab3_Cd4-Ef5_Gh6-Ij7_Kl';
const BODY = 'b'.repeat(64);

/** Device and host token hashes, as the server would make them: 64 hex characters, invented. */
const DEVICE_ASH = 'a1'.repeat(32);
const DEVICE_BAY = 'b2'.repeat(32);
const DEVICE_SECOND = 'c3'.repeat(32);
const DEVICE_NEW = 'd4'.repeat(32);
const HOST_HASH = 'e5'.repeat(32);
const COHOST_HASH = 'f6'.repeat(32);

/** Ash's clean hold; Bay's contested hold on a second browser; the host's link; the co-host's link. */
const ASH: Actor = { as: 'hold', deviceHash: DEVICE_ASH, clean: true };
const SECOND: Actor = { as: 'hold', deviceHash: DEVICE_SECOND, clean: true };
const HOST: Actor = { as: 'host', tokenHash: HOST_HASH, hostRole: false };
const COHOST: Actor = { as: 'host', tokenHash: COHOST_HASH, hostRole: false };

const TOOLS: Tools = {
  now: NOW,
  random: (bytes) => bytes,
  fetch: (() => Promise.reject(new Error('no network in write tests'))) as typeof fetch,
};

/** The staging summary of flight 1: totals the record keeps, and a note close must empty. */
const SUMMARY = '{"totals":{"players":4,"pods":2},"notes":[{"code":"forced-avoid","playerId":"4"}]}';

/**
 * Draft 1, live at version 20, closing in 20 hours: two host links, five players (Cam locked, with no entry or
 * seat), Ash's clean hold, Bay's clean hold and a contested one, three Cubes, flight 1 running with two pods (pod 1
 * playing with its timer running), flight 2 staged and never fired, ballots and private seat data.
 */
function night(db: DraftsTestDb): void {
  const [t4, t3, t2, t1] = [ago(4 * HOUR), ago(3 * HOUR), ago(2 * HOUR), ago(HOUR)];
  db.exec(`
    INSERT INTO drafts (id, slug, title, status, door_code, door_key, door_open, version, changed_version, player_count,
                        round_minutes, is_practice, created_how, closes_at, closed_at, created_at, updated_at)
      VALUES (1, '${SLUG}', 'Cube draft', 'live', '${CODE}', '${KEY}', 1, 20, 4, 5, 50, 0, 'key', '${later(20 * HOUR)}', NULL, '${t4}', '${t1}');
    INSERT INTO draft_hosts (id, draft_id, role, token_hash, label, how, made_by, created_at, revoked_at) VALUES
      (1, 1, 'host', '${HOST_HASH}', '', 'create', NULL, '${t4}', NULL),
      (2, 1, 'cohost', '${COHOST_HASH}', 'Co-host 1', 'cohost', 1, '${t3}', NULL);
    INSERT INTO draft_players (id, draft_id, handle, handle_key, added_by, priority, locked, changed_version, created_at, updated_at) VALUES
      (1, 1, 'Ash', 'ash', 'self', 2, 0, 5, '${t4}', '${t4}'),
      (2, 1, 'Bay', 'bay', 'self', 0, 0, 6, '${t4}', '${t4}'),
      (3, 1, 'Sam', 'sam', 'host', 1, 0, 7, '${t4}', '${t4}'),
      (4, 1, 'Ada', 'ada', 'self', 0, 0, 8, '${t4}', '${t4}'),
      (5, 1, 'Cam', 'cam', 'self', 0, 1, 9, '${t3}', '${t3}');
    INSERT INTO draft_holds (id, draft_id, player_id, device_hash, how, contested, platform, created_at, seen_at, released_at, released_by) VALUES
      (1, 1, 1, '${DEVICE_ASH}', 'join', 0, 'iPhone', '${t4}', '${t1}', NULL, NULL),
      (2, 1, 2, '${DEVICE_BAY}', 'join', 0, 'Android', '${t4}', '${t1}', NULL, NULL),
      (3, 1, 2, '${DEVICE_SECOND}', 'reattach', 1, 'Mac', '${t3}', '${t3}', NULL, NULL);
    INSERT INTO draft_cubes (id, draft_id, cube_id, cube_name, cube_owner, created_at) VALUES
      (1, 1, 1, 'Arcana', 'Ash', '${t4}'),
      (2, 1, 2, 'Bramble', 'Bay', '${t4}'),
      (3, 1, NULL, 'Cinder', '', '${t4}');
    INSERT INTO draft_flights (id, draft_id, number, status, seed, pod_count, lineup, locks, featured, proposal, proposal_stale, engine,
                               votes, summary, lineup_by, changed_version, proposal_version, overrides_version, staged_at, fired_at,
                               finished_at, created_at, updated_at) VALUES
      (1, 1, 1, 'running', 12345, 2, '["1","2"]', '[{"playerId":"1","cubeId":"1"}]', '{"playerId":"3","cubeId":"2"}', '{"left":"by hand"}', 0, 1,
       '{"1":{"first":2}}', '${SUMMARY}', 'vote', 10, 11, 3, '${t3}', '${t2}', NULL, '${t4}', '${t2}'),
      (2, 1, 2, 'staged', 67890, NULL, NULL, NULL, NULL, '{"tables":[]}', 1, 1, NULL, NULL, NULL, 12, 12, 2, '${t1}', NULL, NULL, '${t2}', '${t1}');
    INSERT INTO draft_entries (draft_id, flight_id, player_id, ranking, avoid, entered_by, changed_version, created_at, updated_at) VALUES
      (1, 1, 1, '["1","2"]', '["3"]', 'player', 13, '${t4}', '${t3}'),
      (1, 1, 2, '["2"]', '[]', 'host', 13, '${t4}', '${t3}'),
      (1, 1, 3, NULL, NULL, NULL, 9, '${t4}', '${t4}'),
      (1, 1, 4, '[]', '[]', 'player', 14, '${t4}', '${t3}'),
      (1, 2, 1, '["1"]', NULL, 'player', 12, '${t2}', '${t2}'),
      (1, 2, 2, NULL, NULL, NULL, 12, '${t2}', '${t2}');
    INSERT INTO draft_pods (id, draft_id, flight_id, table_number, draft_cube_id, status, state, engine, timer_round, timer_state,
                            length_ms, remaining_ms, ends_at, changed_version, created_at, updated_at, finished_at) VALUES
      (1, 1, 1, 1, 1, 'playing', '{"rounds":[1]}', 1, 1, 'running', 3000000, 3000000, '${later(30 * MINUTE)}', 15, '${t2}', '${t1}', NULL),
      (2, 1, 1, 2, 2, 'seated', '{"rounds":[]}', 1, 0, 'idle', 3000000, 3000000, NULL, 16, '${t2}', '${t2}', NULL);
    INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, rank, avoided, carry, reason, created_at) VALUES
      (1, 1, 1, 1, 1, 0, 0, '{"code":"first-choice"}', '${t2}'),
      (1, 1, 1, 2, 1, 0, 0, '{"code":"first-choice"}', '${t2}'),
      (1, 1, 2, 3, 0, 0, 1, '{"code":"no-ballot"}', '${t2}'),
      (1, 1, 2, 4, 2, 1, 2, '{"code":"forced-avoid"}', '${t2}');
  `);
}

/** The door alphabet, for slugs of extra drafts. */
const ALPHABET = '23456789BCDFGHJKMNPQRSTVWXYZ';

/** A small extra draft for clean-up: one player with a live hold, one host link, and, when it fired, a Cube, a flight and a pod. */
function bareDraft(db: DraftsTestDb, id: number, o: { status: 'live' | 'closed'; closesAt: string; closedAt?: string; practice?: boolean; fired?: boolean }): void {
  const slug = `ZZZZZZZZ${ALPHABET[Math.floor(id / 28) % 28]}${ALPHABET[id % 28]}`;
  const closedAt = o.closedAt ? `'${o.closedAt}'` : 'NULL';
  const made = ago(10 * DAY);
  db.exec(`
    INSERT INTO drafts (id, slug, title, status, version, changed_version, player_count, is_practice, closes_at, closed_at, created_at, updated_at)
      VALUES (${id}, '${slug}', 'Cube draft', '${o.status}', 5, 2, 1, ${o.practice ? 1 : 0}, '${o.closesAt}', ${closedAt}, '${made}', '${made}');
    INSERT INTO draft_hosts (draft_id, role, token_hash, how, created_at) VALUES (${id}, 'host', 'host-${id}', 'create', '${made}');
    INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (${id}, 'Ada', 'ada', 2, '${made}', '${made}');
    INSERT INTO draft_holds (draft_id, player_id, device_hash, created_at, seen_at)
      VALUES (${id}, (SELECT max(id) FROM draft_players WHERE draft_id = ${id}), 'device-${id}', '${made}', '${made}');
  `);
  if (!o.fired) return;
  db.exec(`
    INSERT INTO draft_cubes (draft_id, cube_name, created_at) VALUES (${id}, 'Arcana', '${made}');
    INSERT INTO draft_flights (draft_id, number, status, seed, changed_version, proposal_version, overrides_version, created_at, updated_at)
      VALUES (${id}, 1, 'finished', 7, 2, 2, 2, '${made}', '${made}');
    INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, status, state, engine, length_ms, remaining_ms, changed_version, created_at, updated_at)
      VALUES (${id}, (SELECT max(id) FROM draft_flights WHERE draft_id = ${id}), 1, (SELECT max(id) FROM draft_cubes WHERE draft_id = ${id}),
              'finished', '{}', 1, 0, 0, 2, '${made}', '${made}');
  `);
}

// ---------- helpers ----------

function fixed(t: TestContext): void {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
}

function context(db: DraftsD1, actor: Actor, over: Partial<WriteContext> = {}): WriteContext {
  return { db, env: ENV, tools: TOOLS, environment: 'preview', slug: SLUG, actor, route: ROUTE, secrets: [], ...over };
}

/** An action id from a number: 16 or more characters, as isActionId wants. */
const aid = (n: number) => `write-test-${String(n).padStart(6, '0')}`;

function act(over: Partial<WriteAction> & Pick<WriteAction, 'kind' | 'mode'>): WriteAction {
  return { actionId: aid(1), bodyHash: BODY, ...over };
}

/** The result of a write that landed (or was repeated); fails the test on a refusal. */
function landed<T>(result: WriteResult<T> | WriteRefusal, what = 'the write'): WriteResult<T> {
  if ('error' in result) assert.fail(`${what} was refused: ${JSON.stringify(result)}`);
  return result;
}

/** What runWrite answers when the decision carries no data. */
type Outcome = WriteResult | WriteRefusal;

/** A refusal's code, or 'landed'. */
const outcome = (result: WriteResult<unknown> | WriteRefusal) => ('error' in result ? result.error : result.repeated ? 'repeated' : 'landed');

/** A player renaming themself: the handle and its key, with the player stamp. */
function rename(db: DraftsD1, playerId: string, handle: string): Plan {
  return {
    statements: [
      db
        .prepare('UPDATE draft_players SET handle = ?3, handle_key = ?4, updated_at = ?5 WHERE id = ?2 AND draft_id = ?1')
        .bind(1, Number(playerId), handle, handle.toLowerCase().replace(/[^a-z0-9]/g, ''), AT),
    ],
    stamps: [{ scope: 'player', playerId }],
    detail: { playerId },
  };
}

/** A pod action: a new state, with the pod stamp. */
function podPlan(db: DraftsD1, podId: string, state: string, extra: Partial<Plan> = {}): Plan {
  return {
    statements: [db.prepare('UPDATE draft_pods SET state = ?3 WHERE id = ?2 AND draft_id = ?1').bind(1, Number(podId), state)],
    stamps: [{ scope: 'pod', podId }],
    detail: { podId },
    row: { flightId: '1', podId },
    ...extra,
  };
}

/** A host's pod decision on pod 1, mode seen. */
const podAction = (over: Partial<WriteAction> = {}) => act({ kind: 'set-result', mode: 'seen', seen: 20, compare: [{ scope: 'pod', podId: '1' }], ...over });

/** A stub that counts its calls and the attempts it saw. */
function counted<T>(decide: Decide<T>): Decide<T> & { calls: number[] } {
  const calls: number[] = [];
  const wrapped = (loaded: Parameters<Decide<T>>[0]) => {
    calls.push(loaded.attempt);
    return decide(loaded);
  };
  return Object.assign(wrapped, { calls });
}

/** Matches the first statement of every load and read-back batch. */
const LOAD = /^SELECT value FROM draft_meta/;

/**
 * The same database with a rival: `rival` runs right after each of the first `times` batches that hold a statement
 * matching `pattern`, before that batch's answers come back, as a second request landing between this one's read and
 * its write. Rivals write through `raw` or `exec`, or through the database underneath, so they never start themselves.
 */
function withRival<T extends DraftsTestDb>(db: T, pattern: RegExp, rival: (n: number) => unknown, times = 1): T & { rival: { ran: number } } {
  const sqlOf = new WeakMap<object, string>();
  const track = (statement: DraftsStatement, sql: string): DraftsStatement => {
    sqlOf.set(statement, sql);
    const bind = statement.bind.bind(statement);
    statement.bind = (...values: unknown[]) => track(bind(...values), sql);
    return statement;
  };
  const state = { ran: 0 };
  return {
    ...db,
    rival: state,
    prepare: (sql: string) => track(db.prepare(sql), sql),
    batch: async (statements: D1Statement[]) => {
      const answers = await db.batch(statements);
      if (state.ran < times && statements.some((statement) => pattern.test(sqlOf.get(statement) ?? ''))) {
        state.ran += 1;
        await rival(state.ran);
      }
      return answers;
    },
  } as T & { rival: { ran: number } };
}

/** A rival write: the version goes up by 1, then `sql` runs. */
const rivalWrite = (db: DraftsTestDb, sql: string) => db.exec(`UPDATE drafts SET version = version + 1 WHERE id = 1; ${sql}`);

/** A row's key in its table, for comparing two dumps. */
function keyOf(table: string, row: Record<string, unknown>): string {
  if (table === 'draft_entries' || table === 'draft_seats') return `${row.flight_id}/${row.player_id}`;
  if (table === 'draft_limits') return `${row.window_start}/${row.key_hash}`;
  if (table === 'draft_meta') return String(row.name);
  return String(row.id);
}

/** What changed between two dumps: 'table.column' for each changed cell, and the rows added and deleted, by table. */
function diff(before: Record<string, Record<string, unknown>[]>, after: Record<string, Record<string, unknown>[]>) {
  const changed = new Set<string>();
  const added: Record<string, number> = {};
  const deleted: Record<string, number> = {};
  for (const table of Object.keys(before)) {
    const old = new Map(before[table].map((row) => [keyOf(table, row), row]));
    const now = new Map(after[table].map((row) => [keyOf(table, row), row]));
    for (const [key, row] of old) {
      const next = now.get(key);
      if (!next) deleted[table] = (deleted[table] ?? 0) + 1;
      else for (const column of Object.keys(row)) if (!Object.is(row[column], next[column])) changed.add(`${table}.${column}`);
    }
    for (const key of now.keys()) if (!old.has(key)) added[table] = (added[table] ?? 0) + 1;
  }
  return { changed: [...changed].sort(), added, deleted };
}

const guardRow = (over: Partial<GuardRow> = {}): GuardRow => ({
  draftId: 1,
  actionKey: aid(900),
  kind: 'set-result',
  actor: 'host',
  playerId: null,
  holdId: null,
  hostId: 1,
  flightId: null,
  podId: 1,
  base: 20,
  environment: 'preview',
  bodyHash: BODY,
  detail: '{}',
  flag: null,
  now: AT,
  ...over,
});

// ---------- the guard ----------

test('guard: a write that passes lands one action row, adds exactly 1 to the version, stamps with it, and counts once', async (t) => {
  fixed(t);
  const db = draftsDb();
  night(db);
  const result = landed(await runWrite(context(db, HOST), podAction(), () => podPlan(db, '1', '{"rounds":[1,2]}', { detail: { podId: '1', round: 2 } })));
  assert.deepEqual([result.version, result.wrote, result.repeated, result.draftId], [21, true, false, 1]);
  assert.deepEqual(db.rows('SELECT * FROM draft_actions'), [
    {
      id: 1,
      draft_id: 1,
      action_key: aid(1),
      kind: 'set-result',
      actor: 'host',
      player_id: null,
      hold_id: null,
      host_id: 1,
      flight_id: 1,
      pod_id: 1,
      base_version: 20,
      version_after: 21,
      body_hash: BODY,
      detail: '{"podId":"1","round":2}',
      flag: null,
      created_at: AT,
    },
  ]);
  assert.deepEqual(db.rows('SELECT version, updated_at, closes_at FROM drafts'), [{ version: 21, updated_at: AT, closes_at: later(20 * HOUR) }], 'closes_at is more than 11 hours off, so it stays');
  assert.deepEqual(db.rows('SELECT id, state, changed_version FROM draft_pods ORDER BY id'), [
    { id: 1, state: '{"rounds":[1,2]}', changed_version: 21 },
    { id: 2, state: '{"rounds":[]}', changed_version: 16 },
  ]);
  // HOST is the main host's link, which counts on a row of its own (section 3).
  const host = await limitOf(ENV, 'host', hostSubject(1, true), NOW);
  assert.deepEqual(db.rows('SELECT window_start, key_hash, count FROM draft_limits'), [{ window_start: host.window, key_hash: host.key, count: 1 }]);
});

test('guard: each false line (stamps, marker, live, limit) fails the insert and rolls the whole batch back, the limiter count included', async (t) => {
  fixed(t);
  const limit = await limitOf(ENV, 'host', '1', NOW);
  const cases: { name: string; marker?: string | null; setup?: (db: DraftsTestDb) => void; lines: Line[] }[] = [
    { name: 'pod stamp', lines: [lines.live(AT), comparedLine({ scope: 'pod', podId: '1' }, 14)] },
    { name: 'entry stamp', lines: [lines.live(AT), comparedLine({ scope: 'entry', flightId: '1', playerId: '1' }, 12)] },
    { name: 'player stamp', lines: [lines.live(AT), comparedLine({ scope: 'player', playerId: '1' }, 4)] },
    { name: 'proposal stamp', lines: [lines.live(AT), comparedLine({ scope: 'proposal', flightId: '1' }, 10)] },
    { name: 'flight status', lines: [lines.live(AT), comparedLine({ scope: 'flight-status', flightId: '1' }, 'staged')] },
    { name: 'timer', lines: [lines.live(AT), comparedLine({ scope: 'timer', podId: '1' }, { round: 1, state: 'paused', endsAt: null, remainingMs: 600000 })] },
    { name: 'a missing row', lines: [lines.live(AT), comparedLine({ scope: 'pod', podId: '9' }, 15)] },
    { name: 'wrong marker', marker: 'production', lines: [lines.live(AT)] },
    { name: 'no marker', marker: null, lines: [lines.live(AT)] },
    { name: 'closed draft', setup: (db) => db.exec(`UPDATE drafts SET status = 'closed', closed_at = '${ago(HOUR)}'`), lines: [lines.live(AT)] },
    { name: 'past its close', setup: (db) => db.exec(`UPDATE drafts SET closes_at = '${ago(MINUTE)}'`), lines: [lines.live(AT)] },
    {
      name: 'limit',
      setup: (db) => db.exec(`INSERT INTO draft_limits (window_start, key_hash, count) VALUES ('${limit.window}', '${limit.key}', ${PER_HOUR.host})`),
      lines: [lines.live(AT), lines.limit(limit)],
    },
  ];
  for (const c of cases) {
    const db = draftsDb({ marker: c.marker === undefined ? 'preview' : c.marker });
    night(db);
    c.setup?.(db);
    const before = db.dump();
    const batch = [
      limitUpsert(db, limit),
      guard(db, guardRow(), c.lines),
      bump(db, 1, NOW, closeCapOf(ago(4 * HOUR))),
      db.prepare("UPDATE draft_players SET handle = 'Ash L' WHERE id = ?2 AND draft_id = ?1").bind(1, 1),
    ];
    await assert.rejects(db.batch(batch), /NOT NULL constraint failed: draft_actions\.base_version/, c.name);
    assert.deepEqual(db.dump(), before, `${c.name}: nothing changed, the limiter count included`);
  }

  // The same batch with every line true lands, and a repeated action id then fails the unique index.
  const db = draftsDb();
  night(db);
  const all = [
    lines.live(AT),
    lines.limit(limit),
    comparedLine({ scope: 'pod', podId: '1' }, 15),
    comparedLine({ scope: 'entry', flightId: '1', playerId: '1' }, 13),
    comparedLine({ scope: 'timer', podId: '2' }, { round: 0, state: 'idle', endsAt: null, remainingMs: 3000000 }),
  ];
  const batch = () => [limitUpsert(db, limit), guard(db, guardRow(), all), bump(db, 1, NOW, closeCapOf(ago(4 * HOUR)))];
  await db.batch(batch());
  assert.deepEqual(db.rows('SELECT base_version, version_after FROM draft_actions'), [{ base_version: 20, version_after: 21 }]);
  const before = db.dump();
  await assert.rejects(db.batch(batch()), /UNIQUE constraint failed: draft_actions\.draft_id, draft_actions\.action_key/);
  assert.deepEqual(db.dump(), before, 'a repeated id changes nothing, the limiter count included');
});

test('lines: every line builder reads back true when it holds and false when it does not', async (t) => {
  fixed(t);
  const db = draftsDb();
  night(db);
  const host = await limitOf(ENV, 'host', '1', NOW);
  db.exec(`INSERT INTO draft_limits (window_start, key_hash, count) VALUES ('${host.window}', '${host.key}', ${PER_HOUR.host})`);
  const [weekAgo, tenMinutes] = [ago(7 * DAY), ago(10 * MINUTE)];
  const cases: [string, Line, boolean][] = [
    ['live', lines.live(AT), true],
    ['live, a day later', lines.live(later(DAY)), false],
    ['fixable while live', lines.fixable(AT, weekAgo), true],
    ['close due', lines.closeDue(AT), false],
    ['close due a day later', lines.closeDue(later(DAY)), true],
    ['freeze due', lines.freezeDue(weekAgo), false],
    ['whole', lines.whole(20), true],
    ['whole, an older version', lines.whole(19), false],
    ['host link', lines.host('1', false), true],
    ['host link with the host role', lines.host('1', true), true],
    ['co-host link with the host role', lines.host('2', true), false],
    ['a link of no draft', lines.host('9', false), false],
    ['clean hold', lines.hold('1', '1', true), true],
    ['hold of another player', lines.hold('1', '2', false), false],
    ['contested hold', lines.hold('3', '2', false), true],
    ['contested hold where a clean one is needed', lines.hold('3', '2', true), false],
    ['door code', lines.doorCode(CODE), true],
    ['an old door code', lines.doorCode('BCDFH'), false],
    ['door key', lines.doorKey(KEY), true],
    ['door open', lines.doorOpen(), true],
    ['flight status running or finished', lines.flightStatus('1', ['running', 'finished']), true],
    ['flight status open or staged', lines.flightStatus('1', ['open', 'staged']), false],
    ['flight 2 staged', lines.flightStatus('2', ['staged']), true],
    ['cap above the count', lines.cap(6), true],
    ['cap at the count', lines.cap(5), false],
    ['flood', lines.flood(tenMinutes), true],
    ['unseated', lines.unseated(['5']), true],
    ['seated', lines.unseated(['5', '1']), false],
    ['players exist', lines.playersExist(['1', '5']), true],
    ['a player of no draft', lines.playersExist(['1', '99']), false],
    ['unlocked', lines.unlocked('1'), true],
    ['locked', lines.unlocked('5'), false],
    ['hold room', lines.holdRoom('2'), true],
    ['link room', lines.linkRoom(), true],
    ['Cube room', lines.cubeRoom(), true],
    ['Cubes exist', lines.cubesExist(['1', '3']), true],
    ['a Cube of no draft', lines.cubesExist(['1', '9']), false],
    ['Cube free', lines.cubeFree('3'), true],
    ['Cube at a pod', lines.cubeFree('1'), false],
    ['Cube free in a flight', lines.cubeFreeInFlight('2', '1'), true],
    ['Cube at a pod of the flight', lines.cubeFreeInFlight('1', '2'), false],
    // Flight 1's pods are stamped 15 and 16; flight 2 has none.
    ['flight pods, none past seen', lines.flightPods('1', 16), true],
    ['flight pods, one past seen', lines.flightPods('1', 15), false],
    ['flight pods of a flight with no pods', lines.flightPods('2', 1), true],
    ['no pods', lines.noPods(), false],
    ['flight 2 unstarted', lines.flightUnstarted('2'), true],
    ['flight 1 started', lines.flightUnstarted('1'), false],
    ['entry exists', lines.entryExists('1', '1'), true],
    ['no entry', lines.entryExists('1', '5'), false],
    // The guard reads the count after its own upsert, so a count at the limit still holds when read alone.
    ['limit at its count, read alone', lines.limit(host), true],
    ['player stamp as loaded', comparedLine({ scope: 'player', playerId: '1' }, 5), true],
    ['overrides stamp as loaded', comparedLine({ scope: 'overrides', flightId: '1' }, 3), true],
    ['flight stamp moved', comparedLine({ scope: 'flight', flightId: '1' }, 9), false],
    ['draft stamp as loaded', comparedLine({ scope: 'draft' }, 4), true],
    ['timer as loaded', comparedLine({ scope: 'timer', podId: '1' }, { round: 1, state: 'running', endsAt: later(30 * MINUTE), remainingMs: 3000000 }), true],
    ['a missing row loaded missing', comparedLine({ scope: 'entry', flightId: '1', playerId: '5' }, null), true],
  ];
  for (const [name, line, expected] of cases) {
    const [answer] = await db.batch([lineRead(db, 1, line)]);
    assert.equal(answer.results[0]?.ok, expected ? 1 : 0, name);
  }
  // Two more holds give Bay four live ones, which fills the hold room; one write past the limit breaks the limit line;
  // the line for another draft is false.
  db.exec(`INSERT INTO draft_holds (draft_id, player_id, device_hash, created_at, seen_at) VALUES (1, 2, 'x1', '${AT}', '${AT}'), (1, 2, 'x2', '${AT}', '${AT}')`);
  db.exec('UPDATE draft_limits SET count = count + 1');
  const [room, over, elsewhere] = await db.batch([lineRead(db, 1, lines.holdRoom('2')), lineRead(db, 1, lines.limit(host)), lineRead(db, 2, lines.live(AT))]);
  assert.equal(room.results[0]?.ok, 0, 'hold room with 4 live holds');
  assert.equal(over.results[0]?.ok, 0, 'a count past the limit');
  assert.equal(elsewhere.results[0]?.ok, 0, 'a line for a draft that is not there');
  // Flight unstarted counts paired rounds, not status (decision 49): a pod finished before its round 1 paired none,
  // and a pod finished after pairing one still counts.
  db.exec(`UPDATE draft_pods SET status = 'finished', state = '{"rounds":[]}' WHERE id = 1`);
  const [unpaired] = await db.batch([lineRead(db, 1, lines.flightUnstarted('1'))]);
  assert.equal(unpaired.results[0]?.ok, 1, 'a flight whose pods paired no round, one of them finished');
  db.exec(`UPDATE draft_pods SET state = '{"rounds":[1]}' WHERE id = 1`);
  const [paired] = await db.batch([lineRead(db, 1, lines.flightUnstarted('1'))]);
  assert.equal(paired.results[0]?.ok, 0, 'a flight whose finished pod paired a round');
});

// ---------- repeats ----------

test('repeat: the same action id with the same body is repeated, with another body id-reused, and nothing is written again', async (t) => {
  fixed(t);
  const db = draftsDb();
  night(db);
  landed(await runWrite(context(db, ASH), act({ kind: 'rename', mode: 'fresh' }), () => rename(db, '1', 'Ash L')));
  const before = db.dump();
  const decide = counted(() => rename(db, '1', 'Ash M'));
  const again = landed(await runWrite(context(db, ASH), act({ kind: 'rename', mode: 'fresh' }), decide));
  assert.deepEqual([again.repeated, again.wrote, again.version, again.loaded.draft.version], [true, false, 21, 21]);
  const reused = await runWrite(context(db, ASH), act({ kind: 'rename', mode: 'fresh', bodyHash: 'c'.repeat(64) }), decide);
  assert.deepEqual(reused, { error: 'id-reused' });
  assert.deepEqual(decide.calls, [], 'neither one decides');
  assert.deepEqual(db.dump(), before, 'nothing written again');

  // A network retry of the same write that lands between this request's load and its batch is found by the read-back.
  const raced = withRival(db, LOAD, () =>
    rivalWrite(
      db,
      `INSERT INTO draft_actions (draft_id, action_key, kind, actor, base_version, version_after, body_hash, detail, created_at)
       VALUES (1, '${aid(2)}', 'rename', 'player', 21, 22, '${BODY}', '{}', '${AT}')`,
    ),
  );
  const retried = landed(await runWrite(context(raced, ASH), act({ kind: 'rename', mode: 'fresh', actionId: aid(2) }), () => rename(raced, '1', 'Ash N')));
  assert.deepEqual([retried.repeated, retried.version, raced.rival.ran], [true, 22, 1]);
  assert.deepEqual(db.rows("SELECT handle FROM draft_players WHERE id = 1"), [{ handle: 'Ash L' }]);
});

// ---------- the bump and the lifetime ----------

test('bump: adds exactly 1 and moves closes_at to 12 hours ahead when it is under 11, never past 72 hours after creation', async (t) => {
  fixed(t);
  const db = draftsDb();
  night(db);
  const run = async (createdAgo: number, closesIn: number, status = 'live') => {
    db.exec(`UPDATE drafts SET created_at = '${ago(createdAgo)}', closes_at = '${later(closesIn)}', status = '${status}', version = 20 WHERE id = 1`);
    const [answer] = await db.batch([bump(db, 1, NOW, closeCapOf(ago(createdAgo)))]);
    const [row] = db.rows('SELECT version, closes_at FROM drafts WHERE id = 1');
    return { version: answer.results[0]?.version, stored: row.version, closesAt: row.closes_at };
  };
  const fixedCases: [string, number, number, string][] = [
    ['under 11 hours: 12 hours ahead', 4 * HOUR, 10 * HOUR, later(12 * HOUR)],
    ['just over 11 hours: the hour of slack keeps it', 4 * HOUR, 11 * HOUR + MINUTE, later(11 * HOUR + MINUTE)],
    ['exactly 11 hours: kept', 4 * HOUR, 11 * HOUR, later(11 * HOUR)],
    ['65 hours old: capped at 72 hours after creation', 65 * HOUR, 5 * HOUR, later(7 * HOUR)],
    ['71 and a half hours old: capped', 71 * HOUR + 30 * MINUTE, 20 * MINUTE, later(30 * MINUTE)],
  ];
  for (const [name, createdAgo, closesIn, expected] of fixedCases) {
    assert.deepEqual(await run(createdAgo, closesIn), { version: 21, stored: 21, closesAt: expected }, name);
  }
  assert.deepEqual(await run(4 * HOUR, 2 * HOUR, 'closed'), { version: 21, stored: 21, closesAt: later(2 * HOUR) }, 'a closed draft keeps its closes_at');

  for (let seed = 1; seed <= 150; seed += 1) {
    const r = seeded(seed);
    const createdAgo = r.int(0, 72 * 60 - 1) * MINUTE;
    const room = 72 * HOUR - createdAgo;
    const closesIn = r.int(1, Math.min(room, 30 * HOUR) / MINUTE) * MINUTE;
    const expected = closesIn < 11 * HOUR ? later(Math.min(12 * HOUR, room)) : later(closesIn);
    const got = await run(createdAgo, closesIn);
    assert.deepEqual(got, { version: 21, stored: 21, closesAt: expected }, `seed ${seed}: created ${createdAgo / MINUTE} minutes ago, closing in ${closesIn / MINUTE}`);
    assert.ok(String(got.closesAt) <= new Date(Date.parse(ago(createdAgo)) + 72 * HOUR).toISOString(), `seed ${seed}: never past 72 hours`);
  }
  assert.equal(closeCapOf('not a date'), null, 'an unreadable created_at gives no cap, so nothing slides');
});

test('lifetime: a POST past closes_at closes the draft as a system action and answers closed; a fix-window action goes ahead', async (t) => {
  fixed(t);
  const expired = () => {
    const db = draftsDb();
    night(db);
    db.exec(`UPDATE drafts SET closes_at = '${ago(MINUTE)}' WHERE id = 1`);
    return db;
  };

  const db = expired();
  const decide = counted(() => rename(db, '1', 'Ash L'));
  assert.deepEqual(await runWrite(context(db, ASH), act({ kind: 'rename', mode: 'fresh' }), decide), { error: 'closed' });
  assert.deepEqual(decide.calls, []);
  assert.deepEqual(db.rows('SELECT status, closed_at, closes_at, version FROM drafts'), [{ status: 'closed', closed_at: AT, closes_at: ago(MINUTE), version: 21 }]);
  assert.deepEqual(db.rows('SELECT action_key, actor, kind, base_version, version_after FROM draft_actions'), [
    { action_key: 'system-close-1', actor: 'system', kind: 'close', base_version: 20, version_after: 21 },
  ]);
  assert.deepEqual(db.rows('SELECT handle FROM draft_players WHERE id = 1'), [{ handle: 'Ash' }]);

  // set-result in the fix window: the close comes first, then the host's write, on the pod stamp the close left alone.
  const fix = expired();
  const result = landed(await runWrite(context(fix, HOST), podAction({ fixWindow: true }), () => podPlan(fix, '1', '{"rounds":[1,2]}')));
  assert.equal(result.version, 22);
  assert.deepEqual(fix.rows('SELECT action_key, base_version, version_after FROM draft_actions ORDER BY id'), [
    { action_key: 'system-close-1', base_version: 20, version_after: 21 },
    { action_key: aid(1), base_version: 20, version_after: 22 },
  ]);
  assert.deepEqual(fix.rows('SELECT status, closes_at FROM drafts'), [{ status: 'closed', closes_at: ago(MINUTE) }], 'no slide on a closed draft');

  // Closed 6 days ago: fixes land, other writes are closed. Closed 8 days ago: everything is closed.
  for (const [days, fixOutcome] of [
    [6, 'landed'],
    [8, 'closed'],
  ] as const) {
    const closed = draftsDb();
    night(closed);
    closed.exec(`UPDATE drafts SET status = 'closed', closed_at = '${ago(days * DAY)}', door_code = NULL, door_key = NULL WHERE id = 1`);
    const before = closed.dump();
    const other: Outcome = await runWrite(context(closed, HOST), podAction(), () => podPlan(closed, '1', '{}'));
    assert.equal(outcome(other), 'closed', `${days} days: a write outside the fix window`);
    assert.deepEqual(closed.dump(), before, `${days} days: nothing written`);
    const fix: Outcome = await runWrite(context(closed, HOST), podAction({ actionId: aid(2), fixWindow: true }), () => podPlan(closed, '1', '{}'));
    assert.equal(outcome(fix), fixOutcome, `${days} days: a fix`);
  }
});

// ---------- answering early ----------

test('early: the marker, the draft, the actor and seen are checked before any decision, and refusals write nothing', async (t) => {
  fixed(t);
  type Case = { name: string; expect: string; marker?: string | null; setup?: (db: DraftsTestDb) => void; actor?: Actor; action?: Partial<WriteAction>; slug?: string };
  const cases: Case[] = [
    { name: 'no marker', expect: 'not-set-up', marker: null },
    { name: 'a production marker on a preview', expect: 'preview', marker: 'production' },
    { name: 'an unknown slug', expect: 'gone', slug: 'ZZZZZZZZZZ' },
    { name: 'a closed draft', expect: 'closed', setup: (db) => db.exec(`UPDATE drafts SET status = 'closed', closed_at = '${ago(HOUR)}'`) },
    { name: 'a frozen draft, even for a fix', expect: 'closed', setup: (db) => db.exec(`UPDATE drafts SET status = 'frozen', closed_at = '${ago(HOUR)}'`), action: { fixWindow: true } },
    { name: 'a browser with no hold here', expect: 'not-joined', actor: { as: 'hold', deviceHash: DEVICE_NEW, clean: false } },
    { name: 'a released hold', expect: 'not-joined', setup: (db) => db.exec(`UPDATE draft_holds SET released_at = '${ago(MINUTE)}' WHERE id = 1`), actor: ASH },
    { name: 'a contested hold where a clean one is needed', expect: 'ask-host', actor: SECOND },
    { name: 'an unknown link', expect: 'host', actor: { as: 'host', tokenHash: '00'.repeat(32), hostRole: false } },
    { name: 'a revoked link', expect: 'host', setup: (db) => db.exec(`UPDATE draft_hosts SET revoked_at = '${ago(MINUTE)}' WHERE id = 2`), actor: COHOST },
    { name: 'a co-host where the host role is needed', expect: 'host-role', actor: { as: 'host', tokenHash: COHOST_HASH, hostRole: true } },
    { name: 'seen above the version', expect: 'bad', action: { seen: 21 } },
    { name: 'a newer stamp than seen', expect: 'stale', action: { seen: 14 } },
    { name: 'whole, an older version', expect: 'stale', action: { mode: 'whole', seen: 19, compare: [] } },
    { name: 'a system- action id', expect: 'bad', action: { actionId: 'system-close-0001' } },
    { name: 'a short action id', expect: 'bad', action: { actionId: 'short' } },
    { name: 'no body hash', expect: 'bad', action: { bodyHash: '' } },
    { name: 'seen mode without seen', expect: 'bad', action: { seen: undefined } },
    { name: 'a compared id that is not an id', expect: 'bad', action: { compare: [{ scope: 'pod', podId: '01' }] } },
    { name: 'a read set longer than 8', expect: 'bad', action: { compare: Array.from({ length: 9 }, () => ({ scope: 'pod' as const, podId: '1' })) } },
    { name: 'a contested hold for a write that allows it', expect: 'landed', actor: { as: 'hold', deviceHash: DEVICE_SECOND, clean: false } },
    { name: 'a co-host for a table action', expect: 'landed', actor: COHOST },
  ];
  for (const c of cases) {
    const db = draftsDb({ marker: c.marker === undefined ? 'preview' : c.marker });
    night(db);
    c.setup?.(db);
    const before = db.dump();
    const decide = counted(() => podPlan(db, '1', '{"rounds":[1,2]}'));
    const result: Outcome = await runWrite(context(db, c.actor ?? HOST, c.slug ? { slug: c.slug } : {}), podAction(c.action), decide);
    assert.equal(outcome(result), c.expect, c.name);
    if (c.expect === 'landed') continue;
    assert.deepEqual(decide.calls, [], `${c.name}: no decision`);
    assert.deepEqual(db.dump(), before, `${c.name}: nothing written`);
  }

  // Tables missing (DRAFTS_DB bound before the migration): not-set-up, on the console only.
  const quiet = t.mock.method(console, 'error', () => {});
  const empty = draftsDb({ empty: true });
  assert.deepEqual(await runWrite(context(empty, HOST), podAction(), () => ({ nothing: true })), { error: 'not-set-up' });
  assert.equal(logLines(quiet).length, 1);
});

// ---------- modes ----------

test('modes: seen refuses a newer stamp before the batch and a moved one after it; a change elsewhere is not stale', async (t) => {
  fixed(t);
  const db = metered(draftsDb());
  night(db);
  db.meter.reset();
  const before = db.dump();
  const decide = counted(() => podPlan(db, '1', '{}'));
  assert.deepEqual(await runWrite(context(db, HOST), podAction({ seen: 14 }), decide), { error: 'stale' });
  assert.deepEqual([db.meter.queries, decide.calls.length], [1, 0], 'one load, no decision, no batch');
  assert.deepEqual(db.dump(), before);

  // A report lands on pod 1 between the load and the batch: stale, with no second try.
  const raced = withRival(db, LOAD, () => rivalWrite(db, 'UPDATE draft_pods SET changed_version = (SELECT version FROM drafts WHERE id = 1) WHERE id = 1'));
  const once = counted(() => podPlan(raced, '1', '{"rounds":[1,2]}'));
  assert.deepEqual(await runWrite(context(raced, HOST), podAction(), once), { error: 'stale' });
  assert.deepEqual(once.calls, [1]);
  assert.deepEqual(db.rows('SELECT state, changed_version FROM draft_pods WHERE id = 1'), [{ state: '{"rounds":[1]}', changed_version: 21 }], "only the rival's change");
  assert.equal(db.rows('SELECT COUNT(*) AS n FROM draft_actions')[0].n, 0);

  // A change to pod 2 does not make a decision on pod 1 stale.
  const elsewhere = withRival(db, LOAD, () => rivalWrite(db, 'UPDATE draft_pods SET changed_version = (SELECT version FROM drafts WHERE id = 1) WHERE id = 2'));
  const result = landed(await runWrite(context(elsewhere, HOST), podAction({ seen: 21, actionId: aid(2) }), () => podPlan(elsewhere, '1', '{"rounds":[1,2]}')));
  assert.equal(result.version, 23);
});

test('modes: whole compares the draft version, before the batch and inside it', async (t) => {
  fixed(t);
  const hostRole: Actor = { as: 'host', tokenHash: HOST_HASH, hostRole: true };
  const close = (over: Partial<WriteAction> = {}) => act({ kind: 'close', mode: 'whole', seen: 20, ...over });

  const db = draftsDb();
  night(db);
  const raced = withRival(db, LOAD, () => rivalWrite(db, "UPDATE draft_players SET handle = 'Bay L' WHERE id = 2"));
  assert.deepEqual(await runWrite(context(raced, hostRole), close(), () => closePlan(raced, 1, NOW)), { error: 'stale' }, 'any write between the load and the batch');
  assert.deepEqual(db.rows('SELECT status, version FROM drafts'), [{ status: 'live', version: 21 }]);
  assert.deepEqual(await runWrite(context(db, hostRole), close({ actionId: aid(2) }), () => closePlan(db, 1, NOW)), { error: 'stale' }, 'seen 20 against version 21');
  const result = landed(await runWrite(context(db, hostRole), close({ actionId: aid(3), seen: 21 }), () => closePlan(db, 1, NOW)));
  assert.equal(result.version, 22);
  assert.deepEqual(db.rows('SELECT status, closed_at, closes_at FROM drafts'), [{ status: 'closed', closed_at: AT, closes_at: later(20 * HOUR) }], 'a close never slides closes_at');
});

test('modes: fresh loads and decides again once, then a player gets busy and a host stale; timer compares only the timer', async (t) => {
  fixed(t);
  const compare = [{ scope: 'player', playerId: '1' }] as const;
  const lock = (db: DraftsTestDb) => () => rivalWrite(db, 'UPDATE draft_players SET locked = 0, changed_version = (SELECT version FROM drafts WHERE id = 1) WHERE id = 1');

  // One rival: the second try decides from the read-back and lands, keeping the rival's write.
  const one = metered(draftsDb());
  night(one);
  one.meter.reset();
  const onceRaced = withRival(one, LOAD, lock(one));
  const decide = counted(() => rename(onceRaced, '1', 'Ash L'));
  const result = landed(await runWrite(context(onceRaced, ASH), act({ kind: 'rename', mode: 'fresh', compare }), decide));
  assert.deepEqual(decide.calls, [1, 2]);
  assert.deepEqual([result.version, result.loaded.attempt, result.loaded.compared], [22, 2, [21]]);
  assert.deepEqual(one.rows('SELECT handle, changed_version FROM draft_players WHERE id = 1'), [{ handle: 'Ash L', changed_version: 22 }]);
  assert.equal(one.meter.queries, 4, 'load, batch, read-back, batch');

  // A rival before each try: a player gets busy with retryAfterMs, a host stale.
  for (const [actor, expected] of [
    [ASH, { error: 'busy', retryAfterMs: POLL.busyRetryMs }],
    [HOST, { error: 'stale' }],
  ] as const) {
    const db = draftsDb();
    night(db);
    const raced = withRival(db, LOAD, lock(db), 2);
    const tries = counted(() => rename(raced, '1', 'Ash L'));
    const action = act({ kind: actor.as === 'host' ? 'add-player' : 'rename', mode: 'fresh', compare, seen: actor.as === 'host' ? 20 : undefined });
    assert.deepEqual(await runWrite(context(raced, actor), action, tries), expected, actor.as);
    assert.deepEqual(tries.calls, [1, 2], `${actor.as}: two tries in all`);
    assert.deepEqual(db.rows('SELECT handle FROM draft_players WHERE id = 1'), [{ handle: 'Ash' }], `${actor.as}: nothing of this write landed`);
  }

  // Timer mode: another host's pause in between gives 409 timer; a report on the same pod does not stop it.
  const timer = (over: Partial<WriteAction>) => act({ kind: 'timer', mode: 'timer', seen: 20, compare: [{ scope: 'timer', podId: '1' }], ...over });
  const pause = (db: DraftsD1): Plan => ({
    statements: [db.prepare("UPDATE draft_pods SET timer_state = 'paused', remaining_ms = 1800000, ends_at = NULL WHERE id = ?2 AND draft_id = ?1").bind(1, 1)],
    row: { podId: '1' },
  });
  const db = draftsDb();
  night(db);
  const paused = withRival(db, LOAD, () => rivalWrite(db, "UPDATE draft_pods SET timer_state = 'paused', remaining_ms = 1700000, ends_at = NULL WHERE id = 1"));
  assert.deepEqual(await runWrite(context(paused, HOST), timer({}), () => pause(paused)), { error: 'timer' });
  assert.deepEqual(db.rows('SELECT timer_state, remaining_ms FROM draft_pods WHERE id = 1'), [{ timer_state: 'paused', remaining_ms: 1700000 }], "only the rival's pause");
  const db2 = draftsDb();
  night(db2);
  const report = withRival(db2, LOAD, () => rivalWrite(db2, "UPDATE draft_pods SET state = '{\"rounds\":[1,1]}', changed_version = (SELECT version FROM drafts WHERE id = 1) WHERE id = 1"));
  landed(await runWrite(context(report, HOST), timer({}), () => pause(report)), 'a pause with a report in between');
  assert.deepEqual(db2.rows('SELECT state, timer_state, changed_version FROM draft_pods WHERE id = 1'), [{ state: '{"rounds":[1,1]}', timer_state: 'paused', changed_version: 21 }]);
});

// ---------- classify ----------

/** The rival writes of the classify order test, one per step, each landing between the load and the batch. */
const CAUSES = ['repeat', 'marker', 'closed', 'revoked', 'limit', 'stamp', 'check', 'unique', 'conflict'] as const;
type Cause = (typeof CAUSES)[number];
const ORDER_ID = aid(77);
/** The limit's rival (the host's count for draft 1 at its limit) needs the row's hashed key, so classifyRun adds it. */
const RIVAL: Record<Exclude<Cause, 'limit'>, string> = {
  repeat: `INSERT INTO draft_actions (draft_id, action_key, kind, actor, host_id, pod_id, base_version, version_after, body_hash, detail, created_at)
           VALUES (1, '${ORDER_ID}', 'set-result', 'host', 1, 1, 20, (SELECT version FROM drafts WHERE id = 1), '${BODY}', '{}', '${AT}')`,
  marker: "UPDATE draft_meta SET value = 'production' WHERE name = 'environment'",
  closed: `UPDATE drafts SET status = 'closed', closed_at = '${AT}' WHERE id = 1`,
  revoked: `UPDATE draft_hosts SET revoked_at = '${AT}' WHERE id = 1`,
  stamp: 'UPDATE draft_pods SET changed_version = (SELECT version FROM drafts WHERE id = 1) WHERE id = 1',
  check: `INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (1, 'Ann', 'ann', 21, '${AT}', '${AT}')`,
  unique: `INSERT INTO draft_cubes (draft_id, cube_id, cube_name, cube_owner, created_at) VALUES (1, 5, 'Thicket', 'Ada', '${AT}')`,
  // The plan's own statement breaks a foreign key, and nothing else explains the failure.
  conflict: '',
};
const EXPECT: Record<Cause, string> = {
  repeat: 'repeated',
  marker: 'preview',
  closed: 'closed',
  revoked: 'host',
  limit: 'slow',
  stamp: 'stale',
  check: 'full',
  unique: 'cube-twice',
  conflict: 'conflict',
};

async function classifyRun(causes: ReadonlySet<Cause>) {
  const db = draftsDb();
  night(db);
  const host = await limitOf(ENV, 'host', hostSubject(1, true), NOW);
  const rivals: Record<Cause, string> = {
    ...RIVAL,
    limit: `INSERT INTO draft_limits (window_start, key_hash, count) VALUES ('${host.window}', '${host.key}', ${PER_HOUR.host})`,
  };
  const raced = withRival(db, LOAD, () => {
    for (const cause of CAUSES) if (causes.has(cause) && rivals[cause]) rivalWrite(db, rivals[cause]);
  });
  const result = await runWrite(context(raced, HOST, { secrets: [CODE] }), podAction({ actionId: ORDER_ID }), () => ({
    statements: [
      raced.prepare('UPDATE draft_pods SET state = ?3 WHERE id = ?2 AND draft_id = ?1').bind(1, 1, '{"rounds":[1,2]}'),
      raced.prepare("INSERT INTO draft_cubes (draft_id, cube_id, cube_name, cube_owner, created_at) VALUES (?1, ?2, 'Thicket', 'Ada', ?3)").bind(1, 5, AT),
      ...(causes.has('conflict')
        ? [raced.prepare('INSERT INTO draft_entries (draft_id, flight_id, player_id, changed_version, created_at, updated_at) VALUES (?1, 1, 99, 1, ?2, ?2)').bind(1, AT)]
        : []),
    ],
    stamps: [{ scope: 'pod', podId: '1' }],
    checks: [check(lines.cap(6), { error: 'full' })],
    uniques: [{ read: raced.prepare('SELECT id FROM draft_cubes WHERE draft_id = ?1 AND cube_id = ?2').bind(1, 5), found: () => ({ error: 'cube-twice' }) }],
  }));
  return { db, result, ran: raced.rival.ran };
}

test('classify: a failed batch is explained by steps 1 to 8 in order, whatever else went wrong with it', async (t) => {
  fixed(t);
  t.mock.method(console, 'error', () => {});
  const sets: { label: string; causes: Set<Cause> }[] = [{ label: 'none', causes: new Set() }];
  for (const cause of CAUSES) sets.push({ label: cause, causes: new Set([cause]) });
  for (let seed = 1; seed <= 40; seed += 1) {
    const r = seeded(seed);
    sets.push({ label: `seed ${seed}`, causes: new Set(CAUSES.filter(() => r.next() < 0.35)) });
  }
  for (const { label, causes } of sets) {
    const named = `${label} (${[...causes].join(', ') || 'no rival write'})`;
    const { db, result, ran } = await classifyRun(causes);
    const first = CAUSES.find((cause) => causes.has(cause));
    assert.equal(outcome(result), first ? EXPECT[first] : 'landed', named);
    assert.equal(ran, 1, `${named}: the rival ran`);
    const errors = db.rows('SELECT route, code, draft_id FROM draft_errors');
    assert.deepEqual(errors, first === 'conflict' ? [{ route: ROUTE, code: 'thrown', draft_id: 1 }] : [], `${named}: only an unexplained conflict is logged`);
    if (!first) continue;
    // Nothing of this write landed: only the rival's rows are there.
    assert.deepEqual(db.rows('SELECT state FROM draft_pods WHERE id = 1'), [{ state: '{"rounds":[1]}' }], `${named}: pod state`);
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM draft_cubes WHERE cube_id = 5')[0].n, causes.has('unique') ? 1 : 0, `${named}: Cubes`);
    assert.deepEqual(db.rows('SELECT action_key FROM draft_actions'), causes.has('repeat') ? [{ action_key: ORDER_ID }] : [], `${named}: action rows`);
    assert.deepEqual(db.rows('SELECT count FROM draft_limits'), causes.has('limit') ? [{ count: PER_HOUR.host }] : [], `${named}: this write is not counted`);
    if (first === 'repeat') assert.equal(!('error' in result) && result.version, 21, `${named}: the landed write's version`);
    if (first === 'limit') assert.deepEqual(result, { error: 'slow', retryAfterMs: 40 * MINUTE }, named);
  }
});

test('classify: the hold, the limit and unique clashes', async (t) => {
  fixed(t);
  // The hold is released between the load and the batch: not-joined, not busy.
  const db = draftsDb();
  night(db);
  const released = withRival(db, LOAD, () => rivalWrite(db, `UPDATE draft_holds SET released_at = '${AT}', released_by = 'host' WHERE id = 1`));
  assert.deepEqual(await runWrite(context(released, ASH), act({ kind: 'rename', mode: 'fresh' }), () => rename(released, '1', 'Ash L')), { error: 'not-joined' });

  // The limit: the 240th player write in the hour lands, the next is 429 slow, and the refused one is not counted.
  const limited = draftsDb();
  night(limited);
  const player = await limitOf(ENV, 'player', '1', NOW);
  limited.exec(`INSERT INTO draft_limits (window_start, key_hash, count) VALUES ('${player.window}', '${player.key}', ${PER_HOUR.player - 1})`);
  landed(await runWrite(context(limited, ASH), act({ kind: 'rename', mode: 'fresh' }), () => rename(limited, '1', 'Ash L')), 'the 240th');
  assert.deepEqual(await runWrite(context(limited, ASH), act({ kind: 'rename', mode: 'fresh', actionId: aid(2) }), () => rename(limited, '1', 'Ash M')), {
    error: 'slow',
    retryAfterMs: 40 * MINUTE,
  });
  assert.deepEqual(limited.rows('SELECT count FROM draft_limits'), [{ count: PER_HOUR.player }]);
  assert.deepEqual(limited.rows('SELECT handle FROM draft_players WHERE id = 1'), [{ handle: 'Ash L' }]);

  // A door code clash is tried again with fresh values: the second draw lands.
  const clash = draftsDb();
  night(clash);
  clash.exec(`INSERT INTO drafts (id, slug, title, door_code, closes_at, created_at, updated_at) VALUES (2, 'ZZZZZZZZZZ', 'Cube draft', 'CCCCC', '${later(DAY)}', '${AT}', '${AT}')`);
  const draws = ['CCCCC', 'DDDDD'];
  const rotate = counted((loaded) => ({
    statements: [clash.prepare('UPDATE drafts SET door_code = ?2 WHERE id = ?1').bind(1, draws[loaded.attempt - 1] ?? 'CCCCC')],
    stamps: [{ scope: 'draft' }],
    uniques: [{ read: clash.prepare('SELECT id FROM drafts WHERE door_code = ?1 AND id <> ?2').bind(draws[loaded.attempt - 1] ?? 'CCCCC', 1), found: () => 'retry' as const }],
  }));
  landed(await runWrite(context(clash, HOST), act({ kind: 'door', mode: 'seen', seen: 20, compare: [{ scope: 'draft' }] }), rotate));
  assert.deepEqual(rotate.calls, [1, 2]);
  assert.deepEqual(clash.rows('SELECT door_code, changed_version FROM drafts WHERE id = 1'), [{ door_code: 'DDDDD', changed_version: 21 }]);

  // A clash every time: 5 more tries, then 503 unavailable, logged.
  const quiet = t.mock.method(console, 'error', () => {});
  const always = counted(() => ({
    statements: [clash.prepare('UPDATE drafts SET door_code = ?2 WHERE id = ?1').bind(1, 'CCCCC')],
    uniques: [{ read: clash.prepare('SELECT id FROM drafts WHERE door_code = ?1 AND id <> ?2').bind('CCCCC', 1), found: () => 'retry' as const }],
  }));
  assert.deepEqual(await runWrite(context(clash, HOST), act({ kind: 'door', mode: 'seen', seen: 21, actionId: aid(2) }), always), { error: 'unavailable' });
  assert.deepEqual(always.calls, [1, 2, 3, 4, 5, 6]);
  assert.equal(clash.rows('SELECT COUNT(*) AS n FROM draft_errors')[0].n, 1);
  assert.equal(logLines(quiet).length, 1);
});

test('classify: a write at its hourly count is 429 slow before its stamps are read: no second decision, never stale or busy', async (t) => {
  fixed(t);
  const slow = { error: 'slow', retryAfterMs: 40 * MINUTE };
  const atLimit = async (db: DraftsTestDb, scope: 'host' | 'player', count: number) => {
    const limit = await limitOf(ENV, scope, scope === 'host' ? hostSubject(1, true) : '1', NOW);
    db.exec(`INSERT INTO draft_limits (window_start, key_hash, count) VALUES ('${limit.window}', '${limit.key}', ${count})`);
  };

  // A host at 300 this hour decides in seen mode, and a report moves the pod stamp between the load and the batch.
  const db = metered(draftsDb());
  night(db);
  await atLimit(db, 'host', PER_HOUR.host);
  const raced = withRival(db, LOAD, () => rivalWrite(db, 'UPDATE draft_pods SET changed_version = (SELECT version FROM drafts WHERE id = 1) WHERE id = 1'));
  db.meter.reset();
  assert.deepEqual(await runWrite(context(raced, HOST), podAction(), () => podPlan(raced, '1', '{"rounds":[1,2]}')), slow, 'seen: slow, not stale');
  assert.equal(db.meter.queries, 3, 'seen: the load, the batch and the read-back');
  assert.deepEqual(db.rows('SELECT state FROM draft_pods WHERE id = 1'), [{ state: '{"rounds":[1]}' }]);
  assert.deepEqual(db.rows('SELECT count FROM draft_limits'), [{ count: PER_HOUR.host }], 'seen: the refused write is not counted');

  // A player at 240 decides in fresh mode, with the player stamp moved once, then twice: slow after one decision.
  for (const times of [1, 2]) {
    const player = metered(draftsDb());
    night(player);
    await atLimit(player, 'player', PER_HOUR.player);
    const moved = withRival(player, LOAD, () => rivalWrite(player, 'UPDATE draft_players SET changed_version = (SELECT version FROM drafts WHERE id = 1) WHERE id = 1'), times);
    const decide = counted(() => rename(moved, '1', 'Ash L'));
    player.meter.reset();
    const result: Outcome = await runWrite(context(moved, ASH), act({ kind: 'rename', mode: 'fresh', compare: [{ scope: 'player', playerId: '1' }] }), decide);
    assert.deepEqual(result, slow, `moved ${times}: slow, not busy`);
    assert.deepEqual([decide.calls, player.meter.queries], [[1], 3], `moved ${times}: one decision and one batch`);
    assert.deepEqual(player.rows('SELECT handle FROM draft_players WHERE id = 1'), [{ handle: 'Ash' }], `moved ${times}: nothing written`);
    assert.deepEqual(player.rows('SELECT count FROM draft_limits'), [{ count: PER_HOUR.player }], `moved ${times}: not counted`);
    assert.equal(player.rows('SELECT COUNT(*) AS n FROM draft_errors')[0].n, 0, `moved ${times}: not logged`);
  }
});

/**
 * set-pod-cube on pod 2 to Cube 3 (section 6, Pod actions): on the live draft the pod's seats get reason host-moved,
 * players 3 and 4 a priority and flight 1 lineup_by host; in the fix window only the Cube changes.
 */
function setPodCube(db: DraftsD1): Decide {
  return (loaded): Plan => {
    const live = loaded.draft.status === 'live';
    const statements = [db.prepare('UPDATE draft_pods SET draft_cube_id = 3 WHERE id = 2 AND draft_id = ?1').bind(1)];
    if (live) {
      statements.push(
        db.prepare(`UPDATE draft_seats SET rank = 0, avoided = 0, carry = 1, reason = '{"code":"host-moved"}' WHERE pod_id = 2 AND draft_id = ?1`).bind(1),
        db.prepare('UPDATE draft_players SET priority = 1 WHERE id IN (3, 4) AND draft_id = ?1').bind(1),
        db.prepare("UPDATE draft_flights SET lineup_by = 'host' WHERE id = 1 AND draft_id = ?1").bind(1),
      );
    }
    return {
      statements,
      checks: [check(lines.cubeFreeInFlight('1', '3'), { error: 'in-use' })],
      stamps: live ? [{ scope: 'pod', podId: '2' }, { scope: 'player', playerId: '3' }, { scope: 'player', playerId: '4' }] : [{ scope: 'pod', podId: '2' }],
      detail: { podId: '2', cubeId: '3' },
      row: { flightId: '1', podId: '2' },
    };
  };
}

test('classify: a fix decided on the live draft keeps the live line, so a close before its batch is 409 stale and writes nothing; sent again, it changes only the Cube', async (t) => {
  fixed(t);
  const hostRole: Actor = { as: 'host', tokenHash: HOST_HASH, hostRole: true };
  const fix = (over: Partial<WriteAction> = {}) => act({ kind: 'set-pod-cube', mode: 'seen', seen: 20, fixWindow: true, compare: [{ scope: 'pod', podId: '2' }], ...over });
  const closes: [string, (db: DraftsTestDb) => Promise<unknown>][] = [
    ['the host closes', (db) => runWrite(context(db, hostRole), act({ kind: 'close', mode: 'whole', seen: 20, actionId: aid(50) }), (loaded) => closePlan(db, loaded.draft.id, loaded.now))],
    // Clean-up a minute on, once the draft is due.
    ['clean-up closes', (db) => closeDraft(db, { id: 1, version: 20 }, new Date(NOW.getTime() + MINUTE), 'preview')],
  ];
  for (const [name, close] of closes) {
    const db = draftsDb();
    night(db);
    db.exec(`UPDATE drafts SET closes_at = '${later(30_000)}' WHERE id = 1`);
    let afterClose: Record<string, Record<string, unknown>[]> = {};
    const raced = withRival(db, LOAD, async () => {
      await close(db);
      afterClose = db.dump();
    });
    const decide = counted(setPodCube(raced));
    assert.deepEqual(await runWrite(context(raced, COHOST), fix(), decide), { error: 'stale' }, name);
    assert.deepEqual([decide.calls, raced.rival.ran], [[1], 1], `${name}: decided once, on the live draft`);
    assert.deepEqual(db.rows('SELECT kind, actor FROM draft_actions'), [{ kind: 'close', actor: name === 'the host closes' ? 'host' : 'system' }], `${name}: the close landed`);
    assert.deepEqual(db.dump(), afterClose, `${name}: nothing of the fix is written, and nothing is logged`);

    // The host sends it again from the closed snapshot: decided on the closed draft, it changes only the Cube.
    const again: WriteResult = landed(await runWrite(context(db, COHOST), fix({ actionId: aid(2), seen: 21 }), setPodCube(db)), `${name}: the fix sent again`);
    assert.equal(again.loaded.draft.status, 'closed');
    const { changed, added, deleted } = diff(afterClose, db.dump());
    assert.deepEqual(changed.filter((cell) => !/^(drafts|draft_limits)\./.test(cell)), ['draft_pods.changed_version', 'draft_pods.draft_cube_id'], `${name}: only the Cube and its pod stamp`);
    assert.deepEqual([added.draft_actions, deleted], [1, {}], `${name}: one action row`);
  }
});

test('classify: a Cube removed between the load and the batch fails the Cubes exist line, 409 stale, never a logged conflict', async (t) => {
  fixed(t);
  const quiet = t.mock.method(console, 'error', () => {});
  const fix = act({ kind: 'set-pod-cube', mode: 'seen', seen: 20, fixWindow: true, compare: [{ scope: 'pod', podId: '2' }] });
  // A host's `remove-cube` of Cube 3 lands first: the draft and flight stamps move, and the pod and its Cube do not.
  const removeCube = (db: DraftsTestDb) => rivalWrite(db, 'DELETE FROM draft_cubes WHERE id = 3; UPDATE draft_flights SET changed_version = (SELECT version FROM drafts WHERE id = 1) WHERE draft_id = 1');
  const run = async (withLine: boolean) => {
    const db = draftsDb();
    night(db);
    const raced = withRival(db, LOAD, () => removeCube(db));
    const decide: Decide = (loaded) => {
      const plan = setPodCube(raced)(loaded) as Plan;
      return withLine ? { ...plan, checks: [check(lines.cubesExist(['3']), { error: 'stale' }), ...(plan.checks ?? [])] } : plan;
    };
    const before = { pods: db.rows('SELECT id, draft_cube_id FROM draft_pods ORDER BY id'), seats: db.rows('SELECT reason FROM draft_seats ORDER BY player_id') };
    const result = await runWrite(context(raced, COHOST), fix, decide);
    assert.deepEqual(db.rows('SELECT id, draft_cube_id FROM draft_pods ORDER BY id'), before.pods, 'no pod changes its Cube');
    assert.deepEqual(db.rows('SELECT reason FROM draft_seats ORDER BY player_id'), before.seats, 'no seat changes');
    assert.equal(db.rows("SELECT COUNT(*) AS n FROM draft_actions WHERE kind = 'set-pod-cube'")[0].n, 0, 'no action row');
    return { result, logged: db.rows('SELECT COUNT(*) AS n FROM draft_errors')[0].n };
  };
  // Without the line the pod's foreign key fails the batch, and nothing explains it.
  assert.deepEqual(await run(false), { result: { error: 'conflict' }, logged: 1 });
  // With it, classify step 6 reads the line back false: stale, and nothing logged.
  quiet.mock.resetCalls();
  assert.deepEqual(await run(true), { result: { error: 'stale' }, logged: 0 });
  assert.deepEqual(logLines(quiet), []);
});

test('classify: a held line read back false is a moved compared value at step 5: fresh decides again from the read-back, then busy or stale; seen is 409 stale before step 6', async (t) => {
  fixed(t);
  // Flight 2's status, found through the load as a join finds flight 1's, so the read set cannot name it: held instead.
  const flightTwo = (db: DraftsD1) => ({ flight: db.prepare(`SELECT status FROM draft_flights WHERE number = 2 AND draft_id = ${DRAFT_BY_SLUG}`).bind(SLUG) });
  const statuses = ['running', 'finished'];
  const fire = (db: DraftsTestDb) => (n: number) => rivalWrite(db, `UPDATE draft_flights SET status = '${statuses[n - 1]}' WHERE id = 2`);
  const heldRename = (db: DraftsD1, extra: Plan['checks'] = []) =>
    counted((loaded) => {
      const status = String(loaded.rows.flight[0]?.status);
      return { ...rename(db, '1', `Ash ${status}`), checks: [...extra, heldLine(comparedLine({ scope: 'flight-status', flightId: '2' }, status))] };
    });

  // One rival: the second decision reads the fired status from the read-back and lands; nothing logged.
  const one = metered(draftsDb());
  night(one);
  one.meter.reset();
  const onceRaced = withRival(one, LOAD, fire(one));
  const decide = heldRename(onceRaced);
  const result = landed(await runWrite(context(onceRaced, ASH), act({ kind: 'rename', mode: 'fresh', load: flightTwo(onceRaced) }), decide));
  assert.deepEqual([decide.calls, result.version, one.meter.queries], [[1, 2], 22, 4]);
  assert.deepEqual(one.rows('SELECT handle FROM draft_players WHERE id = 1'), [{ handle: 'Ash running' }]);
  assert.equal(one.rows('SELECT COUNT(*) AS n FROM draft_errors')[0].n, 0);

  // A rival before each try: two decisions, then a player gets busy and a host stale.
  for (const [actor, expected] of [
    [ASH, { error: 'busy', retryAfterMs: POLL.busyRetryMs }],
    [HOST, { error: 'stale' }],
  ] as const) {
    const db = draftsDb();
    night(db);
    const raced = withRival(db, LOAD, fire(db), 2);
    const tries = heldRename(raced);
    const action = act({ kind: actor.as === 'host' ? 'add-player' : 'rename', mode: 'fresh', seen: actor.as === 'host' ? 20 : undefined, load: flightTwo(raced) });
    assert.deepEqual(await runWrite(context(raced, actor), action, tries), expected, actor.as);
    assert.deepEqual(tries.calls, [1, 2], `${actor.as}: two tries in all`);
    assert.deepEqual(db.rows('SELECT handle FROM draft_players WHERE id = 1'), [{ handle: 'Ash' }], `${actor.as}: nothing of this write landed`);
  }

  // Mode seen: 409 stale at step 5, decided once, though a cap line listed before it also fails (step 6, `full`).
  const db = draftsDb();
  night(db);
  const both = withRival(db, LOAD, () => {
    fire(db)(1);
    rivalWrite(db, RIVAL.check);
  });
  const once = heldRename(both, [check(lines.cap(6), { error: 'full' })]);
  assert.deepEqual(await runWrite(context(both, HOST), act({ kind: 'rename-player', mode: 'seen', seen: 20, load: flightTwo(both) }), once), { error: 'stale' });
  assert.deepEqual([once.calls, db.rows('SELECT handle FROM draft_players WHERE id = 1')], [[1], [{ handle: 'Ash' }]]);
  assert.equal(db.rows('SELECT COUNT(*) AS n FROM draft_errors')[0].n, 0);
});

test('errors: a thrown database error or a throwing decision is logged once with the draft id and answered unavailable', async (t) => {
  fixed(t);
  const quiet = t.mock.method(console, 'error', () => {});
  const db = draftsDb();
  night(db);
  const broken: Plan = { statements: [db.prepare('UPDATE draft_pods SET no_such_column = 1 WHERE id = ?2 AND draft_id = ?1').bind(1, 1)] };
  assert.deepEqual(await runWrite(context(db, HOST, { secrets: [CODE] }), podAction(), () => broken), { error: 'unavailable' });
  const throwing = () => {
    throw new Error(`the engine choked on door ${CODE}`);
  };
  assert.deepEqual(await runWrite(context(db, HOST, { secrets: [CODE] }), podAction({ actionId: aid(2) }), throwing), { error: 'unavailable' });
  const errors = db.rows('SELECT route, code, draft_id, detail FROM draft_errors ORDER BY id');
  assert.deepEqual(
    errors.map((row) => [row.route, row.code, row.draft_id]),
    [
      [ROUTE, 'thrown', 1],
      [ROUTE, 'thrown', 1],
    ],
  );
  assert.match(String(errors[0].detail), /no such column/);
  assert.equal(errors[1].detail, 'the engine choked on door [secret]');
  assert.equal(db.rows('SELECT version FROM drafts')[0].version, 20, 'nothing written');
  assert.equal(logLines(quiet).length, 2);
});

// ---------- nothing, rows, budget ----------

test('nothing: a decision that changes nothing writes nothing, keeps the version and passes its notices on', async (t) => {
  fixed(t);
  const db = metered(draftsDb());
  night(db);
  const before = db.dump();
  db.meter.reset();
  const result = landed(await runWrite(context(db, ASH), act({ kind: 'report', mode: 'fresh' }), () => ({ nothing: true, notices: [{ kind: 'same-report' }], data: 'kept' })));
  assert.deepEqual([result.wrote, result.repeated, result.version, result.notices, result.data, result.results], [false, false, 20, [{ kind: 'same-report' }], 'kept', []]);
  assert.deepEqual(db.dump(), before, 'no action row, no stamp, no seen_at, no limiter count');
  assert.equal(db.meter.queries, 1, 'the load only');
});

test('stamps: each scope a plan names takes the new version, and a stale input stamp marks only a staged proposal stale', async (t) => {
  fixed(t);
  const db = draftsDb();
  night(db);
  db.exec("UPDATE draft_flights SET proposal_stale = 0 WHERE id = 2");
  const before = db.dump();
  landed(
    await runWrite(context(db, HOST), act({ kind: 'set-flight', mode: 'seen', seen: 20 }), () => ({
      statements: [],
      stamps: [
        { scope: 'draft' },
        { scope: 'player', playerId: '3' },
        { scope: 'flight', flightId: '1', stale: true },
        { scope: 'flight', flightId: '2', stale: true },
        { scope: 'proposal', flightId: '1' },
        { scope: 'overrides', flightId: '2' },
        { scope: 'entry', flightId: '1', playerId: '3' },
        { scope: 'pod', podId: '2' },
      ],
    })),
  );
  assert.deepEqual(diff(before, db.dump()).changed, [
    'draft_entries.changed_version',
    'draft_flights.changed_version',
    'draft_flights.overrides_version',
    'draft_flights.proposal_stale',
    'draft_flights.proposal_version',
    'draft_players.changed_version',
    'draft_pods.changed_version',
    'drafts.changed_version',
    'drafts.updated_at',
    'drafts.version',
  ]);
  assert.deepEqual(db.rows('SELECT changed_version FROM drafts'), [{ changed_version: 21 }]);
  assert.deepEqual(db.rows('SELECT id, changed_version FROM draft_players WHERE changed_version = 21'), [{ id: 3, changed_version: 21 }]);
  assert.deepEqual(db.rows('SELECT id, changed_version, proposal_version, overrides_version, proposal_stale FROM draft_flights ORDER BY id'), [
    { id: 1, changed_version: 21, proposal_version: 21, overrides_version: 3, proposal_stale: 0 },
    { id: 2, changed_version: 21, proposal_version: 12, overrides_version: 21, proposal_stale: 1 },
  ]);
  assert.deepEqual(db.rows('SELECT flight_id, player_id FROM draft_entries WHERE changed_version = 21'), [{ flight_id: 1, player_id: 3 }]);
  assert.deepEqual(db.rows('SELECT id, changed_version FROM draft_pods ORDER BY id'), [
    { id: 1, changed_version: 15 },
    { id: 2, changed_version: 21 },
  ]);
});

test('rows: the action row names the acting hold or link, new ids go into its detail, and a hold write marks the hold seen', async (t) => {
  fixed(t);
  const db = draftsDb();
  night(db);
  const join = await limitOf(ENV, 'join', 'v4:203.0.113.7', NOW);
  const device: Actor = { as: 'device', deviceHash: DEVICE_NEW, limit: join };
  const result = landed(
    await runWrite(context(db, device), act({ kind: 'join', mode: 'fresh', compare: [{ scope: 'flight-status', flightId: '1' }] }), (loaded) => {
      assert.equal(loaded.hold, null, 'this browser holds nobody here');
      assert.deepEqual(loaded.compared, ['running']);
      return {
        statements: [
          db.prepare("INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?1, 'Ann', 'ann', (SELECT version FROM drafts WHERE id = ?1), ?2, ?2)").bind(1, AT),
          db.prepare("INSERT INTO draft_holds (draft_id, player_id, device_hash, how, created_at, seen_at) VALUES (?1, (SELECT max(id) FROM draft_players WHERE draft_id = ?1), ?2, 'join', ?3, ?3) RETURNING id").bind(1, DEVICE_NEW, AT),
          recountPlayers(db, 1),
        ],
        checks: [
          check(lines.doorCode(CODE), { error: 'door' }),
          check(lines.doorOpen(), { error: 'door-shut' }),
          check(lines.cap(DRAFT_LIMITS.players.key), { error: 'full' }),
          check(lines.flood(ago(DRAFT_LIMITS.joinFlood.minutes * MINUTE)), { error: 'slow', retryAfterMs: FLOOD_RETRY_MS }),
        ],
        newIds: ['playerId'],
      };
    }),
  );
  assert.deepEqual(result.results, [[], [{ id: 4 }], []], 'each statement answers its own rows');
  assert.deepEqual(db.rows("SELECT actor, player_id, hold_id, host_id, detail FROM draft_actions WHERE kind = 'join'"), [
    { actor: 'player', player_id: null, hold_id: null, host_id: null, detail: '{"playerId":"6"}' },
  ]);
  assert.deepEqual(db.rows('SELECT player_count FROM drafts'), [{ player_count: 6 }]);
  assert.deepEqual(db.rows('SELECT count FROM draft_limits WHERE key_hash = ?', join.key), [{ count: 1 }], 'a typed-code join counts under the address');

  // The door shut between the load and the batch: door-shut, from the extra lines in their order.
  const shut = withRival(db, LOAD, () => rivalWrite(db, 'UPDATE drafts SET door_open = 0 WHERE id = 1'));
  const again = await runWrite(context(shut, { as: 'device', deviceHash: 'e7'.repeat(32), limit: null }), act({ kind: 'join', mode: 'fresh', actionId: aid(2) }), () => ({
    statements: [shut.prepare("INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?1, 'Ben', 'ben', 1, ?2, ?2)").bind(1, AT)],
    checks: [check(lines.doorCode(CODE), { error: 'door' }), check(lines.doorOpen(), { error: 'door-shut' })],
  }));
  assert.deepEqual(again, { error: 'door-shut' });

  // A write through Ash's hold names the hold and the player, and marks the hold seen now; no other hold moves.
  landed(await runWrite(context(db, ASH), act({ kind: 'rename', mode: 'fresh', actionId: aid(3) }), () => rename(db, '1', 'Ash L')));
  assert.deepEqual(db.rows('SELECT actor, player_id, hold_id, host_id, detail FROM draft_actions WHERE kind = ?', 'rename'), [
    { actor: 'player', player_id: 1, hold_id: 1, host_id: null, detail: '{"playerId":"1"}' },
  ]);
  assert.deepEqual(db.rows('SELECT id, seen_at FROM draft_holds WHERE id <= 3 ORDER BY id'), [
    { id: 1, seen_at: AT },
    { id: 2, seen_at: ago(HOUR) },
    { id: 3, seen_at: ago(3 * HOUR) },
  ]);

  // A rescue has no link: the row says host with no host_id, the new link's id goes into detail, and it counts per draft.
  landed(
    await runWrite(context(db, { as: 'rescue' }), act({ kind: 'rescue', mode: 'fresh', actionId: aid(4) }), () => ({
      statements: [
        db.prepare("INSERT INTO draft_hosts (draft_id, role, token_hash, label, how, created_at) VALUES (?1, 'cohost', ?2, 'Co-host 2', 'rescue', ?3)").bind(1, '07'.repeat(32), AT),
      ],
      stamps: [{ scope: 'draft' }],
      newIds: ['hostId'],
    })),
  );
  assert.deepEqual(db.rows('SELECT actor, player_id, hold_id, host_id, detail FROM draft_actions WHERE kind = ?', 'rescue'), [
    { actor: 'host', player_id: null, hold_id: null, host_id: null, detail: '{"hostId":"3"}' },
  ]);
  // Rescue counts on the draft's row, with the co-host links.
  const host = await limitOf(ENV, 'host', hostSubject(1, false), NOW);
  assert.deepEqual(db.rows('SELECT count FROM draft_limits WHERE key_hash = ?', host.key), [{ count: 1 }]);
});

test('budget: a write is 2 queries (a fresh retry is 4, above), and the guard binds well under 40 values', async (t) => {
  fixed(t);
  const db = metered(draftsDb());
  night(db);
  db.meter.reset();
  const many = [{ scope: 'pod', podId: '1' }, { scope: 'pod', podId: '2' }, { scope: 'entry', flightId: '1', playerId: '1' }, { scope: 'proposal', flightId: '1' }] as const;
  landed(await runWrite(context(db, HOST), podAction({ compare: many }), () => podPlan(db, '1', '{}', { checks: [check(lines.cubeRoom(), { error: 'cubes' })] })));
  assert.equal(db.meter.queries, 2, 'one load batch and one write batch');
  assert.ok(db.meter.maxValues < 40, `the guard bound ${db.meter.maxValues} values`);
});

// ---------- close, freeze, clean-up ----------

test('close: clears exactly the section 4 list, empties summary notes and keeps the totals, and leaves pods as they stand', async (t) => {
  fixed(t);
  const expected = [
    'draft_entries.avoid',
    'draft_entries.changed_version',
    'draft_entries.entered_by',
    'draft_entries.ranking',
    'draft_flights.changed_version',
    'draft_flights.featured',
    'draft_flights.lineup',
    'draft_flights.lineup_by',
    'draft_flights.locks',
    'draft_flights.overrides_version',
    'draft_flights.pod_count',
    'draft_flights.proposal',
    'draft_flights.proposal_version',
    'draft_flights.summary',
    'draft_flights.updated_at',
    'draft_players.priority',
    'draft_pods.ends_at',
    'draft_pods.remaining_ms',
    'draft_pods.timer_state',
    'draft_seats.avoided',
    'draft_seats.carry',
    'draft_seats.rank',
    'draft_seats.reason',
    'drafts.changed_version',
    'drafts.closed_at',
    'drafts.door_code',
    'drafts.door_key',
    'drafts.door_open',
    'drafts.status',
    'drafts.updated_at',
    'drafts.version',
  ];
  const db = draftsDb();
  night(db);
  db.exec(`UPDATE drafts SET closes_at = '${ago(MINUTE)}' WHERE id = 1`);
  const before = db.dump();
  assert.equal(await closeDraft(db, { id: 1, version: 20 }, NOW, 'preview'), true);
  const changes = diff(before, db.dump());
  assert.deepEqual(changes.changed, expected);
  assert.deepEqual(changes.deleted, { draft_entries: 2, draft_flights: 1 }, 'the flight that never fired, with its entries');
  assert.deepEqual(changes.added, { draft_actions: 1 });

  assert.deepEqual(db.rows('SELECT status, closed_at, door_code, door_key, door_open, version, changed_version, closes_at FROM drafts'), [
    { status: 'closed', closed_at: AT, door_code: null, door_key: null, door_open: 0, version: 21, changed_version: 21, closes_at: ago(MINUTE) },
  ]);
  const [flight] = db.rows('SELECT * FROM draft_flights');
  assert.deepEqual(JSON.parse(String(flight.summary)), { totals: { players: 4, pods: 2 }, notes: [] }, 'notes emptied, totals kept');
  assert.deepEqual([flight.votes, flight.status, flight.changed_version, flight.proposal_version, flight.overrides_version], ['{"1":{"first":2}}', 'running', 21, 21, 21]);
  assert.deepEqual(db.rows('SELECT player_id, ranking, avoid, entered_by, changed_version FROM draft_entries ORDER BY player_id'), [
    { player_id: 1, ranking: null, avoid: null, entered_by: null, changed_version: 21 },
    { player_id: 2, ranking: null, avoid: null, entered_by: null, changed_version: 21 },
    { player_id: 3, ranking: null, avoid: null, entered_by: null, changed_version: 9 },
    { player_id: 4, ranking: null, avoid: null, entered_by: null, changed_version: 21 },
  ]);
  assert.deepEqual(db.rows('SELECT id, state, status, timer_state, remaining_ms, ends_at, changed_version FROM draft_pods ORDER BY id'), [
    { id: 1, state: '{"rounds":[1]}', status: 'playing', timer_state: 'idle', remaining_ms: 30 * MINUTE, ends_at: null, changed_version: 15 },
    { id: 2, state: '{"rounds":[]}', status: 'seated', timer_state: 'idle', remaining_ms: 3000000, ends_at: null, changed_version: 16 },
  ]);
  assert.deepEqual(db.rows('SELECT DISTINCT rank, avoided, carry, reason FROM draft_seats'), [{ rank: null, avoided: null, carry: null, reason: null }]);
  assert.deepEqual(db.rows('SELECT priority, changed_version FROM draft_players ORDER BY id').map((row) => row.priority), [0, 0, 0, 0, 0]);
  assert.deepEqual(db.rows('SELECT action_key, actor, kind, base_version, version_after, body_hash, detail FROM draft_actions'), [
    { action_key: 'system-close-1', actor: 'system', kind: 'close', base_version: 20, version_after: 21, body_hash: 'system', detail: '{}' },
  ]);

  // The host's close action clears the same list.
  const hosted = draftsDb();
  night(hosted);
  const start = hosted.dump();
  landed(await runWrite(context(hosted, { as: 'host', tokenHash: HOST_HASH, hostRole: true }), act({ kind: 'close', mode: 'whole', seen: 20 }), () => closePlan(hosted, 1, NOW)));
  const byHost = diff(start, hosted.dump());
  assert.deepEqual(byHost.changed, expected);
  assert.deepEqual(byHost.added, { draft_actions: 1, draft_limits: 1 });

  // A draft not yet due, or already closed, is not closed again.
  assert.equal(await closeDraft(hosted, { id: 1, version: 21 }, NOW, 'preview'), false, 'already closed');
  assert.equal(await closeDraft(db, { id: 1, version: 21 }, NOW, 'preview'), false, 'closed once');
  assert.equal(db.rows("SELECT COUNT(*) AS n FROM draft_actions WHERE action_key = 'system-close-1'")[0].n, 1);
});

test('cleanUp: closes at most 10 drafts a run, soonest first, and two racing runs write each system key once', async (t) => {
  fixed(t);
  const db = draftsDb();
  for (let id = 1; id <= 12; id += 1) bareDraft(db, id, { status: 'live', closesAt: ago((13 - id) * MINUTE) });
  bareDraft(db, 13, { status: 'live', closesAt: later(HOUR) });
  assert.deepEqual(await cleanUp(db, NOW, 'preview'), { closed: 10, frozen: 0, deleted: 0 });
  assert.deepEqual(
    db.rows("SELECT id FROM drafts WHERE status = 'closed' ORDER BY id").map((row) => row.id),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
  assert.deepEqual(await cleanUp(db, NOW, 'preview'), { closed: 2, frozen: 0, deleted: 0 });
  assert.deepEqual(await cleanUp(db, NOW, 'preview'), { closed: 0, frozen: 0, deleted: 0 });
  assert.equal(db.rows("SELECT COUNT(*) AS n FROM draft_actions WHERE action_key LIKE 'system-close-%'")[0].n, 12);
  assert.deepEqual(db.rows("SELECT status FROM drafts WHERE id = 13"), [{ status: 'live' }]);

  // A second clean-up runs between this one's selection and its close batches: each draft closes once.
  const race = draftsDb();
  bareDraft(race, 1, { status: 'live', closesAt: ago(MINUTE) });
  let rival: unknown = null;
  const raced = withRival(race, /closes_at <= \?1/, async () => {
    rival = await cleanUp(race, NOW, 'preview');
  });
  assert.deepEqual(await cleanUp(raced, NOW, 'preview'), { closed: 0, frozen: 0, deleted: 0 });
  assert.deepEqual(rival, { closed: 1, frozen: 0, deleted: 0 });
  assert.deepEqual(race.rows('SELECT action_key, version_after FROM draft_actions'), [{ action_key: 'system-close-1', version_after: 6 }]);
});

test('cleanUp: freezes fired drafts past the fix window, deletes practice and never-fired ones, tidies the limiter, and writes nothing on a marker mismatch', async (t) => {
  fixed(t);
  const build = (marker: string | null = 'preview') => {
    const db = draftsDb({ marker });
    bareDraft(db, 1, { status: 'closed', closesAt: ago(9 * DAY), closedAt: ago(8 * DAY), fired: true });
    bareDraft(db, 2, { status: 'closed', closesAt: ago(9 * DAY), closedAt: ago(8 * DAY), fired: true, practice: true });
    bareDraft(db, 3, { status: 'closed', closesAt: ago(9 * DAY), closedAt: ago(8 * DAY) });
    bareDraft(db, 4, { status: 'closed', closesAt: ago(7 * DAY), closedAt: ago(6 * DAY), fired: true });
    db.exec(`INSERT INTO draft_limits (window_start, key_hash, count) VALUES ('${ago(3 * HOUR)}', 'old', 4), ('${ago(HOUR)}', 'recent', 2)`);
    return db;
  };
  const db = build();
  const keep = db.rows('SELECT * FROM drafts WHERE id = 4');
  assert.deepEqual(await cleanUp(db, NOW, 'preview'), { closed: 0, frozen: 1, deleted: 2 });
  assert.deepEqual(db.rows('SELECT id, status, version FROM drafts ORDER BY id'), [
    { id: 1, status: 'frozen', version: 6 },
    { id: 4, status: 'closed', version: 5 },
  ]);
  assert.deepEqual(db.rows('SELECT * FROM drafts WHERE id = 4'), keep, 'still in its fix window');
  assert.deepEqual(db.rows('SELECT draft_id FROM draft_holds ORDER BY draft_id'), [{ draft_id: 4 }], 'holds of the frozen draft deleted');
  assert.deepEqual(db.rows('SELECT draft_id FROM draft_hosts ORDER BY draft_id'), [{ draft_id: 4 }], 'host links of the frozen draft deleted');
  assert.deepEqual(db.rows('SELECT draft_id FROM draft_players ORDER BY draft_id'), [{ draft_id: 1 }, { draft_id: 4 }], 'players kept; deleted drafts took theirs');
  assert.deepEqual(db.rows('SELECT draft_id FROM draft_pods ORDER BY draft_id'), [{ draft_id: 1 }, { draft_id: 4 }]);
  assert.deepEqual(db.rows('SELECT action_key, actor, kind, base_version, version_after FROM draft_actions'), [
    { action_key: 'system-freeze-1', actor: 'system', kind: 'freeze', base_version: 5, version_after: 6 },
  ]);
  assert.deepEqual(db.rows('SELECT key_hash FROM draft_limits'), [{ key_hash: 'recent' }], 'rows over 2 hours old go');
  assert.deepEqual(await cleanUp(db, NOW, 'preview'), { closed: 0, frozen: 0, deleted: 0 }, 'frozen once');

  // At most 10 a run.
  const many = draftsDb();
  for (let id = 1; id <= 12; id += 1) bareDraft(many, id, { status: 'closed', closesAt: ago(9 * DAY), closedAt: ago(8 * DAY + id * MINUTE), fired: id % 3 !== 0 });
  const first = await cleanUp(many, NOW, 'preview');
  assert.equal(first.frozen + first.deleted, 10);
  const second = await cleanUp(many, NOW, 'preview');
  assert.equal(second.frozen + second.deleted, 2);
  assert.deepEqual([first.frozen + second.frozen, first.deleted + second.deleted], [8, 4]);

  // A marker that does not match: nothing is closed, frozen, deleted or tidied.
  for (const [marker, env] of [
    ['preview', 'production'],
    ['production', 'preview'],
    [null, 'preview'],
  ] as const) {
    const other = build(marker);
    bareDraft(other, 5, { status: 'live', closesAt: ago(MINUTE) });
    const before = other.dump();
    assert.deepEqual(await cleanUp(other, NOW, env), { closed: 0, frozen: 0, deleted: 0 }, `marker ${marker} on ${env}`);
    assert.deepEqual(other.dump(), before, `marker ${marker} on ${env}: nothing written`);
    assert.equal(await closeDraft(other, { id: 5, version: 5 }, NOW, env), false, `marker ${marker} on ${env}: closeDraft refused`);
    assert.deepEqual(other.dump(), before);
  }
});
