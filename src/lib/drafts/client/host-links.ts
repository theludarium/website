// The pure logic of the More tab's links and settings and of a take-over (M2). How many links are in use, what
// turning one off reaches, the close time choices (72 hour cap), the settings form check and the words for a
// refused take-over. Host pages only. Nothing here reads a clock, a token or a key: the time comes in as `nowMs`.
// Spec: docs/drafts/PAGES.md sections 2.3, 4.7, 4.10 and 15.
import { DRAFT_LIMITS, DRAFT_MESSAGES } from '../shared.ts';
import type { HostView, Snapshot } from '../shared.ts';
import { cleanText } from '../validate.ts';
import { dayTimeText } from './host-now.ts';

type Link = HostView['links'][number];

const HOUR_MS = 3_600_000;

/** The title the server gives a draft whose title is left empty. */
const DEFAULT_TITLE = 'Cube draft';

const linksOf = (host: HostView): Link[] => (Array.isArray(host.links) ? host.links.slice(0, DRAFT_LIMITS.linksEver) : []);
const isLive = (link: Link): boolean => link.revokedAt === null || link.revokedAt === undefined;

/** "2 of 6 co-host links in use, 5 of 20 links made". `full` when no more can be made. */
export function linkRoom(host: HostView): { live: number; made: number; text: string; full: boolean } {
  const links = linksOf(host);
  const live = links.filter((link) => link.role === 'cohost' && isLive(link)).length;
  const made = links.length;
  return {
    live,
    made,
    text: `${live} of ${DRAFT_LIMITS.cohostLinks} co-host links in use, ${made} of ${DRAFT_LIMITS.linksEver} links made`,
    full: live >= DRAFT_LIMITS.cohostLinks || made >= DRAFT_LIMITS.linksEver,
  };
}

/** Every link id the server's walk reaches from one link: the link, each link it made, and theirs, live or not. */
function reachIds(links: readonly Link[], hostId: string): string[] {
  if (!links.some((link) => link.id === hostId)) return [];
  const reached = [hostId];
  // Each id enters once, so the walk visits at most every link.
  for (let i = 0; i < reached.length && i < DRAFT_LIMITS.linksEver; i += 1) {
    for (const link of links) if (link.madeBy === reached[i] && !reached.includes(link.id)) reached.push(link.id);
  }
  return reached;
}

/**
 * Every link turning this one off would turn off: the link itself, each link it made, and theirs (`madeBy`). Only
 * links that still work are listed, in the order of the list, at most 20. Empty for an id that is not a link.
 */
export function revokeReach(host: HostView, hostId: string): HostView['links'] {
  const links = linksOf(host);
  const reached = reachIds(links, hostId);
  return links.filter((link) => isLive(link) && reached.includes(link.id));
}

/** True when this link may turn that one off: the main host, a live link, and never the link in use. */
export function canRevoke(host: HostView, hostId: string): boolean {
  if (host.role !== 'host') return false;
  const links = linksOf(host);
  const target = links.find((link) => link.id === hostId);
  if (target === undefined || !isLive(target)) return false;
  return !reachIds(links, hostId).includes(host.hostId);
}

/** The label the co-host field starts with, such as "Co-host 2". */
export function defaultCohostLabel(host: HostView): string {
  return `Co-host ${linksOf(host).filter((link) => link.role === 'cohost').length + 1}`;
}

/** The latest the draft may close, in ms: 72 hours after the create link's `createdAt`. Null when it cannot be read. */
export function closeCapMs(host: HostView): number | null {
  const made = linksOf(host).find((link) => link.how === 'create');
  const at = made === undefined || typeof made.createdAt !== 'string' ? Number.NaN : Date.parse(made.createdAt);
  return Number.isFinite(at) ? at + DRAFT_LIMITS.closeHours.cap * HOUR_MS : null;
}

/**
 * The later close times on offer, each later than now and the current close and no later than the cap. Empty for
 * none: no host part, a draft that is not live, a cap that cannot be read, or a close already at the cap. The
 * hours count from the current close, or from now when that has passed.
 */
export function closeChoices(snapshot: Snapshot, nowMs: number): { value: string; label: string; closesAt: string }[] {
  const host = snapshot.host;
  if (host === null || host === undefined || snapshot.draft.status !== 'live' || !Number.isFinite(nowMs)) return [];
  const cap = closeCapMs(host);
  const closes = Date.parse(snapshot.draft.closesAt);
  if (cap === null || !Number.isFinite(closes)) return [];
  const base = Math.max(closes, nowMs);
  const wanted: { value: string; words: string; at: number }[] = [
    { value: '1h', words: '1 hour later', at: base + HOUR_MS },
    { value: '3h', words: '3 hours later', at: base + 3 * HOUR_MS },
    { value: 'max', words: 'As late as allowed', at: cap },
  ];
  const out: { value: string; label: string; closesAt: string }[] = [];
  const seen = new Set<number>();
  for (const choice of wanted) {
    if (!(choice.at > nowMs && choice.at > closes && choice.at <= cap) || seen.has(choice.at)) continue;
    seen.add(choice.at);
    const when = dayTimeText(choice.at);
    out.push({ value: choice.value, label: when === '' ? choice.words : `${choice.words}: ${when}`, closesAt: new Date(choice.at).toISOString() });
  }
  return out;
}

/**
 * The settings form read against the snapshot: only what changed, or the field at fault with its words. A field
 * the form does not hold is left as it is. An empty title becomes the default title, as the server would make it.
 */
export function settingsChange(
  snapshot: Snapshot,
  form: Readonly<Record<string, string>>,
): { ok: true; change: { title?: string; roundMinutes?: number } } | { ok: false; field: string; words: string } {
  const change: { title?: string; roundMinutes?: number } = {};
  const typedTitle = Object.hasOwn(form, 'setTitle') ? form.setTitle : undefined;
  if (typedTitle !== undefined) {
    const clean = cleanText(typedTitle, DRAFT_LIMITS.title);
    if (clean === null) return { ok: false, field: 'setTitle', words: DRAFT_MESSAGES.title };
    const title = clean === '' ? DEFAULT_TITLE : clean;
    if (title !== snapshot.draft.title) change.title = title;
  }
  const typedMinutes = Object.hasOwn(form, 'setMinutes') ? form.setMinutes : undefined;
  if (typedMinutes !== undefined) {
    const text = typeof typedMinutes === 'string' ? typedMinutes.trim() : '';
    const minutes = /^[0-9]{1,3}$/.test(text) ? Number(text) : Number.NaN;
    if (!(minutes >= DRAFT_LIMITS.roundMinutes.min && minutes <= DRAFT_LIMITS.roundMinutes.max)) return { ok: false, field: 'setMinutes', words: DRAFT_MESSAGES.minutes };
    if (minutes !== snapshot.draft.roundMinutes) change.roundMinutes = minutes;
  }
  return { ok: true, change };
}

/** True while the main host may delete the draft: live, and no flight has fired. */
export function canDelete(snapshot: Snapshot): boolean {
  const host = snapshot.host;
  if (host === null || host === undefined || host.role !== 'host' || snapshot.draft.status !== 'live') return false;
  if (snapshot.pods.length > 0) return false;
  return !host.flights.some((flight) => flight.status === 'running' || flight.status === 'finished');
}

/** The page's words for each way a take-over is refused, and the field they go under. */
const RESCUE_WORDS: Readonly<Record<string, { field: 'rescueCode' | 'key' | null; words: string }>> = {
  'host-key': { field: 'key', words: 'That host key is not right.' },
  door: { field: 'rescueCode', words: 'That door code is not the one for this draft. Read it again from the big screen or the door sign.' },
  'door-paused': { field: 'rescueCode', words: 'Typed codes are paused for a while. Wait, then try again.' },
  slow: { field: null, words: 'Too many tries from here. Wait a while, then try again.' },
  links: { field: null, words: 'This draft has as many host links as it can hold. A host who is still in must turn one off first.' },
  closed: { field: null, words: 'This draft is closed. A take-over needs a live door.' },
  'not-set-up': { field: null, words: 'Take-overs are not set up on this site yet. Tell the owner.' },
  label: { field: null, words: DRAFT_MESSAGES.label },
  gone: { field: null, words: 'That draft is not here any more.' },
};

/** Where the words of a refused take-over go: under the code, under the key, or above the form (null). */
export function rescueRefusal(error: string): { field: 'rescueCode' | 'key' | null; words: string } {
  if (typeof error === 'string' && Object.hasOwn(RESCUE_WORDS, error)) return { ...RESCUE_WORDS[error] };
  return { field: null, words: 'The take-over did not go through. Try again.' };
}
