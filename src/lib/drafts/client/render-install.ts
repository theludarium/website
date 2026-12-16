// The install help of the player page: the Me sheet row, the quiet line on Done, the home card and the sheet with
// the steps. Every piece is Safe markup through html.ts. Spec: docs/drafts/PAGES.md section 8.3.
import { PLAYER_ACT } from './acts.ts';
import { DRAFTS_APP } from './app.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import { iconPicture } from './icon.ts';
import type { InstallHelp } from './install.ts';

/** Every word these views show. The app's name comes from `DRAFTS_APP.name`. */
export const INSTALL_LABEL = {
  menu: 'Add to Home Screen',
  line: 'Here most weeks?',
  cardHead: `Keep ${DRAFTS_APP.name} one tap away`,
  cardLine: 'Add it to your Home Screen. It opens like an app, with your drafts on top.',
  sheetHead: `Add ${DRAFTS_APP.name} to your Home Screen`,
  iconName: `The ${DRAFTS_APP.name} icon`,
  promptLine: 'It opens like an app, with no address bar. Nothing to sign up for.',
  install: 'Install',
  later: 'Not now',
  close: 'Close',
  step1a: 'Tap Share',
  step1b: 'in the Safari bar.',
  step2: 'Scroll down and tap Add to Home Screen.',
  step3: 'Tap Add in the top corner.',
  noShare: 'If you do not see Share, tap the three dots first.',
  joinFirst: 'Join first, then add it. Your place comes along.',
  linksInSafari: 'Links and QR codes open in Safari. In the app, type the door code.',
  otherBrowser: 'Open this page in Safari to add it.',
  none: 'This browser cannot add the app, or it is already on your Home Screen.',
} as const satisfies Readonly<Record<string, string>>;

const L = INSTALL_LABEL;

/** Our own drawing of a share mark: an open box with an arrow going up out of it. */
const SHARE_ICON = raw(
  '<svg class="dr-icon dr-i-share" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8.5 9.5H6v11h12v-11h-2.5M12 14.5V3M8 6.5 12 2.5l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
);

const openButton = (className: string): Safe => html`<button type="button" class="${className}" data-act="${PLAYER_ACT.installOpen}">${L.menu}</button>`;
const laterButton: Safe = html`<button type="button" class="dr-quiet" data-act="${PLAYER_ACT.installLater}">${L.later}</button>`;
const closeButton: Safe = html`<button type="button" class="button button--ghost" data-act="${PLAYER_ACT.closeSheet}">${L.close}</button>`;

/** The Me sheet row "Add to Home Screen" (act `install-open`), or null when there is no help to give. */
export function installMenuItem(help: InstallHelp | null): Safe | null {
  return help === null ? null : openButton('dr-p-menu__item');
}

/** The one quiet line on the Done screen, or null. */
export function installLine(show: boolean): Safe | null {
  return show ? html`<p class="dr-i-line"><span>${L.line}</span>${openButton('dr-quiet')}</p>` : null;
}

/** The card for the `home.install` part, or null. */
export function installCard(show: boolean): Safe | null {
  if (!show) return null;
  return html`<section class="card dr-i-card"><h2 class="dr-p-h">${L.cardHead}</h2><p>${L.cardLine}</p><p class="dr-i-actions">${openButton('button button--ghost')}${laterButton}</p></section>`;
}

/** The sheet body: acts `install`, `install-later` and `close-sheet`. */
export function installSheet(help: InstallHelp | null): Safe {
  const head = html`<div class="dr-i-head">${iconPicture(DRAFTS_APP.icon, L.iconName)}<h3 class="dr-p-sheet__head">${L.sheetHead}</h3></div>`;
  if (help === null) return html`${head}<p>${L.none}</p><p class="dr-i-actions">${closeButton}</p>`;
  if (help.way === 'prompt') {
    return html`${head}<p>${L.promptLine}</p><p class="dr-i-actions"><button type="button" class="button" data-act="${PLAYER_ACT.install}">${L.install}</button>${laterButton}</p>`;
  }
  if (help.way === 'ios-other') return html`${head}<p class="dr-i-lead">${L.otherBrowser}</p><p>${L.joinFirst}</p><p class="dr-i-actions">${closeButton}${laterButton}</p>`;
  return html`${head}<ol class="dr-i-steps"><li><span class="dr-i-step">${L.step1a} ${SHARE_ICON} ${L.step1b}</span></li><li><span class="dr-i-step">${L.step2}</span></li><li><span class="dr-i-step">${L.step3}</span></li></ol><p class="dr-hint">${L.noShare}</p><ul class="dr-i-notes" role="list"><li>${L.joinFirst}</li><li>${L.linksInSafari}</li></ul><p class="dr-i-actions">${closeButton}${laterButton}</p>`;
}
