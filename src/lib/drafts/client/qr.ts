// Step 0 stub (lane H). Our own small QR encoder, proven bit for bit against a reference encoder in its test.
// Spec: docs/drafts/PAGES.md sections 9 and 15.
import type { Safe } from './html.ts';

/** Throws RangeError past 213 bytes. */
export function qrMatrix(text: string, opts?: { mask?: number }): { size: number; version: number; mask: number; dark: Uint8Array } {
  throw new Error('not built yet');
}

export function qrSvg(text: string, opts: { label: string; quiet?: number }): Safe {
  throw new Error('not built yet');
}
