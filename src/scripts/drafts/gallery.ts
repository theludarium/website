// Step 0 stub (lane E). The gallery entry: a moment picker, a viewer picker, a theme switch, both renders and the QR check. It opens no session.
// It imports the shared core for real, so the bundler keeps this entry in its own file and never inlines it into
// the page, where the Content Security Policy would block it (section 7.2).
// Spec: docs/drafts/PAGES.md sections 7.2, 14 and 15.
import { DRAFTS_APP, PAGES } from '@/lib/drafts/client/app';

const root = document.querySelector<HTMLElement>('[data-drafts-root]');
if (root) {
  // Not built yet: mark the shell so a builder can see that the entry loaded.
  root.dataset.entry = 'gallery';
  root.dataset.scope = DRAFTS_APP.scope;
  root.dataset.page = PAGES.gallery;
}
