// Step 0 stub (lane A). The clock offset from server time, the clock state and the clock text. Countdowns use
// `endsAt` and the offset, never ticks. Spec: docs/drafts/PAGES.md sections 3.10, 5.4, 6.6 and 15.
import type { TimerView } from '../shared.ts';

export type Sample = { offsetMs: number; rttMs: number };

/** Keeps 8; starts over on a clock jump; a `now` that does not parse changes nothing. */
export function addSample(kept: readonly Sample[], next: { sentAt: number; gotAt: number; now: unknown }): Sample[] {
  throw new Error('not built yet');
}

/** The shortest round trip wins; 0 with none. */
export function offsetOf(kept: readonly Sample[]): number {
  throw new Error('not built yet');
}

export type ClockNow = { state: 'idle' | 'running' | 'paused' | 'time'; leftMs: number; round: number; lastMinute: boolean };

export function clockNow(timer: TimerView, offsetMs: number, deviceNow: number): ClockNow {
  throw new Error('not built yet');
}

/** '49:07', '1:02:15'. */
export function clockText(leftMs: number): string {
  throw new Error('not built yet');
}
