// Install help: which way each real browser adds the app, the master switch, the 30 day hide and the two-draft rule.
// Spec: docs/drafts/PAGES.md section 8.3. Run: node --test tests/drafts/client/install.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INSTALL } from '../../../src/lib/drafts/client/app.ts';
import { hideUntil, installHelp, installNudge, installWay } from '../../../src/lib/drafts/client/install.ts';
import type { InstallEnv, InstallWay } from '../../../src/lib/drafts/client/install.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const UA = {
  iphoneSafari: `${IPHONE} Version/17.5 Mobile/15E148 Safari/604.1`,
  iphoneChrome: `${IPHONE} CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1`,
  iphoneFirefox: `${IPHONE} FxiOS/127.0 Mobile/15E148 Safari/605.1.15`,
  iphoneEdge: `${IPHONE} Version/17.0 EdgiOS/125.0.2535.96 Mobile/15E148 Safari/605.1.15`,
  iphoneDuck: `${IPHONE} Version/17.5 Mobile/15E148 DuckDuckGo/7 Safari/605.1.15`,
  iphoneGoogleApp: `${IPHONE} GSA/323.0.647062479 Mobile/15E148 Safari/604.1`,
  iphoneInstagram: `${IPHONE} Mobile/15E148 Instagram 337.0.2.24.92 (iPhone14,5; iOS 17_5; en_US; en; scale=3.00; 1170x2532; 610431221)`,
  iphoneFacebook: `${IPHONE} Mobile/21F90 [FBAN/FBIOS;FBAV/470.0.0.34.107;FBBV/611066342;FBDV/iPhone14,5;FBMD/iPhone;FBSN/iOS;FBSV/17.5.1;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5]`,
  iphoneDiscord: `${IPHONE} Version/17.5 Mobile/15E148 Safari/604.1 Discord/230.0`,
  iphoneWebview: `${IPHONE} Mobile/15E148`,
  ipadOld: 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1.2 Mobile/15E148 Safari/604.1',
  ipadAsMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  ipadChrome: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
  androidInstagram: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 Instagram 337.0.0.35.102 Android',
  desktopChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  desktopEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
  desktopFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
} as const;

const env = (userAgent: string, over: Partial<InstallEnv> = {}): InstallEnv => ({ userAgent, standalone: false, canPrompt: false, touchPoints: 0, ...over });

test('each real browser gets its own way, or nothing when it has none', () => {
  const rows: [string, InstallEnv, InstallWay | null][] = [
    ['iPhone Safari', env(UA.iphoneSafari, { touchPoints: 5 }), 'ios-safari'],
    ['Chrome on iPhone', env(UA.iphoneChrome, { touchPoints: 5 }), 'ios-other'],
    ['Firefox on iPhone', env(UA.iphoneFirefox, { touchPoints: 5 }), 'ios-other'],
    ['Edge on iPhone', env(UA.iphoneEdge, { touchPoints: 5 }), 'ios-other'],
    ['DuckDuckGo on iPhone', env(UA.iphoneDuck, { touchPoints: 5 }), 'ios-other'],
    ['the Google app on iPhone', env(UA.iphoneGoogleApp, { touchPoints: 5 }), 'ios-other'],
    ['Instagram on iPhone', env(UA.iphoneInstagram, { touchPoints: 5 }), 'ios-other'],
    ['Facebook on iPhone', env(UA.iphoneFacebook, { touchPoints: 5 }), 'ios-other'],
    ['Discord on iPhone', env(UA.iphoneDiscord, { touchPoints: 5 }), 'ios-other'],
    ['a bare app window on iPhone', env(UA.iphoneWebview, { touchPoints: 5 }), 'ios-other'],
    ['an old iPad', env(UA.ipadOld, { touchPoints: 5 }), 'ios-safari'],
    ['an iPad that says Macintosh', env(UA.ipadAsMac, { touchPoints: 5 }), 'ios-safari'],
    ['Chrome on iPad', env(UA.ipadChrome, { touchPoints: 5 }), 'ios-other'],
    ['desktop Safari (a Mac with no touch screen)', env(UA.ipadAsMac, { touchPoints: 0 }), null],
    ['a Mac with a one-point trackpad', env(UA.ipadAsMac, { touchPoints: 1 }), null],
    ['Android Chrome holding a prompt', env(UA.androidChrome, { touchPoints: 5, canPrompt: true }), 'prompt'],
    ['Android Chrome with no prompt yet', env(UA.androidChrome, { touchPoints: 5 }), null],
    ['Android Firefox', env(UA.androidFirefox, { touchPoints: 5 }), null],
    ['Instagram on Android', env(UA.androidInstagram, { touchPoints: 5 }), null],
    ['desktop Chrome holding a prompt', env(UA.desktopChrome, { canPrompt: true }), 'prompt'],
    ['desktop Edge holding a prompt', env(UA.desktopEdge, { canPrompt: true }), 'prompt'],
    ['desktop Chrome with no prompt', env(UA.desktopChrome), null],
    ['desktop Firefox', env(UA.desktopFirefox), null],
    ['no user agent at all', env(''), null],
  ];
  for (const [label, input, want] of rows) assert.equal(installWay(input), want, label);
});

test('a page that already runs as an app gets nothing, whatever the browser', () => {
  for (const userAgent of Object.values(UA)) {
    assert.equal(installWay(env(userAgent, { standalone: true, touchPoints: 5 })), null, userAgent);
    assert.equal(installWay(env(userAgent, { standalone: true, canPrompt: true, touchPoints: 5 })), null, userAgent);
  }
});

test('with the switch off there is no help; with it on the help names the way', () => {
  for (const userAgent of Object.values(UA)) {
    for (const canPrompt of [false, true]) {
      assert.equal(installHelp({ installable: false, env: env(userAgent, { canPrompt, touchPoints: 5 }) }), null, userAgent);
    }
  }
  assert.deepEqual(installHelp({ installable: true, env: env(UA.iphoneSafari, { touchPoints: 5 }) }), { way: 'ios-safari' });
  assert.deepEqual(installHelp({ installable: true, env: env(UA.iphoneChrome, { touchPoints: 5 }) }), { way: 'ios-other' });
  assert.deepEqual(installHelp({ installable: true, env: env(UA.androidChrome, { canPrompt: true }) }), { way: 'prompt' });
  assert.equal(installHelp({ installable: true, env: env(UA.androidChrome) }), null);
  assert.equal(installHelp({ installable: true, env: env(UA.iphoneSafari, { standalone: true }) }), null);
});

test('"Not now" hides the hint for 30 days, to the millisecond', () => {
  const DAY = 86_400_000;
  const now = Date.UTC(2026, 11, 15, 19, 0, 0);
  assert.equal(INSTALL.hideDays, 30);
  assert.equal(hideUntil(now), now + 30 * DAY);
  const help = { way: 'ios-safari' } as const;
  const until = hideUntil(now);
  const at = (nowMs: number) => installNudge({ help, hiddenUntil: until, nowMs, drafts: 5 });
  assert.deepEqual(at(now), { done: false, home: false });
  assert.deepEqual(at(until - 1), { done: false, home: false });
  assert.deepEqual(at(until), { done: true, home: true });
  assert.deepEqual(at(until + DAY), { done: true, home: true });
  // Never hidden: the stored value starts at 0.
  assert.deepEqual(installNudge({ help, hiddenUntil: 0, nowMs: now, drafts: 5 }), { done: true, home: true });
});

test('home shows the hint only from two drafts on; Done needs none; no help means no hint', () => {
  const now = 1_800_000_000_000;
  const help = { way: 'prompt' } as const;
  assert.equal(INSTALL.homeAtDrafts, 2);
  assert.deepEqual(installNudge({ help, hiddenUntil: 0, nowMs: now, drafts: 0 }), { done: true, home: false });
  assert.deepEqual(installNudge({ help, hiddenUntil: 0, nowMs: now, drafts: 1 }), { done: true, home: false });
  assert.deepEqual(installNudge({ help, hiddenUntil: 0, nowMs: now, drafts: 2 }), { done: true, home: true });
  assert.deepEqual(installNudge({ help, hiddenUntil: 0, nowMs: now, drafts: 9 }), { done: true, home: true });
  assert.deepEqual(installNudge({ help: null, hiddenUntil: 0, nowMs: now, drafts: 9 }), { done: false, home: false });
  assert.deepEqual(installNudge({ help: null, hiddenUntil: now + 1, nowMs: now, drafts: 9 }), { done: false, home: false });
});
