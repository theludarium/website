// Tests for the Cube drafts engine's table plan (src/lib/drafts/plan.ts): the default table count
// against the ENGINE.md section 4 rule as written, the plan table and the 12-Cube cases under it,
// planned sizes step by step, and size bounds.
// Spec: docs/drafts/ENGINE.md section 4.
// Run: node --test tests/drafts/plan.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as plan from '../../src/lib/drafts/plan.ts';
import { defaultPodCount, planSizes, POD_AIM, POD_MAX, POD_MIN, sizeBounds } from '../../src/lib/drafts/plan.ts';
import type { DefaultPodCountFn, PlanSizesFn, SizeBoundsFn } from '../../src/lib/drafts/types.ts';

/** The section 4 count as written: scan the counts from ceil(n / 10) to floor(n / 6) in whole numbers. */
function countByRule(n: number): number {
  if (n <= 11) return 1;
  let best = Math.ceil(n / 10);
  for (let t = best + 1; t <= Math.floor(n / 6); t += 1) {
    if (Math.abs(n - 8 * t) * best < Math.abs(n - 8 * best) * t) best = t;
  }
  return best;
}

/** The section 4 sizes as written, counting how many times the odd-table step ran. */
function sizesByRule(n: number, k: number): { sizes: number[]; steps: number } {
  if (k === 1) return { sizes: [n], steps: 0 };
  const sizes = Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0));
  let steps = 0;
  for (let step = 0; step < k; step += 1) {
    const odd = sizes.flatMap((size, i) => (size % 2 === 1 ? [i] : []));
    if (odd.length < 2) break;
    const [a, b] = odd;
    if (sizes[a] + 1 > 10 || sizes[b] - 1 < 6) break;
    sizes[a] += 1;
    sizes[b] -= 1;
    steps += 1;
  }
  return { sizes: sizes.sort((x, y) => y - x), steps };
}

const tables = (count: number, size: number): number[] => Array.from({ length: count }, () => size);

test('plan: exports exactly the names of ENGINE.md section 3, with their signatures', () => {
  assert.deepEqual(Object.keys(plan).sort(), ['POD_AIM', 'POD_MAX', 'POD_MIN', 'defaultPodCount', 'planSizes', 'sizeBounds']);
  const typed: { defaultPodCount: DefaultPodCountFn; planSizes: PlanSizesFn; sizeBounds: SizeBoundsFn } = plan;
  for (const fn of [typed.defaultPodCount, typed.planSizes, typed.sizeBounds]) assert.equal(typeof fn, 'function');
  assert.deepEqual([POD_MIN, POD_MAX, POD_AIM], [6, 10, 8]);
});

test('defaultPodCount: one table up to 11 players, then the rule of section 4 for 12 to 120', () => {
  for (let n = 2; n <= 11; n += 1) assert.equal(defaultPodCount(n), 1, `${n} players`);
  for (let n = 12; n <= 120; n += 1) {
    const k = defaultPodCount(n);
    assert.equal(k, countByRule(n), `${n} players`);
    // Every table can stay from 6 to 10.
    assert.ok(Math.ceil(n / 10) <= k && k <= Math.floor(n / 6), `${n} players: ${k} tables`);
    // No count is closer to 8 a table, and no smaller count is as close (fewer tables on a tie).
    for (let t = Math.ceil(n / 10); t <= Math.floor(n / 6); t += 1) {
      const better = Math.abs(n - 8 * t) * k < Math.abs(n - 8 * k) * t;
      const level = Math.abs(n - 8 * t) * k === Math.abs(n - 8 * k) * t;
      assert.ok(!better && !(level && t < k), `${n} players: ${t} tables beat ${k}`);
    }
  }
});

test('defaultPodCount: the same as the section 4 scan far past 120 players, and 1 for anything else', () => {
  for (let n = 121; n <= 5000; n += 1) assert.equal(defaultPodCount(n), countByRule(n), `${n} players`);
  for (const n of [0, 1, -8, 2.5, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(defaultPodCount(n), 1, String(n));
});

test('the plan table of ENGINE.md section 4: default count and sizes, largest first', () => {
  for (let n = 2; n <= 11; n += 1) assert.deepEqual(planSizes(n, defaultPodCount(n)), [n], `${n} players`);
  const rows: [number, number[]][] = [
    [12, [6, 6]],
    [13, [7, 6]],
    [14, [8, 6]],
    [15, [8, 7]],
    [16, [8, 8]],
    [17, [9, 8]],
    [18, [10, 8]],
    [19, [10, 9]],
    [20, [8, 6, 6]],
    [21, [8, 7, 6]],
    [22, [8, 8, 6]],
    [23, [8, 8, 7]],
    [24, [8, 8, 8]],
    [25, [9, 8, 8]],
    [26, [10, 8, 8]],
    [27, [10, 9, 8]],
    [28, [8, 8, 6, 6]],
    [29, [8, 8, 7, 6]],
    [30, [8, 8, 8, 6]],
    [31, [8, 8, 8, 7]],
    [32, [8, 8, 8, 8]],
    [33, [9, 8, 8, 8]],
    [34, [10, 8, 8, 8]],
    [35, [10, 9, 8, 8]],
    [36, [8, 8, 8, 6, 6]],
    [37, [8, 8, 8, 7, 6]],
    [38, [8, 8, 8, 8, 6]],
    [39, [8, 8, 8, 8, 7]],
    [40, tables(5, 8)],
    [48, tables(6, 8)],
    [60, [...tables(6, 8), 6, 6]],
    [64, tables(8, 8)],
  ];
  for (const [n, sizes] of rows) assert.deepEqual(planSizes(n, defaultPodCount(n)), sizes, `${n} players`);
});

test('the plan table with 12 Cubes on offer: 80, 96, 100, 101 and 120 players', () => {
  const rows: [number, number, number[]][] = [
    [80, 10, tables(10, 8)],
    [96, 12, tables(12, 8)],
    [100, 13, [10, 10, ...tables(10, 8)]],
    [101, 13, [10, 10, 9, ...tables(9, 8)]],
    [120, 15, tables(12, 10)],
  ];
  for (const [n, wanted, sizes] of rows) {
    assert.equal(defaultPodCount(n), wanted, `${n} players`);
    assert.deepEqual(planSizes(n, Math.min(wanted, 12)), sizes, `${n} players`);
  }
});

test('planSizes: the section 4 rule step by step for every table count, and the odd-table step runs at most k times', () => {
  for (let n = 2; n <= 130; n += 1) {
    for (let k = 1; k <= n; k += 1) {
      const sizes = planSizes(n, k);
      const byRule = sizesByRule(n, k);
      assert.deepEqual(sizes, byRule.sizes, `${n} players at ${k} tables`);
      // Each step makes two odd tables even, so the bound of k steps is never reached.
      assert.ok(byRule.steps <= Math.floor(k / 2) && byRule.steps <= k, `${n} at ${k}: ${byRule.steps} steps`);
      assert.equal(sizes.length, k, `${n} at ${k}`);
      assert.equal(sizes.reduce((sum, size) => sum + size, 0), n, `${n} at ${k}`);
      assert.ok(sizes.every((size, i) => i === 0 || sizes[i - 1] >= size), `${n} at ${k}: not largest first`);
      if (k === 1) continue;
      const { lo, hi } = sizeBounds(n, k);
      assert.ok(sizes.every((size) => size >= lo && size <= hi), `${n} at ${k}: ${sizes.join('/')} outside ${lo} to ${hi}`);
      // Odd tables left over all share one size that cannot move inside 6 to 10.
      const odd = sizes.filter((size) => size % 2 === 1);
      if (odd.length >= 2) {
        assert.equal(new Set(odd).size, 1, `${n} at ${k}: ${sizes.join('/')}`);
        assert.ok(odd[0] + 1 > POD_MAX || odd[0] - 1 < POD_MIN, `${n} at ${k}: two odd tables could have moved`);
      }
    }
  }
});

test('planSizes: one table holds everyone, and a count that is not 1 to n tables gives no plan', () => {
  for (const n of [2, 5, 8, 11, 12, 15, 40, 120]) assert.deepEqual(planSizes(n, 1), [n], `${n} players`);
  for (const [n, k] of [[8, 0], [8, -1], [8, 2.5], [8, 9], [8, Number.NaN], [8, Number.POSITIVE_INFINITY], [7.5, 1]]) {
    assert.deepEqual(planSizes(n, k), [], `${n} players at ${k} tables`);
  }
});

test('sizeBounds: one table is exactly the players; several allow 6 to 10, wider when the average needs it', () => {
  assert.deepEqual(sizeBounds(3, 1), { lo: 3, hi: 3 });
  assert.deepEqual(sizeBounds(14, 1), { lo: 14, hi: 14 });
  assert.deepEqual(sizeBounds(16, 2), { lo: 6, hi: 10 });
  assert.deepEqual(sizeBounds(120, 12), { lo: 6, hi: 10 });
  assert.deepEqual(sizeBounds(8, 2), { lo: 4, hi: 10 });
  assert.deepEqual(sizeBounds(30, 2), { lo: 6, hi: 15 });
  assert.deepEqual(sizeBounds(5, 2), { lo: 2, hi: 10 });
  for (let n = 2; n <= 120; n += 1) {
    for (let k = 2; 2 * k <= n; k += 1) {
      assert.deepEqual(sizeBounds(n, k), { lo: Math.min(6, Math.floor(n / k)), hi: Math.max(10, Math.ceil(n / k)) }, `${n} at ${k}`);
    }
  }
});
