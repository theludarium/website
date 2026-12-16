// The host console's words for refusals: every engine code for seat planning, seat edits and seat checks has a
// page sentence of its own, in page words (pod, ranking, seat plan), and `hostMessageFor` reads them by where the
// refusal came from. Spec: docs/drafts/PAGES.md sections 1.3, 4.5 and 15.
// Run: node --test tests/drafts/client/host-text.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CHECK_FALLBACK,
  checkText,
  HOST_CHECK_MESSAGES,
  HOST_EDIT_MESSAGES,
  HOST_PAGE_MESSAGES,
  HOST_POD_MESSAGES,
  HOST_STAGE_MESSAGES,
  hostMessageFor,
  listText,
} from '../../../src/lib/drafts/client/host-text.ts';
import { messageFor } from '../../../src/lib/drafts/client/text.ts';
import { CHECK_MESSAGES, EDIT_MESSAGES } from '../../../src/lib/drafts/fix.ts';
import { STAGE_MESSAGES } from '../../../src/lib/drafts/night.ts';
import { POD_MESSAGES } from '../../../src/lib/drafts/pod.ts';
import { DRAFT_MESSAGES } from '../../../src/lib/drafts/shared.ts';

const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const TABLES = { stage: HOST_STAGE_MESSAGES, edit: HOST_EDIT_MESSAGES, check: HOST_CHECK_MESSAGES, pod: HOST_POD_MESSAGES, page: HOST_PAGE_MESSAGES };

test('every engine code has a page sentence, and no page sentence is for a code the engine lacks', () => {
  assert.deepEqual(Object.keys(HOST_STAGE_MESSAGES).sort(), Object.keys(STAGE_MESSAGES).sort());
  assert.deepEqual(Object.keys(HOST_EDIT_MESSAGES).sort(), Object.keys(EDIT_MESSAGES).sort());
  assert.deepEqual(Object.keys(HOST_CHECK_MESSAGES).sort(), Object.keys(CHECK_MESSAGES).sort());
  for (const code of Object.keys(HOST_POD_MESSAGES)) assert.ok(Object.hasOwn(POD_MESSAGES, code), `${code} is a pod refusal`);
});

test('the sentences use page words and the house style', () => {
  for (const [name, table] of Object.entries(TABLES)) {
    for (const [code, text] of Object.entries(table)) {
      const at = `${name} ${code}`;
      assert.ok(text.length > 0 && /[.]$/.test(text), `${at}: a full sentence`);
      assert.ok(!DASH.test(text), `${at}: no dash`);
      assert.ok(!/\b(flight|ballot|table|tables|staged?|proposal|lineup|lock(ed|s)?)\b/i.test(text), `${at}: a code word: ${text}`);
      assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${at}: Cube takes a capital`);
      assert.ok(!/\bthe host\b/i.test(text), `${at}: "the host"`);
    }
  }
});

test('hostMessageFor reads the table that fits where the refusal came from', () => {
  const now = 1_800_000_000_000;
  for (const [code, text] of Object.entries(HOST_STAGE_MESSAGES)) assert.equal(hostMessageFor({ error: code, from: 'stage' }, now), text);
  for (const [code, text] of Object.entries(HOST_EDIT_MESSAGES)) assert.equal(hostMessageFor({ error: code, from: 'edit' }, now), text);
  for (const [code, text] of Object.entries(HOST_POD_MESSAGES)) assert.equal(hostMessageFor({ error: code, from: 'pod' }, now), text);
  // The same code means different things in different places.
  assert.notEqual(hostMessageFor({ error: 'unknown-cube', from: 'stage' }, now), hostMessageFor({ error: 'unknown-cube', from: 'edit' }, now));
  // A host reads "Reopen it first" where a player reads the plain sentence.
  assert.notEqual(hostMessageFor({ error: 'finished', from: 'pod' }, now), messageFor({ error: 'finished', from: 'pod' }, now));
  // Everything else is the shared table's answer.
  for (const code of ['closed', 'frozen', 'not-host', 'stale', 'busy', 'no-such-code']) assert.equal(hostMessageFor({ error: code }, now), messageFor({ error: code }, now));
  assert.equal(hostMessageFor({ error: 'closed' }, now), DRAFT_MESSAGES.closed);
  assert.equal(hostMessageFor({ error: 'rate', retryAfterMs: 90_000 }, now), messageFor({ error: 'rate', retryAfterMs: 90_000 }, now));
  const unknown = hostMessageFor({ error: 'no such code' }, now);
  assert.ok(unknown.length > 0 && !unknown.includes('no such code'));
  for (const hostile of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    for (const from of ['stage', 'edit', 'pod', undefined] as const) {
      const said = hostMessageFor({ error: hostile, from }, now);
      assert.equal(said, messageFor({ error: 'no such code', from }, now), `${hostile} from ${from}`);
      assert.match(said, /^That did not work\./);
    }
  }
});

test('the host page has its own words for shared refusals, each for a code the server knows', () => {
  const codes = ['in-use', 'started', 'order', 'own-link', 'links', 'closes', 'fired', 'host-key', 'door'];
  assert.deepEqual(Object.keys(HOST_PAGE_MESSAGES).sort(), [...codes].sort());
  for (const code of codes) assert.ok(Object.hasOwn(DRAFT_MESSAGES, code), `${code} is a shared refusal`);
  assert.equal(Object.getPrototypeOf(HOST_PAGE_MESSAGES), Object.prototype);
  assert.ok(!Object.hasOwn(HOST_PAGE_MESSAGES, 'toString'), 'read it with Object.hasOwn');
});

test('a re-pair refusal has host words', () => {
  for (const code of ['nothing-to-repair', 'match-has-result', 'bad-pairs', 'not-paired', 'in-round', 'dropped']) {
    assert.ok(Object.hasOwn(HOST_POD_MESSAGES, code), code);
    assert.equal(hostMessageFor({ error: code, from: 'pod' }, 1_800_000_000_000), HOST_POD_MESSAGES[code]);
  }
});

test('listText joins names the way a sentence does', () => {
  assert.equal(listText([]), '');
  assert.equal(listText(['Juniper']), 'Juniper');
  assert.equal(listText(['Juniper', 'Rook']), 'Juniper and Rook');
  assert.equal(listText(['Juniper', 'Rook', 'Fen']), 'Juniper, Rook and Fen');
});

test('checkText names the pods and the players a seat check points at', () => {
  const names = { players: new Map([['1', 'Juniper'], ['2', 'Rook']]), cubes: new Map<string, string>() };
  assert.equal(checkText({ code: 'table-too-small', tables: [2] }, names), `${HOST_CHECK_MESSAGES['table-too-small']} Pod 2.`);
  assert.equal(checkText({ code: 'cube-twice', tables: [1, 3] }, names), `${HOST_CHECK_MESSAGES['cube-twice']} Pods 1 and 3.`);
  assert.equal(checkText({ code: 'unseated', players: ['1', '2'] }, names), `${HOST_CHECK_MESSAGES.unseated} Juniper and Rook.`);
  assert.equal(checkText({ code: 'seated-twice', players: ['9'], tables: [1] }, names), `${HOST_CHECK_MESSAGES['seated-twice']} Pod 1. a removed player.`);
  assert.equal(checkText({ code: 'avoided' }, names), HOST_CHECK_MESSAGES.avoided);
  assert.equal(checkText({ code: '__proto__' }, names), CHECK_FALLBACK);
  assert.equal(checkText({ code: 'nope', tables: [1.5 as number] }, names), CHECK_FALLBACK);
});
