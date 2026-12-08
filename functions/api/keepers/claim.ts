// Keeper claims: POST /api/keepers/claim
//
// The form at /keepers/claim/ posts here.
// 1. Drops obvious bots (hidden honeypot field) and checks Cloudflare Turnstile.
// 2. Validates the claim, checks the claim code (real, unused, not expired) and marks it used.
//    Limits each visitor to 10 claims a day.
// 3. Saves it to D1 (keeper_claims, migrations/0011_keepers.sql). A number that already
//    has a claim waiting, or a Keeper on the site, is saved as disputed.
// 4. Saves the photo to R2 when KEEPER_PHOTOS is bound, and always emails the claim to
//    Levi with the photo attached, reply-to the Keeper. Photos are never published.
// 5. Adds the Keeper to Kit when they asked for updates or an interview (see src/lib/keepers-config.ts).
// 6. Redirects to /keepers/claim/thanks/ (with ?interview=yes for a yes or maybe), or back with ?error=<code>.
//
// Settings (Cloudflare Pages project): DB, NOTIFY, TURNSTILE_SECRET_KEY, KIT_API_KEY,
// optional KEEPER_PHOTOS (R2 bucket) and WWP_HASH_SALT. Setup: docs/keepers/SETUP.md.
import { KEEPERS_KIT } from '../../../src/lib/keepers-config.ts';
import { PHOTO_MAX_BYTES, alreadyListed, emailText, parseClaim, type Claim } from '../../../src/server/keepers/claims.ts';
import { REGISTRY } from '../../../src/server/keepers/registry.ts';
import { notify, sendNotice, type NotifyBinding } from '../../../src/server/notify.ts';
import { clientIp, field, redirect, sha256Hex, verifyTurnstile } from '../../../src/server/where-we-play/http.ts';

interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { last_row_id?: number } }>;
}
interface R2Bucket {
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
}
export interface Env {
  DB?: { prepare(sql: string): D1Statement };
  NOTIFY?: NotifyBinding;
  TURNSTILE_SECRET_KEY?: string;
  KIT_API_KEY?: string;
  KEEPER_PHOTOS?: R2Bucket;
  WWP_HASH_SALT?: string;
}

const PER_DAY = 10;
const REQUEST_MAX_BYTES = PHOTO_MAX_BYTES + 256 * 1024;

const back = (request: Request, error: string) => redirect(request, `/keepers/claim/?error=${error}#claim`);

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** Adds the Keeper to Kit with the tags their answers call for. True when Kit took it, or nothing was asked. */
export async function subscribeKeeper(c: Claim, apiKey: string | undefined, fetcher: Fetcher = fetch): Promise<boolean> {
  const wantsInterview = c.interview !== 'no';
  const tags = [
    (c.updates || wantsInterview) && KEEPERS_KIT.keeperTagId,
    wantsInterview && KEEPERS_KIT.interviewTagId,
  ].filter((t): t is number => typeof t === 'number');
  if (!tags.length) return true;
  if (!apiKey) return false;
  const call = async (path: string, body: Record<string, unknown>) => {
    const res = await fetcher(`https://api.kit.com/v4${path}`, {
      method: 'POST',
      headers: { 'X-Kit-Api-Key': apiKey, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) console.error(`Kit answered ${res.status} to ${path} for a Keeper claim`);
    return res.ok;
  };
  try {
    if (!(await call('/subscribers', { email_address: c.email, first_name: c.displayName, state: 'active' }))) return false;
    const results = await Promise.all(tags.map((id) => call(`/tags/${id}/subscribers`, { email_address: c.email })));
    return results.every(Boolean);
  } catch (err) {
    console.error('Kit could not be reached for a Keeper claim', err);
    return false;
  }
}

export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  if (Number(request.headers.get('Content-Length') ?? 0) > REQUEST_MAX_BYTES) return back(request, 'photo_size');

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return back(request, 'missing');
  }
  if (field(form, 'website')) return redirect(request, '/keepers/claim/thanks/');

  if (!env.DB || !env.NOTIFY || !env.TURNSTILE_SECRET_KEY) {
    console.error('Keepers claim form is missing DB, NOTIFY, or TURNSTILE_SECRET_KEY');
    return back(request, 'unavailable');
  }
  const token = field(form, 'cf-turnstile-response');
  const human = token && (await verifyTurnstile(token, env.TURNSTILE_SECRET_KEY, clientIp(request) || null));
  if (!human) return back(request, 'verify');

  const claim = await parseClaim(form, REGISTRY);
  if ('error' in claim) return back(request, claim.error);

  const now = new Date().toISOString();
  const ipHash = await sha256Hex(`${env.WWP_HASH_SALT ?? ''}:keepers:${clientIp(request)}`);
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM keeper_claims WHERE ip_hash = ? AND created_at > ?')
    .bind(ipHash, dayAgo)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= PER_DAY) return back(request, 'too_many');

  if (claim.code) {
    // Marks the code used only if it is real, unused, and current, in one statement.
    const used = await env.DB.prepare('UPDATE keeper_codes SET used_at = ? WHERE code = ? AND used_at IS NULL AND expires_at > ? RETURNING code')
      .bind(now, claim.code, now)
      .first();
    if (!used) return back(request, 'code');
  }

  const earlier = await env.DB.prepare("SELECT COUNT(*) AS n FROM keeper_claims WHERE card_id = ? AND serial = ? AND status != 'rejected'")
    .bind(claim.card.id, claim.serial)
    .first<{ n: number }>();
  const earlierClaims = earlier?.n ?? 0;
  const listed = alreadyListed(REGISTRY, claim.card.id, claim.serial);
  const status = earlierClaims > 0 || listed ? 'disputed' : 'new';

  const result = await env.DB.prepare(
    `INSERT INTO keeper_claims (card_id, serial, proof, code, grader, cert, how, acquired_when, acquired_where, price,
       price_currency, price_public, story, display_name, place_mode, place, email, interview, updates, status, ip_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      claim.card.id, claim.serial, claim.proof, claim.code, claim.grader, claim.cert, claim.how, claim.acquiredWhen,
      claim.acquiredWhere, claim.price, claim.priceCurrency, claim.pricePublic ? 1 : 0, claim.story, claim.displayName,
      claim.placeMode, claim.place, claim.email, claim.interview, claim.updates ? 1 : 0, status, ipHash, now,
    )
    .run();
  const id = result.meta?.last_row_id ?? null;

  let photoStored = false;
  if (claim.photo && env.KEEPER_PHOTOS && id) {
    const key = `claims/${id}/${claim.photo.filename}`;
    try {
      await env.KEEPER_PHOTOS.put(key, claim.photo.bytes, { httpMetadata: { contentType: claim.photo.contentType } });
      await env.DB.prepare('UPDATE keeper_claims SET photo_key = ? WHERE id = ?').bind(key, id).run();
      photoStored = true;
    } catch (err) {
      console.error('Could not save a Keeper claim photo to R2', err);
    }
  }

  const { photo } = claim;
  const notice = await sendNotice(env.NOTIFY, {
    replyTo: claim.email,
    subject: `${status === 'disputed' ? 'DISPUTED ' : ''}Keeper claim: ${claim.card.name} ${claim.serial}/${claim.card.run}, ${claim.displayName}`,
    text: emailText(claim, { id, earlierClaims, listed, photoStored }),
    ...(photo
      ? { attachment: { filename: `claim-${id ?? 'new'}-${photo.filename}`, contentType: photo.contentType, base64: toBase64(photo.bytes) } }
      : {}),
  });
  if (!notice.sent) console.error(`Keeper claim ${id} saved, but the email notice failed`);

  if (!(await subscribeKeeper(claim, env.KIT_API_KEY))) {
    await notify(env.NOTIFY, {
      replyTo: claim.email,
      subject: `Kit did not take keeper ${claim.displayName}`,
      text: `${claim.displayName} (${claim.email}) asked for ${claim.interview !== 'no' ? 'an interview' : 'updates'} on claim #${id}, but Kit did not accept them. Reply to send the interview questions by hand.`,
    });
  }

  return redirect(request, `/keepers/claim/thanks/${claim.interview !== 'no' ? '?interview=yes' : ''}`);
}
