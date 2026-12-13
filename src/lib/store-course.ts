// Cube Night for Game Stores: the free six-lesson course for game stores, at
// /cube-as-a-service/course/. One lesson per Cube as a Service module, in
// src/content/store-course/. The course's own copy, the modules and the two closing
// calls to action live in src/lib/cube-as-a-service.ts.
import { getCollection, type CollectionEntry } from 'astro:content';
import { SHOW_DRAFTS } from '@/lib/articles';
import { CUBE_MODULES, cubeLessonMinutes, cubeLessonUrl, type CubeModule } from '@/lib/cube-as-a-service';

export type StoreLesson = CollectionEntry<'storeCourse'>;

/** Every lesson, drafts included, in module order. */
export async function getStoreLessons(): Promise<StoreLesson[]> {
  return (await getCollection('storeCourse')).sort((a, b) => a.data.order - b.data.order);
}

/** Drafts get a page on previews and in local dev, never on the live site. */
export function storeLessonHasPage(lesson: StoreLesson): boolean {
  return SHOW_DRAFTS || !lesson.data.draft;
}

export function storeLessonUrl(lesson: StoreLesson): string {
  return cubeLessonUrl(lesson.id);
}

/** The module a lesson teaches. A lesson whose file name matches no module is a mistake, so it stops the build. */
export function storeLessonModule(lesson: StoreLesson): CubeModule {
  const found = CUBE_MODULES.find((m) => m.lesson === lesson.id);
  if (!found) throw new Error(`store-course: no module in CUBE_MODULES has the lesson "${lesson.id}"`);
  if (found.number !== lesson.data.order) throw new Error(`store-course: "${lesson.id}" is module ${found.number} but its order is ${lesson.data.order}`);
  return found;
}

/** Reading time, counted the way the Academy lessons count it. */
export function storeLessonMinutes(lesson: StoreLesson): number {
  return cubeLessonMinutes(lesson.body ?? '');
}
