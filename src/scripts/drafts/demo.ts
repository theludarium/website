// The home demo's controller (lane I), the one lazy chunk: the player entry loads it by dynamic import on the first
// tap of "Try it", and nothing else does. It is the only code on the player page that reaches the staging engine.
// It holds its own small state, runs the engine on the invented night, and sends nothing: no request, no storage.
// Every act inside the demo has its own name (`demo-...`), so the page's own controller never reads a demo ranking
// as a real one, and no tap has to be stopped on its way up.
// Section 15 gives this file no interface; `mountDemo` is the handshake with the player entry.
// Spec: docs/drafts/PAGES.md sections 3.2, 8.2 and 14.
import { DEMO_NIGHTS, demoSeats, editDemoBallot } from '@/lib/drafts/client/demo-night';
import type { DemoBallot } from '@/lib/drafts/client/demo-night';
import { DEMO_ACT, DEMO_EDIT_ACT, demoEditSaid, renderDemo } from '@/lib/drafts/client/render-demo';
import type { DemoModel } from '@/lib/drafts/client/render-demo';
import { painter, say } from '@/scripts/drafts/dom';

/** The demo each holder carries, so a second mount takes the first one down and one tap is never read twice. */
const mounted = new WeakMap<HTMLElement, () => void>();

/**
 * Draws the demo into `root` (the home view's `[data-demo]` holder) and answers a function that takes it down
 * again. Calling it twice on one holder draws one demo, with one listener.
 */
export function mountDemo(root: HTMLElement): () => void {
  mounted.get(root)?.();
  let frame = root.querySelector<HTMLElement>(':scope > [data-part="demo"]');
  if (frame === null) {
    frame = document.createElement('div');
    frame.dataset.part = 'demo';
    root.append(frame);
  }
  const holder = frame;
  const paint = painter(root);
  const stop = new AbortController();
  let model: DemoModel = { step: 'rank', ballot: { ranking: [], avoid: [] }, night: 0, seats: null };

  const draw = (): void => paint.paint(renderDemo(model));
  /** After a step change the new step takes the focus, so a keyboard or screen reader user lands on it. */
  const land = (): void => {
    const target = root.querySelector<HTMLElement>(model.step === 'seats' ? '[data-demo-focus]' : `[data-act="${DEMO_ACT.seat}"]`);
    target?.focus();
  };
  const seatEveryone = (ballot: DemoBallot, night: number): void => {
    const seats = demoSeats(ballot, night);
    model = { step: 'seats', ballot, night, seats };
    draw();
    land();
    if (seats !== null) say(`Pod ${seats.pod.table}, ${seats.cubeName}, seat ${seats.seat}. ${seats.reason}`);
  };

  root.addEventListener(
    'click',
    (event) => {
      const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-act]') : null;
      if (el === null || !root.contains(el)) return;
      const act = el.dataset.act ?? '';
      const edit = Object.hasOwn(DEMO_EDIT_ACT, act) ? DEMO_EDIT_ACT[act] : undefined;
      if (edit === undefined && act !== DEMO_ACT.seat && act !== DEMO_ACT.change && act !== DEMO_ACT.deal) return;
      // A demo tap is never a real ranking: every act in here has a name the page controllers do not know.
      if (el instanceof HTMLButtonElement && el.disabled) return;
      if (edit !== undefined) {
        const cube = el.dataset.cube ?? '';
        const ballot = editDemoBallot(model.ballot, edit, cube);
        const said = demoEditSaid(model.ballot, ballot, cube);
        model = { ...model, ballot, seats: null };
        draw();
        if (said !== '') say(said);
        // The tapped button may be gone (a ranked Cube changes lists). Keep the focus on that Cube's row.
        if (!root.contains(document.activeElement)) {
          const rows = Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-cube]'));
          (rows.find((button) => button.dataset.cube === cube && !button.disabled) ?? rows.find((button) => !button.disabled))?.focus();
        }
      } else if (act === DEMO_ACT.seat) {
        seatEveryone(model.ballot, model.night);
      } else if (act === DEMO_ACT.deal) {
        seatEveryone(model.ballot, (model.night + 1) % DEMO_NIGHTS);
      } else {
        model = { ...model, step: 'rank', seats: null };
        draw();
        land();
      }
    },
    { signal: stop.signal },
  );

  draw();
  const unmount = (): void => {
    if (mounted.get(root) !== unmount) return;
    mounted.delete(root);
    stop.abort();
    holder.remove();
  };
  mounted.set(root, unmount);
  return unmount;
}
