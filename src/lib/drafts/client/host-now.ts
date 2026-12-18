// The host's Now card and the attention list (lane F). Both are pure: one snapshot in, sentences and buttons out.
// The Now card is one sentence about where the night is and the one main button of the console. The first
// attention item that needs a tap takes the card; otherwise the stage of the night does. With pods in different
// states the card takes the most urgent group and lists the other pods under it. Nothing here reads a clock:
// `nowMs` is server time as the page knows it.
// Spec: docs/drafts/PAGES.md sections 4.2, 4.6, 4.7 and 15.
import { DRAFT_LIMITS, DRAFTS_ENGINE_VERSION } from '../shared.ts';
import type { PodView, Snapshot } from '../shared.ts';
import type { Names, PlayerId } from '../types.ts';
import { summaryText } from '../words.ts';
import { HOST_ACT } from './acts.ts';
import type { HostAct } from './acts.ts';
import { clockNow, clockText } from './clock.ts';
import type { ClockNow } from './clock.ts';
import { flagItems, troubleItem } from './host-log.ts';
import { fixWindowEnds, roundFacts, waitingPlayers } from './select.ts';
import { timeText } from './text.ts';

/** One button: the act, its words, and its `data-` arguments (`id`, `pod`, `round`, `player`, `value`). */
export type NowAct = { act: HostAct; label: string; args: Record<string, string> };

export type AttentionItem = {
  key: string;
  kind: 'hold' | 'dispute' | 'late' | 'ready' | 'unranked' | 'door-shut' | 'time' | 'joins' | 'paused' | 'flag' | 'trouble';
  text: string;
  acts: NowAct[];
  needsTap: boolean;
};

export type NowCard = {
  text: string;
  main: NowAct | null;
  also: NowAct[];
  /** The pods the main button acts on. */
  pods: string[];
  /** One line per other pod when states differ (section 4.2). */
  others: { podId: string; text: string }[];
};

/** The join count from which the door line shows (the limit is 60 in 10 minutes). */
export const JOINS_WARN_FROM = 45;

// ---------- small words ----------

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** '1', '1 and 3', '1, 2 and 3'. */
function list(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const playerName = (names: Names, id: PlayerId): string => names.players.get(id) || 'a removed player';
const cubeName = (names: Names, id: string): string => names.cubes.get(id) || 'a removed Cube';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** 'Dec 19, 9:41 pm' in the device's zone. Empty for a time that is not a number. */
export function dayTimeText(ms: number): string {
  const time = timeText(ms);
  if (time === '') return '';
  const date = new Date(ms);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${time}`;
}

const parse = (iso: string | null): number => (typeof iso === 'string' ? Date.parse(iso) : Number.NaN);

// ---------- one pod's stage ----------

/**
 * Where one pod stands for a host. `pair`: the latest round is all in and the next can be paired. `finish`: the
 * last planned round is all in. `blocked`: all in, but a score is disputed. `time`: the round clock ran out with a
 * match still open. `open`: a round is being played. `seated`: no round yet.
 */
export type PodStage = 'finished' | 'seated' | 'open' | 'time' | 'blocked' | 'pair' | 'finish';

export type PodNow = { pod: PodView; stage: PodStage; round: number; next: number | null; reported: number; matches: number; clock: ClockNow };

export function podNow(pod: PodView, nowMs: number): PodNow {
  const facts = roundFacts(pod);
  const clock = clockNow(pod.timer, 0, nowMs);
  const base = { pod, round: facts.latest, next: facts.next, reported: facts.reported, matches: facts.matches, clock };
  if (pod.state.finished || pod.status === 'finished') return { ...base, stage: 'finished', next: null };
  if (pod.state.rounds.length === 0) return { ...base, stage: 'seated', next: 1 };
  if (facts.complete) {
    if (facts.disputes > 0) return { ...base, stage: 'blocked', next: null };
    return { ...base, stage: facts.next === null ? 'finish' : 'pair' };
  }
  if (clock.state === 'time' && clock.round === facts.latest) return { ...base, stage: 'time', next: null };
  return { ...base, stage: 'open', next: null };
}

/** The clock in a few words: '31:42', 'paused at 12:00', 'time is up', 'clock not started'. */
function clockWords(clock: ClockNow): string {
  if (clock.state === 'running') return clockText(clock.leftMs);
  if (clock.state === 'paused') return `paused at ${clockText(clock.leftMs)}`;
  if (clock.state === 'time') return 'time is up';
  return 'clock not started';
}

/** One pod in one line: 'Pod 2: round 2, 12:40, 3 of 5 in'. */
export function podLine(now: PodNow): string {
  const head = `Pod ${now.pod.table}`;
  switch (now.stage) {
    case 'finished':
      return `${head}: finished`;
    case 'seated':
      return `${head}: drafting, ${clockWords(now.clock)}`;
    case 'pair':
    case 'finish':
      return `${head}: round ${now.round} is done`;
    case 'blocked':
      return `${head}: round ${now.round}, scores differ`;
    default:
      return `${head}: round ${now.round}, ${clockWords(now.clock)}, ${now.reported} of ${now.matches} in`;
  }
}

const openMatches = (now: PodNow): number => Math.max(0, now.matches - now.reported);

function timeUpText(now: PodNow): string {
  const open = openMatches(now);
  return `Round ${now.round} time is up in pod ${now.pod.table}. ${open} ${open === 1 ? 'match has' : 'matches have'} no result.`;
}

/** The button a ready pod gets, alone or on the list. */
function readyAct(now: PodNow): NowAct | null {
  if (now.stage === 'seated') return { act: HOST_ACT.pair, label: 'Pair round 1', args: { pod: now.pod.id, round: '1' } };
  if (now.stage === 'pair' && now.next !== null) return { act: HOST_ACT.pair, label: `Pair round ${now.next}`, args: { pod: now.pod.id, round: String(now.next) } };
  if (now.stage === 'finish') return { act: HOST_ACT.finishPod, label: `Finish pod ${now.pod.table}`, args: { pod: now.pod.id } };
  return null;
}

// ---------- the attention list ----------

/**
 * Everything that wants a host's eye, most pressing first: phones to confirm, scores that differ, latecomers,
 * players who have not ranked, a shut door, pods ready for a tap (with 2 or more pods), a round out of time, a
 * busy door and paused codes. Each is one sentence and up to two buttons. Empty without the host part. `hidden`
 * holds the keys of report flags a host marked "Looks right" on this device (M2); no other kind can be hidden.
 */
export function attention(snapshot: Snapshot, names: Names, nowMs: number, hidden: readonly string[]): AttentionItem[] {
  const host = snapshot.host;
  if (host === null || host === undefined) return [];
  const live = snapshot.draft.status === 'live';
  const frozen = snapshot.draft.status === 'frozen';
  if (frozen) return [];
  const items: AttentionItem[] = [];
  const seatsOut = snapshot.pods.length > 0;

  const doorShut: AttentionItem | null =
    live && host.door.open === false
      ? {
          key: 'door-shut',
          kind: 'door-shut',
          text: 'The door is shut. Nobody can join or get back in on a new phone.',
          acts: [{ act: HOST_ACT.door, label: 'Open the door', args: { value: 'open' } }],
          needsTap: false,
        }
      : null;
  // After seats went out behind a shut door, latecomers and dead phones are locked out, so this leads the list.
  if (doorShut !== null && seatsOut) items.push(doorShut);

  if (live) {
    for (const player of host.players) {
      for (const hold of player.holds) {
        if (!hold.contested || hold.releasedAt !== null) continue;
        const at = timeText(parse(hold.createdAt));
        const facts = [hold.platform, at].filter((text) => typeof text === 'string' && text !== '');
        items.push({
          key: `hold:${hold.id}`,
          kind: 'hold',
          text: `${playerName(names, player.id)} joined on a second phone${facts.length === 0 ? '' : ` (${facts.join(', ')})`}.`,
          acts: [
            { act: HOST_ACT.confirmHold, label: 'Confirm', args: { id: hold.id } },
            { act: HOST_ACT.removeHold, label: 'Remove it', args: { id: hold.id } },
          ],
          needsTap: true,
        });
      }
    }
  }

  for (const pod of snapshot.pods) {
    const latest = pod.state.rounds.length;
    for (const round of pod.state.rounds) {
      for (const match of round.matches) {
        if (match.dispute === null || match.b === null) continue;
        const where = round.number === latest ? `pod ${pod.table}, match ${match.table ?? ''}` : `pod ${pod.table}, round ${round.number}, match ${match.table ?? ''}`;
        items.push({
          key: `dispute:${pod.id}:${round.number}:${match.a}`,
          kind: 'dispute',
          text: `Scores differ in ${where}.`,
          acts: [{ act: HOST_ACT.settle, label: 'Settle', args: { pod: pod.id, round: String(round.number), player: match.a } }],
          needsTap: true,
        });
      }
    }
  }

  if (live && snapshot.pods.some((pod) => !pod.state.finished)) {
    for (const id of waitingPlayers(snapshot)) {
      items.push({
        key: `late:${id}`,
        kind: 'late',
        text: `${playerName(names, id)} joined after seats went out.`,
        acts: [{ act: HOST_ACT.late, label: 'Seat at a pod', args: { player: id } }],
        needsTap: true,
      });
    }
  }

  if (live && snapshot.cubes.length > 1) {
    const unranked = host.flights.filter((flight) => flight.status === 'open' || flight.status === 'staged').reduce((sum, flight) => sum + flight.entries.filter((entry) => !entry.hasBallot).length, 0);
    if (unranked > 0) {
      items.push({
        key: 'unranked',
        kind: 'unranked',
        text: `${unranked} ${unranked === 1 ? 'player has' : 'players have'} not ranked.`,
        acts: [{ act: HOST_ACT.showUnranked, label: 'Show them', args: {} }],
        needsTap: false,
      });
    }
  }

  if (doorShut !== null && !seatsOut) items.push(doorShut);

  if (live) {
    const pods = snapshot.pods.map((pod) => podNow(pod, nowMs));
    if (pods.length >= 2) {
      for (const now of pods) {
        const act = readyAct(now);
        if (act === null) continue;
        const text = now.stage === 'seated' ? `Pod ${now.pod.table} is seated and has no round.` : `Round ${now.round} is done in pod ${now.pod.table}.`;
        items.push({ key: `ready:${now.pod.id}:${now.round}`, kind: 'ready', text, acts: [act], needsTap: false });
      }
    }
    for (const now of pods) {
      if (now.stage !== 'time') continue;
      items.push({
        key: `time:${now.pod.id}:${now.round}`,
        kind: 'time',
        text: timeUpText(now),
        acts: [{ act: HOST_ACT.goPod, label: `Go to pod ${now.pod.table}`, args: { pod: now.pod.id } }],
        needsTap: false,
      });
    }
    if (host.door.recentJoins >= JOINS_WARN_FROM) {
      items.push({
        key: 'joins',
        kind: 'joins',
        text: `${host.door.recentJoins} joined in the last ${DRAFT_LIMITS.joinFlood.minutes} minutes. ${DRAFT_LIMITS.joinFlood.joins} is the limit.`,
        acts: [{ act: HOST_ACT.goDoor, label: 'Go to the door', args: {} }],
        needsTap: false,
      });
    }
    if (host.door.paused) {
      items.push({ key: 'paused', kind: 'paused', text: 'Typed codes are paused for the rest of the hour.', acts: [], needsTap: false });
    }
  }

  // M2: reports hosts should check, less the ones marked "Looks right" on this device, then trouble on the site.
  items.push(...flagItems(snapshot, names, hidden));
  const trouble = troubleItem(snapshot);
  if (trouble !== null) items.push(trouble);

  const gone = new Set(hidden);
  return items.filter((item) => item.kind !== 'flag' || !gone.has(item.key));
}

// ---------- the Now card ----------

/** The pods among `podIds` a clock action applies to: `start` an idle clock, `pause` a running one, `resume` a paused one. */
export function clockPods(snapshot: Snapshot, podIds: readonly string[], op: 'start' | 'pause' | 'resume', nowMs: number): string[] {
  const want = op === 'start' ? 'idle' : op === 'pause' ? 'running' : 'paused';
  return snapshot.pods.filter((pod) => podIds.includes(pod.id) && !pod.state.finished && clockNow(pod.timer, 0, nowMs).state === want).map((pod) => pod.id);
}

const idList = (group: readonly PodNow[]): string => group.map((now) => now.pod.id).join(',');

/**
 * The clock buttons under the card for a group of pods, by each clock's state. One pod also gets +5 min. A button
 * for several pods (`timer-all`, or `draft-clock` with no pod) names its pods in `id`, joined by commas.
 */
function clockActs(group: readonly PodNow[], draft: boolean): NowAct[] {
  const acts: NowAct[] = [];
  const idle = group.filter((now) => now.clock.state === 'idle');
  const running = group.filter((now) => now.clock.state === 'running');
  const paused = group.filter((now) => now.clock.state === 'paused');
  const one = group.length === 1;
  if (idle.length > 0) {
    if (draft) {
      acts.push(
        one
          ? { act: HOST_ACT.draftClock, label: 'Start the draft clock', args: { pod: group[0].pod.id } }
          : { act: HOST_ACT.draftClock, label: `Start the draft clock at ${count(idle.length, 'pod', 'pods')}`, args: { id: idList(idle) } },
      );
    } else if (one) acts.push({ act: HOST_ACT.timer, label: 'Start clock', args: { pod: group[0].pod.id, value: 'start' } });
    else acts.push({ act: HOST_ACT.timerAll, label: `Start the clock at ${count(idle.length, 'pod', 'pods')}`, args: { value: 'start', id: idList(idle) } });
  }
  if (running.length > 0) {
    if (one) {
      acts.push({ act: HOST_ACT.timer, label: 'Pause', args: { pod: group[0].pod.id, value: 'pause' } });
      acts.push({ act: HOST_ACT.extend, label: '+5 min', args: { pod: group[0].pod.id, value: '300' } });
    } else acts.push({ act: HOST_ACT.timerAll, label: `Pause ${count(running.length, 'clock', 'clocks')}`, args: { value: 'pause', id: idList(running) } });
  }
  if (paused.length > 0) {
    if (one) acts.push({ act: HOST_ACT.timer, label: 'Resume', args: { pod: group[0].pod.id, value: 'resume' } });
    else acts.push({ act: HOST_ACT.timerAll, label: `Resume ${count(paused.length, 'clock', 'clocks')}`, args: { value: 'resume', id: idList(paused) } });
  }
  return acts;
}

const tables = (group: readonly PodNow[]): string => list(group.map((now) => String(now.pod.table)));

/** The lines for every pod the card does not act on. None with one pod. */
function otherLines(all: readonly PodNow[], acting: readonly string[]): { podId: string; text: string }[] {
  if (all.length < 2) return [];
  return all.filter((now) => !acting.includes(now.pod.id)).map((now) => ({ podId: now.pod.id, text: podLine(now) }));
}

/** What still stands open when a host goes to close: unfinished pods, open matches, disputed scores. Empty when nothing does. */
export function closeBlockers(snapshot: Snapshot): string[] {
  const lines: string[] = [];
  const unfinished = snapshot.pods.filter((pod) => !pod.state.finished);
  if (unfinished.length > 0) lines.push(`${unfinished.length === 1 ? 'Pod' : 'Pods'} ${list(unfinished.map((pod) => String(pod.table)))} ${unfinished.length === 1 ? 'is' : 'are'} not finished.`);
  let open = 0;
  let disputes = 0;
  for (const pod of snapshot.pods) {
    for (const round of pod.state.rounds) {
      for (const match of round.matches) {
        if (match.b === null) continue;
        if (match.result === null) open += 1;
        if (match.dispute !== null) disputes += 1;
      }
    }
  }
  if (open > 0) lines.push(`${open} ${open === 1 ? 'match has' : 'matches have'} no result.`);
  if (disputes > 0) lines.push(`${disputes} ${disputes === 1 ? 'score is' : 'scores are'} disputed.`);
  const waiting = snapshot.flights.filter((flight) => flight.status === 'open' || flight.status === 'staged');
  if (waiting.length > 0 && snapshot.players.length > 0 && snapshot.pods.length === 0) lines.push(`${count(snapshot.players.length, 'player is', 'players are')} in and nobody has a seat yet.`);
  return lines;
}

/** True when the player has an open match in the pod's latest round, so a drop asks "Did they win a game in this match?" */
export function dropAsksWon(snapshot: Snapshot, podId: string, playerId: PlayerId): boolean {
  const pod = snapshot.pods.find((item) => item.id === podId);
  if (pod === undefined || pod.state.rounds.length === 0) return false;
  const round = pod.state.rounds[pod.state.rounds.length - 1];
  return round.matches.some((match) => match.b !== null && match.result === null && (match.a === playerId || match.b === playerId));
}

const EMPTY: NowCard = { text: '', main: null, also: [], pods: [], others: [] };

/**
 * The Now card. `items` is the list `attention` made from the same snapshot. The first item that needs a tap takes
 * the card. Otherwise the stage of the night does: the lobby, a stored seat plan, the pods, the close.
 */
export function hostNow(snapshot: Snapshot, names: Names, items: readonly AttentionItem[], nowMs: number): NowCard {
  const host = snapshot.host;
  if (host === null || host === undefined) return EMPTY;
  const status = snapshot.draft.status;
  if (status === 'frozen') return { ...EMPTY, text: 'This draft is frozen. Nothing can change now.' };
  const pods = snapshot.pods.map((pod) => podNow(pod, nowMs));

  const alert = items.find((item) => item.needsTap && item.acts.length > 0);
  if (alert !== undefined) return { text: alert.text, main: alert.acts[0], also: alert.acts.slice(1), pods: [], others: otherLines(pods, []) };

  if (status === 'closed') {
    const ends = fixWindowEnds(snapshot);
    const until = ends === null ? '' : dayTimeText(ends);
    return { ...EMPTY, text: until === '' ? `Closed. You can still fix results for ${DRAFT_LIMITS.fixWindowDays} days after it closed.` : `Closed. You can still fix results until ${until}.` };
  }

  // ----- before seats are out -----
  if (pods.length === 0) {
    const flight = host.flights.find((item) => item.status === 'staged') ?? host.flights.find((item) => item.status === 'open') ?? null;
    if (flight === null) return { ...EMPTY, text: 'Nothing is running in this draft.' };
    const fire: NowAct = { act: HOST_ACT.fire, label: 'Seat everyone', args: { id: flight.id } };
    if (flight.status === 'staged') {
      const totals = flight.proposal?.staged?.totals ?? null;
      const summary = totals === null ? '' : ` ${summaryText(totals)}`;
      const back: NowAct = { act: HOST_ACT.unstage, label: 'Back to open', args: { id: flight.id } };
      // A plan made by another engine version cannot be seated (409 `restage`), so the one exit leads.
      if (flight.proposal !== null && flight.proposal.engine !== DRAFTS_ENGINE_VERSION) {
        return { text: 'A seat plan is stored, made by another version of the drafts tool. Go back to open, then seat everyone.', main: back, also: [], pods: [], others: [] };
      }
      return { text: `A seat plan is stored.${summary}`, main: fire, also: [back], pods: [], others: [] };
    }
    const players = flight.entries.length;
    if (players < 2) {
      return {
        text: 'Waiting for players.',
        main: { act: HOST_ACT.goDoor, label: 'Show the door', args: {} },
        also: [{ act: HOST_ACT.goDoor, label: 'Add a player', args: { value: 'add' } }],
        pods: [],
        others: [],
      };
    }
    if (snapshot.cubes.length === 1) return { text: `${players} players in. One Cube tonight: ${snapshot.cubes[0].name}.`, main: fire, also: [], pods: [], others: [] };
    const ranked = flight.entries.filter((entry) => entry.hasBallot).length;
    return {
      text: `${players} players in, ${ranked} ${ranked === 1 ? 'has' : 'have'} ranked.`,
      main: fire,
      also: ranked < players ? [{ act: HOST_ACT.showUnranked, label: 'Show who has not ranked', args: {} }] : [],
      pods: [],
      others: [],
    };
  }

  // ----- pods: the most urgent group that needs a tap -----
  const done = pods.filter((now) => now.stage === 'pair' || now.stage === 'finish');
  if (done.length > 0) {
    // Pods that finished the same round and take the same next step move together; the lowest pod number picks the group.
    const lead = done[0];
    const group = done.filter((now) => now.stage === lead.stage && now.round === lead.round);
    const ids = group.map((now) => now.pod.id);
    const one = group.length === 1;
    const text = one ? `Round ${lead.round} is done in pod ${lead.pod.table}.` : `Round ${lead.round} is done at pods ${tables(group)}.`;
    const main: NowAct =
      lead.stage === 'finish'
        ? one
          ? { act: HOST_ACT.finishPod, label: `Finish pod ${lead.pod.table}`, args: { pod: lead.pod.id } }
          : { act: HOST_ACT.finishAll, label: `Finish ${group.length} pods`, args: { id: ids.join(',') } }
        : one
          ? { act: HOST_ACT.pair, label: `Pair round ${lead.next}`, args: { pod: lead.pod.id, round: String(lead.next) } }
          : { act: HOST_ACT.pairAll, label: `Pair round ${lead.next} at ${group.length} pods`, args: { round: String(lead.next), id: ids.join(',') } };
    return { text, main, also: [], pods: ids, others: otherLines(pods, ids) };
  }

  const seated = pods.filter((now) => now.stage === 'seated');
  if (seated.length > 0) {
    const ids = seated.map((now) => now.pod.id);
    const one = seated.length === 1;
    const text = one ? `Pod ${seated[0].pod.table} is drafting ${cubeName(names, seated[0].pod.cubeId)}.` : `Pods ${tables(seated)} are drafting.`;
    const main: NowAct = one
      ? { act: HOST_ACT.pair, label: 'Pair round 1', args: { pod: seated[0].pod.id, round: '1' } }
      : { act: HOST_ACT.pairAll, label: `Pair round 1 at ${seated.length} pods`, args: { round: '1', id: ids.join(',') } };
    return { text, main, also: clockActs(seated, true), pods: ids, others: otherLines(pods, ids) };
  }

  const late = pods.filter((now) => now.stage === 'time');
  if (late.length > 0) {
    const ids = late.map((now) => now.pod.id);
    const text = late.length === 1 ? timeUpText(late[0]) : `Round time is up at pods ${tables(late)}, with matches still open.`;
    return { text, main: { act: HOST_ACT.goPod, label: `Go to pod ${late[0].pod.table}`, args: { pod: late[0].pod.id } }, also: [], pods: ids, others: otherLines(pods, ids) };
  }

  // ----- nothing needs a tap: rounds being played -----
  const open = pods.filter((now) => now.stage === 'open' || now.stage === 'blocked');
  if (open.length > 0) {
    const ids = open.map((now) => now.pod.id);
    const idle = open.filter((now) => now.clock.state === 'idle');
    if (open.length === 1) {
      const now = open[0];
      const head = `Round ${now.round}: ${now.reported} of ${now.matches} ${now.matches === 1 ? 'result' : 'results'} in.`;
      if (now.clock.state === 'idle') {
        return {
          text: `${head} The clock has not started.`,
          main: { act: HOST_ACT.timer, label: 'Start clock', args: { pod: now.pod.id, value: 'start' } },
          also: [],
          pods: ids,
          others: otherLines(pods, ids),
        };
      }
      return { text: head, main: null, also: clockActs(open, false), pods: ids, others: otherLines(pods, ids) };
    }
    const reported = open.reduce((sum, now) => sum + now.reported, 0);
    const matches = open.reduce((sum, now) => sum + now.matches, 0);
    const head = `${open.length} pods are playing. ${reported} of ${matches} results in.`;
    if (idle.length > 0) {
      const idleIds = idle.map((now) => now.pod.id);
      return {
        text: `${head} ${idle.length === 1 ? `The clock at pod ${idle[0].pod.table} has` : `The clocks at pods ${tables(idle)} have`} not started.`,
        main:
          idle.length === 1
            ? { act: HOST_ACT.timer, label: `Start the clock at pod ${idle[0].pod.table}`, args: { pod: idle[0].pod.id, value: 'start' } }
            : { act: HOST_ACT.timerAll, label: `Start the clock at ${idle.length} pods`, args: { value: 'start', id: idleIds.join(',') } },
        also: clockActs(
          open.filter((now) => now.clock.state !== 'idle'),
          false,
        ),
        pods: idleIds,
        others: otherLines(pods, idleIds),
      };
    }
    return { text: head, main: null, also: clockActs(open, false), pods: ids, others: otherLines(pods, ids) };
  }

  // ----- every pod is finished -----
  if (host.role === 'host') return { text: 'Every pod is finished.', main: { act: HOST_ACT.close, label: 'Close the draft', args: {} }, also: [], pods: [], others: [] };
  const closes = timeText(parse(snapshot.draft.closesAt));
  return { ...EMPTY, text: closes === '' ? 'Every pod is finished. It closes on its own.' : `Every pod is finished. It closes on its own at ${closes}.` };
}
