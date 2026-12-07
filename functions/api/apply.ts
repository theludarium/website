// Job applications: POST /api/apply
//
// A Cloudflare Pages Function behind the form on each /careers/[slug]/ page.
// 1. Drops obvious bots (hidden honeypot field) and checks Cloudflare Turnstile.
// 2. Validates the fields and the resume (optional; PDF or Word, up to 5 MB).
// 3. Emails the application to Levi through the ludarium-notify Worker, with the
//    resume attached and reply-to set to the applicant. The phone number and the
//    resume go nowhere else: they are not stored, and Kit never sees them. If the
//    Worker does not confirm the attachment, Levi gets a second notice saying so.
// 4. Adds the applicant's name and email to Kit through Kit's API, tags them
//    `job-applicant`, and starts the two automatic emails (we received it, then a
//    day later the letters invitation). If Kit refuses, or the key is not set, the
//    application still counts and Levi gets a second short notice.
// 5. Redirects to /careers/thanks/, or back to the form with an error code.
//
// Settings (Cloudflare Pages project): NOTIFY (service binding to ludarium-notify),
// TURNSTILE_SECRET_KEY (secret) and KIT_API_KEY (secret, a Kit v4 API key).
// Kit's public form address is not used here: it is built for browsers and holds
// sign-ups that come from a server as suspected bots (found 2026-12-07).
// Kit setup and email wording: docs/newsletter/careers-emails.md.
import { KIT_APPLICATIONS, POSITIONS, type Position } from '../../src/lib/careers.ts';
import { notify, sendNotice, type NotifyBinding } from '../../src/server/notify.ts';
import { clientIp, field, oneLine, redirect, verifyTurnstile } from '../../src/server/where-we-play/http.ts';

export interface Env {
  NOTIFY?: NotifyBinding;
  TURNSTILE_SECRET_KEY?: string;
  /** A Kit v4 API key. Without it nobody is added to Kit, and Levi is told each time. */
  KIT_API_KEY?: string;
}

interface Context {
  request: Request;
  env: Env;
}

export const LIMITS = { firstName: 60, lastName: 60, email: 200, phone: 30 };
export const RESUME_MAX_BYTES = 5 * 1024 * 1024;
/** The whole request: the resume plus the other fields and multipart overhead. */
const REQUEST_MAX_BYTES = RESUME_MAX_BYTES + 256 * 1024;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Digits with the usual punctuation, and an optional extension: +1 (317) 555-0100 x12
const PHONE_PATTERN = /^[0-9+().\-\s]+(?:(?:x|ext\.?)\s*[0-9]{1,6})?$/i;

/** What a resume may be, by extension, with the bytes every such file starts with. */
export const RESUME_TYPES: Record<string, { contentType: string; magic: number[] }> = {
  pdf: { contentType: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] },
  docx: {
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: [0x50, 0x4b, 0x03, 0x04],
  },
  doc: { contentType: 'application/msword', magic: [0xd0, 0xcf, 0x11, 0xe0] },
};

export type Resume = { filename: string; contentType: string; bytes: Uint8Array };

export type Application = {
  position: Position;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  resume: Resume | null;
};

/** The open position the form names, if there is one. */
export function positionOf(form: FormData): Position | null {
  const slug = field(form, 'role');
  return POSITIONS.find((p) => p.open && p.slug === slug) ?? null;
}

interface Upload {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

const isUpload = (value: unknown): value is Upload =>
  typeof value === 'object' && value !== null && typeof (value as Upload).arrayBuffer === 'function';

/** Reads the attached resume. null means none was attached. */
export async function readResume(form: FormData, name: string): Promise<Resume | null | { error: string }> {
  const upload = form.get('resume');
  // An empty file input still arrives, as a file with no name and no bytes.
  if (!isUpload(upload) || (!upload.name && upload.size === 0)) return null;
  if (upload.size === 0) return { error: 'resume_type' };
  if (upload.size > RESUME_MAX_BYTES) return { error: 'resume_size' };

  const extension = upload.name.toLowerCase().split('.').pop() ?? '';
  const type = RESUME_TYPES[extension];
  if (!type) return { error: 'resume_type' };

  const bytes = new Uint8Array(await upload.arrayBuffer());
  if (!type.magic.every((byte, i) => bytes[i] === byte)) return { error: 'resume_type' };
  // Named for the applicant, so a folder of resumes sorts itself.
  return { filename: `${name} resume.${extension}`, contentType: type.contentType, bytes };
}

/** Returns the cleaned application, or the name of the first problem. */
export async function parseApplication(form: FormData): Promise<Application | { error: string }> {
  const position = positionOf(form);
  if (!position) return { error: 'role' };

  const firstName = oneLine(field(form, 'first_name'));
  const lastName = oneLine(field(form, 'last_name'));
  const email = oneLine(field(form, 'email'));
  const phone = oneLine(field(form, 'phone'));

  if (!firstName || !lastName || !email || !phone) return { error: 'missing' };
  if (
    firstName.length > LIMITS.firstName ||
    lastName.length > LIMITS.lastName ||
    email.length > LIMITS.email ||
    phone.length > LIMITS.phone
  ) {
    return { error: 'long' };
  }
  if (!EMAIL_PATTERN.test(email)) return { error: 'email' };
  const digits = phone.replace(/\D/g, '').length;
  if (!PHONE_PATTERN.test(phone) || digits < 7 || digits > 21) return { error: 'phone' };

  const resume = await readResume(form, `${firstName} ${lastName}`);
  if (resume && 'error' in resume) return resume;

  return { position, firstName, lastName, email, phone, resume };
}

const fileSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function emailText(a: Application): string {
  return [
    'New application from theludarium.com',
    '',
    `Role:    ${a.position.title}`,
    `Name:    ${a.firstName} ${a.lastName}`,
    `Email:   ${a.email}`,
    `Phone:   ${a.phone}`,
    `Resume:  ${a.resume ? `attached (${fileSize(a.resume.bytes.length)})` : 'none attached'}`,
    '',
    'Reply to this email to answer them directly.',
    '',
    'Kit sends them a note that we received the application, and one more a day later about the newsletters.',
  ].join('\n');
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

const KIT_API = 'https://api.kit.com/v4';

/**
 * Adds the applicant to Kit through its API, in three calls: create the subscriber
 * (already confirmed, so Kit sends no "confirm your subscription" email), add the
 * `job-applicant` tag, and start the "Careers: Job applications" sequence.
 * Kit gets the name and the email and nothing else.
 * True only when Kit accepted all three. False with no key. Never throws.
 */
export async function subscribeApplicant(a: Application, apiKey: string | undefined, fetcher: Fetcher = fetch): Promise<boolean> {
  if (!apiKey) return false;
  const call = async (path: string, body: Record<string, unknown>) => {
    const res = await fetcher(`${KIT_API}${path}`, {
      method: 'POST',
      headers: { 'X-Kit-Api-Key': apiKey, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    // The status is enough to find the cause. Never log the key or the applicant.
    if (!res.ok) console.error(`Kit answered ${res.status} to ${path} for a job application`);
    return res.ok;
  };
  try {
    // `last_name` is the custom field's key on the account (docs/newsletter/KIT-SETUP.md).
    const created = await call('/subscribers', {
      email_address: a.email,
      first_name: a.firstName,
      state: 'active',
      fields: { last_name: a.lastName },
    });
    if (!created) return false;
    // Both need the subscriber to exist, so they come second.
    const [tagged, started] = await Promise.all([
      call(`/tags/${KIT_APPLICATIONS.tagId}/subscribers`, { email_address: a.email }),
      call(`/sequences/${KIT_APPLICATIONS.sequenceId}/subscribers`, { email_address: a.email }),
    ]);
    return tagged && started;
  } catch (err) {
    console.error('Kit could not be reached for a job application', err);
    return false;
  }
}

const back = (request: Request, error: string, position: Position | null) =>
  redirect(request, position ? `/careers/${position.slug}/?error=${error}#apply` : `/careers/?error=${error}`);

export async function onRequestPost({ request, env }: Context): Promise<Response> {
  // Refuse an oversized upload before reading it. The page checks the file size first,
  // so only a visitor without JavaScript lands here, and there is no role to go back to.
  if (Number(request.headers.get('Content-Length') ?? 0) > REQUEST_MAX_BYTES) {
    return back(request, 'resume_size', null);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return back(request, 'missing', null);
  }

  // Honeypot: people never see this field; bots tend to fill it. Pretend it worked.
  if (field(form, 'website')) return redirect(request, '/careers/thanks/');

  const position = positionOf(form);
  if (!env.NOTIFY || !env.TURNSTILE_SECRET_KEY) {
    console.error('Application form is missing the NOTIFY binding or TURNSTILE_SECRET_KEY');
    return back(request, 'unavailable', position);
  }

  const token = field(form, 'cf-turnstile-response');
  const human = token && (await verifyTurnstile(token, env.TURNSTILE_SECRET_KEY, clientIp(request) || null));
  if (!human) return back(request, 'verify', position);

  const application = await parseApplication(form);
  if ('error' in application) return back(request, application.error, position);

  const name = `${application.firstName} ${application.lastName}`;
  const { resume } = application;
  const notice = await sendNotice(env.NOTIFY, {
    replyTo: application.email,
    subject: `Application: ${application.position.title}, ${name}`,
    text: emailText(application),
    ...(resume
      ? { attachment: { filename: resume.filename, contentType: resume.contentType, base64: toBase64(resume.bytes) } }
      : {}),
  });
  if (!notice.sent) return back(request, 'unavailable', position);

  // The email went but the Worker did not confirm the file: it is an older copy that
  // does not know about attachments. Say so, so the resume is not lost quietly.
  if (resume && !notice.attached) {
    await notify(env.NOTIFY, {
      replyTo: application.email,
      subject: `Resume missing from ${name}'s application`,
      text: [
        `${name} attached a resume (${fileSize(resume.bytes.length)}) to their ${application.position.title} application, but it did not come through with the notice.`,
        '',
        'The email Worker needs to be redeployed so it can carry attachments:',
        'npx wrangler deploy -c workers/notify/wrangler.toml',
        '',
        'Reply to this email to ask them to send the resume again.',
      ].join('\n'),
    });
  }

  // Levi has the application. The automatic emails are a courtesy: if Kit says no,
  // say so in a second notice instead of failing the applicant.
  if (!(await subscribeApplicant(application, env.KIT_API_KEY))) {
    await notify(env.NOTIFY, {
      replyTo: application.email,
      subject: `Kit did not take the application from ${name}`,
      text: [
        `${name} (${application.email}) applied for ${application.position.title}, and you have their application.`,
        '',
        env.KIT_API_KEY
          ? 'Kit did not accept them, so they may not have gotten the automatic "we received your application" email.'
          : 'The site has no Kit API key yet (KIT_API_KEY on the Pages project), so they did not get the automatic "we received your application" email.',
        'Reply to this email to let them know you have it.',
      ].join('\n'),
    });
  }

  return redirect(request, '/careers/thanks/');
}
