// The M2 parts of the player page: the me sheet's two new rows, the rename and leave sheets, "Change my name to X"
// and the "Host lost their phone?" link. The markup is read back: known acts only, user text escaped, each state
// with its words, a safe default focus and a way back in every sheet. The file stays out of the host bundle's
// files (rule R10).
// Spec: docs/drafts/PAGES.md sections 3.14, 3.15 and 15.
// Run: node --test tests/drafts/client/render-player-me.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PLAYER_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { PAGES } from '../../../src/lib/drafts/client/app.ts';
import { moment, POISON_MARK, poisonText } from '../../../src/lib/drafts/client/fixtures.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import { leaveSheet, lostHostLink, ME_LABEL, meExtras, meRefusal, renameForm, renameSheet, renameToButton } from '../../../src/lib/drafts/client/render-player-me.ts';
import { readRoute } from '../../../src/lib/drafts/client/route.ts';
import { DRAFT_LIMITS, DRAFT_MESSAGES } from '../../../src/lib/drafts/shared.ts';

const L = ME_LABEL;
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const ACTS = new Set<string>(Object.values(PLAYER_ACT));
const SOURCE = fileURLToPath(new URL('../../../src/lib/drafts/client/render-player-me.ts', import.meta.url));

function inert(markup: string, at: string): string[] {
  // Attributes are read from real tags only, with their quoted values blanked, so escaped text is not mistaken for one.
  for (const tag of markup.matchAll(/<[^>]*>/g)) {
    const bare = tag[0].replace(/"[^"]*"/g, '""');
    assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${at}: an on... attribute in ${tag[0]}`);
    assert.ok(!/\sstyle\s*=/i.test(bare), `${at}: a style attribute in ${tag[0]}`);
  }
  assert.ok(!/<script|<img|<form/i.test(markup), `${at}: a tag that does not belong`);
  assert.ok(!DASH.test(markup), `${at}: a dash`);
  for (const match of markup.matchAll(/<button\b[^>]*>/g)) assert.match(match[0], /type="button"/, `${at}: a button with no type`);
  const acts = [...markup.matchAll(/data-act="([^"]*)"/g)].map((match) => match[1]);
  for (const act of acts) assert.ok(ACTS.has(act), `${at}: unknown act ${act}`);
  return acts;
}

test('the me sheet rows: change my name while live and confirmed, leave only before a seat', () => {
  const rows = (opts: { live: boolean; contested: boolean; seated: boolean }): string[] => {
    const part = meExtras(opts);
    return part === null ? [] : inert(part.html, JSON.stringify(opts));
  };
  assert.deepEqual(rows({ live: true, contested: false, seated: false }), [PLAYER_ACT.rename, PLAYER_ACT.leave]);
  assert.deepEqual(rows({ live: true, contested: false, seated: true }), [PLAYER_ACT.rename]);
  assert.equal(meExtras({ live: true, contested: true, seated: false }), null);
  assert.equal(meExtras({ live: true, contested: true, seated: true }), null);
  assert.equal(meExtras({ live: false, contested: false, seated: false }), null);
  assert.equal(meExtras({ live: false, contested: false, seated: true }), null);

  const both = meExtras({ live: true, contested: false, seated: false });
  assert.ok(both !== null);
  assert.equal((both.html.match(/class="dr-p-menu__item"/g) ?? []).length, 2);
  assert.ok(both.html.includes(`>${L.rename}</button>`) && both.html.includes(`>${L.leave}</button>`));
  assert.equal(L.rename, 'Change my name');
  assert.equal(L.leave, 'Leave the draft');
});

test('the lost host link goes to the host page of this draft and holds no secret', () => {
  const slug = moment('lobby').views.host.draft.slug;
  const markup = lostHostLink(slug).html;
  assert.deepEqual(inert(markup, 'lost'), []);
  const href = /<a class="dr-quiet" href="([^"]*)">Host lost their phone\?<\/a>/.exec(markup)?.[1];
  assert.equal(href, `${PAGES.host}#d=${slug}`);
  assert.ok(!href.includes('?') && !href.includes('&'), 'no query and nothing after the slug');
  const read = readRoute(href.slice(href.indexOf('#')));
  assert.deepEqual(read.route, { slug, view: null, pod: null });
  assert.deepEqual(read.secrets, {});
});

test('a slug that is not one draws no link', () => {
  for (const bad of ['', 'x', `${POISON_MARK}slug`, 'a b', '../host', 'abc&h=token']) {
    assert.equal(lostHostLink(bad).html, '', bad);
  }
});

test('the rename sheet: head, who you are now, the holder of the field, Save and Cancel', () => {
  const markup = renameSheet({ name: 'Juniper' }).html;
  assert.deepEqual(inert(markup, 'rename'), [PLAYER_ACT.renameYes, PLAYER_ACT.closeSheet]);
  assert.ok(markup.startsWith(`<h3 class="dr-p-sheet__head">${L.renameHead}</h3>`));
  assert.ok(markup.includes('<p class="dr-hint">You are Juniper.</p>'));
  assert.equal((markup.match(/data-part="me\.rename"/g) ?? []).length, 1);
  assert.match(markup, /<div class="dr-p-me-form" data-part="me\.rename"><\/div>/, 'the holder is empty: the field is its own part');
  assert.ok(markup.includes(`data-act="${PLAYER_ACT.renameYes}">Save</button>`));
  assert.ok(markup.includes(`data-act="${PLAYER_ACT.closeSheet}">Cancel</button>`));
  assert.ok(!/data-field=/.test(markup), 'no field in the sheet body itself');
  assert.ok(!renameSheet({ name: '' }).html.includes('You are'));
});

test('the rename field reads UI state only: name, limit, hint, and the error only when it is about this field', () => {
  const empty = renameForm({ newName: '', fieldError: null, fieldErrorAt: null }).html;
  inert(empty, 'field');
  assert.equal((empty.match(/data-field="newName"/g) ?? []).length, 1);
  assert.ok(empty.includes(`maxlength="${DRAFT_LIMITS.handle.max}"`));
  assert.ok(empty.includes('value=""'));
  assert.ok(empty.includes(`<label class="dr-label" for="dr-p-me-name">${L.renameLabel}</label>`));
  assert.ok(empty.includes('id="dr-p-me-name"') && empty.includes('aria-describedby="dr-p-me-name-hint"'));
  assert.ok(empty.includes(' autofocus'), 'the field takes the focus when the sheet opens');
  assert.ok(!empty.includes('aria-invalid') && !empty.includes('dr-error'));
  assert.ok(plain(renameForm({ newName: '', fieldError: null, fieldErrorAt: null })).includes('2 to 24 characters'));

  assert.equal(renameForm({ fieldError: null }).html, empty, 'a missing name reads as empty');
  assert.ok(renameForm({ newName: 'Rook', fieldError: null, fieldErrorAt: null }).html.includes('value="Rook"'));

  const refused = renameForm({ newName: 'Rook', fieldError: DRAFT_MESSAGES['name-taken'], fieldErrorAt: 'newName' }).html;
  inert(refused, 'refused');
  assert.ok(refused.includes('aria-invalid="true"'));
  assert.ok(refused.includes('aria-describedby="dr-p-me-name-hint dr-p-me-name-error"'));
  assert.ok(refused.includes(`<p class="dr-error" id="dr-p-me-name-error">${DRAFT_MESSAGES['name-taken']}</p>`));

  // An error about another field is not this field's.
  for (const at of ['handle', 'code', 'pasted', null, undefined] as const) {
    assert.equal(renameForm({ newName: 'Rook', fieldError: 'No.', fieldErrorAt: at }).html, renameForm({ newName: 'Rook', fieldError: null, fieldErrorAt: null }).html, String(at));
  }
});

test('the rename field does not change when anything but its own UI state changes', () => {
  const ui = { newName: 'Rook', fieldError: null, fieldErrorAt: null } as const;
  const base = renameForm(ui).html;
  // The function takes the UI state alone: a poll, a new snapshot or another sheet cannot reach it.
  assert.equal(renameForm.length, 1);
  assert.equal(renameForm({ ...ui }).html, base);
  const more = { ...ui, handle: 'Other', code: 'ABCDE', pasted: 'x', note: 'Saved.', sheet: { kind: 'rename' }, watching: true, wake: true, ballot: null };
  assert.equal(renameForm(more).html, base, 'other UI state does not reach the field');
  assert.notEqual(renameForm({ ...ui, newName: 'Rooks' }).html, base);
});

test('the leave sheet says what goes and how to come back; Stay has the focus', () => {
  const sheet = leaveSheet({ name: 'Juniper' });
  const markup = sheet.html;
  assert.deepEqual(inert(markup, 'leave'), [PLAYER_ACT.closeSheet, PLAYER_ACT.leaveYes]);
  const text = plain(sheet);
  assert.ok(text.includes('Leave the draft?'));
  assert.ok(text.includes('You are Juniper.'));
  assert.match(text, /your ranking/);
  assert.match(text, /this phone/);
  assert.ok(text.includes('You can join again while the door is open.'));
  assert.match(markup, new RegExp(`data-act="${PLAYER_ACT.closeSheet}" autofocus>Stay</button>`));
  assert.equal((markup.match(/ autofocus/g) ?? []).length, 1);
  assert.ok(markup.includes(`class="button button--ghost" data-act="${PLAYER_ACT.leaveYes}">Leave the draft</button>`), 'leaving is not the bold button');
  assert.ok(!plain(leaveSheet({ name: '' })).includes('You are'));
});

test('Change my name to X', () => {
  const markup = renameToButton('Juniper').html;
  assert.deepEqual(inert(markup, 'rename-to'), [PLAYER_ACT.renameTo]);
  assert.ok(markup.endsWith('>Change my name to Juniper</button>'));
  assert.ok(!/data-(player|id|value)=/.test(markup), 'the name is read from the open sheet, not from the button');
  assert.equal(renameToButton('').html, '');
});

test('poisoned handles stay escaped everywhere a name is drawn', () => {
  const bad = poisonText('Juniper');
  const tags = (markup: string): string[] => [...markup.matchAll(/<\/?([a-z0-9]+)/g)].map((match) => match[1]);
  const drawn = [
    [renameSheet({ name: bad }), renameSheet({ name: 'Juniper' })],
    [leaveSheet({ name: bad }), leaveSheet({ name: 'Juniper' })],
    [renameToButton(bad), renameToButton('Juniper')],
    [renameForm({ newName: bad, fieldError: bad, fieldErrorAt: 'newName' }), renameForm({ newName: 'Juniper', fieldError: 'No.', fieldErrorAt: 'newName' })],
  ];
  for (const [part, clean] of drawn) {
    inert(part.html, 'poisoned');
    assert.ok(!part.html.includes(POISON_MARK), 'the raw text is not in the markup');
    assert.ok(part.html.includes('&lt;script&gt;'), 'it is shown as text');
    assert.deepEqual(tags(part.html), tags(clean.html), 'the hostile text adds no tag and closes none early');
  }
  assert.ok(plain(renameSheet({ name: bad })).includes(bad));
  assert.match(renameForm({ newName: bad, fieldError: null, fieldErrorAt: null }).html, /value="&quot;&gt;&lt;script&gt;/);
});

test('the page words for a refused leave or rename', () => {
  assert.equal(meRefusal('leave', 'seated'), 'You have a seat. Drop out instead, or ask a host.');
  assert.equal(meRefusal('rename', 'ask-host'), 'Ask a host to confirm this phone first.');
  for (const error of ['name', 'name-taken', 'stale', 'closed', 'slow', 'seated', '']) assert.equal(meRefusal('rename', error), null, `rename ${error}`);
  for (const error of ['ask-host', 'closed', 'gone', 'slow', '']) assert.equal(meRefusal('leave', error), null, `leave ${error}`);
  assert.notEqual(meRefusal('leave', 'seated'), DRAFT_MESSAGES.seated);
  assert.notEqual(meRefusal('rename', 'ask-host'), DRAFT_MESSAGES['ask-host']);
});

test('the labels keep the house style', () => {
  for (const [name, text] of Object.entries(L)) {
    assert.ok(text.length > 0, name);
    assert.ok(!DASH.test(text), `${name}: no dash`);
    assert.ok(!/\bthe host\b/i.test(text), `${name}: "the host"`);
    assert.ok(!/\b(flight|ballot|hold|reattach)\b/i.test(text), `${name}: a code word`);
  }
});

test('render-player-me.ts imports no host file and none of the heavy engine files', () => {
  const code = readFileSync(SOURCE, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
  const targets = [...code.matchAll(/(?:^|[\n;])\s*(?:import|export)\s+(?:type\s+)?(?:[^;'"]*?\sfrom\s*)?['"]([^'"\n]+)['"]/g)].map((match) => match[1]);
  assert.ok(targets.length >= 5, 'the import reader found the imports');
  const allowed = new Set(['../shared.ts', './acts.ts', './app.ts', './html.ts', './model.ts', './route.ts']);
  for (const target of targets) assert.ok(allowed.has(target), `render-player-me.ts imports ${target}`);
  for (const target of targets) assert.ok(!/host-|render-host|stage\.ts|fix\.ts|night\.ts|count\.ts|seat\.ts|words\.ts/.test(target), target);
  assert.ok(!/\bimport\s*\(/.test(code), 'no dynamic import');
});
