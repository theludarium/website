// Everything the Cube drafts pages work out from one snapshot for players and shared views: names, the phase a
// player is in, the ranking to draw, the seat, the match, round facts, who waits for a seat, and standings. Pure:
// a snapshot in, plain facts out. No words and no markup live here. "Ballot" is the word in code only; the page
// says "your ranking". Spec: docs/drafts/PAGES.md sections 3.1, 3.5 and 15.
import { DRAFT_LIMITS } from '../shared.ts';
import type { PodView, PublicView, Snapshot } from '../shared.ts';
import type { CubeId, Match, Names, PlayerId, ReasonFacts, Round, SeatRow, StandingRow } from '../types.ts';
import type { Pending, PlayerPhase, PlayerUi, Trouble } from './model.ts';
import type { Door } from './store.ts';

/** What a name reads as once its player or Cube is gone from the snapshot. */
export const REMOVED = { player: 'a removed player', cube: 'a removed Cube' } as const;

/** A name map that answers every id: the name when there is one, else the fallback. `has` still tells the truth. */
class NameMap extends Map<string, string> {
  readonly fallback: string;
  constructor(entries: readonly (readonly [string, string])[], fallback: string) {
    super(entries);
    this.fallback = fallback;
  }
  override get(id: string): string {
    return super.get(id) || this.fallback;
  }
}

/** An id that is gone reads 'a removed player' or 'a removed Cube'. */
export function namesOf(view: PublicView): Names {
  return {
    cubes: new NameMap(
      view.cubes.map((cube) => [cube.id, cube.name] as const),
      REMOVED.cube,
    ),
    players: new NameMap(
      view.players.map((player) => [player.id, player.handle] as const),
      REMOVED.player,
    ),
  };
}

type Seat = NonNullable<Snapshot['me']>['seats'][number];

/** A flight's number, for ordering; 0 for a flight the snapshot does not list. */
function flightNumber(view: PublicView, flightId: string): number {
  return view.flights.find((flight) => flight.id === flightId)?.number ?? 0;
}

const podOf = (view: PublicView, podId: string): PodView | null => view.pods.find((pod) => pod.id === podId) ?? null;
const podDone = (pod: PodView): boolean => pod.state.finished || pod.status === 'finished';
const roundComplete = (round: Round): boolean => round.matches.every((match) => match.result !== null);
const latestRound = (pod: PodView): Round | null => (pod.state.rounds.length > 0 ? pod.state.rounds[pod.state.rounds.length - 1] : null);

/**
 * The seat this player's screens are about: the seat in a pod that is still going when there is one, else the
 * last one, each time from the newest flight. Null with no seat in a pod the snapshot lists.
 */
function currentSeat(snapshot: Snapshot): { seat: Seat; pod: PodView } | null {
  const seats: { seat: Seat; pod: PodView; flight: number }[] = [];
  for (const seat of snapshot.me?.seats ?? []) {
    const pod = podOf(snapshot, seat.podId);
    if (pod !== null) seats.push({ seat, pod, flight: flightNumber(snapshot, seat.flightId) });
  }
  if (seats.length === 0) return null;
  seats.sort((a, b) => b.flight - a.flight);
  return seats.find((item) => !podDone(item.pod)) ?? seats[0];
}

/**
 * The one phase a player is in. The rows are tried in the order of section 3.1 and the first that fits wins:
 * trouble, home, opening, record, join, watch, door, then the phases of a player who is in (rank, a seat in a pod
 * that is still going, wait-seat, done).
 *
 * Two readings of the spec are settled here. A held door leads to `join` only while the door is open or not yet
 * known, because a shut door refuses every join; a shut door reads `door` with `shut: true`. And a player who is in
 * but fits no other row (no seat, nothing to rank) reads `wait-seat`, since a host has to place them.
 */
export function playerPhase(input: { slug: string | null; snapshot: Snapshot | null; trouble: Trouble | null; door: Door | null; watching: boolean }): PlayerPhase {
  const { slug, snapshot, trouble, door, watching } = input;
  if (trouble !== null) return { kind: 'trouble', why: trouble };
  if (slug === null) return { kind: 'home' };
  if (snapshot === null) return door === null ? { kind: 'opening' } : { kind: 'join' };
  const status = snapshot.draft.status;
  if (status === 'closed' || status === 'frozen') return { kind: 'record', status };
  const me = snapshot.me;
  if (me === null) {
    if (door !== null && snapshot.draft.doorOpen) return { kind: 'join' };
    if (watching) return { kind: 'watch' };
    return { kind: 'door', shut: !snapshot.draft.doorOpen };
  }
  // Rank: entered in a flight that is open or staged. The newest such flight wins.
  const ranking = snapshot.flights
    .filter((flight) => (flight.status === 'open' || flight.status === 'staged') && me.entries.some((entry) => entry.flightId === flight.id))
    .sort((a, b) => b.number - a.number)[0];
  if (ranking !== undefined) return { kind: 'rank', flightId: ranking.id };
  const current = currentSeat(snapshot);
  if (current === null) return { kind: 'wait-seat' };
  const { pod } = current;
  if (!podDone(pod)) {
    const latest = latestRound(pod);
    if (latest === null) return { kind: 'seat', podId: pod.id };
    if (!roundComplete(latest)) return { kind: 'round', podId: pod.id, round: latest.number };
    return { kind: 'between', podId: pod.id };
  }
  // Every pod of theirs is finished. A flight that runs without them means they wait for a seat in it.
  const seatedIn = new Set(me.seats.map((seat) => seat.flightId));
  if (snapshot.flights.some((flight) => flight.status === 'running' && !seatedIn.has(flight.id))) return { kind: 'wait-seat' };
  return { kind: 'done', podId: pod.id };
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((item, i) => item === b[i]);
const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((item) => b.includes(item));

/** The write kind of a ranking, as the outbox names it: the action's own name. */
const BALLOT_KIND = 'ballot';

/**
 * Which ranking the screen draws (section 3.5). The local order wins while it has an unsent edit (`dirty`) or
 * while a ranking write has not settled, whatever its state, so a poll never moves a row under a thumb. Otherwise
 * the server's copy shows. `hostAlso` is true when the local order is dirty and a host entered a different ranking.
 *
 * The server's copy is the entry of the flight being edited. With no local ranking it is the last entry, which is
 * the newest flight. A contested phone sees no stored ranking, so the server's copy reads as empty there.
 */
export function ballotShown(
  me: Snapshot['me'],
  local: PlayerUi['ballot'],
  pending: readonly Pending[],
): { ranking: CubeId[]; avoid: CubeId[]; source: 'local' | 'server'; hostAlso: boolean } {
  const entries = me?.entries ?? [];
  const entry = (local === null ? entries[entries.length - 1] : entries.find((item) => item.flightId === local.flightId)) ?? null;
  const stored = entry?.ballot ?? null;
  const unsettled = pending.some((write) => write.kind === BALLOT_KIND);
  if (local !== null && (local.dirty || unsettled)) {
    const differs = stored !== null && !(sameList(stored.ranking, local.ranking) && sameSet(stored.avoid, local.avoid));
    return {
      ranking: [...local.ranking],
      avoid: [...local.avoid],
      source: 'local',
      hostAlso: local.dirty && entry?.enteredBy === 'host' && differs,
    };
  }
  return { ranking: stored === null ? [] : [...stored.ranking], avoid: stored === null ? [] : [...stored.avoid], source: 'server', hostAlso: false };
}

/**
 * This player's seat: the pod, the seat number, the players on either side around the table, and the row and
 * facts that `reasonText` needs. `row` and `facts` are null when the private parts are hidden (a contested phone,
 * or a closed draft). With two at the pod both sides are the same player; alone, both are null. Null with no seat.
 */
export function mySeat(
  snapshot: Snapshot,
): { pod: PodView; seat: number; before: PlayerId | null; after: PlayerId | null; row: SeatRow | null; facts: ReasonFacts | null } | null {
  const me = snapshot.me;
  const current = currentSeat(snapshot);
  if (me === null || current === null) return null;
  const { pod, seat } = current;
  const around = [...pod.state.players].sort((a, b) => a.seat - b.seat);
  const at = around.findIndex((player) => player.id === me.playerId);
  if (at < 0) return null;
  const count = around.length;
  const before = count > 1 ? around[(at - 1 + count) % count].id : null;
  const after = count > 1 ? around[(at + 1) % count].id : null;
  const number = around[at].seat;
  const row: SeatRow | null =
    seat.reason !== null && seat.rank !== null && seat.avoided !== null && seat.carry !== null
      ? { playerId: me.playerId, table: pod.table, seat: number, cubeId: pod.cubeId, rank: seat.rank, avoided: seat.avoided, carry: seat.carry, reason: seat.reason }
      : null;
  const pods = snapshot.pods.filter((item) => item.flightId === pod.flightId);
  const facts: ReasonFacts | null =
    seat.lineupBy !== null ? { tables: pods.length, players: pods.reduce((sum, item) => sum + item.state.players.length, 0), lineupBy: seat.lineupBy } : null;
  return { pod, seat: number, before, after, row, facts };
}

/**
 * A player's place in the pod's latest round. Null before round 1, or when the player is not in the pod. `match`
 * is null when they sit out the round. `side` says which side of the match they are, so a result stored from side
 * a can be told from theirs. `bye` is true for the bye, where `opponent` is null.
 */
export function myMatch(
  pod: PodView,
  playerId: PlayerId,
): { round: Round; match: Match | null; side: 'a' | 'b' | null; opponent: PlayerId | null; bye: boolean } | null {
  const round = latestRound(pod);
  if (round === null || !pod.state.players.some((player) => player.id === playerId)) return null;
  const match = round.matches.find((item) => item.a === playerId || item.b === playerId) ?? null;
  if (match === null) return { round, match: null, side: null, opponent: null, bye: false };
  const side = match.a === playerId ? 'a' : 'b';
  return { round, match, side, opponent: side === 'a' ? match.b : match.a, bye: match.b === null };
}

/**
 * The pod's latest round in numbers. `latest` is 0 before round 1. `matches` and `reported` leave the bye out.
 * `disputes` counts open disputes in every round, since any one of them stops the next round. `next` is the round
 * a host can pair now, or null: while a round is open, once the planned rounds are played, or once finished.
 */
export function roundFacts(pod: PodView): { latest: number; complete: boolean; reported: number; matches: number; disputes: number; next: number | null } {
  const round = latestRound(pod);
  const disputes = pod.state.rounds.reduce((sum, item) => sum + item.matches.filter((match) => match.dispute !== null).length, 0);
  if (round === null) return { latest: 0, complete: false, reported: 0, matches: 0, disputes, next: podDone(pod) ? null : 1 };
  const played = round.matches.filter((match) => match.b !== null);
  const complete = roundComplete(round);
  const next = !podDone(pod) && complete && round.number < pod.state.plannedRounds ? round.number + 1 : null;
  return { latest: round.number, complete, reported: played.filter((match) => match.result !== null).length, matches: played.length, disputes, next };
}

/**
 * Players who wait for a seat: a flight is running and they have no seat in a pod of any running flight. In the
 * order of the snapshot's player list. Empty when no flight is running.
 */
export function waitingPlayers(snapshot: Snapshot): PlayerId[] {
  const running = new Set(snapshot.flights.filter((flight) => flight.status === 'running').map((flight) => flight.id));
  if (running.size === 0) return [];
  const seated = new Set<PlayerId>();
  for (const pod of snapshot.pods) if (running.has(pod.flightId)) for (const player of pod.state.players) seated.add(player.id);
  return snapshot.players.filter((player) => !seated.has(player.id)).map((player) => player.id);
}

/**
 * The standings to show. A pod id that the snapshot lists gives that pod's rows, final once the pod is finished.
 * Null, or an id that is gone, gives the whole event, final only when `standingsFinal` is true and a pod exists.
 * With one pod there are no event standings, so that pod's rows are the answer.
 */
export function standingsFor(view: PublicView, podId: string | null): { rows: readonly StandingRow[]; scope: 'pod' | 'event'; final: boolean } {
  const pod = podId === null ? null : podOf(view, podId);
  if (pod !== null) return { rows: pod.standings.rows, scope: 'pod', final: podDone(pod) };
  if (view.standings !== null) return { rows: view.standings, scope: 'event', final: view.standingsFinal && view.pods.length > 0 };
  if (view.pods.length === 1) return { rows: view.pods[0].standings.rows, scope: 'pod', final: podDone(view.pods[0]) };
  return { rows: [], scope: 'event', final: false };
}

/** When host fixes stop, in milliseconds: 7 days after `closedAt`. Null while `closedAt` is null. */
export function fixWindowEnds(view: PublicView): number | null {
  const closedAt = view.draft.closedAt === null ? Number.NaN : Date.parse(view.draft.closedAt);
  return Number.isFinite(closedAt) ? closedAt + DRAFT_LIMITS.fixWindowDays * 86_400_000 : null;
}
