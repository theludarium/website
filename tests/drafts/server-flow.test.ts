// Two whole nights through the routes a page posts to, from create to close. A pickup night: the host plays and sends
// no ballot, eight people join by the QR code or the typed code, fire from open seats everyone at one Cube, three
// rounds run with the clock, players report (one agreeing report, one dispute the host settles), the pod finishes with
// its timer idle at 0, and the host closes the draft. Its seats, pairings, byes and standings were worked out by hand
// from the rules for the flight seed the scripted random bytes give, and the answers must match them. A 24-player
// night: ballots, a staging, two seating edits, fire at three Cubes, three rounds at every pod with a drop in the middle
// of a round and a walk-up added late, every pod finished, then close. Its pairings come from the answers; its
// standings must equal the engine's over the stored pod states and a tally this test keeps of every result it sent,
// every match must be reported once, and the byes must follow the rules.
// Spec: docs/drafts/DATA-AND-API.md sections 2 (A pickup night, end to end), 3, 5, 6, 7, 8 and 12 (the
// server-flow.test.ts row); docs/drafts/ENGINE.md sections 4, 6, 10, 11, 13 to 18 and 20.
// Run: node --test tests/drafts/server-flow.test.ts
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { onRequestPost as createRoute } from '../../functions/api/drafts/index.ts';
import { onRequestGet as snapshotRoute, onRequestPost as playerRoute } from '../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../functions/api/drafts/[slug]/host.ts';
import { onRequestGet as versionRoute } from '../../functions/api/drafts/[slug]/version.ts';
import { seeded } from '../../src/lib/drafts/random.ts';
import { DEVICE_COOKIE, type CreateBody, type HostAction, type PlayerAction, type Snapshot, type VersionAnswer, type WriteAnswer } from '../../src/lib/drafts/shared.ts';
import { eventStandings, podStandings } from '../../src/lib/drafts/standings.ts';
import type { PairingNote, PodState, ResultInput, Round, Seating, StandingRow } from '../../src/lib/drafts/types.ts';
import { HOST_KEY, LIBRARY, NOW, cookieHeader, hostHeader, jsonRequest, read, token, world, type Answer, type World } from './helpers.ts';

// ---------- the parts both nights use ----------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const iso = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const cookieOf = (phone: string) => `${DEVICE_COOKIE}=${phone}; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Lax`;

/** An action body without the parts the helpers add (the action id, and for a host the version it saw). */
type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type HostBody = Without<HostAction, 'actionId' | 'seen'>;
type PlayerBody = Without<PlayerAction, 'actionId'>;

/**
 * A night as the test drives it: the world, the draft's slug, the host link (and the host's own phone when the host
 * plays, sent with every host action, as from one browser), each player's phone by player id, and the newest version.
 */
type Night = { t: TestContext; w: World; slug: string; hostToken: string; hostPhone: string | null; phones: Map<string, string>; version: number };

const moveTo = (n: Night, ms: number) => n.t.mock.timers.setTime(NOW.getTime() + ms);

/** The answer of a write that must land: 200, or the test fails with what came back. */
function landed(res: Answer<WriteAnswer>, what: string): WriteAnswer {
  assert.equal(res.status, 200, `${what}: wanted 200, got ${res.status} ${JSON.stringify(res.body).slice(0, 400)}`);
  return res.body;
}

/** A landed write adds exactly 1 to the version (DATA-AND-API.md section 5, Numbers); one that changes nothing keeps it. */
function counted(n: Night, answer: WriteAnswer, what: string, changes = true): WriteAnswer {
  assert.equal(answer.version, n.version + (changes ? 1 : 0), `${what}: ${changes ? 'a write adds 1 to the version' : 'nothing written, the version stays'}`);
  n.version = answer.version;
  return answer;
}

/** A host action through POST /api/drafts/:slug/host, seen at the newest version, as a host page that keeps up sends it. */
async function hostDo(n: Night, action: HostBody, what: string): Promise<WriteAnswer> {
  const body = { actionId: n.w.actionId(), seen: n.version, ...action };
  const request = jsonRequest('POST', `/api/drafts/${n.slug}/host`, body, { ...hostHeader(n.hostToken), ...cookieHeader(n.hostPhone) });
  return counted(n, landed(await read<WriteAnswer>(hostRoute({ request, env: n.w.env, params: { slug: n.slug } })), what), what);
}

/** A player action through POST /api/drafts/:slug from the player's own phone, which carries its cookie. */
async function playerDo(n: Night, playerId: string, action: PlayerBody, what: string, changes = true): Promise<WriteAnswer> {
  const phone = n.phones.get(playerId);
  assert.ok(phone, `${what}: player ${playerId} has a phone`);
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: n.w.actionId(), ...action }, cookieHeader(phone));
  const res = await read<WriteAnswer>(playerRoute({ request, env: n.w.env, params: { slug: n.slug } }));
  const answer = counted(n, landed(res, what), what, changes);
  assert.equal(res.headers.get('Set-Cookie'), cookieOf(phone), `${what}: a player write sets the cookie again`);
  return answer;
}

/** A join from a phone that has no cookie yet: the QR code's door key or the typed code, a handle, and the phone's token. */
async function join(n: Night, handle: string, door: { key: string } | { code: string }): Promise<WriteAnswer> {
  const phone = token(`${handle}-phone`);
  const request = jsonRequest('POST', `/api/drafts/${n.slug}`, { actionId: n.w.actionId(), action: 'join', handle, deviceToken: phone, ...door });
  const res = await read<WriteAnswer>(playerRoute({ request, env: n.w.env, params: { slug: n.slug } }));
  const answer = counted(n, landed(res, `${handle} joins`), `${handle} joins`);
  assert.equal(res.headers.get('Set-Cookie'), cookieOf(phone), `${handle} joins: the answer sets the phone's cookie`);
  assert.ok(answer.me, `${handle} joins: the answer shows the new player as me`);
  n.phones.set(answer.me.playerId, phone);
  return answer;
}

/** POST /api/drafts. */
async function create(w: World, body: CreateBody): Promise<Answer<WriteAnswer>> {
  return read<WriteAnswer>(createRoute({ request: jsonRequest('POST', '/api/drafts', body), env: w.env, params: {} }));
}

/** GET /api/drafts/:slug as a stranger: no cookie, no host link. */
async function strangerLook(n: Night): Promise<Snapshot> {
  const res = await read<Snapshot>(snapshotRoute({ request: jsonRequest('GET', `/api/drafts/${n.slug}`), env: n.w.env, params: { slug: n.slug } }));
  assert.equal(res.status, 200, `a stranger reads the snapshot: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/** The public part of a snapshot, the same for every viewer at one version (DATA-AND-API.md section 8). */
function publicPart(s: Snapshot) {
  return { draft: s.draft, cubes: s.cubes, players: s.players, flights: s.flights, pods: s.pods, standings: s.standings, standingsFinal: s.standingsFinal };
}

/** The one pod of an answer that has exactly one. */
function onlyPod(answer: Snapshot) {
  assert.equal(answer.pods.length, 1, 'one pod');
  return answer.pods[0];
}

function roundOf(state: Pick<PodState, 'rounds'>, number: number): Round {
  const found = state.rounds.find((round) => round.number === number);
  assert.ok(found, `round ${number} is paired`);
  return found;
}

// ---------- the pickup night, worked out by hand ----------

/**
 * Every random byte create draws is 42, so whatever order it draws the slug, the door and the seed in, flight 1's seed
 * is the 4 bytes 42 42 42 42 read big-endian (DATA-AND-API.md section 6, Seeds): 42 * 0x01010101.
 */
const PICKUP_BYTE = 42;
const PICKUP_SEED = 707_406_378;
/** round_minutes for the night, and so the length of every round's clock. */
const PICKUP_MINUTES = 45;
const ROUND_MS = PICKUP_MINUTES * MINUTE;
/** The host (player 1, made with the draft), then the eight who join, in order: ids 2 to 9. */
const PICKUP = ['Sam', 'Ada', 'Cam', 'Ann', 'Bo', 'Dee', 'Eli', 'Fay', 'Gus'] as const;
type Handle = (typeof PICKUP)[number];
const idOf = (handle: Handle) => String(PICKUP.indexOf(handle) + 1);

/**
 * Seats, by hand from ENGINE.md section 6 step 2.5: one table, nobody featured, so seat order is drawNumber(seed,
 * 'seat', id) from smallest, with hash32 as section 20 writes it, for flight seed 707406378.
 */
const PICKUP_SEATS: Handle[] = ['Gus', 'Ann', 'Dee', 'Ada', 'Eli', 'Sam', 'Bo', 'Cam', 'Fay'];

/**
 * The rounds, by hand. Pod seed podSeed(707406378, 1) = 3961611369; its lot order is Ada, Gus, Ann, Dee, Fay, Sam,
 * Cam, Bo, Eli. Round 1 (section 13): the bye is the last of seededOrder(pod seed, 'round 1 bye', seat order), Ada;
 * the other eight in seat order pair across, seat 1 with seat 6, and so on. Round 2 (section 14): standings after round
 * 1 are Ada and Ann (3, level, lot order), Fay and Sam (3, 2-1 games, level), Dee and Cam (1, their draw), Gus and Eli
 * (0, 1-2), Bo (0, 0-2). Bo, the lowest with no bye, takes it at no cost; Dee and Cam may not meet again, so each
 * drops to a 0-point player, for a total cost of 2, and the walk back through the round 2 tie order (Sam, Gus, Fay,
 * Dee, Ann, Ada, Cam, Bo, Eli) picks Ada-Sam, Ann-Fay, Dee-Gus, Cam-Eli. Round 3: standings after round 2 are Ada 6,
 * Ann 6, Cam 4, Bo 3 (OMW 1), Sam 3 (3/4), Fay 3 (133/200), Gus 3 (83/200), Dee 1, Eli 0. Eli takes the bye; Dee
 * cannot meet Cam or Gus again, so the cheapest pairing costs 5 (Cam one point down, Dee two down to a 3), and the
 * round 3 tie order (Dee, Bo, Cam, Eli, Sam, Fay, Gus, Ann, Ada) picks Ada-Ann, Cam-Bo, Sam-Dee, Fay-Gus.
 */
const PICKUP_ROUNDS: { matches: [number, Handle, Handle][]; bye: Handle; why: 'first-round' | 'lowest' }[] = [
  {
    matches: [
      [1, 'Gus', 'Sam'],
      [2, 'Ann', 'Bo'],
      [3, 'Dee', 'Cam'],
      [4, 'Eli', 'Fay'],
    ],
    bye: 'Ada',
    why: 'first-round',
  },
  {
    matches: [
      [1, 'Ada', 'Sam'],
      [2, 'Ann', 'Fay'],
      [3, 'Dee', 'Gus'],
      [4, 'Cam', 'Eli'],
    ],
    bye: 'Bo',
    why: 'lowest',
  },
  {
    matches: [
      [1, 'Ada', 'Ann'],
      [2, 'Cam', 'Bo'],
      [3, 'Sam', 'Dee'],
      [4, 'Fay', 'Gus'],
    ],
    bye: 'Eli',
    why: 'lowest',
  },
];

/** Place, handle and points after rounds 1 and 2, by hand (ENGINE.md section 17), which the next pairing reads. */
const PICKUP_AFTER: [number, Handle, number][][] = [
  [
    [1, 'Ada', 3],
    [1, 'Ann', 3],
    [3, 'Fay', 3],
    [3, 'Sam', 3],
    [5, 'Dee', 1],
    [5, 'Cam', 1],
    [7, 'Gus', 0],
    [7, 'Eli', 0],
    [9, 'Bo', 0],
  ],
  [
    [1, 'Ada', 6],
    [2, 'Ann', 6],
    [3, 'Cam', 4],
    [4, 'Bo', 3],
    [5, 'Sam', 3],
    [6, 'Fay', 3],
    [7, 'Gus', 3],
    [8, 'Dee', 1],
    [9, 'Eli', 0],
  ],
];

type Exact = { mwp: string; omw: string; gwp: string; ogw: string };

function row(handle: Handle, place: number, points: number, record: [number, number, number], byes: number, games: [number, number, number], exact: Exact, shown: [number, number, number, number]): StandingRow {
  const [wins, losses, draws] = record;
  const [mwp, omw, gwp, ogw] = shown;
  return { player: idOf(handle), place, points, wins, losses, draws, byes, missed: 0, games: { won: games[0], lost: games[1], drawn: games[2] }, mwp, omw, gwp, ogw, exact, dropped: false };
}

/**
 * The final standings, by hand from ENGINE.md section 17 over the nine records below; every fraction was worked in
 * lowest terms and rounded half up to 4 places. No two players are level, so no place is shared.
 * Ann beat Bo 2-0, Fay 2-1 and Ada 2-1. Cam drew Dee 1-1-1, beat Eli 2-0 and Bo (a bare win, 2-0). Ada had the round 1
 * bye, beat Sam 2-0, lost to Ann 1-2. Sam beat Gus 2-1, lost to Ada 0-2, beat Dee 2-0. Fay beat Eli 2-1, lost to Ann
 * 1-2, drew Gus (bare, 1-1). Gus lost to Sam 1-2, beat Dee 2-1, drew Fay. Bo lost to Ann 0-2, had the round 2 bye,
 * lost to Cam (bare). Eli lost to Fay 1-2 and Cam 0-2, had the round 3 bye. Dee drew Cam, lost to Gus 1-2 and Sam 0-2.
 */
const PICKUP_FINAL: StandingRow[] = [
  row('Ann', 1, 9, [3, 0, 0], 0, [6, 2, 0], { mwp: '1/1', omw: '13/27', gwp: '3/4', ogw: '65/126' }, [1, 0.4815, 0.75, 0.5159]),
  row('Cam', 2, 7, [2, 0, 1], 0, [5, 1, 1], { mwp: '7/9', omw: '299/900', gwp: '16/21', ogw: '2293/6300' }, [0.7778, 0.3322, 0.7619, 0.364]),
  row('Ada', 3, 6, [2, 1, 0], 1, [5, 2, 0], { mwp: '2/3', omw: '5/6', gwp: '5/7', ogw: '37/56' }, [0.6667, 0.8333, 0.7143, 0.6607]),
  row('Sam', 4, 6, [2, 1, 0], 0, [4, 3, 0], { mwp: '2/3', omw: '1297/2700', gwp: '4/7', ogw: '1081/2100' }, [0.6667, 0.4804, 0.5714, 0.5148]),
  row('Fay', 5, 4, [1, 1, 1], 0, [4, 4, 0], { mwp: '4/9', omw: '16/27', gwp: '1/2', ogw: '47/84' }, [0.4444, 0.5926, 0.5, 0.5595]),
  row('Gus', 6, 4, [1, 1, 1], 0, [4, 4, 0], { mwp: '4/9', omw: '1297/2700', gwp: '1/2', ogw: '327/700' }, [0.4444, 0.4804, 0.5, 0.4671]),
  row('Bo', 7, 3, [1, 2, 0], 1, [2, 4, 0], { mwp: '1/3', omw: '8/9', gwp: '1/3', ogw: '127/168' }, [0.3333, 0.8889, 0.3333, 0.756]),
  row('Eli', 8, 3, [1, 2, 0], 1, [3, 4, 0], { mwp: '1/3', omw: '11/18', gwp: '3/7', ogw: '53/84' }, [0.3333, 0.6111, 0.4286, 0.631]),
  row('Dee', 9, 1, [0, 2, 1], 0, [2, 5, 1], { mwp: '33/100', omw: '17/27', gwp: '33/100', ogw: '11/18' }, [0.33, 0.6296, 0.33, 0.6111]),
];

const BYE_RESULT = { winner: 'a', games: { a: 2, b: 0, drawn: 0 } };

/** A round's pairing as handles: [table, a, b] per match, then [null, holder, null] for the bye; and its notes. */
function pairingOf(round: Round, handleOf: (id: string) => string): { matches: [number | null, string, string | null][]; notes: PairingNote[] } {
  return { matches: round.matches.map((m) => [m.table, handleOf(m.a), m.b === null ? null : handleOf(m.b)]), notes: round.notes };
}

/** The pod's standings as [place, handle, points], for the checks between rounds. */
const placesOf = (rows: StandingRow[], handleOf: (id: string) => string) => rows.map((r): [number, string, number] => [r.place, handleOf(r.player), r.points]);

test('a pickup night end to end: the host plays with no ballot, eight join, fire from open, three timed rounds, finish and close', async (t) => {
  const w = world(t);
  w.random = (bytes) => bytes.fill(PICKUP_BYTE);
  const hostToken = token('pickup-host');
  const hostPhone = token('Sam-phone');

  // 1. Create: the host key, a host token the page made, the one Cube on the table, and the host playing as Sam with
  //    this phone's token. One batch makes the draft, its door, flight 1, the host link, and Sam's player, hold and
  //    flight 1 entry with no ballot.
  const made = await create(w, {
    actionId: w.actionId(),
    hostToken,
    hostKey: HOST_KEY,
    title: 'Saturday pickup',
    roundMinutes: PICKUP_MINUTES,
    cubes: [{ libraryId: LIBRARY.arcana.id }],
    host: { handle: 'Sam', deviceToken: hostPhone },
  });
  const born = landed(made, 'create');
  assert.equal(made.headers.get('Set-Cookie'), cookieOf(hostPhone), 'the host plays: the create answer sets the phone cookie');
  assert.equal(born.version, 1);
  assert.deepEqual(born.draft, {
    slug: born.draft.slug,
    title: 'Saturday pickup',
    status: 'live',
    closesAt: iso(24 * HOUR),
    closedAt: null,
    roundMinutes: PICKUP_MINUTES,
    practice: false,
    doorOpen: true,
  });
  assert.deepEqual(born.cubes, [{ id: '1', libraryId: LIBRARY.arcana.id, name: 'Arcana', owner: 'Ash' }]);
  assert.deepEqual(born.players, [{ id: '1', handle: 'Sam' }]);
  assert.deepEqual(born.flights, [{ id: '1', number: 1, status: 'open', entered: 1, ballots: 0 }]);
  assert.deepEqual([born.pods, born.standings, born.standingsFinal], [[], null, false]);
  assert.deepEqual(born.me, { playerId: '1', holdId: '1', holds: 1, contested: false, entries: [{ flightId: '1', hasBallot: false, ballot: null, enteredBy: null }], seats: [] });
  assert.ok(born.host, 'the new link sees the host part');
  assert.equal(born.host.role, 'host');
  assert.equal(born.host.flights[0]?.seed, PICKUP_SEED, 'flight 1 seed: four random bytes read big-endian');
  const code = born.host.door.code;
  const key = born.host.door.key;
  assert.ok(code !== null && key !== null, 'the host sees the door code and key to show in the room');
  const n: Night = { t, w, slug: born.draft.slug, hostToken, hostPhone, phones: new Map([['1', hostPhone]]), version: born.version };

  // 2. Eight join: four scan the QR code (the door key), four type the code, the way a phone keyboard gives it. With one
  //    Cube nobody sends a ballot. Each enters flight 1 with no ballot.
  moveTo(n, 2 * MINUTE);
  const typed = `${code.slice(0, 2).toLowerCase()}-${code.slice(2).toLowerCase()}`;
  for (const [i, handle] of PICKUP.slice(1).entries()) {
    const answer = await join(n, handle, i % 2 === 0 ? { key } : { code: typed });
    assert.equal(answer.me?.playerId, idOf(handle), `${handle} is player ${idOf(handle)}`);
    assert.deepEqual(answer.me?.entries, [{ flightId: '1', hasBallot: false, ballot: null, enteredBy: null }], `${handle} enters flight 1 with no ballot`);
  }
  const handleOf = (id: string) => PICKUP[Number(id) - 1] ?? `unknown ${id}`;

  // 3. Fire from open: the server stages and fires in one write. One pod at the one Cube, everyone seated, the host too,
  //    in the seat order worked out above; the drafting clock (round 0) idle at the full round length.
  moveTo(n, 10 * MINUTE);
  const fired = await hostDo(n, { action: 'fire', flightId: '1' }, 'fire from open');
  assert.deepEqual(
    fired.players,
    PICKUP.map((handle) => ({ id: idOf(handle), handle })),
  );
  assert.deepEqual(fired.flights, [{ id: '1', number: 1, status: 'running', entered: 9, ballots: 0 }]);
  const seated = onlyPod(fired);
  assert.deepEqual([seated.id, seated.flightId, seated.table, seated.cubeId, seated.status], ['1', '1', 1, '1', 'seated']);
  assert.deepEqual(seated.state, {
    plannedRounds: 3,
    players: PICKUP_SEATS.map((handle, i) => ({ id: idOf(handle), seat: i + 1, missed: [], droppedAfter: null })),
    rounds: [],
    finished: false,
  });
  assert.deepEqual(seated.timer, { round: 0, state: 'idle', lengthMs: ROUND_MS, remainingMs: ROUND_MS, endsAt: null });
  // Sam's own seat, as his phone sees it: no ballot, so rank 0, carry 0, and a lineup nobody ranked (ENGINE.md section 10).
  assert.deepEqual(fired.me?.seats, [
    { flightId: '1', podId: '1', rank: 0, avoided: false, carry: 0, reason: { code: 'no-ballot', rank: 0, ranked: 0, misses: [], line: null }, lineupBy: 'no-ballots' },
  ]);
  assert.equal(fired.standingsFinal, false);

  // The host starts the drafting clock: idle to running at the time it had left.
  moveTo(n, 11 * MINUTE);
  const drafting = await hostDo(n, { action: 'timer', podId: '1', round: 0, op: 'start' }, 'start the drafting clock');
  const draftClock = onlyPod(drafting).timer;
  assert.deepEqual([draftClock.round, draftClock.state, draftClock.lengthMs, draftClock.endsAt], [0, 'running', ROUND_MS, iso(11 * MINUTE + ROUND_MS)]);

  // 4. Round 1 with the clock.
  const roundStart = [50 * MINUTE, 100 * MINUTE, 150 * MINUTE];
  moveTo(n, roundStart[0]);
  const one = onlyPod(await hostDo(n, { action: 'start-round', podId: '1', round: 1, startTimer: true }, 'start round 1'));
  assert.equal(one.status, 'playing');
  const clock1 = one.timer;
  assert.deepEqual([clock1.round, clock1.state, clock1.lengthMs, clock1.endsAt], [1, 'running', ROUND_MS, iso(roundStart[0] + ROUND_MS)], 'round 1 clock');
  checkPairing(roundOf(one.state, 1), 0, handleOf);

  moveTo(n, roundStart[0] + 35 * MINUTE);
  const r1 = [
    await playerDo(n, idOf('Sam'), { action: 'report', podId: '1', round: 1, result: { kind: 'games', won: 2, lost: 1 } }, 'Sam reports a 2-1 win'),
    await playerDo(n, idOf('Ann'), { action: 'report', podId: '1', round: 1, result: { kind: 'games', won: 2, lost: 0 } }, 'Ann reports a 2-0 win'),
    await playerDo(n, idOf('Dee'), { action: 'report', podId: '1', round: 1, result: { kind: 'games', won: 1, lost: 1, drawn: 1 } }, 'Dee reports a draw'),
  ];
  assert.deepEqual(
    r1.map((answer) => answer.notices ?? []),
    [[], [], []],
  );
  // Cam reports the same draw from the other side: it agrees, so nothing is written and the version stays.
  const agreed = await playerDo(n, idOf('Cam'), { action: 'report', podId: '1', round: 1, result: { kind: 'games', won: 1, lost: 1, drawn: 1 } }, 'Cam agrees', false);
  assert.deepEqual(agreed.notices, [{ kind: 'same-report' }]);
  const afterOne = onlyPod(await playerDo(n, idOf('Fay'), { action: 'report', podId: '1', round: 1, result: { kind: 'games', won: 2, lost: 1 } }, 'Fay reports a 2-1 win'));
  assert.deepEqual(
    roundOf(afterOne.state, 1)
      .matches.filter((m) => m.b !== null)
      .map((m) => [m.table, m.result, m.reportedBy, m.dispute]),
    [
      [1, { winner: 'b', games: { a: 1, b: 2, drawn: 0 } }, idOf('Sam'), null],
      [2, { winner: 'a', games: { a: 2, b: 0, drawn: 0 } }, idOf('Ann'), null],
      [3, { winner: 'draw', games: { a: 1, b: 1, drawn: 1 } }, idOf('Dee'), null],
      [4, { winner: 'b', games: { a: 1, b: 2, drawn: 0 } }, idOf('Fay'), null],
    ],
    'round 1 results, each seen from side a, each kept as its first report gave it',
  );
  assert.deepEqual(placesOf(afterOne.standings.rows, handleOf), PICKUP_AFTER[0], 'standings after round 1');

  // 5. Round 2: the clock paused and resumed, a dispute the host settles.
  moveTo(n, roundStart[1]);
  const two = onlyPod(await hostDo(n, { action: 'start-round', podId: '1', round: 2, startTimer: true }, 'start round 2'));
  checkPairing(roundOf(two.state, 2), 1, handleOf);
  assert.deepEqual([two.timer.round, two.timer.state, two.timer.endsAt], [2, 'running', iso(roundStart[1] + ROUND_MS)], 'round 2 clock');
  moveTo(n, roundStart[1] + 10 * MINUTE);
  const paused = onlyPod(await hostDo(n, { action: 'timer', podId: '1', round: 2, op: 'pause' }, 'pause round 2')).timer;
  assert.deepEqual(paused, { round: 2, state: 'paused', lengthMs: ROUND_MS, remainingMs: ROUND_MS - 10 * MINUTE, endsAt: null });
  moveTo(n, roundStart[1] + 15 * MINUTE);
  const resumed = onlyPod(await hostDo(n, { action: 'timer', podId: '1', round: 2, op: 'resume' }, 'resume round 2')).timer;
  assert.deepEqual([resumed.round, resumed.state, resumed.lengthMs, resumed.endsAt], [2, 'running', ROUND_MS, iso(roundStart[1] + 15 * MINUTE + ROUND_MS - 10 * MINUTE)]);

  moveTo(n, roundStart[1] + 40 * MINUTE);
  await playerDo(n, idOf('Ada'), { action: 'report', podId: '1', round: 2, result: { kind: 'games', won: 2, lost: 0 } }, 'Ada reports a 2-0 win');
  await playerDo(n, idOf('Ann'), { action: 'report', podId: '1', round: 2, result: { kind: 'games', won: 2, lost: 1 } }, 'Ann reports a 2-1 win');
  // Fay tells it the other way: the first report stands and a dispute is raised for the hosts.
  const disputed = await playerDo(n, idOf('Fay'), { action: 'report', podId: '1', round: 2, result: { kind: 'games', won: 2, lost: 1 } }, 'Fay disputes');
  assert.deepEqual(disputed.notices, [{ kind: 'dispute', round: 2, table: 2 }]);
  const atTwo = roundOf(onlyPod(disputed).state, 2).matches[1];
  assert.deepEqual(
    [atTwo?.result, atTwo?.reportedBy, atTwo?.dispute],
    [{ winner: 'a', games: { a: 2, b: 1, drawn: 0 } }, idOf('Ann'), { result: { winner: 'b', games: { a: 1, b: 2, drawn: 0 } }, by: idOf('Fay') }],
  );
  await playerDo(n, idOf('Gus'), { action: 'report', podId: '1', round: 2, result: { kind: 'games', won: 2, lost: 1 } }, 'Gus reports a 2-1 win');
  await playerDo(n, idOf('Cam'), { action: 'report', podId: '1', round: 2, result: { kind: 'games', won: 2, lost: 0 } }, 'Cam reports a 2-0 win');
  // The host settles it as Ann told it.
  const settled = onlyPod(
    await hostDo(n, { action: 'set-result', podId: '1', round: 2, playerId: idOf('Ann'), result: { kind: 'games', won: 2, lost: 1 } }, 'the host settles the dispute'),
  );
  const fixed = roundOf(settled.state, 2).matches[1];
  assert.deepEqual([fixed?.result, fixed?.reportedBy, fixed?.dispute], [{ winner: 'a', games: { a: 2, b: 1, drawn: 0 } }, 'host', null]);
  assert.deepEqual(placesOf(settled.standings.rows, handleOf), PICKUP_AFTER[1], 'standings after round 2');

  // 6. Round 3, with a bare loss and a bare draw reported.
  moveTo(n, roundStart[2]);
  const three = onlyPod(await hostDo(n, { action: 'start-round', podId: '1', round: 3, startTimer: true }, 'start round 3'));
  checkPairing(roundOf(three.state, 3), 2, handleOf);
  assert.deepEqual([three.timer.round, three.timer.state, three.timer.endsAt], [3, 'running', iso(roundStart[2] + ROUND_MS)], 'round 3 clock');
  moveTo(n, roundStart[2] + 38 * MINUTE);
  await playerDo(n, idOf('Ann'), { action: 'report', podId: '1', round: 3, result: { kind: 'games', won: 2, lost: 1 } }, 'Ann reports a 2-1 win');
  await playerDo(n, idOf('Bo'), { action: 'report', podId: '1', round: 3, result: { kind: 'loss' } }, 'Bo reports a loss');
  await playerDo(n, idOf('Sam'), { action: 'report', podId: '1', round: 3, result: { kind: 'games', won: 2, lost: 0 } }, 'Sam reports a 2-0 win');
  const lastReport = await playerDo(n, idOf('Gus'), { action: 'report', podId: '1', round: 3, result: { kind: 'draw' } }, 'Gus reports a draw');
  const played = onlyPod(lastReport);
  assert.deepEqual(
    roundOf(played.state, 3).matches.map((m) => [m.table, m.result]),
    [
      [1, { winner: 'b', games: { a: 1, b: 2, drawn: 0 } }],
      [2, { winner: 'a', games: null }],
      [3, { winner: 'a', games: { a: 2, b: 0, drawn: 0 } }],
      [4, { winner: 'draw', games: null }],
      [null, BYE_RESULT],
    ],
  );
  // Every result is in, but the pod is not finished: the standings are whole and not yet final.
  assert.deepEqual(played.standings, { rows: PICKUP_FINAL, didNotPlay: [] }, 'standings after round 3');
  assert.deepEqual([lastReport.standings, lastReport.standingsFinal], [null, false], 'one pod: no event standings; not final before finish');

  // 7. Finish: the pod and the flight finish, the clock is left idle at 0, and the standings are final.
  moveTo(n, roundStart[2] + 45 * MINUTE);
  const finished = await hostDo(n, { action: 'finish-pod', podId: '1' }, 'finish the pod');
  const done = onlyPod(finished);
  assert.deepEqual([done.status, done.state.finished], ['finished', true]);
  assert.deepEqual(done.timer, { round: 3, state: 'idle', lengthMs: ROUND_MS, remainingMs: 0, endsAt: null });
  assert.deepEqual(finished.flights, [{ id: '1', number: 1, status: 'finished', entered: 9, ballots: 0 }]);
  assert.deepEqual(done.standings, { rows: PICKUP_FINAL, didNotPlay: [] }, 'final standings');
  assert.deepEqual([finished.standings, finished.standingsFinal], [null, true]);
  assert.deepEqual(finished.host?.flags, [], 'every report came from a clean hold whose opponent holds their own phone: nothing to flag');

  // 8. Close: the door goes, private seat data goes, the pod and its standings stay as they stand.
  moveTo(n, roundStart[2] + 55 * MINUTE);
  const closed = await hostDo(n, { action: 'close' }, 'close');
  assert.deepEqual(closed.draft, {
    slug: n.slug,
    title: 'Saturday pickup',
    status: 'closed',
    closesAt: iso(24 * HOUR),
    closedAt: iso(roundStart[2] + 55 * MINUTE),
    roundMinutes: PICKUP_MINUTES,
    practice: false,
    doorOpen: false,
  });
  assert.deepEqual(closed.pods, finished.pods, 'the pod stays exactly as it stood');
  assert.deepEqual([closed.standings, closed.standingsFinal], [null, true]);
  assert.deepEqual([closed.host?.door.code, closed.host?.door.key, closed.host?.door.open], [null, null, false]);
  assert.deepEqual(closed.me?.seats, [{ flightId: '1', podId: '1', rank: null, avoided: null, carry: null, reason: null, lineupBy: null }]);

  // A stranger sees the same night, and the poll says closed with the slow floor.
  const seen = await strangerLook(n);
  assert.deepEqual([seen.me, seen.host, seen.version], [null, null, closed.version]);
  assert.deepEqual(publicPart(seen), publicPart(closed));
  const poll = await read<VersionAnswer>(versionRoute({ request: jsonRequest('GET', `/api/drafts/${n.slug}/version`), env: w.env, params: { slug: n.slug } }));
  assert.deepEqual([poll.status, poll.body], [200, { version: closed.version, status: 'closed', minPollMs: 60_000, now: iso(roundStart[2] + 55 * MINUTE) }]);
});

/** Round `index + 1` of the pickup night as worked out by hand: the tables, the bye last with its 2-0, and the bye note. */
function checkPairing(round: Round, index: number, handleOf: (id: string) => string): void {
  const want = PICKUP_ROUNDS[index];
  const got = pairingOf(round, handleOf);
  assert.deepEqual(got.matches, [...want.matches, [null, want.bye, null]], `round ${index + 1} pairing`);
  assert.deepEqual(got.notes, [{ kind: 'bye', player: idOf(want.bye), why: want.why }], `round ${index + 1} notes`);
  assert.deepEqual([round.stale, round.repairs], [false, 0]);
  // ENGINE.md section 14 gives the bye its 2-0 from the start and does not say who reported it; nobody did, so null.
  const bye = round.matches[round.matches.length - 1];
  assert.deepEqual([bye?.result, bye?.reportedBy, bye?.dispute], [BYE_RESULT, null, null], `round ${index + 1}: the bye holds its 2-0 from the start`);
  assert.ok(
    round.matches.slice(0, -1).every((m) => m.result === null && m.reportedBy === null && m.dispute === null),
    `round ${index + 1}: every match starts open`,
  );
}

// ---------- the 24-player night ----------

/** The 24 who come at the start, ids 1 to 24 in this order, and the walk-up who comes after fire (id 25). */
const CROWD = ['Ash', 'Bay', 'Cove', 'Dell', 'Elm', 'Fen', 'Glen', 'Heath', 'Ivy', 'Jay', 'Kit', 'Lark', 'Moss', 'Nell', 'Oak', 'Pip', 'Quinn', 'Reed', 'Sage', 'Tam', 'Uma', 'Vale', 'Wren', 'Yara'];
const WALK_UP = 'Zed';
/** The Cubes on offer, by Library id: draft Cubes 1 to 4 in this order. */
const OFFER = [LIBRARY.arcana, LIBRARY.bramble, LIBRARY.cinder, LIBRARY.lantern];
/** Seeds the results: which result each match gets and which of its players reports it. */
const RESULT_SEED = 2412;

/** Player i's ballot (0-based): every sixth sends none; the rest rank two or three of the first three Cubes, and every fourth marks Lantern. */
function ballotOf(i: number): { ranking: string[]; avoid: string[] } | null {
  if (i % 6 === 5) return null;
  const rankings = [['1', '2'], ['2', '3'], ['3', '1'], ['1', '3', '2'], ['2', '1']];
  return { ranking: rankings[i % 5] ?? [], avoid: i % 4 === 0 ? ['4'] : [] };
}

/** One side's share of a match by ENGINE.md section 17: points, and games, a bare result counting 2-0, 1-1 or 0-2. */
type Share = { points: number; won: number; lost: number; drawn: number };
const share = (points: number, won: number, lost: number, drawn: number): Share => ({ points, won, lost, drawn });

/** Results a player may report, told from their own side, with what each gives them and their opponent (section 15). */
const RESULTS: { input: ResultInput; mine: Share; theirs: Share }[] = [
  { input: { kind: 'games', won: 2, lost: 0 }, mine: share(3, 2, 0, 0), theirs: share(0, 0, 2, 0) },
  { input: { kind: 'games', won: 2, lost: 1 }, mine: share(3, 2, 1, 0), theirs: share(0, 1, 2, 0) },
  { input: { kind: 'games', won: 1, lost: 2 }, mine: share(0, 1, 2, 0), theirs: share(3, 2, 1, 0) },
  { input: { kind: 'games', won: 0, lost: 2 }, mine: share(0, 0, 2, 0), theirs: share(3, 2, 0, 0) },
  { input: { kind: 'games', won: 1, lost: 1, drawn: 1 }, mine: share(1, 1, 1, 1), theirs: share(1, 1, 1, 1) },
  { input: { kind: 'win' }, mine: share(3, 2, 0, 0), theirs: share(0, 0, 2, 0) },
  { input: { kind: 'loss' }, mine: share(0, 0, 2, 0), theirs: share(3, 2, 0, 0) },
  { input: { kind: 'draw' }, mine: share(1, 1, 1, 0), theirs: share(1, 1, 1, 0) },
];
const BYE = share(3, 2, 0, 0);
const MISSED = share(0, 0, 2, 0);

/** What the test expects in a player's standings row, kept from every result it sent and every bye and missed round. */
type Tally = { points: number; wins: number; losses: number; draws: number; byes: number; missed: number; games: { won: number; lost: number; drawn: number } };

function addTo(tally: Map<string, Tally>, playerId: string, got: Share, kind: 'match' | 'bye' | 'missed' = 'match'): void {
  const t = tally.get(playerId) ?? { points: 0, wins: 0, losses: 0, draws: 0, byes: 0, missed: 0, games: { won: 0, lost: 0, drawn: 0 } };
  t.points += got.points;
  if (got.points === 3) t.wins += 1;
  else if (got.points === 1) t.draws += 1;
  else t.losses += 1;
  if (kind === 'bye') t.byes += 1;
  if (kind === 'missed') t.missed += 1;
  t.games = { won: t.games.won + got.won, lost: t.games.lost + got.lost, drawn: t.games.drawn + got.drawn };
  tally.set(playerId, t);
}

/** The seating after `swap`: two seated players trade places (ENGINE.md section 11, editSeating). */
function swapPlayers(seating: Seating, a: string, b: string): Seating {
  const trade = (id: string) => (id === a ? b : id === b ? a : id);
  return { tables: seating.tables.map((table) => ({ ...table, seats: table.seats.map(trade) })), unseated: [...seating.unseated] };
}

/** The seating after `swap-tables`: two tables trade places, and numbers follow position. */
function swapTables(seating: Seating, a: number, b: number): Seating {
  const tables = seating.tables.map((table) => ({ ...table, seats: [...table.seats] }));
  const [first, second] = [tables[a - 1], tables[b - 1]];
  assert.ok(first && second, `tables ${a} and ${b} exist`);
  tables[a - 1] = second;
  tables[b - 1] = first;
  return { tables: tables.map((table, i) => ({ ...table, table: i + 1 })), unseated: [...seating.unseated] };
}

/** Every pod's stored state, in flight then table order, as the engine wrote it. */
function storedStates(w: World): { id: string; state: PodState }[] {
  return w.db.rows('SELECT id, state FROM draft_pods ORDER BY flight_id, table_number').map((r) => ({ id: String(r.id), state: JSON.parse(String(r.state)) as PodState }));
}

test('a 24-player night end to end: ballots, staging, edits, fire, three rounds at three pods with a drop and a late arrival, finish, close', async (t) => {
  const w = world(t);
  const hostToken = token('crowd-host');

  // Create: four Library Cubes; the host runs the night and does not play.
  const made = landed(
    await create(w, { actionId: w.actionId(), hostToken, hostKey: HOST_KEY, title: 'Cube night', cubes: OFFER.map((cube) => ({ libraryId: cube.id })) }),
    'create',
  );
  assert.ok(made.host, 'the new link sees the host part');
  const code = made.host.door.code;
  const key = made.host.door.key;
  assert.ok(code !== null && key !== null, 'the host sees the door code and key');
  const seed = made.host.flights[0]?.seed;
  assert.ok(typeof seed === 'number', 'the host sees flight 1 seed');
  const n: Night = { t, w, slug: made.draft.slug, hostToken, hostPhone: null, phones: new Map(), version: made.version };

  // 24 join, half by the QR code and half by the typed code, then 20 send ballots (every sixth sends none).
  moveTo(n, 5 * MINUTE);
  for (const [i, handle] of CROWD.entries()) await join(n, handle, i % 2 === 0 ? { key } : { code });
  const ids = CROWD.map((_, i) => String(i + 1));
  assert.deepEqual([...n.phones.keys()], ids, 'the 24 are players 1 to 24, in the order they joined');
  moveTo(n, 10 * MINUTE);
  for (const [i, playerId] of ids.entries()) {
    const ballot = ballotOf(i);
    if (ballot !== null) await playerDo(n, playerId, { action: 'ballot', flightId: '1', ranking: ballot.ranking, avoid: ballot.avoid }, `${CROWD[i]} sends a ballot`);
  }

  // Stage: three tables of 8 (ENGINE.md section 4), Lantern sits out, and the vote picked the Cubes.
  moveTo(n, 20 * MINUTE);
  const staged = await hostDo(n, { action: 'stage', flightId: '1' }, 'stage');
  assert.deepEqual(staged.flights, [{ id: '1', number: 1, status: 'staged', entered: 24, ballots: 20 }]);
  const proposal = staged.host?.flights[0]?.proposal;
  assert.ok(proposal, 'the host sees the proposal');
  assert.deepEqual([proposal.edits, proposal.staged.lineupBy, staged.host?.flights[0]?.stale], [0, 'vote', false]);
  assert.deepEqual(
    proposal.seating.tables.map((table) => [table.table, table.seats.length]),
    [
      [1, 8],
      [2, 8],
      [3, 8],
    ],
  );
  assert.deepEqual(proposal.seating.unseated, []);
  assert.deepEqual(proposal.seating.tables.map((table) => table.cubeId).sort(), ['1', '2', '3']);

  // Two edits: the first player at table 1 trades places with the first at table 2, then tables 2 and 3 trade places.
  moveTo(n, 22 * MINUTE);
  const [moverA, moverB] = [proposal.seating.tables[0]?.seats[0], proposal.seating.tables[1]?.seats[0]];
  assert.ok(moverA !== undefined && moverB !== undefined);
  const edited1 = await hostDo(n, { action: 'edit-seating', flightId: '1', edit: { kind: 'swap', a: moverA, b: moverB } }, 'swap two players');
  const edited2 = await hostDo(n, { action: 'edit-seating', flightId: '1', edit: { kind: 'swap-tables', a: 2, b: 3 } }, 'swap tables 2 and 3');
  const want = swapTables(swapPlayers(proposal.seating, moverA, moverB), 2, 3);
  assert.deepEqual(edited1.host?.flights[0]?.proposal?.edits, 1);
  assert.deepEqual([edited2.host?.flights[0]?.proposal?.edits, edited2.host?.flights[0]?.proposal?.seating], [2, want], 'the edited seating');
  assert.equal(edited2.host?.flights[0]?.stale, false, 'the host saw every change to the input');

  // Fire: one pod per table of the edited seating, players in its seat order; the two who traded are host-moved, and
  // every other seat keeps its staged reason, rank, avoided and carry (ENGINE.md section 11).
  moveTo(n, 25 * MINUTE);
  const fired = await hostDo(n, { action: 'fire', flightId: '1' }, 'fire');
  assert.deepEqual(
    fired.pods.map((pod) => [pod.table, pod.cubeId, pod.status, pod.state.players.map((p) => [p.id, p.seat])]),
    want.tables.map((table) => [table.table, table.cubeId, 'seated', table.seats.map((id, i) => [id, i + 1])]),
  );
  const hostFlight = fired.host?.flights[0];
  assert.deepEqual([hostFlight?.status, hostFlight?.lineupBy, hostFlight?.proposal], ['running', 'vote', null]);
  const stagedRows = new Map(proposal.staged.rows.map((r) => [r.playerId, r]));
  const cubeAt = new Map(want.tables.flatMap((table) => table.seats.map((id): [string, string] => [id, table.cubeId])));
  const podAt = new Map(fired.pods.flatMap((pod) => pod.state.players.map((p): [string, string] => [p.id, pod.id])));
  assert.equal(fired.host?.seats.length, 24);
  for (const seat of fired.host?.seats ?? []) {
    const ballot = ballotOf(Number(seat.playerId) - 1);
    if (seat.playerId === moverA || seat.playerId === moverB) {
      // Rank and ranked worked out again for the new Cube (section 11). Carry by section 9: nobody marked a Cube that
      // runs, and every ranked Cube runs, so no ballot keeps priority 0, the first-ranked Cube carries 0, any other 1.
      const cube = cubeAt.get(seat.playerId) ?? '';
      const rank = ballot === null ? 0 : ballot.ranking.indexOf(cube) + 1;
      const ranked = ballot === null ? 0 : ballot.ranking.length;
      const carry = ballot === null || rank === 1 ? 0 : 1;
      assert.deepEqual(
        seat,
        { flightId: '1', podId: podAt.get(seat.playerId), playerId: seat.playerId, rank, avoided: false, carry, reason: { code: 'host-moved', rank, ranked, misses: [], line: null } },
        `player ${seat.playerId} was moved by hand`,
      );
      continue;
    }
    const was = stagedRows.get(seat.playerId);
    assert.ok(was, `player ${seat.playerId} was staged`);
    assert.deepEqual([seat.rank, seat.avoided, seat.carry, seat.reason], [was.rank, was.avoided, was.carry, was.reason], `player ${seat.playerId} keeps the staged seat facts`);
  }
  const pods = fired.pods.map((pod) => pod.id);
  assert.equal(pods.length, 3);
  const [, pod2, pod3] = pods as [string, string, string];

  const rng = seeded(RESULT_SEED);
  const tally = new Map<string, Tally>();
  let latest: WriteAnswer = fired;
  /** Done matches by pod, round and table, so the conceded one is not reported again. */
  const done = new Set<string>();

  /** Starts `round` at every pod with the clock, and counts each new bye. */
  async function startEverywhere(round: number): Promise<void> {
    for (const podId of pods) {
      latest = await hostDo(n, { action: 'start-round', podId, round, startTimer: true }, `seed ${RESULT_SEED}: start round ${round} at pod ${podId}`);
      const pod = latest.pods.find((p) => p.id === podId);
      assert.ok(pod, `seed ${RESULT_SEED}: pod ${podId} is in the answer`);
      assert.deepEqual([pod.timer.round, pod.timer.state], [round, 'running'], `seed ${RESULT_SEED}: pod ${podId} round ${round} clock`);
      for (const m of roundOf(pod.state, round).matches) if (m.b === null) addTo(tally, m.a, BYE, 'bye');
    }
  }

  /** Reports every open match of `round` at `podId` through one of its players' phones, with a seeded result. */
  async function reportAll(podId: string, round: number): Promise<void> {
    const pod = latest.pods.find((p) => p.id === podId);
    assert.ok(pod, `seed ${RESULT_SEED}: pod ${podId} is in the answer`);
    for (const m of roundOf(pod.state, round).matches) {
      if (m.b === null || done.has(`${podId}|${round}|${m.table}`)) continue;
      const pick = RESULTS[rng.int(0, RESULTS.length - 1)];
      assert.ok(pick);
      const [reporter, other] = rng.int(0, 1) === 0 ? [m.a, m.b] : [m.b, m.a];
      const what = `seed ${RESULT_SEED}: pod ${podId} round ${round} table ${m.table}, player ${reporter} reports ${JSON.stringify(pick.input)}`;
      latest = await playerDo(n, reporter, { action: 'report', podId, round, result: pick.input }, what);
      assert.deepEqual(latest.notices ?? [], [], what);
      addTo(tally, reporter, pick.mine);
      addTo(tally, other, pick.theirs);
      done.add(`${podId}|${round}|${m.table}`);
    }
  }

  // Round 1 at every pod.
  moveTo(n, 60 * MINUTE);
  await startEverywhere(1);
  moveTo(n, 100 * MINUTE);
  for (const podId of pods) await reportAll(podId, 1);

  // A walk-up joins after fire: no entry and no seat until a host adds them late to pod 3, where round 1 counts as missed.
  moveTo(n, 105 * MINUTE);
  const walkedUp = await join(n, WALK_UP, { code });
  assert.deepEqual([walkedUp.me?.playerId, walkedUp.me?.entries, walkedUp.me?.seats], ['25', [], []], 'a player who joins after fire waits for a seat');
  assert.equal(walkedUp.flights[0]?.entered, 24, 'a join after fire makes no entry');
  const late = await hostDo(n, { action: 'add-late', podId: pod3, playerId: '25' }, 'add the walk-up late');
  assert.deepEqual(late.notices, [{ kind: 'late', missed: [1] }]);
  assert.equal(late.flights[0]?.entered, 25, 'add-late makes the entry the walk-up did not have');
  // No ballot: rank 0, nothing marked, and by ENGINE.md section 9 the priority stays 0 (DATA-AND-API.md section 6).
  assert.deepEqual(
    late.host?.seats.find((seat) => seat.playerId === '25'),
    { flightId: '1', podId: pod3, playerId: '25', rank: 0, avoided: false, carry: 0, reason: { code: 'host-seated', rank: 0, ranked: 0, misses: [], line: null } },
    'the walk-up is seated by hand',
  );
  assert.deepEqual(
    late.pods.find((p) => p.id === pod3)?.state.players.find((p) => p.id === '25'),
    { id: '25', seat: 9, missed: [1], droppedAfter: null },
  );
  addTo(tally, '25', MISSED, 'missed');
  latest = late;

  // Round 2. At pod 2 the player on side b of table 1 drops from their own phone before their match is reported, saying
  // they won a game: their opponent wins it 2-1 (ENGINE.md section 16).
  moveTo(n, 110 * MINUTE);
  await startEverywhere(2);
  moveTo(n, 130 * MINUTE);
  const top = roundOf(latest.pods.find((p) => p.id === pod2)?.state ?? { rounds: [] }, 2).matches[0];
  assert.ok(top && top.b !== null && top.table === 1, 'pod 2 round 2 has a table 1');
  const dropper = top.b;
  const dropped = await playerDo(n, dropper, { action: 'drop', podId: pod2, won: 1 }, `player ${dropper} drops`);
  assert.deepEqual(dropped.notices, [{ kind: 'conceded', round: 2, winner: top.a }]);
  const afterDrop = dropped.pods.find((p) => p.id === pod2)?.state;
  assert.ok(afterDrop, 'pod 2 is in the answer');
  const conceded = roundOf(afterDrop, 2).matches[0];
  assert.deepEqual(
    [conceded?.result, conceded?.reportedBy, conceded?.dispute],
    [{ winner: 'a', games: { a: 2, b: 1, drawn: 0 }, how: 'dropped' }, dropper, null],
    'the opponent wins 2-1, reported by whoever dropped the player',
  );
  assert.equal(afterDrop.players.find((p) => p.id === dropper)?.droppedAfter, 2, 'dropped after the 2 rounds paired so far');
  addTo(tally, top.a, share(3, 2, 1, 0));
  addTo(tally, dropper, share(0, 1, 2, 0));
  done.add(`${pod2}|2|1`);
  latest = dropped;
  moveTo(n, 150 * MINUTE);
  for (const podId of pods) await reportAll(podId, 2);

  // Round 3.
  moveTo(n, 170 * MINUTE);
  await startEverywhere(3);
  moveTo(n, 210 * MINUTE);
  for (const podId of pods) await reportAll(podId, 3);

  // Finish every pod: the standings are final only once the last one finishes, which finishes the flight.
  moveTo(n, 230 * MINUTE);
  for (const [i, podId] of pods.entries()) {
    latest = await hostDo(n, { action: 'finish-pod', podId }, `finish pod ${podId}`);
    const pod = latest.pods.find((p) => p.id === podId);
    assert.deepEqual([pod?.status, pod?.timer.state, pod?.timer.remainingMs, pod?.timer.endsAt], ['finished', 'idle', 0, null], `pod ${podId} finished, its clock idle at 0`);
    assert.equal(latest.standingsFinal, i === pods.length - 1, `standingsFinal after finishing pod ${podId}`);
  }
  assert.equal(latest.flights[0]?.status, 'finished');

  // The event standings are the engine's over the stored pod states, with flight 1's seed for the lot.
  const states = storedStates(w);
  assert.deepEqual(
    states.map((s) => s.id),
    pods,
  );
  const event = eventStandings(
    states.map((s) => s.state),
    seed,
  );
  assert.deepEqual(latest.standings, event, 'event standings');
  for (const { id, state } of states) {
    assert.deepEqual(latest.pods.find((p) => p.id === id)?.standings, podStandings(state), `pod ${id} standings`);
  }

  // Points add up: each row's record is exactly what this test reported, plus byes and the missed round.
  assert.equal(event.length, 25, 'every player who played has a row');
  for (const r of event) {
    const want = tally.get(r.player);
    assert.deepEqual({ points: r.points, wins: r.wins, losses: r.losses, draws: r.draws, byes: r.byes, missed: r.missed, games: r.games }, want, `seed ${RESULT_SEED}: player ${r.player}'s record`);
    assert.equal(r.dropped, r.player === dropper, `seed ${RESULT_SEED}: only player ${dropper} is marked dropped`);
  }
  const total = [...tally.values()].reduce((sum, t) => sum + t.points, 0);
  assert.equal(
    event.reduce((sum, r) => sum + r.points, 0),
    total,
    `seed ${RESULT_SEED}: the points add up`,
  );

  // Every match was reported once: one report action per match, none for the one the drop gave away; no result open or disputed.
  const reports = new Map<string, number>();
  for (const action of w.db.rows("SELECT pod_id, player_id, detail FROM draft_actions WHERE kind = 'report'")) {
    const round = (JSON.parse(String(action.detail)) as { round?: number }).round ?? 0;
    const state = states.find((s) => s.id === String(action.pod_id))?.state;
    const match = state?.rounds.find((r) => r.number === round)?.matches.find((m) => m.a === String(action.player_id) || m.b === String(action.player_id));
    assert.ok(match, `seed ${RESULT_SEED}: a report names a match of its pod and round`);
    const at = `${String(action.pod_id)}|${round}|${match.table}`;
    reports.set(at, (reports.get(at) ?? 0) + 1);
  }
  for (const { id, state } of states) {
    for (const round of state.rounds) {
      for (const m of round.matches) {
        if (m.b === null) continue;
        const at = `${id}|${round.number}|${m.table}`;
        const gaveAway = at === `${pod2}|2|1`;
        assert.equal(reports.get(at) ?? 0, gaveAway ? 0 : 1, `seed ${RESULT_SEED}: match ${at} reported once`);
        assert.ok(m.result !== null && m.dispute === null, `seed ${RESULT_SEED}: match ${at} has a result and no dispute`);
        assert.ok(m.reportedBy === m.a || m.reportedBy === m.b, `seed ${RESULT_SEED}: match ${at} was reported by one of its players`);
      }
    }
  }
  assert.equal(w.db.rows("SELECT id FROM draft_actions WHERE kind = 'drop'").length, 1, 'one drop');

  // Byes as the rules say (ENGINE.md sections 13 and 14): one exactly when a round pairs an odd number of players, never
  // a second for anyone, 2-0 from the start, and with the note `lowest` only for the last player without one by the
  // standings after the round before.
  const byeRounds: string[] = [];
  for (const { id, state } of states) {
    const had = new Set<string>();
    for (const round of state.rounds) {
      const paired = round.matches.flatMap((m) => (m.b === null ? [m.a] : [m.a, m.b]));
      const byes = round.matches.filter((m) => m.b === null);
      const where = `seed ${RESULT_SEED}: pod ${id} round ${round.number}`;
      assert.equal(byes.length, paired.length % 2, `${where}: a bye exactly when the count is odd`);
      const bye = byes[0];
      if (bye === undefined) continue;
      byeRounds.push(`${id}|${round.number}`);
      assert.deepEqual([bye.table, bye.result, bye.reportedBy, bye.dispute], [null, BYE_RESULT, null, null], `${where}: the bye`);
      assert.ok(!had.has(bye.a), `${where}: nobody gets a second bye`);
      const note = round.notes.find((x) => x.kind === 'bye');
      assert.ok(note && note.kind === 'bye' && note.player === bye.a, `${where}: the bye note names the holder`);
      const order = podStandings(state, round.number - 1)
        .rows.map((r) => r.player)
        .filter((p) => paired.includes(p));
      const lowest = [...order].reverse().find((p) => !had.has(p));
      assert.ok(note.why === 'lowest' || note.why === 'moved-up', `${where}: a later round's bye is lowest or moved up`);
      assert.equal(note.why === 'lowest', bye.a === lowest, `${where}: lowest means the last player without a bye`);
      had.add(bye.a);
    }
  }
  // Pod 1 kept 8 players: no bye. Pod 2 lost one in round 2: a bye in round 3. Pod 3 gained one for round 2: byes in rounds 2 and 3.
  assert.deepEqual(byeRounds, [`${pod2}|3`, `${pod3}|2`, `${pod3}|3`], `seed ${RESULT_SEED}: the rounds with a bye`);

  // Close: the standings and every pod stay as they stood, and stay final.
  moveTo(n, 240 * MINUTE);
  const closed = await hostDo(n, { action: 'close' }, 'close');
  assert.deepEqual([closed.draft.status, closed.draft.closedAt, closed.draft.doorOpen], ['closed', iso(240 * MINUTE), false]);
  assert.deepEqual(closed.pods, latest.pods, 'the pods stay as they stood');
  assert.deepEqual([closed.standings, closed.standingsFinal], [event, true], 'the event standings after close');
  assert.ok(
    closed.host?.seats.every((seat) => seat.rank === null && seat.avoided === null && seat.carry === null && seat.reason === null),
    'private seat data is gone after close',
  );
  const stranger = await strangerLook(n);
  assert.deepEqual(publicPart(stranger), publicPart(closed), 'a stranger sees the same closed night');
});
