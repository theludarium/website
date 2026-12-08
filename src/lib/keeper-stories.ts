// Keeper Stories: the interviews, one per copy (src/content/keeper-stories/).
// Sample stories are built only on previews, like the sample copy in sample.json.
import { getCollection, type CollectionEntry } from 'astro:content';
import { IS_PREVIEW } from '@/lib/env';

export type KeeperStory = CollectionEntry<'keeperStories'>;

export async function getKeeperStories(): Promise<KeeperStory[]> {
  return getCollection('keeperStories', (s) => IS_PREVIEW || !s.data.sample);
}

/** "7:40" or "1:02:05" to seconds. */
export function chapterSeconds(at: string): number {
  return at.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

/** Minutes to an ISO 8601 duration for VideoObject: 31 to "PT31M". */
export const isoMinutes = (minutes: number) => `PT${minutes}M`;
