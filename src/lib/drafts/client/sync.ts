// The pure sync machine of the Cube drafts pages: a state, events in, effects out. It decides when to poll, when to
// fetch, which snapshot to show and what each answer does to a write. It reads no clock, draws no id and touches no
// network: every time comes in on the event, and `runner.ts` carries the effects out.
// Spec: docs/drafts/PAGES.md sections 6.2 to 6.5 and 15.
import type { ErrorAnswer, HostView, Snapshot } from '../shared.ts';
import { policyFor } from './actions.ts';
import type { Policy } from './actions.ts';
import { TIMING } from './app.ts';
import type { PageKind } from './app.ts';
import { addSample } from './clock.ts';
import type { Sample } from './clock.ts';
import { announce, podFixMark, removedLine } from './diff.ts';
import type { PodFix } from './diff.ts';
import type { Conn, Pending, Settled, Trouble } from './model.ts';
import type { StoredWrite } from './store.ts';
import { messageFor } from './text.ts';

// ---------- outcomes ----------

export type Outcome = { kind: 'ok'; body: unknown } | { kind: 'refused'; status: number; body: ErrorAnswer } | { kind: 'resting' } | { kind: 'net' };

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Turns every response into one of four outcomes. `drafts`: the answer carried `X-Drafts: 1`. Status 0 is a failed
 * fetch or a timeout. An answer without the header is `resting` whatever its status (rule R4). A 2xx whose body
 * did not read is `net`, so the request is tried again. A refusal whose body did not read keeps its status and
 * gets the code that status most plainly means.
 */
export function toOutcome(status: number, drafts: boolean, body: unknown): Outcome {
  if (status === 0) return { kind: 'net' };
  if (!drafts) return { kind: 'resting' };
  if (status >= 200 && status < 300) return isRecord(body) ? { kind: 'ok', body } : { kind: 'net' };
  if (isRecord(body) && typeof body.error === 'string') return { kind: 'refused', status, body: body as ErrorAnswer };
  return { kind: 'refused', status, body: { error: status === 404 ? 'gone' : 'unavailable' } };
}

// ---------- the state ----------

export type QueuedWrite = {
  /** The write's handle for its whole life: the action id drawn at the tap. A pod fix resend changes `body.actionId`, never this. */
  id: string;
  route: 'player' | 'host';
  kind: string;
  body: Record<string, unknown>;
  label: string;
  policy: Policy;
  /** Player writes: `me.holdId` at the tap; the write is dropped when the hold changes. Null for join and re-attach. */
  holdId: string | null;
  /** Pod fixes: up to 3 quiet resends, one spare id each. */
  fix: PodFix | null;
  mark: string | null;
  spareIds: string[];
  /** Pod fixes: quiet resends so far. Player writes: resends after 503 `busy` so far. */
  resends: number;
  bornAt: number;
  tries: number;
  /** Also holds the 1.2 s ranking delay. */
  nextAt: number;
  state: Pending['state'];
  ask: boolean;
  /** True when nobody waits on this write's promise: it came back from storage. Its refusal is said aloud. */
  orphan?: boolean;
};

export type SyncState = {
  slug: string;
  page: PageKind;
  snapshot: Snapshot | null;
  snapshotSentAt: number;
  hostPart: 'none' | 'live' | 'behind' | 'dead';
  trouble: Trouble | null;
  conn: Conn;
  misses: number;
  lastGoodAt: number | null;
  minPollMs: number;
  /** When the next poll is due; null while hidden, stopped, or while a GET is out. */
  wakeAt: number | null;
  visible: boolean;
  doorWatch: boolean;
  stopped: boolean;
  busy: { get: 'version' | 'snapshot' | null; write: string | null };
  outbox: QueuedWrite[];
  samples: Sample[];
  staleFires: number;
  /** The GET to send as soon as none is out. A wanted snapshot is never downgraded to a poll. */
  want: 'version' | 'snapshot' | null;
  /** When the last GET left, for the 2 second floor on polls at once. */
  getSentAt: number;
  /** When the host's Door tab next fetches the snapshot. */
  doorAt: number | null;
  /** This phone sent its own release or leave, so a null `me` is not "a host took this phone off". */
  selfLeft: boolean;
};

export type SyncEvent =
  | { type: 'start' | 'visible' | 'hidden' | 'online' | 'timer' | 'ping'; at: number }
  | { type: 'answer'; of: 'version' | 'snapshot' | 'write'; id?: string; outcome: Outcome; sentAt: number; at: number }
  | { type: 'write'; at: number; write: QueuedWrite }
  | { type: 'send-now' | 'discard'; id: string; at: number }
  | { type: 'door-watch'; on: boolean; at: number }
  | { type: 'forget-host'; at: number };

export type SyncEffect =
  | { type: 'get'; what: 'version' | 'snapshot'; host: boolean }
  | { type: 'post'; id: string; keepalive: boolean }
  | { type: 'timer'; at: number }
  | { type: 'save'; what: 'outbox' | 'mine' | 'pending' }
  | { type: 'forget-token' }
  | { type: 'ping' }
  | { type: 'settled'; id: string; result: Settled }
  | { type: 'draw' }
  | { type: 'say'; text: string; urgent: boolean };

// ---------- constants and words ----------

/** Polls at once (visible, online, a ping) are this far apart at least. */
const POLL_FLOOR_MS = 2_000;
/** The poll waits this long again while one of the page's writes is in flight. */
const WRITE_FIRST_MS = 1_000;
/** A player write is sent again after 503 `busy` this many times. */
const BUSY_RESENDS = 5;
/** A pod fix whose target did not change is sent again by itself this many times. */
const FIX_RESENDS = 3;
const JITTER_MS = 500;
/** The poll floor before the first answer names one. */
const FIRST_POLL_MS = 5_000;
/** Host actions the server decides fresh: stale means busy, not that the host must look again. */
const FRESH_HOST: readonly string[] = ['start-round', 'cohost', 'add-cube', 'add-player', 'remove-players'];
const DOOR_KINDS: readonly string[] = ['join', 'reattach'];
/** True for a player write that acts as whoever the cookie holds, so it must be tied to one hold. */
const needsHold = (write: { route: string; kind: string }): boolean => write.route === 'player' && !DOOR_KINDS.includes(write.kind);

/** The machine's own sentences. Server codes go through `messageFor` in text.ts. */
const SAY = {
  notSentYet: 'Not sent yet. Keep this page open.',
  notSent: 'Not sent. Try again.',
  busyFix: 'The draft is busy. Tap again.',
  busyFresh: 'The draft was busy. Tap again.',
  bug: 'That did not work. Nothing was changed.',
  crossSite: 'That did not work. Reload and try again.',
  hostLink: 'That host link does not work any more. The change may or may not have landed. The draft below shows which.',
  replaced: 'A newer ranking took its place.',
  discarded: 'Discarded.',
  frozen: 'This draft is a record now. Nothing more can change.',
  plain: 'That did not work.',
} as const;

const heldLine = (write: QueuedWrite): string => `Not sent: ${write.label}.`;
const notYouLine = (write: QueuedWrite): string => `Not sent: ${write.label}. This phone no longer holds that player.`;

/** The page's words for a refusal. A fault in the words never stops the machine. */
function wordsFor(refusal: ErrorAnswer, at: number): string {
  try {
    const text = messageFor(refusal, at);
    return typeof text === 'string' && text !== '' ? text : SAY.plain;
  } catch {
    return SAY.plain;
  }
}

/** Up to half a second, from the moment the wait starts. Devices get answers at different milliseconds, so their polls spread. */
const pollJitter = (at: number): number => Math.abs(Math.trunc(at)) % JITTER_MS;

/** Up to half a second, from the write's own random id and its try count. */
function writeJitter(write: QueuedWrite): number {
  let sum = write.tries * 131;
  for (let i = 0; i < write.id.length; i += 1) sum += write.id.charCodeAt(i) * (i + 1);
  return sum % JITTER_MS;
}

const tryWindow = (policy: Policy): number => (policy.tryFor === 'never' ? 0 : TIMING.tryForMs[policy.tryFor]);

// ---------- reading answers ----------

/** True for a body shaped like a snapshot of this draft. */
function isSnapshot(body: unknown, slug: string): body is Snapshot {
  if (!isRecord(body) || !Number.isInteger(body.version) || !isRecord(body.draft)) return false;
  return body.draft.slug === slug && typeof body.draft.status === 'string' && Array.isArray(body.players) && Array.isArray(body.pods);
}

const isWait = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** The big screen keeps only the door of a host part (section 6.1). */
function doorOnly(host: HostView): HostView {
  return { hostId: '', role: 'cohost', door: host.door, links: [], players: [], flights: [], seats: [], flags: [], log: [], trouble: 0 };
}

export function shouldAdopt(shown: { version: number; sentAt: number } | null, next: { version: number; sentAt: number }): boolean {
  if (shown === null) return true;
  return next.version > shown.version || (next.version === shown.version && next.sentAt > shown.sentAt);
}

// ---------- start ----------

export function initSync(opts: { slug: string; page: PageKind; hostToken: boolean; stored: StoredWrite[]; nowMs: number }): { state: SyncState; effects: SyncEffect[] } {
  const effects: SyncEffect[] = [];
  const outbox: QueuedWrite[] = [];
  const route = opts.page === 'player' ? 'player' : opts.page === 'host' ? 'host' : null;
  let dropped = false;
  const stored = [...opts.stored].sort((a, b) => Number(DOOR_KINDS.includes(b.kind)) - Number(DOOR_KINDS.includes(a.kind)) || a.bornAt - b.bornAt);
  for (const write of stored) {
    if (write.route !== route || outbox.some((one) => one.id === write.id)) continue;
    const policy = policyFor(write.route, write.kind);
    if (policy === null || !isRecord(write.body)) continue;
    // A stored player write that names no hold could be sent as someone else. It is never sent.
    if (needsHold(write) && write.holdId === null) continue;
    const old = opts.nowMs - write.bornAt >= tryWindow(policy);
    if (policy.tier === 'tab' && old) {
      dropped = true;
      continue;
    }
    const hold = policy.askAfterReload || old;
    outbox.push({
      id: write.id,
      route: write.route,
      kind: write.kind,
      body: write.body,
      label: write.label,
      policy,
      holdId: write.holdId,
      fix: null,
      mark: null,
      spareIds: [],
      resends: 0,
      bornAt: write.bornAt,
      tries: 0,
      nextAt: opts.nowMs,
      state: hold ? 'held' : 'queued',
      ask: hold,
      orphan: true,
    });
  }
  if (dropped) effects.push({ type: 'save', what: 'pending' });
  const state: SyncState = {
    slug: opts.slug,
    page: opts.page,
    snapshot: null,
    snapshotSentAt: 0,
    hostPart: opts.hostToken && (opts.page === 'host' || opts.page === 'screen') ? 'live' : 'none',
    trouble: null,
    conn: 'ok',
    misses: 0,
    lastGoodAt: null,
    minPollMs: FIRST_POLL_MS,
    wakeAt: null,
    visible: true,
    doorWatch: false,
    stopped: false,
    busy: { get: null, write: null },
    outbox,
    samples: [],
    staleFires: 0,
    want: null,
    getSentAt: Number.NEGATIVE_INFINITY,
    doorAt: null,
    selfLeft: false,
  };
  return { state, effects };
}

// ---------- the step ----------

/** One step's working copy and the effects so far. */
type Work = { s: SyncState; fx: SyncEffect[]; at: number };

const say = (w: Work, text: string, urgent: boolean): void => {
  w.fx.push({ type: 'say', text, urgent });
};

/** Queues the save for the tier a write is kept in. */
function saveFor(w: Work, write: QueuedWrite): void {
  const what = write.policy.tier === 'lasting' ? 'outbox' : write.policy.tier === 'tab' ? 'pending' : null;
  if (what !== null && !w.fx.some((effect) => effect.type === 'save' && effect.what === what)) w.fx.push({ type: 'save', what });
}

const replaceWrite = (w: Work, next: QueuedWrite): void => {
  w.s.outbox = w.s.outbox.map((one) => (one.id === next.id ? next : one));
};

/** Takes a write out of the outbox and tells whoever waits. */
function settle(w: Work, write: QueuedWrite, result: Settled): void {
  w.s.outbox = w.s.outbox.filter((one) => one.id !== write.id);
  if (w.s.busy.write === write.id) w.s.busy = { ...w.s.busy, write: null };
  saveFor(w, write);
  w.fx.push({ type: 'settled', id: write.id, result });
  if (write.orphan === true && !result.ok && result.status !== 0) say(w, `${heldLine(write)} ${result.message}`, true);
}

function refuse(w: Work, write: QueuedWrite, status: number, body: ErrorAnswer, message?: string): void {
  const result: Settled = { ok: false, status, error: body.error, answer: body, message: message ?? wordsFor(body, w.at) };
  if (body.from !== undefined) result.from = body.from;
  settle(w, write, result);
}

/** Settles every write left when the draft is gone or frozen. */
function refuseAll(w: Work, status: number, error: string, message: string): void {
  for (const write of [...w.s.outbox]) settle(w, write, { ok: false, status, error, answer: null, message });
}

/** A write stops trying by itself and waits for the person. */
function hold(w: Work, write: QueuedWrite, ask: boolean): void {
  replaceWrite(w, { ...write, state: 'held', ask });
  if (w.s.busy.write === write.id) w.s.busy = { ...w.s.busy, write: null };
  w.fx.push({ type: 'settled', id: write.id, result: { ok: false, status: 0, error: 'held', message: heldLine(write) } });
  say(w, heldLine(write), true);
}

/** A write that did not get through: wait and try again, or stop when its window has run out (section 6.4). */
function retryLater(w: Work, write: QueuedWrite, waitMs: number | null): void {
  if (w.at - write.bornAt >= tryWindow(write.policy)) {
    if (!write.policy.dropLate && (write.route === 'host' || write.policy.tier === 'lasting')) hold(w, write, true);
    else settle(w, write, { ok: false, status: 0, error: 'discarded', message: SAY.notSent });
    return;
  }
  const step = TIMING.backoffMs[Math.min(Math.max(write.tries, 1), TIMING.backoffMs.length) - 1];
  replaceWrite(w, { ...write, state: 'waiting', nextAt: w.at + (waitMs ?? step + writeJitter(write)) });
  if (write.tries === 1) say(w, SAY.notSentYet, true);
}

/** A drafts answer came back: the line is good. */
function good(w: Work): void {
  w.s.conn = 'ok';
  w.s.misses = 0;
  w.s.lastGoodAt = w.at;
  if (w.s.trouble === 'unavailable') w.s.trouble = null;
}

/** A 2xx drafts answer: drafts are set up at this address after all, so writes may go again. */
function working(w: Work): void {
  good(w);
  if (w.s.trouble === 'not-set-up' || w.s.trouble === 'preview') w.s.trouble = null;
}

/** A failed fetch or a timeout: count it, and after three say so. */
function miss(w: Work): void {
  w.s.misses += 1;
  if (w.s.misses >= 3) w.s.conn = 'reconnecting';
  else if (w.s.conn === 'resting') w.s.conn = 'ok';
}

/** When the next poll is due after an answer at `w.at`. */
function schedulePoll(w: Work, waitMs?: number): void {
  // The timer starts over, so a poll that was waiting behind a write is not owed any more.
  if (w.s.want === 'version') w.s.want = null;
  if (w.s.stopped || !w.s.visible) {
    w.s.wakeAt = null;
    return;
  }
  const closed = w.s.snapshot !== null && w.s.snapshot.draft.status !== 'live';
  const slow = closed || w.s.trouble === 'not-set-up' || w.s.trouble === 'preview';
  w.s.wakeAt = w.at + (waitMs ?? Math.max(w.s.minPollMs, slow ? TIMING.restMs : 0) + pollJitter(w.at));
}

function wantSnapshot(w: Work): void {
  if (!w.s.stopped) w.s.want = 'snapshot';
}

/** The draft is gone: stop for good, and forget the list entry and any host token (section 6.2, rule 9). */
function gone(w: Work): void {
  w.s.trouble = 'gone';
  w.s.stopped = true;
  w.s.wakeAt = null;
  w.s.want = null;
  w.s.doorAt = null;
  refuseAll(w, 404, 'gone', wordsFor({ error: 'gone' }, w.at));
  w.fx.push({ type: 'forget-token' }, { type: 'save', what: 'mine' });
}

/**
 * Shows a snapshot when the rules allow it (rule R1 and section 6.3). Answers true when it was adopted. A clock
 * sample is taken either way. Never mixes parts of two answers: the snapshot is kept whole or not at all.
 */
function adopt(w: Work, body: unknown, sentAt: number): boolean {
  const s = w.s;
  if (!isSnapshot(body, s.slug)) return false;
  s.samples = addSample(s.samples, { sentAt, gotAt: w.at, now: body.now });
  if (isWait(body.minPollMs) && body.minPollMs > 0) s.minPollMs = body.minPollMs;
  const shown = s.snapshot === null ? null : { version: s.snapshot.version, sentAt: s.snapshotSentAt };
  if (!shouldAdopt(shown, { version: body.version, sentAt })) return false;

  // The write answer's own fields are not part of the snapshot.
  const { repeated: _repeated, notices: _notices, ...rest } = body as Snapshot & { repeated?: unknown; notices?: unknown };
  let next: Snapshot = rest;
  if (s.page === 'player' || s.page === 'new') {
    if (next.host !== null) next = { ...next, host: null };
  } else if (s.page === 'screen') {
    // Public data and the door only: the viewer's own part (a player cookie in this browser) is never kept here.
    if (next.host !== null || next.me !== null) next = { ...next, me: null, host: next.host === null ? null : doorOnly(next.host) };
  } else if (next.host !== null) {
    // A host part counts only while this page holds a live link: after a 401 or a forget it is dropped.
    if (s.hostPart === 'live' || s.hostPart === 'behind') s.hostPart = 'live';
    else next = { ...next, host: null };
  } else if ((s.hostPart === 'live' || s.hostPart === 'behind') && s.snapshot !== null && next.draft.status !== 'frozen') {
    // A host console never trades its host snapshot for a public one. Hold the controls and fetch with the header.
    s.hostPart = 'behind';
    wantSnapshot(w);
    return false;
  }

  const prev = s.snapshot;
  s.snapshot = next;
  s.snapshotSentAt = sentAt;

  // A write belongs to one hold (section 6.4): drop what was queued for anyone else.
  const holdId = next.me?.holdId ?? null;
  for (const write of [...s.outbox]) {
    if (!needsHold(write) || (write.holdId !== null && write.holdId === holdId) || write.state === 'sending') continue;
    settle(w, write, { ok: false, status: 0, error: 'not-you', message: notYouLine(write) });
    say(w, notYouLine(write), true);
  }
  if (!s.selfLeft) {
    const line = removedLine(prev, next);
    if (line !== null) say(w, line, true);
  }
  if (next.me !== null) s.selfLeft = false;

  const said = announce(prev, next, next.me?.playerId ?? null);
  for (const text of said.urgent) say(w, text, true);
  for (const text of said.polite) say(w, text, false);
  w.fx.push({ type: 'save', what: 'mine' });

  if (next.draft.status === 'frozen') {
    s.stopped = true;
    s.wakeAt = null;
    s.want = null;
    s.doorAt = null;
    refuseAll(w, 409, 'closed', SAY.frozen);
    w.fx.push({ type: 'forget-token' });
  }
  return true;
}

// ---------- answers to GETs ----------

function onGetAnswer(w: Work, event: Extract<SyncEvent, { type: 'answer' }>): void {
  const s = w.s;
  if (s.busy.get === event.of) s.busy = { ...s.busy, get: null };
  if (s.stopped) return;
  const outcome = event.outcome;
  if (outcome.kind === 'ok') {
    working(w);
    if (event.of === 'snapshot') {
      adopt(w, outcome.body, event.sentAt);
      if (s.doorWatch) s.doorAt = w.at + TIMING.doorRefreshMs;
    } else if (isRecord(outcome.body)) {
      const poll = outcome.body;
      s.samples = addSample(s.samples, { sentAt: event.sentAt, gotAt: w.at, now: poll.now });
      if (isWait(poll.minPollMs) && poll.minPollMs > 0) s.minPollMs = poll.minPollMs;
      // The poll only says "fetch" (rule R2): a higher version, or a status the row has not caught up with.
      const newer = typeof poll.version === 'number' && (s.snapshot === null || poll.version > s.snapshot.version);
      const moved = typeof poll.status === 'string' && s.snapshot !== null && poll.status !== s.snapshot.draft.status;
      if (newer || moved) wantSnapshot(w);
    }
    schedulePoll(w);
    return;
  }
  if (outcome.kind === 'refused') {
    const code = outcome.body.error;
    if (outcome.status === 404) {
      good(w);
      gone(w);
    } else if (outcome.status === 401) {
      good(w);
      // The host link is dead: fetch again with no header and show the public part (section 6.3).
      if (s.hostPart === 'live' || s.hostPart === 'behind') {
        s.hostPart = 'dead';
        if (s.snapshot !== null && s.snapshot.host !== null) s.snapshot = { ...s.snapshot, host: null };
        wantSnapshot(w);
      }
      schedulePoll(w);
    } else if (code === 'not-set-up' || code === 'preview') {
      good(w);
      s.trouble = code;
      schedulePoll(w);
    } else if (outcome.status === 429) {
      good(w);
      schedulePoll(w, isWait(outcome.body.retryAfterMs) ? Math.max(outcome.body.retryAfterMs, s.minPollMs) : TIMING.restMs);
    } else {
      if (s.snapshot === null) s.trouble = 'unavailable';
      miss(w);
      schedulePoll(w, TIMING.pollBackoffMs[Math.min(s.misses, TIMING.pollBackoffMs.length) - 1]);
    }
    return;
  }
  if (outcome.kind === 'resting') {
    s.conn = 'resting';
    schedulePoll(w, TIMING.restMs);
    return;
  }
  miss(w);
  schedulePoll(w, TIMING.pollBackoffMs[Math.min(s.misses, TIMING.pollBackoffMs.length) - 1]);
}

// ---------- answers to writes ----------

/** The 409 `stale` rules of section 6.5, after the attached snapshot was adopted. */
function onStale(w: Work, write: QueuedWrite, body: ErrorAnswer): void {
  const s = w.s;
  if (write.fix !== null && write.mark !== null && s.snapshot !== null) {
    if (podFixMark(s.snapshot, write.fix) !== write.mark) {
      // The target changed: stop, and the page shows what changed in words.
      refuse(w, write, 409, body);
      return;
    }
    if (write.resends < FIX_RESENDS && write.spareIds.length > 0) {
      const [actionId, ...spareIds] = write.spareIds;
      const resent: QueuedWrite = {
        ...write,
        body: Object.freeze({ ...write.body, actionId, seen: s.snapshot.version }),
        spareIds,
        resends: write.resends + 1,
        state: 'queued',
        nextAt: w.at,
      };
      replaceWrite(w, resent);
      saveFor(w, resent);
      return;
    }
    // Nothing about the target changed, so never "what changed".
    refuse(w, write, 409, { ...body, error: 'busy' }, SAY.busyFix);
    return;
  }
  if (write.kind === 'fire') s.staleFires += 1;
  refuse(w, write, 409, body, write.route === 'host' && FRESH_HOST.includes(write.kind) ? SAY.busyFresh : undefined);
}

function onWriteRefused(w: Work, write: QueuedWrite, status: number, body: ErrorAnswer, hasSnapshot: boolean): void {
  const s = w.s;
  const code = body.error;
  if (write.kind === 'fire' && code !== 'stale') s.staleFires = 0;
  if (status === 409) {
    if (!hasSnapshot) wantSnapshot(w);
    if (code === 'stale') onStale(w, write, body);
    else if (code === 'id-reused') {
      wantSnapshot(w);
      refuse(w, write, status, body, SAY.bug);
    } else refuse(w, write, status, body);
    return;
  }
  if (status === 503) {
    if (code === 'busy' && write.route === 'player') {
      if (write.resends < BUSY_RESENDS) {
        const waitMs = isWait(body.retryAfterMs) ? body.retryAfterMs : TIMING.backoffMs[0];
        replaceWrite(w, { ...write, state: 'waiting', resends: write.resends + 1, nextAt: w.at + waitMs });
      } else hold(w, { ...write, resends: 0 }, false);
    } else if (code === 'not-set-up' || code === 'preview') {
      s.trouble = code;
      refuse(w, write, status, body);
    } else retryLater(w, write, null);
    return;
  }
  if (status === 429) {
    const waitMs = body.retryAfterMs;
    if (DOOR_KINDS.includes(write.kind) && isWait(waitMs) && waitMs <= TIMING.autoRetryUnderMs) {
      // Wait with a visible countdown (`retryAt`), then send the same write again.
      replaceWrite(w, { ...write, state: 'waiting', nextAt: w.at + waitMs });
    } else refuse(w, write, status, body);
    return;
  }
  if (status === 400) {
    if (code === 'bad') {
      wantSnapshot(w);
      refuse(w, write, status, body, SAY.bug);
    } else refuse(w, write, status, body);
    return;
  }
  if (status === 401) {
    if (code === 'host' || write.route === 'host') {
      if (s.hostPart !== 'none') s.hostPart = 'dead';
      if (s.snapshot !== null && s.snapshot.host !== null) s.snapshot = { ...s.snapshot, host: null };
      wantSnapshot(w);
      refuse(w, write, status, body, SAY.hostLink);
    } else {
      wantSnapshot(w);
      refuse(w, write, status, body);
    }
    return;
  }
  if (status === 403) {
    refuse(w, write, status, body, code === 'cross-site' ? SAY.crossSite : undefined);
    return;
  }
  if (status === 404) {
    // After `delete`, gone means done. For anything else the snapshot says whether the draft or only a part is gone.
    refuse(w, write, status, body);
    if (write.kind === 'delete') gone(w);
    else wantSnapshot(w);
    return;
  }
  retryLater(w, write, null);
}

function onWriteAnswer(w: Work, event: Extract<SyncEvent, { type: 'answer' }>): void {
  const s = w.s;
  const write = s.outbox.find((one) => one.id === event.id) ?? null;
  if (event.id !== undefined && s.busy.write === event.id) s.busy = { ...s.busy, write: null };
  const outcome = event.outcome;

  if (outcome.kind === 'ok') {
    working(w);
    if (!isSnapshot(outcome.body, s.slug)) {
      // A 200 with no snapshot never settles: the same id goes again and is answered as repeated.
      if (write !== null) retryLater(w, write, null);
      return;
    }
    if (write !== null && write.route === 'player') {
      const leaves = write.kind === 'release' || write.kind === 'leave';
      if (leaves) s.selfLeft = true;
      if (leaves || (write.kind === 'reattach' && write.body.switch === true)) {
        // The person chose to stop being that player: what was queued for them goes, quietly.
        for (const other of [...s.outbox]) {
          if (other.id === write.id || !needsHold(other)) continue;
          settle(w, other, { ok: false, status: 0, error: 'not-you', message: notYouLine(other) });
        }
      }
    }
    adopt(w, outcome.body, event.sentAt);
    if (write !== null) {
      if (write.kind === 'fire') s.staleFires = 0;
      settle(w, write, { ok: true, answer: outcome.body as Extract<Settled, { ok: true }>['answer'] });
      w.fx.push({ type: 'ping' });
    }
    schedulePoll(w);
    return;
  }

  if (outcome.kind === 'refused') {
    good(w);
    const hasSnapshot = isSnapshot(outcome.body.snapshot, s.slug);
    if (hasSnapshot) adopt(w, outcome.body.snapshot, event.sentAt);
    if (!s.stopped) schedulePoll(w);
    // Adopting a frozen snapshot settles everything, this write included.
    const still = write === null ? null : (s.outbox.find((one) => one.id === write.id) ?? null);
    if (still !== null) onWriteRefused(w, still, outcome.status, outcome.body, hasSnapshot);
    return;
  }

  if (outcome.kind === 'resting') s.conn = 'resting';
  else miss(w);
  if (write !== null) retryLater(w, write, outcome.kind === 'resting' ? TIMING.restMs : null);
}

// ---------- events from the page ----------

function onWrite(w: Work, write: QueuedWrite): void {
  const s = w.s;
  if (s.outbox.some((one) => one.id === write.id)) return;
  if (s.trouble === 'gone') {
    w.fx.push({ type: 'settled', id: write.id, result: { ok: false, status: 404, error: 'gone', answer: null, message: wordsFor({ error: 'gone' }, w.at) } });
    return;
  }
  if (s.stopped) {
    w.fx.push({ type: 'settled', id: write.id, result: { ok: false, status: 409, error: 'closed', answer: null, message: SAY.frozen } });
    return;
  }
  if (s.trouble === 'not-set-up' || s.trouble === 'preview') {
    const body = { error: s.trouble };
    w.fx.push({ type: 'settled', id: write.id, result: { ok: false, status: 503, error: s.trouble, answer: body, message: wordsFor(body, w.at) } });
    return;
  }
  let nextAt = w.at;
  if (write.policy.replaces) {
    // An unsent ranking is replaced by a newer one, and the newest waits out the delay.
    for (const old of [...s.outbox]) {
      if (old.route !== write.route || old.kind !== write.kind || old.state === 'sending' || old.body.flightId !== write.body.flightId) continue;
      settle(w, old, { ok: false, status: 0, error: 'discarded', message: SAY.replaced });
    }
    nextAt = w.at + TIMING.ballotDelayMs;
  }
  const queued: QueuedWrite = { ...write, state: 'queued', nextAt, tries: 0 };
  s.outbox = [...s.outbox, queued];
  saveFor(w, queued);
}

/** Visible, online or a ping from another tab: poll at once, at most once every 2 seconds. */
function pollNow(w: Work): void {
  const s = w.s;
  if (s.stopped || !s.visible) return;
  s.wakeAt = Math.max(w.at, s.getSentAt + POLL_FLOOR_MS);
}

/** Lets every waiting write go now. */
function nudgeWrites(w: Work): void {
  w.s.outbox = w.s.outbox.map((one) => (one.state === 'waiting' || one.state === 'queued' ? { ...one, nextAt: Math.min(one.nextAt, w.at) } : one));
}

// ---------- what goes out after every event ----------

/** The poll and the Door tab's refresh, when they are due. */
function due(w: Work): void {
  const s = w.s;
  if (s.stopped || !s.visible) return;
  if (s.wakeAt !== null && w.at >= s.wakeAt) {
    if (s.busy.write !== null) s.wakeAt = w.at + WRITE_FIRST_MS;
    else if (s.busy.get !== null) s.wakeAt = null;
    else {
      s.wakeAt = null;
      if (s.want === null) s.want = s.snapshot === null ? 'snapshot' : 'version';
    }
  }
  if (s.doorWatch && s.page === 'host' && s.doorAt !== null && w.at >= s.doorAt) {
    s.doorAt = w.at + TIMING.doorRefreshMs;
    s.want = 'snapshot';
  }
}

/** One GET at a time. The host header goes on a host or screen page's snapshot, never on the poll. */
function pumpGet(w: Work): void {
  const s = w.s;
  if (s.stopped || !s.visible || s.want === null || s.busy.get !== null) return;
  // The page never polls to learn the result of a write.
  if (s.want === 'version' && s.busy.write !== null) return;
  const what = s.want;
  s.want = null;
  s.busy = { ...s.busy, get: what };
  s.getSentAt = w.at;
  s.wakeAt = null;
  w.fx.push({ type: 'get', what, host: what === 'snapshot' && (s.hostPart === 'live' || s.hostPart === 'behind') });
}

/** The write that goes next: a join or re-attach before anything else, then the outbox in order. Held writes wait for the person. */
function nextWrite(s: SyncState): QueuedWrite | null {
  const ready = s.outbox.filter((one) => one.state === 'queued' || one.state === 'waiting');
  return ready.find((one) => DOOR_KINDS.includes(one.kind)) ?? ready[0] ?? null;
}

/** True when the write may go once its time comes. A player write waits for the first snapshot, so the hold is checked first. */
function unblocked(s: SyncState, write: QueuedWrite): boolean {
  if (s.busy.write !== null || (s.trouble !== null && s.trouble !== 'unavailable')) return false;
  return !(needsHold(write) && s.snapshot === null);
}

/** One write at a time, in order. A hidden page sends with keepalive. */
function pumpWrite(w: Work): void {
  const s = w.s;
  const write = nextWrite(s);
  if (write === null || !unblocked(s, write) || write.nextAt > w.at) return;
  replaceWrite(w, { ...write, state: 'sending', tries: write.tries + 1 });
  s.busy = { ...s.busy, write: write.id };
  w.fx.push({ type: 'post', id: write.id, keepalive: !s.visible });
}

/** The one timer: the next poll, the next Door refresh, or the next write's turn, whichever comes first. */
function nextWake(w: Work): number | null {
  const s = w.s;
  const times: number[] = [];
  if (!s.stopped && s.visible) {
    if (s.wakeAt !== null) times.push(s.wakeAt);
    if (s.doorWatch && s.page === 'host' && s.doorAt !== null) times.push(s.doorAt);
  }
  const write = nextWrite(s);
  if (write !== null && unblocked(s, write)) times.push(write.nextAt);
  const later = times.filter((time) => time > w.at);
  return later.length === 0 ? null : Math.min(...later);
}

/** True when something a view reads changed. */
function changed(a: SyncState, b: SyncState): boolean {
  return (
    a.snapshot !== b.snapshot ||
    a.outbox !== b.outbox ||
    a.conn !== b.conn ||
    a.trouble !== b.trouble ||
    a.hostPart !== b.hostPart ||
    a.stopped !== b.stopped ||
    a.lastGoodAt !== b.lastGoodAt ||
    a.staleFires !== b.staleFires
  );
}

export function step(state: SyncState, event: SyncEvent): { state: SyncState; effects: SyncEffect[] } {
  const w: Work = { s: { ...state }, fx: [], at: event.at };
  const s = w.s;
  switch (event.type) {
    case 'start':
      wantSnapshot(w);
      break;
    case 'visible':
      s.visible = true;
      nudgeWrites(w);
      pollNow(w);
      break;
    case 'online':
      nudgeWrites(w);
      pollNow(w);
      break;
    case 'ping':
      pollNow(w);
      break;
    case 'hidden':
      // The timer stops and an open poll is dropped. Writes are not dropped: anything unsent goes out now.
      s.visible = false;
      s.wakeAt = null;
      if (s.busy.get === 'version') s.busy = { ...s.busy, get: null };
      if (s.want === 'version') s.want = null;
      nudgeWrites(w);
      break;
    case 'timer':
      break;
    case 'answer':
      if (event.of === 'write') onWriteAnswer(w, event);
      else onGetAnswer(w, event);
      break;
    case 'write':
      onWrite(w, event.write);
      break;
    case 'send-now': {
      const write = s.outbox.find((one) => one.id === event.id) ?? null;
      // The same id and the same bytes, with a new window of tries.
      if (write !== null && write.state === 'held') {
        const next: QueuedWrite = { ...write, state: 'queued', nextAt: event.at, bornAt: event.at, tries: 0, resends: 0, orphan: true };
        replaceWrite(w, next);
        saveFor(w, next);
      }
      break;
    }
    case 'discard': {
      const write = s.outbox.find((one) => one.id === event.id) ?? null;
      if (write !== null && write.state !== 'sending') settle(w, write, { ok: false, status: 0, error: 'discarded', message: SAY.discarded });
      break;
    }
    case 'door-watch':
      s.doorWatch = event.on;
      s.doorAt = event.on ? Math.max(event.at, s.snapshotSentAt + TIMING.doorRefreshMs) : null;
      break;
    case 'forget-host':
      // "Forget this host link": the token, the host outbox and the host part all go, and the public part is fetched.
      for (const write of [...s.outbox]) {
        if (write.route === 'host' && write.state !== 'sending') settle(w, write, { ok: false, status: 0, error: 'discarded', message: SAY.discarded });
      }
      s.hostPart = 'none';
      if (s.snapshot !== null && s.snapshot.host !== null) s.snapshot = { ...s.snapshot, host: null };
      w.fx.push({ type: 'forget-token' }, { type: 'save', what: 'outbox' }, { type: 'save', what: 'mine' });
      wantSnapshot(w);
      break;
    default:
      break;
  }
  due(w);
  pumpWrite(w);
  pumpGet(w);
  const wake = nextWake(w);
  if (wake !== null) w.fx.push({ type: 'timer', at: wake });
  if (changed(state, s)) w.fx.push({ type: 'draw' });
  return { state: s, effects: w.fx };
}

/** The outbox as the status line and the held sheet show it. `retryAt` is set while a write waits to go again. */
export function pendingOf(state: SyncState): Pending[] {
  return state.outbox.map((write) => ({
    id: write.id,
    kind: write.kind,
    label: write.label,
    state: write.state,
    bornAt: write.bornAt,
    retryAt: write.state === 'waiting' ? write.nextAt : null,
    ask: write.ask,
  }));
}

/** The lasting tier as storage keeps it: this page's writes that outlive the tab. */
export function lastingOf(state: SyncState): StoredWrite[] {
  return state.outbox.filter((write) => write.policy.tier === 'lasting').map(storedOf);
}

/** The tab tier: the join or re-attach that has not settled, or null. */
export function tabOf(state: SyncState): StoredWrite | null {
  const write = state.outbox.find((one) => one.policy.tier === 'tab') ?? null;
  return write === null ? null : storedOf(write);
}

function storedOf(write: QueuedWrite): StoredWrite {
  return { id: write.id, route: write.route, kind: write.kind, body: write.body, label: write.label, bornAt: write.bornAt, holdId: write.holdId };
}
