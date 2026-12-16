// The install help views: the Me sheet row, the Done line, the home card and the sheet for each way. The markup is
// read back: known tags only, every button typed and named, known acts only, no private or user text at all.
// Spec: docs/drafts/PAGES.md section 8.3. Run: node --test tests/drafts/client/render-install.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PLAYER_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { DRAFTS_APP } from '../../../src/lib/drafts/client/app.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import type { InstallHelp, InstallWay } from '../../../src/lib/drafts/client/install.ts';
import { INSTALL_LABEL, installCard, installLine, installMenuItem, installSheet } from '../../../src/lib/drafts/client/render-install.ts';

const L = INSTALL_LABEL;
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const WAYS: InstallWay[] = ['prompt', 'ios-safari', 'ios-other'];
const TAGS = new Set(['svg', 'path', 'rect', 'g', 'div', 'span', 'p', 'ol', 'ul', 'li', 'button', 'section', 'h2', 'h3']);
const ACTS = new Set<string>([PLAYER_ACT.installOpen, PLAYER_ACT.install, PLAYER_ACT.installLater, PLAYER_ACT.closeSheet]);
const help = (way: InstallWay): InstallHelp => ({ way });
const acts = (markup: string): string[] => [...markup.matchAll(/data-act="([^"]*)"/g)].map((match) => match[1]);

/** The markup holds known tags only, no handler, no style, no link; every button is typed, named and known. */
function sound(part: Safe, at: string): string {
  const markup = part.html;
  for (const tag of markup.matchAll(/<\/?([a-zA-Z][\w-]*)/g)) assert.ok(TAGS.has(tag[1]), `${at}: tag ${tag[1]}`);
  for (const tag of markup.matchAll(/<[^>]*>/g)) {
    assert.ok(!/\son\w+\s*=|\sstyle\s*=|\shref\s*=|\ssrc\s*=|javascript:|url\(/i.test(tag[0]), `${at}: ${tag[0]}`);
  }
  for (const button of markup.matchAll(/<button\b([^>]*)>(.*?)<\/button>/g)) {
    assert.match(button[1], /type="button"/, `${at}: a button with no type`);
    assert.match(button[1], /data-act="[a-z-]+"/, `${at}: a button with no act`);
    assert.ok(button[2].replace(/<[^>]*>/g, '').trim().length > 0, `${at}: a button with no name`);
  }
  for (const act of acts(markup)) assert.ok(ACTS.has(act), `${at}: unknown act ${act}`);
  for (const svg of markup.matchAll(/<svg\b[^>]*>/g)) assert.ok(/aria-hidden="true"/.test(svg[0]) || /role="img" aria-label="[^"]+"/.test(svg[0]), `${at}: a picture with no name`);
  const text = plain(part);
  assert.ok(!DASH.test(markup), `${at}: a long dash`);
  assert.ok(!/\bcubes?\b/.test(text), `${at}: a lowercase Cube`);
  assert.ok(!text.includes('undefined') && !text.includes('null') && !text.includes('[object'), at);
  return text;
}

test('the labels follow the house rules and say the lines the spec gives', () => {
  for (const [key, text] of Object.entries(L)) {
    assert.ok(!DASH.test(text), key);
    assert.ok(!/\bcubes?\b/.test(text), key);
    assert.ok(!/flight|ballot|stag(?:e|ed|ing)\b|\btables?\b/i.test(text), key);
    assert.ok(!/\s{2,}|^\s|\s$/.test(text), key);
  }
  assert.equal(L.menu, 'Add to Home Screen');
  assert.equal(L.install, 'Install');
  assert.equal(L.later, 'Not now');
  assert.equal(L.noShare, 'If you do not see Share, tap the three dots first.');
  assert.equal(L.joinFirst, 'Join first, then add it. Your place comes along.');
  assert.equal(L.linksInSafari, 'Links and QR codes open in Safari. In the app, type the door code.');
  assert.equal(L.otherBrowser, 'Open this page in Safari to add it.');
  assert.ok(L.sheetHead.includes(DRAFTS_APP.name) && L.cardHead.includes(DRAFTS_APP.name), 'the app name comes from DRAFTS_APP');
});

test('the Me sheet row shows whenever there is help, and never without it', () => {
  assert.equal(installMenuItem(null), null);
  for (const way of WAYS) {
    const row = installMenuItem(help(way));
    assert.ok(row);
    assert.equal(row.html, `<button type="button" class="dr-p-menu__item" data-act="install-open">Add to Home Screen</button>`);
    sound(row, way);
  }
});

test('the Done line is one quiet line with one text button', () => {
  assert.equal(installLine(false), null);
  const line = installLine(true);
  assert.ok(line);
  const text = sound(line, 'line');
  assert.equal(text, `${L.line} ${L.menu}`);
  assert.deepEqual(acts(line.html), ['install-open']);
  assert.match(line.html, /^<p class="dr-i-line">.*<button type="button" class="dr-quiet" data-act="install-open">/);
  assert.ok(!line.html.includes('class="button'), 'no loud button on Done');
});

test('the home card opens the help or hides it for 30 days', () => {
  assert.equal(installCard(false), null);
  const card = installCard(true);
  assert.ok(card);
  const text = sound(card, 'card');
  assert.match(card.html, /^<section class="card dr-i-card"><h2 class="dr-p-h">/);
  assert.ok(text.includes(L.cardHead) && text.includes(L.cardLine));
  assert.deepEqual(acts(card.html), ['install-open', 'install-later']);
  assert.equal(card.html.match(/<h2/g)?.length, 1);
});

test('the sheet where the browser can ask: an Install button and "Not now"', () => {
  const sheet = installSheet(help('prompt'));
  const text = sound(sheet, 'prompt');
  assert.deepEqual(acts(sheet.html), ['install', 'install-later']);
  assert.match(sheet.html, /<button type="button" class="button" data-act="install">Install<\/button>/);
  assert.match(sheet.html, /<button type="button" class="dr-quiet" data-act="install-later">Not now<\/button>/);
  assert.ok(text.includes(L.sheetHead) && text.includes(L.promptLine));
  assert.ok(!sheet.html.includes('<ol'), 'no steps where one tap does it');
  assert.ok(!text.includes('Safari'));
});

test('the sheet on iPhone Safari: three steps, the drawn Share mark, the two iPhone lines, then "Not now"', () => {
  const sheet = installSheet(help('ios-safari'));
  const text = sound(sheet, 'ios-safari');
  assert.equal(sheet.html.match(/<li><span class="dr-i-step">/g)?.length, 3, 'three steps');
  assert.match(sheet.html, /<ol class="dr-i-steps"><li><span class="dr-i-step">Tap Share <svg class="dr-icon dr-i-share" viewBox="0 0 24 24" aria-hidden="true" focusable="false">/);
  const order = [L.step1a, L.step1b, L.step2, L.step3, L.noShare, L.joinFirst, L.linksInSafari, L.later].map((line) => text.indexOf(line));
  assert.ok(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1])), `in the spec's order: ${order.join(',')}`);
  assert.deepEqual(acts(sheet.html), ['close-sheet', 'install-later']);
  assert.ok(!acts(sheet.html).includes('install'), 'no Install button: Safari has no prompt to show');
  assert.ok(text.includes(L.menu), 'the step names the menu row');
});

test('the sheet in other iPhone browsers: one sentence, no steps and no Install button', () => {
  const sheet = installSheet(help('ios-other'));
  const text = sound(sheet, 'ios-other');
  assert.ok(text.includes('Open this page in Safari to add it.'));
  assert.ok(text.includes(L.joinFirst));
  assert.ok(!sheet.html.includes('<ol') && !sheet.html.includes('dr-i-share'));
  assert.deepEqual(acts(sheet.html), ['close-sheet', 'install-later']);
});

test('the sheet with no help left (the app was just added) says so and closes', () => {
  const sheet = installSheet(null);
  const text = sound(sheet, 'none');
  assert.ok(text.includes(L.none));
  assert.deepEqual(acts(sheet.html), ['close-sheet']);
});

test('every sheet has one heading, the app icon with a name, and a different body per way', () => {
  const bodies = new Set<string>();
  for (const way of WAYS) {
    const markup = installSheet(help(way)).html;
    assert.equal(markup.match(/<h3 class="dr-p-sheet__head">/g)?.length, 1, way);
    assert.match(markup, new RegExp(`<svg class="dr-i-icon" viewBox="0 0 512 512" role="img" aria-label="${L.iconName}"`), way);
    bodies.add(markup);
  }
  assert.equal(bodies.size, 3);
});

test('the views take no user text and no secret: the source reads no snapshot, store, route or address', () => {
  const source = readFileSync(fileURLToPath(new URL('../../../src/lib/drafts/client/render-install.ts', import.meta.url)), 'utf8');
  const imports = [...source.matchAll(/from '([^']*)'/g)].map((match) => match[1]).sort();
  assert.deepEqual(imports, ['./acts.ts', './app.ts', './html.ts', './html.ts', './icon.ts', './install.ts']);
  assert.ok(!/location|navigator|document|window|localStorage|sessionStorage|console\./.test(source), 'pure: no browser object');
  assert.equal(source.match(/\braw\(/g)?.length, 1, 'raw() is used once, on the drawn Share mark');
  assert.match(source, /const SHARE_ICON = raw\(\n\s*'<svg /, 'and that one use is a literal');
  // Equal input, equal output: nothing from outside leaks in.
  for (const way of WAYS) assert.equal(installSheet(help(way)).html, installSheet(help(way)).html);
});
