// The owner's drafts page, read back as markup: every column of the drafts table, the checks with their state in
// words, the clean-up line, the errors, the naming confirm, each state, user text escaped, known acts only, and the
// house style. The list is invented: no real titles, names or addresses. The page files are read as text for what
// they must and must not hold.
// Spec: docs/drafts/PAGES.md sections 10.3, 11.1 and 15.
// Run: node --test tests/drafts/client/render-owner.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PAGES } from '../../../src/lib/drafts/client/app.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import { OWNER_ACT, OWNER_CONFIRM_TITLE_ID, OWNER_LABEL, renderOwner } from '../../../src/lib/drafts/client/render-owner.ts';
import type { OwnerUi } from '../../../src/lib/drafts/client/render-owner.ts';
import type { OwnerList } from '../../../src/lib/drafts/shared.ts';

const L = OWNER_LABEL;
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const ACTS = new Set<string>(Object.values(OWNER_ACT));
const NOW = Date.parse('2026-12-15T18:00:00.000Z');
const ZONE = { timeZone: 'UTC' };
const POISON = '<img src=x onerror="alert(1)"><script>bad()</script>';
const PARTS = ['msg', 'checks', 'cleanup', 'drafts', 'errors', 'confirm'];

const SLUG_A = 'BCDFGH2345';

function listOf(): OwnerList {
  return {
    checks: [
      { ok: true, says: 'DRAFTS_DB is bound.' },
      { ok: true, says: 'All 13 drafts tables exist.' },
      { ok: false, says: 'DRAFTS_SALT is not set: add it as a secret.' },
    ],
    drafts: [
      { id: 'd_one', slug: SLUG_A, title: 'Thursday Cube night', status: 'live', createdHow: 'key', practice: false, players: 14, createdAt: '2026-12-15T16:30:00.000Z', closesAt: '2026-12-16T04:30:00.000Z', closedAt: null },
      { id: 'd_two', slug: SLUG_A, title: 'Rehearsal table', status: 'closed', createdHow: 'open', practice: true, players: 1, createdAt: '2026-12-10T01:05:00.000Z', closesAt: '2026-12-10T13:05:00.000Z', closedAt: '2026-12-10T03:00:00.000Z' },
      { id: 'd_three', slug: SLUG_A, title: 'Last year, last pod', status: 'frozen', createdHow: 'key', practice: false, players: 8, createdAt: '2025-12-20T23:00:00.000Z', closesAt: '2025-12-21T11:00:00.000Z', closedAt: '2025-12-21T04:00:00.000Z' },
    ],
    errors: [
      { id: 'e_one', route: 'POST /api/drafts/:slug', code: 'thrown', detail: 'D1_ERROR: something went wrong', draftId: 'd_one', at: '2026-12-15T17:58:30.000Z' },
      { id: 'e_two', route: 'GET /api/drafts/:slug', code: 'unavailable', detail: 'A read failed.', draftId: null, at: '2026-12-13T18:00:00.000Z' },
      { id: 'e_three', route: 'POST /api/drafts', code: 'thrown', detail: 'A draft that is gone.', draftId: 'd_gone', at: '2026-12-15T17:00:00.000Z' },
    ],
    cleanup: { closed: 2, frozen: 1, deleted: 3 },
  };
}

const uiOf = (over: Partial<OwnerUi> = {}): OwnerUi => ({ state: 'ready', list: listOf(), message: null, confirmId: null, busy: false, ...over });
const draw = (over: Partial<OwnerUi> = {}) => renderOwner(uiOf(over), NOW, ZONE);
const need = (part: Safe | null | undefined): Safe => {
  assert.ok(part, 'the part is drawn');
  return part;
};
const all = (parts: Readonly<Record<string, Safe | null>>): string => Object.values(parts).map((part) => part?.html ?? '').join('\n');
const actsIn = (markup: string): string[] => [...markup.matchAll(/data-act="([^"]*)"/g)].map((m) => m[1]);
const tags = (markup: string, tag: string): string[] => [...markup.matchAll(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, 'g'))].map((m) => m[0]);

test('the parts are always the same six names', () => {
  for (const ui of [uiOf(), uiOf({ state: 'loading', list: null }), uiOf({ state: 'auth', list: null }), uiOf({ state: 'failed', list: null }), uiOf({ confirmId: 'd_one' })]) {
    assert.deepEqual(Object.keys(renderOwner(ui, NOW, ZONE)).sort(), [...PARTS].sort());
  }
});

test('checks: each sentence with OK or Needs a fix in words, and a count of what needs a fix', () => {
  const part = need(draw().checks);
  const text = plain(part);
  assert.match(text, /Setup checks/);
  assert.match(text, /OK DRAFTS_DB is bound\./);
  assert.match(text, /OK All 13 drafts tables exist\./);
  assert.match(text, /Needs a fix DRAFTS_SALT is not set: add it as a secret\./);
  assert.match(text, /1 of 3 checks needs a fix\./);
  const items = tags(part.html, 'li');
  assert.equal(items.length, 3);
  // The state is a word in every row, never a color alone.
  for (const item of items) assert.match(item, new RegExp(`<strong[^>]*>(${L.ok}|${L.fix})</strong>`));
});

test('checks: all OK, two that need a fix, and none', () => {
  const ok = listOf();
  ok.checks = ok.checks.map((row) => ({ ...row, ok: true }));
  assert.match(plain(need(draw({ list: ok }).checks)), new RegExp(L.checksAllOk.replace('.', '\\.')));
  const two = listOf();
  two.checks[0].ok = false;
  assert.match(plain(need(draw({ list: two }).checks)), /2 of 3 checks need a fix\./);
  const none = listOf();
  none.checks = [];
  const part = need(draw({ list: none }).checks);
  assert.match(plain(part), /No checks came back\./);
  assert.doesNotMatch(part.html, /<ul/);
});

test('clean-up: the counts in one sentence, or the failed sentence as it came', () => {
  assert.match(plain(need(draw().cleanup)), /Clean-up just ran: closed 2, froze 1, deleted 3\./);
  const failed = listOf();
  failed.cleanup = { failed: 'Clean-up failed and was logged; it runs again on the next load.' };
  const text = plain(need(draw({ list: failed }).cleanup));
  assert.match(text, /Clean-up failed and was logged; it runs again on the next load\./);
  assert.doesNotMatch(text, /just ran/);
});

test('drafts: a table with a caption, header cells and every column of every row', () => {
  const part = need(draw().drafts);
  const markup = part.html;
  assert.equal(tags(markup, 'table').length, 1);
  assert.match(markup, /<caption[^>]*>The newest 50 drafts, newest first<\/caption>/);
  const heads = [...markup.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((m) => m[1]);
  assert.deepEqual(heads, [L.colTitle, L.colStatus, L.colPractice, L.colMade, L.colPlayers, L.colCreated, L.colCloses, L.colClosed, L.colOpen, L.colDelete]);
  const rows = tags(markup, 'tr').slice(1);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal([...row.matchAll(/<th scope="row"/g)].length, 1);
    assert.equal([...row.matchAll(/<td\b/g)].length, heads.length - 1);
  }
  const cells = (row: string): string[] => [...row.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) => m[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
  assert.deepEqual(cells(rows[0]), [
    'Thursday Cube night',
    'Live',
    'No',
    'Host key',
    '14',
    'Dec 15, 4:30 PM (1 hour ago)',
    'Dec 16, 4:30 AM (in 10 hours)',
    'Not yet',
    'Open',
    'Delete',
  ]);
  assert.deepEqual(cells(rows[1]).slice(0, 8), ['Rehearsal table', 'Closed', 'Yes', 'Open', '1', 'Dec 10, 1:05 AM (5 days ago)', 'Dec 10, 1:05 PM (5 days ago)', 'Dec 10, 3:00 AM (5 days ago)']);
  // Another year shows its year.
  assert.deepEqual(cells(rows[2]).slice(0, 2), ['Last year, last pod', 'Frozen']);
  assert.match(cells(rows[2])[5], /^Dec 20, 2025, 11:00 PM \(\d+ days ago\)$/);
  assert.match(plain(part), /Showing 3 drafts\./);
  // The wide table can be scrolled by keyboard and is named.
  assert.match(markup, /<div class="do-scroll" role="region" aria-labelledby="do-drafts-head" tabindex="0">/);
  assert.match(markup, /<h2 id="do-drafts-head">/);
});

test('drafts: times keep their ISO string, show in the zone asked for, and a bad date is shown as it came', () => {
  assert.match(need(draw().drafts).html, /<time datetime="2026-12-15T16:30:00.000Z">Dec 15, 4:30 PM<\/time>/);
  const indy = need(renderOwner(uiOf(), NOW, { timeZone: 'America/Indiana/Indianapolis' }).drafts);
  assert.match(indy.html, /<time datetime="2026-12-15T16:30:00.000Z">Dec 15, 11:30 AM<\/time>/);
  const odd = listOf();
  odd.drafts[0].createdAt = `not a date ${POISON}`;
  const part = need(draw({ list: odd }).drafts);
  assert.match(plain(part), /not a date <img/);
  assert.doesNotMatch(part.html, /<img|<script/);
  // An unknown zone falls back, it does not throw.
  assert.ok(renderOwner(uiOf(), NOW, { timeZone: 'Not/AZone' }).drafts);
  // No zone at all uses the device's own.
  assert.ok(renderOwner(uiOf(), NOW).drafts);
});

test('drafts: time distances in words', () => {
  const at = (ms: number): string => new Date(NOW + ms).toISOString();
  const list = listOf();
  const gaps: [number, string][] = [
    [-20_000, 'just now'],
    [20_000, 'in under a minute'],
    [-60_000, '1 minute ago'],
    [-59 * 60_000, '59 minutes ago'],
    [3 * 3_600_000, 'in 3 hours'],
    [-47 * 3_600_000, '47 hours ago'],
    [7 * 86_400_000, 'in 7 days'],
  ];
  for (const [gap, words] of gaps) {
    list.drafts = [{ ...listOf().drafts[0], createdAt: at(gap) }];
    assert.ok(plain(need(draw({ list }).drafts)).includes(`(${words})`), words);
  }
});

test('drafts: Open leads to the public view by slug alone, and Delete carries the draft id and names the draft', () => {
  const markup = need(draw().drafts).html;
  const links = tags(markup, 'a');
  assert.equal(links.length, 3);
  assert.match(links[0], new RegExp(`href="${PAGES.home}#d=${SLUG_A}"`));
  assert.match(links[0], /aria-label="Open Thursday Cube night"/);
  for (const link of links) assert.doesNotMatch(link, /[?&](k|h|c)=/);
  const buttons = tags(markup, 'button');
  assert.equal(buttons.length, 3);
  assert.match(buttons[0], /type="button"/);
  assert.match(buttons[0], /data-act="owner-remove"/);
  assert.match(buttons[0], /data-id="d_one"/);
  assert.match(buttons[0], /aria-label="Delete Thursday Cube night"/);
  assert.match(buttons[1], /data-id="d_two"/);
  // A slug that fails its check gets words, not a broken link.
  const bad = listOf();
  bad.drafts = [{ ...bad.drafts[0], slug: 'NOT A SLUG"><b>' }];
  const part = need(draw({ list: bad }).drafts);
  assert.equal(tags(part.html, 'a').length, 0);
  assert.match(plain(part), /No link/);
});

test('drafts and errors: empty lists have words and no table', () => {
  const empty = listOf();
  empty.drafts = [];
  empty.errors = [];
  const parts = draw({ list: empty });
  assert.match(plain(need(parts.drafts)), /Newest drafts No drafts yet\./);
  assert.match(plain(need(parts.errors)), /Newest errors No errors on record\./);
  assert.doesNotMatch(all(parts), /<table/);
  assert.deepEqual(actsIn(all(parts)), []);
});

test('errors: when, route, code, detail and the draft, under a caption and header cells', () => {
  const part = need(draw().errors);
  const markup = part.html;
  assert.match(markup, /<caption[^>]*>The newest 20 errors, newest first<\/caption>/);
  const heads = [...markup.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((m) => m[1]);
  assert.deepEqual(heads, [L.colWhen, L.colRoute, L.colCode, L.colDetail, L.colDraft]);
  const rows = tags(markup, 'tr').slice(1);
  assert.equal(rows.length, 3);
  const text = rows.map((row) => row.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
  // A draft in the list is named by its title, one that is gone by its id, and none in words.
  assert.equal(text[0], 'Dec 15, 5:58 PM (1 minute ago) POST /api/drafts/:slug thrown D1_ERROR: something went wrong Thursday Cube night');
  assert.equal(text[1], 'Dec 13, 6:00 PM (2 days ago) GET /api/drafts/:slug unavailable A read failed. None');
  assert.equal(text[2], 'Dec 15, 5:00 PM (1 hour ago) POST /api/drafts thrown A draft that is gone. d_gone');
  assert.match(plain(part), /Showing 3 errors\./);
  assert.deepEqual(actsIn(markup), []);
  const one = listOf();
  one.errors = one.errors.slice(0, 1);
  assert.match(plain(need(draw({ list: one }).errors)), /Showing 1 error\./);
});

test('confirm: names the draft, Cancel first with the focus, Delete carries the id', () => {
  assert.equal(draw().confirm, null);
  const part = need(draw({ confirmId: 'd_two' }).confirm);
  assert.match(plain(part), /Delete this draft\? Delete Rehearsal table \? The draft and everything in it are gone for good\./);
  assert.match(part.html, new RegExp(`<h2 id="${OWNER_CONFIRM_TITLE_ID}">`));
  const buttons = tags(part.html, 'button');
  assert.equal(buttons.length, 2);
  assert.match(buttons[0], /data-act="owner-cancel"/);
  assert.match(buttons[0], /data-focus/);
  assert.match(buttons[0], />Cancel</);
  assert.match(buttons[1], /data-act="owner-confirm"/);
  assert.match(buttons[1], /data-id="d_two"/);
  assert.match(buttons[1], />Delete</);
  assert.doesNotMatch(buttons[1], /data-focus/);
  for (const button of buttons) assert.doesNotMatch(button, /disabled/);
});

test('confirm: both buttons are off while the delete is on its way, and an id that is not in the list draws nothing', () => {
  const busy = need(draw({ confirmId: 'd_one', busy: true }).confirm);
  const buttons = tags(busy.html, 'button');
  for (const button of buttons) assert.match(button, / disabled>/);
  assert.match(buttons[1], />Deleting</);
  assert.equal(draw({ confirmId: 'd_nobody' }).confirm, null);
  assert.equal(draw({ confirmId: 'd_one', list: null }).confirm, null);
});

test('msg: the message as it is, with words for loading and for a failure that sent none', () => {
  assert.equal(draw().msg, null);
  assert.equal(plain(need(draw({ message: 'No such draft.' }).msg)), 'No such draft.');
  assert.equal(plain(need(draw({ state: 'loading', list: null }).msg)), L.loading);
  assert.equal(plain(need(draw({ state: 'failed', list: null }).msg)), L.failed);
  assert.equal(plain(need(draw({ state: 'failed', list: null, message: 'The DRAFTS_DB binding is missing.' }).msg)), 'The DRAFTS_DB binding is missing.');
  // A reload with a list on the page stays quiet.
  assert.equal(draw({ state: 'loading' }).msg, null);
  assert.equal(draw({ message: '' }).msg, null);
});

test('states: loading and failed with no list draw only the message; a reload keeps the list; auth draws no list at all', () => {
  for (const state of ['loading', 'failed'] as const) {
    const parts = draw({ state, list: null });
    assert.ok(parts.msg);
    for (const name of ['checks', 'cleanup', 'drafts', 'errors', 'confirm']) assert.equal(parts[name], null, `${state} ${name}`);
  }
  const again = draw({ state: 'loading' });
  for (const name of ['checks', 'cleanup', 'drafts', 'errors']) assert.ok(again[name], name);
  const failedAgain = draw({ state: 'failed', message: 'The drafts database failed; try again soon.' });
  assert.ok(failedAgain.drafts);
  const auth = draw({ state: 'auth', confirmId: 'd_one', message: L.badToken });
  for (const name of ['checks', 'cleanup', 'drafts', 'errors', 'confirm']) assert.equal(auth[name], null, `auth ${name}`);
  assert.equal(plain(need(auth.msg)), L.badToken);
});

test('user text is inert everywhere: titles, check sentences, error fields, the clean-up note, the message and ids', () => {
  const list = listOf();
  list.checks[0].says = `says ${POISON}`;
  list.drafts[0] = { ...list.drafts[0], id: `d"x${POISON}`, title: `title ${POISON}` };
  list.errors[0] = { ...list.errors[0], route: `route ${POISON}`, code: `code ${POISON}`, detail: `detail ${POISON}`, draftId: list.drafts[0].id, at: `at ${POISON}` };
  list.errors[1] = { ...list.errors[1], draftId: `gone ${POISON}` };
  list.cleanup = { failed: `failed ${POISON}` };
  const parts = renderOwner({ state: 'ready', list, message: `message ${POISON}`, confirmId: list.drafts[0].id, busy: false }, NOW, ZONE);
  const markup = all(parts);
  assert.doesNotMatch(markup, /<img|<script|onerror="/);
  // No tag carries a handler or a style; the poison's own words are only text.
  const bare = markup.replace(/="[^"]*"/g, '=""');
  assert.doesNotMatch(bare, /<[^>]*\son[a-z]+=/);
  assert.doesNotMatch(bare, /<[^>]*\sstyle=/);
  // Quoted values hold no raw quote or angle bracket, so none can end its attribute or its tag.
  for (const m of markup.matchAll(/="([^"]*)"/g)) assert.doesNotMatch(m[1], /[<>]/);
  // Each one still shows, as text.
  for (const word of ['says', 'title', 'route', 'code', 'detail', 'failed', 'message', 'gone', 'at']) assert.ok(plain({ html: markup }).includes(`${word} <img`), word);
  assert.match(plain(need(parts.confirm)), /Delete title <img/);
  // The poisoned id sits whole inside its attribute.
  assert.ok(markup.includes('data-id="d&quot;x&lt;img'));
  assert.ok(markup.includes('aria-label="Delete title &lt;img'));
});

test('controls: known acts only, every button has a type and a name, and every link has words', () => {
  const markup = all(draw({ confirmId: 'd_one' }));
  const acts = actsIn(markup);
  assert.ok(acts.length > 0);
  for (const act of acts) assert.ok(ACTS.has(act), act);
  assert.deepEqual([...new Set(acts)].sort(), [OWNER_ACT.cancel, OWNER_ACT.confirm, OWNER_ACT.remove].sort());
  for (const button of tags(markup, 'button')) {
    assert.match(button, /type="button"/);
    assert.match(button, /data-act="/);
    assert.ok(button.replace(/<[^>]*>/g, '').trim().length > 0, button);
  }
  for (const link of tags(markup, 'a')) assert.ok(link.replace(/<[^>]*>/g, '').trim().length > 0, link);
  // The label of a named control starts with the words it shows.
  for (const m of markup.matchAll(/aria-label="([^"]*)"[^>]*>([^<]+)</g)) assert.ok(m[1].startsWith(m[2]), m[0]);
  // Ids are said once.
  const ids = [...markup.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  // Each aria-labelledby names an id that is drawn.
  for (const m of markup.matchAll(/aria-labelledby="([^"]*)"/g)) assert.ok(ids.includes(m[1]), m[1]);
});

test('no private field can appear: the page draws only what an OwnerList holds', () => {
  const list = listOf() as OwnerList & Record<string, unknown>;
  const SECRET = 'zzSECRETzz';
  Object.assign(list, { hostKey: SECRET, salt: SECRET });
  Object.assign(list.drafts[0], { hostToken: SECRET, doorKey: SECRET, doorCode: SECRET, keyHash: SECRET });
  Object.assign(list.errors[0], { ip: SECRET, token: SECRET });
  const markup = all(renderOwner({ state: 'ready', list, message: null, confirmId: 'd_one', busy: false }, NOW, ZONE));
  assert.ok(!markup.includes(SECRET));
  // The public link is the slug alone.
  for (const m of markup.matchAll(/href="([^"]*)"/g)) assert.match(m[1], /^\/cube-commonwealth\/drafts\/#d=[A-Z0-9]+$/);
});

test('house style: no em or en dash, Cube with a capital C, plain labels', () => {
  const views = [all(draw({ confirmId: 'd_one', message: 'Deleted Rehearsal table.' })), all(draw({ state: 'loading', list: null })), all(draw({ state: 'failed', list: null })), all(draw({ confirmId: 'd_one', busy: true }))];
  for (const text of [...Object.values(L), ...views.map((markup) => plain({ html: markup }))]) {
    assert.doesNotMatch(text, DASH);
    assert.doesNotMatch(text, /\bcubes?\b/);
    assert.doesNotMatch(text, /\b(flight|ballot|stage)s?\b/i);
  }
  for (const [key, text] of Object.entries(L)) assert.ok(text.trim() === text && text.length > 0, key);
});

test('the page shell: holders for every part, the token form, the dialog, noindex, and no drafts policy or secret', () => {
  const page = readFileSync(new URL('../../../src/pages/cube-commonwealth/where-we-play/admin/drafts.astro', import.meta.url), 'utf8');
  for (const name of PARTS) assert.equal([...page.matchAll(new RegExp(`data-part="${name}"`, 'g'))].length, 1, name);
  assert.match(page, /<BaseLayout title="Drafts" description="[^"]+" noindex>/);
  assert.match(page, /data-drafts-owner data-pagefind-ignore/);
  assert.equal([...page.matchAll(/<h1\b/g)].length, 1);
  assert.match(page, /<form class="do-auth" data-auth hidden>/);
  assert.match(page, /<label[^>]*for="do-auth-token"/);
  assert.match(page, /<dialog class="do-confirm" data-confirm aria-labelledby=\{OWNER_CONFIRM_TITLE_ID\}>\s*<div data-part="confirm"><\/div>\s*<\/dialog>/);
  assert.match(page, /<div role="status" data-part="msg"><\/div>/);
  assert.match(page, /data-act=\{OWNER_ACT\.reload\}/);
  assert.match(page, /href="\/cube-commonwealth\/where-we-play\/admin\/"/);
  assert.match(page, /href="\/cube-commonwealth\/where-we-play\/admin\/cubes\/"/);
  assert.match(page, /href="\/cube-commonwealth\/where-we-play\/admin\/calendar\/"/);
  assert.match(page, /import '@\/scripts\/drafts-owner';/);
  assert.doesNotMatch(page, /DraftsLayout|boot\.js/);
  assert.doesNotMatch(page, /\son[a-z]+=|\sstyle=/);
  assert.doesNotMatch(page, DASH);
  // Tap targets.
  assert.match(page, /\.do-button \{ min-height: 44px; min-width: 44px; \}/);
  assert.match(page, /\.do-link \{[^}]*min-height: 44px/);
});

test('the script: the admin routes and the preview token only, no markup written, no drafts storage, nothing logged', () => {
  const script = readFileSync(new URL('../../../src/scripts/drafts-owner.ts', import.meta.url), 'utf8');
  assert.match(script, /const API = '\/api\/where-we-play\/admin\/drafts';/);
  assert.match(script, /const TOKEN_KEY = 'wwp-admin-token';/);
  assert.match(script, /headers\.set\('X-Admin-Token', token\)/);
  assert.match(script, /method: 'DELETE'/);
  assert.match(script, /showModal\(\)/);
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(script, /localStorage|ludarium\.drafts|\/store'|X-Drafts-Host|console\./);
  assert.doesNotMatch(script, /\/api\/drafts/);
  // The token goes in a header, never in an address.
  assert.doesNotMatch(script, /\?token|[?&]\$\{token/);
  assert.equal([...script.matchAll(/fetch\(/g)].length, 1);
  assert.doesNotMatch(script, DASH);
});
