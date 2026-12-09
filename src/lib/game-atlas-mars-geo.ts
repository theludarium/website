// The Game Atlas on Mars: which region a point on the planet belongs to.
//
// Mars has no countries, so the Atlas draws its own. Each region lists one or
// more seed points [east longitude, latitude, weight], and every point on the
// planet belongs to the region whose seed is nearest, with the distance divided
// by the seed's weight (a small weight keeps a region small). Pure math, no DOM,
// so the page script and the tests share it.

export type Seed = [lon: number, lat: number, weight?: number];

export interface SeedTable {
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  inv: Float32Array; // 1 / weight
  region: Uint8Array; // which region each seed belongs to
}

const DEG = Math.PI / 180;

export function seedTable(regions: { seeds: Seed[] }[]): SeedTable {
  const rows: [number, number, number, number, number][] = [];
  regions.forEach((r, i) => {
    for (const [lon, lat, weight = 1] of r.seeds) {
      const c = Math.cos(lat * DEG);
      rows.push([c * Math.cos(lon * DEG), c * Math.sin(lon * DEG), Math.sin(lat * DEG), 1 / weight, i]);
    }
  });
  return {
    n: rows.length,
    x: Float32Array.from(rows, (r) => r[0]),
    y: Float32Array.from(rows, (r) => r[1]),
    z: Float32Array.from(rows, (r) => r[2]),
    inv: Float32Array.from(rows, (r) => r[3]),
    region: Uint8Array.from(rows, (r) => r[4]),
  };
}

/** The region at a point, as an index into the list the table was built from. */
export function regionAt(t: SeedTable, lon: number, lat: number): number {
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

/** The region of every dot in a grid (latitudes and longitudes in degrees). */
export function ownersFor(t: SeedTable, lat: ArrayLike<number>, lon: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(lat.length);
  for (let i = 0; i < lat.length; i++) out[i] = regionAt(t, lon[i], lat[i]);
  return out;
}
