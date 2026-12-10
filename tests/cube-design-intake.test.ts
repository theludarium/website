// Tests for the Cube Design Studio intake (functions/api/cube-design-intake.ts). Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emailText, onRequestPost, parseIntake, type Intake } from '../functions/api/cube-design-intake.ts';

const good: Record<string, string> = {
  name: 'Sam Rivera',
  email: 'sam@example.com',
  time_zone: 'America/Indiana/Indianapolis',
  project: 'New Cube',
  one_sentence: 'A peasant Cube built around the graveyard.',
  size: '360',
  power: 'Pauper or peasant',
  format: 'Paper',
  budget: 'Under $100',
  players: 'Six friends, every other Friday',
  experience: 'Mixed',
  feel: 'Lots of interaction and close games.',
  success: 'A Cube we want to draft every week.',
  recording: 'Yes',
  feature: 'Maybe later',
  heard_from: 'Cube Commonwealth',
  policies: 'yes',
};

const formOf = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return form;
};

test('a complete new-Cube intake parses without the redesign fields', () => {
  const intake = parseIntake(formOf(good)) as Intake;
  assert.equal(intake.name, 'Sam Rivera');
  assert.equal(intake.cubeCobra, '');
  assert.match(emailText(intake), /CubeCobra:\s+\(blank\)/);
  assert.match(emailText(intake), /Agreed to the client policies: yes/);
});

test('a redesign needs the CubeCobra link and both redesign answers', () => {
  const redesign = { ...good, project: 'Redesign' };
  assert.deepEqual(parseIntake(formOf(redesign)), { error: 'redesign' });
  const full = { ...redesign, cubecobra: 'https://cubecobra.com/cube/overview/abc', love: 'The removal suite', frustrations: 'Blue always wins' };
  assert.equal((parseIntake(formOf(full)) as Intake).project, 'Redesign');
  assert.deepEqual(parseIntake(formOf({ ...full, cubecobra: 'my cube' })), { error: 'url' });
});

test('the policies box, choices, and email are checked', () => {
  const { policies: _drop, ...noPolicies } = good;
  assert.deepEqual(parseIntake(formOf(noPolicies)), { error: 'policies' });
  assert.deepEqual(parseIntake(formOf({ ...good, size: '999' })), { error: 'missing' });
  assert.deepEqual(parseIntake(formOf({ ...good, email: 'not-an-email' })), { error: 'email' });
  assert.deepEqual(parseIntake(formOf({ ...good, feel: 'x'.repeat(3001) })), { error: 'long' });
});

test('the honeypot pretends to succeed, and a missing setup sends people back', async () => {
  const post = (fields: Record<string, string>, env = {}) =>
    onRequestPost({ request: new Request('https://theludarium.com/api/cube-design-intake', { method: 'POST', body: formOf(fields) }), env });
  const trap = await post({ ...good, website: 'spam' });
  assert.equal(trap.headers.get('Location'), 'https://theludarium.com/cube-design-studio/intake/thanks/');
  const unset = await post(good);
  assert.equal(unset.headers.get('Location'), 'https://theludarium.com/cube-design-studio/intake/?error=unavailable#intake');
});

test('a verified intake is emailed with reply-to set to the client', async () => {
  const sent: { replyTo?: string; subject: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true }))) as typeof fetch;
  try {
    const env = {
      TURNSTILE_SECRET_KEY: 'secret',
      NOTIFY: {
        fetch: async (_url: string, init?: RequestInit) => {
          sent.push(JSON.parse(String(init?.body)));
          return new Response(JSON.stringify({ attached: false }));
        },
      },
    };
    const res = await onRequestPost({
      request: new Request('https://theludarium.com/api/cube-design-intake', { method: 'POST', body: formOf({ ...good, 'cf-turnstile-response': 'ok' }) }),
      env,
    });
    assert.equal(res.headers.get('Location'), 'https://theludarium.com/cube-design-studio/intake/thanks/');
    assert.equal(sent[0].replyTo, 'sam@example.com');
    assert.match(sent[0].subject, /Cube Design Studio intake: Sam Rivera/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
