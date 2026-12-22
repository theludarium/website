// The practice tools (lane F): lists of host bodies that fill a practice draft with test players and play a round,
// so one person can rehearse a whole night on one phone. Pure: the controller sends the bodies one at a time through
// the normal session. Every function returns nothing for a draft that is not a live practice draft, so a real night
// can never be filled or played by a stray tap. Spec: docs/drafts/PAGES.md sections 4.8 and 15.
import type { Snapshot } from '../shared.ts';
import type { CubeId, PlayerId } from '../types.ts';
import { cleanHandle, handleKey } from '../validate.ts';
import { addPlayerBody, setBallotBody, setResultBody } from './actions.ts';
import type { HostBody } from './actions.ts';
import { PRACTICE_NAMES } from './app.ts';

/** The scores "Play this round for me" picks from, told from side a. Wins come up more often than draws. */
export const PRACTICE_SCORES: readonly string[] = ['g:2:0', 'g:2:1', 'g:1:2', 'g:0:2', 'g:2:0', 'g:2:1', 'g:1:2', 'g:0:2', 'g:1:1'];

const practiceLive = (snapshot: Snapshot): boolean => snapshot.draft.practice === true && snapshot.draft.status === 'live';

/** A whole number from 0 up to, not including, `below`. A `random` that misbehaves still gives a number in range. */
function pick(random: () => number, below: number): number {
  const drawn = random();
  const share = typeof drawn === 'number' && Number.isFinite(drawn) ? Math.min(Math.max(drawn, 0), 0.999999) : 0;
  return Math.min(below - 1, Math.floor(share * below));
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = pick(random, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * `count` add-player bodies with invented handles nobody in the draft has yet, in the order of `PRACTICE_NAMES`.
 * Fewer when the names run out. A ranking follows each answer, through `practiceBallot`. Empty unless the draft is
 * a live practice draft with seating still open.
 */
export function practiceFill(snapshot: Snapshot, count: number, random: () => number): HostBody[] {
  if (!practiceLive(snapshot)) return [];
  if (!snapshot.flights.some((flight) => flight.status === 'open' || flight.status === 'staged')) return [];
  const taken = new Set(snapshot.players.map((player) => handleKey(player.handle)));
  const free = PRACTICE_NAMES.filter((name) => cleanHandle(name) === name && !taken.has(handleKey(name)));
  const want = Number.isInteger(count) && count > 0 ? count : 0;
  // The draw only moves where the list starts, so two fills in a row do not always begin with the same name.
  const start = free.length === 0 ? 0 : pick(random, free.length);
  const turned = [...free.slice(start), ...free.slice(0, start)];
  return turned.slice(0, want).map((name) => addPlayerBody(name));
}

/**
 * A random ranking for one player in the open seating: every Cube ranked, or the last one left unranked. Throws for
 * a draft that is not a live practice draft, and when there is no open seating to rank in.
 */
export function practiceBallot(snapshot: Snapshot, playerId: PlayerId, random: () => number): HostBody {
  if (!practiceLive(snapshot)) throw new Error('practice: not a live practice draft');
  const flight = snapshot.flights.find((item) => item.status === 'open' || item.status === 'staged');
  if (flight === undefined) throw new Error('practice: seats are already out');
  const order: CubeId[] = shuffled(
    snapshot.cubes.map((cube) => cube.id),
    random,
  );
  const ranking = order.length > 2 && pick(random, 4) === 0 ? order.slice(0, -1) : order;
  return setBallotBody(playerId, flight.id, ranking);
}

/**
 * A random result for each open match of the pod's latest round, by match number. A match with a player in `skip`
 * is left alone, as is a match with a disputed score. Empty unless the draft is a live practice draft and the pod
 * is still playing.
 */
export function practiceRound(snapshot: Snapshot, podId: string, random: () => number, skip: readonly PlayerId[]): HostBody[] {
  if (!practiceLive(snapshot)) return [];
  const pod = snapshot.pods.find((item) => item.id === podId);
  if (pod === undefined || pod.state.finished || pod.state.rounds.length === 0) return [];
  const round = pod.state.rounds[pod.state.rounds.length - 1];
  const left = new Set(skip);
  const out: HostBody[] = [];
  const open = round.matches.filter((match) => match.b !== null && match.result === null && match.dispute === null).sort((a, b) => (a.table ?? 0) - (b.table ?? 0));
  for (const match of open) {
    if (left.has(match.a) || (match.b !== null && left.has(match.b))) continue;
    const body = setResultBody(pod.id, round.number, match.a, PRACTICE_SCORES[pick(random, PRACTICE_SCORES.length)]);
    if (body !== null) out.push(body);
  }
  return out;
}
