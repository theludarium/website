// Every view of the host console, drawn from every recorded host moment, on every tab and with every sheet. The
// markup is read back: known tags only, no `style` and no `on...` attribute, every button, link and field named,
// every nested part with its holder, known acts only. Poisoned snapshots come out inert. A snapshot with no host
// part shows no control. Parts that hold a field do not change when only the snapshot changes. The host link is in
// no paint but its own sheet. Spec: docs/drafts/PAGES.md sections 4, 5, 11.1, 12.1 and 14.
// Run: node --test tests/drafts/client/render-host.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_ACT, SCORE_KEYS } from '../../../src/lib/drafts/client/acts.ts';
import { moment, MOMENTS, poison, POISON_MARK, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { previewOpen } from '../../../src/lib/drafts/client/host-engine.ts';
import { attention, closeBlockers, hostNow } from '../../../src/lib/drafts/client/host-now.ts';
import { planModel } from '../../../src/lib/drafts/client/host-plan.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { HostModel, HostSheet, HostUi } from '../../../src/lib/drafts/client/model.ts';
import { HOST_LABEL, keyOf, qrPicture, renderHost } from '../../../src/lib/drafts/client/render-host.ts';
import type { Parts } from '../../../src/lib/drafts/client/render-host.ts';
import { PRINT_SHEETS, printView } from '../../../src/lib/drafts/client/render-print.ts';
import { hostLink, joinLink, screenLink } from '../../../src/lib/drafts/client/route.ts';
import { qrMatrix } from '../../../src/lib/drafts/client/qr.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import type { Snapshot } from '../../../src/lib/drafts/shared.ts';

const L = HOST_LABEL;
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const TABS = ['now', 'door', 'players', 'seats', 'more'] as const;
const OUTER = ['top', 'banner', 'strip', 'main', 'side', 'status', 'nav', 'sheet'];
const NESTED = ['door.qr', 'door.add', 'seats.plan', 'seats.add', 'sheet.form', 'lost.rescue', 'lost.key', 'lost.take'];
/** Each text field and the one part that may hold it, so typing is never wiped by a repaint of anything else. */
const FIELD_HOME: Record<string, string> = {
  addName: 'door.add|seats.add',
  cubeName: 'door.add|seats.add',
  pasted: 'main',
  renameHandle: 'sheet.form',
  cohostLabel: 'sheet.form',
  setTitle: 'sheet.form',
  setMinutes: 'sheet.form',
  rescueCode: 'lost.rescue',
  rescueLabel: 'lost.rescue',
  takeCode: 'lost.take',
};
const ACTS = new Set<string>(Object.values(HOST_ACT));
const ORIGIN = 'https://theludarium.com';
const TOKEN = 'Tk'.repeat(21) + 'T';
const TAGS = new Set([
  'svg', 'defs', 'radialGradient', 'stop', 'circle', 'line', 'text', 'g', 'polygon', 'path', 'rect',
  'div', 'span', 'p', 'ol', 'ul', 'li', 'button', 'table', 'caption', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary', 'dl', 'dt', 'dd',
  'time', 'article', 'section', 'aside', 'header', 'footer', 'figure', 'figcaption', 'br', 'h2', 'h3', 'h4', 'img', 'a', 'strong', 'label', 'input',
]);

function ui(over: Partial<HostUi> = {}): HostUi {
  return { tab: 'now', podId: null, sheet: null, addName: '', cubeName: '', picked: [], ballot: null, startTimer: false, hidden: [], note: null, report: [], wake: false, linkState: 'live', ...over };
}

type Over = Partial<Omit<HostModel, 'ui' | 'snapshot'>> & { ui?: Partial<HostUi> };

function modelOf(snapshot: Snapshot | null, over: Over = {}): HostModel {
  const nowMs = snapshot === null ? 1_800_000_000_000 : Date.parse(snapshot.now) || 1_800_000_000_000;
  const flight = snapshot?.host?.flights.find((item) => item.status === 'open') ?? null;
  let preview: HostModel['preview'] = null;
  if (flight !== null) preview = previewOpen(flight, null);
  const shown = ui({ linkState: snapshot?.host ? 'live' : 'dead', ...over.ui });
  // The plan fields come from the same call the controller makes.
  const plan = planModel(snapshot?.host ?? null, shown, null);
  return {
    ...plan,
    ...over,
    snapshot,
    ui: shown,
    net: over.net ?? { conn: 'ok', lastGoodAt: nowMs - 3000 },
    pending: over.pending ?? [],
    offsetMs: over.offsetMs ?? 0,
    nowMs: over.nowMs ?? nowMs,
    origin: over.origin ?? ORIGIN,
    preview: over.preview === undefined ? preview : over.preview,
    lasting: over.lasting ?? true,
    library: over.library ?? null,
    hostLink: over.hostLink ?? null,
    hostLinks: over.hostLinks,
  };
}

const all = (parts: Parts): string =>
  Object.values(parts)
    .map((part) => part?.html ?? '')
    .join('\n');
const words = (parts: Parts, name = 'main'): string => (parts[name] === null || parts[name] === undefined ? '' : plain(parts[name]));
const everyWord = (parts: Parts): string => Object.keys(parts).map((name) => words(parts, name)).join('\n');
const acts = (parts: Parts, name?: string): string[] => [...(name === undefined ? all(parts) : (parts[name]?.html ?? '')).matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);

/** Reads every part back and holds it to the rules of the page. `hostile` skips the house-style text rules. */
function check(parts: Parts, where: string, hostile = false): void {
  assert.deepEqual(Object.keys(parts).sort(), [...OUTER, ...NESTED].sort(), `${where}: the same part names every time`);
  for (const [name, part] of Object.entries(parts)) {
    if (part === null) continue;
    const text = part.html;
    const at = `${where} [${name}]`;
    assert.ok(!text.includes(POISON_MARK), `${at}: a hostile string came through whole`);
    assert.ok(!text.includes('[object Object]') && !/\bundefined\b|\bNaN\b/.test(text), `${at}: a value that is not text: ${/.{0,40}(\[object Object\]|undefined|NaN).{0,40}/.exec(text)?.[0]}`);
    for (const match of text.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|[^">])*)>/g)) {
      const [, tag, rest] = match;
      assert.ok(TAGS.has(tag), `${at}: tag <${tag}> is not one a view writes`);
      const bare = rest.replace(/"[^"]*"/g, '""');
      assert.ok(!/\sstyle\s*=/i.test(bare), `${at}: a style attribute in <${tag}>`);
      assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${at}: an event attribute in <${tag}>`);
      assert.ok(!/=\s*[^"\s]/.test(bare), `${at}: an unquoted attribute value in <${tag}${rest}>`);
      assert.ok(!/\sname\s*=/i.test(bare), `${at}: a name attribute in <${tag}>`);
    }
    const left = text.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '');
    assert.ok(!/[<>]/.test(left), `${at}: a stray angle bracket`);
    for (const button of text.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
      assert.ok(/\saria-label="[^"]+"/.test(button[1]) || button[2].replace(/<[^>]*>/g, '').trim() !== '', `${at}: a button with no name`);
      assert.ok(/\stype="button"/.test(button[1]), `${at}: a button with no type`);
      const act = /\sdata-act="([^"]*)"/.exec(button[1]);
      assert.ok(act !== null && ACTS.has(act[1]), `${at}: a button with no known act (${act?.[1] ?? 'none'})`);
    }
    for (const act of text.matchAll(/data-act="([^"]*)"/g)) assert.ok(ACTS.has(act[1]), `${at}: act ${act[1]} is not a host act`);
    for (const link of text.matchAll(/<a\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/a>/g)) {
      assert.ok(/\shref="[^"]+"/.test(link[1]) && link[2].replace(/<[^>]*>/g, '').trim() !== '', `${at}: a link with no address or no words`);
      assert.ok(!/\shref="[^"]*\?/.test(link[1]) || /target="_blank"/.test(link[1]), `${at}: a query string in a page link`);
      assert.ok(!/\shref="\s*javascript:/i.test(link[1]), `${at}: a script link`);
    }
    for (const input of text.matchAll(/<input\b((?:"[^"]*"|[^">])*)>/g)) {
      const id = /\sid="([^"]+)"/.exec(input[1]);
      assert.ok(id !== null && text.includes(`<label class="dr-label" for="${id[1]}">`), `${at}: a field with no label`);
      const field = /\sdata-field="([^"]*)"/.exec(input[1])?.[1] ?? null;
      if (field === null) {
        // Two inputs carry no field name: the host key, which the controller reads only at the tap and never
        // keeps, and a link shown to be copied, which is read only.
        const key = /\sdata-host-key/.test(input[1]);
        assert.ok(key || /\sreadonly/.test(input[1]), `${at}: a field the controller does not know`);
        if (key) {
          assert.equal(name, 'lost.key', `${at}: the host key field outside its own part`);
          assert.ok(!/\svalue=/.test(input[1].replace(/"[^"]*"/g, '""')), `${at}: the host key field is drawn with a value`);
        }
      } else {
        assert.ok(Object.hasOwn(FIELD_HOME, field), `${at}: a field the controller does not know (${field})`);
        // The paste box lives on the screens with no console, which are all of `main`.
        assert.ok(FIELD_HOME[field].split('|').includes(name), `${at}: field ${field} outside its own part`);
      }
      for (const describes of /\saria-describedby="([^"]+)"/.exec(input[1])?.[1].split(' ') ?? []) assert.ok(text.includes(`id="${describes}"`), `${at}: ${describes} is not on the page`);
    }
    for (const image of text.matchAll(/<img\b((?:"[^"]*"|[^">])*)>/g)) assert.ok(/\salt=""/.test(image[1]), `${at}: a picture with no alt`);
    for (const clock of text.matchAll(/<time\b((?:"[^"]*"|[^">])*)>/g)) assert.ok(/\sdata-clock/.test(clock[1]) && /\sdata-pod="[^"]+"/.test(clock[1]), `${at}: a clock with no pod`);
    if (!hostile) {
      // Seat sentences are the engine's own and are shown as they are (section 1.3): they may say "ballot".
      const said = plain({ html: text.replace(/<section class="dr-h-why">[\s\S]*?<\/section>/g, ' ') });
      assert.ok(!DASH.test(plain(part)), `${at}: a dash in the text`);
      assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(said.replace(/theludarium\.com\/cube-commonwealth\/\S*/g, '')), `${at}: a lowercase Cube word: ${/.{0,30}\bcubes?\b.{0,30}/.exec(said)?.[0]}`);
      assert.ok(!/\b(flight|ballot|stage[ds]?|proposal)\b/i.test(said), `${at}: a code word on the page: ${/.{0,30}\b(flight|ballot|stage[ds]?|proposal)\b.{0,30}/i.exec(said)?.[0]}`);
      assert.ok(!/\bthe host\b/i.test(said.replace(/The host (gave|featured|placed|moved|seated)[^.]*\./g, '').replace(/\bthe host (key|link)\b/gi, '')), `${at}: "the host" in the text: ${/.{0,30}\bthe host\b.{0,30}/i.exec(said)?.[0]}`);
    }
  }
  const ids = [...all(parts).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]).filter((id) => !/^dr-pod-/.test(id));
  assert.equal(new Set(ids).size, ids.length, `${where}: an id twice: ${ids.filter((id, i) => ids.indexOf(id) !== i).join(' ')}`);
  // Every holder in an outer part has its nested part beside it, and the other way round.
  const holders = new Set([...all(parts).matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]));
  for (const name of NESTED) if (parts[name] !== null) assert.ok(holders.has(name), `${where}: nested part ${name} has no holder`);
  for (const name of holders) assert.ok(NESTED.includes(name), `${where}: holder ${name} is not a part the render returns`);
  for (const name of holders) assert.ok(parts[name] !== null, `${where}: holder ${name} is left empty`);
  // One nested part may hold another: the take-over form holds the host key field, so a refusal redraws the form and leaves the key alone.
  assert.deepEqual([...NESTED.map((name) => parts[name]?.html ?? '').join('').matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]).filter((name) => name !== 'lost.key'), [], `${where}: a nested part holds another`);
  assert.ok(!/data-part=/.test(['top', 'banner', 'strip', 'side', 'status', 'nav'].map((name) => parts[name]?.html ?? '').join('')), `${where}: a holder outside main and the sheet`);
  // The sheet holds one form at most, and nothing else.
  assert.deepEqual([...(parts.sheet?.html ?? '').matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]).filter((name) => name !== 'sheet.form'), [], `${where}: the sheet holds a part that is not its form`);
  for (const name of ['lost.rescue', 'lost.key', 'lost.take']) if (parts[name] !== null) assert.ok(/data-part="lost\./.test(parts.main?.html ?? '') || /data-part="lost\.key"/.test(parts['lost.rescue']?.html ?? ''), `${where}: ${name} with no lost screen`);
}

/** Every sheet this snapshot can open, with ids from the snapshot itself. */
function sheetsFor(snapshot: Snapshot): HostSheet[] {
  const out: HostSheet[] = [{ kind: 'link' }, { kind: 'scan' }, { kind: 'close', open: [] }, { kind: 'close', open: closeBlockers(snapshot) }, { kind: 'close', open: ['Something else.'] }];
  const first = snapshot.players[0]?.id ?? '1';
  const flight = snapshot.flights[0]?.id ?? '1';
  out.push({ kind: 'fire', flightId: flight, changed: null, staleCount: 0 });
  out.push({ kind: 'fire', flightId: flight, changed: { joined: [first], left: ['999'], reranked: snapshot.players.slice(1, 3).map((player) => player.id) }, staleCount: 2 });
  for (const player of snapshot.players.slice(0, 3)) {
    out.push({ kind: 'player', playerId: player.id });
    out.push({ kind: 'ballot', playerId: player.id, flightId: flight });
    out.push({ kind: 'late', playerId: player.id });
  }
  out.push({ kind: 'player', playerId: '999' }, { kind: 'held', id: 'x1' }, { kind: 'held', id: 'nope' });
  for (const player of snapshot.host?.players ?? []) for (const hold of player.holds) if (hold.contested) out.push({ kind: 'confirm', act: HOST_ACT.removeHoldYes, args: { id: hold.id } });
  out.push({ kind: 'confirm', act: HOST_ACT.newCodeYes, args: {} }, { kind: 'confirm', act: HOST_ACT.forgetLinkYes, args: {} });
  out.push({ kind: 'confirm', act: HOST_ACT.removePlayersYes, args: { id: snapshot.players.slice(0, 2).map((player) => player.id).join(',') } });
  out.push({ kind: 'confirm', act: HOST_ACT.close, args: {} });
  for (const pod of snapshot.pods) {
    const seat = pod.state.players[0]?.id ?? '1';
    out.push({ kind: 'draft-clock', podIds: [pod.id] }, { kind: 'drop', podId: pod.id, playerId: seat, askWon: true }, { kind: 'drop', podId: pod.id, playerId: seat, askWon: false });
    out.push({ kind: 'confirm', act: HOST_ACT.resetClockYes, args: { pod: pod.id } }, { kind: 'confirm', act: HOST_ACT.reopenPodYes, args: { pod: pod.id } });
    for (const round of pod.state.rounds) {
      out.push({ kind: 'confirm', act: HOST_ACT.undoRoundYes, args: { pod: pod.id, round: String(round.number) } });
      for (const match of round.matches.slice(0, 3)) {
        out.push({ kind: 'result', podId: pod.id, round: round.number, playerId: match.a });
        out.push({ kind: 'settle', podId: pod.id, round: round.number, playerId: match.a });
      }
    }
    out.push({ kind: 'result', podId: pod.id, round: 9, playerId: seat }, { kind: 'settle', podId: 'nope', round: 1, playerId: seat });
  }
  if (snapshot.pods.length > 1) out.push({ kind: 'draft-clock', podIds: snapshot.pods.map((pod) => pod.id) });
  return out;
}

test('every recorded host moment draws on every tab', () => {
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    for (const tab of TABS) {
      const parts = renderHost(modelOf(snapshot, { ui: { tab } }));
      check(parts, `${m.name} ${tab}`);
      assert.ok(parts.top !== null && parts.top.html.startsWith('<h2 class="dr-title">'), `${m.name}: the draft title is the h2`);
      assert.ok(words(parts, 'top').includes(snapshot.draft.title));
      if (snapshot.host === null || snapshot.host === undefined) {
        assert.equal(parts.nav, null, `${m.name}: no tabs without the host part`);
        assert.equal(parts.side, null);
        assert.equal(parts.strip, null);
        continue;
      }
      const shown = [...(parts.nav?.html ?? '').matchAll(/data-value="([^"]+)"/g)].map((match) => match[1]);
      assert.deepEqual(shown, [...TABS], `${m.name}: five tabs`);
      assert.equal((parts.nav?.html.match(/aria-current="page"/g) ?? []).length, 1, `${m.name}: one tab is the open one`);
      assert.match(parts.nav?.html ?? '', new RegExp(`data-value="${tab}"[^>]*aria-current="page"|aria-current="page"[^>]*data-value="${tab}"`));
      assert.match(words(parts, 'nav'), snapshot.pods.length > 0 ? /Pods/ : /Seats/, `${m.name}: the fourth tab is named for what it holds`);
      assert.ok(parts.side !== null, `${m.name}: the side column always has the Now card`);
    }
  }
});

test('the Now card on the page is the one hostNow worked out, with one Lamplight button', () => {
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    if (snapshot.host === null || snapshot.host === undefined) continue;
    const model = modelOf(snapshot);
    const parts = renderHost(model);
    const names = namesOf(snapshot);
    const items = attention(snapshot, names, model.nowMs, []);
    const card = hostNow(snapshot, names, items, model.nowMs);
    for (const name of ['side', 'main']) {
      const said = words(parts, name);
      assert.ok(said.includes(card.text), `${m.name} [${name}]: ${card.text}`);
      for (const act of [card.main, ...card.also]) if (act !== null) assert.ok(said.includes(act.label), `${m.name} [${name}]: ${act.label}`);
      // A pod the card is already about, with the card's own button, is not said a second time in the list.
      const onCard = (item: (typeof items)[number]): boolean =>
        (item.kind === 'ready' || item.kind === 'time') && card.pods.length === 1 && card.main !== null && item.acts.length === 1 && item.acts[0].act === card.main.act && item.acts[0].args.pod === card.pods[0];
      for (const item of items) if (!onCard(item)) assert.ok(said.includes(item.text), `${m.name} [${name}]: ${item.text}`);
      for (const line of card.others) assert.ok(said.includes(line.text), `${m.name} [${name}]: ${line.text}`);
    }
    for (const tab of TABS) {
      const drawn = renderHost(modelOf(snapshot, { ui: { tab } }));
      for (const name of ['side', 'main', 'door.qr', 'seats.plan', 'sheet']) {
        const lamps = (drawn[name]?.html.match(/class="button(?: [a-z-]*)*"/g) ?? []).filter((cls) => !cls.includes('button--ghost')).length;
        assert.ok(lamps <= 1, `${m.name} ${tab} [${name}]: ${lamps} Lamplight buttons`);
      }
    }
    const badge = /class="dr-h-badge">(?:<span[^>]*>[^<]*<\/span>)?(\d+)</.exec(parts.nav?.html ?? '')?.[1] ?? '0';
    assert.equal(Number(badge), items.length, `${m.name}: the Now tab counts the list`);
    if (items.length === 0) assert.ok(words(parts, 'side').includes(L.allClear), `${m.name}: an empty list says so`);
  }
});

test('every sheet draws on every moment', () => {
  const kinds = new Set<string>();
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    for (const sheet of sheetsFor(snapshot)) {
      const model = modelOf(snapshot, { ui: { sheet, ballot: sheet.kind === 'ballot' ? { ranking: snapshot.cubes.slice(0, 1).map((cube) => cube.id), avoid: snapshot.cubes.slice(1, 2).map((cube) => cube.id) } : null }, hostLink: sheet.kind === 'link' ? hostLink(ORIGIN, snapshot.draft.slug, TOKEN) : null });
      const parts = renderHost(model);
      check(parts, `${m.name} sheet ${JSON.stringify(sheet).slice(0, 80)}`);
      if (snapshot.host === null || snapshot.host === undefined) {
        const own = sheet.kind === 'held' || (sheet.kind === 'confirm' && sheet.act === HOST_ACT.forgetLinkYes);
        assert.equal(parts.sheet !== null, own, `${m.name}: without the host part only this device's own sheets draw (${sheet.kind})`);
        continue;
      }
      assert.ok(parts.sheet !== null, `${m.name}: sheet ${sheet.kind} draws`);
      kinds.add(sheet.kind);
      assert.ok(/<h3\b/.test(parts.sheet.html) || sheet.kind === 'scan', `${m.name}: sheet ${sheet.kind} has a heading`);
      assert.ok(acts(parts, 'sheet').length > 0, `${m.name}: sheet ${sheet.kind} has a way out`);
    }
  }
  assert.deepEqual([...kinds].sort(), ['ballot', 'close', 'confirm', 'draft-clock', 'drop', 'fire', 'held', 'late', 'link', 'player', 'result', 'scan', 'settle']);
});

test('poisoned snapshots come out inert, on every tab and sheet', () => {
  let drawn = 0;
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    const sheets: (HostSheet | null)[] = [null, ...sheetsFor(snapshot)];
    for (const hostile of [poison(snapshot), poisonNames(snapshot)]) {
      for (const tab of TABS) {
        for (const sheet of tab === 'now' ? sheets : [null]) {
          const model = modelOf(hostile, { ui: { tab, sheet, note: POISON_MARK, report: [POISON_MARK], addName: POISON_MARK, cubeName: POISON_MARK, picked: [POISON_MARK], podId: POISON_MARK, hidden: [POISON_MARK] }, origin: ORIGIN, hostLink: sheet?.kind === 'link' ? `${ORIGIN}/${POISON_MARK}` : null });
          check(renderHost(model), `${m.name} poisoned ${tab} ${sheet?.kind ?? ''}`, true);
          drawn += 1;
        }
      }
    }
  }
  assert.ok(drawn > 1500, `${drawn} hostile pages drawn`);
});

test('hostile sheets and a hostile library stay text', () => {
  const snapshot = moment('three-pods').views.host;
  const sheets: HostSheet[] = [
    { kind: 'result', podId: POISON_MARK, round: 1, playerId: POISON_MARK },
    { kind: 'settle', podId: POISON_MARK, round: Number.NaN, playerId: POISON_MARK },
    { kind: 'player', playerId: POISON_MARK },
    { kind: 'ballot', playerId: POISON_MARK, flightId: POISON_MARK },
    { kind: 'confirm', act: POISON_MARK as never, args: { id: POISON_MARK, pod: POISON_MARK, round: POISON_MARK } },
    { kind: 'confirm', act: HOST_ACT.removePlayersYes, args: { id: POISON_MARK } },
    { kind: 'drop', podId: POISON_MARK, playerId: POISON_MARK, askWon: true },
    { kind: 'draft-clock', podIds: [POISON_MARK] },
    { kind: 'close', open: [POISON_MARK] },
    { kind: 'late', playerId: POISON_MARK },
    { kind: 'held', id: POISON_MARK },
    { kind: 'fire', flightId: POISON_MARK, changed: { joined: [POISON_MARK], left: [POISON_MARK], reranked: [POISON_MARK] }, staleCount: Number.NaN },
  ];
  for (const sheet of sheets) check(renderHost(modelOf(snapshot, { ui: { sheet } })), `hostile sheet ${sheet.kind}`, true);
  const cube = { name: POISON_MARK, owner: POISON_MARK, listUrl: `javascript:${POISON_MARK}`, location: POISON_MARK, description: POISON_MARK, note: POISON_MARK, style: POISON_MARK, cardCount: Number.NaN, updatedAt: POISON_MARK, lending: POISON_MARK, format: POISON_MARK, discord: POISON_MARK };
  const library = new Map([[POISON_MARK, cube], ['3', cube]]) as unknown as HostModel['library'];
  for (const name of ['lobby', 'rankings-in', 'three-pods']) {
    for (const tab of TABS) check(renderHost(modelOf(moment(name).views.host, { ui: { tab, cubeName: '"><' }, library })), `hostile library ${name} ${tab}`, true);
  }
});

test('a snapshot with no host part shows no control and nothing private', () => {
  for (const m of MOMENTS) {
    for (const [who, snapshot] of Object.entries({ player: m.views.player, stranger: m.views.stranger, contested: m.views.contested })) {
      if (snapshot === null) continue;
      for (const linkState of ['dead', 'none', 'live'] as const) {
        for (const tab of TABS) {
          const parts = renderHost(modelOf(snapshot, { ui: { tab, linkState, sheet: who === 'player' ? { kind: 'link' } : { kind: 'player', playerId: '1' } }, hostLink: hostLink(ORIGIN, snapshot.draft.slug, TOKEN) }));
          const at = `${m.name} ${who} ${linkState} ${tab}`;
          check(parts, at);
          assert.deepEqual([parts.nav, parts.side, parts.strip, parts.sheet, parts['door.qr'], parts['seats.plan']], [null, null, null, null, null, null], at);
          // M2: a live draft also offers the take-over with the host key. Closed, the form is not drawn at all.
          const takeOver: boolean = linkState !== 'live' && snapshot.draft.status === 'live';
          assert.ok(acts(parts).every((act) => act === HOST_ACT.forgetLink || act === HOST_ACT.pasteOpen || (takeOver && act === HOST_ACT.rescueOpen)), `${at}: ${acts(parts).join(' ')}`);
          assert.equal(acts(parts).includes(HOST_ACT.rescueOpen), takeOver, `${at}: the take-over offer`);
          assert.deepEqual([parts['lost.rescue'], parts['lost.key'], parts['lost.take'], parts['sheet.form']], [null, null, null, null], `${at}: no form until it is asked for`);
          assert.ok(!all(parts).includes(TOKEN), `${at}: the host link`);
          // The one field is the paste box, on the screens that say the link is missing or dead.
          const fields = [...all(parts).matchAll(/data-field="([^"]+)"/g)].map((found) => found[1]);
          const lost: boolean = linkState !== 'live' && snapshot.draft.status !== 'frozen';
          assert.deepEqual(fields, lost ? ['pasted'] : [], `${at}: fields`);
          assert.equal(acts(parts).includes(HOST_ACT.pasteOpen), lost, `${at}: the paste box`);
        }
      }
    }
  }
  const none = renderHost(modelOf(null, { ui: { linkState: 'none' } }));
  check(none, 'no draft');
  assert.ok(words(none).includes(L.noDraftHead));
  // M2: the screen with no draft also takes a door code, to find the draft to take over.
  assert.deepEqual(acts(none).sort(), [HOST_ACT.pasteOpen, HOST_ACT.takeOver].sort());
  assert.deepEqual([...all(none).matchAll(/data-field="([^"]+)"/g)].map((found) => found[1]).sort(), ['pasted', 'takeCode']);
  assert.ok(!words(none).includes(L.linksHead), 'no list with no stored link');
  const opening = renderHost(modelOf(null, { ui: { linkState: 'live' } }));
  check(opening, 'opening');
  assert.deepEqual(acts(opening), []);
});

test('a frozen draft and a closed draft offer no live control', () => {
  const frozen = moment('frozen').views.host;
  for (const tab of TABS) assert.deepEqual(acts(renderHost(modelOf(frozen, { ui: { tab } }))), [], `frozen ${tab}`);
  const closed = moment('closed').views.host;
  const live = new Set<string>([HOST_ACT.fire, HOST_ACT.pair, HOST_ACT.pairAll, HOST_ACT.addPlayer, HOST_ACT.addCube, HOST_ACT.removeCube, HOST_ACT.door, HOST_ACT.newCode, HOST_ACT.timer, HOST_ACT.extend, HOST_ACT.draftClock, HOST_ACT.close, HOST_ACT.removePlayers, HOST_ACT.practiceFill, HOST_ACT.practiceRound, HOST_ACT.dropPlayer, HOST_ACT.scan]);
  for (const tab of TABS) {
    const parts = renderHost(modelOf(closed, { ui: { tab } }));
    for (const act of acts(parts)) assert.ok(!live.has(act), `closed ${tab}: ${act}`);
    assert.ok(!/<input\b/.test(all(parts)), `closed ${tab}: no field`);
  }
  assert.match(everyWord(renderHost(modelOf(closed))), /Closed\. You can still fix results/);
});

test('a co-host cannot close the draft', () => {
  for (const name of ['lobby', 'finished', 'three-pods']) {
    const snapshot = structuredClone(moment(name).views.host);
    assert.ok(snapshot.host !== null && snapshot.host !== undefined);
    snapshot.host.role = 'cohost';
    for (const tab of TABS) {
      const parts = renderHost(modelOf(snapshot, { ui: { tab } }));
      check(parts, `cohost ${name} ${tab}`);
      for (const act of acts(parts)) assert.ok(act !== HOST_ACT.close && act !== HOST_ACT.closeYes, `cohost ${name} ${tab}: ${act}`);
    }
    assert.match(words(renderHost(modelOf(snapshot)), 'top'), /Co-host/);
    assert.match(words(renderHost(modelOf(moment(name).views.host)), 'top'), /Main host/);
    assert.ok(words(renderHost(modelOf(snapshot, { ui: { tab: 'more' } }))).includes(L.cannotClose));
    const asked = renderHost(modelOf(snapshot, { ui: { sheet: { kind: 'close', open: [] } } }));
    assert.ok(!acts(asked, 'sheet').includes(HOST_ACT.closeYes) && words(asked, 'sheet').includes(L.cannotClose));
  }
  assert.ok(acts(renderHost(modelOf(moment('finished').views.host, { ui: { tab: 'more' } }))).includes(HOST_ACT.close));
});

test('parts that hold a field change only with what is typed', () => {
  const names = ['lobby', 'rankings-in', 'contested', 'twelve-three-cubes', 'lobby-one-cube'];
  for (const tab of ['door', 'seats'] as const) {
    const field = tab === 'door' ? 'door.add' : 'seats.add';
    const drawn = names.map((name) => renderHost(modelOf(moment(name).views.host, { ui: { tab, addName: 'Jun', cubeName: 'Salt' } })));
    for (const parts of drawn) {
      assert.equal(parts[field]?.html, drawn[0][field]?.html, `${field} is the same on every lobby`);
      assert.equal(parts.main?.html, drawn[0].main?.html, `${tab}: main is a fixed frame`);
      assert.ok(!/<input\b/.test(parts.main?.html ?? ''), `${tab}: main holds no field`);
    }
    // A note, a pending send, a pick or a network wobble does not touch the field either.
    const base = moment('rankings-in').views.host;
    const calm = renderHost(modelOf(base, { ui: { tab, addName: 'Jun', cubeName: 'Salt' } }));
    const busy = renderHost(modelOf(base, { ui: { tab, addName: 'Jun', cubeName: 'Salt', note: 'Saved.', picked: ['1'], report: ['x'], wake: true }, net: { conn: 'offline', lastGoodAt: 5 }, nowMs: Date.parse(base.now) + 90_000, pending: [] }));
    assert.equal(busy[field]?.html, calm[field]?.html);
    assert.equal(busy.main?.html, calm.main?.html);
    const typed = renderHost(modelOf(base, { ui: { tab, addName: 'June', cubeName: 'Salty' } }));
    assert.notEqual(typed[field]?.html, calm[field]?.html, 'what is typed is drawn');
  }
  const door = renderHost(modelOf(moment('lobby').views.host, { ui: { tab: 'door', addName: 'Marisol' } }));
  assert.match(door['door.add']?.html ?? '', /data-field="addName" value="Marisol"/);
  const seats = renderHost(modelOf(moment('lobby').views.host, { ui: { tab: 'seats', cubeName: 'Hollow Crown' } }));
  assert.match(seats['seats.add']?.html ?? '', /data-field="cubeName" value="Hollow Crown"/);
});

test('the Door shows the code, the QR of the join link and the address to type it at', () => {
  const snapshot = moment('lobby').views.host;
  const code = snapshot.host?.door.code ?? '';
  assert.ok(code.length > 0);
  const parts = renderHost(modelOf(snapshot, { ui: { tab: 'door' } }));
  const qr = parts['door.qr']?.html ?? '';
  assert.ok(plain(parts['door.qr'] ?? { html: '' } as never).includes(code));
  const link = joinLink(ORIGIN, snapshot.draft.slug, snapshot.host?.door.key ?? '');
  assert.ok(qr.includes(qrPicture(link, 'x')?.html.match(/ d="([^"]+)"/)?.[1] ?? 'no path'), 'the QR encodes the join link');
  assert.ok(!qr.includes(TOKEN));
  for (const act of [HOST_ACT.scan, HOST_ACT.copyJoin, HOST_ACT.shareJoin, HOST_ACT.door, HOST_ACT.newCode]) assert.ok(acts(parts, 'door.qr').includes(act), act);
  assert.match(words(parts, 'door.qr'), /theludarium\.com\/cube-commonwealth\/drafts\//);
  assert.ok(acts(parts, 'door.add').includes(HOST_ACT.addPlayer));
  // Shut: the card says so and offers to open it.
  const shut = structuredClone(snapshot);
  assert.ok(shut.host !== null && shut.host !== undefined);
  shut.host.door.open = false;
  const shutParts = renderHost(modelOf(shut, { ui: { tab: 'door' } }));
  assert.match(shutParts['door.qr']?.html ?? '', /data-act="door"[^>]*data-value="open"/);
  assert.ok(words(shutParts, 'door.qr').includes(L.doorShut));
  // The scan sheet is one big light card.
  const scan = renderHost(modelOf(snapshot, { ui: { sheet: { kind: 'scan' } } }));
  assert.match(scan.sheet?.html ?? '', /dr-pod-qr/);
  assert.ok(words(scan, 'sheet').includes(code));
});

test('qrPicture draws the matrix and nothing else', () => {
  const picture = qrPicture('https://theludarium.com/cube-commonwealth/drafts/#d=K7M2QX9BTW&c=K7M2Q', 'Join');
  assert.ok(picture !== null);
  const { size, dark } = qrMatrix('https://theludarium.com/cube-commonwealth/drafts/#d=K7M2QX9BTW&c=K7M2Q');
  assert.match(picture.html, new RegExp(`viewBox="0 0 ${size + 8} ${size + 8}"`));
  assert.match(picture.html, /role="img" aria-label="Join"/);
  const path = / d="([^"]+)"/.exec(picture.html)?.[1] ?? '';
  assert.match(path, /^(M\d+ \d+h\d+v1h-\d+z)+$/);
  let cells = 0;
  for (const run of path.matchAll(/h(\d+)v1/g)) cells += Number(run[1]);
  assert.equal(cells, dark.filter(Boolean).length, 'one cell drawn for each dark module');
  assert.equal(qrPicture('x'.repeat(5000), 'Join'), null, 'too long to encode');
  assert.ok(!(qrPicture('a', POISON_MARK)?.html ?? '').includes(POISON_MARK));
});

test('the host link is in no paint but its own sheet', () => {
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    if (snapshot.host === null || snapshot.host === undefined) continue;
    const link = hostLink(ORIGIN, snapshot.draft.slug, TOKEN);
    for (const tab of TABS) {
      for (const sheet of [null, { kind: 'scan' }, { kind: 'close', open: [] }] as (HostSheet | null)[]) {
        assert.ok(!all(renderHost(modelOf(snapshot, { ui: { tab, sheet }, hostLink: link }))).includes(TOKEN), `${m.name} ${tab} ${sheet?.kind}`);
      }
    }
    const shown = renderHost(modelOf(snapshot, { ui: { sheet: { kind: 'link' } }, hostLink: link }));
    assert.ok(words(shown, 'sheet').includes(link), `${m.name}: the link sheet shows it`);
    for (const name of [...OUTER, ...NESTED]) if (name !== 'sheet') assert.ok(!(shown[name]?.html ?? '').includes(TOKEN), `${m.name} [${name}]`);
    const missing = renderHost(modelOf(snapshot, { ui: { sheet: { kind: 'link' } }, hostLink: null }));
    assert.ok(missing.sheet !== null && !missing.sheet.html.includes('null'));
  }
});

test('the Seats tab shows what Seat everyone would do, then the pods', () => {
  const open = moment('twelve-three-cubes').views.host;
  const parts = renderHost(modelOf(open, { ui: { tab: 'seats' } }));
  const plan = parts['seats.plan']?.html ?? '';
  assert.equal((plan.match(/class="dr-pod-table\b/g) ?? []).length, 2, 'one felt picture a table');
  assert.ok(acts(parts, 'seats.plan').includes(HOST_ACT.fire));
  assert.ok(acts(parts, 'seats.plan').includes(HOST_ACT.podCount));
  assert.ok(acts(parts, 'seats.plan').includes(HOST_ACT.removeCube));
  const preview = modelOf(open).preview;
  assert.ok(preview !== null && preview.ok);
  const names = namesOf(open);
  for (const table of preview.result.seating.tables) for (const id of table.seats) assert.ok(words(parts, 'seats.plan').includes(names.players.get(id) ?? 'nobody'));
  assert.ok(!acts(parts, 'seats.plan').some((act) => /^preview-/.test(act)));
  assert.ok(!/data-pod="preview-/.test(plan), 'a preview table carries no control');
  // A refusal reads in page words.
  const refused = renderHost(modelOf(open, { ui: { tab: 'seats' }, preview: { ok: false, error: 'too-few-cubes', message: 'engine words about a flight' } }));
  check(refused, 'refused preview');
  assert.match(words(refused, 'seats.plan'), /Each pod needs its own Cube/);
  const stale = renderHost(modelOf(open, { ui: { tab: 'seats' }, preview: { ok: false, error: 'out-of-date', message: 'This page is out of date. Reload it to see the seating.' } }));
  assert.match(words(stale, 'seats.plan'), /out of date/);
  const none = renderHost(modelOf(open, { ui: { tab: 'seats' }, preview: null }));
  check(none, 'no preview yet');
  // A stored plan shows its own tables.
  const stored = renderHost(modelOf(moment('found-plan').views.host, { ui: { tab: 'seats' } }));
  // M2: the stored plan is a review, one card a pod, each with its own way in.
  assert.ok((stored['seats.plan']?.html.match(/dr-h-plan-pod\b/g) ?? []).length >= 1);
  assert.ok(acts(stored, 'seats.plan').includes(HOST_ACT.tableOpen));
  assert.ok(acts(stored, 'seats.plan').includes(HOST_ACT.unstage));
  // One Cube: no pod count of Cubes to pick from, nobody to chase for a ranking.
  const one = renderHost(modelOf(moment('twelve-one-cube').views.host, { ui: { tab: 'seats' } }));
  assert.ok(!/Not ranked yet/.test(words(one, 'seats.plan')));
  // After seats are out the same tab holds the pods.
  const three = moment('three-pods').views.host;
  const pods = renderHost(modelOf(three, { ui: { tab: 'seats' } }));
  assert.equal(pods['seats.plan'], null);
  assert.equal((pods.main?.html.match(/class="card dr-stack dr-h-pod\b|dr-h-pod--shown/g) ?? []).length >= 1, true);
  assert.equal((pods.main?.html.match(/dr-h-pod--shown/g) ?? []).length, 1, 'a phone shows one pod');
  const second = renderHost(modelOf(three, { ui: { tab: 'seats', podId: three.pods[1].id } }));
  assert.match(second.main?.html ?? '', new RegExp(`dr-h-pod--shown" data-pod-card="${three.pods[1].id}"`));
  for (const pod of three.pods) assert.match(pods.main?.html ?? '', new RegExp(`data-act="${HOST_ACT.pod}"[^>]*data-pod="${pod.id}"`));
});

test('pod controls follow the pod', () => {
  const open = moment('round-1-open').views.host;
  const parts = renderHost(modelOf(open, { ui: { tab: 'seats' } }));
  const got = new Set(acts(parts, 'main'));
  for (const act of [HOST_ACT.timer, HOST_ACT.extend, HOST_ACT.result, HOST_ACT.dropPlayer, HOST_ACT.undoRound]) assert.ok(got.has(act), act);
  assert.ok(!got.has(HOST_ACT.pair), 'no pairing while a round is open');
  assert.ok(!got.has(HOST_ACT.practiceRound), 'no practice tool on a real draft');
  const done = new Set(acts(renderHost(modelOf(moment('round-3-done').views.host, { ui: { tab: 'seats' } })), 'main'));
  assert.ok(done.has(HOST_ACT.finishPod));
  const between = moment('three-pods').views.host;
  const third = renderHost(modelOf(between, { ui: { tab: 'seats', podId: between.pods[2].id } }));
  assert.match(third.main?.html ?? '', new RegExp(`data-act="${HOST_ACT.pair}"[^>]*data-pod="${between.pods[2].id}"[^>]*data-round="2"`));
  assert.ok(acts(third, 'main').includes(HOST_ACT.startTimerToggle));
  const finished = new Set(acts(renderHost(modelOf(moment('finished').views.host, { ui: { tab: 'seats' } })), 'main'));
  assert.ok(finished.has(HOST_ACT.reopenPod));
  for (const act of [HOST_ACT.timer, HOST_ACT.pair, HOST_ACT.dropPlayer, HOST_ACT.finishPod]) assert.ok(!finished.has(act), `finished: ${act}`);
  const dropped = renderHost(modelOf(moment('drop').views.host, { ui: { tab: 'seats' } }));
  assert.ok(acts(dropped, 'main').includes(HOST_ACT.reinstate));
  // A practice draft gets its tools.
  const practice = structuredClone(open);
  practice.draft.practice = true;
  assert.ok(acts(renderHost(modelOf(practice, { ui: { tab: 'seats' } })), 'main').includes(HOST_ACT.practiceRound));
  assert.ok(acts(renderHost(modelOf(practice, { ui: { tab: 'more' } })), 'main').includes(HOST_ACT.practiceFill) === false, 'no filling once seats are out');
  const lobby = structuredClone(moment('lobby').views.host);
  lobby.draft.practice = true;
  assert.ok(acts(renderHost(modelOf(lobby, { ui: { tab: 'more' } })), 'main').includes(HOST_ACT.practiceFill));
  assert.match(words(renderHost(modelOf(lobby)), 'top'), /Practice/);
});

test('the result and settle sheets carry what the controller sends', () => {
  const open = moment('round-1-open').views.host;
  const pod = open.pods[0];
  const match = pod.state.rounds[0].matches.find((item) => item.result === null && item.b !== null);
  assert.ok(match !== undefined);
  const result = renderHost(modelOf(open, { ui: { sheet: { kind: 'result', podId: pod.id, round: 1, playerId: match.a } } }));
  const sheet = result.sheet?.html ?? '';
  const keys = [...sheet.matchAll(new RegExp(`data-act="${HOST_ACT.setResult}"[^>]*data-value="([^"]+)"`, 'g'))].map((m) => m[1]);
  assert.ok(keys.length >= 4);
  for (const key of keys) assert.ok(Object.hasOwn(SCORE_KEYS, key), key);
  const names = namesOf(open);
  assert.ok(words(result, 'sheet').includes(names.players.get(match.a) ?? 'nobody'));
  // Either player may have conceded. Side b's keys name side b as the teller; side a's take the sheet's own player.
  const concedes = [...sheet.matchAll(/<button\b[^>]*data-value="concede:[01]"[^>]*>/g)].map((m) => m[0]);
  assert.equal(concedes.length, 4, 'two for each side');
  const forB = concedes.filter((tag) => tag.includes(`data-player="${match.b}"`));
  assert.equal(forB.length, 2);
  for (const tag of forB) assert.ok(tag.includes(`data-pod="${pod.id}"`) && tag.includes('data-round="1"'), tag);
  assert.equal(concedes.filter((tag) => tag.includes('data-player=')).length, 2, 'side a keys carry no teller of their own');
  assert.ok(words(result, 'sheet').includes(`${names.players.get(match.b ?? '') ?? 'nobody'} conceded, no games won`));
  const disputed = moment('dispute').views.host;
  const dpod = disputed.pods[0];
  const dmatch = dpod.state.rounds.at(-1)?.matches.find((item) => item.dispute !== null);
  assert.ok(dmatch !== undefined);
  const settle = renderHost(modelOf(disputed, { ui: { sheet: { kind: 'settle', podId: dpod.id, round: dpod.state.rounds.length, playerId: dmatch.a } } }));
  const picks = [...(settle.sheet?.html ?? '').matchAll(/<button\b[^>]*data-act="set-result"[^>]*>/g)].map((m) => m[0]);
  assert.equal(picks.length, 2, 'keep one or use the other');
  for (const pick of picks) {
    assert.match(pick, new RegExp(`data-pod="${dpod.id}"`));
    assert.match(pick, /data-round="\d+"/);
    assert.match(pick, /data-player="[^"]+"/);
    assert.ok(Object.hasOwn(SCORE_KEYS, /data-value="([^"]+)"/.exec(pick)?.[1] ?? ''), pick);
  }
  assert.notEqual(/data-value="([^"]+)"/.exec(picks[0])?.[1] + (/data-player="([^"]+)"/.exec(picks[0])?.[1] ?? ''), /data-value="([^"]+)"/.exec(picks[1])?.[1] + (/data-player="([^"]+)"/.exec(picks[1])?.[1] ?? ''), 'the two choices differ');
});

test('keyOf reads a stored result back as a score pad key', () => {
  for (const m of MOMENTS) {
    for (const pod of m.views.host.pods) {
      for (const round of pod.state.rounds) {
        for (const match of round.matches) {
          if (match.result === null || match.b === null) continue;
          const key = keyOf(match.result);
          if (key === null) continue;
          assert.ok(Object.hasOwn(SCORE_KEYS, key.key), `${m.name}: ${key.key}`);
          assert.ok(key.side === 'a' || key.side === 'b');
        }
      }
    }
  }
});

test('the close sheet says what is still open, and when that changed while deciding', () => {
  const open = moment('round-1-open').views.host;
  const blockers = closeBlockers(open);
  const same = renderHost(modelOf(open, { ui: { sheet: { kind: 'close', open: blockers } } }));
  for (const line of blockers) assert.ok(words(same, 'sheet').includes(line), line);
  assert.ok(!words(same, 'sheet').includes(L.closeMoved));
  const changed = renderHost(modelOf(open, { ui: { sheet: { kind: 'close', open: ['Pod 1 is not finished.'] } } }));
  assert.ok(words(changed, 'sheet').includes(L.closeMoved));
  const clean = renderHost(modelOf(moment('finished').views.host, { ui: { sheet: { kind: 'close', open: [] } } }));
  assert.ok(acts(clean, 'sheet').includes(HOST_ACT.closeYes));
});

test('rankings, avoid marks and phones show to a host and only inside the host parts', () => {
  const snapshot = moment('rankings-in').views.host;
  const ranked = snapshot.host?.flights[0].entries.find((entry) => entry.hasBallot);
  assert.ok(ranked !== undefined);
  const sheet = renderHost(modelOf(snapshot, { ui: { sheet: { kind: 'player', playerId: ranked.playerId } } }));
  assert.ok(sheet.sheet !== null);
  assert.ok(acts(sheet, 'sheet').includes(HOST_ACT.ballotOpen));
  // The same sheet asked of a player's own snapshot draws nothing at all.
  const asPlayer = renderHost(modelOf(moment('rankings-in').views.player, { ui: { sheet: { kind: 'player', playerId: ranked.playerId } } }));
  assert.equal(asPlayer.sheet, null);
});

test('notes, the banner and the status line', () => {
  const snapshot = moment('round-1-open').views.host;
  const noted = renderHost(modelOf(snapshot, { ui: { note: 'Copied the join link.', report: ['Paired round 2 at pod 1.'] } }));
  assert.ok(everyWord(noted).includes('Copied the join link.'));
  assert.ok(everyWord(noted).includes('Paired round 2 at pod 1.'));
  const offline = renderHost(modelOf(snapshot, { net: { conn: 'offline', lastGoodAt: Date.parse(snapshot.now) - 120_000 } }));
  check(offline, 'offline');
  assert.ok(offline.banner !== null || offline.status !== null, 'a lost connection shows somewhere');
  const short = renderHost(modelOf(snapshot, { lasting: false, ui: { tab: 'more' } }));
  check(short, 'storage that may not last');
  const strip = renderHost(modelOf(snapshot)).strip;
  assert.ok(strip !== null && /data-clock/.test(strip.html), 'one pod: the strip carries its clock');
  assert.match(plain(renderHost(modelOf(moment('three-pods').views.host)).strip ?? ({ html: '' } as never)), /3 pods/);
});

test('seat sentences show to a host after seats are out, pod by pod', () => {
  const seated = moment('seated').views.host;
  assert.ok(seated.host !== null && seated.host !== undefined);
  assert.ok(seated.host.seats.some((seat) => seat.reason !== null), 'the recording holds seat reasons');
  const parts = renderHost(modelOf(seated, { ui: { tab: 'seats' } }));
  const why = [...(parts.main?.html ?? '').matchAll(/<section class="dr-h-why">([\s\S]*?)<\/section>/g)];
  assert.equal(why.length, seated.pods.length, 'one block a pod');
  const lines = why.flatMap((block) => [...block[1].matchAll(/<li>/g)]).length;
  assert.equal(lines, seated.host.seats.filter((seat) => seat.reason !== null).length, 'one sentence a seat');
  // No other tab and no other part holds them.
  for (const tab of ['now', 'door', 'players', 'more'] as const) assert.ok(!all(renderHost(modelOf(seated, { ui: { tab } }))).includes('dr-h-why'), tab);
  // Close clears the reasons, and then nothing is drawn.
  const closed = moment('closed').views.host;
  assert.ok(!all(renderHost(modelOf(closed, { ui: { tab: 'seats' } }))).includes('dr-h-why'));
});

test('a plan made by another engine version offers only the way back to open', () => {
  const old = structuredClone(moment('found-plan').views.host);
  const flight = old.host?.flights.find((item) => item.status === 'staged');
  assert.ok(flight !== undefined && flight.proposal !== null);
  flight.proposal.engine = flight.proposal.engine + 1;
  for (const tab of ['now', 'seats'] as const) {
    const parts = renderHost(modelOf(old, { ui: { tab, sheet: { kind: 'fire', flightId: flight.id, changed: null, staleCount: 0 } } }));
    check(parts, `old plan ${tab}`);
    const got = acts(parts);
    assert.ok(!got.includes(HOST_ACT.fire) && !got.includes(HOST_ACT.fireYes) && !got.includes(HOST_ACT.fireForce), `${tab}: no way to seat an old plan`);
    assert.ok(acts(parts, 'sheet').includes(HOST_ACT.unstage), `${tab}: the sheet offers the way back`);
  }
  assert.ok(acts(renderHost(modelOf(old)), 'side').includes(HOST_ACT.unstage));
});

test('a working link whose host part has not come says nothing about a lost link', () => {
  const bare = structuredClone(moment('lobby').views.host);
  bare.host = null;
  const waiting = renderHost(modelOf(bare, { ui: { linkState: 'live' } }));
  check(waiting, 'host part not here yet');
  assert.ok(words(waiting).includes(L.opening));
  assert.ok(!words(waiting).includes(L.noLinkHead) && !words(waiting).includes(L.deadHead));
  assert.deepEqual(acts(waiting), []);
});

test('a note shows inside an open sheet, the roster holds removal to 20, and no pods says so', () => {
  const lobby = moment('lobby').views.host;
  const first = lobby.players[0].id;
  const sheet = renderHost(modelOf(lobby, { ui: { tab: 'players', note: 'That player sent a ranking first.', sheet: { kind: 'player', playerId: first } } }));
  check(sheet, 'note in a sheet');
  assert.ok(words(sheet, 'sheet').includes('That player sent a ranking first.'));
  const scan = renderHost(modelOf(lobby, { ui: { tab: 'door', note: 'A note.', sheet: { kind: 'scan' } } }));
  assert.ok(!words(scan, 'sheet').includes('A note.'), 'the scan screen stays clean');
  // More marked than one write may remove: no button, and words that say why.
  const crowd = structuredClone(lobby);
  assert.ok(crowd.host !== null && crowd.host !== undefined);
  const base = crowd.players[0];
  const hostBase = crowd.host.players[0];
  for (let i = 0; i < 25; i += 1) {
    const id = String(9000 + i);
    crowd.players.push({ ...base, id, handle: `Extra ${i}` });
    crowd.host.players.push({ ...hostBase, id, holds: [] });
  }
  const many = renderHost(modelOf(crowd, { ui: { tab: 'players', picked: crowd.players.slice(-21).map((player) => player.id) } }));
  check(many, 'too many marked');
  assert.ok(!acts(many, 'main').includes(HOST_ACT.removePlayers));
  assert.ok(words(many).includes(L.removeLimit));
  const few = renderHost(modelOf(crowd, { ui: { tab: 'players', picked: crowd.players.slice(-20).map((player) => player.id) } }));
  assert.ok(acts(few, 'main').includes(HOST_ACT.removePlayers));
  // A draft closed before seats went out has no pods to show.
  const shut = structuredClone(moment('closed').views.host);
  shut.pods = [];
  assert.ok(shut.host !== null && shut.host !== undefined);
  shut.host.flights = [];
  shut.flights = [];
  const none = renderHost(modelOf(shut, { ui: { tab: 'seats' } }));
  check(none, 'closed with no pods');
  assert.ok(words(none).includes(L.noPods));
});

test('the list under the card does not repeat the one pod the card is about', () => {
  const three = moment('three-pods').views.host;
  const parts = renderHost(modelOf(three));
  const names = namesOf(three);
  const model = modelOf(three);
  const items = attention(three, names, model.nowMs, []);
  const card = hostNow(three, names, items, model.nowMs);
  assert.equal(card.pods.length, 1);
  const list = /<ul class="dr-h-attn__list"[\s\S]*?<\/ul>/.exec(parts.side?.html ?? '')?.[0] ?? '';
  assert.ok(!list.includes(card.text), 'the card sentence is not said again in the list');
  assert.ok(list.includes('Pod 2 is seated and has no round.'), 'the other ready pod keeps its own line and button');
});

test('the no-link screens hold a paste box, its refusal, and the host links on this device', () => {
  const none = renderHost(modelOf(null, { ui: { linkState: 'none' } }));
  assert.match(none.main?.html ?? '', /<input id="dr-h-paste"[^>]*data-field="pasted" value=""/);
  assert.ok(!/data-act="paste-open"[^>]*aria-disabled/.test(none.main?.html ?? ''), 'a tap with nothing typed still reaches the controller, which puts the cursor in the box');
  const typed = renderHost(modelOf(null, { ui: { linkState: 'none', pasted: 'theludarium.com/x', pasteError: 'That is not a host link from this site.' } }));
  check(typed, 'a refused paste');
  assert.match(typed.main?.html ?? '', /data-field="pasted" value="theludarium.com\/x"[^>]*aria-describedby="dr-h-paste-hint dr-h-paste-error" aria-invalid="true"/);
  assert.ok(!/data-act="paste-open" aria-disabled/.test(typed.main?.html ?? ''));
  assert.ok(words(typed).includes('That is not a host link from this site.'));
  const hostile = renderHost(modelOf(null, { ui: { linkState: 'none', pasted: POISON_MARK, pasteError: POISON_MARK } }));
  check(hostile, 'a hostile paste', true);

  const links = [
    { slug: 'K7M2QX9BTW', title: 'Thursday Cube night', status: 'live' as const, seenAt: 5 },
    { slug: 'HF82CMMWC3', title: null, status: null, seenAt: null },
    { slug: 'P7TZ6BSDK3', title: POISON_MARK, status: 'closed' as const, seenAt: 1 },
  ];
  const listed = renderHost(modelOf(null, { ui: { linkState: 'none' }, hostLinks: links }));
  check(listed, 'stored host links', true);
  assert.ok(words(listed).includes(L.linksHead));
  assert.ok(words(listed).includes('Thursday Cube night') && words(listed).includes(`${L.linkUntitled} HF82CMMWC3`));
  const hrefs = [...(listed.main?.html ?? '').matchAll(/<a class="dr-h-links__item" href="([^"]+)"/g)].map((found) => found[1]);
  assert.deepEqual(hrefs, links.map((entry) => `/cube-commonwealth/drafts/host/#d=${entry.slug}`), 'each is the bare address of its console, in the order given');
  assert.ok(!all(listed).includes(TOKEN) && !/[#&]h=/.test(all(listed)), 'never a token');

  // Over a draft with no working link, the draft on screen is left out of the list.
  const snapshot = moment('lobby').views.stranger;
  assert.ok(snapshot !== null);
  const mine = [{ slug: snapshot.draft.slug, title: snapshot.draft.title, status: 'live' as const, seenAt: 9 }, links[0]];
  for (const linkState of ['dead', 'none'] as const) {
    const lost = renderHost(modelOf(snapshot, { ui: { linkState }, hostLinks: mine }));
    check(lost, `lost ${linkState}`);
    assert.equal((lost.main?.html ?? '').match(/dr-h-links__item/g)?.length, 1, linkState);
    assert.ok(acts(lost).includes(HOST_ACT.pasteOpen), linkState);
  }
  // A console that works shows neither.
  const live = renderHost(modelOf(moment('lobby').views.host, { ui: { pasted: 'x', pasteError: 'y' }, hostLinks: links }));
  assert.ok(!all(live).includes('dr-h-paste') && !all(live).includes('dr-h-links'));
  // A frozen draft takes no host link.
  const frozen = renderHost(modelOf(moment('frozen').views.host, { ui: { linkState: 'none' }, hostLinks: links }));
  assert.ok(!acts(frozen).includes(HOST_ACT.pasteOpen) && !all(frozen).includes('dr-h-links'));
});

test('Show unranked lists only the players with no ranking, and Everyone brings the rest back', () => {
  const snapshot = moment('rankings-in').views.host;
  const flight = snapshot.host?.flights.find((item) => item.status === 'open');
  assert.ok(flight !== undefined);
  const unranked = flight.entries.filter((entry) => !entry.hasBallot).map((entry) => entry.playerId);
  assert.ok(snapshot.cubes.length > 1 && unranked.length > 0 && unranked.length < snapshot.players.length, 'the moment has both kinds');
  const rowsOf = (parts: Parts): string[] => [...(parts.main?.html ?? '').matchAll(/data-act="player-sheet" data-player="([^"]+)"/g)].map((found) => found[1]);

  const everyone = renderHost(modelOf(snapshot, { ui: { tab: 'players' } }));
  check(everyone, 'everyone');
  assert.deepEqual(rowsOf(everyone), snapshot.players.map((player) => player.id), 'join order');
  assert.match(everyone.main?.html ?? '', /data-act="show-all-players" aria-pressed="true"/);
  assert.match(everyone.main?.html ?? '', /data-act="show-unranked" aria-pressed="false"/);
  assert.ok(words(everyone).includes(L.notRankedYet));

  const only = renderHost(modelOf(snapshot, { ui: { tab: 'players', unranked: true } }));
  check(only, 'unranked only');
  assert.deepEqual(rowsOf(only), snapshot.players.map((player) => player.id).filter((id) => unranked.includes(id)), 'the same order, fewer rows');
  assert.match(only.main?.html ?? '', /data-act="show-unranked" aria-pressed="true"/);
  assert.ok(words(only).includes(`${snapshot.players.length} here`), 'the count is still the whole room');
  assert.ok(!words(only).includes(L.notRankedYet), 'the names are not said twice');

  // A ranked player marked for removal stays in sight under the filter, so the Remove bar counts only rows shown.
  const rankedId = snapshot.players.map((player) => player.id).find((id) => !unranked.includes(id));
  assert.ok(rankedId !== undefined);
  const marked = renderHost(modelOf(snapshot, { ui: { tab: 'players', unranked: true, picked: [rankedId] } }));
  check(marked, 'unranked with a mark');
  assert.deepEqual(rowsOf(marked), snapshot.players.map((player) => player.id).filter((id) => unranked.includes(id) || id === rankedId));
  assert.ok(words(marked).includes('Remove 1 player'));

  // Everyone ranked: the filter says so and still offers the way back.
  const done = renderHost(modelOf(moment('contested').views.host, { ui: { tab: 'players', unranked: true } }));
  check(done, 'all ranked');
  assert.deepEqual(rowsOf(done), []);
  assert.ok(words(done).includes(L.allRanked));
  assert.ok(acts(done, 'main').includes(HOST_ACT.showAllPlayers));

  // One Cube, or seats already out: no ranking, so no filter, and the flag hides nobody.
  for (const name of ['twelve-one-cube', 'round-1-open'] as const) {
    const plainRoster = renderHost(modelOf(moment(name).views.host, { ui: { tab: 'players', unranked: true } }));
    check(plainRoster, name);
    assert.ok(!acts(plainRoster, 'main').includes(HOST_ACT.showUnranked) && !acts(plainRoster, 'main').includes(HOST_ACT.showAllPlayers), name);
    assert.equal(rowsOf(plainRoster).length, moment(name).views.host.players.length, name);
  }
});

test('a closed draft says when the fix window ends in its banner, whatever takes the Now card', () => {
  const closed = moment('closed').views.host;
  assert.ok(closed.draft.closedAt !== null);
  const ends = Date.parse(closed.draft.closedAt) + 7 * 86_400_000;
  const banner = plain(renderHost(modelOf(closed)).banner ?? ({ html: '' } as never));
  assert.ok(banner.includes(L.closedUntil), banner);
  const day = new Date(ends).getDate();
  assert.match(banner, new RegExp(`\\b${day}\\b`), 'the day of the month the window ends');
  assert.ok(!banner.includes(L.closedBanner));
  // With no close time on record the plain sentence stands in.
  const undated = renderHost(modelOf({ ...closed, draft: { ...closed.draft, closedAt: null } }));
  assert.ok(plain(undated.banner ?? ({ html: '' } as never)).includes(L.closedBanner));
});

test('the practice round tool offers both ways, and the bar keeps its chips in one group', () => {
  const base = moment('round-1-open').views.host;
  const practice: Snapshot = { ...base, draft: { ...base.draft, practice: true } };
  for (const tab of ['seats', 'more'] as const) {
    const parts = renderHost(modelOf(practice, { ui: { tab } }));
    check(parts, `practice ${tab}`);
    const tools = [...(parts.main?.html ?? '').matchAll(/<button\b([^>]*data-act="practice-round"[^>]*)>/g)].map((found) => found[1]);
    assert.ok(tools.some((attrs) => !/data-value=/.test(attrs)), `${tab}: play every open match`);
    assert.ok(tools.some((attrs) => /data-value="skip"/.test(attrs)), `${tab}: leave matches with a phone`);
    assert.ok(tools.every((attrs) => /data-pod="[^"]+"/.test(attrs)), `${tab}: each names its pod`);
  }
  assert.ok(words(renderHost(modelOf(practice, { ui: { tab: 'more' } }))).includes(L.playRoundHint));
  const top = renderHost(modelOf(practice)).top?.html ?? '';
  assert.match(top, /^<h2 class="dr-title">[^<]*<\/h2><span class="dr-h-topchips">(<span class="dr-chip[^"]*">[^<]+<\/span>){3}<\/span>$/);
  assert.equal(HOST_LABEL.planReload.includes('Reload'), true);
});

// ---------- M2 ----------

/** Every M2 sheet this snapshot can open, with ids from the snapshot itself. */
function m2SheetsFor(snapshot: Snapshot): HostSheet[] {
  const host = snapshot.host;
  if (host === null || host === undefined) return [];
  const out: HostSheet[] = [{ kind: 'cohost' }, { kind: 'new-link', label: 'Co-host 2' }, { kind: 'settings' }, { kind: 'save-link' }];
  for (const link of host.links) out.push({ kind: 'revoke', hostId: link.id });
  for (const player of snapshot.players.slice(0, 2)) out.push({ kind: 'rename', playerId: player.id });
  const flight = host.flights.find((item) => item.status === 'open' || item.status === 'staged') ?? null;
  if (flight !== null) {
    out.push({ kind: 'lineup', flightId: flight.id });
    for (const player of snapshot.players.slice(0, 2)) out.push({ kind: 'place', flightId: flight.id, playerId: player.id });
  }
  const seating = flight !== null && flight.status === 'staged' ? (flight.proposal?.seating ?? null) : null;
  if (flight !== null && seating !== null) {
    for (const table of seating.tables) {
      out.push({ kind: 'table', flightId: flight.id, table: table.table });
      const seat = table.seats[1] ?? table.seats[0];
      if (seat === undefined) continue;
      out.push({ kind: 'seat', flightId: flight.id, playerId: seat });
      for (const other of seating.tables) if (other.table !== table.table) out.push({ kind: 'seat-move', flightId: flight.id, playerId: seat, table: other.table });
    }
    for (const id of seating.unseated) out.push({ kind: 'seat', flightId: flight.id, playerId: id });
  }
  for (const pod of snapshot.pods) {
    const seat = pod.state.players[0]?.id ?? '1';
    out.push({ kind: 'pod-cube', podId: pod.id }, { kind: 'move', podId: pod.id, playerId: seat }, { kind: 'reseat', podId: pod.id });
    if (pod.state.rounds.length > 0) out.push({ kind: 'repair', podId: pod.id, round: pod.state.rounds.length });
  }
  return out;
}

/** The UI state a controller holds beside an M2 sheet. */
function m2Ui(snapshot: Snapshot, sheet: HostSheet): Partial<HostUi> {
  const pod = 'podId' in sheet ? snapshot.pods.find((item) => item.id === sheet.podId) : undefined;
  return {
    tab: 'seats',
    sheet,
    form: { renameHandle: snapshot.players[0]?.handle ?? '', cohostLabel: 'Co-host 2', setTitle: snapshot.draft.title, setMinutes: String(snapshot.draft.roundMinutes) },
    lineup: sheet.kind === 'lineup' ? snapshot.cubes.slice(0, 2).map((cube) => cube.id) : null,
    repair: sheet.kind === 'repair' ? { reopen: [], pullIn: [], hand: false, pairs: [], pick: null } : null,
    reseat: sheet.kind === 'reseat' && pod !== undefined ? [...pod.state.players].sort((a, b) => a.seat - b.seat).map((player) => player.id) : null,
  };
}

const M2_LINK = hostLink(ORIGIN, 'ABCDEFGHJK', TOKEN);
const m2Links = (sheet: HostSheet): Over => ({ hostLink: sheet.kind === 'save-link' ? M2_LINK : null, newLink: sheet.kind === 'new-link' ? M2_LINK : null });

test('M2: every new sheet draws on every moment that can open it, with a heading and a way out', () => {
  const kinds = new Set<string>();
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    for (const sheet of m2SheetsFor(snapshot)) {
      const at = `${m.name} sheet ${JSON.stringify(sheet)}`;
      const parts = renderHost(modelOf(snapshot, { ui: m2Ui(snapshot, sheet), ...m2Links(sheet) }));
      check(parts, at);
      assert.ok(parts.sheet !== null, `${at}: draws`);
      kinds.add(sheet.kind);
      assert.ok(/<h3\b/.test(parts.sheet.html), `${at}: has a heading`);
      assert.ok(acts(parts, 'sheet').length > 0, `${at}: has a way out`);
      // A sheet with fields holds them in its own part, and no other sheet has that part.
      const form = sheet.kind === 'rename' || sheet.kind === 'cohost' || sheet.kind === 'settings';
      if (!form) assert.equal(parts['sheet.form'], null, `${at}: no form`);
      else if (parts['sheet.form'] !== null) assert.ok(/data-field="/.test(parts['sheet.form'].html), `${at}: the form holds its fields`);
      // The link of a one-time sheet is in that sheet and in no other part.
      for (const [name, part] of Object.entries(parts)) if (name !== 'sheet') assert.ok(!(part?.html ?? '').includes(TOKEN), `${at}: the link is in [${name}]`);
      if (sheet.kind !== 'new-link' && sheet.kind !== 'save-link') assert.ok(!all(parts).includes(TOKEN), `${at}: a link in a sheet that shows none`);
    }
  }
  assert.deepEqual([...kinds].sort(), ['cohost', 'lineup', 'move', 'new-link', 'place', 'pod-cube', 'rename', 'repair', 'reseat', 'revoke', 'save-link', 'seat', 'seat-move', 'settings', 'table']);
});

test('M2: the new sheets and tabs stay inert on poisoned snapshots, and a hostile form stays text', () => {
  let drawn = 0;
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    for (const hostile of [poison(snapshot), poisonNames(snapshot)]) {
      for (const sheet of m2SheetsFor(snapshot)) {
        const ui = { ...m2Ui(snapshot, sheet), note: POISON_MARK, form: { renameHandle: POISON_MARK, cohostLabel: POISON_MARK, setTitle: POISON_MARK, setMinutes: POISON_MARK }, formError: { field: sheet.kind === 'rename' ? 'renameHandle' : 'form', words: POISON_MARK }, lineup: [POISON_MARK], reseat: [POISON_MARK] };
        check(renderHost(modelOf(hostile, { ui, hostLink: `${ORIGIN}/${POISON_MARK}`, newLink: `${ORIGIN}/${POISON_MARK}` })), `${m.name} poisoned ${sheet.kind}`, true);
        drawn += 1;
      }
    }
  }
  assert.ok(drawn > 300, `${drawn} hostile sheets drawn`);
  // The lost screens, with everything a person can type turned hostile.
  for (const m of MOMENTS) {
    const form = { rescueCode: POISON_MARK, rescueLabel: POISON_MARK, takeCode: POISON_MARK };
    for (const field of ['rescueCode', 'key', 'form']) {
      check(renderHost(modelOf(poisonNames(m.views.stranger), { ui: { linkState: 'dead', rescue: true, form, formError: { field, words: POISON_MARK } } })), `${m.name} poisoned take-over ${field}`, true);
    }
  }
  check(renderHost(modelOf(null, { ui: { linkState: 'none', form: { takeCode: POISON_MARK }, formError: { field: 'takeCode', words: POISON_MARK } } })), 'poisoned no draft', true);
});

test('M2: the take-over form opens on a live draft only, and the key field never changes', () => {
  const keys = new Set<string>();
  for (const m of MOMENTS) {
    const snapshot = m.views.stranger;
    const live = snapshot.draft.status === 'live';
    for (const linkState of ['dead', 'none'] as const) {
      const shut = renderHost(modelOf(snapshot, { ui: { linkState } }));
      const open = renderHost(modelOf(snapshot, { ui: { linkState, rescue: true, form: { rescueCode: 'K7M2Q' } } }));
      const refused = renderHost(modelOf(snapshot, { ui: { linkState, rescue: true, form: { rescueCode: 'K7M2Q' }, formError: { field: 'key', words: 'That host key is not right.' } } }));
      const at = `${m.name} ${linkState}`;
      check(open, `${at} open`);
      check(refused, `${at} refused`);
      assert.equal(open['lost.rescue'] !== null, live, `${at}: the form`);
      assert.equal(open['lost.key'] !== null, live, `${at}: the key field`);
      assert.equal(shut['lost.key'], null, `${at}: no key field until the form opens`);
      if (!live) continue;
      keys.add(open['lost.key']?.html ?? '');
      keys.add(refused['lost.key']?.html ?? '');
      // A refusal is drawn in the form and never in the screen around it, so the typed key is never wiped.
      assert.equal(refused.main?.html, open.main?.html, `${at}: the screen around the form is one string`);
      assert.match(words(refused, 'lost.rescue'), /That host key is not right\./);
      assert.deepEqual(acts(open).filter((act) => act === HOST_ACT.rescue).length, 1, `${at}: one button sends it`);
    }
  }
  assert.equal(keys.size, 1, 'one string for the key field, whatever the draft and whatever was refused');
  const key = [...keys][0];
  assert.match(key, /type="password"/);
  assert.match(key, /data-host-key/);
  assert.match(key, /autocomplete="current-password"/);
});

test('M2: a part that holds a field does not change when only the snapshot changes', () => {
  const before = moment('two-hosts').views.host;
  const after = structuredClone(before);
  after.version += 3;
  after.now = new Date(Date.parse(after.now) + 60_000).toISOString();
  after.players = after.players.slice(0, 3);
  const form = { renameHandle: 'Junip', cohostLabel: 'Door', setTitle: 'A new title', setMinutes: '4' };
  for (const sheet of [{ kind: 'rename', playerId: before.players[0].id }, { kind: 'cohost' }, { kind: 'settings' }] as HostSheet[]) {
    const draw = (snapshot: Snapshot) => renderHost(modelOf(snapshot, { ui: { tab: 'more', sheet, form } }));
    const a = draw(before);
    const b = draw(after);
    assert.ok(a['sheet.form'] !== null, `${sheet.kind}: the form draws`);
    assert.equal(b['sheet.form']?.html, a['sheet.form'].html, `${sheet.kind}: the form is one string across a poll`);
    for (const value of Object.values(form)) if (a['sheet.form'].html.includes(`value="${value}"`)) return;
  }
  assert.fail('no form showed what was typed');
});

test('M2: the More tab holds the links, the settings and the activity list, and a flagged report is on the Now card', () => {
  const two = moment('two-hosts').views.host;
  const more = renderHost(modelOf(two, { ui: { tab: 'more' } }));
  check(more, 'two-hosts more');
  for (const act of [HOST_ACT.cohostOpen, HOST_ACT.revoke, HOST_ACT.settingsOpen, HOST_ACT.closeLater, HOST_ACT.deleteDraft]) assert.ok(acts(more, 'main').includes(act), `the More tab offers ${act}`);
  assert.match(words(more), /Okafor at the door/);
  assert.match(words(more), /Spare tablet/);
  // A co-host is not offered what only the main host may do.
  const co = structuredClone(two);
  assert.ok(co.host);
  co.host.role = 'cohost';
  const coMore = renderHost(modelOf(co, { ui: { tab: 'more' } }));
  for (const act of [HOST_ACT.revoke, HOST_ACT.deleteDraft, HOST_ACT.close]) assert.ok(!acts(coMore).includes(act), `a co-host is not offered ${act}`);
  const flagged = moment('flagged').views.host;
  const now = renderHost(modelOf(flagged));
  check(now, 'flagged now');
  assert.match(words(now, 'side'), /Check this report/);
  assert.ok(acts(now, 'side').includes(HOST_ACT.flagOk));
  const hidden = attention(flagged, namesOf(flagged), Date.parse(flagged.now), []).filter((item) => item.kind === 'flag').map((item) => item.key);
  assert.equal(hidden.length, 1);
  assert.ok(!/Check this report/.test(words(renderHost(modelOf(flagged, { ui: { hidden } })), 'side')), '"Looks right" hides it');
  // The edited plan shows its checks and a way into every seat.
  const plan = renderHost(modelOf(moment('plan-edited').views.host, { ui: { tab: 'seats' } }));
  check(plan, 'plan-edited seats');
  for (const act of [HOST_ACT.seatOpen, HOST_ACT.tableOpen, HOST_ACT.stage, HOST_ACT.fire, HOST_ACT.unstage, HOST_ACT.tableAdd]) assert.ok(acts(plan, 'seats.plan').includes(act), `the plan offers ${act}`);
  assert.match(words(plan, 'seats.plan'), /No seat yet/);
});

// ---------- M3: the print view, and the big screen link ----------

test('M3: the print view takes the main area on every moment, for every sheet, and reads only the public view', () => {
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    if (snapshot.host === null || snapshot.host === undefined) continue;
    for (const sheet of PRINT_SHEETS) {
      const parts = renderHost(modelOf(snapshot, { ui: { tab: 'more', print: { sheet, round: null } } }));
      check(parts, `${m.name} print ${sheet}`);
      const main = parts.main?.html ?? '';
      assert.ok(main.includes('class="dr-h-view dr-stack dr-print-view"'), `${m.name}: the print view is drawn (${sheet})`);
      assert.ok(acts(parts, 'main').includes(HOST_ACT.printNow) && acts(parts, 'main').includes(HOST_ACT.printBack) && acts(parts, 'main').includes(HOST_ACT.printPick), `${m.name}: Print, Back and the sheet picker`);
      assert.ok(parts.nav !== null, `${m.name}: the tabs stay, so one tap leaves the print view`);
      // The same snapshot with everything private taken off draws the same paper: nothing of `host` or `me` is read.
      const door = snapshot.host.door;
      const bare = printView({
        view: { ...snapshot, host: null, me: null } as Snapshot,
        version: snapshot.version,
        door: snapshot.draft.status === 'live' && door.key !== null && door.code !== null ? { key: door.key, code: door.code } : null,
        origin: ORIGIN,
        nowMs: Date.parse(snapshot.now),
        pick: { sheet, round: null },
      });
      assert.equal(main, bare.html, `${m.name}: paper is drawn from the public view alone (${sheet})`);
      // The door key is never text, and the code is text on the door sign only.
      if (door.key !== null) assert.ok(!main.includes(door.key), `${m.name}: the door key is not written on ${sheet}`);
      if (door.code !== null && sheet !== 'door') assert.ok(!plain(parts.main ?? { html: '' }).includes(door.code), `${m.name}: the door code is on the door sign only (${sheet})`);
    }
  }
  // Without the host part there is no print view at all.
  const lost = renderHost(modelOf(moment('seated').views.stranger, { ui: { print: { sheet: 'seats', round: null } } }));
  assert.ok(!(lost.main?.html ?? '').includes('dr-print'));
});

test('M3: a poisoned snapshot prints as text', () => {
  for (const name of ['seated', 'round-1-open', 'three-pods-done']) {
    for (const sheet of PRINT_SHEETS) check(renderHost(modelOf(poisonNames(moment(name).views.host), { ui: { print: { sheet, round: null } } })), `${name} poisoned print ${sheet}`, true);
  }
});

test('M3: the Door tab and the More tab hold the room rows, and the screen link is never drawn', () => {
  const live = moment('round-1-open').views.host;
  const door = live.host?.door;
  assert.ok(door !== undefined && door.key !== null && door.code !== null);
  const doorTab = renderHost(modelOf(live, { ui: { tab: 'door' } }));
  assert.ok(acts(doorTab, 'door.qr').includes(HOST_ACT.screenLink));
  assert.match(doorTab['door.qr']?.html ?? '', new RegExp(`data-act="${HOST_ACT.print}"[^>]*data-value="door"|data-value="door"[^>]*data-act="${HOST_ACT.print}"`));
  const more = renderHost(modelOf(live, { ui: { tab: 'more' } }));
  assert.ok(acts(more, 'main').includes(HOST_ACT.screenLink) && acts(more, 'main').includes(HOST_ACT.print));
  // A closed draft still prints its record, and has no screen link to send.
  const closed = renderHost(modelOf(moment('closed').views.host, { ui: { tab: 'more' } }));
  assert.ok(acts(closed, 'main').includes(HOST_ACT.print) && !acts(closed).includes(HOST_ACT.screenLink));
  const closedDoor = renderHost(modelOf(moment('closed').views.host, { ui: { tab: 'door' } }));
  assert.ok(!acts(closedDoor).includes(HOST_ACT.screenLink) && !acts(closedDoor).includes(HOST_ACT.print));
  // The Door tab works the door out as the sheet does: a live draft whose door has no key offers no link and no sign.
  const noKey = { ...live, host: live.host === null ? null : { ...live.host, door: { ...live.host.door, key: null } } };
  const bare = renderHost(modelOf(noKey, { ui: { tab: 'door' } }));
  assert.ok(!acts(bare).includes(HOST_ACT.screenLink) && !acts(bare).includes(HOST_ACT.print));

  // The sheet: Copy and Share build the link at the tap. No paint holds the screen link, on any tab.
  const whole = screenLink(ORIGIN, live.draft.slug, door.key, door.code);
  for (const tab of TABS) {
    const parts = renderHost(modelOf(live, { ui: { tab, sheet: { kind: 'screen-link' }, note: 'Copied.' } }));
    check(parts, `screen-link sheet on ${tab}`);
    assert.ok(parts.sheet !== null && /<h3\b/.test(parts.sheet.html));
    assert.ok(acts(parts, 'sheet').includes(HOST_ACT.screenCopy) && acts(parts, 'sheet').includes(HOST_ACT.screenShare) && acts(parts, 'sheet').includes(HOST_ACT.closeSheet));
    assert.ok(!parts.sheet.html.includes(door.key) && !plain(parts.sheet).includes(door.code), 'no key and no code in the sheet');
    assert.ok(!all(parts).includes(whole) && !all(parts).includes(`c=${door.code}`), `${tab}: the screen link is in no paint`);
    assert.match(parts.sheet.html, new RegExp(`<a class="button button--ghost" href="/cube-commonwealth/drafts/screen/#d=${live.draft.slug}" target="_blank" rel="noopener">`));
    assert.equal((parts.sheet.html.match(/Copied\./g) ?? []).length, 1, 'the note is said once');
  }
  // On a closed draft the sheet says there is no link and offers no Copy.
  const none = renderHost(modelOf(moment('closed').views.host, { ui: { sheet: { kind: 'screen-link' } } }));
  assert.ok(none.sheet !== null && !acts(none, 'sheet').includes(HOST_ACT.screenCopy));
});
