// Step 0 stub (lane B). The effect runner and the session object. It does the fetches, timers and storage through
// injected `fetch`, timers, clock, ids and store, with relative imports and no globals, so Node can load it and the
// night test drives the real thing. Spec: docs/drafts/PAGES.md sections 6 and 15.
import type { PublicCube } from '../../cube-library.ts';
import type { CreateBody, DraftStatus, RescueBody, Snapshot } from '../shared.ts';
import type { HostBody, Ids, PlayerBody } from './actions.ts';
import type { PageKind } from './app.ts';
import type { PodFix } from './diff.ts';
import type { Settled } from './model.ts';
import type { Store } from './store.ts';
import type { SyncState } from './sync.ts';

export type Deps = { fetch: typeof fetch; setTimeout(run: () => void, ms: number): unknown; clearTimeout(handle: unknown): void; now(): number; ids: Ids };

export type Session = {
  get(): SyncState;
  on(listener: (state: SyncState) => void): () => void;
  start(): void;
  stop(): void;
  refresh(): void;
  watchDoor(on: boolean): void;
  /** net.ts calls this from the listeners. */
  signal(what: 'visible' | 'hidden' | 'online' | 'ping' | 'pagehide'): void;
  /** Seals, queues, and resolves when settled or held. */
  player(body: PlayerBody, opts: { label: string }): Promise<Settled>;
  /** Seals with the version on screen; draws `spareIds` for a pod fix. */
  host(body: HostBody, opts: { label: string; fix?: PodFix }): Promise<Settled>;
  sendNow(id: string): void;
  discard(id: string): void;
  forgetHost(): void;
  offsetMs(): number;
};

export function openSession(opts: { slug: string; page: PageKind; store: Store; deps: Deps }): Session {
  throw new Error('not built yet');
}

export function findDoor(
  deps: Deps,
  body: { code: string } | { key: string },
): Promise<{ ok: true; slug: string; title: string } | { ok: false; status: number; error: string; snapshot: Snapshot | null; retryAfterMs: number | null }> {
  throw new Error('not built yet');
}

export function createDraft(deps: Deps, body: CreateBody): Promise<Settled> {
  throw new Error('not built yet');
}

/** M2. */
export function rescueDraft(deps: Deps, slug: string, body: RescueBody): Promise<Settled> {
  throw new Error('not built yet');
}

/** For My drafts on home. */
export function peekVersion(deps: Deps, slug: string): Promise<{ status: DraftStatus } | 'gone' | null> {
  throw new Error('not built yet');
}

/** Kept 10 minutes. */
export function loadLibrary(deps: Deps): Promise<ReadonlyMap<string, PublicCube>> {
  throw new Error('not built yet');
}
