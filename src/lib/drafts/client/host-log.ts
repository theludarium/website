// The hosts' log in words, and the two attention items M1 left out: a flagged report and trouble. Pure: one
// snapshot in, sentences and buttons out. Every sentence names players, Cubes, pods and host links from the
// snapshot; an id it no longer lists reads "a removed player" or "a removed Cube". Nothing here prints an id, a
// token, a key or a door code: the log holds none of the last three, and ids are only ever looked up.
// Host pages only.
// Spec: docs/drafts/PAGES.md sections 4.2, 4.7 and 15.
import type { LogEntry, PodView, Snapshot } from '../shared.ts';
import type { CubeId, Names, PlayerId, ResultInput, SeatingEdit } from '../types.ts';
import { HOST_ACT } from './acts.ts';
import type { AttentionItem, NowAct } from './host-now.ts';
import { REMOVED } from './select.ts';

/** How many log lines the activity list shows. */
export const LOG_SHOWN = 30;

/** What an unknown kind reads as. */
export const LOG_FALLBACK = 'Something changed.';

// ---------- small words ----------

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const capital = (text: string): string => (text === '' ? text : text[0].toUpperCase() + text.slice(1));
const parse = (iso: unknown): number => (typeof iso === 'string' ? Date.parse(iso) : Number.NaN);

const player = (names: Names, id: unknown): string => (isText(id) ? names.players.get(id) || REMOVED.player : REMOVED.player);
const cube = (names: Names, id: unknown): string => (isText(id) ? names.cubes.get(id) || REMOVED.cube : REMOVED.cube);
/** 'the Cube Lantern', or 'a removed Cube' for an id that is gone. */
const theCube = (names: Names, id: unknown): string => (isText(id) && names.cubes.has(id as CubeId) ? `the Cube ${cube(names, id)}` : REMOVED.cube);

const podOf = (snapshot: Snapshot, id: unknown): PodView | null => (isText(id) ? (snapshot.pods.find((pod) => pod.id === id) ?? null) : null);
/** 'pod 2' from the pod's number in the room, or 'a pod' for a pod the snapshot no longer lists. Never the id. */
const podWords = (snapshot: Snapshot, id: unknown): string => {
  const pod = podOf(snapshot, id);
  return pod === null ? 'a pod' : `pod ${pod.table}`;
};
/** A pod number of a seat plan, which is a place in the room and not an id. */
const planPod = (table: unknown): string => (isCount(table) && table >= 1 ? `pod ${table}` : 'a pod');

/** The label of a host link, or null for a link the snapshot does not list. */
function linkLabel(snapshot: Snapshot, id: unknown): string | null {
  if (!isText(id)) return null;
  const label = snapshot.host?.links.find((link) => link.id === id)?.label;
  return isText(label) ? label : null;
}

/** The player a hold belongs to, from the holds hosts see. Null for a hold that is no longer listed. */
function holdPlayer(snapshot: Snapshot, holdId: unknown): PlayerId | null {
  if (!isText(holdId)) return null;
  for (const one of snapshot.host?.players ?? []) {
    if (one.holds.some((hold) => hold.id === holdId)) return one.id;
  }
  return null;
}

/** Who wrote the line, as the start of a sentence. */
function who(entry: LogEntry, snapshot: Snapshot, names: Names): string {
  if (entry.actor === 'system') return 'The draft';
  if (entry.actor === 'host') return linkLabel(snapshot, entry.hostId) ?? 'A host';
  return capital(player(names, entry.playerId));
}

/** A result in words: '2 to 1', 'a win', 'a draw'. Empty for a shape this page does not know. */
function resultWords(result: unknown): string {
  if (result === null || typeof result !== 'object') return '';
  const input = result as Partial<ResultInput> & Record<string, unknown>;
  if (input.kind === 'games') {
    if (!isCount(input.won) || !isCount(input.lost)) return '';
    const drawn = isCount(input.drawn) && input.drawn > 0 ? `, ${input.drawn} drawn` : '';
    return `${input.won} to ${input.lost}${drawn}`;
  }
  if (input.kind === 'win') return 'a win';
  if (input.kind === 'loss') return 'a loss';
  if (input.kind === 'draw') return 'a draw';
  if (input.kind === 'intentional-draw') return 'an agreed draw';
  if (input.kind === 'concede') return 'a concession';
  return '';
}

const roundWords = (round: unknown): string => (isCount(round) && round >= 1 ? `round ${round}` : 'a round');

/** 'in round 2 of pod 1', or with only one of the two when the other is unknown. */
function inRound(entry: LogEntry, snapshot: Snapshot): string {
  return `${roundWords(entry.detail.round)} of ${podWords(snapshot, entry.podId ?? entry.detail.podId)}`;
}

function timerWords(entry: LogEntry, snapshot: Snapshot): string {
  const pod = podWords(snapshot, entry.podId ?? entry.detail.podId);
  const round = entry.detail.round;
  const clock = round === 0 ? 'the draft clock' : isCount(round) ? `the round ${round} clock` : 'the clock';
  const op = entry.detail.op;
  if (op === 'start') return `started ${clock} in ${pod}.`;
  if (op === 'pause') return `paused ${clock} in ${pod}.`;
  if (op === 'resume') return `started ${clock} again in ${pod}.`;
  if (op === 'reset') return `reset ${clock} in ${pod}.`;
  if (op === 'extend') {
    const seconds = entry.detail.seconds;
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds === 0) return `changed the time on ${clock} in ${pod}.`;
    const minutes = Math.round(Math.abs(seconds) / 60);
    const amount = minutes >= 1 ? `${minutes} min` : `${Math.abs(Math.round(seconds))} sec`;
    return seconds > 0 ? `added ${amount} to ${clock} in ${pod}.` : `took ${amount} off ${clock} in ${pod}.`;
  }
  return `changed ${clock} in ${pod}.`;
}

const FIELD_WORDS: Readonly<Record<string, string>> = { title: 'the title', roundMinutes: 'the round length', closesAt: 'the close time' };

/** 'a', 'a and b', 'a, b and c'. */
function list(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function settingsWords(fields: unknown): string {
  const named = Array.isArray(fields) ? fields.filter((field): field is string => typeof field === 'string' && Object.hasOwn(FIELD_WORDS, field)).map((field) => FIELD_WORDS[field]) : [];
  return named.length === 0 ? 'changed the settings.' : `changed ${list([...new Set(named)])}.`;
}

function editWords(edit: unknown, names: Names): string {
  if (edit === null || typeof edit !== 'object') return 'changed the seat plan.';
  const one = edit as SeatingEdit;
  switch (one.kind) {
    case 'add-player':
      return `added ${player(names, one.playerId)} to the seat plan.`;
    case 'remove-player':
      return `took ${player(names, one.playerId)} out of the seat plan.`;
    case 'seat':
      return `moved ${player(names, one.playerId)} to ${planPod(one.table)} in the seat plan.`;
    case 'unseat':
      return `left ${player(names, one.playerId)} without a seat in the seat plan.`;
    case 'swap':
      return `swapped ${player(names, one.a)} and ${player(names, one.b)} in the seat plan.`;
    case 'set-cube':
      return `gave ${planPod(one.table)} ${theCube(names, one.cubeId)} in the seat plan.`;
    case 'add-table':
      return `added a pod for ${theCube(names, one.cubeId)} to the seat plan.`;
    case 'remove-table':
      return `took ${planPod(one.table)} out of the seat plan.`;
    case 'swap-tables':
      return isCount(one.a) && isCount(one.b) ? `swapped pods ${one.a} and ${one.b} in the seat plan.` : 'swapped two pods in the seat plan.';
    default:
      return 'changed the seat plan.';
  }
}

/** The result a pod action carried, for `report` and `set-result`. Undefined when the log holds none. */
function loggedResult(entry: LogEntry): unknown {
  const pod = entry.detail.pod as unknown;
  if (pod === null || typeof pod !== 'object') return undefined;
  return (pod as { result?: unknown }).result;
}

/** What a host did, as the rest of a sentence. Null for a kind hosts do not send. */
function hostWords(entry: LogEntry, snapshot: Snapshot, names: Names): string | null {
  const detail = entry.detail;
  const pod = podWords(snapshot, entry.podId ?? detail.podId);
  switch (entry.kind) {
    case 'create':
      return isCount(detail.cubes) && detail.cubes > 0 ? `started the draft with ${count(detail.cubes, 'Cube', 'Cubes')}.` : 'started the draft.';
    case 'rescue':
      return 'took over hosting with a host key.';
    case 'settings':
      return settingsWords(detail.fields);
    case 'door':
      if (detail.op === 'rotate') return 'changed the door code.';
      if (detail.op === 'shut') return 'shut the door.';
      if (detail.op === 'open') return 'opened the door.';
      return 'changed the door.';
    case 'cohost': {
      const label = linkLabel(snapshot, detail.hostId);
      return label === null ? 'made a co-host link.' : `made a co-host link called ${label}.`;
    }
    case 'revoke': {
      const reached = Array.isArray(detail.hostIds) ? detail.hostIds.length : 0;
      if (reached > 1) return `turned off ${reached} host links.`;
      const label = linkLabel(snapshot, detail.hostId);
      return label === null ? 'turned off a host link.' : `turned off a host link, ${label}.`;
    }
    case 'close':
      return 'closed the draft.';
    case 'delete':
      return 'deleted the draft.';
    case 'add-cube':
      return `added ${theCube(names, detail.cubeId)}.`;
    case 'remove-cube':
      return 'removed a Cube.';
    case 'add-player':
      return `added ${player(names, detail.playerId)}.`;
    case 'rename-player':
      return `changed a name. That player is ${player(names, detail.playerId)} now.`;
    case 'remove-players': {
      const gone = Array.isArray(detail.playerIds) ? detail.playerIds.length : 0;
      return gone > 1 ? `removed ${gone} players.` : 'removed a player.';
    }
    case 'remove-hold': {
      const holder = holdPlayer(snapshot, detail.holdId);
      return holder === null ? 'removed a phone from a name.' : `removed a phone from ${player(names, holder)}.`;
    }
    case 'confirm-hold': {
      const holder = holdPlayer(snapshot, detail.holdId);
      return holder === null ? 'confirmed a phone.' : `confirmed a phone for ${player(names, holder)}.`;
    }
    case 'lock-player':
      return detail.locked === false ? `let new phones pick the name ${player(names, detail.playerId)} again.` : `stopped new phones from picking the name ${player(names, detail.playerId)}.`;
    case 'set-ballot':
      return `set the ranking of ${player(names, detail.playerId)}.`;
    case 'set-flight':
      return 'changed how seats are planned.';
    case 'stage':
      return 'made a seat plan.';
    case 'unstage':
      return 'took the seat plan back.';
    case 'edit-seating':
      return editWords(detail.edit, names);
    case 'fire':
      return detail.force === true ? 'sent seats out, though the room had changed since the seat plan.' : 'sent seats out.';
    case 'start-round':
      return `paired ${inRound(entry, snapshot)}${detail.startTimer === true ? ' and started the clock' : ''}.`;
    case 'timer':
      return timerWords(entry, snapshot);
    case 'set-result': {
      const result = loggedResult(entry);
      const whose = isText(detail.playerId) ? ` for ${player(names, detail.playerId)}` : '';
      if (result === null) return `cleared a result${whose} in ${inRound(entry, snapshot)}.`;
      const words = resultWords(result);
      return `set a result${whose} in ${inRound(entry, snapshot)}${words === '' ? '' : `: ${words}`}.`;
    }
    case 'drop':
      return `dropped ${player(names, detail.playerId)} from ${pod}.`;
    case 'reinstate':
      return `brought ${player(names, detail.playerId)} back into ${pod}.`;
    case 'add-late':
      return `seated ${player(names, detail.playerId)} at ${pod}.`;
    case 'remove-from-pod':
      return `took ${player(names, detail.playerId)} out of ${pod}.`;
    case 'move-to-pod':
      return `moved ${player(names, detail.playerId)} from ${pod} to ${podWords(snapshot, detail.toPodId)}.`;
    case 'set-pod-cube':
      if (isText(detail.swapWith)) return `swapped the Cubes of ${pod} and ${podWords(snapshot, detail.swapWith)}.`;
      return `changed the Cube of ${pod} to ${cube(names, detail.cubeId)}.`;
    case 'undo-round':
      return `took back ${inRound(entry, snapshot)}.`;
    case 'repair':
      return `paired the open matches again in ${inRound(entry, snapshot)}.`;
    case 'set-rounds':
      return isCount(detail.rounds) && detail.rounds >= 1 ? `set ${pod} to ${count(detail.rounds, 'round', 'rounds')}.` : `changed the number of rounds in ${pod}.`;
    case 'finish-pod':
      return `finished ${pod}.`;
    case 'reopen-pod':
      return `reopened ${pod}.`;
    case 'reseat':
      return `changed the seat order in ${pod}.`;
    default:
      return null;
  }
}

/** What a player did, as the rest of a sentence. Null for a kind players do not send. */
function playerWords(entry: LogEntry, snapshot: Snapshot): string | null {
  const pod = podWords(snapshot, entry.podId ?? entry.detail.podId);
  switch (entry.kind) {
    case 'join':
      return 'joined.';
    case 'reattach':
      return entry.detail.switch === true ? 'picked this name on a phone that held another name.' : 'picked their name on a phone.';
    case 'release':
      return 'let go of their name on a phone.';
    case 'rename':
      return 'changed their name.';
    case 'leave':
      return 'left the draft.';
    case 'ballot':
      return 'sent a ranking.';
    case 'report': {
      const words = resultWords(loggedResult(entry));
      return `sent a result for ${inRound(entry, snapshot)}${words === '' ? '' : `: ${words}`}.`;
    }
    case 'drop':
      return `dropped out of ${pod}.`;
    default:
      return null;
  }
}

// ---------- the log ----------

/**
 * The key "Looks right" stores for a flagged report (`store.hideFlag`): the log id behind a fixed word. The store
 * keeps only keys of letters, digits and `._:-`, up to 64 long, which a log id always is.
 */
export function flagKey(entry: LogEntry): string {
  return `flag:${entry.id}`;
}

/**
 * One log line as one plain sentence: who, then what. A host is named by the label of their link ("A host" for a
 * link the snapshot does not list), a player by their name now, and clean-up reads "The draft". An unknown kind
 * reads "Something changed." so a newer server never breaks an older page.
 */
export function logText(entry: LogEntry, snapshot: Snapshot, names: Names): string {
  if (entry === null || typeof entry !== 'object' || typeof entry.kind !== 'string') return LOG_FALLBACK;
  const detail = entry.detail !== null && typeof entry.detail === 'object' ? entry.detail : {};
  const safe: LogEntry = { ...entry, detail };
  if (safe.actor === 'system') {
    if (safe.kind === 'close') return 'The draft closed on its own.';
    if (safe.kind === 'freeze') return 'The draft froze. Fixes are over.';
    return LOG_FALLBACK;
  }
  const words = safe.actor === 'host' ? hostWords(safe, snapshot, names) : safe.actor === 'player' ? playerWords(safe, snapshot) : null;
  return words === null ? LOG_FALLBACK : `${who(safe, snapshot, names)} ${words}`;
}

/** The newest 30 log lines, newest first, each with when it landed and whether hosts should check it. Empty without the host part. */
export function logLines(snapshot: Snapshot, names: Names): { id: string; atMs: number; text: string; flagged: boolean }[] {
  const log = snapshot.host?.log ?? [];
  return [...log]
    .sort((a, b) => Number(b.id) - Number(a.id) || parse(b.at) - parse(a.at))
    .slice(0, LOG_SHOWN)
    .map((entry) => ({ id: entry.id, atMs: parse(entry.at), text: logText(entry, snapshot, names), flagged: entry.flag !== null && entry.flag !== undefined }));
}

// ---------- flagged reports ----------

/** Why hosts should look at one report, as the middle of a sentence. */
function flagWords(entry: LogEntry, names: Names): string {
  const name = player(names, entry.playerId);
  if (entry.flag === 'contested') return `${name} sent a result from a phone that needs confirming`;
  if (entry.flag === 'same-browser') return `${name} sent a result from a phone that has also held the other player's name`;
  if (entry.flag === 'unheld') return `${name} sent a result, and the other player has no phone to check it`;
  return `${name} sent a result`;
}

/** '(pod 1, round 2)', with only what is known; empty when neither is. */
function flagWhere(entry: LogEntry, snapshot: Snapshot): string {
  const pod = podOf(snapshot, entry.podId ?? entry.detail.podId);
  const round = entry.detail.round;
  const parts = [pod === null ? null : `pod ${pod.table}`, isCount(round) && round >= 1 ? `round ${round}` : null].filter((part) => part !== null);
  return parts.length === 0 ? '' : ` (${parts.join(', ')})`;
}

/** "Fix result" for the match the report was about, "Go to pod 2" once that pod is finished, or null when the match is gone. */
function flagFix(entry: LogEntry, snapshot: Snapshot): NowAct | null {
  if (snapshot.draft.status === 'frozen') return null;
  const pod = podOf(snapshot, entry.podId ?? entry.detail.podId);
  const number = entry.detail.round;
  if (pod === null || !isCount(number)) return null;
  const round = pod.state.rounds.find((one) => one.number === number);
  if (round === undefined || !isText(entry.playerId)) return null;
  const match = round.matches.find((one) => one.a === entry.playerId || one.b === entry.playerId);
  if (match === undefined) return null;
  // A finished pod takes no result until it is reopened, so the button leads to the pod instead.
  if (pod.state.finished) return { act: HOST_ACT.goPod, label: `Go to pod ${pod.table}`, args: { pod: pod.id } };
  return { act: HOST_ACT.result, label: 'Fix result', args: { pod: pod.id, round: String(number), player: match.a } };
}

/**
 * One attention item for each flagged report whose `flagKey` is not in `hidden`, newest first: one sentence, then
 * "Fix result" (left out when the pod, round or match is gone, and on a frozen draft) and "Looks right", which
 * hides the item on this device. None of them takes the Now card. Empty without the host part and once frozen.
 */
export function flagItems(snapshot: Snapshot, names: Names, hidden: readonly string[]): AttentionItem[] {
  const host = snapshot.host;
  if (host === null || host === undefined || snapshot.draft.status === 'frozen') return [];
  const gone = new Set(hidden);
  const seen = new Set<string>();
  const items: AttentionItem[] = [];
  for (const entry of [...host.flags].sort((a, b) => Number(b.id) - Number(a.id))) {
    if (entry.flag === null || entry.flag === undefined) continue;
    const key = flagKey(entry);
    if (gone.has(key) || seen.has(key)) continue;
    seen.add(key);
    const fix = flagFix(entry, snapshot);
    const ok: NowAct = { act: HOST_ACT.flagOk, label: 'Looks right', args: { id: key } };
    items.push({
      key,
      kind: 'flag',
      text: `Check this report: ${flagWords(entry, names)}${flagWhere(entry, snapshot)}.`,
      acts: fix === null ? [ok] : [fix, ok],
      needsTap: false,
    });
  }
  return items;
}

// ---------- trouble ----------

/** "Something went wrong 3 times in the last hour. Tell the owner." No buttons. Null with no trouble and without the host part. */
export function troubleItem(snapshot: Snapshot): AttentionItem | null {
  const trouble = snapshot.host?.trouble;
  if (typeof trouble !== 'number' || !Number.isFinite(trouble) || trouble < 1) return null;
  const times = Math.floor(trouble);
  return {
    key: 'trouble',
    kind: 'trouble',
    text: `Something went wrong ${times === 1 ? 'once' : `${times} times`} in the last hour. Tell the owner.`,
    acts: [],
    needsTap: false,
  };
}
