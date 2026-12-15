// Step 0 stub (lane A). Shared page words only: the shared codes and pod refusals, results and notices. No labels,
// and no staging or seat-edit words, which live in host-text.ts so the player bundle stays light (rule R10). Each
// render file declares its own labels `as const`. Spec: docs/drafts/PAGES.md sections 1.3 and 15.
import type { Match, Names, PodNotice } from '../types.ts';

/**
 * Covers the shared codes and `from: 'pod'` by itself, with page sentences in place of the shared ones section 1.3
 * lists. `extra` is keyed by `from`; without it a 'stage' or 'edit' refusal reads "That did not work. Ask a host."
 */
export function messageFor(
  refusal: { error: string; from?: 'stage' | 'edit' | 'pod'; retryAfterMs?: number },
  nowMs: number,
  extra?: Readonly<Record<string, Readonly<Record<string, string>>>>,
): string {
  throw new Error('not built yet');
}

/** 'Juniper won 2-1', 'Agreed draw', 'Okafor dropped. Juniper won.' */
export function resultText(match: Match, names: Names): string {
  throw new Error('not built yet');
}

export function myResultText(match: Match, side: 'a' | 'b', names: Names): string {
  throw new Error('not built yet');
}

export function noticeText(notice: PodNotice, names: Names, viewer: 'player' | 'host'): string {
  throw new Error('not built yet');
}

/** '9:41 pm' in the device's zone. */
export function timeText(ms: number): string {
  throw new Error('not built yet');
}
