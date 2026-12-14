// Cube as a Service: helping local game stores launch and run a weekly Magic: The
// Gathering Cube night. Every price, product, module and rule the pages show lives in
// this file, so a price changes in one place (Levi's brief, 2026-12-11).
//
// PRICES ARE DRAFTS: starting points to test with the pilot stores.
//
// Read by the service page (/cube-as-a-service/), the calculator
// (/cube-as-a-service/calculator/) and the free course (/cube-as-a-service/course/).
// The math is in src/lib/cube-night-calculator.ts. No imports here on purpose, so
// tests can load this file directly.

export const CUBE_SERVICE_URL = '/cube-as-a-service/';
export const CUBE_CALCULATOR_URL = '/cube-as-a-service/calculator/';
export const CUBE_COURSE_URL = '/cube-as-a-service/course/';
/** The booking form on the service page. */
export const CUBE_BOOK_URL = '/cube-as-a-service/#book';
/** The DIY Kit waitlist on the service page. */
export const CUBE_KIT_URL = '/cube-as-a-service/#kit';

export const CUBE_PROMISE = 'A Cube night your store owns, that fires every week without you in the chair.';

// ---------------------------------------------------------------------------
// The service ladder: six products, each doing more of the work for the store.
// ---------------------------------------------------------------------------

export type CubeProductId = 'course' | 'kit' | 'strategy-session' | 'half-day' | 'full-day' | 'multi-day';
export type CubeTier = 'Free' | 'Online, do it yourself' | 'In person';

export type CubeProduct = {
  id: CubeProductId;
  /** Step on the ladder, 1 to 6. */
  step: number;
  name: string;
  tier: CubeTier;
  /** What the ladder prints for the tier, when it says more than the tier's own name. */
  tierLabel?: string;
  /** Draft price in whole dollars. 0 means free. */
  price: number;
  /** Launch price in whole dollars, when there is one. */
  launchPrice?: number;
  /**
   * True while the product is not for sale yet. On the Kit, turning it off is one step of
   * several: see "Later: the Kit launch email" in docs/newsletter/cube-for-stores-emails.md.
   */
  comingSoon?: boolean;
  length: string;
  group: string;
  /** One line for the ladder. */
  line: string;
  /** What is always included. */
  includes: string;
};

export const CUBE_PRODUCTS: CubeProduct[] = [
  {
    id: 'course',
    step: 1,
    name: 'Free Course',
    tier: 'Free',
    price: 0,
    length: 'Self-paced, 6 lessons',
    group: 'Anyone at your store',
    line: 'Six short lessons and the free calculator.',
    includes: 'One lesson per module, each about a five-minute read.',
  },
  {
    id: 'kit',
    step: 2,
    name: 'DIY Kit',
    tier: 'Online, do it yourself',
    price: 149,
    comingSoon: true,
    length: 'Self-run, about 4 weeks',
    group: 'Your store’s team',
    line: 'A four-week build your team runs on its own.',
    includes: 'Facilitator guide, worksheets, templates, short videos and printables.',
  },
  {
    id: 'strategy-session',
    step: 3,
    name: 'Strategy Session',
    tier: 'In person',
    tierLabel: 'In person or on video',
    price: 300,
    length: '90 minutes',
    group: 'Up to 4 decision-makers',
    line: 'An audit of your space, staff and players, and a one-page Cube night plan.',
    includes: 'One module, a diagnosis and a one-page plan. In your store or on video.',
  },
  {
    id: 'half-day',
    step: 4,
    name: 'Half-Day Strategy Lab',
    tier: 'In person',
    price: 750,
    length: '3.5 hours',
    group: 'Up to 8 staff',
    line: 'Your team picks a Cube direction, sets a card budget and practices the night.',
    includes: 'Three modules: the business case, choosing your Cube, and running the night. Your team builds its own plan in the room.',
  },
  {
    id: 'full-day',
    step: 5,
    name: 'Full-Day Program',
    tier: 'In person',
    price: 1500,
    length: '6 hours',
    group: 'Up to 12 staff',
    line: 'All six modules, a Cube list and a trained host.',
    includes: 'All six modules, a written summary and a 30-minute follow-up call.',
  },
  {
    id: 'multi-day',
    step: 6,
    name: 'Multi-Day Program',
    tier: 'In person',
    price: 3500,
    // The hosted nights are on top of the visits: see the note on CUBE_VISITS.
    length: '3 to 4 visits over 6 to 8 weeks, plus hosted nights',
    group: 'Your whole team',
    line: 'We build the Cube with you and host the launch nights.',
    includes: 'The full program, a hands-on build, your first live nights and a 90-day check-in.',
  },
];

/** The DIY Kit's own name. */
export const CUBE_KIT_NAME = 'Cube Night in a Box';

export function cubeProduct(id: CubeProductId): CubeProduct {
  const product = CUBE_PRODUCTS.find((p) => p.id === id);
  if (!product) throw new Error(`cube-as-a-service: no product "${id}"`);
  return product;
}

/** The five products with a price, in ladder order. */
export function cubePaidProducts(): CubeProduct[] {
  return CUBE_PRODUCTS.filter((p) => p.price > 0);
}

/** 1500 becomes "$1,500". */
export function usd(dollars: number): string {
  return `$${Math.round(dollars).toLocaleString('en-US')}`;
}

/** "Free" or "$1,500". */
export function cubePriceLabel(product: CubeProduct): string {
  return product.price === 0 ? 'Free' : usd(product.price);
}

// ---------------------------------------------------------------------------
// The six modules. Every product is built from them; the free course has one
// lesson per module (src/content/store-course/<lesson>.md).
// ---------------------------------------------------------------------------

export type CubeModule = {
  number: number;
  name: string;
  /** What the free lesson covers, shown on the course home. The how stays in the paid steps. */
  line: string;
  /** The free lesson's slug. */
  lesson: string;
};

export const CUBE_MODULES: CubeModule[] = [
  {
    number: 1,
    name: 'The Cube business case',
    line: 'Entry fees, prizing, staffing and what a Cube night is worth to your store.',
    lesson: 'what-a-cube-night-is-worth',
  },
  {
    number: 2,
    name: 'Choose or design your Cube',
    line: 'Who it is for, size, proxy policy, power level, theme and card budget.',
    lesson: 'choosing-a-cube-for-your-store',
  },
  {
    number: 3,
    name: 'Build and care for it',
    line: 'Sourcing from store singles, sleeving, storage, check-in and a CubeCobra listing.',
    lesson: 'building-and-caring-for-a-store-cube',
  },
  {
    number: 4,
    name: 'Run the night',
    line: 'Format, timing, pick timer, pairings and the host’s job.',
    lesson: 'how-to-run-a-cube-night',
  },
  {
    number: 5,
    name: 'Grow the table',
    line: 'Personal invites, name tags, player bios, Discord and turning regulars into hosts.',
    lesson: 'growing-your-cube-night',
  },
  {
    number: 6,
    name: 'Measure and scale',
    line: 'Show rate, return rate, second pods and a quarterly flagship event.',
    lesson: 'measuring-and-scaling-cube-night',
  },
];

export function cubeLessonUrl(lesson: string): string {
  return `${CUBE_COURSE_URL}${lesson}/`;
}

const WORDS_PER_MINUTE = 230;

/** Words in a lesson's Markdown body, counted the way the Academy lessons count them. */
export function cubeLessonWords(body: string): number {
  return body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*_>`\[\]()!-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
}

/** Reading time in minutes. Every lesson should come out at about five. */
export function cubeLessonMinutes(body: string): number {
  return Math.max(1, Math.round(cubeLessonWords(body) / WORDS_PER_MINUTE));
}

export function cubeModule(number: number): CubeModule {
  const found = CUBE_MODULES.find((m) => m.number === number);
  if (!found) throw new Error(`cube-as-a-service: no module ${number}`);
  return found;
}

// ---------------------------------------------------------------------------
// The free course, "Cube Night for Game Stores": one lesson per module, at
// /cube-as-a-service/course/. The lessons teach the why and the what. The how
// is what the DIY Kit and the in-person formats sell.
// ---------------------------------------------------------------------------

export const CUBE_COURSE = {
  title: 'Cube Night for Game Stores',
  promise:
    'A Cube night is a draft night your store owns: one box of cards, drafted again every week, with no booster packs opened. These six short lessons cover starting one, from the first entry fee to the second pod.',
  /** The page's search description, 150 to 160 characters. */
  description:
    'A free six-lesson course for game stores: what a weekly Magic: The Gathering Cube night is worth, which Cube to run, and how to host, grow and measure it.',
  audience: [
    'You own or run events at a game store that sells Magic and has tables.',
    'Your weeknights have open tables, or you tried a Cube night once and it faded.',
    'Nobody on staff has built a Cube, and you do not want the night to hang on one volunteer.',
  ],
  /** What a reader can do after the six lessons. */
  outcomes: [
    'Put a monthly number on a Cube night with the free calculator.',
    'Choose the kind of Cube that fits your players and your singles case.',
    'Keep a store Cube complete: one sleeve, one home, one count.',
    'Describe a night that starts and ends on time, whoever hosts it.',
    'Invite your first table one person at a time, and know what to count before you add a second pod.',
  ],
  /** What the course is, as plain facts. */
  facts: [
    { term: 'Lessons', detail: 'Six, one for each module' },
    { term: 'Time', detail: 'About five minutes each' },
    { term: 'Cost', detail: 'Free. Read every lesson here without an email address.' },
    { term: 'You need', detail: 'A store with tables. No Cube yet.' },
  ],
};

/** The two calls to action that close every lesson (Levi's brief, 2026-12-11). */
export const CUBE_LESSON_ACTIONS = {
  kit: { label: 'Do it yourself with the Kit', href: CUBE_KIT_URL },
  book: { label: 'Have us build it with you', href: CUBE_BOOK_URL },
};

// ---------------------------------------------------------------------------
// The four in-person formats: what each covers and what the store leaves with.
// ---------------------------------------------------------------------------

export type CubeFormatId = 'strategy-session' | 'half-day' | 'full-day' | 'multi-day';

export type CubeFormat = {
  id: CubeFormatId;
  /** Module numbers covered. */
  modules: number[];
  /** The modules in words. */
  covers: string;
  leavesWith: string[];
  deliveredBy: string;
};

export const CUBE_FORMATS: CubeFormat[] = [
  {
    id: 'strategy-session',
    modules: [1],
    covers: 'Module 1, the business case, plus a quick audit of your space, staff and players.',
    leavesWith: ['A one-page Cube night plan: your night, format, entry fee, Cube type and first date'],
    deliveredBy: 'One Ludarium strategist, in your store or on video',
  },
  {
    id: 'half-day',
    modules: [1, 2, 4],
    covers: 'Modules 1, 2 and 4.',
    leavesWith: ['A chosen Cube design direction', 'A card budget', 'A run of show your staff has practiced'],
    deliveredBy: 'A strategist and a Cube designer',
  },
  {
    id: 'full-day',
    modules: [1, 2, 3, 4, 5, 6],
    covers: 'All six modules.',
    leavesWith: [
      'A finished Cube list on CubeCobra',
      'A trained host',
      'A 90-day event calendar and a launch plan',
      'A demo pod with your staff the same day',
    ],
    deliveredBy: 'A strategist and a Cube designer',
  },
  {
    id: 'multi-day',
    modules: [1, 2, 3, 4, 5, 6],
    covers: 'All six modules, built hands-on.',
    leavesWith: [
      'Your Cube built and sleeved from store singles',
      'A trained host bench of two or three',
      // Help filling the first nights only holds where Cube Commonwealth has players, so it
      // is said on its own, for Indianapolis.
      'Your first three nights hosted by us',
      'Near Indianapolis, Cube Commonwealth players to help fill those nights',
      'A 90-day check-in',
    ],
    deliveredBy: 'A strategist, a Cube designer and a Ludarium session host',
  },
];

export function cubeFormat(id: CubeFormatId): CubeFormat {
  const format = CUBE_FORMATS.find((f) => f.id === id);
  if (!format) throw new Error(`cube-as-a-service: no format "${id}"`);
  return format;
}

/**
 * The Multi-Day Program, visit by visit.
 *
 * LEVI, PLEASE CHECK the number of dates. A Ludarium session host runs nights one to three
 * while the store's host shadows, then the store's host runs the next night while we watch.
 * With the two working visits, that is six dates in the store, so the Multi-Day `length`
 * above says "plus hosted nights" after the visits. If you meant something else, change the
 * lines below and the Multi-Day `length` and `leavesWith` above; every page follows.
 */
export const CUBE_VISITS = [
  { name: 'Design', line: 'Modules 1 and 2. We agree on the Cube, pull singles and list the gaps.' },
  { name: 'Build and train', line: 'Modules 3 and 4. We sleeve the Cube, run a staff pod and rehearse the host script.' },
  {
    name: 'Launch night',
    line: 'Module 5. A Ludarium session host runs your first public night while your host shadows, then comes back to host nights two and three.',
  },
  { name: 'Handoff', line: 'Module 6, after night three. Your host runs the night while we watch, then we review the numbers.' },
];

// ---------------------------------------------------------------------------
// The DIY Kit's four-week path. Levi chose a founding edition, built now, with free
// updates once the pilot stores run (2026-12-14). Until it is on sale the page shows it
// as coming soon with a waitlist.
// ---------------------------------------------------------------------------

export const CUBE_KIT_WEEKS = [
  {
    week: 1,
    modules: 'Modules 1 and 2',
    does: 'Pick a night, an entry fee and a Cube style.',
    materials: 'Business-case calculator, Cube style picker, three starter Cube lists by budget',
  },
  {
    week: 2,
    modules: 'Module 3',
    does: 'Pull singles, fill the gaps, sleeve and list the Cube.',
    materials: 'Pull sheets, proxy policy template, storage and check-in checklist, CubeCobra setup guide',
  },
  {
    week: 3,
    modules: 'Modules 4 and 5',
    does: 'Train a host and invite your first players.',
    materials: 'Host script, run of show, invite and reminder templates, name tag and table tent printables',
  },
  {
    week: 4,
    modules: 'Module 6',
    does: 'Run launch night and review the numbers.',
    materials: 'Launch checklist, results sheet, 90-day calendar template, metrics tracker',
  },
];

export const CUBE_KIT_INCLUDED = [
  'A short video for each module, 5 to 10 minutes',
  'Printable materials you can brand for your store, in color and ink-saver versions',
  'A license for one store location',
];

// ---------------------------------------------------------------------------
// Rules that sit beside the prices.
// ---------------------------------------------------------------------------

/** Shown wherever a price appears (Levi's rule). */
export const CUBE_CARDS_LINE =
  'Cards are not included in any price. Your store builds the Cube from its own singles and buys any missing cards itself.';

/**
 * The notice every Cube as a Service page carries. This is a paid service, so it uses the
 * independent-product wording (as the Passport book page does), not the Fan Content notice
 * the free Academy courses carry.
 */
export function cubeNotice(what: 'service' | 'course' | 'calculator'): string {
  const name = { service: 'Cube as a Service', course: CUBE_COURSE.title, calculator: 'The Cube Night Profit Calculator' }[what];
  const thing = { service: 'service', course: 'course', calculator: 'calculator' }[what];
  return `${name} is an independent, unofficial ${thing} from The Ludarium. Magic: The Gathering is a trademark of Wizards of the Coast LLC. This ${thing} is not produced by, endorsed by, supported by, or affiliated with Wizards of the Coast.`;
}

/** How far we travel before travel is billed. */
export const CUBE_TRAVEL_MILES = 60;
export const CUBE_TRAVEL_LINE = `Travel beyond ${CUBE_TRAVEL_MILES} miles of Indianapolis is billed at cost.`;

/** Days a Kit buyer has to put the Kit price toward an in-person format. */
export const CUBE_KIT_CREDIT_DAYS = 90;

/**
 * The plan's rule for every line: an in-person buyer gets the Kit free, so the team keeps the
 * materials. The Kit is not written yet, so until `comingSoon` is off this promises it for later.
 */
export const CUBE_KIT_FREE_LINE = `Book any in-person format and you also get the DIY Kit free${
  cubeProduct('kit').comingSoon ? ' when it is ready' : ''
}, so your team keeps the materials.`;

/**
 * The pilot offer: the first Indianapolis stores get the Multi-Day Program at a lower price.
 * Set `open` to false when the third store signs: the pilot card leaves the service page and
 * "Indianapolis pilot offer" leaves the booking form. By hand, the same day: delete the pilot
 * paragraph from email 5, in Kit and in docs/newsletter/cube-for-stores-emails.md, and take
 * "Indianapolis pilot offer" out of the page's row in CLAUDE.md.
 */
export const CUBE_PILOT = {
  open: true,
  stores: 3,
  area: 'Indianapolis-area',
  product: 'multi-day' as CubeProductId,
  /** Share of the regular price a pilot store pays. 0.5 is half price. */
  priceShare: 0.5,
  inReturn: ['A case study about your store', 'Photos', 'A referral call with future buyers'],
};

/** The booking form's answer for a store that has not picked a format. */
export const CUBE_UNDECIDED_CHOICE = 'Not sure yet';

export function cubePilotPrice(): number {
  return Math.round(cubeProduct(CUBE_PILOT.product).price * CUBE_PILOT.priceShare);
}

// ---------------------------------------------------------------------------
// The proof: Cube Commonwealth, The Ludarium's own Cube community.
// ---------------------------------------------------------------------------

export const CUBE_PROOF = {
  /** How long weekly in-person drafts have run (Levi's plan, 2026-12-11). */
  years: 'about three years',
  /** Players at a typical weekly draft, as the /cube-commonwealth/ page says (Levi chose these on 2026-12-11). */
  weeklyPlayers: '8 to 12',
  weeklyMax: 16,
  discordMembers: 'About 300',
};

// ---------------------------------------------------------------------------
// The Cube Night Profit Calculator: starting values and limits. With these
// defaults a night brings in $160 in entry fees, about $690 a month.
// ---------------------------------------------------------------------------

export const CUBE_CALC_DEFAULTS = {
  nightsPerWeek: 1,
  podsPerNight: 2,
  playersPerPod: 8,
  entryFee: 10,
  /** Share of entry fees paid back as prizes, 0 to 100 (Levi chose 0 as the start, 2026-12-11). */
  prizePayoutPercent: 0,
  /** Extra spend per player per night on snacks or singles. Sales, not profit. */
  addOnSpend: 0,
};

export const CUBE_CALC_LIMITS = {
  nightsPerWeek: { min: 1, max: 7, step: 1 },
  podsPerNight: { min: 1, max: 6, step: 1 },
  playersPerPod: { min: 4, max: 12, step: 1 },
  entryFee: { min: 0, max: 50, step: 1 },
  prizePayoutPercent: { min: 0, max: 100, step: 5 },
  addOnSpend: { min: 0, max: 30, step: 1 },
};

/**
 * Where the sample night in the service page's hero stops, so the first number a store
 * owner sees stays believable: two pods of eight is the fullest table Cube Commonwealth
 * seats (CUBE_PROOF.weeklyMax), and $15 was the highest fee in the store listings read
 * on 2026-12-11. The full calculator keeps the wider limits above.
 */
export const CUBE_SAMPLE_MAX = {
  playersPerPod: 8,
  entryFee: 15,
};
