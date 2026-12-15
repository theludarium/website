// Step 0 stub (lane B). What changed between two snapshots: the mark a pod fix is checked against, who joined, left
// or ranked again since the host looked, and what to say aloud. Spec: docs/drafts/PAGES.md sections 6.4 and 15.
import type { Snapshot } from '../shared.ts';
import type { PlayerId } from '../types.ts';

export type PodFix =
  | { kind: 'match'; podId: string; round: number; playerId: PlayerId }
  | { kind: 'player'; podId: string; playerId: PlayerId }
  | { kind: 'late'; podId: string; playerId: PlayerId }
  | { kind: 'pod-cube'; podId: string };

export function podFixMark(snapshot: Snapshot, fix: PodFix): string {
  throw new Error('not built yet');
}

export type Changed = { joined: PlayerId[]; left: PlayerId[]; reranked: PlayerId[] };

export function changedSince(before: Snapshot, after: Snapshot): Changed {
  throw new Error('not built yet');
}

export function announce(prev: Snapshot | null, next: Snapshot, me: PlayerId | null): { polite: string[]; urgent: string[] } {
  throw new Error('not built yet');
}
