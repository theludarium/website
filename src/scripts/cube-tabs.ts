// Tabs for Cube as a Service (/cube-as-a-service/): the service ladder and the format
// picker. Load it from a page with:
//   <script> import '@/scripts/cube-tabs'; </script>
//
// Markup, one group per widget:
//   <div data-ct="ladder">
//     <div role="tablist" aria-label="...">
//       <button role="tab" id="ladder-tab-kit" aria-controls="ladder-kit" data-ct-tab="kit">
//     </div>
//     <div role="tabpanel" id="ladder-kit" aria-labelledby="ladder-tab-kit" data-ct-panel="kit" hidden>
//   </div>
//
// Anywhere on the page:
//   <a href="#formats" data-ct-go="formats:half-day">   opens that tab, then follows the link
//   <a href="#book" data-inquiry-pick="Half-Day Strategy Lab">   picks that answer in the booking form
//
// Without JavaScript every panel shows, one under another: the page's <noscript> style
// undoes `hidden` on [data-ct-panel].

import { CUBE_UNDECIDED_CHOICE } from '@/lib/cube-as-a-service';

type Group = { select: (key: string, focus?: boolean) => boolean; toTop: () => void };
const groups = new Map<string, Group>();
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

// One Google Analytics event for the first pick in each widget. gtag only exists on the
// live site and follows the visitor's cookie choice. The pick goes in `choice`, never
// `value`: GA4 keeps that name for money amounts.
const sent = new Set<string>();
const track = (widget: string, choice: string) => {
  if (sent.has(widget)) return;
  sent.add(widget);
  (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag?.('event', 'cube_service_interact', { widget, choice });
};

for (const root of document.querySelectorAll<HTMLElement>('[data-ct]')) {
  const name = root.dataset.ct ?? '';
  const tabs = Array.from(root.querySelectorAll<HTMLElement>('[data-ct-tab]'));
  const panels = Array.from(root.querySelectorAll<HTMLElement>('[data-ct-panel]'));
  const keys = tabs.map((tab) => tab.dataset.ctTab ?? '');
  const vertical = root.querySelector('[role="tablist"]')?.getAttribute('aria-orientation') === 'vertical';

  const select = (key: string, focus = false) => {
    if (!keys.includes(key)) return false;
    for (const tab of tabs) {
      const on = tab.dataset.ctTab === key;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus({ preventScroll: true });
    }
    for (const panel of panels) panel.hidden = panel.dataset.ctPanel !== key;
    root.dataset.ctOn = key;
    return true;
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => {
      select(keys[index]);
      track(name, keys[index]);
    });
    tab.addEventListener('keydown', (event) => {
      const next = vertical ? 'ArrowDown' : 'ArrowRight';
      const previous = vertical ? 'ArrowUp' : 'ArrowLeft';
      const move: Record<string, number> = { [next]: index + 1, [previous]: index - 1, Home: 0, End: tabs.length - 1 };
      if (!(event.key in move)) return;
      event.preventDefault();
      const key = keys[(move[event.key] + tabs.length) % tabs.length];
      select(key, true);
      // On a zoomed-in screen the next tab can be a row away. This moves only if it is out of view.
      tabs[keys.indexOf(key)].scrollIntoView({ block: 'nearest' });
      track(name, key);
    });
  });

  // Brings the widget's tabs back into view when they have scrolled off under the header, so
  // the new sheet's name shows. On a screen that still shows them, nothing moves.
  const toTop = () => {
    const clear = Number.parseFloat(getComputedStyle(root).scrollMarginTop) || 0;
    if (root.getBoundingClientRect().top >= clear) return;
    root.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'start' });
  };

  groups.set(name, { select, toTop });
}

document.addEventListener('click', (event) => {
  const target = event.target as Element | null;

  // A link that opens a tab somewhere else on the page, then jumps to it as usual. A link
  // inside the same widget ("Next step up") goes back to the widget's tabs instead and moves
  // focus to the new one, because the sheet the link sat in has just been hidden.
  const go = target?.closest<HTMLElement>('[data-ct-go]');
  if (go) {
    const [name, key] = (go.dataset.ctGo ?? '').split(':');
    const inside = go.closest<HTMLElement>('[data-ct]')?.dataset.ct === name;
    if (groups.get(name)?.select(key, inside)) {
      track(name, key);
      if (inside) {
        event.preventDefault();
        groups.get(name)?.toTop();
      }
    }
  }

  // A button that sends the visitor to the booking form with a format already picked. The
  // form asks for the format on its second step, so a line beside the form says the pick now.
  const pick = target?.closest<HTMLElement>('[data-inquiry-pick]');
  if (pick) {
    const select = document.querySelector<HTMLSelectElement>('[data-inquiry-format]');
    const wanted = pick.dataset.inquiryPick ?? '';
    if (select && Array.from(select.options).some((option) => option.value === wanted || option.text === wanted)) {
      select.value = wanted;
      const picked = document.querySelector<HTMLElement>('[data-inquiry-picked]');
      const name = picked?.querySelector<HTMLElement>('[data-inquiry-picked-name]');
      if (picked && name) {
        name.textContent = wanted;
        picked.hidden = false;
      }
    }
  }
});

// If the visitor then changes the format in step two, the line beside the form follows the
// new choice, and goes away if they clear it or are not sure yet. Before any pick it stays hidden.
document.querySelector<HTMLSelectElement>('[data-inquiry-format]')?.addEventListener('change', (event) => {
  const select = event.currentTarget as HTMLSelectElement;
  const picked = document.querySelector<HTMLElement>('[data-inquiry-picked]');
  const name = picked?.querySelector<HTMLElement>('[data-inquiry-picked-name]');
  if (!picked || !name || picked.hidden) return;
  const option = select.selectedOptions[0];
  if (!select.value || !option || select.value === CUBE_UNDECIDED_CHOICE) picked.hidden = true;
  else name.textContent = option.text;
});
