// The Cube drafts API contract: every request and answer type, the limits, the header, cookie and
// fragment names, the token pattern, and the error messages, shared by the server and the pages to come. No logic.
// Spec: docs/drafts/SPEC.md; DATA-AND-API.md sections 3 and 5 to 8. Engine shapes come from ./types.ts.
//
// Ids on the wire are decimal text, the engine's own ids, so engine types cross unchanged.
// Snapshots and refusals carry codes and data, never sentences: pages word them with words.ts and
// the messages here. Only the owner routes answer whole sentences. Nothing here is secret.
// Section numbers below are those of DATA-AND-API.md.
import type {
  Ballot,
  CubeId,
  CubeVote,
  LineupBy,
  Lock,
  PlayerId,
  PodAction,
  PodNotice,
  PodStandings,
  PodState,
  ResultInput,
  Seating,
  SeatingBlockCode,
  SeatingEdit,
  SeatingProblem,
  SeatReason,
  StageInput,
  StageNote,
  StageResult,
  StagingTotals,
  StandingRow,
} from './types.ts';

// ---------- the engine version (section 6) ----------

/**
 * Stored with every staged proposal and pod state. Raise it when an engine change alters what any engine
 * function returns for the same input: fire refuses a proposal staged by another version (`restage`).
 * A raise that changes the stored PodState shape also ships code that reads the older shape.
 */
export const DRAFTS_ENGINE_VERSION = 1;

// ---------- door codes, door keys and slugs (section 3) ----------

/** 28 symbols for door codes and slugs: no 0, O, 1, I or L, and no vowels, so codes type back cleanly and rarely spell words. */
export const DOOR_ALPHABET = '23456789BCDFGHJKMNPQRSTVWXYZ';

/** Symbols in a door code, so 28^5 = 17,210,368 codes. */
export const DOOR_LENGTH = 5;

/** Characters in a door key: 16 random bytes in base64url, carried by the QR link. It cannot be guessed. */
export const DOOR_KEY_LENGTH = 22;

/** Symbols in a slug, from the door alphabet, so the route name `door` is never a slug. Public, in links. */
export const SLUG_LENGTH = 10;

// ---------- header, cookie and fragment names, and the token pattern (section 3) ----------

/** Carries a host token on GET and POST. A header, not a cookie: a host link must work on any device it is handed to. */
export const HOST_HEADER = 'X-Drafts-Host';

/** Every drafts answer carries this header with the value 1. An answer without it did not come from a drafts route. */
export const DRAFTS_HEADER = 'X-Drafts';

/** The device cookie's name. The browser makes the token; the server sets the cookie, HttpOnly. One cookie serves every draft. */
export const DEVICE_COOKIE = '__Host-drafts-device';

/**
 * Device tokens, host tokens and the cookie's value: 32 random bytes in base64url (43 characters) fit. `isToken` in codes.ts
 * also wants 20 distinct symbols. The same pattern as src/server/where-we-play/tokens.ts, kept here because lib code cannot
 * import server code.
 */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{40,48}$/;

/** Keys of a link fragment, which never reaches a server: `#d=<slug>&k=<key>` in the QR code, `#d=<slug>&h=<token>` in a host link. */
export const FRAGMENT_KEYS = {
  /** The draft's slug. */
  slug: 'd',
  /** The door key. */
  doorKey: 'k',
  /** A host token. */
  hostToken: 'h',
} as const;

// ---------- limits (section 8) ----------

/** Limits in one place for the server and pages. */
export const DRAFT_LIMITS = {
  /** Players in one draft, by creation mode. */
  players: { key: 120, open: 40 },
  /** Cubes in one draft. */
  cubes: 12,
  /** Handle length after cleaning. */
  handle: { min: 2, max: 24 },
  /** Title length; the default title is "Cube draft". */
  title: 80,
  /** Host link label length. */
  label: 40,
  /** Name length of a Cube that is not in the Library. */
  cubeName: 60,
  /** Round length in minutes. */
  roundMinutes: { min: 10, max: 120, default: 50 },
  /** Avoid marks on one ballot. */
  avoidMarks: 2,
  /** Live holds on one player. */
  holdsPerPlayer: 4,
  /** Live co-host links in one draft. */
  cohostLinks: 6,
  /** Host links ever made in one draft, revoked ones included. */
  linksEver: 20,
  /** Players in one `remove-players` action. */
  removePlayers: 20,
  /** Items in any array of a body. */
  arrayItems: 128,
  /** Body size cap, counted while reading the stream. */
  bodyBytes: 65_536,
  /** The most a timer extend moves the clock, either way, in seconds. */
  timerExtendSeconds: 3_600,
  /** Hours: the first close after creation, the slide after each write, its slack, and the cap after creation. */
  closeHours: { first: 24, slide: 12, slack: 1, cap: 72 },
  /** Days after close that hosts may still send `set-result`, `finish-pod`, `reopen-pod`, `set-pod-cube` and `rename-player`. */
  fixWindowDays: 7,
  /** The join flood: joins that landed in one draft within so many minutes, players who left since included. */
  joinFlood: { joins: 60, minutes: 10 },
  /** The fewest characters the secret DRAFTS_HOST_KEY may have: shorter, key mode cannot create and rescue is off (section 3). */
  hostKey: { min: 24 },
} as const;

/** Rate limits per hour (section 3). */
export const PER_HOUR = {
  /** Typed codes that match nothing, per address. */
  doorFail: 30,
  /** The same failures from every address together; past it, typed codes pause for everyone. */
  doorFailAll: 150,
  /** Wrong host keys, per address. */
  keyFail: 20,
  /** Joins by typed code and every re-attach (typed code or door key) that pass the door, per address. */
  join: 150,
  /** Creates that pass every other check, per address, by creation mode. */
  create: { key: 10, open: 3 },
  /** Player writes, per hold. */
  player: 240,
  /** Host writes, per draft: the main host's link on a row of its own, every co-host link and rescue together on another. */
  host: 300,
} as const;

/** The poll floor (section 8): DRAFTS_POLL_MS held to minMs..maxMs, times 1 up to 16 players, 2 up to 40, 4 above. */
export const POLL = {
  /** The base while live when DRAFTS_POLL_MS is unset, before the player multiplier. */
  defaultMs: 5_000,
  /** The lowest base DRAFTS_POLL_MS is held to. */
  minMs: 2_000,
  /** The highest base DRAFTS_POLL_MS is held to. */
  maxMs: 60_000,
  /** The floor once the draft is closed or frozen, whatever the player count. */
  closedMs: 60_000,
  /** retryAfterMs on 503 `busy`. */
  busyRetryMs: 1_000,
  /** Multipliers by player count: `times` for drafts of up to `upTo` players, smallest bound first. */
  times: [{ upTo: 16, times: 1 }, { upTo: 40, times: 2 }],
  /** The multiplier above the last bound. */
  timesAbove: 4,
} as const;

// ---------- statuses (section 8) ----------

/** live, then closed (by a host or when closesAt passes), then frozen 7 days after close. */
export type DraftStatus = 'live' | 'closed' | 'frozen';

/** open, staged (a proposal is stored), running (fired), finished (every pod finished). */
export type FlightStatus = 'open' | 'staged' | 'running' | 'finished';

/** Derived from the pod state: finished when finished, else playing once a round exists, else seated. */
export type PodStatus = 'seated' | 'playing' | 'finished';

// ---------- stored JSON (section 6) ----------

/** `draft_flights.proposal`. Hosts only. */
export type StoredProposal = {
  /** DRAFTS_ENGINE_VERSION that staged it. */
  engine: number;
  /** stageFlight's answer at the last stage, alternatives off. checkStaging takes it back as `staged`. */
  staged: StageResult;
  /** The seating as staged, then as hosts edited it. */
  seating: Seating;
  /** Host edits since the last stage. */
  edits: number;
};

/** `draft_flights.votes`, counted at fire. Hosts only in Stage 1. */
export type Votes = {
  /** Players in the flight at fire. */
  players: number;
  /** Players whose ballot was not null. */
  ballots: number;
  /** cubeVotes(night): offer order; byRank[r] counts cleaned rankings with this Cube at rank r + 1. */
  cubes: CubeVote[];
};

/** `draft_flights.summary`, frozen at fire. Hosts only. Notes are emptied at close; totals stay. */
export type StagingSummary = {
  /** Totals of the seating that fired. */
  totals: StagingTotals;
  /** Notes of the staging that fired. */
  notes: StageNote[];
};

// ---------- who may start a draft (section 3) ----------

/** How the site lets drafts start. */
export type CreationMode = 'key' | 'open' | 'closed';

/**
 * GET /api/drafts: what the start page may know before it asks for anything. Only these two fields, read from the
 * site's settings alone. It never says whether a host key is set, and holds no secret.
 */
export type CreateRule = {
  /** `key`: only a host with the host key. `open`: anyone, and the key is optional. `closed`: no one. */
  mode: CreationMode;
  /** The most players a draft started with no key holds: DRAFT_LIMITS.players.open in open mode, else 0, since none can start. */
  players: number;
};

// ---------- request bodies (section 7) ----------

/** POST /api/drafts. Ids are decimal text, the engine's ids. Answered with a WriteAnswer whose host is the new link. */
export type CreateBody = {
  /** Made by the page, the same on every retry: 16 to 64 characters of `[A-Za-z0-9_-]`, never starting with `system-`. */
  actionId: string;
  /** Made by the host's browser: 32 random bytes, base64url. */
  hostToken: string;
  /**
   * The shared host key. Key mode needs it. Open mode takes it or goes without: left out or empty, the draft is an
   * open one; the right key gives the draft the key rules; a wrong one is refused. Never in a URL, a log or a body hash.
   */
  hostKey?: string;
  /** The human check (Turnstile). Needed on every create, except key mode on a preview host without the secret. */
  turnstileToken?: string;
  /** 1 to 12. A Library Cube by id, or a Cube that is not in the Library by name. */
  cubes: (
    | {
        /** A Cube Library id; the Cube must be approved. */
        libraryId: string;
      }
    | {
        /** 1 to 60 characters, not folding to another Cube's name in the draft. */
        name: string;
      }
  )[];
  /** Up to 80 characters; default "Cube draft". */
  title?: string;
  /** 10 to 120; default 50. */
  roundMinutes?: number;
  /** UTC ISO. Later than the default close, at most 72 hours from now. */
  closesAt?: string;
  /** A rehearsal: never counted in stats, deleted when it freezes. */
  practice?: boolean;
  /** The host plays: a player, a hold for this browser, and a flight 1 entry. Needs a valid cookie or deviceToken (400 bad). */
  host?: {
    /** The host's handle, by the handle rules. */
    handle: string;
    /** This browser's device token, when it has no valid cookie. A valid cookie wins, but a token that is sent must pass isToken (400 bad). */
    deviceToken?: string;
  };
};

/** POST /api/drafts/door: find the draft a typed code or a door key leads to. */
export type DoorBody =
  | {
      /** The door code as typed; cleaned before the lookup. */
      code: string;
    }
  | {
      /** The door key from the QR link. */
      key: string;
    };

/** POST /api/drafts/:slug. Every action but join and reattach needs this browser's live hold. */
export type PlayerAction = {
  /** Made by the page, the same on every retry. */
  actionId: string;
} & (
  | {
      /** A new player with this handle and a live hold for this browser; enters flight 1 while it is open or staged. */
      action: 'join';
      /** The door code as typed. Exactly one of code and key. */
      code?: string;
      /** The door key from the QR link. */
      key?: string;
      /** The handle to show in public, free in this draft. */
      handle: string;
      /** This browser's device token, when it has no valid cookie. A valid cookie wins, but a token that is sent must pass isToken (400 bad). */
      deviceToken?: string;
    }
  | {
      /** A new live hold on a player already in the draft; contested while that player has another live hold. */
      action: 'reattach';
      /** The door code as typed. Exactly one of code and key. */
      code?: string;
      /** The door key from the QR link. */
      key?: string;
      /** The player to hold. */
      playerId: PlayerId;
      /** Release this browser's hold on another player in the same write. A contested hold may send it too; the new hold is contested by the same rule. */
      switch?: boolean;
      /** This browser's device token, when it has no valid cookie. A valid cookie wins, but a token that is sent must pass isToken (400 bad). */
      deviceToken?: string;
    }
  | {
      /** Let go of this browser's hold. The row stays, released by self. */
      action: 'release';
    }
  | {
      /** Change this player's handle. Needs a clean hold. */
      action: 'rename';
      /** The new handle, free in this draft. */
      handle: string;
    }
  | {
      /** Leave the draft before taking a seat: the player, holds and entries go. Needs a clean hold. */
      action: 'leave';
    }
  | {
      /** Send or withdraw this player's ballot while the flight is open or staged. Needs a clean hold. */
      action: 'ballot';
      /** A flight this player is entered in. */
      flightId: string;
      /** Cubes best first, as `draft_cubes` ids; null withdraws the ballot. Unknown ids and repeats are dropped. */
      ranking: CubeId[] | null;
      /** Cubes to avoid, at most 2. A Cube both ranked and marked stays in both lists. */
      avoid?: CubeId[];
    }
  | {
      /** Report this player's own match. The first report stands; a different later one raises a dispute. */
      action: 'report';
      /** The pod of the match. */
      podId: string;
      /** The round of the match. */
      round: number;
      /** The result as this player tells it, their own games first. */
      result: ResultInput;
    }
  | {
      /** Drop out of the pod's later rounds. Needs a clean hold. */
      action: 'drop';
      /** The player's pod. */
      podId: string;
      /** 1 when the player won a game of their unreported match: the opponent wins it 2-1, else a bare win. */
      won?: 0 | 1;
    }
);

/** What a host does to a pod's round timer: start from idle, pause, resume, extend by seconds, or reset to idle. */
export type TimerOp = 'start' | 'pause' | 'resume' | 'extend' | 'reset';

/**
 * POST /api/drafts/:slug/host with a live link in X-Drafts-Host. Each action names the version the host saw. The
 * answer carries the link's host snapshot; when the link is no longer live as it is composed (revoked since, or
 * deleted at freeze), the answer is 401 host whatever the write did, a repeated one included (DATA-AND-API.md section 5).
 */
export type HostAction = {
  /** Made by the page, the same on every retry. */
  actionId: string;
  /** `drafts.version` of the snapshot the host acted on: 1 to the current version. */
  seen: number;
} & (
  | {
      /** Change the title or the round length, or move the close later. A field left out keeps its value. */
      action: 'settings';
      /** One line, up to 80 characters. */
      title?: string;
      /** 10 to 120, for rounds started from now on. */
      roundMinutes?: number;
      /** UTC ISO: later than now and the current close, at most 72 hours after the draft began. */
      closesAt?: string;
    }
  | {
      /** Draw a new door code and key (the old ones stop at once), shut the door, or open it. */
      action: 'door';
      /** What to do with the door. */
      op: 'rotate' | 'shut' | 'open';
    }
  | {
      /** Make a co-host link. Each tap with a new token makes one more, so pages disable the button until the answer comes. */
      action: 'cohost';
      /** Made by the host's browser: 32 random bytes, base64url, with at least 20 different symbols. */
      token: string;
      /** One line, up to 40 characters; default "Co-host N". */
      label?: string;
    }
  | {
      /** Revoke a link, every link it made, and theirs. Main host only; never the link in use. */
      action: 'revoke';
      /** The link to revoke. */
      hostId: string;
    }
  | {
      /** Close the draft now. Main host only. */
      action: 'close';
    }
  | {
      /** Delete the draft, before any flight fires. Main host only. Answered 404 `gone` once done (no snapshot is left), and the same when sent again. */
      action: 'delete';
    }
  | {
      /** Bring one more Cube while the flight is open or staged: by Library id, or by name. */
      action: 'add-cube';
      /** A Cube Library id; the Cube must be approved. */
      libraryId?: string;
      /** 1 to 60 characters, not folding to another Cube's name in the draft. */
      name?: string;
    }
  | {
      /** Take a Cube out of the draft. Refused while a pod, an override or the proposal's seating holds it (409 in-use), and once flight 1 has fired (409 fired). */
      action: 'remove-cube';
      /** The Cube, a `draft_cubes` id. */
      cubeId: CubeId;
    }
  | {
      /** Add a player who has no phone; entered in flight 1 while it is open or staged. */
      action: 'add-player';
      /** The handle, free in this draft. */
      handle: string;
    }
  | {
      /** Change any player's handle. Also in the fix window. */
      action: 'rename-player';
      /** The player. */
      playerId: PlayerId;
      /** The new handle, free in this draft. */
      handle: string;
    }
  | {
      /** Remove players who have no seat. A seated player drops or leaves the pod instead. */
      action: 'remove-players';
      /** 1 to 20 players. */
      playerIds: PlayerId[];
    }
  | {
      /** Release any hold of this draft. Removing a contested hold also locks its player. */
      action: 'remove-hold';
      /** The hold. */
      holdId: string;
    }
  | {
      /** Confirm a contested hold, so it acts as a clean one. */
      action: 'confirm-hold';
      /** The hold, live and contested. */
      holdId: string;
    }
  | {
      /** Stop or allow new holds on a player by re-attach. */
      action: 'lock-player';
      /** The player. */
      playerId: PlayerId;
      /** True stops re-attaching. */
      locked: boolean;
    }
  | {
      /** Send or withdraw a ballot for any entered player, by the ballot rules. The player sees enteredBy host. */
      action: 'set-ballot';
      /** The player. */
      playerId: PlayerId;
      /** The flight, open or staged. */
      flightId: string;
      /** Cubes best first, as `draft_cubes` ids; null withdraws the ballot. */
      ranking: CubeId[] | null;
      /** Cubes to avoid, at most 2. */
      avoid?: CubeId[];
    }
  | {
      /** Set the host overrides of an open or staged flight. A field left out keeps its value; null clears it. */
      action: 'set-flight';
      /** The flight. */
      flightId: string;
      /** This many tables. */
      podCount?: number | null;
      /** Exactly these Cubes run, one per table, in table order. */
      lineup?: CubeId[] | null;
      /** Players who sit at a given Cube's table. */
      locks?: Lock[];
      /** The player who gets table 1, seat 1, at a given Cube. */
      featured?: Lock | null;
    }
  | {
      /** Stage the flight: the engine proposes a seating, kept for hosts. Staging again reuses the seed. */
      action: 'stage';
      /** The flight, open or staged. */
      flightId: string;
    }
  | {
      /** Throw the proposal away; the flight is open again. */
      action: 'unstage';
      /** The flight, staged. */
      flightId: string;
    }
  | {
      /** Apply one edit to the stored seating. Edits never block; the host page shows the check. */
      action: 'edit-seating';
      /** The flight, staged. */
      flightId: string;
      /** The edit, as editSeating takes it. */
      edit: SeatingEdit;
    }
  | {
      /** Make the pods and seats. From open, it stages and fires in one write. */
      action: 'fire';
      /** The flight, open or staged. */
      flightId: string;
      /** Fire a stale proposal anyway. */
      force?: boolean;
    }
  | {
      /** Pair a pod's next round. */
      action: 'start-round';
      /** The pod. */
      podId: string;
      /** The next round's number, so a second tap is refused. */
      round: number;
      /** Start the round timer too. */
      startTimer?: boolean;
    }
  | {
      /** Work a pod's round timer. It compares only the timer, so results never refuse it. */
      action: 'timer';
      /** The pod. */
      podId: string;
      /** The timer's round, as the host saw it. */
      round: number;
      /** What to do with the timer. */
      op: TimerOp;
      /** For extend only: -3,600 to 3,600 and not 0. Below 0 takes time away. A second tap extends again: disable the button until the answer comes. */
      seconds?: number;
    }
  | {
      /** Enter, change or clear a result, which also settles a dispute. Also in the fix window. */
      action: 'set-result';
      /** The pod. */
      podId: string;
      /** The round of the match. */
      round: number;
      /** A player in the match; the result is told from their side. */
      playerId: PlayerId;
      /** The result, or null to clear it (latest round only, and not while a player in the match has dropped). */
      result: ResultInput | null;
    }
  | {
      /** Drop a player from a pod's later rounds. */
      action: 'drop';
      /** The pod. */
      podId: string;
      /** The player. */
      playerId: PlayerId;
      /** 1 when the player won a game of their unreported match: the opponent wins it 2-1, else a bare win. */
      won?: 0 | 1;
    }
  | {
      /** Take a drop back. */
      action: 'reinstate';
      /** The pod. */
      podId: string;
      /** The player. */
      playerId: PlayerId;
    }
  | {
      /** Seat a player in a pod after fire; every round paired so far counts as a loss. */
      action: 'add-late';
      /** The pod. */
      podId: string;
      /** A player of this draft with no seat in this flight. */
      playerId: PlayerId;
      /** A free seat; left out, one past the highest. */
      seat?: number;
    }
  | {
      /** Take a player out of a pod, before its round 1. */
      action: 'remove-from-pod';
      /** The pod. */
      podId: string;
      /** The player. */
      playerId: PlayerId;
    }
  | {
      /** Move a player to another pod of the flight, before any pod of it pairs a round. */
      action: 'move-to-pod';
      /** The pod the player is in. */
      podId: string;
      /** The pod to move to. */
      toPodId: string;
      /** The player. */
      playerId: PlayerId;
    }
  | {
      /** Fix which Cube a pod drafted. Also in the fix window. */
      action: 'set-pod-cube';
      /** The pod. */
      podId: string;
      /** A Cube of this draft at no other pod of this flight. With `swapWith`, the Cube this pod ends with: the other pod's Cube now. */
      cubeId: CubeId;
      /** The pod that holds cubeId now. It takes this pod's Cube in the same write. */
      swapWith?: string;
    }
  | {
      /** Take back a pod's latest round with its results. */
      action: 'undo-round';
      /** The pod. */
      podId: string;
      /** The latest round's number. */
      round: number;
    }
  | {
      /** Pair the open part of a pod's latest round again; every other match stays. */
      action: 'repair';
      /** The pod. */
      podId: string;
      /** The latest round's number. */
      round: number;
      /** Players whose matches, still without a result, go back into the pool with their opponents. */
      reopen?: PlayerId[];
      /** Players who missed the round and join it now. */
      pullIn?: PlayerId[];
      /** Host pairs covering the pool once each, null for the bye. Left out, the engine pairs. */
      pairs?: [PlayerId, PlayerId | null][];
    }
  | {
      /** Set how many rounds a pod plays, before its round 1. */
      action: 'set-rounds';
      /** The pod. */
      podId: string;
      /** 1 to 10. */
      rounds: number;
    }
  | {
      /** Lock a pod's standings; its timer goes idle at 0. Also in the fix window. */
      action: 'finish-pod';
      /** The pod. */
      podId: string;
    }
  | {
      /** Unlock a finished pod for a late fix; its timer stays idle. Also in the fix window. */
      action: 'reopen-pod';
      /** The pod. */
      podId: string;
    }
  | {
      /** Seat a pod again in a new order, while the pod is not finished, no round is paired and nobody has dropped. */
      action: 'reseat';
      /** The pod. */
      podId: string;
      /** Every player of the pod once, in the new seat order. */
      order: PlayerId[];
    }
);

/**
 * POST to the host route with no X-Drafts-Host header (sent with one, a rescue is 400 bad, or 401 host when the header
 * is empty or malformed): a trusted host in the room takes over with a new co-host link. Each tap with a new token
 * makes one more, so pages disable the button until the answer comes.
 */
export type RescueBody = {
  /** Take over when every host link is lost. It names no version: the rescuer has no host view. */
  action: 'rescue';
  /** Made by the page, the same on every retry. */
  actionId: string;
  /** The shared host key; a wrong one counts as a key failure. Never in a URL, a log or a body hash. */
  hostKey: string;
  /** The draft's live door code, as typed, whether or not the door is shut; a wrong one counts as a door failure. */
  code: string;
  /** Made by the rescuer's browser: 32 random bytes, base64url. It becomes the new link. */
  token: string;
  /** One line, up to 40 characters. */
  label?: string;
};

// ---------- answers (section 8) ----------

/** The same for every viewer at one version and effective status (the page stage may cache it by both, section 5, Reads). */
export type PublicView = {
  /** The draft itself. */
  draft: {
    /** Public, in links. */
    slug: string;
    /** One line, up to 80 characters. */
    title: string;
    /** Effective: closed once closesAt has passed, frozen once the fix window has ended, before the row says so. Set at compose time. */
    status: DraftStatus;
    /** UTC ISO. A write moves it to 12 hours ahead when it is under 11 hours away, never past 72 hours after creation. */
    closesAt: string;
    /** UTC ISO once the row is closed, else null. Host fixes stay open 7 days after it. */
    closedAt: string | null;
    /** Length of each new round. */
    roundMinutes: number;
    /** A rehearsal, never counted in stats. */
    practice: boolean;
    /** False while a host has shut the door, and once closed. */
    doorOpen: boolean;
  };
  /** By id: the offer order. owner is the Library's public owner name, or empty. */
  cubes: {
    /** The `draft_cubes` id, the engine's Cube id. */
    id: CubeId;
    /** The Cube Library id, or null for a Cube that is not in the Library. */
    libraryId: string | null;
    /** The name as it was that night. */
    name: string;
    /** The Library's public owner name as it was that night, or empty. */
    owner: string;
  }[];
  /** By id. Handles only. */
  players: {
    /** The engine's player id. */
    id: PlayerId;
    /** The handle the player picked. */
    handle: string;
  }[];
  /** entered and ballots are counts, never whose. Flights that never fired are gone once closed. */
  flights: {
    /** Flight id. */
    id: string;
    /** 1, 2, 3 in the order flights were added; a Stage 1 draft has flight 1 only. */
    number: number;
    /** Where the flight stands. */
    status: FlightStatus;
    /** Players entered in the flight. */
    entered: number;
    /** Entries with a ballot; 0 once closed, since close clears ballots. */
    ballots: number;
  }[];
  /** Fired pods, by flight then table. */
  pods: PodView[];
  /** eventStandings over every pod, flight 1's seed; null with fewer than 2 pods. */
  standings: StandingRow[] | null;
  /** True once every fired pod is finished and no flight is open, staged or running. Until then standings mix finished and part records. */
  standingsFinal: boolean;
};

/** One fired pod: a table drafting one Cube, then playing its own Swiss rounds. */
export type PodView = {
  /** Pod id. */
  id: string;
  /** The flight that fired it. */
  flightId: string;
  /** Table number from 1. */
  table: number;
  /** The Cube at this table, a `draft_cubes` id. */
  cubeId: CubeId;
  /** Derived from the state. */
  status: PodStatus;
  /** The engine state without its seed: seats, drops, rounds, matches, results, disputes, pairing notes. */
  state: Omit<PodState, 'seed'>;
  /** The round timer. */
  timer: TimerView;
  /** podStandings over the rounds so far. */
  standings: PodStandings;
};

/** Round 0 is the drafting itself. Phones count down to endsAt, corrected by now. */
export type TimerView = {
  /** The round the timer belongs to; 0 before round 1. */
  round: number;
  /** Time is up when running and endsAt is at or before now; that is never stored. Never running once the draft is closed: close leaves a running timer idle with the time it had left. */
  state: 'idle' | 'running' | 'paused';
  /** Planned length of the timer's round. */
  lengthMs: number;
  /** Time left while idle or paused. While running, the stored value from when the clock last started or resumed, not the time left: count down from endsAt. */
  remainingMs: number;
  /** UTC ISO while running, else null. */
  endsAt: string | null;
};

/** The cookie's player in this draft. */
export type MeView = {
  /** The player this browser holds. */
  playerId: PlayerId;
  /** This browser's hold. */
  holdId: string;
  /** Live holds on this player, this one included. More than 1: someone else holds this player too. */
  holds: number;
  /** This hold waits for a host: ballots and seat reasons are hidden here. */
  contested: boolean;
  /** ballot is null when contested, closed, or none was sent. Entries in flights that never fired are gone once closed. */
  entries: {
    /** A flight this player is entered in. */
    flightId: string;
    /** True when a ballot is stored, even while it is hidden from a contested hold; false once closed, since close clears ballots. */
    hasBallot: boolean;
    /** The ballot as stored; null when contested, closed, or none was sent. */
    ballot: Ballot | null;
    /** Who sent the ballot; null with no ballot, and once closed. */
    enteredBy: 'player' | 'host' | null;
  }[];
  /** This player's seats in fired flights. Private fields and lineupBy are null when contested or closed. */
  seats: {
    /** The flight. */
    flightId: string;
    /** The pod this player sits in. */
    podId: string;
    /** Ballot rank of the pod's Cube, 0 when unranked. */
    rank: number | null;
    /** True when the player marked the pod's Cube to avoid. */
    avoided: boolean | null;
    /** The priority this seat earns for the next flight, 0 to 3. */
    carry: number | null;
    /** Why the player sits here, for reasonText. */
    reason: SeatReason | null;
    /** The flight's lineup_by, the fact reasonText needs beyond the row (ENGINE.md section 10); only seated players and hosts see it. */
    lineupBy: LineupBy | null;
  }[];
};

/** One accepted write, for the hosts' log. Pages name players and Cubes from the snapshot, and an id it no longer lists as a removed player or Cube. */
export type LogEntry = {
  /** Action row id; newer rows have larger ids. */
  id: string;
  /** The action name, for example report or start-round. */
  kind: string;
  /** Who wrote it; system is clean-up. */
  actor: 'player' | 'host' | 'system';
  /** The acting player, or null. */
  playerId: PlayerId | null;
  /** The hold the player acted through, or null. */
  holdId: string | null;
  /** The acting host link, or null. */
  hostId: string | null;
  /** The flight it touched, or null. */
  flightId: string | null;
  /** The pod it touched, or null. */
  podId: string | null;
  /** Ids and small values from the body. */
  detail: ActionDetail;
  /** Why hosts should check this player report, or null. */
  flag: 'contested' | 'unheld' | 'same-browser' | null;
  /** When it landed, UTC ISO. */
  at: string;
};

/** One flight as hosts see it. */
export type HostFlightView = {
  /** Flight id. */
  id: string;
  /** Where the flight stands. */
  status: FlightStatus;
  /** The flight's seed, reused by every staging. */
  seed: number;
  /** Host override: this many tables, or null. Null once closed. */
  podCount: number | null;
  /** Host override: these Cubes run, one per table in table order, or null. Null once closed. */
  lineup: CubeId[] | null;
  /** Host override: players locked to a Cube's table; empty when none, and once closed. A stored lock of a player who is no longer entered is left out. */
  locks: Lock[];
  /** Host override: table 1, seat 1, at this Cube, or null. Null once closed, and when its player is no longer entered. */
  featured: Lock | null;
  /** What the engine would stage now, ballots included. Null once fired, and once closed. */
  input: StageInput | null;
  /** Null unless staged. */
  proposal: StoredProposal | null;
  /** True once a player, ballot, override or Cube changed after staging: fire then needs force. */
  stale: boolean;
  /** Frozen at fire. */
  votes: Votes | null;
  /** Frozen at fire: totals of the seating that fired, notes of the staging that fired (less a `forced-avoid` that no longer holds, DATA-AND-API.md section 6). Notes are empty once closed. Notes keep their ids: pages name a player removed since as a removed player (section 8). */
  summary: StagingSummary | null;
  /** How the Cubes that run were chosen, for seat sentences: set at fire, 'host' after `set-pod-cube`. Null before fire and once closed. */
  lineupBy: LineupBy | null;
  /** Every player entered in the flight. */
  entries: {
    /** The entered player. */
    playerId: PlayerId;
    /** True when the entry has a ballot. Until fire, the ballot itself is in input. False once closed, since close clears ballots. */
    hasBallot: boolean;
    /** Who sent the ballot; null with no ballot, and once closed. */
    enteredBy: 'player' | 'host' | null;
    /** When the entry was made or its ballot last changed, UTC ISO. */
    updatedAt: string;
  }[];
};

/** Only for a live host link of this draft. */
export type HostView = {
  /** The link this request came through. */
  hostId: string;
  /** host may also revoke, close and delete. */
  role: 'host' | 'cohost';
  /** The door, to show in the room. */
  door: {
    /** The 5-symbol code people type; null once closed. */
    code: string | null;
    /** The 22-character key for the QR link; null once closed. */
    key: string | null;
    /** False while the door is shut, and once closed. */
    open: boolean;
    /** Typed codes are refused everywhere for the rest of the hour. */
    paused: boolean;
    /** Joins in the last 10 minutes as the join flood counts them, players who left since included; at most 60. */
    recentJoins: number;
  };
  /** Every host link of this draft, live or revoked. */
  links: {
    /** Link id. */
    id: string;
    /** The main host's link, or a co-host link. */
    role: 'host' | 'cohost';
    /** A name for the link, for example "Co-host 2". */
    label: string;
    /** How the link was made. */
    how: 'create' | 'cohost' | 'rescue';
    /** The link that made it, or null. */
    madeBy: string | null;
    /** UTC ISO. */
    createdAt: string;
    /** UTC ISO once revoked, else null. */
    revokedAt: string | null;
  }[];
  /** Every player, with what only hosts see. */
  players: {
    /** Player id. */
    id: PlayerId;
    /** self for a join, host for a player a host added. */
    addedBy: 'self' | 'host';
    /** 0 to 3, carried from earlier flights into the next staging; 0 once closed. */
    priority: number;
    /** True while re-attaching to this player is stopped. */
    locked: boolean;
    /** When the player was added, UTC ISO. */
    joinedAt: string;
    /** This player's live holds, and those of the draft's 30 released most recently (ties by id) that are this player's, by id. */
    holds: {
      /** Hold id. */
      id: string;
      /** How the hold was made. */
      how: 'join' | 'reattach' | 'create';
      /** The kind of device, so a host can tell two phones apart; may be empty. */
      platform: string;
      /** True while it waits for a host to confirm it. */
      contested: boolean;
      /** UTC ISO. */
      createdAt: string;
      /** The last write through this hold, UTC ISO. */
      seenAt: string;
      /** UTC ISO once released, else null. */
      releasedAt: string | null;
      /** Who released it, or null. */
      releasedBy: 'self' | 'host' | null;
    }[];
  }[];
  /** Every flight; flights that never fired are gone once closed. */
  flights: HostFlightView[];
  /** Every fired seat. Private fields are null once closed. */
  seats: {
    /** The flight. */
    flightId: string;
    /** The pod. */
    podId: string;
    /** The seated player. */
    playerId: PlayerId;
    /** Ballot rank of the pod's Cube, 0 when unranked. */
    rank: number | null;
    /** True when the player marked the pod's Cube to avoid. */
    avoided: boolean | null;
    /** The priority this seat earns for the next flight, 0 to 3. */
    carry: number | null;
    /** Why the player sits here. */
    reason: SeatReason | null;
  }[];
  /** Newest 20 flagged reports. */
  flags: LogEntry[];
  /** Newest 30 actions. */
  log: LogEntry[];
  /** Server errors logged for this draft in the last hour. */
  trouble: number;
};

/** GET /api/drafts/:slug. Never a token, a token hash, the host key or created_how; seeds only in host. */
export type Snapshot = PublicView & {
  /** drafts.version the snapshot was read at. Hosts send it back as seen. */
  version: number;
  /** Server time, UTC ISO. */
  now: string;
  /** The server's floor for the next poll. */
  minPollMs: number;
  /** The player this browser's cookie holds in this draft, or null. */
  me: MeView | null;
  /** Host data for a live host link of this draft, or null. */
  host: HostView | null;
};

/** The answer to every successful write: the fresh snapshot. */
export type WriteAnswer = Snapshot & {
  /** Set when this action id had already landed with the same body, so nothing was written again. */
  repeated?: true;
  /** What the engine noticed while applying a pod action. */
  notices?: PodNotice[];
};

/** GET /api/drafts/:slug/version: one indexed row. */
export type VersionAnswer = {
  /** drafts.version. Fetch the snapshot only when it changed. */
  version: number;
  /** Effective, as in the snapshot. */
  status: DraftStatus;
  /** The server's floor for the next poll. */
  minPollMs: number;
  /** Server time, UTC ISO. */
  now: string;
};

/** POST /api/drafts/door: the draft a typed code or a door key leads to. */
export type DoorAnswer = {
  /** The draft's slug. */
  slug: string;
  /** The draft's title. */
  title: string;
};

/** Every refusal. Owner routes answer error with a whole sentence instead of a code. */
export type ErrorAnswer = {
  /** A DraftErrorCode, or an engine code when from is set. */
  error: string;
  /** Set for an engine refusal: its message is in STAGE_MESSAGES, EDIT_MESSAGES or POD_MESSAGES. */
  from?: 'stage' | 'edit' | 'pod';
  /** The viewer's fresh snapshot, on every 409 of a draft route. */
  snapshot?: Snapshot;
  /** On every 429 and every 503 `busy`: wait this long before trying again. */
  retryAfterMs?: number;
  /** With `name-taken`: the player who has that handle, so the page can offer to re-attach. */
  playerId?: PlayerId;
  /** With `blocked`: the problems that stop the seating from firing. */
  blocks?: SeatingProblem<SeatingBlockCode>[];
};

/** draft_actions.detail. Only ids and small values from the body, never a token, key, door code, handle, title or ballot. */
export type ActionDetail = {
  /** The flight the action named. */
  flightId?: string;
  /** The pod the action named. */
  podId?: string;
  /** The pod a move went to. */
  toPodId?: string;
  /** The pod a Cube swap named with `swapWith`. */
  swapWith?: string;
  /** The player the action named; for a new player, set by the server. */
  playerId?: PlayerId;
  /** The players a removal named. */
  playerIds?: PlayerId[];
  /** The hold the action named. */
  holdId?: string;
  /** The link the action named; for a new link, set by the server. */
  hostId?: string;
  /** A `draft_cubes` id; set by the server for `add-cube`. */
  cubeId?: CubeId;
  /** A Cube Library id. */
  libraryId?: string;
  /** The round the action named. */
  round?: number;
  /** The new number of rounds. */
  rounds?: number;
  /** The timer op or the door op. */
  op?: TimerOp | 'rotate' | 'shut' | 'open';
  /** The seconds a timer extend moved the clock. */
  seconds?: number;
  /** The lock a host set. */
  locked?: boolean;
  /** From fire: true to fire a stale proposal anyway. */
  force?: boolean;
  /** From reattach: true to release this browser's hold on another player in the same write. */
  switch?: boolean;
  /** From drop: 1 when the player won a game of their unreported match. */
  won?: 0 | 1;
  /** From start-round: true when the round timer started with the round. */
  startTimer?: boolean;
  /** The seating edit. */
  edit?: SeatingEdit;
  /** The engine PodAction as applied. */
  pod?: PodAction;
  /** Links a revoke reached. */
  hostIds?: string[];
  /** Settings: the names of the fields changed. */
  fields?: string[];
  /** Create: how many Cubes. */
  cubes?: number;
};

// ---------- owner routes (section 7) ----------

/** GET /api/where-we-play/admin/drafts, behind Access. Clean-up runs first. */
export type OwnerList = {
  /** Plain sentences the owner can act on. */
  checks: {
    /** True when this piece of setup is right. */
    ok: boolean;
    /** One sentence naming the piece and its state. */
    says: string;
  }[];
  /** Newest 50 by id. */
  drafts: {
    /** Draft id, for delete. */
    id: string;
    /** Public slug. */
    slug: string;
    /** Title. */
    title: string;
    /** live, closed or frozen. */
    status: DraftStatus;
    /** Which creation rule let it in. */
    createdHow: 'key' | 'open';
    /** A rehearsal. */
    practice: boolean;
    /** Players in the draft. */
    players: number;
    /** UTC ISO. */
    createdAt: string;
    /** UTC ISO. */
    closesAt: string;
    /** UTC ISO once closed, else null. */
    closedAt: string | null;
  }[];
  /** Newest 20. */
  errors: {
    /** Error row id. */
    id: string;
    /** For example "POST /api/drafts/:slug". */
    route: string;
    /** A short code, for example thrown. */
    code: string;
    /** The error message, cut to 300 characters, secrets masked. */
    detail: string;
    /** The draft it happened in, or null. */
    draftId: string | null;
    /** When it happened, UTC ISO. */
    at: string;
  }[];
  /** What this clean-up run did, or why it failed. */
  cleanup:
    | {
        /** Live drafts past their close, now closed. */
        closed: number;
        /** Closed drafts past the fix window, now frozen. */
        frozen: number;
        /** Drafts past the fix window deleted instead: never fired, or practice. */
        deleted: number;
      }
    | {
        /** Why clean-up failed. */
        failed: string;
      };
};

/** DELETE /api/where-we-play/admin/drafts/:id: the draft and everything in it are gone. */
export type OwnerDeleteAnswer = {
  /** The id of the deleted draft. */
  deleted: string;
};

// ---------- error codes (section 7) ----------

/** The codes a drafts route answers with, besides engine codes, which come with `from`. */
export type DraftErrorCode = keyof typeof DRAFT_MESSAGES;

/**
 * One message per code, for pages to show, in the pages' words: pod, ranking, seat plan, clock. Engine refusals use the
 * engine's own messages, found by `from`.
 */
export const DRAFT_MESSAGES = {
  /** A body, header, id, token or shape that cannot be used. */
  bad: 'That request did not make sense.',
  /** A write from another site, or from another subdomain. */
  'cross-site': 'Requests from other sites are not allowed.',
  /** A rate limit, or the join flood. */
  slow: 'Too many tries. Wait a little and try again.',
  /** A player write lost to other writes twice; the page sends it again with the same action id. */
  busy: 'The draft is busy. Your change will be sent again.',
  /** A server or database error. */
  unavailable: 'Drafts are not working right now. Try again soon.',
  /** A binding, the tables, the environment marker or a needed secret is missing. */
  'not-set-up': 'Drafts are not set up on this site yet.',
  /** The environment marker does not match the address the request came in on. */
  preview: 'This preview address cannot use drafts.',
  /** No such draft, or an id that is not this draft's. */
  gone: 'That draft is not here.',
  /** The draft is closed, and this action is not a fix the fix window still allows. */
  closed: 'This draft is closed.',
  /** A host acted on an old view, or a fresh host action lost to other writes twice. */
  stale: 'Someone changed the draft first. Here is the latest.',
  /** A write failed on a constraint that nothing else explains. */
  conflict: 'That clashed with another change. Here is the latest.',
  /** This action id already landed with another body. */
  'id-reused': 'That action id was already used for something else.',
  /** A typed code or a door key that matches no live draft. */
  door: 'That door code did not match a draft.',
  /** Too many wrong typed codes from everyone this hour; door keys still work. */
  'door-paused': 'Typed codes are paused for a while. Scan the QR code or ask the host.',
  /** A host shut the door: no joins or re-attaches through it. */
  'door-shut': 'The host has shut the door for now. Ask the host to add you.',
  /** This browser has no live hold in this draft. */
  'not-joined': 'This browser is not in this draft. Join first.',
  /** The host link is not a live link of this draft. */
  host: 'That host link does not work any more.',
  /** Only the main host's link may revoke, close or delete. */
  'host-role': 'Only the main host can do that.',
  /** A host tried to revoke the link it is using. */
  'own-link': 'You cannot revoke the link you are using.',
  /** 6 live co-host links, or 20 links ever. */
  links: 'This draft has all the host links it can hold.',
  /** A handle that breaks the handle rules. */
  name: "Pick a name of 2 to 24 characters. Use letters, numbers, spaces, and . _ ' - only, and start with a letter or number.",
  /** The handle is taken in this draft; the answer carries that player's id. */
  'name-taken': 'Someone in this draft already has that name.',
  /** The draft has all the players its creation mode allows. */
  full: 'This draft is full.',
  /** This browser already holds another player in this draft. */
  'other-player': 'This browser already holds another player here.',
  /** The player already has 4 live holds. */
  'too-many-devices': 'That player is open on 4 devices already. Ask the host.',
  /** A host locked the player against re-attaching. */
  'player-locked': 'The host has locked that player. Ask the host.',
  /** A contested hold tried something that needs a clean hold. */
  'ask-host': 'Ask the host to confirm this device first.',
  /** The player has a seat, so cannot leave, be removed, or be added late. */
  seated: 'That player already has a seat.',
  /** A wrong host key. */
  'host-key': 'That host key is not right.',
  /** The human check failed. */
  verify: 'The human check did not pass. Try again.',
  /** Creation mode is closed. */
  'creation-closed': 'New drafts are turned off for now.',
  /** Not 1 to 12 Cubes at create, or no room for another. */
  cubes: 'Bring 1 to 12 Cubes.',
  /** A Library id that is not an approved Cube. */
  cube: 'That Cube is not in the Cube Library.',
  /** A Cube name that is empty, too long, or folds to another Cube's name. */
  'cube-name': 'Give each Cube its own name of up to 60 characters.',
  /** That Library Cube is already in this draft. */
  'cube-twice': 'That Cube is already in this draft.',
  /** The Cube is at a pod, in an override, or in the proposal's seating. */
  'in-use': 'That Cube is at a pod, in a host setting, or in the seat plan.',
  /** A title that is not one line of up to 80 characters. */
  title: 'Keep the title to one line of up to 80 characters.',
  /** A label that is not one line of up to 40 characters. */
  label: 'Keep the label to one line of up to 40 characters.',
  /** A round length outside 10 to 120 minutes. */
  minutes: 'Rounds can be 10 to 120 minutes long.',
  /** A close that is not later than the current or default one, or past 72 hours after the draft began. */
  closes: 'The draft can stay open later than now, up to 72 hours after it began.',
  /** More than 2 avoid marks on one ballot. */
  'avoid-limit': 'Mark at most 2 Cubes to avoid.',
  /** A ballot after its flight fired, or a delete after any flight fired. */
  fired: 'Seats have already gone out.',
  /** The player is not entered in this flight. */
  'not-entered': 'That player is not in the seating yet.',
  /** The flight is not staged. */
  'not-staged': 'Plan the seats first.',
  /** The input changed since staging, and fire came without force. */
  'stale-proposal': 'Players or rankings changed since the seat plan was made. Plan the seats again, or start anyway.',
  /** The seating has problems that stop it from firing; the answer lists them. */
  blocked: 'The seat plan has problems. Fix them first.',
  /** The proposal was staged by another engine version. */
  restage: 'That seat plan came from an older version. Plan the seats again.',
  /** A pod of this flight has paired a round, or the pod has a round or a drop. */
  started: 'A round has already started.',
  /** A new seat order that does not list every player of the pod once. */
  order: 'List every player in the pod once.',
  /** The timer changed first, or the op does not fit its round or state. */
  timer: 'The clock changed first. Here is the latest.',
} as const satisfies Record<string, string>;

/** The HTTP status of each code, from the table in section 7. Engine refusals are always 409. */
export const DRAFT_ERROR_STATUS = {
  bad: 400,
  'cross-site': 403,
  slow: 429,
  busy: 503,
  unavailable: 503,
  'not-set-up': 503,
  preview: 503,
  gone: 404,
  closed: 409,
  stale: 409,
  conflict: 409,
  'id-reused': 409,
  door: 404,
  'door-paused': 429,
  'door-shut': 409,
  'not-joined': 401,
  host: 401,
  'host-role': 403,
  'own-link': 409,
  links: 409,
  name: 400,
  'name-taken': 409,
  full: 409,
  'other-player': 409,
  'too-many-devices': 409,
  'player-locked': 409,
  'ask-host': 409,
  seated: 409,
  'host-key': 403,
  verify: 403,
  'creation-closed': 403,
  cubes: 400,
  cube: 400,
  'cube-name': 400,
  'cube-twice': 409,
  'in-use': 409,
  title: 400,
  label: 400,
  minutes: 400,
  closes: 400,
  'avoid-limit': 400,
  fired: 409,
  'not-entered': 409,
  'not-staged': 409,
  'stale-proposal': 409,
  blocked: 409,
  restage: 409,
  started: 409,
  order: 400,
  timer: 409,
} as const satisfies Record<DraftErrorCode, 400 | 401 | 403 | 404 | 409 | 429 | 503>;
