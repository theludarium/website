// A markup checker for the accessibility pass (not a test file): it reads the markup a render made and names what
// a screen reader or a keyboard would trip on. Text in, sentences out. It scans tags by hand, with no DOM library,
// so it runs in plain Node. Feed it every part of one paint joined together, since ids and the things that point at
// them may sit in different parts. Spec: docs/drafts/PAGES.md section 11.1.
//
// What it holds:
//   - every <button> has words or an aria-label
//   - every <input>, <select> and <textarea> has a <label for>, a wrapping <label>, or an aria-label
//   - every <img> has an alt
//   - every <svg> is aria-hidden (itself or through a parent), or is role="img" with a label
//   - every <table> has a <caption> and <th> cells
//   - no positive tabindex
//   - aria-describedby, aria-labelledby, aria-controls and <label for> point at an id in the markup or in the shell
//   - ids are unique within one paint, and none repeats a shell id
//   - role="timer" carries aria-live="off"; role="switch" carries aria-checked
//   - a link has an href and words
//   - no click target is a div or a span: data-act sits only on a real control

/** Ids the page shells hold, which a render may point at and must not repeat. Kept equal to the shells by a11y.test.ts. */
export const SHELL_IDS: readonly string[] = ['dr-main', 'dr-hero-glow'];

/** The tags that may carry `data-act`. */
export const ACT_TAGS: readonly string[] = ['button', 'a', 'input', 'select', 'textarea', 'summary'];

type Node = { tag: string; attrs: Map<string, string>; kids: (Node | string)[]; parent: Node | null };

const VOID = new Set(['input', 'img', 'br', 'hr', 'meta', 'link', 'source', 'wbr', 'col', 'area', 'base', 'embed', 'track']);
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
const ATTR = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function readAttrs(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of text.matchAll(ATTR)) {
    const name = match[1].toLowerCase();
    if (!out.has(name)) out.set(name, match[2] ?? match[3] ?? match[4] ?? '');
  }
  return out;
}

/** The markup as a tree. An end tag closes the nearest open tag of its name; a stray one is dropped. */
function parse(markup: string): Node {
  const root: Node = { tag: '#root', attrs: new Map(), kids: [], parent: null };
  let at = root;
  let last = 0;
  for (const match of markup.matchAll(TAG)) {
    const index = match.index ?? 0;
    if (index > last) at.kids.push(markup.slice(last, index));
    last = index + match[0].length;
    const tag = match[2].toLowerCase();
    if (match[1] === '/') {
      let open: Node | null = at;
      while (open !== null && open.tag !== tag) open = open.parent;
      if (open !== null && open.parent !== null) at = open.parent;
      continue;
    }
    const rest = match[3];
    const selfClosed = /\/\s*$/.test(rest);
    const node: Node = { tag, attrs: readAttrs(selfClosed ? rest.replace(/\/\s*$/, '') : rest), kids: [], parent: at };
    at.kids.push(node);
    if (!selfClosed && !VOID.has(tag)) at = node;
  }
  if (last < markup.length) at.kids.push(markup.slice(last));
  return root;
}

function walk(node: Node, visit: (node: Node) => void): void {
  for (const kid of node.kids) {
    if (typeof kid === 'string') continue;
    visit(kid);
    walk(kid, visit);
  }
}

const hiddenSelf = (node: Node): boolean => node.attrs.get('aria-hidden') === 'true' || node.attrs.has('hidden');

function hidden(node: Node): boolean {
  for (let up: Node | null = node; up !== null; up = up.parent) if (hiddenSelf(up)) return true;
  return false;
}

/** The words a screen reader gets from inside a node: text, labels and alt text, with hidden branches left out. */
function wordsIn(node: Node): string {
  let out = '';
  for (const kid of node.kids) {
    if (typeof kid === 'string') {
      out += kid;
      continue;
    }
    if (hiddenSelf(kid)) continue;
    const label = kid.attrs.get('aria-label') ?? '';
    if (label.trim() !== '') out += ` ${label} `;
    else if (kid.tag === 'img') out += ` ${kid.attrs.get('alt') ?? ''} `;
    else out += wordsIn(kid);
  }
  return out.replace(/&nbsp;|&#160;/g, ' ');
}

const has = (node: Node, name: string): boolean => (node.attrs.get(name) ?? '').trim() !== '';
const inside = (node: Node, tag: string): boolean => {
  for (let up = node.parent; up !== null; up = up.parent) if (up.tag === tag) return true;
  return false;
};
const find = (node: Node, tag: string): boolean => {
  let found = false;
  walk(node, (kid) => {
    if (kid.tag === tag) found = true;
  });
  return found;
};

/** A short picture of a tag for a fault line: '<button class="dr-quiet" data-act="tab">'. */
function show(node: Node): string {
  const keep = ['id', 'class', 'type', 'role', 'data-act', 'data-field', 'href', 'for']
    .filter((name) => node.attrs.has(name))
    .map((name) => `${name}="${(node.attrs.get(name) ?? '').slice(0, 60)}"`);
  return `<${[node.tag, ...keep].join(' ')}>`;
}

/** One sentence per fault; empty when the markup passes. */
export function a11yFaults(markup: string): string[] {
  const faults: string[] = [];
  const root = parse(String(markup ?? ''));
  const nodes: Node[] = [];
  walk(root, (node) => nodes.push(node));

  const ids = new Map<string, number>();
  for (const node of nodes) {
    const id = node.attrs.get('id');
    if (id === undefined) continue;
    if (id.trim() === '') faults.push(`${show(node)} has an empty id.`);
    else ids.set(id, (ids.get(id) ?? 0) + 1);
  }
  for (const [id, times] of ids) {
    if (times > 1) faults.push(`The id "${id}" is used ${times} times in one paint.`);
    if (SHELL_IDS.includes(id)) faults.push(`The id "${id}" belongs to the page shell and a render repeats it.`);
  }
  const known = (id: string): boolean => ids.has(id) || SHELL_IDS.includes(id);
  const labelled = new Set(nodes.filter((node) => node.tag === 'label' && has(node, 'for') && wordsIn(node).trim() !== '').map((node) => node.attrs.get('for') as string));

  for (const node of nodes) {
    const { tag, attrs } = node;
    const role = attrs.get('role') ?? '';
    const named = has(node, 'aria-label') || has(node, 'aria-labelledby');

    if (tag === 'button' && !named && wordsIn(node).trim() === '') faults.push(`${show(node)} has no words and no aria-label.`);

    if ((tag === 'input' && attrs.get('type') !== 'hidden') || tag === 'select' || tag === 'textarea') {
      const id = attrs.get('id') ?? '';
      const byLabel = (id !== '' && labelled.has(id)) || inside(node, 'label');
      if (!named && !byLabel) faults.push(`${show(node)} has no label.`);
    }

    if (tag === 'img' && !attrs.has('alt')) faults.push(`${show(node)} has no alt.`);

    if (tag === 'svg' && !inside(node, 'svg') && !hidden(node)) {
      if (role !== 'img') faults.push(`${show(node)} is neither aria-hidden nor role="img".`);
      else if (!named && !find(node, 'title')) faults.push(`${show(node)} is role="img" with no label.`);
    }

    if (tag === 'table') {
      if (!node.kids.some((kid) => typeof kid !== 'string' && kid.tag === 'caption' && wordsIn(kid).trim() !== '')) faults.push(`${show(node)} has no caption.`);
      if (!find(node, 'th')) faults.push(`${show(node)} has no header cells.`);
    }

    const tabindex = attrs.get('tabindex');
    if (tabindex !== undefined && Number(tabindex) > 0) faults.push(`${show(node)} has a positive tabindex.`);

    for (const name of ['aria-describedby', 'aria-labelledby', 'aria-controls']) {
      const value = attrs.get(name);
      if (value === undefined) continue;
      const refs = value.split(/\s+/).filter((ref) => ref !== '');
      if (refs.length === 0) faults.push(`${show(node)} has an empty ${name}.`);
      for (const ref of refs) if (!known(ref)) faults.push(`${show(node)} points at "${ref}" with ${name}, and no such id is on the page.`);
    }
    if (tag === 'label' && attrs.has('for') && !known(attrs.get('for') ?? '')) faults.push(`${show(node)} is for "${attrs.get('for')}", and no such id is on the page.`);

    if (role === 'timer' && attrs.get('aria-live') !== 'off') faults.push(`${show(node)} is a timer without aria-live="off".`);
    if (role === 'switch' && !['true', 'false'].includes(attrs.get('aria-checked') ?? '')) faults.push(`${show(node)} is a switch without aria-checked.`);

    if (tag === 'a') {
      if (!has(node, 'href')) faults.push(`${show(node)} is a link with no href.`);
      if (!named && wordsIn(node).trim() === '') faults.push(`${show(node)} is a link with no words.`);
    }

    if (attrs.has('data-act') && !ACT_TAGS.includes(tag)) faults.push(`${show(node)} carries data-act and is not a real control.`);
    if (['button', 'link', 'checkbox', 'switch', 'tab'].includes(role) && ['div', 'span', 'li', 'p', 'td'].includes(tag)) faults.push(`${show(node)} plays a control with role="${role}" and is not one.`);
  }
  return faults;
}
