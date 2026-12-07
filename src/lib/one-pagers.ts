// Game Night One-Pagers and the Make Your Own One-Page RPG kit, free for an email address
// since 2026-12-07 (see src/lib/downloads.ts).
// Source files and the PDF build live in theludarium/revenue-ops (products/one-pagers/).
// The free game, Under the Couch, is delivered by the Kit form in KIT_OFFER_FORMS['under-the-couch'].
export const ONE_PAGER_PRODUCTS = [
  {
    slug: 'bundle',
    name: 'Game Night One-Pagers',
    eyebrow: 'Ten one-page RPGs',
    blurb: 'Ten complete tabletop RPGs about the night you play, each on one printable page. 13-page PDF.',
    download: '/downloads/game-night-one-pagers/',
    alt: 'Pages from Game Night One-Pagers fanned out',
  },
  {
    slug: 'kit',
    name: 'Make Your Own One-Page RPG',
    eyebrow: 'Design kit',
    blurb: 'A weekend workbook from first idea to a finished, playtested one-pager. 11-page PDF.',
    download: '/downloads/make-your-own-one-page-rpg/',
    alt: 'Worksheet pages from the Make Your Own One-Page RPG kit',
  },
] as const;
