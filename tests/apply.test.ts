// Tests for job applications (functions/api/apply.ts): field checks, the resume
// rules, the notice Levi gets, and the Kit signup. Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  RESUME_MAX_BYTES,
  emailText,
  onRequestPost,
  parseApplication,
  subscribeApplicant,
  toBase64,
  type Application,
} from '../functions/api/apply.ts';
import { KIT_APPLICATIONS, POSITIONS } from '../src/lib/careers.ts';

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
const DOCX = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
const role = POSITIONS.find((p) => p.open)!;

const formOf = (fields: Record<string, string>, resume?: File) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (resume) form.append('resume', resume);
  return form;
};

const good = { role: role.slug, first_name: 'Sam', last_name: 'Rivera', email: 'sam@example.com', phone: '(317) 555-0100' };

test('a complete application parses, with or without a resume', async () => {
  const bare = (await parseApplication(formOf(good))) as Application;
  assert.equal(bare.position.slug, role.slug);
  assert.equal(bare.firstName, 'Sam');
  assert.equal(bare.resume, null);

  // A browser sends an empty file input as a nameless, empty file.
  const empty = (await parseApplication(formOf(good, new File([], '')))) as Application;
  assert.equal(empty.resume, null);

  const withPdf = (await parseApplication(formOf(good, new File([PDF], 'my cv FINAL.PDF')))) as Application;
  assert.equal(withPdf.resume!.filename, 'Sam Rivera resume.pdf');
  assert.equal(withPdf.resume!.contentType, 'application/pdf');
  assert.deepEqual([...withPdf.resume!.bytes], [...PDF]);

  const withDocx = (await parseApplication(formOf(good, new File([DOCX], 'cv.docx')))) as Application;
  assert.equal(withDocx.resume!.filename, 'Sam Rivera resume.docx');
});

test('problems come back as the code the page knows how to explain', async () => {
  const errorOf = async (fields: Record<string, string>, resume?: File) =>
    ((await parseApplication(formOf(fields, resume))) as { error: string }).error;

  assert.equal(await errorOf({ ...good, role: 'chief-fun-officer' }), 'role');
  assert.equal(await errorOf({ ...good, last_name: ' ' }), 'missing');
  assert.equal(await errorOf({ ...good, phone: '' }), 'missing');
  assert.equal(await errorOf({ ...good, first_name: 'a'.repeat(61) }), 'long');
  assert.equal(await errorOf({ ...good, email: 'sam at example' }), 'email');
  assert.equal(await errorOf({ ...good, phone: 'call me' }), 'phone');
  assert.equal(await errorOf({ ...good, phone: '555' }), 'phone');
  assert.equal(await errorOf(good, new File([PDF], 'resume.pages')), 'resume_type');
  // The name says PDF but the bytes do not.
  assert.equal(await errorOf(good, new File(['MZ not a pdf'], 'resume.pdf')), 'resume_type');
  assert.equal(await errorOf(good, new File([new Uint8Array(RESUME_MAX_BYTES + 1)], 'resume.pdf')), 'resume_size');
});

test('phone numbers people really type are accepted', async () => {
  for (const phone of ['317-555-0100', '317.555.0100', '+1 317 555 0100', '3175550100', '(317) 555-0100 x12', '317 555 0100 ext. 4']) {
    const parsed = await parseApplication(formOf({ ...good, phone }));
    assert.ok(!('error' in parsed), phone);
  }
});

test('a closed position takes no applications', async () => {
  const position = POSITIONS[0];
  const was = position.open;
  position.open = false;
  try {
    assert.deepEqual(await parseApplication(formOf({ ...good, role: position.slug })), { error: 'role' });
  } finally {
    position.open = was;
  }
});

test('the notice to Levi names the role and says whether a resume came', async () => {
  const withPdf = (await parseApplication(formOf(good, new File([PDF], 'cv.pdf')))) as Application;
  const text = emailText(withPdf);
  assert.ok(text.includes(`Role:    ${role.title}`));
  assert.ok(text.includes('Name:    Sam Rivera'));
  assert.ok(text.includes('Phone:   (317) 555-0100'));
  assert.ok(text.includes('Resume:  attached (1 KB)'));
  assert.ok(emailText({ ...withPdf, resume: null }).includes('Resume:  none attached'));
  assert.ok(!text.includes('\u2014'));
});

test('toBase64 round-trips bytes, including files larger than one chunk', () => {
  const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
  assert.deepEqual([...Buffer.from(toBase64(bytes), 'base64')], [...bytes]);
  assert.equal(toBase64(PDF), Buffer.from(PDF).toString('base64'));
});

test('subscribeApplicant creates, tags and starts the sequence through the Kit API, name and email only', async () => {
  const application = (await parseApplication(formOf(good, new File([PDF], 'cv.pdf')))) as Application;
  const calls: { url: string; key: string | null; body: Record<string, unknown> }[] = [];
  const accept = async (url: string, init?: RequestInit) => {
    calls.push({ url, key: new Headers(init?.headers).get('X-Kit-Api-Key'), body: JSON.parse(String(init?.body)) });
    return new Response('{}', { status: 201 });
  };

  assert.equal(await subscribeApplicant(application, 'key-1', accept), true);
  assert.deepEqual(
    calls.map((c) => c.url),
    [
      'https://api.kit.com/v4/subscribers',
      `https://api.kit.com/v4/tags/${KIT_APPLICATIONS.tagId}/subscribers`,
      `https://api.kit.com/v4/sequences/${KIT_APPLICATIONS.sequenceId}/subscribers`,
    ],
  );
  assert.ok(calls.every((c) => c.key === 'key-1'));
  // Confirmed at once, so Kit sends no "confirm your subscription" email.
  assert.deepEqual(calls[0].body, {
    email_address: 'sam@example.com',
    first_name: 'Sam',
    state: 'active',
    fields: { last_name: 'Rivera' },
  });
  assert.deepEqual(calls[1].body, { email_address: 'sam@example.com' });
  assert.deepEqual(calls[2].body, { email_address: 'sam@example.com' });
  assert.ok(!JSON.stringify(calls).includes('317'), 'the phone number never goes to Kit');

  // No key: nothing is sent.
  calls.length = 0;
  assert.equal(await subscribeApplicant(application, undefined, accept), false);
  assert.equal(calls.length, 0);

  const quiet = console.error;
  console.error = () => {};
  try {
    // Kit refuses the subscriber: stop there.
    let count = 0;
    const refuse = async () => {
      count += 1;
      return new Response('no', { status: 401 });
    };
    assert.equal(await subscribeApplicant(application, 'key-1', refuse), false);
    assert.equal(count, 1);
    // The tag or the sequence is refused: not a full success.
    for (const part of ['/tags/', '/sequences/']) {
      const partly = async (url: string) => new Response('{}', { status: url.includes(part) ? 422 : 201 });
      assert.equal(await subscribeApplicant(application, 'key-1', partly), false);
    }
    const down = async () => {
      throw new Error('down');
    };
    assert.equal(await subscribeApplicant(application, 'key-1', down), false);
  } finally {
    console.error = quiet;
  }
});

test('the Function turns bots and broken setups away before reading the application', async () => {
  const post = (form: FormData, env = {}) =>
    onRequestPost({ request: new Request('https://theludarium.com/api/apply', { method: 'POST', body: form }), env });

  // Honeypot filled: pretend it worked.
  const bot = await post(formOf({ ...good, website: 'https://spam.example' }));
  assert.equal(bot.status, 303);
  assert.equal(bot.headers.get('Location'), 'https://theludarium.com/careers/thanks/');

  const quiet = console.error;
  console.error = () => {};
  try {
    const broken = await post(formOf(good));
    assert.equal(broken.headers.get('Location'), `https://theludarium.com/careers/${role.slug}/?error=unavailable#apply`);
  } finally {
    console.error = quiet;
  }

  // No Turnstile token: back to the role's form.
  const noToken = await post(formOf(good), { NOTIFY: { fetch: async () => new Response('{}') }, TURNSTILE_SECRET_KEY: 'x' });
  assert.equal(noToken.headers.get('Location'), `https://theludarium.com/careers/${role.slug}/?error=verify#apply`);

  // Too big to read: there is no role to go back to.
  const huge = await onRequestPost({
    request: new Request('https://theludarium.com/api/apply', {
      method: 'POST',
      headers: { 'Content-Length': String(RESUME_MAX_BYTES * 2), 'Content-Type': 'multipart/form-data; boundary=x' },
      body: '--x--',
    }),
    env: {},
  });
  assert.equal(huge.headers.get('Location'), 'https://theludarium.com/careers/?error=resume_size');
});

test('a real application emails Levi with the resume, joins Kit, and flags a dropped file', async () => {
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  let kitBody = '';
  // Stand in for Turnstile (always human) and the Kit API (always accepts).
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('turnstile')) return new Response('{"success":true}');
    kitBody += String(init?.body);
    return new Response('{}', { status: 201 });
  }) as typeof fetch;

  const run = async (workerReply: string, kitKey: string | null = 'key-1') => {
    const notices: Record<string, any>[] = [];
    const env = {
      TURNSTILE_SECRET_KEY: 'x',
      KIT_API_KEY: kitKey ?? undefined,
      NOTIFY: {
        fetch: async (_url: string, init?: RequestInit) => {
          notices.push(JSON.parse(String(init?.body)));
          return new Response(workerReply);
        },
      },
    };
    const form = formOf({ ...good, 'cf-turnstile-response': 'token' }, new File([PDF], 'cv.pdf'));
    const res = await onRequestPost({ request: new Request('https://theludarium.com/api/apply', { method: 'POST', body: form }), env });
    return { location: res.headers.get('Location'), notices };
  };

  try {
    const ok = await run('{"sent":true,"attached":true}');
    assert.equal(ok.location, 'https://theludarium.com/careers/thanks/');
    assert.equal(ok.notices.length, 1);
    assert.equal(ok.notices[0].subject, `Application: ${role.title}, Sam Rivera`);
    assert.equal(ok.notices[0].replyTo, 'sam@example.com');
    assert.deepEqual(ok.notices[0].attachment, {
      filename: 'Sam Rivera resume.pdf',
      contentType: 'application/pdf',
      base64: Buffer.from(PDF).toString('base64'),
    });
    assert.equal(calls.filter((url) => url.startsWith('https://api.kit.com/v4/')).length, 3);
    assert.ok(kitBody.includes('"email_address":"sam@example.com"'));
    assert.ok(!kitBody.includes('317'), 'the phone number never goes to Kit');

    // An older Worker sends the email without the file and does not say `attached`.
    const dropped = await run('{"sent":true}');
    assert.equal(dropped.location, 'https://theludarium.com/careers/thanks/');
    assert.equal(dropped.notices.length, 2);
    assert.equal(dropped.notices[1].subject, "Resume missing from Sam Rivera's application");
    assert.ok(dropped.notices[1].text.includes('wrangler deploy'));

    // No Kit key on the project: the application still counts, Kit is not called, and Levi is told why.
    calls.length = 0;
    const noKey = await run('{"sent":true,"attached":true}', null);
    assert.equal(noKey.location, 'https://theludarium.com/careers/thanks/');
    assert.ok(!calls.some((url) => url.includes('kit.com')));
    assert.equal(noKey.notices.length, 2);
    assert.equal(noKey.notices[1].subject, 'Kit did not take the application from Sam Rivera');
    assert.ok(noKey.notices[1].text.includes('KIT_API_KEY'));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the careers pages carry no pay figures', () => {
  // Levi keeps the numbers off the site (2026-12-07). Pay is described in words.
  const text = JSON.stringify(POSITIONS);
  assert.ok(!/\$\s?\d/.test(text), 'a dollar amount');
  assert.ok(!/\d+\s?%/.test(text), 'a percentage');
  assert.ok(!/\d+\s+(?:an|per)\s+hour/i.test(text), 'an hourly rate');
});
