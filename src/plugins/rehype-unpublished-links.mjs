// On the live site, a link to an article or Academy lesson that is not published
// yet (a draft, or a slug that does not exist) renders as plain text instead of
// a dead link.
// When the target article publishes, the next build turns it back into a link.
// Preview builds and local dev show drafts, so links stay links there.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { visit, SKIP } from 'unist-util-visit';

const ARTICLES_DIR = 'src/content/articles';
const LESSONS_DIR = 'src/content/lessons';
const COURSE_LESSONS_DIR = 'src/content/course-lessons';
const GUILD_LESSONS_DIR = 'src/content/guild-lessons';
const COURSES_DIR = 'src/content/courses';
const ACADEMY_PAGES_DIR = 'src/pages/academy';
const ARTICLE_LINK = /^\/articles\/([a-z0-9-]+)\/?(?:[?#].*)?$/;
const LESSON_LINK = /^\/academy\/([a-z0-9-]+)\/([a-z0-9-]+)\/?(?:[?#].*)?$/;
// Academy folders that hold no lessons.
const ACADEMY_PAGES = new Set(['thanks', 'confirmed']);

function publishedIn(dir, prefix = '') {
  const slugs = new Set();
  if (!existsSync(dir)) return slugs;
  for (const file of readdirSync(dir)) {
    if (!/\.mdx?$/.test(file)) continue;
    const text = readFileSync(join(dir, file), 'utf8');
    const frontmatter = text.split('---')[1] ?? '';
    if (!/^draft:\s*true\s*$/m.test(frontmatter)) slugs.add(prefix + file.replace(/\.mdx?$/, ''));
  }
  return slugs;
}

function publishedSlugs() {
  return publishedIn(ARTICLES_DIR);
}

/** True when the course's own file (src/content/courses/<course>.yaml) is marked draft. */
function courseIsDraft(course) {
  const file = join(COURSES_DIR, `${course}.yaml`);
  return existsSync(file) && /^draft:\s*true\s*$/m.test(readFileSync(file, 'utf8'));
}

/** Published lessons in one folder of course folders, as "course/slug". */
function publishedByCourse(dir, skipDraftCourses = false) {
  const lessons = new Set();
  if (!existsSync(dir)) return lessons;
  for (const course of readdirSync(dir, { withFileTypes: true })) {
    if (!course.isDirectory()) continue;
    if (skipDraftCourses && courseIsDraft(course.name)) continue;
    for (const slug of publishedIn(join(dir, course.name), `${course.name}/`)) lessons.add(slug);
  }
  return lessons;
}

/**
 * Published lessons as "course/slug": the Catan lessons, every game course
 * lesson whose course is published, and the Guild lessons.
 */
function publishedLessons() {
  return new Set([
    ...publishedByCourse(LESSONS_DIR),
    ...publishedByCourse(COURSE_LESSONS_DIR, true),
    ...publishedIn(GUILD_LESSONS_DIR, 'guild/'),
  ]);
}

/** True for Academy pages that are not lessons, such as a teach sheet or the Guild toolkit. */
function isAcademyPage(course, name) {
  const own = [`${course}/${name}.astro`, `${course}/${name}`];
  // Pages every game course has (its teach sheet, for one) exist only when the course is published.
  const shared = courseIsDraft(course) ? [] : [`[course]/${name}.astro`];
  return [...own, ...shared].some((path) => existsSync(join(ACADEMY_PAGES_DIR, path)));
}

/** Builds the test for a dead link: one to an article or lesson with no page on the live site. */
export function deadLinkTest() {
  const published = publishedSlugs();
  const lessons = publishedLessons();
  return (href) => {
    const article = href.match(ARTICLE_LINK);
    if (article) return article[1] !== 'category' && !published.has(article[1]);
    const lesson = href.match(LESSON_LINK);
    if (lesson) {
      if (ACADEMY_PAGES.has(lesson[1]) || isAcademyPage(lesson[1], lesson[2])) return false;
      return !lessons.has(`${lesson[1]}/${lesson[2]}`);
    }
    return false;
  };
}

/** @param {{ showDrafts: boolean }} options */
export default function rehypeUnpublishedLinks({ showDrafts }) {
  if (showDrafts) return () => {};
  const isDead = deadLinkTest();
  return (tree) => {
    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName !== 'a' || !parent || index === undefined) return;
      if (!isDead(String(node.properties?.href ?? ''))) return;
      parent.children.splice(index, 1, ...node.children);
      return [SKIP, index];
    });
  };
}
