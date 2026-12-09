// Builds the dot data for the worlds past the globe on The Game Atlas (/world/).
//
//   node scripts/game-atlas-planets.mjs <folder holding the source maps>
//
// Each world is a grid of dots like the Earth's, and every dot carries one of
// four tones (0 = no dot, 3 = darkest), packed two bits to a dot. The tones for
// the Moon, Mars, Jupiter, Venus and Mercury are sampled from public-domain
// maps; Saturn, Uranus, Neptune and the Sun are built here from their known
// bands and features, because no free cylindrical map of them exists.
//
// Source maps (all public domain; keep them out of the repo, only the output
// is committed):
//   moon.jpg     NASA SVS CGI Moon Kit, LROC color mosaic
//                https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_1k.jpg
//   mars.jpg     NASA/USGS Viking MDIM 2.1 color mosaic (Wikimedia Commons copy)
//                File:Mars Viking MDIM21 ClrMosaic 1km.jpg
//   jupiter.jpg  NASA/JPL/Space Science Institute, Cassini cylindrical map PIA07782
//                File:Jupiter Cylindrical Map - Dec 2000 PIA07782.jpg
//   venus.jpg    NASA/JPL, Magellan radar map. Its left edge is 240 E, not 180 W
//                (Maxwell Montes, at 3 E, sits a third of the way across).
//                File:Cylindrical Map of Venus.jpg
//   mercury.png  NASA/JHUAPL/Carnegie, MESSENGER global mosaic
//                File:Mercury global map 2013-05-14 bright.png
//
// Output: public/world/planets.bin
//   uint32 dots per world, then for each world in ORDER, ceil(dots / 4) bytes.
// The grid itself is not stored: src/scripts/game-atlas-space.ts rebuilds it
// from the same two numbers (ROWS and NLON below), so keep them in step.
//
// Longitudes matter: each world's regions (src/data/game-atlas-worlds/) are
// placed by real east longitude, so a dot at 30 E in the grid must show what is
// at 30 E on the world. Set `left` for any map that does not start at 180 W.

import { writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/game-atlas-planets.mjs <folder holding the source maps>');
  process.exit(1);
}

export const ROWS = 144; // 1.25 degrees of latitude per row
export const NLON = 288; // dots around the equator
const ORDER = ['moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'venus', 'mercury', 'sun'];
const DEG = Math.PI / 180;

// The grid: rows of dots, fewer toward the poles so the spacing stays even.
const grid = [];
for (let i = 0; i < ROWS; i++) {
  const lat = 90 - (i + 0.5) * (180 / ROWS);
  const count = Math.max(1, Math.round(NLON * Math.cos(lat * DEG)));
  for (let j = 0; j < count; j++) grid.push({ lat, lon: -180 + ((j + 0.5) * 360) / count, i, j });
}

// Fine grain, so tones blend into each other the way a halftone does. It is
// hashed per dot: a regular pattern would beat against the rows and draw stripes.
function noise(x, y) {
  return hash(x + 0.5, y * 1.37 + 11.1) - 0.5;
}
function hash(a, b) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
// Smooth value noise on the sphere (lon wraps), for clouds and granulation.
function valueNoise(lon, lat, scale) {
  const x = ((lon + 180) / 360) * scale * 2;
  const y = ((lat + 90) / 180) * scale;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const w = scale * 2;
  const at = (ix, iy) => hash(((ix % w) + w) % w, iy);
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  return (at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx) * (1 - sy) + (at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx) * sy;
}
const bump = (x, centre, width) => Math.exp(-(((x - centre) / width) ** 2));
function spot(lon, lat, lon0, lat0, w, h) {
  let dl = ((lon - lon0 + 540) % 360) - 180;
  return Math.exp(-((dl / w) ** 2 + ((lat - lat0) / h) ** 2));
}

// Darkness (0 light, 1 dark) -> tone 0..3.
function tone(darkness, p, dither) {
  const v = darkness * 4 + noise(p.j, p.i) * dither;
  return Math.max(0, Math.min(3, Math.floor(v)));
}

// A world sampled from a map. `invert` puts dots on the bright ground instead.
// `left` is the east longitude at the map's left edge.
async function fromMap(file, { invert = false, lo = 0.03, hi = 0.97, gamma = 1, dither = 1.1, polar = 90, blur = 1, left = -180 } = {}) {
  const W = 720;
  const H = 360;
  const px = await sharp(join(dir, file)).greyscale().resize(W, H, { fit: 'fill' }).blur(blur).raw().toBuffer();
  const raw = grid.map((p) => {
    if (Math.abs(p.lat) > polar) return -1; // no data this close to the pole
    const x = Math.min(W - 1, Math.floor(((((p.lon - left) % 360) + 360) % 360) / 360 * W));
    const y = Math.min(H - 1, Math.floor(((90 - p.lat) / 180) * H));
    return px[y * W + x] / 255;
  });
  const known = raw.filter((v) => v >= 0).sort((a, b) => a - b);
  const a = known[Math.floor(known.length * lo)];
  const b = known[Math.floor(known.length * hi)];
  const median = known[Math.floor(known.length / 2)];
  return grid.map((p, k) => {
    const v = raw[k] < 0 ? median : raw[k];
    let n = Math.max(0, Math.min(1, (v - a) / (b - a)));
    n = Math.pow(n, gamma);
    return tone(invert ? n : 1 - n, p, dither);
  });
}

// Worlds built from what their images show.
const built = {
  // Saturn: soft bands, a bright equatorial zone, darker belts and a dark north polar cap.
  saturn: (p) => {
    const l = p.lat;
    let d = 0;
    d -= 0.16 * bump(l, 0, 9);
    d += 0.16 * bump(l, 17, 5) + 0.13 * bump(l, -17, 5);
    d -= 0.07 * bump(l, 30, 6) + 0.07 * bump(l, -30, 6);
    d += 0.14 * bump(l, 44, 6) + 0.13 * bump(l, -44, 6);
    d += 0.1 * bump(l, 62, 7) + 0.1 * bump(l, -62, 7);
    d += 0.3 * bump(l, 90, 12) + 0.18 * bump(l, -90, 12);
    d += (valueNoise(p.lon, p.lat * 6, 24) - 0.5) * 0.05;
    return tone(0.36 + d * 1.7, p, 1.1);
  },
  // Uranus: almost featureless, with a slightly brighter polar hood.
  uranus: (p) => {
    let d = 0.4 - 0.14 * bump(p.lat, 90, 38) + 0.04 * bump(p.lat, 28, 8);
    return tone(d, p, 1.15);
  },
  // Neptune as Voyager 2 saw it: the Great Dark Spot with its bright companion
  // clouds, the small bright "Scooter", and the second dark spot farther south.
  neptune: (p) => {
    const { lon, lat } = p;
    let d = 0.4 + 0.1 * bump(lat, -50, 9) + 0.07 * bump(lat, 28, 10) + 0.12 * bump(lat, -90, 18) - 0.08 * bump(lat, 0, 10);
    d += 0.55 * spot(lon, lat, 0, -21, 16, 8);
    d -= 0.5 * spot(lon, lat, 2, -32, 12, 2.4);
    d -= 0.4 * spot(lon, lat, -22, -28, 7, 1.8);
    d -= 0.45 * spot(lon, lat, 70, -42, 5, 2.4);
    d += 0.45 * spot(lon, lat, 110, -54, 8, 4.5);
    d -= 0.25 * spot(lon, lat, 110, -54, 3, 1.6);
    d += (valueNoise(lon, lat * 3, 20) - 0.5) * 0.06;
    return tone(d, p, 1.1);
  },
  // The Sun: fine granulation, with a few sunspot groups in the two active belts.
  sun: (p) => {
    const { lon, lat } = p;
    let d = 0.56 + (valueNoise(lon, lat, 70) - 0.5) * 0.24;
    for (const [lo, la, w] of [
      [-40, 16, 5],
      [-31, 13, 3],
      [55, -19, 6],
      [66, -15, 3],
      [150, 22, 4],
      [-125, -12, 4.5],
    ])
      d += 0.6 * spot(lon, lat, lo, la, w, w * 0.7);
    return tone(d, p, 0.9);
  },
};

const sources = {
  moon: ['moon.jpg', { lo: 0.02, hi: 0.9, gamma: 0.9 }],
  mars: ['mars.jpg', { lo: 0.03, hi: 0.93, gamma: 0.95 }],
  jupiter: ['jupiter.jpg', { lo: 0.04, hi: 0.96, gamma: 1, blur: 0.8 }],
  venus: ['venus.jpg', { invert: true, lo: 0.05, hi: 0.985, gamma: 1.35, polar: 84, left: 240 }],
  mercury: ['mercury.png', { lo: 0.04, hi: 0.96, gamma: 1, polar: 83 }],
};

const perWorld = Math.ceil(grid.length / 4);
const out = Buffer.alloc(4 + perWorld * ORDER.length);
out.writeUInt32LE(grid.length, 0);
for (let w = 0; w < ORDER.length; w++) {
  const id = ORDER[w];
  let tones;
  if (sources[id]) {
    const [file, opts] = sources[id];
    if (!existsSync(join(dir, file))) {
      console.error(`missing ${file} in ${dir}`);
      process.exit(1);
    }
    tones = await fromMap(file, opts);
  } else tones = grid.map((p) => built[id](p));
  const base = 4 + w * perWorld;
  const share = [0, 0, 0, 0];
  tones.forEach((t, k) => {
    out[base + (k >> 2)] |= t << ((k & 3) * 2);
    share[t]++;
  });
  console.log(id.padEnd(8), share.map((n) => `${Math.round((n / grid.length) * 100)}%`.padStart(4)).join(' '));
}
writeFileSync('public/world/planets.bin', out);
console.log(`${grid.length} dots per world, ${out.length} bytes -> public/world/planets.bin`);
