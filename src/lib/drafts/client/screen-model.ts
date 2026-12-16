// What the big screen works out from its model: the scene, a panel per pod, the page of panels on show, the door
// view, the "Updated 6 s ago" words and when to ring the chime. Pure: no markup, no device clock, public data and
// the door only. The one host field read here is `host.door`, which is all sync.ts leaves of a host part on this
// page. Spec: docs/drafts/PAGES.md section 10.1.
import { cleanDoorCode, isDoorKey, isSlug } from '../codes.ts';
import type { PodView, PublicView } from '../shared.ts';
import { SCREEN } from './app.ts';
import { clockNow } from './clock.ts';
import type { ClockNow } from './clock.ts';
import type { ScreenModel } from './model.ts';
import { draftLink, joinLink } from './route.ts';
import type { Secrets } from './route.ts';
import type { ScreenDoor } from './store.ts';

export type ScreenScene = 'start' | 'opening' | 'trouble' | 'lobby' | 'pods' | 'final';

/** One pod on the screen: its seats while drafting, its round with the clock, or its standings once done. */
export type ScreenPanel = { pod: PodView; kind: 'seats' | 'round' | 'standings'; round: number | null };

/**
 * The door as the screen shows it. 'open': the QR (`oneScan` is true when the link holds the key, false for the
 * plain draft link beside a typed code). 'shut': "Door shut". 'changed': the host made a new code. 'none': no door
 * here, so the code box. 'over': the draft is closed.
 */
export type ScreenDoorView =
  | { state: 'open'; link: string; code: string; oneScan: boolean }
  | { state: 'shut'; code: string | null }
  | { state: 'changed' }
  | { state: 'none' }
  | { state: 'over' };

const podDone = (pod: PodView): boolean => pod.state.finished || pod.status === 'finished';

/** The door a screen link's fragment carries: a code, with or without a key. Null with no code. */
export function doorFromSecrets(secrets: Secrets): ScreenDoor | null {
  const code = cleanDoorCode(secrets.doorCode);
  if (code === null) return null;
  return { key: isDoorKey(secrets.doorKey) ? secrets.doorKey : null, code };
}

/**
 * The scene, in this order: 'start' with no draft named; 'trouble' when the draft cannot be shown at all; 'opening'
 * until the first snapshot; 'final' for a closed or frozen draft and once every pod is finished; 'lobby' with no
 * pods; else 'pods'. Trouble with a snapshot on screen (a rest, a lost line) keeps the scene and shows the banner.
 */
export function screenScene(model: ScreenModel): ScreenScene {
  if (model.slug === null) return 'start';
  const view = model.snapshot;
  if (model.trouble !== null && (view === null || model.trouble === 'gone')) return 'trouble';
  if (view === null) return 'opening';
  if (view.draft.status !== 'live') return 'final';
  if (view.pods.length === 0) return 'lobby';
  return view.pods.every(podDone) ? 'final' : 'pods';
}

/** A panel per fired pod, by flight then table; only the pinned pod when `pinned` names one. */
export function screenPanels(view: PublicView, pinned: string | null): ScreenPanel[] {
  const flightOf = new Map(view.flights.map((flight) => [flight.id, flight.number] as const));
  const pods = [...view.pods].sort((a, b) => (flightOf.get(a.flightId) ?? 0) - (flightOf.get(b.flightId) ?? 0) || a.table - b.table);
  const named = pinned === null ? [] : pods.filter((pod) => pod.id === pinned);
  return (named.length > 0 ? named : pods).map((pod) => {
    if (podDone(pod)) return { pod, kind: 'standings', round: null };
    const rounds = pod.state.rounds;
    if (rounds.length === 0) return { pod, kind: 'seats', round: null };
    return { pod, kind: 'round', round: rounds[rounds.length - 1].number };
  });
}

/** The panels on show now: all of them up to `SCREEN.podsPerPage`, else the page the clock picks. */
export function screenPage(panels: readonly ScreenPanel[], nowMs: number): { shown: ScreenPanel[]; page: number; pages: number } {
  const per = SCREEN.podsPerPage;
  if (panels.length <= per) return { shown: [...panels], page: 0, pages: 1 };
  const pages = Math.ceil(panels.length / per);
  const turn = Number.isFinite(nowMs) && nowMs > 0 ? Math.floor(nowMs / SCREEN.pageMs) : 0;
  const page = turn % pages;
  return { shown: panels.slice(page * per, page * per + per), page, pages };
}

/**
 * The door to draw: `snapshot.host.door` first (the same browser holds a host link, so a new code follows live),
 * then the stored screen door, then none. 'over' once the draft is not live. A shut door reads 'shut' whichever
 * door is known. 'changed' only for the stored door, whose check said so.
 */
export function screenDoor(model: ScreenModel): ScreenDoorView {
  const view = model.snapshot;
  if (view === null) return { state: 'none' };
  if (view.draft.status !== 'live') return { state: 'over' };
  const slug = isSlug(model.slug) ? model.slug : view.draft.slug;
  const hostDoor = view.host?.door ?? null;
  const live = hostDoor !== null && cleanDoorCode(hostDoor.code) !== null ? { key: isDoorKey(hostDoor.key) ? hostDoor.key : null, code: cleanDoorCode(hostDoor.code) as string } : null;
  const door = live ?? model.door;
  if (!view.draft.doorOpen || (live !== null && hostDoor !== null && !hostDoor.open)) return { state: 'shut', code: door?.code ?? null };
  if (door === null) return { state: 'none' };
  if (live === null && model.doorState === 'changed') return { state: 'changed' };
  if (door.key !== null) return { state: 'open', link: joinLink(model.origin, slug, door.key), code: door.code, oneScan: true };
  return { state: 'open', link: draftLink(model.origin, slug), code: door.code, oneScan: false };
}

/** "Updated 6 s ago", from the last good answer: seconds up to 90, then whole minutes. */
export function freshText(lastGoodAt: number | null, nowMs: number): string {
  if (lastGoodAt === null || !Number.isFinite(lastGoodAt) || !Number.isFinite(nowMs)) return 'Not updated yet';
  const seconds = Math.max(0, Math.floor((nowMs - lastGoodAt) / 1000));
  if (seconds < 2) return 'Updated just now';
  if (seconds <= 90) return `Updated ${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Updated ${minutes} min ago`;
  return 'Updated over an hour ago';
}

/**
 * The clock state of each pod now, and whether the chime rings: true when a pod seen running before is at time now.
 * A pod first seen at time never rings.
 */
export function timeUps(
  before: Readonly<Record<string, ClockNow['state']>>,
  view: PublicView,
  offsetMs: number,
  deviceNow: number,
): { states: Record<string, ClockNow['state']>; ring: boolean } {
  const states: Record<string, ClockNow['state']> = {};
  let ring = false;
  for (const pod of view.pods) {
    const state = clockNow(pod.timer, offsetMs, deviceNow).state;
    states[pod.id] = state;
    if (state === 'time' && Object.hasOwn(before, pod.id) && before[pod.id] === 'running') ring = true;
  }
  return { states, ring };
}
