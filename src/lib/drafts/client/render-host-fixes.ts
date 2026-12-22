// The views of the pod fixes and the rename: the Fix menu rows of a pod, the tools on a seat row, the "Rename" row
// of the player sheet, and the sheets `pod-cube`, `move`, `repair`, `reseat` and `rename`. Each fix says what will
// happen before the tap. Pure: one context in, escaped HTML out; every string goes through the `html` template.
// Nothing is drawn on a frozen draft. Host pages only (rule R10).
// Spec: docs/drafts/PAGES.md sections 4.4, 4.6, 4.9 and 15.
import { DRAFT_LIMITS } from '../shared.ts';
import type { PodView } from '../shared.ts';
import type { Match, Names, PlayerId } from '../types.ts';
import { HOST_ACT } from './acts.ts';
import type { HostAct } from './acts.ts';
import { canReseat, canTakeOut, cubeChoices, emptyRepair, isReopened, moveTargets, repairCandidates, repairPreview, repairRound, reseatDraft, seatOrder } from './host-fixes.ts';
import type { PodNow } from './host-now.ts';
import { HOST_PAGE_MESSAGES, hostMessageFor, listText } from './host-text.ts';
import { html, raw } from './html.ts';
import type { Safe } from './html.ts';
import type { HostModel, HostSheet } from './model.ts';
import { argAttrs, button, closeButton, count, cubeName, menuItem, playerName, sheetHead, textField, warn } from './render-host-kit.ts';
import type { ConfirmWords, HostCx } from './render-host-kit.ts';

/** The fix views' own labels. */
export const FIX_LABEL = {
  changeCube: "Change this pod's Cube",
  repair: 'Re-pair open matches',
  reseat: 'Change seat order',
  takeOut: 'Take out',
  takeOutLong: 'Take out of the pod',
  move: 'Move',
  moveLong: 'Move to another pod',
  rename: 'Rename',
  cancel: 'Cancel',
  close: 'Close',
  podGone: 'That pod is no longer here.',
  playerGone: 'That player is no longer in the draft.',
  // Change the Cube.
  spareHead: 'Use a Cube not at a pod',
  spareNone: 'Every Cube on offer is at a pod.',
  swapHead: 'Swap Cubes with another pod',
  cubeLive: 'Seats, pairings and results stay as they are. Players see the new Cube name at once, and their seat line then says the Cube was set by hand.',
  cubeClosed: 'The draft is closed, so only the record changes. Pods, results and standings stay as they are.',
  cubeNone: 'There is no other Cube to change to.',
  // Move and take out.
  moveBody: 'They leave this pod and take the last seat at the new one. Their seat line then says they were moved by hand. This works until any pod pairs round 1.',
  takeOutYes: 'Take out',
  // Re-pair.
  repairBody: 'Tick what to pair again. A match with a result stays as it is. A bye goes back in with the players you tick.',
  repairGone: 'That round has changed. There is nothing to pair again here.',
  openHead: 'Open matches',
  lateHead: 'Came late, not in this round',
  lateHint: 'A late player you tick joins this round, and it stops counting as a loss for them.',
  ticked: 'Pair again',
  kept: 'Keep',
  pullOn: 'Join the round',
  pullOff: 'Sit out',
  auto: 'Pair them for me',
  hand: 'Pair by hand',
  modeHead: 'How to pair',
  tickFirst: 'Tick a match or a late player first.',
  newHead: 'New pairings',
  poolHead: 'Still to pair',
  pairsHead: 'Your pairs',
  handHint: 'Tap two names to pair them.',
  byeHint: 'One player gets the bye. Tap their name, then give them the bye.',
  later: 'The pairs follow the Swiss rules. You see them after the tap.',
  undo: 'Undo',
  repairYes: 'Re-pair',
  // Seat order.
  reseatBody: 'Seat 1 is first. Players see their new seat number at once. This works until round 1 is paired.',
  reseatNo: 'The seat order can change only before round 1 and while nobody has dropped.',
  reseatSave: 'Save seat order',
  // Rename.
  renameLabel: 'New name',
  renameBody: 'The new name shows on every screen at once. Their phone, seat and results stay theirs.',
  renameSave: 'Save name',
} as const;

const L = FIX_LABEL;

const notFrozen = (cx: HostCx): boolean => cx.snap.draft.status === 'live' || cx.snap.draft.status === 'closed';
const podOf = (cx: HostCx, podId: string): PodView | null => cx.snap.pods.find((pod) => pod.id === podId) ?? null;
const way = (label: string = L.close): Safe => html`<p class="dr-h-actions">${closeButton(label, true)}</p>`;
const gone = (head: string, words: string): Safe => html`${sheetHead(head)}<p>${words}</p>${way()}`;

/** A button that stays on the page while it cannot be used: `aria-disabled`, which every controller ignores taps on. */
function gated(act: HostAct, label: string, args: Record<string, string>, on: boolean): Safe {
  return html`<button type="button" class="button button--ghost" data-act="${act}"${argAttrs(args)}${on ? null : raw(' aria-disabled="true"')}>${label}</button>`;
}

/** Rows for a pod's Fix menu: change the Cube, pair open matches again, change the seat order. Empty for none. */
export function fixTools(cx: HostCx, now: PodNow): Safe[] {
  if (!notFrozen(cx)) return [];
  const pod = now.pod;
  const tools: Safe[] = [];
  const cubes = cubeChoices(cx.snap, pod);
  if (cubes.spare.length > 0 || cubes.swaps.length > 0) tools.push(button(HOST_ACT.podCubeOpen, L.changeCube, { pod: pod.id }));
  if (repairRound(cx.snap, pod) !== null) tools.push(button(HOST_ACT.repairOpen, L.repair, { pod: pod.id }));
  if (canReseat(cx.snap, pod)) tools.push(button(HOST_ACT.reseatOpen, L.reseat, { pod: pod.id }));
  return tools;
}

/** The tools on one seat row of a pod: take out and move. Null for none, and for a player who has dropped. */
export function seatRowTools(cx: HostCx, now: PodNow, playerId: PlayerId): Safe | null {
  const pod = now.pod;
  const player = pod.state.players.find((item) => item.id === playerId) ?? null;
  if (player === null || player.droppedAfter !== null) return null;
  const takeOut = canTakeOut(cx.snap, pod);
  const move = moveTargets(cx.snap, pod).length > 0;
  if (!takeOut && !move) return null;
  const name = playerName(cx.names, playerId);
  const args = argAttrs({ pod: pod.id, player: playerId });
  return html`<span class="dr-h-fix-rowtools">${
    move ? html`<button type="button" class="dr-quiet" data-act="${HOST_ACT.moveOpen}"${args} aria-label="${L.moveLong}: ${name}">${L.move}</button>` : null
  }${takeOut ? html`<button type="button" class="dr-quiet" data-act="${HOST_ACT.takeOut}"${args} aria-label="${L.takeOutLong}: ${name}">${L.takeOut}</button>` : null}</span>`;
}

/** The "Rename" row of the player sheet, live and in the fix window. Null when a rename is not allowed. */
export function renameItem(cx: HostCx, playerId: PlayerId): Safe | null {
  if (!notFrozen(cx) || !cx.snap.players.some((player) => player.id === playerId)) return null;
  return menuItem(HOST_ACT.renameOpen, L.rename, { player: playerId });
}

// ---------- the sheets ----------

function podCubeSheet(cx: HostCx, sheet: Extract<HostSheet, { kind: 'pod-cube' }>): Safe {
  const pod = podOf(cx, sheet.podId);
  if (pod === null || !notFrozen(cx)) return gone(L.changeCube, L.podGone);
  const { spare, swaps } = cubeChoices(cx.snap, pod);
  const mine = cubeName(cx.names, pod.cubeId);
  const head = sheetHead(`Change the Cube at pod ${pod.table}`);
  const lead = html`<p class="dr-h-lead">Now: ${mine}</p>`;
  if (spare.length === 0 && swaps.length === 0) return html`${head}${lead}<p>${L.cubeNone}</p>${way()}`;
  const spareList =
    spare.length === 0
      ? html`<p class="dr-hint">${L.spareNone}</p>`
      : html`<div class="dr-h-choices">${spare.map(
          (cubeId) =>
            html`<button type="button" class="dr-h-choice dr-h-fix-choice" data-act="${HOST_ACT.podCubeSet}"${argAttrs({ pod: pod.id, cube: cubeId })}><span>${cubeName(cx.names, cubeId)}</span><span class="dr-h-fix-choice__sub">Pod ${pod.table} gets this Cube. ${mine} is then at no pod.</span></button>`,
        )}</div>`;
  const swapList =
    swaps.length === 0
      ? null
      : html`<h4 class="dr-h-sub">${L.swapHead}</h4><div class="dr-h-choices">${swaps.map((other) => {
          const theirs = cubeName(cx.names, other.cubeId);
          return html`<button type="button" class="dr-h-choice dr-h-fix-choice" data-act="${HOST_ACT.podCubeSwap}"${argAttrs({ pod: pod.id, id: other.id })}><span>Pod ${other.table}, ${theirs}</span><span class="dr-h-fix-choice__sub">Pod ${pod.table} gets ${theirs}. Pod ${other.table} gets ${mine}.</span></button>`;
        })}</div>`;
  return html`${head}${lead}<p>${cx.live ? L.cubeLive : L.cubeClosed}</p><h4 class="dr-h-sub">${L.spareHead}</h4>${spareList}${swapList}${way(L.cancel)}`;
}

function moveSheet(cx: HostCx, sheet: Extract<HostSheet, { kind: 'move' }>): Safe {
  const pod = podOf(cx, sheet.podId);
  const name = playerName(cx.names, sheet.playerId);
  const head = sheetHead(`Move ${name} to another pod`);
  if (pod === null || !pod.state.players.some((player) => player.id === sheet.playerId)) return html`${head}<p>${pod === null ? L.podGone : `${name} is no longer at this pod.`}</p>${way()}`;
  const targets = moveTargets(cx.snap, pod);
  if (targets.length === 0) return html`${head}<p>${HOST_PAGE_MESSAGES.started}</p>${way()}`;
  return html`${head}<p class="dr-h-lead">Now at pod ${pod.table}, ${cubeName(cx.names, pod.cubeId)}</p><p>${L.moveBody}</p><div class="dr-h-choices">${targets.map(
    (to) =>
      html`<button type="button" class="dr-h-choice" data-act="${HOST_ACT.moveTo}"${argAttrs({ pod: pod.id, player: sheet.playerId, id: to.id })}>Pod ${to.table}, ${cubeName(cx.names, to.cubeId)}, ${count(to.state.players.length, 'player', 'players')}</button>`,
  )}</div>${way(L.cancel)}`;
}

const matchWords = (match: Match, names: Names): string =>
  match.b === null ? `Bye: ${playerName(names, match.a)}` : `${match.table === null ? 'Match' : `Match ${match.table}`}: ${playerName(names, match.a)} and ${playerName(names, match.b)}`;

/** One tick row: a button that reads as a check box, with its state in words beside the name. */
function tick(act: HostAct, args: Record<string, string>, label: string, on: boolean, stateOn: string, stateOff: string): Safe {
  return html`<li><button type="button" class="dr-h-fix-tick" role="checkbox" aria-checked="${on ? 'true' : 'false'}" data-act="${act}"${argAttrs(args)}><span class="dr-h-fix-tick__box" aria-hidden="true"></span><span class="dr-h-fix-tick__label">${label}</span><span class="dr-h-fix-tick__state">${on ? stateOn : stateOff}</span></button></li>`;
}

function repairSheet(cx: HostCx, sheet: Extract<HostSheet, { kind: 'repair' }>): Safe {
  const pod = podOf(cx, sheet.podId);
  if (pod === null) return gone(L.repair, L.podGone);
  const head = sheetHead(`Re-pair round ${sheet.round} at pod ${pod.table}`);
  if (repairRound(cx.snap, pod) !== sheet.round) return html`${head}<p>${L.repairGone}</p>${way()}`;
  const draft = cx.model.ui.repair ?? emptyRepair();
  const names = cx.names;
  const { open, late } = repairCandidates(pod);
  const openList =
    open.length === 0
      ? null
      : html`<h4 class="dr-h-sub">${L.openHead}</h4><ul class="dr-h-fix-ticks" role="list">${open.map((match) => tick(HOST_ACT.repairToggle, { player: match.a, value: 'reopen' }, matchWords(match, names), isReopened(draft, match), L.ticked, L.kept))}</ul>`;
  const lateList =
    late.length === 0
      ? null
      : html`<h4 class="dr-h-sub">${L.lateHead}</h4><ul class="dr-h-fix-ticks" role="list">${late.map((id) => tick(HOST_ACT.repairToggle, { player: id, value: 'pull' }, playerName(names, id), draft.pullIn.includes(id), L.pullOn, L.pullOff))}</ul><p class="dr-hint">${L.lateHint}</p>`;
  const mode = (hand: boolean, label: string): Safe =>
    html`<button type="button" class="dr-h-fix-mode" aria-pressed="${draft.hand === hand ? 'true' : 'false'}" data-act="${HOST_ACT.repairMode}" data-value="${hand ? 'hand' : 'auto'}">${label}</button>`;
  const modes = html`<div class="dr-h-fix-modes" role="group" aria-label="${L.modeHead}">${mode(false, L.auto)}${mode(true, L.hand)}</div>`;

  const look = repairPreview(pod, draft);
  const nothingTicked = draft.reopen.length === 0 && draft.pullIn.length === 0;
  // New matches are listed without a match number: the server picks the numbers.
  const lines = (matches: readonly Match[]): Safe =>
    html`<ul class="dr-h-fix-list" role="list">${matches.map((match) => html`<li>${match.b === null ? `Bye: ${playerName(names, match.a)}` : `${playerName(names, match.a)} and ${playerName(names, match.b)}`}</li>`)}</ul>`;
  const pairs =
    !draft.hand || draft.pairs.length === 0
      ? null
      : html`<h4 class="dr-h-sub">${L.pairsHead}</h4><ul class="dr-h-fix-pairs" role="list">${draft.pairs.map(([a, b], index) => {
          const words = b === null ? `${playerName(names, a)} has the bye` : `${playerName(names, a)} and ${playerName(names, b)}`;
          return html`<li><span>${words}</span><button type="button" class="dr-quiet" data-act="${HOST_ACT.repairUnpair}" data-value="${String(index)}" aria-label="${L.undo}: ${words}">${L.undo}</button></li>`;
        })}</ul>`;
  let preview: Safe;
  if (!look.ok) {
    preview = look.error === 'nothing-to-repair' && nothingTicked ? html`<p class="dr-hint" role="status">${L.tickFirst}</p>` : html`${pairs}${warn(hostMessageFor({ error: look.error, from: 'pod' }, cx.model.nowMs))}`;
  } else if (!look.ready) {
    const pick = draft.pick !== null && look.pool.includes(draft.pick) ? draft.pick : null;
    const odd = look.pool.length % 2 === 1;
    preview = html`${pairs}<h4 class="dr-h-sub">${L.poolHead}</h4><p class="dr-hint">${odd ? L.byeHint : L.handHint}</p><div class="dr-h-fix-pool">${look.pool.map(
      (id) => html`<button type="button" class="dr-h-fix-name" aria-pressed="${pick === id ? 'true' : 'false'}" data-act="${HOST_ACT.repairPick}" data-player="${id}">${playerName(names, id)}</button>`,
    )}</div>${odd && pick !== null ? html`<p class="dr-h-actions">${button(HOST_ACT.repairBye, `Give ${playerName(names, pick)} the bye`)}</p>` : null}`;
  } else if (look.exact) {
    preview = html`${pairs}<h4 class="dr-h-sub">${L.newHead}</h4>${lines(look.fresh)}`;
  } else {
    preview = html`<p role="status">${count(look.all.length, 'player is', 'players are')} paired again: ${listText(look.all.map((id) => playerName(names, id)))}. ${L.later}</p>`;
  }
  const ready = look.ok && look.ready;
  return html`${head}<p>${L.repairBody}</p>${openList}${lateList}${modes}<div class="dr-h-fix-preview">${preview}</div><p class="dr-h-actions">${closeButton(L.cancel, true)}${gated(HOST_ACT.repairYes, L.repairYes, { pod: pod.id, round: String(sheet.round) }, ready)}</p>`;
}

function reseatSheet(cx: HostCx, sheet: Extract<HostSheet, { kind: 'reseat' }>): Safe {
  const pod = podOf(cx, sheet.podId);
  if (pod === null) return gone(L.reseat, L.podGone);
  const head = sheetHead(`Seat order at pod ${pod.table}`);
  if (!canReseat(cx.snap, pod)) return html`${head}<p>${L.reseatNo}</p>${way()}`;
  const order = reseatDraft(pod, cx.model.ui.reseat);
  const changed = order.join('|') !== seatOrder(pod).join('|');
  const step = (act: HostAct, id: PlayerId, label: string, sign: string, off: boolean): Safe =>
    html`<button type="button" class="dr-h-fix-step" data-act="${act}" data-player="${id}" aria-label="${label}"${off ? raw(' aria-disabled="true"') : null}>${sign}</button>`;
  return html`${head}<p>${L.reseatBody}</p><ol class="dr-h-fix-order">${order.map((id, index) => {
    const name = playerName(cx.names, id);
    return html`<li class="dr-h-fix-order__row"><span class="dr-h-seats__num">${index + 1}</span><span class="dr-h-seats__name">${name}</span>${step(HOST_ACT.reseatUp, id, `Move ${name} up`, 'Up', index === 0)}${step(HOST_ACT.reseatDown, id, `Move ${name} down`, 'Down', index === order.length - 1)}</li>`;
  })}</ol><p class="dr-h-actions">${closeButton(L.cancel, true)}${gated(HOST_ACT.reseatSave, L.reseatSave, { pod: pod.id }, changed)}</p>`;
}

function renameSheet(cx: HostCx, sheet: Extract<HostSheet, { kind: 'rename' }>): Safe {
  if (renameItem(cx, sheet.playerId) === null) return gone(L.rename, L.playerGone);
  const name = playerName(cx.names, sheet.playerId);
  return html`${sheetHead(`Rename ${name}`)}<p>${L.renameBody}</p><div class="dr-h-fix-form" data-part="sheet.form"></div><p class="dr-h-actions">${closeButton(L.cancel, true)}${button(HOST_ACT.renameSave, L.renameSave, { player: sheet.playerId })}</p>`;
}

/** The body of the `pod-cube`, `move`, `repair`, `reseat` or `rename` sheet; null for any other sheet. The rename sheet holds the part `sheet.form`. */
export function fixSheet(cx: HostCx, sheet: HostSheet): Safe | null {
  switch (sheet.kind) {
    case 'pod-cube':
      return podCubeSheet(cx, sheet);
    case 'move':
      return moveSheet(cx, sheet);
    case 'repair':
      return repairSheet(cx, sheet);
    case 'reseat':
      return reseatSheet(cx, sheet);
    case 'rename':
      return renameSheet(cx, sheet);
    default:
      return null;
  }
}

/** The nested part `sheet.form` while the rename sheet is open: the `renameHandle` field, from UI state only. Null at any other time. */
export function fixForm(model: HostModel): Safe | null {
  if (model.ui.sheet?.kind !== 'rename') return null;
  const refused = model.ui.formError ?? null;
  return textField({
    id: 'dr-h-rename',
    field: 'renameHandle',
    label: L.renameLabel,
    value: model.ui.form?.renameHandle ?? '',
    hint: `${DRAFT_LIMITS.handle.min} to ${DRAFT_LIMITS.handle.max} characters. Letters, numbers and spaces work.`,
    error: refused !== null && refused.field === 'renameHandle' ? refused.words : null,
    maxlength: DRAFT_LIMITS.handle.max,
    enterkeyhint: 'done',
  });
}

/** The words of the confirm sheet for a fix act (`takeOutYes`); null for any other act. */
export function fixConfirm(cx: HostCx, act: HostAct, args: Readonly<Record<string, string>>): ConfirmWords | null {
  if (act !== HOST_ACT.takeOutYes) return null;
  const pod = typeof args.pod === 'string' ? podOf(cx, args.pod) : null;
  const name = typeof args.player === 'string' ? playerName(cx.names, args.player) : 'this player';
  const where = pod === null ? 'the pod' : `pod ${pod.table}`;
  return {
    head: `Take ${name} out of ${where}?`,
    body: `${name} goes back to waiting for a seat. You can seat them at a pod again from Players. This works until round 1 is paired.`,
    yes: L.takeOutYes,
  };
}
