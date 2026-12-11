// Tests for avoids.ts: the avoid table, the fewest avoided seats a lineup allows, every lineup a
// fewer-avoids count may pick from, and table sizes that reach that fewest. Each function is
// checked against a brute force (augmenting paths at every size vector) on seeded small nights,
// and against the worked examples of ENGINE.md section 22.1.
// Spec: docs/drafts/ENGINE.md sections 5, 6 (step 1), 7 and 22.1.
// Run: node --test tests/drafts/avoids.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as avoids from '../../src/lib/drafts/avoids.ts';
import { avoidTableFor, buildAvoidTable, fewestAvoided, fitSizes, lineupDeficits, tableBounds } from '../../src/lib/drafts/avoids.ts';
import { seeded } from '../../src/lib/drafts/random.ts';
import type {
  AvoidTable,
  AvoidTableForFn,
  BuildAvoidTableFn,
  CubeId,
  FewestAvoidedFn,
  FitSizesFn,
  LineupDeficitsFn,
  Night,
  NightPlayer,
  PlayerId,
  SeededRandom,
  TableBoundsFn,
} from '../../src/lib/drafts/types.ts';

// ---------- brute force ----------

/** A player as the brute force sees them: counting marks as a mask over Cube indexes, and a lock Cube index or -1. */
type Person = { avoid: number; lock: number };

/** A seater gives the avoided seats of one lineup at fixed sizes. */
type Seater = (sizes: readonly number[]) => number;

const usableOf = (person: Person, all: number): number => (person.lock >= 0 ? 1 << person.lock : all & ~person.avoid);

/** Cube indexes in a mask, lowest first. */
function cubesOf(mask: number): number[] {
  const cubes: number[] = [];
  for (let i = 0; i < 12; i += 1) if (mask & (1 << i)) cubes.push(i);
  return cubes;
}

/** The avoid table for people, built from the words of ENGINE.md section 7. */
function tableOf(cubeCount: number, people: readonly Person[]): AvoidTable {
  const all = (1 << cubeCount) - 1;
  const locksAt = Array.from({ length: cubeCount }, (_, cube) => people.filter((p) => p.lock === cube).length);
  const dirty = people.filter((p) => p.lock >= 0 && (p.avoid >> p.lock) & 1).length;
  return buildAvoidTable(cubeCount, people.map((p) => usableOf(p, all)), locksAt, dirty);
}

/**
 * Avoided seats of a lineup at fixed sizes, by augmenting paths and no formula. Locked players sit at
 * their lock table; everyone who can sit at a Cube they did not mark does, and the rest fill the open
 * seats at Cubes they marked. Infinity when a lock Cube is missing or a table is smaller than its locks.
 */
function seater(people: readonly Person[], cubes: readonly number[]): Seater {
  const locked = cubes.map(() => 0);
  let cleanLocks = 0;
  let lockMissing = false;
  const accepts: number[][] = [];
  for (const p of people) {
    if (p.lock < 0) {
      accepts.push(cubes.flatMap((cube, j) => ((p.avoid >> cube) & 1 ? [] : [j])));
      continue;
    }
    const j = cubes.indexOf(p.lock);
    if (j < 0) lockMissing = true;
    else locked[j] += 1;
    if (!((p.avoid >> p.lock) & 1)) cleanLocks += 1;
  }
  return (sizes) => {
    const open = sizes.map((size, j) => size - locked[j]);
    if (lockMissing || open.some((seats) => seats < 0)) return Infinity;
    const holders: number[][] = cubes.map(() => []);
    const place = (i: number, seen: boolean[]): boolean => {
      for (const j of accepts[i]) {
        if (seen[j]) continue;
        seen[j] = true;
        if (holders[j].length < open[j]) {
          holders[j].push(i);
          return true;
        }
        for (let s = 0; s < holders[j].length; s += 1) {
          if (place(holders[j][s], seen)) {
            holders[j][s] = i;
            return true;
          }
        }
      }
      return false;
    };
    let clean = cleanLocks;
    for (let i = 0; i < accepts.length; i += 1) if (place(i, cubes.map(() => false))) clean += 1;
    return people.length - clean;
  };
}

/** Every size vector with lo[j] <= size[j] <= hi[j] that seats exactly n players. */
function sizeVectors(lo: readonly number[], hi: readonly number[], n: number): number[][] {
  const out: number[][] = [];
  const sizes: number[] = [];
  const walk = (j: number, left: number): void => {
    if (j === lo.length) {
      if (left === 0) out.push([...sizes]);
      return;
    }
    for (let size = Math.max(lo[j], 0); size <= hi[j] && size <= left; size += 1) {
      sizes.push(size);
      walk(j + 1, left - size);
      sizes.pop();
    }
  };
  walk(0, n);
  return out;
}

/** The fewest avoided seats by brute force: the best size vector inside the bounds. Infinity when none fits. */
function bruteFewest(seat: Seater, lo: readonly number[], hi: readonly number[], n: number): number {
  let best = Infinity;
  for (const sizes of sizeVectors(lo, hi, n)) best = Math.min(best, seat(sizes));
  return best;
}

/** fitSizes as ENGINE.md section 6 step 1 words it, with the brute force in place of the formula. */
function fitByHand(
  seat: Seater,
  planned: readonly number[],
  order: readonly number[],
  lo: readonly number[],
  hi: readonly number[],
  target: number,
  n: number,
  why: string,
): number[] {
  const fixedLo = [...lo];
  const fixedHi = [...hi];
  for (const j of order) {
    // Planned, planned + 1, planned - 1, planned + 2, planned - 2 and on, inside the bounds.
    const tries = [planned[j]];
    for (let d = 1; d <= n + 1; d += 1) tries.push(planned[j] + d, planned[j] - d);
    let found: number | null = null;
    for (const size of tries) {
      if (size < lo[j] || size > hi[j]) continue;
      fixedLo[j] = size;
      fixedHi[j] = size;
      if (bruteFewest(seat, fixedLo, fixedHi, n) === target) {
        found = size;
        break;
      }
    }
    assert.ok(found !== null, `${why}: no size reaches ${target} at table ${j}`);
    fixedLo[j] = found;
    fixedHi[j] = found;
  }
  return fixedLo;
}

// ---------- random nights ----------

/** sizeBounds of ENGINE.md section 4, written out so this file needs only avoids.ts and random.ts. */
const boundsOf = (n: number, k: number): { lo: number; hi: number } =>
  k === 1 ? { lo: n, hi: n } : { lo: Math.min(6, Math.floor(n / k)), hi: Math.max(10, Math.ceil(n / k)) };

/** A night as readNight passes it on: its people, the table count, the night's bounds, and the lock Cubes as presets. */
type RandomNight = { seed: number; cubeCount: number; people: Person[]; k: number; lo: number; hi: number; presetMask: number };

/** A seeded night of 1 to 5 Cubes and 2 to 22 players, or null when readNight would refuse its locks. */
function randomNight(seed: number): RandomNight | null {
  const rnd = seeded(seed);
  const cubeCount = rnd.int(1, 5);
  const n = rnd.int(2, 22);
  const k = rnd.int(1, Math.min(cubeCount, Math.max(1, Math.floor(n / 2))));
  const all = (1 << cubeCount) - 1;
  const lockCount = rnd.int(0, k === 1 ? 2 : 3);
  const people: Person[] = [];
  for (let i = 0; i < n; i += 1) {
    let marks = 0;
    for (let m = rnd.int(0, 3); m > 0; m -= 1) marks |= 1 << rnd.int(0, cubeCount - 1);
    // Marks on every Cube on offer are set aside, as readNight does.
    people.push({ avoid: marks === all ? 0 : marks, lock: i < lockCount ? rnd.int(0, cubeCount - 1) : -1 });
  }
  const presetMask = people.reduce((mask, p) => (p.lock >= 0 ? mask | (1 << p.lock) : mask), 0);
  const lockCubes = cubesOf(presetMask);
  const { lo, hi } = boundsOf(n, k);
  const locksAt = Array.from({ length: cubeCount }, (_, cube) => people.filter((p) => p.lock === cube).length);
  // readNight refuses more lock Cubes than tables, and locks that overfill the tables.
  if (lockCubes.length > k) return null;
  const lowest = lockCubes.reduce((sum, cube) => sum + Math.max(lo, locksAt[cube]), 0) + lo * (k - lockCubes.length);
  if (k > 1 && (locksAt.some((locks) => locks > hi) || lowest > n)) return null;
  return { seed, cubeCount, people, k, lo, hi, presetMask };
}

/** Masks of every lineup of k Cubes holding the presets, ascending: the list lineupDeficits must give. */
function lineupMasks(cubeCount: number, k: number, presetMask: number): number[] {
  const masks: number[] = [];
  for (let mask = 0; mask < 1 << cubeCount; mask += 1) {
    if ((mask & presetMask) === presetMask && cubesOf(mask).length === k) masks.push(mask);
  }
  return masks;
}

/** A seeded shuffle that leaves its input alone. */
function shuffled<T>(rnd: SeededRandom, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = rnd.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const NIGHTS: RandomNight[] = [];
for (let seed = 1; seed <= 3000; seed += 1) {
  const night = randomNight(seed);
  if (night) NIGHTS.push(night);
}

// ---------- hand-built nights ----------

/** A ballot for a hand-built night (already cleaned), and a lock. */
type Hand = { ranking?: CubeId[]; avoid?: CubeId[]; lock?: CubeId };

/** Players named prefix1 to prefixN with the same ballot. */
const many = (prefix: string, count: number, hand: Hand | null): [PlayerId, Hand | null][] =>
  Array.from({ length: count }, (_, i): [PlayerId, Hand | null] => [`${prefix}${i + 1}`, hand]);

/** Players with these names and the same ballot. */
const each = (ids: PlayerId[], hand: Hand | null): [PlayerId, Hand | null][] => ids.map((id): [PlayerId, Hand | null] => [id, hand]);

/** A Night as readNight would give it. Only the marks and locks matter to avoids.ts. */
function nightOf(cubes: CubeId[], k: number, planned: number[], entries: [PlayerId, Hand | null][], extra: Partial<Night> = {}): Night {
  const players: NightPlayer[] = entries.map(([id, hand]) => {
    const marks = (hand?.avoid ?? []).filter((cube, i, list) => cubes.includes(cube) && list.indexOf(cube) === i);
    const setAside = cubes.every((cube) => marks.includes(cube));
    return {
      id,
      name: id,
      hasBallot: hand !== null,
      ranking: hand?.ranking ?? [],
      avoid: setAside ? [] : marks,
      setAside,
      priority: 0,
      draw: 0,
      lock: hand?.lock ?? null,
    };
  });
  players.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const { lo, hi } = boundsOf(players.length, k);
  return {
    seed: 1,
    cubes,
    cubeNames: new Map(cubes.map((id): [CubeId, string] => [id, id])),
    playerNames: new Map(players.map((p): [PlayerId, string] => [p.id, p.name])),
    players,
    n: players.length,
    featured: null,
    presets: cubes.filter((cube) => players.some((p) => p.lock === cube)),
    hostLineup: null,
    k,
    rule: k === 1 ? 'one-table' : 'aim-eight',
    lo,
    hi,
    planned,
    notes: [],
    ...extra,
  };
}

/** The same night with player ids and Cube ids, as a Night. */
function nightFrom(night: RandomNight): Night {
  const ids = ['A', 'B', 'C', 'D', 'E'].slice(0, night.cubeCount);
  const entries = night.people.map((p, i): [PlayerId, Hand] => [
    `p${String(i + 1).padStart(2, '0')}`,
    { avoid: cubesOf(p.avoid).map((c) => ids[c]), lock: p.lock >= 0 ? ids[p.lock] : undefined },
  ]);
  return nightOf(ids, night.k, [], entries);
}

/** Cube indexes of a lineup, in table order. */
const at = (night: Night, lineup: CubeId[]): number[] => lineup.map((id) => night.cubes.indexOf(id));

/** The mask of a set of Cubes. */
const maskOf = (night: Night, ids: CubeId[]): number => ids.reduce((mask, id) => mask | (1 << night.cubes.indexOf(id)), 0);

// The ENGINE.md section 22.1 nights avoids.ts has numbers for (seeds and rankings as given there).
const S1 = nightOf(['A', 'B'], 2, [8, 8], [...many('a', 9, { ranking: ['A'], avoid: ['B'] }), ...many('b', 7, { ranking: ['B', 'A'] })]);
const S2 = nightOf(['A', 'B', 'C'], 2, [8, 8], [...many('a', 11, { ranking: ['A', 'C'], avoid: ['B'] }), ...many('b', 5, { ranking: ['B', 'A', 'C'] })]);
const S3 = nightOf(['A', 'B', 'C'], 2, [8, 8], [
  ...many('a', 12, { ranking: ['A'], avoid: ['B'] }),
  ['Xan', { ranking: ['B'], avoid: ['A', 'C'] }],
  ...many('n', 3, null),
]);
const S4 = nightOf(['A', 'B'], 1, [6], [...many('a', 3, { ranking: ['A', 'B'] }), ...many('b', 3, { ranking: ['B'], avoid: ['A'] })]);
const S5 = nightOf(['A', 'B', 'C'], 1, [8], [...many('a', 7, { ranking: ['A', 'B', 'C'] }), ['Xan', { ranking: ['C'], avoid: ['A', 'B'] }]]);
const S7 = nightOf(
  ['A', 'B', 'C'],
  2,
  [8, 6],
  [
    ['Fay', { ranking: ['A', 'B'], lock: 'C' }],
    ['Gus', { ranking: ['A'], avoid: ['B'], lock: 'B' }],
    ...many('p', 6, { ranking: ['A', 'B', 'C'] }),
    ...many('q', 6, { ranking: ['B', 'A'] }),
  ],
  { featured: { playerId: 'Fay', cubeId: 'C' }, presets: ['C', 'B'] },
);
const S9 = nightOf(['A', 'B', 'C'], 3, [8, 6, 6], [...many('a', 10, { ranking: ['A'], avoid: ['B', 'C'] }), ...many('b', 10, { ranking: ['B', 'C'] })]);
const S12 = nightOf(['L', 'T'], 1, [8], [
  ...each(['Ana', 'Ben', 'Dov', 'Fox', 'Gil'], { ranking: ['L', 'T'] }),
  ...each(['Cal', 'Eve'], { ranking: ['L'] }),
  ['Hal', { ranking: ['T'], avoid: ['L'] }],
]);
const S15 = nightOf(['A', 'B'], 1, [6], [['Mia', { avoid: ['A'] }], ['Ned', { avoid: ['B'] }], ...many('n', 4, null)]);
const S16 = nightOf(['A', 'B'], 1, [8], [
  ...many('a', 3, { ranking: ['A', 'B'] }),
  ...many('b', 3, { ranking: ['B'] }),
  ['c1', { avoid: ['A'] }],
  ['c2', { avoid: ['B'] }],
]);
const S17 = nightOf(['A', 'B'], 2, [8, 8], [...many('a', 6, { ranking: ['A'], avoid: ['B'] }), ...many('b', 10, { ranking: ['A', 'B'] })]);
// S18: only the marks of p01 to p30 (p05, p11 and p14 sent no ballot; nobody is locked).
const S18 = nightOf(['A', 'B', 'C', 'D', 'E', 'F'], 4, [8, 8, 8, 6], [
  ...each(['p01', 'p02', 'p23'], { avoid: ['E'] }),
  ...each(['p03', 'p27'], { avoid: ['F', 'B'] }),
  ...each(['p08', 'p21'], { avoid: ['F'] }),
  ...each(['p09', 'p10'], { avoid: ['B'] }),
  ['p12', { avoid: ['C', 'F'] }],
  ['p13', { avoid: ['F', 'E'] }],
  ['p15', { avoid: ['A', 'B'] }],
  ['p20', { avoid: ['E', 'A'] }],
  ['p22', { avoid: ['F', 'D'] }],
  ...each(['p24', 'p28'], { avoid: ['D'] }),
  ['p30', { avoid: ['C'] }],
  ...each(['p04', 'p06', 'p07', 'p16', 'p17', 'p18', 'p19', 'p25', 'p26', 'p29'], {}),
  ...each(['p05', 'p11', 'p14'], null),
]);

// ---------- the module ----------

// Each export has the signature types.ts gives it; the type checker holds this assignment to it.
const SIGNATURES: {
  avoidTableFor: AvoidTableForFn;
  buildAvoidTable: BuildAvoidTableFn;
  fewestAvoided: FewestAvoidedFn;
  fitSizes: FitSizesFn;
  lineupDeficits: LineupDeficitsFn;
  tableBounds: TableBoundsFn;
} = { avoidTableFor, buildAvoidTable, fewestAvoided, fitSizes, lineupDeficits, tableBounds };

test('avoids: exports exactly the functions of ENGINE.md section 3', () => {
  assert.deepEqual(Object.keys(avoids).sort(), Object.keys(SIGNATURES).sort());
});

test('avoids: no function changes its input', () => {
  const usable = Object.freeze([5, 7, 2, 4, 0]);
  const locksAt = [0, 1, 1];
  const table = buildAvoidTable(3, usable, locksAt, 1);
  locksAt[1] = 9;
  assert.deepEqual(table.locksAt, [0, 1, 1], 'the table keeps its own copy of locksAt');
  const within = Array.from(table.within);
  const cubes = Object.freeze([2, 1]);
  const lo = Object.freeze([1, 1]);
  const hi = Object.freeze([4, 4]);
  tableBounds(table, cubes, 1, 4);
  const target = fewestAvoided(table, cubes, lo, hi);
  lineupDeficits(table, 2, 0, 1, 4);
  fitSizes(table, cubes, Object.freeze([3, 2]), Object.freeze([1, 0]), lo, hi, target);
  assert.deepEqual(Array.from(table.within), within);
  assert.deepEqual([table.cubeCount, table.players, table.locksAt, table.dirtyLocks], [3, 5, [0, 1, 1], 1]);
  const night = nightFrom(NIGHTS[0]);
  const before = JSON.stringify(night.players);
  avoidTableFor(night);
  assert.equal(JSON.stringify(night.players), before);
});

// ---------- buildAvoidTable and avoidTableFor ----------

test('buildAvoidTable: within[S] counts the players whose usable set lies inside S', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const rnd = seeded(seed);
    const cubeCount = rnd.int(0, 6);
    const all = (1 << cubeCount) - 1;
    const usable = Array.from({ length: rnd.int(0, 25) }, () => rnd.int(0, all));
    const locksAt = Array.from({ length: cubeCount }, () => rnd.int(0, 3));
    const dirty = rnd.int(0, 2);
    const table = buildAvoidTable(cubeCount, usable, locksAt, dirty);
    assert.equal(table.within.length, 1 << cubeCount, `seed ${seed}`);
    for (let s = 0; s <= all; s += 1) {
      const inside = usable.filter((u) => (u & ~s) === 0).length;
      assert.equal(table.within[s], inside, `seed ${seed}: within[${s}]`);
    }
    assert.deepEqual([table.cubeCount, table.players, table.locksAt, table.dirtyLocks], [cubeCount, usable.length, locksAt, dirty], `seed ${seed}`);
  }
});

test('avoidTableFor: S7 has Fay and Gus at their lock Cubes, and Gus as a dirty lock', () => {
  const table = avoidTableFor(S7);
  assert.deepEqual([table.cubeCount, table.players, table.locksAt, table.dirtyLocks], [3, 14, [0, 1, 1], 1]);
  // Bits: Arcana 1, Bramble 2, Cinder 4. Gus can use only Bramble, Fay only Cinder, the other twelve every Cube.
  assert.deepEqual(Array.from(table.within), [0, 0, 1, 1, 1, 1, 2, 14]);
});

test('avoidTableFor: usable sets follow section 7 on random nights, and set-aside marks never count', () => {
  for (const night of NIGHTS) {
    const table = avoidTableFor(nightFrom(night));
    const expected = tableOf(night.cubeCount, night.people);
    assert.deepEqual(Array.from(table.within), Array.from(expected.within), `seed ${night.seed}`);
    assert.deepEqual([table.players, table.locksAt, table.dirtyLocks], [expected.players, expected.locksAt, expected.dirtyLocks], `seed ${night.seed}`);
  }
  // Ivy marked both Cubes, so her marks are set aside and she may sit at either.
  const table = avoidTableFor(nightOf(['A', 'B'], 1, [2], [['Ivy', { avoid: ['A', 'B'] }], ['Jo', { avoid: ['A'] }]]));
  assert.deepEqual(Array.from(table.within), [0, 0, 1, 2]);
});

// ---------- tableBounds and fewestAvoided ----------

test('tableBounds: lo rises to the locked players at each table, and hi stays', () => {
  const table = buildAvoidTable(3, [1, 1, 1, 1, 1, 1, 1, 2, 2, 7], [7, 2, 0], 0);
  assert.deepEqual(tableBounds(table, [1, 2, 0], 6, 10), { lo: [6, 6, 7], hi: [10, 10, 10] });
  assert.deepEqual(tableBounds(table, [0], 10, 10), { lo: [10], hi: [10] });
  assert.deepEqual(tableBounds(table, [], 6, 10), { lo: [], hi: [] });
});

test('fewestAvoided: matches a brute force over every size vector, in any table order', (t) => {
  let lineups = 0;
  let vectors = 0;
  for (const night of NIGHTS) {
    const rnd = seeded(night.seed + 7919);
    const n = night.people.length;
    const table = tableOf(night.cubeCount, night.people);
    for (const mask of lineupMasks(night.cubeCount, night.k, night.presetMask)) {
      const cubes = shuffled(rnd, cubesOf(mask));
      const seat = seater(night.people, cubes);
      let brute = Infinity;
      // The night's bounds as they are: a vector below a table's locks seats nobody (Infinity).
      for (const sizes of sizeVectors(cubes.map(() => night.lo), cubes.map(() => night.hi), n)) {
        const avoided = seat(sizes);
        brute = Math.min(brute, avoided);
        if (avoided < Infinity) assert.equal(fewestAvoided(table, cubes, sizes, sizes), avoided, `seed ${night.seed}: Cubes ${cubes} at ${sizes}`);
        vectors += 1;
      }
      const bounds = tableBounds(table, cubes, night.lo, night.hi);
      assert.equal(fewestAvoided(table, cubes, bounds.lo, bounds.hi), brute, `seed ${night.seed}: Cubes ${cubes}`);
      lineups += 1;
    }
  }
  t.diagnostic(`${NIGHTS.length} nights, ${lineups} lineups, ${vectors} size vectors`);
  assert.ok(lineups >= 5000, `only ${lineups} lineups`);
});

test('fewestAvoided: any bounds per table, infinite exactly when no size vector fits', (t) => {
  const kinds = { finite: 0, infinite: 0 };
  for (let seed = 1; seed <= 600; seed += 1) {
    const rnd = seeded(seed);
    const cubeCount = rnd.int(1, 5);
    const all = (1 << cubeCount) - 1;
    const cubes = shuffled(rnd, cubesOf(all)).slice(0, rnd.int(1, Math.min(cubeCount, 4)));
    // Bounds of 0 to 8, sometimes with lo above hi, and a player count near what they hold.
    const lo = cubes.map(() => rnd.int(0, 3));
    const hi = lo.map((low) => low + rnd.int(-1, 5));
    const n = rnd.int(Math.max(0, lo.reduce((a, b) => a + b, 0) - 1), hi.reduce((a, b) => a + b, 0) + 1);
    // A table never has more locked players than its lo, as tableBounds sees to.
    const locks = cubes.map(() => 0);
    const people = Array.from({ length: n }, (): Person => {
      const j = rnd.int(0, cubes.length - 1);
      const lock = rnd.int(0, 4) === 0 && locks[j] < lo[j] ? cubes[j] : -1;
      if (lock >= 0) locks[j] += 1;
      return { avoid: rnd.int(0, all), lock };
    });
    const brute = bruteFewest(seater(people, cubes), lo, hi, n);
    assert.equal(fewestAvoided(tableOf(cubeCount, people), cubes, lo, hi), brute, `seed ${seed}: Cubes ${cubes}, lo ${lo}, hi ${hi}`);
    kinds[brute === Infinity ? 'infinite' : 'finite'] += 1;
  }
  t.diagnostic(`${kinds.finite} finite, ${kinds.infinite} infinite`);
  assert.ok(kinds.finite >= 200 && kinds.infinite >= 50, JSON.stringify(kinds));
});

test('fewestAvoided: infinite when the lo sum passes n or the hi sum falls short', () => {
  const table = buildAvoidTable(2, Array.from({ length: 16 }, () => 3), [0, 0], 0);
  assert.equal(fewestAvoided(table, [0, 1], [9, 8], [10, 10]), Infinity, 'lo adds up to 17');
  assert.equal(fewestAvoided(table, [0, 1], [6, 6], [8, 7]), Infinity, 'hi adds up to 15');
  assert.equal(fewestAvoided(table, [0, 1], [8, 8], [10, 10]), 0, 'lo adds up to 16');
  assert.equal(fewestAvoided(table, [0, 1], [6, 6], [10, 6]), 0, 'hi adds up to 16');
  assert.equal(fewestAvoided(table, [0, 1], [11, 5], [10, 11]), Infinity, 'table 1 has lo above hi');
  assert.equal(fewestAvoided(table, [], [], []), Infinity, 'no tables for 16 players');
});

test('fewestAvoided: dirty locks always count', () => {
  // S7: Gus is locked to Bramble and marked it.
  const s7 = avoidTableFor(S7);
  const cubes = at(S7, ['C', 'B']);
  const bounds = tableBounds(s7, cubes, S7.lo, S7.hi);
  assert.equal(fewestAvoided(s7, cubes, bounds.lo, bounds.hi), 1);
  assert.equal(fewestAvoided({ ...s7, dirtyLocks: 0 }, cubes, bounds.lo, bounds.hi), 0);
  // On random nights a dirty lock adds one seat to every lineup that holds its Cube, at any sizes.
  let dirtyNights = 0;
  for (const night of NIGHTS) {
    const table = tableOf(night.cubeCount, night.people);
    if (table.dirtyLocks === 0) continue;
    dirtyNights += 1;
    const clean = { ...table, dirtyLocks: 0 };
    for (const mask of lineupMasks(night.cubeCount, night.k, night.presetMask)) {
      const cubesHere = cubesOf(mask);
      const b = tableBounds(table, cubesHere, night.lo, night.hi);
      const fewest = fewestAvoided(table, cubesHere, b.lo, b.hi);
      assert.ok(fewest >= table.dirtyLocks, `seed ${night.seed}: mask ${mask}`);
      assert.equal(fewest, fewestAvoided(clean, cubesHere, b.lo, b.hi) + table.dirtyLocks, `seed ${night.seed}: mask ${mask}`);
    }
  }
  assert.ok(dirtyNights >= 50, `only ${dirtyNights} nights with a dirty lock`);
});

test('fewestAvoided: tables that share a Cube count as one table', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const rnd = seeded(seed);
    const cubeCount = rnd.int(1, 4);
    const all = (1 << cubeCount) - 1;
    const first = rnd.int(0, cubeCount - 1);
    const cubes = shuffled(rnd, [first, first, ...Array.from({ length: rnd.int(0, 2) }, () => rnd.int(0, cubeCount - 1))]);
    const n = rnd.int(0, 12);
    const people = Array.from({ length: n }, (): Person => ({ avoid: rnd.int(0, all), lock: -1 }));
    const lo = cubes.map(() => rnd.int(0, 3));
    const hi = lo.map((low) => low + rnd.int(0, 5));
    const brute = bruteFewest(seater(people, cubes), lo, hi, n);
    assert.equal(fewestAvoided(tableOf(cubeCount, people), cubes, lo, hi), brute, `seed ${seed}: Cubes ${cubes}, lo ${lo}, hi ${hi}`);
  }
});

// ---------- lineupDeficits ----------

test('lineupDeficits: every set of k Cubes holding the presets, by mask ascending, priced by brute force', () => {
  let lineups = 0;
  for (const night of NIGHTS) {
    const n = night.people.length;
    const table = tableOf(night.cubeCount, night.people);
    const list = lineupDeficits(table, night.k, night.presetMask, night.lo, night.hi);
    assert.deepEqual(list.map((x) => x.mask), lineupMasks(night.cubeCount, night.k, night.presetMask), `seed ${night.seed}`);
    for (const { mask, fewest } of list) {
      const cubes = cubesOf(mask);
      const brute = bruteFewest(seater(night.people, cubes), cubes.map(() => night.lo), cubes.map(() => night.hi), n);
      assert.equal(fewest, brute, `seed ${night.seed}: mask ${mask}`);
      lineups += 1;
    }
  }
  assert.ok(lineups >= 5000, `only ${lineups} lineups`);
});

test('lineupDeficits: none when the presets need more tables, or there are more tables than Cubes', () => {
  const table = avoidTableFor(S2);
  assert.deepEqual(lineupDeficits(table, 1, maskOf(S2, ['A', 'B']), 16, 16), []);
  assert.deepEqual(lineupDeficits(table, 4, 0, 6, 10), []);
  assert.equal(lineupDeficits(table, 2, maskOf(S2, ['C']), 6, 10).length, 2);
});

// ---------- fitSizes ----------

test('fitSizes: follows the rule of ENGINE.md section 6 against a brute force', (t) => {
  let checked = 0;
  let moved = 0;
  for (const night of NIGHTS) {
    const rnd = seeded(night.seed + 104_729);
    const n = night.people.length;
    const table = tableOf(night.cubeCount, night.people);
    const cubes = shuffled(rnd, cubesOf(rnd.pick(lineupMasks(night.cubeCount, night.k, night.presetMask))));
    const k = cubes.length;
    const bounds = tableBounds(table, cubes, night.lo, night.hi);
    const target = fewestAvoided(table, cubes, bounds.lo, bounds.hi);
    // Planned sizes as even as possible, handed out in a random order, sometimes one off.
    const even = cubes.map((_, j) => Math.floor(n / k) + (j < n % k ? 1 : 0));
    const planned = shuffled(rnd, even).map((size) => size + (rnd.int(0, 3) === 0 ? rnd.int(-1, 1) : 0));
    const order = shuffled(rnd, cubes.map((_, j) => j));
    const seat = seater(night.people, cubes);
    const sizes = fitSizes(table, cubes, planned, order, bounds.lo, bounds.hi, target);
    const why = `seed ${night.seed}: Cubes ${cubes}, planned ${planned}, order ${order}`;
    assert.deepEqual(sizes, fitByHand(seat, planned, order, bounds.lo, bounds.hi, target, n, why), why);
    assert.equal(seat(sizes), target, why);
    checked += 1;
    if (sizes.some((size, j) => size !== planned[j])) moved += 1;
  }
  t.diagnostic(`${checked} lineups, sizes moved on ${moved}`);
  assert.ok(moved >= 500, `sizes moved on only ${moved}`);
});

test('fitSizes: S1, S2 and S3 move to reach the fewest; S2b, S3b, S7, S9 and S17 keep the plan', () => {
  // [night, lineup, planned per table, demand order, fewest, fewest at the planned sizes, sizes]
  const cases: [string, Night, CubeId[], number[], number[], number, number, number[]][] = [
    ['S1', S1, ['A', 'B'], [8, 8], [0, 1], 0, 1, [9, 7]],
    ['S2', S2, ['A', 'B'], [8, 8], [0, 1], 1, 3, [10, 6]],
    ['S2b', S2, ['A', 'C'], [8, 8], [0, 1], 0, 0, [8, 8]],
    ['S3', S3, ['A', 'B'], [8, 8], [0, 1], 2, 4, [10, 6]],
    ['S3b', S3, ['A', 'C'], [8, 8], [0, 1], 1, 1, [8, 8]],
    ['S7', S7, ['C', 'B'], [6, 8], [1, 0], 1, 1, [6, 8]],
    ['S9', S9, ['A', 'B', 'C'], [8, 6, 6], [0, 1, 2], 2, 2, [8, 6, 6]],
    ['S17', S17, ['A', 'B'], [8, 8], [0, 1], 0, 0, [8, 8]],
  ];
  for (const [name, night, lineup, planned, order, fewest, atPlan, sizes] of cases) {
    const table = avoidTableFor(night);
    const cubes = at(night, lineup);
    const bounds = tableBounds(table, cubes, night.lo, night.hi);
    assert.deepEqual(bounds, { lo: cubes.map(() => 6), hi: cubes.map(() => 10) }, name);
    assert.equal(fewestAvoided(table, cubes, bounds.lo, bounds.hi), fewest, name);
    assert.equal(fewestAvoided(table, cubes, planned, planned), atPlan, name);
    assert.deepEqual(fitSizes(table, cubes, planned, order, bounds.lo, bounds.hi, fewest), sizes, name);
  }
});

test('fitSizes: fixes tables in the given order', () => {
  // 18 players marked Cinder and 6 marked nothing: Arcana and Bramble together need 18 seats.
  const night = nightOf(['A', 'B', 'C'], 3, [8, 8, 8], [...many('x', 18, { avoid: ['C'] }), ...many('y', 6, {})]);
  const table = avoidTableFor(night);
  const bounds = tableBounds(table, [0, 1, 2], night.lo, night.hi);
  assert.equal(fewestAvoided(table, [0, 1, 2], bounds.lo, bounds.hi), 0);
  assert.deepEqual(fitSizes(table, [0, 1, 2], [8, 8, 8], [0, 1, 2], bounds.lo, bounds.hi, 0), [8, 10, 6]);
  assert.deepEqual(fitSizes(table, [0, 1, 2], [8, 8, 8], [1, 0, 2], bounds.lo, bounds.hi, 0), [10, 8, 6]);
  assert.deepEqual(fitSizes(table, [0, 1, 2], [8, 8, 8], [2, 0, 1], bounds.lo, bounds.hi, 0), [8, 10, 6]);
});

test('fitSizes: a planned size under its locked players moves up; a table that helps by shrinking moves down', () => {
  // Nine players locked to Arcana raise its lo to 9, so the planned 8 is outside the bounds (sizes-moved-for-locks).
  const locked = nightOf(['A', 'B'], 2, [8, 8], [...many('g', 9, { lock: 'A' }), ...many('h', 7, {})]);
  const lockTable = avoidTableFor(locked);
  const lockBounds = tableBounds(lockTable, [0, 1], locked.lo, locked.hi);
  assert.deepEqual(lockBounds, { lo: [9, 6], hi: [10, 10] });
  assert.deepEqual(fitSizes(lockTable, [0, 1], [8, 8], [0, 1], lockBounds.lo, lockBounds.hi, 0), [9, 7]);
  // Ten players marked Arcana: it tries 8, 9, 7, 10, then takes 6.
  const shy = nightOf(['A', 'B'], 2, [8, 8], [...many('s', 10, { avoid: ['A'] }), ...many('t', 6, {})]);
  const shyTable = avoidTableFor(shy);
  const shyBounds = tableBounds(shyTable, [0, 1], shy.lo, shy.hi);
  for (const [sizeA, fewest] of [[8, 2], [9, 3], [7, 1], [10, 4], [6, 0]]) {
    assert.equal(fewestAvoided(shyTable, [0, 1], [sizeA, 6], [sizeA, 10]), fewest, `Arcana at ${sizeA}`);
  }
  assert.deepEqual(fitSizes(shyTable, [0, 1], [8, 8], [0, 1], shyBounds.lo, shyBounds.hi, 0), [6, 10]);
});

test('fitSizes: a target below the fewest, or an order that leaves tables out, never throws', () => {
  const table = avoidTableFor(S2);
  const bounds = tableBounds(table, [0, 1], S2.lo, S2.hi);
  // S2 allows no fewer than 1 avoided seat; asked for 0, each table keeps the size that came closest.
  assert.deepEqual(fitSizes(table, [0, 1], [8, 8], [0, 1], bounds.lo, bounds.hi, 0), [10, 6]);
  // Tables the order leaves out come after it, in table order; entries that are not tables are skipped.
  assert.deepEqual(fitSizes(table, [0, 1], [8, 8], [], bounds.lo, bounds.hi, 1), [10, 6]);
  assert.deepEqual(fitSizes(table, [0, 1], [8, 8], [5, -1, 0.5, 1, 1], bounds.lo, bounds.hi, 1), [10, 6]);
  // No sizes fit 16 players at two tables of at most 7: each table takes the size nearest its plan.
  assert.deepEqual(fitSizes(table, [0, 1], [8, 8], [0, 1], [6, 6], [7, 7], Infinity), [7, 7]);
});

// ---------- one table ----------

test('one table: bounds are n and n, the fewest is everyone who marked its Cube, and fitSizes gives n', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const rnd = seeded(seed);
    const cubeCount = rnd.int(1, 6);
    const all = (1 << cubeCount) - 1;
    const n = rnd.int(2, 20);
    const lockCube = rnd.int(0, 2) === 0 ? rnd.int(0, cubeCount - 1) : -1;
    const people = Array.from({ length: n }, (_, i): Person => {
      const marks = rnd.int(0, all) & rnd.int(0, all);
      return { avoid: marks === all ? 0 : marks, lock: i === 0 ? lockCube : -1 };
    });
    const table = tableOf(cubeCount, people);
    const presetMask = lockCube >= 0 ? 1 << lockCube : 0;
    const list = lineupDeficits(table, 1, presetMask, n, n);
    assert.deepEqual(list.map((x) => x.mask), lineupMasks(cubeCount, 1, presetMask), `seed ${seed}`);
    for (const { mask, fewest } of list) {
      const cube = cubesOf(mask)[0];
      const marked = people.filter((p) => (p.avoid >> cube) & 1).length;
      assert.equal(fewest, marked, `seed ${seed}: Cube ${cube}`);
      assert.deepEqual(tableBounds(table, [cube], n, n), { lo: [n], hi: [n] }, `seed ${seed}`);
      assert.deepEqual(fitSizes(table, [cube], [n], [0], [n], [n], fewest), [n], `seed ${seed}`);
    }
  }
});

test('one table: the examples S4, S5, S12, S15 and S16', () => {
  // Fewest avoided seats per Cube in offer order. S5 and S12 have a Cube with fewer than the vote's
  // (the fewer-avoids alternative); in S4, S15 and S16 the Cube that runs already has the fewest.
  const cases: [string, Night, number[]][] = [
    ['S4', S4, [3, 0]],
    ['S5', S5, [1, 1, 0]],
    ['S12', S12, [1, 0]],
    ['S15', S15, [1, 1]],
    ['S16', S16, [1, 1]],
  ];
  for (const [name, night, fewest] of cases) {
    const table = avoidTableFor(night);
    const expected = fewest.map((f, i) => ({ mask: 1 << i, fewest: f }));
    assert.deepEqual(lineupDeficits(table, 1, 0, night.lo, night.hi), expected, name);
    for (const [cube, f] of fewest.entries()) {
      assert.deepEqual(fitSizes(table, [cube], night.planned, [0], [night.n], [night.n], f), [night.n], name);
    }
  }
});

// ---------- fewer-avoids families ----------

test('lineupDeficits: the families of S2, S3 and S7', () => {
  // S2: Arcana with Cinder seats nobody at a marked Cube (the fewer-avoids lineup); M is 0.
  assert.deepEqual(lineupDeficits(avoidTableFor(S2), 2, 0, S2.lo, S2.hi), [
    { mask: maskOf(S2, ['A', 'B']), fewest: 1 },
    { mask: maskOf(S2, ['A', 'C']), fewest: 0 },
    { mask: maskOf(S2, ['B', 'C']), fewest: 1 },
  ]);
  // S3: Xan marked Arcana and Cinder, so M is 1, again with Arcana and Cinder.
  assert.deepEqual(lineupDeficits(avoidTableFor(S3), 2, 0, S3.lo, S3.hi), [
    { mask: maskOf(S3, ['A', 'B']), fewest: 2 },
    { mask: maskOf(S3, ['A', 'C']), fewest: 1 },
    { mask: maskOf(S3, ['B', 'C']), fewest: 2 },
  ]);
  // S7: the presets fill both tables, and the one lineup has Gus's dirty lock.
  assert.deepEqual(lineupDeficits(avoidTableFor(S7), 2, maskOf(S7, ['C', 'B']), S7.lo, S7.hi), [{ mask: maskOf(S7, ['B', 'C']), fewest: 1 }]);
});

test('lineupDeficits: S9 and S18 allow what they staged', () => {
  assert.deepEqual(lineupDeficits(avoidTableFor(S9), 3, 0, S9.lo, S9.hi), [{ mask: 7, fewest: 2 }]);
  // S18: both stagings (C, D, A, B and D, C, A, F) and the runner-up lineups seat nobody at a marked Cube.
  const table = avoidTableFor(S18);
  for (const lineup of [['C', 'D', 'A', 'B'], ['D', 'C', 'A', 'F'], ['C', 'D', 'A', 'F'], ['D', 'C', 'A', 'B']]) {
    const cubes = at(S18, lineup);
    const bounds = tableBounds(table, cubes, S18.lo, S18.hi);
    assert.equal(fewestAvoided(table, cubes, bounds.lo, bounds.hi), 0, lineup.join(', '));
  }
  assert.equal(fewestAvoided(table, at(S18, ['C', 'D', 'A', 'B']), [8, 8, 8, 6], [8, 8, 8, 6]), 0);
  const list = lineupDeficits(table, 4, 0, S18.lo, S18.hi);
  assert.equal(list.length, 15);
  assert.equal(Math.min(...list.map((x) => x.fewest)), 0);
});
