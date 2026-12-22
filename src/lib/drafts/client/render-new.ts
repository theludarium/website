// The create page (lane F): the form that starts a Cube draft, then the save-your-link step, and their own labels.
// Pure: one model in, named parts of escaped HTML out. The outer slots are `main` and `sheet`. While the form is up,
// `main` is one fixed frame of holders and each nested part is drawn by itself, so typing in one field never
// replaces another: `new.setup`, `new.cubes`, `new.options`, `new.more`, `new.key`, `new.check` and `new.send`.
// The host key field and the human check sit in parts whose markup does not change while the rest is typed, so
// the key stays in its field for a retry and the check keeps its widget. The key part has one more shape, for a
// site where anyone may start a draft (`model.create` is `open`): the same fields, with a hint that the key is
// optional and what it is for. A site that lets no one start a draft (`closed`) shows a card and no form. The frame is a real form that posts nowhere,
// so a password manager offers to save and fill the key. The host key carries no `data-field`: the
// controller reads it from the element at send and it never enters the model. After the draft is made, `main`
// shows the link once, with `new.qr` (the link as a QR code for a second device) and `new.done` (the tick box and
// the way on). Spec: docs/drafts/PAGES.md sections 4.1, 5.6, 14 and 15.
import type { PublicCube } from '../../cube-library.ts';
import { DRAFT_LIMITS, DRAFT_MESSAGES } from '../shared.ts';
import { cleanHandle, cleanText, handleKey } from '../validate.ts';
import { NEW_ACT } from './acts.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import type { NewModel, NewPick } from './model.ts';
import { qrSvg } from './qr.ts';
import type { Parts } from './render-player.ts';
import { ownerLine, qrCard } from './render-bits.ts';

export type { Parts };

/** The create page's own labels. */
export const NEW_LABEL = {
  lead: 'Name the night, pick the Cubes, and you get a host link and a door code for the room.',
  formLabel: 'Start a Cube draft',
  lastSetup: 'Use my last setup',
  title: 'Title',
  titleHint: 'Optional. Players see it when they join.',
  titlePlaceholder: 'Thursday Cube night',
  cubes: 'Cubes',
  cubesHint: 'Bring 1 to 12. The order here is the order players see.',
  noPicks: 'No Cubes yet. Search the Cube Library or add one by name.',
  search: 'Search the Cube Library',
  searchHint: 'Type a Cube name or an owner.',
  recent: 'Picked here before',
  found: 'In the Cube Library',
  noMatch: 'No Cube in the Library matches. You can add it by name.',
  libraryWait: 'The Cube Library is still loading. You can add a Cube by name.',
  typed: 'Add by name',
  typedHint: 'For a Cube that is not in the Library. Up to 60 characters.',
  add: 'Add',
  twice: 'That Cube is already picked.',
  full: 'That is 12 Cubes, the most a draft holds.',
  up: 'Move up',
  down: 'Move down',
  remove: 'Remove',
  minutes: 'Round length, in minutes',
  minutesHint: '10 to 120. Most nights use 50.',
  practice: 'Practice draft',
  practiceHint: 'A rehearsal. Never counted, deleted a week after it closes.',
  playing: 'I am playing on this device',
  playingHint: 'Playing from another phone? Leave this off and join by the QR code there.',
  handle: 'Your name in the draft',
  more: 'More',
  closes: 'Keep it open longer',
  closesHint: 'A draft closes on its own a day after it starts. Pick a later time, at most 72 hours from now.',
  user: 'Account name',
  userValue: 'Cube Commonwealth host',
  key: 'Host key',
  keyHint: 'The key the Cube Commonwealth hosts share. This page never stores it. A password manager can.',
  keyOpenHint: 'Optional. Leave it empty to start a draft of up to 40 players. The key the Cube Commonwealth hosts share is for bigger nights, up to 120 players. This page never stores it. A password manager can.',
  keyOpenWrong: 'To start a draft of up to 40 players without it, clear this field.',
  start: 'Start the draft',
  starting: 'Starting the draft',
  needCube: 'Pick at least one Cube first.',
  retry: 'Try again',
  startOver: 'Start over',
  checkHint: 'A quick check that you are a person may show here.',
  troubleHead: 'A draft cannot start here right now',
  closedHead: 'New drafts are closed right now',
  closedWords: 'No one can start a draft at the moment. Drafts that are already running keep working. Try again later.',
  saveEyebrow: 'Your draft is ready',
  saveHead: 'Save your host link',
  saveWords: 'This link is the only way to run this draft. Anyone who has it can run it. Save it somewhere safe. Safari may forget it after a week without a visit.',
  copy: 'Copy the link',
  share: 'Share',
  qr: 'Show as a QR code',
  qrCaption: 'Scan with a second device to host from there too',
  saved: 'I saved it',
  openConsole: 'Open the host console',
  saveFirst: 'Tick the box once the link is somewhere safe.',
} as const;

const L = NEW_LABEL;

/**
 * Errors the page itself sets in `errors`, beside the server's codes: the first shows Try again, the second Start over.
 * `keyWay` is no error line of its own: where the key is optional, it makes the key field show the way on without a
 * key (NEW_LABEL.keyOpenWrong) when a create that carried a key must wait.
 */
export const NEW_ERROR = { retry: 'retry', startOver: 'start-over', keyWay: 'key-way' } as const;

/** Which part of the form shows each server code. A code that is not listed shows beside the Start button. */
const AT_CUBES = ['cubes', 'cube', 'cube-name', 'cube-twice'] as const;
const AT_OPTIONS = ['minutes', 'name', 'name-taken'] as const;

const ICON = {
  up: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 4l6 7h-4v5H8v-5H4z" fill="currentColor"/></svg>'),
  down: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 16l-6-7h4V4h4v5h4z" fill="currentColor"/></svg>'),
  remove: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>'),
  alert: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 2.5l8.5 15h-17z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8v4.5M10 15v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'),
} as const;

/** An own, non-empty error of the model, or null. */
function errorOf(model: NewModel, code: string): string | null {
  const text = Object.hasOwn(model.errors, code) ? model.errors[code] : null;
  return typeof text === 'string' && text !== '' ? text : null;
}

const errorLine = (id: string, text: string | null): Safe | null => (text === null ? null : html`<p class="dr-error" id="${id}">${text}</p>`);

/** The QR code of a link, from the encoder's own picture. Null when the link is too long to encode. */
function qrPicture(text: string, label: string): Safe | null {
  try {
    return qrSvg(text, { label });
  } catch {
    return null;
  }
}

const pickKey = (pick: NewPick): string => ('libraryId' in pick ? `l:${pick.libraryId}` : `n:${handleKey(pick.name)}`);

// ---------- the form, part by part ----------

function setupPart(model: NewModel, lastSetup: boolean): Safe {
  const error = errorOf(model, 'title');
  return html`<div class="dr-stack">${lastSetup ? html`<p class="dr-n-quiet"><button type="button" class="dr-quiet" data-act="${NEW_ACT.lastSetup}">${L.lastSetup}</button></p>` : null}<div class="dr-field"><label class="dr-label" for="dr-n-title">${L.title}</label><input id="dr-n-title" class="dr-input" type="text" data-field="title" value="${model.title}" maxlength="${DRAFT_LIMITS.title}" placeholder="${L.titlePlaceholder}" autocomplete="off" enterkeyhint="next" aria-describedby="${error === null ? 'dr-n-title-hint' : 'dr-n-title-hint dr-n-title-error'}"${error === null ? null : raw(' aria-invalid="true"')} /><p class="dr-hint" id="dr-n-title-hint">${L.titleHint}</p>${errorLine('dr-n-title-error', error)}</div></div>`;
}

function pickRow(pick: NewPick, i: number, last: number): Safe {
  const owner = 'libraryId' in pick ? ownerLine(pick.owner) : '';
  return html`<li class="dr-n-pick"><span class="dr-n-pick__num">${i + 1}</span><span class="dr-n-pick__who"><span class="dr-n-pick__name">${pick.name}</span>${owner === '' ? null : html`<span class="dr-n-pick__owner">${owner}</span>`}</span><span class="dr-n-pick__tools"><button type="button" class="dr-n-tool" data-act="${NEW_ACT.cubeUp}" data-value="${i}" aria-label="${L.up}: ${pick.name}"${i === 0 ? raw(' disabled') : null}>${ICON.up}</button><button type="button" class="dr-n-tool" data-act="${NEW_ACT.cubeDown}" data-value="${i}" aria-label="${L.down}: ${pick.name}"${i === last ? raw(' disabled') : null}>${ICON.down}</button><button type="button" class="dr-n-tool" data-act="${NEW_ACT.cubeRemove}" data-value="${i}" aria-label="${L.remove}: ${pick.name}">${ICON.remove}</button></span></li>`;
}

function libraryButton(id: string, name: string, owner: string): Safe {
  return html`<li><button type="button" class="dr-n-found" data-act="${NEW_ACT.pickCube}" data-id="${id}"><span class="dr-n-found__name">${name}</span>${ownerLine(owner) === '' ? null : html`<span class="dr-n-found__owner">${ownerLine(owner)}</span>`}</button></li>`;
}

function cubesPart(model: NewModel): Safe {
  const picked = new Set(model.picks.map(pickKey));
  const full = model.picks.length >= DRAFT_LIMITS.cubes;
  const want = model.search.trim().toLowerCase();
  const matches: { id: string; cube: PublicCube }[] = [];
  if (model.library !== null && want.length >= 2 && !full) {
    for (const [id, cube] of model.library) {
      if (matches.length >= 8) break;
      if (picked.has(`l:${id}`)) continue;
      const name = typeof cube.name === 'string' ? cube.name : '';
      const owner = typeof cube.owner === 'string' ? cube.owner : '';
      if (name.toLowerCase().includes(want) || owner.toLowerCase().includes(want)) matches.push({ id, cube });
    }
  }
  const recent = want === '' && !full ? model.recent.filter((pick): pick is Extract<NewPick, { libraryId: string }> => 'libraryId' in pick && !picked.has(pickKey(pick))).slice(0, 5) : [];
  const typedClean = cleanText(model.typed, DRAFT_LIMITS.cubeName);
  const typedTwice = typedClean !== null && picked.has(`n:${handleKey(typedClean)}`);
  const errors = AT_CUBES.map((code) => errorOf(model, code)).filter((text): text is string => text !== null);
  const list =
    model.picks.length === 0
      ? html`<p class="dr-n-empty">${L.noPicks}</p>`
      : html`<ol class="dr-n-picks" role="list">${model.picks.map((pick, i) => pickRow(pick, i, model.picks.length - 1))}</ol>`;
  const results =
    matches.length > 0
      ? html`<div class="dr-n-results"><p class="dr-n-results__head">${L.found}</p><ul class="dr-n-results__list" role="list">${matches.map((match) => libraryButton(match.id, match.cube.name, match.cube.owner))}</ul></div>`
      : recent.length > 0
        ? html`<div class="dr-n-results"><p class="dr-n-results__head">${L.recent}</p><ul class="dr-n-results__list" role="list">${recent.map((pick) => libraryButton(pick.libraryId, pick.name, pick.owner))}</ul></div>`
        : model.library === null
          ? html`<p class="dr-hint">${L.libraryWait}</p>`
          : want.length >= 2 && !full
            ? html`<p class="dr-hint">${L.noMatch}</p>`
            : null;
  return html`<fieldset class="dr-n-set dr-stack"><legend class="dr-n-legend">${L.cubes} <span class="dr-n-count">${model.picks.length} of ${DRAFT_LIMITS.cubes}</span></legend><p class="dr-hint">${L.cubesHint}</p>${list}${errors.map((text) => html`<p class="dr-error">${text}</p>`)}${full ? html`<p class="dr-hint">${L.full}</p>` : null}<div class="dr-field"><label class="dr-label" for="dr-n-search">${L.search}</label><input id="dr-n-search" class="dr-input" type="search" data-field="search" value="${model.search}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" aria-describedby="dr-n-search-hint" /><p class="dr-hint" id="dr-n-search-hint">${L.searchHint}</p></div>${results}<div class="dr-field"><label class="dr-label" for="dr-n-typed">${L.typed}</label><div class="dr-n-inline"><input id="dr-n-typed" class="dr-input" type="text" data-field="typed" value="${model.typed}" maxlength="${DRAFT_LIMITS.cubeName}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-describedby="${typedTwice ? 'dr-n-typed-hint dr-n-typed-error' : 'dr-n-typed-hint'}"${typedTwice ? raw(' aria-invalid="true"') : null} /><button type="button" class="button button--ghost" data-act="${NEW_ACT.addByName}"${typedClean === null || typedTwice || full ? raw(' aria-disabled="true"') : null}>${L.add}</button></div><p class="dr-hint" id="dr-n-typed-hint">${L.typedHint}</p>${errorLine('dr-n-typed-error', typedTwice ? L.twice : null)}</div></fieldset>`;
}

function optionsPart(model: NewModel): Safe {
  const minutes = Number.isFinite(model.minutes) ? String(model.minutes) : '';
  const range = DRAFT_LIMITS.roundMinutes;
  const minutesBad = minutes !== '' && (!Number.isInteger(model.minutes) || model.minutes < range.min || model.minutes > range.max);
  const minutesError = errorOf(model, 'minutes') ?? (minutesBad ? DRAFT_MESSAGES.minutes : null);
  const typed = model.handle;
  const long = Array.from(typed.trim()).length >= DRAFT_LIMITS.handle.min;
  const nameError = !model.playing ? null : (errorOf(model, 'name') ?? errorOf(model, 'name-taken') ?? (long && cleanHandle(typed) === null ? DRAFT_MESSAGES.name : null));
  const handle = !model.playing
    ? null
    : html`<div class="dr-field dr-n-handle"><label class="dr-label" for="dr-n-handle">${L.handle}</label><input id="dr-n-handle" class="dr-input" type="text" data-field="handle" value="${typed}" maxlength="${DRAFT_LIMITS.handle.max}" autocomplete="nickname" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="next"${nameError === null ? null : raw(' aria-describedby="dr-n-handle-error" aria-invalid="true"')} />${errorLine('dr-n-handle-error', nameError)}</div>`;
  return html`<div class="dr-stack"><div class="dr-field"><label class="dr-label" for="dr-n-minutes">${L.minutes}</label><input id="dr-n-minutes" class="dr-input dr-n-minutes" type="number" inputmode="numeric" data-field="minutes" value="${minutes}" min="${range.min}" max="${range.max}" step="5" aria-describedby="${minutesError === null ? 'dr-n-minutes-hint' : 'dr-n-minutes-hint dr-n-minutes-error'}"${minutesError === null ? null : raw(' aria-invalid="true"')} /><p class="dr-hint" id="dr-n-minutes-hint">${L.minutesHint}</p>${errorLine('dr-n-minutes-error', minutesError)}</div><div class="dr-n-tickrow"><label class="dr-n-tick" for="dr-n-practice"><input id="dr-n-practice" type="checkbox" data-field="practice" value="on"${model.practice ? raw(' checked') : null} aria-describedby="dr-n-practice-hint" /><span>${L.practice}</span></label><p class="dr-hint" id="dr-n-practice-hint">${L.practiceHint}</p></div><div class="dr-n-tickrow"><label class="dr-n-tick" for="dr-n-playing"><input id="dr-n-playing" type="checkbox" data-field="playing" value="on"${model.playing ? raw(' checked') : null} aria-describedby="dr-n-playing-hint" /><span>${L.playing}</span></label><p class="dr-hint" id="dr-n-playing-hint">${L.playingHint}</p>${handle}</div></div>`;
}

/** "Keep it open longer", folded away until it holds a time or an error. */
function morePart(model: NewModel): Safe {
  const error = errorOf(model, 'closes');
  const value = typeof model.closesAt === 'string' ? model.closesAt : '';
  const open = value !== '' || error !== null;
  return html`<details class="dr-n-more"${open ? raw(' open') : null}><summary>${L.more}</summary><div class="dr-field"><label class="dr-label" for="dr-n-closes">${L.closes}</label><input id="dr-n-closes" class="dr-input" type="datetime-local" data-field="closesAt" value="${value}" aria-describedby="${error === null ? 'dr-n-closes-hint' : 'dr-n-closes-hint dr-n-closes-error'}"${error === null ? null : raw(' aria-invalid="true"')} /><p class="dr-hint" id="dr-n-closes-hint">${L.closesHint}</p>${errorLine('dr-n-closes-error', error)}</div></details>`;
}

/**
 * The host key, beside a read-only account name so a password manager can keep it. No `data-field`: never in state.
 * Where anyone may start a draft the fields are the same ones, so a typed or filled key is still saved and filled;
 * only the hint changes, and a wrong key gets one more line with the way on. The field is never `required`: the
 * form is `novalidate`, an empty key is sent as no key, and the server says whether that is enough.
 */
function keyPart(model: NewModel): Safe {
  const error = errorOf(model, 'host-key');
  if (model.create === 'open') {
    // The way on shows under a wrong key, and when a create with a key must wait (NEW_ERROR.keyWay).
    const way = error !== null || errorOf(model, NEW_ERROR.keyWay) !== null;
    const described = ['dr-n-key-hint', error === null ? null : 'dr-n-key-error', way ? 'dr-n-key-way' : null].filter((id) => id !== null).join(' ');
    return html`<div class="dr-field dr-n-key"><label class="visually-hidden" for="dr-n-user">${L.user}</label><input id="dr-n-user" class="dr-n-user" type="text" name="username" autocomplete="username" value="${L.userValue}" readonly tabindex="-1" /><label class="dr-label" for="dr-n-key">${L.key}</label><input id="dr-n-key" class="dr-input" type="password" name="password" autocomplete="current-password" data-host-key autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="${described}"${error === null ? null : raw(' aria-invalid="true"')} /><p class="dr-hint" id="dr-n-key-hint">${L.keyOpenHint}</p>${errorLine('dr-n-key-error', error)}${way ? html`<p class="dr-hint" id="dr-n-key-way">${L.keyOpenWrong}</p>` : null}</div>`;
  }
  return html`<div class="dr-field dr-n-key"><label class="visually-hidden" for="dr-n-user">${L.user}</label><input id="dr-n-user" class="dr-n-user" type="text" name="username" autocomplete="username" value="${L.userValue}" readonly tabindex="-1" /><label class="dr-label" for="dr-n-key">${L.key}</label><input id="dr-n-key" class="dr-input" type="password" name="password" autocomplete="current-password" data-host-key autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="${error === null ? 'dr-n-key-hint' : 'dr-n-key-hint dr-n-key-error'}"${error === null ? null : raw(' aria-invalid="true"')} /><p class="dr-hint" id="dr-n-key-hint">${L.keyHint}</p>${errorLine('dr-n-key-error', error)}</div>`;
}

/** The holder the controller renders Turnstile into. Its markup changes only with the site key, so the widget stays put. */
function checkPart(model: NewModel): Safe | null {
  if (model.siteKey === '') return null;
  return html`<div class="dr-n-check" data-turnstile data-site-key="${model.siteKey}" data-preview="${model.preview ? 'true' : 'false'}"></div>`;
}

const FIELD_CODES: readonly string[] = ['title', 'closes', 'host-key', ...AT_CUBES, ...AT_OPTIONS, NEW_ERROR.retry, NEW_ERROR.startOver, NEW_ERROR.keyWay];

function sendPart(model: NewModel): Safe {
  const sending = model.step === 'sending';
  const retry = errorOf(model, NEW_ERROR.retry);
  const over = errorOf(model, NEW_ERROR.startOver);
  const rest = Object.keys(model.errors)
    .filter((code) => !FIELD_CODES.includes(code))
    .map((code) => errorOf(model, code))
    .filter((text): text is string => text !== null);
  // `unavailable` keeps the form up, so it is said here when no error line already says it.
  const down = model.trouble === 'unavailable' && errorOf(model, 'unavailable') === null ? DRAFT_MESSAGES.unavailable : null;
  const lines = [retry, over, ...rest, down].filter((text): text is string => text !== null);
  const none = model.picks.length === 0;
  const mainButton = sending
    ? html`<button type="submit" class="button dr-n-start" data-act="${NEW_ACT.start}" data-working disabled>${L.starting}</button>`
    : over !== null
      ? html`<button type="submit" class="button dr-n-start" data-act="${NEW_ACT.startOver}">${L.startOver}</button>`
      : retry !== null
        ? html`<button type="submit" class="button dr-n-start" data-act="${NEW_ACT.retry}">${L.retry}</button>`
        : html`<button type="submit" class="button dr-n-start" data-act="${NEW_ACT.start}"${none ? raw(' aria-disabled="true" aria-describedby="dr-n-need"') : null}>${L.start}</button>`;
  return html`<div class="dr-stack dr-n-send">${lines.length === 0 ? null : html`<div class="dr-n-errors" role="alert">${lines.map((text) => html`<p class="dr-n-errors__line">${ICON.alert}<span>${text}</span></p>`)}</div>`}${mainButton}${none && !sending ? html`<p class="dr-hint" id="dr-n-need">${L.needCube}</p>` : null}</div>`;
}

/**
 * One fixed frame while the form is up: the same string whatever is typed, so no holder is ever replaced. The card
 * is a real form, so a password manager sees the account name and the host key as a sign-in and offers to save and
 * fill them. It has no `action` and posts nowhere: the page's policy has `form-action 'none'`, the controller stops
 * every submit, and `method="post"` keeps the key out of the address even if neither held. The one submit button
 * is the Start button, which the controller reads as a tap like any other.
 */
function formMain(): Safe {
  return html`<form class="card dr-n-form dr-stack" method="post" novalidate data-new-form aria-label="${L.formLabel}"><p class="dr-n-lead">${L.lead}</p><div data-part="new.setup"></div><div data-part="new.cubes"></div><div data-part="new.options"></div><div data-part="new.more"></div><div data-part="new.key"></div><div data-part="new.check"></div><div data-part="new.send"></div></form>`;
}

// ---------- the save-your-link step ----------

function saveMain(model: NewModel): Safe {
  const link = typeof model.link === 'string' ? model.link : '';
  return html`<section class="card dr-n-save dr-stack"><p class="eyebrow">${L.saveEyebrow}</p><h2 class="dr-n-save__head">${L.saveHead}</h2><p class="dr-n-save__words">${L.saveWords}</p><p class="dr-n-link">${link}</p><p class="dr-n-actions"><button type="button" class="${model.saved ? 'button button--ghost' : 'button'}" data-act="${NEW_ACT.copyLink}">${L.copy}</button><button type="button" class="button button--ghost" data-act="${NEW_ACT.shareLink}">${L.share}</button></p><div data-part="new.qr"></div><div data-part="new.done"></div></section>`;
}

/** The link as a QR code, folded away. Its markup changes only with the link, so it stays open once opened. */
function qrPart(model: NewModel): Safe | null {
  const link = typeof model.link === 'string' ? model.link : '';
  const picture = link === '' ? null : qrPicture(link, 'QR code of your host link');
  if (picture === null) return null;
  return html`<details class="dr-n-qr"><summary data-act="${NEW_ACT.linkQr}">${L.qr}</summary>${qrCard(picture, { code: null, caption: L.qrCaption })}</details>`;
}

function donePart(model: NewModel): Safe {
  return html`<div class="dr-stack dr-n-done"><button type="button" class="dr-n-savedbox" role="checkbox" aria-checked="${model.saved ? 'true' : 'false'}" data-act="${NEW_ACT.saved}"><span class="dr-n-savedbox__box" aria-hidden="true"></span><span>${L.saved}</span></button><button type="button" class="${model.saved ? 'button dr-n-start' : 'button button--ghost dr-n-start'}" data-act="${NEW_ACT.openConsole}"${model.saved ? null : raw(' disabled aria-describedby="dr-n-savefirst"')}>${L.openConsole}</button>${model.saved ? null : html`<p class="dr-hint" id="dr-n-savefirst">${L.saveFirst}</p>`}</div>`;
}

function troubleMain(why: string): Safe {
  const words = why === 'preview' ? DRAFT_MESSAGES.preview : why === 'not-set-up' ? DRAFT_MESSAGES['not-set-up'] : DRAFT_MESSAGES.unavailable;
  return html`<section class="card dr-stack dr-n-trouble"><h2 class="dr-n-save__head">${L.troubleHead}</h2><p>${words}</p></section>`;
}

/** No one may start a draft right now (the owner's off switch). Drafts that are running are not touched by it. */
function closedMain(): Safe {
  return html`<section class="card dr-stack dr-n-trouble"><h2 class="dr-n-save__head">${L.closedHead}</h2><p>${L.closedWords}</p></section>`;
}

// ---------- the whole page ----------

/**
 * Every part of the create page for one model. `opts.lastSetup` is whether this device has a saved setup
 * (`store.hasSetup()`): "Use my last setup" is left out when it is false. Left out, the button shows.
 */
export function renderNew(model: NewModel, opts: { lastSetup?: boolean } = {}): Parts {
  const parts: Record<string, Safe | null> = {
    main: null,
    sheet: null,
    'new.setup': null,
    'new.cubes': null,
    'new.options': null,
    'new.more': null,
    'new.key': null,
    'new.check': null,
    'new.send': null,
    'new.qr': null,
    'new.done': null,
  };
  if (model.step === 'save-link') {
    parts.main = saveMain(model);
    parts['new.qr'] = qrPart(model);
    parts['new.done'] = donePart(model);
    return parts;
  }
  if (model.trouble === 'not-set-up' || model.trouble === 'preview') {
    parts.main = troubleMain(model.trouble);
    return parts;
  }
  if (model.create === 'closed') {
    parts.main = closedMain();
    return parts;
  }
  parts.main = formMain();
  parts['new.setup'] = setupPart(model, opts.lastSetup !== false);
  parts['new.cubes'] = cubesPart(model);
  parts['new.options'] = optionsPart(model);
  parts['new.more'] = morePart(model);
  parts['new.key'] = keyPart(model);
  parts['new.check'] = checkPart(model);
  parts['new.send'] = sendPart(model);
  return parts;
}
