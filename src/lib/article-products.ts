// One quiet product card at the end of an article, when the article covers a game
// The Ludarium sells something for. Articles never show prices (Levi's rule), so the
// card names the product and links to it: teach cards straight to their free download
// page, the others to their store section. /ott.js counts every click as store_click, with
// link_position "article-card". Game Night articles with no paid match get the free
// Game Night Planning Kit, which earns a subscriber instead.
import { TEACH_CARD_BUNDLE, TEACH_CARD_PACKS } from '@/lib/teach-cards';

export interface ArticleProduct {
  key: string;
  eyebrow: string;
  heading: string;
  body: string;
  linkLabel: string;
  href: string;
}

const DEEP_CUT_GAMES = new Set([
  'arkham-horror-lcg',
  'arkham-horror-3e',
  'eldritch-horror',
  'mansions-of-madness-2e',
  'elder-sign',
  'pandemic',
  'pandemic-legacy-season-1',
  'spirit-island',
]);
const DEEP_CUT_TAGS = /lovecraft|cthulhu|cosmic horror|co-?op|cooperative/i;
// Deep Cut is cosmic horror: keep it off kids' and family pages and the corporate pages.
const NOT_DEEP_CUT = /kid|child|family|year-old|toddler|preschool|team|leader|corporate|workplace/i;
const RPG_TAGS = /(^|\W)rpgs?($|\W)|role-?playing|one page rpg/i;
const NOT_RPG_TAGS = /litrpg/i;

export function articleProduct(games: string[] = [], tags: string[] = [], title = '', category = ''): ArticleProduct | undefined {
  const packs = TEACH_CARD_PACKS.filter((p) => games.includes(p.slug));
  if (packs.length > 1) {
    return {
      key: 'teach-cards-bundle',
      eyebrow: 'Printable teach cards',
      heading: 'Teach any of these in ten minutes',
      body: `Print-and-cut teach cards for ${packs.map((p) => p.game).join(', ')} and more: the turn in every hand, a short teach script, and the final count. Unofficial and in our own words.`,
      linkLabel: 'Get all four packs free',
      href: TEACH_CARD_BUNDLE.download,
    };
  }
  if (packs.length === 1) {
    const p = packs[0];
    return {
      key: `teach-cards-${p.slug}`,
      eyebrow: 'Printable teach cards',
      heading: `Teach ${p.game} in ten minutes`,
      body: `18 print-and-cut cards. ${p.blurb} Unofficial and in our own words.`,
      linkLabel: `Get the ${p.game} teach cards free`,
      href: p.download,
    };
  }
  const deepCutFit =
    (games.some((g) => DEEP_CUT_GAMES.has(g)) || tags.some((t) => DEEP_CUT_TAGS.test(t))) &&
    !NOT_DEEP_CUT.test(title) &&
    !tags.some((t) => NOT_DEEP_CUT.test(t));
  if (deepCutFit) {
    return {
      key: 'deep-cut',
      eyebrow: 'Our own co-op game',
      heading: 'Play Deep Cut tonight',
      body: 'Seal the hollow under an Arkham quarry before the clock strikes 3:12. A cooperative print-and-play game for 1 to 4 players, about an hour.',
      linkLabel: 'See Deep Cut',
      href: '/store/deep-cut/',
    };
  }
  if (tags.some((t) => RPG_TAGS.test(t) && !NOT_RPG_TAGS.test(t))) {
    return {
      key: 'one-pagers',
      eyebrow: 'Print and play tonight',
      heading: 'Ten RPGs, one page each',
      body: 'Game Night One-Pagers: ten complete tabletop RPGs about the night you play, each on a single printable page. No prep, no rulebook.',
      linkLabel: 'See the one-pagers',
      href: '/store/#one-pagers',
    };
  }
  if (category === 'Game Night') {
    return {
      key: 'game-night-kit',
      eyebrow: 'Free for hosts',
      heading: 'Plan your next game night on paper',
      body: 'The Game Night Planning Kit: 15 fill-in pages to plan the night, invite people, pick the games, and keep score. Free by email.',
      linkLabel: 'Get the free kit',
      href: '/game-night-kit/',
    };
  }
  return undefined;
}
