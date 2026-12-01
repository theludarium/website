import type { APIRoute, GetStaticPaths } from 'astro';
import { ATLAS, type AtlasCountry } from '@/lib/game-atlas';
import { pngResponse, shareCard } from '@/lib/og';

// One share image per Game Atlas country, naming its top traditional and modern games.
const short = (s?: string) => s?.replace(/\s*\(.*?\)\s*/g, ' ').trim();

export const getStaticPaths = (() =>
  ATLAS.countries.map((country) => ({ params: { country: country.slug }, props: { country } }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const { country } = props as { country: AtlasCountry };
  const tops = [short(country.traditional[0]?.name), short(country.modern[0]?.name)].filter(Boolean);
  const title = tops.length === 2 ? `What ${country.name} plays: ${tops[0]}, ${tops[1]}, and more` : `What ${country.name} plays`;
  return pngResponse(await shareCard({ eyebrow: 'The Game Atlas', title }));
};
