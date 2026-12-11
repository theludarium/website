// Properties of src/lib/drafts/pod.ts (ENGINE.md section 23, pods 1 to 11) on 400 seeded random pods of 2
// to 12 players and 3 to 5 rounds, with drops, late arrivals, repairs (automatic and by the host), reopened
// matches, reinstates, undos, disputes, host fixes and clears, second taps and refused actions mixed in.
// After every action: a refusal holds only its code, inputs are frozen so any change to them throws, and
// properties 2 to 7 hold for the new state. Every automatic pairing and repair on a pool of 10 or fewer is
// checked against brute force over every pairing (properties 8 and 11), every repair on a complete round
// must be refused (9), and each pod is played twice and replayed from createPod (10). Seeds 9000 to 9399.
// Spec: docs/drafts/ENGINE.md section 23 (pods 1 to 11).
// Run: node --test tests/drafts/properties-pod.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPodAction, createPod, pairingInput } from '../../src/lib/drafts/pod.ts';
import { seeded } from '../../src/lib/drafts/random.ts';
import { podStandings } from '../../src/lib/drafts/standings.ts';
import type {
  Actor,
  CreatePodInput,
  Match,
  MatchResult,
  PairingInput,
  PodAction,
  PodErrorCode,
  PodOutcome,
  PodState,
  ResultInput,
  Round,
  SeededRandom,
} from '../../src/lib/drafts/types.ts';

const FIRST_SEED = 9000;
const PODS = 400;
const HANDLES = ['Ash', 'Bay', 'Cove', 'Dell', 'Elm', 'Fen', 'Glen', 'Heath', 'Ivy', 'Jay', 'Kale', 'Lark'];
const HOST: Actor = { role: 'host' };
const as = (id: string): Actor => ({ role: 'player', id });

// ---------- helpers ----------

/** Freezes a value and everything inside it, so any change to it throws. */
function frozen<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const inner of Object.values(value as object)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

function fail(message: string): never {
  return assert.fail(message);
}

/** True for the refusal side of an outcome. */
const isRefusal = (out: PodOutcome): out is { error: PodErrorCode } => 'error' in out;

function created(input: CreatePodInput, seed: number): PodState {
  const out = createPod(input);
  return 'error' in out ? fail(`seed ${seed}: createPod refused ${JSON.stringify(input)}: ${out.error}`) : out;
}

/** The accepted actions of a pod applied again to a fresh createPod. */
function replay(first: CreatePodInput, log: readonly PodAction[], seed: number): PodState {
  let s = created(first, seed);
  for (const action of log) {
    const out = applyPodAction(s, action);
    s = isRefusal(out) ? fail(`seed ${seed}: replay refused ${action.type}: ${out.error}`) : out.state;
  }
  return s;
}

/** Compares "n/d" fractions exactly. */
function compareExact(x: string, y: string): number {
  const [xn, xd] = x.split('/').map(BigInt);
  const [yn, yd] = y.split('/').map(BigInt);
  const left = xn * yd;
  const right = yn * xd;
  return left < right ? -1 : left > right ? 1 : 0;
}

const isByeResult = (result: MatchResult | null): boolean =>
  result !== null &&
  result.winner === 'a' &&
  result.games !== null &&
  result.games.a === 2 &&
  result.games.b === 0 &&
  result.games.drawn === 0 &&
  !('how' in result);

// ---------- properties 2 to 7 ----------

/** Properties 2 to 7 on one state, plus the table order of section 16 step 8. */
function checkState(s: PodState, at: string): void {
  const byId = new Map(s.players.map((p) => [p.id, p]));
  s.rounds.forEach((round, k) => {
    if (round.number !== k + 1) fail(`${at}: round ${k + 1} is numbered ${round.number}`);
    const seen = new Set<string>();
    let byes = 0;
    let lastTable = 0;
    round.matches.forEach((m, x) => {
      for (const id of [m.a, m.b]) {
        if (id === null) continue;
        if (!byId.has(id)) fail(`${at}: ${id} plays in round ${round.number} but is not in the pod`);
        // Property 2.
        if (seen.has(id)) fail(`${at}: ${id} has two matches in round ${round.number}`);
        seen.add(id);
      }
      if (m.b === null) {
        byes += 1;
        // Property 3: the bye holds its 2-0 win, and it sits last with no table.
        if (!isByeResult(m.result) || m.table !== null || x !== round.matches.length - 1) fail(`${at}: the bye of round ${round.number} is ${JSON.stringify(m)}`);
        return;
      }
      if (m.table === null || !Number.isSafeInteger(m.table) || m.table <= lastTable) fail(`${at}: round ${round.number} tables out of order`);
      lastTable = m.table ?? 0;
      // Property 5.
      if (m.result === null && (byId.get(m.a)?.droppedAfter !== null || byId.get(m.b)?.droppedAfter !== null)) {
        fail(`${at}: a dropped player waits in the open match ${m.a} v ${m.b} of round ${round.number}`);
      }
    });
    // Property 3.
    if (byes > 1 || (byes === 1 && seen.size % 2 === 0)) fail(`${at}: round ${round.number} has ${byes} byes for ${seen.size} players`);
    // Property 4.
    if (k < s.rounds.length - 1 && round.matches.some((m) => m.result === null)) fail(`${at}: round ${round.number} is not complete`);
    // Property 6.
    for (const p of s.players) {
      const ways = Number(seen.has(p.id)) + Number(p.missed.includes(round.number)) + Number(p.droppedAfter !== null && p.droppedAfter < round.number);
      if (ways !== 1) fail(`${at}: ${p.id} is in round ${round.number} in ${ways} ways`);
    }
  });
  // Property 7.
  const { rows } = podStandings(s);
  if (rows.length > 0 && rows[0].place !== 1) fail(`${at}: the first place is ${rows[0].place}`);
  for (let i = 1; i < rows.length; i += 1) {
    const x = rows[i - 1];
    const y = rows[i];
    const order = y.points - x.points || compareExact(y.exact.omw, x.exact.omw) || compareExact(y.exact.gwp, x.exact.gwp) || compareExact(y.exact.ogw, x.exact.ogw);
    if (order > 0) fail(`${at}: standings out of order at row ${i + 1}`);
    if ((order === 0) !== (x.place === y.place)) fail(`${at}: row ${i + 1} shares a place when it should not, or the other way`);
    if (x.place !== y.place && y.place !== i + 1) fail(`${at}: row ${i + 1} has place ${y.place}`);
  }
}

// ---------- brute force over every pairing (properties 8 and 11) ----------

/**
 * The rule order of ENGINE.md section 14 as numbers compared left to right: a late player's new bye, the
 * byes the bye holder had, earlier meetings, the bye holder's rank counted from the bottom, and the sum of
 * squared point gaps.
 */
type Vec = number[];

function lexLess(x: Vec, y: Vec): boolean {
  for (let k = 0; k < x.length; k += 1) if (x[k] !== y[k]) return x[k] < y[k];
  return false;
}

function vectorOf(input: PairingInput, pairs: readonly [number, number][], bye: number | null): Vec {
  const n = input.ids.length;
  let met = 0;
  let gap = 0;
  for (const [i, j] of pairs) {
    met += input.met[i * n + j];
    gap += (input.points[i] - input.points[j]) ** 2;
  }
  if (bye === null) return [0, 0, met, 0, gap];
  return [input.noBye[bye] ? 1 : 0, input.byes[bye], met, n - 1 - bye, gap];
}

type Best = { best: Vec | null; noRematch: Vec | null; noSecondBye: Vec | null };

/** Every pairing of up to 10 players: the best vector, and the best with no rematch and with no second bye. */
function brute(input: PairingInput): Best {
  const found: Best = { best: null, noRematch: null, noSecondBye: null };
  const pairs: [number, number][] = [];
  // Each call pairs the first open player, so calls nest at most 5 deep for 10 players.
  const walk = (open: number[], bye: number | null): void => {
    if (open.length === 0) {
      const v = vectorOf(input, pairs, bye);
      if (found.best === null || lexLess(v, found.best)) found.best = v;
      if (v[2] === 0 && (found.noRematch === null || lexLess(v, found.noRematch))) found.noRematch = v;
      if (v[1] === 0 && (found.noSecondBye === null || lexLess(v, found.noSecondBye))) found.noSecondBye = v;
      return;
    }
    const [i, ...rest] = open;
    for (let k = 0; k < rest.length; k += 1) {
      pairs.push([i, rest[k]]);
      walk(rest.filter((_, x) => x !== k), bye);
      pairs.pop();
    }
  };
  const all = input.ids.map((_, i) => i);
  if (all.length % 2 === 0) walk(all, null);
  else for (const b of all) walk(all.filter((i) => i !== b), b);
  return found;
}

/** The pairing a round holds for the players of input, as indexes into input.ids. */
function madeFor(input: PairingInput, round: Round, at: string): { pairs: [number, number][]; bye: number | null } {
  const index = new Map(input.ids.map((id, i) => [id, i]));
  const pairs: [number, number][] = [];
  let bye: number | null = null;
  for (const m of round.matches) {
    const i = index.get(m.a);
    if (i === undefined) continue;
    if (m.b === null) {
      bye = i;
      continue;
    }
    const j = index.get(m.b);
    if (j === undefined) fail(`${at}: ${m.a} of the pool plays ${m.b}, who is not in it`);
    pairs.push([i, j]);
  }
  if (2 * pairs.length + Number(bye !== null) !== input.ids.length) fail(`${at}: the round does not pair every player of the pool once`);
  return { pairs, bye };
}

/**
 * The players a repair pairs, by ENGINE.md section 16 steps 1, 2, 3 and 5, and those of them who may not
 * take the bye (step 6). Used only for repairs the engine accepts.
 */
function poolOf(s: PodState, reopen: readonly string[], pullIn: readonly string[]): { pool: string[]; noBye: Set<string> } {
  const round = s.rounds[s.rounds.length - 1];
  const r = round.number;
  const droppedAfter = new Map(s.players.map((p) => [p.id, p.droppedAfter]));
  const pool: string[] = [];
  const gone = new Set<Match>();
  for (const m of round.matches) {
    if (m.b === null || m.result === null || m.result.how !== 'dropped') continue;
    const [winner, loser] = m.result.winner === 'a' ? [m.a, m.b] : [m.b, m.a];
    if (droppedAfter.get(loser) !== r || droppedAfter.get(winner) !== null) continue;
    gone.add(m);
    pool.push(winner);
  }
  for (const id of reopen) {
    const m = round.matches.find((x) => x.a === id || x.b === id);
    if (m === undefined || m.b === null || gone.has(m)) continue;
    gone.add(m);
    for (const x of [m.a, m.b]) if (droppedAfter.get(x) === null) pool.push(x);
  }
  pool.push(...pullIn);
  const holder = round.matches.find((m) => m.b === null)?.a;
  if (holder !== undefined && droppedAfter.get(holder) === null) pool.push(holder);
  return { pool, noBye: new Set(holder === undefined ? pullIn : []) };
}

/** Host pairs for a pool: a seeded shuffle paired in twos, the last player on the bye when the count is odd. */
function hostPairs(rng: SeededRandom, pool: readonly string[]): [string, string | null][] {
  const order = [...pool];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = rng.int(0, i);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const pairs: [string, string | null][] = [];
  for (let i = 0; i + 1 < order.length; i += 2) pairs.push([order[i], order[i + 1]]);
  if (order.length % 2 === 1) pairs.push([order[order.length - 1], null]);
  return pairs;
}

// ---------- random pods ----------

/**
 * A report as a player might send it: scores, bare results, draws of each kind, concessions, a double
 * loss, a 1-0 cut short by time (valid by section 15), and now and then a 0-0, 2-2 or 3-0 (bad-score).
 */
function randomResult(rng: SeededRandom): ResultInput {
  const x = rng.next();
  if (x < 0.55) return rng.pick<ResultInput>([{ kind: 'games', won: 2, lost: 0 }, { kind: 'games', won: 2, lost: 1 }, { kind: 'games', won: 1, lost: 2 }, { kind: 'games', won: 0, lost: 2 }]);
  if (x < 0.72) return rng.pick<ResultInput>([{ kind: 'win' }, { kind: 'loss' }]);
  if (x < 0.82) return rng.pick<ResultInput>([{ kind: 'games', won: 1, lost: 1 }, { kind: 'games', won: 1, lost: 1, drawn: 1 }, { kind: 'draw' }, { kind: 'games', won: 0, lost: 0 }]);
  if (x < 0.86) return { kind: 'games', won: 1, lost: 0, drawn: 1 };
  if (x < 0.9) return { kind: 'intentional-draw' };
  if (x < 0.92) return { kind: 'concede' };
  if (x < 0.94) return { kind: 'concede', won: 1 };
  if (x < 0.96) return { kind: 'double-loss' };
  return rng.pick<ResultInput>([{ kind: 'games', won: 1, lost: 0 }, { kind: 'games', won: 2, lost: 2 }, { kind: 'games', won: 3, lost: 0 }]);
}

const SURE: ResultInput[] = [{ kind: 'games', won: 2, lost: 1 }, { kind: 'games', won: 0, lost: 2 }, { kind: 'win' }, { kind: 'draw' }];

type Stats = {
  actions: number;
  refusals: Map<string, number>;
  notices: Map<string, number>;
  swissChecked: number;
  repairsChecked: number;
  hostRepairs: number;
  rematches: number;
  forcedRematches: number;
  secondByes: number;
  clears: number;
  reopenedPods: number;
};

const newStats = (): Stats => ({
  actions: 0,
  refusals: new Map(),
  notices: new Map(),
  swissChecked: 0,
  repairsChecked: 0,
  hostRepairs: 0,
  rematches: 0,
  forcedRematches: 0,
  secondByes: 0,
  clears: 0,
  reopenedPods: 0,
});

const bump = (map: Map<string, number>, key: string): void => {
  map.set(key, (map.get(key) ?? 0) + 1);
};

type Played = { first: CreatePodInput; state: PodState; log: PodAction[] };

/** One random pod from its seed, every action checked when `checking` is set. */
function playPod(seed: number, checking: boolean, stats: Stats): Played {
  const rng = seeded(seed);
  const n = rng.pick([2, 3, 4, 5, 6, 6, 7, 7, 8, 8, 8, 9, 9, 10, 10, 11, 12]);
  const planned = n <= 5 ? rng.pick([3, 3, 4, 5]) : rng.pick([3, 3, 3, 4]);
  const names = HANDLES.slice(0, n);
  const first: CreatePodInput = { seed: (seed * 7919 + 1) >>> 0, plannedRounds: planned, players: names.map((id, i) => ({ id, seat: i + 1 })) };
  let s = created(first, seed);
  const log: PodAction[] = [];
  let lateCount = 0;

  /** Applies one action; property 1, then properties 2 to 7 on the new state. The refusal code, or null. */
  const act = (action: PodAction): PodErrorCode | null => {
    stats.actions += 1;
    const at = `seed ${seed}, action ${stats.actions} (${action.type})`;
    let out: PodOutcome;
    try {
      out = applyPodAction(frozen(s), frozen(action));
    } catch (error) {
      // A change to a frozen input throws here too.
      return fail(`${at}: threw ${String(error)}`);
    }
    if (isRefusal(out)) {
      if (Object.keys(out).length !== 1) fail(`${at}: the refusal holds more than its code: ${JSON.stringify(out)}`);
      bump(stats.refusals, out.error);
      return out.error;
    }
    for (const notice of out.notices) bump(stats.notices, notice.kind);
    log.push(action);
    s = out.state;
    if (checking) checkState(s, at);
    return null;
  };
  const expect = (action: PodAction, code: PodErrorCode): void => {
    const got = act(action);
    if (got !== code) fail(`seed ${seed}: ${action.type} gave ${got} where ${code} was due`);
  };

  const latest = (): Round => s.rounds[s.rounds.length - 1];
  const active = (): string[] => s.players.filter((p) => p.droppedAfter === null).map((p) => p.id);
  const openMatches = (): Match[] => latest().matches.filter((m) => m.b !== null && m.result === null);
  const addLate = (): string => {
    lateCount += 1;
    const id = `Late ${lateCount}`;
    act({ type: 'add-late', actor: HOST, player: id });
    return id;
  };
  const reinstateSomeone = (): void => {
    const dropped = s.players.filter((p) => p.droppedAfter !== null);
    if (dropped.length > 0) act({ type: 'reinstate', actor: HOST, player: rng.pick(dropped).id });
  };
  /** The host reports every match of the latest round that has no result. */
  const complete = (): void => {
    if (s.rounds.length === 0) return;
    for (const m of openMatches()) act({ type: 'report', actor: HOST, round: latest().number, player: m.a, result: rng.pick(SURE) });
  };

  /** Brute force over every pairing of a pool of 10 or fewer (properties 8 and 11). */
  const judge = (input: PairingInput, round: Round, at: string): void => {
    if (!checking || input.ids.length > 10) return;
    const made = madeFor(input, round, at);
    const got = vectorOf(input, made.pairs, made.bye);
    const all = brute(input);
    if (all.best === null || lexLess(all.best, got)) fail(`${at}: pairing ${got} where ${all.best} exists`);
    if (got[0] > 0) fail(`${at}: a late player took a new bye`);
    if (got[2] > 0) {
      stats.rematches += 1;
      // Every pairing with no rematch breaks an earlier rule.
      if (all.noRematch !== null) {
        stats.forcedRematches += 1;
        if (!lexLess(got.slice(0, 2), all.noRematch.slice(0, 2))) fail(`${at}: a rematch where a pairing without one breaks no earlier rule`);
      }
    }
    if (got[1] > 0) {
      stats.secondByes += 1;
      if (all.noSecondBye !== null && !(all.noSecondBye[0] > got[0])) fail(`${at}: a second bye where a pairing without one breaks no earlier rule`);
    }
  };

  const tryRepair = (more: { reopen?: string[]; pullIn?: string[] }): void => {
    const round = latest();
    const r = round.number;
    const at = `seed ${seed}, repair of round ${r}`;
    const wasComplete = round.matches.every((m) => m.result !== null);
    const hadBye = round.matches.some((m) => m.b === null);
    const { pool, noBye } = poolOf(s, more.reopen ?? [], more.pullIn ?? []);
    let pairs: [string, string | null][] | undefined;
    if (pool.length > 0 && rng.next() < 0.25) {
      pairs = hostPairs(rng, pool);
      // Now and then a list that misses a player.
      if (rng.next() < 0.1) pairs.pop();
    }
    const code = act({ type: 'repair', actor: HOST, round: r, ...more, ...(pairs ? { pairs } : {}) });
    // Property 9.
    if (wasComplete && code !== 'round-complete') fail(`${at}: a repair of a complete round gave ${code}`);
    const hostBye = pairs?.find(([, b]) => b === null)?.[0];
    // Property 11, host pairs included: a bye for a late player is never accepted.
    if (hostBye !== undefined && noBye.has(hostBye) && code === null) fail(`${at}: host pairs gave ${hostBye}, pulled in late, the bye`);
    if (code !== null) return;
    const after = latest();
    // Property 11: a player pulled into a round that had no bye never takes the new one.
    const holder = after.matches.find((m) => m.b === null)?.a;
    if (!hadBye && holder !== undefined && (more.pullIn ?? []).includes(holder)) fail(`${at}: ${holder} was pulled in and took a new bye`);
    if (pairs) {
      stats.hostRepairs += 1;
      for (const [x, y] of pairs) {
        const kept = after.matches.some((m) => (m.a === x && m.b === y) || (m.a === y && m.b === x));
        if (!kept) fail(`${at}: the host paired ${x} with ${y}, and the round has ${JSON.stringify(after.matches.map((m) => [m.a, m.b]))}`);
      }
      const notes = after.notes.filter((note) => note.kind === 'bye');
      if (JSON.stringify(notes) !== JSON.stringify(hostBye === undefined ? [] : [{ kind: 'bye', player: hostBye, why: 'host' }])) fail(`${at}: bye notes ${JSON.stringify(notes)}`);
      return;
    }
    if (checking) stats.repairsChecked += Number(pool.length <= 10);
    judge(pairingInput(s, r - 1, pool, noBye), after, at);
  };

  if (rng.next() < 0.15) act({ type: 'drop', actor: HOST, player: rng.pick(names) });
  if (rng.next() < 0.05) addLate();
  let undos = 0;
  for (let guard = 0; guard < 20 && s.rounds.length < planned; guard += 1) {
    const r = s.rounds.length + 1;
    const pool = active();
    if (pool.length < 2) break;
    const input = r >= 2 ? pairingInput(s, r - 1, pool) : null;
    if (act({ type: 'start-round', actor: HOST, round: r }) !== null) fail(`seed ${seed}: round ${r} did not start`);
    // A second tap.
    if (rng.next() < 0.05) expect({ type: 'start-round', actor: HOST, round: r }, 'wrong-round');
    if (input !== null) {
      if (checking && input.ids.length <= 10) stats.swissChecked += 1;
      judge(input, latest(), `seed ${seed}, round ${r}`);
    }

    // Trouble during the round.
    let late: string | null = null;
    if (rng.next() < 0.1) {
      const playing = openMatches().flatMap((m) => [m.a, m.b ?? m.a]);
      if (playing.length > 0) act({ type: 'drop', actor: HOST, player: rng.pick(playing) });
    }
    if (rng.next() < 0.04) {
      const playing = openMatches().flatMap((m) => [m.a, m.b ?? m.a]);
      if (playing.length > 0) {
        const id = rng.pick(playing);
        act({ type: 'drop', actor: as(id), player: id, won: rng.pick([0, 1] as const) });
      }
    }
    if (rng.next() < 0.08) late = addLate();
    if (rng.next() < 0.05) reinstateSomeone();
    const orphan = latest().matches.some((m) => m.result?.how === 'dropped');
    if ((orphan || late !== null) && rng.next() < 0.7) {
      tryRepair({ pullIn: late !== null && rng.next() < 0.6 ? [late] : [] });
    } else if (rng.next() < 0.06) {
      const open = openMatches();
      if (open.length >= 2) tryRepair({ reopen: [open[0].a, open[1].b ?? open[1].a] });
    }
    if (rng.next() < 0.05) {
      const byeMatch = latest().matches.find((m) => m.b === null);
      if (byeMatch) {
        act({ type: 'drop', actor: HOST, player: byeMatch.a });
        late = late ?? addLate();
        tryRepair({ pullIn: [late] });
      }
    }

    // Results, with the odd second report, dispute, host fix and clear.
    for (const m of [...latest().matches]) {
      if (m.b === null || m.result !== null) continue;
      const reporter = rng.next() < 0.5 ? m.a : m.b;
      const other = reporter === m.a ? m.b : m.a;
      act({ type: 'report', actor: rng.next() < 0.8 ? as(reporter) : HOST, round: r, player: reporter, result: randomResult(rng) });
      if (rng.next() < 0.08) {
        act({ type: 'report', actor: as(other), round: r, player: other, result: randomResult(rng) });
        if (rng.next() < 0.5) act({ type: 'set-result', actor: HOST, round: r, player: other, result: randomResult(rng) });
      }
      if (rng.next() < 0.03 && act({ type: 'set-result', actor: HOST, round: r, player: reporter, result: null }) === null) stats.clears += 1;
    }
    if (r >= 2 && rng.next() < 0.05) {
      const past = s.rounds[rng.int(0, r - 2)];
      const m = past.matches.find((x) => x.b !== null);
      if (m) {
        act({ type: 'set-result', actor: HOST, round: past.number, player: m.a, result: randomResult(rng) });
        if (rng.next() < 0.3) expect({ type: 'set-result', actor: HOST, round: past.number, player: m.a, result: null }, 'past-round-clear');
      }
    }
    if (rng.next() < 0.08) {
      // The host clears a reported match. While a player in it has dropped that is refused (property 5).
      const reported = latest().matches.filter((m) => m.b !== null && m.result !== null);
      if (reported.length > 0) {
        const m = rng.pick(reported);
        const dropped = [m.a, m.b].some((id) => s.players.find((p) => p.id === id)?.droppedAfter !== null);
        const code = act({ type: 'set-result', actor: HOST, round: r, player: m.a, result: null });
        if (code !== (dropped ? 'dropped' : null)) fail(`seed ${seed}: clearing ${m.a} v ${m.b} gave ${code}`);
        stats.clears += Number(code === null);
      }
    }
    if (rng.next() < 0.05) tryRepair({ pullIn: [addLate()] });
    complete();
    // Property 9 on purpose.
    if (rng.next() < 0.03) tryRepair({});
    if (undos < 2 && rng.next() < 0.06) {
      undos += 1;
      act({ type: 'undo-round', actor: HOST, round: r });
      // A second tap: with round 1 gone there is nothing left to undo, which is checked first.
      expect({ type: 'undo-round', actor: HOST, round: r }, r === 1 ? 'nothing-to-undo' : 'wrong-round');
      continue;
    }

    // Between rounds. The first line is refused on purpose: a player dropping someone else.
    const now = active();
    if (now.length > 2 && rng.next() < 0.03) expect({ type: 'drop', actor: as(now[0]), player: now[1] }, 'host-only');
    if (now.length > 2 && rng.next() < 0.07) {
      const id = rng.pick(now);
      act({ type: 'drop', actor: as(id), player: id });
    }
    if (rng.next() < 0.05) reinstateSomeone();
    if (rng.next() < 0.04) addLate();
    // A reinstate can reopen a match given up in this round.
    complete();
  }
  complete();
  if (act({ type: 'finish', actor: HOST }) === 'open-dispute') {
    for (const round of s.rounds) {
      for (const m of round.matches) if (m.dispute !== null) act({ type: 'set-result', actor: HOST, round: round.number, player: m.a, result: rng.pick(SURE) });
    }
    if (act({ type: 'finish', actor: HOST }) !== null) fail(`seed ${seed}: finish refused after the disputes were settled`);
  }
  if (s.finished && s.rounds.length > 0 && rng.next() < 0.1) {
    stats.reopenedPods += 1;
    act({ type: 'reopen', actor: HOST });
    const round = s.rounds[rng.int(0, s.rounds.length - 1)];
    const m = round.matches.find((x) => x.b !== null);
    if (m) act({ type: 'set-result', actor: HOST, round: round.number, player: m.a, result: rng.pick(SURE) });
    expect({ type: 'finish', actor: as(s.players[0].id) }, 'host-only');
    act({ type: 'finish', actor: HOST });
  }
  return { first, state: s, log };
}

// ---------- the run ----------

test('pods: 400 seeded random pods keep properties 1 to 11 after every action, and replay the same', (t) => {
  const stats = newStats();
  const t0 = performance.now();
  for (let seed = FIRST_SEED; seed < FIRST_SEED + PODS; seed += 1) {
    const one = playPod(seed, true, stats);
    // Property 10: the same seed plays the same pod, and its accepted actions replay to the same state.
    const two = playPod(seed, false, newStats());
    assert.deepEqual(two.state, one.state, `seed ${seed}: a second run`);
    assert.deepEqual(replay(one.first, one.log, seed), one.state, `seed ${seed}: replay from createPod`);
  }
  const ms = Math.round(performance.now() - t0);
  const refusals = Object.fromEntries([...stats.refusals].sort());
  const notices = Object.fromEntries([...stats.notices].sort());
  t.diagnostic(`${PODS} pods, ${stats.actions} actions in ${ms} ms`);
  t.diagnostic(`checked against brute force: ${stats.swissChecked} pairings, ${stats.repairsChecked} repairs; ${stats.hostRepairs} host repairs`);
  t.diagnostic(`${stats.rematches} rematches (${stats.forcedRematches} where a pairing without one broke an earlier rule), ${stats.secondByes} second byes`);
  t.diagnostic(`refusals ${JSON.stringify(refusals)}`);
  t.diagnostic(`notices ${JSON.stringify(notices)}; clears ${stats.clears}; pods reopened ${stats.reopenedPods}`);
  // The run reaches every path the properties are about.
  const reached = {
    swissChecked: stats.swissChecked,
    repairsChecked: stats.repairsChecked,
    hostRepairs: stats.hostRepairs,
    rematches: stats.rematches,
    forcedRematches: stats.forcedRematches,
    secondByes: stats.secondByes,
    clears: stats.clears,
    reopenedPods: stats.reopenedPods,
  };
  for (const [what, count] of Object.entries(reached)) assert.ok(count > 0, `seeds ${FIRST_SEED} to ${FIRST_SEED + PODS - 1}: no ${what}`);
  for (const code of ['bad-pairs', 'dropped', 'late-bye', 'open-dispute', 'past-round-clear', 'round-complete', 'wrong-round']) {
    assert.ok((stats.refusals.get(code) ?? 0) > 0, `seeds ${FIRST_SEED} to ${FIRST_SEED + PODS - 1}: no ${code} refusal`);
  }
  for (const kind of ['conceded', 'dispute', 'late', 'reopened', 'same-report', 'stale']) {
    assert.ok((stats.notices.get(kind) ?? 0) > 0, `seeds ${FIRST_SEED} to ${FIRST_SEED + PODS - 1}: no ${kind} notice`);
  }
});
