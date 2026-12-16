// The host console's words for refusals (lane F; host pages only): seat planning, seat edits and the seat checks,
// each in our own page sentences. The engine's own tables say "flight", "table" and "ballot"; the page says "pod",
// "ranking" and "seat plan" (section 1.3), so every code has a sentence here and the engine's is never shown.
// Imported only by render-host.ts, the render-host-*.ts files and the host controller, never by a player bundle (rule R10). The tables are typed
// by the engine's code lists, so a new engine code fails to compile until it has words.
// Spec: docs/drafts/PAGES.md sections 1.3, 4.5, 4.6 and 15.
import type { CheckCode, EditErrorCode, Names, PlayerId, StageErrorCode } from '../types.ts';
import { messageFor } from './text.ts';

/** Why the engine will not plan seats, in page words. */
export const HOST_STAGE_MESSAGES: Readonly<Record<StageErrorCode, string>> = {
  'bad-seed': 'This draft cannot plan seats. Tell the owner.',
  'no-cubes': 'Add at least one Cube.',
  'too-many-cubes': 'A draft holds at most 12 Cubes.',
  'duplicate-cube': 'A Cube is listed twice.',
  'too-few-players': 'Seating needs at least 2 players.',
  'too-many-players': 'One seating holds at most 120 players.',
  'duplicate-player': 'A player is listed twice.',
  'unknown-player': 'A host setting names a player who is not in this draft.',
  'unknown-cube': 'A host setting names a Cube that is not on offer.',
  'lock-conflict': 'A player is placed at two different Cubes.',
  'empty-lineup': 'Pick at least one Cube to run.',
  'bad-pod-count': 'The number of pods must be a whole number of at least 1.',
  'too-few-cubes': 'Each pod needs its own Cube. Add a Cube or choose fewer pods.',
  'pods-lineup-mismatch': 'The number of pods and the Cubes picked to run do not match.',
  'lock-outside-lineup': 'A placed player is at a Cube that is not running.',
  'locks-need-pods': 'Placed players name more Cubes than there are pods.',
  'pods-too-small': 'Each pod needs at least 2 players. Choose fewer pods.',
  'locks-overfill': 'Too many players are placed at one Cube for these pod sizes.',
};

/** Why a change to the seat plan was refused, in page words. */
export const HOST_EDIT_MESSAGES: Readonly<Record<EditErrorCode, string>> = {
  'unknown-player': 'That player is not in this seat plan.',
  'already-in': 'That player is already in this seat plan.',
  'unknown-table': 'There is no pod with that number.',
  'same-table': 'Pick a different pod.',
  'same-player': 'Pick two different players.',
  'unknown-cube': 'That Cube is not on offer.',
  'cube-in-use': 'Another pod already has that Cube.',
};

/** What a seat check found, in page words. */
export const HOST_CHECK_MESSAGES: Readonly<Record<CheckCode, string>> = {
  'bad-table': 'Pods must be numbered 1, 2, 3 and on, in order.',
  'unknown-cube': 'A pod has a Cube that is not on offer.',
  'cube-twice': 'Two pods have the same Cube.',
  'table-too-small': 'A pod has fewer than 2 players.',
  'unknown-player': 'A player named in the seat plan is not in this draft.',
  'seated-twice': 'A player appears more than once.',
  unseated: 'Some players have no seat.',
  'table-small': 'A pod has fewer than 6 players.',
  'table-large': 'A pod has more than 10 players.',
  'lock-broken': 'A placed player is not at their Cube.',
  'featured-moved': 'The featured player is not at pod 1, seat 1.',
  'more-avoided': 'More players sit at Cubes they avoid than these pods need.',
  'unknown-table': 'There is no pod with that number.',
  'same-table': 'The player is already at that pod.',
  avoided: 'The player marked that Cube to avoid.',
  locked: 'The player is placed at another Cube.',
  featured: 'The player has the featured seat.',
};

/** Pod refusals a host reads differently from a player. */
export const HOST_POD_MESSAGES: Readonly<Record<string, string>> = {
  finished: 'This pod is finished. Reopen it first.',
  'wrong-round': 'Another device paired that round first. Here it is.',
  'round-open': 'This round still has an open match. Enter every result first.',
  'open-dispute': 'Two scores for one match still differ. Settle that first.',
  'host-only': 'That needs a host link.',
  // M2: what a re-pair can be refused for.
  'nothing-to-repair': 'Nothing to pair again. Every player in this round has a match.',
  'match-has-result': 'That match already has a result. Clear the result first.',
  'bad-pairs': 'Those pairs must cover each open player exactly once.',
  'not-paired': 'That player has no match in that round.',
  'in-round': 'That player already has a match this round.',
  dropped: 'That player has dropped. Bring them back first.',
};

/**
 * M2. The host page's own words for shared refusals a host reads differently from a player, by code. The host
 * controller's `wordsOf` checks this table before the shared words, and only for a refusal with no `from`.
 */
export const HOST_PAGE_MESSAGES: Readonly<Record<string, string>> = {
  'in-use': 'Another pod has that Cube. Swap the two pods instead.',
  started: 'A round has been paired, so that can no longer change.',
  order: 'The seat order changed first. Here is the latest.',
  'own-link': 'You cannot turn off the link you are using.',
  links: 'This draft has as many host links as it can hold. Turn one off first.',
  closes: 'Pick a later time, up to 72 hours after the draft began.',
  fired: 'Seats are out, so that can no longer change.',
  'host-key': 'That host key is not right.',
  door: 'That door code did not match a live draft.',
};

const EXTRA = { stage: HOST_STAGE_MESSAGES, edit: HOST_EDIT_MESSAGES, pod: HOST_POD_MESSAGES } as const;

/** `messageFor` with the words for seat planning, seat edits and the host's pod refusals added. */
export function hostMessageFor(refusal: { error: string; from?: 'stage' | 'edit' | 'pod'; retryAfterMs?: number }, nowMs: number): string {
  return messageFor(refusal, nowMs, EXTRA);
}

/** 'Juniper', 'Juniper and Rook', 'Juniper, Rook and Fen'. */
export function listText(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The fallback for a check code this page does not know. */
export const CHECK_FALLBACK = 'The seat plan has a problem.';

/**
 * One seat check as a sentence, with the pods and players it names: "A pod has fewer than 2 players. Pod 2."
 * A player who has left reads "a removed player".
 */
export function checkText(problem: { code: string; players?: readonly PlayerId[]; tables?: readonly number[] }, names: Names): string {
  const code = typeof problem.code === 'string' ? problem.code : '';
  const words = Object.hasOwn(HOST_CHECK_MESSAGES, code) ? HOST_CHECK_MESSAGES[code as CheckCode] : CHECK_FALLBACK;
  const tables = Array.isArray(problem.tables) ? problem.tables.filter((table) => Number.isInteger(table)) : [];
  const players = Array.isArray(problem.players) ? problem.players.map((id) => names.players.get(id) || 'a removed player') : [];
  const where = tables.length === 0 ? '' : ` ${tables.length === 1 ? 'Pod' : 'Pods'} ${listText(tables.map(String))}.`;
  const who = players.length === 0 ? '' : ` ${listText(players)}.`;
  return `${words}${where}${who}`;
}
