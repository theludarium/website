// The create page: the form, each part by itself, and the save-your-link step. The markup is read back: known tags
// only, no `style` and no `on...` attribute, every button and field named, known acts only. Typing in one field
// leaves every other part as it was, so nothing typed is lost, the host key stays in its field and the human check
// keeps its place. Hostile text stays text. Spec: docs/drafts/PAGES.md sections 4.1, 5.6, 12.1 and 14.
// Run: node --test tests/drafts/client/render-new.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEW_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { POISON_MARK } from '../../../src/lib/drafts/client/fixtures.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { NewModel } from '../../../src/lib/drafts/client/model.ts';
import { NEW_ERROR, NEW_LABEL, renderNew } from '../../../src/lib/drafts/client/render-new.ts';
import type { Parts } from '../../../src/lib/drafts/client/render-new.ts';
import { hostLink } from '../../../src/lib/drafts/client/route.ts';
import { DRAFT_LIMITS, DRAFT_MESSAGES } from '../../../src/lib/drafts/shared.ts';
import type { PublicCube } from '../../../src/lib/cube-library.ts';

const L = NEW_LABEL;
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const ACTS = new Set<string>(Object.values(NEW_ACT));
const FORM = ['new.setup', 'new.cubes', 'new.options', 'new.more', 'new.key', 'new.check', 'new.send'];
const SAVE = ['new.qr', 'new.done'];
const NAMES = ['main', 'sheet', ...FORM, ...SAVE];
const FIELDS = ['title', 'search', 'typed', 'minutes', 'handle', 'closesAt', 'practice', 'playing'];
const TAGS = new Set(['svg', 'path', 'div', 'span', 'p', 'ol', 'ul', 'li', 'button', 'details', 'summary', 'section', 'h2', 'label', 'input', 'fieldset', 'legend', 'figure', 'figcaption', 'form']);
const LINK = hostLink('https://theludarium.com', 'K7M2QX9BTW', 'Tk'.repeat(21) + 'T');

const cube = (name: string, owner: string): PublicCube => ({ name, owner, listUrl: 'https://cubecobra.com/cube/list/x', location: 'Indianapolis', description: null, note: null, style: 'Vintage', cardCount: 540, updatedAt: null, lending: null, format: null, discord: null }) as unknown as PublicCube;
const LIBRARY = new Map([['3', cube('Lantern', 'Fen')], ['4', cube('Thicket', 'Okafor')], ['7', cube('Saltmarsh', 'Kestrel')], ['9', cube('Salt Road', 'Sorrel')]]);

function modelOf(over: Partial<NewModel> = {}): NewModel {
  return {
    step: 'form',
    title: '',
    picks: [],
    search: '',
    typed: '',
    minutes: 50,
    practice: false,
    playing: false,
    handle: '',
    closesAt: null,
    saved: false,
    errors: {},
    link: null,
    slug: null,
    library: LIBRARY,
    recent: [],
    siteKey: '1x00000000000000000000AA',
    preview: false,
    trouble: null,
    ...over,
  };
}

const all = (parts: Parts): string =>
  Object.values(parts)
    .map((part) => part?.html ?? '')
    .join('\n');
const words = (parts: Parts, name: string): string => (parts[name] === null || parts[name] === undefined ? '' : plain(parts[name]));
const everyWord = (parts: Parts): string => NAMES.map((name) => words(parts, name)).join('\n');
const acts = (parts: Parts, name?: string): string[] => [...(name === undefined ? all(parts) : (parts[name]?.html ?? '')).matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);

function check(parts: Parts, where: string, hostile = false): void {
  assert.deepEqual(Object.keys(parts).sort(), [...NAMES].sort(), `${where}: the same part names every time`);
  assert.equal(parts.sheet, null, `${where}: the create page opens no sheet`);
  for (const [name, part] of Object.entries(parts)) {
    if (part === null) continue;
    const text = part.html;
    const at = `${where} [${name}]`;
    assert.ok(!text.includes(POISON_MARK), `${at}: a hostile string came through whole`);
    assert.ok(!text.includes('[object Object]') && !/\bundefined\b|\bNaN\b|>null</.test(text), `${at}: a value that is not text`);
    for (const match of text.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|[^">])*)>/g)) {
      const [, tag, rest] = match;
      assert.ok(TAGS.has(tag), `${at}: tag <${tag}> is not one this page writes`);
      const bare = rest.replace(/"[^"]*"/g, '""');
      assert.ok(!/\sstyle\s*=/i.test(bare), `${at}: a style attribute in <${tag}>`);
      assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${at}: an event attribute in <${tag}>`);
      assert.ok(!/=\s*[^"\s]/.test(bare), `${at}: an unquoted attribute value in <${tag}${rest}>`);
    }
    const left = text.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '');
    assert.ok(!/[<>]/.test(left), `${at}: a stray angle bracket`);
    for (const button of text.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
      assert.ok(/\saria-label="[^"]+"/.test(button[1]) || button[2].replace(/<[^>]*>/g, '').trim() !== '', `${at}: a button with no name`);
      // The Start button is the form's one submit button. Every other button is a plain one.
      assert.ok(/\sclass="[^"]*\bdr-n-start\b[^"]*"/.test(button[1]) && name === 'new.send' ? /\stype="submit"/.test(button[1]) : /\stype="button"/.test(button[1]), `${at}: a button with the wrong type`);
    }
    for (const act of text.matchAll(/data-act="([^"]*)"/g)) assert.ok(ACTS.has(act[1]), `${at}: act ${act[1]} is not a create act`);
    for (const input of text.matchAll(/<input\b((?:"[^"]*"|[^">])*)>/g)) {
      const id = /\sid="([^"]+)"/.exec(input[1]);
      assert.ok(id !== null && new RegExp(`<label class="[^"]*" for="${id[1]}">`).test(text), `${at}: a field with no label`);
      const field = /\sdata-field="([^"]*)"/.exec(input[1])?.[1] ?? null;
      if (name === 'new.key') assert.equal(field, null, `${at}: the host key is never a model field`);
      else assert.ok(field !== null && FIELDS.includes(field), `${at}: a field the controller does not know (${field})`);
      for (const describes of /\saria-describedby="([^"]+)"/.exec(input[1])?.[1].split(' ') ?? []) assert.ok(text.includes(`id="${describes}"`), `${at}: ${describes} is not on the page`);
    }
    if (!hostile) {
      const said = plain(part);
      assert.ok(!DASH.test(said), `${at}: a dash in the text`);
      assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(said.replace(/https:\/\/\S+/g, '')), `${at}: a lowercase Cube word: ${/.{0,30}\bcubes?\b.{0,30}/.exec(said)?.[0]}`);
      assert.ok(!/\b(flight|ballot|turnstile|token)\b/i.test(said.replace(/https:\/\/\S+/g, '')), `${at}: a code word on the page`);
      assert.ok(!/\bthe host\b(?! console)/i.test(said), `${at}: "the host" in the text`);
    }
  }
  const ids = [...all(parts).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, `${where}: an id twice`);
  const holders = new Set([...(parts.main?.html ?? '').matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]));
  for (const name of [...FORM, ...SAVE]) if (parts[name] !== null) assert.ok(holders.has(name), `${where}: nested part ${name} has no holder`);
  for (const name of holders) assert.ok(NAMES.includes(name), `${where}: holder ${name} is not a part the render returns`);
  assert.ok(![...FORM, ...SAVE].some((name) => /data-part=/.test(parts[name]?.html ?? '')), `${where}: a nested part holds another`);
}

const FULL: Partial<NewModel> = {
  title: 'Thursday Cube night',
  picks: [{ libraryId: '3', name: 'Lantern', owner: 'Fen' }, { name: 'Hollow Crown' }, { libraryId: '4', name: 'Thicket', owner: 'Okafor' }],
  search: 'sal',
  typed: 'Saltmarsh',
  minutes: 45,
  practice: true,
  playing: true,
  handle: 'Juniper',
  closesAt: '2026-12-19T02:00',
  recent: [{ libraryId: '7', name: 'Saltmarsh', owner: 'Kestrel' }, { name: 'Hollow Crown' }],
};

test('the empty form draws, with every field named and Start waiting for a Cube', () => {
  const parts = renderNew(modelOf());
  check(parts, 'empty form');
  for (const name of FORM) assert.ok(parts[name] !== null, name);
  for (const name of SAVE) assert.equal(parts[name], null, name);
  const fields = [...all(parts).matchAll(/data-field="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(fields.sort(), ['title', 'search', 'typed', 'minutes', 'practice', 'playing', 'closesAt'].sort());
  assert.match(parts['new.send']?.html ?? '', /data-act="start"[^>]*aria-disabled="true"/);
  assert.ok(words(parts, 'new.send').includes(L.needCube));
  assert.ok(words(parts, 'new.cubes').includes(L.noPicks));
  assert.match(parts['new.options']?.html ?? '', /data-field="minutes" value="50"/);
  assert.ok(!/ checked/.test(parts['new.options']?.html ?? ''));
  assert.ok(words(parts, 'new.options').includes(L.practiceHint) && words(parts, 'new.options').includes(L.playingHint));
  assert.equal((all(parts).match(/class="button dr-n-start"/g) ?? []).length, 1, 'one Lamplight button');
});

test('a filled form shows what was typed and picked', () => {
  const parts = renderNew(modelOf(FULL));
  check(parts, 'full form');
  assert.match(parts['new.setup']?.html ?? '', /data-field="title" value="Thursday Cube night"/);
  assert.match(parts['new.options']?.html ?? '', /data-field="minutes" value="45"/);
  assert.match(parts['new.options']?.html ?? '', /data-field="practice" value="on" checked/);
  assert.match(parts['new.options']?.html ?? '', /data-field="playing" value="on" checked/);
  assert.match(parts['new.options']?.html ?? '', /data-field="handle" value="Juniper"/);
  assert.match(parts['new.more']?.html ?? '', /<details class="dr-n-more" open>/);
  assert.match(parts['new.more']?.html ?? '', /data-field="closesAt" value="2026-12-19T02:00"/);
  const cubes = parts['new.cubes']?.html ?? '';
  const rows = [...cubes.matchAll(/<li class="dr-n-pick">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((row) => /dr-n-pick__name">([^<]+)</.exec(row)?.[1]), ['Lantern', 'Hollow Crown', 'Thicket']);
  for (const [i, row] of rows.entries()) {
    for (const act of [NEW_ACT.cubeUp, NEW_ACT.cubeDown, NEW_ACT.cubeRemove]) assert.match(row, new RegExp(`data-act="${act}" data-value="${i}"`));
  }
  assert.match(rows[0], /data-act="cube-up"[^>]*disabled/, 'the first cannot move up');
  assert.match(rows[2], /data-act="cube-down"[^>]*disabled/, 'the last cannot move down');
  assert.ok(!/data-act="cube-down"[^>]*disabled/.test(rows[0]));
  assert.ok(words(parts, 'new.cubes').includes("Fen's Cube") || words(parts, 'new.cubes').includes('Fen'));
  // The search finds Library Cubes by name or owner and skips the ones already picked.
  const found = [...cubes.matchAll(/data-act="pick-cube" data-id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(found, ['7', '9']);
  const byOwner = renderNew(modelOf({ ...FULL, search: 'okaf' }));
  assert.deepEqual(acts(byOwner, 'new.cubes').filter((act) => act === NEW_ACT.pickCube), [], 'Thicket is already picked');
  assert.ok(words(byOwner, 'new.cubes').includes(L.noMatch));
  const start = parts['new.send']?.html ?? '';
  assert.ok(/data-act="start"/.test(start) && !/aria-disabled/.test(start));
});

test('with nothing typed in the search, Cubes picked here before are offered', () => {
  const parts = renderNew(modelOf({ recent: [{ libraryId: '7', name: 'Saltmarsh', owner: 'Kestrel' }, { libraryId: '3', name: 'Lantern', owner: 'Fen' }, { name: 'Hollow Crown' }], picks: [{ libraryId: '3', name: 'Lantern', owner: 'Fen' }] }));
  check(parts, 'recent');
  assert.ok(words(parts, 'new.cubes').includes(L.recent));
  assert.deepEqual([...(parts['new.cubes']?.html ?? '').matchAll(/data-act="pick-cube" data-id="([^"]+)"/g)].map((m) => m[1]), ['7']);
  const loading = renderNew(modelOf({ library: null, search: 'sal' }));
  check(loading, 'library loading');
  assert.ok(words(loading, 'new.cubes').includes(L.libraryWait));
});

test('twelve Cubes is the most, and a name typed twice is caught', () => {
  const picks = Array.from({ length: DRAFT_LIMITS.cubes }, (_, i) => ({ name: `Lantern ${i + 1}` }));
  const full = renderNew(modelOf({ picks, search: 'sal', typed: 'Thicket' }));
  check(full, 'twelve');
  assert.ok(words(full, 'new.cubes').includes(L.full));
  assert.ok(!acts(full, 'new.cubes').includes(NEW_ACT.pickCube));
  assert.match(full['new.cubes']?.html ?? '', /data-act="add-by-name"[^>]*aria-disabled="true"/);
  const twice = renderNew(modelOf({ picks: [{ name: 'Hollow Crown' }], typed: '  hollow   CROWN ' }));
  check(twice, 'twice');
  assert.ok(words(twice, 'new.cubes').includes(L.twice));
  assert.match(twice['new.cubes']?.html ?? '', /data-act="add-by-name"[^>]*aria-disabled="true"/);
  const fine = renderNew(modelOf({ picks: [{ name: 'Hollow Crown' }], typed: 'Saltmarsh' }));
  assert.ok(!/data-act="add-by-name"[^>]*aria-disabled/.test(fine['new.cubes']?.html ?? ''));
});

test('typing in one field leaves every other part as it was', () => {
  const base = modelOf(FULL);
  const before = renderNew(base);
  const owner: Record<string, string> = { title: 'new.setup', search: 'new.cubes', typed: 'new.cubes', minutes: 'new.options', handle: 'new.options', closesAt: 'new.more', practice: 'new.options', playing: 'new.options' };
  const changes: Partial<NewModel>[] = [{ title: 'Friday' }, { search: 'lan' }, { typed: 'Salt' }, { minutes: 60 }, { handle: 'Rook' }, { closesAt: '2026-12-20T03:00' }, { practice: false }, { playing: false }];
  for (const change of changes) {
    const field = Object.keys(change)[0];
    const after = renderNew({ ...base, ...change });
    assert.equal(after.main?.html, before.main?.html, `${field}: main is a fixed frame`);
    for (const name of FORM) {
      if (name === owner[field]) assert.notEqual(after[name]?.html, before[name]?.html, `${field} is drawn in ${name}`);
      else assert.equal(after[name]?.html, before[name]?.html, `${field} leaves ${name} alone`);
    }
  }
  assert.ok(!/<input\b/.test(before.main?.html ?? ''), 'main holds no field');
  // The host key field and the human check do not change through a whole night of typing, sending and failing.
  const states: Partial<NewModel>[] = [{}, FULL, { step: 'sending' }, { errors: { cubes: 'x', minutes: 'y', [NEW_ERROR.retry]: 'z' } }, { picks: [{ name: 'Lantern' }], saved: true }, { library: null }];
  const keys = new Set(states.map((state) => renderNew(modelOf(state))['new.key']?.html));
  const checks = new Set(states.map((state) => renderNew(modelOf(state))['new.check']?.html));
  assert.equal(keys.size, 1, 'the host key stays in its field');
  assert.equal(checks.size, 1, 'the human check keeps its widget');
});

test('the host key field suits a password manager and never enters the model', () => {
  const key = renderNew(modelOf())['new.key']?.html ?? '';
  assert.match(key, /<input id="dr-n-key"[^>]*type="password"[^>]*autocomplete="current-password"/);
  assert.match(key, /<input id="dr-n-user"[^>]*autocomplete="username"[^>]*readonly/);
  assert.ok(!/data-field/.test(key));
  assert.ok(!/ value="[^"]*"[^>]*type="password"|type="password"[^>]* value=/.test(key), 'no value is ever drawn into it');
  assert.match(key, /data-host-key/);
  const wrong = renderNew(modelOf({ errors: { 'host-key': DRAFT_MESSAGES['host-key'] } }));
  check(wrong, 'wrong key');
  assert.ok(words(wrong, 'new.key').includes(DRAFT_MESSAGES['host-key']));
  assert.match(wrong['new.key']?.html ?? '', /aria-invalid="true"/);
  assert.ok(!words(wrong, 'new.send').includes(DRAFT_MESSAGES['host-key']), 'said once, by the field');
});

test('the human check has a holder only when there is a site key', () => {
  const on = renderNew(modelOf())['new.check']?.html ?? '';
  assert.match(on, /^<div class="dr-n-check" data-turnstile data-site-key="1x00000000000000000000AA" data-preview="false"><\/div>$/);
  const off = renderNew(modelOf({ siteKey: '' }));
  check(off, 'no site key');
  assert.equal(off['new.check'], null);
});

test('errors show by the field they are about, and the rest by the button', () => {
  const parts = renderNew(modelOf({ ...FULL, errors: { title: 'Title words.', cubes: 'Cubes words.', minutes: 'Minutes words.', 'name-taken': 'Name words.', closes: 'Closes words.', rate: 'Rate words.', unavailable: 'Down words.' } }));
  check(parts, 'errors');
  const at: Record<string, string> = { 'Title words.': 'new.setup', 'Cubes words.': 'new.cubes', 'Minutes words.': 'new.options', 'Name words.': 'new.options', 'Closes words.': 'new.more', 'Rate words.': 'new.send', 'Down words.': 'new.send' };
  for (const [text, part] of Object.entries(at)) {
    for (const name of FORM) assert.equal(words(parts, name).includes(text), name === part, `${text} in ${name}`);
  }
  assert.match(parts['new.send']?.html ?? '', /role="alert"/);
  assert.match(parts['new.more']?.html ?? '', /<details class="dr-n-more" open>/);
  // The page's own checks, before anything is sent.
  const local = renderNew(modelOf({ minutes: 500, playing: true, handle: 'x'.repeat(40) }));
  check(local, 'local checks');
  assert.ok(words(local, 'new.options').includes(DRAFT_MESSAGES.minutes));
  const odd = renderNew(modelOf({ minutes: Number.NaN }));
  check(odd, 'no minutes');
  assert.match(odd['new.options']?.html ?? '', /data-field="minutes" value=""/);
  // An inherited key is not an error.
  const proto = renderNew(modelOf({ errors: Object.create({ title: 'Inherited.' }) as Record<string, string> }));
  assert.ok(!everyWord(proto).includes('Inherited.'));
});

test('sending, try again and start over', () => {
  const sending = renderNew(modelOf({ ...FULL, step: 'sending' }));
  check(sending, 'sending');
  assert.match(sending['new.send']?.html ?? '', /data-act="start"[^>]*data-working[^>]*disabled|data-working[^>]*disabled/);
  assert.ok(words(sending, 'new.send').includes(L.starting));
  const retry = renderNew(modelOf({ ...FULL, errors: { [NEW_ERROR.retry]: 'No answer yet. Your draft may have started.' } }));
  check(retry, 'retry');
  assert.deepEqual(acts(retry, 'new.send'), [NEW_ACT.retry]);
  assert.ok(words(retry, 'new.send').includes('No answer yet. Your draft may have started.'));
  const over = renderNew(modelOf({ ...FULL, errors: { [NEW_ERROR.startOver]: 'That took too long.', [NEW_ERROR.retry]: 'x' } }));
  check(over, 'start over');
  assert.deepEqual(acts(over, 'new.send'), [NEW_ACT.startOver]);
  for (const parts of [sending, retry, over]) assert.equal((all(parts).match(/class="button dr-n-start"/g) ?? []).length, 1);
});

test('the save-your-link step shows the link once, and opens the console only after the tick', () => {
  const parts = renderNew(modelOf({ ...FULL, step: 'save-link', link: LINK, slug: 'K7M2QX9BTW' }));
  check(parts, 'save link');
  for (const name of FORM) assert.equal(parts[name], null, `${name}: the form is gone`);
  assert.ok(!/<input\b/.test(all(parts)), 'no field is left, so the host key is gone from the page');
  assert.ok(words(parts, 'main').includes(LINK));
  assert.ok(words(parts, 'main').includes(L.saveWords));
  assert.match(L.saveWords, /only way to run this draft/);
  assert.match(L.saveWords, /Safari may forget it after a week/);
  for (const act of [NEW_ACT.copyLink, NEW_ACT.shareLink]) assert.ok(acts(parts, 'main').includes(act), act);
  assert.match(parts['new.qr']?.html ?? '', /^<details class="dr-n-qr">/);
  assert.match(parts['new.qr']?.html ?? '', /<svg class="qr"[^>]*role="img"/);
  assert.match(parts['new.done']?.html ?? '', /role="checkbox" aria-checked="false" data-act="saved"/);
  assert.match(parts['new.done']?.html ?? '', /data-act="open-console"[^>]* disabled/);
  assert.ok(words(parts, 'new.done').includes(L.saveFirst));
  const ticked = renderNew(modelOf({ ...FULL, step: 'save-link', link: LINK, slug: 'K7M2QX9BTW', saved: true }));
  check(ticked, 'saved');
  assert.match(ticked['new.done']?.html ?? '', /aria-checked="true"/);
  assert.ok(!/data-act="open-console"[^>]* disabled/.test(ticked['new.done']?.html ?? ''));
  assert.equal(ticked['new.qr']?.html, parts['new.qr']?.html, 'the tick does not fold the QR away');
  for (const drawn of [parts, ticked]) assert.equal((all(drawn).match(/class="button(?: dr-n-start)?"/g) ?? []).length, 1, 'one Lamplight button');
  assert.match(parts.main?.html ?? '', /class="button" data-act="copy-link"/, 'copying comes first');
  assert.match(ticked['new.done']?.html ?? '', /class="button dr-n-start" data-act="open-console"/, 'then the way on');
  // A link too long for a QR still shows as text.
  const long = renderNew(modelOf({ step: 'save-link', link: `https://theludarium.com/${'x'.repeat(4000)}` }));
  check(long, 'long link');
  assert.equal(long['new.qr'], null);
  const none = renderNew(modelOf({ step: 'save-link', link: null }));
  check(none, 'no link');
});

test('a site that cannot start drafts says so and shows no form', () => {
  for (const trouble of ['not-set-up', 'preview'] as const) {
    const parts = renderNew(modelOf({ trouble: trouble as NewModel['trouble'] }));
    check(parts, trouble);
    for (const name of [...FORM, ...SAVE]) assert.equal(parts[name], null);
    assert.ok(words(parts, 'main').includes(DRAFT_MESSAGES[trouble]));
    assert.deepEqual(acts(parts), []);
  }
});

test('a site that is down for a moment keeps the form and says so by the button', () => {
  const parts = renderNew(modelOf({ trouble: 'unavailable' }));
  check(parts, 'unavailable');
  assert.ok(parts['new.setup'] !== null && parts['new.key'] !== null, 'the form stays');
  assert.ok(words(parts, 'new.send').includes(DRAFT_MESSAGES.unavailable));
  // Said once when the controller also files it as an error.
  const both = renderNew(modelOf({ trouble: 'unavailable', errors: { unavailable: DRAFT_MESSAGES.unavailable } }));
  assert.equal(words(both, 'new.send').split(DRAFT_MESSAGES.unavailable).length - 1, 1);
});

test('hostile text in every field stays text', () => {
  const hostileCube = { name: POISON_MARK, owner: POISON_MARK, listUrl: `javascript:${POISON_MARK}`, location: POISON_MARK, description: POISON_MARK, note: POISON_MARK, style: POISON_MARK, cardCount: Number.NaN, updatedAt: POISON_MARK, lending: POISON_MARK, format: POISON_MARK, discord: POISON_MARK } as unknown as PublicCube;
  const hostile: Partial<NewModel> = {
    title: POISON_MARK,
    picks: [{ libraryId: POISON_MARK, name: POISON_MARK, owner: POISON_MARK }, { name: POISON_MARK }],
    search: '"><',
    typed: POISON_MARK,
    handle: POISON_MARK,
    playing: true,
    closesAt: POISON_MARK,
    errors: { title: POISON_MARK, cubes: POISON_MARK, minutes: POISON_MARK, name: POISON_MARK, closes: POISON_MARK, 'host-key': POISON_MARK, [POISON_MARK]: POISON_MARK, [NEW_ERROR.retry]: POISON_MARK },
    link: `https://theludarium.com/${POISON_MARK}`,
    slug: POISON_MARK,
    library: new Map([[POISON_MARK, hostileCube], ['"><x', hostileCube]]),
    recent: [{ libraryId: POISON_MARK, name: POISON_MARK, owner: POISON_MARK }],
    siteKey: POISON_MARK,
  };
  for (const step of ['form', 'sending', 'save-link'] as const) {
    for (const search of ['"><', '', 'script']) check(renderNew(modelOf({ ...hostile, step, search })), `hostile ${step} ${search}`, true);
  }
  check(renderNew(modelOf({ ...hostile, trouble: POISON_MARK as unknown as NewModel['trouble'] })), 'hostile trouble', true);
});

test('the labels keep the house style', () => {
  for (const [name, text] of Object.entries(L)) {
    assert.ok(!DASH.test(text), `${name}: a dash`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${name}: Cube takes a capital`);
    assert.ok(!/\bthe host\b(?! console)/i.test(text), `${name}: "the host"`);
  }
});

test('the form is a real one that posts nowhere, so a password manager can save and fill the host key', () => {
  const parts = renderNew(modelOf(FULL));
  const main = parts.main?.html ?? '';
  assert.match(main, /^<form class="card dr-n-form dr-stack" method="post" novalidate data-new-form aria-label="[^"]+">/);
  assert.match(main, /<\/form>$/);
  assert.ok(!/\saction=/.test(main), 'no address to post to');
  assert.equal((main.match(/<form\b/g) ?? []).length, 1);
  // Every holder, the account name and the key among them, sits inside the form.
  const inside = /<form\b[^>]*>([\s\S]*)<\/form>/.exec(main)?.[1] ?? '';
  for (const name of FORM) assert.ok(inside.includes(`data-part="${name}"`), name);
  assert.ok(!FORM.some((name) => /<form\b/.test(parts[name]?.html ?? '')), 'no form inside the form');
  const key = parts['new.key']?.html ?? '';
  assert.ok(key.indexOf('autocomplete="username"') < key.indexOf('autocomplete="current-password"'), 'the account name comes first');
  assert.match(key, /name="username"/);
  assert.match(key, /name="password"/);
  // One submit button on the page, whatever it says.
  for (const model of [modelOf(), modelOf(FULL), modelOf({ ...FULL, step: 'sending' }), modelOf({ ...FULL, errors: { [NEW_ERROR.retry]: 'x' } }), modelOf({ ...FULL, errors: { [NEW_ERROR.startOver]: 'x' } })]) {
    assert.equal((all(renderNew(model)).match(/type="submit"/g) ?? []).length, 1);
  }
  // The save step is no form: the key field is gone with it.
  assert.ok(!/<form\b|type="password"/.test(all(renderNew(modelOf({ step: 'save-link', link: LINK, slug: 'K7M2QX9BTW' })))));
});

test('Use my last setup shows only when this device has one', () => {
  const shown = renderNew(modelOf(), { lastSetup: true });
  check(shown, 'a saved setup');
  assert.ok(acts(shown, 'new.setup').includes(NEW_ACT.lastSetup));
  const hidden = renderNew(modelOf(), { lastSetup: false });
  check(hidden, 'no saved setup');
  assert.deepEqual(acts(hidden, 'new.setup'), []);
  assert.ok(!everyWord(hidden).includes(L.lastSetup));
  assert.match(hidden['new.setup']?.html ?? '', /data-field="title"/, 'the title field stays');
  // A caller that does not say gets the button, as before.
  assert.ok(acts(renderNew(modelOf()), 'new.setup').includes(NEW_ACT.lastSetup));
  // Only that one part reads the flag.
  for (const name of [...FORM.filter((part) => part !== 'new.setup'), 'main']) assert.equal(hidden[name]?.html, shown[name]?.html, name);
});

// ---------- who may start a draft ----------

test('with no word on the creation mode, or the word key, the page is the one that asks for the host key', () => {
  const states: Partial<NewModel>[] = [{}, FULL, { step: 'sending' }, { errors: { 'host-key': DRAFT_MESSAGES['host-key'] } }, { trouble: 'unavailable' }];
  for (const state of states) {
    const unset = renderNew(modelOf(state));
    assert.ok(!('create' in modelOf(state)), 'the model has no mode until the server says one');
    // A word the page does not know is read as no word at all.
    for (const create of ['key', undefined, 'invite', '', 'OPEN'] as unknown as NewModel['create'][]) assert.deepEqual(renderNew(modelOf({ ...state, create })), unset);
  }
  const key = renderNew(modelOf())['new.key'];
  assert.ok(key !== null);
  assert.ok(plain(key).includes(L.keyHint));
  assert.ok(!plain(key).includes('Optional'), 'nothing calls the key optional');
  assert.ok(!plain(key).includes(L.keyOpenHint) && !plain(key).includes(L.keyOpenWrong));
});

test('where anyone may start a draft, the host key is optional and the hint says what it is for', () => {
  const parts = renderNew(modelOf({ ...FULL, create: 'open' }));
  check(parts, 'open mode');
  const key = parts['new.key']?.html ?? '';
  const said = words(parts, 'new.key');
  assert.ok(said.includes(L.key), 'the same label');
  assert.ok(said.includes(L.keyOpenHint));
  assert.ok(!said.includes(L.keyHint), 'one hint, not two');
  assert.match(L.keyOpenHint, /^Optional\. /, 'it says optional first, as the title hint does');
  // The numbers in the hint are the server's own caps.
  assert.ok(L.keyOpenHint.includes(`up to ${DRAFT_LIMITS.players.open} players`));
  assert.ok(L.keyOpenHint.includes(`up to ${DRAFT_LIMITS.players.key} players`));
  assert.ok(L.keyOpenWrong.includes(`up to ${DRAFT_LIMITS.players.open} players`));
  // Still the sign-in a password manager knows, and never a field the browser or a screen reader calls required.
  assert.match(key, /<input id="dr-n-key"[^>]*type="password"[^>]*name="password"[^>]*autocomplete="current-password"/);
  assert.match(key, /<input id="dr-n-user"[^>]*name="username"[^>]*autocomplete="username"[^>]*readonly/);
  assert.match(key, /data-host-key/);
  assert.ok(!/data-field/.test(key));
  assert.ok(!/\srequired\b|aria-required/.test(all(parts)), 'nothing on the form is marked required');
  assert.ok(!/ value="[^"]*"[^>]*type="password"|type="password"[^>]* value=/.test(key), 'no value is ever drawn into it');
  // Everything but the key part is the page key mode draws.
  const asKey = renderNew(modelOf({ ...FULL, create: 'key' }));
  for (const name of NAMES.filter((part) => part !== 'new.key')) assert.equal(parts[name]?.html, asKey[name]?.html, `${name} does not change with the mode`);
  // Only the hint differs inside the key part.
  assert.equal(key.replace(plainHint(L.keyOpenHint), plainHint(L.keyHint)), asKey['new.key']?.html);
});

/** A hint as html`` writes it: these labels hold nothing that needs escaping. */
const plainHint = (text: string): string => {
  assert.ok(!/[&<>"']/.test(text));
  return text;
};

test('a key field that needs no key is still marked required nowhere, in any mode', () => {
  for (const create of [undefined, 'key', 'open'] as const) {
    const parts = renderNew(modelOf({ ...FULL, create }));
    assert.ok(!/\srequired\b|aria-required/.test(all(parts)), String(create));
    assert.match(parts.main?.html ?? '', /^<form [^>]*\bnovalidate\b/, 'the browser never blocks an empty key');
  }
});

test('where anyone may start a draft, the key part is still one string through a night', () => {
  const states: Partial<NewModel>[] = [{}, FULL, { step: 'sending' }, { errors: { cubes: 'x', minutes: 'y', [NEW_ERROR.retry]: 'z' } }, { picks: [{ name: 'Lantern' }], saved: true }, { library: null }];
  for (const create of ['key', 'open'] as const) {
    const keys = new Set(states.map((state) => renderNew(modelOf({ ...state, create }))['new.key']?.html));
    const checks = new Set(states.map((state) => renderNew(modelOf({ ...state, create }))['new.check']?.html));
    assert.equal(keys.size, 1, `${create}: the host key stays in its field`);
    assert.equal(checks.size, 1, `${create}: the human check keeps its widget`);
  }
  // The human check is the same holder in both, so a mode that arrives late never redraws the widget.
  assert.equal(renderNew(modelOf({ create: 'open' }))['new.check']?.html, renderNew(modelOf())['new.check']?.html);
  assert.equal(renderNew(modelOf({ create: 'open' })).main?.html, renderNew(modelOf()).main?.html, 'the frame is the same form');
});

test('where the key is optional, a wrong key is said by its field, with the way on', () => {
  const wrong = renderNew(modelOf({ ...FULL, create: 'open', errors: { 'host-key': DRAFT_MESSAGES['host-key'] } }));
  check(wrong, 'open mode, wrong key');
  const said = words(wrong, 'new.key');
  assert.ok(said.includes(DRAFT_MESSAGES['host-key']));
  assert.ok(said.includes(L.keyOpenWrong));
  assert.ok(said.indexOf(DRAFT_MESSAGES['host-key']) < said.indexOf(L.keyOpenWrong), 'the error first, then the way on');
  assert.match(wrong['new.key']?.html ?? '', /aria-invalid="true"/);
  assert.match(wrong['new.key']?.html ?? '', /aria-describedby="dr-n-key-hint dr-n-key-error dr-n-key-way"/);
  assert.ok(!words(wrong, 'new.send').includes(DRAFT_MESSAGES['host-key']), 'said once, by the field');
  // Key mode has no such way on: there, no key means no draft.
  assert.ok(!everyWord(renderNew(modelOf({ ...FULL, errors: { 'host-key': DRAFT_MESSAGES['host-key'] } }))).includes(L.keyOpenWrong));
});

test('where the key is optional, a create with a key that must wait shows the way on without one, by the key field', () => {
  // The controller sets NEW_ERROR.keyWay beside `slow` when the create carried a key: 20 wrong keys lock the key, not the address.
  const wait = 'Too many tries. Wait a little.';
  const waiting = renderNew(modelOf({ ...FULL, create: 'open', errors: { slow: wait, [NEW_ERROR.keyWay]: L.keyOpenWrong } }));
  check(waiting, 'open mode, a keyed create that must wait');
  const key = waiting['new.key']?.html ?? '';
  assert.ok(words(waiting, 'new.key').includes(L.keyOpenWrong));
  assert.match(key, /<p class="dr-hint" id="dr-n-key-way">/);
  assert.match(key, /aria-describedby="dr-n-key-hint dr-n-key-way"/, 'the field points at the way on, and at no error line that is not there');
  assert.ok(!/aria-invalid|dr-n-key-error/.test(key), 'the key was not called wrong');
  // The wait line is by the Start button, once, and the way on is not said twice.
  const send = words(waiting, 'new.send');
  assert.ok(send.includes(wait));
  assert.ok(!send.includes(L.keyOpenWrong), 'the marker is no error line of its own');
  assert.equal(everyWord(waiting).split(L.keyOpenWrong).length - 1, 1);
  // A create with no key that must wait gets no such line: clearing the field would change nothing.
  const keyless = renderNew(modelOf({ ...FULL, create: 'open', errors: { slow: wait } }));
  assert.ok(!everyWord(keyless).includes(L.keyOpenWrong));
  assert.match(keyless['new.key']?.html ?? '', /aria-describedby="dr-n-key-hint"/);
  // Key mode, or no word on the mode: the marker draws nothing, there no key means no draft.
  for (const create of [undefined, 'key'] as const) {
    const parts = renderNew(modelOf({ ...FULL, ...(create ? { create } : {}), errors: { slow: wait, [NEW_ERROR.keyWay]: L.keyOpenWrong } }));
    assert.ok(!everyWord(parts).includes(L.keyOpenWrong), String(create));
    assert.equal(parts['new.key']?.html, renderNew(modelOf({ ...FULL, ...(create ? { create } : {}) }))['new.key']?.html, String(create));
  }
});

test('where no one may start a draft, the page says so plainly and shows no form', () => {
  for (const state of [{}, FULL, { errors: { 'creation-closed': DRAFT_MESSAGES['creation-closed'] } }] as Partial<NewModel>[]) {
    const parts = renderNew(modelOf({ ...state, create: 'closed' }));
    check(parts, 'closed');
    for (const name of [...FORM, ...SAVE]) assert.equal(parts[name], null, name);
    const main = parts.main?.html ?? '';
    assert.match(main, /^<section class="card[^"]*"><h2 [^>]*>New drafts are closed right now<\/h2>/);
    assert.ok(words(parts, 'main').includes(L.closedHead) && words(parts, 'main').includes(L.closedWords));
    assert.ok(!/<form\b|<input\b|<button\b|data-turnstile/.test(all(parts)), 'no form, no field, no button, no human check');
    assert.deepEqual(acts(parts), []);
  }
  // A draft made a moment before the switch still gets its link, and a site fault still says its own words.
  const saved = renderNew(modelOf({ step: 'save-link', link: LINK, slug: 'K7M2QX9BTW', create: 'closed' }));
  check(saved, 'closed, save the link');
  assert.ok(words(saved, 'main').includes(L.saveHead) && !words(saved, 'main').includes(L.closedHead));
  const fault = renderNew(modelOf({ trouble: 'not-set-up', create: 'closed' }));
  assert.ok(words(fault, 'main').includes(DRAFT_MESSAGES['not-set-up']));
});
