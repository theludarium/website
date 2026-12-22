// The Lineup user guide (/cube-commonwealth/lineup/guide/), read from its source and from the pictures it draws.
// It holds the page to what it promises: every link inside the page lands on a section, the words keep the house
// rules, the pictures are real screens from the renders, and every button, tab and message the guide names is still
// written that way in the app. A label that changes in a render fails here until the guide says the new words.
// It also holds what the page must never carry: a price, an email form, an affiliate link, another app's name.
// Spec: docs/drafts/PAGES.md section 2.5.
// Run: node --test tests/drafts/client/guide.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DRAFTS_APP, PAGES } from '../../../src/lib/drafts/client/app.ts';
import { moment, MOMENTS } from '../../../src/lib/drafts/client/fixtures.ts';
import { GUIDE_SCREEN_NAMES, guideIcon, guideScreens } from '../../../src/lib/drafts/client/guide.ts';
import { NEW_LABEL } from '../../../src/lib/drafts/client/render-new.ts';
import { DRAFT_LIMITS, DRAFT_MESSAGES } from '../../../src/lib/drafts/shared.ts';
import { a11yFaults, SHELL_IDS } from './a11y.ts';

const ROOT = new URL('../../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');

const PAGE = 'src/pages/cube-commonwealth/lineup/guide/index.astro';
const MODULE = 'src/lib/drafts/client/guide.ts';
const SHEET = 'src/styles/drafts/guide.css';

const source = read(PAGE);
const fence = source.indexOf('\n---\n');
const code = source.slice(0, fence);
const markup = source.slice(fence + 5).replace(/<!--[\s\S]*?-->/g, '');

/** Markup as the words a reader sees: tags off, the explicit spaces of the page read as spaces, entities read. */
const wordsOf = (text: string): string =>
  text
    .replace(/\{' '\}/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

/** The section anchors the page declares in `A`. */
const anchors = new Map<string, string>();
{
  const block = code.match(/const A = \{([\s\S]*?)\} as const;/)?.[1] ?? '';
  for (const match of block.matchAll(/^\s*([a-zA-Z]+): '([^']+)',$/gm)) anchors.set(match[1], match[2]);
}

const screens = guideScreens();

test('every link inside the guide lands on a section that is there', () => {
  assert.ok(anchors.size >= 20, `${anchors.size} anchors read`);
  const values = [...anchors.values()];
  assert.equal(new Set(values).size, values.length, 'each anchor is its own');
  for (const value of values) {
    // The source test for page links allows lowercase letters and hyphens after the #.
    assert.match(value, /^[a-z]+(-[a-z]+)*$/, value);
    assert.ok(!SHELL_IDS.includes(value) && !value.startsWith('dr-') && !value.startsWith('gd-'), `${value} is no shell or render id`);
  }
  // Every anchor is the id of exactly one element.
  const ids = [...markup.matchAll(/\sid=\{A\.([a-zA-Z]+)\}/g)].map((match) => match[1]);
  assert.deepEqual([...ids].sort(), [...anchors.keys()].sort(), 'each anchor is set as an id once');
  // Every use of an anchor, in the contents, a link or a label, names one that exists.
  const used = [...source.matchAll(/\bA\.([a-zA-Z]+)\b/g)].map((match) => match[1]);
  assert.ok(used.length > ids.length);
  for (const key of used) assert.ok(anchors.has(key), `A.${key} is declared`);
  for (const match of markup.matchAll(/aria-labelledby=\{A\.([a-zA-Z]+)\}/g)) assert.ok(ids.includes(match[1]), `the label ${match[1]} is an id`);
  // No id and no in-page link is written by hand, so none can drift from `A`.
  assert.ok(!/\sid="/.test(markup), 'no literal id');
  assert.ok(!/href="#/.test(markup) && !/href=\{`#(?!\$\{(A\.[a-zA-Z]+|item\.id)\}`)/.test(markup), 'every in-page link is built from A');
  const linked = [...markup.matchAll(/href=\{`#\$\{A\.([a-zA-Z]+)\}`\}/g)].map((match) => match[1]);
  assert.deepEqual(linked.sort(), ['hosts', 'players'], 'the two ways on from the hero');
  // The contents: each entry names an anchor, and the big sections are all there, in page order.
  const contents = [...(code.match(/const CONTENTS[\s\S]*?\n\];/)?.[0] ?? '').matchAll(/\{ id: A\.([a-zA-Z]+), label: '([^']+)' \}/g)].map((match) => match[1]);
  assert.deepEqual(contents, ['steps', 'players', 'hosts', 'room', 'install', 'trouble', 'privacy']);
  const at = contents.map((key) => markup.indexOf(`id={A.${key}}`));
  assert.ok(at.every((where, i) => where > 0 && (i === 0 || where > at[i - 1])), 'the contents follow the page');
  assert.match(markup, /<nav class="dr-gd-toc" aria-label="In this guide">/);
  assert.match(markup, /\{CONTENTS\.map\(\(item\) => <li><a href=\{`#\$\{item\.id\}`\}>\{item\.label\}<\/a><\/li>\)\}/);
  // Links off the page are plain site paths.
  const paths = [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(paths.sort(), ['/cube-commonwealth/', '/cube-commonwealth/cubes/', '/cube-commonwealth/events/', '/privacy/']);
  assert.equal((markup.match(/href=\{PAGES\.home\}/g) ?? []).length, 2, 'the app is one tap away at the top and at the end');
});

test('the guide keeps the house rules: no dash characters, one h1, sentence case headings', () => {
  for (const path of [PAGE, MODULE, SHEET]) {
    const text = read(path);
    assert.ok(!text.includes('\u2014'), `${path} holds an em dash`);
    assert.ok(!text.includes('\u2013'), `${path} holds an en dash`);
  }
  for (const [name, html] of Object.entries(screens)) assert.ok(!/[\u2013\u2014]/.test(html), `the ${name} picture holds a dash`);
  assert.equal((markup.match(/<h1[\s>]/g) ?? []).length, 1);
  assert.match(markup, /<h1 class="dr-gd-h1">Draft night with \{DRAFTS_APP\.name\}<\/h1>/);
  // Sentence case: after the first word, a capital starts only a name the house rules or the app capitalize.
  const NAMES = new Set(['Cube', 'Cubes', 'Home', 'Screen', 'Lineup', 'Ludarium', 'The', 'iPhone', 'iPad', 'Android']);
  const headings = [...markup.matchAll(/<h[2-4]\b[^>]*>([^<{]+)<\/h[2-4]>/g)].map((match) => match[1].trim());
  const titles = [...code.matchAll(/(?:title|label): '([^']+)'/g)].map((match) => match[1]);
  assert.ok(headings.length >= 25 && titles.length >= 12, `${headings.length} headings and ${titles.length} titles read`);
  for (const heading of [...headings, ...titles]) {
    for (const word of heading.split(/\s+/).slice(1)) assert.ok(!/^[A-Z]/.test(word) || NAMES.has(word.replace(/[^A-Za-z]/g, '')), `"${heading}" is in sentence case`);
  }
  // The Magic format is always a capital C, in the words and in the head.
  assert.ok(!/\bcubes?\b/.test(wordsOf(markup)));
});

test('the guide is an indexed page of the Lineup with a title and a search description of 150 to 160 characters', () => {
  assert.equal(PAGES.guide, '/cube-commonwealth/lineup/guide/');
  assert.match(code, /import DraftsLayout from '@\/layouts\/DraftsLayout\.astro';/);
  const head = markup.match(/<DraftsLayout\s+title=\{`\$\{DRAFTS_APP\.name\} user guide`\}\s+description="([^"]+)"\s+page="guide"\s*>/);
  assert.ok(head, 'the layout is asked for the guide page');
  const description = head[1];
  assert.ok(description.length >= 150 && description.length <= 160, `${description.length} characters`);
  assert.ok(/Cube/.test(description) && !/\bcubes?\b/.test(description) && description.includes(DRAFTS_APP.name));
  assert.ok(`${DRAFTS_APP.name} user guide`.length < 70);
  // It is not the home description said again.
  assert.ok(!read('src/pages/cube-commonwealth/lineup/index.astro').includes(description));
  // No noindex of its own, and the layout indexes it with the home view.
  assert.ok(!/noindex/.test(markup));
  assert.match(read('src/layouts/DraftsLayout.astro'), /const noindex = !\(listed && \(page === 'player' \|\| page === 'guide'\)\);/);
  // In the sitemap: the config keeps it off the list of hidden pages.
  assert.ok(!read('astro.config.mjs').includes(`'${PAGES.guide}'`));
});

test('the guide ships no script, no form, no picture file and no style attribute', () => {
  assert.ok(!/<script\b/.test(source), 'no script, so nothing for the strict policy to block');
  assert.ok(!/<form\b|<input\b|<textarea\b|<select\b|<button\b|<iframe\b|<img\b|<dialog\b/.test(markup));
  assert.ok(!/<[a-zA-Z][^<>]*\sstyle\s*=/.test(markup) && !/<style\b/.test(markup) && !/define:vars/.test(source));
  assert.ok(!/\bon[a-z]+\s*=\s*["{]/.test(markup), 'no event attribute');
  const css = read(SHEET);
  assert.ok(!/url\(/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'no url() in the guide styles');
  assert.ok(!/@import/.test(css));
  assert.match(css, /@media print \{/, 'the guide has its own print rules');
  assert.match(css, /\[data-drafts-page='guide'\] \.dr-gd-toc,/, 'the contents stay off paper');
  // The style sheets the pictures need are imported the way every Lineup page does it.
  for (const name of ['pod', 'player', 'host', 'host-plan', 'screen', 'print', 'install', 'guide']) assert.match(code, new RegExp(`import '@/styles/drafts/${name}\\.css';`), name);
  assert.ok(code.indexOf("import '@/styles/drafts/guide.css';") > code.indexOf("import '@/styles/drafts/print.css';"), 'the guide styles come last');
});

test('the guide names no price, no email form, no affiliate link, no other app and no lounge', () => {
  const words = wordsOf(markup);
  const all = `${code}\n${markup}`;
  assert.ok(!/[$€£]\s?\d|\b\d+\s?(dollars|USD)\b/i.test(all), 'no price');
  assert.ok(!/sponsored|affiliate|amzn\.|amazon\./i.test(all), 'no affiliate link');
  assert.ok(!/newsletter|subscribe|mailto:|type="email"|NewsletterSignup/i.test(all), 'no email capture');
  assert.ok(!/\b(paid|premium|upgrade|pricing|buy|purchase)\b/i.test(words), 'no paid feature');
  assert.ok(!/hedron|companion app|mtg ?arena|\bMTGO\b/i.test(all), 'no other app is named');
  assert.ok(!/lounge/i.test(all), 'nothing about a lounge');
  assert.ok(/\bfree\b/.test(words), 'it does say the app is free');
  // The marks the build check reads as site chrome never appear, even as plain words.
  assert.ok(!/\bG-[A-Z0-9]{8,12}\b|\bgtag\b|googletagmanager|\/ott\.js|data-consent|convertkit|formkit|kit\.com|data-kit-|\bck_|newsletter-form/i.test(all));
  // The host key is named, never described: no value, no hint at its shape.
  assert.ok(/host key/.test(words));
  assert.ok(!/host key (reads|looks|starts|ends|has|contains)\b|key is "|key is \d|\d+ (characters|letters|digits|words) long/i.test(words));
  // Links off the site: none. The Fan Content note with its one link comes from the layout.
  assert.ok(!/https?:\/\//.test(markup));
});

test('the pictures are real screens: the pure renders draw them at build time from the recorded night', () => {
  const module = read(MODULE);
  for (const render of ['renderPlayer', 'renderHost', 'renderScreen', 'printSheets', 'installSheet', 'iconPicture']) {
    assert.match(module, new RegExp(`import \\{[^}]*\\b${render}\\b[^}]*\\} from './[a-z-]+\\.ts';`), `${render} is imported`);
    assert.match(module, new RegExp(`\\b${render}\\(`), `${render} is called`);
  }
  assert.match(module, /import \{ moment \} from '\.\/fixtures\.ts';/);
  assert.ok(!/\braw\(/.test(module), 'no markup is trusted by hand');
  assert.ok(!/hostLink: (?!null)|newLink: (?!null)/.test(module), 'no host link is ever in a model');
  // The page calls the module in its frontmatter and sets what it returns.
  assert.match(code, /import \{ guideIcon, guideScreens \} from '@\/lib\/drafts\/client\/guide';/);
  assert.match(code, /const screens = guideScreens\(\);/);
  assert.match(code, /const icon = guideIcon\(\);/);
  const set = [...markup.matchAll(/set:html=\{([^}]+)\}/g)].map((match) => match[1]);
  assert.equal(set.filter((what) => what === 'icon').length, 1);
  const named = set.filter((what) => /^screens\.[a-zA-Z]+$/.test(what)).map((what) => what.slice(8));
  assert.ok(set.includes('screens[step.screen]'), 'the five steps each set a screen');
  const steps = [...(code.match(/const STEPS[\s\S]*?\n\];/)?.[0] ?? '').matchAll(/screen: '([a-zA-Z]+)',/g)].map((match) => match[1]);
  assert.equal(steps.length, 5, 'five steps');
  const shown = [...steps, ...named];
  assert.deepEqual([...shown].sort(), [...GUIDE_SCREEN_NAMES].sort(), 'every picture is shown once, and every one shown is drawn');
  assert.ok(shown.length >= 8 && shown.length <= 12, `${shown.length} screens`);
  // Each picture sits in an inert box that screen readers and the site search skip, inside a figure with a caption.
  const boxes = [...markup.matchAll(/<div class="dr-gd-art[^"]*"([^>]*)><Fragment set:html=\{screens/g)].map((match) => match[1]);
  assert.equal(boxes.length, named.length + 1);
  for (const attrs of boxes) assert.equal(attrs, ' inert aria-hidden="true" data-pagefind-ignore');
  const figures = [...markup.matchAll(/<figure class="dr-gd-fig[^"]*">([\s\S]*?)<\/figure>/g)].map((match) => match[1]);
  assert.equal(figures.length, boxes.length);
  for (const figure of figures) {
    assert.match(figure, /set:html=\{screens/);
    const caption = figure.match(/<figcaption>([^<]+)<\/figcaption>/)?.[1] ?? '';
    assert.ok(caption.trim().length >= 20 || /\{step\.caption\}/.test(figure), 'a caption says what the picture shows');
  }
  for (const caption of [...code.matchAll(/caption: '([^']+)'/g)].map((match) => match[1])) assert.ok(caption.length >= 20);
});

test('every picture is whole, safe under the page policy, and holds no real door, link or name', () => {
  assert.deepEqual(Object.keys(screens).sort(), [...GUIDE_SCREEN_NAMES].sort());
  const recorded = new Set<string>();
  for (const at of MOMENTS) {
    const door = at.views.host.host?.door ?? null;
    if (door?.code) recorded.add(door.code);
    if (door?.key) recorded.add(door.key);
    recorded.add(at.views.host.draft.slug);
  }
  assert.ok(recorded.size >= 3, 'the recorded doors were read');
  const ids: string[] = [];
  for (const name of GUIDE_SCREEN_NAMES) {
    const html = screens[name];
    assert.ok(html.length > 300, `${name} is drawn`);
    assert.ok(wordsOf(html).length > 40, `${name} has words`);
    // What the strict policy or the build check would refuse.
    assert.ok(!/<script\b|<form\b|<iframe\b|<img\b|<object\b|<embed\b|<base\b/i.test(html), `${name} holds a tag the page may not`);
    assert.ok(!/\sstyle\s*=|\son[a-z]+\s*=|javascript:|data:/i.test(html), `${name} holds an inline style, an event or a data address`);
    assert.ok(!/\b(href|src)="https?:/i.test(html), `${name} links off the site`);
    // Every nested part was set into its holder.
    assert.ok(!/data-part="[^"]+"[^>]*><\/div>/.test(html), `${name} has an empty holder`);
    // No recorded door code, door key or draft address: the pictures show the invented door only.
    for (const secret of recorded) assert.ok(!html.includes(secret), `${name} shows a recorded door or address`);
    assert.ok(!/#d=|[?&]k=|h=[A-Za-z0-9_-]{20,}/.test(html.replace(/<svg[\s\S]*?<\/svg>/g, '')), `${name} writes a draft link out`);
    for (const match of html.matchAll(/\sid="([^"]+)"/g)) ids.push(match[1]);
    // The markup checker of the accessibility pass has nothing to say about ids that point nowhere.
    assert.deepEqual(a11yFaults(html).filter((fault) => /points at|more than once|repeats/.test(fault)), [], name);
  }
  assert.equal(new Set(ids).size, ids.length, 'no id repeats across the pictures');
  for (const id of ids) assert.match(id, /^gd-[a-z]+-/, `${id} carries its picture's prefix`);
  // The door on show is the invented one, and the recorded player is an invented name.
  assert.ok(wordsOf(screens.hostDoor).includes('K7M2Q') && wordsOf(screens.doorSign).includes('K7M2Q') && wordsOf(screens.bigScreen).includes('K7M2Q'));
  assert.equal(moment('lobby').views.player.players.find((player) => player.id === moment('lobby').views.player.me?.playerId)?.handle, 'Juniper');
  // The icon is the one the owner chose, drawn inline with its name.
  assert.match(guideIcon(), /^<svg class="dr-i-icon"[^>]* role="img" aria-label="The Ludarium Lineup icon"/);
  // Pure: a second call draws the same markup.
  assert.deepEqual(guideScreens(), screens);
});

test('what each picture is said to show is what it shows', () => {
  const has = (name: keyof typeof screens, ...words: string[]): void => {
    const text = wordsOf(screens[name]);
    for (const word of words) assert.ok(text.includes(word), `${name} shows "${word}"`);
  };
  has('join', 'Your name', 'Join', 'Just watch', 'Pick your name', '2 to 24 characters');
  has('rank', "You're in, Juniper.", 'My order', 'Lantern', 'Thicket', 'Not ranked', 'Hollow Crown', 'Rank it', 'Avoid', 'Only you and the hosts see your ranking.');
  has('seat', 'Pod 1', 'Thicket', 'Seat 5', 'Why this seat', 'Only you and the hosts see this.', 'See the pod', 'Draft and build', 'You');
  has('round', 'Round 1 of 3', 'You play Sorrel', 'Match 1', 'I won 2-0', 'I won 2-1', 'I lost 1-2', 'I lost 0-2', 'Draw 1-1', 'More', 'Running');
  has('confirm', 'Juniper 2, Sorrel 1. Send?', 'Round 1, match 1', 'Send result', 'Back');
  has('standings', 'Pod 1 standings, after round 3', 'Points', 'Record', 'Juniper', 'Opponents, match wins', 'Game wins', 'Opponents, game wins', 'dropped');
  has('hostDoor', 'The door is open', 'Show to scan', 'Copy the join link', 'New code', 'Big screen link', 'Print the door sign', 'Add a player by name', 'Now', 'Door', 'Players', 'Seats', 'More');
  has('hostPlan', 'The seat plan', 'Seat everyone', 'Plan again', 'Back to open', 'Pod 1', 'Pod 2', 'first choice', 'The vote', '12 players');
  has('hostRound', 'Round 1: 1 of 4 results in.', 'Pause', '+5 min', 'The room', 'Pods');
  has('bigScreen', 'Join the draft', 'Scan to join', 'Cubes on offer', '3 players are in.');
  has('doorSign', 'The Ludarium Lineup', 'Join the draft', 'Door code', 'Pick a name.', 'Fan Content Policy');
  has('install', 'Add The Ludarium Lineup to your Home Screen', 'Scroll down and tap Add to Home Screen.', 'Tap Add in the top corner.', 'Join first, then add it. Your place comes along.', 'Not now');
  // The plan picture is for 12 players in two pods, as its caption says.
  assert.equal((wordsOf(screens.hostPlan).match(/, 6 players/g) ?? []).length, 2);
});

/** Every `.ts` file under a folder, read into one text, with escaped quotes read as the quote. */
function sourcesUnder(folder: string): string {
  return readdirSync(new URL(folder, ROOT), { recursive: true })
    .map(String)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('guide.ts'))
    .map((name) => read(folder + name))
    .join('\n')
    .replace(/\\'/g, "'");
}

test('every button, tab and message the guide names is written that way in the app', () => {
  // Where the app's words live: the renders and their label tables, the engine's sentences, and the page scripts.
  const app = `${sourcesUnder('src/lib/drafts/')}\n${sourcesUnder('src/scripts/drafts/')}`;
  const drawn = GUIDE_SCREEN_NAMES.map((name) => wordsOf(screens[name])).join('\n');
  const labels = [...markup.matchAll(/<b class="dr-gd-ui">([\s\S]*?)<\/b>/g)].map((match) => wordsOf(match[1]));
  const sayings = [...markup.matchAll(/<q class="dr-gd-say">([\s\S]*?)<\/q>/g)].map((match) => wordsOf(match[1]));
  assert.ok(labels.length >= 120, `${labels.length} labels read`);
  assert.ok(sayings.length >= 45, `${sayings.length} sentences read`);
  assert.equal((markup.match(/<b\b/g) ?? []).length, labels.length, 'every b is a label of the app');
  assert.equal((markup.match(/<q\b/g) ?? []).length, sayings.length, 'every q is a sentence of the app');
  const missing = [...new Set([...labels, ...sayings])].filter((words) => !app.includes(words) && !drawn.includes(words));
  assert.deepEqual(missing, [], 'each is in a render, a label table, an engine sentence or a picture');
  // Starting a draft: the key field's label and the closed card's heading are looked up by name, and they are real.
  assert.ok(labels.includes(NEW_LABEL.key) && app.includes(`key: '${NEW_LABEL.key}'`), 'the guide names the host key field as the form labels it');
  assert.ok(sayings.includes(NEW_LABEL.closedHead) && app.includes(`closedHead: '${NEW_LABEL.closedHead}'`), 'the guide quotes the closed card');
  assert.ok(sayings.includes(DRAFT_MESSAGES['host-key']), 'and the wrong key line');
  assert.ok(app.includes(`keyOpenHint: '${NEW_LABEL.keyOpenHint}'`), 'the optional hint is a plain line of the app');
  // Nothing is half a label: none is empty, and none holds markup of its own.
  for (const words of [...labels, ...sayings]) assert.ok(words.length >= 2 && !/[<>{}]/.test(words), words);
  // The tabs are named as the app writes them, in order, where the guide lists them.
  const lead = wordsOf(markup);
  assert.ok(lead.includes('Now , Pod , Standings and Cubes') || lead.includes('Now, Pod, Standings and Cubes'));
  assert.ok(lead.includes('Now , Door , Players , Seats and More') || lead.includes('Now, Door, Players, Seats and More'));
});

test('the guide says only what the privacy page says, and links it', () => {
  const privacy = read('src/pages/privacy/index.astro').replace(/\s+/g, ' ');
  const section = markup.slice(markup.indexOf('id={A.privacy}'), markup.indexOf('<footer class="dr-gd-close">'));
  assert.match(section, /<a class="text-link" href="\/privacy\/">Read the full privacy page<\/a>/);
  const points = [...section.matchAll(/<li>([^<]+)<\/li>/g)].map((match) => match[1].trim());
  assert.equal(points.length, 6);
  // Each point is built from phrases the privacy page holds word for word.
  for (const phrase of [
    'show to everyone who opens that draft',
    'and any Cubes you marked to avoid, go only to the draft',
    'Once the draft closes nobody can see them, and they are deleted soon after',
    'the site sets one cookie on your device',
    'lasts up to 400 days',
    'a short list of your drafts, the name you used last, a few settings',
    'We ask for no email, and the Lineup pages run no analytics and no ads.',
    'Hosts can fix results for 7 days after a draft closes. To have a name changed or a draft removed, ask a host in those 7 days, or write to us any time.',
  ]) {
    assert.ok(privacy.includes(phrase), `the privacy page says: ${phrase}`);
    assert.ok(wordsOf(section).includes(phrase), `the guide says: ${phrase}`);
  }
});

test('the guide is linked quietly: the foot of every Lineup page, the home view and the hub card', () => {
  assert.match(read('src/layouts/DraftsLayout.astro'), /<a href=\{PAGES\.guide\}>User guide<\/a>/);
  assert.match(read('src/pages/cube-commonwealth/lineup/index.astro'), /<p class="dr-hero__line dr-hero__guide"><a class="text-link" href=\{PAGES\.guide\}>Read the user guide<\/a><\/p>/);
  const hub = read('src/pages/cube-commonwealth/index.astro');
  const card = hub.slice(hub.indexOf('<article class="card cc-lineup"'), hub.indexOf('</article>', hub.indexOf('<article class="card cc-lineup"')));
  assert.match(card, /<a class="cc-lineup__guide" href=\{PAGES\.guide\}>User guide<\/a>/);
  // The guide leads back: the app, the hub, the Cube Library and the events calendar.
  const close = markup.slice(markup.indexOf('<footer class="dr-gd-close">'));
  for (const link of ['href={PAGES.home}>Open the Lineup<', 'href="/cube-commonwealth/">Cube Commonwealth<', 'href="/cube-commonwealth/cubes/">Cube Library<', 'href="/cube-commonwealth/events/">Events calendar<']) assert.ok(close.includes(link), link);
  assert.ok(close.includes('The game is the reason. The people are the point.'));
  // Lamplight is on one button only: the way into the app at the top. Every other button is the Felt Green outline.
  assert.equal((markup.match(/class="button"/g) ?? []).length, 1);
  assert.ok((markup.match(/class="button button--ghost"/g) ?? []).length >= 3);
});

test('the guide is true whoever may start a draft: open to anyone, or only to hosts with the key', () => {
  const words = wordsOf(markup);
  // The caps it names are the server's, and the same ones the form's hint names.
  const { open, key } = DRAFT_LIMITS.players;
  assert.ok(words.includes(`Anyone can start a draft of up to ${open} players.`));
  assert.ok(words.includes(`Cube Commonwealth hosts with the host key can run bigger nights, up to ${key} players.`));
  assert.ok(NEW_LABEL.keyOpenHint.includes(`up to ${open} players`) && NEW_LABEL.keyOpenHint.includes(`up to ${key} players`));
  assert.ok(new RegExp(`With the key, a draft holds up to ${key}\\.`).test(words));
  // It still holds if the owner goes back to key mode: the claim is tied to what the form says.
  assert.ok(words.includes('That holds while the form says the key is optional. When it does not say so, only hosts with the key can start a draft.'));
  assert.ok(NEW_LABEL.keyOpenHint.startsWith('Optional.'), 'the form does say so, where it is');
  assert.ok(words.includes('when the form says it is optional, leave it empty'));
  // No line says a key is always needed to start, and none says how to get one beyond asking the owner.
  assert.ok(!/Starting a draft takes the key|needs? the host key to start|hands it to hosts in private/i.test(words));
  assert.ok(!/Have the host key ready\. The owner/.test(words), 'the checklist no longer asks every host for the key');
  assert.ok(words.includes('Expecting more than 40 players? Have the host key ready. You also need it when the form does not say the key is optional.'));
  assert.ok(!/does the form ask for the host key/.test(words), 'the form shows the field in every mode, so that is no test of who needs it');
  assert.equal((words.match(/The owner of the Cube Commonwealth gives it to hosts\./g) ?? []).length, 2);
  assert.ok(!/(email|message|write to|contact|discord)[^.]{0,60}\bkey\b|\bkey\b[^.]{0,60}(email|message us|write to|contact|discord)/i.test(words), 'no way to ask for the key is given');
  // Closed is named, with what stays true while it lasts.
  assert.ok(words.includes('no one can start a draft for the moment. Drafts that are already running keep working.'));
  // A take-over still needs the key, and a host without one is told what that means.
  assert.ok(words.includes('It asks for the door code and the host key'));
  assert.ok(words.includes('take over with the door code and the host key'));
  assert.ok(words.includes('A take-over needs it, with the host key, if you ever lose your host link.'));
  assert.ok(words.includes('Started the draft with no host key? Then a host link is the only way back in, so keep yours in two places.'));
  // The trouble table has the way on for a wrong key that was never needed.
  assert.ok(words.includes('If the form says the key is optional, you can clear the field and start a draft of up to 40 players.'));
});
