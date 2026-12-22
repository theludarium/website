// The shared views of the Cube drafts pages: the table picture, the seat list, pairings, standings, the clock face,
// the Cube card, the score pad, the ranking editor and the QR card. Each is drawn from the pods of every recorded
// moment, then from poisoned copies, and the markup is read back: real tags only from a known list, no `style` and no
// `on...` attribute, every button named, every hostile string inert.
// Spec: docs/drafts/PAGES.md sections 5.2 to 5.5, 11.1 and 12.1.
// Run: node --test tests/drafts/client/render-pod.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PublicCube } from '../../../src/lib/cube-library.ts';
import { HOST_ACT, PLAYER_ACT, SCORE_KEYS } from '../../../src/lib/drafts/client/acts.ts';
import { clockNow } from '../../../src/lib/drafts/client/clock.ts';
import { moment, MOMENTS, poison, POISON_MARK, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { html, plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import { clockFace, cubeCard, emptyTable, lateJoiners, pairings, POD_LABEL, podTable, qrCard, rankEditor, scorePad, seatList, standingsTable } from '../../../src/lib/drafts/client/render-pod.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import { readResult } from '../../../src/lib/drafts/pod.ts';
import type { PodView, Snapshot } from '../../../src/lib/drafts/shared.ts';

const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const TAGS = new Set([
  'svg', 'defs', 'radialGradient', 'stop', 'circle', 'line', 'text', 'g', 'polygon', 'path', 'rect',
  'div', 'span', 'p', 'ol', 'ul', 'li', 'button', 'table', 'caption', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary', 'dl', 'dt', 'dd',
  'time', 'article', 'section', 'h3', 'img', 'a', 'strong', 'figure', 'figcaption',
]);

/** Reads markup back: every real tag is known and carries no `style`, no `on...` and no unquoted value. */
function inert(safe: Safe, where: string): void {
  const text = safe.html;
  assert.ok(!text.includes(POISON_MARK), `${where}: a hostile string came through whole`);
  for (const match of text.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|[^">])*)>/g)) {
    const [, name, rest] = match;
    assert.ok(TAGS.has(name), `${where}: tag <${name}> is not one a view writes`);
    const bare = rest.replace(/"[^"]*"/g, '""');
    assert.ok(!/\sstyle\s*=/i.test(bare), `${where}: a style attribute in <${name}>`);
    assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${where}: an event attribute in <${name}>`);
    assert.ok(!/=\s*[^"\s]/.test(bare), `${where}: an unquoted attribute value in <${name}${rest}>`);
  }
  // With the known tags gone, no `<` or `>` is left: every other one was escaped.
  const left = text.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '');
  assert.ok(!/[<>]/.test(left), `${where}: a stray angle bracket`);
  for (const button of text.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
    const named = /\saria-label="[^"]+"/.test(button[1]) || button[2].replace(/<[^>]*>/g, '').trim() !== '';
    assert.ok(named, `${where}: a button with no name`);
    assert.ok(/\stype="button"/.test(button[1]), `${where}: a button with no type`);
  }
  for (const image of text.matchAll(/<img\b((?:"[^"]*"|[^">])*)>/g)) assert.ok(/\salt=""/.test(image[1]), `${where}: a picture with no alt`);
}

function house(safe: Safe, where: string): void {
  const text = plain(safe);
  assert.ok(!DASH.test(text), `${where}: a dash in ${text}`);
  assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${where}: a lowercase Cube word in ${text}`);
  assert.ok(!/\bthe host\b/i.test(text.replace(/The host (gave|featured|placed|moved|seated)[^.]*\./g, '')), `${where}: "the host" in ${text}`);
}

const everyPod = (): { where: string; snap: Snapshot; pod: PodView }[] =>
  MOMENTS.flatMap((m) => m.views.player.pods.map((pod) => ({ where: `${m.name} pod ${pod.table}`, snap: m.views.player, pod })));

const LIBRARY: PublicCube = {
  id: 7,
  name: 'Lantern',
  listUrl: 'https://cubecobra.com/cube/list/lantern',
  owner: 'Fen',
  location: 'Indianapolis',
  description: null,
  note: null,
  style: 'Vintage',
  cardCount: 540,
  updatedAt: null,
  lending: null,
  format: null,
  discord: null,
  imageUrl: 'https://assets.cubecobra.com/art/lantern.jpg',
  imageArtist: 'Wren Alder',
};

test('the table picture: one chair per seat, clockwise, with the viewer at the bottom', () => {
  assert.ok(everyPod().length > 0);
  for (const { where, snap, pod } of everyPod()) {
    const names = namesOf(snap);
    const seats = pod.state.players.length;
    for (const size of ['card', 'hero', 'screen'] as const) {
      const me = snap.me !== null && pod.state.players.some((player) => player.id === snap.me?.playerId) ? snap.me.playerId : null;
      const picture = podTable(pod, names, { me, cubeName: names.cubes.get(pod.cubeId) ?? '', size });
      inert(picture, `${where} ${size}`);
      if (seats > 12) {
        assert.equal(picture.html, '', `${where}: more than 12 seats is a list only`);
        continue;
      }
      assert.equal((picture.html.match(/class="dr-pod-chair__tile"/g) ?? []).length, seats, `${where}: one tile per seat`);
      assert.ok(picture.html.includes('aria-hidden="true"'), `${where}: hidden from screen readers`);
      assert.ok(picture.html.includes(`dr-pod-table--${size}`));
      assert.equal((picture.html.match(/dr-pod-chair--me/g) ?? []).length, me === null ? 0 : 1, `${where}: the viewer is marked once`);
      if (me !== null) {
        // The viewer's tile is the lowest on the page: its label sits under every other.
        const ys = [...picture.html.matchAll(/<g class="(dr-pod-chair[^"]*)">.*?<text class="dr-pod-chair__num[^"]*" x="[^"]*" y="([^"]*)"/g)].map((m) => ({ me: m[1].includes('--me'), y: Number(m[2]) }));
        const mine = ys.find((item) => item.me);
        assert.ok(mine !== undefined && ys.every((item) => item.y <= mine.y + 0.01), `${where}: the viewer sits at the bottom`);
        assert.ok(plain(picture).includes(POD_LABEL.you));
      }
    }
  }
});

test('the table picture: each picture has its own glow, so two on a page never share an id', () => {
  const three = moment('three-pods').views.player;
  const names = namesOf(three);
  const ids = new Set<string>();
  let drawn = 0;
  for (const pod of three.pods) {
    for (const size of ['card', 'hero', 'screen'] as const) {
      const svg = podTable(pod, names, { me: null, cubeName: 'Thicket', size }).html;
      if (svg === '') continue;
      const id = /<radialGradient id="([^"]+)"/.exec(svg)?.[1] ?? '';
      assert.match(id, /^dr-pod-glow-[A-Za-z0-9_-]+$/);
      assert.ok(svg.includes(`fill="url(#${id})"`), 'the felt points at its own glow');
      ids.add(id);
      drawn += 1;
    }
  }
  assert.ok(drawn >= 6);
  assert.equal(ids.size, drawn);
  const hostile = poison(three);
  const bad = podTable(hostile.pods[0], namesOf(hostile), { me: null, cubeName: 'x', size: 'card' }).html;
  assert.match(/<radialGradient id="([^"]+)"/.exec(bad)?.[1] ?? '', /^dr-pod-glow-[A-Za-z0-9_-]+$/, 'a hostile pod id cannot reach the id or the fill');
});

test('the table picture: from 13 seats it is left out, and lines follow the size', () => {
  const round = moment('round-1-open').views.player;
  const pod = round.pods[0];
  const names = namesOf(round);
  const big: PodView = { ...pod, state: { ...pod.state, players: Array.from({ length: 13 }, (_, i) => ({ id: `x${i}`, seat: i + 1, missed: [], droppedAfter: null })) } };
  assert.equal(podTable(big, names, { me: null, cubeName: 'Lantern', size: 'card' }).html, '');
  const none: PodView = { ...pod, state: { ...pod.state, players: [] } };
  assert.equal(podTable(none, names, { me: null, cubeName: 'Lantern', size: 'card' }).html, '');
  const me = round.me?.playerId ?? null;
  const matches = pod.state.rounds[0].matches.filter((match) => match.b !== null).length;
  const count = (text: string): number => (text.match(/<line /g) ?? []).length;
  assert.equal(count(podTable(pod, names, { me, cubeName: 'Lantern', size: 'card' }).html), 1, 'a phone shows the one line to the opponent');
  assert.equal(count(podTable(pod, names, { me: null, cubeName: 'Lantern', size: 'card' }).html), 0, 'a watcher sees no line');
  assert.equal(count(podTable(pod, names, { me: null, cubeName: 'Lantern', size: 'screen' }).html), matches, 'the big screen shows every match');
  const seated = moment('seated').views.player;
  assert.equal(count(podTable(seated.pods[0], namesOf(seated), { me: seated.me?.playerId ?? null, cubeName: 'Lantern', size: 'card' }).html), 0, 'no line before round 1');
  const drop = moment('drop').views.player;
  const dropped = podTable(drop.pods[0], namesOf(drop), { me: null, cubeName: 'Thicket', size: 'card' });
  assert.ok(dropped.html.includes('dr-pod-chair--out') && plain(dropped).includes(POD_LABEL.out), 'a dropped player reads "out"');
  const long = podTable(pod, names, { me: null, cubeName: 'A Very Long Cube Name That Runs On And On Forever', size: 'card' });
  assert.equal((long.html.match(/dr-pod-table__cube/g) ?? []).length, 2, 'a long Cube name takes two lines');
});

test('the seat list names every seat in order and marks the viewer', () => {
  for (const { where, snap, pod } of everyPod()) {
    const names = namesOf(snap);
    const list = seatList(pod, names, snap.me?.playerId ?? null);
    inert(list, where);
    house(list, where);
    assert.ok(list.html.startsWith('<ol'), 'an ordered list');
    const text = plain(list);
    let at = -1;
    for (const player of [...pod.state.players].sort((a, b) => a.seat - b.seat)) {
      const next = text.indexOf(names.players.get(player.id) ?? '', at + 1);
      assert.ok(next > at, `${where}: ${player.id} is listed in seat order`);
      at = next;
    }
    assert.equal((list.html.match(/<li /g) ?? []).length, pod.state.players.length);
  }
  const drop = moment('drop').views.player;
  assert.match(plain(seatList(drop.pods[0], namesOf(drop), null)), /dropped (after round \d|before round 1)/);

  // The home demo names the viewer "You". With the chip the row would read "You You"; the option leaves it off
  // and keeps the row's highlight.
  const seated = moment('seated').views.player;
  const me = seated.me?.playerId ?? '';
  const names = namesOf(seated);
  const asYou = { ...names, players: new Map([...names.players, [me, 'You']]) };
  const pod = seated.pods.find((item) => item.state.players.some((player) => player.id === me)) ?? seated.pods[0];
  assert.equal((plain(seatList(pod, asYou, me)).match(/\bYou\b/g) ?? []).length, 2, 'the doubled word, as it was');
  const quiet = seatList(pod, asYou, me, { youChip: false });
  inert(quiet, 'seat list without the chip');
  assert.equal((plain(quiet).match(/\bYou\b/g) ?? []).length, 1);
  assert.ok(quiet.html.includes('dr-pod-seats__row--me') && !quiet.html.includes('dr-chip'));
  assert.equal(seatList(pod, names, me, {}).html, seatList(pod, names, me).html, 'left out, the chip shows as before');
});

test('the quiet table: empty chairs, no names, hidden from readers', () => {
  for (const seats of [2, 6, 8, 12]) {
    const table = emptyTable(seats);
    inert(table, `quiet table of ${seats}`);
    assert.equal((table.html.match(/<polygon class="dr-pod-chair__tile"/g) ?? []).length, seats);
    assert.ok(table.html.includes('aria-hidden="true"') && table.html.includes('dr-pod-table--quiet') && !table.html.includes('<text'));
  }
  assert.equal(emptyTable().html, emptyTable(6).html);
  assert.equal((emptyTable(40).html.match(/dr-pod-chair__tile/g) ?? []).length, 12, 'never more chairs than the picture holds');
  assert.equal((emptyTable(Number.NaN).html.match(/dr-pod-chair__tile/g) ?? []).length, 6);
  assert.equal((emptyTable(0).html.match(/dr-pod-chair__tile/g) ?? []).length, 2);
  const real = moment('seated').views.player;
  assert.ok(!podTable(real.pods[0], namesOf(real), { me: null, cubeName: 'Lantern', size: 'card' }).html.includes('id="dr-pod-glow-quiet"'), 'its glow shares no id with a real table');
});

test('pairings: every match by number, the bye last, and host buttons only for hosts', () => {
  let rounds = 0;
  for (const { where, snap, pod } of everyPod()) {
    const names = namesOf(snap);
    for (const round of pod.state.rounds) {
      rounds += 1;
      for (const host of [false, true]) {
        const view = pairings(pod, round, names, { me: snap.me?.playerId ?? null, host });
        inert(view, `${where} round ${round.number}`);
        house(view, `${where} round ${round.number}`);
        const text = plain(view);
        for (const match of round.matches) {
          assert.ok(text.includes(names.players.get(match.a) ?? ''), `${where}: side a is named`);
          if (match.b !== null) assert.ok(text.includes(`${POD_LABEL.match} ${match.table}`), `${where}: the match number shows`);
        }
        const played = round.matches.filter((match) => match.b !== null).length;
        assert.equal((view.html.match(new RegExp(`data-act="${HOST_ACT.result}"`, 'g')) ?? []).length, host ? played : 0);
        assert.equal((view.html.match(new RegExp(`data-act="${HOST_ACT.settle}"`, 'g')) ?? []).length, host ? round.matches.filter((match) => match.dispute !== null).length : 0);
        if (round.matches.some((match) => match.b === null)) assert.ok(text.lastIndexOf(POD_LABEL.byeRow) > text.lastIndexOf(POD_LABEL.match), `${where}: the bye is last`);
        assert.equal(text.includes(POD_LABEL.stale), round.stale);
      }
    }
  }
  assert.ok(rounds > 5);
  const dispute = moment('dispute').views.player;
  assert.ok(plain(pairings(dispute.pods[0], dispute.pods[0].state.rounds[0], namesOf(dispute), { me: null, host: false })).includes(POD_LABEL.differ));
});

test('standings: a real table with a caption, header cells, and the viewer marked', () => {
  for (const { where, snap, pod } of everyPod()) {
    const names = namesOf(snap);
    const me = snap.me?.playerId ?? null;
    const table = standingsTable(pod.standings.rows, names, { me, final: pod.state.finished, caption: `Pod ${pod.table} standings` });
    inert(table, where);
    house(table, where);
    if (pod.standings.rows.length === 0) {
      assert.ok(plain(table).includes(POD_LABEL.noStandings));
      continue;
    }
    assert.ok(table.html.startsWith('<table') && table.html.includes('<caption>') && table.html.includes('<th scope="col"') && table.html.includes('<th scope="row"'));
    assert.equal((table.html.match(/<tr class="dr-pod-stand__row/g) ?? []).length, pod.standings.rows.length);
    assert.equal((table.html.match(/dr-pod-stand__row--me/g) ?? []).length, pod.standings.rows.some((row) => row.player === me) ? 1 : 0);
    const first = pod.standings.rows[0];
    assert.ok(plain(table).includes(`${first.wins}-${first.losses}-${first.draws}`));
  }
  const rows = moment('finished').views.player.pods[0].standings.rows;
  const one = standingsTable([{ ...rows[0], omw: 0.6667, byes: 1, missed: 2, dropped: true }], namesOf(moment('finished').views.player), { me: null, final: true, caption: 'Final' });
  const text = plain(one);
  assert.ok(text.includes('66.67%') && text.includes('1 bye') && text.includes('missed 2 rounds') && text.includes('dropped'));

  // "joined late" where the pod says so: every missed round runs from round 1 with no gap.
  const finished = moment('finished').views.player;
  const pod = finished.pods[0];
  const [late, gap, back, clean] = pod.state.players.map((player) => player.id);
  const missing = new Map<string, number[]>([[late, [1, 2]], [gap, [2]], [back, [1, 3]]]);
  const withMissed = { ...pod, state: { ...pod.state, players: pod.state.players.map((player) => ({ ...player, missed: missing.get(player.id) ?? [] })) } };
  assert.deepEqual([...lateJoiners([withMissed])], [late]);
  assert.deepEqual([...lateJoiners([withMissed, pod])], [late], 'across pods');
  assert.equal(lateJoiners(finished.pods).size, 0);
  assert.ok(!lateJoiners([withMissed]).has(clean));
  const row = { ...rows[0], player: late, missed: 2, byes: 1 };
  const lateRow = plain(standingsTable([row], namesOf(finished), { me: null, final: false, caption: 'So far', late: lateJoiners([withMissed]) }));
  assert.ok(lateRow.includes('1 bye, joined late') && !lateRow.includes('missed 2 rounds'));
  const gapRow = plain(standingsTable([{ ...row, player: gap, missed: 1 }], namesOf(finished), { me: null, final: false, caption: 'So far', late: lateJoiners([withMissed]) }));
  assert.ok(gapRow.includes('missed 1 round') && !gapRow.includes('joined late'));
  assert.ok(!plain(standingsTable([{ ...row, missed: 0 }], namesOf(finished), { me: null, final: false, caption: 'So far', late: new Set([late]) })).includes('joined late'), 'no mark without a missed round');
});

test('the clock face: one timer element per clock, and each state in a word', () => {
  for (const { where, snap, pod } of everyPod()) {
    const now = clockNow(pod.timer, 0, Date.parse(snap.now));
    for (const size of ['card', 'strip', 'screen'] as const) {
      const face = clockFace(pod, now, size);
      inert(face, where);
      house(face, where);
      assert.equal((face.html.match(/<time /g) ?? []).length, 1);
      assert.match(face.html, /<time class="dr-pod-clock__digits" data-clock data-pod="[^"]+" role="timer" aria-live="off">[\d:]+<\/time>/);
      assert.ok(face.html.includes(`dr-pod-clock--${size}`));
    }
  }
  const pod = moment('round-1-open').views.player.pods[0];
  const word = (state: 'idle' | 'running' | 'paused' | 'time', lastMinute = false): string => plain(clockFace(pod, { state, leftMs: state === 'time' ? 0 : 45_000, round: 1, lastMinute }, 'card'));
  assert.ok(word('idle').includes(POD_LABEL.idle));
  assert.ok(word('paused').includes(POD_LABEL.paused));
  assert.ok(word('time').includes(POD_LABEL.time) && word('time').includes('0:00'));
  assert.ok(word('running', true).includes(POD_LABEL.lastMinute) && word('running', true).includes('0:45'));
  assert.ok(plain(clockFace(pod, { state: 'running', leftMs: 60_000, round: 0, lastMinute: false }, 'card')).includes(POD_LABEL.draft));
  assert.ok(clockFace(pod, { state: 'running', leftMs: pod.timer.lengthMs / 2, round: 1, lastMinute: false }, 'card').html.includes('stroke-dasharray="50.0 100"'));
  assert.ok(clockFace(pod, { state: 'running', leftMs: pod.timer.lengthMs * 3, round: 1, lastMinute: false }, 'card').html.includes('stroke-dasharray="100.0 100"'), 'the ring never runs past whole');
});

test('the Cube card: Library art only from the allowed host, and only an https list link', () => {
  const cube = { id: '1', libraryId: '7', name: 'Lantern', owner: 'Fen' };
  const full = cubeCard(cube, LIBRARY, { art: true, link: true });
  inert(full, 'cube card');
  house(full, 'cube card');
  assert.ok(full.html.includes('src="https://assets.cubecobra.com/art/lantern.jpg"') && full.html.includes('loading="lazy"') && full.html.includes('referrerpolicy="no-referrer"') && full.html.includes('decoding="async"'));
  assert.ok(full.html.includes('href="https://cubecobra.com/cube/list/lantern"') && full.html.includes('target="_blank"') && full.html.includes('rel="noopener noreferrer"'));
  const text = plain(full);
  assert.ok(text.includes("Fen's Cube") && text.includes('540 cards, Vintage') && text.includes('Art by Wren Alder'));
  assert.ok(!cubeCard(cube, LIBRARY, { art: false, link: false }).html.includes('<img'), 'art off draws the tile');
  assert.ok(!cubeCard(cube, LIBRARY, { art: false, link: false }).html.includes('<a '), 'link off draws no link');
  for (const imageUrl of ['https://example.com/x.jpg', 'http://assets.cubecobra.com/x.jpg', 'javascript:alert(1)', '//assets.cubecobra.com/x.jpg']) {
    const card = cubeCard(cube, { ...LIBRARY, imageUrl }, { art: true, link: true });
    assert.ok(!card.html.includes('<img') && card.html.includes('dr-pod-tile'), `${imageUrl} is not drawn`);
    assert.ok(!plain(card).includes('Art by'), 'no credit without the picture');
  }
  for (const listUrl of ['http://cubecobra.com/x', 'javascript:alert(1)', 'https://a b', '']) {
    assert.ok(!cubeCard(cube, { ...LIBRARY, listUrl }, { art: true, link: true }).html.includes('<a '), `${listUrl} is not linked`);
  }
  const bare = cubeCard({ id: '2', libraryId: null, name: 'Hollow Crown', owner: '' }, null, { art: true, link: true });
  inert(bare, 'bare cube card');
  assert.ok(plain(bare).includes('HC') && !plain(bare).includes("'s Cube"));
});

test('the score pad: every key is a known score, told from the right side', () => {
  const keys = (safe: Safe): string[] => [...safe.html.matchAll(/data-value="([^"]+)"/g)].map((m) => m[1]);
  for (const more of [false, true]) {
    const player = scorePad({ me: 'Juniper', them: 'Okafor' }, { more, host: false });
    inert(player, 'player pad');
    house(player, 'player pad');
    for (const key of keys(player)) assert.ok(Object.hasOwn(SCORE_KEYS, key), `${key} is a score key`);
    assert.ok(!keys(player).includes('both-lose'), 'players are not offered both lose');
    assert.deepEqual(keys(player).slice(0, 5), ['g:2:0', 'g:2:1', 'g:1:2', 'g:0:2', 'g:1:1']);
    assert.ok(player.html.includes(`data-act="${PLAYER_ACT.scoreMore}"`) && player.html.includes(`aria-expanded="${more}"`));
    assert.equal(player.html.includes(`data-act="${PLAYER_ACT.scoreOther}"`), more);
    assert.deepEqual(keys(player).slice(5), more ? ['draw', 'id', 'concede:0', 'concede:1'] : []);
    const host = scorePad({ a: 'Juniper', b: 'Okafor' }, { more, host: true });
    inert(host, 'host pad');
    house(host, 'host pad');
    assert.deepEqual(keys(host), ['g:2:0', 'g:2:1', 'g:1:2', 'g:0:2', 'g:1:1', 'draw', 'id', 'concede:0', 'concede:1', 'both-lose']);
    assert.ok(!host.html.includes(`data-act="${PLAYER_ACT.score}"`) && host.html.includes(`data-act="${HOST_ACT.setResult}"`));
    assert.ok(plain(host).includes('Okafor won 2-1') && plain(host).includes('Juniper won 2-0'));
    assert.equal(/<details class="dr-pod-pad__more" open>/.test(host.html), more);
    assert.ok(!host.html.includes('data-player='), 'with no match named, every key is told from side a');

    // With the match named, either player can be the one who conceded. Side b's keys name their own teller.
    const both = scorePad({ a: 'Juniper', b: 'Okafor' }, { more, host: true, match: { podId: '3', round: 2, a: '11', b: '12' } });
    inert(both, 'host pad for both sides');
    house(both, 'host pad for both sides');
    assert.deepEqual(keys(both), ['g:2:0', 'g:2:1', 'g:1:2', 'g:0:2', 'g:1:1', 'draw', 'id', 'concede:0', 'concede:1', 'concede:0', 'concede:1', 'both-lose']);
    for (const key of keys(both)) assert.ok(Object.hasOwn(SCORE_KEYS, key), `${key} is a score key`);
    assert.ok(plain(both).includes('Juniper conceded, no games won') && plain(both).includes('Juniper conceded, one game won') && plain(both).includes('Okafor conceded, no games won') && plain(both).includes('Okafor conceded, one game won'));
    const told = [...both.html.matchAll(/<button type="button" class="[^"]*" data-act="set-result" data-pod="3" data-round="2" data-player="(\d+)" data-value="([^"]+)">([^<]+)</g)].map((m) => [m[1], m[2], m[3]]);
    assert.deepEqual(told, [['12', 'concede:0', 'Okafor conceded, no games won'], ['12', 'concede:1', 'Okafor conceded, one game won']]);
    assert.equal((both.html.match(/data-player=/g) ?? []).length, 2, 'side a keys stay as they were, told from side a');
    assert.equal(both.html.replace(/<button type="button" class="[^"]*" data-act="set-result" data-pod="3"[^>]*>[^<]*<\/button>/g, ''), host.html, 'the rest of the pad is the same');
  }
  // What the host console does with a side b key: the teller is side b, so side a wins.
  assert.deepEqual(readResult(SCORE_KEYS['concede:0'], 'b'), { winner: 'a', games: null, how: 'conceded' });
  assert.deepEqual(readResult(SCORE_KEYS['concede:1'], 'b'), { winner: 'a', games: { a: 2, b: 1, drawn: 0 }, how: 'conceded' });
});

test('the ranking editor: buttons named for their Cube, no dragging, and the avoid rules', () => {
  const cubes = moment('lobby').views.player.cubes;
  const [first, second, third] = cubes;
  const empty = rankEditor(cubes, { ranking: [], avoid: [] }, null, { actPrefix: '' });
  inert(empty, 'empty ranking');
  house(empty, 'empty ranking');
  assert.equal((empty.html.match(/data-act="rank-it"/g) ?? []).length, 3);
  assert.ok(plain(empty).includes(POD_LABEL.nothingRanked));
  assert.ok(!/draggable/.test(empty.html));

  const some = rankEditor(cubes, { ranking: [second.id, first.id], avoid: [third.id] }, new Map([[String(LIBRARY.id), LIBRARY]]), { actPrefix: '' });
  inert(some, 'ranking');
  house(some, 'ranking');
  assert.ok(some.html.indexOf(`aria-label="Move ${second.name} up"`) < some.html.indexOf(`aria-label="Move ${first.name} up"`), 'the order is the ranking');
  assert.match(some.html, new RegExp(`data-act="rank-up" data-cube="${second.id}" aria-label="Move ${second.name} up" disabled`), 'the first row cannot go up');
  assert.match(some.html, new RegExp(`data-act="rank-down" data-cube="${first.id}" aria-label="Move ${first.name} down" disabled`), 'the last row cannot go down');
  assert.ok(some.html.includes(`data-act="rank-remove" data-cube="${first.id}" aria-label="Remove ${first.name} from the order"`));
  assert.match(some.html, new RegExp(`data-act="avoid" data-cube="${third.id}" aria-pressed="true" aria-label="Avoid ${third.name}"`));
  assert.ok(!some.html.includes(`data-act="rank-it" data-cube="${first.id}"`), 'a ranked Cube is not in the other list');

  const both = rankEditor(cubes, { ranking: [first.id, first.id, 'gone'], avoid: [first.id, second.id] }, null, { actPrefix: '' });
  assert.equal((both.html.match(/class="dr-pod-rank__num"/g) ?? []).length, 1, 'a doubled or missing id is drawn once or not at all');
  assert.match(both.html, new RegExp(`data-cube="${second.id}" aria-pressed="true"`), 'a mark on a ranked Cube does not show; the other does');

  const four = [...cubes, { id: '9', libraryId: null, name: 'Saltmarsh', owner: '' }];
  const full = rankEditor(four, { ranking: [], avoid: [first.id, second.id] }, null, { actPrefix: '' });
  assert.match(full.html, new RegExp(`data-act="avoid" data-cube="${third.id}" aria-pressed="false" aria-label="Avoid ${third.name}" disabled`), 'the third mark is off');
  assert.ok(plain(full).includes(POD_LABEL.markLimit));
  const two = cubes.slice(0, 2);
  assert.ok(plain(rankEditor(two, { ranking: [], avoid: [two[0].id, two[1].id] }, null, { actPrefix: '' })).includes(POD_LABEL.marksAll));

  const host = rankEditor(cubes, { ranking: [first.id], avoid: [] }, null, { actPrefix: 'h' });
  inert(host, 'host ranking');
  for (const act of [HOST_ACT.hRankIt, HOST_ACT.hRankUp, HOST_ACT.hRankDown, HOST_ACT.hRankRemove, HOST_ACT.hAvoid]) assert.ok(host.html.includes(`data-act="${act}"`), `${act} is on the host editor`);
  assert.ok(!host.html.includes(`data-act="${PLAYER_ACT.rankIt}"`));
  for (const act of [PLAYER_ACT.rankIt, PLAYER_ACT.rankUp, PLAYER_ACT.rankDown, PLAYER_ACT.rankRemove, PLAYER_ACT.avoid]) assert.ok(some.html.includes(`data-act="${act}"`), `${act} is on the player editor`);

  // A page with its own acts can still say "My order", and a page can ask for no pictures.
  assert.ok(plain(host).includes(POD_LABEL.theirOrder) && plain(some).includes(POD_LABEL.myOrder));
  const named = rankEditor(cubes, { ranking: [first.id], avoid: [] }, null, { actPrefix: 'demo', heading: POD_LABEL.myOrder });
  inert(named, 'ranking with its own heading');
  assert.ok(plain(named).includes(POD_LABEL.myOrder) && !plain(named).includes(POD_LABEL.theirOrder) && named.html.includes('data-act="demo-rank-up"') && !named.html.includes('data-act="rank-up"'));
  const linked = cubes.map((cube) => ({ ...cube, libraryId: String(LIBRARY.id) }));
  const lib = new Map([[String(LIBRARY.id), LIBRARY]]);
  assert.ok(rankEditor(linked, { ranking: [], avoid: [] }, lib, { actPrefix: '' }).html.includes('<img'));
  const noArt = rankEditor(linked, { ranking: [], avoid: [] }, lib, { actPrefix: '', art: false });
  assert.ok(!noArt.html.includes('<img') && noArt.html.includes('dr-pod-tile') && plain(noArt).includes('540 cards'), 'no picture, and the detail line stays');

  const one = rankEditor(moment('lobby-one-cube').views.player.cubes, { ranking: [], avoid: [] }, null, { actPrefix: '' });
  assert.ok(plain(one).startsWith(POD_LABEL.oneCube) && !one.html.includes('<button'));
  assert.ok(plain(rankEditor([], { ranking: [], avoid: [] }, null, { actPrefix: '' })).includes(POD_LABEL.noCubes));
});

test('the QR card keeps the typed code beside the QR', () => {
  const card = qrCard(html`<svg viewBox="0 0 4 4"><path d="M0 0h1v1H0z" /></svg>`, { code: 'K7M2Q', caption: 'Scan to join' });
  inert(card, 'qr card');
  assert.ok(card.html.includes('<svg') && plain(card).includes('K7M2Q') && plain(card).includes('Scan to join'));
  assert.ok(!qrCard(html``, { code: null, caption: 'Scan' }).html.includes('dr-code'));
});

test('poisoned snapshots come out inert from every shared view', () => {
  let drawn = 0;
  for (const m of MOMENTS) {
    for (const hostile of [poison(m.views.player), poisonNames(m.views.player), poison(m.views.host)]) {
      const names = namesOf(hostile);
      const me = hostile.me?.playerId ?? null;
      const library = new Map<string, PublicCube>(
        hostile.cubes.flatMap((cube) => (cube.libraryId === null ? [] : [[cube.libraryId, poison({ ...LIBRARY, imageUrl: 'https://assets.cubecobra.com/"><script>' })] as const])),
      );
      for (const cube of hostile.cubes) {
        const lib = cube.libraryId === null ? poison(LIBRARY) : (library.get(cube.libraryId) ?? null);
        inert(cubeCard(cube, lib, { art: true, link: true }), `${m.name} cube`);
        drawn += 1;
      }
      inert(rankEditor(hostile.cubes, { ranking: hostile.cubes.slice(0, 1).map((cube) => cube.id), avoid: hostile.cubes.slice(1, 2).map((cube) => cube.id) }, library, { actPrefix: '' }), `${m.name} ranking`);
      for (const pod of hostile.pods) {
        inert(podTable(pod, names, { me, cubeName: names.cubes.get(pod.cubeId) ?? '', size: 'screen' }), `${m.name} table`);
        inert(seatList(pod, names, me), `${m.name} seats`);
        for (const round of pod.state.rounds) {
          inert(pairings(pod, round, names, { me, host: true }), `${m.name} pairings`);
        }
        inert(standingsTable(pod.standings.rows, names, { me, final: false, caption: POISON_MARK }), `${m.name} standings`);
        inert(clockFace(pod, clockNow(pod.timer, 0, 0), 'card'), `${m.name} clock`);
        drawn += 1;
      }
    }
  }
  inert(scorePad({ me: POISON_MARK, them: POISON_MARK }, { more: true, host: false }), 'pad');
  inert(scorePad({ a: POISON_MARK, b: POISON_MARK }, { more: true, host: true }), 'host pad');
  inert(qrCard(html``, { code: POISON_MARK, caption: POISON_MARK }), 'qr');
  assert.ok(drawn > 60);
});
