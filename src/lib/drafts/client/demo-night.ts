// Step 0 stub (lane I). The invented night behind the home demo: 11 invented players and "You", three invented
// Cubes (Lantern, Thicket, Hollow Crown). It runs the Stage 1 engine in the browser and makes no request. The home
// shell also draws its hero picture from this data at build time. Section 15 gives this file no interface, so the
// two exports below are step 0's guess for lanes C and I to code against; lane I owns their final shape.
// Spec: docs/drafts/PAGES.md sections 3.2 and 14.
import type { PodView } from '../shared.ts';
import type { CubeId, Names, PlayerId, StageInput } from '../types.ts';

/** The demo's engine input, and which player is "You". */
export type DemoNight = { input: StageInput; you: PlayerId };

/** The invented night, with the visitor's ranking in place of the default one. */
export function demoNight(ranking?: readonly CubeId[]): DemoNight {
  throw new Error('not built yet');
}

/** What `podTable` needs for the hero picture, the demo's first frame. Null until lane I builds it. */
export function demoHero(): { pod: PodView; names: Names; cubeName: string; me: PlayerId } | null {
  return null;
}
