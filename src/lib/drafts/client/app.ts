// The constants every Cube drafts page shares: the app's name and scope, page paths, API paths, timings, the two
// Content Security Policy strings and the invented handles for practice drafts. Data only, with no imports, so every
// bundle can hold it. The policy strings are also written in `public/_headers`; a test and the build check compare
// the two. Spec: docs/drafts/PAGES.md sections 6, 7.2, 8.1 and 15.

/** The four icons drawn in icon.ts. `DRAFTS_APP.icon` picks one. */
export type IconName = 'cube-tile' | 'lit-chair' | 'felt-seat' | 'mark';

/** What the installed app is called and where it lives. Both switches are on, each at the owner's word. */
export const DRAFTS_APP = {
  /** The full name. The owner chose it on 2026-12-21. */
  name: 'The Ludarium Lineup',
  /** The Home Screen label. The owner chose it on 2026-12-21. */
  shortName: 'Lineup',
  /** The owner chose 'felt-seat' ("On the felt") on 2026-12-21. The others stay drawn: 'cube-tile', 'lit-chair', 'mark'. */
  icon: 'felt-seat' as IconName,
  /** The manifest's one line about the app. */
  description: 'Join a Cube Commonwealth draft, rank the Cubes, find your seat and send results.',
  /** The splash ground (Parchment) and the bar color (Walnut) of the installed app. */
  background: '#F6EFE3',
  theme: '#2B1E16',
  /** Owner question 3. */
  scope: '/cube-commonwealth/lineup/',
  id: '/cube-commonwealth/lineup/',
  startUrl: '/cube-commonwealth/lineup/',
  /**
   * The short path that forwards to the home page, for the printed door sign and for saying out loud. The owner
   * chose '/lineup' on 2026-12-22; public/_redirects holds the forward. Null would print the full path.
   */
  shortPath: '/lineup' as string | null,
  /** The manifest link and the install hint. On since 2026-12-21, once the owner chose the name and icon. */
  installable: true,
  /**
   * Indexing of the home view, the sitemap, site search and the cards that link here. On since 2026-12-22, at the
   * owner's word. Only the home view and the user guide are ever listed: host, new, screen and gallery stay out of search.
   */
  listed: true,
} as const;

/** The install hint (section 8.3): how long "Not now" hides it, and how many drafts on a device before home shows it. */
export const INSTALL = { hideDays: 30, homeAtDrafts: 2 } as const;

/**
 * The big screen (section 10.1): how often it checks a door with a key and a door with a typed code only (each check of a typed code writes two
 * limiter rows, so it is asked less often), how long the Start card waits for a tap before it steps aside, how long a page of pods stays up, how many pods a
 * page holds, and whether the chime at time is offered at all (owner question 13).
 */
export const SCREEN = { doorCheckMs: 60_000, codeDoorCheckMs: 300_000, startCardMs: 60_000, pageMs: 12_000, podsPerPage: 4, chime: true } as const;

/** The static pages. Every path keeps its trailing slash. */
export const PAGES = {
  home: '/cube-commonwealth/lineup/',
  host: '/cube-commonwealth/lineup/host/',
  create: '/cube-commonwealth/lineup/new/',
  screen: '/cube-commonwealth/lineup/screen/',
  gallery: '/cube-commonwealth/lineup/gallery/',
  /** The user guide: a reading page with pictures of the screens, drawn at build time. It runs no script of its own. */
  guide: '/cube-commonwealth/lineup/guide/',
} as const;

/** The routes the pages call. `cubes` is the Cube Library's public list, a site route. */
export const API = { drafts: '/api/drafts', cubes: '/api/cubes' } as const;

/** Every wait the sync engine uses, in milliseconds (section 6). */
export const TIMING = {
  /** A poll is dropped after this long. */
  pollTimeoutMs: 8_000,
  /** A snapshot or a write is dropped after this long. */
  requestMs: 12_000,
  /** The poll wait while the site answers without the drafts header. */
  restMs: 60_000,
  /** The host's Door tab fetches the snapshot this often. */
  doorRefreshMs: 60_000,
  /** Waits between tries of one write. */
  backoffMs: [1_000, 2_000, 4_000, 8_000, 15_000, 30_000],
  /** Waits between polls after misses. */
  pollBackoffMs: [5_000, 10_000, 20_000, 30_000],
  /** A ranking waits this long after the last tap before it is sent. */
  ballotDelayMs: 1_200,
  /** A 429 on join or reattach that asks for this wait or less is counted down and sent again (PAGES.md section 6.5). */
  autoRetryUnderMs: 90_000,
  /** A device clock that moves more than this between samples starts the offset over. */
  clockJumpSlackMs: 250,
  /** How long each kind of write keeps trying before it is held for the person. */
  tryForMs: { result: 600_000, join: 120_000, hostQuick: 20_000, host: 120_000 },
} as const;

/** The parts of the policy that every drafts page shares, in the order they are sent. */
const POLICY_TAIL =
  "style-src 'self' 'unsafe-inline'; img-src 'self' https://assets.cubecobra.com; font-src 'self'; connect-src 'self'; manifest-src 'self'";
const POLICY_END = "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/** The two Content Security Policy strings in `public/_headers`: every drafts page, and the create page with Turnstile. */
export const CSP: { readonly pages: string; readonly create: string } = {
  pages: `default-src 'none'; script-src 'self'; ${POLICY_TAIL}; frame-src 'none'; ${POLICY_END}`,
  create: `default-src 'none'; script-src 'self' https://challenges.cloudflare.com; ${POLICY_TAIL}; frame-src https://challenges.cloudflare.com; ${POLICY_END}`,
};

/** Invented handles for "Fill with 7 test players" on a practice draft. Each passes the handle rules as written. */
export const PRACTICE_NAMES: readonly string[] = [
  'Juniper',
  'Okafor',
  'Marisol',
  'Rook',
  'Sorrel',
  'Kestrel',
  'Fen',
  'Bramble',
  'Tansy',
  'Quill',
  'Larkin',
  'Wren',
  'Ostler',
  'Pim',
  'Hazel',
  'Thorne',
];

/** Which page a bundle serves. One role per page. */
export type PageKind = 'player' | 'host' | 'new' | 'screen';
