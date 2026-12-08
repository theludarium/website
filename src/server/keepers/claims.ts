// The Keepers claim form: parsing, claim codes, and the notice to Levi.
// Used by functions/api/keepers/claim.ts and code.ts. Pure, so tests can reach it.
// The card and copy lists come in as a Registry (see registry.ts) instead of JSON
// imports here: Cloudflare's Functions bundler cannot read `with { type: 'json' }`,
// and Node cannot import JSON without it.

export const LIMITS = {
  cert: 40,
  where: 200,
  story: 1500,
  displayName: 60,
  place: 80,
  email: 200,
  price: 10_000_000,
};
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const CODE_DAYS = 14;
export const GRADERS = ['PSA', 'BGS', 'CGC', 'SGC', 'Other'] as const;
export const HOW = ['pulled', 'bought', 'traded', 'gift', 'other'] as const;
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY'] as const;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// No 0/O or 1/I/L, so a handwritten code reads back cleanly.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_PATTERN = /^KP-[A-HJKMNP-Z2-9]{5}$/;

export type CardRef = { id: string; name: string; setName: string; run: number; collectorNumber: string };
type CopyRef = { card: string; serial: number; keeper: string | null };

/** The cards a claim can name and the copies already on the site. */
export type Registry = { cards: Map<string, CardRef>; copies: CopyRef[] };

export const makeRegistry = (cardData: { cards: CardRef[] }, copyData: { copies: unknown[] }): Registry => ({
  cards: new Map(cardData.cards.map((c) => [c.id, c])),
  copies: copyData.copies as CopyRef[],
});

export type Photo = { filename: string; contentType: string; bytes: Uint8Array };

export type Claim = {
  card: CardRef;
  serial: number;
  proof: 'graded' | 'claim-photo';
  code: string | null;
  grader: string | null;
  cert: string | null;
  how: (typeof HOW)[number];
  acquiredWhen: string | null;
  acquiredWhere: string | null;
  price: number | null;
  priceCurrency: string | null;
  pricePublic: boolean;
  story: string | null;
  displayName: string;
  placeMode: 'city' | 'region' | 'none';
  place: string | null;
  email: string;
  interview: 'yes' | 'maybe' | 'no';
  updates: boolean;
  photo: Photo | null;
};

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
const orNull = (value: string) => (value ? value : null);

export function newCode(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const bytes = random(5);
  return `KP-${[...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')}`;
}

/** Normalizes what a person typed or what the page filled in: "kp 7hqx2" becomes "KP-7HQX2". */
export function cleanCode(raw: string): string {
  const letters = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^KP/, '');
  return `KP-${letters}`;
}

interface Upload {
  name: string;
  size: number;
  type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}
const isUpload = (v: unknown): v is Upload => typeof v === 'object' && v !== null && typeof (v as Upload).arrayBuffer === 'function';

const PHOTO_TYPES: Record<string, { contentType: string; check: (b: Uint8Array) => boolean }> = {
  jpg: { contentType: 'image/jpeg', check: (b) => b[0] === 0xff && b[1] === 0xd8 },
  png: { contentType: 'image/png', check: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  webp: { contentType: 'image/webp', check: (b) => b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 },
  heic: { contentType: 'image/heic', check: (b) => String.fromCharCode(...b.subarray(4, 8)) === 'ftyp' },
};

export async function readPhoto(form: FormData): Promise<Photo | null | { error: string }> {
  const upload = form.get('photo');
  if (!isUpload(upload) || (!upload.name && upload.size === 0)) return null;
  if (upload.size === 0) return { error: 'photo_type' };
  if (upload.size > PHOTO_MAX_BYTES) return { error: 'photo_size' };
  const bytes = new Uint8Array(await upload.arrayBuffer());
  const kind = Object.entries(PHOTO_TYPES).find(([, t]) => t.check(bytes));
  if (!kind) return { error: 'photo_type' };
  const [ext, t] = kind;
  return { filename: `claim.${ext}`, contentType: t.contentType, bytes };
}

/** Returns the cleaned claim, or the name of the first problem. Does not check the code against the database. */
export async function parseClaim(form: FormData, registry: Registry): Promise<Claim | { error: string }> {
  const card = registry.cards.get(field(form, 'card'));
  if (!card) return { error: 'card' };
  const serial = Number(field(form, 'serial'));
  if (!Number.isInteger(serial) || serial < 1 || serial > card.run) return { error: 'serial' };

  const proof = field(form, 'proof');
  if (proof !== 'graded' && proof !== 'claim-photo') return { error: 'proof' };
  let grader: string | null = null;
  let cert: string | null = null;
  let code: string | null = null;
  if (proof === 'graded') {
    grader = field(form, 'grader');
    cert = oneLine(field(form, 'cert'));
    if (!GRADERS.includes(grader as (typeof GRADERS)[number]) || !cert) return { error: 'cert' };
    if (cert.length > LIMITS.cert) return { error: 'long' };
  } else {
    code = cleanCode(field(form, 'code'));
    if (!CODE_PATTERN.test(code)) return { error: 'code' };
  }

  const how = field(form, 'how') as Claim['how'];
  if (!HOW.includes(how)) return { error: 'how' };
  const acquiredWhen = orNull(field(form, 'when'));
  if (acquiredWhen && !/^\d{4}(-\d{2})?$/.test(acquiredWhen)) return { error: 'when' };
  const acquiredWhere = orNull(oneLine(field(form, 'where')));
  const priceRaw = field(form, 'price').replace(/[$,\s]/g, '');
  const price = priceRaw ? Number(priceRaw) : null;
  if (price !== null && (!Number.isFinite(price) || price < 0 || price > LIMITS.price)) return { error: 'price' };
  const currency = field(form, 'currency') || 'USD';
  if (!CURRENCIES.includes(currency as (typeof CURRENCIES)[number])) return { error: 'price' };
  const story = orNull(field(form, 'story'));

  const displayName = oneLine(field(form, 'display_name'));
  const placeMode = (field(form, 'place_mode') || 'none') as Claim['placeMode'];
  if (!['city', 'region', 'none'].includes(placeMode)) return { error: 'place' };
  const place = placeMode === 'none' ? null : orNull(oneLine(field(form, 'place')));
  if (placeMode !== 'none' && !place) return { error: 'place' };
  const email = oneLine(field(form, 'email'));
  if (!displayName || !email) return { error: 'missing' };
  if (!EMAIL_PATTERN.test(email)) return { error: 'email' };

  const interview = (field(form, 'interview') || 'no') as Claim['interview'];
  if (!['yes', 'maybe', 'no'].includes(interview)) return { error: 'interview' };
  if (field(form, 'consent') !== 'yes') return { error: 'consent' };

  if (
    (acquiredWhere?.length ?? 0) > LIMITS.where ||
    (story?.length ?? 0) > LIMITS.story ||
    displayName.length > LIMITS.displayName ||
    (place?.length ?? 0) > LIMITS.place ||
    email.length > LIMITS.email
  ) {
    return { error: 'long' };
  }

  const photo = await readPhoto(form);
  if (photo && 'error' in photo) return photo;
  if (proof === 'claim-photo' && !photo) return { error: 'photo' };

  return {
    card,
    serial,
    proof,
    code,
    grader,
    cert,
    how,
    acquiredWhen,
    acquiredWhere,
    price,
    priceCurrency: price === null ? null : currency,
    pricePublic: price !== null && field(form, 'price_public') === 'yes',
    story,
    displayName,
    placeMode,
    place,
    email,
    interview,
    updates: field(form, 'updates') === 'yes',
    photo,
  };
}

/** True when this number already has a Keeper on the public site. */
export const alreadyListed = (registry: Registry, cardId: string, serial: number) =>
  registry.copies.some((c) => c.card === cardId && c.serial === serial && Boolean(c.keeper));

const HOW_WORDS: Record<Claim['how'], string> = { pulled: 'Pulled it', bought: 'Bought it', traded: 'Traded for it', gift: 'A gift', other: 'Other' };

export function emailText(c: Claim, info: { id: number | null; earlierClaims: number; listed: boolean; photoStored: boolean }): string {
  const serial = `${c.serial}/${c.card.run}`;
  const flags = [
    info.listed && 'THIS NUMBER ALREADY HAS A KEEPER ON THE SITE. Treat as a dispute.',
    info.earlierClaims > 0 && `${info.earlierClaims} earlier claim(s) on this same number. Marked disputed.`,
  ].filter(Boolean);
  return [
    `New Keepers claim${info.id ? ` #${info.id}` : ''}`,
    ...(flags.length ? ['', ...flags] : []),
    '',
    `Card:      ${c.card.name} (${c.card.setName} #${c.card.collectorNumber})`,
    `Number:    ${serial}`,
    c.proof === 'graded' ? `Proof:     Graded, ${c.grader} cert ${c.cert}` : `Proof:     Claim photo with code ${c.code}`,
    `Photo:     ${c.photo ? `attached${info.photoStored ? ', also saved in KEEPER_PHOTOS' : ''}` : 'none'}`,
    '',
    `How:       ${HOW_WORDS[c.how]}${c.acquiredWhen ? `, ${c.acquiredWhen}` : ''}`,
    `Where:     ${c.acquiredWhere ?? '(not given)'}`,
    `Price:     ${c.price === null ? '(not given)' : `${c.price} ${c.priceCurrency}, ${c.pricePublic ? 'OK to show' : 'keep private'}`}`,
    '',
    `Name:      ${c.displayName}`,
    `Place:     ${c.place ? `${c.place} (${c.placeMode})` : 'do not show'}`,
    `Email:     ${c.email}`,
    `Interview: ${c.interview}`,
    `Updates:   ${c.updates ? 'yes' : 'no'}`,
    '',
    'Their story:',
    c.story ?? '(none)',
    '',
    'To review: docs/keepers/REVIEW.md. Check the code and today-ish date in the photo, the serial stamp, and',
    'run a reverse image search. Graded: look the cert up on the grader site.',
  ].join('\n');
}
