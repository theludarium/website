// Seeded randomness for the Cube drafts engine: every draw, seat order and tie-break
// comes from a stored seed through these functions, so the same seed always gives the
// same night. Pure: no clock, no Math.random. Spec: docs/drafts/SPEC.md; ENGINE.md section 20.
//
// A draw number depends only on the seed, a label and one id, so adding or removing a
// player never changes anyone else's number.
import type { Seed, SeededRandom } from './types.ts';

/** FNV-1a over UTF-16 code units, then the murmur3 final mix. Unsigned 32-bit. */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** One draw number per seed, use and id. */
export function drawNumber(seed: Seed, use: string, id: string): number {
  return hash32(`${seed >>> 0}|${use}|${id}`);
}

/** A new array of the ids, sorted by draw number for this label, then by id. */
export function seededOrder(seed: Seed, label: string, ids: readonly string[]): string[] {
  const draws = new Map<string, number>();
  for (const id of ids) draws.set(id, drawNumber(seed, label, id));
  return [...ids].sort((x, y) => {
    const dx = draws.get(x) ?? 0;
    const dy = draws.get(y) ?? 0;
    if (dx !== dy) return dx - dy;
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/** The seed of the pod at one table of a flight. */
export function podSeed(flightSeed: Seed, table: number): Seed {
  return hash32(`${flightSeed >>> 0}|pod|${table}`);
}

/** mulberry32: a small seeded generator for tests that build random nights. Never used to decide a seat. */
export function seeded(seed: number): SeededRandom {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number): number => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  return { next, int, pick };
}
