// Fewest avoided seats: how few players a lineup must seat at Cubes they marked to avoid, every
// lineup a fewer-avoids count may pick from, and table sizes that reach that fewest.
// Spec: docs/drafts/SPEC.md; ENGINE.md sections 5, 6 (step 1), 7 and 21.
//
// Cubes are indexed by their place in the offer, and a set of Cubes is a bit mask over those
// indexes. A player's usable set is their lock Cube alone when locked, else every Cube on offer
// they did not mark. Pure: no clock, no I/O, and no input is changed.
import type { AvoidTable, LineupDeficit, Night } from './types.ts';

/** The avoid table from one usable set per player. A set is read inside the Cubes on offer. */
export function buildAvoidTable(cubeCount: number, usable: readonly number[], locksAt: readonly number[], dirtyLocks: number): AvoidTable {
  const size = 1 << cubeCount;
  const all = size - 1;
  const within = new Int32Array(size);
  for (const set of usable) within[set & all] += 1;
  // Add in the subsets one Cube at a time. After the last Cube, within[S] counts every usable set inside S.
  for (let cube = 0; cube < cubeCount; cube += 1) {
    const bit = 1 << cube;
    for (let s = 0; s < size; s += 1) if (s & bit) within[s] += within[s ^ bit];
  }
  return { cubeCount, players: usable.length, within, locksAt: [...locksAt], dirtyLocks };
}

/** The avoid table for a night: a locked player can use their lock Cube alone, anyone else every Cube they did not mark. */
export function avoidTableFor(night: Night): AvoidTable {
  const cubeCount = night.cubes.length;
  const all = (1 << cubeCount) - 1;
  const index = new Map(night.cubes.map((id, i) => [id, i] as const));
  const usable: number[] = [];
  const locksAt = night.cubes.map(() => 0);
  let dirtyLocks = 0;
  for (const player of night.players) {
    // Set-aside marks never count, and readNight has already emptied NightPlayer.avoid for them.
    let marks = 0;
    for (const id of player.avoid) {
      const i = index.get(id);
      if (i !== undefined) marks |= 1 << i;
    }
    const lock = player.lock === null ? undefined : index.get(player.lock);
    if (lock === undefined) {
      usable.push(all & ~marks);
      continue;
    }
    usable.push(1 << lock);
    locksAt[lock] += 1;
    if (marks & (1 << lock)) dirtyLocks += 1;
  }
  return buildAvoidTable(cubeCount, usable, locksAt, dirtyLocks);
}

/** Bounds for each table of a lineup (Cube indexes in table order): lo raised to the table's locked players, hi as given. */
export function tableBounds(table: AvoidTable, cubes: readonly number[], lo: number, hi: number): { lo: number[]; hi: number[] } {
  return {
    lo: cubes.map((cube) => Math.max(lo, table.locksAt[cube] ?? 0)),
    hi: cubes.map(() => hi),
  };
}

/**
 * The fewest avoided seats a lineup allows (Cube indexes in table order) when table j may take any
 * size from lo[j] to hi[j]. Infinity when no sizes fit. For fixed sizes pass lo = hi = sizes.
 */
export function fewestAvoided(table: AvoidTable, cubes: readonly number[], lo: readonly number[], hi: readonly number[]): number {
  const n = table.players;
  let sumLo = 0;
  let sumHi = 0;
  for (let j = 0; j < cubes.length; j += 1) {
    if (lo[j] > hi[j]) return Infinity;
    sumLo += lo[j];
    sumHi += hi[j];
  }
  if (sumLo > n || sumHi < n) return Infinity;
  // Tables that share a Cube act as one table with their bounds added, since a player who may sit
  // at that Cube may sit at any of them. A real lineup never repeats a Cube; this keeps the answer exact.
  const bits: number[] = [];
  const groupLo: number[] = [];
  const groupHi: number[] = [];
  let lineup = 0;
  for (let j = 0; j < cubes.length; j += 1) {
    const bit = 1 << cubes[j];
    const group = bits.indexOf(bit);
    if (group < 0) {
      bits.push(bit);
      groupLo.push(lo[j]);
      groupHi.push(hi[j]);
    } else {
      groupLo[group] += lo[j];
      groupHi[group] += hi[j];
    }
    lineup |= bit;
  }
  const outside = ((1 << table.cubeCount) - 1) & ~lineup;
  // For each set Y of tables, w counts the players whose usable set lies inside M: the Cubes outside
  // the lineup plus the Cubes of Y. They can sit clean only at tables in Y, so more of them than Y
  // holds sit on Cubes they avoid; and the other tables still need loOut players, of whom only n - w
  // are free. Y empty first: M is the Cubes outside the lineup, hiIn is 0, and loOut is every lo.
  let worst = Math.max(0, table.within[outside], table.within[outside] + sumLo - n);
  // Then every other Y in Gray code order, so each step adds or removes one table.
  let inY = 0;
  let mask = outside;
  let hiIn = 0;
  let loIn = 0;
  const subsets = 1 << bits.length;
  for (let step = 1; step < subsets; step += 1) {
    const group = 31 - Math.clz32(step & -step);
    const joins = (inY & (1 << group)) === 0;
    inY ^= 1 << group;
    mask ^= bits[group];
    hiIn += joins ? groupHi[group] : -groupHi[group];
    loIn += joins ? groupLo[group] : -groupLo[group];
    const w = table.within[mask];
    worst = Math.max(worst, w - hiIn, w + sumLo - loIn - n);
  }
  return table.dirtyLocks + worst;
}

/** Every lineup of `tables` Cubes holding the presets, with its fewest avoided seats, by mask ascending. */
export function lineupDeficits(table: AvoidTable, tables: number, presetMask: number, lo: number, hi: number): LineupDeficit[] {
  const out: LineupDeficit[] = [];
  const size = 1 << table.cubeCount;
  for (let mask = 0; mask < size; mask += 1) {
    if ((mask & presetMask) !== presetMask || bitCount(mask, table.cubeCount) !== tables) continue;
    const cubes = cubesIn(mask, table.cubeCount);
    const bounds = tableBounds(table, cubes, lo, hi);
    out.push({ mask, fewest: fewestAvoided(table, cubes, bounds.lo, bounds.hi) });
  }
  return out;
}

/**
 * Table sizes that reach target, as close to planned as the rule allows (ENGINE.md section 6, step 1),
 * in table order. Tables in the given order (highest demand first; any table it leaves out follows,
 * in table order) each try their planned size, then one more, one fewer, two more, two fewer and on,
 * inside their bounds, and keep the first size with which fewestAvoided still reaches target: tables
 * fixed earlier stay fixed, later tables stay free inside their bounds. If no size reaches target, a
 * table keeps the first size that came closest, so a target below the fewest never throws.
 */
export function fitSizes(
  table: AvoidTable,
  cubes: readonly number[],
  planned: readonly number[],
  order: readonly number[],
  lo: readonly number[],
  hi: readonly number[],
  target: number,
): number[] {
  const k = cubes.length;
  const fixedLo = [...lo];
  const fixedHi = [...hi];
  const fixed = cubes.map(() => false);
  for (const j of [...order, ...cubes.map((_, i) => i)]) {
    if (!Number.isInteger(j) || j < 0 || j >= k || fixed[j]) continue;
    fixed[j] = true;
    let choice: number | null = null;
    let choiceFewest = Infinity;
    // No table holds fewer than 0 players or more than all of them, so the sizes tried stay few.
    for (const size of tryOrder(planned[j], Math.max(lo[j], 0), Math.min(hi[j], table.players))) {
      fixedLo[j] = size;
      fixedHi[j] = size;
      const fewest = fewestAvoided(table, cubes, fixedLo, fixedHi);
      if (fewest <= target) {
        choice = size;
        break;
      }
      if (choice === null || fewest < choiceFewest) {
        choice = size;
        choiceFewest = fewest;
      }
    }
    fixedLo[j] = choice ?? planned[j];
    fixedHi[j] = fixedLo[j];
  }
  return fixedLo.slice(0, k);
}

/** The sizes from lo to hi in the order fitSizes tries them: planned, planned + 1, planned - 1, planned + 2, planned - 2 and on. */
function tryOrder(planned: number, lo: number, hi: number): number[] {
  const sizes: number[] = [];
  for (let size = lo; size <= hi; size += 1) sizes.push(size);
  return sizes.sort((a, b) => Math.abs(a - planned) - Math.abs(b - planned) || b - a);
}

/** How many of the first cubeCount bits a mask holds. */
function bitCount(mask: number, cubeCount: number): number {
  let count = 0;
  for (let i = 0; i < cubeCount; i += 1) if (mask & (1 << i)) count += 1;
  return count;
}

/** The Cube indexes in a mask, lowest first. */
function cubesIn(mask: number, cubeCount: number): number[] {
  const cubes: number[] = [];
  for (let i = 0; i < cubeCount; i += 1) if (mask & (1 << i)) cubes.push(i);
  return cubes;
}
