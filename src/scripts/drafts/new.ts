// The create page entry and controller (lane G): the form that starts a Cube draft, the human check, the pending
// create and its retry, and the save-your-link step. The host key is read from its field at send and is never
// stored; the page holds it only in that field. A create is sent once per tap and never by itself, because the
// human check needs a new token each time. The pending create sits in tab storage without its two secrets, so a
// reload asks for the key again and sends the same ids. The host token never enters a URL on this path.
// The page asks the server once who may start a draft (GET /api/drafts): where anyone may, the key is optional;
// where no one may, it says so. With no answer it asks for the key, as it did before that read existed. The read
// is a hint: every create is still judged by the server, and its answer corrects the page.
// It imports the shared core for real, so the bundler keeps this entry in its own file and never inlines it into
// the page, where the Content Security Policy would block it (section 7.2).
// Spec: docs/drafts/PAGES.md sections 4.1, 6.4, 6.5, 7, 14 and 15.
import type { PublicCube } from '@/lib/cube-library';
import { NEW_ACT } from '@/lib/drafts/client/acts';
import type { NewAct } from '@/lib/drafts/client/acts';
import { createBody, storedCreate, withCreateSecrets } from '@/lib/drafts/client/actions';
import { DRAFTS_APP, PAGES } from '@/lib/drafts/client/app';
import type { NewModel, NewPick, Settled } from '@/lib/drafts/client/model';
import { NEW_ERROR, NEW_LABEL, renderNew } from '@/lib/drafts/client/render-new';
import { hostLink, routeHash } from '@/lib/drafts/client/route';
import { createDraft, loadCreateRule, loadLibrary } from '@/lib/drafts/client/runner';
import { openStore } from '@/lib/drafts/client/store';
import type { Setup, StorageLike, StoredWrite } from '@/lib/drafts/client/store';
import { isSlug, isToken } from '@/lib/drafts/codes';
import { TURNSTILE_SITE_KEY } from '@/lib/config';
import { DRAFT_LIMITS, DRAFT_MESSAGES } from '@/lib/drafts/shared';
import type { CreateBody } from '@/lib/drafts/shared';
import { cleanHandle, cleanText, handleKey } from '@/lib/drafts/validate';
import { alarm, copy, onAct, painter, say, share } from '@/scripts/drafts/dom';
import { browserDeps } from '@/scripts/drafts/net';

const A = NEW_ACT;
const L = NEW_LABEL;
const KNOWN: ReadonlySet<string> = new Set(Object.values(NEW_ACT));

/** A resend of the same ids is refused once the first try is this old (the server's retry window). */
const RETRY_WINDOW_MS = 15 * 60_000;

/** The Turnstile script, loaded by this entry only. The create page's own policy allows it; no other page may. */
const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
/** Cloudflare's always-pass test key, for every address but the live site, as on the other site forms. */
const TEST_SITE_KEY = '1x00000000000000000000AA';
/** The site's one public Turnstile key, shared with the other forms, so the two can never drift apart. */
const LIVE_SITE_KEY = TURNSTILE_SITE_KEY;
/** The server calls these addresses production and every other one a preview. */
const LIVE_HOSTS: readonly string[] = ['theludarium.com', 'www.theludarium.com'];
/** How long to wait for the Turnstile script before sending without it. */
const TURNSTILE_LOAD_MS = 4_000;
/** How long a person gets to finish a check that asks them to do something. */
const TURNSTILE_SOLVE_MS = 30_000;

/** The controller's own sentences. */
const SAID = {
  notSent: 'Not sent. Try again.',
  reloaded: 'The page reloaded before the draft was confirmed. Type the host key and try again.',
  /** The same line where the key is optional (`model.create` is `open`): the first try may have gone without one. */
  reloadedOpen: 'The page reloaded before the draft was confirmed. If you typed a host key, type it again. Then try again.',
  stray: 'The first try may have made a stray draft. It will be cleared away on its own. Start over to make a new one.',
  crossSite: 'That did not work. Reload and try again.',
  bug: 'That did not work. Nothing was changed.',
  noSetup: 'This device has no saved setup yet.',
  setupFilled: 'Filled from your last setup.',
  copied: 'Copied.',
  notCopied: 'Could not copy. Press and hold the link to copy it.',
  ready: 'Your draft is ready. Save your host link.',
  libraryGone: (names: readonly string[]): string =>
    names.length === 1 ? `${names[0]} is no longer in the Cube Library, so it is off the list. Add it by name, or pick another.` : `${names.join(', ')} are no longer in the Cube Library, so they are off the list. Add them by name, or pick others.`,
  added: (name: string, n: number): string => `${name} is Cube ${n}.`,
  removed: (name: string): string => `${name} is off the list.`,
  moved: (name: string, n: number): string => `${name} is now Cube ${n}.`,
  label: (title: string): string => (title === '' ? 'Start a draft' : `Start the draft ${title}`),
} as const;

/** The part of Cloudflare Turnstile this page uses. */
type Turnstile = {
  render(
    el: HTMLElement,
    options: { sitekey: string; appearance: 'interaction-only'; callback: (token: string) => void; 'error-callback': () => void; 'expired-callback': () => void },
  ): string | null | undefined;
  reset(id: string): void;
};
const turnstile = (): Turnstile | undefined => (window as unknown as { turnstile?: Turnstile }).turnstile;

function storageOf(kind: 'localStorage' | 'sessionStorage'): StorageLike | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A Library id as the Library route gives it: a short run of letters, digits, hyphens or underscores. */
const LIBRARY_ID = /^[A-Za-z0-9_-]{1,64}$/;

const pickKey = (pick: NewPick): string => ('libraryId' in pick ? `l:${pick.libraryId}` : `n:${handleKey(pick.name)}`);

/** A page served from this machine: a dev server, or a production build run locally (section 12.3). */
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

/**
 * The site key and the preview flag: from the page when its shell gives them, else worked out from the address.
 * On this machine the test key is used whatever the page says: a local production build carries the live key,
 * which the human check refuses for localhost, and the form would sit through its timeouts.
 */
function humanCheck(): { siteKey: string; preview: boolean } {
  if (LOCAL_HOSTS.includes(location.hostname)) return { siteKey: TEST_SITE_KEY, preview: true };
  const el = document.querySelector<HTMLElement>('[data-drafts-root] [data-site-key], [data-drafts-root][data-site-key], body[data-site-key]');
  if (el !== null && typeof el.dataset.siteKey === 'string') return { siteKey: el.dataset.siteKey, preview: el.dataset.preview === 'true' };
  const live = LIVE_HOSTS.includes(location.hostname);
  return { siteKey: live ? LIVE_SITE_KEY : TEST_SITE_KEY, preview: !live };
}

function start(root: HTMLElement): void {
  const store = openStore(storageOf('localStorage'), storageOf('sessionStorage'), () => Date.now());
  const deps = browserDeps();
  const paints = painter(root);
  const page = new AbortController();
  const check = humanCheck();
  // The last setup on this device: title, round length and Cube picks. The store checks it on the way in and out.
  const setup: Setup | null = store.setup();
  /** Whether "Use my last setup" has anything to fill. Looked up again after each save. */
  let hasSetup = store.hasSetup();

  const model: NewModel = {
    step: 'form',
    title: '',
    picks: [],
    search: '',
    typed: '',
    minutes: DRAFT_LIMITS.roundMinutes.default,
    practice: false,
    playing: false,
    handle: store.savedName() ?? '',
    closesAt: null,
    saved: false,
    errors: {},
    link: null,
    slug: null,
    library: null,
    recent: setup?.recent ?? [],
    siteKey: check.siteKey,
    preview: check.preview,
    trouble: null,
  };

  /** The create that has not been confirmed: its ids are drawn once and go again with every retry. */
  let pending: StoredWrite | null = store.creating();
  /** The human check: its widget, the element it was drawn in, and the token it gave. */
  const human = { id: null as string | null, slot: null as HTMLElement | null, token: null as string | null, failed: false, spent: false, since: Date.now(), timer: 0 };
  let wantFocus: string | null = null;

  const keyField = (): HTMLInputElement | null => root.querySelector<HTMLInputElement>('input[data-host-key]');

  // ---------- the paint ----------

  function paint(): void {
    // The key lives only in its field. A repaint of that part must not lose it before a retry.
    const typedKey = keyField()?.value ?? '';
    paints.paint(renderNew(model, { lastSetup: hasSetup }));
    const field = keyField();
    if (field !== null && typedKey !== '' && field.value === '') field.value = typedKey;
    document.title = model.step === 'save-link' ? `${L.saveHead} | ${DRAFTS_APP.shortName}` : `Start a Cube draft | ${DRAFTS_APP.shortName}`;
    mountTurnstile();
    if (wantFocus !== null) {
      const want = wantFocus;
      wantFocus = null;
      const target = want === 'host-key' ? keyField() : Array.from(root.querySelectorAll<HTMLElement>('[data-field]')).find((el) => el.dataset.field === want);
      target?.focus();
    }
  }

  function fail(code: string, words: string, focus: string | null = null): void {
    model.errors = { ...model.errors, [code]: words };
    if (focus !== null) wantFocus = focus;
    alarm(words);
  }

  // ---------- the human check ----------

  function loadTurnstile(): void {
    if (model.siteKey === '' || turnstile() !== undefined) return;
    for (const el of document.querySelectorAll<HTMLScriptElement>('script[src]')) if (el.src === TURNSTILE_SRC) return;
    const script = document.createElement('script');
    script.src = TURNSTILE_SRC;
    script.async = true;
    script.defer = true;
    document.head.append(script);
  }

  /** Keeps the widget in step with the form: there while its holder shows. Safe to call at any time. */
  function mountTurnstile(): void {
    const slot = root.querySelector<HTMLElement>('[data-turnstile]');
    if (slot === null || model.siteKey === '') {
      Object.assign(human, { id: null, slot: null, token: null });
      return;
    }
    const api = turnstile();
    if (api === undefined) {
      // The script loads on its own time. Look again for a few seconds, then go on without it.
      if (human.timer === 0 && Date.now() - human.since < TURNSTILE_LOAD_MS) {
        human.timer = window.setTimeout(() => {
          human.timer = 0;
          if (!page.signal.aborted) mountTurnstile();
        }, 250);
      }
      return;
    }
    try {
      if (human.slot === slot) {
        // A token works once. After a try that used it, or a check that failed, ask for a new one.
        if (model.step !== 'sending' && (human.spent || human.failed) && human.id !== null) {
          Object.assign(human, { token: null, failed: false, spent: false });
          api.reset(human.id);
        }
        return;
      }
      Object.assign(human, { slot, token: null, failed: false, spent: false });
      human.id =
        api.render(slot, {
          sitekey: model.siteKey,
          appearance: 'interaction-only',
          callback: (token) => {
            human.token = token;
          },
          'error-callback': () => {
            human.failed = true;
          },
          'expired-callback': () => {
            human.token = null;
          },
        }) ?? null;
      if (human.id === null) human.failed = true;
    } catch {
      human.failed = true;
    }
  }

  /** The token for this send, or null to send without one and let the server decide, as the calendar does. */
  function humanToken(): Promise<string | null> {
    if (model.siteKey === '') return Promise.resolve(null);
    const asked = Date.now();
    return new Promise((resolve) => {
      const look = (): void => {
        if (page.signal.aborted) return resolve(null);
        mountTurnstile();
        if (human.token !== null) {
          const token = human.token;
          Object.assign(human, { token: null, spent: true });
          return resolve(token);
        }
        const loading = turnstile() === undefined && Date.now() - human.since < TURNSTILE_LOAD_MS;
        const solving = turnstile() !== undefined && !human.failed && Date.now() - asked < TURNSTILE_SOLVE_MS;
        if (!loading && !solving) return resolve(null);
        window.setTimeout(look, 150);
      };
      look();
    });
  }

  // ---------- the setup this device remembers ----------

  function saveSetup(): void {
    const seen = new Set<string>();
    const recent: NewPick[] = [];
    for (const pick of [...model.picks, ...model.recent]) {
      if (!('libraryId' in pick) || seen.has(pick.libraryId)) continue;
      seen.add(pick.libraryId);
      recent.push(pick);
    }
    store.setSetup({
      title: cleanText(model.title, DRAFT_LIMITS.title) ?? '',
      minutes: Number.isInteger(model.minutes) ? model.minutes : DRAFT_LIMITS.roundMinutes.default,
      picks: model.picks,
      recent,
    });
    // What the store kept is what the page shows: it caps the list and drops anything that fails its check.
    model.recent = store.setup()?.recent ?? recent;
    hasSetup = store.hasSetup();
  }

  function useLastSetup(): void {
    const last = store.hasSetup() ? store.setup() : null;
    if (last === null) {
      // Cleared in another tab since this page drew the button.
      hasSetup = false;
      alarm(SAID.noSetup);
      model.errors = { ...model.errors, setup: SAID.noSetup };
      return;
    }
    forgetPending();
    model.title = last.title;
    model.minutes = last.minutes;
    model.picks = last.picks;
    model.recent = last.recent;
    model.errors = {};
    say(SAID.setupFilled);
  }

  // ---------- the Cube picks ----------

  /** A typed change to the form is a new create: the unconfirmed one is let go, with its ids (rule R3). */
  function forgetPending(): void {
    if (pending === null) return;
    pending = null;
    store.setCreating(null);
  }

  function addPick(pick: NewPick): boolean {
    if (model.picks.length >= DRAFT_LIMITS.cubes) {
      fail('cubes', L.full);
      return false;
    }
    const fold = handleKey(pick.name);
    if (model.picks.some((have) => pickKey(have) === pickKey(pick) || handleKey(have.name) === fold)) {
      fail('cube-twice', L.twice);
      return false;
    }
    forgetPending();
    model.picks = [...model.picks, pick];
    model.errors = {};
    say(SAID.added(pick.name, model.picks.length));
    return true;
  }

  function pickCube(id: string | undefined): void {
    if (typeof id !== 'string' || !LIBRARY_ID.test(id)) return;
    const cube: PublicCube | null = model.library?.get(id) ?? null;
    const before = model.recent.find((pick): pick is Extract<NewPick, { libraryId: string }> => 'libraryId' in pick && pick.libraryId === id) ?? null;
    const name = cleanText(cube?.name ?? before?.name, DRAFT_LIMITS.cubeName);
    if (name === null) return;
    const owner = cube !== null ? (cleanText(cube.owner, 80) ?? '') : (before?.owner ?? '');
    if (addPick({ libraryId: id, name, owner })) {
      model.search = '';
      wantFocus = 'search';
    }
  }

  function addByName(): void {
    const name = cleanText(model.typed, DRAFT_LIMITS.cubeName);
    if (name === null) {
      wantFocus = 'typed';
      return;
    }
    if (addPick({ name })) model.typed = '';
    wantFocus = 'typed';
  }

  function movePick(from: number, to: number): void {
    if (!Number.isInteger(from) || from < 0 || from >= model.picks.length || to < 0 || to >= model.picks.length) return;
    forgetPending();
    const picks = [...model.picks];
    [picks[from], picks[to]] = [picks[to], picks[from]];
    model.picks = picks;
    model.errors = {};
    say(SAID.moved(picks[to].name, to + 1));
  }

  function removePick(at: number): void {
    if (!Number.isInteger(at) || at < 0 || at >= model.picks.length) return;
    forgetPending();
    const gone = model.picks[at];
    model.picks = model.picks.filter((_, i) => i !== at);
    model.errors = {};
    say(SAID.removed(gone.name));
  }

  // ---------- sending ----------

  /** What the form itself can tell is wrong, before a human check is spent on it. True when nothing is. */
  function formOk(): boolean {
    const errors: Record<string, string> = {};
    let focus: string | null = null;
    if (model.picks.length === 0) {
      errors.cubes = L.needCube;
      focus = 'search';
    }
    const range = DRAFT_LIMITS.roundMinutes;
    if (!Number.isInteger(model.minutes) || model.minutes < range.min || model.minutes > range.max) {
      errors.minutes = DRAFT_MESSAGES.minutes;
      focus = focus ?? 'minutes';
    }
    if (model.playing && cleanHandle(model.handle) === null) {
      errors.name = DRAFT_MESSAGES.name;
      focus = focus ?? 'handle';
    }
    if (model.title.trim() !== '' && cleanText(model.title, DRAFT_LIMITS.title) === null) {
      errors.title = DRAFT_MESSAGES.title;
      focus = focus ?? 'title';
    }
    model.errors = errors;
    if (focus === null) return true;
    wantFocus = focus;
    alarm(Object.values(errors).join(' '));
    return false;
  }

  /** Sends one create: a new one from the form, or the unconfirmed one again with the same ids and fresh secrets. */
  async function send(again: boolean): Promise<void> {
    if (model.step !== 'form') return;
    // An unconfirmed create is still here, so nothing that would be sent has changed since it went out (every such
    // edit lets it go). Its first try may have landed: the same ids go again, and new ones are never drawn (R3).
    if (pending !== null) again = true;
    if (again && pending === null) again = false;
    if (again && pending !== null && Date.now() - pending.bornAt > RETRY_WINDOW_MS) {
      model.errors = { [NEW_ERROR.startOver]: SAID.stray };
      alarm(SAID.stray);
      paint();
      return;
    }
    if (!again && !formOk()) {
      paint();
      return;
    }
    model.errors = {};
    model.step = 'sending';
    paint();
    say(L.starting);

    const check = await humanToken();
    // Read at the last moment, from the field alone. It goes into the body and nowhere else.
    const hostKey = keyField()?.value ?? '';
    let body: CreateBody;
    if (again && pending !== null) {
      body = withCreateSecrets(pending, hostKey, check);
    } else {
      const handle = cleanHandle(model.handle) ?? '';
      body = createBody({ ...model, handle }, hostKey, check, deps.ids);
      pending = storedCreate(body, SAID.label(model.title.trim()), Date.now());
      store.setCreating(pending);
      saveSetup();
    }
    const settled = await createDraft(deps, body);
    after(settled, body, again);
  }

  function after(settled: Settled, body: CreateBody, again: boolean): void {
    model.step = 'form';
    human.spent = true;
    if (settled.ok) {
      const slug = settled.answer.draft.slug;
      if (!isSlug(slug) || !isToken(body.hostToken)) {
        model.errors = { [NEW_ERROR.retry]: SAID.notSent };
        alarm(SAID.notSent);
        paint();
        return;
      }
      // The token goes into storage under the slug, and from here on only into the link this page shows once.
      store.setHostToken(slug, body.hostToken);
      store.remember({ slug, title: settled.answer.draft.title, handle: body.host?.handle ?? null, host: true, status: settled.answer.draft.status, seenAt: Date.now() });
      if (body.host !== undefined && cleanHandle(body.host.handle) !== null) store.saveName(body.host.handle);
      pending = null;
      store.setCreating(null);
      const field = keyField();
      if (field !== null) field.value = '';
      model.slug = slug;
      model.link = hostLink(location.origin, slug, body.hostToken);
      model.saved = false;
      model.errors = {};
      model.step = 'save-link';
      paint();
      alarm(SAID.ready);
      window.scrollTo(0, 0);
      root.querySelector<HTMLElement>('main[tabindex]')?.focus({ preventScroll: true });
      return;
    }

    // No certain answer: the draft may or may not exist. The same ids go again on the next tap.
    if (settled.status === 0 || settled.error === 'unavailable') {
      model.errors = { [NEW_ERROR.retry]: settled.status === 0 ? SAID.notSent : settled.message };
      alarm(model.errors[NEW_ERROR.retry]);
      paint();
      return;
    }

    // A refusal is certain for this send: nothing was made by it, so the next try is a new create with new ids.
    // The one exception is a resend turned away at the door (the key, the human check, the hourly limit) before the
    // server looked for the first try, which may have landed. Its ids stay, so the right key finds that draft.
    const code = settled.error;
    const atTheDoor = code === 'host-key' || code === 'verify' || code === 'slow';
    if (!(again && atTheDoor)) {
      pending = null;
      store.setCreating(null);
    }
    switch (code) {
      case 'not-set-up':
      case 'preview':
        model.trouble = code;
        alarm(settled.message);
        break;
      case 'host-key':
        // A create with no key was turned away, so this site needs the key after all: the page stops calling it optional.
        if (body.hostKey === undefined) model.create = 'key';
        fail(code, settled.message, 'host-key');
        break;
      case 'creation-closed':
        // The form could not make a draft now whatever is typed, so it gives way to the closed card.
        model.create = 'closed';
        // Said in the card's own words, so the ear and the eye get one sentence.
        alarm(L.closedHead);
        break;
      case 'title':
        fail(code, settled.message, 'title');
        break;
      case 'minutes':
        fail(code, settled.message, 'minutes');
        break;
      case 'closes':
        fail(code, settled.message, 'closesAt');
        break;
      case 'name':
      case 'name-taken':
        fail(code, settled.message, 'handle');
        break;
      case 'cube':
        // A picked Cube is no longer in the Cube Library: the kept list is out of date, so it is asked for again.
        fail(code, settled.message, 'search');
        reloadLibrary();
        break;
      case 'cubes':
      case 'cube-name':
        fail(code, settled.message, 'search');
        break;
      case 'cross-site':
        fail(code, SAID.crossSite);
        break;
      case 'bad':
      case 'id-reused':
        // On a resend this means the first try landed and its window has passed, or the ids no longer fit.
        fail(code, again ? SAID.stray : SAID.bug);
        break;
      default:
        // `verify`, `slow` and the rest read by the Start button.
        fail(code, settled.message);
        // Where the key is optional, a create that carried one and must wait may be waiting on the key alone
        // (too many wrong tries). One with no key is counted apart, so the key field shows that way on.
        if (code === 'slow' && body.hostKey !== undefined && model.create === 'open') model.errors = { ...model.errors, [NEW_ERROR.keyWay]: L.keyOpenWrong };
    }
    paint();
  }

  /**
   * Asks for the Cube Library again, past the kept copy. Picks that the new list no longer holds come off the form,
   * by name, since the server would refuse them again. A reload that fails changes nothing.
   */
  function reloadLibrary(): void {
    const before = model.library;
    void loadLibrary(deps, { force: true }).then((cubes) => {
      if (page.signal.aborted || cubes.size === 0 || cubes === before) return;
      model.library = cubes;
      if (model.step === 'form') {
        const gone = model.picks.filter((pick) => 'libraryId' in pick && !cubes.has(pick.libraryId));
        if (gone.length > 0) {
          forgetPending();
          model.picks = model.picks.filter((pick) => !gone.includes(pick));
          model.recent = model.recent.filter((pick) => !('libraryId' in pick) || cubes.has(pick.libraryId));
          const words = SAID.libraryGone(gone.map((pick) => pick.name));
          model.errors = { ...model.errors, cube: words };
          alarm(words);
        }
      }
      paint();
    });
  }

  // ---------- the save-your-link step ----------

  async function copyLink(): Promise<void> {
    if (model.link === null) return;
    const done = await copy(model.link);
    if (done) say(SAID.copied);
    else alarm(SAID.notCopied);
  }

  async function shareLink(): Promise<void> {
    if (model.link === null) return;
    const shared = await share({ title: 'Host link for a Cube draft', url: model.link });
    if (!shared) await copyLink();
  }

  function openConsole(): void {
    if (!model.saved || model.slug === null || model.link === null) return;
    // With storage blocked the token would not reach the host page, so the link itself carries it there.
    location.assign(store.lasting ? `${PAGES.host}${routeHash({ slug: model.slug, view: null, pod: null })}` : model.link);
  }

  // ---------- taps ----------

  function act(name: NewAct, el: HTMLElement): void {
    if (!KNOWN.has(name) || el.getAttribute('aria-disabled') === 'true') return;
    const data = el.dataset;
    if (model.step === 'sending') return;
    switch (name) {
      case A.lastSetup:
        useLastSetup();
        break;
      case A.pickCube:
        pickCube(data.id);
        break;
      case A.addByName:
        addByName();
        break;
      case A.cubeUp:
        movePick(Number(data.value), Number(data.value) - 1);
        break;
      case A.cubeDown:
        movePick(Number(data.value), Number(data.value) + 1);
        break;
      case A.cubeRemove:
        removePick(Number(data.value));
        break;
      case A.start:
        void send(false);
        return;
      case A.retry:
        void send(true);
        return;
      case A.startOver:
        forgetPending();
        model.errors = {};
        void send(false);
        return;
      case A.copyLink:
        void copyLink();
        return;
      case A.shareLink:
        void shareLink();
        return;
      case A.linkQr:
        // The details block opens by itself.
        return;
      case A.saved:
        model.saved = !model.saved;
        break;
      case A.openConsole:
        openConsole();
        return;
      default:
        return;
    }
    paint();
  }

  // ---------- listeners ----------

  onAct<NewAct>(root, (name, el) => act(name, el), page.signal);

  // Fields are copied into the model as they change, so a repaint keeps what was typed. Tick boxes give their
  // state, not their value. The host key has no `data-field` and never comes through here.
  const onInput = (event: Event): void => {
    const el = event.target;
    if (!(el instanceof HTMLInputElement) || !root.contains(el) || model.step !== 'form') return;
    const field = el.dataset.field;
    if (field === undefined) return;
    switch (field) {
      case 'title':
        model.title = el.value;
        break;
      case 'search':
        model.search = el.value;
        break;
      case 'typed':
        model.typed = el.value;
        break;
      case 'minutes':
        model.minutes = el.value.trim() === '' ? Number.NaN : Number(el.value);
        break;
      case 'handle':
        model.handle = el.value;
        break;
      case 'closesAt':
        model.closesAt = el.value === '' ? null : el.value;
        break;
      case 'practice':
        model.practice = el.checked;
        break;
      case 'playing':
        model.playing = el.checked;
        if (el.checked) wantFocus = 'handle';
        break;
      default:
        return;
    }
    // Searching changes nothing that would be sent. Any other edit makes the next send a new create.
    if (field !== 'search' && field !== 'typed') forgetPending();
    model.errors = {};
    paint();
  };
  root.addEventListener('input', onInput, { signal: page.signal });
  root.addEventListener(
    'change',
    (event) => {
      const el = event.target;
      if (el instanceof HTMLInputElement && el.type === 'checkbox') onInput(event);
    },
    { signal: page.signal },
  );

  // The card is a real form, so a password manager offers to save and fill the host key. Nothing is ever sent by
  // the browser itself: every submit is stopped here (the page's policy has `form-action 'none'` as well), and the
  // Start button's tap has already reached `onAct` as a click by the time its submit fires.
  root.addEventListener('submit', (event) => event.preventDefault(), { signal: page.signal });

  // Enter in a field is its button, never the form's: without this, Enter in any field would press Start.
  root.addEventListener(
    'keydown',
    (event) => {
      const el = event.target;
      if (event.key !== 'Enter' || event.isComposing || !(el instanceof HTMLInputElement)) return;
      event.preventDefault();
      if (el.type === 'checkbox') return;
      if (el.dataset.field === 'typed') act(A.addByName, el);
      else if (el.dataset.field === 'search') {
        const first = root.querySelector<HTMLElement>('.dr-n-results [data-act]');
        if (first !== null) act(A.pickCube, first);
      } else if (el.hasAttribute('data-host-key')) {
        const button = root.querySelector<HTMLElement>('.dr-n-start[data-act]');
        if (button !== null) act((button.dataset.act ?? A.start) as NewAct, button);
      }
    },
    { signal: page.signal },
  );

  // ---------- start ----------

  // A create that was not confirmed before a reload: the form comes back from the last setup, and the same ids
  // go again once the key is typed. Past the window the server would refuse them, so the page starts over.
  if (pending !== null) {
    if (setup !== null) {
      model.title = setup.title;
      model.minutes = setup.minutes;
      model.picks = setup.picks;
    }
    const stored = pending.body as Partial<CreateBody>;
    model.practice = stored.practice === true;
    if (isRecord(stored.host) && typeof stored.host.handle === 'string') {
      model.playing = true;
      model.handle = stored.host.handle;
    }
    if (Date.now() - pending.bornAt > RETRY_WINDOW_MS) model.errors = { [NEW_ERROR.startOver]: SAID.stray };
    else model.errors = { [NEW_ERROR.retry]: SAID.reloaded };
  }

  root.dataset.entry = 'new';
  loadTurnstile();
  paint();

  // Who may start a draft. No answer leaves `model.create` unset, which draws the key as needed. It is applied
  // once, so the key part changes at most once in the life of the page, and a key already in the field (typed, or
  // filled by a password manager) is carried across by paint().
  void loadCreateRule(deps).then((rule) => {
    if (rule === null || page.signal.aborted || model.create !== undefined) return;
    model.create = rule.mode;
    // The reload line was set before the mode was known. Where the key is optional it must not ask for one.
    if (rule.mode === 'open' && model.errors[NEW_ERROR.retry] === SAID.reloaded) model.errors = { ...model.errors, [NEW_ERROR.retry]: SAID.reloadedOpen };
    if (model.step !== 'form') return;
    // The key part is drawn again. A person typing in it keeps the focus, and the caret or selection where it was.
    const before = keyField();
    const typing = before !== null && document.activeElement === before;
    const caret = typing ? { start: before.selectionStart, end: before.selectionEnd, way: before.selectionDirection } : null;
    if (typing) wantFocus = 'host-key';
    paint();
    const field = keyField();
    if (caret !== null && field !== null && field !== before && caret.start !== null && caret.end !== null) {
      try {
        field.setSelectionRange(caret.start, caret.end, caret.way ?? 'none');
      } catch {
        // A field that cannot take a selection keeps the caret where the browser put it.
      }
    }
  });

  void loadLibrary(deps).then((cubes) => {
    if (cubes.size === 0) {
      // The Library did not answer. Picks by name still work; an empty map stops the "still loading" line.
      model.library = new Map();
    } else model.library = cubes;
    paint();
  });
}

const root = document.querySelector<HTMLElement>('[data-drafts-root]');
if (root !== null) start(root);
