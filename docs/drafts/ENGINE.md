# Cube drafts engine: build spec (version 1)

The owner asked on 2026-12-09 (stage 1 brief) for a drafts tool for the Cube Commonwealth: a host seats a draft night at tables, each table drafts one Cube, and each table then plays Swiss rounds. Version 1 builds the engine: pure TypeScript in `src/lib/drafts/` that decides tables, Cubes, seats, pairings, results and standings. The server in `docs/drafts/DATA-AND-API.md` calls it; pages come in a later stage. `docs/drafts/SPEC.md` is the one-page overview and lists the owner's answers. This file is the single source of truth for the engine build. The contract in code is `src/lib/drafts/types.ts`; if this file and that one ever disagree, `types.ts` wins.

## 1. Purpose

The engine answers every question the host would otherwise settle by hand:

- **How many tables, and how big.** From the player count, the Cubes on offer and any host override.
- **Which Cubes run.** From the ballots, by a vote count that every ballot takes part in, at every table count. Avoid marks only settle exact ties in it. The host also sees the Cube slate (the Cubes that run; the code still calls it a `lineup`) with the fewest avoided seats, with its price, and can switch to it in one action.
- **Who sits where.** Rank by rank, with avoid marks honored whenever a seating of the Cubes that run can honor them, priority from earlier flights, host locks, and a featured seat.
- **Why.** Every seat comes back with a reason as data. `words.ts` turns reasons into sentences the host can read out and each player can see.
- **Fixes.** Tools that check a hand-edited seating and suggest moves, swaps and adds.
- **Rounds.** A state machine per pod: pairings, results, disputes, drops, late arrivals, repair and undo.
- **Standings.** Per pod and for the whole event, with the usual tiebreakers.

The engine does not store anything, read a clock, talk to the network, check who is allowed to act, or render pages. The server (Pages Functions, DATA-AND-API.md) loads state, calls the engine, stores what comes back, and answers the page. Pages may also call the engine for previews and for words.

Rules every module follows:

- Pure. No I/O, no clock, no `Math.random`, no `node:` imports, no package imports. A module imports only `./types.ts` (with `import type`) and the siblings listed in section 3, spelled with `.ts`.
- Deterministic. Same input, same output, byte for byte. Every random choice comes from a stored seed (section 20).
- Never throws for anything a person can cause. Refusals return `{ error: code }`. Each module that refuses keeps one messages object written `as const satisfies Record<Code, string>`.
- Never changes an input. Copy before sorting.
- Outputs are plain JSON-friendly objects and arrays (`Map` and `Set` only inside, or where a signature says so).
- Every sort ends on a total tie-break, an id last. Text compares with `<` and `>`, never `localeCompare`.
- Every loop has a hard bound (section 21 lists them). A test timeout does not stop a synchronous endless loop.
- Erasable TypeScript only: no enums, no namespaces with code, no parameter properties, no decorators, no angle-bracket casts.

## 2. Words we use

| Word | Meaning |
| --- | --- |
| event | One draft night. It holds one or more flights. |
| flight | One seating of everyone present, then a draft and rounds at every table. |
| table, pod | One group of players drafting one Cube. "Table" while seating, "pod" once rounds start. Numbered from 1. |
| seat | A place at a table. The seat number, from 1, is the pick order of the draft. |
| Cube | A curated set of cards for drafting. Capital C in prose; `cubeId` in code. One Cube runs at one table at most. |
| offer | The Cubes on offer tonight, in the host's order (the offer order). 1 to 12 Cubes. |
| slate (Cube slate) | The Cubes that run, one per table, in table order. Called a slate since 2026-12-21, when the app was named The Ludarium Lineup. The code, the wire fields and the codes still call it a `lineup`. |
| ballot | A ranking (Cubes in order of preference, any length, may be empty) and avoid marks (Cubes the player would rather not draft). Some players send none. |
| rank | A Cube's place in the player's cleaned ranking, from 1 (section 8). "Unranked" means the player did not rank it. |
| avoided seat | A seat at a Cube the player marked to avoid. |
| priority | A whole number 0 to 3 a player brings from earlier flights of the same event. Higher goes first. |
| carry | The priority a seat earns for the next flight (section 9). |
| lock | A host rule that a player sits at a given Cube. |
| featured seat | A lock that also puts the player at table 1, seat 1. |
| staging | The seating the engine proposes. The host may edit it. |
| fire | The host accepts a seating. The server stores it and the draft starts. Firing is a server action. |
| protection line, pass, guard | Seating terms, section 6. |
| round, match, bye | A round pairs every player in a pod into matches. With an odd count one player has the bye: a 2-0 win with no opponent. |
| result | A match outcome: a game score (2-0, 2-1, 1-1-1) or a bare win, loss or draw. |
| drop | A player leaves a pod. Their finished rounds still count. |
| late arrival | A player who joins a pod after round 1 was paired. |
| repair | Re-pairing the open part of the current round. |
| standings | Players in order by match points and tiebreakers (section 17). |
| seed | A whole number from 0 to 4294967295 stored with each flight. Every draw comes from it. |
| host, player | The two kinds of actor. Who is the host is the server's question. |
| door code | How players join a night. A server concept; the engine never sees it. |

Some code names here (`potentialSwaps`, `potentialAdds`, staging, fire) echo words the brief uses. They stay code names. Page labels in a later stage use our own plain words, and no page copies another tool's labels or help text.

## 3. Module map

Every cross-file type lives in `src/lib/drafts/types.ts`, so each module below can be written at the same time as the others. A leaf module's tests (`random`, `plan`, `avoids`, `count`, `seat`, `words`, `pairing`, `standings`) use only that module, `types.ts`, `random.ts` and hand-built inputs, except one `seat` test that stages a night whole through `stage.ts`. Tests for `night`, `stage`, `fix` and `pod` also run the modules they import (the table's last column), and the `stage` and `fix` tests also run `words.ts`, the `fix` tests `stage.ts` as well, so they pass only once those exist.

| File | Owns | Imports |
| --- | --- | --- |
| `types.ts` | Every shared type and one `...Fn` signature type per export. No values. Done. | nothing |
| `random.ts` | Hashing, draw numbers, seeded order, pod seeds, the test generator | nothing |
| `plan.ts` | Table count, planned sizes, size bounds | nothing |
| `night.ts` | Reading and checking staging input, carry, totals, the input key, `STAGE_MESSAGES` | `random.ts`, `plan.ts` |
| `avoids.ts` | Fewest avoided seats, slate families, size fitting | nothing |
| `count.ts` | Which Cubes run | nothing |
| `seat.ts` | Who sits at which table | nothing |
| `stage.ts` | `stageFlight`: the whole staging, reasons, notes, alternatives | `night.ts`, `avoids.ts`, `count.ts`, `seat.ts`, `random.ts` |
| `fix.ts` | Check and fix tools, seating edits, `EDIT_MESSAGES`, `CHECK_MESSAGES` | `night.ts`, `avoids.ts`, `plan.ts` |
| `words.ts` | Sentences from codes | nothing |
| `pairing.ts` | Round 1 pairing, Swiss pairing | `random.ts` |
| `standings.ts` | Entries, tiebreakers, pod and event standings | `random.ts` |
| `pod-read.ts` | `MAX_ROUNDS`, `MAX_POD_PLAYERS`, `POD_MESSAGES`, `readResult`: the small parts the pages that only read a pod import, so their bundles carry no state machine. `pod.ts` exports them again | nothing |
| `pod.ts` | The pod state machine | `pod-read.ts`, `pairing.ts`, `standings.ts`, `random.ts` |

Exports and exact signatures (types from `types.ts`):

```ts
// random.ts
export function hash32(text: string): number;
export function drawNumber(seed: Seed, use: string, id: string): number;
export function seededOrder(seed: Seed, label: string, ids: readonly string[]): string[];
export function podSeed(flightSeed: Seed, table: number): Seed;
export function seeded(seed: number): SeededRandom;

// plan.ts
export const POD_MIN = 6;
export const POD_MAX = 10;
export const POD_AIM = 8;
export function defaultPodCount(players: number): number;
export function planSizes(players: number, tables: number): number[];
export function sizeBounds(players: number, tables: number): SizeBounds;

// night.ts
export const STAGE_LIMITS = { minPlayers: 2, maxPlayers: 120, maxCubes: 12, priorityCap: 3 } as const;
export const STAGE_MESSAGES = { /* section 3, messages */ } as const satisfies Record<StageErrorCode, string>;
export function readNight(input: StageInput): Night | StageError;
export function carryFor(player: NightPlayer, cubeId: CubeId, running: readonly CubeId[]): number;
export function cubeVotes(night: Night): CubeVote[];
export function stagingTotals(night: Night, rows: readonly SeatRow[], tables: number): StagingTotals;
export function inputKey(night: Night): number;

// avoids.ts
export function buildAvoidTable(cubeCount: number, usable: readonly number[], locksAt: readonly number[], dirtyLocks: number): AvoidTable;
export function avoidTableFor(night: Night): AvoidTable;
export function tableBounds(table: AvoidTable, cubes: readonly number[], lo: number, hi: number): { lo: number[]; hi: number[] };
export function fewestAvoided(table: AvoidTable, cubes: readonly number[], lo: readonly number[], hi: readonly number[]): number;
export function lineupDeficits(table: AvoidTable, tables: number, presetMask: number, lo: number, hi: number): LineupDeficit[];
export function fitSizes(table: AvoidTable, cubes: readonly number[], planned: readonly number[], order: readonly number[], lo: readonly number[], hi: readonly number[], target: number): number[];

// count.ts
export const COUNT_UNIT = 1_000_000;
export function floorDiv(a: number, b: number): number;
export function countCubes(args: CountArgs): CubeCount;

// seat.ts
export function seatPlayers(players: readonly SeatPlayer[], sizes: readonly number[], protect: readonly number[]): SeatRun;

// stage.ts
export function stageFlight(input: StageInput, options: StageOptions = {}): StageResult | StageError;

// fix.ts
export const EDIT_MESSAGES = { /* below */ } as const satisfies Record<EditErrorCode, string>;
export const CHECK_MESSAGES = { /* below */ } as const satisfies Record<CheckCode, string>;
export function checkStaging(input: StageInput, seating: Seating, staged: StageResult | null): StagingCheck | StageError;
export function checkMove(input: StageInput, seating: Seating, playerId: PlayerId, toTable: number): MoveCheck | StageError;
export function moveOptions(input: StageInput, seating: Seating, playerId: PlayerId): MoveOption[] | StageError;
export function potentialSwaps(input: StageInput, seating: Seating, playerId: PlayerId): SwapOption[] | StageError;
export function potentialAdds(input: StageInput, seating: Seating, table: number): AddOption[] | StageError;
export function diffSeatings(before: Seating, after: Seating): SeatChange[];
export function editSeating(seating: Seating, edit: SeatingEdit, cubesOnOffer: readonly CubeId[]): Seating | EditError;

// words.ts
export function ordinal(n: number): string;
export function reasonText(row: SeatRow, names: Names, facts: ReasonFacts): ReasonText;
export function summaryText(totals: StagingTotals): string;
export function noteText(note: StageNote, names: Names): string;
export function pairingNoteText(note: PairingNote, names: Names): string;

// pairing.ts
export const PAIRING_WEIGHTS = { noBye: 1e15, secondBye: 1e12, rematch: 1e9, byeRank: 1e5, gap: 1 } as const;
export const EXACT_LIMIT = 20;
export const SEARCH_WORK = 400_000;
export function pairAcross(bySeat: readonly PlayerId[], byeId: PlayerId | null): [PlayerId, PlayerId][];
export function pairSwiss(input: PairingInput, seed: Seed, label: string): Pairing;
export function pairingCost(input: PairingInput, pairing: Pairing): number;
export function pairBySearch(input: PairingInput, seed: Seed, label: string): Pairing;

// standings.ts
export function entryFor(result: MatchResult, side: 'a' | 'b', opp: PlayerId): Entry;
export function podEntries(state: PodState, upto?: number): Map<PlayerId, Entry[]>;
export function rankEntries(entries: ReadonlyMap<PlayerId, Entry[]>, lotSeed: Seed, dropped: ReadonlySet<PlayerId>): StandingRow[];
export function podStandings(state: PodState, upto?: number): PodStandings;
export function eventStandings(pods: readonly PodState[], eventSeed: Seed): StandingRow[];

// pod.ts
export const MAX_ROUNDS = 10;
export const MAX_POD_PLAYERS = 128;
export const POD_MESSAGES = { /* section 12 */ } as const satisfies Record<PodErrorCode, string>;
export function defaultRounds(players: number): number;
export function createPod(input: CreatePodInput): PodState | PodError;
export function readResult(input: ResultInput, side: 'a' | 'b'): MatchResult | null;
export function pairingInput(state: PodState, upto: number, pool: readonly PlayerId[], noBye?: ReadonlySet<PlayerId>): PairingInput;
export function applyPodAction(state: PodState, action: PodAction): PodOutcome;
```

Build tracks, one owner per file: (1) `random.ts` and `plan.ts`; (2) `avoids.ts`; (3) `count.ts`; (4) `seat.ts`; (5) `night.ts`, after track 1; (6) `stage.ts`, after tracks 1 to 5; (7) `fix.ts`, after tracks 2 and 5, with tests that also need track 6; (8) `words.ts`; (9) `pairing.ts`; (10) `standings.ts`; (11) `pod.ts`, after tracks 9 and 10; (12) the end-to-end examples, last. Tracks 1 to 4 and 8 to 10 start at once.

Tests live in `tests/drafts/<module>.test.ts` (node:test and node:assert, Node built-ins only), each with the section 22 fixtures for its module. Section 23 has four files: `tests/drafts/properties-stage.test.ts` (track 6), `properties-draw.test.ts` (property 23, the draw check of section 5), `properties-fix.test.ts` (track 7) and `properties-pod.test.ts` (track 11). `tests/drafts/examples.test.ts` (track 12) runs every section 22 fixture end to end through the public exports and checks every sentence `words.ts` makes for them. Random cases are seeded with `seeded()` and stay to a few hundred per property, but for property 23, which runs 3,000 nights in four groups (section 23). The whole drafts suite stays under about 10 seconds.

Messages. Each is short and plain. Each module's test scans its own message object, and `examples.test.ts` every sentence `words.ts` makes for the fixtures, for em dashes, en dashes, and a lowercase `cube` as a word.

`STAGE_MESSAGES` (night.ts):

| Code | Message |
| --- | --- |
| `bad-seed` | The seed must be a whole number from 0 to 4294967295. |
| `no-cubes` | Offer at least one Cube. |
| `too-many-cubes` | Offer at most 12 Cubes. |
| `duplicate-cube` | A Cube is listed twice. |
| `too-few-players` | A seat plan needs at least 2 players. |
| `too-many-players` | A seat plan holds at most 120 players. |
| `duplicate-player` | A player is listed twice. |
| `unknown-player` | A placed or featured player is not in this draft. |
| `unknown-cube` | A placed player, the featured seat, or the Cube slate names a Cube that is not on offer. |
| `lock-conflict` | A player is placed at two different Cubes. |
| `empty-lineup` | A Cube slate needs at least one Cube. |
| `bad-pod-count` | The number of pods must be a whole number of at least 1. |
| `too-few-cubes` | Each pod needs its own Cube. Offer more Cubes or choose fewer pods. |
| `pods-lineup-mismatch` | The number of pods and the Cube slate do not match. |
| `lock-outside-lineup` | A placed player's Cube is not in the Cube slate. |
| `locks-need-pods` | Placed players name more Cubes than there are pods. |
| `pods-too-small` | Each pod needs at least 2 players. Choose fewer pods. |
| `locks-overfill` | Too many players are placed at one Cube for these pod sizes. |

`EDIT_MESSAGES` (fix.ts):

| Code | Message |
| --- | --- |
| `unknown-player` | That player is not in this seat plan. |
| `already-in` | That player is already in this seat plan. |
| `unknown-table` | There is no pod with that number. |
| `same-table` | Pick a different pod. |
| `same-player` | Pick two different players. |
| `unknown-cube` | That Cube is not on offer. |
| `cube-in-use` | Another pod already has that Cube. |

`CHECK_MESSAGES` (fix.ts):

| Code | Message |
| --- | --- |
| `bad-table` | Pods must be numbered 1, 2, 3 and on, in order. |
| `unknown-cube` | A pod has a Cube that is not on offer. |
| `cube-twice` | Two pods have the same Cube. |
| `table-too-small` | A pod has fewer than 2 players. |
| `unknown-player` | A player named here is not in this draft. |
| `seated-twice` | A player appears more than once. |
| `unseated` | Some players have no seat. |
| `table-small` | A pod has fewer than 6 players. |
| `table-large` | A pod has more than 10 players. |
| `lock-broken` | A placed player is not at their Cube. |
| `featured-moved` | The featured player is not at pod 1, seat 1. |
| `more-avoided` | More players sit at Cubes they avoid than these pods need. |
| `unknown-table` | There is no pod with that number. |
| `same-table` | The player is already at that pod. |
| `avoided` | The player marked that Cube to avoid. |
| `locked` | The player is placed at another Cube. |
| `featured` | The player has the featured seat. |

## 4. Pod count and size

`plan.ts` holds the arithmetic; `readNight` (night.ts) applies it and checks host input.

**Default count.** `defaultPodCount(n)` gives 1 table for 2 to 11 players. From 12 players it picks, among the counts `k` from `ceil(n / 10)` to `floor(n / 6)`, the one whose average size is closest to 8, fewer tables on a tie. Compare in whole numbers: a larger count `t` replaces the best so far `k` only when `abs(n - 8 * t) * k < abs(n - 8 * k) * t`.

**Cube limit.** Each table needs its own Cube, so with no host override `k = min(defaultPodCount(n), C)` for `C` Cubes on offer. The plan rule is `cubes-on-offer` when the limit cut the count, else `one-table` for 1 table and `aim-eight` otherwise.

**Host overrides.** A host slate sets `k` to its length (rule `host-lineup`). A host `podCount` sets `k` (rule `host-count`); it must be a whole number of at least 1 and at most `C`. When both are given they must agree. `null` and a missing field both mean "no override". A host who wants one table of 12 (the default is 6/6) sets `podCount: 1`; the owner kept 6/6 as the default (section 25, question 3).

**Planned sizes.** `planSizes(n, k)`:
1. One table: `[n]`.
2. Split as evenly as possible: `floor(n / k)` each, and the first `n % k` tables get one more.
3. Then, at most `k` times: take the first two odd sizes (lowest indexes `a < b`). Stop if `sizes[a] + 1 > 10` or `sizes[b] - 1 < 6`. Otherwise add 1 to `sizes[a]` and take 1 from `sizes[b]`. Even tables pair with no bye.
4. Sort largest first.

**Bounds.** `sizeBounds(n, k)`: one table gives `lo = hi = n`. Otherwise `lo = min(6, floor(n / k))` and `hi = max(10, ceil(n / k))`. Sizes may move inside these bounds for avoid marks and locks (sections 6 and 7).

**Refusals.** `readNight` checks in this order and returns the first that fails:
1. `bad-seed`: the seed is not a whole number from 0 to 4294967295.
2. `no-cubes`, `too-many-cubes` (more than 12), `duplicate-cube` (offer ids).
3. `too-few-players` (fewer than 2), `too-many-players` (more than 120), `duplicate-player`.
4. The featured seat first, then each lock in order: `unknown-player`, `unknown-cube`, `lock-conflict` (one player locked to two Cubes; the featured seat counts as a lock, and the same lock twice is fine).
5. The host slate: `empty-lineup`, `unknown-cube`, `duplicate-cube`.
6. The host count: `bad-pod-count`, then `too-few-cubes` (more tables than Cubes on offer).
7. `pods-lineup-mismatch`: both given and they differ.
8. With `k` decided: `lock-outside-lineup` (a lock Cube missing from the host slate), `locks-need-pods` (more distinct lock Cubes than tables), `pods-too-small` (`k > 1` and `2 * k > n`).
9. `locks-overfill`, only when `k > 1`: some Cube has more locked players than `hi`, or the sum over lock Cubes of `max(lo, locks there)`, plus `lo` for each other table, is more than `n`.

**Plan notes,** added by `readNight` in this order (section 10 has their words):
- `too-few-cubes` with counts `[wanted]` when the Cube limit cut the count.
- `count-edge` (host only) with counts `[k, k for one player fewer, k for one player more]`, each after the Cube limit, when either neighbor differs from `k`. A neighbor outside 2 to 120 counts as `k`. Default rule only.
- `pod-large` with counts `[size]` when the largest planned size is over 10 (or one table holds more than 10).
- `small-pod` with counts `[n]` when one table runs and `n` is 5 or fewer. Its sentence says there is one table, so a host count or slate that splits 4 or 5 players over 2 tables gets no `small-pod` note (`checkStaging` warns `table-small` for those tables instead).

**Plan table** (default count, enough Cubes, sizes largest first):

| Players | Sizes | Players | Sizes | Players | Sizes |
| --- | --- | --- | --- | --- | --- |
| 2 to 11 | one table | 22 | 8/8/6 | 32 | 8/8/8/8 |
| 12 | 6/6 | 23 | 8/8/7 | 33 | 9/8/8/8 |
| 13 | 7/6 | 24 | 8/8/8 | 34 | 10/8/8/8 |
| 14 | 8/6 | 25 | 9/8/8 | 35 | 10/9/8/8 |
| 15 | 8/7 | 26 | 10/8/8 | 36 | 8/8/8/6/6 |
| 16 | 8/8 | 27 | 10/9/8 | 37 | 8/8/8/7/6 |
| 17 | 9/8 | 28 | 8/8/6/6 | 38 | 8/8/8/8/6 |
| 18 | 10/8 | 29 | 8/8/7/6 | 39 | 8/8/8/8/7 |
| 19 | 10/9 | 30 | 8/8/8/6 | 40 | 8/8/8/8/8 |
| 20 | 8/6/6 | 31 | 8/8/8/7 | 48 | six tables of 8 |
| 21 | 8/7/6 | 60 | six of 8, two of 6 | 64 | eight of 8 |

With 12 Cubes on offer: 80 players make ten tables of 8, 96 make twelve of 8, 100 want 13 tables and get 12 (10/10 and ten of 8), 101 want 13 and get 10/10/9 and nine of 8, 120 want 15 and get twelve of 10.

## 5. Choosing the Cubes

`count.ts` counts; `stage.ts` decides what to count.

**Host slate.** When the host set a slate, those Cubes run in that order and there is no count (`count: null`).

**Presets.** The featured Cube first, then the other lock Cubes in offer order. Presets always run.

**The vote picks the Cubes.** With no host slate, `stage.ts` counts with `family: null` at every table count, one table included, and the elected Cubes run. Avoid marks reach the slate only through step 5 below ("then fewer avoid marks"), which settles exact ties. They act fully on table sizes and seats (section 7), and the host is shown the slate with the fewest avoided seats as an alternative (below).

**Slate families.** `countCubes` also takes a family: a list of allowed slates as bit masks over the offer. `stage.ts` passes one only to find the `fewer-avoids` alternative: `lineupDeficits` lists every set of `k` Cubes that holds the presets with its fewest avoided seats (section 7), `M` is the smallest of those numbers, and the family is the sets whose number is `M`. With one table the family is the Cubes that the fewest players marked (set-aside marks do not count).

**The count.** `countCubes` is a single transferable vote count in whole micro-votes:
1. Ballots: every player's cleaned ranking that is not empty. `valid` is how many. Each starts with weight `COUNT_UNIT` (1,000,000) at its first Cube.
2. Quota: `max(1, floorDiv(valid * COUNT_UNIT, k))`.
3. Presets are elected first, in preset order (a repeat or a Cube past `k` is skipped). If any were, the first stage is `{ kind: 'preset' }`.
4. A Cube's votes: the weights of the ballots that sit at it, or, once its surplus has moved, the total it kept.
5. Strength, strongest first: more votes now; then more votes at the earliest earlier stage where the two differ; then fewer avoid marks (from `NightPlayer.avoid`); then the lower `drawNumber(seed, 'cube', id)`; then the smaller id.
6. While fewer than `k` Cubes are elected (at most `4 * C + 4` stages), each stage records the votes of every Cube not yet excluded, in offer order, and the votes lost so far (`exhausted`), then does the first of these that applies:
   - **Fill.** If elected plus hopeful Cubes are no more than `k`, elect every hopeful Cube in strength order. The count ends.
   - **Avoids.** Only with a family (the `fewer-avoids` count): the live slates are the family members that hold every elected Cube and no excluded one. A hopeful Cube in no live slate is dead: exclude the weakest dead Cube (`why: 'avoids'`, no tie, nothing kept).
   - **Elect.** If some hopeful Cubes have at least the quota (and more than 0), elect the strongest of them.
   - **Surplus.** Among elected Cubes whose surplus has not moved and whose votes are over the quota, take the strongest. With `T` its votes and `S = T - quota`, every ballot sitting at it takes weight `floorDiv(weight * S, T)` and moves on; the Cube keeps `T` minus the moved weights.
   - **Exclude.** Walk the hopeful Cubes from the weakest up and exclude the first one that some live slate leaves out (with no family, or if none qualifies, the weakest, with nothing kept; with a family of `k`-Cube slates, as `lineupDeficits` gives, one always qualifies, or Avoids would have applied). The Cubes skipped on the way are `kept`, weakest first. `why` is `fewest-votes`. Ballots at it move on.
7. A ballot moves on to the next Cube in its ranking that is still hopeful. With none left it is exhausted: its weight joins `exhausted` and becomes 0.
8. Tie note on an exclusion: the Cubes left after removing `kept` that have the same votes now as the excluded Cube. With 2 or more, `tie.cubes` lists them in strength order and `tie.by` names the first rule that set the excluded Cube apart from some of them: `earlier-count` if any recorded stage differs, else `avoids` if avoid marks differ, else `draw`.
9. Results: `elected` in election order, `excluded` in exclusion order, and `runnersUp`: Cubes still hopeful at the end in strength order (by final votes), then excluded Cubes, last excluded first.

`floorDiv(a, b)` is the exact floor of `a / b` for whole numbers: `Math.floor(a / b)`, then at most 4 steps down while `q * b > a` and at most 4 steps up while `(q + 1) * b <= a`. Every product stays far below 2^53: a weight is at most 1,000,000 and a Cube's votes at most 120,000,000, so `weight * S` is below 1.2e14.

With one table and no family this is a plain instant runoff: the weakest Cube goes out until one is left, and avoid marks only settle exact ties. With a family, Cubes outside it go out first (`why: 'avoids'`).

With a family, the fill always lands inside it: an elected Cube is never dead, and an exclusion always leaves a live slate, so the last live slate is the one elected.

**Slate.** The elected Cubes in election order are tables 1 to `k`; when there is a featured seat its Cube moves to table 1. With a host slate, the same move applies.

**Fewer avoided seats.** With alternatives on, no host slate and `k < C` (one table included), `stage.ts` finds `M` as above. When the staging's `totals.avoided` is more than `M`, it counts again with the family and adds the alternative `fewer-avoids`: that count's Cubes, the featured Cube first (section 10). The host-only note `fewer-avoids-lineup` comes with it, never without it (`cubes`: the Cubes it would add, in that count's order, then the Cubes it would drop, in slate order; `counts`: `[number added, avoided now, avoided with it, first choices now, first choices with it]`). When `totals.avoided` equals `M` there is neither. The second count is not returned: `count` is always the one that picked the slate. S2, S3, S5 and S12 in section 22 show it, one table included.

**Count notes.** When the presets fill every table and some Cubes sit out: `presets-took-lineup` with the presets, and no other count note (the count's only stage is `preset`, so no ballot and no draw chose a Cube, and `lineupBy` is `host`, section 10). Otherwise, when no ballot ranks a Cube on offer and some Cubes sit out (`valid = 0` and `k < C`): `no-ballots`. Otherwise the host hears of every draw that picked which Cubes run (decision 10). A draw is a stage that picked one of two or more Cubes level on votes at every stage so far (this one included) and on avoid marks, so that only the draw number set them apart (step 5); those are the stage's drawn Cubes. At an exclusion on fewest votes they are the excluded Cube and the Cubes of its tie level with it that way. In a tie noted `draw` that is the whole tie, but a tie noted `avoids` can hold two Cubes on the same marks below one with fewer, and a tie noted `earlier-count` two Cubes level at every stage below Cubes that led at an earlier one. At an election they are the elected Cube and the other hopeful Cubes level with it that way, all at the quota. At a surplus they are the Cube whose surplus moves and the other elected Cubes whose surplus has not moved level with it that way, all over the quota, so they all run. A fill picks nothing: it elects every hopeful Cube. When the drawn Cubes of some draw hold a Cube that runs and one that does not: one host-only note `lineup-by-draw` with the drawn Cubes of every such draw, in stage order (strongest first within a draw), each once. At an election that happens when fewer tables are left than drawn Cubes: the draw elects one, the tables fill, and the others sit out (say the presets hold some tables and two Cubes reach the quota together for the last one).

Otherwise a draw whose drawn Cubes all go out, or all run, can still pick the slate. An exclusion draw can do it through where their ballots move next. Take one table with Arcana and Drift on 3 votes and Bramble and Cinder on 1, where Bramble's voter ranks Drift next and Cinder's ranks Arcana next: whichever of Bramble and Cinder the draw puts out first hands its vote on first, so the Cube that gets it leads at stage 2 and wins the last tie, 4 votes to 4, on the earlier count. An election draw can do it through the order the surpluses move in: the Cube it elects first stays the stronger of the two, so its surplus moves first. A surplus draw picks that order itself. Take three tables where a lock presets Pine and the count elects Ember, each on 5 votes over the quota of 13 / 3, level at every stage and on marks; Pine's ballots go on to Rook and Ember's to Sable, and Rook, Sable and Tide have 1 vote each. The surplus that moves first hands its share on first, so Rook or Sable leads at the next stage and wins the last tie on the earlier count. So `stage.ts` checks each such draw, in stage order. It counts again with each other drawn Cube picked at that stage in place of the one the draw picked, one at a time, with later stages still settled by the draw numbers (`CountArgs.flip`: a tie note stays as it was, and at an election or a surplus the Cube picked out of draw order takes the draw place just ahead of the one the draw picked, so it beats that Cube and every Cube that one beat on the draw, and every other pair keeps its draw order; with three Cubes level at the quota, the second election turned the other way elects the third Cube before the second but still after the first, and their surpluses move in that order). At the first draw where one of those counts elects another set of Cubes, the note is `lineup-by-draw` with that draw's drawn Cubes, strongest first. Two kinds of draw need no count, and neither do some flips of a surplus draw. An exclusion on 0 votes: no vote sits at its Cubes, so they go out one after another before any vote moves, and their order cannot change the set. An election none of whose drawn Cubes moves a surplus later in the count: elections move no votes, so their order cannot change the set. A surplus flip between two Cubes that are not presets: they were level when the first of them was elected, so that election was a draw holding both, and its flip to the other Cube is the same count from the surplus on (only the order of the elections between differs, and elections move no votes), so only a surplus flip with a preset on one side is counted. The check makes at most `C` counts in all (section 21). When they run out before every such draw is fully checked, the note names the drawn Cubes of the first draw not fully checked, since the draw may have picked the slate there. In S18's second part (section 22.1) the draw elects Drift before Cinder, the surpluses move in that order and F runs; counted with Cinder elected first, Bramble runs, so the night gets the note, naming Drift and Cinder.

The check turns one draw at a time, so two draws that pick the slate only together get no note. On one night in `tests/drafts/properties-draw.test.ts`, three Cubes on 1 vote go out one by one on the draw, each handing its vote to a different Cube: the three orders the check tries keep Cinder running, and two it does not try run Bramble or Arcana. A review on 2026-12-10 found 6 such nights in 48,000 generated tie-heavy nights, none in the 80,000 first measured. Only the count that picked the slate gets this check, not the `fewer-avoids` count or its price, and `lineupBy` (section 10) does not change. A host slate has no count, so it gets none of these notes, even when its locks and featured seat fill every table.

## 6. Seating

`seat.ts` seats; `stage.ts` prepares the input and reads the result.

**Step 1: table sizes.**
1. Demand of a table: its locked players plus the unlocked players whose best-ranked running Cube is that table's Cube.
2. Demand order: more demand first, then the lower table number. The planned sizes, largest first, go to the tables in demand order.
3. Bounds per table from `tableBounds`: the `lo` from `sizeBounds`, raised to the table's locked players, and the `hi` from `sizeBounds`. One table: `n` and `n`.
4. `target = fewestAvoided(lineup, bounds)` (section 7).
5. If every planned size is inside its bounds and the planned sizes reach `target`, keep them. Otherwise `fitSizes`: for each table in demand order, try the planned size, then planned + 1, planned - 1, planned + 2, planned - 2 and on, inside its bounds, and fix the table at the first size that still lets `fewestAvoided` reach `target` (tables fixed earlier stay fixed, later tables stay free inside their bounds). A size is always found, because some sizes inside the bounds reach the target. Then add a host-only note: `sizes-moved-for-locks` if a planned size was outside its bounds, else `sizes-moved-for-avoids`, with the Cubes of the tables whose size changed, in table order.

**Step 2: who sits where.** `seatPlayers` takes one `SeatPlayer` per player in id order: running Cubes they ranked as table indexes best first with their ranks, the tables they avoid, priority, draw number (`drawNumber(seed, 'draw', id)`), and the lock table or -1. A locked player accepts only the lock table; any other player accepts every table they do not avoid.

- **Protection line.** Every player in this order: locked first; then more priority; then fewer avoid marks on running Cubes; then the lower draw number; then the smaller id. A player's line number is their place, from 1.
- **The guard.** A seat may be taken only if a full seating still exists in which every seated player keeps their table, every other player sits at a table they accept, and every table holds exactly its size. Relaxed players accept every table. Check it as a matching of players to seats, for example by keeping one full seating and searching for a chain of moves. Any correct check gives the same answers, so the result does not depend on how it is built.
- **Relaxed players.** Walk the protection line. A player stays protected if a full seating exists that keeps them and every protected player before them at tables they accept. Otherwise they are relaxed: they may sit anywhere, and they always end on a Cube they avoid. Who is relaxed depends only on the line.

Then, in order:
1. **Locks.** Locked players take their lock table.
2. **Passes.** Pass order: more priority first, then the lower draw number, then the smaller id. For `r` from 1 to the highest rank any player gave a running Cube: every unseated player whose rank `r` Cube runs claims that table. Note each table's open seats at the start of the pass and its claimants. Then, in pass order, each claimant takes a seat there if one is open and the guard allows it. If not, they get a miss: `full` when no seat is open, else `held` (the guard keeps the open seats for players with nowhere else to go). A `full` miss says what filled the table: `locks` if its locked players (the featured player included) hold every seat there, so it had no open seat once step 1 was done; else `earlier-pass` if it had no open seat when this pass began (then some seat there went to a player in an earlier pass, who ranked it higher); `priority` if the players seated there earlier in this pass with more priority than this player number at least the open seats at the start; else `draw`.
3. **Leftovers.** In pass order, every player still unseated takes the table they accept with the most open seats, the lower table number on a tie, that the guard allows. One always does.
4. **Swaps.** A seat's score for a player: their rank there, 100 if unranked, 1000 if avoided. Find the first pair in pass order (`a` before `b`), both unlocked, at different tables, where each scores the other's table strictly lower than their own. Swap them and look again from the start. Stop when no pair is found, or after `n * n + 1` swaps. With the guard above and one rank per Cube on each ballot, as `stage.ts` builds them, the passes and leftovers leave no such pair: the seating with the two traded would show that the guard could have let the earlier of their claims through, or that a relaxed player could have stayed protected. So on a staging this step is a safety net (wave 1 build: 0 swaps on 4,000 random nights checked against the prototype and on 300,000 small random nights). Tests reach it with hand-built players who give two tables the same rank.
5. **Seat order.** At each table: the featured player first, then by `drawNumber(seed, 'seat', id)`, then by id.

Passes use the ballot rank, not the rank among running Cubes: a player whose first choice did not run claims their second choice in pass 2, alongside everyone else's second choices.

**Step 3: output.** Tables in slate order, numbered from 1, with seats in seat order. `unseated` is empty. Rows (section 10) are sorted by table, then seat.

## 7. Avoid marks

**Cleaning** (in `readNight`). A player's marks are the Cubes on offer in their avoid list, first mention kept. If the marks cover every Cube on offer they are set aside: the ballot is read as if it had no marks, and the host-only note `avoids-everything` names the player. An avoid mark beats a rank: a Cube both ranked and marked counts only as marked. An avoided seat is a seat at a Cube the player marked (set-aside marks never count).

The engine accepts any number of marks. The server limits a ballot to 2 marks when it is cast.

**Fewest avoided seats.** `avoids.ts`. Index Cubes by offer order; a set of Cubes is a bit mask.
- A player's usable set: their lock Cube alone if locked, else every Cube on offer minus their marks.
- `within[S]` is the number of players whose usable set lies inside `S`. Build it by counting each usable set, then for each bit in turn adding `within[S without the bit]` into `within[S]` for every `S` holding the bit.
- `dirtyLocks`: locked players who marked their lock Cube. Their seat is always avoided.
- For a slate with Cubes `c[1..k]` and bounds `lo[j] <= size[j] <= hi[j]`, the result is infinite if the `lo` add up to more than `n` or the `hi` to less than `n`. Otherwise, for every subset `Y` of the tables (the empty set included), let `M` be the Cubes not in the slate plus the Cubes of `Y`, `w = within[M]`, `hiIn` the sum of `hi` over `Y`, and `loOut` the sum of `lo` over the other tables. Then

  `fewestAvoided = dirtyLocks + max(0, over every Y: max(w - hiIn, w + loOut - n))`

  The players counted in `w` can only sit clean at tables in `Y`. More of them than `Y` can hold must sit on Cubes they avoid; and the other tables still need `loOut` players, of whom only `n - w` are free. For fixed sizes pass `lo = hi = sizes`. This formula matched a brute force over every size vector on 4,321 slates with no difference.

**Where marks act.**
1. The slate, only through exact count ties: two Cubes level on votes now and at every earlier stage go by fewer avoid marks (section 5, step 5). No ballot's marks move the slate any other way (section 23, property 13; S4 and S18).
2. Table sizes: step 1 of section 6.
3. Seats: the guard (section 6).

For the host there is one more: the `fewer-avoids` alternative (section 5), the slate with the fewest avoided seats, priced, which the host can switch to in one action by setting it as the slate. With one table the vote picks the one Cube, so a player can sit at a Cube they marked when that Cube won the vote or an exact tie (S5, S12, S16); the alternative shows the host the Cube with fewer avoided seats and its price.

**What always holds.** A staging's avoided seats equal `fewestAvoided` for its slate with sizes free inside the bounds (`totals.avoided === totals.fewestAvoided`). With no host slate, let `M` be the smallest `fewestAvoided` over every slate of `k` Cubes that holds the presets: with alternatives on, the `fewer-avoids` alternative appears exactly when `totals.avoided > M`, and its price shows `M` avoided seats.

**Notes.** `avoids-everything` and `avoids-all-but-one` (with at least 3 Cubes on offer, players who marked all but one; both host only, from `readNight`); `forced-avoid` (host only): players who sit on a Cube they avoid, relaxed players and dirty locks, counts `[how many]`; `lock-on-avoided` (host only): locked players who marked their lock Cube.

## 8. Missing and short ballots

Cleaning, in `readNight`, never refuses a ballot:
- Unknown Cube ids are dropped, and so are repeats (first mention kept). Cubes leave the offer between voting and staging.
- A ranked Cube that is also marked is dropped from the ranking.
- Priority: not a finite number gives 0; otherwise rounded down and held to 0 to 3.

The server stores a ranking as the player sent it, dropping only unknown ids and repeats, so a Cube both ranked and marked reaches `readNight` intact. That matters when marks are set aside: a player who ranks and marks every Cube keeps their ranking.

| Ballot | Count | Seating | Reason code |
| --- | --- | --- | --- |
| None (`ballot: null`) | No vote | Leftovers, in pass order | `no-ballot` |
| Ranks no Cube on offer | No vote | Leftovers | `no-ranking` |
| Ranks fewer Cubes than run | Votes as far as it goes | Passes, then leftovers | `unranked` when it lands on a Cube it did not rank; the words add "ranked only N Cubes" when `0 < ranked < tables` |
| Marks every Cube on offer | As if no marks | As if no marks | as for the rest of the ballot |

With no valid ballot at all, the count runs on avoid marks and the draw, and the note `no-ballots` says so when some Cubes sit out, unless the presets fill every table: then no stage runs on marks or the draw, and `presets-took-lineup` says so instead (section 5).

Priority still orders leftovers, so a player with priority and no ballot picks from the most open tables first.

## 9. Priority between flights

Priority is the server's to store; the engine reads it and says what the next value should be.

- **Input.** `FlightPlayer.priority`, 0 to 3. A new event starts everyone at 0.
- **Effect.** Priority orders the protection line (after locks) and the pass order, so it decides contested seats and who keeps avoid protection.
- **Carry.** `carryFor(player, cubeId, running)` gives the priority for the next flight if this seat fires. `running` is the Cubes at the tables: the staging's or the checked seating's at fire, and the Cubes at the flight's pods at that time after fire. The brief's rule: players seated below the best Cube they ranked that ran go first in the next flight, and ranking a long shot first must not earn priority. First match wins:
  1. seated on a Cube they marked (counting marks only): priority + 1, at most 3;
  2. else, if none of their ranked Cubes runs (no ballot, an empty ranking after cleaning, or every Cube they ranked sat out): priority unchanged;
  3. else, seated at the best-ranked Cube of theirs that runs (the first Cube in their cleaned ranking that is in `running`): 0;
  4. else (a Cube they ranked lower or did not rank, while one they ranked higher ran): priority + 1, at most 3.
- A long shot ranked first earns nothing: S13's Zed and Yan sit at the best Cube they ranked that ran and carry 0, and S8's Bo, whose only ranked Cube sat out, keeps priority 0.
- Seats added or moved after fire use the same rule with the Cubes at the flight's pods at that time (DATA-AND-API.md section 6). Changing a running pod's Cube changes `running`, so the server works out the carry of the flight's other seats again.
- The server stores `carry` from each fired row and passes it as `priority` in the next flight of the same event. A player who misses a flight keeps their last carry.

## 10. Reasons returned

`stageFlight` returns a `StageResult`. A player sees only their own row, with the `lineupBy` its sentence needs (below). Everything else (the summary, every note, the count, every row, tallies, alternatives) is for the host: at a small table the totals and notes can give away a ballot. `hostOnly: false` marks the notes a later stage may choose to show players; Stage 1 shows them to hosts only. No player-facing sentence names another player or shows anyone's ballot.

**Rows.** One `SeatRow` per player: table, seat, Cube, `rank` (0 when unranked), `avoided`, `carry`, and `reason`. The reason holds its `code`, the same `rank`, `ranked` (how many Cubes on offer the cleaned ballot ranks), `misses`, and `line` (the protection line place, for `forced-avoid` only; otherwise null).

**Reason codes,** first match wins:
1. `featured`: the featured player.
2. `locked`: a locked player.
3. Seated on a Cube they marked: `avoids-all-running` if they marked every running Cube, else `forced-avoid` (with `line`, their place in the protection line).
4. `no-ballot`.
5. `no-ranking`.
6. `first-choice` (rank 1).
7. `later-choice` (rank 2 or more).
8. `unranked`.

`checkStaging` adds `host-moved` (the player sits at another Cube than staged), `host-seated` (the player was not in the staging, or no staging was given) and `avoided-after-change` (rule 3 would give `forced-avoid`, but the input changed since the staging (its input key differs, below) or the tables hold other Cubes, so the engine cannot claim that no seating does better). Section 11 says when each applies.

**Misses.** For `later-choice`, `unranked`, `no-ballot`, `no-ranking`, `forced-avoid` and `avoids-all-running` from a staging: one miss per ranked Cube above the seat (every ranked Cube when the seat is unranked), best first.
- A Cube that did not run: `why: 'not-running'`, and `by`: `host` when the host set the slate or the presets filled every table. Else `by` names what set it apart from a running Cube it tied with, at the exclusion that put it out or, for a Cube still hopeful when the tables filled, at the election that filled one before it: `draw` when the two were level on votes at every stage and on avoid marks (a running Cube was among its drawn Cubes, section 5), `avoids` when level on votes at every stage but not on marks, else `votes` (an earlier stage set them apart, or no running Cube tied with it). So `by` can differ from the tie note's: in a tie noted `avoids` or `earlier-count` the excluded Cube can still have lost to a running Cube on the draw, and in one noted `earlier-count` on marks. The count that picks the slate has no family, so `avoids` comes only from an exact tie (S4). The check through the ballots (section 5) changes no `by`: a Cube that an earlier stage set apart from the running Cube it tied with keeps `votes` even on a night that check notes, as the loser of the last tie, 4 votes to 4, does in section 5's one-table example. Earlier support is a fair signal (decision 10), so its sentence, "{Cube} did not get enough votes to run.", stays true, and the host's `lineup-by-draw` note already names the draw.
- A running Cube: its pass record, `full` (with `lostTo`, `wanted` = claimants in that pass, `open` = open seats when the pass began) or `held` (`wanted` and `open` null, since its sentence needs neither; S17).
- `featured`, `locked`, `host-moved`, `host-seated` and `avoided-after-change` carry no misses, and neither does any reason `checkStaging` had to recompute (section 11).

**Totals.** Every seated player counts once in `first`, `second`, `third` (third choice or lower), `unranked`, `noRanking` or `noBallot`, and `players` is the number of rows, so a player `checkStaging` finds unseated (a walk-up) is in no group and not in `players`. `avoided` counts avoided seats; `fewestAvoided` is section 7's number.

**Votes per Cube.** `cubeVotes(night)` gives one `CubeVote` per Cube in offer order: `byRank` (index `r - 1` counts the cleaned rankings that put the Cube at rank `r`, one entry per rank from 1 to `C`, zeros included) and `avoids` (players whose counting marks include it; set-aside marks do not count). It is the one place this rule lives: `stageFlight` builds its tallies from it, and the server's stored vote totals call it too (DATA-AND-API.md section 6).

**Tallies** (host only), one per Cube in offer order: the `CubeVote` fields plus `runs`, `preset` (featured or lock Cube, or in the host slate), `seated`, `seatedFirst`.

**Alternatives** (host only; none when the host set the slate), in this order, at most one per set of Cubes (when two share a set, the first is kept):
1. `fewer-avoids`: when some Cubes sit out (`k < C`, one table included) and `totals.avoided` is more than `M`, the smallest `fewestAvoided` over every slate of `k` Cubes that holds the presets: the slate the count picks with the family (section 5), featured Cube first. Its price always shows `M` avoided seats. None when `totals.avoided` equals `M`.
2. `runner-up`: when some Cubes sit out, swap the last elected Cube that is not a preset for `runnersUp[0]`, at the same table.

Each has `out`, `in`, and a `price` (first choices, avoided seats, unranked seats) from staging the same input with that slate as the host slate and alternatives off. `lineup` is in table order; `in` lists the Cubes it adds in its slate order, and `out` the Cubes it drops in table order (for `fewer-avoids`, the same lists as the note's `cubes`, added then dropped). The host switches by setting that slate, and the staging then gives exactly the price. `stageFlight(input, { alternatives: false })` skips them all, and the `fewer-avoids-lineup` note with them; seats, rows, totals and every other note stay the same.

**Notes.** `StageNote` is `{ code, hostOnly, players, cubes, counts }`. Order: plan notes, avoid notes from `readNight`, then the count note (at most one of `presets-took-lineup`, `no-ballots` and `lineup-by-draw`, section 5), the sizes note, `forced-avoid`, `lock-on-avoided`, `fewer-avoids-lineup`.

| Code | Host only | `players` | `cubes` | `counts` |
| --- | --- | --- | --- | --- |
| `too-few-cubes` | no | | | wanted tables |
| `count-edge` | yes | | | now, one fewer, one more |
| `pod-large` | no | | | size |
| `small-pod` | no | | | players |
| `avoids-everything` | yes | who | | |
| `avoids-all-but-one` | yes | who | | |
| `no-ballots` | no | | | |
| `lineup-by-draw` | yes | | drawn Cubes | |
| `presets-took-lineup` | no | | presets | |
| `sizes-moved-for-avoids` | yes | | moved tables' Cubes | |
| `sizes-moved-for-locks` | yes | | moved tables' Cubes | |
| `forced-avoid` | yes | who | | how many |
| `lock-on-avoided` | yes | who | | |
| `fewer-avoids-lineup` | yes | | added, then dropped | number added, avoided now, avoided with it, first choices now, first choices with it |

**Input key.** `inputKey` is `hash32(text)` (section 20), where `text` lists, in a fixed order, every part of the cleaned night that staging reads. The same cleaned night always gives the same key; a change to a player, a ballot, a priority, the Cubes on offer, an override or the seed gives another. `text` is `JSON.stringify` of this array, built from the `Night` that `readNight` returns:
1. `cubes`: the Cube ids on offer, in offer order.
2. One entry per player, in `players` order (sorted by id): `[id, hasBallot, ranking, avoid, setAside, priority]`, with the cleaned ranking, the counting marks and the cleaned priority.
3. The locks: `[id, lock]` for each player whose `lock` is not null, in the same order (the featured player included).
4. The featured seat as `[playerId, cubeId]`, or `null`.
5. `hostLineup`, or `null`.
6. `k`.
7. `rule`.
8. `seed`.

Names and draws are left out: names never decide anything, and draws follow from the seed and the ids. The rest of the `Night` (`n`, `presets`, `lo`, `hi`, `planned`, the reading notes) follows from the parts listed. `JSON.stringify` quotes every id, so two nights that differ in a listed part never share a text (two texts share a 32-bit key about once in 4.3 billion). Inputs that clean to the same night share a key: players in another order, other names, ballot noise (property 5), a lock listed twice. Alternatives on or off give the same key. `inputKey(night)` in `night.ts` is the one place that builds the text and hashes it: `stageFlight` stores the key of the night it read, and `checkStaging` computes the key of the input it is given and compares (section 11); the server stores the key with the staging (DATA-AND-API.md section 6). S8 gives the text `[["A","B"],[["Ada",true,["B","A"],[],false,0],["Bo",true,["A"],[],false,0],["Cy",true,["B"],[],false,0]],[],null,null,1,"one-table",9]` and the key 1837561672. S7 gives `[["A","B","C"],[["Fay",true,["A","B"],[],false,0],["Gus",true,["A"],["B"],false,0],["p1",true,["A","B","C"],[],false,0],["p2",true,["A","B","C"],[],false,0],["p3",true,["A","B","C"],[],false,0],["p4",true,["A","B","C"],[],false,0],["p5",true,["A","B","C"],[],false,0],["p6",true,["A","B","C"],[],false,0],["q1",true,["B","A"],[],false,0],["q2",true,["B","A"],[],false,0],["q3",true,["B","A"],[],false,0],["q4",true,["B","A"],[],false,0],["q5",true,["B","A"],[],false,0],["q6",true,["B","A"],[],false,0]],[["Fay","C"],["Gus","B"]],["Fay","C"],null,2,"aim-eight",8]` and the key 2751887689. Other keys: S2 557112575, S2b 409120872, S3 2245465395, S12b 4119215277; S6 and E2 in section 22.4.

**Words.** `words.ts` turns codes into sentences. Names come from `Names` maps and fall back to the id (an empty name too). A value another engine version stored never throws: an unknown reason code reads "You are at {Cube}." ("{name} is at {Cube}." for the host), a miss of an unknown kind is left out, an unknown `lineupBy` gives no {why}, an unknown bye `why` reads "{player} has the bye.", and `noteText` and `pairingNoteText` give an empty text for a code they do not know. `ordinal(n)`: first, second, third, then the number with its ending (4th, 21st, 22nd, 23rd, 111th). The sentences say pod, ranking, placed and seat plan, the words the pages use; codes and field names keep the engine's words (table, ballot, lock, staging). The host's `forced-avoid` sentence gives the place in line alone, as an ordinal, with no count beside it, since a count goes out of date after a removal, a late seat or an edit; `facts.players` is no longer read. Lists read "A", "A and B", "A, B and C". Player text speaks to the player; host text names the player in the third person.

`reasonText(row, names, facts)` takes `facts = { tables, players, lineupBy }`: the tables running, the players seated, and how the Cubes that run were chosen. `StageResult.lineupBy` is `host` when the host set the slate or the presets filled every table (`count` is null, or its only stage is `preset`), else `no-ballots` when no ballot ranked a Cube on offer (`count.valid` is 0), else `tie` when one table runs and the count's last exclusion has a tie note that holds the running Cube with `by` `draw` or `avoids` (the Cube won an exact tie; an `earlier-count` tie was settled by votes; with one table that tie holds only the last two hopeful Cubes, so its `by` is exactly what set them apart, as for a miss), else `vote`. `checkStaging` passes the staging's value on while the tables hold the staging's Cubes, else `host` (section 11), and the server stores the value of the seating that fired (DATA-AND-API.md section 6). Only the one-table `avoids-all-running` sentence reads it.

| Code | Player text | Host text |
| --- | --- | --- |
| `featured` | The host featured you at pod 1 with {Cube}. | {name} is featured at pod 1 with {Cube}. |
| `locked` | The host placed you at {Cube}. | {name} is placed at {Cube}. |
| `first-choice` | You got your first choice, {Cube}. | {name} got a first choice, {Cube}. |
| `later-choice` | You got your {ordinal} choice, {Cube}. {misses} | {name} got a {ordinal} choice, {Cube}. {misses} |
| `unranked` | You are at {Cube}, a Cube you did not rank. [You ranked only {N Cubes}.] {misses} | {name} is at {Cube}, a Cube {name} did not rank. [{name} ranked only {N Cubes}.] {misses} |
| `no-ranking` | You ranked no Cubes, so you took an open seat at {Cube}. | {name} ranked no Cubes and took an open seat at {Cube}. |
| `no-ballot` | You sent no ranking, so you took an open seat at {Cube}. | {name} sent no ranking and took an open seat at {Cube}. |
| `forced-avoid` | You are at {Cube}, a Cube you marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked, and other players were ahead of you in line. | {name} is at {Cube}, a Cube {name} marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked; {name} was {ordinal(line)} in line. |
| `avoids-all-running`, 2 or more tables | You are at {Cube}. You marked every Cube that runs to avoid. | {name} is at {Cube}. {name} marked every Cube that runs to avoid. |
| `avoids-all-running`, one table | You are at {Cube}, a Cube you marked to avoid. {why} | {name} is at {Cube}, a Cube {name} marked to avoid. {why} |
| `host-moved` | The host moved you to {Cube}. | {name} was moved to {Cube} by hand. |
| `host-seated` | The host seated you at {Cube}. | {name} was seated at {Cube} by hand. |
| `avoided-after-change` | You are at {Cube}, a Cube you marked to avoid. The seat plan was made before the latest changes. | {name} is at {Cube}, a Cube {name} marked to avoid. The seat plan was made before the latest changes. |

The bracketed sentence appears when `0 < ranked < tables` ("1 Cube", "2 Cubes"). In the host `later-choice` sentence the article is "an" before 8th and 11th ("{name} got an 8th choice, {Cube}."), otherwise "a". With one table, {why} is "{Cube} won the vote for the only pod." when `lineupBy` is `vote`, "{Cube} tied for the only pod and won the tiebreak." when it is `tie`, "The host chose {Cube} for the only pod." when it is `host`, and "Nobody ranked a Cube, so the Cubes that run came from avoid marks and the draw." when it is `no-ballots`. Misses follow in order, one sentence each. A player reads the same sentence for a tie settled by the draw and one settled by avoid marks, so it never tells them that marks settled it; the host reads which. The `avoided-after-change` sentence names no cause, since any change to the input (a ballot, a player joining or leaving, a priority, a Cube on offer, an override) or a table's Cube changed by hand leads to it (section 11).

| Miss | Sentence |
| --- | --- |
| not running, `votes` | {Cube} did not get enough votes to run. |
| not running, `draw` | Player: {Cube} tied for a pod and lost the tiebreak. Host: {Cube} tied for a pod and lost the draw. |
| not running, `avoids` | Player: {Cube} tied for a pod and lost the tiebreak. Host: {Cube} tied for a pod and lost the tie on avoid marks. |
| not running, `host` | The host chose the Cubes, and {Cube} is not one of them. |
| `full`, `locks` | {Cube} filled with players the host placed there. |
| `full`, `earlier-pass` | {Cube} filled with players who ranked it higher. |
| `full`, `priority` | {Cube} filled with players who had priority. |
| `full`, `draw` | {Cube} had {open} open seat(s) for {wanted} players, and the draw went to others. |
| `held` | The last seats at {Cube} were held for players who could not sit anywhere else. |

`summaryText(totals)`: "{first} of {players} players got their first choice", then as present "{second} their second", "{third} a later choice", "{unranked} a Cube they did not rank", "{noRanking + noBallot} ranked nothing", joined as a list, then a period. If `avoided > 0`: " {avoided} sits (or sit) at a Cube they marked to avoid", plus ", the fewest these pods allow" when `avoided === fewestAvoided`, then a period. (`fewestAvoided` is the fewest for the Cubes at these tables, not over every slate, so the sentence never claims more. Another slate may do better; the `fewer-avoids` alternative tells the host when one does.)

`noteText`:

| Code | Sentence |
| --- | --- |
| `small-pod` | Only {n} players, so one small pod. |
| `pod-large` | A pod has {size} players, more than the usual 10. |
| `too-few-cubes` | The room wants {wanted} pods, but each pod needs its own Cube, so the pods are larger. |
| `count-edge` | One player fewer would make {N pods}. One more player would make {N pods}. (Each sentence only when that count differs.) |
| `avoids-everything` | {players} marked every Cube to avoid. Those marks are set aside. |
| `avoids-all-but-one` | {players} marked every Cube but one to avoid. |
| `no-ballots` | Nobody ranked a Cube, so the Cubes that run came from avoid marks and the draw. |
| `lineup-by-draw` | A draw settled a tie between {Cubes}. You can pick the Cube slate by hand. |
| `presets-took-lineup` | Featured and placed players fix the Cube at every pod ({Cubes}), so the vote did not pick any Cube. |
| `sizes-moved-for-avoids` | Pod sizes moved from the plan so fewer players sit at Cubes they avoid ({Cubes}). |
| `sizes-moved-for-locks` | Pod sizes moved from the plan to fit placed players ({Cubes}). |
| `forced-avoid` | {players} sits (or sit) at a Cube they marked to avoid. No seat plan with these Cubes does better. |
| `lock-on-avoided` | {players} is (or are) placed at a Cube they marked to avoid. |
| `fewer-avoids-lineup` | With {added} in place of {dropped}, {avoided with it} player (or players) would sit at a Cube they marked to avoid ({avoided now} now) and {first choices with it} would get their first choice ({first choices now} now). You can switch to that slate. |

`pairingNoteText`:

| Note | Sentence |
| --- | --- |
| bye, `first-round` | {player} has the bye, chosen by the draw. |
| bye, `lowest` | {player} has the bye as the lowest-ranked player without one. |
| bye, `moved-up` | {player} has the bye. Giving it to a lower-ranked player would have meant a rematch. |
| bye, `second-bye` | {player} has a second bye. Every other player already had one or cannot take one. |
| bye, `host` | The host gave {player} the bye. |
| rematch, once | {a} and {b} meet again. |
| rematch, more | {a} and {b} meet for the {ordinal(times + 1)} time. |
| `search-cut` | This pod is large, so the pairing search stopped early. The pairing keeps the rules but may not be the best one. |

## 11. Staging check and fix tools

All in `fix.ts`. Each takes the same `StageInput` the staging used (it reads it again with `readNight` and returns its refusal if any) and a `Seating` as it stands now.

**`checkStaging(input, seating, staged)`** returns blocks (the seating cannot fire), warnings (the host may accept them), rows to store, totals, and `lineupBy`: the staging's while the tables hold the staging's Cubes (in any order), else `host` (the host changed a table's Cube, so "won the vote" may no longer be true), and `host` when `staged` is null.
- Blocks, in this order: `bad-table` (table numbers are not 1, 2, 3 in order; `tables` lists them), then per table in order `unknown-cube` or `cube-twice`, and `table-too-small` (fewer than 2 players), then `unknown-player` (ids at tables or unseated that are not in the input, sorted), `seated-twice` (sorted).
- Warnings, in this order: `unseated` (input players not at any table, by id), `table-small` (more than one table and a table with 2 to 5 players), `table-large` (more than 10), `lock-broken`, `featured-moved` (not at table 1, seat 1), `more-avoided` (avoided seats are more than `fewestAvoided`; lists every player on an avoided seat, by id).
- Rows: one per seated input player in table then seat order, with rank, avoided and carry (`carryFor`, with the Cubes at the seating's tables as `running`) for the seating as it stands. Reasons:
  1. `host-seated` when `staged` is null or does not seat the player.
  2. `host-moved` when the player sits at another Cube than in `staged`.
  3. At the same Cube, the reason is worked out again from the input as it is now, by the reason code rules of section 10 (`avoids-all-running` uses the Cubes at the tables). The staged reason is kept, `misses` and `line` included, when that code, the rank, and the Cubes of the misses it would have (every ranked Cube above the seat, best first) all match it, and it still fits the Cubes at the tables: every Cube it misses as `not-running` is at no table, every other Cube it misses is at one, and a `forced-avoid` is kept only while the tables hold the staging's Cubes and the input key of the input as it is now (section 10) equals `staged.inputKey` (its claim was made for those Cubes and that input; another player's ballot, a player joining or leaving, a priority, a Cube on offer or an override can make it false while the player's own reason stays the same). Otherwise the row gets the new code with no misses and `line: null`, and a new `forced-avoid` is written `avoided-after-change`: only a staging can claim that no seating does better.
  4. `rank` and `ranked` are always recomputed.
  So neither a ballot sent after the staging, nor any other change to the input, nor a Cube changed by hand leaves a stale sentence on a seat (S6b and E2 in section 22.4).
- `fewestAvoided`: with no block and nobody unseated, `fewestAvoided` for these Cubes at the sizes as they stand, keeping only the locks the seating keeps: a locked player who sits at another Cube than their lock (the host moved them, or their lock Cube no longer runs) counts as unlocked in section 7's sum, so their usable set is every Cube on offer but their marks, and a lock Cube they marked no longer puts them in `dirtyLocks`. The seating as it stands is then one of the seatings counted, so `avoided` is never below `fewestAvoided`, and `more-avoided` and the summary's "the fewest these pods allow" compare it with seatings that keep the same locks. Otherwise `null`.
- On a staged result, `checkStaging(input, r.seating, r)` has no blocks, returns the same rows and totals, and can warn only `table-large` (a table over 10, which staging notes as `pod-large`) and `table-small` (exactly when more than one table runs and `plan.lo` is under 6, which only a host table count or slate can cause: section 4, Bounds).

**`checkMove(input, seating, playerId, toTable)`**: blocks `unknown-player` (a player not in the input), `unknown-table`, `same-table` (then `ok` is false, `rankNow`, `rankAfter` and `carryAfter` are 0, `avoidedAfter` is false, `sizesAfter` is the sizes as they stand, and `totalsAfter` is null). Otherwise `ok` is true with warnings in this order: `avoided`, `locked` (locked to another Cube), `featured`, `table-large` (the new table goes over 10), `table-small` (more than one table and the old table drops under 6), `more-avoided` (after the move). The player moves to the end of the new table. `sizesAfter`, `rankAfter`, `avoidedAfter`, `carryAfter`, and `totalsAfter` from `checkStaging` on the moved seating with no staging. An unseated input player (a walk-up) may move to any table: `rankNow` is 0, there is no old table, and `same-table` and `table-small` never apply.

**`moveOptions(input, seating, playerId)`**: every other table, as `checkMove` sees it, sorted by the player's seat cost (rank; unranked is `C + 1`; avoided is `C + 2`), then table number. An unseated input player gets every table. An unknown player gets `[]`.

**`potentialSwaps(input, seating, playerId)`**: for a seated, unlocked player, every unlocked player at another table such that neither would move onto a Cube they marked. Gains are seat cost steps (cost now minus cost after). Order: both gain, then neither loses, then the rest; then larger total gain; then larger smaller gain; then table number; then id. An unknown, unseated or locked player gets `[]`. On a staging, a `forced-avoid` or `avoids-all-running` row always gets `[]`: a swap that took them off a marked Cube without putting the other player on one would beat the fewest avoided seats at these sizes. `moveOptions` still lists their tables (S9 in section 22.4).

**`potentialAdds(input, seating, table)`**: every input player not at that table who did not mark its Cube, leaving out locked players unless the table holds their lock Cube. `from` is their table or null; `rankHere`; `costNow` (their cost where they sit, `C + 3` when unseated); `leavesSmall` (their table would drop under 6; false when unseated); `makesBig` (this table would go over 10). Order: unseated first, then rank here (unranked last), then higher `costNow` (least happy first), then draw number, then id. A table number that does not exist gets `[]`.

**`diffSeatings(before, after)`**: one entry per player whose table number or Cube differs, sorted by id; `from` or `to` is null when the player is not at a table. Seat changes inside a table are not listed.

**`editSeating(seating, edit, cubesOnOffer)`** applies one host edit and returns a new seating with tables renumbered 1 to T in their order:

| Edit | Does | Errors |
| --- | --- | --- |
| `add-player` | Adds to `unseated` (a walk-up) | `already-in` |
| `remove-player` | Takes the player out of the seating | `unknown-player` |
| `seat` | Moves a seated or unseated player to the end of a table | `unknown-player`, `unknown-table`, `same-table` |
| `unseat` | Moves a seated player to the end of `unseated` | `unknown-player` |
| `swap` | Two seated players trade places | `same-player`, `unknown-player` |
| `set-cube` | Changes one table's Cube | `unknown-table`, `unknown-cube`, `cube-in-use` |
| `add-table` | Adds an empty table at the end | `unknown-cube`, `cube-in-use` |
| `remove-table` | Its players join `unseated` in seat order; later tables renumber | `unknown-table` |
| `swap-tables` | Two tables trade places (numbers follow position) | `unknown-table`, `same-table` |

**Re-staging.** Staging the same input with the same seed gives the same seating. After the host changes players or ballots, the server stages the stored input again with the stored seed, exactly as it stands. To keep a slate the host already announced, the host pins it first with `set-flight` (the host slate); the server never adds a slate on its own. A walk-up is a new `FlightPlayer` (usually `ballot: null`); the host can add them by hand with `editSeating` or stage again.

## 12. Rounds as a state machine

`pod.ts`. One `PodState` per table once the seating fires. The server stores it whole as JSON and replaces it after every accepted action.

**`createPod({ seed, plannedRounds, players })`.** `seed` is `podSeed(flightSeed, table)`. `players` are ids and seats from the fired seating; the state keeps them sorted by seat. `plannedRounds` defaults to `defaultRounds(n)`: 1 for 2 players, else 3; `plannedRounds: null` reads as left out (the server never sends it). Refused with `bad-pod` when `players` is not a list of `{ id, seat }` objects (left out or `null` included), ids or seats repeat, a seat is not a whole number from 1 to 9007199254740991 (`Number.MAX_SAFE_INTEGER`), an id is not text or is the text `host` (reserved for `reportedBy`), rounds are not a whole number from 1 to 10, or there are more than 128 players. Shapes types.ts rules out are refused, never thrown (section 1); the server never sends them. The seed is read as `seed >>> 0`, so a seed left out reads as 0 and is not refused.

**`applyPodAction(state, action)`** returns `{ state, notices }` or `{ error }` and never changes its input. `reopen` is handled first; any other action on a finished pod is refused with `finished`. Then:

| Action | Who | Rules | Errors, in check order |
| --- | --- | --- | --- |
| `start-round` | host | `round` must be the next number. The latest round must be complete. Pairs every player who has not dropped: section 13 for round 1, section 14 after. A stale round does not block it. | `host-only`, `wrong-round`, `round-open`, `all-rounds-played`, `too-few-players` |
| `report` | host, or the player themself | Section 15. | `no-such-round`, `unknown-player`, `not-paired`, `bye`, `not-your-match`, `round-closed` (a player, not the latest round), `bad-score` |
| `set-result` | host | Section 15. `result: null` clears a result in the latest round while neither player in the match has dropped. | `no-such-round`, `unknown-player`, `not-paired`, `bye`, `host-only`, `past-round-clear`, `dropped` (clearing a match in which a player has dropped), `bad-score` |
| `drop` | host, or the player themself | Section 16. | `unknown-player`, `host-only`, `dropped` |
| `reinstate` | host | Section 16. | `host-only`, `unknown-player`, `not-dropped` |
| `add-late` | host | Section 16. | `host-only`, `duplicate-player`, `bad-pod` (the id `host`, or a seat that is not a whole number from 1 to `Number.MAX_SAFE_INTEGER`, as `createPod` refuses it: the seat given or, with none given, the seat one past the highest held), `pod-full`, `seat-taken` (a player in the pod holds that seat) |
| `remove` | host | Only before round 1. | `host-only`, `rounds-started`, `unknown-player` |
| `set-rounds` | host | Only before round 1; 1 to 10. | `host-only`, `rounds-locked`, `bad-rounds` |
| `undo-round` | host | Section 16. | `host-only`, `nothing-to-undo`, `wrong-round` |
| `repair` | host | Section 16. | `host-only`, `no-such-round` (no round has been paired yet), `wrong-round` (`round` is not the latest round's number, whether that round was undone or never paired, as with `undo-round`), `round-complete`, then the pool errors |
| `finish` | host | The latest round is complete and no round has an open dispute. Fewer rounds than planned is fine. | `host-only`, `round-open`, `open-dispute` |
| `reopen` | host | Only a finished pod. | `host-only`, `not-finished` |

`start-round` and `undo-round` name the round they mean, so a second tap names a round that is no longer current and is refused with `wrong-round`. That stops a double post. It does not stop a host acting on an old view of the same round number, for example undoing a round that another host already undid and started again: the server's version checks do that (DATA-AND-API.md section 5; `undo-round` checks the pod's stamp).

**Notices:** `same-report` (a report agreed with the stored result), `dispute` `{ round, table }`, `stale` `{ rounds }`, `conceded` `{ round, winner }` (a drop gave a match away), `reopened` `{ round, table }` (a reinstate reopened a match), `late` `{ missed }` (rounds that count as losses).

**`POD_MESSAGES`:**

| Code | Message |
| --- | --- |
| `finished` | This pod is finished. Its standings are locked. |
| `not-finished` | This pod is not finished. |
| `host-only` | Only the host can do that. |
| `unknown-player` | That player is not in this pod. |
| `round-open` | Some results from this round are still missing. |
| `all-rounds-played` | All rounds are played. Finish the pod to lock the standings. |
| `too-few-players` | A round needs at least two players. |
| `no-such-round` | That round has not been paired. |
| `not-paired` | That player has no match in that round. |
| `bye` | A bye needs no result. |
| `bad-score` | That score does not fit a best-of-three match. |
| `not-your-match` | You can only report your own match. |
| `round-closed` | That round is over. Ask the host to change it. |
| `dropped` | That player has dropped. |
| `not-dropped` | That player has not dropped. |
| `duplicate-player` | That player is already in this pod. |
| `seat-taken` | That seat is taken. |
| `nothing-to-undo` | There is no round to undo yet. |
| `nothing-to-repair` | Nothing to repair. Every player in this round has a match. |
| `match-has-result` | That match already has a result. Clear it first. |
| `in-round` | That player already has a match this round. |
| `bad-pairs` | Those pairings must cover each open player exactly once. |
| `past-round-clear` | A finished round needs a result for every match. |
| `bad-pod` | A pod needs unique player ids, unique seats, and 1 to 10 rounds. |
| `wrong-round` | That round has already changed. Here is the latest. |
| `open-dispute` | Settle the disputed results first. |
| `round-complete` | Every match in this round has a result. Late players join next round. |
| `late-bye` | That would give a late player a bye in a round that had none. Reopen a match that has no result to make room, wait for the next round, or undo this round and start it again. |
| `rounds-locked` | The number of rounds is set once round 1 starts. |
| `bad-rounds` | A pod plays 1 to 10 rounds. |
| `rounds-started` | Round 1 has started. Drop the player instead. |
| `pod-full` | This pod holds 128 players, the most it can. |

## 13. Round 1 pairing

`pairAcross` in `pairing.ts`, called by `start-round` for round 1.
1. Players who have not dropped, in seat order.
2. With an odd count, the bye goes to the last id of `seededOrder(podSeed, 'round 1 bye', ids in seat order)`. The note is `{ kind: 'bye', why: 'first-round' }`.
3. The rest, still in seat order, split in half: with `2m` players, table `i` pairs player `i` with player `i + m`. Players near each other in pick order do not meet first.
4. Tables are numbered from 1. The bye is a match with `table: null`, `b: null`, the result `{ winner: 'a', games: { a: 2, b: 0, drawn: 0 } }`, and `reportedBy` and `dispute` null, all from the start, since nobody reports it (`report` and `set-result` refuse it with `bye`, section 12); it sits last.

## 14. Later rounds

**Input.** `pairingInput(state, r - 1, pool)`, where the pool is every player who has not dropped:
- `ids`: the pool sorted by `podStandings` after rounds 1 to `r - 1` (a player missing from the standings sorts last), then by `seededOrder(podSeed, 'lot', pool)`.
- `points`: match points so far. `byes`: byes had. `met`: times each pair has played. `noBye`: all false (repair may set it).

**Rules,** in order; an earlier rule always beats every later one:
1. A late player pulled into a round that had no bye never takes the new bye (repair only).
2. Nobody gets a second bye while someone without one can take it.
3. As few earlier meetings as possible.
4. The bye goes to the lowest-ranked player who can take it.
5. Opponents have records as close as possible: the smallest sum of squared point gaps.

Rule 3 before rule 4 is a choice (decision 54): the brief gives the bye to the lowest-ranked player without one, and here a rematch counts for more, so the bye can move up a place (note `moved-up`). A late player sorts low (missed rounds count as losses), so they often take the next bye, as is common tournament practice (decision 58).

As one number (`PAIRING_WEIGHTS`): a pair `(i, j)` costs `met * 1e9 + gap * gap`; the bye for player `i` (index into `ids`, 0 is best) costs `(noBye ? 1e15 : 0) + byes * 1e12 + (n - 1 - i) * 1e5`. Inside 128 players and 10 rounds (point gap at most 30) each rule's largest total stays below the next rule's weight, and every total is a whole number below 2^53, so plain number sums are exact. A value in `points`, `met` or `byes` that is below 0 or not a finite number reads as 0 (`pairingInput` never builds one), so every cost is from 0 to Infinity, no total is NaN, and the exact solver's walk back below always finds a partner.

**Ties.** The tie order is `seededOrder(podSeed, label, ids)` with the bye seat last. Labels: `round ${r}` for a new round and `round ${r} repair ${n}` for the nth repair of round `r`.

**Exact solver,** for up to 20 seats (players, plus one bye seat when odd): the cheapest perfect matching by dynamic programming over sets of unpaired seats, always pairing the best-ranked unpaired seat next (memo by set; at 20 seats about 10,946 sets come up). Then walk back: each unpaired seat, best-ranked first, takes the first partner in the tie order that keeps the best total.

**Search,** above 20 seats: depth-first. Each seat's partners are sorted by cost, then tie order. The bound is the sum, over the unpaired seats, of half of each one's cheapest cost: its cost with its first partner in that order, out of every other seat (the bye seat included, paired or not), fixed before the search starts. When the count is odd, choose the bye first: the bye seat takes each player in order of bye cost, then tie order. Then pair the best-ranked unpaired seat with each partner in order. Keep the first complete pairing whatever it costs, and after it only a strictly cheaper one; once one is kept, prune when cost so far plus the bound is at least the best total found. A branch is one step that takes the next seat to pair (the bye seat first, then the best-ranked unpaired seat) and tries each of its partners in turn: it counts once, however many partners it tries, and only after it passes the prune and the stop; a step that finds every seat paired is not one. Branches are counted from the very first step. Stop when a step finds `floor(SEARCH_WORK / seats)` branches already made; then `exact` is false and the round gets the note `search-cut`. Nothing is pruned or stopped before the first complete pairing, and the first descent completes one within `seats / 2` branches, so a pairing always exists, even when every pairing costs Infinity (hand-made points or meetings far past any pod's, which `pairingInput` never builds). That first pairing's bye is the one rules 1, 2 and 4 pick, and only a strictly cheaper pairing replaces it, so rules 1 and 2 hold however early the search stops; rules 3 and 4 held on every test pod, cut searches included. (With the bye seat paired last, as this section first said, 36 of 1,102 cut searches on 1,200 seeded pods of 23 to 128 players put the bye above the lowest player who could take it, though a pairing with no rematch and that player on the bye existed; with the bye first, none of 1,089 did, wave 1 build.) Past 2^53 (hand-made values only) sums round. The code keeps the bound as two numbers, the sum of the unpaired seats' finite halves, taking each pair's two halves off as it pairs them, and a count of those whose cheapest cost is Infinity, so whether such a search finishes can differ from a sum taken afresh.

**Output.** `pairSwiss` returns `pairs`, `bye` and `exact`; `pod.ts` builds the round's notes from them and the input. Each pair lists the better-ranked player first; pairs sort by that player; tables are numbered 1, 2, 3 in that order; the bye sits last. Notes: a `rematch` note for each pair that met before (`times`), then the bye note with `why`: `second-bye` if the holder had a bye; else `lowest` if the holder is the last player in `ids` with no bye and no `noBye`; else `moved-up`; then `search-cut` when the search stopped early.

## 15. Results

**`readResult(input, side)`** turns a report, told from the reporter's side, into a result seen from side `a`:

| Input | Result |
| --- | --- |
| `games { won, lost, drawn = 0 }` | Valid when all are whole numbers of at least 0, `won <= 2`, `lost <= 2`, `drawn <= 3`, not 2-2, and not all 0. The winner has more games won; equal is a draw. |
| `win`, `loss`, `draw` | A bare result (`games: null`). |
| `intentional-draw` | A draw recorded 0-0-3, `how: 'intentional-draw'`. |
| `concede { won? }` | The opponent wins, `how: 'conceded'`; 2-1 for the opponent when `won: 1`, else bare. |
| `double-loss` | `winner: 'neither'`, bare: no points for either player. |

Anything else is `null` and the action is refused with `bad-score`.

**Reports.**
- The host (`report` or `set-result`) stores the result as given, clears any dispute, and becomes `reportedBy: 'host'`.
- A player's first report is stored with `reportedBy` set to their id.
- A later player report that agrees (the same winner, and the same games or one of them bare) changes nothing, except that a bare stored result takes the game score (keeping its `how`, or taking the new one). If that player had raised the dispute, the dispute clears quietly; otherwise the notice is `same-report`.
- A later report that disagrees, from someone other than whoever stored the result, raises a dispute `{ result, by }` and changes nothing else. Notice `dispute`. The host settles it with `set-result`.
- A player who stored the result may correct it. A correction that agrees with the disputed result (the same winner, and the same games or one of them bare, as above) clears the dispute; when the correction is bare and the disputed result has a game score, the stored result takes that score (keeping the correction's `how`, or taking the disputed one's). So once the two players agree there is no dispute left, and the stored result is the same as if the correction had come first and the other report after it.
- `set-result` with `null` clears the result, `reportedBy` and the dispute, in the latest round only (`past-round-clear`) and only while neither player in the match has dropped (`dropped`), so no dropped player waits in an open match (section 23, pods property 5). To reopen a match a player gave up by dropping, the host reinstates them (section 16; the opponent first when the opponent has dropped too); to fix any other such result, the host sets the right one.

**Stale rounds.** When an accepted change alters the winner or games of a match in an earlier round, every later round is marked `stale` and the notice `stale` lists them. Nothing is re-paired by itself: the host can repair or undo the latest round, or go on.

**Disputes** block only `finish`.

## 16. Drops, late arrivals, repair, undo

**`drop { player, won? }`.** `droppedAfter` becomes the number of rounds paired so far; those rounds still count for the player. If their match in the latest round has no result, the opponent wins it (2-1 when `won: 1`, else bare), `how: 'dropped'`, reported by whoever dropped them; notice `conceded`. A bye they hold stays until a repair takes it back. Dropped players are not paired again.

**`reinstate { player }`.** Clears the drop. If they dropped in the latest round and that match is still their drop concession, it reopens (result, `reportedBy` and any dispute cleared; notice `reopened`), unless the opponent is dropped now; then the concession stands, so no dropped player waits in an open match (section 23, pods property 5). Rounds after the drop in which they have no match join `missed`; when any do, notice `late` with the player's whole `missed` list.

**`add-late { player, seat? }`.** Adds the player at the given free seat, or one past the highest seat when no seat is given (missing or `null`). A free seat is one no player in the pod holds: a dropped player keeps their seat, and a player taken out by `remove` before round 1 frees theirs, so a late player may get it. A seat that is not a whole number from 1 to `Number.MAX_SAFE_INTEGER` (9007199254740991) is refused with `bad-pod`, as in `createPod`. With no seat given, the seat one past the highest held must pass the same test, else `bad-pod` (only a pod already holding seat `Number.MAX_SAFE_INTEGER` can fail it). A seat a player holds is refused with `seat-taken`. Every round paired so far goes into `missed`, and each counts as a 0-2 loss; notice `late` when there are any. They play from the next round, or in the current one through repair.

**`remove { player }`.** Only before round 1; after that, drop.

**`undo-round { round }`.** Takes away the latest round (the number must match). Players lose `missed` entries for it, and anyone who dropped during it counts as dropped after the round before.

**`repair { round, reopen?, pullIn?, pairs? }`.** Re-pairs the open part of the latest round and leaves every other match alone. Refused when the round is complete. `null` in `reopen`, `pullIn` or `pairs` reads as left out (a `reopen` or `pullIn` that is not a list reads as empty); the server never sends it. The pool:
1. Each match given up by a drop in this round whose loser is still dropped (`droppedAfter` is `r`) and whose winner has not dropped: the match goes, the winner joins the pool, and the dropper's `droppedAfter` becomes `r - 1` (the round no longer counts for them). A concession whose loser was reinstated stays as it is (it can outlive the reinstate when the winner had dropped by then and was reinstated later).
2. Each `reopen` id names a player (`unknown-player`) with a match this round (`not-paired`). A bye or a match already taken is skipped; a match with a result is refused (`match-has-result`). The match goes; both players join the pool unless dropped (a dropped one gets `droppedAfter: r - 1`).
3. Each `pullIn` id names a player (`unknown-player`) who has not dropped (`dropped`) and missed this round (`in-round`). The round leaves their `missed` list and they join the pool.
4. An empty pool is refused: `nothing-to-repair`.
5. The round's bye, if any, goes too; its holder joins the pool unless dropped (then `droppedAfter: r - 1`).
6. Pull-ins may not take the bye when the round had none (`noBye`). Pairing input: `pairingInput(state, r - 1, pool, noBye)`.
7. Host pairs, when given, must cover every pool player exactly once, with at most one bye and a bye exactly when the pool is odd (`bad-pairs`). The host chooses who plays whom, not sides or tables: each pair is put in `pairSwiss` order (section 14, Output), the better-ranked player (by the pairing input's `ids`) first as side `a`, and the pairs sorted by that player, so any order of the same pairs gives the same round. Otherwise `pairSwiss` with the repair label. Either way, a bye for a `noBye` player refuses the repair (`late-bye`), so host pairs follow rule 1 of section 14 too.
8. New matches, in that pair order, take the freed table numbers in order, then numbers after the highest in use. Matches sort by table, the bye last. `repairs` goes up by 1. The notes are rebuilt: rematches across the whole round, then the bye note (`host` when the host paired), then `search-cut`.

**`finish` and `reopen`.** Finish locks the standings; reopen unlocks them for a late correction.

**Moving between pods** is not an engine action. Before round 1 the server can remove a player from one pod and add them to another; after round 1 of the flight it refuses.

## 17. Standings and tiebreakers

`standings.ts`. These follow the usual tournament tiebreakers.

**Entries.** `podEntries(state, upto)` reads rounds 1 to `upto` (default all). Per round, each player gets at most one entry:
- a bye: no opponent, 3 points, games 2-0-0, `kind: 'bye'`;
- a match with a result: one entry per side from `entryFor` (`kind: 'match'`); a match with no result gives nothing;
- a missed round: no opponent, 0 points, games 0-2-0, `kind: 'missed'`.

`entryFor(result, side, opp)`: 3 points for a win, 1 for a draw, 0 for a loss or a double loss. Games from the result; a bare result counts as 2-0 (win), 1-1 (draw) or 0-2 (loss or double loss).

**Numbers per player.** Exact fractions (BigInt numerator and denominator in lowest terms, compared by cross-multiplying):
- points: the sum.
- MWP: `points / (3 * entries)`, at least 33/100. No entries: 33/100.
- GWP: `(3 * games won + games drawn) / (3 * games played)`, at least 33/100. No games: 33/100.
- OMW: the average of each opponent's MWP over the player's match entries (an opponent met twice counts twice; byes and missed rounds are left out; an opponent with no entries in the map `rankEntries` is given counts as 33/100). No opponents: 33/100.
- OGW: the same with GWP.

**Order.** More points, then higher OMW, then higher GWP, then higher OGW. Players level on all four share a place and are listed in `seededOrder(lotSeed, 'lot', ids)` order. A place is one more than the number of players strictly ahead, so places run 1, 2, 2, 4.

**Rows.** `wins`, `losses`, `draws` count entries by points (a bye is a win; a missed round or a double loss is a loss); `byes`; `missed`; game totals; the four numbers rounded half up to 4 places; the exact values as `"n/d"`; `dropped`.

**`podStandings(state, upto)`** uses the pod seed for the lot. Players who dropped with no entries leave the rows and are listed in `didNotPlay`. Dropped marks and `didNotPlay` follow each player's `droppedAfter` as it is now, and "no entries" means none in rounds 1 to `upto`.

## 18. Event standings

`eventStandings(pods, eventSeed)` adds every counted round from every pod of the event (pods in flight order) per player, then ranks them by section 17 with `eventSeed` for the lot. Opponent numbers use each opponent's event totals. Players with no entries anywhere are left out. A player is marked dropped when they dropped in the last pod they appear in. The server passes the first flight's seed as `eventSeed`.

## 19. Small and large pods

- **2 players.** One table, one match, 1 round by default. The host may set more rounds; they are rematches.
- **3 players.** A bye every round. With 3 rounds each player has one bye and meets each other player once.
- **4 or 5 players.** At one table, the note `small-pod`; Swiss as usual (5 players have a bye each round).
- **One table of any size** from 2 to 120 is allowed. With 2 or more tables each needs at least 2 players (`pods-too-small`), and sizes stay inside the bounds of section 4.
- **Over 10 at a table** happens only when Cubes are short or the host sets fewer tables; the note is `pod-large`. Pairing is exact up to 20 seats and bounded above that (note `search-cut` if the search stops early).
- **Pod limits:** at most 128 players (late arrivals included) and 10 rounds, the range the pairing weights are proven for.

## 20. Determinism and the seed

- The server picks each flight's seed when it creates the flight (crypto random, 0 to 4294967295) and stores it. Staging again uses the same seed. Each pod's seed is `podSeed(flightSeed, table)`. Event standings use the first flight's seed.
- `hash32`: FNV-1a over UTF-16 code units, then the murmur3 final mix.

```ts
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
```

- ``drawNumber(seed, use, id) = hash32(`${seed >>> 0}|${use}|${id}`)``. Adding a player never changes anyone else's number.
- `seededOrder(seed, label, ids)`: a new array sorted by `drawNumber(seed, label, id)`, then by id.
- ``podSeed(flightSeed, table) = hash32(`${flightSeed >>> 0}|pod|${table}`)``.

| Use or label | Seed | Decides |
| --- | --- | --- |
| `draw` | flight | Pass order, protection line, leftovers |
| `seat` | flight | Seat order at each table |
| `cube` | flight | The last tie-break between Cubes in the count |
| `pod` | flight | Pod seeds |
| `round 1 bye` | pod | The round 1 bye |
| `round ${r}` | pod | Tie order for the pairing of round `r` |
| `round ${r} repair ${n}` | pod | Tie order for the nth repair of round `r` |
| `lot` | pod or event | Standings ties and the order of players level in standings for pairing |

- Input order does not matter: players are sorted by id inside, and any order of the same players gives the same result. Offer order matters only for preset order, bit indexes, and lists kept in offer order (tallies, count stage votes). With no locks and no featured seat, reordering the offer changes no seat, no slate and no count outcome.
- `seeded(seed)`: mulberry32, for tests only.

```ts
export function seeded(seed: number): SeededRandom {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  return { next, int, pick };
}
```

## 21. Cost limits

| Limit | Value | Where |
| --- | --- | --- |
| Players in a flight | 2 to 120 | `STAGE_LIMITS` |
| Cubes on offer | 1 to 12 | `STAGE_LIMITS` |
| Priority | 0 to 3 | `STAGE_LIMITS` |
| Players in a pod | up to 128 | `MAX_POD_PLAYERS` |
| Rounds in a pod | 1 to 10 | `MAX_ROUNDS` |
| Exact pairing | up to 20 seats | `EXACT_LIMIT` |
| Search work | 400,000 branch-seats | `SEARCH_WORK` |

**Work.** The avoid table is `C * 2^C` steps (49,152 at 12 Cubes). `lineupDeficits` checks each set of `k` Cubes holding the presets at `2^k` subsets each (the worst, 8 of 12, is 495 sets times 256); only the alternatives call it. The count runs at most `4 * C + 4` stages, and the draw check of section 5 runs it at most `C` more times, stopping at the first draw that changes the slate (exclusions on 0 votes and elections whose order moves no vote need none, and neither does a surplus flip with no preset on either side). Finding the draws reads each count stage once, comparing at most `C` Cubes with every stage before it, so at most `C * (4 * C + 4)^2 / 2` comparisons (16,224 at 12 Cubes); `surplusLater`, which asks whether an election draw needs a count, walks at most the `4 * C + 4` stages after that draw; and the misses read each draw's Cubes once. `fitSizes` tries at most `hi - lo + 1` sizes per table. Seating does one matching search per seat taken, each at most players times tables. Alternatives run `lineupDeficits` once, count once more and stage the night up to 2 more times (with alternatives off). Standings are linear in entries.

**Measured** on a Mac with Node 22 (one call, after warm-up, `readNight` included):

| Night | Alternatives on | Alternatives off |
| --- | --- | --- |
| 120 players, 12 Cubes (the slowest shape seen with alternatives off) | about 1.7 ms | about 1.5 ms |
| 64 players, 12 Cubes (8 tables, the slowest shape seen with alternatives on) | 3.2 to 3.8 ms | about 0.6 ms |
| 72 players, 12 Cubes | about 1.8 ms | about 0.4 ms |
| 24 players, 6 Cubes | about 0.13 ms | about 0.07 ms |
| 10 or 12 players, 4 Cubes | about 0.1 ms | about 0.04 ms |

The draw check (section 5, added 2026-12-10) left these nights the same within noise. Its worst case, a chain of draw ties at one table that uses all `C` counts, added about 0.2 ms at 120 players and 12 Cubes (about 0.66 to 0.86 ms with alternatives on, 0.30 to 0.50 ms off) and about 0.1 ms at 24 players. Reading drawn Cubes in every tie and at elections (later on 2026-12-10) left every night above the same within noise (each within 0.05 ms of the engine before it, on a machine under load), and so the tie chain. A chain of six elections on the draw at 7 tables, 120 players and 12 Cubes, which uses all `C` counts through election draws, added about 0.06 ms (0.71 to 0.80 ms with alternatives off, 1.51 to 1.64 ms on). Checking surplus draws (later on 2026-12-10) left every night above the same within noise, and so the chains; the same chain with its first Cube preset, which reaches the cap through election and surplus draws, takes about what the election chain takes (0.81 to 1.01 ms with alternatives off, 1.54 to 1.80 ms on, on a machine under load).

The first call in a fresh process (120 players, alternatives off) took about 7 to 8 ms; a Worker isolate may pay that once. 300 random nights of 2 to 40 players and 300 of 12 to 80 players took at most about 3 ms each with alternatives on. Pairing (remeasured 2026-12-10: one round's `pairSwiss` or `start-round`, warm, the least of 7 to 9 runs, on pods played out with random results and a few drops): 20 players about 2.0 to 2.3 ms in every round (exact). At 40 to 128 players the search runs, is cut short in most rounds, and costs what the round's records make it: per size and round, the median over 4 to 6 pods ran from under 1 ms to about 4.6 ms in rounds 2 to 10, and single pods took up to about 6 ms (120 players in rounds 6 and 9, 96 players in rounds 3 and 8). Round 10 alone, which an earlier figure of 1.7 to 2.7 ms measured, takes about 1.7 to 3.1 ms at the median. So a big pod's `start-round` (or a `repair` the engine pairs) is the server's heaviest engine call, not staging; DATA-AND-API.md section 9 times whole requests. The prototype property scripts (1,500 random nights and 400 random pods) ran in about 2 s in all, process start included. This was not measured inside a Worker, and a Worker or a phone may be several times slower.

The server already stages with `{ alternatives: false }`. Of the check and fix tools (section 11) it runs only `editSeating`, for `edit-seating` and, at fire, to take out players who left, and `checkStaging`, when it fires a staged flight; both cost less than a staging (on a 120-player, 12-Cube night, `checkStaging` took about 0.2 ms where `stageFlight` took about 0.7). The host page prices alternatives and runs the other tools in the browser (DATA-AND-API.md section 6). If a Worker still passes its CPU limit, Cloudflare answers with its own error page, and DATA-AND-API.md section 9 says what pages do. The next step is Workers Paid (DATA-AND-API.md section 13, step 9), and for a big pod's pairing it is the only one. For staging, a later stage can then make the staging on the host's device and have the server check it with `checkStaging`, as fire already does for a staged flight.

**Hard bounds on every loop:** the count `4 * C + 4` stages, its preset stage included; the draw check `C` extra counts, and its search for draws one pass over the count's stages, each comparing at most `C` Cubes with the stages before it, and `surplusLater` the `4 * C + 4` stages after one election draw; `planSizes` `k` steps; `fitSizes` `hi - lo + 1` sizes per table; swaps `n * n + 1`; matching searches walk at most the tables once each; the pairing search `floor(SEARCH_WORK / seats)` branches, or `seats / 2` when that is more, since its first descent always finishes (only past 894 seats, beyond any pod); the exact solver one memo entry per set; `floorDiv` 4 corrections each way; `gcd` 200 steps. Pod actions loop over players, rounds and matches. `repair` also walks each entry of its `reopen`, `pullIn` and `pairs` lists once, and `readNight` walks the locks, the slate and each ballot; that work is linear in the lists the caller passes. The engine does not cap their length; the server's shape rules hold every array a request carries to at most 128 items (DATA-AND-API.md section 7).

## 22. Worked examples

These are test fixtures. Each module's own test file uses the ones for its module (section 3, Tests), and `tests/drafts/examples.test.ts` runs every one end to end through the public exports. Every expected value below came from running the prototypes (kept out of the repo in `.notes/scratch/spec-engine/`, with this revision's rules in `.notes/scratch/revise/proto/` and the 2026-12-09 amendment's in `.notes/scratch/amend/proto/`), not from hand.

Notation:
- Cubes: `A` Arcana, `B` Bramble, `C` Cinder, `D` Drift, `L` Lantern, `T` Thicket (S18's `E` and `F` need no names). Ids are the letters; names are only for words.
- "a1 to a9: A, avoid B" means nine players `a1` to `a9`, each with ranking `[A]`, avoid `[B]`, priority 0. "B > A" is the ranking `[B, A]`. "no ballot" is `ballot: null`. Player names equal their ids.
- Count votes are micro-votes (1 vote is 1000000). A stage lists votes, then the action.
- Tables list players in seat order. Totals list only groups above 0; `fewest` is `fewestAvoided`.
- Every fixture also passes `checkStaging(input, r.seating, r)` with no blocks and no warnings.
- `lineupBy` is `vote` in every staging fixture except `host` in S2b, S3b, S7 and S12b, `tie` in S4, S14 and S16, and `no-ballots` in S11 and S15.

The plan table in section 4 is the fixture for `defaultPodCount` and `planSizes`.

### 22.1 Staging

**S1. Two Cubes, sizes move for avoid marks.** Seed 7. Offer A, B. a1 to a9: A, avoid B. b1 to b7: B > A.
- Plan: 2 tables, `aim-eight`, planned 8/8, sizes 9/7, bounds 6 to 10.
- Count: quota 8000000, valid 16. Stage 1: A 9000000, B 7000000; fill A, B.
- Table 1 Arcana: a4 a8 a5 a9 a7 a3 a2 a1 a6. Table 2 Bramble: b3 b5 b2 b1 b7 b4 b6.
- Totals: first 16; avoided 0, fewest 0. Alternatives: none.
- Notes: `sizes-moved-for-avoids` (host) `cubes` A, B.

**S2. The vote picks the slate; the host sees the one with fewer avoided seats.** Seed 11. Offer A, B, C. a1 to a11: A > C, avoid B. b1 to b5: B > A > C.
- Plan: 2 tables, planned 8/8, sizes 10/6.
- Count: quota 8000000, valid 16. Stage 1: A 11000000, B 5000000, C 0; elect A. Stage 2: the same votes; surplus A 3000000 of 11000000. Stage 3: A 8000003, B 5000000, C 2999997; exclude C (fewest votes). Stage 4: A 8000003, B 5000000, exhausted 2999997; fill B. Runners-up: C.
- Table 1 Arcana: a10 a5 a9 a1 a6 a11 a7 a4 a3 a8. Table 2 Bramble: b4 b1 b5 b3 b2 a2.
- Totals: first 15, unranked 1; avoided 1, fewest 1.
- Alternatives: `fewer-avoids` A, C (out B, in C): first 8, avoided 0, unranked 0. (The runner-up is the same slate, so it is not listed twice.)
- The `fewer-avoids` count (section 5, not returned): `lineupDeficits` gives A, B 1; A, C 0; B, C 1, so `M` is 0 and the family is {A, C}. Stage 1: A 11000000, B 5000000, C 0; exclude B (`avoids`). Stage 2: A 16000000, C 0; fill A, C. Runners-up: B.
- Notes: `sizes-moved-for-avoids` (host) `cubes` A, B; `forced-avoid` (host) a2, `counts` 1; `fewer-avoids-lineup` (host) `cubes` C, B, `counts` 1, 1, 0, 15, 8.
- Rows: a2 table 2, seat 6, Bramble, rank 0, avoided, carry 1, `forced-avoid`, line 16; misses: A rank 1 `full` by `draw`, wanted 11, open 10; C rank 2 `not-running` by `votes`. b1 table 2, seat 2, rank 1, carry 0, `first-choice`.
- With alternatives off: the same seats, rows and totals, no alternatives, and the notes without `fewer-avoids-lineup`.

**S2b. S2 after the host switches.** S2 with `lineup: ['A', 'C']` (the `fewer-avoids` slate).
- Plan: 2 tables, `host-lineup`, planned 8/8, sizes 8/8. Count: none.
- Table 1 Arcana: a5 a9 a1 a6 a11 a7 a3 a8. Table 2 Cinder: a10 b4 b1 b5 b3 a4 b2 a2.
- Totals: first 8, second 3, third 5; avoided 0, fewest 0, which is S2's price for the alternative. Alternatives and notes: none.
- Rows: b1 table 2, seat 3, Cinder, rank 3, carry 1, `later-choice`; misses: B rank 1 `not-running` by `host`; A rank 2 `full`, `earlier-pass`, wanted 5, open 0. a10 table 2, seat 1, rank 2, carry 1, `later-choice`, misses A rank 1 `full` by `draw`, wanted 11, open 8.

**S3. Forced avoided seats, and a slate with fewer.** Seed 3. Offer A, B, C. a1 to a12: A, avoid B. Xan: B, avoid A and C. n1, n2, n3: no ballot.
- Plan: 2 tables, planned 8/8, sizes 10/6.
- Count: quota 6500000, valid 13. Stage 1: A 12000000, B 1000000, C 0; elect A. Stage 2: the same votes; surplus A 5500000 of 12000000. Stage 3: A 6500004, B 1000000, C 0, exhausted 5499996; exclude C (fewest votes). Stage 4: A 6500004, B 1000000, exhausted 5499996; fill B. Runners-up: C.
- Table 1 Arcana: a12 a5 a10 a4 a11 a1 a6 a8 a7 a9. Table 2 Bramble: n1 n2 a2 a3 Xan n3.
- Totals: first 11, unranked 2, no ballot 3; avoided 2, fewest 2.
- Alternatives: `fewer-avoids` A, C (out B, in C): first 8, avoided 1, unranked 5. (The runner-up is the same slate.)
- The `fewer-avoids` count: `lineupDeficits` gives A, B 2; A, C 1; B, C 2, so `M` is 1 and the family is {A, C}. Stage 1: A 12000000, B 1000000, C 0; exclude B (`avoids`). Stage 2: A 12000000, C 0, exhausted 1000000; fill A, C. Runners-up: B.
- Notes: `avoids-all-but-one` (host) Xan; `sizes-moved-for-avoids` (host) `cubes` A, B; `forced-avoid` (host) a2, a3, `counts` 2; `fewer-avoids-lineup` (host) `cubes` C, B, `counts` 1, 2, 1, 11, 8.
- Rows: a2 table 2, seat 3, Bramble, rank 0, avoided, carry 1, `forced-avoid`, line 15, misses A rank 1 `full` by `draw`, wanted 12, open 10. a3 table 2, seat 4, the same with line 16. Xan table 2, seat 5, rank 1, carry 0, `first-choice`. n1 table 2, seat 1, carry 0, `no-ballot`.

**S3b. S3 after the host switches.** S3 with `lineup: ['A', 'C']`.
- Plan: 2 tables, `host-lineup`, planned 8/8, sizes 8/8. Count: none.
- Table 1 Arcana: a12 a10 a4 a11 a1 a6 a7 a9. Table 2 Cinder: a5 n1 n2 a2 a8 a3 Xan n3.
- Totals: first 8, unranked 5, no ballot 3; avoided 1, fewest 1, which is S3's price for the alternative. Alternatives: none.
- Notes: `avoids-all-but-one` (host) Xan; `forced-avoid` (host) Xan, `counts` 1.
- Row Xan: table 2, seat 7, Cinder, rank 0, avoided, carry 1, `avoids-all-running`; misses: B rank 1 `not-running` by `host`.

**S4. One table, an exact tie.** Seed 4. Offer A, B. a1 to a3: A > B. b1 to b3: B, avoid A.
- Plan: 1 table, `one-table`, planned 6, sizes 6.
- Count: quota 6000000. Stage 1: A 3000000, B 3000000; exclude A (tie B and A by `avoids`: three players marked Arcana, nobody marked Bramble). Stage 2: B 6000000; fill B.
- Table 1 Bramble: a1 b3 b1 b2 a2 a3.
- Totals: first 3, second 3.
- Alternatives: `runner-up` A (out B, in A): first 3, avoided 3, unranked 3. No `fewer-avoids`: Bramble already has the fewest avoided seats.
- Rows: a1 seat 1, rank 2, carry 0, `later-choice`, misses A rank 1 `not-running` by `avoids`. b1 seat 3, rank 1, carry 0, `first-choice`.
- One ballot does not change this night: with b1's mark taken away Bramble still runs. With all three marks taken away the tie goes to the draw, and Arcana runs. One mark alone is enough to settle the tie: with only b1's mark, Bramble runs. So one ballot's marks can move a slate, but only by settling an exact tie (decision 8, property 13).

**S5. One table, an avoid mark does not veto.** Seed 5. Offer A, B, C. a1 to a7: A > B > C. Xan: C, avoid A and B.
- Plan: 1 table, planned 8, sizes 8.
- Count: quota 8000000. Stage 1: A 7000000, B 0, C 1000000; exclude B (fewest votes). Stage 2: A 7000000, C 1000000; exclude C (fewest votes). Stage 3: A 7000000, exhausted 1000000; fill A. Runners-up: C, B.
- Table 1 Arcana: Xan a6 a1 a7 a4 a5 a2 a3.
- Totals: first 7, unranked 1; avoided 1, fewest 1.
- Alternatives: `fewer-avoids` C (out A, in C): first 1, avoided 0, unranked 0. (The runner-up is the same slate, so it is not listed twice.)
- The `fewer-avoids` count: one table, so `lineupDeficits` gives A 1, B 1, C 0; `M` is 0 and the family is {C}. Stage 1: A 7000000, B 0, C 1000000; exclude B (`avoids`). Stage 2: A 7000000, C 1000000; exclude A (`avoids`). Stage 3: C 8000000; fill C. Runners-up: A, B.
- Notes: `avoids-all-but-one` (host) Xan; `forced-avoid` (host) Xan, `counts` 1; `fewer-avoids-lineup` (host) `cubes` C, A, `counts` 1, 1, 0, 7, 1.
- Rows: Xan seat 1, rank 0, avoided, carry 1, `avoids-all-running`, misses C rank 1 `not-running` by `votes`. a1 seat 3, rank 1, carry 0, `first-choice`.

**S6. Priority at a full table.** Seed 6. Offer A, B. Pia: A > B, priority 1. a1 to a10: A > B. b1 to b5: B > A.
- Plan: 2 tables, planned 8/8, sizes 8/8.
- Count: quota 8000000. Stage 1: A 11000000, B 5000000; fill A, B.
- Table 1 Arcana: a2 Pia a3 a1 a9 a5 a4 a10. Table 2 Bramble: a6 b1 b3 a7 a8 b4 b5 b2.
- Totals: first 13, second 3.
- Rows: Pia table 1, seat 2, rank 1, carry 0, `first-choice`. a6, a7, a8 at table 2, seats 1, 4, 5, rank 2, carry 1, `later-choice`, misses A rank 1 `full` by `draw`, wanted 11, open 8. b1 table 2, seat 2, `first-choice`.

**S7. Featured seat and a lock.** Seed 8. Offer A, B, C. Fay: A > B, featured at C. Gus: A, avoid B, locked to B. p1 to p6: A > B > C. q1 to q6: B > A.
- Plan: 2 tables, planned 6/8 (table 1, table 2), sizes 6/8.
- Count: quota 7000000, valid 14. Stage 1: A 8000000, B 6000000, C 0; preset C, B. Runners-up: A.
- Table 1 Cinder: Fay p2 p4 p1 p3 p6. Table 2 Bramble: p5 q6 q1 q5 q4 Gus q2 q3.
- Totals: first 6, second 1, third 5, unranked 2; avoided 1, fewest 1. Alternatives: none.
- Notes: `presets-took-lineup` `cubes` C, B; `forced-avoid` (host) Gus, `counts` 1; `lock-on-avoided` (host) Gus.
- Rows: Fay table 1, seat 1, rank 0, carry 1, `featured`, no misses. Gus table 2, seat 6, rank 0, avoided, carry 1, `locked`, no misses.

**S8. Three players.** Seed 9. Offer A, B. Ada: B > A. Bo: A. Cy: B.
- Plan: 1 table, planned 3, sizes 3.
- Count: quota 3000000. Stage 1: A 1000000, B 2000000; exclude A. Stage 2: B 2000000, exhausted 1000000; fill B.
- Table 1 Bramble: Bo Ada Cy. Totals: first 2, unranked 1.
- Alternatives: `runner-up` A: first 1, avoided 0, unranked 1. Notes: `small-pod` counts 3.
- Row Bo: seat 1, rank 0, carry 0, `unranked`, misses A rank 1 `not-running` by `votes`. Arcana, the only Cube Bo ranked, sat out, so Bo's priority stays 0 (section 9, carry rule 2).

**S9. Twenty players, two avoided seats are the fewest.** Seed 20. Offer A, B, C. a1 to a10: A, avoid B and C. b1 to b10: B > C.
- Plan: 3 tables, planned 8/6/6, sizes 8/6/6.
- Count: quota 6666666, valid 20. Stage 1: A 10000000, B 10000000, C 0; fill A, B, C.
- Table 1 Arcana: a10 a9 a2 a7 a3 a5 a8 a6. Table 2 Bramble: b1 b9 b4 b7 b2 b5. Table 3 Cinder: a1 b6 b8 b3 a4 b10.
- Totals: first 14, second 4, unranked 2; avoided 2, fewest 2.
- Notes: `count-edge` (host) counts 3, 2, 3; `avoids-all-but-one` (host) a1, a10, a2, a3, a4, a5, a6, a7, a8, a9; `forced-avoid` (host) a1, a4, counts 2.
- Rows: a1 table 3, seat 1, rank 0, avoided, carry 1, `forced-avoid`, line 19; a4 table 3, seat 5, the same with line 20. Both miss A rank 1 `full` by `draw`, wanted 10, open 8.

**S10. Fourteen players, 8 and 6.** Seed 14. Offer A, B. a1 to a7: A. b1 to b7: B.
- Plan: 2 tables, planned 8/6, sizes 8/6.
- Count: quota 7000000. Stage 1: A 7000000, B 7000000; fill B, A (the draw orders the tie, so Bramble is table 1).
- Table 1 Bramble: b6 b5 b1 a2 b3 b4 b2 b7. Table 2 Arcana: a4 a1 a6 a7 a5 a3.
- Totals: first 13, unranked 1. Row a2: table 1, seat 4, rank 0, carry 1, `unranked`, misses A rank 1 `full` by `draw`, wanted 7, open 6.

**S11. No ballots.** Seed 21. Offer A, B, C. n1 to n8: no ballot.
- Plan: 1 table, planned 8.
- Count: quota 1, valid 0. Stage 1: all 0; exclude B (tie A, C, B by `draw`). Stage 2: exclude C (tie A, C by `draw`). Stage 3: fill A.
- Table 1 Arcana: n5 n2 n6 n1 n8 n3 n4 n7. Totals: no ballot 8.
- Alternatives: `runner-up` C: first 0, avoided 0, unranked 0. Notes: `no-ballots`.

**S12. One table, Lantern or Thicket.** Seed 12. Offer L, T. Ana, Ben, Dov, Fox, Gil: L > T. Cal, Eve: L. Hal: T, avoid L.
- Count: quota 8000000, valid 8. Stage 1: L 7000000, T 1000000; exclude T (fewest votes). Stage 2: L 7000000, exhausted 1000000; fill L. Runners-up: T.
- Table 1 Lantern: Dov Cal Ana Ben Eve Gil Hal Fox.
- Totals: first 7, unranked 1; avoided 1, fewest 1.
- Alternatives: `fewer-avoids` T (out L, in T): first 1, avoided 0, unranked 2. (The runner-up is the same slate.)
- The `fewer-avoids` count: `lineupDeficits` gives L 1, T 0, so `M` is 0 and the family is {T}. Stage 1: L 7000000, T 1000000; exclude L (`avoids`). Stage 2: T 6000000, exhausted 2000000; fill T. Runners-up: L.
- Notes: `forced-avoid` (host) Hal, `counts` 1; `fewer-avoids-lineup` (host) `cubes` T, L, `counts` 1, 1, 0, 7, 1.
- Rows: Hal seat 7, rank 0, avoided, carry 1, `avoids-all-running`, misses T rank 1 `not-running` by `votes`. Ana seat 3, rank 1, carry 0, `first-choice`. Cal seat 2, rank 1, carry 0, `first-choice`.
- One mark does not move the night: with Hal's mark taken away, Lantern still runs. The rule the owner turned down in section 25 question 2, fewest avoided seats first, would run Thicket: first 1, second 5, unranked 2, avoided 0. Here that slate is the host's alternative, one action away.

**S12b. S12 with the host's slate.** S12 with `lineup: ['L']`.
- Plan: 1 table, `host-lineup`, planned 8, sizes 8. Count: none.
- Table 1 Lantern: Dov Cal Ana Ben Eve Gil Hal Fox. Totals: first 7, unranked 1; avoided 1, fewest 1. Alternatives: none.
- Notes: `forced-avoid` (host) Hal, `counts` 1.
- Row Hal: seat 7, rank 0, avoided, carry 1, `avoids-all-running`, misses T rank 1 `not-running` by `host`.

**S13. Carry after a long-shot first choice.** Seed 13. Offer A, B, C. a1 to a6: A > B. Zed: C > A. Yan: B > A.
- Count: quota 8000000. Stage 1: A 6000000, B 1000000, C 1000000; exclude B (tie C and B by `draw`). Stage 2: A 7000000, C 1000000; exclude C. Stage 3: A 8000000; fill A.
- Table 1 Arcana: a5 Zed a1 Yan a3 a4 a6 a2. Totals: first 6, second 2.
- Alternatives: `runner-up` C: first 1, avoided 0, unranked 7. Notes: none (the draw tie held no running Cube; also: with Cinder out in Bramble's place, Arcana still runs).
- Rows: Zed seat 2, rank 2, carry 0, misses C rank 1 `not-running` by `votes`. Yan seat 4, rank 2, carry 0, misses B rank 1 `not-running` by `votes`. a1 seat 3, carry 0, `first-choice`. Zed and Yan each sit at the best Cube they ranked that ran, so their long shots earn no priority (section 9).

**S14. One table, a tie only the draw settles.** Seed 15. Offer A, B. Ana, Ben: A. Cal, Dov: B.
- Count: quota 4000000. Stage 1: A 2000000, B 2000000; exclude B (tie A and B by `draw`). Stage 2: A 2000000, exhausted 2000000; fill A.
- Table 1 Arcana: Ben Ana Cal Dov. Totals: first 2, unranked 2.
- Alternatives: `runner-up` B: first 2, avoided 0, unranked 2.
- Notes: `small-pod` `counts` 4; `lineup-by-draw` (host) `cubes` A, B.
- Rows: Cal seat 3, rank 0, carry 0, `unranked`, misses B rank 1 `not-running` by `draw`. Ana seat 2, carry 0, `first-choice`.

**S15. One table, nobody ranks a Cube.** Seed 2. Offer A, B. Mia: ranks nothing, avoid A. Ned: ranks nothing, avoid B. n1 to n4: no ballot.
- Plan: 1 table, `one-table`, planned 6, sizes 6.
- Count: quota 1, valid 0. Stage 1: A 0, B 0; exclude A (tie B and A by `draw`: one mark each). Stage 2: B 0; fill B. Runners-up: A.
- Table 1 Bramble: n4 Ned n1 Mia n3 n2.
- Totals: no ranking 2, no ballot 4; avoided 1, fewest 1.
- Alternatives: `runner-up` A (out B, in A): first 0, avoided 1, unranked 0. No `fewer-avoids`: either Cube puts one player on a Cube they marked.
- Notes: `no-ballots`; `forced-avoid` (host) Ned, `counts` 1.
- Rows: Ned seat 2, rank 0, avoided, carry 1, `avoids-all-running`, no misses. Mia seat 4, rank 0, carry 0, `no-ranking`.

**S16. One table, a draw settles a tie, and a player sits at a Cube they marked.** Seed 4. Offer A, B. a1 to a3: A > B. b1 to b3: B. c1: ranks nothing, avoid A. c2: ranks nothing, avoid B.
- Plan: 1 table, `one-table`, planned 8, sizes 8.
- Count: quota 6000000, valid 6. Stage 1: A 3000000, B 3000000; exclude B (tie A and B by `draw`: one mark each). Stage 2: A 3000000, exhausted 3000000; fill A. Runners-up: B.
- Table 1 Arcana: c2 a1 b3 b1 b2 a2 a3 c1.
- Totals: first 3, unranked 3, no ranking 2; avoided 1, fewest 1. `lineupBy`: `tie`.
- Alternatives: `runner-up` B (out A, in B): first 3, avoided 1, unranked 0. No `fewer-avoids`: either Cube puts one player on a Cube they marked.
- Notes: `lineup-by-draw` (host) `cubes` A, B; `forced-avoid` (host) c1, `counts` 1.
- Rows: c1 seat 8, rank 0, avoided, carry 1, `avoids-all-running`, no misses. b1 seat 4, rank 0, carry 0, `unranked`, misses B rank 1 `not-running` by `draw`. a1 seat 2, rank 1, carry 0, `first-choice`.

**S17. Seats held for players with nowhere else to go.** Seed 5. Offer A, B. a1 to a6: A, avoid B. b1 to b10: A > B.
- Plan: 2 tables, `aim-eight`, planned 8/8, sizes 8/8, bounds 6 to 10.
- Count: quota 8000000, valid 16. Stage 1: A 16000000, B 0; fill A, B.
- Table 1 Arcana: a6 a1 a4 b2 a5 a2 a3 b10. Table 2 Bramble: b7 b1 b4 b3 b9 b6 b8 b5.
- Totals: first 8, second 8. Alternatives and notes: none.
- Rows: b8 table 2, seat 7, rank 2, carry 1, `later-choice`, misses A rank 1 `held`, `wanted` and `open` null (the guard kept Arcana's open seats for a1 to a6). b7 table 2, seat 1, rank 2, carry 1, `later-choice`, misses A rank 1 `full` by `draw`, wanted 16, open 8.

**S18. One mark moves the slate, with no `avoids` tie note.** Seed 1657622685. Offer A, B, C, D, E, F. p01: F > D > B, avoid E. p02: D > B > F, avoid E. p03: C, avoid F and B. p04: D > C > F, priority 1. p05: no ballot. p06: A > B > E > F. p07: D > C > F > B > A > E. p08: A > E > D > B > C, avoid F. p09: ranks nothing, avoid B. p10: C > D > A > F > E, avoid B. p11: no ballot. p12: B > D > E, avoid C and F, priority 3. p13: D, avoid F and E. p14: no ballot. p15: C > E, avoid A and B, priority 3. p16: D > F > B > A > E > C. p17: A > E > B > D > C. p18: E > D. p19: ranks nothing. p20: F > B, avoid E and A. p21: C > D > B > A > E, avoid F. p22: A > E > B, avoid F and D. p23: C > B > F, avoid E. p24: ranks nothing, avoid D, priority 3. p25: F > A > B > D > E > C. p26: B > A, priority 3. p27: E > C, avoid F and B. p28: B, avoid D. p29: A > F > C > D > E. p30: ranks nothing, avoid C.
- Plan: 4 tables, `aim-eight`, planned 8/8/8/6, sizes 8/8/8/6, bounds 6 to 10.
- Count: quota 5750000, valid 23; marks A 2, B 5, C 2, D 3, E 5, F 7. Stage 1: A 5000000, B 3000000, C 5000000, D 5000000, E 2000000, F 3000000; exclude E. Stage 2: C and D hold 6000000 each, level at every stage so far; elect C (2 marks to D's 3). Stage 3: elect D. Stage 4: surplus C 250000 of 6000000. Stage 5: surplus D 250000 of 6000000. Stage 6: B 3124998, F 3124998; exclude F (tie B and F by `earlier-count`: F had 3000000 to B's 3083332 at stage 5). Stage 7: fill A, B.
- Tables: C, D, A, B, in table order. Seats are not part of this fixture. Totals: first 18, second 5, no ranking 4, no ballot 3; avoided 0, fewest 0. Alternatives: `runner-up` F (out B, in F): first 18, avoided 0, unranked 1. Notes: none. `lineupBy`: `vote`.
- Then p24 drops their mark on D, leaving D 2 marks. Stage 2 elects D by the draw (level on votes and on marks), stage 3 elects C, the two surpluses move in the other order, and at stage 6 B and F are level again at 3124998, but the `earlier-count` tie now goes the other way (B had 3041666 to F's 3124998 at stage 5): exclude B; fill A, F. Tables: D, C, A, F. Totals: first 18, second 4, unranked 1, no ranking 4, no ballot 3; avoided 0, fewest 0. Alternatives: `runner-up` B (out F, in B): first 18, avoided 0, unranked 0. Notes: `lineup-by-draw` (host) `cubes` D, C (the draw that elected D before C also moved D's surplus first; counted with C elected first, B runs, section 5). Both stagings pass `checkStaging` clean.
- Property 13 (section 23): the two counts first differ at stage 2, which the first count decided by marks between C and D, and D is the Cube whose marks changed. No exclusion in either count has an `avoids` tie note, so a test that looks only at those notes misses this move.

### 22.2 Refusals

Base: seed 1, offer A, B, p1 to p8: A > B.

| Case | Change from the base | Error |
| --- | --- | --- |
| R1 | `podCount: 2.5` | `bad-pod-count` |
| R2 | `podCount: 3` | `too-few-cubes` |
| R3 | `lineup: ['A']`, p1 locked to B | `lock-outside-lineup` |
| R4 | p1 locked to A, p2 locked to B (one table) | `locks-need-pods` |
| R5 | offer A, B, C, D, L and `podCount: 5` | `pods-too-small` |
| R6 | p1 to p12, `podCount: 2`, p1 to p8 locked to A | `locks-overfill` |
| R7 | `seed: -1` | `bad-seed` |

### 22.3 Words

From the fixtures above, with Cube names from the notation, player names equal to ids, and `facts` from each staging (its `lineupBy`; for S6b, the check's):

| Fixture | Output | Text |
| --- | --- | --- |
| S1 | summary | 16 of 16 players got their first choice. |
| S1 | note | Pod sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble). |
| S2 | summary | 15 of 16 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these pods allow. |
| S2 | notes | Pod sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble). / a2 sits at a Cube they marked to avoid. No seat plan with these Cubes does better. / With Cinder in place of Bramble, 0 players would sit at a Cube they marked to avoid (1 now) and 8 would get their first choice (15 now). You can switch to that slate. |
| S2 | a2 player | You are at Bramble, a Cube you marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked, and other players were ahead of you in line. |
| S2 | a2 host | a2 is at Bramble, a Cube a2 marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked; a2 was 16th in line. |
| S2 | b1 player | You got your first choice, Bramble. |
| S2b | summary | 8 of 16 players got their first choice, 3 their second and 5 a later choice. |
| S2b | b1 player | You got your third choice, Cinder. The host chose the Cubes, and Bramble is not one of them. Arcana filled with players who ranked it higher. |
| S2b | a10 player | You got your second choice, Cinder. Arcana had 8 open seats for 11 players, and the draw went to others. |
| S3 | summary | 11 of 16 players got their first choice, 2 a Cube they did not rank and 3 ranked nothing. 2 sit at a Cube they marked to avoid, the fewest these pods allow. |
| S3 | notes | Xan marked every Cube but one to avoid. / Pod sizes moved from the plan so fewer players sit at Cubes they avoid (Arcana and Bramble). / a2 and a3 sit at a Cube they marked to avoid. No seat plan with these Cubes does better. / With Cinder in place of Bramble, 1 player would sit at a Cube they marked to avoid (2 now) and 8 would get their first choice (11 now). You can switch to that slate. |
| S3 | a2 player | You are at Bramble, a Cube you marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked, and other players were ahead of you in line. |
| S3 | Xan player | You got your first choice, Bramble. |
| S3 | n1 player | You sent no ranking, so you took an open seat at Bramble. |
| S3b | summary | 8 of 16 players got their first choice, 5 a Cube they did not rank and 3 ranked nothing. 1 sits at a Cube they marked to avoid, the fewest these pods allow. |
| S3b | Xan player | You are at Cinder. You marked every Cube that runs to avoid. |
| S3b | Xan host | Xan is at Cinder. Xan marked every Cube that runs to avoid. |
| S4 | a1 player | You got your second choice, Bramble. Arcana tied for a pod and lost the tiebreak. |
| S4 | a1 host | a1 got a second choice, Bramble. Arcana tied for a pod and lost the tie on avoid marks. |
| S5 | summary | 7 of 8 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these pods allow. |
| S5 | note | With Cinder in place of Arcana, 0 players would sit at a Cube they marked to avoid (1 now) and 1 would get their first choice (7 now). You can switch to that slate. |
| S5 | Xan player | You are at Arcana, a Cube you marked to avoid. Arcana won the vote for the only pod. |
| S5 | Xan host | Xan is at Arcana, a Cube Xan marked to avoid. Arcana won the vote for the only pod. |
| S6 | a6 player | You got your second choice, Bramble. Arcana had 8 open seats for 11 players, and the draw went to others. |
| S6 | Pia host | Pia got a first choice, Arcana. |
| S7 | note | Featured and placed players fix the Cube at every pod (Cinder and Bramble), so the vote did not pick any Cube. |
| S7 | Fay player | The host featured you at pod 1 with Cinder. |
| S7 | Gus host | Gus is placed at Bramble. |
| S7 | p5 player | You got your second choice, Bramble. The host chose the Cubes, and Arcana is not one of them. |
| S8 | Bo player | You are at Bramble, a Cube you did not rank. Arcana did not get enough votes to run. |
| S9 | count-edge | One player fewer would make 2 pods. |
| S9 | a1 player | You are at Cinder, a Cube you marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked, and other players were ahead of you in line. |
| S9 | a1 host | a1 is at Cinder, a Cube a1 marked to avoid. No seat plan for the Cubes that run could keep everyone off Cubes they marked; a1 was 19th in line. |
| S9 | b6 player | You got your second choice, Cinder. Bramble had 6 open seats for 10 players, and the draw went to others. |
| S10 | a2 player | You are at Bramble, a Cube you did not rank. You ranked only 1 Cube. Arcana had 6 open seats for 7 players, and the draw went to others. |
| S10 | a2 host | a2 is at Bramble, a Cube a2 did not rank. a2 ranked only 1 Cube. Arcana had 6 open seats for 7 players, and the draw went to others. |
| S11 | summary | 0 of 8 players got their first choice and 8 ranked nothing. |
| S11 | note | Nobody ranked a Cube, so the Cubes that run came from avoid marks and the draw. |
| S12 | summary | 7 of 8 players got their first choice and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid, the fewest these pods allow. |
| S12 | note | With Thicket in place of Lantern, 0 players would sit at a Cube they marked to avoid (1 now) and 1 would get their first choice (7 now). You can switch to that slate. |
| S12 | Hal player | You are at Lantern, a Cube you marked to avoid. Lantern won the vote for the only pod. |
| S12b | Hal player | You are at Lantern, a Cube you marked to avoid. The host chose Lantern for the only pod. |
| S12b | Hal host | Hal is at Lantern, a Cube Hal marked to avoid. The host chose Lantern for the only pod. |
| S13 | Yan player | You got your second choice, Arcana. Bramble did not get enough votes to run. |
| S14 | note | A draw settled a tie between Arcana and Bramble. You can pick the Cube slate by hand. |
| S14 | Cal player | You are at Arcana, a Cube you did not rank. Bramble tied for a pod and lost the tiebreak. |
| S14 | Cal host | Cal is at Arcana, a Cube Cal did not rank. Bramble tied for a pod and lost the draw. |
| S15 | summary | 0 of 6 players got their first choice and 6 ranked nothing. 1 sits at a Cube they marked to avoid, the fewest these pods allow. |
| S15 | Ned player | You are at Bramble, a Cube you marked to avoid. Nobody ranked a Cube, so the Cubes that run came from avoid marks and the draw. |
| S16 | summary | 3 of 8 players got their first choice, 3 a Cube they did not rank and 2 ranked nothing. 1 sits at a Cube they marked to avoid, the fewest these pods allow. |
| S16 | c1 player | You are at Arcana, a Cube you marked to avoid. Arcana tied for the only pod and won the tiebreak. |
| S16 | c1 host | c1 is at Arcana, a Cube c1 marked to avoid. Arcana tied for the only pod and won the tiebreak. |
| S16 | b1 player | You are at Arcana, a Cube you did not rank. Bramble tied for a pod and lost the tiebreak. |
| S16 | b1 host | b1 is at Arcana, a Cube b1 did not rank. Bramble tied for a pod and lost the draw. |
| S17 | b8 player | You got your second choice, Bramble. The last seats at Arcana were held for players who could not sit anywhere else. |
| S6b | summary | 13 of 16 players got their first choice, 2 their second and 1 a Cube they did not rank. 1 sits at a Cube they marked to avoid. |
| S6b | b1 player | You are at Bramble, a Cube you marked to avoid. The seat plan was made before the latest changes. |
| S6b | b1 host | b1 is at Bramble, a Cube b1 marked to avoid. The seat plan was made before the latest changes. |

Pairing notes: `{ bye, Glen, first-round }` reads "Glen has the bye, chosen by the draw."; `{ bye, Dell, lowest }` reads "Dell has the bye as the lowest-ranked player without one."; `{ rematch, Cove, Ash, times 1 }` reads "Cove and Ash meet again."; with `times 2`, "Cove and Ash meet for the third time."

### 22.4 Check and fix tools

On S6:
- `checkMove(input, seating, 'a6', 1)`: ok, no warnings, rank 2 to 1, carry 0, sizes after 9/7.
- `potentialAdds(input, seating, 2)`: the first three are a3, a1, a2, each from table 1, rank here 2, `leavesSmall` false.
- `editSeating` with `{ kind: 'seat', playerId: 'b1', table: 1 }`, then `checkStaging(input, edited, r)`: no blocks, no warnings; totals first 12, second 4, avoided 0, fewest 0; b1's reason `host-moved` ("The host moved you to Arcana."); summary "12 of 16 players got their first choice and 4 their second."
- Edge outputs: `potentialSwaps(input, seating, 'zz')` (not in the input) is `[]`; `potentialAdds(input, seating, 3)` (no table 3) is `[]`; `checkMove(input, seating, 'zz', 1)` is `ok` false, blocks `unknown-player`, `rankNow` 0, `rankAfter` 0, `avoidedAfter` false, `carryAfter` 0, sizes after 8/8, `totalsAfter` null.
- A walk-up: add w1 (no ballot) to the input and `editSeating` `{ kind: 'add-player', playerId: 'w1' }`. Then `checkMove(input, seating, 'w1', 2)` is ok with no warnings, `rankNow` 0, `rankAfter` 0, `carryAfter` 0, sizes after 8/9, totals after: players 17, first 13, second 3, no ballot 1, avoided 0, fewest 0. `moveOptions` for w1 lists table 1 Arcana and table 2 Bramble, both rank 0, no warnings. `potentialSwaps` for w1 is `[]` (unseated).

**S6b. Ballots change after the staging.** Stage S6, then change two ballots: b1 becomes A, avoid B; a6 becomes B > A. `checkStaging(changed input, r.seating, r)`:
- No blocks. Warnings: `more-avoided` with b1.
- Totals: first 13, second 2, unranked 1; avoided 1, fewest 0.
- b1: table 2, seat 2, Bramble, rank 0, avoided, carry 1, `avoided-after-change`, no misses, `line` null. (Recomputed, b1 would be `forced-avoid`; only a staging may say that.)
- a6: table 2, seat 1, rank 1, carry 0, `first-choice` (recomputed: the staged `later-choice` no longer matches), no misses.
- a7: ballot unchanged, so the staged reason stays: `later-choice`, misses A rank 1 `full` by `draw`, wanted 11, open 8.
- `potentialSwaps(changed input, r.seating, 'b1')`: 8 options; the first three are Pia, a1 and a10, each at table 1, b1's rank there 1, their rank here 2, b1 gains 3, they lose 1.
- Input keys: S6's staging has `inputKey` 448504993; the changed input gives 2481382253. b1's own ballot changed, so rule 3 would replace b1's reason even with the same key.

**S9 fix tools.** On S9's staging, `potentialSwaps(input, seating, 'a1')` is `[]` (a1 sits on a Cube they marked, and on a staging no swap can free them: section 11). `moveOptions(input, seating, 'a1')`: table 1 Arcana, rank 1, not avoided, warnings `table-small`; then table 2 Bramble, rank 0, avoided, warnings `avoided`, `table-small`. On S7's staging, `potentialSwaps` for Gus (locked) is `[]`.

**E1. Edits.** Seed 6. Offer A, B, C. a1 to a8: A > B. b1 to b6: B > A. Staged: table 1 Arcana a6 a2 a7 a3 a8 a1 a5 a4; table 2 Bramble b1 b3 b4 b5 b6 b2.
1. `add-player` w1: unseated [w1].
2. `seat` w1 at table 2: table 2 is b1 b3 b4 b5 b6 b2 w1; unseated [].
3. On that: `set-cube` table 1 to B: error `cube-in-use`.
4. On step 2: `remove-table` 1: table 1 Bramble b1 b3 b4 b5 b6 b2 w1; unseated a6 a2 a7 a3 a8 a1 a5 a4.
5. On step 2: `swap-tables` 1 and 2: table 1 Bramble (b1 to w1 as in step 2), table 2 Arcana (as staged).
6. `checkStaging` on step 2 with w1 added to the input (no ballot): no blocks, no warnings; w1 at table 2, seat 7, `host-seated`, carry 0.
7. `diffSeatings(staged, step 2)`: one entry, w1 from null to table 2, Bramble.

**E2. A Cube changed by hand.** Seed 1. Offer A, B, C. b1 to b11: B, avoid A. p1: C > A. a1 to a4: A > B. Staged: the count elects B (11000000 over a quota of 8000000), moves its surplus, excludes C and fills A; sizes 10/6 (`sizes-moved-for-avoids`); table 1 Bramble b4 b8 b11 b7 b9 b2 b10 b3 b1 b6, table 2 Arcana p1 a4 a2 a1 a3 b5; `lineupBy` `vote`. p1: seat 1, rank 2, carry 0, `later-choice`, misses C rank 1 `not-running` by `votes`. b5: seat 6, rank 0, avoided, carry 1, `forced-avoid` line 16, misses B rank 1 `full` by `draw`, wanted 11, open 10. Then `set-cube` table 1 to C, and `checkStaging(input, edited, r)`:
- No blocks, no warnings. Totals: first 4, second 1, unranked 11; avoided 1, fewest 1. `lineupBy`: `host`, since the tables no longer hold the staging's Cubes.
- p1: rank 2, carry 1, `later-choice`, no misses. Code and rank match the staged reason, but its miss said Cinder did not run, and Cinder now runs. Player: "You got your second choice, Arcana."
- b5: rank 0, avoided, carry 1, `avoided-after-change`, no misses, `line` null. Recomputed, b5 would be `forced-avoid` again, but the staged claim was made for Bramble and Arcana. Player: "You are at Arcana, a Cube you marked to avoid. The seat plan was made before the latest changes."

Then, from E2's staging (`inputKey` 3860172084) with no edit, another player's ballot changes: b1 drops their mark and becomes B with no marks (key 1752311106). `checkStaging(changed input, r.seating, r)`:
- No blocks. Warnings: `more-avoided` with b5. Totals: first 14, second 1, unranked 1; avoided 1, fewest 0. `lineupBy`: `vote`, since the tables hold the staging's Cubes.
- b5: rank 0, avoided, carry 1, `avoided-after-change`, no misses, `line` null. b5's ballot and Cube are as staged, and recomputed b5 would be `forced-avoid` with the same rank and misses, but the input key differs. The staged claim is now false: b1 and b5 could trade seats, so a seating with no avoided seat exists (fewest 0). Player: "You are at Arcana, a Cube you marked to avoid. The seat plan was made before the latest changes."
- b1: table 1, seat 9, rank 1, carry 0, `first-choice`. p1 keeps the staged reason: `later-choice`, misses C rank 1 `not-running` by `votes`.
- `potentialSwaps(changed input, r.seating, 'b5')`: one option, b1 at table 1, b5's rank there 1, b1's rank here 0, b5 gains 4, b1 loses 3. On E2's own input it is `[]`.
- A change to E2's input that cleans away changes nothing: b1's ranking also lists an id not on offer and b1 marks A twice. The key stays 3860172084, and the check returns the staged rows, b5's `forced-avoid` (line 16) included.

### 22.5 Pods

Each pod: `createPod` with the seeds and seats shown, then rounds started by the host. Every result is reported by the first player of the match, from their side ("Ash 2-0" means Ash reports `{ kind: 'games', won: 2, lost: 0 }`). Points before the round are in brackets. Standings show percentages: the row holds the value divided by 100 (85.71 is `0.8571`).

**P1. Eight players, three rounds.** Seed 2026. Seats 1 Ash, 2 Bay, 3 Cove, 4 Dell, 5 Elm, 6 Fen, 7 Glen, 8 Heath. Lot order: Bay, Heath, Dell, Fen, Cove, Ash, Elm, Glen.
- Round 1: T1 Ash v Elm, Ash 2-0. T2 Bay v Fen, Bay 0-2. T3 Cove v Glen, Cove 2-0. T4 Dell v Heath, Dell 1-1-1.
- Round 2: T1 Fen (3) v Heath (1), Fen 2-0. T2 Cove (3) v Ash (3), Cove 1-2. T3 Dell (1) v Bay (0), Dell 2-1. T4 Elm (0) v Glen (0), Elm 1-2.
- Round 3: T1 Ash (6) v Fen (6), Ash 1-2. T2 Dell (4) v Glen (3), Dell a bare win. T3 Cove (3) v Heath (1), Cove 2-1. T4 Bay (0) v Elm (0), Bay 2-1.

| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Fen | 9 | 3-0-0 | 6-1-0 | 100.00 | 44.33 | 85.71 | 44.33 | 133/300 |
| 2 | Dell | 7 | 2-0-1 | 5-2-1 | 77.78 | 33.22 | 66.67 | 34.50 | 299/900 |
| 3 | Ash | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.56 | 62.50 | 60.40 | 599/900 |
| 4 | Cove | 6 | 2-1-0 | 5-3-0 | 66.67 | 44.33 | 62.50 | 42.83 | 133/300 |
| 5 | Bay | 3 | 1-2-0 | 3-5-0 | 33.33 | 70.26 | 37.50 | 61.79 | 1897/2700 |
| 6 | Glen | 3 | 1-2-0 | 2-5-0 | 33.33 | 59.15 | 33.00 | 54.06 | 1597/2700 |
| 7 | Heath | 1 | 0-2-1 | 2-5-1 | 33.00 | 81.48 | 33.00 | 71.63 | 22/27 |
| 8 | Elm | 0 | 0-3-0 | 2-6-0 | 33.00 | 44.44 | 33.00 | 44.33 | 4/9 |

**P2. Seven players, byes.** Seed 77. Seats 1 Ash, 2 Bay, 3 Cove, 4 Dell, 5 Elm, 6 Fen, 7 Glen. Lot order: Elm, Ash, Cove, Fen, Glen, Bay, Dell.
- Round 1 (bye Glen, `first-round`): T1 Ash v Dell, Ash 2-0. T2 Bay v Elm, Bay 1-2. T3 Cove v Fen, Cove 2-0.
- Round 2 (bye Dell, `lowest`): T1 Ash (3) v Elm (3), Ash 2-1. T2 Cove (3) v Glen (3), Cove 2-1. T3 Bay (0) v Fen (0), Bay 2-1.
- Round 3 (bye Fen, `lowest`): T1 Ash (6) v Cove (6), Ash 1-2. T2 Glen (3) v Bay (3), Glen 2-0. T3 Dell (3) v Elm (3), Dell 0-2.

| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Cove | 9 | 3-0-0 | 6-2-0 | 100.00 | 55.56 | 75.00 | 58.93 | 5/9 |
| 2 | Glen (1 bye) | 6 | 2-1-0 | 5-2-0 | 66.67 | 66.67 | 71.43 | 56.25 | 2/3 |
| 3 | Ash | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.67 | 62.50 | 56.94 | 2/3 |
| 4 | Elm | 6 | 2-1-0 | 5-3-0 | 66.67 | 44.44 | 62.50 | 44.44 | 4/9 |
| 5 | Fen (1 bye) | 3 | 1-2-0 | 3-4-0 | 33.33 | 66.67 | 42.86 | 56.25 | 2/3 |
| 6 | Dell (1 bye) | 3 | 1-2-0 | 2-4-0 | 33.33 | 66.67 | 33.33 | 62.50 | 2/3 |
| 7 | Bay | 3 | 1-2-0 | 3-5-0 | 33.33 | 55.56 | 37.50 | 58.93 | 5/9 |

**P3. Six players, a drop after round 1.** Seed 6. Seats 1 Ash, 2 Bay, 3 Cove, 4 Dell, 5 Elm, 6 Fen. Lot order: Bay, Cove, Dell, Fen, Elm, Ash.
- Round 1: T1 Ash v Dell, Ash 1-2. T2 Bay v Elm, Bay 2-1. T3 Cove v Fen, Cove 1-2.
- Elm drops (player action) between rounds.
- Round 2 (bye Ash, `lowest`): T1 Bay (3) v Cove (0), Bay 2-1. T2 Dell (3) v Fen (3), Dell 2-1.
- Round 3 (bye Cove, `lowest`): T1 Dell (6) v Bay (6), Dell 2-0. T2 Ash (3) v Fen (3), Ash 2-1.

| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Dell | 9 | 3-0-0 | 6-2-0 | 100.00 | 55.56 | 75.00 | 52.31 | 5/9 |
| 2 | Ash (1 bye) | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.67 | 62.50 | 59.72 | 2/3 |
| 3 | Bay | 6 | 2-1-0 | 4-4-0 | 66.67 | 55.44 | 50.00 | 52.78 | 499/900 |
| 4 | Fen | 3 | 1-2-0 | 4-5-0 | 33.33 | 66.67 | 44.44 | 62.50 | 2/3 |
| 5 | Cove (1 bye) | 3 | 1-2-0 | 4-4-0 | 33.33 | 50.00 | 50.00 | 47.22 | 1/2 |
| 6 | Elm (dropped after 1) | 0 | 0-1-0 | 1-2-0 | 33.00 | 66.67 | 33.33 | 50.00 | 2/3 |

**P4. Nine players, a late arrival for round 2.** Seed 909. Seats 1 Ash, 2 Bay, 3 Cove, 4 Dell, 5 Elm, 6 Fen, 7 Glen, 8 Heath, 9 Ivy. Lot order: Ash, Elm, Heath, Dell, Ivy, Glen, Cove, Fen, Bay.
- Round 1 (bye Glen, `first-round`): T1 Ash v Elm, Ash 2-0. T2 Bay v Fen, Bay 2-0. T3 Cove v Heath, Cove 0-2. T4 Dell v Ivy, Dell 0-2.
- `add-late` Jay (seat 10): notice `late`, missed [1].
- Round 2: T1 Ash (3) v Heath (3), Ash 0-2. T2 Ivy (3) v Elm (0), Ivy 2-0. T3 Glen (3) v Bay (3), Glen 0-2. T4 Dell (0) v Cove (0), Dell 0-2. T5 Fen (0) v Jay (0), Fen 0-2.
- Round 3: T1 Heath (6) v Bay (6), Heath 2-1. T2 Ivy (6) v Jay (3), Ivy 1-2. T3 Glen (3) v Cove (3), Glen 1-2. T4 Ash (3) v Fen (0), Ash 2-0. T5 Elm (0) v Dell (0), Elm 2-1.

| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Heath | 9 | 3-0-0 | 6-1-0 | 100.00 | 66.67 | 85.71 | 65.08 | 2/3 |
| 2 | Bay | 6 | 2-1-0 | 5-2-0 | 66.67 | 55.44 | 71.43 | 53.86 | 499/900 |
| 3 | Ash | 6 | 2-1-0 | 4-2-0 | 66.67 | 55.44 | 66.67 | 50.57 | 499/900 |
| 4 | Cove | 6 | 2-1-0 | 4-3-0 | 66.67 | 55.44 | 57.14 | 53.86 | 499/900 |
| 5 | Jay (missed 1) | 6 | 2-1-0 | 4-3-0 | 66.67 | 49.83 | 57.14 | 52.21 | 299/600 |
| 6 | Ivy | 6 | 2-1-0 | 5-2-0 | 66.67 | 44.33 | 71.43 | 41.05 | 133/300 |
| 7 | Glen (1 bye) | 3 | 1-2-0 | 3-4-0 | 33.33 | 66.67 | 42.86 | 64.29 | 2/3 |
| 8 | Elm | 3 | 1-2-0 | 2-5-0 | 33.33 | 55.44 | 33.00 | 57.03 | 499/900 |
| 9 | Fen | 0 | 0-3-0 | 0-6-0 | 33.00 | 66.67 | 33.00 | 65.08 | 2/3 |
| 10 | Dell | 0 | 0-3-0 | 1-6-0 | 33.00 | 55.56 | 33.00 | 53.86 | 5/9 |

**P5. Four players, three rounds are a round robin.** Seed 4. Seats 1 Ash, 2 Bay, 3 Cove, 4 Dell. Lot order: Dell, Cove, Ash, Bay.
- Round 1: T1 Ash v Cove, Ash 2-1. T2 Bay v Dell, Bay 2-1.
- Round 2: T1 Ash (3) v Bay (3), Ash 1-2. T2 Dell (0) v Cove (0), Dell 2-1.
- Round 3: T1 Bay (6) v Cove (0), Bay 2-0. T2 Dell (3) v Ash (3), Dell reports an intentional draw (0-0-3).

| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Bay | 9 | 3-0-0 | 6-2-0 | 100.00 | 40.63 | 75.00 | 40.63 | 1097/2700 |
| 2 | Dell | 4 | 1-1-1 | 3-3-3 | 44.44 | 59.15 | 44.44 | 50.81 | 1597/2700 |
| 2 | Ash | 4 | 1-1-1 | 3-3-3 | 44.44 | 59.15 | 44.44 | 50.81 | 1597/2700 |
| 4 | Cove | 0 | 0-3-0 | 2-6-0 | 33.00 | 62.96 | 33.00 | 54.63 | 17/27 |

Dell and Ash share place 2; the lot lists Dell first.

**P6. A rematch nobody can avoid.** Seed 44, 4 rounds. Seats 1 Ash, 2 Bay, 3 Cove, 4 Dell. Lot order: Dell, Cove, Ash, Bay.
- Round 1: T1 Ash v Cove, Ash 1-2. T2 Bay v Dell, Bay 1-2.
- Round 2: T1 Dell (3) v Cove (3), Dell 1-2. T2 Ash (0) v Bay (0), Ash 2-1.
- Round 3: T1 Cove (6) v Bay (0), Cove 2-0. T2 Dell (3) v Ash (3), Dell 1-2.
- Round 4 (notes: rematch Cove and Ash, times 1; rematch Dell and Bay, times 1): T1 Cove (9) v Ash (6), Cove 2-1. T2 Dell (3) v Bay (0), Dell 2-1.

| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Cove | 12 | 4-0-0 | 8-3-0 | 100.00 | 45.75 | 72.73 | 45.75 | 183/400 |
| 2 | Ash | 6 | 2-2-0 | 6-6-0 | 50.00 | 70.75 | 50.00 | 57.11 | 283/400 |
| 3 | Dell | 6 | 2-2-0 | 6-6-0 | 50.00 | 54.00 | 50.00 | 47.18 | 27/50 |
| 4 | Bay | 0 | 0-4-0 | 3-8-0 | 33.00 | 62.50 | 33.00 | 55.68 | 5/8 |

**P7. Repair after a mid-round drop and a late arrival.** Seed 70. Seats 1 Ash, 2 Bay, 3 Cove, 4 Dell, 5 Elm, 6 Fen, 7 Glen. Lot order: Cove, Glen, Bay, Ash, Elm, Dell, Fen.
- Round 1 (bye Bay, `first-round`): T1 Ash v Elm, Ash 2-1. T2 Cove v Fen, Cove 0-2. T3 Dell v Glen, Dell 0-2.
- Round 2 is paired with Dell's bye (`lowest`). Before any report: the host drops Cove (notice `conceded`, round 2, winner Elm); the host adds Ivy late (notice `late`, missed [1, 2]); the host repairs round 2 with `pullIn: ['Ivy']`. The pool is Elm, Ivy and Dell; the repaired round is T1 Glen (3) v Fen (3), Glen 0-2. T2 Bay (3) v Ash (3), Bay 2-1. T3 Elm (0) v Dell (0), Elm 2-1. Bye Ivy (`lowest`). Cove now counts as dropped after round 1.
- Round 3 (bye Dell, `lowest`): T1 Bay (6) v Fen (6), Bay 1-2. T2 Ash (3) v Ivy (3), Ash 0-2. T3 Glen (3) v Elm (3), Glen 2-1.

| Place | Player | Pts | W-L-D | Games | MWP | OMW | GWP | OGW | Exact OMW |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Fen | 9 | 3-0-0 | 6-1-0 | 100.00 | 55.44 | 85.71 | 50.88 | 499/900 |
| 2 | Bay (1 bye) | 6 | 2-1-0 | 5-3-0 | 66.67 | 66.67 | 62.50 | 61.61 | 2/3 |
| 3 | Glen | 6 | 2-1-0 | 4-3-0 | 66.67 | 55.56 | 57.14 | 57.67 | 5/9 |
| 4 | Ivy (1 bye, missed 1) | 6 | 2-1-0 | 4-2-0 | 66.67 | 33.33 | 66.67 | 37.50 | 1/3 |
| 5 | Ash | 3 | 1-2-0 | 3-5-0 | 33.33 | 55.56 | 37.50 | 57.87 | 5/9 |
| 6 | Dell (1 bye) | 3 | 1-2-0 | 3-4-0 | 33.33 | 50.00 | 42.86 | 50.79 | 1/2 |
| 7 | Elm | 3 | 1-2-0 | 4-5-0 | 33.33 | 44.44 | 44.44 | 45.83 | 4/9 |
| 8 | Cove (dropped after 1) | 0 | 0-1-0 | 0-2-0 | 33.00 | 100.00 | 33.00 | 85.71 | 1/1 |

**P8. Event standings across two flights.** Pod one: seed 11, seats Ash, Bay, Cove, Dell. Pod two: seed 12, seats Elm, Ash, Fen, Bay, Glen. Three rounds each (the default); the host reports each result for the first player of the match, with games from that player's side. Pod one: R1 Ash v Cove 2-1, Bay v Dell 2-1; R2 Bay v Ash 2-1, Cove v Dell 1-2; R3 Bay v Cove 2-0, Ash v Dell 2-1. Pod two: R1 Elm v Bay 1-2, Ash v Glen 2-1, Fen bye; R2 Fen v Bay 1-2, Ash v Elm 2-0, Glen bye; R3 Ash v Bay 2-1, Glen v Fen 2-0, Elm bye. `eventStandings([one, two], 2027)`:

| Place | Player | Pts | W-L-D | MWP | OMW | GWP | OGW |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Ash | 15 | 5-1-0 | 83.33 | 55.50 | 64.71 | 53.52 |
| 2 | Bay | 15 | 5-1-0 | 83.33 | 49.94 | 64.71 | 48.76 |
| 3 | Glen | 6 | 2-1-0 | 66.67 | 58.33 | 71.43 | 53.78 |
| 4 | Elm | 3 | 1-2-0 | 33.33 | 83.33 | 42.86 | 64.71 |
| 5 | Fen | 3 | 1-2-0 | 33.33 | 75.00 | 42.86 | 68.07 |
| 6 | Dell | 3 | 1-2-0 | 33.33 | 66.56 | 44.44 | 54.14 |
| 7 | Cove | 0 | 0-3-0 | 33.00 | 66.67 | 33.00 | 57.95 |

### 22.6 Pod edge cases

**T1. Concessions.** Seed 31, seats Ash, Bay, Cove, Dell, 3 rounds. Round 1 is T1 Ash v Cove, T2 Bay v Dell.
1. Ash (player) reports `{ kind: 'concede', won: 1 }`: stored as Cove winning 2-1 (`a: 1, b: 2`), `how: 'conceded'`.
2. Cove (player) reports a bare win: it agrees; notice `same-report`.
3. Bay (player) drops with `won: 1`: T2 stored as Dell winning 2-1, `how: 'dropped'`; notice `conceded`, winner Dell.
4. Ash reports `{ kind: 'games', won: 0, lost: 0 }`: refused `bad-score`.

**T2. A late player in a round with no bye.** Seed 32, seats Ash, Bay, Cove, Dell.
1. Start round 1. Add Elm late: notice `late`, missed [1].
2. Repair round 1 with `pullIn: ['Elm']`: refused `late-bye`.
3. The host reports 2-1 wins for the first player of each match. Repair again: refused `round-complete`.
4. `set-rounds` 4: refused `rounds-locked`.
5. Start round 2: T1 Ash v Bay, T2 Dell v Cove, bye Elm (`lowest`).

**T3. The bye holder drops; a late player takes the round.** Seed 33, seats Ash, Bay, Cove, Dell, Elm.
1. Start round 1: T1 Bay v Dell, T2 Cove v Elm, bye Ash.
2. The host drops Ash. Add Fen late: notice `late`, missed [1].
3. Repair round 1 with `pullIn: ['Fen']`: accepted. Round 1 is T1 Bay v Dell, T2 Cove v Elm, bye Fen.
4. Ash has `droppedAfter: 0` and is in `didNotPlay`; Fen's `missed` is empty.

**T4. Draws, finish and reopen.** Seed 34, seats Ash, Bay, 1 round.
1. Start round 1. Ash reports `{ kind: 'games', won: 0, lost: 0, drawn: 1 }`: stored as a draw 0-0-1.
2. The host sets an intentional draw: 0-0-3, `how: 'intentional-draw'`.
3. Finish: accepted. A host report after that: refused `finished`.
4. Reopen: accepted. The host sets Ash `win`: bare.
5. Standings: 1 Ash, 3 points, GWP exactly 1/1; 2 Bay, 0 points, GWP 33/100.

## 23. Properties that must always hold

The property test files of section 3 check these on seeded random inputs: staging properties (1 to 17 and 22) in `tests/drafts/properties-stage.test.ts`, staging property 23 in `tests/drafts/properties-draw.test.ts`, fix tool properties (18 to 21) in `tests/drafts/properties-fix.test.ts`, pod properties in `tests/drafts/properties-pod.test.ts`. The prototypes passed every one: 300 random nights of 2 to 40 players and 1 to 6 Cubes, 300 of 12 to 80 players and 3 to 8 Cubes (the amended properties 10, 12 and 13 also on 3,000 and 2,000 more nights; one changed set of marks moved the slate on 49 and 48 of them, each time where the two counts first differ, at a stage decided by marks between two Cubes, one of them a Cube whose marks changed; the 2026-12-09 check found the same on all 296 moves in 11,996 trials of its own), 300 more for the fix tools, 300 with ballot noise, 300 whose ballots changed after staging and 300 where most players mark one Cube (property 20; the second set staged 442 `forced-avoid` rows on 106 nights, all kept after a change that cleans away and all written `avoided-after-change` after another player's ballot changed), 400 for property 21, 300 for property 22, and 400 random pods (15,286 actions; 777 Swiss pairings and 179 repairs checked against brute force). Property 23 came later (2026-12-10) and runs on 300 such small nights, 1,500 tie-heavy ones (4 to 8 Cubes, 4 to 16 players ranking 1 to 3 Cubes, mostly one table), where most draw ties are, and 800 quota-heavy ones (2 to 4 tables, 2 or 3 Cubes with the same number of first choices, a preset on about half), where most election draws are, and 400 more with one of those Cubes always preset, where most surplus draws that hold a preset are.

Random nights for the tests: 1 to 6 Cubes; 2 to 40 players; about 1 in 12 with no ballot; rankings of random length; 0 to 2 avoid marks on Cubes the player did not rank; priority 1 to 3 for about 1 in 5; one lock in about 1 in 5 nights; a featured seat in about 1 in 10. Random pods: 2 to 12 players, 3 to 5 rounds, with drops, late arrivals, repairs, undos, disputes, host fixes and second taps mixed in.

**Staging,** for every input `stageFlight` accepts:
1. It never throws and never changes its input.
2. The same input gives the same result.
3. Any order of `players` gives the same result.
4. With no locks and no featured seat, any order of `cubes` gives the same seats, rows, totals, alternatives, notes and count outcome (`elected`, `excluded`, `runnersUp`). Count stages and tallies list Cubes in offer order, so they follow it.
5. Ballot noise changes nothing: unknown Cube ids, repeated ids, and priorities that clean to the same value (not a number, negative, fractions, above 3) give the same result as the clean ballots.
6. Every player sits exactly once and `unseated` is empty. Rows match the seating (table, seat, Cube) and are sorted by table, then seat.
7. Table sizes equal `plan.sizes`. With 2 or more tables, each size is from `plan.lo` to `plan.hi`.
8. The tables have `k` different Cubes.
9. Every lock is kept. The featured player is at table 1, seat 1, with the featured Cube.
10. Every carry is from 0 to 3 and follows section 9 with the Cubes at the tables as `running`. A long shot earns nothing: put a Cube that does not run, and that the player neither ranked nor marked, at the top of one player's ranking; when the slate and that player's Cube stay the same, so does their carry.
11. `totals.avoided === totals.fewestAvoided`, and `avoided` counts the rows marked avoided.
12. With no host slate, let `M` be the smallest `fewestAvoided` over every slate of `k` Cubes that holds the presets (with `k = C`, the slate itself). The `fewer-avoids` alternative appears exactly when `totals.avoided > M`, at most once and first, and the `fewer-avoids-lineup` note appears exactly with it. Its price shows `avoided === M`; its slate has `k` different Cubes, holds the presets, and puts the featured Cube first; `in`, `out` and the note's `cubes` and `counts` match it. Staging the same input with that slate as the host slate gives exactly the price, with no alternative and no such note. With alternatives off the seats, rows, totals and other notes are the same. No two alternatives have the same set of Cubes.
13. One ballot's marks move the slate only through a stage decided by marks. Change one player's avoid marks to any Cubes their ballot does not rank (so their cleaned ranking stays the same) and stage again. Call a count stage decided by marks when its action picked one of two Cubes that have different avoid marks and were level on votes at that stage and at every stage before it: an exclusion over another hopeful Cube, an election over another Cube at the quota, a surplus over another elected Cube over the quota whose surplus has not moved, or the order of two Cubes in a fill. Find the first stage where the two counts differ (a tie note may list its Cubes in another order): in at least one of the two counts, that stage is decided by marks between two Cubes, at least one of which had its marks changed. When the counts never differ, the Cubes at the tables, in table order, stay the same. Marks enter the count only there (section 5, step 5). Besides the random nights, the test runs S18, where the slate moves through an election order that marks decided, with no `avoids` tie note anywhere.
14. No two unlocked players at different Cubes would both score the other's Cube strictly better (score: rank; unranked 100; avoided 1000).
15. Adding one player with no ballot never changes the order of the other players who sit at the same Cube in both stagings.
16. `first + second + third + unranked + noRanking + noBallot === players`.
17. Reason codes agree with rows: `first-choice` has rank 1, `later-choice` rank 2 or more, `unranked`, `no-ranking` and `no-ballot` rank 0; the code is `forced-avoid` or `avoids-all-running` exactly when a player who is neither featured nor locked sits at a Cube they marked; `line` is set only for `forced-avoid`. `lineupBy` follows section 10: `host` exactly when `count` is null or its only stage is `preset`; otherwise `no-ballots` exactly when `count.valid` is 0; otherwise `tie` exactly when one table runs and the last exclusion's tie note holds the running Cube with `by` `draw` or `avoids`.
18. `checkStaging(input, r.seating, r)` finds no block and returns the same rows and totals. Its only possible warnings are `table-large`, only when the staging has a `pod-large` note, and `table-small`, exactly when more than one table runs and `plan.lo` is under 6 (only a host table count or slate can make `lo` under 6, as with 11 players at 2 tables: 6/5).
19. `editSeating` never changes its input, and every seating it returns has tables numbered 1 to T. After a walk of edits from a staging, `checkStaging` on the seating never gives `avoided` below `fewestAvoided` when it gives one (section 11), locked players moved off their lock Cube included.
20. After some ballots change (and sometimes one table's Cube), `checkStaging(changed input, seating, r)` rows still agree with the input as it is now: property 17 holds for every row but `host-moved` and `host-seated`, with `avoided-after-change` counted alongside `forced-avoid` and `avoids-all-running`; `no-ballot` and `no-ranking` match the current ballot; `line` is set only on `forced-avoid`; a row with misses lists exactly the ranked Cubes above its seat, best first; every `not-running` miss names a Cube at no table and every other miss a Cube at one; a `forced-avoid` row appears only while the tables hold the staging's Cubes and the input has the staging's input key, so after any change to the input no row keeps a staged `forced-avoid`; an input that cleans to the staging's night, at the staged seating, gives back the staged rows; and the check's `lineupBy` is the staging's while the tables hold the staging's Cubes, else `host`. The prototype's 300 random nights staged no `forced-avoid` row at all, so the test also runs nights where most players mark one Cube: each staging with such rows is checked after a change that cleans away (the staged rows come back) and after another player's ballot changes (every staged `forced-avoid` row becomes `avoided-after-change`).
21. On a staging, `potentialSwaps` is `[]` for every `forced-avoid` or `avoids-all-running` row.
22. The input key (section 10). Staging again gives the same `inputKey` with alternatives on or off, with the players in any order, with other names, with ballot noise, with a lock listed twice, with the featured seat also given as a lock, and, with a host slate, with a table count equal to its length. Each single change that survives cleaning gives another key: a Cube ranked, dropped from a ranking or moved in it; a mark added or dropped; no ballot for an empty one or the other way; a priority; a player added, removed or given another id; a Cube added to the offer or taken off, or the offer order; a table count set (even to the count the plan chose, since `rule` changes) or changed; a host slate set; a lock added or removed; the featured seat set, moved or removed; the seed.
23. The draw check (section 5). A draw is an exclusion or an election that picked one of its drawn Cubes, the hopeful Cubes level on votes at every stage so far and on marks, or a surplus that picked one of its drawn Cubes, the elected Cubes whose surplus has not moved level with it that way. A flip turns one draw the other way: at that stage another drawn Cube goes out, is elected, or moves its surplus, and later stages still go by the draw numbers, where a Cube elected or moving its surplus out of draw order takes the draw place just ahead of the one the draw picked. With neither `presets-took-lineup` nor `no-ballots`, `lineup-by-draw` appears exactly when some single flip elects another set of Cubes, or when the check's `C` counts ran out first; then it names the drawn Cubes of the first draw not fully checked. Otherwise its Cubes are those of every draw whose drawn Cubes hold a Cube that runs and one that does not, in stage order, each once, when there is one, else those of the first draw with a flip that changes the set. A flip that puts out a Cube that runs, or elects one that does not, always changes the set, so the direct note is a case of the same rule. No flip of an exclusion on 0 votes whose drawn Cubes all go out changes the set, and neither does a flip of an election that leaves no drawn Cube out and none of whose drawn Cubes moves a surplus later. A flip of a surplus between two Cubes that are not presets changes the set exactly when the flip of the election of the first of them to the other does, so the check makes no count for it. The test finds every flip by brute force: it counts with the flipped Cube's draw number moved just past that of the Cube the draw put out, or just ahead of that of the Cube it elected or whose surplus it moved, and calls neither the check nor `CountArgs.flip`. It also counts the staging's calls to `countCubes` (section 21): with alternatives off, one for the count, then one for each flip the check tries, at most `C`, stopping at the first that changes the set. And it pins four nights (section 5): two draws that pick the slate only together, with no note; a draw between two Cubes at the quota for the last table, noted with no count, where the Cube left out reads `by` `draw`; a draw that orders two surpluses, noted after one count; and a surplus draw between a preset and an elected Cube, Pine and Ember of section 5, noted after one count.

**Pods,** after every accepted action:
1. `applyPodAction` never changes its input. A refused action returns only `{ error }`.
2. In each round each player appears in at most one match.
3. A round has at most one bye, only when an odd number of players is in it, and the bye always holds its 2-0 result.
4. Every round before the latest is complete.
5. No dropped player sits in an unreported match.
6. For each round, each player is exactly one of: in a match of that round, listed as missed for it, or dropped before it.
7. Standings are in order by points, OMW, GWP and OGW as exact fractions, and two rows share a place exactly when all four are equal.
8. Every automatic pairing and repair on a pool of up to 10 players is the best by the rule order of section 14, checked against every possible pairing.
9. A repair on a complete round is refused.
10. Replaying the accepted actions on a fresh `createPod` gives the same state.
11. A late player never takes a new bye in a round that had none, host pairs included. A rematch or a second bye happens only when every pairing without it breaks an earlier rule (in the random pods, one rematch was forced by an earlier rule, as designed).

## 24. Decisions made

Each decision is followed by its reason. "Brief" means the stage 1 brief.

**Tables**
1. Aim for 8 at a table, 6 to 10 allowed, fewer tables on a tie. Eight is the usual draft table and pairs with no byes.
2. 2 to 11 players make one table; 12 make 6/6. Two tables of 11 players would leave one at 5, under the usual minimum of 6.
3. After an even split, two odd tables become one bigger and one smaller (14 as 8/6, 18 as 10/8). Even tables have no byes.
4. Never more tables than Cubes on offer, and a host count above that is refused. Each table needs its own Cube; a note says why tables are larger.
5. Planned sizes go to tables by demand and move only for avoid marks or locks. Sizes that follow demand would let a popular Cube swell and break the even plan.
6. Limits: 2 to 120 players and 1 to 12 Cubes a flight. Bigger than any night we expect, and small enough for bit masks over Cubes.

**Cubes**
7. A single transferable vote count picks the Cubes, in whole micro-votes with a Hare quota. Every ballot counts, surpluses move on, and whole numbers give the same answer everywhere.
8. The vote picks the Cubes at every table count, one table included, and avoid marks change the slate only by settling an exact tie (amended 2026-12-09). No single ballot's marks can move the slate except by settling an exact tie (S4, S18, property 13). Under the earlier rule one avoid mark moved a one-table night from Lantern, 7 first choices, to Thicket, 1 (S12), and a player who marked every Cube but their favorite could force that favorite to run on a two-table, three-Cube night. Marks now help a favorite only in an exact tie: ranking only a favorite and marking up to two other Cubes made the favorite run, when the ranking alone did not, on 7.3 percent of random nights of 2 to 10 players, 2.0 percent of nights of 8 to 16 players and 0.5 percent of nights of 17 to 40 players, against 22.9, 17.1 and 1.8 percent under the earlier rule (2026-12-09 check). That is far less than the 34 to 35 percent gain judges measured from "rank your favorite, avoid the rest" when marks shaped the slate, but it is not zero on small nights.
9. Avoid marks still act fully on table sizes and seats, and the host sees the lowest-avoid slate (amended 2026-12-09). Marks keep players off Cubes they marked wherever a seating of the Cubes that run allows it (sections 6 and 7). When another slate would seat fewer players on marked Cubes, the host sees it with its price in first choices and avoided seats (`fewer-avoids`, S2, S5, S12) and can switch in one action, by setting it as the slate.
10. Count ties go to more votes at the earliest stage, then fewer avoid marks, then a seeded draw, and a draw that decides which Cubes run is noted for the host, whatever the tie note says and at an election too: directly, when the Cubes only the draw set apart (its drawn Cubes) hold one that runs and one that does not, or through where their ballots move next or the order their surpluses move in, when the other result would elect another set (amended twice on 2026-12-10; the check counts again at most `C` times, section 5). A Cube that lost such a draw to a running Cube reads `by` `draw` (section 10). Earlier support is a fair signal; the draw comes last and the host can overrule it.
11. Presets (the featured Cube and lock Cubes) always run and are elected first. A lock is the host's promise to that player.

**Ballots and avoid marks**
12. An avoid mark beats a rank on the same Cube. The mark is the stronger statement.
13. Marks on every Cube on offer are set aside: the ballot is read without them, no seat counts as avoided, and no priority comes of them. Marking everything says nothing about where to sit, and counting it would earn priority for free.
14. Unknown and repeated Cube ids on a ballot are dropped without a refusal. Cubes leave the offer between voting and staging, and the player's ballot is not the host's to fix.
15. The engine accepts any number of marks; the server allows 2 per ballot. The cap is a ballot rule, not a seating rule.

**Seating**
16. Seats go out in passes by ballot rank, first choices first. A short ballot gains nothing.
17. Inside a pass, priority goes first, then the seeded draw. Priority is the only earned edge; the draw treats everyone else alike.
18. The protection line (locks, priority, fewer marks on running Cubes, the draw) decides who keeps avoid protection when not everyone can. A player with more marks asks more of the room, so they give way first.
19. After the passes, two players swap whenever both would rather have the other's seat. Nobody loses by it. With the exact guard and one rank per Cube on each ballot this does not happen on a staging (section 6, step 2, item 4); the step stays as a safety net.
20. No "need first" mode in which a short ballot wins a crowded Cube. It would reward short ballots.
21. Seat order at a table is a seeded draw with the featured player first. Draw numbers depend only on the seed and the player, so a late ballot moves few seats.
22. No seat cap per Cube in version 1. Cube card counts are not in the data yet.
23. One seed per flight, reused every time that flight is staged again. A new seed each time would let a host re-roll until a seat changed hands; one seed keeps a re-stage stable. This replaces "new seed" in the data and API notes.

**Priority**
24. Carry counts only Cubes that ran (amended 2026-12-09): one more (at most 3) on a Cube the player marked; unchanged when none of their ranked Cubes runs; 0 at the best-ranked Cube of theirs that runs; one more (at most 3) anywhere else (section 9). A long shot ranked first must not earn priority: under the earlier rule, carry by rank 1 alone, a fairness judge farmed priority that way on 40 of 40 seeds. "The same people do not keep missing out" is about missing a Cube that ran, and the brief now says so: "Players seated below the best Cube they ranked that ran go first in the next flight's seating."
25. Priority starts at 0 for every event. It balances one night, not a season.

**Reasons and privacy**
26. Reasons are codes with numbers, and `words.ts` makes the sentences. Codes can be stored, tested and reworded without touching seating.
27. A player sees only their own row. The summary, every note, the count, tallies, alternatives and other rows are for hosts only in Stage 1. In a small room any of them can show who ranked what. `hostOnly: false` marks the notes a later stage may choose to show players.
28. `stageFlight(input, { alternatives: false })` skips the alternatives, and the server always uses it. They cost a pass over every slate, one more count and up to two more stagings, so the host page prices them in the browser.

**Pairing**
29. Round 1 pairs across the table by seat and draws the bye. Neighbors in the draft do not meet first.
30. Later rounds take the best pairing by five rules in strict order (section 14). A bye is a free win, so a second bye is worse than a rematch. The design's old late-arrival bye rule is gone: it could give a free win to a player with a better record.
31. Rule 3 counts earlier meetings, so it reads "as few earlier meetings as possible". One third meeting costs the same as two second meetings; that never mattered in testing.
32. Exact pairing up to 20 seats, a bounded search above. Exact takes about 2 ms at 20 seats (section 21); the search still keeps the rules and says when it stopped early.
33. A pod holds at most 128 players and 10 rounds. Inside that range the rule weights never mix.

**Results**
34. A bye counts as a 2-0 match win and is left out of opponents' averages. This is the usual tournament practice.
35. A bare win, draw or loss counts as 2-0, 1-1 or 0-2 in games. A quick report should not cost game percentage.
36. A missed round counts as a 0-2 loss, casual pods included. This follows the tournament rules for late entries, and one rule for every pod keeps standings comparable.
37. A concession after winning a game is stored 2-1; an intentional draw before any game is 0-0-3; time in game 1 is 0-0-1; 0-0 is refused. These follow the tournament rules.
38. Players report only their own match, only in the latest round, and a report that disagrees raises a dispute for the host. Older rounds are the host's to change.
39. A dispute blocks only finishing, and a stale round only warns. The room keeps playing while the host checks.

**Changes to a pod**
40. A drop gives up an unreported match (2-1 if the player who dropped won a game). The opponent should not wait.
41. Only the host reinstates. It is a judgment call.
42. A late arrival takes a loss for each missed round and joins by repair or in the next round. A late player never takes a new bye in a round that had none, host pairs included (`late-bye`). The ways out: reopen a match that has no result, wait for the next round, or undo the round and start it again. Arriving late should not earn a free win.
43. Rounds are set only before round 1, from 1 to 10, with 3 by default and 1 for 2 players. The tournament rules fix the count once it is announced.
44. A player is removed only before round 1; after that they drop. Played rounds stay on the record.
45. Undo works only on the latest round, and repair only on the open part of it, never on a complete round. Fixing one table must not reshuffle the room.
46. The host can reopen a finished pod. Late corrections happen.
47. Moving a player between pods is a server action and only before round 1. After that the rounds belong to the pod.
48. The id `host` is reserved. It marks host reports.

**Standings**
49. The usual tournament tiebreakers: points, OMW, GWP, OGW, each percentage at least 33 percent, all as exact fractions. Exact fractions never split a true tie.
50. An opponent met twice counts twice in OMW and OGW. This reads the rule's intent rather than its words; keep it so nobody changes it later.
51. Players level on all four share a place and are listed in seeded lot order. The lot only orders the list; it never decides a place.
52. Dropped players stay in the standings, marked; a player who dropped before playing anything is listed apart in `didNotPlay`.
53. Event standings rank by total points across every flight, then the usual tiebreakers (decision 49), over every counted round across pods; the lot uses the first flight's seed, and a player counts as dropped if they dropped in their last pod. Points reward playing the whole night, and the tiebreakers are the ones players already know.

**Added in the spec revision**
54. Rematch avoidance (rule 3) outranks bye placement (rule 4). The brief asks for both "without rematches wherever possible" and the bye to "the lowest-ranked player who has not had one"; when they clash, a rematch is the worse night for two players, while a bye moved up one place costs nobody a match.
55. `checkStaging` keeps a staged reason only while it is still true: same Cube, same code, same rank, the same Cubes missed, every miss still fitting the Cubes at the tables, and, for `forced-avoid`, the staging's Cubes still at the tables and the staging's input unchanged (decision 62). Otherwise the row gets the reason worked out from the input as it is now, with no misses, and `avoided-after-change` where the staging's `forced-avoid` claim no longer holds. Neither a ballot sent after staging nor a Cube changed by hand may leave a sentence on a seat that is no longer true (walkthrough critique; the fit test since the 2026-12-09 check, E2).
56. One vote shape, `CubeVote`, made by one function, `cubeVotes`. The staging tallies and the vote totals the server stores at fire counted the same thing in two places with two shapes (coverage critique).
57. Kept in Stage 1 though no Stage 1 route calls them: the alternatives, `words.ts`, `diffSeatings` and `moveOptions`. They are pure, cheap to test now while the rules are fresh, and the page stage needs them; `words.ts` is also how the tests check the brief's "explainable" bar (DATA-AND-API.md decision 69).

**Added in the 2026-12-09 amendment** (besides decisions 8, 9 and 24, rewritten above)
58. A late player may take the next round's bye. Missed rounds count as losses, so a late player sorts low and is often the lowest-ranked player without a bye; giving it to them is common tournament practice. Decision 42 still keeps them off a new bye in the round they join.
59. `reasonText` takes `lineupBy`, how the Cubes that run were chosen. With one table, a player at a Cube they marked is told the Cube won the vote, that it won an exact tie, that the host chose it, or that nobody ranked a Cube; each sentence must be true for the night it describes (the tie, S16, since the 2026-12-09 check). The engine works `lineupBy` out, not the page: `StageResult` and `StagingCheck` carry it, and the server stores the value of the seating that fired (DATA-AND-API.md section 6), since a page has no count to read it from.

**Added in the 2026-12-09 check of the amendment**
60. A player reads one sentence, "lost the tiebreak", for a tie settled by the draw and for one settled by avoid marks; the host reads which. With "lost the draw" for one and "lost the tie" for the other, the player sentence for an avoid-mark tie could only mean marks, and on a small night that tells a player who marked the Cube they wanted.
61. A `held` miss carries null `wanted` and `open`. Its sentence needs neither, and the prototypes never set them (S17); `types.ts` had said they were set.

**Added in the 2026-12-09 orchestrator patch** (besides decision 55, amended above)
62. A staging carries `inputKey`, the key of the cleaned input it read (section 10), and `checkStaging` keeps a staged `forced-avoid` only while the input as it is now has the same key and the tables hold the staging's Cubes; otherwise a row that would still be `forced-avoid` is written `avoided-after-change`. A `forced-avoid` says no seating of the Cubes that run does better, which is a claim about everyone's marks: another player's ballot, a player joining or leaving, a priority, a Cube on offer or an override can make it false while the player's own reason, all rule 3 compared before, stays the same. In E2's second part b1 drops a mark, and b5's kept sentence would have said no seating does better while the same check warned `more-avoided` with fewest 0; on 106 nights where most players mark one Cube, after one other ballot changed, the old rule kept all 442 staged `forced-avoid` rows, and on 70 of those nights the check itself warned `more-avoided` for 296 of them. `proposal_stale` could not carry this: it records whether the host has seen the input change, not whether the input is the staging's, and `edit-seating` clears it once the host has seen every change (DATA-AND-API.md decision 63) while the claim stays false. A key keeps `checkStaging`'s signature and the server's rules as they are, and on a staged result the check behaves exactly as before. Rejected: comparing only the player's own reason (the gap this closes), and storing the whole staging input beside the staging to compare (larger, and the server already holds the input).

## 25. The owner's answers

The owner answered all 13 on 2026-12-11. It is one list, numbered the same here, in SPEC.md section 5 and in DATA-AND-API.md section 15; a new question would join it as number 14. Every default the build follows stays, so no code changed, and changing one later is still a small, local change. Every other question from earlier drafts is a decision with its reason: carry, missed rounds, event standings, byes against rematches and late byes in section 24 (decisions 24, 36, 53, 54 and 58); host actions without a version check and contested holds in DATA-AND-API.md section 14 (decisions 57 and 22).

**Before the first real draft**

1. **Who may start a draft.** Changed 2026-12-22 ("open it up"): anyone, after a human check, at most 3 new drafts per address an hour and at most 40 players a draft. The shared host key is optional and lifts a draft to 120 players (DATA-AND-API.md section 3, decision 76). Before that the answer was the host key for every draft, since a start anyone can use on a public site invites junk drafts; the limits and the human check are the guard now. `closed` stops every new draft, and `key` goes back to hosts only.
2. **The slate rule.** Kept: the vote picks the Cubes at every table count; avoid marks steer seats and break exact ties; the host sees the slate with the fewest avoided seats, with its price, and can switch in one action (sections 5 and 7, decisions 8 and 9). Turned down: fewest avoided seats first, where only the slates with the fewest avoided seats can win and then the vote decides. S12 both ways: the vote runs Lantern, 7 of 8 players get their first choice and 1 (Hal) sits at a Cube they marked; fewest avoided seats first would run Thicket, 1 first choice, 5 second, 2 at a Cube they did not rank and nobody at a marked Cube. A host who thinks Hal's mark matters more that night switches.
3. **Table sizes.** Kept: 2 to 11 players make one table and 12 make two tables of 6; 14 make 8/6 and 18 make 10/8, so no table has a bye (section 4). The host can set the table count. A night never has more tables than Cubes on offer, so the choice only touched a night of 12 with two or more Cubes, and two tables there let a second Cube run. Turned down: one table by default up to 12 players, which would need a 540-card Cube at 45 cards a player.
4. **Avoid marks per ballot.** Kept: at most 2 (the engine takes any number, decision 15). Two let a player dodge the Cubes they really dislike; more would make seating harder and weaken the vote.
5. **Retention.** Kept: a 7-day fix window after a draft closes; after it, handles and results stay public for good. Ballots and private seat data are cleared at close. The results are the data for Library stats and social posts, players only ever give a handle they picked, and the owner can delete any one draft (DATA-AND-API.md section 7). Before the pages launch, the privacy page says so in a line on drafts.
6. **Players dropping themselves.** Kept: players may drop themselves, and hosts may drop anyone. A wrong drop caught before the next round is paired takes one host `reinstate` to undo. Caught later, the rounds paired since stay missed, each a 0-2 loss, though `repair` can still pull the player into the latest round while it is open (section 16).

**Before big days or the event stage**

7. **Workers Paid.** Approved: Workers Paid ($5 a month) is turned on for any month that has a day over 40 players (DATA-AND-API.md section 13, step 9). If the check in a real Worker before launch (DATA-AND-API.md section 12) finds that `start-round` in a pod of more than 20 players takes 8 ms of CPU or more, near the free plan's 10 ms, any day with such a pod turns it on too.
8. **Seat caps per Cube.** Not for weekly drafts; the host watches card counts. Before the first all-day event on the tool, such as a Cube Quarterly Celebration, a later stage gives each Cube a seat cap from its card count (a 360-card Cube seats at most 8 at 45 cards each), and the engine honors it. The Cube Library already keeps each Cube's card count (from Cube Cobra, refreshed daily, sometimes empty), but drafts do not read it yet, so that stage reads it, and the host enters a count for a Cube run by name or one with none.
9. **Vote totals in public.** One night's totals never go public, since in a small room they can show who ranked what; hosts see them until the draft freezes, 7 days after close. Season numbers that point at no player, such as the most-drafted Cubes of a quarter, can go public with the Library stats stage.
10. **Cubes not in the Library.** Yes: a later stage lets the owner link a Cube that ran by name to its Library id once it is approved, so its nights count. A draft can still run any Cube by name; until the owner links it, its nights do not count in Library stats.

**Cloudflare settings that touch the whole site** (owner, dashboard; Stage 1 needs none of them)

11. **The zone's free rate limiting rule.** Yes: drafts get it before the first big event (DATA-AND-API.md section 13, step 10), if nothing else on the site uses it by then. Drafts keep their own limits in their database either way; the rule is a free wall in front of it.
12. **The pages.dev address.** Yes: the owner sets up a Bulk Redirect that sends `theludarium.pages.dev` to theludarium.com, keeping the path and query string (DATA-AND-API.md section 13, step 11), so the site has one address. Branch previews keep working, and drafts already refuse that address.
13. **Previews behind Access.** No: previews stay open, so they can be shared for review. Drafts on a preview never touch production data (DATA-AND-API.md section 9).
