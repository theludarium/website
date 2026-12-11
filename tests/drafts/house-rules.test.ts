// The house rules on every Cube drafts file (DATA-AND-API.md section 12, the house-rules.test.ts row; SPEC.md section
// 6): no em or en dash anywhere; no lowercase `cube` or `cubes` as a word in prose (Markdown outside code, comments in
// .ts and .sql files, each outside backticks, and every message string), where code names such as `cubeId` and codes
// such as `cube-twice` are not prose; and every DRAFT_MESSAGES code used by some server file. It reads files and
// message objects only, never a database, and checks its own scanners on known text first. A hit names its file and
// line, so the file's owner can fix it.
// Spec: docs/drafts/DATA-AND-API.md section 12; docs/drafts/SPEC.md section 6.
// Run: node --test tests/drafts/house-rules.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHECK_MESSAGES, EDIT_MESSAGES } from '../../src/lib/drafts/fix.ts';
import { STAGE_MESSAGES } from '../../src/lib/drafts/night.ts';
import { POD_MESSAGES } from '../../src/lib/drafts/pod.ts';
import { DRAFT_MESSAGES } from '../../src/lib/drafts/shared.ts';
import { CLEANUP_NOTES, OWNER_ERRORS } from '../../src/server/drafts/admin.ts';

const ROOT = new URL('../../', import.meta.url);

/** Every folder the house rules cover. */
const FOLDERS = ['src/lib/drafts/', 'src/server/drafts/', 'functions/api/drafts/', 'functions/api/where-we-play/admin/drafts/', 'tests/drafts/', 'migrations-drafts/', 'docs/drafts/'];

/** The server files, one of which must use each DRAFT_MESSAGES code. */
const SERVER_FOLDERS = ['src/server/drafts/', 'functions/api/drafts/', 'functions/api/where-we-play/admin/drafts/'];

/** Every message object: the server's codes, the owner's sentences, and the engine's messages. */
const MESSAGE_OBJECTS: Record<string, Record<string, string>> = { DRAFT_MESSAGES, OWNER_ERRORS, CLEANUP_NOTES, STAGE_MESSAGES, EDIT_MESSAGES, CHECK_MESSAGES, POD_MESSAGES };

/** The em dash and the en dash, built from their code points so this file holds neither. */
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

// ---------- files ----------

/** Every file under a folder, as a path from the repo root, in name order. */
function filesUnder(folder: string): string[] {
  const out: string[] = [];
  const entries = readdirSync(new URL(folder, ROOT), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const entry of entries) {
    const path = folder + entry.name;
    if (entry.isDirectory()) out.push(...filesUnder(`${path}/`));
    else if (entry.isFile()) out.push(path);
  }
  return out;
}

const texts = new Map<string, string>();

/** A file's text, read once. */
function textOf(path: string): string {
  let text = texts.get(path);
  if (text === undefined) {
    text = readFileSync(new URL(path, ROOT), 'utf8');
    texts.set(path, text);
  }
  return text;
}

const ALL_FILES = FOLDERS.flatMap(filesUnder);
const withEnding = (ending: string) => ALL_FILES.filter((path) => path.endsWith(ending));

// ---------- the scanners ----------

/** A stretch of prose in a file: where it starts and its text. */
type Piece = { at: number; text: string };

const NAME = /[A-Za-z0-9_$]/;

/** `text` with every backtick span blanked out, newlines kept, so code in backticks is never read as prose. */
function blankTicks(text: string): string {
  return text.replace(/(`+)([\s\S]*?)\1/g, (span) => span.replace(/[^\n]/g, ' '));
}

/**
 * Where a lowercase `cube` or `cubes` stands as a word of prose in `text`. Not prose: part of a longer name
 * (`cubeId`, `draft_cubes`), a code or a path (`cube-twice`, `add-cube`, `cubes/`), a file name or a property
 * (`cubes.ts`, `draft.cubes`, `cubes[0]`, `cubes()`), and a quoted literal (`'cube'`).
 */
function proseCubes(text: string): number[] {
  const hits: number[] = [];
  for (const match of text.matchAll(/cubes?/g)) {
    const at = match.index;
    const end = at + match[0].length;
    const before = text[at - 1] ?? '';
    const after = text[end] ?? '';
    if (NAME.test(before) || NAME.test(after)) continue;
    if (before !== '' && '-/.#@\\'.includes(before)) continue;
    if (after !== '' && '-/([\\'.includes(after)) continue;
    if (after === '.' && NAME.test(text[end + 1] ?? '')) continue;
    if (before !== '' && '\'"`'.includes(before) && before === after) continue;
    hits.push(at);
  }
  return hits;
}

/** Characters after which a slash starts a regular expression literal, not a division. */
const REGEX_AFTER = new Set([...'(,=:[!&|?{};+-*%<>~^']);
/** Words after which a slash starts a regular expression literal. */
const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof']);

/**
 * The comments and the strings of TypeScript source. Strings, template literals (the code in their `${}` read as
 * code) and regular expression literals are skipped when looking for comments, so a comment marker inside them starts
 * nothing. Each string keeps its quotes, and each run of template text the characters around it (a backtick, the `}`
 * of a substitution, the `$` of the next one), so a literal that is only a code such as `'cubes'` stays quoted.
 */
function tsPieces(src: string): { comments: Piece[]; strings: Piece[]; balanced: boolean } {
  const out: Piece[] = [];
  const strings: Piece[] = [];
  /** The brace depth at each open `${`, innermost last. */
  const open: number[] = [];
  let depth = 0;
  /** The last significant character of code ('a' after a name or number) and the last name, to tell a regex from a division. */
  let prev = '';
  let word = '';
  /** Reads template text from `from` and answers where code goes on: after the closing backtick, or inside a `${`. */
  const template = (from: number): number => {
    let j = from;
    while (j < src.length) {
      if (src[j] === '\\') j += 2;
      else if (src[j] === '`') {
        strings.push({ at: from - 1, text: src.slice(from - 1, j + 1) });
        prev = '`';
        word = '';
        return j + 1;
      } else if (src[j] === '$' && src[j + 1] === '{') {
        strings.push({ at: from - 1, text: src.slice(from - 1, j + 1) });
        depth += 1;
        open.push(depth);
        prev = '{';
        word = '';
        return j + 2;
      } else j += 1;
    }
    return j;
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      const end = src.indexOf('\n', i);
      const stop = end < 0 ? src.length : end;
      out.push({ at: i + 2, text: src.slice(i + 2, stop) });
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      out.push({ at: i + 2, text: src.slice(i + 2, end < 0 ? src.length : end) });
      i = end < 0 ? src.length : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      strings.push({ at: i, text: src.slice(i, j + 1) });
      i = j + 1;
      prev = c;
      word = '';
    } else if (c === '`') {
      i = template(i + 1);
    } else if (c === '/' && (prev === '' || REGEX_AFTER.has(prev) || (prev === 'a' && REGEX_WORDS.has(word)))) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length && src[j] !== '\n' && (src[j] !== '/' || inClass)) {
        if (src[j] === '\\') j += 1;
        else if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        j += 1;
      }
      i = j + 1;
      while (i < src.length && /[a-z]/.test(src[i])) i += 1;
      prev = ')';
      word = '';
    } else if (c === '}' && open.length > 0 && open[open.length - 1] === depth) {
      open.pop();
      depth -= 1;
      i = template(i + 1);
    } else if (NAME.test(c)) {
      let j = i;
      while (j < src.length && NAME.test(src[j])) j += 1;
      word = src.slice(i, j);
      prev = 'a';
      i = j;
    } else {
      if (c === '{') depth += 1;
      if (c === '}') depth -= 1;
      if (!/\s/.test(c)) {
        prev = c;
        word = '';
      }
      i += 1;
    }
  }
  // Braces that end level and no `${` left open: the reader followed the file to its end.
  return { comments: out, strings, balanced: depth === 0 && open.length === 0 };
}

const tsComments = (src: string): Piece[] => tsPieces(src).comments;
const tsStrings = (src: string): Piece[] => tsPieces(src).strings;

/** The comments of SQL: `--` to the end of the line and block comments, outside quoted text and quoted names. */
function sqlComments(src: string): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '-' && src[i + 1] === '-') {
      const end = src.indexOf('\n', i);
      const stop = end < 0 ? src.length : end;
      out.push({ at: i + 2, text: src.slice(i + 2, stop) });
      i = stop;
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      out.push({ at: i + 2, text: src.slice(i + 2, end < 0 ? src.length : end) });
      i = end < 0 ? src.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      // A doubled quote stays inside the quoted run.
      let j = src.indexOf(c, i + 1);
      while (j >= 0 && src[j + 1] === c) j = src.indexOf(c, j + 2);
      i = j < 0 ? src.length : j + 1;
    } else i += 1;
  }
  return out;
}

/**
 * The prose of Markdown: each paragraph (lines between blank lines) outside fenced code blocks; and whether a fence is
 * left open at the end, which would hide the rest of the file from the rule.
 */
function markdownScan(src: string): { prose: Piece[]; unclosed: boolean } {
  const out: Piece[] = [];
  let fence: string | null = null;
  let block: string[] = [];
  let blockAt = 0;
  let offset = 0;
  const flush = () => {
    if (block.length > 0) out.push({ at: blockAt, text: block.join('\n') });
    block = [];
  };
  for (const line of src.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
    if (fence !== null) {
      if (marker !== null && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null;
    } else if (marker !== null) {
      flush();
      fence = marker;
    } else if (line.trim() === '') flush();
    else {
      if (block.length === 0) blockAt = offset;
      block.push(line);
    }
    offset += line.length + 1;
  }
  flush();
  return { prose: out, unclosed: fence !== null };
}

const markdownProse = (src: string): Piece[] => markdownScan(src).prose;

/** The line number of each index of `src`. */
function lineFinder(src: string): (at: number) => number {
  const starts = [0];
  for (let i = 0; i < src.length; i += 1) if (src[i] === '\n') starts.push(i + 1);
  return (at) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (starts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/**
 * Each lowercase `cube` word in the prose pieces of a file, as "path:line: the line". Text in backticks is code in
 * comments and Markdown; in strings a backtick is the template's own quote, so `ticks` is false there.
 */
function cubeHits(path: string, pieces: (src: string) => Piece[], ticks = true): string[] {
  const src = textOf(path);
  const lineOf = lineFinder(src);
  const lines = src.split('\n');
  const hits: string[] = [];
  for (const piece of pieces(src)) {
    for (const at of proseCubes(ticks ? blankTicks(piece.text) : piece.text)) {
      const line = lineOf(piece.at + at);
      hits.push(`${path}:${line}: ${lines[line - 1].trim().slice(0, 120)}`);
    }
  }
  return hits;
}

/** TypeScript source with its comments blanked out, so a code named only in a comment is not counted as used. */
function codeOnly(src: string): string {
  let out = src;
  for (const piece of tsComments(src)) out = out.slice(0, piece.at) + ' '.repeat(piece.text.length) + out.slice(piece.at + piece.text.length);
  return out;
}

// ---------- the scanners, checked on known text ----------

test('the prose rule: lowercase words of prose are found; code names, codes, paths, file names, properties, quoted literals and text in backticks are not', () => {
  const prose = ['Bring two cubes.', 'a cube night', "the cube's owner", 'cubes: the list', '(cube)', 'cube, then', 'Cubes and cubes'];
  const code = ['cubeId', 'cube-twice', 'add-cube', 'draft_cubes', 'src/lib/cube-library.ts', 'cubes.ts', "'cube'", '"cubes"', 'draft.cubes', 'cubes[0]', 'cubes()', 'Cube', 'Cubes', 'CUBE', 'cubed', 'subcube', 'the `cubes` field', '``a `cube` here``', 'no-cubes'];
  for (const text of prose) assert.equal(proseCubes(blankTicks(text)).length, 1, text);
  for (const text of code) assert.deepEqual(proseCubes(blankTicks(text)), [], text);
});

test('the scanners: comments are read outside strings, template literals and regular expressions; Markdown prose is read outside fences', () => {
  const ts = [
    "const a = 'a // not one'; // first",
    'const r = /\\/[/]x/g; /* second */',
    'const t = `${x /* third */} // not one ${`${y}`}`;',
    'const d = a / b; // fourth',
    'if (x) return /re\\//.test(s); // fifth',
  ].join('\n');
  assert.deepEqual(
    tsComments(ts).map((piece) => piece.text.trim()),
    ['first', 'second', 'third', 'fourth', 'fifth'],
  );
  assert.equal(tsPieces(ts).balanced, true);
  assert.equal(tsPieces('const t = `${a`;').balanced, false, 'a substitution left open is caught');
  assert.deepEqual(
    tsStrings("const a = 'one cube'; const k = 'cubes'; const t = `${n} cubes at ${`two cubes`}`; // 'not a string'").flatMap((piece) => proseCubes(piece.text).map(() => piece.text)),
    ["'one cube'", '} cubes at $', '`two cubes`'],
  );
  assert.deepEqual(
    sqlComments("SELECT '-- not one', \"a--b\" FROM t; -- first\n/* second */ SELECT 'it''s -- not one'; -- third").map((piece) => piece.text.trim()),
    ['first', 'second', 'third'],
  );
  const md = 'One cube.\n\n```ts\nconst cube = 1;\n```\n\nThe `cube` code and\na cube on the next line.\n';
  assert.deepEqual(
    markdownProse(md).flatMap((piece) => proseCubes(blankTicks(piece.text)).map((at) => lineFinder(md)(piece.at + at))),
    [1, 8],
  );
  assert.equal(markdownScan(md).unclosed, false);
  assert.equal(markdownScan('Text.\n\n```ts\nconst a = 1;\n').unclosed, true);
});

// ---------- the rules ----------

test('the house rules reach every drafts folder', () => {
  for (const folder of FOLDERS) assert.ok(ALL_FILES.some((path) => path.startsWith(folder)), folder);
  assert.ok(withEnding('.md').length >= 3 && withEnding('.sql').length >= 1 && withEnding('.ts').length >= 40, 'Markdown, SQL and TypeScript are all read');
});

test('no em or en dash in any file under the drafts folders', () => {
  const hits: string[] = [];
  for (const path of ALL_FILES) {
    textOf(path)
      .split('\n')
      .forEach((line, i) => {
        if (DASH.test(line)) hits.push(`${path}:${i + 1}`);
      });
  }
  assert.deepEqual(hits, []);
});

test('no lowercase Cube as a word in Markdown prose (outside code blocks and backticks)', () => {
  assert.deepEqual(
    withEnding('.md').filter((path) => markdownScan(textOf(path)).unclosed),
    [],
    'every code fence closes, so no prose hides in an open one',
  );
  assert.deepEqual(
    withEnding('.md').flatMap((path) => cubeHits(path, markdownProse)),
    [],
  );
});

test('no lowercase Cube as a word in the comments of .ts files (outside backticks)', () => {
  assert.deepEqual(
    withEnding('.ts').filter((path) => !tsPieces(textOf(path)).balanced),
    [],
    'the comment reader follows every file to its end, its braces level',
  );
  assert.deepEqual(
    withEnding('.ts').flatMap((path) => cubeHits(path, tsComments)),
    [],
  );
});

test('no lowercase Cube as a word in the comments of .sql files (outside backticks)', () => {
  assert.deepEqual(
    withEnding('.sql').flatMap((path) => cubeHits(path, sqlComments)),
    [],
  );
});

test('no lowercase Cube as a word in the sentences the engine writes for players and hosts (the strings of words.ts)', () => {
  // words.ts keeps no message object: it builds each seat and staging sentence in its string and template text.
  const sentences = tsStrings(textOf('src/lib/drafts/words.ts')).filter((piece) => /\bCubes?\b/.test(piece.text));
  assert.ok(sentences.length >= 10, `the sentences are read (${sentences.length} name a Cube)`);
  assert.deepEqual(cubeHits('src/lib/drafts/words.ts', tsStrings, false), []);
});

test('no lowercase Cube as a word, and no em or en dash, in any message string', () => {
  const hits: string[] = [];
  for (const [name, messages] of Object.entries(MESSAGE_OBJECTS)) {
    assert.ok(Object.keys(messages).length > 0, name);
    for (const [code, message] of Object.entries(messages)) {
      if (proseCubes(blankTicks(message)).length > 0 || DASH.test(message)) hits.push(`${name}.${code}: ${message}`);
    }
  }
  assert.deepEqual(hits, []);
});

/** Each exported function of TypeScript source, by name, with its code (comments blanked) up to the next exported function. */
function exportedFunctions(src: string): Map<string, string> {
  const code = codeOnly(src);
  const starts = [...code.matchAll(/^export (?:async )?function (\w+)/gm)];
  return new Map(starts.map((match, k) => [match[1], code.slice(match.index, starts[k + 1]?.index ?? code.length)]));
}

const quoted = (code: string) => ["'", '"', '`'].map((quote) => `${quote}${code}${quote}`);

/** The request readers of section 11 (track B), whose functions answer some codes for the server files that call them. */
const READERS = ['src/lib/drafts/validate.ts', 'src/lib/drafts/codes.ts'];

test('every DRAFT_MESSAGES code is used by some server file, itself or through a request reader it calls', () => {
  const server = SERVER_FOLDERS.flatMap(filesUnder)
    .filter((path) => path.endsWith('.ts'))
    .map((path) => codeOnly(textOf(path)))
    .join('\n');
  // A reader that answers a code (cleanBallot answers `avoid-limit`, section 11) counts when a server file calls it.
  // shared.ts only lists the codes, and the engine answers its own codes, so neither counts.
  const readers = READERS.flatMap((path) => [...exportedFunctions(textOf(path))]);
  assert.ok(readers.some(([name]) => name === 'cleanBallot') && readers.some(([name]) => name === 'readCreate'), 'the readers are found');
  const used = (code: string) =>
    quoted(code).some((literal) => server.includes(literal)) ||
    readers.some(([name, body]) => quoted(code).some((literal) => body.includes(literal)) && new RegExp(`\\b${name}\\(`).test(server));
  assert.deepEqual(
    Object.keys(DRAFT_MESSAGES).filter((code) => !used(code)),
    [],
  );
});
