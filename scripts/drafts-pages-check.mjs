// Step 0 stub (lane C). The build check for the Cube drafts pages: it reads the built HTML under
// dist/cube-commonwealth/drafts/ and dist/_headers and fails on an inline script, a `data:` asset, an outside
// script, a broken drafts link or a wrong policy. Its pure functions are tested in Node.
// Run: node scripts/drafts-pages-check.mjs [dist]
// Spec: docs/drafts/PAGES.md section 12.2.
import { fileURLToPath } from 'node:url';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.error('drafts-pages-check: not built yet');
  process.exitCode = 1;
}
