// The constants of the Cube drafts pages, checked against the server contract where the two must agree: the API
// paths, the practice handles against the handle rules, the page paths against the app scope, the page's waits
// against the poll floors, the two policy strings, and every score key against the engine's own result reader.
// Spec: docs/drafts/PAGES.md sections 6, 7.2, 14 and 15.
// Run: node --test tests/drafts/client/app.test.ts
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { CUBES_API } from '../../../src/lib/cube-library.ts';
import { HOST_ACT, NEW_ACT, PLAYER_ACT, SCORE_KEYS } from '../../../src/lib/drafts/client/acts.ts';
import { API, CSP, DRAFTS_APP, PAGES, PRACTICE_NAMES, TIMING } from '../../../src/lib/drafts/client/app.ts';
import { readResult } from '../../../src/lib/drafts/pod.ts';
import { DRAFT_LIMITS, POLL } from '../../../src/lib/drafts/shared.ts';
import { cleanHandle, handleKey } from '../../../src/lib/drafts/validate.ts';

const ROOT = new URL('../../../', import.meta.url);

test('the API paths are the real routes', () => {
  assert.equal(API.cubes, CUBES_API);
  assert.ok(existsSync(new URL(`functions${API.drafts}/`, ROOT)), 'the drafts routes live under functions/api/drafts/');
});

test('every page sits inside the app scope and keeps its trailing slash', () => {
  for (const [name, path] of Object.entries(PAGES)) {
    assert.ok(path.startsWith(DRAFTS_APP.scope), `${name} is in scope`);
    assert.ok(path.endsWith('/'), `${name} ends with a slash`);
    assert.ok(!path.includes('?') && !path.includes('#'), `${name} has no query and no fragment`);
  }
  assert.equal(PAGES.home, DRAFTS_APP.scope);
  assert.equal(DRAFTS_APP.startUrl, PAGES.home);
  assert.equal(DRAFTS_APP.id, PAGES.home);
  assert.equal(new Set(Object.values(PAGES)).size, Object.keys(PAGES).length);
});

test('the pages stay unlinked and not installable until the owner says so', () => {
  assert.equal(DRAFTS_APP.listed, false);
  assert.equal(DRAFTS_APP.installable, false);
});

test('practice handles pass the handle rules as written and never clash', () => {
  assert.ok(PRACTICE_NAMES.length >= 7, 'enough for "Fill with 7 test players"');
  assert.ok(PRACTICE_NAMES.length <= DRAFT_LIMITS.players.open);
  for (const name of PRACTICE_NAMES) assert.equal(cleanHandle(name), name);
  assert.equal(new Set(PRACTICE_NAMES.map(handleKey)).size, PRACTICE_NAMES.length);
});

test('the waits respect the server floors', () => {
  const rising = (list: readonly number[]) => list.every((ms, i) => i === 0 || ms > list[i - 1]);
  assert.ok(rising(TIMING.backoffMs) && rising(TIMING.pollBackoffMs));
  assert.ok(TIMING.backoffMs[0] >= POLL.busyRetryMs, 'a write waits at least as long as a busy answer asks');
  assert.ok(TIMING.pollBackoffMs[0] >= POLL.minMs, 'a missed poll never retries under the lowest poll floor');
  assert.ok(TIMING.restMs >= POLL.defaultMs && TIMING.doorRefreshMs >= POLL.defaultMs);
  assert.ok(TIMING.pollTimeoutMs < TIMING.requestMs);
  assert.ok(TIMING.autoRetryUnderMs <= TIMING.tryForMs.join);
  for (const ms of Object.values(TIMING.tryForMs)) assert.ok(ms > TIMING.requestMs);
});

test('the two policies differ only by Turnstile', () => {
  const turnstile = 'https://challenges.cloudflare.com';
  assert.ok(!CSP.pages.includes(turnstile));
  assert.equal(CSP.create.split(turnstile).length - 1, 2, 'once for script-src, once for frame-src');
  assert.equal(CSP.create.replace(` ${turnstile}`, '').replace(turnstile, "'none'"), CSP.pages);
  for (const policy of [CSP.pages, CSP.create]) {
    assert.ok(policy.startsWith("default-src 'none'; script-src 'self'"));
    assert.ok(!/script-src[^;]*'unsafe-inline'/.test(policy), 'no inline script');
    assert.ok(!policy.includes('data:') && !policy.includes('\n'));
    for (const part of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "connect-src 'self'"]) {
      assert.ok(policy.includes(part), part);
    }
  }
});

test('every score key is a result the engine reads, from either side', () => {
  assert.deepEqual(Object.keys(SCORE_KEYS), ['g:2:0', 'g:2:1', 'g:1:2', 'g:0:2', 'g:1:1', 'draw', 'id', 'concede:0', 'concede:1', 'both-lose']);
  for (const [key, input] of Object.entries(SCORE_KEYS)) {
    assert.notEqual(readResult(input, 'a'), null, `${key} from side a`);
    assert.notEqual(readResult(input, 'b'), null, `${key} from side b`);
  }
  assert.deepEqual(readResult(SCORE_KEYS['g:2:1'], 'b'), { winner: 'b', games: { a: 1, b: 2, drawn: 0 } });
});

test('every act value is its key in kebab case, and no table says one value twice', () => {
  const kebab = (key: string) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  for (const [table, acts] of Object.entries({ PLAYER_ACT, HOST_ACT, NEW_ACT })) {
    for (const [key, value] of Object.entries(acts)) assert.equal(value, kebab(key), `${table}.${key}`);
    assert.equal(new Set(Object.values(acts)).size, Object.keys(acts).length, table);
  }
  assert.equal(Object.keys(PLAYER_ACT).length, 43);
  assert.equal(Object.keys(HOST_ACT).length, 137);
  assert.equal(HOST_ACT.pasteOpen, 'paste-open');
  assert.equal(HOST_ACT.showAllPlayers, 'show-all-players');
  assert.equal(Object.keys(NEW_ACT).length, 14);
});
