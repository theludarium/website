import type { APIRoute } from 'astro';
import { draftsManifest } from '@/lib/drafts/client/manifest';

// The web app manifest of the Cube drafts pages, written once at build. Every value comes from DRAFTS_APP.
// Spec: docs/drafts/PAGES.md section 8.1.
export const GET: APIRoute = () =>
  new Response(JSON.stringify(draftsManifest()), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } });
