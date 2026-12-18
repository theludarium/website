// The escaping template: all five characters are escaped in text and in attributes, safe values nest, arrays join,
// and nothing reaches the page unescaped unless `html` or `raw` made it. Spec: docs/drafts/PAGES.md sections 7.3, 12.1.
// Run: node --test tests/drafts/client/html.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { html, plain, raw } from '../../../src/lib/drafts/client/html.ts';

const HOSTILE = `<img src=x onerror="alert('1')"> & more`;

test('all five characters are escaped in text', () => {
  assert.equal(html`<p>${`a & b < c > d " e ' f`}</p>`.html, '<p>a &amp; b &lt; c &gt; d &quot; e &#39; f</p>');
  const out = html`<p>${HOSTILE}</p>`.html;
  assert.equal(out, '<p>&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt; &amp; more</p>');
  assert.equal((out.match(/</g) ?? []).length, 2, 'only the two tags of the template are left');
});

test('a value can never close a quoted attribute', () => {
  const double = html`<button aria-label="${'Move "Lantern" up'}">Up</button>`.html;
  assert.equal(double, '<button aria-label="Move &quot;Lantern&quot; up">Up</button>');
  const single = html`<button aria-label='${"x' onclick='alert(1)"}'>Up</button>`.html;
  assert.equal(single, "<button aria-label='x&#39; onclick=&#39;alert(1)'>Up</button>");
  const breakout = html`<a href="${'"><script>alert(1)</script>'}">x</a>`.html;
  assert.ok(!breakout.includes('<script>'));
  assert.equal((breakout.match(/"/g) ?? []).length, 2, 'only the two quote marks of the template are left');
});

test('an entity in a value is escaped again, never trusted', () => {
  assert.equal(html`${'&lt;b&gt;'}`.html, '&amp;lt;b&amp;gt;');
});

test('safe values nest without a second escape', () => {
  const inner = html`<b>${'Fen & Rook'}</b>`;
  assert.equal(html`<p>${inner}</p>`.html, '<p><b>Fen &amp; Rook</b></p>');
  assert.equal(html`<p>${raw('<br>')}</p>`.html, '<p><br></p>');
});

test('arrays join with nothing between, and each item is treated by its own kind', () => {
  const rows = ['Juniper', '<Okafor>'].map((name) => html`<li>${name}</li>`);
  assert.equal(html`<ul>${rows}</ul>`.html, '<ul><li>Juniper</li><li>&lt;Okafor&gt;</li></ul>');
  assert.equal(html`${['a<', raw('<i>'), ['b>', null, 3]]}`.html, 'a&lt;<i>b&gt;3');
  assert.equal(html`${[]}`.html, '');
});

test('null, undefined and false are dropped; numbers and true are written', () => {
  assert.equal(html`[${null}${undefined}${false}]`.html, '[]');
  assert.equal(html`${0} ${12} ${true}`.html, '0 12 true');
  const show = false;
  assert.equal(html`<p>${show && html`<b>no</b>`}</p>`.html, '<p></p>');
});

test('an object that only looks safe is text, so a snapshot can never smuggle markup in', () => {
  const forged = { html: '<script>alert(1)</script>' };
  const out = html`<p>${forged}</p>`.html;
  assert.ok(!out.includes('<script>'));
  const parsed: unknown = JSON.parse('{"html":"<b>x</b>"}');
  assert.ok(!html`${parsed}`.html.includes('<b>'));
  const loud = { toString: () => '<b>loud</b>' };
  assert.equal(html`${loud}`.html, '&lt;b&gt;loud&lt;/b&gt;');
  const broken = {
    toString(): string {
      throw new Error('no');
    },
  };
  assert.equal(html`[${broken}]`.html, '[]');
});

test('a template with no values is its own text', () => {
  assert.equal(html`<hr>`.html, '<hr>');
});

test('plain takes the tags off and turns the entities back', () => {
  const view = html`<section><h2>${'Pod 2'}</h2><p>${'Fen & Rook <3'}</p>
    <p>${"It's Okafor's \"turn\""}</p></section>`;
  assert.equal(plain(view), `Pod 2 Fen & Rook <3 It's Okafor's "turn"`);
  assert.equal(plain(html`${'&lt;'}`), '&lt;', 'an escaped entity comes back as the text that was written');
  assert.equal(plain(html``), '');
});
