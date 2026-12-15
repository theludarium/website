// Step 0 stub (lane F). The host's Now card and the attention list above it.
// Spec: docs/drafts/PAGES.md sections 4.2 and 15.
import type { Snapshot } from '../shared.ts';
import type { Names } from '../types.ts';
import type { HostAct } from './acts.ts';

export type AttentionItem = {
  key: string;
  kind: 'hold' | 'dispute' | 'late' | 'ready' | 'unranked' | 'door-shut' | 'time' | 'joins' | 'paused' | 'flag' | 'trouble';
  text: string;
  acts: { act: HostAct; label: string; args: Record<string, string> }[];
  needsTap: boolean;
};

export function attention(snapshot: Snapshot, names: Names, nowMs: number, hidden: readonly string[]): AttentionItem[] {
  throw new Error('not built yet');
}

export type NowCard = {
  text: string;
  main: { act: HostAct; label: string; args: Record<string, string> } | null;
  also: { act: HostAct; label: string; args: Record<string, string> }[];
  /** The pods the main button acts on. */
  pods: string[];
  /** One line per other pod when states differ (section 4.2). */
  others: { podId: string; text: string }[];
};

export function hostNow(snapshot: Snapshot, names: Names, items: readonly AttentionItem[], nowMs: number): NowCard {
  throw new Error('not built yet');
}
