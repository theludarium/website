// The math behind the Cube Night Profit Calculator (/cube-as-a-service/calculator/).
// Pure functions with no imports, so the page script and the tests share one copy.
// Prices, starting values and limits come from src/lib/cube-as-a-service.ts.
//
// How the numbers work:
//   entry fees a night = pods x players per pod x entry fee
//   kept after prizes  = entry fees x (1 - prize payout), to the whole dollar
//   a month            = a week x 52 / 12
//   payback            = price / what the store keeps from entry fees in a week
// Kept after prizes is rounded to the dollar once, per night, the way the printable sheet
// writes it. Every line after it is then exact, so a store can check the sheet by hand.
// Add-on spend (snacks, singles) is shown as sales on its own line. It is never
// counted toward payback, because sales are not profit.

export type CubeNightInputs = {
  nightsPerWeek: number;
  podsPerNight: number;
  playersPerPod: number;
  /** Entry fee per player, in dollars. */
  entryFee: number;
  /** Share of entry fees paid back as prizes, 0 to 100. */
  prizePayoutPercent: number;
  /** Extra spend per player per night, in dollars. */
  addOnSpend: number;
};

export type CubeNightNumbers = {
  playersPerNight: number;
  entryPerNight: number;
  prizesPerNight: number;
  /** Entry fees kept after prizes, for one night. */
  keptPerNight: number;
  entryPerWeek: number;
  keptPerWeek: number;
  entryPerMonth: number;
  keptPerMonth: number;
  /** Prizes a month in whole dollars: the shown entry fees less the shown amount kept, so the three lines add up. */
  prizesPerMonth: number;
  addOnSalesPerMonth: number;
};

export type Limit = { min: number; max: number; step: number };
export type CubeNightLimits = Record<keyof CubeNightInputs, Limit>;

export const WEEKS_PER_MONTH = 52 / 12;

/** Puts one typed value inside its limit, snapped to the step. Anything that is not a number becomes the fallback. */
export function clampToLimit(value: unknown, limit: Limit, fallback: number): number {
  const number = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  if (!Number.isFinite(number)) return fallback;
  const snapped = Math.round(number / limit.step) * limit.step;
  return Math.min(limit.max, Math.max(limit.min, snapped));
}

/** Cleans a whole set of inputs. Missing or bad values fall back to the defaults. */
export function clampInputs(
  raw: Partial<Record<keyof CubeNightInputs, unknown>>,
  limits: CubeNightLimits,
  defaults: CubeNightInputs,
): CubeNightInputs {
  const keys = Object.keys(defaults) as (keyof CubeNightInputs)[];
  const clean = {} as CubeNightInputs;
  for (const key of keys) clean[key] = clampToLimit(raw[key], limits[key], defaults[key]);
  return clean;
}

export function cubeNightNumbers(inputs: CubeNightInputs): CubeNightNumbers {
  const playersPerNight = inputs.podsPerNight * inputs.playersPerPod;
  const entryPerNight = playersPerNight * inputs.entryFee;
  // Whole dollars (half a dollar rounds up): $176 with 15% paid back keeps $150, not $149.60.
  const keptPerNight = Math.round((entryPerNight * (100 - inputs.prizePayoutPercent)) / 100);
  const prizesPerNight = entryPerNight - keptPerNight;
  const entryPerWeek = entryPerNight * inputs.nightsPerWeek;
  const keptPerWeek = keptPerNight * inputs.nightsPerWeek;
  const entryPerMonth = entryPerWeek * WEEKS_PER_MONTH;
  const keptPerMonth = keptPerWeek * WEEKS_PER_MONTH;
  const addOnSalesPerWeek = playersPerNight * inputs.addOnSpend * inputs.nightsPerWeek;
  return {
    playersPerNight,
    entryPerNight,
    prizesPerNight,
    keptPerNight,
    entryPerWeek,
    keptPerWeek,
    entryPerMonth,
    keptPerMonth,
    prizesPerMonth: Math.round(entryPerMonth) - Math.round(keptPerMonth),
    addOnSalesPerMonth: addOnSalesPerWeek * WEEKS_PER_MONTH,
  };
}

export type Payback = {
  /** Whole weeks of Cube nights needed, or null when entry fees leave nothing to pay it back with. */
  weeks: number | null;
  /** "About 2 weeks", "About 5 months", or a plain line when it never pays back. */
  label: string;
};

/** What a payback says when the store keeps nothing from entry fees: a free night, or all of it paid back as prizes. */
export const NO_PAYBACK = 'Not from entry fees';

/** How long entry fees kept after prizes take to cover a price. */
export function payback(price: number, keptPerWeek: number): Payback {
  if (price <= 0) return { weeks: 0, label: 'Free' };
  if (!(keptPerWeek > 0)) return { weeks: null, label: NO_PAYBACK };
  const exactWeeks = price / keptPerWeek;
  const weeks = Math.ceil(exactWeeks - 1e-9);
  if (weeks <= 8) return { weeks, label: `About ${weeks} ${weeks === 1 ? 'week' : 'weeks'}` };
  const months = Math.round(exactWeeks / WEEKS_PER_MONTH);
  if (months > 24) return { weeks, label: 'More than 2 years' };
  return { weeks, label: `About ${months} months` };
}

/** Payback in whole weeks, for the printable worksheet, where the store does the division by hand: "10 weeks". */
export function paybackWeeksLabel(price: number, keptPerWeek: number): string {
  const { weeks } = payback(price, keptPerWeek);
  if (weeks === null) return NO_PAYBACK;
  return `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
}

/** Rounds to whole dollars for display: 693.33 becomes "$693". */
export function dollars(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

/** Rounds a monthly figure to the nearest ten for "about" claims: 693.33 becomes "$690". */
export function aboutDollars(amount: number): string {
  return `$${(Math.round(amount / 10) * 10).toLocaleString('en-US')}`;
}

// ---------------------------------------------------------------------------
// Sharing a set of numbers: the calculator keeps them in the page address, so a
// store owner can bookmark them or send them to a partner. Only the six numbers
// ever go in the address, never anything about the person.
// ---------------------------------------------------------------------------

/** Short names for the six inputs in a page address. */
export const QUERY_KEYS: Record<keyof CubeNightInputs, string> = {
  nightsPerWeek: 'nights',
  podsPerNight: 'pods',
  playersPerPod: 'players',
  entryFee: 'fee',
  prizePayoutPercent: 'prizes',
  addOnSpend: 'addon',
};

/** Reads numbers from a page address ("?pods=3&fee=12"). Anything missing or odd falls back to the defaults. */
export function inputsFromQuery(search: string, limits: CubeNightLimits, defaults: CubeNightInputs): CubeNightInputs {
  const params = new URLSearchParams(search);
  const raw: Partial<Record<keyof CubeNightInputs, unknown>> = {};
  for (const key of Object.keys(QUERY_KEYS) as (keyof CubeNightInputs)[]) {
    const value = params.get(QUERY_KEYS[key]);
    if (value !== null) raw[key] = value;
  }
  return clampInputs(raw, limits, defaults);
}

/** Writes numbers as a page address query, leaving out any that match the defaults. Empty when nothing changed. */
export function queryFromInputs(inputs: CubeNightInputs, defaults: CubeNightInputs): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(QUERY_KEYS) as (keyof CubeNightInputs)[]) {
    if (inputs[key] !== defaults[key]) params.set(QUERY_KEYS[key], String(inputs[key]));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** True when a page address carries at least one of the six numbers. An email's tracking tags alone do not count. */
export function hasCalculatorNumbers(search: string): boolean {
  const params = new URLSearchParams(search);
  return Object.values(QUERY_KEYS).some((name) => params.has(name));
}

/**
 * A page's own address query with the six numbers brought up to date and everything else in it
 * (an email's tracking tags, say) left as it was. Empty when nothing is left.
 */
export function addressQuery(search: string, inputs: CubeNightInputs, defaults: CubeNightInputs): string {
  const params = new URLSearchParams(search);
  for (const key of Object.keys(QUERY_KEYS) as (keyof CubeNightInputs)[]) {
    if (inputs[key] !== defaults[key]) params.set(QUERY_KEYS[key], String(inputs[key]));
    else params.delete(QUERY_KEYS[key]);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

// ---------------------------------------------------------------------------
// The table drawing: seats spaced evenly around each pod's table.
// ---------------------------------------------------------------------------

/** The angle, in degrees, of one seat around a table with `players` filled seats. Empty seats tuck in at the top. */
export function seatAngle(index: number, players: number): number {
  return index < players ? (360 / players) * index : 360;
}

/** "2 pods of 8, 16 players a night", for screen readers and the line under the tables. */
export function tableSummary(inputs: Pick<CubeNightInputs, 'podsPerNight' | 'playersPerPod'>): string {
  const total = inputs.podsPerNight * inputs.playersPerPod;
  const pods = inputs.podsPerNight === 1 ? '1 pod' : `${inputs.podsPerNight} pods`;
  return `${pods} of ${inputs.playersPerPod}, ${total} players a night`;
}

/** The whole night in one line, for sentences that say which numbers a result uses: "2 pods of 8 at $10, one night a week, no prizes paid back". */
export function nightSummary(inputs: CubeNightInputs): string {
  const pods = inputs.podsPerNight === 1 ? '1 pod' : `${inputs.podsPerNight} pods`;
  const fee = inputs.entryFee === 0 ? 'with free entry' : `at $${inputs.entryFee}`;
  const nights = inputs.nightsPerWeek === 1 ? 'one night a week' : `${inputs.nightsPerWeek} nights a week`;
  const prizes = inputs.prizePayoutPercent === 0 ? 'no prizes paid back' : `${inputs.prizePayoutPercent}% paid back as prizes`;
  return `${pods} of ${inputs.playersPerPod} ${fee}, ${nights}, ${prizes}`;
}

/**
 * The result in one sentence, said to screen readers once the sliders rest (never on every
 * step of a drag): "16 players at $10: $160 a night in entry fees, about $690 a month. No
 * prizes paid back."
 */
export function spokenSummary(inputs: CubeNightInputs): string {
  const numbers = cubeNightNumbers(inputs);
  const players = numbers.playersPerNight === 1 ? '1 player' : `${numbers.playersPerNight} players`;
  const fee = inputs.entryFee === 0 ? 'with free entry' : `at $${inputs.entryFee}`;
  const nights = inputs.nightsPerWeek === 1 ? '' : `, ${inputs.nightsPerWeek} nights a week`;
  const kept =
    inputs.prizePayoutPercent === 0
      ? 'No prizes paid back.'
      : `After prizes you keep about ${aboutDollars(numbers.keptPerMonth)} a month.`;
  return `${players} ${fee}${nights}: ${dollars(numbers.entryPerNight)} a night in entry fees, about ${aboutDollars(numbers.entryPerMonth)} a month. ${kept}`;
}

/** How one input reads beside its slider and to a screen reader: "2 pods", "$10", "25%". */
export function inputLabel(key: keyof CubeNightInputs, value: number): string {
  switch (key) {
    case 'nightsPerWeek':
      return value === 1 ? '1 night' : `${value} nights`;
    case 'podsPerNight':
      return value === 1 ? '1 pod' : `${value} pods`;
    case 'playersPerPod':
      return `${value} players`;
    case 'entryFee':
      return value === 0 ? 'Free' : `$${value}`;
    case 'prizePayoutPercent':
      return `${value}%`;
    case 'addOnSpend':
      return `$${value}`;
  }
}

// ---------------------------------------------------------------------------
// The one-page printable sheet (/cube-as-a-service/calculator/sheet/): the same
// math written out as a worksheet, so a store can fill it in with a pen.
// ---------------------------------------------------------------------------

export type WorksheetRow = {
  /** The line's letter on the sheet. */
  letter: string;
  label: string;
  /** How to work the line out by hand. */
  how: string;
  value: string;
};

/** The line a price is divided by to find its payback: what the store keeps in a week. */
export const WORKSHEET_WEEK_LINE = 'J';

/** The worksheet lines for one set of numbers, in the order the math runs. */
export function worksheetRows(inputs: CubeNightInputs): WorksheetRow[] {
  const n = cubeNightNumbers(inputs);
  return [
    { letter: 'A', label: 'Cube nights a week', how: 'You choose', value: String(inputs.nightsPerWeek) },
    { letter: 'B', label: 'Pods a night', how: 'You choose', value: String(inputs.podsPerNight) },
    { letter: 'C', label: 'Players per pod', how: 'You choose', value: String(inputs.playersPerPod) },
    { letter: 'D', label: 'Entry fee per player', how: 'You choose', value: `$${inputs.entryFee}` },
    { letter: 'E', label: 'Share paid back as prizes', how: 'You choose', value: `${inputs.prizePayoutPercent}%` },
    { letter: 'F', label: 'Players a night', how: 'B × C', value: String(n.playersPerNight) },
    { letter: 'G', label: 'Entry fees a night', how: 'F × D', value: dollars(n.entryPerNight) },
    { letter: 'H', label: 'Entry fees a month', how: 'G × A × 52 ÷ 12', value: dollars(n.entryPerMonth) },
    { letter: 'I', label: 'Kept after prizes, a night', how: 'G, less E, to the nearest dollar', value: dollars(n.keptPerNight) },
    { letter: WORKSHEET_WEEK_LINE, label: 'Kept in a week', how: 'Line I × A', value: dollars(n.keptPerWeek) },
    { letter: 'K', label: 'Kept in a month', how: `${WORKSHEET_WEEK_LINE} × 52 ÷ 12`, value: dollars(n.keptPerMonth) },
  ];
}

/** The two side lines for snack and singles sales. Sales, not profit, so they stay off the main sheet. */
export function worksheetSalesRows(inputs: CubeNightInputs): WorksheetRow[] {
  const n = cubeNightNumbers(inputs);
  return [
    { letter: 'L', label: 'Extra spend per player, a night', how: 'Optional. Snacks, drinks, sleeves, singles', value: `$${inputs.addOnSpend}` },
    { letter: 'M', label: 'Extra sales a month', how: 'F × L × A × 52 ÷ 12', value: dollars(n.addOnSalesPerMonth) },
  ];
}
