// Step 0 stub (lane A). Storage behind one small interface with an in-memory fallback: host tokens, My drafts, the
// saved name, the door, the outbox tiers, prefs and the ping. Spec: docs/drafts/PAGES.md sections 2.4, 7.1 and 15.
import type { DraftStatus } from '../shared.ts';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type Door = { key: string } | { code: string };
export type MineEntry = { slug: string; title: string; handle: string | null; host: boolean; status: DraftStatus; seenAt: number };
/** `holdId` is `me.holdId` at the tap, and null for host and create writes. */
export type StoredWrite = {
  id: string;
  route: 'player' | 'host' | 'create';
  kind: string;
  body: Record<string, unknown>;
  label: string;
  bornAt: number;
  holdId: string | null;
};
export type Prefs = { wake: boolean; startTimer: boolean; draftMinutes: number; installHiddenUntil: number; seatSeen: string[] };
export type Store = {
  /** False when localStorage is blocked. */
  readonly lasting: boolean;
  hostToken(slug: string): string | null;
  setHostToken(slug: string, token: string): void;
  forgetHost(slug: string): void;
  hostSlugs(): string[];
  mine(): MineEntry[];
  remember(entry: MineEntry): void;
  forget(slug: string): void;
  savedName(): string | null;
  saveName(handle: string): void;
  door(slug: string): Door | null;
  setDoor(slug: string, door: Door): void;
  clearDoor(slug: string): void;
  /** The lasting tier. */
  outbox(slug: string, page: 'player' | 'host'): StoredWrite[];
  setOutbox(slug: string, page: 'player' | 'host', writes: StoredWrite[]): void;
  /** The tab tier: join and reattach. */
  pending(slug: string): StoredWrite | null;
  setPending(slug: string, write: StoredWrite | null): void;
  /** The tab tier: create, which has no key. */
  creating(): StoredWrite | null;
  setCreating(write: StoredWrite | null): void;
  prefs(): Prefs;
  setPrefs(prefs: Prefs): void;
  ping(slug: string): void;
};

export function openStore(local: StorageLike | null, session: StorageLike | null, now: () => number): Store {
  throw new Error('not built yet');
}
