import type { APIRoute, GetStaticPaths } from 'astro';
import { CUBE_COURSE } from '@/lib/cube-as-a-service';
import { pngResponse, shareCard } from '@/lib/og';
import { getStoreLessons, storeLessonHasPage } from '@/lib/store-course';

// One share image per lesson of Cube Night for Game Stores.
export const getStaticPaths = (async () => {
  const all = await getStoreLessons();
  return all.filter(storeLessonHasPage).map((lesson) => ({
    params: { lesson: lesson.id },
    props: { eyebrow: `${CUBE_COURSE.title} · Lesson ${lesson.data.order}`, title: lesson.data.title },
  }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const { eyebrow, title } = props as { eyebrow: string; title: string };
  return pngResponse(await shareCard({ eyebrow, title }));
};
