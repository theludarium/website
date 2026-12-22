// Our own small QR encoder for the join, host and screen links. Byte mode only, error correction level M,
// versions 1 to 10 (up to 213 bytes), all 8 masks scored by the standard penalty rules. Pure: no DOM, no state.
// Its test compares it bit for bit with a reference encoder and reads every matrix back.
// Spec: docs/drafts/PAGES.md sections 9 and 15.
import { html } from './html.ts';
import type { Safe } from './html.ts';

export type QrMatrix = { size: number; version: number; mask: number; dark: Uint8Array };

/** The largest version this encoder makes. */
export const QR_MAX_VERSION = 10;

// Level M tables, indexed by version. Slot 0 is unused.
const EC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
// [blocks in group 1, data bytes in each, blocks in group 2, data bytes in each]
const BLOCKS = [
  [0, 0, 0, 0],
  [1, 16, 0, 0],
  [1, 28, 0, 0],
  [1, 44, 0, 0],
  [2, 32, 0, 0],
  [2, 43, 0, 0],
  [4, 27, 0, 0],
  [4, 31, 0, 0],
  [2, 38, 2, 39],
  [3, 36, 2, 37],
  [4, 43, 1, 44],
];
const ALIGNMENT = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const dataCodewords = (version: number): number => {
  const [n1, d1, n2, d2] = BLOCKS[version];
  return n1 * d1 + n2 * d2;
};

/** How many bytes of text fit in a version at level M: the data bytes less the mode and count header. */
export function qrCapacity(version: number): number {
  if (!Number.isInteger(version) || version < 1 || version > QR_MAX_VERSION) throw new RangeError(`QR version ${version} is not one of 1 to ${QR_MAX_VERSION}.`);
  return dataCodewords(version) - (version < 10 ? 2 : 3);
}

// The field GF(256) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1.
const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i += 1) {
  EXP[i] = x;
  EXP[i + 255] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
const mul = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

/** The Reed-Solomon error correction bytes for one block of data. */
export function qrErrorBytes(data: ArrayLike<number>, count: number): Uint8Array {
  // The generator is the product of (x - a^i) for i from 0 to count - 1. Its leading 1 is left out.
  const gen = new Uint8Array(count);
  gen[count - 1] = 1;
  for (let i = 0; i < count; i += 1) {
    for (let j = 0; j < count; j += 1) {
      gen[j] = mul(gen[j], EXP[i]) ^ (j + 1 < count ? gen[j + 1] : 0);
    }
  }
  const rest = new Uint8Array(count);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rest[0];
    rest.copyWithin(0, 1);
    rest[count - 1] = 0;
    for (let j = 0; j < count; j += 1) rest[j] ^= mul(gen[j], factor);
  }
  return rest;
}

/** The 15 format bits for level M and a mask, as a number with the first bit highest. */
export function qrFormatBits(mask: number): number {
  const data = mask & 7; // level M is 00, so the 5 data bits are just the mask
  let rest = data;
  for (let i = 0; i < 10; i += 1) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  return ((data << 10) | rest) ^ 0x5412;
}

/** The 18 version bits, used from version 7. */
export function qrVersionBits(version: number): number {
  let rest = version;
  for (let i = 0; i < 12; i += 1) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
  return (version << 12) | rest;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/**
 * The standard penalty score of a finished matrix: runs of 5 or more in a line, 2 by 2 blocks of one color,
 * finder-like patterns (1 1 3 1 1 with 4 light modules on one side), and the balance of dark and light.
 * `dark` holds one byte per module, row by row.
 */
export function qrPenalty(size: number, dark: ArrayLike<number>): number {
  let score = 0;
  let darkCount = 0;
  for (let turn = 0; turn < 2; turn += 1) {
    for (let a = 0; a < size; a += 1) {
      let run = 0;
      let last = -1;
      let recent = 0; // the last 11 modules of this line as bits
      for (let b = 0; b < size; b += 1) {
        const bit = (turn === 0 ? dark[a * size + b] : dark[b * size + a]) ? 1 : 0;
        if (turn === 0) darkCount += bit;
        if (bit === last) {
          run += 1;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else {
          last = bit;
          run = 1;
        }
        recent = ((recent << 1) | bit) & 0x7ff;
        if (b >= 10 && (recent === 0x5d0 || recent === 0x05d)) score += 40;
      }
    }
  }
  for (let y = 0; y + 1 < size; y += 1) {
    for (let x = 0; x + 1 < size; x += 1) {
      const sum = (dark[y * size + x] ? 1 : 0) + (dark[y * size + x + 1] ? 1 : 0) + (dark[(y + 1) * size + x] ? 1 : 0) + (dark[(y + 1) * size + x + 1] ? 1 : 0);
      if (sum === 0 || sum === 4) score += 3;
    }
  }
  // 10 points for each full 5 percent the dark share sits away from one half.
  const total = size * size;
  score += 10 * Math.floor((Math.abs(darkCount * 2 - total) * 10) / total);
  return score;
}

/** The mode, the count, the text, the end mark and the pad bytes: the data bytes of a version. */
function dataBytes(bytes: Uint8Array, version: number): Uint8Array {
  const out = new Uint8Array(dataCodewords(version));
  let at = 0; // in bits
  const put = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i -= 1, at += 1) {
      if ((value >>> i) & 1) out[at >>> 3] |= 0x80 >>> (at & 7);
    }
  };
  put(4, 4); // byte mode
  put(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) put(byte, 8);
  // The end mark is up to 4 zero bits and the fill to a whole byte is zeros too, so only the pad bytes are written.
  let next = Math.min(out.length, (at + 4 + 7) >>> 3);
  for (let pad = 0xec; next < out.length; next += 1, pad ^= 0xec ^ 0x11) out[next] = pad;
  return out;
}

/** Splits the data into blocks, adds error correction to each, and deals both out in turn. */
function allBytes(data: Uint8Array, version: number): Uint8Array {
  const [n1, d1, n2, d2] = BLOCKS[version];
  const ecCount = EC_PER_BLOCK[version];
  const blocks: Uint8Array[] = [];
  const ecs: Uint8Array[] = [];
  for (let b = 0, at = 0; b < n1 + n2; b += 1) {
    const length = b < n1 ? d1 : d2;
    const block = data.subarray(at, at + length);
    at += length;
    blocks.push(block);
    ecs.push(qrErrorBytes(block, ecCount));
  }
  const out = new Uint8Array(data.length + ecCount * blocks.length);
  let o = 0;
  for (let i = 0; i < Math.max(d1, d2); i += 1) {
    for (const block of blocks) if (i < block.length) out[o++] = block[i];
  }
  for (let i = 0; i < ecCount; i += 1) {
    for (const ec of ecs) out[o++] = ec[i];
  }
  return out;
}

/** Draws the fixed patterns. `fixed` marks every module the data must skip, format and version areas too. */
function drawFixed(version: number, size: number, dark: Uint8Array, fixed: Uint8Array): void {
  const set = (x: number, y: number, on: boolean): void => {
    dark[y * size + x] = on ? 1 : 0;
    fixed[y * size + x] = 1;
  };
  // Timing lines first; the finders and their light borders are drawn over the ends.
  for (let i = 0; i < size; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  const centers = ALIGNMENT[version];
  const last = centers.length - 1;
  centers.forEach((cy, i) => {
    centers.forEach((cx, j) => {
      // Three corners belong to the finders.
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    });
  });
  // Hold the two format strips and the dark module. The real bits go in once the mask is known.
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      set(8, i, false);
      set(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    set(size - 1 - i, 8, false);
    set(8, size - 1 - i, false);
  }
  set(8, size - 8, true);
  if (version >= 7) {
    const bits = qrVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const on = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, on);
      set(b, a, on);
    }
  }
}

/** Writes both copies of the format bits. */
function drawFormat(mask: number, size: number, dark: Uint8Array): void {
  const bits = qrFormatBits(mask);
  const set = (x: number, y: number, i: number): void => {
    dark[y * size + x] = (bits >>> i) & 1;
  };
  for (let i = 0; i <= 5; i += 1) set(8, i, i);
  set(8, 7, 6);
  set(8, 8, 7);
  set(7, 8, 8);
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, i);
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, i);
  for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, i);
}

/** Lays the bytes in the two-wide columns from the bottom right, going up and down in turn. */
function drawData(bytes: Uint8Array, size: number, dark: Uint8Array, fixed: Uint8Array): void {
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // the upright timing line has no data
    for (let step = 0; step < size; step += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const up = ((right + 1) & 2) === 0;
        const y = up ? size - 1 - step : step;
        if (fixed[y * size + x]) continue;
        // Past the last byte come the spare bits, which stay light.
        if (at < bytes.length * 8) dark[y * size + x] = (bytes[at >>> 3] >>> (7 - (at & 7))) & 1;
        at += 1;
      }
    }
  }
}

function applyMask(mask: number, size: number, dark: Uint8Array, fixed: Uint8Array): void {
  const test = MASKS[mask];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!fixed[y * size + x] && test(x, y)) dark[y * size + x] ^= 1;
    }
  }
}

/**
 * The QR matrix for a text: the smallest version that fits and the mask with the lowest penalty, unless
 * `opts.mask` (0 to 7) forces one. `dark` holds one byte per module, row by row, 1 for dark.
 * Throws RangeError past 213 bytes.
 */
export function qrMatrix(text: string, opts?: { mask?: number }): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= QR_MAX_VERSION && bytes.length > qrCapacity(version)) version += 1;
  if (version > QR_MAX_VERSION) {
    throw new RangeError(`The text is ${bytes.length} bytes. A QR code here holds at most ${qrCapacity(QR_MAX_VERSION)}.`);
  }
  const forced = opts?.mask;
  if (forced !== undefined && !(Number.isInteger(forced) && forced >= 0 && forced <= 7)) {
    throw new RangeError(`QR mask ${forced} is not one of 0 to 7.`);
  }
  const size = version * 4 + 17;
  const base = new Uint8Array(size * size);
  const fixed = new Uint8Array(size * size);
  drawFixed(version, size, base, fixed);
  drawData(allBytes(dataBytes(bytes, version), version), size, base, fixed);

  const finish = (mask: number): Uint8Array => {
    const dark = base.slice();
    applyMask(mask, size, dark, fixed);
    drawFormat(mask, size, dark);
    return dark;
  };
  if (forced !== undefined) return { size, version, mask: forced, dark: finish(forced) };
  let best: QrMatrix | null = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const dark = finish(mask);
    const score = qrPenalty(size, dark);
    if (score < bestScore) {
      bestScore = score;
      best = { size, version, mask, dark };
    }
  }
  return best as QrMatrix;
}

/**
 * The QR code as an SVG: one path in module units, Walnut modules, and a quiet zone (4 modules unless told
 * otherwise) inside the viewBox. It has no ground of its own: it always sits on a light card, never inverted.
 * Throws a RangeError for text too long for version 10 and for a quiet zone outside 0 to 16.
 */
export function qrSvg(text: string, opts: { label: string; quiet?: number }): Safe {
  const quiet = opts.quiet ?? 4;
  if (!Number.isInteger(quiet) || quiet < 0 || quiet > 16) throw new RangeError(`A quiet zone of ${quiet} modules is not one of 0 to 16.`);
  const { size, dark } = qrMatrix(text);
  let d = '';
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!dark[y * size + x]) continue;
      let end = x + 1;
      while (end < size && dark[y * size + end]) end += 1;
      d += `M${x + quiet} ${y + quiet}h${end - x}v1h${x - end}z`;
      x = end;
    }
  }
  const box = size + quiet * 2;
  // A real Safe, so a view can drop it into `html` as it is. The template escapes the label; the path is digits and
  // path letters only.
  return html`<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" role="img" aria-label="${opts.label}" shape-rendering="crispEdges"><path fill="#2B1E16" d="${d}"/></svg>`;
}
