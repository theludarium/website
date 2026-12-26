# Decisions

A short log of choices made and why. Newest at the bottom.

## 2026-10-15: Local setup

- **Repo lives at `~/Developer/theludarium`.** Code stays apart from business docs on the Desktop. Folder name matches the planned GitHub repo.
- **Node 22 LTS installed per user at `~/.local/node`**, added to PATH in `~/.zprofile`. No admin password needed and nothing system-wide. Astro 7 requires Node 22.22 or newer. `.nvmrc` pins 22 so Cloudflare Pages builds with the same major version.

## 2026-10-15: Skeleton (build step 1)

- **Astro 7.4, static output, exact versions pinned.** Pinned so a surprise upgrade never breaks a deploy; upgrade on purpose.
- **Trailing slashes everywhere** (`trailingSlash: 'always'`, directory build format). Matches the URLs in CLAUDE.md and avoids duplicate URLs for search engines.
- **Fraunces for headings, system fonts for body.** Fraunces is warm and a little playful, which fits the brand. It is self-hosted through `@fontsource-variable/fraunces` (dependency earns its place: no Google Fonts request, better privacy and speed). System fonts for body text cost nothing to load.
- **Palette:** oxblood primary, gold accent, teal focus ring, warm paper background. Every text color pairing passes WCAG AA (4.5:1). The light accent was darkened to `#8a5f12` after the first pick only reached 3.4:1.
- **Light and dark modes.** Follows the system setting by default; the header toggle saves a choice in localStorage. An inline script applies it before paint so there is no flash.
- **Placeholder pages for every v1 route** so navigation works end to end and previews are reviewable. Each uses `ComingSoon`, to be removed as real pages land. `/rpg-demo-library/` and `/game-night-madness/` stubs will be replaced by the real tool builds in step 6.
- **Dev tooling:** `@astrojs/check` and `typescript` as dev dependencies so `npm run check` catches type and frontmatter errors.

## 2026-10-15: The Ludarium Academy

- **Academy added to the plan.** Courses in Game Design and Game Strategy, sold as a monthly membership.
- **Paid courses run on a hosted course platform, linked out.** Free lessons and the course catalog live on this site at `/academy/`. Why: a paid library needs logins, billing, and a course player, which would break the "static site, no accounts" rule. Linking out matches how the store works.
- **Platform not chosen yet.** Podia and Teachable are the front runners. Pick when the first course is close to ready, not before, so no monthly fee is paid while nothing is for sale.
- **Paid courses do not break the "no paywalled community" rule.** Courses are structured lessons; community stays free. This rules out community-first platforms like Circle for now.

## 2026-10-16: Skeleton redesign from reference-site feedback

- **Direction:** clean, premium, lots of whitespace, rounded cards everywhere. Full notes in `DESIGN-NOTES.md`.
- **Navigation:** left-aligned logo; dropdown menus for Articles, Play, and Lounges that open on hover and also work by click, tap, and keyboard (Escape closes and returns focus). On screens narrower than 1152px the nav becomes a full-width menu with expandable sections.
- **Header actions:** a persistent "Join the newsletter" button, a quieter "Support us" link, and a search icon. The theme toggle moved to the footer to keep the header calm.
- **Home hero:** full-width illustrated game night table (inline SVG, no image download, so it is fast). It sits still for 6 seconds, then comes alive (steam, a die rolls in, a meeple hops). Pieces lift on hover. Respects reduced motion and has a pause button. Placeholder until real footage exists; the hero component is built to take a video later.
- **Landing page rules adopted** (CLAUDE.md, "Landing pages"). Home hero copy rewritten to them: outcome headline, clarifying subheadline, signup in the hero with a button that says what you get and how.
- **Signup form:** posts to Kit once `PUBLIC_KIT_FORM_ACTION` is set (build step 3). Until then it sends people to `/newsletter/`.
- **New routes:** `/academy/`, `/search/` (placeholder), `/support/`, `/terms/`, and category pages at `/articles/category/[category]/`. Terms added because the landing page rules require legal links.
- **Nav label:** "For Teams" in the top nav for Corporate Events, to keep the bar short. The page itself stays at `/corporate-events/`.

## 2026-10-16: Brand palette

- **Adopted Levi's palette:** Walnut `#2B1E16`, Parchment `#F6EFE3`, Felt Green `#2F5D50`, Lamplight `#E0A23B`, Stone `#B9AD9C`. Replaces the placeholder oxblood, gold, and teal.
- **Lamplight is the call-to-action color.** Every main button is Lamplight with Walnut text (7.2:1). Secondary buttons are a Felt Green outline. One loud color, used sparingly, keeps it meaningful.
- **Felt Green carries links, focus rings, and the logo mark** (6.6:1 on Parchment).
- **Contrast fixes:** Lamplight and Stone score about 1.9:1 as text on Parchment, below the 4.5:1 minimum. Light mode uses deeper tints for small text: `#7F5510` for eyebrow labels (5.7:1) and `#6B5D4F` for muted text (5.6:1). In dark mode the original Lamplight and Stone pass as text, so they are used directly.
- **Dark mode:** background `#1C140F` (a deeper walnut), cards in Walnut, Parchment text, a lighter felt `#8CC2B0` for links.
- **Hero art recolored** to the palette: walnut table, parchment board and cards, felt and lamplight pieces.

## 2026-10-16: Logo

- **Chose H3, the flat-top hex tile,** after rounds of sketches (dice, arch, round table, shelf, then hex tiles). The hexagon reads as a game tile; inside it, a round table and six chairs are cut out in negative space, so the people are the point inside the game.
- **Why not the round table on its own:** evenly spaced chairs around a circle read as a sun. Putting the table inside a solid tile fixed that.
- **Built as one even-odd path** (`src/lib/brand.ts`), so the table and chairs are true holes and the mark works on any background, including the browser tab. Generated from exact geometry: badge radius 29 with 4.2 corner rounding, table radius 11.6, chairs 10.4 by 4.2.
- **Colors:** Felt Green on Parchment (default), Parchment on Walnut or Felt Green. Lighter felt `#8CC2B0` for the dark-mode favicon.
- **Favicon:** SVG favicon of the mark. A PNG set (Apple touch icon, social share image) comes with the SEO step (build step 5).
- **Brand files:** `public/brand/` has the mark in Felt Green, Walnut, Parchment, and Lamplight.

## 2026-10-16: Code home

- **Repo:** github.com/theludarium/website (public). It was first created under Levi's personal account (The-LJAW) and transferred into the `theludarium` org while still empty, per CLAUDE.md. GitHub redirects the old URL.
- **Tooling:** GitHub CLI installed per user at `~/.local/gh` (checksum verified), signed in as The-LJAW; token kept in the macOS keychain. Git uses it through `gh auth setup-git`.
- **Commit identity (this repo only):** Levi Wilson with GitHub's private noreply email, so no personal or work address appears in public history.

## 2026-10-16: Cloudflare Pages build settings

- **Node pinned to 22.23.3 in `.nvmrc`.** Cloudflare's v3 build image defaults to Node 22.16.0, below Astro 7's 22.22 minimum. Pages reads `.nvmrc`, so builds match local exactly.
- **Build settings:** production branch `main`, build command `npm run build`, output directory `dist`, no adapter (static output). Every other branch and pull request gets its own preview URL.

## 2026-10-16: Articles (build step 2)

- **Content collection** in `src/content.config.ts`, files in `src/content/articles/`. The schema enforces the CLAUDE.md frontmatter: description must be 150 to 160 characters, category must be one of the four, and `heroAlt` is required with `heroImage`. A mistake stops the build with a plain message instead of shipping.
- **MDX added** (`@astrojs/mdx`). Earns its place because articles will need components, starting with the affiliate link component.
- **Drafts:** hidden from production; shown with a Draft badge in local dev and on Cloudflare preview builds of any branch other than `main` (Cloudflare sets `CF_PAGES_BRANCH`). Draft pages also carry `noindex`. So Levi can review a draft at a preview link before publishing.
- **Article page:** reading time (230 words a minute), a table of contents when there are three or more sections (sticky beside the text on wide screens, a collapsible box on phones), tags, end-of-article newsletter signup, up to three related articles (same category first, then shared tags).
- **Metadata:** Open Graph `article` tags (published, modified, section, tags), Twitter card, and JSON-LD `Article` plus `BreadcrumbList`. Author is The Ludarium as an organization for now; a per-article author field can come later.
- **Articles index and category pages** share one list: category filter pills, the newest article featured large, then a grid. Articles without a hero image get a placeholder in their category tint with the hex mark.
- **Three sample articles** written as drafts (hosting, teaching, togethering) so the pages can be reviewed. They are starting points for Levi to edit and are not published until set to `draft: false`.
- **How-to for writers:** `docs/writing-articles.md`.

## 2026-10-16: Core pages (build step 3)

- **Newsletter signup posts straight to Kit** from our own form (no Kit script, no extra JavaScript), so it stays fast and on-brand. The Kit action URL and email field name come from Kit's HTML embed code and live in `src/lib/config.ts`. Kit redirects new subscribers to `/newsletter/thanks/`. Until it is set, the form falls back to `/newsletter/`.
- **Service settings in one file:** `src/lib/config.ts` (Kit form, store URL, contact email, legal name, location). None are secrets.
- **Preview-only notes** (`PreviewNote`): reminders for missing settings or copy Levi still needs to write. They show in dev and on preview branches, never on the live site. The About page's founder section is preview-only until Levi writes it.
- **Newsletter page** built to the landing page rules: outcome headline, subheadline, a sketch of an issue as proof, one form, three objections, privacy link.
- **Home** shows the three latest articles once any are published, and the category cards until then.
- **About:** the name (ludus, play and school; -arium, a place for), togethering, the Now / Next / Then roadmap.
- **Store:** intro plus a link out to Lemon Squeezy; shows "opens soon" with a newsletter link until the store URL is set.
- **Affiliate disclosure and privacy policy** in plain language. The privacy policy is a draft, not legal advice; it needs the business details and a professional review before launch on theludarium.com.
- **Affiliate components** for articles: `AffiliateLink` (`rel="sponsored noopener"`) and `AffiliateNotice`. Usage in `docs/writing-articles.md`.

## 2026-10-16: The bigger vision

- **Vision recorded in CLAUDE.md:** The Ludarium as the epicenter of tabletop gaming; the lounges as the network connecting it worldwide; every local game community (store communities, chess, Go, mahjong, RPG groups, designers) meeting and paying membership at its local Ludarium; a community center whose events grow from each city; the game as the hook, people as the point.
- **Copy updated** on the home page (statement and lounge band), About (togethering and roadmap), and the Lounges page. The home hero stays focused on the newsletter, per the landing page rules.
- **Game stores framed as partners:** they sell, The Ludarium hosts. Groups and clubs can be members.

## 2026-10-16: Corporate events and lounges (build step 4)

- **Inquiry form runs on a Cloudflare Pages Function** (`functions/api/inquiry.ts`), Levi's choice over a form service. It checks a hidden honeypot field and Cloudflare Turnstile, validates every field, emails the inquiry through Resend with reply-to set to the sender, then redirects to `/corporate-events/thanks/`. Errors return to the form with a plain message. No database: inquiries live in Levi's inbox.
- **Settings:** `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, and `INQUIRY_TO` (plus optional `INQUIRY_FROM`) are set in the Cloudflare Pages project, never in the repo. The public Turnstile site key goes in `src/lib/config.ts`. Previews use Cloudflare's always-pass test key until it is set. Until a domain is verified in Resend, mail comes from `onboarding@resend.dev`.
- **Two-step form:** seven fields, so it splits into "About you" and "About your team" (landing page rule 6). Without JavaScript it is one long form that still works.
- **Lounge pages are data-driven:** `src/lib/lounges.ts` lists cities; `/lounges/[city]/` builds each page with its own waitlist. Adding a city is one entry.
- **Waitlist questions:** first name, email, ZIP, what they play, how often they would come. Posts to the city's Kit form; Kit tags it (`lounge-indianapolis`) and redirects to `/lounges/thanks/`. Kit custom fields: `zip_code`, `plays`, `visit_frequency`.
- **Concept floor plan** illustration on city pages (event hall, campaign rooms, game library, open tables, cafe, lounge), clearly labeled as a concept.
- **No invented facts:** pricing, opening dates, workshop lengths, and testimonials are left out or marked as preview notes for Levi to confirm.

## 2026-10-17: SEO baseline (build step 5)

- **Sitemap** via `@astrojs/sitemap` at `/sitemap-index.xml`, leaving out search and thank-you pages. Drafts never appear because they are never built for production.
- **robots.txt** is generated: production allows everything except `/api/` and points to the sitemap; preview builds block all crawlers.
- **pages.dev stays out of search:** `public/_headers` sends `X-Robots-Tag: noindex` on every `*.pages.dev` address, so only theludarium.com gets indexed once the domain is attached.
- **RSS feed** via `@astrojs/rss` at `/rss.xml`, linked from every page.
- **Share images rendered at build time** with `satori` and `@resvg/resvg-js` (dev dependencies; earn their place by giving every article its own branded card, not just one default). Default card at `/og/default.png`; each article gets `/og/articles/<slug>.png` with its category and title. Fonts come from `@fontsource/fraunces`. Articles with a hero image use that instead.
- **Twitter cards** (`summary_large_image`) on every page.
- **Structured data:** `Organization` and `WebSite` on every page; articles reference the organization as author and publisher. A 512 px PNG logo is generated at `/brand/ludarium-logo.png` because search engines want a raster logo.
- **Metadata check after every build** (`scripts/check-seo.mjs`): fails the build if a page is missing a title, description, canonical on theludarium.com, exactly one h1, share image, or image alt text; if indexable pages share a title or description; or if a title, description, or alt text has an em dash. Warns on long titles and descriptions. Cloudflare runs it too, so a broken page cannot ship.
- **`@types/node`** added as a dev dependency for the build-time code.

## 2026-10-17: Card Catalog (from a Claude chat session)

- **New tool: The Ludarium Card Catalog.** Built on Tabletop Library's classification and recommender write-up, with our improvements: a sixth feel dimension (Table Talk), best player counts, real play times from logs, togethering outcomes (play again, how loud the table was), Discovery picks, and occasion tags. Full summary in `docs/card-catalog/HANDOFF.md`.
- **Prototype first as a Claude artifact,** then port to the site. Levi's choice. The prototype is the behavior reference; it is not served from this repo.
- **Group picks use a geometric mean** of each player's fit, after hard rules in code (player count, time, vetoes, a teacher for heavy games). Table Talk weighs 1.5 times the other dimensions.
- **Article** "How We Catalog Board Games by How They Feel" added as a draft. It credits Tabletop Library and introduces our system.
- **BoardGameGeek bridge** built as a separate Worker in `workers/bgg/`: server-side token, one queue spacing calls 2 seconds apart, cached results, BGG values never edited, attribution on every response. Not deployed; waiting on Levi's BGG token and commercial license.
- **Root `tsconfig.json` excludes `workers/`** so `astro check` does not type-check the Worker, which has its own config.
- **Open:** how to host per-user tracking without breaking the "no accounts" rule. Options are in the handoff; ask Levi before choosing.


## 2026-10-18: Card Catalogue on the site

- **Local-first, Levi's choice** over accounts now or leaving it as a Claude artifact. Everything a visitor records stays in their browser (localStorage), with backup download, restore, and CSV export. Keeps the "no accounts, no database" rule; sync can come later.
- **Group picks without accounts:** friends trade a table code (their feel profile and game lists, never notes or ratings), and guests can be added by hand.
- **Ported faithfully:** the engine (`src/lib/card-catalogue/engine.ts`) implements the spec exactly and is tested against the full 90-game catalog: profile weights, centered fit with Table Talk at 1.5 times, hard rules, geometric-mean group fit, Discovery picks, logged play times.
- **Readable without JavaScript:** all 90 cards are in the page HTML, so search engines index them; the script turns the page into the app.
- **Name:** "The Card Catalogue" in the UI and URL, per Levi. Docs from the chat session keep "Card Catalog."
- **Article published** with its claims made accurate: no community-vote data yet (that needs BoardGameGeek's commercial license), play logs stay on each device, and the call to action points to the free app.
- **Tuning note for Levi:** with the spec's math, a game that misses only on Table Talk can still fit about 85%. If Table Talk should matter more, raise its weight above 1.5.
- **Not yet:** the AI Librarian (needs a paid server-side Claude call) and BoardGameGeek import (waits on the token and commercial license).

## 2026-10-18: Content library import (from claude.ai chat sessions)

- **339 articles added as drafts** in `src/content/articles/`, written and source-checked in chat. Nothing goes live until an article is set to `draft: false`. Notes on what was converted and why: `docs/content-library/README.md`.
- **Two new categories** in `src/lib/site.ts`: Game Design and Magic & Cube. The library had 22 categories; folding 340 articles into the original four would have made Game Guides and Game Culture unusable, and Cube is its own audience (130 articles, Cube Commonwealth). The original category is kept as a tag on each article.
- **Skipped one duplicate:** the library's "How to Teach a Board Game in Five Minutes" had the same title and topic as the site's existing article; the site's version stays.
- **SEO check now fails on unfilled `<!-- EDITOR: ... -->` notes** on published pages, and warns on leftover `AFFILIATE` markers, so placeholder text cannot ship.
- **Built and checked in a copy of this branch:** preview build passes (drafts shown); a build with every article published passes the SEO check except for the 59 articles that still have EDITOR notes, which is the guard working.
- **Out of scope still:** the library also includes a shared events calendar and a community page template (in `docs/content-library/`). CLAUDE.md lists a public events calendar as Phase 2, so they are reference only.

## 2026-10-19: Domain live and launch batch

- **theludarium.com is live** on Cloudflare Pages: nameservers moved from NameHero to Cloudflare (the first save at NameHero never reached the registry; a re-save did), custom domain attached, HTTPS certificate issued, `www` 301-redirects to the apex with path and query kept (Bulk Redirect plus a proxied placeholder record).
- **Launch batch of 20 articles published** (Levi approved the list): evergreen, no unfilled EDITOR notes, nothing tied to dates, prices, releases, or local listings, spread across all six categories with Magic & Cube kept to 3. `pubDate` set to the launch day.
- **Links to unpublished articles render as plain text on the live site** (`src/plugins/rehype-unpublished-links.mjs`) and become links automatically when their target publishes. Previews keep them as links. This needs `@astrojs/markdown-remark`, Astro's official Markdown plugin package, because Astro 7's default processor does not run rehype plugins.
- **The build now fails on broken internal links** (`scripts/check-seo.mjs`), so a published page cannot point at a missing page or file.
- **Retired two early sample drafts** that duplicated library articles ("How to Host a Game Night People Talk About for Weeks" and "What Is Togethering?").

## 2026-10-19: Google Search Console and Google Analytics

- **Search Console:** Domain property for theludarium.com, verified with a TXT record in Cloudflare (keep it; removing it unverifies the site). Sitemap submitted. Google's one-click Cloudflare connection was skipped on purpose so Google has no standing access to the Cloudflare account.
- **Google Analytics, Levi's choice** over cookie-free Cloudflare Web Analytics, set to **count every visitor** (Levi's call, replacing a first opt-in-only version):
  - US and most countries: GA runs from the first page view with cookies, disclosed in the privacy policy, opt-out via "Cookie settings" in the footer.
  - EU/EEA, UK, Switzerland: a banner asks before cookies; until then Google Consent Mode sends cookieless pings so visits are still counted (modeled), without storing anything.
  - "No thanks" and Global Privacy Control mean cookieless only, everywhere; opting out deletes the `_ga` cookies.
  - Ad signals are always denied, so nothing is sold or shared for advertising.
  - Country for the banner decision comes from `functions/api/country.ts` (Cloudflare's location data, nothing stored), cached in the visitor's browser.
- **Privacy policy rewritten** to describe this model, including a short rights section. It promises advertising features and Google Signals off and 14-month retention; the GA property must be set that way. Not legal advice; worth a professional review.
- **The measurement ID goes in `GA_MEASUREMENT_ID`** in `src/lib/config.ts`. While blank, no banner shows and nothing loads.

## 2026-10-19: Dotted hero mark on the home page

- **The home hero shows the tile mark drawn in dots** (`src/components/ParticleMark.astro`), inspired by si.gov. Dots assemble on load; near the cursor or a finger they scatter and glow Lamplight, then spring back.
- Plain canvas, no library. The animation sleeps when nothing moves or the hero is off screen; with reduced motion the mark is drawn once and stays still.
- The table illustration stays available: `<Hero art="table">` (the default for other pages) brings it back.
- **Update: the dots cycle through game pieces** (`src/lib/dot-shapes.ts`): the tile mark, a d20, a meeple, a chess knight, a fanned hand of cards, and a mahjong tile, then back to the mark. Generic pieces only, so no publisher art. Because the cycle runs indefinitely, the hero's pause button now shows for the dots too (WCAG 2.2.2). New shapes are one draw function each on the 64 by 64 grid.

## 2026-10-19: Malaphor submission page

- **`/malaphors/` added** as the submission address printed in Levi's malaphor field guide (a separate book project, manuscript in `~/Developer/malaphors-book`). Levi chose a Ludarium landing page over an email address or a standalone domain.
- **Kit, not a form service:** five fields post straight to a Kit form tagged `malaphors` with custom fields `malaphor`, `parents`, `context`, so the book builds its own list without mixing with the newsletter audience. Action URL goes in `src/lib/config.ts`; a preview note shows until it does.
- **Not in the navigation.** The page exists for readers of the book; the site's own visitors reach it only by the printed URL.

## 2026-10-20: RPG Demo Library on theludarium.com

- **Repo moved** from Levi's account (The-LJAW) to `theludarium/rpg-demo-library` (Levi's call). GitHub redirects the old URL. Its GitHub Pages copy was turned off the same day, so theludarium.com is the only copy.
- **Included as a git submodule** at `vendor/rpg-demo-library`. The library has no build step and only relative paths, so its pages run under `/rpg-demo-library/` unchanged. `scripts/rpg-demo-library.mjs fetch` makes sure the submodule is present (falling back to a clone); `copy` runs after `astro build` and copies the demos to `dist/rpg-demo-library/games/`.
- **Front page rebuilt as a native page** (`src/pages/rpg-demo-library/index.astro`), reading the game list and PDF prices from the repo (`src/lib/rpg-demo-library.ts`), so a new demo in the repo appears here with no site change. The demos keep their own per-game look, plus a slim Ludarium bar, a canonical URL, share tags, and the site's analytics snippet (same consent rules) added on copy. Demo pages are in the sitemap.
- **To ship a library change:** merge it in the library repo, then here run `git submodule update --remote vendor/rpg-demo-library`, commit, and push.
- **Article promises corrected:** ten RPG articles promised subscribers "free RPG one-shot demo PDFs." The free thing is Act One in the browser; full adventure PDFs are paid. They now point to the library instead, and three articles that described the Indianapolis lounge as open no longer do.
- **Themed library cards** (2026-10-20, Levi's ask): each card on `/rpg-demo-library/` wears its game's look, taken from its demo page: background and texture, display font, accent color (`src/lib/rdl-themes.ts`). The eight display fonts are self-hosted via Fontsource (latin subset, one weight each, loaded only on that page; `src/styles/rdl-fonts.css`) rather than Google Fonts, to keep our own pages free of third-party font requests. A new demo without a theme falls back to a plain site card. All themes pass WCAG AA contrast.

## 2026-10-20: The eleven RPG Demo Library books

- **Written in one day, in parallel,** one agent per book, from the plan in `docs/rpg-pdfs/PLAN.md`. Each is a complete adventure plus a handbook of its game's open rules (Levi's call: one book per game, rules and adventure together). Manuscripts and the build pipeline live in the private repo `theludarium/rpg-adventures`; finished PDFs will be sold through Lemon Squeezy and never committed to a public repo.
- **Skellies gets a new adventure, Encore!, sold under CC BY-SA 4.0** as the license requires; Levi chose to sell it knowing buyers may share it.
- **Print:** Levi wants paperbacks on Amazon KDP. The licenses allow it; the plan and the Amazon-side risks (freely available content, AI disclosure) are in that repo's `docs/KDP-PLAN.md`.
- **Still to do before any book goes on sale:** Levi's playtest, the pre-launch license checks in that repo's `docs/LICENSES.md` (Cypher's new license, Paizo compatibility registration, a Pathfinder rules pass), and updating each demo's page count.

## 2026-10-20: Store prices reach browsers at once

- The RPG Demo Library's `store.js` (prices and checkout links) and `buy.js` were served with Cloudflare's default 4-hour browser cache, so after the price change to $9.99 a returning visitor still saw $5. Now the demos load both with a content-hash version tag (`scripts/rpg-demo-library.mjs`), and `public/_headers` tells browsers to recheck them on every visit. Any future price or checkout-link change shows up on the next page load.

## 2026-10-20: No newsletter schedule promises

- About 330 articles told readers the newsletter "sends one piece like it every week" (plus variants: "one short email a week," "a weekly piece on cube design," "continues weekly"). Kit isn't set up and no schedule is set, so Levi chose to soften them everywhere: "If this is useful, the newsletter sends more like it," "new pieces on cube design," "short emails." Specific features nobody has planned (a yearly Gen Con family-day plan, a designers' thread, a monthly cube note) are gone too. Promise a schedule once one exists.
- Batch 6 also fixed "come run a demo at our lounge" (now: once it opens) and "The Ludarium runs" a corporate events service (now: offers).

## 2026-10-20: Game Night Madness moves to The Ludarium

- The repo moved from The-LJAW to the `theludarium` org and is built into the site at `/game-night-madness/`, the same way as the RPG Demo Library: a submodule, copied in after the Astro build with a canonical URL, share tags, the site's analytics, and the slim Ludarium bar. The bar code now lives in `scripts/tool-chrome.mjs`, shared by both tools.
- Recolored in The Ludarium's palette and type (Levi's choice over keeping its purple look). Fraunces is self-hosted in the app, so it no longer loads Google Fonts.
- The old the-ljaw.github.io address forwards to the new home, keeping bracket codes, and retires the old service worker on installed phones (Levi's choice over letting it break).


## 2026-10-21: Cube Commonwealth is "relaunching" until its details are set

- The cube articles described Cube Commonwealth with details nobody has confirmed (drafts most weeks, a Commander pod on request, house rules posted, "we tried this for a season"). Levi chose to say only what is cleared: it is The Ludarium's Indianapolis cube group, it is relaunching as part of The Ludarium, and subscribers hear first when the first night is set. Invented specifics and first-person stories came out; links to its join page (`cube-draft-indianapolis`) stay and show as plain text until that page is published.
- The same pass caught more weekly-newsletter promises (mostly section headings like "One game-night idea a week") and "open playtest nights at The Ludarium", which do not exist yet. Those now say The Ludarium plans them once the Indianapolis lounge opens. A batch 6 line saying The Ludarium hosts public game nights now says it is planning them.

## 2026-10-21: Newsletter on Kit, sent from hello@theludarium.com

- Levi's choices: send from **hello@theludarium.com** (Cloudflare Email Routing forwards it to his Gmail, free; Kit verifies the domain), **double opt-in**, a **PO box or virtual mailbox** for the legally required mailing address, and a welcome email drafted by Claude (`docs/newsletter/emails.md`).
- Step-by-step setup is in `docs/newsletter/KIT-SETUP.md`. Two Kit forms to start: the newsletter, and the Indianapolis lounge waitlist (tag `lounge-indianapolis`; fields `zip_code`, `plays`, `visit_frequency`).
- Kit sends people to `/newsletter/thanks/` after signing up and `/newsletter/confirmed/` after they click the confirmation link. Both are noindex and out of the sitemap.
- hello@theludarium.com is also the site's contact email (privacy and disclosure pages).
- Built 2026-10-21: Kit forms **Ludarium Letters** (form 10079099, the newsletter's name) and **Lounge waitlist: Indianapolis** (form 10079113, custom fields zip_code, plays, visit_frequency; rule 5659971 tags `lounge-indianapolis`). Both double opt-in with the confirmation email in `docs/newsletter/emails.md`. theludarium.com is a verified sending domain in Kit (DKIM CNAMEs, `ckespa` return path, `_dmarc` p=none).

## 2026-10-22: Malaphor page goes live

- **The book is on Amazon** (paperback ASIN B0HNTSXVS6, Kindle B0HNTT7KKV), so `/malaphors/` had to stop returning 404.
- **Kit form "Malaphor submissions" (10080181)**, made by duplicating the Indianapolis waitlist form so it keeps double opt-in. Custom fields `malaphor`, `parents`, `context`; rule 5660414 tags senders `malaphors`. The confirmation email was rewritten for malaphor senders. No welcome sequence for now; the page only promises a note if theirs makes the book.
- **Own confirmed page, `/malaphors/confirmed/`.** The newsletter's confirmed page promises a welcome email these people will not get.
- **A quiet Amazon link** below the questions and on the confirmed page (`MALAPHOR_BOOK_URL` in `src/lib/config.ts`). A plain link, not an affiliate link, so no disclosure is needed.

## 2026-10-22: Book module on the malaphor page

- **A Walnut panel with the cover and a "Buy on Amazon" button** sits right under the submission form on `/malaphors/` (`src/components/MalaphorBook.astro`), replacing the one-line "No copy yet?" link. Levi wanted buying the book to stand out. Walnut, not Felt Green, so the green cover stands out against it.
- **Plain Amazon links** (paperback page, plus a Kindle link in `MALAPHOR_KINDLE_URL`); no affiliate tags, so no disclosure. No prices on the page, since KDP prices can change.

## 2026-10-22: A product page for the malaphor book

- **`/books/well-burn-that-bridge/`**, with a small `/books/` index so new books slot in. Book facts live once in `src/lib/books.ts`. The page carries Book structured data (ISBN, pages, paperback and Kindle editions) and uses the cover as its share image.
- **Linked from** the store page (a Books section), the footer, and the book module on `/malaphors/`. Not in the header: it is a quiet revenue path.
- **Amazon sells and ships it**, so this is not The Ludarium selling a physical product. Plain links, no affiliate tags, no prices (KDP prices can change).
- **Sample strips are three that passed the art check cleanly** (bridges, birds, elephant). Their alt text describes what is drawn, which differs a little from the scripts.

## 2026-10-22: First Academy course, Road to the Catan Championship

- **The first course is free:** 40 lessons in six levels (Settler, Homesteader, Trader, Strategist, Contender, Champion), from opening the box to a National Championship run. Its job is newsletter subscribers and traffic to articles. A paid Academy membership comes later, on the course platform.
- **Lessons are a content collection, `lessons`,** in `src/content/lessons/<course>/<slug>.md`, validated like articles: `course`, `level` 0 to 5 with a matching `levelName`, `order` 1 to 40, `emailSubject`, and a 150 to 160 character description. A published lesson must also have `oneIdea` and a 2 or 3 question `levelCheck`; `nextTeaser` holds the teaser for the next lesson. Drafts can be bare scaffolds (the outline sits in an HTML comment and shows on previews). Paid lessons never live in this repo.
- **The quiz lives in frontmatter, not MDX.** The page renders it with the `LevelCheck` component: answers sit in `<details>`, so it works with no JavaScript and no new dependency. A small script sends a Google Analytics `level_check_complete` event (with the lesson slug) when every answer has been opened.
- **URLs:** `/academy/` (landing page and catalog), `/academy/<course>/` (course page), `/academy/<course>/<lesson>/` (lesson). Course pages and lesson pages are generated from `src/lib/academy.ts`, so new courses slot in. `/academy/thanks/` and `/academy/confirmed/` are the Kit redirects, kept out of search and the sitemap. Unpublished lessons show as plain titles on the live site, and links to them in Markdown render as plain text, the same as unpublished articles.
- **Lesson pages reuse the article reading layout.** The article page's styles moved to `src/styles/reading.css` so both share it.
- **One Kit form per course, double opt-in:** "Academy: Road to the Catan Championship", tagged `academy` and `academy-catan`. Fields: first name, email, `catan_experience` (Never played / Played a few times / I play regularly / I want to compete) and an optional `state` for regional event alerts. The answer sets the starting level tag: `academy-catan-settler`, `-homesteader`, `-trader`, or `-contender`; `-strategist` and `-champion` are reached by graduating. Form action goes in `KIT_ACADEMY_FORMS` in `src/lib/config.ts`. Setup and automation plan: `docs/academy/catan/`.
- **Structured data:** `Course` on the course page (free offer, one syllabus section per level), `LearningResource` on lesson pages.
- **Launch with Level 0 only.** Everyone starts at Level 0 until later levels are written, whatever they pick on the form; the form still saves `catan_experience` so the level split can switch on later. Site copy promises one lesson at a time, not a starting level. Kit build order is in the "Launch first" section of `docs/academy/catan/KIT-SEQUENCE.md`.

## 2026-10-23: The store opens with ten adventure PDFs

- **Lemon Squeezy store "The Ludarium" is live** at `theludarium.lemonsqueezy.com` (live mode, not test mode). `STORE_URL` in `src/lib/config.ts` points there.
- **Ten products, all $9.99, tax category eBook,** one per RPG Demo Library game, each with its front cover and the PDF from `theludarium/rpg-adventures` (`lemon-squeezy-upload/`, rebuilt from current source on 2026-10-23). Product names are the bare titles, so no game trademark sits in a product name; each description names its game and license, links the free demo, and carries the AI-assistance credit. Encore! (Skellies) is not in the store yet.
- **Checkout links live in the library's `store.js`,** which switches every demo's buy button and the `/rpg-demo-library/` cards from "coming soon" to "Buy the PDF". `/store/` lists the ten PDFs (cover, game, pages, Buy, Play Act One free); covers are in `src/assets/rpg-pdfs/<demo slug>.jpg`.
- **Levi's pre-launch calls:** all ten are playtested, so the "edited and playtested by Levi Wilson" line stands; The Glass Comet keeps the older Cypher System Open License for now; The Sleepless Mill drops "compatible with Pathfinder Second Edition" (cover, store, library card, demo) until Levi registers for Paizo's compatibility license. The ORC attribution naming Paizo's books stays, since the license requires it.

## 2026-10-23: No "Support us"; support comes through memberships

- **Removed "Support us" from the header and footer** and deleted `/support/`, which was only a "coming soon" page. Levi's call: a tip jar or Patreon feels like asking for money; he would rather offer memberships people pay for because they get something.
- **`/support/` redirects to `/lounges/`** (301, `public/_redirects`, the site's first Cloudflare Pages redirect), so old links land on the membership vision.
- **The plan changes:** reader support (Patreon or similar) is off the Phase 1 list and "donation or Patreon-style asks" joins Ruled out in `CLAUDE.md`. People who want to back The Ludarium buy a PDF now, and later an Academy or lounge membership.

## 2026-10-23: I Made You a Mixtape article and the J-card offer

- **New article, `i-made-you-a-mixtape-board-game`, in Game Design,** added as written and kept `draft: true` until Levi approves. Drafts already render on branch previews (noindex), so no special build is needed. Levi's "At our table" section is a placeholder comment.
- **The free Mixtape J-card is a Kit incentive** (Levi's choice, option A): the PDF lives in Kit, not in this repo, and Kit delivers it when the subscriber confirms. Fully gated.
- **One Kit form per offer.** `KIT_OFFER_FORMS` in `src/lib/config.ts` holds each offer's Kit form, heading, lede, and button label. An article opts in with `offer: <key>` in its frontmatter (validated by the schema), and its end-of-article signup swaps to that offer. Same no-JavaScript `NewsletterForm`, now with a `formAction` prop. Until the J-card form's action URL is filled in, the signup posts to the general newsletter form and previews show a reminder.
- **No `/mixtape-j-card/` landing page for now** (Levi's call); the article sells the offer.
- **Built in Kit the same day:** form "Offer: Mixtape J-card" (10088125), copied from Ludarium Letters so it keeps double opt-in and the `/newsletter/thanks/` redirect. Its confirmation email is rewritten for the J-card, and confirming downloads `mixtape-j-card.pdf` (Kit's "after confirming: Download"). Rule 5664112 tags `mixtape-j-card` and starts the newsletter Welcome sequence, so J-card subscribers get the same welcome as everyone else. The PDF was printed from Levi's Mixtape J-Card design canvas at Letter landscape, actual size.

## 2026-10-23: The game shelf cluster, 34 articles in six series

- **Thirty-four articles in six series** (The Shared Shelf, Building Your Library on Purpose, The Math of Game Night, Smart Buying, Running a Play Group, Library Science for Gamers), written to Levi's brief and added in one branch. Each names its series near the top and cross-links the others, so the series hold together without a series feature on the site.
- **New category, Game Shelf** ("Building, sharing, and organizing a game collection worth playing"), for the collecting, buying, math, and library-science series. Running a Play Group went to Game Night, and the Magic Cube article to Magic & Cube. The category list is meant to adjust as articles arrive (CLAUDE.md), and 30 articles earn a home.
- **`seoTitle`, an optional frontmatter field,** sets a shorter browser-tab and search title while `title` stays the headline. The brief supplied one per article; six were shortened or had a stray pipe removed. Use it whenever a title plus " | The Ludarium" would pass 70 characters.
- **Markdown tables now scroll sideways** on narrow screens (`rehype-table-scroll`), and the in-article "Keep reading" lists were renamed "More from <series>" so they do not collide with the page's own Keep reading section.
- **Claims brought in line with the site:** the brief called sessions "Ludarium game nights," but none exist yet, so those passages now point to the lounge and its Indianapolis waitlist or to game store open play. "The Ludarium runs Cube Commonwealth with weekly draft nights" became the live site's wording: drafted weekly for about three years, relaunching as part of The Ludarium, linked to the cube article.
- **Two articles held as drafts** for Levi's review: `ludarium-classification-system` describes a five-part code (role, weight, players, length, style) that differs from the Card Catalogue's call numbers and six feel dimensions already published on the site, and `group-shelf-feature` describes "the Ludarium app, in development" at length while the Card Catalogue is live. Five other articles mention the app in one sentence each; left as written, flagged to Levi.
- **Descriptions** under the schema's 150-character floor (17 of them) were lengthened by a few words; en dashes in ranges became "to".

## 2026-10-23: The Game Shelf email series

- **A dedicated opt-in on all 34 Game Shelf articles** (`offer: game-shelf`), not the general newsletter form, so the series only goes to people who asked for it. Existing subscribers are not added automatically. New opt-ins also get the newsletter Welcome.
- **Six chained sequences, one per series, Tuesday and Friday at 8 a.m. Indiana time.** Each email teases one article and links to it; each series ends with a wrap-up that previews the next. Two emails a week keeps the 38 published emails to about four and a half months.
- **Same mechanics as the Catan course:** visual automations swap a series tag to move people along, footer links let readers skip to the next series or pause for two weeks, and the sequences exclude the pause, complete, and later series tags. IDs and links in `docs/newsletter/GAME-SHELF-SERIES.md`; the email copy in `docs/newsletter/game-shelf-emails.json`.
- **The two draft articles' emails wait unpublished** in series 6 and go live with their articles.

## 2026-10-23: The Game Shelf category page is the series hub

- **`/articles/category/game-shelf/` now works like the Catan course page:** the series email signup above the fold, then the six series in reading order, each with its articles numbered and given a one-line summary. Levi's call. A 34-article cluster needs a "start here," and the newest-first category grid could not give one.
- **How it is built:** a static route, `src/pages/articles/category/game-shelf.astro`, which wins over the dynamic `[category]` route (that route now skips the slug). Series order and every line live in `src/lib/game-shelf.ts`. Cluster articles filed under other categories (Running a Play Group in Game Night, the Cube article in Magic & Cube) are on the hub too, and any later Game Shelf article outside the series gets a "More from the Game Shelf" grid. The category filter pills moved into `CategoryFilters.astro` so the hub and `ArticleList` share them.
- **Drafts keep their place** as plain titles marked "Coming soon" on the live site, and link with a Draft badge on previews, like unpublished Catan lessons.
- **The summaries were written from the articles, then checked.** One writer per series read every article in full and drafted the lines; a second pass tested each line against the article text (claims, numbers, length, banned words, nothing implying game nights, a lounge, a league, or the app exist) and fixed seven. Lines are 55 to 100 characters and add to the title rather than repeat it.

## 2026-10-23: The Game Shelf is an Academy course; the Academy page is a catalog

- **The series hub moved from the Game Shelf category page to `/academy/game-shelf/`,** the same shape as `/academy/catan/`. Levi's call: the Game Shelf is a course, read in order, and belongs beside the Catan course. The category page went back to the normal newest-first list, with a band at the top that points to the course, so the email footers' "Browse the whole series" link still lands somewhere useful. The course is described in `GAME_SHELF_COURSE` in `src/lib/game-shelf.ts`; its page is `src/pages/academy/game-shelf.astro`, a static route beside the lesson-based `[course]` route.
- **`/academy/` is now a catalog, not a Catan landing page.** The Catan signup form came off the page (each course page has its own), replaced by a description of what the Academy is: free courses, one short lesson at a time, by email and on the site, in game strategy, game libraries, and soon game design. Then a grid of course cards (Catan, The Game Shelf, more as they come), "How the Academy works," and the questions. Card copy comes from `COURSES` and `GAME_SHELF_COURSE`, so a new course is one entry plus its page.
- **Categories can point to a course** (`course` on a `CATEGORIES` entry in `src/lib/site.ts`), which draws the band on that category's page. Only Game Shelf uses it so far.

## 2026-10-23: Site search runs on Pagefind

- **Pagefind indexes the finished site** at the end of `npm run build` (after the tool copies, before the SEO check), writing a static index to `dist/pagefind/`. No server, no third-party service, and the index grows with the site. It is the one new dependency in a while; it earns its place because full-text search over 400 pages with stemming, excerpts and filters is not something to hand-roll. Search works on the live site and on previews, not in `astro dev`, where the page says so.
- **What gets indexed:** `<main>` on every page that is not `noindex`, tagged with a section derived from the URL in `src/lib/search.ts` (Articles, Academy, Play, Lounges, For teams, Store, About). Articles add their category as a filter and a `date` sort key; lessons add their course. Signup boxes, tables of contents, related-article grids, listing grids and the Game Shelf and Catan course outlines carry `data-pagefind-ignore`, so excerpts come from real content and list pages do not outrank the articles they list. The vendor tool apps (RPG Demo Library, Game Night Madness) are not indexed; the site's own pages about them are.
- **The page uses Pagefind's JS API, not its stock widget,** so results look like the rest of the site: section and category eyebrow, title, excerpt with highlighted matches, and up to three "jump to heading" links per result. Results arrive as you type, ten at a time with "Show more"; pills filter by section with live counts; the query and filter live in the URL (`?q=`, `?in=`) so searches can be shared and the back button works; "/" focuses the box; the empty state offers suggested searches and four places to browse. Styles for the script-built pieces are global under `.search-body`, because Astro's scoped styles cannot reach elements made at runtime.
- **Search analytics stay a later step,** as planned in CLAUDE.md.

## 2026-10-24: The game tools are in search too

- **The index is now built by `scripts/search-index.mjs`** (Pagefind's Node API) instead of the CLI. It indexes `dist/` the same way, then adds one record per RPG demo and one for Game Night Madness. Levi's ask: the demos should be searchable by game.
- **Why records instead of indexing their pages:** the demos are single-file apps whose adventure text renders by script, so their HTML holds little to index and what it holds is story prose, which would match "night" or "door" searches with noise. Each record instead carries the adventure title, its game system (from `store.js`), the library card's subtitle, blurb and tags, and the demo page's own description, so "Ironsworn", "Forged in the Dark" or "Weird West" land on the right demo. Results show as Play with the game as the category. The library stays the one source of truth: add a demo there and it enters the index on the next build.

## 2026-10-24: On the Table, first-party signals (Phase 1)

On the Table is the private daily ranking of the tabletop games gaining attention fastest. Its tracker is a separate private Worker (`theludarium/on-the-table`); this site only measures and forwards.

- **`/ott.js` is a hand-written public file, under 2 KB, loaded with `defer` on every page from `BaseLayout`.** No build step to keep it small and easy to read. It sets no cookies, uses no storage, and does nothing at all when Global Privacy Control or Do Not Track is on. Tests in `tests/ott/` run the real file in a sandbox (`npm test`).
- **A page lists its games in a `games` front matter list of tracker slugs**, which becomes `<meta name="ott:games">`. Lessons and course pages take the course's `games` (in `src/lib/academy.ts`) plus their own. 28 articles were tagged to start: the ones whose title names a tracked game (strategy guides, comparisons, explainers). Articles that only use a game as an example were left out, and listicles still need their games listed.
- **Engaged view:** 15 seconds of visible time, or half the scrollable height, whichever comes first, once per page view. Time in a background tab does not count.
- **Clicks opt in with `data-ott-event` and `data-ott-game`.** `AffiliateLink` now carries `data-ott-event="affiliate_click"`, with an optional `game` prop; with no game it counts for the page's games. Downloads use `data-ott-event="download"` when the first teach sheet or whitepaper ships.
- **Signups count on the Kit form's success state, which on this site is the thanks page Kit redirects to.** Forms post straight to Kit with no JavaScript, so the thanks page carries `<meta name="ott:signup">` with the games the signup is for. Today that is `/academy/thanks/` for Catan. The general newsletter thanks page has no game, so it counts nothing.
- **`/ott-manifest.json` lists every page with games** (path, kind, title, publish date, games), built from the same content as the pages. Pages without games are left out, since the tracker has no use for them.
- **The Pages Function `functions/api/ott/e.ts` answers 204 at once and forwards through the `OTT` service binding** to `https://ott.internal/api/ott/e`, a host the tracker serves only to its binding. The visitor's IP and network travel in the request body, so no request log holds them. Without the binding (previews, local builds) it does nothing, so the site can deploy before the binding exists.
- **The privacy policy describes the cookieless counting**: what a note holds, the daily scrambled code, nightly deletion, and that GPC and Do Not Track stop it entirely.

## 2026-10-24: The Academy content plan, built as one push

Levi's "Ludarium Content Plan: Academy, TCGs, and the Hotness" (October 24, 2026) asks for 20 board game courses, 6 TCG courses, a weekly game index, and the recurring stories. Levi said to build it all rather than follow the timeline, branch per wave with his approval, site first and Kit after, and to write lesson 3 from the rulebook with a placeholder for his own table notes.

- **A general course system beside Catan.** Catan keeps its six-level design (its pages moved to `src/pages/academy/catan/`). Every other course is one YAML file in `src/content/courses/`, a folder of lessons in `src/content/course-lessons/<slug>/`, and an original diagram in `public/academy/<slug>/`. The `[course]` route renders the course page, the lessons and a printable teach sheet. Four formats: full (8 lessons), masterclass (7), Teach It Tonight (sheet plus 2), and TCG (8, all public). The writer's guide is `docs/academy/COURSES.md`; `scripts/check-course.mjs` checks a course before a build.
- **Lessons 1 and 2 are public; board game lessons past that arrive by email,** as the plan says: their pages exist for the emails but are noindex and kept out of the sitemap and search, and the course page lists them as "By email." TCG lessons are all public, because Wizards forbids an email gate for Magic and the plan applies that rule to every TCG. The Academy page copy changed to match.
- **Teach sheets** are a page per course with print styles; `scripts/teach-sheets.mjs` prints them to one-page PDFs with headless Chrome on Levi's Mac (Cloudflare's build has no browser), and the PDFs are committed.
- **Placeholders, not guesses.** No first-person play stories; `<!-- AT OUR TABLE -->` marks where Levi's notes go. Unconfirmed facts carry `<!-- VERIFY -->`, product mentions carry `<!-- AFFILIATE -->` until programs are confirmed. The build lists all three.
- **Every course was written by one agent and then attacked by a second** that re-read the official rules and fixed what it could not confirm. Carcassonne was the pilot that set the model.
- **Signups post to the general newsletter until each course has its Kit form** (`KIT_COURSE_FORMS`), so no email is lost; previews show a reminder. Kit forms and sequences come after the site, once Levi picks a paid plan.
- **Riftbound is built but stays a draft** until Riot answers in writing, as the plan requires.
- **One game index: On the Table.** The plan's index, called the Ludometer there, is the On the Table tracker that was already live (`theludarium/on-the-table`). Levi's call on 2026-10-24: one engine and one name. A BGG-based Ludometer Worker and preview-only `/ludometer/` pages were built on this branch first and then removed before merging; the useful parts are written up for On the Table's later phases in that repo. The plan's weekly section becomes "On the Table this week".
- **The Catan course now carries an unofficial notice** on the course page and every lesson.
- **Every course carries On the Table game tags** (`games` in the course YAML): its course page, lessons and teach sheet get `ott:games`, the teach sheet PDF links count as downloads, and `/ott-manifest.json` lists them (teach sheets as `teach_sheet`). The Pokémon, One Piece, Lorcana, Riftbound and Yu-Gi-Oh! courses stay untagged until those games join On the Table's game list.

## 2026-10-25: Every Academy lesson is open

- **All lessons of every game course are public pages,** indexed, in the sitemap and in site search. Until now board game lessons past the first two (the first one for masterclasses) were noindex pages reached only from the emails. Levi's call: readers should see they have the whole course, and the email is for people who want the course paced over time, not a gate. The signup stays on every course page and lesson.
- **What changed:** the `PUBLIC_LESSONS` limit and the matching sitemap filter are gone, every lesson on a course page links, and the course page says every lesson is free to read and that signing up sends them one at a time. The Academy page and the Wave 1 gift guide say the same.
- **One thing to revisit:** the plan drafts paid strategy guides from the masterclass lessons. Those lessons are now free in full, so a paid guide has to add something beyond them.

## 2026-10-25: Every game course is a level ladder

Levi liked Catan's Level 0 to 5 structure (learn to play up to expert) and asked for it in every course. His calls: scale the ladder by how deep the game is, and aim for about 20 lessons on the deep games.

- **Three depths.** Light games (Azul, Splendor, Codenames, King of Tokyo, Flip 7, Sky Team) run Levels 0 to 3 with 13 lessons. Medium games run 0 to 4 with 17 to 19. Deep games and the trading card games run 0 to 5 with 21 to 23. 31 courses, 591 lessons. Each level has a name themed to the game, a plain label, and an "after this level" outcome.
- **Labels:** Learn to play, Beginner, Intermediate, Advanced, Tournament ready, The championship path. Games without a real tournament scene (Sky Team, Flip 7, Codenames, Pandemic, Spirit Island, Lost Ruins of Arnak, Cube) top out at Expert and Mastery instead. Level names avoid words a publisher uses as an official title, so Pokémon's top level is Veteran and Lorcana's is Loremaster.
- **Teach It Tonight is folded in.** Codenames, King of Tokyo, Flip 7 and Sky Team grew from 2 lessons to 8 and then onto their ladders; the teach sheet stays their quick start.
- **How it is built:** `levels` in the course YAML and `level` on each lesson. The course page groups lessons by level, each lesson shows its level, and `check-course.mjs` enforces the ladder (orders 1 to N, levels never step down, at least 2 lessons a level). The guide is the "Level ladders" section of `docs/academy/COURSES.md`.
- **Same quality bar as the first push.** Every course was extended by one agent and then checked by a second that re-read the official rules, recomputed every probability, and fixed or marked what it could not confirm. Several real rules errors were caught that way (Codenames Duet guessing, Cascadia's Salmon C, King of Tokyo knockout math, Lorcana's ink and keywords, Castles of Burgundy's depots). Open questions stay as VERIFY markers, Levi's own notes as AT OUR TABLE markers.
- **Riftbound stays a draft** until Riot answers in writing.

## 2026-10-25: Academy catalog ordered for reach

- **Biggest audiences first.** Within each group the Academy cards now run by audience size and beginner appeal (Ticket to Ride, Wingspan, Codenames, Azul, Carcassonne, Pandemic first; Power Grid and Castles of Burgundy last), not by the wave they were written in. The first cards on a long page get most clicks, and newcomers sign up most. Card games lead with Pokémon and Magic.
- **A "Start here" row** above the groups shows Catan, Ticket to Ride, Wingspan, Codenames, Pokémon and Magic, so the two biggest card games are not buried under 26 board game cards. Each still appears in its group.
- **The order is an estimate.** Once On the Table has a few months of views and signups per game, those numbers should set it. Notes in the "Catalog order" section of `docs/academy/COURSES.md`.

## 2026-10-25: Dinosaur Island course

- **A new game course, "Room to Roar",** for Dinosaur Island (Jonathan Gilmour and Brian Lewis, Pandasaurus Games), at Levi's request. Medium ladder, Levels 0 to 4, 18 lessons, with a teach sheet, setup diagram and card art. Written by one agent from the official Rulebook 2.0 (2019) and fact checked by a second.
- **Top level is Expert, not Tournament ready:** no official tournament or organized play was found.
- **No original title from film.** The first draft borrowed a famous Jurassic Park line; course titles stay original.
- **Objective claiming:** the rulebook does not say whether a player may decline or delay a claim, so the timing lesson teaches choosing when to complete an objective instead, and a VERIFY asks for a ruling.
- **Untagged in On the Table** until Dinosaur Island joins its game list. Catalog order 285, among the strong and growing games.

## 2026-10-26: Course lessons by email, starting with the Start here courses

- **Every course page signup now gets its lessons by email** for Ticket to Ride, Wingspan, Codenames, Pokémon and Magic (Catan already had its own). Until now those signups joined the general newsletter and got no lessons. The other 26 courses got the same setup later the same day, so every published game course now sends its lessons by email (Riftbound joins when it is published).
- **One Kit form, tag and sequence per course,** one email per lesson built from the lesson files (`scripts/course-emails.mjs`, template in `docs/academy/LESSON-EMAIL.md`). The map is `docs/academy/COURSE-EMAILS.md`.
- **Pace, Levi's call: two lessons a week.** Lesson 1 sends as soon as the reader confirms, then Tuesdays and Fridays at about 8 a.m. Indiana time.
- **One shared pause.** "Pause your Academy lessons for two weeks" in every email pauses every course the reader is taking, then resumes on its own, rather than a pause per course.
- **Each course has its own signup pages,** `/academy/<course>/thanks/` and `/confirmed/`, kept out of search and the sitemap. The thanks page counts the signup for the course's games in On the Table.
- **Kit's paid plan:** sequences and rules need it. The billing page still showed the Creator trial ending on 2026-11-04 when this was built.

## 2026-10-26: Where We Play, for the Cube Commonwealth

Where We Play helps the Cube Commonwealth (about 300 Cube drafters, most on the north side of Indianapolis) pick venues by drive time. Members share where they live at `/cube-commonwealth/where-we-play/`; Levi vets venues and reads the rankings at `/cube-commonwealth/where-we-play/admin/`. Spec: `docs/cube-commonwealth/where-we-play-prompt.md`.

- **Pages Functions and D1, not a separate Worker.** The site already runs its inquiry form as a Pages Function with Resend, so the member form, the admin API and the drive-time work live under `functions/api/where-we-play/`, with every table prefixed `wwp_` in one D1 database (`ludarium-site`, bound as `DB` through the dashboard). One deploy, one database, nothing new to host. The root `wrangler.toml` exists only so `wrangler pages dev` can run the functions locally; it has no `pages_build_output_dir` on purpose, because with that key Wrangler makes the file the project's source of truth and the dashboard's variables and secrets become read-only. The visiting-companies branch, still unmerged, uses the same arrangement under the name `ludarium-visitors`; whichever lands second should point at the one database.
- **The private edit link is the whole identity system.** No accounts. Submitting makes a 32-byte token; the database keeps only its hash, and the confirmation email carries the link. The link updates or deletes the entry. Submitting again with the same email updates the row and sends a fresh link, which retires the old one. This matches the site's "no accounts" rule and costs nothing to forget.
- **Privacy model.** Raw addresses are read only by the admin routes, which sit behind Cloudflare Access at the edge and verify Access's JWT themselves (`src/server/where-we-play/access.ts`), so a gap in the Access policy fails closed. Members see only aggregate cards ("a median 14 minute drive for 40 members"), and nothing at all until five people have a location. Every member also gets a public point, snapped to the cross street or the zip centroid, which is what any member-facing map would use; the admin map has a toggle to see that view. The privacy statement uses "the app's admin", not Levi's name, at his request.
- **Free services only.** Nominatim (OpenStreetMap) geocodes addresses and cross streets, one request a second with a real User-Agent, every answer cached in `wwp_geocode_cache`. Zip centroids come from the Census 2023 ZCTA gazetteer, bundled for Indiana in `src/data/indiana-zips.ts`, so a zip-only member costs no lookup. Drive times come from OSRM's public demo server through its `table` service, one call per new member or venue, cached per pair in `wwp_drive_times` and never recomputed unless someone moves. When OSRM is down, the pair gets a straight-line estimate (great-circle distance times 1.3, at 28 mph) marked `straight_line`, and the admin page offers "Retry OSRM" to replace them. Google and Mapbox were ruled out: no budget, and the demo server is enough at this scale.
- **Leaflet for the admin map**, loaded from unpkg at a pinned version with integrity hashes, the one front-end dependency. OpenStreetMap tiles. It is the admin page only; members get no map in version one.
- **Rankings.** Median drive time is the ranking key, with the 75th percentile and the count under 20 minutes beside it so a venue that strands the far side of town shows up. An availability slot filter limits the numbers to the members who can make that night. Percentiles use nearest rank; the math is in `src/lib/where-we-play/engine.ts` with tests under `tests/where-we-play/`.
- **Events** are a minimal record (date, venue, headcount, notes) so attendance data exists from the first meetup. Site-selection research waits on it.
- **Previews.** Cloudflare Access is not in front of preview deployments, so the admin routes also accept `WWP_ADMIN_PREVIEW_TOKEN` in an `X-Admin-Token` header; the page asks for it once per tab. The variable is set for the Preview environment only, so production never has it.
- **Not built, on purpose:** Discord integration, a newsletter checkbox, accounts, per-event RSVP optimization, multi-city support, lounge site selection, paid routing APIs.
- **Dependency added:** `wrangler` at the root, for `wrangler pages dev` and D1 migrations.

## 2026-10-26: The Ludarium Guild of Game Guides

Levi asked to turn the article "How to Teach a Board Game in Five Minutes" into a full training program, built from his blueprint ("The Ludarium Guild of Game Guides: Program Blueprint", a Claude doc). His calls: the name, graduates certified as Expert Game Guides, lessons public, assets gated.

- **Its own system beside the game courses.** It teaches the teacher, not a game, so it does not fit the course YAML (no rules source, setup diagram or teach sheet). Lessons live in their own collection, `src/content/guild-lessons/`; the program, modules, ranks and principles in `src/lib/guild.ts`; pages under `/academy/guild/`. Writer's guide: `docs/academy/GUILD.md`; checker: `scripts/check-guild.mjs`.
- **Eight modules, 35 lessons.** A mindset module, the five moves (Pick, Prep, Teach, Play, Close), a field guide, and the capstone. Each lesson has one idea, a worked example on a widely owned game, a drill, and a two or three question self-check (the Catan Level check component, relabeled).
- **Ranks:** Apprentice after Modules 0 to 2, Journeyman after 3 to 5, Expert Game Guide after the capstone. Only the last is reviewed.
- **Certification by hand.** The capstone form posts to a new Pages Function (`functions/api/guild-capstone.ts`) that emails Levi through Resend, reusing the inquiry form's settings, so no new service. Levi makes the certificate at `/academy/guild/certificate/` (noindex) and replies with it. The title needs the newcomer's yes to a second game. No badge, roster or public directory yet.
- **Toolkit.** Public and indexed, because each answers a search on its own: the Teachability Scorecard, the Jargon Translator, the Gotcha Index (one gotcha per Academy board game, sourced from the course files), the Teach Library (the existing course teach sheets) and the capstone. Sent with the email course and kept out of search: the teach script, the game ladder, the pre-flight checklist, the feedback card and the self-assessment. Static site, so the "gate" is only noindex plus the email link (`/academy/guild/kit/`); that matches Levi's call to keep lessons public and gate the assets lightly.
- **Written the same way as the courses:** a pilot lesson set the model, five writers took the rest, rules claims were checked against the Academy course files, and Levi's own stories are left as AT OUR TABLE markers.
- **Email:** one lesson each weekday (about seven weeks), not the courses' Tuesday and Friday, which would take 17. `scripts/guild-emails.mjs` builds the emails; Kit setup is in `docs/academy/guild/KIT-SETUP.md`. Until the form exists, signups join the general newsletter.
- **Links in:** a feature band on the Academy page, and course boxes at the top and bottom of the original article.
- **Renamed 2026-10-27, Levi's call:** "The Ludarium Guild of Game Guides", and graduates are "Expert Game Guides". URLs stay under `/academy/guild/`, so nothing needs redirects. The site also has an article category called Game Guides; the program and the category now share a word, which suits the original article living in that category.

## 2026-10-27: No automated emails to people; form notices through Cloudflare

Levi's call: keep collecting emails, but stop sending automated emails to the people who fill out forms. Resend was never set up and is no longer used.

- **Where We Play shows the private edit link on the thanks page** instead of emailing it. The token travels in the URL fragment, which browsers never send to a server, and the page offers a copy button.
- **A repeat email is turned away, not replaced.** With the link on screen, replacing an entry would let anyone who knows a member's email take it over and read their address. Lost links go through the admin: "New link" makes a fresh one to pass on by hand.
- **Inquiry and Guild capstone notices still reach Levi**, through a small Worker (`ludarium-notify`, `workers/notify/`) bound to the Pages project as `NOTIFY`. Pages Functions cannot send email; the Worker sends through Cloudflare Email Routing, which only delivers to verified addresses, so it cannot email anyone else. No new account or dependency. The destination is a Worker secret because this repo is public.
- **Turnstile** has one widget for theludarium.com. Previews and local dev always use Cloudflare's always-pass test key, so preview URLs never need registering.

## 2026-10-27: Sushi Go!, Kingdomino and The Crew courses

- Three new Light courses (levels 0 to 3, 13 lessons each), asked for by Levi: Sushi Go! "Pick and Pass", Kingdomino "Every Crown Counts", and The Crew: The Quest for Planet Nine "The Right Trick". They are classic first games for newcomers, so they also feed the Guild of Game Guides.
- Catalog order by audience: Sushi Go! 145 and Kingdomino 155 among the biggest family games, The Crew 225 with the strong and growing ones.
- Rules come from the official rulebooks (Gamewright 2014 printing; Blue Orange 2016 rules checked against the 2024 edition; the Thames & Kosmos English rulebook and logbook). Open questions the rulebooks do not settle are left as VERIFY markers rather than guessed.
- Kit forms for the three courses come after merge, the same way as the other 31; until then their signups fall back to the general newsletter.

## 2026-10-27: Where We Play email is optional; last name added

- Levi asked for it: only the zip code is required now. Email, first name, last name, Discord handle, and street address are all optional.
- With no emails sent, the email was only an identity check. The repeat-entry guard still runs when an email is given; entries without one are not checked. The private link is still the only way back into an entry.
- Members can add or change their email on the edit page, unless another entry already uses it.
- Migration 0003 rebuilds `wwp_members` (SQLite cannot drop NOT NULL in place) and keeps drive times and venue suggesters across the rebuild. The live table was empty when it was written.

## 2026-10-27: Services section

- **"Services" replaces "For Teams" in the top nav.** It opens a menu like Lounges: All services, then one link per service. Levi plans more services later (coaching for players, coaching for designers, and others not decided yet).
- **One list drives it.** `src/lib/services.ts` holds every service; the `/services/` hub and the header menu both read it. A new service is one entry there plus its own page.
- **For Teams keeps its address, `/corporate-events/`.** Ten articles link to it, the inquiry form returns to it, and search engines already know it. It joins Services through the menu, the hub, and the search section (now "Services" instead of "For teams"). Moving it under `/services/` later is a redirect in `public/_redirects` plus a find and replace.
- **The hub names only what exists.** Future services get a single "more on the way" line, not named placeholders, until Levi decides what they are.

## 2026-10-28: Cloudflare Web Analytics alongside Google Analytics

- **Both run now.** Cloudflare Web Analytics was turned on for theludarium.com (automatic setup, 2026-10-19) next to Google Analytics. It is cookieless and counts visitors whose browsers block Google, so it is a second, rougher count; GA stays the source for events and paths.
- **The privacy policy now says so**, in "When you visit the site."
- **Reading the numbers:** Claude reads Search Console, Google Analytics, and Cloudflare Web Analytics through Levi's signed-in Chrome. No API keys or service accounts.

## 2026-10-28: Founder section on About

- **The About page now has a "Who is behind it" section** for Levi JA Wilson, Founder, Indianapolis: why he started The Ludarium (in his words, shaped for the page), his background drawn only from what the site already shows (Magic player, built Game Night Madness and the RPG Demo Library, wrote the malaphor book, For Teams), and contact links.
- **Photos:** the professional headshot leads; three fun ones (MagicFest, the stairs, sunglasses) sit in a row below to show range. All WebP in `public/images/about/`, under 100 KB each.
- **Founder facts live in `FOUNDER` in `src/lib/site.ts`.** The site-wide Organization structured data now names him as founder, with his LinkedIn in `sameAs`.
- **Contact email is `lwilson@ludarium.com`** (ludarium.com, which forwards through Porkbun), Levi's choice.

## 2026-10-28: Four Ludarium Letters, one Kit form each

- **Ludarium Letters is four newsletters, not one**: General (the big picture, with a recap of the other three), Cube, Tabletop, and Industry. Each is a weekly broadcast on its own day, sent only to the Kit segment for that letter, so a reader gets exactly the letters they signed up for and course signups never join a letter. Levi's call.
- **One Kit form per letter.** The original "Ludarium Letters" form (10079099) was renamed "Ludarium Letters - General" rather than replaced, so nothing on the site or in Kit had to be rewired; Cube (10111145), Industry (10111152) and Tabletop (10111160) are new, with the same double opt-in and redirects. Setup notes in `docs/newsletter/KIT-SETUP.md`.
- **The site keeps its own form.** The existing `NewsletterForm.astro` already posts straight to Kit with no script and no API key, which was Levi's preference, so it grew a `letters` prop instead of a new component or a Pages Function. `KIT_LETTERS_FORMS` in `src/lib/config.ts` holds the four addresses and each letter's signup copy; `KIT_NEWSLETTER_FORM` now points at the General entry, so every existing page is unchanged.
- **Articles pick a letter by category.** Magic & Cube joins Cube; Game Guides, Game Shelf and Game Design join Tabletop; Game Night, Togethering and Game Culture stay General (`letters` on each category in `src/lib/site.ts`, one line to change). An article can override its category with `letters:` in its frontmatter, which is how industry pieces reach the Industry letter until it has a home of its own.
- **The Ledger's early edition is the Industry letter.** `KIT_STORY_FORMS.ledger` points at the Industry form: the readers who want the quarterly money column a day early are the Industry readers, so one form, tag and segment serve both and the early send is an Industry broadcast. Shelf Life's `dataset` form stays separate because the CSV is delivered by that form's own after-confirmation download.
- **Welcome sequences are written, not loaded.** Three emails per letter (day 0, 2 and 5) in `docs/newsletter/letters-welcome-emails.md`: what the letter is, one idea worth the click, then the weekly shape, one question and a single mention of the other letters. Each letter's welcome names the others once and links `/newsletter/`, which now has a form per letter. Still to do in Kit: the rules that tag each form's subscribers and the sequences themselves.
- **Send days:** Tabletop on Tuesday, Cube on Wednesday, Industry on Thursday, General on Friday, so the General recap follows the week's three letters. Levi's call on the proposal. Named in the welcome emails and on `/newsletter/`.
- **`/newsletter/` keeps the General form in the hero** (one page, one main action, as the landing page rules ask) and adds a "pick your letters" section below it with a card and form per letter (anchors `#general`, `#cube`, `#tabletop`, `#industry`), which is where the welcome emails and the General letter's recaps send people.

## 2026-10-29: The Night Cage course

- **A new Light-tier game course**, "Candles in the Dark" at `/academy/the-night-cage/`: 13 lessons on four levels (Spark, Candle, Lantern, Beacon). It is cooperative with no organized play, so the top level is labeled Expert and covers Final Flickers, the Advanced game, Boss Monsters, and every player count. Levi asked for it; catalog order 245, next to Sky Team.
- **Rules come from the official Dized rules**, which say the publisher maintains them, plus the official FAQ. The publisher's own store page has no rulebook link today. Where Dized pages disagree, the course uses the more specific page: opening tiles are 4 T, 2 four-way and 2 straight (5, 3 and 2 with five players), per the setup step and the FAQ; Nerve from Staying arrives at the very end of the turn, per the FAQ; a Start tile goes on any empty, unlit space; Crumbling tiles become Pits on your next turn after stepping on them. Rules we could not settle carry VERIFY markers.
- **Publisher is Smirk & Dagger Games**, which released it under its Smirk & Laughter imprint. Smirk & Dagger publishes no fan-content policy, so the notice follows our default pattern with a VERIFY note to confirm with the publisher.
- **Not on On the Table yet**, so the course has no `games` tag. Add `the-night-cage` once it is in the tracker's games list.

## 2026-10-29: Holiday gift season content

- **The holiday batch of 10 gift drafts is published**, after a price and stock check on every product. Thanksgiving, the new-players gift guide, and the expansions-as-gifts piece got the same refresh. Products that were sold out, gone, or over a guide's price cap were swapped (for example The Fox in the Forest for 7 Wonders Duel in the under-$30 guide). Invented anecdotes, "we played" claims, and lounge promises were removed.
- **24 new holiday articles**, timed to the season: gift guides (kids by age, under $50, solo players, dads, RPG players, advent calendars, last-minute, gift cards), Thanksgiving and Friendsgiving, Black Friday deal-spotting, Small Business Saturday, Hanukkah (dreidel rules, an eight-night plan), Christmas (adult parties, families, white elephant, office parties, learning a new game), mancala, winter break, snow days, New Year's Eve, and a monthly game night.
- **Published all at once, not one per holiday.** Google needs a few weeks to rank new pages, so the Christmas and New Year's pieces need to be live by early November anyway.
- **Mancala is written about the game**, with its African roots sourced, and says plainly it is not a Kwanzaa tradition. The dreidel and Hanukkah pieces explain the game and cite Jewish educational sources rather than speaking for the holiday.
- **Prices are dated "at the time of writing"** and linked, mostly to publisher stores or US price trackers, because Walmart, Target, and Amazon pages blocked automated checks. Recheck prices before Black Friday.

## 2026-10-30: Amazon affiliate links, trial on one article

- **Trial on `/articles/best-board-game-gifts-for-kids-by-age/`**: each of the 11 games links to Amazon through the `AffiliateLink` component (`rel="sponsored noopener"`, new tab, click counted), with `AffiliateNotice` near the top. The article moved from `.md` to `.mdx` to use the components.
- **Links are SiteStripe short links** (`link.amazon/...`) made in Levi's Associates account, tracking ID `cubecommonw0a-20`. Each was checked to land on the right product, on a listing from the publisher or sold by Amazon.
- **No Amazon prices on the page.** Amazon's operating agreement does not allow showing Amazon prices that are not pulled live from its API, so price lines cite Board Game Oracle and other retailers only.
- **Disclosure:** the Amazon Associates statement is on `/affiliate-disclosure/` and in the article notice. If the trial works, roll out to the other gift guides by replacing their `<!-- AFFILIATE -->` markers the same way.

## 2026-10-30: Amazon links on the gift guides, and only Amazon

- **Levi's rule: gift guides link games to Amazon and to no other store.** No links to publisher stores, publisher product pages, other retailers, or price sites such as Board Game Oracle. News sources that report prices (Wargamer, Tom's Guide) stay as citations. Prices stay as plain "about $X at the time of writing", never cited to Amazon.
- **Rolled out to seven guides:** Black Friday deals, under $30, under $50, stocking stuffers, last-minute, gifts for dad, and new players 2026, each moved to `.mdx` with `AffiliateNotice` near the top.
- **Tagged links instead of SiteStripe for most games.** SiteStripe kept tripping Amazon's "I am human" check, so most links are standard tagged product links, `https://www.amazon.com/dp/<ASIN>?tag=cubecommonw0a-20`, which credit the account the same way. The SiteStripe short links already made stay. Each product ID was checked for the right title and in stock on 2026-10-30.
- **The link class is `game-link`, not `affiliate-link`.** Ad blockers hide anything with class `affiliate-link`, which blanked the game names for readers using one.
- **Second round, same day: eleven more guides** (couples, teens, grandparents, coworker, board game lovers, solo players, RPG players, accessories, D&D starter set, white elephant, under $20). Non-game gifts the guides recommend (sleeves, dice, trays, coins, rulebooks, starter sets) link to Amazon too. Items not on Amazon in stock stay as plain text: Cartographers (could not confirm a listing), No Thanks! (no English edition in stock), Dragons of Stormwreck Isle, custom playmats, and services.

## 2026-10-31: Amazon links on every published article

- **Levi's ask: link every game a reader could buy to Amazon, site-wide.** 226 published articles now carry about 1,690 game links. The 19 MDX gift guides keep their existing links.
- **Plain Markdown, no MDX conversion.** A small rehype plugin (`src/plugins/rehype-amazon-links.mjs`) gives any Markdown link to `amazon.com`, `link.amazon` or `amzn.to` the same treatment as `AffiliateLink`: class `game-link`, `rel="sponsored noopener"`, new tab, click counted. The article page adds `AffiliateNotice` above the body whenever the Markdown has an Amazon link and no notice of its own. Converting ~230 files to MDX was riskier for no gain.
- **One link per game per article,** on its first plain mention outside headings, existing links and the Sources list. Game names that are also ordinary words (Risk, Dread, Friday, Werewolf) link only where clearly the game.
- **Product IDs came from web search results on amazon.com,** not from loading Amazon pages (automated page loads count as bot traffic). Stock was not checked one by one, so a few links may land on an unavailable listing; generic TCG products (booster boxes, precons) were left unlinked rather than pick one for the reader.
- **Store links outside Sources were swapped to Amazon or unlinked.** Local game store and venue links in the Indianapolis guides stay, as do price trackers in the deal-spotting article. Sources lists keep their citations.
- **No links on:** Ludarium mission and lounge-plan pieces, grief and caregiving pieces, Small Business Saturday (it asks readers to shop local), and the used-games guide.

## 2026-11-02: No prices that name a shop

- **Levi's call: prices tied to a named shop come out** (Target, Walmart, Miniature Market, the Asmodee store, Gamewright's store, Thames and Kosmos, North Star, big-box stores, publisher stores). Nine articles changed. Pages should not send readers to other stores.
- **Kept on purpose:** gift-guide prices written as "about $X at the time of writing", Black Friday deal reports cited to news sources, and Magic single-card prices in the cube articles.

## 2026-11-02: Paid Guild certification

- **The training stays free; the certificate review costs $39.** A person reads every capstone and writes back, so the review is the paid part. The fee covers one resubmission. Price and checkout link live in `src/lib/config.ts` (`GUILD_CERT_PRICE`, `GUILD_CERT_CHECKOUT_URL`).
- **Pay first, then submit.** The student pays on Lemon Squeezy and types the order number from the receipt into the capstone form. Levi checks it in the dashboard. No Lemon Squeezy API key or webhook yet; automate that only if volume makes the manual check a chore.
- **Early members keep their free review.** The Guild page promised a free review, so anyone who joined before November 3, 2026 ticks a box instead of paying. Levi checks their Kit signup date.
- **The Guild register** (`/academy/guild/register/`, data in `src/data/guild-register.json`) lists certified students who opted in, by certificate number, so anyone can check a certificate. It stays out of search until it lists someone. The certificate maker builds each register line and a LinkedIn "add to profile" link.
- **The Course structured data still says free,** because the training is. The certification is not listed as an offer.

## 2026-11-03: Inbound links: earn them, never buy them

- **Strategy in `docs/marketing/LINK-STRATEGY.md`.** Earn links by being the most useful page on a subject: link-ready assets, answers to journalists, personal outreach, community help, podcasts, and later original data. No bought links, link swaps at scale, paid directories, or link networks. Claude builds and drafts; Levi sends every email and post.
- **A press page at `/press/`,** linked in the footer: quick facts (counts update each build), a paragraph journalists can use as is, the founder's bio, logo and photo downloads, interview topics, and a contact.
- **"Link to this page" boxes** (`src/components/LinkSnippet.astro`) on teach sheets and the press page give people a ready-made HTML link. Teach sheet PDFs now say "Free to print and share."
- **Guild register entries** each have a copy-link button, and the certificate maker builds a link for each listed guide to put on their own site.

## 2026-11-03: Founder email is on theludarium.com

- **The founder contact email is now `lwilson@theludarium.com`**, replacing `lwilson@ludarium.com` (2026-10-28). It shows on the About page and the press page, from `FOUNDER.email` in `src/lib/site.ts`. Levi's call.

## 2026-11-10: Pinterest site claim
Added the `p:domain_verify` meta tag to BaseLayout so Pinterest can confirm The Ludarium owns theludarium.com. That gives pin attribution, analytics for pins from the site, and rich pins. Removing it un-claims the site.

## 2026-11-18: Head Judge Arbiter moves to The Ludarium

- Levi's Magic rules judge moved from The-LJAW to the `theludarium` org and is served at `/head-judge-arbiter/`, the same way as Game Night Madness: a submodule (`vendor/head-judge-arbiter`), copied in after the Astro build by `scripts/head-judge-arbiter.mjs` with a canonical URL, share tags, the site's analytics, and the slim Ludarium bar. It has a card on `/play/` (linked to the Magic course) and a Play menu entry.
- It keeps its own dark felt-and-gold look for now; recoloring it in the site palette, as Game Night Madness was, is Levi's call.
- Its AI runs through its own Cloudflare Worker (`head-judge-arbiter`, Levi's account, Gemini free tier). `ALLOWED_ORIGINS` now lists theludarium.com plus the old github.io address. Preview builds on pages.dev cannot reach the judge; the rulebook still works there.
- The repo refreshes `data/rules.json` every Monday. Each site build pulls the newest rules from `main` (only if they parse and are not older), so rule updates go live without a submodule bump.
- The privacy page now says questions go to Google's Gemini on its free tier, which Google may use to improve its products, and that card lookups go to Scryfall.
- The app is unofficial Fan Content under Wizards' Fan Content Policy, so it stays free, with no affiliate links or paid features.

## 2026-11-18: Print-on-demand tees and hoodies

- **Physical product rule loosened.** Levi approved selling print-on-demand tees and hoodies. Games and stocked inventory stay ruled out; merch is printed per order, so there is no inventory, retail, or warehouse.
- **Separate store, linked out.** Lemon Squeezy does not allow physical goods. Fourthwall is the front runner: free plan, custom subdomain, no platform fee on physical products. Not set up yet; the account is Levi's to create.
- **Designs come from research.** About 650 inside references across the 52 Academy games, with a 24-design launch list. Files: `ludarium-ops/research/tees/`.
- **IP rules for every design:** no game names, logos, art, character names, or copied icons; no Disney, Marvel or Pokémon anything; card names only when they are plain words; no "meeple" in listings (Hans im Glück has sent cease-and-desist letters over it).
- **No merch links on Game Night Madness or Head Judge Arbiter,** to protect the BGG non-commercial approval and the Fan Content Policy.
- **Timing:** the operating plan's new-product pause runs to 2027-01-08; launch date is Levi's call.

## 2026-11-19: One-page RPG products

- **Game Night One-Pagers**, ten original one-page RPGs about game night, sold as one 13-page PDF on Lemon Squeezy (product 1533967, $12). **Make Your Own One-Page RPG**, an 11-page design workbook (product 1533969, $7). Both within the $5 to $15 standing price range. Sources and the PDF build: `revenue-ops/products/one-pagers/` and `products/one-pager-kit/`.
- **Under the Couch** is free: the newsletter offer on the one-page RPGs guide (Kit form 10213314, incentive download) and a solo browser demo in the RPG Demo Library.
- **Demo Library adds two outside one-pagers** only where the license is clear: Everyone Is John (CC BY 4.0) and Roll for Shoes (CC0). Grant Howitt's games state no license, and One Page Left forbids AI-assisted derivatives, so neither is used. Check: `revenue-ops/products/one-pagers/demo-licenses.md`.
- The games and kit are unplaytested at a real table; their odds were checked by math and simulation.

## 2026-11-19: Deep Cut goes on sale

- **Deep Cut v1.0**, The Ludarium's original cooperative print-and-play game, sells on Lemon Squeezy (product 1534068) at $12. Levi playtested it and approved the price. Plan: test $15 after about a month (inside the standing $5 to $15 range).
- **v1.0 changes from v0.3:** playtest form replaced by an About page with a game log; "Prototype, not for sale" removed; the push rule settled to match the simulation (the failed token goes back in the bag before the redraw). Source and build: `ludarium-ops/research/deep-cut/v1/`.
- The 25 MB PDF went to Lemon Squeezy through a local relay page, because the browser upload tool caps files at 10 MB.

## 2026-11-19: Articles organized for finding deeper reads

- **Game Guides split into What to Play (60) and How to Play (60).** It mixed buying lists with rules and strategy. Article URLs do not include the category, so only `/articles/category/game-guides/` moved; it redirects to What to Play.
- **`/articles/` is a hub, not a feed.** Search, six reader paths by what someone came to do, one tile per category with three first reads, the newest six, then every article. Before, 449 articles sat in one newest-first list.
- **Series from existing tags.** About 20 tags were already used as series (around 10 articles each); `src/lib/series.ts` names them and gives each category page a Start here row and numbered reading lists. Game Shelf keeps its own six series from `game-shelf.ts`.
- **Keep reading ranks the same game first**, then the same series, then the same category, and shows six. Articles in a series get a "Next in this series" box.
- **Later (after the new-page pause ends 2027-01-08):** topic pages per series, game pages per game, and a tag cleanup (2,682 tags, almost all used once).

## 2026-11-20: Amazon bounty lines (affiliate plan, step 1)

- **Prime free trial line ($12 bounty) in 22 gift guides**, just before each FAQ: "Need it by the holidays?" It is seasonal: remove every paragraph that starts `**Need it by the holidays?**` after Dec 20.
- **Amazon Business line ($15 bounty) in 15 workplace and team-building articles**: "Buying games for the office?" It stays year round.
- **Not on the corporate events page.** That page is a landing page with one job, the inquiry form, so an Amazon link there would compete with it.
- Plan and rates: the Amazon Affiliate Revenue Plan doc (Nov 20, 2026), from Amazon's US Standard Commission Income Statement.

## 2026-11-20: Dungeon Crawler Carl series (Levi's request, ahead of the new-page pause)

- **Four articles, one series** (`dungeon-crawler-carl` in `src/lib/series.ts`, Game Culture): why RPG players love the books, the books in order, the official Renegade RPG, and how to run a DCC style game in any RPG. Levi asked for them directly, so they go ahead of the Jan 8 pause.
- **Built for the Audible bounty**: each links the book 1 audiobook (B08V8B2CGV), which offers new listeners the Audible free trial, plus Kindle and paperback. The RPG article links the Starter Set (B0GRW5H3RD); the Core Rulebook has no confirmed Amazon listing yet, so it points to Renegade and game stores.
- **No spoilers past book 1's setup**, no prices, and facts only from publisher and retailer listings (book list, Jeff Hays narration, RPG contents and the Nov 23, 2026 core book date).

## 2026-11-20: Cube Commonwealth home page (/cube-commonwealth/)

- **Levi's request; a new page ahead of the Jan 8 pause.** Hub for the Cube community: story, values, weekly play, the CQC and its Passport, Cube content, services to come, and a Cube Commonwealth at every Ludarium. Data in `src/lib/cube-commonwealth.ts`.
- **Branding: "The Ludarium: Cube Commonwealth"** as the eyebrow, per Levi's plan to move the name under The Ludarium.
- **CQC is now the Cube Quarterly Celebration**: a party, not a tournament. Passport stamps replace season points: show up, lend a Cube, volunteer, go 3-0 (Levi's), plus bring a first-timer and take a road trip (Claude's suggestions). Rewards for a full Passport and the 2027 cities and dates (Indianapolis, Cincinnati, Louisville, Chicago hoped for) are stated as not yet set.
- **Mission and values come from the original cubecommonwealth.com** (read from the Internet Archive): connect and thrive together one Cube at a time; joy of the journey, growth, lift up the builders.
- **No venue named for the weekly draft.** The night and place move, so the page points to the Discord for the current one.
- **No photo.** Only stock card photos exist, and none show Cube; the hero uses community numbers instead.
- **Services (coaching, Cube design help) say "On the way"** with no prices or dates. Interest goes to the Discord.
- Added to the Play menu under Play in person, and to the Play search section.

## 2026-11-22: The Cube Library

Public list at `/cube-commonwealth/cubes/`, seeded from Levi's spreadsheet, with submissions held in D1 until Levi approves them. The page shows first names or handles only because this repo is public. No Cube images, since Cube Cobra art is publisher card art. The queue sits under the Where We Play admin path so the existing Cloudflare Access policy protects it.

## 2026-11-23: Cube Library images and daily refresh

Levi chose to show each Cube's Cube Cobra image on its card, as an exception to the rule that publishers' art needs permission. Images load from Cube Cobra rather than being copied here, each credits its artist, and the page carries a short ownership notice. The `ludarium-cube-refresh` Worker updates card counts and dates once a day per Cube. It leaves descriptions alone so edits are kept.

## 2026-11-23: Events calendar

Levi asked for a calendar at `/cube-commonwealth/events/`, so it goes ahead of the Jan 8 new-page pause and replaces the old "no public events calendar" line in `CLAUDE.md`. There are no accounts: saying "I'm going" takes a name, and the visitor's device keeps a private token so they can change their answers later. People who are going suggest Cubes from the Cube Library and rank them, and the site counts the ballots by ranked choice (instant runoff). Voting closes 24 hours before the start unless the organizer picks another time, and a result stands once voting has closed. Whether a suggested Cube can be at the table is handled lightly, with "I can bring it" and an organizer who can set or override the Cube, rather than with hard limits. Sample events answer only with `?samples=1`, in lists and by id, so made-up events never reach the public. Preview addresses can read the calendar but cannot write to it, because they share the production database and use an always-pass human check. The tables are prefixed `cal_`, and the admin page sits under the Where We Play admin path so the existing Cloudflare Access policy covers it. No new dependencies: the 3D is plain CSS. Spec: `docs/calendar/SPEC.md`.

## 2026-11-25: Slugblaster course, the Academy's first roleplaying game

- **Levi's request, ahead of the Jan 8 new-page pause.** A 12-lesson masterclass at `/academy/slugblaster/`, six levels from Grom (learn to play) to Icon (mastery), written from Levi's own copy of the version 1.31 rulebook and the 1.33 playsheets, then checked by a second reader against the same text.
- **Licensed use.** Slugblaster's official third-party license (on slugblaster.com) allows game aids based on the game and requires a set credit line, which is the course's notice. Its art, logos, and trade dress are not allowed, so the diagram and card art are original and rules are in our own words.
- **A new catalog group, "Roleplaying games."** Course YAML can now set `group`; without it, courses fall into Board games or Trading card games as before. The Teach Library lists the group too.
- **RPG teach sheet headings.** `teachSheet.labels` can rename the sheet's sections ("When you act" instead of "On your turn", "What you track" instead of "Scoring"), since an RPG has no turns or score.
- One Amazon link, the hardcover rulebook (1736877518). Free resources (playsheets, Turbo X, the Quantum Kickflip actual play) link to slugblaster.com. Not tagged in On the Table, which has no RPGs yet.

## 2026-11-26: Ludus Latrunculorum course with a free print-and-play kit

Levi asked for an Academy course on the Roman game Ludus Latrunculorum, with a printable board and pieces as a download behind a form. No Roman rulebook survives, so the course teaches "The Ludarium table rules", built on the Locus Ludi "Piso variant" (Ulrich Schädler's project at the University of Fribourg): an 8x8 board (the most common surviving Roman size), 16 pieces a side placed on an empty board, one-step orthogonal moves, sandwich capture, corner capture by two, safe entry, and most captures wins, with a 30-turn no-capture stop adapted from R. C. Bell. The dux is taught only as Bell's 1960 invention. The PDF is delivered by a new Kit form, "Offer: Ludus Latrunculorum print and play" (10248035), so it never sits in `public/`. Courses gained an optional `offer` field for this.

## 2026-11-27: Game theory course and Game Theory Workshops

Levi asked for an Academy course on game theory, so players can learn on purpose what they already pick up by trying to win, carry it to work, and so the course can anchor a corporate workshop service. The course, Read the Table (`/academy/game-theory/`), is the first skills course: it reuses the game-course system with `group: "Skills"`, which swaps game wording for cheat-sheet wording, rather than a new program like the Guild. 18 lessons on five levels (Player, Tactician, Strategist, Negotiator, Architect), each with an "At work" section. The new service page `/game-theory-workshops/` reuses the corporate inquiry form with a hidden `service` field (`INQUIRY_SERVICES` in `functions/api/inquiry.ts`), so both services share one Function, one email path, and the GA4 `corporate_inquiry` thanks page. Formats and prices wait on Levi; the plan is `docs/corporate/GAME-THEORY-WORKSHOPS.md`.

## 2026-11-28: Workshop prices

Levi chose the middle price level from the corporate option sheet for both services: 90 minutes from $900, a half day from $2,500, a full day from $4,800. The team workshops (Table Session, Half-Day Workshop, Full-Day Program) and the game theory workshops (Strategy Session, Half-Day Strategy Lab, Full-Day Program) now show their formats and "from" prices on their pages, from one data file (`src/lib/workshops.ts`, component `WorkshopFormats.astro`). The travel line ("outside central Indiana, we quote travel separately") is Claude's suggestion and easy to change. No first-client discount is published; it stays a reply option for Levi.


## 2026-11-28: Morning automations for Bing, near-miss Google pages, and Amazon links

Levi approved three new morning jobs. ChatGPT search leans on Bing's index and AI assistants send our best visitors, so every new or changed page now goes to Bing (and the other IndexNow engines) each morning. The key file is `public/5182ff22adf8bcac07780a52dc5ba62d.txt`; it is public by design and is not a secret. The submitting script and its state live outside this repo (`revenue-ops/tools/indexnow.mjs`, state in `ludarium-ops`). A second job rewrites the titles, descriptions and one answer section of pages Google ranks between 8 and 20, a few a day, never the same page twice within four weeks. A third checks the Amazon links on the pages that earn, through web search rather than fetching Amazon pages, and swaps dead or replaced listings.

## 2026-11-30: The Game Atlas (/world/)

- **Levi asked for it and lifted the new-page pause for it.** A spinning globe in the spirit of the head on leviwilson.me: pick a country, see its five most popular traditional games and five most popular modern games, click a game to learn it.
- **Our own research, with sources on every pick.** No public source counts plays by country, and BoardGameGeek data is off limits until the commercial license comes through. Each country file in `docs/game-atlas/research/` cites its evidence and rates its confidence; the country pages show both. Method and definitions: `docs/game-atlas/RESEARCH.md`. "Popular" means how many people play, so mass-market games rank when the evidence says so.
- **First 30 countries:** the 30 most populous, swapping DR Congo, Tanzania, Myanmar, and Sudan (thinnest sources) for Spain, Canada, Poland, and Australia. The four wait for the next wave.
- **No runtime libraries.** The globe is a 2D canvas with an orthographic projection written by hand. `world-atlas`, `topojson-client`, and `d3-geo` are dev dependencies used only by `scripts/game-atlas-globe.mjs`, which writes the dot file (`public/world/globe.bin`, about 120 KB) and the country index once; their output is committed, so the site build never runs them.
- **Plain HTML first.** The country list and the 30 `/world/[country]/` pages carry every list and source without JavaScript, for search engines and screen readers. The globe page also has a country select for keyboards.
- **One slug per game across countries.** Mafia and Werewolf are one game (`mafia`). Regional cousins with their own names and rules keep their own slug (parchís, parqués, each mancala game); Mensch ärgere Dich nicht counts as ludo, which the rulebook files as traditional; they can share an article later if the rules match.
- **Every game links to an introduction.** Existing Academy courses (first lesson) and how-to articles first; otherwise a new intro article, `how-to-play-<slug>`, written to `docs/game-atlas/INTRO-ARTICLES.md`. No affiliate links in those articles for now: ASINs cannot be checked without opening Amazon pages.

- **2026-12-01: Amazon links in Atlas articles.** Twelve modern game articles now carry one Amazon link each, in "What you need", reusing ASINs already on the site so the morning link check covers them. New ASINs come only from WebSearch, never from opening Amazon pages.

## 2026-12-02: Where We Play share image

- Levi wanted to post the member map in the Cube Commonwealth Discord without giving anyone away. The admin's "Make share image" button draws a PNG with one circle per zip code, sized by how many people shared from it, placed at the zip's center.
- The image never uses street addresses, cross streets, single member points, or venues. The summary endpoint sends only zip, count, and the zip's center for it.
- Drawn in the browser on OpenStreetMap tiles (they allow image export), with the attribution OpenStreetMap requires. No new dependency.

## 2026-12-02: Course students get a one-click way into the letters

- **Courses still never join a letter on their own.** Levi wants students to know the letters exist and choose. Two touches per course: a standalone "Want more than <Game>?" email after lesson 3, and a short block in the last lesson. Levi picked these two over a confirmed-page card or a footer line in every lesson.
- **One click, no second form.** Students are already confirmed, so the links are Kit link triggers (rules 5743249 to 5743252) that add the `LL:` tag and start that letter's welcome. They land on `/newsletter/joined/<letter>/`.
- **Lead letter by course:** Cube for Magic and Cube draft, Tabletop for the rest, with all four letters offered.
- **Known risk:** some work email scanners open links, which could add someone who never clicked. The joined page and the welcome email let them reply to be taken off.

## 2026-12-02: Prime Video links go to the title page

- Levi asked to promote Prime Video (after seeing a $6 bounty). Amazon's rate card (Associates Central, Rate Plan) pays $5 for a Prime member's first eligible stream and $0.25 a stream after that, from a link to the title's own page; the $6 is for add-on channel trials such as Paramount+, and a Prime trial pays $12 until 2026-12-31 from `amazon.com/prime`.
- So every mention links the show's page: `https://www.amazon.com/gp/video/detail/<ASIN>?tag=cubecommonw0a-20`. The rehype plugin marks it sponsored and the article page adds the disclosure, as with game links. ASINs come from web search restricted to amazon.com, never from fetching Amazon pages.
- Prefer titles included with Prime (only those earn the stream bounties). Status checked on JustWatch US 2026-12-02: The Hobby, Under the Boardwalk, Going Cardboard, Vox Machina and The Mighty Nein included; Igniting the Spark free with ads; Gamemaster, The Game Designers and The Next Great American Game rent or buy. Catalogs change: recheck before relying on a status.
- Mentions in six existing articles plus four new ones (`board-game-documentaries`, `the-hobby-tales-from-the-tabletop`, `igniting-the-spark-magic-documentary`, `under-the-boardwalk-monopoly-documentary`), added during the new-page pause at Levi's request.

## 2026-12-02: Bandu-style DIY series and stacking set templates

- **Five articles, one hub.** Levi asked for a DIY series on making a Bandu set ("Build it now", overriding the new-page pause). The hub is `/articles/make-your-own-bandu-game/`; the rules, shop build, piece design, and no-saw articles link back to it and to each other.
- **Original pieces, not a replica.** No public source gives the original Bandu or Bausack piece sizes, and none were measured, so the templates are 24 original Ludarium shapes (`tools/print-and-play/stacking-set/pieces.mjs`) plus five round pieces. The articles say "Bandu-style" and carry a not-affiliated trademark line. A measured "classic set" article can follow if Levi gets a real set to measure.
- **Rules in our own words.** The rules article recommends the Milton Bradley Bandu rules (5 beans, refuse and bid auctions) and explains where Bausack editions differ. The house calls (spent beans leave the game, the auctioneer can bid) are labeled as such.
- **Free templates as a Kit offer.** `ludarium-stacking-set-templates.pdf` (9 pages: how to use, five pattern sheets, cut list, design grid, rules card) is the incentive on Kit form 10277238, duplicated from the Ludus Latrunculorum offer, with no tag rule and the badge off. Every article in the series uses `offer: stacking-set`. Rebuild with `node tools/print-and-play/stacking-set/build.mjs` and upload the PDF again.

- **Maker pack, gallery, giant set, pins (same day).** Levi said "Yes, build these and use your recommendation for prices". The Stacking Set Maker Pack is $12 on Lemon Squeezy (product 1538340, tax category Digital Graphic / Template): laser SVG and CNC DXF files for every piece, STL files for 30, and giant yard-set patterns, one zip built by `tools/print-and-play/stacking-set/maker.mjs` (the zip and `dist-maker/` are gitignored; upload the zip again after a rebuild). $12 matches the One-Pagers and Deep Cut. The license allows personal use and gifts; selling finished sets needs a request by email.
- **`/stacking-set/` is the series home:** free templates signup, maker pack, guides, FAQ, and a reader gallery. Gallery photos arrive by email to hello@ with first name, city, and permission; add them to `STACKING_GALLERY` in `src/lib/stacking-set.ts` with the image in `src/assets/stacking-set/gallery/`. First names and cities only. No upload form, so no new service.
- **Giant yard set** is a sixth article (`/articles/giant-yard-stacking-game/`) at 3x scale from 2x lumber; its posters are in the maker pack, and the free route is scaling the templates with a grid.
- **Four Pinterest pins** (revenue-ops batch `stacking-set-2026-12`) scheduled Dec 18 to 21 at 1 PM, after the gift-guide push.

## 2026-10-29: Offers do not join Ludarium Letters

- **Signing up for an offer (Mixtape J-card, Game Shelf series) is not agreeing to a newsletter.** Levi's call. The two offer rules in Kit no longer start Welcome - General, and offer signups get no `LL:` tag.
- **The offer's confirmation email invites instead.** Both confirmation emails had said "You're also joining The Ludarium newsletter"; that line now asks readers to pick their letters at `/newsletter/#letters`, and says the letters are separate from the offer.
- **Site copy matches:** the offer ledes in `KIT_OFFER_FORMS` no longer say "Join The Ludarium newsletter".

## 2026-12-04: The Game Night Planning Kit is free

- **Free, not $12.** Levi's call. The kit (15 pages, full color plus ink saver) lives at `/game-night-kit/`, a landing page that asks for first name, last name and email.
- **Delivered by email, not by a download button.** Kit form 10284941 (double opt-in) → rule 5746817 tags `game-night-kit` and starts sequence 2999758: the kit at once, then one email two days later that offers the four Ludarium Letters with one-click join links. The offer still never joins a letter by itself (2026-10-29). PDFs sit in `public/downloads/` with `X-Robots-Tag: noindex`. Map: `docs/newsletter/game-night-kit-emails.md`.
- **Where it shows:** the store's "Teach and host" section, and the end-of-article card on Game Night articles that have no paid product match (that card is not counted as a store click).
- **Later (Levi, 2026-12-04):** when Levi's book on teaching people to play games is published, add a third email to the sequence that pitches the book.
- New-page pause note: this page is Levi's direct request, so it is outside the pause to 2027-01-08.

## 2026-12-07: GitHub runs the tests on every push

- **Why:** the Cloudflare Pages build does not run the tests, so six of them had gone stale on `main` without anyone seeing (fixed in `2bc9641`). Levi said yes to a check.
- **What:** `.github/workflows/tests.yml` runs `npm test` on every push to any branch, on the Node version in `.nvmrc`. There is no install step, because the tests use only Node's built-in modules. The repo is public, so the minutes are free.
- **It warns, it does not block.** A failing run puts a red mark on the commit; Cloudflare still deploys. The BGG worker's own tests (`workers/bgg`, Vitest) are not part of it.
- This entry sits above the one below, out of date order, so branches that add to the end of this file still merge cleanly.

## 2026-12-05: Lesson links work again, and strategy guides say what to buy

- **Links to course lessons were rendering as plain text on the live site.** `src/plugins/rehype-unpublished-links.mjs` only knew the Catan lessons folder (`src/content/lessons`), so every Markdown link to a game course lesson, a Guild lesson, a teach sheet or the Guild toolkit was treated as unpublished and unlinked: about 640 different targets from articles and lessons. The plugin now also reads `src/content/course-lessons` (skipping courses marked draft), `src/content/guild-lessons`, and the non-lesson pages under `src/pages/academy`. Checked against a full build: every link target it keeps has a page, and the only ones it still unlinks are the draft Riftbound course and one draft Catan lesson.
- **Cache note:** Astro keeps rendered Markdown in `node_modules/.astro/data-store.json` and does not notice a changed plugin. After editing a rehype plugin, build once with `npx astro build --force`.
- **"Get the game" line on the eight strategy guides** (Ticket to Ride, Azul, Carcassonne, Dominion, Pandemic, Splendor, Wingspan, 7 Wonders): the base game, the usual next expansion, and a link to the course's expansions lesson. All Amazon links reuse listings already on the site. Carcassonne's Inns & Cathedrals is named but not linked, because Amazon search showed its listing as unavailable.

## 2026-12-07: Outbound links open in a new tab

- **Levi's call.** `scripts/outbound-links.mjs` runs after the build and the tool copies and sets `target="_blank"` and `rel="noopener"` on every link to a host outside theludarium.com (subdomains count as ours), keeping `rel="sponsored"`. `/ott.js` applies the same rule to links pages build in the browser. Internal links are unchanged.

## 2026-12-07: Careers page

- **Levi's request, so it is outside the new-page pause to 2027-01-08.** `/careers/` lists open positions and `/careers/[slug]/` shows each one. Positions live in `src/lib/careers.ts`; set `open: false` to close one.
- **First two roles:** Workshop Leader and Table Facilitator, both independent contractors in Indianapolis.
- **No pay figures on the pages** (Levi, 2026-12-07). Each role says how pay works in words: a flat fee per workshop, or one amount per session. The numbers stay in the Corporate Workshops sales plan and are shared on the first call. The JobPosting data carries no salary either. A test keeps dollar amounts, percentages and hourly rates out of `src/lib/careers.ts`.
- **Applications come through a form** on each role's page (see the next entry). The first draft used a mailto link; Levi asked for a form the same day.
- **Open roles carry JobPosting structured data** so Google's job search can list them. Footer link under The Ludarium; the privacy page gained a short "When you apply for a role" note.
- **Published 2026-12-07** on Levi's word ("Publish all of the career pages"). The application thanks page is marked noindex and kept out of the sitemap, like the other thanks pages.

## 2026-12-07: Job application form

- **Levi's request:** a form with first name, last name, email, phone, and a resume upload; the applicant goes to Kit under a new tag and gets an automatic "we received your application" email, then one a day later inviting them to the newsletters.
- **How it works:** the form posts to a Pages Function (`functions/api/apply.ts`). The Function emails the application to Levi with the resume attached, then adds name and email to Kit. Kit cannot take file uploads, so the resume goes by email only.
- **Kit through its API, with a key** (changed 2026-12-07, Levi's choice). The first version posted to a Kit form's public address, the one a browser uses. The first test from the deployed site showed Kit holds sign-ups that come from a server as suspected bots, so no automatic email went out. The Function now calls Kit's API with the secret `KIT_API_KEY`: create the subscriber, add the tag, start the sequence. Do not post to a Kit form's public address from a Function or Worker.
- **Nothing is stored.** The resume and phone number go only to Levi's inbox. Kit gets name and email. No database table, no file storage.
- **The notify Worker gained attachments.** `ludarium-notify` now takes one optional file per notice (up to about 5 MB) and sends it as a second MIME part. Notices without a file are byte for byte what they were.
- **The Worker has to be redeployed for resumes to attach** (`npx wrangler deploy -c workers/notify/wrangler.toml`). Until then an application still arrives, and a second notice says the resume did not come through so Levi can ask for it.
- **Resume is optional** (PDF or Word, up to 5 MB, checked by its first bytes as well as its name). Levi asked for the ability to attach one, and the Table Facilitator role is casual work where many good people will not have one ready. One line makes it required.
- **The three short questions moved to the first call.** The mailto draft asked them up front. The form keeps to the five fields Levi listed, and the page shows the questions under "What happens next" so people can think ahead.
- **No double opt-in for applicants.** The Kit form confirms them at once, so the "received" email is the first thing they get, not a "confirm your subscription" email. They join no letter unless they click a join link in the second email.
- **One tag, `job-applicant`.** Role-by-role tags can be added later if Levi wants to email one group. The role is in the notice Levi gets.
- Kit IDs and the wording of both emails: `docs/newsletter/careers-emails.md`.

## 2026-12-07: A fifth letter, Design

- **Ludarium Letters: Design, every Monday** (Levi: a newsletter "solely focused on Tabletop Game Design"). One design idea worth stealing, one game taken apart, a prototyping or playtesting tip, and calls for designers and contests.
- **Monday, so the week runs Design, Tabletop, Cube, Industry, then General** on Friday as the recap.
- **Game Design articles now offer the Design letter** at their end instead of Tabletop.
- Kit: form 10298358, tag `LL: Design`, segment LL - Design, welcome sequence Welcome - Design (three emails, in `docs/newsletter/letters-welcome-emails.md`), and a one-click join rule.

## 2026-12-07: Downloads are free for an email address

- **Every PDF and zip that sold on Lemon Squeezy is now free** for an email address (Levi: grow the newsletters and earn from email instead). That is the ten adventure PDFs, the teach cards and bundle, Game Night One-Pagers, Make Your Own One-Page RPG, Deep Cut, the Stacking Set Maker Pack, and 12,000 Years of Play. The Guild capstone review (a service) and the Fourthwall tees (physical) stay paid.
- **One Kit form per download, double opt-in.** Confirming opens `/downloads/ready/?item=<slug>`; tags `free-download` and `download-<slug>` record what each person took, for later email offers.
- **A download does not join a letter.** One email a day later offers the weekly letters, one click each (Levi's pick, like the Game Night Kit).
- **The Lemon Squeezy products are unpublished, not deleted** (Levi's pick), so sales history stays.
- **The files sit in `public/downloads/`**, so the gate is soft. Accepted, as with the Game Night Kit. Kit setup and emails: `docs/newsletter/free-downloads.md`.

## 2026-12-08: The Keepers (serialized Magic card registry)

- **Name and home: The Keepers at `/keepers/`.** A registry of every serialized Magic card built around the people who keep them, their stories, and video interviews. Existing trackers count numbers; none tracks owners or stories. Plan: Claude Doc "Serialized Card Keepers: Project Plan". Code notes: `docs/keepers/`.
- **Launch January 12, 2027,** after the new-page pause. Built on the branch `keepers/build` and merged at launch.
- **2026-12-08 update: launched early.** Levi reviewed the preview and moved launch up to December 8, 2026, an exception to the new-page pause. Copy pages also gained the full interview layout (YouTube on The Ludarium channel), and the sample copy builds only on previews.
- **Static pages from repo data; only claims touch a server.** Approved copies and keepers live in `src/data/keepers/` JSON and build the pages, so the registry is fast, ranks, and needs no database reads. Claims go to a Pages Function and wait in the site's existing D1, never shown publicly.
- **Pages Function on the existing D1, not a separate Worker.** Simpler than the plan's separate Worker: the site already has D1, Turnstile, the notify Worker, and the Kit key. Same for review: Claude reviews from the notice email and a wrangler query, instead of an admin page behind Cloudflare Access. Revisit if claims outgrow that.
- **Photos reach Levi's inbox; R2 is optional.** Each claim photo is attached to the notice and also saved to an R2 bucket when one is bound. Photos are never published.
- **Claude reviews and approves** claim-photo and graded claims. Proof is a single-use claim code (14 days) photographed with the card, or a grading certificate. Two claims on one number mark it disputed.
- **Interviews for every keeper at launch, no value threshold.** If bookings outgrow the interviewers, add interviewers first (Levi plans to ask Ryan Byle after launch), then a threshold. Booking on Calendly; recording with Google Meet plus Fathom's free plan, since free Gmail cannot record in Meet.
- **Sale prices shown only with the keeper's OK. No affiliate links on card pages at launch.**
- **Print runs live in `src/data/keepers/print-runs.json`** because Scryfall flags serialized cards but has no run. A few runs are marked `verify` until a primary source confirms them.

## 2026-12-08: Articles page becomes an explorer

- **Levi's ask:** the reader-path and topic cards on `/articles/` were good but still too much text, and the page held every article as a card. He wanted visitors to explore their way to something to read.
- **One hand at a time.** "What brings you here?" is now a row of pills and the topics are eight hex tiles (the logo's tile). Picking one deals three article cards onto a felt table. The deck button deals three more. A topic also shows its series as chips. "Just published" and "Surprise me" are two more pills. The page shows three titles at a time instead of forty-two links.
- **Same organization underneath.** Reader paths, Start here picks, and series still come from `src/lib/series.ts`. A path deals its three reads, then keeps going through the series or topic it led to. A topic deals its Start here picks first, then the rest shuffled. A series with a set order (Game Shelf, Dungeon Crawler Carl) is numbered.
- **"Every article" is now a plain index,** one line per article, sixteen showing and thirty more per press. It replaces 667 cards and the Newest section (the index is newest first, and "Just published" deals the newest). The page's HTML went from about 1.5 MB to about 0.35 MB. Every link is still in the HTML for search engines and for visitors without JavaScript.
- **The index rows are the data.** The script reads category, reading time, and series from the rows, so the article list is on the page once. Dealing rules are pure functions in `src/lib/articles-deal.ts` with tests.
- **The chosen hand lives in the address** (`#deal-topic-game-night`), so Back and shared links return to it. Newsletters can link straight to a hand.
- **GA4 events:** `articles_explore` (a pill, tile, or chip), `articles_deal_more`, `articles_explore_open` (a dealt card clicked), `articles_index_more`.
- **Not built yet:** a saved reading list ("keep this card") and a reading-time filter. Both fit the same table if the explorer earns its keep.

## 2026-12-08: Mars on the Game Atlas

Levi asked for Mars to work like Earth's countries, with known areas of Mars and Mars-themed tabletop games, as a fun way to make it interactive.

- **Mars can be landed on.** The Mars stop on the trip out from Earth gets an "Explore Mars" button. Mars glides in and becomes the globe: drag, zoom, tap a region, read a card. Zoom out to lift off. `/world/?w=mars` and `&r=<region>` link straight in.
- **22 regions, three games each.** Mars has no countries, so the borders are ours: seed points with weights in `src/data/game-atlas-mars.json`, worked out in the browser. No new files to download.
- **Real places, real games, made-up rankings, and the page says so.** Summaries and game facts are sourced in `docs/game-atlas/MARS.md`; the reason under each pick is a joke that ties the place to the game. This keeps the Atlas's promise ("every list is researched") honest: the Mars cards never claim to be data.
- **Official map names lead where they exist.** Terraforming Mars is Tharsis's top pick because its board is Tharsis; the Hellas, Elysium, Utopia, Cimmeria, Amazonis and Vastitas maps top their own regions.
- **Quiet on the Earth page.** One text link by the country finder ("Or visit Mars") and one section under the country list. No per-region pages, no articles, no affiliate links, so the new-page pause holds.
- **Country waves stay stopped.** This does not restart them; no new countries unless Levi asks.

## 2026-12-09: Every world on the Game Atlas can be landed on

Levi liked Mars and asked for the same idea on the Moon, the rest of the planets, and the Sun: find games related to each world, use real regions, and assign the games to them.

- **Nine worlds, one set of code.** The Mars code became shared (`src/lib/game-atlas-worlds.ts`, `src/lib/game-atlas-world-geo.ts`, `src/scripts/game-atlas-world.ts`), and each world is one data file in `src/data/game-atlas-worlds/`. The Moon has 36 regions, Mercury 17, Venus 21, Jupiter 12, Saturn 10, Uranus 7, Neptune 8, the Sun 8. With Mars that is 141 regions.
- **The Mars rule holds everywhere.** Real places, real games, made-up rankings, and the page says so. Summaries and game facts are sourced in `docs/game-atlas/WORLDS.md`; every fact a joke leans on has to be true. A second, independent fact-check pass ran before anything shipped and raised 134 points (19 of them plain errors); all were fixed in the data.
- **Real regions means different things on different worlds.** Rocky worlds use named seas, basins, craters and landing sites. The giant planets have no ground, so their regions are the named belts, zones and storms, plus Saturn's and Uranus's rings, which can be tapped. The Sun's are its sunspot belts, polar crowns, poles and corona.
- **Not enough games are set on some worlds, and the shelves say so.** Mercury has no game of its own, so its shelf is the games that stop there, plus one named for the god. Uranus leans on Shakespeare, because its moons are named from his plays. The Sun's shelf includes games that only move a sun around the table. Each shelf's note says which kind of link it is.
- **No BoardGameGeek data, still.** Two sources traced back to it or to a fan's code (the High Frontier site list and the Buck Rogers board), so those games are described in general terms only.
- **Venus was a third of a turn off.** Its dot map started at 240 E. The planet script now takes a left-edge longitude and `planets.bin` was rebuilt, so real coordinates land on the right dots.
- **The analytics event was renamed** from `atlas_mars` to `atlas_world`, with a `world` parameter. `atlas_mars` ran for one day.
- **Quiet on the Earth page, as before.** One picker by the country finder ("Or leave Earth") and one section under the country list ("And past Earth"), folded up by world. No per-region pages, no articles, no affiliate links, no prices, so the new-page pause holds.
- **Country waves stay stopped.** These worlds are not country waves; no new countries unless Levi asks.

## 2026-12-09: The Cube Commonwealth Passport joins the Books page, with a free PDF

- **A second book, on the first book's design.** Levi published the Cube Commonwealth Passport (2027 Edition) on Amazon and asked for it on the Books page, "following the website design" of the malaphor book. Its page is `/books/cube-commonwealth-passport/`. The shared layout moved out of the malaphor page into `src/styles/book-page.css` so both pages (and the next book) use one set of styles; each page keeps only its own blocks.
- **The URL has no year.** Each year's edition replaces the last at the same address, so links from Discord and the Cube Commonwealth page keep working. The free PDF's slug does carry the year (`cube-commonwealth-passport-2027`), because the file, the Kit form and the tag belong to one edition.
- **Plain Amazon link, like the malaphor book.** Levi's short link carries an Associates tag; the site uses the plain product address it lands on, so the book pages need no affiliate disclosure. Change this only if Levi asks for the tagged link.
- **The whole book is a free PDF for an email address** (Levi's request), through the same Kit flow as every other free download: a form, a confirmation email whose button opens the download, and one email a day later offering the weekly letters. This form also asks for a last name, as Levi asked. The form sits on the book's page, so nobody has to click through to a second page first.
- **No ISBN or publisher line yet.** They are not in the print files and the Amazon page is not something Claude reads, so the page leaves them out until Levi supplies them.
- **Books index rebuilt as a shelf.** Each book shows its cover, what kind of book it is, the ways to get it (Paperback, Kindle, Free PDF), "See the book", and one direct action. The store's Books list and the Cube Commonwealth page's Passport card now point at the new page too.

## 2026-12-10: No more tees, hoodies, or clothing

- **Levi retired the merch.** Selling clothing is selling fashion and taste, and The Ludarium is not in that game. This reverses the 2026-11-18 print-on-demand decision; clothing joins the ruled-out list in CLAUDE.md.
- **Off the site:** the Store's Tees and hoodies section and menu item, the Suggest a shirt page, its form and `/api/shirt-idea`, `src/lib/merch.ts`, and the tee links in four gift articles. `/store/suggest-a-shirt/` now redirects to `/store/`.
- **Kept:** the D1 `shirt_ideas` table and `scripts/shirt-ideas.mjs`, so past suggestions can still be read or deleted on request; the privacy page says the form is closed.
- **Outside this repo, Levi's call:** the Fourthwall shop at shop.theludarium.com and the tee pins on Pinterest.

## 2026-12-10: Cube Design Studio, paid 1:1 Cube design coaching

- **Levi asked for it** with a full brief: service page, checkout, welcome, intake, policies, and gift pages under `/cube-design-studio/`. Prices are Levi's ($297 Foundations, $247 founding price for the first 10, $475 Full Build, $99 add-on, $125 Playtest Night).
- **Stripe Payment Links, not Lemon Squeezy.** Lemon Squeezy's prohibited products list bans services of any kind, consulting included. Payment Links handle terms consent, gift custom fields, and the redirect to `/welcome/` with no code on our side.
- **Booking on Cal.com,** embedded as an iframe on the welcome page.
- **Intake is a Pages Function** (`/api/cube-design-intake`) using the same NOTIFY Worker and Turnstile secret as the corporate inquiry form, so it needs no new secrets. It emails hello@ only (Email Routing can send only to verified addresses); Levi forwards to the designer. Nothing stored, no Kit.
- **All settings in `src/lib/cube-design-studio.ts`;** designers in `src/data/cube-designers.json`. Blank links fall back to email on the live site and show preview notes. Setup steps: `docs/cube-design-studio/SETUP.md`.

## 2026-12-10: Cube Design Studio page redesigned, with things to try

- **Levi asked for it:** the first page was all text. The ask was a better design and ways for a visitor to interact.
- **The felt table from `/articles/` is the look.** The hero deals the four deliverables onto the felt as paper cards; each card opens its session below. Shared styles: `src/styles/cube-design-studio.css`.
- **Three small tries, one per session,** in tabs (`src/components/cds/SessionTour.astro`): seat a table and see how much of a Cube it drafts, pick two colors on a sample Archetype Map, open sample packs. The math and data are in `src/lib/cube-design-tour.ts` with tests. Each one is labeled a sample; none stands in for a designer's advice.
- **"Where is your Cube right now?"** replaced the three audience cards (`FitPicker.astro`): pick one and see where a designer would start. Radio buttons and CSS, so it works without scripts.
- **No Wizards of the Coast art or symbols.** Colors are plain dots with their letters (W, U, B, R, G).
- **Pricing:** the two packages get large cards; the add-on and Playtest Night sit in a row under them. Prices and package copy did not change.
- **Kept:** the request form, the JSON-LD, the page title and description, and every `cds_cta_click` position. New GA4 event `cds_interact` (see `docs/cube-design-studio/SETUP.md`).

## 2026-12-11: Cube Commonwealth second in the Play menu

- **Levi asked for it** to sit higher in the Play dropdown, and picked second from the top, right under Everything in Play.
- **A menu link can be pinned** (`pin: true` in `src/lib/site.ts`). Pinned links lead the menu, above the group headings; `src/lib/nav-menu.ts` works out the order and the headings. Everything in Play is pinned too, so it no longer sits under the Play online heading.
- **The `/play/` page did not change.** A pinned link keeps its group there, so Cube Commonwealth stays in the Play in person section.

## 2026-12-11: A tall menu scrolls inside itself on short windows

- **Why:** the Play and Articles menus are about 860px tall. On a laptop-height window their last links (Indianapolis, Magic & Cube) sat below the bottom edge, and because the header is sticky, scrolling the page never brought them up. Levi approved the fix.
- **What:** on desktop a menu's list is capped at the window's height, less the header and a 1rem gap, and scrolls. A soft band at the top or bottom edge shows while more links lie that way. A menu starts from its top each time it opens.
- **The list scrolls, not the panel,** so the invisible hover bridge above the panel is not clipped. The panel's padding moved onto the list, with matching scroll padding, so focus rings are not clipped.
- **No change where a menu already fits,** or on phones and tablets, where the whole menu sheet already scrolls.

## 2026-12-10: Cube Commonwealth drafts, Stage 1 (engine and database)

Levi asked on 2026-12-09 for a Cube draft tool for Cube Commonwealth. Players join a draft night, rank the Cubes on offer and may mark Cubes to avoid. The tool picks which Cubes run, seats every table, pairs Swiss rounds, and keeps standings and a round timer; a host can fix anything. Stage 1 is the engine, its own database, the server routes under `/api/drafts/` and two owner routes, all with tests, and no page. Spec: `docs/drafts/SPEC.md`, with `ENGINE.md` and `DATA-AND-API.md` beside it. Setup: `docs/drafts/SETUP.md`. Levi's calls were one list of 13 questions in SPEC.md section 5, and he answered them on 2026-12-11 (the next entry).

- **Free, and only for Cube Commonwealth events.** Levi's call: it is never sold, and it serves the community, not revenue. One tool runs the weekly drafts of 8 to 16 players and the all-day events of 24 or more, and a pickup draft starts in about a minute.
- **The engine is pure TypeScript in `src/lib/drafts/`.** No I/O and no clock. Each flight keeps its seed, so the same input always gives the same seating, and a host cannot re-roll seats by staging again. It picks the table count, the Cubes and every seat, and gives each seat a reason a host can read out. It pairs Swiss rounds inside each pod: round 1 across the table by seat, then by record with as few rematches as possible, with byes (a 2-0 win), drops, late arrivals and repair. It ranks players by the Magic Tournament Rules tiebreakers, per pod and for the whole event. A 120-player, 12-Cube staging, run the way the server runs it, measured about 1.5 ms on a Mac. The heaviest request is starting a round in a pod of more than 20 players, where the pairing search runs: about 4.4 to 5.7 ms on a Mac for one pod of 120 in its later rounds, against the free plan's 10 ms. A check in a real Worker comes before launch.
- **The vote picks the Cubes, at every table count.** A single transferable vote count over the ranked ballots decides which Cubes run. Avoid marks only settle an exact tie: under the rule first written, one avoid mark could move a one-table night from the Cube 7 of 8 players ranked first to one that only 1 ranked first. Marks still keep players off Cubes they marked wherever the Cubes that run allow it. The engine can also work out the lineup with the fewest avoided seats and its price in first choices, so a later host page can offer it as a one-action switch. Levi kept this over fewest avoided seats first (owner question 2).
- **Its own D1 database, `ludarium-drafts`, bound as `DRAFTS_DB`.** The rest of the site shares one database (Where We Play chose one deploy and one database on purpose), so a second one has to earn its place. It does: a draft night writes from many phones at once, and a database of its own keeps that traffic and any drafts bug away from the site's tables. Drafts never write the site database; they read it only to look up Cube Library Cubes. A Cube is stored as its Library id plus its name that night, since no key reaches across two databases. A Cube not in the Library can run by name, so a pickup night never waits on a review. Until the setup steps are done, drafts answer `not-set-up` and change nothing, and the owner's list names each missing piece. The list and the owner's delete sit under the Where We Play admin path, so the existing Cloudflare Access policy covers them.
- **Migrations in `migrations-drafts/`, applied with `wrangler d1 migrations apply`.** The site's own files go in by hand with `execute --file`, which leaves no record. The drafts database starts empty, so wrangler can track every file from the first. Never `npm run db:migrate` for drafts: that is the site database.
- **Previews never touch production drafts.** `DRAFTS_DB` is bound for Production only. A one-row marker (`draft_meta`, `environment`) says `production` or `preview`. Only theludarium.com and www are production; every other address, the project's own pages.dev address included, is a preview. Every write, and every read of draft data but the version poll, checks the marker against the address inside its own batch. So if the production database were bound to a preview by mistake, the preview still could not read private parts or write anything. The address alone could not catch that mistake. A preview database of its own is optional (SETUP.md step 12).
- **No accounts, no email.** Players join with the door code (a QR code, or 5 symbols typed) and a handle. A cookie set by the server keeps them joined: Safari clears what scripts store after 7 days without a visit, and a weekly draft lands on day 7. On a new browser a player picks their own name again, and a host sees when two browsers hold one player and settles it. Hosts act through a private host link (only a hash of its token is stored) and can hand out co-host links. Starting a draft takes the shared host key (`DRAFTS_HOST_KEY`, which Levi gives to trusted hosts) plus a human check; `DRAFTS_CREATE` can let anyone start one, or no one, and Levi kept it to key holders (owner question 1). A host can do anything for any player, so nothing depends on one player's phone.
- **Handles in public, ballots private.** Anyone with a draft's link can read its public view, so it shows only the handle each player picked, never a full name: 2 to 24 characters, with look-alike letters from other scripts refused. Rankings, avoid marks and seat reasons go only to that player and the hosts. Vote totals and the staging summary go only to hosts, because in a small room any of them can show who ranked what. Ballots and private seat data are cleared when the draft closes; handles and results stay public for good, which Levi kept (owner question 5).
- **Polling and safe retries, not live connections.** Every open page polls one indexed row and fetches the whole draft only when its version changes; no WebSockets or Durable Objects. Every write carries an id the page makes, so a retry is the same write. Host decisions name the version they saw, so two host phones cannot post one round twice. A weekly 10-player, 3-hour draft comes to about 10,000 requests, a tenth of the free plan's daily 100,000.
- **No new dependencies.** `package.json` is unchanged. The engine imports only its own files. The tests use Node's built-ins, with `node:sqlite` standing in for D1, so CI still needs no install step.
- **Not built, on purpose:** pages and any other UI, a web app manifest, an app in Apple's or Google's stores (the pages are planned as a web app that opens from a link or the QR code), payments, push, Discord posts, photos, team drafts, playoffs, Cube Cobra export, Cube Library stats pages, recap images, public vote totals, a second flight in one draft, any link to the events calendar, a snapshot cache, and the owner's new-host-link route. The schema and the engine leave room for the later stages; DATA-AND-API.md decision 71 lists what several flights in one draft still need.
- **Stage 1 adds no page, so the new-page pause to 2027-01-08 holds.** The pages are a later stage and wait for Levi's word.

## 2026-12-11: Cube drafts, the 13 owner questions answered

Levi answered the 13 questions in `docs/drafts/SPEC.md` section 5, taking Claude's recommendation on each. The build already followed every default, so no code changed; SPEC.md, ENGINE.md, DATA-AND-API.md and SETUP.md now record the answers.

- **Kept as built.** Hosts start drafts with the shared host key plus a human check, and open mode stays off. The vote picks the Cubes, and the host can switch to the lineup with the fewest avoided seats in one action. Up to 11 players draft at one table, and 12 at two tables of 6 when two or more Cubes are on offer. Ballots allow 2 avoid marks. A closed draft has a 7-day fix window, then its handles and results stay public for good, with ballots cleared at close. Players may drop themselves. One night's vote totals never go public. Previews stay open.
- **Spend approved: Workers Paid, $5 a month, for any month with a day over 40 players.** If the check in a real Worker before launch finds a round start in a pod of more than 20 players at 8 ms of CPU or more, near the free plan's 10 ms, a day with such a pod turns it on too. After such a month the account goes back to the free plan. While it is on, it also lifts the daily D1 limits that the abuse cases in DATA-AND-API.md section 9 could spend.
- **Later stages:** seat caps per Cube from each Cube's card count, before the first all-day event runs on the tool (the Cube Library already keeps card counts; drafts do not read them yet); an owner action that links a Cube run by name to its Library id once it is approved, so its nights count; season numbers that point at no player, such as the most-drafted Cubes of a quarter, with the Library stats stage; and a line on drafts in the privacy page, saying that handles and results stay public, before the pages launch.
- **Cloudflare dashboard, Levi's to do:** the zone's one free rate limiting rule goes to drafts before the first big event, if nothing else uses it (`docs/drafts/SETUP.md` step 10); `theludarium.pages.dev` redirects to theludarium.com with Include subdomains off, so branch previews keep working (step 11).

## 2026-12-11: Cube as a Service, a Cube night service line for game stores

- **Levi asked for it** with a full brief and a service plan: a service page, a free course, a profit calculator as the lead magnet, and a five-email sequence, built on a branch and shown locally before anything goes live. The audience is game store owners and event managers, not players. The plan itself stays out of this public repo.
- **Every price and rule lives in `src/lib/cube-as-a-service.ts`.** Prices are drafts (Levi). The six products, the six modules, the four in-person formats, the pilot offer, the Kit's launch price and 90-day credit, the free Kit for in-person buyers, the travel line, and the sentence "Cards are not included in any price", which sits beside every price on the pages. The math is in `src/lib/cube-night-calculator.ts`, with tests.
- **Service page, `/cube-as-a-service/`,** built like the Game Theory Workshops page, with things to try (Levi's rule since 2026-12-10: no text-only sales pages). The hero is a felt table with two pods of eight seats that fill as the visitor changes the numbers; the same sample night feeds the payback line beside every price. A six-step ladder and a format picker are tabs that work by keyboard and show everything without scripts. No card art, logos or mana symbols.
- **Order and wording came from a design panel** (three designs, two judges, both run against the built page). Top to bottom: hero, the Cube Commonwealth proof, the business case, the ladder, the formats, the pilot, the Kit waitlist, questions, then the form as the close, as on the workshop pages. Only the two calls to action are buttons (the calculator and the booking form); the course, the Kit waitlist and Cube Commonwealth are text links.
- **The sample night stays modest.** The hero's sliders stop at two pods of eight (Cube Commonwealth's fullest table) and $15 (the highest fee in the store listings read), and the slip says entry fees are sales, not profit, and that 8 to 12 players is a typical week. The full calculator keeps wider limits. Screen readers hear one sentence when a slider rests, not every step.
- **Three lines are our reading of the plan, flagged for Levi on previews:** the Multi-Day Program's hosting (a Ludarium session host runs nights one to three, then the store's host runs the next while we watch; with the two working visits that is six dates in the store, where the plan also says "3 to 4 visits", so the page says "plus hosted nights"), the free Kit for every in-person buyer (the plan's rule, promised "when it is ready" because the Kit is not written), and the answer that every price is a flat fee and entry fees stay with the store. The plan's "seeded with local Cube players" is said only for the Indianapolis area.
- **Booking reuses the shared inquiry form** (`InquiryForm`, `functions/api/inquiry.ts`) as a third service, `cube-stores`, with store questions and its own thanks page. No new secrets. Reviewing it for game stores turned up small problems the two corporate pages share, so the fixes sit in the shared form: Enter in step one works like Next, a request the server sends back keeps what was typed (in that browser tab only, as the careers form does; the privacy page now says so for both), the sticky header no longer covers the first question, a second press of Send does nothing while the first is on its way, a long answer with line breaks is no longer turned away as too long, a failed send gives the contact email, the fields fit a 360px screen beside the spam check, the type is big enough that iPhones do not zoom in, and with JavaScript off a note gives the contact email, because the spam check cannot run without it.
- **What the cards take is said plainly.** The line beside every price reads "Your store builds the Cube from its own singles and buys any missing cards itself", so no store expects us to supply cards. Each place that shows a payback from the two-pod sample (the ladder, the pilot card, the calculator and the printable sheet) also says each pod of eight drafts 360 cards, because the payback lines do not count cards. For the same reason the Kit's third week says "your first players", where the plan says 16.
- **The Indianapolis lounge gets a question of its own,** because a local store will ask it. The answer comes from the live articles: stores are partners, not competitors, we do not plan to sell cards or games there, the lounge's hosts point people to local stores, and there is no opening date. One live article, `coworking-vs-game-stores`, still planned a small retail shelf, so its line now matches the rest. Flagged for Levi on previews.
- **The DIY Kit is "Coming soon" with a waitlist.** It is built after the pilot stores. The pilot offer (three Indianapolis stores, the Multi-Day Program at half price for a case study, photos and a referral call) is on the page as the plan has it. `CUBE_PILOT.open` in the data file takes the pilot card off the page and out of the booking form when the third store signs.
- **Proof is Cube Commonwealth, stated plainly:** about three years of weekly in-person drafts in Indianapolis, 8 to 12 players at a typical draft and up to 16, about 300 Discord members (Levi's choice of numbers). It is worded so it stays true whether or not the weekly night ever paused, because some live articles still say Cube Commonwealth "is relaunching". The page says what it cannot show yet: a client store's results.
- **Sources are linked and dated.** Wizards Play Network (2019, about Booster Draft, so applying it to Cube is our reading), ICv2 (2025), TopDeck (The Mana Vault's Cube tournament), and store listings read on 2026-12-11, where paid Cube nights ran $5 to $15. Two links in the plan were dead and a third no longer shows a price, so all three were replaced with listings that were opened and read. The plan's note from ICv2 that stores use stand-in cards to avoid theft is left off the page on purpose: beside the careful answer about proxies it would read as advice to use them. Free Cube nights are common, so the page says the entry fee is the store's call. Nothing repeats "four times faster" or "sell out". A fact-check on 2026-12-11 reopened every source and tightened the answers to what each page says.
- **Proxies and Wizards Play Network metrics get careful answers.** WPN's retailer policies say every card in a Wizards EventLink event must be genuine, that playtest cards must not look real, and that a WPN store may not print, sell or trade counterfeits. Wizards said in 2016 that it has no desire to police playtest cards made for personal, non-commercial use, even in a store. No page says whether a paid store night outside EventLink counts as personal use, so the page says to ask WPN support in writing and never says stand-in cards are allowed. Cube is not named in the metrics pages, so the page promises nothing there.
- **The notice is the independent-service wording** (`cubeNotice()`), not the Wizards Fan Content notice the free Academy courses carry: that policy covers free fan content only, and this is a paid service. Names appear in plain text only.
- **Calculator, `/cube-as-a-service/calculator/`.** Works with no email. Inputs: nights a week, pods a night, players a pod, entry fee, prize payout, optional add-on spend. Outputs: entry fees a month, what is kept after prizes, and how long each paid step takes to pay back (in months past eight weeks, as the plan shows it). Starts at one night, two pods of eight, $10 and a 0% payout (Levi's choice): $160 a night, about $690 a month. Add-on spend shows as sales, not profit. Everything is labeled a sample or an estimate. `/calculator/sheet/` is the one-page printable copy. What is kept after prizes is rounded to the dollar once a night, so every later line, and every line of the sheet, can be checked by hand with the rule printed beside it. Links from the emails keep their tracking tags: the calculator changes only its six numbers in the address, and the sheet fills its "Your store" column only when the address carries numbers.
- **Free course, `/cube-as-a-service/course/`:** Cube Night for Game Stores, six lessons, one per module, in the new `storeCourse` collection (`src/content/store-course/`). Laid out like the Read the Table lessons but outside the Academy catalog, because it is step one of a service, not an Academy course. Lessons teach the why and the what; the how is the Kit and the in-person formats. Each ends with the same two calls to action and has a video slot that shows only on previews until a video ID is set. `tests/cube-store-course.test.ts` holds the lessons to the writing rules.
- **Signups go to their own Kit segment, Cube for Stores, never to Ludarium Letters** (an offer signup is not newsletter consent). Two forms: the calculator (starts the five emails) and the Kit waitlist (one email, at launch). The forms are not in Kit yet: `KIT_CUBE_STORES_FORMS` in `src/lib/config.ts` is blank, so the live site would show an email link and previews show the form with a reminder. Emails and Kit steps: `docs/newsletter/cube-for-stores-emails.md`. The emails carry no prices.
- **Not done, on purpose:** no Kit forms, tags or sequence exist yet; no photo (the illustrated felt table only).
- **These pages are Levi's request,** so they are outside the new-page pause to 2027-01-08.
- **Published 2026-12-13 at Levi's request,** after Levi reviewed the pages locally. The Kit forms did not exist yet, so the two signups show an email link until `KIT_CUBE_STORES_FORMS` is filled in. The three answers flagged above, the lounge answer and the payment terms went live as written; the preview notes beside them stay on previews only.
- **Kit forms and analytics connected 2026-12-13** (Levi: "Yes, set them up"): two Kit forms, the five-email sequence, two rules, tags and the Cube for Stores segment, plus the three GA4 key events. IDs in `docs/newsletter/cube-for-stores-emails.md`.

## 2026-12-12: The same format names on every workshop line

Levi asked for this in the Cube as a Service brief, to be done after reviewing those pages. On Corporate Events, the Table Session is now the Strategy Session and the Half-Day Workshop is now the Half-Day Strategy Lab. The Full-Day Program keeps its name, and Game Theory Workshops already used all three names. Only names changed (`src/lib/workshops.ts`): lengths, group sizes, what each format covers and prices are the same. One article that warned against "the strategy session" at an offsite now says "strategy meeting", so it does not read as a warning against the format. The 2026-11-28 entry keeps the old names as a record of that day.

## 2026-12-14: Cube Night in a Box, the founding edition

- **Built now as a founding edition,** not after the pilot stores (Levi). Every buyer gets free updates as the pilot stores teach us more. The page says so and stays "Coming soon" with the waitlist until the Kit is on sale.
- **One price, $149.** Levi dropped the $99 launch price, so `launchPrice` is gone from the Kit.
- **Levi records the voice-overs and the on-camera video;** Claude writes the scripts and slides.
- **Starter Cubes:** Claude researches popular public Cubes on CubeCobra; Levi adds the Cubes to showcase later.
- **Files and checkout are Claude's call:** a PDF guide, editable Word and Excel files, printable PDFs and a Google Sheets tracker, sold as a zip on Lemon Squeezy. The Lemon Squeezy product waits for Levi's OK.

## 2026-12-15: Cube drafts pages, milestone 2 (hosts can fix anything)

Built on the branch `cube/drafts-pages`, still unlinked and `noindex`. The full list is in `docs/drafts/PAGES.md` section 13.3.

- **Two pods trade Cubes in one write.** `set-pod-cube` takes an optional `swapWith: podId`, so the usual mistake (two pods pick up each other's Cube) is fixed with one tap, needs no spare Cube and cannot stop half way. The other choice, letting `add-cube` through after seats are out, was dropped: it would have made a Cube nobody ranked. The write turns on SQLite's deferred foreign key check for its batch. The tests prove that on the stand-in database and the browser pass on the local one, not on the real D1, so `docs/drafts/SETUP.md` step 14 asks for one swap on a practice draft before the first real night.
- **"Ahead of you in line" has no count.** The seat sentence used to give a count that could go out of date ("16 of 15 in line") after a removal or a late seat. It now says other players were ahead, and where a place is named it uses `ordinal` ("4th").
- **Server sentences say pod, ranking and seat plan,** not table, ballot and stage, so the pages show the engine's words as they are.
- **A refused write is never sent again by the page.** With two hosts, the second one sees the latest draft and taps again. Pod fixes keep M1's one checked resend.
- **The host key never leaves its input.** A take-over reads it at the tap. It is in no state, storage, log or address, and a refusal does not wipe what was typed.
- **Timer taps on a finished pod are refused** by the server too.
- **A co-host link and a delete are never held for "Send now".** When their tries run out they are dropped (`dropLate` in the policy table). A link sent late would be live with a token nobody has, and a delete should only go on a fresh confirm.
- **Hosts do not see a placed or featured seat of a player who left.** The host view leaves it out, and `set-flight` drops such a stored lock when a page sends it back, so one player leaving cannot block placing another.

## 2026-12-15: Commonwealth Match Log on the Books shelf

- **The Match Log gets its own book page,** `/books/commonwealth-match-log/`, like the other two books, and leads the shelf as the newest.
- **Its Amazon links are affiliate links** with the site's tag `cubecommonw0a-20` (Levi asked for an affiliate link). The other two books keep plain links until Levi says otherwise. A book marks this with `affiliate: true` in `src/lib/books.ts`, which makes its buttons `rel="sponsored noopener"`, tracks them as `affiliate_click`, and puts the affiliate note beside each one. The disclosure page now says some of our own books use affiliate links.
- **Images come from the KDP print files:** the front panel of the wrap cover and four interior pages, trimmed of bleed.

## 2026-12-15: The lounge comes off the site

- **Levi: "Pertaining to the Ludarium game lounge, take this off the website. I don't want to reference it yet."** Nothing is deleted, so it can come back.
- **Pages:** `src/pages/lounges/` moved to `src/pages/_lounges/`, which Astro does not build. `/lounges` and `/lounges/*` redirect to `/newsletter/` with temporary (302) redirects, so browsers and search engines do not cache them as permanent. `/support` now goes to the newsletter too.
- **Articles:** nine lounge-centered posts are now drafts (files kept): why-we-are-building-a-game-lounge, game-lounge-membership, coworking-vs-game-stores, why-game-lounges-dont-sell-games, game-lounge-expansion-plan, game-lounge-membership-model, choosing-a-space-for-a-game-lounge, building-a-game-lounge-library, ludarium-library-50-games. Their URLs redirect (302) to `/articles/`.
- **Everywhere else:** the home page lounge band, the About roadmap, menu and footer links, the article and course waitlist boxes, the Atlas space stops, press facts, and about 280 passing mentions in articles and lessons are gone. The common "join the Indianapolis list" line now points to the Indianapolis game nights guide. Generic mentions of game lounges as a kind of place stay.
- **Kept but unused:** `src/lib/lounges.ts`, `WaitlistForm.astro`, `LoungeFloorPlan.astro`, and `KIT_WAITLIST_FORMS`. Kit is unchanged: the waitlist form, its tag, and its subscribers are still there.


## 2026-12-21: Cube drafts pages, milestone 3 (the room, the record, install)

Built on the branch `cube/drafts-pages`, still unlinked and `noindex`. The full list is in `docs/drafts/PAGES.md`.

- **The big screen takes a typed door code or a screen link, never a host link.** A venue TV then holds no host powers. It shows public data and the door only.
- **Printed sheets are built in the browser from what is on screen,** so printing works with no signal.
- **Icons are drawn at build time from one SVG,** with the image tool the site already uses. No new dependency.
- **Install stays off** (`DRAFTS_APP.installable` is false) until Levi picks the name and icon, because an iPhone keeps both from the moment of install.
- **No service worker yet.** It waits on checks with real phones.
- **Open: the script size limits.** The pages are larger than the limits the spec set, so the build check fails until the limits are raised or more code is split.
- **The script size limits are raised** (Levi, 2026-12-21) to about 10% above what the finished pages measure: player 67 KB, host 130, start a draft 41, gallery 158, big screen 51. The first limits were guesses made before the pages existed. The check still fails a page that grows past its limit.
- **The app is named The Ludarium Lineup, short name Lineup** (Levi, 2026-12-21). The short name is the Home Screen label. URLs and code names stay as they are.
- **The app icon is "On the felt"** (Levi, 2026-12-21): The Ludarium mark in Parchment on Felt Green, with one chair lit in Lamplight. It is `felt-seat` in `icon.ts`; the three earlier drawings stay as choices.
- **Install is switched on** (Levi, 2026-12-21), now that the name and icon are chosen. Every Lineup page links the manifest and the Home Screen icon, and players see the "Add to Home Screen" help. The pages stay unlinked and `noindex`; install has not been tried on a real phone yet.
- **The app lives at /cube-commonwealth/lineup/** (Levi, 2026-12-22). The pages moved from `/cube-commonwealth/drafts/` before they were ever live. The API routes (`/api/drafts`), the owner page (`/cube-commonwealth/where-we-play/admin/drafts/`) and every code name keep "drafts". The old prefix forwards to the new one in `public/_redirects`. The short door-sign address is still an open question.
- **The Lineup is linked and indexed** (Levi, 2026-12-22: "You can link and index everything for this project"). This replaces the wait to 2027-01-08 for this project. The home view (`/cube-commonwealth/lineup/`) is in the sitemap and the site search, with a card on the Cube Commonwealth page beside the Cube Library and Events, one line on the events calendar, a card on `/play/`, and a link back to the hub in every Lineup page's foot. It is not in the header menu, which holds no other Cube Commonwealth tool. The host console, the start page, the review gallery, the big screen and the owner's drafts page stay `noindex` and out of the sitemap, and the build check enforces it. All of it hangs on `DRAFTS_APP.listed`. The short door-sign address is still an open question, and the privacy page line still waits on the owner's approval.
- **The privacy page names the Lineup** (Levi approved the wording, 2026-12-22). `/privacy/` has a block "When you use The Ludarium Lineup" with his seven paragraphs, word for word, plus one line naming the Lineup cookie and "Lineup drafts" in what Cloudflare stores. The approved sentences are not reworded without him; `docs/drafts/PAGES.md` section 10.4 keeps a copy.
- **The Lineup privacy wording was revised to match the code** (Levi approved, 2026-12-22). A claim by claim check found the first wording said more or less than the code in ten places, such as rankings being cleared soon after a clock close and not at it, and the Cube totals staying with no names. The fix was in the words, not the code. A timed clean-up and dropping the totals are possible later.
- **The Lineup has a User Guide** (Levi asked, 2026-12-22). `/cube-commonwealth/lineup/guide/` is one page for players and hosts: draft night in five steps, the full player and host guides, the room, Add to Home Screen, the trouble messages and privacy in brief. It is indexed, in the sitemap and in the site search, like the home view. Its pictures are real screens, drawn at build time by the app's own renders from the recorded practice night, so they follow the app; they are inert and carry captions. The page ships no script, and the build check holds it to that. Every button and message it names is checked against the code by `tests/drafts/client/guide.test.ts`, so a changed label fails the test until the guide is updated. It is linked from the foot of every Lineup page, the Lineup home ("How it works") and the hub card. As Fan Content it has no price, email form or affiliate link. Detail: `docs/drafts/PAGES.md` section 2.5.
- **Anyone can start a Lineup draft** (Levi, 2026-12-22: "open it up"). Asked whether a host key is needed when someone wants to run a draft on their own and cannot get one, and told the risks, Levi chose open mode. With `DRAFTS_CREATE=open` the start page asks for no key: anyone can start a draft of up to 40 players, after the Cloudflare human check, at most 3 new drafts an hour from one address. The host key is optional there and still matters: a host who types it gets up to 120 players for that draft, so the big Cube Commonwealth nights are not capped, and a take-over of a draft still needs it. A wrong key is refused and counted, never treated as no key, so the key cannot be guessed for free. The start page learns the mode from `GET /api/drafts`, which says only the mode and the 40 player cap; with no answer it asks for the key, as before. `DRAFTS_CREATE=closed` is the off switch and `key` goes back to hosts only; either takes a new deployment to take effect. Detail: `docs/drafts/DATA-AND-API.md` section 3 and `docs/drafts/SETUP.md` step 5.
- **The short address is theludarium.com/lineup** (Levi, 2026-12-22). `public/_redirects` forwards `/lineup` to `/cube-commonwealth/lineup/` (302, so it can move later), `DRAFTS_APP.shortPath` holds it, and the door sign and the user guide print it.
- **One more sentence in the privacy page's Lineup block** (Levi, 2026-12-22: "Add the sentence"). Now that anyone can start a draft, the first paragraph ends: "Anyone can start a draft, so the host of a draft you join may be someone we do not know. Join drafts run by people you trust." The page and `docs/drafts/PAGES.md` section 10.4 changed together.

## 2026-12-23: Teach the Table on the Books shelf

- **Levi's new book gets its own page,** `/books/teach-the-table/`, on the design of the other book pages, and leads the shelf as the newest. The facts come from the print PDF (290 pages, 6 x 9 in.) and Amazon's publishing emails (Kindle live 2026-12-22, paperback 2026-12-23).
- **Every Amazon button uses Levi's affiliate short link** (`TEACH_THE_TABLE_BOOK_URL`), marked sponsored, tracked as `affiliate_click`, with the affiliate note beside it. One link serves both editions, so the page has one buy button that names both.
- **A band shows the method working:** the book's five lines for teaching Sushi Go, in its own words (stage directions left out).
- **The Guild page points to it as the textbook,** below the toolkit, and says the training stays free and does not need the book. The five-minute teach article, About and Press link to it too. These all link to the book page, never straight to Amazon.

## 2026-12-25: Junk Art Revolution course

- **Levi asked for it.** "Still Standing" at `/academy/junk-art-revolution/`: 13 lessons on four levels (Scavenger, Stacker, Sculptor, Showstopper), a one-page teach sheet, and eight original drawings. Catalog order 357, next to Crokinole, the other game of touch. The game has no organized play, so the top level is labeled Expert and covers choosing pieces for rivals, player counts, and the two editions.
- **Rules come from the publisher's English rulebook** (Ludonova, 2025), read in full, plus the 2016 Pretzel Games rulebook for what changed. No publisher art or card pictures. Where the rulebook is silent, the lesson says so and labels its suggestion as ours. What we could only read from pictures, such as which pieces fit which grooves and the numbers on the cards, carries VERIFY markers in lessons 4, 7, and 8 until someone checks a real copy.
- **Some names are ours, and the lessons say so:** three families of cities (tallest, survivor, race) and 14 of the 15 shapes, because the rulebook names only the pot.
- **No lessons by email yet.** A course file can now say `emailLessons: false` while the course has no Kit form. Its pages then offer the Tabletop letter and promise no emailed lessons. Only this course uses it; every other page is unchanged. Delete the line when the form goes into `KIT_COURSE_FORMS`.
- **Not on On the Table,** so the course has no `games` tag.
