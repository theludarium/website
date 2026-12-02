// Merges The Game Atlas research files into src/data/game-atlas.json.
//
//   node scripts/game-atlas-data.mjs
//
// Inputs:
//   docs/game-atlas/research/<iso2>.json   one per country (method: docs/game-atlas/RESEARCH.md)
//   src/data/game-atlas-links.json         { "<game slug>": { "href": "/...", "label": "..." } }
//
// Checks as it goes: every pick has a source, no em dashes, ranks run 1 to n,
// and every link points at a page that exists in src/content or src/pages.

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';

// Country picks for the globe: slug, ISO numeric id (world-atlas), where to turn, how far to zoom.
const COUNTRIES = {
  IN: { slug: 'india', numericId: '356', focus: [79, 22], zoom: 2.2 },
  CN: { slug: 'china', numericId: '156', focus: [104, 35], zoom: 1.8 },
  US: { slug: 'united-states', numericId: '840', focus: [-98, 39], zoom: 1.8 },
  ID: { slug: 'indonesia', numericId: '360', focus: [118, -2], zoom: 2 },
  PK: { slug: 'pakistan', numericId: '586', focus: [69, 30], zoom: 2.8 },
  NG: { slug: 'nigeria', numericId: '566', focus: [8, 9.5], zoom: 3 },
  BR: { slug: 'brazil', numericId: '076', focus: [-52, -11], zoom: 1.8 },
  BD: { slug: 'bangladesh', numericId: '050', focus: [90, 23.7], zoom: 4 },
  RU: { slug: 'russia', numericId: '643', focus: [80, 60], zoom: 1.4 },
  ET: { slug: 'ethiopia', numericId: '231', focus: [39.5, 9], zoom: 3 },
  MX: { slug: 'mexico', numericId: '484', focus: [-102, 23.5], zoom: 2.4 },
  JP: { slug: 'japan', numericId: '392', focus: [138, 37], zoom: 3 },
  EG: { slug: 'egypt', numericId: '818', focus: [30, 26.5], zoom: 3 },
  PH: { slug: 'philippines', numericId: '608', focus: [122, 12], zoom: 3.2 },
  VN: { slug: 'vietnam', numericId: '704', focus: [106, 16], zoom: 3.2 },
  IR: { slug: 'iran', numericId: '364', focus: [53, 32.5], zoom: 2.8 },
  TR: { slug: 'turkey', numericId: '792', focus: [35, 39], zoom: 3.2 },
  DE: { slug: 'germany', numericId: '276', focus: [10.4, 51], zoom: 4 },
  TH: { slug: 'thailand', numericId: '764', focus: [101, 15], zoom: 3.4 },
  GB: { slug: 'united-kingdom', numericId: '826', focus: [-2.5, 54], zoom: 3.8 },
  FR: { slug: 'france', numericId: '250', focus: [2.5, 46.5], zoom: 3.8 },
  ZA: { slug: 'south-africa', numericId: '710', focus: [24, -29], zoom: 3 },
  IT: { slug: 'italy', numericId: '380', focus: [12.5, 42.5], zoom: 3.8 },
  KE: { slug: 'kenya', numericId: '404', focus: [38, 0.5], zoom: 3.6 },
  CO: { slug: 'colombia', numericId: '170', focus: [-73.5, 4], zoom: 3 },
  KR: { slug: 'south-korea', numericId: '410', focus: [127.8, 36.3], zoom: 5 },
  ES: { slug: 'spain', numericId: '724', focus: [-3.7, 40.2], zoom: 3.8 },
  CA: { slug: 'canada', numericId: '124', focus: [-100, 58], zoom: 1.6 },
  PL: { slug: 'poland', numericId: '616', focus: [19.4, 52], zoom: 4.4 },
  AU: { slug: 'australia', numericId: '036', focus: [134, -25], zoom: 2 },
  // Wave 2 (research pending; a country appears only once its research file exists)
  CD: { slug: 'dr-congo', numericId: '180', focus: [23, -2.5], zoom: 2.6 },
  TZ: { slug: 'tanzania', numericId: '834', focus: [35, -6.3], zoom: 3.2 },
  MM: { slug: 'myanmar', numericId: '104', focus: [96, 20], zoom: 3.2 },
  SD: { slug: 'sudan', numericId: '729', focus: [30, 15], zoom: 2.8 },
  // Wave 3
  AR: { slug: 'argentina', numericId: '032', focus: [-64, -36], zoom: 2 },
  NL: { slug: 'netherlands', numericId: '528', focus: [5.3, 52.2], zoom: 6 },
  UA: { slug: 'ukraine', numericId: '804', focus: [31, 49], zoom: 3.4 },
  SA: { slug: 'saudi-arabia', numericId: '682', focus: [45, 24], zoom: 2.6 },
  MY: { slug: 'malaysia', numericId: '458', focus: [109, 4], zoom: 3.2 },
  PE: { slug: 'peru', numericId: '604', focus: [-75, -9.5], zoom: 2.8 },
  // Wave 4
  DZ: { slug: 'algeria', numericId: '012', focus: [2.6, 28], zoom: 2.4 },
  MA: { slug: 'morocco', numericId: '504', focus: [-6.5, 31.5], zoom: 3.4 },
  IQ: { slug: 'iraq', numericId: '368', focus: [43.8, 33], zoom: 3.6 },
  UZ: { slug: 'uzbekistan', numericId: '860', focus: [63.5, 41.5], zoom: 3.6 },
  GH: { slug: 'ghana', numericId: '288', focus: [-1.2, 7.9], zoom: 4.4 },
  VE: { slug: 'venezuela', numericId: '862', focus: [-66.2, 7.1], zoom: 3.2 },
  // Wave 5
  NP: { slug: 'nepal', numericId: '524', focus: [84, 28.3], zoom: 5 },
  LK: { slug: 'sri-lanka', numericId: '144', focus: [80.7, 7.8], zoom: 6 },
  CI: { slug: 'ivory-coast', numericId: '384', focus: [-5.6, 7.6], zoom: 4.4 },
  CM: { slug: 'cameroon', numericId: '120', focus: [12.5, 6], zoom: 3.8 },
  CL: { slug: 'chile', numericId: '152', focus: [-71, -33], zoom: 2.4 },
  KZ: { slug: 'kazakhstan', numericId: '398', focus: [67, 48], zoom: 2.4 },
  // Wave 6
  RO: { slug: 'romania', numericId: '642', focus: [25, 45.8], zoom: 4.6 },
  GR: { slug: 'greece', numericId: '300', focus: [23, 39], zoom: 5 },
  EC: { slug: 'ecuador', numericId: '218', focus: [-78.5, -1.5], zoom: 4.6 },
  GT: { slug: 'guatemala', numericId: '320', focus: [-90.4, 15.5], zoom: 5.4 },
  PT: { slug: 'portugal', numericId: '620', focus: [-8.2, 39.6], zoom: 5.4 },
  SE: { slug: 'sweden', numericId: '752', focus: [16.3, 62.4], zoom: 3.4 },
  // Wave 7
  CZ: { slug: 'czechia', numericId: '203', focus: [15.4, 49.8], zoom: 6 },
  HU: { slug: 'hungary', numericId: '348', focus: [19.4, 47.2], zoom: 6 },
  CU: { slug: 'cuba', numericId: '192', focus: [-79.5, 21.8], zoom: 5 },
  DO: { slug: 'dominican-republic', numericId: '214', focus: [-70.4, 18.8], zoom: 7 },
  BE: { slug: 'belgium', numericId: '056', focus: [4.6, 50.6], zoom: 8 },
  BO: { slug: 'bolivia', numericId: '068', focus: [-64.7, -16.7], zoom: 3.2 },
  // Wave 8
  AT: { slug: 'austria', numericId: '040', focus: [14.1, 47.6], zoom: 6 },
  CH: { slug: 'switzerland', numericId: '756', focus: [8.2, 46.8], zoom: 8 },
  RS: { slug: 'serbia', numericId: '688', focus: [20.8, 44.1], zoom: 6.5 },
  BG: { slug: 'bulgaria', numericId: '100', focus: [25.2, 42.8], zoom: 6.5 },
  HN: { slug: 'honduras', numericId: '340', focus: [-86.6, 14.8], zoom: 6 },
  PY: { slug: 'paraguay', numericId: '600', focus: [-58.4, -23.2], zoom: 4 },
  // Wave 9
  DK: { slug: 'denmark', numericId: '208', focus: [10, 56], zoom: 6 },
  NO: { slug: 'norway', numericId: '578', focus: [12, 64], zoom: 2.8 },
  FI: { slug: 'finland', numericId: '246', focus: [26, 64], zoom: 3.4 },
  SK: { slug: 'slovakia', numericId: '703', focus: [19.5, 48.7], zoom: 7 },
  NI: { slug: 'nicaragua', numericId: '558', focus: [-85, 12.8], zoom: 6 },
  SV: { slug: 'el-salvador', numericId: '222', focus: [-88.9, 13.7], zoom: 9 },
  // Wave 10
  IE: { slug: 'ireland', numericId: '372', focus: [-8, 53.3], zoom: 7 },
  NZ: { slug: 'new-zealand', numericId: '554', focus: [172.5, -41.5], zoom: 3.6 },
  CR: { slug: 'costa-rica', numericId: '188', focus: [-84.2, 9.9], zoom: 8 },
  PA: { slug: 'panama', numericId: '591', focus: [-80.1, 8.5], zoom: 7 },
  SG: { slug: 'singapore', numericId: '702', focus: [103.8, 1.35], zoom: 12 },
  HR: { slug: 'croatia', numericId: '191', focus: [16.4, 44.8], zoom: 7 },
  // Wave 11
  JO: { slug: 'jordan', numericId: '400', focus: [36.8, 31.2], zoom: 7 },
  LB: { slug: 'lebanon', numericId: '422', focus: [35.9, 33.9], zoom: 10 },
  UY: { slug: 'uruguay', numericId: '858', focus: [-56, -32.8], zoom: 6 },
  PR: { slug: 'puerto-rico', numericId: '630', focus: [-66.5, 18.2], zoom: 10 },
  LT: { slug: 'lithuania', numericId: '440', focus: [23.9, 55.3], zoom: 7 },
  JM: { slug: 'jamaica', numericId: '388', focus: [-77.3, 18.1], zoom: 10 },
  // Wave 12
  TN: { slug: 'tunisia', numericId: '788', focus: [9.5, 34], zoom: 6 },
  GE: { slug: 'georgia', numericId: '268', focus: [43.5, 42.2], zoom: 8 },
  AM: { slug: 'armenia', numericId: '051', focus: [44.9, 40.2], zoom: 10 },
  EE: { slug: 'estonia', numericId: '233', focus: [25.5, 58.7], zoom: 8 },
  LV: { slug: 'latvia', numericId: '428', focus: [24.8, 56.9], zoom: 8 },
  TT: { slug: 'trinidad-and-tobago', numericId: '780', focus: [-61.3, 10.6], zoom: 12 },
};

const RESEARCH = 'docs/game-atlas/research';
const LINKS = 'src/data/game-atlas-links.json';
const links = existsSync(LINKS) ? JSON.parse(readFileSync(LINKS, 'utf8')) : {};

const problems = [];
const games = {};
const countries = [];

const EM = /—/;
function checkText(where, s) {
  if (typeof s === 'string' && EM.test(s)) problems.push(`${where}: em dash`);
}

function pageExists(href) {
  const clean = href.replace(/[#?].*$/, '').replace(/^\/|\/$/g, '');
  const parts = clean.split('/');
  if (parts[0] === 'articles' && parts.length === 2) {
    return ['md', 'mdx'].some((ext) => existsSync(`src/content/articles/${parts[1]}.${ext}`));
  }
  if (parts[0] === 'academy' && parts.length === 3) {
    const dirs = [`src/content/course-lessons/${parts[1]}`, `src/content/lessons/${parts[1]}`];
    return dirs.some((dir) => ['md', 'mdx'].some((ext) => existsSync(`${dir}/${parts[2]}.${ext}`))) || existsSync(`src/pages/${clean}.astro`) || existsSync(`src/pages/${clean}/index.astro`);
  }
  return existsSync(`src/pages/${clean}.astro`) || existsSync(`src/pages/${clean}/index.astro`);
}

function pick(iso, list, p, i) {
  const where = `${iso} ${list} #${i + 1} (${p.name})`;
  if (p.rank !== i + 1) problems.push(`${where}: rank ${p.rank}, expected ${i + 1}`);
  if (!p.slug || !/^[a-z0-9-]+$/.test(p.slug)) problems.push(`${where}: bad slug "${p.slug}"`);
  if (!Array.isArray(p.evidence) || p.evidence.length === 0) problems.push(`${where}: no evidence`);
  for (const e of p.evidence ?? []) if (!/^https?:\/\//.test(e.url ?? '')) problems.push(`${where}: bad source url`);
  if (!['high', 'medium', 'low'].includes(p.confidence)) problems.push(`${where}: confidence "${p.confidence}"`);
  for (const k of ['name', 'localName', 'why']) checkText(where, p[k]);
  for (const e of p.evidence ?? []) for (const k of ['title', 'publisher', 'supports']) checkText(where, e[k]);

  if (!games[p.slug]) games[p.slug] = { slug: p.slug, name: p.name.replace(/\s*\(.*\)\s*$/, '') };
  return {
    rank: p.rank,
    slug: p.slug,
    name: p.name,
    ...(p.localName ? { localName: p.localName } : {}),
    why: p.why,
    confidence: p.confidence,
    evidence: (p.evidence ?? []).map(({ url, title, publisher, supports }) => ({ url, title, publisher, supports })),
  };
}

const files = existsSync(RESEARCH) ? readdirSync(RESEARCH).filter((f) => f.endsWith('.json')) : [];
for (const f of files.sort()) {
  const r = JSON.parse(readFileSync(`${RESEARCH}/${f}`, 'utf8'));
  const iso = (r.iso2 ?? '').toUpperCase();
  const cfg = COUNTRIES[iso];
  if (!cfg) {
    problems.push(`${f}: unknown country ${iso}`);
    continue;
  }
  checkText(`${iso} summary`, r.summary);
  countries.push({
    iso2: iso,
    slug: cfg.slug,
    name: r.country,
    numericId: cfg.numericId,
    focus: cfg.focus,
    zoom: cfg.zoom,
    summary: r.summary,
    researchedOn: r.researchedOn,
    traditional: (r.traditional ?? []).map((p, i) => pick(iso, 'traditional', p, i)),
    modern: (r.modern ?? []).map((p, i) => pick(iso, 'modern', p, i)),
  });
}

for (const [slug, l] of Object.entries(links)) {
  if (!games[slug]) continue;
  if (!pageExists(l.href)) problems.push(`link for ${slug}: ${l.href} does not exist`);
  games[slug].href = l.href;
  games[slug].linkLabel = l.label;
  if (l.name) games[slug].name = l.name;
}

const out = {
  updated: countries.map((c) => c.researchedOn).sort().at(-1) ?? null,
  countries,
  games: Object.fromEntries(Object.entries(games).sort(([a], [b]) => a.localeCompare(b))),
};
writeFileSync('src/data/game-atlas.json', JSON.stringify(out, null, 2) + '\n');

const unlinked = Object.values(games).filter((g) => !g.href).map((g) => g.slug);
console.log(`${countries.length} countries, ${Object.keys(games).length} games, ${unlinked.length} without a link`);
if (unlinked.length) console.log(`unlinked: ${unlinked.join(', ')}`);
if (problems.length) {
  console.log(`\n${problems.length} problems:\n- ${problems.join('\n- ')}`);
  process.exitCode = 1;
}
