// The big screen's views, as named parts of Safe markup: the start view, the door and the Cubes on offer, a panel
// per pod, and the standings at the end. Public data and the door only: never a ranking, an avoid mark, a seat
// reason, a vote total or a host note. The one host field read is `host.door`, through `screenDoor`. Nobody is
// "You" on a room screen, so every shared view is drawn with no viewer. Every string goes through the `html`
// template; no view writes a `style` or an `on...` attribute. Classes start with `.dr-s-` (screen.css).
// Spec: docs/drafts/PAGES.md sections 5.3, 5.4, 5.6, 5.8 and 10.1.
import type { PublicCube } from '../../cube-library.ts';
import type { PodView, PublicView } from '../shared.ts';
import type { Names, StandingRow } from '../types.ts';
import { SCREEN_ACT } from './acts.ts';
import { DRAFTS_APP, SCREEN } from './app.ts';
import { clockNow } from './clock.ts';
import { html } from './html.ts';
import type { Safe } from './html.ts';
import type { ScreenModel } from './model.ts';
import { qrSvg } from './qr.ts';
import { clockFace, cubeCard, lateJoiners, pairings, podTable, qrCard, seatList, standingsTable } from './render-pod.ts';
import { shortAddress } from './route.ts';
import { freshText, podFinal, screenDoor, screenPage, screenPanels, screenScene, screenTurn } from './screen-model.ts';
import type { ScreenDoorView, ScreenPanel, ScreenScene } from './screen-model.ts';
import { namesOf } from './select.ts';

/** Every word the big screen shows. */
export const SCREEN_LABEL = {
  start: 'Start',
  startHint: 'One tap turns on the chime, keeps the screen on and fills the screen.',
  startHead: 'Put a draft on this screen',
  startLead: 'Type the door code from a host.',
  startMore: 'A host can also send this screen its own link from the Door tab of the host page. That link shows a QR code people join with in one scan.',
  codeLabel: 'Door code',
  codeHint: '5 letters and numbers.',
  go: 'Open',
  looking: 'Looking',
  opening: 'Finding the draft.',
  troubleTitle: DRAFTS_APP.name,
  gone: 'This draft is not here any more. Practice drafts and drafts that never started are cleared away.',
  notSetUp: 'Drafts are not set up on this site yet.',
  preview: 'This preview address cannot use drafts.',
  unavailable: 'Drafts are not working right now. Trying again.',
  resting: 'Drafts are resting. What you see may be old.',
  offline: 'This screen is offline. What you see may be old.',
  reconnecting: 'Reconnecting. What you see may be old.',
  practice: 'Practice',
  joinHead: 'Join the draft',
  qrLabel: 'QR code to join this draft',
  qrCaption: 'Scan to join',
  qrCaptionCode: 'Scan, then type this code',
  noQr: 'Type the code at the address below.',
  stepScan: 'Scan the code with your phone camera.',
  stepName: 'Pick a name.',
  stepRank: 'Rank the Cubes.',
  stepType: 'Type the door code',
  stepNameRank: 'Pick a name and rank the Cubes.',
  noCamera: 'No camera? Go to',
  andType: 'and type',
  orGoTo: 'Or go to',
  doorShut: 'Door shut',
  doorShutMore: 'Ask a host to add you.',
  doorChanged: 'The host has a new code. Open the new screen link.',
  doorChangedMore: 'Or type the new code here.',
  askCode: 'Ask a host for the code.',
  askCodeMore: 'With the code, this screen shows how to join.',
  cubes: 'Cubes on offer',
  oneCube: 'Tonight we draft',
  noCubes: 'No Cubes yet.',
  nobody: 'Nobody is in yet.',
  seats: 'Find your seat',
  finalStandings: 'Final standings',
  standings: 'Standings so far',
  eventStandings: 'Event standings',
  eventSoFar: 'Event standings so far',
  betweenPods: 'Every pod so far is finished. The door is open for the next draft.',
  closed: 'This draft is closed. Results stay here.',
  frozen: 'Final record. This draft is closed and results stay here.',
  allDone: 'Every pod is finished.',
  soundOn: 'Chime at time: on',
  soundOff: 'Chime at time: off',
  forget: 'Use another draft',
  hold: 'Hold this page',
  held: 'Page held. Turn pages again',
  later: 'Not now',
  startQuiet: 'Start sound and full screen',
} as const;

const L = SCREEN_LABEL;

type Cx = { model: ScreenModel; view: PublicView; names: Names; scene: ScreenScene; door: ScreenDoorView };

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const libraryOf = (model: ScreenModel, cube: PublicView['cubes'][number]): PublicCube | null =>
  cube.libraryId === null || model.library === null ? null : (model.library.get(cube.libraryId) ?? null);

// ---------- the frame ----------

function topPart(model: ScreenModel, scene: ScreenScene): Safe | null {
  if (scene === 'start') return null;
  const view = model.snapshot;
  if (view === null) return html`<h2 class="dr-title">${scene === 'trouble' ? L.troubleTitle : L.opening}</h2>`;
  return html`<h2 class="dr-title">${view.draft.title}</h2>${view.draft.practice ? html`<span class="dr-chip dr-chip--practice">${L.practice}</span>` : null}`;
}

/** The connection line of the banner, or null on a good line and on the start view. The controller says it aloud once. */
export function bannerWords(model: ScreenModel): string | null {
  if (model.slug === null) return null;
  return model.net.conn === 'resting' ? L.resting : model.net.conn === 'offline' ? L.offline : model.net.conn === 'reconnecting' ? L.reconnecting : null;
}

/** The door state in words for a screen reader, or null for an open door, no door and a draft that is over. */
export function doorWords(state: ScreenDoorView['state']): string | null {
  return state === 'shut' ? `${L.doorShut}. ${L.doorShutMore}` : state === 'changed' ? L.doorChanged : null;
}

function bannerPart(model: ScreenModel, scene: ScreenScene): Safe | null {
  if (scene === 'start') return null;
  const words = bannerWords(model);
  return words === null ? null : html`<div class="dr-s-banner"><p class="dr-s-banner__line">${words}</p></div>`;
}

// ---------- the nested parts ----------

/** The door code box. It reads the UI state only, so a poll never replaces the field under a typing hand. */
function codePart(model: ScreenModel): Safe {
  const error = model.ui.fieldError;
  return html`<div class="dr-field dr-s-code"><label class="dr-label" for="dr-s-code">${L.codeLabel}</label><div class="dr-s-code__row"><input id="dr-s-code" class="dr-input dr-input--code" type="text" data-field="code" value="${model.ui.code}" maxlength="12" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="${error === null ? 'dr-s-code-hint' : 'dr-s-code-hint dr-s-code-error'}"${error === null ? null : html` aria-invalid="true"`} /><button type="button" class="button" data-act="${SCREEN_ACT.go}"${model.ui.busy ? html` data-working="" aria-disabled="true"` : null}>${model.ui.busy ? L.looking : L.go}</button></div><p class="dr-hint" id="dr-s-code-hint">${L.codeHint}</p>${error === null ? null : html`<p class="dr-error" id="dr-s-code-error">${error}</p>`}</div>`;
}

/** The last QR drawn. The screen draws again every few seconds and the link rarely changes, so one is kept. */
let keptQr: { link: string; svg: Safe | null } | null = null;

/** The QR for a link, or null for a link too long to draw. */
function qrOf(link: string): Safe | null {
  if (keptQr !== null && keptQr.link === link) return keptQr.svg;
  let svg: Safe | null = null;
  try {
    svg = qrSvg(link, { label: L.qrLabel });
  } catch {
    svg = null;
  }
  keptQr = { link, svg };
  return svg;
}

/** The door card: the QR with the code, the address and the steps; or "Door shut"; or the new-code line. */
function doorPart(cx: Cx): Safe | null {
  const { door, model, scene } = cx;
  if (door.state === 'none' || door.state === 'over') return null;
  if (door.state === 'shut') return html`<div class="dr-s-doorcard dr-s-doorcard--words"><p class="dr-s-doorcard__big">${L.doorShut}</p><p class="dr-s-doorcard__more">${L.doorShutMore}</p></div>`;
  if (door.state === 'changed') return html`<div class="dr-s-doorcard dr-s-doorcard--words"><p class="dr-s-doorcard__big">${L.doorChanged}</p></div>`;
  const address = shortAddress(model.origin);
  const svg = qrOf(door.link);
  const picture =
    svg === null
      ? html`<div class="dr-s-doorcard__noqr"><p class="dr-code">${door.code}</p><p>${L.noQr}</p></div>`
      : qrCard(svg, { code: door.code, caption: door.oneScan ? L.qrCaption : L.qrCaptionCode });
  const steps =
    scene !== 'lobby'
      ? null
      : door.oneScan
        ? html`<ol class="dr-s-steps"><li>${L.stepScan}</li><li>${L.stepName}</li><li>${L.stepRank}</li></ol>`
        : html`<ol class="dr-s-steps"><li>${L.stepScan}</li><li>${L.stepType} <strong class="dr-s-steps__code">${door.code}</strong>.</li><li>${L.stepNameRank}</li></ol>`;
  const typed = html`<p class="dr-s-doorcard__addr">${door.oneScan ? L.noCamera : L.orGoTo} <strong>${address}</strong> ${L.andType} <strong class="dr-s-steps__code">${door.code}</strong>.</p>`;
  return html`<div class="dr-s-doorcard">${scene === 'lobby' ? html`<h2 class="dr-s-h">${L.joinHead}</h2>` : null}${picture}${steps}${typed}</div>`;
}

function freshPart(model: ScreenModel): Safe | null {
  if (model.slug === null) return null;
  return html`<p class="dr-s-fresh__line">${freshText(model.net.lastGoodAt, model.nowMs - model.offsetMs)}</p>`;
}

// ---------- pieces of the main part ----------

/** Where the door goes in a scene: the card's holder, and the code box when this screen holds no working door. */
function doorBlock(cx: Cx, place: 'big' | 'corner'): Safe | null {
  const state = cx.door.state;
  if (state === 'over') return null;
  const holder = state === 'none' ? null : html`<div class="dr-s-door" data-part="screen.door"></div>`;
  const ask =
    state === 'none'
      ? html`<div class="dr-s-ask"><p class="dr-s-ask__lead">${L.askCode}</p><p class="dr-hint">${L.askCodeMore}</p><div data-part="screen.code"></div></div>`
      : state === 'changed'
        ? html`<div class="dr-s-ask"><p class="dr-hint">${L.doorChangedMore}</p><div data-part="screen.code"></div></div>`
        : null;
  return html`<aside class="dr-s-doorwrap dr-s-doorwrap--${place} dr-s-doorwrap--${state}">${holder}${ask}</aside>`;
}

function startOver(model: ScreenModel): Safe | null {
  if (model.ui.started || model.ui.later) return null;
  return html`<div class="dr-s-go"><button type="button" class="button dr-s-go__btn" data-act="${SCREEN_ACT.start}">${L.start}</button><p class="dr-s-go__hint">${L.startHint}</p><button type="button" class="dr-quiet dr-s-go__later" data-act="${SCREEN_ACT.later}">${L.later}</button></div>`;
}

/**
 * The quiet row at the foot: how fresh the view is, the hold switch while pages turn, a quiet Start after "Not now",
 * the chime switch and the way to another draft.
 */
function tools(model: ScreenModel, pages: number): Safe {
  const held = model.ui.hold !== null;
  const hold = pages > 1 || held ? html`<button type="button" class="dr-quiet dr-s-tool" data-act="${SCREEN_ACT.hold}" aria-pressed="${held ? 'true' : 'false'}">${held ? L.held : L.hold}</button>` : null;
  const startQuiet = !model.ui.started && model.ui.later ? html`<button type="button" class="dr-quiet dr-s-tool" data-act="${SCREEN_ACT.start}">${L.startQuiet}</button>` : null;
  return html`<div class="dr-s-tools"><div class="dr-s-fresh" data-part="screen.fresh"></div>${hold}${startQuiet}${SCREEN.chime ? html`<button type="button" class="dr-quiet dr-s-tool" data-act="${SCREEN_ACT.sound}">${model.ui.sound ? L.soundOn : L.soundOff}</button>` : null}<button type="button" class="dr-quiet dr-s-tool" data-act="${SCREEN_ACT.forget}">${L.forget}</button></div>`;
}

const podTitle = (cx: Cx, pod: PodView): Safe => html`<h2 class="dr-s-panel__title">Pod ${pod.table} <span class="dr-s-panel__cube">${cx.names.cubes.get(pod.cubeId) ?? ''}</span></h2>`;

function panel(cx: Cx, item: ScreenPanel, roomy: boolean): Safe {
  const { pod } = item;
  const now = clockNow(pod.timer, 0, cx.model.nowMs);
  const cubeName = cx.names.cubes.get(pod.cubeId) ?? '';
  const picture = podTable(pod, cx.names, { me: null, cubeName, size: 'screen' });
  if (item.kind === 'standings') {
    // Only a finished pod's table is final: a draft closed in the middle of a round shows where the pod stood.
    const final = podFinal(pod);
    return html`<section class="dr-s-panel dr-s-panel--standings">${podTitle(cx, pod)}${standingsTable(pod.standings.rows, cx.names, { me: null, final, caption: `Pod ${pod.table}, ${(final ? L.finalStandings : L.standings).toLowerCase()}`, late: lateJoiners([pod]) })}</section>`;
  }
  if (item.kind === 'seats') {
    return html`<section class="dr-s-panel dr-s-panel--seats">${podTitle(cx, pod)}<p class="dr-s-panel__sub">${L.seats}</p><div class="dr-s-panel__body"><div class="dr-s-panel__pic">${picture}</div><div class="dr-s-panel__list">${now.state === 'idle' ? null : clockFace(pod, now, 'screen')}${seatList(pod, cx.names, null)}</div></div></section>`;
  }
  const round = pod.state.rounds.find((entry) => entry.number === item.round) ?? null;
  return html`<section class="dr-s-panel dr-s-panel--round">${podTitle(cx, pod)}<div class="dr-s-panel__body"><div class="dr-s-panel__clock">${clockFace(pod, now, 'screen')}</div>${roomy ? html`<div class="dr-s-panel__pic">${picture}</div>` : null}<div class="dr-s-panel__list">${round === null ? null : pairings(pod, round, cx.names, { me: null, host: false })}</div></div></section>`;
}

/** A long list in two tables side by side, so a room screen that cannot scroll still shows every place. */
function standingsBlocks(rows: readonly StandingRow[], cx: Cx, caption: string): Safe {
  const late = lateJoiners(cx.view.pods);
  const final = cx.view.standingsFinal;
  if (rows.length <= 14) return standingsTable(rows, cx.names, { me: null, final, caption, late });
  const half = Math.ceil(rows.length / 2);
  const part = (slice: readonly StandingRow[]): Safe =>
    standingsTable(slice, cx.names, { me: null, final, caption: `${caption}, places ${slice[0].place} to ${slice[slice.length - 1].place}`, late });
  return html`<div class="dr-s-split">${part(rows.slice(0, half))}${part(rows.slice(half))}</div>`;
}

function grid(cx: Cx, shown: readonly ScreenPanel[]): Safe {
  const roomy = shown.length <= 2;
  return html`<div class="dr-s-pods dr-s-pods--n${shown.length}">${shown.map((item) => panel(cx, item, roomy))}</div>`;
}

const pageLine = (page: number, pages: number): Safe | null => (pages <= 1 ? null : html`<p class="dr-s-pages">Page ${page + 1} of ${pages}</p>`);

// ---------- the scenes ----------

function startMain(): Safe {
  return html`<section class="card dr-narrow dr-stack dr-s-startview"><h2 class="dr-s-h">${L.startHead}</h2><p class="dr-s-lead">${L.startLead}</p><div data-part="screen.code"></div><p class="dr-hint">${L.startMore}</p></section>`;
}

function troubleMain(model: ScreenModel): Safe {
  const why = model.trouble;
  const words = why === 'gone' ? L.gone : why === 'not-set-up' ? L.notSetUp : why === 'preview' ? L.preview : L.unavailable;
  return html`<section class="card dr-narrow dr-stack dr-s-trouble"><p class="dr-s-lead">${words}</p><p><button type="button" class="button button--ghost" data-act="${SCREEN_ACT.forget}">${L.forget}</button></p></section>`;
}

function lobbyMain(cx: Cx): Safe {
  const { view, model } = cx;
  const cubes =
    view.cubes.length === 0
      ? html`<p class="dr-s-lead">${L.noCubes}</p>`
      : html`<ul class="dr-s-cubes dr-s-cubes--n${Math.min(view.cubes.length, 9)}" role="list">${view.cubes.map((cube) => html`<li>${cubeCard(cube, libraryOf(model, cube), { art: true, link: false })}</li>`)}</ul>`;
  const players = view.players.length;
  const inLine = players === 0 ? L.nobody : `${count(players, 'player is', 'players are')} in.`;
  // Back in the lobby between flights: the earlier pods are done, and the room is told so.
  const between = view.pods.length > 0 ? html`<p class="dr-s-lead dr-s-lobby__between">${L.betweenPods}</p>` : null;
  return html`<div class="dr-s-lobby">${between}${doorBlock(cx, 'big')}<section class="dr-s-offer"><h2 class="dr-s-h">${view.cubes.length === 1 ? L.oneCube : L.cubes}</h2>${cubes}<p class="dr-s-count">${inLine}</p></section></div>`;
}

/** The time the pages turn by: now, or the time of the "Hold this page" tap. */
const turnTime = (model: ScreenModel): number => model.ui.hold ?? model.nowMs;

function podsMain(cx: Cx): Safe {
  const { shown, page, pages } = screenPage(screenPanels(cx.view, cx.model.pinned), turnTime(cx.model));
  return html`<div class="dr-s-play">${grid(cx, shown)}${pageLine(page, pages)}${doorBlock(cx, 'corner')}</div>`;
}

/** How many pages the final scene turns through: the event standings first, then the pods in pages. */
function finalPages(cx: Cx): { event: StandingRow[] | null; panels: ScreenPanel[]; pages: number } {
  const { view, model } = cx;
  const pinned = model.pinned !== null && view.pods.some((pod) => pod.id === model.pinned);
  const event = !pinned && view.standings !== null && view.standings.length > 0 ? view.standings : null;
  // Every pod reads as its standings here: a draft closed in the middle of a round still shows where each pod stood.
  const panels: ScreenPanel[] = screenPanels(view, model.pinned).map((item) => ({ pod: item.pod, kind: 'standings', round: null }));
  const podPages = Math.max(1, Math.ceil(panels.length / SCREEN.podsPerPage));
  return { event, panels, pages: podPages + (event === null ? 0 : 1) };
}

/** The pages a scene turns through; 1 when nothing turns. */
function pagesOf(cx: Cx): number {
  if (cx.scene === 'pods') return screenPage(screenPanels(cx.view, cx.model.pinned), 0).pages;
  return cx.scene === 'final' ? finalPages(cx).pages : 1;
}

function finalMain(cx: Cx): Safe {
  const { view, model } = cx;
  const status = view.draft.status;
  const lead = status === 'closed' ? L.closed : status === 'frozen' ? L.frozen : L.allDone;
  const per = SCREEN.podsPerPage;
  // The event standings take a page of their own, first, and the pods' pages follow in turn.
  const { event, panels, pages } = finalPages(cx);
  const turn = pages <= 1 ? 0 : screenTurn(model.nowMs, model.ui.hold) % pages;
  const eventHead = view.standingsFinal ? L.eventStandings : L.eventSoFar;
  const body =
    event !== null && turn === 0
      ? html`<section class="dr-s-panel dr-s-panel--event"><h2 class="dr-s-panel__title">${eventHead}</h2>${standingsBlocks(event, cx, eventHead)}</section>`
      : panels.length === 0
        ? null
        : grid(cx, panels.slice((turn - (event === null ? 0 : 1)) * per, (turn - (event === null ? 0 : 1)) * per + per));
  return html`<div class="dr-s-play dr-s-play--final"><p class="dr-s-lead dr-s-final__lead">${lead}</p>${body}${pageLine(turn, pages)}${doorBlock(cx, 'corner')}</div>`;
}

// ---------- the render ----------

/** Parts: `top`, `banner`, `main`, `status`, `sheet`, `screen.door`, `screen.code` and `screen.fresh`. */
export function renderScreen(model: ScreenModel): Readonly<Record<string, Safe | null>> {
  const scene = screenScene(model);
  const view = model.snapshot;
  const cx: Cx | null = view === null ? null : { model, view, names: namesOf(view), scene, door: screenDoor(model) };

  let body: Safe;
  if (scene === 'start') body = startMain();
  else if (scene === 'trouble') body = troubleMain(model);
  else if (cx === null || scene === 'opening') body = html`<p class="dr-s-lead dr-s-opening">${L.opening}</p>`;
  else if (scene === 'lobby') body = lobbyMain(cx);
  else if (scene === 'pods') body = podsMain(cx);
  else body = finalMain(cx);

  // The start view and a draft that cannot be shown stand alone: no Start tap to ask for, nothing to keep fresh.
  const bare = scene === 'start' || scene === 'trouble';
  const main = html`<div class="dr-s dr-s--${scene}">${bare ? null : startOver(model)}${body}${bare ? null : tools(model, cx === null ? 1 : pagesOf(cx))}</div>`;
  const drawsDoor = cx !== null && (scene === 'lobby' || scene === 'pods' || scene === 'final');
  const holdsCode = scene === 'start' || (drawsDoor && cx !== null && (cx.door.state === 'none' || cx.door.state === 'changed'));

  return {
    top: topPart(model, scene),
    banner: bannerPart(model, scene),
    main,
    status: null,
    sheet: null,
    'screen.door': drawsDoor && cx !== null ? doorPart(cx) : null,
    'screen.code': holdsCode ? codePart(model) : null,
    'screen.fresh': bare ? null : freshPart(model),
  };
}
