// The scanner behind the build check (scripts/drafts-pages-check.mjs), on sample HTML written here: a clean page
// passes, and each fault the strict policy would block is named. Among the samples: an inlined module script, a
// `data:` image, a `url(data:` in a style sheet and a link to a drafts path that was never built. It also checks
// how script sizes and dynamic imports are counted over the chunks an entry reaches. No build is read.
// Spec: docs/drafts/PAGES.md sections 11.2 and 12.2.
// Run: node --test tests/drafts/client/pages-check.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assetsOf,
  attr,
  budgetFor,
  BUDGETS,
  checkDist,
  dynamicImports,
  GUIDE_BUDGET,
  GUIDE_PAGE,
  INDEXED_PAGES,
  OWNER_PAGE,
  gzipBytes,
  pngSize,
  scanInstall,
  scanInstallLinks,
  scanIndexing,
  scanPage,
  scanScripts,
  scanSitemap,
  scanSitemapHome,
  scanStyle,
  scriptGraph,
  staticImports,
} from '../../../scripts/drafts-pages-check.mjs';
import { DRAFTS_APP, PAGES } from '../../../src/lib/drafts/client/app.ts';
import { ICON_FILES } from '../../../src/lib/drafts/client/icon.ts';
import { draftsManifest, MANIFEST_PATH } from '../../../src/lib/drafts/client/manifest.ts';

const BUILT = new Set<string>([PAGES.home, PAGES.host, PAGES.create, PAGES.gallery, '/cube-commonwealth/lineup/boot.js']);
const isBuilt = (path: string): boolean => BUILT.has(path);

/** A page as the build writes it, with `extra` placed in the body. */
function page(extra = '', head = ''): string {
  return [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>The Ludarium Lineup</title>',
    '<meta name="description" content="Join a draft night, rank the Cubes and send results on time.">',
    '<link rel="canonical" href="https://theludarium.com/cube-commonwealth/lineup/">',
    '<link rel="stylesheet" href="/_astro/index.Ab12.css"><style>.dr-app{display:flex}</style>',
    '<script src="/cube-commonwealth/lineup/boot.js"></script>',
    head,
    '</head><body><div data-drafts-root><a href="/cube-commonwealth/lineup/">Lineup home</a><h1>The Ludarium Lineup</h1>',
    extra,
    '</div><script type="module" src="/_astro/index.astro_astro_type_script_index_0_lang.Cd34.js"></script></body></html>',
  ].join('\n');
}

/** The faults of a sample on the home page. */
const faults = (html: string, where: string = PAGES.home): string[] => scanPage(html, where, isBuilt);

/** Asserts exactly one fault, and that it says `words`. */
function one(html: string, words: RegExp, where: string = PAGES.home): void {
  const found = faults(html, where);
  assert.equal(found.length, 1, found.join(' | ') || 'no fault found');
  assert.match(found[0], words);
}

test('a clean page passes', () => {
  assert.deepEqual(faults(page()), []);
  assert.deepEqual(faults(page('<a href="/cube-commonwealth/lineup/new/">Host a draft</a> <a href="/privacy/">Privacy</a>')), []);
});

test('an inlined module script is a fault', () => {
  one(page('<script type="module">const root=document.querySelector("[data-drafts-root]");root.dataset.entry="player";</script>'), /inline script/);
  one(page('<script>window.started = 1</script>'), /inline script/);
  one(page('<script src=""></script>'), /inline script/);
});

test('a JSON data block is not a script', () => {
  assert.deepEqual(faults(page('<script type="application/json" id="data">{"a":1}</script>')), []);
  assert.deepEqual(faults(page('', '<script type="application/ld+json">{"@type":"WebSite"}</script>')), []);
});

test('a comment that holds a script is not a script', () => {
  assert.deepEqual(faults(page('<!-- <script>old()</script> -->')), []);
});

test('an event attribute or a javascript: URL is a fault', () => {
  one(page('<button onclick="go()">Go</button>'), /onclick= attribute/);
  one(page('<img src="/a.png" alt="" onerror=go()>'), /onerror= attribute/);
  one(page('<a href="javascript:go()">Go</a>'), /javascript: URL/);
  one(page('<img alt=""onerror="go()" src="/a.png">'), /onerror= attribute/);
  one(page('<svg/onload=go()></svg>'), /onload= attribute/);
  assert.deepEqual(faults(page('<p data-icon="x">Icon</p> <a href="/privacy/" data-once="1">Privacy</a>')), [], 'a data attribute is not an event');
  assert.deepEqual(faults(page('<p title="doors open on time = good">Doors</p>')), [], 'words inside a value are not an attribute');
});

test('a script from another host is a fault, except Turnstile on the create page', () => {
  const turnstile = '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>';
  one(page(turnstile), /script from another host/);
  one(page(turnstile), /script from another host/, PAGES.host);
  assert.deepEqual(faults(page(turnstile), PAGES.create), []);
  one(page('<script src="https://challenges.cloudflare.com/other.js"></script>'), /script from another host/, PAGES.create);
  one(page('<script src="//cdn.example.com/x.js"></script>'), /script from another host/);
});

test('site chrome on a drafts page is a fault', () => {
  one(page('<script async src="/ott.js"></script>'), /ott\.js/);
  assert.ok(faults(page('<script src="https://www.googletagmanager.com/gtag/js?id=G-ABCD123456"></script>')).some((fault) => /gtag/.test(fault)));
  assert.ok(faults(page('<p>G-ABCD123456</p>')).some((fault) => /GA4 id/.test(fault)));
  one(page('<div class="consent" data-consent hidden></div>'), /consent markup/);
  one(page('<div class="formkit-form"></div>'), /newsletter form/);
  one(page('<form action="/api/signup" method="post"><button>Send</button></form>'), /form with an action/);
  one(page('<iframe src="/cube-commonwealth/lineup/"></iframe>'), /iframe element/);
});

test('the built page holds no form: the create form and the host paste box are drawn by the script', () => {
  // A form with no action would still send to the page's own address, so it is a fault too, on every page.
  for (const where of [PAGES.home, PAGES.host, PAGES.create, PAGES.gallery]) {
    one(page('<form><input name="pasted"><button>Open</button></form>'), /form in the built page/, where);
    one(page('<form data-act="paste-open" novalidate></form>'), /form in the built page/, where);
    one(page('<form action="/api/drafts" method="post"></form>'), /form with an action/, where);
  }
  one(page('<FORM class="dr-h-paste"></FORM>'), /form in the built page/);
  one(page('<button formaction="/api/drafts">Open</button>'), /formaction= attribute/, PAGES.host);
  // The pieces a script-drawn form is made of are fine as static markup, and so are words that only say "form".
  assert.deepEqual(faults(page('<label for="p">Host link</label><input id="p" data-field="pasted"><button type="button" data-act="paste-open">Open</button>'), PAGES.host), []);
  assert.deepEqual(faults(page('<p class="dr-form-note">The join form opens when a host opens the door.</p><!-- <form></form> -->')), []);
  // The create page carries the human check's public site key on its root, and nothing else changes.
  assert.deepEqual(faults(page('<div data-site-key="1x00000000000000000000AA" data-preview="true"></div>'), PAGES.create), []);
});

test('a data: asset is a fault, in an attribute and in a style', () => {
  one(page('<img alt="" src="data:image/png;base64,AAAA">'), /data: in src/);
  one(page('<img alt="" src="/a.png" srcset="/a.png 1x, data:image/png;base64,AAAA 2x">'), /data: in srcset/);
  one(page('', '<link rel="icon" href="data:image/svg+xml,%3Csvg/%3E">'), /data: in href/);
  one(page('', '<style>.dr-x{background:url(data:image/svg+xml;base64,AAAA)}</style>'), /url\(data: in an inline style/);
  assert.deepEqual(faults(page('<p data-part="main" data-id="a">text with data: in it</p>')), []);
});

test('url(data: in a style sheet is found, in each way it can be written', () => {
  assert.deepEqual(scanStyle('.dr-a{color:red}.dr-b{background:url(/_astro/a.png)}'), []);
  assert.equal(scanStyle('@font-face{src:url(data:font/woff2;base64,AAAA)}').length, 1);
  assert.equal(scanStyle('.dr-b{background:url( "data:image/png;base64,AAAA" )}').length, 1);
  assert.equal(scanStyle(".dr-b{background:URL('data:image/png;base64,AAAA')}").length, 1);
});

test('a link to a drafts path that was never built is a fault', () => {
  one(page('<a href="/cube-commonwealth/lineup/screen/">Big screen</a>'), /screen\/, which is not a built file/);
  one(page('<script src="/cube-commonwealth/lineup/missing.js"></script>'), /missing\.js, which is not a built file/);
  assert.deepEqual(faults(page('<a href="/cube-commonwealth/lineup/host/#d=K7M2QX9BTW">Host</a>')), [], 'a fragment is not part of the path');
  assert.deepEqual(faults(page('<a href="https://example.com/cube-commonwealth/lineup/nope/">Elsewhere</a>')), [], 'another origin is not ours to check');
});

test('the pages are listed since 2026-12-22, so the build check holds the home view open and the rest shut', () => {
  assert.equal(DRAFTS_APP.listed, true);
});

test('only the home view and the user guide are ever indexed: host, new, screen, gallery and the owner page always say noindex', () => {
  const plain = page();
  const hidden = page('', '<meta name="robots" content="noindex">');
  const searched = page('<main data-pagefind-body data-pagefind-filter="section:Play"></main>');
  const both = page('<main data-pagefind-body></main>', '<meta name="robots" content="noindex">');
  const others = [PAGES.host, PAGES.create, PAGES.gallery, PAGES.screen, OWNER_PAGE];
  assert.deepEqual(INDEXED_PAGES, [PAGES.home, PAGES.guide]);
  assert.equal(GUIDE_PAGE, PAGES.guide);
  // Unlisted: every page is shut, the home view and the guide too.
  assert.equal(scanIndexing(plain, PAGES.home, false).length, 1);
  assert.equal(scanIndexing(plain, PAGES.guide, false).length, 1);
  assert.match(scanIndexing(plain, PAGES.host, false)[0], /noindex/);
  for (const where of [PAGES.home, PAGES.guide, ...others]) assert.deepEqual(scanIndexing(hidden, where, false), [], where);
  assert.deepEqual(scanIndexing(page('', '<meta content="NOINDEX, nofollow" name="ROBOTS">'), PAGES.host, false), []);
  // Listed: the home view must be open to search engines and to the site search.
  assert.deepEqual(scanIndexing(searched, PAGES.home, true), [], 'the home view is indexed once listed');
  assert.deepEqual(scanIndexing(hidden, PAGES.home, true), [
    'a robots noindex tag; the home view is listed and must be open to search',
    'no data-pagefind-body mark; the home view is listed and the site search must read it',
  ]);
  assert.match(scanIndexing(plain, PAGES.home, true)[0], /data-pagefind-body/);
  assert.match(scanIndexing(both, PAGES.home, true)[0], /noindex tag; the home view is listed/);
  // Listed: the same holds for the user guide, by name.
  assert.deepEqual(scanIndexing(searched, PAGES.guide, true), [], 'the guide is indexed once listed');
  assert.deepEqual(scanIndexing(hidden, PAGES.guide, true), [
    'a robots noindex tag; the user guide is listed and must be open to search',
    'no data-pagefind-body mark; the user guide is listed and the site search must read it',
  ]);
  assert.match(scanIndexing(plain, PAGES.guide, true)[0], /data-pagefind-body/);
  assert.match(scanIndexing(both, PAGES.guide, true)[0], /noindex tag; the user guide is listed/);
  // Listed or not, every other page stays shut, and the site search never reads it. A page beside the guide is no guide.
  for (const listed of [false, true]) {
    for (const where of [...others, '/cube-commonwealth/lineup/guide/more/', '/cube-commonwealth/lineup/later/']) {
      assert.deepEqual(scanIndexing(hidden, where, listed), [], where);
      assert.match(scanIndexing(plain, where, listed)[0], /no robots noindex tag/, where);
      assert.match(scanIndexing(searched, where, listed).join(' | '), /no robots noindex tag.*site search must not read this page/, where);
      assert.deepEqual(scanIndexing(both, where, listed), ['a data-pagefind-body mark; the site search must not read this page'], where);
    }
  }
  assert.equal(scanIndexing(page('', '<meta name="robots" content="index">'), PAGES.host, false).length, 1);
  assert.equal(scanIndexing(page('<!-- <meta name="robots" content="noindex"> -->'), PAGES.host, false).length, 1, 'a comment is no tag');
  assert.equal(scanIndexing(page('', '<meta name="description" content="noindex">'), PAGES.host, false).length, 1);
});

test('the sitemap names no drafts page until the owner lists it, and then the home view and the user guide and no other', () => {
  const loc = (path: string): string => `<url><loc>https://theludarium.com${path}</loc></url>`;
  const xml = `<urlset>${loc('/')}${loc('/cube-commonwealth/')}${loc(PAGES.home)}${loc(PAGES.guide)}${loc(PAGES.host)}${loc('/cube-commonwealth/lineup-night/')}</urlset>`;
  const clean = `<urlset>${loc('/')}${loc('/cube-commonwealth/cubes/')}</urlset>`;
  assert.deepEqual(scanSitemap(clean, false), []);
  assert.deepEqual(scanSitemap(xml, false), [`the sitemap names ${PAGES.home}`, `the sitemap names ${PAGES.guide}`, `the sitemap names ${PAGES.host}`]);
  assert.deepEqual(scanSitemap(xml, true), [`the sitemap names ${PAGES.host}`]);
  for (const where of [PAGES.host, PAGES.create, PAGES.gallery, PAGES.screen, OWNER_PAGE, '/cube-commonwealth/lineup/guide/more/']) {
    for (const listed of [false, true]) assert.deepEqual(scanSitemap(`<urlset>${loc(PAGES.home)}${loc(where)}</urlset>`, listed).at(-1), `the sitemap names ${where}`, where);
  }
  assert.deepEqual(scanSitemap(`<urlset>${loc(PAGES.home)}${loc(PAGES.guide)}</urlset>`, true), []);
  // Once listed, the home view and the guide must each be in one of the sitemap files.
  const noHome = `no sitemap names ${PAGES.home}; the home view is listed`;
  const noGuide = `no sitemap names ${PAGES.guide}; the user guide is listed`;
  assert.deepEqual(scanSitemapHome([clean], false), []);
  assert.deepEqual(scanSitemapHome([clean, xml], true), []);
  assert.deepEqual(scanSitemapHome([clean], true), [noHome, noGuide]);
  assert.deepEqual(scanSitemapHome([], true), [noHome, noGuide]);
  assert.deepEqual(scanSitemapHome([`<urlset>${loc(PAGES.home)}</urlset>`], true), [noGuide]);
  assert.deepEqual(scanSitemapHome([`<urlset>${loc(PAGES.guide)}</urlset>`, clean], true), [noHome]);
  assert.deepEqual(scanSitemapHome([`<urlset>${loc(PAGES.host)}</urlset>`], true).length, 2);
});

test('attributes are read in each form', () => {
  assert.equal(attr('<script type="module" src="/a.js">', 'src'), '/a.js');
  assert.equal(attr("<script src='/a.js'>", 'src'), '/a.js');
  assert.equal(attr('<script src=/a.js>', 'src'), '/a.js');
  assert.equal(attr('<script async>', 'async'), '');
  assert.equal(attr('<script data-src="/a.js">', 'src'), null);
  assert.equal(attr('<script>', 'src'), null);
});

test('a page names its script files and style sheets', () => {
  const assets = assetsOf(page('', '<script type="application/json" src="/x.json"></script><link rel="preload" href="/f.woff2" as="font">'));
  assert.deepEqual(assets.scripts, [
    { src: '/cube-commonwealth/lineup/boot.js', module: false },
    { src: '/_astro/index.astro_astro_type_script_index_0_lang.Cd34.js', module: true },
  ]);
  assert.deepEqual(assets.styles, ['/_astro/index.Ab12.css']);
  assert.deepEqual(assets.inlineStyles, ['.dr-app{display:flex}']);
});

test('static and dynamic imports are read from built script', () => {
  const code = 'import{a as b}from"./core.B1.js";import"./side.js";import c,{d}from\'./two.js\';import*as e from"./three.js";export{f}from"./four.js";export{b};const g=()=>import("./demo.D4.js");h.import("./not.js");';
  assert.deepEqual(staticImports(code), ['./core.B1.js', './side.js', './two.js', './three.js', './four.js']);
  assert.deepEqual(dynamicImports(code), ['./demo.D4.js']);
  assert.deepEqual(dynamicImports('const m=await import(name);'), ['?']);
  assert.deepEqual(dynamicImports('export const reimport=1;'), []);
});

/** A small build: the files by root path. */
const FILES: Record<string, string> = {
  '/_astro/player.js': 'import{a}from"./core.js";import"./words.js";const go=()=>import("./demo.js");',
  '/_astro/host.js': 'import{a}from"./core.js";import{q}from"./qr.js";',
  '/_astro/core.js': 'import"./words.js";export const a=1;',
  '/_astro/words.js': 'export const w="words";',
  '/_astro/qr.js': 'export const q=2;',
  '/_astro/demo.js': 'import{a}from"./core.js";export const demo=3;',
  '/cube-commonwealth/lineup/boot.js': '(function(){document.documentElement.dataset.drView="home"})();',
};
const read = (path: string): string | null => FILES[path] ?? null;

test('a page is sized by its entry and every chunk the entry reaches by static import', () => {
  const graph = scriptGraph('/_astro/player.js', read);
  assert.deepEqual(graph.files, ['/_astro/player.js', '/_astro/core.js', '/_astro/words.js']);
  assert.deepEqual(graph.dynamic, ['/_astro/demo.js']);
  assert.deepEqual(graph.missing, []);

  const scripts = [
    { src: '/cube-commonwealth/lineup/boot.js', module: false },
    { src: '/_astro/player.js', module: true },
  ];
  const result = scanScripts(PAGES.home, scripts, read);
  assert.deepEqual(result.problems, []);
  const counted = ['/cube-commonwealth/lineup/boot.js', '/_astro/player.js', '/_astro/core.js', '/_astro/words.js'];
  assert.deepEqual(result.files, counted);
  assert.equal(result.bytes, counted.reduce((sum, path) => sum + gzipBytes(FILES[path]), 0), 'each file once, the lazy chunk left out');
});

test('a dynamic import is a fault anywhere but the player page, and two are a fault there', () => {
  const entry = [{ src: '/_astro/player.js', module: true }];
  assert.match(scanScripts(PAGES.host, entry, read).problems.join(), /dynamic import/);
  assert.deepEqual(scanScripts(PAGES.host, [{ src: '/_astro/host.js', module: true }], read).problems, []);
  const two = (path: string): string | null => (path === '/_astro/core.js' ? 'import"./words.js";export const a=()=>import("./qr.js");' : read(path));
  assert.match(scanScripts(PAGES.home, entry, two).problems.join(), /2 dynamic imports/);
});

test('a page over its script budget is a fault', () => {
  // Text that does not compress: a long run of numbers from a fixed seed.
  let seed = 7;
  const noise = Array.from({ length: 40_000 }, () => (seed = (seed * 1103515245 + 12345) % 2147483648).toString(36)).join('');
  const big = (path: string): string | null => (path === '/_astro/words.js' ? `export const w="${noise}";` : read(path));
  assert.ok(gzipBytes(noise) > budgetFor(PAGES.host));
  assert.match(scanScripts(PAGES.home, [{ src: '/_astro/player.js', module: true }], big).problems.join(), /over the budget of 68608/);
  assert.match(scanScripts(PAGES.host, [{ src: '/_astro/host.js', module: true }], big).problems.join(), /over the budget of 133120/);
});

test('a script file the build does not hold is a fault', () => {
  assert.match(scanScripts(PAGES.home, [{ src: '/_astro/gone.js', module: true }], read).problems.join(), /does not hold: \/_astro\/gone\.js/);
  const lost = (path: string): string | null => (path === '/_astro/words.js' ? null : read(path));
  assert.match(scanScripts(PAGES.home, [{ src: '/_astro/player.js', module: true }], lost).problems.join(), /does not hold: \/_astro\/words\.js/);
});

test('every page has a budget, and an unknown page gets the smallest one', () => {
  for (const path of [PAGES.home, PAGES.host, PAGES.create, PAGES.gallery, PAGES.screen]) assert.ok(BUDGETS[path] > 0, path);
  assert.equal(budgetFor(PAGES.home), 67 * 1024);
  assert.equal(budgetFor(PAGES.host), 130 * 1024);
  assert.equal(budgetFor(PAGES.create), 41 * 1024);
  assert.equal(budgetFor(PAGES.gallery), 158 * 1024);
  assert.equal(budgetFor('/cube-commonwealth/lineup/later/'), 41 * 1024);
  // The user guide ships no script of its own: its budget holds the first-paint file and nothing else.
  assert.equal(budgetFor(PAGES.guide), GUIDE_BUDGET);
  assert.ok(GUIDE_BUDGET <= 2 * 1024 && GUIDE_BUDGET < Math.min(...Object.values(BUDGETS)));
  const tiny = (path: string): string | null => (path === '/cube-commonwealth/lineup/boot.js' ? 'x'.repeat(40) : path === '/_astro/guide.js' ? Array.from({ length: 4000 }, (_, i) => `v${i}=${(i * 7919) % 9973};`).join('') : null);
  assert.deepEqual(scanScripts(PAGES.guide, [{ src: '/cube-commonwealth/lineup/boot.js', module: false }], tiny).problems, []);
  assert.match(scanScripts(PAGES.guide, [{ src: '/cube-commonwealth/lineup/boot.js', module: false }, { src: '/_astro/guide.js', module: true }], tiny).problems.join(), /over the budget of 2048/);
});

test('a folder with no build fails the check', () => {
  const result = checkDist(new URL('./no-such-build/', import.meta.url).pathname);
  assert.ok(result.problems.length >= 2);
  assert.match(result.problems.join(' | '), /no built pages found/);
  assert.match(result.problems.join(' | '), /_headers is missing/);
});

// ---------- M3: the manifest and the app icons ----------

/** The first 33 bytes of a PNG: the signature and an IHDR chunk that states this size. No picture follows. */
function pngHead(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  bytes.set([8, 6, 0, 0, 0], 24);
  return bytes;
}

test('M3: a PNG states its size in its first chunk, and anything else is not a PNG', () => {
  assert.deepEqual(pngSize(pngHead(1, 1)), { width: 1, height: 1 });
  assert.deepEqual(pngSize(pngHead(512, 180)), { width: 512, height: 180 });
  assert.equal(pngSize(new Uint8Array(40)), null);
  assert.equal(pngSize(pngHead(1, 1).slice(0, 20)), null);
  assert.equal(pngSize(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  const noHeader = pngHead(1, 1);
  noHeader[12] = 0x49;
  noHeader[13] = 0x44;
  noHeader[14] = 0x41;
  noHeader[15] = 0x54;
  assert.equal(pngSize(noHeader), null);
  assert.equal(pngSize(null), null);
});

test('M3: the built manifest and icons must be what DRAFTS_APP and ICON_FILES say', () => {
  const icons = new Map<string, Uint8Array>(ICON_FILES.map((row) => [`${PAGES.home}${row.file}`, pngHead(row.size, row.size)]));
  const good = JSON.stringify(draftsManifest());
  const run = (manifest: string | null, files: Map<string, Uint8Array> = icons): string[] => scanInstall((path: string) => (path === MANIFEST_PATH ? manifest : null), (path: string) => files.get(path) ?? null);

  assert.deepEqual(run(good), []);
  assert.match(run(null).join(' | '), /the manifest is not built/);
  assert.match(run('{ not json').join(' | '), /the manifest is not JSON/);
  // A changed field, such as a name the owner did not pick.
  assert.match(run(JSON.stringify({ ...draftsManifest(), name: 'Another name' })).join(' | '), /manifest: /);
  // A start address with a query string.
  assert.ok(run(JSON.stringify({ ...draftsManifest(), start_url: `${DRAFTS_APP.startUrl}?source=pwa` })).length > 0);
  // An icon from somewhere else.
  const outside = { ...draftsManifest(), icons: draftsManifest().icons.map((icon, i) => (i === 0 ? { ...icon, src: 'https://example.com/icon.png' } : icon)) };
  assert.match(run(JSON.stringify(outside)).join(' | '), /an icon that is not one of the built files/);
  // A missing icon, a file that is not a PNG, and a PNG of the wrong size.
  const first = `${PAGES.home}${ICON_FILES[0].file}`;
  const without = new Map(icons);
  without.delete(first);
  assert.match(run(good, without).join(' | '), /an app icon is not built/);
  assert.match(run(good, new Map(icons).set(first, new TextEncoder().encode('<svg></svg>'.padEnd(40)))).join(' | '), /an app icon is not a PNG/);
  assert.match(run(good, new Map(icons).set(first, pngHead(64, 64))).join(' | '), /an app icon is 64 by 64, not 192 by 192/);
  // The apple icon is checked too, though the manifest does not list it.
  const apple = ICON_FILES.find((row) => row.purpose === null);
  assert.ok(apple !== undefined && apple.size === 180);
  const noApple = new Map(icons);
  noApple.delete(`${PAGES.home}${apple.file}`);
  assert.match(run(good, noApple).join(' | '), /apple-touch-icon\.png/);
});

test('M3: no page links the manifest until the owner turns install on, and then every page links it once', () => {
  const linked = page('', `<link rel="manifest" href="${MANIFEST_PATH}"><link rel="apple-touch-icon" sizes="180x180" href="${PAGES.home}apple-touch-icon.png">`);
  assert.deepEqual(scanInstallLinks(page(), false), []);
  assert.equal(scanInstallLinks(linked, false).length, 2);
  assert.deepEqual(scanInstallLinks(linked, true), []);
  assert.equal(scanInstallLinks(page(), true).length, 2);
  assert.equal(scanInstallLinks(page('', '<link rel="manifest" href="/manifest.webmanifest">'), true).length, 2);
  // The switch is on since 2026-12-21.
  assert.equal(DRAFTS_APP.installable, true);
});
