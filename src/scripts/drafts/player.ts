// The player page entry and controller (lane E): home, join and play, on one page for every draft. It reads the
// fragment once, before anything else, stores what it holds and strips the secrets from the address (rule R7). Then
// it opens a session for the draft, turns every tap into a body through a builder in `actions.ts`, and draws the
// parts `renderPlayer` returns. It holds no decisions of its own: the phase, the ranking to show and every answer
// come from `select.ts`, `sync.ts` and the server. This page never sends the host header and never loads staging
// code; the home demo is its one lazy chunk.
// Spec: docs/drafts/PAGES.md sections 2, 3, 6, 7.1, 11, 14 and 15.
import { cleanDoorCode, isId, isSlug } from '@/lib/drafts/codes';
import { PLAYER_ACT, SCORE_KEYS } from '@/lib/drafts/client/acts';
import type { PlayerAct } from '@/lib/drafts/client/acts';
import { agreeBody, ballotBody, joinBody, leaveBody, playerDropBody, reattachBody, releaseBody, renameBody, reportBody } from '@/lib/drafts/client/actions';
import type { PlayerBody } from '@/lib/drafts/client/actions';
import { DRAFTS_APP, PAGES } from '@/lib/drafts/client/app';
import { hideUntil, installHelp, installNudge } from '@/lib/drafts/client/install';
import { clockNow } from '@/lib/drafts/client/clock';
import type { ClockNow } from '@/lib/drafts/client/clock';
import type { Conn, Pending, PlayerField, PlayerModel, PlayerUi, Settled } from '@/lib/drafts/client/model';
import { PLAYER_LABEL, renderPlayer, scoreLine } from '@/lib/drafts/client/render-player';
import { meRefusal } from '@/lib/drafts/client/render-player-me';
import { draftLink, hostLink, readPasted, readRoute, routeHash } from '@/lib/drafts/client/route';
import type { Route, Secrets } from '@/lib/drafts/client/route';
import { findDoor, loadLibrary, openSession, peekVersion } from '@/lib/drafts/client/runner';
import type { Session } from '@/lib/drafts/client/runner';
import { ballotShown, myMatch, mySeat, namesOf, playerPhase } from '@/lib/drafts/client/select';
import { openStore } from '@/lib/drafts/client/store';
import type { Door, MineEntry, Prefs, StorageLike } from '@/lib/drafts/client/store';
import { pendingOf } from '@/lib/drafts/client/sync';
import { messageFor, noticeText } from '@/lib/drafts/client/text';
import type { PublicCube } from '@/lib/cube-library';
import { readResult } from '@/lib/drafts/pod-read';
import { DRAFT_LIMITS, DRAFT_MESSAGES } from '@/lib/drafts/shared';
import type { PodView, Snapshot } from '@/lib/drafts/shared';
import type { CubeId, MatchResult, PlayerId } from '@/lib/drafts/types';
import { cleanHandle, handleKey } from '@/lib/drafts/validate';
import { alarm, copy, hold, hush, isSheetStep, onAct, onField, painter, say, sheet, ticker, wake } from '@/scripts/drafts/dom';
import { watchInstall } from '@/scripts/drafts/install';
import type { InstallWatch } from '@/scripts/drafts/install';
import { bindPage, browserDeps } from '@/scripts/drafts/net';

// The fragment is read here, once, before any other code of this page runs and before any await (rule R7).
const landed = readRoute(location.hash);

const A = PLAYER_ACT;
const L = PLAYER_LABEL;
const KNOWN: ReadonlySet<string> = new Set(Object.values(PLAYER_ACT));
const TABS = ['now', 'pod', 'standings', 'cubes'] as const;
type Tab = (typeof TABS)[number];
const isTab = (value: unknown): value is Tab => TABS.some((tab) => tab === value);

/** The controller's own sentences: answers that read differently by where the person stands (sections 3.2, 3.3). */
const SAID = {
  noDraft: 'No open draft has that code. Check it with a host. If the draft is over, open it from My drafts.',
  oldCode: "That code is out of date. Ask for the new code on a host's screen and type it here.",
  shutPick: 'The door is shut. Ask a host to open it, then pick your name again.',
  needCode: 'Type the door code first.',
  manyTries: 'Too many tries from this network.',
  lookupDown: 'Drafts are not working right now. Try again in a moment.',
  badLink: 'That is not a draft link from this site.',
  screenLink: 'That link is for a room screen. It does not open on this page.',
  noWake: 'This phone will not keep the screen on.',
  copied: 'Copied.',
  notCopied: 'Could not copy the link. Copy it from the address bar.',
  noInstall: 'This browser did not show its install box. Use the browser menu to add the app.',
  noDemo: 'The demo did not load. Try again.',
  joining: 'Lots of people are joining.',
  askHost: 'Ask a host to settle this one.',
  letGo: 'This phone let go of the name.',
  left: 'You left the draft.',
  sent: 'Sent.',
  saved: 'Saved.',
  timeUp: 'Time.',
} as const;

/** The labels of this page's writes, as the held sheet and the "not sent" lines show them. */
const LABEL = {
  join: (handle: string): string => `Join as ${handle}`,
  reattach: (handle: string): string => (handle === '' ? 'Pick your name' : `Pick the name ${handle}`),
  ballot: 'Your ranking',
  report: (score: string): string => `Result: ${score}`,
  agree: 'Agree with the score on record',
  drop: 'Drop out',
  release: 'Let go of this name',
  rename: (handle: string): string => `Change my name to ${handle}`,
  leave: 'Leave the draft',
} as const;

/** The clock speaks when this much time is left, and at time (section 11.1). */
const CLOCK_MARKS: readonly number[] = [600_000, 300_000, 60_000];
/** How long "A host changed the clock" shows. The view uses the same span. */
const CLOCK_NOTE_MS = 8_000;
/** The seat reveal plays once per draft on a device; after this long it counts as seen. */
const REVEAL_MS = 1_600;

function storageOf(kind: 'localStorage' | 'sessionStorage'): StorageLike | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

/** '1st', '2nd', '3rd', '4th', '11th'. */
function nth(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
}

function freshUi(): PlayerUi {
  return {
    tab: 'now',
    podId: null,
    eventStandings: false,
    sheet: null,
    code: '',
    handle: '',
    pasted: '',
    watching: false,
    ballot: null,
    score: { more: false, won: 2, lost: 0, drawn: 0 },
    fieldError: null,
    fieldErrorAt: null,
    note: null,
    clockChangedAt: null,
    wake: false,
    newName: '',
  };
}

function start(root: HTMLElement): void {
  const store = openStore(storageOf('localStorage'), storageOf('sessionStorage'), () => Date.now());
  const deps = browserDeps();
  const paints = painter(root);
  const page = new AbortController();
  const lock = wake();
  const top = document.documentElement;
  const dialog = root.querySelector<HTMLElement>('dialog[data-sheet]');
  // Read once, at the start: whether the phone asks to save data, and the address this page is served from.
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  const origin = location.origin;

  let route: Route | null = null;
  let session: Session | null = null;
  let unbind: (() => void) | null = null;
  /** The door key or typed code for the draft on screen, until a join settles. */
  let door: Door | null = null;
  let ui: PlayerUi = freshUi();
  let prefs: Prefs = store.prefs();
  let mine: MineEntry[] = [];
  let savedName: string | null = store.savedName();
  let hostHere = false;
  /** M3: the install watcher, only while the owner's switch is on. */
  const installing: InstallWatch | null = DRAFTS_APP.installable ? watchInstall(() => paintSoon()) : null;
  let library: ReadonlyMap<string, PublicCube> | null = null;
  let libraryAsked = false;
  let demoOff: (() => void) | null = null;
  let demoLoading = false;
  let looking = false;
  let ballotTurn = 0;
  let sheetShown: string | null = null;
  let wantFocus: string | null = null;
  let clockShown = false;
  let beatKey = '';
  let revealTimer: number | null = null;
  /** The join's wait is a network fault, not a queue at the door, so no countdown is promised. */
  let lineTrouble = false;
  /** Held writes the person was already asked about on this visit to the page. */
  const asked = new Set<string>();
  /** The clock of this player's pod as the last snapshot gave it, to tell a host's change from a new round. */
  let clockSeen: { pod: string; round: number; idle: boolean; key: string } | null = null;
  /** The same clock as the ticker last read it, for the spoken marks. */
  let clockHeard: { key: string; state: ClockNow['state']; leftMs: number; lastMinute: boolean } | null = null;
  let myPodId: string | null = null;
  let paintQueued = false;
  /** A note or a field refusal was on the page at the last paint, so the alert region may still hold its words. */
  let loud = false;

  /** A refusal line and the field it sits under, set together. */
  const refuseAt = (field: PlayerField, words: string): void => {
    ui.fieldError = words;
    ui.fieldErrorAt = field;
  };
  /** Takes the refusal line away, with its field. */
  const clearRefusal = (): void => {
    ui.fieldError = null;
    ui.fieldErrorAt = null;
  };

  const sheets = sheet(root, () => {
    ui.sheet = null;
    paint();
  });

  const snapshot = (): Snapshot | null => session?.get().snapshot ?? null;
  const pendingNow = (): Pending[] => (session === null ? [] : pendingOf(session.get()));
  const doorBusy = (): boolean => pendingNow().some((write) => write.kind === 'join' || write.kind === 'reattach');
  const phaseNow = (): PlayerModel['phase'] =>
    playerPhase({ slug: route?.slug ?? null, snapshot: snapshot(), trouble: session?.get().trouble ?? null, door, watching: ui.watching });

  // ---------- the model and the paint ----------

  /** "Lots of people are joining. Trying again in 40 seconds.", while a join waits out a short 429 (section 3.3). */
  function waitNote(pending: readonly Pending[], deviceNow: number): string | null {
    const write = pending.find((one) => (one.kind === 'join' || one.kind === 'reattach') && one.state === 'waiting' && one.retryAt !== null);
    if (write === undefined || write.retryAt === null || lineTrouble) return null;
    const seconds = Math.ceil((write.retryAt - deviceNow) / 1000);
    return seconds > 3 ? `${SAID.joining} Trying again in ${seconds} seconds.` : null;
  }

  function model(): PlayerModel {
    const state = session === null ? null : session.get();
    const snap = state?.snapshot ?? null;
    const offsetMs = session === null ? 0 : session.offsetMs();
    const deviceNow = Date.now();
    const pending = state === null ? [] : pendingOf(state);
    const phase = phaseNow();
    // A ranking being edited belongs to one flight. Once seats are out, or another flight opens, it is over.
    if (ui.ballot !== null && snap !== null && phase.kind !== 'trouble' && (phase.kind !== 'rank' || phase.flightId !== ui.ballot.flightId)) ui.ballot = null;
    const lineConn: Conn = state === null ? 'ok' : state.conn;
    const conn: Conn = lineConn === 'reconnecting' && navigator.onLine === false ? 'offline' : lineConn;
    // M3: install help. Null, and so nothing drawn, while `DRAFTS_APP.installable` is off.
    const help = installing === null ? null : installHelp({ installable: DRAFTS_APP.installable, env: installing.env() });
    return {
      phase,
      snapshot: snap,
      ui: { ...ui, note: waitNote(pending, deviceNow) ?? ui.note },
      net: { conn, lastGoodAt: state?.lastGoodAt ?? null },
      pending,
      offsetMs,
      nowMs: deviceNow + offsetMs,
      savedName,
      mine,
      hostHere,
      standalone: top.hasAttribute('data-dr-standalone'),
      install: help,
      installNudge: installNudge({ help, hiddenUntil: prefs.installHiddenUntil, nowMs: deviceNow, drafts: mine.length }),
      library,
      saveData,
      origin,
    };
  }

  function paint(): void {
    const current = model();
    const parts = renderPlayer(current);
    paints.paint(parts);
    // The alert region read the note or the refusal out. Once neither is on the page, its words go too.
    const nowLoud = current.ui.note !== null || current.ui.fieldError !== null;
    if (loud && !nowLoud) hush();
    loud = nowLoud;
    clockShown = parts['now.clock'] !== null && parts['now.clock'] !== undefined;
    document.title = current.snapshot === null ? DRAFTS_APP.name : `${current.snapshot.draft.title} | ${DRAFTS_APP.shortName}`;

    const kind = ui.sheet?.kind ?? null;
    if (kind === null) sheets.close();
    else {
      sheets.open();
      // A sheet that turned into another one: the safe choice takes the focus, as it does when a sheet opens.
      if (sheetShown !== null && sheetShown !== kind && dialog !== null) (dialog.querySelector<HTMLElement>('[autofocus]') ?? dialog.querySelector<HTMLElement>('button, a[href]'))?.focus();
    }
    sheetShown = kind;

    if (wantFocus !== null) {
      for (const el of root.querySelectorAll<HTMLElement>('[data-field]')) if (el.dataset.field === wantFocus) el.focus();
      wantFocus = null;
    }
    reveal(current);
  }

  /** One paint after the current work, however many callers ask. */
  function paintSoon(): void {
    if (paintQueued) return;
    paintQueued = true;
    void Promise.resolve().then(() => {
      paintQueued = false;
      paint();
    });
  }

  /** The seat reveal plays once per draft on this device (section 3.7). */
  function reveal(current: PlayerModel): void {
    const slug = route?.slug ?? null;
    if (slug === null) return;
    if (prefs.seatSeen.includes(slug)) {
      top.dataset.drSeatSeen = '';
      return;
    }
    delete top.dataset.drSeatSeen;
    if (current.phase.kind !== 'seat' || ui.tab !== 'now' || revealTimer !== null) return;
    revealTimer = window.setTimeout(() => {
      revealTimer = null;
      prefs = { ...prefs, seatSeen: [...prefs.seatSeen.filter((item) => item !== slug), slug].slice(-40) };
      store.setPrefs(prefs);
      if (route?.slug === slug) top.dataset.drSeatSeen = '';
    }, REVEAL_MS);
  }

  // ---------- the address ----------

  /**
   * Takes what a fragment held: stores the secrets, cleans the address, and shows the route. A host link opened on
   * this page is stored and handed to the host page (section 2.3).
   */
  function land(next: Route, secrets: Secrets, push: boolean): void {
    if (next.slug !== null && secrets.hostToken !== undefined) {
      const bare = routeHash({ slug: next.slug, view: null, pod: null });
      store.setHostToken(next.slug, secrets.hostToken);
      history.replaceState(null, '', `${location.pathname}${bare}`);
      // With storage blocked the token would not reach the host page, so the link itself carries it there.
      location.replace(store.lasting ? `${PAGES.host}${bare}` : hostLink(location.origin, next.slug, secrets.hostToken));
      return;
    }
    if (next.slug !== null && secrets.doorKey !== undefined) {
      store.setDoor(next.slug, { key: secrets.doorKey });
      if (route !== null && route.slug === next.slug) door = { key: secrets.doorKey };
    }
    const clean = `${location.pathname}${routeHash(next)}`;
    // With a sheet open, the newest step is the sheet's own. A new address takes that step over, so Back from it
    // never lands on a spent sheet step.
    if (push && isSheetStep(history.state)) history.replaceState(null, '', clean);
    else if (push) history.pushState(null, '', clean);
    else if (`${location.pathname}${location.search}${location.hash}` !== clean) history.replaceState(history.state, '', clean);
    enter(next);
  }

  /** Goes to a route by a tap: a new history step, so Back comes back here. */
  function travel(next: Route): void {
    land(next, {}, true);
  }

  /** A tab or pod change: a new history step with `v=` and `p=`, so the phone's Back button steps through tabs. */
  function pushView(): void {
    if (route === null || route.slug === null) return;
    route = { slug: route.slug, view: ui.tab === 'now' ? null : ui.tab, pod: ui.podId };
    const next = `${location.pathname}${routeHash(route)}`;
    if (`${location.pathname}${location.hash}` !== next) {
      // As in `land`: a view change with a sheet open takes the sheet's step over.
      if (isSheetStep(history.state)) history.replaceState(null, '', next);
      else history.pushState(null, '', next);
    }
    top.dataset.drView = 'draft';
  }

  function enter(next: Route): void {
    const moved = route === null || route.slug !== next.slug;
    route = next;
    top.dataset.drView = next.slug === null ? 'home' : 'draft';
    if (moved) {
      closeDraft();
      ui = { ...freshUi(), wake: ui.wake };
      if (next.slug === null) enterHome();
      else openDraft(next.slug);
    }
    const tabBefore = ui.tab;
    ui.tab = isTab(next.view) ? next.view : 'now';
    ui.podId = next.pod;
    paint();
    // A new draft, or another tab by Back or Forward, starts at its top. A redraw of the same tab never scrolls.
    if (moved || ui.tab !== tabBefore) toTop();
  }

  /**
   * The top of the main area. Without this a tab opens at the scroll position of the one before it, with its
   * heading under the top bar. Called on a tab change only, never on a poll's redraw.
   */
  function toTop(): void {
    window.scrollTo(0, 0);
    const main = root.querySelector<HTMLElement>('main');
    if (main !== null && main.scrollTop !== 0) main.scrollTop = 0;
  }

  function enterHome(): void {
    mine = store.mine();
    savedName = store.savedName();
    hostHere = false;
    const live = mine
      .filter((entry) => entry.status === 'live')
      .sort((a, b) => b.seenAt - a.seenAt)
      .slice(0, 5);
    for (const entry of live) {
      void peekVersion(deps, entry.slug).then((seen) => {
        if (seen === null) return;
        if (seen === 'gone') store.forget(entry.slug);
        else if (seen.status !== entry.status) store.remember({ ...entry, status: seen.status });
        else return;
        mine = store.mine();
        if (route !== null && route.slug === null) paint();
      });
    }
  }

  function openDraft(slug: string): void {
    door = store.door(slug);
    hostHere = store.hostToken(slug) !== null;
    savedName = store.savedName();
    const opened = openSession({ slug, page: 'player', store, deps });
    session = opened;
    opened.on(() => onDraw());
    opened.onSay((text, urgent) => heard(text, urgent));
    opened.start();
    unbind = bindPage(opened);
  }

  function closeDraft(): void {
    if (unbind !== null) unbind();
    unbind = null;
    if (session !== null) session.stop();
    session = null;
    door = null;
    lineTrouble = false;
    clockSeen = null;
    clockHeard = null;
    myPodId = null;
    asked.clear();
    if (revealTimer !== null) window.clearTimeout(revealTimer);
    revealTimer = null;
    if (demoOff !== null) demoOff();
    demoOff = null;
    delete top.dataset.drSeatSeen;
  }

  /** Lets go of the door: the join settled, or the code turned out to be old (section 7.1). */
  function dropDoor(): void {
    if (route !== null && route.slug !== null) store.clearDoor(route.slug);
    door = null;
  }

  // ---------- what the session tells the page ----------

  function heard(text: string, urgent: boolean): void {
    if (urgent) alarm(text);
    else say(text);
    if (text.startsWith('Not sent yet')) lineTrouble = true;
    // Unsent writes have their own line and sheet. Anything else that needs a tap is also shown on the page.
    else if (urgent && !text.startsWith('Not sent')) ui.note = text;
    paintSoon();
  }

  function onDraw(): void {
    if (session === null) return;
    const state = session.get();
    const snap = state.snapshot;
    const pending = pendingOf(state);
    if (!pending.some((write) => write.kind === 'join' || write.kind === 'reattach')) lineTrouble = false;

    // A host's change to the clock of this player's pod, as against a new round or a first start.
    const seat = snap === null ? null : mySeat(snap);
    myPodId = seat?.pod.id ?? null;
    if (seat === null) clockSeen = null;
    else {
      const timer = seat.pod.timer;
      const key = timer.state === 'running' ? `running|${timer.endsAt}|${timer.lengthMs}` : `${timer.state}|${timer.remainingMs}|${timer.lengthMs}`;
      if (clockSeen !== null && clockSeen.pod === seat.pod.id && clockSeen.round === timer.round && !clockSeen.idle && clockSeen.key !== key) {
        ui.clockChangedAt = Date.now() + session.offsetMs();
      }
      clockSeen = { pod: seat.pod.id, round: timer.round, idle: timer.state === 'idle', key };
    }

    // Library extras come after the first paint. On a phone that asks to save data the one small list is still
    // read, for the card counts and the list links; the views leave every picture out (`model.saveData`).
    if (!libraryAsked && snap !== null && snap.cubes.some((cube) => cube.libraryId !== null)) {
      libraryAsked = true;
      void loadLibrary(deps).then((cubes) => {
        library = cubes.size > 0 ? cubes : null;
        if (library !== null) paint();
      });
    }

    // A write that stopped trying asks the person once: send it now, or discard it.
    if (ui.sheet !== null && ui.sheet.kind === 'held') {
      const id = ui.sheet.id;
      if (!pending.some((write) => write.id === id)) ui.sheet = null;
    }
    if (ui.sheet === null) {
      const held = pending.find((write) => write.state === 'held' && write.ask && !asked.has(write.id));
      if (held !== undefined) {
        asked.add(held.id);
        ui.sheet = { kind: 'held', id: held.id };
      }
    }
    paint();
  }

  /** Once a second: the join countdown, the "checked" line under a clock, and the end of the clock note. */
  function beat(): void {
    if (session === null || document.visibilityState !== 'visible') return;
    const deviceNow = Date.now();
    const noteOn = ui.clockChangedAt !== null && deviceNow + session.offsetMs() - ui.clockChangedAt < CLOCK_NOTE_MS;
    if (ui.clockChangedAt !== null && !noteOn) ui.clockChangedAt = null;
    const key = `${waitNote(pendingNow(), deviceNow) ?? ''}|${clockShown ? Math.floor(deviceNow / 5000) : ''}|${noteOn}`;
    if (key === beatKey) return;
    beatKey = key;
    // A repaint never lands under a keyboard for the sake of a countdown.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && active.dataset.field !== undefined) return;
    paint();
  }

  /** The time left on a pod's clock, for the ticker. For this player's own pod it also speaks the marks. */
  function readClock(podId: string): ClockNow | null {
    const snap = snapshot();
    const pod = snap?.pods.find((item) => item.id === podId) ?? null;
    if (pod === null || session === null) return null;
    const now = clockNow(pod.timer, session.offsetMs(), Date.now());
    if (pod.id === myPodId) listenClock(pod, now);
    return now;
  }

  function listenClock(pod: PodView, now: ClockNow): void {
    const key = `${pod.id}|${now.round}`;
    const last = clockHeard;
    clockHeard = { key, state: now.state, leftMs: now.leftMs, lastMinute: now.lastMinute };
    if (last === null || last.key !== key) return;
    const where = now.round <= 0 ? 'to draft and build' : `in round ${now.round}`;
    if (last.state === 'running' && now.state === 'running') {
      for (const mark of CLOCK_MARKS) {
        if (last.leftMs > mark && now.leftMs <= mark) say(`${mark / 60_000 === 1 ? '1 minute' : `${mark / 60_000} minutes`} left ${where}.`);
      }
    }
    if (last.state === 'running' && now.state === 'time') say(SAID.timeUp);
    // The state word and the note under the clock are drawn, not ticked.
    if (last.state !== now.state || last.lastMinute !== now.lastMinute) paintSoon();
  }

  // ---------- home ----------

  async function goCode(pressed: HTMLElement | null): Promise<void> {
    if (looking) return;
    const code = cleanDoorCode(ui.code);
    if (code === null) {
      refuseAt('code', L.codeRule);
      wantFocus = 'code';
      paint();
      return;
    }
    looking = true;
    hold(root, true, pressed);
    const found = await findDoor(deps, { code });
    looking = false;
    hold(root, false, pressed);
    const slug = found.ok ? found.slug : found.error === 'door-shut' ? (found.snapshot?.draft.slug ?? null) : null;
    if (isSlug(slug)) {
      // The typed code is the door from here on. A shut door still shows the draft, so people see they found it.
      store.setDoor(slug, { code });
      ui.code = '';
      clearRefusal();
      ui.watching = false;
      if (route !== null && route.slug === slug) {
        door = { code };
        paint();
      } else travel({ slug, view: null, pod: null });
      return;
    }
    let words: string = SAID.lookupDown;
    if (!found.ok && found.status !== 0) {
      words = found.error === 'door' ? SAID.noDraft : messageFor({ error: found.error, retryAfterMs: found.retryAfterMs ?? undefined }, Date.now());
      if (found.error === 'slow') words = words.replace('Too many tries.', SAID.manyTries);
    }
    refuseAt('code', words);
    alarm(words);
    paint();
  }

  function pasteOpen(): void {
    const refuse = (words: string): void => {
      refuseAt('pasted', words);
      wantFocus = 'pasted';
      alarm(words);
    };
    const read = readPasted(ui.pasted, location.origin);
    if (read === null || read.page === 'new') return refuse(SAID.badLink);
    if (read.page === 'screen') return refuse(SAID.screenLink);
    const { route: next, secrets } = readRoute(read.hash);
    if (next.slug === null) return refuse(SAID.badLink);
    ui.pasted = '';
    clearRefusal();
    if (read.page === 'host' && secrets.hostToken === undefined) {
      location.assign(`${PAGES.host}${routeHash({ slug: next.slug, view: null, pod: null })}`);
      return;
    }
    land(next, secrets, true);
  }

  async function tryDemo(pressed: HTMLElement): Promise<void> {
    const holder = root.querySelector<HTMLElement>('[data-demo]');
    if (holder === null || demoOff !== null || demoLoading) return;
    demoLoading = true;
    pressed.dataset.working = '';
    try {
      const { mountDemo } = await import('@/scripts/drafts/demo');
      if (route !== null && route.slug === null && holder.isConnected) {
        demoOff = mountDemo(holder);
        holder.scrollIntoView({ block: 'nearest' });
      }
    } catch {
      ui.note = SAID.noDemo;
      alarm(SAID.noDemo);
      paint();
    } finally {
      demoLoading = false;
      delete pressed.dataset.working;
    }
  }

  // ---------- join ----------

  function join(typed: string): void {
    const slug = route?.slug ?? null;
    if (session === null || slug === null || doorBusy()) return;
    const handle = cleanHandle(typed);
    if (handle === null) {
      refuseAt('handle', DRAFT_MESSAGES.name);
      wantFocus = 'handle';
      return;
    }
    if (door === null) {
      ui.note = SAID.needCode;
      return;
    }
    const key = handleKey(handle);
    const wantedId = snapshot()?.players.find((player) => handleKey(player.handle) === key)?.id ?? null;
    void session.player(joinBody(door, handle, deps.ids), { label: LABEL.join(handle) }).then((settled) => afterDoor(settled, 'join', handle, wantedId, slug));
  }

  function reattach(playerId: string | undefined, switching: boolean): void {
    const slug = route?.slug ?? null;
    const snap = snapshot();
    if (session === null || slug === null || !isId(playerId) || doorBusy()) return;
    const handle = snap?.players.find((player) => player.id === playerId)?.handle ?? '';
    ui.sheet = null;
    if (door === null) {
      ui.note = snap !== null && !snap.draft.doorOpen ? SAID.shutPick : SAID.needCode;
      return;
    }
    const body = reattachBody(door, playerId, deps.ids, switching ? { switch: true } : undefined);
    void session.player(body, { label: LABEL.reattach(handle) }).then((settled) => afterDoor(settled, 'reattach', handle, playerId, slug));
  }

  function afterDoor(settled: Settled, kind: 'join' | 'reattach', handle: string, wantedId: PlayerId | null, slug: string): void {
    if (route === null || route.slug !== slug) return;
    if (settled.ok) {
      if (cleanHandle(handle) !== null) {
        store.saveName(handle);
        savedName = store.savedName();
      }
      dropDoor();
      ui.sheet = null;
      ui.handle = '';
      clearRefusal();
      ui.note = null;
      ui.watching = false;
      paint();
      return;
    }
    if (settled.status === 0) {
      if (settled.error !== 'not-you') ui.note = settled.message;
      paint();
      return;
    }
    let words: string | null = settled.message;
    switch (settled.error) {
      case 'name':
        refuseAt('handle', settled.message);
        wantFocus = 'handle';
        break;
      case 'door':
        dropDoor();
        ui.sheet = null;
        refuseAt('code', SAID.oldCode);
        words = SAID.oldCode;
        break;
      case 'door-shut':
        ui.sheet = null;
        words = kind === 'reattach' ? SAID.shutPick : settled.message;
        ui.note = words;
        break;
      case 'name-taken': {
        const taken = settled.answer?.playerId;
        if (isId(taken)) {
          ui.sheet = { kind: 'clash', playerId: taken, handle };
          words = null;
        } else refuseAt('handle', settled.message);
        break;
      }
      case 'other-player':
        // The attached snapshot shows who this phone holds. The door stays, since a switch needs it.
        ui.sheet = { kind: 'other-player', wanted: handle, wantedId };
        words = null;
        break;
      case 'closed':
        ui.sheet = null;
        words = null;
        break;
      default:
        ui.sheet = null;
        ui.note = settled.message;
    }
    if (words !== null) alarm(words);
    paint();
  }

  // ---------- ranking ----------

  function rank(name: PlayerAct, cubeId: string | undefined): void {
    const snap = snapshot();
    const me = snap?.me ?? null;
    const phase = phaseNow();
    if (session === null || snap === null || me === null || me.contested || phase.kind !== 'rank' || !isId(cubeId)) return;
    const cube = snap.cubes.find((item) => item.id === cubeId);
    if (cube === undefined) return;
    const flightId = phase.flightId;
    const local = ui.ballot !== null && ui.ballot.flightId === flightId ? ui.ballot : null;
    const pending = pendingNow();
    const shown = ballotShown(me, local, pending);
    const offered = new Set<CubeId>(snap.cubes.map((item) => item.id));
    const ranking = shown.ranking.filter((id, i) => offered.has(id) && shown.ranking.indexOf(id) === i);
    let avoid = shown.avoid.filter((id) => offered.has(id) && !ranking.includes(id));
    const at = ranking.indexOf(cubeId);
    let line = '';

    if (name === A.rankIt) {
      if (at >= 0) return;
      if (avoid.includes(cubeId)) {
        avoid = avoid.filter((id) => id !== cubeId);
        ui.note = `${cube.name} is no longer marked to avoid.`;
      }
      ranking.push(cubeId);
      line = `${cube.name} is now ${nth(ranking.length)} of ${ranking.length}.`;
    } else if (name === A.rankUp || name === A.rankDown) {
      const to = name === A.rankUp ? at - 1 : at + 1;
      if (at < 0 || to < 0 || to >= ranking.length) return;
      [ranking[at], ranking[to]] = [ranking[to], ranking[at]];
      line = `${cube.name} is now ${nth(to + 1)} of ${ranking.length}.`;
    } else if (name === A.rankRemove) {
      if (at < 0) return;
      ranking.splice(at, 1);
      line = `${cube.name} is off your order.`;
    } else if (avoid.includes(cubeId)) {
      avoid = avoid.filter((id) => id !== cubeId);
      line = `${cube.name} is no longer marked to avoid.`;
    } else {
      if (avoid.length >= DRAFT_LIMITS.avoidMarks) return;
      if (at >= 0) {
        ranking.splice(at, 1);
        ui.note = `${cube.name} came off your order, since it is now marked to avoid.`;
      }
      avoid = [...avoid, cubeId];
      line = `${cube.name} is marked to avoid.`;
    }

    say(line);
    ui.ballot = { flightId, ranking, avoid, dirty: true, savedAt: local?.savedAt ?? null };
    const entry = me.entries.find((item) => item.flightId === flightId);
    // A ranking that is stored, or on its way, is taken back by an empty one. Otherwise an empty one sends nothing.
    const stored = entry?.hasBallot === true || pending.some((write) => write.kind === 'ballot');
    const body = ballotBody(flightId, ranking, avoid, stored);
    if (body === null) {
      ui.ballot.dirty = false;
      return;
    }
    ballotTurn += 1;
    const turn = ballotTurn;
    void session.player(body, { label: LABEL.ballot }).then((settled) => afterBallot(settled, turn, flightId));
  }

  function afterBallot(settled: Settled, turn: number, flightId: string): void {
    const newest = turn === ballotTurn && ui.ballot !== null && ui.ballot.flightId === flightId;
    if (settled.ok) {
      if (newest && ui.ballot !== null) {
        ui.ballot = { ...ui.ballot, dirty: false, savedAt: Date.now() };
        say(SAID.saved);
      }
      paint();
      return;
    }
    if (settled.status === 0) {
      // Replaced by a newer ranking, or held for the person: the status line says which. Dropped: the hold changed.
      if (settled.error === 'not-you' && newest) ui.ballot = null;
      paint();
      return;
    }
    // Refused: seats are out, or a host has to confirm this phone. The server's copy shows from here.
    if (newest) ui.ballot = null;
    ui.note = settled.message;
    alarm(settled.message);
    paint();
  }

  // ---------- results, drop and release ----------

  /** This player's open match in the latest round of their pod, or null. */
  function openMatch(): { pod: PodView; round: number; side: 'a' | 'b'; a: string; b: string; result: MatchResult | null } | null {
    const snap = snapshot();
    const me = snap?.me ?? null;
    if (snap === null || me === null || snap.draft.status !== 'live') return null;
    const pod = mySeat(snap)?.pod ?? null;
    const found = pod === null ? null : myMatch(pod, me.playerId);
    if (pod === null || found === null || found.match === null || found.side === null || found.match.b === null) return null;
    const names = namesOf(snap);
    return {
      pod,
      round: found.round.number,
      side: found.side,
      a: names.players.get(found.match.a) || '',
      b: names.players.get(found.match.b) || '',
      result: found.match.result,
    };
  }

  /** What every write but a join or a ranking does with its answer: notices and refusals go on the page. */
  function afterWrite(settled: Settled, quiet = false): void {
    const snap = snapshot();
    if (settled.ok) {
      const lines = snap === null ? [] : (settled.answer.notices ?? []).map((notice) => noticeText(notice, namesOf(snap), 'player')).filter((text) => text !== '');
      if (lines.length > 0) {
        ui.note = lines.join(' ');
        say(ui.note);
      } else if (!quiet) say(SAID.sent);
    } else if (settled.status !== 0) {
      ui.note = settled.message;
      alarm(settled.message);
    }
    paint();
  }

  function sendScore(): void {
    const match = openMatch();
    const open = ui.sheet;
    ui.sheet = null;
    if (session === null || match === null || open === null) {
      ui.note = L.scoreGone;
      return;
    }
    let body: PlayerBody | null = null;
    if (open.kind === 'confirm-score') body = reportBody(match.pod.id, match.round, open.key);
    else if (open.kind === 'other-score') body = reportBody(match.pod.id, match.round, '', { won: ui.score.won, lost: ui.score.lost, drawn: ui.score.drawn });
    const result = body !== null && body.action === 'report' ? readResult(body.result, match.side) : null;
    if (body === null || result === null) {
      ui.note = L.badScore;
      return;
    }
    ui.score = freshUi().score;
    void session.player(body, { label: LABEL.report(scoreLine(result, match.side, match.a, match.b)) }).then((settled) => afterWrite(settled));
  }

  function agree(): void {
    const match = openMatch();
    if (session === null || match === null || match.result === null) return;
    const body = agreeBody(match.pod.id, match.round, match.result, match.side);
    if (body === null) {
      ui.note = SAID.askHost;
      return;
    }
    void session.player(body, { label: LABEL.agree }).then((settled) => afterWrite(settled));
  }

  function openDrop(): void {
    const match = openMatch();
    ui.sheet = { kind: 'drop', askWon: match !== null && match.result === null };
  }

  function drop(won: 0 | 1): void {
    const snap = snapshot();
    const pod = snap === null ? null : (mySeat(snap)?.pod ?? null);
    ui.sheet = null;
    if (session === null || pod === null) return;
    void session.player(playerDropBody(pod.id, won), { label: LABEL.drop }).then((settled) => afterWrite(settled));
  }

  function release(): void {
    ui.sheet = null;
    if (session === null) return;
    void session.player(releaseBody(), { label: LABEL.release }).then((settled) => {
      if (settled.ok) {
        ui.watching = false;
        ui.ballot = null;
        say(SAID.letGo);
      }
      afterWrite(settled, true);
    });
  }

  /**
   * Change my name (section 3.14). The name is cleaned here first; a refusal about the name sits under the field
   * and the sheet stays. `fromOther` is "Change my name to X" on the other-player sheet, which has no field.
   */
  function rename(typed: string, fromOther: boolean): void {
    if (session === null) return;
    const handle = cleanHandle(typed);
    if (handle === null) {
      if (fromOther) {
        ui.sheet = null;
        ui.note = DRAFT_MESSAGES.name;
        alarm(DRAFT_MESSAGES.name);
      } else {
        refuseAt('newName', DRAFT_MESSAGES.name);
        wantFocus = 'newName';
        alarm(DRAFT_MESSAGES.name);
      }
      return;
    }
    void session.player(renameBody(handle), { label: LABEL.rename(handle) }).then((settled) => {
      const open = ui.sheet !== null && (ui.sheet.kind === 'rename' || ui.sheet.kind === 'other-player');
      if (settled.ok) {
        store.saveName(handle);
        savedName = store.savedName();
        if (open) ui.sheet = null;
        ui.newName = '';
        if (fromOther) {
          ui.handle = '';
          dropDoor();
        }
        clearRefusal();
        ui.note = `You are now ${handle}.`;
        say(ui.note);
      } else if (settled.status !== 0) {
        const words = meRefusal('rename', settled.error) ?? settled.message;
        if (!fromOther && ui.sheet !== null && ui.sheet.kind === 'rename' && (settled.error === 'name' || settled.error === 'name-taken')) {
          refuseAt('newName', words);
          wantFocus = 'newName';
        } else {
          if (open) ui.sheet = null;
          ui.note = words;
        }
        alarm(words);
      } else if (open) ui.sheet = null;
      paint();
    });
  }

  /** Leave the draft, before a seat (section 3.15). */
  function leave(): void {
    ui.sheet = null;
    if (session === null) return;
    void session.player(leaveBody(), { label: LABEL.leave }).then((settled) => {
      if (settled.ok) {
        ui.watching = false;
        ui.ballot = null;
        ui.note = SAID.left;
        say(SAID.left);
      } else if (settled.status !== 0) {
        const words = meRefusal('leave', settled.error) ?? settled.message;
        ui.note = words;
        alarm(words);
      }
      paint();
    });
  }

  async function toggleWake(): Promise<void> {
    const want = !ui.wake;
    // Asked for inside the tap: WebKit gives the lock only then.
    const got = await lock.set(want);
    ui.wake = got;
    prefs = { ...prefs, wake: got };
    store.setPrefs(prefs);
    if (want && !got) {
      ui.note = SAID.noWake;
      alarm(SAID.noWake);
    }
    paint();
  }

  // ---------- taps ----------

  function act(name: PlayerAct, el: HTMLElement): void {
    if (!KNOWN.has(name)) return;
    const data = el.dataset;
    ui.note = null;
    switch (name) {
      case A.go:
        void goCode(el);
        break;
      case A.openDraft:
        if (isSlug(data.id)) travel({ slug: data.id, view: null, pod: null });
        return;
      case A.forgetDraft:
        if (isSlug(data.id)) store.forget(data.id);
        mine = store.mine();
        break;
      case A.pasteOpen:
        pasteOpen();
        break;
      case A.tryDemo:
        void tryDemo(el);
        break;
      case A.join:
        join(ui.handle);
        break;
      case A.joinSaved:
        join(savedName ?? '');
        break;
      case A.pickName:
        ui.sheet = { kind: 'pick-name' };
        break;
      case A.thatsMe:
        reattach(data.player, false);
        break;
      case A.switchPlayer:
        reattach(data.player, true);
        break;
      case A.otherName:
        ui.sheet = null;
        wantFocus = 'handle';
        break;
      case A.stay:
        ui.sheet = null;
        dropDoor();
        break;
      case A.watch:
        if (data.value === 'off') {
          // "Join this draft" on the watch view. A door this tab still holds (a scanned QR, a typed code) leads
          // straight to the name form; with none the door view asks for the code.
          ui.watching = false;
          door = route !== null && route.slug !== null ? store.door(route.slug) : null;
          break;
        }
        // Looking only. The door stays in this tab's storage, so "Join this draft" or a reload brings the form back.
        ui.watching = true;
        door = null;
        break;
      case A.tab: {
        if (!isTab(data.value)) return;
        const changed = ui.tab !== data.value;
        ui.tab = data.value;
        pushView();
        paint();
        if (changed) toTop();
        return;
      }
      case A.pod:
        if (!isId(data.pod)) return;
        ui.podId = data.pod;
        pushView();
        break;
      case A.eventStandings:
        ui.eventStandings = data.value === 'on';
        break;
      case A.rankIt:
      case A.rankUp:
      case A.rankDown:
      case A.rankRemove:
      case A.avoid:
        rank(name, data.cube);
        break;
      case A.score: {
        const key = data.value ?? '';
        if (!Object.hasOwn(SCORE_KEYS, key) || key === 'both-lose') return;
        ui.sheet = { kind: 'confirm-score', key };
        break;
      }
      case A.scoreMore:
        ui.score = { ...ui.score, more: !ui.score.more };
        break;
      case A.scoreOther:
        ui.sheet = { kind: 'other-score' };
        break;
      case A.scorePick: {
        const n = Number(data.value);
        const most = data.id === 'drawn' ? 3 : 2;
        if (!Number.isInteger(n) || n < 0 || n > most || (data.id !== 'won' && data.id !== 'lost' && data.id !== 'drawn')) return;
        ui.score = { ...ui.score, [data.id]: n };
        break;
      }
      case A.sendScore:
        sendScore();
        break;
      case A.changeScore:
        ui.sheet = { kind: 'pad' };
        break;
      case A.agree:
        agree();
        break;
      case A.me:
        ui.sheet = { kind: 'me' };
        break;
      case A.release:
        ui.sheet = { kind: 'release' };
        break;
      case A.releaseYes:
        release();
        break;
      case A.rename:
        ui.newName = '';
        clearRefusal();
        ui.sheet = { kind: 'rename' };
        wantFocus = 'newName';
        break;
      case A.renameYes:
        rename(ui.newName ?? '', false);
        break;
      case A.renameTo:
        if (ui.sheet !== null && ui.sheet.kind === 'other-player' && ui.sheet.wantedId === null) rename(ui.sheet.wanted, true);
        break;
      case A.leave:
        ui.sheet = { kind: 'leave' };
        break;
      case A.leaveYes:
        leave();
        break;
      case A.drop:
        openDrop();
        break;
      case A.dropYes:
        drop(data.value === '1' ? 1 : 0);
        break;
      case A.phoneHelp:
        ui.sheet = { kind: 'phone-help' };
        break;
      case A.wake:
        void toggleWake();
        break;
      case A.sendNow:
        if (session !== null && data.id !== undefined) session.sendNow(data.id);
        if (ui.sheet !== null && ui.sheet.kind === 'held') ui.sheet = null;
        break;
      case A.discard:
        if (session !== null && data.id !== undefined) session.discard(data.id);
        if (ui.sheet !== null && ui.sheet.kind === 'held') ui.sheet = null;
        break;
      case A.closeSheet:
        ui.sheet = null;
        break;

      // ----- M3: install help and the record -----
      case A.installOpen:
        ui.sheet = { kind: 'install' };
        break;
      case A.install:
        void install();
        return;
      case A.installLater:
        prefs = { ...prefs, installHiddenUntil: hideUntil(Date.now()) };
        store.setPrefs(prefs);
        if (ui.sheet !== null && ui.sheet.kind === 'install') ui.sheet = null;
        break;
      case A.copyRecord:
        void copyRecord();
        return;
      default:
        return;
    }
    paint();
  }

  /** M3: the browser's own install box, asked for inside the tap. The kept event is spent either way, so the sheet closes. */
  async function install(): Promise<void> {
    const answer = installing === null ? 'unavailable' : await installing.prompt();
    if (ui.sheet !== null && ui.sheet.kind === 'install') ui.sheet = null;
    if (answer === 'unavailable') {
      ui.note = SAID.noInstall;
      alarm(SAID.noInstall);
    }
    paint();
  }

  /** M3: the plain link to this record. No key and no code is in it. */
  async function copyRecord(): Promise<void> {
    const slug = route?.slug ?? null;
    if (slug === null) return;
    const done = await copy(draftLink(origin, slug));
    ui.note = done ? SAID.copied : SAID.notCopied;
    if (done) say(SAID.copied);
    else alarm(SAID.notCopied);
    paint();
  }

  // ---------- listeners ----------

  onAct<PlayerAct>(root, (name, el) => act(name, el), page.signal);

  onField(
    root,
    (field, value) => {
      if (field === 'code') ui.code = value;
      else if (field === 'handle') ui.handle = value;
      else if (field === 'pasted') ui.pasted = value;
      else if (field === 'newName') ui.newName = value;
      else return;
      clearRefusal();
      paint();
    },
    page.signal,
  );

  // Enter in a field is its button. The fields sit in no form, so nothing is ever sent by the browser itself.
  root.addEventListener(
    'keydown',
    (event) => {
      const el = event.target;
      if (event.key !== 'Enter' || event.isComposing || !(el instanceof HTMLInputElement)) return;
      const name = el.dataset.field === 'code' ? A.go : el.dataset.field === 'handle' ? A.join : el.dataset.field === 'pasted' ? A.pasteOpen : el.dataset.field === 'newName' ? A.renameYes : null;
      if (name === null) return;
      event.preventDefault();
      let button: HTMLElement | null = null;
      for (const item of root.querySelectorAll<HTMLElement>('[data-act]')) if (item.dataset.act === name) button = button ?? item;
      act(name, button ?? el);
    },
    { signal: page.signal },
  );

  // A link pasted into this tab, a second scan that reuses it, or the Back button: the same reader runs again.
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
      // Back on the page: a held write may ask again.
      if (document.visibilityState === 'visible') asked.clear();
    },
    { signal: page.signal },
  );

  ticker(root, readClock);
  window.setInterval(beat, 1000);

  land(landed.route, landed.secrets, false);

  // The switch was on last time. Without a tap some phones refuse; the switch then shows off.
  if (prefs.wake) {
    void lock.set(true).then((got) => {
      ui.wake = got;
      if (got) paint();
    });
  }
}

const root = document.querySelector<HTMLElement>('[data-drafts-root]');
if (root !== null) start(root);
