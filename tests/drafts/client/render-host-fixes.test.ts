// The views of the pod fixes and the rename, drawn from the recorded host moments: the Fix menu rows, the seat row
// tools, the Rename row, each sheet in each state, the rename field part and the take-out confirm. The markup is
// read back: known acts only, every button named and typed, no style or event attribute, hostile names inert, the
// house style in every sentence, nothing on a frozen draft.
// Spec: docs/drafts/PAGES.md sections 4.4, 4.6, 4.9, 5, 11.1 and 12.1.
// Run: node --test tests/drafts/client/render-host-fixes.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { moment, MOMENTS, POISON_MARK, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { emptyRepair, repairCandidates, seatOrder } from '../../../src/lib/drafts/client/host-fixes.ts';
import type { RepairDraft } from '../../../src/lib/drafts/client/host-fixes.ts';
import { attention, hostNow, podNow } from '../../../src/lib/drafts/client/host-now.ts';
import { HOST_PAGE_MESSAGES, HOST_POD_MESSAGES } from '../../../src/lib/drafts/client/host-text.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import type { HostModel, HostSheet, HostUi } from '../../../src/lib/drafts/client/model.ts';
import { FIX_LABEL, fixConfirm, fixForm, fixSheet, fixTools, renameItem, seatRowTools } from '../../../src/lib/drafts/client/render-host-fixes.ts';
import type { HostCx } from '../../../src/lib/drafts/client/render-host-kit.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import { DRAFT_LIMITS } from '../../../src/lib/drafts/shared.ts';
import type { Snapshot } from '../../../src/lib/drafts/shared.ts';

const L = FIX_LABEL;
const ACTS = new Set<string>(Object.values(HOST_ACT));
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
/** The acts this lane may draw: the 20 fix acts and the way out of a sheet. */
const MINE = new Set<string>([
  HOST_ACT.podCubeOpen, HOST_ACT.podCubeSet, HOST_ACT.podCubeSwap, HOST_ACT.takeOut, HOST_ACT.takeOutYes, HOST_ACT.moveOpen, HOST_ACT.moveTo,
  HOST_ACT.repairOpen, HOST_ACT.repairToggle, HOST_ACT.repairMode, HOST_ACT.repairPick, HOST_ACT.repairBye, HOST_ACT.repairUnpair, HOST_ACT.repairYes,
  HOST_ACT.reseatOpen, HOST_ACT.reseatUp, HOST_ACT.reseatDown, HOST_ACT.reseatSave, HOST_ACT.renameOpen, HOST_ACT.renameSave, HOST_ACT.closeSheet,
]);

function ui(over: Partial<HostUi> = {}): HostUi {
  return { tab: 'now', podId: null, sheet: null, addName: '', cubeName: '', picked: [], ballot: null, startTimer: false, hidden: [], note: null, report: [], wake: false, linkState: 'live', ...over };
}

function modelOf(snapshot: Snapshot, over: Partial<HostUi> = {}): HostModel {
  const nowMs = Date.parse(snapshot.now) || 1_800_000_000_000;
  return { snapshot, ui: ui(over), net: { conn: 'ok', lastGoodAt: nowMs - 3000 }, pending: [], offsetMs: 0, nowMs, origin: 'https://theludarium.com', preview: null, lasting: true, library: null, hostLink: null };
}

/** The context `renderHost` would build for a host who holds a live link. */
function cxOf(snapshot: Snapshot, over: Partial<HostUi> = {}): HostCx {
  const model = modelOf(snapshot, over);
  const host = snapshot.host;
  assert.ok(host, 'a host view');
  const names = namesOf(snapshot);
  const items = attention(snapshot, names, model.nowMs, []);
  return {
    model,
    snap: snapshot,
    host,
    names,
    live: snapshot.draft.status === 'live',
    items,
    card: hostNow(snapshot, names, items, model.nowMs),
    pods: snapshot.pods.map((pod) => podNow(pod, model.nowMs)),
    me: snapshot.me?.playerId ?? null,
    seatsOut: snapshot.pods.length > 0,
  };
}

const hostView = (name: string): Snapshot => moment(name).views.host;
const copy = <T>(value: T): T => structuredClone(value);
const text = (safe: Safe | null): string => (safe === null ? '' : plain(safe));
const actsOf = (safe: Safe | null): string[] => [...(safe?.html ?? '').matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);

/** Reads one piece of markup back and holds it to the rules of the page. `hostile` skips the house-style rules. */
function check(safe: Safe | null, where: string, hostile = false): void {
  if (safe === null) return;
  const markup = safe.html;
  assert.ok(!markup.includes(POISON_MARK), `${where}: a hostile string came through whole`);
  assert.ok(!markup.includes('[object Object]') && !/\bundefined\b|\bNaN\b/.test(markup), `${where}: a value that is not text`);
  for (const match of markup.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|[^">])*)>/g)) {
    const [, tag, rest] = match;
    assert.ok(['div', 'span', 'p', 'ul', 'ol', 'li', 'button', 'h3', 'h4', 'label', 'input', 'svg', 'path'].includes(tag), `${where}: tag <${tag}>`);
    const bare = rest.replace(/"[^"]*"/g, '""');
    assert.ok(!/\sstyle\s*=/i.test(bare) && !/\son[a-z]+\s*=/i.test(bare) && !/\sname\s*=/i.test(bare), `${where}: a style, event or name attribute in <${tag}>`);
    assert.ok(!/=\s*[^"\s]/.test(bare), `${where}: an unquoted attribute value in <${tag}${rest}>`);
  }
  assert.ok(!/[<>]/.test(markup.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '')), `${where}: a stray angle bracket`);
  for (const button of markup.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
    assert.ok(/\saria-label="[^"]+"/.test(button[1]) || button[2].replace(/<[^>]*>/g, '').trim() !== '', `${where}: a button with no name`);
    assert.ok(/\stype="button"/.test(button[1]), `${where}: a button with no type`);
    const act = /\sdata-act="([^"]*)"/.exec(button[1]);
    assert.ok(act !== null && ACTS.has(act[1]) && MINE.has(act[1]), `${where}: a button with an act that is not a fix act (${act?.[1] ?? 'none'})`);
  }
  for (const input of markup.matchAll(/<input\b((?:"[^"]*"|[^">])*)>/g)) {
    const id = /\sid="([^"]+)"/.exec(input[1]);
    assert.ok(id !== null && markup.includes(`<label class="dr-label" for="${id[1]}">`), `${where}: a field with no label`);
    assert.ok(/\sdata-field="renameHandle"/.test(input[1]), `${where}: a field that is not the rename field`);
    for (const describes of /\saria-describedby="([^"]+)"/.exec(input[1])?.[1].split(' ') ?? []) assert.ok(markup.includes(`id="${describes}"`), `${where}: ${describes} is not on the page`);
  }
  if (hostile) return;
  const said = plain(safe);
  assert.ok(!DASH.test(said), `${where}: a dash in the text`);
  assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(said), `${where}: a lowercase Cube word`);
  assert.ok(!/\b(flight|ballot|stage[ds]?|proposal|table)\b/i.test(said), `${where}: a code word on the page: ${/.{0,30}\b(flight|ballot|stage[ds]?|proposal|table)\b.{0,30}/i.exec(said)?.[0]}`);
  assert.ok(!/\bthe host\b/i.test(said), `${where}: "the host" in the text`);
}

/** A sheet has one control that takes the focus first, and it is the way back. */
function wayBack(safe: Safe | null, where: string): void {
  const focus = [...(safe?.html ?? '').matchAll(/<button\b((?:"[^"]*"|[^">])*)\sautofocus>/g)];
  assert.equal(focus.length, 1, `${where}: one default focus`);
  assert.ok(focus[0][1].includes(`data-act="${HOST_ACT.closeSheet}"`), `${where}: the focus starts on the way back`);
}

// ---------- the Fix menu, the seat rows, the Rename row ----------

test('Fix menu rows follow the rules, moment by moment', () => {
  const rows = (name: string, index = 0): string[] => {
    const cx = cxOf(hostView(name));
    const tools = fixTools(cx, cx.pods[index]);
    for (const tool of tools) check(tool, `${name} pod ${index}`);
    return tools.map((tool) => plain(tool));
  };
  assert.deepEqual(rows('seated'), [L.changeCube, L.reseat]);
  assert.deepEqual(rows('round-1-open'), [L.changeCube, L.repair]);
  assert.deepEqual(rows('latecomer'), [L.changeCube, L.repair]);
  assert.deepEqual(rows('closed'), [L.changeCube], 'the fix window: only the Cube');
  assert.deepEqual(rows('finished'), [L.changeCube], 'a finished pod of a live draft can still change its Cube');
  assert.deepEqual(rows('three-pods', 0), [L.changeCube, L.repair]);
  assert.deepEqual(rows('three-pods', 1), [L.changeCube, L.reseat]);
  assert.deepEqual(rows('three-pods', 2), [L.changeCube], 'every result is in, so there is nothing to pair again');
  assert.deepEqual(rows('twelve-one-cube-seated'), [L.reseat], 'one Cube, one pod: no other Cube');
  const cx = cxOf(hostView('seated'));
  const tools = fixTools(cx, cx.pods[0]);
  assert.deepEqual(tools.flatMap(actsOf), [HOST_ACT.podCubeOpen, HOST_ACT.reseatOpen]);
  for (const tool of tools) assert.ok(tool.html.includes(`data-pod="${cx.pods[0].pod.id}"`));
});

test('seat row tools: take out before round 1, move while no pod has paired, never for a dropped player', () => {
  const two = cxOf(hostView('twelve-three-cubes-seated'));
  const player = two.pods[0].pod.state.players[0].id;
  const tools = seatRowTools(two, two.pods[0], player);
  check(tools, 'two pods seated');
  assert.deepEqual(actsOf(tools), [HOST_ACT.moveOpen, HOST_ACT.takeOut]);
  assert.ok(tools?.html.includes(`data-pod="${two.pods[0].pod.id}"`) && tools.html.includes(`data-player="${player}"`));
  const name = two.names.players.get(player);
  assert.ok(tools?.html.includes(`aria-label="${L.takeOutLong}: ${name}"`) && tools.html.includes(`aria-label="${L.moveLong}: ${name}"`), 'each tool names its player');

  const one = cxOf(hostView('seated'));
  assert.deepEqual(actsOf(seatRowTools(one, one.pods[0], one.pods[0].pod.state.players[0].id)), [HOST_ACT.takeOut], 'one pod: nowhere to move');
  assert.equal(seatRowTools(one, one.pods[0], 'stranger'), null);

  const three = cxOf(hostView('three-pods'));
  assert.equal(seatRowTools(three, three.pods[0], three.pods[0].pod.state.players[0].id), null, 'round 1 is paired here');
  assert.deepEqual(actsOf(seatRowTools(three, three.pods[1], three.pods[1].pod.state.players[0].id)), [HOST_ACT.takeOut], 'pod 2 drafts still, but other pods have paired');

  const dropped = copy(hostView('seated'));
  dropped.pods[0].state.players[0].droppedAfter = 0;
  const cx = cxOf(dropped);
  assert.equal(seatRowTools(cx, cx.pods[0], dropped.pods[0].state.players[0].id), null);
  for (const name of ['round-1-open', 'drop', 'closed']) {
    const at = cxOf(hostView(name));
    for (const p of at.pods[0].pod.state.players) assert.equal(seatRowTools(at, at.pods[0], p.id), null, name);
  }
});

test('Rename row: live and in the fix window, for a player of the draft', () => {
  for (const name of ['lobby', 'seated', 'round-1-open', 'closed']) {
    const cx = cxOf(hostView(name));
    const id = cx.snap.players[0].id;
    const item = renameItem(cx, id);
    check(item, name);
    assert.deepEqual(actsOf(item), [HOST_ACT.renameOpen], name);
    assert.ok(item?.html.includes(`data-player="${id}"`) && item.html.includes('dr-h-menu__item'));
    assert.equal(text(item), L.rename);
    assert.equal(renameItem(cx, 'stranger'), null);
  }
});

// ---------- the sheets ----------

test('change the Cube: spare Cubes and swaps, each saying what the players will see', () => {
  const cx = cxOf(hostView('three-pods'));
  const [first, second, third] = cx.pods.map((now) => now.pod);
  const sheet = fixSheet(cx, { kind: 'pod-cube', podId: first.id });
  check(sheet, 'pod-cube three pods');
  wayBack(sheet, 'pod-cube');
  const said = text(sheet);
  const cube = (id: string) => cx.names.cubes.get(id) ?? '';
  assert.ok(said.includes(`Change the Cube at pod ${first.table}`) && said.includes(`Now: ${cube(first.cubeId)}`));
  assert.ok(said.includes(L.spareHead) && said.includes(L.swapHead) && said.includes(L.cubeLive));
  assert.ok(said.includes(`Pod ${first.table} gets ${cube(second.cubeId)}. Pod ${second.table} gets ${cube(first.cubeId)}.`), 'a swap says both ends');
  assert.ok(said.includes(`Pod ${first.table} gets this Cube. ${cube(first.cubeId)} is then at no pod.`));
  assert.deepEqual(actsOf(sheet), [HOST_ACT.podCubeSet, HOST_ACT.podCubeSwap, HOST_ACT.podCubeSwap, HOST_ACT.closeSheet]);
  assert.ok(sheet?.html.includes(`data-act="${HOST_ACT.podCubeSet}" data-pod="${first.id}" data-cube="4"`));
  assert.ok(sheet?.html.includes(`data-act="${HOST_ACT.podCubeSwap}" data-id="${second.id}" data-pod="${first.id}"`));
  assert.ok(sheet?.html.includes(`data-act="${HOST_ACT.podCubeSwap}" data-id="${third.id}" data-pod="${first.id}"`));

  // No spare Cube: the swap still shows, with a line that says why the first list is empty.
  const full = copy(hostView('twelve-three-cubes-seated'));
  full.cubes = full.cubes.filter((item) => full.pods.some((pod) => pod.cubeId === item.id));
  const fullCx = cxOf(full);
  const noSpare = fixSheet(fullCx, { kind: 'pod-cube', podId: full.pods[0].id });
  check(noSpare, 'pod-cube no spare');
  assert.ok(text(noSpare).includes(L.spareNone));
  assert.deepEqual(actsOf(noSpare), [HOST_ACT.podCubeSwap, HOST_ACT.closeSheet]);

  // One pod, spare Cubes: no swap group.
  const oneCx = cxOf(hostView('seated'));
  const one = fixSheet(oneCx, { kind: 'pod-cube', podId: oneCx.pods[0].pod.id });
  check(one, 'pod-cube one pod');
  assert.ok(!text(one).includes(L.swapHead));
  assert.deepEqual(actsOf(one), [HOST_ACT.podCubeSet, HOST_ACT.podCubeSet, HOST_ACT.closeSheet]);

  // The fix window says only the record changes.
  const closedCx = cxOf(hostView('closed'));
  const closed = fixSheet(closedCx, { kind: 'pod-cube', podId: closedCx.pods[0].pod.id });
  check(closed, 'pod-cube closed');
  assert.ok(text(closed).includes(L.cubeClosed) && !text(closed).includes(L.cubeLive));
  assert.ok(actsOf(closed).includes(HOST_ACT.podCubeSet));

  // Nothing to change to, and a pod that is gone: words and the way out only.
  const lone = cxOf(hostView('twelve-one-cube-seated'));
  const none = fixSheet(lone, { kind: 'pod-cube', podId: lone.pods[0].pod.id });
  assert.ok(text(none).includes(L.cubeNone));
  assert.deepEqual(actsOf(none), [HOST_ACT.closeSheet]);
  const gone = fixSheet(cx, { kind: 'pod-cube', podId: 'no-such-pod' });
  check(gone, 'pod-cube gone');
  wayBack(gone, 'pod-cube gone');
  assert.ok(text(gone).includes(L.podGone));
  assert.deepEqual(actsOf(gone), [HOST_ACT.closeSheet]);
});

test('move: one button per pod the player can go to, or the reason there is none', () => {
  const cx = cxOf(hostView('twelve-three-cubes-seated'));
  const [from, to] = cx.pods.map((now) => now.pod);
  const player = from.state.players[2].id;
  const sheet = fixSheet(cx, { kind: 'move', podId: from.id, playerId: player });
  check(sheet, 'move');
  wayBack(sheet, 'move');
  const said = text(sheet);
  assert.ok(said.includes(`Move ${cx.names.players.get(player)} to another pod`) && said.includes(L.moveBody));
  assert.ok(said.includes(`Pod ${to.table}, ${cx.names.cubes.get(to.cubeId)}, ${to.state.players.length} players`));
  assert.deepEqual(actsOf(sheet), [HOST_ACT.moveTo, HOST_ACT.closeSheet]);
  assert.ok(sheet?.html.includes(`data-act="${HOST_ACT.moveTo}" data-id="${to.id}" data-pod="${from.id}" data-player="${player}"`));

  const three = cxOf(hostView('three-pods'));
  const late = fixSheet(three, { kind: 'move', podId: three.pods[1].pod.id, playerId: three.pods[1].pod.state.players[0].id });
  check(late, 'move after a round');
  wayBack(late, 'move after a round');
  assert.ok(text(late).includes(HOST_PAGE_MESSAGES.started));
  assert.deepEqual(actsOf(late), [HOST_ACT.closeSheet]);

  const stranger = fixSheet(cx, { kind: 'move', podId: from.id, playerId: to.state.players[0].id });
  assert.ok(text(stranger).includes('is no longer at this pod'));
  assert.deepEqual(actsOf(stranger), [HOST_ACT.closeSheet]);
  assert.ok(text(fixSheet(cx, { kind: 'move', podId: 'nope', playerId: player })).includes(L.podGone));
});

test('re-pair: tick rows, the two ways to pair, the preview, and Re-pair off until the preview is ready', () => {
  const snapshot = hostView('contested-round');
  const pod = snapshot.pods[0];
  const { open } = repairCandidates(pod);
  const [first, second] = open;
  const name = (id: string | null) => namesOf(snapshot).players.get(id ?? '') ?? '';
  const draw = (repair: RepairDraft | null) => {
    const sheet = fixSheet(cxOf(snapshot, { repair }), { kind: 'repair', podId: pod.id, round: 1 });
    check(sheet, 'repair');
    wayBack(sheet, 'repair');
    return sheet;
  };
  const off = (sheet: Safe | null): boolean => new RegExp(`data-act="${HOST_ACT.repairYes}"[^>]*aria-disabled="true"`).test(sheet?.html ?? '');

  // Nothing ticked: a hint, not a refusal, and Re-pair is off.
  const start = draw(null);
  const said = text(start);
  assert.ok(said.includes(`Re-pair round 1 at pod ${pod.table}`) && said.includes(L.repairBody) && said.includes(L.openHead) && said.includes(L.tickFirst));
  assert.ok(!said.includes(L.lateHead), 'nobody came late');
  assert.equal((start?.html.match(/role="checkbox" aria-checked="false"/g) ?? []).length, open.length);
  assert.ok(start?.html.includes(`data-act="${HOST_ACT.repairToggle}" data-player="${first.a}" data-value="reopen"`));
  assert.ok(start?.html.includes(`aria-pressed="true" data-act="${HOST_ACT.repairMode}" data-value="auto"`) && start.html.includes(`aria-pressed="false" data-act="${HOST_ACT.repairMode}" data-value="hand"`));
  assert.ok(off(start));
  assert.ok(start?.html.includes(`data-act="${HOST_ACT.repairYes}" data-pod="${pod.id}" data-round="1"`));

  // One match ticked, the engine pairs: two players have one pairing, so it is shown.
  const one = draw({ ...emptyRepair(), reopen: [first.a] });
  assert.equal((one?.html.match(/aria-checked="true"/g) ?? []).length, 1);
  assert.ok(text(one).includes(L.newHead) && !off(one));
  assert.ok(text(one).includes(`${name(first.a)} and ${name(first.b)}`) || text(one).includes(`${name(first.b)} and ${name(first.a)}`));

  // Two matches ticked, the engine pairs: the page names who is paired again and does not guess the pairs.
  const two = draw({ ...emptyRepair(), reopen: [first.a, second.a] });
  assert.ok(text(two).includes('4 players are paired again') && text(two).includes(L.later) && !text(two).includes(L.newHead) && !off(two));

  // By hand: the pool as buttons, the pick pressed, pairs with Undo, Re-pair off until everyone is paired.
  const hand = draw({ ...emptyRepair(), reopen: [first.a, second.a], hand: true, pick: first.a });
  assert.ok(text(hand).includes(L.poolHead) && text(hand).includes(L.handHint) && off(hand));
  assert.equal(actsOf(hand).filter((act) => act === HOST_ACT.repairPick).length, 4);
  assert.ok(hand?.html.includes(`aria-pressed="true" data-act="${HOST_ACT.repairPick}" data-player="${first.a}"`));
  assert.ok(!actsOf(hand).includes(HOST_ACT.repairBye), 'an even pool has no bye');
  const half = draw({ ...emptyRepair(), reopen: [first.a, second.a], hand: true, pairs: [[first.a, second.a]], pick: null });
  assert.ok(text(half).includes(L.pairsHead) && text(half).includes(`${name(first.a)} and ${name(second.a)}`) && off(half));
  assert.ok(half?.html.includes(`data-act="${HOST_ACT.repairUnpair}" data-value="0"`));
  assert.equal(actsOf(half).filter((act) => act === HOST_ACT.repairPick).length, 2);
  const full = draw({ ...emptyRepair(), reopen: [first.a, second.a], hand: true, pairs: [[first.a, second.a], [first.b as string, second.b]], pick: null });
  assert.ok(text(full).includes(L.newHead) && !off(full) && !actsOf(full).includes(HOST_ACT.repairPick));
  assert.equal(actsOf(full).filter((act) => act === HOST_ACT.repairUnpair).length, 2);

  // Pairs the engine refuses: its words for a host, and Re-pair off.
  const bad = draw({ ...emptyRepair(), reopen: [first.a, second.a], hand: true, pairs: [[first.a, second.a], [first.b as string, second.b], ['stranger', null]], pick: null });
  assert.ok(text(bad).includes(HOST_POD_MESSAGES['bad-pairs']) && off(bad));
});

test('re-pair: late players, the bye by hand, and a round that changed', () => {
  // A latecomer seated after round 1 was paired, as add-late leaves them.
  const late = hostView('latecomer');
  const walkUp = late.players.find((player) => !late.pods[0].state.players.some((seat) => seat.id === player.id));
  assert.ok(walkUp, 'the latecomer moment has a player with no seat');
  const seated = copy(late);
  seated.pods[0].state.players.push({ id: walkUp.id, seat: 7, missed: [1], droppedAfter: null });
  const first = repairCandidates(seated.pods[0]).open[0];
  const sheetOf = (repair: RepairDraft) => fixSheet(cxOf(seated, { repair }), { kind: 'repair', podId: seated.pods[0].id, round: 1 });

  const alone = sheetOf({ ...emptyRepair(), pullIn: [walkUp.id] });
  check(alone, 'repair late alone');
  assert.ok(text(alone).includes(L.lateHead) && text(alone).includes(L.lateHint) && text(alone).includes(walkUp.handle));
  assert.ok(alone?.html.includes(`aria-checked="true" data-act="${HOST_ACT.repairToggle}" data-player="${walkUp.id}" data-value="pull"`));
  assert.ok(text(alone).includes('late player a bye'), 'the engine refusal in words');
  assert.ok(/data-act="repair-yes"[^>]*aria-disabled="true"/.test(alone?.html ?? ''));

  const odd = sheetOf({ ...emptyRepair(), pullIn: [walkUp.id], reopen: [first.a], hand: true, pick: first.a });
  check(odd, 'repair odd pool');
  assert.ok(text(odd).includes(L.byeHint));
  assert.ok(actsOf(odd).includes(HOST_ACT.repairBye) && text(odd).includes(`Give ${namesOf(seated).players.get(first.a)} the bye`));
  const noPick = sheetOf({ ...emptyRepair(), pullIn: [walkUp.id], reopen: [first.a], hand: true });
  assert.ok(!actsOf(noPick).includes(HOST_ACT.repairBye), 'the bye needs a picked player');
  const withBye = sheetOf({ ...emptyRepair(), pullIn: [walkUp.id], reopen: [first.a], hand: true, pairs: [[first.a, null]], pick: null });
  check(withBye, 'repair with a bye');
  assert.ok(text(withBye).includes(`${namesOf(seated).players.get(first.a)} has the bye`));

  // The round moved on, the pod finished or went away: words and the way out.
  for (const [where, snap, round] of [
    ['another round', seated, 2],
    ['every result in', hostView('three-pods-done'), 3],
    ['closed', hostView('closed'), 3],
  ] as const) {
    const sheet = fixSheet(cxOf(snap), { kind: 'repair', podId: snap.pods[0].id, round });
    check(sheet, `repair ${where}`);
    wayBack(sheet, `repair ${where}`);
    assert.ok(text(sheet).includes(L.repairGone), where);
    assert.deepEqual(actsOf(sheet), [HOST_ACT.closeSheet], where);
  }
  assert.ok(text(fixSheet(cxOf(seated), { kind: 'repair', podId: 'nope', round: 1 })).includes(L.podGone));
});

test('seat order: the draft order with Up and Down, Save off until something moved', () => {
  const snapshot = hostView('seated');
  const pod = snapshot.pods[0];
  const order = seatOrder(pod);
  const same = fixSheet(cxOf(snapshot), { kind: 'reseat', podId: pod.id });
  check(same, 'reseat');
  wayBack(same, 'reseat');
  assert.ok(text(same).includes(`Seat order at pod ${pod.table}`) && text(same).includes(L.reseatBody));
  assert.equal(actsOf(same).filter((act) => act === HOST_ACT.reseatUp).length, order.length);
  assert.equal(actsOf(same).filter((act) => act === HOST_ACT.reseatDown).length, order.length);
  // Off with aria-disabled, never `disabled`: the focus stays on the pressed player's own button at either end.
  assert.equal((same?.html.match(/class="dr-h-fix-step"[^>]* aria-disabled="true">/g) ?? []).length, 2, 'Up at the top and Down at the bottom are off');
  assert.ok(!/class="dr-h-fix-step"[^>]* disabled/.test(same?.html ?? ''));
  assert.ok(new RegExp(`data-act="${HOST_ACT.reseatUp}" data-player="${order[0]}"[^>]* aria-disabled="true">`).test(same?.html ?? ''));
  assert.ok(new RegExp(`data-act="${HOST_ACT.reseatSave}" data-pod="${pod.id}" aria-disabled="true"`).test(same?.html ?? ''), 'nothing moved yet');

  const moved = [order[1], order[0], ...order.slice(2)];
  const sheet = fixSheet(cxOf(snapshot, { reseat: moved }), { kind: 'reseat', podId: pod.id });
  check(sheet, 'reseat moved');
  const rows = [...(sheet?.html ?? '').matchAll(/data-act="reseat-up" data-player="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(rows, moved, 'the rows follow the draft');
  assert.ok(!/data-act="reseat-save"[^>]*aria-disabled/.test(sheet?.html ?? ''));
  const names = namesOf(snapshot);
  assert.ok(sheet?.html.includes(`aria-label="Move ${names.players.get(order[0])} up"`) && sheet.html.includes(`aria-label="Move ${names.players.get(order[0])} down"`));

  for (const name of ['round-1-open', 'closed']) {
    const snap = hostView(name);
    const no = fixSheet(cxOf(snap), { kind: 'reseat', podId: snap.pods[0].id });
    check(no, `reseat ${name}`);
    wayBack(no, `reseat ${name}`);
    assert.ok(text(no).includes(L.reseatNo));
    assert.deepEqual(actsOf(no), [HOST_ACT.closeSheet]);
  }
  assert.ok(text(fixSheet(cxOf(snapshot), { kind: 'reseat', podId: 'nope' })).includes(L.podGone));
});

test('rename: the sheet holds the form part, and the field part reads UI state only', () => {
  const snapshot = hostView('round-1-open');
  const player = snapshot.players[1];
  const sheet: HostSheet = { kind: 'rename', playerId: player.id };
  const body = fixSheet(cxOf(snapshot, { sheet }), sheet);
  check(body, 'rename');
  wayBack(body, 'rename');
  assert.ok(text(body).includes(`Rename ${player.handle}`) && text(body).includes(L.renameBody));
  assert.ok(body?.html.includes('data-part="sheet.form"'), 'the holder of the nested part');
  assert.ok(!body?.html.includes('<input'), 'the field is in its own part');
  assert.deepEqual(actsOf(body), [HOST_ACT.closeSheet, HOST_ACT.renameSave]);
  assert.ok(body?.html.includes(`data-act="${HOST_ACT.renameSave}" data-player="${player.id}"`));

  const form = fixForm(modelOf(snapshot, { sheet, form: { renameHandle: 'Juni' } }));
  check(form, 'rename form');
  assert.ok(form?.html.includes('data-field="renameHandle"') && form.html.includes('value="Juni"') && form.html.includes(`maxlength="${DRAFT_LIMITS.handle.max}"`));
  assert.ok(!form?.html.includes('aria-invalid'));
  const refused = fixForm(modelOf(snapshot, { sheet, form: { renameHandle: 'Rook' }, formError: { field: 'renameHandle', words: 'Someone here already has that name.' } }));
  check(refused, 'rename form refused');
  assert.ok(refused?.html.includes('aria-invalid="true"') && text(refused).includes('Someone here already has that name.'));
  assert.ok(!fixForm(modelOf(snapshot, { sheet, form: {}, formError: { field: 'setTitle', words: 'Not this field.' } }))?.html.includes('aria-invalid'), 'a refusal of another field');
  assert.equal(fixForm(modelOf(snapshot, { sheet }))?.html.includes('value=""'), true, 'no form yet reads as empty');

  // Only the snapshot changes: the field part is the same markup, so a poll never replaces a field in use.
  const ui: Partial<HostUi> = { sheet, form: { renameHandle: 'Juni' } };
  const before = fixForm(modelOf(snapshot, ui))?.html;
  for (const other of MOMENTS) assert.equal(fixForm(modelOf(other.views.host, ui))?.html, before, other.name);
  const renamed = copy(snapshot);
  renamed.players[1].handle = 'Someone Else';
  renamed.version += 5;
  assert.equal(fixForm(modelOf(renamed, ui))?.html, before);

  // No part outside the rename sheet.
  assert.equal(fixForm(modelOf(snapshot)), null);
  assert.equal(fixForm(modelOf(snapshot, { sheet: { kind: 'reseat', podId: '1' }, form: { renameHandle: 'x' } })), null);

  // In the fix window too; a player who left gets words and the way out.
  const closed = hostView('closed');
  assert.ok(actsOf(fixSheet(cxOf(closed), { kind: 'rename', playerId: closed.players[0].id })).includes(HOST_ACT.renameSave));
  const gone = fixSheet(cxOf(snapshot), { kind: 'rename', playerId: 'stranger' });
  wayBack(gone, 'rename gone');
  assert.ok(text(gone).includes(L.playerGone));
  assert.deepEqual(actsOf(gone), [HOST_ACT.closeSheet]);
});

test('take out: the confirm names the player and the pod and says they go back to waiting', () => {
  const cx = cxOf(hostView('seated'));
  const pod = cx.pods[0].pod;
  const player = pod.state.players[3].id;
  const name = cx.names.players.get(player);
  const words = fixConfirm(cx, HOST_ACT.takeOutYes, { pod: pod.id, player });
  assert.ok(words);
  assert.equal(words.head, `Take ${name} out of pod ${pod.table}?`);
  assert.ok(words.body.includes(`${name} goes back to waiting for a seat.`) && words.body.includes('round 1'));
  assert.equal(words.yes, L.takeOutYes);
  for (const line of [words.head, words.body, words.yes]) assert.ok(!DASH.test(line) && !/\bthe host\b|\btable\b/i.test(line));
  assert.equal(fixConfirm(cx, HOST_ACT.undoRoundYes, { pod: pod.id }), null, 'not a fix act');
  assert.equal(fixConfirm(cx, HOST_ACT.takeOut, { pod: pod.id, player }), null, 'only the yes act has words');
  assert.equal(fixConfirm(cx, HOST_ACT.takeOutYes, {})?.head, 'Take this player out of the pod?');
});

test('any other sheet is not a fix sheet', () => {
  const cx = cxOf(hostView('seated'));
  for (const sheet of [{ kind: 'link' }, { kind: 'cohost' }, { kind: 'settings' }, { kind: 'lineup', flightId: '1' }, { kind: 'player', playerId: '1' }] as HostSheet[]) assert.equal(fixSheet(cx, sheet), null, sheet.kind);
});

// ---------- every moment, hostile names, frozen ----------

/** Everything this lane can draw for one context, with every sheet in a few states. */
function everything(cx: HostCx): Safe[] {
  const out: (Safe | null)[] = [];
  for (const now of cx.pods) {
    const pod = now.pod;
    out.push(...fixTools(cx, now));
    for (const player of pod.state.players) out.push(seatRowTools(cx, now, player.id));
    const some = pod.state.players[0]?.id ?? 'none';
    const round = pod.state.rounds.length;
    const open = repairCandidates(pod).open;
    const drafts: (RepairDraft | null)[] = [null, { ...emptyRepair(), reopen: open.map((m) => m.a) }, { ...emptyRepair(), reopen: open.map((m) => m.a), hand: true, pick: open[0]?.a ?? null }];
    for (const repair of drafts) out.push(fixSheet({ ...cx, model: { ...cx.model, ui: { ...cx.model.ui, repair } } }, { kind: 'repair', podId: pod.id, round }));
    out.push(fixSheet(cx, { kind: 'pod-cube', podId: pod.id }), fixSheet(cx, { kind: 'move', podId: pod.id, playerId: some }), fixSheet(cx, { kind: 'reseat', podId: pod.id }));
    const words = fixConfirm(cx, HOST_ACT.takeOutYes, { pod: pod.id, player: some });
    if (words !== null) out.push(fixSheetWords(words));
  }
  for (const player of cx.snap.players.slice(0, 3)) {
    out.push(renameItem(cx, player.id), fixSheet(cx, { kind: 'rename', playerId: player.id }));
  }
  out.push(fixForm({ ...cx.model, ui: { ...cx.model.ui, sheet: { kind: 'rename', playerId: cx.snap.players[0]?.id ?? '1' }, form: { renameHandle: cx.snap.players[0]?.handle ?? '' } } }));
  return out.filter((part): part is Safe => part !== null);
}

/** Confirm words as the confirm sheet shows them: text only, so they are checked as text. */
function fixSheetWords(words: { head: string; body: string; yes: string }): Safe {
  const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  return { html: `<p>${esc(words.head)}</p><p>${esc(words.body)}</p><p>${esc(words.yes)}</p>` };
}

test('every recorded host moment draws clean, in the house style', () => {
  let drawn = 0;
  for (const m of MOMENTS) {
    if (m.views.host.host === null || m.views.host.host === undefined) continue;
    for (const part of everything(cxOf(m.views.host))) {
      check(part, m.name);
      drawn += 1;
    }
  }
  assert.ok(drawn > 100, 'the moments drew something');
});

test('poisoned names stay escaped in every fix view', () => {
  for (const name of ['seated', 'round-1-open', 'three-pods', 'twelve-three-cubes-seated', 'latecomer', 'closed']) {
    const hostile = poisonNames(hostView(name));
    const parts = everything(cxOf(hostile));
    assert.ok(parts.length > 0);
    for (const part of parts) check(part, `poisoned ${name}`, true);
    assert.ok(parts.some((part) => part.html.includes('&lt;script&gt;')), `${name}: the hostile name is shown as text`);
  }
  const hostile = poisonNames(hostView('round-1-open'));
  const form = fixForm(modelOf(hostile, { sheet: { kind: 'rename', playerId: '1' }, form: { renameHandle: POISON_MARK }, formError: { field: 'renameHandle', words: POISON_MARK } }));
  check(form, 'poisoned form', true);
  assert.ok(form?.html.includes('&lt;script&gt;'));
});

test('nothing is drawn on a frozen draft', () => {
  // Host links stop at the freeze, so a frozen snapshot has no host part; the views are held to the rule all the same.
  const frozen = copy(hostView('closed'));
  frozen.draft.status = 'frozen';
  const cx = cxOf(frozen);
  const pod = cx.pods[0].pod;
  assert.deepEqual(fixTools(cx, cx.pods[0]), []);
  for (const player of pod.state.players) assert.equal(seatRowTools(cx, cx.pods[0], player.id), null);
  assert.equal(renameItem(cx, frozen.players[0].id), null);
  for (const sheet of [
    { kind: 'pod-cube', podId: pod.id },
    { kind: 'move', podId: pod.id, playerId: pod.state.players[0].id },
    { kind: 'repair', podId: pod.id, round: 3 },
    { kind: 'reseat', podId: pod.id },
    { kind: 'rename', playerId: frozen.players[0].id },
  ] as HostSheet[]) {
    const body = fixSheet(cx, sheet);
    wayBack(body, `frozen ${sheet.kind}`);
    assert.deepEqual(actsOf(body), [HOST_ACT.closeSheet], `frozen ${sheet.kind}: only the way out`);
  }
});
