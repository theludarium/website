// Step 0 stub (lane B). The pure sync machine: a state, events in, effects out. It decides when to poll, when to
// fetch, which snapshot to show and what each answer does to a write. Spec: docs/drafts/PAGES.md section 6 and 15.
import type { ErrorAnswer, Snapshot } from '../shared.ts';
import type { Policy } from './actions.ts';
import type { PageKind } from './app.ts';
import type { Sample } from './clock.ts';
import type { PodFix } from './diff.ts';
import type { Conn, Pending, Settled, Trouble } from './model.ts';
import type { StoredWrite } from './store.ts';

export type Outcome = { kind: 'ok'; body: unknown } | { kind: 'refused'; status: number; body: ErrorAnswer } | { kind: 'resting' } | { kind: 'net' };

/** `drafts`: the answer carried `X-Drafts: 1`. Status 0 is a failed fetch or a timeout. */
export function toOutcome(status: number, drafts: boolean, body: unknown): Outcome {
  throw new Error('not built yet');
}

export type QueuedWrite = {
  id: string;
  route: 'player' | 'host';
  kind: string;
  body: Record<string, unknown>;
  label: string;
  policy: Policy;
  /** Player writes: `me.holdId` at the tap; the write is dropped when the hold changes. */
  holdId: string | null;
  /** Pod fixes: up to 3 quiet resends, one spare id each. */
  fix: PodFix | null;
  mark: string | null;
  spareIds: string[];
  resends: number;
  bornAt: number;
  tries: number;
  /** Also holds the 1.2 s ranking delay. */
  nextAt: number;
  state: Pending['state'];
  ask: boolean;
};

export type SyncState = {
  slug: string;
  page: PageKind;
  snapshot: Snapshot | null;
  snapshotSentAt: number;
  hostPart: 'none' | 'live' | 'behind' | 'dead';
  trouble: Trouble | null;
  conn: Conn;
  misses: number;
  lastGoodAt: number | null;
  minPollMs: number;
  wakeAt: number | null;
  visible: boolean;
  doorWatch: boolean;
  stopped: boolean;
  busy: { get: 'version' | 'snapshot' | null; write: string | null };
  outbox: QueuedWrite[];
  samples: Sample[];
  staleFires: number;
};

export type SyncEvent =
  | { type: 'start' | 'visible' | 'hidden' | 'online' | 'timer' | 'ping'; at: number }
  | { type: 'answer'; of: 'version' | 'snapshot' | 'write'; id?: string; outcome: Outcome; sentAt: number; at: number }
  | { type: 'write'; at: number; write: QueuedWrite }
  | { type: 'send-now' | 'discard'; id: string; at: number }
  | { type: 'door-watch'; on: boolean; at: number }
  | { type: 'forget-host'; at: number };

export type SyncEffect =
  | { type: 'get'; what: 'version' | 'snapshot'; host: boolean }
  | { type: 'post'; id: string; keepalive: boolean }
  | { type: 'timer'; at: number }
  | { type: 'save'; what: 'outbox' | 'mine' | 'pending' }
  | { type: 'forget-token' }
  | { type: 'ping' }
  | { type: 'settled'; id: string; result: Settled }
  | { type: 'draw' }
  | { type: 'say'; text: string; urgent: boolean };

export function initSync(opts: { slug: string; page: PageKind; hostToken: boolean; stored: StoredWrite[]; nowMs: number }): { state: SyncState; effects: SyncEffect[] } {
  throw new Error('not built yet');
}

export function step(state: SyncState, event: SyncEvent): { state: SyncState; effects: SyncEffect[] } {
  throw new Error('not built yet');
}

export function shouldAdopt(shown: { version: number; sentAt: number } | null, next: { version: number; sentAt: number }): boolean {
  throw new Error('not built yet');
}

export function pendingOf(state: SyncState): Pending[] {
  throw new Error('not built yet');
}
