// A whole pickup night driven through the real `openSession` of the Cube drafts pages. Every device has its own
// storage, its own cookie jar and a `fetch` stand-in wired to the real route handlers, in process, on the world of
// tests/drafts/helpers.ts: a fixed clock that the test moves, seeded bytes, and one list of timers the test runs.
// Nothing here pokes the sync machine: the pages' own body builders make every body, and the session sends it.
// Players and Cubes are invented. Spec: docs/drafts/PAGES.md sections 6, 12.1 (the test table) and 15.
// Run: node --test tests/drafts/client/client-flow.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addCubeBody,
  ballotBody,
  closeBody,
  confirmHoldBody,
  createBody,
  dropBody,
  finishPodBody,
  fireBody,
  joinBody,
  reattachBody,
  reinstateBody,
  removeCubeBody,
  reopenPodBody,
  reportBody,
  setFlightBody,
  setResultBody,
  startRoundBody,
  undoRoundBody,
} from '../../../src/lib/drafts/client/actions.ts';
import { API } from '../../../src/lib/drafts/client/app.ts';
import type { NewModel, Settled } from '../../../src/lib/drafts/client/model.ts';
import { createDraft, findDoor, loadCreateRule } from '../../../src/lib/drafts/client/runner.ts';
import type { Session } from '../../../src/lib/drafts/client/runner.ts';
import { KEYS } from '../../../src/lib/drafts/client/store.ts';
import { HOST_KEY, LIBRARY, world } from '../helpers.ts';

import { advance, bodyOf, catchUp, depsFor, deviceOf, idle, landed, matchOf, openMatches, openPage, podOf, posts, refused, shown } from './room.ts';
import type { Device, Room } from './room.ts';

// ---------- the night ----------

const HANDLES = ['Juniper', 'Okafor', 'Marisol', 'Rook', 'Sorrel', 'Kestrel', 'Fen', 'Tamsin'] as const;

test('a pickup night through the real sessions and the real routes', async (t) => {
  const w = world(t);
  const room: Room = { t, w, log: [], inflight: 0, timers: [], sessions: [] };

  // ----- create, from the create page of the host's laptop -----
  const laptop = deviceOf(room, 'laptop');
  const model: NewModel = {
    step: 'form',
    title: 'Thursday Cube night',
    picks: [
      { libraryId: LIBRARY.lantern.id, name: LIBRARY.lantern.name, owner: LIBRARY.lantern.owner },
      { libraryId: LIBRARY.thicket.id, name: LIBRARY.thicket.name, owner: LIBRARY.thicket.owner },
      { name: 'Hollow Crown' },
    ],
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
  const create = createBody(model, HOST_KEY, null, laptop.ids);
  const born = await createDraft(depsFor(room, laptop, 'new'), create);
  assert.ok(born.ok, `create: ${JSON.stringify(born).slice(0, 300)}`);
  const slug = born.answer.draft.slug;
  assert.ok(born.answer.host, 'the create answer carries the new host link');
  assert.deepEqual(
    room.log.map((sent) => [sent.method, sent.url, sent.host, sent.status]),
    [['POST', API.drafts, null, 200]],
    'create is one POST with no host header',
  );
  laptop.store.setHostToken(slug, create.hostToken);

  // ----- the host console -----
  const host = await openPage(room, laptop, slug, 'host');
  assert.equal(host.get().hostPart, 'live');
  const door = { key: shown(host).host?.door.key ?? '' };
  assert.equal(door.key.length, 22, 'the host view shows the door key');

  // The same laptop opens the player page too. It holds the host token, and must never send it from there.
  const laptopPlayerPage = await openPage(room, laptop, slug, 'player');
  assert.equal(shown(laptopPlayerPage).host, null);

  // ----- a Cube added and one removed -----
  const added = await landed(room, 'add a Cube', host.host(addCubeBody({ name: 'Saltmarsh' }), { label: 'Add Saltmarsh' }));
  assert.equal(added.cubes.length, 4);
  const saltmarsh = added.cubes.find((cube) => cube.name === 'Saltmarsh');
  assert.ok(saltmarsh);
  const removed = await landed(room, 'remove a Cube', host.host(removeCubeBody(saltmarsh.id), { label: 'Remove Saltmarsh' }));
  assert.deepEqual(
    removed.cubes.map((cube) => cube.name),
    ['Lantern', 'Thicket', 'Hollow Crown'],
  );

  // ----- seven of the eight join by the QR link's key -----
  const phones = new Map<string, { device: Device; session: Session; id: string }>();
  const join = async (handle: string): Promise<void> => {
    const device = deviceOf(room, handle);
    const found = await findDoor(depsFor(room, device, 'player'), door);
    assert.deepEqual(found, { ok: true, slug, title: 'Thursday Cube night' });
    device.store.setDoor(slug, door);
    const session = await openPage(room, device, slug, 'player');
    // The tab tier holds the join while it is out, and lets it go when it settles.
    let heldWhileOut = false;
    device.during = (sent) => {
      if (sent.method === 'POST') heldWhileOut = device.store.pending(slug)?.kind === 'join';
    };
    const answer = await landed(room, `${handle} joins`, session.player(joinBody(door, handle, device.ids), { label: `Join as ${handle}` }));
    device.during = null;
    assert.ok(heldWhileOut, `${handle}: the join was not kept for the tab while it was out`);
    assert.equal(device.store.pending(slug), null);
    assert.ok(answer.me, `${handle}: the join answer shows no player`);
    assert.notEqual(device.cookie, null, `${handle}: the server set no device cookie`);
    phones.set(handle, { device, session, id: answer.me.playerId });
  };
  for (const handle of HANDLES.slice(0, 7)) await join(handle);
  const phone = (handle: string) => {
    const found = phones.get(handle);
    assert.ok(found, `nobody is called ${handle}`);
    return found;
  };
  const byId = (playerId: string) => {
    const found = [...phones.values()].find((one) => one.id === playerId);
    assert.ok(found, `no phone holds player ${playerId}`);
    return found;
  };

  // ----- a name clash, then "That's me" from a second device, which waits for a host -----
  const tablet = deviceOf(room, 'tablet');
  const tabletPage = await openPage(room, tablet, slug, 'player');
  const clash = await refused(room, 'a taken name', tabletPage.player(joinBody(door, 'Juniper', tablet.ids), { label: 'Join as Juniper' }), 409, 'name-taken');
  assert.equal('answer' in clash ? clash.answer?.playerId : undefined, phone('Juniper').id, 'the refusal names the player who has the handle');
  const second = await landed(room, 're-attach', tabletPage.player(reattachBody(door, phone('Juniper').id, tablet.ids), { label: 'That is me' }));
  assert.equal(second.me?.playerId, phone('Juniper').id);
  assert.equal(second.me?.contested, true, 'a second device on a held player waits for a host');
  await catchUp(room);
  const waiting = shown(host)
    .host?.players.find((player) => player.id === phone('Juniper').id)
    ?.holds.find((hold) => hold.contested && hold.releasedAt === null);
  assert.ok(waiting, 'the host sees the hold that waits');
  await landed(room, 'confirm the device', host.host(confirmHoldBody(waiting.id), { label: 'Confirm the tablet' }));
  await catchUp(room);
  assert.equal(shown(tabletPage).me?.contested, false);
  assert.equal(shown(tabletPage).me?.holds, 2);

  // ----- a re-attach from a device that holds another player -----
  const okafor = phone('Okafor');
  await refused(room, 'another player from a held device', okafor.session.player(reattachBody(door, phone('Marisol').id, okafor.device.ids), { label: 'That is me' }), 409, 'other-player');
  assert.equal(shown(okafor.session).me?.playerId, okafor.id, 'the refusal changes nothing');
  const switched = await landed(room, 'switch', okafor.session.player(reattachBody(door, phone('Marisol').id, okafor.device.ids, { switch: true }), { label: 'Switch to Marisol' }));
  assert.equal(switched.me?.playerId, phone('Marisol').id);
  const back = await landed(room, 'switch back', okafor.session.player(reattachBody(door, okafor.id, okafor.device.ids, { switch: true }), { label: 'Switch to Okafor' }));
  assert.equal(back.me?.playerId, okafor.id);
  assert.equal(back.me?.contested, false, 'nobody else holds Okafor, so the hold is clean');

  // ----- rankings: kept in the lasting tier while unsent, a newer one replaces an unsent one -----
  await catchUp(room);
  const flightId = shown(host).flights[0]?.id ?? '';
  const cubes = shown(host).cubes.map((cube) => cube.id);
  const rankingOf = (index: number): string[] => cubes.map((_, at) => cubes[(at + index) % cubes.length] ?? '');
  const rook = phone('Rook');
  const beforeBallots = room.log.length;
  const first = rook.session.player(bodyOf(ballotBody(flightId, rankingOf(0), [], false), 'ranking'), { label: 'Your ranking' });
  const sending: Promise<Settled>[] = [];
  for (const [index, handle] of HANDLES.slice(0, 7).entries()) {
    const avoid = index === 2 ? [rankingOf(index)[2] ?? ''] : [];
    const ranking = index === 2 ? rankingOf(index).slice(0, 2) : rankingOf(index);
    sending.push(phone(handle).session.player(bodyOf(ballotBody(flightId, ranking, avoid, false), 'ranking'), { label: 'Your ranking' }));
  }
  await refused(room, 'the replaced ranking', first, 0, 'discarded');
  assert.equal(rook.device.store.outbox(slug, 'player').length, 1, 'the unsent ranking is in the lasting tier');
  assert.equal(posts(room, rook.device, beforeBallots).length, 0, 'a ranking waits out its delay');
  await advance(room, 1_500);
  for (const one of sending) await landed(room, 'a ranking', one);
  assert.equal(posts(room, rook.device, beforeBallots).length, 1, 'only the newest ranking was sent');
  for (const handle of HANDLES.slice(0, 7)) assert.deepEqual(phone(handle).device.store.outbox(slug, 'player'), [], `${handle}: the lasting tier is cleared`);
  assert.deepEqual(shown(phone('Marisol').session).me?.entries[0]?.ballot?.avoid, [rankingOf(2)[2]]);

  // ----- a pod count set, a join that makes "Seat everyone" stale, then fire -----
  await catchUp(room);
  assert.equal(shown(host).flights[0]?.ballots, 7);
  const counted = await landed(room, 'set the pod count', host.host(setFlightBody(flightId, 1), { label: 'One pod' }));
  assert.equal(counted.host?.flights[0]?.podCount, 1);
  await join('Tamsin');
  assert.equal(shown(host).players.length, 7, 'the host console has not looked since Tamsin joined');
  const stale = await refused(room, 'fire on an old view', host.host(fireBody(flightId), { label: 'Seat everyone' }), 409, 'stale');
  assert.ok(stale.message.length > 0);
  assert.equal(host.get().staleFires, 1);
  assert.equal(shown(host).players.length, 8, 'the refusal brought the newest snapshot');
  assert.equal(shown(host).pods.length, 0);
  const fired = await landed(room, 'fire', host.host(fireBody(flightId), { label: 'Seat everyone' }));
  assert.equal(host.get().staleFires, 0);
  assert.equal(fired.pods.length, 1);
  const podId = podOf(fired).id;
  assert.equal(podOf(fired).state.players.length, 8);
  await catchUp(room);
  for (const handle of HANDLES) assert.equal(shown(phone(handle).session).me?.seats[0]?.podId, podId, `${handle} has a seat`);

  // ----- round 1 -----
  await landed(room, 'pair round 1', host.host(startRoundBody(podId, 1, true), { label: 'Start round 1' }));
  await catchUp(room);
  const one = openMatches(shown(host), 1);
  assert.equal(one.length, 4);
  const [disputed, flaky, rival, fixed] = one as [(typeof one)[number], (typeof one)[number], (typeof one)[number], (typeof one)[number]];
  const report = (playerId: string, round: number, key: string): Promise<Settled> =>
    byId(playerId).session.player(bodyOf(reportBody(podId, round, key), 'report'), { label: `Round ${round} result` });

  // Both players of one match tell it their own way: the first report stands and the second raises a dispute.
  await landed(room, 'the first report', report(disputed.a, 1, 'g:2:1'));
  const raised = await landed(room, 'the other side', report(disputed.b, 1, 'g:2:1'));
  assert.equal(matchOf(raised, 1, disputed.a).reportedBy, disputed.a);
  assert.equal(matchOf(raised, 1, disputed.a).dispute?.by, disputed.b);

  // A report that never left goes again by itself with the same bytes, and the lasting tier holds it meanwhile.
  const flakyPhone = byId(flaky.a);
  const beforeFlaky = room.log.length;
  flakyPhone.device.fault = 'lose-request';
  const flakyReport = report(flaky.a, 1, 'g:2:0');
  await idle(room);
  assert.equal(flakyPhone.device.store.outbox(slug, 'player').length, 1, 'the unsent report is kept');
  assert.equal(flakyPhone.session.get().outbox[0]?.state, 'waiting');
  await advance(room, 2_000);
  await landed(room, 'the report sent again', flakyReport);
  const flakyPosts = posts(room, flakyPhone.device, beforeFlaky);
  assert.deepEqual(
    flakyPosts.map((sent) => sent.status),
    [0, 200],
  );
  assert.equal(flakyPosts[1]?.body, flakyPosts[0]?.body, 'a resend carries the same bytes');
  assert.deepEqual(flakyPhone.device.store.outbox(slug, 'player'), []);

  // A pod fix: the host console holds an old view, a rival result lands elsewhere in the pod, and the fix is sent
  // again once by itself with a new id and the new version, because its own match did not change.
  await catchUp(room);
  await landed(room, 'a rival report', report(rival.a, 1, 'g:0:2'));
  const beforeFix = room.log.length;
  const fix = await landed(room, 'a host enters a result', host.host(bodyOf(setResultBody(podId, 1, fixed.a, 'g:2:0'), 'set-result'), { label: 'Enter a result' }));
  const fixPosts = posts(room, laptop, beforeFix).map((sent) => ({ status: sent.status, body: JSON.parse(sent.body ?? '{}') as { actionId: string; seen: number; action: string } }));
  assert.deepEqual(
    fixPosts.map((sent) => [sent.status, sent.body.action]),
    [
      [409, 'set-result'],
      [200, 'set-result'],
    ],
  );
  assert.notEqual(fixPosts[1]?.body.actionId, fixPosts[0]?.body.actionId, 'the resend has a new action id');
  assert.ok((fixPosts[1]?.body.seen ?? 0) > (fixPosts[0]?.body.seen ?? 0), 'the resend names the version the refusal brought');
  assert.equal(matchOf(fix, 1, fixed.a).result?.winner, 'a');
  assert.equal(matchOf(fix, 1, fixed.a).reportedBy, 'host');
  assert.deepEqual(laptop.store.outbox(slug, 'host'), [], 'the host fix left the lasting tier');

  const settled = await landed(room, 'a host settles the dispute', host.host(bodyOf(setResultBody(podId, 1, disputed.a, 'g:2:1'), 'set-result'), { label: 'Settle' }));
  assert.equal(matchOf(settled, 1, disputed.a).dispute, null);
  assert.equal(openMatches(settled, 1).length, 0, 'round 1 is all in');

  // ----- round 2: a lost answer, a drop and a bring back -----
  await landed(room, 'pair round 2', host.host(startRoundBody(podId, 2, false), { label: 'Start round 2' }));
  await catchUp(room);
  const two = openMatches(shown(host), 2);
  assert.equal(two.length, 4);
  // The server took this report and the answer was lost: the same bytes go again and are answered as repeated.
  const lostPhone = byId(two[0]?.a ?? '');
  const beforeLost = room.log.length;
  lostPhone.device.fault = 'lose-answer';
  const lostReport = report(lostPhone.id, 2, 'g:2:1');
  await advance(room, 2_000);
  const repeated = await landed(room, 'the report whose answer was lost', lostReport);
  assert.equal(repeated.repeated, true);
  const lostPosts = posts(room, lostPhone.device, beforeLost);
  assert.equal(lostPosts.length, 2);
  assert.equal(lostPosts[1]?.body, lostPosts[0]?.body);

  // A fix whose own match changed since the host looked is not sent again: the host decides again.
  await catchUp(room);
  const changed = two[1];
  assert.ok(changed);
  await landed(room, 'a round 2 report', report(changed.b, 2, 'g:1:2'));
  const beforeChanged = room.log.length;
  await refused(room, 'a fix on a match that changed', host.host(bodyOf(setResultBody(podId, 2, changed.a, 'g:2:0'), 'set-result'), { label: 'Enter a result' }), 409, 'stale');
  assert.equal(posts(room, laptop, beforeChanged).length, 1, 'a fix whose match changed is sent once');
  assert.equal(matchOf(shown(host), 2, changed.a).reportedBy, changed.b, 'the player report stands');
  for (const match of two.slice(2)) await landed(room, 'a round 2 report', report(match.b, 2, 'g:1:2'));

  await catchUp(room);
  assert.equal(openMatches(shown(host), 2).length, 0);
  const leaver = two[1]?.a ?? '';
  const dropped = await landed(room, 'a host drops a player', host.host(dropBody(podId, leaver, 0), { label: 'Drop' }));
  assert.equal(podOf(dropped).state.players.find((player) => player.id === leaver)?.droppedAfter, 2);
  const broughtBack = await landed(room, 'a host brings the player back', host.host(reinstateBody(podId, leaver), { label: 'Bring back' }));
  assert.equal(podOf(broughtBack).state.players.find((player) => player.id === leaver)?.droppedAfter, null);

  // ----- round 3: taken back and paired again, and a report that outlives its page -----
  const third = await landed(room, 'pair round 3', host.host(startRoundBody(podId, 3, false), { label: 'Start round 3' }));
  assert.equal(podOf(third).state.rounds.length, 3);
  const undone = await landed(room, 'take round 3 back', host.host(undoRoundBody(podId, 3), { label: 'Take back round 3' }));
  assert.equal(podOf(undone).state.rounds.length, 2);
  await landed(room, 'pair round 3 again', host.host(startRoundBody(podId, 3, false), { label: 'Start round 3' }));
  await catchUp(room);
  const three = openMatches(shown(host), 3);
  assert.equal(three.length, 4);

  // The page closes before the report gets out. The next page on that phone finds it in the lasting tier and sends
  // the same bytes.
  const closer = byId(three[0]?.a ?? '');
  const beforeReload = room.log.length;
  closer.device.fault = 'lose-request';
  void report(closer.id, 3, 'g:2:0');
  await idle(room);
  closer.session.stop();
  room.sessions.splice(
    room.sessions.findIndex((entry) => entry.session === closer.session),
    1,
  );
  assert.equal(closer.device.store.outbox(slug, 'player').length, 1, 'the report outlives the page');
  closer.session = await openPage(room, closer.device, slug, 'player');
  await advance(room, 1_000);
  const reloadPosts = posts(room, closer.device, beforeReload);
  assert.deepEqual(
    reloadPosts.map((sent) => sent.status),
    [0, 200],
  );
  assert.equal(reloadPosts[1]?.body, reloadPosts[0]?.body, 'the stored report goes with the same bytes');
  assert.deepEqual(closer.device.store.outbox(slug, 'player'), []);
  for (const match of three.slice(1)) await landed(room, 'a round 3 report', report(match.a, 3, 'g:2:1'));

  // ----- finish and close -----
  await catchUp(room);
  assert.equal(openMatches(shown(host), 3).length, 0);
  const finished = await landed(room, 'finish the pod', host.host(finishPodBody(podId), { label: 'Finish the pod' }));
  assert.equal(podOf(finished).status, 'finished');
  assert.equal(finished.standingsFinal, true);
  const closed = await landed(room, 'close', host.host(closeBody(), { label: 'Close the draft' }));
  assert.equal(closed.draft.status, 'closed');
  assert.notEqual(shown(host).host, null, 'the host link still works in the fix window');

  // ----- a fix in the window: reopen the pod, change a result, finish again -----
  const reopened = await landed(room, 'reopen the pod', host.host(reopenPodBody(podId), { label: 'Reopen the pod' }));
  assert.equal(podOf(reopened).status, 'playing');
  const fixedLate = three[1];
  assert.ok(fixedLate);
  const late = await landed(room, 'a late fix', host.host(bodyOf(setResultBody(podId, 3, fixedLate.a, 'g:0:2'), 'set-result'), { label: 'Fix a result' }));
  assert.equal(matchOf(late, 3, fixedLate.a).result?.winner, 'b');
  const again = await landed(room, 'finish again', host.host(finishPodBody(podId), { label: 'Finish the pod' }));
  assert.equal(podOf(again).status, 'finished');

  // ----- every page ends on the same standings -----
  await catchUp(room);
  await catchUp(room);
  const final = shown(host);
  assert.equal(final.draft.status, 'closed');
  assert.equal(final.pods[0]?.standings.rows.length, 8);
  for (const { session, page, device } of room.sessions) {
    const mine = shown(session);
    assert.equal(mine.version, final.version, `${device.name} (${page}) is on the newest version`);
    assert.deepEqual(mine.pods[0]?.standings, final.pods[0]?.standings, `${device.name} (${page}) shows the same standings`);
    assert.deepEqual(session.get().outbox, [], `${device.name} (${page}) has nothing left to send`);
    assert.equal(device.store.mine().find((entry) => entry.slug === slug)?.status, 'closed', `${device.name}: My drafts knows it is closed`);
    if (page === 'player') assert.equal(mine.host, null);
  }
  assert.equal(laptop.store.mine().find((entry) => entry.slug === slug)?.host, true);
  for (const one of phones.values()) assert.equal(one.device.store.mine().find((entry) => entry.slug === slug)?.host, false);

  // ----- what went over the wire, all night -----
  assert.ok(room.log.length > 150, 'the night made a real number of requests');
  for (const sent of room.log) {
    const where = `${sent.device} ${sent.page} ${sent.method} ${sent.url}`;
    assert.ok(!sent.url.includes('?') && !sent.url.includes('#'), `${where}: no query string and no fragment`);
    const hostWrite = sent.method === 'POST' && sent.url.endsWith('/host');
    const snapshotRead = sent.method === 'GET' && sent.url === `${API.drafts}/${slug}`;
    if (sent.page !== 'host') {
      // The laptop's player page had the token in storage the whole night.
      assert.equal(sent.host, null, `${where}: only the host console sends the host header`);
      assert.ok(!hostWrite, `${where}: only the host console writes to the host route`);
    } else if (hostWrite || snapshotRead) {
      assert.equal(sent.host, create.hostToken, `${where}: the host console sends its link`);
    } else {
      assert.equal(sent.host, null, `${where}: the header rides on the snapshot and the host POST only`);
    }
    // The door key travels in JSON bodies only, and the host key only in the create.
    assert.ok(!sent.url.includes(door.key));
    if (sent.url !== API.drafts) assert.ok(!(sent.body ?? '').includes(HOST_KEY), `${where}: the host key left the create page`);
  }
  assert.ok(
    room.log.some((sent) => sent.page === 'host' && sent.method === 'GET' && sent.url.endsWith('/version')),
    'the host console polled',
  );
  assert.ok(
    room.log.some((sent) => sent.device === 'laptop' && sent.page === 'player' && sent.method === 'GET'),
    'the laptop player page read the draft',
  );
  // Nothing a device stores holds the host key or a door key, and only the laptop holds the host token.
  for (const { device } of [{ device: laptop }, { device: tablet }, ...phones.values()]) {
    const kept = JSON.stringify([...device.local, ...device.tab]);
    assert.ok(!kept.includes(HOST_KEY), `${device.name}: storage holds the host key`);
    assert.equal(kept.includes(create.hostToken), device === laptop, `${device.name}: the host token is where it belongs`);
  }
  assert.equal(laptop.local.get(KEYS.host(slug)), create.hostToken);
});

// ---------- who may start a draft, from the start page ----------

test('the start page in each creation mode, through the real routes: the read, then creates with and without the key', async (t) => {
  const w = world(t, { env: { DRAFTS_CREATE: 'open', TURNSTILE_SECRET_KEY: 'test-turnstile-secret', WWP_HASH_SALT: 'test-salt' } });
  const room: Room = { t, w, log: [], inflight: 0, timers: [], sessions: [] };
  // The human check's own server, which every create in open mode asks.
  t.mock.method(globalThis, 'fetch', async () => Response.json({ success: true }));
  const laptop = deviceOf(room, 'laptop');
  const deps = depsFor(room, laptop, 'new');
  const model: NewModel = { step: 'form', title: '', picks: [{ name: 'Hollow Crown' }], search: '', typed: '', minutes: 50, practice: false, playing: false, handle: '', closesAt: null, saved: false, errors: {}, link: null, slug: null, library: null, recent: [], siteKey: 'x', preview: true, trouble: null };
  const how = (slug: string) => w.db.rows('SELECT created_how FROM drafts WHERE slug = ?', slug)[0]?.created_how;
  const send = (hostKey: string) => createDraft(deps, createBody(model, hostKey, 'a-human-check-token', laptop.ids));

  // ----- open: the page learns it, and an empty key field starts a draft -----
  const open = await loadCreateRule(deps);
  assert.deepEqual(open, { mode: 'open', players: 40 });
  assert.deepEqual(room.log.map((sent) => [sent.method, sent.url, sent.host, sent.body, sent.status]), [['GET', API.drafts, null, null, 200]], 'the read is one GET with no body and no host header');
  const keyless = await send('');
  assert.ok(keyless.ok, `no key: ${JSON.stringify(keyless).slice(0, 300)}`);
  assert.ok(!(room.log.at(-1)?.body ?? '').includes('hostKey'), 'an empty field sends no key');
  assert.equal(how(keyless.answer.draft.slug), 'open');
  const keyed = await send(HOST_KEY);
  assert.ok(keyed.ok, `the key: ${JSON.stringify(keyed).slice(0, 300)}`);
  assert.equal(how(keyed.answer.draft.slug), 'key');
  const wrong = await send('not-the-host-key-00000000000');
  assert.ok(!wrong.ok && wrong.error === 'host-key', 'a wrong key is refused, never an open draft');
  assert.equal(wrong.status, 403);
  assert.equal(w.db.rows('SELECT COUNT(*) AS n FROM drafts')[0]?.n, 2);

  // ----- key: the page learns it, and an empty key field is refused -----
  w.env.DRAFTS_CREATE = 'key';
  assert.deepEqual(await loadCreateRule(deps), { mode: 'key', players: 0 });
  const refusedKeyless = await send('');
  assert.ok(!refusedKeyless.ok && refusedKeyless.error === 'host-key');
  assert.ok((await send(HOST_KEY)).ok);

  // ----- closed: the page learns it, and nothing starts -----
  w.env.DRAFTS_CREATE = 'closed';
  assert.deepEqual(await loadCreateRule(deps), { mode: 'closed', players: 0 });
  for (const hostKey of ['', HOST_KEY]) {
    const shut = await send(hostKey);
    assert.ok(!shut.ok && shut.error === 'creation-closed');
  }
  assert.equal(w.db.rows('SELECT COUNT(*) AS n FROM drafts')[0]?.n, 3);
  // Every read was a GET of the create route with nothing in it, and no create carried a query string.
  for (const sent of room.log) assert.match(sent.url, /^\/api\/drafts$/);
});
