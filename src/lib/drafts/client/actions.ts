// Step 0 stub (lane B). Pure body builders: one per action a page can send, the seal that adds the action id (and
// `seen` for hosts) at the tap, and the policy row for each action. A sealed body never changes.
// Spec: docs/drafts/PAGES.md sections 6.4 and 15.
//
// Still to come from lane B, one small builder per M1 host action, each returning a HostBody: doorBody,
// addPlayerBody, setBallotBody, removePlayersBody, confirmHoldBody, removeHoldBody, lockPlayerBody, addCubeBody,
// removeCubeBody, setFlightBody (podCount only in M1), fireBody, unstageBody, setRoundsBody, startRoundBody,
// timerBody, setResultBody, dropBody, reinstateBody, undoRoundBody, addLateBody, finishPodBody, reopenPodBody,
// closeBody. And the player ones, each returning a PlayerBody: releaseBody, playerDropBody. Section 15 names them
// and leaves their arguments to lane B.
import type { CreateBody, HostAction, PlayerAction } from '../shared.ts';
import type { CubeId, PlayerId } from '../types.ts';
import type { TIMING } from './app.ts';
import type { NewModel } from './model.ts';
import type { Door, StoredWrite } from './store.ts';

export type PlayerBody = PlayerAction extends infer A ? (A extends unknown ? Omit<A, 'actionId'> : never) : never;
export type HostBody = HostAction extends infer A ? (A extends unknown ? Omit<A, 'actionId' | 'seen'> : never) : never;
export type Ids = { actionId(): string; token(): string };
export type Policy = {
  tier: 'lasting' | 'tab' | 'memory';
  tryFor: keyof typeof TIMING.tryForMs | 'never';
  replaces: boolean;
  podFix: boolean;
  adds: boolean;
  askAfterReload: boolean;
};

/** One row per action. Empty until lane B fills it; `actions.test.ts` asserts a row for every action. */
export const POLICY: {
  readonly player: Readonly<Record<PlayerAction['action'], Policy>>;
  readonly host: Readonly<Record<HostAction['action'], Policy>>;
} = {
  player: {} as Record<PlayerAction['action'], Policy>,
  host: {} as Record<HostAction['action'], Policy>,
};

export function sealPlayer(body: PlayerBody, ids: Ids): PlayerAction {
  throw new Error('not built yet');
}

export function sealHost(body: HostBody, seen: number, ids: Ids): HostAction {
  throw new Error('not built yet');
}

/** Draws the deviceToken. */
export function joinBody(door: Door, handle: string, ids: Ids): PlayerBody {
  throw new Error('not built yet');
}

export function reattachBody(door: Door, playerId: PlayerId, ids: Ids, opts?: { switch?: boolean }): PlayerBody {
  throw new Error('not built yet');
}

/** Null when there is nothing to send. */
export function ballotBody(flightId: string, ranking: readonly CubeId[], avoid: readonly CubeId[], stored: boolean): PlayerBody | null {
  throw new Error('not built yet');
}

/** Through `SCORE_KEYS` in acts.ts and `readResult`. */
export function reportBody(podId: string, round: number, key: string, extra?: { won: number; lost: number; drawn: number }): PlayerBody | null {
  throw new Error('not built yet');
}

/** Draws the ids once. */
export function createBody(model: NewModel, hostKey: string, turnstileToken: string | null, ids: Ids): CreateBody {
  throw new Error('not built yet');
}

/** A resend: the same ids, fresh secrets. */
export function withCreateSecrets(stored: StoredWrite, hostKey: string, turnstileToken: string | null): CreateBody {
  throw new Error('not built yet');
}
