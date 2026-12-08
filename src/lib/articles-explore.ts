// Build-time data for the explorer on /articles/: every article as a small record, the
// topic tiles with their series, and the reader paths with where each one leads.
// The page writes the records onto its index rows; the explorer script reads them back,
// so the article list is on the page once. Dealing rules: ./articles-deal.ts.
import { readingMinutes, type Article } from './articles';
import type { DealItem, Pool } from './articles-deal';
import { READER_PATHS, SERIES, START_HERE, bySlugs, seriesArticles } from './series';
import { CATEGORIES } from './site';

export interface ExploreCat {
  slug: string;
  name: string;
  tint: string;
}

export interface ExploreSeries {
  slug: string;
  name: string;
  blurb: string;
  count: number;
  /** True when the series has a set reading order (its cards are numbered). */
  ordered: boolean;
}

export interface ExploreTopic {
  /** Index into the category list. */
  cat: number;
  slug: string;
  name: string;
  description: string;
  count: number;
  /** Hand-picked first reads, dealt before anything else. */
  picks: string[];
  series: ExploreSeries[];
}

export interface ExplorePath {
  title: string;
  line: string;
  slugs: string[];
  /** The series or topic the path keeps dealing from after its own three. */
  pool?: Pool;
  more: { label: string; href: string };
}

/** What the explorer script needs, sent to the page as JSON. */
export interface ExplorePayload {
  cats: ExploreCat[];
  topics: ExploreTopic[];
  paths: ExplorePath[];
}

const slugOf = (a: Article) => a.id.replace(/\.(md|mdx)$/, '');

export function exploreData(articles: Article[]): { items: DealItem[]; payload: ExplorePayload } {
  // Series with at least two articles, and each article's place in them.
  const live = SERIES.map((series) => ({ series, list: seriesArticles(series, articles) })).filter((s) => s.list.length > 1);
  const seen = new Set<string>();
  const memberships = new Map<string, Record<string, number>>();
  for (const { series, list } of live) {
    if (seen.has(series.slug)) throw new Error(`Two series share the slug "${series.slug}". The articles explorer needs them to differ.`);
    seen.add(series.slug);
    list.forEach((article, i) => {
      const record = memberships.get(article.id) ?? {};
      record[series.slug] = i + 1;
      memberships.set(article.id, record);
    });
  }

  const catIndex = new Map(CATEGORIES.map((c, i) => [c.name, i]));
  const items: DealItem[] = articles.map((article) => ({
    slug: slugOf(article),
    title: article.data.title,
    cat: catIndex.get(article.data.category) ?? 0,
    min: readingMinutes(article),
    series: memberships.get(article.id) ?? {},
  }));

  const topics: ExploreTopic[] = CATEGORIES.map((c, cat) => ({
    cat,
    slug: c.slug,
    name: c.name,
    description: c.description,
    count: items.filter((item) => item.cat === cat).length,
    picks: bySlugs(START_HERE[c.slug] ?? [], articles).map(slugOf),
    series: live
      .filter((s) => s.series.category === c.name)
      .map((s) => ({ slug: s.series.slug, name: s.series.name, blurb: s.series.blurb, count: s.list.length, ordered: Boolean(s.series.order) })),
  })).filter((topic) => topic.count > 0);

  const paths: ExplorePath[] = READER_PATHS.map((p) => {
    // A path's "more" link points at a category page, sometimes at one series on it.
    const match = p.more.href.match(/^\/articles\/category\/([^/]+)\/(?:#series-(.+))?$/);
    const cat = match ? CATEGORIES.findIndex((c) => c.slug === match[1]) : -1;
    const series = match?.[2] && seen.has(match[2]) ? match[2] : undefined;
    return {
      title: p.title,
      line: p.line,
      slugs: bySlugs(p.slugs, articles).map(slugOf),
      pool: cat >= 0 ? { cat, ...(series ? { series } : {}) } : undefined,
      more: p.more,
    };
  });

  return {
    items,
    payload: { cats: CATEGORIES.map((c) => ({ slug: c.slug, name: c.name, tint: c.tint })), topics, paths },
  };
}
