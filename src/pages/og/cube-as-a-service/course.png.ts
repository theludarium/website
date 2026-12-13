import type { APIRoute } from 'astro';
import { CUBE_COURSE } from '@/lib/cube-as-a-service';
import { pngResponse, shareCard } from '@/lib/og';

// Share image for the free course's home page.
export const GET: APIRoute = async () =>
  pngResponse(await shareCard({ eyebrow: 'Cube as a Service · Free course for game stores', title: CUBE_COURSE.title }));
