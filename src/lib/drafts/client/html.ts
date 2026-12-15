// Step 0 stub (lane A). The escaping template: every string reaches the page through `html`, which escapes it.
// Spec: docs/drafts/PAGES.md sections 7.3 and 15.

export type Safe = { readonly html: string };

/** Escapes every value that is not Safe; joins arrays; drops null, undefined and false. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Safe {
  throw new Error('not built yet');
}

/** Only for string literals written in this repo. */
export function raw(trusted: string): Safe {
  throw new Error('not built yet');
}

/** A test helper: the text with its tags off. */
export function plain(safe: Safe): string {
  throw new Error('not built yet');
}
