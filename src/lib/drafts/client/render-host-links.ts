// The views of the More tab's links and settings, and the take-over forms of the lost screens (M2). The link list,
// "Make a co-host link", the one-time `new-link` sheet, the `revoke`, `settings` and `save-link` sheets, and the
// take-over cards. Pure: escaped HTML out. Host pages only.
// The host key is never in the model: `rescueKeyPart` is constant markup with `input[type=password][data-host-key]`
// and no `data-field`, read by the controller at send. A host link is drawn only inside its own sheet
// (`model.newLink` in `new-link`, `model.hostLink` in `save-link`), and never in an address.
// Spec: docs/drafts/PAGES.md sections 2.3, 4.7, 4.10 and 15.
import { DRAFT_LIMITS } from '../shared.ts';
import type { HostView } from '../shared.ts';
import { HOST_ACT } from './acts.ts';
import type { HostAct } from './acts.ts';
import { canDelete, canRevoke, closeChoices, linkRoom, revokeReach } from './host-links.ts';
import { dayTimeText } from './host-now.ts';
import { HOST_PAGE_MESSAGES } from './host-text.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import type { HostModel, HostSheet } from './model.ts';
import { button, closeButton, count, qrPicture, sheetHead, textField, warn } from './render-host-kit.ts';
import type { ConfirmWords, HostCx } from './render-host-kit.ts';
import { qrCard } from './render-pod.ts';

type Link = HostView['links'][number];

/** The link views' own labels. */
export const LINKS_LABEL = {
  // The More tab's links card.
  linksHead: 'Host links',
  mainLink: 'Main host link',
  unnamed: 'Co-host link',
  howCreate: 'Made with the draft',
  howCohost: 'Co-host link',
  howRescue: 'Take-over',
  thisDevice: 'This device',
  turnedOff: 'Turned off',
  turnOff: 'Turn off',
  makeCohost: 'Make a co-host link',
  roomFull: 'This draft has as many host links as it can hold.',
  roomFullMain: 'This draft has as many host links as it can hold. Turn one off first.',
  doorSign: 'Write the door code on the table sign. A take-over needs it.',
  // The More tab's settings card.
  settingsHead: 'Settings',
  title: 'Title',
  minutes: 'Round length',
  closes: 'Closes',
  change: 'Change the title or round length',
  laterHead: 'Keep the draft open later',
  laterNone: 'This is as late as the draft can stay open.',
  deleteDraft: 'Delete the draft',
  deleteHint: 'You can delete the draft until seats go out.',
  deleteNot: 'Seats are out, so this draft cannot be deleted. Close it instead.',
  // The cohost sheet.
  cohostHead: 'Make a co-host link',
  cohostBody: 'A co-host can run the night with you. A co-host link cannot close the draft or turn links off.',
  cohostLabel: 'Name for this link',
  cohostHint: 'Up to 40 characters, so you can tell the links apart.',
  cohostMake: 'Make the link',
  cohostClosed: 'This draft is closed, so it takes no new links.',
  // The new-link sheet.
  newHead: 'Your co-host link',
  newOnce: 'This is the only time this link is shown.',
  newBody: 'Send it to your co-host now. Anyone who has this link can run the draft.',
  newGone: 'A co-host link is shown one time only. Make a new one if you still need it.',
  newCaption: 'Scan with the co-host phone',
  copy: 'Copy the link',
  share: 'Share',
  done: 'Done',
  // The revoke sheet.
  revokeHead: 'Turn off this link?',
  revokeOne: 'This link stops working at once.',
  revokeMany: 'These stop working at once.',
  revokeAlso: 'It made these links, and they go with it.',
  revokeNoUndo: 'A link that is off cannot be turned back on.',
  revokeKeep: 'Keep it on',
  revokeYes: 'Turn off',
  revokeNotMain: 'Only the main host link can turn links off.',
  revokeOff: 'That link is already off.',
  revokeGone: 'That link is not in this draft.',
  // The settings sheet.
  setTitle: 'Title',
  setTitleHint: 'One line of up to 80 characters.',
  setMinutes: 'Round length in minutes',
  setMinutesHint: 'From 10 to 120. Rounds already on the clock keep their time.',
  setClosed: 'This draft is closed, so its settings stay as they are.',
  save: 'Save',
  cancel: 'Cancel',
  close: 'Close',
  // The save-link sheet.
  saveHead: 'Save your host link',
  saveBody: 'This device can host again. Save this link now, so you can get back in if this page closes.',
  saveRole: 'This link cannot close the draft.',
  saveNone: 'This device does not hold the link.',
  saveCaption: 'Scan with a second device',
  // The delete confirm.
  deleteHead: 'Delete this draft?',
  deleteBody: 'Everything in the draft goes: the players, their rankings and the Cubes on offer. This cannot be undone.',
  deleteYes: 'Delete the draft',
  // The take-over forms. "Take over with the host key" is the spec's own label (section 4.10), so it keeps "the host key".
  rescueOpen: 'Take over with the host key',
  rescueHead: 'Take over with the host key',
  rescueBody: 'You need the door code of this draft and the key the hosts share. You get a new host link for this device.',
  rescueWhere: "Find the door code on the big screen, on the printed door sign, or on a co-host's Door tab.",
  rescueCode: 'Door code',
  rescueCodeHint: 'The 5 symbols on the door sign.',
  rescueLabel: 'Name for the new link (optional)',
  rescueLabelHint: 'So the other hosts can tell whose link it is.',
  user: 'Account name',
  userValue: 'Cube Commonwealth host',
  key: 'Host key',
  keyHint: 'The key the Cube Commonwealth hosts share. This page never stores it. A password manager can.',
  rescue: 'Take over',
  takeHead: 'Take over a draft',
  takeBody: 'Lost your host link in the middle of a night? Type the door code of the draft. The key the hosts share comes next.',
  takeCode: 'Door code',
  takeCodeHint: "It is on the big screen, on the printed door sign, or on a co-host's Door tab.",
  takeGo: 'Find the draft',
} as const;

const L = LINKS_LABEL;

/** The longest a typed door code may be: the code, with room for the spaces a person may type between symbols. */
const CODE_MAX = 12;

const formOf = (model: HostModel): Readonly<Record<string, string>> => model.ui.form ?? {};
const typedIn = (model: HostModel, field: string): string => {
  const form = formOf(model);
  return Object.hasOwn(form, field) && typeof form[field] === 'string' ? form[field] : '';
};

/** The refusal words for one field, or null. */
function errorAt(model: HostModel, field: string): string | null {
  const error = model.ui.formError ?? null;
  return error !== null && error.field === field && typeof error.words === 'string' && error.words !== '' ? error.words : null;
}

/** The refusal words that belong to none of the fields drawn, shown above them. */
function errorElse(model: HostModel, fields: readonly string[]): Safe | null {
  const error = model.ui.formError ?? null;
  if (error === null || fields.includes(error.field) || typeof error.words !== 'string' || error.words === '') return null;
  return html`<p class="dr-error dr-h-links-refused">${error.words}</p>`;
}

/** The name a link goes by: its label, or what kind of link it is. */
function linkName(link: Link): string {
  if (typeof link.label === 'string' && link.label !== '') return link.label;
  return link.role === 'host' ? L.mainLink : L.unnamed;
}

/** "Co-host link, made Dec 12, 6:20 pm". */
function linkFacts(link: Link): string {
  const how = link.how === 'create' ? L.howCreate : link.how === 'rescue' ? L.howRescue : L.howCohost;
  const when = dayTimeText(Date.parse(link.createdAt));
  if (link.how === 'create') return when === '' ? how : `${how}, ${when}`;
  return when === '' ? how : `${how}, made ${when}`;
}

/** A door code field. The typed text is drawn back as it is; the controller cleans it at send. */
function codeField(opts: { id: string; field: string; label: string; value: string; hint: string; error: string | null }): Safe {
  return html`<div class="dr-field"><label class="dr-label" for="${opts.id}">${opts.label}</label><input id="${opts.id}" class="dr-input dr-input--code" type="text" data-field="${opts.field}" value="${opts.value}" maxlength="${String(CODE_MAX)}" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="${
    opts.error === null ? `${opts.id}-hint` : `${opts.id}-hint ${opts.id}-error`
  }"${opts.error === null ? null : raw(' aria-invalid="true"')} /><p class="dr-hint" id="${opts.id}-hint">${opts.hint}</p>${opts.error === null ? null : html`<p class="dr-error" id="${opts.id}-error">${opts.error}</p>`}</div>`;
}

// ---------- the More tab ----------

/** The More tab's host links card: the link room line, every link with "Turn off", and "Make a co-host link". */
export function linksSection(cx: HostCx): Safe {
  const room = linkRoom(cx.host);
  const links = cx.host.links.slice(0, DRAFT_LIMITS.linksEver);
  const rows = links.map((link) => {
    const name = linkName(link);
    const off = link.revokedAt !== null && link.revokedAt !== undefined;
    const mine = link.id === cx.host.hostId;
    const chip = off ? html`<span class="dr-chip dr-chip--closed">${L.turnedOff}</span>` : mine ? html`<span class="dr-chip dr-chip--live">${L.thisDevice}</span>` : null;
    const turnOff = canRevoke(cx.host, link.id)
      ? html`<button type="button" class="dr-quiet dr-h-links-off" data-act="${HOST_ACT.revoke}" data-id="${link.id}" aria-label="${L.turnOff}: ${name}">${L.turnOff}</button>`
      : null;
    return html`<li class="${off ? 'dr-h-links-row dr-h-links-row--off' : 'dr-h-links-row'}"><div class="dr-h-links-what"><span class="dr-h-links-name">${name}</span><span class="dr-h-links-facts">${linkFacts(link)}</span></div><div class="dr-h-links-side">${chip}${turnOff}</div></li>`;
  });
  const make = !cx.live
    ? null
    : room.full
      ? html`<p class="dr-hint">${cx.host.role === 'host' ? L.roomFullMain : L.roomFull}</p>`
      : html`<p class="dr-h-actions">${button(HOST_ACT.cohostOpen, L.makeCohost)}</p>`;
  return html`<section class="card dr-stack dr-h-links-card"><h3 class="dr-h-head">${L.linksHead}</h3><p class="dr-h-links-room">${room.text}</p>${
    rows.length === 0 ? null : html`<ul class="dr-h-links-list" role="list">${rows}</ul>`
  }${make}${cx.live ? html`<p class="dr-hint">${L.doorSign}</p>` : null}</section>`;
}

/** The More tab's settings card: title, round length, close time and "Delete the draft". Null when nothing can change. */
export function settingsSection(cx: HostCx): Safe | null {
  if (!cx.live) return null;
  const draft = cx.snap.draft;
  const closes = dayTimeText(Date.parse(draft.closesAt));
  const choices = closeChoices(cx.snap, cx.model.nowMs);
  const later =
    choices.length === 0
      ? html`<p class="dr-hint">${L.laterNone}</p>`
      : html`<div class="dr-h-links-later" role="group" aria-label="${L.laterHead}"><p class="dr-label">${L.laterHead}</p><p class="dr-h-actions">${choices.map((choice) => button(HOST_ACT.closeLater, choice.label, { value: choice.value }))}</p></div>`;
  const main = cx.host.role === 'host';
  const remove = !main
    ? null
    : canDelete(cx.snap)
      ? html`<div class="dr-h-links-delete"><p class="dr-h-actions">${button(HOST_ACT.deleteDraft, L.deleteDraft, {}, 'quiet')}</p><p class="dr-hint">${L.deleteHint}</p></div>`
      : html`<p class="dr-hint">${L.deleteNot}</p>`;
  return html`<section class="card dr-stack dr-h-links-card"><h3 class="dr-h-head">${L.settingsHead}</h3><dl class="dr-h-links-set"><div><dt>${L.title}</dt><dd>${draft.title}</dd></div><div><dt>${L.minutes}</dt><dd>${count(
    draft.roundMinutes,
    'minute',
    'minutes',
  )}</dd></div>${closes === '' ? null : html`<div><dt>${L.closes}</dt><dd>${closes}</dd></div>`}</dl><p class="dr-h-actions">${button(HOST_ACT.settingsOpen, L.change)}</p>${later}${remove}</section>`;
}

// ---------- sheets ----------

function cohostSheet(cx: HostCx): Safe {
  const room = linkRoom(cx.host);
  if (!cx.live || room.full) {
    return html`${sheetHead(L.cohostHead)}${warn(!cx.live ? L.cohostClosed : cx.host.role === 'host' ? L.roomFullMain : L.roomFull)}<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  }
  return html`${sheetHead(L.cohostHead)}<p>${L.cohostBody}</p><div data-part="sheet.form"></div><p class="dr-hint">${room.text}</p><p class="dr-h-actions">${button(HOST_ACT.cohostMake, L.cohostMake, {}, 'main', true)}${closeButton(L.cancel)}</p>`;
}

function newLinkSheet(cx: HostCx, sheet: Extract<HostSheet, { kind: 'new-link' }>): Safe {
  const link = typeof cx.model.newLink === 'string' && cx.model.newLink !== '' ? cx.model.newLink : null;
  if (link === null) return html`${sheetHead(L.newHead)}<p>${L.newGone}</p><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  const picture = qrPicture(link, 'QR code of the co-host link');
  const label = typeof sheet.label === 'string' && sheet.label !== '' ? sheet.label : null;
  return html`${sheetHead(L.newHead)}${label === null ? null : html`<p class="dr-h-links-newname">${label}</p>`}${warn(L.newOnce)}<p>${L.newBody}</p>${
    picture === null ? null : qrCard(picture, { code: null, caption: L.newCaption })
  }<p class="dr-h-link">${link}</p><p class="dr-h-actions">${button(HOST_ACT.copyNewLink, L.copy, {}, 'main', true)}${button(HOST_ACT.shareNewLink, L.share)}${closeButton(L.done)}</p>`;
}

function revokeSheet(cx: HostCx, sheet: Extract<HostSheet, { kind: 'revoke' }>): Safe {
  const target = cx.host.links.find((link) => link.id === sheet.hostId) ?? null;
  if (target === null || !canRevoke(cx.host, sheet.hostId)) {
    const why =
      target === null
        ? L.revokeGone
        : cx.host.role !== 'host'
          ? L.revokeNotMain
          : target.revokedAt !== null && target.revokedAt !== undefined
            ? L.revokeOff
            : HOST_PAGE_MESSAGES['own-link'];
    return html`${sheetHead(L.turnOff)}<p>${why}</p><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  }
  const reach = revokeReach(cx.host, sheet.hostId);
  return html`${sheetHead(L.revokeHead)}${reach.length > 1 ? html`<p>${L.revokeAlso}</p>` : null}<ul class="dr-h-links-list dr-h-links-reach" role="list">${reach.map(
    (link) => html`<li class="dr-h-links-row"><div class="dr-h-links-what"><span class="dr-h-links-name">${linkName(link)}</span><span class="dr-h-links-facts">${linkFacts(link)}</span></div></li>`,
  )}</ul><p><strong>${reach.length > 1 ? L.revokeMany : L.revokeOne}</strong> ${L.revokeNoUndo}</p><p class="dr-h-actions">${closeButton(L.revokeKeep, true)}${button(HOST_ACT.revokeYes, L.revokeYes, { id: sheet.hostId })}</p>`;
}

function settingsSheet(cx: HostCx): Safe {
  if (!cx.live) return html`${sheetHead(L.settingsHead)}<p>${L.setClosed}</p><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  return html`${sheetHead(L.settingsHead)}<div data-part="sheet.form"></div><p class="dr-h-actions">${button(HOST_ACT.settingsSave, L.save, {}, 'main')}${closeButton(L.cancel, true)}</p>`;
}

function saveLinkSheet(cx: HostCx): Safe {
  const link = typeof cx.model.hostLink === 'string' && cx.model.hostLink !== '' ? cx.model.hostLink : null;
  if (link === null) return html`${sheetHead(L.saveHead)}<p>${L.saveNone}</p><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  const picture = qrPicture(link, 'QR code of your host link');
  return html`${sheetHead(L.saveHead)}<p>${L.saveBody}</p>${picture === null ? null : qrCard(picture, { code: null, caption: L.saveCaption })}<p class="dr-h-link">${link}</p>${
    cx.host.role === 'host' ? null : html`<p class="dr-hint">${L.saveRole}</p>`
  }<p class="dr-h-actions">${button(HOST_ACT.copyLink, L.copy, {}, 'main', true)}${button(HOST_ACT.shareLink, L.share)}${closeButton(L.done)}</p>`;
}

/** The body of the `cohost`, `new-link`, `revoke`, `settings` or `save-link` sheet; null for any other sheet. The cohost and settings sheets hold the part `sheet.form`. */
export function linksSheet(cx: HostCx, sheet: HostSheet): Safe | null {
  switch (sheet.kind) {
    case 'cohost':
      return cohostSheet(cx);
    case 'new-link':
      return newLinkSheet(cx, sheet);
    case 'revoke':
      return revokeSheet(cx, sheet);
    case 'settings':
      return settingsSheet(cx);
    case 'save-link':
      return saveLinkSheet(cx);
    default:
      return null;
  }
}

/** The nested part `sheet.form` while the cohost or settings sheet is open, from UI state only. Null at any other time. */
export function linksForm(model: HostModel): Safe | null {
  const kind = model.ui.sheet?.kind ?? null;
  if (kind === 'cohost') {
    return html`<div class="dr-stack dr-h-links-form">${errorElse(model, ['cohostLabel'])}${textField({
      id: 'dr-h-links-label',
      field: 'cohostLabel',
      label: L.cohostLabel,
      value: typedIn(model, 'cohostLabel'),
      hint: L.cohostHint,
      error: errorAt(model, 'cohostLabel'),
      maxlength: DRAFT_LIMITS.label,
      enterkeyhint: 'go',
    })}</div>`;
  }
  if (kind === 'settings') {
    return html`<div class="dr-stack dr-h-links-form">${errorElse(model, ['setTitle', 'setMinutes'])}${textField({
      id: 'dr-h-links-title',
      field: 'setTitle',
      label: L.setTitle,
      value: typedIn(model, 'setTitle'),
      hint: L.setTitleHint,
      error: errorAt(model, 'setTitle'),
      maxlength: DRAFT_LIMITS.title,
    })}${textField({
      id: 'dr-h-links-minutes',
      field: 'setMinutes',
      label: L.setMinutes,
      value: typedIn(model, 'setMinutes'),
      hint: L.setMinutesHint,
      error: errorAt(model, 'setMinutes'),
      maxlength: 3,
      inputmode: 'numeric',
    })}</div>`;
  }
  return null;
}

/** The words of the confirm sheet for a links act (`deleteDraftYes`); null for any other act. */
export function linksConfirm(cx: HostCx, act: HostAct, args: Readonly<Record<string, string>>): ConfirmWords | null {
  void args;
  if (act !== HOST_ACT.deleteDraftYes) return null;
  const players = cx.snap.players.length;
  const body = players === 0 ? L.deleteBody : `${L.deleteBody} ${count(players, 'player is', 'players are')} in it now.`;
  return { head: L.deleteHead, body, yes: L.deleteYes };
}

// ---------- the lost screens ----------

/**
 * On the dead-link and no-link screens: the "Take over with the host key" button, or, once `ui.rescue` is set, the
 * holders of the parts `lost.rescue` and `lost.key` with the button that sends. Null when a take-over is not on
 * offer (`live` false). The open card is the same markup every time, so a paint of the screen never touches the
 * fields inside it.
 */
export function rescueCard(model: HostModel, opts: { live: boolean }): Safe | null {
  if (!opts.live) return null;
  if (model.ui.rescue !== true) return html`<p class="dr-h-actions dr-h-links-rescueopen">${button(HOST_ACT.rescueOpen, L.rescueOpen)}</p>`;
  return html`<section class="dr-stack dr-h-links-rescue" aria-labelledby="dr-h-links-rescue-head"><h3 class="dr-h-head" id="dr-h-links-rescue-head">${L.rescueHead}</h3><p>${L.rescueBody}</p><p class="dr-hint">${L.rescueWhere}</p><div data-part="lost.rescue"></div><div data-part="lost.key"></div><p class="dr-h-actions">${button(HOST_ACT.rescue, L.rescue, {}, 'main')}</p></section>`;
}

/**
 * The part `lost.rescue`: the door code and label fields with their refusal lines, from UI state only. The words
 * of a refused host key (`formError.field` of `key`) are drawn here too, so the part that holds the key never
 * changes. Null while the form is shut.
 */
export function rescueFormPart(model: HostModel): Safe | null {
  if (model.ui.rescue !== true) return null;
  const keyError = errorAt(model, 'key');
  return html`<div class="dr-stack dr-h-links-form">${errorElse(model, ['rescueCode', 'rescueLabel', 'key'])}${codeField({
    id: 'dr-h-links-code',
    field: 'rescueCode',
    label: L.rescueCode,
    value: typedIn(model, 'rescueCode'),
    hint: L.rescueCodeHint,
    error: errorAt(model, 'rescueCode'),
  })}${textField({
    id: 'dr-h-links-who',
    field: 'rescueLabel',
    label: L.rescueLabel,
    value: typedIn(model, 'rescueLabel'),
    hint: L.rescueLabelHint,
    error: errorAt(model, 'rescueLabel'),
    maxlength: DRAFT_LIMITS.label,
    enterkeyhint: 'go',
  })}${keyError === null ? null : html`<p class="dr-error dr-h-links-refused">${L.key}: ${keyError}</p>`}</div>`;
}

const KEY_PART: Safe = html`<div class="dr-field dr-h-links-key"><div class="dr-h-links-user"><label class="dr-label" for="dr-h-links-user">${L.user}</label><input id="dr-h-links-user" class="dr-n-user" type="text" autocomplete="username" value="${L.userValue}" readonly tabindex="-1" /></div><label class="dr-label" for="dr-h-links-key">${L.key}</label><input id="dr-h-links-key" class="dr-input" type="password" autocomplete="current-password" data-host-key autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="dr-h-links-key-hint" /><p class="dr-hint" id="dr-h-links-key-hint">${L.keyHint}</p></div>`;

/**
 * The part `lost.key`: the host key input, with a read-only account name before it so a password manager can file
 * the key. Constant markup with no value, so no paint ever replaces a typed key. Null while the form is shut.
 */
export function rescueKeyPart(model: HostModel): Safe | null {
  return model.ui.rescue === true ? KEY_PART : null;
}

/** On the no-draft screen: "Take over a draft". Holds the part `lost.take`. */
export function takeOverCard(model: HostModel): Safe {
  void model;
  return html`<section class="card dr-narrow dr-stack dr-h-links-take"><h3 class="dr-h-head">${L.takeHead}</h3><p>${L.takeBody}</p><div data-part="lost.take"></div></section>`;
}

/** The part `lost.take`: the door code field (`takeCode`) and its button, from UI state only. */
export function takeOverPart(model: HostModel): Safe {
  return html`<div class="dr-stack dr-h-links-form">${errorElse(model, ['takeCode'])}${codeField({
    id: 'dr-h-links-take',
    field: 'takeCode',
    label: L.takeCode,
    value: typedIn(model, 'takeCode'),
    hint: L.takeCodeHint,
    error: errorAt(model, 'takeCode'),
  })}<p class="dr-h-actions">${button(HOST_ACT.takeOver, L.takeGo)}</p></div>`;
}
