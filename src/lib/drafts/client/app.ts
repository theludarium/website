// The constants every Cube drafts page shares: the app's name and scope, page paths, API paths, timings, the two
// Content Security Policy strings and the invented handles for practice drafts. Data only, with no imports, so every
// bundle can hold it. The policy strings are also written in `public/_headers`; a test and the build check compare
// the two. Spec: docs/drafts/PAGES.md sections 6, 7.2, 8.1 and 15.

/** What the installed app is called and where it lives. The two switches stay off until the owner says so. */
export const DRAFTS_APP = {
  /** Owner question 1. */
  name: 'Cube Commonwealth Drafts',
  /** Owner question 1. */
  shortName: 'Cube Drafts',
  /** Owner question 2: 'cube-tile', 'lit-chair' or 'mark'. */
  icon: 'cube-tile',
  /** Owner question 3. */
  scope: '/cube-commonwealth/drafts/',
  id: '/cube-commonwealth/drafts/',
  startUrl: '/cube-commonwealth/drafts/',
  /** The manifest link and the install hint. */
  installable: false,
  /** Indexing of the home view, the sitemap and the hub card. */
  listed: false,
} as const;

/** The static pages. Every path keeps its trailing slash. */
export const PAGES = {
  home: '/cube-commonwealth/drafts/',
  host: '/cube-commonwealth/drafts/host/',
  create: '/cube-commonwealth/drafts/new/',
  screen: '/cube-commonwealth/drafts/screen/',
  gallery: '/cube-commonwealth/drafts/gallery/',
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
