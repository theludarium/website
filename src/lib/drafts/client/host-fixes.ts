// The pure logic of the pod fixes on the Pods tab: when a player may be taken out or moved, which Cubes a pod can
// change to, the re-pair draft and its preview, and the seat order draft. The preview runs the real engine
// (`applyPodAction`) on a copy of the pod state: it is shown, never sent, and the server decides again (rule R12).
// The rules here mirror what the server refuses, so a page hides a control the server would turn down; the server
// still has the last word. No clock, no I/O, never changes what it is given. Host pages only.
// Spec: docs/drafts/PAGES.md sections 4.6, 4.9 and 15.
import { applyPodAction } from '../pod.ts';
import type { PodView, Snapshot } from '../shared.ts';
import type { CubeId, Match, PlayerId, PodAction, PodOutcome, Round } from '../types.ts';
import type { HostUi } from './model.ts';

const live = (snapshot: Snapshot): boolean => snapshot.draft.status === 'live';
const done = (pod: PodView): boolean => pod.state.finished || pod.status === 'finished';
const latestRound = (pod: PodView): Round | null => pod.state.rounds[pod.state.rounds.length - 1] ?? null;
const flightPods = (snapshot: Snapshot, pod: PodView): PodView[] => snapshot.pods.filter((other) => other.flightId === pod.flightId);

/** True while a player may be taken out of this pod: the draft is live, the pod is not finished and round 1 is not paired. */
export function canTakeOut(snapshot: Snapshot, pod: PodView): boolean {
  return live(snapshot) && !done(pod) && pod.state.rounds.length === 0;
}

/**
 * The other pods of the flight a player of this pod may move to, in pod order. Empty when a move is not allowed:
 * the draft is not live, this pod is finished, or any pod of the flight has paired a round.
 */
export function moveTargets(snapshot: Snapshot, pod: PodView): PodView[] {
  if (!live(snapshot) || done(pod)) return [];
  const pods = flightPods(snapshot, pod);
  if (pods.some((other) => other.state.rounds.length > 0)) return [];
  return pods.filter((other) => other.id !== pod.id && !done(other)).sort((a, b) => a.table - b.table);
}

/** True while the seat order may change: live, not finished, no round paired, nobody dropped, and two players or more. */
export function canReseat(snapshot: Snapshot, pod: PodView): boolean {
  return live(snapshot) && !done(pod) && pod.state.rounds.length === 0 && pod.state.players.length > 1 && pod.state.players.every((player) => player.droppedAfter === null);
}

/**
 * The round a re-pair would work on: the pod's latest, while the draft is live, the pod is not finished and that
 * round still has a match with no result. Null when there is nothing to pair again; the engine refuses a round
 * with every result in.
 */
export function repairRound(snapshot: Snapshot, pod: PodView): number | null {
  if (!live(snapshot) || done(pod)) return null;
  const round = latestRound(pod);
  if (round === null || round.matches.every((match) => match.result !== null)) return null;
  return round.number;
}

/**
 * The Cubes this pod can change to: `spare` are on offer and at no pod of its flight; `swaps` are the other pods
 * of the flight, which trade Cubes with it in one write. Live and in the fix window, a finished pod included.
 * Both empty on a frozen draft.
 */
export function cubeChoices(snapshot: Snapshot, pod: PodView): { spare: CubeId[]; swaps: PodView[] } {
  const status = snapshot.draft.status;
  if (status !== 'live' && status !== 'closed') return { spare: [], swaps: [] };
  const pods = flightPods(snapshot, pod);
  const taken = new Set<CubeId>(pods.map((other) => other.cubeId));
  taken.add(pod.cubeId);
  return {
    spare: snapshot.cubes.map((cube) => cube.id).filter((id) => !taken.has(id)),
    swaps: pods.filter((other) => other.id !== pod.id && other.cubeId !== pod.cubeId).sort((a, b) => a.table - b.table),
  };
}

/** The re-pair sheet's draft, as `ui.repair` holds it. */
export type RepairDraft = NonNullable<HostUi['repair']>;

/** A re-pair draft with nothing ticked. */
export function emptyRepair(): RepairDraft {
  return { reopen: [], pullIn: [], hand: false, pairs: [], pick: null };
}

/** What a re-pair can touch in the latest round: `open` matches with two players and no result, and `late` players who missed it and have not dropped. */
export function repairCandidates(pod: PodView): { open: Match[]; late: PlayerId[] } {
  const round = latestRound(pod);
  if (round === null) return { open: [], late: [] };
  return {
    open: round.matches.filter((match) => match.b !== null && match.result === null),
    late: pod.state.players.filter((player) => player.droppedAfter === null && player.missed.includes(round.number)).map((player) => player.id),
  };
}

/** True when this match of the open round is ticked: either player is in the draft's `reopen` list. */
export function isReopened(draft: RepairDraft, match: Match): boolean {
  return draft.reopen.includes(match.a) || (match.b !== null && draft.reopen.includes(match.b));
}

/**
 * One tick or untick. `reopen` works on a whole match: a player's id ticks their match, and a second tap on
 * either player unticks it. `pull` ticks one late player. Either way the hand pairs start over, since the
 * players to pair have changed.
 */
export function toggleRepair(pod: PodView, draft: RepairDraft, playerId: PlayerId, which: 'reopen' | 'pull'): RepairDraft {
  const fresh = { hand: draft.hand, pairs: [], pick: null };
  if (which === 'pull') {
    const pullIn = draft.pullIn.includes(playerId) ? draft.pullIn.filter((id) => id !== playerId) : [...draft.pullIn, playerId];
    return { ...fresh, reopen: [...draft.reopen], pullIn };
  }
  const match = latestRound(pod)?.matches.find((m) => m.a === playerId || m.b === playerId) ?? null;
  const pair = match === null ? [playerId] : [match.a, match.b];
  const on = draft.reopen.some((id) => pair.includes(id));
  const reopen = on ? draft.reopen.filter((id) => !pair.includes(id)) : [...draft.reopen, match === null ? playerId : match.a];
  return { ...fresh, reopen, pullIn: [...draft.pullIn] };
}

/** The draft with pairing by hand on or off. Either way the hand pairs start over. */
export function setRepairMode(draft: RepairDraft, hand: boolean): RepairDraft {
  return { reopen: [...draft.reopen], pullIn: [...draft.pullIn], hand, pairs: [], pick: null };
}

/** The draft with one hand pair taken back, by its place in the list. Any other number changes nothing. */
export function unpair(draft: RepairDraft, index: number): RepairDraft {
  if (!Number.isInteger(index) || index < 0 || index >= draft.pairs.length) return draft;
  return { ...draft, pairs: draft.pairs.filter((_, i) => i !== index), pick: null };
}

/**
 * The draft held to the latest pod, for after a result came in first: ticks whose match is no longer open or
 * whose player is no longer late are dropped. When any tick goes, the hand pairs start over.
 */
export function trimRepair(pod: PodView, draft: RepairDraft): RepairDraft {
  const { open, late } = repairCandidates(pod);
  const reopen = draft.reopen.filter((id) => open.some((match) => match.a === id || match.b === id));
  const pullIn = draft.pullIn.filter((id) => late.includes(id));
  if (reopen.length === draft.reopen.length && pullIn.length === draft.pullIn.length) return draft;
  return { reopen, pullIn, hand: draft.hand, pairs: [], pick: null };
}

/** What `repairPreview` shows when the engine would take the re-pair. */
export type RepairLook = {
  ok: true;
  /**
   * The whole round as it would stand. While hand pairs are still missing, only the matches that stay. The matches
   * that stay are exact. For a new match only the two players are sure: the engine orders the players with the
   * pod's seed, which no page ever holds, so which name comes first and which match number it gets may differ.
   */
  matches: Match[];
  /** The matches the re-pair makes, bye last. Empty while hand pairs are still missing. Show the pairs, not the numbers. */
  fresh: Match[];
  /** Every player who is paired again. */
  all: PlayerId[];
  /** By hand: the players still to pair. Empty when the engine pairs. */
  pool: PlayerId[];
  /** True when a tap on Re-pair can be sent: the engine pairs, or the hand pairs cover everyone. */
  ready: boolean;
  /**
   * True when the pairs in `fresh` are the pairs the server will answer: the host paired by hand, or at most two
   * players are paired again. The engine settles its own ties with the seed, so its pairing of three players or
   * more is a guess and a page must not show it as fact.
   */
  exact: boolean;
};

const sameMatch = (x: Match, y: Match): boolean => x.table === y.table && x.a === y.a && x.b === y.b;

type RepairAction = Extract<PodAction, { type: 'repair' }>;

/**
 * The engine's answer to one re-pair on a deep copy of the pod state, with a seed of 0 in place of the one the
 * server keeps. Never throws: a state the engine cannot read is the refusal `bad-pod`.
 */
function tryRepair(pod: PodView, action: RepairAction): PodOutcome {
  try {
    return applyPodAction({ ...structuredClone(pod.state), seed: 0 }, action);
  } catch {
    return { error: 'bad-pod' };
  }
}

/**
 * The round as it would stand after this re-pair, and the pool still to pair by hand. Shown, never sent. A
 * refusal carries the engine's own code, for `hostMessageFor` with `from: 'pod'`.
 */
export function repairPreview(pod: PodView, draft: RepairDraft): RepairLook | { ok: false; error: string } {
  const round = latestRound(pod);
  if (round === null) return { ok: false, error: 'no-such-round' };
  const base: RepairAction = { type: 'repair', actor: { role: 'host' }, round: round.number, reopen: [...draft.reopen], pullIn: [...draft.pullIn] };
  const auto = tryRepair(pod, base);
  if ('error' in auto) return { ok: false, error: auto.error };
  const after = auto.state.rounds[auto.state.rounds.length - 1]?.matches ?? [];
  // A match stays when the host did not tick it and the round still holds it as it was. The bye always goes back in.
  const kept = round.matches.filter(
    (match) => match.b !== null && !isReopened(draft, match) && after.some((now) => sameMatch(now, match) && (now.result === null) === (match.result === null)),
  );
  const freshOf = (matches: readonly Match[]): Match[] => matches.filter((match) => !kept.some((old) => sameMatch(old, match)));
  const made = freshOf(after);
  const all: PlayerId[] = [];
  for (const match of made) {
    all.push(match.a);
    if (match.b !== null) all.push(match.b);
  }
  if (!draft.hand) return { ok: true, matches: after, fresh: made, all, pool: [], ready: true, exact: all.length <= 2 };
  const paired = new Set<PlayerId>();
  for (const [a, b] of draft.pairs) {
    paired.add(a);
    if (b !== null) paired.add(b);
  }
  const pool = all.filter((id) => !paired.has(id));
  if (pool.length > 0) return { ok: true, matches: kept, fresh: [], all, pool, ready: false, exact: true };
  const byHand = tryRepair(pod, { ...base, pairs: draft.pairs.map(([a, b]): [PlayerId, PlayerId | null] => [a, b]) });
  if ('error' in byHand) return { ok: false, error: byHand.error };
  const matches = byHand.state.rounds[byHand.state.rounds.length - 1]?.matches ?? [];
  return { ok: true, matches, fresh: freshOf(matches), all, pool: [], ready: true, exact: true };
}

/**
 * One tap while pairing by hand. `pool` is the players still to pair. The first tap picks a player, a second tap
 * on the same player lets go, and a tap on another pairs the two. A null `playerId` is the bye: it goes to the
 * picked player, and only while the pool is odd, so there is never more than one. A tap that fits none of this
 * changes nothing, so the pairs never name a player twice or a player outside the pool.
 */
export function pairStep(draft: RepairDraft, pool: readonly PlayerId[], playerId: PlayerId | null): RepairDraft {
  const pick = draft.pick !== null && pool.includes(draft.pick) ? draft.pick : null;
  if (playerId === null) {
    if (pick === null || pool.length % 2 === 0 || draft.pairs.some(([, b]) => b === null)) return draft;
    return { ...draft, pairs: [...draft.pairs, [pick, null]], pick: null };
  }
  if (!pool.includes(playerId)) return draft;
  if (pick === playerId) return { ...draft, pick: null };
  if (pick === null) return { ...draft, pick: playerId };
  return { ...draft, pairs: [...draft.pairs, [pick, playerId]], pick: null };
}

/** Every player of the pod, seat 1 first. */
export function seatOrder(pod: PodView): PlayerId[] {
  return [...pod.state.players].sort((a, b) => a.seat - b.seat).map((player) => player.id);
}

/** The order with one player moved one place up (-1) or down (1). The same order at either end, and for a player it does not hold. */
export function moveInOrder(order: readonly PlayerId[], playerId: PlayerId, by: -1 | 1): PlayerId[] {
  const out = [...order];
  const from = out.indexOf(playerId);
  const to = from + by;
  if (from < 0 || to < 0 || to >= out.length) return out;
  [out[from], out[to]] = [out[to], out[from]];
  return out;
}

/**
 * The seat order draft held to the latest pod: players who left are dropped and new players go to the end, in
 * seat order. The pod's own order when there is no draft.
 */
export function reseatDraft(pod: PodView, draft: readonly PlayerId[] | null | undefined): PlayerId[] {
  const now = seatOrder(pod);
  if (!Array.isArray(draft)) return now;
  const kept = draft.filter((id, i) => now.includes(id) && draft.indexOf(id) === i);
  return [...kept, ...now.filter((id) => !kept.includes(id))];
}
