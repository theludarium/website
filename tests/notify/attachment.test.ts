// Tests for attachments on form notices (workers/notify/src/mime.ts): job
// applications send a resume to the owner's inbox this way. Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMime, isAttachment, safeFilename } from '../../workers/notify/src/mime.ts';

const base = {
  from: 'notices@theludarium.com',
  fromName: 'The Ludarium',
  to: 'owner@example.com',
  subject: 'Application: Workshop Leader, Sam Rivera',
  text: 'Name: Sam\nPhone: 317 555 0100',
  replyTo: 'sam@example.com',
  messageDomain: 'theludarium.com',
};
const pdf = { filename: 'cv.pdf', contentType: 'application/pdf', base64: 'JVBERg==' };
const decode = (body: string) => Buffer.from(body.replace(/\r\n/g, ''), 'base64');

test('buildMime attaches one file as a second part and keeps the text readable', () => {
  const bytes = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256));
  const attachment = { filename: 'Sam Rivera resume.pdf', contentType: 'application/pdf', base64: bytes.toString('base64') };
  const raw = buildMime({ ...base, attachment }, new Date('2026-12-07T12:00:00Z'), 'abc-123');

  assert.ok(raw.includes('\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="=_ludarium_abc123"\r\n\r\n'));
  const parts = raw.split('--=_ludarium_abc123');
  assert.equal(parts.length, 4); // headers, text part, file part, closing "--"
  assert.equal(parts[3], '--\r\n');

  const [textHead, textBody] = parts[1].trim().split('\r\n\r\n');
  assert.ok(textHead.includes('Content-Type: text/plain; charset=utf-8'));
  assert.equal(decode(textBody).toString('utf8'), 'Name: Sam\r\nPhone: 317 555 0100');

  const [fileHead, fileBody] = parts[2].trim().split('\r\n\r\n');
  assert.ok(fileHead.includes('Content-Type: application/pdf; name="Sam Rivera resume.pdf"'));
  assert.ok(fileHead.includes('Content-Disposition: attachment; filename="Sam Rivera resume.pdf"'));
  assert.ok(decode(fileBody).equals(bytes));
  assert.ok(raw.split('\r\n').every((line) => line.length <= 998));
});

test('a notice with no attachment is still one plain-text part', () => {
  const raw = buildMime({ ...base, attachment: null }, new Date(), 'x');
  assert.ok(raw.includes('\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n'));
  assert.ok(!raw.includes('multipart'));
});

test('attachments are checked before they are sent', () => {
  assert.ok(isAttachment(pdf));
  assert.ok(!isAttachment(null));
  assert.ok(!isAttachment('cv.pdf'));
  assert.ok(!isAttachment({ ...pdf, base64: 'not base64!' }));
  assert.ok(!isAttachment({ ...pdf, base64: 'JVBER' })); // not a whole number of base64 groups
  assert.ok(!isAttachment({ ...pdf, base64: '' }));
  assert.ok(!isAttachment({ ...pdf, contentType: 'application/pdf\r\nBcc: evil@example.com' }));
  assert.ok(!isAttachment({ ...pdf, filename: '  ' }));
  assert.throws(() => buildMime({ ...base, attachment: { ...pdf, base64: '%%%' } }));
});

test('file names cannot break out of their header', () => {
  assert.equal(safeFilename('../../etc/passwd'), 'passwd');
  assert.equal(safeFilename('C:\\Users\\sam\\cv.pdf'), 'cv.pdf');
  assert.equal(safeFilename('José Résumé.pdf'), 'Jose Resume.pdf');
  assert.equal(safeFilename('...hidden'), 'hidden');
  assert.equal(safeFilename(''), 'attachment');
  const sneaky = 'cv"\r\nBcc: evil@example.com.pdf';
  assert.ok(!/["\r\n]/.test(safeFilename(sneaky)));
  const raw = buildMime({ ...base, attachment: { ...pdf, filename: sneaky } }, new Date(), 'x');
  assert.ok(!/\r\nBcc:/.test(raw));
});
