// The M2 night: every host action of milestone 2 sent through the real `openSession`, by the pages' own body
// builders, to the real route handlers, with two hosts at one draft. For each 409 flow the spec lists, both hosts
// stand on the same version, one lands a write and the other sends from the old view: the second is refused, is
// not sent again by itself, shows the latest draft, and lands when sent again. Also: a link turned off under a
// co-host, the take-over with the host key, a player's own rename and leave, and a delete seen from two hosts.
// The room (devices, cookies, the fetch stand-in, the timers) is tests/drafts/client/room.ts.
// Players and Cubes are invented. Spec: docs/drafts/PAGES.md sections 4.6, 4.7, 6, 12.1 and 13.3.
// Run: node --test tests/drafts/client/client-flow-m2.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ballotBody,
  closeBody,
  cohostBody,
  createBody,
  deleteBody,
  editSeatingBody,
  fireBody,
  flightOverridesBody,
  joinBody,
  leaveBody,
  moveToPodBody,
  removeFromPodBody,
  renameBody,
  renamePlayerBody,
  repairBody,
  reportBody,
  rescueBody,
  reseatBody,
  revokeBody,
  setPodCubeBody,
  settingsBody,
  stageBody,
  startRoundBody,
} from '../../../src/lib/drafts/client/actions.ts';
import type { HostBody } from '../../../src/lib/drafts/client/actions.ts';
import { emptyRepair, repairPreview, repairRound, seatOrder, toggleRepair, trimRepair } from '../../../src/lib/drafts/client/host-fixes.ts';
import { closeChoices, defaultCohostLabel } from '../../../src/lib/drafts/client/host-links.ts';
import { flagItems, logLines } from '../../../src/lib/drafts/client/host-log.ts';
import { addEdits, locksWith, planModel } from '../../../src/lib/drafts/client/host-plan.ts';
import type { NewModel, Settled } from '../../../src/lib/drafts/client/model.ts';
import { createDraft, rescueDraft } from '../../../src/lib/drafts/client/runner.ts';
import type { Session } from '../../../src/lib/drafts/client/runner.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import type { HostFlightView, HostView, Snapshot } from '../../../src/lib/drafts/shared.ts';
import { HOST_KEY, LIBRARY, world } from '../helpers.ts';
import { advance, bodyOf, catchUp, depsFor, deviceOf, idle, landed, openPage, refused, shown } from './room.ts';
import type { Device, Room } from './room.ts';

const HANDLES = ['Juniper', 'Okafor', 'Marisol', 'Rook', 'Sorrel', 'Kestrel', 'Fen', 'Tamsin', 'Bram', 'Odalys', 'Wick', 'Pell'] as const;

function newModel(title: string, picks: NewModel['picks']): NewModel {
  return {
    step: 'form',
    title,
    picks,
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
    library: null,
    recent: [],
    siteKey: '',
    preview: true,
    trouble: null,
  };
}

const hostOf = (session: Session): HostView => {
  const part = shown(session).host;
  assert.ok(part, 'this page shows no host part');
  return part;
};
const flightOf = (session: Session): HostFlightView => {
  const flight = hostOf(session).flights[0];
  assert.ok(flight, 'no flight');
  return flight;
};
const cubeOf = (snapshot: Snapshot, name: string): string => {
  const cube = snapshot.cubes.find((one) => one.name === name);
  assert.ok(cube, `no Cube is called ${name}`);
  return cube.id;
};

test('an M2 night with two hosts, through the real sessions and the real routes', async (t) => {
  const w = world(t);
  const room: Room = { t, w, log: [], inflight: 0, timers: [], sessions: [] };

  /**
   * Two hosts act at once. Both pages show the same version; `first` lands, then `second` sends from its old
   * view and is refused with this status and code. One POST went out for it: a refusal is not sent again by
   * itself. The one exception is a pod fix (section 6.5): after `stale` the session checks the same pod on the
   * latest draft and sends once more, so `posts` is 2 there. The page then shows the latest draft.
   */
  async function clash(what: string, first: [Session, HostBody], second: [Session, Device, HostBody], status: number, error: string, posts = 1): Promise<void> {
    await catchUp(room);
    assert.equal(shown(first[0]).version, shown(second[0]).version, `${what}: both hosts start on one version`);
    await landed(room, `${what}: the first host`, first[0].host(first[1], { label: what }));
    const from = room.log.length;
    const out = await refused(room, `${what}: the second host`, second[0].host(second[2], { label: what }), status, error);
    assert.ok(out.message.length > 0, `${what}: the refusal has words`);
    await idle(room);
    const sent = room.log.slice(from).filter((one) => one.device === second[1].name && one.method === 'POST');
    assert.equal(sent.length, posts, `${what}: the refused write went out ${posts === 1 ? 'once' : `${posts} times`}`);
    assert.deepEqual(second[0].get().outbox, [], `${what}: nothing is left to send`);
    await catchUp(room);
    assert.equal(shown(second[0]).version, shown(first[0]).version, `${what}: the second host shows the latest`);
  }

  // ----- create, and the main host's console -----
  const laptop = deviceOf(room, 'laptop');
  const create = createBody(
    newModel('Thursday Cube night', [
      { libraryId: LIBRARY.lantern.id, name: LIBRARY.lantern.name, owner: LIBRARY.lantern.owner },
      { libraryId: LIBRARY.thicket.id, name: LIBRARY.thicket.name, owner: LIBRARY.thicket.owner },
      { name: 'Hollow Crown' },
      { name: 'Saltmarsh' },
    ]),
    HOST_KEY,
    null,
    laptop.ids,
  );
  const born = await createDraft(depsFor(room, laptop, 'new'), create);
  assert.ok(born.ok, `create: ${JSON.stringify(born).slice(0, 300)}`);
  const slug = born.answer.draft.slug;
  laptop.store.setHostToken(slug, create.hostToken);
  const main = await openPage(room, laptop, slug, 'host');
  const door = { key: hostOf(main).door.key ?? '' };
  const doorCode = hostOf(main).door.code ?? '';
  assert.equal(doorCode.length, 5);

  // ----- a co-host link, made by the page's own builder, opened on a tablet -----
  const cohost = cohostBody(laptop.ids, defaultCohostLabel(hostOf(main)));
  assert.equal(cohost.action, 'cohost');
  const withLink = await landed(room, 'make a co-host link', main.host(cohost, { label: 'Make a co-host link' }));
  assert.equal(withLink.host?.links.length, 2);
  const tablet = deviceOf(room, 'tablet');
  tablet.store.setHostToken(slug, cohost.action === 'cohost' ? cohost.token : '');
  const second = await openPage(room, tablet, slug, 'host');
  assert.equal(second.get().hostPart, 'live');
  assert.equal(hostOf(second).role, 'cohost');

  // ----- settings, from two hosts at once -----
  await clash('settings', [main, bodyOf(settingsBody({ title: 'Thursday Cube night, week 2' }), 'settings')], [second, tablet, bodyOf(settingsBody({ roundMinutes: 45 }), 'settings')], 409, 'stale');
  const minutes = await landed(room, 'settings again', second.host(bodyOf(settingsBody({ roundMinutes: 45 }), 'settings'), { label: 'Change the settings' }));
  assert.deepEqual([minutes.draft.title, minutes.draft.roundMinutes], ['Thursday Cube night, week 2', 45]);

  // ----- twelve phones join and rank -----
  type Phone = { handle: string; id: string; device: Device; session: Session };
  const phones = new Map<string, Phone>();
  for (const handle of HANDLES) {
    const device = deviceOf(room, `phone-${handle}`);
    const session = await openPage(room, device, slug, 'player');
    const joined = await landed(room, `${handle} joins`, session.player(joinBody(door, handle, device.ids), { label: `Join as ${handle}` }));
    assert.ok(joined.me);
    phones.set(handle, { handle, id: joined.me.playerId, device, session });
  }
  const phone = (handle: string): Phone => {
    const found = phones.get(handle);
    assert.ok(found, `no phone for ${handle}`);
    return found;
  };
  await catchUp(room);
  const cubes = shown(main).cubes.map((cube) => cube.id);
  // A ranking waits out a short delay before it goes, so a second tap replaces it.
  const rankings: Promise<Settled>[] = [];
  for (const [index, handle] of HANDLES.entries()) {
    const ranking = cubes.map((_, i) => cubes[(i + index) % cubes.length] ?? '');
    rankings.push(phone(handle).session.player(bodyOf(ballotBody('1', ranking, [], false), 'ranking'), { label: 'Your ranking' }));
  }
  await advance(room, 1_500);
  for (const one of rankings) await landed(room, 'a ranking', one);

  // ----- names: a host renames, a player renames, and a taken name is refused -----
  await clash('rename', [main, renamePlayerBody(phone('Pell').id, 'Pellam')], [second, tablet, renamePlayerBody(phone('Pell').id, 'Pelly')], 409, 'stale');
  assert.equal(shown(second).players.find((one) => one.id === phone('Pell').id)?.handle, 'Pellam');
  await refused(room, 'a host gives a taken name', second.host(renamePlayerBody(phone('Wick').id, 'Juniper'), { label: 'Rename' }), 409, 'name-taken');
  const mine = await landed(room, 'a player changes their own name', phone('Wick').session.player(renameBody('Wicker'), { label: 'Change my name' }));
  assert.equal(mine.players.find((one) => one.id === phone('Wick').id)?.handle, 'Wicker');
  await refused(room, 'a player takes a taken name', phone('Wick').session.player(renameBody('Juniper'), { label: 'Change my name' }), 409, 'name-taken');

  // ----- a player leaves -----
  const left = await landed(room, 'a player leaves', phone('Odalys').session.player(leaveBody(), { label: 'Leave the draft' }));
  assert.equal(left.me, null);
  assert.ok(!left.players.some((one) => one.id === phone('Odalys').id));

  // ----- the Cubes that run, a placed player, a featured player -----
  await catchUp(room);
  const lantern = cubeOf(shown(main), LIBRARY.lantern.name);
  const thicket = cubeOf(shown(main), LIBRARY.thicket.name);
  const crown = cubeOf(shown(main), 'Hollow Crown');
  const marsh = cubeOf(shown(main), 'Saltmarsh');
  const placed = { playerId: phone('Rook').id, cubeId: thicket };
  await clash('the Cubes that run', [main, flightOverridesBody('1', { lineup: [lantern, thicket] })], [second, tablet, flightOverridesBody('1', { locks: locksWith(flightOf(second), placed) })], 409, 'stale');
  await landed(room, 'place a player', second.host(flightOverridesBody('1', { locks: locksWith(flightOf(second), placed) }), { label: 'Place Rook' }));
  await landed(room, 'feature a player', second.host(flightOverridesBody('1', { featured: { playerId: phone('Juniper').id, cubeId: lantern } }), { label: 'Feature Juniper' }));
  await catchUp(room);
  assert.deepEqual(flightOf(main).lineup, [lantern, thicket]);
  assert.deepEqual(flightOf(main).locks, [placed]);

  // ----- plan seats, and change the plan from two hosts at once -----
  await clash('plan seats', [main, stageBody('1')], [second, tablet, stageBody('1')], 409, 'stale');
  const planOf = (session: Session) => {
    const plan = planModel(hostOf(session), { tab: 'seats', sheet: null }, null);
    assert.ok(plan.review !== null && plan.review.ok, 'the page can review the stored plan');
    return plan.review;
  };
  const tablesOf = (session: Session) => planOf(session).seating.tables;
  const [t1, t2] = tablesOf(main);
  assert.ok(t1 && t2);
  assert.ok(t1.seats.includes(phone('Juniper').id) && t1.cubeId === lantern, 'the featured player sits at pod 1');
  assert.ok(tablesOf(main).find((table) => table.cubeId === thicket)?.seats.includes(placed.playerId), 'the placed player sits at their Cube');
  const free = (seats: readonly string[]) => seats.filter((id) => id !== placed.playerId && id !== phone('Juniper').id);
  const a1 = free(t1.seats)[0] ?? '';
  const b1 = free(t2.seats)[0] ?? '';
  const a2 = free(t1.seats)[1] ?? '';
  await clash('a seat swap', [main, editSeatingBody('1', { kind: 'swap', a: a1, b: b1 })], [second, tablet, editSeatingBody('1', { kind: 'seat', playerId: a2, table: 2 })], 409, 'stale');
  assert.ok(tablesOf(second)[1]?.seats.includes(a1), 'the second host shows the swap');
  // All nine seat edits, by the host whose page is on the latest plan.
  const edit = async (who: Session, what: string, body: HostBody) => {
    await catchUp(room);
    return landed(room, what, who.host(body, { label: 'Change the seat plan' }));
  };
  await edit(second, 'seat', editSeatingBody('1', { kind: 'seat', playerId: a2, table: 2 }));
  assert.ok(tablesOf(second)[1]?.seats.includes(a2));
  await edit(second, 'unseat', editSeatingBody('1', { kind: 'unseat', playerId: a2 }));
  assert.ok(planOf(second).seating.unseated.includes(a2), 'an unseated player stays in the plan with no seat');
  await edit(main, 'remove-player', editSeatingBody('1', { kind: 'remove-player', playerId: a2 }));
  assert.ok(!planOf(main).seating.unseated.includes(a2) && planOf(main).waiting.includes(a2), 'out of the plan, the player waits to be added');
  // The page's own way back in: add to the plan, then seat. Two writes, each with the version before it.
  await catchUp(room);
  const back = addEdits(planOf(main), a2, 1);
  assert.deepEqual(back.map((one) => one.kind), ['add-player', 'seat']);
  for (const one of back) await landed(room, `back in: ${one.kind}`, main.host(editSeatingBody('1', one), { label: 'Change the seat plan' }));
  assert.ok(tablesOf(main)[0]?.seats.includes(a2));
  await refused(room, 'add a player the plan holds', main.host(editSeatingBody('1', { kind: 'add-player', playerId: a2 }), { label: 'Change the seat plan' }), 409, 'already-in');
  await edit(main, 'set-cube', editSeatingBody('1', { kind: 'set-cube', table: 2, cubeId: crown }));
  await edit(second, 'add-table', editSeatingBody('1', { kind: 'add-table', cubeId: marsh }));
  await edit(main, 'swap-tables', editSeatingBody('1', { kind: 'swap-tables', a: 2, b: 3 }));
  await edit(second, 'remove-table', editSeatingBody('1', { kind: 'remove-table', table: 2 }));
  await catchUp(room);
  assert.deepEqual(
    tablesOf(main).map((table) => [table.table, table.cubeId, table.seats.length]),
    [
      [1, lantern, 6],
      [2, crown, 5],
    ],
  );
  assert.deepEqual(tablesOf(second), tablesOf(main));

  // ----- a walk-up after the plan: the plan is stale, and seats go out from the newest plan only -----
  const walkUp = deviceOf(room, 'phone-Isolde');
  const walkUpPage = await openPage(room, walkUp, slug, 'player');
  await landed(room, 'a walk-up joins', walkUpPage.player(joinBody(door, 'Isolde', walkUp.ids), { label: 'Join as Isolde' }));
  await catchUp(room);
  assert.equal(flightOf(second).stale, true);
  const staleFire = await refused(room, 'seat everyone on a stale plan', second.host(fireBody('1'), { label: 'Seat everyone' }), 409, 'stale-proposal');
  assert.ok(staleFire.message.length > 0);
  await catchUp(room);
  assert.equal(shown(second).pods.length, 0, 'no seats went out');
  // One host plans again while the other taps "Seat everyone anyway" on the old plan.
  await clash('plan again', [main, stageBody('1')], [second, tablet, fireBody('1', true)], 409, 'stale');
  // Seats go out from the co-host while the main host has "Delete the draft" open: the delete is refused on its
  // old view, and once the page shows the pods it is refused for good.
  await clash('seat everyone', [second, fireBody('1')], [main, laptop, deleteBody()], 409, 'stale');
  const fired = shown(second);
  assert.deepEqual(
    fired.pods.map((pod) => [pod.table, pod.cubeId, pod.state.players.length]),
    [
      [1, lantern, 6],
      [2, thicket, 6],
    ],
  );
  const [pod1, pod2] = fired.pods.map((pod) => pod.id);
  assert.ok(pod1 && pod2);
  const podIn = (session: Session, id: string) => {
    const pod = shown(session).pods.find((one) => one.id === id);
    assert.ok(pod, `no pod ${id}`);
    return pod;
  };
  await refused(room, 'delete after seats are out', main.host(deleteBody(), { label: 'Delete the draft' }), 409, 'fired');

  // ----- a pod's Cube: a Cube at no pod, a Cube another pod just took, and a trade in one write -----
  await clash('a pod takes a spare Cube', [main, setPodCubeBody(pod1, crown)], [second, tablet, setPodCubeBody(pod2, crown)], 409, 'in-use', 2);
  await refused(room, 'a Cube another pod has', second.host(setPodCubeBody(pod2, crown), { label: 'Change the Cube at pod 2' }), 409, 'in-use');
  const traded = await landed(room, 'two pods trade Cubes', second.host(setPodCubeBody(pod2, crown, pod1), { label: 'Swap the Cubes of pods 2 and 1' }));
  assert.deepEqual(
    traded.pods.map((pod) => [pod.table, pod.cubeId]),
    [
      [1, thicket],
      [2, crown],
    ],
    'one write, and each pod has the other Cube',
  );

  // ----- move a player, take a player out, and the seat order -----
  const mover = podIn(second, pod1).state.players[5]?.id ?? '';
  await clash('move a player', [main, bodyOf(moveToPodBody(pod1, pod2, mover), 'move')], [second, tablet, removeFromPodBody(pod1, mover)], 409, 'stale');
  assert.ok(podIn(second, pod2).state.players.some((one) => one.id === mover), 'the second host sees the move');
  const out = await landed(room, 'take a player out', second.host(removeFromPodBody(pod2, mover), { label: 'Take out of pod 2' }));
  assert.deepEqual(
    out.pods.map((pod) => pod.state.players.length),
    [5, 6],
  );
  assert.ok(out.players.some((one) => one.id === mover), 'the player is still in the draft, with no seat');
  const order = seatOrder(podIn(second, pod1));
  const turned = [...order.slice(1), order[0] ?? ''];
  await clash('the seat order', [main, reseatBody(pod1, turned)], [second, tablet, reseatBody(pod1, [...order].reverse())], 409, 'stale');
  assert.deepEqual(seatOrder(podIn(second, pod1)), turned);
  await refused(room, 'a seat order that leaves a player out', second.host(reseatBody(pod1, turned.slice(1)), { label: 'Seat order at pod 1' }), 400, 'order');

  // ----- round 1, paired again while a result comes in -----
  await catchUp(room);
  await landed(room, 'pair round 1', main.host(startRoundBody(pod1, 1, false), { label: 'Start round 1' }));
  await catchUp(room);
  const paired = podIn(second, pod1);
  assert.equal(repairRound(shown(second), paired), 1);
  const open = paired.state.rounds[0]?.matches.filter((match) => match.b !== null) ?? [];
  assert.equal(open.length, 2);
  const [keep, late] = open;
  assert.ok(keep && late && late.b !== null);
  // The co-host ticks both open matches. Before the tap, a player of one of them sends a result.
  let draft = toggleRepair(paired, toggleRepair(paired, emptyRepair(), keep.a, 'reopen'), late.a, 'reopen');
  const before = repairPreview(paired, draft);
  assert.ok(before.ok && before.ready, 'the page would send this re-pair');
  const byId = (id: string): Phone => {
    const found = [...phones.values()].find((one) => one.id === id);
    assert.ok(found, `no phone for player ${id}`);
    return found;
  };
  await landed(room, 'a result comes in first', byId(late.a).session.player(bodyOf(reportBody(pod1, 1, 'g:2:0'), 'report'), { label: 'Report' }));
  const from = room.log.length;
  const early = await refused(room, 'a re-pair on an old view', second.host(repairBody(pod1, 1, { reopen: draft.reopen, pullIn: draft.pullIn }), { label: 'Pair round 1 again' }), 409, 'stale');
  assert.ok(early.message.length > 0);
  await catchUp(room);
  assert.equal(room.log.slice(from).filter((one) => one.device === 'tablet' && one.method === 'POST').length, 1, 'the refused re-pair went out once');
  // The page drops the tick whose match now has a result, and the host looks again before the next tap.
  draft = trimRepair(podIn(second, pod1), draft);
  assert.deepEqual(draft.reopen, [keep.a]);
  const again = repairPreview(podIn(second, pod1), draft);
  assert.ok(again.ok && again.ready);
  const repaired = await landed(room, 'pair round 1 again', second.host(repairBody(pod1, 1, { reopen: draft.reopen, pullIn: draft.pullIn }), { label: 'Pair round 1 again' }));
  const round = repaired.pods.find((pod) => pod.id === pod1)?.state.rounds[0];
  assert.ok(round?.matches.some((match) => match.a === late.a && match.result !== null), 'the match with a result stayed as it was');
  assert.equal(round?.matches.length, 3);

  // ----- host links: who may turn one off, and a link turned off under a co-host -----
  await catchUp(room);
  const links = hostOf(main).links;
  const mainLink = links.find((link) => link.role === 'host');
  const coLink = links.find((link) => link.role === 'cohost');
  assert.ok(mainLink && coLink);
  await refused(room, 'a co-host turns off the main link', second.host(revokeBody(mainLink.id), { label: 'Turn off a host link' }), 403, 'host-role');
  await refused(room, 'the link in use', main.host(revokeBody(mainLink.id), { label: 'Turn off a host link' }), 409, 'own-link');
  await catchUp(room);
  await landed(room, 'turn the co-host link off', main.host(revokeBody(coLink.id), { label: 'Turn off a host link' }));
  // The co-host taps on. The write is refused, the console goes, and the page reads the public view from then on.
  const fromDead = room.log.length;
  await refused(room, 'a write through a link that was turned off', second.host(bodyOf(settingsBody({ roundMinutes: 40 }), 'settings'), { label: 'Change the settings' }), 401, 'host');
  await catchUp(room);
  assert.equal(second.get().hostPart, 'dead');
  assert.equal(shown(second).host ?? null, null, 'no host part through a dead link');
  assert.equal(shown(second).draft.roundMinutes, 45, 'nothing changed');
  assert.equal(room.log.slice(fromDead).filter((one) => one.device === 'tablet' && one.method === 'POST').length, 1, 'the refused write went out once');
  assert.deepEqual(second.get().outbox, []);

  // ----- the take-over: the host key and the door code make this tablet a host again -----
  const deps = depsFor(room, tablet, 'host');
  const wrongKey = await rescueDraft(deps, slug, rescueBody('not-the-host-key-000000000000', doorCode, tablet.ids, 'Tablet'));
  assert.deepEqual([wrongKey.ok, wrongKey.ok ? 0 : wrongKey.status, wrongKey.ok ? '' : wrongKey.error], [false, 403, 'host-key']);
  const wrongCode = await rescueDraft(deps, slug, rescueBody(HOST_KEY, 'ZZZZZ', tablet.ids, 'Tablet'));
  assert.deepEqual([wrongCode.ok, wrongCode.ok ? 0 : wrongCode.status, wrongCode.ok ? '' : wrongCode.error], [false, 404, 'door']);
  const rescue = rescueBody(HOST_KEY, doorCode, tablet.ids, 'Tablet again');
  const rescued = await rescueDraft(deps, slug, rescue);
  assert.ok(rescued.ok, `the take-over: ${JSON.stringify(rescued).slice(0, 300)}`);
  // As the controller does: the new token goes in the store under its draft, and the session starts over.
  tablet.store.setHostToken(slug, rescue.token);
  second.stop();
  room.sessions.splice(
    room.sessions.findIndex((entry) => entry.session === second),
    1,
  );
  const third = await openPage(room, tablet, slug, 'host');
  assert.equal(third.get().hostPart, 'live');
  assert.equal(hostOf(third).role, 'cohost', 'a take-over makes a co-host link');
  assert.deepEqual(
    hostOf(third).links.map((link) => [link.how, link.label, link.revokedAt === null]),
    [
      ['create', '', true],
      ['cohost', 'Co-host 1', false],
      ['rescue', 'Tablet again', true],
    ],
  );
  await landed(room, 'the new link writes', third.host(bodyOf(settingsBody({ roundMinutes: 40 }), 'settings'), { label: 'Change the settings' }));

  // ----- keep the draft open later, the activity list, and the close -----
  await catchUp(room);
  const later = closeChoices(shown(main), Date.now());
  assert.ok(later.length > 0, 'a live draft offers a later close');
  const lastChoice = later[later.length - 1];
  assert.ok(lastChoice);
  const kept = await landed(room, 'keep the draft open later', main.host(bodyOf(settingsBody({ closesAt: lastChoice.closesAt }), 'settings'), { label: 'Keep the draft open later' }));
  assert.equal(kept.draft.closesAt, lastChoice.closesAt);
  await catchUp(room);
  const lines = logLines(shown(main), namesOf(shown(main)));
  assert.ok(lines.length >= 20, 'the activity list holds the night');
  for (const line of lines) assert.ok(line.text.length > 0 && !/undefined|\[object/.test(line.text), `a log line reads as a sentence: ${line.text}`);
  assert.deepEqual(flagItems(shown(main), namesOf(shown(main)), []), [], 'every report came from its own phone, so nothing is flagged');
  await clash('close', [main, closeBody()], [third, tablet, bodyOf(settingsBody({ roundMinutes: 35 }), 'settings')], 409, 'closed');
  assert.equal(shown(third).draft.status, 'closed');
  // The fix window: a rename and a pod's Cube still go through, and a later close does not.
  await landed(room, 'a rename in the fix window', third.host(renamePlayerBody(phone('Fen').id, 'Fenn'), { label: 'Rename' }));
  await landed(room, 'a Cube fix in the fix window', third.host(setPodCubeBody(pod1, marsh), { label: 'Change the Cube at pod 1' }));
  await refused(room, 'a later close after the close', main.host(bodyOf(settingsBody({ closesAt: lastChoice.closesAt }), 'settings'), { label: 'Keep the draft open later' }), 409, 'closed');
  const lateRescue = await rescueDraft(deps, slug, rescueBody(HOST_KEY, doorCode, tablet.ids, 'Late'));
  assert.deepEqual([lateRescue.ok, lateRescue.ok ? 0 : lateRescue.status, lateRescue.ok ? '' : lateRescue.error], [false, 409, 'closed'], 'no take-over once the draft is closed');

  // ----- what went over the wire -----
  const tokens = [create.hostToken, cohost.action === 'cohost' ? cohost.token : '', rescue.token];
  for (const sent of room.log) {
    const where = `${sent.device} ${sent.page} ${sent.method} ${sent.url}`;
    assert.ok(!sent.url.includes('?') && !sent.url.includes('#'), `${where}: no query string and no fragment`);
    for (const secret of [...tokens, HOST_KEY, door.key]) assert.ok(!sent.url.includes(secret), `${where}: a secret in an address`);
    if (sent.page !== 'host') assert.equal(sent.host, null, `${where}: only the host console sends the host header`);
    // The host key travels in two bodies only: the create, and a take-over.
    const isRescue = sent.method === 'POST' && sent.url.endsWith('/host') && (sent.body ?? '').includes('"action":"rescue"');
    if (isRescue) assert.equal(sent.host, null, `${where}: a take-over carries no host link`);
    else if (sent.url !== '/api/drafts') assert.ok(!(sent.body ?? '').includes(HOST_KEY), `${where}: the host key left its two forms`);
  }
  for (const device of [laptop, tablet]) {
    const stored = [...device.local.entries(), ...device.tab.entries()].map(([key, value]) => `${key}=${value}`).join('\n');
    assert.ok(!stored.includes(HOST_KEY), `${device.name}: the host key is in no storage`);
  }
  assert.ok(![...tablet.local.values(), ...tablet.tab.values()].join('\n').includes(cohost.action === 'cohost' ? cohost.token : 'x'), 'the tablet holds the new link only');
});

test('a delete, seen from two hosts', async (t) => {
  const w = world(t);
  const room: Room = { t, w, log: [], inflight: 0, timers: [], sessions: [] };
  const laptop = deviceOf(room, 'laptop');
  const create = createBody(newModel('A draft made by mistake', [{ name: 'Saltmarsh' }]), HOST_KEY, null, laptop.ids);
  const born = await createDraft(depsFor(room, laptop, 'new'), create);
  assert.ok(born.ok);
  const slug = born.answer.draft.slug;
  laptop.store.setHostToken(slug, create.hostToken);
  const main = await openPage(room, laptop, slug, 'host');
  const cohost = cohostBody(laptop.ids);
  await landed(room, 'make a co-host link', main.host(cohost, { label: 'Make a co-host link' }));
  const tablet = deviceOf(room, 'tablet');
  tablet.store.setHostToken(slug, cohost.action === 'cohost' ? cohost.token : '');
  const second = await openPage(room, tablet, slug, 'host');
  await catchUp(room);

  await refused(room, 'a co-host deletes', second.host(deleteBody(), { label: 'Delete the draft' }), 403, 'host-role');
  // The delete lands. Its answer is a 404 `gone`: the draft is not there to send back, so "gone" after a delete
  // means done, and the device forgets its link.
  const from = room.log.length;
  const gone = await refused(room, 'the main host deletes', main.host(deleteBody(), { label: 'Delete the draft' }), 404, 'gone');
  assert.deepEqual(room.log.slice(from).map((sent) => [sent.device, sent.method, sent.status]), [['laptop', 'POST', 404]], 'one POST, answered 404');
  assert.ok(gone.message.length > 0);
  assert.equal(laptop.store.hostToken(slug), null, 'the laptop forgot the link of a draft that is gone');
  // The co-host's next write finds no draft, and that page forgets its link too.
  await refused(room, 'a write to a deleted draft', second.host(bodyOf(settingsBody({ roundMinutes: 30 }), 'settings'), { label: 'Change the settings' }), 404, 'gone');
  await catchUp(room);
  assert.equal(tablet.store.hostToken(slug), null);
  assert.equal(second.get().trouble, 'gone');
  for (const sent of room.log) assert.ok(!sent.url.includes('?'), 'no query string');
});
