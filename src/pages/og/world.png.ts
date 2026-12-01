import type { APIRoute } from 'astro';
import { ATLAS } from '@/lib/game-atlas';
import { pngResponse, shareCard } from '@/lib/og';

// The share image for the Game Atlas globe page.
export const GET: APIRoute = async () =>
  pngResponse(await shareCard({ eyebrow: 'The Game Atlas', title: `What does the world play? ${ATLAS.countries.length} countries, ranked with sources` }));
