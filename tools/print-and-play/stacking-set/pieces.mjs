// The Ludarium stacking set: our own piece designs for a Bandu-style balance game.
// These are original shapes, not measured copies of Bandu or Bausack pieces.
//
// Units are inches. `path` is the piece's profile as an SVG path, origin top-left, y down.
// Profile pieces are traced onto 3/4 inch board (a 1x4 is 3/4 x 3 1/2 inches) and cut out,
// so every profile fits within 3 1/2 inches in one direction. `w` and `h` are the profile's
// bounding box. Difficulty: easy, tricky, nasty.

export const STOCK = {
  board: '1x4 board (3/4 x 3 1/2 inches actual), about 8 feet of poplar, pine, or basswood',
  base: '2x4 offcut (1 1/2 x 3 1/2 inches actual)',
  dowel1: '1 inch dowel',
  dowel15: '1 1/2 inch dowel',
};

export const BASE = {
  id: 'base',
  name: 'Base block',
  w: 3.5,
  h: 3.5,
  path: 'M0 0 H3.5 V3.5 H0 Z',
  stock: 'Cut a 3 1/2 inch length of 2x4, so the top is 3 1/2 inches square. One per player.',
  difficulty: 'easy',
};

export const PIECES = [
  // Easy: flat tops and wide bottoms. They build a tower up.
  { id: 'brick', name: 'Brick', difficulty: 'easy', w: 3, h: 1.5, path: 'M0 0 H3 V1.5 H0 Z' },
  { id: 'plank', name: 'Plank', difficulty: 'easy', w: 5, h: 1, path: 'M0 0 H5 V1 H0 Z' },
  { id: 'square', name: 'Square', difficulty: 'easy', w: 2, h: 2, path: 'M0 0 H2 V2 H0 Z' },
  { id: 'stairs', name: 'Stairs', difficulty: 'easy', w: 3, h: 2, path: 'M0 2 H3 V0 H2 V0.67 H1 V1.33 H0 Z' },
  { id: 'bridge', name: 'Bridge', difficulty: 'easy', w: 4, h: 1.75, path: 'M0 0 H4 V1.75 H2.9 A0.9 0.9 0 0 0 1.1 1.75 H0 Z' },
  { id: 'trapezoid', name: 'Trapezoid', difficulty: 'easy', w: 3, h: 1.75, path: 'M0 1.75 H3 L2.25 0 H0.75 Z' },

  // Tricky: a slope, a point, or a small footprint. Fine one way up, trouble the other.
  { id: 'tee', name: 'Tee', difficulty: 'tricky', w: 3, h: 2.5, path: 'M0 0 H3 V0.75 H1.875 V2.5 H1.125 V0.75 H0 Z' },
  { id: 'wedge', name: 'Wedge', difficulty: 'tricky', w: 3, h: 2, path: 'M0 0 V2 H3 Z' },
  { id: 'roof', name: 'Roof', difficulty: 'tricky', w: 3, h: 2, path: 'M0 2 H3 L1.5 0 Z' },
  { id: 'half-moon', name: 'Half moon', difficulty: 'tricky', w: 3, h: 1.5, path: 'M0 1.5 A1.5 1.5 0 0 1 3 1.5 Z' },
  { id: 'zigzag', name: 'Zigzag', difficulty: 'tricky', w: 3, h: 2.25, path: 'M0 0 H1.75 V0.75 H3 V2.25 H1.25 V1.5 H0 Z' },
  { id: 'plus', name: 'Plus', difficulty: 'tricky', w: 2.5, h: 2.5, path: 'M0.875 0 H1.625 V0.875 H2.5 V1.625 H1.625 V2.5 H0.875 V1.625 H0 V0.875 H0.875 Z' },
  { id: 'ell', name: 'Ell', difficulty: 'tricky', w: 2.5, h: 2.75, path: 'M0 0 H0.75 V2 H2.5 V2.75 H0 Z' },
  { id: 'wheel', name: 'Wheel', difficulty: 'tricky', w: 2.5, h: 2.5, path: 'M0 1.25 A1.25 1.25 0 1 0 2.5 1.25 A1.25 1.25 0 1 0 0 1.25 Z' },
  {
    id: 'ring',
    name: 'Ring',
    difficulty: 'tricky',
    w: 2.5,
    h: 2.5,
    path: 'M0 1.25 A1.25 1.25 0 1 0 2.5 1.25 A1.25 1.25 0 1 0 0 1.25 Z M0.625 1.25 A0.625 0.625 0 1 1 1.875 1.25 A0.625 0.625 0 1 1 0.625 1.25 Z',
    note: 'Drill the hole with a 1 1/4 inch Forstner or spade bit before cutting the outside.',
  },
  {
    id: 'wave',
    name: 'Wave',
    difficulty: 'tricky',
    w: 4,
    h: 1.5,
    path: 'M0 1.5 V0.6 C0.5 0 1 0 1.333 0.6 C1.667 1.2 2.333 1.2 2.667 0.6 C3 0 3.5 0 4 0.6 V1.5 Z',
  },

  // Nasty: points, curves, and narrow waists. These are what you bid to avoid.
  { id: 'fir-tree', name: 'Fir tree', difficulty: 'nasty', w: 2.5, h: 3.5, path: 'M1 3.5 H1.5 V3 H2.5 L1.75 2 H2.2 L1.5 1 H1.85 L1.25 0 L0.65 1 H1 L0.3 2 H0.75 L0 3 H1 Z' },
  { id: 'crescent', name: 'Crescent', difficulty: 'nasty', w: 1.5, h: 3, path: 'M1.5 0 A1.5 1.5 0 0 0 1.5 3 A0.9 1.5 0 0 1 1.5 0 Z' },
  { id: 'spike', name: 'Spike', difficulty: 'nasty', w: 1, h: 3.5, path: 'M0 3.5 H1 L0.5 0 Z' },
  {
    id: 'hook',
    name: 'Hook',
    difficulty: 'nasty',
    w: 2.5,
    h: 3,
    path: 'M0 0 H0.75 V1.75 A0.5 0.5 0 0 0 1.75 1.75 V1.25 H2.5 V1.75 A1.25 1.25 0 0 1 0 1.75 Z',
  },
  { id: 'bolt', name: 'Bolt', difficulty: 'nasty', w: 2.4, h: 3.5, path: 'M1.2 0 H2.4 L1.6 1.3 H2.4 L0.6 3.5 L1.1 1.9 H0.3 Z' },
  { id: 'hourglass', name: 'Hourglass', difficulty: 'nasty', w: 1.5, h: 3, path: 'M0 0 H1.5 L0.95 1.5 L1.5 3 H0 L0.55 1.5 Z' },
  { id: 'rocker', name: 'Rocker', difficulty: 'nasty', w: 3, h: 1, path: 'M0 0 H3 V0.4 A2.2 2.2 0 0 1 0 0.4 Z' },
  { id: 'diamond', name: 'Diamond', difficulty: 'nasty', w: 2, h: 3, path: 'M1 0 L2 1.5 L1 3 L0 1.5 Z' },
];

// Round pieces: no template, cut from dowel or bought at a craft store.
export const ROUND = [
  { id: 'column', name: 'Column', difficulty: 'tricky', how: 'A 3 inch length of 1 inch dowel. Stands tall on a small circle.' },
  { id: 'drum', name: 'Drum', difficulty: 'easy', how: 'A 1 inch slice of 1 1/2 inch dowel. Flat both ends.' },
  { id: 'cube', name: 'Cube', difficulty: 'easy', how: 'A 1 1/2 inch cube cut from a 2x4 offcut.' },
  { id: 'ball', name: 'Ball', difficulty: 'nasty', how: 'A 1 1/4 inch unfinished wood ball from a craft store.' },
  { id: 'egg', name: 'Egg', difficulty: 'nasty', how: 'An unfinished wooden egg, about 2 1/2 inches tall, from a craft store.' },
];

export const DIFFICULTY = {
  easy: { label: 'Easy', dots: 1, blurb: 'Flat top, wide bottom. Builds the tower up.' },
  tricky: { label: 'Tricky', dots: 2, blurb: 'A slope, a point, or a small footprint. Fine one way up.' },
  nasty: { label: 'Nasty', dots: 3, blurb: 'Points, curves, narrow waists. The pieces you bid to avoid.' },
};
