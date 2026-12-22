// Draws one app icon file of the Cube drafts pages as a PNG, at build. The underscore keeps Astro from routing
// this file. Spec: docs/drafts/PAGES.md section 8.1.
import { Resvg } from '@resvg/resvg-js';
import { DRAFTS_APP } from '@/lib/drafts/client/app';
import { ICON_FILES, iconSvg } from '@/lib/drafts/client/icon';

/** The PNG for one row of `ICON_FILES`, by file name. An unknown name stops the build. */
export function iconResponse(file: string): Response {
  const row = ICON_FILES.find((icon) => icon.file === file);
  if (!row) throw new Error(`No drafts icon is named ${file}.`);
  const png = new Resvg(iconSvg(DRAFTS_APP.icon, row.kind), { fitTo: { mode: 'width', value: row.size } }).render().asPng();
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
}
