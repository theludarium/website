// The recorded moments of scripted Cube draft nights, one snapshot per viewer, and the two poison tools for the
// hostile-string tests. The moments come from the real routes: tests/drafts/client/night.ts plays the nights and
// tests/drafts/client/fixtures.test.ts keeps fixtures/night.json equal to a fresh recording. This file feeds the
// render tests, the rendered-text house-style check and the gallery page. It is pure and loads in a browser.
// Spec: docs/drafts/PAGES.md sections 12.1 (Fixtures), 14 and 15.
import type { Snapshot } from '../shared.ts';
import night from './fixtures/night.json' with { type: 'json' };

/**
 * One named moment of a night, as each viewer reads it. `stranger` has no cookie and no host link. `player` is one
 * player's own phone. `contested` is a phone that waits for a host, or null in a night that has none. `host` is the
 * host link; when the host also plays it carries `me` too, and on a frozen draft it is the public view, since host
 * links stop at the freeze.
 */
export type Moment = { name: string; label: string; views: { stranger: Snapshot; player: Snapshot; contested: Snapshot | null; host: Snapshot } };

/** Every recorded moment, in the order the nights were played. */
export const MOMENTS: readonly Moment[] = night.moments as unknown as Moment[];

/** The moment with this name. Throws on a name that was never recorded, so a test fails loudly. */
export function moment(name: string): Moment {
  const found = MOMENTS.find((m) => m.name === name);
  if (!found) throw new Error(`fixtures: no moment is called ${name}`);
  return found;
}

/** What every poisoned string starts with: a tag that closes an attribute, a script, an event handler, and all five characters an escaper must catch. */
export const POISON_MARK = `"><script>alert('x')</script><img src=x onerror=alert(1)>&`;

/** One string, poisoned. The original text follows the mark, so equal strings stay equal and different ones stay different. */
export const poisonText = (text: string): string => `${POISON_MARK}${text}`;

function swap<T>(value: T, keep: (key: string) => boolean, key: string): T {
  if (typeof value === 'string') return (keep(key) ? value : poisonText(value)) as T;
  if (Array.isArray(value)) return value.map((item) => swap(item, keep, key)) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [name, inner] of Object.entries(value)) out[name] = swap(inner, keep, name);
    return out as T;
  }
  return value;
}

/**
 * A deep copy with every string leaf swapped for markup-like text: ids, codes, dates and status words too. Ids still
 * join, since each one is poisoned the same way everywhere. Object keys are not touched. A view fed this must come
 * out inert, whatever branch it takes.
 */
export function poison<T>(value: T): T {
  return swap(value, () => false, '');
}

/** The keys whose strings a person typed or a device sent: handles, titles, Cube names and owners, link labels, the device kind. */
const TYPED_KEYS: readonly string[] = ['handle', 'title', 'name', 'owner', 'label', 'platform'];

/**
 * A deep copy with only the typed strings poisoned (handles, the title, Cube names and owners, host link labels, the
 * device kind). Statuses, ids and dates stay, so every view still takes its usual branch and shows the hostile text
 * where a real night would show a name.
 */
export function poisonNames<T>(value: T): T {
  return swap(value, (key) => !TYPED_KEYS.includes(key), '');
}
