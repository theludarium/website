// The Cube Library list as the drafts pages load it: kept 10 minutes, asked again when forced, and never lost to a
// failed fetch. And the creation mode as the start page loads it: one GET, and null for anything but a sure answer. The session, the door and create are driven whole in client-flow.test.ts.
// Spec: docs/drafts/PAGES.md sections 6.1 and 15.
// Run: node --test tests/drafts/client/runner.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { API } from '../../../src/lib/drafts/client/app.ts';
import { DRAFT_LIMITS } from '../../../src/lib/drafts/shared.ts';
import { loadCreateRule, loadLibrary } from '../../../src/lib/drafts/client/runner.ts';
import type { Deps } from '../../../src/lib/drafts/client/runner.ts';

const T0 = Date.parse('2026-12-15T19:00:00.000Z');
const cube = (id: number, name: string) => ({ id, name, owner: 'Rook' });

/** Deps whose fetch answers from a queue. An answer of null is a failed fetch. */
function fake(): { deps: Deps; clock: { now: number }; asked: string[]; answers: ({ status: number; body: unknown } | null)[] } {
  const clock = { now: T0 };
  const asked: string[] = [];
  const answers: ({ status: number; body: unknown } | null)[] = [];
  const deps: Deps = {
    fetch: (async (url: string) => {
      asked.push(String(url));
      const answer = answers.shift() ?? null;
      if (answer === null) throw new TypeError('no network');
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    now: () => clock.now,
    ids: { actionId: () => 'act_0000000000000001', token: () => '' },
  };
  return { deps, clock, asked, answers };
}

// One test, in order: the kept list is module state, as it is on a page.
test('the Library list is kept 10 minutes, a forced load asks again, and a failure keeps the last list', async () => {
  const { deps, clock, asked, answers } = fake();

  // Nothing kept and no answer: an empty map, and nothing is kept.
  assert.equal((await loadLibrary(deps)).size, 0);
  answers.push({ status: 500, body: { error: 'down' } });
  assert.equal((await loadLibrary(deps)).size, 0);
  assert.deepEqual(asked, [API.cubes, API.cubes]);

  // A good answer is kept, by id as text; a row that is no Cube is left out.
  answers.push({ status: 200, body: { cubes: [cube(12, 'Lantern'), null, { id: 4 }, cube(7, 'Saltmarsh')] } });
  const first = await loadLibrary(deps);
  assert.deepEqual([...first.keys()], ['12', '7']);
  assert.equal(first.get('12')?.name, 'Lantern');
  clock.now += 9 * 60_000;
  assert.equal(await loadLibrary(deps), first, 'inside 10 minutes the kept list answers');
  assert.equal(await loadLibrary(deps, {}), first);
  assert.equal(await loadLibrary(deps, { force: false }), first);
  assert.equal(asked.length, 3, 'and nothing was asked');

  // Forced: asked again at once, and the new list takes the place of the old one.
  answers.push({ status: 200, body: { cubes: [cube(12, 'Lantern'), cube(7, 'Saltmarsh'), cube(31, 'Thicket')] } });
  const second = await loadLibrary(deps, { force: true });
  assert.equal(asked.length, 4);
  assert.deepEqual([...second.keys()], ['12', '7', '31']);
  assert.equal(await loadLibrary(deps), second, 'the forced answer is the kept list now');
  assert.equal(asked.length, 4);

  // A forced load that fails keeps the list the page already shows.
  assert.equal(await loadLibrary(deps, { force: true }), second);
  answers.push({ status: 200, body: { nothing: true } });
  assert.equal(await loadLibrary(deps, { force: true }), second);
  assert.equal(asked.length, 6);

  // Past 10 minutes it asks by itself; a failure then still answers the last list, and the next call asks again.
  clock.now += 11 * 60_000;
  assert.equal(await loadLibrary(deps), second);
  assert.equal(asked.length, 7);
  answers.push({ status: 200, body: { cubes: [cube(31, 'Thicket')] } });
  assert.deepEqual([...(await loadLibrary(deps)).keys()], ['31']);
  assert.equal(asked.length, 8);
});

// ---------- the creation mode ----------

/** Deps whose fetch gives one answer and keeps what was asked. `answer` null is a failed fetch. */
function asking(answer: { status: number; body: string; drafts?: boolean } | null): { deps: Deps; asked: { url: string; init: RequestInit | undefined }[]; timeouts: number[] } {
  const asked: { url: string; init: RequestInit | undefined }[] = [];
  const timeouts: number[] = [];
  const deps: Deps = {
    fetch: (async (url: string, init?: RequestInit) => {
      asked.push({ url: String(url), init });
      if (answer === null) throw new TypeError('no network');
      return new Response(answer.body, { status: answer.status, headers: answer.drafts === false ? { 'content-type': 'text/html' } : { 'content-type': 'application/json', 'X-Drafts': '1' } });
    }) as unknown as typeof fetch,
    setTimeout: (_run, ms) => {
      timeouts.push(ms);
      return 0;
    },
    clearTimeout: () => undefined,
    now: () => T0,
    ids: { actionId: () => 'act_0000000000000001', token: () => '' },
  };
  return { deps, asked, timeouts };
}

const json = (body: unknown, status = 200, drafts = true) => ({ status, body: JSON.stringify(body), drafts });

test('the creation mode is one plain GET of the create route, with no body and no host header', async () => {
  const { deps, asked, timeouts } = asking(json({ mode: 'open', players: DRAFT_LIMITS.players.open }));
  assert.deepEqual(await loadCreateRule(deps), { mode: 'open', players: 40 });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, API.drafts);
  assert.equal(asked[0].init?.method, 'GET');
  assert.equal(asked[0].init?.body, undefined);
  assert.equal(asked[0].init?.headers, undefined);
  assert.equal(asked[0].init?.credentials, 'same-origin');
  assert.ok(!asked[0].url.includes('?'));
  assert.ok(timeouts.length === 1 && timeouts[0] > 0 && timeouts[0] <= 12_000, 'it gives up by itself');
  // Not kept: the next page load asks again.
  assert.deepEqual(await loadCreateRule(deps), { mode: 'open', players: 40 });
  assert.equal(asked.length, 2);
});

test('the creation mode reads key, open and closed, and only what it knows from each', async () => {
  assert.deepEqual(await loadCreateRule(asking(json({ mode: 'key', players: 0 })).deps), { mode: 'key', players: 0 });
  assert.deepEqual(await loadCreateRule(asking(json({ mode: 'closed', players: 0 })).deps), { mode: 'closed', players: 0 });
  // More fields than the contract names are dropped, never passed on to the page.
  const more = await loadCreateRule(asking(json({ mode: 'open', players: 40, hostKey: 'x', limit: 3 })).deps);
  assert.deepEqual(more, { mode: 'open', players: 40 });
  assert.deepEqual(await loadCreateRule(asking(json({ mode: 'key', players: 99, extra: true })).deps), { mode: 'key', players: 0 });
});

test('no sure answer about the creation mode is null, so the page asks for the host key as before', async () => {
  const open = { mode: 'open', players: DRAFT_LIMITS.players.open };
  const unsure: [string, { status: number; body: string; drafts?: boolean } | null][] = [
    ['no network', null],
    ['a 503 from the drafts routes', json({ error: 'not-set-up' }, 503)],
    ['a 404 page from a deployment without the read', { status: 404, body: '<!doctype html><title>Not found</title>', drafts: false }],
    ['a 200 page without the drafts header', { status: 200, body: '<!doctype html>', drafts: false }],
    ['the right body without the drafts header', json(open, 200, false)],
    ['the right body with another status', json(open, 203)],
    ['a body that is not JSON', { status: 200, body: 'open' }],
    ['null', json(null)],
    ['a list', json(['open', 40])],
    ['a word', json('open')],
    ['no mode', json({ players: 40 })],
    ['a mode this page does not know', json({ mode: 'invite', players: 40 })],
    ['a mode in capitals', json({ mode: 'Open', players: 40 })],
    ['a mode that is not text', json({ mode: 1, players: 40 })],
    ['open with no cap', json({ mode: 'open' })],
    ['open with a cap of 0', json({ mode: 'open', players: 0 })],
    ['open with a cap the hint does not name', json({ mode: 'open', players: 41 })],
    ['open with the key cap', json({ mode: 'open', players: DRAFT_LIMITS.players.key })],
    ['open with a cap as text', json({ mode: 'open', players: '40' })],
  ];
  for (const [what, answer] of unsure) assert.equal(await loadCreateRule(asking(answer).deps), null, what);
});
