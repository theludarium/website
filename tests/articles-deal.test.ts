// Tests for the dealing rules behind the explorer on /articles/ (src/lib/articles-deal.ts).
// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deal, formatSeries, parseSeries, pathDeck, seriesDeck, shuffled, topicDeck, type DealItem } from '../src/lib/articles-deal.ts';

const item = (slug: string, cat: number, series: Record<string, number> = {}): DealItem => ({ slug, title: slug, cat, min: 5, series });

const ITEMS: DealItem[] = [
  item('newest', 0),
  item('host', 1, { hosting: 1 }),
  item('lineup', 1, { hosting: 3 }),
  item('snacks', 1, { hosting: 2 }),
  item('gateway', 0, { picks: 1 }),
  item('league', 1),
  item('co-op', 0, { picks: 2 }),
  item('oldest', 0),
];

// A fixed "random" number generator, so shuffles are the same every run.
const fixedRng = () => {
  let seed = 7;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
};

const slugs = (deck: DealItem[]) => deck.map((d) => d.slug);

test('series memberships survive a round trip through the row attribute', () => {
  const attr = formatSeries([
    { slug: 'picks', position: 3 },
    { slug: 'co-op-and-campaign', position: 12 },
  ]);
  assert.equal(attr, 'picks.3 co-op-and-campaign.12');
  assert.deepEqual(parseSeries(attr), { picks: 3, 'co-op-and-campaign': 12 });
  assert.deepEqual(parseSeries(''), {});
  assert.deepEqual(parseSeries(null), {});
});

test('a series deck is in reading order', () => {
  assert.deepEqual(slugs(seriesDeck(ITEMS, 'hosting')), ['host', 'snacks', 'lineup']);
  assert.deepEqual(seriesDeck(ITEMS, 'no-such-series'), []);
});

test('a series with no set order leads with the hand-picked reads that are in it', () => {
  assert.deepEqual(slugs(seriesDeck(ITEMS, 'hosting', ['gateway', 'lineup'])), ['lineup', 'host', 'snacks']);
  assert.deepEqual(slugs(seriesDeck(ITEMS, 'hosting', ['gateway'])), ['host', 'snacks', 'lineup']);
});

test('a topic deck starts with the hand-picked reads, then holds every other article in the topic once', () => {
  const deck = topicDeck(ITEMS, 0, ['co-op', 'gateway', 'missing'], fixedRng());
  assert.deepEqual(slugs(deck).slice(0, 2), ['co-op', 'gateway']);
  assert.deepEqual(slugs(deck).slice(2).sort(), ['newest', 'oldest']);
});

test('a topic pick from another topic still leads the deck', () => {
  const deck = topicDeck(ITEMS, 0, ['host'], fixedRng());
  assert.equal(deck[0].slug, 'host');
  assert.equal(deck.length, 5);
});

test('a path deals its three reads first, then the series it leads to without repeats', () => {
  const deck = pathDeck(ITEMS, ['lineup', 'gateway', 'host'], { cat: 1, series: 'hosting' });
  assert.deepEqual(slugs(deck), ['lineup', 'gateway', 'host', 'snacks']);
});

test('a path that leads to a topic keeps going through that topic', () => {
  const deck = pathDeck(ITEMS, ['gateway'], { cat: 1 }, ['league'], fixedRng());
  assert.deepEqual(slugs(deck).slice(0, 2), ['gateway', 'league']);
  assert.deepEqual(slugs(deck).slice(2).sort(), ['host', 'lineup', 'snacks']);
});

test('a path with nowhere to go next is just its own reads', () => {
  assert.deepEqual(slugs(pathDeck(ITEMS, ['host', 'host', 'nope'], undefined)), ['host']);
});

test('dealing walks the deck three at a time and counts what is left', () => {
  const deck = [1, 2, 3, 4, 5, 6, 7];
  const first = deal(deck, 0);
  assert.deepEqual(first, { hand: [1, 2, 3], cursor: 3, left: 4 });
  const second = deal(deck, first.cursor);
  assert.deepEqual(second, { hand: [4, 5, 6], cursor: 6, left: 1 });
  const third = deal(deck, second.cursor);
  assert.deepEqual(third, { hand: [7], cursor: 7, left: 0 });
});

test('dealing past the end starts again from the top', () => {
  assert.deepEqual(deal([1, 2, 3, 4], 4), { hand: [1, 2, 3], cursor: 3, left: 1 });
  assert.deepEqual(deal([], 0), { hand: [], cursor: 0, left: 0 });
});

test('a shuffle keeps every card and leaves the original alone', () => {
  const original = [1, 2, 3, 4, 5, 6, 7, 8];
  const copy = shuffled(original, fixedRng());
  assert.deepEqual([...copy].sort((a, b) => a - b), original);
  assert.deepEqual(original, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.notDeepEqual(copy, original);
});
