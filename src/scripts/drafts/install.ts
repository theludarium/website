// Browser glue for install help on the player page: keeps the `beforeinstallprompt` event, reads the browser's
// facts for install.ts, and shows the browser's own prompt from a tap. It stores nothing and sends nothing.
// Spec: docs/drafts/PAGES.md section 8.3.
import type { InstallEnv } from '@/lib/drafts/client/install';

export type InstallWatch = {
  /** The browser's facts, read fresh. */
  env(): InstallEnv;
  /** Shows the kept prompt. 'unavailable' when no event is held. Call it inside a tap. */
  prompt(): Promise<'accepted' | 'dismissed' | 'unavailable'>;
  stop(): void;
};

/** The event Chrome and Edge fire when the page can be installed. It is not in the standard DOM types. */
type PromptEvent = Event & { prompt(): Promise<unknown>; userChoice?: Promise<{ outcome?: string }> };

const isPromptEvent = (event: Event): event is PromptEvent => typeof (event as Partial<PromptEvent>).prompt === 'function';

/** True when the page runs as an installed app, on iPhone or anywhere else. */
function standalone(): boolean {
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
  try {
    return window.matchMedia('(display-mode: standalone)').matches;
  } catch {
    return false;
  }
}

/** Starts listening. `onChange` runs when the facts change (an event arrived, or the app was installed). */
export function watchInstall(onChange: () => void): InstallWatch {
  let held: PromptEvent | null = null;
  const stopper = new AbortController();

  window.addEventListener(
    'beforeinstallprompt',
    (event) => {
      if (!isPromptEvent(event)) return;
      // Keep the browser's own bar away; the page offers Install in its own place.
      event.preventDefault();
      held = event;
      onChange();
    },
    { signal: stopper.signal },
  );
  window.addEventListener(
    'appinstalled',
    () => {
      held = null;
      onChange();
    },
    { signal: stopper.signal },
  );

  return {
    env: () => ({
      userAgent: navigator.userAgent,
      standalone: standalone(),
      canPrompt: held !== null,
      touchPoints: typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0,
    }),
    async prompt() {
      const event = held;
      if (event === null) return 'unavailable';
      // A kept event can be shown once.
      held = null;
      try {
        await event.prompt();
        const choice = await event.userChoice;
        onChange();
        return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
      } catch {
        onChange();
        return 'unavailable';
      }
    },
    stop() {
      stopper.abort();
      held = null;
    },
  };
}
