// Table plan arithmetic for the Cube drafts engine: how many tables a room makes, their planned
// sizes, and how far a size may move. Pure. Spec: docs/drafts/SPEC.md; ENGINE.md section 4.
import type { SizeBounds } from './types.ts';

/** The usual smallest table. */
export const POD_MIN = 6;
/** The usual largest table. */
export const POD_MAX = 10;
/** The size the default count aims for: eight is the usual draft table and pairs with no bye. */
export const POD_AIM = 8;

/**
 * Default table count before the Cube limit: 1 for up to 11 players, then the count whose average
 * table is closest to 8 among the counts that keep every table from 6 to 10, fewer tables on a tie.
 * 1 when players is not a whole number.
 */
export function defaultPodCount(players: number): number {
  if (!Number.isInteger(players) || players < 12) return 1;
  const fewest = Math.ceil(players / POD_MAX);
  const most = Math.floor(players / POD_MIN);
  // The average players / k moves away from 8 on each side of k = players / 8, so the closest count
  // is one of the two counts next to players / 8, held inside the range. In whole numbers, the larger
  // count wins only when it is strictly closer, so fewer tables win a tie.
  const below = Math.min(most, Math.max(fewest, Math.floor(players / POD_AIM)));
  const above = Math.min(most, Math.max(fewest, Math.ceil(players / POD_AIM)));
  return Math.abs(players - POD_AIM * above) * below < Math.abs(players - POD_AIM * below) * above ? above : below;
}

/**
 * Planned sizes, largest first: one table holds everyone; otherwise an even split, then pairs of odd
 * tables made even inside 6 to 10. Empty unless tables is a whole number from 1 to players.
 */
export function planSizes(players: number, tables: number): number[] {
  if (!Number.isInteger(players) || !Number.isInteger(tables) || tables < 1 || tables > players) return [];
  if (tables === 1) return [players];
  const base = Math.floor(players / tables);
  const extra = players % tables;
  const sizes: number[] = [];
  for (let i = 0; i < tables; i += 1) sizes.push(i < extra ? base + 1 : base);
  // Two odd tables become one bigger and one smaller, so both pair with no bye. Each step evens out
  // two tables, so the bound of one step per table is never reached.
  for (let step = 0; step < tables; step += 1) {
    const a = firstOdd(sizes, 0);
    const b = a < 0 ? -1 : firstOdd(sizes, a + 1);
    if (b < 0 || sizes[a] + 1 > POD_MAX || sizes[b] - 1 < POD_MIN) break;
    sizes[a] += 1;
    sizes[b] -= 1;
  }
  return sizes.sort((x, y) => y - x);
}

/** Sizes a table may take while staging moves seats for avoid marks and locks. One table: exactly the players. */
export function sizeBounds(players: number, tables: number): SizeBounds {
  if (tables === 1) return { lo: players, hi: players };
  return { lo: Math.min(POD_MIN, Math.floor(players / tables)), hi: Math.max(POD_MAX, Math.ceil(players / tables)) };
}

/** Index of the first odd size at or after from, or -1. */
function firstOdd(sizes: readonly number[], from: number): number {
  for (let i = from; i < sizes.length; i += 1) if (sizes[i] % 2 !== 0) return i;
  return -1;
}
