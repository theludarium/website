// The Game Atlas: what lies past the globe.
//
// Zooming out past the smallest Earth keeps going into space. Each stop is a
// world that drifts in from the edge, holds while its card shows, then shrinks
// toward the vanishing point as the next one arrives. `t` is how far past the
// globe's normal minimum zoom the viewer has gone, in log-zoom units.

export interface Stop {
  id: string;
  eyebrow: string;
  title: string;
  text: string;
  size: number; // share of the short side at rest
  cta?: { href: string; label: string };
}

export const STOPS: Stop[] = [
  { id: 'moon', eyebrow: 'The Moon', title: 'Future Lunar Ludarium Lounge', text: "Gravity here is about a sixth of Earth's, so every dice roll takes its time landing.", size: 0.15 },
  { id: 'mars', eyebrow: 'Mars', title: 'Future Mars Ludarium Lounge', text: 'A day on Mars runs about 40 minutes longer than ours. That is time for one more round.', size: 0.17 },
  { id: 'jupiter', eyebrow: 'Jupiter', title: 'Future Jupiter Ludarium Lounge', text: 'A day on Jupiter lasts under 10 hours, so game night starts early.', size: 0.24 },
  { id: 'saturn', eyebrow: 'Saturn', title: 'Future Saturn Ludarium Lounge', text: 'Saturn is less dense than water, so the whole lounge practically floats.', size: 0.17 },
  { id: 'uranus', eyebrow: 'Uranus', title: 'Future Uranus Ludarium Lounge', text: 'Uranus spins tipped on its side, so every table here leans a little. And yes, we have heard every joke about the seating.', size: 0.18 },
  { id: 'neptune', eyebrow: 'Neptune', title: 'Future Neptune Ludarium Lounge', text: 'One year on Neptune lasts about 165 Earth years. Long enough to finish the campaign.', size: 0.18 },
  { id: 'venus', eyebrow: 'Venus', title: 'Future Venus Ludarium Lounge', text: 'A day on Venus is longer than its year. Game night has never gone later.', size: 0.18 },
  { id: 'mercury', eyebrow: 'Mercury', title: 'Future Mercury Ludarium Lounge', text: 'A year on Mercury lasts 88 Earth days, so birthday game night comes around four times as often.', size: 0.13 },
  {
    id: 'sun',
    eyebrow: 'End of the line',
    title: 'The first Ludarium Lounge is coming to Indianapolis',
    text: 'That is every planet. For now, the real table is back on Earth.',
    size: 0.3,
    cta: { href: '/lounges/indianapolis/', label: 'Join the Indianapolis waitlist' },
  },
];

// Log-zoom distance between stops, and how far the journey runs.
export const SEG = 0.9;
export const SPACE_END = SEG * STOPS.length + 0.2;

// Short names for the "next stop" line between worlds.
export const PLACES = ['the Moon', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Venus', 'Mercury', 'the Sun'];

// The next stop ahead at `t` (used between stops).
export function nextStop(t: number): number {
  return Math.min(STOPS.length - 1, Math.max(0, Math.floor(t / SEG + 0.34)));
}

// The stop whose card should show at `t`, or -1 between stops.
export function stopAt(t: number): number {
  const k = Math.round(t / SEG) - 1;
  if (k < 0 || k >= STOPS.length) return -1;
  return Math.abs(t / SEG - (k + 1)) < 0.34 ? k : -1;
}

const smooth = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

// A fixed star field, spread in log radius so it can stream inward forever.
const STARS = Array.from({ length: 220 }, (_, i) => {
  const r = fract(Math.sin(i * 12.9898) * 43758.5453);
  const a = fract(Math.sin(i * 78.233) * 12345.6789) * Math.PI * 2;
  const s = fract(Math.sin(i * 39.425) * 24634.6345);
  return { u: r, a, size: 0.5 + s * 1.3, tw: s };
});
function fract(x: number) {
  return x - Math.floor(x);
}

export interface Layout {
  width: number;
  height: number;
  cx: number; // the vanishing point (where Earth sits)
  cy: number;
  wide: boolean; // card beside the world rather than under it
}

// Where stop k rests on screen.
export function restFor(k: number, L: Layout): { x: number; y: number } {
  if (!L.wide) return { x: L.width / 2, y: L.height * 0.4 };
  const left = k % 2 === 0;
  return { x: L.width * (left ? 0.3 : 0.7), y: L.height * 0.48 };
}

// Background and every world in view. Call before drawing Earth's dots.
export function drawSpaceBackdrop(ctx: CanvasRenderingContext2D, t: number, L: Layout) {
  const a = smooth(clamp01(t / 0.55));
  if (a <= 0) return;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = '#100c09';
  roundRect(ctx, 0, 0, L.width, L.height, 24);
  ctx.fill();
  ctx.clip();
  // Stars stream toward the vanishing point as the view pulls back.
  const maxR = Math.hypot(L.width, L.height) * 0.62;
  for (const s of STARS) {
    const p = fract(s.u - t * 0.28);
    const r = maxR * Math.exp(-3.2 * (1 - p));
    const x = L.cx + Math.cos(s.a) * r;
    const y = L.cy + Math.sin(s.a) * r * 0.8;
    if (x < 0 || x > L.width || y < 0 || y > L.height) continue;
    ctx.globalAlpha = a * clamp01(p * 3) * (0.45 + s.tw * 0.55);
    ctx.fillStyle = '#f6efe3';
    ctx.beginPath();
    ctx.arc(x, y, s.size * (0.6 + p * 0.6), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawSpaceWorlds(ctx: CanvasRenderingContext2D, t: number, L: Layout) {
  if (t <= 0) return;
  const short = Math.min(L.width, L.height);
  for (let k = 0; k < STOPS.length; k++) {
    const d = (t - SEG * (k + 1)) / SEG; // -1 arriving, 0 at rest, 1 gone
    if (d <= -1 || d >= 1) continue;
    const rest = restFor(k, L);
    const R0 = short * STOPS[k].size;
    let x: number, y: number, R: number, alpha: number;
    if (d < 0) {
      // Arriving from beyond the edge, a little larger than at rest.
      const e = smooth(-d);
      let dx = rest.x - L.cx;
      let dy = rest.y - L.cy;
      const len = Math.hypot(dx, dy) || 1;
      if (len < 2) {
        dx = 0;
        dy = -1;
      } else {
        dx /= len;
        dy /= len;
      }
      const far = Math.hypot(L.width, L.height) * 0.75;
      x = rest.x + dx * far * e;
      y = rest.y + dy * far * e;
      R = R0 * (1 + 0.7 * e);
      alpha = 1;
    } else {
      // Shrinking toward the vanishing point.
      const e = smooth(d);
      x = rest.x + (L.cx - rest.x) * e;
      y = rest.y + (L.cy - rest.y) * e;
      R = R0 * (1 - 0.88 * e);
      alpha = 1 - e;
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    PAINT[STOPS[k].id](ctx, x, y, R);
    ctx.restore();
  }
}

// ---- The worlds, painted in a few strokes each. Light comes from the upper left.

type Painter = (ctx: CanvasRenderingContext2D, x: number, y: number, R: number) => void;

function ball(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, light: string, dark: string) {
  const g = ctx.createRadialGradient(x - R * 0.4, y - R * 0.45, R * 0.1, x, y, R * 1.05);
  g.addColorStop(0, light);
  g.addColorStop(1, dark);
  ctx.beginPath();
  ctx.arc(x, y, R, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
}

function shade(ctx: CanvasRenderingContext2D, x: number, y: number, R: number) {
  // A soft terminator on the lower right, so every world reads as a sphere.
  const g = ctx.createRadialGradient(x - R * 0.5, y - R * 0.5, R * 0.6, x - R * 0.2, y - R * 0.2, R * 1.6);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.beginPath();
  ctx.arc(x, y, R, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
}

function clipBall(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, body: () => void) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, R, 0, Math.PI * 2);
  ctx.clip();
  body();
  ctx.restore();
}

function craters(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, color: string, spots: number[][]) {
  ctx.fillStyle = color;
  for (const [ox, oy, r] of spots) {
    ctx.beginPath();
    ctx.arc(x + ox * R, y + oy * R, r * R, 0, Math.PI * 2);
    ctx.fill();
  }
}

function bands(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, rows: [number, number, string][]) {
  for (const [top, h, color] of rows) {
    ctx.fillStyle = color;
    ctx.fillRect(x - R, y + top * R, R * 2, h * R);
  }
}

const PAINT: Record<string, Painter> = {
  moon(ctx, x, y, R) {
    ball(ctx, x, y, R, '#e9e6df', '#8d8a84');
    clipBall(ctx, x, y, R, () =>
      craters(ctx, x, y, R, 'rgba(90,86,80,0.35)', [
        [-0.35, -0.2, 0.22],
        [0.25, -0.45, 0.12],
        [0.15, 0.25, 0.28],
        [-0.45, 0.45, 0.1],
        [0.55, 0.05, 0.09],
      ]),
    );
    shade(ctx, x, y, R);
  },
  mars(ctx, x, y, R) {
    ball(ctx, x, y, R, '#e08a5a', '#8a3a1e');
    clipBall(ctx, x, y, R, () => {
      craters(ctx, x, y, R, 'rgba(100,40,20,0.35)', [
        [-0.2, 0.05, 0.35],
        [0.45, -0.25, 0.2],
        [0.1, 0.55, 0.18],
      ]);
      ctx.fillStyle = 'rgba(250,245,240,0.85)';
      ctx.beginPath();
      ctx.ellipse(x - R * 0.1, y - R * 0.93, R * 0.42, R * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
    });
    shade(ctx, x, y, R);
  },
  jupiter(ctx, x, y, R) {
    ball(ctx, x, y, R, '#f1dcc0', '#b08a63');
    clipBall(ctx, x, y, R, () => {
      bands(ctx, x, y, R, [
        [-0.75, 0.14, 'rgba(160,110,70,0.45)'],
        [-0.42, 0.18, 'rgba(190,130,85,0.5)'],
        [-0.05, 0.1, 'rgba(240,225,200,0.5)'],
        [0.12, 0.2, 'rgba(170,115,75,0.5)'],
        [0.5, 0.12, 'rgba(150,105,70,0.4)'],
      ]);
      ctx.fillStyle = 'rgba(190,85,55,0.85)';
      ctx.beginPath();
      ctx.ellipse(x + R * 0.3, y + R * 0.24, R * 0.2, R * 0.11, 0, 0, Math.PI * 2);
      ctx.fill();
    });
    shade(ctx, x, y, R);
  },
  saturn(ctx, x, y, R) {
    const tilt = -0.32;
    const ring = (from: number, to: number) => {
      for (const [r, w, c] of [
        [2.15, 0.22, 'rgba(225,205,165,0.55)'],
        [1.75, 0.3, 'rgba(240,220,180,0.75)'],
        [1.42, 0.12, 'rgba(200,180,140,0.45)'],
      ] as [number, number, string][]) {
        ctx.beginPath();
        ctx.ellipse(x, y, R * r, R * r * 0.32, tilt, from, to);
        ctx.lineWidth = R * w;
        ctx.strokeStyle = c;
        ctx.stroke();
      }
    };
    ring(Math.PI, Math.PI * 2); // back half, behind the planet
    ball(ctx, x, y, R, '#f3e2b8', '#b49766');
    clipBall(ctx, x, y, R, () =>
      bands(ctx, x, y, R, [
        [-0.55, 0.16, 'rgba(180,150,100,0.35)'],
        [-0.1, 0.14, 'rgba(200,170,120,0.35)'],
        [0.35, 0.18, 'rgba(170,140,95,0.35)'],
      ]),
    );
    shade(ctx, x, y, R);
    ring(0, Math.PI); // front half, over the planet
  },
  uranus(ctx, x, y, R) {
    // Its faint rings stand almost upright, because the planet rolls on its side.
    const ring = (from: number, to: number) => {
      ctx.beginPath();
      ctx.ellipse(x, y, R * 0.28, R * 1.6, 0.25, from, to);
      ctx.lineWidth = R * 0.05;
      ctx.strokeStyle = 'rgba(200,235,240,0.45)';
      ctx.stroke();
    };
    ring(Math.PI / 2, Math.PI * 1.5); // far side
    ball(ctx, x, y, R, '#d4f1f2', '#6fb3bd');
    shade(ctx, x, y, R);
    ring(-Math.PI / 2, Math.PI / 2); // near side
  },
  neptune(ctx, x, y, R) {
    ball(ctx, x, y, R, '#7fa6f0', '#22397f');
    clipBall(ctx, x, y, R, () => {
      bands(ctx, x, y, R, [
        [-0.3, 0.08, 'rgba(200,220,255,0.18)'],
        [0.35, 0.06, 'rgba(200,220,255,0.15)'],
      ]);
      ctx.fillStyle = 'rgba(15,30,80,0.6)';
      ctx.beginPath();
      ctx.ellipse(x - R * 0.2, y + R * 0.1, R * 0.18, R * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
    });
    shade(ctx, x, y, R);
  },
  venus(ctx, x, y, R) {
    ball(ctx, x, y, R, '#fbf0cf', '#c9a865');
    clipBall(ctx, x, y, R, () =>
      bands(ctx, x, y, R, [
        [-0.5, 0.2, 'rgba(255,250,235,0.35)'],
        [0.05, 0.25, 'rgba(210,180,120,0.3)'],
      ]),
    );
    shade(ctx, x, y, R);
  },
  mercury(ctx, x, y, R) {
    ball(ctx, x, y, R, '#cfc6bb', '#6f655b');
    clipBall(ctx, x, y, R, () =>
      craters(ctx, x, y, R, 'rgba(70,62,55,0.35)', [
        [-0.3, -0.3, 0.16],
        [0.3, -0.1, 0.2],
        [-0.1, 0.4, 0.14],
        [0.5, 0.45, 0.08],
        [-0.55, 0.15, 0.09],
      ]),
    );
    shade(ctx, x, y, R);
  },
  sun(ctx, x, y, R) {
    const glow = ctx.createRadialGradient(x, y, R * 0.6, x, y, R * 2.2);
    glow.addColorStop(0, 'rgba(224,162,59,0.55)');
    glow.addColorStop(1, 'rgba(224,162,59,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, R * 2.2, 0, Math.PI * 2);
    ctx.fill();
    const g = ctx.createRadialGradient(x - R * 0.2, y - R * 0.2, R * 0.1, x, y, R);
    g.addColorStop(0, '#fff6d8');
    g.addColorStop(0.6, '#f5c25a');
    g.addColorStop(1, '#e0a23b');
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
  },
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
