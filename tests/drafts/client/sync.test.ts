// The sync machine of the Cube drafts pages, by scripted events: what each response becomes, when the page polls
// and fetches, which snapshot it shows, and what each answer does to a write. No network, no timers and no clock:
// every time is on the event. Spec: docs/drafts/PAGES.md sections 6.2 to 6.5.
// Run: node --test tests/drafts/client/sync.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { policyFor } from '../../../src/lib/drafts/client/actions.ts';
import { TIMING } from '../../../src/lib/drafts/client/app.ts';
import type { PageKind } from '../../../src/lib/drafts/client/app.ts';
import { podFixMark } from '../../../src/lib/drafts/client/diff.ts';
import type { PodFix } from '../../../src/lib/drafts/client/diff.ts';
import type { Settled } from '../../../src/lib/drafts/client/model.ts';
import type { StoredWrite } from '../../../src/lib/drafts/client/store.ts';
import { initSync, lastingOf, pendingOf, shouldAdopt, step, tabOf, toOutcome } from '../../../src/lib/drafts/client/sync.ts';
import type { Outcome, QueuedWrite, SyncEffect, SyncEvent, SyncState } from '../../../src/lib/drafts/client/sync.ts';
import type { ErrorAnswer, HostView, MeView, PodView, Snapshot } from '../../../src/lib/drafts/shared.ts';
import type { Match } from '../../../src/lib/drafts/types.ts';

// ---------- the script tools ----------

const SLUG = '2B3C4D5F6G';
const POLL = 5_000;

/** A machine and everything it has asked for so far. */
function machine(page: PageKind = 'player', more: { hostToken?: boolean; stored?: StoredWrite[]; nowMs?: number } = {}) {
  const first = initSync({ slug: SLUG, page, hostToken: more.hostToken ?? false, stored: more.stored ?? [], nowMs: more.nowMs ?? 0 });
  let state = first.state;
  return {
    first: first.effects,
    get state(): SyncState {
      return state;
    },
    send(event: SyncEvent): SyncEffect[] {
      const next = step(state, event);
      state = next.state;
      return next.effects;
    },
  };
}
type Machine = ReturnType<typeof machine>;

type Of<T extends SyncEffect['type']> = Extract<SyncEffect, { type: T }>;
const pick = <T extends SyncEffect['type']>(effects: SyncEffect[], type: T): Of<T>[] => effects.filter((effect): effect is Of<T> => effect.type === type);
const gets = (effects: SyncEffect[]) => pick(effects, 'get').map((effect) => `${effect.what}${effect.host ? '+host' : ''}`);
const posts = (effects: SyncEffect[]) => pick(effects, 'post').map((effect) => effect.id);
const timerAt = (effects: SyncEffect[]): number | null => pick(effects, 'timer')[0]?.at ?? null;
const said = (effects: SyncEffect[]) => pick(effects, 'say').map((effect) => effect.text);
const saves = (effects: SyncEffect[]) => pick(effects, 'save').map((effect) => effect.what);
function settled(effects: SyncEffect[], id: string): Settled | null {
  return pick(effects, 'settled').find((effect) => effect.id === id)?.result ?? null;
}

const ok = (body: unknown): Outcome => ({ kind: 'ok', body });
const no = (status: number, error: string, more: Partial<ErrorAnswer> = {}): Outcome => ({ kind: 'refused', status, body: { error, ...more } });
const NET: Outcome = { kind: 'net' };
const RESTING: Outcome = { kind: 'resting' };

const answer = (of: 'version' | 'snapshot' | 'write', outcome: Outcome, sentAt: number, at: number, id?: string): SyncEvent => ({ type: 'answer', of, outcome, sentAt, at, id });
const poll = (version: number, status = 'live', minPollMs = POLL) => ok({ version, status, minPollMs, now: '2026-12-12T18:20:00.000Z' });

// ---------- small snapshots ----------

const me = (playerId: string, holdId: string): MeView => ({ playerId, holdId, holds: 1, contested: false, entries: [], seats: [] });

const HOST: HostView = {
  hostId: '1',
  role: 'host',
  door: { code: '2B3C4', key: 'Ab3dEf6hIj9lMn2pQr5tUv', open: true, paused: false, recentJoins: 0 },
  links: [],
  players: [],
  flights: [],
  seats: [],
  flags: [],
  log: [],
  trouble: 0,
};

const match = (table: number, a: string, b: string, more: Partial<Match> = {}): Match => ({ table, a, b, result: null, reportedBy: null, dispute: null, ...more });

function pod(matches: Match[]): PodView {
  return {
    id: '11',
    flightId: '1',
    table: 1,
    cubeId: '1',
    status: 'playing',
    state: { plannedRounds: 3, players: ['1', '2', '3', '4'].map((id, i) => ({ id, seat: i + 1, missed: [], droppedAfter: null })), rounds: [{ number: 1, matches, stale: false, repairs: 0, notes: [] }], finished: false },
    timer: { round: 1, state: 'idle', lengthMs: 3_000_000, remainingMs: 3_000_000, endsAt: null },
    standings: { rows: [], didNotPlay: [] },
  };
}

function snap(version: number, more: Partial<Snapshot> = {}, status: 'live' | 'closed' | 'frozen' = 'live'): Snapshot {
  return {
    draft: { slug: SLUG, title: 'Friday at the Lantern', status, closesAt: '2026-12-13T06:00:00.000Z', closedAt: null, roundMinutes: 50, practice: false, doorOpen: true },
    cubes: [{ id: '1', libraryId: null, name: 'Lantern', owner: '' }],
    players: [
      { id: '1', handle: 'Juniper' },
      { id: '2', handle: 'Okafor' },
      { id: '3', handle: 'Marisol' },
      { id: '4', handle: 'Rook' },
    ],
    flights: [{ id: '1', number: 1, status: 'open', entered: 4, ballots: 0 }],
    pods: [],
    standings: null,
    standingsFinal: false,
    version,
    now: '2026-12-12T18:20:00.000Z',
    minPollMs: POLL,
    me: null,
    host: null,
    ...more,
  };
}

/** A write as the runner queues it. Player writes that need a hold carry hold 90. */
function write(id: string, route: 'player' | 'host', kind: string, body: Record<string, unknown> = {}, more: Partial<QueuedWrite> = {}): QueuedWrite {
  const policy = policyFor(route, kind);
  assert.ok(policy !== null, kind);
  return {
    id,
    route,
    kind,
    body: route === 'host' ? { action: kind, actionId: id, seen: 3, ...body } : { action: kind, actionId: id, ...body },
    label: `${kind} ${id}`,
    policy,
    holdId: route === 'player' && kind !== 'join' && kind !== 'reattach' ? '90' : null,
    fix: null,
    mark: null,
    spareIds: [],
    resends: 0,
    bornAt: 0,
    tries: 0,
    nextAt: 0,
    state: 'queued',
    ask: false,
    ...more,
  };
}

/** A player page that has loaded version 3 as Juniper through hold 90. The clock stands at 1,000. */
function joined(more: Partial<Snapshot> = {}): Machine {
  const m = machine('player');
  m.send({ type: 'start', at: 0 });
  m.send(answer('snapshot', ok(snap(3, { me: me('1', '90'), ...more })), 0, 1_000));
  return m;
}

/** A host console that has loaded version 3 with its host part. The clock stands at 1,000. */
function hosting(more: Partial<Snapshot> = {}): Machine {
  const m = machine('host', { hostToken: true });
  m.send({ type: 'start', at: 0 });
  m.send(answer('snapshot', ok(snap(3, { host: HOST, ...more })), 0, 1_000));
  return m;
}

/** Queues a write at `at` and returns the effects. */
const queue = (m: Machine, w: QueuedWrite, at: number): SyncEffect[] => m.send({ type: 'write', at, write: { ...w, bornAt: at, nextAt: at } });

/** When the first write of the outbox goes again. The one timer may ring sooner, for the poll. */
function retryAt(m: Machine): number {
  const at = pendingOf(m.state)[0]?.retryAt ?? null;
  assert.ok(at !== null, 'the write waits to go again');
  return at;
}

// ---------- toOutcome ----------

test('toOutcome: each status with and without the drafts header', () => {
  const body = { error: 'stale' };
  for (const status of [200, 400, 401, 403, 404, 409, 429, 500, 503]) {
    assert.deepEqual(toOutcome(status, false, body), RESTING, `${status} without the header is resting, never gone`);
  }
  assert.deepEqual(toOutcome(0, false, null), NET);
  assert.deepEqual(toOutcome(0, true, null), NET, 'a failed fetch has no headers to trust');
  assert.deepEqual(toOutcome(200, true, { version: 4 }), ok({ version: 4 }));
  for (const status of [400, 401, 403, 404, 409, 429, 503]) {
    assert.deepEqual(toOutcome(status, true, body), { kind: 'refused', status, body }, String(status));
  }
});

test('toOutcome: a body that did not read', () => {
  assert.deepEqual(toOutcome(200, true, null), NET, 'a 200 with no body is tried again');
  assert.deepEqual(toOutcome(200, true, 'text'), NET);
  assert.deepEqual(toOutcome(404, true, null), no(404, 'gone'));
  assert.deepEqual(toOutcome(503, true, '<html>'), no(503, 'unavailable'));
  assert.deepEqual(toOutcome(409, true, { message: 'no code' }), no(409, 'unavailable'));
});

// ---------- which snapshot to show (section 6.3) ----------

test('shouldAdopt: a higher version, or an equal one from a later request (rule R1)', () => {
  assert.equal(shouldAdopt(null, { version: 1, sentAt: 0 }), true);
  assert.equal(shouldAdopt({ version: 4, sentAt: 100 }, { version: 5, sentAt: 50 }), true, 'higher wins even when sent earlier');
  assert.equal(shouldAdopt({ version: 4, sentAt: 100 }, { version: 4, sentAt: 101 }), true);
  assert.equal(shouldAdopt({ version: 4, sentAt: 100 }, { version: 4, sentAt: 100 }), false);
  assert.equal(shouldAdopt({ version: 4, sentAt: 100 }, { version: 4, sentAt: 99 }), false);
  assert.equal(shouldAdopt({ version: 4, sentAt: 100 }, { version: 3, sentAt: 900 }), false, 'a slow, older answer never replaces a newer one');
});

test('a late poll answer after a newer write never rolls the page back', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 1_500);
  m.send(answer('write', ok(snap(5, { me: me('1', '90') })), 1_500, 2_000, 'w1'));
  assert.equal(m.state.snapshot?.version, 5);
  // A snapshot request that left before the write, and comes back after it, holds version 4.
  m.send(answer('snapshot', ok(snap(4, { me: me('1', '90') })), 1_200, 2_500));
  assert.equal(m.state.snapshot?.version, 5);
  assert.equal(m.state.snapshotSentAt, 1_500);
});

test('equal versions: the later request lands, so an effective close shows', () => {
  const m = joined();
  const closed = snap(3, { me: me('1', '90') }, 'closed');
  m.send(answer('snapshot', ok(closed), 4_000, 4_500));
  assert.equal(m.state.snapshot?.draft.status, 'closed');
  m.send(answer('snapshot', ok(snap(3, { me: me('1', '90') })), 3_000, 5_000));
  assert.equal(m.state.snapshot?.draft.status, 'closed', 'an equal version from an earlier request does not');
});

test('a snapshot of another draft, or a body that is not a snapshot, is never shown', () => {
  const m = machine('player');
  m.send({ type: 'start', at: 0 });
  const other = snap(9);
  m.send(answer('snapshot', ok({ ...other, draft: { ...other.draft, slug: 'ZZZZZZZZZZ' } }), 0, 500));
  assert.equal(m.state.snapshot, null);
  m.send(answer('snapshot', ok({ version: 9 }), 600, 700));
  assert.equal(m.state.snapshot, null);
});

// ---------- polling (section 6.2) ----------

test('rules 1 and 2: load with the snapshot, then poll the version on a chained timer', () => {
  const m = machine('player');
  assert.deepEqual(m.first, []);
  assert.deepEqual(m.send({ type: 'start', at: 0 }), [{ type: 'get', what: 'snapshot', host: false }]);
  const loaded = m.send(answer('snapshot', ok(snap(3)), 0, 1_000));
  assert.equal(m.state.snapshot?.version, 3);
  assert.deepEqual(saves(loaded), ['mine']);
  assert.equal(timerAt(loaded), 1_000 + POLL, 'the wait is the newest minPollMs');
  assert.ok(loaded.some((effect) => effect.type === 'draw'));
  assert.deepEqual(gets(m.send({ type: 'timer', at: 6_000 })), ['version']);
  const same = m.send(answer('version', poll(3), 6_000, 6_500));
  assert.deepEqual(gets(same), [], 'rule 3: the same version and status fetch nothing');
  assert.equal(timerAt(same), 6_500 + POLL);
});

test('the poll wait follows the newest minPollMs, plus jitter under half a second', () => {
  const m = joined();
  m.send({ type: 'timer', at: 6_000 });
  const slower = m.send(answer('version', poll(3, 'live', 20_000), 6_000, 6_250));
  assert.equal(m.state.minPollMs, 20_000);
  const at = timerAt(slower);
  assert.ok(at !== null && at >= 6_250 + 20_000 && at < 6_250 + 20_000 + 500);
});

test('rule 3: fetch when the poll shows a higher version or another status (rule R2)', () => {
  const m = joined();
  m.send({ type: 'timer', at: 6_000 });
  assert.deepEqual(gets(m.send(answer('version', poll(4), 6_000, 6_500))), ['snapshot']);
  m.send(answer('snapshot', ok(snap(4, { me: me('1', '90') })), 6_500, 7_000));
  m.send({ type: 'timer', at: 12_000 });
  // An effective close moves no version.
  assert.deepEqual(gets(m.send(answer('version', poll(4, 'closed'), 12_000, 12_500))), ['snapshot']);
  m.send(answer('snapshot', ok(snap(4, { me: me('1', '90') }, 'closed')), 12_500, 13_000));
  assert.equal(m.state.snapshot?.draft.status, 'closed');
  m.send({ type: 'timer', at: 73_000 });
  assert.deepEqual(gets(m.send(answer('version', poll(4, 'closed', 60_000), 73_000, 73_500))), [], 'the poll decides nothing else');
});

test('rule 4: one request at a time, and a fetch asked for meanwhile goes after it', () => {
  const m = joined();
  assert.deepEqual(gets(m.send({ type: 'timer', at: 6_000 })), ['version']);
  // A write is refused with no snapshot while the poll is out: the snapshot is wanted, and waits its turn.
  queue(m, write('w1', 'player', 'report'), 6_100);
  assert.deepEqual(gets(m.send(answer('write', no(409, 'conflict'), 6_100, 6_200, 'w1'))), []);
  assert.equal(m.state.busy.get, 'version');
  assert.deepEqual(gets(m.send(answer('version', poll(3), 6_000, 6_500))), ['snapshot']);
});

test('rule 5: any drafts answer restarts the poll timer, and no poll goes while a write is in flight', () => {
  const m = joined();
  assert.deepEqual(posts(queue(m, write('w1', 'player', 'report'), 5_500)), ['w1']);
  const skipped = m.send({ type: 'timer', at: 6_000 });
  assert.deepEqual(gets(skipped), [], 'the page never polls to learn the result of a write');
  assert.equal(timerAt(skipped), 7_000);
  const done = m.send(answer('write', ok(snap(4, { me: me('1', '90') })), 5_500, 6_500, 'w1'));
  assert.equal(timerAt(done), 6_500 + POLL, 'the write answer restarted the timer');
  assert.deepEqual(gets(done), []);
});

test('rule 6: hidden stops the timer and drops an open poll; writes still go', () => {
  const m = joined();
  m.send({ type: 'timer', at: 6_000 });
  assert.equal(m.state.busy.get, 'version');
  const hidden = m.send({ type: 'hidden', at: 6_100 });
  assert.equal(m.state.busy.get, null);
  assert.equal(m.state.wakeAt, null);
  assert.equal(timerAt(hidden), null);
  assert.deepEqual(m.send({ type: 'timer', at: 20_000 }), [], 'nothing polls while hidden');
  assert.deepEqual(pick(queue(m, write('w1', 'player', 'report'), 20_500), 'post'), [{ type: 'post', id: 'w1', keepalive: true }]);
  assert.deepEqual(m.send({ type: 'ping', at: 21_000 }), [], 'only the visible page answers a ping');
});

test('rule 7: visible, online and a ping poll at once, at most once every 2 seconds', () => {
  const m = joined();
  m.send({ type: 'hidden', at: 2_000 });
  assert.deepEqual(gets(m.send({ type: 'visible', at: 30_000 })), ['version']);
  m.send(answer('version', poll(3), 30_000, 30_200));
  const soon = m.send({ type: 'online', at: 30_500 });
  assert.deepEqual(gets(soon), []);
  assert.equal(timerAt(soon), 32_000, 'the next poll waits out the 2 seconds');
  assert.deepEqual(gets(m.send({ type: 'timer', at: 32_000 })), ['version']);
  m.send(answer('version', poll(3), 32_000, 32_200));
  assert.deepEqual(gets(m.send({ type: 'ping', at: 34_500 })), ['version'], 'rule 12: another tab wrote');
});

test('rule 8: closed polls every 60 seconds; frozen takes one last snapshot and stops for good', () => {
  const m = joined();
  m.send({ type: 'timer', at: 6_000 });
  m.send(answer('version', poll(3, 'closed'), 6_000, 6_500));
  const closed = m.send(answer('snapshot', ok(snap(3, { me: me('1', '90') }, 'closed')), 6_500, 7_000));
  assert.equal(timerAt(closed), 7_000 + TIMING.restMs);
  m.send({ type: 'timer', at: 67_000 });
  assert.deepEqual(gets(m.send(answer('version', poll(3, 'frozen', 60_000), 67_000, 67_500))), ['snapshot'], 'one last snapshot');
  const frozen = m.send(answer('snapshot', ok(snap(3, {}, 'frozen')), 67_500, 68_000));
  assert.equal(m.state.stopped, true);
  assert.equal(m.state.snapshot?.draft.status, 'frozen');
  assert.equal(timerAt(frozen), null);
  assert.ok(frozen.some((effect) => effect.type === 'forget-token'), 'a host token is forgotten at freeze');
  assert.deepEqual(said(frozen), [], 'nothing is said about the hold at freeze');
  assert.deepEqual(gets(m.send({ type: 'visible', at: 90_000 })), []);
  assert.deepEqual(m.send({ type: 'timer', at: 200_000 }), []);
  const late = queue(m, write('w9', 'player', 'report'), 200_500);
  assert.equal(settled(late, 'w9')?.ok, false);
  assert.deepEqual(posts(late), []);
});

test('rule 9: a drafts 404 on the poll means gone: stop, forget the list entry and the host token', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'ballot', { flightId: '1' }), 5_000);
  m.send({ type: 'timer', at: 6_000 });
  const fx = m.send(answer('version', no(404, 'gone'), 6_000, 6_500));
  assert.equal(m.state.trouble, 'gone');
  assert.equal(m.state.stopped, true);
  assert.ok(fx.some((effect) => effect.type === 'forget-token'));
  assert.ok(saves(fx).includes('mine'));
  assert.equal(timerAt(fx), null);
  const dropped = settled(fx, 'w1');
  assert.ok(dropped !== null && !dropped.ok && dropped.error === 'gone');
  assert.deepEqual(m.state.outbox, []);
});

test('rule 4 of R: a 404 without the drafts header never means gone', () => {
  const m = joined();
  m.send({ type: 'timer', at: 6_000 });
  const fx = m.send(answer('version', toOutcome(404, false, null), 6_000, 6_500));
  assert.equal(m.state.trouble, null);
  assert.equal(m.state.stopped, false);
  assert.equal(m.state.conn, 'resting');
  assert.equal(timerAt(fx), 6_500 + TIMING.restMs, 'rule 10: in the resting state poll every 60 seconds');
  assert.ok(!fx.some((effect) => effect.type === 'forget-token'));
});

test('rule 10: three misses show Reconnecting, on one back-off list of 5, 10, 20, 30 seconds', () => {
  const m = joined();
  let at = 6_000;
  const waits: number[] = [];
  const conns: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    assert.deepEqual(gets(m.send({ type: 'timer', at })), ['version']);
    const fx = m.send(answer('version', NET, at, at + 500));
    const next = timerAt(fx);
    assert.ok(next !== null);
    waits.push(next - (at + 500));
    conns.push(m.state.conn);
    at = next;
  }
  assert.deepEqual(waits, [5_000, 10_000, 20_000, 30_000, 30_000, 30_000]);
  assert.deepEqual(waits.slice(0, 4), [...TIMING.pollBackoffMs]);
  assert.deepEqual(conns, ['ok', 'ok', 'reconnecting', 'reconnecting', 'reconnecting', 'reconnecting']);
  assert.equal(m.state.snapshot?.version, 3, 'the last snapshot stays on screen');
  m.send({ type: 'timer', at });
  m.send(answer('version', poll(3), at, at + 500));
  assert.equal(m.state.conn, 'ok');
  assert.equal(m.state.misses, 0);
  assert.equal(m.state.lastGoodAt, at + 500);
});

test('rule 11: the host Door tab fetches the snapshot every 60 seconds, and only there', () => {
  const m = hosting();
  const on = m.send({ type: 'door-watch', on: true, at: 2_000 });
  assert.equal(timerAt(on), 6_000, 'the poll still comes first');
  m.send({ type: 'timer', at: 6_000 });
  m.send(answer('version', poll(3), 6_000, 6_500));
  assert.equal(m.state.doorAt, TIMING.doorRefreshMs, '60 seconds after the snapshot on screen was asked for');
  let at = 11_500;
  while (at < 60_000) {
    assert.deepEqual(gets(m.send({ type: 'timer', at })), ['version']);
    m.send(answer('version', poll(3), at, at + 500));
    at += 500 + POLL;
  }
  assert.deepEqual(gets(m.send({ type: 'timer', at: 60_000 })), ['snapshot+host']);
  // The same version from a later request lands (rule R1), so the door facts on screen are fresh.
  const fresh = snap(3, { host: { ...HOST, door: { ...HOST.door, recentJoins: 7 } } });
  m.send(answer('snapshot', ok(fresh), 60_000, 60_500));
  assert.equal(m.state.snapshot?.host?.door.recentJoins, 7);
  assert.equal(m.state.doorAt, 60_500 + TIMING.doorRefreshMs);
  m.send({ type: 'door-watch', on: false, at: 61_000 });
  assert.equal(m.state.doorAt, null);

  const player = joined();
  player.send({ type: 'door-watch', on: true, at: 2_000 });
  assert.deepEqual(gets(player.send({ type: 'timer', at: 62_000 })), ['version'], 'a player page has no Door tab');
});

test('rule 12: each adopted write pings the other tabs of this browser', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  const fx = m.send(answer('write', ok(snap(4, { me: me('1', '90') })), 2_000, 2_500, 'w1'));
  assert.equal(pick(fx, 'ping').length, 1);
  assert.equal(pick(m.send(answer('snapshot', ok(snap(5, { me: me('1', '90') })), 3_000, 3_500)), 'ping').length, 0, 'a read pings nobody');
});

// ---------- the host header (section 6.1) ----------

test('the header rule: only the host page and the screen send it, only on the snapshot, never on the poll', () => {
  const player = machine('player', { hostToken: true });
  assert.equal(player.state.hostPart, 'none', 'a host token in this browser changes nothing on the player page');
  assert.deepEqual(gets(player.send({ type: 'start', at: 0 })), ['snapshot']);

  const host = machine('host', { hostToken: true });
  assert.deepEqual(gets(host.send({ type: 'start', at: 0 })), ['snapshot+host']);
  host.send(answer('snapshot', ok(snap(3, { host: HOST })), 0, 1_000));
  assert.deepEqual(gets(host.send({ type: 'timer', at: 6_000 })), ['version'], 'never on the poll');

  const stranger = machine('host', { hostToken: false });
  assert.deepEqual(gets(stranger.send({ type: 'start', at: 0 })), ['snapshot'], 'no token stored for this slug, no header');
});

test('the screen exception: it sends the header on its snapshot and keeps only the door', () => {
  const screen = machine('screen', { hostToken: true });
  assert.deepEqual(gets(screen.send({ type: 'start', at: 0 })), ['snapshot+host']);
  const full: HostView = { ...HOST, trouble: 4, flags: [], seats: [{ flightId: '1', podId: '11', playerId: '1', rank: 1, avoided: false, carry: 0, reason: null }] };
  screen.send(answer('snapshot', ok(snap(3, { host: full })), 0, 1_000));
  const kept = screen.state.snapshot?.host;
  assert.deepEqual(kept?.door, HOST.door);
  assert.deepEqual([kept?.seats, kept?.players, kept?.flights, kept?.log, kept?.links, kept?.trouble], [[], [], [], [], [], 0], 'the rest never reaches state');
  assert.deepEqual(gets(screen.send({ type: 'timer', at: 6_000 })), ['version']);
});

test('the screen never keeps the viewer part: a player cookie in the same browser leaves no ranking in its state', () => {
  const player = machine('player', { hostToken: false });
  player.send({ type: 'start', at: 0 });
  const mine = { playerId: '2', POISON: 'ranking-and-avoid-marks' } as unknown as Snapshot['me'];
  player.send(answer('snapshot', ok(snap(3, { me: mine })), 0, 1_000));
  assert.ok(player.state.snapshot?.me !== null, 'the player page keeps it');
  for (const hostToken of [false, true]) {
    const screen = machine('screen', { hostToken });
    screen.send({ type: 'start', at: 0 });
    screen.send(answer('snapshot', ok(snap(3, { me: mine, host: hostToken ? HOST : null })), 0, 1_000));
    assert.equal(screen.state.snapshot?.version, 3);
    assert.equal(screen.state.snapshot?.me, null, 'public data and the door only');
    assert.ok(!JSON.stringify(screen.state.snapshot).includes('ranking-and-avoid-marks'));
    assert.deepEqual(screen.state.snapshot?.host?.door ?? null, hostToken ? HOST.door : null);
  }
});

test('a player page drops a host part before it reaches state', () => {
  const m = machine('player');
  m.send({ type: 'start', at: 0 });
  m.send(answer('snapshot', ok(snap(3, { host: HOST })), 0, 1_000));
  assert.equal(m.state.snapshot?.version, 3);
  assert.equal(m.state.snapshot?.host, null);
});

test('the host-part rule: an answer with no host part never replaces the host snapshot', () => {
  const m = hosting();
  const fx = m.send(answer('snapshot', ok(snap(4)), 2_000, 2_500));
  assert.equal(m.state.snapshot?.version, 3, 'the host snapshot stays');
  assert.equal(m.state.hostPart, 'behind', 'host controls are held');
  assert.deepEqual(gets(fx), ['snapshot+host'], 'and the page fetches with the header');
  m.send(answer('snapshot', ok(snap(4, { host: HOST })), 2_500, 3_000));
  assert.equal(m.state.snapshot?.version, 4);
  assert.equal(m.state.hostPart, 'live');
});

test('after 401 host the page fetches again with no header and shows the public part', () => {
  const m = hosting();
  m.send({ type: 'door-watch', on: true, at: 1_500 });
  m.send({ type: 'timer', at: 60_000 });
  const fx = m.send(answer('snapshot', no(401, 'host'), 60_000, 60_500));
  assert.equal(m.state.hostPart, 'dead');
  assert.equal(m.state.snapshot?.host, null, 'the old host part is not shown as if it were live');
  assert.deepEqual(gets(fx), ['snapshot']);
  assert.ok(!fx.some((effect) => effect.type === 'forget-token'), 'the token is offered for forgetting, not dropped');
  m.send(answer('snapshot', ok(snap(4)), 60_500, 61_000));
  assert.equal(m.state.snapshot?.version, 4);
  assert.equal(m.state.hostPart, 'dead');
});

test('forget this host link: the token, the host outbox and the host part go', () => {
  const m = hosting();
  queue(m, write('h1', 'host', 'set-result', {}, { state: 'held' }), 1_500);
  m.send(answer('write', NET, 1_500, 2_000, 'h1'));
  const fx = m.send({ type: 'forget-host', at: 3_000 });
  assert.ok(fx.some((effect) => effect.type === 'forget-token'));
  assert.ok(saves(fx).includes('outbox'));
  assert.equal(settled(fx, 'h1')?.ok, false);
  assert.deepEqual(m.state.outbox, []);
  assert.equal(m.state.hostPart, 'none');
  assert.equal(m.state.snapshot?.host, null);
  assert.deepEqual(gets(fx), ['snapshot']);
});

// ---------- the player outbox (section 6.4) ----------

test('the outbox order: player writes go one at a time, in order', () => {
  const m = joined();
  assert.deepEqual(posts(queue(m, write('w1', 'player', 'report'), 2_000)), ['w1']);
  assert.deepEqual(posts(queue(m, write('w2', 'player', 'report'), 2_100)), [], 'the second waits for the first');
  assert.deepEqual(pendingOf(m.state).map((p) => [p.id, p.state]), [['w1', 'sending'], ['w2', 'queued']]);
  const fx = m.send(answer('write', ok(snap(4, { me: me('1', '90') })), 2_000, 2_500, 'w1'));
  assert.deepEqual(posts(fx), ['w2']);
  assert.equal(settled(fx, 'w1')?.ok, true);
  assert.deepEqual(pick(fx, 'post'), [{ type: 'post', id: 'w2', keepalive: false }]);
});

test('a write that fails keeps its place: the next one waits behind it', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  queue(m, write('w2', 'player', 'report'), 2_100);
  const fx = m.send(answer('write', NET, 2_000, 2_500, 'w1'));
  assert.deepEqual(posts(fx), []);
  assert.deepEqual(pendingOf(m.state).map((p) => p.state), ['waiting', 'queued']);
  assert.deepEqual(posts(m.send({ type: 'timer', at: retryAt(m) })), ['w1'], 'the same write goes again first');
});

test('the ranking delay is the write nextAt, and a newer ranking replaces an unsent one', () => {
  const m = joined();
  const first = queue(m, write('b1', 'player', 'ballot', { flightId: '1', ranking: ['1'] }), 2_000);
  assert.deepEqual(posts(first), []);
  assert.equal(m.state.outbox[0].nextAt, 2_000 + TIMING.ballotDelayMs);
  assert.equal(timerAt(first), 2_000 + TIMING.ballotDelayMs);
  assert.deepEqual(saves(first), ['outbox'], 'a ranking is kept in lasting storage');

  const second = queue(m, write('b2', 'player', 'ballot', { flightId: '1', ranking: ['2', '1'] }), 2_600);
  const replaced = settled(second, 'b1');
  assert.ok(replaced !== null && !replaced.ok && replaced.error === 'discarded');
  assert.deepEqual(m.state.outbox.map((w) => w.id), ['b2']);
  assert.equal(timerAt(second), 2_600 + TIMING.ballotDelayMs, 'the delay starts over at the last tap');
  assert.deepEqual(posts(m.send({ type: 'timer', at: 3_200 })), [], 'not yet');
  assert.deepEqual(posts(m.send({ type: 'timer', at: 3_800 })), ['b2']);

  // A ranking in flight is not replaced; the newer one waits behind it.
  queue(m, write('b3', 'player', 'ballot', { flightId: '1', ranking: ['1', '2'] }), 4_000);
  assert.deepEqual(m.state.outbox.map((w) => [w.id, w.state]), [['b2', 'sending'], ['b3', 'queued']]);
  assert.deepEqual(posts(m.send(answer('write', ok(snap(4, { me: me('1', '90') })), 3_800, 4_300, 'b2'))), [], 'b3 still waits out its delay');
  assert.deepEqual(posts(m.send({ type: 'timer', at: 5_200 })), ['b3']);
});

test('when the page is hidden, anything unsent goes out with keepalive', () => {
  const m = joined();
  queue(m, write('b1', 'player', 'ballot', { flightId: '1', ranking: ['1'] }), 2_000);
  assert.deepEqual(pick(m.send({ type: 'hidden', at: 2_300 }), 'post'), [{ type: 'post', id: 'b1', keepalive: true }], 'the delay is cut short');
});

test('a write is dropped, and the person is told, when the hold changes', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  m.send(answer('write', NET, 2_000, 2_500, 'w1'));
  queue(m, write('w2', 'player', 'ballot', { flightId: '1' }), 2_600);
  // Another tab of this browser re-attached as Okafor: the cookie now holds 91.
  const fx = m.send(answer('snapshot', ok(snap(4, { me: me('2', '91') })), 2_700, 3_000));
  for (const id of ['w1', 'w2']) {
    const result = settled(fx, id);
    assert.ok(result !== null && !result.ok && result.error === 'not-you', id);
  }
  assert.deepEqual(m.state.outbox, []);
  assert.equal(said(fx).filter((text) => text.startsWith('Not sent:')).length, 2);
  assert.deepEqual(saves(fx).sort(), ['mine', 'outbox']);
  assert.deepEqual(posts(fx), [], 'a ranking or a result is never sent as someone else');
});

test('every player write is dropped when me turns null, with the removed line', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  m.send(answer('write', NET, 2_000, 2_500, 'w1'));
  const fx = m.send(answer('snapshot', ok(snap(4)), 2_700, 3_000));
  const result = settled(fx, 'w1');
  assert.ok(result !== null && !result.ok && result.error === 'not-you');
  assert.deepEqual(m.state.outbox, []);
  assert.ok(said(fx).includes('A host took this phone off Juniper. Ask a host, or pick your name again.'));
  const again = m.send(answer('snapshot', ok(snap(5)), 3_500, 4_000));
  assert.deepEqual(said(again), [], 'said once');
});

test('a player taken out of the draft gets the other removed line', () => {
  const m = joined();
  const gone = snap(4);
  const fx = m.send(answer('snapshot', ok({ ...gone, players: gone.players.slice(1) }), 2_700, 3_000));
  assert.deepEqual(said(fx), ['A host took Juniper out of the draft.']);
});

for (const kind of ['release', 'leave'] as const) {
  test(`the player outbox is cleared when ${kind} settles, and nothing is said about a host`, () => {
    const m = joined();
    queue(m, write('w1', 'player', 'report'), 2_000);
    m.send(answer('write', NET, 2_000, 2_500, 'w1'));
    queue(m, write('w2', 'player', kind), 2_600);
    // The failed report holds its place, so let it fail again and then send the release.
    const at = retryAt(m);
    m.send({ type: 'timer', at });
    m.send(answer('write', no(409, 'conflict', { snapshot: snap(3, { me: me('1', '90') }) }), at, at + 100, 'w1'));
    assert.equal(m.state.busy.write, 'w2');
    queue(m, write('w3', 'player', 'ballot', { flightId: '1' }), at + 150);
    const fx = m.send(answer('write', ok(snap(4)), at + 100, at + 400, 'w2'));
    assert.equal(settled(fx, 'w2')?.ok, true);
    const dropped = settled(fx, 'w3');
    assert.ok(dropped !== null && !dropped.ok && dropped.error === 'not-you');
    assert.deepEqual(m.state.outbox, []);
    assert.deepEqual(said(fx), [], 'this phone let go by itself');
    assert.deepEqual(posts(fx), []);
  });
}

test('the player outbox is cleared when a re-attach with switch settles', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'ballot', { flightId: '1' }), 2_000);
  const sent = queue(m, write('r1', 'player', 'reattach', { playerId: '2', switch: true }), 2_100);
  assert.deepEqual(posts(sent), ['r1'], 'the re-attach goes first, ahead of the ranking still in its delay');
  const fx = m.send(answer('write', ok(snap(4, { me: me('2', '91') })), 2_100, 2_500, 'r1'));
  assert.equal(settled(fx, 'r1')?.ok, true);
  const dropped = settled(fx, 'w1');
  assert.ok(dropped !== null && !dropped.ok && dropped.error === 'not-you');
  assert.deepEqual(said(fx), [], 'the person chose to switch');
  assert.deepEqual(posts(m.send({ type: 'timer', at: 9_000 })), []);
});

test('while a join or re-attach is pending no outbox write is sent', () => {
  const stored: StoredWrite[] = [
    { id: 'old1', route: 'player', kind: 'report', body: { action: 'report', actionId: 'old1' }, label: 'Juniper 2, Okafor 1', bornAt: 9_000, holdId: '90' },
    { id: 'j1', route: 'player', kind: 'join', body: { action: 'join', actionId: 'j1' }, label: 'Join as Juniper', bornAt: 9_500, holdId: null },
  ];
  const m = machine('player', { stored, nowMs: 10_000 });
  assert.deepEqual(m.state.outbox.map((w) => w.id), ['j1', 'old1'], 'the join is first');
  const start = m.send({ type: 'start', at: 10_000 });
  assert.deepEqual(posts(start), ['j1'], 'a join needs no snapshot and no hold');
  m.send(answer('snapshot', ok(snap(3, { me: me('1', '90') })), 10_000, 10_400));
  assert.equal(m.state.busy.write, 'j1');
  const fail = m.send(answer('write', NET, 10_000, 10_500, 'j1'));
  assert.deepEqual(posts(fail), [], 'the stored result does not slip past the waiting join');
  assert.deepEqual(posts(m.send({ type: 'timer', at: retryAt(m) })), ['j1']);
  const done = m.send(answer('write', ok({ ...snap(4, { me: me('1', '90') }), repeated: true }), 12_000, 12_400, 'j1'));
  assert.deepEqual(saves(done).sort(), ['mine', 'pending'], 'the tab tier is cleared the moment a drafts answer settles it');
  assert.equal(tabOf(m.state), null);
  assert.deepEqual(posts(done), ['old1'], 'the hold is the same, so the stored result goes now');
});

test('a stored player write waits for the first snapshot, so the hold is checked before it is sent', () => {
  const stored: StoredWrite[] = [{ id: 'old1', route: 'player', kind: 'report', body: { action: 'report', actionId: 'old1' }, label: 'Juniper 2, Okafor 1', bornAt: 9_000, holdId: '90' }];
  const m = machine('player', { stored, nowMs: 10_000 });
  assert.deepEqual(posts(m.send({ type: 'start', at: 10_000 })), []);
  const fx = m.send(answer('snapshot', ok(snap(3, { me: me('2', '91') })), 10_000, 10_500));
  assert.deepEqual(posts(fx), [], 'this browser holds someone else now');
  assert.deepEqual(m.state.outbox, []);
  assert.ok(said(fx).some((text) => text.includes('Juniper 2, Okafor 1')));
});

// ---------- restored writes and their windows ----------

const storedReport = (bornAt: number, kind = 'report'): StoredWrite => ({ id: 'old1', route: 'player', kind, body: { action: kind, actionId: 'old1' }, label: 'Juniper 2, Okafor 1', bornAt, holdId: '90' });

test('a stored result under 10 minutes old goes again by itself with the same id', () => {
  const m = machine('player', { stored: [storedReport(100_000)], nowMs: 100_000 + TIMING.tryForMs.result - 1 });
  assert.deepEqual(pendingOf(m.state).map((p) => [p.id, p.state, p.ask]), [['old1', 'queued', false]]);
  const at = 100_000 + TIMING.tryForMs.result;
  m.send({ type: 'start', at });
  assert.deepEqual(posts(m.send(answer('snapshot', ok(snap(3, { me: me('1', '90') })), at, at + 500))), ['old1']);
  assert.equal(m.state.outbox[0].body.actionId, 'old1');
});

test('a stored result past its window is held and asks: Send now or Discard', () => {
  const now = 100_000 + TIMING.tryForMs.result;
  const m = machine('player', { stored: [storedReport(100_000)], nowMs: now });
  assert.deepEqual(pendingOf(m.state).map((p) => [p.state, p.ask, p.label]), [['held', true, 'Juniper 2, Okafor 1']]);
  m.send({ type: 'start', at: now });
  assert.deepEqual(posts(m.send(answer('snapshot', ok(snap(3, { me: me('1', '90') })), now, now + 500))), [], 'never by itself');
  const sent = m.send({ type: 'send-now', id: 'old1', at: now + 1_000 });
  assert.deepEqual(posts(sent), ['old1']);
  assert.equal(m.state.outbox[0].body.actionId, 'old1', 'the same id and the same bytes');
});

test('a held write can be discarded', () => {
  const now = 100_000 + TIMING.tryForMs.result;
  const m = machine('player', { stored: [storedReport(100_000)], nowMs: now });
  const fx = m.send({ type: 'discard', id: 'old1', at: now + 10 });
  const result = settled(fx, 'old1');
  assert.ok(result !== null && !result.ok && result.error === 'discarded');
  assert.deepEqual(m.state.outbox, []);
  assert.deepEqual(saves(fx), ['outbox']);
});

test('the mirrored drop always asks first after a reload, whatever its age', () => {
  const m = machine('player', { stored: [storedReport(99_900, 'drop')], nowMs: 100_000 });
  assert.deepEqual(pendingOf(m.state).map((p) => [p.kind, p.state, p.ask]), [['drop', 'held', true]]);
  m.send({ type: 'start', at: 100_000 });
  assert.deepEqual(posts(m.send(answer('snapshot', ok(snap(3, { me: me('1', '90') })), 100_000, 100_500))), []);
});

test('a stored join past 2 minutes is dropped and its token cleared; a young one goes again', () => {
  const join = (bornAt: number): StoredWrite => ({ id: 'j1', route: 'player', kind: 'join', body: { action: 'join', actionId: 'j1', deviceToken: 'kept-in-the-tab-only' }, label: 'Join', bornAt, holdId: null });
  const old = machine('player', { stored: [join(0)], nowMs: TIMING.tryForMs.join });
  assert.deepEqual(old.state.outbox, []);
  assert.deepEqual(old.first, [{ type: 'save', what: 'pending' }]);
  const young = machine('player', { stored: [join(0)], nowMs: TIMING.tryForMs.join - 1 });
  assert.deepEqual(young.state.outbox.map((w) => [w.id, w.state]), [['j1', 'queued']]);
  assert.deepEqual(young.first, []);
});

test('stored writes of the other page, of create, and of unknown kinds are left alone', () => {
  const stored: StoredWrite[] = [
    { id: 'h1', route: 'host', kind: 'set-result', body: {}, label: '', bornAt: 0, holdId: null },
    { id: 'c1', route: 'create', kind: 'create', body: {}, label: '', bornAt: 0, holdId: null },
    { id: 'x1', route: 'player', kind: 'not-a-kind', body: {}, label: '', bornAt: 0, holdId: '90' },
  ];
  assert.deepEqual(machine('player', { stored, nowMs: 10 }).state.outbox, []);
  assert.deepEqual(machine('host', { stored, nowMs: 10, hostToken: true }).state.outbox.map((w) => w.id), ['h1']);
  assert.deepEqual(machine('screen', { stored, nowMs: 10 }).state.outbox, []);
});

test('a player write that names no hold is never restored and never sent', () => {
  const stored: StoredWrite[] = [{ id: 'old1', route: 'player', kind: 'report', body: { action: 'report', actionId: 'old1' }, label: 'Juniper 2, Okafor 1', bornAt: 9_000, holdId: null }];
  assert.deepEqual(machine('player', { stored, nowMs: 10_000 }).state.outbox, [], 'it could go out as whoever the cookie holds now');
  // Queued with no hold before the first snapshot: it waits, then goes when the snapshot comes, whoever `me` is.
  const m = machine('player');
  m.send({ type: 'start', at: 0 });
  assert.deepEqual(posts(queue(m, write('w1', 'player', 'ballot', { flightId: '1' }, { holdId: null }), 100)), []);
  const fx = m.send(answer('snapshot', ok(snap(3, { me: me('1', '90') })), 0, 5_000));
  assert.deepEqual(posts(fx), []);
  const dropped = settled(fx, 'w1');
  assert.ok(dropped !== null && !dropped.ok && dropped.error === 'not-you');
  assert.deepEqual(m.state.outbox, []);
});

test('drafts that were not set up and now answer let writes go again', () => {
  const m = machine('player');
  m.send({ type: 'start', at: 0 });
  m.send(answer('snapshot', no(503, 'not-set-up'), 0, 500));
  assert.equal(m.state.trouble, 'not-set-up');
  m.send({ type: 'timer', at: 500 + TIMING.restMs });
  m.send(answer('snapshot', ok(snap(3, { me: me('1', '90') })), 500 + TIMING.restMs, 61_000));
  assert.equal(m.state.trouble, null);
  assert.deepEqual(posts(queue(m, write('w1', 'player', 'report'), 62_000)), ['w1']);
});

test('a poll that came due with a write does not go the moment the write is answered', () => {
  const m = joined();
  // The ranking delay and the poll ring on the same timer tick: the write goes, and the poll waits behind it.
  queue(m, write('b1', 'player', 'ballot', { flightId: '1' }), 6_000 - TIMING.ballotDelayMs);
  const tick = m.send({ type: 'timer', at: 6_000 });
  assert.deepEqual(posts(tick), ['b1']);
  assert.deepEqual(gets(tick), []);
  const done = m.send(answer('write', ok(snap(4, { me: me('1', '90') })), 6_000, 6_500, 'b1'));
  assert.deepEqual(gets(done), [], 'the write answer restarted the poll timer');
  assert.equal(timerAt(done), 6_500 + POLL);
  assert.deepEqual(gets(m.send({ type: 'timer', at: 6_500 + POLL })), ['version'], 'and the chain goes on');
});

// ---------- retries (section 6.4) ----------

test('a write that does not get through backs off 1, 2, 4, 8, 15, then 30 seconds, and says so once', () => {
  const m = joined();
  let at = 2_000;
  let fx = queue(m, write('w1', 'player', 'report'), at);
  const waits: number[] = [];
  const lines: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    assert.deepEqual(posts(fx), ['w1']);
    fx = m.send(answer('write', i % 2 === 0 ? NET : no(503, 'unavailable'), at, at + 100, 'w1'));
    lines.push(...said(fx));
    const next = retryAt(m);
    const ring = timerAt(fx);
    assert.ok(ring !== null && ring <= next, 'the timer rings in time for the resend');
    waits.push(next - (at + 100));
    at = next;
    fx = m.send({ type: 'timer', at });
  }
  const steps = [...TIMING.backoffMs, 30_000];
  waits.forEach((wait, i) => assert.ok(wait >= steps[i] && wait < steps[i] + 500, `try ${i + 1} waited ${wait}`));
  assert.deepEqual(lines, ['Not sent yet. Keep this page open.']);
  assert.equal(m.state.outbox[0].body.actionId, 'w1', 'the same id on every resend (rule R3)');
});

test('while the site rests, a write waits 60 seconds', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  const fx = m.send(answer('write', RESTING, 2_000, 2_100, 'w1'));
  assert.equal(m.state.conn, 'resting');
  assert.equal(retryAt(m), 2_100 + TIMING.restMs);
  assert.equal(settled(fx, 'w1'), null, 'an answer without the drafts header never settles a write (rule R4)');
});

test('online and visible send a waiting write at once', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  m.send(answer('write', RESTING, 2_000, 2_100, 'w1'));
  assert.deepEqual(posts(m.send({ type: 'online', at: 2_500 })), ['w1']);
});

test('a result tries for 10 minutes, then is held with Send now and Discard', () => {
  const m = joined();
  let at = 2_000;
  let fx = queue(m, write('w1', 'player', 'report'), at);
  let held: Settled | null = null;
  while (held === null) {
    assert.deepEqual(posts(fx), ['w1']);
    fx = m.send(answer('write', NET, at, at + 12_000, 'w1'));
    held = settled(fx, 'w1');
    if (held !== null) break;
    at = retryAt(m);
    fx = m.send({ type: 'timer', at });
  }
  assert.ok(at + 12_000 - 2_000 >= TIMING.tryForMs.result);
  assert.ok(!held.ok && held.error === 'held');
  assert.deepEqual(pendingOf(m.state).map((p) => [p.state, p.ask]), [['held', true]]);
  assert.ok(said(fx).some((text) => text.startsWith('Not sent: report w1')));
  assert.deepEqual(posts(m.send({ type: 'timer', at: at + 100_000 })), [], 'a held write never goes by itself');
  assert.deepEqual(posts(m.send({ type: 'send-now', id: 'w1', at: at + 200_000 })), ['w1']);
});

test('a join tries for 2 minutes, then is dropped with "Not sent. Try again."', () => {
  const m = machine('player');
  m.send({ type: 'start', at: 0 });
  m.send(answer('snapshot', ok(snap(3)), 0, 1_000));
  let at = 2_000;
  let fx = queue(m, write('j1', 'player', 'join'), at);
  assert.deepEqual(saves(fx), ['pending'], 'a join is kept in the tab tier');
  let done: Settled | null = null;
  while (done === null) {
    fx = m.send(answer('write', NET, at, at + 12_000, 'j1'));
    done = settled(fx, 'j1');
    if (done !== null) break;
    at = retryAt(m);
    fx = m.send({ type: 'timer', at });
  }
  assert.ok(at + 12_000 - 2_000 >= TIMING.tryForMs.join && at - 2_000 < TIMING.tryForMs.join + TIMING.backoffMs[5] + 500);
  assert.deepEqual(done, { ok: false, status: 0, error: 'discarded', message: 'Not sent. Try again.' });
  assert.deepEqual(m.state.outbox, []);
  assert.ok(saves(fx).includes('pending'));
});

test('a host start-round tries for 20 seconds, then is held: a late clock is worse than a question', () => {
  const m = hosting();
  let fx = queue(m, write('h1', 'host', 'start-round', { podId: '11', round: 2 }), 2_000);
  assert.deepEqual(posts(fx), ['h1']);
  fx = m.send(answer('write', NET, 2_000, 14_000, 'h1'));
  assert.equal(settled(fx, 'h1'), null);
  const at = retryAt(m);
  assert.deepEqual(posts(m.send({ type: 'timer', at })), ['h1']);
  fx = m.send(answer('write', NET, at, at + 12_000, 'h1'));
  const held = settled(fx, 'h1');
  assert.ok(held !== null && !held.ok && held.error === 'held');
  assert.deepEqual(pendingOf(m.state).map((p) => [p.state, p.ask]), [['held', true]]);
  assert.deepEqual(saves(fx), [], 'a host write other than set-result is never stored');
});

test('a co-host link and a delete are dropped when their tries run out, never held: Send now could not bring the token back, and a delete needs a fresh confirm', () => {
  for (const kind of ['cohost', 'delete']) {
    const m = hosting();
    let fx = queue(m, write('h1', 'host', kind), 2_000);
    assert.deepEqual(posts(fx), ['h1']);
    let done: Settled | null = null;
    let at = 2_000;
    for (let i = 0; i < 40 && done === null; i += 1) {
      fx = m.send(answer('write', NET, at, at + 12_000, 'h1'));
      done = settled(fx, 'h1');
      if (done !== null) break;
      at = retryAt(m);
      assert.deepEqual(posts(m.send({ type: 'timer', at })), ['h1'], kind);
    }
    assert.deepEqual(done, { ok: false, status: 0, error: 'discarded', message: 'Not sent. Try again.' }, kind);
    assert.deepEqual(m.state.outbox, [], kind);
    assert.deepEqual(pendingOf(m.state), [], `${kind}: nothing is left to send later`);
    assert.deepEqual(posts(m.send({ type: 'send-now', id: 'h1', at: at + 60_000 })), [], kind);
  }
});

// ---------- what each answer does (section 6.5) ----------

test('200: adopt the snapshot and settle; repeated is success; an unchanged version is quiet', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  const body = { ...snap(3, { me: me('1', '90') }), repeated: true as const, notices: [{ kind: 'same-report' as const }] };
  const fx = m.send(answer('write', ok(body), 2_000, 2_500, 'w1'));
  const result = settled(fx, 'w1');
  assert.ok(result !== null && result.ok);
  assert.equal(result.answer.repeated, true);
  assert.deepEqual(result.answer.notices, [{ kind: 'same-report' }]);
  assert.deepEqual(said(fx), []);
  assert.deepEqual(m.state.outbox, []);
  assert.ok(!('repeated' in (m.state.snapshot ?? {})), 'the write answer fields are not part of the snapshot on screen');
  assert.deepEqual(saves(fx).sort(), ['mine', 'outbox']);
});

test('409 with a snapshot: adopt it first, settle as refused, never send the id again', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  const fx = m.send(answer('write', no(409, 'closed', { snapshot: snap(6, { me: me('1', '90') }, 'closed') }), 2_000, 2_500, 'w1'));
  assert.equal(m.state.snapshot?.version, 6);
  assert.equal(m.state.snapshot?.draft.status, 'closed');
  const result = settled(fx, 'w1');
  assert.ok(result !== null && !result.ok && result.status === 409 && result.error === 'closed');
  assert.ok(typeof result.message === 'string' && result.message !== '');
  assert.deepEqual(m.state.outbox, []);
  assert.deepEqual(gets(fx), [], 'the snapshot came with the answer');
  assert.deepEqual(posts(m.send({ type: 'timer', at: 90_000 })), []);
});

test('409 with no snapshot: settle as refused, never resend, and GET the snapshot once', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  const fx = m.send(answer('write', no(409, 'conflict'), 2_000, 2_500, 'w1'));
  const result = settled(fx, 'w1');
  assert.ok(result !== null && !result.ok && result.error === 'conflict');
  assert.deepEqual(gets(fx), ['snapshot']);
  assert.deepEqual(m.state.outbox, []);
  const after = m.send(answer('snapshot', ok(snap(3, { me: me('1', '90') })), 2_500, 3_000));
  assert.deepEqual(gets(after), [], 'once');
});

test('a refusal carries its engine source to the page', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  const fx = m.send(answer('write', no(409, 'bad-score', { from: 'pod', snapshot: snap(3, { me: me('1', '90') }) }), 2_000, 2_500, 'w1'));
  const result = settled(fx, 'w1');
  assert.ok(result !== null && !result.ok && 'answer' in result);
  assert.equal(result.from, 'pod');
  assert.equal(result.answer?.error, 'bad-score');
});

test('409 stale on a seen host action: adopt, show what changed, and let the host tap again', () => {
  const m = hosting();
  queue(m, write('h1', 'host', 'set-flight', { flightId: '1', podCount: 2 }), 2_000);
  const fx = m.send(answer('write', no(409, 'stale', { snapshot: snap(5, { host: HOST }) }), 2_000, 2_500, 'h1'));
  assert.equal(m.state.snapshot?.version, 5);
  const result = settled(fx, 'h1');
  assert.ok(result !== null && !result.ok && result.error === 'stale' && result.message !== 'The draft was busy. Tap again.');
  assert.deepEqual(posts(fx), []);
});

test('409 stale on a fresh host action reads "The draft was busy. Tap again."', () => {
  for (const kind of ['start-round', 'cohost', 'add-cube', 'add-player', 'remove-players']) {
    const m = hosting();
    queue(m, write('h1', 'host', kind), 2_000);
    const result = settled(m.send(answer('write', no(409, 'stale', { snapshot: snap(5, { host: HOST }) }), 2_000, 2_500, 'h1')), 'h1');
    assert.ok(result !== null && !result.ok && result.message === 'The draft was busy. Tap again.', kind);
  }
});

test('409 stale on fire, close and delete is never resent, and fire counts stale answers in a row', () => {
  const m = hosting();
  for (const [i, id] of ['f1', 'f2'].entries()) {
    queue(m, write(id, 'host', 'fire', { flightId: '1' }), 2_000 + i * 1_000);
    const fx = m.send(answer('write', no(409, 'stale', { snapshot: snap(5 + i, { host: HOST }) }), 2_000 + i * 1_000, 2_500 + i * 1_000, id));
    const result = settled(fx, id);
    assert.ok(result !== null && !result.ok && result.error === 'stale');
    assert.deepEqual(posts(fx), []);
    assert.equal(m.state.staleFires, i + 1);
  }
  queue(m, write('f3', 'host', 'fire', { flightId: '1' }), 5_000);
  m.send(answer('write', ok(snap(8, { host: HOST })), 5_000, 5_500, 'f3'));
  assert.equal(m.state.staleFires, 0);
  for (const kind of ['close', 'delete']) {
    queue(m, write(`x-${kind}`, 'host', kind), 6_000);
    const fx = m.send(answer('write', no(409, 'stale', { snapshot: snap(9, { host: HOST }) }), 6_000, 6_500, `x-${kind}`));
    assert.deepEqual(posts(fx), []);
    assert.equal(settled(fx, `x-${kind}`)?.ok, false);
  }
});

const FIX: PodFix = { kind: 'match', podId: '11', round: 1, playerId: '1' };
const open11 = pod([match(1, '1', '2'), match(2, '3', '4')]);

/** A host console on version 3 with pod 11 in round 1, and a set-result queued with its mark and three spare ids. */
function fixing(): { m: Machine; fx: SyncEffect[] } {
  const m = hosting({ pods: [open11] });
  const mark = podFixMark(m.state.snapshot as Snapshot, FIX);
  const w = write('h1', 'host', 'set-result', { podId: '11', round: 1, playerId: '1', result: { kind: 'games', won: 2, lost: 1 } }, { fix: FIX, mark, spareIds: ['spare-1', 'spare-2', 'spare-3'] });
  return { m, fx: queue(m, w, 2_000) };
}

test('the pod fix rule: the same mark resends from spareIds with the new seen, by itself', () => {
  const { m, fx } = fixing();
  assert.deepEqual(posts(fx), ['h1']);
  // Marisol and Rook reported at the same pod. The target match did not change.
  const other = pod([match(1, '1', '2'), match(2, '3', '4', { result: { winner: 'a', games: null }, reportedBy: '3' })]);
  const again = m.send(answer('write', no(409, 'stale', { snapshot: snap(4, { host: HOST, pods: [other] }) }), 2_000, 2_500, 'h1'));
  assert.equal(settled(again, 'h1'), null, 'not settled: it goes again');
  assert.deepEqual(posts(again), ['h1'], 'the write keeps its handle');
  const resent = m.state.outbox[0];
  assert.equal(resent.body.actionId, 'spare-1', 'a new id (rule R3: any change is a new write)');
  assert.equal(resent.body.seen, 4, 'and the adopted version as seen');
  assert.deepEqual(resent.spareIds, ['spare-2', 'spare-3']);
  assert.equal(resent.resends, 1);
  assert.deepEqual(saves(again).sort(), ['mine', 'outbox'], 'the stored copy follows the new body');
  assert.equal(lastingOf(m.state)[0].body.actionId, 'spare-1');
  const done = m.send(answer('write', ok(snap(5, { host: HOST, pods: [other] })), 2_500, 3_000, 'h1'));
  assert.equal(settled(done, 'h1')?.ok, true);
});

test('the pod fix rule: a different mark stops and never resends', () => {
  const { m } = fixing();
  // Okafor sent a result for the target match while the host was entering one.
  const rival = pod([match(1, '1', '2', { result: { winner: 'b', games: { a: 1, b: 2, drawn: 0 } }, reportedBy: '2' }), match(2, '3', '4')]);
  const fx = m.send(answer('write', no(409, 'stale', { snapshot: snap(4, { host: HOST, pods: [rival] }) }), 2_000, 2_500, 'h1'));
  const result = settled(fx, 'h1');
  assert.ok(result !== null && !result.ok && result.status === 409 && result.error === 'stale');
  assert.deepEqual(posts(fx), []);
  assert.deepEqual(m.state.outbox, []);
  assert.equal(m.state.snapshot?.version, 4, 'the page shows what changed from the adopted snapshot');
});

test('the pod fix rule: the busy stop after 3 quiet resends says "The draft is busy. Tap again."', () => {
  const { m } = fixing();
  const seen: unknown[] = [];
  let result: Settled | null = null;
  for (let i = 0; i < 4; i += 1) {
    const fx = m.send(answer('write', no(409, 'stale', { snapshot: snap(4 + i, { host: HOST, pods: [open11] }) }), 2_000 + i * 500, 2_400 + i * 500, 'h1'));
    result = settled(fx, 'h1');
    if (result === null) seen.push([m.state.outbox[0].body.actionId, m.state.outbox[0].body.seen]);
  }
  assert.deepEqual(seen, [['spare-1', 4], ['spare-2', 5], ['spare-3', 6]], 'up to 3 resends in all');
  assert.ok(result !== null && !result.ok && result.status === 409);
  assert.equal(result.error, 'busy', 'never "what changed", since nothing about the target did');
  assert.equal(result.message, 'The draft is busy. Tap again.');
});

test('a host set-result restored after a reload has no mark, so a stale answer always stops', () => {
  const stored: StoredWrite[] = [{ id: 'h1', route: 'host', kind: 'set-result', body: { action: 'set-result', actionId: 'h1', seen: 3 }, label: 'Juniper 2, Okafor 1', bornAt: 9_000, holdId: null }];
  const m = machine('host', { hostToken: true, stored, nowMs: 10_000 });
  assert.equal(m.state.outbox[0].mark, null);
  assert.deepEqual(posts(m.send({ type: 'start', at: 10_000 })), ['h1']);
  const fx = m.send(answer('write', no(409, 'stale', { snapshot: snap(4, { host: HOST, pods: [open11] }) }), 10_000, 10_500, 'h1'));
  const result = settled(fx, 'h1');
  assert.ok(result !== null && !result.ok && result.error === 'stale');
  assert.deepEqual(posts(fx), [], 'never quietly resent');
  assert.ok(said(fx).some((text) => text.includes('Juniper 2, Okafor 1')), 'nobody waits on a restored write, so it is said aloud');
});

test('409 timer: adopt and show the latest clock', () => {
  const m = hosting({ pods: [open11] });
  queue(m, write('h1', 'host', 'timer', { podId: '11', round: 1, op: 'pause' }), 2_000);
  const paused: PodView = { ...open11, timer: { ...open11.timer, state: 'paused' } };
  const fx = m.send(answer('write', no(409, 'timer', { snapshot: snap(4, { host: HOST, pods: [paused] }) }), 2_000, 2_500, 'h1'));
  assert.equal(m.state.snapshot?.pods[0].timer.state, 'paused');
  const result = settled(fx, 'h1');
  assert.ok(result !== null && !result.ok && result.error === 'timer');
});

test('503 busy on a player write: resend the same write after retryAfterMs, up to 5 times, then hold it', () => {
  const m = joined();
  let at = 2_000;
  let fx = queue(m, write('w1', 'player', 'report'), at);
  for (let i = 0; i < 5; i += 1) {
    assert.deepEqual(posts(fx), ['w1']);
    fx = m.send(answer('write', no(503, 'busy', { retryAfterMs: 1_000 }), at, at + 200, 'w1'));
    assert.equal(settled(fx, 'w1'), null);
    assert.equal(timerAt(fx), at + 1_200);
    at += 1_200;
    fx = m.send({ type: 'timer', at });
  }
  fx = m.send(answer('write', no(503, 'busy', { retryAfterMs: 1_000 }), at, at + 200, 'w1'));
  const held = settled(fx, 'w1');
  assert.ok(held !== null && !held.ok && held.error === 'held');
  assert.deepEqual(pendingOf(m.state).map((p) => p.state), ['held']);
  assert.equal(m.state.outbox[0].body.actionId, 'w1');
  assert.deepEqual(posts(m.send({ type: 'send-now', id: 'w1', at: at + 5_000 })), ['w1'], 'Try again sends the same write');
});

test('429 on a join with a short wait: wait with a countdown, then resend; a long one drops the write', () => {
  const m = machine('player');
  m.send({ type: 'start', at: 0 });
  m.send(answer('snapshot', ok(snap(3)), 0, 1_000));
  queue(m, write('j1', 'player', 'join'), 2_000);
  const wait = m.send(answer('write', no(429, 'slow', { retryAfterMs: TIMING.autoRetryUnderMs }), 2_000, 2_500, 'j1'));
  assert.equal(settled(wait, 'j1'), null);
  assert.equal(pendingOf(m.state)[0].retryAt, 2_500 + TIMING.autoRetryUnderMs, 'the countdown the page shows');
  assert.equal(timerAt(wait), 2_500 + POLL, 'the poll comes first');
  assert.deepEqual(posts(m.send({ type: 'timer', at: 2_500 + TIMING.autoRetryUnderMs })), ['j1']);
  const long = m.send(answer('write', no(429, 'slow', { retryAfterMs: TIMING.autoRetryUnderMs + 1 }), 92_500, 93_000, 'j1'));
  const result = settled(long, 'j1');
  assert.ok(result !== null && !result.ok && result.status === 429);
  assert.equal(result.answer?.retryAfterMs, TIMING.autoRetryUnderMs + 1, 'the page says when to try again');
  assert.deepEqual(m.state.outbox, []);
});

test('429 on anything else drops the write: a typed code is never sent again by itself', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  const fx = m.send(answer('write', no(429, 'slow', { retryAfterMs: 1_000 }), 2_000, 2_500, 'w1'));
  assert.equal(settled(fx, 'w1')?.ok, false);
  assert.deepEqual(m.state.outbox, []);
  assert.deepEqual(posts(m.send({ type: 'timer', at: 9_000 })), []);
});

test('400 field codes drop the write and carry the code to the field', () => {
  for (const code of ['name', 'title', 'label', 'minutes', 'closes', 'cube', 'cubes', 'cube-name', 'order']) {
    const m = hosting();
    queue(m, write('h1', 'host', 'add-player', { handle: '' }), 2_000);
    const fx = m.send(answer('write', no(400, code), 2_000, 2_500, 'h1'));
    const result = settled(fx, 'h1');
    assert.ok(result !== null && !result.ok && result.status === 400 && result.error === code);
    assert.deepEqual(gets(fx), [], code);
    assert.deepEqual(m.state.outbox, []);
  }
});

test('400 bad and 409 id-reused are page bugs: drop, fetch the snapshot, and say nothing was changed', () => {
  for (const [status, code] of [[400, 'bad'], [409, 'id-reused']] as const) {
    const m = joined();
    queue(m, write('w1', 'player', 'report'), 2_000);
    const fx = m.send(answer('write', no(status, code), 2_000, 2_500, 'w1'));
    const result = settled(fx, 'w1');
    assert.ok(result !== null && !result.ok && result.error === code);
    assert.equal(result.message, 'That did not work. Nothing was changed.');
    assert.deepEqual(gets(fx), ['snapshot']);
    assert.deepEqual(posts(m.send({ type: 'timer', at: 9_000 })), []);
  }
});

test('401 not-joined: drop the write and fetch the snapshot, which shows the join view', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  const fx = m.send(answer('write', no(401, 'not-joined'), 2_000, 2_500, 'w1'));
  assert.equal(settled(fx, 'w1')?.ok, false);
  assert.deepEqual(gets(fx), ['snapshot']);
});

test('401 host on a write: drop it, fetch with no header, and say it may or may not have landed', () => {
  const m = hosting();
  queue(m, write('h1', 'host', 'fire', { flightId: '1' }), 2_000);
  const fx = m.send(answer('write', no(401, 'host'), 2_000, 2_500, 'h1'));
  const result = settled(fx, 'h1');
  assert.ok(result !== null && !result.ok && result.error === 'host');
  assert.match(result.message, /may or may not have landed/);
  assert.equal(m.state.hostPart, 'dead');
  assert.deepEqual(gets(fx), ['snapshot']);
  assert.ok(!fx.some((effect) => effect.type === 'forget-token'));
});

test('403 codes show their message; cross-site is never resent', () => {
  for (const code of ['host-role', 'host-key', 'verify', 'creation-closed', 'cross-site']) {
    const m = hosting();
    queue(m, write('h1', 'host', 'close'), 2_000);
    const fx = m.send(answer('write', no(403, code), 2_000, 2_500, 'h1'));
    const result = settled(fx, 'h1');
    assert.ok(result !== null && !result.ok && result.status === 403 && result.error === code);
    if (code === 'cross-site') assert.equal(result.message, 'That did not work. Reload and try again.');
    assert.deepEqual(m.state.outbox, []);
  }
});

test('404 gone on a write: fetch the snapshot; a 404 there means the draft is gone, a 200 shows the fresh state', () => {
  const here = joined();
  queue(here, write('w1', 'player', 'report'), 2_000);
  const fx = here.send(answer('write', no(404, 'gone'), 2_000, 2_500, 'w1'));
  assert.equal(settled(fx, 'w1')?.ok, false);
  assert.equal(here.state.trouble, null, 'one 404 on a write does not mean the draft is gone');
  assert.deepEqual(gets(fx), ['snapshot']);
  here.send(answer('snapshot', ok(snap(4, { me: me('1', '90') })), 2_500, 3_000));
  assert.equal(here.state.snapshot?.version, 4);
  assert.equal(here.state.trouble, null);

  const gone = joined();
  queue(gone, write('w1', 'player', 'report'), 2_000);
  gone.send(answer('write', no(404, 'gone'), 2_000, 2_500, 'w1'));
  gone.send(answer('snapshot', no(404, 'gone'), 2_500, 3_000));
  assert.equal(gone.state.trouble, 'gone');
  assert.equal(gone.state.stopped, true);
});

test('after delete, gone means done', () => {
  const m = hosting();
  queue(m, write('h1', 'host', 'delete'), 2_000);
  const fx = m.send(answer('write', no(404, 'gone'), 2_000, 2_500, 'h1'));
  const result = settled(fx, 'h1');
  assert.ok(result !== null && !result.ok && result.status === 404 && result.error === 'gone');
  assert.equal(m.state.trouble, 'gone');
  assert.equal(m.state.stopped, true);
  assert.ok(fx.some((effect) => effect.type === 'forget-token'), 'the host token is forgotten at delete');
  assert.deepEqual(gets(fx), []);
});

test('503 not-set-up and preview stop writes and show the state', () => {
  for (const code of ['not-set-up', 'preview'] as const) {
    const m = joined();
    queue(m, write('w1', 'player', 'report'), 2_000);
    queue(m, write('w2', 'player', 'report'), 2_100);
    const fx = m.send(answer('write', no(503, code), 2_000, 2_500, 'w1'));
    assert.equal(settled(fx, 'w1')?.ok, false);
    assert.equal(m.state.trouble, code);
    assert.deepEqual(posts(fx), [], 'the next write is not sent');
    const later = queue(m, write('w3', 'player', 'report'), 3_000);
    const refused = settled(later, 'w3');
    assert.ok(refused !== null && !refused.ok && refused.error === code);
  }
  const m = machine('player');
  m.send({ type: 'start', at: 0 });
  const fx = m.send(answer('snapshot', no(503, 'not-set-up'), 0, 500));
  assert.equal(m.state.trouble, 'not-set-up');
  assert.equal(timerAt(fx), 500 + TIMING.restMs);
});

test('host writes go one at a time, each sealed with the version on screen at its tap (rule R5)', () => {
  const m = hosting();
  assert.deepEqual(posts(queue(m, write('h1', 'host', 'door', { op: 'shut' }, { body: { action: 'door', actionId: 'h1', seen: 3, op: 'shut' } }), 2_000)), ['h1']);
  assert.deepEqual(posts(queue(m, write('h2', 'host', 'fire', { flightId: '1' }), 2_100)), []);
  const fx = m.send(answer('write', ok(snap(4, { host: HOST })), 2_000, 2_500, 'h1'));
  assert.deepEqual(posts(fx), ['h2']);
  assert.equal(m.state.outbox[0].body.seen, 3, 'the machine never rewrites seen for a plain write');
});

// ---------- the views of the outbox ----------

test('pendingOf, lastingOf and tabOf read the outbox for the page and for storage', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  queue(m, write('w2', 'player', 'release'), 2_100);
  queue(m, write('r1', 'player', 'reattach', { playerId: '2' }), 2_200);
  assert.deepEqual(pendingOf(m.state), [
    { id: 'w1', kind: 'report', label: 'report w1', state: 'sending', bornAt: 2_000, retryAt: null, ask: false },
    { id: 'w2', kind: 'release', label: 'release w2', state: 'queued', bornAt: 2_100, retryAt: null, ask: false },
    { id: 'r1', kind: 'reattach', label: 'reattach r1', state: 'queued', bornAt: 2_200, retryAt: null, ask: false },
  ]);
  assert.deepEqual(lastingOf(m.state), [{ id: 'w1', route: 'player', kind: 'report', body: { action: 'report', actionId: 'w1' }, label: 'report w1', bornAt: 2_000, holdId: '90' }]);
  assert.equal(tabOf(m.state)?.id, 'r1');
  assert.ok(!lastingOf(m.state).some((w) => w.kind === 'release'), 'release must not outlive the tab');
});

test('step never changes the state it was given', () => {
  const m = joined();
  queue(m, write('w1', 'player', 'report'), 2_000);
  const before = m.state;
  const copy = structuredClone(before);
  step(before, answer('write', no(409, 'stale', { snapshot: snap(9, { me: me('2', '91') }) }), 2_000, 2_500, 'w1'));
  step(before, { type: 'hidden', at: 3_000 });
  step(before, answer('version', NET, 2_000, 2_500));
  assert.deepEqual(before, copy);
});
