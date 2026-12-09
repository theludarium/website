// The Game Atlas on Mars (/world/?w=mars): the regions and the Mars games each one "plays".
//
// The places are real and so are the games. The rankings are a joke told with a
// straight face: nobody lives on Mars yet. Facts and their sources are listed in
// docs/game-atlas/MARS.md. Region borders are ours (see game-atlas-mars-geo.ts).

import mars from '@/data/game-atlas-mars.json';
import type { Seed } from './game-atlas-mars-geo';

export interface MarsGame {
  slug: string;
  name: string;
  year: number;
  /** Designer or studio, as credited. */
  by: string;
  /** "Board game", "Card game", "Dice game", "Roleplaying game". */
  type: string;
  /** One line on what it is. */
  about: string;
  /** Where "Learn to play" goes, when the site teaches it. */
  href?: string;
  linkLabel?: string;
}

export interface MarsPick {
  slug: string;
  why: string;
}

export interface MarsRegion {
  slug: string;
  name: string;
  /** Where the globe turns to when the region is picked: [east longitude, latitude]. */
  focus: [number, number];
  zoom: number;
  seeds: Seed[];
  summary: string;
  picks: MarsPick[];
}

export interface MarsData {
  updated: string;
  regions: MarsRegion[];
  games: Record<string, MarsGame>;
}

export const MARS = mars as unknown as MarsData;

/** Regions in alphabetical order, for lists. */
export function marsRegionsByName(): MarsRegion[] {
  return [...MARS.regions].sort((a, b) => a.name.localeCompare(b.name));
}
