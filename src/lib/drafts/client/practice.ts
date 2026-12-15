// Step 0 stub (lane F). The practice tools: lists of host bodies that fill a practice draft with test players and
// play a round. The controller sends them one at a time through the normal session.
// Spec: docs/drafts/PAGES.md sections 4.8 and 15.
import type { Snapshot } from '../shared.ts';
import type { PlayerId } from '../types.ts';
import type { HostBody } from './actions.ts';

/** `add-player` bodies; a ranking follows each answer. */
export function practiceFill(snapshot: Snapshot, count: number, random: () => number): HostBody[] {
  throw new Error('not built yet');
}

export function practiceBallot(snapshot: Snapshot, playerId: PlayerId, random: () => number): HostBody {
  throw new Error('not built yet');
}

export function practiceRound(snapshot: Snapshot, podId: string, random: () => number, skip: readonly PlayerId[]): HostBody[] {
  throw new Error('not built yet');
}
