// Free downloads: every PDF and zip The Ludarium used to sell, given away for an email
// address (Levi's call, 2026-12-07: "remove prices from downloadable assets and convert
// them to capture their email address"). This file is the one list the site and Kit share.
//
// How one download works:
// 1. A DownloadForm on the product's page posts first name and email (and last name, when
//    the item sets askLastName) to that item's Kit form. Kit sends a confirmation email
//    (double opt-in).
// 2. The confirm button lands on /downloads/ready/?item=<slug>, which shows the file links.
// 3. A Kit rule tags them `free-download` and `download-<slug>`, and starts the shared
//    sequence "Free Downloads: Letters invite": one email a day later with one-click joins
//    for the four letters. A download never joins a letter by itself (Levi, 2026-12-07).
//
// Files live in public/downloads/ (served noindex, see public/_headers). Kit IDs and the
// email wording: docs/newsletter/free-downloads.md. This file has no imports on purpose.

export type DownloadGroup = 'adventures' | 'teach-cards' | 'one-pagers' | 'board-games' | 'build' | 'calendars' | 'books';

export interface DownloadFile {
  /** Shown on the download button. */
  label: string;
  /** Path under public/, starting with /downloads/. */
  href: string;
  /** Shown next to the button, e.g. "PDF, 2 MB". */
  size: string;
}

export interface FreeDownload {
  slug: string;
  name: string;
  group: DownloadGroup;
  /** One or two sentences: what it is. */
  blurb: string;
  files: DownloadFile[];
  /** Kit form that sends the confirmation email for this item. */
  kitForm: number;
  /** Also ask for a last name (Kit custom field last_name). Levi asked for it on the books. */
  askLastName?: boolean;
  /** Quiet lines under the download buttons on /downloads/ready/: where to go next. */
  next?: { lead: string; label: string; href: string }[];
}

const pdf = (href: string, size: string, label = 'Download the PDF'): DownloadFile => ({ label, href, size: `PDF, ${size}` });

const adventure = (slug: string, name: string, game: string, pages: number, file: string, size: string, kitForm: number, blurb?: string): FreeDownload => ({
  slug,
  name,
  group: 'adventures',
  blurb: blurb ?? `A ${pages}-page adventure for ${game}, ready to play the night you print it.`,
  files: [pdf(`/downloads/${file}`, size)],
  kitForm,
});

const teachCards = (slug: string, game: string, blurb: string, kitForm: number): FreeDownload => ({
  slug: `teach-cards-${slug}`,
  name: `Teach Cards for ${game}`,
  group: 'teach-cards',
  blurb,
  files: [
    pdf(`/downloads/ludarium-${slug}-teach-cards.pdf`, '0.6 MB', 'Download the cards'),
    pdf(`/downloads/ludarium-${slug}-teach-cards-duplex.pdf`, '0.6 MB', 'Download the two-sided print version'),
  ],
  kitForm,
});

export const FREE_DOWNLOADS: FreeDownload[] = [
  adventure('bell-beneath-the-fen', 'The Bell Beneath the Fen', 'Ironsworn', 90, 'the-bell-beneath-the-fen.pdf', '2 MB', 10298182),
  adventure('long-sleep-of-the-lodestar', 'The Long Sleep of the Lodestar', 'Ironsworn: Starforged', 111, 'long-sleep-of-the-lodestar.pdf', '3 MB', 10298193),
  adventure('dead-barons-mint', "The Dead Baron's Mint", 'Knave', 64, 'dead-barons-mint.pdf', '2 MB', 10298195),
  adventure('cinderhouse-score', 'The Cinderhouse Score', 'Forged in the Dark games', 105, 'cinderhouse-score.pdf', '2 MB', 10298196),
  adventure('thunder-on-the-silver-meridian', 'Thunder on the Silver Meridian', 'Fate Condensed', 93, 'thunder-on-the-silver-meridian.pdf', '2 MB', 10298197),
  adventure('silence-at-well-nine', 'The Silence at Well Nine', '24XX', 63, 'silence-at-well-nine.pdf', '2 MB', 10298198),
  adventure('mayday-at-the-glass-moon', 'Mayday at the Glass Moon', 'Lasers & Feelings', 64, 'mayday-at-the-glass-moon.pdf', '1 MB', 10298199),
  adventure('salt-kings-stair', "The Salt King's Stair", 'Dungeon World', 109, 'salt-kings-stair.pdf', '2 MB', 10298200),
  adventure('glass-comet', 'The Glass Comet', 'the Cypher System', 107, 'glass-comet.pdf', '2 MB', 10298201),
  adventure('sleepless-mill', 'The Sleepless Mill', '', 99, 'sleepless-mill.pdf', '2 MB', 10298202, 'A 99-page solo fantasy adventure, ready to play the night you print it.'),
  teachCards('carcassonne', 'Carcassonne', 'A turn and scoring card for every seat, a ten-minute teach script, and a calm final count, farmers included.', 10298203),
  teachCards('azul', 'Azul', 'Two reference cards for every seat, a ten-minute teach script, and worked tile-scoring examples.', 10298205),
  teachCards('wingspan', 'Wingspan', 'The four actions in every hand, a ten-minute teach script, and cards for round goals and the final count.', 10298206),
  teachCards('ticket-to-ride', 'Ticket to Ride', 'The turn in every hand, a ten-minute teach script, and a clean ticket reveal and longest-path count.', 10298207),
  {
    slug: 'teach-cards-all',
    name: 'All four Teach Card packs',
    group: 'teach-cards',
    blurb: 'Carcassonne, Azul, Wingspan, and Ticket to Ride in one zip: 72 cards and four teach scripts.',
    files: [{ label: 'Download the zip', href: '/downloads/ludarium-teach-cards-bundle.zip', size: 'ZIP, 4 MB' }],
    kitForm: 10298208,
  },
  {
    slug: 'game-night-one-pagers',
    name: 'Game Night One-Pagers',
    group: 'one-pagers',
    blurb: 'Ten complete tabletop RPGs about the night you play, each on one printable page.',
    files: [pdf('/downloads/game-night-one-pagers.pdf', '0.4 MB')],
    kitForm: 10298209,
  },
  {
    slug: 'make-your-own-one-page-rpg',
    name: 'Make Your Own One-Page RPG',
    group: 'one-pagers',
    blurb: 'A weekend workbook from first idea to a finished, playtested one-pager.',
    files: [pdf('/downloads/make-your-own-one-page-rpg.pdf', '0.4 MB')],
    kitForm: 10298210,
  },
  {
    slug: 'deep-cut',
    name: 'Deep Cut',
    group: 'board-games',
    blurb: 'A cooperative print-and-play board game: seal the hollow under an Arkham quarry before the clock strikes 3:12. 1 to 4 players, 60 to 75 minutes.',
    files: [pdf('/downloads/deep-cut-print-and-play.pdf', '24 MB', 'Download the game')],
    kitForm: 10298211,
  },
  {
    slug: 'stacking-set-maker-pack',
    name: 'Stacking Set Maker Pack',
    group: 'build',
    blurb: 'SVG and DXF files for all 24 pieces, STL files for 30, and giant yard-set patterns.',
    files: [{ label: 'Download the zip', href: '/downloads/ludarium-stacking-set-maker-pack.zip', size: 'ZIP, 0.3 MB' }],
    kitForm: 10298212,
  },
  {
    slug: '12000-years-of-play',
    name: '12,000 Years of Play',
    group: 'calendars',
    blurb: 'A printable 2027 calendar that counts from the dawn of farming: twelve illustrated months and twelve games that shaped play.',
    files: [pdf('/downloads/12000-years-of-play-calendar-2027.pdf', '4 MB', 'Download the calendar')],
    kitForm: 10298213,
  },
  {
    // The whole book, free (Levi, 2026-12-09). Paperback and page: /books/cube-commonwealth-passport/.
    // The file is the print interior trimmed to 5.5 x 8.5 in with the covers added: 84 pages.
    slug: 'cube-commonwealth-passport-2027',
    name: 'Cube Commonwealth Passport 2027',
    group: 'books',
    blurb: 'The whole 80-page Passport as a PDF to print at home: 60 Cube Session stamps, four Celebration chapters, a Rank Track, and 24 Achievements.',
    files: [pdf('/downloads/cube-commonwealth-passport-2027.pdf', '2 MB', 'Download the Passport')],
    kitForm: 10307780,
    askLastName: true,
    next: [
      { lead: 'Want one that is already bound?', label: 'See the paperback', href: '/books/cube-commonwealth-passport/#buy' },
      { lead: 'Need a draft to carry it to?', label: 'Meet the Cube Commonwealth', href: '/cube-commonwealth/' },
    ],
  },
];

export const freeDownload = (slug: string) => FREE_DOWNLOADS.find((d) => d.slug === slug);

/** Kit's public subscribe address for an item's form. */
export const kitAction = (d: FreeDownload) => `https://app.kit.com/forms/${d.kitForm}/subscriptions`;

/** Where Kit sends people after they confirm. */
export const readyUrl = (d: FreeDownload) => `https://theludarium.com/downloads/ready/?item=${d.slug}`;
