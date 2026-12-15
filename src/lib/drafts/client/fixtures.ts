// Step 0 stub (lane B). The recorded moments of scripted nights, one snapshot per viewer, and `poison`, which swaps
// every string leaf for markup-like text. The same file feeds the render tests and the gallery page. The list is
// empty until lane B records the first night. Spec: docs/drafts/PAGES.md sections 12.1 and 15.
import type { Snapshot } from '../shared.ts';
import night from './fixtures/night.json' with { type: 'json' };

export type Moment = { name: string; label: string; views: { stranger: Snapshot; player: Snapshot; contested: Snapshot | null; host: Snapshot } };

export const MOMENTS: readonly Moment[] = night.moments as Moment[];

export function poison<T>(value: T): T {
  throw new Error('not built yet');
}
