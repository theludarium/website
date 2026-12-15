// Step 0 stub (lane B). The only file that touches `window` for the session: it binds the browser's fetch, timers,
// clock and random ids to the runner, and the visibility, pageshow, online, pagehide and storage listeners.
// Spec: docs/drafts/PAGES.md sections 6 and 15.
import type { Ids } from '@/lib/drafts/client/actions';
import type { Deps, Session } from '@/lib/drafts/client/runner';

/** window.fetch, timers, Date.now, and ids from crypto. */
export function browserDeps(): Deps {
  throw new Error('not built yet');
}

/** Binds visibilitychange, pageshow, online, pagehide and storage. Returns the unbind. */
export function bindPage(session: Session): () => void {
  throw new Error('not built yet');
}

export function newIds(): Ids {
  throw new Error('not built yet');
}
