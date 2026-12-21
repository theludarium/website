// Every host view of the Cube drafts console (lane F), and its own labels. Pure: one model in, named parts of
// escaped HTML out. The outer slots are `top`, `banner`, `strip`, `main`, `side`, `status`, `nav` and `sheet`. Four
// nested parts sit in holders that `main` places: `door.qr` and `seats.plan` (polled data), and `door.add` and
// `seats.add` (one field each, drawn from UI state only, so a poll never replaces a field someone is typing in).
// M2 adds four more, all drawn from UI state only: `sheet.form` (the fields of the rename, co-host and settings
// sheets, in a holder the sheet places), `lost.rescue` and `lost.key` (the take-over form on a lost screen) and
// `lost.take` (the door code box of "Take over a draft"). The M2 views live in render-host-plan.ts,
// render-host-fixes.ts, render-host-links.ts and render-host-log.ts; this file only places them.
// The Now card and the attention list are drawn twice: in `side`, which a laptop keeps in view beside every tab,
// and at the top of the Now tab, which a phone shows; the stylesheet shows one of the two.
// Every string goes through the `html` template. No view writes a `style` or an `on...` attribute, and nothing
// here reads a clock: `model.nowMs` is server time as the page knows it.
// Spec: docs/drafts/PAGES.md sections 4, 5, 9, 14 and 15.
import type { PublicCube } from '../../cube-library.ts';
import { MAX_ROUNDS } from '../pod-read.ts';
import { DRAFT_LIMITS, DRAFT_MESSAGES, DRAFTS_ENGINE_VERSION } from '../shared.ts';
import type { HostFlightView, HostView, PodView, PublicView, Snapshot } from '../shared.ts';
import type { CubeId, Match, MatchResult, Names, PlayerId, ReasonFacts, SeatedTable, SeatRow, StagingTotals } from '../types.ts';
import { cleanHandle, cleanText } from '../validate.ts';
import { noteText, reasonText, summaryText } from '../words.ts';
import { HOST_ACT, SCORE_KEYS } from './acts.ts';
import type { HostAct } from './acts.ts';
import { PAGES } from './app.ts';
import { previewPod } from './host-engine.ts';
import { attention, closeBlockers, dayTimeText, hostNow, podNow } from './host-now.ts';
import type { AttentionItem, NowAct, NowCard, PodNow } from './host-now.ts';
import { hostMessageFor, listText } from './host-text.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import type { HostModel, HostSheet, Pending } from './model.ts';
import { fixConfirm, fixForm, fixSheet, fixTools, renameItem, seatRowTools } from './render-host-fixes.ts';
import { linksConfirm, linksForm, linksSection, linksSheet, rescueCard, rescueFormPart, rescueKeyPart, settingsSection, takeOverCard, takeOverPart } from './render-host-links.ts';
import { activitySection, fixWindowCard } from './render-host-log.ts';
import { doorRoomButtons, roomSection, screenLinkSheet } from './render-host-room.ts';
import { printView } from './render-print.ts';
import { fireSheetExtras, placeMenuItems, planConfirm, planOpenExtras, planReviewPart, planSheet } from './render-host-plan.ts';
import { ALERT_ICON, actButton, argAttrs, button, closeButton, count, cubeName, note, openFlight, playerName, qrPicture, sheetHead, warn } from './render-host-kit.ts';
import type { HostCx } from './render-host-kit.ts';
import type { Parts } from './render-player.ts';
import { clockFace, cubeDetail, cubeThumb, ownerLine, pairings, podTable, qrCard, rankEditor, scorePad, seatList, standingsTable } from './render-pod.ts';
import { joinLink, routeHash } from './route.ts';
import { fixWindowEnds, myMatch, namesOf, waitingPlayers } from './select.ts';
import { resultText, timeText } from './text.ts';

export type { Parts };
export { qrPicture };

/** The host console's own labels. */
export const HOST_LABEL = {
  forgetHead: 'Forget this host link on this device?',
  forgetBody: 'This does not turn the link off. Anyone who has it can still run the draft, and this device will need the link again.',
  forgetYes: 'Forget it',
  opening: 'Opening the draft',
  mainHost: 'Main host',
  coHost: 'Co-host',
  practice: 'Practice',
  live: 'Live',
  closed: 'Closed',
  frozen: 'Frozen',
  tabNow: 'Now',
  tabDoor: 'Door',
  tabPlayers: 'Players',
  tabSeats: 'Seats',
  tabPods: 'Pods',
  tabMore: 'More',
  now: 'Now',
  attention: 'Needs a look',
  allClear: 'Nothing else needs you right now.',
  see: 'See it',
  resting: 'The site is resting. This page will try again in a minute.',
  offline: 'This device is offline. Changes wait until it is back.',
  reconnecting: 'Reconnecting. What you see may be a little old.',
  closedBanner: 'This draft is closed. Results can still be fixed for a while.',
  closedUntil: 'This draft is closed. Results can still be fixed until',
  frozenBanner: 'This draft is frozen. It is a record now.',
  notLasting: 'This browser cannot save your host link. Keep the link somewhere safe.',
  sending: 'Sending',
  notSent: 'Not sent yet',
  tryingAgain: 'Not sent yet. Trying again.',
  sendNow: 'Send now',
  discard: 'Drop it',
  playingAs: 'You are playing as',
  playerPage: 'Open your player page',
  playerView: 'Open the player view',
  deadHead: 'This host link no longer works.',
  deadBody: 'A host may have turned it off, or it was never a link for this draft. If you have another host link for it, paste it below.',
  frozenHead: 'Host links stop when the fix window ends.',
  frozenBody: 'This draft is a record now. Anyone with its address can read it.',
  noLinkHead: 'This device has no host link for this draft.',
  noLinkBody: 'Open your saved host link on this device and the console comes back. If you have the link as text, paste it below.',
  noDraftHead: 'Open your host link to run a draft.',
  noDraftBody: 'The link you saved when you started the draft brings the console back. If you have it as text, paste it below.',
  pasteLabel: 'Paste your host link',
  pasteHint: 'The whole link, as you saved it. It stays on this device.',
  pasteOpen: 'Open',
  linksHead: 'Your host links on this device',
  linkUntitled: 'Draft',
  linkOpen: 'Open the console',
  home: 'Go to the drafts home page',
  startDraft: 'Start a new draft',
  forgetLink: 'Forget this host link',
  doorHead: 'The door',
  doorOpen: 'The door is open',
  doorShut: 'The door is shut',
  doorGone: 'The door is shut for good. Nobody can join a closed draft.',
  doorNoQr: 'The QR code cannot be drawn here. The typed code still works.',
  scan: 'Show to scan',
  copyJoin: 'Copy the join link',
  shareJoin: 'Share',
  shut: 'Shut the door',
  open: 'Open the door',
  newCode: 'New code',
  pausedLine: 'Typed codes are paused for the rest of the hour. The QR code still works.',
  addLabel: 'Add a player by name',
  addHint: 'For someone with no phone. You can rank for them and enter their results.',
  add: 'Add',
  tapToLeave: 'Tap to leave',
  scanHead: 'Scan to join',
  roster: 'Players',
  nobody: 'Nobody is here yet. Show the door.',
  ranked: 'Ranked',
  notRanked: 'Not ranked',
  rankedByHost: 'Ranked by a host',
  phone: 'Phone',
  noPhone: 'No phone',
  needsConfirming: 'Needs confirming',
  locked: 'Locked',
  noSeat: 'No seat yet',
  mark: 'Mark to remove',
  unmark: 'Marked to remove',
  notRankedYet: 'Not ranked yet:',
  showGroup: 'Which players to list',
  showAll: 'Everyone',
  showUnranked: 'Not ranked',
  allRanked: 'Everyone here has ranked.',
  phones: 'Phones',
  noPhones: 'No phone holds this name. Enter their results from Pods.',
  confirmPhone: 'Confirm this phone',
  removePhone: 'Remove this phone',
  lock: 'Lock this name',
  unlock: 'Unlock this name',
  lockHint: 'A locked name cannot be picked up on a new phone.',
  enterRanking: 'Enter a ranking',
  changeRanking: 'Change the ranking',
  seatLate: 'Seat at a pod',
  noPhoneHelp: 'No phone? Enter their results from Pods.',
  saveRanking: 'Save ranking',
  clearRanking: 'Clear ranking',
  cancel: 'Cancel',
  close: 'Close',
  previewHead: 'If you seat everyone now',
  previewWait: 'Seating needs at least 2 players.',
  previewWorking: 'Working out the seats.',
  seatEveryone: 'Seat everyone',
  startAnyway: 'Start anyway',
  backToOpen: 'Back to open',
  planHead: 'A seat plan is stored',
  planStale: 'Players or rankings changed since this plan was made.',
  planOld: 'This seat plan was made by another version of the drafts tool. Go back to open, then seat everyone from the preview.',
  planReload: 'This page is out of date. Reload it, then seat everyone again.',
  podsLabel: 'Pods',
  podsAuto: 'Auto',
  podsHint: 'Auto makes one pod up to 11 players, then pods of about 8, one Cube a pod.',
  cubesHead: 'Cubes on offer',
  removeCube: 'Remove',
  addCubeLabel: 'Add a Cube',
  addCubeHint: 'Type a name to add it, or pick a match from the Cube Library.',
  addByName: 'Add by name',
  fromLibrary: 'From the Cube Library',
  cannotUndo: 'Players see their seats at once. This cannot be undone.',
  sinceYouLooked: 'Since you looked:',
  shutFirst: 'Shut the door first',
  rankingsMoving: 'Rankings are still changing. Tell the room rankings are locking, then tap again.',
  seatsOutHead: 'How the seats came out',
  noPods: 'No pods ran in this draft.',
  matchGone: 'That match is no longer here.',
  removeLimit: 'Up to 20 players can be removed at once. Unmark a few.',
  podChips: 'Pick a pod',
  finished: 'Finished',
  seated: 'Drafting',
  playing: 'Playing',
  drafting: 'drafting',
  startClock: 'Start clock',
  startDraftClock: 'Start the draft clock',
  pause: 'Pause',
  resume: 'Resume',
  plus1: '+1 min',
  plus5: '+5 min',
  minus1: '-1 min',
  resetClock: 'Reset clock',
  startToo: 'Start the clock too',
  on: 'On',
  off: 'Off',
  roundsToPlay: 'Rounds to play',
  fewer: 'One round fewer',
  more: 'One round more',
  earlier: 'Earlier rounds',
  seatsHead: 'Seats',
  drop: 'Drop',
  bringBack: 'Bring back',
  standings: 'Standings',
  fix: 'Fix',
  finishPod: 'Finish pod',
  reopenPod: 'Reopen pod',
  reopenToChange: 'Reopen pod to change a result',
  playRound: 'Play this round for me',
  playRoundSkip: 'Play it, but leave matches with a phone',
  playRoundHint: 'The second choice leaves your own match, and any match a player with a phone sits in, for them to send.',
  lateHead: 'Waiting for a seat',
  lateWarn: 'Rounds already paired count as losses for a late player.',
  tooMany: 'More players than the pods can take? Seat them late, or start a second draft.',
  byHost: 'This will read "Entered by a host".',
  ownMatch: 'This is your own match. It will read "Entered by a host".',
  clearResult: 'Clear this result',
  somethingElse: 'Something else',
  settleHead: 'Which score stands?',
  noGames: 'No games',
  oneGame: 'One game',
  wonAsk: 'Did they win a game in this match?',
  draftClockHead: 'How long to draft and build?',
  closeHead: 'Close the draft?',
  closeDoes: 'The door shuts for good. Rankings and seat reasons are cleared. Pods and results stay, and hosts can fix results for 7 days.',
  closeOpenHead: 'Still open:',
  closePlayers: 'Once the draft is closed, players can no longer send results.',
  closeMoved: 'A result came in while you were deciding. Here is the latest.',
  closeYes: 'Close the draft',
  closeAnyway: 'Close anyway',
  keepOpen: 'Keep it open',
  closeDraft: 'Close the draft',
  cannotClose: 'This link cannot close the draft.',
  linkHead: 'Your host link',
  linkWarn: 'Anyone who has this link can run the draft. Open it on a second device before the night, so a dead phone does not stop you.',
  linkNone: 'This device does not hold the link.',
  copyLink: 'Copy the link',
  shareLink: 'Share',
  showLink: 'Show my host link',
  forgetHere: 'Forget this host link on this device',
  forgetHint: 'Forgetting does not turn the link off.',
  wake: 'Keep the screen on',
  practiceHead: 'Practice tools',
  practiceHint: 'Rehearse a whole night alone. Practice drafts are never counted.',
  practiceFill: 'Fill with 7 test players',
  heldHead: 'Not sent yet',
  stillGoing: 'Still trying. You can send it now or drop it.',
  sure: 'Are you sure?',
  yes: 'Yes',
  overview: 'The room',
  waitingQr: 'Scan to join',
} as const;

const L = HOST_LABEL;

type Tab = HostModel['ui']['tab'];

type Cx = HostCx;

// ---------- small tools ----------

const ICON = {
  now: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M10 5.8V10l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'),
  door: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 17V3.5h10V17M3 17h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12.2" cy="10.4" r="1" fill="currentColor"/></svg>'),
  players: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="7.2" cy="7" r="2.8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M2.2 16.5c.6-3 2.6-4.5 5-4.5s4.4 1.5 5 4.5M13.2 4.5a2.7 2.7 0 0 1 0 5.2M14.8 12.3c1.6.5 2.6 1.9 3 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'),
  seats: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><polygon points="16.5,10 13.3,15.6 6.8,15.6 3.5,10 6.8,4.4 13.3,4.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="10" cy="10" r="2.4" fill="currentColor"/></svg>'),
  more: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="4.5" cy="10" r="1.7" fill="currentColor"/><circle cx="10" cy="10" r="1.7" fill="currentColor"/><circle cx="15.5" cy="10" r="1.7" fill="currentColor"/></svg>'),
  alert: ALERT_ICON,
  check: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
} as const;

const parse = (iso: string | null | undefined): number => (typeof iso === 'string' ? Date.parse(iso) : Number.NaN);

/** The address a person types, without the scheme: 'theludarium.com/cube-commonwealth/drafts/'. */
function shortAddress(origin: string): string {
  return `${origin.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '')}${PAGES.home}`;
}

function libraryOf(cx: Cx, cubeId: CubeId): PublicCube | null {
  const cube = cx.snap.cubes.find((item) => item.id === cubeId);
  if (cube === undefined || cube.libraryId === null || cx.model.library === null) return null;
  return cx.model.library.get(cube.libraryId) ?? null;
}

const podDone = (pod: PodView): boolean => pod.state.finished || pod.status === 'finished';

function shownPod(cx: Cx): PodNow | null {
  const picked = cx.pods.find((now) => now.pod.id === cx.model.ui.podId);
  if (picked !== undefined) return picked;
  const ready = cx.pods.find((now) => now.stage === 'pair' || now.stage === 'finish' || now.stage === 'seated' || now.stage === 'time' || now.stage === 'blocked');
  return ready ?? cx.pods.find((now) => now.stage !== 'finished') ?? cx.pods[0] ?? null;
}

// ---------- the frame: top, banner, strip, status, nav ----------

function topPart(model: HostModel): Safe | null {
  const snap = model.snapshot;
  // With no draft to open (no link in the address), the bar keeps the app's own name.
  if (snap === null) return model.ui.linkState === 'live' ? html`<h2 class="dr-title">${L.opening}</h2>` : null;
  const status = snap.draft.status;
  const chip = status === 'live' ? html`<span class="dr-chip dr-chip--live">${L.live}</span>` : html`<span class="dr-chip dr-chip--closed">${status === 'closed' ? L.closed : L.frozen}</span>`;
  const role = snap.host === null ? null : html`<span class="dr-chip">${snap.host.role === 'host' ? L.mainHost : L.coHost}</span>`;
  // The chips are one group, so on a narrow phone they drop to a second line together and the title keeps the first.
  return html`<h2 class="dr-title">${snap.draft.title}</h2><span class="dr-h-topchips">${chip}${role}${snap.draft.practice ? html`<span class="dr-chip dr-chip--practice">${L.practice}</span>` : null}</span>`;
}

function bannerPart(model: HostModel): Safe | null {
  const lines: Safe[] = [];
  if (model.net.conn === 'resting') lines.push(html`<p class="dr-h-banner__line">${L.resting}</p>`);
  if (model.net.conn === 'offline') lines.push(html`<p class="dr-h-banner__line">${L.offline}</p>`);
  if (model.net.conn === 'reconnecting') lines.push(html`<p class="dr-h-banner__line">${L.reconnecting}</p>`);
  const snap = model.snapshot;
  if (snap !== null && snap.host !== null) {
    if (snap.draft.status === 'closed') {
      // The date is said here too: an open dispute takes the Now card, which would otherwise be the only place for it.
      const ends = fixWindowEnds(snap);
      const until = ends === null ? '' : dayTimeText(ends);
      lines.push(html`<p class="dr-h-banner__line">${until === '' ? L.closedBanner : `${L.closedUntil} ${until}.`}</p>`);
    }
    if (!model.lasting) lines.push(html`<p class="dr-h-banner__line">${L.notLasting}</p>`);
  }
  if (snap !== null && snap.draft.status === 'frozen') lines.push(html`<p class="dr-h-banner__line">${L.frozenBanner}</p>`);
  return lines.length === 0 ? null : html`<div class="dr-h-banner">${lines}</div>`;
}

/** The slim strip during rounds: the picked pod's round, clock and results, or a count of pods when none is picked. */
function stripPart(cx: Cx): Safe | null {
  if (!cx.live) return null;
  const going = cx.pods.filter((now) => now.stage !== 'finished' && now.round > 0);
  if (going.length === 0) return null;
  const picked = cx.pods.find((now) => now.pod.id === cx.model.ui.podId) ?? (cx.pods.length === 1 ? cx.pods[0] : null);
  if (picked !== null && picked.stage !== 'finished' && picked.round > 0) {
    return html`<div class="dr-h-strip"><span class="dr-h-strip__pod">Pod ${picked.pod.table}</span>${clockFace(picked.pod, picked.clock, 'strip')}<span class="dr-h-strip__in">${picked.reported} of ${picked.matches} in</span></div>`;
  }
  const playing = cx.pods.filter((now) => now.stage === 'open' || now.stage === 'time' || now.stage === 'blocked').length;
  const ready = cx.pods.filter((now) => now.stage === 'pair' || now.stage === 'finish' || now.stage === 'seated').length;
  const facts = [count(cx.pods.length, 'pod', 'pods'), `${playing} playing`, `${ready} ready`];
  return html`<div class="dr-h-strip"><span class="dr-h-strip__pod">${facts.join(', ')}</span></div>`;
}

function statusPart(model: HostModel): Safe | null {
  const pending: readonly Pending[] = model.pending;
  const held = pending.find((write) => write.state === 'held');
  if (held !== undefined) {
    return html`<p class="dr-h-status">${L.notSent}: ${held.label} ${button(HOST_ACT.sendNow, L.sendNow, { id: held.id }, 'quiet')}${button(HOST_ACT.discard, L.discard, { id: held.id }, 'quiet')}</p>`;
  }
  if (pending.some((write) => write.state === 'waiting')) return html`<p class="dr-h-status">${L.tryingAgain}</p>`;
  const out = pending.find((write) => write.state === 'sending' || write.state === 'queued');
  return out === undefined ? null : html`<p class="dr-h-status">${L.sending}: ${out.label}</p>`;
}

function navPart(model: HostModel, cx: Cx | null): Safe | null {
  if (cx === null) return null;
  const tabs: { tab: Tab; label: string; icon: Safe }[] = [
    { tab: 'now', label: L.tabNow, icon: ICON.now },
    { tab: 'door', label: L.tabDoor, icon: ICON.door },
    { tab: 'players', label: L.tabPlayers, icon: ICON.players },
    { tab: 'seats', label: cx.seatsOut ? L.tabPods : L.tabSeats, icon: ICON.seats },
    { tab: 'more', label: L.tabMore, icon: ICON.more },
  ];
  const badge = cx.items.length;
  return html`${tabs.map(
    (item) =>
      html`<button type="button" class="dr-tab" data-act="${HOST_ACT.tab}" data-value="${item.tab}"${item.tab === model.ui.tab ? raw(' aria-current="page"') : null}>${item.icon}<span>${item.label}</span>${
        item.tab === 'now' && badge > 0 ? html`<span class="dr-h-badge"><span class="visually-hidden">, </span>${badge}<span class="visually-hidden"> to look at</span></span>` : null
      }</button>`,
  )}`;
}

// ---------- the Now card and the attention list ----------

/** The small QR on the Now card while the room is still filling. */
function nowQr(cx: Cx): Safe | null {
  if (cx.card.main?.act !== HOST_ACT.goDoor || cx.host.door.key === null) return null;
  const picture = qrPicture(joinLink(cx.model.origin, cx.snap.draft.slug, cx.host.door.key), `QR code to join ${cx.snap.draft.title}`);
  if (picture === null) return null;
  return html`<div class="dr-h-now__qr">${picture}${cx.host.door.code === null ? null : html`<p class="dr-h-now__code">${cx.host.door.code}</p>`}</div>`;
}

function nowCard(cx: Cx): Safe {
  const card = cx.card;
  const one = card.pods.length === 1 ? (cx.pods.find((now) => now.pod.id === card.pods[0]) ?? null) : null;
  // The clock shows while it matters: during the draft and while a round is being played.
  const ticking = one !== null && (one.stage === 'seated' || one.stage === 'open' || one.stage === 'time' || one.stage === 'blocked');
  const clock = one !== null && cx.live && ticking ? clockFace(one.pod, one.clock, 'strip') : null;
  const actions = card.main === null && card.also.length === 0 ? null : html`<p class="dr-h-actions">${card.main === null ? null : actButton(card.main, 'main')}${card.also.map((act) => actButton(act, 'ghost'))}</p>`;
  const others =
    card.others.length === 0
      ? null
      : html`<ul class="dr-h-now__others" role="list">${card.others.map((line) => html`<li><button type="button" class="dr-h-line" data-act="${HOST_ACT.goPod}" data-pod="${line.podId}">${line.text}</button></li>`)}</ul>`;
  const report = cx.model.ui.report.length === 0 ? null : html`<ul class="dr-h-now__report">${cx.model.ui.report.map((line) => html`<li>${line}</li>`)}</ul>`;
  return html`<section class="card dr-h-now"><p class="eyebrow">${L.now}</p><p class="dr-h-now__text">${card.text}</p>${clock}${nowQr(cx)}${actions}${report}${others}</section>`;
}

function attentionList(cx: Cx): Safe {
  // The item on the Now card is not said twice.
  const taken = cx.items.find((item) => item.needsTap && item.acts.length > 0) ?? null;
  const card = cx.card;
  // Nor is the one pod the card is about, when the card already holds that pod's button.
  const same = (item: AttentionItem): boolean =>
    (item.kind === 'ready' || item.kind === 'time') && card.pods.length === 1 && card.main !== null && item.acts.length === 1 && item.acts[0].act === card.main.act && item.acts[0].args.pod === card.pods[0] && card.main.args.pod === card.pods[0];
  const rest = cx.items.filter((item) => item !== taken && !same(item));
  if (rest.length === 0) return html`<section class="dr-h-attn"><p class="dr-h-attn__clear">${ICON.check}<span>${L.allClear}</span></p></section>`;
  return html`<section class="dr-h-attn"><h3 class="dr-h-attn__head">${L.attention} <span class="dr-h-badge dr-h-badge--inline">${rest.length}</span></h3><ul class="dr-h-attn__list" role="list">${rest.map(
    (item) => html`<li class="dr-h-attn__item dr-h-attn__item--${item.kind}">${ICON.alert}<p class="dr-h-attn__text">${item.text}</p>${item.acts.length === 0 ? null : html`<p class="dr-h-attn__acts">${item.acts.map((act) => actButton(act, 'ghost'))}</p>`}</li>`,
  )}</ul></section>`;
}

/** "You are playing as Juniper", with the current match and the way to the player page. */
function playingAs(cx: Cx): Safe | null {
  if (cx.me === null) return null;
  const name = playerName(cx.names, cx.me);
  const mine = cx.pods.find((now) => now.pod.state.players.some((player) => player.id === cx.me)) ?? null;
  const match = mine === null ? null : myMatch(mine.pod, cx.me);
  const line =
    mine === null || match === null
      ? null
      : match.bye
        ? `You have the bye in round ${match.round.number}.`
        : match.opponent === null
          ? null
          : `You play ${playerName(cx.names, match.opponent)}, match ${match.match?.table ?? ''}.`;
  const href = `${PAGES.home}${routeHash({ slug: cx.snap.draft.slug, view: null, pod: null })}`;
  return html`<section class="dr-h-me"><p class="dr-h-me__name">${L.playingAs} <strong>${name}</strong></p>${line === null ? null : html`<p class="dr-h-me__line">${line}</p>`}<p><a class="dr-quiet" href="${href}">${L.playerPage}</a></p></section>`;
}

function nowPanel(cx: Cx): Safe {
  return html`${nowCard(cx)}${attentionList(cx)}${playingAs(cx)}`;
}

/** On a phone, the top attention item as a slim line on every tab but Now. */
function alertLine(cx: Cx): Safe | null {
  const top = cx.items[0];
  if (top === undefined) return null;
  return html`<p class="dr-h-alert">${ICON.alert}<span class="dr-h-alert__text">${top.text}</span>${button(HOST_ACT.tab, L.see, { value: 'now' }, 'quiet')}</p>`;
}

// ---------- the Now tab: the room at a glance ----------

function overview(cx: Cx): Safe | null {
  if (cx.pods.length > 0) {
    return html`<section class="dr-h-room"><h3 class="dr-h-head">${L.overview}</h3><div class="dr-h-room__grid">${cx.pods.map((now) => {
      const name = cubeName(cx.names, now.pod.cubeId);
      const picture = podTable(now.pod, cx.names, { me: cx.me, cubeName: name, size: 'card' });
      return html`<button type="button" class="dr-h-room__pod" data-act="${HOST_ACT.goPod}" data-pod="${now.pod.id}"><span class="dr-h-room__pic">${picture}</span><span class="dr-h-room__name">Pod ${now.pod.table}, ${name}</span><span class="dr-h-room__state">${podStateWords(now)}</span></button>`;
    })}</div></section>`;
  }
  const flight = openFlight(cx.host);
  if (flight === null) return null;
  const tables = flight.status === 'staged' ? (flight.proposal?.seating.tables ?? []) : cx.model.preview !== null && cx.model.preview.ok ? cx.model.preview.result.seating.tables : [];
  if (tables.length === 0) return null;
  return html`<section class="dr-h-room"><h3 class="dr-h-head">${flight.status === 'staged' ? L.planHead : L.previewHead}</h3><div class="dr-h-room__grid">${tables.map((table) => {
    const pod = previewPod(flight.id, table);
    const name = cubeName(cx.names, table.cubeId);
    return html`<button type="button" class="dr-h-room__pod" data-act="${HOST_ACT.tab}" data-value="seats"><span class="dr-h-room__pic">${podTable(pod, cx.names, { me: cx.me, cubeName: name, size: 'card' })}</span><span class="dr-h-room__name">Pod ${table.table}, ${name}</span><span class="dr-h-room__state">${count(table.seats.length, 'player', 'players')}</span></button>`;
  })}</div></section>`;
}

function podStateWords(now: PodNow): string {
  switch (now.stage) {
    case 'finished':
      return L.finished;
    case 'seated':
      return L.seated;
    case 'pair':
    case 'finish':
      return `Round ${now.round} is done`;
    case 'blocked':
      return `Round ${now.round}, scores differ`;
    case 'time':
      return `Round ${now.round}, time is up`;
    default:
      return `Round ${now.round}, ${now.reported} of ${now.matches} in`;
  }
}

function nowMain(cx: Cx): Safe {
  return html`<div class="dr-h-view dr-stack">${note(cx.model.ui.note)}<div class="dr-h-phone dr-stack">${nowPanel(cx)}</div>${fixWindowCard(cx)}${overview(cx)}</div>`;
}

// ---------- Door ----------

function doorQrPart(cx: Cx): Safe {
  const door = cx.host.door;
  const head = html`${alertLine(cx)}${note(cx.model.ui.note)}`;
  if (!cx.live || door.key === null || door.code === null) return html`<div class="dr-stack">${head}<section class="card dr-h-door"><h3 class="dr-h-head">${L.doorHead}</h3><p>${L.doorGone}</p></section></div>`;
  const picture = qrPicture(joinLink(cx.model.origin, cx.snap.draft.slug, door.key), `QR code to join ${cx.snap.draft.title}`);
  const caption = `Scan to join, or type the code at ${shortAddress(cx.model.origin)}`;
  const qr = picture === null ? html`<p class="dr-code">${door.code}</p>${warn(L.doorNoQr)}` : qrCard(picture, { code: door.code, caption });
  const joins = `${door.recentJoins} joined in the last ${DRAFT_LIMITS.joinFlood.minutes} minutes. ${DRAFT_LIMITS.joinFlood.joins} is the limit, so open the door early at a big event.`;
  return html`<div class="dr-stack">${head}<section class="card dr-h-door dr-stack"><p class="dr-h-door__state"><span class="${door.open ? 'dr-chip dr-chip--live' : 'dr-chip dr-chip--warn'}">${door.open ? L.doorOpen : L.doorShut}</span></p>${qr}<p class="dr-h-actions">${button(HOST_ACT.scan, L.scan, {}, 'main')}${button(HOST_ACT.copyJoin, L.copyJoin)}${button(HOST_ACT.shareJoin, L.shareJoin)}</p><p class="dr-h-actions">${
    door.open ? button(HOST_ACT.door, L.shut, { value: 'shut' }) : button(HOST_ACT.door, L.open, { value: 'open' })
  }${button(HOST_ACT.newCode, L.newCode)}</p>${doorRoomButtons({ live: cx.live, hasDoor: door.key !== null && door.code !== null })}<p class="dr-hint">${joins}</p>${door.paused ? warn(L.pausedLine) : null}</section></div>`;
}

/** The add-a-player field. It reads UI state only, so a poll never replaces it. */
function doorAddPart(model: HostModel): Safe {
  const typed = model.ui.addName;
  const long = Array.from(typed.trim()).length >= DRAFT_LIMITS.handle.min;
  const clean = cleanHandle(typed);
  const error = long && clean === null ? DRAFT_MESSAGES.name : null;
  return html`<section class="card dr-h-add"><div class="dr-field"><label class="dr-label" for="dr-h-add">${L.addLabel}</label><div class="dr-h-inline"><input id="dr-h-add" class="dr-input" type="text" data-field="addName" value="${typed}" maxlength="${DRAFT_LIMITS.handle.max}" autocomplete="off" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-describedby="${error === null ? 'dr-h-add-hint' : 'dr-h-add-hint dr-h-add-error'}"${error === null ? null : raw(' aria-invalid="true"')} /><button type="button" class="button button--ghost" data-act="${HOST_ACT.addPlayer}"${clean === null ? raw(' aria-disabled="true"') : null}>${L.add}</button></div><p class="dr-hint" id="dr-h-add-hint">${L.addHint}</p>${error === null ? null : html`<p class="dr-error" id="dr-h-add-error">${error}</p>`}</div></section>`;
}

function doorMain(cx: Cx): Safe {
  // The same string on every poll: the holders keep their place and only the parts inside them change.
  return cx.live
    ? html`<div class="dr-h-view dr-h-doorview"><div class="dr-h-doorview__qr" data-part="door.qr"></div><div class="dr-h-doorview__add" data-part="door.add"></div></div>`
    : html`<div class="dr-h-view dr-h-doorview"><div class="dr-h-doorview__qr" data-part="door.qr"></div></div>`;
}

// ---------- Players ----------

type RosterRow = { id: PlayerId; handle: string; ranking: 'ranked' | 'host' | 'none' | null; phones: number; contested: boolean; locked: boolean; seat: string | null; hasSeat: boolean };

function roster(cx: Cx): RosterRow[] {
  const flight = openFlight(cx.host);
  const oneCube = cx.snap.cubes.length <= 1;
  return cx.snap.players.map((player) => {
    const hostPlayer = cx.host.players.find((item) => item.id === player.id) ?? null;
    const livePhones = (hostPlayer?.holds ?? []).filter((hold) => hold.releasedAt === null);
    const entry = flight?.entries.find((item) => item.playerId === player.id) ?? null;
    const ranking = oneCube || flight === null || entry === null ? null : !entry.hasBallot ? 'none' : entry.enteredBy === 'host' ? 'host' : 'ranked';
    const pod = cx.pods.find((now) => now.pod.state.players.some((item) => item.id === player.id)) ?? null;
    const seat = pod === null ? null : `Pod ${pod.pod.table}, seat ${pod.pod.state.players.find((item) => item.id === player.id)?.seat ?? ''}`;
    return { id: player.id, handle: player.handle, ranking, phones: livePhones.length, contested: livePhones.some((hold) => hold.contested), locked: hostPlayer?.locked === true, seat, hasSeat: pod !== null };
  });
}

function playersMain(cx: Cx): Safe {
  const rows = roster(cx);
  const picked = cx.model.ui.picked.filter((id) => rows.some((row) => row.id === id && !row.hasSeat));
  const showRanking = rows.some((row) => row.ranking !== null);
  const ranked = rows.filter((row) => row.ranking === 'ranked' || row.ranking === 'host').length;
  const unranked = rows.filter((row) => row.ranking === 'none');
  const counts = showRanking ? `${rows.length} here, ${ranked} ranked` : `${rows.length} here`;
  // "Show unranked" lists only the players with no ranking, in join order. It means nothing once rankings are done with.
  const onlyUnranked = showRanking && cx.model.ui.unranked === true;
  // A player marked for removal stays in the list under the filter, so "Remove N players" never counts a hidden row.
  const shown = onlyUnranked ? rows.filter((row) => row.ranking === 'none' || picked.includes(row.id)) : rows;
  const filter = !showRanking
    ? null
    : html`<div class="dr-h-filter" role="group" aria-label="${L.showGroup}"><span class="dr-h-seg"><button type="button" class="dr-h-seg__btn" data-act="${HOST_ACT.showAllPlayers}" aria-pressed="${onlyUnranked ? 'false' : 'true'}">${L.showAll} <span class="dr-h-seg__n">${rows.length}</span></button><button type="button" class="dr-h-seg__btn" data-act="${HOST_ACT.showUnranked}" aria-pressed="${onlyUnranked ? 'true' : 'false'}">${L.showUnranked} <span class="dr-h-seg__n">${unranked.length}</span></button></span></div>`;
  const list =
    rows.length === 0
      ? html`<p class="dr-h-empty">${L.nobody}</p>`
      : shown.length === 0
        ? html`<p class="dr-h-empty">${L.allRanked}</p>`
        : html`<ul class="dr-h-roster" role="list">${shown.map((row) => {
          const marked = picked.includes(row.id);
          const device = row.contested
            ? html`<span class="dr-chip dr-chip--warn">${ICON.alert}${L.needsConfirming}</span>`
            : html`<span class="dr-chip">${row.phones === 0 ? L.noPhone : row.phones === 1 ? L.phone : `${row.phones} phones`}</span>`;
          const ranking =
            row.ranking === null
              ? null
              : row.ranking === 'none'
                ? html`<span class="dr-chip dr-chip--paused">${L.notRanked}</span>`
                : html`<span class="dr-chip dr-chip--live">${row.ranking === 'host' ? L.rankedByHost : L.ranked}</span>`;
          return html`<li class="${marked ? 'dr-h-roster__row dr-h-roster__row--marked' : 'dr-h-roster__row'}"><button type="button" class="dr-h-roster__open" data-act="${HOST_ACT.playerSheet}" data-player="${row.id}"><span class="dr-h-roster__name">${row.handle}</span><span class="dr-h-roster__chips">${ranking}${device}${row.locked ? html`<span class="dr-chip dr-chip--warn">${L.locked}</span>` : null}${row.seat === null ? null : html`<span class="dr-chip">${row.seat}</span>`}</span></button>${
            cx.live && !row.hasSeat
              ? html`<button type="button" class="dr-h-roster__pick" data-act="${HOST_ACT.pick}" data-player="${row.id}" aria-pressed="${marked ? 'true' : 'false'}" aria-label="${L.mark}: ${row.handle}">${marked ? L.unmark : L.mark}</button>`
              : null
          }</li>`;
        })}</ul>`;
  const tooMany = picked.length > DRAFT_LIMITS.removePlayers;
  const removeBar =
    picked.length === 0
      ? null
      : tooMany
        ? html`<p class="dr-h-removebar">${warn(L.removeLimit)}</p>`
        : html`<p class="dr-h-actions dr-h-removebar">${button(HOST_ACT.removePlayers, `Remove ${count(picked.length, 'player', 'players')}`, {}, 'ghost')}</p>`;
  const missing = unranked.length === 0 || onlyUnranked ? null : html`<p class="dr-h-unranked"><strong>${L.notRankedYet}</strong> ${listText(unranked.map((row) => row.handle))}.</p>`;
  return html`<div class="dr-h-view dr-stack">${alertLine(cx)}${note(cx.model.ui.note)}<section class="card dr-stack"><h3 class="dr-h-head">${L.roster} <span class="dr-h-count">${counts}</span></h3>${filter}${missing}${list}${removeBar}<p class="dr-hint">${L.noPhoneHelp}</p></section></div>`;
}

// ---------- Seats: the open preview, a found plan, Cubes ----------

function tableCard(cx: Cx, flightId: string, table: SeatedTable): Safe {
  const pod = previewPod(flightId, table);
  const name = cubeName(cx.names, table.cubeId);
  const library = libraryOf(cx, table.cubeId);
  const cards = library !== null && typeof library.cardCount === 'number' && library.cardCount > 0 ? library.cardCount : null;
  const need = table.seats.length * 45;
  const hint = cards === null ? null : html`<p class="dr-hint">${count(cards, 'card', 'cards')}. ${count(table.seats.length, 'player', 'players')} at 45 each need ${need}.</p>`;
  return html`<article class="card dr-h-table"><h4 class="dr-h-table__head">Pod ${table.table} <span class="dr-h-table__cube">${name}</span></h4>${podTable(pod, cx.names, { me: cx.me, cubeName: name, size: 'card' })}${seatList(pod, cx.names, cx.me)}${hint}</article>`;
}

function planNotes(cx: Cx, totals: StagingTotals | null, notes: readonly Parameters<typeof noteText>[0][]): Safe {
  const lines = notes.map((item) => noteText(item, cx.names)).filter((text) => text !== '');
  return html`${totals === null ? null : html`<p class="dr-h-summary">${summaryText(totals)}</p>`}${lines.length === 0 ? null : html`<ul class="dr-h-notes">${lines.map((text) => html`<li>${text}</li>`)}</ul>`}`;
}

function podCountControl(cx: Cx, flight: HostFlightView): Safe {
  const players = flight.entries.length;
  const most = Math.max(1, Math.min(cx.snap.cubes.length, Math.floor(players / 2)));
  const picks: { value: string; label: string; on: boolean }[] = [{ value: 'auto', label: L.podsAuto, on: flight.podCount === null }];
  for (let n = 1; n <= most; n += 1) picks.push({ value: String(n), label: String(n), on: flight.podCount === n });
  if (flight.podCount !== null && flight.podCount > most) picks.push({ value: String(flight.podCount), label: String(flight.podCount), on: true });
  return html`<div class="dr-h-podcount" role="group" aria-label="${L.podsLabel}"><span class="dr-label">${L.podsLabel}</span><span class="dr-h-seg">${picks.map(
    (pick) => html`<button type="button" class="dr-h-seg__btn" data-act="${HOST_ACT.podCount}" data-value="${pick.value}" aria-pressed="${pick.on ? 'true' : 'false'}" aria-label="${L.podsLabel}: ${pick.label}">${pick.label}</button>`,
  )}</span><p class="dr-hint">${L.podsHint}</p></div>`;
}

function cubesOnOffer(cx: Cx): Safe {
  const canRemove = cx.live && cx.snap.cubes.length > 1;
  return html`<section class="card dr-stack"><h3 class="dr-h-head">${L.cubesHead}</h3><ul class="dr-h-cubes" role="list">${cx.snap.cubes.map((cube) => {
    const library = cube.libraryId === null || cx.model.library === null ? null : (cx.model.library.get(cube.libraryId) ?? null);
    const detail = [ownerLine(cube.owner), cubeDetail(library)].filter((text) => text !== '').join(', ');
    return html`<li class="dr-h-cubes__row">${cubeThumb(cube, library, true)}<span class="dr-h-cubes__who"><span class="dr-h-cubes__name">${cube.name}</span>${detail === '' ? null : html`<span class="dr-h-cubes__detail">${detail}</span>`}</span>${
      canRemove ? html`<button type="button" class="dr-quiet" data-act="${HOST_ACT.removeCube}" data-cube="${cube.id}" aria-label="${L.removeCube}: ${cube.name}">${L.removeCube}</button>` : null
    }</li>`;
  })}</ul></section>`;
}

function unrankedLine(cx: Cx, flight: HostFlightView): Safe | null {
  if (cx.snap.cubes.length <= 1) return null;
  const missing = flight.entries.filter((entry) => !entry.hasBallot).map((entry) => playerName(cx.names, entry.playerId));
  return missing.length === 0 ? null : html`<p class="dr-h-unranked"><strong>${L.notRankedYet}</strong> ${listText(missing)}.</p>`;
}

function seatsPlanPart(cx: Cx, flight: HostFlightView): Safe {
  const head = html`${alertLine(cx)}${note(cx.model.ui.note)}`;
  if (flight.status === 'staged') {
    // M2: the review of the stored plan, with its checks, its pods and the tools to change it.
    if (flight.proposal !== null) return html`<div class="dr-stack">${head}${planReviewPart(cx, flight)}${cubesOnOffer(cx)}</div>`;
    // A flight marked as planned with no plan stored: the one exit is back to open.
    return html`<div class="dr-stack">${head}<section class="card dr-stack dr-h-plan"><h3 class="dr-h-head">${L.planHead}</h3><p class="dr-h-actions">${button(HOST_ACT.unstage, L.backToOpen, { id: flight.id })}</p></section>${cubesOnOffer(cx)}</div>`;
  }
  const preview = cx.model.preview;
  const players = flight.entries.length;
  let body: Safe;
  let canFire = false;
  if (preview === null) {
    body = html`<p class="dr-hint">${players < 2 ? L.previewWait : L.previewWorking}</p>`;
  } else if (!preview.ok) {
    const known = preview.error !== 'out-of-date' && preview.error !== 'no-input';
    body = warn(known ? hostMessageFor({ error: preview.error, from: 'stage' }, cx.model.nowMs) : preview.message);
  } else {
    canFire = true;
    body = html`${planNotes(cx, preview.result.totals, preview.result.notes)}<div class="dr-h-tables">${preview.result.seating.tables.map((table) => tableCard(cx, flight.id, table))}</div>`;
  }
  return html`<div class="dr-stack">${head}<section class="card dr-stack dr-h-plan"><h3 class="dr-h-head">${L.previewHead}</h3>${unrankedLine(cx, flight)}${body}<p class="dr-h-actions"><button type="button" class="button" data-act="${HOST_ACT.fire}" data-id="${flight.id}"${canFire ? null : raw(' aria-disabled="true"')}>${L.seatEveryone}</button></p>${podCountControl(cx, flight)}${planOpenExtras(cx, flight)}</section>${cubesOnOffer(cx)}</div>`;
}

/** The add-a-Cube field with matches from the Cube Library. It reads UI state and the Library only, never the snapshot. */
function seatsAddPart(model: HostModel): Safe {
  const typed = model.ui.cubeName;
  const clean = cleanText(typed, DRAFT_LIMITS.cubeName);
  const want = typed.trim().toLowerCase();
  const matches: { id: string; cube: PublicCube }[] = [];
  if (model.library !== null && want.length >= 2) {
    for (const [id, cube] of model.library) {
      if (matches.length >= 6) break;
      const name = typeof cube.name === 'string' ? cube.name : '';
      const owner = typeof cube.owner === 'string' ? cube.owner : '';
      if (name.toLowerCase().includes(want) || owner.toLowerCase().includes(want)) matches.push({ id, cube });
    }
  }
  const found =
    matches.length === 0
      ? null
      : html`<div class="dr-h-lib"><p class="dr-h-lib__head">${L.fromLibrary}</p><ul class="dr-h-lib__list" role="list">${matches.map(
          (match) =>
            html`<li><button type="button" class="dr-h-lib__pick" data-act="${HOST_ACT.addCube}" data-id="${match.id}"><span class="dr-h-lib__name">${match.cube.name}</span>${ownerLine(match.cube.owner) === '' ? null : html`<span class="dr-h-lib__owner">${ownerLine(match.cube.owner)}</span>`}</button></li>`,
        )}</ul></div>`;
  return html`<section class="card dr-h-add"><div class="dr-field"><label class="dr-label" for="dr-h-cube">${L.addCubeLabel}</label><div class="dr-h-inline"><input id="dr-h-cube" class="dr-input" type="text" data-field="cubeName" value="${typed}" maxlength="${DRAFT_LIMITS.cubeName}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-describedby="dr-h-cube-hint" /><button type="button" class="button button--ghost" data-act="${HOST_ACT.addCube}"${clean === null ? raw(' aria-disabled="true"') : null}>${L.addByName}</button></div><p class="dr-hint" id="dr-h-cube-hint">${L.addCubeHint}</p></div>${found}</section>`;
}

function seatsMain(live: boolean): Safe {
  return live
    ? html`<div class="dr-h-view dr-h-seatsview"><div class="dr-h-seatsview__plan" data-part="seats.plan"></div><div class="dr-h-seatsview__add" data-part="seats.add"></div></div>`
    : html`<div class="dr-h-view dr-h-seatsview"><div class="dr-h-seatsview__plan" data-part="seats.plan"></div></div>`;
}

// ---------- Pods ----------

function clockControls(cx: Cx, now: PodNow): Safe | null {
  if (!cx.live || now.stage === 'finished') return null;
  const pod = now.pod;
  const round = String(pod.timer.round);
  const minutes = html`${button(HOST_ACT.extend, L.plus1, { pod: pod.id, round, value: '60' })}${button(HOST_ACT.extend, L.plus5, { pod: pod.id, round, value: '300' })}${button(HOST_ACT.extend, L.minus1, { pod: pod.id, round, value: '-60' })}`;
  const state = now.clock.state;
  const first =
    state === 'idle'
      ? pod.timer.round === 0
        ? button(HOST_ACT.draftClock, L.startDraftClock, { pod: pod.id }, 'ghost')
        : button(HOST_ACT.timer, L.startClock, { pod: pod.id, round, value: 'start' }, 'ghost')
      : state === 'paused'
        ? button(HOST_ACT.timer, L.resume, { pod: pod.id, round, value: 'resume' })
        : state === 'running'
          ? button(HOST_ACT.timer, L.pause, { pod: pod.id, round, value: 'pause' })
          : null;
  return html`<p class="dr-h-actions dr-h-clockbtns">${first}${state === 'idle' ? null : minutes}</p>`;
}

function roundsStepper(cx: Cx, now: PodNow): Safe | null {
  if (!cx.live || now.stage !== 'seated') return null;
  const planned = now.pod.state.plannedRounds;
  const step = (to: number, label: string, sign: string): Safe =>
    html`<button type="button" class="dr-h-step" data-act="${HOST_ACT.rounds}" data-pod="${now.pod.id}" data-value="${to}" aria-label="${label}"${to < 1 || to > MAX_ROUNDS ? raw(' disabled') : null}>${sign}</button>`;
  return html`<div class="dr-h-rounds" role="group" aria-label="${L.roundsToPlay}"><span class="dr-label">${L.roundsToPlay}</span>${step(planned - 1, L.fewer, '-')}<span class="dr-h-rounds__n">${planned}</span>${step(planned + 1, L.more, '+')}</div>`;
}

/** The pod's own next step. Lamplight on the one pod a phone shows; the laptop grid keeps it on the Now card (host.css). */
function nextStep(cx: Cx, now: PodNow, shown: boolean): Safe | null {
  if (!cx.live) return null;
  const pod = now.pod;
  if (now.stage === 'seated' || now.stage === 'pair') {
    const next = now.next ?? 1;
    const toggle = html`<button type="button" class="dr-h-switch" role="switch" aria-checked="${cx.model.ui.startTimer ? 'true' : 'false'}" data-act="${HOST_ACT.startTimerToggle}"><span>${L.startToo}</span><span class="dr-h-switch__state">${cx.model.ui.startTimer ? L.on : L.off}</span></button>`;
    return html`<div class="dr-h-next">${button(HOST_ACT.pair, `Pair round ${next}`, { pod: pod.id, round: String(next) }, shown ? 'main' : 'ghost')}${toggle}</div>`;
  }
  if (now.stage === 'finish') return html`<div class="dr-h-next">${button(HOST_ACT.finishPod, `Finish pod ${pod.table}`, { pod: pod.id }, shown ? 'main' : 'ghost')}</div>`;
  return null;
}

function podSeats(cx: Cx, now: PodNow): Safe {
  const pod = now.pod;
  const canFix = cx.live && now.stage !== 'finished';
  const players = [...pod.state.players].sort((a, b) => a.seat - b.seat);
  return html`<ul class="dr-h-seats" role="list">${players.map((player) => {
    const name = playerName(cx.names, player.id);
    const out = player.droppedAfter !== null;
    const tool = !canFix
      ? null
      : out
        ? html`<button type="button" class="dr-quiet" data-act="${HOST_ACT.reinstate}" data-pod="${pod.id}" data-player="${player.id}" aria-label="${L.bringBack}: ${name}">${L.bringBack}</button>`
        : html`<button type="button" class="dr-quiet" data-act="${HOST_ACT.dropPlayer}" data-pod="${pod.id}" data-player="${player.id}" aria-label="${L.drop}: ${name}">${L.drop}</button>`;
    return html`<li class="${out ? 'dr-h-seats__row dr-h-seats__row--out' : 'dr-h-seats__row'}"><span class="dr-h-seats__num">${player.seat}</span><span class="dr-h-seats__name">${name}${out ? html` <span class="dr-h-seats__mark">dropped</span>` : null}</span>${seatRowTools(cx, now, player.id)}${tool}</li>`;
  })}</ul>`;
}

function fixMenu(cx: Cx, now: PodNow): Safe | null {
  if (cx.snap.draft.status === 'frozen') return null;
  const pod = now.pod;
  const latest = pod.state.rounds.length;
  const tools: Safe[] = [];
  if (now.stage === 'finished') tools.push(button(HOST_ACT.reopenPod, L.reopenPod, { pod: pod.id }));
  else {
    if (cx.live && latest > 0) tools.push(button(HOST_ACT.undoRound, `Take back round ${latest}`, { pod: pod.id, round: String(latest) }));
    if (cx.live && now.clock.state !== 'idle') tools.push(button(HOST_ACT.resetClock, L.resetClock, { pod: pod.id, round: String(pod.timer.round) }));
    if (latest > 0 && (now.stage === 'pair' || now.stage === 'finish')) tools.push(button(HOST_ACT.finishPod, now.stage === 'pair' ? `${L.finishPod} early` : L.finishPod, { pod: pod.id }));
    if (cx.live && cx.snap.draft.practice && (now.stage === 'open' || now.stage === 'time')) {
      tools.push(button(HOST_ACT.practiceRound, L.playRound, { pod: pod.id }));
      tools.push(button(HOST_ACT.practiceRound, L.playRoundSkip, { pod: pod.id, value: 'skip' }));
    }
  }
  // M2: change the Cube (also in the fix window, and at a finished pod), pair open matches again, the seat order.
  tools.push(...fixTools(cx, now));
  if (tools.length === 0) return null;
  return html`<details class="dr-h-fix"><summary>${L.fix}</summary><div class="dr-h-fix__tools">${tools}</div></details>`;
}

function podCard(cx: Cx, now: PodNow, shown: boolean): Safe {
  const pod = now.pod;
  const name = cubeName(cx.names, pod.cubeId);
  const canFix = cx.snap.draft.status !== 'frozen' && now.stage !== 'finished';
  const rounds = pod.state.rounds;
  const latest = rounds[rounds.length - 1] ?? null;
  const where = now.stage === 'finished' ? L.finished : now.round === 0 ? L.drafting : pod.state.plannedRounds >= now.round ? `round ${now.round} of ${pod.state.plannedRounds}` : `round ${now.round}`;
  const chip =
    now.stage === 'finished'
      ? html`<span class="dr-chip dr-chip--closed">${L.finished}</span>`
      : now.stage === 'seated'
        ? html`<span class="dr-chip dr-chip--paused">${L.seated}</span>`
        : html`<span class="dr-chip dr-chip--live">${L.playing}</span>`;
  const roundBlock =
    latest === null
      ? null
      : html`<section class="dr-h-round"><h4 class="dr-h-round__head">Round ${latest.number} <span class="dr-h-count">${now.reported} of ${now.matches} in</span></h4>${pairings(pod, latest, cx.names, { me: cx.me, host: canFix })}</section>`;
  const earlier =
    rounds.length < 2
      ? null
      : html`<details class="dr-h-earlier"><summary>${L.earlier}</summary>${rounds
          .slice(0, -1)
          .reverse()
          .map((round) => html`<section class="dr-h-round"><h4 class="dr-h-round__head">Round ${round.number}</h4>${pairings(pod, round, cx.names, { me: cx.me, host: canFix })}</section>`)}</details>`;
  const standings =
    pod.standings.rows.length === 0
      ? null
      : html`<details class="dr-h-standings"${now.stage === 'finished' ? raw(' open') : null}><summary>${L.standings}</summary>${standingsTable(pod.standings.rows, cx.names, { me: cx.me, final: podDone(pod), caption: `Pod ${pod.table} standings${podDone(pod) ? ', final' : ''}` })}</details>`;
  const reopen = now.stage === 'finished' && cx.snap.draft.status !== 'frozen' ? html`<p class="dr-h-actions">${button(HOST_ACT.reopenPod, L.reopenToChange, { pod: pod.id })}</p>` : null;
  return html`<article class="${shown ? 'card dr-h-pod dr-h-pod--shown' : 'card dr-h-pod'}" data-pod-card="${pod.id}"><header class="dr-h-pod__head"><h3 class="dr-h-pod__title">Pod ${pod.table} <span class="dr-h-pod__cube">${name}</span></h3><p class="dr-h-pod__where">${chip}<span>${where}</span></p></header><div class="dr-h-pod__top"><div class="dr-h-pod__pic">${podTable(pod, cx.names, { me: cx.me, cubeName: name, size: 'card' })}</div><div class="dr-h-pod__clock">${
    now.stage === 'finished' ? null : clockFace(pod, now.clock, 'card')
  }${clockControls(cx, now)}${nextStep(cx, now, shown)}${roundsStepper(cx, now)}</div></div>${roundBlock}${reopen}${earlier}<details class="dr-h-podseats"${latest === null ? raw(' open') : null}><summary>${L.seatsHead}</summary>${podSeats(cx, now)}</details>${standings}${fixMenu(cx, now)}</article>`;
}

/**
 * Why each player sits where they do, in the host's words, pod by pod. Only hosts ever get these. Nothing once the
 * draft is closed, since close clears the reasons.
 */
function seatReasons(cx: Cx, flight: HostFlightView): Safe | null {
  if (flight.lineupBy === null) return null;
  const pods = cx.pods.filter((now) => now.pod.flightId === flight.id);
  const facts: ReasonFacts = { tables: pods.length, players: flight.summary?.totals.players ?? pods.reduce((sum, now) => sum + now.pod.state.players.length, 0), lineupBy: flight.lineupBy };
  const blocks: Safe[] = [];
  for (const now of pods) {
    const lines: { seat: number; text: string }[] = [];
    for (const seat of cx.host.seats) {
      if (seat.podId !== now.pod.id || seat.reason === null || seat.rank === null || seat.avoided === null || seat.carry === null) continue;
      const place = now.pod.state.players.find((player) => player.id === seat.playerId)?.seat ?? 0;
      const row: SeatRow = { playerId: seat.playerId, table: now.pod.table, seat: place, cubeId: now.pod.cubeId, rank: seat.rank, avoided: seat.avoided, carry: seat.carry, reason: seat.reason };
      let text = '';
      try {
        text = reasonText(row, cx.names, facts).host;
      } catch {
        text = '';
      }
      if (text !== '') lines.push({ seat: place, text });
    }
    if (lines.length === 0) continue;
    lines.sort((a, b) => a.seat - b.seat);
    blocks.push(html`<section class="dr-h-why"><h4 class="dr-h-sub">Pod ${now.pod.table}, ${cubeName(cx.names, now.pod.cubeId)}</h4><ul class="dr-h-why__list">${lines.map((line) => html`<li>${line.text}</li>`)}</ul></section>`);
  }
  return blocks.length === 0 ? null : html`${blocks}`;
}

function seatsOutFacts(cx: Cx): Safe | null {
  const flights = cx.host.flights.filter((flight) => flight.summary !== null);
  if (flights.length === 0) return null;
  return html`<details class="dr-h-seatfacts"><summary>${L.seatsOutHead}</summary>${flights.map((flight) => html`${planNotes(cx, flight.summary?.totals ?? null, flight.summary?.notes ?? [])}${seatReasons(cx, flight)}`)}</details>`;
}

function lateBlock(cx: Cx): Safe | null {
  if (!cx.live) return null;
  const waiting = waitingPlayers(cx.snap);
  if (waiting.length === 0) return null;
  return html`<section class="card dr-stack dr-h-late"><h3 class="dr-h-head">${L.lateHead}</h3><ul class="dr-h-latelist" role="list">${waiting.map(
    (id) => html`<li><span>${playerName(cx.names, id)}</span>${button(HOST_ACT.late, L.seatLate, { player: id })}</li>`,
  )}</ul><p class="dr-hint">${L.tooMany}</p></section>`;
}

function podsMain(cx: Cx): Safe {
  if (cx.pods.length === 0) return html`<div class="dr-h-view dr-stack">${alertLine(cx)}${note(cx.model.ui.note)}<section class="card"><p class="dr-h-empty">${L.noPods}</p></section></div>`;
  const shown = shownPod(cx);
  const chips =
    cx.pods.length < 2
      ? null
      : html`<div class="dr-h-chips" role="group" aria-label="${L.podChips}">${cx.pods.map((now) => {
          const wants = cx.items.some((item) => item.acts.some((act) => act.args.pod === now.pod.id));
          return html`<button type="button" class="dr-h-chipbtn" data-act="${HOST_ACT.pod}" data-pod="${now.pod.id}" aria-pressed="${now === shown ? 'true' : 'false'}">Pod ${now.pod.table}${wants ? html`<span class="dr-h-dot"><span class="visually-hidden"> needs a look</span></span>` : null}</button>`;
        })}</div>`;
  return html`<div class="dr-h-view dr-stack">${alertLine(cx)}${note(cx.model.ui.note)}${chips}<div class="${cx.pods.length > 1 ? 'dr-h-pods dr-h-pods--many' : 'dr-h-pods'}">${cx.pods.map((now) => podCard(cx, now, now === shown))}</div>${lateBlock(cx)}${seatsOutFacts(cx)}</div>`;
}

// ---------- More ----------

function moreMain(cx: Cx): Safe {
  const main = cx.host.role === 'host';
  const closes = timeText(parse(cx.snap.draft.closesAt));
  const closing = !cx.live
    ? null
    : main
      ? html`<section class="card dr-stack"><h3 class="dr-h-head">${L.closeDraft}</h3><p>${L.closeDoes}</p><p class="dr-h-actions">${button(HOST_ACT.close, L.closeDraft)}</p></section>`
      : html`<section class="card dr-stack"><h3 class="dr-h-head">${L.closeDraft}</h3><p>${L.cannotClose}${closes === '' ? null : ` It closes on its own at ${closes}.`}</p></section>`;
  const playing = cx.pods.filter((now) => now.stage === 'open' || now.stage === 'time');
  const practice =
    cx.live && cx.snap.draft.practice
      ? html`<section class="card dr-stack"><h3 class="dr-h-head">${L.practiceHead}</h3><p>${L.practiceHint}</p>${cx.seatsOut ? null : html`<p class="dr-h-actions">${button(HOST_ACT.practiceFill, L.practiceFill)}</p>`}${playing.map(
          (now) =>
            html`<p class="dr-h-actions">${button(HOST_ACT.practiceRound, `${L.playRound}: pod ${now.pod.table}`, { pod: now.pod.id })}${button(HOST_ACT.practiceRound, `${L.playRoundSkip}: pod ${now.pod.table}`, { pod: now.pod.id, value: 'skip' }, 'quiet')}</p>`,
        )}${playing.length === 0 ? null : html`<p class="dr-hint">${L.playRoundHint}</p>`}</section>`
      : null;
  const href = `${PAGES.home}${routeHash({ slug: cx.snap.draft.slug, view: null, pod: null })}`;
  return html`<div class="dr-h-view dr-stack">${alertLine(cx)}${note(cx.model.ui.note)}${closing}<section class="card dr-stack"><h3 class="dr-h-head">${L.linkHead}</h3><div class="dr-h-menu"><button type="button" class="dr-h-menu__item" data-act="${HOST_ACT.showLink}">${L.showLink}</button><button type="button" class="dr-h-menu__item" data-act="${HOST_ACT.forgetLink}">${L.forgetHere}</button><button type="button" class="dr-h-menu__item" role="switch" aria-checked="${cx.model.ui.wake ? 'true' : 'false'}" data-act="${HOST_ACT.wake}"><span>${L.wake}</span><span class="dr-h-switch__state">${cx.model.ui.wake ? L.on : L.off}</span></button><a class="dr-h-menu__item" href="${href}">${L.playerView}</a></div><p class="dr-hint">${L.forgetHint}</p></section>${roomSection({ live: cx.live, hasDoor: cx.host.door.key !== null && cx.host.door.code !== null })}${linksSection(cx)}${settingsSection(cx)}${practice}${activitySection(cx)}</div>`;
}

// ---------- no link, a dead link ----------

/** The paste box for a host link. It reads UI state only. The link is never drawn back anywhere but this field. */
function pasteBox(model: HostModel): Safe {
  const typed = typeof model.ui.pasted === 'string' ? model.ui.pasted : '';
  const error = typeof model.ui.pasteError === 'string' && model.ui.pasteError !== '' ? model.ui.pasteError : null;
  return html`<div class="dr-field dr-h-paste"><label class="dr-label" for="dr-h-paste">${L.pasteLabel}</label><div class="dr-h-inline"><input id="dr-h-paste" class="dr-input" type="text" data-field="pasted" value="${typed}" autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="${error === null ? 'dr-h-paste-hint' : 'dr-h-paste-hint dr-h-paste-error'}"${error === null ? null : raw(' aria-invalid="true"')} /><button type="button" class="button button--ghost" data-act="${HOST_ACT.pasteOpen}">${L.pasteOpen}</button></div><p class="dr-hint" id="dr-h-paste-hint">${L.pasteHint}</p>${error === null ? null : html`<p class="dr-error" id="dr-h-paste-error">${error}</p>`}</div>`;
}

/** "Your host links on this device": slugs and public titles only, each a plain link the fragment reader takes. */
function hostLinksList(model: HostModel, skip: string | null): Safe | null {
  const links = (model.hostLinks ?? []).filter((entry) => entry.slug !== skip);
  if (links.length === 0) return null;
  return html`<section class="card dr-narrow dr-stack dr-h-links"><h3 class="dr-h-head">${L.linksHead}</h3><ul class="dr-h-links__list" role="list">${links.map((entry) => {
    const title = typeof entry.title === 'string' && entry.title !== '' ? entry.title : `${L.linkUntitled} ${entry.slug}`;
    const chip =
      entry.status === 'live'
        ? html`<span class="dr-chip dr-chip--live">${L.live}</span>`
        : entry.status === 'closed' || entry.status === 'frozen'
          ? html`<span class="dr-chip dr-chip--closed">${entry.status === 'closed' ? L.closed : L.frozen}</span>`
          : null;
    return html`<li><a class="dr-h-links__item" href="${PAGES.host}${routeHash({ slug: entry.slug, view: null, pod: null })}" aria-label="${L.linkOpen}: ${title}"><span class="dr-h-links__name">${title}</span>${chip}</a></li>`;
  })}</ul></section>`;
}

function lostMain(model: HostModel): Safe {
  const snap = model.snapshot;
  if (snap === null) {
    if (model.ui.linkState === 'live') return html`<section class="card dr-narrow dr-stack">${note(model.ui.note)}<h3 class="dr-h-big">${L.opening}</h3></section>`;
    return html`<div class="dr-h-lost dr-stack">${hostLinksList(model, null)}<section class="card dr-narrow dr-stack">${note(model.ui.note)}<h3 class="dr-h-big">${L.noDraftHead}</h3><p>${L.noDraftBody}</p>${pasteBox(model)}<p class="dr-h-actions"><a class="button" href="${PAGES.create}">${L.startDraft}</a><a class="button button--ghost" href="${PAGES.home}">${L.home}</a></p></section>${takeOverCard(model)}</div>`;
  }
  const href = `${PAGES.home}${routeHash({ slug: snap.draft.slug, view: null, pod: null })}`;
  const frozen = snap.draft.status === 'frozen';
  // A working link whose host part has not come yet: say nothing about a lost link.
  if (!frozen && model.ui.linkState === 'live') return html`<section class="card dr-narrow dr-stack">${note(model.ui.note)}<h3 class="dr-h-big">${L.opening}</h3></section>`;
  const dead = model.ui.linkState === 'dead';
  const headText = frozen ? L.frozenHead : dead ? L.deadHead : L.noLinkHead;
  const body = frozen ? L.frozenBody : dead ? L.deadBody : L.noLinkBody;
  // A frozen draft takes no host link, so it gets no paste box. Every other lost screen does (section 4.10).
  // M2: while the draft is live, a take-over with the host key. With its form open the card around it stays the
  // same on every paint, so the typed key is never drawn over; a note then shows inside the form instead.
  const rescue = frozen ? null : rescueCard(model, { live: snap.draft.status === 'live' });
  const said = rescue !== null && model.ui.rescue === true ? null : note(model.ui.note);
  return html`<div class="dr-h-lost dr-stack"><section class="card dr-narrow dr-stack">${said}<p class="eyebrow">${snap.draft.title}</p><h3 class="dr-h-big">${headText}</h3><p>${body}</p>${frozen ? null : pasteBox(model)}${rescue}<p class="dr-h-actions"><a class="button" href="${href}">${L.playerView}</a>${
    dead && !frozen ? button(HOST_ACT.forgetLink, L.forgetLink) : null
  }${frozen ? null : html`<a class="button button--ghost" href="${PAGES.home}">${L.home}</a>`}</p></section>${frozen ? null : hostLinksList(model, snap.draft.slug)}</div>`;
}

// ---------- sheets ----------

function findMatch(cx: Cx, sheet: { podId: string; round: number; playerId: PlayerId }): { now: PodNow; match: Match; latest: boolean } | null {
  const now = cx.pods.find((item) => item.pod.id === sheet.podId);
  if (now === undefined) return null;
  const round = now.pod.state.rounds.find((item) => item.number === sheet.round);
  const match = round?.matches.find((item) => item.b !== null && (item.a === sheet.playerId || item.b === sheet.playerId));
  return match === undefined ? null : { now, match, latest: sheet.round === now.pod.state.rounds.length };
}

/** A stored result as a score key and the side that tells it, or null when no key says it. */
export function keyOf(result: MatchResult): { key: string; side: 'a' | 'b' } | null {
  if (result.how === 'dropped') return null;
  if (result.how === 'intentional-draw') return { key: 'id', side: 'a' };
  if (result.winner === 'neither') return { key: 'both-lose', side: 'a' };
  const games = result.games;
  if (result.how === 'conceded') {
    if (result.winner !== 'a' && result.winner !== 'b') return null;
    const side = result.winner === 'a' ? 'b' : 'a';
    const won = games === null ? 0 : side === 'a' ? games.a : games.b;
    return won === 0 || won === 1 ? { key: `concede:${won}`, side } : null;
  }
  if (games === null) return result.winner === 'draw' ? { key: 'draw', side: 'a' } : null;
  if (games.drawn !== 0) return null;
  const key = `g:${games.a}:${games.b}`;
  return Object.hasOwn(SCORE_KEYS, key) ? { key, side: 'a' } : null;
}

/** 'Juniper 2, Okafor 1' for a plain score, the winner first; the usual sentence for anything else. */
function scoreWords(match: Match, result: MatchResult, names: Names): string {
  const a = playerName(names, match.a);
  const b = playerName(names, match.b as PlayerId);
  const games = result.games;
  if (games !== null && result.how === undefined && games.drawn === 0 && (result.winner === 'a' || result.winner === 'b')) {
    return result.winner === 'a' ? `${a} ${games.a}, ${b} ${games.b}` : `${b} ${games.b}, ${a} ${games.a}`;
  }
  return resultText({ ...match, result, dispute: null }, names);
}

const sourceWords = (by: string | null, names: Names): string => (by === null ? '' : by === 'host' ? 'entered by a host' : `sent by ${playerName(names, by)}`);

function resultSheet(cx: Cx, sheet: Extract<HostSheet, { kind: 'result' }>): Safe {
  const found = findMatch(cx, sheet);
  if (found === null) return html`${sheetHead(L.matchGone)}<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  const { now, match, latest } = found;
  const a = playerName(cx.names, match.a);
  const b = playerName(cx.names, match.b as PlayerId);
  const dropped = now.pod.state.players.some((player) => (player.id === match.a || player.id === match.b) && player.droppedAfter !== null);
  const canClear = cx.live && match.result !== null && latest && !dropped;
  const mine = cx.me !== null && (match.a === cx.me || match.b === cx.me);
  return html`${sheetHead(`Pod ${now.pod.table}, round ${sheet.round}, match ${match.table ?? ''}`)}<p class="dr-h-lead">${a} and ${b}</p>${match.result === null ? null : html`<p class="dr-hint">Now: ${resultText(match, cx.names)}${sourceWords(match.reportedBy, cx.names) === '' ? null : `, ${sourceWords(match.reportedBy, cx.names)}`}.</p>`}${scorePad({ a, b }, { more: false, host: true, match: { podId: now.pod.id, round: sheet.round, a: match.a, b: match.b as PlayerId } })}<p class="dr-hint">${mine ? L.ownMatch : L.byHost}</p><p class="dr-h-actions">${canClear ? button(HOST_ACT.clearResult, L.clearResult) : null}${closeButton(L.cancel)}</p>`;
}

function settleSheet(cx: Cx, sheet: Extract<HostSheet, { kind: 'settle' }>): Safe {
  const found = findMatch(cx, sheet);
  if (found === null || found.match.result === null || found.match.dispute === null) {
    return html`${sheetHead(L.settleHead)}<p>The scores no longer differ here.</p><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  }
  const { now, match } = found;
  const stored = found.match.result;
  const dispute = found.match.dispute;
  const choice = (lead: string, result: MatchResult, by: string | null): Safe | null => {
    const key = keyOf(result);
    if (key === null) return null;
    const player = key.side === 'a' ? match.a : (match.b as PlayerId);
    const source = sourceWords(by, cx.names);
    return html`<button type="button" class="dr-h-choice" data-act="${HOST_ACT.setResult}" data-pod="${now.pod.id}" data-round="${sheet.round}" data-player="${player}" data-value="${key.key}">${lead} ${scoreWords(match, result, cx.names)}${source === '' ? null : ` (${source})`}</button>`;
  };
  return html`${sheetHead(L.settleHead)}<p class="dr-h-lead">Pod ${now.pod.table}, round ${sheet.round}, match ${match.table ?? ''}</p><div class="dr-h-choices">${choice('Keep', stored, match.reportedBy)}${choice('Use', dispute.result, dispute.by)}<button type="button" class="dr-h-choice" data-act="${HOST_ACT.result}" data-pod="${now.pod.id}" data-round="${sheet.round}" data-player="${match.a}">${L.somethingElse}</button></div><p class="dr-h-actions">${closeButton(L.cancel)}</p>`;
}

const HOW_WORDS: Readonly<Record<string, string>> = { join: 'joined', reattach: 'picked the name again', create: 'made with the draft' };

function playerSheet(cx: Cx, playerId: PlayerId): Safe {
  const hostPlayer = cx.host.players.find((item) => item.id === playerId) ?? null;
  const name = playerName(cx.names, playerId);
  if (hostPlayer === null) return html`${sheetHead(name)}<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  const phones = hostPlayer.holds.filter((hold) => hold.releasedAt === null);
  const flight = openFlight(cx.host);
  const entry = flight?.entries.find((item) => item.playerId === playerId) ?? null;
  const canRank = cx.live && flight !== null && entry !== null && cx.snap.cubes.length > 1;
  const waiting = cx.live && waitingPlayers(cx.snap).includes(playerId);
  const phoneRows =
    phones.length === 0
      ? html`<p class="dr-hint">${L.noPhones}</p>`
      : html`<ul class="dr-h-phones" role="list">${phones.map((hold) => {
          const made = timeText(parse(hold.createdAt));
          const seen = timeText(parse(hold.seenAt));
          const facts = [hold.platform === '' ? 'A device' : hold.platform, HOW_WORDS[hold.how] ?? '', made === '' ? '' : `at ${made}`].filter((text) => text !== '').join(', ');
          return html`<li class="dr-h-phones__row"><p class="dr-h-phones__facts">${facts}${seen === '' ? null : `. Last used ${seen}`}.${hold.contested ? html` <span class="dr-chip dr-chip--warn">${ICON.alert}${L.needsConfirming}</span>` : null}</p>${
            cx.live
              ? html`<p class="dr-h-actions">${hold.contested ? button(HOST_ACT.confirmHold, L.confirmPhone, { id: hold.id }, 'main') : null}${button(HOST_ACT.removeHold, L.removePhone, { id: hold.id }, 'quiet')}</p>`
              : null
          }</li>`;
        })}</ul>`;
  const rename = renameItem(cx, playerId);
  const tools = !cx.live
    ? rename === null
      ? null
      : html`<div class="dr-h-menu">${rename}</div>`
    : html`<div class="dr-h-menu">${canRank ? html`<button type="button" class="dr-h-menu__item" data-act="${HOST_ACT.ballotOpen}" data-player="${playerId}">${entry?.hasBallot ? L.changeRanking : L.enterRanking}</button>` : null}${
        waiting ? html`<button type="button" class="dr-h-menu__item" data-act="${HOST_ACT.late}" data-player="${playerId}">${L.seatLate}</button>` : null
      }${placeMenuItems(cx, playerId)}${rename}<button type="button" class="dr-h-menu__item" role="switch" aria-checked="${hostPlayer.locked ? 'true' : 'false'}" data-act="${HOST_ACT.lockPlayer}" data-player="${playerId}" data-value="${hostPlayer.locked ? 'off' : 'on'}"><span>${hostPlayer.locked ? L.unlock : L.lock}</span><span class="dr-h-switch__state">${hostPlayer.locked ? L.locked : L.off}</span></button></div><p class="dr-hint">${L.lockHint}</p>`;
  return html`${sheetHead(name)}<h4 class="dr-h-sub">${L.phones}</h4>${phoneRows}${tools}<p class="dr-hint">${L.noPhoneHelp}</p><p class="dr-h-actions">${closeButton()}</p>`;
}

function ballotSheet(cx: Cx, sheet: Extract<HostSheet, { kind: 'ballot' }>): Safe {
  const name = playerName(cx.names, sheet.playerId);
  const flight = cx.host.flights.find((item) => item.id === sheet.flightId) ?? null;
  const entry = flight?.entries.find((item) => item.playerId === sheet.playerId) ?? null;
  const ballot = cx.model.ui.ballot ?? { ranking: [], avoid: [] };
  return html`${sheetHead(`Ranking for ${name}`)}${rankEditor(cx.snap.cubes, ballot, cx.model.library, { actPrefix: 'h' })}<p class="dr-h-actions">${button(HOST_ACT.ballotSave, L.saveRanking, {}, 'main')}${entry?.hasBallot ? button(HOST_ACT.ballotClear, L.clearRanking) : null}${closeButton(L.cancel)}</p>`;
}

function fireSheet(cx: Cx, sheet: Extract<HostSheet, { kind: 'fire' }>): Safe {
  const flight = cx.host.flights.find((item) => item.id === sheet.flightId) ?? null;
  if (flight === null || (flight.status !== 'open' && flight.status !== 'staged')) {
    return html`${sheetHead(L.seatEveryone)}<p>${hostMessageFor({ error: 'fired' }, cx.model.nowMs)}</p><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  }
  const staged = flight.status === 'staged';
  // A plan another engine version made cannot be seated (409 `restage`): the one exit is back to open.
  if (staged && flight.proposal !== null && flight.proposal.engine !== DRAFTS_ENGINE_VERSION) {
    return html`${sheetHead(L.planHead)}${fireSheetExtras(cx, flight) ?? warn(L.planOld)}<p class="dr-h-actions">${closeButton(L.cancel, true)}${cx.live ? button(HOST_ACT.unstage, L.backToOpen, { id: flight.id }) : null}</p>`;
  }
  const preview = cx.model.preview;
  const tables = staged ? (flight.proposal?.seating.tables ?? []) : preview !== null && preview.ok ? preview.result.seating.tables : [];
  const notes = staged ? (flight.proposal?.staged.notes ?? []) : preview !== null && preview.ok ? preview.result.notes : [];
  const changed = sheet.changed;
  const since: string[] = [];
  if (changed !== null) {
    if (changed.joined.length > 0) since.push(`${listText(changed.joined.map((id) => playerName(cx.names, id)))} joined.`);
    if (changed.left.length > 0) since.push(`${count(changed.left.length, 'player', 'players')} left.`);
    if (changed.reranked.length > 0) since.push(`${listText(changed.reranked.map((id) => playerName(cx.names, id)))} changed a ranking.`);
  }
  const sinceLine = since.length === 0 ? null : warn(`${L.sinceYouLooked} ${since.join(' ')}`);
  if (tables.length === 0) {
    const why = preview !== null && !preview.ok ? (preview.error === 'out-of-date' || preview.error === 'no-input' ? preview.message : hostMessageFor({ error: preview.error, from: 'stage' }, cx.model.nowMs)) : L.previewWait;
    return html`${sheetHead(L.seatEveryone)}${sinceLine}${warn(why)}<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  }
  const seats = tables.reduce((sum, table) => sum + table.seats.length, 0);
  const cubes = listText(tables.map((table) => cubeName(cx.names, table.cubeId)));
  const lines = notes.map((item) => noteText(item, cx.names)).filter((text) => text !== '');
  const stuck = sheet.staleCount >= 2;
  const doorFirst = stuck && changed !== null && changed.joined.length > 0 && cx.host.door.open;
  const rankingsOnly = stuck && !doorFirst && changed !== null && changed.reranked.length > 0;
  // M2: a plan with a block cannot be seated (409 `blocked`), so the sheet lists the blocks and offers no start.
  const review = staged ? (cx.model.review ?? null) : null;
  const blocked = review !== null && review.ok && review.check.blocks.length > 0;
  const go = blocked ? null : staged && flight.stale ? button(HOST_ACT.fireForce, L.startAnyway, { id: flight.id }, 'main') : button(HOST_ACT.fireYes, L.seatEveryone, { id: flight.id }, 'main');
  return html`${sheetHead(`Seat ${count(seats, 'player', 'players')} at ${count(tables.length, 'pod', 'pods')}: ${cubes}.`)}${sinceLine}${staged && flight.stale ? warn(L.planStale) : null}<ul class="dr-h-firelist" role="list">${tables.map(
    (table) => html`<li><strong>Pod ${table.table}</strong> ${cubeName(cx.names, table.cubeId)}, ${count(table.seats.length, 'player', 'players')}</li>`,
  )}</ul>${lines.length === 0 ? null : html`<ul class="dr-h-notes">${lines.map((text) => html`<li>${text}</li>`)}</ul>`}<p>${L.cannotUndo}</p>${rankingsOnly ? warn(L.rankingsMoving) : null}${staged ? fireSheetExtras(cx, flight) : null}<p class="dr-h-actions">${closeButton(L.cancel, true)}${go}${
    doorFirst ? button(HOST_ACT.shutAndFire, L.shutFirst, { id: flight.id }) : null
  }${staged ? button(HOST_ACT.unstage, L.backToOpen, { id: flight.id }, 'quiet') : null}</p>`;
}

function confirmSheet(cx: Cx | null, sheet: Extract<HostSheet, { kind: 'confirm' }>): Safe {
  const args = sheet.args;
  // Without the host part only "Forget this link" can be asked: the dead-link screen offers it.
  if (cx === null) {
    if (sheet.act !== HOST_ACT.forgetLinkYes) return html`<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
    return html`${sheetHead(L.forgetHead)}<p>${L.forgetBody}</p><p class="dr-h-actions">${closeButton(L.cancel, true)}${button(sheet.act, L.forgetYes, {}, 'ghost')}</p>`;
  }
  const pod = cx.pods.find((now) => now.pod.id === args.pod) ?? null;
  const podWords = pod === null ? 'this pod' : `pod ${pod.pod.table}`;
  let head: string = L.sure;
  let body = '';
  let yes: string = L.yes;
  switch (sheet.act) {
    case HOST_ACT.removeHoldYes: {
      const owner = cx.host.players.find((player) => player.holds.some((hold) => hold.id === args.id)) ?? null;
      const name = owner === null ? 'This name' : playerName(cx.names, owner.id);
      head = 'Remove this phone?';
      body = `${name} is then locked, so no new phone can pick the name up until a host unlocks it.`;
      yes = 'Remove it';
      break;
    }
    case HOST_ACT.newCodeYes:
      head = 'Make a new code?';
      body = 'The old QR and code stop working at once. Printed sheets too. People already in stay in.';
      yes = 'Make a new code';
      break;
    case HOST_ACT.removePlayersYes: {
      const picked = cx.model.ui.picked.filter((id) => cx.snap.players.some((player) => player.id === id));
      head = `Remove ${count(picked.length, 'player', 'players')} from the draft?`;
      body = `${listText(picked.map((id) => playerName(cx.names, id)))}. They can join again while the door is open.`;
      yes = 'Remove';
      break;
    }
    case HOST_ACT.resetClockYes:
      head = `Reset the clock at ${podWords}?`;
      body = 'It goes back to its full length and waits for Start.';
      yes = 'Reset clock';
      break;
    case HOST_ACT.undoRoundYes:
      head = `Take back round ${args.round ?? ''} at ${podWords}?`;
      body = `Round ${args.round ?? ''}'s pairings and results are thrown away.`;
      yes = `Take back round ${args.round ?? ''}`;
      break;
    case HOST_ACT.reopenPodYes:
      head = `Reopen ${podWords}?`;
      body = 'Its standings stop being final until you finish it again. Change the result, then finish the pod.';
      yes = 'Reopen pod';
      break;
    case HOST_ACT.forgetLinkYes:
      head = L.forgetHead;
      body = L.forgetBody;
      yes = L.forgetYes;
      break;
    default: {
      // M2: the plan, fix and links lanes each have the words of their own questions.
      const words = planConfirm(cx, sheet.act, args) ?? fixConfirm(cx, sheet.act, args) ?? linksConfirm(cx, sheet.act, args);
      // Not a question this page asks: nothing to confirm, so only the way out.
      if (words === null) return html`${sheetHead(head)}<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
      head = words.head;
      body = words.body;
      yes = words.yes;
    }
  }
  return html`${sheetHead(head)}${body === '' ? null : html`<p>${body}</p>`}<p class="dr-h-actions">${closeButton(L.cancel, true)}${button(sheet.act, yes, args, 'ghost')}</p>`;
}

function dropSheet(cx: Cx, sheet: Extract<HostSheet, { kind: 'drop' }>): Safe {
  const name = playerName(cx.names, sheet.playerId);
  const pod = cx.pods.find((now) => now.pod.id === sheet.podId) ?? null;
  const args = { pod: sheet.podId, player: sheet.playerId };
  const where = pod === null ? '' : ` from pod ${pod.pod.table}`;
  const yes = sheet.askWon
    ? html`${button(HOST_ACT.dropPlayerYes, L.noGames, { ...args, value: '0' })}${button(HOST_ACT.dropPlayerYes, L.oneGame, { ...args, value: '1' })}`
    : button(HOST_ACT.dropPlayerYes, `Drop ${name}`, { ...args, value: '0' });
  return html`${sheetHead(`Drop ${name}${where}?`)}<p>${sheet.askWon ? 'Their open match goes to the opponent.' : 'They are not paired again.'} You can bring them back later.</p>${sheet.askWon ? html`<p class="dr-h-lead">${L.wonAsk}</p>` : null}<p class="dr-h-actions">${closeButton(L.cancel, true)}${yes}</p>`;
}

function draftClockSheet(cx: Cx, sheet: Extract<HostSheet, { kind: 'draft-clock' }>): Safe {
  const pods = cx.pods.filter((now) => sheet.podIds.includes(now.pod.id));
  const where = pods.length === 0 ? '' : pods.length === 1 ? `Pod ${pods[0].pod.table}` : `Pods ${listText(pods.map((now) => String(now.pod.table)))}`;
  const args: Record<string, string> = sheet.podIds.length === 1 ? { pod: sheet.podIds[0] } : { id: sheet.podIds.join(',') };
  return html`${sheetHead(L.draftClockHead)}${where === '' ? null : html`<p class="dr-h-lead">${where}</p>`}<div class="dr-h-minutes">${[45, 60, 75, 90].map(
    (minutes) => html`<button type="button" class="dr-h-minute" data-act="${HOST_ACT.draftClockYes}"${argAttrs({ ...args, value: String(minutes) })}><span class="dr-h-minute__n">${minutes}</span> min</button>`,
  )}</div><p class="dr-h-actions">${closeButton(L.cancel)}</p>`;
}

function closeSheet(cx: Cx, sheet: Extract<HostSheet, { kind: 'close' }>): Safe {
  if (cx.host.role !== 'host') return html`${sheetHead(L.closeDraft)}<p>${L.cannotClose}</p><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  const open = closeBlockers(cx.snap);
  const moved = open.join('|') !== sheet.open.join('|');
  return html`${sheetHead(L.closeHead)}${moved ? warn(L.closeMoved) : null}${
    open.length === 0 ? null : html`<div class="dr-h-closeopen"><p><strong>${L.closeOpenHead}</strong></p><ul>${open.map((line) => html`<li>${line}</li>`)}</ul><p>${L.closePlayers}</p></div>`
  }<p>${L.closeDoes}</p><p class="dr-h-actions">${closeButton(L.keepOpen, true)}${button(HOST_ACT.closeYes, open.length === 0 ? L.closeYes : L.closeAnyway)}</p>`;
}

function linkSheet(cx: Cx): Safe {
  const link = typeof cx.model.hostLink === 'string' && cx.model.hostLink !== '' ? cx.model.hostLink : null;
  if (link === null) return html`${sheetHead(L.linkHead)}<p>${L.linkNone}</p><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  const picture = qrPicture(link, 'QR code of your host link');
  return html`${sheetHead(L.linkHead)}<p>${L.linkWarn}</p>${picture === null ? null : qrCard(picture, { code: null, caption: 'Scan with the second device' })}<p class="dr-h-link">${link}</p><p class="dr-h-actions">${button(HOST_ACT.copyLink, L.copyLink, {}, 'main')}${button(HOST_ACT.shareLink, L.shareLink)}${closeButton()}</p>`;
}

function scanSheet(cx: Cx): Safe {
  const door = cx.host.door;
  const picture = door.key === null ? null : qrPicture(joinLink(cx.model.origin, cx.snap.draft.slug, door.key), `QR code to join ${cx.snap.draft.title}`);
  const inside = picture === null ? html`<p class="dr-code">${door.code ?? ''}</p>` : qrCard(picture, { code: door.code, caption: shortAddress(cx.model.origin) });
  return html`<button type="button" class="dr-h-scan" data-act="${HOST_ACT.closeSheet}" aria-label="${L.tapToLeave}"><span class="dr-h-scan__head">${L.scanHead}</span>${inside}<span class="dr-h-scan__leave">${L.tapToLeave}</span></button>`;
}

function lateSheet(cx: Cx, playerId: PlayerId): Safe {
  const name = playerName(cx.names, playerId);
  const pods = cx.pods.filter((now) => now.stage !== 'finished');
  return html`${sheetHead(`Seat ${name} at a pod`)}${warn(L.lateWarn)}<div class="dr-h-choices">${pods.map(
    (now) =>
      html`<button type="button" class="dr-h-choice" data-act="${HOST_ACT.lateTo}" data-pod="${now.pod.id}" data-player="${playerId}">Pod ${now.pod.table}, ${cubeName(cx.names, now.pod.cubeId)}, ${count(now.pod.state.players.length, 'player', 'players')}</button>`,
  )}</div><p class="dr-h-actions">${closeButton(L.cancel, true)}</p>`;
}

function heldSheet(model: HostModel, id: string): Safe {
  const write = model.pending.find((item) => item.id === id) ?? null;
  if (write === null) return html`${sheetHead(L.heldHead)}<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  return html`${sheetHead(L.heldHead)}<p class="dr-h-lead">${write.label}</p>${write.state === 'held' ? null : html`<p class="dr-hint">${L.stillGoing}</p>`}<p class="dr-h-actions">${button(HOST_ACT.sendNow, L.sendNow, { id: write.id }, 'main')}${button(HOST_ACT.discard, L.discard, { id: write.id })}</p>`;
}

function sheetPart(model: HostModel, cx: Cx | null): Safe | null {
  const sheet = model.ui.sheet;
  if (sheet === null) return null;
  if (sheet.kind === 'held') return html`<div class="dr-h-sheet dr-stack">${heldSheet(model, sheet.id)}</div>`;
  if (cx === null) return sheet.kind === 'confirm' && sheet.act === HOST_ACT.forgetLinkYes ? html`<div class="dr-h-sheet dr-stack">${confirmSheet(null, sheet)}</div>` : null;
  const body = ((): Safe => {
    // M2: the sheets of the plan, the pod fixes and the links are drawn by their own files.
    const extra = planSheet(cx, sheet) ?? fixSheet(cx, sheet) ?? linksSheet(cx, sheet);
    if (extra !== null) return extra;
    switch (sheet.kind) {
      case 'fire':
        return fireSheet(cx, sheet);
      case 'result':
        return resultSheet(cx, sheet);
      case 'settle':
        return settleSheet(cx, sheet);
      case 'player':
        return playerSheet(cx, sheet.playerId);
      case 'ballot':
        return ballotSheet(cx, sheet);
      case 'confirm':
        return confirmSheet(cx, sheet);
      case 'drop':
        return dropSheet(cx, sheet);
      case 'draft-clock':
        return draftClockSheet(cx, sheet);
      case 'close':
        return closeSheet(cx, sheet);
      case 'link':
        return linkSheet(cx);
      case 'scan':
        return scanSheet(cx);
      case 'late':
        return lateSheet(cx, sheet.playerId);
      case 'screen-link':
        // M3. The note is said once, by the wrapper below. The link itself is never drawn: host.ts builds it at the tap.
        return screenLinkSheet({ slug: cx.snap.draft.slug, hasDoor: cx.live && cx.host.door.key !== null && cx.host.door.code !== null, note: null });
      default:
        return html`<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
    }
  })();
  // A refusal that lands while a sheet is open is said inside it, since the dialog covers the page.
  return sheet.kind === 'scan' ? html`<div class="dr-h-sheet dr-h-sheet--scan">${body}</div>` : html`<div class="dr-h-sheet dr-stack">${note(model.ui.note)}${body}</div>`;
}

// ---------- the whole page ----------

/** True when a drawn part places the holder of a nested part. */
function holds(part: Safe | null, name: string): boolean {
  return part !== null && part.html.includes(`data-part="${name}"`);
}

/** The public view alone, so nothing of `host` or `me` can reach paper even by a later mistake in the print file. */
function publicOnly(snap: Snapshot): PublicView {
  const { host: _host, me: _me, ...view } = snap;
  void _host;
  void _me;
  return view;
}

/**
 * Every part of the host console for one model. A part's string depends only on what that part shows, so the
 * painter rewrites a part only when its own content changed. Without the host part of a snapshot (no link, a dead
 * link, a frozen draft) the console shows the way out and no control.
 */
export function renderHost(model: HostModel): Parts {
  const snap = model.snapshot;
  const parts: Record<string, Safe | null> = {
    top: topPart(model),
    banner: bannerPart(model),
    strip: null,
    main: null,
    side: null,
    status: statusPart(model),
    nav: null,
    sheet: null,
    'door.qr': null,
    'door.add': null,
    'seats.plan': null,
    'seats.add': null,
    'sheet.form': null,
    'lost.rescue': null,
    'lost.key': null,
    'lost.take': null,
  };
  if (snap === null || snap.host === null || snap.host === undefined || snap.draft.status === 'frozen') {
    const lost = lostMain(model);
    parts.main = lost;
    parts.sheet = sheetPart(model, null);
    // The take-over forms read UI state only. Each is drawn exactly when the screen holds its holder.
    if (holds(lost, 'lost.rescue')) parts['lost.rescue'] = rescueFormPart(model);
    if (holds(lost, 'lost.key')) parts['lost.key'] = rescueKeyPart(model);
    if (holds(lost, 'lost.take')) parts['lost.take'] = takeOverPart(model);
    return parts;
  }
  const names = namesOf(snap);
  const items = attention(snap, names, model.nowMs, model.ui.hidden);
  const cx: Cx = {
    model,
    snap,
    host: snap.host,
    names,
    live: snap.draft.status === 'live',
    items,
    card: hostNow(snap, names, items, model.nowMs),
    pods: snap.pods.map((pod) => podNow(pod, model.nowMs)),
    me: snap.me?.playerId ?? null,
    seatsOut: snap.pods.length > 0,
  };
  parts.strip = stripPart(cx);
  parts.nav = navPart(model, cx);
  parts.side = html`<div class="dr-h-side dr-stack">${nowPanel(cx)}</div>`;
  parts.sheet = sheetPart(model, cx);
  // The fields of a sheet are drawn from UI state alone, in the holder the sheet places, so a poll never replaces them.
  if (parts.sheet !== null && holds(parts.sheet, 'sheet.form')) parts['sheet.form'] = fixForm(model) ?? linksForm(model);
  // M3: the print view (v=print) takes the main area. It is handed the public view and the door, never the host part.
  const print = model.ui.print ?? null;
  if (print !== null) {
    const door = cx.host.door;
    parts.main = html`${note(model.ui.note)}${printView({
      view: publicOnly(snap),
      version: snap.version,
      door: cx.live && door.key !== null && door.code !== null ? { key: door.key, code: door.code } : null,
      origin: model.origin,
      nowMs: model.nowMs,
      pick: print,
    })}`;
    return parts;
  }
  switch (model.ui.tab) {
    case 'door':
      parts.main = doorMain(cx);
      parts['door.qr'] = doorQrPart(cx);
      // Drawn from UI state alone, so a poll never replaces the field. Only a live draft takes new players.
      parts['door.add'] = cx.live ? doorAddPart(model) : null;
      break;
    case 'players':
      parts.main = playersMain(cx);
      break;
    case 'seats': {
      const flight = cx.seatsOut ? null : openFlight(cx.host);
      if (flight === null) parts.main = podsMain(cx);
      else {
        parts.main = seatsMain(cx.live);
        parts['seats.plan'] = seatsPlanPart(cx, flight);
        parts['seats.add'] = cx.live ? seatsAddPart(model) : null;
      }
      break;
    }
    case 'more':
      parts.main = moreMain(cx);
      break;
    default:
      parts.main = nowMain(cx);
      break;
  }
  return parts;
}
