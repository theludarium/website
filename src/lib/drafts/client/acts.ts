// The names of every tap on the Cube drafts pages, and the score keys. This file is the whole contract between the
// render modules, which write a name into `data-act`, and the controllers, which act on it. Data only, no markup.
// A control carries its arguments in `data-id`, `data-cube`, `data-pod`, `data-round`, `data-player` or `data-value`.
// Each key's value is the key in kebab case. The M1 acts come first in each table and the M2 acts ("hosts can fix
// anything") follow under their own headings, then the M3 acts ("the room and the record, and install"). Owned by the orchestrator after step 0: a new act name goes through it.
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

  // ---------- M2: the me sheet (sections 3.14 and 3.15) ----------
  /** Sheet `rename`. */
  rename: 'rename',
  /** Reads `ui.newName`: sends `rename`. */
  renameYes: 'rename-yes',
  /** Reads the other-player sheet's wanted name: sends `rename` with it. */
  renameTo: 'rename-to',
  /** Sheet `leave`. */
  leave: 'leave',
  /** Sends `leave`. */
  leaveYes: 'leave-yes',

  // ---------- M3: install help and the record (sections 3.13 and 8.3) ----------
  /** Sheet `install`. */
  installOpen: 'install-open',
  /** Shows the browser's own install prompt, kept from `beforeinstallprompt`. */
  install: 'install',
  /** "Not now": hides the hint for `INSTALL.hideDays` days, then closes the sheet. */
  installLater: 'install-later',
  /** Copies the plain link to this record (`#d=<slug>`, no key). */
  copyRecord: 'copy-record',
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

  // ---------- M2 plan: the Seats tab, open and staged (section 4.5) ----------
  /** `data-id` (flight): sheet `lineup`. */
  lineupOpen: 'lineup-open',
  /** `data-cube`: local, puts the Cube in or out of `ui.lineup`. */
  lineupToggle: 'lineup-toggle',
  /** Reads `ui.lineup` and the open sheet's flight: sends `set-flight` with the lineup. */
  lineupSave: 'lineup-save',
  /** `data-id` (flight): sends `set-flight` with a null lineup, so the vote chooses. */
  lineupAuto: 'lineup-auto',
  /** `data-id` (flight) and `data-value` (index into `extras.alternatives`): sends `set-flight` with that lineup, then `stage`. */
  useLineup: 'use-lineup',
  /** `data-player`: sheet `place`. */
  placeOpen: 'place-open',
  /** `data-player` and `data-cube`: sends `set-flight` with that lock added. */
  placeAt: 'place-at',
  /** `data-player`: sends `set-flight` with that player's lock gone. */
  placeClear: 'place-clear',
  /** `data-player` and `data-cube`: sends `set-flight` with the featured seat. */
  featureAt: 'feature-at',
  /** Sends `set-flight` with no featured seat. */
  featureClear: 'feature-clear',
  /** `data-id` (flight): sends `stage`. Also 'Plan again'. */
  stage: 'stage',
  /** `data-id` (flight): local, sets `ui.planKept`. */
  keepPlan: 'keep-plan',
  /** `data-player`: sheet `seat`. */
  seatOpen: 'seat-open',
  /** `data-player` and `data-value` (pod number in the plan): sheet `seat-move`. */
  seatMove: 'seat-move',
  /** `data-player` and `data-value` (pod number): sends `edit-seating` seat. */
  seatMoveYes: 'seat-move-yes',
  /** `data-player` and `data-id` (the other player): sends `edit-seating` swap. */
  seatSwap: 'seat-swap',
  /** `data-player`: sends `edit-seating` unseat. */
  seatUnseat: 'seat-unseat',
  /** `data-player`: sends `edit-seating` remove-player. */
  seatRemove: 'seat-remove',
  /** `data-player` and `data-value` (pod number): sends `edit-seating` add-player when needed, then seat. */
  seatAdd: 'seat-add',
  /** `data-value` (pod number in the plan): sheet `table`. */
  tableOpen: 'table-open',
  /** `data-value` (pod number) and `data-cube`: sends `edit-seating` set-cube. */
  tableCube: 'table-cube',
  /** `data-cube`: sends `edit-seating` add-table. */
  tableAdd: 'table-add',
  /** `data-value` (pod number): sheet `confirm`. */
  tableRemove: 'table-remove',
  /** `data-value` (pod number): sends `edit-seating` remove-table. */
  tableRemoveYes: 'table-remove-yes',
  /** `data-value` (pod number) and `data-id` (the other pod number): sends `edit-seating` swap-tables. */
  tableSwap: 'table-swap',

  // ---------- M2 fixes: the Pods tab and the Players tab (sections 4.4 and 4.6) ----------
  /** `data-pod`: sheet `pod-cube`. */
  podCubeOpen: 'pod-cube-open',
  /** `data-pod` and `data-cube`: sends `set-pod-cube`. */
  podCubeSet: 'pod-cube-set',
  /** `data-pod` and `data-id` (the other pod): sends `set-pod-cube` with `swapWith`. */
  podCubeSwap: 'pod-cube-swap',
  /** `data-pod` and `data-player`: sheet `confirm`. */
  takeOut: 'take-out',
  /** `data-pod` and `data-player`: sends `remove-from-pod`. */
  takeOutYes: 'take-out-yes',
  /** `data-pod` and `data-player`: sheet `move`. */
  moveOpen: 'move-open',
  /** `data-pod`, `data-player` and `data-id` (the pod to move to): sends `move-to-pod`. */
  moveTo: 'move-to',
  /** `data-pod`: sheet `repair`. */
  repairOpen: 'repair-open',
  /** `data-player` and `data-value` (`reopen`, `pull`): local, in `ui.repair`. */
  repairToggle: 'repair-toggle',
  /** `data-value` (`auto`, `hand`): local. */
  repairMode: 'repair-mode',
  /** `data-player`: local, one half of a pair made by hand. */
  repairPick: 'repair-pick',
  /** Local: the picked player gets the bye. */
  repairBye: 'repair-bye',
  /** `data-value` (index into `ui.repair.pairs`): local. */
  repairUnpair: 'repair-unpair',
  /** Reads `ui.repair` and the open sheet: sends `repair`. */
  repairYes: 'repair-yes',
  /** `data-pod`: sheet `reseat`. */
  reseatOpen: 'reseat-open',
  /** `data-player`: local, one seat up in `ui.reseat`. */
  reseatUp: 'reseat-up',
  /** `data-player`: local, one seat down. */
  reseatDown: 'reseat-down',
  /** Reads `ui.reseat` and the open sheet: sends `reseat`. */
  reseatSave: 'reseat-save',
  /** `data-player`: sheet `rename`. */
  renameOpen: 'rename-open',
  /** Reads `ui.form.renameHandle` and the open sheet: sends `rename-player`. */
  renameSave: 'rename-save',

  // ---------- M2 links: the More tab and the lost screens (sections 2.3, 4.7 and 4.10) ----------
  /** Sheet `cohost`. */
  cohostOpen: 'cohost-open',
  /** Reads `ui.form.cohostLabel`: sends `cohost`, then sheet `new-link`. */
  cohostMake: 'cohost-make',
  /** Copies the new co-host link. */
  copyNewLink: 'copy-new-link',
  /** Shares the new co-host link. */
  shareNewLink: 'share-new-link',
  /** `data-id` (host link id): sheet `revoke`. */
  revoke: 'revoke',
  /** `data-id` (host link id): sends `revoke`. */
  revokeYes: 'revoke-yes',
  /** Sheet `settings`. */
  settingsOpen: 'settings-open',
  /** Reads `ui.form.setTitle` and `ui.form.setMinutes`: sends `settings`. */
  settingsSave: 'settings-save',
  /** `data-value` (a `closeChoices` value): sends `settings` with the close time. */
  closeLater: 'close-later',
  /** Sheet `confirm`. */
  deleteDraft: 'delete-draft',
  /** Sends `delete`. */
  deleteDraftYes: 'delete-draft-yes',
  /** Reads `ui.form.takeCode`: finds the draft behind the door code, then opens the take-over form. */
  takeOver: 'take-over',
  /** Opens the take-over form on a lost screen: sets `ui.rescue`. */
  rescueOpen: 'rescue-open',
  /** Reads `ui.form.rescueCode`, `ui.form.rescueLabel` and `input[data-host-key]`: sends the rescue. */
  rescue: 'rescue',

  // ---------- M2 log: the Now tab (section 4.2) ----------
  /** `data-id` (a `flagKey`): 'Looks right', hides the flag on this device. */
  flagOk: 'flag-ok',

  // ---------- M3: printed sheets and the big screen link (sections 4.3, 4.7, 10.1 and 10.2) ----------
  /** `data-value` (a `PrintSheet`, or none for the default): opens the print view (`v=print`). */
  print: 'print',
  /** `data-value` (a `PrintSheet`) and `data-round` for pairings: local, picks the sheet. */
  printPick: 'print-pick',
  /** Calls the browser's print. */
  printNow: 'print-now',
  /** Leaves the print view. */
  printBack: 'print-back',
  /** Sheet `screen-link`. */
  screenLink: 'screen-link',
  /** Copies the big screen link, built at the tap. */
  screenCopy: 'screen-copy',
  /** Shares the big screen link, built at the tap. */
  screenShare: 'screen-share',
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

/**
 * Taps on the big screen (section 10.1). The host console has three acts that also start with `screen-` (the link
 * sheet); no value is shared, and each page has its own handler.
 */
export const SCREEN_ACT = {
  /** The Start tap: unlocks the chime, asks for the wake lock and for full screen. */
  start: 'screen-start',
  /** Reads `ui.code`: find the draft behind the typed door code. */
  go: 'screen-go',
  /** Turns the chime on or off. */
  sound: 'screen-sound',
  /** Drops this screen's door and goes back to the start view. */
  forget: 'screen-forget',
  /** Holds the page of pods on show, or lets the pages turn again. */
  hold: 'screen-hold',
  /** "Not now": puts the Start card away without starting. */
  later: 'screen-later',
} as const;

export type PlayerAct = (typeof PLAYER_ACT)[keyof typeof PLAYER_ACT];
export type HostAct = (typeof HOST_ACT)[keyof typeof HOST_ACT];
export type NewAct = (typeof NEW_ACT)[keyof typeof NEW_ACT];
export type ScreenAct = (typeof SCREEN_ACT)[keyof typeof SCREEN_ACT];
