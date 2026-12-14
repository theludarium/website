// Tests for the shared inquiry form (functions/api/inquiry.ts): the two corporate
// services, which must keep working exactly as they did, and the game store service
// added for /cube-as-a-service/. Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CUBE_INQUIRY_FORMATS,
  CUBE_NIGHT_STAGES,
  CUBE_PILOT_CHOICE,
  emailText,
  INQUIRY_SERVICES,
  onRequestPost,
  parseInquiry,
  serviceOf,
  subjectOf,
  TEAM_SIZES,
  TIMINGS,
  type Inquiry,
} from '../functions/api/inquiry.ts';
import { CUBE_PILOT, CUBE_PRODUCTS } from '../src/lib/cube-as-a-service.ts';

const team = {
  name: 'Sam Rivera',
  email: 'sam@example.com',
  company: 'Acme Co',
  role: 'Head of L&D',
  team_size: '10 to 25',
  timing: '1 to 3 months',
  goals: 'Better decisions under pressure.',
};
const store = {
  service: 'cube-stores',
  first_name: 'Jo',
  last_name: 'Park',
  email: 'jo@example.com',
  phone: '(317) 555-0142',
  company: 'Good Games',
  city: 'Indianapolis',
  state: 'IN',
  role: 'Owner',
  cube_night: 'No Cube night yet',
  format: 'Strategy Session',
  timing: 'Within a month',
  goals: 'A weekly night that runs without me.',
};

const formOf = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return form;
};

type Notice = { subject: string; text: string; replyTo?: string };

/** Posts the form with a working NOTIFY binding and a Turnstile check that answers `human`. */
async function post(fields: Record<string, string>, { human = true, env }: { human?: boolean; env?: object } = {}) {
  const notices: Notice[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ success: human }))) as typeof fetch;
  try {
    const response = await onRequestPost({
      request: new Request('https://theludarium.com/api/inquiry', { method: 'POST', body: formOf(fields) }),
      env: (env ?? {
        TURNSTILE_SECRET_KEY: 'secret',
        NOTIFY: {
          fetch: async (_url: string, init?: RequestInit) => {
            notices.push(JSON.parse(String(init?.body)));
            return new Response('{}');
          },
        },
      }) as Parameters<typeof onRequestPost>[0]['env'],
    });
    return { location: response.headers.get('Location'), status: response.status, notices };
  } finally {
    globalThis.fetch = realFetch;
  }
}

// --- The two corporate services: unchanged -------------------------------------------

test('a missing or unknown service counts as a team event', () => {
  assert.equal(serviceOf(formOf({})), 'team');
  assert.equal(serviceOf(formOf({ service: 'nonsense' })), 'team');
  assert.equal(serviceOf(formOf({ service: 'game-theory' })), 'game-theory');
  assert.equal(serviceOf(formOf({ service: 'cube-stores' })), 'cube-stores');
});

test('a name every object carries, like "toString", is not a service', async () => {
  for (const name of ['toString', 'constructor', 'hasOwnProperty', '__proto__']) {
    assert.equal(serviceOf(formOf({ service: name })), 'team', name);
  }
  const sent = await post({ ...team, service: 'toString', 'cf-turnstile-response': 'ok' });
  assert.equal(sent.location, 'https://theludarium.com/corporate-events/thanks/');
  assert.equal(sent.notices[0].subject, 'Corporate event inquiry: Acme Co (10 to 25)');
});

test('team checks keep their order: missing, then email, then the lists, then length', () => {
  // Two problems at once: the earlier check is the one reported.
  assert.deepEqual(parseInquiry(formOf({ ...team, name: '', email: 'sam' })), { error: 'missing' });
  assert.deepEqual(parseInquiry(formOf({ ...team, email: 'sam', timing: 'Someday' })), { error: 'email' });
  assert.deepEqual(parseInquiry(formOf({ ...team, team_size: 'Huge', goals: 'x'.repeat(3001) })), { error: 'missing' });
});

test('a complete team inquiry parses, with the store fields left blank', () => {
  const inquiry = parseInquiry(formOf(team)) as Inquiry;
  assert.equal(inquiry.service, 'team');
  assert.equal(inquiry.teamSize, '10 to 25');
  assert.equal(inquiry.city, '');
  assert.equal(inquiry.cubeNight, '');
  assert.equal(inquiry.format, '');
});

test('a team inquiry still needs every field, a real email, and answers from the lists', () => {
  for (const key of ['name', 'email', 'company', 'role', 'goals', 'team_size', 'timing']) {
    assert.deepEqual(parseInquiry(formOf({ ...team, [key]: '' })), { error: 'missing' }, key);
  }
  assert.deepEqual(parseInquiry(formOf({ ...team, email: 'sam' })), { error: 'email' });
  assert.deepEqual(parseInquiry(formOf({ ...team, team_size: 'Huge' })), { error: 'missing' });
  assert.deepEqual(parseInquiry(formOf({ ...team, timing: 'Someday' })), { error: 'missing' });
  assert.deepEqual(parseInquiry(formOf({ ...team, goals: 'x'.repeat(3001) })), { error: 'long' });
  // Browsers send a line break as two characters, and the box counts it as one. 50 lines of 59
  // come to 2,999 in the box, so they must not come back as too long.
  const lines = Array(50).fill('x'.repeat(59));
  const pasted = parseInquiry(formOf({ ...team, goals: lines.join('\r\n') })) as Inquiry;
  assert.equal(pasted.goals, lines.join('\n'));
  assert.deepEqual(parseInquiry(formOf({ ...team, name: 'x'.repeat(101) })), { error: 'long' });
});

test('the team email reads as it always has', () => {
  const inquiry = parseInquiry(formOf(team)) as Inquiry;
  assert.equal(subjectOf(inquiry), 'Corporate event inquiry: Acme Co (10 to 25)');
  assert.equal(
    emailText(inquiry),
    [
      'New corporate event inquiry from theludarium.com',
      '',
      'Name:       Sam Rivera',
      'Email:      sam@example.com',
      'Company:    Acme Co',
      'Role:       Head of L&D',
      'Team size:  10 to 25',
      'Timing:     1 to 3 months',
      '',
      'Goals:',
      'Better decisions under pressure.',
      '',
      'Reply to this email to answer them directly.',
    ].join('\n'),
  );
  const gameTheory = parseInquiry(formOf({ ...team, service: 'game-theory' })) as Inquiry;
  assert.equal(subjectOf(gameTheory), 'Game theory workshop inquiry: Acme Co (10 to 25)');
  assert.match(emailText(gameTheory), /^New game theory workshop inquiry from theludarium\.com\n/);
});

test('a verified team inquiry is emailed with reply-to and lands on the corporate thank-you page', async () => {
  const sent = await post({ ...team, 'cf-turnstile-response': 'ok' });
  assert.equal(sent.status, 303);
  assert.equal(sent.location, 'https://theludarium.com/corporate-events/thanks/');
  assert.equal(sent.notices.length, 1);
  assert.equal(sent.notices[0].replyTo, 'sam@example.com');
  assert.equal(sent.notices[0].subject, 'Corporate event inquiry: Acme Co (10 to 25)');
});

test('game theory inquiries share the corporate thank-you page and go back to their own form on a problem', async () => {
  const sent = await post({ ...team, service: 'game-theory', 'cf-turnstile-response': 'ok' });
  assert.equal(sent.location, 'https://theludarium.com/corporate-events/thanks/');
  const bad = await post({ ...team, service: 'game-theory', email: 'sam', 'cf-turnstile-response': 'ok' });
  assert.equal(bad.location, 'https://theludarium.com/game-theory-workshops/?error=email#inquire');
  assert.equal(bad.notices.length, 0);
});

test('team problems go back to the corporate form with the error code', async () => {
  const missing = await post({ ...team, goals: '', 'cf-turnstile-response': 'ok' });
  assert.equal(missing.location, 'https://theludarium.com/corporate-events/?error=missing#inquire');
  const robot = await post({ ...team, 'cf-turnstile-response': 'ok' }, { human: false });
  assert.equal(robot.location, 'https://theludarium.com/corporate-events/?error=verify#inquire');
  const noToken = await post(team);
  assert.equal(noToken.location, 'https://theludarium.com/corporate-events/?error=verify#inquire');
  const unset = await post({ ...team, 'cf-turnstile-response': 'ok' }, { env: {} });
  assert.equal(unset.location, 'https://theludarium.com/corporate-events/?error=unavailable#inquire');
});

// --- Game stores ----------------------------------------------------------------------

test('the format choices are the in-person products from the price list, the pilot, and "Not sure yet"', () => {
  const inPerson = CUBE_PRODUCTS.filter((p) => p.tier === 'In person').map((p) => p.name);
  assert.deepEqual(inPerson, ['Strategy Session', 'Half-Day Strategy Lab', 'Full-Day Program', 'Multi-Day Program']);
  // The pilot choice shows while CUBE_PILOT.open is true, so closing the pilot fails no test.
  assert.deepEqual(CUBE_INQUIRY_FORMATS, [...inPerson, ...(CUBE_PILOT.open ? [CUBE_PILOT_CHOICE] : []), 'Not sure yet']);
  assert.equal(CUBE_NIGHT_STAGES.length, 3);
});

test('a complete store inquiry parses without a team size', () => {
  const inquiry = parseInquiry(formOf(store)) as Inquiry;
  assert.equal(inquiry.service, 'cube-stores');
  assert.equal(inquiry.company, 'Good Games');
  assert.equal(inquiry.name, 'Jo Park');
  assert.equal(inquiry.phone, '(317) 555-0142');
  assert.equal(inquiry.city, 'Indianapolis');
  assert.equal(inquiry.state, 'IN');
  assert.equal(inquiry.cubeNight, 'No Cube night yet');
  assert.equal(inquiry.format, 'Strategy Session');
  assert.equal(inquiry.teamSize, '');
});

test('a store may leave the open question blank, and a team size is ignored', () => {
  const inquiry = parseInquiry(formOf({ ...store, goals: '', team_size: 'Huge' })) as Inquiry;
  assert.equal(inquiry.goals, '');
  assert.equal(inquiry.teamSize, '');
  assert.match(emailText(inquiry), /What a win looks like:\n\(left blank\)/);
});

test('a store inquiry needs both names, phone, store, city, state, role, and answers from the lists', () => {
  for (const key of ['first_name', 'last_name', 'email', 'phone', 'company', 'city', 'state', 'role', 'cube_night', 'format', 'timing']) {
    assert.deepEqual(parseInquiry(formOf({ ...store, [key]: '' })), { error: 'missing' }, key);
  }
  assert.deepEqual(parseInquiry(formOf({ ...store, cube_night: 'Maybe' })), { error: 'missing' });
  assert.deepEqual(parseInquiry(formOf({ ...store, format: 'Table Session' })), { error: 'missing' });
  assert.deepEqual(parseInquiry(formOf({ ...store, email: 'jo@' })), { error: 'email' });
  assert.deepEqual(parseInquiry(formOf({ ...store, city: 'x'.repeat(101) })), { error: 'long' });
  assert.deepEqual(parseInquiry(formOf({ ...store, state: 'x'.repeat(51) })), { error: 'long' });
});

test('a store phone number needs 7 to 15 digits and only phone punctuation', () => {
  for (const phone of ['317-555-0142', '+1 317 555 0142', '(317) 555.0142', '5550142']) {
    assert.ok(!('error' in parseInquiry(formOf({ ...store, phone }))), phone);
  }
  for (const phone of ['555-01', 'call me', '317 555 0142 ext 4', '1'.repeat(16)]) {
    assert.deepEqual(parseInquiry(formOf({ ...store, phone })), { error: 'phone' }, phone);
  }
});

test('the team forms still take one name field and ask for no phone', () => {
  const inquiry = parseInquiry(formOf(team)) as Inquiry;
  assert.equal(inquiry.name, 'Sam Rivera');
  assert.equal(inquiry.phone, '');
  assert.equal(inquiry.state, '');
  assert.ok(!/Phone:/.test(emailText(inquiry)));
});

test('every format and stage the form offers is accepted', () => {
  for (const format of CUBE_INQUIRY_FORMATS) {
    for (const stage of CUBE_NIGHT_STAGES) {
      const inquiry = parseInquiry(formOf({ ...store, format, cube_night: stage }));
      assert.ok(!('error' in inquiry), `${format} / ${stage}`);
    }
  }
  for (const timing of TIMINGS) assert.ok(!('error' in parseInquiry(formOf({ ...store, timing }))), timing);
  assert.ok(TEAM_SIZES.length > 0);
});

test('the store email names the person, phone, store, city, state, stage and format, and never a team size', () => {
  const inquiry = parseInquiry(formOf(store)) as Inquiry;
  assert.equal(subjectOf(inquiry), 'Cube night inquiry: Good Games (Strategy Session)');
  const text = emailText(inquiry);
  assert.match(text, /^New Cube night inquiry from theludarium\.com\n/);
  assert.match(text, /Store:\s+Good Games/);
  assert.match(text, /Name:\s+Jo Park/);
  assert.match(text, /Phone:\s+\(317\) 555-0142/);
  assert.match(text, /City:\s+Indianapolis\n/);
  assert.match(text, /State:\s+IN\n/);
  assert.match(text, /Cube night:\s+No Cube night yet/);
  assert.match(text, /Format:\s+Strategy Session/);
  assert.match(text, /A weekly night that runs without me\./);
  assert.ok(!/Team size/.test(text));
});

test('line breaks cannot be smuggled into the one-line fields', () => {
  const inquiry = parseInquiry(formOf({ ...store, company: 'Good\nGames', city: 'Indy\r\nIN' })) as Inquiry;
  assert.equal(inquiry.company, 'Good Games');
  assert.equal(inquiry.city, 'Indy IN');
});

test('a verified store inquiry is emailed and lands on its own thank-you page', async () => {
  const sent = await post({ ...store, format: 'Full-Day Program', 'cf-turnstile-response': 'ok' });
  assert.equal(sent.status, 303);
  assert.equal(sent.location, 'https://theludarium.com/cube-as-a-service/thanks/');
  assert.equal(sent.notices.length, 1);
  assert.equal(sent.notices[0].replyTo, 'jo@example.com');
  assert.equal(sent.notices[0].subject, 'Cube night inquiry: Good Games (Full-Day Program)');
});

test('store problems go back to the booking form on the service page', async () => {
  const missing = await post({ ...store, city: '', 'cf-turnstile-response': 'ok' });
  assert.equal(missing.location, 'https://theludarium.com/cube-as-a-service/?error=missing#bookform');
  assert.equal(missing.notices.length, 0);
  const robot = await post({ ...store, 'cf-turnstile-response': 'ok' }, { human: false });
  assert.equal(robot.location, 'https://theludarium.com/cube-as-a-service/?error=verify#bookform');
  const unset = await post({ ...store, 'cf-turnstile-response': 'ok' }, { env: {} });
  assert.equal(unset.location, 'https://theludarium.com/cube-as-a-service/?error=unavailable#bookform');
});

test('the honeypot pretends to succeed and sends nothing, for every service', async () => {
  for (const [service, { thanks }] of Object.entries(INQUIRY_SERVICES)) {
    const fields = service === 'cube-stores' ? store : { ...team, service };
    const trapped = await post({ ...fields, website: 'https://spam.example', 'cf-turnstile-response': 'ok' });
    assert.equal(trapped.location, `https://theludarium.com${thanks}`, service);
    assert.equal(trapped.notices.length, 0, service);
  }
});

test('every service names a page, an anchor and a thank-you page on this site', () => {
  for (const [service, s] of Object.entries(INQUIRY_SERVICES)) {
    assert.match(s.page, /^\/[a-z-]+\/$/, service);
    assert.match(s.thanks, /^\/[a-z-]+\/thanks\/$/, service);
    assert.match(s.anchor, /^[a-z]+$/, service);
  }
});
