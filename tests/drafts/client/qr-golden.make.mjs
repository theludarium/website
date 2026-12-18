// Makes tests/drafts/client/qr-golden.json: sample links encoded once with a reference encoder and frozen.
// Run by hand, never by a test:
//   node tests/drafts/client/qr-golden.make.mjs <path to qrcode.js>
// The reference is qrcode-generator 1.4.4 (MIT), the copy Game Night Madness carries at
// vendor/game-night-madness/src/shared/qrcode.js in the parent checkout. It is only read.
// Every slug, key, token and host name below is invented. None opens anything.
// Spec: docs/drafts/PAGES.md section 9.2.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

const referencePath = process.argv[2];
if (!referencePath) {
  console.error('Usage: node tests/drafts/client/qr-golden.make.mjs <path to qrcode.js>');
  process.exit(1);
}
const source = readFileSync(referencePath, 'utf8');
const sandbox = { module: { exports: {} } };
sandbox.exports = sandbox.module.exports;
vm.runInNewContext(source, sandbox, { filename: 'qrcode.js' });
const qrcode = sandbox.module.exports;

// A small seeded generator, so a rerun makes the same samples.
let seed = 0x1d0c5eed;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (alphabet, length) => Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');

const DOOR = '23456789BCDFGHJKMNPQRSTVWXYZ';
const URL_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const slug = () => pick(DOOR, 10);
const key = () => pick(URL_SAFE, 22);
const token = (length = 43) => pick(URL_SAFE, length);
const code = () => pick(DOOR, 5);

const BASE = '/cube-commonwealth/drafts/';
const join = (origin) => `${origin}${BASE}#d=${slug()}&k=${key()}`;
const host = (origin, length) => `${origin}${BASE}host/#d=${slug()}&h=${token(length)}`;
const screen = (origin) => `${origin}${BASE}screen/#d=${slug()}&k=${key()}&c=${code()}`;
const plain = (origin) => `${origin}${BASE}#d=${slug()}`;

const PROD = 'https://theludarium.com';
const LOCAL = 'http://localhost:8789';
const HASHED = 'https://0a1b2c3d.theludarium.pages.dev';
const BRANCH = 'https://cube-drafts-pages-review-01.theludarium.pages.dev';

const samples = [];
const add = (shape, text) => samples.push({ shape, text });

// The real link shapes on the hosts the pages run on.
add('join, production', join(PROD));
add('join, production', join(PROD));
add('host, production', host(PROD));
add('host, production, longest token', host(PROD, 48));
add('host, production, shortest token', host(PROD, 40));
add('screen, production', screen(PROD));
add('draft link with no key, production', plain(PROD));
add('home page, production', `${PROD}${BASE}`);
add('short address', 'theludarium.com/drafts');
add('short address with its scheme', `${PROD}/drafts`);
add('join, local', join(LOCAL));
add('host, local', host(LOCAL));
add('screen, local', screen(LOCAL));
add('join, preview by hash', join(HASHED));
add('host, preview by hash', host(HASHED));
add('screen, preview by hash', screen(HASHED));
add('join, preview by branch', join(BRANCH));
add('host, preview by branch', host(BRANCH, 48));
add('screen, preview by branch', screen(BRANCH));

// Both ends of every version, 1 to 10: the fewest bytes that need it and the most it holds. A join link on an
// invented host, padded to the exact length where one fits, and a bare address where it does not.
const CAPACITY = [0, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
const sized = (length) => {
  const joinTail = `${BASE}#d=${slug()}&k=${key()}`;
  const head = 'https://';
  const end = '.test';
  let room = length - head.length - end.length - joinTail.length;
  if (room >= 1) {
    // Host labels hold at most 63 symbols, so a long name is cut into labels.
    let name = '';
    while (room > 0) {
      const part = Math.min(room, 40);
      const label = room - part === 1 ? part - 1 : part; // never leave a lone dot at the end
      name += (name ? '.' : '') + pick(LOWER, name ? label - 1 : label);
      room -= label;
    }
    return { shape: `join on an invented host, ${length} bytes`, text: `${head}${name}${end}${joinTail}` };
  }
  const tail = '.test/drafts';
  if (length > tail.length) return { shape: `bare address, ${length} bytes`, text: `${pick(LOWER, length - tail.length)}${tail}` };
  return { shape: `bare text, ${length} bytes`, text: pick(DOOR, length) };
};
for (let version = 1; version <= 10; version += 1) {
  samples.push(sized(CAPACITY[version - 1] + 1));
  samples.push(sized(CAPACITY[version]));
}
// A few in between.
for (const length of [20, 35, 97, 140, 166, 199]) samples.push(sized(length));

const rows = (text) => {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  const out = [];
  for (let y = 0; y < size; y += 1) {
    let bits = '';
    for (let x = 0; x < size; x += 1) bits += qr.isDark(y, x) ? '1' : '0';
    bits = bits.padEnd(Math.ceil(size / 4) * 4, '0');
    let hex = '';
    for (let i = 0; i < bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    out.push(hex);
  }
  return { size, version: (size - 17) / 4, rows: out };
};

// The reference picks its own mask, and the test forces ours to match it. So the set must hold all 8 masks, or
// one mask rule would be checked against nothing but our own reader. Add join links until every mask is in.
const FORMAT_M = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
const maskOf = (text) => {
  const hex = rows(text).rows[8];
  let word = '';
  for (const x of [0, 1, 2, 3, 4, 5, 7]) word += (parseInt(hex[x >> 2], 16) >> (3 - (x & 3))) & 1;
  const mask = FORMAT_M.findIndex((format) => format.startsWith(word));
  if (mask < 0) throw new Error(`The reference wrote a format word that is not level M: ${word}`);
  return mask;
};
const seen = new Set(samples.map((sample) => maskOf(sample.text)));
for (let tries = 0; seen.size < 8; tries += 1) {
  if (tries === 2000) throw new Error('No sample found for some mask.');
  const text = join(PROD);
  const mask = maskOf(text);
  if (seen.has(mask)) continue;
  seen.add(mask);
  add(`join, production, to bring in mask ${mask}`, text);
}


const golden = {
  note:
    'Frozen QR matrices from the reference encoder. Made by qr-golden.make.mjs, run by hand. Do not edit. ' +
    'Each row is hex, first module in the highest bit, padded with zero bits to a whole hex digit. ' +
    'Every slug, key, token and host name is invented.',
  reference: { name: 'qrcode-generator 1.4.4', file: 'qrcode.js', sha256: createHash('sha256').update(source).digest('hex'), level: 'M', mode: 'Byte' },
  samples: samples.map((sample) => ({ shape: sample.shape, bytes: Buffer.byteLength(sample.text), text: sample.text })),
  matrices: samples.map((sample) => ({ text: sample.text, ...rows(sample.text) })),
};

const lines = ['{', `  "note": ${JSON.stringify(golden.note)},`, `  "reference": ${JSON.stringify(golden.reference)},`, '  "samples": ['];
lines.push(golden.samples.map((sample) => `    ${JSON.stringify(sample)}`).join(',\n'));
lines.push('  ],', '  "matrices": [');
lines.push(golden.matrices.map((matrix) => `    ${JSON.stringify(matrix)}`).join(',\n'));
lines.push('  ]', '}', '');
const outPath = new URL('./qr-golden.json', import.meta.url);
writeFileSync(outPath, lines.join('\n'));

const versions = [...new Set(golden.matrices.map((matrix) => matrix.version))].sort((a, b) => a - b);
console.log(`Wrote ${golden.matrices.length} matrices, versions ${versions.join(', ')}, to ${outPath.pathname}`);
