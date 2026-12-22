// The record of a closed or frozen draft: the facts, the head card and every round of a pod. The markup is read
// back: known tags and acts only, user text escaped, each state with its words, and nothing private, since a host
// snapshot draws the same record as a stranger's. A live draft has no record.
// Spec: docs/drafts/PAGES.md sections 3.13, 4.9, 11.1 and 12.1.
// Run: node --test tests/drafts/client/render-record.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PLAYER_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { moment, MOMENTS, poison, POISON_MARK, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import { RECORD_LABEL, recordFacts, recordHead, roundHistory } from '../../../src/lib/drafts/client/render-record.ts';
import { fixWindowEnds, namesOf } from '../../../src/lib/drafts/client/select.ts';
import { DRAFT_LIMITS } from '../../../src/lib/drafts/shared.ts';
import type { PodView, PublicView, Snapshot } from '../../../src/lib/drafts/shared.ts';
import { a11yFaults } from './a11y.ts';

const L = RECORD_LABEL;
const ZONE = 'America/Indiana/Indianapolis';
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const TAGS = new Set(['section', 'p', 'h3', 'h4', 'time', 'ul', 'ol', 'li', 'span', 'strong', 'button']);
const SOURCE = new URL('../../../src/lib/drafts/client/render-record.ts', import.meta.url);

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const words = (safe: Safe | null): string => (safe === null ? '' : plain(safe));

/** A live snapshot as it would read once closed at its own `now`. */
function close(snapshot: Snapshot, status: 'closed' | 'frozen' = 'closed'): Snapshot {
  const out = copy(snapshot);
  out.draft.status = status;
  out.draft.closedAt = snapshot.now;
  out.draft.doorOpen = false;
  return out;
}

const head = (view: PublicView, me: string | null, over: { nowMs?: number; timeZone?: string } = {}): Safe | null =>
  recordHead(view, namesOf(view), { me, nowMs: over.nowMs ?? Date.parse((view as Snapshot).now), timeZone: over.timeZone ?? ZONE });

/** Reads markup back and holds it to the rules of the page. `hostile` skips the house-style text rules. */
function check(safe: Safe | null, where: string, hostile = false): void {
  if (safe === null) return;
  const text = safe.html;
  assert.ok(!text.includes(POISON_MARK), `${where}: a hostile string came through whole`);
  assert.ok(!text.includes('[object Object]') && !/\bundefined\b|\bNaN\b|>null</.test(text), `${where}: a value that is not text`);
  for (const match of text.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|[^">])*)>/g)) {
    const [, tag, rest] = match;
    assert.ok(TAGS.has(tag), `${where}: tag <${tag}> is not one the record writes`);
    const bare = rest.replace(/"[^"]*"/g, '""');
    assert.ok(!/\sstyle\s*=/i.test(bare), `${where}: a style attribute in <${tag}>`);
    assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${where}: an event attribute in <${tag}>`);
    assert.ok(!/=\s*[^"\s]/.test(bare), `${where}: an unquoted attribute value in <${tag}>`);
    assert.ok(!/\s(href|src|id|name)\s*=/i.test(bare), `${where}: an attribute the record never writes in <${tag}>`);
  }
  assert.ok(!/[<>]/.test(text.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '')), `${where}: a stray angle bracket`);
  for (const button of text.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
    assert.ok(button[2].replace(/<[^>]*>/g, '').trim() !== '', `${where}: a button with no name`);
    assert.ok(/\stype="button"/.test(button[1]), `${where}: a button with no type`);
  }
  for (const act of text.matchAll(/data-act="([^"]*)"/g)) assert.equal(act[1], PLAYER_ACT.copyRecord, `${where}: act ${act[1]}`);
  for (const cls of text.matchAll(/class="([^"]*)"/g)) for (const name of cls[1].split(' ')) assert.match(name, /^(dr-r-[\w-]+|card|eyebrow|button|button--ghost|dr-chip|dr-chip--live)$/, `${where}: class ${name}`);
  assert.deepEqual(a11yFaults(text), [], `${where}: accessible`);
  if (!hostile) {
    const said = plain(safe);
    assert.ok(!DASH.test(said), `${where}: a dash in the text`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(said), `${where}: a lowercase Cube word`);
    assert.ok(!/\b(flight|ballot|stage[ds]?)\b/i.test(said), `${where}: a code word on the page`);
    assert.ok(!/\bthe host\b/i.test(said), `${where}: "the host" in the text`);
  }
}

test('a live draft has no record', () => {
  let live = 0;
  for (const m of MOMENTS) {
    for (const view of [m.views.stranger, m.views.player, m.views.host]) {
      if (view.draft.status !== 'live') continue;
      live += 1;
      assert.equal(recordFacts(view, namesOf(view)), null, `${m.name}: no facts while live`);
      assert.equal(head(view, view.me?.playerId ?? null), null, `${m.name}: no head while live`);
    }
  }
  assert.ok(live > 50);
});

test('the closed moment: the facts, the head card and the fix line', () => {
  const view = moment('closed').views.player;
  const names = namesOf(view);
  const facts = recordFacts(view, names);
  const closedAt = Date.parse(view.draft.closedAt as string);
  assert.deepEqual(facts, {
    status: 'closed',
    players: 8,
    pods: 1,
    rounds: 3,
    closedAt,
    fixesUntil: closedAt + DRAFT_LIMITS.fixWindowDays * 86_400_000,
    winners: [{ podId: '1', table: 1, cube: 'Thicket', name: 'Rook' }],
    eventWinner: null,
  });
  assert.equal(facts?.fixesUntil, fixWindowEnds(view));
  const card = head(view, view.me?.playerId ?? null);
  check(card, 'closed');
  const said = words(card);
  assert.ok(card !== null && card.html.startsWith('<section class="card dr-r-head" aria-label="The record of this draft"><p class="eyebrow">Closed</p>'));
  assert.ok(card.html.includes(`<h3 class="dr-r-head__title">${view.draft.title}</h3>`));
  assert.ok(card.html.includes(`<time datetime="${view.draft.closedAt}">Saturday, December 12, 2026</time>`));
  assert.ok(said.includes('8 players, 1 pod, 3 rounds'));
  assert.ok(said.includes('Pod 1, Thicket: Rook won'));
  assert.ok(said.includes('You finished 3rd of 8. 1-0-2, 5 points.'));
  assert.ok(said.includes('Hosts can still fix results until Saturday, December 19 at 4:55 pm.'));
  assert.ok(!said.includes(L.night), 'one pod has no whole-night line');
  assert.ok(card.html.endsWith(`<p class="dr-r-head__actions"><button type="button" class="button button--ghost dr-r-head__copy" data-act="${PLAYER_ACT.copyRecord}">${L.copy}</button></p></section>`));
  assert.equal((card.html.match(/<button\b/g) ?? []).length, 1, 'one button');
});

test('the date and the fix time are told in the zone asked for', () => {
  const view = moment('closed').views.player;
  assert.ok(words(head(view, null, { timeZone: 'UTC' })).includes('until Saturday, December 19 at 9:55 pm.'));
  assert.ok(words(head(view, null, { timeZone: 'Asia/Tokyo' })).includes('Sunday, December 13, 2026'));
  assert.ok(words(head(view, null, { timeZone: 'Asia/Tokyo' })).includes('until Sunday, December 20 at 6:55 am.'));
  // A zone the device does not know falls back to the device's own, and still tells a day.
  const odd = words(head(view, null, { timeZone: 'Not/AZone' }));
  assert.match(odd, /day, December 1[23], 2026/);
  assert.match(odd, /until \w+day, December (19|20) at \d{1,2}:55 [ap]m\./);
  // With no zone the device's own is used.
  assert.match(words(recordHead(view, namesOf(view), { me: null, nowMs: Date.parse(view.now) })), /day, December 1[23], 2026/);
  // Midnight and noon read 12, never 0.
  const noon = close(moment('finished').views.stranger);
  noon.draft.closedAt = '2026-12-12T12:05:00.000Z';
  assert.ok(words(head(noon, null, { timeZone: 'UTC', nowMs: Date.parse(noon.draft.closedAt) })).includes('at 12:05 pm.'));
  noon.draft.closedAt = '2026-12-12T00:05:00.000Z';
  assert.ok(words(head(noon, null, { timeZone: 'UTC', nowMs: Date.parse(noon.draft.closedAt) })).includes('at 12:05 am.'));
});

test('the frozen moment: "Final record", no fix line and no viewer line', () => {
  const view = moment('frozen').views.player;
  const facts = recordFacts(view, namesOf(view));
  assert.equal(facts?.status, 'frozen');
  assert.equal(facts?.fixesUntil, null);
  assert.equal(view.me, null, 'me is gone for everyone once frozen');
  const card = head(view, null);
  check(card, 'frozen');
  const said = words(card);
  assert.ok(said.startsWith(`${L.frozen} ${view.draft.title} Saturday, December 12, 2026 8 players, 1 pod, 3 rounds Pod 1, Thicket: Rook won`));
  assert.ok(!said.includes(L.fixes), 'no fix line once frozen');
  assert.ok(!said.includes('You finished'), 'no viewer line with no viewer');
  assert.ok(said.endsWith(L.copy));
  // The host of a frozen draft reads the public view, and so the same card.
  assert.equal(head(moment('frozen').views.host, null)?.html, card?.html);
});

test('the fix line shows only on a closed draft whose window is still open', () => {
  const view = moment('closed').views.player;
  const ends = fixWindowEnds(view) as number;
  assert.ok(words(head(view, null, { nowMs: ends - 1 })).includes(L.fixes));
  assert.ok(!words(head(view, null, { nowMs: ends })).includes(L.fixes), 'not at the end of the window');
  assert.ok(!words(head(view, null, { nowMs: ends + 86_400_000 })).includes(L.fixes), 'not after it');
  const frozen = close(view, 'frozen');
  assert.ok(!words(head(frozen, null, { nowMs: ends - 1 })).includes(L.fixes), 'never once frozen');
  // A closed draft whose close time does not read still draws, without a date and without a fix line.
  const undated = copy(view);
  undated.draft.closedAt = null;
  assert.equal(recordFacts(undated, namesOf(undated))?.closedAt, null);
  assert.equal(recordFacts(undated, namesOf(undated))?.fixesUntil, null);
  const card = head(undated, null);
  check(card, 'undated');
  assert.ok(!/<time\b/.test(card?.html ?? '') && !words(card).includes(L.fixes));
  undated.draft.closedAt = 'not a date';
  assert.ok(!/<time\b/.test(head(undated, null)?.html ?? ''));
});

test('the viewer line shows only for a viewer with a row', () => {
  const view = moment('closed').views.player;
  const me = view.me?.playerId as string;
  assert.ok(words(head(view, me)).includes('You finished 3rd of 8.'));
  assert.ok(!words(head(view, null)).includes('You finished'), 'a stranger has no line');
  assert.ok(!words(head(view, '999')).includes('You finished'), 'a player with no row has no line');
  assert.ok(!words(head(moment('closed').views.stranger, null)).includes('You finished'));
  // Each place reads as a word: 1st, 2nd, 3rd, 4th, and 11th to 13th.
  const places = copy(view);
  const row = places.pods[0].standings.rows.find((item) => item.player === me);
  assert.ok(row !== undefined);
  for (const [place, said] of [[1, '1st'], [2, '2nd'], [4, '4th'], [11, '11th'], [12, '12th'], [13, '13th'], [21, '21st'], [22, '22nd'], [23, '23rd']] as const) {
    row.place = place;
    assert.ok(words(head(places, me)).includes(`You finished ${said} of 8.`), said);
  }
  row.draws = 0;
  row.points = 1;
  assert.ok(words(head(places, me)).includes(`${row.wins}-${row.losses}, 1 point.`), 'no draws leaves the third number off, and one point is singular');
});

test('a 3 pod night, closed: each pod has its winner and the whole night has one', () => {
  const view = close(moment('three-pods-done').views.player);
  const names = namesOf(view);
  const facts = recordFacts(view, names);
  assert.ok(facts !== null);
  assert.equal(facts.pods, 3);
  assert.equal(facts.players, view.players.length);
  assert.equal(facts.rounds, 3);
  assert.deepEqual(facts.winners.map((winner) => winner.table), [1, 2, 3]);
  for (const winner of facts.winners) {
    const pod = view.pods.find((item) => item.id === winner.podId) as PodView;
    assert.equal(winner.name, names.players.get(pod.standings.rows[0].player));
    assert.equal(winner.cube, names.cubes.get(pod.cubeId));
  }
  const top = (view.standings ?? []).filter((row) => row.place === 1).map((row) => names.players.get(row.player));
  assert.equal(top.length, 1);
  assert.equal(facts.eventWinner, top[0]);
  const card = head(view, view.me?.playerId ?? null);
  check(card, 'three pods closed');
  const said = words(card);
  assert.ok(said.includes(`${view.players.length} players, 3 pods, 3 rounds`));
  for (const winner of facts.winners) assert.ok(said.includes(`Pod ${winner.table}, ${winner.cube}: ${winner.name} ${L.won}`));
  assert.ok(said.includes(`${L.night}: ${facts.eventWinner} ${L.won}`));
  assert.equal((card?.html.match(/<li>/g) ?? []).length, 4, 'three pods and the night');
  // The viewer's line is about their own pod.
  const me = view.me?.playerId as string;
  const mine = view.pods.find((pod) => pod.standings.rows.some((row) => row.player === me)) as PodView;
  const row = mine.standings.rows.find((item) => item.player === me);
  assert.ok(said.includes(`You finished ${row?.place}`) && said.includes(`of ${mine.standings.rows.length}.`));
});

test('a draft closed with a pod that never played says so, and names no winner for it', () => {
  const view = close(moment('three-pods').views.player);
  const idle = view.pods.find((pod) => pod.state.rounds.length === 0) as PodView;
  assert.ok(idle !== undefined, 'the fixture has a pod with no round');
  const names = namesOf(view);
  const facts = recordFacts(view, names);
  assert.ok(facts !== null);
  assert.ok(!facts.winners.some((winner) => winner.podId === idle.id), 'no winner for a pod with no round');
  assert.equal(facts.rounds, 1);
  const card = head(view, null);
  check(card, 'a pod never played');
  assert.ok(words(card).includes(`Pod ${idle.table}, ${names.cubes.get(idle.cubeId)}: ${L.noPlay}`));
  assert.equal(roundHistory(idle, names, null), null, 'no history for a pod with no round');
  // A pod whose first round has no result yet has no winner either: everyone shares first place on no points.
  const open = view.pods.find((pod) => pod.state.rounds.length > 0 && pod.standings.rows.every((row) => row.points === 0));
  if (open !== undefined) assert.ok(words(card).includes(`Pod ${open.table}, ${names.cubes.get(open.cubeId)}: ${L.noWinner}`));
  // Nobody played at all: no winners, no night line, and the card still draws.
  const seated = close(moment('twelve-three-cubes-seated').views.stranger);
  const none = recordFacts(seated, namesOf(seated));
  assert.deepEqual(none?.winners, []);
  assert.equal(none?.eventWinner, null);
  assert.equal(none?.rounds, 0);
  const empty = head(seated, null);
  check(empty, 'nobody played');
  assert.ok(words(empty).includes('12 players, 2 pods, 0 rounds') && !words(empty).includes(L.night));
  // No pod at all: a draft closed from the lobby.
  const lobby = close(moment('lobby').views.stranger);
  const bare = head(lobby, null);
  check(bare, 'closed from the lobby');
  assert.ok(words(bare).includes('3 players, 0 pods, 0 rounds'));
  assert.ok(!/<ul\b/.test(bare?.html ?? ''), 'no winners list with no pod');
});

test('a draft closed in the middle of a round names no winner: pods read "not finished" and the night has none', () => {
  const live = moment('three-pods').views.player;
  // Give every played pod a leader with points, as after one reported match, and leave the pods unfinished.
  const view = close(live);
  for (const pod of view.pods) {
    assert.equal(pod.state.finished, false);
    if (pod.state.rounds.length > 0 && pod.standings.rows.length > 0) {
      pod.standings.rows = pod.standings.rows.map((row, i) => ({ ...row, place: i + 1, points: i === 0 ? 3 : 0, wins: i === 0 ? 1 : 0 }));
    }
  }
  if (view.standings !== null) view.standings = view.standings.map((row, i) => ({ ...row, place: i + 1, points: i === 0 ? 3 : 0 }));
  view.standingsFinal = false;
  const names = namesOf(view);
  const facts = recordFacts(view, names);
  assert.ok(facts !== null);
  assert.deepEqual(facts.winners, [], 'a leader after round 1 of 3 is no winner');
  assert.equal(facts.eventWinner, null);
  const card = head(view, null);
  check(card, 'closed mid round');
  const said = words(card);
  assert.ok(!said.includes(` ${L.won}`) && !said.includes(L.tied) && !said.includes(L.night), said);
  const played = view.pods.filter((pod) => pod.state.rounds.length > 0);
  assert.ok(played.length > 0);
  for (const pod of played) assert.ok(said.includes(`Pod ${pod.table}, ${names.cubes.get(pod.cubeId)}: ${L.notFinished}`));
  // The same tables on a finished night do name them, but the night only once its standings are final.
  const done = close(moment('three-pods-done').views.player);
  done.standingsFinal = false;
  const part = recordFacts(done, namesOf(done));
  assert.equal(part?.winners.length, 3);
  assert.equal(part?.eventWinner, null, 'no night winner while the standings are not final');
});

test('a tie for first names everyone, and a table with no points names nobody', () => {
  const view = close(moment('finished').views.stranger);
  const rows = view.pods[0].standings.rows;
  rows[1].place = 1;
  const names = namesOf(view);
  const facts = recordFacts(view, names);
  assert.deepEqual(facts?.winners.map((winner) => winner.name), [names.players.get(rows[0].player), names.players.get(rows[1].player)]);
  assert.ok(words(head(view, null)).includes(`Pod 1, Thicket: ${names.players.get(rows[0].player)} and ${names.players.get(rows[1].player)} ${L.tied}`));
  rows[2].place = 1;
  assert.ok(words(head(view, null)).includes(`${names.players.get(rows[0].player)}, ${names.players.get(rows[1].player)} and ${names.players.get(rows[2].player)} ${L.tied}`));
  for (const row of rows) {
    row.place = 1;
    row.points = 0;
  }
  assert.deepEqual(recordFacts(view, names)?.winners, []);
  assert.ok(words(head(view, null)).includes(`Pod 1, Thicket: ${L.noWinner}`));
  // The whole night can be tied too.
  const night = close(moment('three-pods-done').views.stranger);
  const event = night.standings ?? [];
  event[1].place = 1;
  const who = namesOf(night).players;
  assert.equal(recordFacts(night, namesOf(night))?.eventWinner, `${who.get(event[0].player)} and ${who.get(event[1].player)}`);
  assert.ok(words(head(night, null)).includes(`${L.night}: ${who.get(event[0].player)} and ${who.get(event[1].player)} ${L.tied}`));
});

test('the round history lists every round, oldest first, with the viewer marked and byes and drops in words', () => {
  const view = moment('closed').views.player;
  const names = namesOf(view);
  const me = view.me?.playerId as string;
  const pod = view.pods[0];
  const list = roundHistory(pod, names, me);
  check(list, 'history');
  assert.ok(list !== null && list.html.startsWith(`<section class="dr-r-history" aria-label="${L.history}"><p class="dr-r-history__name">${L.history}</p><ol class="dr-r-rounds" role="list">`));
  assert.deepEqual([...list.html.matchAll(/<h4 class="dr-r-round__name">([^<]+)<\/h4>/g)].map((m) => m[1]), ['Round 1', 'Round 2', 'Round 3']);
  const said = words(list);
  assert.ok(said.includes('Match 1 Sorrel vs Juniper Juniper won 2-1 You'));
  assert.ok(said.includes('Match 3 Tamsin vs Marisol Draw 1-1-1'));
  assert.ok(said.includes('Okafor dropped. Marisol won.'));
  assert.ok(said.includes(`Okafor ${L.droppedAfter}.`));
  assert.ok(said.endsWith('Bye Fen. Counts as a 2-0 win.'));
  // Every match of every round is one line, and the viewer's own lines carry the word "You".
  const matches = pod.state.rounds.reduce((sum, round) => sum + round.matches.length, 0);
  assert.equal((list.html.match(/<li class="dr-r-match/g) ?? []).length, matches);
  const mine = pod.state.rounds.filter((round) => round.matches.some((match) => match.a === me || match.b === me)).length;
  assert.equal((list.html.match(/dr-r-match--mine/g) ?? []).length, mine);
  assert.equal((list.html.match(/<span class="dr-chip dr-chip--live">You<\/span>/g) ?? []).length, mine);
  // A stranger sees the same lines with nobody marked.
  const open = roundHistory(pod, names, null);
  assert.ok(open !== null && !/--mine|>You</.test(open.html));
  assert.equal(plain(open), said.replace(/ You\b/g, ''));
  // The viewer with the bye is marked on the bye line.
  const bye = pod.state.rounds[2].matches.find((match) => match.b === null);
  assert.ok(bye !== undefined);
  assert.ok(words(roundHistory(pod, names, bye.a)).endsWith('Bye Fen. Counts as a 2-0 win. You'));
  // Rounds stored out of order still read oldest first, and the pod is not changed.
  const mixed = copy(pod);
  mixed.state.rounds.reverse();
  assert.equal(roundHistory(mixed, names, me)?.html, list.html);
  assert.deepEqual(mixed.state.rounds.map((round) => round.number), [3, 2, 1]);
});

test('the round history tells an early drop, a missed round and an open match in words', () => {
  const view = moment('closed').views.stranger;
  const names = namesOf(view);
  const pod = copy(view.pods[0]);
  pod.state.players[0].droppedAfter = 0;
  pod.state.players[1].missed = [1, 2];
  pod.state.players[2].missed = [2];
  pod.state.rounds[0].matches[0].result = null;
  const [a, b, c] = pod.state.players.map((player) => names.players.get(player.id));
  const list = roundHistory(pod, names, null);
  check(list, 'history with notes');
  const said = words(list);
  assert.ok(said.startsWith(`${L.history} ${a} ${L.droppedEarly}. Round 1`));
  assert.ok(said.includes(`${b} ${L.missed}.`));
  assert.ok(said.includes(`${b} and ${c} ${L.missed}.`));
  assert.ok(said.includes('No result yet'));
  // The live moments draw too: an open round reads "No result yet".
  for (const m of MOMENTS) {
    for (const item of m.views.player.pods) {
      const drawn = roundHistory(item, namesOf(m.views.player), m.views.player.me?.playerId ?? null);
      assert.equal(drawn === null, item.state.rounds.length === 0, `${m.name}: null only with no round`);
      check(drawn, `${m.name} history`);
    }
  }
});

test('poisoned names stay text, in the head and in the history', () => {
  let drawn = 0;
  for (const name of ['closed', 'frozen', 'three-pods-done', 'three-pods', 'drop', 'flagged']) {
    const base = moment(name).views.player;
    const view = base.draft.status === 'live' ? close(base) : base;
    for (const hostile of [poisonNames(view), { ...poison(view), draft: { ...poison(view).draft, status: view.draft.status, closedAt: view.draft.closedAt } }]) {
      const names = namesOf(hostile);
      for (const me of [null, hostile.me?.playerId ?? null, POISON_MARK]) {
        const card = head(hostile, me, { timeZone: 'UTC', nowMs: Date.parse(view.now) });
        assert.ok(card !== null);
        check(card, `${name} poisoned head`, true);
        assert.ok(card.html.includes('&lt;script&gt;'), `${name}: the hostile title is shown as text`);
        for (const pod of hostile.pods) check(roundHistory(pod, names, me), `${name} poisoned history`, true);
        drawn += 1;
      }
    }
    // Poison everywhere, the status too: it is no longer a record, so nothing draws.
    assert.equal(head(poison(view), null), null);
  }
  assert.ok(drawn >= 30);
  // A hostile zone name is never shown.
  check(head(moment('closed').views.player, null, { timeZone: POISON_MARK }), 'hostile zone');
});

test('nothing private can appear: a host snapshot and a player snapshot draw the same record as a stranger', () => {
  for (const name of ['closed', 'three-pods-done', 'three-pods', 'rankings-in', 'plan-edited', 'two-hosts', 'contested-round']) {
    const m = moment(name);
    const shut = (snapshot: Snapshot): Snapshot => (snapshot.draft.status === 'live' ? close(snapshot) : snapshot);
    const stranger = shut(m.views.stranger);
    const names = namesOf(stranger);
    for (const viewer of [m.views.host, m.views.player, m.views.contested]) {
      if (viewer === null) continue;
      const view = shut(viewer);
      // The fixture really carries private parts, so the check means something.
      if (viewer === m.views.host) assert.ok(view.host !== null && view.host !== undefined, `${name}: the host snapshot has a host part`);
      assert.equal(head(view, null, { timeZone: 'UTC' })?.html, head(stranger, null, { timeZone: 'UTC' })?.html, `${name}: the same head`);
      assert.deepEqual(recordFacts(view, namesOf(view)), recordFacts(stranger, names), `${name}: the same facts`);
      assert.deepEqual(view.pods.map((pod) => roundHistory(pod, namesOf(view), null)?.html), stranger.pods.map((pod) => roundHistory(pod, names, null)?.html), `${name}: the same history`);
    }
  }
  // A host snapshot with marked private text: none of it reaches the record.
  const host = close(moment('rankings-in').views.host);
  const marked = JSON.parse(JSON.stringify(host, (key, value) => (['note', 'reason', 'label', 'code', 'key', 'token'].includes(key) && typeof value === 'string' ? `SECRET-${value}` : value))) as Snapshot;
  assert.ok(JSON.stringify(marked).includes('SECRET-'), 'the host snapshot holds private text');
  assert.ok(!(head(marked, marked.me?.playerId ?? null)?.html ?? '').includes('SECRET-'));
  // The source reads no private part of a snapshot.
  const source = readFileSync(SOURCE, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/\b(view|pod|snapshot)\.(me|host)\b|\.(entries|ballot|ranking|avoid|reason|lineupBy|holds|links)\b/.test(source), 'render-record.ts reads a private field');
  assert.ok(!/\bSnapshot\b/.test(source), 'render-record.ts takes a PublicView, never a Snapshot');
  assert.ok(!/Date\.now|new Date\(\)/.test(source), 'render-record.ts reads no clock');
  assert.deepEqual([...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort(), ['../shared.ts', '../types.ts', './acts.ts', './html.ts', './html.ts', './render-pod.ts', './select.ts', './text.ts']);
});

test('the labels follow the house style', () => {
  for (const [key, text] of Object.entries(L as Readonly<Record<string, string>>)) {
    assert.ok(text.trim() === text && text !== '', `${key} is trimmed and not empty`);
    assert.ok(!DASH.test(text), `${key} has a dash`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${key} has a lowercase Cube word`);
    assert.ok(!/\b(flight|ballot|stage[ds]?)\b/i.test(text), `${key} has a code word`);
    assert.ok(!/\bthe host\b/i.test(text), `${key} says "the host"`);
  }
  assert.equal(L.closed, 'Closed');
  assert.equal(L.frozen, 'Final record');
  assert.equal(L.copy, 'Copy the link to this record');
  assert.equal(PLAYER_ACT.copyRecord, 'copy-record');
});
