// Tests for the order of a dropdown menu's links (src/lib/nav-menu.ts): pinned links lead
// the menu, and each group gets one heading. Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { menuRows } from '../src/lib/nav-menu.ts';

type Link = { label: string; group?: string; pin?: boolean };

// The shape of the Play menu in src/lib/site.ts. (Node cannot import that file here.)
const PLAY: Link[] = [
  { pin: true, label: 'Everything in Play' },
  { group: 'Play online', label: 'The Game Atlas' },
  { group: 'Play online', label: 'Card Catalogue' },
  { group: 'Play in person', label: 'The Lounges' },
  { pin: true, group: 'Play in person', label: 'Cube Commonwealth' },
  { group: 'Play in person', label: 'Indianapolis' },
];

// Each row as [heading above it, link label].
const drawn = (links: Link[]) => menuRows(links).map((row) => [row.heading ?? '', row.link.label]);

test('pinned links lead the menu, in their own order, with no heading', () => {
  assert.deepEqual(drawn(PLAY).slice(0, 2), [
    ['', 'Everything in Play'],
    ['', 'Cube Commonwealth'],
  ]);
});

test('the other links keep their order, with one heading above each group', () => {
  assert.deepEqual(drawn(PLAY).slice(2), [
    ['Play online', 'The Game Atlas'],
    ['', 'Card Catalogue'],
    ['Play in person', 'The Lounges'],
    ['', 'Indianapolis'],
  ]);
});

test('a group still gets its heading when its first link is pinned', () => {
  const links = [
    { group: 'A', label: 'a1' },
    { pin: true, group: 'B', label: 'b1' },
    { group: 'B', label: 'b2' },
  ];
  assert.deepEqual(drawn(links), [
    ['', 'b1'],
    ['A', 'a1'],
    ['B', 'b2'],
  ]);
});

test('a group whose links are all pinned draws no heading', () => {
  const links = [
    { group: 'A', label: 'a1' },
    { pin: true, group: 'B', label: 'b1' },
  ];
  assert.deepEqual(drawn(links), [
    ['', 'b1'],
    ['A', 'a1'],
  ]);
});

test('a menu with no groups and no pins is drawn as written', () => {
  const links = [{ label: 'The whole store' }, { label: 'Games to play' }, { label: 'Teach and host' }];
  assert.deepEqual(drawn(links), [
    ['', 'The whole store'],
    ['', 'Games to play'],
    ['', 'Teach and host'],
  ]);
});

test('links with no group sit between groups without a heading', () => {
  const links = [{ group: 'A', label: 'a1' }, { label: 'loose' }, { group: 'A', label: 'a2' }];
  assert.deepEqual(drawn(links), [
    ['A', 'a1'],
    ['', 'loose'],
    ['A', 'a2'],
  ]);
});

test('every link is drawn once, and the list it was given is left alone', () => {
  const before = JSON.stringify(PLAY);
  const rows = menuRows(PLAY);
  assert.equal(rows.length, PLAY.length);
  assert.deepEqual(new Set(rows.map((row) => row.link)), new Set(PLAY));
  assert.equal(JSON.stringify(PLAY), before);
  assert.deepEqual(menuRows([]), []);
});
