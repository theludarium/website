// The seat plan views of the host's Seats tab, drawn from the recorded moments: the vote chart, the other lineups,
// "Change the plan", the review of a stored plan in each of its states, and the five sheets. The markup is read
// back: known acts only, every button typed and named, no `style` and no `on...` attribute, one default focus a
// sheet and a way back, and hostile names come out inert. Spec: docs/drafts/PAGES.md sections 4.5, 11.1 and 15.
// Run: node --test tests/drafts/client/render-host-plan.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { moment, POISON_MARK, poisonNames } from '../../../src/lib/drafts/client/fixtures.ts';
import { previewOpen } from '../../../src/lib/drafts/client/host-engine.ts';
import { attention, hostNow, podNow } from '../../../src/lib/drafts/client/host-now.ts';
import { moveCheckFor, planExtras, planKeptKey, reviewPlan, seatTools, tableTools } from '../../../src/lib/drafts/client/host-plan.ts';
import { checkText } from '../../../src/lib/drafts/client/host-text.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import type { HostModel, HostSheet, HostUi } from '../../../src/lib/drafts/client/model.ts';
import type { HostCx } from '../../../src/lib/drafts/client/render-host-kit.ts';
import { fireSheetExtras, PLAN_LABEL, placeMenuItems, planConfirm, planOpenExtras, planReviewPart, planSheet } from '../../../src/lib/drafts/client/render-host-plan.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import { editSeating } from '../../../src/lib/drafts/fix.ts';
import type { HostFlightView, Snapshot } from '../../../src/lib/drafts/shared.ts';
import type { Seating, SeatingEdit } from '../../../src/lib/drafts/types.ts';
import { reasonText, summaryText } from '../../../src/lib/drafts/words.ts';

const L = PLAN_LABEL;
const A = HOST_ACT;
const ACTS = new Set<string>(Object.values(HOST_ACT));
const PLAN_ACTS = new Set<string>([
  A.lineupOpen, A.lineupToggle, A.lineupSave, A.lineupAuto, A.useLineup, A.placeOpen, A.placeAt, A.placeClear, A.featureAt, A.featureClear, A.stage, A.keepPlan, A.seatOpen,
  A.seatMove, A.seatMoveYes, A.seatSwap, A.seatUnseat, A.seatRemove, A.seatAdd, A.tableOpen, A.tableCube, A.tableAdd, A.tableRemove, A.tableSwap, A.fire, A.unstage, A.closeSheet,
]);
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const TAGS = new Set(['svg', 'rect', 'path', 'div', 'span', 'p', 'ol', 'ul', 'li', 'button', 'article', 'section', 'h3', 'h4']);

type Over = { ui?: Partial<HostUi>; sheet?: HostSheet; tools?: { player?: string; table?: number; move?: [string, number] }; live?: boolean; bare?: boolean };

/** The snapshot's planning flight: a stored plan first, then open seating. */
function planFlight(snapshot: Snapshot): HostFlightView {
  const flights = snapshot.host?.flights ?? [];
  const flight = flights.find((item) => item.status === 'staged') ?? flights.find((item) => item.status === 'open');
  assert.ok(flight !== undefined, 'the moment has a flight to plan');
  return flight;
}

/** The context a host view is drawn from, with the plan fields worked out the way the controller will. `bare` leaves them out. */
function cxOf(snapshot: Snapshot, over: Over = {}): HostCx {
  assert.ok(snapshot.host !== null && snapshot.host !== undefined);
  const nowMs = Date.parse(snapshot.now) || 1_800_000_000_000;
  const flight = planFlight(snapshot);
  const review = over.bare ? null : reviewPlan(flight, null);
  const ui: HostUi = { tab: 'seats', podId: null, sheet: over.sheet ?? null, addName: '', cubeName: '', picked: [], ballot: null, startTimer: false, hidden: [], note: null, report: [], wake: false, linkState: 'live', ...over.ui };
  const model: HostModel = {
    snapshot,
    ui,
    net: { conn: 'ok', lastGoodAt: nowMs - 3000 },
    pending: [],
    offsetMs: 0,
    nowMs,
    origin: 'https://theludarium.com',
    preview: flight.status === 'open' ? previewOpen(flight, null) : null,
    lasting: true,
    library: null,
    extras: over.bare ? null : planExtras(flight, null),
    review,
    seatTools: review === null || over.tools?.player === undefined ? null : seatTools(flight, review, over.tools.player, null),
    tableTools: review === null || over.tools?.table === undefined ? null : tableTools(flight, review, over.tools.table, null),
    moveCheck: review === null || over.tools?.move === undefined ? null : moveCheckFor(flight, review, over.tools.move[0], over.tools.move[1]),
  };
  const names = namesOf(snapshot);
  const items = attention(snapshot, names, nowMs, []);
  return {
    model,
    snap: snapshot,
    host: snapshot.host,
    names,
    live: over.live ?? snapshot.draft.status === 'live',
    items,
    card: hostNow(snapshot, names, items, nowMs),
    pods: snapshot.pods.map((pod) => podNow(pod, nowMs)),
    me: snapshot.me?.playerId ?? null,
    seatsOut: snapshot.pods.length > 0,
  };
}

/** A copy of a recorded host view with its planning flight changed. */
function withFlight(name: string, change: (flight: HostFlightView) => HostFlightView): Snapshot {
  const snapshot = structuredClone(moment(name).views.host);
  assert.ok(snapshot.host !== null && snapshot.host !== undefined);
  const flight = planFlight(snapshot);
  snapshot.host.flights = snapshot.host.flights.map((item) => (item.id === flight.id ? change(item) : item));
  return snapshot;
}

/** The stored plan of a recorded moment after these edits, as another host would have left it. */
function edited(name: string, edits: (seating: Seating) => SeatingEdit[]): Snapshot {
  return withFlight(name, (flight) => {
    assert.ok(flight.proposal !== null && flight.input !== null);
    const cubes = flight.input.cubes.map((cube) => cube.id);
    let seating = flight.proposal.seating;
    const list = edits(seating);
    for (const edit of list) {
      const next = editSeating(seating, edit, cubes);
      assert.ok(!('error' in next), 'error' in next ? next.error : '');
      seating = next;
    }
    return { ...flight, proposal: { ...flight.proposal, seating, edits: list.length } };
  });
}

const actsIn = (safe: Safe | null): string[] => [...(safe?.html ?? '').matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);
const has = (safe: Safe | null, act: string, more = ''): boolean => new RegExp(`<button\\b[^>]*data-act="${act}"[^>]*${more}`).test(safe?.html ?? '');

/** Reads one view back and holds it to the rules of the page. `hostile` skips the house-style text rules. */
function check(safe: Safe | null, where: string, hostile = false): void {
  if (safe === null) return;
  const text = safe.html;
  assert.ok(!text.includes(POISON_MARK), `${where}: a hostile string came through whole`);
  assert.ok(!text.includes('[object Object]') && !/\bundefined\b|\bNaN\b/.test(text), `${where}: a value that is not text: ${/.{0,40}(\[object Object\]|undefined|NaN).{0,40}/.exec(text)?.[0]}`);
  for (const match of text.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|[^">])*)>/g)) {
    const [, tag, rest] = match;
    assert.ok(TAGS.has(tag), `${where}: tag <${tag}> is not one a plan view writes`);
    const bare = rest.replace(/"[^"]*"/g, '""');
    assert.ok(!/\sstyle\s*=/i.test(bare), `${where}: a style attribute in <${tag}>`);
    assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${where}: an event attribute in <${tag}>`);
    assert.ok(!/=\s*[^"\s]/.test(bare), `${where}: an unquoted attribute value in <${tag}${rest}>`);
    assert.ok(!/\s(id|name|href)\s*=/i.test(bare), `${where}: an id, a name or a link in <${tag}>`);
  }
  const left = text.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '');
  assert.ok(!/[<>]/.test(left), `${where}: a stray angle bracket`);
  for (const button of text.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
    assert.ok(button[2].replace(/<[^>]*>/g, '').trim() !== '', `${where}: a button with no words`);
    assert.ok(/\stype="button"/.test(button[1]), `${where}: a button with no type`);
    const act = /\sdata-act="([^"]*)"/.exec(button[1]);
    assert.ok(act !== null && ACTS.has(act[1]), `${where}: a button with no known act (${act?.[1] ?? 'none'})`);
    assert.ok(PLAN_ACTS.has(act[1]), `${where}: act ${act[1]} is not one the plan views draw`);
    assert.ok(/class="[^"]+"/.test(button[1]), `${where}: a button with no class, so no 44px target`);
  }
  assert.equal(actsIn(safe).length, (text.match(/<button\b/g) ?? []).length, `${where}: an act outside a button`);
  assert.ok(!/<(input|form|a|img|script)\b/.test(text), `${where}: a field, a form or a link`);
  if (!hostile) {
    // Seat sentences are the engine's own (section 1.3) and sit in `.dr-h-why`.
    const said = plain({ html: text.replace(/<section class="dr-h-why">[\s\S]*?<\/section>/g, ' ') });
    assert.ok(!DASH.test(plain(safe)), `${where}: a dash in the text`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(said), `${where}: a lowercase Cube word: ${/.{0,30}\bcubes?\b.{0,30}/.exec(said)?.[0]}`);
    assert.ok(!/\b(flight|ballots?|stage[ds]?|staging|proposal|tables?|lock(ed|s)?)\b/i.test(said), `${where}: a code word on the page: ${/.{0,30}\b(flight|ballots?|stage[ds]?|staging|proposal|tables?|lock(ed|s)?)\b.{0,30}/i.exec(said)?.[0]}`);
    assert.ok(!/\bthe host\b/i.test(said), `${where}: "the host" in the text`);
  }
}

/** A sheet: the page rules, one default focus on a button that changes nothing, and a way back. */
function checkSheet(safe: Safe | null, where: string, hostile = false): void {
  assert.ok(safe !== null, `${where}: the sheet draws`);
  check(safe, where, hostile);
  assert.match(safe.html, /^<h3 class="dr-h-sheet__head">/, `${where}: the sheet starts with its head`);
  const focus = [...safe.html.matchAll(/<button\b((?:"[^"]*"|[^">])*)\sautofocus>/g)];
  assert.equal(focus.length, 1, `${where}: one default focus`);
  const focused = /data-act="([^"]+)"/.exec(focus[0][1])?.[1];
  assert.ok(focused === A.closeSheet || focused === A.seatOpen, `${where}: the default focus changes nothing (${focused})`);
  assert.ok(actsIn(safe).includes(A.closeSheet), `${where}: a way back`);
}

// ---------- open seating ----------

test('open seating: the vote chart has one row a Cube, in words and not in color alone', () => {
  for (const name of ['rankings-in', 'twelve-three-cubes', 'lobby', 'contested', 'twelve-one-cube']) {
    const cx = cxOf(moment(name).views.host);
    const flight = planFlight(cx.snap);
    const part = planOpenExtras(cx, flight);
    check(part, name);
    assert.ok(part !== null);
    const tallies = cx.model.extras?.tallies ?? [];
    assert.equal((part.html.match(/class="dr-h-plan-chart__row"/g) ?? []).length, cx.snap.cubes.length, `${name}: one row a Cube`);
    assert.equal((part.html.match(/<svg class="dr-h-plan-bar"[^>]*aria-hidden="true"/g) ?? []).length, tallies.length, `${name}: the bars are hidden from readers, the words carry the numbers`);
    const text = plain(part);
    for (const tally of tallies) {
      const first = tally.byRank[0] ?? 0;
      assert.ok(text.includes(`${first} first ${first === 1 ? 'choice' : 'choices'}, ranked by ${tally.byRank.reduce((sum, n) => sum + n, 0)}`), `${name}: ${cx.names.cubes.get(tally.cubeId)} in words`);
      if (tally.avoids > 0) assert.ok(text.includes(`${tally.avoids} avoid ${tally.avoids === 1 ? 'mark' : 'marks'}`), name);
    }
    assert.equal((text.match(new RegExp(`\\b${L.runs}\\b`, 'g')) ?? []).length, tallies.filter((tally) => tally.runs).length, `${name}: Runs`);
    assert.equal((text.match(new RegExp(L.sitsOut, 'g')) ?? []).length, tallies.filter((tally) => !tally.runs).length, `${name}: Sits out`);
    // Bar widths are plain numbers from 0 to 100.
    for (const width of part.html.matchAll(/<rect [^>]*width="([^"]+)"/g)) assert.ok(Number(width[1]) >= 0 && Number(width[1]) <= 100, `${name}: bar width ${width[1]}`);
  }
});

test('open seating: each other lineup is a card with its price and one button', () => {
  const fewer = cxOf(moment('rankings-in').views.host);
  const flight = planFlight(fewer.snap);
  const part = planOpenExtras(fewer, flight);
  const alt = fewer.model.extras?.alternatives[0];
  assert.ok(part !== null && alt !== undefined && alt.kind === 'fewer-avoids');
  const text = plain(part);
  assert.ok(text.includes(L.altFewer));
  assert.ok(text.includes(`${alt.price.first} first choices, ${alt.price.avoided} at a Cube they marked to avoid, ${alt.price.unranked} at a Cube they did not rank.`), 'the price in words');
  assert.ok(text.includes('Now: '), 'beside what the vote gives now');
  assert.ok(text.includes(`${alt.in.map((id) => fewer.names.cubes.get(id)).join(' and ')} in place of ${alt.out.map((id) => fewer.names.cubes.get(id)).join(' and ')}.`));
  assert.ok(new RegExp(`data-act="${A.useLineup}" data-id="${flight.id}" data-value="0">${L.useFewer}<`).test(part.html), 'Use the lineup with fewer avoided seats, by flight and index');

  const runner = cxOf(moment('twelve-three-cubes').views.host);
  const second = planOpenExtras(runner, planFlight(runner.snap));
  assert.ok(second !== null && plain(second).includes(L.altRunnerUp) && plain(second).includes(L.useLineup));
  assert.equal(actsIn(second).filter((act) => act === A.useLineup).length, runner.model.extras?.alternatives.length);

  const none = cxOf(moment('twelve-one-cube').views.host);
  const third = planOpenExtras(none, planFlight(none.snap));
  assert.ok(third !== null && !plain(third).includes(L.altsHead), 'no card with no other lineup');
});

test('open seating: Change the plan offers the lineup, shows who is placed, and plans seats', () => {
  const cx = cxOf(moment('rankings-in').views.host);
  const flight = planFlight(cx.snap);
  const part = planOpenExtras(cx, flight);
  assert.ok(part !== null);
  const text = plain(part);
  assert.ok(text.includes(L.changeHead) && text.includes(L.votePicks) && text.includes(L.placeHow));
  assert.ok(has(part, A.lineupOpen, `data-id="${flight.id}"`));
  assert.ok(!actsIn(part).includes(A.lineupAuto), 'Let the vote choose only shows once Cubes are picked');
  assert.ok(new RegExp(`class="button button--ghost" data-act="${A.stage}" data-id="${flight.id}">${L.planSeats}<`).test(part.html), 'Plan seats is not the Lamplight button');
  assert.ok(!actsIn(part).includes(A.placeClear) && !actsIn(part).includes(A.featureClear));

  const [one, two] = flight.entries.map((entry) => entry.playerId);
  const [cubeA, cubeB] = cx.snap.cubes;
  const set = withFlight('rankings-in', (item) => ({ ...item, lineup: [cubeB.id], locks: [{ playerId: one, cubeId: cubeB.id }], featured: { playerId: two, cubeId: cubeB.id } }));
  const cx2 = cxOf(set);
  const part2 = planOpenExtras(cx2, planFlight(set));
  check(part2, 'rankings-in with overrides');
  assert.ok(part2 !== null);
  const text2 = plain(part2);
  assert.ok(text2.includes(`You picked the Cubes that run: ${cubeB.name}.`));
  assert.ok(has(part2, A.lineupAuto), 'Let the vote choose');
  assert.ok(text2.includes(`${cx2.names.players.get(one)} is placed at ${cubeB.name}.`));
  assert.ok(text2.includes(`${cx2.names.players.get(two)} is featured at pod 1 with ${cubeB.name}.`));
  assert.ok(has(part2, A.placeClear, `data-player="${one}"`));
  assert.ok(has(part2, A.featureClear));
  assert.ok(cubeA.id !== cubeB.id);
});

test('open seating: Plan seats waits for a preview, and a closed draft gets no control', () => {
  const lonely = withFlight('lobby', (flight) => {
    assert.ok(flight.input !== null);
    return { ...flight, input: { ...flight.input, players: flight.input.players.slice(0, 1) }, entries: flight.entries.slice(0, 1) };
  });
  const cx = cxOf(lonely);
  const part = planOpenExtras(cx, planFlight(lonely));
  check(part, 'one player');
  assert.equal(cx.model.extras, null, 'the engine refuses one player');
  assert.ok(part !== null && has(part, A.stage, 'aria-disabled="true"'), 'Plan seats is off until seats can be planned');
  assert.ok(has(part, A.lineupOpen), 'the lineup can still be changed, since a bad lineup is one way to get here');

  const shut = cxOf(moment('rankings-in').views.host, { live: false });
  const quiet = planOpenExtras(shut, planFlight(shut.snap));
  assert.deepEqual(actsIn(quiet), [], 'no control when the draft is not live');
  assert.ok(quiet !== null && plain(quiet).includes(L.votesHead));
  assert.equal(planOpenExtras(cxOf(moment('found-plan').views.host), planFlight(moment('found-plan').views.host)), null, 'a stored plan draws the review instead');
});

// ---------- the review of a stored plan ----------

test('a stored plan: the summary, a card a pod, seats in order with rank badges', () => {
  const cx = cxOf(moment('found-plan').views.host);
  const flight = planFlight(cx.snap);
  const review = cx.model.review;
  assert.ok(review !== null && review !== undefined && review.ok);
  const part = planReviewPart(cx, flight);
  check(part, 'found-plan');
  const text = plain(part);
  assert.ok(text.includes(L.reviewHead) && text.includes(summaryText(review.check.totals)));
  assert.equal((part.html.match(/class="card dr-h-table dr-h-plan-pod"/g) ?? []).length, review.seating.tables.length);
  for (const table of review.seating.tables) {
    assert.ok(text.includes(`Pod ${table.table} ${cx.names.cubes.get(table.cubeId)}, ${table.seats.length} players`));
    assert.ok(has(part, A.tableOpen, `data-value="${table.table}"`), `pod ${table.table} has its button`);
  }
  // Every seat is one button, in seat order, with the player's rank in words.
  const order = [...part.html.matchAll(new RegExp(`data-act="${A.seatOpen}" data-player="([^"]+)"`, 'g'))].map((m) => m[1]);
  assert.deepEqual(order, review.seating.tables.flatMap((table) => table.seats));
  const badges = [...part.html.matchAll(/<span class="dr-h-plan-rank[^"]*">(?:<svg[\s\S]*?<\/svg>)?([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.equal(badges.length, review.check.rows.length, 'a badge a seat');
  assert.equal(badges.filter((badge) => badge === 'first choice').length, review.check.totals.first);
  assert.equal(badges.filter((badge) => badge === 'avoids').length, review.check.totals.avoided);
  // Nothing is wrong, so no list, no banner, and Seat everyone is live.
  assert.ok(!text.includes(L.blocksHead) && !text.includes(L.warningsHead) && !text.includes(L.staleLead));
  assert.ok(new RegExp(`<button type="button" class="button" data-act="${A.fire}" data-id="${flight.id}">${L.seatEveryone}<`).test(part.html), 'the one Lamplight button');
  assert.equal((part.html.match(/class="button"/g) ?? []).length, 1);
  assert.ok(has(part, A.stage, `data-id="${flight.id}"`) && has(part, A.unstage, `data-id="${flight.id}"`), 'Plan again and Back to open');
  assert.ok(!actsIn(part).includes(A.keepPlan));
  // The third Cube is at no pod, so a pod can be added with it.
  const spare = cx.snap.cubes.filter((cube) => !review.seating.tables.some((table) => table.cubeId === cube.id));
  assert.equal(spare.length, 1);
  assert.ok(has(part, A.tableAdd, `data-cube="${spare[0].id}"`) && text.includes(`Add a pod with ${spare[0].name}`));
  assert.ok(text.includes(L.votesHead) && has(part, A.lineupOpen), 'the vote and the lineup stay in reach');
  assert.ok(!actsIn(part).includes(A.useLineup));
});

test('a stale plan: the banner names who changed and how many would move, with Plan again and Keep this plan', () => {
  const snapshot = moment('found-plan-stale').views.host;
  const cx = cxOf(snapshot);
  const flight = planFlight(snapshot);
  const review = cx.model.review;
  assert.ok(review !== null && review !== undefined && review.ok);
  const part = planReviewPart(cx, flight);
  check(part, 'found-plan-stale');
  const text = plain(part);
  const joined = cx.names.players.get(review.waiting[0]);
  assert.match(text, new RegExp(`${L.staleLead}: ${joined} joined, \\S+ changed a ranking\\. Planning again would move ${review.changes.length} players\\.`));
  const banner = /<div class="dr-h-plan-stale"[\s\S]*?<\/div>/.exec(part.html)?.[0] ?? '';
  assert.deepEqual([...banner.matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]), [A.stage, A.keepPlan]);
  assert.ok(banner.includes(`>${L.planAgain}<`) && banner.includes(`>${L.keepPlan}<`));
  // The player who joined after the plan has their own list, and one tap opens their sheet.
  assert.ok(text.includes(`${L.joinedHead} 1 ${joined}`));
  assert.ok(has(part, A.seatOpen, `data-player="${review.waiting[0]}"`));
  assert.ok(text.includes(checkText({ code: 'unseated' }, cx.names)), 'the amber list says someone has no seat');
  assert.ok(text.includes(L.warningsHead) && !text.includes(L.blocksHead));
  assert.ok(!has(part, A.fire, 'aria-disabled'), 'a warning does not stop Seat everyone');

  // Keep this plan: the banner goes down for this input, and comes back when the input changes again.
  const kept = cxOf(snapshot, { ui: { planKept: planKeptKey(flight) } });
  const calm = planReviewPart(kept, flight);
  check(calm, 'kept');
  assert.ok(!plain(calm).includes(L.staleLead) && plain(calm).includes(L.kept));
  assert.ok(!actsIn(calm).includes(A.keepPlan));
  const old = cxOf(snapshot, { ui: { planKept: 'another-key' } });
  assert.ok(plain(planReviewPart(old, flight)).includes(L.staleLead));
});

test('a stale plan with nothing to name still says it is stale', () => {
  const snapshot = withFlight('found-plan', (flight) => ({ ...flight, stale: true }));
  const part = planReviewPart(cxOf(snapshot), planFlight(snapshot));
  check(part, 'stale by a setting');
  assert.ok(plain(part).includes(`${L.staleOther} Planning again would move nobody.`));

  const gone = withFlight('found-plan', (flight) => {
    assert.ok(flight.input !== null && flight.proposal !== null);
    const left = flight.proposal.seating.tables[0].seats[0];
    return { ...flight, stale: true, input: { ...flight.input, players: flight.input.players.filter((player) => player.id !== left) }, entries: flight.entries.filter((entry) => entry.playerId !== left) };
  });
  const cx = cxOf(gone);
  const text = plain(planReviewPart(cx, planFlight(gone)));
  assert.match(text, new RegExp(`${L.staleLead}: 1 player left\\.`));
  assert.ok(text.includes('5 players'), 'the pod is drawn without the player who left');
});

test('blocks are their own list and turn Seat everyone off', () => {
  const snapshot = edited('found-plan', (seating) => seating.tables[1].seats.slice(1).map((playerId): SeatingEdit => ({ kind: 'unseat', playerId })));
  const cx = cxOf(snapshot);
  const flight = planFlight(snapshot);
  const review = cx.model.review;
  assert.ok(review !== null && review !== undefined && review.ok && review.check.blocks.length === 1);
  const part = planReviewPart(cx, flight);
  check(part, 'blocked');
  const text = plain(part);
  const block = /<div class="dr-h-plan-problems dr-h-plan-problems--block">[\s\S]*?<\/div>/.exec(part.html)?.[0] ?? '';
  assert.ok(block.includes(L.blocksHead) && block.includes(checkText(review.check.blocks[0], cx.names)), 'the block in words, with its pod number');
  assert.ok(block.includes('Pod 2.'));
  assert.ok(has(part, A.fire, 'aria-disabled="true"'), 'Seat everyone is off');
  assert.ok(text.includes(L.blockedHint));
  assert.ok(text.includes(L.warningsHead), 'warnings sit in their own list');
  assert.equal((part.html.match(/class="dr-h-plan-problems"/g) ?? []).length, 1);
  assert.ok(text.includes('5 changes by hand'));
  // The five players with no seat are listed once, each one a button.
  assert.ok(text.includes(`${L.noSeatHead} 5`));
  for (const id of review.seating.unseated) assert.ok(has(part, A.seatOpen, `data-player="${id}"`));
  // The fire sheet repeats the blocks.
  const fire = fireSheetExtras(cx, flight);
  check(fire, 'fire sheet, blocked');
  assert.ok(fire !== null && plain(fire).includes(checkText(review.check.blocks[0], cx.names)));
  assert.deepEqual(actsIn(fire), [], 'a plan that is not stale has no Plan again there');
});

test('a plan this page cannot read, or has not read yet, still leaves both exits', () => {
  const snapshot = moment('found-plan').views.host;
  const flight = planFlight(snapshot);
  const waiting = planReviewPart(cxOf(snapshot, { bare: true }), flight);
  check(waiting, 'no review yet');
  assert.ok(plain(waiting).includes(L.working));
  assert.deepEqual(actsIn(waiting), [A.stage, A.unstage]);

  const older = withFlight('found-plan', (item) => ({ ...item, proposal: item.proposal === null ? null : { ...item.proposal, engine: item.proposal.engine + 1 } }));
  const cx = cxOf(older);
  const part = planReviewPart(cx, planFlight(older));
  check(part, 'another engine version');
  assert.ok(plain(part).includes(L.old));
  assert.deepEqual(actsIn(part), [A.stage, A.unstage], 'no Seat everyone for a plan of another version');
  const fire = fireSheetExtras(cx, planFlight(older));
  check(fire, 'fire sheet, another version');
  assert.deepEqual(actsIn(fire), [A.stage]);

  const broken = withFlight('found-plan', (item) => ({ ...item, input: item.input === null ? null : { ...item.input, cubes: [] } }));
  const refused = planReviewPart(cxOf(broken), planFlight(broken));
  check(refused, 'a refusal');
  assert.ok(plain(refused).includes('Add at least one Cube.'), "the page's own words for the refusal");
  assert.deepEqual(actsIn(refused), [A.stage, A.unstage]);

  assert.equal(planReviewPart(cxOf(moment('rankings-in').views.host), planFlight(moment('rankings-in').views.host)).html, '', 'nothing for open seating');
});

test('the fire sheet offers Plan again on a stale plan only', () => {
  const stale = moment('found-plan-stale').views.host;
  const cx = cxOf(stale);
  const part = fireSheetExtras(cx, planFlight(stale));
  check(part, 'fire sheet, stale');
  assert.deepEqual(actsIn(part), [A.stage]);
  assert.ok(part !== null && plain(part).includes(L.fireStale) && plain(part).includes(L.planAgain));
  assert.equal(fireSheetExtras(cxOf(moment('found-plan').views.host), planFlight(moment('found-plan').views.host)), null);
  assert.equal(fireSheetExtras(cxOf(moment('rankings-in').views.host), planFlight(moment('rankings-in').views.host)), null);
});

// ---------- sheets ----------

test('the lineup sheet: Cubes toggle in pod order, and the pick is tried before it is sent', () => {
  const snapshot = moment('twelve-three-cubes').views.host;
  const flight = planFlight(snapshot);
  const [a, b, c] = snapshot.cubes;
  const sheet: HostSheet = { kind: 'lineup', flightId: flight.id };
  const cx = cxOf(snapshot, { sheet, ui: { lineup: [c.id, a.id] } });
  const part = planSheet(cx, sheet);
  checkSheet(part, 'lineup');
  assert.ok(part !== null);
  const rows = [...part.html.matchAll(new RegExp(`data-act="${A.lineupToggle}" data-cube="([^"]+)" aria-pressed="(true|false)"><span class="dr-h-plan-pick__name">([^<]+)</span><span class="dr-h-plan-pick__state">([^<]+)<`, 'g'))].map((m) => m.slice(1));
  assert.deepEqual(rows, [
    [a.id, 'true', a.name, 'Pod 2'],
    [b.id, 'false', b.name, L.sitsOut],
    [c.id, 'true', c.name, 'Pod 1'],
  ]);
  assert.match(plain(part), /With 2 pods: \d+ of 12 players got their first choice/);
  assert.ok(has(part, A.lineupSave, `data-id="${flight.id}"`) && !has(part, A.lineupSave, 'data-id="[^"]*" aria-disabled'), 'Use these Cubes is live');
  assert.ok(!actsIn(part).includes(A.lineupAuto));

  const empty = planSheet(cxOf(snapshot, { sheet, ui: { lineup: [] } }), sheet);
  checkSheet(empty, 'lineup, none picked');
  assert.ok(empty !== null && plain(empty).includes(L.lineupNone) && has(empty, A.lineupSave, 'data-id="[^"]*" aria-disabled="true"'));

  // A pick the engine refuses says why in page words, and cannot be sent.
  const fixed = withFlight('twelve-three-cubes', (item) => ({ ...item, podCount: 1, lineup: [a.id], input: item.input === null ? null : { ...item.input, podCount: 1, lineup: [a.id] } }));
  const refused = planSheet(cxOf(fixed, { sheet, ui: { lineup: [a.id, b.id] } }), sheet);
  checkSheet(refused, 'lineup, refused');
  assert.ok(refused !== null);
  assert.ok(plain(refused).includes('The number of pods and the Cubes picked to run do not match.'));
  assert.ok(plain(refused).includes('Pods is set to 1. Pick 1 Cube, or set Pods to Auto.'));
  assert.ok(has(refused, A.lineupSave, 'data-id="[^"]*" aria-disabled="true"'));
  assert.ok(has(refused, A.lineupAuto), 'Let the vote choose, since Cubes are picked now');
  // With no draft yet the sheet starts from the stored lineup.
  const stored = planSheet(cxOf(fixed, { sheet }), sheet);
  assert.ok(stored !== null && new RegExp(`data-cube="${a.id}" aria-pressed="true"`).test(stored.html));
});

test('the place sheet: each Cube can hold or feature the player, and shows what is set', () => {
  const snapshot = moment('rankings-in').views.host;
  const flight = planFlight(snapshot);
  const playerId = flight.entries[0].playerId;
  const sheet: HostSheet = { kind: 'place', flightId: flight.id, playerId };
  const cx = cxOf(snapshot, { sheet });
  const part = planSheet(cx, sheet);
  checkSheet(part, 'place');
  assert.ok(part !== null);
  const name = cx.names.players.get(playerId);
  assert.ok(plain(part).startsWith(`Place ${name}`) && plain(part).includes(L.placeHint));
  for (const cube of snapshot.cubes) {
    assert.ok(new RegExp(`data-act="${A.placeAt}" data-player="${playerId}" data-cube="${cube.id}" aria-pressed="false" aria-label="${L.placeAt}: `).test(part.html));
    assert.ok(new RegExp(`data-act="${A.featureAt}" data-player="${playerId}" data-cube="${cube.id}" aria-pressed="false" aria-label="${L.featureAt}: `).test(part.html));
  }
  assert.ok(!actsIn(part).includes(A.placeClear) && !actsIn(part).includes(A.featureClear));

  const cube = snapshot.cubes[1];
  const placed = withFlight('rankings-in', (item) => ({ ...item, locks: [{ playerId, cubeId: cube.id }] }));
  const second = planSheet(cxOf(placed, { sheet }), sheet);
  checkSheet(second, 'place, placed');
  assert.ok(second !== null && plain(second).includes(`${name} is placed at ${cube.name}.`));
  assert.ok(new RegExp(`data-act="${A.placeAt}" data-player="${playerId}" data-cube="${cube.id}" aria-pressed="true"`).test(second.html));
  assert.ok(has(second, A.placeClear, `data-player="${playerId}"`));

  const featured = withFlight('rankings-in', (item) => ({ ...item, featured: { playerId, cubeId: cube.id } }));
  const third = planSheet(cxOf(featured, { sheet }), sheet);
  checkSheet(third, 'place, featured');
  assert.ok(third !== null && plain(third).includes(`${name} is featured at pod 1 with ${cube.name}.`) && has(third, A.featureClear));

  // A Cube the player marked to avoid says so, in words.
  const avoider = flight.input?.players.find((player) => (player.ballot?.avoid.length ?? 0) > 0);
  assert.ok(avoider !== undefined, 'the recording has an avoid mark');
  const fourth = planSheet(cx, { kind: 'place', flightId: flight.id, playerId: avoider.id });
  assert.equal((fourth?.html.match(/dr-h-plan-rank--avoid/g) ?? []).length, avoider.ballot?.avoid.length);

  const stranger = planSheet(cx, { kind: 'place', flightId: flight.id, playerId: '999' });
  checkSheet(stranger, 'place, not in the seating');
  assert.deepEqual(actsIn(stranger), [A.closeSheet]);
});

test('the seat sheet: the reason, then moves, trades and the two ways out of a pod, for that player only', () => {
  const snapshot = moment('found-plan').views.host;
  const flight = planFlight(snapshot);
  const base = cxOf(snapshot);
  const review = base.model.review;
  assert.ok(review !== null && review !== undefined && review.ok && flight.proposal !== null);
  const playerId = review.seating.tables[0].seats[2];
  const sheet: HostSheet = { kind: 'seat', flightId: flight.id, playerId };
  const cx = cxOf(snapshot, { sheet, tools: { player: playerId } });
  const part = planSheet(cx, sheet);
  checkSheet(part, 'seat');
  assert.ok(part !== null);
  const text = plain(part);
  const row = review.check.rows.find((item) => item.playerId === playerId);
  assert.ok(row !== undefined);
  assert.ok(text.startsWith(`${cx.names.players.get(playerId)} Pod 1, seat 3, ${cx.names.cubes.get(row.cubeId)}.`));
  const why = reasonText(row, cx.names, { tables: review.check.totals.tables, players: flight.proposal.staged.totals.players, lineupBy: review.check.lineupBy }).host;
  assert.ok(part.html.includes('<section class="dr-h-why">') && text.includes(why), "the engine's sentence for a host");
  const tools = cx.model.seatTools;
  assert.ok(tools !== null && tools !== undefined);
  const moves = [...part.html.matchAll(new RegExp(`data-act="${A.seatMove}" data-player="${playerId}" data-value="(\\d+)"`, 'g'))].map((m) => Number(m[1]));
  assert.deepEqual(moves, tools.moves.map((move) => move.table), 'one row a pod, best first');
  assert.ok(text.includes(`Move to pod 2, ${cx.names.cubes.get(review.seating.tables[1].cubeId)}`));
  const swaps = [...part.html.matchAll(new RegExp(`data-act="${A.seatSwap}" data-id="([^"]+)" data-player="${playerId}"`, 'g'))].map((m) => m[1]);
  assert.deepEqual(swaps, tools.swaps.slice(0, 12).map((swap) => swap.with));
  assert.ok(swaps.length > 0 && text.includes(L.swapsHead) && text.includes('would get'));
  assert.ok(has(part, A.seatUnseat, `data-player="${playerId}"`) && has(part, A.seatRemove, `data-player="${playerId}"`));
  assert.ok(!actsIn(part).includes(A.seatMoveYes) && !actsIn(part).includes(A.seatAdd), 'a move is confirmed on its own sheet');

  // Before the tools are worked out, and with another player's tools, the sheet waits.
  for (const other of [cxOf(snapshot, { sheet }), cxOf(snapshot, { sheet, tools: { player: review.seating.tables[0].seats[0] } })]) {
    const waiting = planSheet(other, sheet);
    checkSheet(waiting, 'seat, no tools yet');
    assert.ok(waiting !== null && plain(waiting).includes(L.toolsWorking));
    assert.ok(!actsIn(waiting).includes(A.seatMove) && !actsIn(waiting).includes(A.seatSwap));
  }
  const gone = planSheet(cx, { kind: 'seat', flightId: flight.id, playerId: '999' });
  checkSheet(gone, 'seat, a player who is gone');
  assert.deepEqual(actsIn(gone), [A.closeSheet]);
  const fired = planSheet(cxOf(snapshot, { bare: true }), sheet);
  checkSheet(fired, 'seat, no review');
  assert.ok(fired !== null && plain(fired).includes(L.changed));
});

test('the seat sheet for a player with no seat, and for one who joined after the plan', () => {
  const snapshot = edited('found-plan-stale', (seating) => [{ kind: 'unseat', playerId: seating.tables[0].seats[0] }]);
  const flight = planFlight(snapshot);
  const review = cxOf(snapshot).model.review;
  assert.ok(review !== null && review !== undefined && review.ok);
  const unseated = review.seating.unseated[0];
  const sheet: HostSheet = { kind: 'seat', flightId: flight.id, playerId: unseated };
  const cx = cxOf(snapshot, { sheet, tools: { player: unseated } });
  const part = planSheet(cx, sheet);
  checkSheet(part, 'seat, no seat');
  assert.ok(part !== null);
  assert.ok(plain(part).includes(`${cx.names.players.get(unseated)} has no seat in this plan.`) && plain(part).includes('Seat at a pod'));
  assert.equal(actsIn(part).filter((act) => act === A.seatMove).length, review.seating.tables.length, 'any pod');
  assert.ok(!actsIn(part).includes(A.seatUnseat) && has(part, A.seatRemove), 'no seat to take off, but they can leave the plan');

  const joined = review.waiting[0];
  const sheet2: HostSheet = { kind: 'seat', flightId: flight.id, playerId: joined };
  const cx2 = cxOf(snapshot, { sheet: sheet2, tools: { player: joined } });
  const part2 = planSheet(cx2, sheet2);
  checkSheet(part2, 'seat, joined after');
  assert.ok(part2 !== null && plain(part2).includes(`${cx2.names.players.get(joined)} joined after this plan was made.`));
  assert.equal(actsIn(part2).filter((act) => act === A.seatMove).length, review.seating.tables.length);
  assert.ok(!actsIn(part2).includes(A.seatUnseat) && !actsIn(part2).includes(A.seatRemove), 'the plan does not name them yet');
});

test('the move sheet says what the move does before it is made', () => {
  const snapshot = moment('found-plan-stale').views.host;
  const flight = planFlight(snapshot);
  const review = cxOf(snapshot).model.review;
  assert.ok(review !== null && review !== undefined && review.ok);
  const playerId = review.seating.tables[0].seats[0];
  const sheet: HostSheet = { kind: 'seat-move', flightId: flight.id, playerId, table: 2 };
  const cx = cxOf(snapshot, { sheet, tools: { move: [playerId, 2] } });
  const part = planSheet(cx, sheet);
  checkSheet(part, 'seat-move');
  assert.ok(part !== null);
  const text = plain(part);
  const move = cx.model.moveCheck;
  assert.ok(move !== null && move !== undefined && move.ok && move.totalsAfter !== null);
  assert.ok(text.startsWith(`Move ${cx.names.players.get(playerId)} to pod 2?`));
  assert.ok(text.includes(`Now: pod 1, ${cx.names.cubes.get(review.seating.tables[0].cubeId)}, `) && text.includes(`After: pod 2, ${cx.names.cubes.get(review.seating.tables[1].cubeId)}, `));
  assert.ok(text.includes(`Pods would then hold ${move.sizesAfter.join(' and ')} players.`));
  assert.ok(text.includes(summaryText(move.totalsAfter)));
  for (const code of move.warnings) assert.ok(text.includes(checkText({ code }, cx.names)), `the warning ${code} in words`);
  assert.ok(move.warnings.length > 0, 'the recording gives this move a warning');
  assert.ok(new RegExp(`data-act="${A.seatOpen}" data-player="${playerId}" autofocus>${L.back}<`).test(part.html), 'Back to the seat sheet holds the focus');
  assert.ok(has(part, A.seatMoveYes, `data-player="${playerId}" data-value="2"`));
  assert.ok(!actsIn(part).includes(A.seatAdd));

  // A player who joined after the plan is added, then seated: the yes button says so to the controller.
  const joined = review.waiting[0];
  const sheet2: HostSheet = { kind: 'seat-move', flightId: flight.id, playerId: joined, table: 1 };
  const part2 = planSheet(cxOf(snapshot, { sheet: sheet2, tools: { move: [joined, 1] } }), sheet2);
  checkSheet(part2, 'seat-move, joined after');
  assert.ok(part2 !== null && plain(part2).includes('Now: no seat.'));
  assert.ok(has(part2, A.seatAdd, `data-player="${joined}" data-value="1"`) && !actsIn(part2).includes(A.seatMoveYes));

  // The pod they already sit at, a pod that is not there, and a check that is not worked out yet: only ways back.
  const same: HostSheet = { kind: 'seat-move', flightId: flight.id, playerId, table: 1 };
  const part3 = planSheet(cxOf(snapshot, { sheet: same, tools: { move: [playerId, 1] } }), same);
  checkSheet(part3, 'seat-move, same pod');
  assert.ok(part3 !== null && plain(part3).includes(L.moveBlocked) && plain(part3).includes(checkText({ code: 'same-table' }, cx.names)));
  assert.deepEqual(actsIn(part3), [A.seatOpen, A.closeSheet]);
  const nowhere: HostSheet = { kind: 'seat-move', flightId: flight.id, playerId, table: 9 };
  const part4 = planSheet(cxOf(snapshot, { sheet: nowhere }), nowhere);
  checkSheet(part4, 'seat-move, no such pod');
  assert.deepEqual(actsIn(part4), [A.seatOpen, A.closeSheet]);
  const part5 = planSheet(cxOf(snapshot, { sheet }), sheet);
  checkSheet(part5, 'seat-move, not worked out');
  assert.ok(part5 !== null && plain(part5).includes(L.moveWorking));
  assert.deepEqual(actsIn(part5), [A.seatOpen, A.closeSheet]);
});

test('the pod sheet: add someone, change the Cube, swap with a pod, remove the pod', () => {
  const snapshot = moment('found-plan-stale').views.host;
  const flight = planFlight(snapshot);
  const review = cxOf(snapshot).model.review;
  assert.ok(review !== null && review !== undefined && review.ok);
  const sheet: HostSheet = { kind: 'table', flightId: flight.id, table: 2 };
  const cx = cxOf(snapshot, { sheet, tools: { table: 2 } });
  const part = planSheet(cx, sheet);
  checkSheet(part, 'table');
  assert.ok(part !== null);
  const text = plain(part);
  assert.ok(text.startsWith(`Pod 2, ${cx.names.cubes.get(review.seating.tables[1].cubeId)}`));
  const tools = cx.model.tableTools;
  assert.ok(tools !== null && tools !== undefined && tools.adds.length > 0);
  const adds = [...part.html.matchAll(new RegExp(`data-act="${A.seatAdd}" data-player="([^"]+)" data-value="2"`, 'g'))].map((m) => m[1]);
  assert.deepEqual(adds, tools.adds.slice(0, 20).map((add) => add.player));
  assert.ok(text.includes(`${cx.names.players.get(review.waiting[0])} Joined after this plan.`), 'the player who joined leads the list');
  assert.ok(text.includes('From pod 1.'));
  const spare = snapshot.cubes.filter((cube) => !review.seating.tables.some((table) => table.cubeId === cube.id));
  assert.deepEqual([...part.html.matchAll(new RegExp(`data-act="${A.tableCube}" data-cube="([^"]+)" data-value="2"`, 'g'))].map((m) => m[1]), spare.map((cube) => cube.id));
  assert.ok(text.includes(`Use ${spare[0].name}`));
  assert.ok(new RegExp(`data-act="${A.tableSwap}" data-id="1" data-value="2"`).test(part.html) && text.includes(L.swapHint));
  assert.ok(has(part, A.tableRemove, 'data-value="2"'));
  assert.ok(!actsIn(part).includes(A.tableRemoveYes), 'removing a pod is asked first');

  const waiting = planSheet(cxOf(snapshot, { sheet }), sheet);
  checkSheet(waiting, 'table, no tools yet');
  assert.ok(waiting !== null && plain(waiting).includes(L.toolsWorking) && !actsIn(waiting).includes(A.seatAdd));
  const nowhere = planSheet(cx, { kind: 'table', flightId: flight.id, table: 9 });
  checkSheet(nowhere, 'table, no such pod');
  assert.deepEqual(actsIn(nowhere), [A.closeSheet]);

  // With every Cube at a pod there is no Cube to change to.
  const full = edited('found-plan', () => [{ kind: 'add-table', cubeId: spare[0].id }]);
  const three: HostSheet = { kind: 'table', flightId: flight.id, table: 3 };
  const part2 = planSheet(cxOf(full, { sheet: three, tools: { table: 3 } }), three);
  checkSheet(part2, 'table, no spare Cube');
  assert.ok(part2 !== null && plain(part2).includes(L.cubeNone) && plain(part2).includes('0 players.'));
  assert.equal(actsIn(part2).filter((act) => act === A.tableSwap).length, 2);
  const review2 = planReviewPart(cxOf(full), planFlight(full));
  check(review2, 'an empty pod');
  assert.ok(plain(review2).includes(L.emptyPod) && !actsIn(review2).includes(A.tableAdd));
});

test('removing a pod is confirmed in words that say where its players go', () => {
  const cx = cxOf(moment('found-plan').views.host);
  const words = planConfirm(cx, A.tableRemoveYes, { value: '2' });
  assert.deepEqual(words, { head: 'Remove pod 2?', body: 'Its 6 players stay in the seat plan with no seat. The other pods are numbered again.', yes: L.removePod });
  assert.equal(planConfirm(cx, A.tableRemoveYes, { value: '9' })?.head, 'Remove pod 9?');
  assert.equal(planConfirm(cx, A.tableRemoveYes, {})?.head, 'Remove this pod?');
  assert.equal(planConfirm(cx, A.fireYes, { value: '2' }), null, 'only its own act');
  assert.equal(planConfirm(cx, A.tableRemove, { value: '2' }), null);
});

test('the player sheet gets its place rows only while seats are being planned', () => {
  const snapshot = moment('rankings-in').views.host;
  const cx = cxOf(snapshot);
  const flight = planFlight(snapshot);
  const playerId = flight.entries[0].playerId;
  const rows = placeMenuItems(cx, playerId);
  check(rows, 'place rows');
  assert.deepEqual(actsIn(rows), [A.placeOpen]);
  assert.ok(rows !== null && plain(rows) === L.placeItem && /class="dr-h-menu__item"/.test(rows.html));
  const placed = withFlight('rankings-in', (item) => ({ ...item, locks: [{ playerId, cubeId: snapshot.cubes[0].id }], featured: { playerId, cubeId: snapshot.cubes[0].id } }));
  const more = placeMenuItems(cxOf(placed), playerId);
  check(more, 'place rows, placed and featured');
  assert.deepEqual(actsIn(more), [A.placeOpen, A.placeClear, A.featureClear]);
  assert.ok(has(placeMenuItems(cxOf(moment('found-plan').views.host), playerId), A.placeOpen), 'with a stored plan too');
  assert.equal(placeMenuItems(cx, '999'), null, 'not for a player outside the seating');
  assert.equal(placeMenuItems(cxOf(snapshot, { live: false }), playerId), null);
  const seated = moment('seated').views.host;
  assert.ok(seated.host !== null && seated.host !== undefined);
  const out = { ...cx, snap: seated, host: seated.host };
  assert.equal(placeMenuItems(out, playerId), null, 'not once seats are out');
});

test('sheets of a flight that is gone or fired say so and only close', () => {
  const cx = cxOf(moment('found-plan').views.host);
  const sheets: HostSheet[] = [
    { kind: 'lineup', flightId: 'nope' },
    { kind: 'place', flightId: 'nope', playerId: '1' },
    { kind: 'seat', flightId: 'nope', playerId: '1' },
    { kind: 'seat-move', flightId: 'nope', playerId: '1', table: 1 },
    { kind: 'table', flightId: 'nope', table: 1 },
  ];
  for (const sheet of sheets) {
    const part = planSheet(cx, sheet);
    checkSheet(part, `${sheet.kind}, no flight`);
    assert.deepEqual(actsIn(part), [A.closeSheet]);
  }
  assert.equal(planSheet(cx, { kind: 'link' }), null, 'another sheet is not ours');
  assert.equal(planSheet(cx, { kind: 'player', playerId: '1' }), null);
});

test('hostile names come out inert in every plan view and sheet', () => {
  for (const name of ['rankings-in', 'found-plan', 'found-plan-stale']) {
    const base = structuredClone(moment(name).views.host);
    const mid = name === 'rankings-in' ? withFlight(name, (item) => ({ ...item, lineup: [base.cubes[0].id], locks: [{ playerId: item.entries[0].playerId, cubeId: base.cubes[0].id }], featured: { playerId: item.entries[1].playerId, cubeId: base.cubes[0].id } })) : base;
    const snapshot = poisonNames(mid);
    const flight = planFlight(snapshot);
    const first = flight.entries[0].playerId;
    const cx = cxOf(snapshot, { ui: { lineup: [snapshot.cubes[0].id] }, tools: flight.status === 'staged' ? { player: first, table: 1, move: [first, 2] } : {} });
    const views: [string, Safe | null][] = [
      ['open extras', planOpenExtras(cx, flight)],
      ['review', planReviewPart(cx, flight)],
      ['fire extras', fireSheetExtras(cx, flight)],
      ['place rows', placeMenuItems(cx, first)],
      ['lineup', planSheet(cx, { kind: 'lineup', flightId: flight.id })],
      ['place', planSheet(cx, { kind: 'place', flightId: flight.id, playerId: first })],
      ['seat', planSheet(cx, { kind: 'seat', flightId: flight.id, playerId: first })],
      ['seat-move', planSheet(cx, { kind: 'seat-move', flightId: flight.id, playerId: first, table: 2 })],
      ['table', planSheet(cx, { kind: 'table', flightId: flight.id, table: 1 })],
    ];
    let named = 0;
    for (const [what, view] of views) {
      check(view, `${name} ${what}, poisoned`, true);
      if (view !== null && view.html.includes('&lt;script&gt;')) named += 1;
    }
    assert.ok(named >= 4, `${name}: the hostile names are on the page as text (${named} views)`);
    const confirm = planConfirm(cx, A.tableRemoveYes, { value: POISON_MARK });
    assert.ok(confirm !== null && !confirm.head.includes('<'), 'a hostile pod number is not echoed');
  }
});
