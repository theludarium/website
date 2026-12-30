import { topPickSchema } from './lib/top-picks';
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { CATEGORIES } from '@/lib/site';
import { LEVEL_NAMES } from '@/lib/academy-levels';
import { KIT_OFFER_KEYS, LETTERS_KEYS } from '@/lib/config';
import { GUILD_TOOL_SLUGS } from '@/lib/guild-tools';

const categoryNames = CATEGORIES.map((c) => c.name) as [string, ...string[]];

// The games a page is about, as On the Table slugs (the tracker's game list,
// theludarium/on-the-table data/games_seed.csv). Each page lists every game it
// covers; they become <meta name="ott:games"> and the page's /ott-manifest.json entry.
const games = z
  .array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Game slugs are lowercase words joined by hyphens, like "ticket-to-ride".'))
  .default([]);

// Frontmatter contract for every article (see CLAUDE.md, "Article content model").
// Files live in src/content/articles/; the file name becomes the URL slug.
const articles = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/articles' }),
  schema: ({ image }) =>
    z
      .object({
        title: z.string().min(1),
        description: z
          .string()
          .min(150, 'Description should be 150 to 160 characters (it becomes the search snippet).')
          .max(160, 'Description should be 150 to 160 characters (it becomes the search snippet).'),
        pubDate: z.coerce.date(),
        updatedDate: z.coerce.date().optional(),
        category: z.enum(categoryNames),
        tags: z.array(z.string()).default([]),
        heroImage: image().optional(),
        heroAlt: z.string().optional(),
        // false shows heroImage only on article cards and in social shares, not at
        // the top of the article. Used on buying lists, where the photo would push
        // the quick answer and top picks below the fold.
        heroOnPage: z.boolean().default(true),
        draft: z.boolean().default(false),
        games,
        // Optional newsletter offer (a key of KIT_OFFER_FORMS in src/lib/config.ts):
        // swaps the end-of-article signup for that offer's copy and Kit form.
        offer: z.enum(KIT_OFFER_KEYS).optional(),
        // Optional Ludarium Letter for the end-of-article signup (a key of
        // KIT_LETTERS_FORMS). Unset means the category's letter, or general.
        letters: z.enum(LETTERS_KEYS).optional(),
        // Optional shorter title for the browser tab and search results (the site
        // name is appended, so aim for 55 characters or fewer). The H1 stays `title`.
        seoTitle: z.string().max(60).optional(),
        // Optional top picks box above the body (src/components/TopPicks.astro):
        // up to three games with who each suits and an Amazon button.
        topPicks: z.array(topPickSchema).min(1).max(3).optional(),
        topPicksHeading: z.string().max(60).optional(),
      })
      .refine((data) => !data.heroImage || (data.heroAlt && data.heroAlt.length > 0), {
        message: 'heroAlt is required when heroImage is set.',
        path: ['heroAlt'],
      }),
});

// Free Academy lessons (see DECISIONS.md, 2026-10-22). Files live in
// src/content/lessons/<course>/<slug>.md and publish at /academy/<course>/<slug>/.
// Paid lessons never live in this repo. Drafts can be bare scaffolds; a
// published lesson must have its one idea, a Level check, and (except the
// last lesson) a teaser for the next one.
const levelCheckQuestion = z
  .object({
    question: z.string().min(1),
    options: z.array(z.string().min(1)).min(2).max(5),
    answer: z.enum(['A', 'B', 'C', 'D', 'E']),
    explain: z.string().min(1),
  })
  .refine((q) => q.answer.charCodeAt(0) - 65 < q.options.length, {
    message: 'answer must be the letter of one of the options (A is the first).',
    path: ['answer'],
  });

const lessons = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/lessons' }),
  schema: z
    .object({
      title: z.string().min(1),
      description: z
        .string()
        .min(150, 'Description should be 150 to 160 characters (it becomes the search snippet).')
        .max(160, 'Description should be 150 to 160 characters (it becomes the search snippet).'),
      course: z.enum(['catan']),
      level: z.number().int().min(0).max(5),
      levelName: z.enum(LEVEL_NAMES),
      order: z.number().int().min(1).max(40),
      emailSubject: z.string().min(1),
      pubDate: z.coerce.date(),
      updatedDate: z.coerce.date().optional(),
      draft: z.boolean().default(false),
      // Games beyond the course's own (a lesson's page lists both).
      games,
      oneIdea: z.string().optional(),
      levelCheck: z.array(levelCheckQuestion).max(3).optional(),
      nextTeaser: z.string().optional(),
    })
    .refine((d) => LEVEL_NAMES[d.level] === d.levelName, {
      message: 'levelName must match level (0 Settler, 1 Homesteader, 2 Trader, 3 Strategist, 4 Contender, 5 Champion).',
      path: ['levelName'],
    })
    .refine((d) => d.draft || (d.oneIdea && d.oneIdea.length > 0), {
      message: 'A published lesson needs its one idea (oneIdea).',
      path: ['oneIdea'],
    })
    .refine((d) => d.draft || (d.levelCheck && d.levelCheck.length >= 2), {
      message: 'A published lesson needs a Level check with 2 or 3 questions.',
      path: ['levelCheck'],
    }),
});

// Game courses (everything in the Academy except the level-based Catan course).
// One YAML file per course in src/content/courses/<slug>.yaml; its lessons live
// in src/content/course-lessons/<slug>/<lesson-slug>.md. See docs/academy/COURSES.md.
const description150 = z
  .string()
  .min(150, 'Description should be 150 to 160 characters (it becomes the search snippet).')
  .max(160, 'Description should be 150 to 160 characters (it becomes the search snippet).');

const courses = defineCollection({
  loader: glob({ pattern: '*.yaml', base: './src/content/courses' }),
  schema: z.object({
    /** The Ludarium's own course title; the game is named in `game`. */
    title: z.string().min(1),
    game: z.string().min(1),
    /** full: 8 lessons. masterclass: 7. teach-tonight: a teach sheet and 2 lessons. tcg: 8 public lessons. */
    format: z.enum(['full', 'masterclass', 'teach-tonight', 'tcg']),
    /** Catalog group. Leave it out for board games; TCG courses fall under Trading card games by format. */
    group: z.enum(['Board games', 'Trading card games', 'Roleplaying games', 'Skills']).optional(),
    /** Sort order in the Academy catalog, lowest first. */
    order: z.number().int(),
    wave: z.string(),
    draft: z.boolean().default(false),
    publisher: z.string().min(1),
    notice: z.string().min(1),
    rulesEdition: z.string().min(1),
    rulesSource: z.url(),
    players: z.string(),
    playTime: z.string(),
    ages: z.string().optional(),
    promise: z.string().min(1),
    /** Course page meta description and catalog card text. */
    description: description150,
    audience: z.array(z.string()).min(2).max(4),
    afterLesson3: z.string().min(1),
    afterLesson8: z.string().min(1),
    faq: z.array(z.object({ q: z.string(), a: z.string() })).min(3).max(6),
    teachSheet: z.object({
      goal: z.string(),
      setup: z.array(z.string()).min(2).max(8),
      turn: z.array(z.string()).min(2).max(8),
      scoring: z.array(z.string()).min(1).max(8),
      endGame: z.string(),
      tips: z.array(z.string()).length(3),
      /** Section headings, for games where "On your turn" or "Scoring" do not fit (a roleplaying game). */
      labels: z
        .object({
          setup: z.string().optional(),
          turn: z.string().optional(),
          scoring: z.string().optional(),
          endGame: z.string().optional(),
          tips: z.string().optional(),
        })
        .optional(),
    }),
    /** Alt text for the original setup diagram at public/academy/<slug>/setup.svg. */
    diagramAlt: z.string().min(1),
    /** Article slugs that pair with the course. */
    related: z.array(z.string()).default([]),
    /** The games the course teaches, as On the Table slugs; every course page, lesson and teach sheet carries them. */
    games,
    /**
     * Optional free download behind a Kit form (a key of KIT_OFFER_FORMS in src/lib/config.ts), such as a
     * print-and-play board. The course page shows it below the hero and each lesson's end signup becomes it.
     */
    offer: z.enum(KIT_OFFER_KEYS).optional(),
    /** Alt text for the offer's preview picture at public/academy/<slug>/print-and-play.svg. */
    offerImageAlt: z.string().optional(),
    /**
     * The course's level ladder, like Catan's: Level 0 (learn to play) up to at most
     * Level 5 (the championship path). Light games stop earlier. Each lesson names its level.
     */
    levels: z
      .array(
        z.object({
          level: z.number().int().min(0).max(5),
          /** The level's own name, themed to the game (Catan's are Settler to Champion). */
          name: z.string().min(1),
          /** Plain label: Learn to play, Beginner, Intermediate, Advanced, Tournament ready, The championship path. */
          label: z.string().min(1),
          /** What a reader can do after the level. */
          outcome: z.string().min(1),
        }),
      )
      .min(3)
      .max(6)
      .optional(),
    /** YouTube video id, once the teach video exists. */
    videoId: z.string().optional(),
    /**
     * Set to false while the course has no Kit form and email series of its own (docs/academy/COURSE-EMAILS.md).
     * Its pages then offer the Tabletop letter and promise no lessons by email. Remove the line when the form
     * goes into KIT_COURSE_FORMS (tests/course-emails.test.ts checks that the two agree).
     */
    emailLessons: z.boolean().default(true),
    tcg: z
      .object({
        starter: z.string(),
        firstEvent: z.string(),
        rulesAsOf: z.string(),
      })
      .optional(),
  }),
});

const courseLessons = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/course-lessons' }),
  schema: z.object({
    title: z.string().min(1),
    description: description150,
    course: z.string().min(1),
    order: z.number().int().min(1).max(40),
    /** The lesson's level, when the course has a level ladder. */
    level: z.number().int().min(0).max(5).optional(),
    emailSubject: z.string().min(1),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    draft: z.boolean().default(false),
    oneIdea: z.string().min(1),
    /** The "do this at your next game" line every lesson ends with. */
    tryThis: z.string().min(1),
    nextTeaser: z.string().optional(),
    // Games beyond the course's own (a lesson's page lists both).
    games,
  }),
});

// The Ludarium Guild of Game Guides (src/lib/guild.ts): the Academy's skills
// program on teaching board games. One file per lesson in
// src/content/guild-lessons/<slug>.md, published at /academy/guild/<slug>/.
// Writer's guide: docs/academy/GUILD.md.
const guildLessons = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/guild-lessons' }),
  schema: z
    .object({
      title: z.string().min(1),
      description: description150,
      /** Module 0 (mindset) to 7 (the capstone). */
      module: z.number().int().min(0).max(7),
      /** Position in the whole program, 1 to 35, never stepping back a module. */
      order: z.number().int().min(1).max(40),
      emailSubject: z.string().min(1),
      pubDate: z.coerce.date(),
      updatedDate: z.coerce.date().optional(),
      draft: z.boolean().default(false),
      oneIdea: z.string().min(1),
      /** The drill: one thing to do before the next lesson. */
      drill: z.string().min(1),
      nextTeaser: z.string().optional(),
      /** The toolkit item the drill uses, shown in a box on the lesson. */
      tool: z.enum(GUILD_TOOL_SLUGS).optional(),
      /** Two or three self-check questions, same shape as the Catan Level check. */
      check: z.array(levelCheckQuestion).min(2).max(3),
      // Games the lesson uses as worked examples, as On the Table slugs.
      games,
    })
    .refine((d) => d.module === 7 || (d.nextTeaser && d.nextTeaser.length > 0), {
      message: 'Every lesson before the capstone module needs a nextTeaser.',
      path: ['nextTeaser'],
    }),
});


// Keeper Stories: one interview with a Keeper about one copy of a serialized
// Magic card, shown on that copy's page (/keepers/<set>/<card>/<number>/).
// The body is the written version of the conversation; the video lives on The
// Ludarium's YouTube channel. Guide: docs/keepers/STORIES.md.
const keeperStories = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/keeper-stories' }),
  schema: z.object({
    /** Scryfall id of the card, as in src/data/keepers/cards.json. */
    card: z.string().min(1),
    serial: z.number().int().positive(),
    /** The YouTube video id (11 characters), or null until the video is up. */
    youtubeId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{11}$/, 'A YouTube id is the 11 characters after watch?v=')
      .nullable()
      .default(null),
    recordedOn: z.coerce.date(),
    publishedOn: z.coerce.date(),
    /** Length of the video in whole minutes. */
    minutes: z.number().int().positive().optional(),
    /** One or two sentences about the conversation. Becomes the meta and video description. */
    summary: z.string().min(80).max(220),
    /** The line from the interview that opens the page. */
    pullQuote: z.string().optional(),
    /** Where each part of the video starts, as m:ss or h:mm:ss. */
    chapters: z
      .array(z.object({ at: z.string().regex(/^\d{1,2}:\d{2}(:\d{2})?$/), title: z.string().min(1) }))
      .default([]),
    /** The full transcript from Fathom, lightly cleaned. Shown folded at the bottom. */
    transcript: z.string().optional(),
    /** A made-up story that shows the layout. Built only on previews, never on the live site. */
    sample: z.boolean().default(false),
  }),
});

// Cube Night for Game Stores: the free course for game stores at /cube-as-a-service/course/,
// one lesson per Cube as a Service module (CUBE_MODULES in src/lib/cube-as-a-service.ts).
// The file name is the lesson's slug and must match its module's `lesson` there
// (tests/cube-store-course.test.ts checks it). It sits outside the Academy on purpose:
// it sells a service to stores, so it stays out of the course catalog.
const storeCourse = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/store-course' }),
  schema: z.object({
    title: z.string().min(1),
    /** The search title, when it should differ from the headline (as articles have). */
    seoTitle: z.string().max(60).optional(),
    description: description150,
    /** The module this lesson teaches, 1 to 6. */
    order: z.number().int().min(1).max(6),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    draft: z.boolean().default(false),
    oneIdea: z.string().min(1),
    /** One thing a store can do this week, shown in a box after the lesson. */
    tryThis: z.string().min(1),
    /** A line about the next lesson. The last lesson has none. */
    nextTeaser: z.string().optional(),
    /**
     * VIDEO SLOT: the lesson's 3-minute video. Paste the YouTube id here (the 11
     * characters after watch?v=) once the video is recorded. Until then the lesson shows
     * a marked placeholder on previews and nothing on the live site.
     */
    videoId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{11}$/, 'A YouTube id is the 11 characters after watch?v=')
      .optional(),
  }),
});

export const collections = { articles, lessons, courses, courseLessons, guildLessons, keeperStories, storeCourse };
