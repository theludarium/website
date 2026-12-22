// The privacy page's Lineup block (PAGES.md section 10.4). The owner approved seven paragraphs on 2026-12-22. This
// test holds the page to the copy in PAGES.md, word for word, so nobody rewords one side without the other: the
// block has the approved heading, exactly seven paragraphs, and each is the copy's paragraph once line breaks are
// folded. It also checks the lines around the block that must stay true to the code: the cookie's name, and the
// Lineup in the Cloudflare and Cube Cobra entries. It reads two files and nothing else.
// Spec: docs/drafts/PAGES.md section 10.4.
// Run: node --test tests/drafts/privacy-words.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEVICE_COOKIE } from '../../src/lib/drafts/shared.ts';

const ROOT = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), 'utf8');
const fold = (text: string) => text.replace(/\s+/g, ' ').trim();

const HEADING = '<h3>When you use The Ludarium Lineup</h3>';

/** The approved paragraphs, from the quote block of PAGES.md section 10.4. */
function approved(): string[] {
  const doc = read('docs/drafts/PAGES.md');
  const start = doc.indexOf('### 10.4 ');
  const end = doc.indexOf('### 10.5 ');
  assert.ok(start >= 0 && end > start, 'PAGES.md has section 10.4');
  const quoted = doc
    .slice(start, end)
    .split('\n')
    .filter((line) => line.startsWith('>'))
    .map((line) => line.slice(1).trim());
  return quoted
    .join('\n')
    .split(/\n\s*\n/)
    .map(fold)
    .filter((paragraph) => paragraph.length > 0);
}

/** The paragraphs of the page's Lineup block: from its heading to the next heading. */
function onPage(page: string): string[] {
  const start = page.indexOf(HEADING);
  assert.ok(start >= 0, 'the privacy page has the Lineup heading');
  assert.equal(page.indexOf(HEADING, start + 1), -1, 'the heading appears once');
  const rest = page.slice(start + HEADING.length);
  const block = rest.slice(0, rest.search(/<h[23][ >]/));
  return [...block.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) => fold(match[1]));
}

test('the privacy page holds the approved Lineup words, word for word', () => {
  const want = approved();
  assert.equal(want.length, 7, 'PAGES.md keeps seven approved paragraphs');
  assert.deepEqual(onPage(read('src/pages/privacy/index.astro')), want);
});

test('the lines around the block name the Lineup', () => {
  const page = fold(read('src/pages/privacy/index.astro'));
  assert.ok(page.includes(`<code>${DEVICE_COOKIE}</code>`), 'the cookie paragraph names the cookie as the code does');
  const entry = (name: string) => page.match(new RegExp(`<li><strong>${name}</strong>(.*?)</li>`))?.[1] ?? '';
  assert.match(entry('Cloudflare'), /Lineup drafts/);
  assert.match(entry('Cloudflare'), /human check/);
  assert.match(entry('Cube Cobra'), /The Ludarium Lineup/);
});
