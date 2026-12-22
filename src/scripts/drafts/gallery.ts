// The gallery entry (lanes E and C): every screen of the Cube drafts pages, drawn from recorded snapshots, for review in
// light and dark at phone width. It opens no session, makes no request and stores nothing. A moment picker, a viewer
// picker and a few switches build a model by hand; the same render modules and the same painter as the real pages
// draw it. The tab bar, the pod chips and the sheets answer taps, so a reviewer can walk a screen. Nothing else
// does anything: a tap that would send a write on the real page is ignored here.
// It also holds the QR check: the QR card for a recorded door, read back by the browser's own reader when it has one.
// M3 adds five more things to look at: the big screen (each door state, rooms of 1 to 9 pods), the printed sheets,
// the install help, the app icons and the owner's drafts page. Their door, list and errors are invented.
// Spec: docs/drafts/PAGES.md sections 8, 9.2, 10, 13.5, 14 and 15.
import { DRAFTS_APP, PAGES } from '@/lib/drafts/client/app';
import type { IconName } from '@/lib/drafts/client/app';
import { HOST_ACT, PLAYER_ACT, SCREEN_ACT } from '@/lib/drafts/client/acts';
import { MOMENTS, moment, poisonNames } from '@/lib/drafts/client/fixtures';
import type { Moment } from '@/lib/drafts/client/fixtures';
import { previewOpen } from '@/lib/drafts/client/host-engine';
import { emptyRepair, repairRound, seatOrder } from '@/lib/drafts/client/host-fixes';
import { planModel } from '@/lib/drafts/client/host-plan';
import type { PlanModel } from '@/lib/drafts/client/host-plan';
import type { Preview } from '@/lib/drafts/client/host-engine';
import { html, raw } from '@/lib/drafts/client/html';
import type { Safe } from '@/lib/drafts/client/html';
import { ICON_FILES, iconPicture } from '@/lib/drafts/client/icon';
import type { InstallHelp, InstallWay } from '@/lib/drafts/client/install';
import type { HostModel, HostSheet, HostUi, Net, Pending, PlayerModel, PlayerPhase, PlayerSheet, PlayerUi, ScreenModel } from '@/lib/drafts/client/model';
import { qrMatrix } from '@/lib/drafts/client/qr';
import { qrPicture, renderHost } from '@/lib/drafts/client/render-host';
import { installCard, installLine, installSheet } from '@/lib/drafts/client/render-install';
import { OWNER_ACT, renderOwner } from '@/lib/drafts/client/render-owner';
import { renderPlayer } from '@/lib/drafts/client/render-player';
import { defaultPick, isPrintSheet, printView } from '@/lib/drafts/client/render-print';
import type { PrintDoor, PrintPick } from '@/lib/drafts/client/render-print';
import { renderScreen } from '@/lib/drafts/client/render-screen';
import { qrCard } from '@/lib/drafts/client/render-pod';
import { hostLink, joinLink } from '@/lib/drafts/client/route';
import { playerPhase } from '@/lib/drafts/client/select';
import type { HostLinkEntry, MineEntry } from '@/lib/drafts/client/store';
import type { OwnerList, Snapshot } from '@/lib/drafts/shared';
import { onAct, onField, painter } from '@/scripts/drafts/dom';

type Option = { value: string; label: string };

const VIEWERS: readonly Option[] = [
  { value: 'player', label: 'Player page: a player' },
  { value: 'stranger', label: 'Player page: someone with only the link' },
  { value: 'contested', label: 'Player page: a phone that waits for a host' },
  { value: 'host', label: 'Host console' },
  // M3. Each of these draws from the same recorded moments and sends nothing.
  { value: 'screen', label: 'Big screen' },
  { value: 'print', label: 'Printed sheets' },
  { value: 'install', label: 'Install help' },
  { value: 'icons', label: 'App icons' },
  { value: 'owner', label: "The owner's drafts page" },
];

/** M3: what the big screen knows of the door. The key and the code here are invented and open nothing. */
const SCREEN_DOORS: readonly Option[] = [
  { value: 'key', label: 'A screen link: QR joins in one scan' },
  { value: 'code', label: 'A typed code: QR plus the code' },
  { value: 'changed', label: 'The host made a new code' },
  { value: 'none', label: 'No door: the code box' },
  { value: 'start', label: 'The start view, no draft' },
  { value: 'not-started', label: 'Before the Start tap' },
];

/** M3: how many pods the screen shows. The big rooms are built from the recorded pods, shown again with new numbers. */
const SCREEN_ROOMS: readonly Option[] = [
  { value: 'recorded', label: 'As recorded' },
  { value: 'pin', label: 'One pod pinned' },
  { value: '4', label: '4 pods, a 2 by 2 grid' },
  { value: '9', label: '9 pods, pages of 4' },
];

const INSTALL_WAYS: readonly Option[] = [
  { value: 'prompt', label: 'Android and laptops: an Install button' },
  { value: 'ios-safari', label: 'iPhone Safari: three steps' },
  { value: 'ios-other', label: 'Another iPhone browser' },
  { value: 'none', label: 'No help to give' },
];

/** A made-up door for the big screen and the door sign. No draft was ever made with it. */
const SAMPLE_DOOR = { key: 'GalleryDoorKeySample00', code: 'K7M2Q' } as const;

const SCREENS: readonly Option[] = [
  { value: 'snapshot', label: 'What the snapshot gives' },
  { value: 'watch', label: 'Watching without joining' },
  { value: 'join', label: 'The join form' },
  { value: 'home', label: 'Home, no draft' },
  { value: 'opening', label: 'Opening, no answer yet' },
  { value: 'gone', label: 'Trouble: the draft is gone' },
  { value: 'not-set-up', label: 'Trouble: not set up' },
  { value: 'preview', label: 'Trouble: a preview address' },
  { value: 'unavailable', label: 'Trouble: not working right now' },
];

const PLAYER_TABS: readonly Option[] = [
  { value: 'now', label: 'Now' },
  { value: 'pod', label: 'Pod' },
  { value: 'standings', label: 'Standings' },
  { value: 'cubes', label: 'Cubes' },
];

const HOST_TABS: readonly Option[] = [
  { value: 'now', label: 'Now' },
  { value: 'door', label: 'Door' },
  { value: 'players', label: 'Players' },
  { value: 'seats', label: 'Seats' },
  { value: 'more', label: 'More' },
];

const PLAYER_SHEETS: readonly Option[] = [
  { value: 'none', label: 'No sheet' },
  { value: 'me', label: 'The Me sheet' },
  { value: 'pick-name', label: 'Pick your name' },
  { value: 'clash', label: 'That name is taken' },
  { value: 'other-player', label: 'This phone is in as someone else' },
  { value: 'pad', label: 'The score pad' },
  { value: 'confirm-score', label: 'Confirm a score' },
  { value: 'other-score', label: 'Another score' },
  { value: 'drop', label: 'Drop out' },
  { value: 'release', label: 'Let go of this name' },
  { value: 'phone-help', label: 'Someone else needs this phone' },
  { value: 'rename', label: 'Change my name' },
  { value: 'leave', label: 'Leave the draft' },
  { value: 'held', label: 'A write that was not sent' },
  { value: 'install', label: 'M3: add to Home Screen' },
];

const HOST_SHEETS: readonly Option[] = [
  { value: 'none', label: 'No sheet' },
  { value: 'fire', label: 'Seat everyone' },
  { value: 'player', label: 'A player' },
  { value: 'ballot', label: "Enter a player's ranking" },
  { value: 'result', label: 'Enter a result' },
  { value: 'settle', label: 'Settle a dispute' },
  { value: 'drop', label: 'Drop a player' },
  { value: 'late', label: 'Seat a latecomer' },
  { value: 'draft-clock', label: 'The draft clock' },
  { value: 'confirm', label: 'A confirm' },
  { value: 'close', label: 'Close the draft' },
  { value: 'link', label: 'The host link' },
  { value: 'scan', label: 'Show to scan' },
  { value: 'held', label: 'A write that was not sent' },
  // M2. The seat plan sheets need a moment with a seat plan; the pod sheets need one with pods.
  { value: 'lineup', label: 'Pick the Cubes that run' },
  { value: 'place', label: 'Place or feature a player' },
  { value: 'seat', label: 'Seat plan: a player' },
  { value: 'seat-move', label: 'Seat plan: check a move' },
  { value: 'table', label: 'Seat plan: a pod' },
  { value: 'pod-cube', label: "Change a pod's Cube" },
  { value: 'move', label: 'Move a player to another pod' },
  { value: 'repair', label: 'Pair a round again' },
  { value: 'reseat', label: 'Seat order' },
  { value: 'rename', label: 'Rename a player' },
  { value: 'cohost', label: 'Make a co-host link' },
  { value: 'new-link', label: 'The new co-host link' },
  { value: 'revoke', label: 'Turn off a host link' },
  { value: 'settings', label: 'Settings' },
  { value: 'save-link', label: 'Save your host link' },
  { value: 'screen-link', label: 'M3: the big screen link' },
];

const LINES: readonly Option[] = [
  { value: 'ok', label: 'In step' },
  { value: 'reconnecting', label: 'Reconnecting' },
  { value: 'offline', label: 'Offline' },
  { value: 'resting', label: 'Resting' },
  { value: 'unsent', label: 'A result not sent yet' },
];

const NAMES: readonly Option[] = [
  { value: 'recorded', label: 'As recorded' },
  { value: 'hostile', label: 'Hostile text, to check escaping' },
];

const THEMES: readonly Option[] = [
  { value: 'device', label: 'As this device asks' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Screens that need a switch no snapshot carries. Each one says which page it is for. */
const EXTRAS: readonly Option[] = [
  { value: 'none', label: 'Nothing extra' },
  { value: 'save-data', label: 'Player: a phone that saves data (no pictures)' },
  { value: 'refused', label: 'Player: a refused field (use with the join form)' },
  { value: 'unranked', label: 'Host: only the players not ranked (Players tab)' },
  { value: 'no-link', label: 'Host: no host link on this device' },
  { value: 'bad-paste', label: 'Host: a refused pasted link' },
  { value: 'take-dead', label: 'Host: take over form on a dead link' },
  { value: 'take-none', label: 'Host: take over a draft (no link)' },
  { value: 'refused-field', label: 'Host: a refused field in a sheet' },
];

const QR_WORDS = {
  head: 'QR check',
  caption: 'The join link for this moment, as a host shows it.',
  none: 'This moment has no open door, so there is no join link to show.',
  wait: 'Reading it back.',
  good: 'This browser read the code back and it matches the join link.',
  bad: 'This browser read something else back. Check the encoder.',
  unread: 'This browser could not read the code back. Scan it with a phone.',
  noReader: 'This browser has no QR reader of its own. Scan the code with a phone to check it.',
  long: 'The join link at this address is too long for the code.',
} as const;

const CONTROL_WORDS = {
  more: 'More choices',
  about: 'Every screen here is drawn from a recorded practice night. Nothing on this page is sent or stored. The players and Cubes are invented.',
} as const;

/** From this width the pickers sit beside the frame, so they all start open. The same width as base.css uses. */
const WIDE = '(min-width: 60rem)';

/** A made-up host link token for the link sheets. It opens nothing: no draft was ever made with it. */
const SAMPLE_TOKEN = 'gallery-sample-link-that-opens-nothing'.padEnd(43, '0');

/** An id for the write the gallery pretends is waiting. It is never sent anywhere. */
const HELD_ID = 'gallery-held-write';

/** The host acts that only open a sheet, and the sheet each one opens. Every other M2 act would send a write, so it does nothing here. */
const HOST_OPENS: Readonly<Record<string, string>> = {
  [HOST_ACT.lineupOpen]: 'lineup',
  [HOST_ACT.placeOpen]: 'place',
  [HOST_ACT.seatOpen]: 'seat',
  [HOST_ACT.seatMove]: 'seat-move',
  [HOST_ACT.tableOpen]: 'table',
  [HOST_ACT.podCubeOpen]: 'pod-cube',
  [HOST_ACT.moveOpen]: 'move',
  [HOST_ACT.repairOpen]: 'repair',
  [HOST_ACT.reseatOpen]: 'reseat',
  [HOST_ACT.renameOpen]: 'rename',
  [HOST_ACT.cohostOpen]: 'cohost',
  [HOST_ACT.revoke]: 'revoke',
  [HOST_ACT.settingsOpen]: 'settings',
};

/** M3 viewers have no tab or sheet picker of the player page or the console. */
const M3_VIEWERS: readonly string[] = ['screen', 'print', 'install', 'icons', 'owner'];
/** These two need the width of a TV or a sheet of paper, so the frame goes as wide as the stage. */
const WIDE_VIEWERS: readonly string[] = ['screen', 'print', 'owner'];

const has = (options: readonly Option[], value: string): boolean => options.some((option) => option.value === value);

const state = {
  moment: MOMENTS[0]?.name ?? '',
  viewer: 'player',
  screen: 'snapshot',
  tab: 'now',
  hostTab: 'now',
  sheet: 'none',
  hostSheet: 'none',
  line: 'ok',
  names: 'recorded',
  theme: 'device',
  extra: 'none',
  podId: null as string | null,
  // M3.
  door: 'key',
  room: 'recorded',
  way: 'prompt',
  print: null as PrintPick | null,
  started: true,
  sound: true,
  screenHold: null as number | null,
  screenLater: false,
  ownerConfirm: false,
  /** What the last tapped control named (a player, a pod, a pod number, a link), so the sheet it opens is about that. */
  subject: {} as { player?: string; pod?: string; value?: string; id?: string },
  more: false,
  eventStandings: false,
  /** Whether "More choices" is open. Shut on a phone at first, so the drawn screen is near the top. */
  choices: false,
  /** What the browser's reader made of the QR code, keyed by the text it should hold. */
  qr: { text: '', note: '' },
};

// ---------- the models ----------

function momentNow(): Moment | null {
  try {
    return moment(state.moment);
  } catch {
    return MOMENTS[0] ?? null;
  }
}

const dressed = (snapshot: Snapshot): Snapshot => (state.names === 'hostile' ? poisonNames(snapshot) : snapshot);

/** Server time as the snapshot was recorded, so every clock reads as it did that night. */
const timeOf = (snapshot: Snapshot): number => {
  const ms = Date.parse(snapshot.now);
  return Number.isFinite(ms) ? ms : 0;
};

function netFor(nowMs: number): Net {
  const conn = state.line === 'reconnecting' || state.line === 'offline' || state.line === 'resting' ? state.line : 'ok';
  return { conn, lastGoodAt: nowMs - (conn === 'ok' ? 3_000 : 45_000) };
}

function pendingFor(sheetKind: string, nowMs: number): Pending[] {
  const list: Pending[] = [];
  if (state.line === 'unsent') list.push({ id: 'gallery-unsent-write', kind: 'report', label: 'Result: Juniper 2, Okafor 1', state: 'waiting', bornAt: nowMs - 20_000, retryAt: nowMs + 8_000, ask: false });
  if (sheetKind === 'held') list.push({ id: HELD_ID, kind: 'report', label: 'Result: Juniper 2, Okafor 1', state: 'held', bornAt: nowMs - 700_000, retryAt: null, ask: true });
  return list;
}

function playerSheet(snapshot: Snapshot | null): PlayerSheet | null {
  const players = snapshot?.players ?? [];
  const other = players.find((player) => player.id !== snapshot?.me?.playerId) ?? players[0] ?? null;
  switch (state.sheet) {
    case 'me':
      return { kind: 'me' };
    case 'pick-name':
      return { kind: 'pick-name' };
    case 'clash':
      return other === null ? null : { kind: 'clash', playerId: other.id, handle: other.handle };
    case 'other-player':
      return other === null ? null : { kind: 'other-player', wanted: other.handle, wantedId: other.id };
    case 'pad':
      return { kind: 'pad' };
    case 'confirm-score':
      return { kind: 'confirm-score', key: 'g:2:1' };
    case 'other-score':
      return { kind: 'other-score' };
    case 'drop':
      return { kind: 'drop', askWon: true };
    case 'release':
      return { kind: 'release' };
    case 'phone-help':
      return { kind: 'phone-help' };
    case 'rename':
      return { kind: 'rename' };
    case 'leave':
      return { kind: 'leave' };
    case 'held':
      return { kind: 'held', id: HELD_ID };
    case 'install':
      return { kind: 'install' };
    default:
      return null;
  }
}

/** A short My drafts list for the home view, from the recorded nights. */
function mineFor(nowMs: number): MineEntry[] {
  const seen = new Set<string>();
  const list: MineEntry[] = [];
  for (const item of MOMENTS) {
    const snapshot = item.views.player;
    if (seen.has(snapshot.draft.slug) || list.length >= 3) continue;
    seen.add(snapshot.draft.slug);
    const handle = snapshot.me === null ? null : (snapshot.players.find((player) => player.id === snapshot.me?.playerId)?.handle ?? null);
    list.push({ slug: snapshot.draft.slug, title: snapshot.draft.title, handle, host: list.length === 1, status: list.length === 2 ? 'closed' : 'live', seenAt: nowMs - list.length * 3_600_000 });
  }
  return list;
}

function playerModel(at: Moment): PlayerModel {
  const views = at.views;
  const picked = state.viewer === 'stranger' ? views.stranger : state.viewer === 'contested' ? (views.contested ?? views.player) : views.player;
  const full = dressed(state.screen === 'join' || state.screen === 'watch' ? views.stranger : picked);
  const nowMs = timeOf(full);
  const slug = full.draft.slug;
  let snapshot: Snapshot | null = full;
  let phase: PlayerPhase;
  switch (state.screen) {
    case 'home':
      snapshot = null;
      phase = { kind: 'home' };
      break;
    case 'opening':
      snapshot = null;
      phase = { kind: 'opening' };
      break;
    case 'gone':
    case 'not-set-up':
    case 'preview':
    case 'unavailable':
      snapshot = null;
      phase = { kind: 'trouble', why: state.screen };
      break;
    case 'join':
      phase = playerPhase({ slug, snapshot: full, trouble: null, door: { code: 'K7M2Q' }, watching: false });
      break;
    case 'watch':
      phase = playerPhase({ slug, snapshot: full, trouble: null, door: null, watching: true });
      break;
    default:
      phase = playerPhase({ slug, snapshot: full, trouble: null, door: null, watching: false });
  }
  const tab = state.tab === 'pod' || state.tab === 'standings' || state.tab === 'cubes' ? state.tab : 'now';
  const ui: PlayerUi = {
    tab,
    podId: state.podId,
    eventStandings: state.eventStandings,
    sheet: playerSheet(snapshot),
    code: '',
    handle: '',
    pasted: '',
    watching: state.screen === 'watch',
    ballot: null,
    score: { more: state.more, won: 2, lost: 0, drawn: 1 },
    fieldError: state.extra === 'refused' ? 'That name is taken at this draft. Pick another.' : null,
    fieldErrorAt: state.extra === 'refused' ? (state.sheet === 'rename' ? 'newName' : 'handle') : null,
    newName: state.sheet === 'rename' && state.extra === 'refused' ? 'Okafor' : '',
    note: null,
    clockChangedAt: null,
    wake: false,
  };
  return {
    phase,
    snapshot,
    ui,
    net: netFor(nowMs),
    pending: pendingFor(state.sheet, nowMs),
    offsetMs: 0,
    nowMs,
    savedName: state.screen === 'join' ? 'Juniper' : null,
    mine: state.screen === 'home' ? mineFor(nowMs) : [],
    hostHere: false,
    standalone: false,
    // M3: the install rows show here whatever `DRAFTS_APP.installable` says, so they can be reviewed before it is on.
    install: { way: 'ios-safari' },
    installNudge: { done: true, home: true },
    library: null,
    saveData: state.extra === 'save-data',
    origin: location.origin,
  };
}

function hostSheet(snapshot: Snapshot): HostSheet | null {
  const player = snapshot.players[0] ?? null;
  const flight = snapshot.flights.find((item) => item.status === 'open' || item.status === 'staged') ?? snapshot.flights[0] ?? null;
  const pod = snapshot.pods.find((item) => item.state.rounds.length > 0) ?? snapshot.pods[0] ?? null;
  const round = pod === null || pod.state.rounds.length === 0 ? null : pod.state.rounds[pod.state.rounds.length - 1];
  const disputed = round?.matches.find((match) => match.dispute !== null) ?? null;
  const match = round?.matches.find((item) => item.b !== null) ?? null;
  const seated = pod?.state.players[0] ?? null;
  // M2: what the tapped control named, when this snapshot still has it; else the first one that fits.
  const subject = state.subject;
  const plan = snapshot.host?.flights.find((item) => item.status === 'staged')?.proposal?.seating ?? null;
  const planned = plan?.tables.flatMap((table) => table.seats) ?? [];
  const inPlan = (subject.player !== undefined && [...planned, ...(plan?.unseated ?? [])].includes(subject.player) ? subject.player : null) ?? planned[1] ?? planned[0] ?? null;
  const tableNo = Number(subject.value);
  const table = plan?.tables.find((item) => item.table === tableNo)?.table ?? plan?.tables[0]?.table ?? null;
  const otherTable = plan?.tables.find((item) => inPlan !== null && !item.seats.includes(inPlan))?.table ?? null;
  const anyone = snapshot.players.find((item) => item.id === subject.player) ?? player;
  const fixPod = snapshot.pods.find((item) => item.id === subject.pod) ?? snapshot.pods[0] ?? null;
  const fixSeat = fixPod?.state.players.find((item) => item.id === subject.player) ?? fixPod?.state.players[0] ?? null;
  const pairedPod = snapshot.pods.find((item) => item.id === subject.pod && repairRound(snapshot, item) !== null) ?? snapshot.pods.find((item) => repairRound(snapshot, item) !== null) ?? null;
  const links = snapshot.host?.links ?? [];
  const link = links.find((item) => item.id === subject.id && item.revokedAt === null) ?? links.find((item) => item.role === 'cohost' && item.revokedAt === null) ?? null;
  switch (state.hostSheet) {
    case 'lineup':
      return flight === null ? null : { kind: 'lineup', flightId: flight.id };
    case 'place':
      return flight === null || anyone === null ? null : { kind: 'place', flightId: flight.id, playerId: anyone.id };
    case 'seat':
      return flight === null || inPlan === null ? null : { kind: 'seat', flightId: flight.id, playerId: inPlan };
    case 'seat-move':
      return flight === null || inPlan === null || (Number.isInteger(tableNo) ? table : otherTable) === null ? null : { kind: 'seat-move', flightId: flight.id, playerId: inPlan, table: (Number.isInteger(tableNo) ? table : otherTable) ?? 1 };
    case 'table':
      return flight === null || table === null ? null : { kind: 'table', flightId: flight.id, table };
    case 'pod-cube':
      return fixPod === null ? null : { kind: 'pod-cube', podId: fixPod.id };
    case 'move':
      return fixPod === null || fixSeat === null ? null : { kind: 'move', podId: fixPod.id, playerId: fixSeat.id };
    case 'repair':
      return pairedPod === null ? null : { kind: 'repair', podId: pairedPod.id, round: repairRound(snapshot, pairedPod) ?? 1 };
    case 'reseat':
      return fixPod === null ? null : { kind: 'reseat', podId: fixPod.id };
    case 'rename':
      return anyone === null ? null : { kind: 'rename', playerId: anyone.id };
    case 'cohost':
      return { kind: 'cohost' };
    case 'new-link':
      return { kind: 'new-link', label: 'Co-host 2' };
    case 'revoke':
      return link === null ? null : { kind: 'revoke', hostId: link.id };
    case 'settings':
      return { kind: 'settings' };
    case 'save-link':
      return { kind: 'save-link' };
    case 'fire':
      return flight === null ? null : { kind: 'fire', flightId: flight.id, changed: null, staleCount: 0 };
    case 'player':
      return player === null ? null : { kind: 'player', playerId: player.id };
    case 'ballot':
      return player === null || flight === null ? null : { kind: 'ballot', playerId: player.id, flightId: flight.id };
    case 'result':
      return pod === null || round === null || match === null ? null : { kind: 'result', podId: pod.id, round: round.number, playerId: match.a };
    case 'settle': {
      const target = disputed ?? match;
      return pod === null || round === null || target === null ? null : { kind: 'settle', podId: pod.id, round: round.number, playerId: target.a };
    }
    case 'drop':
      return pod === null || seated === null ? null : { kind: 'drop', podId: pod.id, playerId: seated.id, askWon: true };
    case 'late':
      return player === null ? null : { kind: 'late', playerId: player.id };
    case 'draft-clock':
      return { kind: 'draft-clock', podIds: snapshot.pods.map((item) => item.id) };
    case 'confirm':
      return { kind: 'confirm', act: HOST_ACT.newCodeYes, args: {} };
    case 'close':
      return { kind: 'close', open: snapshot.pods.filter((item) => !item.state.finished).map((item) => item.id) };
    case 'link':
      return { kind: 'link' };
    case 'scan':
      return { kind: 'scan' };
    case 'screen-link':
      return { kind: 'screen-link' };
    case 'held':
      return { kind: 'held', id: HELD_ID };
    default:
      return null;
  }
}

let lastPreview: Preview | null = null;

/** The open preview, as the host controller works it out. Shown, never sent. Null when there is nothing to preview. */
function previewFor(snapshot: Snapshot): Preview | null {
  const flight = snapshot.host?.flights.find((item) => item.status === 'open') ?? null;
  if (flight === null) return null;
  try {
    lastPreview = previewOpen(flight, lastPreview);
    return lastPreview;
  } catch {
    return null;
  }
}

/** A short "Your host links on this device" list, from the recorded nights. Slugs and titles only. */
function hostLinksFor(nowMs: number): HostLinkEntry[] {
  return mineFor(nowMs).map((entry, i) => ({ slug: entry.slug, title: i === 1 ? null : entry.title, status: i === 1 ? null : entry.status, seenAt: i === 1 ? null : entry.seenAt }));
}

let lastPlan: PlanModel | null = null;

/** What the sheet's fields hold when it opens, as the host controller fills them. */
function formFor(snapshot: Snapshot, sheet: HostSheet | null, taking: boolean): Record<string, string> {
  const form: Record<string, string> = {};
  if (sheet !== null && sheet.kind === 'rename') form.renameHandle = state.extra === 'refused-field' ? (snapshot.players.find((item) => item.id !== sheet.playerId)?.handle ?? '') : (snapshot.players.find((item) => item.id === sheet.playerId)?.handle ?? '');
  if (sheet !== null && sheet.kind === 'cohost') form.cohostLabel = 'Co-host 2';
  if (sheet !== null && sheet.kind === 'settings') {
    form.setTitle = snapshot.draft.title;
    form.setMinutes = state.extra === 'refused-field' ? '5' : String(snapshot.draft.roundMinutes);
  }
  if (taking) form.rescueCode = 'K7M2Q';
  return form;
}

/** The refusal line a sheet shows with "Host: a refused field in a sheet". */
function formErrorFor(sheet: HostSheet | null): { field: string; words: string } | null {
  if (state.extra === 'take-dead') return { field: 'key', words: 'That host key is not right.' };
  if (state.extra !== 'refused-field' || sheet === null) return null;
  if (sheet.kind === 'rename') return { field: 'renameHandle', words: 'Someone in this draft already has that name.' };
  if (sheet.kind === 'settings') return { field: 'setMinutes', words: 'Rounds can be 10 to 120 minutes long.' };
  if (sheet.kind === 'cohost') return { field: 'form', words: 'This draft has as many host links as it can hold. Turn one off first.' };
  return null;
}

function hostModel(at: Moment): HostModel {
  const noLink = state.extra === 'no-link' || state.extra === 'bad-paste' || state.extra === 'take-none';
  // "Take over form on a dead link": the same draft as a device reads it once its link stopped working.
  const dead = state.extra === 'take-dead';
  const recorded = dressed(dead ? at.views.stranger : at.views.host);
  const nowMs = timeOf(recorded);
  // With no host link there is no draft to show: the page has only the paste box and the links this device holds.
  const snapshot = noLink ? null : recorded;
  const tab = state.hostTab === 'door' || state.hostTab === 'players' || state.hostTab === 'seats' || state.hostTab === 'more' ? state.hostTab : 'now';
  const sheet = noLink || dead ? null : hostSheet(recorded);
  const kind = sheet?.kind ?? null;
  const pod = sheet !== null && (sheet.kind === 'reseat' || sheet.kind === 'repair') ? (recorded.pods.find((item) => item.id === sheet.podId) ?? null) : null;
  const staged = recorded.host?.flights.find((item) => item.status === 'staged') ?? null;
  const ui: HostUi = {
    tab,
    podId: state.podId,
    sheet,
    addName: '',
    cubeName: '',
    picked: [],
    ballot: null,
    startTimer: true,
    hidden: [],
    note: null,
    report: [],
    wake: false,
    linkState: noLink ? 'none' : recorded.host === null || recorded.host === undefined ? 'dead' : 'live',
    pasted: state.extra === 'bad-paste' ? `${location.origin}${PAGES.home}#d=K7M2QX9BTW` : '',
    pasteError: state.extra === 'bad-paste' ? 'That is a player link. A host link is longer: it holds the key that runs the draft.' : null,
    unranked: state.extra === 'unranked',
    form: formFor(recorded, sheet, dead),
    formError: formErrorFor(sheet),
    lineup: kind === 'lineup' ? (staged?.proposal?.seating.tables.map((table) => table.cubeId) ?? recorded.cubes.slice(0, 2).map((cube) => cube.id)) : null,
    planKept: null,
    repair: kind === 'repair' ? emptyRepair() : null,
    reseat: kind === 'reseat' && pod !== null ? seatOrder(pod) : null,
    rescue: dead,
  };
  let plan: PlanModel | null = null;
  try {
    plan = noLink ? null : planModel(at.views.host.host ?? null, ui, lastPlan);
    lastPlan = plan;
  } catch {
    plan = null;
  }
  const sample = hostLink(location.origin, recorded.draft.slug, SAMPLE_TOKEN);
  return {
    snapshot,
    ui,
    net: netFor(nowMs),
    pending: pendingFor(state.hostSheet, nowMs).map((write) => ({ ...write, kind: 'set-result' })),
    offsetMs: 0,
    nowMs,
    origin: location.origin,
    preview: noLink ? null : previewFor(at.views.host),
    lasting: true,
    library: null,
    // A made-up link, so the link sheets show their QR and their buttons. It opens nothing.
    hostLink: kind === 'link' || kind === 'save-link' ? sample : null,
    hostLinks: noLink ? hostLinksFor(nowMs) : [],
    extras: plan?.extras ?? null,
    review: plan?.review ?? null,
    seatTools: plan?.seatTools ?? null,
    tableTools: plan?.tableTools ?? null,
    moveCheck: plan?.moveCheck ?? null,
    newLink: kind === 'new-link' ? sample : null,
  };
}

// ---------- M3: the big screen, paper, install, icons, the owner page ----------

/** A room of `count` pods for the screen, made by showing the recorded pods again under new numbers. */
function roomOf(snapshot: Snapshot, count: number): Snapshot {
  if (snapshot.pods.length === 0) return snapshot;
  const pods = Array.from({ length: count }, (_, i) => {
    const from = snapshot.pods[i % snapshot.pods.length];
    return { ...from, id: String(900 + i), table: i + 1 };
  });
  return { ...snapshot, pods };
}

function screenModel(at: Moment): ScreenModel {
  const recorded = dressed(at.views.stranger);
  const nowMs = timeOf(recorded);
  const start = state.door === 'start';
  const rooms = Number(state.room);
  const snapshot = start ? null : Number.isInteger(rooms) ? roomOf(recorded, rooms) : recorded;
  const door = state.door === 'none' || start ? null : state.door === 'code' ? { key: null, code: SAMPLE_DOOR.code } : { ...SAMPLE_DOOR };
  return {
    slug: start ? null : recorded.draft.slug,
    pinned: state.room === 'pin' ? (snapshot?.pods[0]?.id ?? null) : null,
    snapshot,
    trouble: null,
    ui: { started: state.started && state.door !== 'not-started', sound: state.sound, code: '', fieldError: null, busy: false, hold: state.screenHold === null ? null : nowMs, later: state.screenLater },
    net: netFor(nowMs),
    offsetMs: 0,
    nowMs,
    origin: location.origin,
    door,
    doorState: state.door === 'changed' ? 'changed' : 'ok',
    library: null,
  };
}

/** The print view as the host console draws it: the public view and an invented door, never the host part. */
function printParts(at: Moment): Record<string, Safe | null> {
  const view = dressed(at.views.stranger);
  const door: PrintDoor = view.draft.status === 'live' ? { ...SAMPLE_DOOR } : null;
  const pick = state.print ?? defaultPick(view, door);
  return { main: printView({ view, version: view.version, door, origin: location.origin, nowMs: timeOf(view), pick }) };
}

function installParts(): Record<string, Safe | null> {
  const help: InstallHelp | null = state.way === 'none' ? null : { way: state.way as InstallWay };
  return {
    main: html`<div class="dr-stack"><p class="dr-hint">The card on the home view, then the one line on the Done screen. The sheet is beside this frame.</p>${installCard(true)}${installLine(true)}</div>`,
    sheet: html`<div class="dr-p-sheet dr-stack">${installSheet(help)}</div>`,
  };
}

const ICON_NAMES: readonly IconName[] = ['felt-seat', 'cube-tile', 'lit-chair', 'mark'];

/** All three icon choices as drawn by icon.ts, then the files this build serves for the chosen one. */
function iconParts(): Record<string, Safe | null> {
  return {
    main: html`<div class="dr-stack"><section class="card dr-stack"><h2 class="dr-label">The three choices</h2><ul class="dr-g-icons" role="list">${ICON_NAMES.map(
      (name) => html`<li class="dr-g-icon">${iconPicture(name, `The ${name} icon`)}<span>${name}${name === DRAFTS_APP.icon ? ' (chosen)' : ''}</span></li>`,
    )}</ul><p class="dr-hint">One word in DRAFTS_APP.icon picks the icon.</p></section><section class="card dr-stack"><h2 class="dr-label">The files of the chosen icon</h2><ul class="dr-g-icons" role="list">${ICON_FILES.map(
      (row) => html`<li class="dr-g-icon"><img src="${PAGES.home}${row.file}" width="96" height="96" alt="${row.file}" loading="lazy" /><span>${row.file}, ${row.size} px, ${row.kind}</span></li>`,
    )}</ul><p class="dr-hint">Android crops the maskable file to a circle or a rounded square. iPhone rounds the corners of the apple file.</p></section></div>`,
  };
}

/** An invented list for the owner page. No draft, title or error here is real. */
function ownerList(nowMs: number): OwnerList {
  const iso = (hoursAgo: number): string => new Date(nowMs - hoursAgo * 3_600_000).toISOString();
  return {
    checks: [
      { ok: true, says: 'The drafts database is bound and its tables are in place.' },
      { ok: true, says: 'The host key is set.' },
      { ok: false, says: 'The human check secret is not set, so open creation is off.' },
    ],
    drafts: [
      { id: '41', slug: 'K7M2QX9BTW', title: state.names === 'hostile' ? '<img src=x onerror=alert(1)> night' : 'Thursday Cube night', status: 'live', createdHow: 'key', practice: false, players: 12, createdAt: iso(3), closesAt: iso(-9), closedAt: null },
      { id: '40', slug: 'B7M2QX9BTW', title: 'Practice run', status: 'closed', createdHow: 'open', practice: true, players: 8, createdAt: iso(50), closesAt: iso(38), closedAt: iso(40) },
      { id: '39', slug: 'C7M2QX9BTW', title: 'Last month', status: 'frozen', createdHow: 'key', practice: false, players: 16, createdAt: iso(700), closesAt: iso(688), closedAt: iso(690) },
    ],
    errors: [
      { id: '7', route: 'POST /api/drafts/:slug', code: 'thrown', detail: 'An invented error line, to show how one reads.', draftId: '41', at: iso(1) },
      { id: '6', route: 'GET /api/drafts/:slug', code: 'thrown', detail: 'Another invented line, from a draft that is gone.', draftId: '12', at: iso(30) },
    ],
    cleanup: { closed: 1, frozen: 0, deleted: 2 },
  };
}

function ownerParts(nowMs: number): Record<string, Safe | null> {
  const parts = renderOwner({ state: 'ready', list: ownerList(nowMs), message: null, confirmId: state.ownerConfirm ? '41' : null, busy: false }, nowMs);
  return { main: html`<div class="dr-stack do">${parts.msg}${parts.checks}${parts.cleanup}${parts.drafts}${parts.errors}</div>`, sheet: parts.confirm ?? null };
}

// ---------- the QR check ----------

type Reader = { detect(source: HTMLCanvasElement): Promise<{ rawValue?: string }[]> };
type ReaderMaker = new (options: { formats: string[] }) => Reader;

/** The join link of the moment on screen, or null when its door is closed. */
function joinLinkNow(at: Moment): string | null {
  const snapshot = at.views.host;
  const key = snapshot.host?.door.key ?? null;
  return key === null ? null : joinLink(location.origin, snapshot.draft.slug, key);
}

/** Draws the same matrix the card shows onto a canvas and asks the browser's own reader what it says. */
async function readBack(text: string): Promise<string> {
  const maker = (window as unknown as { BarcodeDetector?: ReaderMaker }).BarcodeDetector;
  if (maker === undefined) return QR_WORDS.noReader;
  try {
    const matrix = qrMatrix(text);
    const quiet = 4;
    const scale = 8;
    const canvas = document.createElement('canvas');
    canvas.width = (matrix.size + quiet * 2) * scale;
    canvas.height = canvas.width;
    const pen = canvas.getContext('2d');
    if (pen === null) return QR_WORDS.unread;
    pen.fillStyle = '#F6EFE3';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.fillStyle = '#2B1E16';
    for (let y = 0; y < matrix.size; y += 1) {
      for (let x = 0; x < matrix.size; x += 1) {
        if (matrix.dark[y * matrix.size + x] === 1) pen.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
      }
    }
    const found = await new maker({ formats: ['qr_code'] }).detect(canvas);
    if (found.length === 0) return QR_WORDS.unread;
    return found[0].rawValue === text ? QR_WORDS.good : QR_WORDS.bad;
  } catch {
    return QR_WORDS.unread;
  }
}

function qrPanel(at: Moment | null): Safe {
  const text = at === null ? null : joinLinkNow(at);
  if (at === null || text === null) return html`<section class="card dr-stack"><h2 class="dr-label">${QR_WORDS.head}</h2><p class="dr-hint">${QR_WORDS.none}</p></section>`;
  // The same picture the host console shows at the door.
  const picture = qrPicture(text, 'QR code for the join link');
  if (picture === null) return html`<section class="card dr-stack"><h2 class="dr-label">${QR_WORDS.head}</h2><p class="dr-hint">${QR_WORDS.long}</p></section>`;
  const card = qrCard(picture, { code: at.views.host.host?.door.code ?? null, caption: QR_WORDS.caption });
  if (state.qr.text !== text) {
    state.qr = { text, note: QR_WORDS.wait };
    void readBack(text).then((note) => {
      if (state.qr.text !== text) return;
      state.qr = { text, note };
      draw();
    });
  }
  return html`<section class="card dr-stack"><h2 class="dr-label">${QR_WORDS.head}</h2>${card}<p class="dr-hint" role="status">${state.qr.note}</p></section>`;
}

// ---------- the controls ----------

function picker(field: string, label: string, options: readonly Option[], chosen: string): Safe {
  return html`<div class="dr-field"><label class="dr-label" for="dr-g-${field}">${label}</label><select class="dr-input" id="dr-g-${field}" data-field="${field}">${options.map(
    (option) => html`<option value="${option.value}"${option.value === chosen ? raw(' selected') : null}>${option.label}</option>`,
  )}</select></div>`;
}

function controls(at: Moment | null): Safe {
  const host = state.viewer === 'host';
  const moments = MOMENTS.map((item) => ({ value: item.name, label: item.label }));
  const viewers = VIEWERS.filter((option) => option.value !== 'contested' || (at !== null && at.views.contested !== null));
  // Two pickers stay in view; the rest fold away, so a phone shows a drawn screen first, not a column of pickers.
  return html`<section class="card dr-gallery__card"><div class="dr-gallery__picks">${picker('moment', 'Moment', moments, state.moment)}${picker('viewer', 'Who is looking', viewers, state.viewer)}</div><details class="dr-gallery__more" data-gallery-more${state.choices ? raw(' open') : null}><summary>${CONTROL_WORDS.more}</summary><div class="dr-gallery__picks">${
    host
      ? html`${picker('hostTab', 'Tab', HOST_TABS, state.hostTab)}${picker('hostSheet', 'Sheet', HOST_SHEETS, state.hostSheet)}`
      : M3_VIEWERS.includes(state.viewer)
        ? null
        : html`${picker('screen', 'Screen', SCREENS, state.screen)}${picker('tab', 'Tab', PLAYER_TABS, state.tab)}${picker('sheet', 'Sheet', PLAYER_SHEETS, state.sheet)}`
  }${state.viewer === 'screen' ? html`${picker('door', 'Screen: the door', SCREEN_DOORS, state.door)}${picker('room', 'Screen: the room', SCREEN_ROOMS, state.room)}` : null}${state.viewer === 'install' ? picker('way', 'Install: the browser', INSTALL_WAYS, state.way) : null}${picker('line', 'The line to the server', LINES, state.line)}${picker('names', 'Names', NAMES, state.names)}${picker('theme', 'Theme', THEMES, state.theme)}${picker('extra', 'Extra', EXTRAS, state.extra)}</div></details></section>`;
}

/** Below the frame on a phone, beside it on a laptop: what the gallery is, the QR check and the way home. */
function extras(at: Moment | null): Safe {
  return html`<div class="dr-stack"><p class="dr-hint">${CONTROL_WORDS.about}</p>${qrPanel(at)}<p class="dr-hint"><a href="${PAGES.home}">${DRAFTS_APP.shortName} home</a></p></div>`;
}

// ---------- drawing ----------

const EMPTY_FRAME: Readonly<Record<string, Safe | null>> = { top: null, banner: null, strip: null, main: null, side: null, status: null, tabs: null, nav: null, sheet: null, 'screen.door': null, 'screen.code': null, 'screen.fresh': null };

function partsFor(at: Moment): Readonly<Record<string, Safe | null>> {
  switch (state.viewer) {
    case 'host':
      return renderHost(hostModel(at));
    case 'screen':
      return renderScreen(screenModel(at));
    case 'print':
      return printParts(at);
    case 'install':
      return installParts();
    case 'icons':
      return iconParts();
    case 'owner':
      return ownerParts(timeOf(at.views.stranger));
    default:
      return renderPlayer(playerModel(at));
  }
}

let paints: { paint(parts: Record<string, Safe | null>): void } | null = null;

function draw(): void {
  if (paints === null) return;
  const at = momentNow();
  let parts: Readonly<Record<string, Safe | null>> = {};
  if (at === null) {
    parts = { main: html`<section class="card"><p>No moment is recorded yet.</p></section>` };
  } else {
    try {
      parts = partsFor(at);
    } catch {
      parts = { main: html`<section class="card"><p>This view could not be drawn from this moment.</p></section>` };
    }
  }
  // The big screen, a sheet of paper and the owner's tables need more room than a phone.
  if (stage !== null) stage.toggleAttribute('data-gallery-wide', WIDE_VIEWERS.includes(state.viewer));
  // Every outer slot is named, so what the last view left behind is cleared.
  paints.paint({ ...EMPTY_FRAME, ...parts, controls: controls(at), extras: extras(at) });
}

function setTheme(): void {
  const top = document.documentElement;
  if (state.theme === 'light' || state.theme === 'dark') top.dataset.theme = state.theme;
  // The big screen is always dark on the real page (section 5.8), so it is dark here unless a theme is picked.
  else if (state.viewer === 'screen') top.dataset.theme = 'dark';
  else delete top.dataset.theme;
}

/** The taps a reviewer can use to walk a screen. Every other act is ignored: the gallery sends nothing. */
function act(name: string, el: HTMLElement): void {
  const data = el.dataset;
  const host = state.viewer === 'host';
  // M3: the print picker, the Start tap and the sound switch answer here. Print itself does nothing in the gallery.
  if (state.viewer === 'print') {
    if (name !== HOST_ACT.printPick || !isPrintSheet(data.value)) return;
    const round = Number(data.round);
    state.print = { sheet: data.value, round: data.round !== undefined && Number.isInteger(round) && round >= 1 ? round : null };
  } else if (state.viewer === 'screen') {
    if (name === SCREEN_ACT.start) {
      state.started = true;
      if (state.door === 'not-started') state.door = 'key';
    } else if (name === SCREEN_ACT.sound) state.sound = !state.sound;
    else if (name === SCREEN_ACT.hold) state.screenHold = state.screenHold === null ? Date.now() : null;
    else if (name === SCREEN_ACT.later) state.screenLater = true;
    else return;
  } else if (state.viewer === 'owner') {
    state.ownerConfirm = name === OWNER_ACT.remove;
  } else if (M3_VIEWERS.includes(state.viewer)) return;
  else if (name === PLAYER_ACT.tab) {
    const value = data.value ?? '';
    if (host && has(HOST_TABS, value)) state.hostTab = value;
    else if (!host && has(PLAYER_TABS, value)) state.tab = value;
    else return;
  } else if (name === PLAYER_ACT.pod || name === HOST_ACT.goPod) {
    state.podId = data.pod ?? null;
    if (!host && name === PLAYER_ACT.pod && state.tab === 'now') state.tab = 'pod';
  } else if (name === PLAYER_ACT.closeSheet || name === PLAYER_ACT.stay) {
    if (host) state.hostSheet = 'none';
    else state.sheet = 'none';
  } else if (host && name === HOST_ACT.showUnranked) {
    state.extra = 'unranked';
    state.hostTab = 'players';
    state.hostSheet = 'none';
  } else if (host && name === HOST_ACT.showAllPlayers) state.extra = 'none';
  else if (host && Object.hasOwn(HOST_OPENS, name)) {
    // M2: a tap that opens a sheet on the real page opens it here too, about the same player, pod or link.
    state.subject = { player: data.player, pod: data.pod, value: data.value, id: data.id };
    state.hostSheet = HOST_OPENS[name];
  } else if (host && name === HOST_ACT.rescueOpen) state.extra = 'take-dead';
  else if (!host && name === PLAYER_ACT.rename) state.sheet = 'rename';
  else if (!host && name === PLAYER_ACT.leave) state.sheet = 'leave';
  else if (!host && name === PLAYER_ACT.me) state.sheet = 'me';
  else if (!host && name === PLAYER_ACT.eventStandings) state.eventStandings = data.value === 'on';
  else if (!host && name === PLAYER_ACT.scoreMore) state.more = !state.more;
  else if (!host && name === PLAYER_ACT.changeScore) state.sheet = 'pad';
  else if (!host && name === PLAYER_ACT.scoreOther) state.sheet = 'other-score';
  else if (!host && name === PLAYER_ACT.score) state.sheet = 'confirm-score';
  else if (!host && name === PLAYER_ACT.release) state.sheet = 'release';
  else if (!host && name === PLAYER_ACT.drop) state.sheet = 'drop';
  else if (!host && name === PLAYER_ACT.phoneHelp) state.sheet = 'phone-help';
  else if (!host && name === PLAYER_ACT.pickName) state.sheet = 'pick-name';
  else if (host && name === HOST_ACT.screenLink) state.hostSheet = 'screen-link';
  else if (host && name === HOST_ACT.print) {
    state.viewer = 'print';
    state.print = isPrintSheet(data.value) ? { sheet: data.value, round: null } : null;
  } else if (!host && name === PLAYER_ACT.installOpen) state.sheet = 'install';
  else return;
  draw();
}

function pick(field: string, value: string): void {
  switch (field) {
    case 'moment':
      if (!MOMENTS.some((item) => item.name === value)) return;
      state.moment = value;
      state.print = null;
      state.podId = null;
      state.subject = {};
      if (state.viewer === 'contested' && momentNow()?.views.contested === null) state.viewer = 'player';
      break;
    case 'viewer':
      if (!has(VIEWERS, value)) return;
      state.viewer = value;
      state.print = null;
      state.ownerConfirm = false;
      setTheme();
      break;
    case 'door':
      if (!has(SCREEN_DOORS, value)) return;
      state.door = value;
      state.started = true;
      break;
    case 'room':
      if (!has(SCREEN_ROOMS, value)) return;
      state.room = value;
      break;
    case 'way':
      if (!has(INSTALL_WAYS, value)) return;
      state.way = value;
      break;
    case 'screen':
      if (!has(SCREENS, value)) return;
      state.screen = value;
      break;
    case 'tab':
      if (!has(PLAYER_TABS, value)) return;
      state.tab = value;
      break;
    case 'hostTab':
      if (!has(HOST_TABS, value)) return;
      state.hostTab = value;
      break;
    case 'sheet':
      if (!has(PLAYER_SHEETS, value)) return;
      state.sheet = value;
      break;
    case 'hostSheet':
      if (!has(HOST_SHEETS, value)) return;
      state.hostSheet = value;
      break;
    case 'line':
      if (!has(LINES, value)) return;
      state.line = value;
      break;
    case 'names':
      if (!has(NAMES, value)) return;
      state.names = value;
      break;
    case 'extra':
      if (!has(EXTRAS, value)) return;
      state.extra = value;
      break;
    case 'theme':
      if (!has(THEMES, value)) return;
      state.theme = value;
      setTheme();
      break;
    default:
      return;
  }
  draw();
}

const stage = document.querySelector<HTMLElement>('.dr-gallery');
if (stage !== null) {
  const page = new AbortController();
  paints = painter(stage);
  onAct<string>(stage, (name, el) => act(name, el), page.signal);
  onField(stage, (field, value) => pick(field, value), page.signal);
  state.choices = typeof window.matchMedia === 'function' && window.matchMedia(WIDE).matches;
  // `toggle` does not bubble, so it is caught on the way down. The next paint then draws the block as it was left.
  stage.addEventListener(
    'toggle',
    (event) => {
      if (event.target instanceof HTMLDetailsElement && event.target.hasAttribute('data-gallery-more')) state.choices = event.target.open;
    },
    { capture: true, signal: page.signal },
  );
  // A link inside a frame would leave the gallery for a page with no draft behind it.
  stage.addEventListener(
    'click',
    (event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (link !== null && link.closest('[data-gallery-frame], .dr-frame') !== null) event.preventDefault();
    },
    { signal: page.signal },
  );
  draw();
}
