// Cube Night for Game Stores: the six lessons in src/content/store-course/, checked against
// the modules in src/lib/cube-as-a-service.ts and the site's writing rules. A lesson that
// drifts (wrong file name, a price, a dash, a dead link, too long or too short) fails here
// before it reaches a build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CUBE_MODULES,
  CUBE_PRODUCTS,
  cubeLessonMinutes,
  cubeLessonUrl,
  cubeLessonWords,
  cubePilotPrice,
  usd,
} from '../src/lib/cube-as-a-service.ts';

const ROOT = join(import.meta.dirname, '..');
const DIR = join(ROOT, 'src/content/store-course');

type Lesson = { slug: string; raw: string; data: Record<string, string>; body: string };

/** The lesson files use plain `key: "value"` front matter, one key per line. */
function read(slug: string): Lesson {
  const raw = readFileSync(join(DIR, `${slug}.md`), 'utf8');
  const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(match, `${slug}: front matter between two --- lines`);
  const data: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    const pair = line.match(/^([A-Za-z]+):\s*(.*)$/);
    if (pair) data[pair[1]] = pair[2].replace(/^"(.*)"$/, '$1').replace(/\\"/g, '"');
  }
  return { slug, raw, data, body: match[2] };
}

const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.md'))
  .map((f) => f.replace(/\.md$/, ''))
  .sort();
const lessons = CUBE_MODULES.filter((m) => files.includes(m.lesson)).map((m) => ({ mod: m, lesson: read(m.lesson) }));

/** The body without link targets and code, so a rule about words does not trip on an address. */
function words(body: string): string {
  return body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/https?:\/\/\S+/g, ' ');
}

/** Internal links in a lesson, as written. */
function internalLinks(body: string): string[] {
  return [...body.matchAll(/\]\((\/[^)\s]*)\)/g)].map((m) => m[1]);
}

/** Whether an internal address is a real, published page. */
function pageExists(href: string): boolean {
  const path = href.split('#')[0].split('?')[0];
  const parts = path.split('/').filter(Boolean);
  const published = (file: string) => existsSync(file) && !/^draft:\s*true\s*$/m.test(readFileSync(file, 'utf8').split('\n---')[0]);
  if (parts[0] === 'articles' && parts.length === 2) {
    return ['md', 'mdx'].some((ext) => published(join(ROOT, 'src/content/articles', `${parts[1]}.${ext}`)));
  }
  if (parts[0] === 'academy' && parts.length === 3 && parts[2] !== 'teach-sheet') {
    return published(join(ROOT, 'src/content/course-lessons', parts[1], `${parts[2]}.md`));
  }
  if (parts[0] === 'academy' && parts.length >= 2) {
    // Some courses (Catan, the Guild of Game Guides) have a page of their own instead of a course file.
    const own = parts.length === 2 && existsSync(join(ROOT, 'src/pages/academy', parts[1], 'index.astro'));
    return own || published(join(ROOT, 'src/content/courses', `${parts[1]}.yaml`));
  }
  if (path.startsWith('/cube-as-a-service/course/') && parts.length === 3) {
    // A draft lesson gets no page on the live site, so a link to it would be a 404.
    return CUBE_MODULES.some((m) => m.lesson === parts[2]) && published(join(DIR, `${parts[2]}.md`));
  }
  return existsSync(join(ROOT, 'src/pages', ...parts, 'index.astro'));
}

test('there is one lesson file for each module, and nothing else', () => {
  assert.deepEqual(files, CUBE_MODULES.map((m) => m.lesson).sort());
});

test('each lesson carries its module number', () => {
  for (const { mod, lesson } of lessons) assert.equal(Number(lesson.data.order), mod.number, lesson.slug);
});

test('titles fit a search result and descriptions are 150 to 160 characters', () => {
  for (const { lesson } of lessons) {
    const searchTitle = lesson.data.seoTitle ?? lesson.data.title;
    assert.ok(lesson.data.title.length > 0, `${lesson.slug}: a title`);
    assert.ok(searchTitle.length <= 55, `${lesson.slug}: the search title is ${searchTitle.length} characters, over 55`);
    const length = lesson.data.description.length;
    assert.ok(length >= 150 && length <= 160, `${lesson.slug}: the description is ${length} characters`);
  }
});

test('every lesson has its one idea, a thing to try, and a line about the next lesson', () => {
  for (const { mod, lesson } of lessons) {
    assert.ok(lesson.data.oneIdea?.length > 20, `${lesson.slug}: oneIdea`);
    assert.ok(lesson.data.tryThis?.length > 20, `${lesson.slug}: tryThis`);
    assert.ok(!lesson.body.includes(lesson.data.oneIdea), `${lesson.slug}: the body repeats oneIdea word for word`);
    assert.ok(!lesson.body.includes(lesson.data.tryThis), `${lesson.slug}: the body repeats tryThis word for word`);
    const last = mod.number === CUBE_MODULES.length;
    assert.equal(Boolean(lesson.data.nextTeaser), !last, `${lesson.slug}: nextTeaser on every lesson but the last`);
  }
});

test('each lesson is about a five-minute read', () => {
  for (const { lesson } of lessons) {
    const count = cubeLessonWords(lesson.body);
    assert.equal(cubeLessonMinutes(lesson.body), 5, `${lesson.slug}: ${count} words counts as ${cubeLessonMinutes(lesson.body)} minutes (5 is 1,035 to 1,264 words)`);
  }
});

test('lessons open with a paragraph, use only second-level headings, and end with Sources', () => {
  for (const { lesson } of lessons) {
    const lines = lesson.body.trim().split('\n');
    assert.ok(!lines[0].startsWith('#'), `${lesson.slug}: opens with a paragraph, not a heading`);
    const headings = lines.filter((l) => /^#{1,6}\s/.test(l));
    assert.ok(headings.length >= 4, `${lesson.slug}: at least three sections and Sources`);
    for (const h of headings) assert.ok(h.startsWith('## '), `${lesson.slug}: "${h}" is not a second-level heading`);
    assert.equal(headings.at(-1), '## Sources', `${lesson.slug}: the last section is Sources`);
  }
});

test('no dashes, no banned words, and Cube is always capitalized', () => {
  const banned = /\b(genuinely|honestly|straightforward|delve|elevate|game-changer|unlock|journey|ultimate|must-have|dive in|non-gamers?|sell out|four times faster)\b/i;
  for (const { lesson } of lessons) {
    assert.ok(!/[–—]/.test(lesson.raw), `${lesson.slug}: an em or en dash`);
    assert.ok(!/\s--\s/.test(lesson.raw), `${lesson.slug}: two hyphens used as a dash`);
    const text = `${Object.values(lesson.data).join('\n')}\n${words(lesson.body)}`;
    const hit = text.match(banned);
    assert.ok(!hit, `${lesson.slug}: "${hit?.[0]}" is on the banned list`);
    // Link targets and addresses are already gone (words), so "cube-draft" in prose is caught too.
    const lower = text.match(/(?<![\w/])cubes?(?![\w/])/);
    assert.ok(!lower, `${lesson.slug}: "cube" in lower case`);
    assert.ok(!/Cube Cobra/.test(text), `${lesson.slug}: the site writes CubeCobra as one word`);
  }
});

test('lessons never state a price for anything The Ludarium sells', () => {
  const prices = [...CUBE_PRODUCTS.flatMap((p) => [p.price, p.launchPrice ?? 0]), cubePilotPrice()].filter((n) => n > 0).map(usd);
  for (const { lesson } of lessons) {
    for (const price of prices) {
      const found = new RegExp(`\\${price}(?![\\d,])`).test(lesson.raw);
      assert.ok(!found, `${lesson.slug}: ${price} is a product price, and prices live in src/lib/cube-as-a-service.ts`);
    }
  }
});

test('internal links end in a slash and point at published pages', () => {
  for (const { lesson } of lessons) {
    for (const href of internalLinks(lesson.body)) {
      assert.ok(href.split('#')[0].endsWith('/'), `${lesson.slug}: ${href} needs a trailing slash`);
      assert.ok(pageExists(href), `${lesson.slug}: ${href} is not a published page`);
    }
  }
});

test('a lesson links only to earlier lessons', () => {
  for (const { mod, lesson } of lessons) {
    for (const later of CUBE_MODULES.filter((m) => m.number >= mod.number)) {
      assert.ok(!lesson.body.includes(`](${cubeLessonUrl(later.lesson)}`), `${lesson.slug}: links to lesson ${later.number}`);
    }
  }
});

test('outside links are https, and none is an Amazon or affiliate link', () => {
  for (const { lesson } of lessons) {
    for (const [, href] of lesson.body.matchAll(/\]\((https?:[^)\s]*)\)/g)) {
      assert.ok(href.startsWith('https://'), `${lesson.slug}: ${href}`);
      assert.ok(!/amazon\.|amzn\.to|tag=/.test(href), `${lesson.slug}: ${href} looks like an affiliate link`);
    }
    assert.ok(!/http:\/\//.test(lesson.body), `${lesson.slug}: a plain http address`);
  }
});
