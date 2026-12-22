// Every player view of the Cube drafts pages, drawn from every recorded moment and viewer, on every tab and with
// every sheet. The markup is read back: known tags only, no `style` and no `on...` attribute, every button, link and
// field named, every nested part with its holder. Poisoned snapshots come out inert. A host snapshot fed to the
// player render shows nothing a player would not see. Parts that hold a field do not change when only the snapshot
// changes. The dispute card is checked for the storer, the disputer, a host-stored result and an earlier round.
// Spec: docs/drafts/PAGES.md sections 3, 11.1, 12.1 and 14.
// Run: node --test tests/drafts/client/render-player.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLAYER_ACT, SCORE_KEYS } from '../../../src/lib/drafts/client/acts.ts';
import { moment, MOMENTS, poison, POISON_MARK, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import type { PublicCube } from '../../../src/lib/cube-library.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Pending, PlayerModel, PlayerPhase, PlayerSheet, PlayerUi, Trouble } from '../../../src/lib/drafts/client/model.ts';
import { PLAYER_LABEL, renderPlayer, scoreLine } from '../../../src/lib/drafts/client/render-player.ts';
import type { Parts } from '../../../src/lib/drafts/client/render-player.ts';
import { POD_LABEL } from '../../../src/lib/drafts/client/render-pod.ts';
import { mySeat, namesOf, playerPhase } from '../../../src/lib/drafts/client/select.ts';
import type { Door } from '../../../src/lib/drafts/client/store.ts';
import { DRAFT_MESSAGES } from '../../../src/lib/drafts/shared.ts';
import type { Snapshot } from '../../../src/lib/drafts/shared.ts';
import { reasonText } from '../../../src/lib/drafts/words.ts';

const L = PLAYER_LABEL;
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const TABS = ['now', 'pod', 'standings', 'cubes'] as const;
const OUTER = ['top', 'banner', 'main', 'status', 'tabs', 'sheet'];
const NESTED = ['home.code', 'home.paste', 'home.mine', 'home.install', 'join.head', 'join.form', 'now.clock', 'me.rename'];
const ACTS = new Set<string>(Object.values(PLAYER_ACT));
const TAGS = new Set([
  'svg', 'defs', 'radialGradient', 'stop', 'circle', 'line', 'text', 'g', 'polygon', 'path', 'rect',
  'div', 'span', 'p', 'ol', 'ul', 'li', 'button', 'table', 'caption', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary', 'dl', 'dt', 'dd',
  'time', 'article', 'section', 'aside', 'h2', 'h3', 'h4', 'img', 'a', 'strong', 'label', 'input',
]);

function ui(over: Partial<PlayerUi> = {}): PlayerUi {
  return {
    tab: 'now',
    podId: null,
    eventStandings: false,
    sheet: null,
    code: '',
    handle: '',
    pasted: '',
    watching: false,
    ballot: null,
    score: { more: false, won: 2, lost: 0, drawn: 0 },
    fieldError: null,
    note: null,
    clockChangedAt: null,
    wake: false,
    ...over,
  };
}

type Over = Partial<Omit<PlayerModel, 'ui' | 'phase' | 'snapshot'>> & { ui?: Partial<PlayerUi>; door?: Door | null; trouble?: Trouble | null; phase?: PlayerPhase; slug?: string | null };

function modelOf(snapshot: Snapshot | null, over: Over = {}): PlayerModel {
  const state = ui(over.ui);
  const slug = over.slug === undefined ? 'K7M2QX9BTW' : over.slug;
  const phase = over.phase ?? playerPhase({ slug, snapshot, trouble: over.trouble ?? null, door: over.door ?? null, watching: state.watching });
  const nowMs = snapshot === null ? 1_800_000_000_000 : Date.parse(snapshot.now) || 1_800_000_000_000;
  return {
    phase,
    snapshot,
    ui: state,
    net: over.net ?? { conn: 'ok', lastGoodAt: nowMs - 3000 },
    pending: over.pending ?? [],
    offsetMs: over.offsetMs ?? 0,
    nowMs: over.nowMs ?? nowMs,
    savedName: over.savedName ?? null,
    mine: over.mine ?? [],
    hostHere: over.hostHere ?? false,
    standalone: over.standalone ?? false,
    library: over.library ?? null,
    ...(over.saveData === undefined ? {} : { saveData: over.saveData }),
    ...(over.origin === undefined ? {} : { origin: over.origin }),
  };
}

const all = (parts: Parts): string =>
  Object.values(parts)
    .map((part) => part?.html ?? '')
    .join('\n');
const words = (parts: Parts, name = 'main'): string => (parts[name] === null || parts[name] === undefined ? '' : plain(parts[name]));

/** Reads every part back and holds it to the rules of the page. `hostile` skips the house-style text rules. */
function check(parts: Parts, where: string, hostile = false): void {
  assert.deepEqual(Object.keys(parts).sort(), [...OUTER, ...NESTED].sort(), `${where}: the same part names every time`);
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
    }
    const left = text.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '');
    assert.ok(!/[<>]/.test(left), `${at}: a stray angle bracket`);
    for (const button of text.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
      assert.ok(/\saria-label="[^"]+"/.test(button[1]) || button[2].replace(/<[^>]*>/g, '').trim() !== '', `${at}: a button with no name`);
      assert.ok(/\stype="button"/.test(button[1]), `${at}: a button with no type`);
      const act = /\sdata-act="([^"]*)"/.exec(button[1]);
      assert.ok(act !== null && ACTS.has(act[1]), `${at}: a button with no known act (${act?.[1] ?? 'none'})`);
    }
    for (const link of text.matchAll(/<a\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/a>/g)) {
      assert.ok(/\shref="[^"]+"/.test(link[1]) && link[2].replace(/<[^>]*>/g, '').trim() !== '', `${at}: a link with no address or no words`);
      assert.ok(!/\shref="[^"]*\?/.test(link[1]) || /target="_blank"/.test(link[1]), `${at}: a query string in a page link`);
    }
    for (const input of text.matchAll(/<input\b((?:"[^"]*"|[^">])*)>/g)) {
      const id = /\sid="([^"]+)"/.exec(input[1]);
      assert.ok(id !== null && text.includes(`<label class="dr-label" for="${id[1]}">`), `${at}: a field with no label`);
      assert.ok(/\sdata-field="(code|handle|pasted|newName)"/.test(input[1]), `${at}: a field the controller does not know`);
      // M2: the new name is typed in its own nested part, so a poll never wipes it.
      if (/\sdata-field="newName"/.test(input[1])) assert.equal(name, 'me.rename', `${at}: the new name field outside its own part`);
      for (const describes of /\saria-describedby="([^"]+)"/.exec(input[1])?.[1].split(' ') ?? []) assert.ok(text.includes(`id="${describes}"`), `${at}: ${describes} is not on the page`);
    }
    for (const image of text.matchAll(/<img\b((?:"[^"]*"|[^">])*)>/g)) assert.ok(/\salt=""/.test(image[1]), `${at}: a picture with no alt`);
    if (!hostile) {
      const said = plain(part);
      assert.ok(!DASH.test(said), `${at}: a dash in the text`);
      assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(said), `${at}: a lowercase Cube word: ${/.{0,30}\bcubes?\b.{0,30}/.exec(said)?.[0]}`);
      assert.ok(!/\b(flight|ballot|stage[ds]?)\b/i.test(said.replace(/You sent no ballot[^.]*\./g, '')), `${at}: a code word on the page: ${/.{0,30}\b(flight|ballot|stage[ds]?)\b.{0,30}/i.exec(said)?.[0]}`);
      assert.ok(!/\bthe host\b/i.test(said.replace(/The host (gave|featured|placed|moved|seated)[^.]*\./g, '')), `${at}: "the host" in the text`);
    }
  }
  // Every holder in an outer part has its nested part beside it, and the other way round.
  const holders = new Set([...all(parts).matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]));
  for (const name of NESTED) {
    if (parts[name] !== null) assert.ok(holders.has(name), `${where}: nested part ${name} has no holder`);
    else if (holders.has(name)) assert.ok(name === 'home.mine' || name === 'home.install', `${where}: holder ${name} is left empty`);
  }
  for (const name of holders) assert.ok(NESTED.includes(name), `${where}: holder ${name} is not a part the render returns`);
  assert.ok(!/data-part=/.test(NESTED.map((name) => parts[name]?.html ?? '').join('')), `${where}: a nested part holds another`);
}

type View = { where: string; snapshot: Snapshot; over: Over };

/** Every recorded moment as each viewer reads it: a stranger at the door, joining and watching, the player, the contested phone, and the host's own phone. */
function everyView(): View[] {
  const out: View[] = [];
  for (const m of MOMENTS) {
    out.push({ where: `${m.name} stranger`, snapshot: m.views.stranger, over: {} });
    out.push({ where: `${m.name} stranger with a door`, snapshot: m.views.stranger, over: { door: { code: 'K7M2Q' } } });
    out.push({ where: `${m.name} stranger watching`, snapshot: m.views.stranger, over: { ui: { watching: true } } });
    out.push({ where: `${m.name} player`, snapshot: m.views.player, over: {} });
    if (m.views.contested !== null) out.push({ where: `${m.name} contested`, snapshot: m.views.contested, over: {} });
    out.push({ where: `${m.name} host snapshot`, snapshot: m.views.host, over: { hostHere: true } });
  }
  return out;
}

const marker: Readonly<Record<PlayerPhase['kind'], RegExp>> = {
  home: /Join a draft/,
  opening: /Finding the draft/,
  trouble: /./,
  join: /./,
  door: /door|Type the door code/i,
  watch: /You are watching/,
  rank: /You're in, /,
  'wait-seat': /fit you in|seat you soon/,
  seat: /Pod \d/,
  round: /Round \d of \d|You dropped/,
  between: /Round \d is done/,
  done: /You finished \d+(st|nd|rd|th) of \d+|This pod is finished/,
  record: /./,
};

test('every recorded moment and viewer draws on every tab, and each phase shows its own screen', () => {
  const seen = new Set<string>();
  for (const view of everyView()) {
    for (const tab of TABS) {
      const model = modelOf(view.snapshot, { ...view.over, ui: { ...view.over.ui, tab } });
      const parts = renderPlayer(model);
      check(parts, `${view.where} ${tab}`);
      seen.add(model.phase.kind);
      const tabsShown = [...(parts.tabs?.html ?? '').matchAll(/data-value="([^"]+)"/g)].map((m) => m[1]);
      if (['home', 'opening', 'trouble', 'join', 'door'].includes(model.phase.kind)) assert.deepEqual(tabsShown, [], `${view.where}: no tab bar on ${model.phase.kind}`);
      else if (model.phase.kind === 'record') assert.deepEqual(tabsShown, ['pod', 'standings', 'cubes'], `${view.where}: the record has no Now tab`);
      else assert.deepEqual(tabsShown, [...TABS]);
      if (tabsShown.length > 0) assert.equal((parts.tabs?.html.match(/aria-current="page"/g) ?? []).length, 1, `${view.where}: one tab is the open one`);
      if (tab === 'now' && model.phase.kind !== 'record') assert.match(words(parts) + words(parts, 'join.head') + words(parts, 'join.form'), marker[model.phase.kind], `${view.where}: the ${model.phase.kind} screen`);
      assert.ok(parts.top !== null && parts.top.html.startsWith('<h2 class="dr-title">'), `${view.where}: the draft title is the h2`);
      assert.ok(words(parts, 'top').includes(view.snapshot.draft.title));
      assert.ok(!/href="[^"]*lineup\/"/.test(parts.top.html), 'no home link in top');
    }
  }
  for (const kind of ['join', 'door', 'watch', 'rank', 'wait-seat', 'seat', 'round', 'between', 'done', 'record']) assert.ok(seen.has(kind), `a fixture reaches ${kind}`);
});

test('poisoned snapshots come out inert, whatever branch the page takes', () => {
  let drawn = 0;
  const sheets: (PlayerSheet | null)[] = [null, { kind: 'me' }, { kind: 'pick-name' }, { kind: 'confirm-score', key: 'g:2:1' }, { kind: 'pad' }, { kind: 'other-player', wanted: POISON_MARK, wantedId: POISON_MARK }];
  for (const view of everyView()) {
    const real = modelOf(view.snapshot, view.over);
    for (const hostile of [poison(view.snapshot), poisonNames(view.snapshot)]) {
      for (const tab of TABS) {
        for (const sheet of sheets) {
          const over: Over = {
            ...view.over,
            ui: { ...view.over.ui, tab, sheet, code: POISON_MARK, handle: POISON_MARK, pasted: POISON_MARK, note: POISON_MARK, fieldError: POISON_MARK },
            savedName: 'Juniper',
            mine: [{ slug: POISON_MARK, title: POISON_MARK, handle: POISON_MARK, host: true, status: 'live', seenAt: 1 }],
            pending: [{ id: POISON_MARK, kind: 'report', label: POISON_MARK, state: 'held', bornAt: 0, retryAt: null, ask: true }],
          };
          // Once with the phase the real snapshot gives, once with the phase the poisoned one gives.
          check(renderPlayer(modelOf(hostile, { ...over, phase: real.phase })), `${view.where} ${tab} poisoned`, true);
          check(renderPlayer(modelOf(hostile, over)), `${view.where} ${tab} poisoned, own phase`, true);
          drawn += 2;
        }
      }
    }
  }
  check(renderPlayer(modelOf(null, { slug: null, ui: { code: POISON_MARK, pasted: POISON_MARK, note: POISON_MARK, fieldError: POISON_MARK }, mine: [{ slug: POISON_MARK, title: POISON_MARK, handle: POISON_MARK, host: false, status: 'closed', seenAt: 2 }] })), 'home poisoned', true);
  check(renderPlayer(modelOf(null, { door: { code: 'K7M2Q' }, savedName: POISON_MARK, ui: { handle: POISON_MARK, sheet: { kind: 'clash', playerId: POISON_MARK, handle: POISON_MARK } } })), 'join poisoned', true);
  assert.ok(drawn > 1000);
});

test('a host snapshot fed to the player render shows nothing a player would not see', () => {
  let withHost = 0;
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    if (snapshot.host === null) continue;
    withHost += 1;
    for (const tab of TABS) {
      for (const watching of [false, true]) {
        const withPart = renderPlayer(modelOf(snapshot, { ui: { tab, watching, sheet: { kind: 'me' } } }));
        const without = renderPlayer(modelOf({ ...snapshot, host: null }, { ui: { tab, watching, sheet: { kind: 'me' } } }));
        assert.deepEqual(
          Object.fromEntries(Object.entries(withPart).map(([name, part]) => [name, part?.html ?? null])),
          Object.fromEntries(Object.entries(without).map(([name, part]) => [name, part?.html ?? null])),
          `${m.name} ${tab}: the host part changes nothing`,
        );
        const text = all(withPart);
        if (snapshot.me === null) {
          assert.ok(!text.includes('dr-pod-rank') && !text.includes('dr-p-why'), `${m.name}: no ranking and no seat reason without a player`);
        }
        const door = snapshot.host.door;
        if (door.key !== null) assert.ok(!text.includes(door.key), `${m.name}: the door key is not on the player page`);
        if (door.code !== null) assert.ok(!text.includes(door.code), `${m.name}: the door code is not on the player page`);
      }
    }
  }
  assert.ok(withHost > 15);
});

test('a stranger, a contested phone and a closed draft never see a ranking or a seat reason', () => {
  for (const m of MOMENTS) {
    for (const [who, snapshot] of [['stranger', m.views.stranger], ['contested', m.views.contested]] as const) {
      if (snapshot === null) continue;
      for (const tab of TABS) {
        for (const watching of [false, true]) {
          const parts = renderPlayer(modelOf(snapshot, { ui: { tab, watching, ballot: { flightId: '1', ranking: ['1'], avoid: [], dirty: true, savedAt: null } } }));
          const text = all(parts);
          assert.ok(!text.includes('dr-pod-rank') && !text.includes('dr-p-why'), `${m.name} ${who} ${tab}: private parts stay hidden`);
          assert.ok(!words(parts).includes(L.why));
        }
      }
    }
    if (m.views.player.draft.status !== 'live') {
      for (const tab of TABS) assert.ok(!all(renderPlayer(modelOf(m.views.player, { ui: { tab } }))).includes('dr-p-why'), `${m.name}: no seat reason once closed`);
    }
  }
  const contested = moment('contested').views.contested as Snapshot;
  const parts = renderPlayer(modelOf(contested));
  assert.ok(words(parts, 'banner').includes(L.contested));
  assert.ok(words(parts).includes(L.needsConfirming) && words(parts).includes(L.showHost));
  assert.ok(parts.main?.html.includes(`data-act="${PLAYER_ACT.release}"`), '"Not you?" stays');
  const sheet = renderPlayer(modelOf(moment('contested-round').views.contested as Snapshot, { ui: { sheet: { kind: 'me' } } })).sheet?.html ?? '';
  assert.ok(!sheet.includes(`data-act="${PLAYER_ACT.drop}"`) && sheet.includes(`data-act="${PLAYER_ACT.release}"`), 'a contested phone cannot drop but can let go');
  const first = renderPlayer(modelOf(moment('contested').views.player, { ui: { sheet: { kind: 'me' } } }));
  assert.ok(words(first, 'sheet').includes('This name is also open on 1 other device. Not you? Tell a host.'));
});

test('parts that hold a field do not change when only the snapshot changes', () => {
  const snapshots = MOMENTS.map((m) => m.views.stranger);
  const typed = { code: 'k7m', handle: 'Junip', pasted: 'https://example.com/x' };
  const fields = (parts: Parts): string[] => Object.entries(parts).filter(([, part]) => part !== null && /data-field=/.test(part.html)).map(([name]) => name);

  const joinNull = renderPlayer(modelOf(null, { door: { code: 'K7M2Q' }, ui: typed, savedName: 'Juniper' }));
  assert.deepEqual(fields(joinNull), ['join.form']);
  assert.ok(joinNull.main !== null && !/data-field=/.test(joinNull.main.html));
  let joins = 0;
  let doors = 0;
  let watches = 0;
  const doorCode = new Set<string>();
  for (const snapshot of snapshots) {
    const join = renderPlayer(modelOf(snapshot, { door: { code: 'K7M2Q' }, ui: typed, savedName: 'Juniper' }));
    if (join['join.form'] !== null) {
      joins += 1;
      assert.equal(join['join.form'].html, joinNull['join.form']?.html, 'join.form is the same with and without the snapshot');
      assert.equal(join.main?.html, joinNull.main?.html, 'the join card itself holds only holders');
      assert.notEqual(join['join.head']?.html, joinNull['join.head']?.html, 'join.head is the polled part');
      assert.deepEqual(fields(join), ['join.form']);
    }
    for (const watching of [false, true]) {
      const model = modelOf(snapshot, { ui: { ...typed, watching } });
      const parts = renderPlayer(model);
      if (watching && model.phase.kind === 'watch') {
        // The watch view has a button back in, and no field at all.
        assert.deepEqual(fields(parts), []);
        watches += 1;
        continue;
      }
      for (const name of fields(parts)) {
        assert.equal(name, 'home.code', 'the code box is the only field outside home and join');
        doorCode.add(parts[name]?.html ?? '');
        doors += 1;
      }
    }
  }
  assert.ok(joins > 10 && doors > 10 && watches > 10);
  assert.equal(doorCode.size, 1, 'the code box is one string across every snapshot');

  const home = renderPlayer(modelOf(null, { slug: null, ui: typed }));
  assert.deepEqual(fields(home).sort(), ['home.code', 'home.paste']);
  assert.ok(doorCode.has(home['home.code']?.html ?? ''), 'home and the door share the code box');
  const homeMine = renderPlayer(modelOf(null, { slug: null, ui: typed, mine: [{ slug: 'K7M2QX9BTW', title: 'Friday Cube night', handle: 'Juniper', host: false, status: 'live', seenAt: 5 }] }));
  assert.equal(homeMine['home.code']?.html, home['home.code']?.html);
  assert.equal(homeMine['home.paste']?.html, home['home.paste']?.html);
  assert.equal(homeMine.main?.html, home.main?.html, 'the home view never changes with the list, so a mounted demo stays');
  assert.equal(renderPlayer(modelOf(null, { slug: null, ui: { code: 'zzz', pasted: 'q', note: 'x', fieldError: 'y' } })).main?.html, home.main?.html, 'nor with what is typed');
  // Typed text lives in the UI state, so a repaint keeps it.
  assert.ok(home['home.code']?.html.includes('value="k7m"') && home['home.paste']?.html.includes('value="https://example.com/x"') && joinNull['join.form']?.html.includes('value="Junip"'));
});

test('home: the code box, My drafts, the demo, the paste box and the hosting link', () => {
  const parts = renderPlayer(modelOf(null, { slug: null, mine: [
    { slug: 'K7M2QX9BTW', title: 'Friday Cube night', handle: 'Juniper', host: true, status: 'live', seenAt: 5 },
    { slug: 'B7M2QX9BTW', title: 'Last week', handle: null, host: false, status: 'frozen', seenAt: 9 },
  ] }));
  check(parts, 'home');
  assert.equal(parts.top, null);
  assert.equal(parts.tabs, null);
  const code = parts['home.code']?.html ?? '';
  for (const attr of ['autocapitalize="characters"', 'autocomplete="off"', 'autocorrect="off"', 'spellcheck="false"', 'enterkeyhint="go"', 'data-field="code"']) assert.ok(code.includes(attr), attr);
  assert.ok(code.includes(`data-act="${PLAYER_ACT.go}"`));
  const main = parts.main?.html ?? '';
  assert.ok(main.includes(`data-act="${PLAYER_ACT.tryDemo}"`) && main.includes('data-demo') && main.includes('href="/cube-commonwealth/lineup/new/"'));
  assert.ok(/<details class="dr-p-paste">/.test(main), 'the paste box is shut in a browser tab');
  assert.ok(/<details class="dr-p-paste" open>/.test(renderPlayer(modelOf(null, { slug: null, standalone: true })).main?.html ?? ''), 'and open in the installed app');
  const mine = words(parts, 'home.mine');
  assert.ok(mine.includes('Continue') && mine.includes('Friday Cube night') && mine.includes('You are in as Juniper.') && mine.includes('Last week') && mine.includes(L.finalChip));
  assert.ok(parts['home.mine']?.html.includes(`data-act="${PLAYER_ACT.openDraft}" data-id="K7M2QX9BTW"`) && parts['home.mine']?.html.includes(`data-act="${PLAYER_ACT.forgetDraft}" data-id="B7M2QX9BTW"`));
  assert.equal(renderPlayer(modelOf(null, { slug: null }))['home.mine'], null);
  const bad = renderPlayer(modelOf(null, { slug: null, ui: { code: 'HELLO' } }));
  assert.ok(words(bad, 'home.code').includes(L.codeRule) && bad['home.code']?.html.includes('aria-invalid="true"'), 'a code that does not clean shows the rule');
  assert.ok(!words(renderPlayer(modelOf(null, { slug: null, ui: { code: 'k7m2q' } })), 'home.code').includes(L.codeRule));
});

test('join: the form shows before the snapshot, with the saved name one tap away', () => {
  const before = renderPlayer(modelOf(null, { door: { key: 'x' } as Door }));
  check(before, 'join before the snapshot');
  assert.ok(words(before, 'join.head').includes(L.joinFinding));
  const form = before['join.form']?.html ?? '';
  for (const attr of ['autocomplete="nickname"', 'autocapitalize="words"', 'autocorrect="off"', 'spellcheck="false"', 'enterkeyhint="go"', 'maxlength="24"', 'data-field="handle"']) assert.ok(form.includes(attr), attr);
  assert.ok(words(before, 'join.form').includes(L.nameHint));
  assert.ok(form.includes(`data-act="${PLAYER_ACT.join}"`) && form.includes(`data-act="${PLAYER_ACT.pickName}"`) && !form.includes(`data-act="${PLAYER_ACT.joinSaved}"`));
  const lobby = moment('lobby').views.stranger;
  const after = renderPlayer(modelOf(lobby, { door: { code: 'K7M2Q' }, savedName: 'Juniper' }));
  check(after, 'join with a saved name');
  assert.ok(words(after, 'join.head').includes(lobby.draft.title) && words(after, 'join.head').includes('3 players in'));
  assert.match(after['join.form']?.html ?? '', new RegExp(`<button type="button" class="button" data-act="${PLAYER_ACT.joinSaved}">Join as Juniper</button>`), 'the saved name is the main button');
  const bad = renderPlayer(modelOf(lobby, { door: { code: 'K7M2Q' }, ui: { handle: '<<' } }));
  assert.ok(words(bad, 'join.form').includes(DRAFT_MESSAGES.name) && bad['join.form']?.html.includes('aria-describedby="dr-p-name-hint dr-p-name-error"'), 'the name rule comes from the shared message');
  assert.ok(!words(renderPlayer(modelOf(lobby, { door: { code: 'K7M2Q' }, ui: { handle: 'J' } })), 'join.form').includes(DRAFT_MESSAGES.name), 'one letter is not an error yet');
  const busy = renderPlayer(modelOf(lobby, { door: { code: 'K7M2Q' }, ui: { handle: 'Juniper' }, pending: [pending('join', 'sending')] }));
  assert.match(busy['join.form']?.html ?? '', /data-act="join" data-working disabled/, 'the pressed button keeps its spinner');
  const late = renderPlayer(modelOf(moment('seated').views.stranger, { door: { code: 'K7M2Q' } }));
  assert.ok(words(late, 'join.head').includes(L.seatsOut));
  const sheet = renderPlayer(modelOf(lobby, { door: { code: 'K7M2Q' }, ui: { sheet: { kind: 'pick-name' } } }));
  assert.equal((sheet.sheet?.html.match(new RegExp(`data-act="${PLAYER_ACT.thatsMe}"`, 'g')) ?? []).length, lobby.players.length);
});

function pending(kind: string, state: Pending['state'], id = 'w1'): Pending {
  return { id, kind, label: 'Your result', state, bornAt: 0, retryAt: null, ask: state === 'held' };
}

test('the door: a shut door shows the names, an open one the code box', () => {
  const lobby = moment('lobby').views.stranger;
  const open = renderPlayer(modelOf(lobby));
  assert.ok(open['home.code'] !== null && words(open).includes(L.doorHead) && open.main?.html.includes(`data-act="${PLAYER_ACT.watch}"`));
  const shut = renderPlayer(modelOf({ ...lobby, draft: { ...lobby.draft, doorOpen: false } }, { door: { code: 'K7M2Q' } }));
  check(shut, 'shut door');
  assert.ok(words(shut).includes(L.doorShut) && words(shut).includes(lobby.draft.title) && words(shut).includes(L.pickHead));
  assert.equal((shut.main?.html.match(new RegExp(`data-act="${PLAYER_ACT.thatsMe}"`, 'g')) ?? []).length, lobby.players.length);
  assert.equal(shut['home.code'], null);
  const watch = renderPlayer(modelOf(moment('seated').views.stranger, { ui: { watching: true } }));
  check(watch, 'watching an open door');
  assert.ok(words(watch).includes(L.watching) && words(watch, 'join.head').includes(L.seatsOut));
  // One clear way back in: a button, not a second code box. The door the phone holds does the rest.
  assert.equal(watch['home.code'], null);
  assert.match(watch.main?.html ?? '', new RegExp(`<button type="button" class="button" data-act="${PLAYER_ACT.watch}" data-value="off">${L.joinNow}</button>`));
  assert.ok(!(open.main?.html ?? '').includes('data-value="off"'), 'the door itself only offers to watch');
  const late = renderPlayer(modelOf(moment('seated').views.stranger));
  assert.ok(words(late, 'join.head').includes(L.seatsOut) && words(late, 'join.head').includes('8 players in'), 'the open door says a late join still works');
  // A watcher at a shut door has no code box, so the controller's note shows in the card itself.
  const seated = moment('seated').views.stranger;
  const shutWatch = renderPlayer(modelOf({ ...seated, draft: { ...seated.draft, doorOpen: false } }, { ui: { watching: true, note: 'A host took this phone off Juniper.' } }));
  check(shutWatch, 'watching a shut door');
  assert.ok(shutWatch['home.code'] === null && words(shutWatch).includes('A host took this phone off Juniper.') && words(shutWatch).includes(L.doorShut));
  assert.ok(shutWatch.main?.html.includes(`data-act="${PLAYER_ACT.watch}" data-value="off">${L.pickHead}<`), 'a watcher at a shut door can go back to the names');
  const closed = renderPlayer(modelOf(moment('closed').views.stranger, { ui: { watching: true } }));
  assert.ok(!all(closed).includes('data-value="off"'), 'a closed draft offers no way in');
});

test('the card around the code box never changes with polled data', () => {
  // A replaced input drops the phone keyboard. The code box is a nested part, so the part that holds it must not
  // change either when players join, seats go out or a round starts.
  for (const watching of [false, true]) {
    const mains = new Set<string>();
    const heads = new Set<string>();
    let open = 0;
    for (const m of MOMENTS) {
      const snapshot = m.views.stranger;
      if (snapshot.draft.status !== 'live' || !snapshot.draft.doorOpen) continue;
      for (const players of [snapshot.players, snapshot.players.slice(0, 1)]) {
        const parts = renderPlayer(modelOf({ ...snapshot, players }, { ui: { watching, code: 'k7m' } }));
        assert.equal(parts['home.code'] !== null, !watching, `${m.name}: the code box shows at the open door, and the watch view has a button`);
        // M2: the quiet link to the host page names the draft by its slug, which never changes for one draft.
        mains.add((parts.main?.html ?? '').split(snapshot.draft.slug).join('SLUG'));
        heads.add(parts['join.head']?.html ?? '');
        open += 1;
      }
    }
    assert.ok(open > 20);
    assert.equal(mains.size, 1, `${watching ? 'watch' : 'door'}: one string for the card, whatever the snapshot`);
    assert.ok(heads.size > 2, 'the polled words live in join.head');
    assert.ok(![...mains][0].includes('data-field='), 'the field itself is in its own part');
  }
});

test('home: a refused link is explained beside the paste box, a refused code beside the code box', () => {
  const pasted = renderPlayer(modelOf(null, { slug: null, ui: { pasted: 'https://example.com/x', fieldError: 'That link is not from this site.' } }));
  check(pasted, 'home paste error');
  assert.ok(words(pasted, 'home.paste').includes('That link is not from this site.') && pasted['home.paste']?.html.includes('aria-describedby="dr-p-paste-error"') && pasted['home.paste']?.html.includes('aria-invalid="true"'));
  assert.ok(!words(pasted, 'home.code').includes('That link is not from this site.') && !pasted['home.code']?.html.includes('aria-invalid'));
  const typed = renderPlayer(modelOf(null, { slug: null, ui: { code: 'K7M2Q', pasted: 'https://example.com/x', fieldError: 'No open draft has that code.' } }));
  check(typed, 'home code error');
  assert.ok(words(typed, 'home.code').includes('No open draft has that code.') && !words(typed, 'home.paste').includes('No open draft'));
  const door = renderPlayer(modelOf(moment('lobby').views.stranger, { ui: { pasted: 'x', fieldError: 'No open draft has that code.' } }));
  assert.ok(words(door, 'home.code').includes('No open draft has that code.'), 'outside home the code box is the only field');
});

test('a refusal sits under the field the controller names, whatever else is typed', () => {
  // Both boxes hold text. The old rule would put every line under the code box; the name decides now.
  const both = { code: 'K7M2Q', pasted: 'https://example.com/x' };
  const link = renderPlayer(modelOf(null, { slug: null, ui: { ...both, fieldError: 'That is not a draft link from this site.', fieldErrorAt: 'pasted' } }));
  check(link, 'named paste error');
  assert.ok(words(link, 'home.paste').includes('That is not a draft link from this site.') && link['home.paste']?.html.includes('aria-invalid="true"'));
  assert.ok(!words(link, 'home.code').includes('not a draft link') && !link['home.code']?.html.includes('aria-invalid'));
  const code = renderPlayer(modelOf(null, { slug: null, ui: { code: '', pasted: 'https://example.com/x', fieldError: 'No open draft has that code.', fieldErrorAt: 'code' } }));
  check(code, 'named code error');
  assert.ok(words(code, 'home.code').includes('No open draft has that code.') && !words(code, 'home.paste').includes('No open draft'));
  // A view without the named field still shows the line, under the field it has.
  const door = renderPlayer(modelOf(moment('lobby').views.stranger, { ui: { fieldError: 'That code is out of date.', fieldErrorAt: 'pasted' } }));
  assert.ok(words(door, 'home.code').includes('That code is out of date.'));
  const join = renderPlayer(modelOf(moment('lobby').views.stranger, { door: { code: 'K7M2Q' }, ui: { fieldError: 'Pick another name.', fieldErrorAt: 'handle' } }));
  check(join, 'named name error');
  assert.ok(words(join, 'join.form').includes('Pick another name.') && join['join.form']?.html.includes('aria-invalid="true"'));
  // With no error the name alone draws nothing.
  const none = renderPlayer(modelOf(null, { slug: null, ui: { fieldError: null, fieldErrorAt: 'pasted' } }));
  assert.ok(!all(none).includes('aria-invalid'));
});

test('not set up: the gallery link shows on any host but the site itself', () => {
  const link = 'href="/cube-commonwealth/lineup/gallery/"';
  const at = (origin: string | undefined, why: 'not-set-up' | 'gone' | 'unavailable' = 'not-set-up'): Parts => renderPlayer(modelOf(null, { trouble: why, origin }));
  for (const origin of ['http://localhost:4321', 'https://a-branch.example.pages.dev']) {
    check(at(origin), `not set up at ${origin}`);
    assert.ok(at(origin).main?.html.includes(link), `${origin} links the gallery`);
    assert.ok(words(at(origin)).includes(L.gallery));
  }
  for (const origin of ['https://theludarium.com', 'https://www.theludarium.com', undefined]) assert.ok(!at(origin).main?.html.includes(link), `${origin} shows no gallery link`);
  for (const why of ['gone', 'unavailable'] as const) assert.ok(!at('http://localhost:4321', why).main?.html.includes(link), `${why} never links the gallery`);
});

test('save-data: Cube pictures are skipped on every screen, and the words stay', () => {
  const entry: PublicCube = {
    id: 7,
    name: 'Lantern',
    listUrl: 'https://cubecobra.com/cube/list/lantern',
    owner: 'Fen',
    location: 'Indianapolis',
    description: null,
    note: null,
    style: 'Powered',
    cardCount: 540,
    updatedAt: null,
    lending: null,
    format: null,
    discord: null,
    imageUrl: 'https://assets.cubecobra.com/art/lantern.jpg',
    imageArtist: 'Wren Alder',
  };
  const library = new Map<string, PublicCube>([['7', entry]]);
  const withLibrary = (snapshot: Snapshot): Snapshot => ({ ...snapshot, cubes: snapshot.cubes.map((cube) => ({ ...cube, libraryId: '7' })) });
  // Nothing ranked yet, so every Cube sits in the "Not ranked" list with its picture.
  const linked = withLibrary(moment('lobby').views.player);
  for (const tab of ['now', 'cubes'] as const) {
    const full = renderPlayer(modelOf(linked, { library, ui: { tab } }));
    const lean = renderPlayer(modelOf(linked, { library, saveData: true, ui: { tab } }));
    check(lean, `save-data ${tab}`);
    assert.ok(all(full).includes('<img'), `${tab}: pictures show by default`);
    assert.ok(!all(lean).includes('<img') && !all(lean).includes('assets.cubecobra.com'), `${tab}: no picture is asked for`);
    assert.ok(all(lean).includes('dr-pod-tile'), `${tab}: the tiles stand in`);
    assert.ok(words(lean).includes('540 cards, Powered'), `${tab}: the Library words still show`);
  }
  const cubes = renderPlayer(modelOf(linked, { library, saveData: true, ui: { tab: 'cubes' } }));
  assert.ok(cubes.main?.html.includes('href="https://cubecobra.com/cube/list/lantern"') && !words(cubes).includes('Art by'), 'the list link stays and the art credit goes with the art');
  const seat = withLibrary(moment('seated').views.player);
  assert.ok(all(renderPlayer(modelOf(seat, { library }))).includes('<img'));
  assert.ok(!all(renderPlayer(modelOf(seat, { library, saveData: true }))).includes('<img'), 'the seat card skips its picture too');
});

test('trouble, opening and the connection banners', () => {
  for (const [why, text] of [['gone', L.gone], ['not-set-up', L.notSetUp], ['preview', L.preview], ['unavailable', L.unavailable]] as const) {
    const parts = renderPlayer(modelOf(null, { trouble: why }));
    check(parts, `trouble ${why}`);
    assert.ok(words(parts).includes(text));
    assert.equal(parts.tabs, null);
    assert.ok(words(parts, 'top') !== '', `trouble ${why}: the heading in the bar is never empty`);
    assert.equal(parts.main?.html.includes('href="/cube-commonwealth/lineup/"') ?? false, why !== 'unavailable', `trouble ${why}: a way home, but not while the page is still trying`);
  }
  assert.ok(renderPlayer(modelOf(null, { trouble: 'preview' })).main?.html.includes('href="/cube-commonwealth/lineup/gallery/"'));
  const opening = renderPlayer(modelOf(null));
  check(opening, 'opening');
  assert.ok(words(opening).includes(L.openingLine) && words(opening, 'top').includes(L.opening));
  const snapshot = moment('round-1-open').views.player;
  const lastGoodAt = new Date(2026, 11, 12, 21, 41, 7).getTime();
  assert.ok(words(renderPlayer(modelOf(snapshot, { net: { conn: 'reconnecting', lastGoodAt } })), 'banner').includes('Reconnecting. Last update 9:41:07 pm.'));
  assert.ok(words(renderPlayer(modelOf(snapshot, { net: { conn: 'resting', lastGoodAt } })), 'banner').includes(L.resting));
  assert.ok(words(renderPlayer(modelOf(snapshot, { net: { conn: 'offline', lastGoodAt } })), 'banner').includes(L.offline));
  assert.equal(renderPlayer(modelOf(snapshot)).banner, null);
  assert.ok(words(renderPlayer(modelOf(moment('closed').views.player)), 'banner').includes(L.closed));
  assert.ok(words(renderPlayer(modelOf(moment('frozen').views.player)), 'banner').includes('Final record'));
});

test('the frame: the You chip, the Host chip and the Practice chip', () => {
  const snapshot = moment('round-1-open').views.player;
  const top = renderPlayer(modelOf(snapshot, { hostHere: true })).top?.html ?? '';
  assert.ok(top.includes(`data-act="${PLAYER_ACT.me}"`) && plain({ html: top }).includes('You: Juniper'));
  assert.equal((top.match(/class="dr-p-tap"/g) ?? []).length, 2, 'both chips sit in a full-size tap target');
  assert.ok(top.includes(`href="/cube-commonwealth/lineup/host/#d=${snapshot.draft.slug}"`), 'the Host chip opens the host page in one tap');
  assert.ok(!(renderPlayer(modelOf(snapshot)).top?.html ?? '').includes('/host/'));
  assert.equal((renderPlayer(modelOf(moment('round-1-open').views.stranger, { ui: { watching: true } })).top?.html ?? '').includes(`data-act="${PLAYER_ACT.me}"`), false);
  const practice = renderPlayer(modelOf({ ...snapshot, draft: { ...snapshot.draft, practice: true } }));
  assert.ok(words(practice, 'top').includes(L.practice));
  const sheet = renderPlayer(modelOf(snapshot, { hostHere: true, ui: { sheet: { kind: 'me' } } })).sheet?.html ?? '';
  assert.ok(sheet.includes('/host/#d=') && sheet.includes(`data-act="${PLAYER_ACT.wake}"`) && sheet.includes('role="switch"') && sheet.includes(`data-act="${PLAYER_ACT.drop}"`) && sheet.includes(`data-act="${PLAYER_ACT.phoneHelp}"`));
});

test('rank: the top line, the editor from the right copy, and the status line', () => {
  const lobby = moment('rankings-in').views.player;
  const flight = lobby.flights[0];
  const parts = renderPlayer(modelOf(lobby));
  const text = words(parts);
  assert.ok(text.includes(`You're in, Juniper.`) && text.includes(`${lobby.players.length} players in, ${flight.ballots} have ranked. A host will seat everyone soon.`));
  assert.ok(text.includes(L.private) && parts.main?.html.includes('dr-pod-rank'));
  const stored = lobby.me?.entries[0].ballot?.ranking ?? [];
  assert.ok(stored.length > 0);
  const names = namesOf(lobby);
  const order = (html: string): string[] => [...html.matchAll(/data-act="rank-up" data-cube="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order(parts.main?.html ?? ''), stored, 'the stored ranking shows');
  const local = [...stored].reverse();
  const edited = renderPlayer(modelOf(lobby, { ui: { ballot: { flightId: flight.id, ranking: local, avoid: [], dirty: true, savedAt: null } } }));
  assert.deepEqual(order(edited.main?.html ?? ''), local, 'the local order wins while it is dirty');
  assert.equal(words(edited, 'status'), L.saving);
  assert.equal(words(renderPlayer(modelOf(lobby, { pending: [pending('ballot', 'waiting')] })), 'status'), L.notSaved);
  const savedAt = new Date(2026, 11, 12, 21, 41, 0).getTime();
  assert.equal(words(renderPlayer(modelOf(lobby, { ui: { ballot: { flightId: flight.id, ranking: stored, avoid: [], dirty: false, savedAt } } })), 'status'), 'Saved 9:41 pm');
  assert.equal(renderPlayer(modelOf(lobby)).status, null);
  assert.ok(names.cubes.size > 1);

  const byHost: Snapshot = { ...lobby, me: lobby.me === null ? null : { ...lobby.me, entries: lobby.me.entries.map((entry) => ({ ...entry, enteredBy: 'host' as const })) } };
  assert.ok(words(renderPlayer(modelOf(byHost))).includes(L.hostFilled));
  assert.ok(words(renderPlayer(modelOf(byHost, { ui: { ballot: { flightId: flight.id, ranking: local, avoid: [], dirty: true, savedAt: null } } }))).includes(L.hostAlso));
  assert.ok(words(renderPlayer(modelOf(moment('found-plan').views.player))).includes(L.staged));
  const one = words(renderPlayer(modelOf(moment('lobby-one-cube').views.player)));
  assert.ok(one.includes(POD_LABEL.oneCube) && !one.includes('have ranked') && !one.includes(L.private));
});

test('waiting for a seat, and the seat reveal with its reason', () => {
  const late = moment('latecomer').views.player;
  assert.ok(words(renderPlayer(modelOf(late))).includes(`${L.waitLate} ${L.waitFit}`));
  // The waiting card is not words alone: a quiet table with empty chairs sits above them, hidden from readers.
  const waiting = renderPlayer(modelOf(late));
  check(waiting, 'waiting for a seat');
  assert.match(waiting.main?.html ?? '', /<div class="dr-p-wait__art"><svg class="dr-pod-table dr-pod-table--card dr-pod-table--quiet"[^>]* aria-hidden="true"/);
  assert.ok(!waiting.main?.html.includes('dr-pod-chair__name'), 'nobody is named at the quiet table');
  const entered: Snapshot = { ...late, me: late.me === null ? null : { ...late.me, entries: [{ flightId: late.flights.find((flight) => flight.status === 'running')?.id ?? '1', hasBallot: false, ballot: null, enteredBy: null }] } };
  assert.ok(words(renderPlayer(modelOf(entered))).includes(`${L.waitSeat} ${L.waitFit}`));

  const seated = moment('seated').views.player;
  const parts = renderPlayer(modelOf(seated));
  check(parts, 'seat');
  const seat = mySeat(seated);
  assert.ok(seat !== null && seat.row !== null && seat.facts !== null);
  const names = namesOf(seated);
  const text = words(parts);
  assert.ok(text.includes(`Pod ${seat.pod.table}`) && text.includes(`Seat ${seat.seat}`) && text.includes(names.cubes.get(seat.pod.cubeId) ?? 'none'));
  assert.ok(text.includes(reasonText(seat.row, names, seat.facts).player), 'the player sentence of the reason');
  assert.ok(text.includes(L.why) && text.includes(L.whyPrivate));
  assert.ok(text.includes(`${names.players.get(seat.before ?? '')} is on one side of you and ${names.players.get(seat.after ?? '')} on the other.`));
  assert.ok(parts.main?.html.includes(`data-act="${PLAYER_ACT.tab}" data-value="pod"`) && parts.main.html.includes('dr-pod-table'));
  assert.ok(parts['now.clock'] !== null && words(parts, 'now.clock').includes(POD_LABEL.draft), 'the draft clock shows once a host starts it');
  const idle: Snapshot = { ...seated, pods: seated.pods.map((pod) => ({ ...pod, timer: { ...pod.timer, state: 'idle' as const, endsAt: null } })) };
  assert.equal(renderPlayer(modelOf(idle))['now.clock'], null);
});

test('the Now card during rounds: play, sent, sending, bye, dropped and between', () => {
  const open = moment('round-1-open').views.player;
  const parts = renderPlayer(modelOf(open));
  check(parts, 'round open');
  const main = parts.main?.html ?? '';
  const keys = [...main.matchAll(/data-act="score" data-value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(keys, ['g:2:0', 'g:2:1', 'g:1:2', 'g:0:2', 'g:1:1']);
  assert.match(words(parts), /Round 1 of 3 You play \w+ Match \d/);
  assert.ok(parts['now.clock']?.html.includes('data-clock') && words(parts, 'now.clock').includes('In step with the room. Checked 3 s ago.'));
  assert.ok(words(renderPlayer(modelOf(open, { net: { conn: 'reconnecting', lastGoodAt: 1 } })), 'now.clock').includes(L.behind));
  const nowMs = Date.parse(open.now);
  assert.ok(words(renderPlayer(modelOf(open, { ui: { clockChangedAt: nowMs - 2000 } })), 'now.clock').includes(L.clockChanged));
  assert.ok(!words(renderPlayer(modelOf(open, { ui: { clockChangedAt: nowMs - 60_000 } })), 'now.clock').includes(L.clockChanged));
  assert.equal(renderPlayer(modelOf(open, { nowMs: nowMs + 1000 })).main?.html, main, 'the clock never drags the main part along');
  assert.ok(words(renderPlayer(modelOf(open, { nowMs: nowMs + 86_400_000 })), 'now.clock').includes(L.timeUp), 'time: finish as a host calls it');

  const sending = renderPlayer(modelOf(open, { pending: [pending('report', 'sending')] }));
  assert.ok(words(sending).includes(L.sending) && !sending.main?.html.includes('data-act="score"') && words(sending, 'status') === L.sendingResult);
  const stuck = renderPlayer(modelOf(open, { pending: [pending('report', 'waiting', 'w9')] }));
  check(stuck, 'not sent');
  assert.ok(words(stuck).includes(L.notSent) && stuck.main?.html.includes(`data-act="${PLAYER_ACT.sendNow}" data-id="w9"`) && words(stuck, 'status') === L.notSent);
  const more = renderPlayer(modelOf(open, { ui: { score: { more: true, won: 0, lost: 0, drawn: 0 } } })).main?.html ?? '';
  assert.ok(more.includes(`data-act="${PLAYER_ACT.scoreOther}"`) && more.includes('data-value="concede:1"'));

  // Each way a result can be in, built on the open match.
  const me = open.me?.playerId ?? '';
  const withMatch = (change: (match: Snapshot['pods'][number]['state']['rounds'][number]['matches'][number]) => Snapshot['pods'][number]['state']['rounds'][number]['matches'][number]): Snapshot => ({
    ...open,
    pods: open.pods.map((pod) => ({ ...pod, state: { ...pod.state, rounds: pod.state.rounds.map((round) => ({ ...round, matches: round.matches.map((match) => (match.a === me || match.b === me ? change(match) : match)) })) } })),
  });
  const mine = open.pods[0].state.rounds[0].matches.find((match) => match.a === me || match.b === me);
  assert.ok(mine !== undefined && mine.b !== null);
  const side = mine.a === me ? 'a' : 'b';
  const them = namesOf(open).players.get(side === 'a' ? (mine.b as string) : mine.a) ?? '';
  const iWon = { winner: side, games: side === 'a' ? { a: 2, b: 1, drawn: 0 } : { a: 1, b: 2, drawn: 0 } } as const;
  const byMe = renderPlayer(modelOf(withMatch((match) => ({ ...match, result: iWon, reportedBy: me }))));
  assert.ok(words(byMe).includes('You won 2-1. Sent by you.') && byMe.main?.html.includes(`data-act="${PLAYER_ACT.changeScore}">${L.change}<`));
  const byThem = renderPlayer(modelOf(withMatch((match) => ({ ...match, result: iWon, reportedBy: side === 'a' ? match.b : match.a }))));
  assert.ok(words(byThem).includes(`${them} sent: ${them} 1, Juniper 2.`) && words(byThem).includes(L.noTap) && byThem.main?.html.includes(`data-act="${PLAYER_ACT.changeScore}">${L.notRight}<`));
  const byHost = renderPlayer(modelOf(withMatch((match) => ({ ...match, result: iWon, reportedBy: 'host' }))));
  assert.ok(words(byHost).includes(`Entered by a host: Juniper 2, ${them} 1.`) && byHost.main?.html.includes(`>${L.notRight}<`));
  const bye = renderPlayer(modelOf(withMatch((match) => ({ ...match, a: me, b: null, table: null, result: { winner: 'a', games: { a: 2, b: 0, drawn: 0 } }, reportedBy: null }))));
  assert.ok(words(bye).includes(L.bye) && !bye.main?.html.includes('data-act="score"'));
  const sitOut = renderPlayer(modelOf(withMatch((match) => ({ ...match, a: 'x1', b: 'x2' }))));
  assert.ok(words(sitOut).includes(L.sitOut));
  const dropped: Snapshot = { ...open, pods: open.pods.map((pod) => ({ ...pod, state: { ...pod.state, players: pod.state.players.map((player) => (player.id === me ? { ...player, droppedAfter: 1 } : player)) } })) };
  assert.ok(words(renderPlayer(modelOf(dropped))).includes('You dropped after round 1. Your record stays.'));
  assert.ok(!(renderPlayer(modelOf(dropped, { ui: { sheet: { kind: 'me' } } })).sheet?.html ?? '').includes(`data-act="${PLAYER_ACT.drop}"`), 'a dropped player is not offered Drop out');

  const done = moment('round-3-done').views.player;
  const between = renderPlayer(modelOf(done));
  check(between, 'between');
  assert.match(words(between), /Round 3 is done\. You are \d-\d(-\d)?, \d(st|nd|rd|th) of 8\. Waiting for a host to finish the pod\./);
  assert.equal(between['now.clock'], null);
  const finished = renderPlayer(modelOf(moment('finished').views.player));
  assert.match(words(finished), /You finished \d(st|nd|rd|th) of 8\. \d-\d(-\d)?, \d+ points?\./);
  assert.ok(finished.main?.html.includes('dr-pod-stand--final') && finished.main.html.includes('href="/cube-commonwealth/lineup/"'));
});

test('the dispute card: the storer, the disputer, a host-stored result and an earlier round', () => {
  const dispute = moment('dispute').views.player;
  assert.equal(playerPhase({ slug: 'K7M2QX9BTW', snapshot: dispute, trouble: null, door: null, watching: false }).kind, 'between', 'a round that is all in with a dispute reads between');
  const match = dispute.pods[0].state.rounds[0].matches.find((item) => item.dispute !== null);
  assert.ok(match !== undefined && match.dispute !== null && match.b !== null && dispute.me !== null);
  const names = namesOf(dispute);
  const a = names.players.get(match.a) ?? '';
  const b = names.players.get(match.b) ?? '';

  const storer = renderPlayer(modelOf(dispute));
  check(storer, 'dispute storer');
  const text = words(storer);
  assert.ok(text.includes(L.differ) && text.includes(L.talk) && text.includes('Waiting for a host to settle a score.'));
  assert.ok(text.includes(`${b} 2, ${a} 1 On record, sent by you`) && text.includes(`${b} 1, ${a} 2 Sent by ${a}`), 'both scores, the viewer first, and who sent each');
  assert.ok(storer.main?.html.includes(`data-act="${PLAYER_ACT.changeScore}">${L.changeMine}<`) && !storer.main.html.includes(`data-act="${PLAYER_ACT.agree}"`));

  const asDisputer: Snapshot = { ...dispute, me: { ...dispute.me, playerId: match.dispute.by } };
  const disputer = renderPlayer(modelOf(asDisputer));
  check(disputer, 'dispute disputer');
  assert.ok(disputer.main?.html.includes(`data-act="${PLAYER_ACT.agree}">Agree: ${a} 1, ${b} 2<`), 'the disputer agrees to the stored result, told from their side');
  assert.ok(!disputer.main?.html.includes(`data-act="${PLAYER_ACT.changeScore}"`));
  assert.ok(words(disputer).includes(`On record, sent by ${b}`) && words(disputer).includes('Sent by you'));

  const hostStored: Snapshot = { ...dispute, pods: dispute.pods.map((pod) => ({ ...pod, state: { ...pod.state, rounds: pod.state.rounds.map((round) => ({ ...round, matches: round.matches.map((item) => (item.dispute === null ? item : { ...item, reportedBy: 'host' })) })) } })) };
  const neither = renderPlayer(modelOf(hostStored));
  assert.ok(words(neither).includes(L.hostSettles) && words(neither).includes('On record, sent by a host'));
  assert.ok(!neither.main?.html.includes(`data-act="${PLAYER_ACT.changeScore}"`) && !neither.main?.html.includes(`data-act="${PLAYER_ACT.agree}"`), 'a player who did neither gets no button');
  assert.ok(renderPlayer(modelOf({ ...hostStored, me: { ...dispute.me, playerId: match.dispute.by } })).main?.html.includes(`data-act="${PLAYER_ACT.agree}"`), 'the disputer of a host result can still agree');

  // A later round is paired: neither player gets a button for the old dispute.
  const later = moment('drop').views.player;
  assert.ok(later.pods[0].state.rounds.length >= 2 && later.me !== null);
  const meId = later.me.playerId;
  const old: Snapshot = {
    ...later,
    pods: later.pods.map((pod) => ({
      ...pod,
      state: { ...pod.state, rounds: pod.state.rounds.map((round, i) => (i > 0 ? round : { ...round, matches: round.matches.map((item) => (item.a === meId || item.b === meId ? { ...item, reportedBy: meId, dispute: { result: { winner: 'draw' as const, games: null }, by: item.a === meId ? (item.b ?? '') : item.a } } : item)) })) },
    })),
  };
  const earlier = renderPlayer(modelOf(old));
  check(earlier, 'earlier dispute');
  assert.ok(words(earlier).includes(`Round 1: the scores for your match differ. ${L.hostSettles}`));
  assert.ok(!earlier.main?.html.includes(`data-act="${PLAYER_ACT.agree}"`) && !earlier.main?.html.includes(`>${L.changeMine}<`));
});

test('the score sheets: confirm names both players, and Send stays off for a score that does not fit', () => {
  const open = moment('round-1-open').views.player;
  const me = open.me?.playerId ?? '';
  const mine = open.pods[0].state.rounds[0].matches.find((match) => match.a === me || match.b === me);
  assert.ok(mine !== undefined && mine.b !== null);
  const them = namesOf(open).players.get(mine.a === me ? mine.b : mine.a) ?? '';
  const confirm = renderPlayer(modelOf(open, { ui: { sheet: { kind: 'confirm-score', key: 'g:2:1' } } }));
  check(confirm, 'confirm score');
  assert.ok(words(confirm, 'sheet').includes(`Juniper 2, ${them} 1. Send?`) && confirm.sheet?.html.includes(`data-act="${PLAYER_ACT.sendScore}"`));
  for (const key of Object.keys(SCORE_KEYS)) {
    const sheet = renderPlayer(modelOf(open, { ui: { sheet: { kind: 'confirm-score', key } } }));
    check(sheet, `confirm ${key}`);
    assert.equal(sheet.sheet?.html.includes(`data-act="${PLAYER_ACT.sendScore}"`), key !== 'both-lose', `${key}: players cannot send both lose`);
  }
  assert.ok(words(renderPlayer(modelOf(open, { ui: { sheet: { kind: 'confirm-score', key: 'concede:1' } } })), 'sheet').includes(`Juniper 1, ${them} 2, Juniper conceded. Send?`));
  assert.ok(words(renderPlayer(modelOf(open, { ui: { sheet: { kind: 'confirm-score', key: 'toString' } } })), 'sheet').includes(L.scoreGone));
  assert.ok(words(renderPlayer(modelOf(moment('lobby').views.player, { ui: { sheet: { kind: 'confirm-score', key: 'g:2:0' } } })), 'sheet').includes(L.scoreGone));

  const fits = renderPlayer(modelOf(open, { ui: { sheet: { kind: 'other-score' }, score: { more: true, won: 2, lost: 0, drawn: 1 } } }));
  check(fits, 'other score');
  assert.ok(words(fits, 'sheet').includes(`Juniper 2, ${them} 0, 1 drawn game.`));
  assert.match(fits.sheet?.html ?? '', new RegExp(`data-act="${PLAYER_ACT.sendScore}">`), 'Send is on');
  assert.equal((fits.sheet?.html.match(new RegExp(`data-act="${PLAYER_ACT.scorePick}"`, 'g')) ?? []).length, 3 + 3 + 4);
  assert.ok(fits.sheet?.html.includes('data-id="drawn" data-value="1" aria-pressed="true"'));
  const off = renderPlayer(modelOf(open, { ui: { sheet: { kind: 'other-score' }, score: { more: true, won: 2, lost: 2, drawn: 0 } } }));
  assert.ok(words(off, 'sheet').includes(L.badScore));
  assert.match(off.sheet?.html ?? '', new RegExp(`data-act="${PLAYER_ACT.sendScore}" disabled>`), 'Send is off');

  const pad = renderPlayer(modelOf(open, { ui: { sheet: { kind: 'pad' } } }));
  check(pad, 'pad sheet');
  assert.ok(pad.sheet?.html.includes('data-act="score" data-value="g:2:0"') && words(pad, 'sheet').includes(`You play ${them}`));
});

test('the confirm sheets: the safe choice has focus first, and each sends its own act', () => {
  const open = moment('round-1-open').views.player;
  const sheet = (kind: PlayerSheet, over: Over = {}): string => {
    const parts = renderPlayer(modelOf(open, { ...over, ui: { sheet: kind } }));
    check(parts, `sheet ${kind.kind}`);
    assert.ok(parts.sheet?.html.includes(`data-act="${PLAYER_ACT.closeSheet}"`) || kind.kind === 'clash' || kind.kind === 'other-player' || kind.kind === 'held', `${kind.kind}: a way out`);
    return parts.sheet?.html ?? '';
  };
  // The score is not sent by a stray Enter: "Back" holds the focus, and "Send result" takes a tap of its own.
  const confirm = sheet({ kind: 'confirm-score', key: 'g:2:1' });
  assert.match(confirm, new RegExp(`data-act="${PLAYER_ACT.closeSheet}" autofocus>${L.back}<`));
  assert.match(confirm, new RegExp(`data-act="${PLAYER_ACT.sendScore}">${L.send}<`));
  assert.equal((confirm.match(/ autofocus/g) ?? []).length, 1);
  const release = sheet({ kind: 'release' });
  assert.match(release, new RegExp(`data-act="${PLAYER_ACT.closeSheet}" autofocus`));
  assert.ok(release.includes(`data-act="${PLAYER_ACT.releaseYes}"`) && plain({ html: release }).includes('Juniper stays in the draft and keeps any ranking.'));
  const drop = sheet({ kind: 'drop', askWon: false });
  assert.match(drop, new RegExp(`data-act="${PLAYER_ACT.closeSheet}" autofocus`));
  assert.deepEqual([...drop.matchAll(/data-act="drop-yes" data-value="(\d)"/g)].map((m) => m[1]), ['0']);
  assert.ok(plain({ html: drop }).includes(L.dropLine));
  const ask = sheet({ kind: 'drop', askWon: true });
  assert.deepEqual([...ask.matchAll(/data-act="drop-yes" data-value="(\d)"/g)].map((m) => m[1]), ['0', '1']);
  assert.ok(plain({ html: ask }).includes(L.dropAsk));
  const clash = sheet({ kind: 'clash', playerId: '4', handle: 'Rook' });
  assert.ok(plain({ html: clash }).includes('Rook is already in this draft. Is that you?') && clash.includes(`data-act="${PLAYER_ACT.thatsMe}" data-player="4"`) && clash.includes(`data-act="${PLAYER_ACT.otherName}"`));
  const other = sheet({ kind: 'other-player', wanted: 'Rook', wantedId: '4' });
  assert.ok(plain({ html: other }).includes('This phone is in as Juniper.') && plain({ html: other }).includes('Juniper stays in the draft, but this phone lets go of Juniper. Juniper must pick their name again later.'));
  assert.match(other, new RegExp(`data-act="${PLAYER_ACT.stay}" autofocus>Stay as Juniper<`));
  assert.ok(other.includes(`data-act="${PLAYER_ACT.switchPlayer}" data-player="4">Switch to Rook<`) && other.includes(`data-act="${PLAYER_ACT.phoneHelp}"`));
  const noSwitch = sheet({ kind: 'other-player', wanted: 'Wren', wantedId: null });
  assert.ok(!noSwitch.includes(PLAYER_ACT.switchPlayer) && !plain({ html: noSwitch }).includes('lets go') && plain({ html: noSwitch }).includes(L.onePlayer), 'with nobody to switch to, nothing warns about letting go');
  const help = plain({ html: sheet({ kind: 'phone-help' }) });
  assert.ok(help.includes(L.phone1) && help.includes(L.phone2) && help.includes(L.phone3));
  const held = sheet({ kind: 'held', id: 'w3' }, { pending: [pending('report', 'held', 'w3')] });
  assert.ok(held.includes(`data-act="${PLAYER_ACT.sendNow}" data-id="w3"`) && held.includes(`data-act="${PLAYER_ACT.discard}" data-id="w3"`) && plain({ html: held }).includes('Your result'));
  assert.equal(renderPlayer(modelOf(open)).sheet, null);
});

test('the Pod, Standings and Cubes tabs', () => {
  const three = moment('three-pods').views.player;
  const own = mySeat(three)?.pod;
  assert.ok(own !== undefined);
  const pod = renderPlayer(modelOf(three, { ui: { tab: 'pod' } }));
  check(pod, 'pod tab');
  const chips = [...(pod.main?.html ?? '').matchAll(/data-act="pod" data-pod="([^"]+)" aria-pressed="(true|false)"/g)].map((m) => ({ id: m[1], on: m[2] === 'true' }));
  assert.equal(chips.length, 3);
  assert.deepEqual(chips[0], { id: own.id, on: true }, 'the player\'s own pod is first and open');
  assert.ok(words(pod).includes(`Pod ${own.table}:`) && pod.main?.html.includes('dr-pod-table') && pod.main.html.includes('dr-pod-seats'));
  assert.ok(words(pod).includes(L.drafting) && pod.main?.html.includes('dr-pod-chair--me'));
  assert.ok(words(pod, 'now.clock').includes(POD_LABEL.time), 'a draft clock past its end reads Time');
  assert.ok(pod['now.clock']?.html.includes('dr-pod-clock--strip') && pod.main?.html.includes('class="dr-p-clock dr-p-clock--strip" data-part="now.clock"'), 'the Pod tab draws the clock as one line');
  assert.ok(renderPlayer(modelOf(moment('round-1-open').views.player))['now.clock']?.html.includes('dr-pod-clock--card'), 'the Now tab draws the ring');
  assert.ok(!words(pod, 'now.clock').includes(L.timeUp), 'and says nothing about a round');
  const otherPod = three.pods.find((item) => item.id !== own.id && item.state.rounds.length > 0);
  assert.ok(otherPod !== undefined);
  const picked = renderPlayer(modelOf(three, { ui: { tab: 'pod', podId: otherPod.id } }));
  check(picked, 'another pod');
  assert.ok(words(picked).includes(`Pod ${otherPod.table}:`) && words(picked).includes('Round 1 of 3') && !picked.main?.html.includes('dr-pod-chair--me'));
  assert.ok(picked.main?.html.includes('Round 1 pairings') && picked['now.clock']?.html.includes(`data-pod="${otherPod.id}"`));

  const drop = renderPlayer(modelOf(moment('drop').views.player, { ui: { tab: 'pod' } }));
  check(drop, 'pod tab with an earlier round');
  assert.ok(drop.main?.html.includes('<details class="dr-p-earlier"><summary>Round 1</summary>'), 'earlier rounds sit in closed details');
  assert.ok(words(drop).includes('Round 2 of 3') && words(drop, 'now.clock').includes(POD_LABEL.paused));
  assert.ok(!drop.main?.html.includes('data-act="result"'), 'no host control on the player page');
  assert.ok(words(renderPlayer(modelOf(moment('lobby').views.player, { ui: { tab: 'pod' } }))).includes(L.noPods));
  assert.equal(renderPlayer(modelOf(moment('finished').views.player, { ui: { tab: 'pod' } }))['now.clock'], null, 'no clock on a finished pod');

  const standings = renderPlayer(modelOf(three, { ui: { tab: 'standings' } }));
  check(standings, 'standings tab');
  assert.ok(standings.main?.html.includes(`data-act="${PLAYER_ACT.eventStandings}" data-value="on" aria-pressed="false"`));
  assert.equal((standings.main?.html.match(/<tr class="dr-pod-stand__row/g) ?? []).length, own.standings.rows.length);
  const event = renderPlayer(modelOf(three, { ui: { tab: 'standings', eventStandings: true } }));
  assert.equal((event.main?.html.match(/<tr class="dr-pod-stand__row/g) ?? []).length, three.standings?.length);
  assert.ok(words(event).includes('Whole event: so far'));
  assert.ok(words(renderPlayer(modelOf(moment('three-pods-done').views.player, { ui: { tab: 'standings', eventStandings: true } }))).includes('Whole event: final'));
  const single = renderPlayer(modelOf(moment('drop').views.player, { ui: { tab: 'standings', eventStandings: true } }));
  assert.ok(!single.main?.html.includes(PLAYER_ACT.eventStandings) && words(single).includes('standings, during round 2'));
  assert.ok(words(renderPlayer(modelOf(moment('finished').views.player, { ui: { tab: 'standings' } }))).includes('standings, final'));
  assert.equal((standings.main?.html.match(/dr-pod-stand__row--me/g) ?? []).length, 1);

  // A player a host fitted in after round 1 reads "joined late"; a gap after coming back still reads as missed.
  const round2 = moment('drop').views.player;
  const [lateId, gapId] = round2.pods[0].standings.rows.map((row) => row.player);
  const marked: Snapshot = {
    ...round2,
    pods: round2.pods.map((item, i) =>
      i !== 0
        ? item
        : {
            ...item,
            state: { ...item.state, players: item.state.players.map((player) => (player.id === lateId ? { ...player, missed: [1] } : player.id === gapId ? { ...player, missed: [2] } : player)) },
            standings: { ...item.standings, rows: item.standings.rows.map((row) => (row.player === lateId || row.player === gapId ? { ...row, missed: 1 } : row)) },
          },
    ),
  };
  const lateTab = renderPlayer(modelOf(marked, { ui: { tab: 'standings' } }));
  check(lateTab, 'standings with a late joiner');
  assert.equal((words(lateTab).match(/joined late/g) ?? []).length, 1);
  assert.equal((words(lateTab).match(/missed 1 round/g) ?? []).length, 1);
  assert.ok(!words(renderPlayer(modelOf(round2, { ui: { tab: 'standings' } }))).includes('joined late'));

  const lobby = moment('lobby').views.player;
  const cubes = renderPlayer(modelOf(lobby, { ui: { tab: 'cubes' } }));
  check(cubes, 'cubes tab');
  assert.equal((cubes.main?.html.match(/<article class="dr-pod-cube/g) ?? []).length, lobby.cubes.length);
  const names = lobby.cubes.map((cube) => cube.name);
  assert.deepEqual(names.map((name) => words(cubes).indexOf(name)).sort((x, y) => x - y), names.map((name) => words(cubes).indexOf(name)), 'in offer order');

  const closed = renderPlayer(modelOf(moment('closed').views.player));
  check(closed, 'closed record');
  assert.ok(closed.main?.html.includes('dr-pod-seats'), 'the record opens on the Pod tab');
  assert.equal(closed['now.clock'], null);
});

test('scoreLine: every result shape, either side first', () => {
  assert.equal(scoreLine({ winner: 'a', games: { a: 2, b: 1, drawn: 0 } }, 'a', 'Juniper', 'Okafor'), 'Juniper 2, Okafor 1');
  assert.equal(scoreLine({ winner: 'a', games: { a: 2, b: 1, drawn: 0 } }, 'b', 'Juniper', 'Okafor'), 'Okafor 1, Juniper 2');
  assert.equal(scoreLine({ winner: 'a', games: { a: 2, b: 0, drawn: 2 } }, 'a', 'Juniper', 'Okafor'), 'Juniper 2, Okafor 0, 2 drawn games');
  assert.equal(scoreLine({ winner: 'draw', games: { a: 0, b: 0, drawn: 3 }, how: 'intentional-draw' }, 'a', 'Juniper', 'Okafor'), 'Agreed draw');
  assert.equal(scoreLine({ winner: 'draw', games: null }, 'a', 'Juniper', 'Okafor'), 'Draw, no games finished');
  assert.equal(scoreLine({ winner: 'neither', games: null }, 'a', 'Juniper', 'Okafor'), 'Both players lost');
  assert.equal(scoreLine({ winner: 'b', games: null, how: 'conceded' }, 'a', 'Juniper', 'Okafor'), 'Okafor won, Juniper conceded');
  assert.equal(scoreLine({ winner: 'b', games: null }, 'a', 'Juniper', 'Okafor'), 'Okafor won');
  assert.equal(scoreLine({ winner: 'a', games: null, how: 'dropped' }, 'b', 'Juniper', 'Okafor'), 'Juniper won, Okafor dropped');
});

test('the labels follow the writing rules', () => {
  for (const [key, text] of [...Object.entries(PLAYER_LABEL), ...Object.entries(POD_LABEL)]) {
    assert.ok(!DASH.test(text), `${key}: a dash`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${key}: Cube takes a capital C`);
    assert.ok(!/\bthe host\b/i.test(text), `${key}: "a host", never "the host"`);
    assert.ok(!/\b(flight|ballot)\b/i.test(text), `${key}: a code word`);
  }
});

test('the wide aside carries the ways a laptop loses with its tab bar', () => {
  const one = moment('round-1-open').views.player;
  const three = moment('three-pods').views.player;
  for (const snapshot of [one, three]) {
    const main = renderPlayer(modelOf(snapshot)).main?.html ?? '';
    const aside = /<aside class="dr-p-aside dr-p-aside--wide">[\s\S]*<\/aside>/.exec(main)?.[0] ?? '';
    if (aside === '') continue;
    assert.match(aside, /data-act="tab" data-value="cubes"/);
    assert.equal(/data-act="tab" data-value="pod"/.test(aside), snapshot.pods.length > 1, 'other pods only when there are some');
  }
  const shown = /dr-p-aside--wide/.test(renderPlayer(modelOf(one)).main?.html ?? '');
  assert.ok(shown, 'a round in play draws the aside');
});

test('M2: change my name and leave are on the Me sheet, each with its own sheet', () => {
  const live = moment('rankings-in').views.player;
  const me = renderPlayer(modelOf(live, { ui: { sheet: { kind: 'me' } } }));
  check(me, 'me');
  const offered = [...(me.sheet?.html ?? '').matchAll(/data-act="([^"]+)"/g)].map((found) => found[1]);
  assert.ok(offered.includes(PLAYER_ACT.rename) && offered.includes(PLAYER_ACT.leave), 'the Me sheet offers both before seats');
  assert.equal(me['me.rename'], null, 'no name field until its sheet opens');

  const rename = renderPlayer(modelOf(live, { ui: { sheet: { kind: 'rename' }, newName: 'Junip', fieldError: 'Someone in this draft already has that name.', fieldErrorAt: 'newName' } }));
  check(rename, 'rename');
  assert.match(rename['me.rename']?.html ?? '', /data-field="newName"/);
  assert.match(rename['me.rename']?.html ?? '', /value="Junip"/);
  assert.match(plain(rename['me.rename'] ?? { html: '' }), /already has that name/);
  assert.ok((rename.sheet?.html ?? '').includes(`data-act="${PLAYER_ACT.renameYes}"`));
  // The field's part is one string across a poll.
  const later = structuredClone(live);
  later.version += 2;
  later.players = later.players.slice(0, 4);
  assert.equal(renderPlayer(modelOf(later, { ui: { sheet: { kind: 'rename' }, newName: 'Junip' } }))['me.rename']?.html, renderPlayer(modelOf(live, { ui: { sheet: { kind: 'rename' }, newName: 'Junip' } }))['me.rename']?.html);

  const leave = renderPlayer(modelOf(live, { ui: { sheet: { kind: 'leave' } } }));
  check(leave, 'leave');
  assert.ok((leave.sheet?.html ?? '').includes(`data-act="${PLAYER_ACT.leaveYes}"`));

  // Seated, a player cannot leave by themselves; closed, nothing changes.
  const seated = renderPlayer(modelOf(moment('seated').views.player, { ui: { sheet: { kind: 'me' } } })).sheet?.html ?? '';
  assert.ok(!seated.includes(`data-act="${PLAYER_ACT.leave}"`), 'no Leave once seated');
  const closed = renderPlayer(modelOf(moment('closed').views.player, { ui: { sheet: { kind: 'me' } } })).sheet?.html ?? '';
  assert.ok(!closed.includes(`data-act="${PLAYER_ACT.rename}"`) && !closed.includes(`data-act="${PLAYER_ACT.leave}"`), 'neither once closed');

  // Hostile text in the name field and its refusal stays text.
  check(renderPlayer(modelOf(poisonNames(live), { ui: { sheet: { kind: 'rename' }, newName: POISON_MARK, fieldError: POISON_MARK, fieldErrorAt: 'newName' } })), 'poisoned rename', true);
});

// ---------- M3: install help and the record ----------

test('M3: install help shows in its three places, never on the join or door views, and nowhere while it is off', () => {
  const help = { way: 'ios-safari' } as const;
  const on = (model: PlayerModel, nudge = { done: true, home: true }): PlayerModel => ({ ...model, install: help, installNudge: nudge });
  const opens = (parts: Parts, name?: string): number => ((name === undefined ? all(parts) : (parts[name]?.html ?? '')).match(new RegExp(`data-act="${PLAYER_ACT.installOpen}"`, 'g')) ?? []).length;

  // Off (the model as M1 and M2 built it): no row, no line, no card, on any moment.
  for (const m of MOMENTS) {
    for (const sheet of [null, { kind: 'me' }] as const) assert.equal(opens(renderPlayer(modelOf(m.views.player, { ui: { sheet } }))), 0, `${m.name}: nothing while install help is off`);
  }
  assert.equal(renderPlayer(modelOf(null, { slug: null }))['home.install'], null);

  // The Me sheet row, whenever there is help (a menu, not a nudge).
  const me = renderPlayer(on(modelOf(moment('round-1-open').views.player, { ui: { sheet: { kind: 'me' } } }), { done: false, home: false }));
  check(me, 'me sheet with install');
  assert.equal(opens(me, 'sheet'), 1);

  // The home card obeys the nudge.
  const home = renderPlayer(on(modelOf(null, { slug: null })));
  check(home, 'home with the install card');
  assert.ok(home['home.install'] !== null && opens(home, 'home.install') === 1 && home['home.install'].html.includes(`data-act="${PLAYER_ACT.installLater}"`));
  assert.equal(renderPlayer(on(modelOf(null, { slug: null }), { done: true, home: false }))['home.install'], null);

  // The Done line, on the Now tab of a finished pod only.
  const done = renderPlayer(on(modelOf(moment('finished').views.player)));
  check(done, 'done with the install line');
  assert.equal(opens(done, 'main'), 1);
  assert.equal(opens(renderPlayer(on(modelOf(moment('finished').views.player), { done: false, home: true })), 'main'), 0);
  assert.equal(opens(renderPlayer(on(modelOf(moment('round-1-open').views.player))), 'main'), 0, 'no nudge in the middle of a round');

  // Never on join, the door, opening or trouble.
  const stranger = moment('lobby').views.stranger;
  for (const [where, model] of [
    ['join', modelOf(stranger, { door: { code: 'K7M2Q' } })],
    ['door', modelOf(stranger)],
    ['shut door', modelOf({ ...stranger, draft: { ...stranger.draft, doorOpen: false } })],
    ['opening', modelOf(null)],
    ['trouble', modelOf(null, { trouble: 'gone' })],
  ] as const) {
    assert.equal(opens(renderPlayer(on(model))), 0, `${where}: no install nudge`);
  }

  // The sheet, for each way, and with no help.
  for (const way of ['prompt', 'ios-safari', 'ios-other'] as const) {
    const parts = renderPlayer({ ...modelOf(moment('lobby').views.player, { ui: { sheet: { kind: 'install' } } }), install: { way } });
    check(parts, `install sheet ${way}`);
    assert.ok(parts.sheet !== null && /<h3\b/.test(parts.sheet.html));
    assert.equal(parts.sheet.html.includes(`data-act="${PLAYER_ACT.install}"`), way === 'prompt', `${way}: only a browser with a prompt gets an Install button`);
    assert.ok(parts.sheet.html.includes(`data-act="${PLAYER_ACT.installLater}"`));
  }
  const none = renderPlayer(modelOf(moment('lobby').views.player, { ui: { sheet: { kind: 'install' } } }));
  check(none, 'install sheet with no help');
  assert.ok(none.sheet !== null && none.sheet.html.includes(`data-act="${PLAYER_ACT.closeSheet}"`) && !none.sheet.html.includes(`data-act="${PLAYER_ACT.install}"`));
});

test('M3: a closed or frozen draft opens with the record head, and lists every round once', () => {
  for (const name of ['closed', 'frozen']) {
    for (const viewer of ['player', 'stranger'] as const) {
      const snapshot = moment(name).views[viewer];
      for (const tab of ['pod', 'standings'] as const) {
        const parts = renderPlayer(modelOf(snapshot, { ui: { tab } }));
        check(parts, `${name} ${viewer} ${tab}`);
        const main = parts.main?.html ?? '';
        assert.equal((main.match(/class="card dr-r-head/g) ?? []).length, 1, `${name} ${viewer} ${tab}: one record head`);
        assert.ok(main.indexOf('dr-r-head') < main.indexOf(tab === 'pod' ? 'dr-p-podtab' : 'dr-p-standtab'), 'the head comes first');
        assert.equal((main.match(new RegExp(`data-act="${PLAYER_ACT.copyRecord}"`, 'g')) ?? []).length, 1, 'one copy button');
        assert.ok(words(parts).includes(snapshot.draft.title));
      }
      const pod = renderPlayer(modelOf(snapshot, { ui: { tab: 'pod' } })).main?.html ?? '';
      const rounds = snapshot.pods[0].state.rounds.length;
      assert.ok(rounds > 1);
      assert.equal((pod.match(/<section class="dr-r-history[" ]/g) ?? []).length, 1, 'the round history is there');
      assert.ok(!pod.includes('dr-p-earlier'), 'no folded rounds beside the history');
      for (let n = 1; n <= rounds; n += 1) assert.equal((plain({ html: pod }).match(new RegExp(`Round ${n}\\b`, 'g')) ?? []).length, 1, `round ${n} is listed once`);
      // The Cubes tab keeps to the Cubes.
      assert.ok(!(renderPlayer(modelOf(snapshot, { ui: { tab: 'cubes' } })).main?.html ?? '').includes('dr-r-head'));
    }
  }
  // A live draft has no record head and keeps its earlier rounds folded.
  const live = renderPlayer(modelOf(moment('round-3-done').views.player, { ui: { tab: 'pod' } })).main?.html ?? '';
  assert.ok(!live.includes('dr-r-head') && !live.includes('dr-r-history') && live.includes('dr-p-earlier'));
  // A note (the answer to Copy) shows once, over the head.
  const noted = renderPlayer(modelOf(moment('closed').views.player, { ui: { tab: 'pod', note: 'Copied.' } }));
  assert.equal((words(noted).match(/Copied\./g) ?? []).length, 1);
  // A hostile title and hostile names stay text.
  check(renderPlayer(modelOf(poisonNames(moment('closed').views.player), { ui: { tab: 'pod' } })), 'closed poisoned pod', true);
});
