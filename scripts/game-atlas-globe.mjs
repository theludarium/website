// Builds the dotted globe for The Game Atlas (/world/).
//
// Spreads points evenly over a sphere (a Fibonacci lattice), keeps the ones
// that fall on land, and tags each with the country it falls in, using
// Natural Earth borders from the world-atlas package (public domain).
//
// Writes:
//   public/world/globe.bin            uint32 N, int16 lat*100 [N], int16 lon*100 [N], uint8 country [N] (255 = none)
//   src/data/game-atlas-countries.json  the country index: name, ISO numeric id, centroid
//
// Run by hand when the borders or the dot spacing change; the outputs are committed,
// so the site build never needs these packages.
//
//   node scripts/game-atlas-globe.mjs [pointCount]

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature } from 'topojson-client';
import { geoBounds, geoCentroid, geoContains, geoArea } from 'd3-geo';

const require = createRequire(import.meta.url);
const topo = JSON.parse(readFileSync(require.resolve('world-atlas/countries-50m.json'), 'utf8'));
const world = feature(topo, topo.objects.countries);

const N = Number(process.argv[2] ?? 90000);

const countries = world.features.map((f) => {
  const [[w, s], [e, n]] = geoBounds(f);
  return { f, w, s, e, n, wraps: w > e };
});

function countryAt(lon, lat) {
  for (let i = 0; i < countries.length; i++) {
    const c = countries[i];
    if (lat < c.s || lat > c.n) continue;
    if (c.wraps ? lon < c.w && lon > c.e : lon < c.w || lon > c.e) continue;
    if (geoContains(c.f, [lon, lat])) return i;
  }
  return -1;
}

const lats = [];
const lons = [];
const idx = [];
const golden = Math.PI * (3 - Math.sqrt(5));
for (let i = 0; i < N; i++) {
  const y = 1 - (2 * (i + 0.5)) / N;
  const lat = (Math.asin(y) * 180) / Math.PI;
  let lon = ((((i * golden) * 180) / Math.PI) % 360);
  if (lon > 180) lon -= 360;
  if (lat < -60) continue; // Antarctica only adds noise to a globe about people
  const c = countryAt(lon, lat);
  if (c < 0) continue;
  lats.push(Math.round(lat * 100));
  lons.push(Math.round(lon * 100));
  idx.push(c);
}

// Every country gets at least one dot, so small ones can still be found.
const seen = new Set(idx);
countries.forEach((c, i) => {
  if (seen.has(i)) return;
  const [lon, lat] = geoCentroid(c.f);
  if (lat < -60) return;
  lats.push(Math.round(lat * 100));
  lons.push(Math.round(lon * 100));
  idx.push(i);
});

const count = lats.length;
const buf = Buffer.alloc(4 + count * 5 + ((4 - ((count * 5) % 4)) % 4));
buf.writeUInt32LE(count, 0);
for (let i = 0; i < count; i++) buf.writeInt16LE(lats[i], 4 + i * 2);
for (let i = 0; i < count; i++) buf.writeInt16LE(lons[i], 4 + count * 2 + i * 2);
for (let i = 0; i < count; i++) buf.writeUInt8(idx[i] > 254 ? 255 : idx[i], 4 + count * 4 + i);

mkdirSync('public/world', { recursive: true });
writeFileSync('public/world/globe.bin', buf);

const index = countries.map((c, i) => {
  const [lon, lat] = geoCentroid(c.f);
  return {
    i,
    id: c.f.id ?? null,
    name: c.f.properties.name,
    lat: Math.round(lat * 10) / 10,
    lon: Math.round(lon * 10) / 10,
    // Angular size, used to pick a zoom level that frames the country.
    size: Math.round(Math.sqrt(geoArea(c.f)) * (180 / Math.PI) * 10) / 10,
  };
});
writeFileSync('src/data/game-atlas-countries.json', JSON.stringify(index, null, 0).replace(/},{/g, '},\n{') + '\n');

console.log(`${count} land dots from ${N} lattice points, ${countries.length} countries, ${buf.length} bytes`);
