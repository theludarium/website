// Tests for the Game Atlas on Mars: the region borders (src/lib/game-atlas-world-geo.ts)
// and the data behind them (src/data/game-atlas-worlds/mars.json). The checks every
// world shares are in game-atlas-worlds.test.ts.
// Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ownersFor, regionAt, shapeTable, type Seed } from '../src/lib/game-atlas-world-geo.ts';

interface Region {
  slug: string;
  name: string;
  focus: [number, number];
  zoom: number;
  seeds: Seed[];
  summary: string;
  picks: { slug: string; why: string }[];
}
interface Game {
  slug: string;
  name: string;
  year: number;
  by: string;
  type: string;
  about: string;
  href?: string;
}

const data = JSON.parse(readFileSync(new URL('../src/data/game-atlas-worlds/mars.json', import.meta.url), 'utf8')) as { regions: Region[]; games: Record<string, Game> };
const table = shapeTable(data.regions);
const at = (lon: number, lat: number) => data.regions[regionAt(table, lon, lat)].slug;

test('every region has a name, a summary, a view, and three different picks', () => {
  assert.equal(data.regions.length, 22);
  assert.equal(new Set(data.regions.map((r) => r.slug)).size, data.regions.length);
  for (const r of data.regions) {
    assert.match(r.slug, /^[a-z-]+$/, r.slug);
    assert.ok(r.name && r.summary.length > 40, `${r.slug} needs a summary`);
    assert.ok(r.zoom >= 1 && r.zoom <= 2, `${r.slug} zoom`);
    assert.ok(r.seeds.length > 0, `${r.slug} needs a seed`);
    assert.equal(r.picks.length, 3, `${r.slug} needs three picks`);
    assert.equal(new Set(r.picks.map((p) => p.slug)).size, 3, `${r.slug} repeats a game`);
    for (const p of r.picks) assert.ok(p.why.length > 10, `${r.slug} / ${p.slug} needs a reason`);
  }
});

test('every pick is a game on the shelf, and every game on the shelf is picked', () => {
  const picked = new Set(data.regions.flatMap((r) => r.picks.map((p) => p.slug)));
  for (const slug of picked) assert.ok(data.games[slug], `no game called ${slug}`);
  for (const [slug, g] of Object.entries(data.games)) {
    assert.equal(g.slug, slug);
    assert.ok(picked.has(slug), `${slug} is never picked`);
    assert.ok(g.name && g.by && g.type && g.about, `${slug} is missing a fact`);
    assert.ok(g.year > 1970 && g.year < 2100, `${slug} year`);
    if (g.href) assert.match(g.href, /^\/[a-z0-9/-]+\/$/, `${slug} link`);
  }
});

test('no em dashes or en dashes in anything a reader sees', () => {
  const text = JSON.stringify(data);
  assert.ok(!/[\u2013\u2014]/.test(text));
});

test('the globe turns to a point inside the region it opens', () => {
  for (const r of data.regions) assert.equal(at(r.focus[0], r.focus[1]), r.slug, `${r.slug} focus`);
});

test('every region owns a fair patch of the planet', () => {
  // An even spread of points, like the globe's own dots.
  const lat: number[] = [];
  const lon: number[] = [];
  for (let la = -88.75; la < 90; la += 2.5) {
    const n = Math.max(1, Math.round(144 * Math.cos((la * Math.PI) / 180)));
    for (let k = 0; k < n; k++) {
      lat.push(la);
      lon.push(-180 + ((k + 0.5) * 360) / n);
    }
  }
  const owner = ownersFor(table, lat, lon);
  const counts = new Array(data.regions.length).fill(0);
  for (const o of owner) counts[o]++;
  data.regions.forEach((r, i) => {
    const share = counts[i] / owner.length;
    assert.ok(share > 0.003, `${r.slug} is too small to tap (${(share * 100).toFixed(2)}% of Mars)`);
    assert.ok(share < 0.12, `${r.slug} swallows too much (${(share * 100).toFixed(1)}% of Mars)`);
  });
});

test('real places land in the regions the cards say they are in', () => {
  // [east longitude, latitude], from the USGS Gazetteer and mission pages (docs/game-atlas/MARS.md).
  const places: [string, number, number, string][] = [
    ['Olympus Mons summit', -133.8, 18.65, 'olympus-mons'],
    ['Pavonis Mons', -112.58, 1.57, 'tharsis'],
    ['Alba Mons', -110.71, 41.08, 'tharsis'],
    ['Valles Marineris, middle', -58.59, -14.01, 'valles-marineris'],
    ['Eos Chasma, the east end', -39.2, -12.2, 'valles-marineris'],
    ['Viking 1', -47.94, 22.48, 'chryse-planitia'],
    ['Mars Pathfinder', -33.52, 19.3, 'chryse-planitia'],
    ['The Ares 3 site in The Martian', -28.7, 31.3, 'acidalia-planitia'],
    ['The Face in Cydonia', -9.46, 40.75, 'acidalia-planitia'],
    ['Opportunity', -5.53, -1.95, 'meridiani-planum'],
    ['Syrtis Major', 67.1, 9.2, 'syrtis-major'],
    ['Jezero Crater', 77.69, 18.41, 'isidis-planitia'],
    ['Zhurong', 109.91, 25.1, 'utopia-planitia'],
    ['Viking 2', 134.29, 47.64, 'utopia-planitia'],
    ['Elysium Mons', 147.21, 25.02, 'elysium'],
    ['InSight', 135.62, 4.5, 'elysium'],
    ['Gale Crater', 137.81, -5.37, 'elysium'],
    ['Phoenix', -125.75, 68.22, 'vastitas-borealis'],
    ['The north pole', 0, 90, 'planum-boreum'],
    ['Galle, the happy face crater', -31, -50.63, 'argyre-planitia'],
    ['The floor of Hellas', 70.5, -42.43, 'hellas-planitia'],
    ['Hesperia Planum', 109.89, -21.42, 'hesperia-planum'],
    ['The first aurora seen on Mars', 177, -52, 'terra-cimmeria'],
    ['Terra Sirenum', -154.15, -39.49, 'terra-sirenum'],
    ['Noachis Terra', -10, -45, 'noachis-terra'],
    ['Arabia Terra', 5.72, 21.25, 'arabia-terra'],
    ['Amazonis Planitia', -162.91, 25.75, 'amazonis-planitia'],
    ['Arcadia Planitia', -171.85, 49.02, 'arcadia-planitia'],
    ['Mars Polar Lander target', 165, -76, 'planum-australe'],
  ];
  for (const [name, lon, lat, slug] of places) assert.equal(at(lon, lat), slug, name);
});

test('longitude wraps: 190 east is the same place as 170 west', () => {
  assert.equal(at(190, 47), at(-170, 47));
  assert.equal(at(-180, -40), at(180, -40));
});
