// How a browser can add the Cube drafts app to the Home Screen, and when the quiet hint shows. Pure: the browser's
// facts come in as `InstallEnv`, so this runs in Node tests. Spec: docs/drafts/PAGES.md section 8.3.
import { INSTALL } from './app.ts';

/** What the page knows about its browser. `canPrompt` is true while a `beforeinstallprompt` event is held. */
export type InstallEnv = { userAgent: string; standalone: boolean; canPrompt: boolean; touchPoints: number };

/** 'prompt': an Install button. 'ios-safari': the three steps. 'ios-other': "Open this page in Safari to add it." */
export type InstallWay = 'prompt' | 'ios-safari' | 'ios-other';

export type InstallHelp = { way: InstallWay };

/** Other browsers on an iPhone or iPad. Each names itself in the user agent. */
const IOS_BROWSERS = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|YaBrowser|Brave|Focus\//;
/** Apps that open links in their own window. */
const IN_APP = /FBAN|FBAV|FBIOS|FB_IAB|Instagram|Line\/|MicroMessenger|Twitter|TikTok|musical_ly|Bytedance|Snapchat|LinkedInApp|Pinterest|Discord|Slack|WhatsApp|Reddit/i;
/** Safari itself says both. A page inside an app says neither. */
const SAFARI = /Version\/[\d.]+.*Safari\//;

/** An iPad says it is a Mac; only its touch screen gives it away. */
function isIos(env: InstallEnv): boolean {
  return /iPhone|iPad|iPod/.test(env.userAgent) || (/Macintosh/.test(env.userAgent) && env.touchPoints > 1);
}

/** The way this browser installs, or null when it cannot, or when the page already runs as an app. */
export function installWay(env: InstallEnv): InstallWay | null {
  if (env.standalone) return null;
  if (env.canPrompt) return 'prompt';
  if (!isIos(env)) return null;
  const ua = env.userAgent;
  return SAFARI.test(ua) && !IOS_BROWSERS.test(ua) && !IN_APP.test(ua) ? 'ios-safari' : 'ios-other';
}

/** The help to offer, or null. `installable` is `DRAFTS_APP.installable`, passed in so tests cover both states. */
export function installHelp(input: { installable: boolean; env: InstallEnv }): InstallHelp | null {
  if (!input.installable) return null;
  const way = installWay(input.env);
  return way === null ? null : { way };
}

/** Where the hint shows by itself: on Done, and on home once the device holds `INSTALL.homeAtDrafts` drafts. Never while hidden. */
export function installNudge(input: { help: InstallHelp | null; hiddenUntil: number; nowMs: number; drafts: number }): { done: boolean; home: boolean } {
  const done = input.help !== null && input.nowMs >= input.hiddenUntil;
  return { done, home: done && input.drafts >= INSTALL.homeAtDrafts };
}

/** The time until which "Not now" hides the hint: `INSTALL.hideDays` days from now. */
export function hideUntil(nowMs: number): number {
  return nowMs + INSTALL.hideDays * 24 * 60 * 60 * 1000;
}
