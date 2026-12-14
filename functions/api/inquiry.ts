// Inquiries for the services sold by conversation (team events, game theory
// workshops, and Cube nights for game stores): POST /api/inquiry
//
// A Cloudflare Pages Function. It runs on Cloudflare, not in the browser.
// 1. Drops obvious bots (hidden honeypot field) and checks Cloudflare Turnstile.
// 2. Validates the fields.
// 3. Emails the inquiry to Levi through the ludarium-notify Worker (Cloudflare
//    Email Routing), with reply-to set to the sender.
// 4. Redirects to the service's thank-you page, or back to the form with an error code.
//
// Settings live in the Cloudflare Pages project (Settings > Bindings, Variables and Secrets):
//   NOTIFY                service  binding to the ludarium-notify Worker (workers/notify/)
//   TURNSTILE_SECRET_KEY  secret   Turnstile widget secret key
import { notify, type NotifyBinding } from '../../src/server/notify.ts';
import { CUBE_PILOT, CUBE_PRODUCTS, CUBE_UNDECIDED_CHOICE } from '../../src/lib/cube-as-a-service.ts';

export interface Env {
  NOTIFY?: NotifyBinding;
  TURNSTILE_SECRET_KEY?: string;
}

interface Context {
  request: Request;
  env: Env;
}

// Which service the inquiry is about. The hidden `service` field picks one; a missing or
// unknown value counts as a team event, so the original form keeps working unchanged.
// `page` and `anchor` say where the form lives (errors go back there); `thanks` is where a
// sent inquiry lands. The two corporate services share /corporate-events/thanks/, which
// GA4 counts as corporate_inquiry. Game stores get their own page, so that count stays
// about corporate leads.
export const INQUIRY_SERVICES = {
  team: {
    label: 'Corporate event',
    inEmail: 'corporate event',
    page: '/corporate-events/',
    anchor: 'inquire',
    thanks: '/corporate-events/thanks/',
  },
  'game-theory': {
    label: 'Game theory workshop',
    inEmail: 'game theory workshop',
    page: '/game-theory-workshops/',
    anchor: 'inquire',
    thanks: '/corporate-events/thanks/',
  },
  'cube-stores': {
    label: 'Cube night',
    inEmail: 'Cube night',
    page: '/cube-as-a-service/',
    // The form itself, not its section (#book): on a phone the section's heading and steps
    // would push the error message off the screen.
    anchor: 'bookform',
    thanks: '/cube-as-a-service/thanks/',
  },
} as const;
export type InquiryService = keyof typeof INQUIRY_SERVICES;

export const TEAM_SIZES = ['Under 10', '10 to 25', '26 to 50', '51 to 100', 'More than 100'];
export const TIMINGS = ['Within a month', '1 to 3 months', '3 to 6 months', 'Just exploring'];

// Game store inquiries (service "cube-stores") ask about the store instead of a team.
/** Where the store's Cube night stands today. */
export const CUBE_NIGHT_STAGES = ['No Cube night yet', 'We tried it and it faded', 'Running, ready to grow'];
export const CUBE_PILOT_CHOICE = 'Indianapolis pilot offer';
/** The in-person formats from the price list, the pilot offer while it is open, and an undecided answer. */
export const CUBE_INQUIRY_FORMATS = [
  ...CUBE_PRODUCTS.filter((product) => product.tier === 'In person').map((product) => product.name),
  ...(CUBE_PILOT.open ? [CUBE_PILOT_CHOICE] : []),
  CUBE_UNDECIDED_CHOICE,
];

const LIMITS = { name: 100, email: 200, company: 150, role: 100, goals: 3000, city: 100, state: 50, phone: 30 };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A phone number: 7 to 15 digits, with any spaces, dashes, dots, brackets or a leading +. */
const PHONE_PATTERN = /^\+?[\d\s().-]+$/;
const phoneDigits = (phone: string) => phone.replace(/\D/g, '').length;

export type Inquiry = {
  service: InquiryService;
  /** The full name. A store inquiry asks for first and last name and joins them here. */
  name: string;
  email: string;
  /** The company, or the store's name on a game store inquiry. */
  company: string;
  role: string;
  /** Team services only; blank on a game store inquiry. */
  teamSize: string;
  /** Required for team services, optional for game stores. */
  goals: string;
  timing: string;
  /** Game store inquiries only; blank on the others. */
  city: string;
  state: string;
  phone: string;
  cubeNight: string;
  format: string;
};

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ');

export function serviceOf(form: FormData): InquiryService {
  const value = field(form, 'service');
  // Own keys only: "toString" is on every object and is not a service.
  return Object.prototype.hasOwnProperty.call(INQUIRY_SERVICES, value) ? (value as InquiryService) : 'team';
}

/** Returns the cleaned inquiry, or the name of the first problem. */
export function parseInquiry(form: FormData): Inquiry | { error: string } {
  const service = serviceOf(form);
  const forStore = service === 'cube-stores';
  const inquiry: Inquiry = {
    service,
    name: forStore
      ? oneLine([field(form, 'first_name'), field(form, 'last_name')].filter(Boolean).join(' '))
      : oneLine(field(form, 'name')),
    email: oneLine(field(form, 'email')),
    company: oneLine(field(form, 'company')),
    role: oneLine(field(form, 'role')),
    teamSize: forStore ? '' : field(form, 'team_size'),
    // The box counts a line break as one character. Browsers send two.
    goals: field(form, 'goals').replace(/\r\n/g, '\n'),
    timing: field(form, 'timing'),
    city: forStore ? oneLine(field(form, 'city')) : '',
    state: forStore ? oneLine(field(form, 'state')) : '',
    phone: forStore ? oneLine(field(form, 'phone')) : '',
    cubeNight: forStore ? field(form, 'cube_night') : '',
    format: forStore ? field(form, 'format') : '',
  };

  if (!inquiry.name || !inquiry.email || !inquiry.company || !inquiry.role) return { error: 'missing' };
  if (forStore) {
    if (!field(form, 'first_name') || !field(form, 'last_name')) return { error: 'missing' };
    if (!inquiry.city || !inquiry.state || !inquiry.phone) return { error: 'missing' };
  } else if (!inquiry.goals) {
    return { error: 'missing' };
  }
  if (!EMAIL_PATTERN.test(inquiry.email)) return { error: 'email' };
  if (forStore && (!PHONE_PATTERN.test(inquiry.phone) || phoneDigits(inquiry.phone) < 7 || phoneDigits(inquiry.phone) > 15)) {
    return { error: 'phone' };
  }
  if (!TIMINGS.includes(inquiry.timing)) return { error: 'missing' };
  if (forStore) {
    if (!CUBE_NIGHT_STAGES.includes(inquiry.cubeNight) || !CUBE_INQUIRY_FORMATS.includes(inquiry.format)) {
      return { error: 'missing' };
    }
  } else if (!TEAM_SIZES.includes(inquiry.teamSize)) {
    return { error: 'missing' };
  }
  if (
    inquiry.name.length > LIMITS.name ||
    inquiry.email.length > LIMITS.email ||
    inquiry.company.length > LIMITS.company ||
    inquiry.role.length > LIMITS.role ||
    inquiry.goals.length > LIMITS.goals ||
    inquiry.city.length > LIMITS.city ||
    inquiry.state.length > LIMITS.state ||
    inquiry.phone.length > LIMITS.phone
  ) {
    return { error: 'long' };
  }
  return inquiry;
}

/** The short detail in the subject line: the team's size, or the format a store asked about. */
export function subjectOf(inquiry: Inquiry): string {
  const detail = inquiry.service === 'cube-stores' ? inquiry.format : inquiry.teamSize;
  return `${INQUIRY_SERVICES[inquiry.service].label} inquiry: ${inquiry.company} (${detail})`;
}

export function emailText(inquiry: Inquiry): string {
  const heading = `New ${INQUIRY_SERVICES[inquiry.service].inEmail} inquiry from theludarium.com`;
  const footer = 'Reply to this email to answer them directly.';
  if (inquiry.service === 'cube-stores') {
    return [
      heading,
      '',
      `Name:        ${inquiry.name}`,
      `Email:       ${inquiry.email}`,
      `Phone:       ${inquiry.phone}`,
      `Store:       ${inquiry.company}`,
      `City:        ${inquiry.city}`,
      `State:       ${inquiry.state}`,
      `Role:        ${inquiry.role}`,
      `Cube night:  ${inquiry.cubeNight}`,
      `Format:      ${inquiry.format}`,
      `Timing:      ${inquiry.timing}`,
      '',
      'What a win looks like:',
      inquiry.goals || '(left blank)',
      '',
      footer,
    ].join('\n');
  }
  return [
    heading,
    '',
    `Name:       ${inquiry.name}`,
    `Email:      ${inquiry.email}`,
    `Company:    ${inquiry.company}`,
    `Role:       ${inquiry.role}`,
    `Team size:  ${inquiry.teamSize}`,
    `Timing:     ${inquiry.timing}`,
    '',
    'Goals:',
    inquiry.goals,
    '',
    footer,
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

const redirect = (request: Request, path: string) =>
  Response.redirect(new URL(path, request.url).toString(), 303);

const back = (request: Request, error: string, service: InquiryService = 'team') =>
  redirect(request, `${INQUIRY_SERVICES[service].page}?error=${error}#${INQUIRY_SERVICES[service].anchor}`);

export async function onRequestPost({ request, env }: Context): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return back(request, 'missing');
  }

  const service = serviceOf(form);

  // Honeypot: people never see this field; bots tend to fill it. Pretend it worked.
  if (field(form, 'website')) return redirect(request, INQUIRY_SERVICES[service].thanks);

  if (!env.NOTIFY || !env.TURNSTILE_SECRET_KEY) {
    console.error('Inquiry form is missing the NOTIFY binding or TURNSTILE_SECRET_KEY');
    return back(request, 'unavailable', service);
  }

  const token = field(form, 'cf-turnstile-response');
  const human = token && (await verifyTurnstile(token, env.TURNSTILE_SECRET_KEY, request.headers.get('CF-Connecting-IP')));
  if (!human) return back(request, 'verify', service);

  const inquiry = parseInquiry(form);
  if ('error' in inquiry) return back(request, inquiry.error, service);

  const sent = await notify(env.NOTIFY, {
    replyTo: inquiry.email,
    subject: subjectOf(inquiry),
    text: emailText(inquiry),
  });
  if (!sent) return back(request, 'unavailable', service);

  return redirect(request, INQUIRY_SERVICES[inquiry.service].thanks);
}
