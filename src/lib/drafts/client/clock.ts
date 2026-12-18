// The clock of the Cube drafts pages (rule R13): the offset between this device and the server, the state of a
// timer at one moment, and the digits. Countdowns run to `endsAt` with the offset. Nothing here counts ticks or
// reads the device clock: the caller passes every time in. Spec: docs/drafts/PAGES.md sections 3.10, 5.4, 6.6, 15.
import type { TimerView } from '../shared.ts';
import { TIMING } from './app.ts';

/** One reading of server time: how far the server is ahead of this device, and how long the round trip took. */
export type Sample = { offsetMs: number; rttMs: number };

/** How many samples are kept. */
const KEEP = 8;
const LAST_MINUTE_MS = 60_000;

/** Milliseconds since the epoch for an ISO time, or null for anything that does not parse. */
function parseTime(value: unknown): number | null {
  if (typeof value !== 'string' || value === '') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** The kept sample with the shortest round trip; the newest of those that tie. */
function best(kept: readonly Sample[]): Sample | null {
  let pick: Sample | null = null;
  for (const sample of kept) if (pick === null || sample.rttMs <= pick.rttMs) pick = sample;
  return pick;
}

/**
 * Keeps 8; starts over on a clock jump; a `now` that does not parse changes nothing. The offset of a sample is the
 * server's `now` minus the midpoint of when the request left and when the answer arrived. A jump is a new offset
 * further from the kept one than half of both round trips plus the slack.
 */
export function addSample(kept: readonly Sample[], next: { sentAt: number; gotAt: number; now: unknown }): Sample[] {
  const serverNow = parseTime(next.now);
  const rttMs = next.gotAt - next.sentAt;
  if (serverNow === null || !Number.isFinite(rttMs) || rttMs < 0) return [...kept];
  const sample: Sample = { offsetMs: serverNow - (next.sentAt + next.gotAt) / 2, rttMs };
  const held = best(kept);
  if (held !== null && Math.abs(sample.offsetMs - held.offsetMs) > (sample.rttMs + held.rttMs) / 2 + TIMING.clockJumpSlackMs) {
    return [sample];
  }
  return [...kept, sample].slice(-KEEP);
}

/** The shortest round trip wins; 0 with none. */
export function offsetOf(kept: readonly Sample[]): number {
  return best(kept)?.offsetMs ?? 0;
}

/**
 * A timer at one moment. `leftMs` is never below zero. `time` is a running timer whose end has passed. `lastMinute`
 * is true only while it runs with a minute or less to go.
 */
export type ClockNow = { state: 'idle' | 'running' | 'paused' | 'time'; leftMs: number; round: number; lastMinute: boolean };

export function clockNow(timer: TimerView, offsetMs: number, deviceNow: number): ClockNow {
  const stored = Number.isFinite(timer.remainingMs) ? Math.max(0, timer.remainingMs) : 0;
  if (timer.state !== 'running') {
    return { state: timer.state === 'paused' ? 'paused' : 'idle', leftMs: stored, round: timer.round, lastMinute: false };
  }
  const endsAt = parseTime(timer.endsAt);
  // A running timer always has an end. Without one the stored time is the best this page knows.
  if (endsAt === null) return { state: 'running', leftMs: stored, round: timer.round, lastMinute: false };
  const leftMs = Math.max(0, endsAt - (deviceNow + offsetMs));
  if (leftMs <= 0) return { state: 'time', leftMs: 0, round: timer.round, lastMinute: false };
  return { state: 'running', leftMs, round: timer.round, lastMinute: leftMs <= LAST_MINUTE_MS };
}

/**
 * '49:07', '1:02:15'. Seconds round up, so the digits read 0:00 only once the time is up, and a clock set to 50
 * minutes starts at 50:00.
 */
export function clockText(leftMs: number): string {
  const total = Number.isFinite(leftMs) && leftMs > 0 ? Math.ceil(leftMs / 1000) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (n: number): string => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
}
