// A course file says `emailLessons: false` while the course has no Kit form of its own, so its pages promise no
// lessons by email. This keeps the two in step: once the form is in KIT_COURSE_FORMS, the line has to go, or the
// course would send its lessons without ever saying so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIT_COURSE_FORMS } from '../src/lib/config.ts';

const DIR = join(import.meta.dirname, '../src/content/courses');
const files = readdirSync(DIR).filter((file) => file.endsWith('.yaml'));
const withoutEmails = files
  .filter((file) => /^emailLessons:\s*false\b/m.test(readFileSync(join(DIR, file), 'utf8')))
  .map((file) => file.replace(/\.yaml$/, ''));

test('a course that says it sends no lessons by email has no Kit form of its own', () => {
  assert.ok(files.length > 50);
  for (const slug of withoutEmails) {
    assert.equal(KIT_COURSE_FORMS[slug], undefined, `${slug} has a Kit form: delete "emailLessons: false" from its course file`);
  }
});
