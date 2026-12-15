// Step 0 stub (lane A). Everything worked out from a snapshot for players and shared views: names, the player's
// phase, the ranking to draw, the seat, the match, round facts and standings.
// Spec: docs/drafts/PAGES.md sections 3.1, 3.5 and 15.
import type { PodView, PublicView, Snapshot } from '../shared.ts';
import type { CubeId, Match, Names, PlayerId, ReasonFacts, Round, SeatRow, StandingRow } from '../types.ts';
import type { Pending, PlayerPhase, PlayerUi, Trouble } from './model.ts';
import type { Door } from './store.ts';

/** An id that is gone reads 'a removed player' or 'a removed Cube'. */
export function namesOf(view: PublicView): Names {
  throw new Error('not built yet');
}

/** The order is in section 3.1. */
export function playerPhase(input: { slug: string | null; snapshot: Snapshot | null; trouble: Trouble | null; door: Door | null; watching: boolean }): PlayerPhase {
  throw new Error('not built yet');
}

/** Section 3.5. */
export function ballotShown(
  me: Snapshot['me'],
  local: PlayerUi['ballot'],
  pending: readonly Pending[],
): { ranking: CubeId[]; avoid: CubeId[]; source: 'local' | 'server'; hostAlso: boolean } {
  throw new Error('not built yet');
}

export function mySeat(
  snapshot: Snapshot,
): { pod: PodView; seat: number; before: PlayerId | null; after: PlayerId | null; row: SeatRow | null; facts: ReasonFacts | null } | null {
  throw new Error('not built yet');
}

export function myMatch(
  pod: PodView,
  playerId: PlayerId,
): { round: Round; match: Match | null; side: 'a' | 'b' | null; opponent: PlayerId | null; bye: boolean } | null {
  throw new Error('not built yet');
}

export function roundFacts(pod: PodView): { latest: number; complete: boolean; reported: number; matches: number; disputes: number; next: number | null } {
  throw new Error('not built yet');
}

export function waitingPlayers(snapshot: Snapshot): PlayerId[] {
  throw new Error('not built yet');
}

export function standingsFor(view: PublicView, podId: string | null): { rows: readonly StandingRow[]; scope: 'pod' | 'event'; final: boolean } {
  throw new Error('not built yet');
}

/** Null while `closedAt` is null. */
export function fixWindowEnds(view: PublicView): number | null {
  throw new Error('not built yet');
}
