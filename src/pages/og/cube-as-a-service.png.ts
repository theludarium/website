import type { APIRoute } from 'astro';
import { pngResponse, shareCard } from '@/lib/og';

// Share image for the Cube as a Service page.
export const GET: APIRoute = async () =>
  pngResponse(await shareCard({ eyebrow: 'Cube as a Service · For game stores', title: 'A Cube night your store owns.' }));
