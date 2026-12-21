// The app icon of the Cube drafts pages, drawn as an SVG string from The Ludarium's own shapes (src/lib/brand.ts):
// three choices, three kinds (any, maskable, apple). The build turns the strings into PNG files. No text, no art
// from anyone else. Pure, so it runs in Node tests. Spec: docs/drafts/PAGES.md section 8.1 and owner question 2.
import { MARK_PATH, TILE_PATH } from '../../brand.ts';
import type { IconName } from './app.ts';
import { html } from './html.ts';
import type { Safe } from './html.ts';

/** The brand colors the icons use. One place, so a color change is one edit. */
export const ICON_COLORS = { walnut: '#2B1E16', parchment: '#F6EFE3', felt: '#2F5D50', lamplight: '#E0A23B', stone: '#B9AD9C' } as const;

/** 'any' has a rounded ground; 'maskable' and 'apple' are full squares with the art inside the safe circle. */
export type IconKind = 'any' | 'maskable' | 'apple';

/** Every icon file the build writes under the drafts path. `purpose` is the manifest's; null is not in the manifest. */
export const ICON_FILES: readonly { file: string; size: number; kind: IconKind; purpose: 'any' | 'maskable' | null }[] = [
  { file: 'icon-192.png', size: 192, kind: 'any', purpose: 'any' },
  { file: 'icon-512.png', size: 512, kind: 'any', purpose: 'any' },
  { file: 'icon-maskable-512.png', size: 512, kind: 'maskable', purpose: 'maskable' },
  { file: 'apple-touch-icon.png', size: 180, kind: 'apple', purpose: null },
];

/** A maskable icon keeps its art inside a circle of this radius, as a share of the width. */
export const ICON_SAFE_RADIUS = 0.4;

/** The side of every icon's view box. */
const SIZE = 512;
/** The mark is drawn on a 64 by 64 grid around this point. */
const MID = 32;
/** How far the art reaches from the center on each kind, as a share of the width. Maskable stays well inside the safe circle. */
const REACH: Readonly<Record<IconKind, number>> = { any: 0.38, maskable: 0.36, apple: 0.38 };
/** The corner radius of the 'any' ground, in view box units. */
const GROUND_RADIUS = 112;
/** Which of the six chairs is lit on 'lit-chair': the lower right one, "your seat". Parts 2 to 7 of the mark are the chairs. */
const LIT_CHAIR = 3;

/** Every coordinate pair of a path that uses only absolute M, L, Q and Z. */
function points(path: string): [number, number][] {
  const numbers = (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) out.push([numbers[i], numbers[i + 1]]);
  return out;
}

const TILE_POINTS = points(TILE_PATH);
/** The farthest point of the tile's outline (curve handles included) from the grid's center. */
const TILE_RADIUS = Math.max(...TILE_POINTS.map(([x, y]) => Math.hypot(x - MID, y - MID)));
const TILE_HALF_HEIGHT = Math.max(...TILE_POINTS.map(([, y]) => Math.abs(y - MID)));

const round = (value: number): number => Math.round(value * 100) / 100;

/** The six sharp corners of the tile, the right one first, going clockwise on screen. */
const CORNERS: readonly (readonly [number, number])[] = [
  [MID + TILE_RADIUS, MID],
  [MID + TILE_RADIUS / 2, MID + TILE_HALF_HEIGHT],
  [MID - TILE_RADIUS / 2, MID + TILE_HALF_HEIGHT],
  [MID - TILE_RADIUS, MID],
  [MID - TILE_RADIUS / 2, MID - TILE_HALF_HEIGHT],
  [MID + TILE_RADIUS / 2, MID - TILE_HALF_HEIGHT],
].map(([x, y]) => [round(x), round(y)] as const);

/** One face of the Cube: the center and three corners in a row. */
const face = (first: number): string => `M${MID} ${MID}${[0, 1, 2].map((step) => `L${CORNERS[(first + step) % 6].join(' ')}`).join('')}Z`;
/** The three edges that meet at the near corner of the Cube. */
const SEAMS = [0, 2, 4].map((corner) => `M${MID} ${MID}L${CORNERS[corner].join(' ')}`).join('');
/** A Walnut sheet with the tile cut out of it. It rounds the corners of the faces with no clip path. */
const FRAME = `M1 4H63V60H1Z${TILE_PATH}`;
const CHAIR_PATH = `${MARK_PATH.split('Z')[LIT_CHAIR]}Z`;

/** The art on the 64 grid, with no ground. */
function art(name: IconName): Safe {
  const c = ICON_COLORS;
  if (name === 'cube-tile') {
    return html`<path d="${face(4)}" fill="${c.parchment}"/><path d="${face(2)}" fill="${c.stone}"/><path d="${face(0)}" fill="${c.felt}"/><path d="${SEAMS}" fill="none" stroke="${c.walnut}" stroke-width="1.1"/><path d="${FRAME}" fill="${c.walnut}" fill-rule="evenodd"/>`;
  }
  const mark = html`<path d="${MARK_PATH}" fill="${c.parchment}" fill-rule="evenodd"/>`;
  return name === 'lit-chair' || name === 'felt-seat' ? html`<path d="${CHAIR_PATH}" fill="${c.lamplight}"/>${mark}` : mark;
}

/** The color behind the art: Felt Green for 'felt-seat' ("On the felt"), Walnut for the rest. */
export function iconGround(name: IconName): string {
  return name === 'felt-seat' ? ICON_COLORS.felt : ICON_COLORS.walnut;
}

/** The ground and the art, in view box units. */
function body(name: IconName, kind: IconKind): Safe {
  const scale = round((REACH[kind] * SIZE) / TILE_RADIUS);
  const shift = round(SIZE / 2 - MID * scale);
  const fill = iconGround(name);
  const ground = kind === 'any' ? html`<rect width="${SIZE}" height="${SIZE}" rx="${GROUND_RADIUS}" fill="${fill}"/>` : html`<rect width="${SIZE}" height="${SIZE}" fill="${fill}"/>`;
  return html`${ground}<g transform="translate(${shift} ${shift}) scale(${scale})">${art(name)}</g>`;
}

/** A whole SVG document, viewBox 0 0 512 512, for the PNG maker. */
export function iconSvg(name: IconName, kind: IconKind): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}">${body(name, kind).html}</svg>`;
}

/** The farthest art point from the center, as a share of the width. */
export function iconReach(name: IconName, kind: IconKind): number {
  void name; // Every icon sits inside the same tile.
  return (TILE_RADIUS * round((REACH[kind] * SIZE) / TILE_RADIUS)) / SIZE;
}

/** The icon as inline SVG, for the gallery and the install sheet. `label` is its accessible name. */
export function iconPicture(name: IconName, label: string): Safe {
  return html`<svg class="dr-i-icon" viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="${label}" focusable="false">${body(name, 'any')}</svg>`;
}
