// The Game Atlas globe (/world/).
//
// A dotted globe drawn on a 2D canvas with an orthographic projection: no
// libraries. Dots come from /world/globe.bin (scripts/game-atlas-globe.mjs),
// each tagged with a country. Mapped countries are drawn in felt green, the
// rest in stone. The globe turns slowly on its own; drag to spin, scroll or
// pinch to zoom, click a country to turn to it and open its card. Zooming out
// past the smallest Earth keeps going into space (game-atlas-space.ts), and
// the viewer can land on every world out there: it becomes the globe, and its
// regions open cards the way countries do (game-atlas-world.ts).
//
// The page renders the same content as plain HTML (the country list and the
// per-country pages), so nothing depends on this script to be read or found.

interface ListPick {
  rank: number;
  slug: string;
  name: string;
  localName?: string;
  why: string;
}
interface Country {
  iso2: string;
  slug: string;
  name: string;
  numericId: string;
  focus: [number, number];
  zoom: number;
  summary: string;
  traditional: ListPick[];
  modern: ListPick[];
}
interface Game {
  slug: string;
  name: string;
  href?: string;
  linkLabel?: string;
}
interface IndexEntry {
  i: number;
  id: string | null;
  name: string;
  lat: number;
  lon: number;
}
interface Payload {
  countries: Country[];
  games: Record<string, Game>;
  index: IndexEntry[];
}

import { STOPS, PLACES, SEG, SPACE_END, stopAt, nextStop, loadWorlds, drawSpaceWorlds, restPose, worldGrid, worldTones, viewOf, spinLon, holdSpin, type Layout } from './game-atlas-space';
import { drawWorld, drawWorldLabels, ringPoint, worldPoint, type WorldPayload, type WorldPose, type WorldRegion } from './game-atlas-world';
import { shapeTable, regionAt, ownersFor, type ShapeTable } from '@/lib/game-atlas-world-geo';

const DEG = Math.PI / 180;
const ZMIN = 0.8; // the smallest Earth; below this the view is in space
const root = document.querySelector<HTMLElement>('[data-atlas]');
const payloadEl = document.getElementById('atlas-data');
const worldsEl = document.getElementById('atlas-worlds-data');

if (root && payloadEl) start(root, JSON.parse(payloadEl.textContent || '{}') as Payload, worldsEl ? (JSON.parse(worldsEl.textContent || '[]') as WorldPayload[]) : []);

// A world the viewer can land on.
interface Landable {
  data: WorldPayload;
  k: number; // its stop on the journey
  t: number; // how far out that stop is, in log-zoom units
  zoom: number; // the Earth's zoom while the journey rests there
  table: ShapeTable;
  bySlug: Map<string, number>;
  owner: Uint8Array | null; // the region of every dot, once the dots have loaded
}

function start(root: HTMLElement, data: Payload, worldList: WorldPayload[]) {
  const canvas = root.querySelector<HTMLCanvasElement>('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const card = root.querySelector<HTMLElement>('[data-atlas-card]')!;
  const label = root.querySelector<HTMLElement>('[data-atlas-label]')!;
  const finder = document.querySelector<HTMLSelectElement>('[data-atlas-find]');
  const worldFinder = document.querySelector<HTMLSelectElement>('[data-atlas-world-find]');
  const spaceCard = root.querySelector<HTMLElement>('[data-atlas-space]');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Index entry (world-atlas feature) -> mapped country.
  const byNumeric = new Map(data.countries.map((c) => [c.numericId, c]));
  const bySlug = new Map(data.countries.map((c) => [c.slug, c]));
  const mappedFor: (Country | undefined)[] = data.index.map((e) => (e.id ? byNumeric.get(e.id) : undefined));

  // Dots.
  let n = 0;
  let sinLat = new Float32Array(0);
  let cosLat = new Float32Array(0);
  let sinLon = new Float32Array(0);
  let cosLon = new Float32Array(0);
  let owner = new Uint8Array(0);
  let ready = false;

  // View state.
  let lon0 = -40; // centre longitude
  let lat0 = 18; // centre latitude
  let zoom = 1;
  let target: { lon: number; lat: number; zoom: number } | null = null;
  let spin = reduceMotion ? 0 : 5; // degrees per second
  let velocity = 0;
  let hovered = -1; // index entry under the pointer
  let selected: Country | null = null;
  let tab: 'traditional' | 'modern' = 'traditional';

  // The worlds past Earth. Every stop on the journey that has regions can be
  // landed on: it becomes the globe (`body`), and its regions open cards the way
  // countries do.
  const worlds = new Map<string, Landable>();
  for (const w of worldList) {
    const k = STOPS.findIndex((s) => s.id === w.id);
    if (k < 0 || !w.regions.length) continue;
    const t = SEG * (k + 1);
    worlds.set(w.id, { data: w, k, t, zoom: ZMIN * Math.exp(-t), table: shapeTable(w.regions), bySlug: new Map(w.regions.map((r, i) => [r.slug, i])), owner: null });
  }
  const fontFamily = getComputedStyle(root).fontFamily || 'system-ui, sans-serif';
  let body: Landable | null = null; // the world that is the globe; null means the Earth
  let arrive = 0; // 1: the world is still where the journey left it. 0: it is the globe.
  let arriveTo = 0;
  let leaving: '' | 'space' | 'earth' = '';
  let flying: { world: string; region?: string; from: string } | null = null; // on the way out from Earth
  let earthView = { lon: 0, lat: 0 };
  let region = -1; // the region whose card is open
  let hotRegion = -1; // the region under the pointer
  let pose: WorldPose = { x: 0, y: 0, R: 1, lon: 0, lat: 0, roll: 0 };
  let overStop = false; // pointer over a world while the journey rests there
  let zoomLock = 0;

  // Size.
  let width = 0;
  let height = 0;
  let dpr = 1;
  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    draw();
  }
  new ResizeObserver(resize).observe(canvas);

  function radius() {
    const r = Math.min(width, height) * 0.44;
    const view = body && viewOf(body.data.id);
    if (!view || !view.reach) return r * zoom;
    // A world with rings or a glow starts small enough to show them.
    const [cx] = centre();
    const across = (Math.min(cx, width - cx) - 8) / view.reach;
    const down = view.rings ? r : (height / 2 - 8) / view.reach;
    return Math.min(r, across, down) * zoom;
  }
  // How far past the smallest Earth the view has gone, in log-zoom units.
  function spaceT() {
    return zoom < ZMIN ? Math.log(ZMIN / zoom) : 0;
  }
  function centre(): [number, number] {
    // On another world the globe keeps left on wide screens: its cards sit on the right.
    if (body) return [width > 860 ? width * 0.36 : width / 2, height / 2];
    // With a card open on wide screens, the globe slides left to make room.
    const t = spaceT();
    const wide = width > 860 && selected && t === 0;
    // On narrow screens in space, Earth sinks toward the bottom so each world has room above it.
    const sink = t > 0 && width <= 700 ? height * 0.3 * Math.min(1, t / 0.9) : 0;
    return [wide ? width * 0.36 : width / 2, height / 2 + sink];
  }

  // Colors come from the page's tokens, so light and dark mode both work.
  let colors = readColors();
  function readColors() {
    const s = getComputedStyle(root);
    return {
      land: s.getPropertyValue('--atlas-land').trim() || '#b9ad9c',
      mapped: s.getPropertyValue('--atlas-mapped').trim() || '#2f5d50',
      hover: s.getPropertyValue('--atlas-hover').trim() || '#e0a23b',
      sphere: s.getPropertyValue('--atlas-sphere').trim() || '#eee5d6',
      rim: s.getPropertyValue('--atlas-rim').trim() || '#ddd3c3',
      ink: s.getPropertyValue('--atlas-ink').trim() || '#2b1e16',
      dark: isDark(s.getPropertyValue('--atlas-sphere').trim() || '#eee5d6'),
    };
  }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    colors = readColors();
    draw();
  });
  new MutationObserver(() => {
    colors = readColors();
    draw();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // Load the dots.
  fetch('/world/globe.bin')
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.arrayBuffer();
    })
    .then((buf) => {
      const view = new DataView(buf);
      n = view.getUint32(0, true);
      const lat = new Int16Array(buf, 4, n);
      const lon = new Int16Array(buf, 4 + n * 2, n);
      owner = new Uint8Array(buf, 4 + n * 4, n);
      sinLat = new Float32Array(n);
      cosLat = new Float32Array(n);
      sinLon = new Float32Array(n);
      cosLon = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const a = (lat[i] / 100) * DEG;
        const b = (lon[i] / 100) * DEG;
        sinLat[i] = Math.sin(a);
        cosLat[i] = Math.cos(a);
        sinLon[i] = Math.sin(b);
        cosLon[i] = Math.cos(b);
      }
      ready = true;
      root.classList.add('is-ready');
      openFromUrl();
      draw();
    })
    .catch(() => root.classList.add('is-failed'));

  // Drawing. Dots are grouped by color and by how far they face the viewer,
  // so the whole globe is a handful of fills.
  const BANDS = [0.12, 0.45, 1.01];
  const ALPHAS = [0.35, 0.65, 1];
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (body) {
      drawWorldScene(body);
      return;
    }
    const R = radius();
    const [cx, cy] = centre();
    const t = spaceT();
    const layout: Layout = { width, height, cx, cy, wide: width > 700 };
    if (zoom < 1) loadWorlds(draw); // fetch the other worlds once the view starts pulling back

    drawEarth(R, cx, cy, lon0, lat0, 1);
    drawSpaceWorlds(ctx, t, layout, colors, performance.now());
    showStop(t, layout);
  }

  function drawEarth(R: number, cx: number, cy: number, lonC: number, latC: number, alpha: number) {
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(R, 1.5), 0, Math.PI * 2);
    ctx.fillStyle = colors.sphere;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.rim;
    ctx.stroke();
    if (ready && R > 4) drawDots(R, cx, cy, lonC, latC, alpha);
    ctx.globalAlpha = 1;
  }

  // A world as the globe. While it settles in (`arrive` running 1 to 0) it glides
  // from where the journey showed it, and what the journey left behind fades out.
  function drawWorldScene(w: Landable) {
    const id = w.data.id;
    const now = performance.now();
    const a = arrive * arrive * (3 - 2 * arrive);
    const sink = width <= 700 ? height * 0.3 : 0;
    const L: Layout = { width, height, cx: width / 2, cy: height / 2 + sink, wide: width > 700 };
    if (a > 0.001) {
      const fade = a * a;
      drawEarth(Math.min(width, height) * 0.44 * w.zoom, L.cx, L.cy, earthView.lon, earthView.lat, fade);
      drawSpaceWorlds(ctx, w.t, L, colors, now, w.k, fade);
    }
    const rest = restPose(w.k, L);
    const [cx, cy] = centre();
    const R = radius();
    pose = { x: cx + (rest.x - cx) * a, y: cy + (rest.y - cy) * a, R: R * Math.pow(rest.R / R, a), lon: lon0, lat: lat0, roll: viewOf(id).roll * a };
    const g = worldGrid();
    const tone = worldTones(id);
    if (!g || !tone) {
      // The dots are still on their way: a plain sphere holds the place.
      ctx.beginPath();
      ctx.arc(pose.x, pose.y, pose.R, 0, Math.PI * 2);
      ctx.fillStyle = colors.sphere;
      ctx.fill();
      ctx.strokeStyle = colors.rim;
      ctx.stroke();
      return;
    }
    if (!w.owner) w.owner = ownersFor(w.table, g.lat, g.lon);
    drawWorld(ctx, g, tone, w.owner, w.data.regions, pose, { id, sphere: colors.sphere, rim: colors.rim, dark: colors.dark, highlight: colors.mapped, extra: 1 - a, hot: hotRegion, sel: region });
    drawWorldLabels(ctx, w.data.regions, pose, {
      ink: colors.ink,
      plate: colors.sphere,
      lit: colors.mapped,
      font: fontFamily,
      alpha: 1 - Math.min(1, a / 0.5),
      first: [region, hotRegion],
      width,
      height,
    });
  }

  function drawDots(R: number, cx: number, cy: number, lonC: number, latC: number, alpha: number) {
    const sl0 = Math.sin(latC * DEG);
    const cl0 = Math.cos(latC * DEG);
    const sL = Math.sin(lonC * DEG);
    const cL = Math.cos(lonC * DEG);
    // Dot size follows the dot spacing (about 0.75 degrees), so land stays a fine stipple at any zoom.
    const size = Math.max(1.4, Math.min(10, R * 0.0092));
    const half = size / 2;
    const round = size > 3;

    const selIdx = selected ? data.index.findIndex((e) => e.id === selected!.numericId) : -1;
    // Paths: [kind][band], kind 0 land, 1 mapped, 2 highlighted.
    const paths: Path2D[][] = [0, 1, 2].map(() => BANDS.map(() => new Path2D()));
    for (let i = 0; i < n; i++) {
      // cos(lon - lon0), sin(lon - lon0)
      const cd = cosLon[i] * cL + sinLon[i] * sL;
      const sd = sinLon[i] * cL - cosLon[i] * sL;
      const facing = sl0 * sinLat[i] + cl0 * cosLat[i] * cd;
      if (facing <= 0) continue;
      const x = cx + R * cosLat[i] * sd;
      const y = cy - R * (cl0 * sinLat[i] - sl0 * cosLat[i] * cd);
      if (x < -4 || x > width + 4 || y < -4 || y > height + 4) continue;
      const o = owner[i];
      const kind = o === hovered || o === selIdx ? 2 : mappedFor[o] ? 1 : 0;
      const band = facing < BANDS[0] ? 0 : facing < BANDS[1] ? 1 : 2;
      if (round) {
        paths[kind][band].moveTo(x + half, y);
        paths[kind][band].arc(x, y, half, 0, Math.PI * 2);
      } else paths[kind][band].rect(x - half, y - half, size, size);
    }
    const fills = [colors.land, colors.mapped, colors.hover];
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = fills[k];
      for (let b = 0; b < BANDS.length; b++) {
        ctx.globalAlpha = alpha * ALPHAS[b];
        ctx.fill(paths[k][b]);
      }
    }
    ctx.globalAlpha = 1;
  }

  // Screen point -> the index entry of the nearest dot, or -1.
  function pickAt(px: number, py: number): number {
    if (!ready || body || spaceT() > 0.05) return -1;
    const R = radius();
    const [cx, cy] = centre();
    const x = (px - cx) / R;
    const y = (cy - py) / R;
    const rho = Math.hypot(x, y);
    if (rho > 1) return -1;
    const c = Math.asin(rho);
    const sc = Math.sin(c);
    const cc = Math.cos(c);
    const sl0 = Math.sin(lat0 * DEG);
    const cl0 = Math.cos(lat0 * DEG);
    const lat = rho === 0 ? lat0 * DEG : Math.asin(cc * sl0 + (y * sc * cl0) / rho);
    const lon = lon0 * DEG + Math.atan2(x * sc, rho * cc * cl0 - y * sc * sl0);
    const sa = Math.sin(lat);
    const ca = Math.cos(lat);
    const sb = Math.sin(lon);
    const cb = Math.cos(lon);
    let best = -1;
    let bestDot = Math.cos(Math.max(1.2, 9 / R / DEG) * DEG); // within about a dot's reach
    for (let i = 0; i < n; i++) {
      const d = sa * sinLat[i] + ca * cosLat[i] * (cb * cosLon[i] + sb * sinLon[i]);
      if (d > bestDot) {
        bestDot = d;
        best = owner[i];
      }
    }
    return best === 255 ? -1 : best;
  }

  // Animation loop.
  let last = performance.now();
  let running = false;
  function tick(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    let moving = false;
    if (arrive !== arriveTo) {
      const step = dt / 0.8;
      arrive = arriveTo > arrive ? Math.min(arriveTo, arrive + step) : Math.max(arriveTo, arrive - step);
      moving = true;
      if (arrive === arriveTo && leaving) finishLeave();
    }
    if (target) {
      const k = 1 - Math.pow(0.002, dt);
      let dl = ((target.lon - lon0 + 540) % 360) - 180;
      lon0 += dl * k;
      lat0 += (target.lat - lat0) * k;
      // Zoom moves at an even pace through space. A flight to a far world is held
      // to a speed that lets the worlds on the way be seen going past.
      const far = Math.log(target.zoom) - Math.log(zoom);
      const pace = flying ? 3.4 * dt : Infinity;
      zoom = Math.exp(Math.log(zoom) + clamp(far * k, -pace, pace));
      if (Math.abs(dl) < 0.05 && Math.abs(target.lat - lat0) < 0.05 && Math.abs(Math.log(target.zoom) - Math.log(zoom)) < 0.004) {
        lon0 = target.lon;
        lat0 = target.lat;
        zoom = target.zoom;
        target = null;
        if (flying) land(flying.world, flying.region, flying.from);
      }
      moving = true;
    } else if (!dragging && Math.abs(velocity) > 0.5) {
      lon0 += velocity * dt;
      velocity *= Math.pow(0.05, dt);
      moving = true;
    } else if (!dragging && spin && visible && (body ? region < 0 && hotRegion < 0 && !leaving : !selected && hovered < 0)) {
      lon0 += (body ? 4 : spin) * dt;
      moving = true;
    }
    if (moving) draw();
    if (moving || dragging) requestAnimationFrame(tick);
    else running = false;
  }
  function wake() {
    if (running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(tick);
  }

  // Pause when the globe is off screen.
  let visible = true;
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible) wake();
  }).observe(canvas);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wake();
  });

  // Pointer: drag to spin, pinch to zoom, tap to pick.
  const pointers = new Map<number, { x: number; y: number }>();
  let dragging = false;
  let moved = 0;
  let pinch = 0;
  let lastMoveX = 0;
  let lastMoveT = 0;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    dragging = true;
    moved = 0;
    velocity = 0;
    target = null;
    flying = null;
    lastMoveX = e.offsetX;
    lastMoveT = e.timeStamp;
    if (pointers.size === 2) pinch = pinchDistance();
    wake();
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') hover(e.offsetX, e.offsetY);
      return;
    }
    const dx = e.offsetX - p.x;
    const dy = e.offsetY - p.y;
    p.x = e.offsetX;
    p.y = e.offsetY;
    moved += Math.abs(dx) + Math.abs(dy);
    if (pointers.size === 2) {
      const d = pinchDistance();
      if (pinch) setZoom(zoom * (d / pinch));
      pinch = d;
      return;
    }
    const perPx = 1 / radius() / DEG;
    lon0 -= dx * perPx;
    lat0 = clamp(lat0 + dy * perPx, -75, 75);
    const dtm = Math.max(1, e.timeStamp - lastMoveT);
    velocity = clamp((-(e.offsetX - lastMoveX) * perPx * 1000) / dtm, -400, 400);
    lastMoveX = e.offsetX;
    lastMoveT = e.timeStamp;
    draw();
  });
  function endPointer(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = 0;
    if (pointers.size > 0) return;
    dragging = false;
    if (e.timeStamp - lastMoveT > 80) velocity = 0;
    if (moved < 6) {
      velocity = 0;
      tap(e.offsetX, e.offsetY);
    }
    wake();
  }
  function tap(px: number, py: number) {
    if (body) {
      if (arrive < 0.05 && !leaving) chooseRegion(pickRegion(px, py));
      return;
    }
    const w = stopWorldAt(px, py);
    if (w) land(w.data.id, undefined, 'planet');
    else choose(pickAt(px, py));
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => {
    if (!dragging) hover(-1, -1);
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !root.classList.contains('is-engaged')) return; // let the page scroll until the globe is used
      e.preventDefault();
      setZoom(zoom * Math.exp(-e.deltaY * 0.0015));
    },
    { passive: false },
  );
  canvas.addEventListener('pointerdown', () => root.classList.add('is-engaged'), { once: true });

  function pinchDistance() {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  function setZoom(z: number) {
    if (performance.now() < zoomLock) return;
    flying = null;
    if (body) {
      if (leaving || arrive > 0.3) return;
      zoom = clamp(z, 0.5, 5);
      target = null;
      // Pulling back far enough lifts off, back onto the journey.
      if (zoom < 0.62) leave('space');
      else draw();
      return;
    }
    zoom = clamp(z, ZMIN * Math.exp(-SPACE_END), 6);
    target = null;
    // Heading into space closes a country card, without pulling the view back.
    if (selected && spaceT() > 0.1) {
      dropCountry();
      history.replaceState(null, '', '/world/');
    }
    draw();
  }
  function dropCountry() {
    selected = null;
    card.hidden = true;
    card.innerHTML = '';
    root.classList.remove('has-card');
    if (finder) finder.value = '';
  }

  // The card for whichever world is at rest, if any.
  let shownStop = '';
  const seenStops = new Set<string>();
  function showStop(t: number, L: Layout) {
    root.classList.toggle('in-space', t > 0.05);
    if (!spaceCard) return;
    if (flying) {
      // Passing other worlds on the way to the one picked: no cards until it lands.
      if (shownStop !== 'flying') {
        shownStop = 'flying';
        spaceCard.hidden = true;
      }
      return;
    }
    let k = stopAt(t);
    // Between worlds: hidden beside the globe, a "next stop" line under it on narrow screens.
    const transit = k < 0 && t > 0.05 && !L.wide;
    if (transit) k = -10 - nextStop(t);
    // Keyed on the layout too, so a resize moves the card to the right side.
    const key = `${k}:${L.wide}`;
    if (key === shownStop) return;
    shownStop = key;
    if (transit) {
      spaceCard.innerHTML = '';
      spaceCard.append(
        el('p', { class: 'atlas-space__eyebrow' }, 'Between worlds'),
        el('h2', { class: 'atlas-space__title' }, `Next stop: ${PLACES[nextStop(t)]}`),
        el('p', { class: 'atlas-space__foot' }, 'Keep zooming out. ', el('button', { class: 'atlas-space__home', type: 'button' }, 'Back to Earth')),
      );
      spaceCard.querySelector('.atlas-space__home')!.addEventListener('click', backToEarth);
      spaceCard.classList.remove('is-left');
      spaceCard.hidden = false;
      return;
    }
    if (k < 0) {
      spaceCard.hidden = true;
      return;
    }
    const s = STOPS[k];
    const last = k === STOPS.length - 1;
    const w = worlds.get(s.id);
    spaceCard.innerHTML = '';
    spaceCard.append(
      el('p', { class: 'atlas-space__eyebrow' }, s.eyebrow),
      el('h2', { class: 'atlas-space__title' }, s.title),
      el('p', { class: 'atlas-space__text' }, s.text),
      ...(s.cta ? [el('p', { class: 'atlas-space__cta' }, el('a', { class: 'button', href: s.cta.href }, s.cta.label))] : []),
      ...(w ? [el('p', { class: 'atlas-space__cta' }, el('button', { class: `button${s.cta ? ' button--ghost' : ''} atlas-space__land`, type: 'button' }, `Explore ${w.data.place}`))] : []),
      el(
        'p',
        { class: 'atlas-space__foot' },
        last ? '' : 'Keep zooming out for the next stop. ',
        el('button', { class: 'atlas-space__home', type: 'button' }, 'Back to Earth'),
      ),
    );
    spaceCard.querySelector('.atlas-space__home')!.addEventListener('click', backToEarth);
    spaceCard.querySelector('.atlas-space__land')?.addEventListener('click', () => land(s.id, undefined, 'button'));
    spaceCard.classList.toggle('is-left', L.wide && k % 2 === 1);
    spaceCard.hidden = false;
    if (!seenStops.has(s.id)) {
      seenStops.add(s.id);
      track('atlas_space', { stop: s.id });
    }
  }
  function backToEarth() {
    target = { lon: lon0, lat: clamp(lat0, -20, 30), zoom: 1 };
    wake();
  }

  function hover(px: number, py: number) {
    if (body) {
      hoverRegion(px, py);
      return;
    }
    const onStop = px >= 0 && !!stopWorldAt(px, py);
    if (onStop !== overStop) {
      overStop = onStop;
      canvas.style.cursor = onStop ? 'pointer' : 'grab';
    }
    if (onStop) return;
    const i = px < 0 ? -1 : pickAt(px, py);
    if (i === hovered) {
      if (i >= 0) placeLabel(px, py);
      return;
    }
    hovered = i;
    canvas.style.cursor = i >= 0 ? 'pointer' : 'grab';
    if (i < 0) {
      label.hidden = true;
    } else {
      const m = mappedFor[i];
      label.textContent = m ? m.name : `${data.index[i].name} (coming soon)`;
      label.hidden = false;
      placeLabel(px, py);
    }
    draw();
    wake();
  }
  function placeLabel(px: number, py: number) {
    label.style.transform = `translate(${Math.round(px + 14)}px, ${Math.round(py + 14)}px)`;
  }

  // Picking a country.
  function choose(i: number) {
    if (i < 0) {
      if (selected) close();
      return;
    }
    const m = mappedFor[i];
    if (m) open(m);
    else comingSoon(data.index[i]);
  }

  function open(c: Country, push = true) {
    flying = null;
    selected = c;
    hovered = -1;
    label.hidden = true;
    target = { lon: c.focus[0], lat: c.focus[1], zoom: Math.min(c.zoom, width < 600 ? c.zoom * 0.8 : c.zoom) };
    renderCard(c);
    if (finder) finder.value = c.slug;
    if (push) history.replaceState(null, '', `/world/?c=${c.slug}`);
    // On narrow screens the card sits under the globe; bring its top into view.
    if (push && width <= 860) {
      setTimeout(() => card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' }), 300);
    }
    track('atlas_country', { country: c.slug });
    wake();
  }

  function close() {
    dropCountry();
    target = { lon: lon0, lat: clamp(lat0, -20, 30), zoom: 1 };
    history.replaceState(null, '', '/world/');
    wake();
  }

  function comingSoon(e: IndexEntry) {
    selected = null;
    root.classList.add('has-card');
    card.hidden = false;
    card.innerHTML = '';
    card.append(
      el('button', { class: 'atlas-card__close', type: 'button', 'aria-label': 'Close' }, '×'),
      el('p', { class: 'atlas-card__eyebrow' }, 'Coming soon'),
      el('h2', { class: 'atlas-card__title' }, e.name),
      el('p', { class: 'atlas-card__summary' }, `We have not mapped ${e.name} yet. The Atlas grows one wave of countries at a time, each with its own research.`),
      el('p', { class: 'atlas-card__more' }, el('a', { href: '#atlas-countries' }, 'See the mapped countries')),
    );
    card.querySelector('.atlas-card__close')!.addEventListener('click', close);
    target = { lon: e.lon, lat: clamp(e.lat, -60, 70), zoom: Math.max(zoom, 1.2) };
    wake();
  }

  function renderCard(c: Country) {
    root.classList.add('has-card');
    card.hidden = false;
    card.innerHTML = '';
    const tabs = el('div', { class: 'atlas-tabs', role: 'tablist', 'aria-label': 'Game lists' });
    const list = el('ol', { class: 'atlas-list', id: 'atlas-list', role: 'tabpanel' });
    const make = (key: 'traditional' | 'modern', text: string) => {
      const b = el('button', { class: 'atlas-tab', type: 'button', role: 'tab', 'aria-selected': String(tab === key), 'aria-controls': 'atlas-list' }, text);
      b.addEventListener('click', () => {
        tab = key;
        tabs.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        fill();
        track('atlas_tab', { country: c.slug, tab: key });
      });
      return b;
    };
    tabs.append(make('traditional', 'Traditional'), make('modern', 'Modern'));
    const fill = () => {
      list.innerHTML = '';
      for (const p of c[tab]) {
        const g = data.games[p.slug];
        const name = el('span', { class: 'atlas-pick__name' }, p.name);
        const item = el(
          'li',
          { class: 'atlas-pick' },
          el('span', { class: 'atlas-pick__rank', 'aria-hidden': 'true' }, String(p.rank)),
          el(
            'div',
            {},
            g?.href ? el('a', { class: 'atlas-pick__link', href: g.href }, name) : name,
            p.localName && p.localName !== p.name ? el('span', { class: 'atlas-pick__local', lang: '' }, p.localName) : null,
            el('p', { class: 'atlas-pick__why' }, p.why),
            g?.href ? el('a', { class: 'atlas-pick__learn', href: g.href }, g.linkLabel || 'Learn to play') : null,
          ),
        );
        item.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => track('atlas_game', { country: c.slug, game: p.slug })));
        list.append(item);
      }
      if (c[tab].length < 5) {
        const none = !c[tab].length;
        list.append(
          el(
            'li',
            { class: 'atlas-pick atlas-pick--note' },
            none
              ? `We have not found solid evidence yet for which ${tab} games are most played in ${c.name}, so we are leaving this list empty rather than guessing.`
              : `We could only find solid evidence for ${c[tab].length} ${tab} games in ${c.name}, so the list stops there rather than guessing.`,
          ),
        );
      }
    };
    fill();
    card.append(
      el('button', { class: 'atlas-card__close', type: 'button', 'aria-label': 'Close' }, '×'),
      el('p', { class: 'atlas-card__eyebrow' }, 'What people play in'),
      el('h2', { class: 'atlas-card__title' }, c.name),
      el('p', { class: 'atlas-card__summary' }, c.summary),
      tabs,
      list,
      el('p', { class: 'atlas-card__more' }, el('a', { href: `/world/${c.slug}/` }, `Sources and full lists for ${c.name}`)),
    );
    card.querySelector('.atlas-card__close')!.addEventListener('click', close);
    card.scrollTop = 0;
  }

  // The country finder (a plain select, so it works with a keyboard and a screen reader).
  finder?.addEventListener('change', () => {
    const c = bySlug.get(finder.value);
    if (c) {
      if (body) leave('earth', true);
      if (width > 860) root.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      open(c);
    } else if (selected) close();
  });

  // The world finder, beside it: the same plain select, for everything past Earth.
  worldFinder?.addEventListener('change', () => {
    const id = worldFinder.value;
    if (worlds.has(id)) {
      root.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: width > 860 ? 'center' : 'start' });
      visit(id, undefined, 'finder');
    } else if (body) leave('earth');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || card.hidden) return;
    if (body) closeRegion();
    else close();
  });

  // The country list links to /world/<slug>/; on this page, open the card instead.
  document.querySelectorAll<HTMLAnchorElement>('[data-atlas-open]').forEach((a) =>
    a.addEventListener('click', (e) => {
      const c = bySlug.get(a.dataset.atlasOpen || '');
      if (!c || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      if (body) leave('earth', true);
      if (width > 860) root.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      open(c);
    }),
  );

  // The lists of worlds link to /world/?w=<world>&r=<region>; on this page, fly there instead.
  document.querySelectorAll<HTMLElement>('[data-atlas-world-open]').forEach((a) =>
    a.addEventListener('click', (e) => {
      const id = a.dataset.atlasWorldOpen || '';
      if (!worlds.has(id) || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      root.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: width > 860 ? 'center' : 'start' });
      visit(id, a.dataset.atlasRegion || undefined, 'list');
    }),
  );

  // ---- Other worlds: getting there, looking around, leaving.

  // Go to a world from wherever the view is: another world, the journey, or Earth.
  function visit(id: string, slug: string | undefined, from: string) {
    const w = worlds.get(id);
    if (!w) return;
    if (body === w) {
      const i = slug ? w.bySlug.get(slug) : undefined;
      if (i === undefined) closeRegion();
      else openRegion(i);
      return;
    }
    if (body) leave('space', true); // step back onto the journey, which carries on from here
    flyTo(id, slug, from);
  }

  // From anywhere on the journey: travel to the world's stop, then land.
  function flyTo(id: string, slug: string | undefined, from: string) {
    const w = worlds.get(id);
    if (!w || body) return;
    loadWorlds(draw);
    if (selected) dropCountry();
    if (reduceMotion) {
      land(id, slug, from);
      return;
    }
    flying = { world: id, region: slug, from };
    target = { lon: lon0, lat: clamp(lat0, -20, 30), zoom: w.zoom };
    wake();
  }

  function land(id: string, slug: string | undefined, from: string) {
    flying = null;
    const w = worlds.get(id);
    if (!w || body) return;
    loadWorlds(draw);
    if (selected) dropCountry();
    earthView = { lon: lon0, lat: lat0 };
    body = w;
    lon0 = spinLon(id, performance.now());
    lat0 = viewOf(id).tilt;
    zoom = 1;
    target = null;
    velocity = 0;
    hovered = -1;
    hotRegion = -1;
    region = -1;
    leaving = '';
    overStop = false;
    label.hidden = true;
    canvas.style.cursor = 'grab';
    arrive = reduceMotion ? 0 : 1;
    arriveTo = 0;
    root.classList.add('in-space', 'on-world');
    if (worldFinder) worldFinder.value = id;
    history.replaceState(null, '', `/world/?w=${id}`);
    track('atlas_world', { world: id, action: 'land', from });
    const i = slug ? w.bySlug.get(slug) : undefined;
    if (i === undefined) showWorldIntro();
    else openRegion(i, false);
    draw();
    wake();
  }

  // Lift off: the world glides back to its place on the journey, then the journey takes over.
  function leave(to: 'space' | 'earth', atOnce = false) {
    if (!body || leaving) return;
    dropRegion();
    if (spaceCard) spaceCard.hidden = true;
    hotRegion = -1;
    leaving = to;
    if (reduceMotion || atOnce) {
      finishLeave();
      return;
    }
    arriveTo = 1;
    target = { lon: lon0, lat: viewOf(body.data.id).tilt, zoom };
    wake();
  }
  function finishLeave() {
    const to = leaving;
    const w = body;
    if (!w) return;
    holdSpin(w.data.id, lon0, performance.now()); // the world keeps the face it was showing
    body = null;
    lon0 = earthView.lon;
    lat0 = earthView.lat;
    zoom = w.zoom;
    arrive = arriveTo = 0;
    leaving = '';
    target = null;
    velocity = 0;
    shownStop = '';
    zoomLock = performance.now() + 450; // let a long scroll gesture settle before it zooms the journey
    root.classList.remove('on-world');
    if (worldFinder) worldFinder.value = '';
    canvas.style.cursor = 'grab';
    history.replaceState(null, '', '/world/');
    if (to === 'earth') backToEarth();
    draw();
  }

  // The world under the pointer while the journey rests at one that can be landed on.
  function stopWorldAt(px: number, py: number): Landable | null {
    if (body) return null;
    const k = stopAt(spaceT());
    const w = k >= 0 ? worlds.get(STOPS[k].id) : undefined;
    if (!w) return null;
    const [cx, cy] = centre();
    const p = restPose(k, { width, height, cx, cy, wide: width > 700 });
    return Math.hypot(px - p.x, py - p.y) <= p.R ? w : null;
  }

  // The region under the pointer: on the world's face, or out on its rings or glow.
  function pickRegion(px: number, py: number): number {
    if (!body) return -1;
    const at = worldPoint(px, py, pose);
    return at ? regionAt(body.table, at[0], at[1]) : ringPoint(px, py, body.data.regions, pose);
  }
  function hoverRegion(px: number, py: number) {
    const i = px < 0 || arrive > 0.05 || leaving ? -1 : pickRegion(px, py);
    if (i === hotRegion) return;
    hotRegion = i;
    canvas.style.cursor = i >= 0 ? 'pointer' : 'grab';
    draw();
    wake();
  }
  function chooseRegion(i: number) {
    if (i >= 0) openRegion(i);
    else if (region >= 0) closeRegion();
  }

  function openRegion(i: number, push = true) {
    const w = body;
    if (!w) return;
    const r = w.data.regions[i];
    region = i;
    hotRegion = -1;
    // A belt runs all the way round and a ring is off the globe, so neither turns the world to a longitude.
    const around = !!(r.band || r.ring || r.halo);
    target = { lon: around ? lon0 : r.focus[0], lat: clamp(r.focus[1], -75, 75), zoom: r.zoom };
    renderRegion(w, r);
    if (spaceCard) spaceCard.hidden = true;
    history.replaceState(null, '', `/world/?w=${w.data.id}&r=${r.slug}`);
    // On narrow screens the card sits under the globe. Keep the lit region in view above it.
    if (push && width <= 860) {
      setTimeout(() => root.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }), 300);
    }
    track('atlas_world', { world: w.data.id, action: 'region', region: r.slug });
    wake();
  }
  function dropRegion() {
    region = -1;
    card.hidden = true;
    card.innerHTML = '';
    root.classList.remove('has-card');
  }
  function closeRegion() {
    dropRegion();
    target = { lon: lon0, lat: clamp(lat0, -25, 25), zoom: 1 };
    showWorldIntro();
    if (body) history.replaceState(null, '', `/world/?w=${body.data.id}`);
    wake();
  }

  function renderRegion(w: Landable, r: WorldRegion) {
    const id = w.data.id;
    root.classList.add('has-card');
    card.hidden = false;
    card.innerHTML = '';
    const list = el('ol', { class: 'atlas-list atlas-list--world' });
    r.picks.forEach((p, k) => {
      const g = w.data.games[p.slug];
      if (!g) return;
      const name = el('span', { class: 'atlas-pick__name' }, g.name);
      const item = el(
        'li',
        { class: 'atlas-pick' },
        el('span', { class: 'atlas-pick__rank', 'aria-hidden': 'true' }, String(k + 1)),
        el(
          'div',
          {},
          g.href ? el('a', { class: 'atlas-pick__link', href: g.href }, name) : name,
          el('span', { class: 'atlas-pick__local' }, `${g.type}${g.year ? `, ${g.year}` : ''}. ${g.by}`),
          el('p', { class: 'atlas-pick__why' }, p.why),
          g.href ? el('a', { class: 'atlas-pick__learn', href: g.href }, g.linkLabel || 'Learn to play') : null,
        ),
      );
      item.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => track('atlas_world', { world: id, action: 'game', region: r.slug, game: p.slug })));
      list.append(item);
    });
    const all = el('a', { href: `#atlas-${id}` }, 'See every region');
    // The full list sits in a folded section further down the page: unfold it on the way.
    all.addEventListener('click', () => document.getElementById(`atlas-${id}`)?.setAttribute('open', ''));
    card.append(
      el('button', { class: 'atlas-card__close', type: 'button', 'aria-label': 'Close' }, '×'),
      el('p', { class: 'atlas-card__eyebrow' }, 'What they would play in'),
      el('h2', { class: 'atlas-card__title' }, r.name),
      el('p', { class: 'atlas-card__summary' }, r.summary),
      list,
      el('p', { class: 'atlas-card__more' }, `${w.data.note} `, all),
    );
    card.querySelector('.atlas-card__close')!.addEventListener('click', closeRegion);
    card.scrollTop = 0;
  }

  // The card beside the world when no region is open.
  function showWorldIntro() {
    const w = body;
    if (!spaceCard || !w) return;
    const pick = el(
      'select',
      { class: 'atlas-space__find', 'aria-label': `Jump to a place on ${w.data.place}` },
      el('option', { value: '' }, 'Jump to a region'),
      ...[...w.data.regions].sort((a, b) => a.name.localeCompare(b.name)).map((r) => el('option', { value: r.slug }, r.name)),
    ) as HTMLSelectElement;
    pick.addEventListener('change', () => {
      const i = w.bySlug.get(pick.value);
      if (i !== undefined) openRegion(i);
    });
    const home = el('button', { class: 'atlas-space__home', type: 'button' }, 'Back to Earth');
    home.addEventListener('click', () => leave('earth'));
    spaceCard.innerHTML = '';
    spaceCard.append(
      el('p', { class: 'atlas-space__eyebrow' }, w.data.name),
      el('h2', { class: 'atlas-space__title' }, `What would ${w.data.place} play?`),
      el('p', { class: 'atlas-space__text' }, w.data.intro.replace('{n}', String(w.data.regions.length))),
      el('p', { class: 'atlas-space__cta' }, pick),
      el('p', { class: 'atlas-space__foot' }, 'Zoom out to lift off. ', home),
    );
    spaceCard.classList.remove('is-left');
    spaceCard.hidden = false;
  }

  function openFromUrl() {
    const q = new URLSearchParams(location.search);
    const world = q.get('w') || '';
    if (worlds.has(world)) {
      flyTo(world, q.get('r') || undefined, 'url');
      return;
    }
    const slug = q.get('c');
    const c = slug ? bySlug.get(slug) : undefined;
    if (c) {
      open(c, false);
      lon0 = c.focus[0] - 60;
    }
  }
}

// Whether a CSS color is dark, read by painting it on a one-pixel canvas.
function isDark(color: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const x = c.getContext('2d');
  if (!x) return false;
  x.fillStyle = color;
  x.fillRect(0, 0, 1, 1);
  const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function el(tag: string, attrs: Record<string, string> = {}, ...kids: (Node | string | null)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== '') node.setAttribute(k, v);
  for (const k of kids) if (k !== null) node.append(k);
  return node;
}

function track(name: string, params: Record<string, string>) {
  const w = window as unknown as { gtag?: (...a: unknown[]) => void };
  w.gtag?.('event', name, params);
}
