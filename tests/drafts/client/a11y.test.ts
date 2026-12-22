// The accessibility pass, held by a checker so it does not rot: a11yFaults reads the markup of every player view,
// every host view and the start page, from every recorded moment and viewer, on every tab and with every sheet the
// fixtures can open. All parts of one paint are joined before the id checks. The checker itself is first tried on
// known bad markup. The drafts style sheets are read for a focus ring that is never taken away without another, for
// controls under 44 px, and for motion outside a reduced-motion guard. The screen reader pass on real devices stays
// with the owner (docs/drafts/SETUP.md).
// The M3 renders are in the list too: the big screen, the print view, the install help, the room rows and the
// owner's drafts page.
// Spec: docs/drafts/PAGES.md sections 11.1 and 12.1.
// Run: node --test tests/drafts/client/a11y.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HOST_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { MOMENTS } from '../../../src/lib/drafts/client/fixtures.ts';
import { previewOpen } from '../../../src/lib/drafts/client/host-engine.ts';
import { closeBlockers } from '../../../src/lib/drafts/client/host-now.ts';
import { planModel } from '../../../src/lib/drafts/client/host-plan.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import type { InstallHelp } from '../../../src/lib/drafts/client/install.ts';
import type { HostModel, HostSheet, HostUi, NewModel, Pending, PlayerModel, PlayerSheet, PlayerUi, ScreenModel } from '../../../src/lib/drafts/client/model.ts';
import { renderHost } from '../../../src/lib/drafts/client/render-host.ts';
import { doorRoomButtons, roomSection, screenLinkSheet } from '../../../src/lib/drafts/client/render-host-room.ts';
import { installCard, installLine, installMenuItem, installSheet } from '../../../src/lib/drafts/client/render-install.ts';
import { renderNew } from '../../../src/lib/drafts/client/render-new.ts';
import { renderOwner } from '../../../src/lib/drafts/client/render-owner.ts';
import type { OwnerUi } from '../../../src/lib/drafts/client/render-owner.ts';
import { renderPlayer } from '../../../src/lib/drafts/client/render-player.ts';
import { PRINT_SHEETS, printView } from '../../../src/lib/drafts/client/render-print.ts';
import { recordHead, roundHistory } from '../../../src/lib/drafts/client/render-record.ts';
import { renderScreen } from '../../../src/lib/drafts/client/render-screen.ts';
import { hostLink } from '../../../src/lib/drafts/client/route.ts';
import { namesOf, playerPhase } from '../../../src/lib/drafts/client/select.ts';
import type { Door } from '../../../src/lib/drafts/client/store.ts';
import type { PublicCube } from '../../../src/lib/cube-library.ts';
import type { OwnerList, Snapshot } from '../../../src/lib/drafts/shared.ts';
import { a11yFaults, ACT_TAGS, SHELL_IDS } from './a11y.ts';

const ROOT = new URL('../../../', import.meta.url);
const ORIGIN = 'https://theludarium.com';
const SLUG = 'K7M2QX9BTW';
const TOKEN = 'Tk'.repeat(21) + 'T';
const LINK = hostLink(ORIGIN, SLUG, TOKEN);

type Parts = Readonly<Record<string, Safe | null>>;

/** Every part of one paint as one text, the way the page holds them at once. */
const paint = (parts: Parts): string =>
  Object.values(parts)
    .map((part) => part?.html ?? '')
    .join('\n');

/** Collects each different fault once, with the first place it was seen. */
function collector(): { read: (markup: string, where: string) => void; list: () => string[]; paints: () => number } {
  const seen = new Map<string, string>();
  let paints = 0;
  return {
    read(markup, where) {
      paints += 1;
      for (const fault of a11yFaults(markup)) if (!seen.has(fault)) seen.set(fault, where);
    },
    list: () => [...seen].map(([fault, where]) => `${where}: ${fault}`),
    paints: () => paints,
  };
}

// ---------- the checker, tried on known markup ----------

test('the checker passes sound markup and names each kind of fault', () => {
  const good = [
    '<button type="button" data-act="x">Go</button>',
    '<button type="button" aria-label="Close"><svg aria-hidden="true"><path d="M0 0"/></svg></button>',
    '<label for="a">Name</label><input id="a" aria-describedby="a-help dr-main"><p id="a-help">Up to 24 letters.</p>',
    '<label>Round minutes <input type="number"></label>',
    '<input type="hidden"><select aria-label="Pod"><option>1</option></select>',
    '<img src="/x.png" alt="">',
    '<svg role="img" aria-label="A table with six chairs"><circle r="4"/></svg>',
    '<div aria-hidden="true"><svg><g><svg></svg></g></svg></div>',
    '<table><caption>Standings</caption><thead><tr><th scope="col">Player</th></tr></thead><tbody><tr><td>Fen</td></tr></tbody></table>',
    '<span role="timer" aria-live="off">49:10</span>',
    '<button type="button" role="switch" aria-checked="false">Keep screen on</button>',
    '<a href="/cube-commonwealth/lineup/">Lineup home</a>',
    '<details><summary data-act="more">More</summary><p>Text with a &gt; sign and a "quote".</p></details>',
    '<div tabindex="-1" data-part="main" title="a > b"></div>',
  ].join('');
  assert.deepEqual(a11yFaults(good), []);
  assert.deepEqual(a11yFaults(''), []);

  const bad: [string, RegExp][] = [
    ['<button type="button"></button>', /no words and no aria-label/],
    ['<button type="button"><svg aria-hidden="true"></svg></button>', /no words and no aria-label/],
    ['<button type="button"><span aria-hidden="true">x</span></button>', /no words and no aria-label/],
    ['<input id="q">', /has no label/],
    ['<label for="q"></label><input id="q">', /has no label/],
    ['<select></select>', /has no label/],
    ['<textarea></textarea>', /has no label/],
    ['<img src="/x.png">', /has no alt/],
    ['<svg><path d="M0 0"/></svg>', /neither aria-hidden nor role="img"/],
    ['<svg role="img"></svg>', /role="img" with no label/],
    ['<table><tr><th>A</th></tr></table>', /has no caption/],
    ['<table><caption></caption><tr><th>A</th></tr></table>', /has no caption/],
    ['<table><caption>A</caption><tr><td>A</td></tr></table>', /has no header cells/],
    ['<button type="button" tabindex="2">Go</button>', /positive tabindex/],
    ['<input aria-label="Code" aria-describedby="nope">', /points at "nope" with aria-describedby/],
    ['<div aria-labelledby="gone"></div>', /points at "gone" with aria-labelledby/],
    ['<label for="lost">Name</label>', /is for "lost"/],
    ['<p id="a">1</p><p id="a">2</p>', /The id "a" is used 2 times/],
    [`<p id="${SHELL_IDS[0]}">1</p>`, /belongs to the page shell/],
    ['<span role="timer">49:10</span>', /timer without aria-live="off"/],
    ['<span role="timer" aria-live="polite">49:10</span>', /timer without aria-live="off"/],
    ['<button type="button" role="switch">Keep screen on</button>', /switch without aria-checked/],
    ['<a>Home</a>', /link with no href/],
    ['<a href="/x/"><svg aria-hidden="true"></svg></a>', /link with no words/],
    ['<div data-act="open">Open</div>', /carries data-act and is not a real control/],
    ['<span data-act="open">Open</span>', /carries data-act and is not a real control/],
    ['<li data-act="open">Open</li>', /carries data-act and is not a real control/],
    ['<div role="button">Open</div>', /plays a control/],
  ];
  for (const [markup, said] of bad) {
    const faults = a11yFaults(markup);
    assert.ok(faults.some((fault) => said.test(fault)), `${markup} should say ${said}, and said ${JSON.stringify(faults)}`);
  }
  // Each fault is one whole sentence, with no markup of its own beyond the tag it names.
  for (const fault of bad.flatMap(([markup]) => a11yFaults(markup))) assert.match(fault, /^[A-Z<].*\.$/);
  assert.deepEqual([...ACT_TAGS].sort(), ['a', 'button', 'input', 'select', 'summary', 'textarea']);
});

test('the shell ids the checker knows are the ids the page shells hold', () => {
  const shells = ['src/layouts/DraftsLayout.astro', ...readdirSync(new URL('src/pages/cube-commonwealth/lineup/', ROOT), { recursive: true }).map(String).filter((name) => name.endsWith('.astro')).map((name) => `src/pages/cube-commonwealth/lineup/${name}`)];
  const found = new Set<string>();
  for (const file of shells) for (const match of readFileSync(new URL(file, ROOT), 'utf8').matchAll(/\sid="([^"{}]+)"/g)) found.add(match[1]);
  assert.deepEqual([...found].sort(), [...SHELL_IDS].sort());
});

// ---------- the player page ----------

function playerUi(over: Partial<PlayerUi> = {}): PlayerUi {
  return { tab: 'now', podId: null, eventStandings: false, sheet: null, code: '', handle: '', pasted: '', watching: false, ballot: null, score: { more: false, won: 2, lost: 0, drawn: 0 }, fieldError: null, note: null, clockChangedAt: null, wake: false, ...over };
}

function playerModel(snapshot: Snapshot | null, over: { ui?: Partial<PlayerUi>; door?: Door | null; slug?: string | null; pending?: Pending[]; hostHere?: boolean } = {}): PlayerModel {
  const state = playerUi(over.ui);
  const slug = over.slug === undefined ? SLUG : over.slug;
  const nowMs = snapshot === null ? 1_800_000_000_000 : Date.parse(snapshot.now) || 1_800_000_000_000;
  return {
    phase: playerPhase({ slug, snapshot, trouble: null, door: over.door ?? null, watching: state.watching }),
    snapshot,
    ui: state,
    net: { conn: 'ok', lastGoodAt: nowMs - 3000 },
    pending: over.pending ?? [],
    offsetMs: 0,
    nowMs,
    savedName: null,
    mine: [],
    hostHere: over.hostHere ?? false,
    standalone: false,
    library: null,
  };
}

const HELD: Pending = { id: 'w3', kind: 'report', label: 'Your result', state: 'held', bornAt: 0, retryAt: null, ask: true };

/** Every player sheet, with ids from the snapshot where a sheet needs one. */
function playerSheets(snapshot: Snapshot): (PlayerSheet | null)[] {
  const first = snapshot.players[0];
  return [
    null,
    { kind: 'me' },
    { kind: 'pick-name' },
    { kind: 'clash', playerId: first?.id ?? '1', handle: first?.handle ?? 'Rook' },
    { kind: 'other-player', wanted: 'Rook', wantedId: first?.id ?? null },
    { kind: 'other-player', wanted: 'Wren', wantedId: null },
    { kind: 'confirm-score', key: 'g:2:1' },
    { kind: 'other-score' },
    { kind: 'pad' },
    { kind: 'drop', askWon: true },
    { kind: 'drop', askWon: false },
    { kind: 'release' },
    { kind: 'phone-help' },
    { kind: 'held', id: 'w3' },
    { kind: 'rename' },
    { kind: 'leave' },
    { kind: 'install' },
  ];
}

test('the player page: every moment, viewer, tab and sheet passes', () => {
  const faults = collector();
  for (const m of MOMENTS) {
    const views: [string, Snapshot, { door?: Door | null; ui?: Partial<PlayerUi>; hostHere?: boolean }][] = [
      ['stranger', m.views.stranger, {}],
      ['stranger with a door', m.views.stranger, { door: { code: 'K7M2Q' } }],
      ['stranger watching', m.views.stranger, { ui: { watching: true } }],
      ['player', m.views.player, {}],
      ['host snapshot', m.views.host, { hostHere: true }],
    ];
    if (m.views.contested !== null) views.push(['contested', m.views.contested, {}]);
    for (const [who, snapshot, over] of views) {
      for (const tab of ['now', 'pod', 'standings', 'cubes'] as const) {
        for (const sheet of tab === 'now' ? playerSheets(snapshot) : [null]) {
          const plainUi = { ...over.ui, tab, sheet };
          faults.read(paint(renderPlayer(playerModel(snapshot, { ...over, ui: plainUi, pending: [HELD] }))), `${m.name}, ${who}, ${tab}, sheet ${sheet?.kind ?? 'none'}`);
        }
        // The same view with a refusal under each field, a note, the event standings and the long score form.
        for (const fieldErrorAt of ['code', 'pasted', 'handle', 'newName'] as const) {
          const ui = { ...over.ui, tab, sheet: fieldErrorAt === 'newName' ? ({ kind: 'rename' } as PlayerSheet) : null, fieldError: 'That did not work. Try again.', fieldErrorAt, note: 'Copied.', eventStandings: true, newName: 'Junip', score: { more: true, won: 2, lost: 1, drawn: 1 } };
          faults.read(paint(renderPlayer(playerModel(snapshot, { ...over, ui }))), `${m.name}, ${who}, ${tab}, a refusal at ${fieldErrorAt}`);
        }
      }
    }
  }
  // The screens with no snapshot: home, opening, and the name form.
  faults.read(paint(renderPlayer(playerModel(null, { slug: null }))), 'home');
  faults.read(paint(renderPlayer(playerModel(null, { slug: null, ui: { fieldError: 'No draft has that code.', fieldErrorAt: 'code', code: 'K7M2Q' } }))), 'home with a refusal');
  faults.read(paint(renderPlayer(playerModel(null))), 'opening');
  faults.read(paint(renderPlayer(playerModel(null, { door: { code: 'K7M2Q' } }))), 'join before the snapshot');
  assert.ok(faults.paints() > 2000, `${faults.paints()} player paints read`);
  assert.deepEqual(faults.list(), []);
});

// ---------- the host console ----------

function hostUi(over: Partial<HostUi> = {}): HostUi {
  return { tab: 'now', podId: null, sheet: null, addName: '', cubeName: '', picked: [], ballot: null, startTimer: false, hidden: [], note: null, report: [], wake: false, linkState: 'live', ...over };
}

function hostModel(snapshot: Snapshot | null, over: Partial<Omit<HostModel, 'ui' | 'snapshot'>> & { ui?: Partial<HostUi> } = {}): HostModel {
  const nowMs = snapshot === null ? 1_800_000_000_000 : Date.parse(snapshot.now) || 1_800_000_000_000;
  const flight = snapshot?.host?.flights.find((item) => item.status === 'open') ?? null;
  const shown = hostUi({ linkState: snapshot?.host ? 'live' : 'dead', ...over.ui });
  return {
    ...planModel(snapshot?.host ?? null, shown, null),
    ...over,
    snapshot,
    ui: shown,
    net: over.net ?? { conn: 'ok', lastGoodAt: nowMs - 3000 },
    pending: over.pending ?? [],
    offsetMs: 0,
    nowMs,
    origin: ORIGIN,
    preview: flight === null ? null : previewOpen(flight, null),
    lasting: true,
    library: over.library ?? null,
    hostLink: over.hostLink ?? null,
    hostLinks: over.hostLinks,
  };
}

/** Every sheet the host console can open on this snapshot, each with the UI state a controller holds beside it. */
function hostSheets(snapshot: Snapshot): { sheet: HostSheet; ui: Partial<HostUi>; over: Partial<Omit<HostModel, 'ui' | 'snapshot'>> }[] {
  const out: HostSheet[] = [{ kind: 'link' }, { kind: 'scan' }, { kind: 'close', open: [] }, { kind: 'close', open: closeBlockers(snapshot) }, { kind: 'screen-link' }];
  const first = snapshot.players[0]?.id ?? '1';
  const anyFlight = snapshot.flights[0]?.id ?? '1';
  out.push({ kind: 'fire', flightId: anyFlight, changed: null, staleCount: 0 });
  out.push({ kind: 'fire', flightId: anyFlight, changed: { joined: [first], left: ['999'], reranked: snapshot.players.slice(1, 3).map((player) => player.id) }, staleCount: 2 });
  for (const player of snapshot.players.slice(0, 2)) {
    out.push({ kind: 'player', playerId: player.id }, { kind: 'ballot', playerId: player.id, flightId: anyFlight }, { kind: 'late', playerId: player.id }, { kind: 'rename', playerId: player.id });
  }
  out.push({ kind: 'held', id: 'x1' });
  for (const player of snapshot.host?.players ?? []) for (const hold of player.holds) if (hold.contested) out.push({ kind: 'confirm', act: HOST_ACT.removeHoldYes, args: { id: hold.id } });
  out.push({ kind: 'confirm', act: HOST_ACT.newCodeYes, args: {} }, { kind: 'confirm', act: HOST_ACT.forgetLinkYes, args: {} }, { kind: 'confirm', act: HOST_ACT.close, args: {} });
  out.push({ kind: 'confirm', act: HOST_ACT.removePlayersYes, args: { id: snapshot.players.slice(0, 2).map((player) => player.id).join(',') } });
  out.push({ kind: 'cohost' }, { kind: 'new-link', label: 'Co-host 2' }, { kind: 'settings' }, { kind: 'save-link' });
  const host = snapshot.host ?? null;
  for (const link of host?.links ?? []) out.push({ kind: 'revoke', hostId: link.id });
  const flight = host?.flights.find((item) => item.status === 'open' || item.status === 'staged') ?? null;
  if (flight !== null) {
    out.push({ kind: 'lineup', flightId: flight.id });
    for (const player of snapshot.players.slice(0, 2)) out.push({ kind: 'place', flightId: flight.id, playerId: player.id });
    const seating = flight.status === 'staged' ? (flight.proposal?.seating ?? null) : null;
    for (const table of seating?.tables ?? []) {
      out.push({ kind: 'table', flightId: flight.id, table: table.table });
      const seat = table.seats[1] ?? table.seats[0];
      if (seat === undefined) continue;
      out.push({ kind: 'seat', flightId: flight.id, playerId: seat });
      for (const other of seating?.tables ?? []) if (other.table !== table.table) out.push({ kind: 'seat-move', flightId: flight.id, playerId: seat, table: other.table });
    }
    for (const id of seating?.unseated ?? []) out.push({ kind: 'seat', flightId: flight.id, playerId: id });
  }
  for (const pod of snapshot.pods) {
    const seat = pod.state.players[0]?.id ?? '1';
    out.push({ kind: 'draft-clock', podIds: [pod.id] }, { kind: 'drop', podId: pod.id, playerId: seat, askWon: true }, { kind: 'drop', podId: pod.id, playerId: seat, askWon: false });
    out.push({ kind: 'confirm', act: HOST_ACT.resetClockYes, args: { pod: pod.id } }, { kind: 'confirm', act: HOST_ACT.reopenPodYes, args: { pod: pod.id } });
    out.push({ kind: 'pod-cube', podId: pod.id }, { kind: 'move', podId: pod.id, playerId: seat }, { kind: 'reseat', podId: pod.id });
    if (pod.state.rounds.length > 0) out.push({ kind: 'repair', podId: pod.id, round: pod.state.rounds.length });
    for (const round of pod.state.rounds) {
      out.push({ kind: 'confirm', act: HOST_ACT.undoRoundYes, args: { pod: pod.id, round: String(round.number) } });
      for (const match of round.matches.slice(0, 2)) out.push({ kind: 'result', podId: pod.id, round: round.number, playerId: match.a }, { kind: 'settle', podId: pod.id, round: round.number, playerId: match.a });
    }
  }
  if (snapshot.pods.length > 1) out.push({ kind: 'draft-clock', podIds: snapshot.pods.map((pod) => pod.id) });
  return out.map((sheet) => {
    const pod = 'podId' in sheet ? snapshot.pods.find((item) => item.id === sheet.podId) : undefined;
    return {
      sheet,
      ui: {
        sheet,
        form: { renameHandle: snapshot.players[0]?.handle ?? '', cohostLabel: 'Co-host 2', setTitle: snapshot.draft.title, setMinutes: String(snapshot.draft.roundMinutes) },
        lineup: sheet.kind === 'lineup' ? snapshot.cubes.slice(0, 2).map((cube) => cube.id) : null,
        repair: sheet.kind === 'repair' ? { reopen: [], pullIn: [], hand: false, pairs: [], pick: null } : null,
        reseat: sheet.kind === 'reseat' && pod !== undefined ? [...pod.state.players].sort((a, b) => a.seat - b.seat).map((player) => player.id) : null,
      },
      over: { hostLink: sheet.kind === 'save-link' || sheet.kind === 'link' ? LINK : null, newLink: sheet.kind === 'new-link' ? LINK : null },
    };
  });
}

test('the host console: every moment, tab and sheet passes, with a live link, a dead link and no link', () => {
  const faults = collector();
  const kinds = new Set<string>();
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    for (const tab of ['now', 'door', 'players', 'seats', 'more'] as const) {
      faults.read(paint(renderHost(hostModel(snapshot, { ui: { tab } }))), `${m.name}, host, ${tab}`);
      faults.read(paint(renderHost(hostModel(snapshot, { ui: { tab, note: 'Saved.', report: ['Pod 1 is not finished.'], addName: 'Wren', cubeName: 'Hollow Crown', startTimer: true, wake: true } }))), `${m.name}, host, ${tab}, with typed text and notes`);
      for (const linkState of ['dead', 'none'] as const) faults.read(paint(renderHost(hostModel(m.views.stranger, { ui: { tab, linkState } }))), `${m.name}, ${linkState} link, ${tab}`);
    }
    for (const { sheet, ui, over } of hostSheets(snapshot)) {
      for (const tab of ['now', 'seats'] as const) faults.read(paint(renderHost(hostModel(snapshot, { ...over, ui: { ...ui, tab } }))), `${m.name}, host, ${tab}, sheet ${JSON.stringify(sheet)}`);
      kinds.add(sheet.kind);
    }
  }
  faults.read(paint(renderHost(hostModel(null, { ui: { linkState: 'none' } }))), 'host, no draft');
  faults.read(paint(renderHost(hostModel(null, { ui: { linkState: 'live' } }))), 'host, opening');
  for (const kind of ['link', 'scan', 'close', 'fire', 'player', 'ballot', 'late', 'held', 'confirm', 'draft-clock', 'drop', 'result', 'settle', 'cohost', 'new-link', 'settings', 'save-link', 'revoke', 'rename', 'lineup', 'place', 'table', 'seat', 'seat-move', 'pod-cube', 'move', 'reseat', 'repair', 'screen-link']) {
    assert.ok(kinds.has(kind), `a fixture opens the ${kind} sheet`);
  }
  assert.ok(faults.paints() > 1500, `${faults.paints()} host paints read`);
  assert.deepEqual(faults.list(), []);
});

// ---------- the start page ----------

const cube = (name: string, owner: string): PublicCube => ({ name, owner, listUrl: 'https://cubecobra.com/cube/list/x', location: 'Indianapolis', description: null, note: null, style: 'Vintage', cardCount: 540, updatedAt: null, lending: null, format: null, discord: null }) as unknown as PublicCube;
const LIBRARY = new Map([['3', cube('Lantern', 'Fen')], ['4', cube('Thicket', 'Okafor')], ['7', cube('Saltmarsh', 'Kestrel')]]);

function newModel(over: Partial<NewModel> = {}): NewModel {
  return { step: 'form', title: '', picks: [], search: '', typed: '', minutes: 50, practice: false, playing: false, handle: '', closesAt: null, saved: false, errors: {}, link: null, slug: null, library: LIBRARY, recent: [], siteKey: '1x00000000000000000000AA', preview: false, trouble: null, ...over };
}

test('the start page: every step and state passes', () => {
  const faults = collector();
  const full: Partial<NewModel> = { title: 'Thursday Cube night', picks: [{ libraryId: '3', name: 'Lantern', owner: 'Fen' }, { name: 'Hollow Crown' }], playing: true, handle: 'Juniper', practice: true, closesAt: '2026-12-13T06:00' };
  const states: [string, Partial<NewModel>][] = [
    ['empty', {}],
    ['filled', full],
    ['searching', { ...full, search: 'sal', typed: 'Thicket' }],
    ['with recent Cubes', { recent: [{ libraryId: '7', name: 'Saltmarsh', owner: 'Kestrel' }, { name: 'Hollow Crown' }] }],
    ['library loading', { library: null, search: 'sal' }],
    ['sending', { ...full, step: 'sending' }],
    ['every refusal', { ...full, errors: { title: 'Title words.', cubes: 'Cubes words.', minutes: 'Minutes words.', 'name-taken': 'Name words.', closes: 'Closes words.', rate: 'Rate words.', unavailable: 'Down words.', 'host-key': 'Key words.', retry: 'Retry words.', 'start-over': 'Over words.' } }],
    ['no site key', { siteKey: '' }],
    ['preview', { preview: true }],
    ['save the link', { ...full, step: 'save-link', link: LINK, slug: SLUG }],
    ['save the link, ticked', { ...full, step: 'save-link', link: LINK, slug: SLUG, saved: true }],
    ['save the link, none', { step: 'save-link', link: null }],
    ['anyone may start a draft', { create: 'open' }],
    ['anyone may start a draft, filled', { ...full, create: 'open' }],
    ['anyone may start a draft, wrong key', { ...full, create: 'open', errors: { 'host-key': 'Key words.' } }],
    ['anyone may start a draft, sending', { ...full, create: 'open', step: 'sending' }],
    ['only hosts with the key may', { ...full, create: 'key' }],
    ['no one may start a draft', { create: 'closed' }],
    ['no one may start a draft, filled', { ...full, create: 'closed' }],
  ];
  for (const [where, state] of states) {
    faults.read(paint(renderNew(newModel(state))), `start page, ${where}`);
    faults.read(paint(renderNew(newModel(state), { lastSetup: true })), `start page, ${where}, with the last setup`);
  }
  for (const trouble of ['not-set-up', 'preview', 'unavailable']) faults.read(paint(renderNew(newModel({ trouble: trouble as NewModel['trouble'] }))), `start page, trouble ${trouble}`);
  assert.deepEqual(faults.list(), []);
});

// ---------- the M3 renders ----------

function screenModel(snapshot: Snapshot | null, over: Partial<ScreenModel> = {}): ScreenModel {
  const nowMs = snapshot === null ? 1_800_000_000_000 : Date.parse(snapshot.now) || 1_800_000_000_000;
  return { slug: snapshot === null ? null : SLUG, pinned: null, snapshot, trouble: null, ui: { started: true, sound: true, code: '', fieldError: null, busy: false, hold: null, later: false }, net: { conn: 'ok', lastGoodAt: nowMs - 6000 }, offsetMs: 0, nowMs, origin: ORIGIN, door: null, doorState: 'ok', library: null, ...over };
}

test('M3, the big screen: every moment, door state and start state passes', () => {
  const faults = collector();
  const keyed = { key: 'AbCdEfGhIjKlMnOpQrStUv', code: 'K7M2Q' };
  for (const m of MOMENTS) {
    for (const [who, snapshot] of [['stranger', m.views.stranger], ['host link in this browser', m.views.host]] as const) {
      faults.read(paint(renderScreen(screenModel(snapshot))), `${m.name}, screen, ${who}, no door`);
      faults.read(paint(renderScreen(screenModel(snapshot, { door: keyed }))), `${m.name}, screen, ${who}, key door`);
      faults.read(paint(renderScreen(screenModel(snapshot, { door: { key: null, code: 'K7M2Q' } }))), `${m.name}, screen, ${who}, typed code`);
      faults.read(paint(renderScreen(screenModel(snapshot, { door: keyed, doorState: 'changed' }))), `${m.name}, screen, ${who}, changed door`);
      faults.read(paint(renderScreen(screenModel(snapshot, { door: keyed, ui: { started: false, sound: false, code: 'K7', fieldError: 'No open draft has that code.', busy: false, hold: null, later: false } }))), `${m.name}, screen, ${who}, before Start, a refused code`);
      faults.read(paint(renderScreen(screenModel(snapshot, { door: keyed, net: { conn: 'offline', lastGoodAt: null }, pinned: snapshot.pods[0]?.id ?? null }))), `${m.name}, screen, ${who}, offline, one pod pinned`);
    }
  }
  faults.read(paint(renderScreen(screenModel(null))), 'screen, start view');
  faults.read(paint(renderScreen(screenModel(null, { slug: SLUG }))), 'screen, opening');
  for (const trouble of ['gone', 'not-set-up', 'preview', 'unavailable'] as const) faults.read(paint(renderScreen(screenModel(null, { slug: SLUG, trouble }))), `screen, trouble ${trouble}`);
  assert.ok(faults.paints() > 250, `${faults.paints()} screen paints read`);
  assert.deepEqual(faults.list(), []);
});

test('M3, paper: the print view passes for every sheet on every moment, with and without a door', () => {
  const faults = collector();
  for (const m of MOMENTS) {
    const view = m.views.stranger;
    const nowMs = Date.parse(view.now) || 1_800_000_000_000;
    for (const sheet of PRINT_SHEETS) {
      for (const door of [{ key: 'AbCdEfGhIjKlMnOpQrStUv', code: 'K7M2Q' }, null]) {
        for (const round of [null, 1]) faults.read(printView({ view, version: view.version, door, origin: ORIGIN, nowMs, pick: { sheet, round } }).html, `${m.name}, print ${sheet}, round ${round}, ${door === null ? 'no door' : 'a door'}`);
      }
    }
  }
  assert.ok(faults.paints() > 500, `${faults.paints()} print paints read`);
  assert.deepEqual(faults.list(), []);
});

test('M3, the print view and the room rows pass inside the host console', () => {
  const faults = collector();
  for (const m of MOMENTS) {
    const snapshot = m.views.host;
    for (const sheet of PRINT_SHEETS) faults.read(paint(renderHost(hostModel(snapshot, { ui: { print: { sheet, round: null } } }))), `${m.name}, host, print ${sheet}`);
  }
  for (const live of [true, false]) {
    for (const hasDoor of [true, false]) {
      faults.read(`${doorRoomButtons({ live, hasDoor })?.html ?? ''}${roomSection({ live, hasDoor }).html}`, `room rows, live ${live}, door ${hasDoor}`);
      faults.read(screenLinkSheet({ slug: SLUG, hasDoor, note: live ? 'Copied.' : null }).html, `screen link sheet, door ${hasDoor}`);
    }
  }
  assert.deepEqual(faults.list(), []);
});

test('M3, install help: the row, the line, the card and every sheet pass', () => {
  const faults = collector();
  const helps: (InstallHelp | null)[] = [{ way: 'prompt' }, { way: 'ios-safari' }, { way: 'ios-other' }, null];
  for (const help of helps) {
    const where = `install, ${help?.way ?? 'no help'}`;
    faults.read(installSheet(help).html, `${where}, sheet`);
    faults.read(`${installMenuItem(help)?.html ?? ''}${installLine(true)?.html ?? ''}${installCard(true)?.html ?? ''}`, `${where}, rows`);
    // Inside the page: the Me sheet row, the home card and the Done line, as the player page paints them.
    for (const m of MOMENTS) {
      for (const sheet of [{ kind: 'me' }, { kind: 'install' }] as const) faults.read(paint(renderPlayer({ ...playerModel(m.views.player, { ui: { sheet } }), install: help, installNudge: { done: true, home: true } })), `${m.name}, player, ${where}, sheet ${sheet.kind}`);
    }
    faults.read(paint(renderPlayer({ ...playerModel(null, { slug: null }), install: help, installNudge: { done: true, home: true } })), `home, ${where}`);
  }
  assert.deepEqual(faults.list(), []);
});

const OWNER_LIST: OwnerList = {
  checks: [{ ok: true, says: 'The drafts database is bound.' }, { ok: false, says: 'The host key is not set.' }],
  drafts: [
    { id: '41', slug: SLUG, title: 'Thursday Cube night', status: 'live', createdHow: 'key', practice: false, players: 12, createdAt: '2026-12-15T19:00:00.000Z', closesAt: '2026-12-16T07:00:00.000Z', closedAt: null },
    { id: '40', slug: 'not a slug', title: 'Practice', status: 'frozen', createdHow: 'open', practice: true, players: 0, createdAt: 'not a date', closesAt: '2026-11-16T07:00:00.000Z', closedAt: '2026-11-16T05:00:00.000Z' },
  ],
  errors: [{ id: '7', route: 'POST /api/drafts/:slug', code: 'thrown', detail: 'Something went wrong.', draftId: '41', at: '2026-12-15T20:00:00.000Z' }, { id: '6', route: 'GET /api/drafts/:slug', code: 'thrown', detail: 'Gone.', draftId: '12', at: '2026-12-01T20:00:00.000Z' }],
  cleanup: { closed: 1, frozen: 0, deleted: 2 },
};

test("M3, the owner's drafts page: every state passes", () => {
  const faults = collector();
  const nowMs = Date.parse('2026-12-15T21:00:00.000Z');
  const empty: OwnerList = { checks: [], drafts: [], errors: [], cleanup: { failed: 'Clean-up could not run.' } };
  const states: [string, OwnerUi][] = [
    ['loading', { state: 'loading', list: null, message: null, confirmId: null, busy: false }],
    ['auth', { state: 'auth', list: null, message: 'That token did not work.', confirmId: null, busy: false }],
    ['failed', { state: 'failed', list: null, message: null, confirmId: null, busy: false }],
    ['ready', { state: 'ready', list: OWNER_LIST, message: 'Deleted Practice.', confirmId: null, busy: false }],
    ['ready, empty', { state: 'ready', list: empty, message: null, confirmId: null, busy: false }],
    ['confirm', { state: 'ready', list: OWNER_LIST, message: null, confirmId: '41', busy: false }],
    ['deleting', { state: 'ready', list: OWNER_LIST, message: null, confirmId: '41', busy: true }],
    ['loading again', { state: 'loading', list: OWNER_LIST, message: null, confirmId: null, busy: true }],
  ];
  for (const [where, ui] of states) faults.read(paint(renderOwner(ui, nowMs, { timeZone: 'UTC' })), `owner page, ${where}`);
  assert.deepEqual(faults.list(), []);
});

test('the record head and the round history pass on every moment', () => {
  const faults = collector();
  for (const m of MOMENTS) {
    for (const snapshot of [m.views.stranger, m.views.player]) {
      const names = namesOf(snapshot);
      const me = snapshot.me?.playerId ?? null;
      const closed: Snapshot = { ...snapshot, draft: { ...snapshot.draft, status: 'closed', closedAt: snapshot.now } };
      for (const view of [snapshot, closed]) {
        const head = recordHead(view, names, { me, nowMs: Date.parse(view.now), timeZone: 'UTC' });
        faults.read(`${head?.html ?? ''}${view.pods.map((pod) => roundHistory(pod, names, me)?.html ?? '').join('')}`, `${m.name}, the record`);
      }
    }
  }
  assert.deepEqual(faults.list(), []);
});

// ---------- the style sheets ----------

type Rule = { selector: string; body: string; media: string[]; line: number };

/** A style sheet as flat rules, each with the at-rules around it. Comments are blanked first, so lines still count. */
function rulesOf(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  const out: Rule[] = [];
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '{') {
      const head = text.slice(start, i).trim();
      const close = text.indexOf('}', i);
      const inner = text.indexOf('{', i + 1);
      if (head.startsWith('@') && !/^@(font-face|page)\b/.test(head)) {
        stack.push(head);
      } else {
        // A plain rule: its body runs to the next closing brace.
        assert.ok(inner === -1 || inner > close, `nested rule under ${head}`);
        out.push({ selector: head.replace(/\s+/g, ' '), body: text.slice(i + 1, close), media: [...stack], line: text.slice(0, i).split('\n').length });
        i = close;
      }
      start = i + 1;
    } else if (char === '}') {
      stack.pop();
      start = i + 1;
    } else if (char === ';' && stack.length === 0 && text.slice(start, i).trim().startsWith('@')) {
      start = i + 1;
    }
  }
  return out;
}

const STYLE_FOLDER = 'src/styles/drafts/';
const SHEETS = readdirSync(new URL(STYLE_FOLDER, ROOT)).filter((name) => name.endsWith('.css')).sort();
const sheet = (name: string): Rule[] => rulesOf(readFileSync(new URL(STYLE_FOLDER + name, ROOT), 'utf8'));
const declared = (rule: Rule, property: string): string | null => new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+)`).exec(rule.body)?.[1].trim() ?? null;

test('the style sheet reader reads rules, at-rules and comments', () => {
  const rules = rulesOf('/* a { outline: none } */\n@import "x";\n.a:focus { outline: none; }\n@media (prefers-reduced-motion: no-preference) {\n  .b,\n  .c { transition: opacity 1s; }\n  @keyframes spin { to { transform: rotate(1turn); } }\n}\n.d { min-height: 40px }');
  assert.deepEqual(rules.map((rule) => rule.selector), ['.a:focus', '.b, .c', 'to', '.d']);
  assert.deepEqual(rules.map((rule) => rule.media.length), [0, 1, 2, 0]);
  assert.equal(rules[0].line, 3);
  assert.equal(declared(rules[0], 'outline'), 'none');
  assert.equal(declared(rules[3], 'min-height'), '40px');
  assert.equal(declared(rules[3], 'height'), null);
});

/**
 * The one place a focus ring is taken away with nothing in its place: the main area, which takes focus only from
 * the skip link and from the page itself, and is not a control.
 */
const RING_FREE = ['.dr-main:focus'];

test('no style sheet takes the focus ring away without giving another', () => {
  const faults: string[] = [];
  for (const name of SHEETS) {
    const rules = sheet(name);
    for (const rule of rules) {
      const outline = declared(rule, 'outline');
      if (outline === null || !/^(none|0)\b/.test(outline)) continue;
      for (const selector of rule.selector.split(',').map((item) => item.trim())) {
        if (RING_FREE.includes(selector) || /:focus:not\(:focus-visible\)/.test(selector)) continue;
        const base = selector.replace(/:focus(-visible|-within)?\b/g, '');
        const other = rules.some((item) => item !== rule && item.selector.split(',').some((part) => part.trim().startsWith(base) && /:focus-visible|:focus-within/.test(part)) && (declared(item, 'outline') ?? declared(item, 'box-shadow') ?? declared(item, 'border-color')) !== null && !/^(none|0)\b/.test(declared(item, 'outline') ?? 'x'));
        if (!other) faults.push(`${STYLE_FOLDER}${name}:${rule.line} ${selector} sets outline: ${outline} with no other focus ring.`);
      }
    }
  }
  assert.deepEqual(faults, []);
});

/** A selector whose last part is a control: a button, a link, a field, a summary, or one of the drafts button classes. */
const CONTROL = /(^|[\s>+~])(button|a|input|select|textarea|summary)(?![\w-])[^\s>+~]*$|\.(button|dr-quiet|dr-input)(?![\w-])[^\s>+~]*$|\.dr-[\w-]*(btn|__tab|-step|__home|__copy|__close)(?![\w-])[^\s>+~]*$/;

test('every drafts control that sets its own size is at least 44 px', () => {
  const faults: string[] = [];
  let sized = 0;
  for (const name of SHEETS) {
    for (const rule of sheet(name)) {
      if (rule.media.some((media) => /print/.test(media))) continue;
      for (const selector of rule.selector.split(',').map((item) => item.trim())) {
        if (!selector.includes('.dr-') || !CONTROL.test(selector) || /::|:(before|after)\b/.test(selector)) continue;
        // A field of type checkbox or radio is sized by its row, which is the target.
        for (const property of ['min-height', 'height', 'min-width', 'width']) {
          const value = declared(rule, property);
          const px = value === null ? null : /^(\d+(?:\.\d+)?)px$/.exec(value);
          if (px === null) continue;
          sized += 1;
          if (Number(px[1]) < 44) faults.push(`${STYLE_FOLDER}${name}:${rule.line} ${selector} sets ${property}: ${value}, under 44 px.`);
        }
      }
    }
  }
  assert.ok(sized > 10, `${sized} sized controls read`);
  assert.deepEqual(faults, []);
});

test('every style sheet that moves keeps its motion inside a reduced-motion guard', () => {
  const faults: string[] = [];
  for (const name of SHEETS) {
    const rules = sheet(name);
    const reduce = rules.some((rule) => rule.media.some((media) => /prefers-reduced-motion:\s*reduce/.test(media)));
    for (const rule of rules) {
      for (const property of ['animation', 'animation-name', 'transition']) {
        const value = declared(rule, property);
        if (value === null || /^(none|0s)\b/.test(value)) continue;
        const guarded = rule.media.some((media) => /prefers-reduced-motion:\s*no-preference/.test(media));
        if (!guarded && !reduce) faults.push(`${STYLE_FOLDER}${name}:${rule.line} ${rule.selector} sets ${property} outside a prefers-reduced-motion block.`);
      }
    }
    assert.ok(!/scroll-behavior\s*:\s*smooth/.test(rules.filter((rule) => !rule.media.some((media) => /prefers-reduced-motion/.test(media))).map((rule) => rule.body).join(';')), `${name}: smooth scrolling outside a reduced-motion guard`);
  }
  assert.deepEqual(faults, []);
});

test('the record styles use role tokens only, no images, and a 44 px button', () => {
  const css = readFileSync(new URL(`${STYLE_FOLDER}record.css`, ROOT), 'utf8');
  assert.ok(!/url\(/.test(css), 'no url() in record.css');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(|--brand-/.test(css), 'no color literal and no brand token in record.css');
  for (const rule of rulesOf(css)) for (const selector of rule.selector.split(',')) assert.match(selector.trim(), /^\.dr-r-/, `record.css styles ${selector.trim()}`);
  const copy = rulesOf(css).find((rule) => rule.selector === '.dr-r-head__copy');
  assert.equal(copy === undefined ? null : declared(copy, 'min-height'), '44px');
  assert.ok(!/animation|transition/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'the record does not move');
});
