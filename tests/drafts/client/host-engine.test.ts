// The open-seating preview in the host's browser: it runs the same engine call the server runs at Seat everyone, so
// the tables it shows are the pods the server then makes. It reruns only when the input changed, and a refusal or a
// thrown error comes back as words, never as an exception. Spec: docs/drafts/PAGES.md sections 4.5 and 15.
// Run: node --test tests/drafts/client/host-engine.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOMENTS, moment } from '../../../src/lib/drafts/client/fixtures.ts';
import { PREVIEW_NO_INPUT, PREVIEW_OUT_OF_DATE, previewOpen, previewPod } from '../../../src/lib/drafts/client/host-engine.ts';
import { STAGE_MESSAGES } from '../../../src/lib/drafts/night.ts';
import type { HostFlightView } from '../../../src/lib/drafts/shared.ts';
import { stageFlight } from '../../../src/lib/drafts/stage.ts';

function openFlight(name: string): HostFlightView {
  const flight = moment(name).views.host.host?.flights.find((item) => item.status === 'open');
  assert.ok(flight !== undefined, `${name} has open seating`);
  return flight;
}

test('the preview seats are the pods the server made when the host fired', () => {
  for (const [before, after] of [
    ['rankings-in', 'seated'],
    ['twelve-one-cube', 'twelve-one-cube-seated'],
    ['twelve-three-cubes', 'twelve-three-cubes-seated'],
  ]) {
    const preview = previewOpen(openFlight(before), null);
    assert.ok(preview.ok, `${before}: the preview seats everyone`);
    const pods = moment(after).views.host.pods;
    assert.deepEqual(
      preview.result.seating.tables.map((table) => ({ table: table.table, cubeId: table.cubeId, seats: table.seats })),
      pods.map((pod) => ({ table: pod.table, cubeId: pod.cubeId, seats: pod.state.players.map((player) => player.id) })),
      `${before} then ${after}`,
    );
  }
});

test('every open seating in the recordings previews, with the engine call the server uses', () => {
  let seen = 0;
  for (const m of MOMENTS) {
    for (const flight of m.views.host.host?.flights ?? []) {
      if (flight.status !== 'open' || flight.input === null) continue;
      seen += 1;
      const preview = previewOpen(flight, null);
      assert.ok(preview.ok, `${m.name}: ${preview.ok ? '' : preview.message}`);
      assert.deepEqual(preview.result, stageFlight(flight.input, { alternatives: false }), m.name);
      assert.equal(preview.inputKey, JSON.stringify(flight.input));
      assert.equal(preview.result.seating.tables.flatMap((table) => table.seats).length, flight.input.players.length, `${m.name}: everyone has a seat`);
    }
  }
  assert.ok(seen >= 6, 'the recordings hold open seatings');
});

test('the engine runs again only when the input changed', () => {
  const flight = openFlight('rankings-in');
  const first = previewOpen(flight, null);
  assert.equal(previewOpen(flight, first), first, 'the same input hands the last preview back');
  assert.equal(previewOpen(structuredClone(flight), first), first, 'a fresh poll with the same input does too');
  assert.ok(flight.input !== null);
  const fewer = { ...flight, input: { ...flight.input, players: flight.input.players.slice(0, -1) } };
  const second = previewOpen(fewer, first);
  assert.notEqual(second, first);
  assert.ok(second.ok && second.inputKey !== (first.ok ? first.inputKey : ''));
  // A refusal is kept the same way.
  const none = { ...flight, input: { ...flight.input, players: [] } };
  const refused = previewOpen(none, first);
  assert.equal(previewOpen(none, refused), refused);
});

test('a refusal carries the engine code and a sentence', () => {
  const flight = openFlight('rankings-in');
  assert.ok(flight.input !== null);
  const refused = previewOpen({ ...flight, input: { ...flight.input, players: [] } }, null);
  assert.deepEqual({ ok: refused.ok, error: refused.ok ? '' : refused.error, message: refused.ok ? '' : refused.message }, { ok: false, error: 'too-few-players', message: STAGE_MESSAGES['too-few-players'] });
});

test('seats already out, and input the engine cannot read, come back as words', () => {
  const fired = moment('seated').views.host.host?.flights[0];
  assert.ok(fired !== undefined && fired.input === null);
  assert.deepEqual(previewOpen(fired, null), { ok: false, error: 'no-input', message: PREVIEW_NO_INPUT });
  const flight = openFlight('rankings-in');
  for (const broken of [{ players: 7 }, 'nonsense', 12, { players: [{}], cubes: null }]) {
    const preview = previewOpen({ ...flight, input: broken as unknown as HostFlightView['input'] }, null);
    assert.equal(preview.ok, false);
    if (!preview.ok) assert.ok(preview.message === PREVIEW_OUT_OF_DATE || (Object.values(STAGE_MESSAGES) as string[]).includes(preview.message), JSON.stringify(broken));
  }
});

test('previewPod turns a previewed table into a pod the pod picture can draw', () => {
  const preview = previewOpen(openFlight('twelve-three-cubes'), null);
  assert.ok(preview.ok);
  const tables = preview.result.seating.tables;
  const pods = tables.map((table) => previewPod('1', table));
  assert.deepEqual(pods.map((pod) => pod.id), ['preview-1', 'preview-2']);
  for (const [i, pod] of pods.entries()) {
    const table = tables[i];
    assert.equal(pod.status, 'seated');
    assert.equal(pod.table, table.table);
    assert.equal(pod.cubeId, table.cubeId);
    assert.deepEqual(pod.state.players.map((player) => player.id), table.seats);
    assert.deepEqual(pod.state.players.map((player) => player.seat), table.seats.map((_, seat) => seat + 1));
    assert.deepEqual(pod.state.rounds, []);
    assert.equal(pod.timer.endsAt, null);
  }
});
