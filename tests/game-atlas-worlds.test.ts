// Tests for the Game Atlas past Earth: every world that can be landed on
// (src/data/game-atlas-worlds/), its region borders (src/lib/game-atlas-world-geo.ts),
// and the real places each region's card names. Mars keeps its own, older file too.
// Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { NO_REGION, ownersFor, regionAt, ringAt, shapeTable, type Shape } from '../src/lib/game-atlas-world-geo.ts';

interface Region extends Shape {
  slug: string;
  name: string;
  focus: [number, number];
  zoom: number;
  summary: string;
  picks: { slug: string; why: string }[];
}
interface Game {
  slug: string;
  name: string;
  year?: number;
  by: string;
  type: string;
  about: string;
  href?: string;
}
interface World {
  id: string;
  name: string;
  place: string;
  updated: string;
  regionWord: string;
  intro: string;
  note: string;
  blurb: string;
  shelf: string;
  regions: Region[];
  games: Record<string, Game>;
}

// In the order the journey reaches them (STOPS in src/scripts/game-atlas-space.ts).
const ORDER = ['moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'venus', 'mercury', 'sun'];
const worlds = ORDER.map((id) => JSON.parse(readFileSync(new URL(`../src/data/game-atlas-worlds/${id}.json`, import.meta.url), 'utf8')) as World);
const KINDS = ['seeds', 'band', 'spot', 'ring', 'halo'] as const;
const kindOf = (r: Region) => KINDS.filter((k) => r[k]);

// An even spread of points, like the globe's own dots.
const gridLat: number[] = [];
const gridLon: number[] = [];
for (let la = -88.75; la < 90; la += 2.5) {
  const n = Math.max(1, Math.round(144 * Math.cos((la * Math.PI) / 180)));
  for (let k = 0; k < n; k++) {
    gridLat.push(la);
    gridLon.push(-180 + ((k + 0.5) * 360) / n);
  }
}

test('the journey and the data agree on which worlds there are', () => {
  const space = readFileSync(new URL('../src/scripts/game-atlas-space.ts', import.meta.url), 'utf8');
  const stops = [...space.matchAll(/^\s*(?:\{ )?id: '([a-z]+)',/gm)].map((m) => m[1]);
  assert.deepEqual(stops, ORDER);
  assert.deepEqual(
    worlds.map((w) => w.id),
    ORDER,
  );
});

for (const w of worlds) {
  const table = shapeTable(w.regions);
  const at = (lon: number, lat: number) => w.regions[regionAt(table, lon, lat)]?.slug;

  test(`${w.id}: the world introduces itself`, () => {
    assert.ok(w.name && w.place && w.regionWord, 'name, place, regionWord');
    assert.match(w.updated, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(w.intro.includes('{n}'), 'the intro counts its regions with {n}');
    assert.ok(w.note.length > 30 && w.blurb.length > 20 && w.shelf.length > 20, 'note, blurb, shelf');
  });

  test(`${w.id}: every region has a name, a summary, a view, one shape, and three different picks`, () => {
    assert.ok(w.regions.length >= 5 && w.regions.length < NO_REGION, `${w.regions.length} regions`);
    assert.equal(new Set(w.regions.map((r) => r.slug)).size, w.regions.length, 'slugs repeat');
    assert.equal(new Set(w.regions.map((r) => r.name)).size, w.regions.length, 'names repeat');
    for (const r of w.regions) {
      assert.match(r.slug, /^[a-z][a-z0-9-]*$/, r.slug);
      assert.ok(r.name && r.summary.length > 40, `${r.slug} needs a summary`);
      assert.ok(r.summary.length < 330, `${r.slug} summary runs long (${r.summary.length})`);
      assert.ok(r.zoom >= 0.75 && r.zoom <= 2.2, `${r.slug} zoom`);
      assert.equal(kindOf(r).length, 1, `${r.slug} needs exactly one of seeds, band, spot, ring, halo`);
      assert.ok(Math.abs(r.focus[0]) <= 180 && Math.abs(r.focus[1]) <= 90, `${r.slug} focus`);
      assert.equal(r.picks.length, 3, `${r.slug} needs three picks`);
      assert.equal(new Set(r.picks.map((p) => p.slug)).size, 3, `${r.slug} repeats a game`);
      for (const p of r.picks) {
        assert.ok(p.why.length > 10, `${r.slug} / ${p.slug} needs a reason`);
        assert.ok(p.why.length < 190, `${r.slug} / ${p.slug} reason runs long (${p.why.length})`);
      }
    }
  });

  test(`${w.id}: every pick is a game on the shelf, and every game on the shelf is picked`, () => {
    const picked = new Set(w.regions.flatMap((r) => r.picks.map((p) => p.slug)));
    for (const slug of picked) assert.ok(w.games[slug], `no game called ${slug}`);
    for (const [slug, g] of Object.entries(w.games)) {
      assert.equal(g.slug, slug);
      assert.ok(picked.has(slug), `${slug} is never picked`);
      assert.ok(g.name && g.by && g.type && g.about, `${slug} is missing a fact`);
      // Traditional games carry no year.
      if (g.year !== undefined) assert.ok(g.year > 1850 && g.year < 2100, `${slug} year`);
      if (g.href) assert.match(g.href, /^\/[a-z0-9/-]+\/$/, `${slug} link`);
    }
  });

  test(`${w.id}: no em dashes or en dashes in anything a reader sees`, () => {
    assert.ok(!/[–—]/.test(JSON.stringify(w)));
  });

  test(`${w.id}: the globe turns to a point inside the region it opens`, () => {
    for (const r of w.regions) {
      if (r.ring || r.halo) continue; // off the globe
      if (r.band) assert.ok(r.band[0] < r.band[1] && r.band[0] >= -90 && r.band[1] <= 90, `${r.slug} band`);
      // A belt's card tilts the world toward it, not all the way: only its latitude range matters.
      else assert.equal(at(r.focus[0], r.focus[1]), r.slug, `${r.slug} focus`);
    }
  });

  test(`${w.id}: the regions cover the globe, and each owns a fair patch`, () => {
    const owner = ownersFor(table, gridLat, gridLon);
    const counts = new Array(w.regions.length).fill(0);
    let none = 0;
    for (const o of owner) o === NO_REGION ? none++ : counts[o]++;
    assert.equal(none, 0, 'part of the globe belongs to no region');
    const banded = w.regions.some((r) => r.band);
    w.regions.forEach((r, i) => {
      if (r.ring || r.halo) return;
      const share = counts[i] / owner.length;
      assert.ok(share > 0.003, `${r.slug} is too small to tap (${(share * 100).toFixed(2)}%)`);
      assert.ok(share < (banded ? 0.36 : 0.14), `${r.slug} swallows too much (${(share * 100).toFixed(1)}%)`);
    });
  });

  test(`${w.id}: rings and glows do not overlap, and sit outside the globe`, () => {
    for (const kind of ['ring', 'halo'] as const) {
      const bands = w.regions.filter((r) => r[kind]).map((r) => r[kind]!);
      for (const [a, b] of bands) assert.ok(a >= 1 && b > a && b < 3, `${kind} ${a} to ${b}`);
      bands.sort((x, y) => x[0] - y[0]);
      for (let i = 1; i < bands.length; i++) assert.ok(bands[i][0] >= bands[i - 1][1], `${kind}s overlap`);
      for (const r of w.regions) if (r[kind]) assert.equal(w.regions[ringAt(w.regions, kind, (r[kind]![0] + r[kind]![1]) / 2)].slug, r.slug);
    }
  });

  test(`${w.id}: longitude wraps`, () => {
    assert.equal(at(190, 47), at(-170, 47));
    assert.equal(at(-180, -40), at(180, -40));
  });
}

// Real places, and the region whose card mentions them: [name, east longitude, latitude, region].
// Coordinates are from the USGS Gazetteer of Planetary Nomenclature and mission pages
// (docs/game-atlas/WORLDS.md). Mars has its own list in game-atlas-mars.test.ts.
const PLACES: Record<string, [string, number, number, string][]> = {
  moon: [
    ['Apollo 11', 23.47314, 0.67416, 'mare-tranquillitatis'],
    ['Ranger 8', 24.7881, 2.6376, 'mare-tranquillitatis'],
    ['Surveyor 5', 23.1943, 1.4551, 'mare-tranquillitatis'],
    ['Apollo 12', -23.4219, -3.0128, 'mare-cognitum'],
    ['Surveyor 3', -23.418, -3.0162, 'mare-cognitum'],
    ['Ranger 7', -20.677, -10.634, 'mare-cognitum'],
    ['Apollo 14', -17.47194, -3.64589, 'fra-mauro'],
    ['Fra Mauro crater', -16.97, -6.06, 'fra-mauro'],
    ['Apollo 15', 3.6333, 26.13239, 'mare-imbrium'],
    ['Lunokhod 1', -35.0017, 38.2378, 'mare-imbrium'],
    ["Chang'e 3", -19.51, 44.12, 'mare-imbrium'],
    ['Sinus Iridum', -31.67, 45.01, 'mare-imbrium'],
    ['Sinus Lunicus (Luna 2)', -1.85, 32.36, 'mare-imbrium'],
    ['Apollo 16', 15.5011, -8.9734, 'descartes-highlands'],
    ['Descartes crater', 15.67, -11.74, 'descartes-highlands'],
    ['Apollo 17', 30.7723, 20.1911, 'mare-serenitatis'],
    ['Lunokhod 2', 30.45, 25.85, 'mare-serenitatis'],
    ['Luna 9', -64.15, 7.18, 'oceanus-procellarum'],
    ['Surveyor 1', -43.3398, -2.4745, 'oceanus-procellarum'],
    ["Chang'e 5", -51.92, 43.06, 'oceanus-procellarum'],
    ['Aristarchus', -47.49, 23.73, 'oceanus-procellarum'],
    ['Reiner Gamma', -58.96, 7.39, 'oceanus-procellarum'],
    ['Sinus Medii', 1.03, 1.63, 'sinus-medii'],
    ['Luna 24', 62.2097, 12.7145, 'mare-crisium'],
    ['Blue Ghost', 61.81, 18.562, 'mare-crisium'],
    ['Luna 16', 56.3639, -0.5137, 'mare-fecunditatis'],
    ['Messier', 47.65, -1.9, 'mare-fecunditatis'],
    ['SLIM', 25.251, -13.316, 'mare-nectaris'],
    ['Theophilus', 26.28, -11.45, 'mare-nectaris'],
    ['Rupes Recta', -7.7, -21.67, 'mare-nubium'],
    ['Bullialdus', -22.26, -20.75, 'mare-nubium'],
    ['Gassendi', -39.96, -17.55, 'mare-humorum'],
    ['Plato', -9.38, 51.62, 'mare-frigoris'],
    ['Copernicus', -20.08, 9.62, 'copernicus'],
    ['Tycho', -11.22, -43.3, 'tycho'],
    ['Surveyor 7', -11.5127, -40.9812, 'tycho'],
    ['Clavius', -14.73, -58.62, 'clavius'],
    ['Shackleton', 129.78, -89.67, 'south-pole'],
    ['Chandrayaan-3', 32.32, -69.3741, 'south-pole'],
    ['Odysseus', 1.44, -80.13, 'south-pole'],
    ['LCROSS impact in Cabeus', -48.725, -84.678, 'south-pole'],
    ['Peary', 24.4, 88.63, 'north-pole'],
    ['Hermite', -93.32, 86.17, 'north-pole'],
    ['Byrd', 10.07, 85.43, 'north-pole'],
    ['Mare Orientale', -94.67, -19.87, 'mare-orientale'],
    ['Lacus Veris', -85.91, -16.48, 'mare-orientale'],
    ["Chang'e 4", 177.6, -45.45, 'south-pole-aitken-basin'],
    ['Von Kármán', 176.25, -44.45, 'south-pole-aitken-basin'],
    ["Chang'e 6", -153.98, -41.63, 'apollo-basin'],
    ['Apollo basin', -151.48, -35.69, 'apollo-basin'],
    ['Thomson', 166.04, -32.32, 'mare-ingenii'],
    ['Titov', 150.29, 28.55, 'mare-moscoviense'],
    ['Tsiolkovskiy', 128.97, -20.38, 'tsiolkovskiy'],
    ['Korolev', -157.41, -4.19, 'korolev'],
    ['Hertzsprung', -128.66, 1.37, 'hertzsprung'],
    ['Catena Mendeleev', 139.22, 6.63, 'mendeleev'],
    ['Daedalus', 179.4, -5.83, 'daedalus'],
    ['Icarus', -173.26, -5.49, 'daedalus'],
    ['Schrödinger', 132.93, -74.73, 'schrodinger'],
    ['Mare Australe', 91.99, -47.77, 'mare-australe'],
    ['Haldane', 84.11, -1.66, 'mare-smythii'],
    ['Mare Marginis', 86.52, 12.7, 'mare-smythii'],
    ["Anders' Earthrise", 100.47, -11.73, 'anders-earthrise'],
    ['Mare Humboldtianum', 81.54, 56.92, 'mare-humboldtianum'],
    ['Giordano Bruno', 102.89, 35.97, 'giordano-bruno'],
    ['Birkhoff', -145.65, 58.45, 'birkhoff'],
  ],
  // USGS prints Mercury longitudes positive west. These are converted to east.
  mercury: [
    ['Caloris Planitia', 161.98, 31.65, 'caloris-planitia'],
    ['Apollodorus', 163.28, 30.54, 'caloris-planitia'],
    ['Rivera', 32.18, 69.29, 'borealis-planitia'],
    ['Mendelssohn', 102.32, 70.31, 'borealis-planitia'],
    ['Prokofiev', 62.92, 85.77, 'north-polar-craters'],
    ['Tolkien', 148.92, 88.82, 'north-polar-craters'],
    ['Hokusai', 16.65, 57.84, 'hokusai'],
    ['Rachmaninoff', 57.37, 27.66, 'rachmaninoff'],
    ['Suge Facula', 59.6, 26.1, 'rachmaninoff'],
    ['Apārangi Planitia', 70.62, 6.7, 'aparangi-planitia'],
    ['Raditladi', 119.06, 27.15, 'raditladi'],
    ['MESSENGER impact', -149.9, 54.4, 'suisei-planitia'],
    ['Janáček', -154.85, 55.72, 'suisei-planitia'],
    ['Tir Planitia', -176.69, -1.04, 'tir-planitia'],
    ['Tolstoj', -164.64, -16.23, 'tolstoj'],
    ['Liszt', -168.34, -16.13, 'tolstoj'],
    ['Beethoven', -124.21, -20.86, 'beethoven'],
    ['Bello', -120.18, -18.87, 'beethoven'],
    ['Sayat-Nova', -122.7, -27.98, 'beethoven'],
    ['Kuiper', -31.32, -11.34, 'kuiper'],
    ['Murasaki', -30.4, -12.54, 'kuiper'],
    ['Hun Kal', -20.01, -0.46, 'kuiper'],
    ['Petrarch', -26.29, -30.52, 'the-weird-terrain'],
    ['Debussy', 12.54, -33.95, 'debussy'],
    ['Rembrandt', 87.87, -32.89, 'rembrandt'],
    ['Enterprise Rupes', 76.54, -36.54, 'rembrandt'],
    ['Discovery Rupes', -37.24, -54.7, 'discovery-rupes'],
    ['Rameau', -37.24, -54.58, 'discovery-rupes'],
    ['Chao Meng-Fu', -156.36, -88.42, 'chao-meng-fu'],
    ['Lovecraft', -73.82, -86.24, 'chao-meng-fu'],
  ],
  venus: [
    ['Maxwell Montes', 3.3, 65.2, 'maxwell-montes'],
    ['Cleopatra', 7.1, 65.8, 'maxwell-montes'],
    ['Lakshmi Planum', -20.7, 68.6, 'lakshmi-planum'],
    ['Sacajawea Patera', -24.6, 64.3, 'lakshmi-planum'],
    ['Colette Patera', -37.2, 66.3, 'lakshmi-planum'],
    ['Fortuna Tessera', 45.1, 69.9, 'fortuna-tessera'],
    ['Snegurochka Planitia', -32, 86.6, 'snegurochka-planitia'],
    ['Sedna Planitia', -19.3, 42.7, 'sedna-planitia'],
    ['Ariadne', 0, 43.9, 'sedna-planitia'],
    ['Seymour', -33.5, 18.2, 'guinevere-planitia'],
    ['Tuli Mons', -45.4, 13.3, 'guinevere-planitia'],
    ['Eistla Regio', 21.5, 10.5, 'eistla-regio'],
    ['Gula Mons', -0.9, 21.9, 'eistla-regio'],
    ['Sif Mons', -7.6, 22, 'eistla-regio'],
    ['Carmenta Farra', 8, 12.4, 'eistla-regio'],
    ['Venera 7', -9, -5, 'kanykey-planitia'],
    ['Rhea Mons', -77.8, 32.4, 'beta-regio'],
    ['Theia Mons', -79, 22.7, 'beta-regio'],
    ['Venera 9', -68.36, 31.01, 'beta-regio'],
    ['Venera 11', -61, -14, 'phoebe-regio'],
    ['Venera 12', -66, -7, 'phoebe-regio'],
    ['Venera 13', -57, -7.5, 'phoebe-regio'],
    ['Venera 14', -50, -13.25, 'phoebe-regio'],
    ['Maat Mons', -165.4, 0.5, 'atla-regio'],
    ['Ozza Mons', -159, 4.5, 'atla-regio'],
    ['Sapas Mons', -171.7, 8.5, 'atla-regio'],
    ['Vega 1', 176.89, 8.05, 'rusalka-planitia'],
    ['Vega 2', 177.67, -7.13, 'rusalka-planitia'],
    ['Baltis Vallis', 161.4, 37.3, 'baltis-vallis'],
    ['Niobe Planitia', 112.3, 21, 'niobe-planitia'],
    ['Ovda Regio', 85.6, -2.8, 'aphrodite-terra'],
    ['Thetis Regio', 129.9, -11.4, 'aphrodite-terra'],
    ['Artemis Corona', 135, -35, 'artemis-corona'],
    ['Artemis Chasma', 138.5, -41.2, 'artemis-corona'],
    ['Alpha Regio', 0.3, -25.5, 'alpha-regio'],
    ['Eve Corona', -0.2, -32, 'alpha-regio'],
    ['Danilova', -22.8, -26.4, 'lavinia-planitia'],
    ['Aglaonice', -20.1, -26.4, 'lavinia-planitia'],
    ['Saskia', -22.9, -28.6, 'lavinia-planitia'],
    ['Quetzalpetlatl Corona', -3, -68, 'lada-terra'],
    ['Themis Regio', -75.8, -37.4, 'themis-regio'],
    ['Idunn Mons', -145.5, -46.5, 'imdr-regio'],
  ],
};

for (const w of worlds) {
  const places = PLACES[w.id];
  if (!places) continue;
  const table = shapeTable(w.regions);
  test(`${w.id}: real places land in the regions the cards say they are in`, () => {
    for (const [name, lon, lat, slug] of places) assert.equal(w.regions[regionAt(table, lon, lat)]?.slug, slug, name);
  });
}
