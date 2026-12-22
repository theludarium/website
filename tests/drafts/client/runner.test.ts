// The Cube Library list as the drafts pages load it: kept 10 minutes, asked again when forced, and never lost to a
// failed fetch. The session, the door and create are driven whole in client-flow.test.ts.
// Spec: docs/drafts/PAGES.md sections 6.1 and 15.
// Run: node --test tests/drafts/client/runner.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { API } from '../../../src/lib/drafts/client/app.ts';
import { loadLibrary } from '../../../src/lib/drafts/client/runner.ts';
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
