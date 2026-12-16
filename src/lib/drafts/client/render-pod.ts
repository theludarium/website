// The views every Cube drafts page shares (lane D): the table picture, the seat list, pairings, standings, the clock
// face, the Cube card, the score pad, the ranking editor and the QR card. Pure functions that return escaped HTML:
// every string goes through the `html` template, positions are SVG attributes, and no view writes a `style` or an
// `on...` attribute. Nothing here reads a clock. Classes start with `.dr-pod-` and live in src/styles/drafts/pod.css.
// Spec: docs/drafts/PAGES.md sections 3.8, 3.9, 3.11, 5.2 to 5.5 and 15.
import { cleanImageUrl } from '../../cube-library.ts';
import type { PublicCube } from '../../cube-library.ts';
import { DRAFT_LIMITS } from '../shared.ts';
import type { PodView, PublicView } from '../shared.ts';
import type { CubeId, Match, Names, PlayerId, Round, StandingRow } from '../types.ts';
import { pairingNoteText } from '../words.ts';
import { HOST_ACT, PLAYER_ACT } from './acts.ts';
import { clockText } from './clock.ts';
import type { ClockNow } from './clock.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import { resultText } from './text.ts';

/** The words of the shared views. Each page's own labels live in its render file. */
export const POD_LABEL = {
  you: 'You',
  out: 'out',
  bye: 'bye',
  seats: 'Seats',
  seat: 'Seat',
  dropped: 'dropped',
  droppedEarly: 'dropped before round 1',
  playing: 'Playing',
  byeRow: 'Bye',
  byeCounts: 'Counts as a 2-0 win',
  differ: 'Scores differ',
  vs: 'vs',
  match: 'Match',
  stale: 'An earlier result changed after this round was paired.',
  enter: 'Enter result',
  change: 'Change',
  settle: 'Settle',
  byHost: 'entered by a host',
  noStandings: 'No standings yet.',
  place: 'Place',
  player: 'Player',
  points: 'Points',
  record: 'Record',
  byes: 'Byes',
  missed: 'Missed',
  joinedLate: 'joined late',
  mwp: 'Match wins',
  omw: 'Opponents, match wins',
  gwp: 'Game wins',
  ogw: 'Opponents, game wins',
  more: 'More',
  draft: 'Draft and build',
  idle: 'Not started',
  running: 'Running',
  lastMinute: 'Last minute',
  paused: 'Paused',
  time: 'Time',
  seeList: 'See the list',
  artBy: 'Art by',
  draw11: 'Draw 1-1',
  another: 'Another score',
  drawNone: 'Draw, no games finished',
  agreedDraw: 'We agreed to a draw',
  agreedDrawHost: 'They agreed to a draw',
  concede: 'I concede. Did you win a game?',
  concedeNo: 'No games',
  concedeYes: 'One game',
  bothLose: 'Both players lose',
  myOrder: 'My order',
  theirOrder: 'Their order',
  notRanked: 'Not ranked',
  nothingRanked: 'Nothing ranked yet. Tap Rank it on the Cube you want most.',
  allRanked: 'Every Cube is in the order.',
  rankIt: 'Rank it',
  avoid: 'Avoid',
  avoiding: 'Avoiding',
  markLimit: 'You can mark 2',
  marksAll: 'Every Cube is marked to avoid, so the marks will not count.',
  oneCube: 'One Cube tonight:',
  noCubes: 'No Cubes yet. A host is adding them.',
} as const;

const L = POD_LABEL;

// ---------- small tools ----------

/** A name cut to `max` characters, the last one an ellipsis. */
function cut(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

const fixed = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);

/** The six corners of a flat-top hex tile, as an SVG `points` value. */
function hexPoints(cx: number, cy: number, r: number): string {
  const out: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const turn = (i * Math.PI) / 3;
    out.push(`${fixed(cx + r * Math.cos(turn))},${fixed(cy + r * Math.sin(turn))}`);
  }
  return out.join(' ');
}

const playerName = (names: Names, id: PlayerId): string => names.players.get(id) || id;

/** '1 card', '2 cards'. */
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const ICON = {
  up: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 4l6 7h-4v5H8v-5H4z" fill="currentColor"/></svg>'),
  down: raw('<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 16l-6-7h4V4h4v5h4z" fill="currentColor"/></svg>'),
  remove: raw(
    '<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  ),
  alert: raw(
    '<svg class="dr-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 2.5l8.5 15h-17z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8v4.5M10 15v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  ),
} as const;

// ---------- the table picture (section 5.3) ----------

const TABLE = { size: 320, mid: 160, felt: 92, rim: 82, ring: 116, hex: 17, most: 12 } as const;

/** The Cube name on the felt: one line, or two split at the space nearest the middle. */
function feltLines(name: string): string[] {
  const text = name.trim();
  if (Array.from(text).length <= 14 || !text.includes(' ')) return [cut(text, 16)];
  const half = text.length / 2;
  let at = -1;
  for (let i = 0; i < text.length; i += 1) if (text[i] === ' ' && (at < 0 || Math.abs(i - half) < Math.abs(at - half))) at = i;
  return [cut(text.slice(0, at), 16), cut(text.slice(at + 1), 16)];
}

/** The short score on a match line of the big screen: the winner's games first. */
function lineTag(match: Match): string {
  const result = match.result;
  if (result === null) return '';
  if (result.winner === 'draw') return 'draw';
  if (result.games === null) return result.winner === 'neither' ? '0-0' : 'won';
  const { a, b } = result.games;
  return `${Math.max(a, b)}-${Math.min(a, b)}`;
}

/**
 * One inline SVG: a round felt with hex chairs in seat order, clockwise. The viewer's seat is drawn at the bottom.
 * On a card one line joins the viewer to their opponent in the latest round; on the big screen every match has a
 * line. Empty above 12 seats and with no seats, where the seat list stands alone. Hidden from screen readers: the
 * seat list is the accessible form.
 */
export function podTable(pod: PodView, names: Names, opts: { me: PlayerId | null; cubeName: string; size: 'card' | 'hero' | 'screen' }): Safe {
  const players = [...pod.state.players].sort((a, b) => a.seat - b.seat);
  const seats = players.length;
  if (seats === 0 || seats > TABLE.most) return html``;
  const meAt = opts.me === null ? -1 : players.findIndex((player) => player.id === opts.me);
  const start = meAt >= 0 ? 90 : -90;
  const base = meAt >= 0 ? meAt : 0;
  const spot = new Map<PlayerId, { x: number; y: number }>();
  players.forEach((player, i) => {
    const turn = ((start + ((i - base) * 360) / seats) * Math.PI) / 180;
    spot.set(player.id, { x: TABLE.mid + TABLE.ring * Math.cos(turn), y: TABLE.mid + TABLE.ring * Math.sin(turn) });
  });
  const round = pod.state.rounds.length > 0 ? pod.state.rounds[pod.state.rounds.length - 1] : null;
  const byeOf = round === null || pod.state.finished ? null : (round.matches.find((match) => match.b === null)?.a ?? null);

  const lines: Safe[] = [];
  if (round !== null && !pod.state.finished) {
    for (const match of round.matches) {
      if (match.b === null) continue;
      const mine = opts.me !== null && (match.a === opts.me || match.b === opts.me);
      if (opts.size !== 'screen' && !mine) continue;
      const from = spot.get(match.a);
      const to = spot.get(match.b);
      if (from === undefined || to === undefined) continue;
      const open = match.result === null;
      lines.push(
        html`<line class="${open ? 'dr-pod-table__line dr-pod-table__line--open' : 'dr-pod-table__line'}" x1="${fixed(from.x)}" y1="${fixed(from.y)}" x2="${fixed(to.x)}" y2="${fixed(to.y)}" />`,
      );
      if (opts.size === 'screen' && !open) {
        lines.push(html`<text class="dr-pod-table__tag" x="${fixed((from.x + to.x) / 2)}" y="${fixed((from.y + to.y) / 2 + 4)}" text-anchor="middle">${lineTag(match)}</text>`);
      }
    }
  }

  const chairs = players.map((player, i) => {
    const at = spot.get(player.id) as { x: number; y: number };
    const isMe = i === meAt;
    const out = player.droppedAfter !== null;
    const word = out ? L.out : player.id === byeOf ? L.bye : String(player.seat);
    const above = at.y < TABLE.mid - 1;
    const labelY = above ? at.y - TABLE.hex - 7 : at.y + TABLE.hex + 15;
    const classes = ['dr-pod-chair', `dr-pod-chair--d${i}`, isMe ? 'dr-pod-chair--me' : '', out ? 'dr-pod-chair--out' : ''].filter((name) => name !== '').join(' ');
    return html`<g class="${classes}">${isMe ? html`<polygon class="dr-pod-chair__halo" points="${hexPoints(at.x, at.y, TABLE.hex + 5)}" />` : null}<polygon class="dr-pod-chair__tile" points="${hexPoints(at.x, at.y, TABLE.hex)}" /><text class="${word.length > 2 ? 'dr-pod-chair__num dr-pod-chair__num--word' : 'dr-pod-chair__num'}" x="${fixed(at.x)}" y="${fixed(at.y + 5)}" text-anchor="middle">${word}</text><text class="dr-pod-chair__name" x="${fixed(at.x)}" y="${fixed(labelY)}" text-anchor="middle">${isMe ? L.you : cut(playerName(names, player.id), 10)}</text></g>`;
  });

  const words = feltLines(opts.cubeName);
  const firstY = words.length === 1 ? TABLE.mid + 6 : TABLE.mid - 5;
  const cube = words.map((line, i) => html`<text class="dr-pod-table__cube" x="${TABLE.mid}" y="${firstY + i * 22}" text-anchor="middle">${line}</text>`);

  const kind = opts.size === 'screen' ? 'screen' : opts.size === 'hero' ? 'hero' : 'card';
  // One gradient id per pod and size, so two pictures on a page never share one. A shared id points every picture
  // at the first copy, and a browser draws no glow from a copy that sits in a hidden part of the page.
  const glow = `dr-pod-glow-${kind}-${pod.id.replace(/[^A-Za-z0-9_-]/g, '')}`;
  return html`<svg class="dr-pod-table dr-pod-table--${kind}" viewBox="0 0 ${TABLE.size} ${TABLE.size}" aria-hidden="true" focusable="false"><defs><radialGradient id="${glow}" cx="50%" cy="46%" r="60%"><stop offset="0%" stop-color="#E0A23B" stop-opacity="0.34" /><stop offset="70%" stop-color="#E0A23B" stop-opacity="0" /></radialGradient></defs><circle cx="${TABLE.mid}" cy="${TABLE.mid}" r="${TABLE.felt}" fill="#2F5D50" /><circle cx="${TABLE.mid}" cy="${TABLE.mid}" r="${TABLE.felt}" fill="url(#${glow})" /><circle class="dr-pod-table__rim" cx="${TABLE.mid}" cy="${TABLE.mid}" r="${TABLE.rim}" fill="none" />${lines}${cube}${chairs}</svg>`;
}

/**
 * The table with nobody at it yet: the felt and a ring of empty chairs, for a card that waits on a seat. Hidden
 * from screen readers; the words beside it say everything.
 */
export function emptyTable(seats = 6): Safe {
  const n = Number.isFinite(seats) ? Math.min(TABLE.most, Math.max(2, Math.floor(seats))) : 6;
  const chairs: Safe[] = [];
  for (let i = 0; i < n; i += 1) {
    const turn = ((-90 + (i * 360) / n) * Math.PI) / 180;
    chairs.push(html`<polygon class="dr-pod-chair__tile" points="${hexPoints(TABLE.mid + TABLE.ring * Math.cos(turn), TABLE.mid + TABLE.ring * Math.sin(turn), TABLE.hex)}" />`);
  }
  return html`<svg class="dr-pod-table dr-pod-table--card dr-pod-table--quiet" viewBox="0 0 ${TABLE.size} ${TABLE.size}" aria-hidden="true" focusable="false"><defs><radialGradient id="dr-pod-glow-quiet" cx="50%" cy="46%" r="60%"><stop offset="0%" stop-color="#E0A23B" stop-opacity="0.34" /><stop offset="70%" stop-color="#E0A23B" stop-opacity="0" /></radialGradient></defs><circle cx="${TABLE.mid}" cy="${TABLE.mid}" r="${TABLE.felt}" fill="#2F5D50" /><circle cx="${TABLE.mid}" cy="${TABLE.mid}" r="${TABLE.felt}" fill="url(#dr-pod-glow-quiet)" /><circle class="dr-pod-table__rim" cx="${TABLE.mid}" cy="${TABLE.mid}" r="${TABLE.rim}" fill="none" /><g class="dr-pod-chair dr-pod-chair--empty">${chairs}</g></svg>`;
}

// ---------- the seat list ----------

/**
 * The seats in order, with the viewer marked. The accessible form of the table picture. `youChip: false` leaves the
 * "You" chip off the viewer's row, for a list whose names already call the viewer "You" (the home demo); the row
 * keeps its highlight.
 */
export function seatList(pod: PodView, names: Names, me: PlayerId | null, opts: { youChip?: boolean } = {}): Safe {
  const chip = opts.youChip !== false;
  const players = [...pod.state.players].sort((a, b) => a.seat - b.seat);
  const rows = players.map((player) => {
    const out = player.droppedAfter !== null;
    const mark = out ? (player.droppedAfter === 0 ? L.droppedEarly : `${L.dropped} after round ${player.droppedAfter}`) : '';
    const classes = ['dr-pod-seats__row', player.id === me ? 'dr-pod-seats__row--me' : '', out ? 'dr-pod-seats__row--out' : ''].filter((name) => name !== '').join(' ');
    return html`<li class="${classes}" value="${player.seat}"><span class="dr-pod-seats__num"><span class="visually-hidden">${L.seat} </span>${player.seat}</span><span class="dr-pod-seats__name">${playerName(names, player.id)}</span>${player.id === me && chip ? html`<span class="dr-chip dr-chip--live">${L.you}</span>` : null}${mark === '' ? null : html`<span class="dr-pod-seats__mark">${mark}</span>`}</li>`;
  });
  return html`<ol class="dr-pod-seats" role="list">${rows}</ol>`;
}

// ---------- pairings ----------

/** Who stored a result, for hosts. */
function sentBy(match: Match, names: Names): string {
  if (match.reportedBy === null || match.result === null) return '';
  return match.reportedBy === 'host' ? L.byHost : `sent by ${playerName(names, match.reportedBy)}`;
}

/**
 * One round's matches by match number, the bye last, then the pairing notes. With `host` each match carries the
 * buttons that open the host's result and settle sheets.
 */
export function pairings(pod: PodView, round: Round, names: Names, opts: { me: PlayerId | null; host: boolean }): Safe {
  const played = round.matches.filter((match) => match.b !== null).sort((a, b) => (a.table ?? 0) - (b.table ?? 0));
  const byes = round.matches.filter((match) => match.b === null);
  const rows = played.map((match) => {
    const a = playerName(names, match.a);
    const b = playerName(names, match.b as PlayerId);
    const mine = opts.me !== null && (match.a === opts.me || match.b === opts.me);
    const open = match.result === null;
    const by = opts.host ? sentBy(match, names) : '';
    const tools = opts.host
      ? html`<span class="dr-pod-pair__tools"><button type="button" class="dr-quiet" data-act="${HOST_ACT.result}" data-pod="${pod.id}" data-round="${round.number}" data-player="${match.a}" aria-label="${open ? L.enter : L.change}: ${a} and ${b}">${open ? L.enter : L.change}</button>${match.dispute === null ? null : html`<button type="button" class="button button--ghost" data-act="${HOST_ACT.settle}" data-pod="${pod.id}" data-round="${round.number}" data-player="${match.a}" aria-label="${L.settle}: ${a} and ${b}">${L.settle}</button>`}</span>`
      : null;
    return html`<li class="${mine ? 'dr-pod-pair dr-pod-pair--mine' : 'dr-pod-pair'}"><span class="dr-pod-pair__num">${L.match} ${match.table ?? ''}</span><span class="dr-pod-pair__who">${a} <span class="dr-pod-pair__vs">${L.vs}</span> ${b}</span><span class="${open ? 'dr-pod-pair__res dr-pod-pair__res--open' : 'dr-pod-pair__res'}">${open ? L.playing : resultText(match, names)}${by === '' ? null : html`<span class="dr-pod-pair__by">, ${by}</span>`}</span>${match.dispute === null ? null : html`<span class="dr-chip dr-chip--warn">${ICON.alert}${L.differ}</span>`}${tools}</li>`;
  });
  const byeRows = byes.map(
    (match) =>
      html`<li class="${match.a === opts.me ? 'dr-pod-pair dr-pod-pair--bye dr-pod-pair--mine' : 'dr-pod-pair dr-pod-pair--bye'}"><span class="dr-pod-pair__num">${L.byeRow}</span><span class="dr-pod-pair__who">${playerName(names, match.a)}</span><span class="dr-pod-pair__res">${L.byeCounts}</span></li>`,
  );
  const notes = round.notes.map((note) => pairingNoteText(note, names)).filter((text) => text !== '');
  return html`<div class="dr-pod-pairs">${round.stale ? html`<p class="dr-pod-note">${ICON.alert}<span>${L.stale}</span></p>` : null}<ul class="dr-pod-pairs__list" role="list">${rows}${byeRows}</ul>${notes.length === 0 ? null : html`<ul class="dr-pod-pairs__notes">${notes.map((text) => html`<li>${text}</li>`)}</ul>`}</div>`;
}

// ---------- standings ----------

/**
 * The players who came in after play began: every round they missed runs from round 1 with no gap. That is a
 * player added late, and also one who dropped before round 1 and was brought back later; the pod state does not
 * tell the two apart, and both sat down late. A gap after a later drop starts past round 1, so it still reads as
 * missed rounds.
 */
export function lateJoiners(pods: readonly PodView[]): Set<PlayerId> {
  const late = new Set<PlayerId>();
  for (const pod of pods) {
    for (const player of pod.state.players) {
      const missed = [...player.missed].sort((a, b) => a - b);
      if (missed.length > 0 && missed.every((round, i) => round === i + 1)) late.add(player.id);
    }
  }
  return late;
}

/** A rate as a percent: 0.6667 reads '66.67%'. */
const percent = (rate: number): string => `${Math.round((Number.isFinite(rate) ? rate : 0) * 10000) / 100}%`;

/**
 * A real table with a caption. At phone width it shows place, name, points and record, and a row opens for the
 * rest. On a laptop every column shows. The viewer's own row is marked "You". A player in `late` (see
 * `lateJoiners`) reads "joined late" in place of the count of missed rounds.
 */
export function standingsTable(
  rows: readonly StandingRow[],
  names: Names,
  opts: { me: PlayerId | null; final: boolean; caption: string; late?: ReadonlySet<PlayerId> },
): Safe {
  if (rows.length === 0) return html`<p class="dr-pod-empty">${L.noStandings}</p>`;
  const body = rows.map((row) => {
    const mine = row.player === opts.me;
    const marks = [row.dropped ? L.dropped : '', row.byes > 0 ? count(row.byes, 'bye', 'byes') : '', row.missed > 0 ? (opts.late?.has(row.player) ? L.joinedLate : `missed ${count(row.missed, 'round', 'rounds')}`) : ''].filter((text) => text !== '');
    const record = `${row.wins}-${row.losses}-${row.draws}`;
    return html`<tr class="${mine ? 'dr-pod-stand__row dr-pod-stand__row--me' : 'dr-pod-stand__row'}"><td class="dr-pod-stand__place">${row.place}</td><th scope="row" class="dr-pod-stand__name"><details class="dr-pod-stand__more"><summary><span class="dr-pod-stand__who">${playerName(names, row.player)}</span>${mine ? html` <span class="dr-chip dr-chip--live">${L.you}</span>` : null}${marks.length === 0 ? null : html` <span class="dr-pod-stand__marks">${marks.join(', ')}</span>`}</summary><dl class="dr-pod-stand__facts"><div><dt>${L.byes}</dt><dd>${row.byes}</dd></div><div><dt>${L.missed}</dt><dd>${row.missed}</dd></div><div><dt>${L.mwp}</dt><dd>${percent(row.mwp)}</dd></div><div><dt>${L.omw}</dt><dd>${percent(row.omw)}</dd></div><div><dt>${L.gwp}</dt><dd>${percent(row.gwp)}</dd></div><div><dt>${L.ogw}</dt><dd>${percent(row.ogw)}</dd></div></dl></details></th><td class="dr-pod-stand__pts">${row.points}</td><td class="dr-pod-stand__rec">${record}</td><td class="dr-pod-stand__wide">${percent(row.omw)}</td><td class="dr-pod-stand__wide">${percent(row.gwp)}</td><td class="dr-pod-stand__wide">${percent(row.ogw)}</td></tr>`;
  });
  return html`<table class="${opts.final ? 'dr-pod-stand dr-pod-stand--final' : 'dr-pod-stand'}"><caption>${opts.caption}</caption><thead><tr><th scope="col" class="dr-pod-stand__place"><span class="visually-hidden">${L.place}</span><span aria-hidden="true">#</span></th><th scope="col" class="dr-pod-stand__name">${L.player}</th><th scope="col" class="dr-pod-stand__pts">${L.points}</th><th scope="col" class="dr-pod-stand__rec">${L.record}</th><th scope="col" class="dr-pod-stand__wide">${L.omw}</th><th scope="col" class="dr-pod-stand__wide">${L.gwp}</th><th scope="col" class="dr-pod-stand__wide">${L.ogw}</th></tr></thead><tbody>${body}</tbody></table>`;
}

// ---------- the clock face (section 5.4) ----------

/** 'Draft and build' for round 0, else 'Round 2 of 3'. */
export function clockLabel(pod: PodView, round: number): string {
  if (round <= 0) return L.draft;
  const planned = pod.state.plannedRounds;
  return planned >= round ? `Round ${round} of ${planned}` : `Round ${round}`;
}

/**
 * One clock: a thin ring for the share of time left, the round, the state in a word, and the digits. The digits
 * sit in the one `<time data-clock data-pod>` element, which the ticker writes into between paints.
 */
export function clockFace(pod: PodView, now: ClockNow, size: 'card' | 'strip' | 'screen'): Safe {
  const length = pod.timer.lengthMs;
  const share = now.state === 'time' ? 0 : Number.isFinite(length) && length > 0 ? Math.min(1, Math.max(0, now.leftMs / length)) : 0;
  const word = now.state === 'idle' ? L.idle : now.state === 'paused' ? L.paused : now.state === 'time' ? L.time : now.lastMinute ? L.lastMinute : L.running;
  const state = now.state === 'idle' ? 'idle' : now.state === 'paused' ? 'paused' : now.state === 'time' ? 'time' : 'running';
  const kind = size === 'strip' ? 'strip' : size === 'screen' ? 'screen' : 'card';
  return html`<div class="dr-pod-clock dr-pod-clock--${kind} dr-pod-clock--${state}"><svg class="dr-pod-clock__ring" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><circle class="dr-pod-clock__track" cx="50" cy="50" r="46" fill="none" /><circle class="dr-pod-clock__left" cx="50" cy="50" r="46" fill="none" pathLength="100" stroke-dasharray="${fixed(share * 100)} 100" transform="rotate(-90 50 50)" /></svg><div class="dr-pod-clock__words"><p class="dr-pod-clock__label">${clockLabel(pod, now.round)}</p><p class="dr-pod-clock__state">${word}</p><time class="dr-pod-clock__digits" data-clock data-pod="${pod.id}" role="timer" aria-live="off">${clockText(now.leftMs)}</time></div></div>`;
}

// ---------- Cubes (section 5.5) ----------

/** The first letters of the first two words, in capitals. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => word !== '');
  const letters = words.slice(0, 2).map((word) => Array.from(word)[0] ?? '');
  return letters.join('').toUpperCase() || '?';
}

/** One of four brand tints, picked from the Cube's name so a Cube keeps its color. */
function tint(name: string): number {
  let sum = 0;
  for (let i = 0; i < name.length; i += 1) sum = (sum + name.charCodeAt(i)) % 4;
  return sum;
}

/** The Library picture when there is one, else a hex tile with the Cube's initials. */
export function cubeThumb(cube: PublicView['cubes'][number], library: PublicCube | null, art: boolean): Safe {
  const src = art ? cleanImageUrl(library?.imageUrl) : null;
  if (src !== null) {
    return html`<img class="dr-pod-thumb" src="${src}" alt="" width="82" height="60" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`;
  }
  return html`<svg class="dr-pod-tile dr-pod-tile--t${tint(cube.name)}" viewBox="0 0 82 60" aria-hidden="true" focusable="false"><polygon points="${hexPoints(41, 30, 29)}" /><text x="41" y="37" text-anchor="middle">${initials(cube.name)}</text></svg>`;
}

/** The one line of Library detail: '540 cards, Powered'. Empty with no Library entry. */
export function cubeDetail(library: PublicCube | null): string {
  if (library === null) return '';
  const parts: string[] = [];
  if (typeof library.cardCount === 'number' && Number.isFinite(library.cardCount) && library.cardCount > 0) parts.push(count(library.cardCount, 'card', 'cards'));
  if (typeof library.style === 'string' && library.style.trim() !== '') parts.push(library.style.trim());
  return parts.join(', ');
}

/** "Fen's Cube", or empty with no owner. */
export function ownerLine(owner: string): string {
  const name = typeof owner === 'string' ? owner.trim() : '';
  return name === '' ? '' : `${name}'s Cube`;
}

/**
 * One Cube: picture or tile, name, owner and one line of detail. The draft's own name and owner are the truth for
 * the night; the Library adds the picture, its credit, the detail and the list link (an `https:` link only).
 */
export function cubeCard(cube: PublicView['cubes'][number], library: PublicCube | null, opts: { art: boolean; link: boolean }): Safe {
  const detail = cubeDetail(library);
  const owner = ownerLine(cube.owner);
  const hasArt = opts.art && cleanImageUrl(library?.imageUrl) !== null;
  const artist = hasArt && typeof library?.imageArtist === 'string' && library.imageArtist.trim() !== '' ? library.imageArtist.trim() : '';
  const url = opts.link && library !== null && typeof library.listUrl === 'string' && /^https:\/\/[^\s]+$/i.test(library.listUrl) ? library.listUrl : null;
  return html`<article class="${hasArt ? 'dr-pod-cube dr-pod-cube--art' : 'dr-pod-cube'}"><div class="dr-pod-cube__media">${cubeThumb(cube, library, opts.art)}</div><div class="dr-pod-cube__body"><h3 class="dr-pod-cube__name">${cube.name}</h3>${owner === '' ? null : html`<p class="dr-pod-cube__owner">${owner}</p>`}${detail === '' ? null : html`<p class="dr-pod-cube__detail">${detail}</p>`}${artist === '' ? null : html`<p class="dr-pod-cube__credit">${L.artBy} ${artist}</p>`}${url === null ? null : html`<p class="dr-pod-cube__link"><a href="${url}" target="_blank" rel="noopener noreferrer">${L.seeList}<span class="visually-hidden">: ${cube.name}</span></a></p>`}</div></article>`;
}

// ---------- the score pad (section 3.9) ----------

/**
 * The score buttons. With `{ me, them }` the keys are told from the player's side and carry the player page's
 * `score` act. With `{ a, b }` they name the winner and carry the host's `set-result` act; side a is the first
 * name. Every button holds a `SCORE_KEYS` key in `data-value`.
 *
 * A host key is told from side a. A concession by side b cannot be told that way, so those two keys are offered
 * only with `match`: they then carry `data-pod`, `data-round` and side b's id in `data-player`, which makes side b
 * the teller, the same way a settle button names its own teller.
 */
export function scorePad(
  names: { me: string; them: string } | { a: string; b: string },
  opts: { more: boolean; host: boolean; match?: { podId: string; round: number; a: PlayerId; b: PlayerId } },
): Safe {
  if ('a' in names) {
    const key = (value: string, label: string, wide = false): Safe =>
      html`<button type="button" class="${wide ? 'dr-pod-pad__key dr-pod-pad__key--wide' : 'dr-pod-pad__key'}" data-act="${HOST_ACT.setResult}" data-value="${value}">${label}</button>`;
    const match = opts.match;
    const bKey = (value: string, label: string): Safe | null =>
      match === undefined
        ? null
        : html`<button type="button" class="dr-pod-pad__key dr-pod-pad__key--wide" data-act="${HOST_ACT.setResult}" data-pod="${match.podId}" data-round="${match.round}" data-player="${match.b}" data-value="${value}">${label}</button>`;
    return html`<div class="dr-pod-pad dr-pod-pad--host"><div class="dr-pod-pad__grid">${key('g:2:0', `${names.a} won 2-0`)}${key('g:2:1', `${names.a} won 2-1`)}${key('g:1:2', `${names.b} won 2-1`)}${key('g:0:2', `${names.b} won 2-0`)}</div><div class="dr-pod-pad__row">${key('g:1:1', L.draw11, true)}</div><details class="dr-pod-pad__more"${opts.more ? raw(' open') : null}><summary>${L.more}</summary><div class="dr-pod-pad__extra">${key('draw', L.drawNone, true)}${key('id', L.agreedDrawHost, true)}${key('concede:0', `${names.a} conceded, no games won`, true)}${key('concede:1', `${names.a} conceded, one game won`, true)}${bKey('concede:0', `${names.b} conceded, no games won`)}${bKey('concede:1', `${names.b} conceded, one game won`)}${key('both-lose', L.bothLose, true)}</div></details></div>`;
  }
  const key = (value: string, label: string, wide = false, name: string | null = null): Safe =>
    html`<button type="button" class="${wide ? 'dr-pod-pad__key dr-pod-pad__key--wide' : 'dr-pod-pad__key'}" data-act="${PLAYER_ACT.score}" data-value="${value}"${name === null ? null : html` aria-label="${name}"`}>${label}</button>`;
  const extra = opts.more
    ? html`<div class="dr-pod-pad__extra"><button type="button" class="dr-pod-pad__key dr-pod-pad__key--wide" data-act="${PLAYER_ACT.scoreOther}">${L.another}</button>${key('draw', L.drawNone, true)}${key('id', L.agreedDraw, true)}<div class="dr-pod-pad__concede" role="group" aria-label="${L.concede}"><p class="dr-pod-pad__ask">${L.concede}</p><div class="dr-pod-pad__grid">${key('concede:0', L.concedeNo, false, 'I concede, and I won no games')}${key('concede:1', L.concedeYes, false, 'I concede, and I won one game')}</div></div></div>`
    : null;
  return html`<div class="dr-pod-pad"><div class="dr-pod-pad__grid">${key('g:2:0', 'I won 2-0')}${key('g:2:1', 'I won 2-1')}${key('g:1:2', 'I lost 1-2')}${key('g:0:2', 'I lost 0-2')}</div><div class="dr-pod-pad__row">${key('g:1:1', L.draw11)}<button type="button" class="dr-pod-pad__key dr-pod-pad__key--quiet" data-act="${PLAYER_ACT.scoreMore}" aria-expanded="${opts.more ? 'true' : 'false'}">${L.more}</button></div>${extra}</div>`;
}

// ---------- the ranking editor (section 3.5) ----------

/**
 * Two lists: the order, with Up, Down and Remove on each row, and the Cubes not ranked, with Rank it and an Avoid
 * toggle. No dragging. With `actPrefix: ''` the buttons carry `rank-it` and its kin; with `'h'` they carry
 * `h-rank-it` and its kin. An id the draft no longer offers is left out. `heading` names the order list; left out
 * it is "My order" with no prefix and "Their order" with one, so a page with its own prefix (the home demo, say)
 * can still say "My order". `art: false` draws the tiles and never a Library picture.
 */
export function rankEditor(
  cubes: PublicView['cubes'],
  ballot: { ranking: readonly CubeId[]; avoid: readonly CubeId[] },
  library: ReadonlyMap<string, PublicCube> | null,
  opts: { actPrefix: string; heading?: string; art?: boolean },
): Safe {
  if (cubes.length === 0) return html`<p class="dr-pod-empty">${L.noCubes}</p>`;
  if (cubes.length === 1) return html`<p class="dr-pod-rank__one">${L.oneCube} <strong>${cubes[0].name}</strong>.</p>`;
  const act = (name: string): string => (opts.actPrefix === '' ? name : `${opts.actPrefix}-${name}`);
  const byId = new Map(cubes.map((cube) => [cube.id, cube] as const));
  const lib = (cube: PublicView['cubes'][number]): PublicCube | null => (cube.libraryId === null || library === null ? null : (library.get(cube.libraryId) ?? null));
  const ranked = ballot.ranking.filter((id, i) => byId.has(id) && ballot.ranking.indexOf(id) === i);
  const rest = cubes.filter((cube) => !ranked.includes(cube.id));
  const marks = ballot.avoid.filter((id) => byId.has(id) && !ranked.includes(id));
  const full = marks.length >= DRAFT_LIMITS.avoidMarks;
  const who = (cube: PublicView['cubes'][number]): Safe =>
    html`<span class="dr-pod-rank__who"><span class="dr-pod-rank__name">${cube.name}</span>${ownerLine(cube.owner) === '' ? null : html`<span class="dr-pod-rank__owner">${ownerLine(cube.owner)}</span>`}</span>`;
  const mine = ranked.map((id, i) => {
    const cube = byId.get(id) as PublicView['cubes'][number];
    return html`<li class="dr-pod-rank__row"><span class="dr-pod-rank__num">${i + 1}</span>${who(cube)}<span class="dr-pod-rank__tools"><button type="button" class="dr-pod-rank__btn" data-act="${act('rank-up')}" data-cube="${cube.id}" aria-label="Move ${cube.name} up"${i === 0 ? raw(' disabled') : null}>${ICON.up}</button><button type="button" class="dr-pod-rank__btn" data-act="${act('rank-down')}" data-cube="${cube.id}" aria-label="Move ${cube.name} down"${i === ranked.length - 1 ? raw(' disabled') : null}>${ICON.down}</button><button type="button" class="dr-pod-rank__btn" data-act="${act('rank-remove')}" data-cube="${cube.id}" aria-label="Remove ${cube.name} from the order">${ICON.remove}</button></span></li>`;
  });
  const others = rest.map((cube) => {
    const marked = marks.includes(cube.id);
    const blocked = !marked && full;
    const detail = cubeDetail(lib(cube));
    return html`<li class="${marked ? 'dr-pod-rank__row dr-pod-rank__row--rest dr-pod-rank__row--avoid' : 'dr-pod-rank__row dr-pod-rank__row--rest'}"><span class="dr-pod-rank__pic">${cubeThumb(cube, lib(cube), opts.art !== false)}</span><span class="dr-pod-rank__who"><span class="dr-pod-rank__name">${cube.name}</span>${ownerLine(cube.owner) === '' ? null : html`<span class="dr-pod-rank__owner">${ownerLine(cube.owner)}</span>`}${detail === '' ? null : html`<span class="dr-pod-rank__detail">${detail}</span>`}</span><span class="dr-pod-rank__tools"><button type="button" class="button dr-pod-rank__rank" data-act="${act('rank-it')}" data-cube="${cube.id}" aria-label="Rank ${cube.name}">${L.rankIt}</button><button type="button" class="dr-pod-rank__avoid" data-act="${act('avoid')}" data-cube="${cube.id}" aria-pressed="${marked ? 'true' : 'false'}" aria-label="Avoid ${cube.name}"${blocked ? raw(' disabled') : null}>${marked ? L.avoiding : L.avoid}</button></span></li>`;
  });
  const everyMarked = marks.length > 0 && marks.length >= cubes.length;
  return html`<div class="dr-pod-rank"><section class="dr-pod-rank__mine"><h3 class="dr-pod-rank__head">${opts.heading ?? (opts.actPrefix === '' ? L.myOrder : L.theirOrder)}</h3>${mine.length === 0 ? html`<p class="dr-pod-empty">${L.nothingRanked}</p>` : html`<ol class="dr-pod-rank__list" role="list">${mine}</ol>`}</section><section class="dr-pod-rank__rest"><h3 class="dr-pod-rank__head">${L.notRanked}</h3>${others.length === 0 ? html`<p class="dr-pod-empty">${L.allRanked}</p>` : html`<ul class="dr-pod-rank__list" role="list">${others}</ul>`}${full && rest.some((cube) => !marks.includes(cube.id)) ? html`<p class="dr-hint">${L.markLimit}</p>` : null}${everyMarked ? html`<p class="dr-pod-note">${ICON.alert}<span>${L.marksAll}</span></p>` : null}</section></div>`;
}

// ---------- the QR card ----------

/** Always a light card with dark modules, in both themes, with the typed code beside the QR. */
export function qrCard(svg: Safe, opts: { code: string | null; caption: string }): Safe {
  return html`<figure class="dr-pod-qr"><div class="dr-pod-qr__code">${svg}</div>${opts.code === null ? null : html`<p class="dr-code dr-pod-qr__typed">${opts.code}</p>`}<figcaption class="dr-pod-qr__caption">${opts.caption}</figcaption></figure>`;
}
