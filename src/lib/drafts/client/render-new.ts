// Step 0 stub (lane F). The create form and the save-your-link step, and their own labels. Returns the outer slots
// `main` and `sheet`. Spec: docs/drafts/PAGES.md sections 4.1, 14 and 15.
import type { NewModel } from './model.ts';
import type { Parts } from './render-player.ts';

export type { Parts };

/** The create page's own labels. Empty until lane F fills it. */
export const NEW_LABEL = {} as const;

export function renderNew(model: NewModel): Parts {
  throw new Error('not built yet');
}
