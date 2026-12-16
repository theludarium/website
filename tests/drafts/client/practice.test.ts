// The practice tools: invented players, random rankings and random results, as the same bodies a host's own taps
// make. Each body passes the server's reader once sealed. Nothing is made for a draft that is not a live practice
// draft. Spec: docs/drafts/PAGES.md sections 4.8 and 15.
// Run: node --test tests/drafts/client/practice.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sealHost } from '../../../src/lib/drafts/client/actions.ts';
import type { HostBody } from '../../../src/lib/drafts/client/actions.ts';
import { PRACTICE_NAMES } from '../../../src/lib/drafts/client/app.ts';
import { MOMENTS, moment } from '../../../src/lib/drafts/client/fixtures.ts';
import { PRACTICE_SCORES, practiceBallot, practiceFill, practiceRound } from '../../../src/lib/drafts/client/practice.ts';
import { SCORE_KEYS } from '../../../src/lib/drafts/client/acts.ts';
import type { Snapshot } from '../../../src/lib/drafts/shared.ts';
import { cleanHandle, handleKey, readHostAction } from '../../../src/lib/drafts/validate.ts';

let n = 0;
const ids = { actionId: () => `a${String((n += 1)).padStart(21, '0')}`, token: () => 'x'.repeat(43) };

/** A steady stand-in for Math.random. */
function dice(seed = 7): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const practice = (name: string): Snapshot => {
  const snapshot = structuredClone(moment(name).views.host);
  snapshot.draft.practice = true;
  return snapshot;
};

function passes(body: HostBody, at: string): void {
  const read = readHostAction(JSON.parse(JSON.stringify(sealHost(body, 3, ids))));
  assert.ok(!('error' in read), `${at}: the server reads it: ${JSON.stringify(body)}`);
}

test('no recorded draft is a practice draft, so every tool makes nothing or refuses', () => {
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    assert.notEqual(snapshot.draft.practice, true);
    assert.deepEqual(practiceFill(snapshot, 8, dice()), [], m.name);
    for (const pod of snapshot.pods) assert.deepEqual(practiceRound(snapshot, pod.id, dice(), []), [], m.name);
    assert.throws(() => practiceBallot(snapshot, snapshot.players[0]?.id ?? '1', dice()), /practice/, m.name);
  }
});

test('a practice draft that is closed is left alone too', () => {
  const closed = practice('closed');
  assert.deepEqual(practiceFill(closed, 4, dice()), []);
  assert.deepEqual(practiceRound(closed, closed.pods[0].id, dice(), []), []);
  assert.throws(() => practiceBallot(closed, '1', dice()), /practice/);
});

test('practiceFill adds invented names nobody has yet', () => {
  const lobby = practice('lobby');
  const taken = new Set(lobby.players.map((player) => handleKey(player.handle)));
  const bodies = practiceFill(lobby, 5, dice());
  assert.equal(bodies.length, 5);
  const added = new Set<string>();
  for (const body of bodies) {
    assert.equal(body.action, 'add-player');
    if (body.action !== 'add-player') continue;
    assert.ok(PRACTICE_NAMES.includes(body.handle));
    assert.equal(cleanHandle(body.handle), body.handle);
    assert.ok(!taken.has(handleKey(body.handle)), `${body.handle} is already in the draft`);
    assert.ok(!added.has(body.handle), `${body.handle} twice`);
    added.add(body.handle);
    passes(body, 'fill');
  }
  // It never makes more players than it has names for, and nothing for a silly count.
  const free = PRACTICE_NAMES.filter((name) => !taken.has(handleKey(name))).length;
  assert.equal(practiceFill(lobby, 500, dice()).length, free);
  for (const count of [0, -3, 2.5, Number.NaN]) assert.deepEqual(practiceFill(lobby, count, dice()), []);
  // A different draw starts somewhere else in the list, so two fills do not always open with the same name.
  const starts = new Set([0.01, 0.3, 0.6, 0.95].map((share) => JSON.stringify(practiceFill(lobby, 1, () => share))));
  assert.ok(starts.size > 1);
  // Once seats are out there is nobody to add this way.
  assert.deepEqual(practiceFill(practice('seated'), 3, dice()), []);
});

test('practiceBallot ranks the Cubes on offer, each once', () => {
  const lobby = practice('twelve-three-cubes');
  const cubes = lobby.cubes.map((cube) => cube.id).sort();
  const lengths = new Set<number>();
  const orders = new Set<string>();
  const random = dice(11);
  for (let i = 0; i < 60; i += 1) {
    const body = practiceBallot(lobby, lobby.players[i % lobby.players.length].id, random);
    assert.equal(body.action, 'set-ballot');
    if (body.action !== 'set-ballot') continue;
    assert.ok(Array.isArray(body.ranking));
    const ranking = body.ranking ?? [];
    assert.equal(new Set(ranking).size, ranking.length, 'no Cube twice');
    for (const id of ranking) assert.ok(cubes.includes(id));
    assert.ok(ranking.length >= cubes.length - 1 && ranking.length <= cubes.length);
    assert.equal(body.flightId, lobby.flights[0].id);
    lengths.add(ranking.length);
    orders.add(ranking.join(','));
    passes(body, 'ballot');
  }
  assert.ok(orders.size > 3, 'the rankings differ');
  assert.deepEqual([...lengths].sort(), [cubes.length - 1, cubes.length], 'some leave the last Cube unranked');
  assert.throws(() => practiceBallot(practice('seated'), '1', dice()), /seats are already out/);
});

test('practiceRound fills each open match of the latest round and leaves the rest alone', () => {
  const open = practice('round-1-open');
  const pod = open.pods[0];
  const round = pod.state.rounds[pod.state.rounds.length - 1];
  const waiting = round.matches.filter((match) => match.b !== null && match.result === null && match.dispute === null);
  assert.ok(waiting.length >= 2);
  const bodies = practiceRound(open, pod.id, dice(), []);
  assert.equal(bodies.length, waiting.length);
  assert.deepEqual(bodies.map((body) => (body.action === 'set-result' ? body.playerId : '')), waiting.map((match) => match.a), 'told from player A, in match order');
  for (const body of bodies) {
    assert.equal(body.action, 'set-result');
    if (body.action !== 'set-result') continue;
    assert.equal(body.podId, pod.id);
    assert.equal(body.round, round.number);
    passes(body, 'round');
  }
  // A match with a player the host plays as is skipped.
  const skipped = practiceRound(open, pod.id, dice(), [waiting[0].a]);
  assert.equal(skipped.length, waiting.length - 1);
  assert.ok(!skipped.some((body) => body.action === 'set-result' && body.playerId === waiting[0].a));
  const other = waiting[1].b;
  assert.ok(other !== null);
  assert.equal(practiceRound(open, pod.id, dice(), [other]).length, waiting.length - 1, 'player B counts too');
  // A disputed score is a host's call, not a coin flip.
  const dispute = practice('dispute');
  const disputed = dispute.pods[0].state.rounds.at(-1)?.matches.filter((match) => match.dispute !== null).map((match) => match.a) ?? [];
  assert.ok(disputed.length > 0);
  assert.ok(!practiceRound(dispute, dispute.pods[0].id, dice(), []).some((body) => body.action === 'set-result' && disputed.includes(body.playerId)));
  // Nothing to do: no such pod, no round yet, a round all in, a finished pod.
  assert.deepEqual(practiceRound(open, 'nope', dice(), []), []);
  assert.deepEqual(practiceRound(practice('seated'), practice('seated').pods[0].id, dice(), []), []);
  assert.deepEqual(practiceRound(practice('round-3-done'), practice('round-3-done').pods[0].id, dice(), []), []);
  assert.deepEqual(practiceRound(practice('finished'), practice('finished').pods[0].id, dice(), []), []);
});

test('the scores it draws are ones the score pad offers, and a bad random stays in range', () => {
  for (const key of PRACTICE_SCORES) assert.ok(Object.hasOwn(SCORE_KEYS, key), key);
  const open = practice('round-1-open');
  for (const random of [() => 1, () => -4, () => Number.NaN, () => Number.POSITIVE_INFINITY, () => 'x' as unknown as number]) {
    for (const body of practiceRound(open, open.pods[0].id, random, [])) passes(body, 'odd random');
    passes(practiceBallot(practice('lobby'), '1', random), 'odd random');
    for (const body of practiceFill(practice('lobby'), 2, random)) passes(body, 'odd random');
  }
});
