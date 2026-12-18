// The clock: the offset keeps the shortest round trip among the last 8, a jump of the device clock starts it over,
// a `now` that does not parse is ignored, every timer state at its edges, and the digits.
// Spec: docs/drafts/PAGES.md sections 3.10, 6.6 and 12.1.
// Run: node --test tests/drafts/client/clock.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TIMING } from '../../../src/lib/drafts/client/app.ts';
import { addSample, clockNow, clockText, offsetOf } from '../../../src/lib/drafts/client/clock.ts';
import type { Sample } from '../../../src/lib/drafts/client/clock.ts';
import type { TimerView } from '../../../src/lib/drafts/shared.ts';

const T0 = Date.parse('2026-12-15T19:00:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();

/** One sample: the request left at `sentAt` on the device, took `rttMs`, and the server is `ahead` of the device. */
function sample(kept: readonly Sample[], sentAt: number, rttMs: number, ahead: number): Sample[] {
  return addSample(kept, { sentAt, gotAt: sentAt + rttMs, now: iso(sentAt + rttMs / 2 + ahead) });
}

test('with no sample the offset is 0', () => {
  assert.equal(offsetOf([]), 0);
});

test('a sample is the server time minus the midpoint of the round trip', () => {
  const kept = addSample([], { sentAt: T0, gotAt: T0 + 200, now: iso(T0 + 5_100) });
  assert.deepEqual(kept, [{ offsetMs: 5_000, rttMs: 200 }]);
  assert.equal(offsetOf(kept), 5_000);
  assert.equal(offsetOf(addSample([], { sentAt: T0, gotAt: T0 + 100, now: iso(T0 - 2_950) })), -3_000, 'a device ahead of the server');
});

test('the shortest round trip wins, and the newest of a tie', () => {
  let kept = sample([], T0, 400, 1_000);
  kept = sample(kept, T0 + 5_000, 80, 1_040);
  kept = sample(kept, T0 + 10_000, 300, 990);
  assert.equal(offsetOf(kept), 1_040);
  kept = sample(kept, T0 + 15_000, 80, 1_020);
  assert.equal(offsetOf(kept), 1_020);
});

test('only the last 8 samples are kept', () => {
  let kept = sample([], T0, 20, 1_000);
  for (let i = 1; i <= 8; i += 1) kept = sample(kept, T0 + i * 5_000, 100 + 2 * i, 1_000 + i);
  assert.equal(kept.length, 8);
  assert.ok(!kept.some((item) => item.rttMs === 20), 'the oldest sample left, short as its trip was');
  assert.equal(offsetOf(kept), 1_001);
});

test('a now that does not parse changes nothing', () => {
  const kept = sample([], T0, 100, 1_000);
  for (const now of [undefined, null, '', 'soon', 12, {}, 'Invalid Date', Number.NaN]) {
    assert.deepEqual(addSample(kept, { sentAt: T0 + 5_000, gotAt: T0 + 5_100, now }), kept, String(now));
  }
  assert.deepEqual(addSample(kept, { sentAt: T0 + 5_100, gotAt: T0 + 5_000, now: iso(T0) }), kept, 'an answer before its request');
  assert.deepEqual(addSample(kept, { sentAt: Number.NaN, gotAt: T0, now: iso(T0) }), kept);
  assert.notEqual(addSample(kept, { sentAt: T0, gotAt: T0, now: 'soon' }), kept, 'a copy, never the same array');
});

test('a jump of the device clock starts the samples over', () => {
  let kept = sample([], T0, 100, 1_000);
  kept = sample(kept, T0 + 5_000, 200, 1_010);
  // Half of both round trips (100 and 300) is 200; with the slack the limit is 450.
  const limit = (100 + 300) / 2 + TIMING.clockJumpSlackMs;
  const inside = sample(kept, T0 + 10_000, 300, 1_000 + limit);
  assert.equal(inside.length, 3, 'exactly at the limit is no jump');
  assert.equal(offsetOf(inside), 1_000);
  const jumped = sample(kept, T0 + 10_000, 300, 1_000 + limit + 1);
  assert.deepEqual(jumped, [{ offsetMs: 1_000 + limit + 1, rttMs: 300 }]);
  const back = sample(kept, T0 + 10_000, 300, 1_000 - limit - 1);
  assert.equal(back.length, 1, 'a jump the other way counts too');
  // A phone whose clock was set an hour back: the new offset is used at once.
  assert.equal(offsetOf(sample(kept, T0 - 3_600_000, 900, 3_601_000)), 3_601_000);
});

const timer = (state: TimerView['state'], remainingMs: number, endsAt: string | null, round = 2): TimerView => ({
  round,
  state,
  lengthMs: 3_000_000,
  remainingMs,
  endsAt,
});

test('idle and paused show the stored time', () => {
  assert.deepEqual(clockNow(timer('idle', 3_000_000, null, 0), 500, T0), { state: 'idle', leftMs: 3_000_000, round: 0, lastMinute: false });
  assert.deepEqual(clockNow(timer('paused', 30_000, null), 500, T0), { state: 'paused', leftMs: 30_000, round: 2, lastMinute: false });
  assert.equal(clockNow(timer('paused', -5, null), 0, T0).leftMs, 0);
  assert.equal(clockNow(timer('idle', Number.NaN, null), 0, T0).leftMs, 0);
});

test('running counts down to endsAt with the offset, never from remainingMs', () => {
  const ends = iso(T0 + 600_000);
  assert.deepEqual(clockNow(timer('running', 3_000_000, ends), 0, T0), { state: 'running', leftMs: 600_000, round: 2, lastMinute: false });
  assert.equal(clockNow(timer('running', 3_000_000, ends), 4_000, T0).leftMs, 596_000, 'the server is 4 seconds ahead');
  assert.equal(clockNow(timer('running', 3_000_000, ends), -4_000, T0).leftMs, 604_000);
});

test('the last minute and time, at their edges', () => {
  const ends = iso(T0 + 600_000);
  const at = (deviceNow: number) => clockNow(timer('running', 3_000_000, ends), 0, deviceNow);
  assert.equal(at(T0 + 539_999).lastMinute, false);
  assert.deepEqual(at(T0 + 540_000), { state: 'running', leftMs: 60_000, round: 2, lastMinute: true });
  assert.deepEqual(at(T0 + 599_999), { state: 'running', leftMs: 1, round: 2, lastMinute: true });
  assert.deepEqual(at(T0 + 600_000), { state: 'time', leftMs: 0, round: 2, lastMinute: false });
  assert.deepEqual(at(T0 + 900_000), { state: 'time', leftMs: 0, round: 2, lastMinute: false });
});

test('a running timer with no end that parses falls back to the stored time', () => {
  assert.deepEqual(clockNow(timer('running', 90_000, null), 0, T0), { state: 'running', leftMs: 90_000, round: 2, lastMinute: false });
  assert.equal(clockNow(timer('running', 90_000, 'later'), 0, T0).state, 'running');
});

test('clock text', () => {
  assert.equal(clockText(2_947_000), '49:07');
  assert.equal(clockText(3_735_000), '1:02:15');
  assert.equal(clockText(3_000_000), '50:00');
  assert.equal(clockText(3_600_000), '1:00:00');
  assert.equal(clockText(59_000), '0:59');
  assert.equal(clockText(600_000), '10:00');
  assert.equal(clockText(1), '0:01', 'seconds round up, so 0:00 means the time is up');
  assert.equal(clockText(2_946_001), '49:07');
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(-500), '0:00');
  assert.equal(clockText(Number.NaN), '0:00');
});
