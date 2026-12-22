// The link fragment of the Cube drafts pages: read it, write it, build the join, host and screen links, and read a
// pasted link. The fragment never reaches a server. It is read once, each value is checked, the secrets are handed
// to the caller to store, and what goes back into the address bar (`routeHash`) never holds a secret (rules R6, R7).
// Spec: docs/drafts/PAGES.md sections 2.2, 2.3 and 15.
import { cleanDoorCode, isDoorKey, isId, isSlug, isToken } from '../codes.ts';
import { FRAGMENT_KEYS } from '../shared.ts';
import { DRAFTS_APP, PAGES } from './app.ts';
import type { PageKind } from './app.ts';

export type Route = { slug: string | null; view: string | null; pod: string | null };
export type Secrets = { doorKey?: string; doorCode?: string; hostToken?: string };

/** The page-only keys. The contract's `FRAGMENT_KEYS` hold `d`, `k` and `h`; these three never reach a server. */
export const PAGE_KEYS = {
  /** The door code, carried only by the big screen link. */
  doorCode: 'c',
  /** The view inside the page, such as a tab. */
  view: 'v',
  /** The pod to show. */
  pod: 'p',
} as const;

/** A fragment longer than this is not one of ours and is not read at all. The longest real one is under 120. */
const MAX_HASH = 512;
/**
 * The shape of a view name: lower case letters, with hyphens inside. Each page checks the name against its own
 * list of tabs; this check only keeps anything else out of the address bar.
 */
const VIEW = /^[a-z]{1,16}(?:-[a-z]{1,16}){0,2}$/;

/** Percent decoding that never throws. Null for a broken escape. */
function decode(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/**
 * Reads a fragment such as `#d=K7M2QX9BTW&k=...`, with or without the `#`. Keys may come in any order. Unknown
 * keys are ignored, a value that fails its check is dropped, and the first good value of a key wins.
 */
export function readRoute(hash: string): { route: Route; secrets: Secrets } {
  const route: Route = { slug: null, view: null, pod: null };
  const secrets: Secrets = {};
  if (typeof hash !== 'string' || hash.length > MAX_HASH) return { route, secrets };
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  for (const part of text.split('&')) {
    const cut = part.indexOf('=');
    if (cut < 1) continue;
    const key = part.slice(0, cut);
    const value = decode(part.slice(cut + 1));
    if (value === null) continue;
    if (key === FRAGMENT_KEYS.slug) {
      if (route.slug === null && isSlug(value)) route.slug = value;
    } else if (key === FRAGMENT_KEYS.doorKey) {
      if (secrets.doorKey === undefined && isDoorKey(value)) secrets.doorKey = value;
    } else if (key === FRAGMENT_KEYS.hostToken) {
      if (secrets.hostToken === undefined && isToken(value)) secrets.hostToken = value;
    } else if (key === PAGE_KEYS.doorCode) {
      const code = cleanDoorCode(value);
      if (secrets.doorCode === undefined && code !== null) secrets.doorCode = code;
    } else if (key === PAGE_KEYS.view) {
      if (route.view === null && VIEW.test(value)) route.view = value;
    } else if (key === PAGE_KEYS.pod) {
      if (route.pod === null && isId(value)) route.pod = value;
    }
  }
  return { route, secrets };
}

/**
 * Never holds a secret. `#d=<slug>`, then `&v=<view>` and `&p=<pod>` when set. Empty with no slug, since a view
 * or a pod means nothing without a draft. A value that fails its check is left out.
 */
export function routeHash(route: Route): string {
  if (!isSlug(route.slug)) return '';
  let hash = `#${FRAGMENT_KEYS.slug}=${route.slug}`;
  if (typeof route.view === 'string' && VIEW.test(route.view)) hash += `&${PAGE_KEYS.view}=${route.view}`;
  if (isId(route.pod)) hash += `&${PAGE_KEYS.pod}=${route.pod}`;
  return hash;
}

/** The fragment of a link, built from checked parts only, secrets included. Empty without a slug. */
function linkHash(route: Route, secrets: Secrets): string {
  if (!isSlug(route.slug)) return '';
  let hash = `#${FRAGMENT_KEYS.slug}=${route.slug}`;
  if (isDoorKey(secrets.doorKey)) hash += `&${FRAGMENT_KEYS.doorKey}=${secrets.doorKey}`;
  if (isToken(secrets.hostToken)) hash += `&${FRAGMENT_KEYS.hostToken}=${secrets.hostToken}`;
  const code = cleanDoorCode(secrets.doorCode);
  if (code !== null) hash += `&${PAGE_KEYS.doorCode}=${code}`;
  return hash;
}

/** The origin with no slash at its end, so every link has exactly one before the path. */
const base = (origin: string): string => origin.replace(/\/+$/, '');

/** The link in the QR code: `<origin>/cube-commonwealth/lineup/#d=<slug>&k=<key>`. */
export function joinLink(origin: string, slug: string, key: string): string {
  return `${base(origin)}${PAGES.home}${linkHash({ slug, view: null, pod: null }, { doorKey: key })}`;
}

/** A host link: `<origin>/cube-commonwealth/lineup/host/#d=<slug>&h=<token>`. */
export function hostLink(origin: string, slug: string, token: string): string {
  return `${base(origin)}${PAGES.host}${linkHash({ slug, view: null, pod: null }, { hostToken: token })}`;
}

/** The big screen link: `<origin>/cube-commonwealth/lineup/screen/#d=<slug>&k=<key>&c=<code>`. */
export function screenLink(origin: string, slug: string, key: string, code: string): string {
  return `${base(origin)}${PAGES.screen}${linkHash({ slug, view: null, pod: null }, { doorKey: key, doorCode: code })}`;
}

/** The plain link to a draft, with no key: `<origin>/cube-commonwealth/lineup/#d=<slug>`. Safe to print and to copy from a record. */
export function draftLink(origin: string, slug: string): string {
  return `${base(origin)}${PAGES.home}${linkHash({ slug, view: null, pod: null }, {})}`;
}

/**
 * The address a printed door sign tells people to type: the host name and the short path when there is one, else
 * the home path. No scheme, and never a fragment. An origin that does not parse is used as written, scheme off.
 */
export function shortAddress(origin: string): string {
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    host = base(String(origin)).replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  }
  return `${host}${DRAFTS_APP.shortPath ?? PAGES.home}`;
}

/** A URL from pasted text, or null. Text with no scheme is tried as an address on the origin's scheme. */
function parseUrl(text: string, origin: URL): URL | null {
  for (const candidate of /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? [text] : [`${origin.protocol}//${text}`]) {
    try {
      return new URL(candidate);
    } catch {
      // Not an address.
    }
  }
  return null;
}

/**
 * Reads a link someone pasted. Only a link to a drafts page on this origin counts, and it must name a draft. The
 * answer is the page that should open and the fragment for it, rebuilt from checked values only:
 * - a link with a host token goes to the host page, whichever page it named;
 * - a join link goes to the player page, and so does a host page link with a door key and no token;
 * - a screen link goes to the big screen and keeps its key and code.
 * Null for anything else: another origin, another path, no slug, or text that is not a link.
 */
export function readPasted(text: string, origin: string): { page: PageKind; hash: string } | null {
  if (typeof text !== 'string' || typeof origin !== 'string') return null;
  const pasted = text.trim();
  if (pasted === '' || pasted.length > 2048 || /\s/.test(pasted)) return null;
  let here: URL;
  try {
    here = new URL(origin);
  } catch {
    return null;
  }
  const url = parseUrl(pasted, here);
  if (url === null || url.origin !== here.origin || url.username !== '' || url.password !== '') return null;
  const path = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  let named: PageKind;
  if (path === PAGES.home) named = 'player';
  else if (path === PAGES.host) named = 'host';
  else if (path === PAGES.screen) named = 'screen';
  else return null;
  const { route, secrets } = readRoute(url.hash);
  if (route.slug === null) return null;
  const bare: Route = { slug: route.slug, view: null, pod: null };
  if (secrets.hostToken !== undefined) return { page: 'host', hash: linkHash(bare, { hostToken: secrets.hostToken }) };
  if (named === 'screen') return { page: 'screen', hash: linkHash(bare, { doorKey: secrets.doorKey, doorCode: secrets.doorCode }) };
  if (named === 'host' && secrets.doorKey === undefined) return { page: 'host', hash: linkHash(bare, {}) };
  return { page: 'player', hash: linkHash(bare, { doorKey: secrets.doorKey }) };
}
