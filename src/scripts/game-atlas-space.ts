// The Game Atlas: what lies past the globe.
//
// Zooming out past the smallest Earth keeps going. Each stop is a world that
// drifts in from the edge, holds while its card shows, then shrinks toward the
// vanishing point as the next one arrives. `t` is how far past the globe's
// normal minimum zoom the viewer has gone, in log-zoom units.
//
// The worlds are drawn the way the Earth is: a plain sphere with a stipple of
// dots. Each dot carries one of four tones from /world/planets.bin, which
// scripts/game-atlas-planets.mjs samples from public-domain NASA maps, so the
// Moon shows its seas, Mars its dark plains, Jupiter its belts and Red Spot.

export interface Stop {
  id: string;
  eyebrow: string;
  title: string;
  text: string;
  size: number; // share of the short side at rest
  cta?: { href: string; label: string };
}

export const STOPS: Stop[] = [
  { id: 'moon', eyebrow: 'The Moon', title: 'Future Lunar Ludarium Lounge', text: "Gravity here is about a sixth of Earth's, so every dice roll takes its time landing.", size: 0.17 },
  { id: 'mars', eyebrow: 'Mars', title: 'Future Mars Ludarium Lounge', text: 'A day on Mars runs about 40 minutes longer than ours. That is time for one more round.', size: 0.19 },
  { id: 'jupiter', eyebrow: 'Jupiter', title: 'Future Jupiter Ludarium Lounge', text: 'A day on Jupiter lasts under 10 hours, so game night starts early.', size: 0.27 },
  { id: 'saturn', eyebrow: 'Saturn', title: 'Future Saturn Ludarium Lounge', text: 'Saturn is less dense than water, so the whole lounge practically floats.', size: 0.2 },
  { id: 'uranus', eyebrow: 'Uranus', title: 'Future Uranus Ludarium Lounge', text: 'Uranus spins tipped on its side, so every table here leans a little. And yes, we have heard every joke about the seating.', size: 0.2 },
  { id: 'neptune', eyebrow: 'Neptune', title: 'Future Neptune Ludarium Lounge', text: 'One year on Neptune lasts about 165 Earth years. Long enough to finish the campaign.', size: 0.2 },
  { id: 'venus', eyebrow: 'Venus', title: 'Future Venus Ludarium Lounge', text: 'A day on Venus is longer than its year. Game night has never gone later.', size: 0.2 },
  { id: 'mercury', eyebrow: 'Mercury', title: 'Future Mercury Ludarium Lounge', text: 'A year on Mercury lasts 88 Earth days, so birthday game night comes around four times as often.', size: 0.15 },
  {
    id: 'sun',
    eyebrow: 'End of the line',
    title: 'The first Ludarium Lounge is coming to Indianapolis',
    text: 'That is every planet. For now, the real table is back on Earth.',
    size: 0.27,
    cta: { href: '/lounges/indianapolis/', label: 'Join the Indianapolis waitlist' },
  },
];

// Log-zoom distance between stops, and how far the journey runs.
export const SEG = 0.9;
export const SPACE_END = SEG * STOPS.length + 0.2;

// Short names for the "next stop" line between worlds.
export const PLACES = ['the Moon', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Venus', 'Mercury', 'the Sun'];

// The next stop ahead at `t` (used between stops).
export function nextStop(t: number): number {
  return Math.min(STOPS.length - 1, Math.max(0, Math.floor(t / SEG + 0.34)));
}

// The stop whose card should show at `t`, or -1 between stops.
export function stopAt(t: number): number {
  const k = Math.round(t / SEG) - 1;
  if (k < 0 || k >= STOPS.length) return -1;
  return Math.abs(t / SEG - (k + 1)) < 0.34 ? k : -1;
}


const smooth = (x: number) => x * x * (3 - 2 * x);
const DEG = Math.PI / 180;

export interface Layout {
  width: number;
  height: number;
  cx: number; // the vanishing point (where Earth sits)
  cy: number;
  wide: boolean; // card beside the world rather than under it
}

// The page's own sphere colors, so the worlds sit on the same background as the Earth.
export interface Theme {
  sphere: string;
  rim: string;
  dark: boolean;
}

// Where stop k rests on screen.
export function restFor(k: number, L: Layout): { x: number; y: number } {
  if (!L.wide) return { x: L.width / 2, y: L.height * 0.4 };
  const left = k % 2 === 0;
  return { x: L.width * (left ? 0.3 : 0.7), y: L.height * 0.48 };
}

// Where stop k rests, and how big it is there.
export function restPose(k: number, L: Layout): { x: number; y: number; R: number } {
  return { ...restFor(k, L), R: Math.min(L.width, L.height) * STOPS[k].size };
}

// ---- The dot grid, shared by every world. Keep ROWS and NLON in step with the build script.

const ROWS = 144;
const NLON = 288;
let dots = 0;
let latDeg = new Float32Array(0);
let lonDeg = new Float32Array(0);
let sinLat = new Float32Array(0);
let cosLat = new Float32Array(0);
let sinLon = new Float32Array(0);
let cosLon = new Float32Array(0);
let tones: Uint8Array[] | null = null; // per world, per dot: 0 none .. 3 darkest
let loading = false;

function buildGrid() {
  const lat: number[] = [];
  const lon: number[] = [];
  for (let i = 0; i < ROWS; i++) {
    const a = 90 - (i + 0.5) * (180 / ROWS);
    const count = Math.max(1, Math.round(NLON * Math.cos(a * DEG)));
    for (let j = 0; j < count; j++) {
      lat.push(a * DEG);
      lon.push((-180 + ((j + 0.5) * 360) / count) * DEG);
    }
  }
  dots = lat.length;
  latDeg = Float32Array.from(lat, (a) => a / DEG);
  lonDeg = Float32Array.from(lon, (a) => a / DEG);
  sinLat = Float32Array.from(lat, Math.sin);
  cosLat = Float32Array.from(lat, Math.cos);
  sinLon = Float32Array.from(lon, Math.sin);
  cosLon = Float32Array.from(lon, Math.cos);
}

// Fetch the tones once, the first time the view heads for space.
export function loadWorlds(done: () => void) {
  if (tones || loading) return;
  loading = true;
  fetch('/world/planets.bin')
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.arrayBuffer();
    })
    .then((buf) => {
      buildGrid();
      if (new DataView(buf).getUint32(0, true) !== dots) throw new Error('grid mismatch');
      const per = Math.ceil(dots / 4);
      const bytes = new Uint8Array(buf, 4);
      tones = STOPS.map((_, w) => {
        const out = new Uint8Array(dots);
        for (let k = 0; k < dots; k++) out[k] = (bytes[w * per + (k >> 2)] >> ((k & 3) * 2)) & 3;
        return out;
      });
      done();
    })
    .catch(() => {
      loading = false; // the worlds stay plain spheres; a later zoom tries again
    });
}

// The grid and one world's tones, for a page that wants to draw a world itself
// (once the viewer lands on it). Null until the tones have loaded.
export interface WorldGrid {
  n: number;
  lat: Float32Array; // degrees
  lon: Float32Array;
  sinLat: Float32Array;
  cosLat: Float32Array;
  sinLon: Float32Array;
  cosLon: Float32Array;
}
export function worldGrid(): WorldGrid | null {
  return tones ? { n: dots, lat: latDeg, lon: lonDeg, sinLat, cosLat, sinLon, cosLon } : null;
}
export function worldTones(id: string): Uint8Array | null {
  const k = STOPS.findIndex((s) => s.id === id);
  return tones && k >= 0 ? tones[k] : null;
}

// ---- How each world is seen: three dot shades (light to dark), the tilt of its
// axis toward the viewer, the roll of that axis on screen, and any rings.

export interface RingBand {
  from: number; // in planet radii
  to: number;
  shade: number;
  loose?: number; // dot spacing along a row, as a multiple of the row spacing (1 = packed)
  every?: number; // draw every nth row (1 = all)
}
interface View {
  shades: [string, string, string];
  // Up close every dot is drawn, so the ground the journey leaves bare needs a
  // shade of its own: a lighter one on a light page, a darker one on a dark page.
  near: [light: string, dark: string];
  tilt: number; // degrees
  roll: number; // radians
  lon: number; // starting longitude, degrees
  rings?: RingBand[];
  reach?: number; // how far the world spreads past its own edge, in radii (rings, the Sun's glow)
}

const VIEW: Record<string, View> = {
  moon: { shades: ['#b3aca0', '#8a8378', '#5e584f'], near: ['#d3cec4', '#3f3a34'], tilt: 4, roll: 0, lon: 10 },
  mars: { shades: ['#d59a72', '#b5653d', '#853d22'], near: ['#e4bf9f', '#5f2c18'], tilt: 12, roll: 0.25, lon: -60 },
  jupiter: { shades: ['#d3b58c', '#b0835a', '#845636'], near: ['#e6d3b5', '#5c3a22'], tilt: 3, roll: 0.05, lon: -90 },
  saturn: {
    shades: ['#d6c08f', '#b89b63', '#8f7243'],
    near: ['#e8dbb8', '#664f2c'],
    reach: 2.3,
    tilt: 17,
    roll: -0.22,
    lon: 0,
    // The faint C ring, the bright B ring, the Cassini Division left empty,
    // then the A ring with the thin Encke Gap near its outer edge.
    rings: [
      { from: 1.26, to: 1.5, shade: 0, loose: 1.9, every: 2 },
      { from: 1.53, to: 1.95, shade: 1 },
      { from: 2.03, to: 2.2, shade: 0 },
      { from: 2.235, to: 2.27, shade: 0 },
    ],
  },
  uranus: {
    shades: ['#9fcfd3', '#72b3bb', '#4f949e'],
    near: ['#c4e3e5', '#356e77'],
    reach: 2.05,
    tilt: 24,
    roll: 1.28, // it rolls around the Sun on its side
    lon: 0,
    rings: [
      { from: 1.64, to: 1.64, shade: 0, loose: 2 },
      { from: 1.97, to: 2.0, shade: 1 },
    ],
  },
  neptune: { shades: ['#8aa5db', '#5878c2', '#334d96'], near: ['#b7c8ea', '#22356c'], tilt: -18, roll: 0.3, lon: 30 },
  venus: { shades: ['#dcbd84', '#c0954f', '#946c30'], near: ['#ecd9b2', '#6b4c1f'], tilt: 2, roll: 0, lon: 100 },
  mercury: { shades: ['#b5a99b', '#897d70', '#5d5248'], near: ['#d4cbc0', '#3f3730'], tilt: 0, roll: 0, lon: 0 },
  sun: { shades: ['#f0c672', '#e0a23b', '#c07f1c'], near: ['#f7dfa6', '#8f5c10'], reach: 1.45, tilt: 6, roll: 0.12, lon: 0 },
};

// Ring dots in the ring plane: x across, s toward the viewer, in planet radii.
// Rings are neat concentric rows, each row offset half a step from the last,
// so they read as solid bands with clean edges and gaps.
const RING_STEP = 0.022; // row spacing, in planet radii
export interface RingDots {
  x: Float32Array;
  s: Float32Array;
  shade: Uint8Array;
}
const ringCache = new Map<string, RingDots>();
export function ringDots(id: string, bands: RingBand[]): RingDots {
  let hit = ringCache.get(id);
  if (hit) return hit;
  const xs: number[] = [];
  const ss: number[] = [];
  const sh: number[] = [];
  for (const b of bands) {
    const rows = Math.max(1, Math.round((b.to - b.from) / RING_STEP) + 1);
    for (let k = 0; k < rows; k += b.every ?? 1) {
      const r = rows === 1 ? b.from : b.from + ((b.to - b.from) * k) / (rows - 1);
      const count = Math.round((2 * Math.PI * r) / (RING_STEP * (b.loose ?? 1)));
      const offset = (k % 2) * (Math.PI / count);
      for (let j = 0; j < count; j++) {
        const a = offset + (j / count) * 2 * Math.PI;
        xs.push(r * Math.cos(a));
        ss.push(r * Math.sin(a));
        sh.push(b.shade);
      }
    }
  }
  hit = { x: Float32Array.from(xs), s: Float32Array.from(ss), shade: Uint8Array.from(sh) };
  ringCache.set(id, hit);
  return hit;
}

export const BANDS = [0.12, 0.45, 1.01];
export const ALPHAS = [0.35, 0.65, 1];
const SPIN = 4; // degrees per second

// How a world is seen from the journey: its dot shades, tilt, roll and rings.
export function viewOf(id: string): View {
  return VIEW[id];
}

// The longitude facing the viewer right now. A world keeps turning from wherever
// it was last left (holdSpin), so stepping off a world does not snap it around.
const spinOffset: Record<string, number> = {};
export function spinLon(id: string, now: number): number {
  return VIEW[id].lon + (now / 1000) * SPIN + (spinOffset[id] ?? 0);
}
export function holdSpin(id: string, lon: number, now: number) {
  spinOffset[id] = lon - VIEW[id].lon - (now / 1000) * SPIN;
}

// `skip` leaves one world out (the page is drawing it), `fade` dims the rest.
export function drawSpaceWorlds(ctx: CanvasRenderingContext2D, t: number, L: Layout, theme: Theme, now: number, skip = -1, fade = 1) {
  if (t <= 0) return;
  const short = Math.min(L.width, L.height);
  for (let k = 0; k < STOPS.length; k++) {
    if (k === skip) continue;
    const d = (t - SEG * (k + 1)) / SEG; // -1 arriving, 0 at rest, 1 gone
    if (d <= -1 || d >= 1) continue;
    const rest = restFor(k, L);
    const R0 = short * STOPS[k].size;
    let x: number, y: number, R: number, alpha: number;
    if (d < 0) {
      // Arriving from beyond the edge, a little larger than at rest.
      const e = smooth(-d);
      let dx = rest.x - L.cx;
      let dy = rest.y - L.cy;
      const len = Math.hypot(dx, dy) || 1;
      if (len < 2) {
        dx = 0;
        dy = -1;
      } else {
        dx /= len;
        dy /= len;
      }
      const far = Math.hypot(L.width, L.height) * 0.75;
      x = rest.x + dx * far * e;
      y = rest.y + dy * far * e;
      R = R0 * (1 + 0.7 * e);
      alpha = 1;
    } else {
      // Shrinking toward the vanishing point.
      const e = smooth(d);
      x = rest.x + (L.cx - rest.x) * e;
      y = rest.y + (L.cy - rest.y) * e;
      R = R0 * (1 - 0.88 * e);
      alpha = 1 - e;
    }
    const reach = R * (VIEW[STOPS[k].id].rings ? 2.4 : 1.1);
    if (x + reach < 0 || x - reach > L.width || y + reach < 0 || y - reach > L.height) continue;
    drawWorld(ctx, k, x, y, R, alpha * fade, theme, now);
  }
}

function drawWorld(ctx: CanvasRenderingContext2D, k: number, x: number, y: number, R: number, alpha: number, theme: Theme, now: number) {
  const id = STOPS[k].id;
  const v = VIEW[id];
  // Dot size follows the dot spacing, as on the Earth.
  const size = Math.max(1.2, Math.min(9, R * 0.0153));
  const sinB = Math.sin(v.tilt * DEG);
  const ring = v.rings && R > 12 ? ringDots(id, v.rings) : null;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(v.roll);

  if (id === 'sun') {
    // Lamplight, spilling a little past the edge.
    const glow = ctx.createRadialGradient(0, 0, R * 0.95, 0, 0, R * 1.5);
    glow.addColorStop(0, 'rgba(224,162,59,0.3)');
    glow.addColorStop(1, 'rgba(224,162,59,0)');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const ringSize = Math.max(1, size * 0.7);
  if (ring) drawRing(ctx, ring, R, sinB, ringSize, v.shades, alpha, false);

  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fillStyle = theme.sphere;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = theme.rim;
  ctx.stroke();

  if (tones && R > 6) {
    const tone = tones[k];
    const lon0 = spinLon(id, now) * DEG;
    const sl0 = sinB;
    const cl0 = Math.cos(v.tilt * DEG);
    const sL = Math.sin(lon0);
    const cL = Math.cos(lon0);
    const half = size / 2;
    const round = size > 3;
    // Paths: [shade][band]. On a light sphere the dark ground gets the dots;
    // on a dark sphere the bright ground does.
    const paths: Path2D[][] = [0, 1, 2].map(() => BANDS.map(() => new Path2D()));
    for (let i = 0; i < dots; i++) {
      const tn = tone[i];
      const shade = theme.dark ? (tn === 3 ? -1 : tn) : tn - 1;
      if (shade < 0) continue;
      const cd = cosLon[i] * cL + sinLon[i] * sL;
      const sd = sinLon[i] * cL - cosLon[i] * sL;
      const facing = sl0 * sinLat[i] + cl0 * cosLat[i] * cd;
      if (facing <= 0) continue;
      const px = R * cosLat[i] * sd;
      const py = -R * (cl0 * sinLat[i] - sl0 * cosLat[i] * cd);
      const band = facing < BANDS[0] ? 0 : facing < BANDS[1] ? 1 : 2;
      if (round) {
        paths[shade][band].moveTo(px + half, py);
        paths[shade][band].arc(px, py, half, 0, Math.PI * 2);
      } else paths[shade][band].rect(px - half, py - half, size, size);
    }
    for (let s = 0; s < 3; s++) {
      ctx.fillStyle = v.shades[s];
      for (let b = 0; b < BANDS.length; b++) {
        ctx.globalAlpha = alpha * ALPHAS[b];
        ctx.fill(paths[s][b]);
      }
    }
  }

  if (ring) drawRing(ctx, ring, R, sinB, ringSize, v.shades, alpha, true);
  ctx.restore();
}

// Half of a ring: the far half goes down before the planet (and hides behind it),
// the near half after.
function drawRing(
  ctx: CanvasRenderingContext2D,
  ring: { x: Float32Array; s: Float32Array; shade: Uint8Array },
  R: number,
  sinB: number,
  size: number,
  shades: [string, string, string],
  alpha: number,
  front: boolean,
) {
  const paths = [new Path2D(), new Path2D(), new Path2D()];
  const half = size / 2;
  const round = size > 2.2;
  for (let i = 0; i < ring.x.length; i++) {
    const s = ring.s[i];
    if (s > 0 !== front) continue;
    const px = R * ring.x[i];
    const py = R * s * sinB;
    if (!front && px * px + py * py < R * R) continue;
    const p = paths[ring.shade[i]];
    if (round) {
      p.moveTo(px + half, py);
      p.arc(px, py, half, 0, Math.PI * 2);
    } else p.rect(px - half, py - half, size, size);
  }
  ctx.globalAlpha = alpha;
  for (let s = 0; s < 3; s++) {
    ctx.fillStyle = shades[s];
    ctx.fill(paths[s]);
  }
}
