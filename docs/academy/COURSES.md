# Academy game courses: how to write one

Every Academy course except Catan (its own level-based system) and the Game Shelf (an article series) is a **game course**: one YAML file, one folder of lessons, and one original diagram. The site turns them into a course page, lesson pages, and a printable teach sheet. The plan behind them is Levi's "Ludarium Content Plan: Academy, TCGs, and the Hotness" (October 24, 2026).

## Files

| File | What it is |
| --- | --- |
| `src/content/courses/<slug>.yaml` | The course: title, notice, outcomes, FAQ, teach sheet |
| `src/content/course-lessons/<slug>/<lesson-slug>.md` | One file per lesson; the file name is the URL slug |
| `public/academy/<slug>/setup.svg` | The original setup diagram (TCG: the play area), viewBox `0 0 480 320` |
| `public/academy/<slug>/mock-card.svg` | TCG only: an original mock card for the "reading a card" lesson |

URLs: `/academy/<slug>/`, `/academy/<slug>/<lesson-slug>/`, `/academy/<slug>/teach-sheet/`. The slug is the game in lowercase kebab case (`carcassonne`, `ticket-to-ride`, `pokemon-tcg`).

Check a course before handing it in: `node scripts/check-course.mjs <slug>`. Zero errors is required. Do not run `npm run build` while other writers are working.

## Formats

| Format | Lessons | Notes |
| --- | --- | --- |
| `full` | 8 | Every lesson in every format is a public page; the emails pace the same lessons |
| `masterclass` | 7 | Lesson 1 is learn and teach together; lessons 2 to 7 go deep (they draft a paid guide later, but the free lessons must stand on their own) |
| `teach-tonight` | 2 | The teach sheet is the product. Lesson 1: how to play, walking the sheet. Lesson 2: run a great first game |
| `tcg` | 8 | |

### Full course lessons

1. **Learn to play** ("How to Play <Game>"): the rules in our own words, with the setup diagram (`![alt](/academy/<slug>/setup.svg)`).
2. **Teach it in ten minutes** ("How to Teach <Game>"): a host script in the order you would say it, linked to the teach sheet at `/academy/<slug>/teach-sheet/`.
3. **Your first three games**: the beginner mistakes, taken from the rulebook, the official FAQ, and common rules questions. Include one `<!-- AT OUR TABLE: ... -->` placeholder (see below).
4. **Openings.**
5. **The midgame**: engine, tempo, reading the table.
6. **Endgame and scoring math.**
7. **Player counts, variants, and expansions**: the home for product mentions (see Affiliate markers).
8. **Compete**: tournament formats, the World Boardgaming Championships if the game has an event there, the official circuit if one exists, and where to find local play.

### TCG course lessons

1. **Your first product**: which starter to buy and what to skip.
2. **How a turn works**, with the play-area diagram (`setup.svg`).
3. **Reading a card**, with the original mock card (`mock-card.svg`).
4. **Teach it in ten minutes**, linked to the teach sheet.
5. **Your first upgrades**: buying singles on a budget.
6. **Your first store night**: what to bring, how the entry-level event runs, table etiquette.
7. **Prerelease survival**: opening a sealed kit and building a deck from it.
8. **What comes next**: the competitive path and local play. For Magic, point to the Cube articles on this site.

## The course YAML

```yaml
title: "Tile by Tile"                      # our own course title; the game is named in `game`
game: "Carcassonne"
format: full                               # full | masterclass | teach-tonight | tcg
group: "Roleplaying games"                 # optional catalog group; leave out for board games (TCG courses group by format)
order: 110                                 # catalog order: biggest audience first (see Catalog order below)
wave: "1"
draft: false
emailLessons: false                        # while the course has no Kit form: its pages offer the Tabletop letter and promise no emailed lessons
publisher: "Z-Man Games"
notice: "Unofficial. Not affiliated with Hans im Glück or Z-Man Games. Carcassonne is a trademark of Hans im Glück."
rulesEdition: "Carcassonne rulebook, third edition (2021)"
rulesSource: "https://..."                # the official rules page or PDF you used
players: "2 to 5"
playTime: "35 to 45 minutes"
ages: "Ages 7 and up"
promise: "One sentence: what the course does for the reader."
description: "150 to 160 characters exactly. Course page meta description and catalog card."
audience:
  - "Who it is for, one line each (2 to 4 lines)."
afterLesson3: "What you can do after lesson 3."
afterLesson8: "What you can do after the last lesson."
faq:                                       # 3 to 6; feeds FAQPage schema
  - q: "Question in the words people search?"
    a: "Two or three plain sentences."
teachSheet:
  goal: "One sentence: how you win."
  setup: ["2 to 8 short steps"]
  turn: ["2 to 8 short steps"]
  scoring: ["1 to 8 lines"]
  endGame: "When and how the game ends."
  tips: ["exactly", "three", "tips"]
  labels:                                  # optional section headings, for games where the defaults do not fit (an RPG)
    turn: "When you act"                   # default "On your turn"; also setup, scoring, endGame, tips
diagramAlt: "What the setup diagram shows, for screen readers."
related: ["article-slug"]                 # existing articles in src/content/articles about this game
games: [carcassonne]                      # On the Table slugs (theludarium/on-the-table data/games_seed.csv); leave out games not in that list
tcg:                                       # TCG only
  starter: "The beginner product"
  firstEvent: "The entry-level store event"
  rulesAsOf: "the set name the lessons are current to"
```

The teach sheet must fit on one printed page: keep every step under about 20 words.

## Lesson frontmatter

```yaml
---
title: "How to Play Carcassonne"
description: "150 to 160 characters exactly, with the top keyword."
course: carcassonne
order: 1
emailSubject: "A short, specific subject line a friend would write"
pubDate: 2026-10-24
draft: false
oneIdea: "The single idea of the lesson, one or two sentences."
tryThis: "One concrete thing to do at your next game."
nextTeaser: "One or two sentences about the next lesson (omit on the last lesson)."
---
```

The body starts with an opening paragraph, then `##` sections. 600 to 900 words (teach-tonight lessons can be shorter). One idea per section. Do not repeat `oneIdea` or `tryThis` in the body; the page shows them in their own boxes.

## Voice and hard rules

- Warm, smart, a little playful. Plain words, short sentences. Inviting to newcomers, credible to hobbyists, never gatekeepy.
- **No em dashes or en dashes anywhere.** Use commas, colons, periods, or "to" for ranges.
- Never use: genuinely, honestly, straightforward, delve, elevate, game-changer, unlock, journey, ultimate, must-have, "dive in".
- **No invented experience.** Do not write "at our table," "when we played," or any first-person story of play. Where a lesson would be better with Levi's own notes, leave a marked placeholder instead: `<!-- AT OUR TABLE: what Levi should add here, in one line -->`. Lesson 3 always has one.
- **Ludarium events do not exist yet.** No Ludarium game nights, learn-to-play nights, leagues, or a lounge that is open. For local play, point to the publisher's store locator or organized-play program, and, for readers near Indianapolis, to `/articles/indianapolis-game-nights/` ("lists where to play now"). Do not mention the lounge (off the site since 2026-12-15).
- **Rules accuracy.** Read the current official rulebook (the publisher's site or PDF) before writing, and use its terms. Every rule statement must match it. When you cannot confirm something, phrase it generally or leave `<!-- VERIFY: what to check -->`. Name the edition in `rulesEdition`.
- **Facts and numbers** (tournaments, dates, prices, player counts) come from a source you opened. Prices: say "about" and avoid them where you can. If unsure, leave a VERIFY marker rather than guess.
- **Our own words and art only.** No publisher art, logos, card images, or BGG images. Quote at most one short sentence of a rulebook, and only when the exact wording matters.
- **Notice line.** Follow the publisher's fan or IP policy. Default pattern: "Unofficial. Not affiliated with <publisher>. <Game> is a trademark of <owner>." Magic courses use the Wizards Fan Content Policy notice word for word; Riftbound uses Riot's required notice word for word.
- **TCG naming.** The course title is ours; the game appears only descriptively ("an unofficial beginner's course for the Pokémon TCG"). No logos, no card art, rules in our own words.
- Link to existing Ludarium articles about the game where they help (search `src/content/articles/` for the game name), and list them in `related`.

## Affiliate markers

Affiliate programs are not confirmed yet. Mention products by name and link to the publisher's own product page with a plain link, then put `<!-- AFFILIATE: product name -->` right after the paragraph. The build lists every marker so Levi can swap in affiliate links and the disclosure later. Board games: lesson 7. TCG: lessons 1 and 5.

## The setup diagram

An original SVG, `viewBox="0 0 480 320"`, drawn from simple shapes: the table layout at setup (TCG: the play area zones). Label every zone in a plain sans-serif font (`font-family="system-ui, sans-serif"`), 12 to 14px. Use the brand palette: Parchment `#F6EFE3` background, Walnut `#2B1E16` ink and labels, Felt Green `#2F5D50`, Lamplight `#E0A23B`, Stone `#B9AD9C`. No embedded images, no publisher art, no logos. It must be accurate to the setup the rules describe.

The TCG mock card (`mock-card.svg`, viewBox `0 0 300 420`) is an invented card in the game's layout with every part labeled (name, cost, type, text box, stats), using made-up card text.

## Level ladders (October 25, 2026)

Every game course grows into a Catan-style ladder: levels from Level 0 (learn to play) up to the championship path, each with its own name, a plain label, and an "after this level" outcome. The course page groups lessons by level and each lesson shows its level. A course with levels has 10 to 30 lessons; `check-course.mjs` enforces the rules below.

**Depth decides the ladder.** No lesson is padding.

| Tier | Games | Levels | Lessons |
| --- | --- | --- | --- |
| Light | Azul, Splendor, Codenames, Sushi Go!, Kingdomino, King of Tokyo, Flip 7, Sky Team, The Crew | 0 to 3 (four levels) | 12 to 14 |
| Medium | Carcassonne, Ticket to Ride, Wingspan, Pandemic, 7 Wonders, Cascadia, Heat, Everdell, Lost Ruins of Arnak | 0 to 4 (five levels) | 17 to 20 |
| Deep | Terraforming Mars, Dune: Imperium, The Castles of Burgundy, Dominion, Power Grid, Ark Nova, Brass: Birmingham, Root, Spirit Island, and the TCG courses | 0 to 5 (six levels) | 21 to 24 |

**Labels**, in order: Learn to play, Beginner, Intermediate, Advanced, Tournament ready, The championship path. For a game without a real tournament scene (most cooperative games, Sky Team, Flip 7), the top labels are "Expert" and "Mastery" instead, and the top level is about the hardest challenges, campaigns and variants rather than tournaments. Light games end at Level 3 labeled "Expert".

**Names** are themed to the game, short and warm (Catan's are Settler, Homesteader, Trader, Strategist, Contender, Champion). Never use a trademarked term from the game as a level name if it reads as official branding; plain thematic words are fine.

**In the YAML:**

```yaml
levels:
  - level: 0
    name: "Apprentice"
    label: "Learn to play"
    outcome: "Set up and finish a game without opening the rulebook."
  - level: 1
    name: "..."
    label: "Beginner"
    outcome: "..."
```

The `afterLesson3` and `afterLesson8` fields stay (the schema needs them) but the page shows the level outcomes instead; keep them true.

**In each lesson:** `level: N` in the frontmatter, and `order` runs 1 to N across the whole course with no gaps, never going down a level. Each level has at least 2 lessons. Lessons 1 and 2 (how to play, how to teach) are always Level 0. Keep every existing lesson, renumbered to its place in the ladder; edit any text or `nextTeaser` that refers to lesson numbers or "the last lesson". The old lesson 8 (compete or play more) belongs at the top level.

**Writing the new lessons:** same rules as every lesson (600 to 900 words, one idea, `oneIdea`, `tryThis`, `nextTeaser`, sources, VERIFY markers, no first-person play stories, no em dashes). Each level builds on the one below: a reader finishing Level 1 should have something real to do better at Level 2. Advanced and top-level lessons can go deep (specific openings, card or tile evaluation, probability, timing, reading opponents, tournament formats and rules, practice plans), but every claim about strategy must be defensible and every rule claim sourced. Link the game's existing Ludarium articles where they help.

## Catalog order (October 25, 2026)

The Academy page is ordered for reach, not by when a course was written. Within each group, the course `order` puts the games with the biggest audiences first, then the strong and growing ones, then the hobby favorites: the first cards on a long page get most of the clicks, and newcomers are the readers most likely to sign up. A new course slots in by audience size. A "Start here" row above the groups shows six picks (`START_HERE` in `src/pages/academy/index.astro`), including the two biggest card games, so they are not buried under the board games. Once On the Table has a few months of views and signups per game, let those numbers set the order instead of this estimate.

## Roleplaying game courses (November 25, 2026)

Slugblaster (`src/content/courses/slugblaster.yaml`) is the first RPG course and the model for the next. RPG courses set `group: "Roleplaying games"`, use the masterclass shape with a six-level ladder (top labels "Expert" and "Mastery", since RPGs have no tournaments), and give the teach sheet its own headings with `teachSheet.labels`. The lessons run from playing (Levels 0 to 3) to running the game (Levels 4 and 5). Check the game's own license before writing: many RPGs publish a third-party or community license with a required credit line, which then becomes the course `notice`.

## Free downloads behind a form (November 26, 2026)

A course can give away a file, such as a print-and-play board, behind a Kit form. Set `offer:` in the course YAML to a key of `KIT_OFFER_FORMS` in `src/lib/config.ts`, and `offerImageAlt:` for its preview picture at `public/academy/<slug>/print-and-play.svg`. The course page then shows the offer box under the hero (anchor `#course-offer`), and each lesson's end signup becomes the offer. The file itself never goes in `public/`: it is the Kit form's incentive download, sent when someone confirms their email. Build the offer form by duplicating an existing offer form in Kit (such as "Offer: Under the Couch"), then replace the file, the confirmation email text, and the name.

Ludus Latrunculorum (`src/content/courses/ludus-latrunculorum.yaml`) is the first: the print-and-play PDF is built by `tools/print-and-play/ludus-latrunculorum/build.mjs` (words in `rules.mjs`, course art in `art.mjs`), and the research behind the course is `docs/academy/ludus-latrunculorum-research.md`. It is also the first ancient game course: no rulebook survives, so the course teaches a labelled reconstruction and says plainly which parts are ancient and which are modern choices.

## Skills courses (November 27, 2026)

A skills course teaches a way of thinking rather than one game. Set `group: "Skills"` in the YAML. The course system stays the same (levels, lessons, teach sheet, checks), but the pages change their words: the hero says "A game theory course for tabletop players" instead of "An unofficial ... course", the teach sheet is called a cheat sheet ("Game Theory on one page"), the facts box shows "Practice with" and "Time" in place of players and play time and drops "Rules as of", and the footer says "Built on" the sources in `rulesEdition` with `rulesSource` as "where to read more". `isSkillsCourse()` in `src/lib/courses.ts` is the switch. Skills courses sit in their own "Skills" group at the top of the Academy catalog and stay out of the Guild's Teach Library.

Read the Table (`src/content/courses/game-theory.yaml`, plan in `docs/academy/GAME-THEORY-PLAN.md`) is the first. Every lesson ends with "At the table" and "At work" sections, because the course is also the foundation of the corporate Game Theory Workshops (`/game-theory-workshops/`, plan in `docs/corporate/GAME-THEORY-WORKSHOPS.md`).

