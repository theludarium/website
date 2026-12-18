// The home demo: the invented night stages on the real engine, a new ranking moves the seat, the hero picture has
// the shape the home shell expects, and the demo's views are inert, named and written by the house rules.
// Spec: docs/drafts/PAGES.md sections 3.2, 5.3, 12.1 and 14.
// Run: node --test tests/drafts/client/demo-night.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HOST_ACT, PLAYER_ACT } from '../../../src/lib/drafts/client/acts.ts';
import {
  cleanDemoBallot,
  DEMO_CUBES,
  DEMO_FIRST,
  DEMO_NIGHTS,
  DEMO_YOU,
  DEMO_YOU_NAME,
  demoHero,
  demoNames,
  demoNight,
  demoSeats,
  editDemoBallot,
} from '../../../src/lib/drafts/client/demo-night.ts';
import type { DemoBallot } from '../../../src/lib/drafts/client/demo-night.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import { DEMO_ACT, DEMO_EDIT_ACT, DEMO_LABEL, demoEditSaid, renderDemo } from '../../../src/lib/drafts/client/render-demo.ts';
import type { DemoModel } from '../../../src/lib/drafts/client/render-demo.ts';
import { podTable } from '../../../src/lib/drafts/client/render-pod.ts';
import { DRAFT_LIMITS } from '../../../src/lib/drafts/shared.ts';
import { stageFlight } from '../../../src/lib/drafts/stage.ts';
import type { CubeId } from '../../../src/lib/drafts/types.ts';

const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const [LANTERN, THICKET, CROWN] = DEMO_CUBES.map((cube) => cube.id);

/** Every order of 0 to 3 of the three Cubes: 16 rankings. */
function everyRanking(): CubeId[][] {
  const out: CubeId[][] = [[]];
  const grow = (head: CubeId[]): void => {
    for (const cube of DEMO_CUBES) {
      if (head.includes(cube.id)) continue;
      const next = [...head, cube.id];
      out.push(next);
      grow(next);
    }
  };
  grow([]);
  return out;
}

const ballot = (ranking: CubeId[], avoid: CubeId[] = []): DemoBallot => ({ ranking, avoid });

// ---------- the night ----------

test('the invented night: three invented Cubes, 11 invented players and You, every name its own', () => {
  assert.deepEqual(DEMO_CUBES.map((cube) => cube.name), ['Lantern', 'Thicket', 'Hollow Crown']);
  const { input, you } = demoNight();
  assert.equal(you, DEMO_YOU);
  assert.equal(input.players.length, 12);
  assert.equal(new Set(input.players.map((player) => player.id)).size, 12);
  assert.equal(new Set(input.players.map((player) => player.name)).size, 12);
  assert.equal(input.players.filter((player) => player.name === DEMO_YOU_NAME).length, 1);
  assert.deepEqual(input.cubes.map((cube) => cube.id), DEMO_CUBES.map((cube) => cube.id));
  for (const player of input.players) {
    assert.ok(player.ballot !== null);
    for (const id of player.ballot.ranking) assert.ok(DEMO_CUBES.some((cube) => cube.id === id), `${player.name} ranks a Cube that is on offer`);
    assert.equal(new Set(player.ballot.ranking).size, player.ballot.ranking.length);
  }
  const names = demoNames();
  assert.equal(names.players.size, 12);
  assert.equal(names.players.get(DEMO_YOU), DEMO_YOU_NAME);
  assert.equal(names.cubes.size, 3);
});

test('the default night carries the first ranking, and a given ranking takes its place', () => {
  const mine = (night: ReturnType<typeof demoNight>) => night.input.players.find((player) => player.id === night.you)?.ballot;
  assert.deepEqual(mine(demoNight()), { ranking: [...DEMO_FIRST.ranking], avoid: [] });
  assert.deepEqual(mine(demoNight([THICKET, LANTERN], [CROWN])), { ranking: [THICKET, LANTERN], avoid: [CROWN] });
  assert.deepEqual(mine(demoNight([])), { ranking: [], avoid: [] });
});

test('the engine stages every night with every ranking: 2 pods of 6, everyone seated once, You among them', () => {
  for (let night = 0; night < DEMO_NIGHTS; night += 1) {
    for (const ranking of everyRanking()) {
      const where = `night ${night}, ranking ${ranking.join(' ') || 'none'}`;
      const { input } = demoNight(ranking, [], night);
      const result = stageFlight(input);
      assert.ok(!('error' in result), `${where}: the engine refused`);
      const seats = demoSeats(ballot(ranking), night);
      assert.ok(seats !== null, `${where}: no seats`);
      assert.deepEqual(seats.pods.map((pod) => pod.state.players.length), [6, 6], where);
      assert.deepEqual(seats.pods.map((pod) => pod.table), [1, 2], where);
      const seated = seats.pods.flatMap((pod) => pod.state.players.map((player) => player.id));
      assert.equal(new Set(seated).size, 12, where);
      assert.notEqual(seats.pods[0].cubeId, seats.pods[1].cubeId, where);
      for (const pod of seats.pods) {
        assert.deepEqual(pod.state.players.map((player) => player.seat), [1, 2, 3, 4, 5, 6], where);
        assert.equal(pod.status, 'seated');
        assert.equal(pod.state.rounds.length, 0);
        assert.equal(pod.timer.state, 'idle');
      }
      assert.equal(seats.me, DEMO_YOU);
      assert.equal(seats.pod.state.players.find((player) => player.id === DEMO_YOU)?.seat, seats.seat, where);
      assert.equal(seats.cubeName, seats.names.cubes.get(seats.pod.cubeId), where);
      // The engine's own sentence, in the second person, naming the Cube at the visitor's pod.
      assert.match(seats.reason, /^You /, where);
      assert.ok(seats.reason.includes(seats.cubeName), `${where}: ${seats.reason}`);
      assert.ok(!DASH.test(seats.reason), where);
      assert.ok(seats.beside.before !== '' && seats.beside.after !== '' && seats.beside.before !== DEMO_YOU_NAME && seats.beside.after !== DEMO_YOU_NAME, where);
    }
  }
});

test('a new ranking moves the seat', () => {
  const lantern = demoSeats(ballot([LANTERN]), 0);
  const thicket = demoSeats(ballot([THICKET]), 0);
  assert.ok(lantern !== null && thicket !== null);
  assert.equal(lantern.cubeName, 'Lantern');
  assert.equal(lantern.reason, 'You got your first choice, Lantern.');
  assert.equal(thicket.cubeName, 'Thicket');
  assert.equal(thicket.reason, 'You got your first choice, Thicket.');
  assert.notEqual(lantern.pod.table, thicket.pod.table);
  // On every night at least two of the three first choices put the visitor at different Cubes.
  for (let night = 0; night < DEMO_NIGHTS; night += 1) {
    const cubes = new Set(DEMO_CUBES.map((cube) => demoSeats(ballot([cube.id]), night)?.pod.cubeId));
    assert.ok(cubes.size >= 2, `night ${night}`);
  }
});

test('the reason is the real one: a Cube that did not run is named, and an empty ranking says so', () => {
  const bumped = demoSeats(ballot([CROWN, THICKET, LANTERN]), 0);
  assert.ok(bumped !== null);
  assert.equal(bumped.reason, 'You got your second choice, Thicket. Hollow Crown did not get enough votes to run.');
  const none = demoSeats(ballot([]), 0);
  assert.ok(none !== null);
  assert.match(none.reason, /^You ranked no Cubes, so you took an open seat at /);
});

test('the same ranking on the same night always seats the same way, and another night deals another draw', () => {
  for (const ranking of everyRanking()) assert.deepEqual(demoSeats(ballot(ranking), 2), demoSeats(ballot(ranking), 2));
  const orders = new Set<string>();
  for (let night = 0; night < DEMO_NIGHTS; night += 1) {
    const seats = demoSeats(ballot([LANTERN, THICKET, CROWN]), night);
    assert.ok(seats !== null);
    orders.add(seats.pods.map((pod) => `${pod.cubeId}:${pod.state.players.map((player) => player.id).join(',')}`).join('|'));
  }
  assert.equal(orders.size, DEMO_NIGHTS);
  // A night number out of range, or no number at all, is night 0 or wraps round.
  assert.deepEqual(demoSeats(ballot([LANTERN]), DEMO_NIGHTS), demoSeats(ballot([LANTERN]), 0));
  assert.deepEqual(demoSeats(ballot([LANTERN]), -1), demoSeats(ballot([LANTERN]), 0));
  assert.deepEqual(demoSeats(ballot([LANTERN]), 1.5), demoSeats(ballot([LANTERN])));
});

test('a ballot is cleaned before the engine reads it', () => {
  assert.deepEqual(cleanDemoBallot(null), { ranking: [], avoid: [] });
  assert.deepEqual(cleanDemoBallot({ ranking: [LANTERN, 'nope', LANTERN, THICKET], avoid: [THICKET, CROWN, CROWN, 'x'] }), { ranking: [LANTERN, THICKET], avoid: [CROWN] });
  assert.equal(cleanDemoBallot({ ranking: [], avoid: [LANTERN, THICKET, CROWN] }).avoid.length, DRAFT_LIMITS.avoidMarks);
  assert.ok(demoSeats({ ranking: ['nope'], avoid: ['x'] }, 0) !== null);
  const marked = demoSeats(ballot([], [LANTERN, THICKET]), 0);
  assert.ok(marked !== null);
  assert.match(marked.reason, /^You are at /);
});

// ---------- ranking edits ----------

test('ranking edits: rank, move, remove and avoid, as on the real ranking screen', () => {
  let mine = editDemoBallot(ballot([]), 'rank-it', THICKET);
  assert.deepEqual(mine, { ranking: [THICKET], avoid: [] });
  mine = editDemoBallot(mine, 'rank-it', CROWN);
  mine = editDemoBallot(mine, 'rank-it', LANTERN);
  assert.deepEqual(mine.ranking, [THICKET, CROWN, LANTERN]);
  assert.deepEqual(editDemoBallot(mine, 'rank-it', LANTERN), mine);
  assert.deepEqual(editDemoBallot(mine, 'rank-up', LANTERN).ranking, [THICKET, LANTERN, CROWN]);
  assert.deepEqual(editDemoBallot(mine, 'rank-up', THICKET).ranking, [THICKET, CROWN, LANTERN]);
  assert.deepEqual(editDemoBallot(mine, 'rank-down', THICKET).ranking, [CROWN, THICKET, LANTERN]);
  assert.deepEqual(editDemoBallot(mine, 'rank-down', LANTERN).ranking, [THICKET, CROWN, LANTERN]);
  assert.deepEqual(editDemoBallot(mine, 'rank-remove', CROWN).ranking, [THICKET, LANTERN]);
  assert.deepEqual(editDemoBallot(mine, 'rank-up', 'nope'), mine);
  // Avoid marks: on and off, never on a ranked Cube, at most 2, and ranking a marked Cube clears its mark.
  assert.deepEqual(editDemoBallot(mine, 'avoid', CROWN), mine);
  let marks = editDemoBallot(ballot([]), 'avoid', LANTERN);
  marks = editDemoBallot(marks, 'avoid', THICKET);
  assert.deepEqual(marks.avoid, [LANTERN, THICKET]);
  assert.deepEqual(editDemoBallot(marks, 'avoid', CROWN).avoid, [LANTERN, THICKET]);
  assert.deepEqual(editDemoBallot(marks, 'avoid', LANTERN).avoid, [THICKET]);
  assert.deepEqual(editDemoBallot(marks, 'rank-it', LANTERN), { ranking: [LANTERN], avoid: [THICKET] });
  // The input is never changed.
  const frozen = Object.freeze({ ranking: Object.freeze([LANTERN, THICKET]), avoid: Object.freeze([CROWN]) }) as DemoBallot;
  assert.deepEqual(editDemoBallot(frozen, 'rank-down', LANTERN), { ranking: [THICKET, LANTERN], avoid: [CROWN] });
});

test('every ranking tap that changes something is put into words for the live region, and a tap that changes nothing is silent', () => {
  const said = (mine: DemoBallot, edit: Parameters<typeof editDemoBallot>[1], cube: CubeId): string => demoEditSaid(mine, editDemoBallot(mine, edit, cube), cube);
  assert.equal(said(ballot([]), 'rank-it', THICKET), 'Thicket is now first of 1.');
  assert.equal(said(ballot([LANTERN]), 'rank-it', THICKET), 'Thicket is now second of 2.');
  assert.equal(said(ballot([LANTERN, THICKET, CROWN]), 'rank-up', CROWN), 'Hollow Crown is now second of 3.');
  assert.equal(said(ballot([LANTERN, THICKET, CROWN]), 'rank-down', LANTERN), 'Lantern is now second of 3.');
  assert.equal(said(ballot([LANTERN, THICKET]), 'rank-remove', LANTERN), 'Lantern is no longer ranked.');
  assert.equal(said(ballot([]), 'avoid', CROWN), 'You are avoiding Hollow Crown.');
  assert.equal(said(ballot([], [CROWN]), 'avoid', CROWN), 'You are no longer avoiding Hollow Crown.');
  assert.equal(said(ballot([LANTERN, THICKET]), 'rank-up', LANTERN), '');
  assert.equal(said(ballot([LANTERN, THICKET]), 'rank-down', THICKET), '');
  assert.equal(said(ballot([LANTERN]), 'avoid', LANTERN), '');
  assert.equal(said(ballot([], [LANTERN, THICKET]), 'avoid', CROWN), '');
  assert.equal(said(ballot([]), 'rank-it', 'nope'), '');
});

test('a second mount on one holder takes the first one down, so one tap is read once', () => {
  const controller = readFileSync(new URL('../../../src/scripts/drafts/demo.ts', import.meta.url), 'utf8');
  assert.match(controller, /mounted\.get\(root\)\?\.\(\);/);
  assert.match(controller, /mounted\.set\(root, unmount\);/);
});

// ---------- the hero ----------

test('the hero has the shape the home shell expects and draws a table with You at it', () => {
  const hero = demoHero();
  assert.ok(hero !== null);
  assert.deepEqual(Object.keys(hero).sort(), ['cubeName', 'me', 'names', 'pod']);
  assert.equal(hero.me, DEMO_YOU);
  assert.equal(hero.cubeName, 'Lantern');
  assert.ok(hero.pod.state.players.some((player) => player.id === hero.me));
  const picture = podTable(hero.pod, hero.names, { me: hero.me, cubeName: hero.cubeName, size: 'hero' }).html;
  assert.match(picture, /^<svg class="dr-pod-table dr-pod-table--hero"/);
  assert.equal((picture.match(/class="dr-pod-chair[ "]/g) ?? []).length, 6);
  assert.equal((picture.match(/dr-pod-chair--me/g) ?? []).length, 1);
  assert.ok(picture.includes('>Lantern<'));
  assert.ok(picture.includes('>You<'));
  // The same picture on every build.
  const again = demoHero();
  assert.ok(again !== null);
  assert.equal(podTable(again.pod, again.names, { me: again.me, cubeName: again.cubeName, size: 'hero' }).html, picture);
});

// ---------- the views ----------

const TAGS = new Set(['svg', 'defs', 'radialGradient', 'stop', 'circle', 'line', 'text', 'g', 'polygon', 'path', 'rect', 'div', 'span', 'p', 'ol', 'ul', 'li', 'button', 'section', 'h3', 'h4', 'strong', 'details', 'summary']);

/** Reads markup back: known tags only, no `style`, no `on...`, every value quoted, every button named and typed. */
function inert(safe: Safe, where: string): void {
  const text = safe.html;
  for (const match of text.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|[^">])*)>/g)) {
    const [, name, rest] = match;
    assert.ok(TAGS.has(name), `${where}: tag <${name}> is not one the demo writes`);
    const bare = rest.replace(/"[^"]*"/g, '""');
    assert.ok(!/\sstyle\s*=/i.test(bare), `${where}: a style attribute in <${name}>`);
    assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${where}: an event attribute in <${name}>`);
    assert.ok(!/=\s*[^"\s]/.test(bare), `${where}: an unquoted attribute value in <${name}${rest}>`);
  }
  const left = text.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '');
  assert.ok(!/[<>]/.test(left), `${where}: a stray angle bracket`);
  for (const button of text.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
    const named = /\saria-label="[^"]+"/.test(button[1]) || button[2].replace(/<[^>]*>/g, '').trim() !== '';
    assert.ok(named, `${where}: a button with no name`);
    assert.ok(/\stype="button"/.test(button[1]), `${where}: a button with no type`);
    assert.ok(/\sdata-act="[^"]+"/.test(button[1]), `${where}: a button with no act`);
  }
  assert.ok(!/<(a|form|input|img|script|link|iframe)\b/i.test(text), `${where}: the demo holds no link, field, picture file or script`);
  const tags = (text.match(/<[A-Za-z](?:"[^"]*"|[^">])*>/g) ?? []).join(' ');
  assert.ok(!/\s(href|src|action)=/.test(tags), `${where}: the demo names no address`);
}

function house(safe: Safe, where: string): void {
  const text = plain(safe);
  assert.ok(!DASH.test(text), `${where}: a dash in ${text}`);
  assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${where}: a lowercase Cube word in ${text}`);
  assert.ok(!/\bthe host\b/i.test(text), `${where}: "the host" in ${text}`);
}

const rankModel = (mine: DemoBallot, night = 0): DemoModel => ({ step: 'rank', ballot: mine, night, seats: null });
const seatsModel = (mine: DemoBallot, night = 0): DemoModel => ({ step: 'seats', ballot: mine, night, seats: demoSeats(mine, night) });

test('the frame never changes, and exactly one step is drawn', () => {
  const rank = renderDemo(rankModel(ballot([])));
  const seats = renderDemo(seatsModel(ballot([LANTERN])));
  assert.deepEqual(Object.keys(rank).sort(), ['demo', 'demo.rank', 'demo.seats']);
  assert.ok(rank.demo !== null && seats.demo !== null);
  assert.equal(rank.demo.html, seats.demo.html);
  assert.equal(rank.demo.html, renderDemo(rankModel(ballot([THICKET, LANTERN]), 3)).demo?.html);
  assert.ok(rank.demo.html.includes('data-part="demo.rank"') && rank.demo.html.includes('data-part="demo.seats"'));
  assert.ok(rank['demo.rank'] !== null && rank['demo.seats'] === null);
  assert.ok(seats['demo.rank'] === null && seats['demo.seats'] !== null);
});

test('the ranking step: the real editor on the three Cubes, and one main button', () => {
  const part = renderDemo(rankModel(ballot([])))['demo.rank'];
  assert.ok(part !== null);
  inert(part, 'rank, nothing ranked');
  house(part, 'rank, nothing ranked');
  const text = plain(part);
  for (const cube of DEMO_CUBES) assert.ok(text.includes(cube.name));
  assert.ok(text.includes('My order') && text.includes('Not ranked'));
  assert.ok(text.includes(DEMO_LABEL.facts) && text.includes(DEMO_LABEL.noneRanked));
  assert.equal((part.html.match(/data-act="demo-rank-it"/g) ?? []).length, 3);
  assert.equal((part.html.match(new RegExp(`data-act="${DEMO_ACT.seat}"`, 'g')) ?? []).length, 1);
  // One Lamplight button: the main action. The editor's own "Rank it" buttons are the shared view's.
  assert.equal((part.html.match(/class="button" data-act="demo-seat"/g) ?? []).length, 1);

  const ranked = renderDemo(rankModel(ballot([CROWN, LANTERN]), 2))['demo.rank'];
  assert.ok(ranked !== null);
  inert(ranked, 'rank, two ranked');
  house(ranked, 'rank, two ranked');
  assert.match(plain(ranked), /1 Hollow Crown .* 2 Lantern /);
  assert.ok(plain(ranked).includes(`${DEMO_LABEL.night} 3 of ${DEMO_NIGHTS}`));
  assert.ok(plain(ranked).includes(DEMO_LABEL.seatHint));
  assert.equal((ranked.html.match(/data-act="demo-rank-it"/g) ?? []).length, 1);
  assert.ok(ranked.html.includes(`data-act="demo-rank-up" data-cube="${LANTERN}"`));
});

test('the seat step: the pod, the Cube, the seat, the picture, the real reason and both pods, on every night', () => {
  for (let night = 0; night < DEMO_NIGHTS; night += 1) {
    for (const ranking of everyRanking()) {
      const where = `seats, night ${night}, ranking ${ranking.join(' ') || 'none'}`;
      const model = seatsModel(ballot(ranking), night);
      const part = renderDemo(model)['demo.seats'];
      assert.ok(part !== null && model.seats !== null, where);
      inert(part, where);
      house(part, where);
      const text = plain(part);
      assert.ok(text.includes(`Pod ${model.seats.pod.table}`), where);
      assert.ok(text.includes(`Seat ${model.seats.seat}`), where);
      assert.ok(text.includes(model.seats.reason), where);
      assert.ok(text.includes(DEMO_LABEL.whyPrivate), where);
      // The picture, with the visitor's chair marked, and the list that is its accessible form.
      assert.equal((part.html.match(/<svg class="dr-pod-table dr-pod-table--card"/g) ?? []).length, 1, where);
      assert.equal((part.html.match(/dr-pod-chair--me/g) ?? []).length, 1, where);
      assert.equal((part.html.match(/class="dr-pod-seats__row/g) ?? []).length, 6, where);
      // The visitor is named "You" once in the list, with no "You" chip beside the name.
      const list = part.html.slice(part.html.indexOf('<ol class="dr-pod-seats"'), part.html.indexOf('</ol>'));
      assert.equal((list.match(/>You</g) ?? []).length, 1, where);
      assert.ok(!list.includes('dr-chip'), where);
      // Every one of the 12 is named: 6 in the list and 6 on the other pod's line.
      for (const name of model.seats.names.players.values()) assert.ok(text.includes(name), `${where}: ${name}`);
      const other = model.seats.pods.find((pod) => pod.id !== model.seats?.pod.id);
      assert.ok(other !== undefined && text.includes(`Pod ${other.table} drafts ${model.seats.names.cubes.get(other.cubeId)}:`), where);
      // One place for the focus to land, and the two ways on. No Lamplight button here.
      assert.equal((part.html.match(/data-demo-focus/g) ?? []).length, 1, where);
      assert.ok(part.html.includes(`data-act="${DEMO_ACT.change}"`) && part.html.includes(`data-act="${DEMO_ACT.deal}"`), where);
      assert.ok(!part.html.includes('class="button" '), where);
    }
  }
});

test('a night the engine could not seat says so in plain words and keeps the ways on', () => {
  const part = renderDemo({ step: 'seats', ballot: ballot([LANTERN]), night: 0, seats: null })['demo.seats'];
  assert.ok(part !== null);
  inert(part, 'failed');
  house(part, 'failed');
  assert.ok(plain(part).includes(DEMO_LABEL.failed));
  assert.ok(part.html.includes(`data-act="${DEMO_ACT.change}"`));
  assert.equal((part.html.match(/data-demo-focus/g) ?? []).length, 1);
});

test('a hostile name on a seat comes out as text', () => {
  const seats = demoSeats(ballot([LANTERN]), 0);
  assert.ok(seats !== null);
  const bad = '<img src=x onerror=alert(1)>"\'&';
  const players = new Map(seats.names.players);
  for (const id of players.keys()) if (id !== DEMO_YOU) players.set(id, bad);
  const cubes = new Map([...seats.names.cubes.keys()].map((id) => [id, bad] as const));
  const part = renderDemo({ step: 'seats', ballot: ballot([LANTERN]), night: 0, seats: { ...seats, names: { cubes, players }, cubeName: bad, reason: bad, beside: { before: bad, after: bad } } })['demo.seats'];
  assert.ok(part !== null);
  inert(part, 'hostile');
  assert.ok(!part.html.includes('<img'));
  assert.ok(plain(part).includes(bad));
});

// ---------- the labels and the files ----------

test('the demo acts are its own, and never a name the page controllers know', () => {
  const taken = new Set<string>(Object.values(PLAYER_ACT));
  for (const act of Object.values(DEMO_ACT)) {
    assert.match(act, /^demo-[a-z-]+$/);
    assert.ok(!taken.has(act));
  }
  assert.equal(new Set(Object.values(DEMO_ACT)).size, Object.keys(DEMO_ACT).length);
  // The ranking editor inside the demo carries prefixed acts too, so no tap has to be stopped on its way up.
  const others = new Set<string>([...taken, ...Object.values(HOST_ACT), ...Object.values(DEMO_ACT)]);
  assert.deepEqual(Object.keys(DEMO_EDIT_ACT).sort(), ['demo-avoid', 'demo-rank-down', 'demo-rank-it', 'demo-rank-remove', 'demo-rank-up']);
  for (const act of Object.keys(DEMO_EDIT_ACT)) assert.ok(!others.has(act), act);
  for (const model of [rankModel(ballot([])), rankModel(ballot([CROWN, LANTERN])), rankModel(ballot([LANTERN], [CROWN]))]) {
    const drawn = [...(renderDemo(model)['demo.rank']?.html ?? '').matchAll(/data-act="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(drawn.length > 0);
    for (const act of drawn) assert.ok(act === DEMO_ACT.seat || Object.hasOwn(DEMO_EDIT_ACT, act), `${act} has no handler in the demo`);
  }
  assert.ok(!/stopPropagation\(/.test(readFileSync(new URL('../../../src/scripts/drafts/demo.ts', import.meta.url), 'utf8')));
});

test('every label follows the writing rules', () => {
  for (const [key, text] of Object.entries(DEMO_LABEL)) {
    assert.ok(!DASH.test(text), key);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(text), `${key}: a lowercase Cube word`);
    assert.ok(!/\bthe host\b/i.test(text), `${key}: "the host"`);
  }
});

const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

test('the controller sends nothing and stores nothing, and the view file holds no engine', () => {
  const controller = read('src/scripts/drafts/demo.ts');
  assert.ok(!/\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|cookie)\b/.test(controller.replace(/^\s*\/\/.*$/gm, '')));
  assert.ok(!/from '@\/scripts\/drafts\/(net|player|host|new|gallery)'/.test(controller));
  assert.match(controller, /export function mountDemo\(root: HTMLElement\): \(\) => void/);
  const view = read('src/lib/drafts/client/render-demo.ts');
  assert.ok(!/from '\.\.\/(stage|night|fix|count|seat)\.ts'/.test(view));
});

test('the demo stylesheet keeps to its prefix and brings no picture file', () => {
  const css = read('src/styles/drafts/demo.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/url\(|@import/.test(css));
  assert.ok(!DASH.test(css));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), 'colors come from the tokens');
  for (const rule of css.matchAll(/(^|\})\s*([^{}@]+)\{/g)) {
    for (const selector of rule[2].split(',')) {
      assert.match(selector.trim(), /^(\.card\s+)?\.dr-demo/, `selector ${selector.trim()}`);
    }
  }
});
