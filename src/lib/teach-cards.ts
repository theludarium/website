// Teach-card packs, free for an email address since 2026-12-07 (sold on Lemon Squeezy
// 2026-11-07 to 2026-12-07, products 1508002 to 1508011).
// Keyed by Academy course slug. Images live in src/assets/teach-cards/<key>.jpg.
// Source files and listings: theludarium/revenue-ops, products/cards-<slug>/.

export interface TeachCardPack {
  /** Academy course slug, or 'bundle' */
  slug: string;
  game: string;
  name: string;
  /** The pack's free download page (src/lib/downloads.ts). */
  download: string;
  blurb: string;
}

export const TEACH_CARD_PACKS: TeachCardPack[] = [
  {
    slug: 'carcassonne',
    game: 'Carcassonne',
    name: 'Teach Cards for Carcassonne',
    download: '/downloads/teach-cards-carcassonne/',
    blurb: 'A turn and scoring card for every seat, a ten-minute teach script, and a calm final count, farmers included.',
  },
  {
    slug: 'azul',
    game: 'Azul',
    name: 'Teach Cards for Azul',
    download: '/downloads/teach-cards-azul/',
    blurb: 'Two reference cards for every seat, a ten-minute teach script, and worked tile-scoring examples.',
  },
  {
    slug: 'wingspan',
    game: 'Wingspan',
    name: 'Teach Cards for Wingspan',
    download: '/downloads/teach-cards-wingspan/',
    blurb: 'The four actions in every hand, a ten-minute teach script, and cards for round goals and the final count.',
  },
  {
    slug: 'ticket-to-ride',
    game: 'Ticket to Ride',
    name: 'Teach Cards for Ticket to Ride',
    download: '/downloads/teach-cards-ticket-to-ride/',
    blurb: 'The turn in every hand, a ten-minute teach script, and a clean ticket reveal and longest-path count.',
  },
];

export const TEACH_CARD_BUNDLE: TeachCardPack = {
  slug: 'bundle',
  game: 'All four games',
  name: 'All four Teach Card packs',
  download: '/downloads/teach-cards-all/',
  blurb: 'Carcassonne, Azul, Wingspan, and Ticket to Ride. 72 cards and four teach scripts in one zip.',
};

export function teachCardPack(courseSlug: string): TeachCardPack | undefined {
  return TEACH_CARD_PACKS.find((p) => p.slug === courseSlug);
}
