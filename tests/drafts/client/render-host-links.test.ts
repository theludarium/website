// The views of the More tab's links and settings and of the take-over forms: what each state draws, which acts it
// carries, that typed and stored text comes out escaped, that the field parts read UI state only, that the host
// key part never changes, and that a host link is in no markup but its own sheet. Labels and names are invented.
// Spec: docs/drafts/PAGES.md sections 2.3, 4.7, 4.10 and 15.
// Run: node --test tests/drafts/client/render-host-links.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_ACT } from '../../../src/lib/drafts/client/acts.ts';
import { moment, POISON_MARK } from '../../../src/lib/drafts/client/fixtures.ts';
import { closeChoices } from '../../../src/lib/drafts/client/host-links.ts';
import { attention, dayTimeText, hostNow, podNow } from '../../../src/lib/drafts/client/host-now.ts';
import { HOST_PAGE_MESSAGES } from '../../../src/lib/drafts/client/host-text.ts';
import { plain } from '../../../src/lib/drafts/client/html.ts';
import type { Safe } from '../../../src/lib/drafts/client/html.ts';
import type { HostModel, HostSheet, HostUi } from '../../../src/lib/drafts/client/model.ts';
import type { HostCx } from '../../../src/lib/drafts/client/render-host-kit.ts';
import {
  LINKS_LABEL,
  linksConfirm,
  linksForm,
  linksSection,
  linksSheet,
  rescueCard,
  rescueFormPart,
  rescueKeyPart,
  settingsSection,
  takeOverCard,
  takeOverPart,
} from '../../../src/lib/drafts/client/render-host-links.ts';
import { hostLink } from '../../../src/lib/drafts/client/route.ts';
import { namesOf } from '../../../src/lib/drafts/client/select.ts';
import { DRAFT_LIMITS } from '../../../src/lib/drafts/shared.ts';
import { token } from '../helpers.ts';
import type { HostView, Snapshot } from '../../../src/lib/drafts/shared.ts';

const L = LINKS_LABEL;
type Link = HostView['links'][number];
const ACTS = new Set<string>(Object.values(HOST_ACT));
const LINK_ACTS = new Set<string>([
  HOST_ACT.cohostOpen, HOST_ACT.cohostMake, HOST_ACT.copyNewLink, HOST_ACT.shareNewLink, HOST_ACT.revoke, HOST_ACT.revokeYes, HOST_ACT.settingsOpen,
  HOST_ACT.settingsSave, HOST_ACT.closeLater, HOST_ACT.deleteDraft, HOST_ACT.takeOver, HOST_ACT.rescueOpen, HOST_ACT.rescue, HOST_ACT.copyLink,
  HOST_ACT.shareLink, HOST_ACT.closeSheet,
]);
const FIELDS = new Set(['cohostLabel', 'setTitle', 'setMinutes', 'rescueCode', 'rescueLabel', 'takeCode']);
const DASH = new RegExp(`[${String.fromCodePoint(0x2013)}${String.fromCodePoint(0x2014)}]`);
const TAGS = new Set(['svg', 'path', 'rect', 'g', 'div', 'span', 'p', 'ul', 'li', 'button', 'dl', 'dt', 'dd', 'section', 'figure', 'figcaption', 'h3', 'strong', 'label', 'input']);
const ORIGIN = 'https://theludarium.com';
const TOKEN = token('new-co-host-link');
const OTHER_TOKEN = token('this-device');
const MADE = '2026-12-12T18:20:00.000Z';

function link(id: string, over: Partial<Link> = {}): Link {
  return { id, role: 'cohost', label: `Co-host ${id}`, how: 'cohost', madeBy: '1', createdAt: MADE, revokedAt: null, ...over };
}
const MAIN = link('1', { role: 'host', label: '', how: 'create', madeBy: null });
const SOME = [MAIN, link('2', { label: 'Fen at pod 2' }), link('3', { madeBy: '2' }), link('4', { revokedAt: '2026-12-12T19:00:00.000Z' }), link('5', { how: 'rescue', madeBy: null, label: '' })];

function ui(over: Partial<HostUi> = {}): HostUi {
  return { tab: 'more', podId: null, sheet: null, addName: '', cubeName: '', picked: [], ballot: null, startTimer: false, hidden: [], note: null, report: [], wake: false, linkState: 'live', ...over };
}

type Over = { from?: string; links?: Link[]; hostId?: string; ui?: Partial<HostUi>; newLink?: string | null; hostLink?: string | null };

function snapOf(over: Over = {}): Snapshot {
  const snap = structuredClone(moment(over.from ?? 'lobby').views.host) as Snapshot;
  if (snap.host !== null) {
    const links = over.links ?? SOME;
    const hostId = over.hostId ?? '1';
    snap.host = { ...snap.host, links, hostId, role: links.find((item) => item.id === hostId)?.role ?? 'host' };
  }
  return snap;
}

function modelOf(snapshot: Snapshot | null, over: Over = {}): HostModel {
  const nowMs = snapshot === null ? 1_800_000_000_000 : Date.parse(snapshot.now);
  return {
    snapshot,
    ui: ui({ linkState: snapshot?.host ? 'live' : 'dead', ...over.ui }),
    net: { conn: 'ok', lastGoodAt: nowMs - 3000 },
    pending: [],
    offsetMs: 0,
    nowMs,
    origin: ORIGIN,
    preview: null,
    lasting: true,
    library: null,
    hostLink: over.hostLink ?? null,
    newLink: over.newLink ?? null,
  };
}

function cxOf(over: Over = {}): HostCx {
  const snap = snapOf(over);
  const model = modelOf(snap, over);
  assert.ok(snap.host !== null);
  const names = namesOf(snap);
  const items = attention(snap, names, model.nowMs, []);
  return {
    model,
    snap,
    host: snap.host,
    names,
    live: snap.draft.status === 'live',
    items,
    card: hostNow(snap, names, items, model.nowMs),
    pods: snap.pods.map((pod) => podNow(pod, model.nowMs)),
    me: snap.me?.playerId ?? null,
    seatsOut: snap.pods.length > 0,
  };
}

const text = (part: Safe | null): string => (part === null ? '' : plain(part));
const acts = (part: Safe | null): string[] => [...(part?.html ?? '').matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);
const fields = (part: Safe | null): string[] => [...(part?.html ?? '').matchAll(/data-field="([^"]+)"/g)].map((m) => m[1]);
const holders = (part: Safe | null): string[] => [...(part?.html ?? '').matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]);

/** Reads one piece of markup back and holds it to the rules of the host page. `hostile` skips the house-style text rules. */
function check(part: Safe | null, where: string, hostile = false): void {
  if (part === null) return;
  const markup = part.html;
  assert.ok(!markup.includes(POISON_MARK), `${where}: a hostile string came through whole`);
  assert.ok(!markup.includes('[object Object]') && !/\bundefined\b|\bNaN\b/.test(markup), `${where}: a value that is not text`);
  for (const match of markup.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|[^">])*)>/g)) {
    const [, tag, rest] = match;
    assert.ok(TAGS.has(tag), `${where}: tag <${tag}> is not one these views write`);
    const bare = rest.replace(/"[^"]*"/g, '""');
    assert.ok(!/\sstyle\s*=/i.test(bare), `${where}: a style attribute in <${tag}>`);
    assert.ok(!/\son[a-z]+\s*=/i.test(bare), `${where}: an event attribute in <${tag}>`);
    assert.ok(!/=\s*[^"\s]/.test(bare), `${where}: an unquoted attribute value in <${tag}${rest}>`);
    assert.ok(!/\sname\s*=/i.test(bare), `${where}: a name attribute in <${tag}>`);
  }
  assert.ok(!/[<>]/.test(markup.replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:"[^"]*"|[^">])*>/g, '')), `${where}: a stray angle bracket`);
  for (const button of markup.matchAll(/<button\b((?:"[^"]*"|[^">])*)>([\s\S]*?)<\/button>/g)) {
    assert.ok(button[2].replace(/<[^>]*>/g, '').trim() !== '', `${where}: a button with no words`);
    assert.ok(/\stype="button"/.test(button[1]), `${where}: a button with no type`);
    const act = /\sdata-act="([^"]*)"/.exec(button[1]);
    assert.ok(act !== null && ACTS.has(act[1]) && LINK_ACTS.has(act[1]), `${where}: a button with an act this lane does not draw (${act?.[1] ?? 'none'})`);
  }
  for (const input of markup.matchAll(/<input\b((?:"[^"]*"|[^">])*)>/g)) {
    const id = /\sid="([^"]+)"/.exec(input[1]);
    assert.ok(id !== null && markup.includes(`<label class="dr-label" for="${id[1]}">`), `${where}: a field with no label`);
    const field = /\sdata-field="([^"]+)"/.exec(input[1])?.[1] ?? null;
    if (field !== null) assert.ok(FIELDS.has(field), `${where}: field ${field} is not a form field`);
    else assert.ok(/\sdata-host-key(\s|$)/.test(input[1]) || /\sreadonly(\s|$)/.test(input[1]), `${where}: a field the controller does not know`);
    for (const describes of /\saria-describedby="([^"]+)"/.exec(input[1])?.[1].split(' ') ?? []) assert.ok(markup.includes(`id="${describes}"`), `${where}: ${describes} is not in the part`);
  }
  const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, `${where}: an id twice`);
  assert.ok(!/\shref=/.test(markup), `${where}: these views draw no link element`);
  assert.ok(!/[#?&][a-z]=[A-Za-z0-9_-]{20,}/.test(markup.replace(/<p class="dr-h-link">[^<]*<\/p>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '')), `${where}: a secret in an address outside the link line`);
  if (!hostile) {
    const said = plain(part);
    assert.ok(!DASH.test(said), `${where}: a dash in the text`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(said.replace(/theludarium\.com\/cube-commonwealth\/\S*/g, '')), `${where}: a lowercase Cube word`);
    assert.ok(!/\b(flight|ballot|stage[ds]?|proposal)\b/i.test(said), `${where}: a code word on the page`);
    assert.ok(!/\bthe host\b/i.test(said.split(L.rescueOpen).join(' ')), `${where}: "the host" in the text`);
  }
}

/** A sheet body: one default focus, and a way back. */
function checkSheet(part: Safe | null, where: string, hostile = false): void {
  assert.ok(part !== null, `${where}: drawn`);
  check(part, where, hostile);
  assert.equal([...part.html.matchAll(/\sautofocus(?=[\s>])/g)].length, 1, `${where}: one default focus`);
  assert.ok(acts(part).includes(HOST_ACT.closeSheet), `${where}: a way back`);
  assert.match(part.html, /<h3 class="dr-h-sheet__head">/, `${where}: a head`);
}

const focused = (part: Safe | null): string => /<button\b[^>]*data-act="([^"]+)"[^>]*\sautofocus>/.exec(part?.html ?? '')?.[1] ?? '';

// ---------- the More tab: links ----------

test('the links card shows the link room and every link with how it was made', () => {
  const cx = cxOf();
  const part = linksSection(cx);
  check(part, 'links');
  const said = text(part);
  assert.match(said, /3 of 6 co-host links in use, 5 of 20 links made/);
  assert.equal([...part.html.matchAll(/<li class="dr-h-links-row/g)].length, 5);
  assert.match(said, new RegExp(`${L.mainLink} ${L.howCreate}, ${dayTimeText(Date.parse(MADE))} ${L.thisDevice}`));
  assert.match(said, new RegExp(`Fen at pod 2 ${L.howCohost}, made ${dayTimeText(Date.parse(MADE))}`));
  assert.match(said, new RegExp(`Co-host 4 ${L.howCohost}, made [^.]*? ${L.turnedOff}`));
  assert.match(said, new RegExp(`${L.unnamed} ${L.howRescue}, made`), 'a link with no label still has a name');
  assert.match(part.html, /<li class="dr-h-links-row dr-h-links-row--off">/);
  assert.match(said, /Write the door code on the table sign\. A take-over needs it\./);
});

test('Turn off shows only on links the main host may turn off', () => {
  const part = linksSection(cxOf());
  const off = [...part.html.matchAll(/data-act="revoke" data-id="([^"]+)" aria-label="([^"]+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(off, [['2', `${L.turnOff}: Fen at pod 2`], ['3', `${L.turnOff}: Co-host 3`], ['5', `${L.turnOff}: ${L.unnamed}`]], 'not the link in use, not a link that is off');
  assert.deepEqual(acts(part).filter((act) => act !== HOST_ACT.revoke), [HOST_ACT.cohostOpen]);
});

test('a co-host sees no Turn off and no Delete', () => {
  const cx = cxOf({ hostId: '2' });
  assert.equal(cx.host.role, 'cohost');
  const links = linksSection(cx);
  const settings = settingsSection(cx);
  check(links, 'co-host links');
  check(settings, 'co-host settings');
  assert.ok(!acts(links).includes(HOST_ACT.revoke));
  assert.ok(acts(links).includes(HOST_ACT.cohostOpen), 'a co-host may make a link');
  assert.ok(!acts(settings).includes(HOST_ACT.deleteDraft));
  assert.ok(!text(settings).includes(L.deleteDraft) && !text(settings).includes(L.deleteNot));
  assert.match(text(links), new RegExp(`Fen at pod 2 [^.]*? ${L.thisDevice}`));
  // The revoke sheet, reached some other way, has no button that sends.
  const sheet = linksSheet(cx, { kind: 'revoke', hostId: '3' });
  checkSheet(sheet, 'co-host revoke');
  assert.deepEqual(acts(sheet), [HOST_ACT.closeSheet]);
  assert.match(text(sheet), new RegExp(L.revokeNotMain));
  assert.equal(linksConfirm(cx, HOST_ACT.deleteDraftYes, {})?.yes, L.deleteYes, 'the words exist; the server refuses the act');
});

test('a full link room offers no new link, and a closed draft offers none either', () => {
  const six = [MAIN, ...[2, 3, 4, 5, 6, 7].map((n) => link(String(n)))];
  const full = linksSection(cxOf({ links: six }));
  check(full, 'full');
  assert.ok(!acts(full).includes(HOST_ACT.cohostOpen));
  assert.match(text(full), new RegExp(L.roomFullMain));
  assert.match(text(linksSection(cxOf({ links: six, hostId: '2' }))), new RegExp(`${L.roomFull}(?! Turn)`));
  const closed = linksSection(cxOf({ from: 'closed' }));
  check(closed, 'closed');
  assert.ok(!acts(closed).includes(HOST_ACT.cohostOpen));
  assert.ok(!text(closed).includes(L.doorSign));
  assert.match(text(closed), /links made/);
});

// ---------- the More tab: settings ----------

test('the settings card shows the title, round length and close time, with the ways to change them', () => {
  const cx = cxOf({ links: [MAIN] });
  const part = settingsSection(cx);
  check(part, 'settings');
  const said = text(part);
  assert.match(said, new RegExp(`${L.title} ${cx.snap.draft.title}`));
  assert.match(said, new RegExp(`${L.minutes} ${cx.snap.draft.roundMinutes} minutes`));
  assert.match(said, new RegExp(`${L.closes} ${dayTimeText(Date.parse(cx.snap.draft.closesAt))}`));
  const choices = closeChoices(cx.snap, cx.model.nowMs);
  assert.equal(choices.length, 3);
  assert.deepEqual([...part!.html.matchAll(/data-act="close-later" data-value="([^"]+)"/g)].map((m) => m[1]), choices.map((choice) => choice.value));
  for (const choice of choices) assert.ok(said.includes(choice.label));
  assert.deepEqual(acts(part), [HOST_ACT.settingsOpen, HOST_ACT.closeLater, HOST_ACT.closeLater, HOST_ACT.closeLater, HOST_ACT.deleteDraft]);
  assert.ok(!part!.html.includes('closesAt') && !/data-value="20\d\d-/.test(part!.html), 'the button names a choice, not a time');
});

test('Delete shows only while the main host may delete', () => {
  assert.ok(acts(settingsSection(cxOf())).includes(HOST_ACT.deleteDraft));
  const seated = settingsSection(cxOf({ from: 'seated' }));
  check(seated, 'seated settings');
  assert.ok(!acts(seated).includes(HOST_ACT.deleteDraft));
  assert.match(text(seated), new RegExp(L.deleteNot));
  assert.equal(settingsSection(cxOf({ from: 'closed' })), null, 'nothing can change on a closed draft');
});

test('a draft at its latest close says so and offers no later time', () => {
  const cx = cxOf();
  cx.snap.draft.closesAt = new Date(Date.parse(MADE) + DRAFT_LIMITS.closeHours.cap * 3_600_000).toISOString();
  const part = settingsSection(cx);
  check(part, 'at the cap');
  assert.ok(!acts(part).includes(HOST_ACT.closeLater));
  assert.match(text(part), new RegExp(L.laterNone));
});

// ---------- sheets ----------

test('the co-host sheet holds its form part and one button that makes the link', () => {
  const cx = cxOf({ ui: { sheet: { kind: 'cohost' }, form: { cohostLabel: 'Co-host 5' } } });
  const sheet = linksSheet(cx, { kind: 'cohost' });
  checkSheet(sheet, 'cohost');
  assert.deepEqual(acts(sheet), [HOST_ACT.cohostMake, HOST_ACT.closeSheet]);
  assert.deepEqual(holders(sheet), ['sheet.form']);
  assert.deepEqual(fields(sheet), [], 'the field is in the nested part, not in the sheet');
  assert.match(text(sheet), /3 of 6 co-host links in use/);
  const form = linksForm(cx.model);
  check(form, 'cohost form');
  assert.deepEqual(fields(form), ['cohostLabel']);
  assert.match(form!.html, /data-field="cohostLabel" value="Co-host 5" maxlength="40"/);
  assert.deepEqual(holders(form), []);
});

test('the co-host sheet has no make button when the room filled up or the draft closed', () => {
  const six = [MAIN, ...[2, 3, 4, 5, 6, 7].map((n) => link(String(n)))];
  const full = linksSheet(cxOf({ links: six }), { kind: 'cohost' });
  checkSheet(full, 'cohost full');
  assert.deepEqual(acts(full), [HOST_ACT.closeSheet]);
  assert.deepEqual(holders(full), []);
  const closed = linksSheet(cxOf({ from: 'closed' }), { kind: 'cohost' });
  checkSheet(closed, 'cohost closed');
  assert.deepEqual(acts(closed), [HOST_ACT.closeSheet]);
  assert.match(text(closed), new RegExp(L.cohostClosed));
});

test('the new link sheet shows the link once, with Copy, Share and a QR code', () => {
  const made = hostLink(ORIGIN, 'PVKFSXRVK5', TOKEN);
  const cx = cxOf({ ui: { sheet: { kind: 'new-link', label: 'Fen at pod 2' } }, newLink: made });
  const sheet = linksSheet(cx, { kind: 'new-link', label: 'Fen at pod 2' });
  checkSheet(sheet, 'new-link');
  assert.deepEqual(acts(sheet), [HOST_ACT.copyNewLink, HOST_ACT.shareNewLink, HOST_ACT.closeSheet]);
  assert.equal(focused(sheet), HOST_ACT.copyNewLink);
  assert.match(text(sheet), /This is the only time this link is shown\./);
  assert.match(text(sheet), /Fen at pod 2/);
  assert.equal(sheet!.html.split(TOKEN).length - 1, 1, 'the link is written once, as text');
  assert.ok(sheet!.html.includes(`<p class="dr-h-link">${made.replace(/&/g, '&amp;')}</p>`));
  assert.match(sheet!.html, /<figure class="dr-pod-qr">[\s\S]*<svg/);
  assert.equal(linksForm(cx.model), null);
});

test('the new link sheet draws no link when the model holds none', () => {
  const cx = cxOf({ ui: { sheet: { kind: 'new-link', label: 'Co-host 2' } }, newLink: null });
  const sheet = linksSheet(cx, { kind: 'new-link', label: 'Co-host 2' });
  checkSheet(sheet, 'new-link gone');
  assert.deepEqual(acts(sheet), [HOST_ACT.closeSheet]);
  assert.ok(!sheet!.html.includes('dr-h-link"') && !sheet!.html.includes('<svg'));
  assert.match(text(sheet), new RegExp(L.newGone));
});

test('the turn off sheet lists every link that goes, and the safe choice has the focus', () => {
  const cx = cxOf();
  const sheet = linksSheet(cx, { kind: 'revoke', hostId: '2' });
  checkSheet(sheet, 'revoke');
  assert.deepEqual(acts(sheet), [HOST_ACT.closeSheet, HOST_ACT.revokeYes]);
  assert.equal(focused(sheet), HOST_ACT.closeSheet);
  assert.match(sheet!.html, /data-act="revoke-yes" data-id="2"/);
  const said = text(sheet);
  assert.match(said, /Fen at pod 2 .* Co-host 3 /);
  assert.equal([...sheet!.html.matchAll(/<li class="dr-h-links-row">/g)].length, 2);
  assert.match(said, /These stop working at once\./);
  assert.match(said, new RegExp(L.revokeAlso));
  const one = linksSheet(cx, { kind: 'revoke', hostId: '5' });
  checkSheet(one, 'revoke one');
  assert.match(text(one), /This link stops working at once\./);
  assert.ok(!text(one).includes(L.revokeAlso));
});

test('the turn off sheet only offers the way out for a link that cannot be turned off', () => {
  const cx = cxOf();
  const cases: [string, string][] = [
    ['1', HOST_PAGE_MESSAGES['own-link']],
    ['4', L.revokeOff],
    ['99', L.revokeGone],
  ];
  for (const [hostId, why] of cases) {
    const sheet = linksSheet(cx, { kind: 'revoke', hostId });
    checkSheet(sheet, `revoke ${hostId}`);
    assert.deepEqual(acts(sheet), [HOST_ACT.closeSheet]);
    assert.ok(text(sheet).includes(why), `${hostId}: ${text(sheet)}`);
  }
});

test('the settings sheet holds its form part, Save, and a way back with the focus', () => {
  const cx = cxOf({ ui: { sheet: { kind: 'settings' }, form: { setTitle: 'Thicket night', setMinutes: '45' } } });
  const sheet = linksSheet(cx, { kind: 'settings' });
  checkSheet(sheet, 'settings sheet');
  assert.deepEqual(acts(sheet), [HOST_ACT.settingsSave, HOST_ACT.closeSheet]);
  assert.equal(focused(sheet), HOST_ACT.closeSheet);
  assert.deepEqual(holders(sheet), ['sheet.form']);
  const form = linksForm(cx.model);
  check(form, 'settings form');
  assert.deepEqual(fields(form), ['setTitle', 'setMinutes']);
  assert.match(form!.html, /data-field="setTitle" value="Thicket night" maxlength="80"/);
  assert.match(form!.html, /data-field="setMinutes" value="45" maxlength="3" inputmode="numeric"/);
  const closed = linksSheet(cxOf({ from: 'closed' }), { kind: 'settings' });
  checkSheet(closed, 'settings closed');
  assert.deepEqual(acts(closed), [HOST_ACT.closeSheet]);
});

test('the save link sheet shows this device\'s link with the M1 Copy and Share', () => {
  const mine = hostLink(ORIGIN, 'PVKFSXRVK5', OTHER_TOKEN);
  const cx = cxOf({ hostId: '5', ui: { sheet: { kind: 'save-link' } }, hostLink: mine });
  const sheet = linksSheet(cx, { kind: 'save-link' });
  checkSheet(sheet, 'save-link');
  assert.deepEqual(acts(sheet), [HOST_ACT.copyLink, HOST_ACT.shareLink, HOST_ACT.closeSheet]);
  assert.equal(focused(sheet), HOST_ACT.copyLink);
  const said = text(sheet);
  assert.match(said, /Save your host link/);
  assert.match(said, /This link cannot close the draft\./);
  assert.equal(sheet!.html.split(OTHER_TOKEN).length - 1, 1);
  assert.match(sheet!.html, /<svg/);
  // The main host's own link can close the draft, so the line is left out.
  assert.ok(!text(linksSheet(cxOf({ hostLink: mine }), { kind: 'save-link' })).includes(L.saveRole));
  const none = linksSheet(cxOf({ hostLink: null }), { kind: 'save-link' });
  checkSheet(none, 'save-link none');
  assert.deepEqual(acts(none), [HOST_ACT.closeSheet]);
});

test('a sheet of another lane is not this lane\'s to draw', () => {
  const cx = cxOf();
  const others: HostSheet[] = [{ kind: 'link' }, { kind: 'scan' }, { kind: 'close', open: [] }, { kind: 'confirm', act: HOST_ACT.deleteDraftYes, args: {} }, { kind: 'rename', playerId: 'p1' }, { kind: 'reseat', podId: '1' }];
  for (const sheet of others) {
    assert.equal(linksSheet(cx, sheet), null, sheet.kind);
    assert.equal(linksForm({ ...cx.model, ui: { ...cx.model.ui, sheet, form: { cohostLabel: 'x', setTitle: 'y' } } }), null, sheet.kind);
  }
  assert.equal(linksForm(cx.model), null, 'no sheet');
});

// ---------- the form parts read UI state only ----------

test('the field parts do not change when only the snapshot changes', () => {
  const uiCohost: Partial<HostUi> = { sheet: { kind: 'cohost' }, form: { cohostLabel: 'Kestrel' }, formError: { field: 'cohostLabel', words: 'Keep the label to one line of up to 40 characters.' } };
  const uiSettings: Partial<HostUi> = { sheet: { kind: 'settings' }, form: { setTitle: 'Saltmarsh', setMinutes: '55' } };
  const uiRescue: Partial<HostUi> = { rescue: true, form: { rescueCode: 'K7M2Q', rescueLabel: 'Rook', takeCode: 'BCDFG' } };
  const snaps = ['lobby', 'rankings-in', 'seated', 'three-pods', 'closed'].map((name) => moment(name).views.host);
  for (const each of [uiCohost, uiSettings]) {
    const drawn = snaps.map((snap) => linksForm(modelOf(snap, { ui: each }))?.html);
    assert.ok(drawn[0] !== undefined && drawn[0] !== '');
    for (const markup of drawn) assert.equal(markup, drawn[0]);
  }
  const all = [...snaps, moment('lobby').views.stranger, moment('frozen').views.host, null];
  for (const part of [rescueFormPart, rescueKeyPart, takeOverPart, takeOverCard] as const) {
    const drawn = all.map((snap) => part(modelOf(snap, { ui: uiRescue }))?.html);
    assert.ok(drawn[0] !== undefined && drawn[0] !== '');
    for (const markup of drawn) assert.equal(markup, drawn[0], part.name);
  }
  for (const live of [true, false]) {
    for (const rescue of [true, false]) {
      const drawn = all.map((snap) => rescueCard(modelOf(snap, { ui: { rescue } }), { live })?.html ?? null);
      for (const markup of drawn) assert.equal(markup, drawn[0]);
    }
  }
});

test('a refused field shows its words under the field, tied to it', () => {
  const words = 'Rounds can be 10 to 120 minutes long.';
  const form = linksForm(modelOf(snapOf(), { ui: { sheet: { kind: 'settings' }, form: { setTitle: 'Thicket', setMinutes: '500' }, formError: { field: 'setMinutes', words } } }));
  check(form, 'refused minutes');
  assert.match(form!.html, /id="dr-h-links-minutes"[^>]*aria-describedby="dr-h-links-minutes-hint dr-h-links-minutes-error" aria-invalid="true"/);
  assert.match(form!.html, new RegExp(`<p class="dr-error" id="dr-h-links-minutes-error">${words}</p>`));
  assert.ok(!/id="dr-h-links-title"[^>]*aria-invalid/.test(form!.html));
  // Words for no field of the form, such as a refused close time, go above the fields.
  const general = linksForm(modelOf(snapOf(), { ui: { sheet: { kind: 'settings' }, form: {}, formError: { field: 'closes', words: HOST_PAGE_MESSAGES.closes } } }));
  check(general, 'refused close');
  assert.match(general!.html, /<p class="dr-error dr-h-links-refused">/);
  assert.ok(text(general).startsWith(HOST_PAGE_MESSAGES.closes));
  const label = linksForm(modelOf(snapOf(), { ui: { sheet: { kind: 'cohost' }, form: { cohostLabel: '' }, formError: { field: 'links', words: HOST_PAGE_MESSAGES.links } } }));
  assert.ok(text(label).startsWith(HOST_PAGE_MESSAGES.links));
});

// ---------- the delete confirm ----------

test('the delete confirm says everything goes and cannot be undone', () => {
  const cx = cxOf({ from: 'rankings-in' });
  const words = linksConfirm(cx, HOST_ACT.deleteDraftYes, {});
  assert.ok(words !== null);
  assert.equal(words.head, L.deleteHead);
  assert.equal(words.yes, L.deleteYes);
  assert.match(words.body, /Everything in the draft goes/);
  assert.match(words.body, /This cannot be undone\./);
  assert.match(words.body, new RegExp(`${cx.snap.players.length} players are in it now\\.`));
  for (const line of Object.values(words)) assert.ok(!DASH.test(line) && !/\bthe host\b/i.test(line));
  for (const act of Object.values(HOST_ACT)) if (act !== HOST_ACT.deleteDraftYes) assert.equal(linksConfirm(cx, act, {}), null, act);
});

// ---------- the take-over forms ----------

test('a lost screen offers the take-over only while the draft is live', () => {
  const shut = modelOf(moment('lobby').views.stranger, { ui: { rescue: false } });
  const open = modelOf(moment('lobby').views.stranger, { ui: { rescue: true } });
  assert.equal(rescueCard(shut, { live: false }), null);
  assert.equal(rescueCard(open, { live: false }), null);
  const offer = rescueCard(shut, { live: true });
  check(offer, 'rescue button');
  assert.deepEqual(acts(offer), [HOST_ACT.rescueOpen]);
  assert.equal(text(offer), 'Take over with the host key');
  assert.deepEqual(holders(offer), []);
  assert.equal(rescueFormPart(shut), null);
  assert.equal(rescueKeyPart(shut), null);
  assert.equal(rescueKeyPart(modelOf(null)), null);
});

test('the open take-over card says where the door code is and holds both parts and the button', () => {
  const model = modelOf(moment('lobby').views.stranger, { ui: { rescue: true, form: { rescueCode: 'k7m 2q' } } });
  const card = rescueCard(model, { live: true });
  check(card, 'rescue card');
  assert.deepEqual(holders(card), ['lost.rescue', 'lost.key']);
  assert.deepEqual(acts(card), [HOST_ACT.rescue]);
  assert.deepEqual(fields(card), []);
  assert.match(text(card), /on the big screen, on the printed door sign, or on a co-host's Door tab/);
  const form = rescueFormPart(model);
  check(form, 'rescue form');
  assert.deepEqual(fields(form), ['rescueCode', 'rescueLabel']);
  assert.match(form!.html, /data-field="rescueCode" value="k7m 2q" maxlength="12" autocapitalize="characters"/);
  assert.match(form!.html, /data-field="rescueLabel" value="" maxlength="40"/);
  assert.deepEqual(acts(form), []);
  // All three together have no id twice.
  const ids = [...`${card!.html}${form!.html}${rescueKeyPart(model)!.html}`.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test('the host key part is the same markup for any model, with no value and no field name', () => {
  const key = rescueKeyPart(modelOf(moment('lobby').views.stranger, { ui: { rescue: true } }));
  assert.ok(key !== null);
  check(key, 'key part');
  const others = [
    modelOf(null, { ui: { rescue: true, note: 'Something', form: { rescueCode: 'ABCDE', rescueLabel: 'Sorrel' }, formError: { field: 'key', words: 'That host key is not right.' } } }),
    modelOf(snapOf({ from: 'three-pods' }), { ui: { rescue: true, sheet: { kind: 'save-link' } }, hostLink: hostLink(ORIGIN, 'PVKFSXRVK5', OTHER_TOKEN), newLink: hostLink(ORIGIN, 'PVKFSXRVK5', TOKEN) }),
    modelOf(moment('closed').views.host, { ui: { rescue: true, formError: { field: 'rescueCode', words: 'no' } } }),
  ];
  for (const model of others) assert.equal(rescueKeyPart(model)?.html, key.html);
  assert.equal(rescueKeyPart(others[0]), key, 'one constant value');
  const input = /<input\b[^>]*type="password"[^>]*>/.exec(key.html)?.[0] ?? '';
  assert.match(input, /\sdata-host-key(\s|\/)/);
  assert.match(input, /autocomplete="current-password"/);
  assert.ok(!/\svalue=/.test(input), 'no value');
  assert.ok(!/data-field=/.test(key.html), 'no data-field anywhere in the part');
  assert.ok(!/data-act=/.test(key.html));
  assert.match(key.html, /<input id="dr-h-links-user"[^>]*autocomplete="username"[^>]*readonly tabindex="-1"/);
  assert.equal([...key.html.matchAll(/<input\b/g)].length, 2);
});

test('a refused take-over shows its words in the form part, never in the key part', () => {
  const at = (field: string, words: string): HostModel => modelOf(moment('lobby').views.stranger, { ui: { rescue: true, form: { rescueCode: 'ABCDE' }, formError: { field, words } } });
  const code = rescueFormPart(at('rescueCode', 'That door code is not the one for this draft.'));
  check(code, 'refused code');
  assert.match(code!.html, /id="dr-h-links-code"[^>]*aria-invalid="true"/);
  assert.match(code!.html, /<p class="dr-error" id="dr-h-links-code-error">That door code is not the one for this draft\.<\/p>/);
  const key = rescueFormPart(at('key', 'That host key is not right.'));
  check(key, 'refused key');
  assert.match(text(key), /Host key: That host key is not right\.$/);
  assert.ok(!/id="dr-h-links-code"[^>]*aria-invalid/.test(key!.html));
  const above = rescueFormPart(at('form', 'This draft is closed. A take-over needs a live door.'));
  check(above, 'refused form');
  assert.ok(text(above).startsWith('This draft is closed. A take-over needs a live door.'));
});

test('the screen with no draft offers Take over a draft with a door code box', () => {
  const model = modelOf(null, { ui: { form: { takeCode: 'bcd' } } });
  const card = takeOverCard(model);
  check(card, 'take card');
  assert.deepEqual(holders(card), ['lost.take']);
  assert.deepEqual(acts(card), []);
  assert.match(text(card), /^Take over a draft /);
  const part = takeOverPart(model);
  check(part, 'take part');
  assert.deepEqual(fields(part), ['takeCode']);
  assert.deepEqual(acts(part), [HOST_ACT.takeOver]);
  assert.match(part.html, /data-field="takeCode" value="bcd" maxlength="12" autocapitalize="characters"/);
  const refused = takeOverPart(modelOf(null, { ui: { form: { takeCode: 'ZZZZZ' }, formError: { field: 'takeCode', words: HOST_PAGE_MESSAGES.door } } }));
  check(refused, 'take refused');
  assert.match(refused.html, /aria-invalid="true"/);
  assert.ok(text(refused).includes(HOST_PAGE_MESSAGES.door));
  // The rescue code is a different field: the two forms never share what was typed.
  assert.ok(!takeOverPart(modelOf(null, { ui: { form: { rescueCode: 'QQQQQ' } } })).html.includes('QQQQQ'));
});

// ---------- secrets and hostile text ----------

test('a host link is in no markup but its own sheet', () => {
  const made = hostLink(ORIGIN, 'PVKFSXRVK5', TOKEN);
  const mine = hostLink(ORIGIN, 'PVKFSXRVK5', OTHER_TOKEN);
  const sheets: HostSheet[] = [{ kind: 'cohost' }, { kind: 'new-link', label: 'Co-host 2' }, { kind: 'revoke', hostId: '2' }, { kind: 'settings' }, { kind: 'save-link' }];
  for (const sheet of sheets) {
    const cx = cxOf({ ui: { sheet, rescue: true, form: { cohostLabel: 'Co-host 2', setTitle: 'Night', setMinutes: '50', rescueCode: 'ABCDE', takeCode: 'ABCDE' } }, newLink: made, hostLink: mine });
    const drawn: [string, Safe | null][] = [
      ['links', linksSection(cx)],
      ['settings', settingsSection(cx)],
      ['sheet', linksSheet(cx, sheet)],
      ['form', linksForm(cx.model)],
      ['rescue card', rescueCard(cx.model, { live: true })],
      ['rescue form', rescueFormPart(cx.model)],
      ['key', rescueKeyPart(cx.model)],
      ['take card', takeOverCard(cx.model)],
      ['take', takeOverPart(cx.model)],
    ];
    for (const [name, part] of drawn) {
      const markup = part?.html ?? '';
      assert.equal(markup.includes(TOKEN), name === 'sheet' && sheet.kind === 'new-link', `${sheet.kind} ${name}: the new link's token`);
      assert.equal(markup.includes(OTHER_TOKEN), name === 'sheet' && sheet.kind === 'save-link', `${sheet.kind} ${name}: this device's token`);
      const door = cx.host.door;
      if (door.key !== null) assert.ok(!markup.includes(door.key), `${sheet.kind} ${name}: the door key`);
      if (door.code !== null) assert.ok(!markup.includes(`>${door.code}<`) && !markup.includes(`"${door.code}"`), `${sheet.kind} ${name}: the door code`);
    }
    const confirm = linksConfirm(cx, HOST_ACT.deleteDraftYes, {});
    assert.ok(!JSON.stringify(confirm).includes(TOKEN) && !JSON.stringify(confirm).includes(OTHER_TOKEN));
  }
});

test('poisoned labels, titles and typed text stay escaped', () => {
  const bad = (word: string): string => `${POISON_MARK}${word}`;
  const links = [MAIN, link('2', { label: bad('Fen') }), link('3', { label: bad('Rook'), madeBy: '2' }), link('4', { label: bad('Okafor'), revokedAt: MADE })];
  const form = { cohostLabel: bad('label'), setTitle: bad('title'), setMinutes: bad('50'), rescueCode: bad('CODE'), rescueLabel: bad('who'), takeCode: bad('TAKE') };
  const formError = { field: 'setTitle', words: bad('words') };
  const sheets: HostSheet[] = [{ kind: 'cohost' }, { kind: 'new-link', label: bad('Marisol') }, { kind: 'revoke', hostId: '2' }, { kind: 'revoke', hostId: bad('id') }, { kind: 'settings' }, { kind: 'save-link' }];
  for (const sheet of sheets) {
    const cx = cxOf({ links, ui: { sheet, rescue: true, form, formError }, newLink: `${hostLink(ORIGIN, 'PVKFSXRVK5', TOKEN)}${POISON_MARK}`, hostLink: `${hostLink(ORIGIN, 'PVKFSXRVK5', OTHER_TOKEN)}${POISON_MARK}` });
    cx.snap.draft.title = bad('Thursday');
    const parts: [string, Safe | null][] = [
      ['links', linksSection(cx)],
      ['settings', settingsSection(cx)],
      ['sheet', linksSheet(cx, sheet)],
      ['form', linksForm(cx.model)],
      ['rescue', rescueFormPart(cx.model)],
      ['take', takeOverPart(cx.model)],
    ];
    for (const [name, part] of parts) check(part, `poisoned ${sheet.kind} ${name}`, true);
    if (sheet.kind === 'revoke' && sheet.hostId === '2') assert.ok(text(linksSheet(cx, sheet)).includes(bad('Rook')), 'the label is still read as text');
    if (sheet.kind === 'new-link') assert.ok(text(linksSheet(cx, sheet)).includes(bad('Marisol')));
  }
  const cx = cxOf({ links });
  assert.ok(text(linksSection(cx)).includes(bad('Fen')));
  assert.ok(linksSection(cx).html.includes('aria-label="Turn off: &quot;&gt;&lt;script&gt;'), 'the label in an attribute is escaped too');
  cx.snap.draft.title = bad('Thursday');
  assert.ok(text(settingsSection(cx)).includes(bad('Thursday')));
});

test('the views hold up when the model leaves the M2 fields out', () => {
  const bare = modelOf(moment('lobby').views.host);
  delete bare.newLink;
  delete bare.hostLink;
  assert.equal(bare.ui.form, undefined);
  assert.equal(rescueCard(bare, { live: true })?.html.includes('rescue-open'), true);
  check(takeOverPart(bare), 'bare take');
  for (const kind of ['cohost', 'settings'] as const) {
    const form = linksForm({ ...bare, ui: { ...bare.ui, sheet: { kind } } });
    check(form, `bare ${kind}`);
    for (const value of form!.html.matchAll(/data-field="[^"]+" value="([^"]*)"/g)) assert.equal(value[1], '');
  }
  // A form object with odd keys is read by own keys only.
  const odd = linksForm({ ...bare, ui: { ...bare.ui, sheet: { kind: 'cohost' }, form: Object.create({ cohostLabel: 'from the prototype' }) } });
  assert.ok(!odd!.html.includes('from the prototype'));
});

test('every label is a plain sentence or name in the house style', () => {
  for (const [name, words] of Object.entries(L)) {
    assert.ok(words.length > 0, name);
    assert.ok(!DASH.test(words), `${name}: no dash`);
    assert.ok(!/(^|[^\w-])cubes?(?![\w-])/.test(words), `${name}: Cube takes a capital`);
    assert.ok(!/\bthe host\b/i.test(words.split(L.rescueOpen).join(' ')), `${name}: "the host"`);
    assert.ok(!/\b(flight|ballot|staged?|proposal|revoke[ds]?)\b/i.test(words), `${name}: a code word`);
  }
});
