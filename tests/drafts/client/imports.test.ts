// The import graph of the Cube drafts pages, read from the source files. R10, light pages: the player entry (and
// the big screen entry once it exists) never reaches the staging, seat-fix or host-words files by static import.
// Pure code under `src/lib/drafts/` never imports browser glue or server code. No entry but the player's holds a
// dynamic import, and the player's only one is the home demo, so a page left open through a deploy never asks for
// a chunk that is gone. Type-only imports are left out: they are erased before the bundle is made.
// Spec: docs/drafts/PAGES.md sections 1.2 (R10), 8.2, 12.1 and 14.
// Run: node --test tests/drafts/client/imports.test.ts
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCRIPTS = 'src/scripts/drafts/';
const LIB = 'src/lib/drafts/';

/** Files the player and screen bundles must never hold (R10). */
const HEAVY = ['stage.ts', 'night.ts', 'fix.ts', 'count.ts', 'seat.ts', 'client/host-text.ts'].map((name) => LIB + name);

/** The page entries. The demo is the lazy chunk, not an entry; `dom.ts` and `net.ts` are shared glue. */
const ENTRIES = ['player.ts', 'host.ts', 'new.ts', 'gallery.ts', 'screen.ts'].map((name) => SCRIPTS + name).filter((path) => existsSync(join(ROOT, path)));
const LIGHT = [SCRIPTS + 'player.ts', SCRIPTS + 'screen.ts'].filter((path) => ENTRIES.includes(path));
const DEMO = SCRIPTS + 'demo.ts';

type Imports = { fixed: string[]; lazy: string[]; typed: string[] };

/** Source with its comments blanked, so an import named in a comment is not counted. */
function noComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, (span) => span.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

/** What a source text imports: by static import, by dynamic import, and for types only. */
function importsOf(code: string): Imports {
  const text = noComments(code);
  const out: Imports = { fixed: [], lazy: [], typed: [] };
  for (const match of text.matchAll(/(?:^|[\n;])\s*(import|export)\s+(type\s+)?(?:([^;'"]*?)\sfrom\s*)?['"]([^'"\n]+)['"]/g)) {
    const [, word, typed, names, target] = match;
    if (word === 'export' && names === undefined) continue;
    (typed ? out.typed : out.fixed).push(target);
  }
  for (const match of text.matchAll(/(?<![\w$.])import\s*\(\s*(?:['"`]([^'"`]+)['"`])?/g)) out.lazy.push(match[1] ?? '?');
  return out;
}

/** A specifier as a path from the repo root, or null for a package or a path that is no file. */
function resolve(from: string, target: string): string | null {
  let base: string;
  if (target.startsWith('@/')) base = join('src', target.slice(2));
  else if (target.startsWith('.')) base = normalize(join(dirname(from), target));
  else return null;
  for (const path of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (existsSync(join(ROOT, path)) && statSync(join(ROOT, path)).isFile()) return path.split('\\').join('/');
  }
  return null;
}

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

/** Every source file an entry reaches by static import, with the path that led to each, and the lazy imports met. */
function reach(entry: string): { files: Map<string, string[]>; lazy: { from: string; target: string | null; raw: string }[] } {
  const files = new Map<string, string[]>([[entry, [entry]]]);
  const lazy: { from: string; target: string | null; raw: string }[] = [];
  const queue = [entry];
  while (queue.length) {
    const path = queue.shift() as string;
    if (!/\.(ts|mjs|js)$/.test(path)) continue;
    const found = importsOf(read(path));
    for (const raw of found.lazy) lazy.push({ from: path, target: raw === '?' ? null : resolve(path, raw), raw });
    for (const target of found.fixed) {
      const next = resolve(path, target);
      if (next === null || files.has(next)) continue;
      files.set(next, [...(files.get(path) as string[]), next]);
      queue.push(next);
    }
  }
  return { files, lazy };
}

/** Every file under a folder, as paths from the repo root. */
function filesUnder(folder: string): string[] {
  return readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = folder + entry.name;
    return entry.isDirectory() ? filesUnder(`${path}/`) : [path];
  });
}

test('the import reader knows each form and skips types and comments', () => {
  const found = importsOf(
    [
      "import { a } from './a.ts';",
      "import type { B } from './b.ts';",
      "import c, { type D } from '@/lib/c';",
      "import './side.css';",
      "export { e } from './e.ts';",
      "export type { F } from './f.ts';",
      'export const g = 1;',
      "// import { h } from './h.ts';",
      "/* import './i.ts'; */",
      'import {',
      '  j,',
      "} from './j.ts';",
      "const k = () => import('./k.ts');",
      "const site = 'https://example.com/'; import { l } from './l.ts';",
    ].join('\n'),
  );
  assert.deepEqual(found.fixed, ['./a.ts', '@/lib/c', './side.css', './e.ts', './j.ts', './l.ts']);
  assert.deepEqual(found.typed, ['./b.ts', './f.ts']);
  assert.deepEqual(found.lazy, ['./k.ts']);
});

test('the heavy files exist, so this test guards real files', () => {
  for (const path of HEAVY) assert.ok(existsSync(join(ROOT, path)), path);
  assert.ok(ENTRIES.includes(SCRIPTS + 'player.ts') && ENTRIES.includes(SCRIPTS + 'host.ts') && ENTRIES.includes(SCRIPTS + 'new.ts') && ENTRIES.includes(SCRIPTS + 'gallery.ts'));
  assert.ok(existsSync(join(ROOT, DEMO)));
});

test('every import in an entry graph resolves to a file', () => {
  for (const entry of [...ENTRIES, DEMO]) {
    for (const path of reach(entry).files.keys()) {
      if (!path.endsWith('.ts')) continue;
      for (const target of importsOf(read(path)).fixed) {
        if (target.startsWith('.') || target.startsWith('@/')) assert.ok(resolve(path, target) !== null, `${path} imports ${target}, which is no file`);
      }
    }
  }
});

test('the player and screen entries never reach the staging, fix or host-words files by static import', () => {
  for (const entry of LIGHT) {
    const { files } = reach(entry);
    for (const heavy of HEAVY) assert.ok(!files.has(heavy), `${entry} reaches ${heavy}: ${(files.get(heavy) ?? []).join(' > ')}`);
  }
});

test('the pages that only read a pod never reach the pod engine, and the create page never reaches the shared views', () => {
  // The bundler keeps a whole module in a shared chunk once any page reaches it, so one import of `readResult` from
  // pod.ts would put the state machine, the pairing and the standings code on every page (section 11.2).
  const engine = ['pod.ts', 'pairing.ts', 'standings.ts'].map((name) => LIB + name);
  for (const path of engine) assert.ok(existsSync(join(ROOT, path)), path);
  for (const entry of [SCRIPTS + 'player.ts', SCRIPTS + 'screen.ts', SCRIPTS + 'new.ts']) {
    const { files } = reach(entry);
    for (const path of engine) assert.ok(!files.has(path), `${entry} reaches ${path}: ${(files.get(path) ?? []).join(' > ')}`);
    assert.ok(files.has(LIB + 'pod-read.ts'), `${entry} reads results and refusals from pod-read.ts`);
  }
  const create = reach(SCRIPTS + 'new.ts').files;
  for (const path of ['client/render-pod.ts', 'words.ts'].map((name) => LIB + name)) {
    assert.ok(!create.has(path), `the create page reaches ${path}: ${(create.get(path) ?? []).join(' > ')}`);
  }
  assert.ok(reach(SCRIPTS + 'host.ts').files.has(LIB + 'pod.ts'), 'the host page is where the pod engine lives');
});

test('the host entry is where the heavy files may live', () => {
  // Not a rule, only a guard on this test: once the host page is built its graph holds the engine, and the walker
  // must be able to see that. Until then the stub reaches none of them.
  const { files } = reach(SCRIPTS + 'host.ts');
  assert.ok(files.size >= 2, 'the host entry imports the shared core');
});

test('nothing under src/lib/drafts/ imports browser glue or server code', () => {
  for (const path of filesUnder(LIB).filter((file) => file.endsWith('.ts'))) {
    const found = importsOf(read(path));
    for (const target of [...found.fixed, ...found.typed, ...found.lazy]) {
      const next = target.startsWith('.') ? normalize(join(dirname(path), target)).split('\\').join('/') : target.replace(/^@\//, 'src/');
      assert.ok(!next.startsWith('src/scripts/') && !next.startsWith('src/server/') && !next.startsWith('functions/'), `${path} imports ${target}`);
      if (path.startsWith(`${LIB}client/`)) assert.ok(!target.startsWith('@/'), `${path} imports ${target}: pure files use relative imports that end in .ts`);
    }
  }
});

test('only render-host.ts, the render-host-*.ts files and host.ts import host-text.ts', () => {
  const hostText = `${LIB}client/host-text.ts`;
  const allowed = new Set([`${LIB}client/render-host.ts`, SCRIPTS + 'host.ts']);
  const hostRender = (path: string): boolean => path.startsWith(`${LIB}client/render-host-`) && path.endsWith('.ts');
  for (const path of [...filesUnder(LIB), ...filesUnder(SCRIPTS)].filter((file) => file.endsWith('.ts'))) {
    const found = importsOf(read(path));
    const hit = [...found.fixed, ...found.lazy].some((target) => resolve(path, target) === hostText);
    if (hit) assert.ok(allowed.has(path) || hostRender(path), `${path} imports host-text.ts`);
  }
});

test('the player entry never reaches a host-*.ts or render-host-*.ts file by static import', () => {
  // M2 adds host-plan.ts, host-fixes.ts, host-links.ts, host-log.ts and their render files. They run the engine
  // or hold host words, so the player page (and its M2 file, render-player-me.ts) must not pull one in.
  const hostFile = /^src\/lib\/drafts\/client\/(host|render-host)-[^/]+\.ts$/;
  const known = filesUnder(`${LIB}client/`).filter((path) => hostFile.test(path));
  for (const name of ['host-plan.ts', 'host-fixes.ts', 'host-links.ts', 'host-log.ts', 'render-host-kit.ts', 'host-now.ts', 'host-text.ts', 'host-engine.ts']) {
    assert.ok(known.includes(`${LIB}client/${name}`), `${name} exists, so this test guards real files`);
  }
  for (const entry of LIGHT) {
    const { files } = reach(entry);
    for (const path of files.keys()) assert.ok(!hostFile.test(path), `${entry} reaches ${path}: ${(files.get(path) ?? []).join(' > ')}`);
  }
});

test('no entry but the player holds a dynamic import, and the player holds at most the demo', () => {
  for (const entry of ENTRIES) {
    const { lazy } = reach(entry);
    const said = lazy.map((item) => `${relative(ROOT, join(ROOT, item.from))} imports ${item.raw}`).join('; ');
    if (entry !== SCRIPTS + 'player.ts') {
      assert.equal(lazy.length, 0, `${entry} has a dynamic import: ${said}`);
      continue;
    }
    assert.ok(lazy.length <= 1, `the player page has ${lazy.length} dynamic imports: ${said}`);
    for (const item of lazy) assert.equal(item.target, DEMO, `the player page's one dynamic import is the demo, found ${said}`);
  }
});

test('nothing reaches the demo by static import', () => {
  for (const entry of ENTRIES) assert.ok(!reach(entry).files.has(DEMO), `${entry} holds the demo by static import`);
});
