// The owner's drafts page as named parts of Safe markup: the setup checks, what clean-up did, the newest drafts
// with Delete and its naming confirm, and the newest errors. Titles and error details are user text, so they pass
// through html.ts like any other. It holds no drafts secret. Spec: docs/drafts/PAGES.md section 10.3.
import type { OwnerList } from '../shared.ts';
import { PAGES } from './app.ts';
import { html } from './html.ts';
import type { Safe } from './html.ts';
import { routeHash } from './route.ts';

/** Taps on the owner page. `remove` and `confirm` carry the draft id in `data-id`. */
export const OWNER_ACT = { reload: 'owner-reload', remove: 'owner-remove', confirm: 'owner-confirm', cancel: 'owner-cancel' } as const;
export type OwnerAct = (typeof OWNER_ACT)[keyof typeof OWNER_ACT];

/** Every word the owner page shows. */
export const OWNER_LABEL = {
  loading: 'Loading the drafts.',
  failed: 'Could not load the drafts. Try again.',
  offline: 'Could not reach the site. Try again.',
  badToken: 'That token did not work.',
  badAnswer: 'The answer was not a drafts list. Try again.',
  deleteFailed: 'That did not delete. Try again.',
  deleted: 'Deleted',
  reload: 'Load again',

  checksHead: 'Setup checks',
  checksAllOk: 'Every check is OK.',
  checksNone: 'No checks came back.',
  ok: 'OK',
  fix: 'Needs a fix',

  cleanupHead: 'Clean-up',
  cleanupRan: 'Clean-up just ran:',

  draftsHead: 'Newest drafts',
  draftsCaption: 'The newest 50 drafts, newest first',
  draftsEmpty: 'No drafts yet.',
  colTitle: 'Title',
  colStatus: 'Status',
  colPractice: 'Practice',
  colMade: 'Made with',
  colPlayers: 'Players',
  colCreated: 'Created',
  colCloses: 'Closes',
  colClosed: 'Closed',
  colOpen: 'Public view',
  colDelete: 'Delete',
  live: 'Live',
  closed: 'Closed',
  frozen: 'Frozen',
  yes: 'Yes',
  no: 'No',
  madeKey: 'Host key',
  madeOpen: 'Open',
  notClosed: 'Not yet',
  open: 'Open',
  noLink: 'No link',
  remove: 'Delete',
  scroll: 'Scroll sideways to see every column.',

  errorsHead: 'Newest errors',
  errorsCaption: 'The newest 20 errors, newest first',
  errorsEmpty: 'No errors on record.',
  colWhen: 'When',
  colRoute: 'Route',
  colCode: 'Code',
  colDetail: 'Detail',
  colDraft: 'Draft',
  noDraft: 'None',

  confirmHead: 'Delete this draft?',
  confirmEnd: 'The draft and everything in it are gone for good.',
  cancel: 'Cancel',
  confirm: 'Delete',
  deleting: 'Deleting',

  justNow: 'just now',
  soon: 'in under a minute',
} as const satisfies Readonly<Record<string, string>>;

const L = OWNER_LABEL;

/** `confirmId` is the draft whose delete confirm is open, or null. `message` is one line for the `msg` part. */
export type OwnerUi = { state: 'loading' | 'auth' | 'ready' | 'failed'; list: OwnerList | null; message: string | null; confirmId: string | null; busy: boolean };

type DraftRow = OwnerList['drafts'][number];
type ErrorRow = OwnerList['errors'][number];

/** The id the page's dialog names itself by (`aria-labelledby`). */
export const OWNER_CONFIRM_TITLE_ID = 'do-confirm-title';

// ---------- times ----------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** How far `atMs` is from now, in words: "3 hours ago", "in 2 days". */
function distance(atMs: number, nowMs: number): string {
  const gap = Math.abs(atMs - nowMs);
  const ahead = atMs > nowMs;
  if (gap < MINUTE) return ahead ? L.soon : L.justNow;
  let words: string;
  if (gap < HOUR) words = count(Math.floor(gap / MINUTE), 'minute', 'minutes');
  else if (gap < 2 * DAY) words = count(Math.floor(gap / HOUR), 'hour', 'hours');
  else words = count(Math.floor(gap / DAY), 'day', 'days');
  return ahead ? `in ${words}` : `${words} ago`;
}

/** "Dec 12, 7:05 PM", with the year when it is not this year. Built from parts, so no odd spaces come through. */
function clockWords(atMs: number, nowMs: number, timeZone: string | undefined): string {
  const read = (ms: number): Record<string, string> => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(ms);
    const out: Record<string, string> = {};
    for (const part of parts) out[part.type] = part.value;
    return out;
  };
  const at = read(atMs);
  const year = at.year === read(nowMs).year ? '' : `, ${at.year}`;
  return `${at.month} ${at.day}${year}, ${at.hour}:${at.minute} ${at.dayPeriod}`;
}

/** One time cell: the day and time, then how far off it is. A string that is no date is shown as it came. */
function when(iso: string, nowMs: number, timeZone: string | undefined): Safe {
  const atMs = Date.parse(iso);
  if (!Number.isFinite(atMs)) return html`${iso}`;
  let words: string;
  try {
    words = clockWords(atMs, nowMs, timeZone);
  } catch {
    // A time zone name this device does not know.
    words = clockWords(atMs, nowMs, 'UTC');
  }
  return html`<time datetime="${iso}">${words}</time> <span class="do-far">(${distance(atMs, nowMs)})</span>`;
}

// ---------- the parts ----------

function msgPart(ui: OwnerUi): Safe | null {
  let text = ui.message;
  if (text === null && ui.state === 'loading' && ui.list === null) text = L.loading;
  if (text === null && ui.state === 'failed') text = L.failed;
  if (text === null || text === '') return null;
  return html`<p class="do-msg">${text}</p>`;
}

function checksPart(list: OwnerList): Safe {
  const bad = list.checks.filter((row) => !row.ok).length;
  let summary: string;
  if (list.checks.length === 0) summary = L.checksNone;
  else if (bad === 0) summary = L.checksAllOk;
  else summary = `${bad} of ${count(list.checks.length, 'check', 'checks')} ${bad === 1 ? 'needs' : 'need'} a fix.`;
  const rows = list.checks.map(
    (row) => html`<li class="do-check ${row.ok ? 'do-check--ok' : 'do-check--fix'}"><strong class="do-check__state">${row.ok ? L.ok : L.fix}</strong> <span class="do-check__says">${row.says}</span></li>`,
  );
  return html`<section class="do-block" aria-labelledby="do-checks-head">
    <h2 id="do-checks-head">${L.checksHead}</h2>
    <p class="do-note">${summary}</p>
    ${rows.length > 0 ? html`<ul class="do-checks">${rows}</ul>` : null}
  </section>`;
}

function cleanupPart(list: OwnerList): Safe {
  const run = list.cleanup;
  const says = 'failed' in run ? run.failed : `${L.cleanupRan} closed ${run.closed}, froze ${run.frozen}, deleted ${run.deleted}.`;
  return html`<section class="do-block" aria-labelledby="do-cleanup-head">
    <h2 id="do-cleanup-head">${L.cleanupHead}</h2>
    <p class="${'failed' in run ? 'do-note do-note--fix' : 'do-note'}">${says}</p>
  </section>`;
}

const STATUS_WORDS: Readonly<Record<string, string>> = { live: L.live, closed: L.closed, frozen: L.frozen };

function draftRow(row: DraftRow, nowMs: number, timeZone: string | undefined): Safe {
  const hash = routeHash({ slug: row.slug, view: null, pod: null });
  const link =
    hash === '' ? html`${L.noLink}` : html`<a class="do-link" href="${PAGES.home}${hash}" aria-label="${L.open} ${row.title}">${L.open}</a>`;
  return html`<tr>
    <th scope="row" class="do-title">${row.title}</th>
    <td>${STATUS_WORDS[row.status] ?? row.status}</td>
    <td>${row.practice ? L.yes : L.no}</td>
    <td>${row.createdHow === 'key' ? L.madeKey : L.madeOpen}</td>
    <td class="do-num">${row.players}</td>
    <td>${when(row.createdAt, nowMs, timeZone)}</td>
    <td>${when(row.closesAt, nowMs, timeZone)}</td>
    <td>${row.closedAt === null ? L.notClosed : when(row.closedAt, nowMs, timeZone)}</td>
    <td>${link}</td>
    <td><button class="button button--ghost do-button" type="button" data-act="${OWNER_ACT.remove}" data-id="${row.id}" aria-label="${L.remove} ${row.title}">${L.remove}</button></td>
  </tr>`;
}

function draftsPart(list: OwnerList, nowMs: number, timeZone: string | undefined): Safe {
  const body =
    list.drafts.length === 0
      ? html`<p class="do-note">${L.draftsEmpty}</p>`
      : html`<p class="do-note">Showing ${count(list.drafts.length, 'draft', 'drafts')}. ${L.scroll}</p>
          <div class="do-scroll" role="region" aria-labelledby="do-drafts-head" tabindex="0">
            <table class="do-table">
              <caption class="visually-hidden">${L.draftsCaption}</caption>
              <thead>
                <tr>
                  <th scope="col">${L.colTitle}</th>
                  <th scope="col">${L.colStatus}</th>
                  <th scope="col">${L.colPractice}</th>
                  <th scope="col">${L.colMade}</th>
                  <th scope="col">${L.colPlayers}</th>
                  <th scope="col">${L.colCreated}</th>
                  <th scope="col">${L.colCloses}</th>
                  <th scope="col">${L.colClosed}</th>
                  <th scope="col">${L.colOpen}</th>
                  <th scope="col">${L.colDelete}</th>
                </tr>
              </thead>
              <tbody>${list.drafts.map((row) => draftRow(row, nowMs, timeZone))}</tbody>
            </table>
          </div>`;
  return html`<section class="do-block" aria-labelledby="do-drafts-head">
    <h2 id="do-drafts-head">${L.draftsHead}</h2>
    ${body}
  </section>`;
}

function errorRow(row: ErrorRow, list: OwnerList, nowMs: number, timeZone: string | undefined): Safe {
  let draft: string = L.noDraft;
  if (row.draftId !== null) draft = list.drafts.find((item) => item.id === row.draftId)?.title ?? row.draftId;
  return html`<tr>
    <td>${when(row.at, nowMs, timeZone)}</td>
    <td class="do-code">${row.route}</td>
    <td class="do-code">${row.code}</td>
    <td class="do-detail">${row.detail}</td>
    <td class="do-title">${draft}</td>
  </tr>`;
}

function errorsPart(list: OwnerList, nowMs: number, timeZone: string | undefined): Safe {
  const body =
    list.errors.length === 0
      ? html`<p class="do-note">${L.errorsEmpty}</p>`
      : html`<p class="do-note">Showing ${count(list.errors.length, 'error', 'errors')}. ${L.scroll}</p>
          <div class="do-scroll" role="region" aria-labelledby="do-errors-head" tabindex="0">
            <table class="do-table">
              <caption class="visually-hidden">${L.errorsCaption}</caption>
              <thead>
                <tr>
                  <th scope="col">${L.colWhen}</th>
                  <th scope="col">${L.colRoute}</th>
                  <th scope="col">${L.colCode}</th>
                  <th scope="col">${L.colDetail}</th>
                  <th scope="col">${L.colDraft}</th>
                </tr>
              </thead>
              <tbody>${list.errors.map((row) => errorRow(row, list, nowMs, timeZone))}</tbody>
            </table>
          </div>`;
  return html`<section class="do-block" aria-labelledby="do-errors-head">
    <h2 id="do-errors-head">${L.errorsHead}</h2>
    ${body}
  </section>`;
}

/** The body of the confirm dialog. Cancel comes first and takes the focus, since Delete cannot be undone. */
function confirmPart(ui: OwnerUi): Safe | null {
  if (ui.confirmId === null || ui.list === null) return null;
  const row = ui.list.drafts.find((item) => item.id === ui.confirmId);
  if (row === undefined) return null;
  return html`<h2 id="${OWNER_CONFIRM_TITLE_ID}">${L.confirmHead}</h2>
    <p class="do-confirm__says">Delete <strong>${row.title}</strong>? ${L.confirmEnd}</p>
    <div class="do-actions">
      <button class="button button--ghost do-button" type="button" data-act="${OWNER_ACT.cancel}" data-focus ${ui.busy ? html`disabled` : null}>${L.cancel}</button>
      <button class="button do-button do-button--danger" type="button" data-act="${OWNER_ACT.confirm}" data-id="${row.id}" ${ui.busy ? html`disabled` : null}>${ui.busy ? L.deleting : L.confirm}</button>
    </div>`;
}

/**
 * Parts: `msg`, `checks`, `cleanup`, `drafts`, `errors` and `confirm`. The list parts are drawn whenever a list is
 * held, so a reload keeps the page still. Times show in `opts.timeZone`, or in the device's own zone without it.
 */
export function renderOwner(ui: OwnerUi, nowMs: number, opts: { timeZone?: string } = {}): Readonly<Record<string, Safe | null>> {
  const list = ui.state === 'auth' ? null : ui.list;
  const timeZone = opts.timeZone;
  return {
    msg: msgPart(ui),
    checks: list === null ? null : checksPart(list),
    cleanup: list === null ? null : cleanupPart(list),
    drafts: list === null ? null : draftsPart(list, nowMs, timeZone),
    errors: list === null ? null : errorsPart(list, nowMs, timeZone),
    confirm: ui.state === 'auth' ? null : confirmPart(ui),
  };
}
