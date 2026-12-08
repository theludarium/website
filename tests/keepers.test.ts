// Tests for The Keepers claim form (src/server/keepers/claims.ts). Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { CODE_PATTERN, alreadyListed, cleanCode, emailText, makeRegistry, newCode, parseClaim as parse } from '../src/server/keepers/claims.ts';

const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const registry = makeRegistry(readJson('../src/data/keepers/cards.json'), readJson('../src/data/keepers/copies.json'));
const parseClaim = (f: FormData) => parse(f, registry);
const [card] = [...registry.cards.values()].filter((c) => c.run === 500);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);

function form(values: Record<string, string>, photo?: Uint8Array): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.append(k, v);
  if (photo) f.append('photo', new Blob([photo as BlobPart], { type: 'image/jpeg' }), 'card.jpg');
  return f;
}

const base = {
  card: card.id,
  serial: '42',
  proof: 'claim-photo',
  code: 'KP-7HQX2',
  how: 'pulled',
  display_name: 'Sam',
  place_mode: 'region',
  place: 'Indiana',
  email: 'sam@example.com',
  interview: 'yes',
  consent: 'yes',
};

test('codes avoid look-alike characters and match the pattern', () => {
  for (let i = 0; i < 200; i++) {
    const code = newCode();
    assert.match(code, CODE_PATTERN);
    assert.doesNotMatch(code.slice(3), /[01OIL]/);
  }
  assert.equal(cleanCode(' kp 7hqx2 '), 'KP-7HQX2');
});

test('a full claim-photo claim parses', async () => {
  const claim = await parseClaim(form(base, jpeg));
  assert.ok(!('error' in claim), JSON.stringify(claim));
  assert.equal(claim.serial, 42);
  assert.equal(claim.photo?.contentType, 'image/jpeg');
  assert.equal(claim.pricePublic, false);
});

test('a claim photo is required for claim-photo proof', async () => {
  assert.deepEqual(await parseClaim(form(base)), { error: 'photo' });
});

test('a serial outside the run is refused', async () => {
  assert.deepEqual(await parseClaim(form({ ...base, serial: '501' }, jpeg)), { error: 'serial' });
  assert.deepEqual(await parseClaim(form({ ...base, serial: '0' }, jpeg)), { error: 'serial' });
});

test('an unknown card is refused', async () => {
  assert.deepEqual(await parseClaim(form({ ...base, card: 'nope' }, jpeg)), { error: 'card' });
});

test('graded claims need a grader and cert, not a photo', async () => {
  const graded = { ...base, proof: 'graded', code: '' };
  assert.deepEqual(await parseClaim(form(graded)), { error: 'cert' });
  const ok = await parseClaim(form({ ...graded, grader: 'PSA', cert: '12345678' }));
  assert.ok(!('error' in ok) && ok.code === null && ok.photo === null);
});

test('a file that is not an image is refused', async () => {
  assert.deepEqual(await parseClaim(form(base, new TextEncoder().encode('hello there, not a photo'))), { error: 'photo_type' });
});

test('consent and a place (unless hidden) are required', async () => {
  assert.deepEqual(await parseClaim(form({ ...base, consent: '' }, jpeg)), { error: 'consent' });
  assert.deepEqual(await parseClaim(form({ ...base, place: '' }, jpeg)), { error: 'place' });
  const hidden = await parseClaim(form({ ...base, place_mode: 'none', place: 'Fishers' }, jpeg));
  assert.ok(!('error' in hidden) && hidden.place === null);
});

test('price is shown only when asked and given', async () => {
  const c = await parseClaim(form({ ...base, price: '$1,200', price_public: 'yes' }, jpeg));
  assert.ok(!('error' in c) && c.price === 1200 && c.pricePublic && c.priceCurrency === 'USD');
  const none = await parseClaim(form({ ...base, price_public: 'yes' }, jpeg));
  assert.ok(!('error' in none) && !none.pricePublic);
});

test('the notice flags a disputed number', async () => {
  const c = await parseClaim(form(base, jpeg));
  assert.ok(!('error' in c));
  const text = emailText(c, { id: 7, earlierClaims: 1, listed: false, photoStored: false });
  assert.match(text, /earlier claim/);
  assert.match(text, /42\/500/);
  assert.match(text, /KP-7HQX2/);
});

test('a number is listed only when a copy there has a Keeper', () => {
  const reg = makeRegistry({ cards: [card] }, { copies: [{ card: card.id, serial: 9, keeper: 'sam' }, { card: card.id, serial: 10, keeper: null }] });
  assert.equal(alreadyListed(reg, card.id, 9), true);
  assert.equal(alreadyListed(reg, card.id, 10), false);
  assert.equal(alreadyListed(reg, card.id, 11), false);
});
