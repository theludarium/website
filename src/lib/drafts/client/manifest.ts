// The web app manifest of the Cube drafts pages, built from `DRAFTS_APP` and `ICON_FILES` alone, and the check the
// build runs on the built file. Pure. Spec: docs/drafts/PAGES.md section 8.1.
import { DRAFTS_APP, PAGES } from './app.ts';
import { ICON_FILES } from './icon.ts';

export type DraftsManifest = {
  id: string;
  name: string;
  short_name: string;
  description: string;
  start_url: string;
  scope: string;
  display: 'standalone';
  background_color: string;
  theme_color: string;
  icons: { src: string; sizes: string; type: 'image/png'; purpose: 'any' | 'maskable' }[];
  launch_handler: { client_mode: 'navigate-existing' };
};

/** Where the built manifest is served. The layout's link points here. */
export const MANIFEST_PATH = '/cube-commonwealth/drafts/manifest.webmanifest';

/** A short name longer than this is cut off under the icon on a phone. */
const SHORT_NAME_MAX = 12;

/** The manifest as the endpoint serves it. Throws on a short name that is too long, so the build stops. */
export function draftsManifest(): DraftsManifest {
  if (DRAFTS_APP.shortName.length > SHORT_NAME_MAX) throw new Error(`DRAFTS_APP.shortName is over ${SHORT_NAME_MAX} characters: ${DRAFTS_APP.shortName}`);
  const icons: DraftsManifest['icons'] = [];
  for (const icon of ICON_FILES) {
    if (icon.purpose !== null) icons.push({ src: `${PAGES.home}${icon.file}`, sizes: `${icon.size}x${icon.size}`, type: 'image/png', purpose: icon.purpose });
  }
  return {
    id: DRAFTS_APP.id,
    name: DRAFTS_APP.name,
    short_name: DRAFTS_APP.shortName,
    description: DRAFTS_APP.description,
    start_url: DRAFTS_APP.startUrl,
    scope: DRAFTS_APP.scope,
    display: 'standalone',
    background_color: DRAFTS_APP.background,
    theme_color: DRAFTS_APP.theme,
    icons,
    launch_handler: { client_mode: 'navigate-existing' },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const show = (value: unknown): string => JSON.stringify(value) ?? 'nothing';

/** What is wrong with a parsed manifest, one sentence each. Empty when it equals what `DRAFTS_APP` and `ICON_FILES` say. */
export function manifestFaults(manifest: unknown): string[] {
  if (!isRecord(manifest)) return ['The manifest is not an object.'];
  const want = draftsManifest();
  const faults: string[] = [];
  const fields = ['id', 'name', 'short_name', 'description', 'start_url', 'scope', 'display', 'background_color', 'theme_color'] as const;
  for (const field of fields) {
    if (manifest[field] !== want[field]) faults.push(`The manifest's ${field} is ${show(manifest[field])}, not ${show(want[field])}.`);
  }
  if (typeof manifest.short_name === 'string' && manifest.short_name.length > SHORT_NAME_MAX) faults.push(`The manifest's short_name is over ${SHORT_NAME_MAX} characters.`);
  if (typeof manifest.start_url === 'string' && /[?#]/.test(manifest.start_url)) faults.push("The manifest's start_url holds a query or a fragment.");

  const icons = manifest.icons;
  if (!Array.isArray(icons)) faults.push("The manifest's icons are not a list.");
  else {
    if (icons.length !== want.icons.length) faults.push(`The manifest lists ${icons.length} icons, not ${want.icons.length}.`);
    want.icons.forEach((icon, index) => {
      const got: unknown = icons[index];
      if (!isRecord(got)) {
        faults.push(`The manifest has no icon ${index + 1} (${icon.src}).`);
        return;
      }
      for (const key of ['src', 'sizes', 'type', 'purpose'] as const) {
        if (got[key] !== icon[key]) faults.push(`Icon ${index + 1} of the manifest has ${key} ${show(got[key])}, not ${show(icon[key])}.`);
      }
      const extra = Object.keys(got).filter((key) => !Object.hasOwn(icon, key));
      if (extra.length > 0) faults.push(`Icon ${index + 1} of the manifest has fields nobody asked for: ${extra.join(', ')}.`);
    });
  }

  const launch = manifest.launch_handler;
  if (!isRecord(launch) || launch.client_mode !== want.launch_handler.client_mode || Object.keys(launch).length !== 1) {
    faults.push(`The manifest's launch_handler is ${show(launch)}, not ${show(want.launch_handler)}.`);
  }
  const extra = Object.keys(manifest).filter((key) => !Object.hasOwn(want, key));
  if (extra.length > 0) faults.push(`The manifest has fields nobody asked for: ${extra.join(', ')}.`);
  return faults;
}
