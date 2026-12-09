// The Game Atlas past Earth: which region a point on a world belongs to.
//
// No other world has countries, so the Atlas draws its own regions. A region
// is one of:
//
//   seeds  One or more points [east longitude, latitude, weight]. Every point on
//          the world belongs to the region whose seed is nearest, with the
//          distance divided by the seed's weight (a small weight keeps a region
//          small). Used on worlds with ground: the Moon, Mars, Venus, Mercury.
//   band   A strip of latitude [south, north]. Used where the real regions are
//          cloud belts and zones: Jupiter, Saturn, Uranus, Neptune, the Sun.
//   spot   An oval [east longitude, latitude, half width, half height], in
//          degrees. It sits on top of the bands (the Great Red Spot).
//   ring   A ring around the world [inner, outer], in the world's radii.
//   halo   A glow around the world [inner, outer], in radii (the Sun's corona).
//
// Rings and halos are not on the sphere, so they are picked from the screen
// (game-atlas-world.ts). Everything here is pure math, no DOM, so the page
// script and the tests share it.

export type Seed = [lon: number, lat: number, weight?: number];

export interface Shape {
  seeds?: Seed[];
  band?: [south: number, north: number];
  spot?: [lon: number, lat: number, halfWidth: number, halfHeight: number];
  ring?: [inner: number, outer: number];
  halo?: [inner: number, outer: number];
}

export interface ShapeTable {
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  inv: Float32Array; // 1 / weight
  region: Uint8Array; // which region each seed belongs to
  bands: { south: number; north: number; region: number }[];
  spots: { lon: number; lat: number; w: number; h: number; region: number }[];
}

/** A dot that belongs to no region (a world whose only region there is a ring, say). */
export const NO_REGION = 255;

const DEG = Math.PI / 180;

export function shapeTable(regions: Shape[]): ShapeTable {
  const rows: [number, number, number, number, number][] = [];
  const bands: ShapeTable['bands'] = [];
  const spots: ShapeTable['spots'] = [];
  regions.forEach((r, i) => {
    for (const [lon, lat, weight = 1] of r.seeds ?? []) {
      const c = Math.cos(lat * DEG);
      rows.push([c * Math.cos(lon * DEG), c * Math.sin(lon * DEG), Math.sin(lat * DEG), 1 / weight, i]);
    }
    if (r.band) bands.push({ south: r.band[0], north: r.band[1], region: i });
    if (r.spot) spots.push({ lon: r.spot[0], lat: r.spot[1], w: r.spot[2], h: r.spot[3], region: i });
  });
  return {
    n: rows.length,
    x: Float32Array.from(rows, (r) => r[0]),
    y: Float32Array.from(rows, (r) => r[1]),
    z: Float32Array.from(rows, (r) => r[2]),
    inv: Float32Array.from(rows, (r) => r[3]),
    region: Uint8Array.from(rows, (r) => r[4]),
    bands,
    spots,
  };
}

/** The region at a point, as an index into the list the table was built from, or -1. */
export function regionAt(t: ShapeTable, lon: number, lat: number): number {
  for (const s of t.spots) {
    const dl = ((((lon - s.lon) % 360) + 540) % 360) - 180;
    const a = dl / s.w;
    const b = (lat - s.lat) / s.h;
    if (a * a + b * b <= 1) return s.region;
  }
  for (const b of t.bands) if (lat >= b.south && lat <= b.north) return b.region;
  const c = Math.cos(lat * DEG);
  const x = c * Math.cos(lon * DEG);
  const y = c * Math.sin(lon * DEG);
  const z = Math.sin(lat * DEG);
  let best = -1;
  let bestD = Infinity;
  for (let s = 0; s < t.n; s++) {
    const dot = x * t.x[s] + y * t.y[s] + z * t.z[s];
    const d = Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot) * t.inv[s];
    if (d < bestD) {
      bestD = d;
      best = t.region[s];
    }
  }
  return best;
}

/** The region of every dot in a grid (latitudes and longitudes in degrees); NO_REGION where there is none. */
export function ownersFor(t: ShapeTable, lat: ArrayLike<number>, lon: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(lat.length);
  for (let i = 0; i < lat.length; i++) {
    const r = regionAt(t, lon[i], lat[i]);
    out[i] = r < 0 ? NO_REGION : r;
  }
  return out;
}

/** The ring or halo region at a distance from the world's centre (in radii), or -1. */
export function ringAt(regions: Shape[], kind: 'ring' | 'halo', radii: number): number {
  for (let i = 0; i < regions.length; i++) {
    const b = regions[i][kind];
    if (b && radii >= b[0] && radii <= b[1]) return i;
  }
  return -1;
}
