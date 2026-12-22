// The recorded moments of the scripted Cube draft nights equal fresh output from the real routes, so a change to
// the contract fails here first. Also: what each moment must show for the pages that test on it, that no secret is
// in the file, that two recordings are equal, and the poison tools. The last test holds the local practice night
// script (scripts/drafts-local-night.mjs) to its one address, since no other test file covers that script.
// To record again after a contract change: UPDATE_FIXTURES=1 node --test tests/drafts/client/fixtures.test.ts
// Spec: docs/drafts/PAGES.md sections 12.1 (Fixtures and the fixtures.test.ts row), 14 and 15.
// Run: node --test tests/drafts/client/fixtures.test.ts
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { MOMENTS, POISON_MARK, moment, poison, poisonNames, poisonText, type Moment } from '../../../src/lib/drafts/client/fixtures.ts';
import type { Snapshot } from '../../../src/lib/drafts/shared.ts';
import { HOST_KEY } from '../helpers.ts';
import { HELP, LOCAL_ORIGIN, STOPS, isLocal, readFlags, readHostLink } from '../../../scripts/drafts-local-night.mjs';
import { MOMENT_NAMES, recordNights, type RecordedMoment } from './night.ts';

const FILE = new URL('../../../src/lib/drafts/client/fixtures/night.json', import.meta.url);

/** The file's text for a recording: one line per viewer, so a contract change shows as a small diff. */
function fileText(moments: RecordedMoment[]): string {
  const lines = moments.map((m) => {
    const views = Object.entries(m.views).map(([viewer, snapshot]) => `        ${JSON.stringify(viewer)}: ${JSON.stringify(snapshot)}`);
    return `    {\n      "name": ${JSON.stringify(m.name)},\n      "label": ${JSON.stringify(m.label)},\n      "views": {\n${views.join(',\n')}\n      }\n    }`;
  });
  return `{\n  "moments": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

/** A recording as it reads back from JSON, so a key set to undefined does not count as a difference. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** While recording again, MOMENTS is the copy read before the file was rewritten, so the tests that read it wait for the next run. */
const recording = process.env.UPDATE_FIXTURES === '1';
const stale = { skip: recording ? 'recording again: run once more without UPDATE_FIXTURES' : false };

test('the recorded moments equal fresh output from the real routes', async (t) => {
  const fresh = await recordNights(t);
  if (process.env.UPDATE_FIXTURES === '1') {
    writeFileSync(FILE, fileText(fresh));
    t.diagnostic(`wrote ${fresh.length} moments to night.json`);
    return;
  }
  const stored = (JSON.parse(readFileSync(FILE, 'utf8')) as { moments: RecordedMoment[] }).moments;
  assert.deepEqual(
    stored.map((m) => m.name),
    [...MOMENT_NAMES],
    'the file holds every moment, in order (UPDATE_FIXTURES=1 records it again)',
  );
  for (const [i, want] of plain(fresh).entries()) {
    assert.deepEqual(stored[i], want, `the moment "${want.name}" changed: the contract moved, or the script did (UPDATE_FIXTURES=1 records it again)`);
  }
  assert.equal(readFileSync(FILE, 'utf8'), fileText(fresh), 'the file is written the way this test writes it');
});

test('two recordings are equal: nothing in a moment comes from the real clock or from real random bytes', async (t) => {
  // One world per test, so the second recording is read from the file the first test compared or wrote.
  const fresh = await recordNights(t);
  assert.equal(fileText(fresh), readFileSync(FILE, 'utf8'), 'a second run gives the same moments');
});

test('MOMENTS is the file, with unique names and a plain label each', stale, () => {
  assert.deepEqual(
    MOMENTS.map((m) => m.name),
    [...MOMENT_NAMES],
  );
  assert.equal(new Set(MOMENTS.map((m) => m.name)).size, MOMENTS.length);
  for (const m of MOMENTS) {
    assert.match(m.name, /^[a-z0-9]+(-[a-z0-9]+)*$/, `${m.name}: a name made of lowercase words`);
    assert.ok(m.label.length >= 10 && m.label.length <= 120, `${m.name}: a label a person can read`);
    assert.ok(!/[\u2013\u2014]/.test(m.label), `${m.name}: no dash in the label`);
    assert.ok(!/\bcubes?\b/.test(m.label), `${m.name}: Cube takes a capital C`);
  }
  assert.equal(moment('lobby'), MOMENTS[0]);
  assert.throws(() => moment('no-such-moment'), /no moment is called/);
});

const byViewer = (m: Moment): [string, Snapshot][] => Object.entries(m.views).filter((entry): entry is [string, Snapshot] => entry[1] !== null);

test('every viewer of a moment sees the same public part, and only the right viewer sees more', stale, () => {
  for (const m of MOMENTS) {
    const { stranger, player, contested, host } = m.views;
    const publicPart = (s: Snapshot) => ({ version: s.version, draft: s.draft, cubes: s.cubes, players: s.players, flights: s.flights, pods: s.pods, standings: s.standings, standingsFinal: s.standingsFinal });
    for (const [viewer, snapshot] of byViewer(m)) assert.deepEqual(publicPart(snapshot), publicPart(stranger), `${m.name}: ${viewer} has the stranger's public part`);
    assert.deepEqual([stranger.me, stranger.host], [null, null], `${m.name}: a stranger has no me and no host part`);
    assert.equal(player.host, null, `${m.name}: a player has no host part`);
    if (m.name === 'frozen') {
      assert.deepEqual([player.me, host.host], [null, null], 'frozen: holds and host links are gone');
      continue;
    }
    assert.ok(player.me && !player.me.contested, `${m.name}: the player holds a name with a clean hold`);
    assert.ok(host.host, `${m.name}: the host link sees the host part`);
    if (contested) {
      assert.ok(contested.me?.contested, `${m.name}: the waiting phone has a contested hold`);
      assert.equal(contested.host, null);
      assert.ok(
        contested.me.entries.every((entry) => entry.ballot === null),
        `${m.name}: a waiting phone sees no ranking`,
      );
      assert.ok(
        contested.me.seats.every((seat) => seat.reason === null && seat.rank === null),
        `${m.name}: a waiting phone sees no seat note`,
      );
    }
  }
});

test('each moment shows what its name says', stale, () => {
  const at = (name: string) => moment(name).views;
  const podSizes = (s: Snapshot) => s.pods.map((pod) => pod.state.players.length);
  const flight = (s: Snapshot) => s.flights[0];

  assert.deepEqual([at('lobby').host.players.length, at('lobby').host.cubes.length, flight(at('lobby').host)?.ballots], [3, 3, 0]);
  assert.deepEqual(at('lobby').player.me?.entries, [{ flightId: '1', hasBallot: false, ballot: null, enteredBy: null }]);

  const ranked = at('rankings-in');
  assert.deepEqual([flight(ranked.host)?.entered, flight(ranked.host)?.ballots, flight(ranked.host)?.status], [8, 7, 'open']);
  assert.ok(ranked.player.me?.entries[0]?.ballot, 'the player sees their own ranking');
  assert.ok(
    ranked.host.host?.flights[0]?.entries.some((entry) => entry.enteredBy === 'host'),
    'one ranking was entered by a host',
  );
  assert.ok(ranked.host.host?.flights[0]?.input, 'before seats the host has the input for the preview');

  const seated = at('seated');
  assert.deepEqual([podSizes(seated.host), seated.host.pods[0]?.status, seated.host.pods[0]?.timer.round, seated.host.pods[0]?.timer.state], [[8], 'seated', 0, 'running']);
  assert.ok(seated.player.me?.seats[0]?.reason, 'the player sees why they sit there');
  assert.equal(seated.host.host?.seats.length, 8);

  const open = at('round-1-open').host.pods[0];
  const round1 = open?.state.rounds[0];
  assert.deepEqual([open?.status, open?.timer.round, open?.timer.state], ['playing', 1, 'running']);
  assert.equal(round1?.matches.filter((m) => m.b !== null && m.result !== null).length, 1, 'one result is in');
  const me = at('round-1-open').player.me?.playerId;
  assert.equal(round1?.matches.find((m) => m.a === me || m.b === me)?.result, null, "the viewer's own match is open");

  const dispute = at('dispute');
  const disputed = dispute.host.pods[0]?.state.rounds[0]?.matches.filter((m) => m.dispute);
  assert.equal(disputed?.length, 1);
  assert.deepEqual([disputed?.[0]?.reportedBy, disputed?.[0]?.dispute?.by !== dispute.player.me?.playerId], [dispute.player.me?.playerId, true], 'the viewer stored it and the opponent disputes');
  const ends = dispute.host.pods[0]?.timer.endsAt;
  assert.ok(ends && Date.parse(ends) < Date.parse(dispute.host.now), 'time is up in the dispute moment');

  const drop = at('drop').host.pods[0];
  assert.deepEqual([drop?.timer.round, drop?.timer.state, drop?.state.players.filter((p) => p.droppedAfter !== null).length], [2, 'paused', 1]);
  assert.ok(
    drop?.state.rounds[0]?.matches.some((m) => m.reportedBy === 'host'),
    'round 1 holds the result a host settled',
  );
  assert.ok(
    drop?.state.rounds[1]?.matches.some((m) => m.b !== null && m.result === null),
    'round 2 is still open',
  );

  const done = at('round-3-done').host.pods[0];
  assert.deepEqual([done?.state.rounds.length, done?.state.finished, done?.status], [3, false, 'playing']);
  assert.ok(
    done?.state.rounds.every((r) => r.matches.every((m) => m.result !== null)),
    'every result is in',
  );

  const finished = at('finished').host;
  assert.deepEqual([finished.pods[0]?.status, finished.standingsFinal, finished.draft.status, flight(finished)?.status], ['finished', true, 'live', 'finished']);

  const closed = at('closed');
  assert.deepEqual([closed.host.draft.status, closed.host.draft.doorOpen, closed.host.host?.door.code, closed.host.host?.door.key], ['closed', false, null, null]);
  assert.ok(closed.host.draft.closedAt);
  assert.equal(closed.player.me?.seats[0]?.reason, null, 'seat notes are hidden once closed');

  assert.equal(at('frozen').stranger.draft.status, 'frozen');

  const oneCube = at('lobby-one-cube');
  assert.deepEqual([oneCube.host.cubes.length, oneCube.host.players.length], [1, 3]);
  assert.ok(oneCube.host.me && oneCube.host.host, 'a host who plays has both parts in one answer');

  assert.deepEqual([at('twelve-one-cube').host.players.length, at('twelve-one-cube').host.pods.length], [12, 0]);
  assert.deepEqual(podSizes(at('twelve-one-cube-seated').host), [12]);
  assert.equal(at('twelve-one-cube-seated').host.standings, null, 'one pod: no night standings');
  assert.equal(at('twelve-one-cube-seated').host.me?.seats.length, 1, 'the host has a seat too');

  assert.deepEqual([at('twelve-three-cubes').host.players.length, at('twelve-three-cubes').host.cubes.length, at('twelve-three-cubes').host.pods.length], [12, 3, 0]);
  assert.deepEqual(podSizes(at('twelve-three-cubes-seated').host), [6, 6]);
  assert.deepEqual(at('twelve-three-cubes-seated').host.standings, [], 'two pods: night standings exist, and are empty until a round is paired');
  assert.ok((at('three-pods').host.standings?.length ?? 0) > 0, 'night standings have rows once results are in');

  const pods = at('three-pods').host.pods;
  assert.deepEqual(podSizes(at('three-pods').host), [8, 8, 8]);
  assert.deepEqual(
    pods.map((pod) => [pod.status, pod.timer.round, pod.timer.state]),
    [
      ['playing', 1, 'running'],
      ['seated', 0, 'running'],
      ['playing', 1, 'running'],
    ],
  );
  assert.ok(
    pods[0]?.state.rounds[0]?.matches.some((m) => m.result === null),
    'pod 1 has open matches',
  );
  assert.ok(
    pods[2]?.state.rounds[0]?.matches.every((m) => m.result !== null),
    'pod 3 has every round 1 result',
  );
  assert.equal(new Set(pods.map((pod) => pod.cubeId)).size, 3, 'one Cube a pod');

  const allDone = at('three-pods-done').host;
  assert.deepEqual([allDone.pods.map((pod) => pod.status), allDone.standingsFinal, allDone.standings?.length], [['finished', 'finished', 'finished'], true, 24]);

  const waiting = at('contested');
  assert.deepEqual([waiting.player.me?.holds, waiting.player.me?.contested, waiting.contested?.me?.holds, waiting.contested?.me?.playerId], [2, false, 2, waiting.player.me?.playerId]);
  assert.equal(waiting.contested?.me?.entries[0]?.hasBallot, true, 'the waiting phone learns a ranking exists and nothing more');
  assert.ok(
    waiting.host.host?.players.some((p) => p.holds.some((hold) => hold.contested && hold.releasedAt === null)),
    'the host sees the hold that waits',
  );

  const waitingRound = at('contested-round');
  assert.deepEqual([waitingRound.contested?.pods[0]?.status, waitingRound.contested?.me?.seats.length], ['playing', 1]);

  const late = at('latecomer');
  assert.deepEqual([late.player.me?.entries, late.player.me?.seats, late.player.flights[0]?.status], [[], [], 'running']);
  assert.ok(late.player.players.some((p) => p.id === late.player.me?.playerId && p.handle === 'Sparrow'));

  const plan = at('found-plan').host.host?.flights[0];
  assert.deepEqual([plan?.status, plan?.stale, plan?.proposal?.seating.tables.map((table) => table.seats.length)], ['staged', false, [6, 6]]);
  assert.equal(at('found-plan').player.flights[0]?.status, 'staged');
  const stale = at('found-plan-stale').host;
  assert.deepEqual([stale.host?.flights[0]?.status, stale.host?.flights[0]?.stale, stale.players.length], ['staged', true, 13]);
});

test('no moment holds a secret, and only a live host view holds the door', stale, () => {
  const text = readFileSync(FILE, 'utf8');
  assert.ok(!text.includes(HOST_KEY), 'the test host key is not in the file');
  assert.ok(!/[A-Za-z0-9_-]{40,48}/.test(text), 'nothing shaped like a device token or a host token is in the file');
  assert.ok(!/[\u2013\u2014]/.test(text), 'no dash in the file');
  for (const m of MOMENTS) {
    const door = m.views.host.host?.door;
    for (const [viewer, snapshot] of byViewer(m)) {
      if (viewer === 'host' || !door?.key || !door.code) continue;
      const seen = JSON.stringify(snapshot);
      assert.ok(!seen.includes(door.key) && !seen.includes(`"${door.code}"`), `${m.name}: ${viewer} never sees the door`);
    }
    for (const viewer of [m.views.stranger, m.views.player, m.views.contested]) {
      assert.ok(viewer === null || !JSON.stringify(viewer).includes('"seed"'), `${m.name}: seeds are for hosts only`);
    }
  }
});

test('poison swaps every string leaf and nothing else', stale, () => {
  const strings = (value: unknown, out: string[] = []): string[] => {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) for (const item of value) strings(item, out);
    else if (value !== null && typeof value === 'object') for (const inner of Object.values(value)) strings(inner, out);
    return out;
  };
  const shape = (value: unknown): unknown => {
    if (typeof value === 'string') return 'text';
    if (Array.isArray(value)) return value.map(shape);
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]));
    return value;
  };
  for (const char of ['<', '>', '&', '"', "'"]) assert.ok(POISON_MARK.includes(char), `the mark holds ${char}`);
  assert.equal(poisonText('Juniper'), `${POISON_MARK}Juniper`);

  for (const m of MOMENTS) {
    for (const [viewer, snapshot] of byViewer(m)) {
      const before = JSON.stringify(snapshot);
      const bad = poison(snapshot);
      assert.equal(JSON.stringify(snapshot), before, `${m.name} ${viewer}: the snapshot itself is not changed`);
      assert.deepEqual(shape(bad), shape(snapshot), `${m.name} ${viewer}: keys, numbers, booleans and nulls stay`);
      const [was, now] = [strings(snapshot), strings(bad)];
      assert.equal(now.length, was.length);
      assert.ok(
        now.every((text, i) => text === poisonText(was[i] ?? '')),
        `${m.name} ${viewer}: every string leaf is poisoned`,
      );
    }
  }

  // Ids still join after poisoning: the player a seat names is still in the players list.
  const bad = poison(moment('seated').views.player);
  assert.ok(bad.players.some((p) => p.id === bad.me?.playerId));
  assert.ok(bad.pods[0]?.state.players.some((p) => p.id === bad.me?.playerId));
  assert.deepEqual(poison([1, null, true, 'a', { b: 'c' }]), [1, null, true, poisonText('a'), { b: poisonText('c') }]);
});

test('poisonNames poisons what a person typed and keeps the words the pages branch on', stale, () => {
  const real = moment('round-1-open').views.host;
  const bad = poisonNames(real);
  assert.equal(bad.draft.title, poisonText(real.draft.title));
  assert.deepEqual(
    bad.players.map((p) => p.handle),
    real.players.map((p) => poisonText(p.handle)),
  );
  assert.deepEqual(
    bad.cubes.map((cube) => [cube.name, cube.owner]),
    real.cubes.map((cube) => [poisonText(cube.name), poisonText(cube.owner)]),
  );
  assert.deepEqual(
    bad.host?.links.map((link) => link.label),
    real.host?.links.map((link) => poisonText(link.label)),
  );
  assert.ok(bad.host?.players.every((p) => p.holds.every((hold) => hold.platform.startsWith(POISON_MARK))));
  const calm = (s: Snapshot) => ({ version: s.version, now: s.now, status: s.draft.status, slug: s.draft.slug, closesAt: s.draft.closesAt, ids: s.players.map((p) => p.id), flights: s.flights, pods: s.pods, standings: s.standings, me: s.me });
  assert.deepEqual(calm(bad), calm(real), 'statuses, ids, dates, pods and standings are untouched');
  assert.deepEqual(bad.host?.seats, real.host?.seats);
});

test('the local practice night script talks to one local address and nothing else', () => {
  assert.equal(LOCAL_ORIGIN, 'http://localhost:8789');
  assert.ok(isLocal('http://localhost:8789'));
  assert.ok(isLocal('http://localhost:8789/cube-commonwealth/lineup/host/#d=x'));
  const elsewhere = [
    'https://theludarium.com',
    'https://localhost:8789',
    'http://localhost:8788',
    'http://localhost',
    'http://127.0.0.1:8789',
    'http://localhost:8789.example.com',
    'http://localhost:8789@example.com',
    'http://example.com/?next=http://localhost:8789',
    'http://example.com/#http://localhost:8789',
    'localhost:8789',
    '',
  ];
  for (const address of elsewhere) {
    assert.equal(isLocal(address), false, `${address} is not the local server`);
    assert.throws(() => readFlags(['--origin', address]), /only talks to/, `--origin ${address} is refused`);
  }

  const slug = 'XH54JSQV3X';
  const hostToken = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';
  const hash = `#d=${slug}&h=${hostToken}`;
  assert.deepEqual(readHostLink(`${LOCAL_ORIGIN}/cube-commonwealth/lineup/host/${hash}`), { slug, hostToken });
  assert.throws(() => readHostLink(`https://theludarium.com/cube-commonwealth/lineup/host/${hash}`), /Any other address is refused/);
  assert.throws(() => readHostLink(`http://localhost:8789@example.com/cube-commonwealth/lineup/host/${hash}`), /Any other address is refused/);
  assert.throws(() => readHostLink(`${LOCAL_ORIGIN}/cube-commonwealth/lineup/${hash}`), /whole host link/, 'a player page address is not a host link');
  assert.throws(() => readHostLink(`${LOCAL_ORIGIN}/cube-commonwealth/lineup/host/#d=${slug}`), /whole host link/, 'no host token');
  assert.throws(() => readHostLink(`${LOCAL_ORIGIN}/cube-commonwealth/lineup/host/#d=../../x&h=${hostToken}`), /whole host link/, 'a slug that is not a slug');

  assert.deepEqual(readFlags([]), { players: 8, cubes: 3, until: 'round-1', reuse: null, help: false });
  assert.deepEqual(readFlags(['--players', '12', '--cubes', '1', '--until', 'closed']), { players: 12, cubes: 1, until: 'closed', reuse: null, help: false });
  assert.equal(readFlags(['--help']).help, true);
  for (const bad of [['--players', '1'], ['--players', '25'], ['--players', '8.5'], ['--cubes', '0'], ['--cubes', '7'], ['--until', 'round-4'], ['--until'], ['--remote', 'yes']]) {
    assert.throws(() => readFlags(bad), `${bad.join(' ')} is refused`);
  }
  assert.deepEqual(STOPS, ['lobby', 'rankings', 'seated', 'round-1', 'round-2', 'round-3', 'finished', 'closed']);
  for (const stop of STOPS) assert.ok(HELP.includes(stop), `the help names the stop ${stop}`);
  assert.ok(HELP.includes('DELETE FROM draft_limits') && HELP.includes('--local'), 'the help prints the local limits reset');
  assert.ok(!HELP.replace('Never add --remote.', '').includes('--remote'), 'the help names --remote only to forbid it');
  assert.ok(!/[\u2013\u2014]/.test(HELP), 'no dash in the help');
  assert.ok(!/\bcubes?\b/.test(HELP.replace(/--cubes/g, '')), 'Cube takes a capital C in the help');
});
