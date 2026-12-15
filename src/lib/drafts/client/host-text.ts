// Step 0 stub (lane F; host pages only). The words for staging, seat-edit and check codes. Imported only by
// render-host.ts and the host controller, never by a player bundle (rule R10).
// Spec: docs/drafts/PAGES.md sections 1.3 and 15.
import type { Names } from '../types.ts';

/** `messageFor` with the staging and seat-edit words added, reworded per section 1.3. */
export function hostMessageFor(refusal: { error: string; from?: 'stage' | 'edit' | 'pod'; retryAfterMs?: number }, nowMs: number): string {
  throw new Error('not built yet');
}

/** The check words plus names and pod numbers. */
export function checkText(problem: { code: string }, names: Names): string {
  throw new Error('not built yet');
}
