// The open preview (lane F): the seat plan worked out in the browser while seating is still open, so a host sees
// the pods before the tap. It runs the same `stageFlight` call the server runs at fire, on the input the server put
// in the host snapshot. A preview is shown, never sent (rule R12). The engine runs only when the input changed,
// never on a plain poll, and every call sits in a try. Plan review comes in M2.
// Spec: docs/drafts/PAGES.md sections 4.5, 11.2 and 15.
import { STAGE_MESSAGES } from '../night.ts';
import type { HostFlightView, PodView } from '../shared.ts';
import { stageFlight } from '../stage.ts';
import type { SeatedTable, StageResult } from '../types.ts';

/** `inputKey` marks the input a preview was worked out from. A refusal keeps it too, so it is not worked out twice. */
export type Preview = { ok: true; inputKey: string; result: StageResult } | { ok: false; error: string; message: string; inputKey?: string };

/** Shown when the engine throws: the page and the server no longer agree. */
export const PREVIEW_OUT_OF_DATE = 'This page is out of date. Reload it to see the seating.';
/** Shown for a flight with no input: seats are out, or the draft is closed. */
export const PREVIEW_NO_INPUT = 'Seats are already out.';

/** One text for everything the engine reads. Equal inputs give equal keys. */
function keyOf(flight: HostFlightView): string {
  try {
    return JSON.stringify(flight.input) ?? '';
  } catch {
    return '';
  }
}

/**
 * The seating the server would make if a host tapped Seat everyone now. Reruns `stageFlight` only when the input
 * changed: hand back the last preview and it is returned as it is when its key still matches. A refusal carries the
 * engine's code and sentence. A thrown error reads "out of date".
 */
export function previewOpen(flight: HostFlightView, last: Preview | null): Preview {
  if (flight.input === null || flight.input === undefined) return { ok: false, error: 'no-input', message: PREVIEW_NO_INPUT };
  const inputKey = keyOf(flight);
  if (last !== null && inputKey !== '' && last.inputKey === inputKey) return last;
  try {
    const result = stageFlight(flight.input, { alternatives: false });
    if ('error' in result) {
      const code = String(result.error);
      // The engine's own sentence. The host view shows its page sentence for the code instead (host-text.ts).
      const message = Object.hasOwn(STAGE_MESSAGES, code) ? STAGE_MESSAGES[code as keyof typeof STAGE_MESSAGES] : PREVIEW_OUT_OF_DATE;
      return { ok: false, error: code, message, inputKey };
    }
    return { ok: true, inputKey, result };
  } catch {
    return { ok: false, error: 'out-of-date', message: PREVIEW_OUT_OF_DATE, inputKey };
  }
}

/**
 * One table of a preview as a pod the shared pod views can draw: seated, no round, an idle clock. The id starts
 * with "preview", so no control can mistake it for a real pod.
 */
export function previewPod(flightId: string, table: SeatedTable): PodView {
  return {
    id: `preview-${table.table}`,
    flightId,
    table: table.table,
    cubeId: table.cubeId,
    status: 'seated',
    state: { plannedRounds: 0, players: table.seats.map((id, i) => ({ id, seat: i + 1, missed: [], droppedAfter: null })), rounds: [], finished: false },
    timer: { round: 0, state: 'idle', lengthMs: 0, remainingMs: 0, endsAt: null },
    standings: { rows: [], didNotPlay: [] },
  };
}
