// The interactive parts of /cube-design-studio/: the three sessions, the four things a
// client keeps, the sample Archetype Map, and the math behind the two toys (table size
// and sample packs). Pure data and functions, so tests can run them and the page script
// and the page markup always agree.
//
// Everything a visitor plays with here is a sample, and the page says so. It shows the
// kind of work each session does; it never stands in for a designer's advice.

export const CDS_COLORS = [
  { key: 'W', name: 'White' },
  { key: 'U', name: 'Blue' },
  { key: 'B', name: 'Black' },
  { key: 'R', name: 'Red' },
  { key: 'G', name: 'Green' },
] as const;

export type ColorKey = (typeof CDS_COLORS)[number]['key'];

export const colorName = (key: ColorKey) => CDS_COLORS.find((c) => c.key === key)!.name;

// ── The three sessions ────────────────────────────────────────────────────────────────

export type CdsSession = {
  key: 'session-1' | 'session-2' | 'session-3';
  number: 1 | 2 | 3;
  title: string;
  /** What happens in the session. */
  text: string;
  /** What the client keeps afterwards. */
  gets: string[];
  /** Heading and one line for the thing to try on the page. */
  tryTitle: string;
  tryText: string;
};

export const CDS_SESSIONS: CdsSession[] = [
  {
    key: 'session-1',
    number: 1,
    title: 'Vision and Identity',
    text: 'Define who drafts your Cube and what a draft should feel like.',
    gets: ['Cube Design Brief'],
    tryTitle: 'Start with your table',
    tryText: 'How many people draft your Cube? The answer shapes how big it should be.',
  },
  {
    key: 'session-2',
    number: 2,
    title: 'Architecture',
    text: 'Map an archetype for every color pair and set your slot framework.',
    gets: ['Archetype Map'],
    tryTitle: 'Pick two colors',
    tryText: 'Every color pair gets a deck worth drafting. Here is a sample map.',
  },
  {
    key: 'session-3',
    number: 3,
    title: 'Card-Level Review',
    text: 'Cuts, adds, traps, and live sample packs.',
    gets: ['Revision List', 'Playtest Plan'],
    tryTitle: 'Open a sample pack',
    tryText: 'You and your designer open packs from your list and ask one question: is there a pick here for every drafter?',
  },
];

// ── What a client keeps (the four cards in the hero) ─────────────────────────────────

export type CdsDeliverable = {
  key: 'brief' | 'map' | 'revisions' | 'playtest';
  name: string;
  line: string;
  /** The session it comes from; the card opens that session in the tour. */
  session: CdsSession['key'];
};

export const CDS_DELIVERABLES: CdsDeliverable[] = [
  { key: 'brief', name: 'Cube Design Brief', line: 'Who drafts your Cube, and what a draft should feel like.', session: 'session-1' },
  { key: 'map', name: 'Archetype Map', line: 'An archetype for every color pair.', session: 'session-2' },
  { key: 'revisions', name: 'Revision List', line: 'The cuts, the adds, and the traps.', session: 'session-3' },
  { key: 'playtest', name: 'Playtest Plan', line: 'A plan for getting your Cube to the table.', session: 'session-3' },
];

// ── Session 1 toy: table size and Cube size ───────────────────────────────────────────

export const PACKS_EACH = 3;
export const PACK_SIZE = 15;
export const CUBE_SIZES = [360, 450, 540, 720] as const;
export const DRAFTERS = { min: 2, max: 12, start: 8 };
export const CUBE_SIZE_START = 450;

export type DraftMath = {
  /** Cards the table drafts in one night. */
  drafted: number;
  /** Share of the Cube that shows up, as a whole percent. Over 100 when the Cube is too small. */
  percent: number;
  /** The same share capped at 1, for the meter. */
  fill: number;
  short: boolean;
  /** One plain line on what that share means for the Cube. */
  line: string;
};

export function draftMath(drafters: number, cubeSize: number): DraftMath {
  const drafted = drafters * PACKS_EACH * PACK_SIZE;
  const share = drafted / cubeSize;
  const percent = Math.round(share * 100);
  let line: string;
  if (share > 1) {
    line = `This table drafts ${drafted} cards a night, and the Cube only has ${cubeSize}. Go bigger, or deal smaller packs.`;
  } else if (share === 1) {
    line = 'Every card shows up every night. Each archetype can count on its key cards, and drafts feel familiar.';
  } else if (share >= 0.75) {
    line = 'Most of the Cube shows up each night. Archetypes hold together, and no two drafts match.';
  } else if (share >= 0.4) {
    line = `About ${percent}% of the Cube shows up each night. More variety, so every archetype needs depth.`;
  } else {
    line = `Only ${percent}% of the Cube shows up each night. Lots of variety, and narrow archetypes will miss their key cards.`;
  }
  return { drafted, percent, fill: Math.min(1, share), short: share > 1, line };
}

/** "8 drafters × 3 packs × 15 cards": the left side of the sum. */
export const mathLabel = (drafters: number) => `${drafters} drafters × ${PACKS_EACH} packs × ${PACK_SIZE} cards`;

/** The headline over the meter. */
export const shareLabel = (m: DraftMath) => (m.short ? 'This Cube is too small.' : `${m.percent}% of the Cube, every night.`);

/** Where seat `index` sits around a table of `drafters`, in degrees clockwise from the top. Empty seats tuck in at the top. */
export const seatAngle = (index: number, drafters: number) => (index < drafters ? (360 / drafters) * index : 360);

// ── Session 2 toy: a sample Archetype Map ─────────────────────────────────────────────

export type Archetype = { pair: string; colors: [ColorKey, ColorKey]; name: string; line: string };

/** One archetype for each of the ten color pairs: the five neighbors, then the five across the circle. */
export const CDS_SAMPLE_ARCHETYPES: Archetype[] = [
  { pair: 'WU', colors: ['W', 'U'], name: 'Fliers', line: 'Cheap evasive creatures, backed by tempo plays that keep the path clear.' },
  { pair: 'UB', colors: ['U', 'B'], name: 'Control', line: 'Answer everything, then win late with one threat that sticks.' },
  { pair: 'BR', colors: ['B', 'R'], name: 'Sacrifice', line: 'Small creatures that die for value, and payoffs that count each one.' },
  { pair: 'RG', colors: ['R', 'G'], name: 'Stompy', line: 'Ramp into the biggest creatures at the table and attack.' },
  { pair: 'GW', colors: ['G', 'W'], name: 'Go wide', line: 'Fill the board with small creatures, then pump the whole team.' },
  { pair: 'WB', colors: ['W', 'B'], name: 'Recursion', line: 'Cheap creatures that keep coming back from the graveyard.' },
  { pair: 'UR', colors: ['U', 'R'], name: 'Spells', line: 'Cheap instants and sorceries, and creatures that reward casting them.' },
  { pair: 'BG', colors: ['B', 'G'], name: 'Graveyard', line: 'Fill the graveyard, then use it like a second hand.' },
  { pair: 'RW', colors: ['R', 'W'], name: 'Aggro', line: 'One-drops, two-drops, and burn to finish the game fast.' },
  { pair: 'GU', colors: ['G', 'U'], name: 'Ramp', line: 'Extra mana early, extra cards late, and the biggest spells in the Cube.' },
];

/** The sample archetype for two colors, in either order. */
export function archetypeFor(a: ColorKey, b: ColorKey): Archetype | undefined {
  return CDS_SAMPLE_ARCHETYPES.find((x) => x.colors.includes(a) && x.colors.includes(b) && a !== b);
}

export const PAIR_START: [ColorKey, ColorKey] = ['W', 'U'];

// ── Session 3 toy: sample packs ───────────────────────────────────────────────────────

/** A card's place in the color breakdown: one of the five colors, gold (M), colorless (C) or land (L). */
export type PackSlot = ColorKey | 'M' | 'C' | 'L';

export const PACK_ORDER: PackSlot[] = ['W', 'U', 'B', 'R', 'G', 'M', 'C', 'L'];

export const PACK_NAMES: Record<PackSlot, string> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
  M: 'Gold',
  C: 'Colorless',
  L: 'Land',
};

/** The sample Cube the packs come from: 360 cards, an even 50 in each color. */
export const SAMPLE_CUBE: Record<PackSlot, number> = { W: 50, U: 50, B: 50, R: 50, G: 50, M: 40, C: 30, L: 40 };

/** The pack shown before anyone opens one (and when scripts are off). */
export const SAMPLE_PACK: PackSlot[] = ['W', 'W', 'U', 'U', 'B', 'B', 'B', 'R', 'R', 'G', 'G', 'M', 'M', 'C', 'L'];

/** Fifteen cards off the top of the shuffled sample Cube, sorted by color for reading. */
export function dealPack(random: () => number = Math.random): PackSlot[] {
  const cube = PACK_ORDER.flatMap((slot) => Array<PackSlot>(SAMPLE_CUBE[slot]).fill(slot));
  const pack: PackSlot[] = [];
  for (let i = 0; i < PACK_SIZE; i++) {
    const j = i + Math.floor(random() * (cube.length - i));
    [cube[i], cube[j]] = [cube[j], cube[i]];
    pack.push(cube[i]);
  }
  return pack.sort((a, b) => PACK_ORDER.indexOf(a) - PACK_ORDER.indexOf(b));
}

export function packCounts(pack: PackSlot[]): Record<PackSlot, number> {
  const counts = Object.fromEntries(PACK_ORDER.map((slot) => [slot, 0])) as Record<PackSlot, number>;
  for (const slot of pack) counts[slot] += 1;
  return counts;
}

/** "3 White, 2 Blue, 1 Land": the pack in words, for screen readers. */
export function packSummary(pack: PackSlot[]): string {
  const counts = packCounts(pack);
  return PACK_ORDER.filter((slot) => counts[slot] > 0)
    .map((slot) => `${counts[slot]} ${PACK_NAMES[slot]}`)
    .join(', ');
}

const orList = (words: string[]) =>
  words.length < 3 ? words.join(' or ') : `${words.slice(0, -1).join(', ')}, or ${words[words.length - 1]}`;

/** What a designer might notice first about a pack's colors. */
export function readPack(pack: PackSlot[]): string {
  const counts = packCounts(pack);
  const colors = CDS_COLORS.map((c) => ({ name: c.name, n: counts[c.key] }));
  const deep = [...colors].sort((a, b) => b.n - a.n)[0];
  if (deep.n >= 5) {
    return `${deep.name} is ${deep.n} of the 15. Whoever is drafting ${deep.name.toLowerCase()} just got a signal.`;
  }
  const missing = colors.filter((c) => c.n === 0).map((c) => c.name.toLowerCase());
  if (missing.length > 0) {
    return `No ${orList(missing)} in this pack. One pack is noise. Ten in a row is a pattern.`;
  }
  return 'All five colors, and nothing lopsided. A drafter in any color has a pick here.';
}
