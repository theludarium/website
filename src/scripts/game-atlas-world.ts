// The Game Atlas past Earth: drawing a world once the viewer lands on it.
//
// On the journey each world is one more dotted sphere (game-atlas-space.ts).
// Up close it becomes the globe: every dot is drawn, each belongs to a region,
// and the region under the pointer or the open card turns felt green. Region
// names sit on the world like labels in an atlas. Saturn and Uranus keep their
// rings, and the Sun its glow, and those can be picked too. This file only
// draws and measures; game-atlas.ts holds the state and the cards.

import { ALPHAS, BANDS, ringDots, viewOf, type RingDots, type WorldGrid } from './game-atlas-space';
import { NO_REGION, ringAt, type Shape } from '@/lib/game-atlas-world-geo';

export interface WorldGame {
  slug: string;
  name: string;
  /** Missing for traditional games, which have no publication year. */
  year?: number;
  by: string;
  type: string;
  about: string;
  href?: string;
  linkLabel?: string;
}
export interface WorldRegion extends Shape {
  slug: string;
  name: string;
  focus: [number, number];
  zoom: number;
  summary: string;
  picks: { slug: string; why: string }[];
}
export interface WorldPayload {
  id: string;
  name: string;
  place: string;
  regionWord: string;
  intro: string;
  note: string;
  regions: WorldRegion[];
  games: Record<string, WorldGame>;
}

// Where the world is on screen and which way it faces.
export interface WorldPose {
  x: number;
  y: number;
  R: number;
  lon: number; // degrees, the longitude facing the viewer
  lat: number;
  roll: number; // radians
}

const DEG = Math.PI / 180;

export interface WorldLook {
  id: string; // which world: its shades and rings come from the journey's own view of it
  sphere: string;
  rim: string;
  dark: boolean;
  highlight: string; // the lit region
  extra: number; // 0..1, how far the close-up shade has faded in
  hot: number; // region under the pointer, or -1
  sel: number; // region with its card open, or -1
}

// The Sun's corona, as rows of dots that thin out with distance.
const HALO_FROM = 1.07;
const HALO_STEP = 0.045;
const HALO_ROWS = 8;
let haloCache: { x: Float32Array; y: Float32Array; row: Uint8Array } | null = null;
function haloDots() {
  if (haloCache) return haloCache;
  const xs: number[] = [];
  const ys: number[] = [];
  const rows: number[] = [];
  for (let k = 0; k < HALO_ROWS; k++) {
    const r = HALO_FROM + k * HALO_STEP;
    const count = Math.round((2 * Math.PI * r) / (0.034 * (1 + k * 0.22)));
    const offset = (k % 2) * (Math.PI / count);
    for (let j = 0; j < count; j++) {
      const a = offset + (j / count) * 2 * Math.PI;
      xs.push(r * Math.cos(a));
      ys.push(r * Math.sin(a));
      rows.push(k);
    }
  }
  haloCache = { x: Float32Array.from(xs), y: Float32Array.from(ys), row: Uint8Array.from(rows) };
  return haloCache;
}

export function drawWorld(ctx: CanvasRenderingContext2D, g: WorldGrid, tone: Uint8Array, owner: Uint8Array | null, regions: WorldRegion[], p: WorldPose, look: WorldLook) {
  const v = viewOf(look.id);
  const size = Math.max(1.2, Math.min(9, p.R * 0.0153));
  const half = size / 2;
  const round = size > 3;
  // Dot shades by tone, light ground to dark. On the journey the lightest ground
  // (light page) or the darkest (dark page) has no dots; up close it gets the
  // world's close-up shade, so every region can light up.
  const shades = look.dark ? [...v.shades, v.near[1]] : [v.near[0], ...v.shades];
  const extraTone = look.dark ? 3 : 0;
  const litRing = [look.hot, look.sel].filter((i) => i >= 0 && regions[i]?.ring).map((i) => regions[i].ring!);
  const litHalo = [look.hot, look.sel].some((i) => i >= 0 && regions[i]?.halo);
  const sinB = Math.sin(p.lat * DEG);
  const ring = v.rings && p.R > 12 ? ringDots(look.id, v.rings) : null;
  const ringSize = Math.max(1, size * 0.7);

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.roll);
  ctx.globalAlpha = 1;

  if (look.id === 'sun') {
    // Lamplight spilling past the edge, as on the journey, then the corona's dots.
    const glow = ctx.createRadialGradient(0, 0, p.R * 0.95, 0, 0, p.R * 1.5);
    glow.addColorStop(0, 'rgba(224,162,59,0.3)');
    glow.addColorStop(1, 'rgba(224,162,59,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, p.R * 1.5, 0, Math.PI * 2);
    ctx.fill();
    if (look.extra > 0) {
      const h = haloDots();
      const paths = Array.from({ length: HALO_ROWS }, () => new Path2D());
      const hs = Math.max(1, size * 0.75);
      for (let i = 0; i < h.x.length; i++) {
        const px = p.R * h.x[i];
        const py = p.R * h.y[i];
        const path = paths[h.row[i]];
        path.moveTo(px + hs / 2, py);
        path.arc(px, py, hs / 2, 0, Math.PI * 2);
      }
      ctx.fillStyle = litHalo ? look.highlight : v.shades[1];
      for (let k = 0; k < HALO_ROWS; k++) {
        ctx.globalAlpha = look.extra * (litHalo ? 0.95 - k * 0.09 : 0.6 - k * 0.07);
        ctx.fill(paths[k]);
      }
      ctx.globalAlpha = 1;
    }
  }

  if (ring) drawRingHalf(ctx, ring, p.R, sinB, ringSize, v.shades, litRing, look.highlight, false);

  ctx.beginPath();
  ctx.arc(0, 0, p.R, 0, Math.PI * 2);
  ctx.fillStyle = look.sphere;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = look.rim;
  ctx.stroke();

  const sl0 = sinB;
  const cl0 = Math.cos(p.lat * DEG);
  const sL = Math.sin(p.lon * DEG);
  const cL = Math.cos(p.lon * DEG);
  // Paths: [kind][band]; kinds 0..3 are the tones, 4 is the lit region.
  const paths: Path2D[][] = [0, 1, 2, 3, 4].map(() => BANDS.map(() => new Path2D()));
  const lit = owner && (look.hot >= 0 || look.sel >= 0);
  for (let i = 0; i < g.n; i++) {
    const cd = g.cosLon[i] * cL + g.sinLon[i] * sL;
    const facing = sl0 * g.sinLat[i] + cl0 * g.cosLat[i] * cd;
    if (facing <= 0) continue;
    const sd = g.sinLon[i] * cL - g.cosLon[i] * sL;
    const px = p.R * g.cosLat[i] * sd;
    const py = -p.R * (cl0 * g.sinLat[i] - sl0 * g.cosLat[i] * cd);
    const kind = lit && owner![i] !== NO_REGION && (owner![i] === look.hot || owner![i] === look.sel) ? 4 : tone[i];
    const path = paths[kind][facing < BANDS[0] ? 0 : facing < BANDS[1] ? 1 : 2];
    if (round) {
      path.moveTo(px + half, py);
      path.arc(px, py, half, 0, Math.PI * 2);
    } else path.rect(px - half, py - half, size, size);
  }
  for (let k = 0; k < 5; k++) {
    const a = k === extraTone ? look.extra : 1;
    if (a <= 0) continue;
    ctx.fillStyle = k === 4 ? look.highlight : shades[k];
    for (let b = 0; b < BANDS.length; b++) {
      ctx.globalAlpha = a * ALPHAS[b];
      ctx.fill(paths[k][b]);
    }
  }
  ctx.globalAlpha = 1;
  if (ring) drawRingHalf(ctx, ring, p.R, sinB, ringSize, v.shades, litRing, look.highlight, true);
  ctx.restore();
}

// Half of a ring: the far half goes down before the world (and hides behind it),
// the near half after. Dots inside a lit ring region take the highlight.
function drawRingHalf(ctx: CanvasRenderingContext2D, ring: RingDots, R: number, sinB: number, size: number, shades: [string, string, string], lit: [number, number][], highlight: string, front: boolean) {
  const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
  const half = size / 2;
  const round = size > 2.2;
  for (let i = 0; i < ring.x.length; i++) {
    const s = ring.s[i];
    if (s > 0 !== front) continue;
    const px = R * ring.x[i];
    const py = R * s * sinB;
    if (!front && px * px + py * py < R * R) continue;
    let k: number = ring.shade[i];
    if (lit.length) {
      const r = Math.hypot(ring.x[i], s);
      if (lit.some((b) => r >= b[0] - 0.02 && r <= b[1] + 0.02)) k = 3;
    }
    const p = paths[k];
    if (round) {
      p.moveTo(px + half, py);
      p.arc(px, py, half, 0, Math.PI * 2);
    } else p.rect(px - half, py - half, size, size);
  }
  ctx.globalAlpha = 1;
  for (let s = 0; s < 4; s++) {
    ctx.fillStyle = s === 3 ? highlight : shades[s];
    ctx.fill(paths[s]);
  }
}

// Screen point -> [east longitude, latitude] on the world, or null off it.
// Ignores roll: nothing is picked while the world is still settling.
export function worldPoint(px: number, py: number, p: WorldPose): [number, number] | null {
  const x = (px - p.x) / p.R;
  const y = (p.y - py) / p.R;
  const rho = Math.hypot(x, y);
  if (rho > 1) return null;
  const c = Math.asin(rho);
  const sc = Math.sin(c);
  const cc = Math.cos(c);
  const sl0 = Math.sin(p.lat * DEG);
  const cl0 = Math.cos(p.lat * DEG);
  const lat = rho === 0 ? p.lat * DEG : Math.asin(cc * sl0 + (y * sc * cl0) / rho);
  const lon = p.lon * DEG + Math.atan2(x * sc, rho * cc * cl0 - y * sc * sl0);
  return [((lon / DEG + 540) % 360) - 180, lat / DEG];
}

// Screen point -> the ring or halo region under it, for a point off the world's
// face, or -1. A finger is wider than a thin ring, so the point gets some slack.
export function ringPoint(px: number, py: number, regions: WorldRegion[], p: WorldPose): number {
  const x = (px - p.x) / p.R;
  const y = (py - p.y) / p.R;
  const rho = Math.hypot(x, y);
  if (rho <= 1) return -1;
  const halo = ringAt(regions, 'halo', rho);
  if (halo >= 0) return halo;
  if (!regions.some((r) => r.ring)) return -1;
  // In the ring plane the screen's up and down are squeezed by the tilt.
  const squeeze = Math.max(0.04, Math.abs(Math.sin(p.lat * DEG)));
  const slack = 9 / p.R;
  for (const dy of [0, slack, -slack]) {
    const i = ringAt(regions, 'ring', Math.hypot(x, (y + dy) / squeeze));
    if (i >= 0) return i;
  }
  return -1;
}

export interface LabelLook {
  ink: string;
  plate: string; // behind the text, so it reads over the dots
  lit: string; // text color for the lit region
  font: string; // font-family
  alpha: number;
  first: number[]; // regions whose names must show (open card, under the pointer)
  width: number;
  height: number;
}

// Where a region's name can go on screen, best spot first, and how squarely
// each spot faces the viewer (1 is dead centre). A belt runs all the way round,
// so its name rides the middle of the face; a ring's name sits out on the ring.
function labelSpots(r: WorldRegion, p: WorldPose): { x: number; y: number; facing: number }[] {
  const sl0 = Math.sin(p.lat * DEG);
  const cl0 = Math.cos(p.lat * DEG);
  if (r.ring) {
    const mid = (r.ring[0] + r.ring[1]) / 2;
    // Left first: on a wide screen the cards cover the right-hand side.
    return [
      { x: p.x - p.R * mid, y: p.y, facing: 1 },
      { x: p.x + p.R * mid, y: p.y, facing: 1 },
      { x: p.x, y: p.y + p.R * mid * sl0, facing: 1 },
    ];
  }
  if (r.halo) {
    const mid = (r.halo[0] + r.halo[1]) / 2;
    const d = p.R * mid * Math.SQRT1_2;
    return [
      { x: p.x - d, y: p.y - d, facing: 1 },
      { x: p.x + d, y: p.y - d, facing: 1 },
      { x: p.x, y: p.y - p.R * mid, facing: 1 },
      { x: p.x - d, y: p.y + d, facing: 1 },
    ];
  }
  const lat = r.band ? (r.band[0] + r.band[1]) / 2 : r.focus[1];
  const dl = r.band ? 0 : (r.focus[0] - p.lon) * DEG;
  const sa = Math.sin(lat * DEG);
  const ca = Math.cos(lat * DEG);
  return [{ x: p.x + p.R * ca * Math.sin(dl), y: p.y - p.R * (cl0 * sa - sl0 * ca * Math.cos(dl)), facing: sl0 * sa + cl0 * ca * Math.cos(dl) }];
}

// Region names. Earlier regions win the space; a name that would overlap one
// already placed waits for a closer zoom.
export function drawWorldLabels(ctx: CanvasRenderingContext2D, regions: WorldRegion[], p: WorldPose, look: LabelLook) {
  if (look.alpha <= 0 || p.R < 60) return;
  const px = Math.max(10, Math.min(13, p.R / 26));
  const spaced = 'letterSpacing' in ctx;
  ctx.save();
  ctx.font = `600 ${px}px ${look.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (spaced) (ctx as unknown as { letterSpacing: string }).letterSpacing = '0.06em';
  const placed: [number, number, number, number][] = [];
  const order = [...look.first.filter((i) => i >= 0), ...regions.map((_, i) => i).filter((i) => !look.first.includes(i))];
  for (const i of order) {
    const must = look.first.includes(i);
    const text = regions[i].name.toUpperCase();
    const w = ctx.measureText(text).width + px * 1.3;
    const h = px * 1.9;
    for (const spot of labelSpots(regions[i], p)) {
      if (spot.facing < (must ? 0.1 : 0.32)) continue;
      const box: [number, number, number, number] = [spot.x - w / 2, spot.y - h / 2, w, h];
      if (box[0] < 4 || box[1] < 4 || box[0] + w > look.width - 4 || box[1] + h > look.height - 4) continue;
      if (!must && placed.some((b) => box[0] < b[0] + b[2] + 6 && b[0] < box[0] + w + 6 && box[1] < b[1] + b[3] + 4 && b[1] < box[1] + h + 4)) continue;
      placed.push(box);
      const a = look.alpha * (must ? 1 : Math.min(1, (spot.facing - 0.22) / 0.3));
      ctx.globalAlpha = a * 0.86;
      ctx.fillStyle = look.plate;
      ctx.beginPath();
      ctx.roundRect(box[0], box[1], w, h, h / 2);
      ctx.fill();
      ctx.globalAlpha = a;
      ctx.fillStyle = must ? look.lit : look.ink;
      ctx.fillText(text, spot.x + (spaced ? px * 0.03 : 0), spot.y + px * 0.06);
      break;
    }
  }
  ctx.restore();
}
