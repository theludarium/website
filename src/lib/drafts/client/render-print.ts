// The printed sheets of a Cube draft: the door sign, pod tents, seats with a find-your-pod list, pairings with
// result slips, standings and blanks, plus the picker the host sees on screen. It takes a `PublicView` and the door,
// never a whole snapshot, so no ranking, seat reason, vote or host note can reach paper. Pure: every string goes
// through the `html` template, nothing writes a `style` or an `on...` attribute, and the only clock is `nowMs`.
// Everything is drawn from the state already on screen, so printing works with no signal.
// Spec: docs/drafts/PAGES.md sections 10.2 and 10.5.
import type { PodView, PublicView } from '../shared.ts';
import type { Match, Names, PlayerId, Round, StandingRow } from '../types.ts';
import { HOST_ACT } from './acts.ts';
import { DRAFTS_APP } from './app.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import { qrSvg } from './qr.ts';
import { POD_LABEL } from './render-pod.ts';
import { joinLink, shortAddress } from './route.ts';
import { namesOf, REMOVED, standingsFor } from './select.ts';
import { resultText, timeText } from './text.ts';

export type PrintSheet = 'door' | 'tents' | 'seats' | 'pairings' | 'standings' | 'blanks';
/** The sheet on show, and the round for pairings (null for the latest). */
export type PrintPick = { sheet: PrintSheet; round: number | null };
/** The door for the sign: both the key (the QR) and the code, or null when this host view has none. */
export type PrintDoor = { key: string; code: string } | null;
export type PrintModel = { view: PublicView; version: number; door: PrintDoor; origin: string; nowMs: number; pick: PrintPick };

/** Every word the sheets and the picker show. */
export const PRINT_LABEL = {
  head: 'Print',
  hint: 'Sheets are made from what is on this screen, so printing works with no signal. US Letter paper.',
  sheets: 'Sheet',
  rounds: 'Round',
  printNow: 'Print this sheet',
  back: 'Back',
  preview: 'What prints',
  door: 'Door sign',
  tents: 'Pod tents',
  seats: 'Seats',
  pairings: 'Pairings',
  standings: 'Standings',
  blanks: 'Blanks',
  whyNoDoor: 'This view has no door code. Open the Door tab, then come back.',
  whyClosed: 'The draft is closed, so there is no door to print.',
  whyNoPods: 'Nobody has a seat yet.',
  whyNoRound: 'No round has pairings yet.',
  whyNoResults: 'No round has been played yet.',
  brand: DRAFTS_APP.name,
  joinHead: 'Join the draft',
  codeLabel: 'Door code',
  noQr: 'The QR code could not be drawn. Type the door code.',
  stepScan: 'Scan the QR code with your phone camera.',
  stepName: 'Pick a name.',
  stepRank: 'Rank the Cubes. Your seat shows on your phone.',
  stepWait: 'Wait for seats. Your seat shows on your phone.',
  fold: 'Fold here',
  pod: 'Pod',
  seat: 'Seat',
  player: 'Player',
  match: 'Match',
  plays: 'Plays',
  result: 'Result',
  bye: 'Bye',
  byePlays: 'nobody, the bye counts as a 2-0 win',
  dropped: 'dropped',
  findHead: 'Find your pod',
  findSub: 'Names run A to Z.',
  pairingsAz: 'Names run A to Z.',
  slipsHead: 'Result slips',
  slipsHint: 'Cut along the dashed lines. Mark one box and give the slip to a host.',
  draw: 'Draw 1-1',
  final: 'Final',
  notFinal: 'Not final yet',
  eventHead: 'Standings, all pods',
  didNotPlay: 'Did not play',
  noRows: 'No standings yet.',
  blankRoster: 'Roster',
  blankRosterHint: 'Write each name once. Add the pod when seats are set.',
  blankPairings: 'Pairings',
  blankSlips: 'Result slips',
  blankName: 'Name',
  blankFirst: 'Player 1',
  blankSecond: 'Player 2',
  printed: 'Printed',
  version: 'version',
  fan: `${DRAFTS_APP.name} is unofficial Fan Content permitted under the Fan Content Policy. Not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.`,
} as const satisfies Readonly<Record<string, string>>;

const L = PRINT_LABEL;

/** Every sheet, in picker order. */
export const PRINT_SHEETS: readonly PrintSheet[] = ['door', 'tents', 'seats', 'pairings', 'standings', 'blanks'];

export function isPrintSheet(value: unknown): value is PrintSheet {
  return typeof value === 'string' && (PRINT_SHEETS as readonly string[]).includes(value);
}

// ---------- small tools ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const BLANK = { rosterRows: 24, pairingRows: 8, slips: 8 } as const;

/** 'Dec 15, 2026' in the device's zone. Empty for a time that is not a number. */
function dateText(ms: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const date = new Date(ms);
  const month = MONTHS[date.getMonth()];
  return month === undefined ? '' : `${month} ${date.getDate()}, ${date.getFullYear()}`;
}

const compare = (a: string, b: string): number => {
  const x = a.toLocaleLowerCase('en');
  const y = b.toLocaleLowerCase('en');
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
};

const playerName = (names: Names, id: PlayerId): string => names.players.get(id) || REMOVED.player;
const cubeOf = (view: PublicView, pod: PodView): { name: string; owner: string } => {
  const cube = view.cubes.find((item) => item.id === pod.cubeId);
  return { name: cube?.name || REMOVED.cube, owner: typeof cube?.owner === 'string' ? cube.owner.trim() : '' };
};
const podsOf = (view: PublicView): PodView[] => (Array.isArray(view.pods) ? view.pods : []);
const roundOf = (pod: PodView, number: number): Round | null => pod.state.rounds.find((round) => round.number === number) ?? null;
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;

/** Every round number any pod has, smallest first. */
function roundsOf(view: PublicView): number[] {
  const seen = new Set<number>();
  for (const pod of podsOf(view)) for (const round of pod.state.rounds) if (whole(round.number)) seen.add(round.number);
  return [...seen].sort((a, b) => a - b);
}

const percent = (rate: number): string => `${Math.round((Number.isFinite(rate) ? rate : 0) * 10000) / 100}%`;

// ---------- which sheets are ready ----------

/** One row per sheet for the picker: whether it can print now, why not, and the rounds to pick from (pairings only). */
export function printChoices(view: PublicView, door: PrintDoor): { sheet: PrintSheet; label: string; ready: boolean; why: string | null; rounds: number[] }[] {
  const live = view.draft.status === 'live';
  const pods = podsOf(view).length > 0;
  const rounds = roundsOf(view);
  const row = (sheet: PrintSheet, why: string | null, list: number[] = []) => ({ sheet, label: L[sheet], ready: why === null, why, rounds: list });
  return [
    row('door', !live ? L.whyClosed : door === null ? L.whyNoDoor : null),
    row('tents', pods ? null : L.whyNoPods),
    row('seats', pods ? null : L.whyNoPods),
    row('pairings', rounds.length > 0 ? null : L.whyNoRound, rounds),
    row('standings', rounds.length > 0 ? null : L.whyNoResults),
    row('blanks', null),
  ];
}

/**
 * The sheet a host most likely wants now: the door sign before seats, seats once pods exist, the latest round's
 * pairings during rounds, and standings once every pod is done or the draft is a record. Blanks when nothing else
 * is ready.
 */
export function defaultPick(view: PublicView, door: PrintDoor): PrintPick {
  const pods = podsOf(view);
  const rounds = roundsOf(view);
  const live = view.draft.status === 'live';
  const done = pods.length > 0 && pods.every((pod) => pod.status === 'finished');
  if (rounds.length > 0 && (!live || done)) return { sheet: 'standings', round: null };
  if (rounds.length > 0) return { sheet: 'pairings', round: null };
  if (pods.length > 0) return { sheet: 'seats', round: null };
  if (live && door !== null) return { sheet: 'door', round: null };
  return { sheet: 'blanks', round: null };
}

/** The pick as it will be drawn: its choice row, and for pairings a round that exists (the latest when the pick names none). */
function settle(model: PrintModel): { choice: ReturnType<typeof printChoices>[number]; round: number | null; choices: ReturnType<typeof printChoices> } {
  const choices = printChoices(model.view, model.door);
  const sheet = isPrintSheet(model.pick.sheet) ? model.pick.sheet : 'blanks';
  const choice = choices.find((item) => item.sheet === sheet) ?? choices[choices.length - 1];
  let round: number | null = null;
  if (sheet === 'pairings' && choice.rounds.length > 0) round = choice.rounds.includes(model.pick.round as number) ? model.pick.round : choice.rounds[choice.rounds.length - 1];
  return { choice, round, choices };
}

// ---------- the sheets ----------

/** The foot of every sheet: the draft title, the print time, the version and the Fan Content line as plain text. */
function foot(model: PrintModel): Safe {
  const when = [dateText(model.nowMs), timeText(model.nowMs)].filter((text) => text !== '').join(', ');
  return html`<footer class="dr-print-foot"><p class="dr-print-foot__facts"><span class="dr-print-foot__title">${model.view.draft.title}</span><span>${L.printed} ${when}</span><span>${L.version} ${whole(model.version) || model.version === 0 ? model.version : 0}</span></p><p class="dr-print-foot__fan">${L.fan}</p></footer>`;
}

function page(model: PrintModel, kind: string, body: Safe): Safe {
  return html`<section class="dr-print-sheet dr-print-sheet--${kind}">${body}${foot(model)}</section>`;
}

const podHead = (view: PublicView, pod: PodView, tail = ''): Safe => {
  const cube = cubeOf(view, pod);
  return html`<header class="dr-print-head"><h3 class="dr-print-h">${L.pod} ${pod.table}${tail === '' ? null : `, ${tail}`}</h3><p class="dr-print-cube">${cube.name}${cube.owner === '' ? null : html` <span class="dr-print-owner">${cube.owner}</span>`}</p></header>`;
};

function doorSheets(model: PrintModel): Safe[] {
  const { view, door, origin } = model;
  if (door === null || view.draft.status !== 'live') return [];
  let picture: Safe | null = null;
  try {
    picture = qrSvg(joinLink(origin, view.draft.slug, door.key), { label: `QR code to join ${view.draft.title}` });
  } catch {
    picture = null;
  }
  const address = shortAddress(origin);
  const typed = `Or go to ${address} and type the door code.`;
  const body = html`<p class="dr-print-kicker">${L.brand}</p><h3 class="dr-print-title">${view.draft.title}</h3><p class="dr-print-join">${L.joinHead}</p>${
    picture === null ? html`<p class="dr-print-noqr">${L.noQr}</p>` : html`<div class="dr-print-qr">${picture}</div>`
  }<p class="dr-print-codelabel">${L.codeLabel}</p><p class="dr-print-code">${door.code}</p><p class="dr-print-address">${address}</p><ol class="dr-print-steps"><li>${L.stepScan} ${typed}</li><li>${L.stepName}</li><li>${
    view.cubes.length > 1 ? L.stepRank : L.stepWait
  }</li></ol>`;
  return [page(model, 'door', body)];
}

/** One page a pod: the same face twice, the top one turned over, so the folded tent reads from both sides. */
function tentSheets(model: PrintModel): Safe[] {
  return podsOf(model.view).map((pod) => {
    const cube = cubeOf(model.view, pod);
    const face = (turned: boolean): Safe =>
      html`<div class="${turned ? 'dr-print-tent dr-print-tent--turned' : 'dr-print-tent'}"${turned ? raw(' aria-hidden="true"') : null}><p class="dr-print-tent__pod">${L.pod} ${pod.table}</p><p class="dr-print-tent__cube">${cube.name}</p></div>`;
    return page(model, 'tent', html`${face(true)}<p class="dr-print-fold"><span>${L.fold}</span></p>${face(false)}`);
  });
}

function seatSheets(model: PrintModel): Safe[] {
  const { view } = model;
  const names = namesOf(view);
  const pods = podsOf(view);
  const out: Safe[] = [];
  if (pods.length >= 2) {
    const rows = pods
      .flatMap((pod) => pod.state.players.map((player) => ({ name: playerName(names, player.id), pod: pod.table, seat: player.seat })))
      .sort((a, b) => compare(a.name, b.name) || a.pod - b.pod);
    out.push(
      page(
        model,
        'find',
        html`<header class="dr-print-head"><h3 class="dr-print-h">${L.findHead}</h3><p class="dr-print-sub">${L.findSub}</p></header><table class="dr-print-table dr-print-az"><caption class="visually-hidden">${L.findHead}</caption><thead><tr><th scope="col">${L.player}</th><th scope="col">${L.pod}</th><th scope="col">${L.seat}</th></tr></thead><tbody>${rows.map(
          (row) => html`<tr><th scope="row">${row.name}</th><td>${L.pod} ${row.pod}</td><td>${row.seat}</td></tr>`,
        )}</tbody></table>`,
      ),
    );
  }
  for (const pod of pods) {
    const seats = [...pod.state.players].sort((a, b) => a.seat - b.seat);
    out.push(
      page(
        model,
        'seats',
        html`${podHead(view, pod, L.seats.toLowerCase())}<table class="dr-print-table dr-print-seats"><caption class="visually-hidden">${L.pod} ${pod.table}, ${L.seats.toLowerCase()}</caption><thead><tr><th scope="col">${L.seat}</th><th scope="col">${L.player}</th></tr></thead><tbody>${seats.map(
          (player) => html`<tr><td class="dr-print-num">${player.seat}</td><th scope="row">${playerName(names, player.id)}${player.droppedAfter === null ? null : html` <span class="dr-print-mark">(${L.dropped})</span>`}</th></tr>`,
        )}</tbody></table>`,
      ),
    );
  }
  return out;
}

const box: Safe = raw('<span class="dr-print-box" aria-hidden="true"></span>');
const line = (wide = false): Safe => html`<span class="${wide ? 'dr-print-line dr-print-line--wide' : 'dr-print-line'}"></span>`;

/** One cut-out slip. Its choices are the host score pad's first five keys, told by name. */
function slip(where: Safe | string, who: Safe | string, a: string, b: string): Safe {
  const marks = [`${a} won 2-0`, `${a} won 2-1`, `${b} won 2-1`, `${b} won 2-0`, L.draw];
  return html`<div class="dr-print-slip"><p class="dr-print-slip__where">${where}</p><p class="dr-print-slip__who">${who}</p><ul class="dr-print-slip__marks" role="list">${marks.map((mark) => html`<li>${box}<span>${mark}</span></li>`)}</ul></div>`;
}

const byMatch = (a: Match, b: Match): number => (a.table ?? Number.MAX_SAFE_INTEGER) - (b.table ?? Number.MAX_SAFE_INTEGER);

function pairingSheets(model: PrintModel, number: number | null): Safe[] {
  const { view } = model;
  if (number === null) return [];
  const names = namesOf(view);
  const playing = podsOf(view).flatMap((pod) => {
    const round = roundOf(pod, number);
    return round === null ? [] : [{ pod, round }];
  });
  if (playing.length === 0) return [];
  const rows = playing
    .flatMap(({ pod, round }) =>
      round.matches.flatMap((match) => {
        const a = playerName(names, match.a);
        if (match.b === null) return [{ name: a, pod: pod.table, match: null as number | null, plays: L.byePlays }];
        const b = playerName(names, match.b);
        return [
          { name: a, pod: pod.table, match: match.table, plays: b },
          { name: b, pod: pod.table, match: match.table, plays: a },
        ];
      }),
    )
    .sort((a, b) => compare(a.name, b.name) || a.pod - b.pod);
  const out: Safe[] = [
    page(
      model,
      'pairings-az',
      html`<header class="dr-print-head"><h3 class="dr-print-h">${L.pairings}, ${L.rounds.toLowerCase()} ${number}</h3><p class="dr-print-sub">${L.pairingsAz}</p></header><table class="dr-print-table dr-print-az"><caption class="visually-hidden">${L.pairings}, ${L.rounds.toLowerCase()} ${number}</caption><thead><tr><th scope="col">${L.player}</th><th scope="col">${L.pod}</th><th scope="col">${L.match}</th><th scope="col">${L.plays}</th></tr></thead><tbody>${rows.map(
        (row) => html`<tr><th scope="row">${row.name}</th><td>${L.pod} ${row.pod}</td><td>${row.match === null ? L.bye : `${L.match} ${row.match}`}</td><td>${row.plays}</td></tr>`,
      )}</tbody></table>`,
    ),
  ];
  for (const { pod, round } of playing) {
    const matches = [...round.matches].sort(byMatch);
    const played = matches.filter((match) => match.b !== null);
    out.push(
      page(
        model,
        'pairings',
        html`${podHead(view, pod, `${L.rounds.toLowerCase()} ${number}`)}<table class="dr-print-table dr-print-pairs"><caption class="visually-hidden">${L.pod} ${pod.table}, ${L.rounds.toLowerCase()} ${number}</caption><thead><tr><th scope="col">${L.match}</th><th scope="col">${L.player}</th><th scope="col">${L.player}</th><th scope="col">${L.result}</th></tr></thead><tbody>${matches.map((match) =>
          match.b === null
            ? html`<tr><td class="dr-print-num">${L.bye}</td><td>${playerName(names, match.a)}</td><td></td><td>${POD_LABEL.byeCounts}</td></tr>`
            : html`<tr><td class="dr-print-num">${match.table ?? ''}</td><td>${playerName(names, match.a)}</td><td>${playerName(names, match.b)}</td><td>${match.result === null ? null : resultText(match, names)}</td></tr>`,
        )}</tbody></table>${
          played.length === 0
            ? null
            : html`<div class="dr-print-slips"><h4 class="dr-print-h4">${L.slipsHead}</h4><p class="dr-print-sub">${L.slipsHint}</p><div class="dr-print-slips__grid">${played.map((match) => {
                const a = playerName(names, match.a);
                const b = playerName(names, match.b as PlayerId);
                return slip(`${L.pod} ${pod.table}, ${L.rounds.toLowerCase()} ${number}, ${L.match.toLowerCase()} ${match.table ?? ''}`, `${a} ${POD_LABEL.vs} ${b}`, a, b);
              })}</div></div>`
        }`,
      ),
    );
  }
  return out;
}

function standingRows(rows: readonly StandingRow[], names: Names, caption: string): Safe {
  if (rows.length === 0) return html`<p class="dr-print-sub">${L.noRows}</p>`;
  return html`<table class="dr-print-table dr-print-stand"><caption>${caption}</caption><thead><tr><th scope="col">${POD_LABEL.place}</th><th scope="col">${POD_LABEL.player}</th><th scope="col">${POD_LABEL.points}</th><th scope="col">${POD_LABEL.record}</th><th scope="col">${POD_LABEL.omw}</th><th scope="col">${POD_LABEL.gwp}</th><th scope="col">${POD_LABEL.ogw}</th></tr></thead><tbody>${rows.map(
    (row) =>
      html`<tr><td class="dr-print-num">${row.place}</td><th scope="row">${playerName(names, row.player)}${row.dropped ? html` <span class="dr-print-mark">(${L.dropped})</span>` : null}</th><td class="dr-print-num">${row.points}</td><td class="dr-print-num">${row.wins}-${row.losses}-${row.draws}</td><td class="dr-print-num">${percent(row.omw)}</td><td class="dr-print-num">${percent(row.gwp)}</td><td class="dr-print-num">${percent(row.ogw)}</td></tr>`,
  )}</tbody></table>`;
}

function standingSheets(model: PrintModel): Safe[] {
  const { view } = model;
  const names = namesOf(view);
  const out: Safe[] = [];
  for (const pod of podsOf(view)) {
    if (pod.state.rounds.length === 0) continue;
    const shown = standingsFor(view, pod.id);
    const state = shown.final ? L.final : L.notFinal;
    const idle = Array.isArray(pod.standings.didNotPlay) ? pod.standings.didNotPlay : [];
    out.push(
      page(
        model,
        'standings',
        html`${podHead(view, pod, L.standings.toLowerCase())}${standingRows(shown.rows, names, state)}${idle.length === 0 ? null : html`<p class="dr-print-sub">${L.didNotPlay}: ${idle.map((id) => playerName(names, id)).join(', ')}</p>`}`,
      ),
    );
  }
  if (out.length > 0 && Array.isArray(view.standings) && view.standings.length > 0) {
    const shown = standingsFor(view, null);
    out.push(page(model, 'standings', html`<header class="dr-print-head"><h3 class="dr-print-h">${L.eventHead}</h3></header>${standingRows(shown.rows, names, shown.final ? L.final : L.notFinal)}`));
  }
  return out;
}

function blankSheets(model: PrintModel): Safe[] {
  const count = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
  const roster = html`<header class="dr-print-head"><h3 class="dr-print-h">${L.blankRoster}</h3><p class="dr-print-sub">${L.blankRosterHint}</p></header><table class="dr-print-table dr-print-blank"><caption class="visually-hidden">${L.blankRoster}</caption><thead><tr><th scope="col">#</th><th scope="col">${L.blankName}</th><th scope="col">${L.pod}</th><th scope="col">${L.seat}</th></tr></thead><tbody>${count(BLANK.rosterRows).map(
    (n) => html`<tr><td class="dr-print-num">${n}</td><td></td><td></td><td></td></tr>`,
  )}</tbody></table>`;
  const pairs = html`<header class="dr-print-head"><h3 class="dr-print-h">${L.blankPairings}</h3><p class="dr-print-fill">${L.pod} ${line()} ${L.rounds} ${line()}</p></header><table class="dr-print-table dr-print-blank"><caption class="visually-hidden">${L.blankPairings}</caption><thead><tr><th scope="col">${L.match}</th><th scope="col">${L.blankFirst}</th><th scope="col">${L.blankSecond}</th><th scope="col">${L.result}</th></tr></thead><tbody>${count(BLANK.pairingRows).map(
    (n) => html`<tr><td class="dr-print-num">${n}</td><td></td><td></td><td></td></tr>`,
  )}</tbody></table>`;
  const where = html`${L.pod} ${line()} ${L.rounds} ${line()} ${L.match} ${line()}`;
  const who = html`${L.blankFirst} ${line(true)}<br />${L.blankSecond} ${line(true)}`;
  const slips = html`<header class="dr-print-head"><h3 class="dr-print-h">${L.blankSlips}</h3><p class="dr-print-sub">${L.slipsHint}</p></header><div class="dr-print-slips__grid">${count(BLANK.slips).map(() => slip(where, who, L.blankFirst, L.blankSecond))}</div>`;
  return [page(model, 'blank', roster), page(model, 'blank', pairs), page(model, 'blank', slips)];
}

/** The paper pages alone, inside one `.dr-print` block. A sheet that is not ready gives the block with no page in it. */
export function printSheets(model: PrintModel): Safe {
  const { choice, round } = settle(model);
  let pages: Safe[] = [];
  if (choice.ready) {
    if (choice.sheet === 'door') pages = doorSheets(model);
    else if (choice.sheet === 'tents') pages = tentSheets(model);
    else if (choice.sheet === 'seats') pages = seatSheets(model);
    else if (choice.sheet === 'pairings') pages = pairingSheets(model, round);
    else if (choice.sheet === 'standings') pages = standingSheets(model);
    else pages = blankSheets(model);
  }
  return html`<div class="dr-print" data-print="${choice.sheet}">${pages}</div>`;
}

/** The host's print view: the picker (act `print-pick`), the Print button (`print-now`), Back (`print-back`), then `printSheets`. */
export function printView(model: PrintModel): Safe {
  const { choice, round, choices } = settle(model);
  const picks = choices.map(
    (item) =>
      html`<button type="button" class="dr-print-pick" data-act="${HOST_ACT.printPick}" data-value="${item.sheet}" aria-pressed="${item.sheet === choice.sheet ? 'true' : 'false'}">${item.label}</button>`,
  );
  const rounds =
    choice.sheet === 'pairings' && choice.rounds.length > 1
      ? html`<div class="dr-print-picks" role="group" aria-label="${L.rounds}">${choice.rounds.map(
          (n) => html`<button type="button" class="dr-print-pick" data-act="${HOST_ACT.printPick}" data-value="pairings" data-round="${n}" aria-pressed="${n === round ? 'true' : 'false'}">${L.rounds} ${n}</button>`,
        )}</div>`
      : null;
  const why = choice.ready ? null : html`<p class="dr-print-why" role="status">${choice.why}</p>`;
  const tools = html`<section class="card dr-stack dr-print-tools"><h3 class="dr-h-head">${L.head}</h3><p class="dr-hint">${L.hint}</p><div class="dr-print-picks" role="group" aria-label="${L.sheets}">${picks}</div>${rounds}${why}<p class="dr-h-actions"><button type="button" class="button" data-act="${HOST_ACT.printNow}"${
    choice.ready ? null : raw(' disabled')
  }>${L.printNow}</button><button type="button" class="button button--ghost" data-act="${HOST_ACT.printBack}">${L.back}</button></p>${choice.ready ? html`<p class="dr-print-previewhead">${L.preview}</p>` : null}</section>`;
  return html`<div class="dr-h-view dr-stack dr-print-view">${tools}${printSheets(model)}</div>`;
}
