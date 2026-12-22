// What changed between two snapshots of a Cube draft: the mark a pod fix is checked against, who joined, left or
// ranked again since the host looked, and what to say aloud. Pure, with no imports but types, so both pages hold it.
// Spec: docs/drafts/PAGES.md sections 6.4, 6.5, 11.1 and 15.
import type { PodView, Snapshot } from '../shared.ts';
import type { Match, PlayerId, Round } from '../types.ts';

/** The target of a host's pod fix, named at the tap. */
export type PodFix =
  | { kind: 'match'; podId: string; round: number; playerId: PlayerId }
  | { kind: 'player'; podId: string; playerId: PlayerId }
  | { kind: 'late'; podId: string; playerId: PlayerId }
  | { kind: 'pod-cube'; podId: string; withPodId?: string };

// ---------- small readers ----------

const podOf = (snapshot: Snapshot, podId: string): PodView | null => snapshot.pods.find((pod) => pod.id === podId) ?? null;

const roundOf = (pod: PodView, number: number): Round | null => pod.state.rounds.find((round) => round.number === number) ?? null;

/** The number of the pod's latest round; 0 before round 1. */
function latestRound(pod: PodView): number {
  let latest = 0;
  for (const round of pod.state.rounds) if (round.number > latest) latest = round.number;
  return latest;
}

const matchOf = (round: Round, playerId: PlayerId): Match | null => round.matches.find((match) => match.a === playerId || match.b === playerId) ?? null;

/** The round the player was last counted in, or null while they are in the pod or not of it. */
function droppedAfter(pod: PodView, playerId: PlayerId | null): number | null {
  if (playerId === null) return null;
  return pod.state.players.find((player) => player.id === playerId)?.droppedAfter ?? null;
}

// ---------- the pod fix mark ----------

/**
 * A short text of a fix's target as this snapshot shows it. Two snapshots give the same mark exactly when nothing
 * the fix depends on changed between them, so after a 409 `stale` the same mark means the fix may go again by
 * itself, and a different one means the host must look first (section 6.5).
 *
 * `match` (`set-result`): that player's match in that round, the round's stale flag, and both players' drops.
 * `player` (`drop`, `reinstate`): that player's drop and missed rounds, and the latest round number.
 * `late` (`add-late`): the pod's player ids, the latest round number, and whether the player sits in any pod of
 * the flight. `pod-cube` (`set-pod-cube`): the pod's Cube, and with `withPodId` (a swap) that pod's Cube too.
 */
export function podFixMark(snapshot: Snapshot, fix: PodFix): string {
  const pod = podOf(snapshot, fix.podId);
  if (pod === null) return JSON.stringify([fix.kind, 'no-pod']);
  switch (fix.kind) {
    case 'match': {
      const round = roundOf(pod, fix.round);
      const match = round === null ? null : matchOf(round, fix.playerId);
      if (round === null || match === null) return JSON.stringify(['match', 'no-match', round !== null]);
      return JSON.stringify([
        'match',
        match.a,
        match.b,
        match.result,
        match.reportedBy,
        match.dispute,
        round.stale,
        droppedAfter(pod, match.a),
        droppedAfter(pod, match.b),
      ]);
    }
    case 'player': {
      const player = pod.state.players.find((one) => one.id === fix.playerId) ?? null;
      return JSON.stringify(['player', player === null ? null : [player.droppedAfter, player.missed], latestRound(pod)]);
    }
    case 'late': {
      const seated = snapshot.pods.some((other) => other.flightId === pod.flightId && other.state.players.some((player) => player.id === fix.playerId));
      return JSON.stringify(['late', pod.state.players.map((player) => player.id), latestRound(pod), seated]);
    }
    case 'pod-cube':
      if (fix.withPodId === undefined) return JSON.stringify(['pod-cube', pod.cubeId]);
      return JSON.stringify(['pod-cube', pod.cubeId, podOf(snapshot, fix.withPodId)?.cubeId ?? 'no-pod']);
    default:
      return JSON.stringify(['unknown']);
  }
}

// ---------- who changed since the host looked ----------

export type Changed = { joined: PlayerId[]; left: PlayerId[]; reranked: PlayerId[] };

/** Each entered player's ranking as the host part shows it, as one text: the stored lists, or when they last changed. */
function rankings(snapshot: Snapshot): Map<PlayerId, string> {
  const marks = new Map<PlayerId, string>();
  for (const flight of snapshot.host?.flights ?? []) {
    const ballots = new Map<PlayerId, string>();
    for (const player of flight.input?.players ?? []) ballots.set(player.id, JSON.stringify(player.ballot));
    for (const entry of flight.entries) {
      const mark = `${flight.id}:${entry.hasBallot}:${ballots.get(entry.playerId) ?? entry.updatedAt}`;
      marks.set(entry.playerId, `${marks.get(entry.playerId) ?? ''}|${mark}`);
    }
  }
  return marks;
}

/**
 * Who joined, who left and who changed a ranking between two snapshots, each in the newer snapshot's order
 * (`left` in the older one's). Rankings are read from the host part; without it `reranked` is empty. A player who
 * joined is never also listed as having ranked again.
 */
export function changedSince(before: Snapshot, after: Snapshot): Changed {
  const was = new Set(before.players.map((player) => player.id));
  const is = new Set(after.players.map((player) => player.id));
  const joined = after.players.filter((player) => !was.has(player.id)).map((player) => player.id);
  const left = before.players.filter((player) => !is.has(player.id)).map((player) => player.id);
  const reranked: PlayerId[] = [];
  if (before.host !== null && after.host !== null) {
    const old = rankings(before);
    const now = rankings(after);
    for (const player of after.players) {
      if (!was.has(player.id)) continue;
      if ((old.get(player.id) ?? '') !== (now.get(player.id) ?? '')) reranked.push(player.id);
    }
  }
  return { joined, left, reranked };
}

// ---------- what to say aloud ----------

const handleOf = (snapshot: Snapshot, playerId: PlayerId | null): string =>
  snapshot.players.find((player) => player.id === playerId)?.handle ?? 'a removed player';

const cubeNameOf = (snapshot: Snapshot, cubeId: string): string => snapshot.cubes.find((cube) => cube.id === cubeId)?.name ?? 'a removed Cube';

/** The pod the player sits in; the latest one when they sit in more than one flight. */
function podWith(snapshot: Snapshot, playerId: PlayerId): PodView | null {
  let found: PodView | null = null;
  for (const pod of snapshot.pods) if (pod.state.players.some((player) => player.id === playerId)) found = pod;
  return found;
}

/** True once every match of the round has a result and none is in dispute. */
const allIn = (round: Round): boolean => round.matches.every((match) => match.result !== null && match.dispute === null);

/** One line for a round that has just been paired, told to the player. */
function roundLine(next: Snapshot, round: Round, me: PlayerId): string {
  const match = matchOf(round, me);
  if (match === null) return `Round ${round.number} has started. You are not paired this round.`;
  if (match.b === null) return `Round ${round.number} has started. You have the bye.`;
  const other = handleOf(next, match.a === me ? match.b : match.a);
  return `Round ${round.number} has started. You play ${other}, match ${match.table ?? 1}.`;
}

/** What changed for the player between two snapshots that both hold them. */
function sayForPlayer(prev: Snapshot, next: Snapshot, me: PlayerId, polite: string[], urgent: string[]): void {
  const pod = podWith(next, me);
  if (pod === null) return;
  const old = podWith(prev, me);
  if (old === null || old.id !== pod.id) {
    const seat = pod.state.players.find((player) => player.id === me)?.seat ?? 0;
    polite.push(`You are at pod ${pod.table}, seat ${seat}, ${cubeNameOf(next, pod.cubeId)}.`);
    return;
  }
  const latest = latestRound(pod);
  const round = roundOf(pod, latest);
  if (round !== null && latest > latestRound(old)) polite.push(roundLine(next, round, me));
  if (round !== null && latest === latestRound(old)) {
    const match = matchOf(round, me);
    const before = roundOf(old, latest);
    const was = before === null ? null : matchOf(before, me);
    if (match !== null && match.dispute !== null && (was === null || was.dispute === null)) {
      urgent.push(`Round ${latest}: the two results for your match do not agree. Check it with ${handleOf(next, match.a === me ? match.b : match.a)}.`);
    }
  }
  if (pod.timer.state !== old.timer.state && pod.timer.round === old.timer.round) {
    if (pod.timer.state === 'paused') polite.push('The clock is paused.');
    else if (pod.timer.state === 'running') polite.push(old.timer.state === 'paused' ? 'The clock is running again.' : 'The clock has started.');
  } else if (pod.timer.state === 'running' && old.timer.state === 'running' && pod.timer.endsAt !== old.timer.endsAt && pod.timer.round === old.timer.round) {
    polite.push('A host changed the clock.');
  }
  if (pod.status === 'finished' && old.status !== 'finished') polite.push(`Pod ${pod.table} is finished. Final standings are in.`);
}

/** What changed for a host: results all in, and new disputes, at any pod. */
function sayForHost(prev: Snapshot, next: Snapshot, polite: string[], urgent: string[]): void {
  for (const pod of next.pods) {
    const old = podOf(prev, pod.id);
    if (old === null) continue;
    const latest = latestRound(pod);
    const round = roundOf(pod, latest);
    if (round === null) continue;
    const before = roundOf(old, latest);
    if (allIn(round) && pod.status !== 'finished' && (before === null || !allIn(before))) polite.push(`Every result is in for round ${latest} at pod ${pod.table}.`);
    for (const match of round.matches) {
      if (match.dispute === null) continue;
      const was = before === null ? null : matchOf(before, match.a);
      if (was === null || was.dispute === null) urgent.push(`Pod ${pod.table}, match ${match.table ?? 1}: the two results do not agree.`);
    }
  }
}

/**
 * What the live regions say when the page moves from one snapshot to the next: `polite` for news, `urgent` for
 * things that need a tap. Each thing is said once, at the step where it happens, so calling this for every adopted
 * snapshot never repeats a line. The first snapshot of a visit says nothing, and so does a step where the player
 * this browser holds changed. `me` is the player this browser holds in `next`, or null.
 */
export function announce(prev: Snapshot | null, next: Snapshot, me: PlayerId | null): { polite: string[]; urgent: string[] } {
  const polite: string[] = [];
  const urgent: string[] = [];
  if (prev === null || prev.draft.slug !== next.draft.slug) return { polite, urgent };
  if (me !== null && prev.me !== null && prev.me.playerId === me) sayForPlayer(prev, next, me, polite, urgent);
  if (next.host !== null && prev.host !== null) sayForHost(prev, next, polite, urgent);
  if (prev.draft.status === 'live' && next.draft.status !== 'live') polite.push('This draft is closed.');
  return { polite, urgent };
}

/**
 * The line for a phone a host took off its player: `me` went from a player to null while the draft is live. Null
 * when that did not happen. The caller leaves it unsaid after this phone's own release or leave (section 3.16).
 */
export function removedLine(prev: Snapshot | null, next: Snapshot): string | null {
  if (prev === null || prev.me === null || next.me !== null || next.draft.status !== 'live') return null;
  const handle = handleOf(prev, prev.me.playerId);
  const stillHere = next.players.some((player) => player.id === prev.me?.playerId);
  return stillHere ? `A host took this phone off ${handle}. Ask a host, or pick your name again.` : `A host took ${handle} out of the draft.`;
}
