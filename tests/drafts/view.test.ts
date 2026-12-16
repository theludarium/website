// Snapshots and the version poll for Cube drafts (src/server/drafts/view.ts), on rows made with SQL in the drafts
// stand-in: the public part, `me` for clean and contested holds, `host`, lineupBy, effective close, the poll floor,
// the version answer, standings and the host's staging input from engine-io.ts, one query per snapshot, the marker,
// the refusals, and the owner list rows. Standings rows are written out by hand from ENGINE.md section 17; the
// engine is called here only to show that a fixture tells seeds and pod orders apart, and for stageInput over
// the stored rows. The clock is fixed with t.mock.timers, and nothing here is random.
// Spec: docs/drafts/DATA-AND-API.md sections 2, 5, 6, 7, 8, 11 and 12.
// Run: node --test tests/drafts/view.test.ts
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { DRAFT_LIMITS, type Snapshot, type StagingSummary, type VersionAnswer, type Votes } from '../../src/lib/drafts/shared.ts';
import type { Match, PodPlayer, PodState, SeatReason, StageInput, StandingRow } from '../../src/lib/drafts/types.ts';
import { closeDraft } from '../../src/server/drafts/cleanup.ts';
import { eventStandings, podStandings, stageInput } from '../../src/server/drafts/engine-io.ts';
import type { DraftsD1, DraftsEnv } from '../../src/server/drafts/env.ts';
import { isMissingTable, type HostEnvironment } from '../../src/server/drafts/http.ts';
import { EVERYONE, limitHour, limitKey } from '../../src/server/drafts/limits.ts';
import { effectiveStatus, minPollMs, ownerRows, readSnapshot, versionAnswer, type SnapshotRefusal, type Viewer } from '../../src/server/drafts/view.ts';
import { sha256Hex } from '../../src/server/where-we-play/http.ts';
import { draftsDb, metered, type DraftsDbOptions, type DraftsTestDb } from './d1.ts';

/** The request's one clock reading. */
const NOW = new Date('2026-12-10T02:30:00.000Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const ENV: DraftsEnv = { WWP_HASH_SALT: 'test-salt' };
const SLUG = 'BCDFGHJKMN';
const OTHER_SLUG = 'PQRSTVWXYZ';
const NO_SUCH_SLUG = 'ZZZZZZZZZZ';
const DOOR_CODE = 'X7Q2W';
const DOOR_KEY = 'Rk2vXq8LmN4pT7wZ9bC3dF';
const FLIGHT_SEED = 2_024_601_117;

/** A token of 43 base64url characters that starts with `name`. */
const tokenFor = (name: string) => `${name}-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJ`.slice(0, 43);
const T = {
  host: tokenFor('host'),
  cohost: tokenFor('cohost'),
  revoked: tokenFor('revoked'),
  elsewhere: tokenFor('elsewhere'),
  ash: tokenFor('ash'),
  ashTwo: tokenFor('ashPhoneTwo'),
  bay: tokenFor('bay'),
  cyd: tokenFor('cyd'),
  eli: tokenFor('eli'),
  stranger: tokenFor('stranger'),
};
const hostHash = (token: string) => sha256Hex(`drafts-host:${token}`);
const deviceHash = (token: string) => sha256Hex(`drafts-device:${SLUG}:${token}`);

const STRANGER: Viewer = { deviceToken: null, hostToken: null };
const device = (token: string): Viewer => ({ deviceToken: token, hostToken: null });
const hosting = (token: string, deviceToken: string | null = null): Viewer => ({ deviceToken, hostToken: token });

// ---------- the night, in SQL ----------

const REASON = {
  ash: { code: 'first-choice', rank: 1, ranked: 2, misses: [], line: null },
  cyd: { code: 'locked', rank: 0, ranked: 0, misses: [], line: null },
  bay: { code: 'later-choice', rank: 2, ranked: 2, misses: [{ cubeId: '1', rank: 1, why: 'full', by: null, lostTo: 'draw', wanted: 3, open: 2 }], line: null },
  dex: { code: 'no-ranking', rank: 0, ranked: 0, misses: [], line: null },
} satisfies Record<string, SeatReason>;

const VOTES: Votes = {
  players: 4,
  ballots: 3,
  cubes: [
    { cubeId: '1', byRank: [2, 0, 0], avoids: 0 },
    { cubeId: '2', byRank: [0, 2, 0], avoids: 0 },
    { cubeId: '3', byRank: [0, 0, 0], avoids: 1 },
  ],
};

const SUMMARY: StagingSummary = {
  totals: { players: 4, tables: 2, first: 1, second: 1, third: 0, unranked: 0, noRanking: 1, noBallot: 1, avoided: 0, fewestAvoided: 0 },
  notes: [{ code: 'small-pod', hostOnly: false, players: [], cubes: ['1'], counts: [2] }],
};

/** Stored as JSON and handed back as it was; view.ts never looks inside. */
const PROPOSAL = {
  engine: 1,
  staged: { lineupBy: 'vote', inputKey: 99 },
  seating: { tables: [{ table: 1, cubeId: '1', seats: ['1', '3'] }, { table: 2, cubeId: '2', seats: ['2', '4'] }], unseated: [] },
  edits: 1,
};

const POD_ONE: PodState = {
  seed: 111,
  plannedRounds: 3,
  players: [
    { id: '1', seat: 1, missed: [], droppedAfter: null },
    { id: '3', seat: 2, missed: [], droppedAfter: null },
  ],
  rounds: [{ number: 1, matches: [{ table: 1, a: '1', b: '3', result: null, reportedBy: null, dispute: null }], stale: false, repairs: 0, notes: [] }],
  finished: false,
};
const POD_TWO: PodState = {
  seed: 222,
  plannedRounds: 3,
  players: [
    { id: '2', seat: 1, missed: [], droppedAfter: null },
    { id: '4', seat: 2, missed: [], droppedAfter: null },
  ],
  rounds: [],
  finished: false,
};
const unseeded = ({ plannedRounds, players, rounds, finished }: PodState) => ({ plannedRounds, players, rounds, finished });

/** Every write of the fired night, oldest first; action ids are 1 to 8 in this order. */
const ACTIONS = [
  { kind: 'join', actor: 'player', player_id: 1, hold_id: 1, host_id: null, flight_id: null, pod_id: null, detail: {}, flag: null, created_at: ago(200) },
  { kind: 'join', actor: 'player', player_id: 2, hold_id: 2, host_id: null, flight_id: null, pod_id: null, detail: {}, flag: null, created_at: ago(190) },
  { kind: 'add-player', actor: 'host', player_id: null, hold_id: null, host_id: 1, flight_id: null, pod_id: null, detail: { playerId: '3' }, flag: null, created_at: ago(185) },
  { kind: 'fire', actor: 'host', player_id: null, hold_id: null, host_id: 1, flight_id: 1, pod_id: null, detail: { flightId: '1' }, flag: null, created_at: ago(60) },
  { kind: 'start-round', actor: 'host', player_id: null, hold_id: null, host_id: 2, flight_id: 1, pod_id: 1, detail: { podId: '1', round: 1, startTimer: true }, flag: null, created_at: ago(30) },
  { kind: 'reattach', actor: 'player', player_id: 1, hold_id: 4, host_id: null, flight_id: null, pod_id: null, detail: { playerId: '1' }, flag: null, created_at: ago(20) },
  { kind: 'report', actor: 'player', player_id: 1, hold_id: 4, host_id: null, flight_id: 1, pod_id: 1, detail: { podId: '1', round: 1 }, flag: 'contested', created_at: ago(10) },
  { kind: 'join', actor: 'player', player_id: 5, hold_id: 5, host_id: null, flight_id: null, pod_id: null, detail: {}, flag: null, created_at: ago(3) },
];

/** Inserts one row through the D1 face, so whole numbers bind as integers. Answers its id. */
async function insert(db: DraftsTestDb, table: string, row: Record<string, unknown>): Promise<number> {
  const names = Object.keys(row);
  const sql = `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `?${i + 1}`).join(', ')})`;
  const done = await db.prepare(sql).bind(...names.map((name) => row[name])).run();
  return done.meta.last_row_id;
}

const draftRow = (over: Record<string, unknown> = {}) => ({
  slug: SLUG,
  title: 'Friday Cube at the Hollow',
  status: 'live',
  door_code: DOOR_CODE,
  door_key: DOOR_KEY,
  door_open: 1,
  version: 12,
  changed_version: 4,
  player_count: 4,
  round_minutes: 50,
  is_practice: 0,
  created_how: 'key',
  closes_at: later(600),
  closed_at: null,
  created_at: ago(240),
  updated_at: ago(3),
  ...over,
});

const flightRow = (over: Record<string, unknown> = {}) => ({
  draft_id: 1,
  number: 1,
  status: 'open',
  seed: FLIGHT_SEED,
  pod_count: null,
  lineup: null,
  locks: null,
  featured: null,
  proposal: null,
  proposal_stale: 0,
  engine: null,
  votes: null,
  summary: null,
  lineup_by: null,
  changed_version: 8,
  proposal_version: 8,
  overrides_version: 5,
  staged_at: null,
  fired_at: null,
  finished_at: null,
  created_at: ago(240),
  updated_at: ago(60),
  ...over,
});

const podRow = (over: Record<string, unknown> = {}) => ({
  draft_id: 1,
  flight_id: 1,
  table_number: 1,
  draft_cube_id: 1,
  status: 'seated',
  state: JSON.stringify(POD_TWO),
  engine: 1,
  timer_round: 0,
  timer_state: 'idle',
  length_ms: 3_000_000,
  remaining_ms: 3_000_000,
  ends_at: null,
  changed_version: 8,
  created_at: ago(60),
  updated_at: ago(60),
  finished_at: null,
  ...over,
});

type Stage = 'open' | 'staged' | 'fired';

/**
 * Friday night: three host links (the third revoked), the Cubes Arcana, Bramble and Cinder, and Ash, Bay, Cyd and
 * Dex in flight 1 with their ballots (Cyd sent none, Dex ranked nothing). Ash holds on two devices, the second one
 * contested; Cyd's hold is released. Fired, the night also has two pods with seats, the votes, the summary and
 * lineup_by, Eli who joined after fire, eight actions and three errors.
 */
async function night(db: DraftsTestDb, stage: Stage, over: Record<string, unknown> = {}): Promise<void> {
  const fired = stage === 'fired';
  await insert(db, 'drafts', draftRow({ player_count: fired ? 5 : 4, ...over }));
  const links = [
    { role: 'host', token: T.host, label: 'Host', how: 'create', made_by: null, created_at: ago(240), revoked_at: null },
    { role: 'cohost', token: T.cohost, label: 'Co-host 2', how: 'cohost', made_by: 1, created_at: ago(120), revoked_at: null },
    { role: 'cohost', token: T.revoked, label: 'Co-host 3', how: 'cohost', made_by: 1, created_at: ago(110), revoked_at: ago(90) },
  ];
  for (const { token, ...link } of links) await insert(db, 'draft_hosts', { draft_id: 1, ...link, token_hash: await hostHash(token) });
  for (const [cube_id, cube_name, cube_owner] of [
    [7, 'Arcana', 'Wren'],
    [null, 'Bramble', ''],
    [12, 'Cinder', 'Lark'],
  ]) {
    await insert(db, 'draft_cubes', { draft_id: 1, cube_id, cube_name, cube_owner, created_at: ago(240) });
  }
  const players = [
    { handle: 'Ash', added_by: 'self', priority: 0, created_at: ago(200) },
    { handle: 'Bay', added_by: 'self', priority: fired ? 1 : 0, created_at: ago(190) },
    { handle: 'Cyd', added_by: 'host', priority: 0, created_at: ago(185) },
    { handle: 'Dex', added_by: 'self', priority: 0, created_at: ago(180) },
    ...(fired ? [{ handle: 'Eli', added_by: 'self', priority: 0, created_at: ago(3) }] : []),
  ];
  for (const p of players) {
    await insert(db, 'draft_players', { draft_id: 1, ...p, handle_key: p.handle.toLowerCase(), locked: 0, changed_version: 2, updated_at: p.created_at });
  }
  const holds = [
    { player_id: 1, token: T.ash, how: 'join', contested: 0, platform: 'iPhone', created_at: ago(200), seen_at: ago(30), released_at: null, released_by: null },
    { player_id: 2, token: T.bay, how: 'join', contested: 0, platform: 'Android', created_at: ago(190), seen_at: ago(20), released_at: null, released_by: null },
    { player_id: 3, token: T.cyd, how: 'reattach', contested: 0, platform: 'Windows', created_at: ago(150), seen_at: ago(140), released_at: ago(100), released_by: 'self' },
    { player_id: 1, token: T.ashTwo, how: 'reattach', contested: 1, platform: 'Mac', created_at: ago(20), seen_at: ago(10), released_at: null, released_by: null },
    ...(fired ? [{ player_id: 5, token: T.eli, how: 'join', contested: 0, platform: 'iPad', created_at: ago(3), seen_at: ago(3), released_at: null, released_by: null }] : []),
  ];
  for (const { token, ...hold } of holds) await insert(db, 'draft_holds', { draft_id: 1, ...hold, device_hash: await deviceHash(token) });
  await insert(
    db,
    'draft_flights',
    flightRow({
      status: fired ? 'running' : stage,
      pod_count: 2,
      lineup: '["1","2"]',
      locks: '[{"playerId":"3","cubeId":"1"}]',
      proposal: stage === 'staged' ? JSON.stringify(PROPOSAL) : null,
      proposal_stale: stage === 'staged' ? 1 : 0,
      engine: stage === 'open' ? null : 1,
      votes: fired ? JSON.stringify(VOTES) : null,
      summary: fired ? JSON.stringify(SUMMARY) : null,
      lineup_by: fired ? 'vote' : null,
      staged_at: stage === 'open' ? null : ago(70),
      fired_at: fired ? ago(60) : null,
    }),
  );
  const entries = [
    { player_id: 1, ranking: '["1","2"]', avoid: '["3"]', entered_by: 'player', updated_at: ago(80) },
    { player_id: 2, ranking: '["1","2"]', avoid: '[]', entered_by: 'player', updated_at: ago(75) },
    { player_id: 3, ranking: null, avoid: null, entered_by: null, updated_at: ago(185) },
    { player_id: 4, ranking: '[]', avoid: null, entered_by: 'host', updated_at: ago(72) },
  ];
  for (const entry of entries) await insert(db, 'draft_entries', { draft_id: 1, flight_id: 1, ...entry, changed_version: 6, created_at: ago(180) });
  if (!fired) return;
  await insert(db, 'draft_pods', podRow({ status: 'playing', state: JSON.stringify(POD_ONE), timer_round: 1, timer_state: 'running', ends_at: later(25), changed_version: 10 }));
  await insert(db, 'draft_pods', podRow({ table_number: 2, draft_cube_id: 2 }));
  const seats = [
    { pod_id: 1, player_id: 1, rank: 1, avoided: 0, carry: 0, reason: REASON.ash },
    { pod_id: 1, player_id: 3, rank: 0, avoided: 0, carry: 0, reason: REASON.cyd },
    { pod_id: 2, player_id: 2, rank: 2, avoided: 0, carry: 1, reason: REASON.bay },
    { pod_id: 2, player_id: 4, rank: 0, avoided: 0, carry: 0, reason: REASON.dex },
  ];
  for (const seat of seats) await insert(db, 'draft_seats', { draft_id: 1, flight_id: 1, ...seat, reason: JSON.stringify(seat.reason), created_at: ago(60) });
  for (const [i, action] of ACTIONS.entries()) {
    await insert(db, 'draft_actions', {
      draft_id: 1,
      action_key: `night-action-${i + 1}-key`,
      base_version: i + 1,
      version_after: i + 2,
      body_hash: 'b'.repeat(64),
      ...action,
      detail: JSON.stringify(action.detail),
    });
  }
  for (const [draft_id, created_at] of [
    [1, ago(30)],
    [1, ago(90)],
    [null, ago(5)],
  ]) {
    await insert(db, 'draft_errors', { route: 'GET /api/drafts/:slug', code: 'thrown', detail: 'D1 was slow', draft_id, created_at });
  }
}

/** The stored close of section 2 (Closing), in plain SQL, less the timers, which no test here reads after close. */
function closeRows(db: DraftsTestDb): void {
  db.exec(`UPDATE drafts SET status = 'closed', closed_at = '${ago(1)}', door_code = NULL, door_key = NULL, door_open = 0`);
  db.exec('UPDATE draft_entries SET ranking = NULL, avoid = NULL, entered_by = NULL');
  db.exec('UPDATE draft_seats SET rank = NULL, avoided = NULL, carry = NULL, reason = NULL');
  db.exec("UPDATE draft_flights SET lineup_by = NULL, proposal = NULL, lineup = NULL, locks = NULL, featured = NULL, pod_count = NULL, summary = json_set(summary, '$.notes', json('[]'))");
  db.exec('UPDATE draft_players SET priority = 0');
  // Entries go with their flight (ON DELETE CASCADE).
  db.exec("DELETE FROM draft_flights WHERE status IN ('open', 'staged')");
}

// ---------- standings rows, by hand (ENGINE.md section 17) ----------

/** A standings row less who and where. MWP, OMW, GWP and OGW: exact fractions, and the same rounded half up to 4 places. */
type Tally = Omit<StandingRow, 'player' | 'place' | 'dropped'>;

/** Nothing counted yet: no entries, so every percentage sits at its floor of 33/100. */
const NOTHING: Tally = {
  points: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  byes: 0,
  missed: 0,
  games: { won: 0, lost: 0, drawn: 0 },
  mwp: 0.33,
  omw: 0.33,
  gwp: 0.33,
  ogw: 0.33,
  exact: { mwp: '33/100', omw: '33/100', gwp: '33/100', ogw: '33/100' },
};
/** One 2-0 win over a player with nothing else counted: MWP and GWP 1; the loser's 0 is floored for OMW and OGW. */
const WON: Tally = {
  ...NOTHING,
  points: 3,
  wins: 1,
  games: { won: 2, lost: 0, drawn: 0 },
  mwp: 1,
  gwp: 1,
  exact: { mwp: '1/1', omw: '33/100', gwp: '1/1', ogw: '33/100' },
};
/** One bye: a 2-0 win with no opponent, so OMW and OGW stay at the floor. */
const BYE: Tally = { ...WON, byes: 1 };
/** One 0-2 loss to a player with nothing else counted: floored own numbers, the winner's 1 for OMW and OGW. */
const LOST: Tally = {
  ...NOTHING,
  losses: 1,
  games: { won: 0, lost: 2, drawn: 0 },
  omw: 1,
  ogw: 1,
  exact: { mwp: '33/100', omw: '1/1', gwp: '33/100', ogw: '1/1' },
};
const standing = (player: string, place: number, tally: Tally, dropped = false): StandingRow => ({ player, place, ...tally, dropped });

// ---------- reading ----------

function freeze(t: TestContext): void {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
}

const fresh = (options: DraftsDbOptions = {}) => metered(draftsDb(options));

type ReadOptions = { env?: DraftsEnv; slug?: string; environment?: HostEnvironment };

const read = (db: DraftsD1, viewer: Viewer = STRANGER, options: ReadOptions = {}) =>
  readSnapshot(db, options.env ?? ENV, options.environment ?? 'preview', options.slug ?? SLUG, viewer, NOW);

function snapshot(result: Snapshot | SnapshotRefusal): Snapshot {
  assert.ok(!('error' in result), JSON.stringify(result));
  return result;
}

/** The snapshot less `me` and `host`: the part every viewer shares at one version. */
function publicPart(snap: Snapshot): Omit<Snapshot, 'me' | 'host'> {
  const { me: _me, host: _host, ...shared } = snap;
  return shared;
}

// ---------- what the fired night looks like ----------

const CUBES = [
  { id: '1', libraryId: '7', name: 'Arcana', owner: 'Wren' },
  { id: '2', libraryId: null, name: 'Bramble', owner: '' },
  { id: '3', libraryId: '12', name: 'Cinder', owner: 'Lark' },
];
const PLAYERS = ['Ash', 'Bay', 'Cyd', 'Dex', 'Eli'].map((handle, i) => ({ id: String(i + 1), handle }));
/**
 * No result counts yet, so every seated player has a row at 0 points and shares first place, listed in the lot of
 * the pod's own seed (111 puts Ash first, 222 puts Dex first; seed 0 would list both pods the other way).
 */
const PODS = [
  {
    id: '1',
    flightId: '1',
    table: 1,
    cubeId: '1',
    status: 'playing',
    state: unseeded(POD_ONE),
    timer: { round: 1, state: 'running', lengthMs: 3_000_000, remainingMs: 3_000_000, endsAt: later(25) },
    standings: { rows: [standing('1', 1, NOTHING), standing('3', 1, NOTHING)], didNotPlay: [] },
  },
  {
    id: '2',
    flightId: '1',
    table: 2,
    cubeId: '2',
    status: 'seated',
    state: unseeded(POD_TWO),
    timer: { round: 0, state: 'idle', lengthMs: 3_000_000, remainingMs: 3_000_000, endsAt: null },
    standings: { rows: [standing('4', 1, NOTHING), standing('2', 1, NOTHING)], didNotPlay: [] },
  },
];
const ASH_ME = {
  playerId: '1',
  holdId: '1',
  holds: 2,
  contested: false,
  entries: [{ flightId: '1', hasBallot: true, ballot: { ranking: ['1', '2'], avoid: ['3'] }, enteredBy: 'player' }],
  seats: [{ flightId: '1', podId: '1', rank: 1, avoided: false, carry: 0, reason: REASON.ash, lineupBy: 'vote' }],
};
const HOLDS = {
  ash: { id: '1', how: 'join', platform: 'iPhone', contested: false, createdAt: ago(200), seenAt: ago(30), releasedAt: null, releasedBy: null },
  bay: { id: '2', how: 'join', platform: 'Android', contested: false, createdAt: ago(190), seenAt: ago(20), releasedAt: null, releasedBy: null },
  cyd: { id: '3', how: 'reattach', platform: 'Windows', contested: false, createdAt: ago(150), seenAt: ago(140), releasedAt: ago(100), releasedBy: 'self' },
  ashTwo: { id: '4', how: 'reattach', platform: 'Mac', contested: true, createdAt: ago(20), seenAt: ago(10), releasedAt: null, releasedBy: null },
  eli: { id: '5', how: 'join', platform: 'iPad', contested: false, createdAt: ago(3), seenAt: ago(3), releasedAt: null, releasedBy: null },
};
const LINKS = [
  { id: '1', role: 'host', label: 'Host', how: 'create', madeBy: null, createdAt: ago(240), revokedAt: null },
  { id: '2', role: 'cohost', label: 'Co-host 2', how: 'cohost', madeBy: '1', createdAt: ago(120), revokedAt: null },
  { id: '3', role: 'cohost', label: 'Co-host 3', how: 'cohost', madeBy: '1', createdAt: ago(110), revokedAt: ago(90) },
];
const ENTRY_VIEWS = [
  { playerId: '1', hasBallot: true, enteredBy: 'player', updatedAt: ago(80) },
  { playerId: '2', hasBallot: true, enteredBy: 'player', updatedAt: ago(75) },
  { playerId: '3', hasBallot: false, enteredBy: null, updatedAt: ago(185) },
  { playerId: '4', hasBallot: true, enteredBy: 'host', updatedAt: ago(72) },
];
const SEAT_VIEWS = [
  { flightId: '1', podId: '1', playerId: '1', rank: 1, avoided: false, carry: 0, reason: REASON.ash },
  { flightId: '1', podId: '1', playerId: '3', rank: 0, avoided: false, carry: 0, reason: REASON.cyd },
  { flightId: '1', podId: '2', playerId: '2', rank: 2, avoided: false, carry: 1, reason: REASON.bay },
  { flightId: '1', podId: '2', playerId: '4', rank: 0, avoided: false, carry: 0, reason: REASON.dex },
];
const idText = (id: number | null) => (id === null ? null : String(id));
const logOf = (i: number) => {
  const a = ACTIONS[i];
  return {
    id: String(i + 1),
    kind: a.kind,
    actor: a.actor,
    playerId: idText(a.player_id),
    holdId: idText(a.hold_id),
    hostId: idText(a.host_id),
    flightId: idText(a.flight_id),
    podId: idText(a.pod_id),
    detail: a.detail,
    flag: a.flag,
    at: a.created_at,
  };
};
/** The input of the open night's flight 1, as section 6 builds it. */
const OPEN_INPUT: StageInput = {
  seed: FLIGHT_SEED,
  cubes: [
    { id: '1', name: 'Arcana' },
    { id: '2', name: 'Bramble' },
    { id: '3', name: 'Cinder' },
  ],
  players: [
    { id: '1', name: 'Ash', ballot: { ranking: ['1', '2'], avoid: ['3'] }, priority: 0 },
    { id: '2', name: 'Bay', ballot: { ranking: ['1', '2'], avoid: [] }, priority: 0 },
    { id: '3', name: 'Cyd', ballot: null, priority: 0 },
    { id: '4', name: 'Dex', ballot: { ranking: [], avoid: [] }, priority: 0 },
  ],
  locks: [{ playerId: '3', cubeId: '1' }],
  podCount: 2,
  lineup: ['1', '2'],
};

// ---------- the public part ----------

test('public part: a stranger gets the draft, Cubes, handles, flight counts and pods, and no me, host, or anything private', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  const snap = snapshot(await read(db));
  assert.deepEqual(Object.keys(snap).sort(), ['cubes', 'draft', 'flights', 'host', 'me', 'minPollMs', 'now', 'players', 'pods', 'standings', 'standingsFinal', 'version']);
  assert.deepEqual([snap.me, snap.host], [null, null]);
  assert.deepEqual(snap.draft, {
    slug: SLUG,
    title: 'Friday Cube at the Hollow',
    status: 'live',
    closesAt: later(600),
    closedAt: null,
    roundMinutes: 50,
    practice: false,
    doorOpen: true,
  });
  assert.deepEqual(snap.cubes, CUBES);
  assert.deepEqual(snap.players, PLAYERS);
  assert.deepEqual(snap.flights, [{ id: '1', number: 1, status: 'running', entered: 4, ballots: 3 }]);
  assert.deepEqual(snap.pods, PODS);
  // Two pods, but no result counts yet, so the event lists nobody.
  assert.deepEqual([snap.standings, snap.standingsFinal], [[], false]);
  assert.deepEqual([snap.version, snap.now, snap.minPollMs], [12, NOW.toISOString(), 5_000]);

  const text = JSON.stringify(snap);
  const hashes = await Promise.all(Object.values(T).flatMap((token) => [hostHash(token), deviceHash(token)]));
  const secrets = [DOOR_CODE, DOOR_KEY, String(FLIGHT_SEED), '"seed"', 'lineupBy', 'ranking', 'avoid', 'priority', 'carry', 'reason', 'platform', 'iPhone'];
  for (const secret of [...secrets, 'proposal', 'votes', 'summary', 'createdHow', 'Co-host', 'contested', 'small-pod', 'first-choice', ...hashes]) {
    assert.ok(!text.includes(secret), secret);
  }
});

test('public part: a host who also plays shares it exactly with a stranger at the same version', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  const stranger = snapshot(await read(db));
  for (const viewer of [device(T.ash), device(T.ashTwo), hosting(T.host, T.ash), hosting(T.cohost)]) {
    assert.deepEqual(publicPart(snapshot(await read(db, viewer))), publicPart(stranger), JSON.stringify(viewer));
  }
});

// ---------- me ----------

test('me: a clean hold sees its own ballot, its seat with rank, carry and reason, and the flight lineupBy', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  const ash = snapshot(await read(db, device(T.ash)));
  assert.deepEqual([ash.me, ash.host], [ASH_ME, null]);
  assert.deepEqual(snapshot(await read(db, device(T.bay))).me, {
    playerId: '2',
    holdId: '2',
    holds: 1,
    contested: false,
    entries: [{ flightId: '1', hasBallot: true, ballot: { ranking: ['1', '2'], avoid: [] }, enteredBy: 'player' }],
    seats: [{ flightId: '1', podId: '2', rank: 2, avoided: false, carry: 1, reason: REASON.bay, lineupBy: 'vote' }],
  });
});

test('me: a contested hold sees whom it holds, with ballots, seat private fields and lineupBy hidden', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  assert.deepEqual(snapshot(await read(db, device(T.ashTwo))).me, {
    playerId: '1',
    holdId: '4',
    holds: 2,
    contested: true,
    entries: [{ flightId: '1', hasBallot: true, ballot: null, enteredBy: 'player' }],
    seats: [{ flightId: '1', podId: '1', rank: null, avoided: null, carry: null, reason: null, lineupBy: null }],
  });
});

test('me: a player who joined after fire has no entry and no seat; a released hold, a stranger and a malformed cookie get none', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  assert.deepEqual(snapshot(await read(db, device(T.eli))).me, { playerId: '5', holdId: '5', holds: 1, contested: false, entries: [], seats: [] });
  for (const token of [T.cyd, T.stranger, 'short', `${T.ash.slice(0, 42)}!`]) {
    assert.equal(snapshot(await read(db, device(token))).me, null, token);
  }
});

// ---------- host ----------

test('host: a live link sees the door, every link, hold and seat, the votes, the summary, entries, flags, the log and trouble', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  const snap = snapshot(await read(db, hosting(T.host, T.ash)));
  assert.deepEqual(snap.me, ASH_ME);
  assert.deepEqual(snap.host, {
    hostId: '1',
    role: 'host',
    door: { code: DOOR_CODE, key: DOOR_KEY, open: true, paused: false, recentJoins: 1 },
    links: LINKS,
    players: [
      { id: '1', addedBy: 'self', priority: 0, locked: false, joinedAt: ago(200), holds: [HOLDS.ash, HOLDS.ashTwo] },
      { id: '2', addedBy: 'self', priority: 1, locked: false, joinedAt: ago(190), holds: [HOLDS.bay] },
      { id: '3', addedBy: 'host', priority: 0, locked: false, joinedAt: ago(185), holds: [HOLDS.cyd] },
      { id: '4', addedBy: 'self', priority: 0, locked: false, joinedAt: ago(180), holds: [] },
      { id: '5', addedBy: 'self', priority: 0, locked: false, joinedAt: ago(3), holds: [HOLDS.eli] },
    ],
    flights: [
      {
        id: '1',
        status: 'running',
        seed: FLIGHT_SEED,
        podCount: 2,
        lineup: ['1', '2'],
        locks: [{ playerId: '3', cubeId: '1' }],
        featured: null,
        input: null,
        proposal: null,
        stale: false,
        votes: VOTES,
        summary: SUMMARY,
        lineupBy: 'vote',
        entries: ENTRY_VIEWS,
      },
    ],
    seats: SEAT_VIEWS,
    flags: [logOf(6)],
    log: [7, 6, 5, 4, 3, 2, 1, 0].map(logOf),
    trouble: 1,
  });
  const co = snapshot(await read(db, hosting(T.cohost)));
  assert.deepEqual([co.me, co.host?.hostId, co.host?.role, co.host?.door.code], [null, '2', 'cohost', DOOR_CODE]);
});

test('host: an open flight carries what the engine would stage now, every ballot and priority included', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'open');
  db.exec('UPDATE draft_players SET priority = 2 WHERE id = 2');
  const flight = snapshot(await read(db, hosting(T.host))).host?.flights[0];
  assert.deepEqual(flight?.input, { ...OPEN_INPUT, players: OPEN_INPUT.players.map((p) => (p.id === '2' ? { ...p, priority: 2 } : p)) });
  assert.deepEqual([flight?.status, flight?.proposal, flight?.stale, flight?.votes, flight?.summary, flight?.lineupBy], ['open', null, false, null, null, null]);
  assert.deepEqual(flight?.entries, ENTRY_VIEWS);
});

test('host: the input leaves out NULL overrides (locks as none) and a lock or featured seat naming a player not in the flight', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'open');
  db.exec('UPDATE draft_flights SET pod_count = NULL, lineup = NULL, locks = NULL, featured = NULL');
  let flight = snapshot(await read(db, hosting(T.host))).host?.flights[0];
  assert.deepEqual(flight?.input, { seed: FLIGHT_SEED, cubes: OPEN_INPUT.cubes, players: OPEN_INPUT.players, locks: [] });
  assert.deepEqual([flight?.podCount, flight?.lineup, flight?.locks, flight?.featured], [null, null, [], null]);

  const locks = [
    { playerId: '9', cubeId: '2' },
    { playerId: '1', cubeId: '1' },
  ];
  db.exec(`UPDATE draft_flights SET locks = '${JSON.stringify(locks)}', featured = '{"playerId":"9","cubeId":"3"}'`);
  flight = snapshot(await read(db, hosting(T.host))).host?.flights[0];
  // Hosts do not see a lock or featured seat of a player who is not entered: a page would send it back and be refused.
  assert.deepEqual([flight?.locks, flight?.featured], [[{ playerId: '1', cubeId: '1' }], null]);
  assert.deepEqual(flight?.input, { seed: FLIGHT_SEED, cubes: OPEN_INPUT.cubes, players: OPEN_INPUT.players, locks: [{ playerId: '1', cubeId: '1' }] });

  db.exec(`UPDATE draft_flights SET featured = '{"playerId":"4","cubeId":"3"}'`);
  flight = snapshot(await read(db, hosting(T.host))).host?.flights[0];
  assert.deepEqual(flight?.input?.featured, { playerId: '4', cubeId: '3' });
});

test('host: a staged flight carries its stored proposal, the stale flag and the input', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'staged');
  const flight = snapshot(await read(db, hosting(T.host))).host?.flights[0];
  assert.deepEqual([flight?.status, flight?.proposal, flight?.stale, flight?.input], ['staged', PROPOSAL, true, OPEN_INPUT]);
});

test('host: the input is stageInput from engine-io.ts over the rows the database holds, so the host page checks what the server stages', async (t) => {
  freeze(t);
  /** stageInput over whole rows, every column, read in reverse id order. */
  const fromRows = (db: DraftsTestDb, flightId: number) =>
    stageInput(
      db.rows('SELECT * FROM draft_flights WHERE id = ?1', flightId)[0],
      db.rows('SELECT * FROM draft_cubes ORDER BY id DESC'),
      db.rows('SELECT * FROM draft_entries WHERE flight_id = ?1 ORDER BY player_id DESC', flightId),
      db.rows('SELECT * FROM draft_players ORDER BY id DESC'),
    );
  for (const stage of ['open', 'staged'] as const) {
    const db = fresh();
    await night(db, stage);
    // Priorities above 0, a featured seat, and a lock naming a player not in the flight.
    db.exec('UPDATE draft_players SET priority = id % 4');
    db.exec(`UPDATE draft_flights SET locks = '[{"playerId":"3","cubeId":"1"},{"playerId":"9","cubeId":"2"}]', featured = '{"playerId":"2","cubeId":"2"}'`);
    const input = snapshot(await read(db, hosting(T.host))).host?.flights[0].input;
    assert.deepEqual(input, fromRows(db, 1), stage);
    const players = OPEN_INPUT.players.map((player) => ({ ...player, priority: Number(player.id) % 4 }));
    assert.deepEqual(input, { ...OPEN_INPUT, players, featured: { playerId: '2', cubeId: '2' } }, `${stage}: section 6 written out`);
  }

  // Beside a fired flight, which has none, a staged flight 2 has its own entries only.
  const db = fresh();
  await night(db, 'fired');
  const second = await insert(db, 'draft_flights', flightRow({ number: 2, status: 'staged', seed: 7, lineup: '["3"]', proposal: JSON.stringify(PROPOSAL), engine: 1, staged_at: ago(5) }));
  for (const player_id of [5, 2]) {
    const entry = { ranking: '["3"]', avoid: '[]', entered_by: 'player', changed_version: 9, created_at: ago(10), updated_at: ago(10) };
    await insert(db, 'draft_entries', { draft_id: 1, flight_id: second, player_id, ...entry });
  }
  const flights = snapshot(await read(db, hosting(T.host))).host?.flights;
  assert.deepEqual(
    flights?.map((flight) => flight.input),
    [null, fromRows(db, second)],
  );
  assert.deepEqual(
    flights?.[1].input?.players.map((player) => [player.id, player.name, player.priority]),
    [
      ['2', 'Bay', 1],
      ['5', 'Eli', 0],
    ],
  );
});

test('host: the door pauses once typed codes from everyone reach the hour limit; recent joins and trouble keep to their windows', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  const door = async () => snapshot(await read(db, hosting(T.host))).host?.door;
  const key = await limitKey(ENV, 'door-fail-all', EVERYONE);
  const lastHour = new Date(Date.parse(limitHour(NOW)) - 3_600_000).toISOString();
  await insert(db, 'draft_limits', { window_start: lastHour, key_hash: key, count: 500 });
  assert.equal((await door())?.paused, false, 'last hour');
  await insert(db, 'draft_limits', { window_start: limitHour(NOW), key_hash: key, count: 149 });
  assert.equal((await door())?.paused, false, '149');
  db.exec('UPDATE draft_limits SET count = 150 WHERE window_start = (SELECT max(window_start) FROM draft_limits)');
  assert.equal((await door())?.paused, true, '150');

  // Recent joins are the join rows of the last 10 minutes, as the join flood counts them. Eli's join, 3 minutes ago,
  // counts. One exactly 10 minutes ago is out; one 9 minutes ago counts, though no player row is left of it (its
  // player left); an add, a re-attach and a join in another draft never count.
  await insert(db, 'drafts', draftRow({ slug: OTHER_SLUG, door_code: null, door_key: null }));
  const action = (key: string, kind: string, minutes: number, draft_id = 1) => ({
    draft_id,
    action_key: `door-test-${key}`,
    kind,
    actor: kind === 'add-player' ? 'host' : 'player',
    base_version: 9,
    version_after: 10,
    body_hash: 'd'.repeat(64),
    created_at: ago(minutes),
  });
  await insert(db, 'draft_actions', action('join-ten', 'join', 10));
  await insert(db, 'draft_actions', action('join-nine', 'join', 9));
  await insert(db, 'draft_actions', action('add-player', 'add-player', 1));
  await insert(db, 'draft_actions', action('reattach', 'reattach', 1));
  await insert(db, 'draft_actions', action('elsewhere', 'join', 1, 2));
  assert.equal((await door())?.recentJoins, 2);
  // Never more than the flood size: with 70 more joins 5 minutes ago, it reads 60.
  for (let i = 1; i <= 70; i += 1) await insert(db, 'draft_actions', action(`burst-${String(i).padStart(3, '0')}`, 'join', 5));
  assert.equal((await door())?.recentJoins, DRAFT_LIMITS.joinFlood.joins);

  // One error 30 minutes ago counts; one exactly an hour ago, one in another draft, and one in none do not.
  for (const [draft_id, created_at] of [
    [1, ago(60)],
    [2, ago(1)],
  ]) {
    await insert(db, 'draft_errors', { route: 'POST /api/drafts/:slug', code: 'thrown', detail: 'D1 was slow', draft_id, created_at });
  }
  assert.equal(snapshot(await read(db, hosting(T.host))).host?.trouble, 1);
});

test('host: the log is the newest 30 actions and flags the newest 20 flagged ones, newest first, with detail as stored', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'open');
  for (let i = 1; i <= 40; i += 1) {
    await insert(db, 'draft_actions', {
      draft_id: 1,
      action_key: `log-action-key-${String(i).padStart(4, '0')}`,
      kind: 'report',
      actor: 'player',
      player_id: 1,
      hold_id: 1,
      host_id: null,
      flight_id: 1,
      pod_id: null,
      base_version: i,
      version_after: i + 1,
      body_hash: 'c'.repeat(64),
      detail: i === 40 ? 'not json' : JSON.stringify({ round: i }),
      flag: i % 4 === 0 ? null : 'unheld',
      created_at: ago(100 - i),
    });
  }
  const host = snapshot(await read(db, hosting(T.host))).host;
  const ids = (from: number, count: number, keep: (id: number) => boolean) =>
    Array.from({ length: from }, (_, i) => from - i)
      .filter(keep)
      .slice(0, count)
      .map(String);
  assert.deepEqual(
    host?.log.map((entry) => entry.id),
    ids(40, 30, () => true),
  );
  assert.deepEqual(
    host?.flags.map((entry) => entry.id),
    ids(40, 20, (id) => id % 4 !== 0),
  );
  assert.deepEqual(host?.log[0].detail, {}, 'unreadable detail');
  assert.deepEqual(host?.log[1], {
    id: '39',
    kind: 'report',
    actor: 'player',
    playerId: '1',
    holdId: '1',
    hostId: null,
    flightId: '1',
    podId: null,
    detail: { round: 39 },
    flag: 'unheld',
    at: ago(61),
  });
});

test('host: holds are every live one and the 30 released most recently (ties by id), listed by id under each player', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'open');
  // The open night's holds: Ash's 1 and 4, Bay's 2 (all live), and Cyd's 3, released 100 minutes ago. Ash's second
  // phone (4) lets go a minute ago, and holds 5 to 42 were released in pairs that share a time, 80 to 44 minutes ago:
  // 2 live holds and 40 released.
  db.exec(`UPDATE draft_holds SET released_at = '${ago(1)}', released_by = 'self' WHERE id = 4`);
  const owner = (id: number) => (id <= 4 ? [1, 2, 3, 1][id - 1] : ((id - 5) % 4) + 1);
  for (let id = 5; id <= 42; id += 1) {
    const at = ago(80 - 2 * Math.floor((id - 5) / 2));
    const hold = { player_id: owner(id), device_hash: `released-device-${id}`, how: 'reattach', contested: 0, platform: 'other', created_at: at, seen_at: at };
    await insert(db, 'draft_holds', { draft_id: 1, ...hold, released_at: at, released_by: 'self' });
  }
  const host = snapshot(await read(db, hosting(T.host))).host;
  // Newest release first: 4, then 42 and 41, 40 and 39, and so on to 14, the 30th. 13 shares 14's time but has the
  // lower id, so it is left out, as are 5 to 12 and Cyd's 3.
  const listed = [1, 2, 4, ...Array.from({ length: 29 }, (_, i) => 14 + i)];
  assert.deepEqual(
    host?.players.map((player) => [player.id, player.holds.map((hold) => Number(hold.id))]),
    ['1', '2', '3', '4'].map((id) => [id, listed.filter((hold) => owner(hold) === Number(id))]),
  );
  const holds = host?.players.flatMap((player) => player.holds) ?? [];
  assert.deepEqual([holds.filter((hold) => hold.releasedAt === null).length, holds.length], [2, 32], '2 live and 30 released');
  assert.deepEqual(holds.find((hold) => hold.id === '4'), { ...HOLDS.ashTwo, releasedAt: ago(1), releasedBy: 'self' });
});

test('host: the holds read in two parts lists what one read of every hold listed, in the same order, when 20 holds share a release time across the 30th place', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'open');
  // The open night: Ash's 1 and 4 and Bay's 2 live, Cyd's 3 released 100 minutes ago. Holds 5 to 24 were released
  // at times of their own, 10 to 29 minutes ago; 25 to 44 all at one time, 40 minutes ago; 45 to 54 earlier still.
  const owner = (id: number) => (id <= 4 ? [1, 2, 3, 1][id - 1] : ((id - 5) % 4) + 1);
  const releasedAt = (id: number) => ago(id <= 24 ? 10 + (id - 5) : id <= 44 ? 40 : 50 + (id - 45));
  for (let id = 5; id <= 54; id += 1) {
    const at = releasedAt(id);
    const hold = { player_id: owner(id), device_hash: `released-device-${id}`, how: 'reattach', contested: 0, platform: 'other', created_at: at, seen_at: at };
    await insert(db, 'draft_holds', { draft_id: 1, ...hold, released_at: at, released_by: 'self' });
  }
  // The one statement hosts were read with before: every hold of the draft, live or among the newest 30 released.
  const before = db
    .rows(
      `SELECT id FROM draft_holds WHERE draft_id = 1 AND (released_at IS NULL OR id IN (SELECT id FROM draft_holds WHERE draft_id = 1 AND released_at IS NOT NULL
                                                                                  ORDER BY released_at DESC, id DESC LIMIT 30))
       ORDER BY id`,
    )
    .map((row) => Number(row.id));
  // 20 newest, then the 10 highest ids of the 20 released together: 35 to 44. 25 to 34 share their time and miss.
  const expected = [1, 2, 4, ...Array.from({ length: 20 }, (_, i) => 5 + i), ...Array.from({ length: 10 }, (_, i) => 35 + i)];
  assert.deepEqual(before, expected);
  const host = snapshot(await read(db, hosting(T.host))).host;
  assert.deepEqual(
    host?.players.map((player) => [player.id, player.holds.map((hold) => Number(hold.id))]),
    ['1', '2', '3', '4'].map((id) => [id, before.filter((hold) => owner(hold) === Number(id))]),
  );
});

// ---------- lineupBy ----------

test('lineupBy: the stored value on me seats and host flights after fire, null before fire, for a contested hold and once closed, never public', async (t) => {
  freeze(t);
  const before = fresh();
  await night(before, 'open');
  const open = snapshot(await read(before, hosting(T.host, T.ash)));
  assert.deepEqual([open.me?.seats, open.host?.flights[0].lineupBy], [[], null], 'before fire');

  const db = fresh();
  await night(db, 'fired');
  const seen: Snapshot[] = [open];
  const look = async (viewer: Viewer) => {
    const snap = snapshot(await read(db, viewer));
    seen.push(snap);
    return [snap.me?.seats[0].lineupBy, snap.host?.flights[0].lineupBy];
  };
  assert.deepEqual(await look(hosting(T.host, T.ash)), ['vote', 'vote'], 'after fire');
  assert.deepEqual(await look(device(T.ashTwo)), [null, undefined], 'contested');
  db.exec("UPDATE draft_flights SET lineup_by = 'host'");
  assert.deepEqual(await look(hosting(T.host, T.bay)), ['host', 'host'], 'after set-pod-cube');
  db.exec(`UPDATE drafts SET closes_at = '${ago(1)}'`);
  assert.deepEqual(await look(hosting(T.host, T.bay)), [null, null], 'effectively closed');
  closeRows(db);
  assert.deepEqual(await look(hosting(T.host, T.bay)), [null, null], 'closed');
  for (const snap of seen) assert.ok(!JSON.stringify(publicPart(snap)).includes('lineupBy'), snap.draft.status);
});

// ---------- close ----------

test('effective close: a live row past closesAt reads as closed and hides ballots, private seat fields, overrides, proposal, lineupBy and the door before clean-up runs', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired', { closes_at: ago(1) });
  const snap = snapshot(await read(db, hosting(T.host, T.ash)));
  assert.deepEqual([snap.draft.status, snap.draft.closedAt, snap.draft.doorOpen, snap.minPollMs], ['closed', null, false, 60_000]);
  assert.deepEqual(
    snap.flights.map((flight) => [flight.entered, flight.ballots]),
    [[4, 0]],
  );
  assert.deepEqual(snap.me, {
    ...ASH_ME,
    entries: [{ flightId: '1', hasBallot: false, ballot: null, enteredBy: null }],
    seats: [{ flightId: '1', podId: '1', rank: null, avoided: null, carry: null, reason: null, lineupBy: null }],
  });
  assert.deepEqual(snap.pods[0].timer, { round: 1, state: 'idle', lengthMs: 3_000_000, remainingMs: 25 * 60_000, endsAt: null }, 'the running timer stops');
  const host = snap.host;
  assert.deepEqual(
    host?.seats,
    SEAT_VIEWS.map((seat) => ({ ...seat, rank: null, avoided: null, carry: null, reason: null })),
  );
  assert.deepEqual(
    host?.players.map((player) => player.priority),
    [0, 0, 0, 0, 0],
  );
  assert.deepEqual([host?.door.code, host?.door.key, host?.door.open], [null, null, false]);
  const flight = host?.flights[0];
  assert.deepEqual(
    [flight?.input, flight?.proposal, flight?.lineupBy, flight?.podCount, flight?.lineup, flight?.locks, flight?.featured, flight?.votes],
    [null, null, null, null, null, [], null, VOTES],
  );
  assert.deepEqual(flight?.summary, { totals: SUMMARY.totals, notes: [] });
  assert.deepEqual(
    flight?.entries.map((entry) => [entry.hasBallot, entry.enteredBy]),
    [
      [false, null],
      [false, null],
      [false, null],
      [false, null],
    ],
  );
  // Nothing was written: clean-up or the next write closes the row.
  assert.deepEqual(db.rows('SELECT status FROM drafts'), [{ status: 'live' }]);
  assert.deepEqual(db.rows('SELECT COUNT(*) AS n FROM draft_entries WHERE ranking IS NOT NULL'), [{ n: 3 }]);

  // A flight that never fired is left out, with its entries: close deletes it.
  const staged = fresh();
  await night(staged, 'staged', { closes_at: NOW.toISOString() });
  const stagedSnap = snapshot(await read(staged, hosting(T.host, T.ash)));
  assert.deepEqual([stagedSnap.flights, stagedSnap.me?.entries, stagedSnap.host?.flights, stagedSnap.standingsFinal], [[], [], [], true]);
});

/** A snapshot less what only the stored close itself changes (section 8): closedAt, the version, and its own row in the hosts' log. */
function lessTheClose(snap: Snapshot) {
  const { version: _version, draft, host, ...rest } = snap;
  return { ...rest, draft: { ...draft, closedAt: null }, host: host && { ...host, log: host.log.filter((entry) => entry.kind !== 'close') } };
}

test('effective close: before clean-up, every viewer reads the draft field for field as closeDraft at the same now leaves it, but for closedAt, version and the close log row', async (t) => {
  freeze(t);
  const viewers: [string, Viewer][] = [
    ['a stranger', STRANGER],
    ['the host and Ash', hosting(T.host, T.ash)],
    ['a co-host and Bay', hosting(T.cohost, T.bay)],
    ['a contested hold', device(T.ashTwo)],
  ];
  const nights: [string, Stage][] = [
    ['flight 1 open', 'open'],
    ['flight 1 staged', 'staged'],
    ['flight 1 running, flight 2 staged', 'fired'],
  ];
  for (const [name, stage] of nights) {
    const db = fresh();
    await night(db, stage, { closes_at: ago(1) });
    // Every override set, a featured seat included.
    db.exec(`UPDATE draft_flights SET featured = '{"playerId":"2","cubeId":"2"}'`);
    if (stage === 'fired') {
      // Flight 2 staged with overrides, a proposal and ballots; pod 2's timer running past its end.
      const flight = await insert(
        db,
        'draft_flights',
        flightRow({
          number: 2,
          status: 'staged',
          seed: 7,
          pod_count: 1,
          lineup: '["3"]',
          locks: '[{"playerId":"1","cubeId":"3"}]',
          proposal: JSON.stringify(PROPOSAL),
          engine: 1,
          staged_at: ago(5),
        }),
      );
      for (const player_id of [1, 2]) {
        const entry = { ranking: '["3"]', avoid: '[]', entered_by: 'player', changed_version: 9, created_at: ago(10), updated_at: ago(10) };
        await insert(db, 'draft_entries', { draft_id: 1, flight_id: flight, player_id, ...entry });
      }
      db.exec(`UPDATE draft_pods SET timer_round = 1, timer_state = 'running', ends_at = '${ago(5)}' WHERE id = 2`);
    }
    const before: Snapshot[] = [];
    for (const [, viewer] of viewers) before.push(snapshot(await read(db, viewer)));
    if (stage === 'fired') {
      const host = before[1];
      assert.deepEqual([host.flights.map((flight) => flight.id), host.host?.flights.map((flight) => flight.id), host.standingsFinal], [['1'], ['1'], false], `${name}: flight 2 left out`);
      assert.deepEqual(
        host.pods.map((pod) => [pod.timer.state, pod.timer.remainingMs, pod.timer.endsAt]),
        [
          ['idle', 25 * 60_000, null],
          ['idle', 0, null],
        ],
        `${name}: timers stopped with the time left, never below 0`,
      );
    }

    assert.equal(await closeDraft(db, { id: 1, version: 12 }, NOW, 'preview'), true, `${name}: closeDraft closed the row`);
    for (const [i, [who, viewer]] of viewers.entries()) {
      const after = snapshot(await read(db, viewer));
      assert.deepEqual([after.draft.closedAt, after.version], [NOW.toISOString(), 13], `${name}, ${who}: the stored close`);
      assert.deepEqual(lessTheClose(before[i]), lessTheClose(after), `${name}, ${who}`);
    }
  }
});

test('effective close: closesAt at or before now is closed, a moment later is live, and closed and frozen rows stay as they are', () => {
  assert.equal(effectiveStatus('live', NOW.toISOString(), NOW), 'closed');
  assert.equal(effectiveStatus('live', ago(600), NOW), 'closed');
  assert.equal(effectiveStatus('live', new Date(NOW.getTime() + 1).toISOString(), NOW), 'live');
  assert.equal(effectiveStatus('closed', later(60), NOW), 'closed');
  assert.equal(effectiveStatus('frozen', later(60), NOW), 'frozen');
});

test('effective freeze: a closed row reads as frozen once its fix window has ended, the moment clean-up may freeze it, and not before', () => {
  const week = DRAFT_LIMITS.fixWindowDays * 24 * 60;
  assert.equal(effectiveStatus('closed', ago(week + 60), NOW, ago(week)), 'frozen');
  assert.equal(effectiveStatus('closed', ago(week + 60), NOW, ago(2 * week)), 'frozen');
  assert.equal(effectiveStatus('closed', ago(week + 60), NOW, new Date(NOW.getTime() - week * 60_000 + 1).toISOString()), 'closed');
  assert.equal(effectiveStatus('closed', ago(week + 60), NOW, null), 'closed');
  // A live row past closesAt has not been closed yet, so its fix window has not begun.
  assert.equal(effectiveStatus('live', ago(2 * week), NOW, null), 'closed');
});

test('closed rows: me and host show what close left; a frozen draft has no holds or links, so no me, and a host link is refused', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  closeRows(db);
  const snap = snapshot(await read(db, hosting(T.host, T.ash)));
  assert.deepEqual([snap.draft.status, snap.draft.closedAt, snap.draft.doorOpen], ['closed', ago(1), false]);
  assert.deepEqual(snap.me?.entries, [{ flightId: '1', hasBallot: false, ballot: null, enteredBy: null }]);
  assert.deepEqual(snap.me?.seats, [{ flightId: '1', podId: '1', rank: null, avoided: null, carry: null, reason: null, lineupBy: null }]);
  assert.deepEqual(
    snap.host?.flights[0].entries.map((entry) => [entry.hasBallot, entry.enteredBy]),
    [
      [false, null],
      [false, null],
      [false, null],
      [false, null],
    ],
  );
  assert.deepEqual(snap.host?.flights[0].summary, { totals: SUMMARY.totals, notes: [] });
  assert.deepEqual([snap.host?.door.code, snap.host?.door.key, snap.host?.door.open], [null, null, false]);

  db.exec("UPDATE drafts SET status = 'frozen'");
  db.exec('DELETE FROM draft_holds');
  db.exec('DELETE FROM draft_hosts');
  const frozen = snapshot(await read(db, device(T.ash)));
  assert.deepEqual([frozen.draft.status, frozen.me, frozen.host, frozen.minPollMs, frozen.pods.length], ['frozen', null, null, 60_000, 2]);
  assert.deepEqual(await read(db, hosting(T.host)), { error: 'host' });
});

test('effective freeze: past the fix window, before clean-up runs, a closed draft reads as the freeze leaves it: no me, a host link refused, the poll frozen', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  closeRows(db);
  const week = DRAFT_LIMITS.fixWindowDays * 24 * 60;
  // A minute inside the fix window: closed, with me and host as close left them.
  db.exec(`UPDATE drafts SET closed_at = '${ago(week - 1)}'`);
  const inside = snapshot(await read(db, hosting(T.host, T.ash)));
  assert.deepEqual([inside.draft.status, inside.me?.playerId, inside.host === null], ['closed', '1', false]);
  assert.deepEqual(await versionAnswer(db, ENV, SLUG, NOW), { version: 12, status: 'closed', minPollMs: 60_000, now: NOW.toISOString() });

  // At its end the holds and host links are still stored, but no answer uses them.
  db.exec(`UPDATE drafts SET closed_at = '${ago(week)}'`);
  const before = db.dump();
  const frozen = snapshot(await read(db, device(T.ash)));
  assert.deepEqual([frozen.draft.status, frozen.me, frozen.host, frozen.minPollMs, frozen.pods.length], ['frozen', null, null, 60_000, 2]);
  assert.deepEqual(snapshot(await read(db, STRANGER)), frozen, 'the cookie adds nothing');
  assert.deepEqual(await read(db, hosting(T.host)), { error: 'host' });
  assert.deepEqual(await read(db, hosting(T.host, T.ash)), { error: 'host' });
  assert.deepEqual(await versionAnswer(db, ENV, SLUG, NOW), { version: 12, status: 'frozen', minPollMs: 60_000, now: NOW.toISOString() });
  assert.deepEqual(db.dump(), before, 'reading freezes nothing');
});

// ---------- the poll floor and the version answer ----------

test('minPollMs: DRAFTS_POLL_MS held to 2,000 to 60,000 (5,000 unless a whole number), times 1, 2 or 4 by players, 60,000 once not live', () => {
  const cases: [string | undefined, number, number][] = [
    [undefined, 0, 5_000],
    [undefined, 16, 5_000],
    [undefined, 17, 10_000],
    [undefined, 40, 10_000],
    [undefined, 41, 20_000],
    [undefined, 120, 20_000],
    ['', 8, 5_000],
    ['   ', 8, 5_000],
    ['soon', 8, 5_000],
    ['3000.5', 8, 5_000],
    ['-3000', 8, 5_000],
    ['1e4', 8, 5_000],
    ['0', 17, 4_000],
    ['1999', 8, 2_000],
    ['2000', 8, 2_000],
    ['2500', 8, 2_500],
    [' 7000 ', 40, 14_000],
    ['60000', 8, 60_000],
    ['60001', 8, 60_000],
    ['99999999999999999999', 41, 240_000],
  ];
  for (const [poll, players, want] of cases) assert.equal(minPollMs({ DRAFTS_POLL_MS: poll }, 'live', players), want, `${poll} with ${players} players`);
  for (const status of ['closed', 'frozen'] as const) {
    for (const poll of [undefined, '2000', '60000']) assert.equal(minPollMs({ DRAFTS_POLL_MS: poll }, status, 41), 60_000, `${status} ${poll}`);
  }
});

test('version answer: one indexed row with the effective status and the poll floor; gone for an unknown slug; no marker check', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired', { player_count: 41 });
  const env: DraftsEnv = { ...ENV, DRAFTS_POLL_MS: '3000' };
  db.meter.reset();
  assert.deepEqual(await versionAnswer(db, env, SLUG, NOW), { version: 12, status: 'live', minPollMs: 12_000, now: NOW.toISOString() });
  assert.deepEqual(
    [db.meter.queries, db.meter.statements, db.meter.rows, db.meter.sql],
    [1, 1, 1, ['SELECT version, status, closes_at, closed_at, player_count FROM drafts WHERE slug = ?1']],
  );
  assert.equal(snapshot(await read(db, STRANGER, { env })).minPollMs, 12_000, 'the snapshot agrees');
  assert.deepEqual(await versionAnswer(db, env, NO_SUCH_SLUG, NOW), { error: 'gone' });

  db.exec(`UPDATE drafts SET closes_at = '${NOW.toISOString()}'`);
  assert.deepEqual(await versionAnswer(db, env, SLUG, NOW), { version: 12, status: 'closed', minPollMs: 60_000, now: NOW.toISOString() });
  db.exec("UPDATE drafts SET status = 'frozen', version = 13");
  assert.deepEqual(await versionAnswer(db, env, SLUG, NOW), { version: 13, status: 'frozen', minPollMs: 60_000, now: NOW.toISOString() });

  for (const marker of [null, 'production']) {
    const other = fresh({ marker });
    await night(other, 'open');
    const answer = await versionAnswer(other, ENV, SLUG, NOW);
    assert.ok(!('error' in answer), String(marker));
    assert.deepEqual<VersionAnswer>(answer, { version: 12, status: 'live', minPollMs: 5_000, now: NOW.toISOString() }, String(marker));
  }
});

// ---------- standings from engine-io.ts ----------

const seat = (id: string, n: number, droppedAfter: number | null = null): PodPlayer => ({ id, seat: n, missed: [], droppedAfter });
const TWO_NIL = { winner: 'a', games: { a: 2, b: 0, drawn: 0 } } as const;
const beat = (table: number, a: string, b: string): Match => ({ table, a, b, result: TWO_NIL, reportedBy: 'host', dispute: null });
const unreported = (table: number, a: string, b: string): Match => ({ table, a, b, result: null, reportedBy: null, dispute: null });
const byeFor = (a: string): Match => ({ table: null, a, b: null, result: TWO_NIL, reportedBy: null, dispute: null });
const roundOne = (matches: Match[]) => [{ number: 1, matches, stale: false, repairs: 0, notes: [] }];

/**
 * An event of two flights, in flight then table order. Flight 1 table 1: 1 beat 2. Flight 1 table 2: 3 beat 4, 5 had
 * the bye, then 5 dropped. Flight 2 table 1: 5 and 6 have no result yet, and 7 dropped before round 1.
 */
const EVENT_STATES: PodState[] = [
  { seed: 11, plannedRounds: 3, players: [seat('1', 1), seat('2', 2)], rounds: roundOne([beat(1, '1', '2')]), finished: false },
  { seed: 12, plannedRounds: 3, players: [seat('3', 1), seat('4', 2), seat('5', 3, 1)], rounds: roundOne([beat(1, '3', '4'), byeFor('5')]), finished: false },
  { seed: 31, plannedRounds: 3, players: [seat('5', 1), seat('6', 2), seat('7', 3, 0)], rounds: roundOne([unreported(1, '5', '6')]), finished: false },
];

/** The event in SQL: flight 1 has seed 1001, flight 2 seed 2002, and the pods go in out of order (pod ids 3, 2, 1 in flight then table order). */
async function eventNight(db: DraftsTestDb): Promise<void> {
  await insert(db, 'drafts', draftRow());
  for (const name of ['Arcana', 'Bramble']) await insert(db, 'draft_cubes', { draft_id: 1, cube_id: null, cube_name: name, cube_owner: '', created_at: ago(240) });
  await insert(db, 'draft_flights', flightRow({ number: 1, seed: 1001, status: 'running' }));
  await insert(db, 'draft_flights', flightRow({ number: 2, seed: 2002, status: 'running' }));
  const rows: [number, number, number, PodState][] = [
    [2, 1, 1, EVENT_STATES[2]],
    [1, 2, 2, EVENT_STATES[1]],
    [1, 1, 1, EVENT_STATES[0]],
  ];
  for (const [flight_id, table_number, draft_cube_id, state] of rows) {
    await insert(db, 'draft_pods', podRow({ flight_id, table_number, draft_cube_id, status: 'playing', state: JSON.stringify(state) }));
  }
}

test('standings: each pod shows podStandings from engine-io.ts over its rounds so far, with its own seed for the lot', async (t) => {
  freeze(t);
  const db = fresh();
  await eventNight(db);
  const snap = snapshot(await read(db));
  assert.deepEqual(
    snap.pods.map((pod) => [pod.id, pod.flightId, pod.table]),
    [
      ['3', '1', 1],
      ['2', '1', 2],
      ['1', '2', 1],
    ],
  );
  assert.deepEqual(
    snap.pods.map((pod) => pod.standings),
    [
      { rows: [standing('1', 1, WON), standing('2', 2, LOST)], didNotPlay: [] },
      // 3 and 5 are level on every tiebreaker, so seed 12's lot lists them; 5 keeps a row, marked dropped.
      { rows: [standing('5', 1, BYE, true), standing('3', 1, WON), standing('4', 3, LOST)], didNotPlay: [] },
      // A match with no result counts for nobody, so 5 and 6 share first in seed 31's lot; 7 never played.
      { rows: [standing('5', 1, NOTHING), standing('6', 1, NOTHING)], didNotPlay: ['7'] },
    ],
  );
  // Each pod's own seed sets that order: with seed 0 the last two pods would list their tied players the other way.
  // Pages never see the seed.
  for (const i of [1, 2]) assert.notDeepEqual(podStandings({ ...EVENT_STATES[i], seed: 0 }), snap.pods[i].standings, `pod ${snap.pods[i].id}`);
  assert.ok(snap.pods.every((pod) => !('seed' in pod.state)));
});

test('standings: two or more pods show eventStandings from engine-io.ts over every pod in flight then table order, with flight 1 seed', async (t) => {
  freeze(t);
  const db = fresh();
  await eventNight(db);
  // 1, 3 and 5 each won once 2-0 (5 by the bye), level on every tiebreaker, as 2 and 4 are: seed 1001's lot lists
  // them. 5 dropped at flight 1 but plays at flight 2, the last pod 5 sits in, so 5 is not marked dropped. 6 and 7
  // have nothing counted anywhere and are left out.
  const event = [standing('3', 1, WON), standing('5', 1, BYE), standing('1', 1, WON), standing('4', 4, LOST), standing('2', 4, LOST)];
  assert.deepEqual(snapshot(await read(db)).standings, event);
  // This night tells them apart: flight 2's seed lists the leaders another way, and pods in row order mark 5 dropped.
  assert.notDeepEqual(eventStandings(EVENT_STATES, 2002), event, 'flight 2 seed');
  assert.notDeepEqual(eventStandings([...EVENT_STATES].reverse(), 1001), event, 'pods in row order');

  db.exec('DELETE FROM draft_pods WHERE id IN (1, 2)');
  const one = snapshot(await read(db));
  assert.deepEqual([one.pods.length, one.pods[0].standings.rows.length, one.standings], [1, 2, null], 'one pod');
  db.exec('DELETE FROM draft_pods');
  const none = snapshot(await read(db));
  assert.deepEqual([none.pods, none.standings], [[], null], 'no pods');
});

test('standings: the engine rows, never an empty stand-in: every seated player has one before any result, and a result shows at once', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  const before = snapshot(await read(db));
  assert.deepEqual(
    [before.pods.map((pod) => pod.standings), before.standings],
    [PODS.map((pod) => pod.standings), []],
    'before any result',
  );

  // Cyd (side b) beats Ash 2-1 in round 1 at table 1.
  const match: Match = { ...POD_ONE.rounds[0].matches[0], result: { winner: 'b', games: { a: 1, b: 2, drawn: 0 } }, reportedBy: '3' };
  const reported: PodState = { ...POD_ONE, rounds: [{ ...POD_ONE.rounds[0], matches: [match] }] };
  db.exec(`UPDATE draft_pods SET state = '${JSON.stringify(reported)}' WHERE id = 1`);
  const after = snapshot(await read(db));
  // Exact fractions in lowest terms: Cyd's GWP is 6/9 and Ash's 3/9, and each takes the other's as OGW.
  const cyd = standing('3', 1, { ...WON, games: { won: 2, lost: 1, drawn: 0 }, gwp: 0.6667, ogw: 0.3333, exact: { mwp: '1/1', omw: '33/100', gwp: '2/3', ogw: '1/3' } });
  const ash = standing('1', 2, { ...LOST, games: { won: 1, lost: 2, drawn: 0 }, gwp: 0.3333, ogw: 0.6667, exact: { mwp: '33/100', omw: '1/1', gwp: '1/3', ogw: '2/3' } });
  assert.deepEqual(
    after.pods.map((pod) => pod.standings),
    [{ rows: [cyd, ash], didNotPlay: [] }, PODS[1].standings],
  );
  assert.deepEqual(after.standings, [cyd, ash], 'the event counts only Cyd and Ash');
});

test('standingsFinal: true once every pod and every flight is finished, false while a pod plays or a flight is open, staged or running', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  const final = async () => snapshot(await read(db)).standingsFinal;
  assert.equal(await final(), false, 'playing');
  db.exec(`UPDATE draft_pods SET status = 'finished', state = json_set(state, '$.finished', json('true'))`);
  assert.equal(await final(), false, 'flight still running');
  db.exec("UPDATE draft_flights SET status = 'finished'");
  assert.equal(await final(), true, 'all finished');
  db.exec("UPDATE draft_pods SET status = 'playing' WHERE id = 2");
  assert.equal(await final(), false, 'reopened');

  const open = fresh();
  await night(open, 'open');
  assert.equal(snapshot(await read(open)).standingsFinal, false, 'open flight');
  // Closing deletes a flight that never fired, so a draft closed before fire has nothing left to finish.
  closeRows(open);
  const closed = snapshot(await read(open));
  assert.deepEqual([closed.flights, closed.pods, closed.standingsFinal], [[], [], true], 'closed before fire');
});

// ---------- budget and what the reads return ----------

test('budget: every snapshot is one query with few values bound, and no statement returns a token hash, a device hash or created_how', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  const columns = new Set<string>();
  const spy: DraftsD1 = {
    prepare: (sql) => db.prepare(sql),
    batch: async (statements) => {
      const answers = await db.batch(statements);
      for (const answer of answers) for (const row of answer.results) for (const name of Object.keys(row)) columns.add(name);
      return answers;
    },
  };
  const viewers: [string, Viewer][] = [
    ['stranger', STRANGER],
    ['clean hold', device(T.ash)],
    ['contested hold', device(T.ashTwo)],
    ['host', hosting(T.host)],
    ['host who plays', hosting(T.host, T.ash)],
    ['revoked link', hosting(T.revoked)],
  ];
  for (const [label, viewer] of viewers) {
    db.meter.reset();
    columns.clear();
    const answer = await read(spy, viewer);
    assert.equal('error' in answer, label === 'revoked link', label);
    assert.equal(db.meter.queries, 1, label);
    // The host's door read binds the most: slug, link, two window starts and the flood size.
    assert.ok(db.meter.maxValues <= 5, `${label}: ${db.meter.maxValues} values`);
    for (const name of ['token_hash', 'device_hash', 'created_how', 'body_hash', 'action_key', 'handle_key']) assert.ok(!columns.has(name), `${label}: ${name}`);
    const hostOnly = ['door_code', 'door_key', 'label', 'platform', 'priority', 'proposal', 'votes', 'summary', 'locks', 'lineup', 'kind'];
    const isHost = label === 'host' || label === 'host who plays';
    for (const name of hostOnly) assert.equal(columns.has(name), isHost, `${label}: ${name}`);
    t.diagnostic(`${label}: ${db.meter.statements} statements, ${db.meter.rows} rows`);
  }
});

// ---------- the marker, refusals and missing tables ----------

test('marker: none is not-set-up and another environment is preview, before the slug is looked up or a host link checked', async (t) => {
  freeze(t);
  const cases: [string | null, HostEnvironment, string][] = [
    [null, 'preview', 'not-set-up'],
    ['production', 'preview', 'preview'],
    ['preview', 'production', 'preview'],
  ];
  for (const [marker, environment, error] of cases) {
    const db = fresh({ marker });
    await night(db, 'fired');
    for (const [slug, viewer] of [
      [SLUG, hosting(T.host, T.ash)],
      [SLUG, hosting(T.revoked)],
      [NO_SUCH_SLUG, STRANGER],
    ] as const) {
      assert.deepEqual(await read(db, viewer, { slug, environment }), { error }, `${marker} on ${environment}, ${slug}`);
    }
  }
});

test('refusals: an unknown slug is gone; a host header that is not a live link of this draft is host, whatever else comes with it', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  await insert(db, 'drafts', draftRow({ slug: OTHER_SLUG, door_code: null, door_key: null }));
  await insert(db, 'draft_hosts', { draft_id: 2, role: 'host', token_hash: await hostHash(T.elsewhere), label: 'Host', how: 'create', made_by: null, created_at: ago(10) });
  assert.deepEqual(await read(db, STRANGER, { slug: NO_SUCH_SLUG }), { error: 'gone' });
  assert.deepEqual(await read(db, hosting(T.host), { slug: NO_SUCH_SLUG }), { error: 'gone' });
  for (const token of [T.revoked, T.elsewhere, T.stranger, 'not a token', '']) {
    assert.deepEqual(await read(db, hosting(token)), { error: 'host' }, token);
    assert.deepEqual(await read(db, hosting(token, T.ash)), { error: 'host' }, `${token} with a cookie`);
  }
  const elsewhere = snapshot(await read(db, hosting(T.elsewhere), { slug: OTHER_SLUG }));
  assert.deepEqual([elsewhere.draft.slug, elsewhere.host?.hostId, elsewhere.host?.links.length, elsewhere.players], [OTHER_SLUG, '4', 1, []]);
});

test('missing tables: every read fails with an error that says no such table, which routes answer 503 not-set-up', async (t) => {
  freeze(t);
  const db = fresh({ empty: true });
  const reads = [() => read(db, hosting(T.host, T.ash)), () => versionAnswer(db, ENV, SLUG, NOW), () => ownerRows(db, 'preview', NOW)];
  for (const [i, run] of reads.entries()) await assert.rejects(run(), (err: unknown) => isMissingTable(err), String(i));
});

test('stored JSON that does not read: lists and objects read as empty or null, but a pod state that does not read is a server fault', async (t) => {
  freeze(t);
  const db = fresh();
  await night(db, 'fired');
  db.exec("UPDATE draft_entries SET ranking = 'not json', avoid = '{' WHERE player_id = 1");
  db.exec("UPDATE draft_seats SET reason = 'not json' WHERE player_id = 1");
  db.exec("UPDATE draft_flights SET votes = '[', summary = '7', lineup = '{}', locks = 'x', featured = '[]', lineup_by = 'by the moon'");
  const snap = snapshot(await read(db, hosting(T.host, T.ash)));
  assert.deepEqual(snap.me?.entries[0].ballot, { ranking: [], avoid: [] });
  assert.deepEqual([snap.me?.seats[0].reason, snap.me?.seats[0].lineupBy], [null, null]);
  const flight = snap.host?.flights[0];
  assert.deepEqual([flight?.votes, flight?.summary, flight?.lineup, flight?.locks, flight?.featured, flight?.lineupBy], [null, null, null, [], null, null]);

  db.exec("UPDATE draft_pods SET state = 'not json' WHERE id = 2");
  await assert.rejects(read(db), { message: 'Pod 2 holds a state that does not read.' });
});

// ---------- the owner list rows ----------

test('owner rows: the newest 50 drafts with the effective status and the newest 20 errors, newest first; a marker that does not match gets none', async (t) => {
  freeze(t);
  const db = fresh();
  for (let i = 1; i <= 52; i += 1) {
    const live = i === 52;
    await insert(
      db,
      'drafts',
      draftRow({
        slug: `S${String(i).padStart(9, '0')}`,
        title: `Night ${i}`,
        status: live ? 'live' : 'closed',
        door_code: null,
        door_key: null,
        player_count: i,
        is_practice: i === 51 ? 1 : 0,
        created_how: i % 2 === 0 ? 'open' : 'key',
        closes_at: live ? ago(1) : ago(600),
        closed_at: live ? null : ago(500),
        created_at: ago(2_000 - i),
      }),
    );
  }
  for (let i = 1; i <= 22; i += 1) {
    await insert(db, 'draft_errors', { route: 'POST /api/drafts/:slug', code: 'thrown', detail: `failure ${i}`, draft_id: i % 2 === 0 ? null : i, created_at: ago(100 - i) });
  }
  const rows = await ownerRows(db, 'preview', NOW);
  assert.ok(!('error' in rows), JSON.stringify(rows));
  assert.deepEqual(
    rows.drafts.map((draft) => draft.id),
    Array.from({ length: 50 }, (_, i) => String(52 - i)),
  );
  assert.deepEqual(rows.drafts.slice(0, 2), [
    { id: '52', slug: 'S000000052', title: 'Night 52', status: 'closed', createdHow: 'open', practice: false, players: 52, createdAt: ago(1_948), closesAt: ago(1), closedAt: null },
    { id: '51', slug: 'S000000051', title: 'Night 51', status: 'closed', createdHow: 'key', practice: true, players: 51, createdAt: ago(1_949), closesAt: ago(600), closedAt: ago(500) },
  ]);
  assert.deepEqual(
    rows.errors.map((error) => error.id),
    Array.from({ length: 20 }, (_, i) => String(22 - i)),
  );
  assert.deepEqual(rows.errors.slice(0, 2), [
    { id: '22', route: 'POST /api/drafts/:slug', code: 'thrown', detail: 'failure 22', draftId: null, at: ago(78) },
    { id: '21', route: 'POST /api/drafts/:slug', code: 'thrown', detail: 'failure 21', draftId: '21', at: ago(79) },
  ]);

  const cases: [string | null, string][] = [
    [null, 'not-set-up'],
    ['production', 'preview'],
  ];
  for (const [marker, error] of cases) {
    const other = fresh({ marker });
    await insert(other, 'drafts', draftRow());
    assert.deepEqual(await ownerRows(other, 'preview', NOW), { error }, String(marker));
  }
});
