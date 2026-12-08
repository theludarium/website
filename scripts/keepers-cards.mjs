// Refreshes src/data/keepers/cards.json, the list of every serialized Magic printing
// The Keepers tracks. Run by hand when a new set adds serialized cards:
//
//   node scripts/keepers-cards.mjs
//
// Cards come from Scryfall (search `is:serialized`). Print runs come from
// src/data/keepers/print-runs.json, because Scryfall does not record them. A card
// with no run there stops the script, so a new set cannot slip in without one.
import { readFile, writeFile } from 'node:fs/promises';

const OUT = new URL('../src/data/keepers/cards.json', import.meta.url);
const RUNS = new URL('../src/data/keepers/print-runs.json', import.meta.url);
const HEADERS = { 'User-Agent': 'TheLudarium-Keepers/1.0', Accept: 'application/json' };

const slugify = (s) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

async function fetchAll() {
  let url = 'https://api.scryfall.com/cards/search?q=is%3Aserialized&unique=prints&order=set';
  const cards = [];
  while (url) {
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`Scryfall answered ${res.status}`);
    const page = await res.json();
    cards.push(...page.data);
    url = page.has_more ? page.next_page : null;
    await new Promise((r) => setTimeout(r, 120)); // Scryfall asks for 50 to 100 ms between calls
  }
  return cards;
}

const image = (c) => {
  const uris = c.image_uris ?? c.card_faces?.[0]?.image_uris;
  return uris ? { normal: uris.normal, small: uris.small, art: uris.art_crop } : null;
};

const { treatments } = JSON.parse(await readFile(RUNS, 'utf8'));
const raw = await fetchAll();
const missing = [];
const cards = raw.map((c) => {
  const t = treatments[`${c.set}:${c.collector_number}`] ?? treatments[c.set];
  if (!t) missing.push(`${c.set}:${c.collector_number} ${c.name}`);
  return {
    id: c.id,
    name: c.name,
    slug: `${slugify(c.name)}-${c.collector_number.toLowerCase()}`,
    set: c.set,
    setName: c.set_name,
    setSlug: slugify(c.set_name),
    collectorNumber: c.collector_number,
    lang: c.lang,
    released: c.released_at,
    rarity: c.rarity,
    artist: c.artist ?? null,
    typeLine: c.type_line ?? c.card_faces?.map((f) => f.type_line).join(' // ') ?? '',
    run: t?.run ?? 0,
    treatment: t?.treatment ?? '',
    runVerify: Boolean(t?.verify),
    image: image(c),
    scryfall: c.scryfall_uri.split('?')[0],
  };
});

if (missing.length) {
  console.error(`No print run for ${missing.length} card(s). Add them to print-runs.json:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}

const slots = cards.reduce((n, c) => n + c.run, 0);
await writeFile(OUT, JSON.stringify({ fetched: new Date().toISOString().slice(0, 10), cards }, null, 1) + '\n');
console.log(`Wrote ${cards.length} printings, ${slots.toLocaleString('en-US')} serial numbers.`);
