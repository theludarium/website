// Two small shared views that the create page needs without the rest of render-pod.ts: the owner line of a Cube
// and the QR card. They live apart so the create page's bundle does not carry the table picture, the pairings,
// the standings and the words that render-pod.ts holds. render-pod.ts exports both again.
// Pure: every string goes through the `html` template. Classes live in src/styles/drafts/pod.css.
// Spec: docs/drafts/PAGES.md sections 5.5 and 11.2.
import { html } from './html.ts';
import type { Safe } from './html.ts';

/** "Fen's Cube", or empty with no owner. */
export function ownerLine(owner: string): string {
  const name = typeof owner === 'string' ? owner.trim() : '';
  return name === '' ? '' : `${name}'s Cube`;
}

/** Always a light card with dark modules, in both themes, with the typed code beside the QR. */
export function qrCard(svg: Safe, opts: { code: string | null; caption: string }): Safe {
  return html`<figure class="dr-pod-qr"><div class="dr-pod-qr__code">${svg}</div>${opts.code === null ? null : html`<p class="dr-code dr-pod-qr__typed">${opts.code}</p>`}<figcaption class="dr-pod-qr__caption">${opts.caption}</figcaption></figure>`;
}
