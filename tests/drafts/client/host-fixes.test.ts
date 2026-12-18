// The pure logic of the pod fixes: each rule on the recorded moments, the Cube choices, the re-pair draft and its
// preview held against what the real routes answer for the same re-pair, hand pairing one tap at a time, and the
// seat order draft. Players and Cubes are invented.
// Spec: docs/drafts/PAGES.md sections 4.6, 4.9 and 12.
// Run: node --test tests/drafts/client/host-fixes.test.ts
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { onRequestPost as createRoute } from '../../../functions/api/drafts/index.ts';
import { onRequestPost as playerRoute } from '../../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../../functions/api/drafts/[slug]/host.ts';
import { moment } from '../../../src/lib/drafts/client/fixtures.ts';
import {
  canReseat,
  canTakeOut,
  cubeChoices,
  emptyRepair,
  isReopened,
  moveInOrder,
  moveTargets,
  pairStep,
  repairCandidates,
  repairPreview,
  repairRound,
  reseatDraft,
  seatOrder,
  setRepairMode,
  toggleRepair,
  trimRepair,
  unpair,
} from '../../../src/lib/drafts/client/host-fixes.ts';
import type { RepairDraft } from '../../../src/lib/drafts/client/host-fixes.ts';
import { seeded } from '../../../src/lib/drafts/random.ts';
import type { PodView, Snapshot, WriteAnswer } from '../../../src/lib/drafts/shared.ts';
import type { Match } from '../../../src/lib/drafts/types.ts';
import { HOST_KEY, hostHeader, jsonRequest, read, token, world, type Answer, type World } from '../helpers.ts';

const hostView = (name: string): Snapshot => moment(name).views.host;
const pod = (snapshot: Snapshot, index = 0): PodView => {
  const found = snapshot.pods[index];
  assert.ok(found, 'the moment has that pod');
  return found;
};
const copy = <T>(value: T): T => structuredClone(value);

// ---------- the rules on the recorded moments ----------

test('take out: only on a live draft, before the pod pairs round 1', () => {
  assert.equal(canTakeOut(hostView('seated'), pod(hostView('seated'))), true);
  assert.equal(canTakeOut(hostView('round-1-open'), pod(hostView('round-1-open'))), false);
  assert.equal(canTakeOut(hostView('drop'), pod(hostView('drop'))), false);
  assert.equal(canTakeOut(hostView('latecomer'), pod(hostView('latecomer'))), false);
  assert.equal(canTakeOut(hostView('closed'), pod(hostView('closed'))), false);
  assert.equal(canTakeOut(hostView('frozen'), pod(hostView('frozen'))), false);
  const three = hostView('three-pods');
  assert.deepEqual(three.pods.map((p) => canTakeOut(three, p)), [false, true, false], 'pod 2 is still drafting');
  const finished = copy(hostView('seated'));
  finished.pods[0].state.finished = true;
  assert.equal(canTakeOut(finished, finished.pods[0]), false, 'a finished pod takes no change');
});

test('move: only while no pod of the flight has paired, to the other pods that are not finished', () => {
  assert.deepEqual(moveTargets(hostView('seated'), pod(hostView('seated'))), [], 'one pod: nowhere to go');
  const two = hostView('twelve-three-cubes-seated');
  assert.deepEqual(moveTargets(two, pod(two, 0)).map((p) => p.id), [pod(two, 1).id]);
  assert.deepEqual(moveTargets(two, pod(two, 1)).map((p) => p.id), [pod(two, 0).id]);
  const three = hostView('three-pods');
  for (const p of three.pods) assert.deepEqual(moveTargets(three, p), [], 'a round is paired at a pod of the flight');
  const done = copy(two);
  done.pods[1].state.finished = true;
  assert.deepEqual(moveTargets(done, done.pods[0]), [], 'the only other pod is finished');
  assert.deepEqual(moveTargets(done, done.pods[1]), [], 'a finished pod lets nobody go');
  const other = copy(two);
  other.pods[1].flightId = '2';
  assert.deepEqual(moveTargets(other, other.pods[0]), [], 'a pod of another flight is no target');
  const closed = copy(two);
  closed.draft.status = 'closed';
  assert.deepEqual(moveTargets(closed, closed.pods[0]), []);
});

test('seat order: live, before round 1, nobody dropped, not finished', () => {
  assert.equal(canReseat(hostView('seated'), pod(hostView('seated'))), true);
  for (const name of ['round-1-open', 'drop', 'latecomer', 'closed', 'frozen']) assert.equal(canReseat(hostView(name), pod(hostView(name))), false, name);
  const three = hostView('three-pods');
  assert.deepEqual(three.pods.map((p) => canReseat(three, p)), [false, true, false]);
  const dropped = copy(hostView('seated'));
  dropped.pods[0].state.players[2].droppedAfter = 0;
  assert.equal(canReseat(dropped, dropped.pods[0]), false, 'a drop locks the order');
});

test('re-pair: the latest round of a live pod, while a match is still open', () => {
  assert.equal(repairRound(hostView('seated'), pod(hostView('seated'))), null, 'no round yet');
  assert.equal(repairRound(hostView('round-1-open'), pod(hostView('round-1-open'))), 1);
  assert.equal(repairRound(hostView('latecomer'), pod(hostView('latecomer'))), 1);
  assert.equal(repairRound(hostView('closed'), pod(hostView('closed'))), null);
  assert.equal(repairRound(hostView('frozen'), pod(hostView('frozen'))), null);
  const three = hostView('three-pods');
  assert.deepEqual(three.pods.map((p) => repairRound(three, p)), [1, null, null], 'pod 3 has every result in, and the engine refuses that round');
  const drop = hostView('drop');
  const open = pod(drop).state.rounds[1].matches.some((m) => m.result === null);
  assert.equal(repairRound(drop, pod(drop)), open ? 2 : null);
});

test('Cube choices: spare Cubes are at no pod of the flight; swaps are the other pods; live and closed, never frozen', () => {
  const seated = hostView('seated');
  assert.deepEqual(cubeChoices(seated, pod(seated)), { spare: seated.cubes.map((c) => c.id).filter((id) => id !== pod(seated).cubeId), swaps: [] });
  const closed = hostView('closed');
  assert.equal(cubeChoices(closed, pod(closed)).spare.length, 2, 'the fix window can change a finished pod');
  assert.deepEqual(cubeChoices(hostView('frozen'), pod(hostView('frozen'))), { spare: [], swaps: [] });
  const three = hostView('three-pods');
  const first = cubeChoices(three, pod(three, 0));
  assert.deepEqual(first.spare, ['4'], 'three Cubes are at pods, one is spare');
  assert.deepEqual(first.swaps.map((p) => p.id), [pod(three, 1).id, pod(three, 2).id]);
  const full = hostView('twelve-three-cubes-seated');
  const none = copy(full);
  none.cubes = none.cubes.filter((cube) => none.pods.some((p) => p.cubeId === cube.id));
  assert.deepEqual(cubeChoices(none, none.pods[0]).spare, [], 'no spare Cube');
  assert.deepEqual(cubeChoices(none, none.pods[0]).swaps.map((p) => p.id), [none.pods[1].id], 'a swap still works');
  const oneCube = hostView('twelve-one-cube-seated');
  assert.deepEqual(cubeChoices(oneCube, pod(oneCube)), { spare: [], swaps: [] });
});

test('the rules never change what they read', () => {
  const snapshot = hostView('three-pods');
  const before = JSON.stringify(snapshot);
  for (const p of snapshot.pods) {
    canTakeOut(snapshot, p);
    moveTargets(snapshot, p);
    canReseat(snapshot, p);
    repairRound(snapshot, p);
    cubeChoices(snapshot, p);
    repairCandidates(p);
    repairPreview(p, { ...emptyRepair(), reopen: p.state.players.map((x) => x.id) });
    seatOrder(p);
  }
  assert.equal(JSON.stringify(snapshot), before);
});

// ---------- the re-pair draft ----------

test('re-pair candidates: open matches of the latest round, and late players who have not dropped', () => {
  const open = pod(hostView('round-1-open'));
  const { open: matches, late } = repairCandidates(open);
  assert.ok(matches.length > 0 && matches.every((m) => m.b !== null && m.result === null));
  assert.equal(matches.length, open.state.rounds[0].matches.filter((m) => m.result === null && m.b !== null).length);
  assert.deepEqual(late, []);
  assert.deepEqual(repairCandidates(pod(hostView('seated'))), { open: [], late: [] });
  const withLate = copy(open);
  withLate.state.players.push({ id: '901', seat: 9, missed: [1], droppedAfter: null }, { id: '902', seat: 10, missed: [1], droppedAfter: 1 });
  assert.deepEqual(repairCandidates(withLate).late, ['901'], 'a late player who dropped is not offered');
});

test('ticks work on a whole match, and any tick starts the hand pairs over', () => {
  const p = pod(hostView('contested-round'));
  const [first, second] = repairCandidates(p).open;
  assert.ok(first && second && first.b !== null);
  let draft: RepairDraft = { ...emptyRepair(), hand: true, pairs: [['x', 'y']], pick: 'z' };
  draft = toggleRepair(p, draft, first.a, 'reopen');
  assert.deepEqual(draft, { reopen: [first.a], pullIn: [], hand: true, pairs: [], pick: null });
  assert.equal(isReopened(draft, first), true);
  assert.equal(isReopened(draft, second), false);
  draft = toggleRepair(p, draft, first.b as string, 'reopen');
  assert.deepEqual(draft.reopen, [], 'a tap on either player of the match unticks it');
  draft = toggleRepair(p, toggleRepair(p, draft, 'late-1', 'pull'), 'late-2', 'pull');
  assert.deepEqual(draft.pullIn, ['late-1', 'late-2']);
  assert.deepEqual(toggleRepair(p, draft, 'late-1', 'pull').pullIn, ['late-2']);
  assert.deepEqual(setRepairMode({ ...draft, pairs: [['a', 'b']], pick: 'c' }, false), { reopen: [], pullIn: ['late-1', 'late-2'], hand: false, pairs: [], pick: null });
});

test('unpair takes one hand pair back; a number that is not in the list changes nothing', () => {
  const draft: RepairDraft = { ...emptyRepair(), hand: true, pairs: [['a', 'b'], ['c', null]], pick: 'd' };
  assert.deepEqual(unpair(draft, 0).pairs, [['c', null]]);
  assert.equal(unpair(draft, 0).pick, null);
  for (const index of [-1, 2, 1.5, Number.NaN]) assert.equal(unpair(draft, index), draft);
});

test('trimRepair drops ticks that are no longer open, and keeps a draft that still fits', () => {
  const p = pod(hostView('contested-round'));
  const [first, second] = repairCandidates(p).open;
  const draft: RepairDraft = { reopen: [first.a, second.a], pullIn: ['gone'], hand: true, pairs: [[first.a, second.a]], pick: null };
  const fits: RepairDraft = { reopen: [first.a], pullIn: [], hand: true, pairs: [[first.a, first.b]], pick: null };
  assert.equal(trimRepair(p, fits), fits);
  const later = copy(p);
  const match = later.state.rounds[0].matches.find((m) => m.a === first.a) as Match;
  match.result = { winner: 'a', games: { a: 2, b: 0, drawn: 0 } };
  assert.deepEqual(trimRepair(later, draft), { reopen: [second.a], pullIn: [], hand: true, pairs: [], pick: null });
});

test('pairStep: pick, let go, pair, and the bye only for an odd pool; never an illegal pair list', () => {
  const start: RepairDraft = { ...emptyRepair(), hand: true };
  let draft = pairStep(start, ['a', 'b', 'c'], 'a');
  assert.equal(draft.pick, 'a');
  assert.equal(pairStep(draft, ['a', 'b', 'c'], 'a').pick, null, 'a second tap lets go');
  assert.equal(pairStep(draft, ['a', 'b', 'c'], 'zz'), draft, 'a player outside the pool');
  draft = pairStep(draft, ['a', 'b', 'c'], 'b');
  assert.deepEqual(draft.pairs, [['a', 'b']]);
  assert.equal(pairStep(draft, ['c'], null), draft, 'the bye needs a picked player');
  draft = pairStep(pairStep(draft, ['c'], 'c'), ['c'], null);
  assert.deepEqual(draft.pairs, [['a', 'b'], ['c', null]]);
  const even = pairStep(start, ['a', 'b'], 'a');
  assert.equal(pairStep(even, ['a', 'b'], null), even, 'no bye in an even pool');
  assert.equal(pairStep({ ...start, pick: 'gone' }, ['a', 'b'], null).pairs.length, 0, 'a pick that left the pool is no pick');

  // Random taps over pools of every size: the pairs never name a player twice, never one outside the pool, and hold at most one bye.
  const rng = seeded(7);
  for (let size = 1; size <= 9; size += 1) {
    const all = Array.from({ length: size }, (_, i) => `p${i}`);
    for (let run = 0; run < 40; run += 1) {
      let d: RepairDraft = { ...emptyRepair(), hand: true };
      for (let tap = 0; tap < 30; tap += 1) {
        const used = new Set(d.pairs.flatMap(([a, b]) => (b === null ? [a] : [a, b])));
        const pool = all.filter((id) => !used.has(id));
        const pickIndex = rng.int(0, size + 1);
        d = pairStep(d, pool, pickIndex === size ? null : pickIndex === size + 1 ? 'stranger' : all[pickIndex]);
        const named = d.pairs.flatMap(([a, b]) => (b === null ? [a] : [a, b]));
        assert.equal(new Set(named).size, named.length, 'a player twice');
        assert.ok(named.every((id) => all.includes(id)), 'a player outside the pool');
        assert.ok(d.pairs.filter(([, b]) => b === null).length <= (size % 2 === 1 ? 1 : 0), 'a bye too many');
        assert.ok(d.pick === null || !named.includes(d.pick), 'the pick is already paired');
      }
    }
  }
});

// ---------- the preview against the real routes ----------

type Room = { w: World; slug: string; hostToken: string; version: number; latest: Snapshot; key: string };

async function hostSend(room: Room, action: Record<string, unknown>): Promise<Answer<WriteAnswer>> {
  const body = { actionId: room.w.actionId(), seen: room.version, ...action };
  const answer = await read<WriteAnswer>(hostRoute({ request: jsonRequest('POST', `/api/drafts/${room.slug}/host`, body, hostHeader(room.hostToken)), env: room.w.env, params: { slug: room.slug } }));
  const snapshot = answer.status === 200 ? answer.body : answer.body.snapshot;
  if (snapshot) {
    room.version = Math.max(room.version, snapshot.version);
    room.latest = snapshot as Snapshot;
  }
  return answer;
}

async function joinRoom(room: Room, handle: string): Promise<string> {
  const body = { actionId: room.w.actionId(), action: 'join', handle, key: room.key, deviceToken: token(`fixes-${handle}-phone`) };
  const answer = await read<WriteAnswer>(playerRoute({ request: jsonRequest('POST', `/api/drafts/${room.slug}`, body), env: room.w.env, params: { slug: room.slug } }));
  assert.equal(answer.status, 200, `${handle} joins`);
  room.version = Math.max(room.version, answer.body.version);
  return answer.body.me?.playerId ?? '';
}

/** One pod of `players` in round 1, with nothing reported, played through the real routes. */
async function roundOne(t: TestContext, players: number): Promise<Room> {
  const w = world(t);
  const hostToken = token('fixes-host-link');
  const create = { actionId: w.actionId(), hostToken, hostKey: HOST_KEY, title: 'Fix night', cubes: [{ name: 'Saltmarsh' }] };
  const born = await read<WriteAnswer>(createRoute({ request: jsonRequest('POST', '/api/drafts', create), env: w.env, params: {} }));
  assert.equal(born.status, 200, 'the draft is made');
  const room: Room = { w, slug: born.body.draft.slug, hostToken, version: born.body.version, latest: born.body, key: born.body.host?.door.key ?? '' };
  for (const handle of ['Juniper', 'Okafor', 'Marisol', 'Rook', 'Sorrel', 'Kestrel', 'Fen', 'Tamsin'].slice(0, players)) await joinRoom(room, handle);
  assert.equal((await hostSend(room, { action: 'fire', flightId: '1' })).status, 200, 'seats go out');
  assert.equal((await hostSend(room, { action: 'start-round', podId: room.latest.pods[0].id, round: 1 })).status, 200, 'round 1 is paired');
  return room;
}

const roundOf = (snapshot: Snapshot): Match[] => {
  const rounds = snapshot.pods[0].state.rounds;
  return rounds[rounds.length - 1].matches;
};

/** Each match as its two players in a fixed order and whether it has a result; the engine picks the side and the number of a new match with the seed. */
const pairsOf = (matches: readonly Match[]): string[] => matches.map((m) => `${[m.a, m.b ?? 'bye'].sort().join('+')}:${m.result === null ? 'open' : 'done'}`).sort();

/** The preview against the stored round: the same pairs, the same match numbers in use, and every match that stayed exactly as it was. */
function sameRound(look: { matches: Match[]; fresh: Match[] }, stored: readonly Match[]): void {
  assert.deepEqual(pairsOf(look.matches), pairsOf(stored));
  assert.deepEqual(look.matches.map((m) => m.table).sort(), stored.map((m) => m.table).sort());
  const fresh = new Set(pairsOf(look.fresh));
  const stays = (m: Match) => !fresh.has(pairsOf([m])[0]);
  assert.deepEqual(look.matches.filter(stays), stored.filter(stays));
}

const sendRepair = (room: Room, draft: RepairDraft) =>
  hostSend(room, {
    action: 'repair',
    podId: room.latest.pods[0].id,
    round: 1,
    ...(draft.reopen.length > 0 ? { reopen: draft.reopen } : {}),
    ...(draft.pullIn.length > 0 ? { pullIn: draft.pullIn } : {}),
    ...(draft.hand ? { pairs: draft.pairs } : {}),
  });

test('preview: one reopened match, paired by the engine, is exactly what the server answers', async (t) => {
  const room = await roundOne(t, 6);
  const p = room.latest.pods[0];
  const [first] = repairCandidates(p).open;
  const draft = toggleRepair(p, emptyRepair(), first.a, 'reopen');
  const look = repairPreview(p, draft);
  assert.ok(look.ok && look.ready && look.exact, 'two players have one pairing, so the preview is a fact');
  assert.deepEqual([...look.all].sort(), [first.a, first.b].sort());
  assert.equal(look.fresh.length, 1);
  const answer = await sendRepair(room, draft);
  assert.equal(answer.status, 200);
  sameRound(look, roundOf(room.latest));
});

test('preview: hand pairs across two reopened matches equal the server answer, match for match', async (t) => {
  const room = await roundOne(t, 6);
  const p = room.latest.pods[0];
  const [first, second, third] = repairCandidates(p).open;
  let draft = setRepairMode(toggleRepair(p, toggleRepair(p, emptyRepair(), first.a, 'reopen'), second.a, 'reopen'), true);
  let look = repairPreview(p, draft);
  assert.ok(look.ok && !look.ready);
  assert.deepEqual([...look.pool].sort(), [first.a, first.b, second.a, second.b].sort(), 'the pool is the four players of the two matches');
  assert.deepEqual(look.matches, [third], 'the match that stays');
  for (const id of [first.a, second.b as string, second.a, first.b as string]) {
    const now = repairPreview(p, draft);
    assert.ok(now.ok);
    draft = pairStep(draft, now.pool, id);
  }
  assert.deepEqual(draft.pairs, [[first.a, second.b], [second.a, first.b]]);
  look = repairPreview(p, draft);
  assert.ok(look.ok && look.ready && look.exact && look.pool.length === 0);
  assert.equal(look.fresh.length, 2);
  const answer = await sendRepair(room, draft);
  assert.equal(answer.status, 200);
  sameRound(look, roundOf(room.latest));
  const after = repairPreview(room.latest.pods[0], emptyRepair());
  assert.deepEqual(after, { ok: false, error: 'nothing-to-repair' }, 'nothing ticked on the new round');
});

test('preview: a late player, the refusals, and the engine pairing of three as a guess', async (t) => {
  const room = await roundOne(t, 6);
  const late = await joinRoom(room, 'Sparrow');
  assert.equal((await hostSend(room, { action: 'add-late', podId: room.latest.pods[0].id, playerId: late })).status, 200, 'the latecomer is seated');
  const p = room.latest.pods[0];
  assert.deepEqual(repairCandidates(p).late, [late]);
  const [first] = repairCandidates(p).open;

  // Alone, the late player would take a bye in a round that had none: the engine refuses, here and on the server.
  const alone = toggleRepair(p, emptyRepair(), late, 'pull');
  assert.deepEqual(repairPreview(p, alone), { ok: false, error: 'late-bye' });
  const refused = await sendRepair(room, alone);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, 'late-bye');
  assert.equal(refused.body.from, 'pod');

  // With a match reopened the pool is three: the engine's own pairing rests on the seed, so the preview says it is a guess.
  const three = toggleRepair(p, alone, first.a, 'reopen');
  const guess = repairPreview(p, three);
  assert.ok(guess.ok && guess.ready && !guess.exact);
  assert.deepEqual([...guess.all].sort(), [late, first.a, first.b].sort());

  // By hand: bad pairs are refused with the engine's code; a full list is what the server stores.
  const wrong: RepairDraft = { ...three, hand: true, pairs: [[first.a, first.b], [late, null]] };
  assert.deepEqual(repairPreview(p, wrong), { ok: false, error: 'late-bye' });
  const twice: RepairDraft = { ...three, hand: true, pairs: [[first.a, late], [late, first.b], [first.b as string, null]] };
  assert.deepEqual(repairPreview(p, twice), { ok: false, error: 'bad-pairs' });
  const hand: RepairDraft = { ...three, hand: true, pairs: [[late, first.a], [first.b as string, null]] };
  const look = repairPreview(p, hand);
  assert.ok(look.ok && look.ready && look.exact);
  const answer = await sendRepair(room, hand);
  assert.equal(answer.status, 200);
  sameRound(look, roundOf(room.latest));
  assert.deepEqual(repairCandidates(room.latest.pods[0]).late, [], 'the round counts for the late player now');
});

test('preview: no round, and a state the engine cannot read, are refusals and never a throw', () => {
  assert.deepEqual(repairPreview(pod(hostView('seated')), emptyRepair()), { ok: false, error: 'no-such-round' });
  const done = pod(hostView('three-pods'), 2);
  assert.deepEqual(repairPreview(done, emptyRepair()), { ok: false, error: 'round-complete' });
  const broken = copy(pod(hostView('round-1-open')));
  (broken.state as { players: unknown }).players = null;
  const look = repairPreview(broken, emptyRepair());
  assert.equal(look.ok, false);
});

// ---------- seat order ----------

test('seat order: seat 1 first, one step up or down, the same order at either end', () => {
  const p = copy(pod(hostView('seated')));
  p.state.players.reverse();
  const order = seatOrder(p);
  assert.deepEqual(order, [...p.state.players].sort((a, b) => a.seat - b.seat).map((x) => x.id));
  const [a, b, c] = order;
  assert.deepEqual(moveInOrder(order, b, -1).slice(0, 3), [b, a, c]);
  assert.deepEqual(moveInOrder(order, b, 1).slice(0, 3), [a, c, b]);
  assert.deepEqual(moveInOrder(order, a, -1), order);
  assert.deepEqual(moveInOrder(order, order[order.length - 1], 1), order);
  assert.deepEqual(moveInOrder(order, 'stranger', 1), order);
  assert.notEqual(moveInOrder(order, a, -1), order, 'always a new list');
});

test('seat order draft: held to the latest pod', () => {
  const p = pod(hostView('seated'));
  const order = seatOrder(p);
  assert.deepEqual(reseatDraft(p, null), order);
  assert.deepEqual(reseatDraft(p, undefined), order);
  const swapped = moveInOrder(order, order[0], 1);
  assert.deepEqual(reseatDraft(p, swapped), swapped);
  assert.deepEqual(reseatDraft(p, ['stranger', order[3], order[3]]), [order[3], ...order.filter((id) => id !== order[3])], 'a player who left goes, the others follow in seat order');
});

test('the server takes the seat order the page builds, and refuses it once a round is paired', async (t) => {
  const w = world(t);
  const hostToken = token('fixes-order-link');
  const born = await read<WriteAnswer>(createRoute({ request: jsonRequest('POST', '/api/drafts', { actionId: w.actionId(), hostToken, hostKey: HOST_KEY, title: 'Order night', cubes: [{ name: 'Saltmarsh' }] }), env: w.env, params: {} }));
  const room: Room = { w, slug: born.body.draft.slug, hostToken, version: born.body.version, latest: born.body, key: born.body.host?.door.key ?? '' };
  for (const handle of ['Juniper', 'Okafor', 'Marisol', 'Rook']) await joinRoom(room, handle);
  await hostSend(room, { action: 'fire', flightId: '1' });
  const p = room.latest.pods[0];
  assert.equal(canReseat(room.latest, p), true);
  const order = moveInOrder(seatOrder(p), seatOrder(p)[0], 1);
  const answer = await hostSend(room, { action: 'reseat', podId: p.id, order });
  assert.equal(answer.status, 200);
  assert.deepEqual(seatOrder(room.latest.pods[0]), order);
  await hostSend(room, { action: 'start-round', podId: p.id, round: 1 });
  assert.equal(canReseat(room.latest, room.latest.pods[0]), false);
  const late = await hostSend(room, { action: 'reseat', podId: p.id, order: seatOrder(p) });
  assert.notEqual(late.status, 200, 'the server agrees with the rule');
});
