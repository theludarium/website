// The house rules on every Cube drafts file (DATA-AND-API.md section 12, the house-rules.test.ts row; SPEC.md section
// 6): no em or en dash anywhere; no lowercase `cube` or `cubes` as a word in prose (Markdown outside code, comments in
// .ts and .sql files, each outside backticks, and every message string), where code names such as `cubeId` and codes
// such as `cube-twice` are not prose; and every DRAFT_MESSAGES code used by some server file. It reads files and
// message objects only, never a database, and checks its own scanners on known text first. A hit names its file and
// line, so the file's owner can fix it. Stage 2 adds the page folders (scripts, pages, styles, components, the public
// folder), the layout and the two build scripts: the dash rule reads every file, and the prose rule also reads the
// comments of .mjs, .js and .css files and the text of .astro files (comments, text between tags, quoted attribute
// values and the strings of the code parts).
// Spec: docs/drafts/DATA-AND-API.md section 12; docs/drafts/SPEC.md section 6; docs/drafts/PAGES.md sections 12.1 and 13.1.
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
const FOLDERS = [
  'src/lib/drafts/',
  'src/server/drafts/',
  'functions/api/drafts/',
  'functions/api/where-we-play/admin/drafts/',
  'tests/drafts/',
  'migrations-drafts/',
  'docs/drafts/',
  // The pages (PAGES.md section 12.1).
  'src/scripts/drafts/',
  'src/pages/cube-commonwealth/drafts/',
  'src/styles/drafts/',
  'src/components/drafts/',
  'public/cube-commonwealth/drafts/',
];

/** Drafts files that live in folders shared with the rest of the site: the layout and the two build scripts. */
const LONE_FILES = ['src/layouts/DraftsLayout.astro', 'scripts/drafts-pages-check.mjs', 'scripts/drafts-local-night.mjs', 'src/pages/cube-commonwealth/where-we-play/admin/drafts.astro', 'src/scripts/drafts-owner.ts'];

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

const ALL_FILES = [...FOLDERS.flatMap(filesUnder), ...LONE_FILES];
/** Script files, whose comments the prose rule reads. Recorded data (.json) is read by the dash rule only. */
const SCRIPT_ENDINGS = ['.ts', '.mjs', '.js'];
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

/** The comments of a style sheet: block comments only. */
function cssComments(src: string): Piece[] {
  return [...src.matchAll(/\/\*([\s\S]*?)\*\//g)].map((match) => ({ at: match.index + 2, text: match[1] }));
}

/** HTML elements that never take a closing tag, so their open tag holds no children. */
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** Characters after which a `<` inside an expression starts an element, not a comparison. */
const ELEMENT_AFTER = new Set([...'(,=:[!&|?{};>']);

/**
 * The prose of an .astro file. `comments` are the comments of the code fence, of expressions and of scripts, HTML
 * comments and style comments. `text` is what a visitor can read or hear: the text between tags, quoted attribute
 * values, and the strings of the code fence and of expressions (each string with its quotes, as tsPieces gives them).
 * `balanced` is false when the reader did not follow the file to its end with every tag and brace closed.
 */
function astroPieces(src: string): { comments: Piece[]; text: Piece[]; balanced: boolean } {
  const comments: Piece[] = [];
  const text: Piece[] = [];
  let balanced = true;
  /** Reads `code` (which starts at `at` in the file) as TypeScript. */
  const code = (at: number, source: string) => {
    const pieces = tsPieces(source);
    for (const piece of pieces.comments) comments.push({ at: at + piece.at, text: piece.text });
    for (const piece of pieces.strings) text.push({ at: at + piece.at, text: piece.text });
    if (!pieces.balanced) balanced = false;
  };
  let start = 0;
  const fence = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  if (fence) {
    code(src.indexOf('\n') + 1, fence[1]);
    start = fence[0].length;
  }
  /** A quoted run from the quote at `i`: where it ends (after the closing quote). */
  const quoted = (i: number): number => {
    const end = src.indexOf(src[i], i + 1);
    if (end < 0) balanced = false;
    return end < 0 ? src.length : end + 1;
  };
  /** An expression from just after its `{`: strings, comments, nested braces and elements. Answers where it ends, after the `}`. */
  const expression = (from: number): number => {
    let i = from;
    let prev = '{';
    while (i < src.length) {
      const c = src[i];
      if (c === '}') return i + 1;
      if (c === '{') {
        i = expression(i + 1);
        prev = '}';
      } else if (c === "'" || c === '"') {
        let j = i + 1;
        while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
        text.push({ at: i, text: src.slice(i, j + 1) });
        i = j + 1;
        prev = c;
      } else if (c === '`') {
        // Template text is read as prose up to each substitution, which is read as an expression.
        let j = i + 1;
        let run = i;
        while (j < src.length && src[j] !== '`') {
          if (src[j] === '\\') j += 2;
          else if (src[j] === '$' && src[j + 1] === '{') {
            text.push({ at: run, text: src.slice(run, j + 1) });
            j = expression(j + 2);
            run = j - 1;
          } else j += 1;
        }
        if (j >= src.length) balanced = false;
        text.push({ at: run, text: src.slice(run, j + 1) });
        i = j + 1;
        prev = '`';
      } else if (c === '/' && src[i + 1] === '/') {
        const end = src.indexOf('\n', i);
        const stop = end < 0 ? src.length : end;
        comments.push({ at: i + 2, text: src.slice(i + 2, stop) });
        i = stop;
      } else if (c === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        comments.push({ at: i + 2, text: src.slice(i + 2, end < 0 ? src.length : end) });
        i = end < 0 ? src.length : end + 2;
      } else if (c === '<' && /[A-Za-z>]/.test(src[i + 1] ?? '') && ELEMENT_AFTER.has(prev)) {
        i = element(i);
        prev = '>';
      } else {
        if (!/\s/.test(c)) prev = NAME.test(c) ? 'a' : c;
        i += 1;
      }
    }
    balanced = false;
    return i;
  };
  /** A tag from its `<`: quoted attribute values are text, `{}` values are expressions. Answers its name, its end and whether it closed itself. */
  const tag = (from: number): { name: string; end: number; closed: boolean } => {
    let i = from + 1;
    while (i < src.length && /[A-Za-z0-9:._-]/.test(src[i])) i += 1;
    const name = src.slice(from + 1, i);
    while (i < src.length) {
      const c = src[i];
      if (c === '>') return { name, end: i + 1, closed: false };
      if (c === '/' && src[i + 1] === '>') return { name, end: i + 2, closed: true };
      if (c === '"' || c === "'") {
        const end = quoted(i);
        text.push({ at: i, text: src.slice(i, end) });
        i = end;
      } else if (c === '{') i = expression(i + 1);
      else i += 1;
    }
    balanced = false;
    return { name, end: i, closed: true };
  };
  /** An element from its `<`, children included. Answers where it ends. */
  const element = (from: number): number => {
    const open = tag(from);
    const name = open.name.toLowerCase();
    if (open.closed || VOID_TAGS.has(name)) return open.end;
    if (name === 'script' || name === 'style') {
      const close = src.toLowerCase().indexOf(`</${name}`, open.end);
      const stop = close < 0 ? src.length : close;
      if (close < 0) balanced = false;
      if (name === 'script') code(open.end, src.slice(open.end, stop));
      else for (const piece of cssComments(src.slice(open.end, stop))) comments.push({ at: open.end + piece.at, text: piece.text });
      const end = src.indexOf('>', stop);
      return end < 0 ? src.length : end + 1;
    }
    return children(open.end, true);
  };
  /** Markup from `from`: text, comments, elements and expressions, up to the closing tag of the element it is inside. */
  const children = (from: number, inside: boolean): number => {
    let i = from;
    let run = from;
    const flush = (to: number) => {
      if (src.slice(run, to).trim() !== '') text.push({ at: run, text: src.slice(run, to) });
    };
    while (i < src.length) {
      if (src.startsWith('<!--', i)) {
        flush(i);
        const end = src.indexOf('-->', i + 4);
        comments.push({ at: i + 4, text: src.slice(i + 4, end < 0 ? src.length : end) });
        if (end < 0) balanced = false;
        i = end < 0 ? src.length : end + 3;
        run = i;
      } else if (src[i] === '<' && src[i + 1] === '/') {
        flush(i);
        const end = src.indexOf('>', i);
        if (end < 0 || !inside) balanced = false;
        i = end < 0 ? src.length : end + 1;
        if (inside) return i;
        run = i;
      } else if (src[i] === '<' && /[A-Za-z>!]/.test(src[i + 1] ?? '')) {
        flush(i);
        // A doctype is a tag with no children.
        i = src[i + 1] === '!' ? tag(i).end : element(i);
        run = i;
      } else if (src[i] === '{') {
        flush(i);
        i = expression(i + 1);
        run = i;
      } else i += 1;
    }
    flush(i);
    if (inside) balanced = false;
    return i;
  };
  children(start, false);
  return { comments, text, balanced };
}

const astroComments = (src: string): Piece[] => astroPieces(src).comments;
const astroText = (src: string): Piece[] => astroPieces(src).text;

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
  assert.deepEqual(
    cssComments('.dr-cube { color: red; } /* first */ a::before { content: "/* not one */"; }\n/* second\n   line */').map((piece) => piece.text.trim().split('\n')[0]),
    ['first', 'not one', 'second'],
    'a marker inside a string is read too, which can only make the rule stricter',
  );
});

test('the .astro reader: the code fence, text between tags, quoted attributes, expressions with elements inside, scripts, styles and comments', () => {
  const astro = [
    '---',
    "import Layout from '@/layouts/DraftsLayout.astro';",
    '// fence comment',
    "const title = 'Fence string';",
    'const cubes = [{ name: `Lantern ${1 + 1} template` }];',
    '---',
    '<!doctype html>',
    '<Layout title={title} description="Attribute text" page="player">',
    '  <!-- markup comment -->',
    '  <h1 class="dr-title">Heading text</h1>',
    "  <p>It's a line with an apostrophe, a brace pair {/* expression comment */} and <b>bold text</b>.</p>",
    '  <img src="/a.png" alt="Alt text">',
    '  <ul>{cubes.map((cube, i) => i < 2 && <li data-cube={cube.name}>Item text {cube.name}{" joined "}</li>)}</ul>',
    '  {cubes.length > 0 ? <p>Yes text</p> : <p>No text</p>}',
    '  <style>.dr-a { color: red; } /* style comment */</style>',
    '  <script>',
    "    import '@/scripts/drafts/player.ts'; // script comment",
    '  </script>',
    '</Layout>',
    '',
  ].join('\n');
  const read = astroPieces(astro);
  assert.equal(read.balanced, true);
  assert.deepEqual(
    read.comments.map((piece) => piece.text.trim()),
    ['fence comment', 'markup comment', 'expression comment', 'style comment', 'script comment'],
  );
  const texts = read.text.map((piece) => piece.text.trim());
  for (const want of ["'Fence string'", '`Lantern $', '} template`', '"Attribute text"', 'Heading text', "It's a line with an apostrophe, a brace pair", 'bold text', '"Alt text"', 'Item text', '" joined "', 'Yes text', 'No text']) {
    assert.ok(texts.includes(want), `${want} is read as text; got ${JSON.stringify(texts)}`);
  }
  // Names in code are never text: the expression's own `cube` and `cubes` are not read.
  assert.deepEqual(
    read.text.flatMap((piece) => proseCubes(piece.text)),
    [],
  );
  // Every piece sits where it says it does.
  for (const piece of [...read.comments, ...read.text]) assert.equal(astro.slice(piece.at, piece.at + piece.text.length), piece.text);
  // A lowercase word is found in each kind of place, with its line.
  const bad = [
    '---',
    "const title = 'one cube';",
    '// two cubes',
    '---',
    '<p title="three cubes">Four cubes {list.map((cube) => <b>five cubes</b>)}</p>',
    '<!-- six cubes -->',
    '',
  ].join('\n');
  const hits = [...astroPieces(bad).text, ...astroPieces(bad).comments].flatMap((piece) => proseCubes(piece.text).map((at) => lineFinder(bad)(piece.at + at)));
  assert.deepEqual(hits.sort(), [2, 3, 5, 5, 5, 6]);
  assert.equal(astroPieces('<p>open').balanced, false, 'a tag left open is caught');
  assert.equal(astroPieces('<p>{open</p>').balanced, false, 'a brace left open is caught');
});

// ---------- the rules ----------

test('the house rules reach every drafts folder', () => {
  for (const folder of FOLDERS) assert.ok(ALL_FILES.some((path) => path.startsWith(folder)), folder);
  assert.ok(withEnding('.md').length >= 3 && withEnding('.sql').length >= 1 && withEnding('.ts').length >= 40, 'Markdown, SQL and TypeScript are all read');
  assert.ok(withEnding('.astro').length >= 5 && withEnding('.css').length >= 1 && withEnding('.mjs').length >= 2 && withEnding('.js').length >= 1, 'pages, styles and scripts are all read');
  // A lone file that is missing fails here by name, when its text is read.
  for (const path of LONE_FILES) assert.ok(textOf(path).length > 0, path);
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

test('no lowercase Cube as a word in the comments of .ts, .mjs and .js files (outside backticks)', () => {
  const scripts = SCRIPT_ENDINGS.flatMap(withEnding);
  assert.deepEqual(
    scripts.filter((path) => !tsPieces(textOf(path)).balanced),
    [],
    'the comment reader follows every file to its end, its braces level',
  );
  assert.deepEqual(
    scripts.flatMap((path) => cubeHits(path, tsComments)),
    [],
  );
});

test('no lowercase Cube as a word in the comments of .css files (outside backticks)', () => {
  assert.deepEqual(
    withEnding('.css').flatMap((path) => cubeHits(path, cssComments)),
    [],
  );
});

test('no lowercase Cube as a word in the text of .astro files: comments, text between tags, quoted attributes and strings', () => {
  assert.deepEqual(
    withEnding('.astro').filter((path) => !astroPieces(textOf(path)).balanced),
    [],
    'the reader follows every page to its end, every tag and brace closed',
  );
  assert.deepEqual(
    withEnding('.astro').flatMap((path) => [...cubeHits(path, astroComments), ...cubeHits(path, astroText, false)]),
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
