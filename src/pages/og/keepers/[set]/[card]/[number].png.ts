import type { APIRoute, GetStaticPaths } from 'astro';
import { COPIES, cardById, formatSerial, keeperBy, type Card, type Copy } from '@/lib/keepers';
import { keeperShareCard, pngResponse } from '@/lib/og';

// One share image per copy page: the card, its number, and its Keeper.
export const getStaticPaths = (() =>
  COPIES.flatMap((copy) => {
    const card = cardById(copy.card);
    return card ? [{ params: { set: card.setSlug, card: card.slug, number: String(copy.serial) }, props: { card, copy } }] : [];
  })) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const { card, copy } = props as { card: Card; copy: Copy };
  return pngResponse(
    await keeperShareCard({
      cardName: card.name,
      serial: formatSerial(copy.serial, card.run),
      keeperName: keeperBy(copy.keeper)?.name,
      imageUrl: card.image?.normal,
    }),
  );
};
