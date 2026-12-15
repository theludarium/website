// Step 0 stub (lane A). Reads and writes the link fragment, builds the join, host and screen links, and reads a
// pasted link. The fragment is read once, checked, stored and stripped; `routeHash` never holds a secret.
// Spec: docs/drafts/PAGES.md sections 2.2, 2.3 and 15.
import type { PageKind } from './app.ts';

export type Route = { slug: string | null; view: string | null; pod: string | null };
export type Secrets = { doorKey?: string; doorCode?: string; hostToken?: string };

export function readRoute(hash: string): { route: Route; secrets: Secrets } {
  throw new Error('not built yet');
}

/** Never holds a secret. */
export function routeHash(route: Route): string {
  throw new Error('not built yet');
}

export function joinLink(origin: string, slug: string, key: string): string {
  throw new Error('not built yet');
}

export function hostLink(origin: string, slug: string, token: string): string {
  throw new Error('not built yet');
}

export function screenLink(origin: string, slug: string, key: string, code: string): string {
  throw new Error('not built yet');
}

export function readPasted(text: string, origin: string): { page: PageKind; hash: string } | null {
  throw new Error('not built yet');
}
