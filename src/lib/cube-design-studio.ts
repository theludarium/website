// Cube Design Studio: 1:1 Cube design coaching, sold by The Ludarium and taught by
// contract Cube Designers. Every setting Levi fills in by hand lives in this file;
// designer profiles live in src/data/cube-designers.json.
//
// Pages: /cube-design-studio/ (service), /welcome/ (after checkout), /intake/,
// /policies/, /gift/. Intake posts to functions/api/cube-design-intake.ts.
//
// Checkout is Stripe Payment Links, not Lemon Squeezy: Lemon Squeezy's prohibited
// products list bans services of any kind, consulting included (checked 2026-12-10).
// Blank values below show a reminder on preview builds and a plain email fallback
// on the live site, so nothing ships half wired. None of these are secrets.

export const CDS_EMAIL = 'hello@theludarium.com';
export const CDS_POLICIES_UPDATED = 'December 10, 2026';
export const CDS_PATH = '/cube-design-studio/';

/**
 * Founding price. Set `enabled: false` to end it everywhere (cards, hero CTA,
 * structured data) without touching copy. `spotsLeft` is a number Levi updates by
 * hand after each founding sale; leave it null to hide the "spots left" line.
 */
export const CDS_FOUNDING = {
  enabled: true,
  price: 247,
  spots: 10,
  spotsLeft: null as number | null,
  /** Stripe Payment Link for Foundations at the founding price. */
  checkoutUrl: '',
};

export type CdsPackageKey = 'foundations' | 'full-build' | 'add-on' | 'playtest-night';

export type CdsPackage = {
  key: CdsPackageKey;
  name: string;
  price: number;
  /** Short line under the price. */
  summary: string;
  includes: string[];
  /** Stripe Payment Link (https://buy.stripe.com/...). Blank until Levi makes it. */
  checkoutUrl: string;
  /** Stripe Payment Link for buying this package as a gift. Blank hides it on /gift/. */
  giftCheckoutUrl?: string;
  cta: string;
  /** Who may buy it; shown as a small note. */
  note?: string;
  featured?: boolean;
};

export const CDS_PACKAGES: CdsPackage[] = [
  {
    key: 'foundations',
    name: 'Cube Design Foundations',
    price: 297,
    summary: 'Three sessions that take your Cube from idea to a list you can playtest.',
    includes: ['3 video sessions, 60 to 75 minutes each', 'Written notes between sessions', 'Cube Design Brief, Archetype Map, Revision List, and Playtest Plan', 'Session recordings, with your consent'],
    checkoutUrl: '',
    giftCheckoutUrl: '',
    cta: 'Book Cube Design Foundations',
    featured: true,
  },
  {
    key: 'full-build',
    name: 'Full Build',
    price: 475,
    summary: 'Everything in Foundations, plus two more sessions for a deeper build.',
    includes: ['5 video sessions', 'All Foundations deliverables and recordings', 'An architecture deep dive', 'A debrief after your first playtest'],
    checkoutUrl: '',
    giftCheckoutUrl: '',
    cta: 'Book the Full Build',
  },
  {
    key: 'add-on',
    name: 'Add-on session',
    price: 99,
    summary: 'One more session with your designer.',
    includes: ['1 video session, 60 minutes', 'Written notes after the session'],
    checkoutUrl: '',
    cta: 'Book an add-on session',
    note: 'For clients who have finished a package.',
  },
  {
    key: 'playtest-night',
    name: 'Commonwealth Playtest Night',
    price: 125,
    summary: 'Cube Commonwealth drafts your Cube in Indianapolis, then you debrief with your designer.',
    includes: ['A live draft of your Cube at a Cube Commonwealth session', 'A debrief session with your designer'],
    checkoutUrl: '',
    cta: 'Book a Playtest Night',
    note: 'Drafted live in Indianapolis.',
  },
];

export const cdsPackage = (key: CdsPackageKey) => CDS_PACKAGES.find((p) => p.key === key)!;

/** The price a buyer pays today, with the founding price applied to Foundations. */
export function cdsPrice(pkg: CdsPackage): { price: number; was?: number } {
  if (pkg.key === 'foundations' && CDS_FOUNDING.enabled) return { price: CDS_FOUNDING.price, was: pkg.price };
  return { price: pkg.price };
}

/** The checkout link a buyer should get today (the founding link while it runs). */
export function cdsCheckoutUrl(pkg: CdsPackage): string {
  if (pkg.key === 'foundations' && CDS_FOUNDING.enabled) return CDS_FOUNDING.checkoutUrl;
  return pkg.checkoutUrl;
}

/**
 * Cal.com booking links (the public event URLs, for example
 * https://cal.com/theludarium/cube-design-session). The welcome page embeds
 * `session`; the others are linked for add-on and Playtest Night buyers.
 */
export const CDS_BOOKING = {
  session: '',
  addOn: '',
  playtestDebrief: '',
};

/** Cal.com embed URL for an event link, or '' when the link is blank. */
export function calEmbedUrl(link: string, theme: 'light' | 'dark' = 'light'): string {
  if (!link) return '';
  const url = new URL(link);
  url.searchParams.set('embed', 'true');
  url.searchParams.set('theme', theme);
  return url.toString();
}

// Intake form options. The form (CdsIntakeForm.astro) and the Pages Function
// (functions/api/cube-design-intake.ts) both read these, so they always agree.
export const CDS_INTAKE = {
  projects: ['New Cube', 'Redesign', 'Not sure'],
  sizes: ['360', '450', '540', '720', 'Other'],
  powers: ['Pauper or peasant', 'Low', 'Medium', 'High', 'Vintage', 'Not sure'],
  formats: ['Paper', 'Digital', 'Both'],
  budgets: ['Under $100', '$100 to $500', '$500 to $2,000', '$2,000+', 'Already own it'],
  experience: ['Mostly new', 'Mixed', 'Mostly experienced'],
  recording: ['Yes', 'No', 'Ask me each time'],
  feature: ['Yes', 'No', 'Maybe later'],
  heardFrom: ['Ludarium Letters', 'Social', 'Cube Commonwealth', 'Friend', 'Search', 'Other'],
} as const;

/**
 * Lead form (Levi, 2026-12-10): every package button opens the request form at
 * /cube-design-studio/#book instead of checkout. Each request is emailed to `to`
 * and the person is added to Kit with `tagId` and started on the follow-up
 * sequence `sequenceId` (3 emails: at once, day 2, day 5). Never a letter.
 */
export const CDS_LEADS = {
  to: 'lwilson@theludarium.com',
  /** Kit tag `cube-design-studio-lead`. */
  tagId: 27198909,
  /** Kit sequence "Cube Design Studio: Lead follow-up". */
  sequenceId: 3009143,
};

/** Where a package button points: the request form, with the package picked. */
export const cdsRequestHref = (key: CdsPackageKey) => `/cube-design-studio/?package=${key}#book`;
