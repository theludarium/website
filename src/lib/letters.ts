import type { LettersKey } from '@/lib/config';

// The five Ludarium Letters. Send days are also named in the welcome emails
// (docs/newsletter/letters-welcome-emails.md); change both together.
// Listed in send order, Monday to Friday: the newsletter page shows them this way.
export const LETTERS: { key: LettersKey; title: string; day: string; blurb: string }[] = [
  {
    key: 'design',
    title: 'The Design letter',
    day: 'Monday',
    blurb:
      'Tabletop game design. One design idea worth stealing, one game taken apart to see why it works, a prototyping or playtesting tip, and calls for designers and contests.',
  },
  {
    key: 'tabletop',
    title: 'The Tabletop letter',
    day: 'Tuesday',
    blurb:
      'The games themselves. One game worth trying and who it is for, one hosting or teaching idea, the newest guides, and new free Academy lessons.',
  },
  {
    key: 'cube',
    title: 'The Cube letter',
    day: 'Wednesday',
    blurb:
      'Magic Cube, every week. What\'s new from us, one Cube or creator worth your attention, what moved in the Cube world, and Cube Commonwealth news.',
  },
  {
    key: 'industry',
    title: 'The Industry letter',
    day: 'Thursday',
    blurb:
      'The business of tabletop. The week\'s news and what it means, one number worth knowing, one company or creator doing something smart, and open jobs when we find them.',
  },
  {
    key: 'general',
    title: 'The General letter',
    day: 'Friday',
    blurb:
      'The big picture. One idea about playing together, one game and who it is for, the best of what we published, and the week\'s highlights from the other letters.',
  },
];

/**
 * One-click join: course and offer emails link to /newsletter/joined/<key>/.
 * In Kit, a link-trigger rule per letter matches that exact URL (with these
 * UTM tags), adds the letter's tag and starts its welcome sequence, so a
 * confirmed subscriber joins with one click and no second form. Kit matches
 * the whole URL, so change it here and in the five Kit rules together.
 * Setup: docs/newsletter/KIT-SETUP.md ("One-click join").
 */
export const letterJoinUrl = (key: LettersKey) =>
  `https://theludarium.com/newsletter/joined/${key}/?utm_source=kit&utm_medium=email&utm_campaign=letters&utm_content=join-${key}`;
