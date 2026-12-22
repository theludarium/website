// The host console's room rows: the Door tab buttons, the More tab card and the big screen link sheet. The markup
// is read back: the right acts, no `style` and no `on...` attribute, and no key, code or screen link anywhere.
// Spec: docs/drafts/PAGES.md sections 4.3, 4.7 and 10.1.
// Run: node --test tests/drafts/client/render-host-room.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { PAGES } from '../../../src/lib/drafts/client/app.ts';
import { MOMENTS, POISON_MARK } from '../../../src/lib/drafts/client/fixtures.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import { doorRoomButtons, ROOM_LABEL, roomSection, screenLinkSheet } from '../../../src/lib/drafts/client/render-host-room.ts';
import { isPrintSheet } from '../../../src/lib/drafts/client/render-print.ts';

const L = ROOM_LABEL;
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const ACTS = new Set<string>(Object.values(HOST_ACT));
const SLUG = MOMENTS[0].views.host.draft.slug;

function inert(markup: string, at: string): void {
  for (const tag of markup.matchAll(/<[^>]*>/g)) {
    const bare = tag[0].replace(/"[^"]*"/g, '""');
    assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${at}: an on... attribute in ${tag[0]}`);
    assert.ok(!/\sstyle\s*=/i.test(bare), `${at}: a style attribute in ${tag[0]}`);
  }
  assert.ok(!/<script/i.test(markup) && !/<img/i.test(markup), `${at}: a script or image tag`);
  assert.ok(!DASH.test(markup), `${at}: a dash`);
  for (const match of markup.matchAll(/data-act="([^"]*)"/g)) assert.ok(ACTS.has(match[1]), `${at}: unknown act ${match[1]}`);
  for (const match of markup.matchAll(/<button\b[^>]*>/g)) assert.match(match[0], /type="button"/, `${at}: a button with no type`);
  // No secret has a place here: no fragment key for the door or a host, and no whole address.
  assert.ok(!/[#&][kch]=/.test(markup) && !/https?:\/\//.test(markup), `${at}: a secret or a whole link in the markup`);
}

test('the labels are plain words', () => {
  for (const [key, words] of Object.entries(L)) {
    assert.ok(words.length > 0 && !DASH.test(words), key);
    assert.ok(!/flight|ballot|stag(?:e|ed|ing)\b|\btables?\b/i.test(words), `${key}: ${words}`);
    assert.ok(!/\bcubes?\b/.test(words), `${key}: Cube takes a capital`);
  }
  assert.equal(L.helpProjector, 'On a laptop with a projector, open the screen in a second window and move that window to the projector.');
  assert.equal(L.helpTv, 'On a TV, open the screen page and type the door code.');
});

test('the Door tab row: Big screen link and Print the door sign, only with a live door', () => {
  const row = doorRoomButtons({ live: true, hasDoor: true });
  assert.ok(row !== null);
  inert(row.html, 'door row');
  assert.equal(
    row.html,
    `<p class="dr-h-actions dr-h-room-row"><button type="button" class="button button--ghost" data-act="${HOST_ACT.screenLink}">${L.screenLink}</button><button type="button" class="button button--ghost" data-act="${HOST_ACT.print}" data-value="door">${L.printDoor}</button></p>`,
  );
  assert.ok(isPrintSheet('door'), 'the value is a sheet the print view knows');
  assert.equal(doorRoomButtons({ live: true, hasDoor: false }), null);
  assert.equal(doorRoomButtons({ live: false, hasDoor: true }), null);
  assert.equal(doorRoomButtons({ live: false, hasDoor: false }), null);
});

test('the More tab card: both rows while live, Print alone on a record', () => {
  for (const hasDoor of [true, false]) {
    const live = roomSection({ live: true, hasDoor }).html;
    inert(live, 'room live');
    assert.match(live, /^<section class="card dr-stack dr-h-room"><h3 class="dr-h-head">The room<\/h3>/);
    assert.deepEqual(
      [...live.matchAll(/<button type="button" class="dr-h-menu__item" data-act="([^"]*)">([^<]*)<\/button>/g)].map((m) => [m[1], m[2]]),
      [
        [HOST_ACT.screenLink, L.screenLink],
        [HOST_ACT.print, L.print],
      ],
    );
    assert.ok(live.includes(L.printHint) && !live.includes('data-value='));

    const closed = roomSection({ live: false, hasDoor }).html;
    inert(closed, 'room closed');
    assert.deepEqual(
      [...closed.matchAll(/data-act="([^"]*)">([^<]*)</g)].map((m) => [m[1], m[2]]),
      [[HOST_ACT.print, L.print]],
    );
    assert.ok(closed.includes(L.printRecordHint) && !closed.includes(L.screenLink));
  }
});

test('the screen link sheet: what the link gives, Copy, Share, a plain link to the screen, the help and Close', () => {
  const sheet = screenLinkSheet({ slug: SLUG, hasDoor: true, note: null });
  const markup = sheet.html;
  inert(markup, 'sheet');
  assert.match(markup, /^<h3 class="dr-h-sheet__head">Big screen link<\/h3>/);
  const said = plain(sheet);
  for (const words of [L.what, L.gives, L.care, L.helpProjector, L.helpTv]) assert.ok(said.includes(words), words);
  assert.ok(markup.includes(`<button type="button" class="button" data-act="${HOST_ACT.screenCopy}" autofocus>${L.copy}</button>`));
  assert.ok(markup.includes(`<button type="button" class="button button--ghost" data-act="${HOST_ACT.screenShare}">${L.share}</button>`));
  assert.ok(markup.includes(`<a class="button button--ghost" href="${PAGES.screen}#d=${SLUG}" target="_blank" rel="noopener">${L.open}</a>`));
  assert.deepEqual(
    [...markup.matchAll(/data-act="([^"]*)"/g)].map((m) => m[1]),
    [HOST_ACT.screenCopy, HOST_ACT.screenShare, HOST_ACT.closeSheet],
  );
  assert.equal((markup.match(/autofocus/g) ?? []).length, 1);
  assert.ok(!markup.includes('role="status"'), 'no note, no status line');
});

test('the sheet holds no key and no code at any recorded moment', () => {
  for (const m of MOMENTS) {
    const snap = m.views.host;
    const door = snap.host?.door ?? null;
    const hasDoor = door !== null && door.key !== null && door.code !== null;
    for (const draw of [
      screenLinkSheet({ slug: snap.draft.slug, hasDoor, note: 'Copied.' }).html,
      roomSection({ live: snap.draft.status === 'live', hasDoor }).html,
      doorRoomButtons({ live: snap.draft.status === 'live', hasDoor })?.html ?? '',
    ]) {
      inert(draw, m.name);
      if (door !== null && typeof door.key === 'string') assert.ok(!draw.includes(door.key), `${m.name}: the key`);
      if (door !== null && typeof door.code === 'string') assert.ok(!draw.includes(door.code), `${m.name}: the code`);
      const token = snap.host?.links?.map((link) => (link as { token?: string }).token).find((value) => typeof value === 'string');
      if (token) assert.ok(!draw.includes(token), `${m.name}: a host token`);
    }
  }
});

test('with no door the sheet says so, offers no Copy or Share, and still opens the screen', () => {
  const sheet = screenLinkSheet({ slug: SLUG, hasDoor: false, note: null });
  inert(sheet.html, 'no door');
  assert.ok(plain(sheet).includes(L.noDoor));
  assert.ok(!sheet.html.includes(HOST_ACT.screenCopy) && !sheet.html.includes(HOST_ACT.screenShare) && !sheet.html.includes(L.gives));
  assert.ok(sheet.html.includes(`href="${PAGES.screen}#d=${SLUG}"`));
  assert.ok(sheet.html.includes(`data-act="${HOST_ACT.closeSheet}" autofocus>${L.close}</button>`), 'Close takes the focus');
});

test('the note line shows what Copy or Share said, as text', () => {
  const sheet = screenLinkSheet({ slug: SLUG, hasDoor: true, note: 'Copied.' });
  assert.ok(sheet.html.includes('<p class="dr-h-note" role="status">Copied.</p>'));
  const hostile = screenLinkSheet({ slug: SLUG, hasDoor: true, note: POISON_MARK });
  inert(hostile.html, 'hostile note');
  assert.ok(hostile.html.includes('&lt;script&gt;') && plain(hostile).includes(POISON_MARK));
  assert.ok(!screenLinkSheet({ slug: SLUG, hasDoor: true, note: '' }).html.includes('dr-h-note'));
});

test('a slug that is not a slug gives no link at all', () => {
  for (const slug of ['', POISON_MARK, 'a b', '../host', `${SLUG}&k=abc`, `${SLUG}#h=abc`]) {
    const markup = screenLinkSheet({ slug, hasDoor: true, note: null }).html;
    inert(markup, slug);
    assert.ok(!markup.includes('<a '), `${slug}: no link`);
    assert.ok(markup.includes(HOST_ACT.screenCopy) && markup.includes(HOST_ACT.closeSheet));
  }
});
