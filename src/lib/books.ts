// Books by The Ludarium's people, sold on Amazon. Most links are plain Amazon
// links; a book with `affiliate: true` links with the site's Amazon tag, and its
// buttons are marked sponsored with the affiliate note beside them.
// The Ludarium does not sell them itself; Amazon prints,
// sells and ships. Prices are left off the site because KDP prices can change.
// A book can also be a free PDF (freePdf): the same email flow as every other
// free download, see src/lib/downloads.ts. Covers: src/lib/book-covers.ts.
import {
  MALAPHOR_BOOK_URL,
  MALAPHOR_KINDLE_URL,
  MATCH_LOG_BOOK_URL,
  PASSPORT_BOOK_URL,
  TEACH_THE_TABLE_BOOK_URL,
} from '@/lib/config';

export interface Book {
  slug: string;
  title: string;
  subtitle: string;
  author: string;
  /** A few words on what kind of book it is, shown above the title on cards. */
  kind: string;
  /** One or two sentences for cards and meta descriptions. */
  blurb: string;
  paperbackUrl: string;
  /** Leave out when there is no Kindle edition. */
  kindleUrl?: string;
  /** True when the Amazon links carry the site's affiliate tag (see MATCH_LOG_BOOK_URL and TEACH_THE_TABLE_BOOK_URL). */
  affiliate?: boolean;
  /** Slug in src/lib/downloads.ts when the whole book is also a free PDF. */
  freePdf?: string;
  /** Leave out until the ISBN is known. */
  isbn?: string;
  pages: number;
  format: string;
  publisher?: string;
  /** ISO date the editions went live. */
  published: string;
  publishedLabel: string;
}

export const MALAPHOR_BOOK: Book = {
  slug: 'well-burn-that-bridge',
  title: "We'll Burn That Bridge When We Get to It",
  subtitle: 'A Field Guide to Malaphors, and the Beautiful Mess Inside Your Head',
  author: 'Levi JA Wilson',
  kind: 'Humor and language',
  blurb:
    '148 malaphors, the accidental collisions of two idioms, each traced to its parents, scored, and acted out in a comic strip by four old friends at a game table.',
  paperbackUrl: MALAPHOR_BOOK_URL,
  kindleUrl: MALAPHOR_KINDLE_URL,
  isbn: '9798164249311',
  pages: 254,
  format: 'Full-color paperback, 6 x 9 in. Kindle eBook.',
  publisher: 'Independently published',
  published: '2026-10-22',
  publishedLabel: 'October 2026',
};

/** The Cube Commonwealth's stamp book for the year. A new edition each year keeps this slug. */
export const PASSPORT_BOOK: Book = {
  slug: 'cube-commonwealth-passport',
  title: 'Cube Commonwealth Passport',
  subtitle: '2027 Edition',
  author: 'The Ludarium',
  kind: 'A stamp book for Cube drafters',
  blurb:
    'A year of Cube, stamped and sealed. Carry it to every Cube draft in 2027, earn a stamp for each session and a Seal at each of the four Cube Quarterly Celebrations, and climb the Rank Track from Resident to Archon.',
  paperbackUrl: PASSPORT_BOOK_URL,
  freePdf: 'cube-commonwealth-passport-2027',
  pages: 80,
  format: 'Full-color paperback, 5.5 x 8.5 in. Free PDF to print at home.',
  published: '2026-12-09',
  publishedLabel: 'December 2026',
};

/** The Passport's companion: life total ladders and match records for one season (a quarter) of Cube. */
export const MATCH_LOG_BOOK: Book = {
  slug: 'commonwealth-match-log',
  title: 'Commonwealth Match Log',
  subtitle: 'Life Totals and Match Records for a Season of Cube Drafts',
  author: 'The Ludarium',
  kind: 'A match log for Cube drafters',
  blurb:
    'A slim log that sits beside your playmat. Every session gets a page for the draft and three match pages with life total ladders, so a whole season of Cube lives in one book.',
  paperbackUrl: MATCH_LOG_BOOK_URL,
  affiliate: true,
  pages: 60,
  format: 'Paperback, 5.5 x 8.5 in.',
  published: '2026-12-15',
  publishedLabel: 'December 2026',
};

/** The textbook of the Guild of Game Guides (/academy/guild/). One Amazon link serves both editions. */
export const TEACH_THE_TABLE_BOOK: Book = {
  slug: 'teach-the-table',
  title: 'Teach the Table',
  subtitle: 'How to Introduce Board Games So People Want to Play Again',
  author: 'Levi Wilson',
  kind: 'The textbook of the Guild of Game Guides',
  blurb:
    'A full shelf of games, and a short list of people to play them with? Learn to pick the right game, teach it in under five minutes, and end the night with a yes to the next one.',
  paperbackUrl: TEACH_THE_TABLE_BOOK_URL,
  kindleUrl: TEACH_THE_TABLE_BOOK_URL,
  affiliate: true,
  pages: 290,
  format: 'Paperback, 6 x 9 in. Kindle eBook.',
  published: '2026-12-22',
  publishedLabel: 'December 2026',
};

/** Newest first. */
export const BOOKS: Book[] = [TEACH_THE_TABLE_BOOK, MATCH_LOG_BOOK, PASSPORT_BOOK, MALAPHOR_BOOK];

/** Link attributes for a book's Amazon buttons: sponsored when the link carries the affiliate tag. */
export const bookLinkRel = (b: Book): string => (b.affiliate ? 'sponsored noopener' : 'noopener');

/** The ways to get a book, in the order the chips show them. */
export const bookFormats = (b: Book): string[] => [
  'Paperback',
  ...(b.kindleUrl ? ['Kindle'] : []),
  ...(b.freePdf ? ['Free PDF'] : []),
];

/** One line for cards, such as "Paperback and Kindle on Amazon". */
export const bookFormatsLine = (b: Book): string =>
  `${b.kindleUrl ? 'Paperback and Kindle' : 'Paperback'} on Amazon${b.freePdf ? ', or a free PDF to print' : ''}`;
