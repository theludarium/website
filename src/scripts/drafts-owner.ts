// The owner's Cube drafts page: loads the list from the admin API, paints it through render-owner.ts and the
// painter, and deletes a draft after a naming confirm. On a preview it sends the preview token as the other admin
// pages do. It holds no drafts secret and no drafts storage. Spec: docs/drafts/PAGES.md section 10.3.
import { OWNER_ACT, OWNER_LABEL, renderOwner } from '@/lib/drafts/client/render-owner';
import type { OwnerAct, OwnerUi } from '@/lib/drafts/client/render-owner';
import type { OwnerList } from '@/lib/drafts/shared';
import { onAct, painter } from '@/scripts/drafts/dom';

const API = '/api/where-we-play/admin/drafts';
/** The admin preview token, shared with the other Where We Play admin pages. Tab storage only. */
const TOKEN_KEY = 'wwp-admin-token';
const L = OWNER_LABEL;

function readToken(): string {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

function keepToken(token: string): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Storage is blocked. The token still works until the page is left.
  }
}

/** True when the answer has the four lists of an OwnerList. */
function isOwnerList(value: unknown): value is OwnerList {
  if (typeof value !== 'object' || value === null) return false;
  const list = value as Partial<OwnerList>;
  return Array.isArray(list.checks) && Array.isArray(list.drafts) && Array.isArray(list.errors) && typeof list.cleanup === 'object' && list.cleanup !== null;
}

/** The `error` sentence of a refusal, or null when the body has none. */
async function errorOf(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body.error === 'string' && body.error !== '' ? body.error : null;
  } catch {
    return null;
  }
}

const root = document.querySelector<HTMLElement>('[data-drafts-owner]');
if (root !== null) {
  const auth = root.querySelector<HTMLFormElement>('[data-auth]');
  const dialog = root.querySelector<HTMLDialogElement>('[data-confirm]');
  const reloadButton = root.querySelector<HTMLButtonElement>(`[data-act="${OWNER_ACT.reload}"]`);
  const page = painter(root);
  let token = readToken();
  let ui: OwnerUi = { state: 'loading', list: null, message: null, confirmId: null, busy: false };
  /** The draft whose Delete button opened the confirm, so the focus can go back to it. */
  let openedFor: string | null = null;

  const removeButton = (id: string | null): HTMLElement | null => {
    if (id === null) return null;
    for (const el of root.querySelectorAll<HTMLElement>(`[data-act="${OWNER_ACT.remove}"]`)) if (el.dataset.id === id) return el;
    return null;
  };

  function paint(): void {
    const parts = renderOwner(ui, Date.now());
    page.paint({ ...parts });
    if (auth !== null) auth.hidden = ui.state !== 'auth';
    if (reloadButton !== null) reloadButton.disabled = ui.state === 'loading' || ui.busy;
    if (dialog === null) return;
    const wanted = parts.confirm !== null;
    if (wanted && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>('[data-focus]')?.focus();
    } else if (!wanted && dialog.open) {
      dialog.close();
    }
  }

  const call = (path: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (token !== '') headers.set('X-Admin-Token', token);
    return fetch(`${API}${path}`, { ...init, headers, cache: 'no-store' });
  };

  /** Loads the list. `keep` is a line to leave showing, such as what was just deleted. */
  async function load(keep: string | null = null): Promise<void> {
    const asked = token !== '';
    ui = { ...ui, state: 'loading', message: keep };
    paint();
    let res: Response;
    try {
      res = await call('');
    } catch {
      ui = { ...ui, state: 'failed', message: L.offline };
      paint();
      return;
    }
    if (res.status === 401 || res.status === 403) {
      ui = { state: 'auth', list: null, message: asked ? L.badToken : null, confirmId: null, busy: false };
      paint();
      if (asked) auth?.querySelector<HTMLInputElement>('input')?.focus();
      return;
    }
    if (!res.ok) {
      ui = { ...ui, state: 'failed', message: (await errorOf(res)) ?? L.failed };
      paint();
      return;
    }
    const body: unknown = await res.json().catch(() => null);
    if (!isOwnerList(body)) {
      ui = { ...ui, state: 'failed', message: L.badAnswer };
      paint();
      return;
    }
    ui = { ...ui, state: 'ready', list: body, message: keep };
    paint();
  }

  /** Closes the confirm and puts the focus back on the row's Delete button, or on the reload button when the row is gone. */
  function closeConfirm(): void {
    const id = openedFor;
    openedFor = null;
    ui = { ...ui, confirmId: null };
    paint();
    (removeButton(id) ?? reloadButton)?.focus();
  }

  async function remove(id: string): Promise<void> {
    const title = ui.list?.drafts.find((row) => row.id === id)?.title ?? '';
    ui = { ...ui, busy: true, message: null };
    paint();
    let res: Response;
    try {
      res = await call(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      ui = { ...ui, busy: false, message: L.offline };
      closeConfirm();
      return;
    }
    if (res.status === 401 || res.status === 403) {
      openedFor = null;
      ui = { state: 'auth', list: null, message: token !== '' ? L.badToken : null, confirmId: null, busy: false };
      paint();
      return;
    }
    if (!res.ok) {
      ui = { ...ui, busy: false, message: (await errorOf(res)) ?? L.deleteFailed };
      closeConfirm();
      return;
    }
    ui = { ...ui, busy: false };
    closeConfirm();
    await load(`${L.deleted} ${title}.`);
    reloadButton?.focus();
  }

  onAct<OwnerAct>(
    root,
    (act, el) => {
      if (act === OWNER_ACT.reload) {
        void load();
      } else if (act === OWNER_ACT.remove) {
        const id = el.dataset.id ?? null;
        if (id === null || ui.busy) return;
        openedFor = id;
        ui = { ...ui, confirmId: id, message: null };
        paint();
      } else if (act === OWNER_ACT.cancel) {
        if (!ui.busy) closeConfirm();
      } else if (act === OWNER_ACT.confirm) {
        const id = el.dataset.id ?? null;
        if (id !== null && id === ui.confirmId && !ui.busy) void remove(id);
      }
    },
    new AbortController().signal,
  );

  // Escape closes a native dialog. While a delete is on its way the confirm stays, so the answer has a place to land.
  dialog?.addEventListener('cancel', (event) => {
    if (ui.busy) event.preventDefault();
  });
  dialog?.addEventListener('close', () => {
    if (ui.confirmId !== null) closeConfirm();
  });

  auth?.addEventListener('submit', (event) => {
    event.preventDefault();
    token = String(new FormData(auth).get('token') ?? '').trim();
    keepToken(token);
    void load();
  });

  void load();
}
