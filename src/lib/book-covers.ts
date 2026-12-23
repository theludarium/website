// Front covers for the books in src/lib/books.ts, by slug. Kept apart from books.ts so
// that file stays plain data.
import type { ImageMetadata } from 'astro';
import malaphors from '@/assets/books/malaphors-cover.jpg';
import passport from '@/assets/books/passport-cover.jpg';
import matchLog from '@/assets/books/match-log-cover.jpg';
import teachTheTable from '@/assets/books/teach-the-table-cover.jpg';

export const BOOK_COVERS: Record<string, ImageMetadata> = {
  'well-burn-that-bridge': malaphors,
  'cube-commonwealth-passport': passport,
  'commonwealth-match-log': matchLog,
  'teach-the-table': teachTheTable,
};

/** Alt text that says what is on the cover, not only that it is one. */
export const BOOK_COVER_ALTS: Record<string, string> = {
  'well-burn-that-bridge': "Cover of We'll Burn That Bridge When We Get to It: four friends around a green card table",
  'cube-commonwealth-passport': 'Cover of the Cube Commonwealth Passport, 2027 Edition: a gold cube mark on green, like a passport',
  'commonwealth-match-log':
    'Cover of the Commonwealth Match Log: a gold life total ladder on walnut brown, counting the opponent down from 20 to 0',
  'teach-the-table': 'Cover of Teach the Table by Levi Wilson: one gold hex tile among outlined tiles on deep green',
};
