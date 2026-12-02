// The shareable member map: zip grouping and the map math. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circleRadius, countByZip, fitZoom, project } from '../../src/lib/where-we-play/share-map.ts';

const centers: Record<string, { lat: number; lng: number }> = {
  '46032': { lat: 39.97, lng: -86.17 },
  '46033': { lat: 39.98, lng: -86.08 },
  '46227': { lat: 39.68, lng: -86.13 },
};

test('countByZip groups members per zip, biggest first, and drops unknown zips', () => {
  const out = countByZip(['46033', '46032', '46032', '90210', '46227', '46032'], (zip) => centers[zip] ?? null);
  assert.deepEqual(
    out.map((z) => [z.zip, z.count]),
    [['46032', 3], ['46033', 1], ['46227', 1]],
  );
  assert.equal(out[0].lat, 39.97);
  // Only zip, count, and the zip's center: nothing about any one member.
  assert.deepEqual(Object.keys(out[0]).sort(), ['count', 'lat', 'lng', 'zip']);
});

test('project puts the equator and prime meridian at the middle of the world', () => {
  const p = project({ lat: 0, lng: 0 }, 1);
  assert.equal(p.x, 256);
  assert.ok(Math.abs(p.y - 256) < 1e-9);
});

test('fitZoom picks the deepest zoom, fractions allowed, that still fits every point', () => {
  const pts = Object.values(centers);
  const z = fitZoom(pts, 1400, 700);
  const fits = (zoom: number) => {
    const xs = pts.map((p) => project(p, zoom).x);
    const ys = pts.map((p) => project(p, zoom).y);
    return Math.max(...xs) - Math.min(...xs) <= 1400 && Math.max(...ys) - Math.min(...ys) <= 700;
  };
  assert.ok(fits(z));
  assert.ok(z === 12 || !fits(z + 0.05));
  assert.equal(fitZoom([{ lat: 39.9, lng: -86.1 }], 1400, 700), 12);
});

test('circle area grows with the count', () => {
  assert.equal(circleRadius(1), 11);
  assert.equal(circleRadius(4), 22);
});
