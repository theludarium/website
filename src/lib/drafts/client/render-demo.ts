// Step 0 stub (lane I). The home demo's views. Pure functions that return escaped HTML.
// Spec: docs/drafts/PAGES.md sections 3.2, 14 and 15.
import type { Parts } from './render-player.ts';

/** A plain record owned by lane I. */
export type DemoModel = Readonly<Record<string, unknown>>;

export function renderDemo(model: DemoModel): Parts {
  throw new Error('not built yet');
}
