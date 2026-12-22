// Source rules for the Cube drafts pages, read from the files. One place writes markup into the page: the painter
// in `src/scripts/drafts/dom.ts`. So `innerHTML` and its kin appear nowhere else. No `console` call names a token,
// a key or another secret. `raw()` marks text as safe without escaping it, so it only ever takes one string literal
// written in this repo. Comments are blanked before the scan, so a comment may name any of these.
// Spec: docs/drafts/PAGES.md sections 1.2 (R8, R9), 7.3 and 12.1.
// Run: node --test tests/drafts/client/sources.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const ROOT = new URL('../../../', import.meta.url);

/** The one file that may write markup into the page. */
const PAINTER = 'src/scripts/drafts/dom.ts';

/** Every file under a folder, as paths from the repo root. */
function filesUnder(folder: string): string[] {
  return readdirSync(new URL(folder, ROOT), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => (entry.isDirectory() ? filesUnder(`${folder}${entry.name}/`) : [folder + entry.name]));
}

const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');

/** Script sources: the pure code, the browser glue and the first-paint file. */
const SCRIPT_FILES = [...filesUnder('src/lib/drafts/client/'), ...filesUnder('src/scripts/drafts/'), ...filesUnder('public/cube-commonwealth/lineup/')].filter((path) => /\.(ts|js|mjs)$/.test(path));

/** Page sources: the shells, the components and the layout. */
const ASTRO_FILES = [...filesUnder('src/pages/cube-commonwealth/lineup/'), ...filesUnder('src/components/drafts/'), 'src/layouts/DraftsLayout.astro'].filter((path) => path.endsWith('.astro'));

/**
 * Script source with its comments blanked. With `strings` the text inside every string and template is blanked
 * too, and only code is left. Line breaks stay, so a position still names its line. It follows nested templates.
 */
function blank(code: string, strings: boolean): string {
  let out = '';
  // One entry per open template hole or the top level: the count of open braces inside it.
  const braces: number[] = [0];
  let inTemplate = false;
  // For each template that a hole interrupted, whether it resumes when the hole closes.
  const resume: boolean[] = [];
  const hide = (char: string): string => (strings && char !== '\n' ? ' ' : char);
  let i = 0;
  while (i < code.length) {
    const char = code[i];
    const next = code[i + 1];
    if (inTemplate) {
      if (char === '\\') {
        out += hide(char) + hide(next ?? '');
        i += 2;
      } else if (char === '`') {
        inTemplate = false;
        out += char;
        i += 1;
      } else if (char === '$' && next === '{') {
        inTemplate = false;
        resume.push(true);
        braces.push(0);
        out += '${';
        i += 2;
      } else {
        out += hide(char);
        i += 1;
      }
      continue;
    }
    if (char === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') {
        out += ' ';
        i += 1;
      }
    } else if (char === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      const stop = end < 0 ? code.length : end + 2;
      out += code.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (char === "'" || char === '"') {
      out += char;
      i += 1;
      while (i < code.length && code[i] !== char && code[i] !== '\n') {
        if (code[i] === '\\') {
          out += hide(code[i]) + hide(code[i + 1] ?? '');
          i += 2;
        } else {
          out += hide(code[i]);
          i += 1;
        }
      }
      out += code[i] ?? '';
      i += 1;
    } else if (char === '`') {
      inTemplate = true;
      out += char;
      i += 1;
    } else if (char === '}' && braces.length > 1 && braces[braces.length - 1] === 0) {
      braces.pop();
      inTemplate = resume.pop() ?? false;
      out += char;
      i += 1;
    } else {
      if (char === '{') braces[braces.length - 1] += 1;
      if (char === '}') braces[braces.length - 1] -= 1;
      out += char;
      i += 1;
    }
  }
  return out;
}

/** The line a position is on, from 1. */
const lineAt = (text: string, at: number): number => text.slice(0, at).split('\n').length;

/** Ways to write markup into a page, or to run text as code. */
const WRITERS = /\b(innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|setHTMLUnsafe|srcdoc)\b|\bdocument\s*\.\s*write(ln)?\b|\beval\s*\(|\bnew\s+Function\b/g;

/** Where a file writes markup, as `path:line word`. */
function writersIn(path: string, code: string): string[] {
  return [...blank(code, true).matchAll(WRITERS)].map((match) => `${path}:${lineAt(code, match.index)} ${match[0]}`);
}

/** The arguments of every call that starts at a match of `opener`, up to its closing bracket. */
function callsOf(text: string, opener: RegExp): { at: number; args: string }[] {
  const calls: { at: number; args: string }[] = [];
  for (const match of text.matchAll(opener)) {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    while (end < text.length && depth > 0) {
      if ('([{'.includes(text[end])) depth += 1;
      if (')]}'.includes(text[end])) depth -= 1;
      end += 1;
    }
    calls.push({ at: match.index, args: text.slice(start, end - 1) });
  }
  return calls;
}

/** Names that hold a secret: a token, a key, a door, a cookie, the fragment, or a request body that carries one. */
const SECRET = /token|secret|password|cookie|hostkey|doorkey|doorcode|\bkey\b|\bdoor\b|\bhash\b|\bbody\b/i;

/** Where a console call names a secret, as `path:line`. String text is blanked first: only names count. */
function consoleLeaks(path: string, code: string): string[] {
  const text = blank(code, true);
  return callsOf(text, /\bconsole\s*\.\s*\w+\s*\(/g)
    .filter((call) => SECRET.test(call.args))
    .map((call) => `${path}:${lineAt(code, call.at)} console call names ${call.args.match(SECRET)?.[0]}`);
}

/** Where `raw(` is called with anything but one string literal, as `path:line`. */
function rawMisuse(path: string, code: string): string[] {
  const text = blank(code, false);
  const hits: string[] = [];
  for (const call of callsOf(text, /(?<![\w$.])raw\s*\(/g)) {
    // The function's own declaration is not a call.
    if (/\bfunction\s+$/.test(text.slice(Math.max(0, call.at - 12), call.at))) continue;
    const arg = call.args.trim().replace(/,\s*$/, '');
    const literal = /^'(?:[^'\\\n]|\\.)*'$/.test(arg) || /^"(?:[^"\\\n]|\\.)*"$/.test(arg) || (/^`(?:[^`\\]|\\.)*`$/.test(arg) && !arg.includes('${'));
    if (!literal) hits.push(`${path}:${lineAt(code, call.at)} raw(${arg.slice(0, 40)})`);
  }
  return hits;
}

test('the scanners know their marks', () => {
  const code = [
    "const a = 'it is // not a comment'; // el.innerHTML = a",
    '/* document.write(a) */',
    'const b = `text ${cond ? `inner ${a} innerHTML` : "outerHTML"} more`; el.outerHTML = b;',
    'el.insertAdjacentHTML("beforeend", b); document.write(b);',
    "console.log('token refused');",
    'console.warn("failed", hostToken);',
    'console.error(error.message);',
    "raw('<b>');",
    'raw(`<i>`);',
    'raw(`<i>${a}`);',
    'raw(a);',
    "raw('a' + b);",
    'export function raw(trusted: string) {}',
    'draw(a); x.raw(a);',
  ].join('\n');
  assert.deepEqual(writersIn('f.ts', code), ['f.ts:3 outerHTML', 'f.ts:4 insertAdjacentHTML', 'f.ts:4 document.write']);
  assert.deepEqual(consoleLeaks('f.ts', code), ['f.ts:6 console call names Token']);
  assert.deepEqual(rawMisuse('f.ts', code), ['f.ts:10 raw(`<i>${a}`)', 'f.ts:11 raw(a)', "f.ts:12 raw('a' + b)"]);
  assert.equal(blank(code, true).split('\n').length, code.split('\n').length, 'lines keep their numbers');
});

test('the scan covers real files, the painter among them', () => {
  assert.ok(SCRIPT_FILES.includes(PAINTER));
  assert.ok(SCRIPT_FILES.includes('src/lib/drafts/client/html.ts'));
  assert.ok(SCRIPT_FILES.includes('public/cube-commonwealth/lineup/boot.js'));
  assert.ok(SCRIPT_FILES.length >= 30 && ASTRO_FILES.length >= 7);
});

test('only the painter writes markup into the page', () => {
  const hits = SCRIPT_FILES.filter((path) => path !== PAINTER).flatMap((path) => writersIn(path, read(path)));
  assert.deepEqual(hits, []);
});

test('no page shell writes markup with a script or an event attribute', () => {
  for (const path of ASTRO_FILES) {
    const text = read(path);
    assert.ok(!/\b(innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write/.test(text), `${path} writes markup`);
    assert.ok(!/<[a-zA-Z][^<>]*\son[a-z]+\s*=/.test(text), `${path} has an event attribute`);
    assert.ok(!/<[a-zA-Z][^<>]*\sstyle\s*=/.test(text), `${path} has a style attribute`);
    assert.ok(!/define:vars/.test(text), `${path} uses define:vars, which makes an inline script or style`);
    // A script in a shell is the one processed script that imports its entry, or an outside-file tag.
    for (const match of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      const [, attrs, body] = match;
      if (/\bsrc=/.test(attrs)) continue;
      assert.equal(attrs.trim(), '', `${path}: a processed script takes no attribute`);
      assert.match(body.trim(), /^import '@\/scripts\/drafts\/[a-z]+';$/, `${path}: the script only imports its entry`);
    }
  }
});

test('markup set at build time comes only from the table picture on the home shell and the screen pictures of the user guide', () => {
  const users = ASTRO_FILES.filter((path) => /set:html/.test(read(path)));
  assert.deepEqual(users.sort(), ['src/pages/cube-commonwealth/lineup/guide/index.astro', 'src/pages/cube-commonwealth/lineup/index.astro']);
  // Every such use sets a string a pure render made at build time: the table picture, or a picture from guide.ts.
  const guide = read('src/pages/cube-commonwealth/lineup/guide/index.astro');
  for (const match of guide.matchAll(/set:html=\{([^}]*)\}/g)) assert.match(match[1], /^(icon|screens\.[a-zA-Z]+|screens\[[a-z.]+\])$/, `the guide sets ${match[1]}`);
});

test('no console call names a token, a key or a door code', () => {
  assert.deepEqual(SCRIPT_FILES.flatMap((path) => consoleLeaks(path, read(path))), []);
});

test('raw() is called only with one string literal', () => {
  assert.deepEqual(SCRIPT_FILES.flatMap((path) => rawMisuse(path, read(path))), []);
});

test('the first-paint file stays small, imports nothing and stores nothing', () => {
  const path = 'public/cube-commonwealth/lineup/boot.js';
  const code = read(path);
  assert.ok(Buffer.byteLength(blank(code, false).replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n')) < 1024, 'under 1 KB without its comments');
  const text = blank(code, true);
  assert.ok(!/\bimport\b|\bfetch\b|XMLHttpRequest|sendBeacon|setItem|document\.cookie/.test(text));
});

// ---------- the shells ----------

const LAYOUT = 'src/layouts/DraftsLayout.astro';
const BAR = 'src/components/drafts/DraftsBar.astro';
const NOTICE = 'src/components/drafts/FanContentNotice.astro';
const SHELLS = ['index.astro', 'host/index.astro', 'new/index.astro', 'gallery/index.astro', 'screen/index.astro'].map((name) => `src/pages/cube-commonwealth/lineup/${name}`);

/** An `.astro` file's markup: the part after its code fence, with HTML comments off. */
const markupOf = (path: string): string => read(path).replace(/^---[\s\S]*?\n---\n/, '').replace(/<!--[\s\S]*?-->/g, '');

/** The `data-part` names a file's markup holds. */
const partsIn = (path: string): string[] => [...markupOf(path).matchAll(/data-part="([^"]+)"/g)].map((match) => match[1]);

test('every shell stands on the drafts layout, with one h1, a noscript line and the main part', () => {
  for (const path of SHELLS) {
    const text = read(path);
    const markup = markupOf(path);
    assert.match(text, /import DraftsLayout from '@\/layouts\/DraftsLayout\.astro';/, path);
    assert.match(markup, /<DraftsLayout\b/, path);
    assert.equal((markup.match(/<h1[\s>]/g) ?? []).length, 1, `${path} has one h1`);
    assert.match(markup, /<noscript[\s>]/, path);
    assert.equal(partsIn(path).filter((name) => name === 'main').length, 1, `${path} has one main part`);
    assert.equal(new Set(partsIn(path)).size, partsIn(path).length, `${path} names each part once`);
  }
});

test('the frame holds every outer slot a render may fill', () => {
  const frame = [...partsIn(LAYOUT), ...partsIn(BAR)];
  assert.deepEqual(frame.sort(), ['banner', 'nav', 'sheet', 'status', 'strip', 'tabs', 'top']);
  assert.ok(partsIn('src/pages/cube-commonwealth/lineup/host/index.astro').includes('side'));
  // The gallery frame brings every part itself, since the layout gives that page none.
  assert.deepEqual(partsIn('src/pages/cube-commonwealth/lineup/gallery/index.astro').sort(), ['banner', 'controls', 'extras', 'main', 'nav', 'sheet', 'side', 'status', 'strip', 'tabs']);
  const layout = markupOf(LAYOUT);
  assert.match(layout, /data-drafts-root/);
  assert.match(layout, /<dialog\b[^>]*\bdata-sheet\b/);
  assert.match(layout, /data-live="polite"[^>]*aria-live="polite"/);
  assert.match(layout, /data-live="alert"[^>]*role="alert"/);
  assert.match(layout, /class="skip-link" href="#dr-main"/);
  assert.match(layout, /<main id="dr-main"/);
});

test('the create shell hands the human check to its entry on the root, from the shared site key', () => {
  const layout = markupOf(LAYOUT);
  assert.match(layout, /data-drafts-root data-site-key=\{humanCheck\?\.siteKey\} data-preview=\{humanCheck \? String\(humanCheck\.preview\) : undefined\}/);
  const create = read('src/pages/cube-commonwealth/lineup/new/index.astro');
  assert.match(create, /import \{ TURNSTILE_SITE_KEY \} from '@\/lib\/config';/);
  assert.match(create, /import \{ IS_PREVIEW \} from '@\/lib\/env';/);
  assert.match(create, /siteKey: IS_PREVIEW \? TEST_SITE_KEY : TURNSTILE_SITE_KEY, preview: IS_PREVIEW/);
  assert.match(markupOf('src/pages/cube-commonwealth/lineup/new/index.astro'), /humanCheck=\{humanCheck\}/);
  // The live key has one home, and no other shell asks for a human check.
  assert.ok(!/0x4[A-Za-z0-9]{10,}/.test(create), 'the live site key is imported, never pasted');
  for (const path of SHELLS.filter((name) => !name.endsWith('new/index.astro'))) assert.ok(!/humanCheck|SITE_KEY/.test(read(path)), path);
  // The entry reads these two names.
  const entry = read('src/scripts/drafts/new.ts');
  assert.match(entry, /\[data-drafts-root\]\[data-site-key\]/);
  assert.match(entry, /dataset\.preview === 'true'/);
});

test('the start page learns who may start a draft from the server alone, and falls back to asking for the key', () => {
  const entry = read('src/scripts/drafts/new.ts');
  // One read, applied once, and only a sure answer changes the page.
  assert.equal((entry.match(/loadCreateRule\(/g) ?? []).length, 1);
  assert.match(entry, /void loadCreateRule\(deps\)\.then\(\(rule\) => \{\s*if \(rule === null \|\| page\.signal\.aborted \|\| model\.create !== undefined\) return;\s*model\.create = rule\.mode;/);
  // The model starts with no mode, so a read that fails leaves the page as it was before the read existed.
  const model = /const model: NewModel = \{([\s\S]*?)\n  \};/.exec(entry)?.[1] ?? '';
  assert.ok(model.includes('trouble: null') && !/\bcreate\b/.test(model), 'no mode is assumed');
  // The server's answer to a create corrects the page: no key refused means key mode; closed means closed.
  assert.match(entry, /case 'host-key':[\s\S]{0,200}if \(body\.hostKey === undefined\) model\.create = 'key';/);
  assert.match(entry, /case 'creation-closed':[\s\S]{0,200}model\.create = 'closed';/);
  // A closed site is announced in the card's own words, so the page says one sentence for one state.
  assert.match(entry, /case 'creation-closed':[\s\S]{0,300}alarm\(L\.closedHead\);/);
  assert.ok(!(/case 'creation-closed':([\s\S]*?)break;/.exec(entry)?.[1] ?? 'alarm(settled.message)').includes('settled.message'), 'not in the server sentence, which words it another way');
  // Key mode keeps its reload line word for word; the softer line is swapped in only once the server says open.
  assert.ok(entry.includes("reloaded: 'The page reloaded before the draft was confirmed. Type the host key and try again.',"));
  assert.ok(entry.includes("reloadedOpen: 'The page reloaded before the draft was confirmed. If you typed a host key, type it again. Then try again.',"));
  assert.match(entry, /else model\.errors = \{ \[NEW_ERROR\.retry\]: SAID\.reloaded \};/);
  assert.equal((entry.match(/SAID\.reloadedOpen/g) ?? []).length, 1);
  assert.match(entry, /if \(rule\.mode === 'open' && model\.errors\[NEW_ERROR\.retry\] === SAID\.reloaded\) model\.errors = \{ \.\.\.model\.errors, \[NEW_ERROR\.retry\]: SAID\.reloadedOpen \};/);
  // A keyed create that must wait, where the key is optional, marks the key field with the way on. Never in key mode.
  assert.match(entry, /if \(code === 'slow' && body\.hostKey !== undefined && model\.create === 'open'\) model\.errors = \{ \.\.\.model\.errors, \[NEW_ERROR\.keyWay\]: L\.keyOpenWrong \};/);
  // The one repaint of the key part puts the caret or selection back for a person typing in it.
  assert.match(entry, /selectionStart[\s\S]{0,400}paint\(\);[\s\S]{0,300}setSelectionRange\(caret\.start, caret\.end/);
  // The page never decides the mode for itself, and never stops a create for want of a key.
  assert.ok(!/model\.create = 'open'/.test(entry), 'only the server calls a site open');
  assert.ok(!/\.required\b|setAttribute\('required'|reportValidity|checkValidity/.test(entry));
  // The mode is not baked into the page at build time, where it would go stale: the shell names no mode.
  const shell = read('src/pages/cube-commonwealth/lineup/new/index.astro');
  assert.ok(!/DRAFTS_CREATE|data-create|creationMode/.test(shell));
  assert.equal((shell.match(/<script\b/g) ?? []).length, 1, 'one bundled script, nothing inline');
  // The key is read at send from its field alone, and an empty one is sent as no key.
  assert.match(entry, /const hostKey = keyField\(\)\?\.value \?\? '';/);
  assert.match(read('src/lib/drafts/client/actions.ts'), /hostKey === '' \? \{\} : \{ hostKey \}|hostKey !== ''/);
});

test('the shared styles: bar chips tap at 44 px, the laptop round view has no tab bar, the gallery leads with a screen', () => {
  const css = read('src/styles/drafts/base.css');
  const chip = css.match(/\.dr-bar button\.dr-chip,\s*\.dr-bar a\.dr-chip \{([^}]*)\}/);
  assert.ok(chip !== null);
  assert.match(chip[1], /min-height: 44px;/);
  assert.match(chip[1], /border: 6px solid transparent;/);
  assert.match(css, /@media \(min-width: 60rem\) \{\s*\.dr-app:has\(\.dr-main \.dr-p-aside--wide\) > \.dr-dock > \[data-part='tabs'\] \{\s*display: none;/);
  assert.match(read('src/lib/drafts/client/render-player.ts'), /class="dr-p-aside dr-p-aside--wide"/, 'the class the tab bar rule reads');
  // The gallery: the pickers come first in the markup but only two stay in view, and the frame is next.
  const gallery = markupOf('src/pages/cube-commonwealth/lineup/gallery/index.astro');
  const order = ['data-part="controls"', 'data-gallery-frame', 'data-part="extras"'].map((mark) => gallery.indexOf(mark));
  assert.ok(order.every((at) => at >= 0) && order[0] < order[1] && order[1] < order[2]);
  const entry = read('src/scripts/drafts/gallery.ts');
  assert.match(entry, /<details class="dr-gallery__more" data-gallery-more/);
  assert.match(entry, /choices: false,/, 'the extra pickers start shut');
  assert.match(css, /\.dr-gallery__picks \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
});

test('the layout carries no site chrome, and the head tags the build needs', () => {
  for (const path of ASTRO_FILES) {
    const text = read(path);
    assert.ok(!/BaseLayout|ConsentBanner|components\/(Header|Footer|Newsletter|Kit)/.test(text.replace(/^\/\/.*$/gm, '')), `${path} pulls in site chrome`);
    assert.ok(!/<form\b|<iframe\b|<img\b/.test(markupOf(path)), `${path} holds a form, a frame or a picture file`);
    assert.ok(!/\/ott\.js|gtag|googletagmanager/.test(markupOf(path)), `${path} names analytics`);
  }
  const layout = markupOf(LAYOUT);
  assert.equal((layout.match(/<script\b/g) ?? []).length, 1);
  assert.match(layout, /<script is:inline src="\/cube-commonwealth\/lineup\/boot\.js"><\/script>/);
  assert.match(layout, /<title>\{title\}<\/title>/);
  assert.match(layout, /<meta name="description" content=\{description\} \/>/);
  assert.match(layout, /<link rel="canonical" href=\{canonical\} \/>/);
  assert.match(layout, /\{noindex && <meta name="robots" content="noindex" \/>\}/);
  assert.match(read(LAYOUT), /const noindex = !\(listed && \(page === 'player' \|\| page === 'guide'\)\);/, 'only the home view and the user guide are ever indexed');
  assert.match(read(LAYOUT), /const app = page !== 'gallery' && page !== 'guide';/, 'the guide is a reading page: no dock, no sheet, no live region');
  assert.match(layout, /<a href=\{PAGES\.guide\}>User guide<\/a>/, 'every Lineup page links the guide from its foot');
  // The site search reads a page only when it is indexed, under the section its path gives, as on the site layout.
  assert.match(read(LAYOUT), /const section = noindex \? undefined : `section:\$\{searchSection\(Astro\.url\.pathname\)\}`;/);
  assert.match(layout, /<main id="dr-main"[^>]* data-pagefind-body=\{section \? true : undefined\} data-pagefind-filter=\{section\} data-pagefind-meta=\{section\}>/);
  assert.equal((layout.match(/data-pagefind-body/g) ?? []).length, 1, 'one search body, on the main area');
  // The way back to the community hub shows once the pages are listed.
  assert.match(layout, /\{listed && <a href=\{HUB\}>Cube Commonwealth<\/a>\}/);
  assert.match(read(LAYOUT), /const HUB = '\/cube-commonwealth\/';/);
  assert.match(layout, /<meta property="og:image" content=\{image\} \/>/);
  assert.match(layout, /viewport-fit=cover/);
  assert.ok(!/user-scalable|maximum-scale/.test(layout), 'people may zoom');
  assert.equal((layout.match(/<meta name="theme-color"/g) ?? []).length, 2, 'one bar tint per scheme');
  // Install tags wait for the owner's name and icon.
  for (const tag of ['rel="manifest"', 'rel="apple-touch-icon"', 'apple-mobile-web-app-title']) {
    assert.match(layout, new RegExp(`\\{installable && <[a-z]+ [^\\n]*${tag}`), `${tag} sits behind installable`);
  }
});

test('the Fan Content note is on every page and its one outside link is safe', () => {
  assert.match(markupOf(LAYOUT), /<FanContentNotice \/>/);
  const links = [...markupOf(NOTICE).matchAll(/<a\b[^>]*>/g)].map((match) => match[0]);
  assert.equal(links.length, 1);
  assert.match(links[0], /href="https:\/\/company\.wizards\.com\//);
  assert.match(links[0], /rel="noopener noreferrer"/);
  assert.match(markupOf(NOTICE), /Fan Content Policy/);
  assert.match(markupOf(NOTICE), /Not\s+approved or endorsed by Wizards/);
});

test('page links in the shells are plain paths with no query string', () => {
  for (const path of ASTRO_FILES) {
    for (const match of markupOf(path).matchAll(/\bhref="([^"]*)"/g)) {
      const href = match[1];
      assert.ok(/^(\/[a-z0-9/-]*\/|#[a-z-]+|https:\/\/[^?"]+|\/favicon\.svg)$/.test(href), `${path}: ${href}`);
    }
  }
});

// ---------- linked and listed (2026-12-22) ----------

test('only the home view and the user guide are left off the list of pages kept out of the sitemap', () => {
  const config = read('astro.config.mjs');
  const list = config.slice(config.indexOf('const NOT_IN_SITEMAP = ['), config.indexOf('];', config.indexOf('const NOT_IN_SITEMAP = [')));
  const kept = new Set([...list.matchAll(/'(\/[^']*)'/g)].map((match) => match[1]));
  assert.ok(kept.size > 20, 'the list was read');
  assert.ok(!kept.has('/cube-commonwealth/lineup/'), 'the home view is in the sitemap');
  assert.ok(!kept.has('/cube-commonwealth/lineup/guide/'), 'the user guide is in the sitemap');
  for (const path of ['host/', 'new/', 'gallery/', 'screen/']) assert.ok(kept.has(`/cube-commonwealth/lineup/${path}`), `${path} stays out of the sitemap`);
  assert.ok(kept.has('/cube-commonwealth/where-we-play/admin/drafts/'), 'the owner page stays out of the sitemap');
  assert.match(read('src/pages/cube-commonwealth/where-we-play/admin/drafts.astro'), /<BaseLayout title="Drafts" description="[^"]+" noindex>/);
});

test('the home shell has a search description of 150 to 160 characters and keeps the demo picture out of the site search', () => {
  const home = markupOf(SHELLS[0]);
  const description = home.match(/<DraftsLayout\s+title=\{DRAFTS_APP\.name\}\s+description="([^"]+)"\s+page="player"/)?.[1] ?? '';
  assert.ok(description.length >= 150 && description.length <= 160, `${description.length} characters`);
  assert.ok(/Cube/.test(description) && !/\bcubes?\b/.test(description));
  assert.match(home, /<div class="dr-hero__art" aria-hidden="true" data-pagefind-ignore>/);
  assert.match(home, /<noscript data-pagefind-ignore>/);
  // Nothing of a real draft is in the static page: no slug, no fragment, no fetch at build.
  assert.ok(!/#d=|fetch\(|API\.drafts/.test(read(SHELLS[0])));
  // No other shell asks for the site search or lifts its own noindex.
  for (const path of [...SHELLS, LAYOUT, BAR, NOTICE]) assert.ok(!/content="index|data-pagefind-body="?true/.test(markupOf(path)), path);
});

test('the site links the Lineup from the hub, the events calendar and the Play page, each behind the listed switch', () => {
  const hub = read('src/pages/cube-commonwealth/index.astro');
  assert.match(hub, /lineupListed && \(\s*<article class="card cc-lineup" aria-labelledby="cc-lineup-title">/);
  assert.match(hub, /<a class="button button--ghost" href=\{PAGES\.home\}>Open the Lineup<\/a>/);
  const card = hub.slice(hub.indexOf('<article class="card cc-lineup"'), hub.indexOf('</article>', hub.indexOf('<article class="card cc-lineup"')));
  assert.ok(!/<form\b|Newsletter|sponsored|\$\d|lounge/i.test(card), 'no form, price, paid link or lounge on the card');
  const events = read('src/pages/cube-commonwealth/events/index.astro');
  assert.match(events, /DRAFTS_APP\.listed && \(\s*<p class="cal-how__next">\s*On draft night, <a href=\{PAGES\.home\}>\{DRAFTS_APP\.name\}<\/a>/);
  const play = read('src/pages/play/index.astro');
  assert.match(play, /const EXTRA = listed \? \[\{ group: 'Play in person', href: PAGES\.home, label: DRAFTS_APP\.name, description: DRAFTS_APP\.description \}\] : \[\];/);
  assert.match(play, /\[PAGES\.home\]: \{\s*blurb: '[^']+',\s*cta: 'Open the Lineup',/);
  // The menu holds no Cube Commonwealth tool, so it does not hold this one. The short address is '/lineup' since 2026-12-22.
  assert.ok(!read('src/lib/site.ts').includes('/cube-commonwealth/lineup/'));
  assert.ok(/^\/lineup \/cube-commonwealth\/lineup\/ 302$/m.test(read('public/_redirects')), 'the short address forwards to the Lineup home');
  assert.ok(!/^\/drafts\/?\s/m.test(read('public/_redirects')), 'no second short address');
});
