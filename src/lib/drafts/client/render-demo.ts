// The home demo's views (lane I). Pure functions that return escaped HTML: every string goes through the `html`
// template, and no view writes a `style` or an `on...` attribute. The ranking editor, the table picture and the seat
// list are the real shared views from `render-pod.ts`, so the demo looks like a real night. This file holds no
// engine code: the controller runs the engine and hands the seats in. Classes start with `.dr-demo` and live in
// src/styles/drafts/demo.css; the seat card borrows the reveal classes of the player page.
// Spec: docs/drafts/PAGES.md sections 3.2, 5, 14 and 15.
import { ordinal } from '../words.ts';
import { DEMO_CUBES, DEMO_NIGHTS } from './demo-night.ts';
import type { DemoBallot, DemoEdit, DemoSeats } from './demo-night.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import { podTable, rankEditor, seatList } from './render-pod.ts';
import type { Parts } from './render-player.ts';

/**
 * The prefix on the ranking editor's acts inside the demo: `demo-rank-it` and its kin. No page controller knows
 * these names, so a demo tap can bubble past the demo and still never be read as a real ranking.
 */
export const DEMO_RANK_PREFIX = 'demo';

/** The editor's acts inside the demo, as the edits they make. */
export const DEMO_EDIT_ACT: Readonly<Record<string, DemoEdit>> = {
  [`${DEMO_RANK_PREFIX}-rank-it`]: 'rank-it',
  [`${DEMO_RANK_PREFIX}-rank-up`]: 'rank-up',
  [`${DEMO_RANK_PREFIX}-rank-down`]: 'rank-down',
  [`${DEMO_RANK_PREFIX}-rank-remove`]: 'rank-remove',
  [`${DEMO_RANK_PREFIX}-avoid`]: 'avoid',
};

/** The demo's own taps. The ranking editor inside it carries the prefixed ranking acts above. */
export const DEMO_ACT = {
  /** Runs the engine and shows the seats. */
  seat: 'demo-seat',
  /** Back to the ranking. */
  change: 'demo-change',
  /** Another invented night: a new draw and new rankings for the other players. */
  deal: 'demo-deal',
} as const;

export type DemoAct = (typeof DEMO_ACT)[keyof typeof DEMO_ACT];

export const DEMO_LABEL = {
  night: 'Invented night',
  facts: '12 players, 3 Cubes, 2 pods of 6. The other 11 have ranked. Your turn.',
  seat: 'Seat everyone',
  seatHint: 'On a real night a host taps this once everyone has ranked.',
  myOrder: 'My order',
  noneRanked: 'You can skip the ranking and still get a seat.',
  seatsHead: 'Your seat',
  seatWord: 'Seat',
  podWord: 'Pod',
  why: 'Why this seat',
  whyPrivate: 'On a real night only you and the hosts see this.',
  seats: 'Seats at your pod',
  change: 'Change my ranking',
  deal: 'Deal another night',
  failed: 'The demo could not seat this night. Reload to try the demo.',
} as const;

const L = DEMO_LABEL;

/** The demo's state. The controller owns it; `seats` is the engine's answer for this ballot and night, or null. */
export type DemoModel = Readonly<{
  step: 'rank' | 'seats';
  ballot: DemoBallot;
  /** Which invented night, from 0. */
  night: number;
  seats: DemoSeats | null;
}>;

const LOCK = raw(
  '<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><rect x="4" y="9" width="12" height="8" rx="2" fill="currentColor"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
);

/** "Rook, Sorrel and Fen". */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * What the polite live region says after one ranking tap, so a move is heard as well as seen (section 11.1):
 * "Thicket is now 2nd of 3." Empty when the tap changed nothing.
 */
export function demoEditSaid(before: DemoBallot, after: DemoBallot, cubeId: string): string {
  const name = DEMO_CUBES.find((cube) => cube.id === cubeId)?.name;
  if (name === undefined) return '';
  const was = before.ranking.indexOf(cubeId);
  const at = after.ranking.indexOf(cubeId);
  if (at >= 0 && at !== was) return `${name} is now ${ordinal(at + 1)} of ${after.ranking.length}.`;
  if (at < 0 && was >= 0) return `${name} is no longer ranked.`;
  const marked = after.avoid.includes(cubeId);
  if (marked !== before.avoid.includes(cubeId)) return marked ? `You are avoiding ${name}.` : `You are no longer avoiding ${name}.`;
  return '';
}

/** The ranking step: the real editor on the three invented Cubes, then the one main button. */
function rankPart(model: DemoModel): Safe {
  const none = model.ballot.ranking.length === 0;
  return html`<div class="dr-demo__step"><div class="dr-demo__lead"><p class="eyebrow">${L.night} ${model.night + 1} of ${DEMO_NIGHTS}</p><p class="dr-demo__facts">${L.facts}</p></div>${rankEditor(DEMO_CUBES, model.ballot, null, { actPrefix: DEMO_RANK_PREFIX, heading: L.myOrder })}<div class="dr-demo__go"><p class="dr-p-actions"><button type="button" class="button" data-act="${DEMO_ACT.seat}">${L.seat}</button></p><p class="dr-hint">${none ? L.noneRanked : L.seatHint}</p></div></div>`;
}

/** The other pods, one plain line each: "Pod 2 drafts Thicket: Okafor, Sorrel and Fen." */
function otherPods(seats: DemoSeats): Safe[] {
  return seats.pods
    .filter((pod) => pod.id !== seats.pod.id)
    .map((pod) => {
      const who = [...pod.state.players].sort((a, b) => a.seat - b.seat).map((player) => seats.names.players.get(player.id) ?? '');
      return html`<p class="dr-demo__other"><strong>${L.podWord} ${pod.table}</strong> drafts ${seats.names.cubes.get(pod.cubeId) ?? ''}: ${listed(who)}.</p>`;
    });
}

/**
 * The seat list of the visitor's pod. The visitor's name here is already "You", so the shared view leaves its "You"
 * chip off: with it the row would read "You You". The row keeps its highlight.
 */
function demoSeatList(seats: DemoSeats): Safe {
  return seatList(seats.pod, seats.names, seats.me, { youChip: false });
}

/** The seat step: the seat card with the table picture, the engine's reason, and the ways on from here. */
function seatsPart(model: DemoModel): Safe {
  const seats = model.seats;
  const actions = html`<p class="dr-p-actions"><button type="button" class="button button--ghost" data-act="${DEMO_ACT.change}">${L.change}</button></p><p class="dr-p-quiet"><button type="button" class="dr-quiet" data-act="${DEMO_ACT.deal}">${L.deal}</button></p>`;
  if (seats === null) return html`<div class="dr-demo__step"><p class="dr-demo__failed" tabindex="-1" data-demo-focus>${L.failed}</p>${actions}</div>`;
  const sides = seats.beside.before === seats.beside.after ? `${seats.beside.before} sits across from you.` : `${seats.beside.before} is on one side of you and ${seats.beside.after} on the other.`;
  return html`<div class="dr-demo__step dr-p-reveal"><section class="dr-demo__seat dr-p-seat" aria-label="${L.seatsHead}"><p class="eyebrow">${L.podWord} ${seats.pod.table}</p><h3 class="dr-p-seat__cube" tabindex="-1" data-demo-focus>${seats.cubeName}</h3><p class="dr-p-seat__num">${L.seatWord} ${seats.seat}</p><div class="dr-demo__table dr-pod-arrive">${podTable(seats.pod, seats.names, { me: seats.me, cubeName: seats.cubeName, size: 'card' })}</div><p class="dr-demo__sides">${sides}</p><div class="dr-p-why"><h4 class="dr-p-why__head">${LOCK}<span>${L.why}</span></h4><p>${seats.reason}</p><p class="dr-hint">${L.whyPrivate}</p></div><details class="dr-demo__list"><summary>${L.seats}</summary>${demoSeatList(seats)}</details>${otherPods(seats)}</section>${actions}</div>`;
}

/**
 * The demo's parts. `demo` is a frame that never changes, so a repaint never replaces the whole demo; `demo.rank`
 * and `demo.seats` are its two nested parts, and the one that is not on screen is null.
 */
export function renderDemo(model: DemoModel): Parts {
  return {
    demo: html`<div class="dr-demo"><div data-part="demo.rank"></div><div data-part="demo.seats"></div></div>`,
    'demo.rank': model.step === 'rank' ? rankPart(model) : null,
    'demo.seats': model.step === 'seats' ? seatsPart(model) : null,
  };
}
