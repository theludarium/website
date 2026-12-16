// The pure rules of the More tab's links and settings and of a take-over: the link room, what turning a link off
// reaches, who may turn one off, the default label, the 72 hour cap and the close time choices, the settings form
// check, who may delete, and the words of a refused take-over. Labels are invented. Spec: docs/drafts/PAGES.md
// sections 2.3, 4.7 and 4.10.
// Run: node --test tests/drafts/client/host-links.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moment } from '../../../src/lib/drafts/client/fixtures.ts';
import { canDelete, canRevoke, closeCapMs, closeChoices, defaultCohostLabel, linkRoom, revokeReach, rescueRefusal, settingsChange } from '../../../src/lib/drafts/client/host-links.ts';
import { dayTimeText } from '../../../src/lib/drafts/client/host-now.ts';
import { DRAFT_LIMITS, DRAFT_MESSAGES } from '../../../src/lib/drafts/shared.ts';
import type { HostView, Snapshot } from '../../../src/lib/drafts/shared.ts';
import { readHostAction } from '../../../src/lib/drafts/validate.ts';
import { settingsBody } from '../../../src/lib/drafts/client/actions.ts';

type Link = HostView['links'][number];
const HOUR = 3_600_000;
const MADE = '2026-12-12T18:20:00.000Z';
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);

function link(id: string, over: Partial<Link> = {}): Link {
  return { id, role: 'cohost', label: `Co-host ${id}`, how: 'cohost', madeBy: '1', createdAt: MADE, revokedAt: null, ...over };
}
const MAIN = link('1', { role: 'host', label: '', how: 'create', madeBy: null });

/** A host view with these links, seen through the link `hostId`. */
function hostOf(links: Link[], hostId = '1'): HostView {
  const base = structuredClone(moment('lobby').views.host.host) as HostView;
  const mine = links.find((item) => item.id === hostId);
  return { ...base, hostId, role: mine?.role ?? 'host', links };
}

function snapOf(over: { links?: Link[]; hostId?: string; closesAt?: string; status?: Snapshot['draft']['status']; from?: string } = {}): Snapshot {
  const snap = structuredClone(moment(over.from ?? 'lobby').views.host) as Snapshot;
  if (snap.host !== null) snap.host = { ...hostOf(over.links ?? [MAIN], over.hostId ?? '1'), flights: snap.host.flights, players: snap.host.players };
  if (over.closesAt !== undefined) snap.draft.closesAt = over.closesAt;
  if (over.status !== undefined) snap.draft.status = over.status;
  return snap;
}

test('the link room counts live co-host links and every link made', () => {
  const host = hostOf([MAIN, link('2'), link('3', { revokedAt: MADE }), link('4', { how: 'rescue', madeBy: null }), link('5')]);
  assert.deepEqual(linkRoom(host), { live: 3, made: 5, text: '3 of 6 co-host links in use, 5 of 20 links made', full: false });
  assert.deepEqual(linkRoom(hostOf([MAIN])), { live: 0, made: 1, text: '0 of 6 co-host links in use, 1 of 20 links made', full: false });
  assert.ok(!DASH.test(linkRoom(host).text));
});

test('the link room is full at 6 live co-host links or 20 links ever', () => {
  const six = hostOf([MAIN, ...[2, 3, 4, 5, 6, 7].map((n) => link(String(n)))]);
  assert.equal(linkRoom(six).live, DRAFT_LIMITS.cohostLinks);
  assert.equal(linkRoom(six).full, true);
  const five = hostOf([MAIN, ...[2, 3, 4, 5, 6].map((n) => link(String(n))), link('7', { revokedAt: MADE })]);
  assert.equal(linkRoom(five).full, false);
  const twenty = hostOf([MAIN, ...Array.from({ length: 19 }, (_, i) => link(String(i + 2), { revokedAt: i < 17 ? MADE : null }))]);
  assert.deepEqual([linkRoom(twenty).live, linkRoom(twenty).made, linkRoom(twenty).full], [2, 20, true]);
});

test('turning a link off reaches every live link it made, and theirs', () => {
  const links = [MAIN, link('2'), link('3', { madeBy: '2' }), link('4', { madeBy: '3' }), link('5', { madeBy: '2', revokedAt: MADE }), link('6', { madeBy: '5' }), link('7')];
  const host = hostOf(links);
  assert.deepEqual(revokeReach(host, '2').map((item) => item.id), ['2', '3', '4', '6'], 'a link made by a link that is off still goes');
  assert.deepEqual(revokeReach(host, '3').map((item) => item.id), ['3', '4']);
  assert.deepEqual(revokeReach(host, '7').map((item) => item.id), ['7']);
  assert.deepEqual(revokeReach(host, '5').map((item) => item.id), ['6'], 'the link itself is off already');
  assert.deepEqual(revokeReach(host, '99'), []);
  assert.equal(revokeReach(host, '1').length, 6, 'the main link made every co-host link');
});

test('the walk ends on a loop and holds at most 20 links', () => {
  const loop = hostOf([MAIN, link('2', { madeBy: '3' }), link('3', { madeBy: '2' })]);
  assert.deepEqual(revokeReach(loop, '2').map((item) => item.id), ['2', '3']);
  const many = hostOf([MAIN, ...Array.from({ length: 40 }, (_, i) => link(String(i + 2), { madeBy: String(i + 1) }))]);
  assert.ok(revokeReach(many, '2').length <= DRAFT_LIMITS.linksEver);
});

test('only the main host turns a link off, only a live one, and never the link in use', () => {
  const links = [MAIN, link('2'), link('3', { madeBy: '2' }), link('4', { revokedAt: MADE }), link('5', { how: 'rescue', madeBy: null })];
  const main = hostOf(links);
  assert.equal(canRevoke(main, '2'), true);
  assert.equal(canRevoke(main, '3'), true);
  assert.equal(canRevoke(main, '5'), true);
  assert.equal(canRevoke(main, '4'), false, 'already off');
  assert.equal(canRevoke(main, '1'), false, 'the link in use');
  assert.equal(canRevoke(main, '99'), false);
  const cohost = hostOf(links, '2');
  assert.equal(cohost.role, 'cohost');
  for (const item of links) assert.equal(canRevoke(cohost, item.id), false, `a co-host turns off nothing (${item.id})`);
  // A main host link that some other link made cannot turn that maker off: the walk would reach itself.
  const odd = hostOf([link('1', { role: 'host', label: '', how: 'create', madeBy: '2' }), link('2', { madeBy: null })]);
  assert.equal(canRevoke(odd, '2'), false);
});

test('the default label counts every co-host link made', () => {
  assert.equal(defaultCohostLabel(hostOf([MAIN])), 'Co-host 1');
  assert.equal(defaultCohostLabel(hostOf([MAIN, link('2'), link('3', { revokedAt: MADE }), link('4', { how: 'rescue', madeBy: null })])), 'Co-host 4');
  assert.ok(defaultCohostLabel(hostOf([MAIN])).length <= DRAFT_LIMITS.label);
});

test('the close cap is 72 hours after the create link was made', () => {
  assert.equal(closeCapMs(hostOf([MAIN])), Date.parse(MADE) + 72 * HOUR);
  assert.equal(closeCapMs(hostOf([link('2'), MAIN])), Date.parse(MADE) + 72 * HOUR);
  assert.equal(closeCapMs(hostOf([link('2')], '2')), null, 'no create link');
  assert.equal(closeCapMs(hostOf([{ ...MAIN, createdAt: 'not a time' }])), null);
});

test('close time choices are later than now and the close, and never past the cap', () => {
  const now = Date.parse(MADE) + 2 * 60_000;
  const closes = Date.parse(MADE) + 24 * HOUR;
  const cap = Date.parse(MADE) + 72 * HOUR;
  const snap = snapOf({ closesAt: new Date(closes).toISOString() });
  const choices = closeChoices(snap, now);
  assert.deepEqual(choices.map((choice) => choice.value), ['1h', '3h', 'max']);
  assert.deepEqual(choices.map((choice) => Date.parse(choice.closesAt)), [closes + HOUR, closes + 3 * HOUR, cap]);
  assert.equal(choices[0].label, `1 hour later: ${dayTimeText(closes + HOUR)}`);
  assert.equal(choices[1].label, `3 hours later: ${dayTimeText(closes + 3 * HOUR)}`);
  assert.equal(choices[2].label, `As late as allowed: ${dayTimeText(cap)}`);
  for (const choice of choices) {
    assert.ok(!DASH.test(choice.label));
    assert.equal(choice.closesAt, new Date(Date.parse(choice.closesAt)).toISOString());
    // Each one is a body the server reads.
    const body = settingsBody({ closesAt: choice.closesAt });
    assert.ok(body !== null && !('error' in readHostAction({ ...body, actionId: 'A'.repeat(22), seen: 7 })), JSON.stringify(readHostAction({ ...body, actionId: 'A'.repeat(22), seen: 7 })));
  }
});

test('close time choices drop what the cap does not allow, and never repeat a time', () => {
  const start = Date.parse(MADE);
  const cap = start + 72 * HOUR;
  const at = (ms: number): Snapshot => snapOf({ closesAt: new Date(ms).toISOString() });
  assert.deepEqual(closeChoices(at(cap - 2 * HOUR), start).map((c) => c.value), ['1h', 'max'], '3 hours would pass the cap');
  assert.deepEqual(closeChoices(at(cap - HOUR), start).map((c) => c.value), ['1h'], 'one hour later is the cap itself');
  assert.deepEqual(closeChoices(at(cap - 3 * HOUR), start).map((c) => c.value), ['1h', '3h']);
  assert.deepEqual(closeChoices(at(cap - 30 * 60_000), start).map((c) => c.value), ['max']);
  assert.deepEqual(closeChoices(at(cap), start), [], 'already as late as it goes');
  assert.deepEqual(closeChoices(at(cap - HOUR), cap + 1), [], 'the cap has passed');
});

test('close time choices need a live draft, a host part and a cap', () => {
  const now = Date.parse(MADE);
  assert.deepEqual(closeChoices(snapOf({ status: 'closed' }), now), []);
  assert.deepEqual(closeChoices(moment('lobby').views.stranger, now), []);
  assert.deepEqual(closeChoices(snapOf({ links: [link('2')], hostId: '2' }), now), []);
  assert.deepEqual(closeChoices(snapOf({ closesAt: 'never' }), now), []);
  assert.deepEqual(closeChoices(snapOf(), Number.NaN), []);
  // A co-host gets the same choices: settings is not a main host act.
  assert.equal(closeChoices(snapOf({ links: [MAIN, link('2')], hostId: '2' }), now).length, 3);
});

test('the settings form sends only what changed', () => {
  const snap = snapOf();
  const { title, roundMinutes } = snap.draft;
  assert.deepEqual(settingsChange(snap, {}), { ok: true, change: {} });
  assert.deepEqual(settingsChange(snap, { setTitle: title, setMinutes: String(roundMinutes) }), { ok: true, change: {} });
  assert.deepEqual(settingsChange(snap, { setTitle: `  ${title}  `, setMinutes: ` ${roundMinutes} ` }), { ok: true, change: {} });
  assert.deepEqual(settingsChange(snap, { setTitle: 'Lantern league night', setMinutes: String(roundMinutes) }), { ok: true, change: { title: 'Lantern league night' } });
  assert.deepEqual(settingsChange(snap, { setTitle: title, setMinutes: '45' }), { ok: true, change: { roundMinutes: 45 } });
  assert.deepEqual(settingsChange(snap, { setTitle: 'Hollow   Crown\nnight', setMinutes: '120' }), { ok: true, change: { title: 'Hollow Crown night', roundMinutes: 120 } });
  assert.deepEqual(settingsChange(snap, { setMinutes: '10' }), { ok: true, change: { roundMinutes: 10 } });
  // An empty title is the default title, as the server makes it.
  assert.deepEqual(settingsChange(snap, { setTitle: '   ' }), { ok: true, change: { title: 'Cube draft' } });
  const plain = snapOf();
  plain.draft.title = 'Cube draft';
  assert.deepEqual(settingsChange(plain, { setTitle: '' }), { ok: true, change: {} });
});

test('a settings field that cannot be sent names itself, with the page words', () => {
  const snap = snapOf();
  assert.deepEqual(settingsChange(snap, { setTitle: 'x'.repeat(DRAFT_LIMITS.title + 1), setMinutes: '50' }), { ok: false, field: 'setTitle', words: DRAFT_MESSAGES.title });
  assert.equal((settingsChange(snap, { setTitle: 'x'.repeat(DRAFT_LIMITS.title) }) as { ok: boolean }).ok, true);
  for (const typed of ['', 'forty', '9', '121', '45.5', '-45', '4 5', '1e2', '0045']) {
    assert.deepEqual(settingsChange(snap, { setMinutes: typed }), { ok: false, field: 'setMinutes', words: DRAFT_MESSAGES.minutes }, `"${typed}"`);
  }
  // The title is checked first.
  assert.equal((settingsChange(snap, { setTitle: 'x'.repeat(200), setMinutes: 'no' }) as { field: string }).field, 'setTitle');
});

test('a settings change is a body the server reads', () => {
  const result = settingsChange(snapOf(), { setTitle: 'Saltmarsh night', setMinutes: '60' });
  assert.ok(result.ok);
  const body = settingsBody(result.change);
  assert.ok(body !== null);
  assert.ok(!('error' in readHostAction({ ...body, actionId: 'A'.repeat(22), seen: 7 })));
  assert.equal(settingsBody((settingsChange(snapOf(), {}) as { change: object }).change), null, 'nothing changed, nothing sent');
});

test('only the main host deletes, while live and before seats go out', () => {
  assert.equal(canDelete(snapOf()), true);
  assert.equal(canDelete(snapOf({ from: 'rankings-in' })), true);
  assert.equal(canDelete(snapOf({ from: 'found-plan' })), true, 'a stored seat plan is not seats out');
  assert.equal(canDelete(snapOf({ from: 'seated' })), false);
  assert.equal(canDelete(snapOf({ from: 'closed' })), false);
  assert.equal(canDelete(snapOf({ status: 'closed' })), false);
  assert.equal(canDelete(snapOf({ links: [MAIN, link('2')], hostId: '2' })), false, 'a co-host');
  assert.equal(canDelete(moment('lobby').views.stranger), false);
  assert.equal(canDelete(moment('frozen').views.host), false);
  const fired = snapOf();
  if (fired.host !== null && fired.host.flights.length > 0) {
    fired.host.flights[0] = { ...fired.host.flights[0], status: 'running' };
    assert.equal(canDelete(fired), false);
  }
});

test('a refused take-over has page words and a place for them', () => {
  assert.deepEqual(rescueRefusal('host-key'), { field: 'key', words: 'That host key is not right.' });
  assert.equal(rescueRefusal('door').field, 'rescueCode');
  assert.equal(rescueRefusal('door-paused').field, 'rescueCode');
  for (const code of ['slow', 'links', 'closed', 'not-set-up', 'label', 'gone', 'unavailable', '', 'constructor', 'toString']) {
    const { field, words } = rescueRefusal(code);
    if (!['label'].includes(code)) assert.equal(field, null, code);
    assert.ok(typeof words === 'string' && /[.]$/.test(words), `${code}: a full sentence`);
  }
  assert.match(rescueRefusal('closed').words, /A take-over needs a live door\./);
  for (const code of ['host-key', 'door', 'door-paused', 'slow', 'links', 'closed', 'not-set-up', 'anything-else']) {
    const { words } = rescueRefusal(code);
    assert.ok(!DASH.test(words), `${code}: no dash`);
    assert.ok(!/\bthe host\b/i.test(words), `${code}: "the host"`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(words), `${code}: Cube takes a capital`);
  }
  // The answer is a copy: a caller cannot change the table.
  rescueRefusal('door').words = 'changed';
  assert.notEqual(rescueRefusal('door').words, 'changed');
});
