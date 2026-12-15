// Step 0 stub (lane D). The views every page shares: the table picture, seat list, pairings, standings, clock face,
// Cube card, score pad, ranking editor and QR card. Pure functions that return escaped HTML.
// Spec: docs/drafts/PAGES.md sections 5.2 to 5.5 and 15.
import type { PublicCube } from '../../cube-library.ts';
import type { PodView, PublicView } from '../shared.ts';
import type { CubeId, Names, PlayerId, Round, StandingRow } from '../types.ts';
import type { ClockNow } from './clock.ts';
import type { Safe } from './html.ts';

/** Empty above 12 seats. */
export function podTable(pod: PodView, names: Names, opts: { me: PlayerId | null; cubeName: string; size: 'card' | 'hero' | 'screen' }): Safe {
  throw new Error('not built yet');
}

export function seatList(pod: PodView, names: Names, me: PlayerId | null): Safe {
  throw new Error('not built yet');
}

export function pairings(pod: PodView, round: Round, names: Names, opts: { me: PlayerId | null; host: boolean }): Safe {
  throw new Error('not built yet');
}

export function standingsTable(rows: readonly StandingRow[], names: Names, opts: { me: PlayerId | null; final: boolean; caption: string }): Safe {
  throw new Error('not built yet');
}

export function clockFace(pod: PodView, now: ClockNow, size: 'card' | 'strip' | 'screen'): Safe {
  throw new Error('not built yet');
}

export function cubeCard(cube: PublicView['cubes'][number], library: PublicCube | null, opts: { art: boolean; link: boolean }): Safe {
  throw new Error('not built yet');
}

export function scorePad(names: { me: string; them: string } | { a: string; b: string }, opts: { more: boolean; host: boolean }): Safe {
  throw new Error('not built yet');
}

/** With `actPrefix: ''` the buttons carry `rank-it` and its kin; with `'h'` they carry `h-rank-it` and its kin. */
export function rankEditor(
  cubes: PublicView['cubes'],
  ballot: { ranking: readonly CubeId[]; avoid: readonly CubeId[] },
  library: ReadonlyMap<string, PublicCube> | null,
  opts: { actPrefix: string },
): Safe {
  throw new Error('not built yet');
}

export function qrCard(svg: Safe, opts: { code: string | null; caption: string }): Safe {
  throw new Error('not built yet');
}
