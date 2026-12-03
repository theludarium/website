// Builds the free stacking set template pack (full-size patterns, cut list, design grid,
// rules card) for the Bandu-style DIY series.
//   node tools/print-and-play/stacking-set/build.mjs
// Writes ludarium-stacking-set-templates.pdf next to this file, plus the piece lineup
// illustration the articles use at public/articles/stacking-set/pieces.svg.
// The PDF is delivered by the Kit form "Offer: Stacking set templates"
// (KIT_OFFER_FORMS['stacking-set'] in src/lib/config.ts), so it never goes in public/.
// Upload the new PDF to that form's incentive after a rebuild.
//
// Every page fits inside both US Letter and A4 (content kept within 7.2 x 9.9 inches),
// so the PDF prints at 100% on either paper. Pages are US Letter.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { printPdf } from '../print-pdf.mjs';
import { BASE, DIFFICULTY, PIECES, ROUND, STOCK } from './pieces.mjs';
import { RULES } from './rules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const OUT_PDF = path.join(HERE, 'ludarium-stacking-set-templates.pdf');
const OUT_HTML = path.join(HERE, 'print.html');
const OUT_SVG = path.join(ROOT, 'public/articles/stacking-set/pieces.svg');

const C = { walnut: '#2B1E16', parchment: '#F6EFE3', felt: '#2F5D50', lamp: '#E0A23B', stone: '#B9AD9C', paper: '#FFFFFF', ink2: '#5b4c3e' };
const TIER_FILL = { easy: '#E4EDE8', tricky: '#F6EFE3', nasty: '#F7E6C6' };
const font = fs.readFileSync(path.join(ROOT, 'node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2')).toString('base64');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmt = (n) => {
  // 2.5 -> 2 1/2, 0.75 -> 3/4, 1.875 -> 1 7/8
  const whole = Math.floor(n + 1e-9);
  const frac = Math.round((n - whole) * 16);
  if (!frac) return `${whole}`;
  const g = (a, b) => (b ? g(b, a % b) : a);
  const d = g(frac, 16);
  const f = `${frac / d}/${16 / d}`;
  return whole ? `${whole} ${f}` : f;
};
const dots = (tier, x, y, r = 0.045) =>
  Array.from({ length: 3 }, (_, i) => `<circle cx="${x + i * r * 2.8}" cy="${y}" r="${r}" fill="${i < DIFFICULTY[tier].dots ? C.walnut : 'none'}" stroke="${C.walnut}" stroke-width="0.012"/>`).join('');

// ---------- One piece at full size ----------
// Solid line is the cut line. The dashed arrow shows grain direction (along the long side).
function pieceSvg(p) {
  const pad = 0.06;
  const labelH = 0.36;
  const W = Math.max(p.w, 1.3) + pad * 2;
  const H = p.h + pad * 2 + labelH;
  const ox = pad + (W - pad * 2 - p.w) / 2;
  const cx = ox + p.w / 2;
  const cy = pad + p.h / 2;
  const along = p.w >= p.h;
  const len = Math.min(along ? p.w : p.h, 1.2) * 0.5;
  const arrow = along
    ? `M${cx - len / 2} ${cy} H${cx + len / 2} M${cx + len / 2 - 0.08} ${cy - 0.05} L${cx + len / 2} ${cy} L${cx + len / 2 - 0.08} ${cy + 0.05}`
    : `M${cx} ${cy + len / 2} V${cy - len / 2} M${cx - 0.05} ${cy - len / 2 + 0.08} L${cx} ${cy - len / 2} L${cx + 0.05} ${cy - len / 2 + 0.08}`;
  return {
    W,
    H,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${H}in" viewBox="0 0 ${W} ${H}">
  <g transform="translate(${ox} ${pad})"><path d="${p.path}" fill="${TIER_FILL[p.difficulty]}" fill-rule="evenodd" stroke="${C.walnut}" stroke-width="0.018" stroke-linejoin="round"/></g>
  <path d="${arrow}" fill="none" stroke="${C.felt}" stroke-width="0.014" stroke-dasharray="${along ? '0.05 0.03' : '0.05 0.03'}" stroke-linecap="round"/>
  <text x="${W / 2}" y="${pad + p.h + 0.2}" text-anchor="middle" style="font: 650 0.13px 'Fraunces', Georgia, serif; fill:${C.walnut}">${esc(p.name)}</text>
  ${dots(p.difficulty, W / 2 - 0.125, pad + p.h + 0.3, 0.032)}
</svg>`,
  };
}

// ---------- Shelf packing onto pages ----------
const AREA_W = 7.2;
const AREA_H = 8.75;
const GAP = 0.22;
function pack(items) {
  // Rows of columns: the tallest item left starts a row; short items stack into
  // columns inside it, so tall and short pieces share a sheet without gaps.
  const left = [...items].sort((a, b) => b.H - a.H || b.W - a.W);
  const pages = [];
  let page = [];
  let y = 0;
  while (left.length) {
    const first = left.find((it) => y + it.H <= AREA_H);
    if (!first) {
      pages.push(page);
      page = [];
      y = 0;
      continue;
    }
    const rowH = first.H;
    const row = [];
    let x = 0;
    while (true) {
      const i = left.findIndex((it) => x + it.W <= AREA_W && it.H <= rowH);
      if (i < 0) break;
      const head = left.splice(i, 1)[0];
      const col = [head];
      let colH = head.H;
      let colW = head.W;
      while (true) {
        const j = left.findIndex((it) => it.W <= AREA_W - x && colH + GAP + it.H <= rowH);
        if (j < 0) break;
        const it = left.splice(j, 1)[0];
        col.push(it);
        colH += GAP + it.H;
        colW = Math.max(colW, it.W);
      }
      row.push(col);
      x += colW + GAP;
    }
    page.push(row);
    y += rowH + GAP;
  }
  if (page.length) pages.push(page);
  return pages;
}

const patternPages = pack(PIECES.map((p) => ({ ...pieceSvg(p), p })));

// ---------- Test square ----------
const testSquare = `<svg xmlns="http://www.w3.org/2000/svg" width="2in" height="1.25in" viewBox="0 0 2 1.25">
  <rect x="0.05" y="0.05" width="1" height="1" fill="none" stroke="${C.walnut}" stroke-width="0.015"/>
  <text x="0.55" y="0.6" text-anchor="middle" style="font: 650 0.13px 'Fraunces', Georgia, serif; fill:${C.walnut}">1 inch</text>
  <text x="1.13" y="0.62" style="font: 0.09px system-ui, sans-serif; fill:${C.ink2}">&#8592; measure</text>
  <rect x="0.05" y="1.1" width="0.984" height="0.04" fill="${C.felt}"/>
  <text x="1.13" y="1.15" style="font: 0.09px system-ui, sans-serif; fill:${C.ink2}">25 mm</text>
</svg>`;

// ---------- Design grid ----------
function gridSvg(cols, rows) {
  const q = 0.25;
  let lines = '';
  for (let i = 0; i <= cols / q; i++) {
    const x = i * q;
    const major = i % 4 === 0;
    lines += `<line x1="${x}" y1="0" x2="${x}" y2="${rows}" stroke="${major ? C.stone : '#E3DCCF'}" stroke-width="${major ? 0.012 : 0.006}"/>`;
  }
  for (let j = 0; j <= rows / q; j++) {
    const y = j * q;
    const major = j % 4 === 0;
    lines += `<line x1="0" y1="${y}" x2="${cols}" y2="${y}" stroke="${major ? C.stone : '#E3DCCF'}" stroke-width="${major ? 0.012 : 0.006}"/>`;
  }
  // the base block's top, for scale
  const base = `<rect x="${cols - 3.5}" y="${rows - 3.5}" width="3.5" height="3.5" fill="none" stroke="${C.felt}" stroke-width="0.016" stroke-dasharray="0.08 0.05"/>
  <text x="${cols - 1.75}" y="${rows - 1.7}" text-anchor="middle" style="font: 650 0.13px 'Fraunces', Georgia, serif; fill:${C.felt}">Base block top</text>
  <text x="${cols - 1.75}" y="${rows - 1.5}" text-anchor="middle" style="font: 0.09px system-ui, sans-serif; fill:${C.felt}">3 1/2 x 3 1/2 inches, for scale</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${cols}in" height="${rows}in" viewBox="-0.01 -0.01 ${cols + 0.02} ${rows + 0.02}">${lines}${base}</svg>`;
}

// ---------- Lineup illustration for the articles ----------
function lineupSvg() {
  const order = ['easy', 'tricky', 'nasty'];
  const s = 0.5; // scale: half size
  const gap = 0.28;
  const maxW = 11;
  let out = '';
  let y = 0.2;
  for (const tier of order) {
    const list = PIECES.filter((p) => p.difficulty === tier);
    out += `<text x="0.2" y="${y + 0.22}" style="font: 650 0.24px 'Fraunces', Georgia, serif; fill:${C.walnut}">${DIFFICULTY[tier].label}</text>`;
    out += dots(tier, 1.25, y + 0.14, 0.06);
    y += 0.45;
    // wrap into rows that fit the width
    const rows = [[]];
    let rx = 0.2;
    for (const p of list) {
      if (rx + p.w * s > maxW - 0.2 && rows.at(-1).length) {
        rows.push([]);
        rx = 0.2;
      }
      rows.at(-1).push(p);
      rx += p.w * s + gap;
    }
    for (const row of rows) {
      let x = 0.2;
      const rowH = Math.max(...row.map((p) => p.h)) * s;
      for (const p of row) {
        out += `<g transform="translate(${x.toFixed(3)} ${(y + rowH - p.h * s).toFixed(3)}) scale(${s})"><path d="${p.path}" fill="${TIER_FILL[tier]}" fill-rule="evenodd" stroke="${C.walnut}" stroke-width="0.04" stroke-linejoin="round"/></g>`;
        x += p.w * s + gap;
      }
      y += rowH + 0.3;
    }
    y += 0.15;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${maxW} ${y.toFixed(3)}" width="${maxW * 100}" height="${Math.round(y * 100)}" role="img" aria-label="The 24 template pieces at half size, in three rows: easy, tricky, and nasty.">
  <rect width="${maxW}" height="${y}" rx="0.3" fill="${C.paper}"/>${out}</svg>`;
}

// ---------- Pages ----------
const page = (body, cls = '') => `<section class="page ${cls}">${body}<footer><span>theludarium.com/articles/make-your-own-bandu-game</span><span>Free for personal use. Original designs by The Ludarium.</span></footer></section>`;

const cutRows = [
  { name: BASE.name, tier: 'easy', stock: '2x4', size: '3 1/2 x 3 1/2 x 1 1/2', qty: 'One per player' },
  ...PIECES.map((p) => ({ name: p.name, tier: p.difficulty, stock: '3/4 board', size: `${fmt(p.w)} x ${fmt(p.h)}`, qty: '1', note: p.note })),
  ...ROUND.map((r) => ({ name: r.name, tier: r.difficulty, stock: '', size: r.how, qty: '1' })),
];

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>The Ludarium stacking set: templates</title>
<style>
@font-face { font-family: 'Fraunces'; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 100 900; }
@page { size: 8.5in 11in; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: ${C.paper}; color: ${C.walnut}; font: 10pt/1.4 system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 8.5in; height: 11in; padding: 0.55in 0.65in 0.68in; position: relative; overflow: hidden; page-break-after: always; display: flex; flex-direction: column; }
.page:last-child { page-break-after: auto; }
h1, h2, h3 { font-family: 'Fraunces', Georgia, serif; font-weight: 650; margin: 0; line-height: 1.1; }
h1 { font-size: 30pt; letter-spacing: -0.01em; }
h2 { font-size: 17pt; margin-bottom: 0.08in; }
h3 { font-size: 12pt; margin: 0.12in 0 0.04in; }
p { margin: 0 0 0.07in; }
ol, ul { margin: 0 0 0.06in; padding-left: 1.15em; }
li { margin: 0 0 0.035in; }
.eyebrow { font-size: 8.5pt; letter-spacing: 0.14em; text-transform: uppercase; color: ${C.felt}; font-weight: 700; margin-bottom: 0.06in; }
.lede { font-family: 'Fraunces', Georgia, serif; font-size: 12pt; line-height: 1.32; margin: 0.06in 0 0.12in; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 0.3in; }
.box { border: 1.2pt solid ${C.walnut}; border-radius: 0.14in; padding: 0.12in 0.16in; }
.note { font-size: 8.5pt; color: ${C.ink2}; }
.tiers { display: grid; gap: 0.06in; margin: 0.04in 0; }
.tiers div { display: flex; gap: 0.1in; align-items: center; font-size: 9pt; }
.patterns { display: flex; flex-direction: column; gap: ${GAP}in; margin-top: 0.1in; }
.patterns .row { display: flex; gap: ${GAP}in; align-items: flex-start; }
.patterns .col { display: flex; flex-direction: column; gap: ${GAP}in; }
table { border-collapse: collapse; width: 100%; font-size: 8pt; }
td:nth-child(2), td:nth-child(3) { white-space: nowrap; }
th, td { text-align: left; padding: 0.022in 0.06in; border-bottom: 0.6pt solid ${C.stone}; vertical-align: top; }
th { font-family: 'Fraunces', Georgia, serif; font-weight: 650; font-size: 9pt; border-bottom: 1.2pt solid ${C.walnut}; }
.card { border: 1.5pt solid ${C.walnut}; border-radius: 0.18in; padding: 0.22in 0.26in; width: 5.5in; margin: 0.15in auto 0; }
.card ol { font-size: 10pt; }
.center { flex: 1; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 0.12in; }
footer { position: absolute; left: 0.65in; right: 0.65in; bottom: 0.32in; font-size: 7.5pt; color: #6b5d4f; display: flex; justify-content: space-between; gap: 0.3in; white-space: nowrap; }
</style></head><body>
${page(`
  <p class="eyebrow">Free templates &middot; The Ludarium</p>
  <h1>The Ludarium Stacking Set</h1>
  <p class="lede">Full-size patterns for 24 wooden pieces, plus a cut list, a blank grid for drawing your own, and the rules on one card. Make a Bandu-style balance game for your table.</p>
  <div class="cols">
    <div>
      <h2>Print it right</h2>
      <ol>
        <li>Print every page at <strong>100%</strong> or "actual size." Never "fit to page."</li>
        <li>Measure the square below. It should be exactly 1 inch (about 25 mm). If it is not, check your print settings and print again.</li>
      </ol>
      ${testSquare}
      <h2 style="margin-top:0.14in">What you need</h2>
      <ul>
        <li>${esc(STOCK.board)}</li>
        <li>${esc(STOCK.base)}, one base block per player</li>
        <li>A short length of 1 inch and 1 1/2 inch dowel</li>
        <li>A craft-store wood ball and wooden egg (optional)</li>
        <li>Glue stick or spray adhesive, sandpaper (120 and 220 grit)</li>
        <li>A coping saw, scroll saw, or band saw, and a drill</li>
        <li>Dried beans for bidding, and a cloth bag for the pieces</li>
      </ul>
    </div>
    <div>
      <h2>Cut it clean</h2>
      <ol>
        <li>Cut the patterns apart, leaving a little paper around each line.</li>
        <li>Glue each pattern to the board so the dashed green arrow runs <strong>along the grain</strong>. Long, thin pieces break if the grain runs across them.</li>
        <li>Drill any holes first (the ring), then cut just outside the solid line.</li>
        <li>Sand to the line. Round every edge and point a little so no piece is sharp.</li>
        <li>Peel off the paper. A little mineral spirits lifts stubborn glue.</li>
        <li>Finish with beeswax, a food-safe oil, or nothing at all.</li>
      </ol>
      <h2 style="margin-top:0.14in">How hard is each piece?</h2>
      <div class="tiers">
        ${['easy', 'tricky', 'nasty'].map((t) => `<div><svg width="0.4in" height="0.16in" viewBox="0 0 0.4 0.16">${dots(t, 0.07, 0.08, 0.045)}</svg><span><strong>${DIFFICULTY[t].label}.</strong> ${esc(DIFFICULTY[t].blurb)}</span></div>`).join('')}
      </div>
      <p class="note" style="margin-top:0.1in">Every set plays best with a mix: about a third of each. Shapes are original Ludarium designs, not copies of any published game's pieces.</p>
    </div>
  </div>
  <div class="box" style="margin-top:auto"><p style="margin:0"><strong>Safety first.</strong> Wear eye protection, clamp small parts instead of holding them near a blade, and keep finished pieces away from children under 3. Some pieces are small enough to be a choking hazard.</p></div>
`)}
${patternPages
  .map(
    (rows, i) =>
      page(`
  <p class="eyebrow">Patterns &middot; sheet ${i + 1} of ${patternPages.length}</p>
  <h2>Trace onto 3/4 inch board</h2>
  <p class="note">Solid line: cut. Dashed arrow: grain direction. Dots: difficulty. Every pattern is full size.</p>
  <div class="patterns">${rows.map((row) => `<div class="row">${row.map((col) => `<div class="col">${col.map((it) => it.svg).join('')}</div>`).join('')}</div>`).join('')}</div>
`),
  )
  .join('')}
${page(`
  <p class="eyebrow">Cut list</p>
  <h2>Every piece in the set</h2>
  <p class="note">Sizes are in inches, width x height of the profile. Profile pieces are all 3/4 inch thick. One 8 foot 1x4 makes the whole set with room for mistakes.</p>
  <table>
    <thead><tr><th>Piece</th><th>Difficulty</th><th>From</th><th>Size or how</th><th>Qty</th></tr></thead>
    <tbody>${cutRows
      .map(
        (r) => `<tr><td><strong>${esc(r.name)}</strong></td><td>${DIFFICULTY[r.tier].label}</td><td>${esc(r.stock)}</td><td>${esc(r.size)}${r.note ? `<br><span class="note">${esc(r.note)}</span>` : ''}</td><td>${esc(r.qty)}</td></tr>`,
      )
      .join('')}</tbody>
  </table>
`)}
${page(`
  <p class="eyebrow">Design your own</p>
  <h2>Draw a new piece</h2>
  <p class="note">Each small square is 1/4 inch; each bold square is 1 inch. Keep pieces between about 1 and 5 inches across, and no smaller than a ping pong ball. Cut it from cardboard first and test it on a tower before you cut wood.</p>
  <div class="center">${gridSvg(7, 8)}</div>
`)}
${page(`
  <p class="eyebrow">The rules on one card</p>
  <h2>How to play</h2>
  <div class="card">
    <h3 style="margin-top:0">${esc(RULES.title)}</h3>
    <p class="note">${esc(RULES.players)}</p>
    <ol>${RULES.steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    <p class="note" style="margin:0.08in 0 0">${esc(RULES.more)}</p>
  </div>
  <div class="card" style="margin-top:0.25in">
    <h3 style="margin-top:0">Quick variants</h3>
    <ul>${RULES.variants.map((s) => `<li>${s}</li>`).join('')}</ul>
  </div>
  <p class="note" style="margin-top:auto">${esc(RULES.trademark)}</p>
`)}
</body></html>`;

fs.writeFileSync(OUT_HTML, html);
fs.mkdirSync(path.dirname(OUT_SVG), { recursive: true });
fs.writeFileSync(OUT_SVG, lineupSvg());
const { pages, kb } = await printPdf(OUT_HTML, OUT_PDF);
console.log(`${path.relative(ROOT, OUT_PDF)}: ${pages} pages, ${kb} KB (${patternPages.length} pattern sheets)`);
console.log(`${path.relative(ROOT, OUT_SVG)}`);
