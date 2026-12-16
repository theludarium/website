// The shared tools of the host console's render files: the context every host view is drawn from, the buttons, the
// sheet head, one text field and the QR picture. Moved out of render-host.ts in M2 step 0 so the render-host-*.ts
// files (plan, fixes, links, log) can use them without importing render-host.ts, which imports them. Pure: every
// string goes through the `html` template, nothing writes a `style` or an `on...` attribute, and nothing reads a
// clock. This file imports no engine code and no host-text.ts.
// Spec: docs/drafts/PAGES.md sections 4, 14 and 15.
import type { HostFlightView, HostView, Snapshot } from '../shared.ts';
import type { CubeId, Names, PlayerId } from '../types.ts';
import { HOST_ACT } from './acts.ts';
import type { HostAct } from './acts.ts';
import type { AttentionItem, NowAct, NowCard, PodNow } from './host-now.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import type { HostModel } from './model.ts';
import { qrSvg } from './qr.ts';

/** What every view of a host who holds a live link is drawn from. `renderHost` builds it once a paint. */
export type HostCx = {
  model: HostModel;
  snap: Snapshot;
  host: HostView;
  names: Names;
  /** True while the draft is live. */
  live: boolean;
  items: AttentionItem[];
  card: NowCard;
  pods: PodNow[];
  /** The player this browser holds, or null. */
  me: PlayerId | null;
  /** True once a flight has fired. */
  seatsOut: boolean;
};

/** The words of one confirm sheet: its head, one line under it ('' for none), and the label of the button that does it. */
export type ConfirmWords = { head: string; body: string; yes: string };

/** The warning mark of `warn`. */
export const ALERT_ICON: Safe = raw(
  '<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 2.5l8.5 15h-17z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8v4.5M10 15v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
);

/** '1 player', '3 players'. */
export const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
export const playerName = (names: Names, id: PlayerId): string => names.players.get(id) || 'a removed player';
export const cubeName = (names: Names, id: CubeId): string => names.cubes.get(id) || 'a removed Cube';

const ARG_NAMES = ['id', 'pod', 'round', 'player', 'cube', 'value'] as const;

/** The `data-` arguments of one control: `id`, `pod`, `round`, `player`, `cube` and `value`, and no other name. */
export function argAttrs(args: Readonly<Record<string, string>>): Safe[] {
  const out: Safe[] = [];
  for (const name of ARG_NAMES) {
    const value = args[name];
    if (typeof value !== 'string') continue;
    if (name === 'id') out.push(html` data-id="${value}"`);
    else if (name === 'pod') out.push(html` data-pod="${value}"`);
    else if (name === 'round') out.push(html` data-round="${value}"`);
    else if (name === 'player') out.push(html` data-player="${value}"`);
    else if (name === 'cube') out.push(html` data-cube="${value}"`);
    else out.push(html` data-value="${value}"`);
  }
  return out;
}

/** One button for an act. `kind` picks the look: the one Lamplight button, a Felt Green outline, or a text button. */
export function actButton(act: NowAct, kind: 'main' | 'ghost' | 'quiet', focus = false): Safe {
  const cls = kind === 'main' ? 'button' : kind === 'ghost' ? 'button button--ghost' : 'dr-quiet';
  return html`<button type="button" class="${cls}" data-act="${act.act}"${argAttrs(act.args)}${focus ? raw(' autofocus') : null}>${act.label}</button>`;
}

/** `actButton` from its pieces. The look is the Felt Green outline unless `kind` says otherwise. */
export function button(act: HostAct, label: string, args: Record<string, string> = {}, kind: 'main' | 'ghost' | 'quiet' = 'ghost', focus = false): Safe {
  return actButton({ act, label, args }, kind, focus);
}

/** The button that closes the open sheet. */
export function closeButton(label = 'Close', focus = false): Safe {
  return button(HOST_ACT.closeSheet, label, {}, 'ghost', focus);
}

/** One row of a `.dr-h-menu` list. */
export function menuItem(act: HostAct, label: string, args: Record<string, string> = {}): Safe {
  return html`<button type="button" class="dr-h-menu__item" data-act="${act}"${argAttrs(args)}>${label}</button>`;
}

/** A status line, or null for no text. */
export function note(text: string | null): Safe | null {
  return text === null || text === '' ? null : html`<p class="dr-h-note" role="status">${text}</p>`;
}

/** An amber warning line with its mark. */
export function warn(text: string): Safe {
  return html`<p class="dr-h-warn">${ALERT_ICON}<span>${text}</span></p>`;
}

/** The head of a sheet. */
export function sheetHead(text: string): Safe {
  return html`<h3 class="dr-h-sheet__head">${text}</h3>`;
}

/**
 * One labelled text field: a `.dr-field` whose input carries `data-field`, so the controller copies what is typed
 * into `ui.form`. A hint and a refusal line are tied to the input with `aria-describedby`, and a refusal sets
 * `aria-invalid`. Draw it only in a part that reads UI state alone, so a poll never replaces a field in use.
 */
export function textField(opts: {
  id: string;
  field: string;
  label: string;
  value: string;
  hint?: string;
  error?: string | null;
  maxlength?: number;
  inputmode?: 'text' | 'numeric';
  enterkeyhint?: 'done' | 'go';
}): Safe {
  const error = opts.error === undefined || opts.error === '' ? null : opts.error;
  const hint = opts.hint === undefined || opts.hint === '' ? null : opts.hint;
  const described = [hint === null ? null : `${opts.id}-hint`, error === null ? null : `${opts.id}-error`].filter((id) => id !== null).join(' ');
  return html`<div class="dr-field"><label class="dr-label" for="${opts.id}">${opts.label}</label><input id="${opts.id}" class="dr-input" type="text" data-field="${opts.field}" value="${opts.value}"${
    opts.maxlength === undefined ? null : html` maxlength="${String(opts.maxlength)}"`
  }${opts.inputmode === 'numeric' ? raw(' inputmode="numeric"') : null} autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="${opts.enterkeyhint ?? 'done'}"${
    described === '' ? null : html` aria-describedby="${described}"`
  }${error === null ? null : raw(' aria-invalid="true"')} />${hint === null ? null : html`<p class="dr-hint" id="${opts.id}-hint">${hint}</p>`}${
    error === null ? null : html`<p class="dr-error" id="${opts.id}-error">${error}</p>`
  }</div>`;
}

/** The flight seats are planned in: a stored plan first, then an open one. */
export function openFlight(host: HostView): HostFlightView | null {
  return host.flights.find((flight) => flight.status === 'staged') ?? host.flights.find((flight) => flight.status === 'open') ?? null;
}

/** A QR code from the encoder's own picture: Walnut modules and a 4-module quiet zone. Null when the text is too long to encode. */
export function qrPicture(text: string, label: string): Safe | null {
  try {
    return qrSvg(text, { label });
  } catch {
    return null;
  }
}
