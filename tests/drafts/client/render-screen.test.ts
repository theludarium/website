// The big screen, drawn from every recorded moment for a stranger and for a browser that holds a host link, with
// each door state. The markup is read back: known tags only, no `style` and no `on...` attribute, every button named
// and carrying a screen act, every nested part with its holder. A host snapshot shows nothing but the door.
// Poisoned snapshots come out inert. The code box does not change when only the snapshot changes.
// Spec: docs/drafts/PAGES.md sections 5.3, 5.4, 5.6, 10.1 and 12.1.
// Run: node --test tests/drafts/client/render-screen.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PublicCube } from '../../../src/lib/cube-library.ts';
import { SCREEN_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { SCREEN } from '../../../src/lib/drafts/client/app.ts';
import { moment, MOMENTS, poison, POISON_MARK, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import type { Conn, ScreenModel, ScreenUi, Trouble } from '../../../src/lib/drafts/client/model.ts';
import { qrSvg } from '../../../src/lib/drafts/client/qr.ts';
import { bannerWords, doorWords, renderScreen, SCREEN_LABEL } from '../../../src/lib/drafts/client/render-screen.ts';
import { draftLink, joinLink, shortAddress } from '../../../src/lib/drafts/client/route.ts';
import { screenScene } from '../../../src/lib/drafts/client/screen-model.ts';
import type { ScreenDoor } from '../../../src/lib/drafts/client/store.ts';
import type { HostView, PodView, Snapshot } from '../../../src/lib/drafts/shared.ts';

type Parts = Readonly<Record<string, Safe | null>>;

const L = SCREEN_LABEL;
const ORIGIN = 'https://theludarium.com';
const KEY = 'AbCdEfGhIjKlMnOpQrStUv';
const CODE = 'K7M2Q';
const KEYED: ScreenDoor = { key: KEY, code: CODE };
const TYPED: ScreenDoor = { key: null, code: CODE };
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const OUTER = ['top', 'banner', 'main', 'status', 'sheet'];
const NESTED = ['screen.door', 'screen.code', 'screen.fresh'];
const ACTS = new Set<string>(Object.values(SCREEN_ACT));
const TAGS = new Set([
  'svg', 'defs', 'radialGradient', 'stop', 'circle', 'line', 'text', 'g', 'polygon', 'path',
  'div', 'span', 'p', 'ol', 'ul', 'li', 'button', 'table', 'caption', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary', 'dl', 'dt', 'dd',
  'time', 'article', 'section', 'aside', 'h2', 'h3', 'img', 'strong', 'label', 'input', 'figure', 'figcaption',
]);

type Over = {
  slug?: string | null;
  pinned?: string | null;
  trouble?: Trouble | null;
  door?: ScreenDoor | null;
  doorState?: 'ok' | 'changed';
  nowMs?: number;
  conn?: Conn;
  ui?: Partial<ScreenUi>;
  library?: ReadonlyMap<string, PublicCube> | null;
  origin?: string;
  lastGoodAt?: number | null;
};

function modelOf(snapshot: Snapshot | null, over: Over = {}): ScreenModel {
  const nowMs = over.nowMs ?? (snapshot === null ? 1_800_000_000_000 : Date.parse(snapshot.now) || 1_800_000_000_000);
  return {
    slug: over.slug === undefined ? 'K7M2QX9BTW' : over.slug,
    pinned: over.pinned ?? null,
    snapshot,
    trouble: over.trouble ?? null,
    ui: { started: true, sound: true, code: '', fieldError: null, busy: false, hold: null, later: false, ...over.ui },
    net: { conn: over.conn ?? 'ok', lastGoodAt: over.lastGoodAt === undefined ? nowMs - 6000 : over.lastGoodAt },
    offsetMs: 0,
    nowMs,
    origin: over.origin ?? ORIGIN,
    door: over.door ?? null,
    doorState: over.doorState ?? 'ok',
    library: over.library ?? null,
  };
}

const all = (parts: Parts): string =>
  Object.values(parts)
    .map((part) => part?.html ?? '')
    .join('\n');
const words = (parts: Parts, name = 'main'): string => (parts[name] === null || parts[name] === undefined ? '' : plain(parts[name]));
const everyWord = (parts: Parts): string => Object.keys(parts).map((name) => words(parts, name)).join(' ');
const acts = (parts: Parts): string[] => [...all(parts).matchAll(/data-act="([^"]*)"/g)].map((m) => m[1]);
const same = (parts: Parts): Record<string, string | null> => Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, part?.html ?? null]));

/** Reads every part back and holds it to the rules of the page. `hostile` skips the house-style text rules. */
function check(parts: Parts, where: string, hostile = false): void {
  assert.deepEqual(Object.keys(parts).sort(), [...OUTER, ...NESTED].sort(), `${where}: the same part names every time`);
  assert.equal(parts.status, null, `${where}: the screen has no status line`);
  assert.equal(parts.sheet, null, `${where}: the screen opens no sheet`);
  for (const [name, part] of Object.entries(parts)) {
    if (part === null) continue;
    const text = part.html;
    const at = `${where} [${name}]`;
    assert.ok(!text.includes(POISON_MARK), `${at}: a hostile string came through whole`);
    for (const match of text.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|[^">])*)>/g)) {
      const [, tag, rest] = match;
      assert.ok(TAGS.has(tag), `${at}: tag <${tag}> is not one a view writes`);
      const bare = rest.replace(/"[^"]*"/g, '""');
      assert.ok(!/\sstyle\s*=/i.test(bare), `${at}: a style attribute in <${tag}>`);
      assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${at}: an event attribute in <${tag}>`);
      assert.ok(!/=\s*[^"\s]/.test(bare), `${at}: an unquoted attribute value in <${tag}${rest}>`);
      assert.ok(!/\sname\s*=/i.test(bare), `${at}: a name attribute in <${tag}>`);
      assert.ok(!/\shref\s*=/i.test(bare), `${at}: a link on a room screen in <${tag}>`);
    }
    const left = text.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '');
    assert.ok(!/[<>]/.test(left), `${at}: a stray angle bracket`);
    for (const button of text.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
      assert.ok(/\saria-label="[^"]+"/.test(button[1]) || button[2].replace(/<[^>]*>/g, '').trim() !== '', `${at}: a button with no name`);
      assert.ok(/\stype="button"/.test(button[1]), `${at}: a button with no type`);
      const act = /\sdata-act="([^"]*)"/.exec(button[1]);
      assert.ok(act !== null && ACTS.has(act[1]), `${at}: a button with no screen act (${act?.[1] ?? 'none'})`);
    }
    for (const input of text.matchAll(/<input\b((?:"[^"]*"|[^">])*)>/g)) {
      const id = /\sid="([^"]+)"/.exec(input[1]);
      assert.ok(id !== null && text.includes(`<label class="dr-label" for="${id[1]}">`), `${at}: a field with no label`);
      assert.ok(/\sdata-field="code"/.test(input[1]), `${at}: a field the controller does not know`);
      assert.equal(name, 'screen.code', `${at}: the code field outside its own part`);
      for (const describes of /\saria-describedby="([^"]+)"/.exec(input[1])?.[1].split(' ') ?? []) assert.ok(text.includes(`id="${describes}"`), `${at}: ${describes} is not on the page`);
    }
    for (const image of text.matchAll(/<img\b((?:"[^"]*"|[^">])*)>/g)) assert.ok(/\salt=""/.test(image[1]), `${at}: a picture with no alt`);
    if (!hostile) {
      const said = plain(part);
      assert.ok(!DASH.test(said), `${at}: a dash in the text`);
      assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(said), `${at}: a lowercase Cube word: ${/.{0,30}\bcubes?\b.{0,30}/.exec(said)?.[0]}`);
      assert.ok(!/\b(flight|ballot|stage[ds]?)\b/i.test(said), `${at}: a code word on the page: ${/.{0,30}\b(flight|ballot|stage[ds]?)\b.{0,30}/i.exec(said)?.[0]}`);
      assert.ok(!/\bYou\b/.test(said.replace(L.troubleTitle, '')) || /What you see/.test(said), `${at}: nobody is "You" on a room screen`);
    }
  }
  // Every holder in the main part has its nested part beside it, and the other way round.
  const holders = [...all(parts).matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(holders).size, holders.length, `${where}: a holder drawn twice`);
  for (const name of NESTED) {
    if (parts[name] !== null) assert.ok(holders.includes(name), `${where}: nested part ${name} has no holder`);
    else assert.ok(!holders.includes(name), `${where}: holder ${name} is left empty`);
  }
  for (const name of holders) assert.ok(NESTED.includes(name), `${where}: holder ${name} is not a part the render returns`);
  assert.ok(!/data-part=/.test(NESTED.map((name) => parts[name]?.html ?? '').join('')), `${where}: a nested part holds another`);
  assert.equal((all(parts).match(/data-field="code"/g) ?? []).length <= 1, true, `${where}: one code box at most`);
}

const DOORS: readonly { name: string; over: Over }[] = [
  { name: 'no door', over: {} },
  { name: 'a key door', over: { door: KEYED } },
  { name: 'a typed door', over: { door: TYPED } },
  { name: 'a changed door', over: { door: KEYED, doorState: 'changed' } },
];

/** A room of `n` pods, cut from the three pod night. */
function roomOf(n: number): Snapshot {
  const base = moment('three-pods').views.stranger;
  const pods: PodView[] = [];
  for (let i = 0; i < n; i += 1) pods.push({ ...base.pods[i % base.pods.length], id: `pod${String(i + 1).padStart(13, '0')}`, table: i + 1 });
  return { ...base, pods };
}

const sceneMark: Record<string, RegExp> = {
  lobby: /Cubes on offer|Tonight we draft/,
  pods: /Pod \d/,
  final: /Pod \d|Event standings|closed/,
};

test('every recorded moment draws for a stranger and for a host link, with every door state', () => {
  const seen = new Set<string>();
  let drawn = 0;
  for (const m of MOMENTS) {
    for (const viewer of ['stranger', 'host'] as const) {
      const snapshot = m.views[viewer];
      for (const door of DOORS) {
        for (const started of [true, false]) {
          const model = modelOf(snapshot, { ...door.over, ui: { started } });
          const parts = renderScreen(model);
          const where = `${m.name} ${viewer}, ${door.name}`;
          check(parts, where);
          drawn += 1;
          const scene = screenScene(model);
          seen.add(scene);
          assert.match(words(parts), sceneMark[scene], `${where}: the ${scene} scene`);
          assert.ok(parts.main !== null && parts.main.html.startsWith(`<div class="dr-s dr-s--${scene}">`), where);
          assert.ok(parts.top !== null && parts.top.html.startsWith('<h2 class="dr-title">') && words(parts, 'top').includes(snapshot.draft.title), `${where}: the draft title is the h2`);
          assert.equal(words(parts, 'top').includes(L.practice), snapshot.draft.practice, `${where}: the practice chip`);
          assert.equal(parts.banner, null, `${where}: no banner while the line is good`);
          assert.equal(words(parts, 'screen.fresh'), 'Updated 6 s ago', where);
          assert.equal(acts(parts).includes(SCREEN_ACT.start), !started, `${where}: the Start button shows until the tap`);
          assert.ok(acts(parts).includes(SCREEN_ACT.forget) && acts(parts).includes(SCREEN_ACT.sound), `${where}: the quiet controls`);
          assert.ok(!words(parts).includes(KEY) && !all(parts).includes(`c=${CODE}`), `${where}: the screen link is never drawn`);
        }
      }
    }
  }
  for (const scene of ['lobby', 'pods', 'final']) assert.ok(seen.has(scene), `a fixture reaches ${scene}`);
  assert.ok(drawn >= MOMENTS.length * 16);
});

test('the start view: the code box and nothing of a draft', () => {
  const parts = renderScreen(modelOf(null, { slug: null, ui: { started: false } }));
  check(parts, 'start');
  assert.equal(parts.top, null);
  assert.equal(parts.banner, null);
  assert.equal(parts['screen.door'], null);
  assert.equal(parts['screen.fresh'], null);
  assert.ok(words(parts).includes(L.startLead));
  assert.equal(L.startLead, 'Type the door code from a host.');
  assert.deepEqual(acts(parts), [SCREEN_ACT.go], 'one button, and no Start tap to ask for yet');
  assert.match(parts['screen.code']?.html ?? '', /<input id="dr-s-code"[^>]* data-field="code" value=""/);
  // Trouble with no draft named is still the start view.
  assert.deepEqual(same(renderScreen(modelOf(null, { slug: null, trouble: 'unavailable', ui: { started: false } }))), same(parts));
});

test('the code box: what is typed, the refusal tied to the field, and the busy button', () => {
  const typed = renderScreen(modelOf(null, { slug: null, ui: { code: 'k7m' } }))['screen.code'];
  assert.match(typed?.html ?? '', /value="k7m"/);
  assert.match(typed?.html ?? '', /aria-describedby="dr-s-code-hint"/);
  assert.ok(!/aria-invalid/.test(typed?.html ?? ''));
  const refused = renderScreen(modelOf(null, { slug: null, ui: { code: 'zzzzz', fieldError: `No <b>draft</b> has that code.` } }));
  check(refused, 'refused');
  const box = refused['screen.code']?.html ?? '';
  assert.match(box, /aria-invalid="true"/);
  assert.match(box, /aria-describedby="dr-s-code-hint dr-s-code-error"/);
  assert.match(box, /<p class="dr-error" id="dr-s-code-error">No &lt;b&gt;draft&lt;\/b&gt; has that code\.<\/p>/);
  const busy = renderScreen(modelOf(null, { slug: null, ui: { busy: true } }))['screen.code'];
  assert.match(busy?.html ?? '', /data-working="" aria-disabled="true">Looking<\/button>/);
  const hostile = renderScreen(modelOf(null, { slug: null, ui: { code: POISON_MARK, fieldError: POISON_MARK } }));
  check(hostile, 'hostile field', true);
});

test('opening and trouble', () => {
  const opening = renderScreen(modelOf(null, { ui: { started: false } }));
  check(opening, 'opening');
  assert.ok(words(opening).includes(L.opening));
  assert.ok(acts(opening).includes(SCREEN_ACT.start));
  assert.equal(words(opening, 'top'), L.opening);
  const said: Record<Trouble, string> = { gone: L.gone, 'not-set-up': L.notSetUp, preview: L.preview, unavailable: L.unavailable };
  for (const why of Object.keys(said) as Trouble[]) {
    const parts = renderScreen(modelOf(null, { trouble: why, ui: { started: false } }));
    check(parts, `trouble ${why}`);
    assert.ok(words(parts).includes(said[why]), why);
    assert.deepEqual(acts(parts), [SCREEN_ACT.forget], `${why}: the one way on is another draft`);
    assert.equal(parts['screen.fresh'], null);
  }
  const gone = renderScreen(modelOf(moment('seated').views.stranger, { trouble: 'gone' }));
  check(gone, 'gone with a snapshot');
  assert.ok(words(gone).includes(L.gone) && !/Pod \d/.test(words(gone)));
});

test('the connection banner says so in words, and the view stays up', () => {
  const snapshot = moment('round-1-open').views.stranger;
  const good = renderScreen(modelOf(snapshot));
  const lines: Record<Exclude<Conn, 'ok'>, string> = { reconnecting: L.reconnecting, offline: L.offline, resting: L.resting };
  for (const conn of Object.keys(lines) as Exclude<Conn, 'ok'>[]) {
    const parts = renderScreen(modelOf(snapshot, { conn }));
    check(parts, `conn ${conn}`);
    assert.equal(words(parts, 'banner'), lines[conn]);
    assert.equal(parts.main?.html, good.main?.html, `${conn}: the last view stays on screen`);
  }
  assert.equal(renderScreen(modelOf(null, { slug: null, conn: 'offline' })).banner, null, 'no banner on the start view');
  const resting = renderScreen(modelOf(snapshot, { trouble: 'unavailable', conn: 'resting' }));
  assert.match(words(resting), /Pod 1/);
});

test('the lobby with a key door: the QR joins in one scan, with the code, the address and three steps', () => {
  const snapshot = moment('lobby').views.stranger;
  const parts = renderScreen(modelOf(snapshot, { slug: snapshot.draft.slug, door: KEYED }));
  check(parts, 'lobby keyed');
  const door = parts['screen.door']?.html ?? '';
  assert.ok(door.includes(qrSvg(joinLink(ORIGIN, snapshot.draft.slug, KEY), { label: L.qrLabel }).html), 'the QR is the join link with the key');
  assert.ok(door.includes(`<p class="dr-code dr-pod-qr__typed">${CODE}</p>`), 'the code is drawn large');
  const said = words(parts, 'screen.door');
  assert.ok(said.includes(shortAddress(ORIGIN)) && said.includes('theludarium.com/cube-commonwealth/drafts/'));
  assert.equal((door.match(/<li>/g) ?? []).length, 3, 'three steps');
  assert.ok(said.includes(L.stepScan) && said.includes(L.stepName) && said.includes(L.stepRank));
  assert.ok(!said.includes(KEY), 'the key is in the QR only, never in words');
  assert.match(parts.main?.html ?? '', /<aside class="dr-s-doorwrap dr-s-doorwrap--big dr-s-doorwrap--open"><div class="dr-s-door" data-part="screen\.door"><\/div><\/aside>/);
  assert.equal(parts['screen.code'], null, 'no code box beside a working door');

  const main = words(parts);
  for (const cube of snapshot.cubes) assert.ok(main.includes(cube.name), `the Cube ${cube.name} is on offer`);
  assert.ok(main.includes(L.cubes));
  assert.ok(main.includes(`${snapshot.players.length} players are in.`));
  const one = renderScreen(modelOf(moment('lobby-one-cube').views.stranger, { door: KEYED }));
  assert.ok(words(one).includes(L.oneCube) && !words(one).includes(L.cubes));
  const nobody = renderScreen(modelOf({ ...snapshot, players: [] }));
  assert.ok(words(nobody).includes(L.nobody));
  const single = renderScreen(modelOf({ ...snapshot, players: snapshot.players.slice(0, 1) }));
  assert.ok(words(single).includes('1 player is in.'));
});

test('a typed door: the QR is the plain draft link, and the code is in the steps', () => {
  const snapshot = moment('lobby').views.stranger;
  const slug = snapshot.draft.slug;
  const parts = renderScreen(modelOf(snapshot, { slug, door: TYPED }));
  check(parts, 'lobby typed');
  const door = parts['screen.door']?.html ?? '';
  assert.ok(door.includes(qrSvg(draftLink(ORIGIN, slug), { label: L.qrLabel }).html), 'the QR is the plain link');
  assert.ok(!door.includes(qrSvg(joinLink(ORIGIN, slug, KEY), { label: L.qrLabel }).html));
  const said = words(parts, 'screen.door');
  assert.ok(said.includes(L.qrCaptionCode));
  assert.ok(said.includes(`${L.stepType} ${CODE}`), 'a phone that scans is told the code to type');
  assert.equal((door.match(/<li>/g) ?? []).length, 3);
});

test('the same browser holds a host link: the screen follows host.door, and nothing else of the host part', () => {
  let withHost = 0;
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    if (snapshot.host === null) continue;
    withHost += 1;
    const doorOnly = { door: snapshot.host.door } as unknown as HostView;
    const stripped: Snapshot = { ...snapshot, host: doorOnly, me: null };
    for (const over of [{}, { door: KEYED }, { door: KEYED, doorState: 'changed' as const }]) {
      const full = renderScreen(modelOf(snapshot, over));
      assert.deepEqual(same(full), same(renderScreen(modelOf(stripped, over))), `${m.name}: only the door of the host part is read, and never the viewer`);
      // Every other host field poisoned, and the viewer's own part too: nothing of them reaches the screen.
      const poisoned: Snapshot = { ...snapshot, host: { ...poison(snapshot.host), door: snapshot.host.door }, me: poison(snapshot.me) };
      assert.deepEqual(same(renderScreen(modelOf(poisoned, over))), same(full), `${m.name}: a poisoned host part changes nothing`);
      const text = all(full);
      assert.ok(!text.includes('dr-pod-rank') && !/data-cube=/.test(text), `${m.name}: no ranking`);
      assert.ok(!/dr-chip--live">You</.test(text) && !text.includes('dr-pod-chair--me') && !text.includes('--mine') && !text.includes('row--me'), `${m.name}: no viewer is marked`);
      assert.ok(!text.includes('dr-pod-pair__tools') && !text.includes('dr-pod-pair__by'), `${m.name}: no host tools and no "sent by"`);
    }
    if (snapshot.draft.status === 'live' && snapshot.host.door.code !== null && snapshot.host.door.key !== null) {
      const parts = renderScreen(modelOf(snapshot, { slug: snapshot.draft.slug, door: KEYED, doorState: 'changed' }));
      const door = parts['screen.door']?.html ?? '';
      assert.ok(door.includes(snapshot.host.door.code), `${m.name}: the live code`);
      assert.ok(door.includes(qrSvg(joinLink(ORIGIN, snapshot.draft.slug, snapshot.host.door.key), { label: L.qrLabel }).html), `${m.name}: the live key, not the stored one`);
      assert.ok(!door.includes(CODE));
    }
  }
  assert.ok(withHost >= 20);
});

test('a host snapshot never puts a ranking, a seat reason, a vote or a note on the screen', () => {
  // Every string of the host part and of the viewer's part, but the door's, must be absent from the words drawn.
  const strings = (value: unknown, out: Set<string>): Set<string> => {
    if (typeof value === 'string') out.add(value);
    else if (Array.isArray(value)) for (const item of value) strings(item, out);
    else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) strings(item, out);
    return out;
  };
  let checked = 0;
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    if (snapshot.host === null) continue;
    const { door: _door, ...rest } = snapshot.host;
    const secret = strings([rest, snapshot.me], new Set());
    const open = strings({ ...snapshot, host: null, me: null }, new Set());
    const drawn = everyWord(renderScreen(modelOf(snapshot)));
    for (const text of secret) {
      // A word the public part also holds (a handle, an id, a status) is not a leak.
      if (text.length < 12 || open.has(text) || [...open].some((known) => known.includes(text))) continue;
      checked += 1;
      assert.ok(!drawn.includes(text), `${m.name}: host text on the screen: ${text.slice(0, 60)}`);
    }
  }
  assert.ok(checked > 50, `private strings were looked for (${checked})`);
});

test('with a draft and no door: the public view, the code box and "Ask a host for the code."', () => {
  assert.equal(L.askCode, 'Ask a host for the code.');
  for (const name of ['lobby', 'seated', 'round-1-open', 'three-pods', 'finished']) {
    const parts = renderScreen(modelOf(moment(name).views.stranger));
    check(parts, `${name} no door`);
    assert.equal(parts['screen.door'], null, name);
    assert.ok(parts['screen.code'] !== null && words(parts).includes(L.askCode), name);
    assert.ok(acts(parts).includes(SCREEN_ACT.go), name);
    assert.ok(!all(parts).includes('class="qr"'), `${name}: no QR without a door`);
  }
  for (const name of ['closed', 'frozen']) {
    const parts = renderScreen(modelOf(moment(name).views.stranger, { door: KEYED }));
    assert.equal(parts['screen.door'], null, `${name}: no door once the draft is over`);
    assert.equal(parts['screen.code'], null, `${name}: and no code box`);
    assert.ok(!words(parts).includes(L.askCode) && !all(parts).includes('class="qr"'));
  }
});

test('a changed door hides the QR and says to open the new screen link; a shut door says "Door shut"', () => {
  assert.equal(L.doorChanged, 'The host has a new code. Open the new screen link.');
  assert.equal(L.doorShut, 'Door shut');
  for (const name of ['lobby', 'round-1-open']) {
    const snapshot = moment(name).views.stranger;
    const changed = renderScreen(modelOf(snapshot, { door: KEYED, doorState: 'changed' }));
    check(changed, `${name} changed`);
    assert.equal(words(changed, 'screen.door'), L.doorChanged);
    assert.ok(!all(changed).includes('class="qr"') && !everyWord(changed).includes(CODE), `${name}: the old code is not shown`);
    assert.ok(changed['screen.code'] !== null, `${name}: the new code can be typed`);

    const shut: Snapshot = { ...snapshot, draft: { ...snapshot.draft, doorOpen: false } };
    for (const door of [KEYED, TYPED, null]) {
      const parts = renderScreen(modelOf(shut, { door }));
      check(parts, `${name} shut`);
      assert.ok(words(parts, 'screen.door').startsWith(L.doorShut), name);
      assert.ok(!all(parts).includes('class="qr"') && !everyWord(parts).includes(CODE), `${name}: no QR and no code while shut`);
      assert.equal(parts['screen.code'], null);
    }
  }
});

test('a link too long for a QR still shows the code and the address', () => {
  const snapshot = moment('lobby').views.stranger;
  const origin = `https://${'long-name.'.repeat(40)}example`;
  const parts = renderScreen(modelOf(snapshot, { door: KEYED, origin }));
  check(parts, 'long origin');
  assert.ok(!all(parts).includes('class="qr"'));
  assert.ok(words(parts, 'screen.door').includes(CODE) && words(parts, 'screen.door').includes(L.noQr));
});

test('pods: seats with the table and the list, a round with pairings and the big clock, standings when done', () => {
  const seated = renderScreen(modelOf(moment('twelve-three-cubes-seated').views.stranger, { door: KEYED }));
  check(seated, 'seated');
  const seatedMain = seated.main?.html ?? '';
  assert.equal((seatedMain.match(/dr-s-panel--seats/g) ?? []).length, 2);
  assert.equal((seatedMain.match(/dr-pod-table--screen/g) ?? []).length, 2, 'a table picture per pod');
  assert.equal((seatedMain.match(/<ol class="dr-pod-seats"/g) ?? []).length, 2, 'and its seat list');
  assert.match(seatedMain, /class="dr-s-pods dr-s-pods--n2"/);
  assert.ok(!seatedMain.includes('data-clock'), 'an idle draft clock is not drawn');
  assert.match(seatedMain, /<aside class="dr-s-doorwrap dr-s-doorwrap--corner dr-s-doorwrap--open">/, 'the door stays as a corner card while live');
  assert.ok(!(seated['screen.door']?.html ?? '').includes('<ol class="dr-s-steps">'), 'the corner card has no steps');
  assert.ok((seated['screen.door']?.html ?? '').includes('class="qr"'));

  const draftClock = renderScreen(modelOf(moment('seated').views.stranger));
  assert.match(draftClock.main?.html ?? '', /dr-pod-clock--screen[\s\S]*Draft and build/, 'a running draft clock is drawn with the seats');

  const snapshot = moment('round-1-open').views.stranger;
  const round = renderScreen(modelOf(snapshot, { door: KEYED }));
  check(round, 'round');
  const roundMain = round.main?.html ?? '';
  assert.match(roundMain, /class="dr-s-pods dr-s-pods--n1"/);
  assert.match(roundMain, /<div class="dr-pod-clock dr-pod-clock--screen dr-pod-clock--running">/);
  assert.match(roundMain, new RegExp(`<time class="dr-pod-clock__digits" data-clock data-pod="${snapshot.pods[0].id}" role="timer" aria-live="off">\\d+:\\d\\d</time>`));
  assert.equal((roundMain.match(/<li class="dr-pod-pair"/g) ?? []).length, 4, 'four matches at a pod of eight');
  assert.match(words(round), /Round 1 of 3/);
  assert.match(roundMain, /dr-pod-table__line/, 'with room, the table shows a line per match');
  for (const player of snapshot.players) assert.ok(words(round).includes(player.handle), `${player.handle} is in the pairings`);

  const three = renderScreen(modelOf(moment('three-pods').views.stranger));
  check(three, 'three pods');
  const threeMain = three.main?.html ?? '';
  assert.match(threeMain, /class="dr-s-pods dr-s-pods--n3"/);
  assert.equal((threeMain.match(/dr-s-panel--round/g) ?? []).length, 2);
  assert.equal((threeMain.match(/dr-s-panel--seats/g) ?? []).length, 1, 'each panel follows its own pod');
  assert.equal((threeMain.match(/data-clock/g) ?? []).length, 3);

  const paused = renderScreen(modelOf(moment('drop').views.stranger));
  assert.match(paused.main?.html ?? '', /dr-pod-clock--paused/);
  assert.match(words(paused), /Paused/i);
});

test('time is a word on the clock, and nothing on the screen flashes', () => {
  const snapshot = moment('round-1-open').views.stranger;
  const endsAt = Date.parse(snapshot.pods[0].timer.endsAt as string);
  const parts = renderScreen(modelOf(snapshot, { nowMs: endsAt + 5000 }));
  check(parts, 'time');
  assert.match(parts.main?.html ?? '', /dr-pod-clock--time/);
  assert.match(words(parts), /Time/);
  assert.match(parts.main?.html ?? '', />0:00<\/time>/);
  assert.ok(!/blink|flash|pulse/i.test(all(parts)));
});

test('p= pins one pod full width', () => {
  const snapshot = moment('three-pods').views.stranger;
  const parts = renderScreen(modelOf(snapshot, { pinned: snapshot.pods[2].id }));
  check(parts, 'pinned');
  assert.match(parts.main?.html ?? '', /class="dr-s-pods dr-s-pods--n1"/);
  assert.match(words(parts), /Pod 3/);
  assert.ok(!/Pod 1 |Pod 2 /.test(words(parts)));
});

test('more than four pods turn in pages of four, and the page is said', () => {
  const nine = roomOf(9);
  const base = 1_800_000_000_000 - (1_800_000_000_000 % (SCREEN.pageMs * 3));
  const tables = (at: number): string[] => [...(renderScreen(modelOf(nine, { nowMs: at })).main?.html ?? '').matchAll(/<h2 class="dr-s-panel__title">Pod (\d+) /g)].map((m) => m[1]);
  assert.deepEqual(tables(base), ['1', '2', '3', '4']);
  assert.deepEqual(tables(base + SCREEN.pageMs), ['5', '6', '7', '8']);
  assert.deepEqual(tables(base + SCREEN.pageMs * 2), ['9']);
  const first = renderScreen(modelOf(nine, { nowMs: base }));
  check(first, 'nine pods');
  assert.match(first.main?.html ?? '', /class="dr-s-pods dr-s-pods--n4"/, 'four pods in a 2 by 2 grid');
  assert.ok(words(first).includes('Page 1 of 3'));
  assert.ok(words(renderScreen(modelOf(nine, { nowMs: base + SCREEN.pageMs * 2 }))).includes('Page 3 of 3'));
  const five = renderScreen(modelOf(roomOf(5), { nowMs: base + SCREEN.pageMs }));
  check(five, 'five pods');
  assert.match(five.main?.html ?? '', /class="dr-s-pods dr-s-pods--n1"/, 'the fifth pod has the second page to itself');
  assert.ok(words(five).includes('Page 2 of 2') && /Pod 5/.test(words(five)));
  assert.ok(!words(renderScreen(modelOf(roomOf(4), { nowMs: base }))).includes('Page '), 'four pods need no pages');
  assert.ok(!/dr-s-panel--round">(?:(?!<\/section>)[\s\S])*dr-s-panel__pic/.test(first.main?.html ?? ''), 'a crowded page leaves the table out of round panels');
  assert.match(first.main?.html ?? '', /dr-s-panel--seats">(?:(?!<\/section>)[\s\S])*dr-s-panel__pic/, 'and keeps it where people look for a seat');
});

test('the end: standings per pod, and the event when there is one', () => {
  const done = moment('finished').views.stranger;
  const one = renderScreen(modelOf(done, { door: KEYED }));
  check(one, 'finished');
  assert.match(one.main?.html ?? '', /<table class="dr-pod-stand dr-pod-stand--final"><caption>Pod 1, final standings<\/caption>/);
  assert.ok(words(one).includes(L.allDone));
  assert.ok(one['screen.door'] !== null, 'the door stays while the draft is live');
  for (const player of done.players) assert.ok(words(one).includes(player.handle));

  const event = moment('three-pods-done').views.stranger;
  assert.ok(event.standings !== null && event.standings.length === 24);
  const base = 1_800_000_000_000 - (1_800_000_000_000 % (SCREEN.pageMs * 2));
  const first = renderScreen(modelOf(event, { nowMs: base }));
  check(first, 'event standings');
  assert.match(first.main?.html ?? '', /dr-s-panel--event/);
  assert.equal((first.main?.html.match(/<table /g) ?? []).length, 2, 'a long list stands in two tables side by side');
  assert.ok(words(first).includes('Event standings, places 1 to') && words(first).includes('Page 1 of 2'));
  for (const player of event.players) assert.ok(words(first).includes(player.handle), `${player.handle} is in the event standings`);
  const second = renderScreen(modelOf(event, { nowMs: base + SCREEN.pageMs }));
  check(second, 'pod standings');
  assert.equal((second.main?.html.match(/dr-s-panel--standings/g) ?? []).length, 3);
  assert.ok(!/dr-s-panel--event/.test(second.main?.html ?? ''));
  const pinned = renderScreen(modelOf(event, { nowMs: base, pinned: event.pods[1].id }));
  assert.ok(!/dr-s-panel--event/.test(pinned.main?.html ?? '') && /Pod 2/.test(words(pinned)) && !words(pinned).includes('Page '), 'a pinned screen shows its own pod only');

  const closed = renderScreen(modelOf(moment('closed').views.stranger));
  check(closed, 'closed');
  assert.ok(words(closed).includes(L.closed));
  const frozen = renderScreen(modelOf(moment('frozen').views.stranger));
  assert.ok(words(frozen).includes(L.frozen));
  // A draft closed in the middle of a round still shows where each pod stood.
  const live = moment('round-1-open').views.stranger;
  const early = renderScreen(modelOf({ ...live, draft: { ...live.draft, status: 'closed', doorOpen: false } }));
  check(early, 'closed early');
  assert.match(early.main?.html ?? '', /dr-s-panel--standings/);
  assert.ok(!/data-clock/.test(early.main?.html ?? ''));
  const empty = moment('lobby').views.stranger;
  const none = renderScreen(modelOf({ ...empty, draft: { ...empty.draft, status: 'closed', doorOpen: false } }));
  check(none, 'closed with no pods');
  assert.ok(words(none).includes(L.closed));
});

test('poisoned snapshots come out inert in every scene', () => {
  let drawn = 0;
  for (const m of MOMENTS) {
    for (const viewer of ['stranger', 'host'] as const) {
      for (const door of DOORS) {
        const named = poisonNames(m.views[viewer]);
        const parts = renderScreen(modelOf(named, { ...door.over, slug: m.views[viewer].draft.slug }));
        check(parts, `${m.name} ${viewer} poisoned names, ${door.name}`, true);
        assert.ok(everyWord(parts).includes(POISON_MARK), `${m.name}: the hostile title is shown as text`);
        // Every string leaf hostile: ids, statuses, dates and the door too. Whatever branch it takes, it is inert.
        check(renderScreen(modelOf(poison(m.views[viewer]), { ...door.over, slug: null })), `${m.name} ${viewer} all poisoned, no slug`, true);
        check(renderScreen(modelOf(poison(m.views[viewer]), { ...door.over, pinned: POISON_MARK })), `${m.name} ${viewer} all poisoned`, true);
        drawn += 3;
      }
    }
  }
  assert.ok(drawn >= 500);
  const library = new Map<string, PublicCube>();
  const snapshot = moment('lobby').views.stranger;
  for (const cube of snapshot.cubes) {
    if (cube.libraryId !== null) library.set(cube.libraryId, poison({ id: cube.libraryId, name: cube.name, owner: cube.owner, imageUrl: 'javascript:alert(1)', imageArtist: 'x', listUrl: 'javascript:alert(1)', style: 'Powered', cardCount: 540 }) as unknown as PublicCube);
  }
  const withLibrary = renderScreen(modelOf(snapshot, { library }));
  check(withLibrary, 'a hostile Library', true);
  assert.ok(!/javascript:/.test(withLibrary.main?.html.replace(/&[a-z#0-9]+;/g, '') ?? '') || !/(src|href)="[^"]*javascript:/.test(withLibrary.main?.html ?? ''));
});

test('the code box reads the typing only: a new snapshot never replaces it', () => {
  const ui = { code: 'k7', fieldError: null };
  const box = (snapshot: Snapshot | null, over: Over = {}): string | null => renderScreen(modelOf(snapshot, { ...over, ui }))['screen.code']?.html ?? null;
  const start = box(null, { slug: null });
  assert.ok(start !== null);
  for (const name of ['lobby', 'rankings-in', 'seated', 'round-1-open', 'three-pods', 'finished']) {
    const snapshot = moment(name).views.stranger;
    assert.equal(box(snapshot), start, `${name}: the same box as the start view`);
    assert.equal(box(snapshot, { nowMs: Date.parse(snapshot.now) + 77_000, conn: 'reconnecting' }), start, `${name}: time and the line change nothing`);
    assert.equal(box(snapshot, { door: KEYED, doorState: 'changed' }), start, `${name}: the changed door shows the same box`);
    assert.equal(box(moment(name).views.host), null, `${name}: a browser with a host link needs no box`);
  }
  // The door part does not move with the clock either, so a QR is never drawn again for a tick.
  const snapshot = moment('round-1-open').views.stranger;
  const at = Date.parse(snapshot.now);
  assert.equal(renderScreen(modelOf(snapshot, { door: KEYED, nowMs: at }))['screen.door']?.html, renderScreen(modelOf(snapshot, { door: KEYED, nowMs: at + 30_000 }))['screen.door']?.html);
  const fresh = (nowMs: number, lastGoodAt: number | null): string => words(renderScreen(modelOf(snapshot, { nowMs, lastGoodAt })), 'screen.fresh');
  assert.equal(fresh(at, at - 6000), 'Updated 6 s ago');
  assert.equal(fresh(at + 30_000, at - 6000), 'Updated 36 s ago', 'the corner line is the one part that moves with the clock');
  assert.equal(fresh(at, null), 'Not updated yet');
  // The line is counted on the device clock: the server offset is taken back off.
  assert.equal(words(renderScreen({ ...modelOf(snapshot, { nowMs: at + 20_000, lastGoodAt: at - 6000 }), offsetMs: 20_000 }), 'screen.fresh'), 'Updated 6 s ago');
});

test('the quiet controls: the chime switch says its state in words, and each has a name', () => {
  const snapshot = moment('seated').views.stranger;
  const on = renderScreen(modelOf(snapshot, { ui: { sound: true } }));
  const off = renderScreen(modelOf(snapshot, { ui: { sound: false } }));
  assert.ok(words(on).includes(L.soundOn) && !words(on).includes(L.soundOff));
  assert.ok(words(off).includes(L.soundOff));
  assert.ok(words(on).includes(L.forget));
  const waiting = renderScreen(modelOf(snapshot, { ui: { started: false } }));
  assert.match(waiting.main?.html ?? '', new RegExp(`<button type="button" class="button dr-s-go__btn" data-act="${SCREEN_ACT.start}">${L.start}</button>`));
  assert.ok(words(waiting).includes(L.startHint));
  assert.equal(SCREEN.chime, true);
});

test('the words of the screen keep the house style', () => {
  for (const [key, text] of Object.entries<string>(L)) {
    assert.ok(!DASH.test(text), `${key}: a dash`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${key}: a lowercase Cube word`);
    assert.ok(!/\b(flight|ballot|stage[ds]?)\b/i.test(text), `${key}: a code word`);
    assert.ok(text.trim() === text && text !== '', `${key}: trimmed and not empty`);
  }
});

// ---------- review fixes ----------

test('between flights: the lobby with the big door and the Cubes, never "Every pod is finished."', () => {
  const done = moment('three-pods-done').views.stranger;
  const between: Snapshot = { ...done, flights: [...done.flights, { id: '2', number: 2, status: 'open', entered: 5, ballots: 2 }], standingsFinal: false };
  const parts = renderScreen(modelOf(between, { door: KEYED }));
  check(parts, 'between flights');
  assert.match(parts.main?.html ?? '', /dr-s--lobby/);
  assert.match(parts.main?.html ?? '', /dr-s-doorwrap--big/);
  assert.ok(words(parts).includes(L.betweenPods) && !words(parts).includes(L.allDone));
  assert.ok(words(parts).includes(L.cubes) && words(parts, 'screen.door').includes(L.stepScan), 'the Cubes on offer and the steps to join are back');
  assert.ok(!/dr-pod-stand--final/.test(parts.main?.html ?? ''));
  // The first lobby of the night says nothing of finished pods.
  assert.ok(!words(renderScreen(modelOf(moment('lobby').views.stranger, { door: KEYED }))).includes(L.betweenPods));
});

test('a table is final only when it is: a draft closed in the middle of a round shows standings so far', () => {
  const live = moment('three-pods').views.stranger;
  const closed: Snapshot = { ...live, draft: { ...live.draft, status: 'closed', doorOpen: false }, standingsFinal: false };
  const base = 1_800_000_000_000 - (1_800_000_000_000 % (SCREEN.pageMs * 2));
  const event = renderScreen(modelOf(closed, { nowMs: base }));
  check(event, 'closed early, event page');
  assert.match(event.main?.html ?? '', /dr-s-panel--event/);
  assert.ok(words(event).includes(L.eventSoFar) && !/dr-pod-stand--final/.test(event.main?.html ?? ''), 'event standings of an unfinished night are not final');
  const pods = renderScreen(modelOf(closed, { nowMs: base + SCREEN.pageMs }));
  check(pods, 'closed early, pod page');
  assert.ok(!/dr-pod-stand--final/.test(pods.main?.html ?? ''));
  assert.ok(words(pods).includes('Pod 1, standings so far') && !words(pods).includes('final standings'));
  // The finished night keeps its final tables.
  const done = renderScreen(modelOf(moment('three-pods-done').views.stranger, { nowMs: base }));
  assert.ok(words(done).includes(L.eventStandings) && !words(done).includes(L.eventSoFar));
  assert.match(done.main?.html ?? '', /dr-pod-stand--final/);
});

test('pages that turn can be held, and the switch shows only when there is a page to hold', () => {
  const base = moment('three-pods').views.stranger;
  const pods: PodView[] = [];
  for (let i = 0; i < 6; i += 1) pods.push({ ...base.pods[i % base.pods.length], id: `pod${String(i + 1).padStart(13, '0')}`, table: i + 1 });
  const room: Snapshot = { ...base, pods };
  const t0 = 1_800_000_000_000 - (1_800_000_000_000 % (SCREEN.pageMs * 2));
  const turning = renderScreen(modelOf(room, { nowMs: t0 }));
  check(turning, 'six pods');
  assert.match(turning.main?.html ?? '', new RegExp(`data-act="${SCREEN_ACT.hold}" aria-pressed="false">${L.hold}<`));
  assert.ok(words(turning).includes('Page 1 of 2'));
  assert.ok(words(renderScreen(modelOf(room, { nowMs: t0 + SCREEN.pageMs }))).includes('Page 2 of 2'));
  const held = renderScreen(modelOf(room, { nowMs: t0 + SCREEN.pageMs, ui: { hold: t0 } }));
  check(held, 'six pods, held');
  assert.ok(words(held).includes('Page 1 of 2'), 'the held page stays');
  assert.match(held.main?.html ?? '', new RegExp(`data-act="${SCREEN_ACT.hold}" aria-pressed="true">${L.held}<`));
  // The final scene turns between the event and the pods, and holds the same way.
  const done = moment('three-pods-done').views.stranger;
  assert.match(renderScreen(modelOf(done, { nowMs: t0 + SCREEN.pageMs, ui: { hold: t0 } })).main?.html ?? '', /dr-s-panel--event/);
  assert.match(renderScreen(modelOf(done, { nowMs: t0 })).main?.html ?? '', new RegExp(`data-act="${SCREEN_ACT.hold}"`));
  // One page: nothing to hold.
  for (const name of ['lobby', 'seated', 'finished']) assert.ok(!(renderScreen(modelOf(moment(name).views.stranger)).main?.html ?? '').includes(SCREEN_ACT.hold), name);
});

test('the Start card can be put away, and a quiet Start stays in the foot row', () => {
  const snapshot = moment('round-1-open').views.stranger;
  const waiting = renderScreen(modelOf(snapshot, { ui: { started: false } }));
  assert.match(waiting.main?.html ?? '', new RegExp(`data-act="${SCREEN_ACT.later}">${L.later}<`));
  const later = renderScreen(modelOf(snapshot, { ui: { started: false, later: true } }));
  check(later, 'not now');
  assert.ok(!/dr-s-go/.test(later.main?.html ?? ''), 'the card is gone');
  assert.match(later.main?.html ?? '', new RegExp(`class="dr-quiet dr-s-tool" data-act="${SCREEN_ACT.start}">${L.startQuiet}<`));
  const started = renderScreen(modelOf(snapshot, { ui: { started: true, later: true } }));
  assert.ok(!(started.main?.html ?? '').includes(SCREEN_ACT.start));
});

test('what the screen says aloud: the connection line and the door state, in the words on screen', () => {
  const snapshot = moment('seated').views.stranger;
  assert.equal(bannerWords(modelOf(snapshot)), null);
  assert.equal(bannerWords(modelOf(snapshot, { conn: 'reconnecting' })), L.reconnecting);
  assert.equal(bannerWords(modelOf(snapshot, { conn: 'offline' })), L.offline);
  assert.equal(bannerWords(modelOf(snapshot, { conn: 'resting' })), L.resting);
  assert.equal(bannerWords(modelOf(null, { slug: null, conn: 'offline' })), null, 'the start view has no banner');
  for (const conn of ['reconnecting', 'offline', 'resting'] as const) {
    const model = modelOf(snapshot, { conn });
    assert.equal(words(renderScreen(model), 'banner'), bannerWords(model));
  }
  assert.equal(doorWords('shut'), `${L.doorShut}. ${L.doorShutMore}`);
  assert.equal(doorWords('changed'), L.doorChanged);
  for (const state of ['open', 'none', 'over'] as const) assert.equal(doorWords(state), null);
});
