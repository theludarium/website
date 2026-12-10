// Tests for the interactive parts of /cube-design-studio/ (src/lib/cube-design-tour.ts):
// the table-size math, the sample Archetype Map, and the sample packs. Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as tour from '../src/lib/cube-design-tour.ts';
import {
  CDS_COLORS,
  CDS_DELIVERABLES,
  CDS_SAMPLE_ARCHETYPES,
  CDS_SESSIONS,
  CUBE_SIZES,
  CUBE_SIZE_START,
  DRAFTERS,
  PACK_ORDER,
  PACK_SIZE,
  PAIR_START,
  SAMPLE_CUBE,
  SAMPLE_PACK,
  archetypeFor,
  dealPack,
  draftMath,
  mathLabel,
  packCounts,
  packSummary,
  readPack,
  seatAngle,
  shareLabel,
  type PackSlot,
} from '../src/lib/cube-design-tour.ts';

/** A small seeded generator, so a "random" pack is the same on every run. */
const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

test('the table math counts 3 packs of 15 for every drafter', () => {
  assert.equal(draftMath(8, 360).drafted, 360);
  assert.equal(draftMath(2, 720).drafted, 90);
  assert.equal(draftMath(12, 540).drafted, 540);
  assert.equal(mathLabel(8), '8 drafters × 3 packs × 15 cards');
});

test('each share of the Cube gets the right verdict', () => {
  const all = draftMath(8, 360);
  assert.deepEqual([all.percent, all.fill, all.short], [100, 1, false]);
  assert.match(all.line, /^Every card shows up every night/);
  assert.equal(shareLabel(all), '100% of the Cube, every night.');

  const short = draftMath(10, 360);
  assert.deepEqual([short.percent, short.fill, short.short], [125, 1, true]);
  assert.match(short.line, /drafts 450 cards a night, and the Cube only has 360/);
  assert.equal(shareLabel(short), 'This Cube is too small.');

  assert.match(draftMath(8, 450).line, /^Most of the Cube/);
  assert.match(draftMath(9, 540).line, /^Most of the Cube/, '75% is still most of the Cube');
  assert.match(draftMath(4, 450).line, /^About 40% of the Cube/, '40% is the lower edge of "about"');
  assert.match(draftMath(6, 720).line, /^Only 38% of the Cube/);
  assert.match(draftMath(2, 720).line, /^Only 13% of the Cube/);
});

test('every table and Cube size on the page gives a sane answer', () => {
  for (let drafters = DRAFTERS.min; drafters <= DRAFTERS.max; drafters++) {
    for (const size of CUBE_SIZES) {
      const m = draftMath(drafters, size);
      assert.equal(m.drafted, drafters * 45);
      assert.ok(m.fill > 0 && m.fill <= 1, `fill for ${drafters} at ${size}`);
      assert.equal(m.short, m.drafted > size);
      assert.ok(m.line.length > 20 && m.line.length < 140, `line for ${drafters} at ${size}`);
    }
  }
  assert.ok((CUBE_SIZES as readonly number[]).includes(CUBE_SIZE_START));
  assert.ok(DRAFTERS.start >= DRAFTERS.min && DRAFTERS.start <= DRAFTERS.max);
});

test('seats spread evenly around the table and empty seats tuck in at the top', () => {
  assert.deepEqual([0, 1, 2, 3].map((i) => seatAngle(i, 4)), [0, 90, 180, 270]);
  assert.equal(seatAngle(7, 8), 315);
  assert.equal(seatAngle(8, 8), 360);
  assert.equal(seatAngle(11, 2), 360);
});

test('the sample Archetype Map has one archetype for each of the ten color pairs', () => {
  assert.equal(CDS_SAMPLE_ARCHETYPES.length, 10);
  const keys = CDS_COLORS.map((c) => c.key);
  for (const a of keys) {
    assert.equal(archetypeFor(a, a), undefined, `${a} with itself is not a pair`);
    for (const b of keys) {
      if (a === b) continue;
      const found = archetypeFor(a, b);
      assert.ok(found, `${a}${b} has an archetype`);
      assert.equal(found, archetypeFor(b, a), `${a}${b} reads the same in either order`);
      assert.equal(found.pair, found.colors.join(''));
    }
  }
  assert.equal(new Set(CDS_SAMPLE_ARCHETYPES.map((a) => a.name)).size, 10, 'no archetype name repeats');
  assert.equal(archetypeFor(...PAIR_START)?.name, 'Fliers');
});

test('the sample Cube is 360 cards and the first pack is a balanced 15', () => {
  assert.equal(Object.values(SAMPLE_CUBE).reduce((a, b) => a + b, 0), 360);
  assert.equal(SAMPLE_PACK.length, PACK_SIZE);
  assert.equal(packSummary(SAMPLE_PACK), '2 White, 2 Blue, 3 Black, 2 Red, 2 Green, 2 Gold, 1 Colorless, 1 Land');
  assert.equal(readPack(SAMPLE_PACK), 'All five colors, and nothing lopsided. A drafter in any color has a pick here.');
});

test('a dealt pack is 15 real cards from the sample Cube, sorted by color', () => {
  const random = seeded(20261210);
  for (let n = 0; n < 500; n++) {
    const pack = dealPack(random);
    assert.equal(pack.length, PACK_SIZE);
    const order = pack.map((slot) => PACK_ORDER.indexOf(slot));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    const counts = packCounts(pack);
    for (const slot of PACK_ORDER) assert.ok(counts[slot] <= SAMPLE_CUBE[slot]);
    assert.ok(readPack(pack).length > 0);
  }
  assert.deepEqual(dealPack(seeded(7)), dealPack(seeded(7)), 'the same shuffle deals the same pack');
  assert.notDeepEqual(dealPack(seeded(7)), dealPack(seeded(8)));
  assert.equal(dealPack().length, PACK_SIZE, 'works with the real random too');
});

test('a pack is read for a deep color first, then missing colors, then balance', () => {
  const pack = (text: string) => text.split('') as PackSlot[];
  assert.equal(readPack(pack('WWUBRRRRRGGMMCL')), 'Red is 5 of the 15. Whoever is drafting red just got a signal.');
  assert.equal(readPack(pack('WWWWWWUUBBGGMCL')), 'White is 6 of the 15. Whoever is drafting white just got a signal.');
  assert.equal(readPack(pack('WWWUUUBBBRRRMCL')), 'No green in this pack. One pack is noise. Ten in a row is a pattern.');
  assert.equal(readPack(pack('WWWWUUUUBBBBMCL')), 'No red or green in this pack. One pack is noise. Ten in a row is a pattern.');
  assert.equal(readPack(pack('WWWWBBBBMMMCCLL')), 'No blue, red, or green in this pack. One pack is noise. Ten in a row is a pattern.');
  assert.equal(readPack(pack('WWUUBBRRGGMMCCL')), 'All five colors, and nothing lopsided. A drafter in any color has a pick here.');
  assert.equal(packSummary(pack('WWWWWWWWWWWWWWW')), '15 White');
});

test('the hero cards and the session tabs name the same things', () => {
  assert.deepEqual(CDS_SESSIONS.map((s) => s.number), [1, 2, 3]);
  const kept = CDS_SESSIONS.flatMap((s) => s.gets.map((name) => `${s.key}: ${name}`));
  assert.deepEqual(CDS_DELIVERABLES.map((d) => `${d.session}: ${d.name}`), kept);
});

test('none of the copy uses an em dash or an en dash', () => {
  const copy = JSON.stringify([CDS_SESSIONS, CDS_DELIVERABLES, CDS_SAMPLE_ARCHETYPES, tour.PACK_NAMES]);
  const lines = [];
  for (let drafters = DRAFTERS.min; drafters <= DRAFTERS.max; drafters++) {
    for (const size of CUBE_SIZES) lines.push(draftMath(drafters, size).line);
  }
  // Built from character codes so this file holds neither dash itself.
  assert.doesNotMatch(copy + lines.join(' '), new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
});
