// Step 0 stub (lane D). Every player view, and its own labels. Returns named parts as safe HTML: the outer slots
// `top`, `banner`, `main`, `status`, `tabs` and `sheet`; nested parts with fields `home.code`, `home.paste` and
// `join.form`; and the polled parts beside them, `join.head` and `home.mine`.
// Spec: docs/drafts/PAGES.md sections 3, 14 and 15.
import type { Safe } from './html.ts';
import type { PlayerModel } from './model.ts';

/** Outer slots plus dotted nested parts (section 14). */
export type Parts = Readonly<Record<string, Safe | null>>;

/** The player page's own labels. Empty until lane D fills it. */
export const PLAYER_LABEL = {} as const;

export function renderPlayer(model: PlayerModel): Parts {
  throw new Error('not built yet');
}
