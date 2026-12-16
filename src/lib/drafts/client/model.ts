// The shapes the Cube drafts pages pass around: how a write settled, the phase a player is in, the UI state each
// controller keeps, and the models the render modules take. Types only, so this file is erased at build and every
// lane may import it. Owned by the orchestrator after step 0: a new state field goes through it.
// Spec: docs/drafts/PAGES.md section 15; phases in section 3.1; sheets in sections 3 and 4.
import type { PublicCube } from '../../cube-library.ts';
import type { ErrorAnswer, Snapshot, WriteAnswer } from '../shared.ts';
import type { CubeId, PlayerId } from '../types.ts';
import type { HostAct } from './acts.ts';
import type { Changed } from './diff.ts';
import type { Preview } from './host-engine.ts';
import type { HostLinkEntry, MineEntry } from './store.ts';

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
  | { kind: 'held'; id: string };

/** The player fields a refusal line can sit under: the door code box, the paste box and the name box. */
export type PlayerField = 'code' | 'pasted' | 'handle';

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
  | { kind: 'held'; id: string };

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
   * sets it only while that sheet is open and leaves it out or null at every other time, so the token is in no
   * other paint.
   */
  hostLink?: string | null;
  /**
   * "Your host links on this device" for the no-link screen (section 2.3), newest first, from `store.hostLinks()`.
   * Slugs and public titles only: no token is ever in this list. Left out reads as none.
   */
  hostLinks?: HostLinkEntry[];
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
};
