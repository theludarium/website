// The shared page words: every code of the drafts routes and every pod refusal has words, every notice kind and
// result shape reads as a sentence, and no sentence a person can see holds the server's working words, a long
// dash, or a lowercase Cube. Spec: docs/drafts/PAGES.md sections 1.3, 3.9 and 12.1.
// Run: node --test tests/drafts/client/text.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROOM_LABEL } from '../../../src/lib/drafts/client/render-host-room.ts';
import { INSTALL_LABEL } from '../../../src/lib/drafts/client/render-install.ts';
import { OWNER_LABEL } from '../../../src/lib/drafts/client/render-owner.ts';
import { PRINT_LABEL } from '../../../src/lib/drafts/client/render-print.ts';
import { RECORD_LABEL } from '../../../src/lib/drafts/client/render-record.ts';
import { SCREEN_LABEL } from '../../../src/lib/drafts/client/render-screen.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import { ASK_HOST_MESSAGE, FALLBACK_MESSAGE, messageFor, myResultText, noticeText, PAGE_MESSAGES, PAGE_POD_MESSAGES, resultText, timeText } from '../../../src/lib/drafts/client/text.ts';
import { POD_MESSAGES, readResult } from '../../../src/lib/drafts/pod.ts';
import { DRAFT_MESSAGES } from '../../../src/lib/drafts/shared.ts';
import type { PublicView } from '../../../src/lib/drafts/shared.ts';
import type { Match, MatchResult, Names, PodNotice, ResultInput } from '../../../src/lib/drafts/types.ts';

const T0 = Date.parse('2026-12-15T19:00:00.000Z');
/** The em dash and the en dash, built from their code points so this file holds neither. */
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
/** The server's working words. The page says seat plan, ranking and pod. */
const WORKING_WORDS = /flight|ballot|stag(?:e|ed|ing)\b|\btables?\b/i;

/** Every sentence this test sees, for the house checks at the end. */
const seen: string[] = [];
const keep = (text: string): string => {
  seen.push(text);
  return text;
};

const NAMES: Names = {
  players: new Map([
    ['1', 'Juniper'],
    ['2', 'Okafor'],
  ]),
  cubes: new Map([['1', 'Lantern']]),
};

test('every code of the drafts routes has words, with cross-site', () => {
  const codes = Object.keys(DRAFT_MESSAGES);
  assert.ok(codes.includes('cross-site') && codes.length >= 49);
  for (const code of codes) {
    const text = keep(messageFor({ error: code }, T0));
    assert.ok(text.length > 10 && /[.]$/.test(text), `${code}: ${text}`);
    assert.notEqual(text, FALLBACK_MESSAGE, code);
    assert.ok(!WORKING_WORDS.test(text), `${code}: ${text}`);
  }
});

test('the page has its own sentence for each code whose shared message uses working words', () => {
  for (const code of ['fired', 'not-entered', 'not-staged', 'stale-proposal', 'in-use', 'blocked', 'restage']) {
    assert.ok(Object.hasOwn(PAGE_MESSAGES, code), code);
    assert.notEqual(messageFor({ error: code }, T0), DRAFT_MESSAGES[code as keyof typeof DRAFT_MESSAGES], code);
  }
  for (const [code, shared] of Object.entries(DRAFT_MESSAGES)) {
    if (WORKING_WORDS.test(shared)) assert.ok(Object.hasOwn(PAGE_MESSAGES, code), `${code} needs a page sentence: ${shared}`);
  }
  for (const code of Object.keys(PAGE_MESSAGES)) assert.ok(Object.hasOwn(DRAFT_MESSAGES, code), `${code} is a real code`);
  assert.match(messageFor({ error: 'stale-proposal' }, T0), /rankings/);
  assert.match(messageFor({ error: 'stale-proposal' }, T0), /seat plan/);
  assert.match(messageFor({ error: 'in-use' }, T0), /pod/);
  assert.equal(messageFor({ error: 'gone' }, T0), DRAFT_MESSAGES.gone, 'a shared message with nothing wrong is shown as it is');
});

test('every pod refusal has words', () => {
  const codes = Object.keys(POD_MESSAGES);
  assert.ok(codes.length >= 32);
  for (const code of codes) {
    const text = keep(messageFor({ error: code, from: 'pod' }, T0));
    assert.ok(text.length > 10 && /[.]$/.test(text), `${code}: ${text}`);
    assert.notEqual(text, FALLBACK_MESSAGE, code);
    assert.ok(!WORKING_WORDS.test(text), `${code}: ${text}`);
  }
  for (const code of Object.keys(PAGE_POD_MESSAGES)) assert.ok(Object.hasOwn(POD_MESSAGES, code), `${code} is a real pod code`);
  assert.equal(messageFor({ error: 'round-closed', from: 'pod' }, T0), 'That round is over. Ask a host to change it.');
  assert.equal(messageFor({ error: 'bad-score', from: 'pod' }, T0), POD_MESSAGES['bad-score']);
});

test('a pod code and a route code with the same name read differently', () => {
  // `finished` and `dropped` are pod codes only; `started` is a route code only.
  assert.equal(messageFor({ error: 'finished', from: 'pod' }, T0), PAGE_POD_MESSAGES.finished);
  assert.equal(messageFor({ error: 'finished' }, T0), FALLBACK_MESSAGE);
  assert.equal(messageFor({ error: 'started', from: 'pod' }, T0), FALLBACK_MESSAGE);
});

test('seat planning and seat edit refusals need words from the host page', () => {
  assert.equal(keep(messageFor({ error: 'no-players', from: 'stage' }, T0)), ASK_HOST_MESSAGE);
  assert.equal(messageFor({ error: 'same-table', from: 'edit' }, T0), 'That did not work. Ask a host.');
  const extra = { stage: { 'no-players': 'Nobody is in yet.' }, edit: { 'same-table': 'That player already sits at that pod.' } };
  assert.equal(messageFor({ error: 'no-players', from: 'stage' }, T0, extra), 'Nobody is in yet.');
  assert.equal(messageFor({ error: 'same-table', from: 'edit' }, T0, extra), 'That player already sits at that pod.');
  assert.equal(messageFor({ error: 'same-table', from: 'stage' }, T0, extra), ASK_HOST_MESSAGE, 'words are keyed by where the refusal came from');
  assert.equal(messageFor({ error: 'unknown', from: 'edit' }, T0, extra), ASK_HOST_MESSAGE);
  assert.equal(messageFor({ error: 'bad-score', from: 'pod' }, T0, { pod: { 'bad-score': 'Check that score.' } }), 'Check that score.');
  assert.equal(messageFor({ error: 'gone' }, T0, extra), DRAFT_MESSAGES.gone, 'extra words never touch the shared codes');
});

test('a code this page does not know still reads as a sentence, and no object method leaks out', () => {
  for (const error of ['', 'nope', 'toString', 'constructor', '__proto__', 'hasOwnProperty', '<b>']) {
    assert.equal(messageFor({ error }, T0), FALLBACK_MESSAGE, error);
    assert.equal(messageFor({ error, from: 'pod' }, T0), FALLBACK_MESSAGE, error);
    assert.equal(messageFor({ error, from: 'stage' }, T0, { stage: {} }), ASK_HOST_MESSAGE, error);
  }
  assert.equal(messageFor({ error: 7 as unknown as string }, T0), FALLBACK_MESSAGE);
  keep(FALLBACK_MESSAGE);
});

test('every sentence says a host, never the host, and the join refusals use the words of section 3.3', () => {
  // "the host links" is about links, not a person.
  const theHost = /\bthe host\b(?! links?\b)/i;
  for (const code of Object.keys(DRAFT_MESSAGES)) assert.ok(!theHost.test(messageFor({ error: code }, T0)), code);
  for (const code of Object.keys(POD_MESSAGES)) assert.ok(!theHost.test(messageFor({ error: code, from: 'pod' }, T0)), code);
  assert.equal(messageFor({ error: 'door-shut' }, T0), 'The door is shut. Ask a host to open it or add you by name.');
  assert.equal(messageFor({ error: 'full' }, T0), 'This draft is full. Ask a host.');
  assert.equal(messageFor({ error: 'player-locked' }, T0), 'A host has locked that name. Ask a host.');
  assert.equal(messageFor({ error: 'too-many-devices' }, T0), 'That name is open on 4 devices. Ask a host.');
});

test('a wait is told in words', () => {
  assert.equal(keep(messageFor({ error: 'slow' }, T0)), 'Too many tries. Wait a little and try again.');
  assert.equal(keep(messageFor({ error: 'slow', retryAfterMs: 400 }, T0)), 'Too many tries. Try again in 1 second.');
  assert.equal(keep(messageFor({ error: 'slow', retryAfterMs: 40_000 }, T0)), 'Too many tries. Try again in 40 seconds.');
  assert.equal(keep(messageFor({ error: 'slow', retryAfterMs: 90_000 }, T0)), 'Too many tries. Try again in 90 seconds.');
  // A longer wait is a time of day, as section 3.3 words it, rounded up to the minute so it is never too early.
  const local = (hours: number, minutes: number, seconds: number): number => new Date(2026, 11, 15, hours, minutes, seconds).getTime();
  assert.equal(keep(messageFor({ error: 'slow', retryAfterMs: 90_001 }, local(20, 0, 0))), 'Too many tries. Try again at 8:02 pm.');
  assert.equal(keep(messageFor({ error: 'slow', retryAfterMs: 720_000 }, local(20, 48, 0))), 'Too many tries. Try again at 9:00 pm.');
  assert.equal(keep(messageFor({ error: 'slow', retryAfterMs: 720_000 }, local(20, 48, 1))), 'Too many tries. Try again at 9:01 pm.');
  assert.equal(keep(messageFor({ error: 'slow', retryAfterMs: 2 * 3_600_000 }, local(23, 30, 0))), 'Too many tries. Try again at 1:30 am.');
  assert.equal(messageFor({ error: 'slow', retryAfterMs: -5 }, T0), 'Too many tries. Wait a little and try again.');
  assert.equal(messageFor({ error: 'slow', retryAfterMs: Number.NaN }, T0), 'Too many tries. Wait a little and try again.');
  assert.equal(keep(messageFor({ error: 'door-paused' }, T0)), 'Typed codes are paused for a while. Scan the QR code or ask a host.');
  assert.equal(
    keep(messageFor({ error: 'door-paused', retryAfterMs: 1_500_000 }, local(20, 0, 0))),
    'Typed codes are paused for a while. Scan the QR code or ask a host. Try again at 8:25 pm.',
  );
  assert.equal(messageFor({ error: 'busy', retryAfterMs: 1_000 }, T0), DRAFT_MESSAGES.busy, 'a busy answer is resent by the page, so it names no wait');
});

// ---------- results ----------

/** A match between Juniper (side a) and Okafor (side b) with the result as `side` told it. */
function matchWith(input: ResultInput | null, side: 'a' | 'b' = 'a', how?: MatchResult['how']): Match {
  const result = input === null ? null : readResult(input, side);
  if (input !== null && result === null) throw new Error('the engine did not take that result');
  if (result !== null && how !== undefined) result.how = how;
  return { table: 3, a: '1', b: '2', result, reportedBy: result === null ? null : side === 'a' ? '1' : '2', dispute: null };
}

test('every result shape reads from both sides', () => {
  const rows: [Match, string, string, string][] = [
    [matchWith({ kind: 'games', won: 2, lost: 0 }), 'Juniper won 2-0', 'You won 2-0', 'You lost 0-2'],
    [matchWith({ kind: 'games', won: 2, lost: 1 }), 'Juniper won 2-1', 'You won 2-1', 'You lost 1-2'],
    [matchWith({ kind: 'games', won: 1, lost: 2 }), 'Okafor won 2-1', 'You lost 1-2', 'You won 2-1'],
    [matchWith({ kind: 'games', won: 0, lost: 2 }), 'Okafor won 2-0', 'You lost 0-2', 'You won 2-0'],
    [matchWith({ kind: 'games', won: 2, lost: 1 }, 'b'), 'Okafor won 2-1', 'You lost 1-2', 'You won 2-1'],
    [matchWith({ kind: 'games', won: 1, lost: 1 }), 'Draw 1-1', 'You drew 1-1', 'You drew 1-1'],
    [matchWith({ kind: 'games', won: 2, lost: 0, drawn: 1 }), 'Juniper won 2-0-1', 'You won 2-0-1', 'You lost 0-2-1'],
    [matchWith({ kind: 'games', won: 1, lost: 0 }), 'Juniper won 1-0', 'You won 1-0', 'You lost 0-1'],
    [matchWith({ kind: 'win' }), 'Juniper won', 'You won', 'You lost'],
    [matchWith({ kind: 'loss' }), 'Okafor won', 'You lost', 'You won'],
    [matchWith({ kind: 'draw' }), 'Draw', 'You drew', 'You drew'],
    [matchWith({ kind: 'intentional-draw' }), 'Agreed draw', 'Agreed draw', 'Agreed draw'],
    [matchWith({ kind: 'concede' }), 'Juniper conceded. Okafor won.', 'You conceded. Okafor won.', 'Juniper conceded. You won.'],
    [matchWith({ kind: 'concede', won: 1 }, 'b'), 'Okafor conceded. Juniper won.', 'Okafor conceded. You won.', 'You conceded. Juniper won.'],
    [matchWith({ kind: 'games', won: 2, lost: 0 }, 'a', 'dropped'), 'Okafor dropped. Juniper won.', 'Okafor dropped. You won.', 'You dropped. Juniper won.'],
    [matchWith({ kind: 'double-loss' }), 'Both players lost', 'You both lost', 'You both lost'],
    [matchWith(null), 'No result yet', 'No result yet', 'No result yet'],
  ];
  for (const [match, both, asA, asB] of rows) {
    assert.equal(keep(resultText(match, NAMES)), both);
    assert.equal(keep(myResultText(match, 'a', NAMES)), asA, both);
    assert.equal(keep(myResultText(match, 'b', NAMES)), asB, both);
  }
});

test('the bye, and names that are gone', () => {
  const bye: Match = { table: null, a: '1', b: null, result: { winner: 'a', games: { a: 2, b: 0, drawn: 0 } }, reportedBy: null, dispute: null };
  assert.equal(keep(resultText(bye, NAMES)), 'Juniper has the bye');
  assert.equal(keep(myResultText(bye, 'a', NAMES)), 'You have the bye');
  const view = { cubes: [], players: [{ id: '1', handle: 'Juniper' }] } as unknown as PublicView;
  const gone = matchWith({ kind: 'games', won: 0, lost: 2 });
  assert.equal(keep(resultText(gone, namesOf(view))), 'a removed player won 2-0');
  assert.equal(resultText(gone, { players: new Map(), cubes: new Map() }), '2 won 2-0', 'a bare map falls back to the id, as the engine words do');
});

test('a hostile name is passed through as text for the template to escape', () => {
  const names: Names = { players: new Map([['1', '<img src=x>'], ['2', 'Okafor']]), cubes: new Map() };
  assert.equal(resultText(matchWith({ kind: 'win' }), names), '<img src=x> won');
});

// ---------- notices ----------

test('every notice kind has words for a player and for a host', () => {
  const notices: PodNotice[] = [
    { kind: 'same-report' },
    { kind: 'dispute', round: 2, table: 3 },
    { kind: 'dispute', round: 2, table: null },
    { kind: 'stale', rounds: [2] },
    { kind: 'stale', rounds: [2, 3] },
    { kind: 'stale', rounds: [2, 3, 4] },
    { kind: 'conceded', round: 2, winner: '1' },
    { kind: 'reopened', round: 2, table: 3 },
    { kind: 'reopened', round: 2, table: null },
    { kind: 'late', missed: [] },
    { kind: 'late', missed: [1] },
    { kind: 'late', missed: [1, 2] },
  ];
  const kinds = new Set(notices.map((notice) => notice.kind));
  assert.deepEqual([...kinds].sort(), ['conceded', 'dispute', 'late', 'reopened', 'same-report', 'stale']);
  for (const notice of notices) {
    for (const viewer of ['player', 'host'] as const) {
      const text = keep(noticeText(notice, NAMES, viewer));
      assert.ok(text.length > 10 && /[.]$/.test(text), `${notice.kind} for a ${viewer}: ${text}`);
    }
  }
});

test('notice words', () => {
  assert.equal(noticeText({ kind: 'same-report' }, NAMES, 'player'), 'That matches the score already in.');
  assert.equal(noticeText({ kind: 'dispute', round: 2, table: 3 }, NAMES, 'player'), 'Your score differs from the one on record. Talk it over, or ask a host.');
  assert.match(noticeText({ kind: 'dispute', round: 2, table: 3 }, NAMES, 'host'), /^Round 2, match 3: /);
  assert.match(noticeText({ kind: 'dispute', round: 2, table: null }, NAMES, 'host'), /^Round 2: /);
  assert.equal(noticeText({ kind: 'stale', rounds: [2] }, NAMES, 'player'), 'An earlier result changed after round 2 was paired.');
  assert.equal(noticeText({ kind: 'stale', rounds: [2, 3, 4] }, NAMES, 'host'), 'An earlier result changed after rounds 2, 3 and 4 were paired. Check the pairings.');
  assert.equal(noticeText({ kind: 'stale', rounds: [] }, NAMES, 'host'), '');
  assert.equal(noticeText({ kind: 'conceded', round: 2, winner: '1' }, NAMES, 'host'), 'The open match in round 2 goes to Juniper.');
  assert.equal(noticeText({ kind: 'reopened', round: 2, table: 3 }, NAMES, 'host'), 'Round 2, match 3 is open again.');
  assert.equal(noticeText({ kind: 'late', missed: [] }, NAMES, 'host'), 'Added to the pod.');
  assert.equal(noticeText({ kind: 'late', missed: [1] }, NAMES, 'host'), 'Added to the pod. Round 1 counts as a loss.');
  assert.equal(noticeText({ kind: 'late', missed: [1, 2] }, NAMES, 'host'), 'Added to the pod. Rounds 1 and 2 count as losses.');
  assert.equal(noticeText({ kind: 'later' } as unknown as PodNotice, NAMES, 'player'), '', 'a kind from a newer server says nothing');
});

// ---------- the time of day ----------

test('time text is a 12 hour time in the device zone', () => {
  // Built from local parts, so this holds in any zone the test runs in.
  const at = (hours: number, minutes: number): number => new Date(2026, 11, 15, hours, minutes, 30).getTime();
  assert.equal(timeText(at(21, 41)), '9:41 pm');
  assert.equal(timeText(at(9, 5)), '9:05 am');
  assert.equal(timeText(at(0, 0)), '12:00 am');
  assert.equal(timeText(at(12, 0)), '12:00 pm');
  assert.equal(timeText(at(23, 59)), '11:59 pm');
  assert.equal(timeText(Number.NaN), '');
  assert.equal(timeText(Number.POSITIVE_INFINITY), '');
  assert.equal(timeText(8.64e15 + 1), '');
  keep(timeText(at(21, 41)));
});

// ---------- the house rules, on every sentence above ----------

test('no sentence holds the working words, a long dash or a lowercase Cube', () => {
  const sentences = [...seen, ...Object.values(PAGE_MESSAGES), ...Object.values(PAGE_POD_MESSAGES), ASK_HOST_MESSAGE];
  assert.ok(sentences.length > 150, `the sentences are read (${sentences.length})`);
  for (const text of sentences) {
    assert.ok(!WORKING_WORDS.test(text), text);
    assert.ok(!DASH.test(text), text);
    assert.ok(!/\bcubes?\b/.test(text), text);
    assert.ok(!/\s{2,}|^\s|\s$/.test(text), `spacing: "${text}"`);
    assert.ok(!text.includes('undefined') && !text.includes('NaN') && !text.includes('[object'), text);
  }
});

// ---------- M3: the labels of the room, paper, install, the record and the owner page ----------

test('M3: no label holds a working word, a long dash, a lowercase Cube or "the host"', () => {
  const tables: Record<string, Readonly<Record<string, string>>> = { SCREEN_LABEL, PRINT_LABEL, ROOM_LABEL, INSTALL_LABEL, OWNER_LABEL, RECORD_LABEL };
  // The one sentence the spec gives word for word (section 10.1).
  const SPEC_SENTENCE = 'The host has a new code. Open the new screen link.';
  let read = 0;
  for (const [name, table] of Object.entries(tables)) {
    assert.ok(Object.keys(table).length > 0, `${name} has words`);
    for (const [key, text] of Object.entries(table)) {
      const at = `${name}.${key}: "${text}"`;
      read += 1;
      assert.ok(typeof text === 'string' && text.trim() !== '', at);
      assert.ok(!WORKING_WORDS.test(text), at);
      assert.ok(!DASH.test(text), at);
      assert.ok(!/\bcubes?\b/.test(text), at);
      assert.ok(!/\s{2,}|^\s|\s$/.test(text), `spacing, ${at}`);
      // "The host page", "the host link" and "the host key" name things, not a person.
      assert.ok(!/\bthe host\b(?! (?:page|console|links?|key)\b)/i.test(text.replace(SPEC_SENTENCE, '')), at);
    }
  }
  assert.ok(read > 100, `the labels are read (${read})`);
  assert.ok(Object.values(SCREEN_LABEL).includes(SPEC_SENTENCE), 'the spec sentence is on the screen as written');
});
