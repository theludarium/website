// The Game Atlas past Earth (/world/?w=<world>): every world on the way out can
// be landed on. Each has regions, and each region has the three games it "plays".
//
// The places are real and so are the games. The rankings are a joke told with a
// straight face: nobody lives on any of these worlds. Facts and their sources
// are listed in docs/game-atlas/WORLDS.md (Mars: docs/game-atlas/MARS.md).
// Region borders are ours (see game-atlas-world-geo.ts).

import moon from '@/data/game-atlas-worlds/moon.json';
import mars from '@/data/game-atlas-worlds/mars.json';
import jupiter from '@/data/game-atlas-worlds/jupiter.json';
import saturn from '@/data/game-atlas-worlds/saturn.json';
import uranus from '@/data/game-atlas-worlds/uranus.json';
import neptune from '@/data/game-atlas-worlds/neptune.json';
import venus from '@/data/game-atlas-worlds/venus.json';
import mercury from '@/data/game-atlas-worlds/mercury.json';
import sun from '@/data/game-atlas-worlds/sun.json';
import type { Shape } from './game-atlas-world-geo';

export interface WorldGame {
  slug: string;
  name: string;
  /** Missing for traditional games, which have no publication year. */
  year?: number;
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

export interface WorldPick {
  slug: string;
  why: string;
}

export interface WorldRegion extends Shape {
  slug: string;
  name: string;
  /** Where the globe turns to when the region is picked: [east longitude, latitude]. */
  focus: [number, number];
  zoom: number;
  summary: string;
  picks: WorldPick[];
}

export interface World {
  /** The stop on the journey this world is: "moon", "mars", "sun". */
  id: string;
  /** As a heading: "The Moon". */
  name: string;
  /** In a sentence: "the Moon". */
  place: string;
  updated: string;
  /** What the regions are, in a count: "regions", "belts, zones and storms". */
  regionWord: string;
  /** The card beside the world before a region is picked. {n} is the region count. */
  intro: string;
  /** The line under every region's list, owning up to the joke. */
  note: string;
  /** One line for the page's list of worlds. */
  blurb: string;
  /** What ties the games to the world, for the shelf. */
  shelf: string;
  regions: WorldRegion[];
  games: Record<string, WorldGame>;
}

// In the order the journey reaches them.
export const WORLDS = [moon, mars, jupiter, saturn, uranus, neptune, venus, mercury, sun] as unknown as World[];

export function worldById(id: string): World | undefined {
  return WORLDS.find((w) => w.id === id);
}

/** A world's regions in alphabetical order, for lists. */
export function regionsByName(w: World): WorldRegion[] {
  return [...w.regions].sort((a, b) => a.name.localeCompare(b.name));
}

/** A world's games in alphabetical order, for its shelf. */
export function gamesByName(w: World): WorldGame[] {
  return Object.values(w.games).sort((a, b) => a.name.localeCompare(b.name));
}
