// The printed sheets and the host's print view, drawn from recorded moments. The markup is read back: each sheet
// with its words, the foot on every page, known acts only, no `style` and no `on...` attribute, user text escaped,
// and nothing private (a ranking, a seat reason, a vote, a note, the door key as text) on paper.
// Spec: docs/drafts/PAGES.md sections 10.2 and 10.5.
// Run: node --test tests/drafts/client/render-print.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { MOMENTS, moment, poison, POISON_MARK, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import { defaultPick, isPrintSheet, PRINT_LABEL, PRINT_SHEETS, printChoices, printSheets, printView } from '../../../src/lib/drafts/client/render-print.ts';
import type { PrintDoor, PrintModel, PrintPick, PrintSheet } from '../../../src/lib/drafts/client/render-print.ts';
import { shortAddress } from '../../../src/lib/drafts/client/route.ts';
import { timeText } from '../../../src/lib/drafts/client/text.ts';
import type { Snapshot } from '../../../src/lib/drafts/shared.ts';

const L = PRINT_LABEL;
const ORIGIN = 'https://theludarium.com';
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const ACTS = new Set<string>(Object.values(HOST_ACT));
const WORKING_WORDS = /flight|ballot|stag(?:e|ed|ing)\b|\btables?\b/i;
const host = (name: string): Snapshot => structuredClone(moment(name).views.host);

function doorOf(snap: Snapshot): PrintDoor {
  const door = snap.host?.door;
  return door && typeof door.key === 'string' && typeof door.code === 'string' ? { key: door.key, code: door.code } : null;
}

function modelOf(snap: Snapshot, pick: PrintPick, door: PrintDoor = doorOf(snap)): PrintModel {
  return { view: snap, version: snap.version, door, origin: ORIGIN, nowMs: Date.parse('2026-12-15T19:30:00.000Z'), pick };
}

const pick = (sheet: PrintSheet, round: number | null = null): PrintPick => ({ sheet, round });
const pages = (markup: string): string[] => markup.split('<section class="dr-print-sheet ').slice(1);
const count = (markup: string, piece: string): number => markup.split(piece).length - 1;
const text = (markup: string): string => plain({ html: markup } as Safe);

/** The checks every piece of print markup passes. */
function inert(markup: string, at: string): void {
  for (const tag of markup.matchAll(/<[^>]*>/g)) {
    const bare = tag[0].replace(/"[^"]*"/g, '""');
    assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${at}: an on... attribute in ${tag[0]}`);
    assert.ok(!/\sstyle\s*=/i.test(bare), `${at}: a style attribute in ${tag[0]}`);
  }
  assert.ok(!/<script/i.test(markup) && !/<img/i.test(markup), `${at}: a script or image tag`);
  assert.ok(!/url\(/i.test(markup) && !/\shref=/.test(markup), `${at}: no link and no loaded picture on paper`);
  assert.ok(!DASH.test(markup), `${at}: a dash`);
  for (const match of markup.matchAll(/data-act="([^"]*)"/g)) assert.ok(ACTS.has(match[1]), `${at}: unknown act ${match[1]}`);
  for (const match of markup.matchAll(/<button\b[^>]*>/g)) assert.match(match[0], /type="button"/, `${at}: a button with no type`);
}

test('the labels are plain words, and every sheet has one', () => {
  for (const [key, words] of Object.entries(L)) {
    assert.ok(words.length > 0 && !DASH.test(words), key);
    assert.ok(!WORKING_WORDS.test(words), `${key}: ${words}`);
    assert.ok(!/\bcubes?\b/.test(words), `${key}: Cube takes a capital`);
  }
  assert.deepEqual([...PRINT_SHEETS], ['door', 'tents', 'seats', 'pairings', 'standings', 'blanks']);
  for (const sheet of PRINT_SHEETS) assert.ok(isPrintSheet(sheet) && L[sheet].length > 0);
  for (const bad of ['', 'Door', 'screen', null, undefined, 3, {}]) assert.equal(isPrintSheet(bad), false);
});

test('printChoices says what is ready at each moment, and why not', () => {
  const ready = (name: string): Record<string, boolean> => {
    const snap = host(name);
    return Object.fromEntries(printChoices(snap, doorOf(snap)).map((row) => [row.sheet, row.ready]));
  };
  assert.deepEqual(ready('lobby'), { door: true, tents: false, seats: false, pairings: false, standings: false, blanks: true });
  assert.deepEqual(ready('seated'), { door: true, tents: true, seats: true, pairings: false, standings: false, blanks: true });
  assert.deepEqual(ready('round-1-open'), { door: true, tents: true, seats: true, pairings: true, standings: true, blanks: true });
  assert.deepEqual(ready('three-pods'), { door: true, tents: true, seats: true, pairings: true, standings: true, blanks: true });
  assert.deepEqual(ready('finished'), { door: true, tents: true, seats: true, pairings: true, standings: true, blanks: true });
  assert.deepEqual(ready('closed'), { door: false, tents: true, seats: true, pairings: true, standings: true, blanks: true });
  assert.deepEqual(ready('frozen'), { door: false, tents: true, seats: true, pairings: true, standings: true, blanks: true });

  const lobby = host('lobby');
  const rows = printChoices(lobby, null);
  assert.deepEqual(
    rows.map((row) => [row.sheet, row.label, row.why]),
    [
      ['door', L.door, L.whyNoDoor],
      ['tents', L.tents, L.whyNoPods],
      ['seats', L.seats, L.whyNoPods],
      ['pairings', L.pairings, L.whyNoRound],
      ['standings', L.standings, L.whyNoResults],
      ['blanks', L.blanks, null],
    ],
  );
  const closed = host('closed');
  assert.equal(printChoices(closed, doorOf(closed))[0].why, L.whyClosed, 'a closed draft has no door to print, key or not');
  assert.deepEqual(printChoices(host('drop'), null).find((row) => row.sheet === 'pairings')?.rounds, [1, 2]);
  assert.deepEqual(printChoices(host('three-pods-done'), null).find((row) => row.sheet === 'pairings')?.rounds, [1, 2, 3]);
  for (const row of printChoices(host('drop'), null)) if (row.sheet !== 'pairings') assert.deepEqual(row.rounds, []);
  for (const m of MOMENTS) for (const row of printChoices(m.views.host, null)) assert.equal(row.ready, row.why === null, m.name);
});

test('defaultPick follows the night', () => {
  const of = (name: string, withDoor = true): PrintPick => {
    const snap = host(name);
    return defaultPick(snap, withDoor ? doorOf(snap) : null);
  };
  assert.deepEqual(of('lobby'), { sheet: 'door', round: null });
  assert.deepEqual(of('lobby', false), { sheet: 'blanks', round: null });
  assert.deepEqual(of('rankings-in'), { sheet: 'door', round: null });
  assert.deepEqual(of('seated'), { sheet: 'seats', round: null });
  assert.deepEqual(of('twelve-three-cubes-seated'), { sheet: 'seats', round: null });
  assert.deepEqual(of('round-1-open'), { sheet: 'pairings', round: null });
  assert.deepEqual(of('three-pods'), { sheet: 'pairings', round: null });
  assert.deepEqual(of('round-3-done'), { sheet: 'pairings', round: null });
  assert.deepEqual(of('finished'), { sheet: 'standings', round: null });
  assert.deepEqual(of('three-pods-done'), { sheet: 'standings', round: null });
  assert.deepEqual(of('closed'), { sheet: 'standings', round: null });
  assert.deepEqual(of('frozen'), { sheet: 'standings', round: null });
  for (const m of MOMENTS) {
    const snap = m.views.host;
    const chosen = defaultPick(snap, doorOf(snap));
    assert.ok(printChoices(snap, doorOf(snap)).find((row) => row.sheet === chosen.sheet)?.ready, `${m.name}: the default is ready`);
  }
});

test('the door sign holds the title, the QR, the code, the short address and three steps', () => {
  const snap = host('lobby');
  const door = doorOf(snap);
  assert.ok(door !== null);
  const markup = printSheets(modelOf(snap, pick('door'))).html;
  inert(markup, 'door');
  assert.equal(pages(markup).length, 1);
  assert.match(markup, /^<div class="dr-print" data-print="door"><section class="dr-print-sheet dr-print-sheet--door">/);
  assert.ok(markup.includes(`<h3 class="dr-print-title">${snap.draft.title}</h3>`));
  assert.ok(markup.includes(`aria-label="QR code to join ${snap.draft.title}"`));
  assert.equal(count(markup, '<svg class="qr"'), 1);
  assert.ok(markup.includes(`<p class="dr-print-code">${door.code}</p>`));
  assert.ok(markup.includes(`<p class="dr-print-address">${shortAddress(ORIGIN)}</p>`));
  assert.equal(count(markup, '<li>'), 3);
  const said = text(markup);
  assert.ok(said.includes(L.stepScan) && said.includes(L.stepName) && said.includes(L.stepRank));
  assert.ok(said.includes(`Or go to ${shortAddress(ORIGIN)} and type the door code.`));
  assert.ok(!markup.includes(door.key), 'the key is in the QR picture only, never as text');
  assert.ok(!markup.includes('#d=') && !markup.includes('https://'), 'no link is written out');

  const one = host('lobby-one-cube');
  const oneSaid = text(printSheets(modelOf(one, pick('door'))).html);
  assert.ok(oneSaid.includes(L.stepWait) && !oneSaid.includes(L.stepRank), 'with one Cube there is nothing to rank');
});

test('a door sign with no door, or on a record, prints nothing', () => {
  assert.equal(printSheets(modelOf(host('lobby'), pick('door'), null)).html, '<div class="dr-print" data-print="door"></div>');
  const closed = host('closed');
  assert.equal(printSheets(modelOf(closed, pick('door'), { key: 'KS1GZWCVIJiTa9jOxFGfQA', code: 'DQV58' })).html, '<div class="dr-print" data-print="door"></div>');
  // A link too long for the QR still gives the code.
  const long = printSheets({ ...modelOf(host('lobby'), pick('door')), origin: `https://${'a'.repeat(400)}.example` }).html;
  assert.ok(long.includes(L.noQr) && !long.includes('<svg') && long.includes('dr-print-code'));
});

test('pod tents: one page a pod, the pod number and the Cube name on both faces', () => {
  for (const name of ['seated', 'twelve-three-cubes-seated', 'three-pods']) {
    const snap = host(name);
    const markup = printSheets(modelOf(snap, pick('tents'))).html;
    inert(markup, name);
    const sheets = pages(markup);
    assert.equal(sheets.length, snap.pods.length, name);
    snap.pods.forEach((pod, i) => {
      const cube = snap.cubes.find((item) => item.id === pod.cubeId)?.name ?? '';
      assert.equal(count(sheets[i], `<p class="dr-print-tent__pod">Pod ${pod.table}</p>`), 2, name);
      assert.equal(count(sheets[i], `<p class="dr-print-tent__cube">${cube}</p>`), 2, name);
      assert.equal(count(sheets[i], 'aria-hidden="true"'), 1, 'the turned face is read once');
      assert.ok(sheets[i].includes(L.fold));
    });
  }
  assert.equal(pages(printSheets(modelOf(host('lobby'), pick('tents'))).html).length, 0);
});

test('seats: each pod with its Cube and seats in order; one pod has no find-your-pod list', () => {
  const snap = host('seated');
  const markup = printSheets(modelOf(snap, pick('seats'))).html;
  inert(markup, 'seated');
  const sheets = pages(markup);
  assert.equal(sheets.length, 1);
  assert.ok(!markup.includes(L.findHead));
  const pod = snap.pods[0];
  const cube = snap.cubes.find((item) => item.id === pod.cubeId)?.name ?? '';
  assert.ok(sheets[0].includes(`<h3 class="dr-print-h">Pod ${pod.table}, seats</h3>`) && sheets[0].includes(`<p class="dr-print-cube">${cube}`));
  const names = new Map(snap.players.map((player) => [player.id, player.handle]));
  const rows = [...sheets[0].matchAll(/<tr><td class="dr-print-num">(\d+)<\/td><th scope="row">([^<]*)/g)].map((m) => [Number(m[1]), m[2]]);
  assert.deepEqual(
    rows,
    [...pod.state.players].sort((a, b) => a.seat - b.seat).map((player) => [player.seat, names.get(player.id)]),
  );
});

test('seats with 2 or more pods: the A to Z list comes first, sorted and complete', () => {
  for (const name of ['twelve-three-cubes-seated', 'three-pods', 'three-pods-done']) {
    const snap = host(name);
    const markup = printSheets(modelOf(snap, pick('seats'))).html;
    inert(markup, name);
    const sheets = pages(markup);
    assert.equal(sheets.length, snap.pods.length + 1, name);
    assert.ok(sheets[0].includes(`<h3 class="dr-print-h">${L.findHead}</h3>`), name);
    const rows = [...sheets[0].matchAll(/<tr><th scope="row">([^<]*)<\/th><td>Pod (\d+)<\/td><td>(\d+)<\/td><\/tr>/g)].map((m) => ({ name: m[1], pod: Number(m[2]), seat: Number(m[3]) }));
    const names = new Map(snap.players.map((player) => [player.id, player.handle]));
    const want = snap.pods.flatMap((pod) => pod.state.players.map((player) => ({ name: names.get(player.id) ?? '', pod: pod.table, seat: player.seat })));
    assert.equal(rows.length, want.length, `${name}: every seated player is listed`);
    const key = (row: { name: string; pod: number; seat: number }): string => `${row.name}|${row.pod}|${row.seat}`;
    assert.deepEqual(rows.map(key).sort(), want.map(key).sort(), name);
    const lower = rows.map((row) => row.name.toLowerCase());
    assert.deepEqual(lower, [...lower].sort(), `${name}: A to Z`);
    assert.equal(new Set(rows.map((row) => row.name)).size, rows.length, `${name}: each name once`);
    snap.pods.forEach((pod, i) => assert.ok(sheets[i + 1].includes(`<h3 class="dr-print-h">Pod ${pod.table}, seats</h3>`), name));
  }
});

test('a dropped player keeps the seat on paper, marked in words', () => {
  const snap = host('drop');
  const dropped = snap.pods[0].state.players.filter((player) => player.droppedAfter !== null);
  assert.ok(dropped.length >= 1);
  const markup = printSheets(modelOf(snap, pick('seats'))).html;
  assert.equal(count(markup, `(${L.dropped})`), dropped.length);
});

const azRows = (sheet: string): { name: string; pod: number; match: string; plays: string }[] =>
  [...sheet.matchAll(/<tr><th scope="row">([^<]*)<\/th><td>Pod (\d+)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g)].map((m) => ({ name: m[1], pod: Number(m[2]), match: m[3], plays: m[4] }));

test('pairings: every player of the round appears once A to Z, then each pod with slips for its matches', () => {
  for (const [name, round] of [
    ['round-1-open', 1],
    ['three-pods', 1],
    ['drop', 2],
    ['three-pods-done', 3],
  ] as const) {
    const snap = host(name);
    const markup = printSheets(modelOf(snap, pick('pairings', round))).html;
    inert(markup, name);
    const sheets = pages(markup);
    const playing = snap.pods.filter((pod) => pod.state.rounds.some((item) => item.number === round));
    assert.equal(sheets.length, playing.length + 1, name);
    assert.ok(sheets[0].includes(`<h3 class="dr-print-h">Pairings, round ${round}</h3>`), name);
    const names = new Map(snap.players.map((player) => [player.id, player.handle]));
    const want = playing.flatMap((pod) => (pod.state.rounds.find((item) => item.number === round)?.matches ?? []).flatMap((match) => (match.b === null ? [match.a] : [match.a, match.b]))).map((id) => names.get(id) ?? '');
    const rows = azRows(sheets[0]);
    assert.deepEqual(rows.map((row) => row.name).sort(), [...want].sort(), `${name}: each player once`);
    const lower = rows.map((row) => row.name.toLowerCase());
    assert.deepEqual(lower, [...lower].sort(), `${name}: A to Z`);
    // Each row names the other player of the same match.
    for (const row of rows) {
      const other = rows.find((item) => item.name === row.plays);
      assert.ok(other && other.plays === row.name && other.match === row.match && other.pod === row.pod, `${name}: ${row.name}`);
    }
    playing.forEach((pod, i) => {
      const sheet = sheets[i + 1];
      const matches = pod.state.rounds.find((item) => item.number === round)?.matches ?? [];
      const played = matches.filter((match) => match.b !== null);
      assert.ok(sheet.includes(`<h3 class="dr-print-h">Pod ${pod.table}, round ${round}</h3>`), name);
      assert.equal(count(sheet, '<div class="dr-print-slip">'), played.length, `${name}: a slip a match`);
      assert.equal(count(sheet, '<span class="dr-print-box" aria-hidden="true"></span>'), played.length * 5, `${name}: five choices a slip`);
      for (const match of played) {
        const a = names.get(match.a) ?? '';
        const b = names.get(match.b as string) ?? '';
        assert.ok(sheet.includes(`<p class="dr-print-slip__where">Pod ${pod.table}, round ${round}, match ${match.table}</p><p class="dr-print-slip__who">${a} vs ${b}</p>`), name);
        for (const mark of [`${a} won 2-0`, `${a} won 2-1`, `${b} won 2-1`, `${b} won 2-0`, L.draw]) assert.ok(sheet.includes(`<span>${mark}</span>`), `${name}: ${mark}`);
      }
    });
  }
});

test('the bye is on the pairings sheets once, and has no slip', () => {
  const snap = host('round-1-open');
  const round = snap.pods[0].state.rounds[0];
  const last = round.matches[round.matches.length - 1];
  const sitsOut = last.b as string;
  last.b = null;
  last.table = null;
  last.result = { winner: 'a', games: { a: 2, b: 0, drawn: 0 } } as typeof last.result;
  const names = new Map(snap.players.map((player) => [player.id, player.handle]));
  const sheets = pages(printSheets(modelOf(snap, pick('pairings', 1))).html);
  const rows = azRows(sheets[0]);
  const bye = rows.filter((row) => row.match === L.bye);
  assert.equal(bye.length, 1);
  assert.equal(bye[0].name, names.get(last.a));
  assert.equal(bye[0].plays, L.byePlays);
  assert.equal(rows.length, round.matches.length * 2 - 1);
  assert.ok(!rows.some((row) => row.name === names.get(sitsOut)), 'a player with no match this round is not listed');
  assert.equal(count(sheets[1], '<div class="dr-print-slip">'), round.matches.length - 1);
  assert.ok(sheets[1].includes(`<tr><td class="dr-print-num">${L.bye}</td><td>${names.get(last.a)}</td>`));
  assert.ok(sheets[1].indexOf(`<td class="dr-print-num">${L.bye}</td>`) > sheets[1].indexOf('<td class="dr-print-num">1</td>'), 'the bye row is last');
});

test('pairings pick the latest round unless told one that exists', () => {
  const snap = host('drop');
  const head = (round: number | null): string => pages(printSheets(modelOf(snap, pick('pairings', round))).html)[0];
  assert.ok(head(null).includes('Pairings, round 2'));
  assert.ok(head(1).includes('Pairings, round 1'));
  assert.ok(head(9).includes('Pairings, round 2'));
  assert.ok(head(Number.NaN).includes('Pairings, round 2'));
  // A pod that has not reached the round is left out.
  const three = host('three-pods');
  const sheets = pages(printSheets(modelOf(three, pick('pairings', 1))).html);
  assert.equal(sheets.length, 3);
  assert.ok(!sheets.join('').includes('Pod 2, round 1'));
  // A result that is in shows on the pod sheet.
  assert.ok(text(printSheets(modelOf(host('round-1-open'), pick('pairings', 1))).html).includes('won 2-0'));
  assert.equal(pages(printSheets(modelOf(host('seated'), pick('pairings'))).html).length, 0);
});

test('standings: a page a pod, then the whole event when there is one', () => {
  const one = host('finished');
  const single = printSheets(modelOf(one, pick('standings'))).html;
  inert(single, 'finished');
  assert.equal(pages(single).length, 1);
  assert.ok(single.includes(`<h3 class="dr-print-h">Pod 1, standings</h3>`) && single.includes(`<caption>${L.final}</caption>`) && !single.includes(L.eventHead));
  assert.equal(count(pages(single)[0], '<th scope="row">'), one.pods[0].standings.rows.length);

  const open = printSheets(modelOf(host('round-1-open'), pick('standings'))).html;
  assert.ok(open.includes(`<caption>${L.notFinal}</caption>`));

  const done = host('three-pods-done');
  const all = printSheets(modelOf(done, pick('standings'))).html;
  inert(all, 'three-pods-done');
  const sheets = pages(all);
  assert.equal(sheets.length, 4);
  assert.ok(sheets[3].includes(`<h3 class="dr-print-h">${L.eventHead}</h3>`) && sheets[3].includes(`<caption>${L.final}</caption>`));
  assert.equal(count(sheets[3], '<th scope="row">'), done.standings?.length);
  const names = new Map(done.players.map((player) => [player.id, player.handle]));
  const first = done.standings?.[0];
  assert.ok(first && sheets[3].includes(`<tr><td class="dr-print-num">${first.place}</td><th scope="row">${names.get(first.player)}</th><td class="dr-print-num">${first.points}</td><td class="dr-print-num">${first.wins}-${first.losses}-${first.draws}</td>`));

  // A pod still drafting has no page; the event page says it is not final.
  const mid = pages(printSheets(modelOf(host('three-pods'), pick('standings'))).html);
  assert.equal(mid.length, 3);
  assert.ok(!mid.join('').includes('Pod 2, standings') && mid[2].includes(L.eventHead) && mid[2].includes(`<caption>${L.notFinal}</caption>`));

  for (const name of ['closed', 'frozen']) assert.equal(pages(printSheets(modelOf(host(name), pick('standings'))).html).length, 1, name);
  assert.equal(pages(printSheets(modelOf(host('seated'), pick('standings'))).html).length, 0);
});

test('blanks: a roster, a pairing sheet and result slips, at any moment', () => {
  for (const name of ['lobby', 'three-pods', 'frozen']) {
    const markup = printSheets(modelOf(host(name), pick('blanks'), null)).html;
    inert(markup, name);
    const sheets = pages(markup);
    assert.equal(sheets.length, 3, name);
    assert.ok(sheets[0].includes(`<h3 class="dr-print-h">${L.blankRoster}</h3>`) && count(sheets[0], '<tr><td class="dr-print-num">') === 24);
    assert.ok(sheets[1].includes(`<h3 class="dr-print-h">${L.blankPairings}</h3>`) && count(sheets[1], '<tr><td class="dr-print-num">') === 8);
    assert.ok(sheets[2].includes(`<h3 class="dr-print-h">${L.blankSlips}</h3>`) && count(sheets[2], '<div class="dr-print-slip">') === 8);
    assert.ok(sheets[2].includes(`<span>${L.blankFirst} won 2-0</span>`) && sheets[2].includes(`<span>${L.blankSecond} won 2-1</span>`) && sheets[2].includes(`<span>${L.draw}</span>`));
  }
  // A pick that is not a sheet falls back to blanks.
  assert.match(printSheets(modelOf(host('lobby'), { sheet: 'nonsense' as PrintSheet, round: null })).html, /^<div class="dr-print" data-print="blanks">/);
});

test('every sheet of every moment has the foot: title, print time, version and the Fan Content line', () => {
  let seen = 0;
  for (const m of MOMENTS) {
    const snap = structuredClone(m.views.host);
    for (const sheet of PRINT_SHEETS) {
      const model = modelOf(snap, pick(sheet));
      const markup = printSheets(model).html;
      inert(markup, `${m.name} ${sheet}`);
      const ready = printChoices(snap, model.door).find((row) => row.sheet === sheet)?.ready;
      const sheets = pages(markup);
      assert.equal(sheets.length > 0, ready, `${m.name} ${sheet}: pages when ready, none when not`);
      for (const one of sheets) {
        seen += 1;
        assert.equal(count(one, '<footer class="dr-print-foot">'), 1, `${m.name} ${sheet}`);
        assert.ok(one.trimEnd().endsWith('</footer></section>') || one.includes('</footer></section>'), `${m.name} ${sheet}: the foot ends the page`);
        const foot = text(one.slice(one.indexOf('<footer class="dr-print-foot">')));
        assert.ok(foot.includes(snap.draft.title), `${m.name} ${sheet}: title`);
        assert.ok(foot.includes(`${L.printed} `) && foot.includes(timeText(model.nowMs)) && foot.includes('2026'), `${m.name} ${sheet}: time`);
        assert.ok(foot.includes(`${L.version} ${snap.version}`), `${m.name} ${sheet}: version`);
        assert.ok(foot.includes(L.fan), `${m.name} ${sheet}: Fan Content`);
      }
      assert.ok(!WORKING_WORDS.test(text(markup).replaceAll(snap.draft.title, '')), `${m.name} ${sheet}: a working word on paper: ${WORKING_WORDS.exec(text(markup))?.[0]}`);
    }
  }
  assert.ok(seen > 150);
  assert.ok(L.fan.includes('unofficial Fan Content') && L.fan.includes('Not approved or endorsed by Wizards'));
});

test('nothing private reaches paper: no ranking, reason, vote, note, token or key', () => {
  const MARK = 'PRIVATE-ZQX';
  const taint = (value: unknown): unknown => {
    if (typeof value === 'string') return `${MARK}${value}`;
    if (Array.isArray(value)) return value.map(taint);
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, taint(inner)]));
    return value;
  };
  for (const m of MOMENTS) {
    for (const viewer of ['host', 'player'] as const) {
      const snap = structuredClone(m.views[viewer]);
      const door = doorOf(m.views.host);
      // Every string of the host part and of the viewer's own part is marked. None may show.
      const loaded = { ...snap, host: taint(snap.host), me: taint(snap.me), secret: MARK } as unknown as Snapshot;
      for (const sheet of PRINT_SHEETS) {
        for (const draw of [printSheets, printView]) {
          const markup = draw(modelOf(loaded, pick(sheet), door)).html;
          assert.ok(!markup.includes(MARK), `${m.name} ${viewer} ${sheet}: private text on paper`);
          if (door !== null) assert.ok(!markup.includes(door.key), `${m.name} ${viewer} ${sheet}: the door key as text`);
          if (door !== null && sheet !== 'door') assert.ok(!markup.includes(door.code), `${m.name} ${viewer} ${sheet}: the door code off the door sign`);
          assert.ok(!/rank(ed|ing)?\b|avoid|\bnote\b|\bvotes?\b/i.test(text(markup).replaceAll(L.stepRank, '').replaceAll(snap.draft.title, '')), `${m.name} ${viewer} ${sheet}`);
        }
      }
    }
  }
});

test('poisoned names, titles and Cube names stay text on every sheet', () => {
  for (const name of ['lobby', 'seated', 'round-1-open', 'drop', 'three-pods', 'three-pods-done', 'closed']) {
    const snap = poisonNames(host(name));
    const door = doorOf(host(name));
    let shown = 0;
    for (const sheet of PRINT_SHEETS) {
      for (const draw of [printSheets, printView]) {
        const drawn = draw(modelOf(snap, pick(sheet), door));
        inert(drawn.html, `${name} ${sheet}`);
        assert.ok(!drawn.html.includes("alert('x')</script>"), `${name} ${sheet}: hostile text came through`);
        if (drawn.html.includes('&lt;script&gt;')) {
          shown += 1;
          assert.ok(plain(drawn).includes(POISON_MARK), `${name} ${sheet}: and reads back whole`);
        }
      }
    }
    assert.ok(shown >= 4, `${name}: the hostile text is shown as text`);
  }
});

test('a snapshot with every string poisoned still draws inert markup', () => {
  for (const name of ['lobby', 'round-1-open', 'three-pods-done', 'closed']) {
    const snap = poison(host(name));
    for (const sheet of PRINT_SHEETS) {
      for (const door of [null, { key: `${POISON_MARK}key`, code: `${POISON_MARK}code` }]) {
        const model: PrintModel = { view: snap, version: snap.version, door, origin: `${POISON_MARK}origin`, nowMs: Number.NaN, pick: pick(sheet, 1) };
        inert(printView(model).html, `${name} ${sheet}`);
        assert.doesNotThrow(() => defaultPick(snap, door));
      }
    }
  }
});

test('the print view: a picker, a Print button, Back and a hint, then the sheets', () => {
  const snap = host('drop');
  const view = printView(modelOf(snap, pick('pairings')));
  const markup = view.html;
  inert(markup, 'view');
  assert.match(markup, /^<div class="dr-h-view dr-stack dr-print-view"><section class="card dr-stack dr-print-tools">/);
  assert.ok(markup.endsWith(`${printSheets(modelOf(snap, pick('pairings'))).html}</div>`), 'the sheets follow the tools');
  assert.ok(markup.indexOf('dr-print-tools') < markup.indexOf('<div class="dr-print"'));
  const tools = markup.slice(0, markup.indexOf('<div class="dr-print"'));
  assert.ok(text(tools).includes(L.hint));
  const sheetPicks = [...tools.matchAll(/<button type="button" class="dr-print-pick" data-act="print-pick" data-value="([a-z]+)" aria-pressed="(true|false)">([^<]*)<\/button>/g)];
  assert.deepEqual(
    sheetPicks.map((m) => [m[1], m[2], m[3]]),
    PRINT_SHEETS.map((sheet) => [sheet, sheet === 'pairings' ? 'true' : 'false', L[sheet]]),
  );
  const roundPicks = [...tools.matchAll(/data-act="print-pick" data-value="pairings" data-round="(\d+)" aria-pressed="(true|false)">([^<]*)</g)];
  assert.deepEqual(
    roundPicks.map((m) => [m[1], m[2], m[3]]),
    [
      ['1', 'false', 'Round 1'],
      ['2', 'true', 'Round 2'],
    ],
  );
  assert.ok(tools.includes(`<button type="button" class="button" data-act="${HOST_ACT.printNow}">${L.printNow}</button>`));
  assert.ok(tools.includes(`<button type="button" class="button button--ghost" data-act="${HOST_ACT.printBack}">${L.back}</button>`));
  assert.equal(count(tools, 'role="group"'), 2);
  assert.equal(count(tools, `aria-label="${L.sheets}"`), 1);

  const round1 = printView(modelOf(snap, pick('pairings', 1))).html;
  assert.ok(round1.includes('data-round="1" aria-pressed="true"') && round1.includes('data-round="2" aria-pressed="false"'));
  // One round: no round row. Another sheet: no round row.
  assert.ok(!printView(modelOf(host('round-1-open'), pick('pairings'))).html.includes('data-round='));
  assert.ok(!printView(modelOf(snap, pick('seats'))).html.includes('data-round='));
});

test('a sheet that is not ready says why, and its Print button is off', () => {
  const snap = host('lobby');
  for (const [sheet, why] of [
    ['tents', L.whyNoPods],
    ['seats', L.whyNoPods],
    ['pairings', L.whyNoRound],
    ['standings', L.whyNoResults],
  ] as const) {
    const markup = printView(modelOf(snap, pick(sheet))).html;
    inert(markup, sheet);
    assert.ok(markup.includes(`<p class="dr-print-why" role="status">${why}</p>`), sheet);
    assert.ok(markup.includes(`data-act="${HOST_ACT.printNow}" disabled>`), sheet);
    assert.ok(markup.includes(`data-value="${sheet}" aria-pressed="true"`), sheet);
    assert.ok(markup.endsWith(`<div class="dr-print" data-print="${sheet}"></div></div>`), sheet);
    assert.ok(markup.includes(`data-act="${HOST_ACT.printBack}"`), 'Back always works');
  }
  const noDoor = printView(modelOf(snap, pick('door'), null)).html;
  assert.ok(noDoor.includes(L.whyNoDoor) && noDoor.includes(' disabled>'));
  const ready = printView(modelOf(snap, pick('door'))).html;
  assert.ok(!ready.includes('dr-print-why') && !ready.includes(' disabled'));
});

test('the same model draws the same markup, and the input is not changed', () => {
  const snap = host('three-pods');
  const before = JSON.stringify(snap);
  for (const sheet of PRINT_SHEETS) assert.equal(printView(modelOf(snap, pick(sheet))).html, printView(modelOf(snap, pick(sheet))).html);
  assert.equal(JSON.stringify(snap), before);
});
