// The views of the Seats tab past the M1 preview (M2, plan lane): the vote chart, the other lineups, "Change the
// plan", the review of a stored seat plan (blocks, warnings, the stale banner, pod cards with rank badges) and the
// sheets `lineup`, `place`, `seat`, `seat-move` and `table`. Pure: one context in, escaped HTML out. Nothing here
// writes a `style` or an `on...` attribute, and every control carries a `data-act`. Host pages only (rule R10).
// Spec: docs/drafts/PAGES.md sections 4.5 and 15.
import { DRAFTS_ENGINE_VERSION } from '../shared.ts';
import type { HostFlightView } from '../shared.ts';
import type { AddOption, Alternative, CubeId, CubeTally, MoveOption, PlayerId, SeatRow, StagingTotals, SwapOption } from '../types.ts';
import { noteText, ordinal, reasonText, summaryText } from '../words.ts';
import { HOST_ACT } from './acts.ts';
import type { HostAct } from './acts.ts';
import { lineupTry, planChanges, planKeptKey } from './host-plan.ts';
import type { PlanReview } from './host-plan.ts';
import { checkText, hostMessageFor, listText } from './host-text.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import type { HostSheet } from './model.ts';
import { ALERT_ICON, argAttrs, button, closeButton, count, cubeName, menuItem, openFlight, playerName, sheetHead, warn } from './render-host-kit.ts';
import type { ConfirmWords, HostCx } from './render-host-kit.ts';

/** The plan views' own labels. */
export const PLAN_LABEL = {
  votesHead: 'The vote',
  runs: 'Runs',
  sitsOut: 'Sits out',
  preset: 'Set by a host',
  altsHead: 'Other lineups',
  altFewer: 'A lineup with fewer avoided seats',
  altRunnerUp: 'The next Cube in the vote',
  useFewer: 'Use the lineup with fewer avoided seats',
  useLineup: 'Use this lineup',
  changeHead: 'Change the plan',
  pickCubes: 'Pick the Cubes that run',
  letVote: 'Let the vote choose',
  votePicks: 'The vote picks the Cubes that run.',
  placeHow: 'To place or feature a player, tap their name on the Players tab.',
  clear: 'Clear',
  planSeats: 'Plan seats',
  planSeatsHint: 'Plan seats stores the seat plan, so you can check it and change it before anyone sees a seat.',
  reviewHead: 'The seat plan',
  working: 'Working out the seat plan.',
  blocksHead: 'Fix these before seats go out',
  warningsHead: 'Worth a look',
  staleLead: 'Players or rankings changed since this plan',
  staleOther: 'Players, rankings or settings changed since this plan was made.',
  planAgain: 'Plan again',
  keepPlan: 'Keep this plan',
  kept: 'This plan is older than the latest players and rankings. You chose to keep it.',
  old: 'This seat plan was made by another version of the drafts tool. Plan again to make a fresh one.',
  seatEveryone: 'Seat everyone',
  backToOpen: 'Back to open',
  blockedHint: 'Seat everyone works once the list above is empty.',
  emptyPod: 'Nobody sits here yet.',
  noSeatHead: 'No seat yet',
  noSeatHint: 'Tap a player to give them a seat.',
  joinedHead: 'Joined after this plan',
  joinedHint: 'Tap a player to add them to a pod, or plan again to seat everyone afresh.',
  addPodHead: 'Add a pod',
  lineupHead: 'Pick the Cubes that run',
  lineupHint: 'Tap the Cubes in pod order. Each Cube you pick gets one pod.',
  lineupNone: 'Pick at least one Cube.',
  lineupSave: 'Use these Cubes',
  placeHint: 'A placed player sits at that Cube, whatever they ranked. A featured player gets pod 1, seat 1.',
  placeAt: 'Place here',
  featureAt: 'Feature here',
  unplace: 'Take the placing back',
  unfeature: 'Stop featuring',
  placeItem: 'Place at a Cube',
  toolsWorking: 'Working out the choices.',
  movesHead: 'Move to another pod',
  swapsHead: 'Trade seats with',
  swapsMore: 'The 12 best trades are shown.',
  unseat: 'Take off the pod',
  removeFromPlan: 'Remove from the plan',
  moveWorking: 'Working out the move.',
  moveBlocked: 'That move cannot be made.',
  move: 'Move',
  back: 'Back',
  addsHead: 'Add someone',
  addsNone: 'Nobody can be added to this pod.',
  addsMore: 'The first 20 players are shown.',
  cubeHead: "Change this pod's Cube",
  cubeNone: 'Every Cube on offer is at a pod.',
  swapHead: 'Swap with another pod',
  swapHint: 'The two pods trade numbers. Players and Cubes stay together.',
  removePod: 'Remove this pod',
  changed: 'The seat plan changed. Close this and look again.',
  seatsOut: 'Seats are out, so that can no longer change.',
  cancel: 'Cancel',
  close: 'Close',
  fireStale: 'Plan again to seat from the latest players and rankings.',
} as const;

const L = PLAN_LABEL;
const A = HOST_ACT;
const SWAPS_SHOWN = 12;
const ADDS_SHOWN = 20;

// ---------- small pieces ----------

/** 'first choice', 'second choice', '4th choice', 'not ranked'. */
function rankWords(rank: number): string {
  return rank > 0 ? `${ordinal(rank)} choice` : 'not ranked';
}

/** The badge beside one seat: text first, the color only repeats it. */
function rankBadge(row: SeatRow | null): Safe | null {
  if (row === null) return null;
  if (row.avoided) return html`<span class="dr-h-plan-rank dr-h-plan-rank--avoid">${ALERT_ICON}avoids</span>`;
  if (row.rank === 1) return html`<span class="dr-h-plan-rank dr-h-plan-rank--first">first choice</span>`;
  if (row.rank > 1) return html`<span class="dr-h-plan-rank">${rankWords(row.rank)}</span>`;
  const none = row.reason.code === 'no-ballot' || row.reason.code === 'no-ranking';
  return html`<span class="dr-h-plan-rank dr-h-plan-rank--none">${none ? 'ranked nothing' : 'not ranked'}</span>`;
}

/** One row of a choice list: a title, a quieter second line, and the act. */
function option(act: HostAct, title: string, detail: string, args: Record<string, string>): Safe {
  return html`<button type="button" class="dr-h-menu__item dr-h-plan-opt" data-act="${act}"${argAttrs(args)}><span class="dr-h-plan-opt__text"><span class="dr-h-plan-opt__title">${title}</span>${
    detail === '' ? null : html`<span class="dr-h-plan-opt__detail">${detail}</span>`
  }</span></button>`;
}

/** A list of seat checks: `block` draws the list that stops Seat everyone, otherwise the amber list. */
function problemList(head: string, lines: readonly string[], block: boolean): Safe | null {
  if (lines.length === 0) return null;
  return html`<div class="${block ? 'dr-h-plan-problems dr-h-plan-problems--block' : 'dr-h-plan-problems'}"><h4 class="dr-h-plan-problems__head">${ALERT_ICON}<span>${head}</span></h4><ul class="dr-h-plan-problems__list" role="list">${lines.map(
    (line) => html`<li>${line}</li>`,
  )}</ul></div>`;
}

function flightOf(cx: HostCx, flightId: string): HostFlightView | null {
  return cx.host.flights.find((item) => item.id === flightId) ?? null;
}

const planning = (flight: HostFlightView | null): flight is HostFlightView => flight !== null && (flight.status === 'open' || flight.status === 'staged');

/** The review of this flight, when the model holds one that is ok. */
function okReview(cx: HostCx, flight: HostFlightView | null): Extract<PlanReview, { ok: true }> | null {
  const review = cx.model.review ?? null;
  if (flight === null || flight.status !== 'staged' || review === null || !review.ok) return null;
  return review;
}

function closeOnly(head: string, words: string): Safe {
  return html`${sheetHead(head)}<p>${words}</p><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
}

// ---------- open flight: the vote, the other lineups, Change the plan ----------

function voteChart(cx: HostCx, tallies: readonly CubeTally[]): Safe | null {
  if (tallies.length === 0) return null;
  const total = (tally: CubeTally): number => tally.byRank.reduce((sum, n) => sum + n, 0);
  const scale = Math.max(1, ...tallies.map(total));
  const width = (n: number): string => String(Math.round((Math.max(0, n) * 1000) / scale) / 10);
  return html`<section class="dr-h-plan-votes"><h4 class="dr-h-sub">${L.votesHead}</h4><ul class="dr-h-plan-chart" role="list">${tallies.map((tally) => {
    const first = tally.byRank[0] ?? 0;
    const all = total(tally);
    const facts = [count(first, 'first choice', 'first choices'), `ranked by ${all}`];
    if (tally.avoids > 0) facts.push(count(tally.avoids, 'avoid mark', 'avoid marks'));
    return html`<li class="dr-h-plan-chart__row"><span class="dr-h-plan-chart__top"><span class="dr-h-plan-chart__name">${cubeName(cx.names, tally.cubeId)}</span>${
      tally.runs ? html`<span class="dr-chip dr-chip--live">${L.runs}</span>` : html`<span class="dr-chip dr-chip--closed">${L.sitsOut}</span>`
    }${tally.preset ? html`<span class="dr-chip">${L.preset}</span>` : null}</span><svg class="dr-h-plan-bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="dr-h-plan-bar__all" x="0" y="0" width="${width(all)}" height="6"/><rect class="dr-h-plan-bar__first" x="0" y="0" width="${width(first)}" height="6"/></svg><span class="dr-h-plan-chart__facts">${facts.join(', ')}.${
      tally.avoids > 0 ? html` <span class="dr-h-plan-chart__avoid">${ALERT_ICON}</span>` : null
    }</span></li>`;
  })}</ul></section>`;
}

function priceWords(price: { first: number; avoided: number; unranked: number }): string {
  return `${count(price.first, 'first choice', 'first choices')}, ${price.avoided} at a Cube they marked to avoid, ${price.unranked} at a Cube they did not rank.`;
}

function altCard(cx: HostCx, flight: HostFlightView, alt: Alternative, index: number, now: StagingTotals | null): Safe {
  const fewer = alt.kind === 'fewer-avoids';
  const names = (ids: readonly CubeId[]): string => listText(ids.map((id) => cubeName(cx.names, id)));
  const what = alt.in.length > 0 && alt.out.length > 0 ? `${names(alt.in)} in place of ${names(alt.out)}.` : `${names(alt.lineup)}.`;
  return html`<article class="dr-h-plan-alt"><h4 class="dr-h-plan-alt__head">${fewer ? L.altFewer : L.altRunnerUp}</h4><p class="dr-h-plan-alt__what">${what}</p><p class="dr-h-plan-alt__price">${priceWords(alt.price)}</p>${
    now === null ? null : html`<p class="dr-hint">Now: ${priceWords({ first: now.first, avoided: now.avoided, unranked: now.unranked })}</p>`
  }${cx.live ? html`<p class="dr-h-actions">${button(A.useLineup, fewer ? L.useFewer : L.useLineup, { id: flight.id, value: String(index) })}</p>` : null}</article>`;
}

/** Who a host placed and who is featured, each with Clear. */
function placedList(cx: HostCx, flight: HostFlightView): Safe | null {
  const rows: Safe[] = [];
  const featured = flight.featured;
  if (featured !== null && featured !== undefined) {
    rows.push(
      html`<li class="dr-h-plan-placed__row"><span>${playerName(cx.names, featured.playerId)} is featured at pod 1 with ${cubeName(cx.names, featured.cubeId)}.</span>${
        cx.live ? html`<button type="button" class="dr-quiet dr-h-plan-tap" data-act="${A.featureClear}" aria-label="${L.unfeature}: ${playerName(cx.names, featured.playerId)}">${L.clear}</button>` : null
      }</li>`,
    );
  }
  for (const lock of flight.locks ?? []) {
    rows.push(
      html`<li class="dr-h-plan-placed__row"><span>${playerName(cx.names, lock.playerId)} is placed at ${cubeName(cx.names, lock.cubeId)}.</span>${
        cx.live ? html`<button type="button" class="dr-quiet dr-h-plan-tap" data-act="${A.placeClear}" data-player="${lock.playerId}" aria-label="${L.unplace}: ${playerName(cx.names, lock.playerId)}">${L.clear}</button>` : null
      }</li>`,
    );
  }
  return rows.length === 0 ? null : html`<ul class="dr-h-plan-placed" role="list">${rows}</ul>`;
}

function changePlan(cx: HostCx, flight: HostFlightView, withStage: boolean): Safe | null {
  if (!cx.live) return null;
  const picked = flight.lineup !== null && flight.lineup !== undefined && flight.lineup.length > 0;
  const line = picked ? `You picked the Cubes that run: ${listText((flight.lineup ?? []).map((id) => cubeName(cx.names, id)))}.` : L.votePicks;
  const preview = cx.model.preview ?? null;
  const canStage = preview !== null && preview.ok;
  return html`<section class="dr-h-plan-change"><h4 class="dr-h-sub">${L.changeHead}</h4><p class="dr-h-plan-change__line">${line}</p><p class="dr-h-actions">${button(A.lineupOpen, L.pickCubes, { id: flight.id })}${
    picked ? button(A.lineupAuto, L.letVote, { id: flight.id }, 'quiet') : null
  }</p>${placedList(cx, flight)}<p class="dr-hint">${L.placeHow}</p>${
    withStage
      ? html`<p class="dr-h-actions"><button type="button" class="button button--ghost" data-act="${A.stage}" data-id="${flight.id}"${canStage ? null : raw(' aria-disabled="true"')}>${L.planSeats}</button></p><p class="dr-hint">${L.planSeatsHint}</p>`
      : null
  }</section>`;
}

/** Under the pod count on an open flight: the vote chart, the lineup cards and "Change the plan". Reads `cx.model.extras`. */
export function planOpenExtras(cx: HostCx, flight: HostFlightView): Safe | null {
  if (flight === null || flight === undefined || flight.status !== 'open') return null;
  const extras = cx.model.extras ?? null;
  const preview = cx.model.preview ?? null;
  const now = preview !== null && preview.ok ? preview.result.totals : null;
  const chart = extras === null ? null : voteChart(cx, extras.tallies);
  const alts =
    extras === null || extras.alternatives.length === 0
      ? null
      : html`<section class="dr-h-plan-alts"><h4 class="dr-h-sub">${L.altsHead}</h4>${extras.alternatives.map((alt, index) => altCard(cx, flight, alt, index, now))}</section>`;
  const change = changePlan(cx, flight, true);
  if (chart === null && alts === null && change === null) return null;
  return html`<div class="dr-h-plan-extras dr-stack">${chart}${alts}${change}</div>`;
}

// ---------- staged flight: the review ----------

function staleBanner(cx: HostCx, flight: HostFlightView, review: Extract<PlanReview, { ok: true }>): Safe | null {
  if (flight.stale !== true) return null;
  if ((cx.model.ui.planKept ?? null) === planKeptKey(flight)) return html`<p class="dr-hint dr-h-plan-kept">${L.kept}</p>`;
  const changes = planChanges(flight, review);
  const said: string[] = [];
  if (changes.joined.length > 0) said.push(`${listText(changes.joined.map((id) => playerName(cx.names, id)))} joined`);
  if (changes.left > 0) said.push(`${count(changes.left, 'player', 'players')} left`);
  if (changes.reranked.length > 0) said.push(`${listText(changes.reranked.map((id) => playerName(cx.names, id)))} changed a ranking`);
  const lead = said.length === 0 ? L.staleOther : `${L.staleLead}: ${said.join(', ')}.`;
  const moved = review.fresh === null ? '' : review.changes.length === 0 ? ' Planning again would move nobody.' : ` Planning again would move ${count(review.changes.length, 'player', 'players')}.`;
  return html`<div class="dr-h-plan-stale" role="status"><p class="dr-h-plan-stale__words">${ALERT_ICON}<span>${lead}${moved}</span></p>${
    cx.live ? html`<p class="dr-h-actions">${button(A.stage, L.planAgain, { id: flight.id })}${button(A.keepPlan, L.keepPlan, { id: flight.id }, 'quiet')}</p>` : null
  }</div>`;
}

function seatButton(cx: HostCx, playerId: PlayerId, seat: number | null, row: SeatRow | null): Safe {
  const name = playerName(cx.names, playerId);
  const inner = html`${seat === null ? null : html`<span class="dr-h-plan-seat__n">${seat}</span>`}<span class="dr-h-plan-seat__name">${name}</span>${rankBadge(row)}`;
  return cx.live ? html`<button type="button" class="dr-h-plan-seat" data-act="${A.seatOpen}" data-player="${playerId}">${inner}</button>` : html`<span class="dr-h-plan-seat">${inner}</span>`;
}

function podCards(cx: HostCx, review: Extract<PlanReview, { ok: true }>): Safe {
  const rowOf = new Map(review.check.rows.map((row) => [row.playerId, row] as const));
  return html`<div class="dr-h-tables">${review.seating.tables.map((table) => {
    const seats =
      table.seats.length === 0
        ? html`<p class="dr-h-empty">${L.emptyPod}</p>`
        : html`<ol class="dr-h-plan-seats" role="list">${table.seats.map((id, i) => html`<li>${seatButton(cx, id, i + 1, rowOf.get(id) ?? null)}</li>`)}</ol>`;
    return html`<article class="card dr-h-table dr-h-plan-pod"><h4 class="dr-h-table__head">Pod ${table.table} <span class="dr-h-table__cube">${cubeName(cx.names, table.cubeId)}, ${count(table.seats.length, 'player', 'players')}</span></h4>${seats}${
      cx.live ? html`<p class="dr-h-actions">${button(A.tableOpen, `Change pod ${table.table}`, { value: String(table.table) }, 'quiet')}</p>` : null
    }</article>`;
  })}</div>`;
}

function looseList(cx: HostCx, head: string, hint: string, ids: readonly PlayerId[]): Safe | null {
  if (ids.length === 0) return null;
  return html`<section class="card dr-stack dr-h-plan-loose"><h4 class="dr-h-sub">${head} <span class="dr-h-count">${ids.length}</span></h4><ul class="dr-h-plan-seats" role="list">${ids.map((id) => html`<li>${seatButton(cx, id, null, null)}</li>`)}</ul>${
    cx.live ? html`<p class="dr-hint">${hint}</p>` : null
  }</section>`;
}

function spareCubes(cx: HostCx, review: Extract<PlanReview, { ok: true }>): CubeId[] {
  const used = new Set(review.seating.tables.map((table) => table.cubeId));
  return cx.snap.cubes.map((cube) => cube.id).filter((id) => !used.has(id));
}

/** The whole review of a staged flight, in place of the M1 staged view. Reads `cx.model.review` and `cx.model.extras`. */
export function planReviewPart(cx: HostCx, flight: HostFlightView): Safe {
  const proposal = flight?.proposal ?? null;
  if (flight === null || flight === undefined || flight.status !== 'staged' || proposal === null) return html``;
  const id = { id: flight.id };
  const exits = cx.live ? html`<p class="dr-h-actions">${button(A.stage, L.planAgain, id)}${button(A.unstage, L.backToOpen, id, 'quiet')}</p>` : null;
  const card = (inner: Safe | null): Safe => html`<section class="card dr-stack dr-h-plan"><h3 class="dr-h-head">${L.reviewHead}${
    proposal.edits > 0 ? html` <span class="dr-h-count">${count(proposal.edits, 'change', 'changes')} by hand</span>` : null
  }</h3>${inner}</section>`;
  const frame = (inner: Safe | null): Safe => html`<div class="dr-h-plan-review dr-stack">${card(inner)}</div>`;
  // A plan another engine version made cannot be seated (409 `restage`): plan again, or go back to open.
  if (proposal.engine !== DRAFTS_ENGINE_VERSION) return frame(html`${warn(L.old)}${exits}`);
  const review = cx.model.review ?? null;
  if (review === null) return frame(html`<p class="dr-hint">${L.working}</p>${exits}`);
  if (!review.ok) {
    const known = review.error !== 'out-of-date';
    return frame(html`${warn(known ? hostMessageFor({ error: review.error, from: 'stage' }, cx.model.nowMs) : review.message)}${exits}`);
  }
  const blocks = review.check.blocks.map((item) => checkText(item, cx.names));
  // Players with no seat are named in their own list below, so the warning says it once without the names twice.
  const warnings = review.check.warnings.map((item) => checkText(item.code === 'unseated' ? { code: item.code } : item, cx.names));
  const notes = proposal.staged.notes
    .filter((item) => proposal.edits === 0 || item.code !== 'forced-avoid')
    .map((item) => noteText(item, cx.names))
    .filter((text) => text !== '');
  const blocked = blocks.length > 0;
  const actions = !cx.live
    ? null
    : html`<p class="dr-h-actions"><button type="button" class="button" data-act="${A.fire}" data-id="${flight.id}"${blocked ? raw(' aria-disabled="true"') : null}>${L.seatEveryone}</button>${button(A.stage, L.planAgain, id)}${button(
        A.unstage,
        L.backToOpen,
        id,
        'quiet',
      )}</p>${blocked ? html`<p class="dr-hint">${L.blockedHint}</p>` : null}`;
  const spare = spareCubes(cx, review);
  const addPod =
    !cx.live || spare.length === 0
      ? null
      : html`<section class="card dr-stack dr-h-plan-addpod"><h4 class="dr-h-sub">${L.addPodHead}</h4><p class="dr-h-actions">${spare.map((cubeId) => button(A.tableAdd, `Add a pod with ${cubeName(cx.names, cubeId)}`, { cube: cubeId }))}</p></section>`;
  const inFlight = new Set((flight.input?.players ?? []).map((player) => player.id));
  const unseated = review.seating.unseated.filter((playerId) => inFlight.has(playerId));
  const extras = cx.model.extras ?? null;
  const chart = extras === null ? null : voteChart(cx, extras.tallies);
  const head = card(
    html`<p class="dr-h-summary">${summaryText(review.check.totals)}</p>${notes.length === 0 ? null : html`<ul class="dr-h-notes">${notes.map((text) => html`<li>${text}</li>`)}</ul>`}${problemList(L.blocksHead, blocks, true)}${problemList(
      L.warningsHead,
      warnings,
      false,
    )}${staleBanner(cx, flight, review)}${actions}`,
  );
  return html`<div class="dr-h-plan-review dr-stack">${head}${podCards(cx, review)}${looseList(cx, L.noSeatHead, L.noSeatHint, unseated)}${looseList(cx, L.joinedHead, L.joinedHint, review.waiting)}${addPod}${
    chart === null && !cx.live ? null : html`<section class="card dr-stack dr-h-plan-more">${chart}${changePlan(cx, flight, false)}</section>`
  }</div>`;
}

// ---------- the player sheet's rows ----------

/** Menu rows for the M1 player sheet: place this player at a Cube, feature them, or take the placing back. */
export function placeMenuItems(cx: HostCx, playerId: PlayerId): Safe | null {
  if (!cx.live) return null;
  const flight = openFlight(cx.host);
  if (!planning(flight) || !flight.entries.some((entry) => entry.playerId === playerId)) return null;
  const lock = (flight.locks ?? []).find((item) => item.playerId === playerId) ?? null;
  const featured = flight.featured !== null && flight.featured !== undefined && flight.featured.playerId === playerId ? flight.featured : null;
  const label = featured !== null ? `Featured with ${cubeName(cx.names, featured.cubeId)}. Change` : lock !== null ? `Placed at ${cubeName(cx.names, lock.cubeId)}. Change` : L.placeItem;
  return html`${menuItem(A.placeOpen, label, { player: playerId })}${lock === null ? null : menuItem(A.placeClear, L.unplace, { player: playerId })}${featured === null ? null : menuItem(A.featureClear, L.unfeature)}`;
}

// ---------- sheets ----------

function lineupSheet(cx: HostCx, flight: HostFlightView): Safe {
  const offered = cx.snap.cubes.map((cube) => cube.id);
  const draft = (cx.model.ui.lineup ?? flight.lineup ?? []).filter((id, i, all) => offered.includes(id) && all.indexOf(id) === i);
  const tried = lineupTry(flight, draft);
  const pods = flight.podCount;
  const mismatch = pods !== null && pods !== undefined && draft.length > 0 && pods !== draft.length;
  const result =
    draft.length === 0
      ? html`<p class="dr-hint" role="status">${L.lineupNone}</p>`
      : tried === null
        ? null
        : tried.ok
          ? html`<p class="dr-h-summary" role="status">With ${count(tried.pods, 'pod', 'pods')}: ${summaryText(tried.totals)}</p>`
          : warn(tried.error === 'out-of-date' ? tried.message : hostMessageFor({ error: tried.error, from: 'stage' }, cx.model.nowMs));
  const ok = draft.length > 0 && (tried === null || tried.ok);
  const picked = flight.lineup !== null && flight.lineup !== undefined && flight.lineup.length > 0;
  return html`${sheetHead(L.lineupHead)}<p class="dr-hint">${L.lineupHint}</p><ul class="dr-h-plan-pick" role="list">${cx.snap.cubes.map((cube) => {
    const at = draft.indexOf(cube.id);
    return html`<li><button type="button" class="dr-h-plan-pick__btn" data-act="${A.lineupToggle}" data-cube="${cube.id}" aria-pressed="${at >= 0 ? 'true' : 'false'}"><span class="dr-h-plan-pick__name">${cube.name}</span><span class="dr-h-plan-pick__state">${
      at >= 0 ? `Pod ${at + 1}` : L.sitsOut
    }</span></button></li>`;
  })}</ul>${result}${mismatch ? html`<p class="dr-hint">Pods is set to ${pods}. Pick ${count(pods, 'Cube', 'Cubes')}, or set Pods to Auto.</p>` : null}<p class="dr-h-actions">${closeButton(L.cancel, true)}<button type="button" class="button button--ghost" data-act="${
    A.lineupSave
  }" data-id="${flight.id}"${ok ? null : raw(' aria-disabled="true"')}>${L.lineupSave}</button>${picked ? button(A.lineupAuto, L.letVote, { id: flight.id }, 'quiet') : null}</p>`;
}

function placeSheet(cx: HostCx, flight: HostFlightView, playerId: PlayerId): Safe {
  const name = playerName(cx.names, playerId);
  if (!flight.entries.some((entry) => entry.playerId === playerId)) return closeOnly(name, `${name} is not in this seating.`);
  const lock = (flight.locks ?? []).find((item) => item.playerId === playerId) ?? null;
  const featured = flight.featured !== null && flight.featured !== undefined && flight.featured.playerId === playerId ? flight.featured : null;
  const ballot = flight.input?.players.find((player) => player.id === playerId)?.ballot ?? null;
  const avoid = new Set(ballot?.avoid ?? []);
  const now =
    featured !== null
      ? `${name} is featured at pod 1 with ${cubeName(cx.names, featured.cubeId)}.`
      : lock !== null
        ? `${name} is placed at ${cubeName(cx.names, lock.cubeId)}.`
        : null;
  return html`${sheetHead(`Place ${name}`)}${now === null ? null : html`<p class="dr-h-plan-now">${now}</p>`}<p class="dr-hint">${L.placeHint}</p><ul class="dr-h-plan-place" role="list">${cx.snap.cubes.map((cube) => {
    const args = { player: playerId, cube: cube.id };
    const placedHere = lock !== null && lock.cubeId === cube.id;
    const featuredHere = featured !== null && featured.cubeId === cube.id;
    return html`<li class="dr-h-plan-place__row"><span class="dr-h-plan-place__who"><span class="dr-h-plan-place__name">${cube.name}</span>${
      avoid.has(cube.id) ? html`<span class="dr-h-plan-rank dr-h-plan-rank--avoid">${ALERT_ICON}avoids</span>` : null
    }</span><span class="dr-h-plan-place__acts"><button type="button" class="dr-h-chipbtn" data-act="${A.placeAt}"${argAttrs(args)} aria-pressed="${placedHere ? 'true' : 'false'}" aria-label="${L.placeAt}: ${cube.name}">${L.placeAt}</button><button type="button" class="dr-h-chipbtn" data-act="${
      A.featureAt
    }"${argAttrs(args)} aria-pressed="${featuredHere ? 'true' : 'false'}" aria-label="${L.featureAt}: ${cube.name}">${L.featureAt}</button></span></li>`;
  })}</ul><p class="dr-h-actions">${closeButton(L.close, true)}${lock === null ? null : button(A.placeClear, L.unplace, { player: playerId }, 'quiet')}${featured === null ? null : button(A.featureClear, L.unfeature, {}, 'quiet')}</p>`;
}

const moveWarnings = (cx: HostCx, codes: readonly string[]): string => codes.map((code) => checkText({ code }, cx.names)).join(' ');

function moveRow(cx: HostCx, playerId: PlayerId, move: MoveOption): Safe {
  const where = move.avoided ? 'a Cube they marked to avoid' : rankWords(move.rank);
  const detail = [`${where[0].toUpperCase()}${where.slice(1)}.`, moveWarnings(cx, move.warnings.filter((code) => code !== 'avoided'))].filter((text) => text !== '').join(' ');
  return option(A.seatMove, `Move to pod ${move.table}, ${cubeName(cx.names, move.cubeId)}`, detail, { player: playerId, value: String(move.table) });
}

function swapRow(cx: HostCx, playerId: PlayerId, swap: SwapOption): Safe {
  const name = playerName(cx.names, playerId);
  const other = playerName(cx.names, swap.with);
  const got = (rank: number): string => (rank > 0 ? `a ${rankWords(rank)}` : 'a Cube they did not rank');
  return option(A.seatSwap, `${other}, pod ${swap.table}`, `${name} would get ${got(swap.myRankThere)}. ${other} would get ${got(swap.theirRankHere)}.`, { player: playerId, id: swap.with });
}

function seatSheet(cx: HostCx, flight: HostFlightView, review: Extract<PlanReview, { ok: true }>, playerId: PlayerId): Safe {
  const name = playerName(cx.names, playerId);
  const table = review.seating.tables.find((item) => item.seats.includes(playerId)) ?? null;
  const unseated = table === null && review.seating.unseated.includes(playerId);
  const waiting = review.waiting.includes(playerId);
  if (table === null && !unseated && !waiting) return closeOnly(name, `${name} is no longer in this seat plan.`);
  const row = review.check.rows.find((item) => item.playerId === playerId) ?? null;
  const staged = flight.proposal?.staged.totals.players ?? review.check.totals.players;
  const where =
    table !== null
      ? `Pod ${table.table}, seat ${table.seats.indexOf(playerId) + 1}, ${cubeName(cx.names, table.cubeId)}.`
      : waiting
        ? `${name} joined after this plan was made.`
        : `${name} has no seat in this plan.`;
  const why = row === null ? null : html`<section class="dr-h-why"><p class="dr-h-plan-why">${reasonText(row, cx.names, { tables: review.check.totals.tables, players: staged, lineupBy: review.check.lineupBy }).host}</p></section>`;
  const tools = cx.model.seatTools ?? null;
  let choices: Safe | null = null;
  if (cx.live) {
    if (tools === null || tools.playerId !== playerId) {
      choices = html`<p class="dr-hint" role="status">${L.toolsWorking}</p>`;
    } else {
      const moves = tools.moves.length === 0 ? null : html`<h4 class="dr-h-sub">${table === null ? 'Seat at a pod' : L.movesHead}</h4><div class="dr-h-menu">${tools.moves.map((move) => moveRow(cx, playerId, move))}</div>`;
      const shown = tools.swaps.slice(0, SWAPS_SHOWN);
      const swaps =
        shown.length === 0
          ? null
          : html`<h4 class="dr-h-sub">${L.swapsHead}</h4><div class="dr-h-menu">${shown.map((swap) => swapRow(cx, playerId, swap))}</div>${tools.swaps.length > shown.length ? html`<p class="dr-hint">${L.swapsMore}</p>` : null}`;
      choices = html`${moves}${swaps}`;
    }
  }
  const args = { player: playerId };
  const last = !cx.live || waiting ? null : html`<div class="dr-h-menu">${table === null ? null : menuItem(A.seatUnseat, L.unseat, args)}${menuItem(A.seatRemove, L.removeFromPlan, args)}</div>`;
  return html`${sheetHead(name)}<p class="dr-h-plan-now">${where} ${rankBadge(row)}</p>${why}${choices}${last}<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
}

function seatMoveSheet(cx: HostCx, review: Extract<PlanReview, { ok: true }>, playerId: PlayerId, tableNumber: number): Safe {
  const name = playerName(cx.names, playerId);
  const target = review.seating.tables.find((item) => item.table === tableNumber) ?? null;
  const backArgs = { player: playerId };
  const back = html`${button(A.seatOpen, L.back, backArgs, 'ghost', true)}`;
  if (target === null) return html`${sheetHead(`Move ${name}`)}<p>${checkText({ code: 'unknown-table' }, cx.names)}</p><p class="dr-h-actions">${back}${closeButton(L.cancel)}</p>`;
  const head = sheetHead(`Move ${name} to pod ${tableNumber}?`);
  const check = cx.model.moveCheck ?? null;
  if (check === null) return html`${head}<p class="dr-hint" role="status">${L.moveWorking}</p><p class="dr-h-actions">${back}${closeButton(L.cancel)}</p>`;
  if (!check.ok) {
    const whyNot = check.blocks.map((code) => checkText({ code }, cx.names));
    return html`${head}${warn([L.moveBlocked, ...whyNot].join(' '))}<p class="dr-h-actions">${back}${closeButton(L.cancel)}</p>`;
  }
  const from = review.seating.tables.find((item) => item.seats.includes(playerId)) ?? null;
  const nowLine = from === null ? 'Now: no seat.' : `Now: pod ${from.table}, ${cubeName(cx.names, from.cubeId)}, ${rankWords(check.rankNow)}.`;
  const afterLine = `After: pod ${target.table}, ${cubeName(cx.names, target.cubeId)}, ${check.avoidedAfter ? 'a Cube they marked to avoid' : rankWords(check.rankAfter)}.`;
  const sizes = check.sizesAfter.length === 0 ? null : `Pods would then hold ${listText(check.sizesAfter.map(String))} players.`;
  const waiting = review.waiting.includes(playerId);
  const args = { player: playerId, value: String(tableNumber) };
  return html`${head}<ul class="dr-h-plan-facts" role="list"><li>${nowLine}</li><li>${afterLine}</li>${sizes === null || check.sizesAfter.length < 2 ? null : html`<li>${sizes}</li>`}</ul>${problemList(
    L.warningsHead,
    check.warnings.map((code) => checkText({ code }, cx.names)),
    false,
  )}${check.totalsAfter === null ? null : html`<p class="dr-hint">${summaryText(check.totalsAfter)}</p>`}<p class="dr-h-actions">${back}${cx.live ? button(waiting ? A.seatAdd : A.seatMoveYes, L.move, args) : null}${closeButton(L.cancel)}</p>`;
}

function addRow(cx: HostCx, review: Extract<PlanReview, { ok: true }>, tableNumber: number, add: AddOption): Safe {
  const from = add.from === null ? (review.waiting.includes(add.player) ? 'Joined after this plan' : 'No seat yet') : `From pod ${add.from}`;
  const flags = [add.leavesSmall && add.from !== null ? `Leaves pod ${add.from} with fewer than 6.` : '', add.makesBig ? 'Makes this pod larger than 10.' : ''].filter((text) => text !== '').join(' ');
  const rank = rankWords(add.rankHere);
  return option(A.seatAdd, playerName(cx.names, add.player), [`${from}. ${rank[0].toUpperCase()}${rank.slice(1)} here.`, flags].filter((text) => text !== '').join(' '), { player: add.player, value: String(tableNumber) });
}

function tableSheet(cx: HostCx, review: Extract<PlanReview, { ok: true }>, tableNumber: number): Safe {
  const table = review.seating.tables.find((item) => item.table === tableNumber) ?? null;
  if (table === null) return closeOnly(`Pod ${tableNumber}`, L.changed);
  const head = sheetHead(`Pod ${table.table}, ${cubeName(cx.names, table.cubeId)}`);
  const lead = html`<p class="dr-h-plan-now">${count(table.seats.length, 'player', 'players')}.</p>`;
  if (!cx.live) return html`${head}${lead}<p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
  const tools = cx.model.tableTools ?? null;
  const value = String(table.table);
  let adds: Safe;
  if (tools === null || tools.table !== table.table) adds = html`<p class="dr-hint" role="status">${L.toolsWorking}</p>`;
  else if (tools.adds.length === 0) adds = html`<p class="dr-hint">${L.addsNone}</p>`;
  else {
    const shown = tools.adds.slice(0, ADDS_SHOWN);
    adds = html`<div class="dr-h-menu">${shown.map((add) => addRow(cx, review, table.table, add))}</div>${tools.adds.length > shown.length ? html`<p class="dr-hint">${L.addsMore}</p>` : null}`;
  }
  const spare = spareCubes(cx, review);
  const cubes =
    spare.length === 0 ? html`<p class="dr-hint">${L.cubeNone}</p>` : html`<div class="dr-h-menu">${spare.map((cubeId) => menuItem(A.tableCube, `Use ${cubeName(cx.names, cubeId)}`, { value, cube: cubeId }))}</div>`;
  const others = review.seating.tables.filter((item) => item.table !== table.table);
  const swaps =
    others.length === 0
      ? null
      : html`<h4 class="dr-h-sub">${L.swapHead}</h4><div class="dr-h-menu">${others.map((other) => menuItem(A.tableSwap, `Swap with pod ${other.table}, ${cubeName(cx.names, other.cubeId)}`, { value, id: String(other.table) }))}</div><p class="dr-hint">${L.swapHint}</p>`;
  return html`${head}${lead}<h4 class="dr-h-sub">${L.addsHead}</h4>${adds}<h4 class="dr-h-sub">${L.cubeHead}</h4>${cubes}${swaps}<div class="dr-h-menu">${menuItem(A.tableRemove, L.removePod, { value })}</div><p class="dr-h-actions">${closeButton(L.close, true)}</p>`;
}

/** The body of the `lineup`, `place`, `seat`, `seat-move` or `table` sheet; null for any other sheet. */
export function planSheet(cx: HostCx, sheet: HostSheet): Safe | null {
  if (sheet === null || sheet === undefined) return null;
  switch (sheet.kind) {
    case 'lineup': {
      const flight = flightOf(cx, sheet.flightId);
      return planning(flight) && cx.live ? lineupSheet(cx, flight) : closeOnly(L.lineupHead, L.seatsOut);
    }
    case 'place': {
      const flight = flightOf(cx, sheet.flightId);
      return planning(flight) && cx.live ? placeSheet(cx, flight, sheet.playerId) : closeOnly(`Place ${playerName(cx.names, sheet.playerId)}`, L.seatsOut);
    }
    case 'seat': {
      const flight = flightOf(cx, sheet.flightId);
      const review = okReview(cx, flight);
      return flight === null || review === null ? closeOnly(playerName(cx.names, sheet.playerId), L.changed) : seatSheet(cx, flight, review, sheet.playerId);
    }
    case 'seat-move': {
      const review = okReview(cx, flightOf(cx, sheet.flightId));
      return review === null ? closeOnly(`Move ${playerName(cx.names, sheet.playerId)}`, L.changed) : seatMoveSheet(cx, review, sheet.playerId, sheet.table);
    }
    case 'table': {
      const review = okReview(cx, flightOf(cx, sheet.flightId));
      return review === null ? closeOnly(`Pod ${sheet.table}`, L.changed) : tableSheet(cx, review, sheet.table);
    }
    default:
      return null;
  }
}

/** The words of the confirm sheet for a plan act (`tableRemoveYes`); null for any other act. */
export function planConfirm(cx: HostCx, act: HostAct, args: Readonly<Record<string, string>>): ConfirmWords | null {
  if (act !== A.tableRemoveYes) return null;
  const number = Number(args.value);
  const flight = openFlight(cx.host);
  const review = okReview(cx, flight);
  const table = review?.seating.tables.find((item) => item.table === number) ?? null;
  const pod = Number.isInteger(number) && number > 0 ? `pod ${number}` : 'this pod';
  const who = table === null ? 'Its players stay' : table.seats.length === 0 ? 'Nobody sits there. Every player stays' : `Its ${count(table.seats.length, 'player', 'players')} ${table.seats.length === 1 ? 'stays' : 'stay'}`;
  return { head: `Remove ${pod}?`, body: `${who} in the seat plan with no seat. The other pods are numbered again.`, yes: L.removePod };
}

/** In the fire sheet: "Plan again" when the plan is stale or must be planned again, and the blocks when it has any. */
export function fireSheetExtras(cx: HostCx, flight: HostFlightView): Safe | null {
  const proposal = flight?.proposal ?? null;
  if (flight === null || flight === undefined || flight.status !== 'staged' || proposal === null) return null;
  const old = proposal.engine !== DRAFTS_ENGINE_VERSION;
  const review = old ? null : okReview(cx, flight);
  const blocks = review === null ? null : problemList(L.blocksHead, review.check.blocks.map((item) => checkText(item, cx.names)), true);
  const again = (old || flight.stale === true) && cx.live ? html`<p class="dr-hint">${old ? L.old : L.fireStale}</p><p class="dr-h-actions">${button(A.stage, L.planAgain, { id: flight.id })}</p>` : null;
  return blocks === null && again === null ? null : html`<div class="dr-h-plan-fire dr-stack">${blocks}${again}</div>`;
}
