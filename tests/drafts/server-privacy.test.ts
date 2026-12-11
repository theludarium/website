// Who sees what in Cube drafts answers (DATA-AND-API.md section 8). A 24-player night runs through the real routes,
// from create to close: joins by code and by key, a second browser that re-attaches to a player and is contested,
// ballots with avoid marks, a host lock, staging, a seating edit, fire, three rounds of reports with a drop and a
// walk-up seated late, finish and close. Every answer is kept as a stranger, a player, the contested hold and the host
// got it (snapshots read at each step, each write's own answer, refusals with their snapshot, door lookups and polls),
// then checked against what that viewer may see, and the database against what close clears. A second test reads an
// effectively closed draft before clean-up runs, then lets clean-up close it. Each test builds its own world.
// Spec: docs/drafts/DATA-AND-API.md sections 2 (Closing), 3, 4, 8 and 12 (the server-privacy.test.ts row).
// Run: node --test tests/drafts/server-privacy.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestGet as snapshotRoute, onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { onRequestGet as versionRoute } from '../../functions/api/drafts/[slug]/version.ts';
import { onRequestPost as doorRoute } from '../../functions/api/drafts/door.ts';
import { onRequestPost as createRoute } from '../../functions/api/drafts/index.ts';
import { onRequestGet as ownerListRoute } from '../../functions/api/where-we-play/admin/drafts/index.ts';
import { DEVICE_COOKIE, type HostView, type OwnerList, type Snapshot, type WriteAnswer } from '../../src/lib/drafts/shared.ts';
import type { Ballot } from '../../src/lib/drafts/types.ts';
import { sha256Hex } from '../../src/server/where-we-play/http.ts';
import { HOST_KEY, LIBRARY, cookieHeader, hostHeader, jsonRequest, read, refused, token, world, type Answer, type World } from './helpers.ts';

// ---------- what each part of an answer may hold ----------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The keys of a snapshot and of its public part, from Snapshot and PublicView in shared.ts. Built field by field: nothing else may appear. */
const PUBLIC_KEYS = ['cubes', 'draft', 'flights', 'players', 'pods', 'standings', 'standingsFinal'];
const SNAPSHOT_KEYS = [...PUBLIC_KEYS, 'host', 'me', 'minPollMs', 'now', 'version'].sort();
/** A write's answer may add these (WriteAnswer). */
const WRITE_EXTRAS = ['notices', 'repeated'];
const DRAFT_KEYS = ['closedAt', 'closesAt', 'doorOpen', 'practice', 'roundMinutes', 'slug', 'status', 'title'];
const CUBE_KEYS = ['id', 'libraryId', 'name', 'owner'];
const PLAYER_KEYS = ['handle', 'id'];
const FLIGHT_KEYS = ['ballots', 'entered', 'id', 'number', 'status'];
const POD_KEYS = ['cubeId', 'flightId', 'id', 'standings', 'state', 'status', 'table', 'timer'];
/** PodState less its seed. */
const STATE_KEYS = ['finished', 'plannedRounds', 'players', 'rounds'];
const TIMER_KEYS = ['endsAt', 'lengthMs', 'remainingMs', 'round', 'state'];
const ME_KEYS = ['contested', 'entries', 'holdId', 'holds', 'playerId', 'seats'];
const ME_ENTRY_KEYS = ['ballot', 'enteredBy', 'flightId', 'hasBallot'];
const ME_SEAT_KEYS = ['avoided', 'carry', 'flightId', 'lineupBy', 'podId', 'rank', 'reason'];
const DOOR_ANSWER_KEYS = ['slug', 'title'];
const VERSION_ANSWER_KEYS = ['minPollMs', 'now', 'status', 'version'];

/**
 * Keys that carry private or host-only data, or the names of secrets. None may appear anywhere in the public part
 * (section 8: rankings, avoid marks, seat rank, avoided, carry, reason, priority and holds go only to that player and
 * the hosts; seeds, votes, the summary, the proposal, the input, the door, links and the log only to hosts).
 */
const PRIVATE_KEYS = new Set([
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
  'created_how',
  'token',
  'tokenHash',
  'token_hash',
  'deviceHash',
  'device_hash',
  'hostKey',
]);

/** Keys only the host part may hold: the staging and the votes. */
const HOST_ONLY_KEYS = new Set(['summary', 'votes', 'proposal', 'input']);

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

/** Every number in a JSON value. */
function numbersIn(value: unknown, out: number[] = []): number[] {
  if (typeof value === 'number') out.push(value);
  else if (Array.isArray(value)) for (const item of value) numbersIn(item, out);
  else if (value !== null && typeof value === 'object') for (const inner of Object.values(value)) numbersIn(inner, out);
  return out;
}

const sortedKeys = (value: unknown): string[] => Object.keys(value as object).sort();

/** Asserts the keys of each item of a list are exactly `keys`. */
function exactKeys(items: unknown[], keys: string[], where: string): void {
  items.forEach((item, i) => assert.deepEqual(sortedKeys(item), [...keys].sort(), `${where}[${i}]`));
}

/** A copy of an answer's body without the host part, whether the body is a snapshot or a refusal carrying one. */
function outsideHost(body: Record<string, unknown>): Record<string, unknown> {
  const copy = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
  delete copy.host;
  const inner = copy.snapshot as Record<string, unknown> | undefined;
  if (inner && typeof inner === 'object') delete inner.host;
  return copy;
}

/** A copy of a snapshot without its host part and, when asked, without the private fields of `me` seats. */
function without(snapshot: Snapshot, drop: { host?: boolean; meSeats?: boolean }): unknown {
  const copy = JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>;
  if (drop.host) delete copy.host;
  const me = copy.me as Record<string, unknown> | null;
  if (drop.meSeats && me) delete me.seats;
  return copy;
}

// ---------- the night ----------

type Kind = 'stranger' | 'player' | 'contested' | 'host';

/** A browser in the room. A player's browser sends its device cookie once it holds a player; the host's sends the link. */
type Browser = { name: string; kind: Kind; device: string | null; link: string | null; playerId: string | null };

/** What an answer is. */
type What = 'snapshot' | 'write' | 'door' | 'poll';

/** Where the night stood when an answer came: before fire, fired, or closed. */
type Phase = 'open' | 'fired' | 'closed';

/** One answer, as its browser got it, with the step it came at. */
type Got = { step: string; what: What; phase: Phase; browser: Browser; playerId: string | null; status: number; headers: Headers; body: Record<string, unknown> };

type Night = {
  w: World;
  slug: string;
  id: number;
  flightId: string;
  host: Browser;
  stranger: Browser;
  seen: number;
  phase: Phase;
  /** The door code and key as the host last saw them, and every value either ever had. */
  door: { code: string; key: string };
  doors: Set<string>;
  /** Cube ids by name. */
  cubes: Record<string, string>;
  /** Every browser by name; a player's browser is named by its handle. */
  browsers: Map<string, Browser>;
  /** The ballot each player sent, by player id. */
  ballots: Map<string, Ballot>;
  got: Got[];
};

/** The night's 24 handles. By index: 0 to 7 rank Arcana then Lantern and avoid Bramble and Cinder; 8 to 11 rank Lantern then Arcana and avoid the same two; 12 to 17 rank Bramble then Cinder; 18 to 22 rank Cinder then Bramble; Uma (23) sends no ballot. */
const HANDLES = ['Ada', 'Ann', 'Ben', 'Bo', 'Cam', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ike', 'Sam', 'Jo', 'Kit', 'Lou', 'Max', 'Ned', 'Oz', 'Pia', 'Quin', 'Rex', 'Tia', 'Uma'];

function ballotFor(i: number, c: Record<string, string>): Ballot | null {
  if (i < 8) return { ranking: [c.Arcana, c.Lantern], avoid: [c.Bramble, c.Cinder] };
  if (i < 12) return { ranking: [c.Lantern, c.Arcana], avoid: [c.Bramble, c.Cinder] };
  if (i < 18) return { ranking: [c.Bramble, c.Cinder], avoid: [] };
  if (i < 23) return { ranking: [c.Cinder, c.Bramble], avoid: [] };
  return null;
}

const one = (w: World, sql: string, ...values: unknown[]): Record<string, unknown> => w.db.rows(sql, ...values)[0] ?? {};

/** The headers a browser sends: its cookie once it holds a player, and its host link. */
const headersOf = (b: Browser): Record<string, string> => ({ ...(b.playerId ? cookieHeader(b.device) : {}), ...hostHeader(b.link) });

/** Reads an answer and keeps it, noting the door the host saw. */
async function keep(n: Night, step: string, what: What, b: Browser, response: Promise<Response>): Promise<Answer<WriteAnswer>> {
  const res = await read<WriteAnswer>(response);
  n.got.push({ step, what, phase: n.phase, browser: b, playerId: b.playerId, status: res.status, headers: res.headers, body: res.body as unknown as Record<string, unknown> });
  const host = res.body.host ?? res.body.snapshot?.host;
  if (host?.door.code && host.door.key) {
    n.door = { code: host.door.code, key: host.door.key };
    n.doors.add(host.door.code);
    n.doors.add(host.door.key);
  }
  return res;
}

/** GET /api/drafts/:slug as a browser sees it. */
const look = (n: Night, step: string, b: Browser) =>
  keep(n, step, 'snapshot', b, snapshotRoute({ request: jsonRequest('GET', `/api/drafts/${n.slug}`, undefined, headersOf(b)), env: n.w.env, params: { slug: n.slug } }));

/** The four viewers read the draft at one moment: a stranger, Sam (a clean hold), Ada's second browser (contested) and the host, each once it exists. */
async function lookAll(n: Night, step: string): Promise<void> {
  for (const name of ['stranger', 'Sam', 'Ada tablet', 'host']) {
    const b = n.browsers.get(name);
    if (b && (b.kind !== 'player' && b.kind !== 'contested' ? true : b.playerId !== null)) await look(n, step, b);
  }
}

/** The poll and the door lookups, as anyone may send them. */
async function pollAndDoor(n: Night, step: string): Promise<void> {
  await keep(n, `${step}: poll`, 'poll', n.stranger, versionRoute({ request: jsonRequest('GET', `/api/drafts/${n.slug}/version`), env: n.w.env, params: { slug: n.slug } }));
  for (const body of [{ code: n.door.code }, { key: n.door.key }]) {
    await keep(n, `${step}: door`, 'door', n.stranger, doorRoute({ request: jsonRequest('POST', '/api/drafts/door', body), env: n.w.env, params: {} }));
  }
}

/** A player action from a browser, with a fresh action id. */
function play(n: Night, step: string, b: Browser, body: Record<string, unknown>): Promise<Answer<WriteAnswer>> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: n.w.actionId(), ...body }, headersOf(b));
  return keep(n, step, 'write', b, playerRoute({ request, env: n.w.env, params: { slug: n.slug } }));
}

/** play(), which must answer 200. */
async function played(n: Night, step: string, b: Browser, body: Record<string, unknown>): Promise<WriteAnswer> {
  const res = await play(n, step, b, body);
  assert.equal(res.status, 200, `${step}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** A host action sent from the version the host just read; it must answer 200. `phase` is where the night stands once it lands. */
async function hosted(n: Night, step: string, body: Record<string, unknown>, phase?: Phase): Promise<WriteAnswer> {
  n.seen = (await look(n, `${step}: the host reads first`, n.host)).body.version;
  if (phase) n.phase = phase;
  const request = jsonRequest('POST', `/api/drafts/${n.slug}/host`, { actionId: n.w.actionId(), seen: n.seen, ...body }, headersOf(n.host));
  const res = await keep(n, step, 'write', n.host, hostRoute({ request, env: n.w.env, params: { slug: n.slug } }));
  assert.equal(res.status, 200, `${step}: ${JSON.stringify(res.body).slice(0, 300)}`);
  n.seen = res.body.version;
  return res.body;
}

/** A player joins from a new browser, by typed code or by door key, and the browser then holds that player. */
async function join(n: Night, b: Browser, by: 'code' | 'key'): Promise<void> {
  const res = await play(n, `join ${b.name}`, b, { action: 'join', [by]: n.door[by], handle: b.name, deviceToken: b.device });
  assert.equal(res.status, 200, `join ${b.name}: ${JSON.stringify(res.body).slice(0, 300)}`);
  b.playerId = String(one(n.w, 'SELECT id FROM draft_players WHERE draft_id = ? AND handle = ?', n.id, b.name).id);
  n.got[n.got.length - 1].playerId = b.playerId;
}

/** The pods as the public part shows them now. */
async function podsNow(n: Night): Promise<Snapshot['pods']> {
  return (await look(n, 'pods now', n.stranger)).body.pods;
}

/** Reports every open match in the latest round of every pod, each from side a's browser (Ada's through her contested hold). */
async function reportRound(n: Night, round: number): Promise<void> {
  const byPlayer = new Map([...n.browsers.values()].filter((b) => b.kind !== 'contested' && b.playerId).map((b) => [b.playerId!, b]));
  const ada = n.browsers.get('Ada')!;
  for (const pod of await podsNow(n)) {
    const latest = pod.state.rounds[pod.state.rounds.length - 1];
    assert.equal(latest.number, round, `pod ${pod.id} is on round ${round}`);
    for (const match of latest.matches) {
      if (match.b === null || match.result !== null) continue;
      // Side a wins 2-1. Ada's matches are reported from her side by the contested tablet, so its reports are flagged.
      const adaPlays = match.a === ada.playerId || match.b === ada.playerId;
      const reporter = adaPlays ? n.browsers.get('Ada tablet')! : byPlayer.get(match.a)!;
      const result = adaPlays && match.b === ada.playerId ? { kind: 'games', won: 1, lost: 2 } : { kind: 'games', won: 2, lost: 1 };
      await played(n, `report round ${round}, table ${match.table} of pod ${pod.id}`, reporter, { action: 'report', podId: pod.id, round, result });
    }
  }
}

/** The private values the database holds for a draft: ballots, seats with their reasons, the flights' staging, priorities. */
function storedPrivate(w: World, id: number): Record<string, Record<string, unknown>[]> {
  return {
    entries: w.db.rows('SELECT player_id, ranking, avoid, entered_by FROM draft_entries WHERE draft_id = ? ORDER BY player_id', id),
    seats: w.db.rows('SELECT player_id, pod_id, rank, avoided, carry, reason FROM draft_seats WHERE draft_id = ? ORDER BY player_id', id),
    flights: w.db.rows('SELECT lineup_by, locks, summary FROM draft_flights WHERE draft_id = ? ORDER BY number', id),
    players: w.db.rows('SELECT id, priority FROM draft_players WHERE draft_id = ? ORDER BY id', id),
  };
}

/** Creates the draft (the host does not play) and runs the 24-player night up to its close. */
async function runNight(w: World): Promise<{ n: Night; beforeClose: Record<string, Record<string, unknown>[]>; summaryAtFire: unknown }> {
  const host: Browser = { name: 'host', kind: 'host', device: null, link: token('host'), playerId: null };
  const stranger: Browser = { name: 'stranger', kind: 'stranger', device: null, link: null, playerId: null };
  const cubes = [LIBRARY.arcana, LIBRARY.bramble, LIBRARY.cinder, LIBRARY.lantern].map((cube) => ({ libraryId: cube.id }));
  const createBody = { actionId: w.actionId(), hostToken: host.link, hostKey: HOST_KEY, cubes, title: 'Saturday Cube' };
  const created = await read<WriteAnswer>(createRoute({ request: jsonRequest('POST', '/api/drafts', createBody), env: w.env, params: {} }));
  assert.equal(created.status, 200, JSON.stringify(created.body).slice(0, 300));
  const slug = created.body.draft.slug;
  const n: Night = {
    w,
    slug,
    id: Number(one(w, 'SELECT id FROM drafts WHERE slug = ?', slug).id),
    flightId: created.body.flights[0].id,
    host,
    stranger,
    seen: created.body.version,
    phase: 'open',
    door: { code: '', key: '' },
    doors: new Set(),
    cubes: Object.fromEntries(created.body.cubes.map((cube) => [cube.name, cube.id])),
    browsers: new Map([
      ['host', host],
      ['stranger', stranger],
    ]),
    ballots: new Map(),
    got: [],
  };
  n.got.push({ step: 'create', what: 'write', phase: 'open', browser: host, playerId: null, status: created.status, headers: created.headers, body: created.body as unknown as Record<string, unknown> });
  const door = created.body.host?.door;
  assert.ok(door?.code && door.key, 'the host sees the door');
  n.door = { code: door.code, key: door.key };
  n.doors.add(door.code).add(door.key);
  await lookAll(n, 'created');
  await pollAndDoor(n, 'created');

  // 24 players join, half by typed code and half by the QR key; then Ada's tablet re-attaches to Ada and is contested.
  for (const [i, handle] of HANDLES.entries()) {
    const b: Browser = { name: handle, kind: 'player', device: token(`phone ${handle}`), link: null, playerId: null };
    n.browsers.set(handle, b);
    await join(n, b, i % 2 === 0 ? 'code' : 'key');
  }
  const ada = n.browsers.get('Ada')!;
  const tablet: Browser = { name: 'Ada tablet', kind: 'contested', device: token('tablet Ada'), link: null, playerId: null };
  n.browsers.set(tablet.name, tablet);
  const reattached = await play(n, 'reattach Ada tablet', tablet, { action: 'reattach', code: n.door.code, playerId: ada.playerId, deviceToken: tablet.device });
  assert.equal(reattached.status, 200, JSON.stringify(reattached.body).slice(0, 300));
  tablet.playerId = ada.playerId;
  n.got[n.got.length - 1].playerId = tablet.playerId;
  assert.equal(reattached.body.me?.contested, true, 'a second browser on a held player is contested');
  // A stranger's phone tries a name already taken (409 with a stranger's snapshot) and a ballot it cannot send.
  const walkUp: Browser = { name: 'stranger phone', kind: 'stranger', device: token('stranger phone'), link: null, playerId: null };
  n.browsers.set(walkUp.name, walkUp);
  refused(await play(n, 'join with a taken name', walkUp, { action: 'join', code: n.door.code, handle: 'Sam', deviceToken: walkUp.device }), 409, 'name-taken');
  refused(await play(n, 'ballot from a stranger', walkUp, { action: 'ballot', flightId: n.flightId, ranking: [n.cubes.Arcana], avoid: [] }), 401, 'not-joined');
  await lookAll(n, 'joined');

  // Ballots: 23 players send theirs; the contested tablet may not (409 ask-host, with its snapshot).
  for (const [i, handle] of HANDLES.entries()) {
    const ballot = ballotFor(i, n.cubes);
    if (!ballot) continue;
    const b = n.browsers.get(handle)!;
    await played(n, `ballot ${handle}`, b, { action: 'ballot', flightId: n.flightId, ranking: ballot.ranking, avoid: ballot.avoid });
    n.ballots.set(b.playerId!, ballot);
  }
  refused(await play(n, 'ballot from the contested tablet', tablet, { action: 'ballot', flightId: n.flightId, ranking: [n.cubes.Bramble], avoid: [] }), 409, 'ask-host');
  await lookAll(n, 'ballots');
  await pollAndDoor(n, 'ballots');

  // The host locks Jo to Bramble, stages, swaps Sam with Oz, and fires.
  const jo = n.browsers.get('Jo')!;
  await hosted(n, 'set-flight', { action: 'set-flight', flightId: n.flightId, locks: [{ playerId: jo.playerId, cubeId: n.cubes.Bramble }] });
  const staged = await hosted(n, 'stage', { action: 'stage', flightId: n.flightId });
  await lookAll(n, 'staged');
  const seating = staged.host?.flights[0].proposal?.seating;
  assert.ok(seating, 'the host sees the proposal');
  const sam = n.browsers.get('Sam')!;
  const oz = n.browsers.get('Oz')!;
  const tableOf = (playerId: string | null) => seating.tables.find((table) => table.seats.includes(String(playerId)))?.table;
  assert.notEqual(tableOf(sam.playerId), tableOf(oz.playerId), 'Sam and Oz sit at different tables');
  await hosted(n, 'edit-seating', { action: 'edit-seating', flightId: n.flightId, edit: { kind: 'swap', a: sam.playerId, b: oz.playerId } });
  await lookAll(n, 'edited');
  const fired = await hosted(n, 'fire', { action: 'fire', flightId: n.flightId }, 'fired');
  const summaryAtFire = fired.host?.flights[0].summary;
  await lookAll(n, 'fired');
  await pollAndDoor(n, 'fired');

  // Three rounds. After round 1, a player at the smallest pod drops and a walk-up joins by key and is seated late.
  const pods = await podsNow(n);
  for (let round = 1; round <= 3; round += 1) {
    for (const pod of pods) await hosted(n, `start round ${round} at pod ${pod.id}`, { action: 'start-round', podId: pod.id, round, startTimer: pod.table === 1 });
    await lookAll(n, `round ${round} started`);
    await reportRound(n, round);
    await lookAll(n, `round ${round} reported`);
    if (round !== 1) continue;
    const small = pods.reduce((a, b) => (b.state.players.length < a.state.players.length ? b : a));
    const dropper = [...n.browsers.values()].find((b) => b.kind === 'player' && b.name !== 'Ada' && b.name !== 'Sam' && small.state.players.some((p) => p.id === b.playerId));
    assert.ok(dropper, 'someone at the smallest pod drops');
    await played(n, `drop ${dropper.name}`, dropper, { action: 'drop', podId: small.id });
    const vic: Browser = { name: 'Vic', kind: 'player', device: token('phone Vic'), link: null, playerId: null };
    n.browsers.set(vic.name, vic);
    await join(n, vic, 'key');
    await hosted(n, 'add-late Vic', { action: 'add-late', podId: small.id, playerId: vic.playerId });
    await lookAll(n, 'drop and late');
  }
  for (const pod of pods) await hosted(n, `finish pod ${pod.id}`, { action: 'finish-pod', podId: pod.id });
  await lookAll(n, 'finished');

  const beforeClose = storedPrivate(w, n.id);
  await hosted(n, 'close', { action: 'close' }, 'closed');
  await lookAll(n, 'closed');
  await pollAndDoor(n, 'closed');
  return { n, beforeClose, summaryAtFire };
}

// ---------- the checks every answer meets ----------

/** What the checks compare with, read from the database once the night is over. */
type Facts = {
  /** Never in any answer, with a label for the message: tokens, token hashes, body hashes, the host key. */
  never: Map<string, string>;
  /** Flight and pod seeds: never outside the host part. */
  seeds: Set<number>;
  /** Each seated player's pod and private seat fields as fire and add-late stored them. */
  seats: Map<string, { podId: string; rank: number; avoided: boolean; carry: number; reason: unknown }>;
  /** The flight's lineup_by while it ran. */
  lineupBy: unknown;
};

async function factsOf(n: Night, beforeClose: Record<string, Record<string, unknown>[]>): Promise<Facts> {
  const never = new Map<string, string>([[HOST_KEY, 'the host key']]);
  for (const b of n.browsers.values()) {
    if (b.device) {
      never.set(b.device, `the device token of ${b.name}`);
      never.set(await sha256Hex(`drafts-device:${n.slug}:${b.device}`), `the device hash of ${b.name}`);
      never.set(await sha256Hex(`drafts-body:${b.device}`), `the body hash of ${b.name}'s token`);
    }
    if (b.link) {
      never.set(b.link, `the host link of ${b.name}`);
      never.set(await sha256Hex(`drafts-host:${b.link}`), `the link hash of ${b.name}`);
      never.set(await sha256Hex(`drafts-body:${b.link}`), `the body hash of ${b.name}'s link`);
    }
  }
  // Every hash the database keeps, as it stored them.
  for (const row of n.w.db.rows('SELECT device_hash FROM draft_holds WHERE draft_id = ?', n.id)) never.set(String(row.device_hash), 'a stored device hash');
  for (const row of n.w.db.rows('SELECT token_hash FROM draft_hosts WHERE draft_id = ?', n.id)) never.set(String(row.token_hash), 'a stored link hash');
  for (const row of n.w.db.rows('SELECT body_hash FROM draft_actions WHERE draft_id = ?', n.id)) never.set(String(row.body_hash), 'a stored body hash');
  const seeds = new Set<number>();
  for (const row of n.w.db.rows('SELECT seed FROM draft_flights WHERE draft_id = ?', n.id)) seeds.add(Number(row.seed));
  for (const row of n.w.db.rows('SELECT state FROM draft_pods WHERE draft_id = ?', n.id)) seeds.add(Number((JSON.parse(String(row.state)) as { seed: number }).seed));
  const seats = new Map(
    beforeClose.seats.map((row) => [
      String(row.player_id),
      { podId: String(row.pod_id), rank: Number(row.rank), avoided: row.avoided === 1, carry: Number(row.carry), reason: JSON.parse(String(row.reason)) as unknown },
    ]),
  );
  return { never, seeds, seats, lineupBy: beforeClose.flights[0].lineup_by };
}

/** The snapshot an answer carries: the body of a 200 snapshot or write, a refusal's snapshot, or null. */
function snapshotOf(got: Got): Snapshot | null {
  if (got.what === 'door' || got.what === 'poll') return null;
  if (got.status === 200) return got.body as unknown as Snapshot;
  return (got.body.snapshot as Snapshot | undefined) ?? null;
}

/** The public part: PublicView's fields of a snapshot. */
const publicOf = (snapshot: Snapshot): Record<string, unknown> => Object.fromEntries(PUBLIC_KEYS.map((key) => [key, (snapshot as Record<string, unknown>)[key]]));

function checkPublic(snapshot: Snapshot, where: string): void {
  const view = publicOf(snapshot);
  exactKeys([snapshot.draft], DRAFT_KEYS, `${where}: draft`);
  exactKeys(snapshot.cubes, CUBE_KEYS, `${where}: cubes`);
  exactKeys(snapshot.players, PLAYER_KEYS, `${where}: players`);
  exactKeys(snapshot.flights, FLIGHT_KEYS, `${where}: flights`);
  exactKeys(snapshot.pods, POD_KEYS, `${where}: pods`);
  exactKeys(
    snapshot.pods.map((pod) => pod.state),
    STATE_KEYS,
    `${where}: pod states`,
  );
  exactKeys(
    snapshot.pods.map((pod) => pod.timer),
    TIMER_KEYS,
    `${where}: pod timers`,
  );
  for (const { path, key } of keysIn(view)) assert.ok(!PRIVATE_KEYS.has(key), `${where}: the public part holds ${path}`);
}

function checkMe(got: Got, snapshot: Snapshot, facts: Facts, n: Night, where: string): void {
  const me = snapshot.me;
  if (got.browser.kind === 'stranger' || got.browser.kind === 'host') {
    assert.equal(me, null, `${where}: me`);
    return;
  }
  assert.ok(me, `${where}: a browser that holds a player sees me`);
  assert.deepEqual(sortedKeys(me), ME_KEYS, `${where}: me`);
  exactKeys(me.entries, ME_ENTRY_KEYS, `${where}: me.entries`);
  exactKeys(me.seats, ME_SEAT_KEYS, `${where}: me.seats`);
  assert.equal(me.playerId, got.playerId, `${where}: me is the browser's own player`);
  assert.ok(me.entries.length <= 1, `${where}: one flight, so at most one entry`);
  const contested = got.browser.kind === 'contested';
  assert.equal(me.contested, contested, `${where}: me.contested`);
  const own = n.ballots.get(me.playerId) ?? null;
  for (const entry of me.entries) {
    assert.equal(entry.flightId, n.flightId, `${where}: the entry's flight`);
    if (contested || got.phase === 'closed') assert.equal(entry.ballot, null, `${where}: no ballot for a contested hold or once closed`);
    // A player sends one ballot and never changes it, so the entry holds nothing or exactly the player's own.
    else if (entry.ballot !== null) assert.deepEqual(entry.ballot, own, `${where}: the player's own ballot`);
    if (got.phase === 'closed') assert.deepEqual([entry.hasBallot, entry.enteredBy], [false, null], `${where}: close clears the ballot`);
  }
  const seat = facts.seats.get(me.playerId);
  for (const mine of me.seats) {
    assert.equal(mine.podId, seat?.podId, `${where}: only the player's own seat`);
    const shown = [mine.rank, mine.avoided, mine.carry, mine.reason, mine.lineupBy];
    if (contested || got.phase === 'closed') assert.deepEqual(shown, [null, null, null, null, null], `${where}: private seat fields hidden`);
    else assert.deepEqual(shown, [seat?.rank, seat?.avoided, seat?.carry, seat?.reason, facts.lineupBy], `${where}: the player's own seat fields`);
  }
  if (got.phase === 'open') assert.deepEqual(me.seats, [], `${where}: no seat before fire`);
}

function checkHost(got: Got, snapshot: Snapshot, facts: Facts, where: string): void {
  if (got.browser.kind !== 'host') {
    assert.equal(snapshot.host, null, `${where}: host`);
    return;
  }
  const host = snapshot.host;
  assert.ok(host, `${where}: a live host link sees the host part`);
  const flight = host.flights[0];
  if (got.phase === 'closed') {
    assert.deepEqual([host.door.code, host.door.key, host.door.open], [null, null, false], `${where}: the door once closed`);
    for (const seat of host.seats) assert.deepEqual([seat.rank, seat.avoided, seat.carry, seat.reason], [null, null, null, null], `${where}: host seats once closed`);
    for (const player of host.players) assert.equal(player.priority, 0, `${where}: priority once closed`);
    // A flight that never fired is gone once closed; a fired one keeps only what close leaves.
    if (!flight) return;
    assert.deepEqual([flight.input, flight.proposal, flight.podCount, flight.lineup, flight.featured, flight.lineupBy, flight.locks], [null, null, null, null, null, null, []], `${where}: staging once closed`);
    assert.deepEqual(flight.summary?.notes, [], `${where}: summary notes once closed`);
    for (const entry of flight.entries) assert.deepEqual([entry.hasBallot, entry.enteredBy], [false, null], `${where}: host entries once closed`);
    return;
  }
  if (got.phase === 'fired') {
    assert.equal(flight.input, null, `${where}: no staging input once fired`);
    assert.ok(flight.votes && flight.summary, `${where}: votes and the summary once fired`);
    assert.equal(flight.lineupBy, facts.lineupBy, `${where}: the flight's lineupBy`);
    for (const seat of host.seats) {
      const stored = facts.seats.get(seat.playerId);
      assert.deepEqual([seat.podId, seat.rank, seat.avoided, seat.carry, seat.reason], [stored?.podId, stored?.rank, stored?.avoided, stored?.carry, stored?.reason], `${where}: host seat of ${seat.playerId}`);
    }
  }
}

/** Every check one answer must meet, whoever got it. */
function checkAnswer(n: Night, got: Got, facts: Facts): void {
  const where = `${got.step}, as ${got.browser.name} (${got.status})`;
  assert.equal(got.headers.get('Cache-Control'), 'no-store', `${where}: never cached`);
  // The cookie header aside, no token travels; a cookie only ever carries the browser's own token.
  const cookie = got.headers.get('Set-Cookie');
  if (cookie !== null) assert.ok(got.browser.device !== null && cookie.startsWith(`${DEVICE_COOKIE}=${got.browser.device};`), `${where}: Set-Cookie for another browser`);
  const headerText = [...got.headers].filter(([name]) => name !== 'set-cookie').join('\n');
  const text = JSON.stringify(got.body);
  for (const [secret, label] of facts.never) {
    assert.ok(!text.includes(secret), `${where}: the body holds ${label}`);
    assert.ok(!headerText.includes(secret), `${where}: a header holds ${label}`);
  }
  for (const { path, key } of keysIn(got.body)) assert.ok(key !== 'createdHow' && key !== 'created_how', `${where}: ${path}`);
  // Door code and key, and every seed, only ever in host: nowhere else in any answer, refusals and door lookups included.
  const outside = outsideHost(got.body);
  const outsideText = JSON.stringify(outside);
  for (const value of n.doors) assert.ok(!outsideText.includes(value), `${where}: the door code or key outside host`);
  for (const value of numbersIn(outside)) assert.ok(!facts.seeds.has(value), `${where}: a seed (${value}) outside host`);
  if (got.what === 'door' || got.what === 'poll') {
    assert.deepEqual(sortedKeys(got.body), got.status === 200 ? (got.what === 'door' ? DOOR_ANSWER_KEYS : VERSION_ANSWER_KEYS) : ['error'], `${where}: answer keys`);
    return;
  }
  const snapshot = snapshotOf(got);
  if (!snapshot) return;
  const extras = got.status === 200 && got.what === 'write' ? WRITE_EXTRAS : [];
  const top = sortedKeys(snapshot).filter((key) => !extras.includes(key));
  assert.deepEqual(top, SNAPSHOT_KEYS, `${where}: snapshot keys`);
  checkPublic(snapshot, where);
  checkMe(got, snapshot, facts, n, where);
  checkHost(got, snapshot, facts, where);
  // lineupBy rides only on me seats and in host; the staging, votes and summary only in host.
  for (const { path, key } of keysIn(without(snapshot, { host: true, meSeats: true }))) assert.ok(key !== 'lineupBy', `${where}: ${path}`);
  for (const { path, key } of keysIn(without(snapshot, { host: true }))) assert.ok(!HOST_ONLY_KEYS.has(key), `${where}: ${path} outside host`);
}

// ---------- the night, checked ----------

test('the 24-player night: every answer, as a stranger, a player, a contested hold and the host got it, shows only what that viewer may see', async (t) => {
  const w = world(t);
  const { n, beforeClose, summaryAtFire } = await runNight(w);
  const facts = await factsOf(n, beforeClose);
  t.diagnostic(`${n.got.length} answers collected`);

  // Each kind of viewer is in the collection, before and after fire and after close, so no check below is empty.
  for (const kind of ['stranger', 'player', 'contested', 'host'] as const) {
    for (const phase of ['open', 'fired', 'closed'] as const) {
      assert.ok(
        n.got.some((got) => got.browser.kind === kind && got.phase === phase && snapshotOf(got) !== null),
        `${kind} answers ${phase}`,
      );
    }
  }
  assert.ok(n.got.some((got) => got.browser.kind === 'contested' && got.what === 'write' && got.status === 200), 'the contested hold reported a match');
  for (const got of n.got) checkAnswer(n, got, facts);

  // The checks bite: a leak planted in a copy of a real answer is caught, one kind of leak at a time.
  const real = (step: string, name: string) => n.got.find((got) => got.step === step && got.browser.name === name)!;
  const leak = (got: Got, plant: (body: Snapshot) => void): Got => {
    const body = JSON.parse(JSON.stringify(got.body)) as Snapshot;
    plant(body);
    return { ...got, body: body as unknown as Record<string, unknown> };
  };
  const samId = n.browsers.get('Sam')!.playerId;
  const othersBallot = [...n.ballots].find(([id]) => id !== samId)![1];
  const storedHash = [...facts.never].find(([, label]) => label === 'a stored device hash')![0];
  const leaks: [string, Got][] = [
    ['a pod seed', leak(real('fired', 'stranger'), (body) => void (body.pods[0].timer.lengthMs = [...facts.seeds][1]))],
    ['the door code', leak(real('fired', 'Sam'), (body) => void (body.draft.title = n.door.code))],
    ['a device hash', leak(real('fired', 'stranger'), (body) => void (body.players[0].handle = storedHash))],
    ['a host part for a player', leak(real('fired', 'Sam'), (body) => void (body.host = snapshotOf(real('fired', 'host'))!.host))],
    ["another player's ballot", leak(real('ballots', 'Sam'), (body) => void (body.me!.entries[0].ballot = othersBallot))],
    ['a ballot for the contested hold', leak(real('ballots', 'Ada tablet'), (body) => void (body.me!.entries[0].ballot = n.ballots.get(body.me!.playerId)!))],
    ['a seat reason for the contested hold', leak(real('fired', 'Ada tablet'), (body) => void (body.me!.seats[0].reason = snapshotOf(real('fired', 'Sam'))!.me!.seats[0].reason))],
    ['lineupBy in the public part', leak(real('fired', 'stranger'), (body) => void ((body.flights[0] as Record<string, unknown>).lineupBy = 'vote'))],
    ['createdHow', leak(real('created', 'stranger'), (body) => void ((body.draft as Record<string, unknown>).createdHow = 'key'))],
  ];
  for (const [label, got] of leaks) assert.throws(() => checkAnswer(n, got, facts), assert.AssertionError, `the checks catch ${label}`);

  // Host answers do carry ballots: every entered player's, as sent, in the staging input.
  const ballotsSeen = n.got.find((got) => got.step === 'ballots' && got.browser.kind === 'host');
  const input = (snapshotOf(ballotsSeen!)?.host as HostView).flights[0].input;
  assert.ok(input, 'the host sees the staging input before fire');
  assert.equal(input.players.length, HANDLES.length);
  for (const player of input.players) assert.deepEqual(player.ballot, n.ballots.get(player.id) ?? null, `the host sees the ballot of ${player.name}`);
  // And the proposal while staged; a player's own answers then hold their own ballot, and the contested one's never.
  assert.ok((snapshotOf(n.got.find((got) => got.step === 'staged' && got.browser.kind === 'host')!)?.host as HostView).flights[0].proposal);
  const samBallots = n.got.filter((got) => got.browser.name === 'Sam' && got.phase !== 'closed').flatMap((got) => snapshotOf(got)?.me?.entries ?? []);
  assert.ok(samBallots.some((entry) => entry.ballot !== null), 'Sam sees his own ballot');
  const tabletEntries = n.got.filter((got) => got.browser.kind === 'contested').flatMap((got) => snapshotOf(got)?.me?.entries ?? []);
  assert.ok(tabletEntries.some((entry) => entry.hasBallot) && tabletEntries.every((entry) => entry.ballot === null), 'the contested hold sees that a ballot exists, never the ballot');

  // Fired: seats carry their private fields for their own player and the host; the summary has notes for the host.
  const firedSam = snapshotOf(n.got.find((got) => got.step === 'fired' && got.browser.name === 'Sam')!);
  assert.equal(firedSam?.me?.seats.length, 1, 'Sam has a seat');
  assert.notEqual(firedSam?.me?.seats[0].reason, null, 'Sam sees his own seat reason');
  assert.equal(facts.lineupBy, 'vote');
  const summary = summaryAtFire as { totals: unknown; notes: unknown[] } | null | undefined;
  assert.ok(summary && summary.notes.length > 0, 'the staging summary has notes at fire');

  // Closed: the summary keeps its totals and loses its notes; nothing private is left in the database.
  const closedHost = snapshotOf(n.got.find((got) => got.step === 'closed' && got.browser.kind === 'host')!)?.host as HostView;
  assert.deepEqual(closedHost.flights[0].summary, { totals: summary.totals, notes: [] });
  assert.ok(beforeClose.entries.some((row) => row.ranking !== null), 'ballots were stored before close');
  assert.ok(beforeClose.seats.every((row) => row.reason !== null), 'seat reasons were stored before close');
  assert.deepEqual(
    w.db.rows('SELECT ranking, avoid, entered_by FROM draft_entries WHERE draft_id = ? AND (ranking IS NOT NULL OR avoid IS NOT NULL OR entered_by IS NOT NULL)', n.id),
    [],
    'ballots cleared',
  );
  assert.deepEqual(
    w.db.rows('SELECT player_id FROM draft_seats WHERE draft_id = ? AND (rank IS NOT NULL OR avoided IS NOT NULL OR carry IS NOT NULL OR reason IS NOT NULL)', n.id),
    [],
    'private seat fields cleared',
  );
  assert.deepEqual(w.db.rows('SELECT id FROM draft_players WHERE draft_id = ? AND priority <> 0', n.id), [], 'priorities back to 0');
  const flight = one(w, 'SELECT proposal, lineup, locks, featured, pod_count, lineup_by, summary FROM draft_flights WHERE draft_id = ?', n.id);
  assert.deepEqual([flight.proposal, flight.lineup, flight.locks, flight.featured, flight.pod_count, flight.lineup_by], [null, null, null, null, null, null], 'staging cleared');
  assert.deepEqual(JSON.parse(String(flight.summary)), { totals: summary.totals, notes: [] }, 'the stored summary keeps its totals');
  assert.deepEqual(one(w, 'SELECT door_code, door_key, door_open FROM drafts WHERE id = ?', n.id), { door_code: null, door_key: null, door_open: 0 }, 'the door cleared');
});

// ---------- effective close ----------

/** A small draft for the effective close: created by the host link `label`, with Cubes by name. */
async function smallNight(w: World, label: string, cubes: string[]): Promise<Night> {
  const host: Browser = { name: `host ${label}`, kind: 'host', device: null, link: token(`host ${label}`), playerId: null };
  const stranger: Browser = { name: 'stranger', kind: 'stranger', device: null, link: null, playerId: null };
  const body = { actionId: w.actionId(), hostToken: host.link, hostKey: HOST_KEY, cubes: cubes.map((name) => ({ name })), title: `Cube night ${label}` };
  const created = await read<WriteAnswer>(createRoute({ request: jsonRequest('POST', '/api/drafts', body), env: w.env, params: {} }));
  assert.equal(created.status, 200, JSON.stringify(created.body).slice(0, 300));
  const door = created.body.host?.door;
  assert.ok(door?.code && door.key);
  const slug = created.body.draft.slug;
  return {
    w,
    slug,
    id: Number(one(w, 'SELECT id FROM drafts WHERE slug = ?', slug).id),
    flightId: created.body.flights[0].id,
    host,
    stranger,
    seen: created.body.version,
    phase: 'open',
    door: { code: door.code, key: door.key },
    doors: new Set([door.code, door.key]),
    cubes: Object.fromEntries(created.body.cubes.map((cube) => [cube.name, cube.id])),
    browsers: new Map([
      [host.name, host],
      ['stranger', stranger],
    ]),
    ballots: new Map(),
    got: [],
  };
}

/** Joins each handle from its own browser and sends the ballot given for it, by Cube names. */
async function joinWithBallots(n: Night, ballots: [string, string[], string[]][]): Promise<void> {
  for (const [handle, ranking, avoid] of ballots) {
    const b: Browser = { name: handle, kind: 'player', device: token(`${n.slug} ${handle}`), link: null, playerId: null };
    n.browsers.set(handle, b);
    await join(n, b, 'code');
    const ballot = { ranking: ranking.map((name) => n.cubes[name]), avoid: avoid.map((name) => n.cubes[name]) };
    await played(n, `ballot ${handle}`, b, { action: 'ballot', flightId: n.flightId, ...ballot });
    n.ballots.set(b.playerId!, ballot);
  }
}

/** Every viewer of a small night reads it: a stranger, each player, the contested browser if any, and the host. */
async function readAll(n: Night, step: string): Promise<Map<string, Snapshot>> {
  const out = new Map<string, Snapshot>();
  for (const b of n.browsers.values()) {
    const res = await look(n, step, b);
    assert.equal(res.status, 200, `${step} as ${b.name}: ${JSON.stringify(res.body).slice(0, 200)}`);
    out.set(b.name, res.body);
  }
  return out;
}

test('effective close: past closesAt every viewer reads the draft closed with ballots and private seat data hidden before clean-up runs, and the stored close then reads the same', async (t) => {
  const w = world(t);
  // A fired night: six players with ballots (Ada also held by a contested second browser), one table, round 1 timed.
  const fired = await smallNight(w, 'fired', ['Driftwood', 'Ember']);
  await joinWithBallots(fired, [
    ['Ada', ['Driftwood', 'Ember'], []],
    ['Sam', ['Ember'], ['Driftwood']],
    ['Cam', ['Driftwood'], []],
    ['Ann', ['Ember', 'Driftwood'], []],
    ['Ben', [], ['Ember']],
    ['Bo', ['Driftwood'], ['Ember']],
  ]);
  const tablet: Browser = { name: 'Ada tablet', kind: 'contested', device: token('fired tablet'), link: null, playerId: null };
  fired.browsers.set(tablet.name, tablet);
  const ada = fired.browsers.get('Ada')!;
  assert.equal((await play(fired, 'reattach', tablet, { action: 'reattach', key: fired.door.key, playerId: ada.playerId, deviceToken: tablet.device })).status, 200);
  tablet.playerId = ada.playerId;
  fired.got[fired.got.length - 1].playerId = tablet.playerId;
  const fire = await hosted(fired, 'fire', { action: 'fire', flightId: fired.flightId }, 'fired');
  const pod = fire.pods[0];
  await hosted(fired, 'start round 1', { action: 'start-round', podId: pod.id, round: 1, startTimer: true });
  const totals = (await look(fired, 'totals', fired.host)).body.host?.flights[0].summary?.totals;
  assert.ok(totals);

  // A staged night that never fires: its flight, entries and ballots must vanish from every answer.
  const staged = await smallNight(w, 'staged', ['Fen Cube', 'Gale Cube']);
  await joinWithBallots(staged, [
    ['Cy', ['Fen Cube'], ['Gale Cube']],
    ['Dee', ['Gale Cube'], []],
    ['Eli', ['Fen Cube', 'Gale Cube'], []],
  ]);
  await hosted(staged, 'stage', { action: 'stage', flightId: staged.flightId });

  // Past closesAt: the rows still say live and still hold every private value.
  const closesAt = Date.parse(fire.draft.closesAt);
  assert.ok(Date.parse((await look(staged, 'closes', staged.stranger)).body.draft.closesAt) <= closesAt + MINUTE);
  t.mock.timers.setTime(closesAt + HOUR);
  fired.phase = 'closed';
  staged.phase = 'closed';
  const stillStored = () => ({
    live: w.db.rows("SELECT id FROM drafts WHERE status = 'live'").length,
    ballots: w.db.rows('SELECT player_id FROM draft_entries WHERE ranking IS NOT NULL').length,
    reasons: w.db.rows('SELECT player_id FROM draft_seats WHERE reason IS NOT NULL').length,
    proposals: w.db.rows('SELECT id FROM draft_flights WHERE proposal IS NOT NULL').length,
  });
  assert.deepEqual(stillStored(), { live: 2, ballots: 9, reasons: 6, proposals: 1 }, 'clean-up has not run');

  const effective = { fired: await readAll(fired, 'effective'), staged: await readAll(staged, 'effective') };
  const poll = await read<{ status: string; minPollMs: number }>(versionRoute({ request: jsonRequest('GET', `/api/drafts/${fired.slug}/version`), env: w.env, params: { slug: fired.slug } }));
  assert.deepEqual([poll.body.status, poll.body.minPollMs], ['closed', 60_000], 'the poll reads it closed');
  assert.deepEqual(stillStored(), { live: 2, ballots: 9, reasons: 6, proposals: 1 }, 'reading closes nothing');

  for (const [name, snapshot] of effective.fired) {
    const where = `fired night as ${name}`;
    assert.deepEqual([snapshot.draft.status, snapshot.draft.closedAt, snapshot.draft.doorOpen], ['closed', null, false], where);
    assert.deepEqual(
      snapshot.flights.map((flight) => flight.ballots),
      [0],
      `${where}: public ballot count`,
    );
    assert.deepEqual(snapshot.pods[0].timer, { round: 1, state: 'idle', lengthMs: 50 * MINUTE, remainingMs: 0, endsAt: null }, `${where}: the timer`);
    for (const entry of snapshot.me?.entries ?? []) assert.deepEqual([entry.hasBallot, entry.ballot, entry.enteredBy], [false, null, null], `${where}: me entries`);
    for (const seat of snapshot.me?.seats ?? []) assert.deepEqual([seat.rank, seat.avoided, seat.carry, seat.reason, seat.lineupBy], [null, null, null, null, null], `${where}: me seats`);
    const host = snapshot.host;
    if (!host) continue;
    assert.deepEqual([host.door.code, host.door.key, host.door.open], [null, null, false], `${where}: door`);
    const flight = host.flights[0];
    assert.deepEqual([flight.input, flight.proposal, flight.podCount, flight.lineup, flight.featured, flight.lineupBy, flight.locks], [null, null, null, null, null, null, []], `${where}: staging`);
    assert.deepEqual(flight.summary, { totals, notes: [] }, `${where}: the summary keeps its totals`);
    for (const entry of flight.entries) assert.deepEqual([entry.hasBallot, entry.enteredBy], [false, null], `${where}: host entries`);
    for (const seat of host.seats) assert.deepEqual([seat.rank, seat.avoided, seat.carry, seat.reason], [null, null, null, null], `${where}: host seats`);
    for (const player of host.players) assert.equal(player.priority, 0, `${where}: priority`);
  }
  for (const [name, snapshot] of effective.staged) {
    const where = `staged night as ${name}`;
    assert.deepEqual([snapshot.draft.status, snapshot.flights, snapshot.me?.entries ?? []], ['closed', [], []], `${where}: the unfired flight is gone`);
    if (snapshot.host) assert.deepEqual(snapshot.host.flights, [], `${where}: host flights`);
  }
  // Nothing private in any of these answers, by the same checks the night's answers meet.
  for (const n of [fired, staged]) {
    const facts = await factsOf(n, storedPrivate(w, n.id));
    for (const got of n.got.filter((one) => one.step === 'effective')) checkAnswer(n, got, facts);
  }

  // Clean-up closes both, and the answers read as before, but for closedAt, the close's version and its log row.
  const list = await read<OwnerList>(ownerListRoute({ request: jsonRequest('GET', '/api/where-we-play/admin/drafts'), env: w.env, params: {} }));
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.cleanup, { closed: 2, frozen: 0, deleted: 0 });
  assert.deepEqual(stillStored(), { live: 0, ballots: 0, reasons: 0, proposals: 0 }, 'the stored close cleared them');
  const stored = { fired: await readAll(fired, 'stored'), staged: await readAll(staged, 'stored') };
  for (const night of ['fired', 'staged'] as const) {
    for (const [name, before] of effective[night]) {
      const after = JSON.parse(JSON.stringify(stored[night].get(name))) as Snapshot;
      assert.ok(after.draft.closedAt, `${night} as ${name}: closedAt is set once stored`);
      assert.equal(after.version, before.version + 1, `${night} as ${name}: the close's bump`);
      after.draft.closedAt = null;
      after.version = before.version;
      if (after.host) {
        const [closeRow, ...rest] = after.host.log;
        assert.equal(closeRow.actor, 'system', `${night} as ${name}: the close's own log row`);
        after.host.log = rest;
      }
      assert.deepEqual(after, before, `${night} as ${name}`);
    }
  }
});

// ---------- ballot hashes ----------

test('close clears the body hash of every ballot and set-ballot row, so no ballot can be matched against guesses; a ballot sent again still answers repeated', async (t) => {
  const w = world(t);
  const n = await smallNight(w, 'hashes', ['Arcana', 'Bramble', 'Cinder']);
  await joinWithBallots(n, [
    ['Sam', ['Bramble', 'Arcana'], ['Cinder']],
    ['Ada', ['Cinder'], []],
  ]);
  const ada = n.browsers.get('Ada')!;
  await hosted(n, 'set-ballot', { action: 'set-ballot', flightId: n.flightId, playerId: ada.playerId, ranking: [n.cubes.Arcana], avoid: [] });
  const hashes = () => w.db.rows("SELECT kind, body_hash FROM draft_actions WHERE draft_id = ? AND kind IN ('ballot', 'set-ballot') ORDER BY id", n.id);
  assert.deepEqual(
    hashes().map((row) => [row.kind, /^[0-9a-f]{64}$/.test(String(row.body_hash))]),
    [
      ['ballot', true],
      ['ballot', true],
      ['set-ballot', true],
    ],
    'live: each ballot row keeps its hash, for retries',
  );
  const sam = n.browsers.get('Sam')!;
  const sent = { action: 'ballot', flightId: n.flightId, ranking: [n.cubes.Bramble, n.cubes.Arcana], avoid: [n.cubes.Cinder] };
  const samKey = String(one(w, "SELECT action_key FROM draft_actions WHERE draft_id = ? AND kind = 'ballot' AND player_id = ?", n.id, Number(sam.playerId)).action_key);

  await hosted(n, 'close', { action: 'close' }, 'closed');
  assert.deepEqual(
    hashes().map((row) => [row.kind, row.body_hash]),
    [
      ['ballot', 'cleared-ballot'],
      ['ballot', 'cleared-ballot'],
      ['set-ballot', 'cleared-set-ballot'],
    ],
    'closed: no ballot row keeps a hash of its ballot',
  );
  assert.equal(Number(one(w, "SELECT COUNT(*) AS n FROM draft_actions WHERE draft_id = ? AND body_hash LIKE 'cleared-%'", n.id).n), 3, 'no other row changed');

  // Sam's ballot sent again under its own action id: answered as the write that landed, and nothing is written.
  const before = w.db.dump();
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: samKey, ...sent }, cookieHeader(sam.device));
  const again = await read<WriteAnswer>(playerRoute({ request, env: w.env, params: { slug: n.slug } }));
  assert.equal(again.status, 200, JSON.stringify(again.body).slice(0, 300));
  assert.equal(again.body.repeated, true);
  assert.equal(again.body.draft.status, 'closed');
  assert.deepEqual(w.db.dump(), before);
  // Another kind of write under that action id is still not the same write.
  const other = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: samKey, action: 'rename', handle: 'Sam B' }, cookieHeader(sam.device));
  refused(await read<WriteAnswer>(playerRoute({ request: other, env: w.env, params: { slug: n.slug } })), 409, 'id-reused');
});
