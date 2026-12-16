// The hosts' log in words, and the attention items for a flagged report and for trouble. Every action name the
// routes take has a sentence; no sentence prints an id; names come from the snapshot and stay plain text; a flag a
// host marked "Looks right" drops out; "Fix result" shows only while its match can still be fixed.
// Spec: docs/drafts/PAGES.md sections 4.2, 4.7 and 15.
// Run: node --test tests/drafts/client/host-log.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POLICY } from '../../../src/lib/drafts/client/actions.ts';
import { HOST_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { MOMENTS, moment, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { flagItems, flagKey, LOG_FALLBACK, LOG_SHOWN, logLines, logText, troubleItem } from '../../../src/lib/drafts/client/host-log.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import type { ActionDetail, LogEntry, Snapshot } from '../../../src/lib/drafts/shared.ts';

const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const ACTS = new Set<string>(Object.values(HOST_ACT));
const STORE_KEY = /^[A-Za-z0-9._:-]{1,64}$/;
/** Ids no snapshot holds. Long, so a sentence that printed one would be caught. */
const GHOST = { player: '90417', cube: '90418', pod: '90419', host: '90420', hold: '90421', flight: '90422', log: '90423' };
const host = (name: string): Snapshot => structuredClone(moment(name).views.host);

function entry(kind: string, actor: LogEntry['actor'], detail: ActionDetail = {}, over: Partial<LogEntry> = {}): LogEntry {
  return { id: GHOST.log, kind, actor, playerId: actor === 'player' ? GHOST.player : null, holdId: null, hostId: actor === 'host' ? GHOST.host : null, flightId: null, podId: null, detail, flag: null, at: '2026-12-12T19:00:00.000Z', ...over };
}

/** The house rules every sentence keeps. */
function house(text: string, at: string): void {
  assert.ok(text.length > 0 && /[.]$/.test(text), `${at}: a full sentence: ${text}`);
  assert.ok(/^[A-Z"]/.test(text), `${at}: starts with a capital: ${text}`);
  assert.ok(!DASH.test(text), `${at}: no dash`);
  assert.ok(!/\b(flight|ballot|table|tables|staged?|proposal|lineup|lock(ed|s)?)\b/i.test(text), `${at}: a code word: ${text}`);
  assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${at}: Cube takes a capital: ${text}`);
  assert.ok(!/\bthe host\b/i.test(text), `${at}: "the host": ${text}`);
  assert.ok(!/undefined|null|NaN|\[object/.test(text), `${at}: a raw value: ${text}`);
}

test('every action name the routes take has its own sentence', () => {
  const snap = host('drop');
  const names = namesOf(snap);
  const kinds: [string, LogEntry['actor']][] = [
    ...Object.keys(POLICY.host).map((kind): [string, LogEntry['actor']] => [kind, 'host']),
    ...Object.keys(POLICY.player).map((kind): [string, LogEntry['actor']] => [kind, 'player']),
    ['create', 'host'],
    ['rescue', 'host'],
    ['close', 'system'],
    ['freeze', 'system'],
  ];
  assert.ok(kinds.length >= 47, 'the policy table holds every action');
  const seen = new Map<string, string>();
  for (const [kind, actor] of kinds) {
    const text = logText(entry(kind, actor), snap, names);
    house(text, `${actor} ${kind}`);
    assert.notEqual(text, LOG_FALLBACK, `${actor} ${kind} has its own words`);
    assert.ok(!seen.has(text), `${actor} ${kind} reads the same as ${seen.get(text)}: ${text}`);
    seen.set(text, `${actor} ${kind}`);
  }
});

test('an unknown kind, a kind on the wrong route and a broken entry read "Something changed."', () => {
  const snap = host('drop');
  const names = namesOf(snap);
  assert.equal(LOG_FALLBACK, 'Something changed.');
  assert.equal(logText(entry('teleport', 'host'), snap, names), LOG_FALLBACK);
  assert.equal(logText(entry('fire', 'player'), snap, names), LOG_FALLBACK);
  assert.equal(logText(entry('join', 'system'), snap, names), LOG_FALLBACK);
  assert.equal(logText(entry('join', 'nobody' as LogEntry['actor']), snap, names), LOG_FALLBACK);
  assert.equal(logText({ ...entry('join', 'player'), kind: 7 as unknown as string }, snap, names), LOG_FALLBACK);
  assert.equal(logText(null as unknown as LogEntry, snap, names), LOG_FALLBACK);
  assert.doesNotThrow(() => logText({ ...entry('timer', 'host'), detail: null as unknown as ActionDetail }, snap, names));
});

test('no sentence prints an id, whatever the detail holds', () => {
  const snap = host('drop');
  const names = namesOf(snap);
  const full: ActionDetail = {
    flightId: GHOST.flight,
    podId: GHOST.pod,
    toPodId: GHOST.pod,
    playerId: GHOST.player,
    playerIds: [GHOST.player],
    holdId: GHOST.hold,
    hostId: GHOST.host,
    hostIds: [GHOST.host],
    cubeId: GHOST.cube,
    libraryId: GHOST.cube,
  };
  const edits: ActionDetail['edit'][] = [
    { kind: 'add-player', playerId: GHOST.player },
    { kind: 'remove-player', playerId: GHOST.player },
    { kind: 'seat', playerId: GHOST.player, table: 2 },
    { kind: 'unseat', playerId: GHOST.player },
    { kind: 'swap', a: GHOST.player, b: GHOST.player },
    { kind: 'set-cube', table: 1, cubeId: GHOST.cube },
    { kind: 'add-table', cubeId: GHOST.cube },
    { kind: 'remove-table', table: 3 },
    { kind: 'swap-tables', a: 1, b: 2 },
  ];
  const texts: string[] = [];
  for (const kind of Object.keys(POLICY.host)) texts.push(logText(entry(kind, 'host', full, { podId: GHOST.pod, flightId: GHOST.flight }), snap, names));
  for (const kind of Object.keys(POLICY.player)) texts.push(logText(entry(kind, 'player', full, { podId: GHOST.pod, holdId: GHOST.hold }), snap, names));
  for (const edit of edits) texts.push(logText(entry('edit-seating', 'host', { ...full, edit }), snap, names));
  texts.push(logText(entry('set-pod-cube', 'host', { ...full, swapWith: GHOST.pod }), snap, names));
  texts.push(logText(entry('create', 'host', { ...full, cubes: 3 }), snap, names), logText(entry('rescue', 'host', full), snap, names));
  for (const text of texts) {
    house(text, text);
    assert.ok(!/9041\d|9042\d/.test(text), `an id is printed: ${text}`);
    assert.ok(!/\d{4,}/.test(text), `a long number is printed: ${text}`);
  }
  // The real ids of the snapshot are looked up, never printed: a pod reads by its number in the room.
  const pod = snap.pods[0];
  const real = logText(entry('finish-pod', 'host', { podId: pod.id }, { podId: pod.id }), snap, names);
  assert.match(real, new RegExp(`finished pod ${pod.table}\\.$`));
});

test('names come from the snapshot: players, Cubes, pods and host links', () => {
  const snap = host('drop');
  const names = namesOf(snap);
  const one = snap.players[0];
  const two = snap.players[1];
  const cube = snap.cubes[0];
  const pod = snap.pods[0];
  const link = (snap.host as NonNullable<Snapshot['host']>).links[0];
  // A link with no label of its own reads "A host".
  assert.equal(logText(entry('close', 'host', {}, { hostId: link.id }), { ...snap, host: { ...(snap.host as NonNullable<Snapshot['host']>), links: [{ ...link, label: '' }] } }, names), 'A host closed the draft.');
  link.label = 'Co-host 2';
  const by = { hostId: link.id };
  const say = (kind: string, detail: ActionDetail, over: Partial<LogEntry> = {}): string => logText(entry(kind, 'host', detail, { ...by, ...over }), snap, names);

  assert.equal(say('close', {}), `${link.label} closed the draft.`);
  assert.equal(logText(entry('close', 'host'), snap, names), 'A host closed the draft.');
  assert.equal(logText(entry('close', 'system'), snap, names), 'The draft closed on its own.');
  assert.equal(say('create', { cubes: 3 }), `${link.label} started the draft with 3 Cubes.`);
  assert.equal(say('create', { cubes: 1 }), `${link.label} started the draft with 1 Cube.`);
  assert.equal(say('add-player', { playerId: one.id }), `${link.label} added ${one.handle}.`);
  assert.equal(say('add-player', { playerId: GHOST.player }), `${link.label} added a removed player.`);
  assert.equal(say('add-cube', { cubeId: cube.id }), `${link.label} added the Cube ${cube.name}.`);
  assert.equal(say('add-cube', { cubeId: GHOST.cube }), `${link.label} added a removed Cube.`);
  assert.equal(say('remove-players', { playerIds: ['1', '2', '3'] }), `${link.label} removed 3 players.`);
  assert.equal(say('drop', { playerId: one.id }, { podId: pod.id }), `${link.label} dropped ${one.handle} from pod ${pod.table}.`);
  assert.equal(say('move-to-pod', { playerId: one.id, toPodId: GHOST.pod }, { podId: pod.id }), `${link.label} moved ${one.handle} from pod ${pod.table} to a pod.`);
  assert.equal(say('set-pod-cube', { cubeId: cube.id }, { podId: pod.id }), `${link.label} changed the Cube of pod ${pod.table} to ${cube.name}.`);
  assert.equal(say('set-pod-cube', { cubeId: cube.id, swapWith: pod.id }, { podId: pod.id }), `${link.label} swapped the Cubes of pod ${pod.table} and pod ${pod.table}.`);
  assert.equal(say('edit-seating', { edit: { kind: 'swap', a: one.id, b: two.id } }), `${link.label} swapped ${one.handle} and ${two.handle} in the seat plan.`);
  assert.equal(say('edit-seating', { edit: { kind: 'seat', playerId: one.id, table: 2 } }), `${link.label} moved ${one.handle} to pod 2 in the seat plan.`);
  assert.equal(say('edit-seating', {}), `${link.label} changed the seat plan.`);
  assert.equal(say('settings', { fields: ['title', 'roundMinutes', 'closesAt'] }), `${link.label} changed the title, the round length and the close time.`);
  assert.equal(say('settings', { fields: ['hostKey'] }), `${link.label} changed the settings.`);
  assert.equal(say('door', { op: 'rotate' }), `${link.label} changed the door code.`);
  assert.equal(say('door', { op: 'shut' }), `${link.label} shut the door.`);
  assert.equal(say('cohost', { hostId: link.id }), `${link.label} made a co-host link called ${link.label}.`);
  assert.equal(say('cohost', { hostId: GHOST.host }), `${link.label} made a co-host link.`);
  assert.equal(say('revoke', { hostId: link.id, hostIds: [link.id] }), `${link.label} turned off a host link, ${link.label}.`);
  assert.equal(say('revoke', { hostId: link.id, hostIds: ['1', '2', '3'] }), `${link.label} turned off 3 host links.`);
  assert.equal(say('timer', { op: 'start', round: 0 }, { podId: pod.id }), `${link.label} started the draft clock in pod ${pod.table}.`);
  assert.equal(say('timer', { op: 'extend', round: 2, seconds: 300 }, { podId: pod.id }), `${link.label} added 5 min to the round 2 clock in pod ${pod.table}.`);
  assert.equal(say('timer', { op: 'extend', round: 2, seconds: -120 }, { podId: pod.id }), `${link.label} took 2 min off the round 2 clock in pod ${pod.table}.`);
  assert.equal(say('start-round', { round: 2, startTimer: true }, { podId: pod.id }), `${link.label} paired round 2 of pod ${pod.table} and started the clock.`);
  assert.equal(say('fire', { force: true }), `${link.label} sent seats out, though the room had changed since the seat plan.`);
  assert.equal(
    say('set-result', { playerId: one.id, round: 1, pod: { type: 'set-result', actor: { role: 'host' }, round: 1, player: one.id, result: { kind: 'games', won: 2, lost: 1 } } }, { podId: pod.id }),
    `${link.label} set a result for ${one.handle} in round 1 of pod ${pod.table}: 2 to 1.`,
  );
  assert.equal(
    say('set-result', { playerId: one.id, round: 1, pod: { type: 'set-result', actor: { role: 'host' }, round: 1, player: one.id, result: null } }, { podId: pod.id }),
    `${link.label} cleared a result for ${one.handle} in round 1 of pod ${pod.table}.`,
  );

  const mine = { playerId: one.id };
  assert.equal(logText(entry('join', 'player', {}, mine), snap, names), `${one.handle} joined.`);
  assert.equal(logText(entry('leave', 'player'), snap, names), 'A removed player left the draft.');
  assert.equal(
    logText(entry('report', 'player', { round: 2, pod: { type: 'report', actor: { role: 'player', id: one.id }, round: 2, player: one.id, result: { kind: 'games', won: 1, lost: 1, drawn: 1 } } }, { ...mine, podId: pod.id }), snap, names),
    `${one.handle} sent a result for round 2 of pod ${pod.table}: 1 to 1, 1 drawn.`,
  );
  assert.equal(logText(entry('drop', 'player', { won: 1 }, { ...mine, podId: pod.id }), snap, names), `${one.handle} dropped out of pod ${pod.table}.`);
});

test('a hold is named by its player, and only while hosts still see it', () => {
  const snap = host('contested');
  const names = namesOf(snap);
  const held = (snap.host as NonNullable<Snapshot['host']>).players.find((player) => player.holds.length > 0);
  assert.ok(held, 'the moment has a hold');
  const name = names.players.get(held.id);
  assert.match(logText(entry('confirm-hold', 'host', { holdId: held.holds[0].id }), snap, names), new RegExp(`confirmed a phone for ${name}\\.$`));
  assert.match(logText(entry('remove-hold', 'host', { holdId: held.holds[0].id }), snap, names), new RegExp(`removed a phone from ${name}\\.$`));
  assert.match(logText(entry('confirm-hold', 'host', { holdId: GHOST.hold }), snap, names), /confirmed a phone\.$/);
});

test('the log of every recorded moment reads as sentences, newest first, at most 30', () => {
  let lines = 0;
  for (const m of MOMENTS) {
    const snap = m.views.host;
    const names = namesOf(snap);
    const out = logLines(snap, names);
    if (snap.host === null || snap.host === undefined) {
      assert.deepEqual(out, [], `${m.name}: no host part, no lines`);
      continue;
    }
    assert.equal(out.length, Math.min(snap.host.log.length, LOG_SHOWN), m.name);
    assert.ok(out.length <= 30, m.name);
    for (let i = 0; i < out.length; i += 1) {
      house(out[i].text, `${m.name} line ${out[i].id}`);
      assert.notEqual(out[i].text, LOG_FALLBACK, `${m.name} line ${out[i].id}: a kind with no words`);
      assert.ok(Number.isFinite(out[i].atMs), `${m.name}: a time`);
      if (i > 0) assert.ok(Number(out[i - 1].id) > Number(out[i].id), `${m.name}: newest first`);
      lines += 1;
    }
  }
  assert.ok(lines > 100, 'the fixtures hold real log lines');
  for (const name of ['drop', 'dispute', 'contested-round', 'closed']) assert.ok(logLines(host(name), namesOf(host(name))).length > 0, name);
});

test('logLines keeps 30, sorts by id whatever order came in, and marks flagged lines', () => {
  const snap = host('drop');
  const part = snap.host as NonNullable<Snapshot['host']>;
  part.log = Array.from({ length: 40 }, (_, i) => entry('join', 'player', {}, { id: String(i + 1), playerId: snap.players[0].id, flag: i === 38 ? 'unheld' : null }));
  const out = logLines(snap, namesOf(snap));
  assert.equal(out.length, 30);
  assert.equal(out[0].id, '40');
  assert.equal(out[29].id, '11');
  assert.deepEqual(out.filter((line) => line.flagged).map((line) => line.id), ['39']);
  assert.ok((logLines(snap, namesOf(snap)) as unknown) !== part.log && part.log[0].id === '1', 'the snapshot is left as it was');
});

test('poisoned names stay plain text in a sentence', () => {
  const snap = poisonNames(host('drop'));
  const names = namesOf(snap);
  for (const line of logLines(snap, names)) assert.equal(typeof line.text, 'string');
  const one = snap.players[0];
  assert.equal(logText(entry('join', 'player', {}, { playerId: one.id }), snap, names), `${one.handle} joined.`);
});

// ---------- flags ----------

/** The `contested-round` moment with one report of its open round flagged. */
function flagged(flag: NonNullable<LogEntry['flag']> = 'contested'): { snap: Snapshot; flag: LogEntry } {
  const snap = host('contested-round');
  const pod = snap.pods[0];
  const round = pod.state.rounds[pod.state.rounds.length - 1];
  const match = round.matches.find((one) => one.b !== null) ?? round.matches[0];
  const reporter = match.b ?? match.a;
  const made = entry('report', 'player', { podId: pod.id, round: round.number }, { id: '77', playerId: reporter, podId: pod.id, flag });
  (snap.host as NonNullable<Snapshot['host']>).flags = [made];
  return { snap, flag: made };
}

test('flagKey is the log id behind a word, in a shape the store keeps', () => {
  const { flag } = flagged();
  assert.equal(flagKey(flag), 'flag:77');
  assert.match(flagKey(flag), STORE_KEY);
  for (const m of MOMENTS) for (const one of m.views.host.host?.log ?? []) assert.match(flagKey(one), STORE_KEY);
});

test('a flagged report is one item with Fix result and Looks right, and never takes the Now card', () => {
  const { snap, flag } = flagged();
  const names = namesOf(snap);
  const pod = snap.pods[0];
  const round = pod.state.rounds[pod.state.rounds.length - 1];
  const match = round.matches.find((one) => one.a === flag.playerId || one.b === flag.playerId);
  assert.ok(match);
  const items = flagItems(snap, names, []);
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.kind, 'flag');
  assert.equal(item.key, 'flag:77');
  assert.equal(item.needsTap, false);
  assert.equal(item.text, `Check this report: ${names.players.get(flag.playerId as string)} sent a result from a phone that needs confirming (pod ${pod.table}, round ${round.number}).`);
  house(item.text, 'flag');
  assert.deepEqual(item.acts, [
    { act: HOST_ACT.result, label: 'Fix result', args: { pod: pod.id, round: String(round.number), player: match.a } },
    { act: HOST_ACT.flagOk, label: 'Looks right', args: { id: 'flag:77' } },
  ]);
  for (const act of item.acts) assert.ok(ACTS.has(act.act));
});

test('each kind of flag has its own sentence', () => {
  const texts = (['contested', 'unheld', 'same-browser'] as const).map((kind) => {
    const { snap } = flagged(kind);
    const [item] = flagItems(snap, namesOf(snap), []);
    house(item.text, kind);
    assert.match(item.text, /^Check this report: .+ \(pod \d+, round \d+\)\.$/);
    return item.text;
  });
  assert.equal(new Set(texts).size, 3);
  assert.match(texts[0], /needs confirming/);
  assert.match(texts[1], /no phone/);
  assert.match(texts[2], /also held/);
});

test('a hidden flag drops out, and other keys hide nothing', () => {
  const { snap } = flagged();
  const part = snap.host as NonNullable<Snapshot['host']>;
  part.flags = [part.flags[0], { ...part.flags[0], id: '78' }, { ...part.flags[0], id: '79', flag: 'unheld' }];
  const names = namesOf(snap);
  assert.deepEqual(flagItems(snap, names, []).map((item) => item.key), ['flag:79', 'flag:78', 'flag:77']);
  assert.deepEqual(flagItems(snap, names, ['flag:78']).map((item) => item.key), ['flag:79', 'flag:77']);
  assert.deepEqual(flagItems(snap, names, ['78', 'hold:78', 'flag:7']).map((item) => item.key), ['flag:79', 'flag:78', 'flag:77']);
  assert.deepEqual(flagItems(snap, names, ['flag:77', 'flag:78', 'flag:79']), []);
});

test('Fix result is left out when the pod, the round or the match is gone', () => {
  const only = (snap: Snapshot): string[] => flagItems(snap, namesOf(snap), [])[0].acts.map((act) => act.label);

  const noPod = flagged();
  noPod.snap.pods = [];
  assert.deepEqual(only(noPod.snap), ['Looks right']);
  assert.match(flagItems(noPod.snap, namesOf(noPod.snap), [])[0].text, /\(round \d+\)\.$/);

  const noRound = flagged();
  noRound.snap.pods[0].state.rounds = [];
  assert.deepEqual(only(noRound.snap), ['Looks right']);

  const noMatch = flagged();
  (noMatch.snap.host as NonNullable<Snapshot['host']>).flags[0].playerId = GHOST.player;
  assert.deepEqual(only(noMatch.snap), ['Looks right']);
  assert.match(flagItems(noMatch.snap, namesOf(noMatch.snap), [])[0].text, /a removed player sent a result/);
  assert.ok(!flagItems(noMatch.snap, namesOf(noMatch.snap), [])[0].text.includes(GHOST.player));

  const noDetail = flagged();
  const bare = (noDetail.snap.host as NonNullable<Snapshot['host']>).flags[0];
  bare.detail = {};
  bare.podId = null;
  assert.deepEqual(only(noDetail.snap), ['Looks right']);
  assert.match(flagItems(noDetail.snap, namesOf(noDetail.snap), [])[0].text, /needs confirming\.$/);
});

test('a closed draft still offers Fix result; a finished pod leads to the pod; a frozen draft shows nothing', () => {
  const closed = flagged();
  closed.snap.draft.status = 'closed';
  assert.deepEqual(flagItems(closed.snap, namesOf(closed.snap), [])[0].acts.map((act) => act.label), ['Fix result', 'Looks right']);

  const done = flagged();
  done.snap.pods[0].state.finished = true;
  const acts = flagItems(done.snap, namesOf(done.snap), [])[0].acts;
  assert.deepEqual(acts.map((act) => act.label), [`Go to pod ${done.snap.pods[0].table}`, 'Looks right']);
  assert.equal(acts[0].act, HOST_ACT.goPod);
  assert.deepEqual(acts[0].args, { pod: done.snap.pods[0].id });

  const frozen = flagged();
  frozen.snap.draft.status = 'frozen';
  assert.deepEqual(flagItems(frozen.snap, namesOf(frozen.snap), []), []);

  const stranger = structuredClone(moment('contested-round').views.stranger);
  assert.deepEqual(flagItems(stranger, namesOf(stranger), []), []);
});

test('no recorded moment has a flag, so the list is empty there', () => {
  for (const name of ['drop', 'dispute', 'contested-round', 'closed']) assert.deepEqual(flagItems(host(name), namesOf(host(name)), []), [], name);
});

// ---------- trouble ----------

test('trouble is one line with no button, and only when there is some', () => {
  const snap = host('drop');
  const part = snap.host as NonNullable<Snapshot['host']>;
  assert.equal(troubleItem(snap), null);
  part.trouble = 3;
  assert.deepEqual(troubleItem(snap), { key: 'trouble', kind: 'trouble', text: 'Something went wrong 3 times in the last hour. Tell the owner.', acts: [], needsTap: false });
  part.trouble = 1;
  assert.equal(troubleItem(snap)?.text, 'Something went wrong once in the last hour. Tell the owner.');
  part.trouble = Number.NaN;
  assert.equal(troubleItem(snap), null);
  const stranger = structuredClone(moment('drop').views.stranger);
  assert.equal(troubleItem(stranger), null);
});
