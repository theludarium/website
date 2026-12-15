// Step 0 stub (lane F). The open preview: the seat plan worked out in the browser while a flight is open. A preview
// is shown, never sent (rule R12). Plan review comes in M2. Spec: docs/drafts/PAGES.md sections 4.5 and 15.
import type { HostFlightView } from '../shared.ts';
import type { StageResult } from '../types.ts';

export type Preview = { ok: true; inputKey: string; result: StageResult } | { ok: false; error: string; message: string };

/** Reruns `stageFlight` only when the input changed. */
export function previewOpen(flight: HostFlightView, last: Preview | null): Preview {
  throw new Error('not built yet');
}
