// The constants of the Cube drafts pages, checked against the server contract where the two must agree: the API
// paths, the practice handles against the handle rules, the page paths against the app scope, the page's waits
// against the poll floors, the two policy strings, and every score key against the engine's own result reader.
// Spec: docs/drafts/PAGES.md sections 6, 7.2, 14 and 15.
// Run: node --test tests/drafts/client/app.test.ts
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CUBES_API } from '../../../src/lib/cube-library.ts';
import { HOST_ACT, NEW_ACT, PLAYER_ACT, SCORE_KEYS, SCREEN_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { API, CSP, DRAFTS_APP, INSTALL, PAGES, PRACTICE_NAMES, SCREEN, TIMING } from '../../../src/lib/drafts/client/app.ts';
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

test('the pages are linked and listed since the owner said so on 2026-12-22; install is on since the owner chose the name and icon', () => {
  assert.equal(DRAFTS_APP.listed, true);
  assert.equal(DRAFTS_APP.installable, true);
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
  assert.equal(Object.keys(PLAYER_ACT).length, 47);
  assert.equal(Object.keys(HOST_ACT).length, 144);
  assert.equal(HOST_ACT.pasteOpen, 'paste-open');
  assert.equal(HOST_ACT.showAllPlayers, 'show-all-players');
  assert.equal(Object.keys(NEW_ACT).length, 14);
});

test('the M3 acts: install and the record for players, print and the screen link for hosts', () => {
  assert.deepEqual(
    [PLAYER_ACT.installOpen, PLAYER_ACT.install, PLAYER_ACT.installLater, PLAYER_ACT.copyRecord],
    ['install-open', 'install', 'install-later', 'copy-record'],
  );
  assert.deepEqual(
    [HOST_ACT.print, HOST_ACT.printPick, HOST_ACT.printNow, HOST_ACT.printBack, HOST_ACT.screenLink, HOST_ACT.screenCopy, HOST_ACT.screenShare],
    ['print', 'print-pick', 'print-now', 'print-back', 'screen-link', 'screen-copy', 'screen-share'],
  );
});

test('every big screen act is its key behind screen-, and none is a player, host or create act', () => {
  const kebab = (key: string) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  assert.deepEqual(Object.keys(SCREEN_ACT), ['start', 'go', 'sound', 'forget', 'hold', 'later']);
  for (const [key, value] of Object.entries(SCREEN_ACT)) assert.equal(value, `screen-${kebab(key)}`, key);
  const others = new Set<string>([...Object.values(PLAYER_ACT), ...Object.values(HOST_ACT), ...Object.values(NEW_ACT)]);
  for (const value of Object.values(SCREEN_ACT)) assert.ok(!others.has(value), value);
});

test('the app facts the manifest reads: a known icon, brand colors, a plain description, no short path yet', () => {
  assert.ok(['cube-tile', 'lit-chair', 'felt-seat', 'mark'].includes(DRAFTS_APP.icon));
  assert.equal(DRAFTS_APP.icon, 'felt-seat');
  assert.equal(DRAFTS_APP.background, '#F6EFE3');
  assert.equal(DRAFTS_APP.theme, '#2B1E16');
  assert.ok(DRAFTS_APP.description.length > 20 && DRAFTS_APP.description.length <= 160);
  assert.ok(/Cube/.test(DRAFTS_APP.description) && !/\bcubes?\b/.test(DRAFTS_APP.description));
  assert.equal(DRAFTS_APP.shortPath, '/lineup', 'the short address the owner chose on 2026-12-22');
  const redirects = readFileSync(new URL('../../../public/_redirects', import.meta.url), 'utf8').split('\n');
  for (const from of ['/lineup', '/lineup/']) assert.ok(redirects.includes(`${from} ${PAGES.home} 302`), `public/_redirects forwards ${from} to the Lineup home`);
  assert.ok(!DRAFTS_APP.startUrl.includes('?'), 'no query string on the start address');
});

test('the install hint and big screen settings', () => {
  assert.deepEqual(INSTALL, { hideDays: 30, homeAtDrafts: 2 });
  assert.deepEqual(SCREEN, { doorCheckMs: 60_000, codeDoorCheckMs: 300_000, startCardMs: 60_000, pageMs: 12_000, podsPerPage: 4, chime: true });
  assert.ok(SCREEN.codeDoorCheckMs >= SCREEN.doorCheckMs, 'a typed code writes limiter rows, so it is checked no more often than a key');
  assert.ok(SCREEN.doorCheckMs >= TIMING.doorRefreshMs, 'the screen checks its door no more often than a host tab');
});
