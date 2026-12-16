// What the Cube drafts pages keep on a device, behind one small interface: host tokens, My drafts, the saved name,
// the door, the big screen's door, unsent writes in two tiers, prefs, the last setup of the create page and the ping that wakes other tabs. Storage and the clock are passed
// in, so this runs in Node tests. When a storage is missing or throws, that tier lives in memory for the life of
// the page. Everything read back is checked before it is used, since any script on the origin can write here.
// Spec: docs/drafts/PAGES.md sections 2.4, 6.4, 7.1 and 15.
import { cleanDoorCode, isActionId, isDoorKey, isSlug, isToken } from '../codes.ts';
import { DRAFT_LIMITS } from '../shared.ts';
import type { DraftStatus } from '../shared.ts';
import { cleanText } from '../validate.ts';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type Door = { key: string } | { code: string };
/** M3. The big screen's own door: the code it shows, and the key behind its QR, or null when only a code was typed. */
export type ScreenDoor = { key: string | null; code: string };
export type MineEntry = { slug: string; title: string; handle: string | null; host: boolean; status: DraftStatus; seenAt: number };
/** `holdId` is `me.holdId` at the tap, and null for host and create writes. */
export type StoredWrite = {
  id: string;
  route: 'player' | 'host' | 'create';
  kind: string;
  body: Record<string, unknown>;
  label: string;
  bornAt: number;
  holdId: string | null;
};
/** One host link this device holds, for "Your host links on this device". Never the token. Title and status come from My drafts, or null. */
export type HostLinkEntry = { slug: string; title: string | null; status: DraftStatus | null; seenAt: number | null };
/** One Cube pick of a saved setup: from the Library, or by a typed name. The same shape as `NewPick` in model.ts. */
export type SetupPick = { libraryId: string; name: string; owner: string } | { name: string };
/** The last setup of the create page: public things only, never the host key. `recent` holds Library picks only. */
export type Setup = { title: string; minutes: number; picks: SetupPick[]; recent: SetupPick[] };
export type Prefs = { wake: boolean; startTimer: boolean; draftMinutes: number; installHiddenUntil: number; seatSeen: string[] };
export type Store = {
  /** False when localStorage is blocked. */
  readonly lasting: boolean;
  hostToken(slug: string): string | null;
  setHostToken(slug: string, token: string): void;
  forgetHost(slug: string): void;
  hostSlugs(): string[];
  /** Every host link this device holds, with what My drafts knows about each: seen entries newest first, then the rest. */
  hostLinks(): HostLinkEntry[];
  mine(): MineEntry[];
  remember(entry: MineEntry): void;
  forget(slug: string): void;
  savedName(): string | null;
  saveName(handle: string): void;
  door(slug: string): Door | null;
  setDoor(slug: string, door: Door): void;
  clearDoor(slug: string): void;
  /** The lasting tier. */
  outbox(slug: string, page: 'player' | 'host'): StoredWrite[];
  setOutbox(slug: string, page: 'player' | 'host', writes: StoredWrite[]): void;
  /** The tab tier: join and reattach. */
  pending(slug: string): StoredWrite | null;
  setPending(slug: string, write: StoredWrite | null): void;
  /** The tab tier: create, which has no key. */
  creating(): StoredWrite | null;
  setCreating(write: StoredWrite | null): void;
  prefs(): Prefs;
  setPrefs(prefs: Prefs): void;
  /** The last setup (`ludarium.drafts.setup`), checked, or null for none. */
  setup(): Setup | null;
  /** Keeps the setup, checked on the way in. Null, or a value that is no setup, removes the key. */
  setSetup(setup: Setup | null): void;
  /** True when "Use my last setup" has something to fill: a saved title or at least one saved Cube pick. */
  hasSetup(): boolean;
  ping(slug: string): void;
  /**
   * M2. The flagged reports a host marked "Looks right" on this device, for one draft: flag keys (log ids) only,
   * oldest first. Never a token, a name or a result.
   */
  flagsHidden(slug: string): string[];
  /** Adds one flag key to that list. A key that is not a short id is not kept. */
  hideFlag(slug: string, key: string): void;
  /** M3. The big screen's door for one draft (`ludarium.drafts.screen.<slug>`), checked, or null. The tab tier only. */
  screenDoor(slug: string): ScreenDoor | null;
  /** Keeps the big screen's door in the tab tier, checked on the way in. A door that fails its check is not kept. */
  setScreenDoor(slug: string, door: ScreenDoor): void;
  clearScreenDoor(slug: string): void;
};

/** Every key this module writes. Per-draft keys end in the slug. */
export const KEYS = {
  mine: 'ludarium.drafts.mine',
  hosts: 'ludarium.drafts.hosts',
  name: 'ludarium.drafts.name',
  prefs: 'ludarium.drafts.prefs',
  setup: 'ludarium.drafts.setup',
  creating: 'ludarium.drafts.creating',
  host: (slug: string): string => `ludarium.drafts.host.${slug}`,
  door: (slug: string): string => `ludarium.drafts.door.${slug}`,
  outbox: (slug: string, page: 'player' | 'host'): string => `ludarium.drafts.outbox.${slug}.${page}`,
  pending: (slug: string): string => `ludarium.drafts.pending.${slug}`,
  ping: (slug: string): string => `ludarium.drafts.ping.${slug}`,
  flags: (slug: string): string => `ludarium.drafts.flags.${slug}`,
  screen: (slug: string): string => `ludarium.drafts.screen.${slug}`,
} as const;

/** The limits of what is kept. */
export const KEEP = {
  /** Entries in My drafts. */
  mine: 20,
  /** Days a closed or frozen entry stays after it was last seen. */
  recordDays: 60,
  /** Writes in one outbox. */
  outbox: 40,
  /** Drafts whose seat reveal has played. */
  seatSeen: 40,
  /** Library picks kept for "Picked here before". */
  recent: 12,
  /** Flag keys kept for one draft; the oldest fall off. */
  flags: 60,
} as const;

/** What prefs read as before anyone changes them. */
export const DEFAULT_PREFS: Prefs = { wake: false, startTimer: false, draftMinutes: 60, installHiddenUntil: 0, seatSeen: [] };

/** Draft clock presets, in minutes (section 4.6). */
const DRAFT_MINUTES: readonly number[] = [45, 60, 75, 90];
/**
 * Body fields that never reach lasting storage. A write that holds one is left out of an outbox, and the create
 * write loses its key and its human check before it is kept in the tab.
 */
const LASTING_BANNED: readonly string[] = ['deviceToken', 'hostToken', 'hostKey', 'turnstileToken', 'token'];
const CREATE_STRIPPED: readonly string[] = ['hostKey', 'turnstileToken'];
/**
 * The only writes an outbox keeps, by page (section 6.4, the lasting tier). Every other write must not outlive the
 * tab, so the store refuses it whoever asks.
 */
const LASTING_KINDS: Readonly<Record<'player' | 'host', readonly string[]>> = { player: ['ballot', 'report', 'drop'], host: ['set-result'] };
/** The only writes the tab tier keeps for a draft: the two that carry a device token. */
const TAB_KINDS: readonly string[] = ['join', 'reattach'];
const DAY_MS = 86_400_000;
const STATUSES: readonly string[] = ['live', 'closed', 'frozen'];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A flag key as host-log.ts makes it: a short run of letters, digits and a few marks. Checked on the way in and out. */
const FLAG_KEY = /^[A-Za-z0-9._:-]{1,64}$/;

/** A stored list of flag keys, checked: each key once, the newest `KEEP.flags`. */
function readFlags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const keys = value.filter((item): item is string => typeof item === 'string' && FLAG_KEY.test(item));
  return [...new Set(keys)].slice(-KEEP.flags);
}

/** One storage tier that never throws. */
type Tier = { readonly real: boolean; get(key: string): string | null; set(key: string, value: string): void; remove(key: string): void };

/** A tier in memory, for a blocked or missing storage. It lasts as long as the page. */
function memoryTier(): Tier {
  const map = new Map<string, string>();
  return {
    real: false,
    get: (key) => map.get(key) ?? null,
    set: (key, value) => void map.set(key, value),
    remove: (key) => void map.delete(key),
  };
}

/**
 * A tier over a real storage, or memory when the storage is missing or a first write to it throws (private modes
 * and blocked storage do that). A later failure, such as a full storage, keeps that one value in memory for the
 * visit and loses nothing else.
 */
function openTier(storage: StorageLike | null): Tier {
  if (storage === null) return memoryTier();
  try {
    const probe = 'ludarium.drafts.probe';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
  } catch {
    return memoryTier();
  }
  // What a failed write would have stored. The page reads it back for the rest of this visit.
  const unsaved = new Map<string, string>();
  return {
    real: true,
    get(key) {
      const held = unsaved.get(key);
      if (held !== undefined) return held;
      try {
        return storage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        storage.setItem(key, value);
        unsaved.delete(key);
      } catch {
        // A full storage. The value lives in memory for this visit; the copy in storage stays as it was.
        unsaved.set(key, value);
      }
    },
    remove(key) {
      unsaved.delete(key);
      try {
        storage.removeItem(key);
      } catch {
        // Nothing to do.
      }
    },
  };
}

/** Stored JSON, or null for none or for text that does not parse. */
function readJson(tier: Tier, key: string): unknown {
  const text = tier.get(key);
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** True when any level of the value holds one of the named fields. */
function holdsField(value: unknown, fields: readonly string[], depth = 0): boolean {
  if (depth > 6 || typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return value.some((item) => holdsField(item, fields, depth + 1));
  return Object.entries(value).some(([key, inner]) => fields.includes(key) || holdsField(inner, fields, depth + 1));
}

/** A stored write, checked field by field; null when any part is off. */
function readWrite(value: unknown): StoredWrite | null {
  if (!isRecord(value)) return null;
  const { id, route, kind, body, label, bornAt, holdId } = value;
  if (!isActionId(id)) return null;
  if (route !== 'player' && route !== 'host' && route !== 'create') return null;
  if (typeof kind !== 'string' || kind === '' || kind.length > 40) return null;
  if (!isRecord(body)) return null;
  if (typeof label !== 'string' || label.length > 200) return null;
  if (typeof bornAt !== 'number' || !Number.isFinite(bornAt)) return null;
  if (holdId !== null && typeof holdId !== 'string') return null;
  return { id, route, kind, body, label, bornAt, holdId };
}

/** A My drafts entry, checked; null when any part is off. */
function readEntry(value: unknown): MineEntry | null {
  if (!isRecord(value)) return null;
  const { slug, title, handle, host, status, seenAt } = value;
  if (!isSlug(slug) || typeof title !== 'string' || title.length > 200) return null;
  if (handle !== null && (typeof handle !== 'string' || handle.length > 100)) return null;
  if (typeof host !== 'boolean' || typeof status !== 'string' || !STATUSES.includes(status)) return null;
  if (typeof seenAt !== 'number' || !Number.isFinite(seenAt)) return null;
  return { slug, title, handle, host, status: status as DraftStatus, seenAt };
}

/** True for a write an outbox of this page may keep: its own route, a lasting kind, and no secret in the body. */
function lasts(write: StoredWrite, page: 'player' | 'host'): boolean {
  return write.route === page && LASTING_KINDS[page]?.includes(write.kind) === true && !holdsField(write.body, LASTING_BANNED);
}

/** True for a write the tab tier may keep for a draft: a join or a reattach on the player route. */
const waits = (write: StoredWrite): boolean => write.route === 'player' && TAB_KINDS.includes(write.kind);

function readDoor(value: unknown): Door | null {
  if (!isRecord(value)) return null;
  if (isDoorKey(value.key)) return { key: value.key };
  const code = cleanDoorCode(value.code);
  return code === null ? null : { code };
}

/** A stored big screen door, checked: a clean code, and a door key or null. Anything else reads as none. */
function readScreenDoor(value: unknown): ScreenDoor | null {
  if (!isRecord(value)) return null;
  const code = cleanDoorCode(value.code);
  if (code === null) return null;
  if (value.key === null || value.key === undefined) return { key: null, code };
  return isDoorKey(value.key) ? { key: value.key, code } : null;
}

function readPrefs(value: unknown): Prefs {
  if (!isRecord(value)) return { ...DEFAULT_PREFS, seatSeen: [] };
  const seen = Array.isArray(value.seatSeen) ? value.seatSeen.filter(isSlug) : [];
  return {
    wake: typeof value.wake === 'boolean' ? value.wake : DEFAULT_PREFS.wake,
    startTimer: typeof value.startTimer === 'boolean' ? value.startTimer : DEFAULT_PREFS.startTimer,
    draftMinutes: typeof value.draftMinutes === 'number' && DRAFT_MINUTES.includes(value.draftMinutes) ? value.draftMinutes : DEFAULT_PREFS.draftMinutes,
    installHiddenUntil:
      typeof value.installHiddenUntil === 'number' && Number.isFinite(value.installHiddenUntil) && value.installHiddenUntil > 0
        ? value.installHiddenUntil
        : DEFAULT_PREFS.installHiddenUntil,
    seatSeen: [...new Set(seen)].slice(-KEEP.seatSeen),
  };
}

/** A Library id as the Library route gives it: a short run of letters, digits, hyphens or underscores. */
const LIBRARY_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** The longest owner name kept with a pick. */
const OWNER_MAX = 80;

/** One stored pick, checked; null when any part is off. */
function readPick(value: unknown): SetupPick | null {
  if (!isRecord(value)) return null;
  const name = cleanText(value.name, DRAFT_LIMITS.cubeName);
  if (name === null || name === '') return null;
  if (value.libraryId === undefined) return { name };
  if (typeof value.libraryId !== 'string' || !LIBRARY_ID.test(value.libraryId)) return null;
  return { libraryId: value.libraryId, name, owner: cleanText(value.owner, OWNER_MAX) ?? '' };
}

/** A stored setup, checked field by field. A pick that fails is dropped; a title or round length that fails reads as the default. */
function readSetup(value: unknown): Setup | null {
  if (!isRecord(value)) return null;
  const picks: SetupPick[] = [];
  for (const item of Array.isArray(value.picks) ? value.picks : []) {
    const pick = readPick(item);
    if (pick !== null) picks.push(pick);
  }
  const recent: SetupPick[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(value.recent) ? value.recent : []) {
    const pick = readPick(item);
    if (pick === null || !('libraryId' in pick) || seen.has(pick.libraryId)) continue;
    seen.add(pick.libraryId);
    recent.push(pick);
  }
  const range = DRAFT_LIMITS.roundMinutes;
  const minutes = typeof value.minutes === 'number' && Number.isInteger(value.minutes) && value.minutes >= range.min && value.minutes <= range.max ? value.minutes : range.default;
  return { title: cleanText(value.title, DRAFT_LIMITS.title) ?? '', minutes, picks: picks.slice(0, DRAFT_LIMITS.cubes), recent: recent.slice(0, KEEP.recent) };
}

/**
 * Opens the store. `local` is localStorage and `session` is sessionStorage, or null where there is none. `now`
 * gives the time for pruning and the ping. A slug that is not a slug reads as nothing and writes nothing.
 */
export function openStore(local: StorageLike | null, session: StorageLike | null, now: () => number): Store {
  const lastingTier = openTier(local);
  const tabTier = openTier(session);

  function readHostIndex(): string[] {
    const value = readJson(lastingTier, KEYS.hosts);
    return Array.isArray(value) ? [...new Set(value.filter(isSlug))] : [];
  }

  function readMine(): MineEntry[] {
    const value = readJson(lastingTier, KEYS.mine);
    if (!Array.isArray(value)) return [];
    const bySlug = new Map<string, MineEntry>();
    for (const item of value) {
      const entry = readEntry(item);
      if (entry !== null && !bySlug.has(entry.slug)) bySlug.set(entry.slug, entry);
    }
    return [...bySlug.values()];
  }

  function writeMine(entries: readonly MineEntry[]): void {
    if (entries.length === 0) lastingTier.remove(KEYS.mine);
    else lastingTier.set(KEYS.mine, JSON.stringify(entries));
  }

  /** Newest first, then by slug so the order never depends on how the list was stored. */
  const newestFirst = (a: MineEntry, b: MineEntry): number => b.seenAt - a.seenAt || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);

  function dropHost(slug: string): void {
    lastingTier.remove(KEYS.host(slug));
    lastingTier.remove(KEYS.outbox(slug, 'host'));
    lastingTier.remove(KEYS.flags(slug));
    const index = readHostIndex().filter((item) => item !== slug);
    if (index.length === 0) lastingTier.remove(KEYS.hosts);
    else lastingTier.set(KEYS.hosts, JSON.stringify(index));
  }

  /** Everything this device holds about one draft, but its My drafts entry. */
  function dropDraft(slug: string): void {
    dropHost(slug);
    lastingTier.remove(KEYS.outbox(slug, 'player'));
    lastingTier.remove(KEYS.ping(slug));
    tabTier.remove(KEYS.door(slug));
    tabTier.remove(KEYS.pending(slug));
    tabTier.remove(KEYS.screen(slug));
  }

  const store: Store = {
    lasting: lastingTier.real,

    hostToken(slug) {
      if (!isSlug(slug)) return null;
      const token = lastingTier.get(KEYS.host(slug));
      return isToken(token) ? token : null;
    },

    setHostToken(slug, token) {
      if (!isSlug(slug) || !isToken(token)) return;
      lastingTier.set(KEYS.host(slug), token);
      const index = readHostIndex();
      if (!index.includes(slug)) lastingTier.set(KEYS.hosts, JSON.stringify([...index, slug]));
      const entries = readMine();
      const entry = entries.find((item) => item.slug === slug);
      if (entry !== undefined && !entry.host) {
        entry.host = true;
        writeMine(entries);
      }
    },

    forgetHost(slug) {
      if (!isSlug(slug)) return;
      dropHost(slug);
      const entries = readMine();
      const entry = entries.find((item) => item.slug === slug);
      if (entry !== undefined && entry.host) {
        entry.host = false;
        writeMine(entries);
      }
    },

    hostSlugs() {
      return readHostIndex().filter((slug) => isToken(lastingTier.get(KEYS.host(slug))));
    },

    hostLinks() {
      const known = new Map(readMine().map((entry) => [entry.slug, entry]));
      const links = store.hostSlugs().map((slug): HostLinkEntry => {
        const entry = known.get(slug);
        return entry === undefined ? { slug, title: null, status: null, seenAt: null } : { slug, title: entry.title, status: entry.status, seenAt: entry.seenAt };
      });
      // Seen entries newest first; a link with no My drafts entry keeps its stored order after them.
      return links
        .map((link, at) => ({ link, at }))
        .sort((a, b) => (b.link.seenAt ?? -Infinity) - (a.link.seenAt ?? -Infinity) || a.at - b.at)
        .map((item) => item.link);
    },

    mine() {
      const cutoff = now() - KEEP.recordDays * DAY_MS;
      const all = readMine();
      const kept = all.filter((entry) => entry.status === 'live' || entry.seenAt >= cutoff);
      if (kept.length !== all.length) {
        for (const entry of all) if (!kept.includes(entry)) dropDraft(entry.slug);
        writeMine(kept);
      }
      // The host mark follows the token, so "Host" never shows for a link this device has forgotten.
      return kept.sort(newestFirst).map((entry) => ({ ...entry, host: store.hostToken(entry.slug) !== null }));
    },

    remember(entry) {
      const clean = readEntry(entry);
      if (clean === null) return;
      const rest = readMine().filter((item) => item.slug !== clean.slug);
      const sorted = [clean, ...rest].sort(newestFirst);
      // An entry pushed off the list keeps its host link, which the host page lists by itself.
      for (const cut of sorted.slice(KEEP.mine)) lastingTier.remove(KEYS.outbox(cut.slug, 'player'));
      writeMine(sorted.slice(0, KEEP.mine));
    },

    forget(slug) {
      if (!isSlug(slug)) return;
      dropDraft(slug);
      writeMine(readMine().filter((item) => item.slug !== slug));
    },

    savedName() {
      const name = lastingTier.get(KEYS.name);
      return name !== null && name !== '' && name.length <= 100 ? name : null;
    },

    saveName(handle) {
      if (typeof handle !== 'string' || handle === '' || handle.length > 100) return;
      lastingTier.set(KEYS.name, handle);
    },

    door(slug) {
      return isSlug(slug) ? readDoor(readJson(tabTier, KEYS.door(slug))) : null;
    },

    setDoor(slug, door) {
      const clean = readDoor(door);
      if (!isSlug(slug) || clean === null) return;
      tabTier.set(KEYS.door(slug), JSON.stringify(clean));
    },

    clearDoor(slug) {
      if (isSlug(slug)) tabTier.remove(KEYS.door(slug));
    },

    outbox(slug, page) {
      if (!isSlug(slug) || (page !== 'player' && page !== 'host')) return [];
      const value = readJson(lastingTier, KEYS.outbox(slug, page));
      if (!Array.isArray(value)) return [];
      const writes: StoredWrite[] = [];
      for (const item of value) {
        const write = readWrite(item);
        if (write !== null && lasts(write, page)) writes.push(write);
      }
      return writes;
    },

    setOutbox(slug, page, writes) {
      if (!isSlug(slug) || (page !== 'player' && page !== 'host')) return;
      const clean: StoredWrite[] = [];
      for (const item of writes) {
        const write = readWrite(item);
        // A body with a token or a key never reaches lasting storage, whoever asks.
        if (write !== null && lasts(write, page)) clean.push(write);
      }
      if (clean.length === 0) lastingTier.remove(KEYS.outbox(slug, page));
      else lastingTier.set(KEYS.outbox(slug, page), JSON.stringify(clean.slice(-KEEP.outbox)));
    },

    pending(slug) {
      if (!isSlug(slug)) return null;
      const write = readWrite(readJson(tabTier, KEYS.pending(slug)));
      return write !== null && waits(write) ? write : null;
    },

    setPending(slug, write) {
      if (!isSlug(slug)) return;
      const clean = write === null ? null : readWrite(write);
      // Settled, or not a write: the key goes at once, and the device token with it.
      if (clean === null || !waits(clean)) tabTier.remove(KEYS.pending(slug));
      else tabTier.set(KEYS.pending(slug), JSON.stringify(clean));
    },

    creating() {
      const write = readWrite(readJson(tabTier, KEYS.creating));
      return write !== null && write.route === 'create' && !holdsField(write.body, CREATE_STRIPPED) ? write : null;
    },

    setCreating(write) {
      const clean = write === null ? null : readWrite(write);
      if (clean === null || clean.route !== 'create') {
        tabTier.remove(KEYS.creating);
        return;
      }
      const body: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(clean.body)) if (!CREATE_STRIPPED.includes(key)) body[key] = value;
      tabTier.set(KEYS.creating, JSON.stringify({ ...clean, body }));
    },

    prefs() {
      return readPrefs(readJson(lastingTier, KEYS.prefs));
    },

    setPrefs(prefs) {
      lastingTier.set(KEYS.prefs, JSON.stringify(readPrefs(prefs)));
    },

    setup() {
      return readSetup(readJson(lastingTier, KEYS.setup));
    },

    setSetup(setup) {
      const clean = setup === null ? null : readSetup(setup);
      if (clean === null) lastingTier.remove(KEYS.setup);
      else lastingTier.set(KEYS.setup, JSON.stringify(clean));
    },

    hasSetup() {
      const setup = store.setup();
      return setup !== null && (setup.title !== '' || setup.picks.length > 0);
    },

    ping(slug) {
      // Other tabs of this browser hear the storage event and poll at once. The value only has to change.
      if (isSlug(slug)) lastingTier.set(KEYS.ping(slug), String(now()));
    },

    flagsHidden(slug) {
      return isSlug(slug) ? readFlags(readJson(lastingTier, KEYS.flags(slug))) : [];
    },

    hideFlag(slug, key) {
      if (!isSlug(slug) || typeof key !== 'string' || !FLAG_KEY.test(key)) return;
      const keys = readFlags(readJson(lastingTier, KEYS.flags(slug))).filter((item) => item !== key);
      lastingTier.set(KEYS.flags(slug), JSON.stringify([...keys, key].slice(-KEEP.flags)));
    },

    screenDoor(slug) {
      return isSlug(slug) ? readScreenDoor(readJson(tabTier, KEYS.screen(slug))) : null;
    },

    setScreenDoor(slug, door) {
      const clean = readScreenDoor(door);
      if (!isSlug(slug) || clean === null) return;
      tabTier.set(KEYS.screen(slug), JSON.stringify(clean));
    },

    clearScreenDoor(slug) {
      if (isSlug(slug)) tabTier.remove(KEYS.screen(slug));
    },
  };
  return store;
}
