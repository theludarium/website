// The record of a closed or frozen Cube draft: the facts at its head (date, players, pods, winners, how long fixes
// stay open) and every round of a pod, oldest first. Public data only: it takes a PublicView, so no ranking, no
// seat reason, no vote and no host note can reach it, and it reads no `me` and no `host`. Pure: nothing here reads
// a clock. Classes start with `.dr-r-` and live in src/styles/drafts/record.css.
// Spec: docs/drafts/PAGES.md sections 3.13 and 4.9.
import type { PodView, PublicView } from '../shared.ts';
import type { Match, Names, PlayerId, StandingRow } from '../types.ts';
import { PLAYER_ACT } from './acts.ts';
import { html } from './html.ts';
import type { Safe } from './html.ts';
import { POD_LABEL } from './render-pod.ts';
import { fixWindowEnds } from './select.ts';
import { resultText } from './text.ts';

/** Every word the record shows. */
export const RECORD_LABEL = {
  closed: 'Closed',
  frozen: 'Final record',
  head: 'The record of this draft',
  copy: 'Copy the link to this record',
  fixes: 'Hosts can still fix results until',
  winners: 'Who won',
  won: 'won',
  tied: 'tied for first',
  noPlay: 'no rounds played',
  noWinner: 'no winner',
  notFinished: 'not finished',
  night: 'Whole night',
  history: 'Every round',
  round: 'Round',
  match: 'Match',
  bye: 'Bye',
  you: 'You',
  droppedEarly: 'dropped before round 1',
  droppedAfter: 'dropped after this round',
  missed: 'missed this round',
} as const satisfies Readonly<Record<string, string>>;

const L = RECORD_LABEL;

/** `closedAt` and `fixesUntil` are epoch milliseconds. `winners` lists finished pods only. `eventWinner` is a handle, or null with one pod or while the standings are not final. */
export type RecordFacts = {
  status: 'closed' | 'frozen';
  players: number;
  pods: number;
  rounds: number;
  closedAt: number | null;
  fixesUntil: number | null;
  winners: { podId: string; table: number; cube: string; name: string }[];
  eventWinner: string | null;
};

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const playerName = (names: Names, id: PlayerId): string => names.players.get(id) || id;

/** '2nd', '11th', '23rd'. */
function nth(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
}

/** 'Fen', 'Fen and Okafor', 'Fen, Okafor and Sorrel'. */
function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * The rows that lead a table: everyone at place 1, once somebody has a point. Before any point is scored every
 * row shares place 1, and nobody won that.
 */
function leaders(rows: readonly StandingRow[]): StandingRow[] {
  if (!Array.isArray(rows)) return [];
  const top = rows.filter((row) => row.place === 1);
  return top.some((row) => row.points > 0) ? top : [];
}

/** A pod names a winner only once it is finished: a draft closed in the middle of a round has leaders, not winners. */
const podDone = (pod: PodView): boolean => pod.state?.finished === true || pod.status === 'finished';

const roundsOf = (pod: PodView): number => (Array.isArray(pod.state?.rounds) ? pod.state.rounds.length : 0);

/** The facts of a record, or null while the draft is live. */
export function recordFacts(view: PublicView, names: Names): RecordFacts | null {
  const status = view.draft.status;
  if (status !== 'closed' && status !== 'frozen') return null;
  const parsed = view.draft.closedAt === null ? Number.NaN : Date.parse(view.draft.closedAt);
  const closedAt = Number.isFinite(parsed) ? parsed : null;
  const winners: RecordFacts['winners'] = [];
  for (const pod of view.pods) {
    if (roundsOf(pod) === 0 || !podDone(pod)) continue;
    for (const row of leaders(pod.standings.rows)) {
      winners.push({ podId: pod.id, table: pod.table, cube: names.cubes.get(pod.cubeId) || '', name: playerName(names, row.player) });
    }
  }
  const played = view.pods.some((pod) => roundsOf(pod) > 0);
  // The whole night has a winner only once its standings are final.
  const event = view.standings !== null && played && view.standingsFinal === true ? leaders(view.standings) : [];
  return {
    status,
    players: view.players.length,
    pods: view.pods.length,
    rounds: view.pods.reduce((most, pod) => Math.max(most, roundsOf(pod)), 0),
    closedAt,
    fixesUntil: status === 'closed' ? fixWindowEnds(view) : null,
    winners,
    eventWinner: event.length === 0 ? null : listOf(event.map((row) => playerName(names, row.player))),
  };
}

/** The parts of a date in one zone, in plain English words. Null for a time or a zone that does not read. */
function dateParts(ms: number, timeZone: string | undefined): { day: string; time: string } | null {
  if (!Number.isFinite(ms)) return null;
  const read = (zone: string | undefined): { day: string; time: string } => {
    const parts = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, ...(zone === undefined ? {} : { timeZone: zone }) }).formatToParts(new Date(ms));
    const of = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
    return { day: `${of('weekday')}, ${of('month')} ${of('day')}, ${of('year')}`, time: `${of('hour')}:${of('minute')} ${of('dayPeriod').toLowerCase()}` };
  };
  try {
    return read(timeZone);
  } catch {
    // A zone name the device does not know: the device's own zone still tells the day.
    try {
      return read(undefined);
    } catch {
      return null;
    }
  }
}

/** The viewer's own line, from the last pod that lists them: 'You finished 2nd of 8. 2-1, 6 points.' */
function mineLine(view: PublicView, me: PlayerId | null): string | null {
  if (me === null) return null;
  for (let i = view.pods.length - 1; i >= 0; i -= 1) {
    const rows = view.pods[i].standings.rows;
    const row = rows.find((item) => item.player === me);
    if (row === undefined) continue;
    const record = `${row.wins}-${row.losses}${row.draws > 0 ? `-${row.draws}` : ''}`;
    return `You finished ${nth(row.place)} of ${rows.length}. ${record}, ${count(row.points, 'point', 'points')}.`;
  }
  return null;
}

/** One line per pod: 'Pod 1, Thicket: Fen won'. A pod that never played, or was closed before its last round ended, says so. */
function winnerLines(view: PublicView, names: Names, facts: RecordFacts): string[] {
  const lines = view.pods.map((pod) => {
    const cube = names.cubes.get(pod.cubeId) || '';
    const where = `Pod ${pod.table}${cube === '' ? '' : `, ${cube}`}`;
    if (roundsOf(pod) === 0) return `${where}: ${L.noPlay}`;
    if (!podDone(pod)) return `${where}: ${L.notFinished}`;
    const who = facts.winners.filter((winner) => winner.podId === pod.id).map((winner) => winner.name);
    if (who.length === 0) return `${where}: ${L.noWinner}`;
    return `${where}: ${listOf(who)} ${who.length === 1 ? L.won : L.tied}`;
  });
  if (facts.eventWinner !== null) lines.push(`${L.night}: ${facts.eventWinner} ${view.standings !== null && leaders(view.standings).length > 1 ? L.tied : L.won}`);
  return lines;
}

/**
 * The head card, with the "Copy the link to this record" button (act `copy-record`), or null while live. The date
 * and the fix time are told in `opts.timeZone`, or in the device's zone without one. The fix line shows only on a
 * closed draft whose window is still open at `opts.nowMs`.
 */
export function recordHead(view: PublicView, names: Names, opts: { me: PlayerId | null; nowMs: number; timeZone?: string }): Safe | null {
  const facts = recordFacts(view, names);
  if (facts === null) return null;
  const closed = facts.closedAt === null ? null : dateParts(facts.closedAt, opts.timeZone);
  const fix = facts.fixesUntil !== null && facts.fixesUntil > opts.nowMs ? dateParts(facts.fixesUntil, opts.timeZone) : null;
  const sums = [count(facts.players, 'player', 'players'), count(facts.pods, 'pod', 'pods'), count(facts.rounds, 'round', 'rounds')].join(', ');
  const lines = winnerLines(view, names, facts);
  const mine = mineLine(view, opts.me);
  // The day without its year, since the close date above already tells it: 'Saturday, December 19'.
  const fixDay = fix === null ? '' : fix.day.replace(/, \d+$/, '');
  return html`<section class="card dr-r-head" aria-label="${L.head}"><p class="eyebrow">${facts.status === 'closed' ? L.closed : L.frozen}</p><h3 class="dr-r-head__title">${view.draft.title}</h3>${
    closed === null ? null : html`<p class="dr-r-head__date"><time datetime="${view.draft.closedAt}">${closed.day}</time></p>`
  }<p class="dr-r-head__sums">${sums}</p>${
    lines.length === 0 ? null : html`<ul class="dr-r-head__winners" role="list" aria-label="${L.winners}">${lines.map((line) => html`<li>${line}</li>`)}</ul>`
  }${mine === null ? null : html`<p class="dr-r-head__mine"><strong>${mine}</strong></p>`}${
    fix === null ? null : html`<p class="dr-r-head__fix">${L.fixes} ${fixDay} at ${fix.time}.</p>`
  }<p class="dr-r-head__actions"><button type="button" class="button button--ghost dr-r-head__copy" data-act="${PLAYER_ACT.copyRecord}">${L.copy}</button></p></section>`;
}

/** One match as one line: its number, who played, and the result in words. The bye says what it counts as. */
function matchLine(match: Match, names: Names, me: PlayerId | null): Safe {
  const mine = me !== null && (match.a === me || match.b === me);
  const you = mine ? html` <span class="dr-chip dr-chip--live">${L.you}</span>` : null;
  const classes = mine ? 'dr-r-match dr-r-match--mine' : 'dr-r-match';
  if (match.b === null) {
    return html`<li class="${classes}"><span class="dr-r-match__num">${L.bye}</span><span class="dr-r-match__res">${playerName(names, match.a)}. ${POD_LABEL.byeCounts}.</span>${you}</li>`;
  }
  const who = `${playerName(names, match.a)} ${POD_LABEL.vs} ${playerName(names, match.b)}`;
  return html`<li class="${classes}"><span class="dr-r-match__num">${L.match} ${match.table ?? ''}</span><span class="dr-r-match__who">${who}</span><span class="dr-r-match__res">${resultText(match, names)}</span>${you}</li>`;
}

/**
 * Every round of one pod, oldest first, or null when it played none. Each match is one line; the viewer's own
 * match carries the word "You"; a bye, a drop and a round sat out are told in words.
 */
export function roundHistory(pod: PodView, names: Names, me: PlayerId | null): Safe | null {
  const rounds = Array.isArray(pod.state?.rounds) ? [...pod.state.rounds].sort((a, b) => a.number - b.number) : [];
  if (rounds.length === 0) return null;
  const players = Array.isArray(pod.state.players) ? pod.state.players : [];
  const early = players.filter((player) => player.droppedAfter === 0).map((player) => playerName(names, player.id));
  const blocks = rounds.map((round) => {
    const played = round.matches.filter((match) => match.b !== null).sort((a, b) => (a.table ?? 0) - (b.table ?? 0));
    const byes = round.matches.filter((match) => match.b === null);
    const left = players.filter((player) => player.droppedAfter === round.number).map((player) => playerName(names, player.id));
    const sat = players.filter((player) => Array.isArray(player.missed) && player.missed.includes(round.number)).map((player) => playerName(names, player.id));
    return html`<li class="dr-r-round"><h4 class="dr-r-round__name">${L.round} ${round.number}</h4><ul class="dr-r-matches" role="list">${[...played, ...byes].map((match) => matchLine(match, names, me))}</ul>${
      sat.length === 0 ? null : html`<p class="dr-r-round__note">${listOf(sat)} ${L.missed}.</p>`
    }${left.length === 0 ? null : html`<p class="dr-r-round__note">${listOf(left)} ${L.droppedAfter}.</p>`}</li>`;
  });
  return html`<section class="dr-r-history" aria-label="${L.history}"><p class="dr-r-history__name">${L.history}</p>${
    early.length === 0 ? null : html`<p class="dr-r-round__note">${listOf(early)} ${L.droppedEarly}.</p>`
  }<ol class="dr-r-rounds" role="list">${blocks}</ol></section>`;
}
