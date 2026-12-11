// Tests for the Cube drafts engine's seeded randomness (src/lib/drafts/random.ts): hash32 and seeded()
// pinned to values computed from the reference code in ENGINE.md section 20, the text behind draw
// numbers and pod seeds, and seeded order. Every random case is seeded and names its seed.
// Spec: docs/drafts/ENGINE.md section 20.
// Run: node --test tests/drafts/random.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as random from '../../src/lib/drafts/random.ts';
import { drawNumber, hash32, podSeed, seeded, seededOrder } from '../../src/lib/drafts/random.ts';
import type { DrawNumberFn, Hash32Fn, PodSeedFn, SeededFn, SeededOrderFn } from '../../src/lib/drafts/types.ts';

const MAX_SEED = 4_294_967_295;
const isUint32 = (value: number) => Number.isInteger(value) && value >= 0 && value <= MAX_SEED;

test('random: exports exactly the names of ENGINE.md section 3, with their signatures', () => {
  assert.deepEqual(Object.keys(random).sort(), ['drawNumber', 'hash32', 'podSeed', 'seeded', 'seededOrder']);
  const typed: { hash32: Hash32Fn; drawNumber: DrawNumberFn; seededOrder: SeededOrderFn; podSeed: PodSeedFn; seeded: SeededFn } = random;
  for (const fn of [typed.hash32, typed.drawNumber, typed.seededOrder, typed.podSeed, typed.seeded]) assert.equal(typeof fn, 'function');
});

test('hash32: FNV-1a over UTF-16 code units with the murmur3 final mix, as the section 20 code gives', () => {
  // Computed from the section 20 code copied out of the spec, not from random.ts.
  const pinned: [string, number][] = [
    ['', 2872998923],
    ['a', 444641715],
    ['A', 1294499476],
    ['Cube', 2878580689],
    ['Arcana', 4119393848],
    ['7|draw|a1', 230615620],
    ['0|pod|1', 202185461],
    ['4294967295|seat|Zed', 2227096730],
    ['café', 853051381],
    ['\u{1F3B2}', 3598423584],
    ['x'.repeat(1000), 1841099346],
  ];
  for (const [text, value] of pinned) assert.equal(hash32(text), value, JSON.stringify(text.slice(0, 24)));
});

test('hash32: always an unsigned 32-bit whole number, and the same text gives the same number', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = seeded(seed);
    let text = '';
    const length = r.int(0, 40);
    for (let i = 0; i < length; i += 1) text += String.fromCharCode(r.int(0, 0xffff));
    const h = hash32(text);
    assert.ok(isUint32(h), `seed ${seed}: ${h}`);
    assert.equal(hash32(text.slice()), h, `seed ${seed}`);
  }
});

test('drawNumber and podSeed hash fixed text, with the seed read as an unsigned 32-bit number', () => {
  const draws: [number, string, string, number][] = [
    [7, 'draw', 'a1', 230615620],
    [7, 'seat', 'a1', 3248771676],
    [7, 'cube', 'A', 3354400996],
    [0, 'draw', 'Ash', 3876148663],
    [MAX_SEED, 'draw', 'Ash', 2899244937],
    [1657622685, 'cube', 'C', 4153486213],
  ];
  for (const [seed, use, id, value] of draws) assert.equal(drawNumber(seed, use, id), value, `${seed} ${use} ${id}`);
  const pods: [number, number, number][] = [
    [7, 1, 2512583047],
    [7, 2, 3555306660],
    [2026, 1, 1419297285],
    [0, 12, 1884420385],
    [MAX_SEED, 3, 3146106145],
  ];
  for (const [seed, table, value] of pods) assert.equal(podSeed(seed, table), value, `${seed} table ${table}`);
  // Seeds outside 0 to 4294967295 wrap the way `>>> 0` does.
  assert.equal(drawNumber(-1, 'draw', 'Ash'), drawNumber(MAX_SEED, 'draw', 'Ash'));
  assert.equal(drawNumber(MAX_SEED + 1, 'draw', 'Ash'), drawNumber(0, 'draw', 'Ash'));
  assert.equal(podSeed(-1, 3), podSeed(MAX_SEED, 3));
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = seeded(seed);
    const flight = r.int(0, MAX_SEED);
    const use = r.pick(['draw', 'seat', 'cube', 'lot', 'round 1 bye', 'round 3 repair 2']);
    const id = `${r.pick(['Ash', 'Bay', 'Cove', 'p'])}${r.int(1, 120)}`;
    const table = r.int(1, 12);
    assert.equal(drawNumber(flight, use, id), hash32(`${flight}|${use}|${id}`), `seed ${seed}`);
    assert.equal(podSeed(flight, table), hash32(`${flight}|pod|${table}`), `seed ${seed}`);
    assert.ok(isUint32(drawNumber(flight, use, id)) && isUint32(podSeed(flight, table)), `seed ${seed}`);
  }
});

test('seededOrder: a new array sorted by draw number, then id, and the input stays as it was', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const r = seeded(seed);
    // Ids may repeat; the order still holds.
    const ids = Array.from({ length: r.int(0, 14) }, () => `p${r.int(1, 30)}`);
    const before = [...ids];
    const label = r.pick(['draw', 'seat', 'lot', 'round 2', 'round 2 repair 1']);
    const order = seededOrder(seed, label, ids);
    assert.notEqual(order, ids, `seed ${seed}: the same array came back`);
    assert.deepEqual(ids, before, `seed ${seed}: the input changed`);
    assert.deepEqual([...order].sort(), [...ids].sort(), `seed ${seed}: not the same ids`);
    for (let i = 1; i < order.length; i += 1) {
      const a = drawNumber(seed, label, order[i - 1]);
      const b = drawNumber(seed, label, order[i]);
      assert.ok(a < b || (a === b && order[i - 1] <= order[i]), `seed ${seed}: ${order[i - 1]} before ${order[i]}`);
    }
  }
  assert.deepEqual(seededOrder(5, 'lot', []), []);
});

test('seededOrder: ids with the same draw number go by id', () => {
  // Invented ids whose draw numbers collide, found by search for these seeds and labels.
  assert.equal(drawNumber(7, 'lot', 'jpqmlbu'), 3968231872);
  assert.equal(drawNumber(7, 'lot', 'pnoqlzg'), 3968231872);
  assert.deepEqual(seededOrder(7, 'lot', ['pnoqlzg', 'jpqmlbu']), ['jpqmlbu', 'pnoqlzg']);
  assert.deepEqual(seededOrder(7, 'lot', ['jpqmlbu', 'pnoqlzg']), ['jpqmlbu', 'pnoqlzg']);
  assert.equal(drawNumber(1, 'draw', 'ejqbgbo'), drawNumber(1, 'draw', 'jrtvspk'));
  const order = seededOrder(1, 'draw', ['jrtvspk', 'Ash', 'ejqbgbo', 'Bay', 'Cove']);
  assert.equal(order.indexOf('jrtvspk'), order.indexOf('ejqbgbo') + 1, order.join(' '));
});

test('seededOrder: adding an id never moves the others', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = seeded(seed);
    const ids = Array.from({ length: r.int(1, 12) }, (_, i) => `p${i + 1}`);
    const late = `late${r.int(1, 99)}`;
    const before = seededOrder(seed, 'draw', ids);
    const after = seededOrder(seed, 'draw', [...ids, late]).filter((id) => id !== late);
    assert.deepEqual(after, before, `seed ${seed}`);
  }
});

test('seeded: mulberry32 as the section 20 code gives, with the seed read as an unsigned 32-bit number', () => {
  // Computed from the section 20 code copied out of the spec, not from random.ts.
  const pinned: [number, number[]][] = [
    [0, [0.26642920868471265, 0.0003297457005828619, 0.2232720274478197, 0.1462021479383111, 0.46732782293111086]],
    [1, [0.6270739405881613, 0.002735721180215478, 0.5274470399599522, 0.9810509674716741, 0.9683778982143849]],
    [42, [0.6011037519201636, 0.44829055899754167, 0.8524657934904099, 0.6697340414393693, 0.17481389874592423]],
    [MAX_SEED, [0.8964226141106337, 0.189478256739676, 0.7156526781618595, 0.9440599093213677, 0.8452364315744489]],
  ];
  for (const [seed, values] of pinned) {
    const r = seeded(seed);
    assert.deepEqual(values.map(() => r.next()), values, `seed ${seed}`);
  }
  const r = seeded(2026);
  assert.deepEqual(Array.from({ length: 10 }, () => r.int(1, 6)), [3, 2, 4, 4, 1, 2, 5, 5, 2, 1]);
  assert.deepEqual(Array.from({ length: 6 }, () => r.pick(['Ash', 'Bay', 'Cove', 'Dell'])), ['Ash', 'Cove', 'Bay', 'Ash', 'Ash', 'Bay']);
  const wrapped = seeded(-1);
  const plain = seeded(MAX_SEED);
  for (let i = 0; i < 20; i += 1) assert.equal(wrapped.next(), plain.next(), `draw ${i}`);
});

test('seeded: next stays in [0, 1), int stays in its range, and pick returns a member', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const r = seeded(seed);
    const x = r.next();
    assert.ok(x >= 0 && x < 1, `seed ${seed}: next gave ${x}`);
    const lo = r.int(-20, 20);
    const hi = lo + r.int(0, 30);
    const value = r.int(lo, hi);
    assert.ok(Number.isInteger(value) && value >= lo && value <= hi, `seed ${seed}: int(${lo}, ${hi}) gave ${value}`);
    assert.equal(r.int(lo, lo), lo, `seed ${seed}`);
    const list = ['Ash', 'Bay', 'Cove', 'Dell'].slice(0, r.int(1, 4));
    assert.ok(list.includes(r.pick(list)), `seed ${seed}`);
  }
  // Every value of a small range turns up.
  const r = seeded(9);
  const seen = new Set<number>();
  for (let i = 0; i < 200; i += 1) seen.add(r.int(1, 6));
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5, 6]);
});
