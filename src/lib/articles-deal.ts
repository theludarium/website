// The dealing rules behind the explorer on /articles/: which articles go in a deck,
// in what order, and how a hand of three comes off the top. Pure functions, no DOM,
// so they can be tested with `npm test` (tests/articles-deal.test.ts).

export interface DealItem {
  slug: string;
  title: string;
  /** Index of the article's category in the page's category list. */
  cat: number;
  /** Reading time in minutes. */
  min: number;
  /** Series the article belongs to: series slug to its place in the reading order (1 is first). */
  series: Record<string, number>;
}

/** Where a reader path keeps dealing from once its hand-picked articles are out. */
export interface Pool {
  cat: number;
  series?: string;
}

export type Rng = () => number;

export const HAND_SIZE = 3;

/** "picks.3 hosting.1" (the data-s attribute on an index row) to { picks: 3, hosting: 1 }. */
export function parseSeries(attr: string | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of (attr ?? '').split(' ')) {
    const dot = part.lastIndexOf('.');
    if (dot <= 0) continue;
    const position = Number(part.slice(dot + 1));
    if (Number.isFinite(position)) out[part.slice(0, dot)] = position;
  }
  return out;
}

/** The reverse of parseSeries, for the page to write the attribute. */
export function formatSeries(memberships: { slug: string; position: number }[]): string {
  return memberships.map((m) => `${m.slug}.${m.position}`).join(' ');
}

/** A shuffled copy (Fisher-Yates). */
export function shuffled<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function pick(items: readonly DealItem[], slugs: readonly string[]): DealItem[] {
  const bySlug = new Map(items.map((item) => [item.slug, item]));
  const seen = new Set<string>();
  const out: DealItem[] = [];
  for (const slug of slugs) {
    const item = bySlug.get(slug);
    if (item && !seen.has(slug)) {
      seen.add(slug);
      out.push(item);
    }
  }
  return out;
}

/**
 * A series, in reading order. For a series with no set order, pass `lead`: any of those
 * articles that are in the series come first, so the first hand is the best of it.
 */
export function seriesDeck(items: readonly DealItem[], series: string, lead: readonly string[] = []): DealItem[] {
  const inOrder = items.filter((item) => item.series[series] !== undefined).sort((a, b) => a.series[series] - b.series[series]);
  const first = pick(inOrder, lead);
  if (first.length === 0) return inOrder;
  const firstSlugs = new Set(first.map((item) => item.slug));
  return [...first, ...inOrder.filter((item) => !firstSlugs.has(item.slug))];
}

/** A topic: its hand-picked first reads in order, then everything else in the topic, shuffled. */
export function topicDeck(items: readonly DealItem[], cat: number, picks: readonly string[], rng: Rng = Math.random): DealItem[] {
  const first = pick(items, picks);
  const firstSlugs = new Set(first.map((item) => item.slug));
  const rest = items.filter((item) => item.cat === cat && !firstSlugs.has(item.slug));
  return [...first, ...shuffled(rest, rng)];
}

/** A reader path: its three first reads, then more from the series or topic the path leads to. */
export function pathDeck(
  items: readonly DealItem[],
  slugs: readonly string[],
  pool: Pool | undefined,
  poolPicks: readonly string[] = [],
  rng: Rng = Math.random,
): DealItem[] {
  const first = pick(items, slugs);
  if (!pool) return first;
  const firstSlugs = new Set(first.map((item) => item.slug));
  const more = pool.series ? seriesDeck(items, pool.series) : topicDeck(items, pool.cat, poolPicks, rng);
  return [...first, ...more.filter((item) => !firstSlugs.has(item.slug))];
}

/** The next hand off the top of a deck, the new place in the deck, and how many cards are left after it. */
export function deal<T>(deck: readonly T[], cursor: number, size = HAND_SIZE): { hand: T[]; cursor: number; left: number } {
  const start = cursor >= deck.length ? 0 : Math.max(0, cursor);
  const hand = deck.slice(start, start + size);
  const next = start + hand.length;
  return { hand, cursor: next, left: deck.length - next };
}
