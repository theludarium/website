// The body builders of the Cube drafts pages, checked against the server's own readers: every body a page can
// build is accepted as it is, tokens and ids pass the server's checks, a sealed body never changes, and the policy
// table has a row for every action. Spec: docs/drafts/PAGES.md sections 6.4 and 15.
// Run: node --test tests/drafts/client/actions.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as actions from '../../../src/lib/drafts/client/actions.ts';
import type { HostBody, Ids, PlayerBody } from '../../../src/lib/drafts/client/actions.ts';
import { SCORE_KEYS } from '../../../src/lib/drafts/client/acts.ts';
import { TIMING } from '../../../src/lib/drafts/client/app.ts';
import type { NewModel } from '../../../src/lib/drafts/client/model.ts';
import { isActionId, isToken, newActionId, newToken } from '../../../src/lib/drafts/codes.ts';
import type { HostAction, PlayerAction } from '../../../src/lib/drafts/shared.ts';
import { readCreate, readHostAction, readPlayerAction, readRescue } from '../../../src/lib/drafts/validate.ts';

const { POLICY, sealHost, sealPlayer } = actions;

/** A fair id source, with a count of what was drawn. */
function ids(): Ids & { drawn: { actionIds: string[]; tokens: string[] } } {
  const random = (bytes: Uint8Array): Uint8Array => {
    bytes.set(crypto.getRandomValues(new Uint8Array(bytes.length)));
    return bytes;
  };
  const drawn = { actionIds: [] as string[], tokens: [] as string[] };
  return {
    drawn,
    actionId() {
      const id = newActionId(random);
      drawn.actionIds.push(id);
      return id;
    },
    token() {
      const token = newToken(random);
      drawn.tokens.push(token);
      return token;
    },
  };
}

const DOOR_KEY = 'Ab3dEf6hIj9lMn2pQr5tUv';
const DOOR_CODE = '2B3C4';
const NO_COOKIE = { cookie: false };

const isBad = (value: unknown): boolean => typeof value === 'object' && value !== null && 'error' in value && !('action' in value) && !('actionId' in value);

/** The server's reader takes the body, and what it read back is the body itself, field for field. */
function playerReads(body: PlayerBody | null, note: string): PlayerAction {
  assert.ok(body !== null, `${note}: a body was built`);
  const sealed = sealPlayer(body, ids());
  const read = readPlayerAction(JSON.parse(JSON.stringify(sealed)), NO_COOKIE);
  assert.ok(!isBad(read), `${note}: the server reads it`);
  assert.deepEqual(read, sealed, `${note}: nothing is lost or added`);
  return sealed;
}

function hostReads(body: HostBody | null, note: string): HostAction {
  assert.ok(body !== null, `${note}: a body was built`);
  const sealed = sealHost(body, 7, ids());
  const read = readHostAction(JSON.parse(JSON.stringify(sealed)));
  assert.ok(!isBad(read), `${note}: the server reads it`);
  assert.deepEqual(read, sealed, `${note}: nothing is lost or added`);
  assert.equal(sealed.seen, 7);
  return sealed;
}

test('every player body is accepted by the server reader', () => {
  const source = ids();
  playerReads(actions.joinBody({ key: DOOR_KEY }, 'Juniper', source), 'join by key');
  playerReads(actions.joinBody({ code: DOOR_CODE }, 'Okafor', source), 'join by code');
  playerReads(actions.reattachBody({ key: DOOR_KEY }, '3', source), 're-attach');
  const swap = playerReads(actions.reattachBody({ code: DOOR_CODE }, '3', source, { switch: true }), 're-attach with switch');
  assert.equal(swap.action === 'reattach' && swap.switch, true);
  playerReads(actions.ballotBody('1', ['2', '1', '3'], ['4'], false), 'a ranking with an avoid mark');
  playerReads(actions.ballotBody('1', ['2'], [], true), 'a ranking alone');
  playerReads(actions.ballotBody('1', [], ['4'], false), 'an avoid mark alone');
  playerReads(actions.ballotBody('1', [], [], true), 'a ranking taken back');
  for (const key of Object.keys(SCORE_KEYS)) {
    if (key === 'both-lose') continue;
    playerReads(actions.reportBody('5', 2, key), `report ${key}`);
  }
  playerReads(actions.reportBody('5', 2, 'other', { won: 2, lost: 1, drawn: 1 }), 'report from the pickers');
  playerReads(actions.releaseBody(), 'release');
  playerReads(actions.renameBody('Juniper B'), 'rename');
  playerReads(actions.leaveBody(), 'leave');
  playerReads(actions.playerDropBody('5', 0), 'drop');
  playerReads(actions.playerDropBody('5', 1), 'drop with a game won');
  for (const token of source.drawn.tokens) assert.ok(isToken(token));
  assert.equal(new Set(source.drawn.tokens).size, 4, 'each join and re-attach draws its own device token');
});

test('a body with nothing to send is null', () => {
  assert.equal(actions.ballotBody('1', [], [], false), null);
  assert.equal(actions.reportBody('5', 1, 'not-a-key'), null);
  assert.equal(actions.reportBody('5', 1, 'toString'), null, 'an inherited name is not a score key');
  assert.equal(actions.reportBody('5', 1, 'both-lose'), null, 'the double loss is on the host pad only');
  assert.equal(actions.reportBody('5', 1, 'other', { won: 3, lost: 0, drawn: 0 }), null, 'three wins do not fit a match');
  assert.equal(actions.setResultBody('5', 1, '3', 'not-a-key'), null);
  assert.equal(actions.timerBody('5', 1, 'extend'), null, 'extend needs seconds');
  assert.equal(actions.timerBody('5', 1, 'extend', 0), null, 'extend by 0 is refused by the server');
  assert.equal(actions.timerBody('5', 1, 'extend', 3_601), null, 'more than an hour is refused by the server');
  assert.equal(actions.timerBody('5', 1, 'extend', -3_601), null);
  assert.equal(actions.timerBody('5', 1, 'extend', 90.5), null);
});

test('a ranking keeps each Cube once, in the order tapped', () => {
  const body = actions.ballotBody('1', ['2', '1', '2', '3'], ['4', '4'], false);
  assert.deepEqual(body, { action: 'ballot', flightId: '1', ranking: ['2', '1', '3'], avoid: ['4'] });
});

test('every M1 host body is accepted by the server reader', () => {
  hostReads(actions.doorBody('shut'), 'door shut');
  hostReads(actions.doorBody('open'), 'door open');
  hostReads(actions.doorBody('rotate'), 'new code');
  hostReads(actions.addPlayerBody('Marisol'), 'add a player');
  hostReads(actions.setBallotBody('3', '1', ['2', '1'], ['4']), 'a ranking for a player');
  hostReads(actions.setBallotBody('3', '1', null), 'a ranking cleared');
  hostReads(actions.removePlayersBody(['3', '4', '3']), 'remove players');
  hostReads(actions.confirmHoldBody('9'), 'confirm a hold');
  hostReads(actions.removeHoldBody('9'), 'remove a hold');
  hostReads(actions.lockPlayerBody('3', true), 'lock a player');
  hostReads(actions.addCubeBody({ libraryId: '12' }), 'add a Library Cube');
  hostReads(actions.addCubeBody({ name: 'Saltmarsh' }), 'add a Cube by name');
  hostReads(actions.removeCubeBody('2'), 'remove a Cube');
  hostReads(actions.setFlightBody('1', 2), 'pod count');
  hostReads(actions.setFlightBody('1', null), 'pod count back to auto');
  hostReads(actions.fireBody('1'), 'fire');
  hostReads(actions.fireBody('1', true), 'fire anyway');
  hostReads(actions.unstageBody('1'), 'unstage');
  hostReads(actions.setRoundsBody('5', 3), 'rounds');
  hostReads(actions.startRoundBody('5', 1, true), 'start a round with the clock');
  hostReads(actions.startRoundBody('5', 2, false), 'start a round');
  hostReads(actions.timerBody('5', 0, 'start'), 'the draft clock');
  hostReads(actions.timerBody('5', 1, 'pause'), 'pause');
  hostReads(actions.timerBody('5', 1, 'resume'), 'resume');
  hostReads(actions.timerBody('5', 1, 'reset'), 'reset');
  hostReads(actions.timerBody('5', 1, 'extend', 300), 'add time');
  hostReads(actions.timerBody('5', 1, 'extend', -60), 'take time away');
  hostReads(actions.timerBody('5', 1, 'extend', 3_600), 'the most the server takes');
  hostReads(actions.timerBody('5', 1, 'extend', -3_600), 'the most the server takes away');
  for (const key of Object.keys(SCORE_KEYS)) hostReads(actions.setResultBody('5', 1, '3', key), `set result ${key}`);
  hostReads(actions.setResultBody('5', 1, '3', 'other', { won: 1, lost: 1, drawn: 1 }), 'set result from the pickers');
  hostReads(actions.setResultBody('5', 1, '3', null), 'clear a result');
  hostReads(actions.dropBody('5', '3', 0), 'drop');
  hostReads(actions.dropBody('5', '3', 1), 'drop with a game won');
  hostReads(actions.reinstateBody('5', '3'), 'bring back');
  hostReads(actions.undoRoundBody('5', 2), 'take a round back');
  hostReads(actions.addLateBody('5', '8'), 'seat a latecomer');
  hostReads(actions.addLateBody('5', '8', 4), 'seat a latecomer at a seat');
  hostReads(actions.finishPodBody('5'), 'finish');
  hostReads(actions.reopenPodBody('5'), 'reopen');
  hostReads(actions.closeBody(), 'close');
});

test('every M2 host body is accepted by the server reader', () => {
  const source = ids();
  hostReads(actions.renamePlayerBody('3', 'Marisol V'), 'rename a player');
  hostReads(actions.flightOverridesBody('1', { podCount: 2 }), 'overrides: pod count');
  hostReads(actions.flightOverridesBody('1', { lineup: ['2', '1'] }), 'overrides: the Cubes that run');
  hostReads(actions.flightOverridesBody('1', { lineup: null }), 'overrides: let the vote choose');
  hostReads(actions.flightOverridesBody('1', { locks: [{ playerId: '3', cubeId: '2' }] }), 'overrides: place a player');
  hostReads(actions.flightOverridesBody('1', { locks: [] }), 'overrides: no placed players');
  hostReads(actions.flightOverridesBody('1', { featured: { playerId: '3', cubeId: '2' } }), 'overrides: feature a player');
  hostReads(actions.flightOverridesBody('1', { featured: null }), 'overrides: no featured player');
  hostReads(actions.flightOverridesBody('1', { podCount: null, lineup: ['1'], locks: [{ playerId: '3', cubeId: '1' }], featured: null }), 'overrides: all four');
  hostReads(actions.stageBody('1'), 'plan seats');
  hostReads(actions.editSeatingBody('1', { kind: 'seat', playerId: '3', table: 2 }), 'edit: seat');
  hostReads(actions.editSeatingBody('1', { kind: 'swap', a: '3', b: '4' }), 'edit: swap');
  hostReads(actions.editSeatingBody('1', { kind: 'unseat', playerId: '3' }), 'edit: unseat');
  hostReads(actions.editSeatingBody('1', { kind: 'remove-player', playerId: '3' }), 'edit: remove a player');
  hostReads(actions.editSeatingBody('1', { kind: 'add-player', playerId: '9' }), 'edit: add a player');
  hostReads(actions.editSeatingBody('1', { kind: 'set-cube', table: 1, cubeId: '2' }), 'edit: set a Cube');
  hostReads(actions.editSeatingBody('1', { kind: 'add-table', cubeId: '3' }), 'edit: add a pod');
  hostReads(actions.editSeatingBody('1', { kind: 'remove-table', table: 2 }), 'edit: remove a pod');
  hostReads(actions.editSeatingBody('1', { kind: 'swap-tables', a: 1, b: 2 }), 'edit: swap two pods');
  hostReads(actions.removeFromPodBody('5', '3'), 'take a player out of a pod');
  hostReads(actions.moveToPodBody('5', '6', '3'), 'move to another pod');
  hostReads(actions.setPodCubeBody('5', '2'), 'change a pod Cube');
  hostReads(actions.setPodCubeBody('5', '2', '6'), 'swap Cubes with another pod');
  hostReads(actions.repairBody('5', 2), 'pair again, the engine pairs');
  hostReads(actions.repairBody('5', 2, { reopen: ['3'], pullIn: ['8'] }), 'pair again with a match reopened and a late player');
  hostReads(
    actions.repairBody('5', 2, {
      reopen: ['3'],
      pairs: [
        ['3', '4'],
        ['8', null],
      ],
    }),
    'pair again by hand, with a bye',
  );
  hostReads(actions.reseatBody('5', ['4', '3', '8']), 'seat order');
  hostReads(actions.cohostBody(source, 'Table judge'), 'a co-host link with a label');
  hostReads(actions.cohostBody(source), 'a co-host link');
  hostReads(actions.revokeBody('4'), 'turn a link off');
  hostReads(actions.settingsBody({ title: 'Thursday Cube night' }), 'settings: title');
  hostReads(actions.settingsBody({ roundMinutes: 55 }), 'settings: round length');
  hostReads(actions.settingsBody({ closesAt: '2031-05-02T04:00:00.000Z' }), 'settings: close later');
  hostReads(actions.settingsBody({ title: 'Cube night', roundMinutes: 45, closesAt: '2031-05-02T04:00:00.000Z' }), 'settings: all three');
  hostReads(actions.deleteBody(), 'delete');
  for (const token of source.drawn.tokens) assert.ok(isToken(token));
});

test('the M2 builders send only what was asked', () => {
  assert.deepEqual(actions.flightOverridesBody('1', {}), { action: 'set-flight', flightId: '1' }, 'a field left out keeps its value on the server');
  assert.deepEqual(actions.flightOverridesBody('1', { lineup: null }), { action: 'set-flight', flightId: '1', lineup: null });
  assert.deepEqual(actions.flightOverridesBody('1', { lineup: ['2', '1', '2'] }), { action: 'set-flight', flightId: '1', lineup: ['2', '1'] }, 'each Cube once, in pod order');
  assert.deepEqual(
    actions.flightOverridesBody('1', {
      locks: [
        { playerId: '3', cubeId: '1' },
        { playerId: '4', cubeId: '1' },
        { playerId: '3', cubeId: '2' },
      ],
    }),
    {
      action: 'set-flight',
      flightId: '1',
      locks: [
        { playerId: '3', cubeId: '2' },
        { playerId: '4', cubeId: '1' },
      ],
    },
    'one lock a player, the last one given',
  );
  const edit = { kind: 'seat', playerId: '3', table: 2, extra: 'not sent' } as const;
  assert.deepEqual(actions.editSeatingBody('1', edit), { action: 'edit-seating', flightId: '1', edit: { kind: 'seat', playerId: '3', table: 2 } });
  assert.equal(actions.moveToPodBody('5', '5', '3'), null, 'a move to the same pod is nothing to send');
  assert.deepEqual(actions.setPodCubeBody('5', '2'), { action: 'set-pod-cube', podId: '5', cubeId: '2' });
  assert.deepEqual(actions.setPodCubeBody('5', '2', '6'), { action: 'set-pod-cube', podId: '5', cubeId: '2', swapWith: '6' });
  assert.deepEqual(actions.setPodCubeBody('5', '2', '5'), { action: 'set-pod-cube', podId: '5', cubeId: '2' }, 'a pod never swaps with itself');
  assert.deepEqual(actions.repairBody('5', 2, { reopen: [], pullIn: [], pairs: [] }), { action: 'repair', podId: '5', round: 2 }, 'empty lists are left out');
  assert.deepEqual(actions.repairBody('5', 2, { reopen: ['3', '3'] }), { action: 'repair', podId: '5', round: 2, reopen: ['3'] });
  assert.deepEqual(actions.reseatBody('5', ['4', '3', '4']), { action: 'reseat', podId: '5', order: ['4', '3'] });
  assert.equal(actions.settingsBody({}), null, 'nothing set is nothing to send');
  assert.deepEqual(actions.settingsBody({ roundMinutes: 50 }), { action: 'settings', roundMinutes: 50 });
});

test('each co-host link draws its own token, and an empty label is left out', () => {
  const source = ids();
  const first = actions.cohostBody(source, '  Rook  ');
  const second = actions.cohostBody(source, '   ');
  assert.ok(first.action === 'cohost' && second.action === 'cohost');
  assert.equal(first.label, 'Rook');
  assert.ok(!('label' in second));
  assert.notEqual(first.token, second.token);
  assert.deepEqual(source.drawn.tokens, [first.token, second.token]);
  assert.equal(source.drawn.actionIds.length, 0, 'the action id comes at the seal');
});

test('removing players names each once', () => {
  assert.deepEqual(actions.removePlayersBody(['3', '4', '3']), { action: 'remove-players', playerIds: ['3', '4'] });
});

test('a sealed body is frozen, carries one new action id, and leaves the builder output alone', () => {
  const source = ids();
  const body = actions.ballotBody('1', ['2', '1'], [], false);
  assert.ok(body !== null);
  const first = sealPlayer(body, source);
  const second = sealPlayer(body, source);
  assert.notEqual(first.actionId, second.actionId, 'each tap is a new write with a new id');
  assert.ok(isActionId(first.actionId) && isActionId(second.actionId));
  assert.ok(Object.isFrozen(first));
  assert.ok(first.action === 'ballot' && Object.isFrozen(first.ranking), 'lists inside are frozen too');
  assert.throws(() => {
    (first as { actionId: string }).actionId = 'changed-after-the-tap';
  }, TypeError);
  assert.ok(!Object.isFrozen(body), 'the body the page still holds is not frozen');
  assert.equal(JSON.stringify(first), JSON.stringify(first), 'the same bytes on every resend');

  const host = sealHost(actions.fireBody('1'), 12, source);
  assert.ok(Object.isFrozen(host));
  assert.equal(host.seen, 12);
  assert.equal(source.drawn.actionIds.length, 3);
});

const MODEL: NewModel = {
  step: 'form',
  title: '  Friday at the Lantern  ',
  picks: [{ libraryId: '12', name: 'Lantern', owner: 'Rook' }, { name: 'Thicket' }],
  search: '',
  typed: '',
  minutes: 50,
  practice: true,
  playing: true,
  handle: 'Juniper',
  closesAt: '2026-12-13T05:00:00Z',
  saved: false,
  errors: {},
  link: null,
  slug: null,
  library: null,
  recent: [],
  siteKey: '',
  preview: false,
  trouble: null,
};

test('a create body is accepted by the server reader and draws its ids once', () => {
  const source = ids();
  const body = actions.createBody(MODEL, 'a-host-key-for-tests', 'a-human-check-token', source);
  const read = readCreate(JSON.parse(JSON.stringify(body)), NO_COOKIE);
  assert.ok(!isBad(read), 'the server reads it');
  assert.deepEqual(read, { ...body, closesAt: '2026-12-13T05:00:00.000Z' });
  assert.equal(body.title, 'Friday at the Lantern');
  assert.deepEqual(body.cubes, [{ libraryId: '12' }, { name: 'Thicket' }]);
  assert.ok(isActionId(body.actionId) && isToken(body.hostToken) && isToken(body.host?.deviceToken));
  assert.notEqual(body.hostToken, body.host?.deviceToken);
  assert.deepEqual(source.drawn, { actionIds: [body.actionId], tokens: [body.hostToken, body.host?.deviceToken] });

  const plain = actions.createBody({ ...MODEL, title: ' ', practice: false, playing: false, closesAt: null }, '', null, ids());
  assert.deepEqual(Object.keys(plain).sort(), ['actionId', 'cubes', 'hostToken', 'roundMinutes']);
  assert.ok(!isBad(readCreate(JSON.parse(JSON.stringify(plain)), NO_COOKIE)));
});

test('a stored create holds no secret, and a resend keeps the ids with fresh secrets', () => {
  const body = actions.createBody(MODEL, 'a-host-key-for-tests', 'a-human-check-token', ids());
  const stored = actions.storedCreate(body, 'Start the draft', 1_000);
  const text = JSON.stringify(stored);
  assert.ok(!text.includes('a-host-key-for-tests') && !text.includes('a-human-check-token'));
  assert.ok(!('hostKey' in stored.body) && !('turnstileToken' in stored.body));
  assert.equal(stored.route, 'create');
  assert.equal(stored.id, body.actionId);
  assert.equal(stored.holdId, null);

  const again = actions.withCreateSecrets(stored, 'a-host-key-for-tests', 'a-second-check-token');
  assert.deepEqual(again, { ...body, turnstileToken: 'a-second-check-token' });
  const bare = actions.withCreateSecrets(stored, '', null);
  assert.ok(!('hostKey' in bare) && !('turnstileToken' in bare));
  assert.ok(!isBad(readCreate(JSON.parse(JSON.stringify(again)), NO_COOKIE)));
});

test('an empty host key field sends no key at all, on a first try and on a resend', () => {
  // Where anyone may start a draft, this is the whole difference between an open draft and a refused one.
  const body = actions.createBody(MODEL, '', 'a-human-check-token', ids());
  assert.ok(!('hostKey' in body), 'no hostKey field');
  assert.ok(!JSON.stringify(body).includes('hostKey'));
  assert.equal(body.turnstileToken, 'a-human-check-token');
  assert.ok(!isBad(readCreate(JSON.parse(JSON.stringify(body)), NO_COOKIE)), 'the server reads a create with no key');
  const stored = actions.storedCreate(body, 'Start the draft', 1_000);
  const again = actions.withCreateSecrets(stored, '', 'a-second-check-token');
  assert.ok(!('hostKey' in again));
  assert.deepEqual(again, { ...body, turnstileToken: 'a-second-check-token' });
  // A key typed for the resend goes with it, as typed: nothing is trimmed on the way.
  assert.equal(actions.withCreateSecrets(stored, ' a-host-key-for-tests ', null).hostKey, ' a-host-key-for-tests ');
  assert.equal(actions.createBody(MODEL, ' ', null, ids()).hostKey, ' ');
});

test('a rescue body is accepted by the server reader and draws a new token on every tap', () => {
  const source = ids();
  const first = actions.rescueBody('a-host-key-for-tests', '2b3c4', source, ' Rook ');
  const second = actions.rescueBody('a-host-key-for-tests', '2b3c4', source);
  const read = readRescue(JSON.parse(JSON.stringify(first)));
  assert.ok(!isBad(read));
  assert.deepEqual(read, { ...first, code: DOOR_CODE }, 'the server cleans the typed code itself');
  assert.equal(first.label, 'Rook');
  assert.ok(!('label' in second));
  assert.notEqual(first.token, second.token);
  assert.notEqual(first.actionId, second.actionId);
});

test('the door lookup carries the code or the key in the body only', () => {
  assert.deepEqual(actions.doorLookupBody({ key: DOOR_KEY }), { key: DOOR_KEY });
  assert.deepEqual(actions.doorLookupBody({ code: DOOR_CODE }), { code: DOOR_CODE });
});

const PLAYER_ACTIONS = ['join', 'reattach', 'release', 'rename', 'leave', 'ballot', 'report', 'drop'] as const satisfies readonly PlayerAction['action'][];
const HOST_ACTIONS = [
  'settings',
  'door',
  'cohost',
  'revoke',
  'close',
  'delete',
  'add-cube',
  'remove-cube',
  'add-player',
  'rename-player',
  'remove-players',
  'remove-hold',
  'confirm-hold',
  'lock-player',
  'set-ballot',
  'set-flight',
  'stage',
  'unstage',
  'edit-seating',
  'fire',
  'start-round',
  'timer',
  'set-result',
  'drop',
  'reinstate',
  'add-late',
  'remove-from-pod',
  'move-to-pod',
  'set-pod-cube',
  'undo-round',
  'repair',
  'set-rounds',
  'finish-pod',
  'reopen-pod',
  'reseat',
] as const satisfies readonly HostAction['action'][];

test('POLICY has a row for every action the server reads, and no other', () => {
  assert.deepEqual(Object.keys(POLICY.player).sort(), [...PLAYER_ACTIONS].sort());
  assert.deepEqual(Object.keys(POLICY.host).sort(), [...HOST_ACTIONS].sort());
  // Each name is one the reader knows: with ids and nothing else, only a body that needs no fields is read.
  for (const action of PLAYER_ACTIONS) {
    const read = readPlayerAction({ actionId: 'an-action-id-of-22-chr', action }, NO_COOKIE);
    assert.equal(isBad(read), !['release', 'leave'].includes(action), action);
  }
  for (const action of HOST_ACTIONS) {
    const read = readHostAction({ actionId: 'an-action-id-of-22-chr', seen: 1, action });
    assert.equal(isBad(read), !['settings', 'close', 'delete'].includes(action), action);
  }
  assert.ok(isBad(readHostAction({ actionId: 'an-action-id-of-22-chr', seen: 1, action: 'not-an-action' })));
  for (const policy of [...Object.values(POLICY.player), ...Object.values(POLICY.host)]) {
    assert.ok(policy.tryFor !== 'never' && TIMING.tryForMs[policy.tryFor] > 0);
    assert.ok(Object.isFrozen(policy));
  }
});

test('the policy rows follow the storage and retry tables of section 6.4', () => {
  const lasting = (table: Record<string, actions.Policy>) => Object.keys(table).filter((kind) => table[kind].tier === 'lasting');
  const tab = (table: Record<string, actions.Policy>) => Object.keys(table).filter((kind) => table[kind].tier === 'tab');
  assert.deepEqual(lasting(POLICY.player).sort(), ['ballot', 'drop', 'report']);
  assert.deepEqual(lasting(POLICY.host), ['set-result']);
  assert.deepEqual(tab(POLICY.player).sort(), ['join', 'reattach']);
  assert.deepEqual(tab(POLICY.host), []);
  for (const kind of ['ballot', 'report', 'drop'] as const) assert.equal(POLICY.player[kind].tryFor, 'result');
  for (const kind of ['join', 'reattach', 'release', 'rename', 'leave'] as const) assert.equal(POLICY.player[kind].tryFor, 'join');
  const quick = HOST_ACTIONS.filter((kind) => POLICY.host[kind].tryFor === 'hostQuick');
  assert.deepEqual([...quick].sort(), ['close', 'delete', 'fire', 'start-round', 'timer']);
  const fixes = HOST_ACTIONS.filter((kind) => POLICY.host[kind].podFix);
  assert.deepEqual([...fixes].sort(), ['add-late', 'drop', 'reinstate', 'set-pod-cube', 'set-result']);
  assert.deepEqual(PLAYER_ACTIONS.filter((kind) => POLICY.player[kind].replaces), ['ballot']);
  assert.deepEqual(PLAYER_ACTIONS.filter((kind) => POLICY.player[kind].askAfterReload), ['drop']);
  assert.deepEqual(HOST_ACTIONS.filter((kind) => POLICY.host[kind].adds).sort(), ['cohost', 'timer']);
  // Dropped when their tries run out, never held for a later Send now: a lost one-time token, and a delete.
  assert.deepEqual(HOST_ACTIONS.filter((kind) => POLICY.host[kind].dropLate).sort(), ['cohost', 'delete']);
  assert.deepEqual(PLAYER_ACTIONS.filter((kind) => POLICY.player[kind].dropLate), []);
  assert.equal(actions.policyFor('host', 'toString'), null);
  assert.equal(actions.policyFor('player', 'fire'), null);
  assert.equal(actions.policyFor('player', 'report'), POLICY.player.report);
});

test('each pod fix names its target, and no other action does', () => {
  assert.deepEqual(actions.fixFor({ action: 'set-result', podId: '5', round: 2, playerId: '3', result: null }), { kind: 'match', podId: '5', round: 2, playerId: '3' });
  assert.deepEqual(actions.fixFor(actions.dropBody('5', '3', 0)), { kind: 'player', podId: '5', playerId: '3' });
  assert.deepEqual(actions.fixFor(actions.reinstateBody('5', '3')), { kind: 'player', podId: '5', playerId: '3' });
  assert.deepEqual(actions.fixFor(actions.addLateBody('5', '8')), { kind: 'late', podId: '5', playerId: '8' });
  assert.deepEqual(actions.fixFor({ action: 'set-pod-cube', podId: '5', cubeId: '2' }), { kind: 'pod-cube', podId: '5' });
  assert.deepEqual(actions.fixFor(actions.setPodCubeBody('5', '2')), { kind: 'pod-cube', podId: '5' });
  assert.deepEqual(actions.fixFor(actions.setPodCubeBody('5', '2', '6')), { kind: 'pod-cube', podId: '5', withPodId: '6' }, 'a swap is checked against both pods');
  for (const body of [actions.removeFromPodBody('5', '3'), actions.moveToPodBody('5', '6', '3'), actions.repairBody('5', 2), actions.reseatBody('5', ['3', '4']), actions.stageBody('1')]) {
    assert.ok(body !== null);
    assert.equal(actions.fixFor(body), null);
  }
  assert.equal(actions.fixFor(actions.fireBody('1')), null);
});

test('agreeing sends the stored result back from the other side, and the server reads it', () => {
  const told = (body: PlayerBody | null): unknown => (body !== null && body.action === 'report' ? body.result : null);
  // Side a won 2-1 with a drawn game. Side b agrees: 1 won, 2 lost, 1 drawn.
  const games = { winner: 'a' as const, games: { a: 2, b: 1, drawn: 1 } };
  assert.deepEqual(told(actions.agreeBody('5', 2, games, 'b')), { kind: 'games', won: 1, lost: 2, drawn: 1 });
  assert.deepEqual(told(actions.agreeBody('5', 2, games, 'a')), { kind: 'games', won: 2, lost: 1, drawn: 1 });
  playerReads(actions.agreeBody('5', 2, games, 'b'), 'agree with games');
  assert.deepEqual(told(actions.agreeBody('5', 2, { winner: 'b', games: { a: 0, b: 2, drawn: 0 } }, 'a')), { kind: 'games', won: 0, lost: 2 });
  // Bare results go back as the same bare result.
  assert.deepEqual(told(actions.agreeBody('5', 2, { winner: 'a', games: null }, 'a')), { kind: 'win' });
  assert.deepEqual(told(actions.agreeBody('5', 2, { winner: 'a', games: null, how: 'conceded' }, 'b')), { kind: 'concede' });
  assert.deepEqual(told(actions.agreeBody('5', 2, { winner: 'draw', games: null }, 'b')), { kind: 'draw' });
  assert.deepEqual(told(actions.agreeBody('5', 2, { winner: 'draw', games: null, how: 'intentional-draw' }, 'a')), { kind: 'intentional-draw' });
  playerReads(actions.agreeBody('5', 2, { winner: 'a', games: null }, 'a'), 'agree with a bare win');
  playerReads(actions.agreeBody('5', 2, { winner: 'a', games: null }, 'b'), 'agree with a bare loss');
  playerReads(actions.agreeBody('5', 2, { winner: 'draw', games: null }, 'a'), 'agree with a draw');
  // A player cannot send that both lost, and games that fit no match build nothing.
  assert.equal(actions.agreeBody('5', 2, { winner: 'neither', games: null }, 'a'), null);
  assert.equal(actions.agreeBody('5', 2, { winner: 'a', games: { a: 9, b: 0, drawn: 0 } }, 'a'), null);
  const body = actions.agreeBody('5', 2, games, 'b');
  assert.ok(body !== null && body.action === 'report' && body.podId === '5' && body.round === 2);
});
