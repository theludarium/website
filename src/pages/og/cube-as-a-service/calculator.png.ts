import type { APIRoute } from 'astro';
import { pngResponse, shareCard } from '@/lib/og';

// Share image for the Cube Night Profit Calculator.
export const GET: APIRoute = async () =>
  pngResponse(await shareCard({ eyebrow: 'Cube as a Service · Free tool for game stores', title: 'Cube Night Profit Calculator' }));
