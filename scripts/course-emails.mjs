// Builds the Kit sequence emails for a game course from its lessons, one email
// per lesson, following docs/academy/LESSON-EMAIL.md. Writes JSON (for loading
// into Kit) and an HTML preview to the folder given as the last argument.
//   node scripts/course-emails.mjs <slug> [<slug> ...] <out-dir>
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const args = process.argv.slice(2);
const out = args.pop();
const SITE = 'https://theludarium.com';
const PAUSE = `${SITE}/academy/?utm_source=kit&amp;utm_medium=email&amp;utm_campaign=academy&amp;utm_content=pause`;

// Ludarium Letters one-click join (src/lib/letters.ts, Kit rules 5743249 to 5743252).
// Every course gets a letters email after lesson 3 and a letters block in its
// last lesson; magic and cube-draft lead with the Cube letter, the rest with Tabletop.
const joinUrl = (k) => `${SITE}/newsletter/joined/${k}/?utm_source=kit&amp;utm_medium=email&amp;utm_campaign=letters&amp;utm_content=join-${k}`;
const LETTERS = {
  tabletop: { name: 'the Tabletop letter', day: 'Tuesday', blurb: 'One game worth trying and who it is for, one hosting or teaching idea, the newest guides, and new free Academy lessons.', short: 'one game worth trying, hosting ideas, and new free Academy lessons' },
  general: { name: 'the General letter', day: 'Friday', blurb: 'The big picture. One idea about playing together, one game and who it is for, the best of what we published, and the highlights from the other letters.', short: 'the big picture and the best of the week' },
  cube: { name: 'the Cube letter', day: 'Wednesday', blurb: 'Magic Cube, every week. What is new from us, one Cube or creator worth your attention, and Cube Commonwealth news.', short: 'Magic Cube news, guides, and Cube Commonwealth' },
  design: { name: 'the Design letter', day: 'Monday', blurb: 'Tabletop game design. One design idea worth stealing, one game taken apart to see why it works, and a prototyping or playtesting tip.', short: 'tabletop game design, ideas, and playtesting tips' },
  industry: { name: 'the Industry letter', day: 'Thursday', blurb: "The business of tabletop. The week's news and what it means, one number worth knowing, and one company or creator doing something smart.", short: 'the business of tabletop' },
};
const CUBE_LEAD = ['magic', 'cube-draft'];
const letterOrder = (lead) => [lead, ...['tabletop', 'design', 'general', 'cube', 'industry'].filter((k) => k !== lead)];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const seriesLabel = (t) => `<p><span style="font-size:12px"><span style="color:#7f5510"><strong>${esc(t)}</strong></span></span></p>`;
const plain = (md) =>
  md
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const sentences = (text, n) => (text.match(/[^.!?]+[.!?]+(\s|$)/g) || [text]).slice(0, n).join('').trim();
const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six'];

fs.mkdirSync(out, { recursive: true });
for (const slug of args) {
  const course = parse(fs.readFileSync(`src/content/courses/${slug}.yaml`, 'utf8'));
  const dir = `src/content/course-lessons/${slug}`;
  const lessons = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => {
      const raw = fs.readFileSync(path.join(dir, f), 'utf8');
      const [, fm, body] = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
      return { file: f.replace(/\.md$/, ''), ...parse(fm), body };
    })
    .filter((l) => !l.draft)
    .sort((a, b) => a.order - b.order);
  const total = lessons.length;
  const levels = course.levels || [];
  const emails = lessons.map((l, i) => {
    const n = l.order;
    const lv = levels.find((x) => x.level === l.level);
    const newLevel = lv && (i === 0 || lessons[i - 1].level !== l.level);
    const firstPara = l.body.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('#') && !p.startsWith('<!--') && !p.startsWith('!['));
    const hook = sentences(plain(firstPara || ''), 2);
    const utm = `utm_source=kit&amp;utm_medium=email&amp;utm_campaign=course-${slug}&amp;utm_content=lesson-${n}`;
    const url = `${SITE}/academy/${slug}/${l.file}/?${utm}`;
    const sheet = `${SITE}/academy/${slug}/teach-sheet/?utm_source=kit&amp;utm_medium=email&amp;utm_campaign=course-${slug}&amp;utm_content=teach-sheet`;
    const lead = CUBE_LEAD.includes(slug) ? 'cube' : 'tabletop';
    let ps = '';
    if (n === 1) ps = 'Hit reply and tell me the one rule that confused your table. It helps shape the lessons.';
    else if (n === 2) ps = `Forward this to your game group, and print the <a href="${sheet}">one-page teach sheet</a> for the table.`;
    else if (n === total) ps = `That is the whole course. If you are near Indianapolis, <a href="${SITE}/lounges/indianapolis/?utm_source=kit&amp;utm_medium=email&amp;utm_campaign=course-${slug}&amp;utm_content=finish">join the Indianapolis list</a> for first word on local learn-to-play nights as The Ludarium grows.`;
    const parts = [
      `<p>Hi {{ subscriber.first_name | default: "there" }},</p>`,
      newLevel && l.level > 0
        ? `<p><em>You just reached Level ${lv.level}: ${esc(lv.name)} (${esc(lv.label)}).</em> By the end of it you will be able to ${esc(lv.outcome.charAt(0).toLowerCase() + lv.outcome.slice(1))}</p>`
        : '',
      `<p><strong>Lesson ${n} of ${total}${lv ? ` &middot; Level ${lv.level}, ${esc(lv.name)}` : ''}: ${esc(l.title)}</strong></p>`,
      `<p>${esc(hook)}</p>`,
      `<p><strong>The one idea:</strong> ${esc(l.oneIdea)}</p>`,
      `<p><a href="${url}"><strong>Read lesson ${n} &rarr;</strong></a></p>`,
      `<p><strong>At your next game:</strong> ${esc(l.tryThis)}</p>`,
      // These four links sit inside a sentence, so they stay plain. A bold link alone on
      // its own line is the button (see docs/newsletter/KIT-SETUP.md, "The main link is a button").
      ...(n === total
        ? [
            `<p><strong>The lessons end here. The letters do not have to.</strong> If you want a weekly email from The Ludarium, pick one with one click. You already confirmed your email, so there is no form.</p>`,
            ...letterOrder(lead).map((k) => `<p><a href="${joinUrl(k)}">Add me to ${LETTERS[k].name}</a>, every ${LETTERS[k].day}: ${LETTERS[k].short}.</p>`),
          ]
        : []),
      `<p>Levi</p>`,
      `<p>The Ludarium</p>`,
      ps ? `<p>P.S. ${ps}</p>` : '',
      `<p style="font-size:13px;color:#6b5f52">Busy stretch? <a href="${PAUSE}">Pause your Academy lessons for two weeks</a>. They pick up where you left off.</p>`,
    ].filter(Boolean);
    const preview = l.oneIdea.length > 90 ? l.oneIdea.slice(0, l.oneIdea.lastIndexOf(' ', 88)) + '...' : l.oneIdea;
    return { n, subject: l.emailSubject, preview, html: parts.join('\n') };
  });
  // The letters email goes right after lesson 3, on the same Tue/Fri schedule.
  const lead = CUBE_LEAD.includes(slug) ? 'cube' : 'tabletop';
  const game = course.game;
  const lettersEmail = {
    n: 'letters',
    subject: `Want more than ${game}?`,
    preview: 'Five free weekly letters from The Ludarium. One click adds you, and your lessons keep coming.',
    html: [
      `<p>Hi {{ subscriber.first_name | default: "there" }},</p>`,
      `<p>A quick break from your ${esc(game)} lessons. The next one comes on its usual day.</p>`,
      `<p>Besides the Academy, The Ludarium sends five free weekly letters. Each one is its own email, and you only get the ones you pick. Since you are learning ${esc(game)}, ${LETTERS[lead].name} is the natural next step.</p>`,
      ...letterOrder(lead).flatMap((k) => [
        `<p><strong>${cap(LETTERS[k].name)}, every ${LETTERS[k].day}.</strong> ${esc(LETTERS[k].blurb)}</p>`,
        `<p><a href="${joinUrl(k)}"><strong>Add me to ${LETTERS[k].name} &rarr;</strong></a></p>`,
      ]),
      `<p>One click is all it takes. You already confirmed your email for the course, so there is no form to fill in. Not for you? Do nothing, and your lessons carry on as before.</p>`,
      `<p>Levi</p>`,
      `<p>The Ludarium</p>`,
      `<p style="font-size:13px;color:#6b5f52">Busy stretch? <a href="${PAUSE}">Pause your Academy lessons for two weeks</a>. They pick up where you left off.</p>`,
    ].join('\n'),
  };
  if (emails.length > 3) emails.splice(3, 0, lettersEmail);
  // Series label (Levi, 2026-12-04): every subject starts with "<Game> Course: " and every body opens
  // with "<GAME> COURSE · EMAIL X OF N", so a reader with many Ludarium emails can tell them apart.
  const SHORT = { 'Magic: The Gathering': 'Magic', 'Dune: Imperium': 'Dune Imperium', 'Brass: Birmingham': 'Brass Birmingham', 'Cube draft': 'Cube Draft' };
  const series = `${SHORT[game] || game} Course`;
  emails.forEach((e, i) => {
    e.subject = `${series}: ${e.subject}`;
    e.html = `${seriesLabel(`${series.toUpperCase()} · EMAIL ${i + 1} OF ${emails.length}`)}\n${e.html}`;
  });
  fs.writeFileSync(path.join(out, `${slug}.json`), JSON.stringify({ slug, game: course.game, title: course.title, emails }, null, 1));
  fs.writeFileSync(
    path.join(out, `${slug}.html`),
    `<meta charset="utf-8"><body style="max-width:640px;margin:auto;font-family:system-ui">` +
      emails.map((e) => `<hr><h3>${e.n}. ${esc(e.subject)}</h3><p style="color:#888">${esc(e.preview)}</p>${e.html}`).join('\n'),
  );
  const dash = emails.filter((e) => /[\u2013\u2014]/.test(e.subject + e.preview + e.html)).length;
  console.log(`${slug}: ${emails.length} emails${dash ? `, ${dash} with dashes` : ''}`);
}
