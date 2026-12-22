// What the pod engine shares with every drafts page: its limits, its refusals in plain words, and the reading of a
// result report. Pure and small on purpose. The pages that only read a pod (the player page, the big screen, the
// create page) import from here, so their bundles never carry the state machine, the pairing or the standings
// code that pod.ts pulls in. pod.ts exports all of it again, so the server and the tests import as before.
// Spec: docs/drafts/ENGINE.md sections 12 to 16; docs/drafts/PAGES.md section 11.2.
import type { Games, MatchResult, PodErrorCode, ResultInput } from './types.ts';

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

/** A whole number from lo to hi. Anything else, text and NaN included, is not. */
export const isWhole = (value: unknown, lo: number, hi: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= lo && value <= hi;


/** A result with a how only when there is one, so stored results never carry an empty field. */
export function resultOf(winner: MatchResult['winner'], games: Games | null, how?: MatchResult['how']): MatchResult {
  const result: MatchResult = { winner, games: games === null ? null : { a: games.a, b: games.b, drawn: games.drawn } };
  if (how !== undefined) result.how = how;
  return result;
}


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
