// The room the client-flow tests play in: devices with their own storage, their own cookie jar and a `fetch`
// stand-in wired to the real route handlers, in process, on the world of tests/drafts/helpers.ts. The clock is
// fixed and the test moves it; the test runs every timer the pages set. It runs no tests itself.
// Used by client-flow.test.ts (M1) and client-flow-m2.test.ts (M2). Spec: docs/drafts/PAGES.md sections 12.1 and 15.
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { onRequestGet as createRuleRoute, onRequestPost as createRoute } from '../../../functions/api/drafts/index.ts';
import { onRequestPost as doorRoute } from '../../../functions/api/drafts/door.ts';
import { onRequestGet as snapshotRoute, onRequestPost as playerRoute } from '../../../functions/api/drafts/[slug].ts';
import { onRequestPost as hostRoute } from '../../../functions/api/drafts/[slug]/host.ts';
import { onRequestGet as versionRoute } from '../../../functions/api/drafts/[slug]/version.ts';
import type { Ids } from '../../../src/lib/drafts/client/actions.ts';
import type { PageKind } from '../../../src/lib/drafts/client/app.ts';
import type { Settled } from '../../../src/lib/drafts/client/model.ts';
import { openSession } from '../../../src/lib/drafts/client/runner.ts';
import type { Deps, Session } from '../../../src/lib/drafts/client/runner.ts';
import { openStore } from '../../../src/lib/drafts/client/store.ts';
import type { StorageLike, Store } from '../../../src/lib/drafts/client/store.ts';
import { DEVICE_COOKIE, HOST_HEADER } from '../../../src/lib/drafts/shared.ts';
import type { PodView, Snapshot, WriteAnswer } from '../../../src/lib/drafts/shared.ts';
import type { Match } from '../../../src/lib/drafts/types.ts';
import { jsonRequest, token, type World } from '../helpers.ts';

// ---------- the room ----------

/** One request as a page sent it. `status` is 0 when the stand-in lost it on the way out or on the way back. */
export type Sent = { device: string; page: PageKind; method: string; url: string; host: string | null; body: string | null; status: number };

/** What the stand-in does to the next POST of a device: lose it before the server, or lose the server's answer. */
export type Fault = 'lose-request' | 'lose-answer';

export type Device = {
  name: string;
  agent: string;
  /** The device cookie, as the browser keeps it. */
  cookie: string | null;
  local: Map<string, string>;
  tab: Map<string, string>;
  store: Store;
  ids: Ids;
  fault: Fault | null;
  /** Runs while a request of this device is on its way, before the server sees it. */
  during: ((sent: Sent) => void) | null;
};

export type Room = {
  t: TestContext;
  w: World;
  log: Sent[];
  inflight: number;
  timers: { id: number; at: number; run: () => void }[];
  sessions: { session: Session; page: PageKind; device: Device }[];
};

export const AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

export function storage(map: Map<string, string>): StorageLike {
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

export function deviceOf(room: Room, name: string): Device {
  const local = new Map<string, string>();
  const tab = new Map<string, string>();
  let drawn = 0;
  return {
    name,
    agent: AGENT,
    cookie: null,
    local,
    tab,
    store: openStore(storage(local), storage(tab), () => Date.now()),
    ids: {
      actionId: () => room.w.actionId(),
      token: () => {
        drawn += 1;
        return token(`flow-${name}-${drawn}`);
      },
    },
    fault: null,
    during: null,
  };
}

/** Lets every promise and every request that is out come home. */
export async function idle(room: Room): Promise<void> {
  for (let quiet = 0; quiet < 3; ) {
    await new Promise<void>((done) => setImmediate(done));
    quiet = room.inflight === 0 ? quiet + 1 : 0;
  }
}

/** Moves the clock forward, running each timer the pages set at its own time, in order. */
export async function advance(room: Room, ms: number): Promise<void> {
  const target = Date.now() + ms;
  for (let runs = 0; ; runs += 1) {
    assert.ok(runs < 2_000, 'the timers never came to rest');
    await idle(room);
    const due = room.timers.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (due === undefined) break;
    room.timers.splice(room.timers.indexOf(due), 1);
    if (due.at > Date.now()) room.t.mock.timers.setTime(due.at);
    due.run();
  }
  room.t.mock.timers.setTime(target);
  await idle(room);
}

/** Every open page looks again, as after `online`, until each shows the newest version. */
export async function catchUp(room: Room): Promise<void> {
  await advance(room, 2_500);
  for (const { session } of room.sessions) session.refresh();
  await advance(room, 2_500);
}

/** The `fetch` a page of this device gets: the real route handlers, this device's cookie, and a line in the log. */
export function fetchFor(room: Room, device: Device, page: PageKind): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = { ...(init?.headers as Record<string, string> | undefined) };
    const body = typeof init?.body === 'string' ? init.body : null;
    // Rule R6 and section 7: a relative path under the drafts API (or the Library list), and never a query string.
    assert.match(url, /^\/api\/(drafts(\/[A-Za-z0-9]+){0,2}|cubes)$/, `a page asked for ${url}`);
    assert.equal(init?.credentials, 'same-origin');
    const sent: Sent = { device: device.name, page, method, url, host: headers[HOST_HEADER] ?? null, body, status: 0 };
    room.log.push(sent);
    room.inflight += 1;
    try {
      device.during?.(sent);
      const fault = method === 'POST' ? device.fault : null;
      if (fault !== null) device.fault = null;
      if (fault === 'lose-request') throw new TypeError('the request never left');
      const request = jsonRequest(method, url, body ?? undefined, { ...headers, 'User-Agent': device.agent, ...(device.cookie === null ? {} : { Cookie: `${DEVICE_COOKIE}=${device.cookie}` }) });
      const env = room.w.env;
      const parts = url.split('/').slice(3);
      let response: Response;
      if (parts.length === 0 && method === 'POST') response = await createRoute({ request, env, params: {} });
      else if (parts.length === 0 && method === 'GET') response = createRuleRoute({ request, env, params: {} });
      else if (parts.length === 1 && parts[0] === 'door' && method === 'POST') response = await doorRoute({ request, env, params: {} });
      else if (parts.length === 1 && method === 'GET') response = await snapshotRoute({ request, env, params: { slug: parts[0] } });
      else if (parts.length === 1 && method === 'POST') response = await playerRoute({ request, env, params: { slug: parts[0] } });
      else if (parts.length === 2 && parts[1] === 'version' && method === 'GET') response = await versionRoute({ request, env, params: { slug: parts[0] } });
      else if (parts.length === 2 && parts[1] === 'host' && method === 'POST') response = await hostRoute({ request, env, params: { slug: parts[0] ?? '' } });
      else throw new Error(`no route for ${method} ${url}`);
      for (const line of response.headers.getSetCookie()) {
        const found = new RegExp(`^${DEVICE_COOKIE}=([^;]*)`).exec(line);
        if (found?.[1]) device.cookie = found[1];
      }
      if (fault === 'lose-answer') throw new TypeError('the answer never came back');
      sent.status = response.status;
      return response;
    } finally {
      room.inflight -= 1;
    }
  };
}

export function depsFor(room: Room, device: Device, page: PageKind): Deps {
  return {
    fetch: fetchFor(room, device, page),
    setTimeout: (run, ms) => {
      timerCount += 1;
      const timer = { id: timerCount, at: Date.now() + ms, run };
      room.timers.push(timer);
      return timer;
    },
    clearTimeout: (handle) => {
      const at = room.timers.indexOf(handle as Room['timers'][number]);
      if (at >= 0) room.timers.splice(at, 1);
    },
    now: () => Date.now(),
    ids: device.ids,
  };
}

/** Timers that fall due at the same instant run in the order they were set. */
let timerCount = 0;

/** Opens a page of a draft on a device and waits for its first snapshot. */
export async function openPage(room: Room, device: Device, slug: string, page: PageKind): Promise<Session> {
  const session = openSession({ slug, page, store: device.store, deps: depsFor(room, device, page) });
  room.sessions.push({ session, page, device });
  // A player page, a create page and the big screen never hold a host part, whatever the device has stored.
  session.on((state) => {
    if (page === 'player' || page === 'new') assert.equal(state.snapshot?.host ?? null, null, `${device.name}: a ${page} page showed a host part`);
  });
  session.start();
  await idle(room);
  assert.notEqual(session.get().snapshot, null, `${device.name}: the first snapshot did not arrive`);
  return session;
}

export function shown(session: Session): Snapshot {
  const snapshot = session.get().snapshot;
  assert.ok(snapshot, 'the page shows no snapshot');
  return snapshot;
}

/** A write that must land. Answers the snapshot that came back. */
export async function landed(room: Room, what: string, sending: Promise<Settled>): Promise<WriteAnswer> {
  await idle(room);
  const result = await sending;
  assert.ok(result.ok, `${what}: ${JSON.stringify(result).slice(0, 300)}`);
  return result.answer;
}

/** A write that must be refused with this status and code. */
export async function refused(room: Room, what: string, sending: Promise<Settled>, status: number, error: string): Promise<Extract<Settled, { ok: false }>> {
  await idle(room);
  const result = await sending;
  assert.ok(!result.ok, `${what}: wanted ${status} ${error}, and it landed`);
  assert.deepEqual([result.status, result.error], [status, error], what);
  return result;
}

export function bodyOf<T>(body: T | null, what: string): T {
  assert.ok(body, `${what}: the builder made no body`);
  return body;
}

export const posts = (room: Room, device: Device, from: number): Sent[] => room.log.slice(from).filter((sent) => sent.device === device.name && sent.method === 'POST');

export function podOf(snapshot: Snapshot): PodView {
  const pod = snapshot.pods[0];
  assert.ok(pod, 'no pod is out');
  return pod;
}

/** The paired matches of a round that have no result yet. */
export function openMatches(snapshot: Snapshot, round: number): (Match & { b: string })[] {
  const found = podOf(snapshot).state.rounds.find((one) => one.number === round);
  assert.ok(found, `round ${round} is not paired`);
  return found.matches.filter((match): match is Match & { b: string } => match.b !== null && match.result === null);
}

export const matchOf = (snapshot: Snapshot, round: number, playerId: string): Match => {
  const match = podOf(snapshot)
    .state.rounds.find((one) => one.number === round)
    ?.matches.find((one) => one.a === playerId || one.b === playerId);
  assert.ok(match, `player ${playerId} has no match in round ${round}`);
  return match;
};
