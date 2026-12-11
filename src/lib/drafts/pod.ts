// One pod's Swiss rounds as a state machine: createPod seats a table once its seating fires, and
// applyPodAction turns each round start, result, drop, late arrival, repair, undo and finish into a new
// state or a refusal. Pure. The server stores the state whole and replaces it after every accepted
// action. Spec: docs/drafts/SPEC.md; ENGINE.md sections 12 to 16 and 19.
//
// No clock, no I/O, no throwing for anything a person can cause, and no change to the input: every
// accepted action works on a copy. Every random choice comes from the pod seed through pairing.ts and
// random.ts, so the same state and action always give the same answer. Every loop runs over the pod's
// players (at most 128), its rounds (at most 10), their matches, or a list in the action.
import { pairAcross, pairSwiss } from './pairing.ts';
import { seededOrder } from './random.ts';
import { podStandings } from './standings.ts';
import type {
  Actor,
  ByeWhy,
  CreatePodInput,
  Games,
  Match,
  MatchResult,
  Pairing,
  PairingInput,
  PairingNote,
  PlayerId,
  PodAction,
  PodError,
  PodErrorCode,
  PodNotice,
  PodOutcome,
  PodPlayer,
  PodState,
  ResultInput,
  Round,
} from './types.ts';

/** The most rounds a pod plays: the range the pairing weights are proven for. */
export const MAX_ROUNDS = 10;
/** The most players a pod holds, late arrivals included. */
export const MAX_POD_PLAYERS = 128;

/** Every pod refusal in plain words, for hosts and players. */
export const POD_MESSAGES = {
  finished: 'This pod is finished. Its standings are locked.',
  'not-finished': 'This pod is not finished.',
  'host-only': 'Only the host can do that.',
  'unknown-player': 'That player is not in this pod.',
  'round-open': 'Some results from this round are still missing.',
  'all-rounds-played': 'All rounds are played. Finish the pod to lock the standings.',
  'too-few-players': 'A round needs at least two players.',
  'no-such-round': 'That round has not been paired.',
  'not-paired': 'That player has no match in that round.',
  bye: 'A bye needs no result.',
  'bad-score': 'That score does not fit a best-of-three match.',
  'not-your-match': 'You can only report your own match.',
  'round-closed': 'That round is over. Ask the host to change it.',
  dropped: 'That player has dropped.',
  'not-dropped': 'That player has not dropped.',
  'duplicate-player': 'That player is already in this pod.',
  'seat-taken': 'That seat is taken.',
  'nothing-to-undo': 'There is no round to undo yet.',
  'nothing-to-repair': 'Nothing to repair. Every player in this round has a match.',
  'match-has-result': 'That match already has a result. Clear it first.',
  'in-round': 'That player already has a match this round.',
  'bad-pairs': 'Those pairings must cover each open player exactly once.',
  'past-round-clear': 'A finished round needs a result for every match.',
  'bad-pod': 'A pod needs unique player ids, unique seats, and 1 to 10 rounds.',
  'wrong-round': 'That round has already changed. Here is the latest.',
  'open-dispute': 'Settle the disputed results first.',
  'round-complete': 'Every match in this round has a result. Late players join next round.',
  'late-bye':
    'That would give a late player a bye in a round that had none. Reopen a match that has no result to make room, wait for the next round, or undo this round and start it again.',
  'rounds-locked': 'The number of rounds is set once round 1 starts.',
  'bad-rounds': 'A pod plays 1 to 10 rounds.',
  'rounds-started': 'Round 1 has started. Drop the player instead.',
  'pod-full': 'This pod holds 128 players, the most it can.',
} as const satisfies Record<PodErrorCode, string>;

// ---------- small helpers ----------

/** One action of the union by its type. */
type Act<T extends PodAction['type']> = Extract<PodAction, { type: T }>;

const fail = (error: PodErrorCode): PodError => ({ error });
const done = (state: PodState, notices: PodNotice[] = []): PodOutcome => ({ state, notices });

/** A whole number from lo to hi. Anything else, text and NaN included, is not. */
const isWhole = (value: unknown, lo: number, hi: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= lo && value <= hi;

const isHost = (actor: Actor): boolean => actor?.role === 'host';
/** The acting player's id; null for the host. */
const actorId = (actor: Actor): PlayerId | null => (actor?.role === 'player' ? actor.id : null);

const latest = (state: PodState): Round | null => (state.rounds.length > 0 ? state.rounds[state.rounds.length - 1] : null);
const roundNumbered = (state: PodState, number: number): Round | null => state.rounds.find((round) => round.number === number) ?? null;
const findPlayer = (state: PodState, id: PlayerId): PodPlayer | null => state.players.find((p) => p.id === id) ?? null;
function isDropped(state: PodState, id: PlayerId | null): boolean {
  const player = id === null ? null : findPlayer(state, id);
  return player !== null && player.droppedAfter !== null;
}
const matchOf = (round: Round, id: PlayerId): Match | null => round.matches.find((m) => m.a === id || m.b === id) ?? null;
const complete = (round: Round): boolean => round.matches.every((m) => m.result !== null);
// The bye has no table, so it sorts after every match.
const tableKey = (m: Match): number => m.table ?? Number.MAX_SAFE_INTEGER;

const sameGames = (x: Games | null, y: Games | null): boolean =>
  x === null || y === null ? x === y : x.a === y.a && x.b === y.b && x.drawn === y.drawn;
/** Same winner and the same games. How a match ended is a label and does not count. */
const sameResult = (x: MatchResult, y: MatchResult): boolean => x.winner === y.winner && sameGames(x.games, y.games);
/** Two reports of one match agree: the same winner, and the same games or one of them bare. */
const agrees = (x: MatchResult, y: MatchResult): boolean =>
  x.winner === y.winner && (x.games === null || y.games === null || sameGames(x.games, y.games));

/** A result with a how only when there is one, so stored results never carry an empty field. */
function resultOf(winner: MatchResult['winner'], games: Games | null, how?: MatchResult['how']): MatchResult {
  const result: MatchResult = { winner, games: games === null ? null : { a: games.a, b: games.b, drawn: games.drawn } };
  if (how !== undefined) result.how = how;
  return result;
}

const copyResult = (result: MatchResult): MatchResult => resultOf(result.winner, result.games, result.how);

function copyState(state: PodState): PodState {
  return {
    seed: state.seed,
    plannedRounds: state.plannedRounds,
    players: state.players.map((p) => ({ id: p.id, seat: p.seat, missed: [...p.missed], droppedAfter: p.droppedAfter })),
    rounds: state.rounds.map((round) => ({
      number: round.number,
      matches: round.matches.map((m) => ({
        table: m.table,
        a: m.a,
        b: m.b,
        result: m.result === null ? null : copyResult(m.result),
        reportedBy: m.reportedBy,
        dispute: m.dispute === null ? null : { result: copyResult(m.dispute.result), by: m.dispute.by },
      })),
      stale: round.stale,
      repairs: round.repairs,
      notes: round.notes.map((note) => ({ ...note })),
    })),
    finished: state.finished,
  };
}

/** A new match, open; the bye (b null) holds its 2-0 win from the start. */
function newMatch(table: number | null, a: PlayerId, b: PlayerId | null): Match {
  const result = b === null ? resultOf('a', { a: 2, b: 0, drawn: 0 }) : null;
  return { table, a, b, result, reportedBy: null, dispute: null };
}

/** The player who gave this match up by dropping, or null when it is not a drop concession. */
function concededBy(m: Match): PlayerId | null {
  if (m.b === null || m.result === null || m.result.how !== 'dropped') return null;
  if (m.result.winner === 'a') return m.b;
  if (m.result.winner === 'b') return m.a;
  return null;
}

const opponentOf = (m: Match, id: PlayerId): PlayerId | null => (m.a === id ? m.b : m.a);

// ---------- a new pod ----------

/** Rounds a pod plays unless the host sets another number: 1 for 2 players, else 3. */
export function defaultRounds(players: number): number {
  return players === 2 ? 1 : 3;
}

/**
 * A new pod, seated and waiting for round 1, its players in seat order. Refused with bad-pod when ids
 * or seats repeat, a seat is not a whole number from 1 to Number.MAX_SAFE_INTEGER, an id is not text or
 * is `host`, the rounds are not a whole number from 1 to 10, or there are more than 128 players.
 */
export function createPod(input: CreatePodInput): PodState | PodError {
  const list = Array.isArray(input?.players) ? input.players : null;
  if (list === null || list.length > MAX_POD_PLAYERS) return fail('bad-pod');
  const rounds = input.plannedRounds ?? defaultRounds(list.length);
  if (!isWhole(rounds, 1, MAX_ROUNDS)) return fail('bad-pod');
  const ids = new Set<PlayerId>();
  const seats = new Set<number>();
  for (const p of list) {
    // The id `host` is reserved: it marks host reports in reportedBy.
    if (typeof p?.id !== 'string' || p.id === 'host' || ids.has(p.id)) return fail('bad-pod');
    if (!isWhole(p.seat, 1, Number.MAX_SAFE_INTEGER) || seats.has(p.seat)) return fail('bad-pod');
    ids.add(p.id);
    seats.add(p.seat);
  }
  const players = list.map((p): PodPlayer => ({ id: p.id, seat: p.seat, missed: [], droppedAfter: null }));
  players.sort((x, y) => x.seat - y.seat);
  return { seed: input.seed >>> 0, plannedRounds: rounds, players, rounds: [], finished: false };
}

// ---------- results ----------

/** A games report, told from `side`, as a result seen from side a. Null when it does not fit. */
function gamesResult(won: unknown, lost: unknown, drawn: unknown, side: 'a' | 'b'): MatchResult | null {
  if (!isWhole(won, 0, 2) || !isWhole(lost, 0, 2) || !isWhole(drawn, 0, 3)) return null;
  if ((won === 2 && lost === 2) || won + lost + drawn === 0) return null;
  const other = side === 'a' ? 'b' : 'a';
  const winner = won > lost ? side : won < lost ? other : 'draw';
  return resultOf(winner, side === 'a' ? { a: won, b: lost, drawn } : { a: lost, b: won, drawn });
}

/**
 * A player's report, told from their side, as a result seen from side a. Null when the numbers do not
 * fit a best-of-three match or the input is not a report at all.
 */
export function readResult(input: ResultInput, side: 'a' | 'b'): MatchResult | null {
  if (input === null || typeof input !== 'object' || (side !== 'a' && side !== 'b')) return null;
  const other = side === 'a' ? 'b' : 'a';
  switch (input.kind) {
    case 'games':
      // drawn is 0 only when left out; null is no number, so the report does not fit.
      return gamesResult(input.won, input.lost, input.drawn === undefined ? 0 : input.drawn, side);
    case 'win':
      return resultOf(side, null);
    case 'loss':
      return resultOf(other, null);
    case 'draw':
      return resultOf('draw', null);
    case 'intentional-draw':
      // A draw agreed before any game is recorded 0-0-3, the usual tournament practice.
      return resultOf('draw', { a: 0, b: 0, drawn: 3 }, 'intentional-draw');
    case 'concede': {
      // A player who won a game and then concedes loses 2-1.
      const games = input.won === 1 ? (side === 'a' ? { a: 1, b: 2, drawn: 0 } : { a: 2, b: 1, drawn: 0 }) : null;
      return resultOf(other, games, 'conceded');
    }
    case 'double-loss':
      return resultOf('neither', null);
    default:
      return null;
  }
}

// ---------- pairing a round ----------

/**
 * The Swiss input for these players from rounds 1 to upto: ids sorted by podStandings after those
 * rounds (a player missing from the standings sorts last), then by seededOrder(seed, 'lot', pool);
 * their points, byes had, and times each pair met in those rounds. noBye marks late players pulled
 * into a round that had no bye; left out, nobody is marked.
 */
export function pairingInput(state: PodState, upto: number, pool: readonly PlayerId[], noBye?: ReadonlySet<PlayerId>): PairingInput {
  const { rows } = podStandings(state, upto);
  const place = new Map<PlayerId, number>();
  const pointsOf = new Map<PlayerId, number>();
  rows.forEach((row, i) => {
    place.set(row.player, i);
    pointsOf.set(row.player, row.points);
  });
  const lot = new Map<PlayerId, number>();
  seededOrder(state.seed, 'lot', pool).forEach((id, i) => lot.set(id, i));
  const rankOf = (id: PlayerId): number => place.get(id) ?? rows.length;
  const ids = [...pool].sort((x, y) => rankOf(x) - rankOf(y) || (lot.get(x) ?? 0) - (lot.get(y) ?? 0));
  const n = ids.length;
  const index = new Map<PlayerId, number>();
  ids.forEach((id, i) => index.set(id, i));
  const byes = new Array<number>(n).fill(0);
  const met = new Array<number>(n * n).fill(0);
  for (const round of state.rounds) {
    if (!(round.number <= upto)) continue;
    for (const m of round.matches) {
      const i = index.get(m.a);
      if (m.b === null) {
        if (i !== undefined) byes[i] += 1;
        continue;
      }
      const j = index.get(m.b);
      if (i === undefined || j === undefined) continue;
      met[i * n + j] += 1;
      met[j * n + i] += 1;
    }
  }
  return { ids, points: ids.map((id) => pointsOf.get(id) ?? 0), byes, noBye: ids.map((id) => noBye?.has(id) === true), met };
}

/** Times each pair met in rounds 1 to upto, keyed by the pair in either order. */
type Meetings = Map<string, number>;

// JSON keeps any two ids apart, whatever text they hold.
const pairKey = (x: PlayerId, y: PlayerId): string => (x < y ? JSON.stringify([x, y]) : JSON.stringify([y, x]));

function meetings(state: PodState, upto: number): Meetings {
  const out: Meetings = new Map();
  for (const round of state.rounds) {
    if (!(round.number <= upto)) continue;
    for (const m of round.matches) {
      if (m.b === null) continue;
      const key = pairKey(m.a, m.b);
      out.set(key, (out.get(key) ?? 0) + 1);
    }
  }
  return out;
}

/** second-bye if the holder had a bye; lowest if they are the last player in ids who can take one; else moved-up. */
function byeWhy(input: PairingInput, bye: number): ByeWhy {
  if (input.byes[bye] > 0) return 'second-bye';
  let lowest = -1;
  for (let i = 0; i < input.ids.length; i += 1) if (input.byes[i] === 0 && !input.noBye[i]) lowest = i;
  return bye === lowest ? 'lowest' : 'moved-up';
}

/** A round's notes: a rematch note for each match whose players met before, in table order; then the bye note; then search-cut. */
function notesFor(matches: readonly Match[], met: Meetings, bye: PairingNote | null, exact: boolean): PairingNote[] {
  const notes: PairingNote[] = [];
  for (const m of matches) {
    if (m.b === null) continue;
    const times = met.get(pairKey(m.a, m.b)) ?? 0;
    if (times > 0) notes.push({ kind: 'rematch', a: m.a, b: m.b, times });
  }
  if (bye !== null) notes.push(bye);
  if (!exact) notes.push({ kind: 'search-cut' });
  return notes;
}

/** Round 1 across the table by seat with a drawn bye; later rounds by the Swiss rules. */
function pairRound(state: PodState, number: number, active: readonly PlayerId[]): Round {
  if (number === 1) {
    const draw = seededOrder(state.seed, 'round 1 bye', active);
    const bye = active.length % 2 === 1 ? draw[draw.length - 1] : null;
    const matches = pairAcross(active, bye).map(([a, b], k) => newMatch(k + 1, a, b));
    if (bye === null) return { number, matches, stale: false, repairs: 0, notes: [] };
    matches.push(newMatch(null, bye, null));
    return { number, matches, stale: false, repairs: 0, notes: [{ kind: 'bye', player: bye, why: 'first-round' }] };
  }
  const input = pairingInput(state, number - 1, active);
  const pairing = pairSwiss(input, state.seed, `round ${number}`);
  const matches = pairing.pairs.map(([i, j], k) => newMatch(k + 1, input.ids[i], input.ids[j]));
  let note: PairingNote | null = null;
  if (pairing.bye !== null) {
    matches.push(newMatch(null, input.ids[pairing.bye], null));
    note = { kind: 'bye', player: input.ids[pairing.bye], why: byeWhy(input, pairing.bye) };
  }
  return { number, matches, stale: false, repairs: 0, notes: notesFor(matches, meetings(state, number - 1), note, pairing.exact) };
}

// ---------- the actions ----------

/** Apply one action. Returns the new state with notices, or only an error code. Never changes its input. */
export function applyPodAction(state: PodState, action: PodAction): PodOutcome {
  // The server's validator never sends anything else; this keeps a stray value from throwing.
  if (action === null || typeof action !== 'object') return fail('no-such-round');
  if (action.type === 'reopen') return reopen(state, action);
  if (state.finished) return fail('finished');
  const s = copyState(state);
  switch (action.type) {
    case 'start-round':
      return startRound(s, action);
    case 'report':
    case 'set-result':
      return settle(s, action);
    case 'drop':
      return drop(s, action);
    case 'reinstate':
      return reinstate(s, action);
    case 'add-late':
      return addLate(s, action);
    case 'remove':
      return remove(s, action);
    case 'set-rounds':
      return setRounds(s, action);
    case 'undo-round':
      return undoRound(s, action);
    case 'repair':
      return repair(s, action);
    case 'finish':
      return finish(s, action);
    default:
      // An action of no known type, refused like the stray value above.
      return fail('no-such-round');
  }
}

function reopen(state: PodState, action: Act<'reopen'>): PodOutcome {
  if (!isHost(action.actor)) return fail('host-only');
  if (!state.finished) return fail('not-finished');
  const s = copyState(state);
  s.finished = false;
  return done(s);
}

function startRound(s: PodState, action: Act<'start-round'>): PodOutcome {
  if (!isHost(action.actor)) return fail('host-only');
  // Naming the round makes a second tap on an old view a refusal, not a second round.
  if (action.round !== s.rounds.length + 1) return fail('wrong-round');
  const last = latest(s);
  if (last !== null && !complete(last)) return fail('round-open');
  if (s.rounds.length >= s.plannedRounds) return fail('all-rounds-played');
  const active = s.players.filter((p) => p.droppedAfter === null).map((p) => p.id);
  if (active.length < 2) return fail('too-few-players');
  s.rounds.push(pairRound(s, action.round, active));
  return done(s);
}

/** report and set-result: section 15. */
function settle(s: PodState, action: Act<'report'> | Act<'set-result'>): PodOutcome {
  const target = roundNumbered(s, action.round);
  if (target === null) return fail('no-such-round');
  const player = findPlayer(s, action.player);
  if (player === null) return fail('unknown-player');
  const m = matchOf(target, player.id);
  if (m === null) return fail('not-paired');
  if (m.b === null) return fail('bye');
  const host = isHost(action.actor);
  if (action.type === 'set-result') {
    if (!host) return fail('host-only');
    if (action.result === null) {
      if (target !== latest(s)) return fail('past-round-clear');
      // A dropped player never waits in an open match (section 23, pods property 5), so their match keeps a result.
      if (isDropped(s, m.a) || isDropped(s, m.b)) return fail('dropped');
      m.result = null;
      m.reportedBy = null;
      m.dispute = null;
      return done(s);
    }
  } else if (!host) {
    if (actorId(action.actor) !== player.id) return fail('not-your-match');
    // Players report in the latest round only. An earlier round is the host's to change.
    if (target !== latest(s)) return fail('round-closed');
  }
  // A report with no result is refused like any other bad one: only set-result clears (above).
  const result = action.result === null ? null : readResult(action.result, m.a === player.id ? 'a' : 'b');
  if (result === null) return fail('bad-score');
  if (host) return hostStores(s, target, m, result);
  return playerReports(s, target, m, result, player.id);
}

/** The host stores the result as given and clears any dispute. A changed earlier result makes every later round stale. */
function hostStores(s: PodState, target: Round, m: Match, result: MatchResult): PodOutcome {
  const changed = m.result === null || !sameResult(m.result, result);
  m.result = result;
  m.reportedBy = 'host';
  m.dispute = null;
  const later = s.rounds.filter((round) => round.number > target.number);
  if (!changed || later.length === 0) return done(s);
  for (const round of later) round.stale = true;
  return done(s, [{ kind: 'stale', rounds: later.map((round) => round.number) }]);
}

/** A player's report in the latest round: a first report, an agreeing one, a dispute, or a correction. */
function playerReports(s: PodState, target: Round, m: Match, result: MatchResult, reporter: PlayerId): PodOutcome {
  if (m.result !== null) {
    const stored = m.result;
    if (agrees(stored, result)) {
      // A bare result takes the game score from an agreeing report, keeping its own how when it has one.
      if (stored.games === null && result.games !== null) m.result = resultOf(stored.winner, result.games, stored.how ?? result.how);
      if (m.dispute !== null && m.dispute.by === reporter) {
        m.dispute = null;
        return done(s);
      }
      return done(s, [{ kind: 'same-report' }]);
    }
    if (m.reportedBy !== reporter) {
      m.dispute = { result, by: reporter };
      return done(s, [{ kind: 'dispute', round: target.number, table: m.table }]);
    }
  }
  // A first report, or a correction by the player who stored the result. A correction that agrees with
  // the disputed result ends the dispute, and a bare one takes its game score, keeping its own how when
  // it has one: the same result as if the correction had come first and the other report after it.
  const disputed = m.dispute === null ? null : m.dispute.result;
  if (disputed !== null && agrees(disputed, result)) {
    m.result = result.games === null && disputed.games !== null ? resultOf(result.winner, disputed.games, result.how ?? disputed.how) : result;
    m.dispute = null;
  } else {
    m.result = result;
  }
  m.reportedBy = reporter;
  return done(s);
}

function drop(s: PodState, action: Act<'drop'>): PodOutcome {
  const player = findPlayer(s, action.player);
  if (player === null) return fail('unknown-player');
  const host = isHost(action.actor);
  if (!host && actorId(action.actor) !== player.id) return fail('host-only');
  if (player.droppedAfter !== null) return fail('dropped');
  const r = s.rounds.length;
  player.droppedAfter = r;
  const last = latest(s);
  const m = last === null ? null : matchOf(last, player.id);
  // A drop gives up a match still in play, so the opponent does not wait. A bye stays until a repair.
  if (m === null || m.b === null || m.result !== null) return done(s);
  const winner = m.a === player.id ? 'b' : 'a';
  const games = action.won === 1 ? (winner === 'a' ? { a: 2, b: 1, drawn: 0 } : { a: 1, b: 2, drawn: 0 }) : null;
  m.result = resultOf(winner, games, 'dropped');
  m.reportedBy = host ? 'host' : player.id;
  return done(s, [{ kind: 'conceded', round: r, winner: winner === 'a' ? m.a : m.b }]);
}

function reinstate(s: PodState, action: Act<'reinstate'>): PodOutcome {
  if (!isHost(action.actor)) return fail('host-only');
  const player = findPlayer(s, action.player);
  if (player === null) return fail('unknown-player');
  if (player.droppedAfter === null) return fail('not-dropped');
  const from = player.droppedAfter;
  const r = s.rounds.length;
  const notices: PodNotice[] = [];
  const last = latest(s);
  const m = last === null ? null : matchOf(last, player.id);
  // Their drop concession in the latest round reopens, unless the opponent has dropped since: a dropped
  // player never waits in an open match (section 23, pods property 5).
  if (from === r && m !== null && concededBy(m) === player.id && !isDropped(s, opponentOf(m, player.id))) {
    m.result = null;
    m.reportedBy = null;
    m.dispute = null;
    notices.push({ kind: 'reopened', round: r, table: m.table });
  }
  const joined: number[] = [];
  for (let k = from + 1; k <= r; k += 1) {
    const round = roundNumbered(s, k);
    if (round !== null && matchOf(round, player.id) === null && !player.missed.includes(k)) joined.push(k);
  }
  player.missed = [...player.missed, ...joined].sort((x, y) => x - y);
  player.droppedAfter = null;
  if (joined.length > 0) notices.push({ kind: 'late', missed: [...player.missed] });
  return done(s, notices);
}

function addLate(s: PodState, action: Act<'add-late'>): PodOutcome {
  if (!isHost(action.actor)) return fail('host-only');
  if (findPlayer(s, action.player) !== null) return fail('duplicate-player');
  if (typeof action.player !== 'string' || action.player === 'host') return fail('bad-pod');
  // A seat left out (missing or null) is one past the highest. Either way it must be a seat number, as
  // createPod asks; a free seat is one no player in the pod holds.
  const highest = s.players.reduce((top, p) => Math.max(top, p.seat), 0);
  const seat = action.seat ?? highest + 1;
  if (!isWhole(seat, 1, Number.MAX_SAFE_INTEGER)) return fail('bad-pod');
  if (s.players.length >= MAX_POD_PLAYERS) return fail('pod-full');
  if (s.players.some((p) => p.seat === seat)) return fail('seat-taken');
  // Every round paired so far counts as a 0-2 loss for them.
  const missed = s.rounds.map((round) => round.number);
  s.players.push({ id: action.player, seat, missed, droppedAfter: null });
  s.players.sort((x, y) => x.seat - y.seat);
  return done(s, missed.length > 0 ? [{ kind: 'late', missed: [...missed] }] : []);
}

function remove(s: PodState, action: Act<'remove'>): PodOutcome {
  if (!isHost(action.actor)) return fail('host-only');
  if (s.rounds.length > 0) return fail('rounds-started');
  if (findPlayer(s, action.player) === null) return fail('unknown-player');
  s.players = s.players.filter((p) => p.id !== action.player);
  return done(s);
}

function setRounds(s: PodState, action: Act<'set-rounds'>): PodOutcome {
  if (!isHost(action.actor)) return fail('host-only');
  if (s.rounds.length > 0) return fail('rounds-locked');
  if (!isWhole(action.rounds, 1, MAX_ROUNDS)) return fail('bad-rounds');
  s.plannedRounds = action.rounds;
  return done(s);
}

function undoRound(s: PodState, action: Act<'undo-round'>): PodOutcome {
  if (!isHost(action.actor)) return fail('host-only');
  const last = latest(s);
  if (last === null) return fail('nothing-to-undo');
  if (action.round !== last.number) return fail('wrong-round');
  const r = last.number;
  s.rounds.pop();
  for (const p of s.players) {
    p.missed = p.missed.filter((k) => k < r);
    // Dropping during the round now counts as dropping after the round before.
    if (p.droppedAfter !== null && p.droppedAfter >= r) p.droppedAfter = r - 1;
  }
  return done(s);
}

function finish(s: PodState, action: Act<'finish'>): PodOutcome {
  if (!isHost(action.actor)) return fail('host-only');
  const last = latest(s);
  if (last !== null && !complete(last)) return fail('round-open');
  if (s.rounds.some((round) => round.matches.some((m) => m.dispute !== null))) return fail('open-dispute');
  s.finished = true;
  return done(s);
}

// ---------- repair ----------

/** The open part of the latest round: who is paired again, the matches that go, and who may not take a new bye. */
type Opened = { pool: PlayerId[]; gone: Set<Match>; noBye: Set<PlayerId> };

/** Steps 1 to 6 of section 16: the pool. Works on the copy, so a refusal leaves nothing behind. */
function openPart(s: PodState, round: Round, action: Act<'repair'>): Opened | PodError {
  const r = round.number;
  const pool: PlayerId[] = [];
  const gone = new Set<Match>();
  // 1. A match given up by a drop in this round goes, and its winner is paired again; the round no
  // longer counts for the player who dropped.
  for (const m of round.matches) {
    const loser = concededBy(m);
    const winner = loser === null ? null : opponentOf(m, loser);
    if (loser === null || winner === null) continue;
    const lost = findPlayer(s, loser);
    if (lost === null || lost.droppedAfter !== r || isDropped(s, winner)) continue;
    gone.add(m);
    pool.push(winner);
    lost.droppedAfter = r - 1;
  }
  // 2. Matches the host reopens; a bye or a match already taken is skipped.
  for (const id of Array.isArray(action.reopen) ? action.reopen : []) {
    if (findPlayer(s, id) === null) return fail('unknown-player');
    const m = matchOf(round, id);
    if (m === null) return fail('not-paired');
    if (m.b === null || gone.has(m)) continue;
    if (m.result !== null) return fail('match-has-result');
    gone.add(m);
    for (const x of [m.a, m.b]) {
      const p = findPlayer(s, x);
      if (p === null) continue;
      if (p.droppedAfter === null) pool.push(x);
      else p.droppedAfter = r - 1;
    }
  }
  // 3. Late players the host pulls into this round.
  const pulled = new Set<PlayerId>();
  for (const id of Array.isArray(action.pullIn) ? action.pullIn : []) {
    const p = findPlayer(s, id);
    if (p === null) return fail('unknown-player');
    if (p.droppedAfter !== null) return fail('dropped');
    if (!p.missed.includes(r)) return fail('in-round');
    p.missed = p.missed.filter((k) => k !== r);
    pool.push(p.id);
    pulled.add(p.id);
  }
  // 4.
  if (pool.length === 0) return fail('nothing-to-repair');
  // 5. The bye goes too; a holder who dropped leaves the round.
  const byeMatch = round.matches.find((m) => m.b === null) ?? null;
  if (byeMatch !== null) {
    gone.add(byeMatch);
    const holder = findPlayer(s, byeMatch.a);
    if (holder !== null && holder.droppedAfter === null) pool.push(holder.id);
    else if (holder !== null) holder.droppedAfter = r - 1;
  }
  // 6. In a round that had no bye, a player pulled in late never takes the new one.
  return { pool, gone, noBye: byeMatch === null ? pulled : new Set<PlayerId>() };
}

/**
 * Host pairs as a Pairing over input.ids: every pool player exactly once, at most one bye (null
 * partner), and a bye exactly when the pool is odd. Each pair puts the better-ranked player first and
 * pairs sort by that player, as pairSwiss returns them. Null when they break any of that.
 */
function hostPairing(input: PairingInput, pairs: unknown): Pairing | null {
  if (!Array.isArray(pairs)) return null;
  const index = new Map<unknown, number>();
  input.ids.forEach((id, i) => index.set(id, i));
  const used = new Set<number>();
  const out: [number, number][] = [];
  let bye: number | null = null;
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const i = index.get(pair[0]);
    if (i === undefined || used.has(i)) return null;
    used.add(i);
    if (pair[1] === null) {
      if (bye !== null) return null;
      bye = i;
      continue;
    }
    const j = index.get(pair[1]);
    if (j === undefined || used.has(j)) return null;
    used.add(j);
    out.push(i < j ? [i, j] : [j, i]);
  }
  if (used.size !== input.ids.length || (bye !== null) !== (input.ids.length % 2 === 1)) return null;
  out.sort((x, y) => x[0] - y[0]);
  return { pairs: out, bye, exact: true };
}

/** Re-pairs the open part of the latest round and leaves every other match alone (section 16). */
function repair(s: PodState, action: Act<'repair'>): PodOutcome {
  if (!isHost(action.actor)) return fail('host-only');
  const round = latest(s);
  if (round === null) return fail('no-such-round');
  if (action.round !== round.number) return fail('wrong-round');
  if (complete(round)) return fail('round-complete');
  const r = round.number;
  const opened = openPart(s, round, action);
  if ('error' in opened) return opened;
  const input = pairingInput(s, r - 1, opened.pool, opened.noBye);
  // 7. Host pairs, or the Swiss rules with the repair label. Either way a late player never takes a new bye.
  const byHost = action.pairs !== undefined && action.pairs !== null;
  const pairing = byHost ? hostPairing(input, action.pairs) : pairSwiss(input, s.seed, `round ${r} repair ${round.repairs + 1}`);
  if (pairing === null) return fail('bad-pairs');
  if (pairing.bye !== null && input.noBye[pairing.bye]) return fail('late-bye');
  // 8. New matches take the freed tables in order, then numbers after the highest in use.
  const kept = round.matches.filter((m) => !opened.gone.has(m));
  const freed: number[] = [];
  for (const m of opened.gone) if (m.table !== null) freed.push(m.table);
  freed.sort((x, y) => x - y);
  let next = Math.max(0, ...freed, ...kept.map((m) => m.table ?? 0)) + 1;
  const fresh = pairing.pairs.map(([i, j], k) => {
    let table = freed[k];
    if (table === undefined) {
      table = next;
      next += 1;
    }
    return newMatch(table, input.ids[i], input.ids[j]);
  });
  round.matches = [...kept, ...fresh].sort((x, y) => tableKey(x) - tableKey(y));
  let note: PairingNote | null = null;
  if (pairing.bye !== null) {
    round.matches.push(newMatch(null, input.ids[pairing.bye], null));
    note = { kind: 'bye', player: input.ids[pairing.bye], why: byHost ? 'host' : byeWhy(input, pairing.bye) };
  }
  round.repairs += 1;
  round.notes = notesFor(round.matches, meetings(s, r - 1), note, pairing.exact);
  return done(s);
}
