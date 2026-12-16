// The Cube drafts engine: every shared type and the signature of every exported function.
// This file is the contract between the engine modules in src/lib/drafts/ and the server,
// so it holds no logic and no values. Spec: docs/drafts/SPEC.md (engine detail in ENGINE.md).
// Nothing here is secret.
//
// Rules for the modules that fill these types:
// - Pure: no I/O, no clock, no Math.random, no node: modules. Same input, same output.
// - Never throw for anything a person causes. Refusals come back as `{ error: code }`.
// - Never change an input. Outputs are plain JSON-friendly objects and arrays.
// - Every sort ends on a total tie-break (an id last). Every loop has a hard bound.
// - Error and message codes live here as unions. Each module's messages object is written
//   `as const satisfies Record<Code, string>` so the two can never drift apart.

// ---------- ids and seeds ----------

/** A whole number from 0 to 4294967295, stored with the flight or pod it shaped. */
export type Seed = number;
/** A player's id. Opaque text; compared with < and >, never parsed. */
export type PlayerId = string;
/** A Cube's id. Opaque text; compared with < and >, never parsed. */
export type CubeId = string;

// ---------- staging input (stage.ts, fix.ts) ----------

/** A Cube on offer tonight. The name is for words only and never decides anything. */
export type CubeOffer = { id: CubeId; name: string };

/** A ballot: Cubes in order of preference (any length, may be empty) and Cubes to avoid. */
export type Ballot = { ranking: CubeId[]; avoid: CubeId[] };

/** One player in a flight. ballot is null when they sent none. priority is the carry from earlier flights, 0 to 3. */
export type FlightPlayer = { id: PlayerId; name: string; ballot: Ballot | null; priority: number };

/** A host lock: this player sits at this Cube's table. */
export type Lock = { playerId: PlayerId; cubeId: CubeId };

/** Everything stageFlight needs. Optional fields left out or null mean "let the engine decide". */
export type StageInput = {
  seed: Seed;
  /** In the host's offer order. 1 to 12 Cubes. */
  cubes: CubeOffer[];
  /** 2 to 120 players, any order. */
  players: FlightPlayer[];
  /** Host override: this many tables. */
  podCount?: number | null;
  /** Host override: exactly these Cubes run, one per table, in this table order. */
  lineup?: CubeId[] | null;
  locks?: Lock[];
  /** The featured player gets table 1, seat 1, at this Cube. */
  featured?: Lock | null;
};

/** Why stageFlight or a fix tool refused the input. Messages: STAGE_MESSAGES in night.ts. */
export type StageErrorCode =
  | 'bad-seed'
  | 'no-cubes'
  | 'too-many-cubes'
  | 'duplicate-cube'
  | 'too-few-players'
  | 'too-many-players'
  | 'duplicate-player'
  | 'unknown-player'
  | 'unknown-cube'
  | 'lock-conflict'
  | 'empty-lineup'
  | 'bad-pod-count'
  | 'too-few-cubes'
  | 'pods-lineup-mismatch'
  | 'lock-outside-lineup'
  | 'locks-need-pods'
  | 'pods-too-small'
  | 'locks-overfill';
export type StageError = { error: StageErrorCode };

// ---------- the night: input read and cleaned (night.ts) ----------

/** How the number of tables was chosen. */
export type PlanRule = 'one-table' | 'aim-eight' | 'cubes-on-offer' | 'host-count' | 'host-lineup';

/** A player after cleaning. Internal to the engine; never stored. */
export type NightPlayer = {
  id: PlayerId;
  name: string;
  /** False when the ballot was null. */
  hasBallot: boolean;
  /** Cubes on offer, first mention kept, Cubes in avoid removed. */
  ranking: CubeId[];
  /** Avoid marks on Cubes on offer, first mention kept. Empty when the marks covered every Cube on offer. */
  avoid: CubeId[];
  /** True when the marks covered every Cube on offer, so the ballot is read as if it had none. */
  setAside: boolean;
  /** Whole number 0 to 3. */
  priority: number;
  /** drawNumber(seed, 'draw', id). */
  draw: number;
  /** The Cube this player is locked to (featured included), or null. */
  lock: CubeId | null;
};

/** The staging input, checked and cleaned. Internal to the engine. */
export type Night = {
  seed: Seed;
  /** Cube ids in offer order. Bit i of a lineup mask is `cubes[i]`. */
  cubes: CubeId[];
  cubeNames: ReadonlyMap<CubeId, string>;
  playerNames: ReadonlyMap<PlayerId, string>;
  /** Sorted by id. */
  players: NightPlayer[];
  /** Number of players. */
  n: number;
  featured: Lock | null;
  /** The featured Cube first, then the other lock Cubes in offer order. */
  presets: CubeId[];
  hostLineup: CubeId[] | null;
  /** Number of tables. */
  k: number;
  rule: PlanRule;
  /** Size bounds for every table (see sizeBounds). */
  lo: number;
  hi: number;
  /** Planned sizes, largest first (see planSizes). */
  planned: number[];
  /** Notes found while reading: plan notes and avoid-mark flags. */
  notes: StageNote[];
};

// ---------- plan (plan.ts) ----------

/** Smallest and largest size a table may take. One table: both are the player count. */
export type SizeBounds = { lo: number; hi: number };

/** The table plan as staged. */
export type PodPlan = {
  /** Number of tables. */
  tables: number;
  rule: PlanRule;
  /** Planned sizes per table, in table order, before any move for avoids or locks. */
  planned: number[];
  /** Final sizes per table, in table order. */
  sizes: number[];
  lo: number;
  hi: number;
};

// ---------- avoid marks (avoids.ts) ----------

/** Counts that answer "how few avoided seats can a lineup allow". Internal. */
export type AvoidTable = {
  /** Cubes on offer. */
  cubeCount: number;
  /** Players. */
  players: number;
  /** within[S]: players whose usable set of Cubes lies inside the set S (a bit mask). Length 2^cubeCount. */
  within: Int32Array;
  /** Locked players per Cube, in offer order. */
  locksAt: number[];
  /** Locked players whose lock Cube is one they avoid. They are always on an avoided seat. */
  dirtyLocks: number;
};

/** One lineup (a bit mask over the offer order) and the fewest avoided seats it allows. */
export type LineupDeficit = { mask: number; fewest: number };

// ---------- the Cube count (count.ts) ----------

/** Votes for one Cube at one stage, in micro-votes (1 vote = COUNT_UNIT). */
export type CubeVotes = { cubeId: CubeId; votes: number };

/** How a tie between Cubes on equal votes was settled. */
export type CountTie = { cubes: CubeId[]; by: 'earlier-count' | 'avoids' | 'draw' };

/** What one stage of the count did. */
export type CountAction =
  | { kind: 'preset'; cubes: CubeId[] }
  | { kind: 'elect'; cube: CubeId }
  | { kind: 'surplus'; cube: CubeId; surplus: number; total: number }
  | {
      kind: 'exclude';
      cube: CubeId;
      /** 'avoids': only in a count with a family (the fewer-avoids alternative): no allowed lineup can hold it. */
      why: 'fewest-votes' | 'avoids';
      tie: CountTie | null;
      /** Weaker Cubes skipped because every allowed lineup needs them, weakest first. */
      kept: CubeId[];
    }
  | { kind: 'fill'; cubes: CubeId[] };

/** One stage: totals as the stage began, votes lost so far, and the action taken. */
export type CountStage = { totals: CubeVotes[]; exhausted: number; action: CountAction };

/** The whole count. Host only. */
export type CubeCount = {
  seats: number;
  /** Hare quota in micro-votes: floor(valid * COUNT_UNIT / seats), at least 1. */
  quota: number;
  /** Ballots that rank at least one Cube on offer. */
  valid: number;
  /** In election order: presets, then each elect stage, then the fill. */
  elected: CubeId[];
  /** In the order they went out. */
  excluded: CubeId[];
  /** Strongest first: Cubes still in the race when the tables filled, then excluded ones, last out first. */
  runnersUp: CubeId[];
  stages: CountStage[];
};

/** Input to countCubes. `draws` and `marks` line up with `cubes`. */
export type CountArgs = {
  cubes: CubeId[];
  /** One cleaned ranking per player; empty rankings are left out of the count. */
  rankings: CubeId[][];
  seats: number;
  presets: CubeId[];
  /**
   * Allowed lineups as bit masks over `cubes`, or null for any lineup. stageFlight picks the lineup with
   * null, at every table count; it passes a family (the lineups with the fewest avoided seats) only to
   * find the fewer-avoids alternative.
   */
  family: number[] | null;
  /** `drawNumber(seed, 'cube', id)` per Cube. */
  draws: number[];
  /** Avoid marks per Cube, from NightPlayer.avoid. */
  marks: number[];
  /**
   * Optional, for stage.ts's draw check (ENGINE.md section 5, count notes). At the stage with this index
   * in `stages`, when only the draw sets `cube` apart from the Cube the stage picks (level with it on
   * votes at every stage so far, this one included, and on avoid marks): an exclusion on fewest votes
   * puts `cube` out in its place when it is in the pool, with the same tie note; an election elects
   * `cube` in its place when it is hopeful; and a surplus moves the surplus of `cube` in its place when
   * it is elected and its surplus has not moved. At an election or a surplus `cube` then takes the draw
   * place just ahead of the Cube the stage picked, for the rest of the count: it beats that Cube and
   * every Cube that one beat on the draw, and every other pair keeps its draw order. Later draws still go
   * by the draw. Ignored at a stage of any other kind, when `cube` is not such a Cube, with a family, and
   * when left out or null.
   */
  flip?: { stage: number; cube: CubeId } | null;
};

// ---------- seating (seat.ts) ----------

/** A player as the seating step sees them. Tables are indexes into the lineup. Internal. */
export type SeatPlayer = {
  id: PlayerId;
  /** Running Cubes the player ranked, as table indexes, best first. */
  ranking: number[];
  /** Ballot rank (1-based) of each entry in ranking. */
  ranks: number[];
  /** Tables the player avoids. */
  avoid: number[];
  priority: number;
  draw: number;
  /** Lock table index, or -1. */
  lock: number;
};

/** A ranked table a player did not get during the passes. */
export type SeatMiss = {
  table: number;
  rank: number;
  /** 'full': no open seat. 'held': open seats were needed by players with nowhere else to go. */
  why: 'full' | 'held';
  /** Unseated players who claimed this table in this pass. */
  claimants: number;
  /** Open seats at this table when the pass began. */
  open: number;
  /**
   * For 'full': locked players hold every seat there, taken in an earlier pass, by players with more
   * priority, or by the draw.
   */
  lostTo: 'locks' | 'earlier-pass' | 'priority' | 'draw' | null;
};

/** Where the seating step put one player. */
export type Placement = { table: number; how: 'lock' | 'pass' | 'leftover'; pass: number; swapped: boolean; misses: SeatMiss[] };

/** Result of seatPlayers, one placement per input player in input order. */
export type SeatRun = {
  placements: Placement[];
  /** Indexes of players the shadow seating could not keep off every avoided table. */
  relaxed: number[];
  swaps: number;
};

// ---------- staging result (stage.ts) ----------

/** Why a player did not get a Cube they ranked higher than the one they got. */
export type Miss = {
  cubeId: CubeId;
  /** Ballot rank of that Cube. */
  rank: number;
  why: 'not-running' | 'full' | 'held';
  /**
   * For 'not-running', what set the Cube apart from a running Cube it tied with (ENGINE.md section 10):
   * the draw, avoid marks, or the votes (also when no running Cube tied with it); or the host's choice.
   */
  by: 'votes' | 'draw' | 'avoids' | 'host' | null;
  /** For 'full': as SeatMiss.lostTo ('locks' when locked players hold every seat at that Cube). */
  lostTo: 'locks' | 'earlier-pass' | 'priority' | 'draw' | null;
  /** For 'full': claimants and open seats in that pass. Null for 'held' and 'not-running'. */
  wanted: number | null;
  open: number | null;
};

/** The headline reason for a seat. */
export type ReasonCode =
  | 'featured'
  | 'locked'
  | 'first-choice'
  | 'later-choice'
  | 'unranked'
  | 'no-ranking'
  | 'no-ballot'
  | 'forced-avoid'
  | 'avoids-all-running'
  | 'host-moved'
  | 'host-seated'
  /** From checkStaging: on a Cube they marked, but the input or the tables' Cubes changed since the staging. */
  | 'avoided-after-change';

/** A seat's reason as data. words.ts turns it into sentences. */
export type SeatReason = {
  code: ReasonCode;
  /** Ballot rank of the Cube they sit at; 0 when not ranked. */
  rank: number;
  /** How many Cubes on offer the player ranked, after cleaning. */
  ranked: number;
  /**
   * Ranked Cubes above the one they got, best first. Empty for featured, locked, host codes,
   * avoided-after-change, and any reason checkStaging had to recompute.
   */
  misses: Miss[];
  /** For 'forced-avoid': place in the protection line, from 1. Otherwise null. */
  line: number | null;
};

/** One seated player. These fields are what the server stores per seat. */
export type SeatRow = {
  playerId: PlayerId;
  /** Table number from 1. */
  table: number;
  /** Seat number from 1: the pick order of the draft. */
  seat: number;
  cubeId: CubeId;
  /** Ballot rank of this Cube; 0 when not ranked. */
  rank: number;
  /** True when this Cube is one the player marked to avoid. Set-aside marks do not count. */
  avoided: boolean;
  /** The player's priority for the next flight if this seating fires. */
  carry: number;
  reason: SeatReason;
};

/** One table: its Cube and its players in seat order. */
export type SeatedTable = { table: number; cubeId: CubeId; seats: PlayerId[] };

/** A seating as staged or as the host edited it. */
export type Seating = { tables: SeatedTable[]; unseated: PlayerId[] };

/** Headline numbers for a seating. Every player counts in exactly one of the rank groups. */
export type StagingTotals = {
  players: number;
  tables: number;
  first: number;
  second: number;
  /** Third choice or lower. */
  third: number;
  /** Ranked something, sits at a Cube they did not rank. */
  unranked: number;
  /** Sent a ballot that ranks nothing. */
  noRanking: number;
  /** Sent no ballot. */
  noBallot: number;
  /** Seats on a Cube the player marked to avoid. */
  avoided: number;
  /**
   * The fewest avoided seats these Cubes allow. From stageFlight: for this lineup with sizes free inside the
   * bounds, so it always equals avoided. From checkStaging: for these Cubes at the sizes as they
   * stand, keeping only the locks the seating keeps (a locked player at another Cube counts as
   * unlocked), so it is never above avoided; null when the seating has a block or an unseated player.
   */
  fewestAvoided: number | null;
};

/** What a lineup would give, from staging it with the host lineup set. */
export type Price = { first: number; avoided: number; unranked: number };

/** Another lineup the host can switch to in one action. Host only. */
export type Alternative = {
  /**
   * fewer-avoids: the lineup with the fewest avoided seats, when the vote's lineup has more (one table
   * included); its price shows that fewest number. runner-up: when some Cubes sit out, swap the last
   * elected Cube that is not a preset for runnersUp[0], the strongest Cube left out, at the same table;
   * none when every elected Cube is a preset (ENGINE.md section 10).
   */
  kind: 'fewer-avoids' | 'runner-up';
  /** In table order, as the host would set it. */
  lineup: CubeId[];
  /** The Cubes it drops, in the staging's table order. */
  out: CubeId[];
  /** The Cubes it adds, in its lineup order. */
  in: CubeId[];
  price: Price;
};

/** Votes for one Cube, from cubeVotes(night). The one shape for vote totals, engine and server. */
export type CubeVote = {
  cubeId: CubeId;
  /** byRank[r]: cleaned rankings that put this Cube at rank r + 1. Length C (Cubes on offer), zeros included. */
  byRank: number[];
  /** Avoid marks on this Cube. Set-aside marks do not count. */
  avoids: number;
};

/** Per-Cube numbers for the host: the votes plus what the staging did. Host only. */
export type CubeTally = CubeVote & {
  runs: boolean;
  /** Featured, locked, or in the host lineup. */
  preset: boolean;
  seated: number;
  seatedFirst: number;
};

/** Notes for the host's staging screen. */
export type StageNoteCode =
  | 'small-pod'
  | 'pod-large'
  | 'too-few-cubes'
  | 'count-edge'
  | 'avoids-everything'
  | 'avoids-all-but-one'
  | 'no-ballots'
  | 'lineup-by-draw'
  | 'presets-took-lineup'
  | 'sizes-moved-for-avoids'
  | 'sizes-moved-for-locks'
  | 'forced-avoid'
  | 'lock-on-avoided'
  | 'fewer-avoids-lineup';

/**
 * One note. In Stage 1 every note is for hosts only. hostOnly: false marks a note a later stage may
 * show players; hostOnly: true notes never reach players (they name avoid marks or other players).
 */
export type StageNote = { code: StageNoteCode; hostOnly: boolean; players: PlayerId[]; cubes: CubeId[]; counts: number[] };

/** Everything stageFlight returns. */
export type StageResult = {
  seating: Seating;
  plan: PodPlan;
  /** Null when the host set the lineup. */
  count: CubeCount | null;
  /** How the Cubes that run were chosen, for the words (ENGINE.md section 10). */
  lineupBy: LineupBy;
  /** inputKey(night) of the cleaned night this staging read (night.ts, ENGINE.md section 10); checkStaging compares it. */
  inputKey: number;
  /** One per player, in table then seat order. */
  rows: SeatRow[];
  totals: StagingTotals;
  alternatives: Alternative[];
  /** One per Cube on offer, in offer order. Host only. */
  tallies: CubeTally[];
  notes: StageNote[];
};

// ---------- check and fix tools (fix.ts) ----------

/** Problems that stop a seating from firing. */
export type SeatingBlockCode = 'bad-table' | 'unknown-cube' | 'cube-twice' | 'table-too-small' | 'unknown-player' | 'seated-twice';
/** Problems the host should see but may accept. */
export type SeatingWarningCode = 'unseated' | 'table-small' | 'table-large' | 'lock-broken' | 'featured-moved' | 'more-avoided';
export type SeatingProblem<Code> = { code: Code; players: PlayerId[]; tables: number[] };

/** checkStaging's answer. Rows carry the fields to store when the seating fires. */
export type StagingCheck = {
  blocks: SeatingProblem<SeatingBlockCode>[];
  warnings: SeatingProblem<SeatingWarningCode>[];
  rows: SeatRow[];
  totals: StagingTotals;
  /** The staging's lineupBy while the tables hold the staging's Cubes; 'host' when they do not, or with no staging. */
  lineupBy: LineupBy;
};

export type MoveBlockCode = 'unknown-player' | 'unknown-table' | 'same-table';
export type MoveWarningCode = 'avoided' | 'locked' | 'featured' | 'table-large' | 'table-small' | 'more-avoided';
/** Every code the check tools return. Messages: CHECK_MESSAGES in fix.ts. */
export type CheckCode = SeatingBlockCode | SeatingWarningCode | MoveBlockCode | MoveWarningCode;

/** What moving one player to one table would do. ok is false only when a block applies. */
export type MoveCheck = {
  ok: boolean;
  blocks: MoveBlockCode[];
  warnings: MoveWarningCode[];
  /** Rank where the player sits now; 0 when unranked there, unseated, unknown, or the move is blocked. */
  rankNow: number;
  rankAfter: number;
  avoidedAfter: boolean;
  carryAfter: number;
  /** Table sizes after the move, in table order. */
  sizesAfter: number[];
  /** Null when blocked. */
  totalsAfter: StagingTotals | null;
};

/** One table a player could move to, best for them first. */
export type MoveOption = { table: number; cubeId: CubeId; rank: number; avoided: boolean; warnings: MoveWarningCode[] };

/** One trade of seats between two players at different tables. Gains are in seat cost (rank) steps. */
export type SwapOption = { with: PlayerId; table: number; myRankThere: number; theirRankHere: number; myGain: number; theirGain: number };

/** One player who could join a table. from is null for an unseated player (walk-ups included). */
export type AddOption = { player: PlayerId; from: number | null; rankHere: number; costNow: number; leavesSmall: boolean; makesBig: boolean };

/** One player whose table or Cube differs between two seatings. null: not at a table. */
export type SeatChange = { playerId: PlayerId; from: { table: number; cubeId: CubeId } | null; to: { table: number; cubeId: CubeId } | null };

/** One host edit on a seating. */
export type SeatingEdit =
  | { kind: 'add-player'; playerId: PlayerId }
  | { kind: 'remove-player'; playerId: PlayerId }
  | { kind: 'seat'; playerId: PlayerId; table: number }
  | { kind: 'unseat'; playerId: PlayerId }
  | { kind: 'swap'; a: PlayerId; b: PlayerId }
  | { kind: 'set-cube'; table: number; cubeId: CubeId }
  | { kind: 'add-table'; cubeId: CubeId }
  | { kind: 'remove-table'; table: number }
  | { kind: 'swap-tables'; a: number; b: number };

/** Why editSeating refused. Messages: EDIT_MESSAGES in fix.ts. */
export type EditErrorCode = 'unknown-player' | 'already-in' | 'unknown-table' | 'same-table' | 'same-player' | 'unknown-cube' | 'cube-in-use';
export type EditError = { error: EditErrorCode };

// ---------- words (words.ts) ----------

/** Display names. A missing name falls back to the id. */
export type Names = { cubes: ReadonlyMap<CubeId, string>; players: ReadonlyMap<PlayerId, string> };

/**
 * How the Cubes that run were chosen (ENGINE.md section 10). 'host': the host set the lineup, or the
 * presets filled every table; 'no-ballots': no ballot ranked a Cube on offer; 'tie': one table, and the
 * count's last exclusion has a tie note holding the running Cube, settled by the draw or by fewer avoid
 * marks; 'vote': otherwise.
 */
export type LineupBy = 'vote' | 'tie' | 'host' | 'no-ballots';

/**
 * Facts words.ts needs beyond the row: tables running, players seated, and how the Cubes that run were
 * chosen (from the staging, the check, or the stored flight). Only the one-table sentence for a player
 * at a Cube they marked reads lineupBy.
 */
export type ReasonFacts = { tables: number; players: number; lineupBy: LineupBy };

/** The same reason told to the player (second person) and to the host (third person, may name avoid marks). */
export type ReasonText = { player: string; host: string };

// ---------- pods: state (pod.ts) ----------

/** One player in a pod. */
export type PodPlayer = {
  id: PlayerId;
  /**
   * Seat at the table from 1, unique in the pod. A dropped player keeps theirs; a player taken out by
   * remove before round 1 frees theirs, and add-late may give it to a late player (ENGINE.md section 16).
   */
  seat: number;
  /** Rounds this player was not paired in that count as 0-2 losses: a late arrival, or a gap after reinstate. */
  missed: number[];
  /** Null while in the pod. Otherwise the last round that counts for them; 0 means before round 1. */
  droppedAfter: number | null;
};

/** Games won by side a, by side b, and drawn. */
export type Games = { a: number; b: number; drawn: number };

/** A match result seen from side a. 'neither' is a double loss. games is null for a bare result. */
export type MatchResult = {
  winner: 'a' | 'b' | 'draw' | 'neither';
  games: Games | null;
  how?: 'intentional-draw' | 'conceded' | 'dropped';
};

/** One match, or the bye when b is null. */
export type Match = {
  /** Table number in this round from 1; null for the bye. */
  table: number | null;
  a: PlayerId;
  b: PlayerId | null;
  /** Null until reported. A bye holds its 2-0 result from the start. */
  result: MatchResult | null;
  /** 'host', the reporting player's id, or null. Always null on a bye, which nobody reports. */
  reportedBy: string | null;
  /**
   * A later report that disagreed with the first. The host settles it, or the player who stored the
   * result corrects it to one that agrees with this (ENGINE.md section 15). Always null on a bye.
   */
  dispute: { result: MatchResult; by: string } | null;
};

/** Why a player has the bye. */
export type ByeWhy = 'first-round' | 'lowest' | 'moved-up' | 'second-bye' | 'host';

/** Why a pairing looks the way it does, for the host to read out. */
export type PairingNote =
  | { kind: 'rematch'; a: PlayerId; b: PlayerId; times: number }
  | { kind: 'bye'; player: PlayerId; why: ByeWhy }
  | { kind: 'search-cut' };

export type Round = {
  number: number;
  /** Paired matches by table, then the bye. */
  matches: Match[];
  /** True once a result in an earlier round changed after this round was paired. */
  stale: boolean;
  /** Times this round was repaired. Part of the seed label of the next repair. */
  repairs: number;
  notes: PairingNote[];
};

/** A pod: one table drafting one Cube, then playing Swiss rounds. The server stores this whole. */
export type PodState = {
  seed: Seed;
  plannedRounds: number;
  /** In seat order. */
  players: PodPlayer[];
  rounds: Round[];
  finished: boolean;
};

/** Input to createPod. Seats come from the fired seating. */
export type CreatePodInput = { seed: Seed; plannedRounds?: number; players: { id: PlayerId; seat: number }[] };

// ---------- pods: actions (pod.ts) ----------

export type Actor = { role: 'host' } | { role: 'player'; id: PlayerId };

/** A result as one player tells it, their own games first. */
export type ResultInput =
  | { kind: 'games'; won: number; lost: number; drawn?: number }
  | { kind: 'win' }
  | { kind: 'loss' }
  | { kind: 'draw' }
  | { kind: 'intentional-draw' }
  | { kind: 'concede'; won?: 0 | 1 }
  | { kind: 'double-loss' };

export type PodAction =
  | { type: 'start-round'; actor: Actor; round: number }
  | { type: 'report'; actor: Actor; round: number; player: PlayerId; result: ResultInput }
  | { type: 'set-result'; actor: Actor; round: number; player: PlayerId; result: ResultInput | null }
  | { type: 'drop'; actor: Actor; player: PlayerId; won?: 0 | 1 }
  | { type: 'reinstate'; actor: Actor; player: PlayerId }
  | { type: 'add-late'; actor: Actor; player: PlayerId; seat?: number }
  | { type: 'remove'; actor: Actor; player: PlayerId }
  | { type: 'set-rounds'; actor: Actor; rounds: number }
  | { type: 'undo-round'; actor: Actor; round: number }
  | { type: 'repair'; actor: Actor; round: number; reopen?: PlayerId[]; pullIn?: PlayerId[]; pairs?: [PlayerId, PlayerId | null][] }
  | { type: 'finish'; actor: Actor }
  | { type: 'reopen'; actor: Actor };

/** Why applyPodAction or createPod refused. Messages: POD_MESSAGES in pod.ts. */
export type PodErrorCode =
  | 'finished'
  | 'not-finished'
  | 'host-only'
  | 'unknown-player'
  | 'round-open'
  | 'all-rounds-played'
  | 'too-few-players'
  | 'no-such-round'
  | 'not-paired'
  | 'bye'
  | 'bad-score'
  | 'not-your-match'
  | 'round-closed'
  | 'dropped'
  | 'not-dropped'
  | 'duplicate-player'
  | 'seat-taken'
  | 'nothing-to-undo'
  | 'nothing-to-repair'
  | 'match-has-result'
  | 'in-round'
  | 'bad-pairs'
  | 'past-round-clear'
  | 'bad-pod'
  | 'wrong-round'
  | 'open-dispute'
  | 'round-complete'
  | 'late-bye'
  | 'rounds-locked'
  | 'bad-rounds'
  | 'rounds-started'
  | 'pod-full';
export type PodError = { error: PodErrorCode };

/** Side effects worth telling someone about. */
export type PodNotice =
  | { kind: 'same-report' }
  | { kind: 'dispute'; round: number; table: number | null }
  | { kind: 'stale'; rounds: number[] }
  | { kind: 'conceded'; round: number; winner: PlayerId }
  | { kind: 'reopened'; round: number; table: number | null }
  | { kind: 'late'; missed: number[] };

export type PodOutcome = { state: PodState; notices: PodNotice[] } | PodError;

// ---------- pairing (pairing.ts) ----------

/** What the Swiss pairing needs for one round. Arrays line up with ids. */
export type PairingInput = {
  /** Players to pair, best-ranked first. */
  ids: PlayerId[];
  /** Match points so far. */
  points: number[];
  /** Byes already had in this pod. */
  byes: number[];
  /** True for a late player pulled into a round that had no bye: they never take a new bye. */
  noBye: boolean[];
  /** met[i * n + j]: times players i and j have played each other in this pod. */
  met: number[];
};

/** A pairing by index into PairingInput.ids. */
export type Pairing = {
  /** Better-ranked player first in each pair; pairs best-ranked first. */
  pairs: [number, number][];
  /** Index of the bye, or null for an even count. */
  bye: number | null;
  /** False only when a large pod's search ran out of work before it proved the best. */
  exact: boolean;
};

// ---------- standings (standings.ts) ----------

/** One counted round of one player's record. */
export type Entry = {
  /** The opponent, or null for a bye or a missed round. */
  opp: PlayerId | null;
  points: number;
  won: number;
  lost: number;
  drawn: number;
  kind: 'match' | 'bye' | 'missed';
};

/** One line of standings. */
export type StandingRow = {
  player: PlayerId;
  /** Shared by players level on points, OMW, GWP and OGW. */
  place: number;
  points: number;
  /** Match record. A bye is a win; a missed round is a loss. */
  wins: number;
  losses: number;
  draws: number;
  byes: number;
  missed: number;
  games: { won: number; lost: number; drawn: number };
  /** Rounded half up to 4 places for display. Sorting uses the exact values. */
  mwp: number;
  omw: number;
  gwp: number;
  ogw: number;
  /** Exact values as "numerator/denominator" in lowest terms. */
  exact: { mwp: string; omw: string; gwp: string; ogw: string };
  dropped: boolean;
};

/** Pod standings. Players who dropped before playing anything are listed apart. */
export type PodStandings = { rows: StandingRow[]; didNotPlay: PlayerId[] };

// ---------- seeded random for tests (random.ts) ----------

export type SeededRandom = {
  /** A number from 0 up to but not including 1. */
  next: () => number;
  /** A whole number from lo to hi, both included. */
  int: (lo: number, hi: number) => number;
  pick: <T>(list: readonly T[]) => T;
};

// ---------- function signatures, one per export (module in brackets) ----------

/** [random.ts] FNV-1a over UTF-16 code units, then the murmur3 final mix. Unsigned 32-bit. */
export type Hash32Fn = (text: string) => number;
/** [random.ts] hash32(`${seed}|${use}|${id}`). */
export type DrawNumberFn = (seed: Seed, use: string, id: string) => number;
/** [random.ts] ids sorted by drawNumber(seed, label, id), then by id. A new copy. */
export type SeededOrderFn = (seed: Seed, label: string, ids: readonly string[]) => string[];
/** [random.ts] hash32(`${flightSeed}|pod|${table}`). */
export type PodSeedFn = (flightSeed: Seed, table: number) => Seed;
/** [random.ts] mulberry32. Tests only. */
export type SeededFn = (seed: number) => SeededRandom;

/** [plan.ts] Default table count before the Cube limit. */
export type DefaultPodCountFn = (players: number) => number;
/** [plan.ts] Planned sizes, largest first. */
export type PlanSizesFn = (players: number, tables: number) => number[];
/** [plan.ts] Size bounds. */
export type SizeBoundsFn = (players: number, tables: number) => SizeBounds;

/** [night.ts] Check and clean the staging input. */
export type ReadNightFn = (input: StageInput) => Night | StageError;
/**
 * [night.ts] A player's priority for the next flight if they sit at cubeId, with running the Cubes at
 * the tables. First match wins: +1 (at most 3) on a Cube they marked; unchanged when none of their
 * ranked Cubes runs; 0 at the best-ranked Cube of theirs that runs; else +1 (at most 3).
 */
export type CarryForFn = (player: NightPlayer, cubeId: CubeId, running: readonly CubeId[]) => number;
/** [night.ts] Votes per Cube on offer, in offer order. Staging tallies and the server's vote totals both use it. */
export type CubeVotesFn = (night: Night) => CubeVote[];
/** [night.ts] Totals for rows; fewestAvoided is left null for the caller to fill. */
export type StagingTotalsFn = (night: Night, rows: readonly SeatRow[], tables: number) => StagingTotals;
/** [night.ts] hash32 of the input key text of a cleaned night (ENGINE.md section 10). stageFlight stores it; checkStaging compares it. */
export type InputKeyFn = (night: Night) => number;

/** [avoids.ts] Build the avoid table from one usable mask per player. */
export type BuildAvoidTableFn = (cubeCount: number, usable: readonly number[], locksAt: readonly number[], dirtyLocks: number) => AvoidTable;
/** [avoids.ts] The avoid table for a night. */
export type AvoidTableForFn = (night: Night) => AvoidTable;
/** [avoids.ts] Fewest avoided seats for a lineup (Cube indexes per table) with per-table size bounds. Infinity when no sizes fit. */
export type FewestAvoidedFn = (table: AvoidTable, cubes: readonly number[], lo: readonly number[], hi: readonly number[]) => number;
/** [avoids.ts] Per-table bounds for a lineup: lo raised to each table's locked players, hi unchanged. */
export type TableBoundsFn = (table: AvoidTable, cubes: readonly number[], lo: number, hi: number) => { lo: number[]; hi: number[] };
/** [avoids.ts] Every lineup of `tables` Cubes holding the presets, with its fewest avoided seats, by mask ascending. */
export type LineupDeficitsFn = (table: AvoidTable, tables: number, presetMask: number, lo: number, hi: number) => LineupDeficit[];
/** [avoids.ts] Sizes that reach target, as close to planned as the rule allows. order: table indexes, highest demand first. */
export type FitSizesFn = (table: AvoidTable, cubes: readonly number[], planned: readonly number[], order: readonly number[], lo: readonly number[], hi: readonly number[], target: number) => number[];

/** [count.ts] Exact floor(a / b) for whole numbers below 2^53. */
export type FloorDivFn = (a: number, b: number) => number;
/** [count.ts] Which Cubes run. */
export type CountCubesFn = (args: CountArgs) => CubeCount;

/** [seat.ts] Seat players at tables of fixed sizes. protect: player indexes in protection order. */
export type SeatPlayersFn = (players: readonly SeatPlayer[], sizes: readonly number[], protect: readonly number[]) => SeatRun;

/** Options for stageFlight. alternatives: price the other lineups (default true). */
export type StageOptions = { alternatives?: boolean };
/** [stage.ts] Stage one flight. */
export type StageFlightFn = (input: StageInput, options?: StageOptions) => StageResult | StageError;

/** [fix.ts] Check a seating as it stands. staged: the staging it came from, for reasons; null gives 'host-seated' reasons. */
export type CheckStagingFn = (input: StageInput, seating: Seating, staged: StageResult | null) => StagingCheck | StageError;
/** [fix.ts] What moving one player to one table would do. */
export type CheckMoveFn = (input: StageInput, seating: Seating, playerId: PlayerId, toTable: number) => MoveCheck | StageError;
/** [fix.ts] Every other table a player could move to, best for them first. Every table for an unseated player; [] for an unknown one. */
export type MoveOptionsFn = (input: StageInput, seating: Seating, playerId: PlayerId) => MoveOption[] | StageError;
/** [fix.ts] Seat trades for one player, best first. [] for an unknown, unseated or locked player. */
export type PotentialSwapsFn = (input: StageInput, seating: Seating, playerId: PlayerId) => SwapOption[] | StageError;
/** [fix.ts] Players who could join a table, best first. [] for a table that does not exist. */
export type PotentialAddsFn = (input: StageInput, seating: Seating, table: number) => AddOption[] | StageError;
/** [fix.ts] Who sits somewhere else in after than in before, by player id. */
export type DiffSeatingsFn = (before: Seating, after: Seating) => SeatChange[];
/** [fix.ts] Apply one host edit. */
export type EditSeatingFn = (seating: Seating, edit: SeatingEdit, cubesOnOffer: readonly CubeId[]) => Seating | EditError;
/** [fix.ts] The seating less every player it names who is not in the input. Never throws. */
export type SeatingInFlightFn = (input: StageInput, seating: Seating) => Seating;

/** [words.ts] "first", "second", "third", then "4th", "5th" and on. */
export type OrdinalFn = (n: number) => string;
/** [words.ts] Sentences for one seat. */
export type ReasonTextFn = (row: SeatRow, names: Names, facts: ReasonFacts) => ReasonText;
/** [words.ts] The one-line summary of a seating ("11 of 16 players got their first choice..."). */
export type SummaryTextFn = (totals: StagingTotals) => string;
/** [words.ts] One staging note as a sentence for the host. */
export type NoteTextFn = (note: StageNote, names: Names) => string;
/** [words.ts] One pairing note as a sentence. */
export type PairingNoteTextFn = (note: PairingNote, names: Names) => string;

/** [pairing.ts] Round 1: across the table by seat. byeId sits out. */
export type PairAcrossFn = (bySeat: readonly PlayerId[], byeId: PlayerId | null) => [PlayerId, PlayerId][];
/** [pairing.ts] Later rounds and repairs. */
export type PairSwissFn = (input: PairingInput, seed: Seed, label: string) => Pairing;
/** [pairing.ts] Total weighted cost of a pairing, for tests and explanations. */
export type PairingCostFn = (input: PairingInput, pairing: Pairing) => number;
/** [pairing.ts] The large-pod search run on any size, so tests can compare it with the exact solver. */
export type PairBySearchFn = (input: PairingInput, seed: Seed, label: string) => Pairing;

/** [pod.ts] A new pod, seated and waiting for round 1. */
export type CreatePodFn = (input: CreatePodInput) => PodState | PodError;
/** [pod.ts] Rounds a pod plays unless the host sets another number: 1 for 2 players, else 3. */
export type DefaultRoundsFn = (players: number) => number;
/** [pod.ts] A player's report as a result seen from side a. Null when the numbers do not fit. */
export type ReadResultFn = (input: ResultInput, side: 'a' | 'b') => MatchResult | null;
/** [pod.ts] The Swiss input for these players from rounds 1 to upto. */
export type PairingInputFn = (state: PodState, upto: number, pool: readonly PlayerId[], noBye?: ReadonlySet<PlayerId>) => PairingInput;
/** [pod.ts] Apply one action. Never changes its input. */
export type ApplyPodActionFn = (state: PodState, action: PodAction) => PodOutcome;

/** [standings.ts] One side of a match result. A bare outcome counts 2-0, 1-1 or 0-2. */
export type EntryForFn = (result: MatchResult, side: 'a' | 'b', opp: PlayerId) => Entry;
/** [standings.ts] Every counted round of every player in rounds 1 to upto. */
export type PodEntriesFn = (state: PodState, upto?: number) => Map<PlayerId, Entry[]>;
/** [standings.ts] Rank players from their entries. lotSeed settles players level on everything. */
export type RankEntriesFn = (entries: ReadonlyMap<PlayerId, Entry[]>, lotSeed: Seed, dropped: ReadonlySet<PlayerId>) => StandingRow[];
/** [standings.ts] Pod standings after rounds 1 to upto (default: all). */
export type PodStandingsFn = (state: PodState, upto?: number) => PodStandings;
/** [standings.ts] Every counted round of every pod, summed per player. pods in flight order. */
export type EventStandingsFn = (pods: readonly PodState[], eventSeed: Seed) => StandingRow[];
