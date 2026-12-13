// Tests for the Cube Night Profit Calculator math (src/lib/cube-night-calculator.ts) and
// the Cube as a Service price list it reads (src/lib/cube-as-a-service.ts). Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CUBE_CALC_DEFAULTS,
  CUBE_CALC_LIMITS,
  CUBE_CARDS_LINE,
  CUBE_FORMATS,
  CUBE_KIT_FREE_LINE,
  CUBE_MODULES,
  CUBE_PILOT,
  CUBE_PRODUCTS,
  cubeNotice,
  cubePaidProducts,
  cubePilotPrice,
  cubePriceLabel,
  cubeProduct,
  usd,
} from '../src/lib/cube-as-a-service.ts';
import * as cubeData from '../src/lib/cube-as-a-service.ts';
import {
  aboutDollars,
  addressQuery,
  clampInputs,
  clampToLimit,
  cubeNightNumbers,
  dollars,
  hasCalculatorNumbers,
  inputLabel,
  inputsFromQuery,
  nightSummary,
  spokenSummary,
  payback,
  paybackWeeksLabel,
  queryFromInputs,
  seatAngle,
  tableSummary,
  WEEKS_PER_MONTH,
  WORKSHEET_WEEK_LINE,
  worksheetRows,
  worksheetSalesRows,
} from '../src/lib/cube-night-calculator.ts';

const defaults = { ...CUBE_CALC_DEFAULTS };

test('the starting values match the plan: $160 a night, about $690 a month', () => {
  const n = cubeNightNumbers(defaults);
  assert.equal(n.playersPerNight, 16);
  assert.equal(n.entryPerNight, 160);
  assert.equal(n.entryPerWeek, 160);
  assert.equal(Math.round(n.entryPerMonth), 693);
  assert.equal(aboutDollars(n.entryPerMonth), '$690');
});

test('with no prizes, what the store keeps equals the entry fees', () => {
  const n = cubeNightNumbers(defaults);
  assert.equal(n.prizesPerNight, 0);
  assert.equal(n.keptPerNight, n.entryPerNight);
  assert.equal(n.keptPerMonth, n.entryPerMonth);
});

// Our prices are drafts and live only in the data file, so these tests use made-up ones:
// changing a price there should never fail a test.
test('payback at the starting values reads in weeks, then in months', () => {
  const { keptPerWeek } = cubeNightNumbers(defaults);
  assert.deepEqual(
    [100, 320, 800, 1600, 3200].map((price) => payback(price, keptPerWeek).label),
    ['About 1 week', 'About 2 weeks', 'About 5 weeks', 'About 2 months', 'About 5 months'],
  );
});

test('every paid product gets a payback at the starting values', () => {
  const { keptPerWeek } = cubeNightNumbers(defaults);
  for (const product of cubePaidProducts()) {
    const { weeks, label } = payback(product.price, keptPerWeek);
    assert.ok(weeks !== null && weeks >= 1, product.id);
    assert.match(label, /^(About \d+ (week|weeks|months)|More than 2 years)$/, product.id);
  }
});

test('payback counts whole weeks, rounded up', () => {
  assert.equal(payback(149, 160).weeks, 1);
  assert.equal(payback(160, 160).weeks, 1);
  assert.equal(payback(161, 160).weeks, 2);
  assert.equal(payback(300, 160).weeks, 2);
  assert.equal(payback(3500, 160).weeks, 22);
});

test('prizes lower what the store keeps and slow the payback', () => {
  const n = cubeNightNumbers({ ...defaults, prizePayoutPercent: 25 });
  assert.equal(n.entryPerNight, 160);
  assert.equal(n.prizesPerNight, 40);
  assert.equal(n.keptPerNight, 120);
  assert.equal(payback(149, n.keptPerWeek).label, 'About 2 weeks');
  assert.equal(payback(300, n.keptPerWeek).label, 'About 3 weeks');
});

test('paying every dollar back as prizes never pays anything back', () => {
  const n = cubeNightNumbers({ ...defaults, prizePayoutPercent: 100 });
  assert.equal(n.keptPerWeek, 0);
  assert.deepEqual(payback(149, n.keptPerWeek), { weeks: null, label: 'Not from entry fees' });
});

test('a free night never pays anything back either', () => {
  const n = cubeNightNumbers({ ...defaults, entryFee: 0 });
  assert.equal(payback(300, n.keptPerWeek).weeks, null);
});

test('a second night a week halves the payback', () => {
  const one = cubeNightNumbers(defaults);
  const two = cubeNightNumbers({ ...defaults, nightsPerWeek: 2 });
  assert.equal(two.keptPerWeek, one.keptPerWeek * 2);
  assert.equal(payback(3500, one.keptPerWeek).weeks, 22);
  assert.equal(payback(3500, two.keptPerWeek).weeks, 11);
});

test('add-on spend is counted as sales on its own line, never toward payback', () => {
  const plain = cubeNightNumbers(defaults);
  const withSnacks = cubeNightNumbers({ ...defaults, addOnSpend: 5 });
  assert.equal(withSnacks.keptPerWeek, plain.keptPerWeek);
  assert.equal(withSnacks.entryPerMonth, plain.entryPerMonth);
  assert.equal(Math.round(withSnacks.addOnSalesPerMonth), Math.round(16 * 5 * WEEKS_PER_MONTH));
  assert.equal(plain.addOnSalesPerMonth, 0);
});

test('long paybacks read in months, and very long ones say so plainly', () => {
  assert.equal(payback(1500, 160).label, 'About 2 months');
  assert.equal(payback(3500, 40).label, 'About 20 months');
  assert.equal(payback(3500, 20).label, 'More than 2 years');
  assert.equal(payback(0, 160).label, 'Free');
});

test('typed values are kept inside their limits and snapped to the step', () => {
  const fee = CUBE_CALC_LIMITS.entryFee;
  assert.equal(clampToLimit('12', fee, 10), 12);
  assert.equal(clampToLimit('abc', fee, 10), 10);
  assert.equal(clampToLimit('', fee, 10), 10);
  assert.equal(clampToLimit(-5, fee, 10), fee.min);
  assert.equal(clampToLimit(9999, fee, 10), fee.max);
  assert.equal(clampToLimit(22, CUBE_CALC_LIMITS.prizePayoutPercent, 0), 20);
  assert.equal(clampToLimit(2.6, CUBE_CALC_LIMITS.podsPerNight, 2), 3);
});

test('clampInputs fills in anything missing from the starting values', () => {
  const clean = clampInputs({ entryFee: '15', podsPerNight: 'x' }, CUBE_CALC_LIMITS, defaults);
  assert.deepEqual(clean, { ...defaults, entryFee: 15 });
});

test('every starting value sits inside its own limit', () => {
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    const limit = CUBE_CALC_LIMITS[key];
    assert.ok(defaults[key] >= limit.min && defaults[key] <= limit.max, key);
    assert.equal(clampToLimit(defaults[key], limit, -1), defaults[key], key);
  }
});

test('money is shown in whole dollars with commas', () => {
  assert.equal(dollars(693.33), '$693');
  assert.equal(dollars(1500), '$1,500');
  assert.equal(usd(3500), '$3,500');
  assert.equal(aboutDollars(693.33), '$690');
});

test('the ladder has six products in order, from a free course up', () => {
  assert.deepEqual(
    CUBE_PRODUCTS.map((p) => [p.step, p.name]),
    [
      [1, 'Free Course'],
      [2, 'DIY Kit'],
      [3, 'Strategy Session'],
      [4, 'Half-Day Strategy Lab'],
      [5, 'Full-Day Program'],
      [6, 'Multi-Day Program'],
    ],
  );
  assert.equal(cubeProduct('course').price, 0);
  assert.equal(cubePriceLabel(cubeProduct('course')), 'Free');
  for (const product of cubePaidProducts()) assert.equal(cubePriceLabel(product), usd(product.price), product.id);
});

test('a launch price is a real discount, and the line about the free Kit never promises it early', () => {
  for (const { id, price, launchPrice } of CUBE_PRODUCTS) {
    if (launchPrice !== undefined) assert.ok(launchPrice > 0 && launchPrice < price, id);
  }
  assert.equal(CUBE_KIT_FREE_LINE.includes('when it is ready'), Boolean(cubeProduct('kit').comingSoon));
});

test('prices step up with each tier, and the Kit sits below the Strategy Session', () => {
  const prices = CUBE_PRODUCTS.map((p) => p.price);
  assert.deepEqual([...prices].sort((a, b) => a - b), prices);
  assert.ok(cubeProduct('kit').price < cubeProduct('strategy-session').price);
});

test('the pilot offer is a share of the Multi-Day Program, in whole dollars', () => {
  assert.equal(CUBE_PILOT.product, 'multi-day');
  assert.ok(CUBE_PILOT.priceShare > 0 && CUBE_PILOT.priceShare < 1);
  assert.equal(cubePilotPrice(), Math.round(cubeProduct('multi-day').price * CUBE_PILOT.priceShare));
});

test('there are six modules, and every in-person format covers real ones', () => {
  assert.deepEqual(CUBE_MODULES.map((m) => m.number), [1, 2, 3, 4, 5, 6]);
  assert.equal(new Set(CUBE_MODULES.map((m) => m.lesson)).size, 6);
  for (const format of CUBE_FORMATS) {
    assert.ok(cubeProduct(format.id).tier === 'In person', format.id);
    for (const number of format.modules) assert.ok(number >= 1 && number <= 6, `${format.id} module ${number}`);
    assert.ok(format.leavesWith.length > 0, format.id);
  }
  assert.deepEqual(CUBE_FORMATS.find((f) => f.id === 'half-day')?.modules, [1, 2, 4]);
});

test('the copy follows the house rules: no em dashes, and cards are never in the price', () => {
  // Every exported value in the data file, so a dash pasted into the course description, the
  // visit plan or the Kit's weeks fails here instead of shipping.
  const everything = JSON.stringify(cubeData);
  assert.ok(everything.includes(CUBE_CARDS_LINE) && everything.includes('"CUBE_MODULES"'), 'the check reads the whole file');
  assert.ok(!/[–—]/.test(everything), 'no en or em dashes');
  assert.match(CUBE_CARDS_LINE, /^Cards are not included in any price\./);
});

test('kept after prizes is whole dollars, so cents never pile up in later lines', () => {
  // $176 a night with 15% paid back keeps $149.60, counted as $150.
  const cents = cubeNightNumbers({ ...defaults, entryFee: 11, prizePayoutPercent: 15 });
  assert.equal(cents.entryPerNight, 176);
  assert.equal(cents.keptPerNight, 150);
  assert.equal(cents.prizesPerNight, 26);
  assert.equal(payback(300, cents.keptPerWeek).weeks, 2);
  // Half a dollar rounds up: $170 with 15% paid back keeps $144.50, counted as $145.
  const half = cubeNightNumbers({ ...defaults, podsPerNight: 2, playersPerPod: 5, entryFee: 17, prizePayoutPercent: 15 });
  assert.equal(half.keptPerNight, 145);
  assert.equal(half.prizesPerNight, 25);
});

test('every line of the printable sheet follows its own rule from the lines printed above it', () => {
  const money = (text: string) => Number(text.replace(/[$,]/g, ''));
  const weeksLabel = (weeks: number) => `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
  let checked = 0;
  for (const nightsPerWeek of [1, 3, 7])
    for (const podsPerNight of [1, 2, 3, 6])
      for (const playersPerPod of [4, 5, 7, 8, 12])
        for (const entryFee of [0, 1, 5, 7, 11, 13, 15, 17, 50])
          for (let prizePayoutPercent = 0; prizePayoutPercent <= 100; prizePayoutPercent += 5) {
            const inputs = { nightsPerWeek, podsPerNight, playersPerPod, entryFee, prizePayoutPercent, addOnSpend: 3 };
            const at = JSON.stringify(inputs);
            const line = Object.fromEntries(
              [...worksheetRows(inputs), ...worksheetSalesRows(inputs)].map((row) => [row.letter, row.value]),
            );
            const [A, B, C, D, E] = [Number(line.A), Number(line.B), Number(line.C), money(line.D), Number.parseInt(line.E, 10)];
            const [F, G, H, I, J, K] = [Number(line.F), money(line.G), money(line.H), money(line.I), money(line.J), money(line.K)];
            const [L, M] = [money(line.L), money(line.M)];
            assert.equal(F, B * C, `F ${at}`);
            assert.equal(G, F * D, `G ${at}`);
            assert.equal(H, Math.round((G * A * 52) / 12), `H ${at}`);
            assert.equal(I, Math.round((G * (100 - E)) / 100), `I ${at}`);
            assert.equal(J, I * A, `J ${at}`);
            assert.equal(K, Math.round((J * 52) / 12), `K ${at}`);
            assert.equal(M, Math.round((F * L * A * 52) / 12), `M ${at}`);
            // "Price ÷ line J, rounded up to a whole week"
            const n = cubeNightNumbers(inputs);
            for (const product of cubePaidProducts()) {
              const byHand = J > 0 ? weeksLabel(Math.ceil(product.price / J)) : 'Not from entry fees';
              assert.equal(paybackWeeksLabel(product.price, n.keptPerWeek), byHand, `${product.id} ${at}`);
            }
            // The calculator's three monthly lines add up as shown.
            assert.equal(money(dollars(n.entryPerMonth)) - money(dollars(n.prizesPerMonth)), money(dollars(n.keptPerMonth)), `month ${at}`);
            checked += 1;
          }
  assert.equal(checked, 3 * 4 * 5 * 9 * 21);
});

test('only the six numbers count as calculator numbers in an address, and other tags survive a change', () => {
  assert.equal(hasCalculatorNumbers(''), false);
  assert.equal(hasCalculatorNumbers('?utm_source=kit&utm_medium=email&utm_content=email-1'), false);
  assert.equal(hasCalculatorNumbers('?fbclid=abc&gclid=xyz'), false);
  assert.equal(hasCalculatorNumbers('?pods=3'), true);
  assert.equal(hasCalculatorNumbers('?utm_source=kit&fee=12'), true);

  const tags = '?utm_source=kit&utm_medium=email';
  assert.equal(addressQuery(tags, defaults, defaults), tags);
  assert.equal(addressQuery(tags, { ...defaults, podsPerNight: 3 }, defaults), `${tags}&pods=3`);
  assert.equal(addressQuery('?pods=3&utm_source=kit', defaults, defaults), '?utm_source=kit');
  assert.equal(addressQuery('?pods=3', { ...defaults, podsPerNight: 4 }, defaults), '?pods=4');
  assert.equal(addressQuery('', defaults, defaults), '');
  assert.equal(addressQuery('', { ...defaults, entryFee: 12 }, defaults), queryFromInputs({ ...defaults, entryFee: 12 }, defaults));
});

test('numbers round-trip through the page address, and defaults leave it clean', () => {
  assert.equal(queryFromInputs(defaults, defaults), '');
  const mine = { ...defaults, podsPerNight: 3, entryFee: 12, prizePayoutPercent: 25 };
  const query = queryFromInputs(mine, defaults);
  assert.equal(query, '?pods=3&fee=12&prizes=25');
  assert.deepEqual(inputsFromQuery(query, CUBE_CALC_LIMITS, defaults), mine);
  const all = { nightsPerWeek: 2, podsPerNight: 1, playersPerPod: 6, entryFee: 5, prizePayoutPercent: 50, addOnSpend: 4 };
  assert.deepEqual(inputsFromQuery(queryFromInputs(all, defaults), CUBE_CALC_LIMITS, defaults), all);
});

test('a strange page address cannot break the calculator', () => {
  assert.deepEqual(inputsFromQuery('', CUBE_CALC_LIMITS, defaults), defaults);
  assert.deepEqual(inputsFromQuery('?pods=banana&fee=&players=NaN', CUBE_CALC_LIMITS, defaults), defaults);
  const wild = inputsFromQuery('?pods=999&fee=-4&players=1&nights=0&prizes=250&addon=1e9', CUBE_CALC_LIMITS, defaults);
  assert.deepEqual(wild, {
    nightsPerWeek: CUBE_CALC_LIMITS.nightsPerWeek.min,
    podsPerNight: CUBE_CALC_LIMITS.podsPerNight.max,
    playersPerPod: CUBE_CALC_LIMITS.playersPerPod.min,
    entryFee: CUBE_CALC_LIMITS.entryFee.min,
    prizePayoutPercent: CUBE_CALC_LIMITS.prizePayoutPercent.max,
    addOnSpend: CUBE_CALC_LIMITS.addOnSpend.max,
  });
  assert.deepEqual(inputsFromQuery('?utm_source=kit&name=Sam', CUBE_CALC_LIMITS, defaults), defaults);
});

test('seats sit evenly around the table, and empty ones tuck in at the top', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((i) => seatAngle(i, 8)), [0, 45, 90, 135, 180, 225, 270, 315]);
  assert.equal(seatAngle(8, 8), 360);
  assert.equal(seatAngle(11, 4), 360);
  assert.equal(seatAngle(3, 4), 270);
});

test('the table summary reads naturally for one pod or several', () => {
  assert.equal(tableSummary(defaults), '2 pods of 8, 16 players a night');
  assert.equal(tableSummary({ podsPerNight: 1, playersPerPod: 6 }), '1 pod of 6, 6 players a night');
});

test('each input reads in plain words beside its slider', () => {
  assert.equal(inputLabel('nightsPerWeek', 1), '1 night');
  assert.equal(inputLabel('nightsPerWeek', 3), '3 nights');
  assert.equal(inputLabel('podsPerNight', 1), '1 pod');
  assert.equal(inputLabel('podsPerNight', 2), '2 pods');
  assert.equal(inputLabel('playersPerPod', 8), '8 players');
  assert.equal(inputLabel('entryFee', 0), 'Free');
  assert.equal(inputLabel('entryFee', 10), '$10');
  assert.equal(inputLabel('prizePayoutPercent', 25), '25%');
  assert.equal(inputLabel('addOnSpend', 5), '$5');
});

test('the printable worksheet runs the same math, line by line', () => {
  const rows = worksheetRows(defaults);
  assert.deepEqual(
    rows.map((row) => `${row.letter} ${row.value}`),
    ['A 1', 'B 2', 'C 8', 'D $10', 'E 0%', 'F 16', 'G $160', 'H $693', 'I $160', 'J $160', 'K $693'],
  );
  // Every line says how to work it out by hand, and the letters it names exist above it.
  for (const [index, row] of rows.entries()) {
    assert.ok(row.how.length > 0);
    const earlier = rows.slice(0, index).map((r) => r.letter);
    for (const letter of row.how.match(/\b[A-M]\b/g) ?? []) assert.ok(earlier.includes(letter), `${row.letter} names ${letter} before it exists`);
  }
  // The only line that rounds before the next one uses it says so, and the payback line is the weekly one.
  assert.match(rows.find((row) => row.label === 'Kept after prizes, a night')?.how ?? '', /nearest dollar/);
  assert.equal(rows.find((row) => row.letter === WORKSHEET_WEEK_LINE)?.label, 'Kept in a week');
  const busy = worksheetRows({ ...defaults, nightsPerWeek: 2, podsPerNight: 3, entryFee: 12, prizePayoutPercent: 25 });
  assert.deepEqual(
    busy.map((row) => row.value),
    ['2', '3', '8', '$12', '25%', '24', '$288', '$2,496', '$216', '$432', '$1,872'],
  );
});

test('the worksheet keeps snack and singles sales on their own lines', () => {
  assert.deepEqual(
    worksheetSalesRows({ ...defaults, addOnSpend: 5 }).map((row) => `${row.letter} ${row.value}`),
    ['L $5', 'M $347'],
  );
  assert.deepEqual(worksheetSalesRows(defaults).map((row) => row.value), ['$0', '$0']);
});

test('the worksheet shows payback in whole weeks, the way a store would work it out by hand', () => {
  const kept = cubeNightNumbers(defaults).keptPerWeek;
  assert.deepEqual(
    [100, 320, 800, 1600, 3200].map((price) => paybackWeeksLabel(price, kept)),
    ['1 week', '2 weeks', '5 weeks', '10 weeks', '20 weeks'],
  );
  assert.equal(paybackWeeksLabel(300, 0), 'Not from entry fees');
});

test('the notice names the page and never claims a tie to Wizards of the Coast', () => {
  for (const what of ['service', 'course', 'calculator'] as const) {
    const notice = cubeNotice(what);
    assert.match(notice, /independent, unofficial/);
    assert.match(notice, /not produced by, endorsed by, supported by, or affiliated with Wizards of the Coast/);
    assert.doesNotMatch(notice, /[\u2013\u2014]/);
  }
  assert.match(cubeNotice('course'), /^Cube Night for Game Stores is/);
});

test('screen readers hear the result as one sentence', () => {
  assert.equal(
    spokenSummary(defaults),
    '16 players at $10: $160 a night in entry fees, about $690 a month. No prizes paid back.',
  );
  assert.equal(
    spokenSummary({ ...defaults, nightsPerWeek: 2, podsPerNight: 1, playersPerPod: 6, entryFee: 0, prizePayoutPercent: 25 }),
    '6 players with free entry, 2 nights a week: $0 a night in entry fees, about $0 a month. After prizes you keep about $0 a month.',
  );
  assert.equal(
    spokenSummary({ ...defaults, prizePayoutPercent: 50 }),
    '16 players at $10: $160 a night in entry fees, about $690 a month. After prizes you keep about $350 a month.',
  );
});

test('the night reads as one plain line wherever a result names its numbers', () => {
  assert.equal(nightSummary(defaults), '2 pods of 8 at $10, one night a week, no prizes paid back');
  assert.equal(
    nightSummary({ ...defaults, nightsPerWeek: 2, podsPerNight: 1, playersPerPod: 6, entryFee: 0, prizePayoutPercent: 25 }),
    '1 pod of 6 with free entry, 2 nights a week, 25% paid back as prizes',
  );
});
