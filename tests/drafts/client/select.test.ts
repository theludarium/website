// What the pages work out from a snapshot: every phase in the stated order, match sides, pod or event standings,
// names of removed players and Cubes, and the table for which ranking the screen draws. The pods here are real
// engine states, played through `applyPodAction`, and the last tests read the snapshots recorded from the real
// routes. Spec: docs/drafts/PAGES.md sections 3.1, 3.5 and 12.1.
// Run: node --test tests/drafts/client/select.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOMENTS, poison } from '../../../src/lib/drafts/client/fixtures.ts';
import type { Pending, PlayerUi } from '../../../src/lib/drafts/client/model.ts';
import { ballotShown, fixWindowEnds, myMatch, mySeat, namesOf, playerPhase, REMOVED, roundFacts, standingsFor, waitingPlayers } from '../../../src/lib/drafts/client/select.ts';
import { applyPodAction, createPod } from '../../../src/lib/drafts/pod.ts';
import type { FlightStatus, MeView, PodView, Snapshot } from '../../../src/lib/drafts/shared.ts';
import { eventStandings, podStandings } from '../../../src/lib/drafts/standings.ts';
import type { PodAction, PodState, ResultInput, SeatReason } from '../../../src/lib/drafts/types.ts';
import { reasonText } from '../../../src/lib/drafts/words.ts';

const SLUG = 'K7M2QX9BTW';
const HOST = { role: 'host' } as const;
// Ids 1 to 8 are Juniper, Okafor, Marisol, Rook, Sorrel, Kestrel, Fen and Bramble.
const HANDLES = ['Juniper', 'Okafor', 'Marisol', 'Rook', 'Sorrel', 'Kestrel', 'Fen', 'Bramble', 'Tansy', 'Quill', 'Larkin', 'Wren'];
const CUBES = ['Lantern', 'Thicket', 'Hollow Crown'];

function act(state: PodState, action: PodAction): PodState {
  const out = applyPodAction(state, action);
  if ('error' in out) throw new Error(`the engine refused: ${out.error}`);
  return out.state;
}

/** A pod of these player ids, seated in the order given. */
function newPod(ids: string[], seed = 7): PodState {
  const pod = createPod({ seed, plannedRounds: 3, players: ids.map((id, i) => ({ id, seat: i + 1 })) });
  if ('error' in pod) throw new Error(pod.error);
  return pod;
}

const pair = (state: PodState, round: number): PodState => act(state, { type: 'start-round', actor: HOST, round });
const report = (state: PodState, round: number, player: string, result: ResultInput): PodState =>
  act(state, { type: 'report', actor: { role: 'player', id: player }, round, player, result });

/** Every open match of the latest round gets a 2-0 for its side a, sent by that player. */
function playOut(state: PodState): PodState {
  const round = state.rounds[state.rounds.length - 1];
  let next = state;
  for (const match of round.matches) if (match.b !== null && match.result === null) next = report(next, round.number, match.a, { kind: 'games', won: 2, lost: 0 });
  return next;
}

function podView(id: string, table: number, cubeId: string, state: PodState, flightId = '1'): PodView {
  const { seed: _seed, ...open } = state;
  return {
    id,
    flightId,
    table,
    cubeId,
    status: state.finished ? 'finished' : state.rounds.length > 0 ? 'playing' : 'seated',
    state: open,
    timer: { round: state.rounds.length, state: 'idle', lengthMs: 3_000_000, remainingMs: 3_000_000, endsAt: null },
    standings: podStandings(state),
  };
}

type Parts = {
  status?: Snapshot['draft']['status'];
  doorOpen?: boolean;
  closedAt?: string | null;
  flights?: [FlightStatus, ...FlightStatus[]];
  players?: number;
  pods?: { id: string; cubeId: string; state: PodState; flightId?: string }[];
  me?: MeView | null;
};

function snapshot(parts: Parts = {}): Snapshot {
  const pods = (parts.pods ?? []).map((pod, i) => podView(pod.id, i + 1, pod.cubeId, pod.state, pod.flightId));
  const states = (parts.pods ?? []).map((pod) => pod.state);
  return {
    draft: {
      slug: SLUG,
      title: 'Thursday Cube night',
      status: parts.status ?? 'live',
      closesAt: '2026-12-16T19:00:00.000Z',
      closedAt: parts.closedAt ?? null,
      roundMinutes: 50,
      practice: false,
      doorOpen: parts.doorOpen ?? true,
    },
    cubes: CUBES.map((name, i) => ({ id: String(i + 1), libraryId: null, name, owner: '' })),
    players: HANDLES.slice(0, parts.players ?? 8).map((handle, i) => ({ id: String(i + 1), handle })),
    flights: (parts.flights ?? ['open']).map((status, i) => ({ id: String(i + 1), number: i + 1, status, entered: parts.players ?? 8, ballots: 0 })),
    pods,
    standings: states.length >= 2 ? eventStandings(states, 7) : null,
    standingsFinal: states.length > 0 && states.every((state) => state.finished),
    version: 12,
    now: '2026-12-15T19:00:00.000Z',
    minPollMs: 5_000,
    me: parts.me ?? null,
    host: null,
  };
}

const REASON: SeatReason = { code: 'first-choice', rank: 1, ranked: 3, misses: [], line: null };

function me(playerId: string, more: Partial<MeView> = {}): MeView {
  return { playerId, holdId: '70', holds: 1, contested: false, entries: [{ flightId: '1', hasBallot: false, ballot: null, enteredBy: null }], seats: [], ...more };
}

const seatIn = (podId: string, flightId = '1'): MeView['seats'][number] => ({ flightId, podId, rank: 1, avoided: false, carry: 0, reason: REASON, lineupBy: 'vote' });

const EIGHT = ['1', '2', '3', '4', '5', '6', '7', '8'];
const phase = (snap: Snapshot | null, more: Partial<Parameters<typeof playerPhase>[0]> = {}) =>
  playerPhase({ slug: SLUG, snapshot: snap, trouble: null, door: null, watching: false, ...more });

// ---------- names ----------

test('names come from the snapshot, and an id that is gone reads as removed', () => {
  const names = namesOf(snapshot());
  assert.equal(names.players.get('1'), 'Juniper');
  assert.equal(names.cubes.get('2'), 'Thicket');
  assert.equal(names.players.get('99'), 'a removed player');
  assert.equal(names.cubes.get('99'), 'a removed Cube');
  assert.deepEqual(REMOVED, { player: 'a removed player', cube: 'a removed Cube' });
  assert.equal(names.players.has('99'), false, '`has` still tells the truth');
  assert.equal(names.players.size, 8);
});

test('the engine sentences use the removed names, never a bare id', () => {
  const names = namesOf(snapshot());
  const row = { playerId: '1', table: 1, seat: 1, cubeId: '77', rank: 1, avoided: false, carry: 0, reason: REASON };
  const text = reasonText(row, names, { tables: 2, players: 16, lineupBy: 'vote' }).player;
  assert.ok(text.includes('a removed Cube'), text);
  assert.ok(!text.includes('77'), text);
});

// ---------- phases, in the stated order ----------

test('trouble comes first, whatever else is known', () => {
  for (const why of ['gone', 'not-set-up', 'preview', 'unavailable'] as const) {
    assert.deepEqual(phase(snapshot({ me: me('1') }), { trouble: why }), { kind: 'trouble', why });
    assert.deepEqual(phase(null, { slug: null, trouble: why }), { kind: 'trouble', why });
  }
});

test('home: no slug', () => {
  assert.deepEqual(phase(null, { slug: null }), { kind: 'home' });
  assert.deepEqual(phase(snapshot({ me: me('1') }), { slug: null, door: { code: 'B7KQ2' }, watching: true }), { kind: 'home' });
});

test('opening: a slug, no snapshot yet and no door held', () => {
  assert.deepEqual(phase(null), { kind: 'opening' });
  assert.deepEqual(phase(null, { watching: true }), { kind: 'opening' });
});

test('record: closed or frozen wins over join, watch and every player phase', () => {
  const pods = [{ id: '5', cubeId: '1', state: newPod(EIGHT) }];
  for (const status of ['closed', 'frozen'] as const) {
    assert.deepEqual(phase(snapshot({ status, doorOpen: false })), { kind: 'record', status });
    assert.deepEqual(phase(snapshot({ status }), { door: { key: 'x' }, watching: true }), { kind: 'record', status });
    assert.deepEqual(phase(snapshot({ status, flights: ['running'], pods, me: me('1', { seats: [seatIn('5')] }) })), { kind: 'record', status });
  }
});

test('join: no player on this phone and a door is held, before or after the snapshot lands', () => {
  assert.deepEqual(phase(null, { door: { key: 'x' } }), { kind: 'join' });
  assert.deepEqual(phase(null, { door: { code: 'B7KQ2' } }), { kind: 'join' });
  assert.deepEqual(phase(snapshot(), { door: { key: 'x' } }), { kind: 'join' });
  assert.deepEqual(phase(snapshot(), { door: { key: 'x' }, watching: true }), { kind: 'join' }, 'join is tried before watch');
  assert.deepEqual(phase(snapshot({ flights: ['running'] }), { door: { code: 'B7KQ2' } }), { kind: 'join' }, 'a late join is still a join');
});

test('a held door on a draft that already has this phone goes straight to the player view', () => {
  assert.deepEqual(phase(snapshot({ me: me('1') }), { door: { key: 'x' } }), { kind: 'rank', flightId: '1' });
});

test('watch: no player on this phone and the person chose to look only', () => {
  assert.deepEqual(phase(snapshot(), { watching: true }), { kind: 'watch' });
  assert.deepEqual(phase(snapshot({ doorOpen: false }), { watching: true }), { kind: 'watch' }, 'watch is tried before door');
});

test('door: live, no player on this phone, and no door held or the door is shut', () => {
  assert.deepEqual(phase(snapshot()), { kind: 'door', shut: false });
  assert.deepEqual(phase(snapshot({ doorOpen: false })), { kind: 'door', shut: true });
  assert.deepEqual(phase(snapshot({ doorOpen: false }), { door: { key: 'x' } }), { kind: 'door', shut: true }, 'a shut door refuses every join');
});

test('rank: entered in a flight that is open or staged', () => {
  assert.deepEqual(phase(snapshot({ flights: ['open'], me: me('1') })), { kind: 'rank', flightId: '1' });
  assert.deepEqual(phase(snapshot({ flights: ['staged'], me: me('1') })), { kind: 'rank', flightId: '1' });
  assert.deepEqual(phase(snapshot({ flights: ['open'], me: me('1', { contested: true }) })), { kind: 'rank', flightId: '1' }, 'contested is an overlay, not a phase');
});

test('wait-seat: a flight is running and the player has no seat in it', () => {
  const pods = [{ id: '5', cubeId: '1', state: newPod(EIGHT) }];
  assert.deepEqual(phase(snapshot({ flights: ['running'], players: 9, pods, me: me('9') })), { kind: 'wait-seat' }, 'entered, then taken off the plan');
  assert.deepEqual(phase(snapshot({ flights: ['running'], players: 9, pods, me: me('9', { entries: [] }) })), { kind: 'wait-seat' }, 'a late join');
  assert.deepEqual(phase(snapshot({ flights: ['open'], me: me('1', { entries: [] }) })), { kind: 'wait-seat' }, 'in the draft with nothing to rank: a host has to place them');
});

test('seat, round, between and done follow the pod', () => {
  let state = newPod(EIGHT);
  const at = (s: PodState) => phase(snapshot({ flights: [s.finished && s.rounds.length > 0 ? 'finished' : 'running'], pods: [{ id: '5', cubeId: '2', state: s }], me: me('1', { seats: [seatIn('5')] }) }));
  assert.deepEqual(at(state), { kind: 'seat', podId: '5' });
  state = pair(state, 1);
  assert.deepEqual(at(state), { kind: 'round', podId: '5', round: 1 });
  state = report(state, 1, '1', { kind: 'games', won: 2, lost: 1 });
  assert.deepEqual(at(state), { kind: 'round', podId: '5', round: 1 }, 'my result is in, the round is not complete');
  state = playOut(state);
  assert.deepEqual(at(state), { kind: 'between', podId: '5' });
  state = pair(state, 2);
  assert.deepEqual(at(state), { kind: 'round', podId: '5', round: 2 });
  state = playOut(pair(playOut(state), 3));
  assert.deepEqual(at(state), { kind: 'between', podId: '5' }, 'all rounds played, not yet finished');
  state = act(state, { type: 'finish', actor: HOST });
  assert.deepEqual(at(state), { kind: 'done', podId: '5' });
});

test('done holds while other pods of the flight still play', () => {
  let done = playOut(pair(newPod(['1', '2']), 1));
  done = playOut(pair(done, 2));
  done = playOut(pair(done, 3));
  done = act(done, { type: 'finish', actor: HOST });
  const pods = [
    { id: '5', cubeId: '1', state: done },
    { id: '6', cubeId: '2', state: pair(newPod(['3', '4', '5', '6']), 1) },
  ];
  assert.deepEqual(phase(snapshot({ flights: ['running'], pods, me: me('1', { seats: [seatIn('5')] }) })), { kind: 'done', podId: '5' });
  assert.deepEqual(phase(snapshot({ flights: ['running'], pods, me: me('3', { seats: [seatIn('6')] }) })), { kind: 'round', podId: '6', round: 1 });
});

test('with two flights the newer one leads', () => {
  let first = playOut(pair(newPod(['1', '2']), 1));
  first = act(playOut(pair(playOut(pair(first, 2)), 3)), { type: 'finish', actor: HOST });
  const second = newPod(['1', '2', '3', '4'], 9);
  const twoEntries = [
    { flightId: '1', hasBallot: false, ballot: null, enteredBy: null },
    { flightId: '2', hasBallot: false, ballot: null, enteredBy: null },
  ];
  const pods = [{ id: '5', cubeId: '1', state: first }];
  // Flight 1 is done and flight 2 is open: rank again.
  assert.deepEqual(phase(snapshot({ flights: ['finished', 'open'], pods, me: me('1', { entries: twoEntries, seats: [seatIn('5')] }) })), { kind: 'rank', flightId: '2' });
  // Flight 2 has fired without this player: they wait for a seat.
  const fired = [...pods, { id: '6', cubeId: '2', state: second, flightId: '2' }];
  assert.deepEqual(phase(snapshot({ flights: ['finished', 'running'], pods: fired, me: me('2', { entries: twoEntries, seats: [seatIn('5')] }) })), { kind: 'wait-seat' });
  // And with a seat in it, that seat is the one shown.
  assert.deepEqual(phase(snapshot({ flights: ['finished', 'running'], pods: fired, me: me('1', { entries: twoEntries, seats: [seatIn('5'), seatIn('6', '2')] }) })), { kind: 'seat', podId: '6' });
});

// ---------- the ranking to draw ----------

const local = (ranking: string[], avoid: string[], dirty: boolean): NonNullable<PlayerUi['ballot']> => ({ flightId: '1', ranking, avoid, dirty, savedAt: null });
const stored = (ranking: string[], avoid: string[], enteredBy: 'player' | 'host' = 'player'): MeView =>
  me('1', { entries: [{ flightId: '1', hasBallot: true, ballot: { ranking, avoid }, enteredBy }] });
const pendingWrite = (kind: string, state: Pending['state']): Pending => ({ id: 'act_0000000000000001', kind, label: '', state, bornAt: 0, retryAt: null, ask: false });

test('the server copy shows when nothing local is unsent', () => {
  assert.deepEqual(ballotShown(stored(['2', '1'], ['3']), null, []), { ranking: ['2', '1'], avoid: ['3'], source: 'server', hostAlso: false });
  assert.deepEqual(ballotShown(stored(['2', '1'], ['3']), local(['1'], [], false), []), { ranking: ['2', '1'], avoid: ['3'], source: 'server', hostAlso: false }, 'after a settle with no newer edit');
  assert.deepEqual(ballotShown(me('1'), null, []), { ranking: [], avoid: [], source: 'server', hostAlso: false }, 'no ranking sent yet');
  assert.deepEqual(ballotShown(null, null, []), { ranking: [], avoid: [], source: 'server', hostAlso: false });
});

test('the local order wins while it is dirty', () => {
  assert.deepEqual(ballotShown(stored(['2', '1'], []), local(['1', '2'], ['3'], true), []), { ranking: ['1', '2'], avoid: ['3'], source: 'local', hostAlso: false });
  assert.deepEqual(ballotShown(me('1'), local([], [], true), []), { ranking: [], avoid: [], source: 'local', hostAlso: false }, 'even an emptied one');
});

test('the local order wins while a ranking write has not settled, in every state', () => {
  for (const state of ['queued', 'sending', 'waiting', 'held'] as const) {
    const shown = ballotShown(stored(['2', '1'], []), local(['1', '2'], [], false), [pendingWrite('ballot', state)]);
    assert.deepEqual(shown, { ranking: ['1', '2'], avoid: [], source: 'local', hostAlso: false }, state);
  }
  const other = ballotShown(stored(['2', '1'], []), local(['1', '2'], [], false), [pendingWrite('report', 'sending')]);
  assert.equal(other.source, 'server', 'a result on its way is not a ranking');
  assert.equal(ballotShown(stored(['2', '1'], []), null, [pendingWrite('ballot', 'sending')]).source, 'server', 'with nothing local there is nothing else to show');
});

test('a host entry during an edit: the local order stays and the page says so', () => {
  const host = stored(['3', '2'], [], 'host');
  assert.deepEqual(ballotShown(host, local(['1', '2'], [], true), []), { ranking: ['1', '2'], avoid: [], source: 'local', hostAlso: true });
  assert.equal(ballotShown(host, local(['3', '2'], [], true), []).hostAlso, false, 'the same ranking is no clash');
  assert.equal(ballotShown(stored(['3', '2'], ['1'], 'host'), local(['3', '2'], [], true), []).hostAlso, true, 'different marks are a clash');
  assert.equal(ballotShown(stored(['1'], ['2', '3'], 'host'), local(['1'], ['3', '2'], true), []).hostAlso, false, 'marks have no order');
  assert.equal(ballotShown(stored(['3', '2'], [], 'player'), local(['1', '2'], [], true), []).hostAlso, false, 'my own older ranking is not a host entry');
  assert.equal(ballotShown(host, local(['1', '2'], [], false), [pendingWrite('ballot', 'sending')]).hostAlso, false, 'only while there is an unsent edit');
  assert.deepEqual(ballotShown(host, local(['1', '2'], [], false), []), { ranking: ['3', '2'], avoid: [], source: 'server', hostAlso: false }, 'with no edit the host entry simply shows');
});

test('the ranking drawn is a copy, and it is the entry of the flight being edited', () => {
  const mine = local(['1', '2'], ['3'], true);
  const shown = ballotShown(me('1'), mine, []);
  shown.ranking.push('9');
  shown.avoid.push('9');
  assert.deepEqual(mine.ranking, ['1', '2']);
  const two = me('1', {
    entries: [
      { flightId: '1', hasBallot: true, ballot: { ranking: ['1'], avoid: [] }, enteredBy: 'player' },
      { flightId: '2', hasBallot: true, ballot: { ranking: ['3'], avoid: [] }, enteredBy: 'player' },
    ],
  });
  assert.deepEqual(ballotShown(two, { ...local([], [], false), flightId: '1' }, []).ranking, ['1']);
  assert.deepEqual(ballotShown(two, null, []).ranking, ['3'], 'with nothing local, the newest flight');
  const contested = me('1', { contested: true, entries: [{ flightId: '1', hasBallot: true, ballot: null, enteredBy: 'host' }] });
  assert.deepEqual(ballotShown(contested, local(['1'], [], true), []), { ranking: ['1'], avoid: [], source: 'local', hostAlso: false }, 'a hidden ranking cannot be compared');
});

// ---------- the seat ----------

test('my seat: the pod, the seat, both neighbors around the table, and what the reason sentence needs', () => {
  const pods = [
    { id: '5', cubeId: '2', state: newPod(['3', '1', '4', '2']) },
    { id: '6', cubeId: '1', state: newPod(['5', '6', '7', '8']) },
  ];
  const snap = snapshot({ flights: ['running'], pods, me: me('1', { seats: [seatIn('5')] }) });
  const seat = mySeat(snap);
  assert.ok(seat !== null);
  assert.equal(seat.pod.id, '5');
  assert.equal(seat.seat, 2);
  assert.equal(seat.before, '3');
  assert.equal(seat.after, '4');
  assert.deepEqual(seat.row, { playerId: '1', table: 1, seat: 2, cubeId: '2', rank: 1, avoided: false, carry: 0, reason: REASON });
  assert.deepEqual(seat.facts, { tables: 2, players: 8, lineupBy: 'vote' });
  assert.equal(reasonText(seat.row, namesOf(snap), seat.facts).player.includes('Thicket'), true);
  // The first and last seats are neighbors: the table is round.
  const first = mySeat(snapshot({ flights: ['running'], pods, me: me('3', { seats: [seatIn('5')] }) }));
  assert.deepEqual([first?.seat, first?.before, first?.after], [1, '2', '1']);
  const last = mySeat(snapshot({ flights: ['running'], pods, me: me('2', { seats: [seatIn('5')] }) }));
  assert.deepEqual([last?.seat, last?.before, last?.after], [4, '4', '3']);
});

test('my seat: the private parts are null on a contested phone, and small pods have fewer neighbors', () => {
  const hidden = { flightId: '1', podId: '5', rank: null, avoided: null, carry: null, reason: null, lineupBy: null };
  const two = snapshot({ flights: ['running'], pods: [{ id: '5', cubeId: '1', state: newPod(['1', '2']) }], me: me('1', { contested: true, seats: [hidden] }) });
  const seat = mySeat(two);
  assert.deepEqual([seat?.seat, seat?.before, seat?.after, seat?.row, seat?.facts], [1, '2', '2', null, null]);
  assert.equal(mySeat(snapshot({ me: me('1') })), null, 'no seat yet');
  assert.equal(mySeat(snapshot()), null, 'nobody on this phone');
  assert.equal(mySeat(snapshot({ flights: ['running'], me: me('1', { seats: [seatIn('404')] }) })), null, 'a seat in a pod the snapshot does not list');
});

// ---------- the match ----------

test('my match: sides flip correctly', () => {
  let state = pair(newPod(EIGHT), 1);
  const first = state.rounds[0].matches[0];
  assert.ok(first.b !== null);
  const pod = () => podView('5', 1, '1', state);
  const asA = myMatch(pod(), first.a);
  const asB = myMatch(pod(), first.b);
  assert.deepEqual([asA?.side, asA?.opponent, asA?.bye], ['a', first.b, false]);
  assert.deepEqual([asB?.side, asB?.opponent, asB?.bye], ['b', first.a, false]);
  assert.equal(asA?.match, asB?.match, 'both see the same match');
  assert.equal(asA?.round.number, 1);
  // Side b reports their own 2-1 win: the stored result is told from side a, so a lost 1-2.
  state = report(state, 1, first.b, { kind: 'games', won: 2, lost: 1 });
  const after = myMatch(pod(), first.b);
  assert.deepEqual(after?.match?.result, { winner: 'b', games: { a: 1, b: 2, drawn: 0 } });
  assert.equal(after?.match?.reportedBy, first.b);
  assert.equal(after?.side, 'b');
});

test('my match: the bye, sitting out, before round 1, and a stranger', () => {
  const seven = pair(newPod(['1', '2', '3', '4', '5', '6', '7']), 1);
  const bye = seven.rounds[0].matches.find((match) => match.b === null);
  assert.ok(bye !== undefined);
  const view = podView('5', 1, '1', seven);
  assert.deepEqual(
    (({ side, opponent, bye: isBye }) => [side, opponent, isBye])(myMatch(view, bye.a) ?? { side: null, opponent: 'x', bye: false }),
    ['a', null, true],
  );
  assert.equal(myMatch(podView('5', 1, '1', newPod(EIGHT)), '1'), null, 'no round yet');
  assert.equal(myMatch(view, '99'), null, 'not in this pod');
  // A player added after round 1 is complete sits the round out.
  const late = act(playOut(pair(newPod(['1', '2', '3', '4']), 1)), { type: 'add-late', actor: HOST, player: '9' });
  const sat = myMatch(podView('5', 1, '1', late), '9');
  assert.deepEqual([sat?.round.number, sat?.match, sat?.side, sat?.opponent, sat?.bye], [1, null, null, null, false]);
});

// ---------- round facts ----------

test('round facts through a pod, start to finish', () => {
  let state = newPod(['1', '2', '3', '4', '5', '6', '7']);
  const facts = () => roundFacts(podView('5', 1, '1', state));
  assert.deepEqual(facts(), { latest: 0, complete: false, reported: 0, matches: 0, disputes: 0, next: 1 });
  state = pair(state, 1);
  assert.deepEqual(facts(), { latest: 1, complete: false, reported: 0, matches: 3, disputes: 0, next: null }, 'the bye is not a match to report');
  const first = state.rounds[0].matches[0];
  assert.ok(first.b !== null);
  state = report(state, 1, first.a, { kind: 'games', won: 2, lost: 0 });
  state = report(state, 1, first.b, { kind: 'games', won: 2, lost: 1 });
  assert.deepEqual(facts(), { latest: 1, complete: false, reported: 1, matches: 3, disputes: 1, next: null });
  state = playOut(state);
  assert.deepEqual(facts(), { latest: 1, complete: true, reported: 3, matches: 3, disputes: 1, next: 2 });
  state = act(state, { type: 'set-result', actor: HOST, round: 1, player: first.a, result: { kind: 'games', won: 2, lost: 0 } });
  assert.equal(facts().disputes, 0);
  state = playOut(pair(playOut(pair(state, 2)), 3));
  assert.deepEqual(facts(), { latest: 3, complete: true, reported: 3, matches: 3, disputes: 0, next: null }, 'the planned rounds are played');
  state = act(state, { type: 'finish', actor: HOST });
  assert.equal(facts().next, null);
});

// ---------- who waits ----------

test('waiting players: in a running flight with no seat', () => {
  const pods = [{ id: '5', cubeId: '1', state: newPod(EIGHT) }];
  assert.deepEqual(waitingPlayers(snapshot({ flights: ['running'], players: 10, pods })), ['9', '10']);
  assert.deepEqual(waitingPlayers(snapshot({ flights: ['running'], players: 8, pods })), []);
  assert.deepEqual(waitingPlayers(snapshot({ flights: ['open'], players: 10 })), [], 'nobody waits before seats go out');
  assert.deepEqual(waitingPlayers(snapshot({ flights: ['finished'], players: 10, pods })), []);
});

// ---------- standings ----------

test('standings: the pod by id, or the whole event', () => {
  const one = playOut(pair(newPod(['1', '2', '3', '4']), 1));
  const two = playOut(pair(newPod(['5', '6', '7', '8'], 9), 1));
  const snap = snapshot({ flights: ['running'], pods: [{ id: '5', cubeId: '1', state: one }, { id: '6', cubeId: '2', state: two }] });
  const pod = standingsFor(snap, '6');
  assert.equal(pod.scope, 'pod');
  assert.equal(pod.final, false);
  assert.deepEqual(pod.rows, snap.pods[1].standings.rows);
  assert.deepEqual(pod.rows.map((row) => row.player).sort(), ['5', '6', '7', '8']);
  const event = standingsFor(snap, null);
  assert.equal(event.scope, 'event');
  assert.equal(event.rows.length, 8);
  assert.equal(event.final, false);
  assert.equal(standingsFor(snap, '404').scope, 'event', 'a pod that is gone falls back to the event');
});

test('standings: one pod has no event table, and final means finished', () => {
  let state = playOut(pair(newPod(['1', '2']), 1));
  const solo = (s: PodState) => snapshot({ flights: [s.finished ? 'finished' : 'running'], pods: [{ id: '5', cubeId: '1', state: s }] });
  assert.deepEqual(standingsFor(solo(state), null), { rows: solo(state).pods[0].standings.rows, scope: 'pod', final: false });
  state = act(playOut(pair(playOut(pair(state, 2)), 3)), { type: 'finish', actor: HOST });
  assert.equal(standingsFor(solo(state), null).final, true);
  assert.equal(standingsFor(solo(state), '5').final, true);
  assert.deepEqual(standingsFor(snapshot(), null), { rows: [], scope: 'event', final: false }, 'no pods yet');
  // The event is final only when the server says so.
  const done = snapshot({ flights: ['finished'], pods: [{ id: '5', cubeId: '1', state }, { id: '6', cubeId: '2', state }] });
  assert.equal(standingsFor(done, null).final, true);
  assert.equal(standingsFor({ ...done, standingsFinal: false }, null).final, false);
});

// ---------- the fix window ----------

test('the fix window ends 7 days after the close, and is null before it', () => {
  assert.equal(fixWindowEnds(snapshot()), null);
  const closed = snapshot({ status: 'closed', closedAt: '2026-12-16T04:00:00.000Z' });
  assert.equal(fixWindowEnds(closed), Date.parse('2026-12-23T04:00:00.000Z'));
  assert.equal(fixWindowEnds(snapshot({ status: 'closed', closedAt: 'soon' })), null);
});

// ---------- the recorded moments: snapshots from the real routes ----------

/** The phase of each recorded moment, for the player the moment is about. A new moment must be added here. */
const RECORDED: Readonly<Record<string, string>> = {
  lobby: 'rank',
  'rankings-in': 'rank',
  seated: 'seat',
  'round-1-open': 'round',
  dispute: 'between',
  drop: 'round',
  'round-3-done': 'between',
  finished: 'done',
  closed: 'record',
  frozen: 'record',
  'lobby-one-cube': 'rank',
  'twelve-one-cube': 'rank',
  'twelve-one-cube-seated': 'seat',
  'twelve-three-cubes': 'rank',
  'twelve-three-cubes-seated': 'seat',
  'three-pods': 'seat',
  'three-pods-done': 'done',
  contested: 'rank',
  'contested-round': 'round',
  latecomer: 'wait-seat',
  'found-plan': 'rank',
  'found-plan-stale': 'rank',
  'two-hosts': 'rank',
  'plan-edited': 'rank',
  flagged: 'seat',
};

const recordedPhase = (shot: Snapshot, more: { door?: boolean; watching?: boolean } = {}) =>
  playerPhase({ slug: shot.draft.slug, snapshot: shot, trouble: null, door: more.door === true ? { code: 'K7M2Q' } : null, watching: more.watching === true });

test('every recorded moment reads as the phase its label says, for the player and for a stranger', () => {
  assert.deepEqual(MOMENTS.map((moment) => moment.name).sort(), Object.keys(RECORDED).sort(), 'every moment has a row here');
  const seen = new Set<string>();
  for (const moment of MOMENTS) {
    const { player, stranger } = moment.views;
    const phase = recordedPhase(player);
    assert.equal(phase.kind, RECORDED[moment.name], moment.label);
    seen.add(phase.kind);
    assert.equal(stranger.me, null, moment.name);
    const live = stranger.draft.status === 'live';
    assert.equal(recordedPhase(stranger).kind, live ? 'door' : 'record', moment.name);
    assert.equal(recordedPhase(stranger, { door: true }).kind, live ? 'join' : 'record', moment.name);
    assert.equal(recordedPhase(stranger, { watching: true }).kind, live ? 'watch' : 'record', moment.name);
    // A phase that names a pod or a round names a real one, and it is this player's.
    if ('podId' in phase) {
      const pod = player.pods.find((item) => item.id === phase.podId);
      assert.ok(pod !== undefined && pod.state.players.some((one) => one.id === player.me?.playerId), moment.name);
      assert.equal(mySeat(player)?.pod.id, phase.podId, moment.name);
      if (phase.kind === 'round') assert.equal(pod.state.rounds.length, phase.round, moment.name);
    }
    if (phase.kind === 'rank') assert.ok(player.flights.some((flight) => flight.id === phase.flightId), moment.name);
  }
  // The fixtures reach every phase a player who is in can have.
  assert.deepEqual([...seen].sort(), ['between', 'done', 'rank', 'record', 'round', 'seat', 'wait-seat']);
});

test('recorded seats: the reason sentence builds for a clean phone and is hidden on a contested or closed one', () => {
  let reasons = 0;
  for (const moment of MOMENTS) {
    for (const shot of [moment.views.player, moment.views.contested]) {
      if (shot === null || shot.me === null) continue;
      const seat = mySeat(shot);
      const seated = shot.me.seats.length > 0;
      assert.equal(seat !== null, seated, moment.name);
      if (seat === null) continue;
      const mine = seat.pod.state.players.find((one) => one.id === shot.me?.playerId);
      assert.equal(seat.seat, mine?.seat, moment.name);
      const hidden = shot.me.contested || shot.draft.status !== 'live';
      assert.equal(seat.row === null, hidden, `${moment.name}: the row`);
      assert.equal(seat.facts === null, hidden, `${moment.name}: the facts`);
      if (seat.row !== null && seat.facts !== null) {
        const text = reasonText(seat.row, namesOf(shot), seat.facts).player;
        assert.ok(text.length > 10 && !text.includes('undefined') && !text.includes(REMOVED.cube), `${moment.name}: ${text}`);
        assert.equal(seat.facts.tables, shot.pods.filter((pod) => pod.flightId === seat.pod.flightId).length, moment.name);
        reasons += 1;
      }
      if (seat.pod.state.players.length > 2) assert.ok(seat.before !== null && seat.after !== null && seat.before !== seat.after, moment.name);
    }
  }
  assert.ok(reasons >= 8, `reason sentences were built (${reasons})`);
});

test('recorded moments: the latecomer waits, the ranking drawn is the stored one, and standings follow the pods', () => {
  for (const moment of MOMENTS) {
    const shot = moment.views.player;
    const waiting = waitingPlayers(shot);
    if (moment.name === 'latecomer') assert.deepEqual(waiting, [shot.me?.playerId]);
    else assert.deepEqual(waiting, [], moment.name);
    const event = standingsFor(shot, null);
    if (shot.pods.length >= 2) {
      assert.equal(event.scope, 'event', moment.name);
      assert.equal(event.final, shot.standingsFinal, moment.name);
      assert.equal(event.rows, shot.standings, `${moment.name}: the server's rows as they are, even while none has a round yet`);
    }
    for (const pod of shot.pods) {
      assert.deepEqual(standingsFor(shot, pod.id), { rows: pod.standings.rows, scope: 'pod', final: pod.status === 'finished' }, moment.name);
      const facts = roundFacts(pod);
      assert.equal(facts.latest, pod.state.rounds.length, moment.name);
      if (shot.me !== null && pod.state.players.some((one) => one.id === shot.me?.playerId)) {
        assert.equal(myMatch(pod, shot.me.playerId) === null, pod.state.rounds.length === 0, moment.name);
      }
    }
    if (shot.me !== null && shot.me.entries.length > 0) {
      const entry = shot.me.entries[shot.me.entries.length - 1];
      const shown = ballotShown(shot.me, null, []);
      assert.equal(shown.source, 'server');
      assert.deepEqual(shown.ranking, entry.ballot?.ranking ?? [], moment.name);
    }
  }
  const stored = MOMENTS.map((moment) => moment.views.player.me?.entries.at(-1)?.ballot ?? null).filter((ballot) => ballot !== null && ballot.ranking.length > 0);
  assert.ok(stored.length >= 3, 'some recorded player has a stored ranking');
});

test('a poisoned snapshot changes no phase, and its names stay plain text for the template to escape', () => {
  for (const moment of MOMENTS) {
    const shot = moment.views.player;
    const bad = poison(shot);
    const names = namesOf(bad);
    for (const player of bad.players) assert.equal(names.players.get(player.id), player.handle);
    // Selectors never throw on hostile strings. Ids are poisoned too, so the phase may differ; it must still be one.
    assert.equal(typeof recordedPhase(bad).kind, 'string', moment.name);
    mySeat(bad);
    waitingPlayers(bad);
    standingsFor(bad, null);
  }
});
