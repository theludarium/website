// The More tab's activity list and the fix window card of a closed draft. Pure: one context in, escaped HTML out.
// Every string goes through the `html` template, so a handle or a link label in a log line is always escaped.
// Nothing here reads a clock. Host pages only.
// Spec: docs/drafts/PAGES.md sections 4.7, 4.9 and 15.
import { DRAFT_LIMITS } from '../shared.ts';
import { HOST_ACT } from './acts.ts';
import { logLines } from './host-log.ts';
import { dayTimeText } from './host-now.ts';
import { html } from './html.ts';
import type { Safe } from './html.ts';
import { button } from './render-host-kit.ts';
import type { HostCx } from './render-host-kit.ts';
import { fixWindowEnds } from './select.ts';
import { timeText } from './text.ts';

/** The log views' own labels. */
export const LOG_LABEL = {
  activity: 'Activity',
  activityHint: 'The newest 30 changes to this draft, newest first.',
  activityEmpty: 'Nothing has happened yet.',
  flagged: 'Check this',
  fixHead: 'Fixes are still open',
  fixUntil: 'You can fix this draft until',
  fixWhile: `You can fix this draft for ${DRAFT_LIMITS.fixWindowDays} days after it closed.`,
  fixList: 'What you can still fix',
  fixReopen: 'Reopen a pod',
  fixResult: 'Set or change a result',
  fixFinish: 'Finish a pod',
  fixCube: "Change a pod's Cube",
  fixRename: 'Rename a player',
  fixWhere: 'Results and Cubes are on the Pods tab. Names are on the Players tab.',
  fixReopenFirst: 'A finished pod takes no changes until you reopen it.',
} as const;

const L = LOG_LABEL;

/**
 * The More tab's activity card: a closed-by-default list of the newest 30 log lines in words, newest first, each
 * with the time it landed. A report that hosts should check carries a "Check this" chip, in words and not by
 * color alone. The page keeps the list open across a poll once a host opened it.
 */
export function activitySection(cx: HostCx): Safe {
  const lines = logLines(cx.snap, cx.names);
  const body =
    lines.length === 0
      ? html`<p class="dr-h-empty">${L.activityEmpty}</p>`
      : html`<p class="dr-hint">${L.activityHint}</p><ol class="dr-h-log__list" role="list">${lines.map((line) => {
          const at = timeText(line.atMs);
          return html`<li class="${line.flagged ? 'dr-h-log__row dr-h-log__row--flag' : 'dr-h-log__row'}"><span class="dr-h-log__time">${at}</span><span class="dr-h-log__text">${line.text}${
            line.flagged ? html` <span class="dr-chip dr-chip--warn dr-h-log__flag">${L.flagged}</span>` : null
          }</span></li>`;
        })}</ol>`;
  return html`<section class="card dr-h-log"><details class="dr-h-log__more"><summary>${L.activity}</summary><div class="dr-stack dr-h-log__body">${body}</div></details></section>`;
}

/**
 * On a closed draft: what can still be fixed, until when, and one button per pod to go and fix it. Null on a live
 * draft, and on a frozen one, where nothing can change.
 */
export function fixWindowCard(cx: HostCx): Safe | null {
  if (cx.snap.draft.status !== 'closed') return null;
  const ends = fixWindowEnds(cx.snap);
  const until = ends === null ? '' : dayTimeText(ends);
  const pods = [...cx.snap.pods].sort((a, b) => a.table - b.table);
  const things = [L.fixReopen, L.fixResult, L.fixFinish, L.fixCube, L.fixRename];
  return html`<section class="card dr-stack dr-h-log-fix"><h3 class="dr-h-head">${L.fixHead}</h3><p>${until === '' ? L.fixWhile : `${L.fixUntil} ${until}.`}</p><h4 class="dr-h-log-fix__sub">${L.fixList}</h4><ul class="dr-h-log-fix__list" role="list">${things.map(
    (thing) => html`<li>${thing}</li>`,
  )}</ul><p class="dr-hint">${L.fixWhere} ${L.fixReopenFirst}</p>${
    pods.length === 0 ? null : html`<p class="dr-h-actions">${pods.map((pod) => button(HOST_ACT.goPod, `Go to pod ${pod.table}`, { pod: pod.id }))}</p>`
  }</section>`;
}
