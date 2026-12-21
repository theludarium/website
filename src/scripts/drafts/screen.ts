// The big screen entry and controller: reads the door from the link fragment once, cleans the address, keeps the
// door in tab storage, follows the draft, and paints the screen views. It holds no decisions of its own: the scene,
// the door view, the page of pods and the chime come from `screen-model.ts`, and every answer from the server.
// The page sends no write. It never keeps a host link from a fragment: a venue screen must not hold host powers.
// The door (a key and a code) lives only in memory and in the tab tier, through three Store methods; it goes in no
// address, no log and no other storage.
// It imports the shared core for real, so the bundler keeps this entry in its own file and never inlines it into
// the page, where the Content Security Policy would block it (section 7.2).
// Spec: docs/drafts/PAGES.md sections 6, 7 and 10.1.
import { cleanDoorCode, isSlug } from '@/lib/drafts/codes';
import { SCREEN_ACT } from '@/lib/drafts/client/acts';
import type { ScreenAct } from '@/lib/drafts/client/acts';
import { DRAFTS_APP, PAGES, SCREEN } from '@/lib/drafts/client/app';
import { clockNow } from '@/lib/drafts/client/clock';
import type { ClockNow } from '@/lib/drafts/client/clock';
import type { Conn, ScreenModel, ScreenUi } from '@/lib/drafts/client/model';
import { bannerWords, doorWords, renderScreen } from '@/lib/drafts/client/render-screen';
import { readRoute, routeHash } from '@/lib/drafts/client/route';
import type { Route, Secrets } from '@/lib/drafts/client/route';
import { findDoor, loadLibrary, openSession } from '@/lib/drafts/client/runner';
import type { Session } from '@/lib/drafts/client/runner';
import { doorFromSecrets, pastClose, screenDoor, screenTurn, timeUps } from '@/lib/drafts/client/screen-model';
import { openStore } from '@/lib/drafts/client/store';
import type { ScreenDoor, StorageLike } from '@/lib/drafts/client/store';
import { messageFor } from '@/lib/drafts/client/text';
import type { PublicCube } from '@/lib/cube-library';
import { alarm, onAct, onField, painter, say, ticker, wake } from '@/scripts/drafts/dom';
import { bindPage, browserDeps } from '@/scripts/drafts/net';
import { openChime } from '@/scripts/drafts/chime';

// The fragment is read here, once, before any other code of this page runs and before any await (rule R7).
const landed = readRoute(location.hash);

const A = SCREEN_ACT;

/** The controller's own sentences. */
const SAID = {
  needCode: 'Type the 5 letters and numbers of the door code.',
  noDraft: 'No open draft has that code. Check it with a host.',
  lookupDown: 'Drafts are not working right now. Try again in a moment.',
  time: 'Time.',
} as const;

/** While a clock runs, the whole view is drawn again this often, so the ring moves. The digits tick by themselves. */
const RING_MS = 5_000;

function storageOf(kind: 'localStorage' | 'sessionStorage'): StorageLike | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

function start(root: HTMLElement): void {
  const store = openStore(storageOf('localStorage'), storageOf('sessionStorage'), () => Date.now());
  const deps = browserDeps();
  const paints = painter(root);
  const page = new AbortController();
  const lock = wake();
  const chime = openChime();
  const top = document.documentElement;
  const origin = location.origin;
  // The room screen is dark whatever theme the device saved (section 5.8).
  top.dataset.theme = 'dark';

  let slug: string | null = null;
  let pinned: string | null = null;
  let session: Session | null = null;
  let unbind: (() => void) | null = null;
  let ui: ScreenUi = { started: false, sound: SCREEN.chime, code: '', fieldError: null, busy: false, hold: null, later: false };
  /** True once a tap unlocked the sound: the chime can ring. */
  let canRing = false;
  /** When this screen last asked about its door, on the device clock. */
  let checkedAt = 0;
  /** What was last said aloud of the line and of the door, so each change is said once. */
  let saidLine: string | null = null;
  let saidDoor: string | null = null;
  /** This screen's own door for the draft on show: from the link, from a typed code, or from tab storage. */
  let own: ScreenDoor | null = null;
  let ownState: 'ok' | 'changed' = 'ok';
  let checking = false;
  let checkedOnce = false;
  let library: ReadonlyMap<string, PublicCube> | null = null;
  let libraryAsked = false;
  let clocks: Record<string, ClockNow['state']> = {};
  let ringKey: string | null = null;
  let wantFocus = false;

  function model(): ScreenModel {
    const state = session === null ? null : session.get();
    const offsetMs = session === null ? 0 : session.offsetMs();
    const lineConn: Conn = state === null ? 'ok' : state.conn;
    const conn: Conn = lineConn === 'reconnecting' && navigator.onLine === false ? 'offline' : lineConn;
    return {
      slug,
      pinned,
      snapshot: state?.snapshot ?? null,
      trouble: state?.trouble ?? null,
      ui,
      net: { conn, lastGoodAt: state?.lastGoodAt ?? null },
      offsetMs,
      nowMs: Date.now() + offsetMs,
      origin,
      door: own,
      doorState: ownState,
      library,
    };
  }

  function paint(): void {
    const current = model();
    paints.paint({ ...renderScreen(current) });
    announce(current);
    document.title = current.snapshot === null ? `Big screen | ${DRAFTS_APP.shortName}` : `${current.snapshot.draft.title} | ${DRAFTS_APP.shortName}`;
    if (wantFocus) {
      for (const el of root.querySelectorAll<HTMLElement>('[data-field]')) if (el.dataset.field === 'code') el.focus();
      wantFocus = false;
    }
  }

  /** Says the connection line and the door state to a screen reader, once each time they change. */
  function announce(current: ScreenModel): void {
    const line = bannerWords(current);
    if (line !== saidLine) {
      saidLine = line;
      if (line !== null) say(line);
    }
    const door = current.snapshot === null ? null : doorWords(screenDoor(current).state);
    if (door !== saidDoor) {
      saidDoor = door;
      if (door !== null) say(door);
    }
  }

  // ---------- the clocks and the chime ----------

  /** Reads every pod's clock, rings at time, and answers whether any clock is running. */
  function watchClocks(): boolean {
    const snap = session?.get().snapshot ?? null;
    if (snap === null || session === null) {
      clocks = {};
      return false;
    }
    // A screen pinned to one pod rings for that pod only.
    const seen = timeUps(clocks, snap, session.offsetMs(), Date.now(), pinned);
    clocks = seen.states;
    if (seen.ring) {
      say(SAID.time);
      if (SCREEN.chime && ui.sound && canRing) chime.ring();
    }
    return Object.values(clocks).some((state) => state === 'running');
  }

  /** Once a second: the "Updated" line, the page of pods, the ring of a running clock, and the chime. */
  function beat(): void {
    if (document.visibilityState !== 'visible') return;
    const running = watchClocks();
    // The page of pods is part of the key, in the server's time, so every screen turns its page on the same second.
    const turn = screenTurn(Date.now() + (session === null ? 0 : session.offsetMs()), ui.hold);
    const key = running ? `${Math.floor(Date.now() / RING_MS)}|${turn}|${Object.values(clocks).join()}` : null;
    if (key === null || key !== ringKey) {
      ringKey = key;
      paint();
      return;
    }
    // Between ring steps only the corner line is drawn, so a running clock never rewrites the whole view.
    paints.paint({ 'screen.fresh': renderScreen(model())['screen.fresh'] ?? null });
  }

  function readClock(podId: string): ClockNow | null {
    const pod = session?.get().snapshot?.pods.find((item) => item.id === podId) ?? null;
    if (pod === null || session === null) return null;
    return clockNow(pod.timer, session.offsetMs(), Date.now());
  }

  // ---------- the door ----------

  /**
   * Asks whether this screen's door still leads to this draft (section 10.1). A key is never counted by the server.
   * A typed code is counted only when it is wrong, so the check stops for good at the first "no such door". Only
   * that answer means a new code: a rest, a pause or a slow answer changes nothing.
   */
  async function checkDoor(): Promise<void> {
    const watched = slug;
    const held = own;
    const snap = session?.get().snapshot ?? null;
    if (checking || watched === null || held === null || ownState === 'changed' || snap === null) return;
    // Nothing to ask while a host link in this browser feeds the door, the door is shut, or the draft is over.
    if (snap.host !== null || snap.draft.status !== 'live' || !snap.draft.doorOpen || document.visibilityState !== 'visible') return;
    // Past its closing time the door leads nowhere, whatever an old snapshot says: that is no new code.
    if (pastClose(snap, Date.now() + (session?.offsetMs() ?? 0))) return;
    // A typed code costs the server two limiter rows a check, so it is asked less often than a key (section 10.1).
    if (held.key === null && Date.now() - checkedAt < SCREEN.codeDoorCheckMs) return;
    checkedAt = Date.now();
    checking = true;
    const found = await findDoor(deps, held.key !== null ? { key: held.key } : { code: held.code });
    checking = false;
    if (slug !== watched || own !== held) return;
    const after = session?.get().snapshot ?? null;
    const live = after !== null && after.draft.status === 'live' && !pastClose(after, Date.now() + (session?.offsetMs() ?? 0));
    const moved = found.ok ? found.slug !== watched : found.status === 404 && found.error === 'door';
    if (!moved || !live) return;
    ownState = 'changed';
    // The old door is dropped from tab storage too, so a reload never draws its QR again or asks about it again.
    store.clearScreenDoor(watched);
    paint();
  }

  async function goCode(): Promise<void> {
    if (ui.busy) return;
    const code = cleanDoorCode(ui.code);
    if (code === null) {
      ui = { ...ui, fieldError: SAID.needCode };
      wantFocus = true;
      alarm(SAID.needCode);
      paint();
      return;
    }
    ui = { ...ui, busy: true, fieldError: null };
    paint();
    const found = await findDoor(deps, { code });
    const next = found.ok ? found.slug : found.error === 'door-shut' ? (found.snapshot?.draft.slug ?? null) : null;
    if (isSlug(next)) {
      // The typed code is this screen's door from here on. It may lead to another draft than the one on show:
      // the code is the truth of what is live in the room.
      const typed: ScreenDoor = { key: null, code };
      store.setScreenDoor(next, typed);
      ui = { ...ui, busy: false, code: '', fieldError: null };
      if (slug === next) {
        own = typed;
        ownState = 'ok';
        paint();
      } else travel({ slug: next, view: null, pod: null });
      return;
    }
    let words: string = SAID.lookupDown;
    if (!found.ok && found.status !== 0) words = found.error === 'door' ? SAID.noDraft : messageFor({ error: found.error, retryAfterMs: found.retryAfterMs ?? undefined }, Date.now());
    ui = { ...ui, busy: false, fieldError: words };
    wantFocus = true;
    alarm(words);
    paint();
  }

  // ---------- the address ----------

  /**
   * Takes what a fragment held: keeps the door in the tab tier, cleans the address so no key or code stays in it,
   * and shows the draft. A host token in the fragment is dropped, never stored.
   */
  function land(next: Route, secrets: Secrets, push: boolean): void {
    const carried = next.slug === null ? null : doorFromSecrets(secrets);
    if (next.slug !== null && carried !== null) store.setScreenDoor(next.slug, carried);
    const clean = `${location.pathname}${routeHash({ slug: next.slug, view: null, pod: next.pod })}`;
    if (push) history.pushState(null, '', clean);
    else if (`${location.pathname}${location.search}${location.hash}` !== clean) history.replaceState(null, '', clean);
    enter(next, carried);
  }

  function travel(next: Route): void {
    land(next, {}, true);
  }

  function enter(next: Route, carried: ScreenDoor | null): void {
    const moved = slug !== next.slug;
    pinned = next.pod;
    top.dataset.drView = next.slug === null ? 'home' : 'draft';
    if (moved) {
      closeDraft();
      slug = next.slug;
      if (slug !== null) openDraft(slug);
    } else if (carried !== null) {
      // A new screen link opened in this tab: its door replaces the old one.
      own = carried;
      ownState = 'ok';
      checkedOnce = false;
      checkedAt = 0;
    }
    paint();
  }

  function openDraft(opened: string): void {
    own = store.screenDoor(opened);
    ownState = 'ok';
    checkedOnce = false;
    checkedAt = 0;
    const next = openSession({ slug: opened, page: 'screen', store, deps });
    session = next;
    next.on(() => onDraw());
    next.onSay((text, urgent) => (urgent ? alarm(text) : say(text)));
    next.start();
    unbind = bindPage(next);
  }

  function closeDraft(): void {
    if (unbind !== null) unbind();
    unbind = null;
    if (session !== null) session.stop();
    session = null;
    own = null;
    ownState = 'ok';
    clocks = {};
    ringKey = null;
    ui = { ...ui, hold: null };
  }

  function onDraw(): void {
    if (session === null) return;
    const snap = session.get().snapshot;
    if (!libraryAsked && snap !== null && snap.cubes.some((cube) => cube.libraryId !== null)) {
      libraryAsked = true;
      void loadLibrary(deps).then((cubes) => {
        library = cubes.size > 0 ? cubes : null;
        if (library !== null) paint();
      });
    }
    // A door from an old tab is asked about once, as soon as the draft is on screen.
    if (snap !== null && !checkedOnce) {
      checkedOnce = true;
      void checkDoor();
    }
    watchClocks();
    paint();
  }

  // ---------- taps ----------

  /** The Start tap: sound, the wake lock and full screen all need a tap, and each may be refused. */
  function begin(): void {
    ui = { ...ui, started: true };
    if (SCREEN.chime) canRing = chime.unlock() || canRing;
    void lock.set(true).catch(() => false);
    try {
      const el = top as HTMLElement & { webkitRequestFullscreen?: () => void };
      if (typeof el.requestFullscreen === 'function') void el.requestFullscreen().catch(() => undefined);
      else if (typeof el.webkitRequestFullscreen === 'function') el.webkitRequestFullscreen();
    } catch {
      // A browser that will not fill the screen still shows everything.
    }
    paint();
  }

  function forget(): void {
    if (slug !== null) store.clearScreenDoor(slug);
    ui = { ...ui, code: '', fieldError: null, busy: false };
    travel({ slug: null, view: null, pod: null });
  }

  onAct<ScreenAct>(
    root,
    (act) => {
      if (act === A.start) begin();
      else if (act === A.go) void goCode();
      else if (act === A.sound) {
        ui = { ...ui, sound: !ui.sound };
        // Turned on by a tap, so the sound may be unlocked here too.
        if (ui.sound && SCREEN.chime) canRing = chime.unlock() || canRing;
        paint();
      } else if (act === A.forget) forget();
      else if (act === A.hold) {
        // Held at the server's time of the tap, so the page on show is the one that stays.
        ui = { ...ui, hold: ui.hold === null ? Date.now() + (session === null ? 0 : session.offsetMs()) : null };
        paint();
      } else if (act === A.later) {
        ui = { ...ui, later: true };
        paint();
      }
    },
    page.signal,
  );

  onField(
    root,
    (field, value) => {
      if (field !== 'code') return;
      const hadError = ui.fieldError !== null;
      ui = { ...ui, code: value, fieldError: null };
      if (hadError) paint();
    },
    page.signal,
  );

  // Enter in the code box is its button. The field sits in no form, so the browser never sends anything itself.
  root.addEventListener(
    'keydown',
    (event) => {
      const el = event.target;
      if (event.key !== 'Enter' || event.isComposing || !(el instanceof HTMLInputElement) || el.dataset.field !== 'code') return;
      event.preventDefault();
      void goCode();
    },
    { signal: page.signal },
  );

  // A new screen link opened in this tab, or the Back button: the same reader runs again.
  const arrive = (): void => {
    const again = readRoute(location.hash);
    land(again.route, again.secrets, false);
  };
  window.addEventListener('hashchange', arrive, { signal: page.signal });
  window.addEventListener('popstate', arrive, { signal: page.signal });
  window.addEventListener('offline', () => paint(), { signal: page.signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      // A clock that ran out while nobody could see the screen never rings late.
      clocks = {};
      if (document.visibilityState === 'visible') beat();
    },
    { signal: page.signal },
  );

  ticker(root, readClock);
  window.setInterval(beat, 1000);
  window.setInterval(() => void checkDoor(), SCREEN.doorCheckMs);
  // A screen that reloads with nobody near it: the Start card steps aside, and a quiet Start stays in the foot row.
  window.setTimeout(() => {
    if (ui.started || ui.later) return;
    ui = { ...ui, later: true };
    paint();
  }, SCREEN.startCardMs);

  land(landed.route, landed.secrets, false);
}

const root = document.querySelector<HTMLElement>('[data-drafts-root]');
if (root !== null && location.pathname.startsWith(PAGES.screen)) start(root);
