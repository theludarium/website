// The Keepers: a registry of serialized Magic cards and the people who keep them.
// Everything here is built at build time from three files in src/data/keepers/:
//   cards.json    every serialized printing (scripts/keepers-cards.mjs, from Scryfall)
//   copies.json   copies whose claims were reviewed and approved
//   keepers.json  the people who agreed to be listed
// Claims come in through functions/api/keepers/claim.ts and wait in D1 until reviewed.
// Plan: docs/keepers/PLAN.md.
import cardData from '@/data/keepers/cards.json';
import copyData from '@/data/keepers/copies.json';
import keeperData from '@/data/keepers/keepers.json';
import sampleData from '@/data/keepers/sample.json';
import { IS_PREVIEW } from '@/lib/env';

export type Card = (typeof cardData.cards)[number];

/** unknown: nobody has reported it. sighted: seen (a sale, a photo) with no Keeper on record. */
export type CopyStatus = 'sighted' | 'claimed' | 'verified' | 'lost' | 'disputed';
export type Proof = 'graded' | 'claim-photo' | 'live' | 'reported';

export interface OwnershipEvent {
  /** Handle of the Keeper, or null when the earlier owner is not listed. */
  keeper: string | null;
  how: 'pulled' | 'bought' | 'traded' | 'gift' | 'other';
  /** "2024-03" or "2024". */
  when?: string;
  /** Where it changed hands, in the Keeper's words: "my LGS in Fishers", "an eBay auction". */
  where?: string;
  /** Shown only when the Keeper chose to show it. */
  price?: { amount: number; currency: string };
  confidence: 'confirmed' | 'likely' | 'reported';
}

export interface Copy {
  card: string;
  serial: number;
  status: CopyStatus;
  keeper: string | null;
  proof: Proof;
  grade?: { company: string; grade: string; cert?: string } | null;
  /** Oldest first. The last event is how the current Keeper got it. */
  history?: OwnershipEvent[];
  /** Id of the Keeper Story (a file in src/content/keeper-stories/) about this copy. */
  story?: string | null;
  /** A line in the Keeper's own words, shown on the seat and the copy page. */
  quote?: string | null;
  verifiedOn?: string;
}

export interface Keeper {
  handle: string;
  name: string;
  region: string | null;
  bio?: string;
  /** Photo in public/keepers/people/, shown only with the Keeper's OK. */
  photo?: string | null;
  photoAlt?: string;
  /** What they collect, in their words: "Old-border artifacts and anything Greg Staples painted". Shown first. */
  collects?: string;
  /** Their game store or playgroup, in their words: "Game On in Fishers". */
  table?: string;
  /** Magic formats they play, lowercase: "commander", "cube", "draft". */
  formats?: string[];
  /** Year they first appeared on The Keepers. */
  since?: string;
  /** Made up to show the layout on previews. Never built on the live site. */
  sample?: boolean;
}

export const CARDS: Card[] = cardData.cards;
export const CARDS_FETCHED = cardData.fetched;
// Previews also build one made-up copy, Keeper, and story (src/data/keepers/sample.json)
// so the copy page can be reviewed before real ones exist. The live site never does.
export const COPIES = [...copyData.copies, ...(IS_PREVIEW ? sampleData.copies : [])] as Copy[];
export const KEEPERS = [...keeperData.keepers, ...(IS_PREVIEW ? sampleData.keepers : [])] as Keeper[];

/** Copies that count as found: someone has seen them. */
const FOUND: CopyStatus[] = ['sighted', 'claimed', 'verified', 'disputed'];
/** Copies with a Keeper on record. */
const KEPT: CopyStatus[] = ['claimed', 'verified'];

export interface SetSummary {
  code: string;
  name: string;
  slug: string;
  released: string;
  cards: Card[];
  slots: number;
  kept: number;
  sighted: number;
  stories: number;
}

export const copiesOf = (card: Card) => COPIES.filter((c) => c.card === card.id).sort((a, b) => a.serial - b.serial);
export const copyAt = (card: Card, serial: number) => COPIES.find((c) => c.card === card.id && c.serial === serial);
export const keeperBy = (handle: string | null | undefined) => (handle ? KEEPERS.find((k) => k.handle === handle) : undefined);
export const cardById = (id: string) => CARDS.find((c) => c.id === id);
export const copiesKeptBy = (handle: string) => COPIES.filter((c) => c.keeper === handle);

export const cardUrl = (card: Card) => `/keepers/${card.setSlug}/${card.slug}/`;
export const copyUrl = (card: Card, serial: number) => `${cardUrl(card)}${serial}/`;
export const setUrl = (slug: string) => `/keepers/${slug}/`;
export const keeperUrl = (handle: string) => `/keepers/people/${handle}/`;

export function tally(copies: Copy[]) {
  return {
    kept: copies.filter((c) => KEPT.includes(c.status)).length,
    sighted: copies.filter((c) => c.status === 'sighted' || c.status === 'disputed').length,
    stories: copies.filter((c) => c.story).length,
    found: copies.filter((c) => FOUND.includes(c.status)).length,
  };
}

/** Sets, newest first. A set here is a Scryfall set; Secret Lair is one set of several drops. */
export function sets(): SetSummary[] {
  const bySet = new Map<string, Card[]>();
  for (const card of CARDS) bySet.set(card.set, [...(bySet.get(card.set) ?? []), card]);
  return [...bySet.entries()]
    .map(([code, cards]) => {
      const ordered = [...cards].sort((a, b) => a.collectorNumber.localeCompare(b.collectorNumber, 'en', { numeric: true }));
      const ids = new Set(cards.map((c) => c.id));
      const t = tally(COPIES.filter((c) => ids.has(c.card)));
      return {
        code,
        name: cards[0].setName,
        slug: cards[0].setSlug,
        released: cards.map((c) => c.released).sort()[0],
        cards: ordered,
        slots: cards.reduce((n, c) => n + c.run, 0),
        kept: t.kept,
        sighted: t.sighted,
        stories: t.stories,
      };
    })
    .sort((a, b) => b.released.localeCompare(a.released));
}

export function totals() {
  const t = tally(COPIES);
  return {
    printings: CARDS.length,
    slots: CARDS.reduce((n, c) => n + c.run, 0),
    sets: new Set(CARDS.map((c) => c.set)).size,
    keepers: KEEPERS.length,
    ...t,
  };
}

/** Percent with one decimal under 10%, whole numbers above. Never rounds a found copy down to 0. */
export function percent(part: number, whole: number): string {
  if (!whole || !part) return '0%';
  const p = (part / whole) * 100;
  if (p < 0.1) return '<0.1%';
  return p < 10 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`;
}

/**
 * Serial numbers collectors prize: the first and last of the run, the number
 * that matches the run's own size (like 77 of 77), repeating digits (11, 222),
 * round hundreds, 123, and a few favorites (7, 13, 42, 69, 420).
 */
export function notable(serial: number, run: number): string | null {
  if (run <= 1) return null;
  if (serial === 1) return 'The first of the run';
  if (serial === run) return 'The last of the run';
  const s = String(serial);
  if (s.length > 1 && /^(\d)\1+$/.test(s)) return 'Repeating digits';
  if (serial >= 100 && serial % 100 === 0) return 'A round hundred';
  if (serial === 123) return 'One, two, three';
  if ([7, 13, 42, 69, 420].includes(serial)) return 'A favorite number';
  return null;
}

export const formatSerial = (serial: number, run: number) =>
  `${String(serial).padStart(String(run).length, '0')}/${String(run).padStart(String(run).length, '0')}`;

export const runLabel = (run: number) => (run === 1 ? '1 of 1' : `/${run}`);
