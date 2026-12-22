// Shared page words for the Cube drafts pages: what a refusal reads as, a match result in words, a notice in
// words, and a time of day. No labels, and no words for seat planning or seat edits, which live in host-text.ts so
// the player bundle stays light (rule R10). Each render file declares its own labels `as const`.
//
// The page never swaps "pod" and "match" (section 1.3), and it calls a player's list of Cubes "ranking". A few
// shared server messages use other words, so `PAGE_MESSAGES` holds our own sentence for each of those codes.
// Spec: docs/drafts/PAGES.md sections 1.3, 3.9, 3.16 and 15.
import { POD_MESSAGES } from '../pod-read.ts';
import { DRAFT_MESSAGES } from '../shared.ts';
import type { Games, Match, Names, PlayerId, PodNotice } from '../types.ts';

/** Shown for a code this page has no words for. */
export const FALLBACK_MESSAGE = 'That did not work. Try again.';
/** Shown for a seat planning or seat edit refusal when the caller passed no words for it. Players never get one. */
export const ASK_HOST_MESSAGE = 'That did not work. Ask a host.';

/** Our own sentences, used in place of the shared message of the same code. */
export const PAGE_MESSAGES: Readonly<Record<string, string>> = {
  fired: 'Seats are already out, so that can no longer change.',
  'not-entered': 'That player is not in this seating yet. A host can add them.',
  'not-staged': 'Make a seat plan first.',
  'stale-proposal': 'Players or rankings changed after the seat plan was made. Plan the seats again, or seat everyone anyway.',
  'in-use': 'That Cube is at a pod, or in a host setting or the seat plan.',
  blocked: 'Fix the problems in the seat plan first.',
  restage: 'That seat plan came from an older version of this page. Plan the seats again.',
  started: 'A round has already started, so that can no longer change.',
  'not-joined': 'This phone is not in this draft. Join first.',
  'other-player': 'This phone already holds another player in this draft.',
  'ask-host': 'Ask a host to confirm this phone first.',
  'door-shut': 'The door is shut. Ask a host to open it or add you by name.',
  'door-paused': 'Typed codes are paused for a while. Scan the QR code or ask a host.',
  full: 'This draft is full. Ask a host.',
  'player-locked': 'A host has locked that name. Ask a host.',
  'too-many-devices': 'That name is open on 4 devices. Ask a host.',
};

/** Our own sentences for pod refusals, used in place of the engine's message of the same code. */
export const PAGE_POD_MESSAGES: Readonly<Record<string, string>> = {
  finished: 'This pod is finished. Its standings are final.',
  'host-only': 'Only a host can do that.',
  'round-closed': 'That round is over. Ask a host to change it.',
  'wrong-round': 'That round changed first. Here is the latest.',
  'open-dispute': 'Two scores for one match still differ. A host settles that first.',
};

/** An own property of a word list, or null. Never a method of every object, such as `toString`. */
function own(list: Readonly<Record<string, string>> | undefined, code: string): string | null {
  return list !== undefined && Object.hasOwn(list, code) && typeof list[code] === 'string' ? list[code] : null;
}

/** A wait up to this long is told in seconds; a longer one as a time of day (section 3.3). */
const SHORT_WAIT_MS = 90_000;
const MINUTE_MS = 60_000;

/**
 * "Try again in 40 seconds.", or "Try again at 9:00 pm." for a longer wait. The time of day is rounded up to the
 * next whole minute, so trying at the time shown is never too early. Empty with no wait.
 */
function waitText(retryAfterMs: number | undefined, nowMs: number): string {
  if (typeof retryAfterMs !== 'number' || !Number.isFinite(retryAfterMs) || retryAfterMs <= 0) return '';
  if (retryAfterMs <= SHORT_WAIT_MS) {
    const seconds = Math.ceil(retryAfterMs / 1000);
    return seconds === 1 ? 'Try again in 1 second.' : `Try again in ${seconds} seconds.`;
  }
  const at = timeText(Math.ceil((nowMs + retryAfterMs) / MINUTE_MS) * MINUTE_MS);
  return at === '' ? 'Try again later.' : `Try again at ${at}.`;
}

/**
 * Covers the shared codes and `from: 'pod'` by itself, with page sentences in place of the shared ones section 1.3
 * lists. `extra` is keyed by `from`; without it a 'stage' or 'edit' refusal reads "That did not work. Ask a host."
 * A refusal that says how long to wait (`slow`, `door-paused`) ends with the wait in words, counted from `nowMs`.
 * Every sentence says "a host", never "the host", since a draft can have several.
 */
export function messageFor(
  refusal: { error: string; from?: 'stage' | 'edit' | 'pod'; retryAfterMs?: number },
  nowMs: number,
  extra?: Readonly<Record<string, Readonly<Record<string, string>>>>,
): string {
  const code = typeof refusal.error === 'string' ? refusal.error : '';
  if (refusal.from === 'pod') {
    return own(extra?.pod, code) ?? own(PAGE_POD_MESSAGES, code) ?? own(POD_MESSAGES, code) ?? FALLBACK_MESSAGE;
  }
  if (refusal.from === 'stage' || refusal.from === 'edit') return own(extra?.[refusal.from], code) ?? ASK_HOST_MESSAGE;
  const words = own(PAGE_MESSAGES, code) ?? own(DRAFT_MESSAGES, code) ?? FALLBACK_MESSAGE;
  if (code === 'slow') return ['Too many tries.', waitText(refusal.retryAfterMs, nowMs) || 'Wait a little and try again.'].join(' ');
  if (code === 'door-paused') {
    const wait = waitText(refusal.retryAfterMs, nowMs);
    return wait === '' ? words : `${words} ${wait}`;
  }
  return words;
}

/** '2-1', or '2-0-1' with a drawn game. The first number belongs to whoever the sentence is about. */
function score(first: number, second: number, drawn: number): string {
  return drawn > 0 ? `${first}-${second}-${drawn}` : `${first}-${second}`;
}

/** A match result as short sentences, with the two sides named by the caller. */
function resultWords(
  match: Match,
  who: { a: string; b: string; aWon: (tail: string) => string; bWon: (tail: string) => string; draw: (tail: string) => string; bye: string },
): string {
  if (match.b === null) return who.bye;
  const result = match.result;
  if (result === null) return 'No result yet';
  const games: Games | null = result.games;
  if (result.winner === 'neither') return 'Both players lost';
  if (result.winner === 'draw') {
    if (result.how === 'intentional-draw') return 'Agreed draw';
    return who.draw(games === null ? '' : ` ${score(games.a, games.b, games.drawn)}`);
  }
  const aWins = result.winner === 'a';
  const won = aWins ? who.aWon : who.bWon;
  const loser = aWins ? who.b : who.a;
  if (result.how === 'dropped') return `${loser} dropped. ${won('')}.`;
  if (result.how === 'conceded') return `${loser} conceded. ${won('')}.`;
  if (games === null) return won('');
  return won(` ${aWins ? score(games.a, games.b, games.drawn) : score(games.b, games.a, games.drawn)}`);
}

/**
 * 'Juniper won 2-1', 'Agreed draw', 'Okafor dropped. Juniper won.' The winner's games come first. A short form
 * has no full stop, so a view can add to it; the two-sentence forms (dropped, conceded) end with one.
 */
export function resultText(match: Match, names: Names): string {
  const a = nameOf(names, match.a);
  const b = match.b === null ? '' : nameOf(names, match.b);
  return resultWords(match, {
    a,
    b,
    aWon: (tail) => `${a} won${tail}`,
    bWon: (tail) => `${b} won${tail}`,
    draw: (tail) => `Draw${tail}`,
    bye: `${a} has the bye`,
  });
}

/**
 * The same result told to one of its two players: 'You won 2-1', 'You lost 1-2', 'You drew 1-1', 'Agreed draw',
 * 'Okafor dropped. You won.', 'You conceded. Okafor won.' The reader's games come first.
 */
export function myResultText(match: Match, side: 'a' | 'b', names: Names): string {
  const other = side === 'a' ? (match.b === null ? '' : nameOf(names, match.b)) : nameOf(names, match.a);
  const result = match.result;
  if (match.b === null) return 'You have the bye';
  if (result === null) return 'No result yet';
  if (result.winner === 'neither') return 'You both lost';
  const games = result.games;
  const mine = games === null ? 0 : side === 'a' ? games.a : games.b;
  const theirs = games === null ? 0 : side === 'a' ? games.b : games.a;
  const tail = games === null ? '' : ` ${score(mine, theirs, games.drawn)}`;
  if (result.winner === 'draw') return result.how === 'intentional-draw' ? 'Agreed draw' : `You drew${tail}`;
  const iWon = result.winner === side;
  if (result.how === 'dropped') return iWon ? `${other} dropped. You won.` : `You dropped. ${other} won.`;
  if (result.how === 'conceded') return iWon ? `${other} conceded. You won.` : `You conceded. ${other} won.`;
  return iWon ? `You won${tail}` : `You lost${tail}`;
}

/** A player's name from the map, or the id when the map has none. */
function nameOf(names: Names, id: PlayerId): string {
  return names.players.get(id) || id;
}

/** "round 2", "rounds 1 and 2", "rounds 1, 2 and 3". */
function roundList(rounds: readonly number[]): string {
  const items = rounds.map(String);
  if (items.length < 2) return `round ${items.join('')}`;
  return `rounds ${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "Round 2, match 3", or "Round 2" when the match has no number. */
function matchPlace(round: number, match: number | null): string {
  return match === null ? `Round ${round}` : `Round ${round}, match ${match}`;
}

/**
 * What the engine noticed while it applied a pod action, in words for the person who sent it. Players and hosts
 * read different sentences where their next step differs. Empty for a kind this page does not know.
 */
export function noticeText(notice: PodNotice, names: Names, viewer: 'player' | 'host'): string {
  switch (notice.kind) {
    case 'same-report':
      return 'That matches the score already in.';
    case 'dispute':
      return viewer === 'player'
        ? 'Your score differs from the one on record. Talk it over, or ask a host.'
        : `${matchPlace(notice.round, notice.table)}: that score differs from the one on record. The first score stays until a host settles it.`;
    case 'stale':
      if (notice.rounds.length === 0) return '';
      return viewer === 'player'
        ? `An earlier result changed after ${roundList(notice.rounds)} ${notice.rounds.length === 1 ? 'was' : 'were'} paired.`
        : `An earlier result changed after ${roundList(notice.rounds)} ${notice.rounds.length === 1 ? 'was' : 'were'} paired. Check the pairings.`;
    case 'conceded':
      return `The open match in round ${notice.round} goes to ${nameOf(names, notice.winner)}.`;
    case 'reopened':
      return `${matchPlace(notice.round, notice.table)} is open again.`;
    case 'late':
      if (notice.missed.length === 0) return 'Added to the pod.';
      return `Added to the pod. ${notice.missed.length === 1 ? `Round ${notice.missed[0]} counts as a loss.` : `Rounds ${roundList(notice.missed).slice('rounds '.length)} count as losses.`}`;
  }
  return '';
}

/** '9:41 pm' in the device's zone. Empty for a time that is not a number. */
export function timeText(ms: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const date = new Date(ms);
  const hours = date.getHours();
  const minutes = date.getMinutes();
  if (Number.isNaN(hours)) return '';
  return `${hours % 12 === 0 ? 12 : hours % 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'am' : 'pm'}`;
}
