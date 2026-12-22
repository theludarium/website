// The seat plan logic of the host's Seats tab: the vote chart and the other lineups come from the engine call the
// server runs, a stored plan is read the way fire reads it (so the rows on the page are the rows the server would
// store), each answer is handed back as it is when nothing changed, and a thrown error comes back as words. The
// tools of one seat or one pod are timed on 120 players. Spec: docs/drafts/PAGES.md sections 4.5, 11.2 and 15.
// Run: node --test tests/drafts/client/host-plan.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOMENTS, moment } from '../../../src/lib/drafts/client/fixtures.ts';
import { addEdits, lineupTry, locksWith, locksWithout, moveCheckFor, PLAN_OUT_OF_DATE, planChanges, planExtras, planKeptKey, reviewPlan, seatTools, tableTools } from '../../../src/lib/drafts/client/host-plan.ts';
import type { PlanReview } from '../../../src/lib/drafts/client/host-plan.ts';
import { checkMove, checkStaging, diffSeatings, editSeating, moveOptions, potentialAdds, potentialSwaps, seatingInFlight } from '../../../src/lib/drafts/fix.ts';
import { DRAFTS_ENGINE_VERSION } from '../../../src/lib/drafts/shared.ts';
import type { HostFlightView, StoredProposal } from '../../../src/lib/drafts/shared.ts';
import { stageFlight } from '../../../src/lib/drafts/stage.ts';
import type { Seating, StageInput, StageResult } from '../../../src/lib/drafts/types.ts';
import { fire } from '../../../src/server/drafts/engine-io.ts';

function flightOf(name: string, status: 'open' | 'staged'): HostFlightView {
  const flight = moment(name).views.host.host?.flights.find((item) => item.status === status);
  assert.ok(flight !== undefined, `${name} has a flight that is ${status}`);
  return structuredClone(flight);
}

function okReview(review: PlanReview | null): Extract<PlanReview, { ok: true }> {
  assert.ok(review !== null && review.ok, review === null ? 'no review' : review.ok ? '' : review.message);
  return review;
}

function inputOf(flight: HostFlightView): StageInput {
  assert.ok(flight.input !== null);
  return flight.input;
}

function proposalOf(flight: HostFlightView): StoredProposal {
  assert.ok(flight.proposal !== null);
  return flight.proposal;
}

/** The rows the server would store if this stored plan fired now. */
function firedRows(flight: HostFlightView): unknown {
  const fired = fire(inputOf(flight), { status: 'staged', proposal: proposalOf(flight), proposal_stale: flight.stale ? 1 : 0 }, true);
  assert.ok(!('error' in fired), 'error' in fired ? `fire refused: ${fired.error}` : '');
  return { rows: fired.rows, tables: fired.pods.map((pod) => ({ table: pod.table, cubeId: pod.cubeId })), lineupBy: fired.lineupBy };
}

const pageRows = (flight: HostFlightView, review: Extract<PlanReview, { ok: true }>): unknown => ({
  rows: review.check.rows,
  tables: review.seating.tables.map((table) => ({ table: table.table, cubeId: table.cubeId })),
  lineupBy: review.check.lineupBy,
});

/** A flight with a stored plan made from a made-up night: `players` players and `cubes` Cubes, rankings spread by a fixed rule. */
function bigFlight(players: number, cubes: number, stale: boolean): HostFlightView {
  const offer = Array.from({ length: cubes }, (_, i) => ({ id: `c${i + 1}`, name: `Cube ${i + 1}` }));
  const input: StageInput = {
    seed: 20261215,
    cubes: offer,
    players: Array.from({ length: players }, (_, i) => {
      const order = offer.map((cube, c) => ({ id: cube.id, at: (c * 7 + i * 5 + ((i * c) % 3)) % cubes })).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
      return { id: `p${String(i + 1).padStart(3, '0')}`, name: `Player ${i + 1}`, ballot: i % 11 === 10 ? null : { ranking: order.slice(0, 1 + (i % 5)).map((item) => item.id), avoid: i % 9 === 4 ? [order[cubes - 1].id] : [] }, priority: i % 4 };
    }),
  };
  const staged = stageFlight(input, { alternatives: false });
  assert.ok(!('error' in staged), 'the made-up night seats');
  const result = staged as StageResult;
  return {
    id: '1',
    status: 'staged',
    seed: input.seed,
    podCount: null,
    lineup: null,
    locks: [],
    featured: null,
    input,
    proposal: { engine: DRAFTS_ENGINE_VERSION, staged: result, seating: structuredClone(result.seating), edits: 0 },
    stale,
    votes: null,
    summary: null,
    lineupBy: null,
    entries: input.players.map((player) => ({ playerId: player.id, hasBallot: player.ballot !== null, enteredBy: player.ballot === null ? null : 'player', updatedAt: '2026-12-12T18:00:00.000Z' })),
  };
}

test('the vote chart and the other lineups are what the engine gives for the same input', () => {
  let seen = 0;
  for (const m of MOMENTS) {
    for (const flight of m.views.host.host?.flights ?? []) {
      if (flight.input === null) {
        assert.equal(planExtras(flight, null), null, `${m.name}: nothing to chart once seats are out`);
        continue;
      }
      seen += 1;
      const extras = planExtras(flight, null);
      const engine = stageFlight(flight.input, { alternatives: true });
      assert.ok(extras !== null && !('error' in engine), m.name);
      assert.deepEqual(extras.tallies, engine.tallies, m.name);
      assert.deepEqual(extras.alternatives, engine.alternatives, m.name);
      assert.equal(extras.tallies.length, flight.input.cubes.length, `${m.name}: one bar a Cube on offer`);
      assert.equal(extras.inputKey, JSON.stringify(flight.input));
    }
  }
  assert.ok(seen >= 8, 'the recordings hold open and stored plans');
});

test('the extras run again only when the input changed, and a refusal gives nothing', () => {
  const flight = flightOf('rankings-in', 'open');
  const first = planExtras(flight, null);
  assert.ok(first !== null);
  assert.equal(planExtras(flight, first), first, 'the same input hands the last answer back');
  assert.equal(planExtras(structuredClone(flight), first), first, 'a fresh poll with the same input does too');
  const input = inputOf(flight);
  const fewer = { ...flight, input: { ...input, players: input.players.slice(0, -1) } };
  assert.notEqual(planExtras(fewer, first), first);
  assert.equal(planExtras({ ...flight, input: { ...input, players: input.players.slice(0, 1) } }, null), null, 'one player cannot be seated');
  assert.equal(planExtras({ ...flight, input: { ...input, players: null as never } }, null), null, 'a throw is caught');
  assert.equal(planExtras({ ...flight, input: null }, first), null);
});

test('a stored plan reads on the page as the server would seat it', () => {
  for (const name of ['found-plan', 'found-plan-stale']) {
    const flight = flightOf(name, 'staged');
    const review = okReview(reviewPlan(flight, null));
    assert.deepEqual(pageRows(flight, review), firedRows(flight), `${name}: the rows of the review are the rows fire stores`);
    assert.deepEqual(review.check, checkStaging(inputOf(flight), seatingInFlight(inputOf(flight), proposalOf(flight).seating), proposalOf(flight).staged), name);
    assert.deepEqual(review.gone, [], name);
    assert.deepEqual(review.check.blocks, [], name);
  }
  const calm = okReview(reviewPlan(flightOf('found-plan', 'staged'), null));
  assert.deepEqual(calm.waiting, []);
  assert.equal(calm.fresh, null, 'a plan that is not stale is not planned again');
  assert.deepEqual(calm.changes, []);
  assert.equal(reviewPlan(flightOf('rankings-in', 'open'), null), null, 'an open flight has no plan to review');
});

test('a stale plan says who waits and who would move if it were planned again', () => {
  const flight = flightOf('found-plan-stale', 'staged');
  const review = okReview(reviewPlan(flight, null));
  const input = inputOf(flight);
  const planned = new Set(proposalOf(flight).seating.tables.flatMap((table) => table.seats));
  assert.deepEqual(review.waiting, input.players.map((player) => player.id).filter((id) => !planned.has(id)));
  assert.equal(review.waiting.length, 1, 'one player joined after the plan');
  const again = stageFlight(input, { alternatives: false });
  assert.ok(!('error' in again));
  assert.deepEqual(review.fresh, again);
  assert.deepEqual(review.changes, diffSeatings(review.seating, again.seating));
  assert.ok(review.changes.some((change) => change.playerId === review.waiting[0] && change.from === null), 'the player who joined would get a seat');
  const changes = planChanges(flight, review);
  assert.deepEqual(changes.joined, review.waiting);
  assert.equal(changes.left, 0);
  assert.equal(changes.reranked.length, 1, 'one player ranked after the plan');
  assert.equal(planChanges(flight, review), changes, 'worked out once for each review');
  assert.deepEqual(planChanges(flightOf('found-plan', 'staged'), okReview(reviewPlan(flightOf('found-plan', 'staged'), null))), { joined: [], left: 0, reranked: [] });
  assert.deepEqual(planChanges(flight, { ok: false, key: '', error: 'out-of-date', message: '' }), { joined: [], left: 0, reranked: [] });
});

test('a player who left is taken out of the plan, as fire does', () => {
  const flight = flightOf('found-plan', 'staged');
  const input = inputOf(flight);
  const left = proposalOf(flight).seating.tables[0].seats[1];
  const after: HostFlightView = { ...flight, stale: true, input: { ...input, players: input.players.filter((player) => player.id !== left) }, entries: flight.entries.filter((entry) => entry.playerId !== left) };
  const review = okReview(reviewPlan(after, null));
  assert.deepEqual(review.gone, [left]);
  assert.ok(!review.seating.tables.some((table) => table.seats.includes(left)) && !review.seating.unseated.includes(left), 'the plan no longer names them');
  assert.equal(review.seating.tables[0].seats.length, proposalOf(flight).seating.tables[0].seats.length - 1, 'nobody else moved');
  assert.ok(!review.check.rows.some((row) => row.playerId === left));
  assert.deepEqual(review.check.blocks, [], 'a leaver is not a block');
  assert.deepEqual(pageRows(after, review), firedRows(after), 'and the server seats the same rows');
  assert.equal(planChanges(after, review).left, 1);
  assert.deepEqual(proposalOf(after).seating, proposalOf(flight).seating, 'the stored plan is not changed');
});

test('a plan edited by hand shows its blocks and warnings, and fire agrees', () => {
  const flight = flightOf('found-plan', 'staged');
  const proposal = proposalOf(flight);
  const cubes = inputOf(flight).cubes.map((cube) => cube.id);
  let seating: Seating = proposal.seating;
  // Everyone but one player leaves pod 2 for no seat: a pod of one is a block.
  for (const id of proposal.seating.tables[1].seats.slice(1)) {
    const next = editSeating(seating, { kind: 'unseat', playerId: id }, cubes);
    assert.ok(!('error' in next));
    seating = next;
  }
  const edited: HostFlightView = { ...flight, proposal: { ...proposal, seating, edits: 5 } };
  const review = okReview(reviewPlan(edited, null));
  assert.deepEqual(review.check.blocks.map((block) => block.code), ['table-too-small']);
  assert.ok(review.check.warnings.some((warning) => warning.code === 'unseated'));
  assert.deepEqual(review.waiting, [], 'players with no seat are still named in the plan');
  const fired = fire(inputOf(edited), { status: 'staged', proposal: edited.proposal, proposal_stale: 0 }, false);
  assert.ok('error' in fired && fired.error === 'blocked');
  assert.deepEqual(fired.blocks, review.check.blocks);
});

test('the review is handed back as it is until the plan, the input or the stale mark changes', () => {
  const flight = flightOf('found-plan-stale', 'staged');
  const first = reviewPlan(flight, null);
  assert.equal(reviewPlan(flight, first), first);
  assert.equal(reviewPlan(structuredClone(flight), first), first, 'a fresh poll with the same plan');
  assert.notEqual(reviewPlan({ ...flight, stale: false }, first), first);
  assert.notEqual(reviewPlan({ ...flight, proposal: { ...proposalOf(flight), edits: 1 } }, first), first);
  const input = inputOf(flight);
  assert.notEqual(reviewPlan({ ...flight, input: { ...input, podCount: 2 } }, first), first);
  assert.equal(reviewPlan({ ...flight, proposal: null }, first), null);
  assert.equal(reviewPlan({ ...flight, input: null }, first), null);
});

test('a refusal and a thrown error come back as words, never as an exception', () => {
  const flight = flightOf('found-plan', 'staged');
  const input = inputOf(flight);
  const refused = reviewPlan({ ...flight, input: { ...input, cubes: [] } }, null);
  assert.ok(refused !== null && !refused.ok);
  assert.equal(refused.error, 'no-cubes');
  assert.ok(refused.message.length > 0);
  const thrown = reviewPlan({ ...flight, input: { ...input, players: null as never } }, null);
  assert.ok(thrown !== null && !thrown.ok);
  assert.equal(thrown.error, 'out-of-date');
  assert.equal(thrown.message, PLAN_OUT_OF_DATE);
  assert.equal(reviewPlan(flight, thrown)?.ok, true, 'a failed review is not kept for another plan');
  for (const review of [refused, thrown]) {
    assert.equal(seatTools(flight, review, '1', null), null);
    assert.equal(tableTools(flight, review, 1, null), null);
    assert.equal(moveCheckFor(flight, review, '1', 1), null);
    assert.deepEqual(addEdits(review, '1', 1), []);
  }
});

test('the tools of one seat and one pod are the engine tools, worked out once', () => {
  const flight = flightOf('found-plan-stale', 'staged');
  const review = okReview(reviewPlan(flight, null));
  const input = inputOf(flight);
  const seated = review.seating.tables[0].seats[0];
  const tools = seatTools(flight, review, seated, null);
  assert.ok(tools !== null);
  assert.equal(tools.playerId, seated);
  assert.deepEqual(tools.moves, moveOptions(input, review.seating, seated));
  assert.deepEqual(tools.swaps, potentialSwaps(input, review.seating, seated));
  assert.ok(tools.moves.length > 0 && tools.moves.every((move) => move.table !== 1), 'every other pod');
  assert.equal(seatTools(flight, review, seated, tools), tools, 'the same seat hands the last answer back');
  assert.equal(seatTools(structuredClone(flight), okReview(reviewPlan(structuredClone(flight), review)), seated, tools), tools);
  const other = seatTools(flight, review, review.seating.tables[0].seats[1], tools);
  assert.ok(other !== null && other !== tools, 'another player is worked out afresh');
  const waiting = seatTools(flight, review, review.waiting[0], null);
  assert.ok(waiting !== null);
  assert.equal(waiting.moves.length, review.seating.tables.length, 'a player with no seat may go to any pod');
  assert.deepEqual(waiting.swaps, []);

  const pod = tableTools(flight, review, 2, null);
  assert.ok(pod !== null);
  assert.equal(pod.table, 2);
  assert.deepEqual(pod.adds, potentialAdds(input, review.seating, 2));
  assert.equal(pod.adds[0].player, review.waiting[0], 'players with no seat lead the list');
  assert.equal(tableTools(flight, review, 2, pod), pod);
  assert.notEqual(tableTools(flight, review, 1, pod), pod);

  assert.deepEqual(moveCheckFor(flight, review, seated, 2), checkMove(input, review.seating, seated, 2));
  assert.equal(moveCheckFor(flight, review, seated, 1)?.ok, false, 'the pod they sit at is no move');
  assert.equal(moveCheckFor({ ...flight, input: null }, review, seated, 2), null);

  const edited = reviewPlan({ ...flight, proposal: { ...proposalOf(flight), edits: 1 } }, review);
  assert.ok(edited !== null && edited !== review);
  assert.notEqual(seatTools(flight, edited, seated, tools), tools, 'a changed plan works the seat out again');
});

test('the edits that seat a player: add first when the plan does not name them', () => {
  const flight = flightOf('found-plan-stale', 'staged');
  const review = okReview(reviewPlan(flight, null));
  const joined = review.waiting[0];
  const seated = review.seating.tables[0].seats[0];
  assert.deepEqual(addEdits(review, joined, 2), [{ kind: 'add-player', playerId: joined }, { kind: 'seat', playerId: joined, table: 2 }]);
  assert.deepEqual(addEdits(review, seated, 2), [{ kind: 'seat', playerId: seated, table: 2 }]);
  assert.deepEqual(addEdits(review, seated, 1), [], 'already at that pod');
  assert.deepEqual(addEdits(review, seated, 9), [], 'no such pod');
  // The edits land on the real plan, one after the other.
  const cubes = inputOf(flight).cubes.map((cube) => cube.id);
  let seating: Seating = review.seating;
  for (const edit of addEdits(review, joined, 2)) {
    const next = editSeating(seating, edit, cubes);
    assert.ok(!('error' in next), 'error' in next ? next.error : '');
    seating = next;
  }
  assert.equal(seating.tables[1].seats.at(-1), joined);
});

test('locks are sent whole: one a player, the last given', () => {
  const flight = { ...flightOf('rankings-in', 'open'), locks: [{ playerId: '1', cubeId: 'a' }, { playerId: '2', cubeId: 'b' }] };
  assert.deepEqual(locksWith(flight, { playerId: '3', cubeId: 'a' }), [...flight.locks, { playerId: '3', cubeId: 'a' }]);
  assert.deepEqual(locksWith(flight, { playerId: '1', cubeId: 'b' }), [{ playerId: '2', cubeId: 'b' }, { playerId: '1', cubeId: 'b' }]);
  assert.deepEqual(locksWithout(flight, '1'), [{ playerId: '2', cubeId: 'b' }]);
  assert.deepEqual(locksWithout(flight, '9'), flight.locks);
  assert.notEqual(locksWithout(flight, '9')[0], flight.locks[0], 'copies, so the snapshot is never changed');
  assert.equal(flight.locks.length, 2);
  // A lock of a player who left is never sent back: the server would refuse the whole list.
  const left = { ...flight, locks: [{ playerId: '999', cubeId: 'a' }, ...flight.locks] };
  assert.deepEqual(locksWith(left, { playerId: '3', cubeId: 'a' }), [...flight.locks, { playerId: '3', cubeId: 'a' }]);
  assert.deepEqual(locksWithout(left, '1'), [{ playerId: '2', cubeId: 'b' }]);
});

test('the kept key changes when the input changes, and holds no name', () => {
  const flight = flightOf('found-plan-stale', 'staged');
  const key = planKeptKey(flight);
  assert.match(key, /^[A-Za-z0-9:.]{3,40}$/);
  assert.equal(planKeptKey(structuredClone(flight)), key);
  const input = inputOf(flight);
  assert.notEqual(planKeptKey({ ...flight, input: { ...input, players: input.players.slice(0, -1) } }), key);
  assert.notEqual(planKeptKey({ ...flight, proposal: { ...proposalOf(flight), edits: 1 } }), key);
  assert.notEqual(planKeptKey({ ...flight, id: '77' }), key);
  for (const player of input.players) assert.ok(!key.includes(player.name));
});

test('a lineup picked by hand is tried in the browser with the engine call the server runs', () => {
  const flight = flightOf('twelve-three-cubes', 'open');
  const input = inputOf(flight);
  const cubes = input.cubes.map((cube) => cube.id);
  assert.equal(lineupTry(flight, []), null);
  const one = lineupTry(flight, [cubes[2]]);
  const engine = stageFlight({ ...input, lineup: [cubes[2]] }, { alternatives: false });
  assert.ok(one !== null && one.ok && !('error' in engine));
  assert.deepEqual(one.totals, engine.totals);
  assert.equal(one.pods, 1);
  assert.equal(lineupTry(structuredClone(flight), [cubes[2]]), one, 'the last answer is kept');
  const two = lineupTry(flight, [cubes[2], cubes[0]]);
  assert.ok(two !== null && two.ok && two !== one);
  assert.equal(two.pods, 2);
  const refused = lineupTry({ ...flight, input: { ...input, podCount: 1 } }, [cubes[0], cubes[1]]);
  assert.ok(refused !== null && !refused.ok);
  assert.equal(refused.error, 'pods-lineup-mismatch');
  const thrown = lineupTry({ ...flight, input: { ...input, players: null as never } }, [cubes[0]]);
  assert.ok(thrown !== null && !thrown.ok);
  assert.equal(thrown.error, 'out-of-date');
  assert.equal(lineupTry({ ...flight, input: null }, [cubes[0]]), null);
});

test('120 players: the review and the tools of one seat stay quick', (t) => {
  const flight = bigFlight(120, 12, true);
  const input = inputOf(flight);
  let start = performance.now();
  const review = okReview(reviewPlan(flight, null));
  const reviewMs = performance.now() - start;
  assert.equal(review.check.rows.length, 120);
  assert.deepEqual(review.check.blocks, []);
  assert.deepEqual(pageRows(flight, review), firedRows(flight));

  const player = review.seating.tables[0].seats[0];
  start = performance.now();
  const tools = seatTools(flight, review, player, null);
  const seatMs = performance.now() - start;
  assert.ok(tools !== null);
  assert.equal(tools.moves.length, review.seating.tables.length - 1);

  start = performance.now();
  const pod = tableTools(flight, review, 1, null);
  const podMs = performance.now() - start;
  assert.ok(pod !== null && pod.adds.length > 0);

  start = performance.now();
  const move = moveCheckFor(flight, review, player, 2);
  const moveMs = performance.now() - start;
  assert.ok(move !== null && move.ok);

  start = performance.now();
  const extras = planExtras(flight, null);
  const extrasMs = performance.now() - start;
  assert.ok(extras !== null && extras.tallies.length === 12);

  start = performance.now();
  assert.equal(reviewPlan(flight, review), review);
  assert.equal(seatTools(flight, review, player, tools), tools);
  const cachedMs = performance.now() - start;

  const line = `120 players, 12 Cubes, ${review.seating.tables.length} pods: reviewPlan (stale, plans again) ${reviewMs.toFixed(1)} ms, seatTools ${seatMs.toFixed(1)} ms, tableTools ${podMs.toFixed(1)} ms, moveCheckFor ${moveMs.toFixed(1)} ms, planExtras ${extrasMs.toFixed(1)} ms, both again from the last answer ${cachedMs.toFixed(1)} ms`;
  t.diagnostic(line);
  console.log(line);
  // Generous bounds for a slow test machine; a mid-range phone is several times slower than this one.
  assert.ok(reviewMs < 3000, `reviewPlan took ${reviewMs} ms`);
  assert.ok(seatMs < 1500, `seatTools took ${seatMs} ms`);
  assert.ok(podMs < 1500 && moveMs < 1500);
  assert.ok(input.players.length === 120);
});
