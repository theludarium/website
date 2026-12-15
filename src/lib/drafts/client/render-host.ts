// Step 0 stub (lane F). Every host view, and its own labels. Returns named parts as safe HTML: the outer slots
// `top`, `banner`, `strip`, `main`, `side`, `nav` and `sheet`; nested `door.qr` (polled) and `door.add` (a field).
// Spec: docs/drafts/PAGES.md sections 4, 14 and 15.
import type { HostModel } from './model.ts';
import type { Parts } from './render-player.ts';

export type { Parts };

/** The host console's own labels. Empty until lane F fills it. */
export const HOST_LABEL = {} as const;

export function renderHost(model: HostModel): Parts {
  throw new Error('not built yet');
}
