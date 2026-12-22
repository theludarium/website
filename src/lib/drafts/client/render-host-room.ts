// The host console's rows for the room: "Big screen link" and "Print the door sign" on the Door tab, the room card
// on the More tab, and the big screen link sheet. The link itself is never drawn here: the controller builds it at
// the tap from the door it already holds, so no key and no code sits in this markup. Pure: every string goes
// through the `html` template and nothing writes a `style` or an `on...` attribute.
// Spec: docs/drafts/PAGES.md sections 4.3, 4.7, 10.1 and 10.2.
import { HOST_ACT } from './acts.ts';
import { PAGES } from './app.ts';
import { html } from './html.ts';
import type { Safe } from './html.ts';
import { button, closeButton, menuItem, note, sheetHead } from './render-host-kit.ts';
import { routeHash } from './route.ts';

/** Every word these rows show. */
export const ROOM_LABEL = {
  roomHead: 'The room',
  screenLink: 'Big screen link',
  printDoor: 'Print the door sign',
  print: 'Print',
  printHint: 'Door sign, pod tents, seats, pairings with result slips, standings and blanks.',
  printRecordHint: 'Seats, pairings and standings of this record, on paper.',
  sheetHead: 'Big screen link',
  what: 'The big screen shows the room the door, the seats, the pairings, the clocks and the standings.',
  gives: 'The link carries the door and nothing else. It holds no host powers, so it is safe on a shared TV or a borrowed laptop.',
  care: 'Anyone who has the link can let people in until you make a new code. Send it to the screen only.',
  copy: 'Copy the screen link',
  share: 'Share',
  noDoor: 'This draft has no door now, so there is no link to send. The screen still shows the draft.',
  open: 'Open the big screen in a new window',
  helpProjector: 'On a laptop with a projector, open the screen in a second window and move that window to the projector.',
  helpTv: 'On a TV, open the screen page and type the door code.',
  close: 'Close',
} as const satisfies Readonly<Record<string, string>>;

const L = ROOM_LABEL;

/** Door tab: "Big screen link" (act `screen-link`) and "Print the door sign" (act `print`, value `door`). Null when neither applies. */
export function doorRoomButtons(opts: { live: boolean; hasDoor: boolean }): Safe | null {
  if (!opts.live || !opts.hasDoor) return null;
  return html`<p class="dr-h-actions dr-h-room-row">${button(HOST_ACT.screenLink, L.screenLink)}${button(HOST_ACT.print, L.printDoor, { value: 'door' })}</p>`;
}

/** More tab card: "Big screen link" and "Print". Print stays on a closed draft. */
export function roomSection(opts: { live: boolean; hasDoor: boolean }): Safe {
  return html`<section class="card dr-stack dr-h-room"><h3 class="dr-h-head">${L.roomHead}</h3><div class="dr-h-menu">${opts.live ? menuItem(HOST_ACT.screenLink, L.screenLink) : null}${menuItem(HOST_ACT.print, L.print)}</div><p class="dr-hint">${opts.live ? L.printHint : L.printRecordHint}</p></section>`;
}

/** The sheet: Copy (`screen-copy`), Share (`screen-share`), "Open the big screen in a new window" as a plain `#d=<slug>` link, and the help lines. */
export function screenLinkSheet(opts: { slug: string; hasDoor: boolean; note: string | null }): Safe {
  const hash = routeHash({ slug: opts.slug, view: null, pod: null });
  const send = opts.hasDoor
    ? html`<p>${L.gives}</p><p class="dr-h-actions">${button(HOST_ACT.screenCopy, L.copy, {}, 'main', true)}${button(HOST_ACT.screenShare, L.share)}</p><p class="dr-hint">${L.care}</p>`
    : html`<p>${L.noDoor}</p>`;
  const open = hash === '' ? null : html`<p class="dr-h-actions dr-h-room-open"><a class="button button--ghost" href="${PAGES.screen}${hash}" target="_blank" rel="noopener">${L.open}</a></p>`;
  return html`${sheetHead(L.sheetHead)}<p>${L.what}</p>${send}${note(opts.note)}${open}<ul class="dr-h-room-help" role="list"><li>${L.helpProjector}</li><li>${L.helpTv}</li></ul><p class="dr-h-actions">${closeButton(L.close, !opts.hasDoor)}</p>`;
}
