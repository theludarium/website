// The QR encoder, checked five ways: bit for bit against matrices frozen from a reference encoder, by a reader
// that lives only in this file and turns a matrix back into its text, by the fixed patterns of the standard,
// by known Reed-Solomon, format and version values, and by the penalty scorer on small hand-made grids.
// Every link, slug, key and token here is invented.
// Spec: docs/drafts/PAGES.md section 9.2.
// Run: node --test tests/drafts/client/qr.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { html } from '../../../src/lib/drafts/client/html.ts';
import { QR_MAX_VERSION, qrCapacity, qrErrorBytes, qrFormatBits, qrMatrix, qrPenalty, qrSvg, qrVersionBits } from '../../../src/lib/drafts/client/qr.ts';

type Matrix = { size: number; dark: ArrayLike<number> };
type Golden = {
  reference: { name: string; sha256: string; level: string; mode: string };
  samples: { shape: string; bytes: number; text: string }[];
  matrices: { text: string; size: number; version: number; rows: string[] }[];
};

const golden: Golden = JSON.parse(readFileSync(new URL('./qr-golden.json', import.meta.url), 'utf8'));

// ---------------------------------------------------------------------------------------------------------
// The reader. It shares no code with the encoder: its own field arithmetic, its own tables, its own walk.
// ---------------------------------------------------------------------------------------------------------

/** Multiplies in GF(256) by shift and add, with the QR polynomial 0x11D. */
function gfMul(a: number, b: number): number {
  let out = 0;
  for (let bit = 0; bit < 8; bit += 1) {
    if ((b >> bit) & 1) out ^= a << bit;
  }
  for (let bit = 14; bit >= 8; bit -= 1) {
    if ((out >> bit) & 1) out ^= 0x11d << (bit - 8);
  }
  return out;
}
const gfPow = (base: number, power: number): number => {
  let out = 1;
  for (let i = 0; i < power; i += 1) out = gfMul(out, base);
  return out;
};

// Level M, by version: error correction bytes in each block, then the data sizes of the blocks in order.
const READER_BLOCKS: Record<number, { ec: number; data: number[] }> = {
  1: { ec: 10, data: [16] },
  2: { ec: 16, data: [28] },
  3: { ec: 26, data: [44] },
  4: { ec: 18, data: [32, 32] },
  5: { ec: 24, data: [43, 43] },
  6: { ec: 16, data: [27, 27, 27, 27] },
  7: { ec: 18, data: [31, 31, 31, 31] },
  8: { ec: 22, data: [38, 38, 39, 39] },
  9: { ec: 22, data: [36, 36, 36, 37, 37] },
  10: { ec: 26, data: [43, 43, 43, 43, 44] },
};
const READER_CENTERS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};
// Total codewords and spare bits of each version, from the standard's capacity table.
const READER_TOTALS: Record<number, { bytes: number; spare: number }> = {
  1: { bytes: 26, spare: 0 },
  2: { bytes: 44, spare: 7 },
  3: { bytes: 70, spare: 7 },
  4: { bytes: 100, spare: 7 },
  5: { bytes: 134, spare: 7 },
  6: { bytes: 172, spare: 7 },
  7: { bytes: 196, spare: 0 },
  8: { bytes: 242, spare: 0 },
  9: { bytes: 292, spare: 0 },
  10: { bytes: 346, spare: 0 },
};
// The 8 format words of level M, masks 0 to 7, as printed in the standard's format table.
const FORMAT_M = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
// The version words of versions 7 to 10, from the standard's version table.
const VERSION_WORDS: Record<number, number> = { 7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3 };

const at = (m: Matrix, x: number, y: number): number => (m.dark[y * m.size + x] ? 1 : 0);

/** Where the two copies of the format word sit, first bit first, as [x, y]. */
function formatPlaces(size: number): [number, number][][] {
  const first: [number, number][] = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]];
  const second: [number, number][] = [];
  for (let y = size - 1; y >= size - 7; y -= 1) second.push([8, y]);
  for (let x = size - 8; x <= size - 1; x += 1) second.push([x, 8]);
  return [first, second];
}

/** Reads both format copies, checks they agree and are real level M words, and returns the mask. */
function readMask(m: Matrix): number {
  const words = formatPlaces(m.size).map((places) => places.map(([x, y]) => at(m, x, y)).join(''));
  assert.equal(words[0], words[1], 'the two format copies agree');
  const mask = FORMAT_M.indexOf(words[0]);
  assert.notEqual(mask, -1, `the format word ${words[0]} is a level M word`);
  return mask;
}

/** True where a module is a fixed pattern, format or version bit, by the standard's layout. */
function isFunction(version: number, size: number, x: number, y: number): boolean {
  if (x <= 8 && y <= 8) return true; // top left finder, its border and the format bits
  if (x >= size - 8 && y <= 8) return true; // top right
  if (x <= 8 && y >= size - 8) return true; // bottom left, with the dark module
  if (x === 6 || y === 6) return true; // timing
  if (version >= 7 && ((x >= size - 11 && y <= 5) || (y >= size - 11 && x <= 5))) return true; // version bits
  const centers = READER_CENTERS[version];
  for (const cx of centers) {
    for (const cy of centers) {
      const corner = (cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6);
      if (!corner && Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 2) return true;
    }
  }
  return false;
}

// The mask rules as the standard writes them, with i for the row and j for the column.
const READER_MASKS: ((i: number, j: number) => boolean)[] = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.trunc(i / 2) + Math.trunc(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0,
];

type Read = { version: number; mask: number; text: string; bytes: Uint8Array; data: number[]; codewords: number[] };

/** Reads a matrix back to its text, and fails on any codeword or error correction byte out of place. */
function readQr(m: Matrix): Read {
  const version = (m.size - 17) / 4;
  assert.ok(Number.isInteger(version) && version >= 1 && version <= 10, `size ${m.size} is a version from 1 to 10`);
  assert.equal(m.dark.length, m.size * m.size);
  const mask = readMask(m);

  // Walk the column pairs from the right edge, first up, then down, and lift the mask on the way.
  const bits: number[] = [];
  let goingUp = true;
  for (let pair = m.size - 1; pair > 0; pair -= 2) {
    if (pair === 6) pair -= 1;
    for (let n = 0; n < m.size; n += 1) {
      const y = goingUp ? m.size - 1 - n : n;
      for (const x of [pair, pair - 1]) {
        if (isFunction(version, m.size, x, y)) continue;
        bits.push(at(m, x, y) ^ (READER_MASKS[mask](y, x) ? 1 : 0));
      }
    }
    goingUp = !goingUp;
  }
  const totals = READER_TOTALS[version];
  assert.equal(bits.length, totals.bytes * 8 + totals.spare, 'the data area is the size the standard gives');
  assert.ok(bits.slice(totals.bytes * 8).every((bit) => bit === 0), 'the spare bits are light before the mask');
  const codewords: number[] = [];
  for (let i = 0; i < totals.bytes; i += 1) codewords.push(parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));

  // Undo the deal: data bytes go round the blocks, the short blocks running out first, then the same for
  // the error correction bytes.
  const plan = READER_BLOCKS[version];
  assert.equal(plan.data.reduce((sum, n) => sum + n, 0) + plan.ec * plan.data.length, totals.bytes);
  const blocks: number[][] = plan.data.map(() => []);
  let next = 0;
  for (let i = 0; i < Math.max(...plan.data); i += 1) {
    plan.data.forEach((length, b) => {
      if (i < length) blocks[b].push(codewords[next++]);
    });
  }
  for (let i = 0; i < plan.ec; i += 1) {
    for (const block of blocks) block.push(codewords[next++]);
  }
  assert.equal(next, codewords.length);

  // Every block is a multiple of the generator: it is zero at a^0 to a^(ec - 1).
  blocks.forEach((block, b) => {
    for (let k = 0; k < plan.ec; k += 1) {
      const point = gfPow(2, k);
      let sum = 0;
      for (const byte of block) sum = gfMul(sum, point) ^ byte;
      assert.equal(sum, 0, `block ${b + 1} of version ${version}: syndrome ${k} is zero`);
    }
  });

  const data = blocks.flatMap((block, b) => block.slice(0, plan.data[b]));
  const stream = data.map((byte) => byte.toString(2).padStart(8, '0')).join('');
  assert.equal(stream.slice(0, 4), '0100', 'byte mode');
  const countBits = version <= 9 ? 8 : 16;
  const count = parseInt(stream.slice(4, 4 + countBits), 2);
  const start = 4 + countBits;
  const end = start + count * 8;
  assert.ok(end <= stream.length, 'the count fits the data');
  const bytes = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) bytes[i] = parseInt(stream.slice(start + i * 8, start + i * 8 + 8), 2);
  // After the text: an end mark of up to 4 zero bits, zeros to a whole byte, then the pad bytes EC and 11.
  const padFrom = Math.min(stream.length, Math.ceil((end + 4) / 8) * 8);
  assert.ok(!stream.slice(end, padFrom).includes('1'), 'the end mark and the fill are zeros');
  const pads = stream.slice(padFrom).match(/.{8}/g) ?? [];
  pads.forEach((pad, i) => assert.equal(pad, i % 2 === 0 ? '11101100' : '00010001', `pad byte ${i + 1}`));
  return { version, mask, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), bytes, data, codewords };
}

/** A golden matrix from its hex rows. */
function fromRows(size: number, rows: string[]): Matrix {
  assert.equal(rows.length, size);
  const dark = new Uint8Array(size * size);
  rows.forEach((row, y) => {
    assert.equal(row.length, Math.ceil(size / 4));
    for (let x = 0; x < size; x += 1) dark[y * size + x] = (parseInt(row[x >> 2], 16) >> (3 - (x & 3))) & 1;
  });
  return { size, dark };
}

/** A small seeded generator, so a failure can be run again. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const DOOR = '23456789BCDFGHJKMNPQRSTVWXYZ';
const URL_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
const pick = (random: () => number, alphabet: string, length: number): string =>
  Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');

/** Invented links of the three real shapes. */
function sampleLinks(random: () => number, origin: string): { join: string; host: string; screen: string } {
  const base = `${origin}/cube-commonwealth/drafts/`;
  const slug = pick(random, DOOR, 10);
  const key = pick(random, URL_SAFE, 22);
  return {
    join: `${base}#d=${slug}&k=${key}`,
    host: `${base}host/#d=${slug}&h=${pick(random, URL_SAFE, 43)}`,
    screen: `${base}screen/#d=${slug}&k=${key}&c=${pick(random, DOOR, 5)}`,
  };
}

// ---------------------------------------------------------------------------------------------------------
// 1. Golden matrices
// ---------------------------------------------------------------------------------------------------------

test('golden: the frozen file is whole and covers versions 1 to 10 and the real link shapes', () => {
  assert.equal(golden.reference.name, 'qrcode-generator 1.4.4');
  assert.match(golden.reference.sha256, /^[0-9a-f]{64}$/);
  assert.equal(golden.reference.level, 'M');
  assert.ok(golden.matrices.length >= 40, 'about 40 samples');
  assert.deepEqual(golden.matrices.map((m) => m.text), golden.samples.map((s) => s.text), 'the header lists the samples in order');
  for (const sample of golden.samples) assert.equal(sample.bytes, Buffer.byteLength(sample.text));
  assert.deepEqual([...new Set(golden.matrices.map((m) => m.version))].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  // The reference picked every one of the 8 masks somewhere, so each mask rule is held against the reference.
  assert.deepEqual([...new Set(golden.matrices.map((m) => readMask(fromRows(m.size, m.rows))))].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
  const shapes = golden.samples.map((s) => s.shape);
  for (const shape of ['join, production', 'host, production', 'screen, production']) assert.ok(shapes.includes(shape), shape);
  // Both ends of every version are in the set.
  const lengths = new Set(golden.samples.map((s) => s.bytes));
  for (let version = 1; version <= 10; version += 1) {
    assert.ok(lengths.has(qrCapacity(version)), `a sample fills version ${version}`);
    assert.ok(lengths.has(version === 1 ? 1 : qrCapacity(version - 1) + 1), `a sample just needs version ${version}`);
  }
});

test('golden: the production links have the lengths and versions the spec names', () => {
  const byShape = (shape: string) => golden.samples.find((s) => s.shape === shape);
  assert.equal(byShape('join, production')?.bytes, 87);
  assert.equal(byShape('host, production')?.bytes, 113);
  assert.equal(byShape('screen, production')?.bytes, 102);
  assert.equal(qrMatrix(byShape('join, production')!.text).version, 6);
  assert.equal(qrMatrix(byShape('host, production')!.text).version, 7);
  assert.equal(qrMatrix(byShape('screen, production')!.text).version, 6);
});

test('golden: every module matches the reference encoder with its mask forced', () => {
  for (const frozen of golden.matrices) {
    const reference = fromRows(frozen.size, frozen.rows);
    const mask = readMask(reference);
    const ours = qrMatrix(frozen.text, { mask });
    assert.equal(ours.version, frozen.version, `version for ${frozen.text}`);
    assert.equal(ours.size, frozen.size);
    assert.equal(ours.mask, mask);
    const wrong: string[] = [];
    for (let y = 0; y < frozen.size; y += 1) {
      for (let x = 0; x < frozen.size; x += 1) {
        if (at(ours, x, y) !== at(reference, x, y)) wrong.push(`${x},${y}`);
      }
    }
    assert.deepEqual(wrong, [], `modules that differ for ${frozen.text}`);
  }
});

test('golden: the reader returns the text of every reference matrix', () => {
  // This proves the reader against an encoder that is not ours.
  for (const frozen of golden.matrices) {
    const read = readQr(fromRows(frozen.size, frozen.rows));
    assert.equal(read.text, frozen.text);
    assert.equal(read.version, frozen.version);
  }
});

// ---------------------------------------------------------------------------------------------------------
// 2. Round trip
// ---------------------------------------------------------------------------------------------------------

test('round trip: 200 seeded payloads of 1 to 200 bytes come back whole', () => {
  const random = seeded(20261215);
  const alphabet = `${URL_SAFE}:/#=&.?%+~ `;
  for (let length = 1; length <= 200; length += 1) {
    const text = pick(random, alphabet, length);
    const matrix = qrMatrix(text);
    const read = readQr(matrix);
    assert.equal(read.text, text, `payload of ${length} bytes`);
    assert.equal(read.mask, matrix.mask);
    assert.equal(read.version, matrix.version);
    assert.ok(length <= qrCapacity(read.version) && (read.version === 1 || length > qrCapacity(read.version - 1)), 'the smallest version that fits');
  }
});

test('round trip: text past ASCII goes in as UTF-8 and comes back whole', () => {
  const random = seeded(77);
  for (const length of [1, 14, 15, 106, 107, 180, 181, 213]) {
    // Two-byte letters, so about `length` bytes in all. Compare the bytes as well as the text.
    const text = Array.from({ length: Math.floor(length / 2) }, () => String.fromCharCode(0x80 + Math.floor(random() * 0x780))).join('');
    const read = readQr(qrMatrix(text));
    assert.deepEqual(Array.from(read.bytes), Array.from(new TextEncoder().encode(text)));
    assert.equal(read.text, text);
  }
  const ascii = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)).join('');
  assert.equal(readQr(qrMatrix(ascii)).text, ascii);
  assert.equal(readQr(qrMatrix('')).text, '');
});

test('round trip: join, host and screen links of the real shape, under every mask', () => {
  const random = seeded(4321);
  const origins = ['https://theludarium.com', 'http://localhost:8789', 'https://0a1b2c3d.theludarium.pages.dev', 'https://cube-drafts-pages-review-01.theludarium.pages.dev'];
  for (const origin of origins) {
    for (let n = 0; n < 5; n += 1) {
      const links = sampleLinks(random, origin);
      for (const link of [links.join, links.host, links.screen]) {
        assert.equal(readQr(qrMatrix(link)).text, link);
        for (let mask = 0; mask < 8; mask += 1) {
          const matrix = qrMatrix(link, { mask });
          assert.equal(matrix.mask, mask);
          const read = readQr(matrix);
          assert.equal(read.mask, mask);
          assert.equal(read.text, link);
        }
      }
    }
  }
  const prod = sampleLinks(random, origins[0]);
  assert.equal(prod.join.length, 87);
  assert.equal(prod.host.length, 113);
  assert.equal(prod.screen.length, 102);
});

test('round trip: every mask at both ends of every version', () => {
  const random = seeded(99);
  for (let version = 1; version <= QR_MAX_VERSION; version += 1) {
    for (const length of [version === 1 ? 1 : qrCapacity(version - 1) + 1, qrCapacity(version)]) {
      const text = pick(random, URL_SAFE, length);
      for (let mask = 0; mask < 8; mask += 1) {
        const matrix = qrMatrix(text, { mask });
        assert.equal(matrix.version, version);
        assert.equal(matrix.size, version * 4 + 17);
        assert.equal(readQr(matrix).text, text);
      }
    }
  }
});

test('the masks change the data area only, each by its own rule', () => {
  const text = 'https://theludarium.com/cube-commonwealth/drafts/#d=K7M2QX9BTW&k=Zr3vQ8sLm1TcA5xWb0NdEg';
  const base = qrMatrix(text, { mask: 0 });
  const version = base.version;
  for (let mask = 1; mask < 8; mask += 1) {
    const other = qrMatrix(text, { mask });
    for (let y = 0; y < base.size; y += 1) {
      for (let x = 0; x < base.size; x += 1) {
        if (isFunction(version, base.size, x, y)) continue;
        const flipped = READER_MASKS[0](y, x) !== READER_MASKS[mask](y, x);
        assert.equal(at(base, x, y) !== at(other, x, y), flipped, `mask ${mask} at ${x},${y}`);
      }
    }
  }
});

// ---------------------------------------------------------------------------------------------------------
// 3. Structure
// ---------------------------------------------------------------------------------------------------------

const FINDER = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
const ALIGN = ['11111', '10001', '10101', '10001', '11111'];

test('structure: finders, borders, timing, the dark module and alignment patterns', () => {
  const random = seeded(5);
  for (let version = 1; version <= QR_MAX_VERSION; version += 1) {
    for (let mask = 0; mask < 8; mask += 1) {
      const m = qrMatrix(pick(random, URL_SAFE, qrCapacity(version)), { mask });
      const size = m.size;
      const label = `version ${version}, mask ${mask}`;
      for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
        for (let y = 0; y < 7; y += 1) {
          let row = '';
          for (let x = 0; x < 7; x += 1) row += at(m, ox + x, oy + y);
          assert.equal(row, FINDER[y], `${label}: finder at ${ox},${oy}`);
        }
      }
      // The light border on the inner sides of each finder.
      for (let i = 0; i < 8; i += 1) {
        for (const [x, y] of [[7, i], [i, 7], [size - 8, i], [size - 1 - i, 7], [7, size - 1 - i], [i, size - 8]]) {
          assert.equal(at(m, x, y), 0, `${label}: border at ${x},${y}`);
        }
      }
      for (let i = 8; i <= size - 9; i += 1) {
        assert.equal(at(m, i, 6), i % 2 === 0 ? 1 : 0, `${label}: timing row at ${i}`);
        assert.equal(at(m, 6, i), i % 2 === 0 ? 1 : 0, `${label}: timing column at ${i}`);
      }
      assert.equal(at(m, 8, size - 8), 1, `${label}: the dark module`);
      const centers = READER_CENTERS[version];
      let drawn = 0;
      for (const cx of centers) {
        for (const cy of centers) {
          if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
          drawn += 1;
          for (let dy = -2; dy <= 2; dy += 1) {
            let row = '';
            for (let dx = -2; dx <= 2; dx += 1) row += at(m, cx + dx, cy + dy);
            assert.equal(row, ALIGN[dy + 2], `${label}: alignment at ${cx},${cy}`);
          }
        }
      }
      assert.equal(drawn, version === 1 ? 0 : version < 7 ? 1 : 6, `${label}: alignment count`);
      if (version >= 2) assert.equal(centers[centers.length - 1], size - 7);
    }
  }
});

test('structure: both format copies say level M and the mask in use', () => {
  for (let mask = 0; mask < 8; mask += 1) {
    assert.equal(qrFormatBits(mask).toString(2).padStart(15, '0'), FORMAT_M[mask], `format word for mask ${mask}`);
    // Level M is 00, then the mask, under the fixed pattern 101010000010010.
    assert.equal((qrFormatBits(mask) ^ 0x5412) >> 10, mask);
    for (const version of [1, 6, 7, 10]) {
      const m = qrMatrix('x'.repeat(qrCapacity(version)), { mask });
      for (const places of formatPlaces(m.size)) {
        assert.equal(places.map(([x, y]) => at(m, x, y)).join(''), FORMAT_M[mask], `version ${version}, mask ${mask}`);
      }
    }
  }
});

test('structure: a format word has distance 7 from every other, so it is a real BCH word', () => {
  // All 32 words of the code come from the same generator; the 8 of level M must sit at least 7 bits apart.
  for (let a = 0; a < 8; a += 1) {
    for (let b = a + 1; b < 8; b += 1) {
      let diff = qrFormatBits(a) ^ qrFormatBits(b);
      let count = 0;
      for (; diff; diff &= diff - 1) count += 1;
      assert.ok(count >= 7, `masks ${a} and ${b} differ in ${count} bits`);
    }
  }
});

test('structure: version bits from version 7, in both places, and data there below it', () => {
  for (let version = 7; version <= 10; version += 1) {
    assert.equal(qrVersionBits(version), VERSION_WORDS[version], `version word ${version}`);
    for (const mask of [0, 3, 7]) {
      const m = qrMatrix('x'.repeat(qrCapacity(version)), { mask });
      // Bit 0 sits at the top left of each block; the 6 by 3 block fills 3 at a time.
      let topRight = 0;
      let bottomLeft = 0;
      for (let i = 0; i < 18; i += 1) {
        const long = Math.trunc(i / 3);
        const short = m.size - 11 + (i % 3);
        topRight |= at(m, short, long) << i;
        bottomLeft |= at(m, long, short) << i;
      }
      assert.equal(topRight, VERSION_WORDS[version], `version ${version}: the top right copy`);
      assert.equal(bottomLeft, VERSION_WORDS[version], `version ${version}: the bottom left copy`);
    }
  }
  // Below version 7 that area carries data: the two rows of mask 1 flip there and nowhere else in it.
  const [plainSix, rowsSix] = [0, 1].map((mask) => qrMatrix('x'.repeat(qrCapacity(6)), { mask }));
  for (let y = 0; y < 6; y += 1) {
    for (let x = plainSix.size - 11; x < plainSix.size - 8; x += 1) {
      const flipped = READER_MASKS[0](y, x) !== READER_MASKS[1](y, x);
      assert.equal(at(plainSix, x, y) !== at(rowsSix, x, y), flipped, `version 6 at ${x},${y} is data`);
    }
  }
});

test('structure: the capacity table for versions 1 to 10 at level M', () => {
  const expected = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
  expected.forEach((bytes, i) => {
    const version = i + 1;
    assert.equal(qrCapacity(version), bytes);
    assert.equal(qrMatrix('a'.repeat(bytes)).version, version, `${bytes} bytes fit version ${version}`);
    if (version < 10) assert.equal(qrMatrix('a'.repeat(bytes + 1)).version, version + 1, `${bytes + 1} bytes need version ${version + 1}`);
    // The data bytes of the block table, less the mode and the count.
    const data = READER_BLOCKS[version].data.reduce((sum, n) => sum + n, 0);
    assert.equal(bytes, Math.floor((data * 8 - 4 - (version <= 9 ? 8 : 16)) / 8));
  });
  assert.throws(() => qrCapacity(0), RangeError);
  assert.throws(() => qrCapacity(11), RangeError);
});

// ---------------------------------------------------------------------------------------------------------
// Reed-Solomon
// ---------------------------------------------------------------------------------------------------------

test('Reed-Solomon: the worked example of the QR standard (01234567, version 1-M)', () => {
  const data = [0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11];
  assert.deepEqual(Array.from(qrErrorBytes(data, 10)), [0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55]);
});

test('Reed-Solomon: a second well known block (HELLO WORLD, version 1-M)', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(Array.from(qrErrorBytes(data, 10)), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('Reed-Solomon: the generator polynomials of the standard', () => {
  // The remainder of x^n is the generator without its leading term. The standard lists them as powers of a.
  const listed: Record<number, number[]> = {
    7: [87, 229, 146, 149, 238, 102, 21],
    10: [251, 67, 46, 61, 118, 70, 64, 94, 32, 45],
    13: [74, 152, 176, 100, 86, 100, 106, 104, 130, 218, 206, 140, 78],
    16: [120, 104, 107, 109, 102, 161, 76, 3, 91, 191, 147, 169, 182, 194, 225, 120],
    18: [215, 234, 158, 94, 184, 97, 118, 170, 79, 187, 152, 148, 252, 179, 5, 98, 96, 153],
  };
  for (const [count, powers] of Object.entries(listed)) {
    assert.deepEqual(Array.from(qrErrorBytes([1], Number(count))), powers.map((power) => gfPow(2, power)), `generator of degree ${count}`);
  }
});

test('Reed-Solomon: any block with its error bytes is zero at every root, for each size level M uses', () => {
  const random = seeded(8);
  for (const { ec, data } of Object.values(READER_BLOCKS)) {
    for (const length of new Set(data)) {
      const block = Array.from({ length }, () => Math.floor(random() * 256));
      const whole = [...block, ...qrErrorBytes(block, ec)];
      for (let k = 0; k < ec; k += 1) {
        let sum = 0;
        for (const byte of whole) sum = gfMul(sum, gfPow(2, k)) ^ byte;
        assert.equal(sum, 0);
      }
      // One wrong byte breaks it, so the check has teeth.
      whole[Math.floor(random() * whole.length)] ^= 1 + Math.floor(random() * 255);
      let broken = false;
      for (let k = 0; k < ec; k += 1) {
        let sum = 0;
        for (const byte of whole) sum = gfMul(sum, gfPow(2, k)) ^ byte;
        if (sum !== 0) broken = true;
      }
      assert.ok(broken);
    }
  }
});

test('the reader has teeth: one flipped data module fails it', () => {
  const m = qrMatrix('https://theludarium.com/cube-commonwealth/drafts/#d=K7M2QX9BTW&k=Zr3vQ8sLm1TcA5xWb0NdEg');
  const random = seeded(31);
  for (let n = 0; n < 20; n += 1) {
    let x = 0;
    let y = 0;
    do {
      x = Math.floor(random() * m.size);
      y = Math.floor(random() * m.size);
    } while (isFunction(m.version, m.size, x, y));
    const dark = m.dark.slice();
    dark[y * m.size + x] ^= 1;
    assert.throws(() => readQr({ size: m.size, dark }), assert.AssertionError, `a flip at ${x},${y}`);
  }
});

test('the data bytes of a known text: mode, count, text, end mark and pad bytes', () => {
  // "Cube" in version 1-M: 0100, 00000100, the 4 bytes, 0000, then pad bytes to 16.
  const read = readQr(qrMatrix('Cube'));
  assert.deepEqual(read.data, [0x40, 0x44, 0x37, 0x56, 0x26, 0x50, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11]);
  // A full version has no room for a whole end mark and no pad bytes.
  const full = readQr(qrMatrix('n'.repeat(14)));
  assert.equal(full.data[15], 0xe0);
  // Version 10 uses a 16 bit count.
  const ten = readQr(qrMatrix('n'.repeat(213)));
  assert.deepEqual(ten.data.slice(0, 3), [0x40, 0x0d, 0x56]);
});

// ---------------------------------------------------------------------------------------------------------
// 4. Mask choice
// ---------------------------------------------------------------------------------------------------------

const grid = (rows: string[]): { size: number; dark: Uint8Array } => ({ size: rows.length, dark: Uint8Array.from(rows.join(''), (c) => Number(c)) });
const score = (rows: string[]): number => {
  const g = grid(rows);
  return qrPenalty(g.size, g.dark);
};
const checker = (size: number): string[] => Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => ((x + y) % 2 === 0 ? '1' : '0')).join(''));
const turned = (rows: string[]): string[] => rows.map((_, x) => rows.map((row) => row[x]).join(''));

test('penalty: known scores on small hand-made grids', () => {
  // A checkerboard has no runs, no blocks, no finder look and an even balance.
  assert.equal(score(checker(6)), 0);
  assert.equal(score(checker(11)), 0);
  // All one color, 6 by 6: 12 lines of 6 (4 each), 25 blocks (3 each), and 50 points off balance (100).
  assert.equal(score(Array(6).fill('000000')), 48 + 75 + 100);
  assert.equal(score(Array(6).fill('111111')), 48 + 75 + 100);
  // Blocks only: four 2 by 2 squares, no line of 5, even balance.
  assert.equal(score(['1100', '1100', '0011', '0011']), 12);
  // One run of 5 (3 points) on a checkerboard, which also tips the balance to 20 of 36 (10 points).
  const run5 = checker(6);
  run5[0] = '111110';
  assert.equal(score(run5), 13);
  assert.equal(score(turned(run5)), 13);
  // A run of 6 is 4 points; balance is 21 of 36, still one step.
  const run6 = checker(6);
  run6[0] = '111111';
  assert.equal(score(run6), 14);
  // The finder look, 1 0 1 1 1 0 1 with 4 light after or before, is 40 points in a row or a column.
  const after = checker(11);
  after[0] = '10111010000';
  assert.equal(score(after), 40);
  assert.equal(score(turned(after)), 40);
  const before = checker(11);
  before[0] = '00001011101';
  assert.equal(score(before), 40);
  assert.equal(score(turned(before)), 40);
  // Light on both sides counts twice: 15 modules hold both forms.
  const both = checker(15);
  both[1] = '000010111010000';
  assert.equal(score(both), 80);
});

test('penalty: the balance steps every 5 percent', () => {
  // 10 by 10 stripes two wide have blocks and no long runs across, so compare two grids that differ in balance only
  // by their whole score: all light less one dark corner changes runs and blocks by a known amount.
  const light = Array(10).fill('0000000000');
  // 20 lines of 10 (8 each), 81 blocks, 50 points off balance.
  assert.equal(score(light), 160 + 243 + 100);
  const corner = light.slice();
  corner[0] = '1000000000';
  // Two lines drop to runs of 9, one block is lost, and 1 percent dark is 9 steps off.
  assert.equal(score(corner), 160 - 2 + 243 - 3 + 90);
});

test('mask choice: the mask picked has the lowest penalty of the 8, the first on a tie', () => {
  const random = seeded(2027);
  const texts = golden.samples.map((s) => s.text);
  for (let n = 0; n < 40; n += 1) texts.push(pick(random, URL_SAFE, 1 + Math.floor(random() * 213)));
  const picked = new Set<number>();
  for (const text of texts) {
    const chosen = qrMatrix(text);
    const scores = Array.from({ length: 8 }, (_, mask) => {
      const forced = qrMatrix(text, { mask });
      return qrPenalty(forced.size, forced.dark);
    });
    assert.equal(chosen.mask, scores.indexOf(Math.min(...scores)), `scores ${scores.join(', ')}`);
    assert.deepEqual(Array.from(chosen.dark), Array.from(qrMatrix(text, { mask: chosen.mask }).dark));
    picked.add(chosen.mask);
  }
  assert.ok(picked.size >= 4, 'the choice moves with the data');
});

test('the encoder is pure: the same text gives the same matrix', () => {
  const text = 'https://theludarium.com/cube-commonwealth/drafts/#d=K7M2QX9BTW&k=Zr3vQ8sLm1TcA5xWb0NdEg';
  const a = qrMatrix(text);
  const b = qrMatrix(text);
  assert.deepEqual(a, b);
  assert.notEqual(a.dark, b.dark);
  assert.ok(Array.from(a.dark).every((v) => v === 0 || v === 1));
});

// ---------------------------------------------------------------------------------------------------------
// 5. Limits
// ---------------------------------------------------------------------------------------------------------

test('limits: 213 bytes encodes and 214 throws a clear RangeError', () => {
  const most = qrMatrix('a'.repeat(213));
  assert.equal(most.version, 10);
  assert.equal(most.size, 57);
  assert.throws(() => qrMatrix('a'.repeat(214)), (error: unknown) => error instanceof RangeError && /214 bytes/.test(error.message) && /213/.test(error.message));
  assert.throws(() => qrMatrix('a'.repeat(5000)), RangeError);
  assert.throws(() => qrSvg('a'.repeat(214), { label: 'QR code' }), RangeError);
  // The limit counts bytes, not letters.
  assert.equal(qrMatrix('é'.repeat(106)).version, 10);
  assert.throws(() => qrMatrix('é'.repeat(107)), RangeError);
});

test('limits: a forced mask must be 0 to 7', () => {
  for (const mask of [-1, 8, 1.5, Number.NaN]) assert.throws(() => qrMatrix('Cube', { mask }), RangeError);
});

// ---------------------------------------------------------------------------------------------------------
// The SVG
// ---------------------------------------------------------------------------------------------------------

/** Paints the path back onto a grid, so the picture is checked against the matrix. */
function paint(d: string, box: number): Uint8Array {
  const out = new Uint8Array(box * box);
  const parts = d.match(/M\d+ \d+h\d+v1h-\d+z/g) ?? [];
  assert.equal(parts.join(''), d, 'the path is only rows of modules');
  for (const part of parts) {
    const [x, y, w, back] = (part.match(/\d+/g) ?? []).filter((_, i) => i !== 3).map(Number);
    assert.equal(w, back);
    for (let i = 0; i < w; i += 1) {
      assert.equal(out[y * box + x + i], 0, 'no module is drawn twice');
      out[y * box + x + i] = 1;
    }
  }
  return out;
}

test('svg: one path in module units with a 4 module quiet zone', () => {
  const text = 'https://theludarium.com/cube-commonwealth/drafts/#d=K7M2QX9BTW&k=Zr3vQ8sLm1TcA5xWb0NdEg';
  const svg = qrSvg(text, { label: 'QR code to join Thursday Cube night' }).html;
  const m = qrMatrix(text);
  assert.equal(m.size, 41);
  assert.match(svg, /^<svg [^>]*>(<path [^>]*\/>)<\/svg>$/);
  assert.equal(svg.match(/<path/g)?.length, 1);
  assert.ok(svg.includes('viewBox="0 0 49 49"'));
  assert.ok(svg.includes('shape-rendering="crispEdges"'));
  assert.ok(svg.includes('role="img"'));
  assert.ok(svg.includes('aria-label="QR code to join Thursday Cube night"'));
  assert.ok(svg.includes('fill="#2B1E16"'), 'Walnut modules');
  assert.ok(!/style=|<script|href=|<image|<rect/.test(svg), 'no inline style, no script, no logo, no ground of its own');
  const d = svg.match(/ d="([^"]*)"/)?.[1] ?? '';
  const painted = paint(d, 49);
  for (let y = 0; y < 49; y += 1) {
    for (let x = 0; x < 49; x += 1) {
      const inside = x >= 4 && y >= 4 && x < 45 && y < 45;
      assert.equal(painted[y * 49 + x], inside ? at(m, x - 4, y - 4) : 0, `module ${x},${y}`);
    }
  }
});

test('svg: the quiet zone can be set, and the label is escaped', () => {
  const none = qrSvg('Cube', { label: 'QR code', quiet: 0 }).html;
  assert.ok(none.includes('viewBox="0 0 21 21"'));
  const m = qrMatrix('Cube');
  assert.deepEqual(Array.from(paint(none.match(/ d="([^"]*)"/)?.[1] ?? '', 21)), Array.from(m.dark));
  assert.ok(qrSvg('Cube', { label: 'QR code', quiet: 6 }).html.includes('viewBox="0 0 33 33"'));
  for (const quiet of [-1, 2.5, 17]) assert.throws(() => qrSvg('Cube', { label: 'QR code', quiet }), RangeError);
  const odd = qrSvg('Cube', { label: 'Join "Rook & Lantern" <night> it\'s on' }).html;
  assert.ok(odd.includes('aria-label="Join &quot;Rook &amp; Lantern&quot; &lt;night&gt; it&#39;s on"'));
  assert.equal(odd.match(/</g)?.length, 3, 'only the svg, the path and the closing tag');
  // The text never reaches the markup, only its modules.
  assert.ok(!qrSvg('"><script>', { label: 'QR code' }).html.includes('script'));
});

test('svg: the answer is a real Safe, so a view can use it as it is', () => {
  const svg = qrSvg('Cube', { label: 'QR code' });
  const card = html`<figure>${svg}</figure>`.html;
  assert.equal(card, `<figure>${svg.html}</figure>`, 'the template does not escape it again');
  assert.ok(card.startsWith('<figure><svg class="qr" '));
  assert.equal(String(svg), svg.html);
  // A plain object with the same shape is still text to the template.
  assert.ok(!html`${{ html: svg.html }}`.html.includes('<svg'));
});
