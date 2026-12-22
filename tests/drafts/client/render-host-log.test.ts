// The More tab's activity card and the fix window card of a closed draft, drawn from recorded host moments. The
// markup is read back: known acts only, no `style` and no `on...` attribute, user text escaped, and each state
// (empty, lines, flagged, live, closed, frozen) with its words.
// Spec: docs/drafts/PAGES.md sections 4.7, 4.9 and 15.
// Run: node --test tests/drafts/client/render-host-log.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { MOMENTS, moment, POISON_MARK, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { logLines } from '../../../src/lib/drafts/client/host-log.ts';
import { attention, hostNow, podNow } from '../../../src/lib/drafts/client/host-now.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { HostModel } from '../../../src/lib/drafts/client/model.ts';
import type { HostCx } from '../../../src/lib/drafts/client/render-host-kit.ts';
import { activitySection, fixWindowCard, LOG_LABEL } from '../../../src/lib/drafts/client/render-host-log.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import type { HostView, Snapshot } from '../../../src/lib/drafts/shared.ts';

const L = LOG_LABEL;
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const ACTS = new Set<string>(Object.values(HOST_ACT));
const host = (name: string): Snapshot => structuredClone(moment(name).views.host);

function cxOf(snap: Snapshot): HostCx {
  const nowMs = Date.parse(snap.now);
  const names = namesOf(snap);
  const items = attention(snap, names, nowMs, []);
  const model: HostModel = {
    snapshot: snap,
    ui: { tab: 'more', podId: null, sheet: null, addName: '', cubeName: '', picked: [], ballot: null, startTimer: false, hidden: [], note: null, report: [], wake: false, linkState: 'live' },
    net: { conn: 'ok', lastGoodAt: nowMs },
    pending: [],
    offsetMs: 0,
    nowMs,
    origin: 'https://theludarium.com',
    preview: null,
    lasting: true,
    library: null,
    hostLink: null,
  };
  return {
    model,
    snap,
    host: snap.host as HostView,
    names,
    live: snap.draft.status === 'live',
    items,
    card: hostNow(snap, names, items, nowMs),
    pods: snap.pods.map((pod) => podNow(pod, nowMs)),
    me: snap.me?.playerId ?? null,
    seatsOut: snap.pods.length > 0,
  };
}

/** The checks every piece of host markup passes. */
function inert(markup: string, at: string): void {
  // Attributes are read from real tags only, with their quoted values blanked, so escaped text is not mistaken for one.
  for (const tag of markup.matchAll(/<[^>]*>/g)) {
    const bare = tag[0].replace(/"[^"]*"/g, '""');
    assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${at}: an on... attribute in ${tag[0]}`);
    assert.ok(!/\sstyle\s*=/i.test(bare), `${at}: a style attribute in ${tag[0]}`);
  }
  assert.ok(!/<script/i.test(markup), `${at}: a script tag`);
  assert.ok(!DASH.test(markup), `${at}: a dash`);
  for (const match of markup.matchAll(/data-act="([^"]*)"/g)) assert.ok(ACTS.has(match[1]), `${at}: unknown act ${match[1]}`);
  for (const match of markup.matchAll(/<button\b[^>]*>/g)) assert.match(match[0], /type="button"/, `${at}: a button with no type`);
  assert.ok(!/data-field=/.test(markup), `${at}: no field lives in a polled part`);
}

const hostMoments = MOMENTS.filter((m) => m.views.host.host !== null && m.views.host.host !== undefined);

test('the activity card lists every line of every recorded moment, closed by default', () => {
  assert.ok(hostMoments.length >= 20);
  for (const m of hostMoments) {
    const cx = cxOf(structuredClone(m.views.host));
    const markup = activitySection(cx).html;
    inert(markup, m.name);
    assert.match(markup, /^<section class="card dr-h-log"><details class="dr-h-log__more"><summary>Activity<\/summary>/, m.name);
    assert.ok(!/<details[^>]*\sopen/.test(markup), `${m.name}: closed by default`);
    const lines = logLines(cx.snap, cx.names);
    assert.equal((markup.match(/<li class="dr-h-log__row/g) ?? []).length, lines.length, m.name);
    const text = plain(activitySection(cx));
    for (const line of lines) assert.ok(text.includes(line.text), `${m.name}: ${line.text}`);
    assert.ok(text.includes(L.activityHint), m.name);
    assert.ok(!/data-act=/.test(markup), `${m.name}: the list has no control but its summary`);
  }
});

test('each line carries its time, newest first', () => {
  const cx = cxOf(host('drop'));
  const markup = activitySection(cx).html;
  const times = [...markup.matchAll(/<span class="dr-h-log__time">([^<]*)<\/span>/g)].map((match) => match[1]);
  assert.equal(times.length, logLines(cx.snap, cx.names).length);
  for (const time of times) assert.match(time, /^\d{1,2}:\d\d [ap]m$/);
  const first = logLines(cx.snap, cx.names)[0];
  assert.ok(markup.indexOf(`>${first.text}`) < markup.lastIndexOf('<li class="dr-h-log__row'), 'the newest line leads');
});

test('an empty log says so', () => {
  const snap = host('lobby');
  (snap.host as HostView).log = [];
  const markup = activitySection(cxOf(snap)).html;
  inert(markup, 'empty');
  assert.ok(markup.includes(`<p class="dr-h-empty">${L.activityEmpty}</p>`));
  assert.ok(!markup.includes('<ol'));
});

test('a flagged line is marked in words', () => {
  const snap = host('contested-round');
  const part = snap.host as HostView;
  const report = part.log.find((entry) => entry.kind === 'report') ?? part.log[0];
  report.flag = 'contested';
  const markup = activitySection(cxOf(snap)).html;
  inert(markup, 'flagged');
  assert.equal((markup.match(/dr-h-log__row--flag/g) ?? []).length, 1);
  assert.equal((markup.match(new RegExp(`>${L.flagged}</span>`, 'g')) ?? []).length, 1);
  const clean = activitySection(cxOf(host('contested-round'))).html;
  assert.ok(!clean.includes(L.flagged) && !clean.includes('dr-h-log__row--flag'));
});

test('poisoned handles, Cube names and link labels stay escaped in the list', () => {
  for (const name of ['drop', 'dispute', 'contested-round', 'closed', 'three-pods']) {
    const snap = poisonNames(host(name));
    const part = snap.host as HostView;
    // A line that names a link by its label, and one that names a Cube.
    part.log.push(
      { ...part.log[0], id: '9001', kind: 'cohost', actor: 'host', hostId: part.links[0].id, detail: { hostId: part.links[0].id } },
      { ...part.log[0], id: '9002', kind: 'add-cube', actor: 'host', hostId: part.links[0].id, detail: { cubeId: snap.cubes[0].id } },
    );
    part.links[0].label = `${POISON_MARK}Co-host 2`;
    const markup = activitySection(cxOf(snap)).html;
    inert(markup, name);
    assert.ok(!markup.includes('<img') && !markup.includes("alert('x')</script>"), `${name}: hostile text came through`);
    assert.ok(markup.includes('&lt;script&gt;'), `${name}: the hostile text is shown as text`);
    assert.ok(plain(activitySection(cxOf(snap))).includes(POISON_MARK), `${name}: and reads back whole`);
  }
});

test('the fix window card shows only on a closed draft', () => {
  for (const m of hostMoments) {
    const cx = cxOf(structuredClone(m.views.host));
    const card = fixWindowCard(cx);
    if (cx.snap.draft.status === 'closed') assert.ok(card !== null, m.name);
    else assert.equal(card, null, m.name);
  }
  const frozen = host('closed');
  frozen.draft.status = 'frozen';
  assert.equal(fixWindowCard(cxOf(frozen)), null);
});

test('the fix window card says what can be fixed, until when, and leads to each pod', () => {
  const cx = cxOf(host('closed'));
  const card = fixWindowCard(cx);
  assert.ok(card !== null);
  const markup = card.html;
  inert(markup, 'closed');
  const text = plain(card);
  assert.ok(text.includes(L.fixHead));
  assert.match(text, /You can fix this draft until [A-Z][a-z]{2} \d+, \d+:\d\d [ap]m\./);
  for (const thing of [L.fixReopen, L.fixResult, L.fixFinish, L.fixCube, L.fixRename]) assert.ok(markup.includes(`<li>${thing.replace("'", '&#39;')}</li>`), thing);
  assert.equal((markup.match(/<li>/g) ?? []).length, 5);
  assert.ok(text.includes(L.fixWhere) && text.includes(L.fixReopenFirst));
  const acts = [...markup.matchAll(/data-act="([^"]*)" data-pod="([^"]*)"/g)].map((match) => [match[1], match[2]]);
  assert.deepEqual(acts, cx.snap.pods.map((pod) => [HOST_ACT.goPod, pod.id]));
  for (const pod of cx.snap.pods) assert.ok(markup.includes(`>Go to pod ${pod.table}</button>`));
});

test('with no close time on record the card names the length of the window, and with no pods it has no button', () => {
  const snap = host('closed');
  snap.draft.closedAt = null;
  snap.pods = [];
  const card = fixWindowCard(cxOf(snap));
  assert.ok(card !== null);
  assert.ok(plain(card).includes('You can fix this draft for 7 days after it closed.'));
  assert.ok(!card.html.includes('data-act='));
});

test('poisoned text stays escaped in the fix window card', () => {
  const card = fixWindowCard(cxOf(poisonNames(host('closed'))));
  assert.ok(card !== null);
  inert(card.html, 'closed, poisoned');
  assert.ok(!card.html.includes('<img'));
});

test('the labels keep the house style', () => {
  for (const [name, text] of Object.entries(L)) {
    assert.ok(!DASH.test(text), `${name}: no dash`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${name}: Cube takes a capital`);
    assert.ok(!/\b(flight|ballot|table|tables|staged?|proposal|lineup)\b/i.test(text), `${name}: a code word`);
  }
});
