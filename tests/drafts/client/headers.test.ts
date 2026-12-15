// The Content Security Policy rules in `public/_headers`, applied the way Cloudflare Pages applies them: every
// matching rule in file order, unset first, then set or add. Each drafts page must end with exactly one policy, the
// one in `app.ts`; only the create page may name Turnstile; and `boot.js` must be rechecked on every visit.
// Reads one file and no network. The rule reader is the build check's own (scripts/drafts-pages-check.mjs).
// Spec: docs/drafts/PAGES.md sections 7.2 and 12.1.
// Run: node --test tests/drafts/client/headers.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { headersFor, parseHeaders, ruleMatches, scanHeaders } from '../../../scripts/drafts-pages-check.mjs';
import { CSP, PAGES } from '../../../src/lib/drafts/client/app.ts';

const ROOT = new URL('../../../', import.meta.url);
const ORIGIN = 'https://theludarium.com';
const rules = parseHeaders(readFileSync(new URL('public/_headers', ROOT), 'utf8'));

/** Every drafts address a browser can ask for: the built pages, one added later, and a path that is no page. */
const ADDRESSES = [...Object.values(PAGES), '/cube-commonwealth/drafts/some-later-page/', '/cube-commonwealth/drafts/K7M2Q'];

const policiesAt = (path: string): string[] => headersFor(rules, ORIGIN + path).get('content-security-policy') ?? [];

test('the rule reader follows the Pages rules: splat, exact, placeholder, unset then set, add on a repeat', () => {
  assert.ok(ruleMatches('/a/*', `${ORIGIN}/a/`), 'a splat matches the folder itself');
  assert.ok(ruleMatches('/a/*', `${ORIGIN}/a/b/c.js`));
  assert.ok(!ruleMatches('/a/*', `${ORIGIN}/ab/`));
  assert.ok(ruleMatches('/a/new/', `${ORIGIN}/a/new/`));
  assert.ok(!ruleMatches('/a/new/', `${ORIGIN}/a/new/more/`));
  assert.ok(ruleMatches('https://:project.pages.dev/*', 'https://sample.pages.dev/a/'));
  assert.ok(!ruleMatches('https://:project.pages.dev/*', `${ORIGIN}/a/`));

  const sample = parseHeaders(['# a note', '/a/*', '  X-One: first', '  X-Two: kept', '', '/a/new/', '  ! X-One', '  X-One: second', '/a/twice/', '  X-One: more'].join('\n'));
  assert.equal(sample.length, 3);
  assert.deepEqual(headersFor(sample, `${ORIGIN}/a/`).get('x-one'), ['first']);
  assert.deepEqual(headersFor(sample, `${ORIGIN}/a/new/`).get('x-one'), ['second'], 'the unset line drops the earlier value');
  assert.deepEqual(headersFor(sample, `${ORIGIN}/a/new/`).get('x-two'), ['kept']);
  assert.deepEqual(headersFor(sample, `${ORIGIN}/a/twice/`).get('x-one'), ['first', 'more'], 'with no unset line a repeat adds a value');
  assert.equal(headersFor(sample, `${ORIGIN}/b/`).size, 0);
});

test('every drafts address ends with exactly one policy', () => {
  for (const path of ADDRESSES) assert.equal(policiesAt(path).length, 1, `${path} gets one Content-Security-Policy`);
});

test('the policy text equals the constants in app.ts', () => {
  for (const path of ADDRESSES) {
    assert.equal(policiesAt(path)[0], path === PAGES.create ? CSP.create : CSP.pages, path);
    assert.deepEqual(scanHeaders(rules, path), [], path);
  }
});

test('Turnstile is named on the create page only', () => {
  for (const path of ADDRESSES) {
    const named = policiesAt(path)[0].includes('challenges.cloudflare.com');
    assert.equal(named, path === PAGES.create, path);
  }
  assert.ok(CSP.create.includes("script-src 'self' https://challenges.cloudflare.com;"));
  assert.ok(CSP.create.includes('frame-src https://challenges.cloudflare.com;'));
});

test('the policy locks script to our own files and stops framing and form posts', () => {
  for (const policy of [CSP.pages, CSP.create]) {
    const parts = new Map(policy.split(';').map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
    assert.deepEqual(parts.get('default-src'), ["'none'"]);
    assert.ok(!parts.get('script-src')?.some((value) => value.startsWith("'unsafe") || value === 'data:' || value === '*'), 'no unsafe script source');
    assert.deepEqual(parts.get('frame-ancestors'), ["'none'"]);
    assert.deepEqual(parts.get('form-action'), ["'none'"]);
    assert.deepEqual(parts.get('base-uri'), ["'none'"]);
    assert.deepEqual(parts.get('object-src'), ["'none'"]);
    assert.deepEqual(parts.get('connect-src'), ["'self'"]);
    assert.ok(!policy.includes('data:'), 'no data: source anywhere');
  }
  assert.deepEqual(scanHeaders(parseHeaders('/cube-commonwealth/drafts/*\n  X-Frame-Options: DENY'), PAGES.home).length, 1, 'no policy is a fault');
});

test('without the unset line the create page would get two policies, and the check says so', () => {
  const text = readFileSync(new URL('public/_headers', ROOT), 'utf8');
  assert.ok(text.includes('! Content-Security-Policy'));
  const broken = parseHeaders(text.replace('! Content-Security-Policy', ''));
  assert.equal(headersFor(broken, ORIGIN + PAGES.create).get('content-security-policy')?.length, 2);
  assert.equal(scanHeaders(broken, PAGES.create).length, 1);
});

test('the create rule comes after the rule for every page', () => {
  const paths = rules.map((rule: { path: string }) => rule.path);
  const all = paths.indexOf('/cube-commonwealth/drafts/*');
  const create = paths.indexOf(PAGES.create);
  assert.ok(all >= 0 && create > all);
});

test('drafts pages also refuse framing and device features', () => {
  for (const path of ADDRESSES) {
    const headers = headersFor(rules, ORIGIN + path);
    assert.deepEqual(headers.get('x-frame-options'), ['DENY'], path);
    assert.equal(headers.get('permissions-policy')?.length, 1, path);
    assert.ok(headers.get('permissions-policy')?.[0].includes('camera=()'), path);
  }
});

test('boot.js is rechecked on every visit', () => {
  const headers = headersFor(rules, `${ORIGIN}/cube-commonwealth/drafts/boot.js`);
  assert.deepEqual(headers.get('cache-control'), ['public, max-age=0, must-revalidate']);
});

test('the drafts rules leave the rest of the site alone', () => {
  for (const path of ['/', '/cube-commonwealth/', '/cube-commonwealth/cubes/', '/cube-commonwealth/drafts-night/']) {
    assert.equal(headersFor(rules, ORIGIN + path).get('content-security-policy'), undefined, path);
  }
});
