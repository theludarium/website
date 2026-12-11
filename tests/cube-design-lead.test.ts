// Tests for the Cube Design Studio request form (functions/api/cube-design-lead.ts). Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emailText, isPhone, onRequestPost, parseLead, sendWithResend, type Lead } from '../functions/api/cube-design-lead.ts';
import { CDS_LEADS } from '../src/lib/cube-design-studio.ts';

const good = { first_name: 'Sam', last_name: 'Rivera', email: 'sam@example.com', phone: '(317) 555-0100', package: 'full-build' };
const formOf = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return form;
};

test('a complete request parses and names the package', () => {
  const lead = parseLead(formOf(good)) as Lead;
  assert.equal(lead.packageName, 'Full Build');
  assert.match(emailText(lead), /Phone:\s+\(317\) 555-0100/);
});

test('missing fields, bad email, bad phone, and unknown packages are refused', () => {
  assert.deepEqual(parseLead(formOf({ ...good, phone: '' })), { error: 'missing' });
  assert.deepEqual(parseLead(formOf({ ...good, package: 'merch' })), { error: 'missing' });
  assert.deepEqual(parseLead(formOf({ ...good, email: 'sam' })), { error: 'email' });
  assert.deepEqual(parseLead(formOf({ ...good, phone: 'call me' })), { error: 'phone' });
  assert.ok(isPhone('+44 20 7946 0958'));
  assert.ok(!isPhone('12345'));
});

test('Resend gets the lead addressed to lwilson@ with reply-to the lead', async () => {
  let sent: { to: string[]; reply_to: string } | null = null;
  const ok = await sendWithResend(parseLead(formOf(good)) as Lead, 'text', 're_key', (async (_u: string, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body));
    return new Response('{}');
  }) as typeof fetch);
  assert.ok(ok);
  assert.deepEqual(sent!.to, [CDS_LEADS.to]);
  assert.equal(sent!.reply_to, 'sam@example.com');
});

test('a verified request falls back to the notify Worker and lands on the thank-you page', async () => {
  const notices: { subject: string; text: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true }))) as typeof fetch;
  try {
    const res = await onRequestPost({
      request: new Request('https://theludarium.com/api/cube-design-lead', { method: 'POST', body: formOf({ ...good, 'cf-turnstile-response': 'ok' }) }),
      env: {
        TURNSTILE_SECRET_KEY: 's',
        NOTIFY: { fetch: async (_u: string, init?: RequestInit) => { notices.push(JSON.parse(String(init?.body))); return new Response('{}'); } },
      },
    });
    assert.equal(res.headers.get('Location'), 'https://theludarium.com/cube-design-studio/thanks/?package=full-build');
    assert.match(notices[0].subject, /Sam Rivera \(Full Build\)/);
    assert.match(notices[0].text, /follow-up emails/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the honeypot pretends to succeed', async () => {
  const res = await onRequestPost({
    request: new Request('https://theludarium.com/api/cube-design-lead', { method: 'POST', body: formOf({ ...good, website: 'x' }) }),
    env: {},
  });
  assert.equal(res.headers.get('Location'), 'https://theludarium.com/cube-design-studio/thanks/');
});
