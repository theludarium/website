// The web app manifest: it equals the table in the spec, and the fault finder names every field that is changed.
// Spec: docs/drafts/PAGES.md section 8.1. Run: node --test tests/drafts/client/manifest.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DRAFTS_APP, PAGES } from '../../../src/lib/drafts/client/app.ts';
import { ICON_FILES } from '../../../src/lib/drafts/client/icon.ts';
import { MANIFEST_PATH, draftsManifest, manifestFaults } from '../../../src/lib/drafts/client/manifest.ts';

const copy = (): Record<string, any> => JSON.parse(JSON.stringify(draftsManifest()));

test('the manifest equals the table in the spec', () => {
  assert.deepEqual(draftsManifest(), {
    id: '/cube-commonwealth/lineup/',
    name: DRAFTS_APP.name,
    short_name: DRAFTS_APP.shortName,
    description: 'Join a Cube Commonwealth draft, rank the Cubes, find your seat and send results.',
    start_url: '/cube-commonwealth/lineup/',
    scope: DRAFTS_APP.scope,
    display: 'standalone',
    background_color: '#F6EFE3',
    theme_color: '#2B1E16',
    icons: [
      { src: '/cube-commonwealth/lineup/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/cube-commonwealth/lineup/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/cube-commonwealth/lineup/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    launch_handler: { client_mode: 'navigate-existing' },
  });
  assert.equal(MANIFEST_PATH, `${PAGES.home}manifest.webmanifest`);
});

test('the short name fits under an icon, and the start address is plain and inside the scope', () => {
  const manifest = draftsManifest();
  assert.ok(manifest.short_name.length <= 12, manifest.short_name);
  assert.ok(manifest.name.length > 0 && manifest.name.length <= 45);
  assert.ok(!/[?#]/.test(manifest.start_url), 'no query and no fragment');
  assert.ok(manifest.start_url.startsWith(manifest.scope), 'the start page is inside the scope');
  assert.ok(manifest.id.startsWith('/'));
  const text = JSON.stringify(manifest);
  assert.ok(!new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`).test(text), 'no long dash');
  assert.ok(!/\bcubes?\b/.test(`${manifest.name} ${manifest.short_name} ${manifest.description}`), 'Cube keeps its capital');
  assert.ok(!/magic|wizards|mtg/i.test(text), 'no Wizards marks');
});

test('every icon is a built file under the drafts path, and the apple icon stays out', () => {
  const manifest = draftsManifest();
  const files = ICON_FILES.filter((icon) => icon.purpose !== null);
  assert.equal(manifest.icons.length, files.length);
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith(PAGES.home), icon.src);
    const row = ICON_FILES.find((file) => `${PAGES.home}${file.file}` === icon.src);
    assert.ok(row, icon.src);
    assert.equal(icon.sizes, `${row.size}x${row.size}`);
    assert.equal(icon.purpose, row.purpose);
    assert.equal(icon.type, 'image/png');
  }
  assert.ok(!manifest.icons.some((icon) => icon.src.includes('apple')));
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'));
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'any' && icon.sizes === '192x192'));
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'any' && icon.sizes === '512x512'));
});

test('the fault finder passes the manifest as built, also after a trip through JSON', () => {
  assert.deepEqual(manifestFaults(draftsManifest()), []);
  assert.deepEqual(manifestFaults(copy()), []);
});

test('the fault finder names each changed field', () => {
  const fields = ['id', 'name', 'short_name', 'description', 'start_url', 'scope', 'display', 'background_color', 'theme_color'];
  for (const field of fields) {
    const changed = copy();
    changed[field] = `${changed[field]}x`;
    const faults = manifestFaults(changed);
    assert.ok(faults.length >= 1 && faults.some((fault) => fault.includes(field)), `${field}: ${faults.join(' ')}`);
    const missing = copy();
    delete missing[field];
    assert.ok(manifestFaults(missing).some((fault) => fault.includes(field)), `${field} missing`);
  }
  for (const key of ['src', 'sizes', 'type', 'purpose']) {
    for (const index of [0, 1, 2]) {
      const changed = copy();
      changed.icons[index][key] = 'x';
      const faults = manifestFaults(changed);
      assert.ok(faults.some((fault) => fault.includes(`Icon ${index + 1}`) && fault.includes(key)), `icon ${index} ${key}: ${faults.join(' ')}`);
    }
  }
});

test('the fault finder catches a wrong shape, a lost or extra icon, a changed launch rule and extra fields', () => {
  for (const bad of [null, undefined, 'text', 7, [], true]) assert.equal(manifestFaults(bad).length, 1, String(bad));
  const cases: [string, (m: Record<string, any>) => void, RegExp][] = [
    ['no icons', (m) => delete m.icons, /icons are not a list/],
    ['one icon gone', (m) => m.icons.pop(), /lists 2 icons, not 3/],
    ['one icon more', (m) => m.icons.push({ src: '/x.png', sizes: '1x1', type: 'image/png', purpose: 'any' }), /lists 4 icons, not 3/],
    ['an icon that is not an object', (m) => (m.icons[1] = 'x'), /no icon 2/],
    ['an icon with an extra field', (m) => (m.icons[0].label = 'x'), /Icon 1 .* label/],
    ['a start address with a query', (m) => (m.start_url = `${m.start_url}?source=pwa`), /query/],
    ['a long short name', (m) => (m.short_name = 'Cube Commonwealth'), /over 12 characters/],
    ['no launch rule', (m) => delete m.launch_handler, /launch_handler/],
    ['another launch rule', (m) => (m.launch_handler.client_mode = 'auto'), /launch_handler/],
    ['an extra field', (m) => (m.shortcuts = []), /shortcuts/],
    ['a service worker field', (m) => (m.serviceworker = { src: '/sw.js' }), /serviceworker/],
  ];
  for (const [label, change, want] of cases) {
    const changed = copy();
    change(changed);
    const faults = manifestFaults(changed);
    assert.ok(faults.some((fault) => want.test(fault)), `${label}: ${faults.join(' ')}`);
  }
  for (const fault of manifestFaults({})) assert.match(fault, /^[A-Z].*\.$/, 'each fault is a sentence');
});
