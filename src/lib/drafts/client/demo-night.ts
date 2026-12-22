// The invented night behind the home demo (lane I): 11 invented players and "You", and three invented Cubes
// (Lantern, Thicket, Hollow Crown). It runs the Stage 1 engine and makes no request, so nothing here is ever sent
// (rule R12). The home shell draws its hero picture from `demoHero()` at build time. In the browser this file is
// reached only through the demo chunk, which is the one place the player page may load the staging code (rule R10).
// Section 15 gives this file no interface; these exports are lane I's.
// Spec: docs/drafts/PAGES.md sections 3.2 and 14.
import { DRAFT_LIMITS } from '../shared.ts';
import type { PodView, PublicView } from '../shared.ts';
import { stageFlight } from '../stage.ts';
import type { Ballot, CubeId, FlightPlayer, Names, PlayerId, StageInput, StageResult } from '../types.ts';
import { reasonText } from '../words.ts';

/** The demo's engine input, and which player is "You". */
export type DemoNight = { input: StageInput; you: PlayerId };

/** The visitor's ranking and avoid marks, as the ranking editor reads them. */
export type DemoBallot = { ranking: readonly CubeId[]; avoid: readonly CubeId[] };

/** Where everyone sits once the engine has run. */
export type DemoSeats = {
  /** Every pod, by table. */
  pods: PodView[];
  /** The visitor's pod. */
  pod: PodView;
  names: Names;
  /** The Cube at the visitor's pod. */
  cubeName: string;
  me: PlayerId;
  /** The visitor's seat number, from 1. */
  seat: number;
  /** The engine's own sentence for the visitor's seat, in the second person. */
  reason: string;
  /** The handles beside the visitor, in seat order: the seat before and the seat after. */
  beside: { before: string; after: string };
};

/** The visitor's id. It sorts after every other id, so the visitor never wins a draw by its name. */
export const DEMO_YOU: PlayerId = 'p12';

/** The handle the engine and the seat list use for the visitor. */
export const DEMO_YOU_NAME = 'You';

/** The three invented Cubes, in offer order, shaped as a snapshot gives them so the shared views can draw them. */
export const DEMO_CUBES: PublicView['cubes'] = [
  { id: 'c1', libraryId: null, name: 'Lantern', owner: 'Juniper' },
  { id: 'c2', libraryId: null, name: 'Thicket', owner: 'Okafor' },
  { id: 'c3', libraryId: null, name: 'Hollow Crown', owner: 'Marisol' },
];

/**
 * The other 11 players. Each ranking is written as places in the offer order (0, 1, 2), so a new night can turn
 * every ranking one Cube along. Five lead with the first Cube, four with the second and two with the third. The
 * visitor's first choice then decides which Cubes run and who is bumped.
 */
const OTHERS: readonly { id: PlayerId; name: string; ranks: readonly number[] }[] = [
  { id: 'p01', name: 'Juniper', ranks: [0, 1, 2] },
  { id: 'p02', name: 'Okafor', ranks: [1, 0, 2] },
  { id: 'p03', name: 'Marisol', ranks: [2, 0, 1] },
  { id: 'p04', name: 'Rook', ranks: [0, 2, 1] },
  { id: 'p05', name: 'Sorrel', ranks: [1, 2, 0] },
  { id: 'p06', name: 'Kestrel', ranks: [0, 1] },
  { id: 'p07', name: 'Fen', ranks: [1, 0] },
  { id: 'p08', name: 'Tansy', ranks: [0] },
  { id: 'p09', name: 'Bramwell', ranks: [2, 1, 0] },
  { id: 'p10', name: 'Ottoline', ranks: [1, 2] },
  { id: 'p11', name: 'Quill', ranks: [0, 2] },
];

/** How many nights the demo can deal before it comes back to the first. */
export const DEMO_NIGHTS = 6;

const BASE_SEED = 20261;

/** A whole night number from 0 up to, not including, `DEMO_NIGHTS`. Anything else is night 0. */
function nightOf(night: unknown): number {
  return typeof night === 'number' && Number.isInteger(night) && night >= 0 ? night % DEMO_NIGHTS : 0;
}

const isCube = (id: unknown): id is CubeId => typeof id === 'string' && DEMO_CUBES.some((cube) => cube.id === id);

/** A ballot the engine can read: known Cubes only, each once, no ranked Cube marked, and no more marks than a draft allows. */
export function cleanDemoBallot(ballot: DemoBallot | null | undefined): Ballot {
  const ranking: CubeId[] = [];
  for (const id of ballot?.ranking ?? []) if (isCube(id) && !ranking.includes(id)) ranking.push(id);
  const avoid: CubeId[] = [];
  for (const id of ballot?.avoid ?? []) if (isCube(id) && !ranking.includes(id) && !avoid.includes(id) && avoid.length < DRAFT_LIMITS.avoidMarks) avoid.push(id);
  return { ranking, avoid };
}

/** The ranking the hero picture is drawn with, before the visitor has ranked anything. */
export const DEMO_FIRST: DemoBallot = { ranking: ['c1', 'c3'], avoid: [] };

/**
 * The invented night, with the visitor's ranking in place of the default one. `night` deals another night: a new
 * seed, and every other player's ranking turned one Cube along.
 */
export function demoNight(ranking?: readonly CubeId[], avoid?: readonly CubeId[], night?: number): DemoNight {
  const turn = nightOf(night);
  const mine = cleanDemoBallot(ranking === undefined ? DEMO_FIRST : { ranking, avoid: avoid ?? [] });
  const players: FlightPlayer[] = OTHERS.map((player) => ({
    id: player.id,
    name: player.name,
    ballot: { ranking: player.ranks.map((place) => DEMO_CUBES[(place + turn) % DEMO_CUBES.length].id), avoid: [] },
    priority: 0,
  }));
  players.push({ id: DEMO_YOU, name: DEMO_YOU_NAME, ballot: mine, priority: 0 });
  return {
    input: { seed: BASE_SEED + turn * 7919, cubes: DEMO_CUBES.map((cube) => ({ id: cube.id, name: cube.name })), players },
    you: DEMO_YOU,
  };
}

/** The names the shared views and the engine's sentences read. */
export function demoNames(): Names {
  const players = new Map<PlayerId, string>(OTHERS.map((player) => [player.id, player.name] as const));
  players.set(DEMO_YOU, DEMO_YOU_NAME);
  return { cubes: new Map(DEMO_CUBES.map((cube) => [cube.id, cube.name] as const)), players };
}

/** A staged table as the pod a snapshot would hold right after seats go out: seated, no round paired, clock idle. */
function podOf(result: StageResult, table: number): PodView {
  const seated = result.seating.tables.find((row) => row.table === table);
  const lengthMs = 50 * 60 * 1000;
  return {
    id: `demo-pod-${table}`,
    flightId: 'demo-flight',
    table,
    cubeId: seated?.cubeId ?? '',
    status: 'seated',
    state: {
      plannedRounds: 3,
      players: (seated?.seats ?? []).map((id, i) => ({ id, seat: i + 1, missed: [], droppedAfter: null })),
      rounds: [],
      finished: false,
    },
    timer: { round: 0, state: 'idle', lengthMs, remainingMs: lengthMs, endsAt: null },
    standings: { rows: [], didNotPlay: [] },
  };
}

/**
 * Runs the engine on the invented night and answers where everyone sits, with the visitor's own seat and reason.
 * Null when the engine refuses or throws, so a view can say so in plain words and never break the page.
 */
export function demoSeats(ballot?: DemoBallot | null, night?: number): DemoSeats | null {
  try {
    const mine = cleanDemoBallot(ballot ?? DEMO_FIRST);
    const { input, you } = demoNight(mine.ranking, mine.avoid, night);
    const result = stageFlight(input);
    if ('error' in result) return null;
    const row = result.rows.find((seat) => seat.playerId === you);
    if (row === undefined) return null;
    const names = demoNames();
    const pods = result.seating.tables.map((table) => podOf(result, table.table)).sort((a, b) => a.table - b.table);
    const pod = pods.find((item) => item.table === row.table);
    if (pod === undefined) return null;
    const seats = pod.state.players;
    const at = seats.findIndex((player) => player.id === you);
    if (at < 0 || seats.length < 2) return null;
    const handle = (index: number): string => names.players.get(seats[(index + seats.length) % seats.length].id) ?? '';
    return {
      pods,
      pod,
      names,
      cubeName: names.cubes.get(row.cubeId) ?? '',
      me: you,
      seat: row.seat,
      reason: reasonText(row, names, { tables: result.seating.tables.length, players: result.rows.length, lineupBy: result.lineupBy }).player,
      beside: { before: handle(at - 1), after: handle(at + 1) },
    };
  } catch {
    return null;
  }
}

/** What `podTable` needs for the hero picture: the demo's first frame, drawn at build time. */
export function demoHero(): { pod: PodView; names: Names; cubeName: string; me: PlayerId } | null {
  const seats = demoSeats(DEMO_FIRST, 0);
  return seats === null ? null : { pod: seats.pod, names: seats.names, cubeName: seats.cubeName, me: seats.me };
}

// ---------- ranking edits: the same taps as the real ranking screen, on local state only ----------

/** One tap in the ranking editor. */
export type DemoEdit = 'rank-it' | 'rank-up' | 'rank-down' | 'rank-remove' | 'avoid';

/** The ballot after one tap. A tap that cannot apply answers the same ballot, cleaned. */
export function editDemoBallot(ballot: DemoBallot, edit: DemoEdit, cubeId: CubeId): Ballot {
  const now = cleanDemoBallot(ballot);
  if (!isCube(cubeId)) return now;
  const at = now.ranking.indexOf(cubeId);
  if (edit === 'rank-it') {
    return at >= 0 ? now : { ranking: [...now.ranking, cubeId], avoid: now.avoid.filter((id) => id !== cubeId) };
  }
  if (edit === 'rank-remove') {
    return at < 0 ? now : { ranking: now.ranking.filter((id) => id !== cubeId), avoid: now.avoid };
  }
  if (edit === 'rank-up' || edit === 'rank-down') {
    const to = edit === 'rank-up' ? at - 1 : at + 1;
    if (at < 0 || to < 0 || to >= now.ranking.length) return now;
    const ranking = [...now.ranking];
    ranking[at] = ranking[to];
    ranking[to] = cubeId;
    return { ranking, avoid: now.avoid };
  }
  if (at >= 0) return now;
  if (now.avoid.includes(cubeId)) return { ranking: now.ranking, avoid: now.avoid.filter((id) => id !== cubeId) };
  return now.avoid.length >= DRAFT_LIMITS.avoidMarks ? now : { ranking: now.ranking, avoid: [...now.avoid, cubeId] };
}
