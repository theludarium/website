// The Now card and the attention list of the host console, read from the recorded host moments and from small
// changes to them: one sentence and one main button for where the night stands, alerts first, pods in order, the
// one-Cube rows, the clock buttons, the shut door, and what a co-host sees.
// Spec: docs/drafts/PAGES.md sections 4.2, 4.3 and 15.
// Run: node --test tests/drafts/client/host-now.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { MOMENTS, moment, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { attention, clockPods, closeBlockers, dayTimeText, dropAsksWon, hostNow, JOINS_WARN_FROM, podLine, podNow } from '../../../src/lib/drafts/client/host-now.ts';
import type { NowCard } from '../../../src/lib/drafts/client/host-now.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import type { Snapshot } from '../../../src/lib/drafts/shared.ts';

const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const ACTS = new Set<string>(Object.values(HOST_ACT));
const host = (name: string): Snapshot => structuredClone(moment(name).views.host);
const at = (snapshot: Snapshot): number => Date.parse(snapshot.now);

function read(snapshot: Snapshot, hidden: string[] = []): { card: NowCard; items: ReturnType<typeof attention> } {
  const names = namesOf(snapshot);
  const items = attention(snapshot, names, at(snapshot), hidden);
  return { card: hostNow(snapshot, names, items, at(snapshot)), items };
}

const row = (card: NowCard): [string, string | null, string[]] => [card.text, card.main?.label ?? null, card.also.map((act) => act.label)];

test('the Now card, moment by moment', () => {
  const want: Record<string, [string | RegExp, string | null, string[]]> = {
    lobby: ['3 players in, 0 have ranked.', 'Seat everyone', ['Show who has not ranked']],
    'rankings-in': ['8 players in, 7 have ranked.', 'Seat everyone', ['Show who has not ranked']],
    seated: ['Pod 1 is drafting Thicket.', 'Pair round 1', ['Pause', '+5 min']],
    'round-1-open': ['Round 1: 1 of 4 results in.', null, ['Pause', '+5 min']],
    dispute: ['Scores differ in pod 1, match 1.', 'Settle', []],
    drop: ['Round 2: 2 of 4 results in.', null, ['Resume']],
    'round-3-done': ['Round 3 is done in pod 1.', 'Finish pod 1', []],
    finished: ['Every pod is finished.', 'Close the draft', []],
    closed: [/^Closed\. You can still fix results until [A-Z][a-z]{2} \d+, \d+:\d\d [ap]m\.$/, null, []],
    frozen: ['', null, []],
    'lobby-one-cube': ['3 players in. One Cube tonight: Saltmarsh.', 'Seat everyone', []],
    'twelve-one-cube': ['12 players in. One Cube tonight: Saltmarsh.', 'Seat everyone', []],
    'twelve-one-cube-seated': ['Pod 1 is drafting Saltmarsh.', 'Pair round 1', ['Start the draft clock']],
    'twelve-three-cubes': ['12 players in, 11 have ranked.', 'Seat everyone', ['Show who has not ranked']],
    'twelve-three-cubes-seated': ['Pods 1 and 2 are drafting.', 'Pair round 1 at 2 pods', ['Start the draft clock at 2 pods']],
    'three-pods': ['Round 1 is done in pod 3.', 'Pair round 2', []],
    'three-pods-done': ['Every pod is finished.', 'Close the draft', []],
    contested: [/^Rook joined on a second phone \(.+\)\.$/, 'Confirm', ['Remove it']],
    'contested-round': [/^Rook joined on a second phone \(.+\)\.$/, 'Confirm', ['Remove it']],
    latecomer: [/^Rook joined on a second phone \(.+\)\.$/, 'Confirm', ['Remove it']],
    'found-plan': [/^A seat plan is stored\. 8 of 12 players got their first choice/, 'Seat everyone', ['Back to open']],
    'found-plan-stale': [/^A seat plan is stored\./, 'Seat everyone', ['Back to open']],
    'two-hosts': ['4 players in, 0 have ranked.', 'Seat everyone', ['Show who has not ranked']],
    'plan-edited': [/^A seat plan is stored\./, 'Seat everyone', ['Back to open']],
    flagged: ['Pod 1 is drafting Thicket.', 'Pair round 1', ['Start the draft clock']],
  };
  assert.deepEqual(Object.keys(want).sort(), MOMENTS.map((m) => m.name).sort(), 'every recorded moment has a row');
  for (const m of MOMENTS) {
    const { card } = read(m.views.host);
    const [text, main, also] = want[m.name];
    if (typeof text === 'string') assert.equal(card.text, text, m.name);
    else assert.match(card.text, text, m.name);
    assert.deepEqual(row(card).slice(1), [main, also], m.name);
  }
});

test('every button names a known act, and every sentence keeps the house style', () => {
  for (const m of MOMENTS) {
    const { card, items } = read(m.views.host);
    const acts = [...(card.main === null ? [] : [card.main]), ...card.also, ...items.flatMap((item) => item.acts)];
    for (const act of acts) {
      assert.ok(ACTS.has(act.act), `${m.name}: ${act.act}`);
      assert.ok(act.label.length > 0 && !DASH.test(act.label));
      for (const [key, value] of Object.entries(act.args)) {
        assert.ok(['id', 'pod', 'round', 'player', 'value', 'cube'].includes(key), `${m.name}: arg ${key}`);
        assert.equal(typeof value, 'string');
      }
    }
    for (const text of [card.text, ...card.others.map((line) => line.text), ...items.map((item) => item.text)]) {
      assert.ok(!DASH.test(text), `${m.name}: ${text}`);
      assert.ok(!/\b(flight|ballot|staged?)\b/i.test(text), `${m.name}: ${text}`);
      assert.ok(!/\bthe host\b/i.test(text), `${m.name}: ${text}`);
      assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${m.name}: ${text}`);
    }
    assert.equal(new Set(items.map((item) => item.key)).size, items.length, `${m.name}: item keys differ`);
    for (const item of items) assert.ok(item.acts.length <= 2, `${m.name}: at most two buttons an item`);
  }
});

test('an alert that needs a tap takes the card, in the order phones, scores, latecomers', () => {
  const { card, items } = read(host('latecomer'));
  assert.deepEqual(items.map((item) => item.kind), ['hold', 'late']);
  assert.equal(card.main?.act, HOST_ACT.confirmHold);
  assert.equal(card.also[0]?.act, HOST_ACT.removeHold);
  assert.equal(card.main?.args.id, card.also[0]?.args.id);
  // With the phone settled the latecomer is next.
  const settled = host('latecomer');
  for (const player of settled.host?.players ?? []) for (const hold of player.holds) hold.contested = false;
  const next = read(settled);
  assert.deepEqual(next.items.map((item) => item.kind), ['late']);
  assert.match(next.card.text, /joined after seats went out\.$/);
  assert.deepEqual([next.card.main?.act, next.card.main?.label, Object.keys(next.card.main?.args ?? {})], [HOST_ACT.late, 'Seat at a pod', ['player']]);
  // A disputed score carries the pod, the round and the player the settle sheet needs.
  const dispute = read(host('dispute'));
  assert.equal(dispute.card.main?.act, HOST_ACT.settle);
  assert.deepEqual(Object.keys(dispute.card.main?.args ?? {}).sort(), ['player', 'pod', 'round']);
  // A dispute still shows after the draft closes, while it can be fixed.
  const closed = host('dispute');
  closed.draft.status = 'closed';
  assert.deepEqual(read(closed).items.map((item) => item.kind), ['dispute']);
  assert.equal(read(closed).card.main?.act, HOST_ACT.settle);
});

test('pods come in order, and the card says how the other pods stand', () => {
  const { card, items } = read(host('three-pods'));
  assert.deepEqual(card.pods, [moment('three-pods').views.host.pods[2].id]);
  assert.deepEqual(card.main?.args, { pod: card.pods[0], round: '2' });
  assert.deepEqual(card.others.map((line) => line.text), ['Pod 1: round 1, 20:00, 2 of 4 in', 'Pod 2: drafting, time is up']);
  assert.deepEqual(items.map((item) => [item.kind, item.text, item.acts[0].label]), [
    ['ready', 'Pod 2 is seated and has no round.', 'Pair round 1'],
    ['ready', 'Round 1 is done in pod 3.', 'Pair round 2'],
  ]);
  // Two pods at the same step get one button for both.
  const both = read(host('twelve-three-cubes-seated'));
  assert.equal(both.card.main?.act, HOST_ACT.pairAll);
  // The button names its pods, so the controller sends to those and no others.
  assert.deepEqual(both.card.main?.args, { round: '1', id: both.card.pods.join(',') });
  assert.equal(both.card.pods.length, 2);
  assert.deepEqual(both.card.others, []);
  assert.deepEqual(both.card.also[0]?.args, { id: both.card.pods.join(',') });
  // One pod never gets a "ready" line: the card is enough.
  assert.deepEqual(read(host('round-3-done')).items, []);
  // Every pod finished at once.
  const done = host('three-pods');
  for (const pod of done.pods) {
    pod.state.finished = true;
    pod.status = 'finished';
  }
  assert.equal(read(done).card.main?.act, HOST_ACT.close);
});

test('the clock buttons follow the clock', () => {
  const idle = read(host('twelve-one-cube-seated')).card;
  assert.deepEqual(idle.also.map((act) => [act.act, Object.keys(act.args)]), [[HOST_ACT.draftClock, ['pod']]]);
  const running = read(host('seated')).card;
  assert.deepEqual(running.also.map((act) => [act.act, act.args.value]), [[HOST_ACT.timer, 'pause'], [HOST_ACT.extend, '300']]);
  const paused = read(host('drop')).card;
  assert.deepEqual(paused.also.map((act) => [act.act, act.args.value]), [[HOST_ACT.timer, 'resume']]);
  // A round whose clock never started offers to start it.
  const round = host('round-1-open');
  round.pods[0].timer = { ...round.pods[0].timer, state: 'idle', endsAt: null };
  const waiting = read(round).card;
  assert.match(waiting.text, /^Round 1: 1 of 4 results in\. The clock has not started\.$/);
  assert.deepEqual([waiting.main?.act, waiting.main?.args.value], [HOST_ACT.timer, 'start']);
  // Time up with matches open sends the host to the pod.
  const late = host('round-1-open');
  const pod = late.pods[0];
  pod.timer = { ...pod.timer, state: 'running', endsAt: new Date(at(late) - 60_000).toISOString() };
  const over = read(late);
  assert.equal(over.card.text, 'Round 1 time is up in pod 1. 3 matches have no result.');
  assert.deepEqual([over.card.main?.act, over.card.main?.args.pod], [HOST_ACT.goPod, pod.id]);
  assert.deepEqual(over.items.map((item) => item.kind), ['time']);
  assert.equal(podNow(pod, at(late)).stage, 'time');
  // clockPods picks the pods a button for several clocks applies to.
  const three = host('three-pods');
  const ids = three.pods.map((item) => item.id);
  assert.deepEqual(clockPods(three, ids, 'pause', at(three)), [ids[0], ids[2]], 'a clock out of time is not one to pause');
  assert.deepEqual(clockPods(three, ids, 'start', at(three)), []);
  assert.deepEqual(clockPods(host('twelve-three-cubes-seated'), ['1', '2', '3', '4', '5', '6'], 'start', 0).length, 2);
  assert.deepEqual(clockPods(three, [ids[1]], 'pause', at(three)), []);
  assert.deepEqual(clockPods(three, ids, 'resume', at(three)), []);
});

test('a shut door leads the list once seats are out, and sits lower before', () => {
  const lobby = host('rankings-in');
  assert.ok(lobby.host !== null && lobby.host !== undefined);
  lobby.host.door.open = false;
  const before = read(lobby);
  assert.deepEqual(before.items.map((item) => item.kind), ['unranked', 'door-shut']);
  assert.equal(before.card.main?.label, 'Seat everyone', 'a shut door does not take the card');
  const playing = host('latecomer');
  assert.ok(playing.host !== null && playing.host !== undefined);
  playing.host.door.open = false;
  const after = read(playing);
  assert.deepEqual(after.items.map((item) => item.kind), ['door-shut', 'hold', 'late']);
  assert.deepEqual([after.items[0].acts[0].act, after.items[0].acts[0].args.value], [HOST_ACT.door, 'open']);
  assert.match(after.items[0].text, /^The door is shut\./);
  // Nothing to open once the draft is closed.
  const closed = host('closed');
  assert.ok(closed.host !== null && closed.host !== undefined);
  closed.host.door.open = false;
  assert.deepEqual(read(closed).items, []);
});

test('a busy door and paused codes show as lines with no alarm', () => {
  const lobby = host('lobby');
  assert.ok(lobby.host !== null && lobby.host !== undefined);
  lobby.host.door.recentJoins = JOINS_WARN_FROM - 1;
  assert.ok(!read(lobby).items.some((item) => item.kind === 'joins'));
  lobby.host.door.recentJoins = JOINS_WARN_FROM;
  lobby.host.door.paused = true;
  const { items, card } = read(lobby);
  assert.deepEqual(items.map((item) => item.kind), ['unranked', 'joins', 'paused']);
  assert.equal(items[1].text, '45 joined in the last 10 minutes. 60 is the limit.');
  assert.equal(items[1].acts[0].act, HOST_ACT.goDoor);
  assert.deepEqual(items[2].acts, []);
  assert.ok(items.every((item) => !item.needsTap));
  assert.equal(card.main?.label, 'Seat everyone');
});

test('the lobby rows: nobody yet, one Cube, a stored plan', () => {
  const empty = host('lobby');
  empty.players = [];
  assert.ok(empty.host !== null && empty.host !== undefined);
  empty.host.players = [];
  for (const flight of empty.host.flights) flight.entries = [];
  const waiting = read(empty).card;
  assert.equal(waiting.text, 'Waiting for players.');
  assert.deepEqual([waiting.main?.act, waiting.main?.label], [HOST_ACT.goDoor, 'Show the door']);
  assert.deepEqual(waiting.also.map((act) => [act.label, act.args.value]), [['Add a player', 'add']]);
  // One Cube: nobody ranks, so nothing asks for rankings.
  const one = read(host('twelve-one-cube'));
  assert.ok(!one.items.some((item) => item.kind === 'unranked'));
  assert.deepEqual(one.card.also, []);
  assert.equal(one.card.main?.act, HOST_ACT.fire);
  assert.equal(one.card.main?.args.id, moment('twelve-one-cube').views.host.flights[0].id);
  // A stored plan can be seated or sent back.
  const plan = read(host('found-plan')).card;
  assert.deepEqual([plan.main?.act, plan.also[0]?.act], [HOST_ACT.fire, HOST_ACT.unstage]);
  assert.equal(plan.main?.args.id, plan.also[0]?.args.id);
});

test('roles: a co-host cannot close, a player view has no card, and a frozen draft has no buttons', () => {
  const co = host('finished');
  assert.ok(co.host !== null && co.host !== undefined);
  co.host.role = 'cohost';
  const card = read(co).card;
  assert.equal(card.main, null);
  assert.match(card.text, /^Every pod is finished\. It closes on its own at /);
  for (const m of MOMENTS) {
    for (const view of [m.views.player, m.views.stranger]) {
      assert.deepEqual(attention(view, namesOf(view), at(view), []), [], m.name);
      assert.deepEqual(row(hostNow(view, namesOf(view), [], at(view))), ['', null, []], m.name);
    }
  }
  const frozen = host('three-pods');
  frozen.draft.status = 'frozen';
  assert.deepEqual(read(frozen).items, []);
  assert.equal(read(frozen).card.main, null);
  assert.deepEqual(read(frozen).card.also, []);
  // A closed draft keeps no live alerts.
  const closed = host('latecomer');
  closed.draft.status = 'closed';
  assert.deepEqual(read(closed).items, []);
});

test('hostile names stay as text in the sentences', () => {
  for (const m of MOMENTS) {
    const hostile = poisonNames(m.views.host);
    const { card, items } = read(hostile);
    const real = read(m.views.host);
    assert.equal(items.length, real.items.length, m.name);
    assert.deepEqual(items.map((item) => item.key), real.items.map((item) => item.key), m.name);
    assert.deepEqual([card.main?.act, card.main?.args], [real.card.main?.act, real.card.main?.args], m.name);
  }
});

test('podLine, closeBlockers, dropAsksWon and dayTimeText', () => {
  const three = host('three-pods');
  assert.deepEqual(three.pods.map((pod) => podLine(podNow(pod, at(three)))), ['Pod 1: round 1, 20:00, 2 of 4 in', 'Pod 2: drafting, time is up', 'Pod 3: round 1 is done']);
  assert.deepEqual(podNow(three.pods[2], at(three)).next, 2);
  assert.equal(podLine(podNow(host('finished').pods[0], 0)), 'Pod 1: finished');
  assert.equal(podLine(podNow(host('dispute').pods[0], at(host('dispute')))), 'Pod 1: round 1, scores differ');
  assert.deepEqual(closeBlockers(host('finished')), []);
  assert.deepEqual(closeBlockers(host('three-pods-done')), []);
  assert.deepEqual(closeBlockers(host('round-1-open')), ['Pod 1 is not finished.', '3 matches have no result.']);
  assert.deepEqual(closeBlockers(host('three-pods'))[0], 'Pods 1, 2 and 3 are not finished.');
  assert.ok(closeBlockers(host('dispute')).includes('1 score is disputed.'));
  assert.deepEqual(closeBlockers(host('rankings-in')), ['8 players are in and nobody has a seat yet.']);
  const open = host('round-1-open');
  const round = open.pods[0].state.rounds[0];
  const waiting = round.matches.find((match) => match.result === null && match.b !== null);
  const done = round.matches.find((match) => match.result !== null && match.b !== null);
  assert.ok(waiting !== undefined && done !== undefined && waiting.b !== null);
  assert.equal(dropAsksWon(open, open.pods[0].id, waiting.a), true);
  assert.equal(dropAsksWon(open, open.pods[0].id, waiting.b), true);
  assert.equal(dropAsksWon(open, open.pods[0].id, done.a), false);
  assert.equal(dropAsksWon(open, 'nope', waiting.a), false);
  assert.equal(dropAsksWon(host('seated'), host('seated').pods[0].id, '1'), false);
  assert.match(dayTimeText(Date.UTC(2026, 11, 19, 12, 0)), /^Dec (18|19|20), \d{1,2}:\d\d [ap]m$/);
  assert.equal(dayTimeText(Number.NaN), '');
});

test('a stored plan from another engine version leads with the way back', () => {
  const old = host('found-plan');
  const flight = old.host?.flights.find((item) => item.status === 'staged');
  assert.ok(flight !== undefined && flight.proposal !== null);
  flight.proposal.engine = flight.proposal.engine + 1;
  const card = read(old).card;
  assert.equal(card.main?.act, HOST_ACT.unstage);
  assert.equal(card.main?.args.id, flight.id);
  assert.deepEqual(card.also, []);
  assert.match(card.text, /another version/);
});

test('a button for several pods names them', () => {
  const done = host('twelve-three-cubes-seated');
  for (const pod of done.pods) {
    pod.state.plannedRounds = 1;
    pod.state.rounds = [{ number: 1, matches: [], notes: [], stale: false } as never];
  }
  const card = read(done).card;
  if (card.main?.act === HOST_ACT.finishAll || card.main?.act === HOST_ACT.pairAll) assert.equal(card.main.args.id, card.pods.join(','));
  const seated = read(host('twelve-three-cubes-seated')).card;
  assert.equal(seated.main?.args.id, seated.pods.join(','));
});
