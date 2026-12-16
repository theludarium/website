// The app icon: every choice and kind is a well formed SVG of shapes only, in the brand colors only, with the
// maskable art inside the safe circle. Spec: docs/drafts/PAGES.md section 8.1 and owner question 2.
// Run: node --test tests/drafts/client/icon.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARK_PATH, TILE_PATH } from '../../../src/lib/brand.ts';
import { DRAFTS_APP } from '../../../src/lib/drafts/client/app.ts';
import type { IconName } from '../../../src/lib/drafts/client/app.ts';
import { POISON_MARK } from '../../../src/lib/drafts/client/fixtures.ts';
import { ICON_COLORS, ICON_FILES, ICON_SAFE_RADIUS, iconPicture, iconReach, iconSvg } from '../../../src/lib/drafts/client/icon.ts';
import type { IconKind } from '../../../src/lib/drafts/client/icon.ts';

const NAMES: IconName[] = ['cube-tile', 'lit-chair', 'mark'];
const KINDS: IconKind[] = ['any', 'maskable', 'apple'];
const COLORS = new Set<string>(Object.values(ICON_COLORS));
const TAGS = new Set(['svg', 'rect', 'g', 'path']);

/** Tags open and close in order, and only known shapes appear. */
function wellFormed(markup: string, at: string): void {
  const open: string[] = [];
  for (const tag of markup.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^<>]*?)(\/?)>/g)) {
    const [, closing, name, , selfClosing] = tag;
    assert.ok(TAGS.has(name), `${at}: tag ${name}`);
    if (closing) assert.equal(open.pop(), name, `${at}: </${name}> closes nothing`);
    else if (!selfClosing) open.push(name);
  }
  assert.deepEqual(open, [], `${at}: every tag is closed`);
  assert.equal(markup.replace(/<[^<>]*>/g, '').trim(), '', `${at}: nothing but tags (no text)`);
}

test('every icon and kind is a whole SVG document of shapes only, in the brand colors only', () => {
  for (const name of NAMES) {
    for (const kind of KINDS) {
      const at = `${name} ${kind}`;
      const svg = iconSvg(name, kind);
      assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 512 512" width="512" height="512">/, at);
      assert.ok(svg.endsWith('</svg>'), at);
      wellFormed(svg, at);
      assert.ok(!/<text|<tspan|font|href|<script|<style|<image|<use|<foreignObject|url\(|javascript:|\bon\w+=|data:/i.test(svg), `${at}: shapes only`);
      const colors = [...svg.matchAll(/(?:fill|stroke)="([^"]*)"/g)].map((match) => match[1]).filter((value) => value !== 'none');
      assert.ok(colors.length >= 2, at);
      for (const color of colors) assert.ok(COLORS.has(color), `${at}: color ${color}`);
      assert.deepEqual(svg.match(/#[0-9a-fA-F]{3,8}\b/g)?.filter((hex) => !COLORS.has(hex)) ?? [], [], `${at}: no other color`);
      assert.ok(!svg.includes('undefined') && !svg.includes('NaN'), at);
    }
  }
});

test('the ground: rounded on any, a full Walnut square on maskable and apple', () => {
  for (const name of NAMES) {
    assert.match(iconSvg(name, 'any'), /^<svg[^>]*><rect width="512" height="512" rx="\d+" fill="#2B1E16"\/>/);
    for (const kind of ['maskable', 'apple'] as const) assert.match(iconSvg(name, kind), /^<svg[^>]*><rect width="512" height="512" fill="#2B1E16"\/>/, `${name} ${kind}`);
  }
});

test('the art is centered, and the maskable art stays inside the safe circle', () => {
  // Every point of the tile's outline, read from the brand path by this test.
  const numbers = (TILE_PATH.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  let far = 0;
  for (let i = 0; i + 1 < numbers.length; i += 2) far = Math.max(far, Math.hypot(numbers[i] - 32, numbers[i + 1] - 32));
  assert.ok(far > 28 && far < 30, `the tile reaches ${far} from its center`);
  for (const name of NAMES) {
    for (const kind of KINDS) {
      const at = `${name} ${kind}`;
      const move = /<g transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)">/.exec(iconSvg(name, kind));
      assert.ok(move, at);
      const [x, y, scale] = [Number(move[1]), Number(move[2]), Number(move[3])];
      assert.ok(Math.abs(x + 32 * scale - 256) < 0.5 && Math.abs(y + 32 * scale - 256) < 0.5, `${at}: centered`);
      const reach = (far * scale) / 512;
      assert.ok(Math.abs(reach - iconReach(name, kind)) < 0.001, `${at}: iconReach says what the drawing does`);
      assert.ok(reach <= 0.45, `${at}: the art leaves a margin`);
      assert.ok(reach >= 0.3, `${at}: the art is not small`);
    }
    assert.ok(iconReach(name, 'maskable') <= ICON_SAFE_RADIUS, `${name}: maskable reach ${iconReach(name, 'maskable')}`);
    assert.ok(iconReach(name, 'apple') <= ICON_SAFE_RADIUS, `${name}: apple reach`);
  }
  assert.equal(ICON_SAFE_RADIUS, 0.4);
});

test('the three choices: a Cube of three faces, the mark with one lit chair, the plain mark', () => {
  const cube = iconSvg('cube-tile', 'any');
  for (const color of [ICON_COLORS.parchment, ICON_COLORS.stone, ICON_COLORS.felt]) assert.equal(cube.split(`fill="${color}"`).length - 1, 1, `one face in ${color}`);
  assert.ok(cube.includes(TILE_PATH), 'the faces are cut to the tile');
  assert.ok(!cube.includes(ICON_COLORS.lamplight));
  assert.ok(!cube.includes(MARK_PATH), 'no table and chairs on the Cube');

  const lit = iconSvg('lit-chair', 'any');
  assert.ok(lit.includes(`d="${MARK_PATH}" fill="${ICON_COLORS.parchment}" fill-rule="evenodd"`));
  assert.equal(lit.split(ICON_COLORS.lamplight).length - 1, 1, 'one chair is lit');
  const chair = /<path d="([^"]*)" fill="#E0A23B"\/>/.exec(lit)?.[1];
  assert.ok(chair);
  const parts = MARK_PATH.split('Z').filter((part) => part !== '');
  assert.equal(parts.length, 8, 'a tile, one table and six chairs');
  assert.ok(parts.slice(2).some((part) => `${part}Z` === chair), 'the lit shape is one of the six chairs');

  const mark = iconSvg('mark', 'any');
  assert.ok(mark.includes(MARK_PATH));
  assert.ok(!mark.includes(ICON_COLORS.lamplight) && !mark.includes(ICON_COLORS.felt));
  assert.equal(new Set(NAMES.map((name) => iconSvg(name, 'any'))).size, 3, 'three different drawings');
});

test('the icon files: 192 and 512 any, 512 maskable, and a 180 apple icon outside the manifest', () => {
  assert.deepEqual(ICON_FILES, [
    { file: 'icon-192.png', size: 192, kind: 'any', purpose: 'any' },
    { file: 'icon-512.png', size: 512, kind: 'any', purpose: 'any' },
    { file: 'icon-maskable-512.png', size: 512, kind: 'maskable', purpose: 'maskable' },
    { file: 'apple-touch-icon.png', size: 180, kind: 'apple', purpose: null },
  ]);
  assert.ok(NAMES.includes(DRAFTS_APP.icon), 'DRAFTS_APP.icon names a drawn icon');
  assert.deepEqual(Object.values(ICON_COLORS).sort(), ['#2B1E16', '#2F5D50', '#B9AD9C', '#E0A23B', '#F6EFE3']);
});

test('the inline picture is an image with a name, and a hostile name stays text', () => {
  for (const name of NAMES) {
    const picture = iconPicture(name, 'The app icon').html;
    assert.match(picture, /^<svg class="dr-i-icon" viewBox="0 0 512 512" role="img" aria-label="The app icon" focusable="false">/);
    wellFormed(picture, name);
    assert.ok(!/href|<script|style=|\bon\w+=|\bid=/.test(picture), `${name}: no link, script, style or id`);
    assert.ok(picture.includes(iconSvg(name, 'any').replace(/^<svg[^>]*>/, '').replace('</svg>', '')), `${name}: the same art as the file`);
  }
  const hostile = iconPicture('mark', `${POISON_MARK}icon`).html;
  assert.ok(!hostile.includes('<script') && !hostile.includes('<img'), 'no tag from the label');
  assert.equal(hostile.match(/<svg/g)?.length, 1);
  assert.ok(hostile.includes('&quot;&gt;&lt;script&gt;'));
});
