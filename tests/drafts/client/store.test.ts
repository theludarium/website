// What the pages keep on a device: one host token per slug, the My drafts cap and pruning, forgetting, the memory
// fallback when storage is blocked, the rule that the host key and device tokens never reach lasting storage, and
// the tab tier token that goes the moment its write settles. Spec: docs/drafts/PAGES.md sections 2.4, 6.4, 7.1, 12.1.
// Run: node --test tests/drafts/client/store.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PREFS, KEEP, KEYS, openStore } from '../../../src/lib/drafts/client/store.ts';
import type { MineEntry, ScreenDoor, Setup, StorageLike, Store, StoredWrite } from '../../../src/lib/drafts/client/store.ts';
import { isActionId, isDoorKey, isSlug, isToken } from '../../../src/lib/drafts/codes.ts';

// Invented values with the right shapes. None opens anything.
const SLUG = 'K7M2QX9BTW';
const OTHER = 'B2C3D4F5G6';
const TOKEN = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3hJ5kM7nP9q';
const TOKEN_2 = 'zY8xW6vU4tS2rQ0pN9mL7kJ5hG3fD1bC8aZ6yX4wV2u';
const DEVICE = 'dV1cE2tO3kE4nA5bC6dE7fG8hJ9kL0mN1pQ2rS3tU4v';
const KEY = 'Qm9va3NBbmRDdWJlczEyMw';
const HOST_KEY = 'an-invented-host-key-of-enough-length';
const DAY = 86_400_000;
const T0 = Date.parse('2026-12-15T19:00:00.000Z');

/** A storage stand-in that can be read whole, so a test can look for a secret anywhere in it. */
class FakeStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  /** Every key and value as one text. */
  dump(): string {
    return [...this.map.entries()].map(([key, value]) => `${key}=${value}`).join('\n');
  }
}

/** Storage that throws on every call, as a blocked localStorage does. */
const BLOCKED: StorageLike = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
  removeItem() {
    throw new Error('blocked');
  },
};

function world(at = T0): { local: FakeStorage; session: FakeStorage; store: Store; clock: { now: number } } {
  const local = new FakeStorage();
  const session = new FakeStorage();
  const clock = { now: at };
  return { local, session, clock, store: openStore(local, session, () => clock.now) };
}

const entry = (slug: string, seenAt: number, more: Partial<MineEntry> = {}): MineEntry => ({ slug, title: 'Thursday Cube night', handle: 'Juniper', host: false, status: 'live', seenAt, ...more });

/** Slug number n, from the door alphabet. */
function slugNumber(n: number): string {
  const alphabet = '23456789BCDFGHJKMNPQRSTVWXYZ';
  return `DRAFT${alphabet[Math.floor(n / 28) % 28]}${alphabet[n % 28]}`.padEnd(10, 'X').replace(/[AEIOU]/g, 'B');
}

const write = (id: string, more: Partial<StoredWrite> = {}): StoredWrite => ({
  id,
  route: 'player',
  kind: 'report',
  body: { action: 'report', podId: '3', round: 1, result: { kind: 'games', won: 2, lost: 1 }, actionId: id },
  label: 'Juniper 2, Okafor 1',
  bornAt: T0,
  holdId: '7',
  ...more,
});
const ID_1 = 'act_0000000000000001';
const ID_2 = 'act_0000000000000002';
const ID_3 = 'act_0000000000000003';

test('the invented values have the real shapes', () => {
  assert.ok(isSlug(SLUG) && isSlug(OTHER) && isToken(TOKEN) && isToken(TOKEN_2) && isToken(DEVICE) && isDoorKey(KEY));
  assert.ok(isActionId(ID_1) && isActionId(ID_2) && isActionId(ID_3));
  for (let n = 0; n < 30; n += 1) assert.ok(isSlug(slugNumber(n)), slugNumber(n));
  assert.equal(new Set(Array.from({ length: 30 }, (_, n) => slugNumber(n))).size, 30);
});

test('one host token per slug, under the key the spec names', () => {
  const { store, local, session } = world();
  assert.equal(store.lasting, true);
  assert.equal(store.hostToken(SLUG), null);
  store.setHostToken(SLUG, TOKEN);
  assert.equal(store.hostToken(SLUG), TOKEN);
  assert.equal(local.getItem(`ludarium.drafts.host.${SLUG}`), TOKEN);
  store.setHostToken(SLUG, TOKEN_2);
  assert.equal(store.hostToken(SLUG), TOKEN_2, 'a new token replaces the old one');
  assert.ok(!local.dump().includes(TOKEN));
  store.setHostToken(OTHER, TOKEN);
  assert.equal(store.hostToken(SLUG), TOKEN_2);
  assert.equal(store.hostToken(OTHER), TOKEN);
  assert.deepEqual(store.hostSlugs(), [SLUG, OTHER]);
  assert.equal(session.dump(), '', 'a host token never sits in the tab tier');
});

test('a host token or slug that fails its check is never stored or read', () => {
  const { store, local } = world();
  store.setHostToken(SLUG, 'short');
  store.setHostToken('not-a-slug', TOKEN);
  store.setHostToken(`${SLUG}.player`, TOKEN);
  assert.equal(local.dump(), '');
  assert.deepEqual(store.hostSlugs(), []);
  local.setItem(KEYS.host(SLUG), '<script>alert(1)</script>');
  local.setItem(KEYS.hosts, JSON.stringify([SLUG, 'junk', 7, OTHER]));
  assert.equal(store.hostToken(SLUG), null);
  assert.deepEqual(store.hostSlugs(), [], 'a slug with no real token is not listed');
});

test('forgetting a host link takes the token and the host outbox, and keeps the rest', () => {
  const { store, local } = world();
  store.remember(entry(SLUG, T0));
  store.setHostToken(SLUG, TOKEN);
  store.setHostToken(OTHER, TOKEN_2);
  store.setOutbox(SLUG, 'host', [write(ID_1, { route: 'host', kind: 'set-result', holdId: null })]);
  store.setOutbox(SLUG, 'player', [write(ID_2)]);
  assert.equal(store.mine()[0].host, true);
  store.forgetHost(SLUG);
  assert.equal(store.hostToken(SLUG), null);
  assert.ok(!local.dump().includes(TOKEN));
  assert.deepEqual(store.outbox(SLUG, 'host'), []);
  assert.equal(store.outbox(SLUG, 'player').length, 1, 'the player outbox is not the host link');
  assert.deepEqual(store.hostSlugs(), [OTHER]);
  assert.equal(store.mine().length, 1);
  assert.equal(store.mine()[0].host, false);
  store.forgetHost(OTHER);
  assert.equal(local.getItem(KEYS.hosts), null);
});

test('My drafts is newest first, one entry per slug, and the host mark follows the token', () => {
  const { store } = world();
  store.remember(entry(SLUG, T0 - 3_000, { title: 'Old title' }));
  store.remember(entry(OTHER, T0 - 2_000));
  store.remember(entry(SLUG, T0 - 1_000, { title: 'New title', host: true }));
  const mine = store.mine();
  assert.deepEqual(
    mine.map((item) => [item.slug, item.title]),
    [
      [SLUG, 'New title'],
      [OTHER, 'Thursday Cube night'],
    ],
  );
  assert.equal(mine[0].host, false, 'no token on this device, so no Host button');
  store.setHostToken(SLUG, TOKEN);
  assert.equal(store.mine()[0].host, true);
});

test('My drafts holds 20 entries; the oldest fall off', () => {
  const { store, local } = world();
  for (let n = 0; n < 25; n += 1) store.remember(entry(slugNumber(n), T0 - 25_000 + n * 1_000));
  const mine = store.mine();
  assert.equal(KEEP.mine, 20);
  assert.equal(mine.length, 20);
  assert.equal(mine[0].slug, slugNumber(24));
  assert.equal(mine[19].slug, slugNumber(5));
  assert.equal((JSON.parse(local.getItem('ludarium.drafts.mine') ?? '[]') as unknown[]).length, 20);
  // An older entry added later never pushes a newer one off.
  store.remember(entry(SLUG, T0 - 90_000));
  assert.ok(!store.mine().some((item) => item.slug === SLUG));
});

test('closed and frozen entries are pruned 60 days after they were last seen; live ones stay', () => {
  const { store, clock, local } = world();
  store.remember(entry(slugNumber(1), T0, { status: 'closed' }));
  store.remember(entry(slugNumber(2), T0, { status: 'frozen' }));
  store.remember(entry(slugNumber(3), T0, { status: 'live' }));
  store.setHostToken(slugNumber(1), TOKEN);
  store.setOutbox(slugNumber(1), 'player', [write(ID_1)]);
  clock.now = T0 + 60 * DAY;
  assert.equal(store.mine().length, 3, 'exactly 60 days is still kept');
  clock.now = T0 + 60 * DAY + 1;
  assert.deepEqual(
    store.mine().map((item) => item.slug),
    [slugNumber(3)],
  );
  assert.equal(store.hostToken(slugNumber(1)), null, 'a pruned draft leaves no host token behind');
  assert.ok(!local.dump().includes(slugNumber(1)) && !local.dump().includes(slugNumber(2)));
});

test('forgetting a draft takes everything this device holds about it', () => {
  const { store, local, session } = world();
  store.remember(entry(SLUG, T0));
  store.remember(entry(OTHER, T0));
  store.setHostToken(SLUG, TOKEN);
  store.setDoor(SLUG, { key: KEY });
  store.setOutbox(SLUG, 'player', [write(ID_1)]);
  store.setOutbox(SLUG, 'host', [write(ID_2, { route: 'host', kind: 'set-result', holdId: null })]);
  store.setPending(SLUG, write(ID_3, { kind: 'join', body: { action: 'join', key: KEY, handle: 'Juniper', deviceToken: DEVICE, actionId: ID_3 }, holdId: null }));
  store.ping(SLUG);
  store.hideFlag(SLUG, '41');
  store.forget(SLUG);
  assert.ok(!local.dump().includes(SLUG), local.dump());
  assert.ok(!session.dump().includes(SLUG), session.dump());
  assert.deepEqual(
    store.mine().map((item) => item.slug),
    [OTHER],
  );
  assert.deepEqual(store.hostSlugs(), []);
});

test('the saved name', () => {
  const { store, local } = world();
  assert.equal(store.savedName(), null);
  store.saveName('Juniper');
  assert.equal(store.savedName(), 'Juniper');
  assert.equal(local.getItem('ludarium.drafts.name'), 'Juniper');
  store.saveName('');
  assert.equal(store.savedName(), 'Juniper', 'an empty name saves nothing');
});

test('the door lives in the tab tier only, and is checked on the way in and out', () => {
  const { store, local, session } = world();
  assert.equal(store.door(SLUG), null);
  store.setDoor(SLUG, { key: KEY });
  assert.deepEqual(store.door(SLUG), { key: KEY });
  assert.ok(session.getItem(`ludarium.drafts.door.${SLUG}`)?.includes(KEY));
  assert.equal(local.dump(), '', 'a door key never reaches lasting storage');
  store.setDoor(SLUG, { code: 'b7-kq2' });
  assert.deepEqual(store.door(SLUG), { code: 'B7KQ2' });
  store.setDoor(OTHER, { code: 'AEIOU' });
  store.setDoor(OTHER, { key: 'short' });
  assert.equal(store.door(OTHER), null);
  session.setItem(KEYS.door(OTHER), '{"key":"<b>"}');
  assert.equal(store.door(OTHER), null);
  store.clearDoor(SLUG);
  assert.equal(store.door(SLUG), null);
  assert.equal(session.getItem(KEYS.door(SLUG)), null);
});

test('the outbox is kept per draft and per page, in order', () => {
  const { store, local, session } = world();
  const mine = [write(ID_1), write(ID_2, { kind: 'ballot', body: { action: 'ballot', flightId: '1', ranking: ['2', '1'], avoid: [], actionId: ID_2 } })];
  store.setOutbox(SLUG, 'player', mine);
  assert.deepEqual(store.outbox(SLUG, 'player'), mine);
  assert.deepEqual(store.outbox(SLUG, 'host'), [], 'the two pages never resend each other\'s writes');
  assert.deepEqual(store.outbox(OTHER, 'player'), []);
  assert.ok(local.getItem(`ludarium.drafts.outbox.${SLUG}.player`) !== null);
  assert.equal(session.dump(), '');
  store.setOutbox(SLUG, 'player', [write(ID_3, { route: 'host' })]);
  assert.deepEqual(store.outbox(SLUG, 'player'), [], 'a host write is never kept in the player outbox');
  assert.equal(local.getItem(KEYS.outbox(SLUG, 'player')), null, 'an empty outbox leaves no key');
});

test('the host key and device tokens never reach lasting storage', () => {
  const { store, local } = world();
  const leaky: StoredWrite[] = [
    write(ID_1, { kind: 'join', body: { action: 'join', key: KEY, handle: 'Juniper', deviceToken: DEVICE } }),
    write(ID_2, { route: 'create', kind: 'create', body: { hostToken: TOKEN, hostKey: HOST_KEY, cubes: [{ name: 'Lantern' }] }, holdId: null }),
    write(ID_3, { body: { action: 'report', nested: { deep: [{ deviceToken: DEVICE }] } } }),
  ];
  store.setOutbox(SLUG, 'player', leaky);
  store.setOutbox(SLUG, 'host', [write(ID_1, { route: 'host', kind: 'cohost', body: { action: 'cohost', token: TOKEN_2 }, holdId: null })]);
  assert.deepEqual(store.outbox(SLUG, 'player'), []);
  assert.deepEqual(store.outbox(SLUG, 'host'), []);
  for (const secret of [DEVICE, TOKEN, TOKEN_2, HOST_KEY]) assert.ok(!local.dump().includes(secret), secret);
  // A clean write beside a leaky one is still kept.
  store.setOutbox(SLUG, 'player', [leaky[0], write(ID_2)]);
  assert.deepEqual(
    store.outbox(SLUG, 'player').map((item) => item.id),
    [ID_2],
  );
  // And one planted in storage by another script is never read back out.
  local.setItem(KEYS.outbox(SLUG, 'player'), JSON.stringify([leaky[0]]));
  assert.deepEqual(store.outbox(SLUG, 'player'), []);
});

test('a tab tier token is removed the moment its write settles', () => {
  const { store, local, session } = world();
  const join = write(ID_1, { kind: 'join', body: { action: 'join', key: KEY, handle: 'Juniper', deviceToken: DEVICE, actionId: ID_1 }, holdId: null });
  store.setPending(SLUG, join);
  assert.deepEqual(store.pending(SLUG), join, 'it survives a reload of the tab');
  assert.ok(session.getItem(`ludarium.drafts.pending.${SLUG}`)?.includes(DEVICE));
  assert.ok(!local.dump().includes(DEVICE), 'the device token is in the tab tier only');
  assert.equal(store.pending(OTHER), null);
  store.setPending(SLUG, null);
  assert.equal(store.pending(SLUG), null);
  assert.ok(!session.dump().includes(DEVICE));
  assert.equal(session.dump(), '', 'nothing of the write is left');
});

test('the create write is kept in the tab without its key and its human check', () => {
  const { store, local, session } = world();
  const create = write(ID_1, {
    route: 'create',
    kind: 'create',
    body: { actionId: ID_1, hostToken: TOKEN, hostKey: HOST_KEY, turnstileToken: 'an-invented-check-token', cubes: [{ name: 'Lantern' }], host: { handle: 'Fen', deviceToken: DEVICE } },
    label: 'Start the draft',
    holdId: null,
  });
  store.setCreating(create);
  const kept = store.creating();
  assert.ok(kept !== null);
  assert.deepEqual(kept.body, { actionId: ID_1, hostToken: TOKEN, cubes: [{ name: 'Lantern' }], host: { handle: 'Fen', deviceToken: DEVICE } });
  assert.ok(!session.dump().includes(HOST_KEY) && !session.dump().includes('an-invented-check-token'));
  assert.equal(local.dump(), '', 'nothing of a create reaches lasting storage');
  assert.ok(Object.hasOwn(create.body, 'hostKey'), 'the write in memory is not changed');
  store.setCreating(write(ID_2));
  assert.equal(store.creating(), null, 'only a create write is kept there');
  store.setCreating(create);
  store.setCreating(null);
  assert.equal(session.dump(), '');
});

test('prefs have defaults, are checked, and round trip', () => {
  const { store, local } = world();
  assert.deepEqual(store.prefs(), DEFAULT_PREFS);
  assert.equal(DEFAULT_PREFS.wake, false, 'keep screen on is off at first');
  assert.equal(DEFAULT_PREFS.startTimer, false, '"Start the clock too" is off at first');
  const prefs = { wake: true, startTimer: true, draftMinutes: 75, installHiddenUntil: T0 + DAY, seatSeen: [SLUG] };
  store.setPrefs(prefs);
  assert.deepEqual(store.prefs(), prefs);
  local.setItem('ludarium.drafts.prefs', JSON.stringify({ wake: 'yes', draftMinutes: 7, installHiddenUntil: 'x', seatSeen: [SLUG, '<b>', SLUG, 4], extra: TOKEN }));
  assert.deepEqual(store.prefs(), { ...DEFAULT_PREFS, seatSeen: [SLUG] });
  local.setItem('ludarium.drafts.prefs', '{not json');
  assert.deepEqual(store.prefs(), DEFAULT_PREFS);
  store.prefs().seatSeen.push(OTHER);
  assert.deepEqual(DEFAULT_PREFS.seatSeen, [], 'the defaults are never shared');
});

test('the ping changes a key other tabs can hear', () => {
  const { store, local, clock } = world();
  store.ping(SLUG);
  const first = local.getItem(`ludarium.drafts.ping.${SLUG}`);
  clock.now += 1_000;
  store.ping(SLUG);
  assert.notEqual(local.getItem(KEYS.ping(SLUG)), first);
  store.ping('nope');
  assert.equal(local.map.size, 1);
});

test('stored text that is not ours reads as nothing and never throws', () => {
  const { store, local, session } = world();
  local.setItem(KEYS.mine, '{"slug":1}');
  assert.deepEqual(store.mine(), []);
  local.setItem(KEYS.mine, JSON.stringify([null, 7, { slug: 'x' }, { ...entry(SLUG, T0), status: 'open' }, { ...entry(OTHER, T0), title: 9 }, entry(SLUG, T0), entry(SLUG, T0 - 5)]));
  assert.deepEqual(store.mine(), [entry(SLUG, T0)]);
  local.setItem(KEYS.outbox(SLUG, 'player'), JSON.stringify([write(ID_1), { ...write(ID_2), id: 'system-close-1' }, { ...write(ID_3), body: 'x' }, 'junk']));
  assert.deepEqual(store.outbox(SLUG, 'player'), [write(ID_1)]);
  session.setItem(KEYS.pending(SLUG), 'null');
  session.setItem(KEYS.creating, '[]');
  assert.equal(store.pending(SLUG), null);
  assert.equal(store.creating(), null);
  local.setItem(KEYS.name, 'x'.repeat(500));
  assert.equal(store.savedName(), null);
});

test('blocked storage falls back to memory', () => {
  for (const [local, session] of [
    [BLOCKED, BLOCKED],
    [null, null],
  ] as const) {
    const store = openStore(local, session, () => T0);
    assert.equal(store.lasting, false);
    store.setHostToken(SLUG, TOKEN);
    store.remember(entry(SLUG, T0));
    store.saveName('Juniper');
    store.setDoor(SLUG, { key: KEY });
    store.setOutbox(SLUG, 'player', [write(ID_1)]);
    store.setPending(SLUG, write(ID_2, { kind: 'join' }));
    store.setPrefs({ ...DEFAULT_PREFS, wake: true });
    store.ping(SLUG);
    assert.equal(store.hostToken(SLUG), TOKEN);
    assert.deepEqual(store.hostSlugs(), [SLUG]);
    assert.equal(store.mine()[0].host, true);
    assert.equal(store.savedName(), 'Juniper');
    assert.deepEqual(store.door(SLUG), { key: KEY });
    assert.equal(store.outbox(SLUG, 'player').length, 1);
    assert.equal(store.pending(SLUG)?.id, ID_2);
    assert.equal(store.prefs().wake, true);
    // A second store on the same blocked browser starts empty: memory does not outlive the page.
    assert.equal(openStore(local, session, () => T0).hostToken(SLUG), null);
  }
});

test('lasting storage that works with a blocked tab tier, and the other way round', () => {
  const local = new FakeStorage();
  const half = openStore(local, BLOCKED, () => T0);
  assert.equal(half.lasting, true);
  half.setDoor(SLUG, { key: KEY });
  assert.deepEqual(half.door(SLUG), { key: KEY });
  assert.equal(local.dump(), '', 'a blocked tab tier never spills into lasting storage');
  const session = new FakeStorage();
  const other = openStore(BLOCKED, session, () => T0);
  assert.equal(other.lasting, false);
  other.setHostToken(SLUG, TOKEN);
  assert.equal(other.hostToken(SLUG), TOKEN);
  assert.equal(session.dump(), '', 'a host token never falls back into the tab tier');
});

test('storage that fails later keeps the value for this visit and never throws', () => {
  const local = new FakeStorage();
  let full = false;
  const flaky: StorageLike = {
    getItem: (key) => local.getItem(key),
    setItem(key, value) {
      if (full) throw new Error('full');
      local.setItem(key, value);
    },
    removeItem: (key) => local.removeItem(key),
  };
  const store = openStore(flaky, null, () => T0);
  assert.equal(store.lasting, true);
  store.saveName('Juniper');
  full = true;
  store.saveName('Okafor');
  store.setOutbox(SLUG, 'player', [write(ID_1)]);
  store.setHostToken(SLUG, TOKEN);
  assert.equal(store.savedName(), 'Okafor', 'the page reads back what it wrote');
  assert.deepEqual(store.outbox(SLUG, 'player'), [write(ID_1)], 'an unsent result is not lost while the page is open');
  assert.equal(store.hostToken(SLUG), TOKEN);
  assert.deepEqual(store.hostSlugs(), [SLUG]);
  assert.equal(local.getItem(KEYS.name), 'Juniper', 'the copy in storage is as it was');
  assert.ok(!local.dump().includes(TOKEN));
  assert.equal(openStore(local, null, () => T0).savedName(), 'Juniper', 'another visit reads only what storage holds');
  // Removing wins over a value held in memory, so a forgotten link is gone at once.
  store.forgetHost(SLUG);
  assert.equal(store.hostToken(SLUG), null);
  store.setOutbox(SLUG, 'player', []);
  assert.deepEqual(store.outbox(SLUG, 'player'), []);
  // Once storage has room again, a write lands and the held copy goes.
  full = false;
  store.saveName('Marisol');
  assert.equal(local.getItem(KEYS.name), 'Marisol');
  assert.equal(store.savedName(), 'Marisol');
});

test('an outbox keeps only the writes of the lasting tier, and the tab tier only a join or a reattach', () => {
  const { store, local, session } = world();
  const player = ['ballot', 'report', 'drop', 'release', 'rename', 'leave', 'join', 'reattach'].map((kind, i) => write(`act_000000000000001${i}`, { kind }));
  assert.ok(player.every((item) => isActionId(item.id)));
  store.setOutbox(SLUG, 'player', player);
  assert.deepEqual(
    store.outbox(SLUG, 'player').map((item) => item.kind),
    ['ballot', 'report', 'drop'],
    'release, rename and leave must not outlive the tab',
  );
  const host = ['set-result', 'timer', 'start-round', 'fire', 'close', 'delete', 'door', 'drop'].map((kind, i) =>
    write(`act_000000000000002${i}`, { route: 'host', kind, holdId: null }),
  );
  store.setOutbox(SLUG, 'host', host);
  assert.deepEqual(
    store.outbox(SLUG, 'host').map((item) => item.kind),
    ['set-result'],
  );
  // A write of another kind planted in storage is never read back out.
  local.setItem(KEYS.outbox(SLUG, 'host'), JSON.stringify([host[3]]));
  assert.deepEqual(store.outbox(SLUG, 'host'), []);
  // The tab tier.
  store.setPending(SLUG, write(ID_1, { kind: 'reattach', holdId: null }));
  assert.equal(store.pending(SLUG)?.kind, 'reattach');
  store.setPending(SLUG, write(ID_2, { kind: 'release' }));
  assert.equal(store.pending(SLUG), null, 'a write of another kind clears the key and is not kept');
  assert.equal(session.dump(), '');
  store.setPending(SLUG, write(ID_3, { route: 'host', kind: 'join', holdId: null }));
  assert.equal(session.dump(), '');
  session.setItem(KEYS.pending(SLUG), JSON.stringify(write(ID_1, { kind: 'report' })));
  assert.equal(store.pending(SLUG), null);
});

const SETUP: Setup = {
  title: 'Thursday Cube night',
  minutes: 45,
  picks: [{ libraryId: '12', name: 'Lantern', owner: 'Rook' }, { name: 'Thicket' }],
  recent: [{ libraryId: '12', name: 'Lantern', owner: 'Rook' }, { libraryId: '7', name: 'Saltmarsh', owner: '' }],
};

test('the last setup round trips under the key the spec names, in lasting storage only', () => {
  const { store, local, session } = world();
  assert.equal(KEYS.setup, 'ludarium.drafts.setup');
  assert.equal(store.setup(), null);
  assert.equal(store.hasSetup(), false);
  store.setSetup(SETUP);
  assert.deepEqual(store.setup(), SETUP);
  assert.equal(store.hasSetup(), true);
  assert.deepEqual(JSON.parse(local.getItem(KEYS.setup) ?? 'null'), SETUP);
  assert.equal(session.dump(), '');
  store.setSetup(null);
  assert.equal(local.getItem(KEYS.setup), null);
  assert.equal(store.setup(), null);
  assert.equal(store.hasSetup(), false);
});

test('a setup with no title and no picks has nothing to fill', () => {
  const { store } = world();
  store.setSetup({ title: '', minutes: 50, picks: [], recent: SETUP.recent });
  assert.deepEqual(store.setup()?.recent, SETUP.recent, 'the recent picks are still kept');
  assert.equal(store.hasSetup(), false);
  store.setSetup({ title: 'Friday', minutes: 50, picks: [], recent: [] });
  assert.equal(store.hasSetup(), true);
  store.setSetup({ title: '', minutes: 50, picks: [{ name: 'Thicket' }], recent: [] });
  assert.equal(store.hasSetup(), true);
});

test('a stored setup is checked on the way in and on the way out', () => {
  const { store, local } = world();
  for (const junk of ['x', '[]', '7', 'null', '"setup"']) {
    local.setItem(KEYS.setup, junk);
    assert.equal(store.setup(), null, junk);
    assert.equal(store.hasSetup(), false, junk);
  }
  local.setItem(
    KEYS.setup,
    JSON.stringify({
      title: 'x'.repeat(500),
      minutes: 9999,
      hostKey: HOST_KEY,
      picks: [null, 7, { name: 9 }, { name: '' }, { name: 'Thicket', extra: TOKEN }, { libraryId: '../1', name: 'Bad id' }, { libraryId: 12, name: 'Number id' }, { libraryId: '12', name: 'Lantern', owner: 4 }],
      recent: [{ name: 'Typed' }, { libraryId: '12', name: 'Lantern', owner: 'Rook' }, { libraryId: '12', name: 'Lantern again', owner: 'Rook' }],
    }),
  );
  assert.deepEqual(store.setup(), {
    title: '',
    minutes: 50,
    picks: [{ name: 'Thicket' }, { libraryId: '12', name: 'Lantern', owner: '' }],
    recent: [{ libraryId: '12', name: 'Lantern', owner: 'Rook' }],
  });
  // What is written is the checked copy: a key or token riding along never reaches storage.
  store.setSetup({ ...SETUP, hostKey: HOST_KEY, picks: [{ name: 'Thicket', token: TOKEN } as never] } as never);
  assert.ok(!local.dump().includes(HOST_KEY) && !local.dump().includes(TOKEN));
  assert.deepEqual(store.setup()?.picks, [{ name: 'Thicket' }]);
  store.setSetup('junk' as never);
  assert.equal(local.getItem(KEYS.setup), null, 'a value that is no setup removes the key');
  // The caps: 12 Cubes picked, 12 kept as recent.
  const many = Array.from({ length: 30 }, (_, n) => ({ libraryId: String(n + 1), name: `Cube ${n + 1}`, owner: '' }));
  store.setSetup({ title: '', minutes: 10, picks: many, recent: many });
  assert.equal(store.setup()?.picks.length, 12);
  assert.equal(store.setup()?.recent.length, KEEP.recent);
  assert.equal(store.setup()?.minutes, 10);
});

test('the setup lives in memory when storage is blocked', () => {
  const store = openStore(BLOCKED, BLOCKED, () => T0);
  store.setSetup(SETUP);
  assert.deepEqual(store.setup(), SETUP);
  assert.equal(store.hasSetup(), true);
});

test('host links on this device: slugs and public titles, seen newest first, never a token', () => {
  const { store } = world();
  assert.deepEqual(store.hostLinks(), []);
  const third = slugNumber(3);
  store.setHostToken(third, TOKEN);
  store.setHostToken(SLUG, TOKEN);
  store.setHostToken(OTHER, TOKEN_2);
  store.remember(entry(SLUG, T0 - 5, { title: 'Older night', status: 'closed' }));
  store.remember(entry(OTHER, T0, { title: 'Newer night' }));
  store.remember(entry(slugNumber(4), T0 + 9, { title: 'Not hosted here' }));
  assert.deepEqual(store.hostLinks(), [
    { slug: OTHER, title: 'Newer night', status: 'live', seenAt: T0 },
    { slug: SLUG, title: 'Older night', status: 'closed', seenAt: T0 - 5 },
    { slug: third, title: null, status: null, seenAt: null },
  ]);
  assert.ok(!JSON.stringify(store.hostLinks()).includes(TOKEN) && !JSON.stringify(store.hostLinks()).includes(TOKEN_2));
  store.forgetHost(OTHER);
  assert.deepEqual(store.hostLinks().map((link) => link.slug), [SLUG, third]);
});

test('hidden flags are kept per draft: log ids only, checked, the newest 60, gone with the host link', () => {
  const { store, local } = world();
  assert.deepEqual(store.flagsHidden(SLUG), []);
  store.hideFlag(SLUG, '41');
  store.hideFlag(SLUG, '57');
  store.hideFlag(SLUG, '41');
  store.hideFlag(OTHER, '8');
  assert.deepEqual(store.flagsHidden(SLUG), ['57', '41'], 'each key once, the last hidden last');
  assert.deepEqual(store.flagsHidden(OTHER), ['8']);
  assert.equal(local.getItem(KEYS.flags(SLUG)), JSON.stringify(['57', '41']));
  assert.equal(KEYS.flags(SLUG), `ludarium.drafts.flags.${SLUG}`);
  // Only short ids go in: never a token, a sentence or a key from another shape.
  for (const bad of ['', 'a b', TOKEN + TOKEN, '<b>', 'x'.repeat(65)]) store.hideFlag(SLUG, bad);
  store.hideFlag('not a slug', '1');
  assert.deepEqual(store.flagsHidden(SLUG), ['57', '41']);
  assert.deepEqual(store.flagsHidden('not a slug'), []);
  // What is read back is checked too.
  local.setItem(KEYS.flags(SLUG), JSON.stringify(['9', 7, null, 'a b', '9', { id: '3' }, '12']));
  assert.deepEqual(store.flagsHidden(SLUG), ['9', '12']);
  local.setItem(KEYS.flags(SLUG), '{not json');
  assert.deepEqual(store.flagsHidden(SLUG), []);
  for (let n = 1; n <= KEEP.flags + 5; n += 1) store.hideFlag(SLUG, String(n));
  assert.equal(store.flagsHidden(SLUG).length, KEEP.flags);
  assert.equal(store.flagsHidden(SLUG)[0], '6', 'the oldest fall off');
  assert.equal(store.flagsHidden(SLUG).at(-1), String(KEEP.flags + 5));
  store.setHostToken(SLUG, TOKEN);
  store.forgetHost(SLUG);
  assert.deepEqual(store.flagsHidden(SLUG), [], 'forgetting the host link forgets its hidden flags');
  assert.equal(local.getItem(KEYS.flags(SLUG)), null);
  assert.deepEqual(store.flagsHidden(OTHER), ['8'], 'another draft keeps its own');
});

test('hidden flags live in memory when storage is blocked', () => {
  const store = openStore(null, null, () => T0);
  store.hideFlag(SLUG, '41');
  assert.deepEqual(store.flagsHidden(SLUG), ['41']);
});

test('the big screen door round trips in the tab tier only, under the key the spec names', () => {
  const { local, session, store } = world();
  assert.equal(store.screenDoor(SLUG), null);
  store.setScreenDoor(SLUG, { key: KEY, code: 'B7KQ2' });
  assert.deepEqual(store.screenDoor(SLUG), { key: KEY, code: 'B7KQ2' });
  assert.equal(KEYS.screen(SLUG), `ludarium.drafts.screen.${SLUG}`);
  assert.equal(session.getItem(KEYS.screen(SLUG)), JSON.stringify({ key: KEY, code: 'B7KQ2' }));
  assert.equal(local.dump(), '', 'nothing of the door reaches lasting storage');
  // A typed code has no key.
  store.setScreenDoor(OTHER, { key: null, code: 'b7kq2' });
  assert.deepEqual(store.screenDoor(OTHER), { key: null, code: 'B7KQ2' }, 'the code is cleaned on the way in');
  assert.ok(!local.dump().includes('B7KQ2') && !local.dump().includes(KEY));
  // It is its own key: the player door of the same draft is untouched, and so is the other way round.
  assert.equal(store.door(SLUG), null);
  store.setDoor(SLUG, { code: 'M4T8W' });
  assert.deepEqual(store.screenDoor(SLUG), { key: KEY, code: 'B7KQ2' });
  store.clearDoor(SLUG);
  assert.deepEqual(store.screenDoor(SLUG), { key: KEY, code: 'B7KQ2' });
  store.clearScreenDoor(SLUG);
  assert.equal(store.screenDoor(SLUG), null);
  assert.equal(session.getItem(KEYS.screen(SLUG)), null);
  assert.deepEqual(store.screenDoor(OTHER), { key: null, code: 'B7KQ2' }, 'another draft keeps its own');
});

test('a big screen door of the wrong shape is never kept and never read', () => {
  const { session, store } = world();
  const bad: unknown[] = [
    null,
    'B7KQ2',
    [],
    {},
    { key: KEY },
    { key: KEY, code: '' },
    { key: KEY, code: 'no' },
    { key: 'short', code: 'B7KQ2' },
    { key: 7, code: 'B7KQ2' },
    { key: TOKEN, code: 'B7KQ2' },
    { key: null, code: '<b>' },
  ];
  for (const door of bad) {
    store.setScreenDoor(SLUG, door as ScreenDoor);
    assert.equal(store.screenDoor(SLUG), null, JSON.stringify(door));
    assert.equal(session.getItem(KEYS.screen(SLUG)), null, JSON.stringify(door));
    session.setItem(KEYS.screen(SLUG), JSON.stringify(door));
    assert.equal(store.screenDoor(SLUG), null, `read back: ${JSON.stringify(door)}`);
    session.removeItem(KEYS.screen(SLUG));
  }
  session.setItem(KEYS.screen(SLUG), '{not json');
  assert.equal(store.screenDoor(SLUG), null);
  // Extra fields are dropped on the way in, so nothing rides along with the door.
  store.setScreenDoor(SLUG, { key: KEY, code: 'B7KQ2', hostToken: TOKEN } as ScreenDoor);
  assert.equal(session.getItem(KEYS.screen(SLUG)), JSON.stringify({ key: KEY, code: 'B7KQ2' }));
  store.setScreenDoor('not a slug', { key: KEY, code: 'B7KQ2' });
  assert.equal(store.screenDoor('not a slug'), null);
  store.clearScreenDoor('not a slug');
});

test('forgetting a draft, or pruning its old record, drops the big screen door with it', () => {
  const { session, store, clock } = world();
  store.remember(entry(SLUG, T0));
  store.setScreenDoor(SLUG, { key: KEY, code: 'B7KQ2' });
  store.forget(SLUG);
  assert.equal(store.screenDoor(SLUG), null);
  assert.equal(session.getItem(KEYS.screen(SLUG)), null);
  // A closed record that ages out takes its screen door along.
  store.remember(entry(OTHER, T0, { status: 'closed' }));
  store.setScreenDoor(OTHER, { key: null, code: 'B7KQ2' });
  clock.now = T0 + (KEEP.recordDays + 1) * DAY;
  assert.deepEqual(store.mine(), []);
  assert.equal(store.screenDoor(OTHER), null);
  // Forgetting only the host link leaves the screen door: it is not a host power.
  clock.now = T0;
  store.setHostToken(SLUG, TOKEN);
  store.setScreenDoor(SLUG, { key: KEY, code: 'B7KQ2' });
  store.forgetHost(SLUG);
  assert.deepEqual(store.screenDoor(SLUG), { key: KEY, code: 'B7KQ2' });
});

test('the big screen door lives in memory when storage is blocked', () => {
  const store = openStore(BLOCKED, BLOCKED, () => T0);
  store.setScreenDoor(SLUG, { key: KEY, code: 'B7KQ2' });
  assert.deepEqual(store.screenDoor(SLUG), { key: KEY, code: 'B7KQ2' });
  store.clearScreenDoor(SLUG);
  assert.equal(store.screenDoor(SLUG), null);
});
