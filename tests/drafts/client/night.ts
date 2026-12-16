// Scripted Cube draft nights, played through the real route handlers in process, with the test stand-in for the
// drafts database, a fixed clock and seeded random bytes. Each night stops at named moments and reads the snapshot
// as every viewer would get it: a stranger, a player, a phone that waits for a host, and the host. `recordNights`
// returns every moment; `fixtures.test.ts` compares them with the recorded copy in
// src/lib/drafts/client/fixtures/night.json and rewrites that file when asked. Players and Cubes are invented.
// Spec: docs/drafts/PAGES.md sections 12.1 (Fixtures), 14 and 15. It runs no tests itself.
import type { TestContext } from 'node:test';
import { onRequestPost as createRoute } from '../../../functions/api/drafts/index.ts';
import { onRequestGet as snapshotRoute, onRequestPost as playerRoute } from '../../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../../functions/api/drafts/[slug]/host.ts';
import { seeded } from '../../../src/lib/drafts/random.ts';
import type { CreateBody, HostAction, PlayerAction, PodView, Snapshot, WriteAnswer } from '../../../src/lib/drafts/shared.ts';
import type { ResultInput } from '../../../src/lib/drafts/types.ts';
import { draftsDb, metered } from '../d1.ts';
import { HOST_KEY, LIBRARY, NOW, cookieHeader, hostHeader, jsonRequest, read, seededBytes, token, world, type World } from '../helpers.ts';

// ---------- what a recording holds ----------

/** One moment as each viewer reads it. `contested` is null in a night with no phone that waits for a host. */
export type RecordedViews = { stranger: Snapshot; player: Snapshot; contested: Snapshot | null; host: Snapshot };

/** One named moment of a scripted night. The same shape as `Moment` in src/lib/drafts/client/fixtures.ts. */
export type RecordedMoment = { name: string; label: string; views: RecordedViews };

/** Every moment name, in the order `recordNights` returns them. */
export const MOMENT_NAMES = [
  'lobby',
  'rankings-in',
  'seated',
  'round-1-open',
  'dispute',
  'drop',
  'round-3-done',
  'finished',
  'closed',
  'frozen',
  'lobby-one-cube',
  'twelve-one-cube',
  'twelve-one-cube-seated',
  'twelve-three-cubes',
  'twelve-three-cubes-seated',
  'three-pods',
  'three-pods-done',
  'contested',
  'contested-round',
  'latecomer',
  'found-plan',
  'found-plan-stale',
  'two-hosts',
  'plan-edited',
  'flagged',
] as const;

// ---------- the invented room ----------

/** Invented handles. Each night takes as many as it needs, from the front. */
const HANDLES = [
  'Juniper',
  'Okafor',
  'Marisol',
  'Rook',
  'Sorrel',
  'Kestrel',
  'Fen',
  'Tamsin',
  'Bram',
  'Odalys',
  'Wick',
  'Pell',
  'Isolde',
  'Garnet',
  'Thane',
  'Mirren',
  'Quill',
  'Ansel',
  'Briar',
  'Corvin',
  'Dulcie',
  'Ember',
  'Linden',
  'Yarrow',
] as const;

/** The handle of the walk-up who joins after seats are out. */
const LATECOMER = 'Sparrow';

/** Lantern and Thicket come from the test Cube Library; the other two are typed in by name. */
const CUBES = {
  lantern: { libraryId: LIBRARY.lantern.id },
  thicket: { libraryId: LIBRARY.thicket.id },
  hollowCrown: { name: 'Hollow Crown' },
  saltmarsh: { name: 'Saltmarsh' },
} as const;

/** Browsers the phones say they are, so a host can tell two phones apart. Picked by join order. */
const AGENTS = [
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
] as const;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Results a player may send, their own games first. */
const RESULTS: ResultInput[] = [
  { kind: 'games', won: 2, lost: 0 },
  { kind: 'games', won: 2, lost: 1 },
  { kind: 'games', won: 1, lost: 2 },
  { kind: 'games', won: 0, lost: 2 },
  { kind: 'games', won: 1, lost: 1, drawn: 1 },
  { kind: 'win' },
  { kind: 'draw' },
];

// ---------- one night ----------

type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type HostBody = Without<HostAction, 'actionId' | 'seen'>;
type PlayerBody = Without<PlayerAction, 'actionId'>;

/** A phone: its device token and the browser it says it is. */
type Phone = { device: string; agent: string };

/** A night as the script drives it. */
type Night = {
  t: TestContext;
  w: World;
  /** A short tag that keeps this night's tokens apart from every other night's. */
  tag: string;
  slug: string;
  hostToken: string;
  /** The host's own phone when the host plays, sent with every host request, as from one browser. */
  hostPhone: Phone | null;
  /** Each player's phone, by player id. */
  phones: Map<string, Phone>;
  /** Player ids by handle. */
  ids: Map<string, string>;
  /** The door key from the host's view, as the QR link carries it. */
  key: string;
  /** The newest version any answer showed. */
  version: number;
  /** The newest answer, for reading pods and pairings. */
  latest: Snapshot;
  /** Picks results, the same on every run. */
  rng: ReturnType<typeof seeded>;
  /** The moments recorded so far. */
  moments: RecordedMoment[];
};

const headersOf = (phone: Phone | null): Record<string, string> => (phone ? { ...cookieHeader(phone.device), 'User-Agent': phone.agent } : {});

/** Reads an answer that must be 200, or throws with what came back. */
async function landed<T>(response: Response | Promise<Response>, what: string): Promise<T> {
  const res = await read<T>(response);
  if (res.status !== 200) throw new Error(`night: ${what}: wanted 200, got ${res.status} ${JSON.stringify(res.body).slice(0, 400)}`);
  return res.body;
}

function keep(n: Night, answer: WriteAnswer): WriteAnswer {
  n.version = Math.max(n.version, answer.version);
  n.latest = answer;
  return answer;
}

/** Moves the fixed clock to so many milliseconds after the night began. */
const moveTo = (n: Night, ms: number) => n.t.mock.timers.setTime(NOW.getTime() + ms);

/** Starts a night: a fresh drafts database, fresh seeded bytes, the clock back at its start, and a new draft. */
async function begin(t: TestContext, w: World, tag: string, seed: number, body: Omit<CreateBody, 'actionId' | 'hostToken' | 'hostKey' | 'host'>, hostPlays: string | null): Promise<Night> {
  t.mock.timers.setTime(NOW.getTime());
  w.env = { ...w.env, DRAFTS_DB: metered(draftsDb()) };
  w.random = seededBytes(seed);
  const hostToken = token(`${tag}-host-link`);
  const hostPhone: Phone | null = hostPlays === null ? null : { device: token(`${tag}-${hostPlays}-phone`), agent: AGENTS[3] };
  const create: CreateBody = { actionId: w.actionId(), hostToken, hostKey: HOST_KEY, ...body };
  if (hostPlays !== null && hostPhone) create.host = { handle: hostPlays, deviceToken: hostPhone.device };
  const request = jsonRequest('POST', '/api/drafts', create, hostPhone ? { 'User-Agent': hostPhone.agent } : {});
  const born = await landed<WriteAnswer>(createRoute({ request, env: w.env, params: {} }), `${tag}: create`);
  const key = born.host?.door.key;
  if (!key) throw new Error(`night: ${tag}: the create answer shows no door key`);
  const n: Night = { t, w, tag, slug: born.draft.slug, hostToken, hostPhone, phones: new Map(), ids: new Map(), key, version: born.version, latest: born, rng: seeded(seed), moments: [] };
  if (hostPlays !== null && hostPhone && born.me) {
    n.phones.set(born.me.playerId, hostPhone);
    n.ids.set(hostPlays, born.me.playerId);
  }
  return n;
}

/** A host action, seen at the newest version, as a host page that keeps up sends it. */
async function hostDo(n: Night, action: HostBody, what: string): Promise<WriteAnswer> {
  const body = { actionId: n.w.actionId(), seen: n.version, ...action };
  const request = jsonRequest('POST', `/api/drafts/${n.slug}/host`, body, { ...headersOf(n.hostPhone), ...hostHeader(n.hostToken) });
  return keep(n, await landed<WriteAnswer>(hostRoute({ request, env: n.w.env, params: { slug: n.slug } }), `${n.tag}: ${what}`));
}

/** A player action from a phone. */
async function phoneDo(n: Night, phone: Phone, action: PlayerBody, what: string): Promise<WriteAnswer> {
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: n.w.actionId(), ...action }, headersOf(phone));
  return keep(n, await landed<WriteAnswer>(playerRoute({ request, env: n.w.env, params: { slug: n.slug } }), `${n.tag}: ${what}`));
}

function phoneOf(n: Night, playerId: string): Phone {
  const phone = n.phones.get(playerId);
  if (!phone) throw new Error(`night: ${n.tag}: player ${playerId} has no phone`);
  return phone;
}

function idOf(n: Night, handle: string): string {
  const id = n.ids.get(handle);
  if (id === undefined) throw new Error(`night: ${n.tag}: nobody is called ${handle}`);
  return id;
}

/** A player action from that player's own phone. */
const playerDo = (n: Night, handle: string, action: PlayerBody, what: string) => phoneDo(n, phoneOf(n, idOf(n, handle)), action, what);

/** A join through the QR link's door key, from a phone with no cookie yet. */
async function join(n: Night, handle: string): Promise<string> {
  const phone: Phone = { device: token(`${n.tag}-${handle}-phone`), agent: AGENTS[n.phones.size % 3] ?? AGENTS[0] };
  const body = { actionId: n.w.actionId(), action: 'join', handle, key: n.key, deviceToken: phone.device };
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, body, { 'User-Agent': phone.agent });
  const answer = keep(n, await landed<WriteAnswer>(playerRoute({ request, env: n.w.env, params: { slug: n.slug } }), `${n.tag}: ${handle} joins`));
  if (!answer.me) throw new Error(`night: ${n.tag}: ${handle} joined and the answer shows no player`);
  n.phones.set(answer.me.playerId, phone);
  n.ids.set(handle, answer.me.playerId);
  return answer.me.playerId;
}

async function joinAll(n: Night, handles: readonly string[]): Promise<void> {
  for (const handle of handles) await join(n, handle);
}

/** GET the snapshot as one viewer. A dead host link reads the public view, as the host page does after 401 `host`. */
async function look(n: Night, viewer: { phone?: Phone | null; host?: boolean }): Promise<Snapshot> {
  const get = (asHost: boolean) => {
    const headers = { ...headersOf(viewer.phone ?? null), ...(asHost ? hostHeader(n.hostToken) : {}) };
    return read<Snapshot>(snapshotRoute({ request: jsonRequest('GET', `/api/drafts/${n.slug}`, undefined, headers), env: n.w.env, params: { slug: n.slug } }));
  };
  let res = await get(viewer.host === true);
  if (viewer.host === true && res.status === 401 && res.body.error === 'host') res = await get(false);
  if (res.status !== 200) throw new Error(`night: ${n.tag}: a snapshot read answered ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** Records one moment: the snapshot as a stranger, as `player`, as a phone that waits for a host, and as the host. */
async function record(n: Night, name: (typeof MOMENT_NAMES)[number], label: string, player: string, contested: Phone | null = null): Promise<void> {
  const views: RecordedViews = {
    stranger: await look(n, {}),
    player: await look(n, { phone: phoneOf(n, idOf(n, player)) }),
    contested: contested ? await look(n, { phone: contested }) : null,
    host: await look(n, { phone: n.hostPhone, host: true }),
  };
  n.moments.push({ name, label, views });
}

// ---------- rankings and rounds ----------

/** Player `index` ranks every Cube, starting from a different one each, and every fifth marks the last one to avoid. */
function rankingOf(n: Night, index: number): { ranking: string[]; avoid: string[] } {
  const cubes = n.latest.cubes.map((cube) => cube.id);
  const ranking = cubes.map((_, i) => cubes[(i + index) % cubes.length] ?? '');
  const last = ranking[ranking.length - 1];
  return index % 5 === 2 && last !== undefined ? { ranking: ranking.slice(0, -1), avoid: [last] } : { ranking, avoid: [] };
}

/** Every handle but those in `skip` sends a ranking from their own phone. */
async function rankAll(n: Night, handles: readonly string[], skip: readonly string[] = []): Promise<void> {
  for (const [index, handle] of handles.entries()) {
    if (skip.includes(handle)) continue;
    await playerDo(n, handle, { action: 'ballot', flightId: '1', ...rankingOf(n, index) }, `${handle} ranks the Cubes`);
  }
}

function podOf(n: Night, podId: string): PodView {
  const pod = n.latest.pods.find((p) => p.id === podId);
  if (!pod) throw new Error(`night: ${n.tag}: pod ${podId} is not in the newest answer`);
  return pod;
}

/** The open matches of a pod's round: paired, two players, no result yet. */
function openMatches(n: Night, podId: string, round: number) {
  const found = podOf(n, podId).state.rounds.find((r) => r.number === round);
  if (!found) throw new Error(`night: ${n.tag}: pod ${podId} has no round ${round}`);
  return found.matches.filter((m) => m.b !== null && m.result === null);
}

/** Sends a seeded result for each open match of the round, from one of its two phones. `leave` keeps matches of those players open. */
async function reportRound(n: Night, podId: string, round: number, leave: readonly string[] = [], limit = Infinity): Promise<void> {
  let sent = 0;
  for (const match of openMatches(n, podId, round)) {
    if (match.b === null || leave.includes(match.a) || leave.includes(match.b)) continue;
    if (sent >= limit) return;
    const result = RESULTS[n.rng.int(0, RESULTS.length - 1)] ?? RESULTS[0];
    const reporter = n.rng.int(0, 1) === 0 ? match.a : match.b;
    await phoneDo(n, phoneOf(n, reporter), { action: 'report', podId, round, result: result as ResultInput }, `player ${reporter} reports round ${round} at pod ${podId}`);
    sent += 1;
  }
}

/** The opponent of a player in a pod's round, or null for the bye. */
function opponentOf(n: Night, podId: string, round: number, playerId: string): string | null {
  const match = podOf(n, podId).state.rounds.find((r) => r.number === round)?.matches.find((m) => m.a === playerId || m.b === playerId);
  if (!match) throw new Error(`night: ${n.tag}: player ${playerId} is not paired in round ${round}`);
  return match.a === playerId ? match.b : match.a;
}

// ---------- the nights ----------

/**
 * The main night: 8 players, 3 Cubes, a host who runs the night and does not play. One pod, three rounds, a ranking
 * a host entered, a dispute a host settles, a paused clock, a drop, finish, close, and the freeze 8 days on.
 */
async function mainNight(t: TestContext, w: World): Promise<RecordedMoment[]> {
  const n = await begin(t, w, 'main', 11, { title: 'Thursday Cube night', roundMinutes: 50, cubes: [CUBES.lantern, CUBES.thicket, CUBES.hollowCrown] }, null);
  const room = HANDLES.slice(0, 8);
  const me = 'Juniper';

  moveTo(n, 2 * MINUTE);
  await joinAll(n, room.slice(0, 3));
  await record(n, 'lobby', 'Lobby: 3 players in, 3 Cubes, nobody has ranked', me);

  moveTo(n, 6 * MINUTE);
  await joinAll(n, room.slice(3));
  moveTo(n, 9 * MINUTE);
  await rankAll(n, room, ['Fen', 'Tamsin']);
  await hostDo(n, { action: 'set-ballot', playerId: idOf(n, 'Fen'), flightId: '1', ranking: [n.latest.cubes[1]?.id ?? '', n.latest.cubes[0]?.id ?? ''] }, 'a host enters a ranking for Fen');
  await record(n, 'rankings-in', 'Rankings in: 8 players, 7 ranked, one of them entered by a host', me);

  moveTo(n, 15 * MINUTE);
  const fired = await hostDo(n, { action: 'fire', flightId: '1' }, 'seat everyone');
  const podId = fired.pods[0]?.id;
  if (!podId || fired.pods.length !== 1) throw new Error('night: main: 8 players make one pod');
  moveTo(n, 16 * MINUTE);
  await hostDo(n, { action: 'timer', podId, round: 0, op: 'start' }, 'start the draft clock');
  moveTo(n, 20 * MINUTE);
  await record(n, 'seated', 'Seated: one pod of 8, the draft clock running', me);

  // Round 1: one result in from another match, then the viewer's own match is disputed.
  moveTo(n, 60 * MINUTE);
  await hostDo(n, { action: 'start-round', podId, round: 1, startTimer: true }, 'pair round 1');
  const mine = idOf(n, me);
  const rival = opponentOf(n, podId, 1, mine);
  if (rival === null) throw new Error('night: main: the viewer has the round 1 bye, so pick another seed');
  moveTo(n, 85 * MINUTE);
  await reportRound(n, podId, 1, [mine], 1);
  await record(n, 'round-1-open', 'Round 1 open: the clock running, one result in, the viewer has not sent theirs', me);

  moveTo(n, 100 * MINUTE);
  await playerDo(n, me, { action: 'report', podId, round: 1, result: { kind: 'games', won: 2, lost: 1 } }, 'the viewer reports a 2-1 win');
  await phoneDo(n, phoneOf(n, rival), { action: 'report', podId, round: 1, result: { kind: 'games', won: 2, lost: 1 } }, 'the opponent tells it the other way');
  await reportRound(n, podId, 1);
  moveTo(n, 112 * MINUTE);
  await record(n, 'dispute', 'A dispute: round 1 is all in, time is up, and the viewer stored a result the opponent disputes', me);

  // The host settles it, pairs round 2, pauses the clock, and a player who is not the viewer drops in the middle of the round.
  await hostDo(n, { action: 'set-result', podId, round: 1, playerId: mine, result: { kind: 'games', won: 2, lost: 1 } }, 'a host settles the dispute');
  moveTo(n, 115 * MINUTE);
  await hostDo(n, { action: 'start-round', podId, round: 2, startTimer: true }, 'pair round 2');
  const leaver = podOf(n, podId)
    .state.rounds.find((r) => r.number === 2)
    ?.matches.find((m) => m.b !== null && m.a !== mine && m.b !== mine)?.a;
  if (!leaver) throw new Error('night: main: round 2 has no match without the viewer');
  moveTo(n, 130 * MINUTE);
  await phoneDo(n, phoneOf(n, leaver), { action: 'drop', podId, won: 1 }, 'a player drops in the middle of round 2');
  await reportRound(n, podId, 2, [mine], 1);
  moveTo(n, 135 * MINUTE);
  await hostDo(n, { action: 'timer', podId, round: 2, op: 'pause' }, 'pause the clock');
  await record(n, 'drop', 'A drop: round 2 open with the clock paused, one player dropped, a host-settled result in round 1', me);

  moveTo(n, 140 * MINUTE);
  await hostDo(n, { action: 'timer', podId, round: 2, op: 'resume' }, 'resume the clock');
  moveTo(n, 160 * MINUTE);
  await reportRound(n, podId, 2);
  moveTo(n, 170 * MINUTE);
  await hostDo(n, { action: 'start-round', podId, round: 3, startTimer: true }, 'pair round 3');
  moveTo(n, 205 * MINUTE);
  await reportRound(n, podId, 3);
  await record(n, 'round-3-done', 'Round 3 done: every result is in and the pod is not finished yet', me);

  moveTo(n, 210 * MINUTE);
  await hostDo(n, { action: 'finish-pod', podId }, 'finish the pod');
  await record(n, 'finished', 'Finished: the pod is locked and the standings are final', me);

  moveTo(n, 215 * MINUTE);
  await hostDo(n, { action: 'close' }, 'close the draft');
  moveTo(n, 220 * MINUTE);
  await record(n, 'closed', 'Closed: the fix window is open for hosts', me);

  moveTo(n, 215 * MINUTE + 8 * DAY);
  await record(n, 'frozen', 'Frozen: 8 days after close, host links have stopped, so the host reads the public view', me);
  return n.moments;
}

/** A pickup night with one Cube, where the host plays: the lobby, then 12 players before and after seats go out. */
async function oneCubeNight(t: TestContext, w: World): Promise<RecordedMoment[]> {
  const host = 'Wick';
  const n = await begin(t, w, 'one-cube', 23, { title: 'Saltmarsh pickup', roundMinutes: 45, cubes: [CUBES.saltmarsh] }, host);
  const room = HANDLES.filter((handle) => handle !== host).slice(0, 11);
  const me = 'Juniper';

  moveTo(n, 3 * MINUTE);
  await joinAll(n, room.slice(0, 2));
  await record(n, 'lobby-one-cube', 'A one-Cube lobby: the host plays, 3 players in, nothing to rank', me);

  moveTo(n, 8 * MINUTE);
  await joinAll(n, room.slice(2));
  await record(n, 'twelve-one-cube', '12 players, 1 Cube, before seats: the preview is one pod of 12', me);

  moveTo(n, 12 * MINUTE);
  await hostDo(n, { action: 'fire', flightId: '1' }, 'seat everyone');
  await record(n, 'twelve-one-cube-seated', '12 players, 1 Cube, seated: one pod of 12, the host has a seat too', me);
  return n.moments;
}

/** 12 players and 3 Cubes: two pods of 6, before and after seats go out. */
async function threeCubeNight(t: TestContext, w: World): Promise<RecordedMoment[]> {
  const n = await begin(t, w, 'three-cubes', 37, { title: 'Twelve at the table', cubes: [CUBES.lantern, CUBES.thicket, CUBES.saltmarsh] }, null);
  const room = HANDLES.slice(0, 12);
  const me = 'Marisol';

  moveTo(n, 4 * MINUTE);
  await joinAll(n, room);
  moveTo(n, 9 * MINUTE);
  await rankAll(n, room, ['Pell']);
  await record(n, 'twelve-three-cubes', '12 players, 3 Cubes, before seats: the preview is two pods of 6', me);

  moveTo(n, 14 * MINUTE);
  await hostDo(n, { action: 'fire', flightId: '1' }, 'seat everyone');
  await record(n, 'twelve-three-cubes-seated', '12 players, 3 Cubes, seated: two pods of 6', me);
  return n.moments;
}

/** 24 players and 4 Cubes: three pods in three different states, then the whole flight finished. */
async function threePodNight(t: TestContext, w: World): Promise<RecordedMoment[]> {
  const n = await begin(t, w, 'three-pods', 41, { title: 'Commonwealth night', cubes: [CUBES.lantern, CUBES.thicket, CUBES.hollowCrown, CUBES.saltmarsh] }, null);
  const room = HANDLES.slice(0, 24);
  const me = 'Okafor';

  moveTo(n, 5 * MINUTE);
  await joinAll(n, room);
  moveTo(n, 12 * MINUTE);
  await rankAll(n, room, ['Thane', 'Mirren', 'Yarrow']);
  moveTo(n, 20 * MINUTE);
  const fired = await hostDo(n, { action: 'fire', flightId: '1' }, 'seat everyone');
  const pods = fired.pods.map((pod) => pod.id);
  const [first, second, third] = pods;
  if (pods.length !== 3 || !first || !second || !third) throw new Error(`night: three-pods: wanted 3 pods, got ${pods.length}`);

  // Pod 1 is in the middle of round 1, pod 2 is still drafting with its clock running, pod 3 has every round 1 result in.
  moveTo(n, 22 * MINUTE);
  await hostDo(n, { action: 'timer', podId: second, round: 0, op: 'start' }, 'start the draft clock at pod 2');
  moveTo(n, 65 * MINUTE);
  await hostDo(n, { action: 'start-round', podId: first, round: 1, startTimer: true }, 'pair round 1 at pod 1');
  await hostDo(n, { action: 'start-round', podId: third, round: 1, startTimer: true }, 'pair round 1 at pod 3');
  moveTo(n, 95 * MINUTE);
  await reportRound(n, first, 1, [], 2);
  await reportRound(n, third, 1);
  await record(n, 'three-pods', 'A 3-pod flight: pod 1 in round 1, pod 2 still drafting, pod 3 with round 1 all in', me);

  moveTo(n, 100 * MINUTE);
  await reportRound(n, first, 1);
  await hostDo(n, { action: 'start-round', podId: second, round: 1, startTimer: true }, 'pair round 1 at pod 2');
  moveTo(n, 140 * MINUTE);
  await reportRound(n, second, 1);
  for (const round of [2, 3]) {
    moveTo(n, (100 + round * 50) * MINUTE);
    for (const podId of pods) await hostDo(n, { action: 'start-round', podId, round, startTimer: true }, `pair round ${round} at pod ${podId}`);
    moveTo(n, (140 + round * 50) * MINUTE);
    for (const podId of pods) await reportRound(n, podId, round);
  }
  moveTo(n, 300 * MINUTE);
  for (const podId of pods) await hostDo(n, { action: 'finish-pod', podId }, `finish pod ${podId}`);
  await record(n, 'three-pods-done', 'A 3-pod flight, finished: three final pod tables and the night standings', me);
  return n.moments;
}

/**
 * A second phone says "That's me" for Rook, so it waits for a host. The player view is Rook's first phone, which
 * sees 2 devices on the name. Later a walk-up joins after seats are out.
 */
async function contestedNight(t: TestContext, w: World): Promise<RecordedMoment[]> {
  const n = await begin(t, w, 'contested', 53, { title: 'Back room draft', cubes: [CUBES.thicket, CUBES.hollowCrown] }, null);
  const room = HANDLES.slice(0, 6);
  const me = 'Rook';

  moveTo(n, 3 * MINUTE);
  await joinAll(n, room);
  moveTo(n, 7 * MINUTE);
  await rankAll(n, room);
  moveTo(n, 9 * MINUTE);
  const second: Phone = { device: token('contested-Rook-second-phone'), agent: AGENTS[1] };
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: w.actionId(), action: 'reattach', key: n.key, playerId: idOf(n, me), deviceToken: second.device }, { 'User-Agent': second.agent });
  keep(n, await landed<WriteAnswer>(playerRoute({ request, env: w.env, params: { slug: n.slug } }), 'contested: a second phone takes the name'));
  await record(n, 'contested', 'A contested hold in the lobby: a second phone waits for a host, and the first sees 2 devices', me, second);

  moveTo(n, 15 * MINUTE);
  const fired = await hostDo(n, { action: 'fire', flightId: '1' }, 'seat everyone');
  const podId = fired.pods[0]?.id;
  if (!podId) throw new Error('night: contested: no pod after seats went out');
  moveTo(n, 55 * MINUTE);
  await hostDo(n, { action: 'start-round', podId, round: 1, startTimer: true }, 'pair round 1');
  moveTo(n, 70 * MINUTE);
  await record(n, 'contested-round', 'A contested hold in round 1: the waiting phone sees pairings, with seat notes hidden', me, second);

  moveTo(n, 75 * MINUTE);
  await join(n, LATECOMER);
  await record(n, 'latecomer', 'A latecomer waiting: the player joined after seats went out and has no seat', LATECOMER, second);
  return n.moments;
}

/** A stored seat plan the pages may find: a host planned seats, then a join and a new ranking made the plan stale. */
async function plannedNight(t: TestContext, w: World): Promise<RecordedMoment[]> {
  const n = await begin(t, w, 'planned', 67, { title: 'Planned ahead', cubes: [CUBES.lantern, CUBES.hollowCrown, CUBES.saltmarsh] }, null);
  const room = HANDLES.slice(0, 12);
  const me = 'Sorrel';

  moveTo(n, 4 * MINUTE);
  await joinAll(n, room);
  moveTo(n, 10 * MINUTE);
  await rankAll(n, room, ['Bram']);
  moveTo(n, 14 * MINUTE);
  await hostDo(n, { action: 'stage', flightId: '1' }, 'plan seats');
  await record(n, 'found-plan', 'A found seat plan: a host planned seats for 12 and nothing has changed since', me);

  moveTo(n, 18 * MINUTE);
  await join(n, 'Isolde');
  await playerDo(n, 'Bram', { action: 'ballot', flightId: '1', ...rankingOf(n, 1) }, 'Bram ranks after the plan');
  await record(n, 'found-plan-stale', 'A found seat plan, stale: one player joined and one ranked after the plan', me);
  return n.moments;
}

/**
 * The M2 night: two hosts, a seat plan changed by hand, and a report hosts should check. A co-host link is made
 * and a second one is turned off; the Cubes that run are picked, one player is placed and one featured; the plan
 * is edited; one player was added by name and has no phone, so the result their opponent sends is flagged.
 */
async function fixesNight(t: TestContext, w: World): Promise<RecordedMoment[]> {
  const n = await begin(t, w, 'fixes', 79, { title: 'Two hosts at the table', roundMinutes: 50, cubes: [CUBES.lantern, CUBES.thicket, CUBES.hollowCrown, CUBES.saltmarsh] }, null);
  const room = HANDLES.slice(0, 11);
  const me = 'Juniper';
  const walkIn = 'Garnet';

  moveTo(n, 2 * MINUTE);
  await joinAll(n, room.slice(0, 4));
  await hostDo(n, { action: 'cohost', token: token('fixes-cohost-link'), label: 'Okafor at the door' }, 'a co-host link');
  const spare = await hostDo(n, { action: 'cohost', token: token('fixes-spare-link'), label: 'Spare tablet' }, 'a second co-host link');
  const spareId = spare.host?.links.find((link) => link.label === 'Spare tablet')?.id;
  if (!spareId) throw new Error('night: fixes: the new link is not in the answer');
  moveTo(n, 4 * MINUTE);
  await hostDo(n, { action: 'revoke', hostId: spareId }, 'turn the spare link off');
  await hostDo(n, { action: 'settings', roundMinutes: 45 }, 'rounds of 45 minutes');
  await record(n, 'two-hosts', 'Two hosts: one co-host link is live, one was turned off, and the round length was changed', me);

  moveTo(n, 8 * MINUTE);
  await joinAll(n, room.slice(4));
  const added = await hostDo(n, { action: 'add-player', handle: walkIn }, 'a host adds a player by name');
  const walkInId = added.players.find((player) => player.handle === walkIn)?.id;
  if (!walkInId) throw new Error('night: fixes: the added player is not in the answer');
  n.ids.set(walkIn, walkInId);
  moveTo(n, 12 * MINUTE);
  await rankAll(n, room, ['Fen']);
  const [lantern, thicket] = n.latest.cubes.map((cube) => cube.id);
  if (!lantern || !thicket) throw new Error('night: fixes: the draft has fewer than 2 Cubes');
  await hostDo(n, { action: 'set-flight', flightId: '1', lineup: [lantern, thicket] }, 'pick the Cubes that run');
  await hostDo(n, { action: 'set-flight', flightId: '1', locks: [{ playerId: idOf(n, 'Rook'), cubeId: thicket }] }, 'place Rook');
  await hostDo(n, { action: 'set-flight', flightId: '1', featured: { playerId: idOf(n, 'Marisol'), cubeId: lantern } }, 'feature Marisol');
  moveTo(n, 15 * MINUTE);
  const staged = await hostDo(n, { action: 'stage', flightId: '1' }, 'plan seats');
  const tables = staged.host?.flights[0]?.proposal?.seating.tables ?? [];
  const fixed = [idOf(n, 'Rook'), idOf(n, 'Marisol')];
  const a = tables[0]?.seats.find((id) => !fixed.includes(id));
  const b = tables[1]?.seats.find((id) => !fixed.includes(id));
  const c = tables[1]?.seats.filter((id) => !fixed.includes(id))[1];
  if (!a || !b || !c) throw new Error('night: fixes: the plan has no two pods to trade between');
  moveTo(n, 17 * MINUTE);
  await hostDo(n, { action: 'edit-seating', flightId: '1', edit: { kind: 'swap', a, b } }, 'two players trade seats');
  await hostDo(n, { action: 'edit-seating', flightId: '1', edit: { kind: 'unseat', playerId: c } }, 'one player loses their seat');
  await record(n, 'plan-edited', 'A seat plan changed by hand: Cubes picked, one player placed, one featured, two seats traded and one player with no seat', me);

  moveTo(n, 20 * MINUTE);
  await hostDo(n, { action: 'edit-seating', flightId: '1', edit: { kind: 'seat', playerId: c, table: 2 } }, 'the player gets a seat again');
  const fired = await hostDo(n, { action: 'fire', flightId: '1' }, 'seat everyone');
  const pod = fired.pods.find((one) => one.state.players.some((player) => player.id === walkInId));
  const other = fired.pods.find((one) => one.id !== pod?.id);
  if (!pod || !other) throw new Error('night: fixes: wanted two pods, one with the added player');
  await hostDo(n, { action: 'set-pod-cube', podId: pod.id, cubeId: other.cubeId, swapWith: other.id }, 'the two pods trade Cubes');
  moveTo(n, 60 * MINUTE);
  await hostDo(n, { action: 'start-round', podId: pod.id, round: 1, startTimer: true }, 'pair round 1');
  const rival = opponentOf(n, pod.id, 1, walkInId);
  if (rival === null) throw new Error('night: fixes: the added player has the round 1 bye, so pick another seed');
  moveTo(n, 85 * MINUTE);
  await phoneDo(n, phoneOf(n, rival), { action: 'report', podId: pod.id, round: 1, result: { kind: 'games', won: 2, lost: 0 } }, 'the opponent of a player with no phone reports');
  await record(n, 'flagged', 'A flagged report: the opponent has no phone in the draft, so hosts are asked to check the result', me);
  return n.moments;
}

/**
 * Plays every scripted night and returns its moments, in the order of MOMENT_NAMES. Call it once in a test: it makes
 * that test's one world. Each night gets its own drafts database, so adding a night never moves another night's ids.
 * The output holds no clock reading and no random byte of this run, so two runs are equal.
 */
export async function recordNights(t: TestContext): Promise<RecordedMoment[]> {
  const w = world(t);
  const moments = [
    ...(await mainNight(t, w)),
    ...(await oneCubeNight(t, w)),
    ...(await threeCubeNight(t, w)),
    ...(await threePodNight(t, w)),
    ...(await contestedNight(t, w)),
    ...(await plannedNight(t, w)),
    ...(await fixesNight(t, w)),
  ];
  const names = moments.map((moment) => moment.name);
  if (names.join() !== MOMENT_NAMES.join()) throw new Error(`night: the moments do not match MOMENT_NAMES: ${names.join(', ')}`);
  return moments;
}
