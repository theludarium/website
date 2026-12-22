// The link fragment: each key is read and checked, junk and hostile fragments are ignored, `routeHash` never holds
// a secret, links have the shapes and sizes the spec gives, and a pasted link routes to the right page or nowhere.
// Spec: docs/drafts/PAGES.md sections 2.2, 2.3 and 12.1.
// Run: node --test tests/drafts/client/route.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DRAFTS_APP, PAGES } from '../../../src/lib/drafts/client/app.ts';
import { draftLink, hostLink, joinLink, PAGE_KEYS, readPasted, readRoute, routeHash, screenLink, shortAddress } from '../../../src/lib/drafts/client/route.ts';
import { isDoorKey, isSlug, isToken } from '../../../src/lib/drafts/codes.ts';
import { FRAGMENT_KEYS } from '../../../src/lib/drafts/shared.ts';

// Invented values with the right shapes. None opens anything.
const SLUG = 'K7M2QX9BTW';
const KEY = 'Qm9va3NBbmRDdWJlczEyMw';
const TOKEN = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3hJ5kM7nP9q';
const CODE = 'B7KQ2';
const SITE = 'https://theludarium.com';
const NONE = { slug: null, view: null, pod: null };

test('the invented values have the real shapes', () => {
  assert.ok(isSlug(SLUG) && isDoorKey(KEY) && isToken(TOKEN));
});

test('the page keys never clash with the contract keys', () => {
  const all = [...Object.values(FRAGMENT_KEYS), ...Object.values(PAGE_KEYS)];
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(FRAGMENT_KEYS, { slug: 'd', doorKey: 'k', hostToken: 'h' });
});

test('each key is read and checked', () => {
  assert.deepEqual(readRoute(`#d=${SLUG}`), { route: { slug: SLUG, view: null, pod: null }, secrets: {} });
  assert.deepEqual(readRoute(`#d=${SLUG}&k=${KEY}`), { route: { slug: SLUG, view: null, pod: null }, secrets: { doorKey: KEY } });
  assert.deepEqual(readRoute(`#d=${SLUG}&h=${TOKEN}`).secrets, { hostToken: TOKEN });
  assert.deepEqual(readRoute(`#d=${SLUG}&k=${KEY}&c=${CODE}`).secrets, { doorKey: KEY, doorCode: CODE });
  assert.deepEqual(readRoute(`#d=${SLUG}&v=standings&p=12`).route, { slug: SLUG, view: 'standings', pod: '12' });
});

test('keys come in any order, with or without the hash mark', () => {
  const want = { route: { slug: SLUG, view: 'pod', pod: '3' }, secrets: { doorKey: KEY, hostToken: TOKEN, doorCode: CODE } };
  assert.deepEqual(readRoute(`#p=3&c=${CODE}&h=${TOKEN}&v=pod&k=${KEY}&d=${SLUG}`), want);
  assert.deepEqual(readRoute(`d=${SLUG}&k=${KEY}&h=${TOKEN}&c=${CODE}&v=pod&p=3`), want);
});

test('a typed door code is cleaned the way the server cleans it', () => {
  assert.equal(readRoute(`#d=${SLUG}&c=b7kq2`).secrets.doorCode, CODE);
  assert.equal(readRoute(`#d=${SLUG}&c=B7-KQ%202`).secrets.doorCode, CODE);
});

test('a value that fails its check is dropped, and the rest still reads', () => {
  const bad = [
    `#d=k7m2qx9btw`, // lower case is not the door alphabet
    `#d=${SLUG}0`, // too long
    `#d=K7M2QX9BT`, // too short
    `#d=K7M2QX9BTO`, // O is not in the alphabet
    `#d=door`,
  ];
  for (const hash of bad) assert.equal(readRoute(hash).route.slug, null, hash);
  const route = readRoute(`#d=${SLUG}&k=short&h=${'a'.repeat(43)}&c=AEIOU&v=Now!&p=0`);
  assert.deepEqual(route, { route: { slug: SLUG, view: null, pod: null }, secrets: {} });
  assert.equal(readRoute(`#d=${SLUG}&p=1e3`).route.pod, null);
  assert.equal(readRoute(`#d=${SLUG}&p=-1`).route.pod, null);
  assert.equal(readRoute(`#d=${SLUG}&v=STANDINGS`).route.view, null);
  assert.equal(readRoute(`#d=${SLUG}&v=more-tools`).route.view, 'more-tools');
});

test('unknown keys are ignored, and the first good value of a key wins', () => {
  assert.deepEqual(readRoute(`#x=1&utm_source=mail&d=${SLUG}&z`).route, { slug: SLUG, view: null, pod: null });
  assert.equal(readRoute(`#d=nope&d=${SLUG}&d=B7KQ2B7KQ2`).route.slug, SLUG);
  assert.equal(readRoute(`#d=${SLUG}&v=pod&v=cubes`).route.view, 'pod');
  assert.equal(readRoute(`#D=${SLUG}`).route.slug, null, 'keys are case sensitive');
});

test('junk and hostile fragments read as nothing and never throw', () => {
  const junk = [
    '',
    '#',
    '&&&',
    '#=&=&=',
    '#d',
    '#d=',
    '#%',
    '#d=%E0%A4%A',
    '#d=%00',
    `#d=<script>alert(1)</script>`,
    `#d=${SLUG}"><img src=x onerror=alert(1)>`,
    `#__proto__=1&constructor=2&d[]=${SLUG}`,
    `#d=javascript:alert(1)`,
    `#v=../../etc&p=../1`,
    '#d=' + 'K'.repeat(5_000),
  ];
  for (const hash of junk) assert.deepEqual(readRoute(hash), { route: NONE, secrets: {} }, hash.slice(0, 40));
  for (const value of [null, undefined, 7, {}]) assert.deepEqual(readRoute(value as unknown as string), { route: NONE, secrets: {} });
  assert.deepEqual(readRoute(`#d=${SLUG}&${'x=1&'.repeat(200)}`), { route: NONE, secrets: {} }, 'a fragment far longer than ours is not read');
  const hostile = readRoute(`#d=${SLUG}&v=<b>&p=1"onload="x&k=${KEY}<`);
  assert.deepEqual(hostile, { route: { slug: SLUG, view: null, pod: null }, secrets: {} });
});

test('routeHash never holds a secret', () => {
  const { route, secrets } = readRoute(`#d=${SLUG}&k=${KEY}&h=${TOKEN}&c=${CODE}&v=standings&p=4`);
  const hash = routeHash(route);
  assert.equal(hash, `#d=${SLUG}&v=standings&p=4`);
  for (const secret of Object.values(secrets)) assert.ok(!hash.includes(secret));
  assert.ok(!/[&#][khc]=/.test(hash));
  // Extra fields on the object are never written, whatever they are called.
  const sneaky = { ...route, doorKey: KEY, hostToken: TOKEN, k: KEY, h: TOKEN } as typeof route;
  assert.equal(routeHash(sneaky), hash);
});

test('routeHash writes only checked values', () => {
  assert.equal(routeHash({ slug: SLUG, view: null, pod: null }), `#d=${SLUG}`);
  assert.equal(routeHash({ slug: SLUG, view: 'cubes', pod: null }), `#d=${SLUG}&v=cubes`);
  assert.equal(routeHash({ slug: SLUG, view: null, pod: '2' }), `#d=${SLUG}&p=2`);
  assert.equal(routeHash(NONE), '');
  assert.equal(routeHash({ slug: null, view: 'cubes', pod: '2' }), '', 'a view means nothing without a draft');
  assert.equal(routeHash({ slug: 'nope', view: 'cubes', pod: '2' }), '');
  assert.equal(routeHash({ slug: SLUG, view: `x&h=${TOKEN}`, pod: `1&k=${KEY}` }), `#d=${SLUG}`);
  assert.equal(routeHash({ slug: TOKEN, view: null, pod: null }), '', 'a token in the wrong field is never written');
});

test('what routeHash writes, readRoute reads back', () => {
  for (const route of [
    { slug: SLUG, view: null, pod: null },
    { slug: SLUG, view: 'standings', pod: null },
    { slug: SLUG, view: 'pod', pod: '15' },
  ]) {
    assert.deepEqual(readRoute(routeHash(route)), { route, secrets: {} });
  }
});

test('the three links have the shapes and sizes the spec gives', () => {
  const join = joinLink(SITE, SLUG, KEY);
  const host = hostLink(SITE, SLUG, TOKEN);
  const screen = screenLink(SITE, SLUG, KEY, CODE);
  assert.equal(join, `https://theludarium.com/cube-commonwealth/lineup/#d=${SLUG}&k=${KEY}`);
  assert.equal(host, `https://theludarium.com/cube-commonwealth/lineup/host/#d=${SLUG}&h=${TOKEN}`);
  assert.equal(screen, `https://theludarium.com/cube-commonwealth/lineup/screen/#d=${SLUG}&k=${KEY}&c=${CODE}`);
  assert.deepEqual([join.length, host.length, screen.length], [87, 113, 102]);
  for (const link of [join, host, screen]) {
    const url = new URL(link);
    assert.equal(url.search, '', 'no query string');
    assert.ok(url.pathname.endsWith('/'), 'the trailing slash stays');
    assert.ok(!url.pathname.includes(SLUG), 'nothing of the draft is in the path');
  }
  assert.equal(joinLink('http://localhost:8789/', SLUG, KEY), `http://localhost:8789${PAGES.home}#d=${SLUG}&k=${KEY}`, 'a preview link opens the preview');
});

test('links read back to what they were built from', () => {
  assert.deepEqual(readRoute(new URL(joinLink(SITE, SLUG, KEY)).hash), { route: { slug: SLUG, view: null, pod: null }, secrets: { doorKey: KEY } });
  assert.deepEqual(readRoute(new URL(hostLink(SITE, SLUG, TOKEN)).hash).secrets, { hostToken: TOKEN });
  assert.deepEqual(readRoute(new URL(screenLink(SITE, SLUG, KEY, 'b7kq2')).hash).secrets, { doorKey: KEY, doorCode: CODE });
});

test('a link is never built around a value that fails its check', () => {
  assert.equal(joinLink(SITE, SLUG, '"><script>'), `${SITE}${PAGES.home}#d=${SLUG}`);
  assert.equal(hostLink(SITE, SLUG, 'not a token'), `${SITE}${PAGES.host}#d=${SLUG}`);
  assert.equal(joinLink(SITE, '<b>', KEY), `${SITE}${PAGES.home}`);
});

test('pasted links route to the right page', () => {
  assert.deepEqual(readPasted(joinLink(SITE, SLUG, KEY), SITE), { page: 'player', hash: `#d=${SLUG}&k=${KEY}` });
  assert.deepEqual(readPasted(hostLink(SITE, SLUG, TOKEN), SITE), { page: 'host', hash: `#d=${SLUG}&h=${TOKEN}` });
  assert.deepEqual(readPasted(screenLink(SITE, SLUG, KEY, CODE), SITE), { page: 'screen', hash: `#d=${SLUG}&k=${KEY}&c=${CODE}` });
  assert.deepEqual(readPasted(`${SITE}${PAGES.home}#d=${SLUG}`, SITE), { page: 'player', hash: `#d=${SLUG}` });
  assert.deepEqual(readPasted(`${SITE}${PAGES.host}#d=${SLUG}`, SITE), { page: 'host', hash: `#d=${SLUG}` });
  assert.deepEqual(readPasted(`${SITE}${PAGES.home}#d=${SLUG}&v=standings&p=2`, SITE), { page: 'player', hash: `#d=${SLUG}` }, 'a pasted link opens the draft, not a tab');
});

test('a pasted link that names the wrong page still goes to the right one', () => {
  // A host link on the player page address, and a join link on the host page address (section 2.3).
  assert.deepEqual(readPasted(`${SITE}${PAGES.home}#d=${SLUG}&h=${TOKEN}`, SITE), { page: 'host', hash: `#d=${SLUG}&h=${TOKEN}` });
  assert.deepEqual(readPasted(`${SITE}${PAGES.host}#d=${SLUG}&k=${KEY}`, SITE), { page: 'player', hash: `#d=${SLUG}&k=${KEY}` });
  assert.deepEqual(readPasted(`${SITE}${PAGES.host}#d=${SLUG}&k=${KEY}&h=${TOKEN}`, SITE), { page: 'host', hash: `#d=${SLUG}&h=${TOKEN}` }, 'the host page drops k');
});

test('a pasted link may come with spaces around it, no scheme, or no trailing slash', () => {
  const want = { page: 'player', hash: `#d=${SLUG}&k=${KEY}` };
  assert.deepEqual(readPasted(`  ${joinLink(SITE, SLUG, KEY)}\n`, SITE), want);
  assert.deepEqual(readPasted(`theludarium.com/cube-commonwealth/lineup/#d=${SLUG}&k=${KEY}`, SITE), want);
  assert.deepEqual(readPasted(`${SITE}/cube-commonwealth/lineup#d=${SLUG}&k=${KEY}`, SITE), want);
  assert.deepEqual(readPasted(`${SITE}${PAGES.home}?x=1#d=${SLUG}&k=${KEY}`, SITE), want, 'a query is dropped, never kept');
  assert.deepEqual(readPasted(joinLink('http://localhost:8789', SLUG, KEY), 'http://localhost:8789'), want);
});

test('links from another origin are refused', () => {
  const refused = [
    joinLink('https://example.com', SLUG, KEY),
    joinLink('http://theludarium.com', SLUG, KEY), // another scheme is another origin
    joinLink('https://www.theludarium.com', SLUG, KEY),
    joinLink('https://theludarium.com.example.com', SLUG, KEY),
    joinLink('https://theludarium.com:8443', SLUG, KEY),
    `https://theludarium.com@example.com${PAGES.home}#d=${SLUG}&k=${KEY}`,
    `https://user:pass@theludarium.com${PAGES.home}#d=${SLUG}&k=${KEY}`,
    `https://example.com/?next=${SITE}${PAGES.home}#d=${SLUG}&k=${KEY}`,
    `//example.com${PAGES.home}#d=${SLUG}`,
    `javascript:alert(1)//${SITE}${PAGES.home}#d=${SLUG}`,
    `data:text/html,<a href="${SITE}${PAGES.home}#d=${SLUG}">x</a>`,
  ];
  for (const text of refused) assert.equal(readPasted(text, SITE), null, text);
  assert.equal(readPasted(joinLink(SITE, SLUG, KEY), 'http://localhost:8789'), null, 'the production link is refused on a preview');
});

test('anything that is not a drafts link with a slug is refused', () => {
  const refused = [
    '',
    '   ',
    CODE,
    SLUG,
    'hello there',
    `#d=${SLUG}&k=${KEY}`,
    SITE,
    `${SITE}/`,
    `${SITE}${PAGES.home}`,
    `${SITE}${PAGES.home}#k=${KEY}`,
    `${SITE}${PAGES.home}#d=nope`,
    `${SITE}${PAGES.create}#d=${SLUG}`,
    `${SITE}${PAGES.gallery}#d=${SLUG}`,
    `${SITE}/cube-commonwealth/#d=${SLUG}`,
    `${SITE}/cube-commonwealth/lineup/host/extra/#d=${SLUG}`,
    `${SITE}/cube-commonwealth/lineup/../lineup/evil/#d=${SLUG}`,
    `${SITE}${PAGES.home} #d=${SLUG}`,
    `${SITE}${PAGES.home}#d=${SLUG}`.padEnd(3_000, 'x'),
  ];
  for (const text of refused) assert.equal(readPasted(text, SITE), null, text.slice(0, 60));
  assert.equal(readPasted(joinLink(SITE, SLUG, KEY), 'not an origin'), null);
  for (const value of [null, undefined, 7]) assert.equal(readPasted(value as unknown as string, SITE), null);
});

test('the plain draft link names the draft and holds no secret', () => {
  const link = draftLink(SITE, SLUG);
  assert.equal(link, `https://theludarium.com/cube-commonwealth/lineup/#d=${SLUG}`);
  assert.equal(draftLink(`${SITE}/`, SLUG), link, 'one slash before the path');
  assert.deepEqual(readRoute(new URL(link).hash), { route: { slug: SLUG, view: null, pod: null }, secrets: {} });
  assert.deepEqual(readPasted(link, SITE), { page: 'player', hash: `#d=${SLUG}` });
  assert.ok(!link.includes('?') && !link.includes(KEY) && !link.includes(TOKEN));
  assert.equal(draftLink(SITE, 'nope'), `${SITE}${PAGES.home}`, 'a slug that fails its check is left out');
});

test('the short address for a printed sign is the host and a path, with no scheme and no fragment', () => {
  // The owner chose '/lineup' on 2026-12-22; with no short path the sign would print the home path.
  const SHORT = DRAFTS_APP.shortPath ?? PAGES.home;
  assert.equal(SHORT, '/lineup');
  assert.equal(shortAddress(SITE), `theludarium.com${SHORT}`);
  assert.equal(shortAddress(`${SITE}/`), `theludarium.com${SHORT}`);
  assert.equal(shortAddress('http://localhost:8789'), `localhost:8789${SHORT}`);
  assert.equal(shortAddress('theludarium.com'), `theludarium.com${SHORT}`, 'an origin with no scheme is used as written');
  for (const text of [shortAddress(SITE), shortAddress('http://localhost:8789')]) assert.ok(!/[#?]|:\/\//.test(text), text);
});
