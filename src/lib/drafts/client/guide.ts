// The pictures of the Lineup user guide (/cube-commonwealth/lineup/guide/): real screens, drawn at build time by the
// same pure renders the pages use, from the recorded practice night in fixtures.ts. The guide page calls
// `guideScreens()` in its frontmatter and sets each string into an inert figure, so the pictures change by themselves
// when a label changes. Nothing here runs in a browser: no entry script imports this file, so the recorded night never
// reaches a page bundle.
//
// What this file adds to a render's output, and nothing more:
//   - it puts the nested parts into their holders, as the painter in src/scripts/drafts/dom.ts does in a browser
//   - it sets the parts into a phone frame (the `.dr-frame` family of base.css) with a bar that is no link
//   - it gives every id a prefix per picture, so two pictures of one pod never repeat an id on the page
// The door on every picture is the invented one the gallery uses. No draft was ever made with it. No host link and
// no host key is ever part of a model. Every name is an invented one from the recording.
// Spec: docs/drafts/PAGES.md section 2.5.
import { MARK_PATH, MARK_VIEWBOX } from '../../brand.ts';
import type { Snapshot } from '../shared.ts';
import { DRAFTS_APP } from './app.ts';
import { moment } from './fixtures.ts';
import { previewOpen } from './host-engine.ts';
import { planModel } from './host-plan.ts';
import { iconPicture } from './icon.ts';
import type { HostModel, HostUi, PlayerModel, PlayerPhase, PlayerSheet, PlayerUi, ScreenModel } from './model.ts';
import { renderHost } from './render-host.ts';
import { installSheet } from './render-install.ts';
import { renderPlayer } from './render-player.ts';
import { printSheets } from './render-print.ts';
import { renderScreen } from './render-screen.ts';
import { playerPhase } from './select.ts';

/** What a render returns: named parts of markup. */
type Parts = Readonly<Record<string, { readonly html: string } | null>>;

/** The site the pictures say they are on. The door sign and the big screen print it. */
const ORIGIN = 'https://theludarium.com';

/** A made-up door, the same one the gallery shows. It opens nothing. */
const SAMPLE_DOOR = { key: 'GalleryDoorKeySample00', code: 'K7M2Q' } as const;

/** Every picture of the guide, by name, as finished markup. */
export type GuideScreens = Readonly<Record<GuideScreenName, string>>;

export const GUIDE_SCREEN_NAMES = ['join', 'rank', 'seat', 'round', 'confirm', 'standings', 'hostDoor', 'hostPlan', 'hostRound', 'bigScreen', 'doorSign', 'install'] as const;

export type GuideScreenName = (typeof GUIDE_SCREEN_NAMES)[number];

/** A render's root part with every nested part set into its empty holder, a few levels deep. */
function stitch(parts: Parts, root: string): string {
  let out = parts[root]?.html ?? '';
  for (let pass = 0; pass < 4; pass += 1) {
    out = out.replace(/(data-part="([^"]+)"[^>]*>)(<\/div>)/g, (_all, open: string, name: string, close: string) => open + (parts[name]?.html ?? '') + close);
  }
  return out;
}

/** The same markup with every id, and every pointer at an id, under a prefix of its own. */
function own(markup: string, prefix: string): string {
  return markup
    .replace(/\s(id|for|aria-labelledby|aria-describedby|aria-controls)="([^"]+)"/g, (_all, name: string, value: string) => ` ${name}="${value.split(/\s+/).map((id) => `${prefix}-${id}`).join(' ')}"`)
    .replace(/url\(#([^)]+)\)/g, (_all, id: string) => `url(#${prefix}-${id})`)
    .replace(/\shref="#([^"]+)"/g, (_all, id: string) => ` href="#${prefix}-${id}"`);
}

/** The Walnut bar of a frame. The hex mark is a picture here, not a link. */
function bar(top: string): string {
  const mark = `<svg class="dr-bar__mark" viewBox="${MARK_VIEWBOX}" width="28" height="28" focusable="false"><path d="${MARK_PATH}" fill="currentColor" fill-rule="evenodd"></path></svg>`;
  return `<div class="dr-bar"><span class="dr-bar__home">${mark}</span><div class="dr-bar__slot">${top}</div><span class="dr-bar__name">${DRAFTS_APP.name}</span></div>`;
}

/** A phone frame around the parts of one paint. `dock` names the part that holds the tabs. */
function phone(parts: Parts, dock: 'tabs' | 'nav', prefix: string): string {
  const part = (name: string): string => stitch(parts, name);
  const tabs = dock === 'tabs' ? `<div class="dr-tabs">${part('tabs')}</div>` : `<div class="dr-tabs dr-tabs--host">${part('nav')}</div>`;
  const banner = part('banner');
  const strip = part('strip');
  const status = part('status');
  return own(
    `<div class="dr-frame dr-gd-phone">${bar(part('top'))}` +
      (banner ? `<div class="dr-banner">${banner}</div>` : '') +
      (strip ? `<div class="dr-strip">${strip}</div>` : '') +
      `<div class="dr-frame__main"><div class="dr-view">${part('main')}</div></div>` +
      `<div class="dr-dock">${status ? `<div class="dr-status">${status}</div>` : ''}${tabs}</div></div>`,
    prefix,
  );
}

/** A sheet as it rises over a screen: a rounded card of its own. */
function sheet(markup: string, prefix: string): string {
  return own(`<div class="dr-gd-sheet"><div class="dr-sheet__body">${markup}</div></div>`, prefix);
}

const playerUi = (over: Partial<PlayerUi> = {}): PlayerUi => ({
  tab: 'now',
  podId: null,
  eventStandings: false,
  sheet: null,
  code: '',
  handle: '',
  pasted: '',
  watching: false,
  ballot: null,
  score: { more: false, won: 2, lost: 0, drawn: 1 },
  fieldError: null,
  note: null,
  clockChangedAt: null,
  wake: false,
  ...over,
});

/** A player's phone at one recorded moment. */
function playerModel(snapshot: Snapshot, phase: PlayerPhase, ui: Partial<PlayerUi> = {}): PlayerModel {
  const nowMs = Date.parse(snapshot.now);
  return {
    phase,
    snapshot,
    ui: playerUi(ui),
    net: { conn: 'ok', lastGoodAt: nowMs - 3000 },
    pending: [],
    offsetMs: 0,
    nowMs,
    savedName: null,
    mine: [],
    hostHere: false,
    standalone: false,
    library: null,
    origin: ORIGIN,
    install: null,
    installNudge: { done: false, home: false },
  };
}

/** The phone of the recorded player at a moment, on one tab, with a sheet or none. */
function player(name: string, tab: PlayerUi['tab'] = 'now', open: PlayerSheet | null = null): Parts {
  const snapshot = moment(name).views.player;
  const phase = playerPhase({ slug: snapshot.draft.slug, snapshot, trouble: null, door: null, watching: false });
  return renderPlayer(playerModel(snapshot, phase, { tab, sheet: open }));
}

/**
 * The ranking screen with two Cubes in the order and one still to place, so both lists show. The recorded player had
 * ranked all three; the picture keeps their first two, which is the same phone a moment earlier.
 */
function ranking(name: string): Parts {
  const recorded = moment(name).views.player;
  const me = recorded.me;
  const snapshot: Snapshot = me === null ? recorded : { ...recorded, me: { ...me, entries: me.entries.map((entry) => (entry.ballot ? { ...entry, ballot: { ...entry.ballot, ranking: entry.ballot.ranking.slice(0, 2), avoid: [] } } : entry)) } };
  const phase = playerPhase({ slug: snapshot.draft.slug, snapshot, trouble: null, door: null, watching: false });
  return renderPlayer(playerModel(snapshot, phase));
}

/** Someone at the door: the name form of a draft they have not joined. */
function joining(name: string): Parts {
  const snapshot = moment(name).views.stranger;
  const phase = playerPhase({ slug: snapshot.draft.slug, snapshot, trouble: null, door: SAMPLE_DOOR, watching: false });
  return renderPlayer(playerModel(snapshot, phase));
}

/** The host console at one recorded moment, with the invented door in place of the recorded one. */
function host(name: string, tab: HostUi['tab']): Parts {
  const recorded = moment(name).views.host;
  const snapshot: Snapshot = recorded.host ? { ...recorded, host: { ...recorded.host, door: recorded.host.door ? { ...recorded.host.door, ...SAMPLE_DOOR } : recorded.host.door } } : recorded;
  const nowMs = Date.parse(snapshot.now);
  const ui: HostUi = { tab, podId: null, sheet: null, addName: '', cubeName: '', picked: [], ballot: null, startTimer: false, hidden: [], note: null, report: [], wake: false, linkState: 'live', form: {}, formError: null, lineup: null, planKept: null, repair: null, reseat: null, rescue: false };
  const plan = planModel(snapshot.host ?? null, ui, null);
  const open = snapshot.host?.flights.find((flight) => flight.status === 'open') ?? null;
  const model: HostModel = {
    snapshot,
    ui,
    net: { conn: 'ok', lastGoodAt: nowMs - 3000 },
    pending: [],
    offsetMs: 0,
    nowMs,
    origin: ORIGIN,
    preview: open ? previewOpen(open, null) : null,
    lasting: true,
    library: null,
    hostLink: null,
    hostLinks: [],
    extras: plan.extras,
    review: plan.review,
    seatTools: plan.seatTools,
    tableTools: plan.tableTools,
    moveCheck: plan.moveCheck,
    newLink: null,
  };
  return renderHost(model);
}

/** The big screen in the room at one recorded moment. */
function bigScreen(name: string): string {
  const snapshot = moment(name).views.stranger;
  const nowMs = Date.parse(snapshot.now);
  const model: ScreenModel = {
    slug: snapshot.draft.slug,
    pinned: null,
    snapshot,
    trouble: null,
    ui: { started: true, sound: true, code: '', fieldError: null, busy: false, hold: null, later: true },
    net: { conn: 'ok', lastGoodAt: nowMs },
    offsetMs: 0,
    nowMs,
    origin: ORIGIN,
    door: SAMPLE_DOOR,
    doorState: 'ok',
    library: null,
  };
  const parts = renderScreen(model);
  return own(`<div class="dr-gd-tv"><div class="dr-gd-tv__bar">${stitch(parts, 'top')}</div><div class="dr-gd-tv__main">${stitch(parts, 'main')}</div></div>`, 'gd-tv');
}

/**
 * The printed door sign, the paper page alone. A sheet prints its time in the device's zone, and a build machine's
 * zone is not the reader's, so the recorded time is moved by the zone's offset: the sign then reads the recorded
 * time as UTC wherever the page is built.
 */
function doorSign(name: string): string {
  const view = moment(name).views.stranger;
  const recorded = Date.parse(view.now);
  const nowMs = recorded + new Date(recorded).getTimezoneOffset() * 60_000;
  const pages = printSheets({ view, version: view.version, door: SAMPLE_DOOR, origin: ORIGIN, nowMs, pick: { sheet: 'door', round: null } });
  return own(`<div class="dr-gd-paper">${pages.html}</div>`, 'gd-sign');
}

/** The app icon as inline SVG, with its accessible name. */
export function guideIcon(): string {
  return iconPicture(DRAFTS_APP.icon, `${DRAFTS_APP.name} icon`).html;
}

/** Every picture of the guide. Pure: the same build draws the same markup. */
export function guideScreens(): GuideScreens {
  const round = player('round-1-open', 'now', { kind: 'confirm-score', key: 'g:2:1' });
  return {
    join: phone(joining('lobby'), 'tabs', 'gd-join'),
    rank: phone(ranking('rankings-in'), 'tabs', 'gd-rank'),
    seat: phone(player('seated'), 'tabs', 'gd-seat'),
    round: phone(player('round-1-open'), 'tabs', 'gd-round'),
    confirm: sheet(round.sheet?.html ?? '', 'gd-confirm'),
    standings: phone(player('round-3-done', 'standings'), 'tabs', 'gd-stand'),
    hostDoor: phone(host('rankings-in', 'door'), 'nav', 'gd-door'),
    hostPlan: phone(host('found-plan', 'seats'), 'nav', 'gd-plan'),
    hostRound: phone(host('round-1-open', 'now'), 'nav', 'gd-run'),
    bigScreen: bigScreen('lobby'),
    doorSign: doorSign('lobby'),
    install: sheet(installSheet({ way: 'ios-safari' }).html, 'gd-install'),
  };
}
