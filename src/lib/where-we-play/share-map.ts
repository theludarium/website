// The shareable member map: one circle per zip code, sized by how many members
// live there, drawn on OpenStreetMap tiles into a PNG the admin can post.
// No street addresses, cross streets, or single-member points ever reach it.
import type { Point } from './engine.ts';

export interface ZipCount extends Point {
  zip: string;
  count: number;
}

/** Members per zip, at each zip's center. Zips with no known center are left out. */
export function countByZip(zips: string[], centroid: (zip: string) => Point | null): ZipCount[] {
  const counts = new Map<string, number>();
  for (const zip of zips) counts.set(zip, (counts.get(zip) ?? 0) + 1);
  const out: ZipCount[] = [];
  for (const [zip, count] of counts) {
    const point = centroid(zip);
    if (point) out.push({ zip, count, lat: point.lat, lng: point.lng });
  }
  return out.sort((a, b) => b.count - a.count || a.zip.localeCompare(b.zip));
}

const TILE = 256;

/** Web Mercator pixel position at a zoom level. */
export function project(p: Point, zoom: number): { x: number; y: number } {
  const size = TILE * 2 ** zoom;
  const sin = Math.sin((p.lat * Math.PI) / 180);
  return {
    x: ((p.lng + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}

/**
 * The deepest zoom (between minZoom and maxZoom, fractions allowed) at which
 * every point fits in a width by height box. Pixel spans double with each
 * zoom step, so the answer comes straight from the spans at zoom 0.
 */
export function fitZoom(points: Point[], width: number, height: number, maxZoom = 12, minZoom = 7): number {
  const xs = points.map((p) => project(p, 0).x);
  const ys = points.map((p) => project(p, 0).y);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const fit = Math.min(spanX ? Math.log2(width / spanX) : Infinity, spanY ? Math.log2(height / spanY) : Infinity);
  return Math.max(minZoom, Math.min(maxZoom, fit));
}

/** Circle radius in pixels: area grows with the count, so 4 members read as twice as wide as 1. */
export const circleRadius = (count: number, base = 11) => Math.round(base * Math.sqrt(count));

export interface ShareMapOptions {
  title: string;
  subtitle: string;
  footer: string;
  width?: number;
  height?: number;
  colors?: { ink: string; paper: string; dot: string; dotEdge: string; label: string };
  fonts?: { heading: string; body: string };
}

/**
 * Loads a tile as an ImageBitmap through a CORS fetch. A plain <img> could be
 * served from the browser's image cache, filled earlier by the admin's Leaflet
 * map without CORS, and that taints the canvas so it can no longer be exported.
 */
const loadTile = async (url: string): Promise<ImageBitmap | null> => {
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) return null;
    return await createImageBitmap(await res.blob());
  } catch {
    return null;
  }
};

/** Draws the map into a canvas. Resolves once every tile has loaded or failed. */
export async function drawShareMap(zips: ZipCount[], opts: ShareMapOptions): Promise<HTMLCanvasElement> {
  const W = opts.width ?? 1600;
  const H = opts.height ?? 1000;
  const c = opts.colors ?? { ink: '#2B1E16', paper: '#F6EFE3', dot: '#2F5D50', dotEdge: '#F6EFE3', label: '#F6EFE3' };
  const f = opts.fonts ?? { heading: 'Georgia, serif', body: 'system-ui, sans-serif' };
  const HEADER = 150;
  const FOOTER = 56;
  const mapH = H - HEADER - FOOTER;
  const pad = 70 + circleRadius(Math.max(1, ...zips.map((z) => z.count)));

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = c.paper;
  ctx.fillRect(0, 0, W, H);

  // Frame the dots, with a little more room than they need.
  // Tiles come at whole zooms; draw the next one up, shrunk to the fractional fit.
  const fit = fitZoom(zips, W - 2 * pad, mapH - 2 * pad);
  const zoom = Math.ceil(fit);
  const scale = 2 ** (fit - zoom);
  const T = TILE * scale;
  const at = (p: Point) => {
    const q = project(p, zoom);
    return { x: q.x * scale, y: q.y * scale };
  };
  const xs = zips.map((z) => at(z).x);
  const ys = zips.map((z) => at(z).y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const left = cx - W / 2;
  const top = cy - mapH / 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, HEADER, W, mapH);
  ctx.clip();
  const n = 2 ** zoom;
  const jobs: Promise<void>[] = [];
  for (let tx = Math.floor(left / T); tx <= Math.floor((left + W) / T); tx++) {
    for (let ty = Math.floor(top / T); ty <= Math.floor((top + mapH) / T); ty++) {
      if (ty < 0 || ty >= n) continue;
      const wx = ((tx % n) + n) % n;
      const dx = tx * T - left;
      const dy = HEADER + ty * T - top;
      jobs.push(
        loadTile(`https://tile.openstreetmap.org/${zoom}/${wx}/${ty}.png`).then((img) => {
          // A hair of overlap hides seams between scaled tiles.
          if (img) ctx.drawImage(img, dx, dy, T + 0.5, T + 0.5);
        }),
      );
    }
  }
  await Promise.all(jobs);
  // Soften the basemap so the circles carry the picture.
  ctx.fillStyle = 'rgba(246, 239, 227, 0.45)';
  ctx.fillRect(0, HEADER, W, mapH);

  // Biggest first, so small circles stay visible on top.
  for (const z of [...zips].sort((a, b) => b.count - a.count)) {
    const p = at(z);
    const x = p.x - left;
    const y = HEADER + p.y - top;
    const r = circleRadius(z.count);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = c.dot;
    ctx.globalAlpha = 0.82;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 3;
    ctx.strokeStyle = c.dotEdge;
    ctx.stroke();
    if (z.count > 1) {
      ctx.fillStyle = c.label;
      ctx.font = `700 ${Math.max(15, Math.min(30, r * 0.8))}px ${f.body}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(z.count), x, y + 1);
    }
  }
  ctx.restore();

  // Header and footer bands.
  ctx.fillStyle = c.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 54px ${f.heading}`;
  ctx.fillText(opts.title, 56, 82);
  ctx.font = `400 26px ${f.body}`;
  ctx.fillStyle = c.ink;
  ctx.globalAlpha = 0.75;
  ctx.fillText(opts.subtitle, 58, 124);
  ctx.globalAlpha = 1;
  ctx.font = `600 22px ${f.body}`;
  ctx.fillText(opts.footer, 56, H - 20);
  ctx.textAlign = 'right';
  ctx.font = `400 16px ${f.body}`;
  ctx.globalAlpha = 0.7;
  ctx.fillText('Map data © OpenStreetMap contributors', W - 40, H - 22);
  ctx.globalAlpha = 1;
  return canvas;
}
