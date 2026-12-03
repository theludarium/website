// Builds the paid Stacking Set Maker Pack (Lemon Squeezy): laser and CNC files (SVG, DXF),
// 3D print files (STL), and giant yard-set patterns (poster PDF and SVG), zipped.
//   node tools/print-and-play/stacking-set/maker.mjs
// Writes dist-maker/ and ludarium-stacking-set-maker-pack.zip next to this file (both gitignored),
// plus a store image at src/assets/stacking-set/maker-pack.jpg. Upload the zip to the
// Lemon Squeezy product after a rebuild. The shapes come from pieces.mjs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { printPdf } from '../print-pdf.mjs';
import { BASE, DIFFICULTY, PIECES, ROUND } from './pieces.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const OUT = path.join(HERE, 'dist-maker');
const ZIP = path.join(HERE, 'ludarium-stacking-set-maker-pack.zip');
const STORE_IMG = path.join(ROOT, 'src/assets/stacking-set/maker-pack.jpg');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MM = 25.4;
const THICK = 0.75; // inches, profile pieces
const GIANT = { scale: 3, thick: 1.5 };
const C = { walnut: '#2B1E16', parchment: '#F6EFE3', felt: '#2F5D50', lamp: '#E0A23B', stone: '#B9AD9C' };
const TIER_FILL = { easy: '#E4EDE8', tricky: '#F6EFE3', nasty: '#F7E6C6' };
const font = fs.readFileSync(path.join(ROOT, 'node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2')).toString('base64');

fs.rmSync(OUT, { recursive: true, force: true });
for (const d of ['laser-svg', 'cnc-dxf', '3d-print-stl', 'giant-yard-set']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

// ---------- Path flattening (M H V L A C Z, absolute) into closed polylines ----------
function flatten(d, seg = 48) {
  const toks = d.match(/[MHVLACZ]|-?\d*\.?\d+(?:e-?\d+)?/gi);
  const loops = [];
  let cur = null;
  let x = 0;
  let y = 0;
  let i = 0;
  const num = () => parseFloat(toks[i++]);
  while (i < toks.length) {
    const cmd = toks[i++];
    if (cmd === 'M') {
      x = num();
      y = num();
      cur = [[x, y]];
      loops.push(cur);
    } else if (cmd === 'H') {
      x = num();
      cur.push([x, y]);
    } else if (cmd === 'V') {
      y = num();
      cur.push([x, y]);
    } else if (cmd === 'L') {
      x = num();
      y = num();
      cur.push([x, y]);
    } else if (cmd === 'C') {
      const [x1, y1, x2, y2, x3, y3] = [num(), num(), num(), num(), num(), num()];
      const x0 = x;
      const y0 = y;
      for (let k = 1; k <= seg / 2; k++) {
        const t = k / (seg / 2);
        const u = 1 - t;
        cur.push([u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]);
      }
      x = x3;
      y = y3;
    } else if (cmd === 'A') {
      const [rx0, ry0, , large, sweep, x2, y2] = [num(), num(), num(), num(), num(), num(), num()];
      // endpoint to center parameterization (no rotation used in our shapes)
      let rx = Math.abs(rx0);
      let ry = Math.abs(ry0);
      const dx = (x - x2) / 2;
      const dy = (y - y2) / 2;
      let lam = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
      if (lam > 1) {
        rx *= Math.sqrt(lam);
        ry *= Math.sqrt(lam);
      }
      const sign = large === sweep ? -1 : 1;
      const num2 = rx * rx * ry * ry - rx * rx * dy * dy - ry * ry * dx * dx;
      const co = sign * Math.sqrt(Math.max(0, num2 / (rx * rx * dy * dy + ry * ry * dx * dx)));
      const cxp = (co * rx * dy) / ry;
      const cyp = (-co * ry * dx) / rx;
      const cx = cxp + (x + x2) / 2;
      const cy = cyp + (y + y2) / 2;
      const ang = (ux, uy, vx, vy) => {
        const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        return a;
      };
      const t1 = ang(1, 0, (dx - cxp) / rx, (dy - cyp) / ry);
      let dt = ang((dx - cxp) / rx, (dy - cyp) / ry, (-dx - cxp) / rx, (-dy - cyp) / ry);
      if (!sweep && dt > 0) dt -= 2 * Math.PI;
      if (sweep && dt < 0) dt += 2 * Math.PI;
      const n = Math.max(8, Math.ceil((Math.abs(dt) / (2 * Math.PI)) * seg * 2));
      for (let k = 1; k <= n; k++) {
        const t = t1 + (dt * k) / n;
        cur.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
      }
      x = x2;
      y = y2;
    } else if (cmd === 'Z') {
      const [fx, fy] = cur[0];
      const [lx, ly] = cur.at(-1);
      if (Math.hypot(fx - lx, fy - ly) < 1e-6) cur.pop();
      x = fx;
      y = fy;
    }
  }
  return loops;
}
const area = (pts) => pts.reduce((s, [x1, y1], k) => {
  const [x2, y2] = pts[(k + 1) % pts.length];
  return s + x1 * y2 - x2 * y1;
}, 0) / 2;

// ---------- Ear clipping for simple polygons ----------
function earcut(pts) {
  const idx = pts.map((_, k) => k);
  if (area(pts) < 0) idx.reverse();
  const tris = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p, a, b, c) => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 100000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k + idx.length - 1) % idx.length];
      const ib = idx[k];
      const ic = idx[(k + 1) % idx.length];
      const [a, b, c] = [pts[ia], pts[ib], pts[ic]];
      if (cross(a, b, c) <= 1e-12) continue;
      if (idx.some((j) => j !== ia && j !== ib && j !== ic && inside(pts[j], a, b, c))) continue;
      tris.push([ia, ib, ic]);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) throw new Error('earcut failed');
  }
  tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

// ---------- STL ----------
function stl(name, tris) {
  let s = `solid ${name}\n`;
  for (const [a, b, c] of tris) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    s += ` facet normal ${(n[0] / l).toFixed(6)} ${(n[1] / l).toFixed(6)} ${(n[2] / l).toFixed(6)}\n  outer loop\n`;
    for (const p of [a, b, c]) s += `   vertex ${p[0].toFixed(4)} ${p[1].toFixed(4)} ${p[2].toFixed(4)}\n`;
    s += '  endloop\n endfacet\n';
  }
  return s + `endsolid ${name}\n`;
}
// Extrude a profile (inches, y down) to millimeters, y up, z = thickness.
function extrude(loops, h) {
  const conv = (pts) => pts.map(([x, y]) => [x * MM, -y * MM]);
  const ls = loops.map(conv).map((p) => (area(p) < 0 ? p.reverse() : p)); // all CCW
  const H = h * MM;
  const tris = [];
  const wall = (pts, outward) => {
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k];
      const b = pts[(k + 1) % pts.length];
      const q = [[a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], H], [a[0], a[1], H]];
      if (outward) tris.push([q[0], q[1], q[2]], [q[0], q[2], q[3]]);
      else tris.push([q[0], q[2], q[1]], [q[0], q[3], q[2]]);
    }
  };
  if (ls.length === 1) {
    const p = ls[0];
    for (const [a, b, c] of earcut(p)) {
      tris.push([[...p[a], H], [...p[b], H], [...p[c], H]]);
      tris.push([[...p[a], 0], [...p[c], 0], [...p[b], 0]]);
    }
    wall(p, true);
  } else {
    // ring: outer and inner circles with the same point count, joined as a strip
    const [outer, inner] = ls.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
    if (outer.length !== inner.length) throw new Error('ring loops must match');
    // align inner start to nearest outer start
    let best = 0;
    let bd = Infinity;
    inner.forEach((p, k) => {
      const dd = Math.hypot(p[0] - outer[0][0], p[1] - outer[0][1]);
      if (dd < bd) {
        bd = dd;
        best = k;
      }
    });
    const inn = [...inner.slice(best), ...inner.slice(0, best)];
    for (let k = 0; k < outer.length; k++) {
      const o1 = outer[k];
      const o2 = outer[(k + 1) % outer.length];
      const i1 = inn[k];
      const i2 = inn[(k + 1) % inn.length];
      tris.push([[...o1, H], [...o2, H], [...i2, H]], [[...o1, H], [...i2, H], [...i1, H]]);
      tris.push([[...o1, 0], [...i2, 0], [...o2, 0]], [[...o1, 0], [...i1, 0], [...i2, 0]]);
    }
    wall(outer, true);
    wall(inn, false);
  }
  return tris;
}
// Solids of revolution around z: profile is [[r, z], ...] in mm from bottom to top.
function lathe(profile, n = 64) {
  const tris = [];
  for (let k = 0; k < profile.length - 1; k++) {
    const [r1, z1] = profile[k];
    const [r2, z2] = profile[k + 1];
    for (let j = 0; j < n; j++) {
      const a1 = (2 * Math.PI * j) / n;
      const a2 = (2 * Math.PI * (j + 1)) / n;
      const p = (r, z, a) => [r * Math.cos(a), r * Math.sin(a), z];
      const A = p(r1, z1, a1), B = p(r1, z1, a2), Cc = p(r2, z2, a2), D = p(r2, z2, a1);
      if (r1 > 1e-9) tris.push([A, B, Cc]);
      if (r2 > 1e-9) tris.push([A, Cc, D]);
    }
  }
  return tris;
}
const box = (w, d, h) => extrude([[[0, 0], [w, 0], [w, d], [0, d]]], h);

// ---------- SVG and DXF writers ----------
const svgPiece = (p, scale = 1) => {
  const W = p.w * scale;
  const H = p.h * scale;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${H}in" viewBox="0 0 ${p.w} ${p.h}">
  <title>${p.name} (${DIFFICULTY[p.difficulty].label}) - The Ludarium stacking set${scale !== 1 ? ', giant' : ''}</title>
  <path d="${p.path}" fill="none" stroke="#FF0000" stroke-width="${0.001 / scale}" fill-rule="evenodd"/>
</svg>
`;
};
function dxf(loops, scale = 1) {
  // R12 POLYLINE entities in millimeters, y flipped so the piece is upright.
  let s = '0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n';
  for (const pts of loops) {
    s += '0\nPOLYLINE\n8\nCUT\n66\n1\n70\n1\n';
    for (const [x, y] of pts) s += `0\nVERTEX\n8\nCUT\n10\n${(x * MM * scale).toFixed(4)}\n20\n${(-y * MM * scale).toFixed(4)}\n30\n0.0\n`;
    s += '0\nSEQEND\n';
  }
  return s + '0\nENDSEC\n0\nEOF\n';
}

// ---------- Write per-piece files ----------
const all = [BASE, ...PIECES];
for (const p of all) {
  const loops = flatten(p.path);
  fs.writeFileSync(path.join(OUT, 'laser-svg', `${p.id}.svg`), svgPiece(p));
  fs.writeFileSync(path.join(OUT, 'cnc-dxf', `${p.id}.dxf`), dxf(loops));
  const tris = p.id === 'base' ? box(3.5, 3.5, 1.5) : extrude(loops, THICK);
  fs.writeFileSync(path.join(OUT, '3d-print-stl', `${p.id}.stl`), stl(p.id, tris));
}
// Round pieces as STL (mm).
const r = (inch) => (inch * MM) / 2;
const sphere = (d, n = 32, stretchTop = 1) => {
  const prof = [];
  for (let k = 0; k <= n; k++) {
    const t = -Math.PI / 2 + (Math.PI * k) / n;
    const z = Math.sin(t) * r(d) * (t > 0 ? stretchTop : 1);
    prof.push([Math.cos(t) * r(d), z + r(d)]);
  }
  return lathe(prof);
};
const round = {
  column: lathe([[0, 0], [r(1), 0], [r(1), 3 * MM], [0, 3 * MM]]),
  drum: lathe([[0, 0], [r(1.5), 0], [r(1.5), 1 * MM], [0, 1 * MM]]),
  cube: box(1.5, 1.5, 1.5),
  ball: sphere(1.25),
  egg: sphere(1.75, 40, 1.45), // about 1 3/4 inches wide and 2 1/8 inches tall
};
for (const [id, tris] of Object.entries(round)) fs.writeFileSync(path.join(OUT, '3d-print-stl', `${id}.stl`), stl(id, tris));

// ---------- Nested sheets for laser and CNC (all profile pieces, 0.25 inch gaps) ----------
function nest(items, maxW, gap) {
  const sorted = [...items].sort((a, b) => b.h - a.h);
  const placed = [];
  let x = gap;
  let y = gap;
  let rowH = 0;
  for (const p of sorted) {
    if (x + p.w + gap > maxW) {
      x = gap;
      y += rowH + gap;
      rowH = 0;
    }
    placed.push({ p, x, y });
    x += p.w + gap;
    rowH = Math.max(rowH, p.h);
  }
  return { placed, w: maxW, h: y + rowH + gap };
}
const sheet = nest(PIECES, 24, 0.25);
fs.writeFileSync(
  path.join(OUT, 'laser-svg', '_all-pieces-24in-wide.svg'),
  `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${sheet.w}in" height="${sheet.h}in" viewBox="0 0 ${sheet.w} ${sheet.h}">
  <title>All 24 profile pieces, The Ludarium stacking set. Red hairline = cut.</title>
${sheet.placed.map(({ p, x, y }) => `  <path transform="translate(${x} ${y})" d="${p.path}" fill="none" stroke="#FF0000" stroke-width="0.001" fill-rule="evenodd"><title>${p.name}</title></path>`).join('\n')}
</svg>
`,
);
fs.writeFileSync(
  path.join(OUT, 'cnc-dxf', '_all-pieces-24in-wide.dxf'),
  dxf(sheet.placed.flatMap(({ p, x, y }) => flatten(p.path).map((l) => l.map(([a, b]) => [a + x, b + y])))),
);

// ---------- Giant yard set ----------
for (const p of all) {
  fs.writeFileSync(path.join(OUT, 'giant-yard-set', `${p.id}-giant.svg`), svgPiece(p, GIANT.scale));
  fs.writeFileSync(path.join(OUT, 'giant-yard-set', `${p.id}-giant.dxf`), dxf(flatten(p.path), GIANT.scale));
}
// Poster sheets, 24 x 36 inches, for a copy shop's engineering or poster printer.
const S = GIANT.scale;
const posterItems = PIECES.map((p) => ({ ...p, w: p.w * S + 0.6, h: p.h * S + 0.9 }));
const posters = [];
{
  let left = [...posterItems].sort((a, b) => b.h - a.h);
  while (left.length) {
    const page = [];
    let x = 0;
    let y = 0;
    let rowH = 0;
    const AW = 22;
    const AH = 32.5;
    const rest = [];
    for (const it of left) {
      let px = x;
      let py = y;
      let rh = rowH;
      if (px + it.w > AW) {
        px = 0;
        py = y + rowH;
        rh = 0;
      }
      if (py + it.h > AH) {
        rest.push(it);
        continue;
      }
      page.push({ it, x: px, y: py });
      x = px + it.w;
      y = py;
      rowH = Math.max(rh, it.h);
    }
    posters.push(page);
    left = rest;
  }
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const posterHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Fraunces'; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 100 900; }
@page { size: 24in 36in; margin: 0; }
body { margin: 0; font-family: system-ui, sans-serif; color: ${C.walnut}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 24in; height: 36in; padding: 1in; box-sizing: border-box; position: relative; page-break-after: always; }
.page:last-child { page-break-after: auto; }
h1 { font-family: 'Fraunces', serif; font-size: 40pt; margin: 0 0 0.1in; }
p { font-size: 16pt; margin: 0 0 0.4in; }
svg.sheet { position: absolute; left: 1in; top: 2.5in; }
.ruler { position: absolute; right: 1in; top: 1in; }
</style></head><body>
${posters
  .map(
    (page, i) => `<section class="page"><h1>Giant yard set &middot; sheet ${i + 1} of ${posters.length}</h1>
<p>Print at 100% on 24 x 36 inch paper. Patterns are 3 times full size. Trace onto 2x lumber (1 1/2 inches thick). The 6 inch bar must measure 6 inches.</p>
<svg class="ruler" width="6in" height="0.6in" viewBox="0 0 6 0.6"><rect x="0" y="0.1" width="6" height="0.25" fill="${C.felt}"/>${[0, 1, 2, 3, 4, 5, 6].map((k) => `<line x1="${k}" y1="0" x2="${k}" y2="0.45" stroke="${C.walnut}" stroke-width="0.02"/>`).join('')}<text x="3" y="0.58" text-anchor="middle" font-size="0.15">6 inches</text></svg>
<svg class="sheet" width="22in" height="32.5in" viewBox="0 0 22 32.5">${page
      .map(
        ({ it, x, y }) => `<g transform="translate(${x + 0.3} ${y + 0.2})"><g transform="scale(${S})"><path d="${it.path}" fill="${TIER_FILL[it.difficulty]}" fill-rule="evenodd" stroke="${C.walnut}" stroke-width="${0.03 / S}"/></g><text x="${(it.w - 0.6) / 2}" y="${it.h - 0.35}" text-anchor="middle" font-family="Fraunces, serif" font-weight="650" font-size="0.32">${esc(it.name)} (${DIFFICULTY[it.difficulty].label})</text></g>`,
      )
      .join('')}</svg></section>`,
  )
  .join('')}
</body></html>`;
const posterHtmlPath = path.join(OUT, 'giant-yard-set', '_posters.html');
fs.writeFileSync(posterHtmlPath, posterHtml);
const posterResult = await printPdf(posterHtmlPath, path.join(OUT, 'giant-yard-set', 'giant-patterns-24x36.pdf'));
fs.rmSync(posterHtmlPath);

// ---------- README ----------
const rows = [...PIECES.map((p) => `${p.id.padEnd(11)} ${p.name.padEnd(11)} ${DIFFICULTY[p.difficulty].label.padEnd(7)} ${(p.w * MM).toFixed(1)} x ${(p.h * MM).toFixed(1)} mm`)];
fs.writeFileSync(
  path.join(OUT, 'README.txt'),
  `THE LUDARIUM STACKING SET: MAKER PACK
theludarium.com/stacking-set/

Thank you for buying the maker pack. It holds digital files for the 24 profile
pieces of The Ludarium stacking set, a Bandu-style balance and bidding game, plus
the base block and five round pieces, and plans for a giant yard version.

WHAT IS INSIDE
  laser-svg/       One SVG per piece at full size (inches), plus _all-pieces-24in-wide.svg,
                   every profile piece nested on one sheet. Red hairline = cut.
  cnc-dxf/         The same shapes as DXF (millimeters, layer CUT), plus a nested sheet.
  3d-print-stl/    One STL per piece in millimeters: 24 profile pieces at 19.05 mm
                   (3/4 inch) thick, the base block, and the column, drum, cube, ball, and egg.
  giant-yard-set/  Every piece at 3 times full size as SVG and DXF, and
                   giant-patterns-24x36.pdf (${posterResult.pages} poster sheets) to print at a copy shop.

LASER AND CNC
  - Profile pieces are meant to be cut from 3/4 inch (19 mm) stock. Many hobby lasers cut
    only 1/4 inch (6 mm). For those, cut each shape from 1/4 inch plywood three times and
    glue the layers into one piece, or play with thin pieces (the game gets much harder).
  - Check kerf and set your cutter to cut on the outside of the line.
  - Ring: the hole is part of the shape (cut it first).

3D PRINTING
  - Print each profile piece lying flat. 20 to 40 percent infill gives a weight close to wood.
  - Print every piece with the same material and infill so weight is fair across the set.
  - Light prints slide more than wood. A matte filament or light sanding helps.

GIANT YARD SET
  - Scale: 3 times full size. Cut profile pieces from 2x10 or 2x12 lumber (1 1/2 inches
    thick); every giant piece fits within a 2x12. Giant base blocks: a 10 1/2 inch square
    of 2x12, one per player. Round pieces: a 3 inch dowel or a fence post offcut, and
    playground balls or large craft balls.
  - Print the poster PDF at 100% on 24 x 36 inch paper and check the 6 inch bar.
  - Sand every edge round. Giant pieces are heavy: play on grass, keep towers apart,
    and stand back when one falls.
  - Full guide: theludarium.com/articles/giant-yard-stacking-game/

PIECES (profile size at full scale)
${rows.join('\n')}
Base block: 88.9 x 88.9 x 38.1 mm (a 3 1/2 inch length of 2x4)

LICENSE
  Make as many sets as you like for yourself, your family, your classroom, your club,
  or as gifts. Please do not share, upload, or resell these files. If you would like to
  sell finished sets, write to hello@theludarium.com and ask first.

  The shapes are original designs by The Ludarium. Bandu and Bausack are trademarks of
  their owners. The Ludarium is not affiliated with either.

Rules, build guides, and the free paper templates: theludarium.com/stacking-set/
`,
);

// ---------- Zip ----------
fs.rmSync(ZIP, { force: true });
execFileSync('zip', ['-rq', ZIP, '.', '-x', '.*'], { cwd: OUT });
const zkb = Math.round(fs.statSync(ZIP).size / 1024);
console.log(`${path.relative(ROOT, ZIP)}: ${zkb} KB; giant posters ${posterResult.pages} pages`);

// ---------- Store image (1600 x 1200) ----------
const imgHtml = path.join(OUT, '..', 'store-image.html');
const lineup = PIECES.filter((_, k) => k % 2 === 0).slice(0, 10);
fs.writeFileSync(
  imgHtml,
  `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Fraunces'; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 100 900; }
body { margin: 0; width: 1600px; height: 1200px; background: ${C.parchment}; color: ${C.walnut}; font-family: system-ui, sans-serif; display: flex; flex-direction: column; justify-content: center; align-items: center; }
.eyebrow { letter-spacing: 0.18em; text-transform: uppercase; font-weight: 700; color: ${C.felt}; font-size: 26px; }
h1 { font-family: 'Fraunces', serif; font-size: 104px; margin: 10px 0 0; line-height: 1; text-align: center; }
p { font-size: 34px; margin: 22px 0 46px; }
.chips { display: flex; gap: 18px; margin-top: 46px; }
.chip { background: ${C.walnut}; color: ${C.parchment}; border-radius: 999px; padding: 14px 28px; font-size: 28px; font-weight: 600; }
</style></head><body>
<div class="eyebrow">The Ludarium Stacking Set</div>
<h1>Maker Pack</h1>
<p>24 original pieces for a Bandu-style balance game</p>
<svg width="1400" height="300" viewBox="0 0 28 6">${(() => {
    const pick = ['stairs', 'bridge', 'roof', 'ring', 'fir-tree', 'crescent', 'bolt', 'hourglass', 'hook'].map((id) => PIECES.find((p) => p.id === id));
    const gapU = 0.35;
    const s = Math.min(1.25, (27.2 - gapU * (pick.length - 1)) / pick.reduce((t, p) => t + p.w, 0));
    let x = (28 - (pick.reduce((t, p) => t + p.w * s, 0) + gapU * (pick.length - 1))) / 2;
    const fill = { easy: '#E4EDE8', tricky: '#FFFFFF', nasty: '#F7E6C6' };
    return pick
      .map((p) => {
        const g = `<g transform="translate(${x} ${5.6 - p.h * s}) scale(${s})"><path d="${p.path}" fill="${fill[p.difficulty]}" fill-rule="evenodd" stroke="${C.walnut}" stroke-width="${0.06 / s}"/></g>`;
        x += p.w * s + gapU;
        return g;
      })
      .join('');
  })()}</svg>
<div class="chips"><span class="chip">Laser SVG</span><span class="chip">CNC DXF</span><span class="chip">3D print STL</span><span class="chip">Giant yard set</span></div>
</body></html>`,
);
fs.mkdirSync(path.dirname(STORE_IMG), { recursive: true });
const png = path.join(OUT, '..', 'store-image.png');
execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--screenshot=${png}`, '--window-size=1600,1200', `file://${imgHtml}`], { stdio: 'ignore' });
execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', png, '--out', STORE_IMG], { stdio: 'ignore' });
fs.rmSync(imgHtml);
fs.rmSync(png);
console.log(path.relative(ROOT, STORE_IMG));
void lineup;
