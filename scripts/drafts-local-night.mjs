// The local practice night: it plays a Cube draft night against the local server over real HTTP, with a real
// cookie for every player, and prints a host link and a player link to open in a browser. Node built-ins only.
//
// It talks to http://localhost:8789 and nothing else, and it only ever makes and plays practice drafts. The host
// key comes from .dev.vars and is never printed.
//
// Run: node scripts/drafts-local-night.mjs [--players 8] [--cubes 3] [--until round-1] [--reuse "<host link>"]
// Spec: docs/drafts/PAGES.md section 12.3; docs/drafts/SETUP.md step 13.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The one address this script will talk to: wrangler in front of astro dev. */
export const LOCAL_ORIGIN = 'http://localhost:8789';

const PAGES = { home: '/cube-commonwealth/lineup/', host: '/cube-commonwealth/lineup/host/' };
const API = '/api/drafts';
const COOKIE = '__Host-drafts-device';
const HOST_HEADER = 'X-Drafts-Host';

/** Where a night can stop, in order. */
export const STOPS = ['lobby', 'rankings', 'seated', 'round-1', 'round-2', 'round-3', 'finished', 'closed'];

/** Invented players, taken from the front. */
const HANDLES = [
  'Juniper', 'Okafor', 'Marisol', 'Rook', 'Sorrel', 'Kestrel', 'Fen', 'Tamsin', 'Bram', 'Odalys', 'Wick', 'Pell',
  'Isolde', 'Garnet', 'Thane', 'Mirren', 'Quill', 'Ansel', 'Briar', 'Corvin', 'Dulcie', 'Ember', 'Linden', 'Yarrow',
];

/** Invented Cubes, taken from the front. */
const CUBE_NAMES = ['Lantern', 'Thicket', 'Hollow Crown', 'Saltmarsh', 'Ember Road', 'Glasswing'];

const RESET = 'npx wrangler d1 execute ludarium-drafts --local --command "DELETE FROM draft_limits"';

export const HELP = `Plays a practice Cube draft night against ${LOCAL_ORIGIN} and prints a host link and a player link.

Usage: node scripts/drafts-local-night.mjs [flags]

  --players <n>        how many players join, 2 to ${HANDLES.length} (default 8)
  --cubes <n>          how many Cubes are on offer, 1 to ${CUBE_NAMES.length} (default 3)
  --until <stop>       where to stop (default round-1). One of:
                         lobby      everyone has joined, nobody has ranked
                         rankings   everyone has ranked the Cubes
                         seated     seats are out, no round is paired
                         round-1    round 1 is paired with the clock running, no result sent
                         round-2    round 1 is played, round 2 is paired
                         round-3    rounds 1 and 2 are played, round 3 is paired
                         finished   every round is played and every pod is finished
                         closed     the draft is closed
  --reuse <host link>  carry on with a practice draft this script made, in place of a new one
  --help               show this help

Both servers must be running: astro dev on port 4321, and wrangler pages dev in front of it on port 8789.
The host key is read from DRAFTS_HOST_KEY in .dev.vars. This script refuses every address but ${LOCAL_ORIGIN},
and it only ever makes practice drafts.

New drafts are limited to 10 an hour for each address, and every local request counts as one address. Carry on
with --reuse, or clear the local limits with this command. It is for the local database only. Never add --remote.

  ${RESET}
`;

/** A problem to tell the person about in one line, with no stack. */
class Stop extends Error {}

// ---------- flags ----------

/** Reads the flags. Throws a Stop on anything it does not know. */
export function readFlags(args) {
  const flags = { players: 8, cubes: 3, until: 'round-1', reuse: null, help: false };
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (flag === '--help' || flag === '-h') {
      flags.help = true;
      continue;
    }
    const value = args[i + 1];
    if (value === undefined) throw new Stop(`${flag} needs a value. Try --help.`);
    i += 1;
    if (flag === '--players') flags.players = wholeNumber(flag, value, 2, HANDLES.length);
    else if (flag === '--cubes') flags.cubes = wholeNumber(flag, value, 1, CUBE_NAMES.length);
    else if (flag === '--until') {
      if (!STOPS.includes(value)) throw new Stop(`--until takes one of: ${STOPS.join(', ')}.`);
      flags.until = value;
    } else if (flag === '--reuse') flags.reuse = value;
    else if (flag === '--origin') {
      if (!isLocal(value)) throw new Stop(`This script only talks to ${LOCAL_ORIGIN}. It will not use ${value}.`);
    } else throw new Stop(`Unknown flag ${flag}. Try --help.`);
  }
  return flags;
}

function wholeNumber(flag, value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Stop(`${flag} takes a whole number from ${min} to ${max}.`);
  return n;
}

/** True only for the one local address, spelled any way a URL can spell it. */
export function isLocal(address) {
  try {
    return new URL(address).origin === LOCAL_ORIGIN;
  } catch {
    return false;
  }
}

/** The slug and host token of a host link this script printed. Throws a Stop for any other address or shape. */
export function readHostLink(link) {
  if (!isLocal(link)) throw new Stop(`--reuse takes a host link on ${LOCAL_ORIGIN}. Any other address is refused.`);
  const url = new URL(link);
  const parts = new URLSearchParams(url.hash.replace(/^#/, ''));
  const slug = parts.get('d') ?? '';
  const hostToken = parts.get('h') ?? '';
  if (url.pathname !== PAGES.host || !/^[2-9B-DF-HJ-KM-NP-TV-Z]{10}$/.test(slug) || !/^[A-Za-z0-9_-]{40,48}$/.test(hostToken)) {
    throw new Stop('--reuse takes the whole host link this script printed, in quotes, with its #d= and h= parts.');
  }
  return { slug, hostToken };
}

/** DRAFTS_HOST_KEY from .dev.vars. It is sent in one JSON body and never printed. */
function localHostKey() {
  const file = new URL('../.dev.vars', import.meta.url);
  if (!existsSync(file)) throw new Stop('No .dev.vars file. Copy .dev.vars.example to .dev.vars first (docs/drafts/SETUP.md step 13).');
  const line = readFileSync(file, 'utf8')
    .split('\n')
    .find((l) => l.trim().startsWith('DRAFTS_HOST_KEY='));
  const key = (line ?? '').trim().slice('DRAFTS_HOST_KEY='.length).trim().replace(/^["']|["']$/g, '');
  if (key.length < 24) throw new Stop('DRAFTS_HOST_KEY in .dev.vars is missing or shorter than 24 characters.');
  return key;
}

// ---------- requests ----------

const newId = () => randomBytes(16).toString('base64url');

/** 32 random bytes in base64url, drawn again until 20 different symbols show, as the server asks of a token. */
function newToken() {
  for (;;) {
    const made = randomBytes(32).toString('base64url');
    if (new Set(made).size >= 20) return made;
  }
}

/**
 * A practice player's device token, worked out from the draft's host token and the handle, so a later --reuse run
 * can act for the same players again. Fine for a local practice draft, and for nothing else.
 */
function deviceToken(hostToken, handle) {
  for (let n = 0; ; n += 1) {
    const made = createHash('sha256').update(`practice-night|${hostToken}|${handle}|${n}`).digest('base64url');
    if (new Set(made).size >= 20) return made;
  }
}

/** One request to the local API. Answers `{ status, body, cookie }`. Throws a Stop when the server is not there. */
async function call(method, path, { body, cookie, hostToken } = {}) {
  const url = new URL(path, LOCAL_ORIGIN);
  if (url.origin !== LOCAL_ORIGIN) throw new Stop(`Refused: ${url.origin} is not ${LOCAL_ORIGIN}.`);
  const headers = { Accept: 'application/json', 'User-Agent': 'drafts-local-night (Linux; practice)' };
  if (method !== 'GET') {
    headers.Origin = LOCAL_ORIGIN;
    headers['Content-Type'] = 'application/json';
  }
  if (cookie) headers.Cookie = cookie;
  if (hostToken) headers[HOST_HEADER] = hostToken;
  let res;
  try {
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    throw new Stop(`No answer from ${LOCAL_ORIGIN} (${err instanceof Error ? err.message : err}). Start astro dev on 4321 and wrangler pages dev on 8789 first.`);
  }
  const text = await res.text();
  if (res.headers.get('X-Drafts') !== '1') throw new Stop(`${method} ${url.pathname} answered ${res.status} without the drafts header. Is wrangler running the Functions on 8789?`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Stop(`${method} ${url.pathname} answered ${res.status} with something that is not JSON.`);
  }
  const set = res.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE}=`));
  return { status: res.status, body: parsed, cookie: set ? set.split(';')[0] : null };
}

/** Says what went wrong with a refused request, with the limits reset when that is the cause. */
function refusal(what, res) {
  const code = typeof res.body?.error === 'string' ? res.body.error : 'no code';
  if (res.status === 429) return new Stop(`${what}: the local rate limit said wait (${code}). Carry on later with --reuse, or clear the local limits:\n  ${RESET}`);
  if (code === 'not-set-up' || code === 'preview') return new Stop(`${what}: the local drafts database is not set up (${code}). See docs/drafts/SETUP.md step 13.`);
  if (code === 'host-key') return new Stop(`${what}: the server did not take DRAFTS_HOST_KEY from .dev.vars. Restart wrangler after changing that file.`);
  return new Stop(`${what}: the server answered ${res.status} ${code}.`);
}

// ---------- the night ----------

/** The night in hand: the draft, the host link, each player's cookie, and the newest snapshot. */
function nightOf(slug, hostToken, snapshot) {
  return { slug, hostToken, snapshot, cookies: new Map(), did: [] };
}

function adopt(night, snapshot) {
  if (snapshot && typeof snapshot.version === 'number' && snapshot.version >= night.snapshot.version && snapshot.host) night.snapshot = snapshot;
}

/** A host action at the version in hand. A stale answer is adopted and the action is sent once more, with a new id. */
async function hostDo(night, action, what) {
  for (let tries = 0; tries < 3; tries += 1) {
    const body = { actionId: newId(), seen: night.snapshot.version, ...action };
    const res = await call('POST', `${API}/${night.slug}/host`, { body, hostToken: night.hostToken });
    if (res.status === 200) {
      adopt(night, res.body);
      return res.body;
    }
    if (res.status === 409 && res.body.error === 'stale' && res.body.snapshot) {
      adopt(night, res.body.snapshot);
      continue;
    }
    throw refusal(what, res);
  }
  throw new Stop(`${what}: the draft kept changing. Is someone else playing in it?`);
}

async function refresh(night) {
  const res = await call('GET', `${API}/${night.slug}`, { hostToken: night.hostToken });
  if (res.status !== 200) throw refusal('Reading the draft', res);
  night.snapshot = res.body;
}

const handleOf = (night, id) => night.snapshot.players.find((p) => p.id === id)?.handle ?? `player ${id}`;

/** The cookie this script holds for a player: the one the server set at the join, or the one worked out from the handle. */
function cookieOf(night, playerId) {
  const known = night.cookies.get(playerId);
  if (known) return known;
  return `${COOKIE}=${deviceToken(night.hostToken, handleOf(night, playerId))}`;
}

/** A player action with that player's cookie. Answers null when this script does not hold that player. */
async function playerDo(night, playerId, action, what) {
  const res = await call('POST', `${API}/${night.slug}`, { body: { actionId: newId(), ...action }, cookie: cookieOf(night, playerId) });
  if (res.status === 200) {
    await refresh(night);
    return res.body;
  }
  if (res.status === 401 || res.body.error === 'ask-host') return null;
  if (res.status === 409 && res.body.snapshot) {
    await refresh(night);
    return null;
  }
  throw refusal(what, res);
}

async function createDraft(flags) {
  const hostToken = newToken();
  const body = {
    actionId: newId(),
    hostToken,
    hostKey: localHostKey(),
    practice: true,
    title: 'Practice night',
    roundMinutes: 50,
    cubes: CUBE_NAMES.slice(0, flags.cubes).map((name) => ({ name })),
  };
  const res = await call('POST', API, { body });
  if (res.status !== 200) throw refusal('Starting a practice draft', res);
  if (!res.body.host || res.body.draft.practice !== true) throw new Stop('The new draft did not come back as a practice draft with a host part. Stopping.');
  const night = nightOf(res.body.draft.slug, hostToken, res.body);
  night.did.push(`started a practice draft with ${flags.cubes} ${flags.cubes === 1 ? 'Cube' : 'Cubes'}`);
  return night;
}

async function reuseDraft(link) {
  const { slug, hostToken } = readHostLink(link);
  const res = await call('GET', `${API}/${slug}`, { hostToken });
  if (res.status !== 200) throw refusal('Opening the draft from --reuse', res);
  if (!res.body.host) throw new Stop('That host link no longer works for this draft.');
  if (res.body.draft.practice !== true) throw new Stop('That draft is not a practice draft. This script only plays practice drafts.');
  const night = nightOf(slug, hostToken, res.body);
  night.did.push('carried on with the practice draft from --reuse');
  return night;
}

/** Joins players through the door key, as a QR scan does, until the draft has `count` players. */
async function fillRoom(night, count) {
  const here = new Set(night.snapshot.players.map((p) => p.handle));
  let joined = 0;
  for (const handle of HANDLES) {
    if (night.snapshot.players.length >= count) break;
    if (here.has(handle)) continue;
    const key = night.snapshot.host.door.key;
    if (!key) throw new Stop('The draft has no door key any more, so nobody can join.');
    const body = { actionId: newId(), action: 'join', handle, key, deviceToken: deviceToken(night.hostToken, handle) };
    const res = await call('POST', `${API}/${night.slug}`, { body });
    if (res.status !== 200) throw refusal(`${handle} joining`, res);
    if (!res.cookie || !res.body.me) throw new Stop(`${handle} joined and the answer set no cookie. Stopping.`);
    night.cookies.set(res.body.me.playerId, res.cookie);
    joined += 1;
    await refresh(night);
  }
  if (joined > 0) night.did.push(`${joined} players joined by the door key, each with their own cookie`);
}

/** Every entered player without a ranking sends one from their own phone, or a host enters it when the phone is not ours. */
async function rankCubes(night) {
  const flight = night.snapshot.host.flights[0];
  const cubes = night.snapshot.cubes.map((cube) => cube.id);
  if (!flight || (flight.status !== 'open' && flight.status !== 'staged') || cubes.length < 2) return;
  let sent = 0;
  for (const [index, entry] of flight.entries.entries()) {
    if (entry.hasBallot) continue;
    const ranking = cubes.map((_, i) => cubes[(i + index) % cubes.length]);
    const done = await playerDo(night, entry.playerId, { action: 'ballot', flightId: flight.id, ranking }, `${handleOf(night, entry.playerId)} ranking the Cubes`);
    if (!done) await hostDo(night, { action: 'set-ballot', playerId: entry.playerId, flightId: flight.id, ranking }, `Entering a ranking for ${handleOf(night, entry.playerId)}`);
    sent += 1;
  }
  if (sent > 0) night.did.push(`${sent} players ranked the Cubes`);
}

async function seatEveryone(night) {
  const flight = night.snapshot.host.flights[0];
  if (!flight || (flight.status !== 'open' && flight.status !== 'staged')) return;
  await hostDo(night, { action: 'fire', flightId: flight.id, ...(flight.status === 'staged' ? { force: true } : {}) }, 'Seating everyone');
  const pods = night.snapshot.pods.map((pod) => `${pod.state.players.length} at ${night.snapshot.cubes.find((c) => c.id === pod.cubeId)?.name ?? 'a Cube'}`);
  night.did.push(`seated everyone: ${pods.join(', ')}`);
}

const SCORES = [
  { kind: 'games', won: 2, lost: 0 },
  { kind: 'games', won: 2, lost: 1 },
  { kind: 'games', won: 1, lost: 2 },
  { kind: 'games', won: 0, lost: 2 },
  { kind: 'games', won: 1, lost: 1, drawn: 1 },
];

/** Pairs round `round` at every pod that is ready for it, with the clock. */
async function pairRound(night, round) {
  let paired = 0;
  for (const pod of night.snapshot.pods) {
    if (pod.state.finished || pod.state.rounds.length !== round - 1 || round > pod.state.plannedRounds) continue;
    await hostDo(night, { action: 'start-round', podId: pod.id, round, startTimer: true }, `Pairing round ${round} at pod ${pod.table}`);
    paired += 1;
  }
  if (paired > 0) night.did.push(`paired round ${round} at ${paired} ${paired === 1 ? 'pod' : 'pods'} and started the clock`);
}

/** Sends a result for every open match of round `round`, from one of its two phones, or as a host when neither is ours. */
async function playRound(night, round) {
  let sent = 0;
  for (const podId of night.snapshot.pods.map((pod) => pod.id)) {
    for (;;) {
      const pod = night.snapshot.pods.find((p) => p.id === podId);
      const match = pod?.state.rounds.find((r) => r.number === round)?.matches.find((m) => m.b !== null && m.result === null);
      if (!pod || !match || pod.state.finished) break;
      const result = SCORES[(sent + match.table + round) % SCORES.length];
      const reporter = (sent + round) % 2 === 0 ? match.a : match.b;
      const what = `Round ${round}, pod ${pod.table}, match ${match.table}`;
      const done = await playerDo(night, reporter, { action: 'report', podId, round, result }, what);
      if (!done) await hostDo(night, { action: 'set-result', podId, round, playerId: reporter, result }, what);
      sent += 1;
    }
  }
  if (sent > 0) night.did.push(`sent ${sent} results for round ${round}`);
}

async function finishPods(night) {
  let finished = 0;
  for (const pod of night.snapshot.pods) {
    if (pod.state.finished) continue;
    await hostDo(night, { action: 'finish-pod', podId: pod.id }, `Finishing pod ${pod.table}`);
    finished += 1;
  }
  if (finished > 0) night.did.push(`finished ${finished} ${finished === 1 ? 'pod' : 'pods'}`);
}

/** Plays the night forward to the stop. It never goes back: a draft already past the stop is left as it is. */
async function playUntil(night, flags) {
  const stop = STOPS.indexOf(flags.until);
  if (night.snapshot.draft.status !== 'live') {
    night.did.push(`the draft is ${night.snapshot.draft.status}, so nothing more was played`);
    return;
  }
  const seatsOut = () => night.snapshot.pods.length > 0;
  if (!seatsOut()) await fillRoom(night, flags.players);
  if (stop >= STOPS.indexOf('rankings') && !seatsOut()) await rankCubes(night);
  if (stop >= STOPS.indexOf('seated')) await seatEveryone(night);
  const lastRound = Math.max(0, ...night.snapshot.pods.map((pod) => pod.state.plannedRounds));
  const pairUpTo = stop >= STOPS.indexOf('finished') ? lastRound : Math.min(lastRound, stop - STOPS.indexOf('seated'));
  for (let round = 1; round <= pairUpTo; round += 1) {
    await pairRound(night, round);
    if (round < pairUpTo || stop >= STOPS.indexOf('finished')) await playRound(night, round);
  }
  if (stop >= STOPS.indexOf('finished')) await finishPods(night);
  if (stop >= STOPS.indexOf('closed')) {
    await hostDo(night, { action: 'close' }, 'Closing the draft');
    night.did.push('closed the draft');
  }
}

/** One line that says where the draft stands now. */
function standing(snapshot) {
  const flight = snapshot.flights[0];
  const pods = snapshot.pods.map((pod) => {
    const round = pod.state.rounds.length;
    const open = pod.state.rounds.at(-1)?.matches.filter((m) => m.b !== null && m.result === null).length ?? 0;
    const where = pod.state.finished ? 'finished' : round === 0 ? 'seated' : `round ${round}, ${open} open`;
    return `pod ${pod.table} (${pod.state.players.length} players, ${where})`;
  });
  const cubes = snapshot.cubes.length === 1 ? '1 Cube' : `${snapshot.cubes.length} Cubes`;
  return `${snapshot.draft.status}, version ${snapshot.version}, ${snapshot.players.length} players, ${cubes}, ${flight ? `${flight.ballots} ranked` : 'no flight'}${pods.length ? `, ${pods.join(', ')}` : ', no seats yet'}`;
}

async function main(args) {
  const flags = readFlags(args);
  if (flags.help) {
    console.log(HELP);
    return;
  }
  const night = flags.reuse ? await reuseDraft(flags.reuse) : await createDraft(flags);
  await playUntil(night, flags);
  await refresh(night);
  const { snapshot, slug, hostToken } = night;
  const door = snapshot.host?.door;
  console.log(`Practice night "${snapshot.draft.title}" on ${LOCAL_ORIGIN}, played until ${flags.until}.`);
  for (const line of night.did) console.log(`  - ${line}`);
  console.log(`Now: ${standing(snapshot)}.`);
  console.log('');
  console.log(`Host link:   ${LOCAL_ORIGIN}${PAGES.host}#d=${slug}&h=${hostToken}`);
  if (door?.key) console.log(`Player link: ${LOCAL_ORIGIN}${PAGES.home}#d=${slug}&k=${door.key}`);
  else console.log(`Player link: ${LOCAL_ORIGIN}${PAGES.home}#d=${slug}  (the door is closed, so this link only watches)`);
  if (door?.code) console.log(`Door code:   ${door.code}`);
  console.log('');
  console.log('Open the host link in Chrome and the player link in a private window.');
  console.log(`Carry on later with: node scripts/drafts-local-night.mjs --reuse "<host link>" --until <stop>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    if (err instanceof Stop) console.error(`drafts-local-night: ${err.message}`);
    else console.error(err);
    process.exitCode = 1;
  });
}
