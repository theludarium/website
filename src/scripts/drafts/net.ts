// The only file that touches `window` for the session: it binds the browser's fetch, timers, clock and random ids
// to the runner, and the visibility, pageshow, online, pagehide and storage listeners. No decision is made here;
// every one lives in `sync.ts`. There is no `unload` handler, so pages stay fit for the back and forward cache.
// Spec: docs/drafts/PAGES.md sections 6 and 15.
import type { Ids } from '@/lib/drafts/client/actions';
import type { Deps, Session } from '@/lib/drafts/client/runner';
import { KEYS } from '@/lib/drafts/client/store';
import { newActionId, newToken } from '@/lib/drafts/codes';

/** Action ids and tokens from the browser's own random source. */
export function newIds(): Ids {
  const random = (bytes: Uint8Array): Uint8Array => {
    // Filled through a fresh array, so the typed array handed in may sit on any kind of buffer.
    bytes.set(crypto.getRandomValues(new Uint8Array(bytes.length)));
    return bytes;
  };
  return { actionId: () => newActionId(random), token: () => newToken(random) };
}

/** window.fetch, timers, Date.now, and ids from crypto. */
export function browserDeps(): Deps {
  return {
    fetch: (input, init) => window.fetch(input, init),
    setTimeout: (run, ms) => window.setTimeout(run, ms),
    clearTimeout: (handle) => {
      if (typeof handle === 'number') window.clearTimeout(handle);
    },
    now: () => Date.now(),
    ids: newIds(),
  };
}

/**
 * Binds visibilitychange, pageshow, online, pagehide and storage. Returns the unbind. A page that loads hidden is
 * told so at once. `pageshow` counts only when the page came back from the back and forward cache.
 */
export function bindPage(session: Session): () => void {
  const control = new AbortController();
  const signal = control.signal;
  /** The storage key another tab of this browser sets after each adopted write (section 6.2, rule 12). */
  const pingKey = KEYS.ping(session.get().slug);

  document.addEventListener('visibilitychange', () => session.signal(document.visibilityState === 'visible' ? 'visible' : 'hidden'), { signal });
  window.addEventListener(
    'pageshow',
    (event) => {
      if (event.persisted) session.signal(document.visibilityState === 'visible' ? 'visible' : 'hidden');
    },
    { signal },
  );
  window.addEventListener('online', () => session.signal('online'), { signal });
  window.addEventListener('pagehide', () => session.signal('pagehide'), { signal });
  window.addEventListener(
    'storage',
    (event) => {
      if (event.key === pingKey && event.newValue !== null) session.signal('ping');
    },
    { signal },
  );

  if (document.visibilityState !== 'visible') session.signal('hidden');
  return () => control.abort();
}
