// The build check for the Cube drafts pages (lane C). It reads the built HTML under dist/cube-commonwealth/lineup/
// and dist/_headers, and fails the build on anything the strict Content Security Policy would block or that does
// not belong on these pages: an inline script, an event attribute, an outside script, analytics or a form from the
// site chrome, any form at all in the static HTML (the script draws the ones these pages have), a `data:` asset, a broken drafts link, a script over its budget, a stray dynamic import, a page
// that does not end with exactly one policy, a page that search could index and must not (every one while the owner
// has not listed them; the host console, the start page, the gallery, the big screen and the owner's page for good), a home view that is listed and still hidden from search or missing from the sitemap, or (M3) a
// web app manifest or an app icon that is missing, the wrong size or not what DRAFTS_APP says. The dev server applies no policy, so this is where such a fault shows.
// The functions are pure and tested in tests/drafts/client/pages-check.test.ts and headers.test.ts.
// Run: node scripts/drafts-pages-check.mjs [dist]
// After a local build: npx astro build && node scripts/drafts-pages-check.mjs
// Spec: docs/drafts/PAGES.md sections 7.2, 8.1, 8.2, 11.2 and 12.2.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { CSP, DRAFTS_APP } from '../src/lib/drafts/client/app.ts';
import { ICON_FILES } from '../src/lib/drafts/client/icon.ts';
import { MANIFEST_PATH, manifestFaults } from '../src/lib/drafts/client/manifest.ts';

/** Every drafts page lives under this path. */
export const DRAFTS_PATH = '/cube-commonwealth/lineup/';

/** The one outside script, allowed on the create page only. */
export const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

/** The create page, the only one with its own policy. */
export const CREATE_PAGE = `${DRAFTS_PATH}new/`;

/** The player page, the only one that may hold a dynamic import (the home demo). */
export const PLAYER_PAGE = DRAFTS_PATH;

/** The user guide, a reading page with no script of its own. */
export const GUIDE_PAGE = `${DRAFTS_PATH}guide/`;

/** The pages search may read once the owner lists them: the home view and the user guide. Every other page never is. */
export const INDEXED_PAGES = [PLAYER_PAGE, GUIDE_PAGE];

/** The owner's drafts page. It lives outside the drafts path and never reaches search or the sitemap. */
export const OWNER_PAGE = '/cube-commonwealth/where-we-play/admin/drafts/';

/** Script budgets in gzipped bytes, by page (section 11.2). A page with no row gets the smallest budget. The user guide has its own, far smaller: `GUIDE_BUDGET`. */
export const BUDGETS = {
  [DRAFTS_PATH]: 67 * 1024,
  [`${DRAFTS_PATH}host/`]: 130 * 1024,
  [CREATE_PAGE]: 41 * 1024,
  [`${DRAFTS_PATH}gallery/`]: 158 * 1024,
  [`${DRAFTS_PATH}screen/`]: 51 * 1024,
};

/** The user guide ships no script of its own. Its budget holds the first-paint file, `boot.js`, and nothing else. */
export const GUIDE_BUDGET = 2 * 1024;

/** The budget for a page. */
export function budgetFor(page) {
  if (page === GUIDE_PAGE) return GUIDE_BUDGET;
  return BUDGETS[page] ?? Math.min(...Object.values(BUDGETS));
}

// ---------- reading HTML ----------

/** One attribute of a tag, or null. A bare attribute reads as an empty string. */
export function attr(tag, name) {
  const match = tag.match(new RegExp(`\\s${name}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=[\\s/>])`, 'i'));
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? '';
}

/** Every opening tag in the page, comments left out. */
export function tagsOf(html) {
  return html.replace(/<!--[\s\S]*?-->/g, '').match(/<[a-zA-Z][^<>]*>/g) ?? [];
}

/** Every script element: its opening tag and what sits inside it. */
export function scriptsOf(html) {
  return [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script\s*>/gi)].map((m) => ({ tag: m[1], body: m[2] }));
}

/** A JSON data block is not script: the browser never runs it. */
function isDataBlock(tag) {
  const type = (attr(tag, 'type') ?? '').toLowerCase();
  return type === 'application/json' || type === 'application/ld+json';
}

/** True when a URL leaves this origin. */
function isOutside(url) {
  return /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url.trim());
}

/** A root path with its query and fragment off. */
function cleanPath(url) {
  return decodeURI(url.split('#')[0].split('?')[0]);
}

/** What a page loads: its script files, its style sheets and its inline styles. */
export function assetsOf(html) {
  const scripts = [];
  for (const { tag } of scriptsOf(html)) {
    const src = attr(tag, 'src');
    if (src && !isOutside(src) && !isDataBlock(tag)) scripts.push({ src: cleanPath(src), module: (attr(tag, 'type') ?? '').toLowerCase() === 'module' });
  }
  const styles = [];
  for (const tag of tagsOf(html)) {
    if (!/^<link\b/i.test(tag)) continue;
    const href = attr(tag, 'href');
    if (href && /\bstylesheet\b/i.test(attr(tag, 'rel') ?? '') && !isOutside(href)) styles.push(cleanPath(href));
  }
  const inlineStyles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((m) => m[1]);
  return { scripts, styles, inlineStyles };
}

// ---------- the page scanner ----------

/** Marks of the site chrome that must never reach a drafts page. */
const CHROME = [
  { what: 'a GA4 id', test: /\bG-[A-Z0-9]{8,12}\b/ },
  { what: 'gtag', test: /\bgtag\b|googletagmanager/i },
  { what: '/ott.js', test: /\/ott\.js/i },
  { what: 'consent markup', test: /data-consent|class="[^"]*\bconsent\b/i },
  { what: 'a newsletter form', test: /convertkit|formkit|kit\.com|data-kit-|\bck_|newsletter-form/i },
];

/**
 * Every fault in one built drafts page. `page` is its path, such as `/cube-commonwealth/lineup/new/`. `isBuilt` says
 * whether a root path is a file in the build. Script sizes and style sheet files are checked apart, since they need
 * the files.
 */
export function scanPage(html, page, isBuilt) {
  const problems = [];
  const tags = tagsOf(html);

  for (const { tag, body } of scriptsOf(html)) {
    if (isDataBlock(tag)) continue;
    const src = attr(tag, 'src');
    if (src === null || src === '') {
      problems.push(`an inline script (${body.trim().slice(0, 60) || 'empty'})`);
    } else if (/^\s*data:/i.test(src)) {
      // Reported once, by the `data:` rule below.
    } else if (isOutside(src)) {
      if (!(page === CREATE_PAGE && src.split('?')[0] === TURNSTILE_SCRIPT)) problems.push(`a script from another host: ${src}`);
    }
  }

  for (const tag of tags) {
    // Quoted values are emptied first, so words inside a description are never read as an attribute.
    // A browser also starts a new attribute right after a closing quote or a slash, with no space between.
    const event = tag.replace(/"[^"]*"|'[^']*'/g, '""').match(/(?:\s|""|\/)(on[a-z]+)\s*=/i);
    if (event) problems.push(`an ${event[1].toLowerCase()}= attribute in ${tag.slice(0, 80)}`);
    if (/=\s*["']?\s*javascript:/i.test(tag)) problems.push(`a javascript: URL in ${tag.slice(0, 80)}`);
    for (const name of ['src', 'href', 'srcset', 'poster', 'data']) {
      const value = attr(tag, name);
      if (value && /(^|,)\s*data:/i.test(value)) problems.push(`data: in ${name} of ${tag.slice(0, 60)}`);
    }
    // The built pages hold no form at all. The forms these pages do have (start a draft, the paste box on the host
    // page with no link) are drawn by the page's script and never send themselves: the policy says form-action 'none'.
    if (/^<form\b/i.test(tag)) problems.push(`${attr(tag, 'action') ? 'a form with an action' : 'a form in the built page'}: ${tag.slice(0, 80)}`);
    if (attr(tag, 'formaction') !== null) problems.push(`a formaction= attribute in ${tag.slice(0, 80)}`);
    if (/^<(iframe|object|embed|base)\b/i.test(tag)) problems.push(`a ${tag.slice(1).match(/^[a-z]+/i)[0].toLowerCase()} element`);
  }

  for (const mark of CHROME) if (mark.test.test(html)) problems.push(`${mark.what} on the page`);

  for (const style of assetsOf(html).inlineStyles) for (const fault of scanStyle(style)) problems.push(`${fault} in an inline style`);

  const seen = new Set();
  for (const tag of tags) {
    for (const name of ['href', 'src']) {
      const value = attr(tag, name);
      if (!value || isOutside(value) || !value.startsWith(DRAFTS_PATH)) continue;
      const path = cleanPath(value);
      if (seen.has(path)) continue;
      seen.add(path);
      if (!isBuilt(path)) problems.push(`a link to ${path}, which is not a built file`);
    }
  }

  return problems;
}

/**
 * The search faults of one drafts page. Nothing is indexed until the owner turns `listed` on, and then only the
 * home view and the user guide are (section 2.1). So every other page must carry a robots tag that says noindex, and
 * the site search must not read it. Once listed, the home view and the guide must carry no noindex tag and must be
 * open to the site search.
 */
export function scanIndexing(html, page, listed) {
  const tags = tagsOf(html);
  const robots = tags.filter((tag) => /^<meta\b/i.test(tag) && (attr(tag, 'name') ?? '').toLowerCase() === 'robots');
  const hidden = robots.some((tag) => /\bnoindex\b/i.test(attr(tag, 'content') ?? ''));
  const searched = tags.some((tag) => attr(tag, 'data-pagefind-body') !== null);
  if (listed && INDEXED_PAGES.includes(page)) {
    const what = page === PLAYER_PAGE ? 'the home view' : 'the user guide';
    const faults = [];
    if (hidden) faults.push(`a robots noindex tag; ${what} is listed and must be open to search`);
    if (!searched) faults.push(`no data-pagefind-body mark; ${what} is listed and the site search must read it`);
    return faults;
  }
  const faults = [];
  if (!hidden) faults.push('no robots noindex tag; this page must stay out of search');
  if (searched) faults.push('a data-pagefind-body mark; the site search must not read this page');
  return faults;
}

/** The pathnames a sitemap file names. */
function sitemapPaths(xml) {
  const paths = new Set();
  for (const match of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    try {
      paths.add(new URL(match[1]).pathname);
    } catch {
      continue;
    }
  }
  return paths;
}

/**
 * The paths a sitemap file names that it must not: every drafts page while unlisted, every one but the home view and
 * the user guide after, and the owner's page always.
 */
export function scanSitemap(xml, listed) {
  const found = [...sitemapPaths(xml)].filter((path) => path === OWNER_PAGE || (path.startsWith(DRAFTS_PATH) && !(listed && INDEXED_PAGES.includes(path))));
  return found.map((path) => `the sitemap names ${path}`);
}

/** Once listed, some sitemap file must name the home view, and one must name the user guide. Takes the text of every sitemap file of the build. */
export function scanSitemapHome(xmls, listed) {
  if (!listed) return [];
  const named = (page) => xmls.some((xml) => sitemapPaths(xml).has(page));
  return INDEXED_PAGES.filter((page) => !named(page)).map((page) => `no sitemap names ${page}; ${page === PLAYER_PAGE ? 'the home view' : 'the user guide'} is listed`);
}

/** Faults in one style sheet. The policy allows no `data:` picture or font. */
export function scanStyle(css) {
  return /url\(\s*["']?\s*data:/i.test(css) ? ['url(data:'] : [];
}

// ---------- script sizes and imports ----------

/** The files a built script reaches by static import, as written (`./chunk.js`). */
export function staticImports(code) {
  const found = new Set();
  for (const match of code.matchAll(/(?:^|[;}\s])(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?["']([^"']+)["']/g)) found.add(match[1]);
  return [...found];
}

/** The files a built script asks for by dynamic import. An import with no plain string reads as `?`. */
export function dynamicImports(code) {
  return [...code.matchAll(/(?<![\w$.])import\s*\(\s*(?:["'`]([^"'`]+)["'`])?/g)].map((match) => match[1] ?? '?');
}

/**
 * Every file an entry script reaches by static import, the entry first, with the dynamic imports found on the way.
 * `read` returns a file's text by root path, or null when the build does not hold it.
 */
export function scriptGraph(entry, read) {
  const files = [];
  const dynamic = [];
  const missing = [];
  const queue = [entry];
  const seen = new Set(queue);
  while (queue.length) {
    const path = queue.shift();
    const code = read(path);
    if (code === null) {
      missing.push(path);
      continue;
    }
    files.push(path);
    for (const target of dynamicImports(code)) dynamic.push(target === '?' ? target : posix.resolve(posix.dirname(path), target));
    for (const target of staticImports(code)) {
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(target)) continue;
      const next = posix.resolve(posix.dirname(path), target);
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return { files, dynamic, missing };
}

/** The gzipped size of a text, as a browser would fetch it. */
export function gzipBytes(text) {
  return gzipSync(Buffer.from(text, 'utf8'), { level: 9 }).length;
}

/**
 * The script faults of one page: over its budget, or a dynamic import where none may be. Returns the size too.
 * `scripts` are the page's own script files from `assetsOf`.
 */
export function scanScripts(page, scripts, read) {
  const problems = [];
  const counted = new Set();
  const dynamic = [];
  let bytes = 0;
  for (const script of scripts) {
    const graph = script.module ? scriptGraph(script.src, read) : { files: read(script.src) === null ? [] : [script.src], dynamic: [], missing: read(script.src) === null ? [script.src] : [] };
    for (const path of graph.missing) problems.push(`a script file the build does not hold: ${path}`);
    dynamic.push(...graph.dynamic);
    for (const path of graph.files) {
      if (counted.has(path)) continue;
      counted.add(path);
      bytes += gzipBytes(read(path));
    }
  }
  const budget = budgetFor(page);
  if (bytes > budget) problems.push(`scripts are ${bytes} bytes gzipped, over the budget of ${budget}`);
  if (page === PLAYER_PAGE) {
    if (dynamic.length > 1) problems.push(`${dynamic.length} dynamic imports; the player page may hold one, the demo`);
  } else if (dynamic.length > 0) {
    problems.push(`a dynamic import (${dynamic[0]}); only the player page may hold one`);
  }
  return { problems, bytes, files: [...counted], dynamic };
}

// ---------- the _headers file ----------

/**
 * The rules of a Cloudflare Pages `_headers` file, in file order. A rule is a path line and the indented lines
 * under it: `Name: value` sets a header and `! Name` takes one off.
 */
export function parseHeaders(text) {
  const rules = [];
  let rule = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      rule = { path: line.trim(), set: [], unset: [] };
      rules.push(rule);
      continue;
    }
    if (!rule) continue;
    const entry = line.trim();
    if (entry.startsWith('!')) {
      rule.unset.push(entry.slice(1).trim().toLowerCase());
      continue;
    }
    const colon = entry.indexOf(':');
    if (colon > 0) rule.set.push({ name: entry.slice(0, colon).trim().toLowerCase(), value: entry.slice(colon + 1).trim() });
  }
  return rules;
}

/** True when a rule's path line matches a URL. A splat matches anything, the empty string too; a placeholder matches one name. */
export function ruleMatches(rulePath, url) {
  const target = rulePath.startsWith('/') ? new URL(url).pathname : url.split('#')[0].split('?')[0];
  const pattern = rulePath
    .split('*')
    .map((part) =>
      part
        .split(/(:[A-Za-z]\w*)/)
        .map((piece) => (/^:[A-Za-z]\w*$/.test(piece) ? '[^/.]+' : piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
        .join(''),
    )
    .join('.*');
  return new RegExp(`^${pattern}$`).test(target);
}

/**
 * The headers Pages sends for a URL. For each matching rule, in file order, the unset names are taken off first,
 * then each set header is set, or added as one more value when an earlier rule set the same name.
 */
export function headersFor(rules, url) {
  const headers = new Map();
  for (const rule of rules) {
    if (!ruleMatches(rule.path, url)) continue;
    for (const name of rule.unset) headers.delete(name);
    for (const { name, value } of rule.set) headers.set(name, [...(headers.get(name) ?? []), value]);
  }
  return headers;
}

/** The policy a drafts page must end with. */
export function expectedPolicy(page) {
  return page === CREATE_PAGE ? CSP.create : CSP.pages;
}

/** The header faults of one drafts page: it must end with exactly one policy, and the right one. */
export function scanHeaders(rules, page, origin = 'https://theludarium.com') {
  const policies = headersFor(rules, origin + page).get('content-security-policy') ?? [];
  if (policies.length !== 1) return [`${policies.length} Content-Security-Policy headers; a drafts page needs exactly one`];
  if (policies[0] !== expectedPolicy(page)) return [`the policy differs from the one in app.ts: ${policies[0]}`];
  return [];
}

// ---------- the installable app (M3) ----------

/** The eight bytes every PNG file starts with. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The width and height a PNG states in its first chunk, or null when the bytes are not a PNG. */
export function pngSize(bytes) {
  if (!bytes || bytes.length < 24) return null;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) if (bytes[i] !== PNG_SIGNATURE[i]) return null;
  // Bytes 12 to 15 name the first chunk, which must be IHDR. Width and height follow, big-endian.
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') return null;
  const whole = (at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  return { width: whole(16), height: whole(20) };
}

/**
 * The manifest and the icons, as built. `read` gives a built text file or null; `readBytes` gives a built file's
 * bytes or null. The manifest must say exactly what DRAFTS_APP and ICON_FILES say, and each icon must be a PNG of
 * its stated size. They are checked whether or not `installable` is on, so the switch is all that is left to turn.
 */
export function scanInstall(read, readBytes) {
  const found = [];
  const text = read(MANIFEST_PATH);
  if (text === null) found.push(`the manifest is not built: ${MANIFEST_PATH}`);
  else {
    let manifest = null;
    try {
      manifest = JSON.parse(text);
    } catch {
      found.push(`the manifest is not JSON: ${MANIFEST_PATH}`);
    }
    if (manifest !== null) {
      for (const fault of manifestFaults(manifest)) found.push(`manifest: ${fault}`);
      for (const icon of Array.isArray(manifest.icons) ? manifest.icons : []) {
        const src = typeof icon?.src === 'string' ? icon.src : '';
        if (!ICON_FILES.some((row) => `${DRAFTS_PATH}${row.file}` === src)) found.push(`manifest: an icon that is not one of the built files: ${src}`);
      }
    }
  }
  for (const row of ICON_FILES) {
    const path = `${DRAFTS_PATH}${row.file}`;
    const bytes = readBytes(path);
    if (bytes === null) {
      found.push(`an app icon is not built: ${path}`);
      continue;
    }
    const size = pngSize(bytes);
    if (size === null) found.push(`an app icon is not a PNG: ${path}`);
    else if (size.width !== row.size || size.height !== row.size) found.push(`an app icon is ${size.width} by ${size.height}, not ${row.size} by ${row.size}: ${path}`);
  }
  return found;
}

/**
 * The head tags of one page. While `installable` is off no page links the manifest or the Home Screen icon, so no
 * browser offers install under a placeholder name. Once it is on, every page links both, from the drafts home path.
 */
export function scanInstallLinks(html, installable) {
  const found = [];
  const links = tagsOf(html).filter((tag) => /^<link\b/i.test(tag));
  const manifest = links.filter((tag) => (attr(tag, 'rel') ?? '').toLowerCase() === 'manifest');
  const apple = links.filter((tag) => (attr(tag, 'rel') ?? '').toLowerCase() === 'apple-touch-icon');
  if (!installable) {
    if (manifest.length > 0) found.push('a manifest link while DRAFTS_APP.installable is off');
    if (apple.length > 0) found.push('an apple-touch-icon link while DRAFTS_APP.installable is off');
    return found;
  }
  if (manifest.length !== 1 || attr(manifest[0], 'href') !== MANIFEST_PATH) found.push(`the page must link the manifest once, at ${MANIFEST_PATH}`);
  if (apple.length !== 1 || attr(apple[0], 'href') !== `${DRAFTS_PATH}apple-touch-icon.png`) found.push(`the page must link the Home Screen icon once, at ${DRAFTS_PATH}apple-touch-icon.png`);
  return found;
}

// ---------- the run ----------

/** Every HTML file under a folder, as paths from that folder. */
function htmlUnder(dir, prefix = '') {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return htmlUnder(path, `${prefix}${name}/`);
    return name.endsWith('.html') ? [`${prefix}${name}`] : [];
  });
}

/** Checks a built site. Returns the faults and one size line per page. */
export function checkDist(dist) {
  const problems = [];
  const sizes = [];
  const isFile = (path) => existsSync(path) && statSync(path).isFile();
  const isBuilt = (path) => isFile(join(dist, path)) || isFile(join(dist, path, 'index.html'));
  const read = (path) => (isFile(join(dist, path)) ? readFileSync(join(dist, path), 'utf8') : null);

  const files = htmlUnder(join(dist, DRAFTS_PATH));
  if (files.length === 0) problems.push(`${DRAFTS_PATH}: no built pages found under ${dist}`);
  const headersFile = join(dist, '_headers');
  const rules = isFile(headersFile) ? parseHeaders(readFileSync(headersFile, 'utf8')) : null;
  if (!rules) problems.push(`${headersFile} is missing`);

  for (const file of files.sort()) {
    const page = DRAFTS_PATH + file.replace(/index\.html$/, '');
    const html = readFileSync(join(dist, DRAFTS_PATH, file), 'utf8');
    const found = scanPage(html, page, isBuilt);
    const assets = assetsOf(html);
    for (const href of assets.styles) {
      const css = read(href);
      if (css === null) found.push(`a style sheet the build does not hold: ${href}`);
      else for (const fault of scanStyle(css)) found.push(`${fault} in ${href}`);
    }
    const scripts = scanScripts(page, assets.scripts, read);
    found.push(...scripts.problems);
    if (rules) found.push(...scanHeaders(rules, page));
    found.push(...scanIndexing(html, page, DRAFTS_APP.listed));
    found.push(...scanInstallLinks(html, DRAFTS_APP.installable));
    sizes.push(`${page}: ${(scripts.bytes / 1024).toFixed(1)} KB of script gzipped in ${scripts.files.length} files, budget ${(budgetFor(page) / 1024).toFixed(0)} KB`);
    for (const fault of found) problems.push(`${page}: ${fault}`);
  }

  // M3: the manifest and the icons are checked on any build that holds drafts pages.
  if (files.length > 0) {
    const readBytes = (path) => (isFile(join(dist, path)) ? readFileSync(join(dist, path)) : null);
    for (const fault of scanInstall(read, readBytes)) problems.push(`${DRAFTS_PATH}: ${fault}`);
    if (rules) {
      const policies = headersFor(rules, `https://theludarium.com${MANIFEST_PATH}`).get('content-security-policy') ?? [];
      if (policies.length !== 1) problems.push(`${MANIFEST_PATH}: ${policies.length} policies in _headers, there must be one`);
    }
  }

  if (rules) {
    const cache = headersFor(rules, `https://theludarium.com${DRAFTS_PATH}boot.js`).get('cache-control') ?? [];
    if (cache.length !== 1 || !/must-revalidate/.test(cache[0])) problems.push(`${DRAFTS_PATH}boot.js: the must-revalidate cache rule is missing from _headers`);
  }
  const sitemaps = [];
  for (const name of existsSync(dist) ? readdirSync(dist) : []) {
    if (!/^sitemap.*\.xml$/.test(name)) continue;
    const xml = readFileSync(join(dist, name), 'utf8');
    sitemaps.push(xml);
    for (const fault of scanSitemap(xml, DRAFTS_APP.listed)) problems.push(`${name}: ${fault}`);
  }
  if (files.length > 0) for (const fault of scanSitemapHome(sitemaps, DRAFTS_APP.listed)) problems.push(fault);
  // The owner's page is on the site layout, outside the drafts path. It stays out of search whatever `listed` says.
  const owner = read(join(OWNER_PAGE, 'index.html'));
  if (owner !== null) for (const fault of scanIndexing(owner, OWNER_PAGE, DRAFTS_APP.listed)) problems.push(`${OWNER_PAGE}: ${fault}`);
  else if (files.length > 0) problems.push(`${OWNER_PAGE}: the page is missing from the build`);
  // An address under the drafts path that is no page gets the site's 404 page, so that page must exist.
  if (files.length > 0 && !isFile(join(dist, '404.html'))) problems.push('404.html is missing from the build');
  return { problems, sizes };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = process.argv[2] ?? 'dist';
  const { problems, sizes } = checkDist(dist);
  for (const line of sizes) console.log(`drafts-pages-check: ${line}`);
  if (problems.length > 0) {
    for (const line of problems) console.error(`drafts-pages-check: ${line}`);
    console.error(`drafts-pages-check: ${problems.length} problem${problems.length === 1 ? '' : 's'}`);
    process.exitCode = 1;
  } else {
    console.log('drafts-pages-check: every drafts page passes');
  }
}
