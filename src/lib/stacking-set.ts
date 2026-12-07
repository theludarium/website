// The Ludarium stacking set: a Bandu-style balance and bidding game readers build themselves.
// Free paper templates come from the Kit offer KIT_OFFER_FORMS['stacking-set']; the maker
// pack is free for an email address (src/lib/downloads.ts). Sources and builds: tools/print-and-play/stacking-set/
// (build.mjs for the free PDF, maker.mjs for the maker pack zip). Page: /stacking-set/.

export const MAKER_PACK = {
  // Was Lemon Squeezy product 1538340 until 2026-12-07; free for an email address since.
  name: 'Stacking Set Maker Pack',
  eyebrow: 'Laser, CNC, and 3D print files',
  blurb: 'SVG and DXF files for all 24 pieces, STL files for 30, and giant yard-set patterns. One zip file.',
  download: '/downloads/stacking-set-maker-pack/',
  alt: 'The Stacking Set Maker Pack: a row of wooden piece outlines with the labels Laser SVG, CNC DXF, 3D print STL, and Giant yard set',
} as const;

// The series, in reading order.
export const STACKING_GUIDES = [
  { href: '/articles/make-your-own-bandu-game/', title: 'How to Make Your Own Bandu Game', line: 'What the game is and three ways to get a set.' },
  { href: '/articles/how-to-play-bandu/', title: 'How to Play Bandu', line: 'The rules, the bidding, and variants for every table.' },
  { href: '/articles/build-a-bandu-style-stacking-set/', title: 'Build a Bandu-Style Stacking Set', line: 'The shop build, from one board to a finished set.' },
  { href: '/articles/no-saw-diy-stacking-game/', title: 'Make a Stacking Game With No Saw', line: 'Craft-store shapes, glue, and sandpaper.' },
  { href: '/articles/design-stacking-game-pieces/', title: 'Design Your Own Stacking Pieces', line: 'What makes a piece nasty, and how to balance a set.' },
  { href: '/articles/giant-yard-stacking-game/', title: 'Make a Giant Yard Stacking Game', line: 'Three times the size, for parties and picnics.' },
] as const;

// Reader gallery. Readers email photos to hello@theludarium.com with their first name, city,
// and permission to share. Add each approved photo to src/assets/stacking-set/gallery/<file>
// and an entry here. Show first name and city only.
export interface GalleryEntry {
  file: string; // file name in src/assets/stacking-set/gallery/
  name: string; // first name only
  city: string;
  caption: string;
  alt: string;
}
export const STACKING_GALLERY: GalleryEntry[] = [];
