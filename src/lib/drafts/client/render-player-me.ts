// The M2 parts of the player page: "Change my name" and "Leave the draft" in the me sheet, their two sheets,
// "Change my name to X" on the other-player sheet, and the "Host lost their phone?" link. Pure: escaped HTML out,
// every string through the `html` template. This file is in the player bundle, so it imports nothing from a
// host-*.ts or render-host-*.ts file and none of the engine's heavy files (rule R10).
// Spec: docs/drafts/PAGES.md sections 3.14, 3.15 and 15.
import { DRAFT_LIMITS } from '../shared.ts';
import { PLAYER_ACT } from './acts.ts';
import { PAGES } from './app.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import type { PlayerUi } from './model.ts';
import { routeHash } from './route.ts';

/** The labels of the M2 player parts. */
export const ME_LABEL = {
  rename: 'Change my name',
  leave: 'Leave the draft',
  lostHost: 'Host lost their phone?',
  renameHead: 'Change my name',
  renameNow: 'You are',
  renameLabel: 'New name',
  renameHint: `${DRAFT_LIMITS.handle.min} to ${DRAFT_LIMITS.handle.max} characters. It shows to everyone in this draft.`,
  renameSave: 'Save',
  cancel: 'Cancel',
  leaveHead: 'Leave the draft?',
  leaveGoes: 'Your name, your ranking and the place this phone holds all go.',
  leaveBack: 'You can join again while the door is open.',
  stay: 'Stay',
  leaveYes: 'Leave the draft',
  renameTo: 'Change my name to',
  leaveSeated: 'You have a seat. Drop out instead, or ask a host.',
  renameAskHost: 'Ask a host to confirm this phone first.',
} as const;

const L = ME_LABEL;

/**
 * Menu rows for the me sheet: "Change my name" while the draft is live and this phone is confirmed, and "Leave the
 * draft" on top of that only before a seat. Null when neither is on offer.
 */
export function meExtras(opts: { live: boolean; contested: boolean; seated: boolean }): Safe | null {
  if (!opts.live || opts.contested) return null;
  return html`<button type="button" class="dr-p-menu__item" data-act="${PLAYER_ACT.rename}">${L.rename}</button>${
    opts.seated ? null : html`<button type="button" class="dr-p-menu__item" data-act="${PLAYER_ACT.leave}">${L.leave}</button>`
  }`;
}

/**
 * The quiet "Host lost their phone?" link to the host page of this draft, where a take-over starts. The link holds
 * the slug only, never a key, a code or a token, so it is safe to show to everyone. Empty for a slug that is not one.
 */
export function lostHostLink(slug: string): Safe {
  const hash = routeHash({ slug, view: null, pod: null });
  if (hash === '') return html``;
  return html`<p class="dr-p-quiet dr-p-me-lost"><a class="dr-quiet" href="${PAGES.host}${hash}">${L.lostHost}</a></p>`;
}

/** The body of the `rename` sheet: who this phone is now, the holder of part `me.rename`, then Save and Cancel. */
export function renameSheet(opts: { name: string }): Safe {
  return html`<h3 class="dr-p-sheet__head">${L.renameHead}</h3>${
    opts.name === '' ? null : html`<p class="dr-hint">${L.renameNow} ${opts.name}.</p>`
  }<div class="dr-p-me-form" data-part="me.rename"></div><p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.renameYes}">${L.renameSave}</button><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.closeSheet}">${L.cancel}</button></p>`;
}

/**
 * The part `me.rename`: the `newName` field with its hint and, when `ui.fieldErrorAt` is `newName`, the refusal
 * line. It reads UI state only, so a poll never replaces the field under a thumb.
 */
export function renameForm(ui: Pick<PlayerUi, 'newName' | 'fieldError' | 'fieldErrorAt'>): Safe {
  const typed = typeof ui.newName === 'string' ? ui.newName : '';
  const error = ui.fieldErrorAt === 'newName' && typeof ui.fieldError === 'string' && ui.fieldError !== '' ? ui.fieldError : null;
  return html`<div class="dr-field"><label class="dr-label" for="dr-p-me-name">${L.renameLabel}</label><input id="dr-p-me-name" class="dr-input" type="text" data-field="newName" value="${typed}" maxlength="${String(
    DRAFT_LIMITS.handle.max,
  )}" autocomplete="nickname" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-describedby="${error === null ? 'dr-p-me-name-hint' : 'dr-p-me-name-hint dr-p-me-name-error'}"${
    error === null ? null : raw(' aria-invalid="true"')
  } autofocus /><p class="dr-hint" id="dr-p-me-name-hint">${L.renameHint}</p>${error === null ? null : html`<p class="dr-error" id="dr-p-me-name-error">${error}</p>`}</div>`;
}

/** The body of the `leave` sheet: what goes, how to come back, then Stay (the safe choice, with the focus) and Leave the draft. */
export function leaveSheet(opts: { name: string }): Safe {
  return html`<h3 class="dr-p-sheet__head">${L.leaveHead}</h3><p>${opts.name === '' ? L.leaveGoes : `You are ${opts.name}. ${L.leaveGoes}`}</p><p class="dr-hint">${L.leaveBack}</p><p class="dr-p-actions"><button type="button" class="button" data-act="${PLAYER_ACT.closeSheet}" autofocus>${L.stay}</button><button type="button" class="button button--ghost" data-act="${PLAYER_ACT.leaveYes}">${L.leaveYes}</button></p>`;
}

/** "Change my name to Juniper", for the other-player sheet when the wanted name is nobody's. */
export function renameToButton(wanted: string): Safe {
  if (wanted === '') return html``;
  return html`<button type="button" class="button button--ghost" data-act="${PLAYER_ACT.renameTo}">${L.renameTo} ${wanted}</button>`;
}

/** The player page's own words for a refused rename or leave, or null to use the shared words. */
export function meRefusal(action: 'rename' | 'leave', error: string): string | null {
  if (action === 'leave' && error === 'seated') return L.leaveSeated;
  if (action === 'rename' && error === 'ask-host') return L.renameAskHost;
  return null;
}
