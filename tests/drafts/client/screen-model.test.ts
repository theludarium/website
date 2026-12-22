// What the big screen works out from its model: the door a link carries, the scene, a panel per pod, the page on
// show, the door view, the "Updated" words and the chime. Drawn from the recorded moments, with a few built rooms
// for 5 and 9 pods. Spec: docs/drafts/PAGES.md section 10.1.
// Run: node --test tests/drafts/client/screen-model.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCREEN } from '../../../src/lib/drafts/client/app.ts';
import { moment, MOMENTS } from '../../../src/lib/drafts/client/fixtures.ts';
import type { ScreenModel, ScreenUi, Trouble } from '../../../src/lib/drafts/client/model.ts';
import { draftLink, joinLink, readRoute, screenLink } from '../../../src/lib/drafts/client/route.ts';
import { doorFromSecrets, freshText, pastClose, podFinal, screenDoor, screenPage, screenPanels, screenScene, screenTurn, timeUps } from '../../../src/lib/drafts/client/screen-model.ts';
import type { ScreenPanel } from '../../../src/lib/drafts/client/screen-model.ts';
import type { ScreenDoor } from '../../../src/lib/drafts/client/store.ts';
import type { PodView, Snapshot } from '../../../src/lib/drafts/shared.ts';

const ORIGIN = 'https://theludarium.com';
const SLUG = 'K7M2QX9BTW';
const KEY = 'AbCdEfGhIjKlMnOpQrStUv';
const CODE = 'K7M2Q';
const UI: ScreenUi = { started: true, sound: true, code: '', fieldError: null, busy: false, hold: null, later: false };

type Over = { slug?: string | null; pinned?: string | null; trouble?: Trouble | null; door?: ScreenDoor | null; doorState?: 'ok' | 'changed'; nowMs?: number };

function modelOf(snapshot: Snapshot | null, over: Over = {}): ScreenModel {
  const nowMs = over.nowMs ?? (snapshot === null ? 1_800_000_000_000 : Date.parse(snapshot.now));
  return {
    slug: over.slug === undefined ? (snapshot?.draft.slug ?? SLUG) : over.slug,
    pinned: over.pinned ?? null,
    snapshot,
    trouble: over.trouble ?? null,
    ui: UI,
    net: { conn: 'ok', lastGoodAt: nowMs - 6000 },
    offsetMs: 0,
    nowMs,
    origin: ORIGIN,
    door: over.door ?? null,
    doorState: over.doorState ?? 'ok',
    library: null,
  };
}

/** A room of `n` pods, cut from the three pod night: the same pods again with new ids and table numbers. */
function roomOf(n: number): Snapshot {
  const base = moment('three-pods').views.stranger;
  const pods: PodView[] = [];
  for (let i = 0; i < n; i += 1) pods.push({ ...base.pods[i % base.pods.length], id: `pod${String(i + 1).padStart(13, '0')}`, table: i + 1 });
  return { ...base, pods };
}

test('the door of a screen link needs a code, and the key is kept only when it is a key', () => {
  const full = readRoute(new URL(screenLink(ORIGIN, SLUG, KEY, CODE)).hash);
  assert.deepEqual(doorFromSecrets(full.secrets), { key: KEY, code: CODE });
  assert.deepEqual(doorFromSecrets({ doorCode: 'k7m2q' }), { key: null, code: CODE });
  assert.deepEqual(doorFromSecrets({ doorCode: CODE, doorKey: 'short' }), { key: null, code: CODE });
  assert.equal(doorFromSecrets({ doorKey: KEY }), null, 'a key with no code is no screen door');
  assert.equal(doorFromSecrets({}), null);
  assert.equal(doorFromSecrets({ doorCode: 'nope!' }), null);
  assert.equal(doorFromSecrets({ doorCode: CODE, hostToken: 'x'.repeat(43) })?.key, null, 'a host token is never part of a door');
});

test('the scene follows the night', () => {
  assert.equal(screenScene(modelOf(null, { slug: null })), 'start');
  assert.equal(screenScene(modelOf(null, { slug: null, trouble: 'unavailable' })), 'start', 'no draft named is always the start view');
  assert.equal(screenScene(modelOf(null)), 'opening');
  for (const why of ['gone', 'not-set-up', 'preview', 'unavailable'] as const) assert.equal(screenScene(modelOf(null, { trouble: why })), 'trouble');
  const seated = moment('seated').views.stranger;
  assert.equal(screenScene(modelOf(seated, { trouble: 'unavailable' })), 'pods', 'a rest keeps the view that is on screen');
  assert.equal(screenScene(modelOf(seated, { trouble: 'gone' })), 'trouble');

  const want: Record<string, string> = {
    lobby: 'lobby',
    'rankings-in': 'lobby',
    seated: 'pods',
    'round-1-open': 'pods',
    drop: 'pods',
    'round-3-done': 'pods',
    finished: 'final',
    closed: 'final',
    frozen: 'final',
    'three-pods': 'pods',
    'three-pods-done': 'final',
    flagged: 'pods',
  };
  for (const [name, scene] of Object.entries(want)) {
    for (const viewer of ['stranger', 'host'] as const) assert.equal(screenScene(modelOf(moment(name).views[viewer])), scene, `${name} as ${viewer}`);
  }
  for (const m of MOMENTS) assert.ok(['lobby', 'pods', 'final'].includes(screenScene(modelOf(m.views.stranger))), m.name);
  const closedEarly: Snapshot = { ...moment('lobby').views.stranger, draft: { ...moment('lobby').views.stranger.draft, status: 'closed', doorOpen: false } };
  assert.equal(screenScene(modelOf(closedEarly)), 'final', 'a draft closed before seats is over, not a lobby');
});

test('each pod follows itself: seats, then its latest round, then its standings', () => {
  const kinds = (name: string): string[] => screenPanels(moment(name).views.stranger, null).map((panel) => `${panel.kind}:${panel.round}`);
  assert.deepEqual(kinds('lobby'), []);
  assert.deepEqual(kinds('seated'), ['seats:null']);
  assert.deepEqual(kinds('round-1-open'), ['round:1']);
  assert.deepEqual(kinds('drop'), ['round:2']);
  assert.deepEqual(kinds('round-3-done'), ['round:3']);
  assert.deepEqual(kinds('finished'), ['standings:null']);
  assert.deepEqual(kinds('closed'), ['standings:null']);
  assert.deepEqual(kinds('three-pods'), ['round:1', 'seats:null', 'round:1'], 'three pods at three points of the night');
  assert.deepEqual(kinds('three-pods-done'), ['standings:null', 'standings:null', 'standings:null']);
  assert.deepEqual(kinds('flagged'), ['seats:null', 'round:1']);
  const view = moment('three-pods').views.stranger;
  assert.deepEqual(screenPanels(view, null).map((panel) => panel.pod.table), [1, 2, 3], 'by table');
  const shuffled = { ...view, pods: [view.pods[2], view.pods[0], view.pods[1]] };
  assert.deepEqual(screenPanels(shuffled, null).map((panel) => panel.pod.table), [1, 2, 3]);
});

test('p= pins one pod, and a pod id that is gone shows them all', () => {
  const view = moment('three-pods').views.stranger;
  const second = view.pods[1];
  const pinned = screenPanels(view, second.id);
  assert.equal(pinned.length, 1);
  assert.equal(pinned[0].pod.id, second.id);
  assert.equal(pinned[0].kind, 'seats');
  assert.equal(screenPanels(view, 'not-a-pod-here').length, 3);
});

test('up to four pods share one page, and more turn in pages of four by the clock', () => {
  assert.equal(SCREEN.podsPerPage, 4);
  const panels = (n: number): ScreenPanel[] => screenPanels(roomOf(n), null);
  for (const n of [0, 1, 2, 3, 4]) {
    const page = screenPage(panels(n), 123_456_789);
    assert.deepEqual([page.shown.length, page.page, page.pages], [n, 0, 1], `${n} pods`);
  }
  const five = panels(5);
  assert.deepEqual(screenPage(five, 0).shown.map((panel) => panel.pod.table), [1, 2, 3, 4]);
  assert.deepEqual(screenPage(five, SCREEN.pageMs - 1).page, 0);
  const second = screenPage(five, SCREEN.pageMs);
  assert.deepEqual([second.page, second.pages, second.shown.map((panel) => panel.pod.table)], [1, 2, [5]]);
  assert.equal(screenPage(five, SCREEN.pageMs * 2).page, 0, 'the pages come round again');

  const nine = panels(9);
  const seen: number[] = [];
  for (let turn = 0; turn < 3; turn += 1) {
    const page = screenPage(nine, 1_800_000_000_000 - (1_800_000_000_000 % (SCREEN.pageMs * 3)) + turn * SCREEN.pageMs);
    assert.equal(page.pages, 3);
    assert.equal(page.page, turn);
    seen.push(...page.shown.map((panel) => panel.pod.table));
  }
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7, 8, 9], 'every pod has its turn, once');
  assert.equal(screenPage(nine, Number.NaN).page, 0);
  // Two screens in one room read the same clock, so they turn together.
  assert.deepEqual(screenPage(nine, 987_654_321_000), screenPage(nine, 987_654_321_000));
});

test('the door: the host link in this browser first, then the stored door, then none', () => {
  const stranger = moment('lobby').views.stranger;
  const host = moment('lobby').views.host;
  const slug = stranger.draft.slug;
  assert.deepEqual(screenDoor(modelOf(stranger)), { state: 'none' });
  assert.deepEqual(screenDoor(modelOf(null)), { state: 'none' });

  const keyed = screenDoor(modelOf(stranger, { door: { key: KEY, code: CODE } }));
  assert.deepEqual(keyed, { state: 'open', link: joinLink(ORIGIN, slug, KEY), code: CODE, oneScan: true });
  const typed = screenDoor(modelOf(stranger, { door: { key: null, code: CODE } }));
  assert.deepEqual(typed, { state: 'open', link: draftLink(ORIGIN, slug), code: CODE, oneScan: false });
  assert.ok(typed.state === 'open' && !typed.link.includes('k=') && !typed.link.includes(CODE), 'the plain link holds no key and no code');

  const hostDoor = host.host?.door;
  assert.ok(hostDoor && hostDoor.key !== null && hostDoor.code !== null);
  const live = screenDoor(modelOf(host, { door: { key: KEY, code: CODE }, doorState: 'changed' }));
  assert.deepEqual(live, { state: 'open', link: joinLink(ORIGIN, slug, hostDoor.key), code: hostDoor.code, oneScan: true }, 'the host door wins, and it is never "changed"');

  assert.deepEqual(screenDoor(modelOf(stranger, { door: { key: KEY, code: CODE }, doorState: 'changed' })), { state: 'changed' });
  assert.deepEqual(screenDoor(modelOf(stranger, { door: null, doorState: 'changed' })), { state: 'none' });
});

test('the door: shut reads shut, and a draft that is over has no door', () => {
  const open = moment('lobby').views.stranger;
  const shut: Snapshot = { ...open, draft: { ...open.draft, doorOpen: false } };
  assert.deepEqual(screenDoor(modelOf(shut, { door: { key: KEY, code: CODE } })), { state: 'shut', code: CODE });
  assert.deepEqual(screenDoor(modelOf(shut)), { state: 'shut', code: null });
  assert.deepEqual(screenDoor(modelOf(shut, { door: { key: KEY, code: CODE }, doorState: 'changed' })), { state: 'shut', code: CODE }, 'shut is said before changed');
  const host = moment('lobby').views.host;
  const hostShut: Snapshot = { ...host, host: host.host === null ? null : { ...host.host, door: { ...host.host.door, open: false } } };
  assert.equal(screenDoor(modelOf(hostShut)).state, 'shut');
  for (const name of ['closed', 'frozen']) {
    for (const viewer of ['stranger', 'host'] as const) assert.deepEqual(screenDoor(modelOf(moment(name).views[viewer], { door: { key: KEY, code: CODE } })), { state: 'over' }, `${name} ${viewer}`);
  }
});

test('"Updated 6 s ago": just now, seconds to 90, then minutes', () => {
  const now = 1_800_000_000_000;
  assert.equal(freshText(now - 6000, now), 'Updated 6 s ago');
  assert.equal(freshText(now, now), 'Updated just now');
  assert.equal(freshText(now - 1999, now), 'Updated just now');
  assert.equal(freshText(now + 5000, now), 'Updated just now', 'a clock that ran back never reads a minus');
  assert.equal(freshText(now - 2000, now), 'Updated 2 s ago');
  assert.equal(freshText(now - 90_000, now), 'Updated 90 s ago');
  assert.equal(freshText(now - 91_000, now), 'Updated 1 min ago');
  assert.equal(freshText(now - 120_000, now), 'Updated 2 min ago');
  assert.equal(freshText(now - 59 * 60_000, now), 'Updated 59 min ago');
  assert.equal(freshText(now - 60 * 60_000, now), 'Updated over an hour ago');
  assert.equal(freshText(null, now), 'Not updated yet');
  assert.equal(freshText(Number.NaN, now), 'Not updated yet');
});

test('the chime rings once, when a clock seen running reaches time, and never on first sight', () => {
  const view = moment('round-1-open').views.stranger;
  const pod = view.pods[0];
  assert.equal(pod.timer.state, 'running');
  const endsAt = Date.parse(pod.timer.endsAt as string);

  const first = timeUps({}, view, 0, endsAt - 5000);
  assert.deepEqual(first, { states: { [pod.id]: 'running' }, ring: false });
  const second = timeUps(first.states, view, 0, endsAt - 1000);
  assert.equal(second.ring, false);
  const third = timeUps(second.states, view, 0, endsAt + 10);
  assert.deepEqual(third, { states: { [pod.id]: 'time' }, ring: true });
  const fourth = timeUps(third.states, view, 0, endsAt + 1010);
  assert.equal(fourth.ring, false, 'it rings once');

  assert.equal(timeUps({}, view, 0, endsAt + 60_000).ring, false, 'a pod first seen at time never rings');
  assert.equal(timeUps({ [pod.id]: 'paused' }, view, 0, endsAt + 10).ring, false, 'only running to time rings');
  assert.equal(timeUps({ other: 'running' }, view, 0, endsAt + 10).ring, false, 'another pod running does not ring for this one');
  // The offset moves the server's clock, not the device's.
  assert.equal(timeUps({ [pod.id]: 'running' }, view, 20_000, endsAt - 10_000).ring, true);

  const paused = moment('drop').views.stranger;
  assert.deepEqual(Object.values(timeUps({}, paused, 0, Date.parse(paused.now)).states), ['paused']);
  const three = moment('three-pods').views.stranger;
  const ends = three.pods.map((item) => Date.parse(item.timer.endsAt as string));
  const before = timeUps({}, three, 0, Math.min(...ends) - 1000);
  assert.equal(Object.keys(before.states).length, 3);
  assert.equal(timeUps(before.states, three, 0, Math.max(...ends) + 10).ring, true, 'pods that reach time in the same second ring as one');
  assert.deepEqual(timeUps({}, moment('lobby').views.stranger, 0, 0), { states: {}, ring: false });
});

// ---------- review fixes ----------

/** The finished night with a second flight added in the given state: flight 1's pods are done, nothing of flight 2 has fired. */
function betweenFlights(status: 'open' | 'staged' | 'running' | 'finished'): Snapshot {
  const done = moment('three-pods-done').views.stranger;
  return { ...done, flights: [...done.flights, { id: '2', number: 2, status, entered: 5, ballots: 2 }], standingsFinal: false };
}

test('between flights the room gets its lobby back: "final" waits until no flight is open or staged', () => {
  assert.equal(screenScene(modelOf(moment('three-pods-done').views.stranger)), 'final');
  assert.equal(screenScene(modelOf(betweenFlights('open'))), 'lobby', 'flight 1 done, flight 2 open');
  assert.equal(screenScene(modelOf(betweenFlights('staged'))), 'lobby', 'flight 1 done, flight 2 planned');
  assert.equal(screenScene(modelOf(betweenFlights('finished'))), 'final');
  // A closed draft is over whatever its flights say.
  const closed: Snapshot = { ...betweenFlights('open'), draft: { ...betweenFlights('open').draft, status: 'closed', doorOpen: false } };
  assert.equal(screenScene(modelOf(closed)), 'final');
  // A pod still playing keeps the pods on screen even with another flight open.
  const playing = moment('three-pods').views.stranger;
  assert.equal(screenScene(modelOf({ ...playing, flights: [...playing.flights, { id: '2', number: 2, status: 'open', entered: 3, ballots: 0 }] })), 'pods');
});

test('only a finished pod is final', () => {
  for (const pod of moment('three-pods-done').views.stranger.pods) assert.equal(podFinal(pod), true);
  for (const pod of moment('round-1-open').views.stranger.pods) assert.equal(podFinal(pod), false);
});

test('a pinned screen rings for its own pod only', () => {
  const view = moment('three-pods').views.stranger;
  const running = view.pods.filter((pod) => pod.timer.state === 'running');
  assert.ok(running.length >= 2, 'the fixture has two running clocks');
  const [mine, other] = running;
  // Only the other pod's clock runs out.
  const otherEnds = Date.parse(other.timer.endsAt as string);
  const late: Snapshot = { ...view, pods: view.pods.map((pod) => (pod.id === mine.id ? { ...pod, timer: { ...pod.timer, endsAt: new Date(otherEnds + 600_000).toISOString() } } : pod)) };
  const all = timeUps(timeUps({}, late, 0, otherEnds - 1000).states, late, 0, otherEnds + 10);
  assert.equal(all.ring, true, 'a screen that shows every pod rings');
  const before = timeUps({}, late, 0, otherEnds - 1000, mine.id);
  assert.deepEqual(Object.keys(before.states), [mine.id], 'a pinned screen watches its pod only');
  assert.equal(timeUps(before.states, late, 0, otherEnds + 10, mine.id).ring, false, 'another pod at time is silent here');
  const own = timeUps({}, late, 0, otherEnds - 1000, other.id);
  assert.equal(timeUps(own.states, late, 0, otherEnds + 10, other.id).ring, true, 'its own pod rings');
  const gone = timeUps({}, late, 0, otherEnds - 1000, 'no-such-pod');
  assert.equal(Object.keys(gone.states).length, late.pods.length, 'a pinned id that is gone watches them all, as the view shows them all');
});

test('the turn of the pages: the same on every screen, and a held page stays put', () => {
  const base = 1_800_000_000_000 - (1_800_000_000_000 % SCREEN.pageMs);
  assert.equal(screenTurn(base + SCREEN.pageMs, null), screenTurn(base, null) + 1);
  assert.equal(screenTurn(base + SCREEN.pageMs - 1, null), screenTurn(base, null));
  assert.equal(screenTurn(base + 10 * SCREEN.pageMs, base), screenTurn(base, null), 'held at the tap');
  assert.equal(screenTurn(Number.NaN, null), 0);
  assert.equal(screenTurn(0, null), 0);
});

test('past its closing time a live snapshot has no door: an old tab never reads "new code"', () => {
  const view = moment('lobby').views.stranger;
  const closes = Date.parse(view.draft.closesAt);
  assert.equal(pastClose(view, closes - 1), false);
  assert.equal(pastClose(view, closes), true);
  assert.equal(pastClose({ ...view, draft: { ...view.draft, closesAt: 'nonsense' } }, closes), false);
  const door = { key: KEY, code: CODE };
  assert.equal(screenDoor(modelOf(view, { door, nowMs: closes - 1 })).state, 'open');
  assert.deepEqual(screenDoor(modelOf(view, { door, nowMs: closes + 1 })), { state: 'over' });
  assert.deepEqual(screenDoor(modelOf(view, { door, doorState: 'changed', nowMs: closes + 1 })), { state: 'over' });
});
