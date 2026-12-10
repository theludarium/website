// Cube Design Studio requests: POST /api/cube-design-lead
//
// The form at /cube-design-studio/#book (CdsLeadForm.astro). This Pages Function:
// 1. Drops obvious bots (honeypot) and checks Cloudflare Turnstile.
// 2. Validates first name, last name, email, phone, and the package.
// 3. Emails the lead to CDS_LEADS.to (lwilson@theludarium.com) through Resend when
//    RESEND_API_KEY is set; otherwise through the ludarium-notify Worker, which can
//    only reach the owner's verified address.
// 4. Adds the person to Kit with the "Cube Design Studio lead" tag and starts the
//    follow-up sequence (KIT_API_KEY, the key /careers/ already uses). Never a newsletter.
// 5. Redirects to /cube-design-studio/thanks/, or back to the form with an error code.
import { notify, type NotifyBinding } from '../../src/server/notify.ts';
import { CDS_LEADS, CDS_PACKAGES, type CdsPackageKey } from '../../src/lib/cube-design-studio.ts';

export interface Env {
  NOTIFY?: NotifyBinding;
  TURNSTILE_SECRET_KEY?: string;
  KIT_API_KEY?: string;
  RESEND_API_KEY?: string;
}

type Fetcher = typeof fetch;

interface Context {
  request: Request;
  env: Env;
}

const FORM = '/cube-design-studio/';
const THANKS = '/cube-design-studio/thanks/';
const KIT_API = 'https://api.kit.com/v4';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX = 200;

export type Lead = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  packageKey: CdsPackageKey;
  packageName: string;
};

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim().replace(/[\r\n]+/g, ' ');

/** A phone number: 7 to 15 digits, with the usual spaces, dashes, dots, plus, and parentheses. */
export function isPhone(value: string): boolean {
  if (!/^[\d\s().+-]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15;
}

export function parseLead(form: FormData): Lead | { error: string } {
  const firstName = field(form, 'first_name');
  const lastName = field(form, 'last_name');
  const email = field(form, 'email');
  const phone = field(form, 'phone');
  const pkg = CDS_PACKAGES.find((p) => p.key === field(form, 'package'));
  if (!firstName || !lastName || !email || !phone || !pkg) return { error: 'missing' };
  if ([firstName, lastName, email, phone].some((v) => v.length > MAX)) return { error: 'long' };
  if (!EMAIL_PATTERN.test(email)) return { error: 'email' };
  if (!isPhone(phone)) return { error: 'phone' };
  return { firstName, lastName, email, phone, packageKey: pkg.key, packageName: pkg.name };
}

export function emailText(lead: Lead): string {
  return [
    'New Cube Design Studio request from theludarium.com',
    '',
    `Name:     ${lead.firstName} ${lead.lastName}`,
    `Email:    ${lead.email}`,
    `Phone:    ${lead.phone}`,
    `Package:  ${lead.packageName}`,
    '',
    'Reply to this email to reach them directly.',
  ].join('\n');
}

/** Sends the lead to CDS_LEADS.to through Resend. Never throws. */
export async function sendWithResend(lead: Lead, text: string, apiKey: string, fetcher: Fetcher = fetch): Promise<boolean> {
  try {
    const res = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Cube Design Studio <notifications@theludarium.com>',
        to: [CDS_LEADS.to],
        reply_to: lead.email,
        subject: `Cube Design Studio request: ${lead.firstName} ${lead.lastName} (${lead.packageName})`,
        text,
      }),
    });
    if (!res.ok) console.error(`Resend answered ${res.status} to a Cube Design Studio lead`);
    return res.ok;
  } catch (err) {
    console.error('Resend could not be reached for a Cube Design Studio lead', err);
    return false;
  }
}

/** Adds the lead to Kit with the lead tag and starts the follow-up sequence. Never throws. */
export async function subscribeLead(lead: Lead, apiKey: string | undefined, fetcher: Fetcher = fetch): Promise<boolean> {
  if (!apiKey || !CDS_LEADS.tagId) return false;
  const call = async (path: string, body: Record<string, unknown>) => {
    const res = await fetcher(`${KIT_API}${path}`, {
      method: 'POST',
      headers: { 'X-Kit-Api-Key': apiKey, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    // The status is enough to find the cause. Never log the key or the lead.
    if (!res.ok) console.error(`Kit answered ${res.status} to ${path} for a Cube Design Studio lead`);
    return res.ok;
  };
  try {
    const created = await call('/subscribers', {
      email_address: lead.email,
      first_name: lead.firstName,
      state: 'active',
      fields: { last_name: lead.lastName },
    });
    if (!created) return false;
    const calls = [call(`/tags/${CDS_LEADS.tagId}/subscribers`, { email_address: lead.email })];
    if (CDS_LEADS.sequenceId) calls.push(call(`/sequences/${CDS_LEADS.sequenceId}/subscribers`, { email_address: lead.email }));
    return (await Promise.all(calls)).every(Boolean);
  } catch (err) {
    console.error('Kit could not be reached for a Cube Design Studio lead', err);
    return false;
  }
}

async function verifyTurnstile(token: string, secret: string, ip: string | null): Promise<boolean> {
  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  if (!res.ok) return false;
  const data = (await res.json()) as { success?: boolean };
  return data.success === true;
}

const redirect = (request: Request, path: string) => Response.redirect(new URL(path, request.url).toString(), 303);
const back = (request: Request, error: string, pkg = '') =>
  redirect(request, `${FORM}?error=${error}${pkg ? `&package=${encodeURIComponent(pkg)}` : ''}#book`);

export async function onRequestPost({ request, env }: Context): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return back(request, 'missing');
  }

  // Honeypot: people never see this field; bots tend to fill it. Pretend it worked.
  if (field(form, 'website')) return redirect(request, THANKS);
  const pkg = field(form, 'package');

  if (!env.TURNSTILE_SECRET_KEY || (!env.RESEND_API_KEY && !env.NOTIFY)) {
    console.error('Cube Design Studio lead form is missing TURNSTILE_SECRET_KEY or a way to send email');
    return back(request, 'unavailable', pkg);
  }

  const token = field(form, 'cf-turnstile-response');
  const human = token && (await verifyTurnstile(token, env.TURNSTILE_SECRET_KEY, request.headers.get('CF-Connecting-IP')));
  if (!human) return back(request, 'verify', pkg);

  const lead = parseLead(form);
  if ('error' in lead) return back(request, lead.error, pkg);

  const subscribed = await subscribeLead(lead, env.KIT_API_KEY);
  let text = emailText(lead);
  if (!subscribed) text += '\n\nKit did not add them (or the lead tag is not set yet), so they will not get the follow-up emails. Reply to them yourself.';
  const subject = `Cube Design Studio request: ${lead.firstName} ${lead.lastName} (${lead.packageName})`;
  // Resend reaches lwilson@ directly; the notify Worker is the fallback (owner's inbox).
  const sent =
    (env.RESEND_API_KEY && (await sendWithResend(lead, text, env.RESEND_API_KEY))) ||
    (await notify(env.NOTIFY, { replyTo: lead.email, subject, text }));
  if (!sent) return back(request, 'unavailable', pkg);

  return redirect(request, `${THANKS}?package=${lead.packageKey}`);
}
