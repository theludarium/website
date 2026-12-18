// What changed between two snapshots of a Cube draft: the mark each pod fix is checked against, who joined, left
// or ranked again since the host looked, and what the live regions say, each thing once.
// Spec: docs/drafts/PAGES.md sections 6.5, 11.1 and 15.
// Run: node --test tests/drafts/client/diff.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { announce, changedSince, podFixMark, removedLine } from '../../../src/lib/drafts/client/diff.ts';
import type { PodFix } from '../../../src/lib/drafts/client/diff.ts';
import type { HostFlightView, HostView, MeView, PodView, Snapshot } from '../../../src/lib/drafts/shared.ts';
import type { Match, MatchResult, Round } from '../../../src/lib/drafts/types.ts';

// ---------- small snapshots, built by hand ----------

const HANDLES: Record<string, string> = { '1': 'Juniper', '2': 'Okafor', '3': 'Marisol', '4': 'Rook', '5': 'Sorrel', '6': 'Kestrel' };

const win: MatchResult = { winner: 'a', games: { a: 2, b: 1, drawn: 0 } };
const loss: MatchResult = { winner: 'b', games: { a: 1, b: 2, drawn: 0 } };

const match = (table: number | null, a: string, b: string | null, more: Partial<Match> = {}): Match => ({ table, a, b, result: null, reportedBy: null, dispute: null, ...more });
const round = (number: number, matches: Match[], more: Partial<Round> = {}): Round => ({ number, matches, stale: false, repairs: 0, notes: [], ...more });

function pod(id: string, table: number, cubeId: string, players: string[], rounds: Round[] = [], more: Partial<PodView> = {}): PodView {
  return {
    id,
    flightId: '1',
    table,
    cubeId,
    status: rounds.length === 0 ? 'seated' : 'playing',
    state: { plannedRounds: 3, players: players.map((playerId, i) => ({ id: playerId, seat: i + 1, missed: [], droppedAfter: null })), rounds, finished: false },
    timer: { round: rounds.length, state: 'idle', lengthMs: 3_000_000, remainingMs: 3_000_000, endsAt: null },
    standings: { rows: [], didNotPlay: [] },
    ...more,
  };
}

const me = (playerId: string, holdId = '90'): MeView => ({ playerId, holdId, holds: 1, contested: false, entries: [], seats: [] });

function snap(more: Partial<Snapshot> = {}, players: string[] = ['1', '2', '3', '4']): Snapshot {
  return {
    draft: { slug: '2B3C4D5F6G', title: 'Friday at the Lantern', status: 'live', closesAt: '2026-12-13T06:00:00.000Z', closedAt: null, roundMinutes: 50, practice: false, doorOpen: true },
    cubes: [
      { id: '1', libraryId: null, name: 'Lantern', owner: '' },
      { id: '2', libraryId: null, name: 'Thicket', owner: '' },
    ],
    players: players.map((id) => ({ id, handle: HANDLES[id] })),
    flights: [{ id: '1', number: 1, status: 'open', entered: players.length, ballots: 0 }],
    pods: [],
    standings: null,
    standingsFinal: false,
    version: 1,
    now: '2026-12-12T18:20:00.000Z',
    minPollMs: 5_000,
    me: null,
    host: null,
    ...more,
  };
}

/** Swaps one pod's state for a changed copy. */
function withPod(base: Snapshot, podId: string, change: (pod: PodView) => PodView): Snapshot {
  return { ...base, pods: base.pods.map((one) => (one.id === podId ? change(structuredClone(one)) : one)) };
}

const flight = (entries: { playerId: string; ballot: string[] | null; updatedAt?: string }[]): HostFlightView => ({
  id: '1',
  status: 'open',
  seed: 7,
  podCount: null,
  lineup: null,
  locks: [],
  featured: null,
  input: { seed: 7, cubes: [], players: entries.map((entry) => ({ id: entry.playerId, name: HANDLES[entry.playerId], ballot: entry.ballot === null ? null : { ranking: entry.ballot, avoid: [] }, priority: 0 })) },
  proposal: null,
  stale: false,
  votes: null,
  summary: null,
  lineupBy: null,
  entries: entries.map((entry) => ({ playerId: entry.playerId, hasBallot: entry.ballot !== null, enteredBy: entry.ballot === null ? null : 'player', updatedAt: entry.updatedAt ?? '2026-12-12T18:00:00.000Z' })),
});

const host = (flights: HostFlightView[]): HostView => ({
  hostId: '1',
  role: 'host',
  door: { code: '2B3C4', key: 'Ab3dEf6hIj9lMn2pQr5tUv', open: true, paused: false, recentJoins: 0 },
  links: [],
  players: [],
  flights,
  seats: [],
  flags: [],
  log: [],
  trouble: 0,
});

/** Two pods of one flight in round 2: Juniper plays Okafor at pod 1, Sorrel plays Kestrel at pod 2. */
function playing(): Snapshot {
  const one = pod('11', 1, '1', ['1', '2', '3', '4'], [
    round(1, [match(1, '1', '3', { result: win, reportedBy: '1' }), match(2, '2', '4', { result: loss, reportedBy: 'host' })]),
    round(2, [match(1, '1', '2'), match(2, '3', '4')]),
  ]);
  const two = pod('12', 2, '2', ['5', '6'], [round(1, [match(1, '5', '6')])]);
  return snap({ pods: [one, two], flights: [{ id: '1', number: 1, status: 'running', entered: 6, ballots: 0 }] }, ['1', '2', '3', '4', '5', '6']);
}

// ---------- podFixMark ----------

const MATCH_FIX: PodFix = { kind: 'match', podId: '11', round: 2, playerId: '1' };

test('set-result: the mark covers that match, the round stale flag and both drops, and nothing else', () => {
  const base = playing();
  const mark = podFixMark(base, MATCH_FIX);
  assert.equal(podFixMark(structuredClone(base), MATCH_FIX), mark, 'the same facts give the same mark');
  assert.equal(podFixMark(base, { ...MATCH_FIX, playerId: '2' }), mark, 'either player names the same match');

  const moved = (change: (pod: PodView) => PodView): boolean => podFixMark(withPod(base, '11', change), MATCH_FIX) !== mark;
  assert.ok(moved((p) => ((p.state.rounds[1].matches[0].result = win), (p.state.rounds[1].matches[0].reportedBy = '2'), p)), 'a rival report');
  assert.ok(moved((p) => ((p.state.rounds[1].matches[0].dispute = { result: loss, by: '2' }), p)), 'a dispute');
  assert.ok(moved((p) => ((p.state.rounds[1].stale = true), p)), 'the round turned stale');
  assert.ok(moved((p) => ((p.state.players[1].droppedAfter = 1), p)), 'the opponent dropped');
  assert.ok(moved((p) => ((p.state.players[0].droppedAfter = 2), p)), 'the player dropped');
  assert.ok(moved((p) => ((p.state.rounds = [p.state.rounds[0]]), p)), 'the round was taken back');

  assert.ok(!moved((p) => ((p.state.rounds[1].matches[1].result = win), p)), 'another match of the round');
  assert.ok(!moved((p) => ((p.state.players[2].droppedAfter = 2), p)), 'a player of another match dropped');
  assert.ok(!moved((p) => ((p.timer = { ...p.timer, state: 'paused' }), p)), 'the clock');
  const elsewhere = withPod(base, '12', (p) => ((p.state.rounds[0].matches[0].result = win), p));
  assert.equal(podFixMark({ ...elsewhere, version: 9 }, MATCH_FIX), mark, 'a report at another pod, and a new version');
});

test('drop and reinstate: the mark covers that player and the latest round number', () => {
  const base = playing();
  const fix: PodFix = { kind: 'player', podId: '11', playerId: '3' };
  const mark = podFixMark(base, fix);
  const moved = (change: (pod: PodView) => PodView): boolean => podFixMark(withPod(base, '11', change), fix) !== mark;
  assert.ok(moved((p) => ((p.state.players[2].droppedAfter = 2), p)), 'the player was dropped by someone else');
  assert.ok(moved((p) => ((p.state.players[2].missed = [2]), p)), 'a missed round');
  assert.ok(moved((p) => (p.state.rounds.push(round(3, [match(1, '1', '4')])), p)), 'a new round was paired');
  assert.ok(!moved((p) => ((p.state.players[0].droppedAfter = 2), p)), 'another player dropped');
  assert.ok(!moved((p) => ((p.state.rounds[1].matches[0].result = win), p)), 'a result came in');
});

test('add-late: the mark covers who is in the pod, the latest round, and a seat anywhere in the flight', () => {
  const base = playing();
  const fix: PodFix = { kind: 'late', podId: '12', playerId: '7' };
  const mark = podFixMark(base, fix);
  const moved = (podId: string, change: (pod: PodView) => PodView): boolean => podFixMark(withPod(base, podId, change), fix) !== mark;
  assert.ok(moved('12', (p) => (p.state.players.push({ id: '8', seat: 3, missed: [1], droppedAfter: null }), p)), 'someone else was seated here');
  assert.ok(moved('12', (p) => (p.state.rounds.push(round(2, [match(1, '5', '6')])), p)), 'a new round here');
  assert.ok(moved('11', (p) => (p.state.players.push({ id: '7', seat: 5, missed: [1, 2], droppedAfter: null }), p)), 'the player got a seat at another pod of the flight');
  assert.ok(!moved('12', (p) => ((p.state.rounds[0].matches[0].result = win), p)), 'a result here');
  assert.ok(!moved('11', (p) => ((p.state.rounds[1].matches[0].result = win), p)), 'a result at another pod');
});

test('set-pod-cube: the mark covers only that pod Cube', () => {
  const base = playing();
  const fix: PodFix = { kind: 'pod-cube', podId: '11' };
  const mark = podFixMark(base, fix);
  assert.notEqual(podFixMark(withPod(base, '11', (p) => ((p.cubeId = '2'), p)), fix), mark);
  assert.equal(podFixMark(withPod(base, '12', (p) => ((p.cubeId = '1'), p)), fix), mark, 'another pod changed its Cube');
  assert.equal(podFixMark(withPod(base, '11', (p) => ((p.state.rounds[1].matches[0].result = win), p)), fix), mark, 'results keep coming in');
});

test('set-pod-cube with a swap: the mark covers both pods Cubes', () => {
  const base = playing();
  const fix: PodFix = { kind: 'pod-cube', podId: '11', withPodId: '12' };
  const mark = podFixMark(base, fix);
  assert.notEqual(mark, podFixMark(base, { kind: 'pod-cube', podId: '11' }), 'a swap is not the plain change');
  assert.notEqual(podFixMark(withPod(base, '11', (p) => ((p.cubeId = '9'), p)), fix), mark, 'this pod changed its Cube');
  assert.notEqual(podFixMark(withPod(base, '12', (p) => ((p.cubeId = '9'), p)), fix), mark, 'the other pod changed its Cube');
  assert.equal(podFixMark(withPod(base, '11', (p) => ((p.state.rounds[1].matches[0].result = win), p)), fix), mark, 'results keep coming in');
  assert.doesNotThrow(() => podFixMark(base, { kind: 'pod-cube', podId: '11', withPodId: 'no-such-pod' }));
  assert.notEqual(podFixMark(base, { kind: 'pod-cube', podId: '11', withPodId: 'no-such-pod' }), mark);
});

test('a mark for a pod or a match that is gone is its own text, never an error', () => {
  const base = playing();
  const fixes: PodFix[] = [MATCH_FIX, { kind: 'player', podId: '11', playerId: '3' }, { kind: 'late', podId: '11', playerId: '7' }, { kind: 'pod-cube', podId: '11' }];
  for (const fix of fixes) {
    const there = podFixMark(base, fix);
    const gone = podFixMark({ ...base, pods: [] }, fix);
    assert.equal(typeof gone, 'string');
    assert.notEqual(gone, there, fix.kind);
  }
  assert.notEqual(podFixMark(base, { ...MATCH_FIX, round: 3 }), podFixMark(base, MATCH_FIX));
  assert.notEqual(podFixMark(base, { ...MATCH_FIX, playerId: '9' }), podFixMark(base, MATCH_FIX));
});

// ---------- changedSince ----------

test('changedSince names who joined, who left and who ranked again', () => {
  const before = snap({ host: host([flight([{ playerId: '1', ballot: ['1', '2'] }, { playerId: '2', ballot: null }, { playerId: '3', ballot: ['2'] }, { playerId: '4', ballot: null }])]) });
  const after = snap(
    {
      version: 4,
      host: host([flight([{ playerId: '1', ballot: ['2', '1'] }, { playerId: '2', ballot: ['1'] }, { playerId: '3', ballot: ['2'] }, { playerId: '5', ballot: ['1'] }])]),
    },
    ['1', '2', '3', '5'],
  );
  assert.deepEqual(changedSince(before, after), { joined: ['5'], left: ['4'], reranked: ['1', '2'] });
  assert.deepEqual(changedSince(before, before), { joined: [], left: [], reranked: [] });
  assert.deepEqual(changedSince(after, before), { joined: ['4'], left: ['5'], reranked: ['1', '2'] });
});

test('changedSince reads a ranking taken back, and falls back on the entry time when the input is gone', () => {
  const entries = [{ playerId: '1', ballot: ['1'] }, { playerId: '2', ballot: ['2'] }];
  const before = snap({ host: host([flight(entries)]) }, ['1', '2']);
  const cleared = snap({ host: host([flight([entries[0], { playerId: '2', ballot: null }])]) }, ['1', '2']);
  assert.deepEqual(changedSince(before, cleared).reranked, ['2']);

  const noInput = (updatedAt: string): Snapshot => {
    const view = flight([{ playerId: '1', ballot: ['1'], updatedAt }]);
    return snap({ host: host([{ ...view, input: null }]) }, ['1']);
  };
  assert.deepEqual(changedSince(noInput('2026-12-12T18:00:00.000Z'), noInput('2026-12-12T18:05:00.000Z')).reranked, ['1']);
  assert.deepEqual(changedSince(noInput('2026-12-12T18:00:00.000Z'), noInput('2026-12-12T18:00:00.000Z')).reranked, []);
});

test('changedSince without a host part still names joins and leaves, and no rankings', () => {
  const before = snap({}, ['1', '2']);
  const after = snap({}, ['2', '3']);
  assert.deepEqual(changedSince(before, after), { joined: ['3'], left: ['1'], reranked: [] });
});

// ---------- announce ----------

const nothing = { polite: [], urgent: [] };

test('the first snapshot of a visit says nothing', () => {
  assert.deepEqual(announce(null, { ...playing(), me: me('1') }, '1'), nothing);
});

test('the seat reveal is said once, with pod, seat and Cube', () => {
  const lobby = snap({ me: me('2') });
  const seated = snap({ me: me('2'), version: 2, pods: [pod('11', 2, '2', ['1', '3', '4', '2'])] });
  assert.deepEqual(announce(lobby, seated, '2'), { polite: ['You are at pod 2, seat 4, Thicket.'], urgent: [] });
  assert.deepEqual(announce(seated, { ...seated, version: 3 }, '2'), nothing, 'the next snapshot does not say it again');
});

test('a new round is said once, with the opponent and the match number', () => {
  const base = { ...playing(), me: me('2') };
  const before = withPod(base, '11', (p) => ((p.state.rounds = [p.state.rounds[0]]), p));
  assert.deepEqual(announce(before, base, '2').polite, ['Round 2 has started. You play Juniper, match 1.']);
  assert.deepEqual(announce(base, { ...base, version: 5 }, '2'), nothing);

  const bye = withPod(base, '11', (p) => ((p.state.rounds[1].matches = [match(1, '1', '3'), match(null, '2', null)]), p));
  assert.deepEqual(announce(before, bye, '2').polite, ['Round 2 has started. You have the bye.']);
  const out = withPod(base, '11', (p) => ((p.state.rounds[1].matches = [match(1, '1', '3')]), p));
  assert.deepEqual(announce(before, out, '2').polite, ['Round 2 has started. You are not paired this round.']);
});

test('a dispute on my match is urgent, once; a dispute elsewhere is not mine', () => {
  const base = { ...playing(), me: me('1') };
  const disputed = withPod(base, '11', (p) => {
    p.state.rounds[1].matches[0] = match(1, '1', '2', { result: win, reportedBy: '1', dispute: { result: loss, by: '2' } });
    return p;
  });
  const said = announce(base, disputed, '1');
  assert.equal(said.urgent.length, 1);
  assert.match(said.urgent[0], /^Round 2: the two results for your match do not agree\. Check it with Okafor\.$/);
  assert.deepEqual(announce(disputed, { ...disputed, version: 8 }, '1'), nothing);
  assert.deepEqual(announce({ ...base, me: me('3') }, { ...disputed, me: me('3') }, '3'), nothing);
});

test('clock changes at my pod are said once each', () => {
  const base = { ...playing(), me: me('1') };
  const clock = (state: 'idle' | 'running' | 'paused', endsAt: string | null): Snapshot => withPod(base, '11', (p) => ((p.timer = { ...p.timer, state, endsAt }), p));
  const idle = clock('idle', null);
  const running = clock('running', '2026-12-12T19:10:00.000Z');
  const paused = clock('paused', null);
  const longer = clock('running', '2026-12-12T19:15:00.000Z');
  assert.deepEqual(announce(idle, running, '1').polite, ['The clock has started.']);
  assert.deepEqual(announce(running, paused, '1').polite, ['The clock is paused.']);
  assert.deepEqual(announce(paused, running, '1').polite, ['The clock is running again.']);
  assert.deepEqual(announce(running, longer, '1').polite, ['A host changed the clock.']);
  assert.deepEqual(announce(running, running, '1'), nothing);
  const elsewhere = withPod(base, '12', (p) => ((p.timer = { ...p.timer, state: 'running', endsAt: '2026-12-12T19:10:00.000Z' }), p));
  assert.deepEqual(announce(base, elsewhere, '1'), nothing, 'another pod has its own clock');
});

test('a finished pod and a closed draft are each said once', () => {
  const base = { ...playing(), me: me('1') };
  const finished = withPod(base, '11', (p) => ((p.status = 'finished'), (p.state.finished = true), p));
  assert.deepEqual(announce(base, finished, '1').polite, ['Pod 1 is finished. Final standings are in.']);
  assert.deepEqual(announce(finished, finished, '1'), nothing);
  const closed: Snapshot = { ...finished, draft: { ...finished.draft, status: 'closed' } };
  assert.deepEqual(announce(finished, closed, '1').polite, ['This draft is closed.']);
  assert.deepEqual(announce(closed, { ...closed, draft: { ...closed.draft, status: 'frozen' } }, '1'), nothing);
});

test('a change of player on this phone says nothing personal', () => {
  const base = playing();
  const seated = { ...base, me: me('5', '91') };
  assert.deepEqual(announce({ ...base, me: me('1') }, seated, '5'), nothing, 'the seat is on screen; it was not just revealed');
  assert.deepEqual(announce({ ...base, me: null }, seated, '5'), nothing);
});

test('a host hears when every result is in and when a dispute starts, once each', () => {
  const view = host([]);
  const base = { ...playing(), host: view };
  const allIn = withPod(base, '12', (p) => ((p.state.rounds[0].matches[0].result = win), p));
  assert.deepEqual(announce(base, allIn, null), { polite: ['Every result is in for round 1 at pod 2.'], urgent: [] });
  assert.deepEqual(announce(allIn, { ...allIn, version: 6 }, null), nothing);
  const disputed = withPod(base, '11', (p) => {
    p.state.rounds[1].matches[1] = match(2, '3', '4', { result: win, reportedBy: '3', dispute: { result: loss, by: '4' } });
    return p;
  });
  assert.deepEqual(announce(base, disputed, null), { polite: [], urgent: ['Pod 1, match 2: the two results do not agree.'] });
  assert.deepEqual(announce(disputed, disputed, null), nothing);
  assert.deepEqual(announce({ ...base, host: null }, { ...disputed, host: null }, null), nothing, 'a stranger hears no host news');
});

test('no line holds a dash or a lowercase Cube', () => {
  const base = { ...playing(), me: me('2'), host: host([]) };
  const before = withPod(base, '11', (p) => ((p.state.rounds = [p.state.rounds[0]]), p));
  const lobby = snap({ me: me('2') });
  const seated = snap({ me: me('2'), pods: [pod('11', 2, '2', ['1', '3', '4', '2'])] });
  const lines = [...announce(before, base, '2').polite, ...announce(lobby, seated, '2').polite, removedLine({ ...base, host: null }, { ...base, host: null, me: null }) ?? ''];
  assert.ok(lines.length >= 3);
  const dash = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
  for (const line of lines) assert.ok(!dash.test(line) && !/\bcubes?\b/.test(line), line);
});

// ---------- removedLine ----------

test('the removed line tells a phone taken off its player from a player taken out', () => {
  const held = snap({ me: me('1') });
  assert.equal(removedLine(held, snap({ version: 2 })), 'A host took this phone off Juniper. Ask a host, or pick your name again.');
  assert.equal(removedLine(held, snap({ version: 2 }, ['2', '3', '4'])), 'A host took Juniper out of the draft.');
  assert.equal(removedLine(held, snap({ version: 2, me: me('1') })), null, 'still held');
  assert.equal(removedLine(snap(), snap({ version: 2 })), null, 'never held');
  assert.equal(removedLine(null, snap()), null);
  const frozen = snap({ version: 2 });
  assert.equal(removedLine(held, { ...frozen, draft: { ...frozen.draft, status: 'frozen' } }), null, 'nothing is said at freeze');
});
