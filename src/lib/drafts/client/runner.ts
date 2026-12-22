// The effect runner and the session object of the Cube drafts pages. It carries out what the pure machine in
// `sync.ts` decides: the fetches, the one timer and the storage, all through injected `fetch`, timers, clock, ids
// and store. Relative imports and no globals, so Node loads it and the night test drives the real thing. Nothing
// else in the app looks at a `Response`. Spec: docs/drafts/PAGES.md sections 6 and 15.
import type { PublicCube } from '../../cube-library.ts';
import { isToken } from '../codes.ts';
import { DRAFT_LIMITS, DRAFTS_HEADER, HOST_HEADER } from '../shared.ts';
import type { CreateBody, CreateRule, DraftStatus, ErrorAnswer, RescueBody, Snapshot, WriteAnswer } from '../shared.ts';
import { fixFor, POLICY, sealHost, sealPlayer } from './actions.ts';
import type { HostBody, Ids, PlayerBody } from './actions.ts';
import { API, TIMING } from './app.ts';
import type { PageKind } from './app.ts';
import { offsetOf } from './clock.ts';
import { podFixMark } from './diff.ts';
import type { PodFix } from './diff.ts';
import type { Settled } from './model.ts';
import type { Store, StoredWrite } from './store.ts';
import { initSync, lastingOf, step, tabOf, toOutcome } from './sync.ts';
import type { Outcome, QueuedWrite, SyncEffect, SyncEvent, SyncState } from './sync.ts';
import { messageFor } from './text.ts';

export type Deps = { fetch: typeof fetch; setTimeout(run: () => void, ms: number): unknown; clearTimeout(handle: unknown): void; now(): number; ids: Ids };

export type Session = {
  get(): SyncState;
  on(listener: (state: SyncState) => void): () => void;
  /** What the live regions should say: `urgent` goes to the alert region. Returns the unbind. */
  onSay(listener: (text: string, urgent: boolean) => void): () => void;
  start(): void;
  stop(): void;
  refresh(): void;
  watchDoor(on: boolean): void;
  /** net.ts calls this from the listeners. */
  signal(what: 'visible' | 'hidden' | 'online' | 'ping' | 'pagehide'): void;
  /** Seals, queues, and resolves when settled or held. */
  player(body: PlayerBody, opts: { label: string }): Promise<Settled>;
  /** Seals with the version on screen; draws `spareIds` for a pod fix. */
  host(body: HostBody, opts: { label: string; fix?: PodFix }): Promise<Settled>;
  sendNow(id: string): void;
  discard(id: string): void;
  forgetHost(): void;
  offsetMs(): number;
};

// ---------- one request ----------

/** What one request came to. Status 0 is a failed fetch or a timeout. */
type Reply = { status: number; drafts: boolean; body: unknown; sentAt: number; gotAt: number };

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;
/** How many spare ids a pod fix draws at the tap, one for each quiet resend. */
const SPARE_IDS = 3;
const LIBRARY_KEEP_MS = 600_000;
const NOT_SENT = 'Not sent. Try again.';
/** Refusals that mean a page bug (section 6.5). The code alone goes to the console, never a body or a token. */
const BUG_CODES: readonly string[] = ['bad', 'id-reused', 'cross-site'];

/**
 * One fetch with one AbortController and one timer (no `AbortSignal.timeout`, for older Safari). Relative URL and
 * same-origin credentials. Never throws: a failure, a timeout or an abort is status 0. `abort` in the answer drops
 * the request from outside.
 */
function request(deps: Deps, url: string, init: RequestInit, timeoutMs: number): { done: Promise<Reply>; abort(): void } {
  const control = new AbortController();
  const sentAt = deps.now();
  const timer = deps.setTimeout(() => control.abort(), timeoutMs);
  const done = (async (): Promise<Reply> => {
    try {
      const response = await deps.fetch(url, { credentials: 'same-origin', ...init, signal: control.signal });
      const drafts = response.headers.get(DRAFTS_HEADER) === '1';
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return { status: response.status, drafts, body, sentAt, gotAt: deps.now() };
    } catch {
      return { status: 0, drafts: false, body: null, sentAt, gotAt: deps.now() };
    } finally {
      deps.clearTimeout(timer);
    }
  })();
  return { done, abort: () => control.abort() };
}

const post = (deps: Deps, url: string, body: unknown, more: RequestInit = {}): Promise<Reply> =>
  request(deps, url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), ...more }, TIMING.requestMs).done;

/** The page's words for a refusal. A fault in the words never loses the answer. */
function wordsFor(refusal: ErrorAnswer, nowMs: number): string {
  try {
    return messageFor(refusal, nowMs);
  } catch {
    return 'That did not work.';
  }
}

/** The start page waits this long for the creation mode, then asks for the host key as it always did. */
const CREATE_RULE_MS = 6_000;

/**
 * GET /api/drafts: who may start a draft, for the start page. Null unless the drafts routes answered 200 with a
 * mode this page knows and, in open mode, the player cap its own words name. Null means "ask for the host key":
 * a timeout, a site that answers without the drafts header, an older deployment's 404 and a surprise all read the
 * same. A hint only: the POST decides. Not kept between calls.
 */
export async function loadCreateRule(deps: Deps): Promise<CreateRule | null> {
  const reply = await request(deps, API.drafts, { method: 'GET' }, CREATE_RULE_MS).done;
  if (reply.status !== 200 || !reply.drafts || reply.body === null || typeof reply.body !== 'object') return null;
  const { mode, players } = reply.body as { mode?: unknown; players?: unknown };
  if (mode === 'key' || mode === 'closed') return { mode, players: 0 };
  return mode === 'open' && players === DRAFT_LIMITS.players.open ? { mode, players } : null;
}

/** A one-off write (create, rescue) as the pages read it. No answer at all reads "Not sent. Try again." */
function settledFrom(outcome: Outcome, nowMs: number): Settled {
  if (outcome.kind === 'ok') return { ok: true, answer: outcome.body as WriteAnswer };
  if (outcome.kind === 'refused') {
    const result: Settled = { ok: false, status: outcome.status, error: outcome.body.error, answer: outcome.body, message: wordsFor(outcome.body, nowMs) };
    if (outcome.body.from !== undefined) result.from = outcome.body.from;
    return result;
  }
  return { ok: false, status: 0, error: 'held', message: NOT_SENT };
}

const draftUrl = (slug: string, tail = ''): string => `${API.drafts}/${encodeURIComponent(slug)}${tail}`;

// ---------- the session ----------

export function openSession(opts: { slug: string; page: PageKind; store: Store; deps: Deps; say?: (text: string, urgent: boolean) => void }): Session {
  const { slug, page, store, deps } = opts;
  const route = page === 'player' ? 'player' : page === 'host' ? 'host' : null;
  const usesHostLink = page === 'host' || page === 'screen';

  /** The host token stored for this exact slug, or null. Read at each request, so a forget in another tab counts. */
  const hostToken = (): string | null => {
    if (!usesHostLink) return null;
    const token = store.hostToken(slug);
    return isToken(token) ? token : null;
  };

  const stored: StoredWrite[] = [];
  if (route === 'player') {
    const waiting = store.pending(slug);
    if (waiting !== null) stored.push(waiting);
  }
  if (route !== null) stored.push(...store.outbox(slug, route));

  const first = initSync({ slug, page, hostToken: hostToken() !== null, stored, nowMs: deps.now() });
  let state = first.state;
  let open = true;
  let timer: unknown = null;
  let poll: { abort(): void; dropped: boolean } | null = null;
  const listeners = new Set<(state: SyncState) => void>();
  const sayers = new Set<(text: string, urgent: boolean) => void>();
  if (opts.say !== undefined) sayers.add(opts.say);
  const waiters = new Map<string, (result: Settled) => void>();

  const resolve = (id: string, result: Settled): void => {
    const waiter = waiters.get(id);
    if (waiter === undefined) return;
    waiters.delete(id);
    waiter(result);
  };

  function dispatch(event: SyncEvent): void {
    if (!open) return;
    const next = step(state, event);
    state = next.state;
    run(next.effects);
  }

  function setTimer(at: number | null): void {
    if (timer !== null) deps.clearTimeout(timer);
    timer = null;
    if (at === null) return;
    timer = deps.setTimeout(
      () => {
        timer = null;
        dispatch({ type: 'timer', at: deps.now() });
      },
      Math.max(0, at - deps.now()),
    );
  }

  function get(what: 'version' | 'snapshot', host: boolean): void {
    const headers: Record<string, string> = {};
    // The header goes on the snapshot only, never on the poll, whatever the caller asks.
    if (host && what === 'snapshot') {
      const token = hostToken();
      if (token === null) {
        // The link was forgotten elsewhere. Tell the machine as the server would, so it shows the public part.
        const at = deps.now();
        answerSoon({ type: 'answer', of: what, outcome: { kind: 'refused', status: 401, body: { error: 'host' } }, sentAt: at, at });
        return;
      }
      headers[HOST_HEADER] = token;
    }
    const sent = request(deps, draftUrl(slug, what === 'version' ? '/version' : ''), { method: 'GET', headers }, what === 'version' ? TIMING.pollTimeoutMs : TIMING.requestMs);
    const mine = { abort: sent.abort, dropped: false };
    if (what === 'version') poll = mine;
    void sent.done.then((reply) => {
      if (poll === mine) poll = null;
      if (mine.dropped) return;
      dispatch({ type: 'answer', of: what, outcome: toOutcome(reply.status, reply.drafts, reply.body), sentAt: reply.sentAt, at: reply.gotAt });
    });
  }

  /** Delivers a made-up answer after the current step, never inside it. */
  function answerSoon(event: SyncEvent): void {
    void Promise.resolve().then(() => dispatch(event));
  }

  function send(id: string, keepalive: boolean): void {
    const write = state.outbox.find((one) => one.id === id);
    if (write === undefined) return;
    const headers: Record<string, string> = { ...JSON_HEADERS };
    if (write.route === 'host') {
      const token = hostToken();
      if (token === null) {
        const at = deps.now();
        answerSoon({ type: 'answer', of: 'write', id, outcome: { kind: 'refused', status: 401, body: { error: 'host' } }, sentAt: at, at });
        return;
      }
      headers[HOST_HEADER] = token;
    }
    const url = draftUrl(slug, write.route === 'host' ? '/host' : '');
    const sent = request(deps, url, { method: 'POST', headers, body: JSON.stringify(write.body), keepalive }, TIMING.requestMs);
    void sent.done.then((reply) => {
      dispatch({ type: 'answer', of: 'write', id, outcome: toOutcome(reply.status, reply.drafts, reply.body), sentAt: reply.sentAt, at: reply.gotAt });
    });
  }

  function saveMine(): void {
    if (state.trouble === 'gone') {
      store.forget(slug);
      return;
    }
    const snapshot = state.snapshot;
    if (snapshot === null) return;
    const before = store.mine().find((entry) => entry.slug === slug) ?? null;
    const me = snapshot.me;
    const handle = me === null ? null : (snapshot.players.find((player) => player.id === me.playerId)?.handle ?? null);
    store.remember({
      slug,
      title: snapshot.draft.title,
      handle: handle ?? before?.handle ?? null,
      host: store.hostToken(slug) !== null,
      status: snapshot.draft.status,
      seenAt: deps.now(),
    });
  }

  function run(effects: readonly SyncEffect[]): void {
    let wake: number | null = null;
    let draw = false;
    const lines: { text: string; urgent: boolean }[] = [];
    for (const effect of effects) {
      switch (effect.type) {
        case 'get':
          get(effect.what, effect.host);
          break;
        case 'post':
          send(effect.id, effect.keepalive);
          break;
        case 'timer':
          wake = effect.at;
          break;
        case 'save':
          if (effect.what === 'mine') saveMine();
          else if (effect.what === 'outbox' && route !== null) store.setOutbox(slug, route, lastingOf(state));
          else if (effect.what === 'pending' && route === 'player') store.setPending(slug, tabOf(state));
          break;
        case 'forget-token':
          store.forgetHost(slug);
          break;
        case 'ping':
          store.ping(slug);
          break;
        case 'settled':
          if (!effect.result.ok && BUG_CODES.includes(effect.result.error)) console.warn('drafts: refused', effect.result.error);
          resolve(effect.id, effect.result);
          break;
        case 'say':
          lines.push({ text: effect.text, urgent: effect.urgent });
          break;
        case 'draw':
          draw = true;
          break;
        default:
          break;
      }
    }
    // Every step names the next wake or none, so an old timer never outlives the state that set it.
    setTimer(wake);
    // Listeners run last, so one that calls back into the session never has its timer overwritten by this step's.
    for (const line of lines) for (const sayer of [...sayers]) sayer(line.text, line.urgent);
    if (draw) for (const listener of [...listeners]) listener(state);
  }

  /** Queues a sealed write and answers when it settles or is held. */
  function queue(write: QueuedWrite): Promise<Settled> {
    return new Promise<Settled>((done) => {
      waiters.set(write.id, done);
      dispatch({ type: 'write', at: deps.now(), write });
    });
  }

  const local = (status: number, error: string): Promise<Settled> => {
    const body = { error };
    return Promise.resolve({ ok: false, status, error, answer: body, message: wordsFor(body, deps.now()) });
  };

  run(first.effects);

  return {
    get: () => state,
    on(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onSay(listener) {
      sayers.add(listener);
      return () => {
        sayers.delete(listener);
      };
    },
    start() {
      dispatch({ type: 'start', at: deps.now() });
    },
    stop() {
      open = false;
      if (timer !== null) deps.clearTimeout(timer);
      timer = null;
      if (poll !== null) {
        poll.dropped = true;
        poll.abort();
        poll = null;
      }
      listeners.clear();
      sayers.clear();
      // A write still out is not answered here: it may yet land, and a stored one goes again on the next visit.
      waiters.clear();
    },
    refresh() {
      dispatch({ type: 'online', at: deps.now() });
    },
    watchDoor(on) {
      dispatch({ type: 'door-watch', on, at: deps.now() });
    },
    signal(what) {
      if (what === 'hidden' || what === 'pagehide') {
        // An open poll is dropped; writes are not, and anything unsent goes out with keepalive.
        if (poll !== null) {
          poll.dropped = true;
          poll.abort();
          poll = null;
        }
        dispatch({ type: 'hidden', at: deps.now() });
        return;
      }
      dispatch({ type: what, at: deps.now() });
    },
    player(body, { label }) {
      if (!open || route !== 'player') return local(400, 'bad');
      const needsHold = body.action !== 'join' && body.action !== 'reattach';
      const holdId = needsHold ? (state.snapshot?.me?.holdId ?? null) : null;
      // A player body names no player, so one with no hold to tie it to is never sent.
      if (needsHold && holdId === null) return local(401, 'not-joined');
      const sealed = sealPlayer(body, deps.ids);
      const now = deps.now();
      return queue({
        id: sealed.actionId,
        route: 'player',
        kind: sealed.action,
        body: sealed,
        label,
        policy: POLICY.player[sealed.action],
        holdId,
        fix: null,
        mark: null,
        spareIds: [],
        resends: 0,
        bornAt: now,
        tries: 0,
        nextAt: now,
        state: 'queued',
        ask: false,
      });
    },
    host(body, { label, fix }) {
      if (!open || route !== 'host') return local(400, 'bad');
      const snapshot = state.snapshot;
      if (snapshot === null || hostToken() === null) return local(401, 'host');
      // `seen` is the version on screen at the tap (rule R5), sealed now and never a poll's version.
      const sealed = sealHost(body, snapshot.version, deps.ids);
      const policy = POLICY.host[sealed.action];
      const target = policy.podFix ? (fix ?? fixFor(body)) : null;
      const now = deps.now();
      return queue({
        id: sealed.actionId,
        route: 'host',
        kind: sealed.action,
        body: sealed,
        label,
        policy,
        holdId: null,
        fix: target,
        mark: target === null ? null : podFixMark(snapshot, target),
        spareIds: target === null ? [] : Array.from({ length: SPARE_IDS }, () => deps.ids.actionId()),
        resends: 0,
        bornAt: now,
        tries: 0,
        nextAt: now,
        state: 'queued',
        ask: false,
      });
    },
    sendNow(id) {
      dispatch({ type: 'send-now', id, at: deps.now() });
    },
    discard(id) {
      dispatch({ type: 'discard', id, at: deps.now() });
    },
    forgetHost() {
      dispatch({ type: 'forget-host', at: deps.now() });
    },
    offsetMs: () => offsetOf(state.samples),
  };
}

// ---------- one-off requests ----------

/** Finds the draft a typed code or a door key leads to. The code or key travels only in the JSON body (rule R6). */
export async function findDoor(
  deps: Deps,
  body: { code: string } | { key: string },
): Promise<{ ok: true; slug: string; title: string } | { ok: false; status: number; error: string; snapshot: Snapshot | null; retryAfterMs: number | null }> {
  const reply = await post(deps, `${API.drafts}/door`, body);
  const outcome = toOutcome(reply.status, reply.drafts, reply.body);
  if (outcome.kind === 'ok') {
    const found = outcome.body as { slug?: unknown; title?: unknown };
    if (typeof found.slug === 'string') return { ok: true, slug: found.slug, title: typeof found.title === 'string' ? found.title : '' };
    return { ok: false, status: 0, error: 'unavailable', snapshot: null, retryAfterMs: null };
  }
  if (outcome.kind === 'refused') {
    const refusal = outcome.body;
    return {
      ok: false,
      status: outcome.status,
      error: refusal.error,
      snapshot: refusal.snapshot ?? null,
      retryAfterMs: typeof refusal.retryAfterMs === 'number' ? refusal.retryAfterMs : null,
    };
  }
  return { ok: false, status: 0, error: 'unavailable', snapshot: null, retryAfterMs: null };
}

/** Sends a create once. It is never sent again by itself: the human check needs a new token each time. */
export async function createDraft(deps: Deps, body: CreateBody): Promise<Settled> {
  const reply = await post(deps, API.drafts, body);
  return settledFrom(toOutcome(reply.status, reply.drafts, reply.body), deps.now());
}

/** M2. A rescue goes to the host route with no host header. */
export async function rescueDraft(deps: Deps, slug: string, body: RescueBody): Promise<Settled> {
  const reply = await post(deps, draftUrl(slug, '/host'), body);
  return settledFrom(toOutcome(reply.status, reply.drafts, reply.body), deps.now());
}

/** For My drafts on home: the draft's status now, 'gone' on a drafts 404, or null when nothing certain came back. */
export async function peekVersion(deps: Deps, slug: string): Promise<{ status: DraftStatus } | 'gone' | null> {
  const reply = await request(deps, draftUrl(slug, '/version'), { method: 'GET' }, TIMING.pollTimeoutMs).done;
  const outcome = toOutcome(reply.status, reply.drafts, reply.body);
  if (outcome.kind === 'refused') return outcome.status === 404 ? 'gone' : null;
  if (outcome.kind !== 'ok') return null;
  const status = (outcome.body as { status?: unknown }).status;
  return status === 'live' || status === 'closed' || status === 'frozen' ? { status } : null;
}

let library: { at: number; cubes: ReadonlyMap<string, PublicCube> } | null = null;

/**
 * The Cube Library's public list by Library id, kept 10 minutes. A site route, so it never carries the drafts
 * header; a failure answers the list last kept, or an empty map when there is none, and only hides the Library
 * extras. `force` skips the kept list and asks again, for a `cube` refusal that says the list here is old.
 */
export async function loadLibrary(deps: Deps, opts?: { force?: boolean }): Promise<ReadonlyMap<string, PublicCube>> {
  const now = deps.now();
  if (opts?.force !== true && library !== null && now - library.at < LIBRARY_KEEP_MS) return library.cubes;
  const reply = await request(deps, API.cubes, { method: 'GET' }, TIMING.requestMs).done;
  const list = reply.status === 200 && reply.body !== null && typeof reply.body === 'object' ? (reply.body as { cubes?: unknown }).cubes : null;
  if (!Array.isArray(list)) return library?.cubes ?? new Map();
  const cubes = new Map<string, PublicCube>();
  for (const cube of list as PublicCube[]) {
    if (cube !== null && typeof cube === 'object' && cube.id !== undefined && typeof cube.name === 'string') cubes.set(String(cube.id), cube);
  }
  library = { at: now, cubes };
  return cubes;
}
