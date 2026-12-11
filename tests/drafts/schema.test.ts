// The drafts database: the migration in migrations-drafts/ and the D1 stand-in that loads it
// (tests/drafts/d1.ts). Every check runs real SQL on Node's built-in SQLite with foreign keys
// on, as D1 has them: the schema against DATA-AND-API.md section 4, its keys and indexes, the
// query plans of the statements the server repeats, what close clears, and the stand-in's
// D1 rules (batch rows and rollback, binding, parameter counts, errors) and its meter.
// Spec: docs/drafts/DATA-AND-API.md sections 4, 5, 11 and 12.
// Run: node --test tests/drafts/schema.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cleanUp, closePlan } from '../../src/server/drafts/cleanup.ts';
import {
  bump,
  closeCapOf,
  comparedLine,
  guard,
  holdSeen,
  lineRead,
  lines,
  loadStatements,
  newIdDetail,
  recountPlayers,
  stampStatement,
} from '../../src/server/drafts/db.ts';
import { giveBack, limitOf, limitRead, limitUpsert, reserve } from '../../src/server/drafts/limits.ts';
import { logError } from '../../src/server/drafts/log.ts';
import { ownerRows, readSnapshot, versionAnswer } from '../../src/server/drafts/view.ts';
import type { Actor, Compared, Line, WriteAction } from '../../src/server/drafts/write.ts';
import type { D1, D1Statement } from '../../src/server/where-we-play/env.ts';
import { draftsDb, metered, scanSql, type DraftsTestDb } from './d1.ts';

/** DraftsD1 as DATA-AND-API.md section 8 writes it (src/server/drafts/env.ts): what DRAFTS_DB is to the server. */
type DraftsD1 = {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<{ results: Record<string, unknown>[]; success: boolean; meta: { changes?: number; last_row_id?: number } }[]>;
};

const MIGRATION = new URL('../../migrations-drafts/0001_drafts.sql', import.meta.url);
const SITE_MIGRATIONS = new URL('../../migrations/', import.meta.url);
const SPEC = new URL('../../docs/drafts/DATA-AND-API.md', import.meta.url);
const NOW = '2026-12-09T23:00:00.000Z';
const CLOSES = '2026-12-10T23:00:00.000Z';
const HOUR = '2026-12-09T23';

/** The 13 tables of the drafts database, in name order. */
const DRAFT_TABLES = [
  'draft_actions',
  'draft_cubes',
  'draft_entries',
  'draft_errors',
  'draft_flights',
  'draft_holds',
  'draft_hosts',
  'draft_limits',
  'draft_meta',
  'draft_players',
  'draft_pods',
  'draft_seats',
  'drafts',
];

/** Tables whose rows name a draft. */
const CHILD_TABLES = DRAFT_TABLES.filter((name) => !['drafts', 'draft_limits', 'draft_meta'].includes(name));

/** The error message a call throws, or '' when it does not throw. */
function fails(work: () => unknown): string {
  try {
    work();
    return '';
  } catch (err) {
    return (err as Error).message;
  }
}

/** Runs one statement with the raw database. */
const write = (db: DraftsTestDb, sql: string, ...values: unknown[]): void => void db.rows(sql, ...values);

/** Inserts one row with the raw database and answers its id. */
const add = (db: DraftsTestDb, sql: string, ...values: unknown[]): number => Number(db.rows(`${sql} RETURNING id`, ...values)[0].id);

/** The number a COUNT(*) AS n query gives. */
const count = (db: DraftsTestDb, sql: string, ...values: unknown[]): number => Number(db.rows(sql, ...values)[0].n);

/** SQL text with its -- and block comments taken out; quoted text stays as it is. */
function withoutComments(sql: string): string {
  let out = '';
  let i = 0;
  // Each pass moves i forward by at least one character, so the loop ends.
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      let end = sql.indexOf(c, i + 1);
      while (end >= 0 && sql[end + 1] === c) end = sql.indexOf(c, end + 2);
      end = end < 0 ? sql.length : end + 1;
      out += sql.slice(i, end);
      i = end;
    } else if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** The statements of a SQL text with comments out and spaces collapsed, so only the schema itself is compared. */
const statementsOf = (sql: string): string[] =>
  withoutComments(sql)
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s !== '');

/** The SQL block of DATA-AND-API.md section 4. */
function specSchema(): string {
  const doc = readFileSync(SPEC, 'utf8');
  const start = doc.indexOf('\n## 4. The complete schema');
  const open = doc.indexOf('```sql\n', start);
  const close = doc.indexOf('\n```', open + 7);
  assert.ok(start >= 0 && open > start && close > open, 'DATA-AND-API.md section 4 holds one sql block');
  return doc.slice(open + 7, close + 1);
}

type Night = { draft: number; host: number; players: number[]; holds: number[]; cubes: number[]; flight: number; pods: number[] };

/**
 * One live draft as the server leaves it: a host link; Ash, Bay and Cam, each with a hold and
 * a flight 1 entry; Arcana (a Library Cube) and Bramble (not in the Library). With `fired`,
 * flight 1 is running with two pods: Ash and Bay at Arcana, Cam at Bramble.
 */
function night(db: DraftsTestDb, n: number, fired = false): Night {
  const draft = add(
    db,
    `INSERT INTO drafts (slug, title, door_code, door_key, closes_at, created_at, updated_at) VALUES (?1, 'Cube night', ?2, ?3, ?4, ?5, ?5)`,
    `BCDFGHJKM${n}`,
    `BCDF${n}`,
    `${'k'.repeat(21)}${n}`,
    CLOSES,
    NOW,
  );
  const host = add(db, `INSERT INTO draft_hosts (draft_id, role, token_hash, how, created_at) VALUES (?1, 'host', ?2, 'create', ?3)`, draft, `host-hash-${n}`, NOW);
  const players = ['Ash', 'Bay', 'Cam'].map((handle) =>
    add(db, `INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?4)`, draft, handle, handle.toLowerCase(), NOW),
  );
  const holds = players.map((player, i) =>
    add(db, `INSERT INTO draft_holds (draft_id, player_id, device_hash, created_at, seen_at) VALUES (?1, ?2, ?3, ?4, ?4)`, draft, player, `device-${n}-${i}`, NOW),
  );
  const cubes = [
    add(db, `INSERT INTO draft_cubes (draft_id, cube_id, cube_name, cube_owner, created_at) VALUES (?1, 7, 'Arcana', 'Ada', ?2)`, draft, NOW),
    add(db, `INSERT INTO draft_cubes (draft_id, cube_id, cube_name, created_at) VALUES (?1, NULL, 'Bramble', ?2)`, draft, NOW),
  ];
  const flight = add(
    db,
    `INSERT INTO draft_flights (draft_id, number, seed, changed_version, proposal_version, overrides_version, created_at, updated_at) VALUES (?1, 1, 4242, 1, 1, 1, ?2, ?2)`,
    draft,
    NOW,
  );
  for (const player of players) {
    write(
      db,
      `INSERT INTO draft_entries (draft_id, flight_id, player_id, ranking, avoid, entered_by, changed_version, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, '[]', 'player', 1, ?5, ?5)`,
      draft,
      flight,
      player,
      JSON.stringify(cubes.map(String)),
      NOW,
    );
  }
  const pods: number[] = [];
  if (fired) {
    for (const [i, cube] of cubes.entries()) {
      pods.push(
        add(
          db,
          `INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, state, engine, length_ms, remaining_ms, changed_version, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, '{"rounds":[]}', 1, 3000000, 3000000, 2, ?5, ?5)`,
          draft,
          flight,
          i + 1,
          cube,
          NOW,
        ),
      );
    }
    const seats = [
      [pods[0], players[0]],
      [pods[0], players[1]],
      [pods[1], players[2]],
    ];
    for (const [pod, player] of seats) {
      write(
        db,
        `INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, rank, avoided, carry, reason, created_at) VALUES (?1, ?2, ?3, ?4, 1, 0, 0, ?5, ?6)`,
        draft,
        flight,
        pod,
        player,
        JSON.stringify({ code: 'first-choice', rank: 1, ranked: 2, misses: [], line: null }),
        NOW,
      );
    }
    write(db, `UPDATE draft_players SET priority = 1 WHERE draft_id = ?1`, draft);
    write(
      db,
      `UPDATE draft_flights SET status = 'running', engine = 1, lineup_by = 'vote', votes = ?2, summary = ?3, fired_at = ?4, changed_version = 2, proposal_version = 2 WHERE id = ?1`,
      flight,
      JSON.stringify({ players: 3, ballots: 3, cubes: [] }),
      JSON.stringify({ totals: { players: 3, tables: 2, first: 3 }, notes: [{ code: 'avoids-all-but-one', playerId: String(players[2]) }] }),
      NOW,
    );
  }
  return { draft, host, players, holds, cubes, flight, pods };
}

/** Every row that names one draft, table by table, with the draft row itself. */
function rowsOfDraft(db: DraftsTestDb, draft: number): Record<string, Record<string, unknown>[]> {
  const out: Record<string, Record<string, unknown>[]> = { drafts: db.rows(`SELECT * FROM drafts WHERE id = ?1`, draft) };
  for (const table of CHILD_TABLES) out[table] = db.rows(`SELECT * FROM "${table}" WHERE draft_id = ?1 ORDER BY rowid`, draft);
  return out;
}

// ---------- the migration file ----------

test('migration: it is the schema of DATA-AND-API.md section 4, statement for statement', () => {
  const mine = statementsOf(readFileSync(MIGRATION, 'utf8'));
  const spec = statementsOf(specSchema());
  assert.equal(mine.length, 41, '13 tables and 28 indexes');
  assert.deepEqual(mine, spec);
});

test('migration: no transaction control, PRAGMA, ATTACH, CHECK or clock, schema only, and every statement ends with a semicolon', () => {
  const text = readFileSync(MIGRATION, 'utf8');
  const code = withoutComments(text);
  const bare = code.replace(/'(?:[^']|'')*'/g, "''");
  for (const word of ['BEGIN', 'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'RELEASE', 'TRANSACTION', 'PRAGMA', 'ATTACH', 'DETACH', 'CHECK', 'CURRENT_TIMESTAMP', 'CURRENT_DATE', 'CURRENT_TIME']) {
    assert.doesNotMatch(bare, new RegExp(`\\b${word}\\b`, 'i'), word);
  }
  assert.doesNotMatch(code, /datetime\s*\(\s*'now'\s*\)/i);
  assert.doesNotMatch(code, /'now'|unixepoch\s*\(\s*\)/i, 'no clock read of any kind');
  assert.ok(code.trimEnd().endsWith(';'), 'the last statement ends with a semicolon, or wrangler fails to apply the file');
  for (const statement of statementsOf(text)) {
    assert.match(statement, /^CREATE (TABLE|INDEX|UNIQUE INDEX) /, statement.slice(0, 60));
    // One CREATE between two semicolons: no statement runs into the next.
    assert.equal(statement.match(/\bCREATE\b/g)?.length, 1, `${statement.slice(0, 60)} ends with a semicolon`);
    assert.ok(new TextEncoder().encode(statement).length < 100_000, `${statement.slice(0, 40)} is under D1's 100 KB`);
  }
});

test('migration: no em or en dash, and Cube takes a capital C in its comments', () => {
  const text = readFileSync(MIGRATION, 'utf8');
  // Built from code points, so this file holds no dash either.
  assert.doesNotMatch(text, new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`), 'no en dash (U+2013) or em dash (U+2014)');
  const comments = text
    .split('\n')
    .map((line) => (line.includes('--') ? line.slice(line.indexOf('--') + 2) : ''))
    .join('\n')
    .replace(/`[^`]*`/g, '');
  // Code names keep their lowercase: cube_id, set-pod-cube.
  assert.doesNotMatch(comments, /(?<![-\w])cubes?(?![-\w])/);
});

// ---------- the database it makes ----------

test('schema: 13 tables and 28 indexes named for their tables, foreign keys on, and the columns the spec added', () => {
  const db = draftsDb();
  const objects = db.rows(`SELECT type, name, tbl_name FROM sqlite_master WHERE name NOT LIKE 'sqlite%' ORDER BY type, name`);
  const tables = objects.filter((o) => o.type === 'table').map((o) => o.name);
  const indexes = objects.filter((o) => o.type === 'index');
  assert.deepEqual(tables, DRAFT_TABLES);
  assert.equal(indexes.length, 28);
  for (const index of indexes) assert.ok(String(index.name).startsWith(`${String(index.tbl_name)}_`), String(index.name));
  // The hold and join indexes: a player's live holds, the newest released holds, a browser's holds, and the join
  // rows the join flood counts. The flood reads no draft_players index.
  const indexed = (table: string) => indexes.filter((o) => o.tbl_name === table).map((o) => String(o.name));
  const columnsOf = (index: string) => db.rows(`SELECT name FROM pragma_index_info(?1) ORDER BY seqno`, index).map((row) => String(row.name));
  assert.deepEqual(indexed('draft_players'), ['draft_players_draft_id', 'draft_players_handle']);
  assert.deepEqual(indexed('draft_holds'), ['draft_holds_browser', 'draft_holds_device', 'draft_holds_player', 'draft_holds_released']);
  assert.deepEqual(indexed('draft_actions'), ['draft_actions_draft', 'draft_actions_flag', 'draft_actions_joins', 'draft_actions_key']);
  assert.deepEqual(
    ['draft_holds_player', 'draft_holds_released', 'draft_holds_browser', 'draft_actions_joins'].map(columnsOf),
    [
      ['draft_id', 'player_id', 'released_at'],
      ['draft_id', 'released_at'],
      ['draft_id', 'device_hash', 'player_id'],
      ['draft_id', 'created_at'],
    ],
  );
  assert.match(String(db.rows(`SELECT sql FROM sqlite_master WHERE name = 'draft_actions_joins'`)[0].sql), /WHERE kind = 'join'$/);
  assert.deepEqual(db.rows('PRAGMA foreign_keys'), [{ foreign_keys: 1 }]);
  const column = (table: string, name: string) => db.rows(`SELECT type, "notnull", dflt_value FROM pragma_table_info(?1) WHERE name = ?2`, table, name)[0];
  assert.deepEqual(column('draft_flights', 'lineup_by'), { type: 'TEXT', notnull: 0, dflt_value: null });
  assert.deepEqual(column('draft_flights', 'proposal_stale'), { type: 'INTEGER', notnull: 1, dflt_value: '0' });
  assert.deepEqual(column('draft_flights', 'overrides_version'), { type: 'INTEGER', notnull: 1, dflt_value: null });
  assert.deepEqual(column('draft_entries', 'changed_version'), { type: 'INTEGER', notnull: 1, dflt_value: null });
});

test('schema: the drafts test database holds the drafts tables and no site table', () => {
  const tables = draftsDb()
    .rows(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name`)
    .map((row) => String(row.name));
  assert.deepEqual(tables, DRAFT_TABLES);
  // Every table the site's own migrations make, read from migrations/.
  const site = new Set<string>();
  for (const name of readdirSync(SITE_MIGRATIONS).filter((file) => file.endsWith('.sql'))) {
    for (const made of readFileSync(new URL(name, SITE_MIGRATIONS), 'utf8').matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+)/gi)) site.add(made[1]);
  }
  assert.ok(site.has('cubes') && site.has('cal_events'), 'the site tables were found');
  assert.deepEqual(
    tables.filter((name) => site.has(name)),
    [],
  );
});

test('schema: the migration writes no rows; the stand-in stamps the preview marker unless told otherwise', async () => {
  const bare = draftsDb({ marker: null });
  for (const table of DRAFT_TABLES) assert.equal(count(bare, `SELECT COUNT(*) AS n FROM "${table}"`), 0, table);
  assert.deepEqual(draftsDb().rows(`SELECT name, value FROM draft_meta`), [{ name: 'environment', value: 'preview' }]);
  assert.deepEqual(draftsDb({ marker: 'production' }).rows(`SELECT name, value FROM draft_meta`), [{ name: 'environment', value: 'production' }]);
  const empty = draftsDb({ empty: true });
  assert.deepEqual(empty.rows(`SELECT name FROM sqlite_master`), []);
  await assert.rejects(empty.prepare(`SELECT version FROM drafts WHERE slug = ?1`).bind('BCDFGHJKM2').first(), { message: 'D1_ERROR: no such table: drafts: SQLITE_ERROR' });
  // Each call is its own database.
  const one = draftsDb();
  const two = draftsDb();
  night(one, 2);
  assert.equal(count(one, `SELECT COUNT(*) AS n FROM drafts`), 1);
  assert.equal(count(two, `SELECT COUNT(*) AS n FROM drafts`), 0);
});

// ---------- foreign keys ----------

test('keys: rows cannot point into another draft', () => {
  const db = draftsDb();
  const a = night(db, 2, true);
  const b = night(db, 3, true);
  const dee = add(db, `INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?1, 'Dee', 'dee', 1, ?2, ?2)`, a.draft, NOW);
  const cinder = add(db, `INSERT INTO draft_cubes (draft_id, cube_name, created_at) VALUES (?1, 'Cinder', ?2)`, a.draft, NOW);
  const hold = `INSERT INTO draft_holds (draft_id, player_id, device_hash, created_at, seen_at) VALUES (?1, ?2, 'device-dee', ?3, ?3)`;
  const entry = `INSERT INTO draft_entries (draft_id, flight_id, player_id, changed_version, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?4)`;
  const pod = `INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, state, engine, length_ms, remaining_ms, changed_version, created_at, updated_at)
               VALUES (?1, ?2, 3, ?3, '{}', 1, 1, 1, 1, ?4, ?4)`;
  const seat = `INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`;
  const cross: [string, string, unknown[]][] = [
    ['a hold on a player of another draft', hold, [a.draft, b.players[0], NOW]],
    ['an entry in a flight of another draft', entry, [a.draft, b.flight, dee, NOW]],
    ['an entry for a player of another draft', entry, [a.draft, a.flight, b.players[0], NOW]],
    ['a pod in a flight of another draft', pod, [a.draft, b.flight, cinder, NOW]],
    ['a pod with a Cube of another draft', pod, [a.draft, a.flight, b.cubes[0], NOW]],
    ['a seat in a flight of another draft', seat, [a.draft, b.flight, a.pods[0], dee, NOW]],
    ['a seat at a pod of another draft', seat, [a.draft, a.flight, b.pods[0], dee, NOW]],
    ['a seat for a player of another draft', seat, [a.draft, a.flight, a.pods[0], b.players[0], NOW]],
  ];
  for (const [what, sql, values] of cross) assert.match(fails(() => write(db, sql, ...values)), /FOREIGN KEY constraint failed/, what);
  // The same rows inside one draft go in.
  write(db, hold, a.draft, dee, NOW);
  write(db, entry, a.draft, a.flight, dee, NOW);
  write(db, pod, a.draft, a.flight, cinder, NOW);
  write(db, seat, a.draft, a.flight, a.pods[0], dee, NOW);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM draft_seats WHERE player_id = ?1`, dee), 1);
});

test('keys: a seated player cannot be deleted; the whole draft can, and the other draft stays as it was', () => {
  const db = draftsDb();
  const a = night(db, 2, true);
  const b = night(db, 3, true);
  write(
    db,
    `INSERT INTO draft_actions (draft_id, action_key, kind, actor, base_version, version_after, body_hash, created_at) VALUES (?1, 'action-key-0000001', 'fire', 'host', 1, 2, 'body-hash', ?2)`,
    a.draft,
    NOW,
  );
  write(db, `INSERT INTO draft_errors (route, code, draft_id, created_at) VALUES ('POST /api/drafts/:slug', 'thrown', ?1, ?2)`, a.draft, NOW);
  const before = rowsOfDraft(db, b.draft);
  assert.match(fails(() => write(db, `DELETE FROM draft_players WHERE id = ?1`, a.players[0])), /FOREIGN KEY constraint failed/);
  write(db, `DELETE FROM drafts WHERE id = ?1`, a.draft);
  for (const table of CHILD_TABLES) {
    // Errors carry no foreign key, so they outlive a deleted draft.
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM "${table}" WHERE draft_id = ?1`, a.draft), table === 'draft_errors' ? 1 : 0, table);
  }
  assert.deepEqual(rowsOfDraft(db, b.draft), before);
});

test('keys: a player with no seat leaves with their holds and entries; a Cube at a pod stays', () => {
  const db = draftsDb();
  const a = night(db, 2, true);
  const dee = add(db, `INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?1, 'Dee', 'dee', 1, ?2, ?2)`, a.draft, NOW);
  write(db, `INSERT INTO draft_holds (draft_id, player_id, device_hash, created_at, seen_at) VALUES (?1, ?2, 'device-dee', ?3, ?3)`, a.draft, dee, NOW);
  write(db, `INSERT INTO draft_entries (draft_id, flight_id, player_id, changed_version, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?4)`, a.draft, a.flight, dee, NOW);
  write(db, `DELETE FROM draft_players WHERE id = ?1`, dee);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM draft_holds WHERE player_id = ?1`, dee), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM draft_entries WHERE player_id = ?1`, dee), 0);
  assert.match(fails(() => write(db, `DELETE FROM draft_cubes WHERE id = ?1`, a.cubes[0])), /FOREIGN KEY constraint failed/);
  const unused = add(db, `INSERT INTO draft_cubes (draft_id, cube_name, created_at) VALUES (?1, 'Cinder', ?2)`, a.draft, NOW);
  write(db, `DELETE FROM draft_cubes WHERE id = ?1`, unused);
});

test('keys: every foreign key names a unique key of its parent, cascades as section 4 says, and finds child rows through an index', () => {
  const db = draftsDb();
  // On purpose: a seat keeps its player, and a pod keeps its Cube.
  const kept = ['draft_pods(draft_id,draft_cube_id)', 'draft_seats(draft_id,player_id)'];
  const uniqueKeys = (parent: string): string[] => {
    const indexes = db.rows(`SELECT name FROM pragma_index_list(?1) WHERE "unique" = 1`, parent);
    const keys = indexes.map((index) =>
      db
        .rows(`SELECT name FROM pragma_index_info(?1)`, index.name)
        .map((c) => String(c.name))
        .sort()
        .join(','),
    );
    const primary = db
      .rows(`SELECT name FROM pragma_table_info(?1) WHERE pk > 0`, parent)
      .map((c) => String(c.name))
      .sort()
      .join(',');
    return [...keys, primary];
  };
  let checked = 0;
  for (const table of DRAFT_TABLES) {
    const byId = new Map<number, { parent: string; from: string[]; to: string[]; onDelete: string }>();
    for (const row of db.rows(`SELECT id, "table" AS parent, "from", "to", on_delete FROM pragma_foreign_key_list(?1) ORDER BY id, seq`, table)) {
      const key = byId.get(Number(row.id)) ?? { parent: String(row.parent), from: [], to: [], onDelete: String(row.on_delete) };
      key.from.push(String(row.from));
      key.to.push(String(row.to));
      byId.set(Number(row.id), key);
    }
    for (const key of byId.values()) {
      const name = `${table}(${key.from.join(',')})`;
      checked += 1;
      assert.ok(uniqueKeys(key.parent).includes([...key.to].sort().join(',')), `${name} points at a unique key of ${key.parent}`);
      assert.equal(key.onDelete, kept.includes(name) ? 'NO ACTION' : 'CASCADE', name);
      const where = key.from.map((column, i) => `${column} = ?${i + 1}`).join(' AND ');
      const plan = db.rows(`EXPLAIN QUERY PLAN SELECT 1 FROM ${table} WHERE ${where}`, ...key.from.map(() => 1)).map((row) => String(row.detail));
      assert.ok(plan.some((line) => line.startsWith('SEARCH ')) && !plan.some((line) => line.startsWith('SCAN ')), `${name}: ${plan.join(' | ')}`);
    }
  }
  assert.equal(checked, 17);
});

// ---------- unique and partial indexes ----------

test('indexes: two Cubes not in the Library sit in one draft, but a Library Cube comes once a draft', () => {
  const db = draftsDb();
  const a = night(db, 2);
  const b = night(db, 3);
  write(db, `INSERT INTO draft_cubes (draft_id, cube_id, cube_name, created_at) VALUES (?1, NULL, 'Cinder', ?2)`, a.draft, NOW);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM draft_cubes WHERE draft_id = ?1 AND cube_id IS NULL`, a.draft), 2);
  assert.equal(
    fails(() => write(db, `INSERT INTO draft_cubes (draft_id, cube_id, cube_name, created_at) VALUES (?1, 7, 'Arcana', ?2)`, a.draft, NOW)),
    'UNIQUE constraint failed: draft_cubes.draft_id, draft_cubes.cube_id',
  );
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM draft_cubes WHERE cube_id = 7 AND draft_id IN (?1, ?2)`, a.draft, b.draft), 2);
});

test('indexes: a browser holds one live player per draft', () => {
  const db = draftsDb();
  const a = night(db, 2);
  const b = night(db, 3);
  const hold = `INSERT INTO draft_holds (draft_id, player_id, device_hash, created_at, seen_at) VALUES (?1, ?2, ?3, ?4, ?4)`;
  assert.equal(fails(() => write(db, hold, a.draft, a.players[1], 'device-2-0', NOW)), 'UNIQUE constraint failed: draft_holds.draft_id, draft_holds.device_hash');
  write(db, hold, b.draft, b.players[0], 'device-2-0', NOW);
  write(db, `UPDATE draft_holds SET released_at = ?2, released_by = 'self' WHERE id = ?1`, a.holds[0], NOW);
  write(db, hold, a.draft, a.players[1], 'device-2-0', NOW);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM draft_holds WHERE draft_id = ?1 AND device_hash = 'device-2-0'`, a.draft), 2);
});

test('indexes: a door code or a door key points at one live draft, and closing gives both back', () => {
  const db = draftsDb();
  const a = night(db, 2);
  const b = night(db, 3);
  assert.equal(fails(() => write(db, `UPDATE drafts SET door_code = 'BCDF2' WHERE id = ?1`, b.draft)), 'UNIQUE constraint failed: drafts.door_code');
  assert.equal(fails(() => write(db, `UPDATE drafts SET door_key = ?2 WHERE id = ?1`, b.draft, `${'k'.repeat(21)}2`)), 'UNIQUE constraint failed: drafts.door_key');
  write(db, `UPDATE drafts SET status = 'closed', closed_at = ?2, door_code = NULL, door_key = NULL WHERE id = ?1`, a.draft, NOW);
  write(db, `UPDATE drafts SET door_code = 'BCDF2', door_key = ?2 WHERE id = ?1`, b.draft, `${'k'.repeat(21)}2`);
  const c = add(db, `INSERT INTO drafts (slug, title, closes_at, created_at, updated_at) VALUES ('BCDFGHJKM4', 'Cube day', ?1, ?2, ?2)`, CLOSES, NOW);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM drafts WHERE door_code IS NULL AND id IN (?1, ?2)`, a.draft, c), 2);
});

test('indexes: the other unique rules refuse a second row', () => {
  const db = draftsDb();
  const a = night(db, 2, true);
  const b = night(db, 3);
  const cinder = add(db, `INSERT INTO draft_cubes (draft_id, cube_name, created_at) VALUES (?1, 'Cinder', ?2)`, a.draft, NOW);
  const action = `INSERT INTO draft_actions (draft_id, action_key, kind, actor, base_version, version_after, body_hash, created_at) VALUES (?1, 'action-key-0000001', 'ballot', 'player', 1, 2, 'body-hash', ?2)`;
  write(db, action, a.draft, NOW);
  write(db, `INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, 'player-key', 1)`, HOUR);
  const pod = `INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, state, engine, length_ms, remaining_ms, changed_version, created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, '{}', 1, 1, 1, 1, ?5, ?5)`;
  // What a second row would repeat, the key that refuses it, and the row.
  const twice: [string, string, string, unknown[]][] = [
    ['a slug', 'drafts.slug', `INSERT INTO drafts (slug, title, closes_at, created_at, updated_at) VALUES ('BCDFGHJKM2', 'Cube night', ?1, ?1, ?1)`, [NOW]],
    ['a host token, in any draft', 'draft_hosts.token_hash', `INSERT INTO draft_hosts (draft_id, token_hash, created_at) VALUES (?1, 'host-hash-2', ?2)`, [b.draft, NOW]],
    [
      'a handle key in one draft',
      'draft_players.draft_id, draft_players.handle_key',
      `INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?1, 'ASH', 'ash', 1, ?2, ?2)`,
      [a.draft, NOW],
    ],
    [
      'a flight number in one draft',
      'draft_flights.draft_id, draft_flights.number',
      `INSERT INTO draft_flights (draft_id, number, seed, changed_version, proposal_version, overrides_version, created_at, updated_at) VALUES (?1, 1, 1, 1, 1, 1, ?2, ?2)`,
      [a.draft, NOW],
    ],
    ['a table number in one flight', 'draft_pods.flight_id, draft_pods.table_number', pod, [a.draft, a.flight, 1, cinder, NOW]],
    ['one Cube at two tables of a flight', 'draft_pods.draft_id, draft_pods.flight_id, draft_pods.draft_cube_id', pod, [a.draft, a.flight, 3, a.cubes[0], NOW]],
    [
      'a second entry for a player in a flight',
      'draft_entries.flight_id, draft_entries.player_id',
      `INSERT INTO draft_entries (draft_id, flight_id, player_id, changed_version, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?4)`,
      [a.draft, a.flight, a.players[0], NOW],
    ],
    [
      'a second seat for a player in a flight',
      'draft_seats.flight_id, draft_seats.player_id',
      `INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`,
      [a.draft, a.flight, a.pods[1], a.players[0], NOW],
    ],
    ['an action key in one draft', 'draft_actions.draft_id, draft_actions.action_key', action, [a.draft, NOW]],
    ['a limiter row for one key and hour', 'draft_limits.window_start, draft_limits.key_hash', `INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, 'player-key', 1)`, [HOUR]],
    ['a second marker row', 'draft_meta.name', `INSERT INTO draft_meta (name, value) VALUES ('environment', 'production')`, []],
  ];
  for (const [what, key, sql, values] of twice) assert.equal(fails(() => write(db, sql, ...values)), `UNIQUE constraint failed: ${key}`, what);
  // The same handle and the same action key are fine in another draft.
  write(db, `INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?1, 'Dee', 'dee', 1, ?2, ?2)`, a.draft, NOW);
  write(db, `INSERT INTO draft_players (draft_id, handle, handle_key, changed_version, created_at, updated_at) VALUES (?1, 'Dee', 'dee', 1, ?2, ?2)`, b.draft, NOW);
  write(db, action, b.draft, NOW);
});

// ---------- query plans ----------

/** Close sets running timers idle (section 2), keeping the time left: whole milliseconds from now to ends_at, never below 0. */
const CLOSE_TIMERS = `UPDATE draft_pods
  SET timer_state = 'idle', remaining_ms = max(0, CAST(round((julianday(ends_at) - julianday(?2)) * 86400000) AS INTEGER)), ends_at = NULL
  WHERE draft_id = ?1 AND timer_state = 'running'`;

/** The statements the server repeats (DATA-AND-API.md sections 3, 5, 8 and 9), as the build will write them. */
const REPEATED: [string, string][] = [
  ['poll', `SELECT version, status, closes_at, closed_at, player_count FROM drafts WHERE slug = ?1`],
  ['load by slug', `SELECT id, version, status, (SELECT value FROM draft_meta WHERE name = 'environment') AS marker FROM drafts WHERE slug = ?1`],
  ['door code', `SELECT id, slug FROM drafts WHERE door_code = ?1 AND status = 'live'`],
  ['door key', `SELECT id, slug FROM drafts WHERE door_key = ?1 AND status = 'live'`],
  ['host link', `SELECT id, role, revoked_at FROM draft_hosts WHERE token_hash = ?1 AND draft_id = ?2`],
  ['hold by device', `SELECT id, player_id, contested FROM draft_holds WHERE draft_id = ?1 AND device_hash = ?2 AND released_at IS NULL`],
  ['action by key', `SELECT body_hash, version_after FROM draft_actions WHERE draft_id = ?1 AND action_key = ?2`],
  ['log', `SELECT id, kind, actor, detail, created_at FROM draft_actions WHERE draft_id = ?1 ORDER BY id DESC LIMIT 30`],
  ['flags', `SELECT id, kind, flag, player_id FROM draft_actions WHERE draft_id = ?1 AND flag IS NOT NULL ORDER BY id DESC LIMIT 20`],
  ['handle owner', `SELECT id FROM draft_players WHERE draft_id = ?1 AND handle_key = ?2`],
  ['players', `SELECT id, handle, added_by, priority, locked FROM draft_players WHERE draft_id = ?1 ORDER BY id`],
  ['players by slug', `SELECT id, handle FROM draft_players WHERE draft_id = (SELECT id FROM drafts WHERE slug = ?1)`],
  ['live holds of a player', `SELECT COUNT(*) FROM draft_holds WHERE draft_id = ?1 AND player_id = ?2 AND released_at IS NULL`],
  [
    'holds',
    `SELECT id, player_id, how, contested, platform, released_at FROM draft_holds WHERE draft_id = ?1 AND released_at IS NULL
     UNION ALL
     SELECT * FROM (SELECT id, player_id, how, contested, platform, released_at FROM draft_holds WHERE draft_id = ?1 AND released_at IS NOT NULL
                    ORDER BY released_at DESC, id DESC LIMIT 30)
     ORDER BY id`,
  ],
  ['links', `SELECT id, role, label, how, revoked_at FROM draft_hosts WHERE draft_id = ?1`],
  ['Cubes', `SELECT id, cube_id, cube_name, cube_owner FROM draft_cubes WHERE draft_id = ?1 ORDER BY id`],
  ['flights', `SELECT id, number, status, proposal_stale, lineup_by FROM draft_flights WHERE draft_id = ?1 ORDER BY number`],
  ['entries', `SELECT flight_id, player_id, ranking, avoid FROM draft_entries WHERE draft_id = ?1`],
  ['my entries', `SELECT flight_id, ranking, avoid FROM draft_entries WHERE draft_id = ?1 AND player_id = ?2`],
  ['pods', `SELECT id, flight_id, table_number, state, timer_state, ends_at FROM draft_pods WHERE draft_id = ?1 ORDER BY flight_id, table_number`],
  ['seats', `SELECT pod_id, player_id FROM draft_seats WHERE draft_id = ?1`],
  ['my seats', `SELECT pod_id, rank, avoided, carry, reason FROM draft_seats WHERE draft_id = ?1 AND player_id = ?2`],
  ['seats of a pod', `SELECT player_id, reason FROM draft_seats WHERE draft_id = ?1 AND pod_id = ?2`],
  ['recent errors', `SELECT COUNT(*) FROM draft_errors WHERE draft_id = ?1 AND created_at > ?2`],
  // Guard lines (section 5), each on its own.
  ['line env', `SELECT (SELECT value FROM draft_meta WHERE name = 'environment') = ?1`],
  ['line live', `SELECT EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND status = 'live' AND closes_at > ?2)`],
  ['line fixable', `SELECT EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND ((status = 'live' AND closes_at > ?2) OR (status = 'closed' AND closed_at > ?3)))`],
  ['line whole', `SELECT (SELECT version FROM drafts WHERE id = ?1) = ?2`],
  ['line draft stamp', `SELECT (SELECT changed_version FROM drafts WHERE id = ?1) = ?2`],
  ['line player stamp', `SELECT (SELECT changed_version FROM draft_players WHERE id = ?2 AND draft_id = ?1) = ?3`],
  [
    'line flight stamps',
    `SELECT (SELECT changed_version FROM draft_flights WHERE id = ?2 AND draft_id = ?1) = ?3
        AND (SELECT proposal_version FROM draft_flights WHERE id = ?2 AND draft_id = ?1) = ?4
        AND (SELECT overrides_version FROM draft_flights WHERE id = ?2 AND draft_id = ?1) = ?5`,
  ],
  ['line pod stamp', `SELECT (SELECT changed_version FROM draft_pods WHERE id = ?2 AND draft_id = ?1) = ?3`],
  ['line entry stamp', `SELECT (SELECT changed_version FROM draft_entries WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ?1) = ?4`],
  ['line entry exists', `SELECT EXISTS (SELECT 1 FROM draft_entries WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ?1)`],
  ['line host', `SELECT EXISTS (SELECT 1 FROM draft_hosts WHERE id = ?2 AND draft_id = ?1 AND revoked_at IS NULL AND role = 'host')`],
  ['line hold', `SELECT EXISTS (SELECT 1 FROM draft_holds WHERE id = ?2 AND draft_id = ?1 AND player_id = ?3 AND released_at IS NULL AND contested = 0)`],
  ['line door code', `SELECT EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND door_open = 1 AND door_code = ?2)`],
  ['line door key', `SELECT EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND door_open = 1 AND door_key = ?2)`],
  ['line flight status', `SELECT (SELECT status FROM draft_flights WHERE id = ?2 AND draft_id = ?1) IN ('open', 'staged')`],
  ['line cap', `SELECT (SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1) < ?2`],
  ['line flood', `SELECT (SELECT COUNT(*) FROM (SELECT 1 FROM draft_actions WHERE draft_id = ?1 AND kind = 'join' AND created_at > ?2 LIMIT 60)) < 60`],
  ['line unseated', `SELECT NOT EXISTS (SELECT 1 FROM draft_seats WHERE draft_id = ?1 AND player_id IN (SELECT CAST(value AS INTEGER) FROM json_each(?2)))`],
  ['line players exist', `SELECT (SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1 AND id IN (SELECT CAST(value AS INTEGER) FROM json_each(?2))) = ?3`],
  ['line unlocked', `SELECT (SELECT locked FROM draft_players WHERE id = ?2 AND draft_id = ?1) = 0`],
  ['line hold room', `SELECT (SELECT COUNT(*) FROM draft_holds WHERE draft_id = ?1 AND player_id = ?2 AND released_at IS NULL) < 4`],
  [
    'line link room',
    `SELECT (SELECT COUNT(*) FROM draft_hosts WHERE draft_id = ?1 AND role = 'cohost' AND revoked_at IS NULL) < 6 AND (SELECT COUNT(*) FROM draft_hosts WHERE draft_id = ?1) < 20`,
  ],
  ['line Cube room', `SELECT (SELECT COUNT(*) FROM draft_cubes WHERE draft_id = ?1) < 12`],
  ['line Cube free', `SELECT NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND draft_cube_id = ?2)`],
  ['line Cube free in flight', `SELECT NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND flight_id = ?2 AND draft_cube_id = ?3)`],
  ['line no pods', `SELECT NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1)`],
  ['line flight unstarted', `SELECT NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND flight_id = ?2 AND json_array_length(state, '$.rounds') > 0)`],
  ['line timer', `SELECT (SELECT timer_round = ?3 AND timer_state = ?4 AND ends_at IS ?5 AND remaining_ms = ?6 FROM draft_pods WHERE id = ?2 AND draft_id = ?1)`],
  ['line limit', `SELECT (SELECT count FROM draft_limits WHERE window_start = ?1 AND key_hash = ?2) <= ?3`],
  // The write batch (section 5).
  ['limiter upsert', `INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, ?2, 1) ON CONFLICT (window_start, key_hash) DO UPDATE SET count = count + 1 RETURNING count`],
  [
    'guard',
    `INSERT INTO draft_actions (draft_id, action_key, kind, actor, player_id, hold_id, host_id, flight_id, pod_id,
                               base_version, version_after, body_hash, detail, flag, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9,
       (SELECT ?10 WHERE (SELECT value FROM draft_meta WHERE name = 'environment') = ?11
                     AND EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND status = 'live' AND closes_at > ?15)
                     AND (SELECT changed_version FROM draft_pods WHERE id = ?16 AND draft_id = ?1) = ?17),
       (SELECT version + 1 FROM drafts WHERE id = ?1),
       ?12, ?13, ?14, ?15)`,
  ],
  ['bump', `UPDATE drafts SET version = version + 1, updated_at = ?2, closes_at = CASE WHEN status = 'live' AND closes_at < ?3 THEN min(?4, ?5) ELSE closes_at END WHERE id = ?1`],
  ['stamp a flight', `UPDATE draft_flights SET changed_version = (SELECT version FROM drafts WHERE id = ?1) WHERE id = ?2 AND draft_id = ?1`],
  ['mark a staging stale', `UPDATE draft_flights SET proposal_stale = 1, changed_version = (SELECT version FROM drafts WHERE id = ?1) WHERE id = ?2 AND draft_id = ?1 AND status = 'staged'`],
  ['recount players', `UPDATE drafts SET player_count = (SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1) WHERE id = ?1`],
  ['ballot', `UPDATE draft_entries SET ranking = ?4, avoid = ?5, changed_version = (SELECT version FROM drafts WHERE id = ?1) WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ?1`],
  ['pod state', `UPDATE draft_pods SET state = ?3, status = ?4, changed_version = (SELECT version FROM drafts WHERE id = ?1) WHERE id = ?2 AND draft_id = ?1`],
  ['release a hold', `UPDATE draft_holds SET released_at = ?3, released_by = 'self' WHERE id = ?2 AND draft_id = ?1`],
  ['limiter give back', `UPDATE draft_limits SET count = count - 1 WHERE window_start = ?1 AND key_hash = ?2 AND count > 0`],
  // Fire (section 7): pods and seats from JSON lists, then each seated player's carried priority.
  [
    'fire: pods',
    `INSERT INTO draft_pods (draft_id, flight_id, table_number, draft_cube_id, state, engine, length_ms, remaining_ms, changed_version, created_at, updated_at)
     SELECT ?1, ?2, json_extract(value, '$.table'), json_extract(value, '$.cube'), json_extract(value, '$.state'), ?3, ?4, ?4,
            (SELECT version FROM drafts WHERE id = ?1), ?5, ?5
     FROM json_each(?6)`,
  ],
  [
    'fire: seats',
    `INSERT INTO draft_seats (draft_id, flight_id, pod_id, player_id, rank, avoided, carry, reason, created_at)
     SELECT ?1, ?2, p.id, json_extract(r.value, '$.player'), json_extract(r.value, '$.rank'), json_extract(r.value, '$.avoided'),
            json_extract(r.value, '$.carry'), json_extract(r.value, '$.reason'), ?4
     FROM json_each(?3) AS r JOIN draft_pods AS p ON p.flight_id = ?2 AND p.table_number = json_extract(r.value, '$.table')`,
  ],
  [
    'fire: priority',
    `UPDATE draft_players
     SET priority = (SELECT json_extract(value, '$.carry') FROM json_each(?2) WHERE json_extract(value, '$.player') = draft_players.id),
         changed_version = (SELECT version FROM drafts WHERE id = ?1)
     WHERE draft_id = ?1 AND id IN (SELECT json_extract(value, '$.player') FROM json_each(?2))`,
  ],
  [
    'finish the flight',
    `UPDATE draft_flights SET status = 'finished', finished_at = ?3, changed_version = (SELECT version FROM drafts WHERE id = ?1)
     WHERE id = ?2 AND draft_id = ?1 AND NOT EXISTS (SELECT 1 FROM draft_pods WHERE flight_id = ?2 AND status <> 'finished')`,
  ],
  ['owner delete', `DELETE FROM drafts WHERE id = ?1 AND (SELECT value FROM draft_meta WHERE name = 'environment') = ?2`],
  // Close and clean-up (sections 2, 4 and 9).
  ['close the draft', `UPDATE drafts SET status = 'closed', closed_at = ?2, door_code = NULL, door_key = NULL, door_open = 0 WHERE id = ?1 AND status = 'live'`],
  ['close: ballots', `UPDATE draft_entries SET ranking = NULL, avoid = NULL, entered_by = NULL WHERE draft_id = ?1`],
  ['close: seats', `UPDATE draft_seats SET rank = NULL, avoided = NULL, carry = NULL, reason = NULL WHERE draft_id = ?1`],
  ['close: priority', `UPDATE draft_players SET priority = 0 WHERE draft_id = ?1 AND priority <> 0`],
  [
    'close: staging',
    `UPDATE draft_flights SET proposal = NULL, lineup = NULL, locks = NULL, featured = NULL, pod_count = NULL, lineup_by = NULL,
       summary = json_set(summary, '$.notes', json('[]')) WHERE draft_id = ?1`,
  ],
  ['close: unfired flights', `DELETE FROM draft_flights WHERE draft_id = ?1 AND status IN ('open', 'staged')`],
  ['close: timers', CLOSE_TIMERS],
  ['clean-up: due to close', `SELECT id FROM drafts WHERE status = 'live' AND closes_at <= ?1 ORDER BY closes_at LIMIT 10`],
  ['clean-up: due to freeze', `SELECT id FROM drafts WHERE status = 'closed' AND closed_at <= ?1 ORDER BY closed_at LIMIT 10`],
  ['freeze: holds', `DELETE FROM draft_holds WHERE draft_id = ?1`],
  ['freeze: links', `DELETE FROM draft_hosts WHERE draft_id = ?1`],
  ['freeze: the status', `UPDATE drafts SET status = 'frozen', version = version + 1, updated_at = ?2 WHERE id = ?1 AND status = 'closed'`],
  ['freeze: delete a draft that never fired, or a practice', `DELETE FROM drafts WHERE id = ?1 AND (is_practice = 1 OR NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1))`],
  ['clean-up: limiter', `DELETE FROM draft_limits WHERE window_start < ?1`],
  [
    'error insert',
    `INSERT INTO draft_errors (route, code, detail, draft_id, created_at)
     SELECT ?1, 'thrown', ?2, ?3, ?4 WHERE (SELECT value FROM draft_meta WHERE name = 'environment') = ?5`,
  ],
  ['error trim', `DELETE FROM draft_errors WHERE id <= (SELECT max(id) FROM draft_errors) - 500`],
];

/** The query plan of a statement, one line each, with every parameter set to 1. */
const planOf = (db: DraftsTestDb, sql: string): string[] =>
  db.rows(`EXPLAIN QUERY PLAN ${sql}`, ...Array.from({ length: scanSql(sql).parameters }, () => 1)).map((row) => String(row.detail));

/**
 * Plan lines that read a whole table. A scan of the one constant row, of a JSON list from the request (json_each), or
 * of the rows a subquery in FROM made (`SCAN (subquery-2)`, whose own lines show how it read them) reads no table.
 */
const tableScans = (plan: string[]): string[] =>
  plan.filter((line) => line.startsWith('SCAN ') && line !== 'SCAN CONSTANT ROW' && !line.includes(' VIRTUAL TABLE') && !/^SCAN \(subquery-\d+\)$/.test(line));

test('plans: every statement the server repeats searches an index and scans no drafts table', () => {
  const db = draftsDb();
  assert.equal(REPEATED.length, new Set(REPEATED.map(([name]) => name)).size, 'each statement once');
  for (const [name, sql] of REPEATED) {
    const plan = planOf(db, sql);
    assert.deepEqual(tableScans(plan), [], `${name}: ${plan.join(' | ')}`);
    if (/\bWHERE\b/.test(sql)) assert.ok(plan.some((line) => line.startsWith('SEARCH ')), `${name}: ${plan.join(' | ')}`);
  }
  // The check is real: a lookup no index serves is caught.
  assert.deepEqual(tableScans(planOf(db, `SELECT id FROM drafts WHERE title = ?1`)), ['SCAN drafts']);
  assert.deepEqual(tableScans(planOf(db, `SELECT player_id FROM draft_seats WHERE pod_id = ?1`)), ['SCAN draft_seats']);
  assert.deepEqual(tableScans(planOf(db, `SELECT COUNT(*) FROM (SELECT 1 FROM draft_hosts WHERE label = ?1 LIMIT 5)`)), ['SCAN draft_hosts'], 'a scan inside a subquery');
});

test('plans: the join flood line, as db.ts writes it, reads at most 60 join rows through the partial index draft_actions_joins', () => {
  const db = draftsDb();
  const flood = lines.flood(NOW);
  assert.deepEqual(flood.values, [NOW, 60]);
  const plan = planOf(db, `SELECT ${flood.sql(2)}`);
  assert.ok(plan.includes('SEARCH draft_actions USING COVERING INDEX draft_actions_joins (draft_id=? AND created_at>?)'), plan.join(' | '));
  assert.deepEqual(tableScans(plan), []);
  assert.match(flood.sql(2), /LIMIT \?3\)\) < \?3$/, 'the count stops at the flood size');
  // Why 'join' stays a literal: SQLite uses the partial index only when the kind is 'join'. A bound kind reaches it only
  // once 'join' is bound (SQLite plans the statement again for the value), so a plan made with any other value, such as
  // these placeholders, misses it. The literal keeps the index in every plan.
  const bound = planOf(db, `SELECT COUNT(*) FROM draft_actions WHERE draft_id = ?1 AND kind = ?2 AND created_at > ?3`);
  assert.ok(!bound.some((line) => line.includes('draft_actions_joins')), bound.join(' | '));
});

/** The owner list's reads of the newest rows: they walk the ids backwards with no sort and stop after LIMIT rows. */
const NEWEST = /^SELECT [a-z_, ]+ FROM (drafts|draft_errors) ORDER BY id DESC LIMIT \d+$/;

test('plans: every statement view.ts, db.ts, limits.ts, log.ts and cleanup.ts make searches an index; only the owner list reads its newest rows by id', async (t) => {
  t.mock.method(console, 'error', () => {});
  const base = draftsDb();
  const env = { WWP_HASH_SALT: 'test-salt' };
  const at = new Date('2026-12-11T00:00:00.000Z');
  const stamp = at.toISOString();
  const weekAgo = '2026-12-04T00:00:00.000Z';
  // Two live drafts past their close, a fired one closed 8 days ago, and one that never fired, closed 8 days ago.
  const live = night(base, 1);
  night(base, 2, true);
  for (const n of [3, 4]) write(base, `UPDATE drafts SET status = 'closed', closed_at = '2026-12-03T00:00:00.000Z' WHERE id = ?1`, night(base, n, n === 3).draft);

  // Every text prepared through `db`, by the module that made it.
  const made = new Map<string, Set<string>>();
  let maker = '';
  const db = {
    ...base,
    prepare: (sql: string) => {
      made.set(sql, (made.get(sql) ?? new Set()).add(maker));
      return base.prepare(sql);
    },
  };
  const token = 'Ab3_Cd4-Ef5_Gh6-Ij7_Kl8-Mn9_Op0-Qr1_St2-Uv3';

  maker = 'view.ts';
  assert.deepEqual(await readSnapshot(db, env, 'preview', 'BCDFGHJKM1', { deviceToken: token, hostToken: token }, at), { error: 'host' });
  await versionAnswer(db, env, 'BCDFGHJKM1', at);
  await ownerRows(db, 'preview', at);

  maker = 'db.ts';
  const ids = { player: String(live.players[0]), flight: String(live.flight), pod: '1', cube: String(live.cubes[0]) };
  const compare: Compared[] = [
    { scope: 'draft' },
    { scope: 'player', playerId: ids.player },
    { scope: 'flight', flightId: ids.flight },
    { scope: 'proposal', flightId: ids.flight },
    { scope: 'overrides', flightId: ids.flight },
    { scope: 'flight-status', flightId: ids.flight },
    { scope: 'entry', flightId: ids.flight, playerId: ids.player },
    { scope: 'pod', podId: ids.pod },
    { scope: 'timer', podId: ids.pod },
  ];
  const action: WriteAction = { kind: 'report', actionId: 'plans-action-000001', bodyHash: 'b'.repeat(64), mode: 'fresh', compare };
  const actors: Actor[] = [
    { as: 'hold', deviceHash: 'device-1-0', clean: true },
    { as: 'device', deviceHash: 'device-1-0', limit: null },
    { as: 'host', tokenHash: 'host-hash-1', hostRole: true },
    { as: 'rescue' },
  ];
  for (const actor of actors) await db.batch(loadStatements(db, 'BCDFGHJKM1', actor, action));
  const limit = await limitOf(env, 'player', '1', at);
  const every: Record<string, Line[]> = {
    live: [lines.live(stamp)],
    fixable: [lines.fixable(stamp, weekAgo)],
    closeDue: [lines.closeDue(stamp)],
    freezeDue: [lines.freezeDue(weekAgo)],
    whole: [lines.whole(12)],
    host: [lines.host('1', true), lines.host('1', false)],
    hold: [lines.hold('1', ids.player, true), lines.hold('1', ids.player, false)],
    limit: [lines.limit(limit)],
    doorCode: [lines.doorCode('BCDF1')],
    doorKey: [lines.doorKey('k'.repeat(22))],
    doorOpen: [lines.doorOpen()],
    flightStatus: [lines.flightStatus(ids.flight, ['open', 'staged'])],
    cap: [lines.cap(120)],
    flood: [lines.flood(stamp)],
    unseated: [lines.unseated([ids.player])],
    playersExist: [lines.playersExist([ids.player])],
    unlocked: [lines.unlocked(ids.player)],
    holdRoom: [lines.holdRoom(ids.player)],
    linkRoom: [lines.linkRoom()],
    cubeRoom: [lines.cubeRoom()],
    cubesExist: [lines.cubesExist([ids.cube])],
    cubeFree: [lines.cubeFree(ids.cube)],
    cubeFreeInFlight: [lines.cubeFreeInFlight(ids.flight, ids.cube)],
    flightPods: [lines.flightPods(ids.flight, 3)],
    noPods: [lines.noPods()],
    flightUnstarted: [lines.flightUnstarted(ids.flight)],
    entryExists: [lines.entryExists(ids.flight, ids.player)],
  };
  assert.deepEqual(Object.keys(every).sort(), Object.keys(lines).sort(), 'every line builder');
  const loaded = (item: Compared) => (item.scope === 'timer' ? { round: 1, state: 'running', endsAt: stamp, remainingMs: 1 } : item.scope === 'flight-status' ? 'running' : 3);
  const all = [...Object.values(every).flat(), ...compare.map((item) => comparedLine(item, loaded(item)))];
  const row = { draftId: live.draft, actionKey: action.actionId, kind: 'report', actor: 'player' as const, playerId: null, holdId: null, hostId: null, flightId: null, podId: null };
  guard(db, { ...row, base: 12, environment: 'preview', bodyHash: action.bodyHash, detail: '{}', flag: null, now: stamp }, all);
  for (const one of all) await db.batch([lineRead(db, live.draft, one)]);
  bump(db, live.draft, at, closeCapOf(NOW));
  for (const scope of compare) if (scope.scope !== 'flight-status' && scope.scope !== 'timer') stampStatement(db, live.draft, scope);
  stampStatement(db, live.draft, { scope: 'flight', flightId: ids.flight, stale: true });
  recountPlayers(db, live.draft);
  holdSeen(db, live.draft, '1', stamp);
  for (const field of ['playerId', 'cubeId', 'hostId'] as const) newIdDetail(db, live.draft, action.actionId, field);

  maker = 'limits.ts';
  await db.batch([limitUpsert(db, limit), limitRead(db, limit)]);
  for (const kind of ['door', 'key', 'join', 'create'] as const) {
    const reservation = await reserve(db, env, kind, '203.0.113.7', at, 'preview');
    if ('keys' in reservation) await giveBack(db, reservation);
  }

  maker = 'log.ts';
  await logError(db, 'GET /api/drafts/:slug', new Error('a plan check'), live.draft, at, 'preview', []);

  maker = 'cleanup.ts';
  closePlan(db, live.draft, at);
  assert.deepEqual(await cleanUp(db, at, 'preview'), { closed: 2, frozen: 1, deleted: 1 }, 'clean-up ran every path');

  const byModule = (name: string) => [...made].filter(([, from]) => from.has(name)).length;
  assert.deepEqual(
    ['view.ts', 'db.ts', 'limits.ts', 'log.ts', 'cleanup.ts'].map((name) => byModule(name) > 0),
    [true, true, true, true, true],
    'each module made statements',
  );
  let newest = 0;
  for (const sql of made.keys()) {
    const plan = planOf(base, sql);
    const named = `${[...(made.get(sql) ?? [])].join(', ')}: ${sql.replace(/\s+/g, ' ')}\n  ${plan.join(' | ')}`;
    const owner = NEWEST.exec(sql);
    if (owner) {
      assert.deepEqual(plan, [`SCAN ${owner[1]}`], named);
      newest += 1;
      continue;
    }
    assert.deepEqual(tableScans(plan), [], named);
    if (/\bWHERE\b/.test(sql)) assert.ok(plan.some((line) => line.startsWith('SEARCH ')), named);
  }
  assert.equal(newest, 2, 'the owner list: the newest 50 drafts and the newest 20 errors');
});

// ---------- what close clears ----------

test('close: every field section 4 clears can be cleared in one batch; pods stay, and the summary keeps its totals', async () => {
  const db = draftsDb();
  const a = night(db, 2, true);
  const b = night(db, 3);
  write(db, `UPDATE draft_flights SET pod_count = 2, lineup = ?2, locks = '[]', featured = ?3 WHERE id = ?1`, a.flight, JSON.stringify(a.cubes.map(String)), JSON.stringify({ playerId: String(a.players[0]), cubeId: String(a.cubes[0]) }));
  write(db, `UPDATE draft_flights SET status = 'staged', proposal = '{"engine":1}', proposal_stale = 1 WHERE id = ?1`, b.flight);
  // Table 1's round timer runs, with 10 minutes left at close.
  write(db, `UPDATE draft_pods SET timer_round = 1, timer_state = 'running', ends_at = '2026-12-09T23:10:00.000Z' WHERE id = ?1`, a.pods[0]);
  const pods = db.rows(`SELECT * FROM draft_pods ORDER BY id`);
  const close = (id: number): D1Statement[] => [
    db.prepare(`UPDATE drafts SET status = 'closed', closed_at = ?2, door_code = NULL, door_key = NULL, door_open = 0 WHERE id = ?1 AND status = 'live'`).bind(id, NOW),
    db.prepare(`DELETE FROM draft_flights WHERE draft_id = ?1 AND status IN ('open', 'staged')`).bind(id),
    db.prepare(CLOSE_TIMERS).bind(id, NOW),
    db.prepare(`UPDATE draft_entries SET ranking = NULL, avoid = NULL, entered_by = NULL WHERE draft_id = ?1`).bind(id),
    db.prepare(`UPDATE draft_seats SET rank = NULL, avoided = NULL, carry = NULL, reason = NULL WHERE draft_id = ?1`).bind(id),
    db.prepare(`UPDATE draft_players SET priority = 0 WHERE draft_id = ?1 AND priority <> 0`).bind(id),
    db
      .prepare(
        `UPDATE draft_flights SET proposal = NULL, lineup = NULL, locks = NULL, featured = NULL, pod_count = NULL, lineup_by = NULL,
           summary = json_set(summary, '$.notes', json('[]')) WHERE draft_id = ?1`,
      )
      .bind(id),
  ];
  await db.batch(close(a.draft));
  await db.batch(close(b.draft));

  assert.deepEqual(db.rows(`SELECT status, door_code, door_key, door_open FROM drafts ORDER BY id`), [
    { status: 'closed', door_code: null, door_key: null, door_open: 0 },
    { status: 'closed', door_code: null, door_key: null, door_open: 0 },
  ]);
  assert.deepEqual(db.rows(`SELECT DISTINCT ranking, avoid, entered_by FROM draft_entries`), [{ ranking: null, avoid: null, entered_by: null }]);
  assert.deepEqual(db.rows(`SELECT DISTINCT rank, avoided, carry, reason FROM draft_seats`), [{ rank: null, avoided: null, carry: null, reason: null }]);
  assert.deepEqual(db.rows(`SELECT DISTINCT priority FROM draft_players`), [{ priority: 0 }]);
  assert.deepEqual(db.rows(`SELECT id, proposal, lineup, locks, featured, pod_count, lineup_by, votes, json_extract(summary, '$.totals') AS totals, json_extract(summary, '$.notes') AS notes FROM draft_flights`), [
    {
      id: a.flight,
      proposal: null,
      lineup: null,
      locks: null,
      featured: null,
      pod_count: null,
      lineup_by: null,
      votes: JSON.stringify({ players: 3, ballots: 3, cubes: [] }),
      totals: JSON.stringify({ players: 3, tables: 2, first: 3 }),
      notes: '[]',
    },
  ]);
  // The flight that never fired went with its entries; its players and the fired pods stay,
  // with the running timer idle and its time left kept.
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM draft_entries WHERE draft_id = ?1`, b.draft), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM draft_players WHERE draft_id = ?1`, b.draft), 3);
  assert.deepEqual(db.rows(`SELECT * FROM draft_pods ORDER BY id`), [{ ...pods[0], timer_state: 'idle', ends_at: null, remaining_ms: 600_000 }, pods[1]]);
});

// ---------- the stand-in: batch ----------

test('batch: rows come back for the statements that return them, with what each statement changed', async () => {
  const db = draftsDb();
  const a = night(db, 2);
  const limiter = `INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, ?2, 1) ON CONFLICT (window_start, key_hash) DO UPDATE SET count = count + 1 RETURNING count`;
  const answers = await db.batch([
    db.prepare(limiter).bind(HOUR, 'player-key'),
    db.prepare(limiter).bind(HOUR, 'player-key'),
    db.prepare(`UPDATE drafts SET version = version + 1, updated_at = ?2 WHERE id = ?1`).bind(a.draft, NOW),
    db.prepare(`SELECT version FROM drafts WHERE id = ?1`).bind(a.draft),
    db.prepare(`INSERT INTO draft_cubes (draft_id, cube_name, created_at) VALUES (?1, 'Cinder', ?2) RETURNING cube_name`).bind(a.draft, NOW),
    db.prepare(`UPDATE draft_holds SET released_at = ?2, released_by = 'host' WHERE draft_id = ?1 RETURNING id`).bind(a.draft, NOW),
    db.prepare(`DELETE FROM draft_limits WHERE window_start < ?1 RETURNING key_hash`).bind('2026-12-09T00'),
    db.prepare(`INSERT INTO draft_errors (route, code, created_at) VALUES ('GET /api/drafts/:slug', 'thrown', ?1)`).bind(NOW),
  ]);
  assert.ok(answers.every((answer) => answer.success === true));
  const released = answers[5].results.map((row) => Number(row.id)).sort((x, y) => x - y);
  assert.deepEqual(
    answers.map((answer) => answer.results),
    [[{ count: 1 }], [{ count: 2 }], [], [{ version: 2 }], [{ cube_name: 'Cinder' }], released.map((id) => ({ id })), [], []],
  );
  assert.deepEqual(released, a.holds);
  assert.deepEqual(
    answers.map((answer) => answer.meta.changes),
    [1, 1, 1, 0, 1, 3, 0, 1],
  );
  const cinder = count(db, `SELECT id AS n FROM draft_cubes WHERE cube_name = 'Cinder'`);
  assert.equal(answers[4].meta.last_row_id, cinder);
  assert.equal(answers[7].meta.last_row_id, count(db, `SELECT max(id) AS n FROM draft_errors`));
});

test('batch: one failing statement rolls the whole batch back, the limiter count included', async () => {
  const db = draftsDb();
  const a = night(db, 2);
  // A write batch as section 5 builds it: limiter, guard, bump, stamp, then the write itself.
  const guard = `INSERT INTO draft_actions (draft_id, action_key, kind, actor, player_id, hold_id, host_id, flight_id, pod_id,
                                            base_version, version_after, body_hash, detail, flag, created_at)
                 VALUES (?1, ?2, 'ballot', 'player', ?3, ?4, NULL, ?5, NULL,
                   (SELECT ?6 WHERE (SELECT value FROM draft_meta WHERE name = 'environment') = ?7
                                AND EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND status = 'live' AND closes_at > ?8)
                                AND (SELECT changed_version FROM draft_flights WHERE id = ?5 AND draft_id = ?1) = ?9
                                AND (SELECT count FROM draft_limits WHERE window_start = ?10 AND key_hash = ?11) <= 240),
                   (SELECT version + 1 FROM drafts WHERE id = ?1),
                   'body-hash', '{}', NULL, ?8)`;
  const ballot = (key: string, stamp: number, marker = 'preview') => [
    db
      .prepare(`INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, ?2, 1) ON CONFLICT (window_start, key_hash) DO UPDATE SET count = count + 1 RETURNING count`)
      .bind(HOUR, 'player-key'),
    db.prepare(guard).bind(a.draft, key, a.players[0], a.holds[0], a.flight, 1, marker, NOW, stamp, HOUR, 'player-key'),
    db.prepare(`UPDATE drafts SET version = version + 1, updated_at = ?2 WHERE id = ?1`).bind(a.draft, NOW),
    db.prepare(`UPDATE draft_flights SET changed_version = (SELECT version FROM drafts WHERE id = ?1) WHERE id = ?2 AND draft_id = ?1`).bind(a.draft, a.flight),
    db
      .prepare(`UPDATE draft_entries SET ranking = ?4, changed_version = (SELECT version FROM drafts WHERE id = ?1) WHERE flight_id = ?2 AND player_id = ?3 AND draft_id = ?1`)
      .bind(a.draft, a.flight, a.players[0], '[]'),
  ];
  const start = db.dump();
  const notNull = { message: 'D1_ERROR: NOT NULL constraint failed: draft_actions.base_version: SQLITE_CONSTRAINT' };
  await assert.rejects(db.batch(ballot('action-key-0000001', 0)), notNull, 'a stale stamp');
  await assert.rejects(db.batch(ballot('action-key-0000001', 1, 'production')), notNull, 'the wrong marker');
  assert.deepEqual(db.dump(), start);

  const landed = await db.batch(ballot('action-key-0000001', 1));
  assert.deepEqual(landed[0].results, [{ count: 1 }]);
  assert.deepEqual(db.rows(`SELECT version FROM drafts WHERE id = ?1`, a.draft), [{ version: 2 }]);
  assert.deepEqual(db.rows(`SELECT base_version, version_after FROM draft_actions`), [{ base_version: 1, version_after: 2 }]);
  assert.deepEqual(db.rows(`SELECT changed_version, ranking FROM draft_entries WHERE player_id = ?1`, a.players[0]), [{ changed_version: 2, ranking: '[]' }]);

  const after = db.dump();
  await assert.rejects(db.batch(ballot('action-key-0000001', 2)), { message: /^D1_ERROR: UNIQUE constraint failed: draft_actions\.draft_id, draft_actions\.action_key: SQLITE_CONSTRAINT$/ }, 'a repeated action id');
  db.exec(`UPDATE draft_limits SET count = 240`);
  const full = db.dump();
  await assert.rejects(db.batch(ballot('action-key-0000002', 2)), notNull, 'the 241st write in the hour');
  assert.deepEqual(db.dump(), full);
  db.exec(`UPDATE draft_limits SET count = 1`);
  assert.deepEqual(db.dump(), after);
  // A statement the stand-in refuses, or SQL that cannot run, undoes the batch the same way.
  await assert.rejects(db.batch([...ballot('action-key-0000003', 2), db.prepare(`SELECT ?1, ?2`).bind(1)]), { message: 'D1_ERROR: Wrong number of parameter bindings for SQL query.' });
  await assert.rejects(db.batch([...ballot('action-key-0000003', 2), db.prepare(`SELECT missing_column FROM drafts`)]), { message: 'D1_ERROR: no such column: missing_column: SQLITE_ERROR' });
  assert.deepEqual(db.dump(), after);
  // And the database is not left inside a transaction.
  await db.batch(ballot('action-key-0000003', 2));
  assert.deepEqual(db.rows(`SELECT version FROM drafts WHERE id = ?1`, a.draft), [{ version: 3 }]);
});

test('batch: only statements made by prepare() are taken, from any stand-in, as on D1', async () => {
  const db = draftsDb();
  const other = draftsDb();
  await assert.rejects(db.batch([{ bind: () => null } as unknown as D1Statement]), { name: 'TypeError' });
  const answers = await db.batch([other.prepare(`SELECT COUNT(*) AS n FROM draft_meta`)]);
  assert.deepEqual(answers[0].results, [{ n: 1 }]);
  await assert.rejects(db.batch([]), { message: 'D1_ERROR: batch() was given no statements.' });
});

test('errors: they read as D1 words them, with the SQLite error as the cause', async () => {
  const db = draftsDb();
  const a = night(db, 2, true);
  const slug = db.prepare(`INSERT INTO drafts (slug, title, closes_at, created_at, updated_at) VALUES ('BCDFGHJKM2', 'Cube night', ?1, ?1, ?1)`).bind(NOW);
  const err = await slug.run().then(
    () => null,
    (e: Error) => e,
  );
  assert.ok(err instanceof Error);
  assert.equal(err.message, 'D1_ERROR: UNIQUE constraint failed: drafts.slug: SQLITE_CONSTRAINT');
  assert.equal((err.cause as Error).message, 'UNIQUE constraint failed: drafts.slug');
  await assert.rejects(db.prepare(`DELETE FROM draft_players WHERE id = ?1`).bind(a.players[0]).run(), { message: 'D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT' });
  await assert.rejects(db.prepare(`INSERT INTO draft_hosts (draft_id, token_hash, created_at) VALUES (99, 'h', ?1)`).bind(NOW).run(), {
    message: 'D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT',
  });
  await assert.rejects(db.prepare(`SELEC 1`).first(), { message: /^D1_ERROR: near "SELEC": syntax error/ });
});

// ---------- the stand-in: single statements and binding ----------

test('statements: first, all and run answer as D1 does', async () => {
  const db = draftsDb();
  const a = night(db, 2);
  const handles = db.prepare(`SELECT handle FROM draft_players WHERE draft_id = ?1 ORDER BY id`);
  assert.deepEqual(await handles.bind(a.draft).first(), { handle: 'Ash' });
  assert.equal(await handles.bind(999).first(), null);
  const all = await handles.bind(a.draft).all();
  assert.deepEqual(all.results, [{ handle: 'Ash' }, { handle: 'Bay' }, { handle: 'Cam' }]);
  assert.deepEqual([all.success, all.meta.changes], [true, 0]);
  // run() is all() under another name on D1: rows when the statement has them.
  assert.deepEqual((await handles.bind(a.draft).run()).results.length, 3);
  const renamed = await db.prepare(`UPDATE drafts SET title = ?2 WHERE id = ?1`).bind(a.draft, 'Cube day').run();
  assert.deepEqual([renamed.results, renamed.meta.changes], [[], 1]);
  const added = await db.prepare(`INSERT INTO draft_cubes (draft_id, cube_name, created_at) VALUES (?1, 'Cinder', ?2) RETURNING id`).bind(a.draft, NOW).first();
  assert.deepEqual(added, { id: count(db, `SELECT id AS n FROM draft_cubes WHERE cube_name = 'Cinder'`) });
  assert.equal(await db.prepare(`UPDATE drafts SET title = 'Cube night' WHERE id = ?1`).bind(a.draft).first(), null);
  // bind() makes a new statement and leaves the first as it was.
  const unbound = db.prepare(`SELECT ?1 AS value`);
  assert.deepEqual(await unbound.bind('Ash').first(), { value: 'Ash' });
  await assert.rejects(unbound.first(), { message: 'D1_ERROR: Wrong number of parameter bindings for SQL query.' });
});

test('binding: values bind as D1 binds them, and D1 refuses the rest at bind()', async () => {
  const db = draftsDb();
  const probe = (value: unknown) => db.prepare(`SELECT typeof(?1) AS type, ?1 AS value`).bind(value).first();
  assert.deepEqual(await probe(5), { type: 'integer', value: 5 });
  assert.deepEqual(await probe(-3), { type: 'integer', value: -3 });
  assert.deepEqual(await probe(4294967295), { type: 'integer', value: 4294967295 });
  assert.deepEqual(await probe(2.5), { type: 'real', value: 2.5 });
  assert.deepEqual(await probe(true), { type: 'integer', value: 1 });
  assert.deepEqual(await probe(false), { type: 'integer', value: 0 });
  assert.deepEqual(await probe('Ash'), { type: 'text', value: 'Ash' });
  assert.deepEqual(await probe(null), { type: 'null', value: null });
  assert.equal((await probe(new Uint8Array([1, 2, 3])))?.type, 'blob');
  assert.equal((await probe([1, 2, 3]))?.type, 'blob');
  // Whole numbers stay whole inside SQL, as on D1: JSON and joined text show no ".0".
  assert.deepEqual(await db.prepare(`SELECT json_array(?1, ?2) AS list, 'system-close-' || ?1 AS key`).bind(5, 2.5).first(), { list: '[5,2.5]', key: 'system-close-5' });
  const refused: [string, unknown][] = [
    ['undefined', undefined],
    ['object', {}],
    ['object', [1, 'Ash']],
    ['bigint', 10n],
    ['symbol', Symbol('Ash')],
    ['function', () => 1],
  ];
  for (const [type, value] of refused) {
    assert.throws(() => db.prepare(`SELECT ?1`).bind(value), { message: new RegExp(`^D1_TYPE_ERROR: Type '${type}' not supported for value `) }, type);
  }
});

test('binding: a statement takes exactly one value per parameter, at most 100, in one statement of at most 100 KB', async () => {
  const db = draftsDb();
  const one = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).first();
  const wrong = { message: 'D1_ERROR: Wrong number of parameter bindings for SQL query.' };
  await assert.rejects(one(`SELECT ?1 AS a, ?2 AS b`, 1), wrong);
  await assert.rejects(one(`SELECT ?1 AS a`, 1, 2), wrong);
  await assert.rejects(one(`SELECT :name AS a`, 1), wrong);
  assert.deepEqual(await one(`SELECT ?1 + ?1 AS a`, 2), { a: 4 });
  assert.deepEqual(await one(`SELECT ? AS a, ? AS b`, 1, 2), { a: 1, b: 2 });
  assert.deepEqual(await one(`SELECT ?2 AS b`, 1, 2), { b: 2 });
  assert.deepEqual(await one(`SELECT '?' AS q, ?1 AS a -- why ?\n`, 7), { q: '?', a: 7 });
  assert.deepEqual(await one(`SELECT /* ?5 */ ?1 AS "a?"`, 7), { 'a?': 7 });
  const hundred = Array.from({ length: 100 }, (_, i) => `?${i + 1}`).join(', ');
  const list = await one(`SELECT json_array(${hundred}) AS list`, ...Array.from({ length: 100 }, (_, i) => i));
  assert.equal(JSON.parse(String(list?.list)).length, 100);
  await assert.rejects(one(`SELECT json_array(${hundred}, ?101) AS list`, ...Array.from({ length: 101 }, (_, i) => i)), { message: /^D1_ERROR: too many SQL variables/ });
  await assert.rejects(one(`SELECT 1 AS a; SELECT 2 AS b`), { message: /one prepared statement runs one SQL statement/ });
  assert.deepEqual(await one(`SELECT 1 AS a; -- that is all\n`), { a: 1 });
  await assert.rejects(one(`  -- nothing here\n`), { message: 'D1_ERROR: No SQL statements detected.' });
  await assert.rejects(one(`SELECT 1 AS a -- ${'x'.repeat(100_000)}`), { message: /^D1_ERROR: statement too long/ });
});

test('binding: scanSql counts parameters and statements as SQLite does', () => {
  const cases: [string, number, number][] = [
    ['SELECT 1', 0, 1],
    ['SELECT ?', 1, 1],
    ['SELECT ?, ?', 2, 1],
    ['SELECT ?3', 3, 1],
    ['SELECT ?2, ?', 3, 1],
    ['SELECT ?1, ?1, ?1', 1, 1],
    ['SELECT ?12 + ?9', 12, 1],
    ['SELECT \'?\', "?", [?], `?` -- ?\n /* ? */', 0, 1],
    ["SELECT 'it''s ?', \"a\"\"?\"", 0, 1],
    ["SELECT json_extract(x, '$.notes') FROM t WHERE a = ?1", 1, 1],
    ['SELECT 1; SELECT ?1', 1, 2],
    ['SELECT 1;;  ;\n', 0, 1],
    ['', 0, 0],
    ['-- only a note', 0, 0],
    ["SELECT 'never closed ?", 0, 1],
  ];
  for (const [sql, parameters, statements] of cases) assert.deepEqual(scanSql(sql), { parameters, statements }, sql);
});

test('types: the stand-in, counted or not, fits where the server takes DRAFTS_DB and where the site takes a D1', async () => {
  // The type checker holds these four assignments to the server's types; at run time they are the same objects.
  const drafts: DraftsD1 = draftsDb();
  const site: D1 = draftsDb();
  const countedDrafts: DraftsD1 = metered(draftsDb());
  const countedSite: D1 = metered(draftsDb());
  for (const db of [drafts, site, countedDrafts, countedSite]) {
    assert.deepEqual(await db.prepare(`SELECT value FROM draft_meta WHERE name = ?1`).bind('environment').first(), { value: 'preview' });
  }
});

test('helpers: rows() answers plain objects, and dump() shows every table', () => {
  const db = draftsDb();
  assert.deepEqual(db.rows(`SELECT ?1 AS a, ?2 AS b`, 1, 'Ash'), [{ a: 1, b: 'Ash' }]);
  const dump = db.dump();
  assert.deepEqual(Object.keys(dump), DRAFT_TABLES);
  assert.deepEqual(dump.draft_meta, [{ name: 'environment', value: 'preview' }]);
});

// ---------- metered ----------

test('metered: counts queries, statements and rows returned, and resets', async () => {
  const db = metered(draftsDb());
  const a = night(db, 2);
  assert.deepEqual([db.meter.queries, db.meter.statements, db.meter.rows], [0, 0, 0], 'raw setup is not counted');
  const players = `SELECT id FROM draft_players WHERE draft_id = ?1`;
  await db.prepare(players).bind(a.draft).first();
  await db.prepare(players).bind(a.draft).all();
  await db.prepare(`UPDATE drafts SET title = ?2 WHERE id = ?1`).bind(a.draft, 'Cube day').run();
  await db.batch([
    db.prepare(`UPDATE drafts SET version = version + 1 WHERE id = ?1`).bind(a.draft),
    db.prepare(`UPDATE draft_holds SET seen_at = ?2 WHERE draft_id = ?1 RETURNING id`).bind(a.draft, NOW),
    db.prepare(`SELECT version FROM drafts WHERE id = ?1`).bind(a.draft),
  ]);
  const { queries, statements, rows, maxValues, sql } = db.meter;
  // first() counts all 3 rows the statement returned, as D1 sends them all.
  assert.deepEqual({ queries, statements, rows, maxValues }, { queries: 4, statements: 6, rows: 3 + 3 + 0 + (0 + 3 + 1), maxValues: 2 });
  assert.equal(sql.length, 6);
  assert.equal(sql[0], players);
  const one = await db.prepare(`SELECT version FROM drafts WHERE id = ?1`).bind(a.draft).first();
  assert.deepEqual([one, db.meter.rows], [{ version: 2 }, 11]);
  db.meter.reset();
  assert.deepEqual([db.meter.queries, db.meter.statements, db.meter.rows, db.meter.maxValues, db.meter.sql], [0, 0, 0, 0, []]);
  // The counted database is the same database.
  await db.prepare(`UPDATE drafts SET title = 'Cube night' WHERE id = ?1`).bind(a.draft).run();
  assert.deepEqual(db.rows(`SELECT title FROM drafts`), [{ title: 'Cube night' }]);
});

test('metered: a statement bound with more than 100 values throws when it would run, and nothing of it runs', async () => {
  // A stub that would take anything shows the meter's own check, apart from the stand-in's.
  const calls: string[] = [];
  const stub = {
    prepare(sql: string): D1Statement {
      const statement: D1Statement = {
        bind: () => statement,
        first: async () => {
          calls.push(`first ${sql}`);
          return null;
        },
        all: async () => {
          calls.push(`all ${sql}`);
          return { results: [] };
        },
        run: async () => {
          calls.push(`run ${sql}`);
          return {};
        },
      };
      return statement;
    },
    batch: async (statements: D1Statement[]) => {
      calls.push(`batch of ${statements.length}`);
      return [];
    },
  };
  const db = metered(stub);
  const values = Array.from({ length: 101 }, (_, i) => i);
  const tooMany = { message: /^D1_ERROR: too many SQL variables, 101 bound/ };
  await assert.rejects(db.prepare(`SELECT 1`).bind(...values).first(), tooMany);
  await assert.rejects(db.prepare(`SELECT 1`).bind(...values).all(), tooMany);
  await assert.rejects(db.prepare(`SELECT 1`).bind(...values).run(), tooMany);
  await assert.rejects(db.batch([db.prepare(`SELECT 1`).bind(1), db.prepare(`SELECT 2`).bind(...values)]), tooMany);
  assert.deepEqual(calls, []);
  assert.deepEqual([db.meter.queries, db.meter.statements], [0, 0]);
  await db.prepare(`SELECT 1`).bind(...values.slice(0, 100)).first();
  assert.deepEqual(calls, ['all SELECT 1']);
  assert.equal(db.meter.maxValues, 100);
  // On the stand-in, D1's own rule refuses it too.
  await assert.rejects(metered(draftsDb()).prepare(`SELECT 1`).bind(...values).first(), tooMany);
});

test('metered: its statements run in any stand-in batch, and its batch runs theirs', async () => {
  const plain = draftsDb();
  const db = metered(plain);
  const counted = db.prepare(`SELECT value FROM draft_meta WHERE name = ?1`).bind('environment');
  assert.deepEqual((await plain.batch([counted]))[0].results, [{ value: 'preview' }]);
  assert.equal(db.meter.queries, 0);
  const answers = await db.batch([plain.prepare(`SELECT COUNT(*) AS n FROM drafts WHERE id > ?1`).bind(0)]);
  assert.deepEqual(answers[0].results, [{ n: 0 }]);
  const { queries, statements, rows, maxValues, sql } = db.meter;
  assert.deepEqual({ queries, statements, rows, maxValues, sql }, { queries: 1, statements: 1, rows: 1, maxValues: 1, sql: [`SELECT COUNT(*) AS n FROM drafts WHERE id > ?1`] });
  // Its 100-value rule holds for theirs too.
  const hundredAndOne = Array.from({ length: 101 }, (_, i) => i);
  await assert.rejects(db.batch([plain.prepare(`SELECT 1`).bind(...hundredAndOne)]), { message: /^D1_ERROR: too many SQL variables, 101 bound/ });
  assert.equal(db.meter.queries, 1);
});

// ---------- timing (reported, never asserted) ----------

test('timing: a fresh drafts database, and a batch of 120 writes', async (t) => {
  let start = performance.now();
  for (let i = 0; i < 20; i += 1) draftsDb();
  t.diagnostic(`draftsDb(): ${((performance.now() - start) / 20).toFixed(2)} ms each`);
  const db = draftsDb();
  const upsert = db.prepare(`INSERT INTO draft_limits (window_start, key_hash, count) VALUES (?1, ?2, 1) ON CONFLICT (window_start, key_hash) DO UPDATE SET count = count + 1 RETURNING count`);
  start = performance.now();
  const answers = await db.batch(Array.from({ length: 120 }, (_, i) => upsert.bind(HOUR, `key-${i}`)));
  t.diagnostic(`batch of 120 upserts with rows: ${(performance.now() - start).toFixed(2)} ms`);
  assert.equal(answers.length, 120);
});
