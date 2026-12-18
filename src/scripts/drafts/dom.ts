// The browser glue every drafts page shares (lane E): the painter, acts, fields, live regions, the hold on buttons,
// sheets, the clock ticker, the wake lock, copy and share. The painter is the one place in the drafts code that
// writes markup into the DOM, and it only ever writes strings made by the `html` template, which escapes them.
// Nothing here decides anything: a tap goes to the controller as an act name, and state comes back as parts.
// Spec: docs/drafts/PAGES.md sections 6.6, 6.7, 7.3, 11.1, 14 and 15.
import type { HostAct, NewAct, PlayerAct } from '@/lib/drafts/client/acts';
import { clockText } from '@/lib/drafts/client/clock';
import type { ClockNow } from '@/lib/drafts/client/clock';
import type { Safe } from '@/lib/drafts/client/html';

// ---------- the painter ----------

/** The `data-` attributes that carry a control's arguments (section 14). Together with the act they name one control. */
const ARG_KEYS = ['id', 'cube', 'pod', 'round', 'player', 'value'] as const;

/** A dotted part sits inside the part an outer one draws, so outer parts are written first. */
const depthOf = (name: string): number => name.split('.').length;

/** The element that holds a part. Names come from the render modules, never from a snapshot. */
function holderOf(root: HTMLElement, name: string): HTMLElement | null {
  if (root.dataset.part === name) return root;
  for (const el of root.querySelectorAll<HTMLElement>('[data-part]')) if (el.dataset.part === name) return el;
  return null;
}

/** What had the focus inside a part that is about to be replaced, so the new copy of it can take the focus back. */
type Kept = { field: string | null; act: string | null; args: (string | null)[]; start: number | null; end: number | null };

function keep(el: Element | null): Kept | null {
  if (!(el instanceof HTMLElement)) return null;
  const field = el.dataset.field ?? null;
  const act = el.dataset.act ?? null;
  if (field === null && act === null) return null;
  let start: number | null = null;
  let end: number | null = null;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    try {
      start = el.selectionStart;
      end = el.selectionEnd;
    } catch {
      // Some input types have no caret to read.
    }
  }
  return { field, act, args: ARG_KEYS.map((key) => el.dataset[key] ?? null), start, end };
}

const sameControl = (el: HTMLElement, kept: Kept): boolean => el.dataset.act === kept.act && ARG_KEYS.every((key, i) => (el.dataset[key] ?? null) === kept.args[i]);

/** True when the control that had the focus was found again and took it back. */
function restore(holder: HTMLElement, kept: Kept): boolean {
  let target: HTMLElement | null = null;
  if (kept.field !== null) {
    for (const el of holder.querySelectorAll<HTMLElement>('[data-field]')) if (el.dataset.field === kept.field) target = target ?? el;
  } else {
    for (const el of holder.querySelectorAll<HTMLElement>('[data-act]')) {
      if (sameControl(el, kept) && !(el instanceof HTMLButtonElement && el.disabled)) target = target ?? el;
    }
  }
  if (target === null) return false;
  target.focus({ preventScroll: true });
  if (kept.start !== null && kept.end !== null && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
    try {
      target.setSelectionRange(kept.start, kept.end);
    } catch {
      // No caret on this input type.
    }
  }
  return true;
}

/** The key of the pressed control while a root is held, so a repaint can mark its new copy. */
const pressedKey = new WeakMap<HTMLElement, string>();

const controlKey = (el: HTMLElement): string => [el.dataset.act ?? '', ...ARG_KEYS.map((key) => el.dataset[key] ?? '')].join('\u0000');

/** Turns every button inside `scope` off while its root is held, and marks the pressed one as working. */
function applyHold(root: HTMLElement, scope: HTMLElement): void {
  const pressed = pressedKey.get(root) ?? null;
  for (const el of scope.querySelectorAll<HTMLButtonElement>('button')) {
    if (!el.disabled) {
      el.disabled = true;
      el.dataset.drHeld = '';
    }
    if (pressed !== null && el.dataset.act !== undefined && controlKey(el) === pressed) el.dataset.working = '';
  }
}

// A part that holds the focus is not thrown away and written again: that would drop the iPhone keyboard under a
// thumb and lose the caret. It is changed in place instead, node by node, so the focused control stays the same
// element. Every other part is simply written.

const classOf = (el: Element): string => el.getAttribute('class') ?? '';

/** Two nodes that can be changed one into the other: text with text, or elements of one tag, class and id. */
function alike(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType) return false;
  if (a instanceof Element && b instanceof Element) return a.tagName === b.tagName && classOf(a) === classOf(b) && a.id === b.id;
  return a.nodeType === Node.TEXT_NODE;
}

function sameAttributes(live: Element, next: Element): void {
  // A details block the person opened stays open, whatever the new markup says.
  const keepOpen = live.tagName === 'DETAILS';
  for (const name of live.getAttributeNames()) {
    if (!next.hasAttribute(name) && !(keepOpen && name === 'open') && name !== 'data-dr-held') live.removeAttribute(name);
  }
  for (const name of next.getAttributeNames()) {
    const value = next.getAttribute(name) ?? '';
    if (live.getAttribute(name) !== value) live.setAttribute(name, value);
  }
  // What is typed lives in the page's state, so the two agree unless the page changed the value on purpose.
  if (live instanceof HTMLInputElement || live instanceof HTMLTextAreaElement) {
    const value = next.getAttribute('value') ?? (next instanceof HTMLTextAreaElement ? next.value : '');
    if (live.value !== value) live.value = value;
  }
  if (live instanceof HTMLOptionElement) live.selected = next.hasAttribute('selected');
}

/** Changes `live` into `next` in place. `top` is the part being painted; a part nested in it keeps its own content. */
function morph(live: Element, next: Element | DocumentFragment, top: Element, focus: Element | null): void {
  if (live !== top && next instanceof Element) {
    sameAttributes(live, next);
    if (live.hasAttribute('data-part')) return;
  }
  let a: ChildNode | null = live.firstChild;
  let b: ChildNode | null = next.firstChild;
  while (b !== null) {
    const after: ChildNode | null = b.nextSibling;
    if (a === null) {
      live.appendChild(b);
    } else if (alike(a, b)) {
      if (a instanceof Element && b instanceof Element) morph(a, b, top, focus);
      else if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
      a = a.nextSibling;
    } else {
      // Not the same kind of node. If a later live node matches, the ones before it are gone from the new markup.
      let match: ChildNode | null = a.nextSibling;
      while (match !== null && !alike(match, b)) match = match.nextSibling;
      if (match !== null) {
        while (a !== null && a !== match) {
          const gone: ChildNode = a;
          a = a.nextSibling;
          gone.remove();
        }
        continue;
      }
      // If the live node comes later in the new markup, or holds the focus, the new node goes in before it.
      let later: ChildNode | null = after;
      while (later !== null && !alike(a, later)) later = later.nextSibling;
      if (later !== null || (focus !== null && a.contains(focus) && after !== null)) {
        live.insertBefore(b, a);
      } else {
        const gone: ChildNode = a;
        a = a.nextSibling;
        live.replaceChild(b, gone);
      }
    }
    b = after;
  }
  while (a !== null) {
    const gone: ChildNode = a;
    a = a.nextSibling;
    gone.remove();
  }
}

/** Writes a part that does not hold the focus. Details blocks the person opened are opened again when they line up. */
function write(holder: HTMLElement, markup: string): void {
  const open = Array.from(holder.querySelectorAll('details'), (el) => el.open);
  holder.innerHTML = markup;
  if (!open.some(Boolean)) return;
  const fresh = holder.querySelectorAll('details');
  if (fresh.length !== open.length) return;
  fresh.forEach((el, i) => {
    if (open[i]) el.open = true;
  });
}

/**
 * Replaces only the parts whose markup changed, and keeps focus and the caret. A part the record does not name is
 * left alone, and so is every element that is not a part. A null part is emptied. A dotted part such as `join.form`
 * is a holder that an outer part places; it is filled again whenever its holder is a new element.
 */
export function painter(root: HTMLElement): { paint(parts: Record<string, Safe | null>): void } {
  const drawn = new Map<string, { el: HTMLElement; markup: string }>();
  return {
    paint(parts) {
      const names = Object.keys(parts).sort((a, b) => depthOf(a) - depthOf(b));
      // Focus that was lost with its element is given back to the same control when it is drawn again.
      let lost: Kept | null = null;
      for (const name of names) {
        const holder = holderOf(root, name);
        if (holder === null) {
          drawn.delete(name);
          continue;
        }
        const part = parts[name];
        const markup = part === null || part === undefined ? '' : part.html;
        const before = drawn.get(name);
        if (before !== undefined && before.el === holder && before.markup === markup) continue;
        const active = document.activeElement;
        const inside = active !== null && active !== holder && holder.contains(active) ? active : null;
        if (inside === null) {
          write(holder, markup);
        } else {
          const kept = keep(inside);
          const next = document.createElement('template');
          next.innerHTML = markup;
          morph(holder, next.content, holder, inside);
          if (!inside.isConnected) lost = kept;
          // The focused button was changed in place into another control (rows that swapped, say). The focus
          // follows the control the person pressed, by its act and arguments, when that control is still drawn.
          else if (kept !== null && kept.field === null && inside instanceof HTMLElement && !sameControl(inside, kept)) restore(holder, kept);
        }
        drawn.set(name, { el: holder, markup });
        if (root.hasAttribute('data-dr-held')) applyHold(root, holder);
        if (lost !== null && restore(holder, lost)) lost = null;
      }
    },
  };
}

// ---------- acts and fields ----------

/** The shape of an act name: lower case words joined by hyphens. Anything else in `data-act` is not ours. */
const ACT_SHAPE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/**
 * One click listener for every control under `root`. The handler gets the act name from `data-act` and the element,
 * which carries the arguments. A control that is off is skipped. A name of the wrong shape is ignored here, and a
 * name the page does not know is ignored by the handler's own switch. Left and Right also move between the tabs of
 * a tab bar, so a keyboard walks it like one control.
 */
export function onAct<A extends PlayerAct | HostAct | NewAct>(root: HTMLElement, handler: (act: A, el: HTMLElement, event: Event) => void, signal: AbortSignal): void {
  root.addEventListener(
    'click',
    (event) => {
      const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-act]') : null;
      if (el === null || !root.contains(el)) return;
      if ((el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.disabled) return;
      const act = el.dataset.act ?? '';
      if (!ACT_SHAPE.test(act)) return;
      handler(act as A, el, event);
    },
    { signal },
  );
  root.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
      const tab = event.target instanceof Element ? event.target.closest<HTMLElement>('.dr-tab') : null;
      const bar = tab?.parentElement ?? null;
      if (tab === null || bar === null || !root.contains(bar)) return;
      const tabs = Array.from(bar.querySelectorAll<HTMLElement>('.dr-tab'));
      const at = tabs.indexOf(tab);
      if (at < 0 || tabs.length < 2) return;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (at + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      event.preventDefault();
      tabs[next].focus();
    },
    { signal },
  );
}

/** Copies what is typed into the controller's state on every `input`, so a repaint keeps it. */
export function onField(root: HTMLElement, handler: (field: string, value: string) => void, signal: AbortSignal): void {
  root.addEventListener(
    'input',
    (event) => {
      const el = event.target;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return;
      const field = el.dataset.field;
      if (field === undefined || field === '' || !root.contains(el)) return;
      handler(field, el.value);
    },
    { signal },
  );
}

// ---------- live regions ----------

const waiting: Record<'polite' | 'alert', string[]> = { polite: [], alert: [] };
const timers: Record<'polite' | 'alert', number | null> = { polite: null, alert: null };

/**
 * Lines sent within a moment of each other are read as one, in order. The region is emptied first, so the same
 * line said twice is read twice. A page with no region, such as the gallery, says nothing.
 */
function speak(kind: 'polite' | 'alert', text: string): void {
  const line = text.trim();
  if (line === '') return;
  const region = document.querySelector<HTMLElement>(`[data-live="${kind}"]`);
  if (region === null) return;
  waiting[kind].push(line);
  if (timers[kind] !== null) return;
  region.textContent = '';
  timers[kind] = window.setTimeout(() => {
    timers[kind] = null;
    region.textContent = waiting[kind].join(' ');
    waiting[kind] = [];
  }, 60);
}

/** The polite region: saves, notices, new rounds, the seat. */
export function say(text: string): void {
  speak('polite', text);
}

/** The alert region: things that need a tap. */
export function alarm(text: string): void {
  speak('alert', text);
}

/**
 * Empties the alert region once what it said is over (the note it read out was cleared, say), so a screen reader
 * that walks the page later does not find a stale sentence. A line still waiting to be read is left to be read.
 */
export function hush(): void {
  if (timers.alert !== null) return;
  const region = document.querySelector<HTMLElement>('[data-live="alert"]');
  if (region !== null && region.textContent !== '') region.textContent = '';
}

// ---------- the hold ----------

/**
 * While a write is out, every button under `root` is off and the pressed one shows its spinner (`data-working`).
 * Fields are left alone, so the keyboard never drops. A part painted while the hold is on is held too. Turning the
 * hold off gives back only the buttons this function turned off.
 */
export function hold(root: HTMLElement, on: boolean, pressed?: HTMLElement | null): void {
  if (on) {
    root.setAttribute('data-dr-held', '');
    if (pressed !== undefined && pressed !== null && pressed.dataset.act !== undefined) pressedKey.set(root, controlKey(pressed));
    else pressedKey.delete(root);
    applyHold(root, root);
    if (pressed !== undefined && pressed !== null) pressed.dataset.working = '';
    return;
  }
  root.removeAttribute('data-dr-held');
  const key = pressedKey.get(root) ?? null;
  pressedKey.delete(root);
  for (const el of root.querySelectorAll<HTMLButtonElement>('button[data-dr-held]')) {
    el.disabled = false;
    delete el.dataset.drHeld;
  }
  for (const el of root.querySelectorAll<HTMLElement>('[data-working]')) {
    if (el === pressed || (key !== null && el.dataset.act !== undefined && controlKey(el) === key)) delete el.dataset.working;
  }
}

// ---------- the sheet ----------

/** True for the history step an open sheet adds. */
export const isSheetStep = (state: unknown): boolean => typeof state === 'object' && state !== null && (state as { drSheet?: unknown }).drSheet === true;

/**
 * The page's one sheet, a native dialog (`dialog[data-sheet]`): focus is trapped, Escape closes it, and focus goes
 * back to what opened it. `onClosed` runs when the person closes it (Escape, a tap on the dimmed page, or the
 * phone's Back button), so the controller can drop the sheet from its state; it does not run for `close()`. A page
 * with no dialog, such as the gallery, gets a sheet that does nothing.
 *
 * Back closes the sheet and leaves the page under it alone. An open sheet adds one history step at the same
 * address, marked in its state; Back pops that step, and the sheet closes. A sheet closed any other way takes its
 * own step back off, but only while that step is still the current one, so a new address reached with the sheet
 * open is never undone. The controller's own `popstate` reader sees the same address both times and changes nothing.
 * Call `sheet` before the controller adds its own `popstate` listener, so this one runs first.
 */
export function sheet(root: HTMLElement, onClosed?: () => void): { open(): void; close(): void } {
  const dialog = root.querySelector<HTMLDialogElement>('dialog[data-sheet]');
  if (dialog === null) return { open() {}, close() {} };
  let opener: Element | null = null;
  let openerKept: Kept | null = null;
  let byPage = false;
  /** This sheet's history step is on the stack and has not been popped. */
  let stepped = false;
  /** The sheet's own step back is on its way; the `popstate` it brings is not the person's. */
  let popping = false;
  /** The controller already heard about this close, so the close event must not tell it again. */
  let told = false;

  window.addEventListener('popstate', () => {
    if (popping) {
      popping = false;
      return;
    }
    if (!dialog.open) return;
    // The person went Back (or anywhere else in history) with the sheet open: the step is spent, the sheet closes.
    // The controller hears of it now, not with the close event a frame later: its own `popstate` reader runs right
    // after this one and repaints, and a sheet still in its state would be opened again.
    stepped = false;
    dialog.close();
    if (onClosed !== undefined) {
      told = true;
      onClosed();
    }
  });

  dialog.addEventListener('close', () => {
    // The close event comes a moment after the close. A sheet opened again in that moment keeps the step.
    if (stepped && !dialog.open) {
      stepped = false;
      if (isSheetStep(history.state)) {
        popping = true;
        history.back();
      }
    }
    const back = opener;
    const kept = openerKept;
    opener = null;
    openerKept = null;
    // Focus goes back to what opened the sheet. When a repaint replaced that control, its new copy takes it; when
    // it is gone for good (a score pad after the result went in), the main area does, so focus is never left on
    // the page body.
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    else if (kept === null || !restore(root, kept)) root.querySelector<HTMLElement>('main[tabindex]')?.focus({ preventScroll: true });
    if (!byPage && !told && onClosed !== undefined) onClosed();
    byPage = false;
    told = false;
  });
  // A tap on the dimmed page lands on the dialog itself, never on its body.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  return {
    open() {
      if (dialog.open) return;
      opener = document.activeElement;
      openerKept = keep(opener);
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute('open', '');
      }
      if (stepped) return;
      try {
        history.pushState({ drSheet: true }, '');
        stepped = true;
      } catch {
        // A browser that refuses the step (too many in a short time) still shows the sheet.
        stepped = false;
      }
    },
    close() {
      if (!dialog.open) return;
      byPage = true;
      dialog.close();
    },
  };
}

// ---------- the clock ticker ----------

/**
 * Writes the digits into every `<time data-clock data-pod>` under `root`, four times a second while the page is
 * visible, and only when the shown second changed. `read` works the time out from the server's end time; nothing
 * here counts ticks. On becoming visible it writes at once, so a phone back from sleep is right straight away.
 */
export function ticker(root: HTMLElement, read: (podId: string) => ClockNow | null): { stop(): void } {
  let timer: number | null = null;
  const control = new AbortController();

  const tick = (): void => {
    for (const el of root.querySelectorAll<HTMLElement>('time[data-clock]')) {
      const now = read(el.dataset.pod ?? '');
      if (now === null) continue;
      const text = clockText(now.leftMs);
      if (el.textContent !== text) el.textContent = text;
    }
  };
  const run = (): void => {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
    if (document.visibilityState !== 'visible') return;
    tick();
    timer = window.setInterval(tick, 250);
  };

  document.addEventListener('visibilitychange', run, { signal: control.signal });
  window.addEventListener('pageshow', run, { signal: control.signal });
  run();
  return {
    stop() {
      control.abort();
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    },
  };
}

// ---------- the wake lock ----------

type Sentinel = { release(): Promise<void>; addEventListener(type: 'release', listener: () => void): void };
type WakeLocker = { request(type: 'screen'): Promise<Sentinel> };

/**
 * "Keep screen on". `set(true)` must run inside a tap, since WebKit only gives the lock then; it answers whether
 * the phone agreed. The lock drops when the page is hidden, so it is asked for again on becoming visible. A browser
 * without the feature answers false and everything else works.
 */
export function wake(): { set(on: boolean): Promise<boolean>; readonly on: boolean } {
  let wanted = false;
  let lock: Sentinel | null = null;

  const ask = async (): Promise<boolean> => {
    const locker = (navigator as Navigator & { wakeLock?: WakeLocker }).wakeLock;
    if (locker === undefined) return false;
    try {
      const got = await locker.request('screen');
      lock = got;
      got.addEventListener('release', () => {
        if (lock === got) lock = null;
      });
      return true;
    } catch {
      return false;
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (wanted && lock === null && document.visibilityState === 'visible') void ask();
  });

  return {
    async set(on) {
      if (!on) {
        wanted = false;
        const held = lock;
        lock = null;
        if (held !== null) await held.release().catch(() => undefined);
        return false;
      }
      wanted = lock !== null || (await ask());
      return wanted;
    },
    get on() {
      return wanted;
    },
  };
}

// ---------- copy and share ----------

/** Puts text on the clipboard. True when it got there. */
export async function copy(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard !== undefined && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the older way.
  }
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.className = 'visually-hidden';
  document.body.append(box);
  box.select();
  let done = false;
  try {
    done = document.execCommand('copy');
  } catch {
    done = false;
  }
  box.remove();
  return done;
}

/** Opens the phone's share sheet. False when there is none, or when the person backed out. */
export async function share(data: { title: string; url: string }): Promise<boolean> {
  if (typeof navigator.share !== 'function') return false;
  try {
    await navigator.share({ title: data.title, url: data.url });
    return true;
  } catch {
    return false;
  }
}
