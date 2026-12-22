// The shapes the Cube drafts pages pass around: how a write settled, the phase a player is in, the UI state each
// controller keeps, and the models the render modules take. Types only, so this file is erased at build and every
// lane may import it. Owned by the orchestrator after step 0: a new state field goes through it.
// Spec: docs/drafts/PAGES.md section 15; phases in section 3.1; sheets in sections 3 and 4.
import type { PublicCube } from '../../cube-library.ts';
import type { CreationMode, ErrorAnswer, Snapshot, WriteAnswer } from '../shared.ts';
import type { CubeId, MoveCheck, PlayerId } from '../types.ts';
import type { HostAct } from './acts.ts';
import type { Changed } from './diff.ts';
import type { Preview } from './host-engine.ts';
import type { PlanExtras, PlanReview, SeatTools, TableTools } from './host-plan.ts';
import type { InstallHelp } from './install.ts';
import type { PrintPick } from './render-print.ts';
import type { HostLinkEntry, MineEntry, ScreenDoor } from './store.ts';

/**
 * How one write ended. The second shape is a refusal from the server. The third never reached a final answer:
 * `held` waits for the person, `discarded` was dropped by them, and `not-you` was dropped because the hold changed.
 */
export type Settled =
  | { ok: true; answer: WriteAnswer }
  | { ok: false; status: number; error: string; from?: 'stage' | 'edit' | 'pod'; answer: ErrorAnswer | null; message: string }
  | { ok: false; status: 0; error: 'held' | 'discarded' | 'not-you'; message: string };

/** Why the page cannot show a draft at all. */
export type Trouble = 'gone' | 'not-set-up' | 'preview' | 'unavailable';

/** The state of the line to the server. */
export type Conn = 'ok' | 'reconnecting' | 'offline' | 'resting';

export type Net = { conn: Conn; lastGoodAt: number | null };

/** One write that has not settled, as the status line and the held sheet show it. */
export type Pending = {
  id: string;
  kind: string;
  label: string;
  state: 'queued' | 'sending' | 'waiting' | 'held';
  bornAt: number;
  retryAt: number | null;
  ask: boolean;
};

/** The phase a player is in, worked out by `playerPhase` in select.ts in the order of section 3.1. */
export type PlayerPhase =
  | { kind: 'home' }
  | { kind: 'opening' }
  | { kind: 'trouble'; why: Trouble }
  | { kind: 'join' }
  | { kind: 'door'; shut: boolean }
  | { kind: 'watch' }
  | { kind: 'rank'; flightId: string }
  | { kind: 'wait-seat' }
  | { kind: 'seat'; podId: string }
  | { kind: 'round'; podId: string; round: number }
  | { kind: 'between'; podId: string }
  | { kind: 'done'; podId: string }
  | { kind: 'record'; status: 'closed' | 'frozen' };

/** The sheet open on the player page. */
export type PlayerSheet =
  | { kind: 'me' }
  | { kind: 'pick-name' }
  | { kind: 'clash'; playerId: PlayerId; handle: string }
  | { kind: 'other-player'; wanted: string; wantedId: PlayerId | null }
  | { kind: 'confirm-score'; key: string }
  | { kind: 'other-score' }
  /** The score pad, opened again by Change, Not right? or Change my score (section 3.9). Added by lane D. */
  | { kind: 'pad' }
  | { kind: 'drop'; askWon: boolean }
  | { kind: 'release' }
  | { kind: 'phone-help' }
  | { kind: 'held'; id: string }
  /** M2. "Change my name" (section 3.14): one field, `newName`, in the nested part `me.rename`. */
  | { kind: 'rename' }
  /** M2. "Leave the draft", before a seat (section 3.15). */
  | { kind: 'leave' }
  /** M3. "Add to Home Screen" help (section 8.3), opened from the Me sheet, the Done line or the home card. */
  | { kind: 'install' };

/** The player fields a refusal line can sit under: the door code box, the paste box, the name box and the new name box. */
export type PlayerField = 'code' | 'pasted' | 'handle' | 'newName';

/** What the player controller keeps between paints. Fields (`code`, `handle`, `pasted`) are copied in on `input`. */
export type PlayerUi = {
  tab: 'now' | 'pod' | 'standings' | 'cubes';
  podId: string | null;
  eventStandings: boolean;
  sheet: PlayerSheet | null;
  code: string;
  handle: string;
  pasted: string;
  watching: boolean;
  /** The ranking being edited on this phone. "Ballot" is the word in code only; the page says "your ranking". */
  ballot: { flightId: string; ranking: CubeId[]; avoid: CubeId[]; dirty: boolean; savedAt: number | null } | null;
  score: { more: boolean; won: number; lost: number; drawn: number };
  fieldError: string | null;
  /**
   * The field `fieldError` is about, set together with it and cleared together with it. Left out or null, the view
   * falls back to the old rule (the paste box when it holds text and the code box is empty, else the code box on
   * home and the name box on join).
   */
  fieldErrorAt?: PlayerField | null;
  note: string | null;
  clockChangedAt: number | null;
  wake: boolean;
  /** M2. The new name typed in the rename sheet, copied in on `input` (`data-field="newName"`). Left out reads as ''. */
  newName?: string;
};

/** Everything `renderPlayer` reads. `nowMs` is device time plus the offset; views never read the device clock. */
export type PlayerModel = {
  phase: PlayerPhase;
  snapshot: Snapshot | null;
  ui: PlayerUi;
  net: Net;
  pending: Pending[];
  offsetMs: number;
  nowMs: number;
  savedName: string | null;
  mine: MineEntry[];
  hostHere: boolean;
  standalone: boolean;
  library: ReadonlyMap<string, PublicCube> | null;
  /**
   * True when the phone asks to save data. The controller reads it once at init; views skip pictures when it is
   * set. Left out reads as false.
   */
  saveData?: boolean;
  /** The page origin, such as 'https://theludarium.com', supplied by the controller at init. Left out reads as unknown. */
  origin?: string;
  // ---------- M3. Both are worked out by the controller with install.ts, and left out reads as nothing to show. ----------
  /** How this browser can add the app to the Home Screen, or null when it cannot or the switch is off. The Me sheet row follows it. */
  install?: InstallHelp | null;
  /** Where the quiet hint shows by itself: the Done screen and the home card. Both obey "Not now". */
  installNudge?: { done: boolean; home: boolean };
};

/** The sheet open on the host console. */
export type HostSheet =
  | { kind: 'fire'; flightId: string; changed: Changed | null; staleCount: number }
  | { kind: 'result'; podId: string; round: number; playerId: PlayerId }
  | { kind: 'settle'; podId: string; round: number; playerId: PlayerId }
  | { kind: 'player'; playerId: PlayerId }
  | { kind: 'ballot'; playerId: PlayerId; flightId: string }
  | { kind: 'confirm'; act: HostAct; args: Record<string, string> }
  | { kind: 'drop'; podId: string; playerId: PlayerId; askWon: boolean }
  | { kind: 'draft-clock'; podIds: string[] }
  | { kind: 'close'; open: string[] }
  | { kind: 'link' }
  | { kind: 'scan' }
  | { kind: 'late'; playerId: PlayerId }
  | { kind: 'held'; id: string }
  // M2, the seat plan (section 4.5). `table` is a pod's number in the plan.
  | { kind: 'lineup'; flightId: string }
  | { kind: 'place'; flightId: string; playerId: PlayerId }
  | { kind: 'seat'; flightId: string; playerId: PlayerId }
  | { kind: 'seat-move'; flightId: string; playerId: PlayerId; table: number }
  | { kind: 'table'; flightId: string; table: number }
  // M2, pod and player fixes (sections 4.4 and 4.6).
  | { kind: 'pod-cube'; podId: string }
  | { kind: 'move'; podId: string; playerId: PlayerId }
  | { kind: 'repair'; podId: string; round: number }
  | { kind: 'reseat'; podId: string }
  | { kind: 'rename'; playerId: PlayerId }
  // M2, links and settings (sections 4.7 and 4.10).
  | { kind: 'cohost' }
  | { kind: 'new-link'; label: string }
  | { kind: 'revoke'; hostId: string }
  | { kind: 'settings' }
  | { kind: 'save-link' }
  // M3, the big screen link (sections 4.3 and 4.7). The link itself is never in state: it is built at the tap.
  | { kind: 'screen-link' };

/** The text fields of the host's M2 sheets and lost screens, by their `data-field` name. The host key is never one of them. */
export type HostFormField = 'renameHandle' | 'cohostLabel' | 'setTitle' | 'setMinutes' | 'rescueCode' | 'rescueLabel' | 'takeCode';

/** What the host controller keeps between paints. Fields (`addName`, `cubeName`, `pasted`) are copied in on `input`. */
export type HostUi = {
  tab: 'now' | 'door' | 'players' | 'seats' | 'more';
  podId: string | null;
  sheet: HostSheet | null;
  addName: string;
  cubeName: string;
  picked: PlayerId[];
  ballot: { ranking: CubeId[]; avoid: CubeId[] } | null;
  startTimer: boolean;
  hidden: string[];
  note: string | null;
  report: string[];
  wake: boolean;
  linkState: 'none' | 'live' | 'dead';
  /** The paste box on the no-link and dead-link screens (sections 2.3 and 4.10), copied in on `input`. Left out reads as ''. */
  pasted?: string;
  /** The refusal line under that paste box, or null. */
  pasteError?: string | null;
  /** "Show unranked": the Players tab lists only the players with no ranking. Left out reads as false. */
  unranked?: boolean;
  // ---------- M2. Every field below is optional, and left out reads as empty. ----------
  /**
   * What is typed in the text fields of a sheet or a lost screen, by `data-field` name (`HostFormField`), copied in
   * on `input`. Drawn only in the nested parts that read UI state (`sheet.form`, `lost.rescue`, `lost.take`), so a
   * poll never replaces a field in use. The host key is never here: it is read from its own input at send.
   */
  form?: Record<string, string>;
  /** The refusal line under one of those fields, or null. Cleared when any form field changes. */
  formError?: { field: string; words: string } | null;
  /** The lineup sheet's draft: the Cubes that run, in pod order. */
  lineup?: CubeId[] | null;
  /** `planKeptKey` of the stale plan the host chose to keep, so its banner stays down until something changes again. */
  planKept?: string | null;
  /** The re-pair sheet's draft: matches to open again, late players to pull in, and the pairs made by hand. A null second player is the bye. */
  repair?: { reopen: PlayerId[]; pullIn: PlayerId[]; hand: boolean; pairs: [PlayerId, PlayerId | null][]; pick: PlayerId | null } | null;
  /** The seat order sheet's draft: every player of the pod, seat 1 first. */
  reseat?: PlayerId[] | null;
  /** True while the take-over form is open on a lost screen. */
  rescue?: boolean;
  /** M3. The sheet picked in the print view (`v=print`), or null or left out when the console shows its tabs. */
  print?: PrintPick | null;
};

/** Everything `renderHost` reads. */
export type HostModel = {
  snapshot: Snapshot | null;
  ui: HostUi;
  net: Net;
  pending: Pending[];
  offsetMs: number;
  nowMs: number;
  origin: string;
  preview: Preview | null;
  lasting: boolean;
  library: ReadonlyMap<string, PublicCube> | null;
  /**
   * This device's own host link, for the "Show my host link" sheet (section 4.7). Added by lane F. The controller
   * sets it only while that sheet (or, in M2, the `save-link` sheet after a rescue) is open and leaves it out or
   * null at every other time, so the token is in no other paint.
   */
  hostLink?: string | null;
  /**
   * "Your host links on this device" for the no-link screen (section 2.3), newest first, from `store.hostLinks()`.
   * Slugs and public titles only: no token is ever in this list. Left out reads as none.
   */
  hostLinks?: HostLinkEntry[];
  // ---------- M2. Each is worked out by the controller with host-plan.ts, and left out or null at every other time. ----------
  /** The vote chart and the other lineups, while the Seats tab shows an open or staged flight. */
  extras?: PlanExtras | null;
  /** The staged plan as fire would read it, while a flight is staged. */
  review?: PlanReview | null;
  /** Where one player could move or swap, only while the `seat` sheet is open. */
  seatTools?: SeatTools | null;
  /** Who could join one pod of the plan, only while the `table` sheet is open. */
  tableTools?: TableTools | null;
  /** What one move would do, only while the `seat-move` sheet is open. */
  moveCheck?: MoveCheck | null;
  /** The co-host link just made, set only while the `new-link` sheet is open, so its token is in no other paint. */
  newLink?: string | null;
};

/** M3. What the big screen controller keeps between paints. `code` is copied in on `input`. */
export type ScreenUi = {
  /** True after the Start tap, which unlocks sound, the wake lock and full screen. */
  started: boolean;
  /** The chime is on. */
  sound: boolean;
  /** The typed door code. */
  code: string;
  /** The refusal line under the code box, or null. */
  fieldError: string | null;
  /** A door lookup is out. */
  busy: boolean;
  /** The server time of the "Hold this page" tap, which keeps the page of pods from turning; null while pages turn. */
  hold: number | null;
  /** The Start card was put away with "Not now". A quiet Start stays in the foot row. */
  later: boolean;
};

/**
 * M3. Everything `renderScreen` reads. The snapshot never holds a host part beyond `host.door` (sync.ts strips it for
 * this page). `door` is the screen's own stored door; `doorState` turns to 'changed' when its check says the host
 * made a new code.
 */
export type ScreenModel = {
  slug: string | null;
  /** The pod pinned by `p=`, or null to show them all. */
  pinned: string | null;
  snapshot: Snapshot | null;
  trouble: Trouble | null;
  ui: ScreenUi;
  net: Net;
  offsetMs: number;
  nowMs: number;
  origin: string;
  door: ScreenDoor | null;
  doorState: 'ok' | 'changed';
  library: ReadonlyMap<string, PublicCube> | null;
};

/** One Cube picked on the create page: from the Library, or by a typed name. */
export type NewPick = { libraryId: string; name: string; owner: string } | { name: string };

/** Everything `renderNew` reads. The host key is never here: it is read from its input at send. */
export type NewModel = {
  step: 'form' | 'sending' | 'save-link';
  title: string;
  picks: NewPick[];
  search: string;
  typed: string;
  minutes: number;
  practice: boolean;
  playing: boolean;
  handle: string;
  closesAt: string | null;
  saved: boolean;
  errors: Record<string, string>;
  link: string | null;
  slug: string | null;
  library: ReadonlyMap<string, PublicCube> | null;
  recent: NewPick[];
  siteKey: string;
  preview: boolean;
  trouble: Trouble | null;
  /**
   * Who may start a draft, as GET /api/drafts said: `open` makes the host key optional, `closed` shows no form.
   * Left out while the answer is not in, or when it never comes: the page then reads `key` and asks for the key.
   */
  create?: CreationMode;
};
