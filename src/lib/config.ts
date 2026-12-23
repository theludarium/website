// Account settings for outside services. None of these are secrets: they
// all end up in public page HTML. Blank values show a reminder on preview
// builds (never on the live site) so nothing ships half wired.

/**
 * Ludarium Letters: one Kit form per newsletter, each posting straight from
 * NewsletterForm.astro (no script, no API key). All five use double opt-in,
 * send people to /newsletter/thanks/ after signup and /newsletter/confirmed/
 * after they confirm. In Kit, each form gets a rule that adds its tag
 * (LL: General, LL: Cube, LL: Tabletop, LL: Design, LL: Industry) and starts its welcome
 * sequence; each letter's broadcasts go to the segment built on that tag.
 * Setup notes: docs/newsletter/KIT-SETUP.md ("Ludarium Letters").
 * `buttonLabel`, `note` and `lede` are the signup copy a page gets unless it
 * passes its own.
 */
export const KIT_LETTERS_FORMS = {
  general: {
    name: 'Ludarium Letters - General',
    action: 'https://app.kit.com/forms/10079099/subscriptions',
    buttonLabel: 'Email me free game night ideas',
    note: 'Free. No spam. Unsubscribe anytime.',
    lede: 'Free guides, game picks, and hosting ideas from The Ludarium.',
  },
  cube: {
    name: 'Ludarium Letters - Cube',
    action: 'https://app.kit.com/forms/10111145/subscriptions',
    buttonLabel: 'Send me the Cube letter',
    note: 'Cube news, drafts, and guides. Free. Unsubscribe anytime.',
    lede: 'Cube news, draft guides, and Cube Commonwealth updates from The Ludarium.',
  },
  tabletop: {
    name: 'Ludarium Letters - Tabletop',
    action: 'https://app.kit.com/forms/10111160/subscriptions',
    buttonLabel: 'Send me the Tabletop letter',
    note: 'Board game picks and guides. Free. Unsubscribe anytime.',
    lede: 'Board game picks, strategy, and shelf advice from The Ludarium.',
  },
  design: {
    name: 'Ludarium Letters - Design',
    action: 'https://app.kit.com/forms/10298358/subscriptions',
    buttonLabel: 'Send me the Design letter',
    note: 'Tabletop game design, every Monday. Free. Unsubscribe anytime.',
    lede: 'Design ideas, games taken apart, and playtesting tips for people who make tabletop games.',
  },
  industry: {
    name: 'Ludarium Letters - Industry',
    action: 'https://app.kit.com/forms/10111152/subscriptions',
    buttonLabel: 'Send me the Industry letter',
    note: 'Tabletop industry news and analysis. Free. Unsubscribe anytime.',
    lede: 'What the tabletop industry is doing and where the money goes, from The Ludarium.',
  },
} satisfies Record<string, { name: string; action: string; buttonLabel: string; note: string; lede: string }>;

export type LettersKey = keyof typeof KIT_LETTERS_FORMS;
export const LETTERS_KEYS = Object.keys(KIT_LETTERS_FORMS) as [LettersKey, ...LettersKey[]];

/**
 * The general letter's form: the site-wide default signup. Kept as its own
 * export because most pages only ever need this one.
 * `action` is the form's action URL; `emailField` is the name of its email input.
 */
export const KIT_NEWSLETTER_FORM = {
  action: KIT_LETTERS_FORMS.general.action,
  emailField: 'email_address',
};

/**
 * Offers: a free download or email series delivered by its own Kit form. An
 * article opts in with `offer: <key>` in its frontmatter, and its end-of-article
 * signup then shows this copy and posts to this form. In Kit, each form uses
 * double opt-in with the offer as its incentive, tags subscribers with the key,
 * and redirects to /newsletter/thanks/. Signing up for an offer does not join
 * Ludarium Letters (decided 2026-10-29): the offer's confirmation email invites
 * readers to pick their letters at /newsletter/ instead. While `action` is
 * blank, the signup posts to the general newsletter form and previews show a
 * reminder.
 */
export const KIT_OFFER_FORMS = {
  'mixtape-j-card': {
    // Kit form "Offer: Mixtape J-card" (10088125); rule 5664112 tags mixtape-j-card.
    action: 'https://app.kit.com/forms/10088125/subscriptions',
    heading: 'Get the free Mixtape J-card.',
    lede: 'A printable, real-size cassette insert for the winning tape. Enter your email and it arrives when you confirm.',
    buttonLabel: 'Send me the free J-card',
  },
  'under-the-couch': {
    // Kit form "Offer: Under the Couch" (10213314): double opt-in, incentive download under-the-couch.pdf.
    action: 'https://app.kit.com/forms/10213314/subscriptions',
    heading: 'Get Under the Couch, a free one-page RPG.',
    lede: 'Tiny wooden pawns race back into the game box before the lid closes. Ages 8 and up, about an hour. Join The Ludarium newsletter and the printable page arrives when you confirm your email.',
    buttonLabel: 'Send me the free game',
  },
  'game-shelf': {
    // Kit form "Offer: Game Shelf series" (10089038). Its rule tags game-shelf and
    // game-shelf-shared-shelf (which starts the six chained sequences).
    action: 'https://app.kit.com/forms/10089038/subscriptions',
    heading: 'Get the whole series by email.',
    lede: 'All six series, two short emails a week, each one a quick read that links to the full article. Confirm your email and the first one arrives the next Tuesday or Friday morning.',
    buttonLabel: 'Send me the series',
  },
  'ludus-latrunculorum': {
    // Kit form "Offer: Ludus Latrunculorum print and play" (10248035, duplicated from Under the Couch):
    // double opt-in, incentive download ludus-latrunculorum-print-and-play.pdf
    // (built by tools/print-and-play/ludus-latrunculorum/build.mjs; upload it again after a rebuild).
    action: 'https://app.kit.com/forms/10248035/subscriptions',
    heading: 'Print the board and play tonight.',
    lede: 'A free print-and-play kit: an 8 by 8 board, a bonus 7 by 8 board, 32 pieces to cut out, and the rules on one page. Confirm your email and the PDF downloads right away.',
    buttonLabel: 'Send me the board',
  },
  'stacking-set': {
    // Kit form "Offer: Stacking set templates" (10277238, duplicated from the Ludus Latrunculorum offer):
    // double opt-in, incentive download ludarium-stacking-set-templates.pdf (built by
    // tools/print-and-play/stacking-set/build.mjs; upload it again after a rebuild).
    action: 'https://app.kit.com/forms/10277238/subscriptions',
    heading: 'Get the free stacking set templates.',
    lede: 'Full-size patterns for 24 wooden pieces, a cut list, a blank design grid, and the rules on one card. Confirm your email and the PDF downloads right away.',
    buttonLabel: 'Send me the templates',
  },
} satisfies Record<string, { action: string; heading: string; lede: string; buttonLabel: string }>;

export type KitOfferKey = keyof typeof KIT_OFFER_FORMS;
export const KIT_OFFER_KEYS = Object.keys(KIT_OFFER_FORMS) as [KitOfferKey, ...KitOfferKey[]];

/** Public URL of the Lemon Squeezy store, for example https://theludarium.lemonsqueezy.com */
export const STORE_URL = 'https://theludarium.lemonsqueezy.com';

/**
 * Guild of Game Guides certification. The training is free; the capstone review is paid.
 * GUILD_CERT_CHECKOUT_URL is the Lemon Squeezy checkout for the review. While it is empty,
 * the capstone page says payment opens soon and early members can still submit.
 */
export const GUILD_CERT_PRICE = '$39';
export const GUILD_CERT_CHECKOUT_URL = 'https://theludarium.lemonsqueezy.com/checkout/buy/a053d0aa-0575-412d-b9fd-4e2b377f6872';
/** Anyone who joined the Guild before this date was promised a free review, and keeps it. */
export const GUILD_CERT_FREE_BEFORE = 'November 3, 2026';

/** Where people can reach The Ludarium, including privacy requests. */
export const CONTACT_EMAIL = 'hello@theludarium.com';

/** Legal name of the business that runs the site, used in the privacy policy. */
export const LEGAL_NAME = '';

/** State or country whose law the business is organized under, for the privacy policy. */
export const LEGAL_LOCATION = '';

/**
 * Cloudflare Turnstile site key for the corporate inquiry form (public).
 * The matching secret key lives only in the Cloudflare Pages project settings.
 * Previews and local dev always use Cloudflare's always-pass test key instead.
 */
export const TURNSTILE_SITE_KEY = '0x4AAAAAAFn938ZOMnd8PSUH';

/**
 * Kit waitlist form for each lounge city, keyed by city slug (see src/lib/lounges.ts).
 * Copy `action` from the Kit form's HTML embed. In Kit, add a rule so this form
 * tags subscribers with the city's tag (for example lounge-indianapolis), and create
 * custom fields with these keys: last_name, zip_code, plays, visit_frequency.
 */
export const KIT_WAITLIST_FORMS: Record<string, { action: string }> = {
  indianapolis: { action: 'https://app.kit.com/forms/10079113/subscriptions' },
};

/**
 * Google Analytics 4 measurement ID (looks like G-XXXXXXXXXX). Public.
 * Analytics runs for every visitor, with regional consent handling in
 * src/components/ConsentBanner.astro. While blank, nothing loads.
 */
export const GA_MEASUREMENT_ID = 'G-38F1N7Q117';

/**
 * Kit form for malaphor submissions (the /malaphors/ page, printed in the book).
 * Copy `action` from the Kit form's HTML embed. In Kit, add a rule so this form
 * tags subscribers `malaphors`, and create custom fields with these keys:
 * last_name, malaphor, parents, context.
 */
export const KIT_MALAPHOR_FORM = { action: 'https://app.kit.com/forms/10080181/subscriptions' };

/**
 * The free Game Night Planning Kit at /game-night-kit/ (Levi made it free, 2026-12-04).
 * Kit form "Offer: Game Night Planning Kit" (10284941): double opt-in, first name,
 * last_name and email; redirects to /game-night-kit/thanks/, then /game-night-kit/confirmed/.
 * Rule 5746817 tags game-night-kit and starts sequence 2999758, which emails the PDFs
 * (public/downloads/) and, two days later, the one-click letter links.
 * Map: docs/newsletter/game-night-kit-emails.md.
 */
export const KIT_GAME_NIGHT_KIT_FORM = { action: 'https://app.kit.com/forms/10284941/subscriptions' };

/**
 * Cube as a Service signups (/cube-as-a-service/), for game stores:
 *   calculator    the Cube Night Profit Calculator offer: a one-page copy by email, then the free course
 *   kitWaitlist   the waitlist for the DIY Kit, Cube Night in a Box
 * Both forms tag subscribers `cube-for-stores` in Kit (the Cube for Stores segment) and never
 * join Ludarium Letters (Levi's rule: an offer signup is not newsletter consent). Custom fields:
 * store_name, store_city. Kit setup steps and the five emails: docs/newsletter/cube-for-stores-emails.md.
 * Copy each `action` from the Kit form's HTML embed. While an action is blank that signup is not
 * live: previews show the form with a reminder, the live site shows an email link instead, and
 * nothing is ever posted to the newsletter form.
 */
export const KIT_CUBE_STORES_FORMS = {
  calculator: { action: 'https://app.kit.com/forms/10328752/subscriptions' },
  kitWaitlist: { action: 'https://app.kit.com/forms/10328753/subscriptions' },
};
export type CubeStoresForm = keyof typeof KIT_CUBE_STORES_FORMS;

/** The malaphor field guide on Amazon (paperback page; it links the Kindle edition too). A plain link, not an affiliate link. */
export const MALAPHOR_BOOK_URL = 'https://www.amazon.com/dp/B0HNTSXVS6';

/** The same book's Kindle edition on Amazon. */
export const MALAPHOR_KINDLE_URL = 'https://www.amazon.com/dp/B0HNTT7KKV';

/**
 * The Cube Commonwealth Passport, 2027 Edition, on Amazon (paperback only). A plain link,
 * not an affiliate link, like the malaphor book. Levi's short link for it
 * (link.amazon/B0gbCQ1ps) lands on this same page.
 */
export const PASSPORT_BOOK_URL = 'https://www.amazon.com/dp/B0HVBY8J1B';

/**
 * The Commonwealth Match Log on Amazon (paperback only). An affiliate link with the site's
 * Amazon tag, at Levi's request (2026-12-15), so every button for it is marked sponsored and
 * sits next to the affiliate note.
 */
export const MATCH_LOG_BOOK_URL = 'https://www.amazon.com/dp/B0HVFXM527?tag=cubecommonw0a-20';

/**
 * Teach the Table on Amazon (Kindle and paperback, paperback ASIN B0HXF8VSCB). Levi's own
 * affiliate short link (2026-12-23), so every button for it is marked sponsored and sits
 * next to the affiliate note. One link serves both editions.
 */
export const TEACH_THE_TABLE_BOOK_URL = 'https://link.amazon/B02v6CjPS';

/**
 * Kit form for each Academy course, keyed by course slug (see src/lib/academy.ts).
 * Copy `action` from the Kit form's HTML embed. Setup steps, tags, and custom
 * fields (catan_experience, state) are in docs/academy/catan/KIT-SETUP.md.
 * While blank, the form shows a preview note and does not submit to Kit.
 */
export const KIT_ACADEMY_FORMS: Record<string, { action: string }> = {
  catan: { action: 'https://app.kit.com/forms/10083674/subscriptions' },
};

/**
 * Kit forms for the game courses (src/content/courses/), keyed by course slug.
 * `action` is the "Academy: <Game>" form (tags course-<slug>, or tcg-<slug> for
 * trading card games, and starts the course's sequence; see docs/academy/COURSE-EMAILS.md); `alerts` is the optional set-alerts form for TCG courses.
 * Until a course has an entry, its signup posts to the general newsletter form
 * so no email is lost, and previews show a reminder.
 */
export const KIT_COURSE_FORMS: Record<string, { action: string; alerts?: string }> = {
  'ticket-to-ride': { action: 'https://app.kit.com/forms/10098564/subscriptions' },
  wingspan: { action: 'https://app.kit.com/forms/10098569/subscriptions' },
  codenames: { action: 'https://app.kit.com/forms/10098583/subscriptions' },
  'pokemon-tcg': { action: 'https://app.kit.com/forms/10098588/subscriptions' },
  magic: { action: 'https://app.kit.com/forms/10098589/subscriptions' },
  azul: { action: 'https://app.kit.com/forms/10099858/subscriptions' },
  carcassonne: { action: 'https://app.kit.com/forms/10099859/subscriptions' },
  pandemic: { action: 'https://app.kit.com/forms/10099861/subscriptions' },
  'king-of-tokyo': { action: 'https://app.kit.com/forms/10099862/subscriptions' },
  splendor: { action: 'https://app.kit.com/forms/10099864/subscriptions' },
  cascadia: { action: 'https://app.kit.com/forms/10099865/subscriptions' },
  'flip-7': { action: 'https://app.kit.com/forms/10099867/subscriptions' },
  'sky-team': { action: 'https://app.kit.com/forms/10099870/subscriptions' },
  heat: { action: 'https://app.kit.com/forms/10099872/subscriptions' },
  '7-wonders': { action: 'https://app.kit.com/forms/10099875/subscriptions' },
  everdell: { action: 'https://app.kit.com/forms/10099878/subscriptions' },
  'terraforming-mars': { action: 'https://app.kit.com/forms/10099879/subscriptions' },
  'dinosaur-island': { action: 'https://app.kit.com/forms/10099884/subscriptions' },
  'dune-imperium': { action: 'https://app.kit.com/forms/10099889/subscriptions' },
  'ark-nova': { action: 'https://app.kit.com/forms/10099892/subscriptions' },
  root: { action: 'https://app.kit.com/forms/10099897/subscriptions' },
  'brass-birmingham': { action: 'https://app.kit.com/forms/10099901/subscriptions' },
  'spirit-island': { action: 'https://app.kit.com/forms/10099905/subscriptions' },
  dominion: { action: 'https://app.kit.com/forms/10099909/subscriptions' },
  'lost-ruins-of-arnak': { action: 'https://app.kit.com/forms/10099912/subscriptions' },
  'castles-of-burgundy': { action: 'https://app.kit.com/forms/10099915/subscriptions' },
  'power-grid': { action: 'https://app.kit.com/forms/10099916/subscriptions' },
  'one-piece-card-game': { action: 'https://app.kit.com/forms/10099920/subscriptions' },
  lorcana: { action: 'https://app.kit.com/forms/10099924/subscriptions' },
  yugioh: { action: 'https://app.kit.com/forms/10099926/subscriptions' },
  'cube-draft': { action: 'https://app.kit.com/forms/10099930/subscriptions' },
  'sushi-go': { action: 'https://app.kit.com/forms/10104635/subscriptions' },
  kingdomino: { action: 'https://app.kit.com/forms/10104638/subscriptions' },
  'the-crew': { action: 'https://app.kit.com/forms/10104641/subscriptions' },
  guild: { action: 'https://app.kit.com/forms/10104085/subscriptions' },
};
/**
 * Kit forms for the recurring stories (docs/stories/README.md). `dataset` is
 * the Shelf Life CSV download (its own form, since the download is delivered
 * by that form's after-confirmation setting; tag dataset), blank until the
 * form exists in Kit, so signups join the general newsletter for now.
 * `ledger` is the Industry letter: the people who want the Ledger a day early
 * are the Industry readers, so the Ledger's early edition is an Industry
 * broadcast (decided 2026-10-28) and no separate form, tag or segment exists.
 */
export const KIT_STORY_FORMS = {
  dataset: '',
  ledger: KIT_LETTERS_FORMS.industry.action,
};

