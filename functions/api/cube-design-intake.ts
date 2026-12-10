// Cube Design Studio intake: POST /api/cube-design-intake
//
// A Cloudflare Pages Function, the same pattern as functions/api/inquiry.ts:
// 1. Drops obvious bots (hidden honeypot field) and checks Cloudflare Turnstile.
// 2. Validates the answers, including the fields a redesign requires.
// 3. Emails the intake to hello@ through the ludarium-notify Worker (Cloudflare
//    Email Routing), with reply-to set to the client. That Worker sends only to the
//    owner's verified address, so Levi forwards it to the client's designer.
// 4. Redirects to /cube-design-studio/intake/thanks/, or back to the form with an error code.
//
// Nothing is stored and nobody is added to a mailing list.
// Uses the bindings the inquiry form already has: NOTIFY and TURNSTILE_SECRET_KEY.
import { notify, type NotifyBinding } from '../../src/server/notify.ts';
import { CDS_INTAKE } from '../../src/lib/cube-design-studio.ts';

export interface Env {
  NOTIFY?: NotifyBinding;
  TURNSTILE_SECRET_KEY?: string;
}

interface Context {
  request: Request;
  env: Env;
}

const FORM_PAGE = '/cube-design-studio/intake/';
const THANKS_PAGE = '/cube-design-studio/intake/thanks/';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SHORT = 300;
const LONG = 3000;

export type Intake = {
  name: string;
  email: string;
  timeZone: string;
  discord: string;
  project: string;
  cubeCobra: string;
  oneSentence: string;
  size: string;
  power: string;
  theme: string;
  format: string;
  budget: string;
  players: string;
  experience: string;
  feel: string;
  love: string;
  frustrations: string;
  admire: string;
  success: string;
  recording: string;
  feature: string;
  heardFrom: string;
};

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ');
const oneOf = (value: string, options: readonly string[]) => options.includes(value);

/** True when the answer is an http(s) link. */
export function isUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/** Returns the cleaned intake, or the name of the first problem. */
export function parseIntake(form: FormData): Intake | { error: string } {
  const intake: Intake = {
    name: oneLine(field(form, 'name')),
    email: oneLine(field(form, 'email')),
    timeZone: oneLine(field(form, 'time_zone')),
    discord: oneLine(field(form, 'discord')),
    project: field(form, 'project'),
    cubeCobra: oneLine(field(form, 'cubecobra')),
    oneSentence: oneLine(field(form, 'one_sentence')),
    size: field(form, 'size'),
    power: field(form, 'power'),
    theme: oneLine(field(form, 'theme')),
    format: field(form, 'format'),
    budget: field(form, 'budget'),
    players: oneLine(field(form, 'players')),
    experience: field(form, 'experience'),
    feel: field(form, 'feel'),
    love: field(form, 'love'),
    frustrations: field(form, 'frustrations'),
    admire: field(form, 'admire'),
    success: field(form, 'success'),
    recording: field(form, 'recording'),
    feature: field(form, 'feature'),
    heardFrom: field(form, 'heard_from'),
  };

  const required = [intake.name, intake.email, intake.timeZone, intake.oneSentence, intake.players, intake.feel, intake.success];
  if (required.some((v) => !v)) return { error: 'missing' };
  if (field(form, 'policies') !== 'yes') return { error: 'policies' };
  if (
    !oneOf(intake.project, CDS_INTAKE.projects) ||
    !oneOf(intake.size, CDS_INTAKE.sizes) ||
    !oneOf(intake.power, CDS_INTAKE.powers) ||
    !oneOf(intake.format, CDS_INTAKE.formats) ||
    !oneOf(intake.budget, CDS_INTAKE.budgets) ||
    !oneOf(intake.experience, CDS_INTAKE.experience) ||
    !oneOf(intake.recording, CDS_INTAKE.recording) ||
    !oneOf(intake.feature, CDS_INTAKE.feature) ||
    !oneOf(intake.heardFrom, CDS_INTAKE.heardFrom)
  ) {
    return { error: 'missing' };
  }
  if (!EMAIL_PATTERN.test(intake.email)) return { error: 'email' };

  // A redesign needs the current list and what works and doesn't about it.
  if (intake.project === 'Redesign' && (!intake.cubeCobra || !intake.love || !intake.frustrations)) {
    return { error: 'redesign' };
  }
  if (intake.cubeCobra && !isUrl(intake.cubeCobra)) return { error: 'url' };

  const shortFields = [intake.name, intake.email, intake.timeZone, intake.discord, intake.cubeCobra, intake.oneSentence, intake.theme, intake.players];
  const longFields = [intake.feel, intake.love, intake.frustrations, intake.admire, intake.success];
  if (shortFields.some((v) => v.length > SHORT) || longFields.some((v) => v.length > LONG)) return { error: 'long' };
  return intake;
}

const answer = (value: string) => value || '(blank)';

export function emailText(intake: Intake): string {
  return [
    'New Cube Design Studio intake from theludarium.com',
    '',
    `Name:            ${intake.name}`,
    `Email:           ${intake.email}`,
    `Time zone:       ${intake.timeZone}`,
    `Discord:         ${answer(intake.discord)}`,
    '',
    `Project:         ${intake.project}`,
    `CubeCobra:       ${answer(intake.cubeCobra)}`,
    `One sentence:    ${intake.oneSentence}`,
    `Size:            ${intake.size}`,
    `Power level:     ${intake.power}`,
    `Theme:           ${answer(intake.theme)}`,
    `Paper/digital:   ${intake.format}`,
    `Card budget:     ${intake.budget}`,
    `Who and how often: ${intake.players}`,
    `Drafters:        ${intake.experience}`,
    '',
    'What a draft should feel like:',
    intake.feel,
    '',
    'What they love about current drafts:',
    answer(intake.love),
    '',
    'What frustrates them or their players:',
    answer(intake.frustrations),
    '',
    'Cubes they admire:',
    answer(intake.admire),
    '',
    'Success looks like:',
    intake.success,
    '',
    `Record sessions: ${intake.recording}`,
    `Feature the Cube: ${intake.feature}`,
    `Heard about us:  ${intake.heardFrom}`,
    'Agreed to the client policies: yes',
    '',
    'Forward this to their designer. Reply to this email to reach the client.',
  ].join('\n');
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
const back = (request: Request, error: string) => redirect(request, `${FORM_PAGE}?error=${error}#intake`);

export async function onRequestPost({ request, env }: Context): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return back(request, 'missing');
  }

  // Honeypot: people never see this field; bots tend to fill it. Pretend it worked.
  if (field(form, 'website')) return redirect(request, THANKS_PAGE);

  if (!env.NOTIFY || !env.TURNSTILE_SECRET_KEY) {
    console.error('Cube Design Studio intake is missing the NOTIFY binding or TURNSTILE_SECRET_KEY');
    return back(request, 'unavailable');
  }

  const token = field(form, 'cf-turnstile-response');
  const human = token && (await verifyTurnstile(token, env.TURNSTILE_SECRET_KEY, request.headers.get('CF-Connecting-IP')));
  if (!human) return back(request, 'verify');

  const intake = parseIntake(form);
  if ('error' in intake) return back(request, intake.error);

  const sent = await notify(env.NOTIFY, {
    replyTo: intake.email,
    subject: `Cube Design Studio intake: ${intake.name} (${intake.project}, ${intake.size})`,
    text: emailText(intake),
  });
  if (!sent) return back(request, 'unavailable');

  return redirect(request, THANKS_PAGE);
}
