// Step 0 stub (lane B). The local practice night: it plays a whole Cube draft night against the local server.
// Run: node scripts/drafts-local-night.mjs
// Spec: docs/drafts/PAGES.md section 12.3.
import { fileURLToPath } from 'node:url';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.error('drafts-local-night: not built yet');
  process.exitCode = 1;
}
