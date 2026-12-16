// The names of every tap on the Cube drafts pages, and the score keys. This file is the whole contract between the
// render modules, which write a name into `data-act`, and the controllers, which act on it. Data only, no markup.
// A control carries its arguments in `data-id`, `data-cube`, `data-pod`, `data-round`, `data-player` or `data-value`.
// Each key's value is the key in kebab case. Every act here is M1; a later control adds its own constant when it is
// built. Owned by the orchestrator after step 0: a new act name goes through it.
// Spec: docs/drafts/PAGES.md sections 14 and 15 (the three act tables).
import type { ResultInput } from '../types.ts';

/**
 * Score buttons carry one of these keys in `data-value`. Each maps to a result as the tapping player tells it, their
 * own games first. On the host pad the first name shown is side a. `both-lose` is on the host pad only. Every choice
 * is still checked with `readResult` before it is sent.
 */
export const SCORE_KEYS: Readonly<Record<string, ResultInput>> = Object.freeze({
  'g:2:0': { kind: 'games', won: 2, lost: 0 },
  'g:2:1': { kind: 'games', won: 2, lost: 1 },
  'g:1:2': { kind: 'games', won: 1, lost: 2 },
  'g:0:2': { kind: 'games', won: 0, lost: 2 },
  'g:1:1': { kind: 'games', won: 1, lost: 1 },
  draw: { kind: 'draw' },
  id: { kind: 'intentional-draw' },
  'concede:0': { kind: 'concede' },
  'concede:1': { kind: 'concede', won: 1 },
  'both-lose': { kind: 'double-loss' },
});

/** Taps on the player page. */
export const PLAYER_ACT = {
  /** Reads `ui.code`: find the draft behind the cleaned door code. */
  go: 'go',
  /** `data-id` (slug): sets `#d=`. */
  openDraft: 'open-draft',
  /** `data-id` (slug): removes the list entry. */
  forgetDraft: 'forget-draft',
  /** Reads `ui.pasted`: read the pasted link, then route. */
  pasteOpen: 'paste-open',
  /** Loads the demo chunk. */
  tryDemo: 'try-demo',
  /** Join with the typed name. */
  join: 'join',
  /** Join with the saved name. */
  joinSaved: 'join-saved',
  /** Sheet `pick-name`. */
  pickName: 'pick-name',
  /** `data-player`: re-attach as that player. */
  thatsMe: 'thats-me',
  /** Focus the name field. */
  otherName: 'other-name',
  /** Close the sheet and stay as the current player. */
  stay: 'stay',
  /** `data-player`: re-attach with `switch`. */
  switchPlayer: 'switch-player',
  /** Sets `ui.watching`. With `data-value="off"` it ends watching and takes the door stored for this tab back. */
  watch: 'watch',
  /** `data-value` (`now`, `pod`, `standings`, `cubes`): `pushState` with `v=`. */
  tab: 'tab',
  /** `data-pod`: `pushState` with `p=`. */
  pod: 'pod',
  /** `data-value` (`on`, `off`): local. */
  eventStandings: 'event-standings',
  /** `data-cube`: a local edit, then the ranking is sent after the delay. The same for the four below. */
  rankIt: 'rank-it',
  rankUp: 'rank-up',
  rankDown: 'rank-down',
  rankRemove: 'rank-remove',
  avoid: 'avoid',
  /** `data-value` (a `SCORE_KEYS` key): sheet `confirm-score`. */
  score: 'score',
  /** Opens More on the pad. */
  scoreMore: 'score-more',
  /** Sheet `other-score`. */
  scoreOther: 'score-other',
  /** `data-id` (`won`, `lost`, `drawn`) and `data-value`: local, the three pickers. */
  scorePick: 'score-pick',
  /** Reads the sheet: sends the result. */
  sendScore: 'send-score',
  /** Opens the pad again. */
  changeScore: 'change-score',
  /** Sends the stored result, told from this side. */
  agree: 'agree',
  /** Sheet `me`. */
  me: 'me',
  /** Sheet `release`. */
  release: 'release',
  /** Sends `release`. */
  releaseYes: 'release-yes',
  /** Sheet `drop`. */
  drop: 'drop',
  /** `data-value` (`0`, `1` game won): sends `drop`. */
  dropYes: 'drop-yes',
  /** Sheet `phone-help`. */
  phoneHelp: 'phone-help',
  /** The wake lock switch. */
  wake: 'wake',
  /** `data-id` (write id): send a held write now. */
  sendNow: 'send-now',
  /** `data-id` (write id): drop a held write. */
  discard: 'discard',
  /** Closes the open sheet. */
  closeSheet: 'close-sheet',
} as const;

/** Taps on the host console. */
export const HOST_ACT = {
  /** `data-value` (`now`, `door`, `players`, `seats`, `more`): `pushState` with `v=`. */
  tab: 'tab',
  /** `data-pod`: picks the pod. */
  pod: 'pod',
  /** `data-pod`: picks the pod and opens the Pods tab. */
  goPod: 'go-pod',
  /** Opens Door. */
  goDoor: 'go-door',
  /** Opens Players, filtered to those with no ranking: sets `ui.unranked`. */
  showUnranked: 'show-unranked',
  /** Clears `ui.unranked`, so Players lists everyone again. */
  showAllPlayers: 'show-all-players',
  /** Reads `ui.pasted`: read the pasted host link, store its token, then route (sections 2.3 and 4.10). */
  pasteOpen: 'paste-open',
  /** `data-id` (hold): sends `confirm-hold`. */
  confirmHold: 'confirm-hold',
  /** `data-id` (hold): sheet `confirm`. */
  removeHold: 'remove-hold',
  /** `data-id` (hold): sends `remove-hold`. */
  removeHoldYes: 'remove-hold-yes',
  /** `data-player` and `data-value` (`on`, `off`): sends `lock-player`. */
  lockPlayer: 'lock-player',
  /** `data-value` (`shut`, `open`): sends `door`. */
  door: 'door',
  /** Sheet `confirm`. */
  newCode: 'new-code',
  /** Sends `door` with `rotate`. */
  newCodeYes: 'new-code-yes',
  /** Sheet `scan`. */
  scan: 'scan',
  /** Copies the join link. */
  copyJoin: 'copy-join',
  /** Shares the join link. */
  shareJoin: 'share-join',
  /** Reads `ui.addName`: sends `add-player`. */
  addPlayer: 'add-player',
  /** `data-player`: sheet `player`. */
  playerSheet: 'player-sheet',
  /** `data-player`: sheet `ballot`. */
  ballotOpen: 'ballot-open',
  /** `data-cube`: a local edit in the sheet, drawn by `rankEditor` with `actPrefix: 'h'`. The same for the four below. */
  hRankIt: 'h-rank-it',
  hRankUp: 'h-rank-up',
  hRankDown: 'h-rank-down',
  hRankRemove: 'h-rank-remove',
  hAvoid: 'h-avoid',
  /** Reads the sheet: sends `set-ballot` with the ranking. */
  ballotSave: 'ballot-save',
  /** Reads the sheet: sends `set-ballot` with null. */
  ballotClear: 'ballot-clear',
  /** `data-player`: toggles `ui.picked`. */
  pick: 'pick',
  /** Reads `ui.picked`: sheet `confirm`. */
  removePlayers: 'remove-players',
  /** Reads `ui.picked`: sends `remove-players`. */
  removePlayersYes: 'remove-players-yes',
  /** `data-id` (Library id), or none to read the typed name: sends `add-cube`. */
  addCube: 'add-cube',
  /** `data-cube`: sends `remove-cube`. */
  removeCube: 'remove-cube',
  /** `data-value` (`auto` or a number): sends `set-flight`. */
  podCount: 'pod-count',
  /** `data-id` (flight): sheet `fire`. */
  fire: 'fire',
  /** `data-id` (flight): sends `fire`. */
  fireYes: 'fire-yes',
  /** `data-id` (flight): sends `door` shut, then `fire`. */
  shutAndFire: 'shut-and-fire',
  /** `data-id` (flight): sends `fire` with `force`. */
  fireForce: 'fire-force',
  /** `data-id` (flight): sends `unstage`. */
  unstage: 'unstage',
  /** `data-pod` and `data-value`: sends `set-rounds`. */
  rounds: 'rounds',
  /** `data-pod` and `data-round`: sends `start-round`. */
  pair: 'pair',
  /** `data-round`: sends `start-round` for each pod the Now card names, in turn. */
  pairAll: 'pair-all',
  /** Local, remembered in prefs. */
  startTimerToggle: 'start-timer-toggle',
  /** `data-pod` and `data-value` (`start`, `pause`, `resume`): sends `timer`. */
  timer: 'timer',
  /** `data-value` (`start`, `pause`, `resume`): sends `timer` for each pod in the same clock state, in turn. */
  timerAll: 'timer-all',
  /** `data-pod` and `data-value` (seconds): sends `timer` with `extend`. */
  extend: 'extend',
  /** `data-pod`: sheet `confirm`. */
  resetClock: 'reset-clock',
  /** `data-pod`: sends `timer` with `reset`. */
  resetClockYes: 'reset-clock-yes',
  /** `data-pod`, or none for every idle pod: sheet `draft-clock`. */
  draftClock: 'draft-clock',
  /** `data-pod` or none, and `data-value` (minutes): sends `timer` extend, then start. */
  draftClockYes: 'draft-clock-yes',
  /** `data-pod`, `data-round` and `data-player`: sheet `result`. */
  result: 'result',
  /** `data-pod`, `data-round` and `data-player`: sheet `settle`. */
  settle: 'settle',
  /** `data-value` (a `SCORE_KEYS` key), the match read from the sheet: sends `set-result`. */
  setResult: 'set-result',
  /** Reads the sheet: sends `set-result` with null. */
  clearResult: 'clear-result',
  /** `data-pod` and `data-player`: sheet `drop`. */
  dropPlayer: 'drop-player',
  /** `data-pod`, `data-player` and `data-value` (`0`, `1`): sends `drop`. */
  dropPlayerYes: 'drop-player-yes',
  /** `data-pod` and `data-player`: sends `reinstate`. */
  reinstate: 'reinstate',
  /** `data-pod` and `data-round`: sheet `confirm`. */
  undoRound: 'undo-round',
  /** `data-pod` and `data-round`: sends `undo-round`. */
  undoRoundYes: 'undo-round-yes',
  /** `data-player`: sheet `late`. */
  late: 'late',
  /** `data-pod` and `data-player`: sends `add-late`. */
  lateTo: 'late-to',
  /** `data-pod`: sends `finish-pod`. */
  finishPod: 'finish-pod',
  /** Sends `finish-pod` for each pod the Now card names. */
  finishAll: 'finish-all',
  /** `data-pod`: sheet `confirm`. */
  reopenPod: 'reopen-pod',
  /** `data-pod`: sends `reopen-pod`. */
  reopenPodYes: 'reopen-pod-yes',
  /** Sheet `close`. */
  close: 'close',
  /** Sends `close`. */
  closeYes: 'close-yes',
  /** Sheet `link`. */
  showLink: 'show-link',
  /** Copies the host link. */
  copyLink: 'copy-link',
  /** Shares the host link. */
  shareLink: 'share-link',
  /** Sheet `confirm`. */
  forgetLink: 'forget-link',
  /** Forgets the host link on this device. */
  forgetLinkYes: 'forget-link-yes',
  /** The wake lock switch. */
  wake: 'wake',
  /** Fills a practice draft with test players, then a ranking for each. */
  practiceFill: 'practice-fill',
  /** `data-pod`: plays the open matches of a practice round. */
  practiceRound: 'practice-round',
  /** `data-id` (write id): send a held write now. */
  sendNow: 'send-now',
  /** `data-id` (write id): drop a held write. */
  discard: 'discard',
  /** Closes the open sheet. */
  closeSheet: 'close-sheet',
} as const;

/** Taps on the create page. */
export const NEW_ACT = {
  /** Fills the form from `ludarium.drafts.setup`. */
  lastSetup: 'last-setup',
  /** `data-id` (Library id): adds the pick. */
  pickCube: 'pick-cube',
  /** Reads the typed name: adds the pick. */
  addByName: 'add-by-name',
  /** `data-value` (index): local. The same for the two below. */
  cubeUp: 'cube-up',
  cubeDown: 'cube-down',
  cubeRemove: 'cube-remove',
  /** Builds the create body and sends it. */
  start: 'start',
  /** Sends the stored create again with fresh secrets. */
  retry: 'retry',
  /** New ids, after the 15 minute window. */
  startOver: 'start-over',
  /** Copies the host link. */
  copyLink: 'copy-link',
  /** Shares the host link. */
  shareLink: 'share-link',
  /** The QR for a second device. */
  linkQr: 'link-qr',
  /** The "I saved it" tick. */
  saved: 'saved',
  /** Goes to the host page with `#d=<slug>`. */
  openConsole: 'open-console',
} as const;

export type PlayerAct = (typeof PLAYER_ACT)[keyof typeof PLAYER_ACT];
export type HostAct = (typeof HOST_ACT)[keyof typeof HOST_ACT];
export type NewAct = (typeof NEW_ACT)[keyof typeof NEW_ACT];
