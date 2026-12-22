// The escaping template of the Cube drafts pages (rule R8): every string reaches the page through `html`, which
// escapes it. A value passes unescaped only when `html` or `raw` made it in this module. A plain object shaped like
// `{ html: '...' }`, such as one read from a snapshot, is text like any other. Spec: docs/drafts/PAGES.md sections
// 7.3 and 15.

export type Safe = { readonly html: string };

/** The one maker of safe values. It is not exported, so nothing outside this file can forge one. */
class SafeHtml {
  readonly html: string;
  constructor(text: string) {
    this.html = text;
  }
  /** A safe value dropped into a plain string by mistake still shows its markup, never "[object Object]". */
  toString(): string {
    return this.html;
  }
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const UNSAFE = /[&<>"']/g;

/** The five characters that can end a text node or a quoted attribute, as entities. */
function escapeText(text: string): string {
  return text.replace(UNSAFE, (char) => ESCAPES[char]);
}

/** One value as markup. Arrays are joined with nothing between; null, undefined and false are dropped. */
function show(value: unknown): string {
  if (value instanceof SafeHtml) return value.html;
  if (value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return value.map(show).join('');
  if (typeof value === 'string') return escapeText(value);
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') return String(value);
  // Anything else is a mistake in a view. It still comes out as escaped text, never as markup.
  let text = '';
  try {
    text = String(value);
  } catch {
    text = '';
  }
  return escapeText(text);
}

/**
 * Escapes every value that is not Safe; joins arrays; drops null, undefined and false. Write attribute values in
 * double or single quotes: both quote marks are escaped, so a value can never close its attribute.
 */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Safe {
  let out = strings[0] ?? '';
  for (let i = 0; i < values.length; i += 1) out += show(values[i]) + (strings[i + 1] ?? '');
  return new SafeHtml(out);
}

/** Only for string literals written in this repo. */
export function raw(trusted: string): Safe {
  return new SafeHtml(String(trusted));
}

const NAMED: Readonly<Record<string, string>> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };

/**
 * A test helper: the text with its tags off. Each tag becomes a space, runs of white space become one space, and
 * the five entities turn back into their characters, so a test can look for a whole sentence.
 */
export function plain(safe: Safe): string {
  return safe.html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/&(?:lt|gt|quot|#39|amp);/g, (entity) => NAMED[entity]);
}
