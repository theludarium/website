// Every player view of the Cube drafts pages (lane D), and its own labels. A pure function from the model to named
// parts of safe HTML. The outer slots are `top`, `banner`, `main`, `status`, `tabs` and `sheet`. Nested parts are
// empty `data-part` holders that `main` places and the painter fills by itself:
//   home.code   the door code box and Go. UI state only, so a poll never replaces the field.
//   home.paste  the paste-a-link box. UI state only.
//   home.mine   the Continue card and My drafts.
//   home.install  M3: the install card, on the home view only.
//   join.head   the draft title and the player count. Polled. The open door reuses it, so the card around the
//               code box holds only holders and a poll never replaces the field. The watch view shows it too.
//   join.form   the name field and its buttons. UI state only.
//   now.clock   the clock of the pod on screen. It changes with the time, so it never drags `main` along.
//   me.rename   the new name field of the rename sheet (M2). UI state only; its holder sits in `sheet`.
// A nested part is null when its holder is not on screen. Every string goes through `html`. Rankings, avoid marks
// and seat reasons are drawn only from `me`, never from the host part of a snapshot.
// Spec: docs/drafts/PAGES.md sections 3, 5, 11, 14 and 15.
import type { PublicCube } from '../../cube-library.ts';
import { cleanDoorCode } from '../codes.ts';
import { readResult } from '../pod-read.ts';
import { DRAFT_LIMITS, DRAFT_MESSAGES } from '../shared.ts';
import type { PodView, Snapshot } from '../shared.ts';
import type { MatchResult, Names, PlayerId, ResultInput } from '../types.ts';
import { cleanHandle } from '../validate.ts';
import { reasonText } from '../words.ts';
import { PLAYER_ACT, SCORE_KEYS } from './acts.ts';
import { DRAFTS_APP, PAGES } from './app.ts';
import { clockNow } from './clock.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import type { Pending, PlayerField, PlayerModel, PlayerSheet } from './model.ts';
import { installCard, installLine, installMenuItem, installSheet } from './render-install.ts';
import { leaveSheet, lostHostLink, meExtras, renameForm, renameSheet, renameToButton } from './render-player-me.ts';
import { clockFace, cubeCard, emptyTable, lateJoiners, ownerLine, pairings, podTable, rankEditor, scorePad, seatList, standingsTable } from './render-pod.ts';
import { recordHead, roundHistory } from './render-record.ts';
import { routeHash } from './route.ts';
import { ballotShown, myMatch, mySeat, namesOf, roundFacts, standingsFor } from './select.ts';
import { myResultText, timeText } from './text.ts';

/** Outer slots plus dotted nested parts (section 14). */
export type Parts = Readonly<Record<string, Safe | null>>;

/** The player page's own labels. */
export const PLAYER_LABEL = {
  // The frame
  opening: 'Opening the draft',
  troubleTitle: DRAFTS_APP.name,
  openingLine: 'One moment. Finding the draft.',
  practice: 'Practice',
  you: 'You',
  asideMore: 'More of this draft',
  asideCubes: 'The Cubes',
  asidePods: 'Other pods',
  host: 'Host',
  tabNow: 'Now',
  tabPod: 'Pod',
  tabStandings: 'Standings',
  tabCubes: 'Cubes',
  close: 'Close',
  back: 'Back',
  // Banners
  resting: 'Drafts are resting. What you see may be old. Your changes are saved on this phone.',
  offline: 'You are offline.',
  reconnecting: 'Reconnecting.',
  closed: 'This draft is closed. Results stay here.',
  frozen: 'Final record. This draft is closed and results stay here.',
  contested: 'A host needs to confirm this phone. Until then you can see pairings and send results. Your ranking and seat notes stay hidden.',
  // Home
  joinHead: 'Join a draft',
  codeLabel: 'Door code',
  codeHint: '5 symbols, from a host or the screen in the room.',
  codeRule: 'Codes use the digits 2 to 9 and consonants, never 0, 1, O, I, L or another vowel. Type the code in this box, not in the address.',
  go: 'Go',
  continueHead: 'Continue',
  mineHead: 'My drafts',
  open: 'Open',
  remove: 'Remove',
  live: 'Live',
  closedChip: 'Closed',
  finalChip: 'Final',
  hostChip: 'You host',
  tryHead: 'Try it',
  tryLine: 'Rank three Cubes and watch where you sit among 11 other players. It runs on this phone and sends nothing.',
  tryButton: 'Try the demo',
  point1: 'No account. A name is all it takes.',
  point2: 'Your ranking stays between you and the hosts.',
  point3: 'Works in any browser, on any phone.',
  hosting: 'Hosting?',
  hostingLink: 'Start a draft',
  pasteHead: 'Paste a link',
  pasteLabel: 'A draft link someone sent you',
  // Join
  joinFinding: 'Finding the draft',
  nameLabel: 'Your name',
  nameHint: '2 to 24 characters. It shows to everyone in this draft.',
  join: 'Join',
  pickName: 'Already in on another phone? Pick your name',
  watch: 'Just watch',
  seatsOut: 'You can still join. A host will fit you in.',
  doorShut: 'The door is shut. Ask a host to open it or add you by name.',
  doorHead: 'Type the door code to join',
  pickHead: 'Pick your name',
  thatsMe: "That's me",
  nobody: 'Nobody is in this draft yet.',
  otherName: 'Use another name',
  // Trouble
  gone: 'This draft is not here any more. Practice drafts and drafts that never started are cleared away.',
  notSetUp: 'Drafts are not set up on this site yet.',
  preview: 'This preview address cannot use drafts.',
  gallery: 'See every screen in the gallery',
  unavailable: 'Drafts are not working right now. Trying again.',
  home: 'Back to drafts home',
  // Rank
  seatSoon: 'A host will seat everyone soon.',
  staged: 'A host is planning seats. Changes still count until seats go out.',
  hostFilled: 'A host filled this in for you. Change it if you like.',
  hostAlso: 'A host also entered a ranking for you. Yours will replace it when it saves.',
  private: 'Only you and the hosts see your ranking.',
  saving: 'Saving',
  notSaved: 'Not saved yet. Keep this page open.',
  showHost: 'Show a host',
  needsConfirming: 'needs confirming',
  notYou: 'Not you? Let go of this name',
  // Seats
  waitSeat: 'Seats are out and you do not have one yet.',
  waitLate: 'You joined after seats went out.',
  waitFit: 'A host will fit you in.',
  waitSoon: 'A host will seat you soon.',
  why: 'Why this seat',
  whyPrivate: 'Only you and the hosts see this.',
  seePod: 'See the pod',
  // Rounds
  sending: 'Sending',
  sendingResult: 'Sending your result',
  notSent: 'Not sent yet. Keep this page open.',
  tryAgain: 'Try again',
  sentByYou: 'Sent by you.',
  noTap: 'No tap is needed to accept.',
  change: 'Change',
  notRight: 'Not right?',
  differ: 'Scores differ',
  talk: 'Talk it over. One of you can change your score, or ask a host.',
  changeMine: 'Change my score',
  hostSettles: 'A host will settle this.',
  bye: 'You have the bye this round. It counts as a 2-0 win.',
  sitOut: 'You sit out this round. You play from the next one.',
  timeUp: 'Finish as a host calls it.',
  inStep: 'In step with the room.',
  behind: 'Reconnecting. The clock may be behind.',
  clockChanged: 'A host changed the clock.',
  podDone: 'This pod is finished.',
  // Tabs
  noPods: 'No pods yet. Seats go out when a host seats everyone.',
  drafting: 'Drafting',
  finished: 'Finished',
  thisPod: 'This pod',
  wholeEvent: 'Whole event',
  final: 'Final',
  soFar: 'So far',
  noCubes: 'No Cubes yet. A host is adding them.',
  watching: 'You are watching this draft.',
  joinNow: 'Join this draft',
  joinNowHint: 'Watching sends nothing. Join to rank the Cubes and get a seat.',
  // Sheets
  wake: 'Keep screen on',
  on: 'On',
  off: 'Off',
  dropOut: 'Drop out',
  hostConsole: 'Host console',
  phoneHelp: 'Someone else needs this phone',
  releaseHead: 'Let go of this name?',
  releaseYes: 'Let go',
  keep: 'Keep it',
  dropHead: 'Drop out?',
  dropLine: 'Your record stays. If you have an open match, it goes to your opponent.',
  dropAsk: 'Did you win a game in this match?',
  dropNone: 'Drop, I won no games',
  dropOne: 'Drop, I won one game',
  cancel: 'Cancel',
  send: 'Send result',
  scoreGone: 'That match is not open any more.',
  otherScoreHead: 'Another score',
  gamesWon: 'Games I won',
  gamesLost: 'Games I lost',
  gamesDrawn: 'Drawn games',
  badScore: 'That score does not fit a best of three match.',
  padHead: 'Change the score',
  phoneHead: 'Someone else needs this phone',
  phoneLine: 'One browser holds one player in a draft. There are three ways around that, best first.',
  onePlayer: 'One phone holds one player in a draft.',
  phone1: 'Open a private window and scan the code there. It joins as a new phone, and this tab stays as it is.',
  phone2: 'Your opponent can send the result. One report is enough for a match.',
  phone3: 'A host can send it for you.',
  heldHead: 'This was not sent',
  sendNow: 'Send it now',
  discard: 'Discard',
  stillGoing: 'Still trying to send this.',
} as const;

const L = PLAYER_LABEL;

type Me = NonNullable<Snapshot['me']>;
type Tab = PlayerModel['ui']['tab'];

/** What every view reads, worked out once per render. */
type Ctx = { model: PlayerModel; snap: Snapshot; names: Names; me: Me | null; myName: string; live: boolean };

// ---------- small tools ----------

const ICON = {
  now: raw('<svg class="dr-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5.5l3.5 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'),
  pod: raw('<svg class="dr-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 3.5h10l5 8.5-5 8.5H7L2 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/></svg>'),
  standings: raw('<svg class="dr-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 20V11M12 20V4M20 20v-6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>'),
  cubes: raw('<svg class="dr-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="4" y="6" width="12" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 3h10a2 2 0 0 1 2 2v13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'),
  lock: raw('<svg class="dr-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="10.5" width="14" height="10" rx="2" fill="currentColor"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>'),
  alert: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 2.5l8.5 15h-17z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8v4.5M10 15v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'),
} as const;

const nameOf = (names: Names, id: PlayerId): string => names.players.get(id) || id;

/** '1st', '2nd', '3rd', '4th', '11th'. */
function nth(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A sentence with its full stop, whether or not the words came with one. */
const stop = (text: string): string => (/[.?!]$/.test(text) ? text : `${text}.`);

/** '9:41:07 pm' in the device's zone, for the reconnecting line. Empty for a time that is not a number. */
function secondsText(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '';
  const date = new Date(ms);
  const hours = date.getHours();
  if (Number.isNaN(hours)) return '';
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${hours % 12 === 0 ? 12 : hours % 12}:${two(date.getMinutes())}:${two(date.getSeconds())} ${hours < 12 ? 'am' : 'pm'}`;
}

/** A result with both players named, the `first` side first: 'Juniper 2, Okafor 1'. */
export function scoreLine(result: MatchResult, first: 'a' | 'b', a: string, b: string): string {
  if (result.how === 'intentional-draw') return 'Agreed draw';
  const winner = result.winner === 'a' ? a : result.winner === 'b' ? b : '';
  const loser = result.winner === 'a' ? b : result.winner === 'b' ? a : '';
  const tail = result.how === 'conceded' && loser !== '' ? `, ${loser} conceded` : result.how === 'dropped' && loser !== '' ? `, ${loser} dropped` : '';
  if (result.games !== null) {
    const [n1, g1, n2, g2] = first === 'a' ? [a, result.games.a, b, result.games.b] : [b, result.games.b, a, result.games.a];
    return `${n1} ${g1}, ${n2} ${g2}${result.games.drawn > 0 ? `, ${count(result.games.drawn, 'drawn game', 'drawn games')}` : ''}${tail}`;
  }
  if (result.winner === 'draw') return 'Draw, no games finished';
  if (result.winner === 'neither') return 'Both players lost';
  return `${winner} won${tail}`;
}

const note = (text: string | null): Safe | null => (text === null || text === '' ? null : html`<p class="dr-p-note" role="status">${text}</p>`);

const warn = (text: string): Safe => html`<p class="dr-p-warn">${ICON.alert}<span>${text}</span></p>`;

const closeButton = (label: string = L.close, safe = false): Safe =>
  html`<button type="button" class="button button--ghost" data-act="${PLAYER_ACT.closeSheet}"${safe ? raw(' autofocus') : null}>${label}</button>`;

const pendingOf = (model: PlayerModel, kind: string): Pending | null => model.pending.find((write) => write.kind === kind) ?? null;
const stuck = (write: Pending | null): boolean => write !== null && (write.state === 'waiting' || write.state === 'held');

/** True when the phone asks to save data: Cube pictures are skipped and the hex tiles stand in (section 5.5). */
const saving = (model: PlayerModel): boolean => model.saveData === true;

function libraryOf(model: PlayerModel, cube: Snapshot['cubes'][number]): PublicCube | null {
  return cube.libraryId === null || model.library === null ? null : (model.library.get(cube.libraryId) ?? null);
}

const podDone = (pod: PodView): boolean => pod.state.finished || pod.status === 'finished';

/** The pod this player's screens are about, or null. */
function myPod(cx: Ctx): PodView | null {
  const phase = cx.model.phase;
  if (phase.kind === 'seat' || phase.kind === 'round' || phase.kind === 'between' || phase.kind === 'done') {
    const pod = cx.snap.pods.find((item) => item.id === phase.podId);
    if (pod !== undefined) return pod;
  }
  return cx.me === null ? null : (mySeat(cx.snap)?.pod ?? null);
}

/** The pod the Pod and Standings tabs show: the picked one, else the player's own, else the first. */
function shownPod(cx: Ctx): PodView | null {
  const picked = cx.model.ui.podId === null ? undefined : cx.snap.pods.find((pod) => pod.id === cx.model.ui.podId);
  return picked ?? myPod(cx) ?? cx.snap.pods[0] ?? null;
}

const seatsOut = (snap: Snapshot): boolean => snap.flights.some((flight) => flight.status === 'running');

// ---------- the frame: top, banner, status, tabs ----------

function topPart(model: PlayerModel, cx: Ctx | null): Safe | null {
  if (model.phase.kind === 'home') return null;
  if (cx === null) return html`<h2 class="dr-title">${model.phase.kind === 'trouble' ? L.troubleTitle : L.opening}</h2>`;
  const hostHref = `${PAGES.host}${routeHash({ slug: cx.snap.draft.slug, view: null, pod: null })}`;
  return html`<h2 class="dr-title">${cx.snap.draft.title}</h2>${cx.snap.draft.practice ? html`<span class="dr-chip dr-chip--practice">${L.practice}</span>` : null}${model.hostHere ? html`<a class="dr-p-tap" href="${hostHref}"><span class="dr-chip">${L.host}</span></a>` : null}${cx.me === null ? null : html`<button type="button" class="dr-p-tap" data-act="${PLAYER_ACT.me}"><span class="dr-chip">${L.you}: ${cx.myName}</span></button>`}`;
}

function bannerPart(model: PlayerModel, cx: Ctx | null): Safe | null {
  if (model.phase.kind === 'home') return null;
  const lines: Safe[] = [];
  if (model.net.conn === 'resting') lines.push(html`<p class="dr-p-banner__line">${L.resting}</p>`);
  if (model.net.conn === 'offline') lines.push(html`<p class="dr-p-banner__line">${L.offline}</p>`);
  if (model.net.conn === 'reconnecting') {
    const at = secondsText(model.net.lastGoodAt);
    lines.push(html`<p class="dr-p-banner__line">${L.reconnecting}${at === '' ? null : ` Last update ${at}.`}</p>`);
  }
  if (cx !== null) {
    if (cx.snap.draft.status === 'closed') lines.push(html`<p class="dr-p-banner__line">${L.closed}</p>`);
    else if (cx.snap.draft.status === 'frozen') lines.push(html`<p class="dr-p-banner__line">${L.frozen}</p>`);
    if (cx.me?.contested && cx.live) lines.push(html`<p class="dr-p-banner__line">${L.contested}</p>`);
  }
  return lines.length === 0 ? null : html`<div class="dr-p-banner">${lines}</div>`;
}

function statusPart(model: PlayerModel, cx: Ctx | null): Safe | null {
  if (cx === null || cx.me === null) return null;
  const report = pendingOf(model, 'report');
  if (report !== null) return html`<p class="dr-p-status">${stuck(report) ? L.notSent : L.sendingResult}</p>`;
  if (model.phase.kind !== 'rank' || cx.me.contested) return null;
  const ballot = pendingOf(model, 'ballot');
  if (stuck(ballot)) return html`<p class="dr-p-status">${L.notSaved}</p>`;
  if (ballot !== null || model.ui.ballot?.dirty) return html`<p class="dr-p-status">${L.saving}</p>`;
  const savedAt = model.ui.ballot?.savedAt ?? null;
  const at = savedAt === null ? '' : timeText(savedAt);
  return at === '' ? null : html`<p class="dr-p-status">Saved ${at}</p>`;
}

/** The tabs a phase shows, the first one the default. Empty where the tab bar is hidden. */
function tabsFor(model: PlayerModel): Tab[] {
  switch (model.phase.kind) {
    case 'record':
      return ['pod', 'standings', 'cubes'];
    case 'rank':
    case 'wait-seat':
    case 'seat':
    case 'round':
    case 'between':
    case 'done':
    case 'watch':
      return ['now', 'pod', 'standings', 'cubes'];
    default:
      return [];
  }
}

const TAB_WORDS: Readonly<Record<Tab, { label: string; icon: Safe }>> = {
  now: { label: L.tabNow, icon: ICON.now },
  pod: { label: L.tabPod, icon: ICON.pod },
  standings: { label: L.tabStandings, icon: ICON.standings },
  cubes: { label: L.tabCubes, icon: ICON.cubes },
};

function tabsPart(tabs: readonly Tab[], open: Tab | null): Safe | null {
  if (tabs.length === 0) return null;
  return html`${tabs.map(
    (tab) =>
      html`<button type="button" class="dr-tab" data-act="${PLAYER_ACT.tab}" data-value="${tab}"${tab === open ? raw(' aria-current="page"') : null}>${TAB_WORDS[tab].icon}<span>${TAB_WORDS[tab].label}</span></button>`,
  )}`;
}

// ---------- home ----------

function codePart(model: PlayerModel): Safe {
  const typed = model.ui.code;
  const unclean = Array.from(typed.trim()).length >= 5 && cleanDoorCode(typed) === null;
  const error = (errorAt(model) === 'code' ? model.ui.fieldError : null) ?? (unclean ? L.codeRule : null);
  return html`<div class="dr-field dr-p-code">${note(model.ui.note)}<label class="dr-label" for="dr-p-code">${L.codeLabel}</label><div class="dr-p-code__row"><input id="dr-p-code" class="dr-input dr-input--code" type="text" data-field="code" value="${typed}" maxlength="12" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="${error === null ? 'dr-p-code-hint' : 'dr-p-code-hint dr-p-code-error'}"${error === null ? null : raw(' aria-invalid="true"')} /><button type="button" class="button" data-act="${PLAYER_ACT.go}">${L.go}</button></div><p class="dr-hint" id="dr-p-code-hint">${L.codeHint}</p>${error === null ? null : html`<p class="dr-error" id="dr-p-code-error">${error}</p>`}</div>`;
}

/**
 * The field `ui.fieldError` sits under, or null with no error. The controller names it in `ui.fieldErrorAt`. A
 * model without that name falls back to the old rule: on home the paste box when it holds text and the code box is
 * empty, on the join form the name box, and the code box otherwise. A view that lacks the named field (the paste
 * box away from home, say) shows the line under the field it does have, so a refusal is never lost.
 */
function errorAt(model: PlayerModel): PlayerField | null {
  const ui = model.ui;
  if (ui.fieldError === null) return null;
  const home = model.phase.kind === 'home';
  const join = model.phase.kind === 'join';
  const named = ui.fieldErrorAt ?? null;
  if (named !== null) {
    if (join) return 'handle';
    if (named === 'pasted' && home) return 'pasted';
    return 'code';
  }
  if (join) return 'handle';
  return home && ui.pasted.trim() !== '' && ui.code.trim() === '' ? 'pasted' : 'code';
}

function pastePart(model: PlayerModel): Safe {
  const error = errorAt(model) === 'pasted' ? model.ui.fieldError : null;
  return html`<div class="dr-field dr-p-paste__field"><label class="dr-label" for="dr-p-paste">${L.pasteLabel}</label><div class="dr-p-code__row"><input id="dr-p-paste" class="dr-input" type="text" data-field="pasted" value="${model.ui.pasted}" autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go"${error === null ? null : raw(' aria-describedby="dr-p-paste-error" aria-invalid="true"')} /><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.pasteOpen}">${L.open}</button></div>${error === null ? null : html`<p class="dr-error" id="dr-p-paste-error">${error}</p>`}</div>`;
}

function statusChip(status: string): Safe {
  if (status === 'live') return html`<span class="dr-chip dr-chip--live">${L.live}</span>`;
  return html`<span class="dr-chip dr-chip--closed">${status === 'frozen' ? L.finalChip : L.closedChip}</span>`;
}

function minePart(model: PlayerModel): Safe | null {
  if (model.mine.length === 0) return null;
  const sorted = [...model.mine].sort((a, b) => b.seenAt - a.seenAt);
  const latest = sorted.find((entry) => entry.status === 'live') ?? null;
  const rows = sorted.map(
    (entry) =>
      html`<li class="dr-p-mine__row"><span class="dr-p-mine__what"><span class="dr-p-mine__title">${entry.title}</span><span class="dr-p-mine__meta">${statusChip(entry.status)}${entry.host ? html`<span class="dr-chip">${L.hostChip}</span>` : null}${entry.handle === null ? null : html`<span class="dr-p-mine__as">as ${entry.handle}</span>`}</span></span><span class="dr-p-mine__tools"><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.openDraft}" data-id="${entry.slug}" aria-label="${L.open}: ${entry.title}">${L.open}</button><button type="button" class="dr-quiet" data-act="${PLAYER_ACT.forgetDraft}" data-id="${entry.slug}" aria-label="Remove ${entry.title} from this list">${L.remove}</button></span></li>`,
  );
  return html`<div class="dr-stack">${
    latest === null
      ? null
      : html`<section class="card dr-p-continue"><p class="eyebrow">${L.continueHead}</p><h2 class="dr-p-continue__title">${latest.title}</h2>${latest.handle === null ? null : html`<p>You are in as ${latest.handle}.</p>`}<p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.openDraft}" data-id="${latest.slug}">${L.open}<span class="visually-hidden">: ${latest.title}</span></button></p></section>`
  }<section class="dr-p-mine"><h2 class="dr-p-h">${L.mineHead}</h2><ul class="dr-p-mine__list" role="list">${rows}</ul></section></div>`;
}

/** The home view. Its own string never changes with what is typed or polled, so a mounted demo is never replaced. */
function homeMain(model: PlayerModel): Safe {
  return html`<div class="dr-p-home dr-stack"><section class="card dr-p-door"><h2 class="dr-p-h">${L.joinHead}</h2><div data-part="home.code"></div></section><div data-part="home.mine"></div><div data-part="home.install"></div><section class="card dr-p-try"><h2 class="dr-p-h">${L.tryHead}</h2><p>${L.tryLine}</p><p class="dr-p-actions"><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.tryDemo}">${L.tryButton}</button></p><div class="dr-p-demo" data-demo></div></section><ul class="dr-p-points" role="list"><li>${L.point1}</li><li>${L.point2}</li><li>${L.point3}</li></ul><p class="dr-p-hosting">${L.hosting} <a href="${PAGES.create}">${L.hostingLink}</a></p><details class="dr-p-paste"${model.standalone ? raw(' open') : null}><summary>${L.pasteHead}</summary><div data-part="home.paste"></div></details></div>`;
}

// ---------- opening, trouble, join, door ----------

/** The site's own addresses. Anywhere else (a preview, a local run) the not-set-up screen links the gallery. */
const SITE_ORIGINS: readonly string[] = ['https://theludarium.com', 'https://www.theludarium.com'];

function troubleMain(model: PlayerModel, why: string): Safe {
  const words = why === 'gone' ? L.gone : why === 'not-set-up' ? L.notSetUp : why === 'preview' ? L.preview : L.unavailable;
  // Section 6.1: a preview always links the gallery; not-set-up does on any host but the site's own. An origin
  // the controller did not give counts as the site's own, so the live site never shows the link by mistake.
  const gallery = why === 'preview' || (why === 'not-set-up' && model.origin !== undefined && !SITE_ORIGINS.includes(model.origin));
  return html`<section class="card dr-narrow dr-p-trouble dr-stack"><p class="dr-p-lead">${words}</p>${gallery ? html`<p><a href="${PAGES.gallery}">${L.gallery}</a></p>` : null}${why === 'unavailable' ? null : html`<p><a class="button button--ghost" href="${PAGES.home}">${L.home}</a></p>`}</section>`;
}

function joinHead(model: PlayerModel): Safe {
  const snap = model.snapshot;
  if (snap === null) return html`<h3 class="dr-p-big">${L.joinFinding}</h3>`;
  return html`<h3 class="dr-p-big">${snap.draft.title}</h3><p class="dr-p-sub">${count(snap.players.length, 'player', 'players')} in</p>${seatsOut(snap) ? html`<p class="dr-hint">${L.seatsOut}</p>` : null}`;
}

function joinForm(model: PlayerModel): Safe {
  const typed = model.ui.handle;
  const clean = cleanHandle(typed);
  const long = Array.from(typed.trim()).length >= DRAFT_LIMITS.handle.min;
  const error = model.ui.fieldError ?? (long && clean === null ? DRAFT_MESSAGES.name : null);
  const busy = pendingOf(model, 'join') !== null || pendingOf(model, 'reattach') !== null;
  const saved = model.savedName !== null && cleanHandle(model.savedName) !== null ? model.savedName : null;
  const useSaved = saved !== null && typed.trim() === '';
  return html`<div class="dr-stack dr-p-join">${note(model.ui.note)}${
    saved === null
      ? null
      : html`<button type="button" class="${useSaved ? 'button' : 'button button--ghost'}" data-act="${PLAYER_ACT.joinSaved}"${busy && useSaved ? raw(' data-working disabled') : null}>Join as ${saved}</button>`
  }<div class="dr-field"><label class="dr-label" for="dr-p-name">${saved === null ? L.nameLabel : 'Or use another name'}</label><input id="dr-p-name" class="dr-input" type="text" data-field="handle" value="${typed}" maxlength="${DRAFT_LIMITS.handle.max}" autocomplete="nickname" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="${error === null ? 'dr-p-name-hint' : 'dr-p-name-hint dr-p-name-error'}"${error === null ? null : raw(' aria-invalid="true"')} /><p class="dr-hint" id="dr-p-name-hint">${L.nameHint}</p>${error === null ? null : html`<p class="dr-error" id="dr-p-name-error">${error}</p>`}</div><button type="button" class="${useSaved ? 'button button--ghost' : 'button'}" data-act="${PLAYER_ACT.join}"${busy && !useSaved ? raw(' data-working disabled') : clean === null ? raw(' aria-disabled="true"') : null}>${L.join}</button><p class="dr-p-quiet"><button type="button" class="dr-quiet" data-act="${PLAYER_ACT.pickName}">${L.pickName}</button><button type="button" class="dr-quiet" data-act="${PLAYER_ACT.watch}">${L.watch}</button></p></div>`;
}

function nameList(cx: Ctx): Safe {
  if (cx.snap.players.length === 0) return html`<p class="dr-hint">${L.nobody}</p>`;
  return html`<ul class="dr-p-names" role="list">${cx.snap.players.map(
    (player) =>
      html`<li class="dr-p-names__row"><span class="dr-grow">${player.handle}</span><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.thatsMe}" data-player="${player.id}" aria-label="${L.thatsMe}: ${player.handle}">${L.thatsMe}</button></li>`,
  )}</ul>`;
}

function doorMain(cx: Ctx, shut: boolean): Safe {
  const head = html`<h3 class="dr-p-big">${cx.snap.draft.title}</h3><p class="dr-p-sub">${count(cx.snap.players.length, 'player', 'players')} in</p>`;
  const watch = html`<p class="dr-p-quiet"><button type="button" class="dr-quiet" data-act="${PLAYER_ACT.watch}">${L.watch}</button></p>`;
  if (shut) {
    return html`<section class="card dr-narrow dr-stack">${head}${note(cx.model.ui.note)}${warn(L.doorShut)}<h4 class="dr-p-h">${L.pickHead}</h4>${nameList(cx)}${watch}</section>`;
  }
  return doorOpenMain;
}

/** The open door: the polled title and count sit in `join.head`, so this card never changes under the code box. */
const doorOpenMain: Safe = html`<section class="card dr-narrow dr-stack"><div class="dr-p-joinhead" data-part="join.head"></div><p>${L.doorHead}</p><div data-part="home.code"></div><p class="dr-p-quiet"><button type="button" class="dr-quiet" data-act="${PLAYER_ACT.watch}">${L.watch}</button></p></section>`;

// ---------- the contested card ----------

function showHostCard(cx: Ctx): Safe {
  return html`<section class="card dr-p-showhost"><p class="eyebrow">${L.showHost}</p><p class="dr-p-showhost__name">${cx.myName}</p><p><span class="dr-chip dr-chip--warn">${ICON.alert}${L.needsConfirming}</span></p><p class="dr-p-quiet"><button type="button" class="dr-quiet" data-act="${PLAYER_ACT.release}">${L.notYou}</button></p></section>`;
}

// ---------- rank ----------

function rankMain(cx: Ctx, flightId: string): Safe {
  const { model, snap } = cx;
  const me = cx.me as Me;
  const flight = snap.flights.find((item) => item.id === flightId) ?? null;
  const lead = html`<div class="dr-p-hello"><h3 class="dr-p-big">You're in, ${cx.myName}.</h3><p class="dr-p-sub">${count(snap.players.length, 'player', 'players')} in${flight === null || snap.cubes.length < 2 ? '' : `, ${flight.ballots} ${flight.ballots === 1 ? 'has' : 'have'} ranked`}. ${L.seatSoon}</p></div>`;
  if (me.contested) return html`<div class="dr-stack">${lead}${showHostCard(cx)}</div>`;
  const shown = ballotShown(me, model.ui.ballot, model.pending);
  const entry = me.entries.find((item) => item.flightId === flightId) ?? null;
  const several = snap.cubes.length > 1;
  return html`<div class="dr-stack dr-p-rank">${lead}${flight?.status === 'staged' && several ? html`<p class="dr-p-note">${L.staged}</p>` : null}${several && shown.source === 'server' && entry?.enteredBy === 'host' ? html`<p class="dr-p-note">${L.hostFilled}</p>` : null}${shown.hostAlso ? html`<p class="dr-p-note">${L.hostAlso}</p>` : null}${rankEditor(snap.cubes, shown, model.library, { actPrefix: '', art: !saving(model) })}${several ? html`<p class="dr-hint dr-p-private">${ICON.lock}<span>${L.private}</span></p>` : null}</div>`;
}

// ---------- waiting, the seat, rounds ----------

/** How many chairs the quiet table of the waiting card shows: the size of the first pod, else six. */
function waitSeats(snap: Snapshot): number {
  const seats = snap.pods[0]?.state.players.length ?? 0;
  return seats >= 2 ? seats : 6;
}

function waitMain(cx: Ctx): Safe {
  const running = cx.snap.flights.find((flight) => flight.status === 'running') ?? null;
  const entered = running !== null && (cx.me?.entries.some((entry) => entry.flightId === running.id) ?? false);
  const words = running === null ? L.waitSoon : `${entered ? L.waitSeat : L.waitLate} ${L.waitFit}`;
  return html`<div class="dr-stack">${cx.me?.contested ? showHostCard(cx) : null}<section class="card dr-narrow dr-p-wait"><div class="dr-p-wait__art">${emptyTable(waitSeats(cx.snap))}</div><p class="dr-p-lead">${words}</p></section></div>`;
}

const clockHolder: Safe = raw('<div class="dr-p-clock" data-part="now.clock"></div>');
/** The Pod tab's holder: the same part, drawn as one line. */
const clockStripHolder: Safe = raw('<div class="dr-p-clock dr-p-clock--strip" data-part="now.clock"></div>');

function cubeOf(cx: Ctx, pod: PodView): Snapshot['cubes'][number] | null {
  return cx.snap.cubes.find((cube) => cube.id === pod.cubeId) ?? null;
}

function podPicture(cx: Ctx, pod: PodView): Safe {
  return podTable(pod, cx.names, { me: cx.me?.playerId ?? null, cubeName: cx.names.cubes.get(pod.cubeId) || '', size: 'card' });
}

function seatMain(cx: Ctx, pod: PodView): Safe {
  const mine = mySeat(cx.snap);
  const cube = cubeOf(cx, pod);
  const cubeName = cx.names.cubes.get(pod.cubeId) || '';
  const seat = mine !== null && mine.pod.id === pod.id ? mine : null;
  const sides =
    seat === null || seat.before === null || seat.after === null
      ? ''
      : seat.before === seat.after
        ? `${nameOf(cx.names, seat.before)} sits across from you.`
        : `${nameOf(cx.names, seat.before)} is on one side of you and ${nameOf(cx.names, seat.after)} on the other.`;
  const why = seat !== null && seat.row !== null && seat.facts !== null ? reasonText(seat.row, cx.names, seat.facts).player : '';
  const owner = cube === null || cube.owner.trim() === '' ? '' : `${cubeName} is ${ownerLine(cube.owner)}.`;
  const card = html`<section class="card dr-p-seat"><p class="eyebrow">Pod ${pod.table}</p><h3 class="dr-p-seat__cube">${cubeName}</h3>${seat === null ? null : html`<p class="dr-p-seat__num">Seat ${seat.seat}</p>`}${cube === null ? null : html`<div class="dr-p-seat__art">${cubeCard(cube, libraryOf(cx.model, cube), { art: !saving(cx.model), link: false })}</div>`}${owner === '' ? null : html`<p class="dr-p-seat__owner">${owner}</p>`}${sides === '' ? null : html`<p>${sides}</p>`}${
    why === '' ? null : html`<div class="dr-p-why"><h4 class="dr-p-why__head">${ICON.lock}<span>${L.why}</span></h4><p>${why}</p><p class="dr-hint">${L.whyPrivate}</p></div>`
  }${pod.timer.state === 'idle' ? null : clockHolder}<p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.tab}" data-value="pod">${L.seePod}</button></p></section>`;
  return html`<div class="dr-p-cols dr-p-reveal">${html`<div class="dr-stack">${cx.me?.contested ? showHostCard(cx) : null}${card}</div>`}<aside class="dr-p-aside dr-pod-arrive">${podPicture(cx, pod)}</aside></div>`;
}

/** The names of a match's two sides and which one the viewer is. */
type Mine = { round: number; side: 'a' | 'b'; a: string; b: string; me: string; them: string; result: MatchResult | null; reportedBy: string | null; dispute: { result: MatchResult; by: string } | null; table: number | null };

function mineOf(cx: Ctx, pod: PodView): Mine | null {
  if (cx.me === null) return null;
  const found = myMatch(pod, cx.me.playerId);
  if (found === null || found.match === null || found.side === null || found.opponent === null) return null;
  const a = nameOf(cx.names, found.match.a);
  const b = nameOf(cx.names, found.match.b as PlayerId);
  return {
    round: found.round.number,
    side: found.side,
    a,
    b,
    me: found.side === 'a' ? a : b,
    them: found.side === 'a' ? b : a,
    result: found.match.result,
    reportedBy: found.match.reportedBy,
    dispute: found.match.dispute,
    table: found.match.table,
  };
}

const other = (side: 'a' | 'b'): 'a' | 'b' => (side === 'a' ? 'b' : 'a');

function sendingLine(cx: Ctx): Safe | null {
  const write = pendingOf(cx.model, 'report');
  if (write === null) return null;
  if (!stuck(write)) return html`<p class="dr-p-sending" role="status">${L.sending}</p>`;
  return html`<div class="dr-p-warn dr-p-unsent">${ICON.alert}<span>${L.notSent}</span><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.sendNow}" data-id="${write.id}">${L.tryAgain}</button></div>`;
}

/** The match card of the Now tab: one of the states of section 3.9. */
function matchCard(cx: Ctx, pod: PodView): Safe {
  const me = cx.me as Me;
  const player = pod.state.players.find((item) => item.id === me.playerId) ?? null;
  const found = myMatch(pod, me.playerId);
  const canChange = cx.live && !podDone(pod);
  if (player !== null && player.droppedAfter !== null) {
    return html`<section class="card dr-p-match"><p class="dr-p-lead">${player.droppedAfter === 0 ? 'You dropped before round 1.' : `You dropped after round ${player.droppedAfter}.`} Your record stays.</p></section>`;
  }
  if (found === null) return html``;
  const head = html`<p class="eyebrow">Round ${found.round.number} of ${Math.max(pod.state.plannedRounds, found.round.number)}</p>`;
  if (found.match === null) return html`<section class="card dr-p-match">${head}<p class="dr-p-lead">${L.sitOut}</p></section>`;
  if (found.bye) return html`<section class="card dr-p-match">${head}<p class="dr-p-lead">${L.bye}</p></section>`;
  const mine = mineOf(cx, pod) as Mine;
  const title = html`<h3 class="dr-p-big">You play ${mine.them}</h3><p class="dr-p-sub">Match ${mine.table ?? ''}</p>`;
  const unsent = sendingLine(cx);
  if (mine.dispute !== null && mine.result !== null) {
    const storer = mine.reportedBy === 'host' ? 'a host' : mine.reportedBy === me.playerId ? 'you' : mine.them;
    const disputer = mine.dispute.by === 'host' ? 'a host' : mine.dispute.by === me.playerId ? 'you' : mine.them;
    const iStored = mine.reportedBy === me.playerId;
    const iDisputed = mine.dispute.by === me.playerId;
    const button = !canChange
      ? html`<p class="dr-p-sub">${L.hostSettles}</p>`
      : iStored
        ? html`<p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.changeScore}">${L.changeMine}</button></p>`
        : iDisputed
          ? html`<p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.agree}">Agree: ${scoreLine(mine.result, mine.side, mine.a, mine.b)}</button></p>`
          : html`<p class="dr-p-sub">${L.hostSettles}</p>`;
    return html`<section class="card dr-p-match dr-p-match--differ">${head}${title}<p><span class="dr-chip dr-chip--warn">${ICON.alert}${L.differ}</span></p><ul class="dr-p-scores" role="list"><li><span class="dr-p-scores__what">${scoreLine(mine.result, mine.side, mine.a, mine.b)}</span><span class="dr-p-scores__by">On record, sent by ${storer}</span></li><li><span class="dr-p-scores__what">${scoreLine(mine.dispute.result, mine.side, mine.a, mine.b)}</span><span class="dr-p-scores__by">Sent by ${disputer}</span></li></ul><p>${L.talk}</p>${unsent}${button}</section>`;
  }
  if (mine.result === null) {
    return html`<section class="card dr-p-match">${head}${title}${unsent ?? scorePad({ me: mine.me, them: mine.them }, { more: cx.model.ui.score.more, host: false })}</section>`;
  }
  const asMatch = found.match;
  const words =
    mine.reportedBy === me.playerId
      ? html`<p class="dr-p-lead">${stop(myResultText(asMatch, mine.side, cx.names))} ${L.sentByYou}</p>`
      : mine.reportedBy === 'host'
        ? html`<p class="dr-p-lead">Entered by a host: ${scoreLine(mine.result, mine.side, mine.a, mine.b)}.</p>`
        : html`<p class="dr-p-lead">${mine.them} sent: ${scoreLine(mine.result, other(mine.side), mine.a, mine.b)}.</p><p class="dr-p-sub">${L.noTap}</p>`;
  const again = canChange
    ? html`<p class="dr-p-actions"><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.changeScore}">${mine.reportedBy === me.playerId ? L.change : L.notRight}</button></p>`
    : null;
  return html`<section class="card dr-p-match dr-p-match--in">${head}${title}${words}${unsent}${again}</section>`;
}

/** A dispute of the viewer's in a round before the latest one: only a host can settle it now. */
function oldDisputes(cx: Ctx, pod: PodView): Safe | null {
  if (cx.me === null) return null;
  const meId = cx.me.playerId;
  const rounds = pod.state.rounds.slice(0, -1).filter((round) => round.matches.some((match) => match.dispute !== null && (match.a === meId || match.b === meId)));
  if (rounds.length === 0) return null;
  return html`${rounds.map((round) => html`<p class="dr-p-warn">${ICON.alert}<span>Round ${round.number}: the scores for your match differ. ${L.hostSettles}</span></p>`)}`;
}

function myRecord(cx: Ctx, pod: PodView): { place: number; of: number; record: string; points: number } | null {
  const row = cx.me === null ? undefined : pod.standings.rows.find((item) => item.player === cx.me?.playerId);
  if (row === undefined) return null;
  return { place: row.place, of: pod.standings.rows.length, record: `${row.wins}-${row.losses}${row.draws > 0 ? `-${row.draws}` : ''}`, points: row.points };
}

function betweenLead(cx: Ctx, pod: PodView): Safe {
  const facts = roundFacts(pod);
  const mine = myRecord(cx, pod);
  const wait = facts.disputes > 0 ? 'Waiting for a host to settle a score.' : facts.next === null ? 'Waiting for a host to finish the pod.' : `Waiting for a host to pair round ${facts.next}.`;
  return html`<section class="card dr-p-between"><p class="dr-p-lead">Round ${facts.latest} is done.${mine === null ? '' : ` You are ${mine.record}, ${nth(mine.place)} of ${mine.of}.`} ${wait}</p></section>`;
}

function wideAside(cx: Ctx, pod: PodView): Safe {
  const round = pod.state.rounds.length > 0 ? pod.state.rounds[pod.state.rounds.length - 1] : null;
  const standing = standingsFor(cx.snap, pod.id);
  return html`<aside class="dr-p-aside dr-p-aside--wide">${podPicture(cx, pod)}${round === null ? null : pairings(pod, round, cx.names, { me: cx.me?.playerId ?? null, host: false })}${standingsTable(standing.rows, cx.names, { me: cx.me?.playerId ?? null, final: standing.final, caption: standingsCaption(cx, pod, standing.final), late: lateJoiners([pod]) })}${asideLinks(cx)}</aside>`;
}

/**
 * A laptop hides the tab bar on this view (section 5.6), so the aside carries the ways to what it does not show:
 * the Cubes, and the other pods when there are any. Each is a plain tab change.
 */
function asideLinks(cx: Ctx): Safe {
  const tab = (value: Tab, label: string): Safe => html`<button type="button" class="dr-quiet" data-act="${PLAYER_ACT.tab}" data-value="${value}">${label}</button>`;
  return html`<p class="dr-p-aside__links" role="group" aria-label="${L.asideMore}">${tab('cubes', L.asideCubes)}${cx.snap.pods.length > 1 ? tab('pod', L.asidePods) : null}</p>`;
}

function roundMain(cx: Ctx, pod: PodView, between: boolean): Safe {
  return html`<div class="dr-p-cols"><div class="dr-stack">${cx.me?.contested ? showHostCard(cx) : null}${note(cx.model.ui.note)}${between ? betweenLead(cx, pod) : clockHolder}${oldDisputes(cx, pod)}${matchCard(cx, pod)}</div>${wideAside(cx, pod)}</div>`;
}

function doneMain(cx: Ctx, pod: PodView): Safe {
  const mine = myRecord(cx, pod);
  const standing = standingsFor(cx.snap, pod.id);
  const lead = mine === null ? L.podDone : `You finished ${nth(mine.place)} of ${mine.of}. ${mine.record}, ${count(mine.points, 'point', 'points')}.`;
  return html`<div class="dr-stack"><section class="card dr-p-done"><p class="eyebrow">Pod ${pod.table}, ${L.finished.toLowerCase()}</p><p class="dr-p-lead">${lead}</p></section>${standingsTable(standing.rows, cx.names, { me: cx.me?.playerId ?? null, final: true, caption: standingsCaption(cx, pod, true), late: lateJoiners([pod]) })}<p><a class="button button--ghost" href="${PAGES.home}">${L.home}</a></p>${installLine(cx.model.installNudge?.done === true)}</div>`;
}

function watchMain(cx: Ctx): Safe {
  const open = cx.live && cx.snap.draft.doorOpen;
  // One clear way back in, whatever brought the watcher here. `watch` with `data-value="off"` ends the watching:
  // a phone that still holds its door (a scanned QR, a typed code) lands on the name form, and any other phone on
  // the door, where the code box is. At a shut door the same tap leads back to the list of names. The count and
  // the late-join line sit in `join.head`.
  const join = html`<p class="dr-p-actions dr-p-watch__join"><button type="button" class="button" data-act="${PLAYER_ACT.watch}" data-value="off">${L.joinNow}</button></p><p class="dr-hint">${L.joinNowHint}</p>`;
  return html`<section class="card dr-narrow dr-stack dr-p-watch"><p class="dr-p-lead">${L.watching}</p>${note(cx.model.ui.note)}${open ? html`<div class="dr-p-joinhead" data-part="join.head"></div>${join}` : cx.live ? html`<p class="dr-hint">${L.doorShut}</p><p class="dr-p-actions dr-p-watch__join"><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.watch}" data-value="off">${L.pickHead}</button></p>` : null}${cx.live ? lostHostLink(cx.snap.draft.slug) : null}</section>`;
}

// ---------- the Pod, Standings and Cubes tabs ----------

function podChips(cx: Ctx, shown: PodView): Safe | null {
  if (cx.snap.pods.length < 2) return null;
  const own = myPod(cx);
  const order = [...cx.snap.pods].sort((a, b) => (a.id === own?.id ? -1 : b.id === own?.id ? 1 : 0));
  return html`<div class="dr-p-chips" role="group" aria-label="Pods">${order.map(
    (pod) =>
      html`<button type="button" class="dr-p-chipbtn" data-act="${PLAYER_ACT.pod}" data-pod="${pod.id}" aria-pressed="${pod.id === shown.id ? 'true' : 'false'}">Pod ${pod.table}${pod.id === own?.id ? html` <span class="visually-hidden">, yours</span>` : null}</button>`,
  )}</div>`;
}

function podState(pod: PodView): string {
  if (podDone(pod)) return L.finished;
  const latest = pod.state.rounds.length;
  return latest === 0 ? L.drafting : `Round ${latest} of ${Math.max(pod.state.plannedRounds, latest)}`;
}

function podMain(cx: Ctx): Safe {
  const pod = shownPod(cx);
  if (pod === null) return html`<p class="dr-pod-empty">${L.noPods}</p>`;
  const meId = cx.me?.playerId ?? null;
  const cubeName = cx.names.cubes.get(pod.cubeId) || '';
  const rounds = [...pod.state.rounds].reverse();
  const latest = rounds[0] ?? null;
  const earlier = rounds.slice(1);
  const clock = cx.live && !podDone(pod) && (pod.timer.state !== 'idle' || pod.state.rounds.length > 0);
  return html`<div class="dr-stack dr-p-podtab">${podChips(cx, pod)}<div class="dr-p-podhead"><h3 class="dr-p-big">Pod ${pod.table}: ${cubeName}</h3><p><span class="dr-chip${podDone(pod) ? raw(' dr-chip--closed') : raw(' dr-chip--live')}">${podState(pod)}</span></p></div><div class="dr-p-podgrid"><div class="dr-stack">${podPicture(cx, pod)}${clock ? clockStripHolder : null}<h4 class="dr-p-h">Seats</h4>${seatList(pod, cx.names, meId)}</div><div class="dr-stack">${
    // M3: a closed or frozen draft lists every round in the open, oldest first. A live one keeps the earlier rounds folded.
    !cx.live
      ? roundHistory(pod, cx.names, meId)
      : html`${latest === null ? null : html`<h4 class="dr-p-h">Round ${latest.number} pairings</h4>${pairings(pod, latest, cx.names, { me: meId, host: false })}`}${earlier.map(
          (round) => html`<details class="dr-p-earlier"><summary>Round ${round.number}</summary>${pairings(pod, round, cx.names, { me: meId, host: false })}</details>`,
        )}`
  }</div></div></div>`;
}

function standingsCaption(cx: Ctx, pod: PodView | null, final: boolean): string {
  if (pod === null) return `${L.wholeEvent}: ${final ? L.final.toLowerCase() : L.soFar.toLowerCase()}`;
  const facts = roundFacts(pod);
  const when = final ? L.final.toLowerCase() : facts.latest === 0 ? 'before round 1' : facts.complete ? `after round ${facts.latest}` : `during round ${facts.latest}`;
  return `Pod ${pod.table} standings, ${when}`;
}

function standingsMain(cx: Ctx): Safe {
  const pod = shownPod(cx);
  if (pod === null) return html`<p class="dr-pod-empty">${L.noPods}</p>`;
  const several = cx.snap.pods.length > 1 && cx.snap.standings !== null;
  const event = several && cx.model.ui.eventStandings;
  const standing = standingsFor(cx.snap, event ? null : pod.id);
  const toggle = several
    ? html`<div class="dr-p-chips" role="group" aria-label="Which standings"><button type="button" class="dr-p-chipbtn" data-act="${PLAYER_ACT.eventStandings}" data-value="off" aria-pressed="${event ? 'false' : 'true'}">${L.thisPod}</button><button type="button" class="dr-p-chipbtn" data-act="${PLAYER_ACT.eventStandings}" data-value="on" aria-pressed="${event ? 'true' : 'false'}">${L.wholeEvent}</button></div>`
    : null;
  return html`<div class="dr-stack dr-p-standtab">${event ? null : podChips(cx, pod)}${toggle}${standingsTable(standing.rows, cx.names, { me: cx.me?.playerId ?? null, final: standing.final, caption: standingsCaption(cx, event ? null : pod, standing.final), late: lateJoiners(event ? cx.snap.pods : [pod]) })}</div>`;
}

function cubesMain(cx: Ctx): Safe {
  if (cx.snap.cubes.length === 0) return html`<p class="dr-pod-empty">${L.noCubes}</p>`;
  return html`<ul class="dr-p-cubes" role="list">${cx.snap.cubes.map((cube) => html`<li>${cubeCard(cube, libraryOf(cx.model, cube), { art: !saving(cx.model), link: true })}</li>`)}</ul>`;
}

// ---------- the clock part ----------

function clockPart(cx: Ctx, pod: PodView, mine: boolean): Safe {
  const { model } = cx;
  const now = clockNow(pod.timer, 0, model.nowMs);
  const last = model.net.lastGoodAt;
  const ago = last === null ? null : Math.max(0, Math.round((model.nowMs - model.offsetMs - last) / 1000));
  const checked = ago === null ? '' : ago < 90 ? ` Checked ${ago} s ago.` : ` Checked ${Math.round(ago / 60)} min ago.`;
  const sync = model.net.conn === 'reconnecting' || model.net.conn === 'offline' ? L.behind : `${L.inStep}${checked}`;
  const changed = model.ui.clockChangedAt !== null && model.nowMs - model.ui.clockChangedAt >= 0 && model.nowMs - model.ui.clockChangedAt < 8000;
  return html`${clockFace(pod, now, mine ? 'card' : 'strip')}<p class="dr-p-sync">${sync}</p>${changed ? html`<p class="dr-p-note">${L.clockChanged}</p>` : null}${now.state === 'time' && mine && now.round > 0 ? html`<p class="dr-p-note">${L.timeUp}</p>` : null}`;
}

// ---------- sheets ----------

function sheetHead(text: string): Safe {
  return html`<h3 class="dr-p-sheet__head">${text}</h3>`;
}

function meSheet(cx: Ctx | null, model: PlayerModel): Safe {
  if (cx === null || cx.me === null) return html`${sheetHead(L.you)}<p class="dr-p-actions">${closeButton()}</p>`;
  const me = cx.me;
  const pod = myPod(cx);
  const player = pod?.state.players.find((item) => item.id === me.playerId) ?? null;
  const canDrop = cx.live && !me.contested && pod !== null && !podDone(pod) && player !== null && player.droppedAfter === null;
  const others = me.holds - 1;
  const hostHref = `${PAGES.host}${routeHash({ slug: cx.snap.draft.slug, view: null, pod: null })}`;
  return html`${sheetHead(cx.myName)}${me.contested && cx.live ? html`<p><span class="dr-chip dr-chip--warn">${ICON.alert}${L.needsConfirming}</span></p>` : null}${
    !me.contested && others > 0 ? html`<p class="dr-hint">This name is also open on ${count(others, 'other device', 'other devices')}. Not you? Tell a host.</p>` : null
  }<div class="dr-p-menu"><button type="button" class="dr-p-menu__item" role="switch" aria-checked="${model.ui.wake ? 'true' : 'false'}" data-act="${PLAYER_ACT.wake}"><span>${L.wake}</span><span class="dr-p-menu__state">${model.ui.wake ? L.on : L.off}</span></button>${
    canDrop ? html`<button type="button" class="dr-p-menu__item" data-act="${PLAYER_ACT.drop}">${L.dropOut}</button>` : null
  }${meExtras({ live: cx.live, contested: me.contested, seated: pod !== null })}${cx.live ? html`<button type="button" class="dr-p-menu__item" data-act="${PLAYER_ACT.release}">${L.notYou}</button>` : null}${
    model.hostHere ? html`<a class="dr-p-menu__item" href="${hostHref}">${L.hostConsole}</a>` : null
  }${installMenuItem(cx.model.install ?? null)}<button type="button" class="dr-p-menu__item" data-act="${PLAYER_ACT.phoneHelp}">${L.phoneHelp}</button></div>${cx.live ? lostHostLink(cx.snap.draft.slug) : null}<p class="dr-p-actions">${closeButton()}</p>`;
}

function pickSheet(cx: Ctx | null): Safe {
  return html`${sheetHead(L.pickHead)}${cx === null ? html`<p class="dr-hint">${L.joinFinding}</p>` : nameList(cx)}<p class="dr-p-actions">${closeButton()}</p>`;
}

function clashSheet(sheet: Extract<PlayerSheet, { kind: 'clash' }>): Safe {
  return html`${sheetHead(`${sheet.handle} is already in this draft. Is that you?`)}<p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.thatsMe}" data-player="${sheet.playerId}">${L.thatsMe}</button><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.otherName}">${L.otherName}</button></p>`;
}

function otherPlayerSheet(cx: Ctx | null, sheet: Extract<PlayerSheet, { kind: 'other-player' }>): Safe {
  const held = cx?.myName ?? '';
  if (held === '') return html`${sheetHead('This phone is already in this draft.')}<p class="dr-p-actions">${closeButton(L.close, true)}</p>`;
  const warning = sheet.wantedId === null ? L.onePlayer : `If you switch, ${held} stays in the draft, but this phone lets go of ${held}. ${held} must pick their name again later.`;
  return html`${sheetHead(`This phone is in as ${held}.`)}<p>${warning}</p><p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.stay}" autofocus>Stay as ${held}</button>${
    sheet.wantedId === null ? null : html`<button type="button" class="button button--ghost" data-act="${PLAYER_ACT.switchPlayer}" data-player="${sheet.wantedId}">Switch to ${sheet.wanted}</button>`
  }${sheet.wantedId === null && cx !== null && cx.live && cx.me !== null && !cx.me.contested ? renameToButton(sheet.wanted) : null}</p><p class="dr-p-quiet"><button type="button" class="dr-quiet" data-act="${PLAYER_ACT.phoneHelp}">${L.phoneHelp}</button></p>`;
}

/** The viewer's open match, for the score sheets. Null when there is none to report on. */
function sheetMatch(cx: Ctx | null): Mine | null {
  if (cx === null) return null;
  const pod = myPod(cx);
  return pod === null || podDone(pod) || !cx.live ? null : mineOf(cx, pod);
}

function confirmScoreSheet(cx: Ctx | null, key: string): Safe {
  const mine = sheetMatch(cx);
  const input: ResultInput | null = Object.hasOwn(SCORE_KEYS, key) && key !== 'both-lose' ? SCORE_KEYS[key] : null;
  const result = mine === null || input === null ? null : readResult(input, mine.side);
  if (mine === null || result === null) return html`${sheetHead(L.scoreGone)}<p class="dr-p-actions">${closeButton(L.close, true)}</p>`;
  return html`${sheetHead(`${scoreLine(result, mine.side, mine.a, mine.b)}. Send?`)}<p class="dr-p-sub">Round ${mine.round}, match ${mine.table ?? ''}</p><p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.sendScore}">${L.send}</button>${closeButton(L.back, true)}</p>`;
}

function picker(label: string, id: string, most: number, value: number): Safe {
  const options: Safe[] = [];
  for (let n = 0; n <= most; n += 1) {
    options.push(html`<button type="button" class="dr-p-pick__btn" data-act="${PLAYER_ACT.scorePick}" data-id="${id}" data-value="${n}" aria-pressed="${n === value ? 'true' : 'false'}" aria-label="${label}: ${n}">${n}</button>`);
  }
  return html`<div class="dr-p-pick" role="group" aria-label="${label}"><span class="dr-p-pick__label">${label}</span><span class="dr-p-pick__row">${options}</span></div>`;
}

function otherScoreSheet(cx: Ctx | null, model: PlayerModel): Safe {
  const mine = sheetMatch(cx);
  if (mine === null) return html`${sheetHead(L.scoreGone)}<p class="dr-p-actions">${closeButton(L.close, true)}</p>`;
  const { won, lost, drawn } = model.ui.score;
  const result = readResult({ kind: 'games', won, lost, drawn }, mine.side);
  return html`${sheetHead(L.otherScoreHead)}<p class="dr-p-sub">You play ${mine.them}</p>${picker(L.gamesWon, 'won', 2, won)}${picker(L.gamesLost, 'lost', 2, lost)}${picker(L.gamesDrawn, 'drawn', 3, drawn)}<p class="dr-p-lead" role="status">${result === null ? L.badScore : `${scoreLine(result, mine.side, mine.a, mine.b)}.`}</p><p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.sendScore}"${result === null ? raw(' disabled') : null}>${L.send}</button>${closeButton(L.back)}</p>`;
}

function padSheet(cx: Ctx | null, model: PlayerModel): Safe {
  const mine = sheetMatch(cx);
  if (mine === null) return html`${sheetHead(L.scoreGone)}<p class="dr-p-actions">${closeButton(L.close, true)}</p>`;
  return html`${sheetHead(L.padHead)}<p class="dr-p-sub">You play ${mine.them}. Round ${mine.round}, match ${mine.table ?? ''}.</p>${scorePad({ me: mine.me, them: mine.them }, { more: model.ui.score.more, host: false })}<p class="dr-p-actions">${closeButton(L.cancel)}</p>`;
}

function dropSheet(sheet: Extract<PlayerSheet, { kind: 'drop' }>): Safe {
  return html`${sheetHead(L.dropHead)}<p>${L.dropLine}</p>${sheet.askWon ? html`<p class="dr-p-lead">${L.dropAsk}</p>` : null}<p class="dr-p-actions">${closeButton(L.cancel, true)}${
    sheet.askWon
      ? html`<button type="button" class="button button--ghost" data-act="${PLAYER_ACT.dropYes}" data-value="0">${L.dropNone}</button><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.dropYes}" data-value="1">${L.dropOne}</button>`
      : html`<button type="button" class="button button--ghost" data-act="${PLAYER_ACT.dropYes}" data-value="0">${L.dropOut}</button>`
  }</p>`;
}

function releaseSheet(cx: Ctx | null): Safe {
  const name = cx?.myName ?? '';
  return html`${sheetHead(L.releaseHead)}<p>${name === '' ? 'The player' : name} stays in the draft and keeps any ranking. Only this phone lets go.</p><p class="dr-p-actions">${closeButton(L.keep, true)}<button type="button" class="button button--ghost" data-act="${PLAYER_ACT.releaseYes}">${L.releaseYes}</button></p>`;
}

function phoneSheet(): Safe {
  return html`${sheetHead(L.phoneHead)}<p>${L.phoneLine}</p><ol class="dr-p-steps"><li>${L.phone1}</li><li>${L.phone2}</li><li>${L.phone3}</li></ol><p class="dr-p-actions">${closeButton()}</p>`;
}

function heldSheet(model: PlayerModel, id: string): Safe {
  const write = model.pending.find((item) => item.id === id) ?? null;
  if (write === null) return html`${sheetHead(L.heldHead)}<p class="dr-p-actions">${closeButton(L.close, true)}</p>`;
  return html`${sheetHead(L.heldHead)}<p class="dr-p-lead">${write.label}</p>${write.state === 'held' ? null : html`<p class="dr-hint">${L.stillGoing}</p>`}<p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.sendNow}" data-id="${write.id}">${L.sendNow}</button><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.discard}" data-id="${write.id}">${L.discard}</button></p>`;
}

function sheetPart(model: PlayerModel, cx: Ctx | null): Safe | null {
  const sheet = model.ui.sheet;
  if (sheet === null) return null;
  const body = ((): Safe => {
    switch (sheet.kind) {
      case 'me':
        return meSheet(cx, model);
      case 'pick-name':
        return pickSheet(cx);
      case 'clash':
        return clashSheet(sheet);
      case 'other-player':
        return otherPlayerSheet(cx, sheet);
      case 'confirm-score':
        return confirmScoreSheet(cx, sheet.key);
      case 'other-score':
        return otherScoreSheet(cx, model);
      case 'pad':
        return padSheet(cx, model);
      case 'drop':
        return dropSheet(sheet);
      case 'release':
        return releaseSheet(cx);
      case 'phone-help':
        return phoneSheet();
      case 'held':
        return heldSheet(model, sheet.id);
      case 'rename':
        return renameSheet({ name: cx?.myName ?? '' });
      case 'leave':
        return leaveSheet({ name: cx?.myName ?? '' });
      case 'install':
        return installSheet(model.install ?? null);
      default:
        return html`<p class="dr-p-actions">${closeButton()}</p>`;
    }
  })();
  return html`<div class="dr-p-sheet dr-stack">${body}</div>`;
}

// ---------- the whole page ----------

/**
 * Every part of the player page for one model. A part's string depends only on what that part shows, so the
 * painter rewrites a part only when its own content changed.
 */
export function renderPlayer(model: PlayerModel): Parts {
  const snap = model.snapshot;
  const phase = model.phase;
  const cx: Ctx | null =
    snap === null
      ? null
      : (() => {
          const names = namesOf(snap);
          const me = snap.me;
          return { model, snap, names, me, myName: me === null ? '' : nameOf(names, me.playerId), live: snap.draft.status === 'live' };
        })();
  const parts: Record<string, Safe | null> = {
    top: topPart(model, cx),
    banner: bannerPart(model, cx),
    main: null,
    status: statusPart(model, cx),
    tabs: null,
    sheet: sheetPart(model, cx),
    'home.code': null,
    'home.paste': null,
    'home.mine': null,
    'home.install': null,
    'join.head': null,
    'join.form': null,
    'now.clock': null,
    // Drawn from UI state alone, so a poll never replaces the field while the rename sheet is open.
    'me.rename': model.ui.sheet !== null && model.ui.sheet.kind === 'rename' ? renameForm(model.ui) : null,
  };

  if (phase.kind === 'home') {
    parts.main = homeMain(model);
    parts['home.code'] = codePart(model);
    parts['home.paste'] = pastePart(model);
    parts['home.mine'] = minePart(model);
    // M3: the install card. Home only, never on the join or door views.
    parts['home.install'] = installCard(model.installNudge?.home === true);
    return parts;
  }
  if (phase.kind === 'trouble') {
    parts.main = troubleMain(model, phase.why);
    return parts;
  }
  if (phase.kind === 'join') {
    parts.main = html`<section class="card dr-narrow dr-stack dr-p-joincard"><div class="dr-p-joinhead" data-part="join.head"></div><div data-part="join.form"></div></section>`;
    parts['join.head'] = joinHead(model);
    parts['join.form'] = joinForm(model);
    return parts;
  }
  if (cx === null || phase.kind === 'opening') {
    parts.main = html`<section class="card dr-narrow dr-p-opening"><p class="dr-p-lead">${L.openingLine}</p></section>`;
    return parts;
  }
  if (phase.kind === 'door') {
    parts.main = doorMain(cx, phase.shut);
    if (!phase.shut) {
      parts['join.head'] = joinHead(model);
      parts['home.code'] = codePart(model);
    }
    return parts;
  }

  const tabs = tabsFor(model);
  const tab: Tab = tabs.includes(model.ui.tab) ? model.ui.tab : (tabs[0] ?? 'now');
  parts.tabs = tabsPart(tabs, tab);

  let clock: { pod: PodView; mine: boolean } | null = null;
  if (tab === 'pod') {
    parts.main = podMain(cx);
    const pod = shownPod(cx);
    if (pod !== null && cx.live && !podDone(pod) && (pod.timer.state !== 'idle' || pod.state.rounds.length > 0)) clock = { pod, mine: false };
  } else if (tab === 'standings') {
    parts.main = standingsMain(cx);
  } else if (tab === 'cubes') {
    parts.main = cubesMain(cx);
  } else {
    const pod = myPod(cx);
    switch (phase.kind) {
      case 'rank':
        parts.main = cx.me === null ? waitMain(cx) : rankMain(cx, phase.flightId);
        break;
      case 'seat':
        parts.main = pod === null ? waitMain(cx) : seatMain(cx, pod);
        if (pod !== null && pod.timer.state !== 'idle') clock = { pod, mine: true };
        break;
      case 'round':
      case 'between':
        parts.main = pod === null || cx.me === null ? waitMain(cx) : roundMain(cx, pod, phase.kind === 'between');
        if (pod !== null && cx.me !== null && phase.kind === 'round') clock = { pod, mine: true };
        break;
      case 'done':
        parts.main = pod === null ? waitMain(cx) : doneMain(cx, pod);
        break;
      case 'watch':
        parts.main = watchMain(cx);
        if (cx.live && cx.snap.draft.doorOpen) parts['join.head'] = joinHead(model);
        break;
      default:
        parts.main = waitMain(cx);
    }
  }
  if (phase.kind === 'record') {
    // M3: the record head sits over the Pod and Standings tabs of a closed or frozen draft, with the note over it.
    const head = tab === 'pod' || tab === 'standings' ? recordHead(cx.snap, cx.names, { me: cx.me?.playerId ?? null, nowMs: model.nowMs }) : null;
    if (parts.main !== null) parts.main = html`${note(model.ui.note)}${head}${parts.main}`;
  } else if (tab !== 'now') {
    // The note a controller sets shows on every tab, above the tab's own content.
    const said = note(model.ui.note);
    if (said !== null && parts.main !== null) parts.main = html`${said}${parts.main}`;
  } else if (tab === 'now' && phase.kind !== 'round' && phase.kind !== 'between' && phase.kind !== 'watch') {
    const said = note(model.ui.note);
    if (said !== null && parts.main !== null) parts.main = html`${said}${parts.main}`;
  }
  if (clock !== null) parts['now.clock'] = clockPart(cx, clock.pod, clock.mine);
  return parts;
}
