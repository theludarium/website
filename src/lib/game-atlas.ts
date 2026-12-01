// The Game Atlas (/world/): which countries are mapped, and how a game links to a lesson.
//
// Research lives in docs/game-atlas/research/<iso2>.json (method: docs/game-atlas/RESEARCH.md).
// scripts/game-atlas-data.mjs merges it with the links below into src/data/game-atlas.json,
// which the pages read. The dotted globe itself comes from scripts/game-atlas-globe.mjs.

import atlas from '@/data/game-atlas.json';

export type Confidence = 'high' | 'medium' | 'low';

export interface AtlasEvidence {
  url: string;
  title: string;
  publisher: string;
  supports: string;
}

export interface AtlasPick {
  rank: number;
  slug: string;
  name: string;
  localName?: string;
  why: string;
  confidence: Confidence;
  evidence: AtlasEvidence[];
}

export interface AtlasGame {
  slug: string;
  name: string;
  /** Where "Learn to play" goes: an Academy lesson or an intro article. Absent until one exists. */
  href?: string;
  linkLabel?: string;
}

export interface AtlasCountry {
  iso2: string;
  slug: string;
  name: string;
  /** ISO 3166-1 numeric, as Natural Earth and world-atlas use it. */
  numericId: string;
  /** Where the globe turns to when the country is picked: [lon, lat]. */
  focus: [number, number];
  /** How far to zoom in on it (1 is the whole globe). */
  zoom: number;
  summary: string;
  researchedOn: string;
  traditional: AtlasPick[];
  modern: AtlasPick[];
}

export interface AtlasData {
  updated: string;
  countries: AtlasCountry[];
  games: Record<string, AtlasGame>;
}

export const ATLAS = atlas as unknown as AtlasData;

export function countryBySlug(slug: string): AtlasCountry | undefined {
  return ATLAS.countries.find((c) => c.slug === slug);
}

export function gameFor(slug: string): AtlasGame | undefined {
  return ATLAS.games[slug];
}

/** Countries in alphabetical order, for lists. */
export function countriesByName(): AtlasCountry[] {
  return [...ATLAS.countries].sort((a, b) => a.name.localeCompare(b.name));
}
