// The host console entry and controller (lane G). It reads the fragment once, before anything else, puts a host
// token into the store under its draft and strips it from the address (rule R7). Then it opens a session that sends
// the host header, turns every tap into a body through a builder in `actions.ts`, and draws the parts `renderHost`
// returns. One host write is out at a time, and every other control is held until it settles, so each decision is
// made on the latest snapshot. Seat plans worked out here are previews: they are shown, never sent (rule R12).
// It holds no decisions of its own: the Now card, the attention list, the preview and every answer come from
// `host-now.ts`, `host-engine.ts`, `sync.ts` and the server. This page never posts to the player route.
// It imports the shared core for real, so the bundler keeps this entry in its own file and never inlines it into
// the page, where the Content Security Policy would block it (section 7.2).
// Spec: docs/drafts/PAGES.md sections 2, 4, 6, 7, 14 and 15.
import type { PublicCube } from '@/lib/cube-library';
import { HOST_ACT, SCORE_KEYS } from '@/lib/drafts/client/acts';
import type { HostAct } from '@/lib/drafts/client/acts';
import {
  addCubeBody,
  addLateBody,
  addPlayerBody,
  closeBody,
  confirmHoldBody,
  doorBody,
  dropBody,
  finishPodBody,
  fireBody,
  lockPlayerBody,
  reinstateBody,
  removeCubeBody,
  removeHoldBody,
  removePlayersBody,
  reopenPodBody,
  setBallotBody,
  setFlightBody,
  setResultBody,
  setRoundsBody,
  startRoundBody,
  timerBody,
  undoRoundBody,
  unstageBody,
} from '@/lib/drafts/client/actions';
import type { HostBody } from '@/lib/drafts/client/actions';
import { DRAFTS_APP } from '@/lib/drafts/client/app';
import { clockNow } from '@/lib/drafts/client/clock';
import type { ClockNow } from '@/lib/drafts/client/clock';
import { changedSince } from '@/lib/drafts/client/diff';
import { previewOpen } from '@/lib/drafts/client/host-engine';
import type { Preview } from '@/lib/drafts/client/host-engine';
import { clockPods, closeBlockers, dropAsksWon } from '@/lib/drafts/client/host-now';
import { checkText, hostMessageFor } from '@/lib/drafts/client/host-text';
import type { Conn, HostModel, HostUi, Pending, Settled } from '@/lib/drafts/client/model';
import { practiceBallot, practiceFill, practiceRound } from '@/lib/drafts/client/practice';
import { HOST_LABEL, renderHost } from '@/lib/drafts/client/render-host';
import { hostLink, joinLink, readPasted, readRoute, routeHash } from '@/lib/drafts/client/route';
import type { Route, Secrets } from '@/lib/drafts/client/route';
import { loadLibrary, openSession } from '@/lib/drafts/client/runner';
import type { Session } from '@/lib/drafts/client/runner';
import { namesOf } from '@/lib/drafts/client/select';
import { openStore } from '@/lib/drafts/client/store';
import type { Prefs, StorageLike } from '@/lib/drafts/client/store';
import { pendingOf } from '@/lib/drafts/client/sync';
import { messageFor, noticeText } from '@/lib/drafts/client/text';
import { isId } from '@/lib/drafts/codes';
import { MAX_ROUNDS } from '@/lib/drafts/pod';
import { DRAFT_LIMITS, DRAFT_MESSAGES, DRAFTS_ENGINE_VERSION } from '@/lib/drafts/shared';
import type { HostFlightView, PodView, Snapshot } from '@/lib/drafts/shared';
import type { CubeId, PlayerId } from '@/lib/drafts/types';
import { cleanHandle, cleanText, handleKey } from '@/lib/drafts/validate';
import { alarm, copy, hold, hush, isSheetStep, onAct, onField, painter, say, share, sheet, ticker, wake } from '@/scripts/drafts/dom';
import { bindPage, browserDeps } from '@/scripts/drafts/net';

// The fragment is read here, once, before any other code of this page runs and before any await (rule R7).
const landed = readRoute(location.hash);

const A = HOST_ACT;
const KNOWN: ReadonlySet<string> = new Set(Object.values(HOST_ACT));
const TABS = ['now', 'door', 'players', 'seats', 'more'] as const;
type Tab = (typeof TABS)[number];
const isTab = (value: unknown): value is Tab => TABS.some((tab) => tab === value);

/** How many test players "Fill with 7 test players" adds. */
const PRACTICE_PLAYERS = 7;
/** The draft clock choices, in minutes. */
const DRAFT_CLOCK_MINUTES: readonly number[] = [45, 60, 75, 90];

/** The controller's own sentences. */
const SAID = {
  sending: 'A change is still on its way. Wait a moment.',
  waitFirst: 'Send or drop the change that is waiting first.',
  clockFirst: 'The clock changed first. Here is the latest.',
  copied: 'Copied.',
  notCopied: 'Could not copy. Press and hold the text to copy it.',
  noDoor: 'The door has no link right now.',
  noWake: 'This device will not keep the screen on.',
  forgot: 'This device forgot the host link.',
  seatsOut: 'Seats are out. Players see them now.',
  doorShut: 'The door is shut.',
  doorOpen: 'The door is open.',
  newCode: 'There is a new code. The old QR and code no longer work.',
  rankingSaved: 'Ranking saved.',
  rankingCleared: 'Ranking cleared.',
  rankingMoved: 'The draft changed while you were ranking. Check the order, then save again.',
  nothingToRank: 'Rank at least one Cube, or mark one to avoid.',
  badScore: 'That score does not fit a match.',
  matchGone: 'That match is no longer here.',
  noFill: 'There is nobody to add. Seats are out, or every test name is in.',
  noRound: 'No open match is left for the practice tool at that pod.',
  tooMany: 'Up to 20 players can be removed at once. Unmark a few.',
  badLink: 'That is not a host link from this site. Paste the whole link, as you saved it.',
  screenLink: 'That is a big screen link. Paste the host link instead.',
  playerLink: 'That is a player link. A host link is longer: it holds the key that runs the draft.',
} as const;

/** The labels of this page's writes, as the status line and the held sheet show them. */
const LABEL = {
  door: (op: 'shut' | 'open' | 'rotate'): string => (op === 'shut' ? 'Shut the door' : op === 'open' ? 'Open the door' : 'Make a new code'),
  addPlayer: (handle: string): string => `Add ${handle}`,
  confirmHold: 'Confirm a phone',
  removeHold: 'Remove a phone',
  lock: (name: string, locked: boolean): string => `${locked ? 'Lock' : 'Unlock'} the name ${name}`,
  ballot: (name: string): string => `Ranking for ${name}`,
  clearBallot: (name: string): string => `Clear the ranking for ${name}`,
  removePlayers: (n: number): string => `Remove ${n} ${n === 1 ? 'player' : 'players'}`,
  addCube: (name: string): string => (name === '' ? 'Add a Cube' : `Add the Cube ${name}`),
  removeCube: (name: string): string => `Remove the Cube ${name}`,
  podCount: (n: number | null): string => (n === null ? 'Pods: Auto' : `Pods: ${n}`),
  fire: 'Seat everyone',
  unstage: 'Back to open',
  rounds: (table: number, n: number): string => `Pod ${table}: ${n} ${n === 1 ? 'round' : 'rounds'} to play`,
  pair: (table: number, round: number): string => `Pair round ${round} at pod ${table}`,
  timer: (table: number, op: string): string => `${op === 'start' ? 'Start' : op === 'pause' ? 'Pause' : op === 'resume' ? 'Resume' : 'Reset'} the clock at pod ${table}`,
  extend: (table: number, seconds: number): string => `${seconds > 0 ? 'Add' : 'Take'} ${Math.abs(Math.round(seconds / 60))} min at pod ${table}`,
  result: (table: number, round: number, a: string, b: string): string => `Result at pod ${table}, round ${round}: ${a} and ${b}`,
  clearResult: (table: number, round: number, a: string, b: string): string => `Clear the result at pod ${table}, round ${round}: ${a} and ${b}`,
  drop: (name: string): string => `Drop ${name}`,
  reinstate: (name: string): string => `Bring back ${name}`,
  undoRound: (table: number, round: number): string => `Take back round ${round} at pod ${table}`,
  late: (name: string, table: number): string => `Seat ${name} at pod ${table}`,
  finish: (table: number): string => `Finish pod ${table}`,
  reopen: (table: number): string => `Reopen pod ${table}`,
  close: 'Close the draft',
} as const;

function storageOf(kind: 'localStorage' | 'sessionStorage'): StorageLike | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

/** The second and third shapes of `Settled` told apart: a refusal from the server, or null. */
function refusalOf(settled: Settled): Extract<Settled, { answer: unknown; ok: false }> | null {
  return !settled.ok && 'answer' in settled ? settled : null;
}

/** A refusal that is about one pod, so a run over several pods carries on with the next. */
function aboutPod(settled: Settled): boolean {
  const refusal = refusalOf(settled);
  return refusal !== null && (refusal.from === 'pod' || refusal.error === 'timer');
}

function freshUi(prefs: Prefs): HostUi {
  return {
    tab: 'now',
    podId: null,
    sheet: null,
    addName: '',
    cubeName: '',
    picked: [],
    ballot: null,
    startTimer: prefs.startTimer,
    hidden: [],
    note: null,
    report: [],
    wake: false,
    linkState: 'none',
    pasted: '',
    pasteError: null,
    unranked: false,
  };
}

function start(root: HTMLElement): void {
  const store = openStore(storageOf('localStorage'), storageOf('sessionStorage'), () => Date.now());
  const deps = browserDeps();
  const paints = painter(root);
  const page = new AbortController();
  const lock = wake();
  const top = document.documentElement;
  const dialog = root.querySelector<HTMLDialogElement>('dialog[data-sheet]');

  let route: Route = { slug: null, view: null, pod: null };
  let session: Session | null = null;
  let unbind: (() => void) | null = null;
  let prefs: Prefs = store.prefs();
  let ui: HostUi = freshUi(prefs);
  let library: ReadonlyMap<string, PublicCube> | null = null;
  let libraryAsked = false;
  /** True from a tap until its write, or its run of writes, has settled. */
  let running = false;
  let sheetShown: string | null = null;
  /** The tab the last paint drew, so a change of tab, however it came about, starts at the top of the page. */
  let tabShown: HostUi['tab'] | null = null;
  /** The alert region holds words for a note or a refusal still on the page. */
  let loud = false;
  let wantFocus: string | null = null;
  /** The pod card to bring into view after the next paint. */
  let wantPod: string | null = null;
  let paintQueued = false;
  let doorWatched = false;
  let beatKey = '';
  /** The open preview, and the snapshot it was worked out for, so the engine never runs on a plain repaint. */
  let lastPreview: Preview | null = null;
  let previewFor: Snapshot | null = null;
  let previewNow: Preview | null = null;
  /** Held writes a host was already asked about on this visit to the page. */
  const asked = new Set<string>();

  const sheets = sheet(root, () => {
    leaveSheet();
    paint();
  });

  const snapshot = (): Snapshot | null => session?.get().snapshot ?? null;
  const pendingNow = (): Pending[] => (session === null ? [] : pendingOf(session.get()));
  const nowMs = (): number => Date.now() + (session === null ? 0 : session.offsetMs());
  const podOf = (id: string | undefined): PodView | null => snapshot()?.pods.find((pod) => pod.id === id) ?? null;
  const handleOf = (id: string | undefined): string => snapshot()?.players.find((player) => player.id === id)?.handle ?? 'a removed player';
  /** The seating that is still open to change: a stored plan first, then an open one. */
  const openFlight = (): HostFlightView | null => {
    const flights = snapshot()?.host?.flights ?? [];
    return flights.find((flight) => flight.status === 'staged') ?? flights.find((flight) => flight.status === 'open') ?? null;
  };
  /** Pod ids from a comma list in `data-id`, each checked. */
  const idList = (text: string | undefined): string[] => (typeof text === 'string' ? text.split(',').filter((id) => isId(id)) : []);

  // ---------- the model and the paint ----------

  function linkState(): HostUi['linkState'] {
    const part = session?.get().hostPart ?? 'none';
    return part === 'none' ? 'none' : part === 'dead' ? 'dead' : 'live';
  }

  /** The seats the server would make now, worked out again only when the snapshot is a new one. */
  function preview(snap: Snapshot | null): Preview | null {
    if (snap === previewFor) return previewNow;
    previewFor = snap;
    const flight = snap?.host?.flights.find((item) => item.status === 'open') ?? null;
    if (flight === null || flight.entries.length < 2) {
      previewNow = null;
      return null;
    }
    try {
      lastPreview = previewOpen(flight, lastPreview);
      previewNow = lastPreview;
    } catch {
      previewNow = null;
    }
    return previewNow;
  }

  function model(): HostModel {
    const state = session === null ? null : session.get();
    const snap = state?.snapshot ?? null;
    const offsetMs = session === null ? 0 : session.offsetMs();
    const lineConn: Conn = state === null ? 'ok' : state.conn;
    const conn: Conn = lineConn === 'reconnecting' && navigator.onLine === false ? 'offline' : lineConn;
    const slug = route.slug;
    // This device's own link is in the model only while its sheet is open, so the token is in no other paint.
    const token = ui.sheet !== null && ui.sheet.kind === 'link' && slug !== null ? store.hostToken(slug) : null;
    // A draft that cannot be shown at all says why in the note, over the way out.
    const trouble = state?.trouble ?? null;
    const note = ui.note ?? (trouble !== null && snap === null ? messageFor({ error: trouble }, Date.now()) : null);
    // "Your host links on this device" shows only where there is no console. Slugs and titles; never a token.
    const lost = snap === null || snap.host === null || snap.host === undefined;
    return {
      snapshot: snap,
      ui: { ...ui, note, linkState: trouble === 'gone' ? 'none' : linkState() },
      net: { conn, lastGoodAt: state?.lastGoodAt ?? null },
      pending: state === null ? [] : pendingOf(state),
      offsetMs,
      nowMs: Date.now() + offsetMs,
      origin: location.origin,
      preview: preview(snap),
      lasting: store.lasting,
      library,
      hostLink: token !== null && slug !== null ? hostLink(location.origin, slug, token) : null,
      hostLinks: lost ? store.hostLinks() : [],
    };
  }

  function paint(): void {
    const current = model();
    paints.paint(renderHost(current));
    // The alert region read the note or the paste refusal out. Once neither is on the page, its words go too.
    const nowLoud = current.ui.note !== null || (typeof current.ui.pasteError === 'string' && current.ui.pasteError !== '');
    if (loud && !nowLoud) hush();
    loud = nowLoud;
    // The title may hold the draft's name, never a key or a token (section 7.3).
    document.title = current.snapshot === null ? `Host | ${DRAFTS_APP.shortName}` : `${current.snapshot.draft.title} | Host | ${DRAFTS_APP.shortName}`;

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
    // A new tab starts at its top, whether a tap, the Now card or the Back button brought it. A poll never changes
    // the tab, so a redraw leaves the page where a thumb left it. A pod asked for by name is scrolled to instead.
    if (ui.tab !== tabShown) {
      if (tabShown !== null && wantPod === null) window.scrollTo(0, 0);
      tabShown = ui.tab;
    }
    if (wantPod !== null) {
      for (const el of root.querySelectorAll<HTMLElement>('[data-pod-card]')) if (el.dataset.podCard === wantPod) el.scrollIntoView({ block: 'start' });
      wantPod = null;
    }

    // While the Door tab shows, the snapshot is fetched once a minute: joins and the paused flag move no version.
    const watch = session !== null && ui.tab === 'door' && current.snapshot !== null && current.snapshot.host !== null;
    if (session !== null && watch !== doorWatched) {
      doorWatched = watch;
      session.watchDoor(watch);
    }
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

  function note(words: string, urgent = false): void {
    ui.note = words;
    if (urgent) alarm(words);
    else say(words);
  }

  // ---------- the address ----------

  /**
   * Takes what a fragment held. A host token goes into the store under its draft and leaves the address at once.
   * A join link opened here goes to the player page with its key, unless this device hosts that draft.
   */
  function land(next: Route, secrets: Secrets): void {
    if (next.slug !== null && secrets.hostToken !== undefined) {
      store.setHostToken(next.slug, secrets.hostToken);
      // A link for the draft already on screen: the session starts over, so it reads the new token.
      if (session !== null && route.slug === next.slug) closeDraft();
    }
    if (next.slug !== null && secrets.hostToken === undefined && secrets.doorKey !== undefined && store.hostToken(next.slug) === null) {
      history.replaceState(null, '', `${location.pathname}${routeHash({ slug: next.slug, view: null, pod: null })}`);
      location.replace(joinLink(location.origin, next.slug, secrets.doorKey));
      return;
    }
    const clean = `${location.pathname}${routeHash(next)}`;
    if (`${location.pathname}${location.search}${location.hash}` !== clean) history.replaceState(history.state, '', clean);
    enter(next);
  }

  /** A tab or pod change: a new history step with `v=` and `p=`, so the Back button steps through tabs. */
  function pushView(): void {
    if (route.slug === null) return;
    route = { slug: route.slug, view: ui.tab === 'now' ? null : ui.tab, pod: ui.podId };
    const next = `${location.pathname}${routeHash(route)}`;
    if (`${location.pathname}${location.hash}` !== next) {
      // With a sheet open, the newest step is the sheet's own. The new view takes that step over, so Back from it
      // goes to the view before and never lands on a spent sheet step.
      if (isSheetStep(history.state)) history.replaceState(null, '', next);
      else history.pushState(null, '', next);
    }
    top.dataset.drView = 'draft';
  }

  function enter(next: Route): void {
    const moved = session === null || route.slug !== next.slug;
    route = next;
    top.dataset.drView = next.slug === null ? 'home' : 'draft';
    if (moved) {
      closeDraft();
      ui = { ...freshUi(prefs), wake: ui.wake };
      if (next.slug !== null) openDraft(next.slug);
    }
    ui.tab = isTab(next.view) ? next.view : next.view === 'pods' ? 'seats' : 'now';
    ui.podId = next.pod;
    paint();
    if (moved) window.scrollTo(0, 0);
  }

  function openDraft(slug: string): void {
    const opened = openSession({ slug, page: 'host', store, deps });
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
    // A write still out is never answered after a stop, so the hold on the buttons is let go here.
    if (running) hold(root, false);
    running = false;
    doorWatched = false;
    lastPreview = null;
    previewFor = null;
    previewNow = null;
    asked.clear();
  }

  // ---------- what the session tells the page ----------

  function heard(text: string, urgent: boolean): void {
    if (urgent) alarm(text);
    else say(text);
    // Unsent writes have their own line and sheet while they wait. Anything else that needs a tap is also shown on
    // the page, and so is a held write that was sent again and refused: it has left the list by then, and its
    // sentence ("Not sent: Pair round 2 at pod 1. ...") is the only word a host gets about it.
    const waiting = pendingNow().some((write) => write.state === 'held' || write.state === 'waiting');
    if (urgent && !(text.startsWith('Not sent') && waiting)) ui.note = text;
    paintSoon();
  }

  /** A write that stopped trying asks a host once: send it now, or drop it. */
  function askHeld(): void {
    const pending = pendingNow();
    if (ui.sheet !== null && ui.sheet.kind === 'held') {
      const id = ui.sheet.id;
      if (!pending.some((write) => write.id === id)) ui.sheet = null;
    }
    if (ui.sheet === null && !running) {
      const held = pending.find((write) => write.state === 'held' && write.ask && !asked.has(write.id));
      if (held !== undefined) {
        asked.add(held.id);
        ui.sheet = { kind: 'held', id: held.id };
      }
    }
  }

  function onDraw(): void {
    if (session === null) return;
    const snap = session.get().snapshot;

    // Without the host part no host sheet can stay open: the link died, was forgotten, or the draft froze.
    if ((snap === null || snap.host === null || snap.draft.status === 'frozen') && ui.sheet !== null && ui.sheet.kind !== 'held' && !(ui.sheet.kind === 'confirm' && ui.sheet.act === A.forgetLinkYes)) {
      ui.sheet = null;
    }
    if (snap !== null) {
      // Marks for players who left go with them.
      const here = new Set(snap.players.map((player) => player.id));
      if (ui.picked.some((id) => !here.has(id))) ui.picked = ui.picked.filter((id) => here.has(id));
    }

    // The Cube Library feeds the add-a-Cube search and the card counts. It comes after the first paint.
    if (!libraryAsked && snap !== null && snap.host !== null) {
      libraryAsked = true;
      void loadLibrary(deps).then((cubes) => {
        library = cubes.size > 0 ? cubes : null;
        if (library !== null) paint();
      });
    }

    askHeld();
    paint();
  }

  /** Once a second: a clock that ran out, or went into its last minute, changes what the Now card says. */
  function beat(): void {
    const snap = snapshot();
    if (session === null || snap === null || document.visibilityState !== 'visible') return;
    const offset = session.offsetMs();
    const now = Date.now();
    const key = snap.pods
      .map((pod) => {
        const clock = clockNow(pod.timer, offset, now);
        return `${clock.state}${clock.lastMinute ? '!' : ''}`;
      })
      .join('|');
    if (key === beatKey) return;
    beatKey = key;
    paint();
  }

  /** The time left on a pod's clock, for the ticker. */
  function readClock(podId: string): ClockNow | null {
    const pod = podOf(podId);
    if (pod === null || session === null) return null;
    return clockNow(pod.timer, session.offsetMs(), Date.now());
  }

  // ---------- sending ----------

  /** The page's words for a refusal: a host's own for seat planning, seat edits and pods, the shared ones else. */
  function wordsOf(settled: Settled): string {
    const refusal = refusalOf(settled);
    if (refusal === null) return settled.ok ? '' : settled.message;
    if (refusal.error === 'timer') return SAID.clockFirst;
    // A stored plan this page's own engine version made, refused as from another version: the site moved on while
    // this page stayed open. (A plan from a version other than the page's has its own card, with Back to open.)
    if (refusal.error === 'restage' && openFlight()?.proposal?.engine === DRAFTS_ENGINE_VERSION) return HOST_LABEL.planReload;
    let words = refusal.message;
    if (refusal.from !== undefined) words = hostMessageFor({ error: refusal.error, from: refusal.from, retryAfterMs: refusal.answer?.retryAfterMs }, Date.now());
    const snap = snapshot();
    const blocks = refusal.error === 'blocked' ? (refusal.answer?.blocks ?? []) : [];
    if (blocks.length > 0 && snap !== null) {
      const names = namesOf(snap);
      words = `${words} ${blocks.map((block) => checkText(block, names)).join(' ')}`;
    }
    return words;
  }

  /**
   * Shows how a write ended. A success says `done` and any notices; a refusal goes on the page and to the alert
   * region. A write that is only held says nothing here: the status line and its sheet carry it. True for success.
   */
  function tell(settled: Settled, done?: string): boolean {
    if (settled.ok) {
      const snap = snapshot();
      const lines = snap === null ? [] : (settled.answer.notices ?? []).map((notice) => noticeText(notice, namesOf(snap), 'host')).filter((text) => text !== '');
      if (lines.length > 0) ui.note = lines.join(' ');
      const words = [done ?? '', ...lines].filter((text) => text !== '').join(' ');
      if (words !== '') say(words);
      return true;
    }
    const refusal = refusalOf(settled);
    if (refusal === null) return false;
    // A dead link: the machine fetched the public view, and the dead-link screen takes over.
    if (refusal.status === 401 && (ui.sheet === null || ui.sheet.kind !== 'held')) ui.sheet = null;
    note(wordsOf(settled), true);
    return false;
  }

  /** Starts a tap that writes: one write is out at a time, and every button is held until it settles. */
  function begin(pressed: HTMLElement | null): Session | null {
    if (session === null || running) return null;
    const waiting = pendingNow();
    if (waiting.length > 0) {
      note(waiting.some((write) => write.state === 'held') ? SAID.waitFirst : SAID.sending, true);
      paint();
      return null;
    }
    running = true;
    ui.note = null;
    ui.report = [];
    hold(root, true, pressed);
    return session;
  }

  function end(mine: Session, pressed: HTMLElement | null): void {
    if (session !== mine) return;
    running = false;
    hold(root, false, pressed);
    askHeld();
  }

  /** One write for one tap. The open sheet closes at the tap unless `keepSheet` is set. Null when nothing was sent. */
  async function one(body: HostBody | null, label: string, pressed: HTMLElement | null, opts: { keepSheet?: boolean; done?: string } = {}): Promise<Settled | null> {
    if (body === null) return null;
    const mine = begin(pressed);
    if (mine === null) return null;
    if (opts.keepSheet !== true) leaveSheet();
    paint();
    const settled = await mine.host(body, { label });
    if (session !== mine) return null;
    tell(settled, opts.done);
    end(mine, pressed);
    paint();
    return settled;
  }

  /**
   * A run of writes for one tap, sent in turn. Each is sealed with the version of the answer before it, because
   * the session seals at the moment of each send. The buttons stay held for the whole run.
   */
  async function many(pressed: HTMLElement | null, run: (send: (body: HostBody | null, label: string) => Promise<Settled | null>) => Promise<void>): Promise<void> {
    const mine = begin(pressed);
    if (mine === null) return;
    leaveSheet();
    paint();
    await run(async (body, label) => {
      if (body === null || session !== mine) return null;
      const settled = await mine.host(body, { label });
      return session === mine ? settled : null;
    });
    if (session !== mine) return;
    end(mine, pressed);
    paint();
  }

  /** One line of a run's report on the Now card, drawn at once. */
  function line(text: string): void {
    ui.report = [...ui.report, text];
    paint();
  }

  /**
   * One step of a run over pods: writes the pod's report line. True to carry on with the next pod. A refusal that
   * is not about one pod stops the run, and so does a write that never got an answer.
   */
  function podStep(settled: Settled | null, table: number, done: string): boolean {
    if (settled === null) return false;
    if (settled.ok) {
      line(`Pod ${table} ${done}.`);
      return true;
    }
    if (refusalOf(settled) === null) {
      line(`Pod ${table}: not sent.`);
      return false;
    }
    line(`Pod ${table}: ${wordsOf(settled)}`);
    return aboutPod(settled);
  }

  // ---------- sheets ----------

  /** Closes the open sheet. The scan sheet keeps the screen on only while it shows. */
  function leaveSheet(): void {
    if (ui.sheet !== null && ui.sheet.kind === 'scan' && !ui.wake) void lock.set(false);
    if (ui.sheet !== null && ui.sheet.kind === 'ballot') ui.ballot = null;
    ui.sheet = null;
  }

  function ask(act: HostAct, args: Record<string, string>): void {
    ui.sheet = { kind: 'confirm', act, args };
  }

  // ---------- the door and the roster ----------

  function doorLink(): string | null {
    const snap = snapshot();
    const key = snap?.host?.door.key ?? null;
    return snap === null || key === null ? null : joinLink(location.origin, snap.draft.slug, key);
  }

  async function copyText(text: string | null): Promise<void> {
    if (text === null) {
      note(SAID.noDoor, true);
    } else if (await copy(text)) note(SAID.copied);
    else note(SAID.notCopied, true);
    paint();
  }

  async function shareText(text: string | null, title: string): Promise<void> {
    if (text !== null && (await share({ title, url: text }))) return;
    await copyText(text);
  }

  function addPlayer(pressed: HTMLElement): void {
    const handle = cleanHandle(ui.addName);
    if (handle === null) {
      if (ui.addName.trim() !== '') note(DRAFT_MESSAGES.name, true);
      wantFocus = 'addName';
      return;
    }
    void one(addPlayerBody(handle), LABEL.addPlayer(handle), pressed).then((settled) => {
      if (settled === null || !settled.ok) return;
      ui.addName = '';
      note(`${handle} is in.`);
      wantFocus = 'addName';
      paint();
    });
  }

  function addCube(pressed: HTMLElement, libraryId: string | undefined): void {
    if (typeof libraryId === 'string' && libraryId !== '') {
      const name = library?.get(libraryId)?.name ?? '';
      void one(addCubeBody({ libraryId }), LABEL.addCube(name), pressed).then((settled) => {
        if (settled === null || !settled.ok) return;
        ui.cubeName = '';
        paint();
      });
      return;
    }
    const name = cleanText(ui.cubeName, DRAFT_LIMITS.cubeName);
    if (name === null) {
      wantFocus = 'cubeName';
      return;
    }
    void one(addCubeBody({ name }), LABEL.addCube(name), pressed).then((settled) => {
      if (settled === null || !settled.ok) return;
      ui.cubeName = '';
      paint();
    });
  }

  function removePlayers(pressed: HTMLElement): void {
    const snap = snapshot();
    if (snap === null) return;
    const seated = new Set(snap.pods.flatMap((pod) => pod.state.players.map((player) => player.id)));
    const ids = ui.picked.filter((id) => snap.players.some((player) => player.id === id) && !seated.has(id));
    if (ids.length === 0) {
      leaveSheet();
      return;
    }
    if (ids.length > DRAFT_LIMITS.removePlayers) {
      leaveSheet();
      note(SAID.tooMany, true);
      return;
    }
    void one(removePlayersBody(ids), LABEL.removePlayers(ids.length), pressed, { done: ids.length === 1 ? 'Removed 1 player.' : `Removed ${ids.length} players.` }).then((settled) => {
      if (settled === null || !settled.ok) return;
      ui.picked = [];
      paint();
    });
  }

  /**
   * Reads a pasted host link: its token goes into the store under its draft and the console opens (sections 2.3
   * and 4.10). A join link goes where a join link in the address would. Anything else is refused under the box.
   */
  function pasteOpen(): void {
    const refuse = (words: string): void => {
      ui.pasteError = words;
      wantFocus = 'pasted';
      alarm(words);
    };
    const typed = ui.pasted ?? '';
    if (typed.trim() === '') {
      wantFocus = 'pasted';
      return;
    }
    const read = readPasted(typed, location.origin);
    if (read === null || read.page === 'new') return refuse(SAID.badLink);
    if (read.page === 'screen') return refuse(SAID.screenLink);
    const { route: next, secrets } = readRoute(read.hash);
    if (next.slug === null) return refuse(SAID.badLink);
    // A link with no key in it opens nothing here, unless this device already hosts that draft.
    if (secrets.hostToken === undefined && secrets.doorKey === undefined && store.hostToken(next.slug) === null) return refuse(SAID.playerLink);
    ui.pasted = '';
    ui.pasteError = null;
    // A step of its own, so Back returns to the screen the link was pasted on. It never holds the token.
    const clean = `${location.pathname}${routeHash(next)}`;
    if (`${location.pathname}${location.hash}` !== clean) history.pushState(null, '', clean);
    land(next, secrets);
  }

  // ---------- a ranking entered for a player ----------

  /** The ranking the server holds for a player in a seating, from the host part. */
  function storedBallot(flight: HostFlightView | null, playerId: PlayerId): { ranking: CubeId[]; avoid: CubeId[] } {
    const ballot = flight?.input?.players.find((player) => player.id === playerId)?.ballot ?? null;
    return ballot === null ? { ranking: [], avoid: [] } : { ranking: [...ballot.ranking], avoid: [...ballot.avoid] };
  }

  function openBallot(playerId: string | undefined): void {
    const flight = openFlight();
    if (!isId(playerId) || flight === null) return;
    ui.ballot = storedBallot(flight, playerId);
    ui.sheet = { kind: 'ballot', playerId, flightId: flight.id };
  }

  /** A local edit in the ranking sheet. Nothing is sent until Save. */
  function editBallot(name: HostAct, cubeId: string | undefined): void {
    const snap = snapshot();
    if (snap === null || ui.sheet === null || ui.sheet.kind !== 'ballot' || !isId(cubeId)) return;
    const cube = snap.cubes.find((item) => item.id === cubeId);
    if (cube === undefined) return;
    const shown = ui.ballot ?? { ranking: [], avoid: [] };
    const offered = new Set<CubeId>(snap.cubes.map((item) => item.id));
    const ranking = shown.ranking.filter((id, i) => offered.has(id) && shown.ranking.indexOf(id) === i);
    let avoid = shown.avoid.filter((id) => offered.has(id) && !ranking.includes(id));
    const at = ranking.indexOf(cubeId);
    let words = '';
    if (name === A.hRankIt) {
      if (at >= 0) return;
      avoid = avoid.filter((id) => id !== cubeId);
      ranking.push(cubeId);
      words = `${cube.name} is now number ${ranking.length} of ${ranking.length}.`;
    } else if (name === A.hRankUp || name === A.hRankDown) {
      const to = name === A.hRankUp ? at - 1 : at + 1;
      if (at < 0 || to < 0 || to >= ranking.length) return;
      [ranking[at], ranking[to]] = [ranking[to], ranking[at]];
      words = `${cube.name} is now number ${to + 1} of ${ranking.length}.`;
    } else if (name === A.hRankRemove) {
      if (at < 0) return;
      ranking.splice(at, 1);
      words = `${cube.name} is off the order.`;
    } else if (avoid.includes(cubeId)) {
      avoid = avoid.filter((id) => id !== cubeId);
      words = `${cube.name} is no longer marked to avoid.`;
    } else {
      if (avoid.length >= DRAFT_LIMITS.avoidMarks) return;
      if (at >= 0) ranking.splice(at, 1);
      avoid = [...avoid, cubeId];
      words = `${cube.name} is marked to avoid.`;
    }
    say(words);
    ui.ballot = { ranking, avoid };
  }

  function saveBallot(pressed: HTMLElement, clear: boolean): void {
    const open = ui.sheet;
    if (open === null || open.kind !== 'ballot') return;
    const { playerId, flightId } = open;
    const name = handleOf(playerId);
    const mine = ui.ballot ?? { ranking: [], avoid: [] };
    const flightAtTap = snapshot()?.host?.flights.find((flight) => flight.id === flightId) ?? null;
    const has = flightAtTap?.entries.find((entry) => entry.playerId === playerId)?.hasBallot === true;
    const empty = mine.ranking.length === 0 && mine.avoid.length === 0;
    if (!clear && empty && !has) {
      note(SAID.nothingToRank, true);
      return;
    }
    const takeBack = clear || empty;
    const before = JSON.stringify(storedBallot(flightAtTap, playerId));
    const body = takeBack ? setBallotBody(playerId, flightId, null) : setBallotBody(playerId, flightId, mine.ranking, mine.avoid);
    void one(body, takeBack ? LABEL.clearBallot(name) : LABEL.ballot(name), pressed, { keepSheet: true, done: takeBack ? SAID.rankingCleared : SAID.rankingSaved }).then((settled) => {
      if (settled === null) return;
      if (settled.ok) {
        leaveSheet();
        paint();
        return;
      }
      const refusal = refusalOf(settled);
      if (refusal === null) {
        // Held: the status line carries it.
        leaveSheet();
      } else if (refusal.error === 'stale') {
        // The player may have sent their own meanwhile. Show it and ask again; never send again by itself.
        const flightNow = snapshot()?.host?.flights.find((flight) => flight.id === flightId) ?? null;
        const theirs = storedBallot(flightNow, playerId);
        if (JSON.stringify(theirs) !== before) {
          ui.ballot = theirs;
          note(`${name} sent a ranking meanwhile. Here it is. Change it and save again if it is wrong.`, true);
        } else note(SAID.rankingMoved, true);
      } else if (refusal.error === 'fired' || refusal.error === 'gone' || refusal.error === 'closed') {
        leaveSheet();
      }
      paint();
    });
  }

  // ---------- seats ----------

  /** Seat everyone. A stale answer keeps the sheet open with what changed; it is never sent again by itself. */
  async function fire(pressed: HTMLElement, flightId: string | undefined, opts: { force?: boolean; shutFirst?: boolean } = {}): Promise<void> {
    if (!isId(flightId)) return;
    const mine = begin(pressed);
    if (mine === null) return;
    const before = snapshot();
    paint();
    if (opts.shutFirst === true) {
      const shut = await mine.host(doorBody('shut'), { label: LABEL.door('shut') });
      if (session !== mine) return;
      if (!shut.ok) {
        tell(shut);
        end(mine, pressed);
        paint();
        return;
      }
    }
    const settled = await mine.host(fireBody(flightId, opts.force === true), { label: LABEL.fire });
    if (session !== mine) return;
    const refusal = refusalOf(settled);
    if (settled.ok) {
      leaveSheet();
      ui.tab = 'seats';
      pushView();
      tell(settled, SAID.seatsOut);
    } else if (refusal === null) {
      leaveSheet();
    } else if (refusal.error === 'stale') {
      const after = snapshot();
      const changed = before !== null && after !== null ? changedSince(before, after) : null;
      ui.sheet = { kind: 'fire', flightId, changed, staleCount: mine.get().staleFires };
      const named = changed !== null && changed.joined.length + changed.left.length + changed.reranked.length > 0;
      // The sheet says who changed. Without names the plain sentence stands in.
      if (named) {
        ui.note = null;
        alarm(wordsOf(settled));
      } else note(wordsOf(settled), true);
    } else {
      tell(settled);
      if (refusal.error === 'fired' || refusal.error === 'closed' || refusal.error === 'gone') leaveSheet();
    }
    end(mine, pressed);
    paint();
  }

  // ---------- pods: clocks, rounds, results ----------

  function timerRound(pod: PodView, given: string | undefined): number {
    const round = Number(given);
    return given !== undefined && Number.isInteger(round) && round >= 0 ? round : pod.timer.round;
  }

  /** The writes that set a pod's draft clock to `minutes` and start it: the difference in steps the server takes, then start. */
  function draftClockBodies(pod: PodView, minutes: number): { body: HostBody | null; label: string }[] {
    const out: { body: HostBody | null; label: string }[] = [];
    let diff = minutes * 60 - Math.round(pod.timer.remainingMs / 1000);
    const most = DRAFT_LIMITS.timerExtendSeconds;
    while (diff !== 0) {
      const part = Math.max(-most, Math.min(most, diff));
      out.push({ body: timerBody(pod.id, pod.timer.round, 'extend', part), label: LABEL.extend(pod.table, part) });
      diff -= part;
    }
    out.push({ body: timerBody(pod.id, pod.timer.round, 'start'), label: LABEL.timer(pod.table, 'start') });
    return out;
  }

  function startDraftClock(pressed: HTMLElement, podIds: readonly string[], minutes: number): void {
    if (!DRAFT_CLOCK_MINUTES.includes(minutes)) return;
    prefs = { ...prefs, draftMinutes: minutes };
    store.setPrefs(prefs);
    void many(pressed, async (send) => {
      const single = podIds.length === 1;
      for (const id of podIds) {
        const pod = podOf(id);
        if (pod === null || pod.timer.round !== 0 || pod.timer.state !== 'idle') continue;
        let last: Settled | null = null;
        for (const step of draftClockBodies(pod, minutes)) {
          last = await send(step.body, step.label);
          if (last === null || !last.ok) break;
        }
        if (single) {
          if (last !== null) tell(last, `The draft clock is running: ${minutes} minutes.`);
          return;
        }
        if (!podStep(last, pod.table, 'clock started')) return;
      }
      if (!single && ui.report.length > 0) say(ui.report.join(' '));
    });
  }

  function timerAll(pressed: HTMLElement, op: string | undefined, podIds: readonly string[]): void {
    if (op !== 'start' && op !== 'pause' && op !== 'resume') return;
    void many(pressed, async (send) => {
      const snap = snapshot();
      if (snap === null) return;
      for (const id of clockPods(snap, podIds, op, nowMs())) {
        const pod = podOf(id);
        if (pod === null) continue;
        const settled = await send(timerBody(pod.id, pod.timer.round, op), LABEL.timer(pod.table, op));
        if (!podStep(settled, pod.table, op === 'start' ? 'clock started' : op === 'pause' ? 'clock paused' : 'clock running again')) break;
      }
      if (ui.report.length > 0) say(ui.report.join(' '));
    });
  }

  function pairAll(pressed: HTMLElement, roundText: string | undefined, podIds: readonly string[]): void {
    const round = Number(roundText);
    if (!Number.isInteger(round) || round < 1) return;
    void many(pressed, async (send) => {
      for (const id of podIds) {
        const pod = podOf(id);
        if (pod === null) continue;
        const settled = await send(startRoundBody(pod.id, round, ui.startTimer), LABEL.pair(pod.table, round));
        if (!podStep(settled, pod.table, 'paired')) break;
      }
      if (ui.report.length > 0) say(ui.report.join(' '));
    });
  }

  function finishAll(pressed: HTMLElement, podIds: readonly string[]): void {
    void many(pressed, async (send) => {
      for (const id of podIds) {
        const pod = podOf(id);
        if (pod === null) continue;
        const settled = await send(finishPodBody(pod.id), LABEL.finish(pod.table));
        if (!podStep(settled, pod.table, 'finished')) break;
      }
      if (ui.report.length > 0) say(ui.report.join(' '));
    });
  }

  /** The match a result sheet or a settle button names, with its two players. */
  function matchOf(podId: string | undefined, roundText: string | number | undefined, playerId: string | undefined): { pod: PodView; round: number; a: PlayerId; b: PlayerId } | null {
    const pod = podOf(podId);
    const number = Number(roundText);
    const round = pod?.state.rounds.find((item) => item.number === number);
    const match = round?.matches.find((item) => item.b !== null && (item.a === playerId || item.b === playerId));
    if (pod === null || match === undefined || match.b === null) return null;
    return { pod, round: number, a: match.a, b: match.b };
  }

  /** Sends a result. From the pad the key is told from side a; a settle button names its own teller. */
  function setResult(pressed: HTMLElement, key: string | null): void {
    const data = pressed.dataset;
    const open = ui.sheet;
    const fromSheet = open !== null && (open.kind === 'result' || open.kind === 'settle') ? open : null;
    const found = data.pod !== undefined ? matchOf(data.pod, data.round, data.player) : fromSheet === null ? null : matchOf(fromSheet.podId, fromSheet.round, fromSheet.playerId);
    if (found === null) {
      leaveSheet();
      note(SAID.matchGone, true);
      return;
    }
    if (key !== null && !Object.hasOwn(SCORE_KEYS, key)) return;
    const teller = data.pod !== undefined && isId(data.player) ? data.player : found.a;
    const body = setResultBody(found.pod.id, found.round, teller, key);
    if (body === null) {
      note(SAID.badScore, true);
      return;
    }
    const label = (key === null ? LABEL.clearResult : LABEL.result)(found.pod.table, found.round, handleOf(found.a), handleOf(found.b));
    void one(body, label, pressed, { done: key === null ? 'Result cleared.' : 'Result saved.' });
  }

  // ---------- the practice tools ----------

  function fillPractice(pressed: HTMLElement): void {
    void many(pressed, async (send) => {
      const first = snapshot();
      const bodies = first === null ? [] : practiceFill(first, PRACTICE_PLAYERS, Math.random);
      if (bodies.length === 0) {
        note(SAID.noFill, true);
        return;
      }
      let added = 0;
      let stopped: Settled | null = null;
      for (const body of bodies) {
        if (body.action !== 'add-player') continue;
        const joined = await send(body, LABEL.addPlayer(body.handle));
        if (joined === null) return;
        if (!joined.ok) {
          stopped = joined;
          break;
        }
        added += 1;
        const key = handleKey(body.handle);
        const player = joined.answer.players.find((item) => handleKey(item.handle) === key);
        if (player === undefined || joined.answer.cubes.length < 2) continue;
        let ranking: HostBody;
        try {
          ranking = practiceBallot(joined.answer, player.id, Math.random);
        } catch {
          continue;
        }
        const ranked = await send(ranking, LABEL.ballot(body.handle));
        if (ranked === null) return;
        if (!ranked.ok) {
          stopped = ranked;
          break;
        }
      }
      const got = `Added ${added} of ${bodies.length} test players.`;
      if (stopped === null) note(`Added ${added} test ${added === 1 ? 'player' : 'players'}.`);
      else note(refusalOf(stopped) === null ? `${got} The rest were not sent.` : `${got} Then: ${wordsOf(stopped)}`, true);
    });
  }

  /**
   * Plays the open matches of a practice round. When the host asks (`leavePhones`), the host's own match and any
   * match a player with a phone sits in are left for them to send (section 4.8).
   */
  function playPractice(pressed: HTMLElement, podId: string | undefined, leavePhones: boolean): void {
    void many(pressed, async (send) => {
      const snap = snapshot();
      const pod = podOf(podId);
      if (snap === null || pod === null) return;
      const withPhone = (snap.host?.players ?? []).filter((player) => player.holds.some((item) => item.releasedAt === null)).map((player) => player.id);
      const mine = snap.me?.playerId ?? null;
      const skip = !leavePhones ? [] : mine === null ? withPhone : [...withPhone, mine];
      const latest = pod.state.rounds[pod.state.rounds.length - 1];
      const open = latest === undefined ? 0 : latest.matches.filter((match) => match.b !== null && match.result === null).length;
      const bodies = practiceRound(snap, pod.id, Math.random, skip);
      const left = open - bodies.length;
      const leftWords = left <= 0 ? '' : ` ${left} ${left === 1 ? 'match is' : 'matches are'} left ${leavePhones ? 'for players with a phone, or to settle' : 'to settle'}.`;
      if (bodies.length === 0) {
        note(`${SAID.noRound}${leftWords}`, true);
        return;
      }
      let played = 0;
      for (const body of bodies) {
        const settled = await send(body, `Practice result at pod ${pod.table}`);
        if (settled === null) return;
        if (!settled.ok) {
          note(refusalOf(settled) === null ? `Played ${played} of ${bodies.length} matches. The rest were not sent.` : `Played ${played} of ${bodies.length} matches. Then: ${wordsOf(settled)}`, true);
          return;
        }
        played += 1;
      }
      note(`Played ${played} ${played === 1 ? 'match' : 'matches'} at pod ${pod.table}.${leftWords}`);
    });
  }

  // ---------- this device ----------

  async function toggleWake(): Promise<void> {
    const want = !ui.wake;
    // Asked for inside the tap: WebKit gives the lock only then.
    const got = await lock.set(want);
    ui.wake = got;
    prefs = { ...prefs, wake: got };
    store.setPrefs(prefs);
    if (want && !got) note(SAID.noWake, true);
    paint();
  }

  function forgetLink(): void {
    leaveSheet();
    if (session === null) return;
    // The token, this page's unsent host writes and the host part all go. The link itself still works elsewhere.
    session.forgetHost();
    note(SAID.forgot);
  }

  // ---------- taps ----------

  function act(name: HostAct, el: HTMLElement): void {
    if (!KNOWN.has(name) || el.getAttribute('aria-disabled') === 'true') return;
    const data = el.dataset;
    const snap = snapshot();
    ui.note = null;
    switch (name) {
      // ----- moving about -----
      case A.tab:
        if (!isTab(data.value)) return;
        ui.tab = data.value;
        pushView();
        break;
      case A.pod:
        if (!isId(data.pod)) return;
        ui.podId = data.pod;
        wantPod = data.pod;
        pushView();
        break;
      case A.goPod:
        if (!isId(data.pod)) return;
        leaveSheet();
        ui.podId = data.pod;
        ui.tab = 'seats';
        wantPod = data.pod;
        pushView();
        break;
      case A.goDoor:
        ui.tab = 'door';
        if (data.value === 'add') wantFocus = 'addName';
        pushView();
        break;
      case A.showUnranked:
        leaveSheet();
        ui.unranked = true;
        ui.tab = 'players';
        pushView();
        break;
      case A.showAllPlayers:
        ui.unranked = false;
        break;
      case A.pasteOpen:
        pasteOpen();
        break;

      // ----- phones and names -----
      case A.confirmHold:
        if (isId(data.id)) void one(confirmHoldBody(data.id), LABEL.confirmHold, el, { keepSheet: true, done: 'Phone confirmed.' });
        return;
      case A.removeHold:
        if (isId(data.id)) ask(A.removeHoldYes, { id: data.id });
        break;
      case A.removeHoldYes:
        if (isId(data.id)) void one(removeHoldBody(data.id), LABEL.removeHold, el, { done: 'Phone removed. The name is locked.' });
        return;
      case A.lockPlayer:
        if (isId(data.player)) {
          const locked = data.value === 'on';
          void one(lockPlayerBody(data.player, locked), LABEL.lock(handleOf(data.player), locked), el, { keepSheet: true, done: locked ? 'Name locked.' : 'Name unlocked.' });
        }
        return;

      // ----- the door -----
      case A.door:
        if (data.value === 'shut' || data.value === 'open') void one(doorBody(data.value), LABEL.door(data.value), el, { done: data.value === 'shut' ? SAID.doorShut : SAID.doorOpen });
        return;
      case A.newCode:
        ask(A.newCodeYes, {});
        break;
      case A.newCodeYes:
        void one(doorBody('rotate'), LABEL.door('rotate'), el, { done: SAID.newCode });
        return;
      case A.scan:
        ui.sheet = { kind: 'scan' };
        // The screen stays on while the room scans. Asked for inside the tap.
        void lock.set(true);
        break;
      case A.copyJoin:
        void copyText(doorLink());
        return;
      case A.shareJoin:
        void shareText(doorLink(), snap === null ? 'Join the Cube draft' : `Join ${snap.draft.title}`);
        return;
      case A.addPlayer:
        addPlayer(el);
        break;

      // ----- the roster -----
      case A.playerSheet:
        if (isId(data.player)) ui.sheet = { kind: 'player', playerId: data.player };
        break;
      case A.ballotOpen:
        openBallot(data.player);
        break;
      case A.hRankIt:
      case A.hRankUp:
      case A.hRankDown:
      case A.hRankRemove:
      case A.hAvoid:
        editBallot(name, data.cube);
        break;
      case A.ballotSave:
        saveBallot(el, false);
        break;
      case A.ballotClear:
        saveBallot(el, true);
        break;
      case A.pick:
        if (!isId(data.player)) return;
        ui.picked = ui.picked.includes(data.player) ? ui.picked.filter((id) => id !== data.player) : [...ui.picked, data.player];
        break;
      case A.removePlayers:
        if (ui.picked.length > 0) ask(A.removePlayersYes, {});
        break;
      case A.removePlayersYes:
        removePlayers(el);
        break;

      // ----- Cubes and seats -----
      case A.addCube:
        addCube(el, data.id);
        break;
      case A.removeCube:
        if (isId(data.cube)) void one(removeCubeBody(data.cube), LABEL.removeCube(snap?.cubes.find((cube) => cube.id === data.cube)?.name ?? ''), el);
        return;
      case A.podCount: {
        const flight = openFlight();
        const n = data.value === 'auto' ? null : Number(data.value);
        if (flight === null || (n !== null && (!Number.isInteger(n) || n < 1))) return;
        void one(setFlightBody(flight.id, n), LABEL.podCount(n), el);
        return;
      }
      case A.fire:
        if (isId(data.id)) ui.sheet = { kind: 'fire', flightId: data.id, changed: null, staleCount: 0 };
        break;
      case A.fireYes:
        void fire(el, data.id);
        return;
      case A.shutAndFire:
        void fire(el, data.id, { shutFirst: true });
        return;
      case A.fireForce:
        void fire(el, data.id, { force: true });
        return;
      case A.unstage:
        if (isId(data.id)) void one(unstageBody(data.id), LABEL.unstage, el);
        return;

      // ----- rounds and clocks -----
      case A.rounds: {
        const pod = podOf(data.pod);
        const n = Number(data.value);
        if (pod === null || !Number.isInteger(n) || n < 1 || n > MAX_ROUNDS) return;
        void one(setRoundsBody(pod.id, n), LABEL.rounds(pod.table, n), el);
        return;
      }
      case A.pair: {
        const pod = podOf(data.pod);
        const round = Number(data.round);
        if (pod === null || !Number.isInteger(round) || round < 1) return;
        void one(startRoundBody(pod.id, round, ui.startTimer), LABEL.pair(pod.table, round), el, { done: `Round ${round} is paired at pod ${pod.table}.` });
        return;
      }
      case A.pairAll:
        pairAll(el, data.round, idList(data.id));
        return;
      case A.startTimerToggle:
        ui.startTimer = !ui.startTimer;
        prefs = { ...prefs, startTimer: ui.startTimer };
        store.setPrefs(prefs);
        break;
      case A.timer: {
        const pod = podOf(data.pod);
        const op = data.value;
        if (pod === null || (op !== 'start' && op !== 'pause' && op !== 'resume')) return;
        void one(timerBody(pod.id, timerRound(pod, data.round), op), LABEL.timer(pod.table, op), el);
        return;
      }
      case A.timerAll:
        timerAll(el, data.value, idList(data.id));
        return;
      case A.extend: {
        const pod = podOf(data.pod);
        const seconds = Number(data.value);
        if (pod === null || !Number.isInteger(seconds)) return;
        void one(timerBody(pod.id, timerRound(pod, data.round), 'extend', seconds), LABEL.extend(pod.table, seconds), el);
        return;
      }
      case A.resetClock:
        if (isId(data.pod)) ask(A.resetClockYes, data.round === undefined ? { pod: data.pod } : { pod: data.pod, round: data.round });
        break;
      case A.resetClockYes: {
        const pod = podOf(data.pod);
        if (pod !== null) void one(timerBody(pod.id, timerRound(pod, data.round), 'reset'), LABEL.timer(pod.table, 'reset'), el, { done: 'Clock reset.' });
        return;
      }
      case A.draftClock: {
        const named = isId(data.pod) ? [data.pod] : idList(data.id);
        // With no pod named: every pod that is still drafting with an idle clock.
        const podIds = named.length > 0 ? named : (snap?.pods ?? []).filter((pod) => !pod.state.finished && pod.timer.round === 0 && pod.timer.state === 'idle').map((pod) => pod.id);
        if (podIds.length === 0) return;
        ui.sheet = { kind: 'draft-clock', podIds };
        break;
      }
      case A.draftClockYes: {
        const open = ui.sheet;
        const named = isId(data.pod) ? [data.pod] : idList(data.id);
        const podIds = named.length > 0 ? named : open !== null && open.kind === 'draft-clock' ? open.podIds : [];
        startDraftClock(el, podIds, Number(data.value));
        return;
      }

      // ----- results -----
      case A.result:
        if (!isId(data.pod) || !isId(data.player)) return;
        ui.sheet = { kind: 'result', podId: data.pod, round: Number(data.round), playerId: data.player };
        break;
      case A.settle:
        if (!isId(data.pod) || !isId(data.player)) return;
        ui.sheet = { kind: 'settle', podId: data.pod, round: Number(data.round), playerId: data.player };
        break;
      case A.setResult:
        setResult(el, data.value ?? '');
        break;
      case A.clearResult:
        setResult(el, null);
        break;

      // ----- players at a pod -----
      case A.dropPlayer:
        if (snap === null || !isId(data.pod) || !isId(data.player)) return;
        ui.sheet = { kind: 'drop', podId: data.pod, playerId: data.player, askWon: dropAsksWon(snap, data.pod, data.player) };
        break;
      case A.dropPlayerYes:
        if (isId(data.pod) && isId(data.player)) void one(dropBody(data.pod, data.player, data.value === '1' ? 1 : 0), LABEL.drop(handleOf(data.player)), el);
        return;
      case A.reinstate:
        if (isId(data.pod) && isId(data.player)) void one(reinstateBody(data.pod, data.player), LABEL.reinstate(handleOf(data.player)), el, { done: `${handleOf(data.player)} is back in.` });
        return;
      case A.undoRound:
        if (isId(data.pod) && data.round !== undefined) ask(A.undoRoundYes, { pod: data.pod, round: data.round });
        break;
      case A.undoRoundYes: {
        const pod = podOf(data.pod);
        const round = Number(data.round);
        if (pod === null || !Number.isInteger(round) || round < 1) return;
        void one(undoRoundBody(pod.id, round), LABEL.undoRound(pod.table, round), el, { done: `Round ${round} is taken back.` });
        return;
      }
      case A.late:
        if (isId(data.player)) ui.sheet = { kind: 'late', playerId: data.player };
        break;
      case A.lateTo: {
        const pod = podOf(data.pod);
        if (pod === null || !isId(data.player)) return;
        void one(addLateBody(pod.id, data.player), LABEL.late(handleOf(data.player), pod.table), el);
        return;
      }
      case A.finishPod: {
        const pod = podOf(data.pod);
        if (pod !== null) void one(finishPodBody(pod.id), LABEL.finish(pod.table), el, { done: `Pod ${pod.table} is finished.` });
        return;
      }
      case A.finishAll:
        finishAll(el, idList(data.id));
        return;
      case A.reopenPod:
        if (isId(data.pod)) ask(A.reopenPodYes, { pod: data.pod });
        break;
      case A.reopenPodYes: {
        const pod = podOf(data.pod);
        if (pod !== null) void one(reopenPodBody(pod.id), LABEL.reopen(pod.table), el, { done: `Pod ${pod.table} is open again.` });
        return;
      }

      // ----- the draft and this device -----
      case A.close:
        if (snap !== null) ui.sheet = { kind: 'close', open: closeBlockers(snap) };
        break;
      case A.closeYes:
        // On a stale answer the sheet stays open with the latest; it is never sent again by itself.
        void one(closeBody(), LABEL.close, el, { keepSheet: true }).then((settled) => {
          if (settled === null) return;
          const refusal = refusalOf(settled);
          if (settled.ok || refusal === null || refusal.error !== 'stale') {
            if (ui.sheet !== null && ui.sheet.kind === 'close') leaveSheet();
            paint();
          }
        });
        return;
      case A.showLink:
        ui.sheet = { kind: 'link' };
        break;
      case A.copyLink:
      case A.shareLink: {
        const token = route.slug === null ? null : store.hostToken(route.slug);
        const link = token === null || route.slug === null ? null : hostLink(location.origin, route.slug, token);
        if (name === A.copyLink) void copyText(link);
        else void shareText(link, 'Host link for a Cube draft');
        return;
      }
      case A.forgetLink:
        ask(A.forgetLinkYes, {});
        break;
      case A.forgetLinkYes:
        forgetLink();
        break;
      case A.wake:
        void toggleWake();
        return;
      case A.practiceFill:
        fillPractice(el);
        return;
      case A.practiceRound:
        playPractice(el, data.pod, data.value === 'skip');
        return;
      case A.sendNow:
        if (session !== null && data.id !== undefined) session.sendNow(data.id);
        if (ui.sheet !== null && ui.sheet.kind === 'held') ui.sheet = null;
        break;
      case A.discard:
        if (session !== null && data.id !== undefined) session.discard(data.id);
        if (ui.sheet !== null && ui.sheet.kind === 'held') ui.sheet = null;
        break;
      case A.closeSheet:
        leaveSheet();
        break;
      default:
        return;
    }
    paint();
  }

  // ---------- listeners ----------

  onAct<HostAct>(root, (name, el) => act(name, el), page.signal);

  onField(
    root,
    (field, value) => {
      if (field === 'addName') ui.addName = value;
      else if (field === 'cubeName') ui.cubeName = value;
      else if (field === 'pasted') {
        ui.pasted = value;
        ui.pasteError = null;
      } else return;
      ui.note = null;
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
      const name = el.dataset.field === 'addName' ? A.addPlayer : el.dataset.field === 'cubeName' ? A.addCube : el.dataset.field === 'pasted' ? A.pasteOpen : null;
      if (name === null) return;
      event.preventDefault();
      // The typed name, never a Library match: that button carries an id.
      let button: HTMLElement | null = null;
      for (const item of root.querySelectorAll<HTMLElement>('[data-act]')) if (item.dataset.act === name && item.dataset.id === undefined) button = button ?? item;
      if (button !== null) act(name, button);
    },
    { signal: page.signal },
  );

  // A link pasted into this tab, or the Back button: the same reader runs again. A new draft starts a new session.
  const arrive = (): void => {
    const again = readRoute(location.hash);
    land(again.route, again.secrets);
  };
  window.addEventListener('hashchange', arrive, { signal: page.signal });
  window.addEventListener(
    'popstate',
    () => {
      // Back with a sheet open: `sheet` in dom.ts has closed the dialog (its step was the one popped). The sheet
      // leaves this page's state too, before the paint below, so that paint does not open it again.
      if (ui.sheet !== null && dialog !== null && !dialog.open) leaveSheet();
      arrive();
    },
    { signal: page.signal },
  );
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

  root.dataset.entry = 'host';
  land(landed.route, landed.secrets);

  // The switch was on last time. Without a tap some devices refuse; the switch then shows off.
  if (prefs.wake) {
    void lock.set(true).then((got) => {
      ui.wake = got;
      if (got) paint();
    });
  }
}

const root = document.querySelector<HTMLElement>('[data-drafts-root]');
if (root !== null) start(root);
