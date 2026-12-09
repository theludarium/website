// The Game Atlas on Mars: drawing the planet once the viewer lands on it.
//
// On the journey Mars is one more dotted world (game-atlas-space.ts). Up close
// it becomes the globe: every dot is drawn, each belongs to a region, and the
// region under the pointer or the open card turns felt green. Region names sit
// on the planet like labels in an atlas. This file only draws and measures;
// game-atlas.ts holds the state and the cards.

import { ALPHAS, BANDS, type WorldGrid } from './game-atlas-space';

export interface MarsGame {
  slug: string;
  name: string;
  year: number;
  by: string;
  type: string;
  about: string;
  href?: string;
  linkLabel?: string;
}
export interface MarsRegion {
  slug: string;
  name: string;
  focus: [number, number];
  zoom: number;
  seeds: [number, number, number?][];
  summary: string;
  picks: { slug: string; why: string }[];
}
export interface MarsPayload {
  regions: MarsRegion[];
  games: Record<string, MarsGame>;
}

// Where Mars is on screen and which way it faces.
export interface MarsPose {
  x: number;
  y: number;
  R: number;
  lon: number; // degrees, the longitude facing the viewer
  lat: number;
  roll: number; // radians
}

const DEG = Math.PI / 180;

// Dot shades by tone, light ground to dark. On the journey the lightest ground
// (light page) or the darkest (dark page) has no dots; up close it gets the
// fourth shade, so every region can light up.
const LIGHT = ['#e4bf9f', '#d59a72', '#b5653d', '#853d22'];
const DARK = ['#d59a72', '#b5653d', '#853d22', '#5f2c18'];

export interface MarsLook {
  sphere: string;
  rim: string;
  dark: boolean;
  highlight: string; // the lit region
  extra: number; // 0..1, how far the fourth shade has faded in
  hot: number; // region under the pointer, or -1
  sel: number; // region with its card open, or -1
}

export function drawMars(ctx: CanvasRenderingContext2D, g: WorldGrid, tone: Uint8Array, owner: Uint8Array | null, p: MarsPose, look: MarsLook) {
  const size = Math.max(1.2, Math.min(9, p.R * 0.0153));
  const half = size / 2;
  const round = size > 3;
  const shades = look.dark ? DARK : LIGHT;
  const extraTone = look.dark ? 3 : 0;

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.roll);
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(0, 0, p.R, 0, Math.PI * 2);
  ctx.fillStyle = look.sphere;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = look.rim;
  ctx.stroke();

  const sl0 = Math.sin(p.lat * DEG);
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
    const kind = lit && (owner![i] === look.hot || owner![i] === look.sel) ? 4 : tone[i];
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
  ctx.restore();
}

// Screen point -> [east longitude, latitude] on Mars, or null off the planet.
// Ignores roll: nothing is picked while Mars is still settling.
export function marsPoint(px: number, py: number, p: MarsPose): [number, number] | null {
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

// Region names, placed at each region's focus. Earlier regions win the space;
// a name that would overlap one already placed waits for a closer zoom.
export function drawMarsLabels(ctx: CanvasRenderingContext2D, regions: MarsRegion[], p: MarsPose, look: LabelLook) {
  if (look.alpha <= 0 || p.R < 90) return;
  const px = Math.max(10, Math.min(13, p.R / 26));
  const spaced = 'letterSpacing' in ctx;
  ctx.save();
  ctx.font = `600 ${px}px ${look.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (spaced) (ctx as unknown as { letterSpacing: string }).letterSpacing = '0.06em';
  const sl0 = Math.sin(p.lat * DEG);
  const cl0 = Math.cos(p.lat * DEG);
  const placed: [number, number, number, number][] = [];
  const order = [...look.first.filter((i) => i >= 0), ...regions.map((_, i) => i).filter((i) => !look.first.includes(i))];
  for (const i of order) {
    const [lon, lat] = regions[i].focus;
    const dl = (lon - p.lon) * DEG;
    const sa = Math.sin(lat * DEG);
    const ca = Math.cos(lat * DEG);
    const facing = sl0 * sa + cl0 * ca * Math.cos(dl);
    const must = look.first.includes(i);
    if (facing < (must ? 0.1 : 0.32)) continue;
    const x = p.x + p.R * ca * Math.sin(dl);
    const y = p.y - p.R * (cl0 * sa - sl0 * ca * Math.cos(dl));
    const text = regions[i].name.toUpperCase();
    const w = ctx.measureText(text).width + px * 1.3;
    const h = px * 1.9;
    const box: [number, number, number, number] = [x - w / 2, y - h / 2, w, h];
    if (box[0] < 4 || box[1] < 4 || box[0] + w > look.width - 4 || box[1] + h > look.height - 4) continue;
    if (!must && placed.some((b) => box[0] < b[0] + b[2] + 6 && b[0] < box[0] + w + 6 && box[1] < b[1] + b[3] + 4 && b[1] < box[1] + h + 4)) continue;
    placed.push(box);
    const a = look.alpha * (must ? 1 : Math.min(1, (facing - 0.22) / 0.3));
    ctx.globalAlpha = a * 0.86;
    ctx.fillStyle = look.plate;
    ctx.beginPath();
    ctx.roundRect(box[0], box[1], w, h, h / 2);
    ctx.fill();
    ctx.globalAlpha = a;
    ctx.fillStyle = must ? look.lit : look.ink;
    ctx.fillText(text, x + (spaced ? px * 0.03 : 0), y + px * 0.06);
  }
  ctx.restore();
}
