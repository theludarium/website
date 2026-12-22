# Cube Commonwealth drafts: the pages (Stage 2)

Stage 1 shipped the engine, the database and the routes, and no page. The owner said on 2026-12-11: "Start building Stage 2", meaning the pages. This file is the build spec for them: an installable web app at `theludarium.com/cube-commonwealth/lineup/` where a player scans a QR code, picks a name, ranks the Cubes, finds a seat, sends match results and reads the round clock, and where a host runs the whole night from a phone or a laptop. It names every file the pages add, who owns each file in the first milestone, and the interfaces between them, so several builders can work side by side. The contract is still the code: where this file disagrees with `src/lib/drafts/shared.ts`, `types.ts`, the routes or `DATA-AND-API.md`, the code wins and this file gets fixed.

## 1. The shape of Stage 2

### 1.1 The design in short

The design starts from one person at a table with a phone. Five moments must be fast and plain: getting in, ranking the Cubes, finding the seat, sending a result, and reading the clock. Everything else is built so it cannot slow those five.

1. **One page for home, join and play**, at the shortest address. The QR link, a typed door code, the installed app and a reload all land there.
2. **The join form shows before the first answer comes back.** A regular with a saved name joins in one tap.
3. **Ranking is tap to rank, with Up, Down and Remove buttons.** No dragging. It saves itself and says so.
4. **One "Now" card answers "what do I do now?"** for players, and one for hosts.
5. **A result takes two taps**: pick the score, then confirm a card that names both players.
6. **The clock counts down to the server's end time**, corrected by server time, and says when it last checked.
7. **One role per page.** The player page carries no staging code, no QR code and no host code, and never sends the host header. The host console is its own page and bundle.
8. **Sync decisions live in one pure function**, tested in Node. Views are pure functions that return escaped HTML. Recorded snapshots from the real routes feed the tests and a gallery page.
9. **A strict Content Security Policy** in `public/_headers`, written so a new drafts page is covered by default.
10. **No service worker in Stage 2.** Install needs none, and a stale cached page on game night is a new way to fail.
11. **Our own small QR encoder**, proven bit for bit against a reference encoder, with the typed code always beside the QR.
12. **Nothing is linked or indexed until the owner says so.** The owner said so on 2026-12-22: the home view is linked and indexed, and that word replaced the pause on new pages (to 2027-01-08) for this project. The host console, the start page, the gallery, the big screen and the owner's page stay out of search for good.

Targets the build is checked against:

| Moment | Target |
| --- | --- |
| Scan to joined | 15 seconds on venue wifi, 30 at worst |
| Blocking bytes on the player page | at most 50 KB compressed (HTML, CSS and script together) |
| Rank 3 Cubes | 3 taps, saved with no other tap |
| Send a result | 2 taps |
| Clock | within 1 second of the server after a check; a host's pause reaches phones within one poll |

### 1.2 Rules the pages never break

- **R1 One snapshot.** A page holds one snapshot. It adopts an answer when its `version` is higher, or equal and its request was sent later than the adopted one's. It never mixes parts of two answers.
- **R2 The poll only says "fetch".** The page fetches the snapshot when the poll's `version` is higher or its `status` differs. The poll decides nothing else.
- **R3 One id, one body.** A write keeps the same action id and the same bytes on every resend. Any change is a new write with a new id.
- **R4 Only a drafts answer settles.** An answer without `X-Drafts: 1` never settles a write and never means gone.
- **R5 `seen` is what the host saw.** It is the version on screen at the tap, sealed at the tap, and never a poll's version.
- **R6 Secrets.** Section 7.1 lists where each one lives. Door code and door key travel only in JSON bodies and URL fragments, never in a path or query.
- **R7 Fragment first.** The fragment is read once, before any await, checked, stored and stripped.
- **R8 Escaped by default.** Every string reaches the page through the `html` template, which escapes it.
- **R9 Script hygiene.** No inline script, no outside script but Turnstile on the create page, no `style=` or `on...=` attribute in any view.
- **R10 Light pages.** The player and screen bundles never reach `stage.ts`, `night.ts`, `fix.ts`, `count.ts`, `seat.ts` or `host-text.ts` by static import. (The home demo is the one lazy chunk, and it may.) So the words for staging and seat-edit refusals live in `host-text.ts`, never in `text.ts` (section 15). A test walks the import graph.
- **R11 Public rooms.** The big screen and printed sheets show the public part plus the door, nothing else.
- **R12 Previews only.** Engine results worked out in the browser are shown, never sent. Every write carries only the person's choice.
- **R13 Time comes from the server.** Countdowns use `endsAt` and a clock offset. Views never read the device clock.

### 1.3 Words used on every page

A **pod** is the group at one Cube. A **match** is one pair inside a pod, and match numbers order the pairs. The two words are never swapped, so "Pod 2, match 3" cannot send anyone to the wrong place. A player's ranking of the Cubes is "your ranking" on player screens and "ballot" only in code. Since M2 the server's words follow this too: the engine's seat and vote sentences in `words.ts` and the shared messages say pod, ranking and seat plan, and the pages show the engine sentences as they are. `text.ts` and `host-text.ts` still hold our own page sentences for the codes a host reads differently from a player (`fired`, `not-entered`, `not-staged`, `stale-proposal`, `in-use`, `blocked`, `restage`, `finished`, and the host page's own table `HOST_PAGE_MESSAGES`). All page labels and help text are our own words. Examples in this file use invented players (Juniper, Okafor, Marisol, Rook, Sorrel, Kestrel, Fen) and invented Cubes (Lantern, Thicket, Hollow Crown, Saltmarsh).

## 2. Pages, addresses and the fragment

### 2.1 Static pages

The pages moved from `/cube-commonwealth/drafts/` to `/cube-commonwealth/lineup/` on 2026-12-22, at the owner's word, before they were ever live. Server routes (`/api/drafts`), the owner page and every code name keep "drafts". The old prefix forwards to the new one in `public/_redirects`.

| Path | Source file | For | Search | Milestone |
| --- | --- | --- | --- | --- |
| `/cube-commonwealth/lineup/` | `src/pages/cube-commonwealth/lineup/index.astro` | home, join, player, anyone watching | indexed and in the sitemap since 2026-12-22 | M1 |
| `/cube-commonwealth/lineup/guide/` | `src/pages/cube-commonwealth/lineup/guide/index.astro` | the user guide for players and hosts: words and pictures of the real screens, no script of its own (section 2.5) | indexed and in the sitemap since 2026-12-22 | after M3 |
| `/cube-commonwealth/lineup/host/` | `src/pages/cube-commonwealth/lineup/host/index.astro` | host console; print in M3 | noindex | M1 |
| `/cube-commonwealth/lineup/new/` | `src/pages/cube-commonwealth/lineup/new/index.astro` | start a draft; the only page with Turnstile | noindex | M1 |
| `/cube-commonwealth/lineup/gallery/` | `src/pages/cube-commonwealth/lineup/gallery/index.astro` | every screen drawn from recorded snapshots, for review; unlinked | noindex | M1 |
| `/cube-commonwealth/lineup/screen/` | `src/pages/cube-commonwealth/lineup/screen/index.astro` | big screen | noindex | M3 |
| `/cube-commonwealth/lineup/manifest.webmanifest` | `src/pages/cube-commonwealth/lineup/manifest.webmanifest.ts` | install | not a page | M3 |
| `/cube-commonwealth/lineup/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` | one endpoint file each, drawn with `@resvg/resvg-js` | install | not pages | M3 |
| `/cube-commonwealth/lineup/boot.js` | `public/cube-commonwealth/lineup/boot.js` | theme and first paint, a same-origin file | not a page | M1 |
| `/cube-commonwealth/where-we-play/admin/drafts/` | `src/pages/cube-commonwealth/where-we-play/admin/drafts.astro` | the owner, behind the existing Access policy | noindex | M3 |
| `/drafts` | one line in `public/_redirects`, 301 to `/cube-commonwealth/lineup/` | the short typed address on the door sign | not a page | M3, if the owner says yes (question 4) |

Static output cannot build a page per draft, so the slug lives in the fragment and one file serves every draft. Every drafts page went in `NOT_IN_SITEMAP` in `astro.config.mjs` and carried `noindex` while `DRAFTS_APP.listed` was false. `listed` is on since 2026-12-22 (the owner's word), and it indexes two pages: the home view left `NOT_IN_SITEMAP`, lost `noindex` and joined the site search under the Play section (`data-pagefind-body` on the layout's main area, only when the page is indexed), and the user guide (section 2.5) was added the same day on the same terms. The other four pages keep `noindex`, stay in `NOT_IN_SITEMAP` and carry no search mark: they are tools for hosts, a review gallery and a screen for the room, and none has words a searcher needs. The home view's static HTML holds no draft data. The guide's pictures hold only the invented practice night, and the site search skips them. A draft's title and names are drawn by script from the slug in the fragment, which search engines do not send, so no draft and no player name can be indexed.

### 2.2 The fragment

`#d=<slug>&k=<key>&h=<token>&c=<code>&v=<view>&p=<pod>`, in any order. Unknown keys are ignored and a value that fails its check is dropped. `d`, `k` and `h` are the contract's `FRAGMENT_KEYS`. `c`, `v` and `p` are page-only keys kept in `route.ts`; `shared.ts` does not change for them.

| Key | Meaning | Secret | Checked with |
| --- | --- | --- | --- |
| `d` | slug | no | `isSlug`: 10 symbols of `DOOR_ALPHABET` (new export, section 13.1) |
| `k` | door key from the QR | door | `isDoorKey` |
| `h` | host token | yes | `isToken` |
| `c` | door code, used only by the big screen link | door | `cleanDoorCode` |
| `v` | view inside the page | no | the page's own list |
| `p` | pod to show | no | `isId` |

Rules:

- The page module reads `location.hash` once, before any await and before any other code runs.
- `k`, `c` and `h` leave the address bar at once through `history.replaceState`. The bar then shows `theludarium.com/cube-commonwealth/lineup/#d=K7M2QX9BTW`, or `.../lineup/host/#d=K7M2QX9BTW` for a host.
- `v` and `p` are added with `history.pushState` when the person changes tabs, so the phone's Back button steps through tabs. Example: `#d=K7M2QX9BTW&v=standings`.
- `hashchange` and `popstate` run the same reader again, so a link pasted into an open tab, or a second QR scan that reuses the tab, works. A new `d` stops the old session and starts a new one.
- Links are built from `location.origin`, so a preview's QR opens the preview. Every page link keeps its trailing slash.
- Drafts pages use no query string at all.

Link shapes, built by pure functions in `route.ts`:

| Link | Shape | Bytes on production |
| --- | --- | --- |
| Join | `.../cube-commonwealth/lineup/#d=<slug>&k=<key>` | 87 |
| Host | `.../cube-commonwealth/lineup/host/#d=<slug>&h=<token>` | 113 |
| Screen (M3) | `.../cube-commonwealth/lineup/screen/#d=<slug>&k=<key>&c=<code>` | 102 |

### 2.3 How the fragment routes a viewer

Player page:

| Fragment | What happens |
| --- | --- |
| none | Home view. |
| `d` and `k` | Keep `k`, clean the address, show the join form at once, GET the snapshot in parallel. If `me` comes back, go straight to the player view: a phone holds one player per draft (section 3.17). |
| `d` only | GET the snapshot. With `me`: player view. Without: the public view, plus "Type the door code to join" while the draft is live. |
| `d` and `h` | A host link opened on the wrong page. Store the token, clean the address, then `location.replace` to the host page with `#d=<slug>`. |

Host page:

| Fragment | What happens |
| --- | --- |
| `d` and `h` | Store the token under the slug, clean the address, GET the snapshot with `X-Drafts-Host`. |
| `d` only | Use the stored token. With none: the dead-link screen (section 4.10), which from M2 holds the take-over form. |
| none | "Your host links on this device" (from storage), "Host a draft", a paste box and, from M2, **Take over a draft** (section 4.7). |
| `k` | Dropped. A join link pasted here goes to the player page with `d` and `k` kept. |

### 2.4 Getting back later

- **My drafts.** `localStorage` key `ludarium.drafts.mine` holds up to 20 entries of `{ slug, title, handle, host, status, seenAt }`, updated on every adopted snapshot. Slugs and titles are public. The home view lists them newest first with "Open" and, when a host token is stored, "Host". On home load the page polls `/version` for the 5 newest live entries to refresh their status. A 404 `gone` removes the entry and its host token. Closed and frozen entries are pruned 60 days after `seenAt`.
- **Continue.** When exactly one live entry was seen in the last 12 hours, the home view puts a "Continue" card for it on top. It is a card, never an automatic jump, so the door code box is always in reach for a different draft.
- **Reload.** `#d=<slug>` plus the device cookie puts a player straight back in.
- **Cookie only.** A player who lost the address types the door code again. The lookup finds the draft, the snapshot carries `me`, and they are in with no name step.
- **The installed app.** Its start page is the home view. On iPhone the app has its own storage, so its list starts empty; cookies are copied at install, so a typed code brings the player straight back. In standalone mode the home view shows "Paste a link" open, which takes a join link or a host link from this origin.
- **Hosts.** Section 4.1 makes saving the host link a real step, because Safari can clear script storage after 7 days without a visit.

### 2.5 The user guide

`/cube-commonwealth/lineup/guide/` is one reading page for people standing in a game store with a phone in hand (the owner asked for it on 2026-12-22). It is the second Lineup page that search engines and the site search read. It sits on `DraftsLayout` as page kind `guide`, so it has the bar, the foot and the strict policy of section 7.2, and it opens inside the installed app.

- **Outline.** A hero with the app icon and three ways on ("Open the Lineup", "I am playing", "I am hosting"); the contents; "Draft night in five steps"; the player guide (join, rank, seat, pairings, results, standings, a second phone, after the night); the host guide in the order of a real night, with a host checklist card; the room (big screen and printed sheets); Add to Home Screen; the trouble messages; privacy in brief, which says only what `/privacy/` says; and a closing line with links back to the app, the hub, the Cube Library and the events calendar.
- **No script.** The page ships no script of its own: the contents are plain links to section ids. The build check gives it a budget of 2 KB, which holds `boot.js` and nothing else, so a script added later fails the build until someone decides it is worth it.
- **Real pictures.** `src/lib/drafts/client/guide.ts` draws twelve screens at build time with the same pure renders the pages use (`renderPlayer`, `renderHost`, `renderScreen`, `printSheets`, `installSheet`), from the recorded night in `fixtures.ts`. It sets nested parts into their holders, wraps each paint in a phone frame, and gives every id a prefix per picture. The door shown is the invented one the gallery uses; no host link is ever in a model. No entry script imports the file, so the recorded night reaches no page bundle.
- **Inert.** Each picture sits in a box marked `inert`, `aria-hidden="true"` and `data-pagefind-ignore`, inside a `figure` whose caption says what it shows. So no control in a picture can be tapped or focused, screen readers hear the caption, and the invented names stay out of the site search.
- **Phones on a laptop.** The app's style sheets lay a screen out by the width of the window. A picture is a phone whatever the window, so `src/styles/drafts/guide.css` sets the laptop rules back by name under `.dr-gd-phone`. A new laptop rule in a sheet the guide loads may need a line there. The big screen picture carries the dark role colors in both themes, since the real screen is always dark. The values are not copied: `src/styles/tokens.css` names `.dr-gd-tv` beside the dark theme.
- **Print.** `guide.css` ends with the page's own print rules for US Letter: no bar and no contents, three steps to a row, every box a plain block so nothing overlaps at a page end (a picture prints under its words), paper colors whatever the reader's theme, the bars and tabs of the phone pictures kept, the Fan Content note kept. Previewed as a PDF from Chrome on 2026-12-22. They are held to `[data-drafts-page='guide']`, because `print.css` (loaded for the door sign picture) hides the foot and breaks a page after every sheet.
- **Section ids.** The page declares its anchors once, in `A`, and sets every id and every in-page link from it. Ids are expressions for that reason, so `SHELL_IDS` (section 11.1) stays the two ids the shells hold.

**Keeping it true.** The guide names buttons, tabs and messages in the app's own words. Each one is marked in the page: `<b class="dr-gd-ui">` for a label and `<q class="dr-gd-say">` for a sentence. `tests/drafts/client/guide.test.ts` looks every marked string up in the source of the renders, the label tables, the engine's sentences and the page scripts, and in the words of the pictures. When a label changes:

1. The pictures change by themselves at the next build.
2. The test names each marked string that is no longer in the app. Change those words in the guide.
3. A label that is put together at run time, such as a pod number inside a button, is in no source file. Name it in plain words, without the mark.
4. Read the sentences around the change. The test checks the quoted words, not the claims beside them.

**Who may start a draft, in the guide.** The page is static, so it cannot know the site's creation mode. Its lines about the host key are written to be true in open mode and in key mode alike: "Anyone can start a draft of up to 40 players. Cube Commonwealth hosts with the host key can run bigger nights, up to 120 players. That holds while the form says the key is optional. When it does not say so, only hosts with the key can start a draft." It quotes the closed card's heading, says that a take-over still needs the key, and tells a host with no key that a host link is the only way back in. It never says how to get the key beyond "The owner of the Cube Commonwealth gives it to hosts." `guide.test.ts` holds each of those lines, the two caps against `DRAFT_LIMITS.players`, and that no line says a key is always needed.

The same test holds what the page must never carry: a price, a paid feature, an email form, an affiliate link, another app's name, anything about a lounge, the value or shape of the host key, and a dash character.

## 3. The player page

One static `<h1>` (the app name, "The Ludarium Lineup") stays in the built HTML for `check-seo`. Inside a draft the draft title is the main `<h2>`.

Frame inside a draft: a top bar (back to home, the draft title, a "You: Juniper" chip and, when this device holds a host link for the draft, a "Host" chip that opens the host page in one tap), an optional banner, the main area, a status line, and a bottom tab bar with **Now, Pod, Standings, Cubes**. The tab bar is hidden on the join screen. A Practice chip shows on every screen of a practice draft.

Every POST below goes to `POST /api/drafts/<slug>` and also carries `actionId`.

### 3.1 The phase a player is in

`playerPhase({ slug, snapshot, trouble, door, watching })` in `select.ts` returns exactly one phase. The rows are tested in this order and the first that fits wins: `trouble`, `home`, `opening`, `record`, `join`, `watch`, `door`, then the phases of a player who is in. Render tests cover every one.

| Phase | When |
| --- | --- |
| `home` | no slug |
| `opening` | slug known, no snapshot yet, no door held |
| `trouble` | gone, not-set-up, preview, unavailable |
| `join` | `me` null and a door is held (a key or a typed code), before or after the snapshot lands, while the draft is not known to be closed |
| `door` | live, `me` null, no door held, or the door is shut |
| `watch` | `me` null and the person chose to look only (`watching` in the UI state) |
| `rank` | entered in a flight that is open or staged |
| `wait-seat` | `me` is set, a flight is running, and the player has no seat in it (a late join, a player a host added after seats went out, or from M2 one taken off the plan) |
| `seat` | seated, the pod has paired no round |
| `round` | the pod's latest round is not complete |
| `between` | the latest round is complete and the pod is not finished |
| `done` | the pod is finished |
| `record` | the draft is closed or frozen |

Two overlays sit on top of any phase: `contested` (this phone waits for a host) and the connection state.

### 3.2 Home (no draft)

In order:

1. The hero: the headline, one line under it, and the felt table picture. The picture is the first frame of the demo, drawn at build time, so the page has a real visual with no script.
2. **Join a draft.** One box for the 5-symbol door code and a "Go" button.
3. The Continue card and **My drafts**, when the list is not empty.
4. **Try it.** The demo: rank three invented Cubes (Lantern, Thicket, Hollow Crown) and watch where "You" sit among 11 invented players, with the real reason sentence. It runs the Stage 1 engine in the browser and makes no request. Its code is the one lazy chunk on this page (section 8.2).
5. Three short lines: no account, a name is all it takes; your ranking stays between you and the hosts; works in any browser.
6. **Hosting?** A quiet link to `/cube-commonwealth/lineup/new/`.
7. "Paste a link" (open by default in standalone mode). It refuses links from another origin with a plain line.
8. The Fan Content note, privacy and terms.

| Control | Sends |
| --- | --- |
| Go | `POST /api/drafts/door` with `{ code }`, after `cleanDoorCode`. A code that does not clean is never sent; the hint says codes use the digits 2 to 9 and consonants, never 0, 1, O, I, L or another vowel, and "Type the code in this box, not in the address." |
| Open (a listed draft) | no request; sets `#d=<slug>` |
| Remove from this list | local only |
| Paste a link, then Open | local only; reads the fragment as section 2.2 does |

Door lookup answers:

| Answer | Page |
| --- | --- |
| 200 `{ slug, title }` | Keep the typed code as the door, set `#d=<slug>`, GET the snapshot. With `me`: straight in. Else the join form, with the title shown first so people know they found the right night. |
| 404 `door` | "No open draft has that code. Check it with a host. If the draft is over, open it from My drafts." (A closed draft answers `door` too.) |
| 409 `door-shut` | Adopt the attached snapshot. With `me`: straight in. Else show the draft title, "The door is shut. Ask a host to open it or add you by name.", and the **Pick your name** list from the snapshot, so the person sees they found the right draft. "That's me" from there answers `door-shut` too, with the re-attach wording of section 3.3. |
| 429 `slow` | "Too many tries from this network. Try again at 9:00 pm." (the time comes from `retryAfterMs`) |
| 429 `door-paused` | "Typed codes are paused for a while. Scan the QR code or ask a host." |

The code input has no `name` attribute. With `form-action 'none'` in the policy, pressing Enter before the script loads can never put a code in a query string. Attributes: `autocapitalize="characters"`, `autocomplete="off"`, `autocorrect="off"`, `spellcheck="false"`, `enterkeyhint="go"`.

### 3.3 Join

| Time | What the phone does |
| --- | --- |
| 0 s | The camera reads the QR and opens the browser. |
| about 2 s | The page paints. `boot.js` has already hidden the home content because the hash holds `d=`. |
| at once | The script reads the fragment, cleans the address, and draws the name field and the Join button. It does not wait for the snapshot. |
| in parallel | `GET /api/drafts/<slug>`. When it lands, the title and "12 players in" appear. If it carries `me`, the page skips to the player view. |
| 5 to 10 s | The person types a name, or taps "Join as Juniper" when a name was saved last time. |
| under 1 s | One POST. The answer is the full snapshot, so the next screen draws with no second request. |

The QR path makes no door lookup. The join itself reports an old key.

Name field: `autocomplete="nickname"`, `autocapitalize="words"`, `autocorrect="off"`, `spellcheck="false"`, `enterkeyhint="go"`, `maxlength="24"`, 16 px type so iOS does not zoom. It checks `cleanHandle` while typing. The title and the player count are drawn in the part `join.head`, and the field and buttons in `join.form`, which depends only on what was typed, so the snapshot landing never replaces the field under the keyboard (section 14). Hint: "2 to 24 characters. It shows to everyone in this draft."

| Control | Sends |
| --- | --- |
| Join, or Join as Juniper | `{ action: 'join', key or code, handle, deviceToken }`. The `deviceToken` is made for this write, kept only with it, and reused on every retry. |
| Already in on another phone? Pick your name | opens the list of handles from `players` |
| That's me (from the list, or after `name-taken`) | `{ action: 'reattach', key or code, playerId, deviceToken }` |
| Use another name | no request; focus goes back to the field |

Answers:

| Answer | Page |
| --- | --- |
| 200 | Save the name for next time, add the draft to My drafts, drop the door from memory and storage, show the ranking screen (or `wait-seat` when seats are already out). |
| 400 `name` | Show the rule under the field. |
| 404 `door` | "That code is out of date. Ask for the new code on a host's screen and type it here." Show the code box. |
| 409 `door-shut` | After `join`: "The door is shut. Ask a host to open it or add you by name." After `reattach`: "The door is shut. Ask a host to open it, then pick your name again." (A host cannot re-attach a phone; only an open door can.) |
| 409 `name-taken` (with `playerId`) | A card: "Juniper is already in this draft. Is that you?" with **That's me** and **Use another name**. |
| 409 `full` | "This draft is full. Ask a host." |
| 409 `other-player` | The attached `me` shows who this phone holds. Card: "This phone is in as Rook." with **Stay as Rook**, **Change my name to Juniper** (sends `rename`; M2), and, when Juniper is an existing player, **Switch to Juniper** (sends `reattach` with `switch: true` and a new action id). The card says "Rook stays in the draft, but this phone lets go of Rook. Rook must pick their name again later." and links to "Someone else needs this phone" (section 3.17). |
| 409 `player-locked` | "A host has locked that name. Ask a host." |
| 409 `too-many-devices` | "That name is open on 4 devices. Ask a host." |
| 409 `closed` | The record view. (Reachable only in a race; a closed draft's door answers `door` first.) |
| 429 `slow` with `retryAfterMs` of 90,000 or less | "Lots of people are joining. Trying again in 60 seconds." The page counts down and resends the same write. |
| 429 `slow`, longer | "Too many tries. Try again at 9:00 pm." No auto retry. |
| 429 `door-paused` | "Typed codes are paused. Scan the QR code instead." |
| 503 `busy` | Resend the same write after `retryAfterMs`. The button keeps its spinner. |

A `<noscript>` line says: "This tool needs JavaScript. A host can add you by name."

### 3.4 A phone that waits for a host (contested hold)

Shown when `me.contested` is true, as a banner above whatever phase applies.

- Text: "A host needs to confirm this phone. Until then you can see pairings and send results. Your ranking and seat notes stay hidden."
- "Show a host": a large card with the name and "needs confirming", so the host finds the row fast.
- Ranking, rename, leave and drop are hidden, since the server answers `ask-host`. Reports and "Not you?" stay.
- A wrong tap on "That's me" lands here too. "Not you?" lets go from this phone, and a host can remove the phone (section 4.4).
- When `me.holds` is above 1 and the hold is clean: one quiet line in the Me sheet, "This name is also open on 1 other device. Not you? Tell a host." (`holds` counts every live hold, confirmed ones included, so the line never says a device is asking.)

| Control | Sends |
| --- | --- |
| Not you? Let go of this name | confirm, then `{ action: 'release' }`. The confirm says the player stays in the draft and keeps any ranking. |

### 3.5 Rank the Cubes

Shown in phase `rank`. This screen is also the waiting room before seats go out. Top line: "You're in, Juniper. 12 players in, 9 have ranked. The host will seat everyone soon."

Two lists:

- **My order** (an ordered list). Each row: the rank number in large type, the Cube name and owner, and three buttons: Up, Down, Remove. Each is at least 44 by 44 px and has a name such as "Move Lantern up".
- **Not ranked.** Each row: the picture or tile, name, owner, one line of detail from the Library (card count, style), a **Rank it** button and an **Avoid** toggle. "Rank it" puts the Cube at the end of My order.

Rules the page keeps:

- A Cube is never both ranked and marked. Ranking a marked Cube clears the mark, and marking a ranked Cube removes it from the order, with a short note.
- At most 2 avoid marks. The third toggle is disabled with "You can mark 2".
- When the marks cover every Cube on offer, a warning says the marks will not count.
- With one Cube on offer there is nothing to rank: "One Cube tonight: Lantern."
- `enteredBy: 'host'` shows "A host filled this in for you. Change it if you like."
- While the flight is staged the list stays editable, with the line "The host is planning seats. Changes still count until seats go out."

Saving:

- Every change is sent 1.2 seconds after the last tap, and at once when the page is hidden. Only the newest unsent ranking is kept.
- The 1.2 second wait is a `nextAt` on the queued ranking write inside `sync.ts`, so it is tested there and not in the controller.
- Which ranking the screen draws is one pure function, `ballotShown(me, ui.ballot, pending)` in `select.ts`. The local order wins while it has an unsent edit (`dirty`) or while a ranking write is queued or sending, so a poll never moves a row under a thumb. When the ranking write settles with no newer edit, `dirty` clears and the server's copy shows. If a host's entry (`enteredBy: 'host'`) differs while the local order is dirty, the local order stays and one line says "A host also entered a ranking for you. Yours will replace it when it saves."
- The status line reads "Saved 9:41", "Saving", or "Not saved yet. Keep this page open."
- Under the lists: "Only you and the hosts see your ranking."

| Control | Sends |
| --- | --- |
| Rank it, Up, Down, Remove, Avoid | a local edit, then `{ action: 'ballot', flightId, ranking: [...], avoid: [...] }` |
| the last Cube removed and no marks left, with a ranking stored | `{ action: 'ballot', flightId, ranking: null }` (takes the ranking back) |

Answers: 409 `fired` means seats are out, so show the seat. 409 `not-entered` shows `wait-seat`. 409 `ask-host` shows the contested banner. 400 `avoid-limit` cannot happen from this page; treat it as a page bug.

There is no Send button on purpose. A forgotten Send means "You sent no ranking" at the table, which is the worst outcome for a player. The status line answers "did it send?".

### 3.6 Waiting for a seat after seats went out

Phase `wait-seat`: "Seats are out and you do not have one yet. A host will fit you in." When the player has no entry in the running flight, the first sentence is "You joined after seats went out." Nothing to tap. The host sees this player on the attention list.

### 3.7 The seat reveal

Phase `seat`, drawn when `me.seats` first gains a seat. It is the one bit of motion on the player page, and it plays once per draft per device.

The card shows:

- "Pod 2" as a small label, the Cube name in large display type, and "Seat 5".
- The Cube's picture when the Library has one, with "Art by" under it, and the owner ("Thicket is Fen's Cube").
- "Okafor is on one side of you and Marisol on the other", from the seats before and after.
- **Why this seat**: the sentence from `reasonText(row, names, facts).player`, in a quiet box with a lock icon and "Only you and the hosts see this." The row is built from the seat and its pod (`mySeat` in `select.ts`). The box is hidden when `reason` is null (a contested phone, or a closed draft). Player pages never use `.host`.
- The draft clock (round 0, labelled "Draft and build") once a host starts it.
- **See the pod**, which opens the Pod tab.

The polite live region says "You are at pod 2, seat 5, Thicket."

### 3.8 The Pod tab

- The table picture (section 5.3) with "You" marked, for pods of up to 12 seats.
- The seat list in order, always present. It is the accessible form of the picture.
- The pod's state: "Drafting", "Round 2 of 3", or "Finished".
- Pairings for the latest round: one row per match with the match number, both names, and the result in words. The bye is last. Earlier rounds sit in closed `<details>` blocks.
- Pairing notes from `pairingNoteText`.
- "An earlier result changed after this round was paired." on a stale round.
- With more than one pod, chips across the top pick the pod (`p=`). The player's own pod is first.

No control here sends anything.

### 3.9 The Now card during rounds

| State | When | The card shows | Controls |
| --- | --- | --- | --- |
| Play | paired, no result | "Round 2 of 3", the clock, "You play Okafor", "Match 3", the score pad | score buttons |
| Sent by me | I stored the result | "You won 2-1. Sent by you." | **Change** (latest round only) |
| Sent by them | the opponent stored it | "Okafor sent: Okafor 2, Juniper 1." No tap is needed to accept. | **Not right?** (latest round only) |
| Entered by a host | `reportedBy` is `host` | "Entered by a host: Juniper 2, Okafor 1." | **Not right?** (latest round only) |
| Scores differ | `dispute` is set | both scores, who sent each, and "Talk it over. One of you can change your score, or ask a host." | **Change my score** for the player who stored the result; **Agree: Juniper 2, Okafor 1** for the player who raised the dispute; no button, and "A host will settle this.", for a player who did neither (a host stored the result and the opponent disputed it) and for both players once a later round is paired |
| Bye | bye match | "You have the bye this round. It counts as a 2-0 win." | none |
| Sitting out | not paired this round | "You sit out this round. You play from the next one." | none |
| Dropped | `droppedAfter` is set | "You dropped after round 2. Your record stays." | none |
| Between rounds | round complete | "Round 1 is done. You are 1-0, 2nd of 8. Waiting for the host to pair round 2." | none |
| Time | the clock ran out | the clock shows "Time" and "Finish as your host calls it." | the score pad stays |

The score pad, told from the player's side. Each key maps to a `ResultInput` through `SCORE_KEYS` in `acts.ts`, and every choice is checked with `readResult` before it is sent.

| Button | `result` sent |
| --- | --- |
| I won 2-0 | `{ kind: 'games', won: 2, lost: 0 }` |
| I won 2-1 | `{ kind: 'games', won: 2, lost: 1 }` |
| I lost 1-2 | `{ kind: 'games', won: 1, lost: 2 }` |
| I lost 0-2 | `{ kind: 'games', won: 0, lost: 2 }` |
| Draw 1-1 | `{ kind: 'games', won: 1, lost: 1 }` |
| More: Another score | three small pickers (games I won 0 to 2, games I lost 0 to 2, drawn games 0 to 3) with a live sentence; Send stays off until `readResult` accepts it, so every legal score, such as 2-0-1, has a path |
| More: Draw, no games finished | `{ kind: 'draw' }` |
| More: We agreed to a draw | `{ kind: 'intentional-draw' }` |
| More: I concede | asks "Did you win a game?", then `{ kind: 'concede' }` or `{ kind: 'concede', won: 1 }` |

Players are not offered "both lose"; that is a host entry (question 11).

Two taps:

1. Tap a score. A confirm card opens: "Juniper 2, Okafor 1. Send?"
2. Tap **Send result**. The page sends `{ action: 'report', podId, round, result }`.

| Other control | Sends |
| --- | --- |
| Change, Not right?, Change my score | opens the same pad; sends `report` again |
| Agree | `report` with the stored result told from this player's side |

What the engine does with reports (`src/lib/drafts/pod.ts`, `playerReports`): the first report stands. The player who stored a result may correct it while the round is the latest one, complete or not. A different score from the other player raises a dispute and the stored result stays. That is also true after a host entered the result, so "Not right?" on a host result raises a dispute for the hosts. An agreeing report from the player who raised the dispute clears it. An agreeing report from anyone else changes nothing.

After the answer: notice `same-report` says "That matches the score already in." Notice `dispute` says "Your score differs from the one on record. Talk it over, or ask a host." Refusal `round-closed` says "That round is over. Ask a host to change it." Other pod refusals show their `POD_MESSAGES` sentence.

A tap is never lost. While a result has no answer the card shows "Sending". After the first failure it shows "Not sent yet. Keep this page open." with **Try again**. Section 6.4 has the rules.

### 3.10 The clock on player screens

- It shows the timer of the player's pod: round 0 is "Draft and build", then each round.
- Four states, always in words as well as digits: "Not started", running digits, "Paused", "Time". The last minute adds the words "Last minute".
- While running it counts down to `endsAt` using server time (section 6.6). It never counts ticks and never counts down from `remainingMs`.
- Under the digits: "In step with the host. Checked 3 s ago." After three missed polls: "Reconnecting. The clock may be behind."
- When a snapshot changes the timer, the card shows "The host changed the clock" for a few seconds.
- "Keep screen on" is a switch in the Me sheet, off by default for players (section 6.7).

### 3.11 Standings

- The pod's standings by default. With 2 or more pods a toggle adds "Whole event".
- Columns at 360 px: place, name, points, record (wins-losses-draws). A row opens to show byes, missed rounds and the four rates as percents (each rate times 100). On a laptop all columns show.
- Marks in words: "dropped", "1 bye", "joined late".
- The header says "After round 2" or "Final". "Final" for the event shows only when `standingsFinal` is true and at least one pod exists.
- The player's own row is marked "You".

### 3.12 Cubes

The Cubes on offer, in offer order: picture with the artist credit as the Cube Library shows it, name, owner, card count, style, and "See the list" (an `https:` link only, new tab, `rel="noopener noreferrer"`). Library details come from `GET /api/cubes`, fetched after first paint and only when a Cube has a `libraryId`, joined by `String(id) === libraryId`. The draft's own name and owner are the truth for that night. If the Library call fails the cards show names and owners only.

### 3.13 Done, closed, frozen, gone

| Screen | Shows |
| --- | --- |
| Done (pod finished) | "You finished 2nd of 8. 2-1, 6 points." Final standings. A link back to the drafts home. From M3, one quiet install line. |
| Closed | A banner: "This draft is closed. Results stay here." Tabs: Pod, Standings, Cubes. No ranking and no seat reason, since close clears them. The page polls every 60 seconds, because hosts can still fix results. |
| Frozen | The same record with "Final record". `me` is gone for everyone. Polling stops for good. |
| Gone (404 with `X-Drafts`) | "This draft is not here any more. Practice drafts and drafts that never started are cleared away." The entry and any host token are removed from this device. |

### 3.14 The Me sheet

Opened from the "You: Juniper" chip.

| Control | Milestone | Sends |
| --- | --- | --- |
| Not you? Let go of this name | M1 | confirm, then `{ action: 'release' }` |
| Drop out (seated, not dropped) | M1 | confirm. If the open match has no result, it asks "Did you win a game in this match?" Then `{ action: 'drop', podId }` or with `won: 1`. The confirm says the open match goes to the opponent. |
| Change my name | M2 | `{ action: 'rename', handle }` |
| Leave the draft (before a seat) | M2 | confirm, then `{ action: 'leave' }`. 409 `seated` says "You have a seat. Drop out instead, or ask a host." |
| Keep screen on | M1 | no request |
| Host console (when this device holds a host link for the draft) | M1 | no request; a link to the host page, the same as the "Host" chip in the top bar |
| Someone else needs this phone | M1 | no request; opens the help of section 3.17 |
| Host lost their phone? | M2 | no request; a link to `/cube-commonwealth/lineup/host/#d=<slug>`, shown to everyone because it holds no secret (section 4.7, rescue) |
| Add to Home Screen | M3 | no request |

### 3.15 Watching without joining

Anyone with `#d=<slug>` sees the public parts: pods, pairings, results, clocks, standings and Cubes. No read sits behind a sign-in. While the draft is live, the Now tab offers one button and no code box. With the door open it reads "Join this draft"; with the door shut it reads "Pick your name". The button ends watching and takes the door stored for this tab back, so a scanned QR or a typed code lands on the name form, and a phone with no door lands on the door view with the code box. If seats are already out it says "You can still join. A host will fit you in." From M2 the watch view also carries the quiet "Host lost their phone?" link.

### 3.16 Error and connection states (both pages)

| State | Signal | The page shows | Polling and writes |
| --- | --- | --- | --- |
| Not set up | 503 `not-set-up` | "Drafts are not set up on this site yet." On a host other than theludarium.com it adds a link to the gallery. The home demo still works. | check again every 60 s; no writes |
| Preview | 503 `preview` | "This preview address cannot use drafts." with a link to the gallery | stop |
| Unavailable | 503 `unavailable` | "Drafts are not working right now. Trying again." | back off 5, 10, 20, 30 s (`TIMING.pollBackoffMs`) |
| Gone | 404 `gone` on the snapshot | section 3.13 | stop |
| Slow | 429 | the wait in words, from `retryAfterMs` | section 6.5 |
| Busy | 503 `busy` | nothing new; the button keeps its spinner | resend after `retryAfterMs` |
| Resting | any answer without `X-Drafts` | "Drafts are resting. What you see may be old. Your changes are saved on this phone." | every 60 s; the outbox waits |
| Reconnecting | three missed polls | "Reconnecting. Last update 9:41:07." | keep trying |
| Offline | the fetch fails and `navigator.onLine` is false | "You are offline." | try again on the `online` event |
| Removed by a host | `me` turns null while the draft is live, and this phone sent no `release` or `leave` | When the old player id is still in `players`: "A host took this phone off Juniper. Ask a host, or pick your name again." When the id is gone: "A host took Juniper out of the draft." Nothing is said at freeze, or after this phone's own release or leave. Unsent player writes are dropped (section 6.4). | normal |
| Old page | a `proposal.engine` that differs from the page's `DRAFTS_ENGINE_VERSION` (host only) | "This page is out of date. Reload." Local seating tools stop; server actions still work. A 409 `restage` alone is not this state (section 4.5, Fire answers). | normal |
| Not a page | any address under `/cube-commonwealth/lineup/` that is not a built page, such as a door code typed after the address | The site's own 404 page, which is built on `BaseLayout`, so the strict policy blocks its scripts and it looks plain. A known limit in M1. The build check asserts that no link on a drafts page points at a missing drafts path. | none |
| Blocked storage | `localStorage` throws | players: nothing, the page falls back to memory. Hosts: "This browser will forget your host link when the tab closes. Copy it now." | normal |

### 3.17 Two players, one phone

One browser holds one player per draft: the cookie names the device, and a device has one live hold in a draft. So a player whose phone died cannot simply borrow the phone of a friend who is in the same draft. A scan or a typed code on that phone returns the friend's `me` and goes straight to the friend's view.

"Someone else needs this phone" in the Me sheet (M1) says so in one line and gives three ways out, best first:

1. **Open a private window and scan the code there.** A private window has its own cookie, so the borrower joins or picks their name as on any new phone (a contested hold a host confirms). The friend's own tab is untouched.
2. **Your opponent can send the result.** One report is enough for a match.
3. **A host can send it for you**, from Pods.

"Switch to Juniper" on the other-player card (section 3.3) stays as a last resort, with its plain warning. The host's player sheet carries the same hint: "No phone? Enter their results from Pods." The night test has a case for a re-attach from a device that holds another player.

## 4. The host console

The host console is `/cube-commonwealth/lineup/host/`. It sends `X-Drafts-Host` on the snapshot GET and on every host POST except rescue. It never posts to the player route, so an answer with `host: null` can never replace a host snapshot. A host who also plays sees "You are playing as Juniper" with their current match line ("You play Okafor, match 3") and a link to the player page, on the Now tab on a phone and in the right column on a laptop, and the console marks their seat and match. They rank and send normal reports from the player page. They may also enter their own match from the console with `set-result`; the sheet says it will read "Entered by a host".

Frame: a top bar (draft title, a status chip, "Main host" or "Co-host", a Practice chip), the main area, and five tabs: **Now, Door, Players, Seats** (which becomes **Pods** once seats are out) and **More**. On a phone the tabs are a bottom bar. On a laptop from 960 px, Now and the attention list sit in a right column and stay visible beside the other tabs. During rounds a slim strip stays on top: "Pod 1, round 2, 31:42, 3 of 4 in". With several pods it shows the pod picked in `ui.podId`, or "4 pods, 2 playing, 2 ready" when none is picked.

Where a function is named in this section with fewer arguments than in section 15, section 15 wins.

Every host body carries `actionId` and `seen`. One host write is out at a time, and every other control is held until it settles (section 6.4).

### 4.1 Start a draft (`/cube-commonwealth/lineup/new/`)

| Field | Rule |
| --- | --- |
| Title | optional, up to 80, placeholder "Thursday Cube night" |
| Cubes | 1 to 12. A search box over the Cube Library (`GET /api/cubes`) with this device's recent picks on top, and "Add by name" (1 to 60 characters, through `cleanText`). No two may fold alike (`handleKey`). Up and Down set the offer order. |
| Round length | 10 to 120 minutes, default 50 |
| Practice draft | a checkbox: "A rehearsal. Never counted, deleted a week after it closes." |
| I am playing on this device | a checkbox plus a handle. The page also says "Playing from another phone? Leave this off and join by the QR code there." |
| Keep it open longer | optional, under "More": later than 24 hours and at most 72 hours from now |
| Host key | `type="password"`, `autocomplete="current-password"`, beside a read-only username field, so a password manager can keep it. The page never stores it. Never marked `required` in any mode. Where anyone may start a draft it is optional, and its hint says so (below). |
| Human check | Turnstile, explicit render, `appearance: 'interaction-only'`. The site key and the preview flag come from the page's frontmatter through `data-site-key` and `data-preview`. |

"Use my last setup" fills everything but the key from `Store.setup()` (the key `ludarium.drafts.setup`: title, round length, Cube picks). The button is left out while `Store.hasSetup()` is false, so it never shows with nothing saved.

The whole card is one real `<form method="post" novalidate>` with no `action`, drawn by script, so a password manager offers to save the host key. It never sends: the controller stops every `submit`, and Enter in any input, and the policy says `form-action 'none'`. The Start, Try again and Start over buttons are `type="submit"`; every other button is `type="button"`. The static shell still holds no form (section 12.2).

**Who may start a draft.** The site's creation mode is a setting (`DRAFTS_CREATE`, DATA-AND-API.md section 3), so the page asks for it once on load: `loadCreateRule(deps)` sends `GET /api/drafts`, which answers `{ mode, players }` and nothing else. The answer goes into `NewModel.create` and is applied once, so the key part changes at most once in the life of the page; `paint()` carries a key that is already in the field across.

| `create` | The page |
| --- | --- |
| not set, or `key` | As it always was: the Host key field with the hint "The key the Cube Commonwealth hosts share. This page never stores it. A password manager can." |
| `open` | The same form and the same two fields, so a typed or filled key is still saved and filled. Only the hint changes: "Optional. Leave it empty to start a draft of up to 40 players. The key the Cube Commonwealth hosts share is for bigger nights, up to 120 players. This page never stores it. A password manager can." An empty field sends no `hostKey` at all. A wrong key is said under the field ("That host key is not right."), with one more line: "To start a draft of up to 40 players without it, clear this field." The same line shows, with no error on the field, when a create that carried a key is answered 429 `slow`: 20 wrong keys lock the key for the hour, and a create with no key is counted apart (`NEW_ERROR.keyWay`). When the mode arrives while a person types in the key field, the one repaint keeps the focus and the caret. |
| `closed` | No form and no human check. A card: "New drafts are closed right now", then "No one can start a draft at the moment. Drafts that are already running keep working. Try again later." The save-your-link step still wins over it, so a draft made a moment before the switch keeps its link. |

Fail safe: `loadCreateRule` answers null unless the drafts routes said 200 with `X-Drafts: 1`, a mode the page knows and, for `open`, the cap its hint names (`DRAFT_LIMITS.players.open`). A timeout (6 seconds), no network, an older deployment's 404 page, a 503 and any surprise are all null, and null leaves `create` unset, which is the key page. The read is a hint and the POST is the judge: a create with no key that is refused `host-key` sets `create` to `key`, and a `creation-closed` answer sets it to `closed`, so a page that was open across a change of the setting corrects itself. The page never sets `open` by itself. The mode is never written into the static shell, where it would be stale. The numbers in the hint are plain words, so the guide test can look them up; `render-new.test.ts` holds them equal to `DRAFT_LIMITS.players`.

On a page served from this machine (`localhost`, `127.0.0.1`, `[::1]`) the controller uses the Turnstile test key whatever the shell gives, since a local production build carries the live key and the check refuses it there.

**Start the draft** sends `POST /api/drafts` with `CreateBody`. The page makes `actionId`, `hostToken`, and `deviceToken` when the host plays.

After 200:

1. Store `hostToken` under the slug.
2. Show **Save your host link**, once and plainly: the link, Copy, Share, and "Show as a QR code" for a second device. The words: "This link is the only way to run this draft. Anyone who has it can run it. Save it somewhere safe. Safari may forget it after a week without a visit."
3. A tick box "I saved it" turns on **Open the host console**, which goes to `/cube-commonwealth/lineup/host/#d=<slug>`. The token never enters a URL on this path.

Retry rule: a resend uses the same `actionId`, `hostToken` and body, with the key still in the field and a fresh Turnstile token (the widget is reset). `withCreateSecrets(stored, hostKey, turnstileToken)` in `actions.ts` puts the two secrets back on the stored body, so the ids are never drawn twice. The page says "Not sent. Try again." and never resends by itself, because the human check needs a new token. The pending create, without the key and the Turnstile token, sits in tab storage (section 6.4), so a reload resends the same id once the key, if one was used, is typed again. The line is "The page reloaded before the draft was confirmed. Type the host key and try again.", as it always was; once the page knows the mode is open it reads "The page reloaded before the draft was confirmed. If you typed a host key, type it again. Then try again." In open mode a resend must be the same kind of draft as the first try, with the key or without: across kinds the server answers 400 `bad`, which the page reads as it reads a resend past its window. After 15 minutes the same token is refused, so the page says the first try may have made a stray draft, which will be cleared away, and starts over with new ids. When Turnstile never loads or gives up, the page sends with no token and lets the server decide, as the calendar does.

Errors use `DRAFT_MESSAGES` at the field they belong to: `cubes`, `cube` (reload the Library), `cube-name`, `title`, `minutes`, `closes`, `name`, `host-key`, `verify` (reset the widget), `slow`, `not-set-up`, `preview`, `unavailable`. `creation-closed` swaps the form for the closed card and announces the card's heading, not the server's sentence, so the state has one wording on the page. A 403 `cross-site` is handled as section 6.5 says.

### 4.2 The Now tab

The default tab. It holds the Now card, then the attention list, then "You are playing as Juniper" when `me` is set.

**The Now card** is built by the pure `hostNow` in `host-now.ts`: one sentence about where the night is, and the one Lamplight button of the console. The first attention item that needs a tap takes the card when there is one; otherwise the stage of the night does. Tests cover it row by row.

| State | Card | Main button | Also |
| --- | --- | --- | --- |
| a phone to confirm | "Juniper joined on a second phone (iPhone, 9:41)." | Confirm | Remove it |
| scores differ | "Scores differ in pod 1, match 2." | Settle | |
| a latecomer with no seat | "Rook joined after seats went out." | Seat at a pod | |
| flight open, under 2 players | "Waiting for players." with a small QR | Show the door | Add a player |
| flight open, 2 or more | "12 players in, 9 have ranked." | Seat everyone | Show who has not ranked |
| flight open, 2 or more, one Cube on offer | "8 players in. One Cube tonight: Lantern." | Seat everyone | none; nothing about ranking shows |
| a stored seat plan (found, never made in M1) | "A seat plan is stored." and its summary | Seat everyone | Back to open |
| pod seated, no round | "Pod 1 is drafting Lantern." with the round 0 clock | Pair round 1 | the clock actions for its state; while idle, **Start the draft clock**, which opens the draft clock picker (section 4.6) |
| round open, clock idle | "Round 2: 0 of 4 results in. The clock has not started." | Start clock | |
| round open, clock running or paused | "Round 2: 3 of 4 results in." with the clock | none | running: Pause, +5 min; paused: Resume |
| round complete, more planned | "Round 2 is done in pod 1." | Pair round 3 | |
| last planned round complete | "Round 3 is done in pod 1." | Finish pod 1 | |
| every pod finished | "Every pod is finished." | Close the draft (main host). A co-host sees "It closes on its own at 2:10 am." | |
| closed | "Closed. You can still fix results until Dec 19, 9:41 pm.", or "for 7 days after it closed" while `closedAt` is null | none | |

With 2 or more pods in the same state, the button does it for all: "Pair round 2 at 3 pods" sends one `start-round` per pod in turn, each with the `seen` of the answer before it, and reports per pod ("Pod 1 paired. Pod 2 paired. Pod 3: round 1 still has an open match."). It stops at the first refusal that is not about one pod. The clock actions on the card batch the same way across pods whose clock is in the same state ("Start the draft clock at 4 pods").

**Pods in different states.** This is the normal case with 2 or more pods. The card takes the most urgent group of pods that needs a tap, in this order: round complete (pair or finish), then seated with no round, then time up with open matches. It names the pods ("Round 2 is done at pods 1 and 3"), and `NowCard.pods` lists them. Under the card sits one line per other pod with its state and clock ("Pod 2: round 2, 12:40, 3 of 5 in"); a tap opens that pod. Every pod that is ready for a tap is also an attention item with its own button, so a co-host who runs one pod can act on it alone and no ready pod sits unseen. `host-now.test.ts` covers the order.

**The attention list** is built by `attention`. Each item is one sentence and one or two buttons. A count badge shows on the Now tab, and on a phone the top item shows as a slim strip on the other tabs.

| Item | Buttons | Milestone |
| --- | --- | --- |
| "Juniper joined on a second phone (iPhone, 9:41)." | **Confirm** sends `{ action: 'confirm-hold', holdId }`; **Remove it** sends `{ action: 'remove-hold', holdId }` after a confirm that says the name is then locked until a host unlocks it (section 4.4) | M1 |
| "Scores differ in pod 1, match 2." | **Settle** opens a sheet with one button per score, labelled by score and source and never by who is right: "Keep Juniper 2, Okafor 1 (entered by a host)", "Use Okafor 2, Juniper 1 (sent by Okafor)", "Something else" (the score pad). Each sends `set-result`. | M1 |
| "Rook joined after seats went out." | **Seat at a pod** sends `{ action: 'add-late', podId, playerId }` | M1 |
| "4 players have not ranked." (left out when one Cube is on offer) | **Show them** | M1 |
| "The door is shut. Nobody can join or get back in on a new phone." (whenever `host.door.open` is false on a live draft; first on the list after a fire that followed a shut) | **Open the door** | M1 |
| "Round 2 is done in pod 3." or "Pod 2 is seated and has no round." (one per ready pod, when 2 or more pods run) | **Pair round 3**, **Finish pod 3** or **Pair round 1** | M1 |
| "Round 2 time is up in pod 1. 1 match has no result." | **Go to pod 1** | M1 |
| "7 joined in the last 10 minutes. 60 is the limit." (from 45) | **Go to the door** | M1 |
| "Typed codes are paused for the rest of the hour." | none | M1 |
| "Check this report" (a flag: `contested`, `unheld`, `same-browser`) | **Fix result**, **Looks right** (hides it on this device) | M2 |
| "Something went wrong 3 times in the last hour. Tell the owner." (`trouble`) | none | M2 |

### 4.3 Door tab

Shows the QR for `joinLink(location.origin, slug, key)`, the 5-symbol code in large spaced type, and the short address. It is redrawn from `host.door` on every snapshot. While this tab is open the page fetches the snapshot once a minute, because recent joins, the paused flag and the trouble count change with no new version; the equal-version rule (R1) lets that fetch land.

| Control | Milestone | Sends |
| --- | --- | --- |
| Shut the door, Open the door | M1 | `{ action: 'door', op: 'shut' }` or `op: 'open'` |
| New code | M1 | confirm ("The old QR and code stop working at once. Printed sheets too. People already in stay in."), then `{ action: 'door', op: 'rotate' }` |
| Show to scan | M1 | no request. The QR fills the screen on a light card and the screen stays on. Tap to leave. |
| Copy the join link, Share | M1 | no request |
| Add a player by name | M1 | `{ action: 'add-player', handle }` |
| Big screen link | M3 | no request (section 10.1) |
| Print the door sign | M3 | no request |

Also shown: "7 joined in the last 10 minutes. 60 is the limit, so open the door early at a big event." and, when `door.paused`, "Typed codes are paused for the rest of the hour. The QR code still works."

### 4.4 Players tab

A roster with counts ("14 here, 12 ranked"), in join order and never re-sorted under a finger. Each row: handle, ranking status (ranked, not ranked, entered by a host), device status (phone, no phone, 2 phones, needs confirming, locked), and the seat once seats are out. A row opens a sheet.

| Control | Milestone | Sends |
| --- | --- | --- |
| Enter a ranking, Clear ranking | M1 | `{ action: 'set-ballot', playerId, flightId, ranking: [...] or null, avoid }` with the same ranking widget players use. 409 `stale` means the player sent their own meanwhile: show it and ask again. |
| Remove from the draft (no seat; up to 20 at once) | M1 | `{ action: 'remove-players', playerIds }` |
| Confirm this phone | M1 | `{ action: 'confirm-hold', holdId }` |
| Seat a latecomer | M1 | `{ action: 'add-late', podId, playerId, seat? }`, with the warning that rounds already paired count as losses |
| Rename | M2 | `{ action: 'rename-player', playerId, handle }` (also in the fix window) |
| Remove this phone | M1 | confirm, then `{ action: 'remove-hold', holdId }`. This is the undo for a wrong "That's me". |
| Lock this name, Unlock | M1 | `{ action: 'lock-player', playerId, locked }`. In M1 because removing a contested phone locks the name, and the player may need a new phone later. |

Each phone row shows platform, how it was made, when, and last use, so a host can tell two phones apart. With these M1 controls a host can do everything for a player with no phone: add them, rank for them, fix a mistyped name by removing and adding again, and enter their results. The player sheet says so: "No phone? Enter their results from Pods." With one Cube on offer the ranking column and the ranking controls are left out.

### 4.5 Seats tab

The engine runs in this page only: `stageFlight`, and from M2 the tools in `fix.ts`, with `words.ts`. Results are previews (R12).

**Open flight**

- Who has not ranked.
- "If you seat everyone now": the pods as felt pictures, each Cube, the seats in pick order, `summaryText`, and the `noteText` lines (empty strings skipped). It comes from `previewOpen`, which runs `stageFlight` on `host.flights[i].input` and reruns only when the input changes, never on a plain poll. A refusal shows `STAGE_MESSAGES[error]` in place of the preview. Every engine call is wrapped in a try; a thrown error shows the "out of date" line. M1.
- A card count hint per pod when the Library knows the count: "360 cards. 8 players at 45 each need 360." A hint, never a block. M1.
- **Seat everyone** (M1), the one Lamplight button. Its confirm says "Seat 14 players at 2 pods: Lantern and Thicket. Players see their seats at once. This cannot be undone." The confirm always takes the pod count and each Cube from the preview, never from a guess, and repeats the engine's notes (for example the too-few-Cubes note). The engine makes one pod up to 11 players, then the count nearest 8 a pod, held to one Cube a pod, so 12 players with one Cube are one pod and 12 with three Cubes are two pods of 6; fixtures cover both. It sends `{ action: 'fire', flightId }`. Fire works from an open flight, so M1 has no plan step.
- The Cubes on offer, with **Add a Cube** (`{ action: 'add-cube', libraryId }` or `{ action: 'add-cube', name }`) and **Remove** (`{ action: 'remove-cube', cubeId }`). M1, because the QR goes up before the Cube owners arrive. Both stop once seats are out (409 `fired`).
- **Pods: Auto, or a number** (`{ action: 'set-flight', flightId, podCount: n or null }`). M1, so a host can ask for one pod of 12. The preview reruns on the answer.
- The vote chart from `tallies`, and Cube slate cards from `alternatives` with their price. A slate is the set of Cubes that run. The code, the wire fields and the codes still call it a `lineup`. M2.
- **Change the plan** (M2), each change previewed in the browser first:

| Control | Sends |
| --- | --- |
| Pick the Cubes that run | `{ action: 'set-flight', flightId, lineup: [cubeId, ...] }`; **Let the vote choose** sends `lineup: null` |
| Place a player at a Cube | `{ action: 'set-flight', flightId, locks: [...] }` (the whole list each time; `[]` clears) |
| Feature a player | `{ action: 'set-flight', flightId, featured: { playerId, cubeId } }`, or `featured: null` |
| Use the slate with fewer avoided seats | `set-flight` with that slate, then `stage` |
| Plan seats | `{ action: 'stage', flightId }` |

**A seat plan is stored (staged).** M1 never makes one, but handles one it finds: it shows the plan's summary, **Seat everyone**, **Start anyway** after 409 `stale-proposal`, and **Back to open** (`{ action: 'unstage', flightId }`). The rest is M2:

- The page first takes players who left out of `proposal.seating`, as fire does, then runs `checkStaging(input, thatSeating, proposal.staged)`. M2 moves that step into one shared lib helper that both fire and the page call, so the two cannot drift.
- Blocks are a red list and disable **Seat everyone**. Warnings are an amber list. Both add names and pod numbers to `CHECK_MESSAGES`.
- A banner when the plan is stale: "Players or rankings changed since this plan: Marisol joined, Okafor changed a ranking. Planning again would move 3 players." with **Plan again** and **Keep this plan**. The list comes from `diffSeatings`.
- Each pod card lists seats with rank badges. A tap on a player opens their sentence (`reasonText(...).host`, with `proposal.staged.totals.players` as `facts.players`) and the tools. `moveOptions` and `potentialSwaps` run only on that tap and are cached per version. Never run them for every player at once.

| Control | Sends (`{ action: 'edit-seating', flightId, edit }`) |
| --- | --- |
| Move to a pod (after the `checkMove` confirm) | `{ kind: 'seat', playerId, table }` |
| Trade seats with | `{ kind: 'swap', a, b }` |
| Take off the pod | `{ kind: 'unseat', playerId }` |
| Remove from the plan | `{ kind: 'remove-player', playerId }` |
| Add someone to this pod | `{ kind: 'seat', ... }`; for a player who joined after the plan, `{ kind: 'add-player', playerId }` first, then `seat` with the first answer's version |
| Change this pod's Cube | `{ kind: 'set-cube', table, cubeId }` |
| Add a pod | `{ kind: 'add-table', cubeId }` |
| Remove this pod | `{ kind: 'remove-table', table }` |
| Swap two pods | `{ kind: 'swap-tables', a, b }` |

**Fire answers**

| Answer | Page |
| --- | --- |
| 200 | The tab becomes Pods. Players see seats at their next poll. |
| 409 `stale` | Any join or ranking since the host's view refuses fire. The page adopts the snapshot, runs the preview again, and shows "Since you looked: Marisol joined. Okafor changed a ranking." from `changedSince`. The confirm stays open with the new plan. One more tap fires with a new id and the new `seen`. Fire is never sent again by itself. After two stale answers in a row the next step depends on what changed. When `changed.joined` is not empty the sheet also offers **Shut the door first**: `door` with `op: 'shut'`, then `fire` with that answer's version. When only rankings changed a shut door would not help, since a new ranking refuses fire too, so the sheet says "Rankings are still changing. Tell the room rankings are locking, then tap again." After a fire that followed a shut, the attention list leads with "The door is shut" and **Open the door** (section 4.2), so latecomers and dead phones are not locked out for the night. |
| 409 `stale-proposal` | **Plan again** (M2) or **Start anyway** (`force: true`) |
| 409 `blocked` | the blocks, in words |
| 409 `restage` | The stored plan was made by another engine version than the server's, so a reload alone does not help. Offer the exit that works: **Back to open** (`unstage`) in M1, **Plan again** (`stage`) from M2. Show "Reload" only when `proposal.engine` equals the page's own `DRAFTS_ENGINE_VERSION`, since then the server has moved on and this page is the old one. |
| engine refusal | `STAGE_MESSAGES` |

**After seats are out** the tab is Pods. Seat sentences come from `host.seats` joined to pods, the summary from `summary`, the vote chart from `votes`. There are no engine tools, since `input` is null.

### 4.6 Pods tab

One card per pod. On a laptop up to four cards sit side by side; on a phone, chips with attention badges pick the pod. Each card: the header ("Pod 1, Lantern, round 2 of 3"), the clock block, the round block, standings, and a Fix menu.

| Control | Milestone | Sends |
| --- | --- | --- |
| Start clock, Pause, Resume | M1 | `{ action: 'timer', podId, round: timer.round, op: 'start' or 'pause' or 'resume' }` |
| Draft clock (round 0, while idle): 45, 60, 75 or 90 minutes, the last pick remembered on this device | M1 | The round 0 clock starts at the round length, so the picker sends one `timer` `extend` with the difference in seconds (none when it is zero; the server takes up to 3,600 either way), then `op: 'start'` with that answer's version. Two writes, one tap. |
| +1 min, +5 min, -1 min | M1 | `{ action: 'timer', podId, round, op: 'extend', seconds: 60 or 300 or -60 }`. The button stays disabled until its answer, since each tap adds. |
| Reset clock | M1 | confirm, then `{ action: 'timer', podId, round, op: 'reset' }` |
| Pair round N, with a tick box "Start the clock too" (off at first, remembered on this device) | M1 | `{ action: 'start-round', podId, round: N, startTimer }` |
| Enter, change or settle a result | M1 | `{ action: 'set-result', podId, round, playerId, result }`, from a pad that names both players ("Rook won 2-0", "Sorrel won 2-1", "Draw 1-1", More) |
| Both lose | M1 | `set-result` with `{ kind: 'double-loss' }` |
| Clear a result (latest round, nobody in the match dropped) | M1 | `set-result` with `result: null` |
| Drop a player | M1 | a confirm that names the player and says the open match goes to the opponent; when a match is open it asks "Did they win a game in this match?" Then `{ action: 'drop', podId, playerId, won? }` |
| Seat a latecomer | M1 | `{ action: 'add-late', podId, playerId, seat? }` |
| Finish pod | M1 | `{ action: 'finish-pod', podId }` |
| Bring a player back (one button on a dropped player's row) | M1 | `{ action: 'reinstate', podId, playerId }`. The undo for a drop, by a host or by the player. |
| Take a player out of the pod (before round 1) | M2 | `{ action: 'remove-from-pod', podId, playerId }` |
| Move to another pod (before any pod pairs) | M2 | `{ action: 'move-to-pod', podId, toPodId, playerId }` |
| Change this pod's Cube | M2 | Two choices. **Use a Cube not at a pod**: one `{ action: 'set-pod-cube', podId, cubeId }`. **Swap Cubes with pod N** (the usual mistake is two pods picking up each other's Cube; the server refuses a Cube that sits at another pod with 409 `in-use`): one write, `{ action: 'set-pod-cube', podId, cubeId, swapWith }`, where `cubeId` is the Cube at pod `swapWith` now. The two pods trade Cubes in that one write, so a swap needs no spare Cube and cannot stop half way. When another host gave the Cube away first, the sheet opens again on the latest pods with "Another pod has that Cube now. Swap the two pods instead." |
| Take back round N | M1 | confirm ("Round 3's pairings and results are thrown away."), then `{ action: 'undo-round', podId, round: N }`. The undo for a mistaken Pair round. Live drafts only. |
| Re-pair open matches | M2 | `{ action: 'repair', podId, round, reopen?, pullIn?, pairs? }` |
| Rounds to play (before round 1; one stepper on the pod card) | M1 | `{ action: 'set-rounds', podId, rounds }`. Every pod starts at 3 rounds (1 for two players), and a pod of 4 or 5 often wants 2. |
| Change seat order (before round 1, nobody dropped; Up and Down buttons) | M2 | `{ action: 'reseat', podId, order }` |
| Reopen pod | M1 | confirm, then `{ action: 'reopen-pod', podId }`. The engine refuses every other action on a finished pod, so this is the only way to correct a result after **Finish pod**, live or in the fix window. |

Notes:

- The round block shows "3 of 4 in", each match, who sent each result, disputes, and pairing notes.
- Timer controls are hidden on a finished pod. Since M2 the server refuses them there too (409 `finished`), so a tap from an old view changes nothing.
- On a finished pod the result pad and the other fixes are replaced by **Reopen pod to change a result**. The engine refusal `finished` reads "This pod is finished. Reopen it first." A late correction is three writes: `reopen-pod`, `set-result`, `finish-pod`.
- The clock controls follow the timer state: idle shows Start, running shows Pause and the minute buttons, paused shows Resume and the minute buttons.
- Each Fix says what will happen before the confirm, in words taken from the engine rules.
- Notices go to the acting host: `stale` ("Round 3 was paired before this change. Re-pair open matches, take the round back, or carry on."), `conceded`, `reopened`, `late` ("Rook plays from the next round. Rounds 1 and 2 count as losses.").
- 409 `timer` shows the latest clock with "The clock changed first."
- `wrong-round` on **Pair round N** means another device paired it. The page shows the round.
- More players than the pods can take after seats are out: seat them late, or start a second draft. The console says so.

### 4.7 More tab

| Control | Milestone | Sends |
| --- | --- | --- |
| Close the draft (main host) | M1 | a confirm that says what close does (the door shuts for good, rankings and seat reasons are cleared, flights that never started go away, pods stay, fixes stay open 7 days), then `{ action: 'close' }`. The confirm is built from the snapshot. When anything is still open it lists that first ("Pod 3 is not finished. 2 matches have no result. 1 score is disputed."), says players can no longer send results once the draft is closed, gives the safe choice the focus, and labels the button **Close anyway**. On 409 `stale` the confirm stays open with "A result came in while you were deciding. Here is the latest." It is never resent by itself. |
| Show my host link | M1 | no request. Copy, Share and a QR, to move hosting to another device. |
| Forget this host link on this device | M1 | no request. The text says this does not turn the link off. |
| Keep screen on | M1 | no request |
| Practice tools (practice drafts only) | M1 | section 4.8 |
| Make a co-host link (label, default "Co-host 2") | M2 | `{ action: 'cohost', token, label? }` with a new token per tap, and the button held. The answer opens a sheet with the link, Copy, Share and its QR, and "This is the only time this link is shown." The page does not keep that token. |
| Turn off a link (main host; not the link in use) | M2 | `{ action: 'revoke', hostId }`, after showing every link that goes with it through `madeBy` |
| Settings: title, round length, close time | M2 | `{ action: 'settings', title?, roundMinutes?, closesAt? }`. The 72-hour cap is read from the `create` link's `createdAt`. |
| Delete the draft (main host; before any seats go out) | M2 | confirm, then `{ action: 'delete' }`. A 404 `gone` answer means done. |
| Take over with the host key (rescue) | M2 | `POST /api/drafts/<slug>/host` with no host header and `{ action: 'rescue', actionId, hostKey, code, token, label? }`. Host page only, never the player page (design rule 7). Three ways in: the dead-link screen for `#d=<slug>` with no working token, which holds the form (the door code and the host key, a password field); the quiet "Host lost their phone?" link on the player page, which only opens that screen; and **Take over a draft** on the host page with no fragment, which asks for the door code first, finds the slug with `POST /api/drafts/door`, then asks for the key. The form says where the code is: the big screen, the printed door sign, or a co-host's Door tab. Player pages never show it, so the host help says "Write the door code on the table sign. A take-over needs it." After a 200 the page stores the token under the slug and shows the **Save your host link** step. A rescued link is a co-host link; the console then says "This link cannot close the draft. It closes on its own at 2:10 am." |
| Activity | M2 | the newest 30 log lines in words, names from the snapshot ("a removed player" for ids that are gone) |
| Print | M3 | no request |

Link room is shown as "2 of 6 co-host links in use, 5 of 20 links made" (M2).

### 4.8 Practice tools

Shown only when `draft.practice` is true. They let one person rehearse a whole night on one phone, and they are the owner's review script.

| Control | Does |
| --- | --- |
| Fill with 7 test players | One `add-player` then one `set-ballot` per player, in turn, with invented handles from `PRACTICE_NAMES` and a random ranking each. It stops at the first refusal and says how far it got. |
| Play this round for me | A random `set-result` for every open match of the chosen pod's latest round, in turn, the host's own match and matches a phone holds included. |
| Play it, but leave matches with a phone | The same act with `data-value="skip"`: the host's own match and any match a real player holds are left alone. |

Both round buttons show on the More tab and in the pod's Fix menu.

Both are built by pure functions in `practice.ts` that return a list of host bodies; the controller sends them one at a time through the normal session.

### 4.9 The host console on a closed or frozen draft

- **Closed:** the Now card says how long fixes stay open. Only the fix-window controls show: reopen pod, set a result and finish pod (all M1; a finished pod must be reopened first, which is the normal state at close), then change a pod's Cube and rename a player from M2. Bring back and take back a round are live only. The page polls every 60 seconds.
- **Frozen:** section 4.10.

### 4.10 The dead-link screen

When the snapshot GET with the header answers 401 `host`, the page fetches again with no header, so the public view still shows. Over it: "This host link no longer works." with three exits: **Forget this host link**, **Take over with the host key** (while live; M2; the form of section 4.7, with the door code and the key), and **Open the player view**. On a frozen draft the page forgets the token by itself and says "Host links stop when the fix window ends." The same screen, with a paste box, shows when the host page is opened for a draft with no stored token. The paste box (`data-field="pasted"`, act `paste-open`, Enter works) is on the no-draft, no-link and dead-link screens, never on a frozen draft. A refusal shows under the box: not a link from this site, a big screen link, or a link with no key. Under it, "Your host links on this device" lists `Store.hostLinks()` as plain `#d=<slug>` links, leaving out the draft on screen; it never holds a token.

## 5. Visual design

### 5.1 The look

Clean, quiet, lots of space, rounded cards, one bold thing per screen. It uses the site's tokens (`src/styles/tokens.css`) and `global.css` classes (`.card`, `.button`, `.button--ghost`, `.eyebrow`), so light and dark come from the role tokens.

- **Type:** Fraunces for the draft title, Cube names, seat numbers and the home headline. The system font for everything else and for clock digits, with `font-variant-numeric: tabular-nums`. The Fraunces file is the same hashed file the rest of the site uses, loads with `font-display: swap`, and never blocks the join form.
- **Color:** Parchment ground and Walnut ink in light mode; the token pairs in dark mode. Felt Green for links, ghost buttons and the felt. Lamplight only on the one main action of a screen: Join, Send result, Seat everyone, Pair round, Start the draft. Never Lamplight or Stone text on Parchment. A state is always a word or an icon as well as a color. Errors and disputes use the deep Lamplight tint (`--color-accent`) with an icon and a word; no new color is added.
- **The signature visual** is the pod picture: a round felt table with hex chairs. It is the Ludarium logo come to life (a round table and chairs cut from a hex tile), and it turns a list of names into a place to sit.

### 5.2 Components

All drafts CSS uses the `.dr-` prefix and lives in `src/styles/drafts/`.

| Component | Notes |
| --- | --- |
| Top bar | 48 px, Walnut. Back to home (the hex mark), the draft title cut with an ellipsis, the "You" chip. On the home view it is the slim brand bar. It pads for `env(safe-area-inset-top)` in standalone mode. |
| Card | `.card`, radius 24 px, 20 px padding at 360 px |
| Chip | status words: Live, Closed, Practice, Paused, Needs confirming |
| Buttons | site `.button` (Lamplight) and `.button--ghost`; at least 44 px tall; a pressed button shows a spinner while its write is out (`data-working`) |
| Bottom tab bar | 4 items for players, 5 for hosts; 56 px plus the bottom safe area; icons with labels |
| Sheet | a native `<dialog>`. A bottom sheet on phones, a centered dialog from 700 px. Escape closes it and focus returns to the opener. |
| Status line | one polite line above the tab bar: "Saved", "Sent", "Not sent yet" |
| Banner | connection and draft state, under the top bar; Stone ground, Walnut text |
| Cube card | picture or tile, name, owner, one detail line |
| Score pad | a 2 by 2 grid of 64 px buttons, then "Draw 1-1" and "More" |
| Standings table | a real `<table>` with a caption |
| Now card | one sentence in display type, one Lamplight button, quiet second actions |
| Attention item | icon, one sentence, one or two buttons |
| QR card | always a light card with dark modules, in both themes |
| Code display | 5 symbols in large mono type with wide spacing |

### 5.3 The pod picture

`podTable(pod, names, opts)` in `render-pod.ts` returns one inline SVG.

- A round felt in Felt Green (`#2F5D50`) in both themes, with a soft Lamplight glow in the middle, the same treatment as the felt on `/articles/`. The Cube name sits in the middle in Fraunces, in Parchment.
- Seats are small flat-top hex tiles around the table, in seat order, each with its seat number. Handles sit beside the tiles, cut to about 10 characters; the full names are in the list under the picture.
- The viewer's own seat is drawn at the bottom, nearest the viewer, with a Parchment ring and "You".
- During a round on a phone, one line joins the viewer's seat to the opponent's seat. Other pairs get no lines, to keep it calm. On the big screen (`size: 'screen'`) every match gets a line across the felt: dashed while open, solid with a small score tag when the result is in.
- A dropped player's tile is dimmed and says "out". A bye says "bye".
- Seats are drawn clockwise in number order. The page makes no claim about passing direction (question 9).
- From 13 seats the picture is left out and the list stands alone. One pod of 16 is a list.
- The SVG is `aria-hidden`. The ordered seat list is the accessible form.
- No `style` attributes: positions are SVG attributes, and motion is CSS classes.

### 5.4 The clock

- Digits at `clamp(3rem, 18vw, 5rem)` on a phone card. On the big screen, about a fifth of a panel's height.
- A thin ring shows the share of time left. The state word sits above the digits.
- "Time" is a word and a Walnut ring. Nothing flashes.
- One element per clock, `<time data-clock data-pod="...">`. A ticker writes its text. No redraw is needed.

### 5.5 How Cubes look

- With Library art: the picture from `assets.cubecobra.com`, only through `cleanImageUrl`, with `loading="lazy"`, `decoding="async"`, `referrerpolicy="no-referrer"` and empty alt text. Ranking rows use it at 82 by 60. The seat card and the Cubes tab show it large with "Art by" under it, as the Library does.
- Without art: a hex tile in one of four brand tints picked from the Cube's name, with its initials in Fraunces.
- Pictures never block the page and are skipped when the phone asks to save data.
- Library names can run to 100 characters and arrive uncleaned. Rows wrap to two lines and then cut, and every name is escaped.

### 5.6 Layout by screen

| Screen | At 360 px | On a laptop |
| --- | --- | --- |
| Home | one column: headline, code box, table picture, demo, My drafts | two columns: headline and code box on the left, the table picture and demo on the right |
| Join | the title, one field and one button, all above the fold | a centered card 28 rem wide |
| Rank | My order, then Not ranked, with the status line pinned above the tab bar | two columns: Not ranked on the left, My order on the right |
| Seat | one tall card: pod, Cube, seat, picture, why | the card beside the pod picture |
| Now during rounds | the match card with the clock on top | left: match card and clock; right: the pod picture, pairings and standings together, with no tabs. Under them two quiet buttons lead to the Cubes and, with more than one pod, the other pods |
| Pod | picture, seat list, pairings | picture and pairings side by side |
| Standings | 4 columns, rows open for more | all columns |
| Host: Now | the Now card, then the attention list | a right column that stays visible beside the other tabs |
| Host: Door | QR, code, switch | QR beside the roster |
| Host: Seats | pods stacked | pods in a grid, the tools in a side panel |
| Host: Pods | one pod at a time, chips on top, a pinned clock strip | up to four cards in a grid |
| Start a draft | one column, the key and button last | a centered card 36 rem wide |
| Big screen | not for phones | 1 pod full width; 2 or 3 pods in columns; 4 in a 2 by 2 grid; more pods rotate in pages of 4 |

Every view is checked at 360 px with no sideways scroll, and at 200 percent text size.

### 5.7 Motion

All of it sits inside `prefers-reduced-motion: no-preference`, and all of it is `transform` and `opacity`.

1. The seat reveal: the card rises and the Cube name fades in, 300 ms, once.
2. Chairs arrive around the table one after another, 40 ms apart, the first time a pod is shown.
3. A rank number pops when a Cube is ranked, 120 ms.
4. The clock ring moves once a second.
5. The hex mark turns one step on hover, as it does across the site.

A poll never animates the page. Changed rows get a small "new" dot.

### 5.8 Light and dark

- CSS follows `prefers-color-scheme`. `boot.js` applies the site's saved choice (`localStorage.theme`) before paint, so there is no flash and no inline script.
- The felt stays Felt Green and the QR card stays light in both themes.
- The big screen is dark by default: Walnut ground, Parchment text.
- `<meta name="theme-color">` is set per scheme, and `html` and `body` backgrounds are set per theme, which covers Safari's bar tint either way.

## 6. The sync engine

Three files. `src/lib/drafts/client/sync.ts` is pure: a state, events in, effects out. `src/lib/drafts/client/runner.ts` runs the effects: it does the fetches, timers and storage through injected `fetch`, `setTimeout`, `clearTimeout`, `now`, ids and store, with relative imports only, so Node can load it and the night test drives the real runner. `src/scripts/drafts/net.ts` only binds the `window` globals and the visibility, online, pagehide and storage listeners. The pure `toOutcome(status, drafts, body)` in `sync.ts` turns every response into one of four outcomes (`ok`, `refused`, `resting`, `net`), and the runner hands it to `step`. Nothing else in the app looks at a `Response`.

### 6.1 Requests

- Relative URLs, default credentials (`same-origin`), `Content-Type: application/json` on every POST.
- `X-Drafts-Host` goes only on the host page's snapshot GET and host POSTs, only with a token that passes `isToken` and was stored for this exact slug. Never on the poll, the player route or rescue, and never from the player page. One exception, tested by name: the big screen (M3) sends it on its snapshot GET when the same browser holds a host link for the draft, keeps `host.door` at the adoption boundary, and drops the rest of the host part before it reaches state.
- An answer counts as a drafts answer only when it carries `X-Drafts: 1`. Anything else is "resting", never "gone". (`GET /api/cubes` is a site route and never carries it; its failure only hides Library extras.)
- Timeouts use one `AbortController` and a timer: 8 seconds for a poll, 12 for a snapshot or a write. `AbortSignal.timeout` and `AbortSignal.any` are not used (older Safari).

### 6.2 Polling

1. On load: `GET /api/drafts/<slug>`.
2. While the page is visible: `GET /api/drafts/<slug>/version`, as a chained `setTimeout`, never an interval. The wait is the newest `minPollMs` plus up to half a second of jitter.
3. Fetch the snapshot only when the poll's `version` is above the one shown, or its `status` differs (an effective close or freeze moves no version).
4. One snapshot request at a time. If a poll shows a newer version while one is out, fetch again after it.
5. Any drafts answer restarts the poll timer. The page never polls to learn the result of a write, and skips the poll while one of its writes is in flight.
6. Hidden: the timer stops and an open poll is dropped. Writes are not dropped.
7. On `visibilitychange` to visible, on `pageshow` with `persisted`, and on `online`: poll at once, at most once every 2 seconds.
8. Closed: keep polling at 60 seconds while visible. Frozen: one last snapshot, then stop for good.
9. A poll 404 with `X-Drafts`: the draft is gone. Stop, and forget the list entry and any host token.
10. No `X-Drafts`, or a failed fetch: count a miss. After three misses show "Reconnecting". Back off 5, 10, 20, 30 seconds. In the resting state poll every 60 seconds.
11. Host page only: while the Door tab is open, fetch the snapshot every 60 seconds.
12. After each adopted write the page sets `localStorage` key `ludarium.drafts.ping.<slug>`. Other tabs of the same browser hear the `storage` event and poll at once.

### 6.3 Which snapshot to show

- Every 200 from a draft route carries a snapshot, and so does every 409 unless the server's snapshot read failed (section 6.5 has that case). `shouldAdopt` adopts it when its `version` is higher than the one shown, or equal and its request was sent later than the adopted one's. A slow, older answer can then never replace a newer one, and the Door tab's once-a-minute fetch still lands.
- The page never mixes parts of two answers.
- On a page whose host link is live, an answer with no host part never replaces the snapshot. It marks the host part `behind`, holds host controls and triggers a GET with the header. M1 never triggers this (the console sends no player writes); the rule is kept and tested so a later change cannot break it.
- After 401 `host`, the host page fetches again with no header and shows the public part.
- On adopt: update My drafts, work out announcements from the old and new snapshot (`announce` in `diff.ts`), and stop for good when the status is `frozen`.

### 6.4 Writes

**Ids.** `newActionId()` per intent: the same id and the identical body on every retry, and a new id for any change. `newToken()` for `hostToken`, `deviceToken` and co-host tokens. Both are new exports in `codes.ts`.

**Sealing.** `sealPlayer(body, ids)` and `sealHost(body, seen, ids)` in `actions.ts` add the action id and, for host writes, `seen`, at the tap. The body is then frozen. A test feeds every body the page can build to the server's own readers (`readPlayerAction`, `readHostAction`, `readCreate`, `readRescue`).

**Players: an outbox.**

- Player writes are `fresh`, so they are never refused as stale. They go one at a time, in order.
- An unsent ranking is replaced by a newer one.
- **A write belongs to one hold.** Player bodies name no player; the server applies them to whoever the cookie holds when they arrive. So every queued and stored player write carries `holdId`, set from `me.holdId` at the tap. On every adopted snapshot the machine drops, and tells the person about, any player write whose `holdId` differs from the current `me.holdId`, or any at all when `me` is null. The player outbox is also cleared when `release`, `leave` or a `reattach` with `switch` settles, and on "Removed by a host". While a `join` or `reattach` is pending no outbox write is sent. A ranking or a result can then never be sent as someone else. `sync.test.ts` has one case for each.
- When the page is hidden, anything unsent goes out with `keepalive`.

**Hosts: one at a time.**

- The pressed control shows a spinner and every other control is held until the write settles. Each host decision is then made on the latest snapshot, and a double tap can never add time twice.
- Clock `extend`, `cohost` and rescue add on every tap. Their buttons stay disabled until the answer, and each co-host or rescue tap draws a new token.

**Where an unsent write is kept.**

| Tier | Storage | Writes | Why |
| --- | --- | --- | --- |
| lasting | `localStorage`, `ludarium.drafts.outbox.<slug>.player` and `.host` (keyed by page, so the two pages never resend each other's writes) | player `ballot`, `report`, `drop`; host `set-result` only | no secret in the body; a reload or a closed tab cannot lose a result. The host outbox is cleared on "Forget this host link". |
| tab | `sessionStorage`, `ludarium.drafts.pending.<slug>` and `ludarium.drafts.creating` | `join`, `reattach`, and create without its key and Turnstile token | the body holds a device token or a new host token. It survives a reload so a lost answer settles as `repeated` and never comes back as a contested hold, and it is removed the moment a drafts answer settles it. |
| memory | none | player `release`, `rename` and `leave`; every other host action, `cohost`, rescue, the host key, the Turnstile token | these must not outlive the tab; secrets are never stored |

The tab tier is this spec's own decision, and it has a cost: a device token (or a new host token) sits in `sessionStorage`, where any script on this origin could read it, until the write settles. That is accepted so a reload after a lost answer resends the same write and never makes a contested hold. `store.test.ts` asserts the token is removed the moment a drafts answer settles the write. `DATA-AND-API.md` section 3 gets one sentence that says so (orchestrator's file).

**How long a write tries by itself, and what happens after.**

| Write | Tries by itself for | Then |
| --- | --- | --- |
| player `ballot`, `report` | 10 minutes, across reloads, same id (the server answers `repeated` if it had landed) | held: "A result from earlier was not sent: Juniper 2, Okafor 1. Send it now?" with **Send now** and **Discard** |
| player `drop` | 10 minutes while the page stays open | after a reload it always asks first, whatever its age: "You asked to drop out earlier and it was not sent. Drop out now?" |
| `join`, `reattach` | 2 minutes | "Not sent. Try again." |
| player `release`, `rename`, `leave` | 2 minutes | "Not sent. Try again." Never resent after a reload. |
| host `delete` | 20 seconds | dropped, never held (`dropLate`): "Not sure the draft was deleted. Check the connection, then try again." A delete goes only on a fresh confirm. |
| host `cohost` | 2 minutes | dropped, never held (`dropLate`): the one-time token is gone with the sheet, so a late send would make a link nobody can open. |
| host `timer`, `start-round`, `fire`, `close` | 20 seconds | held: "Not sent: Start round 2, 3 min ago" with **Send now** and **Discard**. A clock started ten minutes late is worse than a question. |
| other host actions | 2 minutes | the same held line. A host `set-result` restored from lasting storage after a reload has no mark (`StoredWrite` keeps none), so a 409 `stale` on it always stops and shows what changed; it is never quietly resent. |
| create | never | "Not sent. Try again." (the human check needs a new token) |

Retry waits after a network failure, a timeout, `resting` or 503 `unavailable`: 1, 2, 4, 8, 15, then 30 seconds, each with jitter; 60 seconds while resting. The status line shows "Not sent yet. Keep this page open." after the first failure.

### 6.5 What each answer does

| Answer | Page |
| --- | --- |
| 200 | Adopt the snapshot. Settle. `repeated: true` is success. Show any notices. An unchanged version is a quiet success. |
| 409 with a snapshot | Adopt it first, settle as refused, and show the page's words for the code: `messageFor` in `text.ts` (the shared codes and pod refusals), or `hostMessageFor` in `host-text.ts` on the host page (which adds staging, seat-edit and check words). Never send the same id again. |
| 409 with no snapshot (the server's read failed) | Settle as refused with the same message, never send the id again, and GET the snapshot once. |
| 409 `stale`, a `seen` action | Show what changed and let the host tap again. |
| 409 `stale` on `fire`, `close`, `delete` | The confirm stays open with the fresh state (sections 4.5 and 4.7). Never resent by itself. |
| 409 `stale`, a `fresh` host action | "The draft was busy. Tap again." |
| 409 `stale` on `set-result`, `drop`, `reinstate`, `add-late`, or a live `set-pod-cube` | The pod fix rule, below. |
| 409 `timer` | Show the latest clock. |
| 409 `closed` | Adopt, lock the controls; fix-window controls stay for hosts. |
| 503 `busy` (players) | Resend the same write after `retryAfterMs`, up to 5 times, then "Not sent yet" with Try again. |
| 429 on `join` or `reattach` with `retryAfterMs` of 90,000 or less | Wait with a visible countdown, then resend. |
| 429, anything else | Drop the write, and say when to try again. Never auto-resend a typed code, a host key or a create. |
| 503 `unavailable`, no `X-Drafts`, a failed fetch, a timeout | Keep the write and retry as section 6.4 says. |
| 400 field codes (`name`, `title`, `label`, `minutes`, `closes`, `cube`, `cubes`, `cube-name`, `order`) | Drop the write; show the message at the field. |
| 400 `bad`, 409 `id-reused` | A page bug. Drop the write, log the code only (never a body or a token) to the console, fetch the snapshot, say "That did not work. Nothing was changed." For `cohost` and rescue, `bad` can mean a token in use: the write settles as refused and the controller starts one new write with a new token and id (the machine never rewrites a token). |
| 401 `not-joined` | Drop the write, fetch the snapshot and show the join view. |
| 401 `host` | Drop the write, fetch with no header, show the dead-link screen. Say the change may or may not have landed; the public view shows which. |
| 403 `host-role`, `host-key`, `verify`, `creation-closed` | Show the message. Reset Turnstile on `verify`. |
| 403 `cross-site` | A page bug, or a proxy stripping headers. Drop the write, never resend, log the code only, and say "That did not work. Reload and try again." |
| 404 `gone` | Fetch the snapshot. A 404 there means the draft is gone. A 200 means the named player, pod or Cube is gone: show the fresh state. After `delete`, `gone` means done. |
| 503 `not-set-up`, `preview` | Stop writes and show the state. |

**The pod fix rule.** At the tap, `podFixMark(snapshot, fix)` in `diff.ts` makes a short text of the target as the host saw it:

| Action | The mark covers |
| --- | --- |
| `set-result` | that player's match in that round (`a`, `b`, `result`, `reportedBy`, `dispute`), the round's `stale` flag, and both players' `droppedAfter` |
| `drop`, `reinstate` | that player's `droppedAfter` and `missed`, and the latest round number |
| `add-late` | the pod's player ids, the latest round number, and whether the player sits in any pod of the flight |
| `set-pod-cube` | the pod's `cubeId` |

On 409 `stale` the page adopts the snapshot and makes the mark again. Same mark: send again by itself with a new id and the new `seen`. The new id comes from the write's `spareIds`, three ids drawn at the tap by `Session.host` when `policy.podFix` is true; `step` puts the next one in `body.actionId` and the adopted version in `body.seen` for the resend, so the machine stays pure and needs no id source. A different mark: stop and show what changed in words ("Okafor sent 2-1 while you were entering a result. Still set it to 1-2?"). Stale again with the mark still the same (a live `set-pod-cube` goes stale when any pod of the flight changed, which is common with 40 players reporting): resend again, up to 3 resends in all, then say "The draft is busy. Tap again." and never "what changed", since nothing about the target did. The function is pure and has its own test table.

### 6.6 Server time and the clock

- A clock sample is taken only from a version answer, a snapshot, or the snapshot attached to a 409. Other refusals (404, 429, 401, 503) carry no `now`, and `addSample` ignores a `now` that does not parse. A sample's offset is `Date.parse(now)` minus the midpoint of when the request left and when the answer arrived.
- The page keeps the sample with the shortest round trip among the last 8.
- When a new sample differs from the kept offset by more than half of both round trips plus 250 ms, the device clock jumped: drop the kept samples and start over from the new one.
- Time left is `Date.parse(endsAt) - (Date.now() + offset)`, never below zero. Idle or paused shows `remainingMs`. "Time" is running with `endsAt` in the past.
- The ticker runs four times a second while the page is visible and writes the text only when the shown second changes. On becoming visible it recomputes at once, so a phone back from sleep is right before the next poll lands.
- A host's pause or extend reaches a phone within one poll. That lag is 5 seconds at a weekly night and up to 20 at a big event, and the page says when it last checked.
- "Closes at" and "fixes stay open until" use the same clock, shown in the device's zone.

### 6.7 Wake lock

- "Keep screen on" is a switch. The tap that turns it on asks for the lock, since WebKit needs a tap.
- The lock drops when the page is hidden, so the page asks again on becoming visible. If the phone refuses, the switch shows off with "This phone will not keep the screen on." The next tap asks again.
- On by default for "Show to scan" and the big screen's Start tap. Off by default for players and the host console.
- It is feature-checked, and everything works without it.

### 6.8 Offline and back

- `navigator.onLine` is a hint only. The page always tries.
- The screen keeps showing the last snapshot with a banner. Clocks keep counting to the known end time.
- The outbox waits and sends on `online`, on becoming visible, and on its own timer.
- No `unload` handler anywhere, and no `no-store` on the HTML, so pages stay eligible for the back and forward cache. `pagehide` aborts polls and flushes writes.

### 6.9 Two browsers in one hand (a host who also plays)

| Setup | What happens |
| --- | --- |
| One browser, the host page and the player page | They share the cookie and the storage. The player page never sends the host header and shows a "Host" chip in its top bar beside the "You" chip, plus the same link in the Me sheet. The host page shows "You are playing as Juniper" with the current match line and a link to the player page. Only the visible page polls, and the ping (section 6.2, rule 12) makes the other catch up when shown. |
| Laptop hosts, phone plays | Best: start the draft without "I am playing on this device", then join from the phone like anyone. If the host ticked the box on the laptop, the phone's "That's me" is contested; the host confirms their own phone from the Now card in one tap. |
| Safari tab hosts, the installed app plays | The same as the row above. The app has its own storage, so the host link stays in the tab. |

## 7. Storage, secrets and the Content Security Policy

### 7.1 Secrets and where they live

| Thing | Lives in | Rule |
| --- | --- | --- |
| Device cookie | `__Host-drafts-device`, server-set, HttpOnly, up to 400 days | Pages cannot read it. |
| `deviceToken` | with its pending write (memory and the tab tier) | Dropped when the write settles. Never in lasting storage or a log. |
| Host token | `localStorage`, `ludarium.drafts.host.<slug>` | Sent only as `X-Drafts-Host`. Forgotten on tap, at delete, at freeze and at gone. Offered for forgetting on 401. |
| A co-host token made for someone else | memory, while its sheet is open | Never stored. |
| Host key | the password field | Never in a URL, storage or a log. |
| Door key, typed door code | memory and `sessionStorage` (`ludarium.drafts.door.<slug>`) until the join settles; on host screens from `host.door` | Only in JSON bodies and fragments. |
| The big screen's door (`k` and `c`) | `sessionStorage` on the screen device | Gone when the tab closes. The cost: a TV browser restart loses the QR and the host sends the screen link again. A venue machine never holds a working door past the tab. |
| Slugs, titles, the saved name (`ludarium.drafts.name`), the last setup, prefs (`ludarium.drafts.prefs`) | `localStorage` | Public or the person's own. |

`store.ts` wraps storage behind a small interface with an in-memory fallback, as the calendar's script does.

### 7.2 The Content Security Policy

Set in `public/_headers`. The first rule covers every drafts page, including pages added later, so the policy fails closed. The second rule, which must come after it, replaces the policy on the one page that needs Turnstile.

```
# Cube Commonwealth drafts. Every page under this path gets the strict policy.
/cube-commonwealth/lineup/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https://assets.cubecobra.com; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  X-Frame-Options: DENY

# The create page alone may load Turnstile. The "!" line drops the policy above, so one policy is sent, not two.
/cube-commonwealth/lineup/new/
  ! Content-Security-Policy
  Content-Security-Policy: default-src 'none'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' https://assets.cubecobra.com; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'

# The first-paint file has no hash in its name, so browsers recheck it on every visit.
/cube-commonwealth/lineup/boot.js
  Cache-Control: public, max-age=0, must-revalidate
```

Why this shape:

- In the installed wrangler's rule code a splat compiles to `.*`, so `/cube-commonwealth/lineup/*` matches `/cube-commonwealth/lineup/` itself. On the built site at port 8788, `/downloads/` carries the `/downloads/*` rule's header, which confirms it locally.
- For each matching rule, in file order, unset headers are deleted first and set headers are then set, or appended when an earlier matching rule set the same name. So the create page ends with exactly one policy. Without the "!" line it would get two, and both would be enforced, which would block Turnstile.
- One exact rule per page (the other option) fails open when someone adds a page and forgets its rule.
- `style-src 'unsafe-inline'` stays because Astro inlines small style sheets. Script is the threat to a host token, and script is locked to our own files.
- `form-action 'none'`: forms send JSON through fetch, and Enter before the script loads cannot fall back to a GET.
- A meta tag policy cannot set `frame-ancestors`, so the header is the only place for this. Astro's `security.csp` is site-wide and is not used.
- `_headers` does not apply to Functions, which already set their own headers.
- The two policy strings also live in `app.ts` (`CSP.pages`, `CSP.create`). A test and the build check compare them with `_headers`.
- The dev proxy at port 8789 does not apply `_headers`. The policy is checked on the built site at 8788, in the node test, and with `curl -sI` on the first preview deploy.
- Fallback if production ever behaves differently from the wrangler code: one exact rule per page with the same two strings. Only the rule file and one test change.
- Trusted Types (`require-trusted-types-for 'script'`) is an M3 hardening option on the pages without Turnstile, not M1.

Pages must have no inline script at all. `BaseLayout` cannot be used: a built page on it carries inline module scripts and inline classic ones (the theme bootstrap, the consent script) plus `/ott.js`. `DraftsLayout.astro` stands alone and does not wrap `BaseLayout`, so a later change to the site chrome cannot break drafts pages. Each drafts page has one processed `<script>` that imports its entry module. Astro 7.4 inlines a processed script when its built chunk imports no other chunk, has no dynamic import and is under 4,096 bytes (`shouldInlineScriptChunk` in Astro's build plugins); imports in the source do not count, since the bundler can merge them into one chunk. An inlined script would be blocked by `script-src 'self'`. So every drafts entry, the step 0 stubs included, must import the shared core chunk that at least two entries use (true for player, host, new and gallery), and the build check (section 12.2, any `<script>` without `src`) is the guard. If an entry is ever inlined anyway, the fix is `vite.build.assetsInlineLimit` as a function that returns false for the drafts entry file names and undefined otherwise. `boot.js` is loaded with `<script is:inline src="/cube-commonwealth/lineup/boot.js">`, which despite the directive's name is an outside-file tag that Astro leaves alone.

Cloudflare Web Analytics injects its beacon into production HTML. The policy blocks it, which is right, but each page load then logs a console error. The owner should add a Web Analytics rule that leaves out `/cube-commonwealth/lineup/*` (question 6). Do not use `no-transform` for this.

### 7.3 Other duties

- **Escaping.** Every page string is built with the `html` tagged template in `html.ts`, which escapes every value unless it is already marked safe. Sentences from `words.ts` hold handles and Cube names and are values like any other. `raw()` is only for constants written in this repo. The one place that writes markup into the DOM is the painter in `dom.ts`; a test greps the drafts sources for `innerHTML`, `outerHTML`, `insertAdjacentHTML` and `document.write` anywhere else, and for a token in any `console` call. Hostile-string tests run every view on poisoned snapshots.
- **Ids.** Ids from the server pass `isId` before they go into a `data-` attribute. No user text is ever a URL, a class or an id.
- **Links and pictures.** Outbound links only with `https:` and `rel="noopener noreferrer"`. Pictures only through `cleanImageUrl`.
- **No `data:` assets.** The policy allows no `data:` in `img-src` or `font-src`, and the bundler turns any imported or CSS-referenced asset under 4,096 bytes into a `data:` URL. So drafts pages and `src/styles/drafts/` use no `url()` images and no imported image files; icons are inline SVG from the `html` template. The build check enforces it (section 12.2), because the dev proxy applies no policy and the fault would first show on the built site.
- **No third-party script** except Turnstile on the create page. No GA4, no consent banner, no `/ott.js`, no outside fonts, no online QR service, no newsletter form.
- **Framing.** `frame-ancestors 'none'`, so one-tap host controls can never be framed.
- **Host data on shared screens.** The host console holds rankings, votes, phones and the log. "Show to scan" and the big screen are the views to show a room. Print sheets use public data and the door only.
- **Same-origin scripts.** Any script on theludarium.com could read a host token or send requests with the cookie. Before the first real night, review the three vendored tools (RPG Demo Library, Game Night Madness, Head Judge Arbiter; `DATA-AND-API.md` says two), Pagefind's result rendering, `/ott.js` and the site's page scripts for markup built from URL or stored text. This is an M1 exit task. Google's analytics and Kit's form script on other pages share the origin; that is the leftover risk the spec already accepts.
- **History.** A host link opened from a message stays in that browser's history and history sync even after `replaceState`. A page cannot undo that. Creating on `/new/` never puts the token in a URL.
- **Titles.** `document.title` may hold the draft title, never a key or a token.

## 8. Install

### 8.1 The manifest

Served at `/cube-commonwealth/lineup/manifest.webmanifest`. Every owner choice is one constant in `src/lib/drafts/client/app.ts` (`DRAFTS_APP`, section 15).

| Field | Value |
| --- | --- |
| `id` | `/cube-commonwealth/lineup/` (set once, never changed) |
| `name` | `DRAFTS_APP.name` |
| `short_name` | `DRAFTS_APP.shortName` (12 characters or fewer) |
| `description` | "Join a Cube Commonwealth draft, rank the Cubes, find your seat and send results." |
| `start_url` | `/cube-commonwealth/lineup/` |
| `scope` | `DRAFTS_APP.scope` |
| `display` | `standalone` |
| `background_color` | `#F6EFE3` |
| `theme_color` | `#2B1E16` |
| `icons` | 192 and 512 (purpose `any`), 512 (purpose `maskable`, art inside the safe circle), drawn from `icon.ts` by `DRAFTS_APP.icon` |
| `launch_handler` (M3) | `{ client_mode: 'navigate-existing' }`, so a scanned link reuses the open app window on Android |

Head tags in `DraftsLayout`, only when `DRAFTS_APP.installable` is true: the manifest link, a 180 px opaque `apple-touch-icon`, `apple-mobile-web-app-title`. Always: `viewport-fit=cover` and `theme-color` per scheme.

**The manifest link and the install hint are on since 2026-12-21** (`DRAFTS_APP.installable = true`), when the owner picked the name and the icon and said to switch install on. They stayed off until then for this reason: iPhone freezes the name and icon at install, and Chrome asks users to approve later changes, so no install prompt or hint is shown for a placeholder. The manifest endpoint, the icon endpoints and `icon.ts` are built in M3 with the rest of the install work, once the owner has picked; M1 carries only the `DRAFTS_APP` constants. One thing a page cannot stop: iPhone's Add to Home Screen works on any page with no manifest, takes the name from `<title>` and a screenshot for the icon, and gives the app its own storage. So page titles stay short and plain, and the device list has that case (install early, then join by code).

### 8.2 Service worker: none in Stage 2

- Chrome's install check no longer looks for one, and iPhone never did. Chrome shows its own offline page for an installed app with no worker.
- A worker that serves a stale page after a deploy would be a new failure on game night, and the seating tools must match the server's engine version.
- Safari can drop a tab's worker and caches after 7 days anyway.

To keep a page left open through a deploy safe, the host, create and screen entries use no dynamic import, so they never ask for a chunk that is gone. The player entry has exactly one: the home demo, loaded on the first tap of "Try it" and never when the page opened with `#d=`. If that import fails the demo says "Reload to try the demo." The build check asserts that the player entry's only dynamic import is the demo and that no other entry has one.

If a device check in M3 shows Android will not offer install with no worker, or an installed iPhone app opens blank with no signal, M3 may add the smallest network-first worker for the page shells only, which never touches `/api/`. That would add `worker-src 'self'` to the policy.

**Decision as M3 was built (2026-12-21): no service worker, waiting on device checks.** M3 ships none, and the policy has no `worker-src`. The two checks that decide it need real phones and an installed app, and install is still off (`DRAFTS_APP.installable` is false until the owner picks the name and icon). They are in `SETUP.md` step 15.7: Chrome on Android offers Install with no worker, and an installed iPhone app with no signal shows something a person can act on. If either fails, the worker above is the fix. Until both are run, nothing registers a worker and the build check would fail a page that tried to load one from outside its own files.

### 8.3 Install help (M3)

- Never on the join screen. It lives in the Me sheet, on the Done screen, and on the home view for someone with two or more drafts in their list.
- Chrome and Edge: keep the `beforeinstallprompt` event and call `prompt()` from an **Install** button.
- iPhone Safari: three steps in our own words, with the Share icon drawn inline. "If you do not see Share, tap the three dots first."
- Other iPhone browsers and in-app browsers: "Open this page in Safari to add it."
- Hidden in standalone mode, and for 30 days after "Not now".
- Two lines for iPhone: "Join first, then add it. Your place comes along." and "Links and QR codes open in Safari. In the app, type the door code."

### 8.4 The start page when installed

The home view, with the Continue card and My drafts on top, the code box, "Paste a link" open, and "Host a draft". Every screen has a visible way back to home, since there is no browser toolbar.

## 9. The QR code

### 9.1 How it is made

**Our own encoder**, `src/lib/drafts/client/qr.ts`, about 300 lines of erasable TypeScript with no imports beyond `html.ts`.

- Byte mode only, error level M, versions 1 to 10 (up to 213 bytes), all 8 masks scored by the standard penalty rules, format bits, and version bits from version 7.
- The join link is 87 bytes on production: version 6, 41 modules, 49 with the quiet zone. A host link is 113 bytes: version 7. Long preview hosts still fit under version 10.
- Output: one SVG `<path>` in module units, `shape-rendering="crispEdges"`, a 4-module quiet zone inside the viewBox, Walnut modules on a light card in both themes, never inverted, no logo in the middle, `role="img"` and a label such as "QR code to join Thursday Cube night".
- At least 280 px wide on a phone, 40 mm on paper, about 30 percent of the height on the big screen.

Why our own and not a dependency: it ships about 4 KB to host pages and none to players, it follows the house rules (erasable TypeScript, tests on Node built-ins), and the worktree's `node_modules` is a link to the parent checkout, so an npm install would change the parent. The risk of a subtle bug is real, so the tests below compare it bit for bit with a reference encoder and also read it back.

**Fallback, decided now:** if the encoder is not bit-exact against the reference within one working day, vendor qrcode-generator 1.4.4 (MIT, the file Game Night Madness already carries) with its license header behind the same two functions. Nothing else in the plan changes.

The QR is always shown with the 5-symbol code beside it, so a phone that cannot scan is never stuck. The QR always encodes the full address with no redirect hop.

### 9.2 How it is tested (`tests/drafts/client/qr.test.ts`)

1. **Golden matrices.** About 40 sample links with invented slugs, keys and tokens, covering versions 2 to 10 and the exact join, host and screen link shapes, are encoded once with the reference encoder (the qrcode-generator copy in the parent checkout, read only) and frozen in `tests/drafts/client/qr-golden.json`. The maker is kept: `tests/drafts/client/qr-golden.make.mjs` takes the path to the reference `qrcode.js` as its argument, writes the JSON, and records the reference file's sha256 and the sample list in the JSON's header. The test never runs it, and a plain checkout needs no vendor folder. The test reads the mask id from each frozen matrix, runs ours with that mask forced, and compares every module.
2. **Round trip.** A reader that lives only in the test (read both format copies, lift the mask, walk the modules, undo the block interleave, check every block's syndromes are zero, decode the bytes) must return the input for 200 seeded payloads of 1 to 200 bytes.
3. **Structure.** Finder, separator and timing patterns; the dark module; alignment centers per version; format bits that decode to level M and the mask in use; version bits from version 7; the capacity table for versions 1 to 10.
4. **Mask choice.** The mask picked has the lowest penalty of the 8 under our scorer, and the scorer returns known values on small hand-made grids.
5. **Limits.** 213 bytes encodes; 214 throws a clear `RangeError`.
6. **By eye.** The gallery page shows the QR at each size and, in Chrome on a Mac or an Android phone, runs `BarcodeDetector` over it and shows the decoded text. This cannot run in CI.
7. **Real phones.** The device checklist scans from a phone at 40 to 80 cm in a dim room and, in M3, from a TV at 2 to 4 m.

## 10. The room and the record

### 10.1 Big screen (M3)

`/cube-commonwealth/lineup/screen/#d=<slug>`. Public data only: never rankings, avoid marks, seat reasons, vote totals or host notes.

- One **Start** tap turns on sound, asks for the wake lock, and goes full screen where the browser allows.
- It follows the night by itself: the door and the Cubes on offer before seats; each pod's seats while drafting; pairings and a large clock per pod during rounds; standings at the end. Each pod panel follows its own pod.
- `p=<pod>` pins one pod, for one screen per pod at a big event.
- "Updated 6 s ago" in a corner, and a clear banner when the connection drops.
- One chime at time, made with the Web Audio API after the Start tap, so there is no sound file to load. No flashing.
- **The door without host powers.** The public snapshot has no door, and a host link on a venue TV would put full host powers on a shared machine. So the host console builds a screen link that carries only the door: `screenLink(origin, slug, key, code)`. The screen draws the join QR and the code from the fragment, cleans the address, and keeps them in `sessionStorage`. It checks the key once a minute with `POST /api/drafts/door { key }`; a key lookup is never counted against any limit (`functions/api/drafts/door.ts`). A 404 `door` means the code changed: the QR is hidden and the screen says "The host has a new code. Open the new screen link." A shut door shows "Door shut" from `draft.doorOpen`.
- When the same browser holds a host link for the draft (a host's own laptop on a projector), the screen may read `host.door` and nothing else from the host part, so a new code follows live (section 6.1).
- **Getting the link onto the screen.** A venue TV or a borrowed laptop cannot take a 102-byte link by typing, and a QR does not help a TV. So `/screen/` with no fragment has its own start view: a door code box, "Type the door code from a host." The lookup (`POST /api/drafts/door` with the code) returns the slug. The screen keeps the typed code as its door, shows it large, and draws a QR of the plain draft link (`#d=<slug>`, no key); a phone that scans it lands on "Type the door code to join" with the code on the screen beside it. The full screen link with the key stays the better path where it can be sent (Copy, Share, AirDrop), since its QR joins in one scan.
- **A host laptop on a projector.** The console must not be shown to the room. The help says: open the screen page in a second window and move that window to the projector.
- With a slug and no door: the public view with the code box and "Ask a host for the code."
- **Built (M3): how the door is checked.** The door comes from `snapshot.host.door` first (the same browser holds a host link), then from the screen's own stored door, else there is none. A door with a key is checked every `SCREEN.doorCheckMs` with `findDoor({ key })`, which is never counted. A door with a typed code only is checked the same way with the code, and stops for good at the first 404, since a wrong typed code counts against the venue's address. Only a 404 `door` on a live draft, or a code that now leads to another draft, shows "The host has a new code". A 429, a 409 or a lost line changes nothing, and a closed draft is read from the snapshot, not from the 404. A typed code that leads to another draft opens that draft. A host link in the screen's address is dropped and never stored. The screen keeps its door in the tab tier only, under `ludarium.drafts.screen.<slug>`.
- **Built (M3): the layout.** One pod is full width, two or three sit in columns, four in a 2 by 2 grid, and more turn in pages of `SCREEN.podsPerPage` every `SCREEN.pageMs`, by the clock, so every screen in a room turns together. The page is always dark. The chime rings once when a pod the screen watched goes from running to time, never on first sight of a pod already at time, and `SCREEN.chime` turns it off for good (question 13).
- **Built (M3, after review): between flights.** Once every fired pod is finished the screen shows the end only when no flight is open or staged. While one is, the room gets the lobby back (the big door and the Cubes on offer) with one line, "Every pod so far is finished. The door is open for the next draft." A table is marked final only when it is: a pod's table once the pod is finished, the event table once `standingsFinal` is true. A draft closed in the middle of a round reads "standings so far".
- **Built (M3, after review): what the screen keeps.** The page drops the `me` part of every answer before it reaches state (a host laptop often holds a player cookie), so its memory holds public data and the door only. When the door check says the code changed, the stored door is cleared at once, so a reload shows "Ask a host for the code." and never the old QR. A door with a typed code only is checked every `SCREEN.codeDoorCheckMs` (5 minutes), since each such check writes the limiter row twice. No check runs once `closesAt` has passed, and from then on the screen draws no door, so an old tab on a draft that was never cleaned up does not say "new code".
- **Built (M3, after review): pages, sound and speech.** The pages turn on the same second on every screen (the page is part of the paint key, in the server's time). "Hold this page" (`SCREEN_ACT.hold`) in the foot row stops the turning, and shows only when there is more than one page. A screen pinned with `p=` rings for its own pod only. The chime rings once any tap has unlocked the sound, so "Chime at time: on" is true whenever it reads so. The Start card has "Not now" (`SCREEN_ACT.later`) and steps aside by itself after `SCREEN.startCardMs` (60 s), so a TV that reloads with nobody near it is not covered; a quiet "Start sound and full screen" stays in the foot row. The connection line, "Door shut" and the new-code line are said once to a screen reader when they change, as is what the sync engine says.

### 10.2 Printed sheets (M3)

A **Print** button in the host console (`v=print`) builds sheets from the state already on screen, so printing works with no signal. A `data-act` button calls `window.print()` from the bundle; there is no inline handler.

| Sheet | Holds |
| --- | --- |
| Door sign | title, QR at least 40 mm, the code, the short address, three steps |
| Table tents | pod number and Cube name, very large |
| Seats | per pod: Cube, seat numbers and names; with 2 or more pods, an A to Z "find your pod" list |
| Pairings, round N | A to Z by player with match number and opponent, then by pod, with cut-out result slips that match the score pad |
| Standings | per pod, and the event when there is one |
| Blanks | roster, pairing and result sheets for a full outage |

US Letter, black on white, a page break per pod, no fills, the draft title, print time and version on each sheet, and the Fan Content line in the footer. Public data and the door only.

### 10.3 The owner's drafts page (M3)

`/cube-commonwealth/where-we-play/admin/drafts/`, on `BaseLayout` with `noindex` and `data-pagefind-ignore`, under the existing Access policy, in the pattern of `admin/cubes.astro` and `src/scripts/cube-admin.ts` (a preview token form for local work, `X-Admin-Token`). Script: `src/scripts/drafts-owner.ts`. It is not a drafts page, carries no drafts policy and holds no host token.

- It calls `GET /api/where-we-play/admin/drafts` (which runs clean-up first) and shows: the setup checks as plain sentences, what clean-up just did, the newest 50 drafts (title, status, practice, players, created, closes, closed, a link to the public view), and the newest 20 errors.
- **Delete** on a draft opens a confirm that names it, then calls `DELETE /api/where-we-play/admin/drafts/:id`.
- Owner routes answer errors as whole sentences; the page shows them as they are.

### 10.4 The privacy page line (live, 2026-12-22)

The block is live in `src/pages/privacy/index.astro`, right after the events calendar block, under the heading "When you use The Ludarium Lineup". The owner approved a first wording on 2026-12-22. A check of every claim against the code found ten places where it said more or less than the code does, and the owner approved this revised wording the same day. When drafts opened to anyone, the owner approved one more sentence at the end of the first paragraph (2026-12-22). Nobody rewords it without the owner:

> To join a draft you pick a name. That name, your seat, your match results and your place in the standings show to everyone who opens that draft, and they stay on its page once the draft has been played. Anyone can start a draft, so the host of a draft you join may be someone we do not know. Join drafts run by people you trust.
>
> Your ranking of the Cubes, and any Cubes you marked to avoid, go only to the draft's hosts and to a browser signed in as you. Once the draft closes nobody can see them, and they are deleted soon after, along with the note that says why you got your seat. The totals for each Cube stay, with no names on them.
>
> To know it is you, the site sets one cookie on your device. It holds a random key, lasts up to 400 days, and only the Lineup reads it. We store only a scrambled copy. Hosts see the kind of device you joined from, such as iPhone, and when it joined and last sent something, to tell two phones apart.
>
> Your browser also keeps a short list of your drafts, the name you used last, a few settings, and any ranking or result that has not been sent yet. A host's browser keeps the host link and the last setup.
>
> To stop floods we count joins, new drafts, and wrong door codes and host keys by the hour, under a scrambled form of your network address.
>
> We ask for no email, and the Lineup pages run no analytics and no ads. A host who starts a draft passes a Cloudflare human check. Players do not. Cube pictures load from Cube Cobra, as in the Cube Library.
>
> Hosts can fix results for 7 days after a draft closes. To have a name changed or a draft removed, ask a host in those 7 days, or write to us any time.

The page's cookie paragraph also names the Lineup cookie (`__Host-drafts-device`), the Cloudflare entry under "Who helps us" lists Lineup drafts and the human check on the start page, the Cube Cobra paragraph and entry name the Lineup, and the page's date is December 22, 2026. `tests/drafts/privacy-words.test.ts` holds the block to this copy, word for word. If the code changes what is stored or shown (`DATA-AND-API.md` sections 3, 4 and 9), tell the owner; do not edit the sentences.

### 10.5 The Fan Content note

A new `src/components/drafts/FanContentNotice.astro`, in the footer of every drafts page through `DraftsLayout`, on the big screen in a corner, and in the footer of every printed sheet. It uses the policy wording from `src/components/keepers/KeepersNotice.astro` with the app name, "The Ludarium Lineup", as the subject and without the Scryfall sentence; "Fan Content Policy" links to Wizards' page as that component does. Where Cube pictures show, each keeps its "Art by" line. The app name and icon carry no Wizards marks.

## 11. Accessibility and performance

### 11.1 Accessibility

- **Keyboard.** Every control is a real button, link or input. Tabs use a roving tab stop with arrow keys. Sheets are native dialogs: focus is trapped, Escape closes, focus returns, and the safe choice has focus first in a confirm. A skip link leads to the main area. The site's 3 px focus ring is kept.
- **No dragging anywhere.** Ranking and seat order are buttons (WCAG 2.5.7).
- **Targets.** At least 44 by 44 px. Text at least 16 px, inputs too. No `user-scalable=no`.
- **Screen readers.** The seat list is an ordered list and the picture is hidden from them. Rank buttons are named for their Cube, and a move is announced ("Thicket is now 2nd of 4"). Standings are a table with a caption and header cells. Every icon button has a label. Errors are tied to their field with `aria-describedby`.
- **Live regions.** One polite region for saves, notices, new rounds ("Round 2 has started. You play Okafor, match 3.") and the seat reveal. One alert region for things that need action ("Not sent yet"). The clock is `role="timer"` with live updates off; the polite region speaks at 10 minutes, 5 minutes, 1 minute and time. Announcements come from `announce(prev, next, me)`, each once.
- **Focus on redraw.** A poll never moves focus or the caret. The painter replaces only the parts whose HTML changed and restores focus by `data-act` and `data-id`, or by `data-field`. Typed text lives in the UI state, so a redraw keeps it.
- **Contrast.** Role tokens only. Walnut on Parchment is about 14 to 1 and Felt Green on Parchment about 6.6 to 1. Text on the felt is Parchment.
- **States in words.** Never color alone.
- **Reduced motion** is respected. Nothing flashes at time.
- **Baseline.** Safari 15.4, Chrome 100, Firefox 100. A host can always add a player whose phone cannot run the page.

### 11.2 Performance

| Page | Script budget, compressed | What is in it |
| --- | --- | --- |
| Player | 67 KB | constants and checks, words and `readResult`, sync, player render, the controller |
| Host | 130 KB | the same core plus the engine (about 16 KB), the QR encoder, host render and controller |
| Start a draft | 41 KB, plus Turnstile | form, Library picker |
| Gallery | 158 KB | both renders, the QR encoder and the recorded snapshots; a review tool, never on a player's path |
| Big screen (M3) | 51 KB | core, pod render, QR |
| Home demo chunk | 15 KB, on tap only | `stageFlight` and words |

- The player page loads no staging code, no fix tools and no QR. Standings arrive in the snapshot.
- Shared CSS (`tokens.css`, `global.css`, the drafts sheets) is about 5 KB compressed per page. The Fraunces file is 37 KB and never blocks.
- The poll reads one row. The snapshot is fetched only on change. Hidden pages never poll.
- The page draws by parts and only what changed. The clock writes one text node a second.
- On the host page, `stageFlight` runs only when the flight input changes, and `moveOptions` only for the tapped player.
- No request blocks the join form.
- **Limits raised 2026-12-21 (the owner's call) to about 10% above the sizes measured after the M3 review; the first limits (30, 80, 25, 110 and 30 KB) were guesses made before the pages existed.** The bundler keeps a whole module in a shared chunk once any page reaches it, so a page pays for code it never runs. Two splits (`pod-read.ts`, `render-bits.ts`) took the pod engine off the player, screen and create pages and the shared views off the create page; `imports.test.ts` holds both. Bundling the five entries alone with the site's bundler (Rolldown, minified, gzipped; a full site build may differ by a few percent) gives: player 60.4 KB (was 66.0), host 117.5 KB, create 36.9 KB (was 50.8), gallery 142.9 KB, screen 45.8 KB (was 51.4). Every page is still over its row above, so the build check fails until the owner either raises the rows (and `BUDGETS` in `scripts/drafts-pages-check.mjs`) or more code is split by page: `actions.ts` and `acts.ts` by page are the next candidates. The rows above are unchanged.
- Lighthouse 95 or better on the home view. The build check prints each drafts page's script size and fails over budget. A page's size is its entry file plus every chunk that entry reaches by static `import` in `dist/_astro`, each gzipped, because Astro splits shared code into chunks the HTML never names.

## 12. Testing

### 12.1 Node tests (`node --test`, Node built-ins only)

New tests live in `tests/drafts/client/`. `tests/drafts/house-rules.test.ts` gets the new folders added to `FOLDERS` (`src/scripts/drafts/`, `src/pages/cube-commonwealth/lineup/`, `src/styles/drafts/`, `src/components/drafts/`, `public/cube-commonwealth/lineup/`) plus the layout file and the two new scripts, so the dash and capital C rules cover Stage 2. That test asserts each folder holds a file, so the edit lands after step 0 has made the folders, never before. The capital C scanner reads Markdown and TypeScript today; lane S extends it to the text of `.astro` files under the new folders.

| File | Asserts |
| --- | --- |
| `route.test.ts` | each key is read and checked; junk and hostile fragments are ignored; `routeHash` never holds a secret; pasted links route to the right page; links from another origin are refused |
| `store.test.ts` | one token per slug; the list cap and pruning; forgetting; blocked storage falls back to memory; the host key and device tokens never reach lasting storage; a tab-tier token is removed the moment its write settles |
| `html.test.ts` | all five characters are escaped in text and attributes; nested safe values and arrays; nothing unescaped gets through |
| `clock.test.ts` | the offset keeps the shortest round trip; the clock-jump reset; a `now` that does not parse is ignored; each state at its edges; clock text |
| `select.test.ts` | every phase from fixtures, in the stated order; match sides flip correctly; pod or event standings; removed names; the `ballotShown` table (local wins while dirty or sending, the server's after a settle, a host entry during an edit) |
| `text.test.ts` | every `DRAFT_MESSAGES` code (with `cross-site`), every pod code, notice kind, result shape and log kind has words; no player-facing sentence holds "flight", "ballot" or "stage"; no dashes; Cube with a capital C |
| `host-text.test.ts` | every staging, seat-edit and check code has words through `hostMessageFor`; the page sentences for `fired`, `stale-proposal`, `in-use`, `blocked` and `restage` say pod, ranking and seat plan |
| `actions.test.ts` | every body the page builds is accepted by the server's own readers; tokens pass `isToken`; ids pass `isActionId`; `POLICY` has a row for every action |
| `diff.test.ts` | `podFixMark` for each of the five fixes; `changedSince`; `announce` says each thing once |
| `sync.test.ts` | `toOutcome` for each status with and without `X-Drafts`; a 409 with no snapshot; a write dropped when the hold changes, when `me` turns null, and after release, leave and switch; the ranking delay as `nextAt`; the pod fix resends from `spareIds` and the busy stop; one poll back-off list; then one test per rule in sections 6.2 to 6.5, by scripted events: when to poll, when to fetch, a late poll after a newer write, equal versions, effective close by status, each answer's outcome, back-off, `retryAfterMs`, resting, held writes and their windows, the mirrored drop that always asks, the host-part rule, the outbox order, the header rule with the screen exception |
| `fixtures.test.ts` | the recorded moments equal fresh output from the real routes; `UPDATE_FIXTURES=1` rewrites the file; `scripts/drafts-local-night.mjs` talks to one local address and nothing else (its address check against look-alike addresses, its host link reader, its flags, and help text that prints the local limits reset and names `--remote` only to forbid it) |
| `runner.test.ts` | `loadLibrary` keeps the list 10 minutes, a forced load asks again, and a failed load answers the list last kept. `loadCreateRule` is one GET with no body; it reads the three modes and answers null for anything that is not a sure answer |
| `client-flow.test.ts` | a whole pickup night driven through the real `openSession` in `runner.ts`, with a `fetch` stand-in wired to the real route handlers on the harness in `tests/drafts/helpers.ts`, one cookie jar per player: create, a Cube added and one removed, 8 joins, a name clash and re-attach, a re-attach from a device that holds another player, rankings, a pod count set, a join that makes fire stale, fire, 3 rounds, a dispute settled, a pod fix resent once after a rival report, a drop and a bring back, a round taken back, finish, close, then a fix in the window as `reopen-pod`, `set-result`, `finish-pod`. Every store ends with equal standings. |
| `render-pod.test.ts`, `render-player.test.ts`, `render-host.test.ts`, `render-new.test.ts` | every phase and viewer from the fixtures; poisoned snapshots come out inert; no `style=` and no `on...=` in any output; buttons and inputs have names; a host snapshot fed to the player render never shows a ranking, a reason or a vote; for every view with a `data-field`, changing only the snapshot leaves that part's string unchanged; the dispute card for the storer, the disputer, a host-stored result and an earlier round |
| `host-now.test.ts` | the Now table row by row; alerts first; the order with pods in different states; the one-Cube rows; clock actions per timer state; the shut-door item; controls per role and status; the attention list |
| `host-engine.test.ts` | the browser preview seats exactly as the server's fire does for the same input |
| `practice.test.ts` | the fill and play lists are valid host bodies and name only practice drafts |
| `qr.test.ts` | section 9.2 |
| `headers.test.ts` | reads `public/_headers`, applies the Pages rules as section 7.2 describes them, and asserts exactly one policy for each drafts page, Turnstile only on `/new/`, the policy text equal to the constants, and the `boot.js` cache rule |
| `pages-check.test.ts` | the scanner used by the build check, on sample HTML, with an inlined module script, a `data:` image, a `url(data:` in a style sheet and a link to a missing drafts path among the samples |
| `imports.test.ts` | the player and screen entries never reach `stage.ts`, `night.ts`, `fix.ts`, `count.ts`, `seat.ts` or `host-text.ts` by static import; nothing under `src/lib/drafts/` imports `src/scripts/`; no entry but the player's has a dynamic import, and the player's only one is the demo |
| `sources.test.ts` | no `innerHTML` and its kin outside `dom.ts`; no token in a `console` call; `raw()` is called only with string literals |
| `demo-night.test.ts` | the invented night stages, and a new ranking moves the seat |
| `tests/drafts/server-cache.test.ts` | section 13.1 |

**Fixtures.** `tests/drafts/client/night.ts` plays scripted nights through the real route handlers in process (the `world()` helper, a fixed clock, seeded bytes) and returns snapshots for each moment and viewer: stranger, player, contested player, host. `src/lib/drafts/client/fixtures/night.json` is the recorded copy, 22 labeled moments: lobby, rankings in, seated, round 1 open, a dispute, a drop, round 3 done, finished, closed, frozen, a one-Cube lobby, 12 players with 1 Cube before seats and seated, 12 players with 3 Cubes before seats and seated, a 3-pod flight in play and finished, a contested hold in the lobby and in round 1, a latecomer waiting, and a found seat plan, fresh and stale. `fixtures.ts` exports them as `MOMENTS`, with `moment(name)` to take one by name (it throws on a name that was never recorded). It also exports `poison(snapshot)`, which swaps every string leaf for markup-like text, `poisonNames(snapshot)`, which poisons only the strings a person typed so every view still takes its usual branch, and `poisonText(text)` with `POISON_MARK` for one string. The same file feeds the render tests, the hostile-string tests, the rendered-text house-style check and the gallery page. If the contract changes, `fixtures.test.ts` fails first.

### 12.2 The build check

`scripts/drafts-pages-check.mjs` runs at the end of `npm run build`, after `check-seo.mjs`, and also alone: `node scripts/drafts-pages-check.mjs [dist]`. In a worktree `npm run build` first tries to fetch the vendor apps and an early failure in that chain would skip the check, so the local command is `npx astro build && node scripts/drafts-pages-check.mjs`. Its pure functions are tested in Node. For every HTML file under `dist/cube-commonwealth/lineup/` it fails on:

- any `<script>` without `src`, other than a JSON data block
- any `on...=` attribute or `javascript:` URL
- any script from another host, except Turnstile's `api.js` on `new/`
- any GA4 id, `gtag`, `/ott.js`, consent markup or newsletter form
- a script total over the budgets in section 11.2, counted as that section says
- `data:` in any `src`, `href` or `srcset`, and `url(data:` in any style sheet or inline `<style>` the page loads
- a link to a path under `/cube-commonwealth/lineup/` that is not a built file
- a dynamic import in any entry but the player's, or more than one there

It also reads `dist/_headers`, simulates the matching (splat, exact, detach) and fails unless each drafts page ends with exactly one policy equal to the expected text.

### 12.3 Local end to end

Functions do not run under plain `astro dev`. Two loops, both verified on this Mac:

- **Fast loop:** `astro dev` on port 4321 with `wrangler pages dev --proxy 4321 --port 8789` in front. One origin serves hot-reloading pages and the real Functions with the local databases. `_headers` is not applied here, and one font request may answer 403 through the proxy; pages still render.
- **Built site:** `wrangler pages dev dist` on port 8788, which applies `_headers`.

A full build takes about 22 minutes here, and in a worktree it logs an error for `/rpg-demo-library/` because the vendor submodules are not checked out; `dist` is still written. So page work is checked on 8789, and one full build per milestone checks the policy on 8788. Only Cloudflare builds on a push; the GitHub workflow runs `npm test` and nothing else, and a red test does not stop a deploy. A failed build check does fail that deploy, so anything that must gate a deploy belongs in the build check, not only in a test. The local drafts database, the site database and `.dev.vars` are set up as `SETUP.md` step 13 says.

1. `scripts/drafts-local-night.mjs` (Node built-ins only) plays a practice night through the local API over real HTTP with real cookies and prints a host link and a player link. Flags pick the size and the stopping point, for example `--players 8 --cubes 3 --until round-2`. It refuses any address that is not localhost and only ever makes practice drafts. Key-mode creates are limited to 10 an hour per address and every local request counts under one subject, so the script takes `--reuse <host link>` to carry on with a practice draft that exists, and its help and `SETUP.md` step 13 print the one local reset: `npx wrangler d1 execute ludarium-drafts --local --command "DELETE FROM draft_limits"`. That command is never run with `--remote`.
2. Open the host link in Chrome and the player link in a second profile or a private window. Chrome keeps the `__Host-` cookie on `http://localhost`; older Safari may not.
3. Walk the list: join by link and by typed code; "That's me" from a second profile, then confirm it as host; rank and reload; seat everyone with a join landing in between; the reveal; start the clock; pair; send results from both sides; make a dispute and settle it; drop; finish; close.
4. One person, one phone: a practice draft, "Fill with 7 test players", seat everyone, "Play this round for me" three times, finish, close.
5. Pull the network in devtools while sending a result: "Not sent yet" shows, and the result sends by itself on return, once.
6. Stop on the first console error.
7. On 8788: `curl -sI` each drafts page for one policy; open each page with devtools and see no policy report; create a draft with the Turnstile test key.

Each pull request carries screenshots of every changed screen from the gallery, in light and dark at 360 px, and a ten-step phone script built on the practice tools.

### 12.4 Real devices (before the first real night)

| Check | iPhone Safari | iPhone installed (M3) | Chrome on iPhone | Android Chrome | Samsung Internet | A link opened inside Discord |
| --- | --- | --- | --- | --- | --- | --- |
| Scan the QR from a phone at 40 to 80 cm in a dim room | yes | not applicable | yes | yes | yes | not applicable |
| The address bar holds no key after load | yes | not applicable | yes | yes | yes | yes |
| Scan to joined under 15 s | yes | not applicable | yes | yes | yes | yes |
| Reload and a visit next day keep the player in | yes | yes | yes | yes | yes | yes |
| Rank with one thumb; saved after sleep | yes | yes | yes | yes | yes | yes |
| A result in two taps; airplane mode shows "Not sent yet", then it sends once | yes | yes | yes | yes | yes | yes |
| The clock against a reference, after 2 minutes asleep | yes | yes | yes | yes | yes | yes |
| Keep screen on, also in Low Power Mode | yes | yes | yes | yes | yes | yes |
| Install; the cookie comes along; the code box brings the player back | yes | yes | not applicable | yes | yes | not applicable |
| The keyboard does not cover the code box or the score pad | yes | yes | yes | yes | yes | yes |

Also: a second phone re-attaches and the host confirms it in one tap; two hosts act at once (one sets a result while a player reports in the same pod, and the fix lands after one quiet resend); fire while someone joins; the console left open across a deploy, then used; VoiceOver and TalkBack through join, rank and report; keyboard only on a laptop with 4 practice pods; 360 px; 200 percent text in Safari; dark mode. In M3: print from a laptop and a phone; the big screen QR from 2 to 4 m; the screen link after a new code; the host link gone from a Safari tab after a week without a visit (to confirm the warning is fair). Also on iPhone while `installable` is false: Add to Home Screen from the Share sheet, then join by code in that app.

## 13. Milestones

### 13.1 M0: server prep (lane S, merges before any page polls a deployed database)

Kept as small as it can be, since the routes are live in production.

- **`src/lib/drafts/codes.ts`:** add `newToken(random)`, `newActionId(random)` and `isSlug(value)`. Pages and tests then share one maker.
- **The snapshot cache** (`DATA-AND-API.md` decision 13). It changes no answer.
  - Anonymous and player GETs first read a small head batch: the draft row with its version, the marker, and the viewer's private rows.
  - The public part is then looked up in the Cache API under slug, version and effective status. The key is a GET request on the site's own origin at `/api/drafts/_cache/v1/<slug>/<version>/<status>`. The `v1` is the shape of an entry: raise it when `PublicView` changes shape, so entries from an older deploy all miss.
  - An entry's body is `{ slug, version, view }`, where `view` is the public part built field by field from its seven parts (`draft`, `cubes`, `players`, `flights`, `pods`, `standings`, `standingsFinal`). It is stored with a life of one hour (`max-age=3600`). Nothing removes it sooner: a new version has a new key.
  - A hit counts only if the cached entry carries `X-Drafts-Cache: 1` and its body names the same slug and version, beside the view and inside it. The header is a marker on the cached entry; the page sends nothing to steer the cache. `readPublic` returns only the seven public parts, in the order a whole read gives them, so an extra key on an entry never reaches an answer. Anything else is a miss: no cache, no entry, a broken or forged entry, or a cache that throws.
  - On a miss the route runs today's one-batch read for the whole answer and stores only the public part.
  - One public part is never stored: a draft past its effective close (closed or frozen by the clock) with a stored pod timer still running. The effective close stops that timer at the moment of the read, so the time left is different a second later.
  - Host requests skip the cache. Private parts are never cached. Every answer stays `no-store`.
  - Tests: a hit and a miss give byte-equal answers; a new version misses; an effective close misses; no private field is ever in a cached body; a forged cache entry without the header is ignored; a marked entry padded with private and extra keys answers the same bytes as no cache, and `readPublic` returns exactly the seven parts.
- **`DRAFT_MESSAGES.name`:** say what `cleanHandle` really allows (letters, digits, spaces and `. _ ' -`).
- **`tests/drafts/house-rules.test.ts`:** the new folders and the `.astro` text scan. This one edit lands after step 0, since the test fails on a folder with no file (section 12.1). The rest of M0 does not wait.

Not in M0: any change to `FRAGMENT_KEYS`, moving helpers out of `engine-io.ts`, or a new refusal for timer taps. Those wait for M2, with the pages that need them.

### 13.2 M1: a weekly pickup night, end to end

Done when, on the built site and on a reviewable address, a host starts a draft with 3 Cubes; 8 phones join by QR or code; they rank; the host seats everyone; players see seats and reasons; the host runs the draft clock, pairs round 1, and players send results; one dispute is settled; rounds 2 and 3 run; standings show; the pod is finished and the draft closed. The same passes with 14 players at 2 pods, with event standings and "Pair round 2 at 2 pods". One person can also run the whole night alone with the practice tools.

In M1:

- **Player:** home with the demo, join by QR and by code, "That's me", switch, the contested banner, ranking, waiting, the seat reveal, the Pod tab, the Now card with every state, the clock, standings, Cubes, done, closed, frozen, gone, every error state, release, drop, watching, the "Host" chip, and "Someone else needs this phone".
- **Host:** start a draft, save the host link, the Now card and the attention list (with pods in different states and the shut-door item), Door (QR, code, shut and open, new code, show to scan, copy, add a player), the roster with Confirm, remove a phone, lock and unlock a name, enter a ranking for anyone, remove players, add and remove a Cube, the pod count, the seating preview and **Seat everyone** with its stale loop, a found seat plan, pods (rounds to play, pair one or every pod, the clock with the draft clock picker, results, clear, disputes, drop and bring back, take back a round, seat a latecomer, finish and reopen), close with its warning, show and forget the host link, the dead-link screen, the practice tools.
- **Why the undo controls are in M1:** one wrong tap on "That's me", Drop, Pair round or Finish pod must not end a pilot night (fixed decision 7). Each is one body builder, one `POLICY` row and the generic confirm sheet.
- **Platform:** the layout, the policy, the build check, the QR encoder, the sync engine with the outbox, the fixtures and the gallery, M0, the privacy line (merged when the owner approves the words). The manifest, the icon endpoints and `icon.ts` wait for M3.

M1 has two gates, because real phones need HTTPS (the `__Host-` cookie is Secure) and previews have no drafts database.

- **Merge gate:** `npm test` passes with the night test; the build check passes on `dist`; the preview shows one policy per page and no inline script (section 13.5); the gallery is reviewed in light and dark; the local list of section 12.3 runs clean on localhost in Chrome; the same-origin review is done. The pages then ship to production unlinked, `noindex` and out of the sitemap.
- **Acceptance gate, after the merge and before any real night:** the iPhone Safari and Android Chrome columns of the device table pass on a production practice draft, run by the owner or with the owner present. If the owner adds the preview database first (`SETUP.md` step 12, question 5), the phone columns can run on a preview before the merge instead.

Known limits of an M1 pilot night, to tell the host: there is no co-host link and no rescue yet, so a host should use "Show my host link" to put the link on a second device before the night; a leaked code is answered with "New code"; a mistyped added name is fixed by removing and adding again. After **Seat everyone**, seats and Cubes cannot be changed and a player cannot be moved to another pod, so check the preview first. A draft made by mistake cannot be deleted yet; leave it and start another (it closes on its own). One phone holds one player (section 3.17).

### 13.3 M2: hosts can fix anything

Every host action in the contract is reachable: rename; slate, placed and featured players; plan seats, the review with the engine tools, all nine seat edits, the fewer-avoids slate; take out, move, change a pod's Cube with the swap, re-pair, seat order; co-host links with a QR, turn a link off, rescue (the take-over form on the host page, section 4.7); settings, delete; flags and the activity list; the fix window in full; every 409 flow with two hosts acting at once. For players: change my name, leave. Back closes sheets.

Small server changes that travel with M2: refuse timer actions on a finished pod; one shared lib helper for "take players who left out of the plan", used by fire and by the page; the "16 of 15 in line" wording (pass the staged player count, or reword with `ordinal`); a Cube swap with no spare Cube (an optional `swapWith: podId` on `set-pod-cube`, or `add-cube` let through after fire for a Cube that only `set-pod-cube` will use; pick one when M2 is planned); and the engine and shared sentences reworded to say pod, ranking and seat plan (`words.ts`, `STAGE_MESSAGES`, `CHECK_MESSAGES`, `EDIT_MESSAGES` and a few `DRAFT_MESSAGES`), with their tests and the error table in `DATA-AND-API.md` (question 19).

New files only, each with one owner (for example `render-host-plan.ts`, `render-host-fixes.ts`, `render-host-links.ts`); the M1 owner of `render-host.ts` adds the lines that join them.

**Built 2026-12-15.** What was decided on the way:

- **The Cube swap is `swapWith`** on `set-pod-cube`: one write, both pod stamps compared. `add-cube` after fire stays refused. The write turns on SQLite's deferred foreign key check for its batch. That is proven on the test stand-in only, so `SETUP.md` has one line to try a swap on a practice draft against the real database before the first real night.
- **The line wording uses `ordinal`** with no count beside it ("other players were ahead of you in line"), since a count goes out of date after a removal or a late seat.
- **Timer actions on a finished pod are refused** with 409 `finished`.
- **"Take players who left out of the plan"** is one shared helper, `seatingInFlight` in `fix.ts`, used by fire and by the page's review (`reviewPlan` in `host-plan.ts`).
- **The server sentences say pod, ranking and seat plan** (`words.ts`, `STAGE_MESSAGES`, `CHECK_MESSAGES`, `EDIT_MESSAGES`, a few `DRAFT_MESSAGES`), with their tests and the error table in `DATA-AND-API.md`. Question 19 is closed.
- **A refused write is never sent again by the page.** After 409 `stale` the host sees the latest draft and taps again. The one exception is M1's: a pod fix (section 6.5) is checked against the same pod on the latest draft and sent once more.
- **A re-pair preview is exact only for one new pair.** The server's seed is not in the snapshot, so for more players the sheet says "The pairs follow the Swiss rules. You see them after the tap." Pairs made by hand are always exact.
- **The host key is read at the tap** from its own input (`data-host-key`, no `data-field`) and is never copied into state, storage, a log or an address. A refusal is drawn in the form's own part, so the typed key is not wiped. After a take-over the new link's token goes into the store like a pasted link, and "Save your host link" opens.
- **A co-host link's token** lives in one variable only while its one-time sheet is open. With no sure answer no link is shown.
- **Not done in M2:** a red token for blocking checks (they use the alert tint), and a check of the swap on the real database (the `SETUP.md` line). Section 13.4 is unchanged.

### 13.4 M3: the room and the record, and install

The big screen with screen links and its typed-code start view; printed sheets; the owner's drafts page; the manifest endpoint, the icon endpoints and `icon.ts`, then install turned on once the owner has chosen the name and icon, with the hint and help; record polish for closed and frozen drafts; an accessibility pass with screen readers; the service worker decision from device checks; Trusted Types if wanted; the Web Analytics rule check. Then, on the owner's word and not before 2027-01-08: `DRAFTS_APP.listed` turns on, the hub card goes on `/cube-commonwealth/` beside Library and Events, the home view joins the sitemap and loses `noindex`, the `/drafts` redirect goes in, and the real-device list is run once more.

**Built 2026-12-21, except what needs the owner. Linked and listed 2026-12-22.** What was decided on the way:

- **Install is built, and on since 2026-12-21** (the owner's word, after the name and icon were chosen). The manifest, the four icons, the hint and the help are all in. `DRAFTS_APP.installable` stayed false until then, because iPhone freezes the name and icon at install and questions 1 and 2 are not answered. Turning it on is one word. The build check fails a page that links the manifest while the switch is off, and fails one that does not once it is on.
- **Icons are drawn at build** by `@resvg/resvg-js` (already a dev dependency) from an SVG string made by `icon.ts`. All three choices (`cube-tile`, `lit-chair`, `mark`) are drawn, and `DRAFTS_APP.icon` picks one. The shapes come from `src/lib/brand.ts`; there is no text and nothing of Wizards'. The maskable and apple files are full Walnut squares with the art inside the 40 percent safe circle.
- **The manifest and icons are static files** under the drafts path, so the policy the path already has covers them and no header block was added. `start_url` has no query string. The head tags point at the drafts home path, not at the scope, so a wider scope later does not move them.
- **Install help is one sheet** opened from three places. The Me sheet row shows whenever the browser can be helped. The Done line and the home card also obey "Not now", which hides them for `INSTALL.hideDays`. Nothing shows on the join or door views, in the installed app, or in a browser with no way to add the page.
- **The screen link is never drawn.** Copy and Share build it at the tap from the door the console holds. "Open the big screen in a new window" is a plain `#d=<slug>` link; that window picks the door up from the host link in the same browser.
- **Printing is a view, not a tab:** `v=print`. It is drawn from the public view and the door alone (`publicOnly` in `render-host.ts`), so rankings, reasons, votes and notes cannot reach paper. Every sheet prints all pods with a page break per pod.
- **The door sign's short address** is `shortAddress(origin)`. `DRAFTS_APP.shortPath` is `/lineup` since 2026-12-22 (the owner's choice, question 4), so the sign prints `theludarium.com/lineup`; `public/_redirects` forwards it to the home view.
- **Record polish** is: a record head on the Pod and Standings tabs of a closed or frozen draft (title, date, counts, each pod's winner, the night's winner, the viewer's own line, "Hosts can still fix results until" on a closed draft), every round listed in the open on the Pod tab, and "Copy the link to this record" (the plain link).
- **The accessibility pass is held by a checker,** `a11yFaults` in `tests/drafts/client/a11y.ts`, run over every render on every recorded moment. It found one thing: six printed tables had no caption. They have one now, for screen readers only. The pass with VoiceOver and TalkBack on real phones stays with the owner (`SETUP.md` step 15.8).
- **No service worker** (section 8.2). **No Trusted Types.** Both wait on device checks.
- **Linked and listed on 2026-12-22, at the owner's word** ("You can link and index everything for this project"), which also lifted the wait to 2027-01-08 for this project. `DRAFTS_APP.listed` is true. The home view lost `noindex`, joined the sitemap and the site search (Play section), and has a search description of 154 characters. The hub has a Lineup card beside the Library and Events cards, in their pattern (no picture, as they have none). The events calendar has one line under "How it works" that points at the Lineup. `/play/` has one card for it under "Play in person"; the header menu does not, since it holds no other Cube Commonwealth tool. Every Lineup page's foot links back to the hub. Each of these reads `DRAFTS_APP.listed`, so one word turns them all off again. The host console, the start page, the gallery, the big screen and the owner's page keep `noindex` and stay out of the sitemap and the site search; the build check now fails a home view that is hidden or missing from the sitemap, and any other of these pages that is open.
- **Still not done, by order:** nothing from this list. The short address is done: `/lineup` forwards to the home view since 2026-12-22 (question 4). The privacy line is done: the owner approved the words on 2026-12-22 and the block is live (section 10.4). The Web Analytics rule is a dashboard check (question 6).

### 13.5 How the owner reviews before anything is linked

Branch previews have no drafts database, so every drafts route there answers 503 `not-set-up`. Before the review steps there is one early build gate. Right after step 0 and lane C's shells, and before the other lanes build on them, the branch is pushed with the build check in the chain. Cloudflare builds the preview; then `curl -sI` on each drafts page shows one policy (Turnstile only on `/new/`), and view source shows no inline script. The riskiest joins (Astro's script handling against the policy, and real `_headers` behavior) are then proven in the first hour, not the last. From that push on, a failed check fails the branch's deploys, which is intended.

Then three review steps, in order:

1. **Every pull request preview: the gallery and the demo.** `/cube-commonwealth/lineup/gallery/` draws every screen from recorded snapshots, in light and dark, at phone width, with no database. The home demo runs the real engine in the browser. Both work on previews today. The real preview address is in the pull request comment; the branch alias is cut at 28 characters.
2. **Recommended once: a preview database** (`docs/drafts/SETUP.md` step 12): `ludarium-drafts-preview` bound as `DRAFTS_DB` for Preview, with the `preview` marker and its own host key. About ten minutes in the dashboard. Then every preview runs whole practice nights over HTTPS, and its QR points at the preview because links are built from `location.origin`. For Turnstile, leave the secret unset under Preview, or pair the test site key with Cloudflare's test secret.
3. **The gate: production.** The plan was that after merge the pages are live but unlinked, `noindex` and out of the sitemap; since 2026-12-22 the home view is linked and listed at the owner's word, so this step runs on linked pages. The owner starts a practice draft with the real host key and runs a night alone with the practice tools, then with real phones. This is the M1 acceptance gate (section 13.2). Practice drafts are never counted and are deleted after they freeze.

Gates before the first real night: the privacy line is live; the Web Analytics rule is in place; `curl -sI` on production shows one policy per page; the device list passes; one rehearsal night has run on a practice draft.

## 14. The M1 file plan: one owner per file

Lanes can be merged for fewer builders, but no file ever has two owners. A need in someone else's file is a request to its owner. Two files every lane leans on, `model.ts` and `acts.ts`, belong to the orchestrator after step 0, and a new state field or act name goes through it. Labels do not: each render lane keeps its own.

**Step 0** is done by the orchestrator in one commit before any lane starts: `app.ts`, `acts.ts` and `model.ts` in full from section 15, and every other file below created with its exports stubbed and typed, so every lane compiles from the first minute. Each stub entry script keeps a real import of the shared core, so Astro does not inline it (section 7.2). Step 0 also makes the new folders, which the house-rules edit needs.

Folders: `src/lib/drafts/client/` holds pure code, tested in Node, with relative imports that end in `.ts` and `import type`. `src/scripts/drafts/` holds the browser glue (globals and listeners only) and may use `@/`. Nothing under `src/lib/drafts/` imports `src/scripts/` or `src/server/`.

| Lane | File | New or edit | Holds |
| --- | --- | --- | --- |
| A Core | `src/lib/drafts/client/app.ts` | new | `DRAFTS_APP`, `PAGES`, `API`, `TIMING`, `CSP`, `PRACTICE_NAMES` |
| Orchestrator | `src/lib/drafts/client/acts.ts` | new | the `data-act` names (`PLAYER_ACT`, `HOST_ACT`, `NEW_ACT`) and `SCORE_KEYS`; data, no markup |
| Orchestrator | `src/lib/drafts/client/model.ts` | new | types only: phases, UI state, the models render takes, `Settled` |
| A | `src/lib/drafts/client/route.ts` | new | read and write the fragment; build links; read a pasted link |
| A | `src/lib/drafts/client/store.ts` | new | host tokens, My drafts, the saved name, the door, the outbox tiers, prefs, the ping |
| A | `src/lib/drafts/client/html.ts` | new | the escaping template |
| A | `src/lib/drafts/client/clock.ts` | new | the offset, clock state, clock text |
| A | `src/lib/drafts/client/select.ts` | new | everything worked out from a snapshot for players and shared views |
| A | `src/lib/drafts/client/text.ts` | new | shared page words only: the shared codes and pod refusals, results, notices. No labels, and no staging or seat-edit words. |
| A | `tests/drafts/client/route.test.ts`, `store.test.ts`, `html.test.ts`, `clock.test.ts`, `select.test.ts`, `text.test.ts` | new | section 12.1 |
| B Sync | `src/lib/drafts/client/actions.ts` | new | `sealPlayer`, `sealHost`, `POLICY`, one body builder per action |
| B | `src/lib/drafts/client/diff.ts` | new | `podFixMark`, `changedSince`, `announce` |
| B | `src/lib/drafts/client/sync.ts` | new | the pure machine and `toOutcome` |
| B | `src/lib/drafts/client/runner.ts` | new | the effect runner and the session object, on injected `fetch`, timers, clock, ids and store; loads in Node |
| B | `src/scripts/drafts/net.ts` | new | binds `window` globals to the runner; the visibility, online, pagehide and storage listeners |
| B | `tests/drafts/client/night.ts` | new | scripted nights through the real routes |
| B | `src/lib/drafts/client/fixtures/night.json`, `src/lib/drafts/client/fixtures.ts`, `tests/drafts/client/fixtures.test.ts` | new | the recorded moments, `MOMENTS`, `poison()` |
| B | `tests/drafts/client/actions.test.ts`, `diff.test.ts`, `sync.test.ts`, `runner.test.ts`, `client-flow.test.ts` | new | |
| B | `scripts/drafts-local-night.mjs` | new | the local practice night |
| C Shell | `src/layouts/DraftsLayout.astro` | new | props `title`, `description`, `page`, and the optional `humanCheck` (`{ siteKey, preview }`, which the create shell fills; it becomes `data-site-key` and `data-preview` on the root element); head tags for `check-seo` (title, description, canonical, the default `og:image`, robots), theme metas, the bar, one `<h1>`, the notice, legal links; no Header, Footer, ConsentBanner, `/ott.js`, form or inline script |
| C | `src/components/drafts/DraftsBar.astro`, `src/components/drafts/FanContentNotice.astro` | new | markup only |
| C | `src/styles/drafts/base.css` | new | `.dr-` layout, chips, sheets, tabs, banners, fields, the status line |
| C | `public/cube-commonwealth/lineup/boot.js` | new | theme and first-paint classes; no imports, under 1 KB |
| C | `public/_headers` | edit | the three rules in section 7.2 |
| C | `src/pages/cube-commonwealth/lineup/index.astro`, `host/index.astro`, `new/index.astro`, `gallery/index.astro` | new | the shells: one static h1, the root element with `data-part` slots, a noscript line, the style imports, one script that imports its entry. The gallery shell brings its own frame parts plus `controls` (the pickers) and `extras` (the intro line, the QR check and the home link, below the frame); its "Extra" picker draws the screens no snapshot carries: a save-data phone, a refused field, the unranked filter, and the no-link host screen. The home shell also holds the static hero, with the picture from `podTable` run at build time on lane I's `demo-night.ts` data. |
| C | `astro.config.mjs` | edit | `NOT_IN_SITEMAP` |
| C | `scripts/drafts-pages-check.mjs`, `package.json` | new, edit | the build check and its place in the chain |
| C | `tests/drafts/client/headers.test.ts`, `pages-check.test.ts`, `imports.test.ts`, `sources.test.ts` | new | |
| C | `src/pages/privacy/index.astro` | edit | section 10.4, after the owner approves the words |
| D Player views | `src/lib/drafts/client/render-pod.ts` | new | the table picture, seat list, pairings, standings, clock face, Cube card, score pad, ranking editor; shared with host, gallery and screen |
| D | `src/lib/drafts/client/render-player.ts` | new | every player view, and its own labels (`PLAYER_LABEL`, declared `as const`) |
| D | `src/styles/drafts/pod.css`, `src/styles/drafts/player.css` | new | `.dr-pod-`, `.dr-p-` |
| D | `tests/drafts/client/render-pod.test.ts`, `render-player.test.ts` | new | |
| E Player controller | `src/scripts/drafts/dom.ts` | new | the painter, acts, sheets, the ticker, live regions, wake lock, copy and share |
| E | `src/scripts/drafts/player.ts` | new | the player page entry and controller |
| E | `src/scripts/drafts/gallery.ts` | new | the gallery entry: a moment picker, a viewer picker, a theme switch, both renders, the QR check |
| F Host views | `src/lib/drafts/client/host-engine.ts` | new | the open preview (M1); plan review (M2) |
| F | `src/lib/drafts/client/host-now.ts` | new | `hostNow`, `attention` |
| F | `src/lib/drafts/client/practice.ts` | new | the practice lists |
| F | `src/lib/drafts/client/host-text.ts` | new | `hostMessageFor`: wraps `messageFor` and adds `STAGE_MESSAGES`, `EDIT_MESSAGES` and `CHECK_MESSAGES` words; imported only by `render-host.ts` and `host.ts` |
| F | `src/lib/drafts/client/render-host.ts`, `src/lib/drafts/client/render-new.ts` | new | every host view; the create form and the save-your-link step; their own labels (`HOST_LABEL`, `NEW_LABEL`, `as const`) |
| F | `src/styles/drafts/host.css` | new | `.dr-h-`, `.dr-n-` |
| F | `tests/drafts/client/host-engine.test.ts`, `host-now.test.ts`, `practice.test.ts`, `host-text.test.ts`, `render-host.test.ts`, `render-new.test.ts` | new | |
| G Host controllers | `src/scripts/drafts/host.ts`, `src/scripts/drafts/new.ts` | new | the host and create entries and controllers (Turnstile, the pending create) |
| H QR | `src/lib/drafts/client/qr.ts`, `tests/drafts/client/qr.test.ts`, `tests/drafts/client/qr-golden.json`, `tests/drafts/client/qr-golden.make.mjs` | new | section 9; the maker is run by hand and never by a test |
| I Demo | `src/lib/drafts/client/demo-night.ts`, `src/lib/drafts/client/render-demo.ts`, `src/scripts/drafts/demo.ts`, `src/styles/drafts/demo.css`, `tests/drafts/client/demo-night.test.ts` | new | the home demo, the one lazy chunk |
| S Server | `src/lib/drafts/codes.ts`, `tests/drafts/codes.test.ts` | edit | three new exports |
| S | `src/server/drafts/cache.ts`, `tests/drafts/server-cache.test.ts` | new | |
| S | `src/server/drafts/view.ts`, `functions/api/drafts/[slug].ts`, `src/lib/drafts/shared.ts` | edit | the cache path; one message |
| S | `tests/drafts/house-rules.test.ts` | edit | the new folders and the `.astro` text scan, after step 0 |
| Orchestrator | `docs/drafts/PAGES.md` (this file), `docs/drafts/SETUP.md`, `docs/drafts/DATA-AND-API.md`, `docs/drafts/SPEC.md`, `DECISIONS.md` | new, edit | the page spec, owner steps (the local limits reset in step 13), the cache note, the tab-storage sentence in section 3, three vendored apps, one decision entry |

Who imports whom:

- D, F and I import A, and F and I import `render-pod.ts`. Every lane may import `acts.ts` and `model.ts`; `actions.ts` reads `SCORE_KEYS` from `acts.ts`.
- C imports `demo-night.ts` and `render-pod.ts` at build time, for the hero only.
- Only `render-host.ts` and `host.ts` import `host-text.ts`.
- F imports H only through `render-host.ts` and `render-new.ts` (the QR card).
- E and G import A, B (`runner.ts` through `net.ts`), their own render module and `dom.ts`.
- `player.ts` loads `demo.ts` by dynamic import; nothing else does.
- `gallery.ts` imports `fixtures.ts`, `render-player.ts`, `render-host.ts` and `dom.ts`, and opens no session.
- `fixtures.ts` imports `night.json` with `with { type: 'json' }`, which Node 22 and Vite both accept. If either objects, the recorder writes a `.ts` file that exports the same object.

Order: step 0 first, then lane S and lane C's shells, the build check and the `_headers` rules, pushed at once for the early preview gate (section 13.5). Then A to I side by side against the stubs and the fixtures (B lands a first `night.json` early, since D and F test on it). Join-up: B with S, then E with D, then G with F and H, then the night test, the local run, and one full build.

The contract between a render module and its controller:

- Render returns named parts as safe HTML. The page shell holds the fixed outer slots (`top`, `banner`, `main`, `status`, `tabs` or `nav`, `sheet`). Render may return any set of part names; a part named with a dot, such as `join.form`, is a nested `data-part` element that the render for `main` (or `sheet`) places as an empty holder, and the painter fills and diffs each nested part by itself. A part is rewritten only when its string changed.
- A control carries `data-act` with a name from `acts.ts`, and its arguments in `data-id`, `data-cube`, `data-pod`, `data-round`, `data-player` or `data-value`.
- A field carries `data-field`. The controller copies its value into the UI state on `input`, so a repaint keeps what was typed. A field lives in a part that depends only on UI state, never on polled data: `home.code`, `home.paste` and `join.form` for players (the polled title and count are `join.head`), `door.add` for the host's add-a-player field (the QR and code are `door.qr`), and the whole create form. A replaced input drops the iPhone keyboard, so a render test holds this rule for every view with a `data-field`.
- A clock is `<time data-clock data-pod="...">`. Only the ticker writes into it.
- Score buttons carry a key such as `g:2:1`, `draw`, `id`, `concede:1` or `both-lose`. `SCORE_KEYS` in `acts.ts` maps each key to a `ResultInput`, in one place for both pads.
- Controllers hold no logic worth testing: a tap becomes a body through a builder in `actions.ts`, goes out through the session, and the answer comes back as state. The ranking delay and the choice of which ranking to draw are in `sync.ts` and `select.ts` for that reason.

### 14.1 The M2 files

M2 kept the rule: new files, one owner each, and the M1 owners add the joining lines. `model.ts` and `acts.ts` grew in step 0.

| Lane | File | New or edit | Holds |
| --- | --- | --- | --- |
| Step 0 | `model.ts`, `acts.ts`, `actions.ts`, `store.ts`, `host-text.ts`, the page shells | edit | the M2 sheets, form fields and model fields; 60 new host acts and 5 new player acts; the M2 body builders; `flagsHidden` and `hideFlag`; `HOST_PAGE_MESSAGES`; the five new style sheets |
| Server | `src/server/drafts/pods.ts`, `engine-io.ts`, `src/lib/drafts/words.ts`, `night.ts`, `fix.ts`, `validate.ts`, `shared.ts`, `types.ts` | edit | `swapWith`, the timer refusal on a finished pod, the shared "players who left" helper, the pod, ranking and seat plan wording |
| Plan | `src/lib/drafts/client/host-plan.ts` | new | `planExtras`, `reviewPlan`, `seatTools`, `tableTools`, `moveCheckFor`, `planKeptKey`, `locksWith`, `locksWithout`, `addEdits`, `planChanges`, `lineupTry`, and `planModel`, the one call that fills the plan fields of the host model for the controller, the gallery and the tests |
| Plan | `src/lib/drafts/client/render-host-plan.ts`, `src/styles/drafts/host-plan.css` | new | the review card, the vote chart, the slate, place, seat, seat-move and table sheets, the fire sheet's extras |
| Fixes | `src/lib/drafts/client/host-fixes.ts` | new | the re-pair draft and its preview, seat order, Cube choices, move targets, what a pod still allows |
| Fixes | `src/lib/drafts/client/render-host-fixes.ts`, `src/styles/drafts/host-fixes.css` | new | the seat row tools, the Fix menu's tools, the pod-cube, move, re-pair, seat order and rename sheets, the rename form |
| Links | `src/lib/drafts/client/host-links.ts` | new | link room, who a revoke reaches, the close choices, the settings check, `canDelete`, `rescueRefusal` |
| Links | `src/lib/drafts/client/render-host-links.ts`, `src/styles/drafts/host-links.css` | new | the links and settings sections, the co-host, new-link, revoke, settings and save-link sheets, the take-over cards and their three parts |
| Log and player | `src/lib/drafts/client/host-log.ts`, `render-host-log.ts`, `src/styles/drafts/host-log.css` | new | log lines in words, the flag items, the trouble item, the activity section, the fix window card |
| Log and player | `src/lib/drafts/client/render-player-me.ts`, `src/styles/drafts/player-me.css` | new | Change my name, Leave the draft, the quiet link to the host page |
| Shared | `src/lib/drafts/client/render-host-kit.ts` | new | the small markup helpers the M2 render files share |
| Join | `render-host.ts`, `render-player.ts`, `host-now.ts`, `src/scripts/drafts/host.ts`, `player.ts`, `gallery.ts` | edit | the lines that reach each new view; a handler for every new act; the gallery's new sheets and extras |
| Join | `tests/drafts/client/night.ts`, `fixtures/night.json` | edit | the M2 night: moments `two-hosts`, `plan-edited` and `flagged` |
| Join | `tests/drafts/client/room.ts` | new | the room both client-flow tests play in (moved out of `client-flow.test.ts`) |
| Join | `tests/drafts/client/client-flow-m2.test.ts` | new | one night with every M2 host action through the real sessions and routes, with two hosts acting at once for each 409 flow, a link turned off under a co-host, the take-over, and a delete seen from two hosts |

New nested parts: `sheet.form` (the fields of the rename, co-host and settings sheets), `lost.rescue` (the take-over form's code and label fields and every refusal line), `lost.key` (the host key field, one constant string) and `lost.take` (the door code box on the screen with no draft) on the host page; `me.rename` on the player page. Each depends on UI state only. `render-host.ts` fills one only while its holder is drawn.

### 14.2 The M3 files

M3 kept the rule again: new files with one owner each, shared names in a step 0, and a join step for the lines in the M1 and M2 files.

| Lane | File | New or edit | Holds |
| --- | --- | --- | --- |
| Step 0 | `app.ts`, `acts.ts`, `store.ts`, `route.ts`, `model.ts`, `src/scripts/drafts/dom.ts` | edit | `IconName`, the new `DRAFTS_APP` fields, `INSTALL`, `SCREEN`; 4 player acts, 7 host acts, `SCREEN_ACT`; `ScreenDoor` and its three store methods; `draftLink`, `shortAddress`; the `install` and `screen-link` sheets, `HostUi.print`, `ScreenModel`; `onAct` for any act table |
| Server | `tests/drafts/server-screen.test.ts`, `DATA-AND-API.md`, `SETUP.md` | new, edit | no route changed; the test holds what the screen and the owner page lean on |
| Screen | `src/lib/drafts/client/screen-model.ts` | new | the scene, the panels and their pages, the door to draw, "Updated 6 s ago", when the chime rings |
| Screen | `src/lib/drafts/client/render-screen.ts`, `src/styles/drafts/screen.css` | new | every scene of the big screen and its three nested parts |
| Screen | `src/scripts/drafts/screen.ts`, `chime.ts`, `src/pages/cube-commonwealth/lineup/screen/index.astro` | new | the entry (no outbox, no dynamic import), the two-note chime, the shell |
| Print | `src/lib/drafts/client/render-print.ts`, `src/styles/drafts/print.css` | new | the six sheets, the picker, the paper rules |
| Print | `src/lib/drafts/client/render-host-room.ts` | new | the Door and More rows, the big screen link sheet |
| Owner | `src/lib/drafts/client/render-owner.ts`, `src/scripts/drafts-owner.ts`, `src/pages/cube-commonwealth/where-we-play/admin/drafts.astro` | new | the owner's drafts page |
| Install | `src/lib/drafts/client/icon.ts`, `manifest.ts`, `install.ts`, `render-install.ts`, `src/scripts/drafts/install.ts`, `src/styles/drafts/install.css` | new | the three icons, the manifest and its check, which help a browser gets, the hint and the help, the kept install event |
| Install | `src/pages/cube-commonwealth/lineup/manifest.webmanifest.ts`, `_icon.ts`, `icon-192.png.ts`, `icon-512.png.ts`, `icon-maskable-512.png.ts`, `apple-touch-icon.png.ts` | new | the build-time endpoints |
| Record | `src/lib/drafts/client/render-record.ts`, `src/styles/drafts/record.css` | new | the record head, the round history |
| Record | `tests/drafts/client/a11y.ts`, `a11y.test.ts` | new | the markup checker and the pass over every render |
| Join | `render-host.ts`, `render-player.ts`, `src/scripts/drafts/host.ts`, `player.ts`, `gallery.ts` | edit | the print view, the room rows and the screen-link sheet; the install rows, the record head and history; a handler for every new act; the gallery's five new viewers |
| Join | `src/layouts/DraftsLayout.astro`, `public/cube-commonwealth/lineup/boot.js`, the host, player and gallery shells, `src/styles/drafts/base.css` | edit | the dark screen with no flash, the manifest and icon links behind the switch, the new style sheets, the gallery's wide frame |
| Join | `scripts/drafts-pages-check.mjs`, `astro.config.mjs` | edit | `pngSize`, `scanInstall`, `scanInstallLinks`; the owner page out of the sitemap |
| Join | `render-print.ts` | edit | captions on six printed tables, found by the checker |
| Review | `src/lib/drafts/pod-read.ts` | new | `MAX_ROUNDS`, `MAX_POD_PLAYERS`, `POD_MESSAGES` and `readResult`, moved out of `pod.ts` (which exports them again) so the player, screen and create pages carry no pod engine |
| Review | `src/lib/drafts/client/render-bits.ts` | new | `ownerLine` and `qrCard`, moved out of `render-pod.ts` (which exports them again) so the create page carries no shared views |
| Listed | `app.ts`, `src/layouts/DraftsLayout.astro`, `src/pages/cube-commonwealth/lineup/index.astro`, `astro.config.mjs`, `scripts/drafts-pages-check.mjs` | edit | `listed` on (2026-12-22); the search mark on the main area and the hub link in the foot; the home description; the home view out of `NOT_IN_SITEMAP`; `OWNER_PAGE`, `scanSitemapHome` and the search-mark faults |
| Listed | `src/pages/cube-commonwealth/index.astro`, `src/pages/cube-commonwealth/events/index.astro`, `src/styles/calendar.css`, `src/pages/play/index.astro` | edit | the hub card, the line under "How it works", the Play card |
| Review | `screen-model.ts`, `render-screen.ts`, `screen.ts`, `screen.css`, `render-record.ts`, `sync.ts`, `app.ts`, `acts.ts`, `model.ts`, `render-host.ts`, `host.ts`, `gallery.ts` | edit | the review fixes listed in section 10.1 and below |

New nested parts: `screen.door`, `screen.code` and `screen.fresh` on the big screen; `home.install` on the player page. A new shell id must be added to `SHELL_IDS` in `tests/drafts/client/a11y.ts`.

The gallery draws all of it with no database: pick "Big screen" (each door state; rooms of 1, 4 and 9 pods), "Printed sheets", "Install help", "App icons" or "The owner's drafts page" under "Who is looking". Its door, its owner list and its errors are invented.

## 15. Interfaces

Frozen in step 0. `PlayerId`, `CubeId`, `Round`, `Match`, `MatchResult`, `ResultInput`, `StandingRow`, `SeatRow`, `ReasonFacts`, `Names`, `StageResult` and `PodNotice` come from `types.ts`; `Snapshot`, `PublicView`, `PodView`, `TimerView`, `HostFlightView`, `PlayerAction`, `HostAction`, `CreateBody`, `RescueBody`, `WriteAnswer`, `ErrorAnswer` and `DraftStatus` from `shared.ts`; `PublicCube` from `src/lib/cube-library.ts`.

```ts
// src/lib/drafts/client/app.ts
export const DRAFTS_APP = {
  name: 'The Ludarium Lineup',         // the owner chose it on 2026-12-21
  shortName: 'Lineup',                 // the Home Screen label
  icon: 'felt-seat',                   // chosen 2026-12-21: 'cube-tile' | 'lit-chair' | 'felt-seat' | 'mark'
  scope: '/cube-commonwealth/lineup/', // owner question 3
  id: '/cube-commonwealth/lineup/',
  startUrl: '/cube-commonwealth/lineup/',
  installable: true,                   // the manifest link and the install hint; on since 2026-12-21
  listed: true,                        // indexing of the home view, the sitemap, site search and the cards that link here; on since 2026-12-22
} as const;
export const PAGES = { home: '/cube-commonwealth/lineup/', host: '/cube-commonwealth/lineup/host/', create: '/cube-commonwealth/lineup/new/', screen: '/cube-commonwealth/lineup/screen/', gallery: '/cube-commonwealth/lineup/gallery/' } as const;
export const API = { drafts: '/api/drafts', cubes: '/api/cubes' } as const;
export const TIMING = {
  pollTimeoutMs: 8_000, requestMs: 12_000, restMs: 60_000, doorRefreshMs: 60_000,
  backoffMs: [1_000, 2_000, 4_000, 8_000, 15_000, 30_000], pollBackoffMs: [5_000, 10_000, 20_000, 30_000],
  ballotDelayMs: 1_200, autoRetryUnderMs: 90_000, clockJumpSlackMs: 250,
  tryForMs: { result: 600_000, join: 120_000, hostQuick: 20_000, host: 120_000 },
} as const;
export const CSP: { readonly pages: string; readonly create: string };
export const PRACTICE_NAMES: readonly string[];   // invented handles
export type PageKind = 'player' | 'host' | 'new' | 'screen';

// route.ts
export type Route = { slug: string | null; view: string | null; pod: string | null };
export type Secrets = { doorKey?: string; doorCode?: string; hostToken?: string };
export function readRoute(hash: string): { route: Route; secrets: Secrets };
export function routeHash(route: Route): string;                  // never holds a secret
export function joinLink(origin: string, slug: string, key: string): string;
export function hostLink(origin: string, slug: string, token: string): string;
export function screenLink(origin: string, slug: string, key: string, code: string): string;
export function readPasted(text: string, origin: string): { page: PageKind; hash: string } | null;

// store.ts
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type Door = { key: string } | { code: string };
export type MineEntry = { slug: string; title: string; handle: string | null; host: boolean; status: DraftStatus; seenAt: number };
export type StoredWrite = { id: string; route: 'player' | 'host' | 'create'; kind: string; body: Record<string, unknown>; label: string; bornAt: number; holdId: string | null };   // holdId: me.holdId at the tap, null for host and create writes
export type HostLinkEntry = { slug: string; title: string | null; status: DraftStatus | null; seenAt: number | null };   // one stored host link, joined with its My drafts entry; never a token
export type SetupPick = { libraryId: string; name: string; owner: string } | { name: string };                       // the same shape as NewPick
export type Setup = { title: string; minutes: number; picks: SetupPick[]; recent: SetupPick[] };                     // 'Use my last setup'; never the host key
export type Prefs = { wake: boolean; startTimer: boolean; draftMinutes: number; installHiddenUntil: number; seatSeen: string[] };
export type Store = {
  readonly lasting: boolean;                                      // false when localStorage is blocked
  hostToken(slug: string): string | null; setHostToken(slug: string, token: string): void; forgetHost(slug: string): void;
  hostSlugs(): string[];
  hostLinks(): HostLinkEntry[];                                   // every slug with a stored host token: seen entries newest first, then links with no My drafts entry
  mine(): MineEntry[]; remember(entry: MineEntry): void; forget(slug: string): void;
  savedName(): string | null; saveName(handle: string): void;
  door(slug: string): Door | null; setDoor(slug: string, door: Door): void; clearDoor(slug: string): void;
  outbox(slug: string, page: 'player' | 'host'): StoredWrite[]; setOutbox(slug: string, page: 'player' | 'host', writes: StoredWrite[]): void;   // the lasting tier
  pending(slug: string): StoredWrite | null; setPending(slug: string, write: StoredWrite | null): void;                      // the tab tier: join, reattach
  creating(): StoredWrite | null; setCreating(write: StoredWrite | null): void;                                             // the tab tier: create, no key
  prefs(): Prefs; setPrefs(prefs: Prefs): void;
  setup(): Setup | null; setSetup(setup: Setup | null): void;     // checked on read and on write: bad picks dropped, picks capped at DRAFT_LIMITS.cubes, recent is Library picks only, each id once, at most KEEP.recent (12); null removes the key
  hasSetup(): boolean;                                            // a saved title or at least one saved pick
  ping(slug: string): void;
};
export function openStore(local: StorageLike | null, session: StorageLike | null, now: () => number): Store;
// KEYS names every storage key (KEYS.setup is 'ludarium.drafts.setup'); KEEP holds the caps (mine 20, recordDays 60, outbox 40, seatSeen 40, recent 12).

// html.ts
export type Safe = { readonly html: string };
export function html(strings: TemplateStringsArray, ...values: unknown[]): Safe;   // escapes every value that is not Safe; joins arrays; drops null, undefined and false
export function raw(trusted: string): Safe;                                        // only for string literals written in this repo
export function plain(safe: Safe): string;                                         // test helper: tags off

// clock.ts
export type Sample = { offsetMs: number; rttMs: number };
export function addSample(kept: readonly Sample[], next: { sentAt: number; gotAt: number; now: unknown }): Sample[];   // keeps 8; starts over on a clock jump; a now that does not parse changes nothing
export function offsetOf(kept: readonly Sample[]): number;                         // the shortest round trip wins; 0 with none
export type ClockNow = { state: 'idle' | 'running' | 'paused' | 'time'; leftMs: number; round: number; lastMinute: boolean };
export function clockNow(timer: TimerView, offsetMs: number, deviceNow: number): ClockNow;
export function clockText(leftMs: number): string;                                 // '49:07', '1:02:15'

// select.ts
export function namesOf(view: PublicView): Names;       // an id that is gone reads 'a removed player' or 'a removed Cube'
export function playerPhase(input: { slug: string | null; snapshot: Snapshot | null; trouble: Trouble | null; door: Door | null; watching: boolean }): PlayerPhase;   // order: section 3.1
export function ballotShown(me: Snapshot['me'], local: PlayerUi['ballot'], pending: readonly Pending[]): { ranking: CubeId[]; avoid: CubeId[]; source: 'local' | 'server'; hostAlso: boolean };   // section 3.5
export function mySeat(snapshot: Snapshot): { pod: PodView; seat: number; before: PlayerId | null; after: PlayerId | null; row: SeatRow | null; facts: ReasonFacts | null } | null;
export function myMatch(pod: PodView, playerId: PlayerId): { round: Round; match: Match | null; side: 'a' | 'b' | null; opponent: PlayerId | null; bye: boolean } | null;
export function roundFacts(pod: PodView): { latest: number; complete: boolean; reported: number; matches: number; disputes: number; next: number | null };
export function waitingPlayers(snapshot: Snapshot): PlayerId[];
export function standingsFor(view: PublicView, podId: string | null): { rows: readonly StandingRow[]; scope: 'pod' | 'event'; final: boolean };
export function fixWindowEnds(view: PublicView): number | null;                    // null while closedAt is null

// text.ts
export function messageFor(refusal: { error: string; from?: 'stage' | 'edit' | 'pod'; retryAfterMs?: number }, nowMs: number, extra?: Readonly<Record<string, Readonly<Record<string, string>>>>): string;
// Covers DRAFT_MESSAGES codes and from 'pod' (POD_MESSAGES) by itself, with page sentences in place of the shared ones section 1.3 lists.
// `extra` is keyed by `from`; without it a 'stage' or 'edit' refusal reads "That did not work. Ask a host." Players only ever receive pod refusals.
export function resultText(match: Match, names: Names): string;                    // 'Juniper won 2-1', 'Agreed draw', 'Okafor dropped. Juniper won.'
export function myResultText(match: Match, side: 'a' | 'b', names: Names): string;
export function noticeText(notice: PodNotice, names: Names, viewer: 'player' | 'host'): string;
export function timeText(ms: number): string;                                      // '9:41 pm' in the device's zone
// No shared LABEL object. Each render file declares its own labels `as const`, so a wrong key fails to compile.

// host-text.ts (lane F; host pages only)
export function hostMessageFor(refusal: { error: string; from?: 'stage' | 'edit' | 'pod'; retryAfterMs?: number }, nowMs: number): string;   // messageFor with { stage: STAGE_MESSAGES, edit: EDIT_MESSAGES } reworded per section 1.3
export function checkText(problem: { code: string }, names: Names): string;        // CHECK_MESSAGES plus names and pod numbers

// model.ts (types only)
export type Settled = { ok: true; answer: WriteAnswer } | { ok: false; status: number; error: string; from?: 'stage' | 'edit' | 'pod'; answer: ErrorAnswer | null; message: string } | { ok: false; status: 0; error: 'held' | 'discarded' | 'not-you'; message: string };   // 'not-you': dropped because the hold changed
export type Trouble = 'gone' | 'not-set-up' | 'preview' | 'unavailable';
export type Conn = 'ok' | 'reconnecting' | 'offline' | 'resting';
export type Net = { conn: Conn; lastGoodAt: number | null };
export type Pending = { id: string; kind: string; label: string; state: 'queued' | 'sending' | 'waiting' | 'held'; bornAt: number; retryAt: number | null; ask: boolean };
export type PlayerPhase =
  | { kind: 'home' } | { kind: 'opening' } | { kind: 'trouble'; why: Trouble } | { kind: 'join' } | { kind: 'door'; shut: boolean } | { kind: 'watch' }
  | { kind: 'rank'; flightId: string } | { kind: 'wait-seat' } | { kind: 'seat'; podId: string } | { kind: 'round'; podId: string; round: number }
  | { kind: 'between'; podId: string } | { kind: 'done'; podId: string } | { kind: 'record'; status: 'closed' | 'frozen' };
export type PlayerSheet = { kind: 'me' } | { kind: 'pick-name' } | { kind: 'clash'; playerId: PlayerId; handle: string } | { kind: 'other-player'; wanted: string; wantedId: PlayerId | null }
  | { kind: 'confirm-score'; key: string } | { kind: 'other-score' } | { kind: 'pad' } | { kind: 'drop'; askWon: boolean } | { kind: 'release' } | { kind: 'phone-help' } | { kind: 'held'; id: string };
export type PlayerField = 'code' | 'pasted' | 'handle';
export type PlayerUi = {
  tab: 'now' | 'pod' | 'standings' | 'cubes'; podId: string | null; eventStandings: boolean; sheet: PlayerSheet | null;
  code: string; handle: string; pasted: string; watching: boolean;
  ballot: { flightId: string; ranking: CubeId[]; avoid: CubeId[]; dirty: boolean; savedAt: number | null } | null;
  score: { more: boolean; won: number; lost: number; drawn: number };
  fieldError: string | null; note: string | null; clockChangedAt: number | null; wake: boolean;
  fieldErrorAt?: PlayerField | null;   // the field fieldError is about; set and cleared with it. Left out or null: render-player.ts falls back to its own rule
};
export type PlayerModel = { phase: PlayerPhase; snapshot: Snapshot | null; ui: PlayerUi; net: Net; pending: Pending[]; offsetMs: number; nowMs: number;
  savedName: string | null; mine: MineEntry[]; hostHere: boolean; standalone: boolean; library: ReadonlyMap<string, PublicCube> | null;
  saveData?: boolean;                  // the phone asks to save data; the controller reads it once at init
  origin?: string };                   // the page origin, from the controller at init
export type HostSheet = { kind: 'fire'; flightId: string; changed: Changed | null; staleCount: number } | { kind: 'result'; podId: string; round: number; playerId: PlayerId }
  | { kind: 'settle'; podId: string; round: number; playerId: PlayerId } | { kind: 'player'; playerId: PlayerId } | { kind: 'ballot'; playerId: PlayerId; flightId: string }
  | { kind: 'confirm'; act: HostAct; args: Record<string, string> } | { kind: 'drop'; podId: string; playerId: PlayerId; askWon: boolean } | { kind: 'draft-clock'; podIds: string[] } | { kind: 'close'; open: string[] }
  | { kind: 'link' } | { kind: 'scan' } | { kind: 'late'; playerId: PlayerId } | { kind: 'held'; id: string };
export type HostUi = {
  tab: 'now' | 'door' | 'players' | 'seats' | 'more'; podId: string | null; sheet: HostSheet | null;
  addName: string; cubeName: string; picked: PlayerId[]; ballot: { ranking: CubeId[]; avoid: CubeId[] } | null; startTimer: boolean;
  hidden: string[]; note: string | null; report: string[]; wake: boolean; linkState: 'none' | 'live' | 'dead';
  pasted?: string;                     // the paste box on the no-link and dead-link screens (data-field="pasted")
  pasteError?: string | null;          // the refusal line under that paste box
  unranked?: boolean;                  // the 'Show unranked' filter on the Players tab
};
export type HostModel = { snapshot: Snapshot | null; ui: HostUi; net: Net; pending: Pending[]; offsetMs: number; nowMs: number; origin: string;
  preview: Preview | null; lasting: boolean; library: ReadonlyMap<string, PublicCube> | null;
  hostLink?: string | null;            // this device's own host link, set only while the 'link' sheet is open, so the token is in no other paint
  hostLinks?: HostLinkEntry[] };       // 'Your host links on this device', from store.hostLinks(); never holds a token
// The optional fields above were added after step 0. They stay optional until every lane sets them.
export type NewPick = { libraryId: string; name: string; owner: string } | { name: string };
export type NewModel = { step: 'form' | 'sending' | 'save-link'; title: string; picks: NewPick[]; search: string; typed: string; minutes: number; practice: boolean;
  playing: boolean; handle: string; closesAt: string | null; saved: boolean; errors: Record<string, string>; link: string | null; slug: string | null;
  library: ReadonlyMap<string, PublicCube> | null; recent: NewPick[]; siteKey: string; preview: boolean; trouble: Trouble | null;
  create?: CreationMode };   // from GET /api/drafts; left out until it answers, and then the page asks for the key

// actions.ts (pure)
export type PlayerBody = PlayerAction extends infer A ? (A extends unknown ? Omit<A, 'actionId'> : never) : never;
export type HostBody = HostAction extends infer A ? (A extends unknown ? Omit<A, 'actionId' | 'seen'> : never) : never;
export type Ids = { actionId(): string; token(): string };
export type Policy = { tier: 'lasting' | 'tab' | 'memory'; tryFor: keyof typeof TIMING.tryForMs | 'never'; replaces: boolean; podFix: boolean; adds: boolean; askAfterReload: boolean; dropLate: boolean };   // dropLate: dropped when its tries run out, never held (cohost, delete)
export const POLICY: { readonly player: Readonly<Record<PlayerAction['action'], Policy>>; readonly host: Readonly<Record<HostAction['action'], Policy>> };
export function sealPlayer(body: PlayerBody, ids: Ids): PlayerAction;
export function sealHost(body: HostBody, seen: number, ids: Ids): HostAction;
export function joinBody(door: Door, handle: string, ids: Ids): PlayerBody;       // draws the deviceToken
export function reattachBody(door: Door, playerId: PlayerId, ids: Ids, opts?: { switch?: boolean }): PlayerBody;
export function ballotBody(flightId: string, ranking: readonly CubeId[], avoid: readonly CubeId[], stored: boolean): PlayerBody | null;   // null when there is nothing to send
export function reportBody(podId: string, round: number, key: string, extra?: { won: number; lost: number; drawn: number }): PlayerBody | null;   // through SCORE_KEYS (acts.ts) and readResult
export function agreeBody(podId: string, round: number, stored: MatchResult, side: 'a' | 'b'): PlayerBody | null;   // 'Agree': the stored result told again from this side; null for a double loss and for games that fit no match
export function createBody(model: NewModel, hostKey: string, turnstileToken: string | null, ids: Ids): CreateBody;      // draws the ids once
export function withCreateSecrets(stored: StoredWrite, hostKey: string, turnstileToken: string | null): CreateBody;     // a resend: same ids, fresh secrets
// plus one small builder per M1 host action: doorBody, addPlayerBody, setBallotBody, removePlayersBody, confirmHoldBody, removeHoldBody,
// lockPlayerBody, addCubeBody, removeCubeBody, setFlightBody (podCount only in M1), fireBody, unstageBody, setRoundsBody, startRoundBody,
// timerBody, setResultBody, dropBody, reinstateBody, undoRoundBody, addLateBody, finishPodBody, reopenPodBody, closeBody.
// And the player ones: releaseBody, playerDropBody.

// diff.ts (pure)
export type PodFix = { kind: 'match'; podId: string; round: number; playerId: PlayerId } | { kind: 'player'; podId: string; playerId: PlayerId }
  | { kind: 'late'; podId: string; playerId: PlayerId } | { kind: 'pod-cube'; podId: string };
export function podFixMark(snapshot: Snapshot, fix: PodFix): string;
export type Changed = { joined: PlayerId[]; left: PlayerId[]; reranked: PlayerId[] };
export function changedSince(before: Snapshot, after: Snapshot): Changed;
export function announce(prev: Snapshot | null, next: Snapshot, me: PlayerId | null): { polite: string[]; urgent: string[] };

// sync.ts (pure)
export type Outcome = { kind: 'ok'; body: unknown } | { kind: 'refused'; status: number; body: ErrorAnswer } | { kind: 'resting' } | { kind: 'net' };
export function toOutcome(status: number, drafts: boolean, body: unknown): Outcome;   // drafts: the answer carried X-Drafts: 1; status 0 is a failed fetch or a timeout
export type QueuedWrite = { id: string; route: 'player' | 'host'; kind: string; body: Record<string, unknown>; label: string; policy: Policy;
  holdId: string | null;                                   // player writes: me.holdId at the tap; dropped when the hold changes
  fix: PodFix | null; mark: string | null; spareIds: string[]; resends: number;   // pod fixes: up to 3 quiet resends, one spare id each
  bornAt: number; tries: number; nextAt: number; state: Pending['state']; ask: boolean;      // nextAt also holds the 1.2 s ranking delay
  orphan?: boolean };                                      // true when the write came back from storage, so nobody waits on its promise; its refusal is said aloud
export type SyncState = {
  slug: string; page: PageKind;
  snapshot: Snapshot | null; snapshotSentAt: number;
  hostPart: 'none' | 'live' | 'behind' | 'dead';
  trouble: Trouble | null; conn: Conn; misses: number; lastGoodAt: number | null;
  minPollMs: number; wakeAt: number | null; visible: boolean; doorWatch: boolean; stopped: boolean;
  busy: { get: 'version' | 'snapshot' | null; write: string | null };
  outbox: QueuedWrite[]; samples: Sample[]; staleFires: number;
  want: 'version' | 'snapshot' | null;                     // the GET to send as soon as none is out; a wanted snapshot is never downgraded to a poll
  getSentAt: number;                                       // when the last GET left, for the 2 second floor on polls
  doorAt: number | null;                                   // when the host's Door tab next fetches the snapshot
  selfLeft: boolean;                                       // this phone sent its own release or leave, so a null me is not a host's doing
};
export type SyncEvent =
  | { type: 'start' | 'visible' | 'hidden' | 'online' | 'timer' | 'ping'; at: number }
  | { type: 'answer'; of: 'version' | 'snapshot' | 'write'; id?: string; outcome: Outcome; sentAt: number; at: number }
  | { type: 'write'; at: number; write: QueuedWrite }
  | { type: 'send-now' | 'discard'; id: string; at: number }
  | { type: 'door-watch'; on: boolean; at: number } | { type: 'forget-host'; at: number };
export type SyncEffect =
  | { type: 'get'; what: 'version' | 'snapshot'; host: boolean } | { type: 'post'; id: string; keepalive: boolean }
  | { type: 'timer'; at: number } | { type: 'save'; what: 'outbox' | 'mine' | 'pending' } | { type: 'forget-token' } | { type: 'ping' }
  | { type: 'settled'; id: string; result: Settled } | { type: 'draw' } | { type: 'say'; text: string; urgent: boolean };
export function initSync(opts: { slug: string; page: PageKind; hostToken: boolean; stored: StoredWrite[]; nowMs: number }): { state: SyncState; effects: SyncEffect[] };
export function step(state: SyncState, event: SyncEvent): { state: SyncState; effects: SyncEffect[] };
export function shouldAdopt(shown: { version: number; sentAt: number } | null, next: { version: number; sentAt: number }): boolean;
export function pendingOf(state: SyncState): Pending[];
export function lastingOf(state: SyncState): StoredWrite[];        // the lasting tier as storage keeps it
export function tabOf(state: SyncState): StoredWrite | null;       // the tab tier: the join or re-attach that has not settled

// runner.ts (src/lib/drafts/client/; relative imports, no globals, loads in Node)
export type Deps = { fetch: typeof fetch; setTimeout(run: () => void, ms: number): unknown; clearTimeout(handle: unknown): void; now(): number; ids: Ids };
export type Session = {
  get(): SyncState; on(listener: (state: SyncState) => void): () => void;
  onSay(listener: (text: string, urgent: boolean) => void): () => void;              // what the live regions should say; urgent goes to the alert region; returns the unbind
  start(): void; stop(): void; refresh(): void; watchDoor(on: boolean): void;
  signal(what: 'visible' | 'hidden' | 'online' | 'ping' | 'pagehide'): void;         // net.ts calls this from the listeners
  player(body: PlayerBody, opts: { label: string }): Promise<Settled>;                 // seals, queues, resolves when settled or held
  host(body: HostBody, opts: { label: string; fix?: PodFix }): Promise<Settled>;        // seals with the version on screen; draws spareIds for a pod fix
  sendNow(id: string): void; discard(id: string): void; forgetHost(): void;
  offsetMs(): number;
};
export function openSession(opts: { slug: string; page: PageKind; store: Store; deps: Deps; say?: (text: string, urgent: boolean) => void }): Session;
export function findDoor(deps: Deps, body: { code: string } | { key: string }): Promise<{ ok: true; slug: string; title: string } | { ok: false; status: number; error: string; snapshot: Snapshot | null; retryAfterMs: number | null }>;
export function createDraft(deps: Deps, body: CreateBody): Promise<Settled>;
export function rescueDraft(deps: Deps, slug: string, body: RescueBody): Promise<Settled>;        // M2
export function peekVersion(deps: Deps, slug: string): Promise<{ status: DraftStatus } | 'gone' | null>;   // for My drafts on home
export function loadCreateRule(deps: Deps): Promise<CreateRule | null>;                           // GET /api/drafts; null unless a sure answer, and null means "ask for the host key"
export function loadLibrary(deps: Deps, opts?: { force?: boolean }): Promise<ReadonlyMap<string, PublicCube>>;   // kept 10 minutes; force asks again; a failed load answers the list last kept, or an empty map with none

// src/scripts/drafts/net.ts (browser; the only file that touches window for the session)
export function browserDeps(): Deps;                                                    // window.fetch, timers, Date.now, ids from crypto
export function bindPage(session: Session): () => void;                                 // visibilitychange, pageshow, online, pagehide, storage; returns the unbind
export function newIds(): Ids;

// src/scripts/drafts/dom.ts (browser)
export function painter(root: HTMLElement): { paint(parts: Record<string, Safe | null>): void };   // replaces only changed parts; keeps focus and the caret
export function onAct<A extends PlayerAct | HostAct | NewAct>(root: HTMLElement, handler: (act: A, el: HTMLElement, event: Event) => void, signal: AbortSignal): void;   // an unknown data-act is ignored
export function onField(root: HTMLElement, handler: (field: string, value: string) => void, signal: AbortSignal): void;
export function say(text: string): void; export function alarm(text: string): void;
export function hush(): void;   // empties the alert region once its note or refusal has left the page; a line still waiting to be read is left
export function hold(root: HTMLElement, on: boolean, pressed?: HTMLElement | null): void;
export function sheet(root: HTMLElement, onClosed?: () => void): { open(): void; close(): void };   // onClosed runs when the person closes it (Escape, a tap on the dimmed page, or Back), never for close(). An open sheet adds one history step at the same address, so Back closes the sheet and leaves the view alone; create it before the controller's own popstate listener
export const isSheetStep: (state: unknown) => boolean;   // true for that history step; a controller replaces it instead of pushing when the address changes with a sheet open
export function ticker(root: HTMLElement, read: (podId: string) => ClockNow | null): { stop(): void };
export function wake(): { set(on: boolean): Promise<boolean>; readonly on: boolean };
export function copy(text: string): Promise<boolean>; export function share(data: { title: string; url: string }): Promise<boolean>;

// render-pod.ts (shared, pure)
export function podTable(pod: PodView, names: Names, opts: { me: PlayerId | null; cubeName: string; size: 'card' | 'hero' | 'screen' }): Safe;   // empty above 12 seats
export function seatList(pod: PodView, names: Names, me: PlayerId | null, opts?: { youChip?: boolean }): Safe;   // youChip: false keeps the row highlight and drops the "You" chip (the demo)
export function emptyTable(seats?: number): Safe;   // a small felt with empty dashed chairs, for the wait-for-seat card
export function pairings(pod: PodView, round: Round, names: Names, opts: { me: PlayerId | null; host: boolean }): Safe;
export function standingsTable(rows: readonly StandingRow[], names: Names, opts: { me: PlayerId | null; final: boolean; caption: string; late?: ReadonlySet<PlayerId> }): Safe;   // a player in `late` reads "joined late"
export function lateJoiners(pods: readonly PodView[]): Set<PlayerId>;   // players whose missed rounds run from round 1 with no gap
export function clockFace(pod: PodView, now: ClockNow, size: 'card' | 'strip' | 'screen'): Safe;
export function cubeCard(cube: PublicView['cubes'][number], library: PublicCube | null, opts: { art: boolean; link: boolean }): Safe;
export function scorePad(names: { me: string; them: string } | { a: string; b: string }, opts: { more: boolean; host: boolean; match?: { podId: string; round: number; a: PlayerId; b: PlayerId } }): Safe;   // with `match`, the host pad adds side b's concede keys, which name b in data-player
export function rankEditor(cubes: PublicView['cubes'], ballot: { ranking: readonly CubeId[]; avoid: readonly CubeId[] }, library: ReadonlyMap<string, PublicCube> | null, opts: { actPrefix: string; heading?: string; art?: boolean }): Safe;   // heading names the order list; art: false draws tiles, never a picture
export function qrCard(svg: Safe, opts: { code: string | null; caption: string }): Safe;

// render-player.ts, render-host.ts, render-new.ts, render-demo.ts (pure)
export type Parts = Readonly<Record<string, Safe | null>>;   // outer slots plus dotted nested parts (section 14)
export function renderPlayer(model: PlayerModel): Parts;     // outer: top, banner, main, status, tabs, sheet. Nested with fields: home.code, home.paste, join.form. Polled beside them: join.head, home.mine.
export function renderHost(model: HostModel): Parts;         // outer: top, banner, strip, main, side, nav, sheet. Nested: door.qr (polled), door.add (field).
export function renderNew(model: NewModel, opts?: { lastSetup?: boolean }): Parts;   // outer: main, sheet. lastSetup: false leaves "Use my last setup" out
export const DEMO_RANK_PREFIX = 'demo';                      // render-demo.ts: the demo's rank editor acts are demo-rank-it and its kin
export const DEMO_EDIT_ACT: Readonly<Record<string, DemoEdit>>;   // those act names, each with the local edit demo.ts makes
export function renderDemo(model: DemoModel): Parts;         // demo

// host-engine.ts, host-now.ts, practice.ts (pure)
export type Preview = { ok: true; inputKey: string; result: StageResult } | { ok: false; error: string; message: string };
export function previewOpen(flight: HostFlightView, last: Preview | null): Preview;   // reruns stageFlight only when the input changed
export type AttentionItem = { key: string; kind: 'hold' | 'dispute' | 'late' | 'ready' | 'unranked' | 'door-shut' | 'time' | 'joins' | 'paused' | 'flag' | 'trouble'; text: string;
  acts: { act: HostAct; label: string; args: Record<string, string> }[]; needsTap: boolean };
export function attention(snapshot: Snapshot, names: Names, nowMs: number, hidden: readonly string[]): AttentionItem[];
export type NowCard = { text: string; main: { act: HostAct; label: string; args: Record<string, string> } | null; also: { act: HostAct; label: string; args: Record<string, string> }[];
  pods: string[];                                            // the pods the main button acts on
  others: { podId: string; text: string }[] };               // one line per other pod when states differ (section 4.2)
export function hostNow(snapshot: Snapshot, names: Names, items: readonly AttentionItem[], nowMs: number): NowCard;
export function practiceFill(snapshot: Snapshot, count: number, random: () => number): HostBody[];     // add-player bodies; ballots follow each answer
export function practiceBallot(snapshot: Snapshot, playerId: PlayerId, random: () => number): HostBody;
export function practiceRound(snapshot: Snapshot, podId: string, random: () => number, skip: readonly PlayerId[]): HostBody[];

// qr.ts (pure)
export function qrMatrix(text: string, opts?: { mask?: number }): { size: number; version: number; mask: number; dark: Uint8Array };   // throws RangeError past 213 bytes
export function qrSvg(text: string, opts: { label: string; quiet?: number }): Safe;   // a real Safe from html.ts, so a view drops it straight into a template; throws RangeError for text that is too long or a bad quiet zone

// fixtures.ts
export type Moment = { name: string; label: string; views: { stranger: Snapshot; player: Snapshot; contested: Snapshot | null; host: Snapshot } };
export const MOMENTS: readonly Moment[];
export function moment(name: string): Moment;                 // throws on a name that was never recorded
export const POISON_MARK: string;                             // the markup-like text put in front of a poisoned string
export function poisonText(text: string): string;
export function poison<T>(value: T): T;                       // every string leaf
export function poisonNames<T>(value: T): T;                  // only the strings a person typed or a device sent

// src/lib/drafts/codes.ts (three additions)
export function newToken(random: RandomBytes): string;       // 32 bytes in base64url; draws again until isToken passes
export function newActionId(random: RandomBytes): string;    // 16 bytes in base64url, 22 characters
export function isSlug(value: unknown): value is string;

// src/server/drafts/cache.ts
export type SnapshotCache = { match(request: Request): Promise<Response | undefined>; put(request: Request, response: Response): Promise<void> };   // caches.default fits, and so does a test stand-in
export const CACHE_HEADER = 'X-Drafts-Cache';                // marks an entry this file stored
export function cacheKey(origin: string, slug: string, version: number, status: DraftStatus): Request;
export function readPublic(cache: SnapshotCache | undefined, key: Request, want: { slug: string; version: number }): Promise<PublicView | null>;   // only the seven public parts, or null
export function storePublic(cache: SnapshotCache | undefined, key: Request, view: PublicView, version: number): Promise<void>;
export function defaultCache(): SnapshotCache | undefined;   // the Cache API's default cache where the runtime has one, else undefined

// src/server/drafts/view.ts (one addition: the optional seventh argument)
export type SnapshotCaching = { cache: SnapshotCache | undefined; origin: string };
export function readSnapshot(db: DraftsD1, env: DraftsEnv, environment: HostEnvironment, slug: string, viewer: Viewer, now: Date, caching?: SnapshotCaching): Promise<Snapshot | SnapshotRefusal>;   // only the snapshot GET passes caching
```

`DemoModel` is a plain record owned by lane I.

**`acts.ts`, in full.** It is the whole contract between the render lanes (D, F) and the controller lanes (E, G), so step 0 writes it from this list and nothing is left to invent.

```ts
// acts.ts (data only; owned by the orchestrator after step 0)
export const SCORE_KEYS: Readonly<Record<string, ResultInput>>;   // 'g:2:0', 'g:2:1', 'g:1:2', 'g:0:2', 'g:1:1', 'draw', 'id', 'concede:0', 'concede:1', 'both-lose' (host pad only)
export const PLAYER_ACT = { /* one key per row below, the value is the key in kebab case */ } as const;
export const HOST_ACT = { /* the same */ } as const;
export const NEW_ACT = { /* the same */ } as const;
export type PlayerAct = (typeof PLAYER_ACT)[keyof typeof PLAYER_ACT];
export type HostAct = (typeof HOST_ACT)[keyof typeof HOST_ACT];
export type NewAct = (typeof NEW_ACT)[keyof typeof NEW_ACT];
```

Every act in the tables below is M1. The M2 acts are listed after them. An M3 control adds its own constant when it is built. "Sheet" means the act only opens that sheet; the sheet's own button carries the act that sends.

| `PLAYER_ACT` | `data-` arguments | Does |
| --- | --- | --- |
| `go` | none (reads `ui.code`) | `findDoor` with the cleaned code |
| `openDraft`, `forgetDraft` | `data-id` (slug) | sets `#d=`; removes the list entry |
| `pasteOpen` | none (reads `ui.pasted`) | `readPasted`, then the route |
| `tryDemo` | none | loads the demo chunk |
| `join`, `joinSaved` | none | `joinBody` with the typed or the saved name |
| `pickName` | none | sheet `pick-name` |
| `thatsMe` | `data-player` | `reattachBody` |
| `otherName`, `stay` | none | focus the name field; close the sheet |
| `switchPlayer` | `data-player` | `reattachBody` with `switch` |
| `watch` | `data-value` (`off`, or none) | sets `ui.watching`; with `off` it ends watching and takes the door stored for this tab back |
| `tab` | `data-value` (`now`, `pod`, `standings`, `cubes`) | `pushState` with `v=` |
| `pod` | `data-pod` | `pushState` with `p=` |
| `eventStandings` | `data-value` (`on`, `off`) | local |
| `rankIt`, `rankUp`, `rankDown`, `rankRemove`, `avoid` | `data-cube` | a local edit, then `ballotBody` after the delay |
| `score` | `data-value` (a `SCORE_KEYS` key) | sheet `confirm-score` |
| `scoreMore`, `scoreOther` | none | opens More; sheet `other-score` |
| `scorePick` | `data-id` (`won`, `lost`, `drawn`), `data-value` | local, the three pickers |
| `sendScore` | none (reads the sheet) | `reportBody` |
| `changeScore` | none | opens the pad |
| `agree` | none | `agreeBody`: the stored result told again from this side |
| `me` | none | sheet `me` |
| `release`, `releaseYes` | none | sheet `release`; `releaseBody` |
| `drop`, `dropYes` | none; `data-value` (`0`, `1` game won) | sheet `drop`; `playerDropBody` |
| `phoneHelp` | none | sheet `phone-help` |
| `wake` | none | the wake lock switch |
| `sendNow`, `discard` | `data-id` (write id) | `Session.sendNow`, `Session.discard` |
| `closeSheet` | none | closes the open sheet |

| `HOST_ACT` | `data-` arguments | Does |
| --- | --- | --- |
| `tab` | `data-value` (`now`, `door`, `players`, `seats`, `more`) | `pushState` with `v=` |
| `pod`, `goPod` | `data-pod` | picks the pod; `goPod` also opens the Pods tab |
| `goDoor`, `showUnranked` | none | opens Door; opens Players filtered to those with no ranking (sets `ui.unranked`) |
| `showAllPlayers` | none | clears `ui.unranked`, so Players lists everyone again |
| `pasteOpen` | none (reads `ui.pasted`) | reads the pasted host link, stores its token, then the route (sections 2.3 and 4.10) |
| `confirmHold` | `data-id` (hold) | `confirmHoldBody` |
| `removeHold`, `removeHoldYes` | `data-id` (hold) | sheet `confirm`; `removeHoldBody` |
| `lockPlayer` | `data-player`, `data-value` (`on`, `off`) | `lockPlayerBody` |
| `door` | `data-value` (`shut`, `open`) | `doorBody` |
| `newCode`, `newCodeYes` | none | sheet `confirm`; `doorBody` with `rotate` |
| `scan`, `copyJoin`, `shareJoin` | none | sheet `scan`; copy; share |
| `addPlayer` | none (reads `ui.addName`) | `addPlayerBody` |
| `playerSheet` | `data-player` | sheet `player` |
| `ballotOpen` | `data-player` | sheet `ballot` |
| `hRankIt`, `hRankUp`, `hRankDown`, `hRankRemove`, `hAvoid` | `data-cube` | a local edit in the sheet (`rankEditor` with `actPrefix: 'h'`) |
| `ballotSave`, `ballotClear` | none (reads the sheet) | `setBallotBody` with the ranking or with null |
| `pick` | `data-player` | toggles `ui.picked` |
| `removePlayers`, `removePlayersYes` | none (reads `ui.picked`) | sheet `confirm`; `removePlayersBody` |
| `addCube` | `data-id` (Library id) or none (reads the typed name) | `addCubeBody` |
| `removeCube` | `data-cube` | `removeCubeBody` |
| `podCount` | `data-value` (`auto` or a number) | `setFlightBody` |
| `fire`, `fireYes` | `data-id` (flight) | sheet `fire`; `fireBody` |
| `shutAndFire` | `data-id` (flight) | `doorBody` shut, then `fireBody` |
| `fireForce`, `unstage` | `data-id` (flight) | `fireBody` with `force`; `unstageBody` |
| `rounds` | `data-pod`, `data-value` | `setRoundsBody` |
| `pair` | `data-pod`, `data-round` | `startRoundBody` |
| `pairAll` | `data-round` | `startRoundBody` per pod in `NowCard.pods`, in turn |
| `startTimerToggle` | none | local, remembered in prefs |
| `timer` | `data-pod`, `data-value` (`start`, `pause`, `resume`) | `timerBody` |
| `timerAll` | `data-value` (`start`, `pause`, `resume`) | `timerBody` per pod in the same clock state, in turn |
| `extend` | `data-pod`, `data-value` (seconds) | `timerBody` with `extend` |
| `resetClock`, `resetClockYes` | `data-pod` | sheet `confirm`; `timerBody` with `reset` |
| `draftClock`, `draftClockYes` | `data-pod` or none for every idle pod; `data-value` (minutes) | sheet `draft-clock`; `timerBody` extend, then start |
| `result` | `data-pod`, `data-round`, `data-player` | sheet `result` |
| `settle` | `data-pod`, `data-round`, `data-player` | sheet `settle` |
| `setResult` | `data-value` (a `SCORE_KEYS` key; reads the sheet for the match) | `setResultBody` |
| `clearResult` | none (reads the sheet) | `setResultBody` with null |
| `dropPlayer`, `dropPlayerYes` | `data-pod`, `data-player`; `data-value` (`0`, `1`) | sheet `drop`; `dropBody` |
| `reinstate` | `data-pod`, `data-player` | `reinstateBody` |
| `undoRound`, `undoRoundYes` | `data-pod`, `data-round` | sheet `confirm`; `undoRoundBody` |
| `late`, `lateTo` | `data-player`; `data-pod`, `data-player` | sheet `late`; `addLateBody` |
| `finishPod`, `finishAll` | `data-pod`; none | `finishPodBody`, for one pod or each pod in `NowCard.pods` |
| `reopenPod`, `reopenPodYes` | `data-pod` | sheet `confirm`; `reopenPodBody` |
| `close`, `closeYes` | none | sheet `close`; `closeBody` |
| `showLink`, `copyLink`, `shareLink` | none | sheet `link`; copy; share |
| `forgetLink`, `forgetLinkYes` | none | sheet `confirm`; `Session.forgetHost` |
| `wake` | none | the wake lock switch |
| `practiceFill` | none | `practiceFill`, then `practiceBallot` per answer |
| `practiceRound` | `data-pod`, `data-value` (`skip`, or none) | `practiceRound`; with `skip` the host's own match and matches a phone holds are left alone |
| `sendNow`, `discard` | `data-id` (write id) | `Session.sendNow`, `Session.discard` |
| `closeSheet` | none | closes the open sheet |

| `NEW_ACT` | `data-` arguments | Does |
| --- | --- | --- |
| `lastSetup` | none | fills the form from `Store.setup()` (`ludarium.drafts.setup`) |
| `pickCube` | `data-id` (Library id) | adds the pick |
| `addByName` | none (reads the typed name) | adds the pick |
| `cubeUp`, `cubeDown`, `cubeRemove` | `data-value` (index) | local |
| `start` | none | `createBody`, then `createDraft` |
| `retry` | none | `withCreateSecrets`, then `createDraft` |
| `startOver` | none | new ids after the 15 minute window |
| `copyLink`, `shareLink`, `linkQr` | none | copy; share; the QR for a second device |
| `saved` | none | the "I saved it" tick |
| `openConsole` | none | goes to the host page with `#d=<slug>` |

`HOST_ACT` holds 137 acts (77 from M1 and 60 from M2) and `PLAYER_ACT` holds 43, which `app.test.ts` counts. A stored host link in "Your host links on this device" needs no act: it is a plain link to `#d=<slug>`, which the `hashchange` reader routes.

Fields (`data-field`): player `code`, `handle`, `pasted`; host `addName`, `cubeName`, `pasted`; create `title`, `search`, `typed`, `minutes`, `handle`, `closesAt`. The host key input carries no `data-field`: it is read from the element at send and never copied into state.

### 15.1 The M2 acts and exports

Host acts added in M2, with their arguments. An act marked "sheet" only opens or changes a sheet.

| `HOST_ACT` | `data-` arguments | Does |
| --- | --- | --- |
| `lineupOpen`, `lineupToggle` | `data-id` (flight); `data-cube` | sheet: the Cubes that run, in pod order |
| `lineupSave`, `lineupAuto` | `data-id` (flight) | `flightOverridesBody` with `lineup`, or `lineup: null` |
| `useLineup` | `data-id` (flight), `data-value` (index in `extras.alternatives`) | `flightOverridesBody`, then `stageBody`; stops at the first refusal and says which step |
| `placeOpen` | `data-player` | sheet |
| `placeAt`, `placeClear`, `featureAt`, `featureClear` | `data-player`, `data-cube` | `flightOverridesBody` with `locks` or `featured` |
| `stage`, `keepPlan` | `data-id` (flight) | `stageBody`; local (keeps the stale plan's banner down) |
| `seatOpen`, `seatMove`, `tableOpen` | `data-player`; `data-player`, `data-value` (pod number); `data-value` | sheets |
| `seatMoveYes`, `seatSwap`, `seatUnseat`, `seatRemove` | `data-player`, `data-value` or `data-id` (the other player) | `editSeatingBody` |
| `seatAdd` | `data-player`, `data-value` (pod number) | `addEdits`, then one or two `editSeatingBody` writes |
| `tableCube`, `tableAdd`, `tableSwap` | `data-value`, `data-cube`; `data-cube`; `data-value`, `data-id` (the other pod number) | `editSeatingBody` |
| `tableRemove`, `tableRemoveYes` | `data-value` | confirm, then `editSeatingBody` |
| `podCubeOpen`, `podCubeSet`, `podCubeSwap` | `data-pod`; `data-pod`, `data-cube`; `data-pod`, `data-id` (the other pod) | sheet; `setPodCubeBody`, with `swapWith` for the swap |
| `takeOut`, `takeOutYes` | `data-pod`, `data-player` | confirm, then `removeFromPodBody` |
| `moveOpen`, `moveTo` | `data-pod`, `data-player`; and `data-id` (the pod to move to) | sheet; `moveToPodBody` |
| `repairOpen`, `repairToggle`, `repairMode`, `repairPick`, `repairBye`, `repairUnpair` | `data-pod`; `data-player`, `data-value` | sheet and its local draft |
| `repairYes` | `data-pod`, `data-round` | `repairBody`, after `repairPreview` says the draft is ready |
| `reseatOpen`, `reseatUp`, `reseatDown`, `reseatSave` | `data-pod`; `data-player` | sheet and its local order; `reseatBody` |
| `renameOpen`, `renameSave` | `data-player` | sheet; `renamePlayerBody` |
| `cohostOpen`, `cohostMake` | none | sheet; `cohostBody`, then the one-time `new-link` sheet |
| `copyNewLink`, `shareNewLink` | none | copy or share the new co-host link |
| `revoke`, `revokeYes` | `data-id` (link id) | sheet; `revokeBody` |
| `settingsOpen`, `settingsSave` | none | sheet; `settingsChange`, then `settingsBody` |
| `closeLater` | `data-value` (a choice from `closeChoices`) | `settingsBody` with `closesAt` |
| `deleteDraft`, `deleteDraftYes` | none | confirm, then `deleteBody`; a 404 `gone` answer means done |
| `takeOver` | none (reads `takeCode`) | `findDoor`, then the draft's own screen with the take-over form open |
| `rescueOpen`, `rescue` | none | opens the form; `rescueBody` with the key read from its input, then `rescueDraft` |
| `flagOk` | `data-id` (the flag key) | `Store.hideFlag` |

Player acts added in M2: `rename` and `leave` (sheets), `renameYes` (`renameBody`), `renameTo` (from the other-player card, `renameBody` with the name that was asked for), `leaveYes` (`leaveBody`).

Fields added in M2: host `renameHandle`, `cohostLabel`, `setTitle`, `setMinutes` (in `sheet.form`), `rescueCode`, `rescueLabel` (in `lost.rescue`), `takeCode` (in `lost.take`); player `newName` (in `me.rename`).

```ts
// host-plan.ts
export type PlanModel = { extras: PlanExtras | null; review: PlanReview | null; seatTools: SeatTools | null; tableTools: TableTools | null; moveCheck: MoveCheck | null };
export function planModel(host: HostView | null | undefined, ui: { tab: string; sheet: HostSheet | null }, last: PlanModel | null): PlanModel;

// render-host.ts joins the M2 render files through these.
// render-host-plan.ts:  planReviewPart, planOpenExtras, fireSheetExtras, planSheet, planConfirm, placeMenuItems
// render-host-fixes.ts: seatRowTools, fixTools, fixSheet, fixConfirm, fixForm, renameItem
// render-host-links.ts: linksSection, settingsSection, linksSheet, linksConfirm, linksForm, rescueCard, rescueFormPart, rescueKeyPart, takeOverCard, takeOverPart
// render-host-log.ts:   activitySection, fixWindowCard
// host-log.ts:          flagItems, troubleItem (joined into `attention` in host-now.ts), logLines, flagKey
// render-player-me.ts:  meExtras, renameSheet, renameForm, leaveSheet, renameToButton, lostHostLink, meRefusal
```

### 15.2 The M3 acts and exports

| Act | `data-` arguments | Does |
| --- | --- | --- |
| `PLAYER_ACT.installOpen` | none | sheet: the install help |
| `PLAYER_ACT.install` | none | the browser's own install box, from the kept `beforeinstallprompt` event; the sheet closes either way |
| `PLAYER_ACT.installLater` | none | `prefs.installHiddenUntil = hideUntil(now)`; closes the sheet |
| `PLAYER_ACT.copyRecord` | none | copies `draftLink(origin, slug)` |
| `HOST_ACT.print` | `data-value` (a `PrintSheet`, optional) | opens the print view, `v=print`, on that sheet or on `defaultPick` |
| `HOST_ACT.printPick` | `data-value` (sheet), `data-round` (optional) | changes the sheet or the round; no `data-round` means the latest round |
| `HOST_ACT.printNow` | none | `window.print()` |
| `HOST_ACT.printBack` | none | leaves the print view for the tab under it |
| `HOST_ACT.screenLink` | none | sheet: the big screen link |
| `HOST_ACT.screenCopy`, `screenShare` | none | builds `screenLink(origin, slug, key, code)` at the tap and copies or shares it; never drawn, kept or logged |
| `SCREEN_ACT.start` | none | sound unlock, wake lock, full screen |
| `SCREEN_ACT.go` | none (reads `code`) | `findDoor({ code })`, then that draft's screen |
| `SCREEN_ACT.sound` | none | chime on or off |
| `SCREEN_ACT.forget` | none | drops this screen's door and goes back to the start view |
| `SCREEN_ACT.hold` | none | holds the page of pods on show, or lets the pages turn again |
| `SCREEN_ACT.later` | none | "Not now": puts the Start card away; a quiet Start stays in the foot row |
| `OWNER_ACT.reload`, `remove`, `confirm`, `cancel` | `data-id` (draft id) on `remove` and `confirm` | the owner page: load again, ask, delete, close |

Constants the owner may change, each in one place (`app.ts`): `DRAFTS_APP.name`, `shortName`, `description`, `icon`, `scope`, `shortPath`, `installable`, `listed`; `INSTALL.hideDays`, `INSTALL.homeAtDrafts`; `SCREEN.chime`, `SCREEN.pageMs`, `SCREEN.podsPerPage`, `SCREEN.doorCheckMs`, `SCREEN.codeDoorCheckMs`, `SCREEN.startCardMs`.

```ts
// app.ts
export type IconName = 'cube-tile' | 'lit-chair' | 'felt-seat' | 'mark';
export const INSTALL = { hideDays: 30, homeAtDrafts: 2 } as const;
export const SCREEN = { doorCheckMs: 60_000, codeDoorCheckMs: 300_000, startCardMs: 60_000, pageMs: 12_000, podsPerPage: 4, chime: true } as const;

// screen-model.ts (added after review)
export function pastClose(view: PublicView, nowMs: number): boolean;
export function podFinal(pod: PodView): boolean;
export function screenTurn(nowMs: number, hold: number | null): number;
export function timeUps(before, view, offsetMs, deviceNow, pinned?: string | null): { states; ring: boolean };

// render-screen.ts (added after review)
export function bannerWords(model: ScreenModel): string | null;
export function doorWords(state: ScreenDoorView['state']): string | null;

// model.ts: ScreenUi gains `hold: number | null` and `later: boolean`.

// store.ts (tab tier only)
export type ScreenDoor = { key: string | null; code: string };
// Store: screenDoor(slug): ScreenDoor | null; setScreenDoor(slug, door): void; clearScreenDoor(slug): void;

// route.ts
export function draftLink(origin: string, slug: string): string;
export function shortAddress(origin: string): string;

// icon.ts
export const ICON_FILES: readonly { file: string; size: number; kind: IconKind; purpose: 'any' | 'maskable' | null }[];
export function iconSvg(name: IconName, kind: IconKind): string;
export function iconReach(name: IconName, kind: IconKind): number;
export function iconPicture(name: IconName, label: string): Safe;

// manifest.ts
export const MANIFEST_PATH = '/cube-commonwealth/lineup/manifest.webmanifest';
export function draftsManifest(): DraftsManifest;
export function manifestFaults(manifest: unknown): string[];

// install.ts
export function installWay(env: InstallEnv): InstallWay | null;   // 'prompt' | 'ios-safari' | 'ios-other'
export function installHelp(input: { installable: boolean; env: InstallEnv }): InstallHelp | null;
export function installNudge(input: { help: InstallHelp | null; hiddenUntil: number; nowMs: number; drafts: number }): { done: boolean; home: boolean };
export function hideUntil(nowMs: number): number;

// render-install.ts: installMenuItem, installLine, installCard, installSheet, INSTALL_LABEL
// src/scripts/drafts/install.ts
export function watchInstall(onChange: () => void): InstallWatch;

// screen-model.ts
export function doorFromSecrets(secrets: Secrets): ScreenDoor | null;
export function screenScene(model: ScreenModel): ScreenScene;   // 'start' | 'opening' | 'trouble' | 'lobby' | 'pods' | 'final'
export function screenPanels(view: PublicView, pinned: string | null): ScreenPanel[];
export function screenPage(panels: readonly ScreenPanel[], nowMs: number): { shown: ScreenPanel[]; page: number; pages: number };
export function screenDoor(model: ScreenModel): ScreenDoorView;
export function freshText(lastGoodAt: number | null, nowMs: number): string;
export function timeUps(before, view: PublicView, offsetMs: number, deviceNow: number): { states; ring: boolean };

// render-screen.ts
export function renderScreen(model: ScreenModel): Readonly<Record<string, Safe | null>>;   // top, banner, main, status, sheet, screen.door, screen.code, screen.fresh
// src/scripts/drafts/chime.ts
export function openChime(): { unlock(): boolean; ring(): void };

// render-print.ts
export type PrintSheet = 'door' | 'tents' | 'seats' | 'pairings' | 'standings' | 'blanks';
export type PrintModel = { view: PublicView; version: number; door: PrintDoor; origin: string; nowMs: number; pick: PrintPick };
export function printChoices(view: PublicView, door: PrintDoor): { sheet: PrintSheet; label: string; ready: boolean; why: string | null; rounds: number[] }[];
export function defaultPick(view: PublicView, door: PrintDoor): PrintPick;
export function printSheets(model: PrintModel): Safe;
export function printView(model: PrintModel): Safe;

// render-host-room.ts: doorRoomButtons, roomSection, screenLinkSheet, ROOM_LABEL
// render-owner.ts
export function renderOwner(ui: OwnerUi, nowMs: number, opts?: { timeZone?: string }): Readonly<Record<string, Safe | null>>;   // msg, checks, cleanup, drafts, errors, confirm
export const OWNER_CONFIRM_TITLE_ID = 'do-confirm-title';

// render-record.ts
export function recordFacts(view: PublicView, names: Names): RecordFacts | null;
export function recordHead(view: PublicView, names: Names, opts: { me: PlayerId | null; nowMs: number; timeZone?: string }): Safe | null;
export function roundHistory(pod: PodView, names: Names, me: PlayerId | null): Safe | null;

// scripts/drafts-pages-check.mjs
export function pngSize(bytes): { width: number; height: number } | null;
export function scanInstall(read, readBytes): string[];
export function scanInstallLinks(html, installable): string[];

// tests/drafts/client/a11y.ts
export function a11yFaults(markup: string): string[];
```

## 16. Open questions for the owner

Each has a default the build uses until the owner says otherwise.

| # | Question | Default |
| --- | --- | --- |
| 1 | App name and short name (`DRAFTS_APP.name`, `shortName`) | **Answered 2026-12-21 (Levi):** the name is "The Ludarium Lineup" and the short name, the Home Screen label, is "Lineup". No Wizards marks in either. Code names stay as they are; the page address moved to `/cube-commonwealth/lineup/` on 2026-12-22 (section 2.1). The first default was "Cube Commonwealth Drafts" and "Cube Drafts". |
| 2 | The icon (`DRAFTS_APP.icon`) | **Answered 2026-12-21 (Levi): `felt-seat`, "On the felt".** The Ludarium mark in Parchment on a Felt Green ground, with one of its six chairs lit in Lamplight ("your seat"). The earlier choices stay drawn. First default was `cube-tile`: the hex tile seen as a Cube, three faces in Parchment, Stone and Felt Green on a Walnut ground. It is the Ludarium tile and a Cube at once, and it does not look like the Game Night Madness icon. Second choice, `lit-chair`: the hex tile with one of its six chairs lit in Lamplight ("your seat"). Fallback, `mark`: the Ludarium mark in Parchment on Walnut. |
| 3 | App scope (`DRAFTS_APP.scope`) | Drafts only. One Cube Commonwealth app would pull in the calendar and Library pages, which carry GA4, the consent banner and sign-up forms and would first need the slim layout and the strict policy. |
| 4 | A short typed address | **Answered 2026-12-22 (Levi): `theludarium.com/lineup`.** It forwards to the home view and prints on the door sign. First default was `theludarium.com/drafts`: Yes, in M3. One redirect line; printed under the code on the door sign. The QR keeps the full address. |
| 5 | A preview database for review (`SETUP.md` step 12) | Yes, once. With it, the phone checks run on a preview before the merge. Without it, review before the merge is the gallery, the demo and local runs, and the phone checks run on a production practice draft after the merge (the home view is linked and listed since 2026-12-22). |
| 6 | A Web Analytics rule that leaves out `/cube-commonwealth/lineup/*` | Yes. Otherwise each page load logs a blocked beacon and nothing else breaks. |
| 7 | When the pages are linked from the site, given the pause on new pages until 2027-01-08 | **Answered 2026-12-22 (Levi):** "You can link and index everything for this project." Linked and listed that day; the pause no longer holds this project. The rehearsal night runs on the live site. The first default was: build and review unlinked and `noindex`, and link after M2 and one rehearsal night at the earliest, on the owner's word, and not before the pause ends. |
| 8 | Is the home view indexed once linked? | Yes for the home view; never for host, new, screen or gallery. In place since 2026-12-22. |
| 9 | Which way do seat numbers run at your tables? | The picture draws them clockwise and the page says nothing about passing. |
| 10 | The privacy block and the Fan Content note as written in sections 10.4 and 10.5 | As written. |
| 11 | Which results may players send? | Game scores, a draw, "We agreed to a draw" and concede. "Both lose" stays with hosts. |
| 12 | Cube pictures on drafts pages (they load from Cube Cobra) | Yes, lazy, as the Library and the calendar already do. If no, `img-src` drops that host. |
| 13 | A chime at time on the big screen | On, after the Start tap. |
| 14 | Keep the gallery page on production | Yes, unlinked and `noindex`, also now that the home view is listed. It is the review and device-check tool. |
| 15 | The calendar link (an event that points at its draft). It needs a migration, a create field and a lookup route. | Not in Stage 2. Add it after launch. |
| 16 | A "Your seat" card inside the host console, so a host who plays never switches pages. It would post to the player route from the console and hold host controls until a second fetch lands. | Not in M1. The console links to the player page. Revisit after the first real nights. |
| 17 | A lost main host link after a draft is closed cannot be replaced, since rescue needs a live door. The owner's new-host-link route is outside Stage 2. | Keep it out. The save step, "Show my host link" and, from M2, a spare co-host link cover it. Revisit if it ever bites. |
| 18 | A small read that lists this device's live drafts, so the installed iPhone app finds tonight's draft with no code | Not in Stage 2. My drafts and the code box cover it. |
| 19 | Engine sentences say "table 1" where pages say "Pod 1", and a few shared messages say "flight" and "ballots". Reword them on the server? | Done with M2 (2026-12-15): the engine and shared sentences say pod, ranking and seat plan. |
| 20 | Draft clock presets | 45, 60, 75 and 90 minutes, the last pick remembered on the host's device. |
| 21 | Removing a contested phone locks the name until a host unlocks it. Is that the behavior you want on a pilot night? | Keep it. The confirm says so, and Unlock is one tap in the player sheet. |

## 17. Flags and risks

### 17.1 Flags on fixed decisions (all kept)

- **Decision 1** beats the site rule that every page earns a subscriber. Drafts pages carry no newsletter form, and the layout drops the site header and footer that hold one.
- **Decision 4** (the host token in `localStorage`): Safari can clear it after 7 days without a visit, inside the fix window, and an installed iPhone app never receives it. Hence the save step at create, "Show my host link", the paste box, and question 17. Any other script on the origin could read it (section 7.3).
- **Decision 5** (only our own scripts): Cloudflare's injected beacon is blocked on purpose. See question 6.
- **Decision 6** (no rescue-free owner route): after close the door code is null, so a host who lost every link cannot reach the fix window. Accepted; said plainly in the host help.
- **Decision 9** (a real visual and something to try): met in M1 by the pod picture and the home demo, which need no database.
- **Decision 11** (codes only in bodies and fragments): the big screen link carries the door key and code in its fragment, which the decision allows. It gives a shared screen the door and nothing else.
- **Decision 13**: no install prompt or hint is shown until the owner chooses, because the manifest link stays off. An iPhone user can still use Add to Home Screen on any page; section 8.1 says what they get.

### 17.2 Risks

| Risk | What limits it |
| --- | --- |
| The contract moves under the pages | `fixtures.test.ts`, `actions.test.ts` and the night test fail first |
| A QR that some phone cannot read | bit-exact golden tests, the round trip, real scans on the device list, level M, a light card in both themes, the typed code always beside it, and the vendoring fallback |
| The policy breaks a page (an inline script from Astro or a dependency, an edge injection) | the build check stops the deploy; the early preview gate after step 0; `curl` checks; the layout has no site chrome |
| Production applies `_headers` differently from the wrangler code | the node test states the rules; `curl -sI` on the first preview; the exact-rule fallback |
| Storage splits on iPhone (tab, installed app, in-app browser) make contested phones | "That's me" plus a one-tap Confirm on the Now card; "join first, then install"; a device check for Discord's browser |
| A lost join answer makes a contested hold | the pending join survives a reload in tab storage and settles as `repeated`; a closed tab is the leftover case |
| Fire refused on a busy night | the confirm stays open, shows who changed, fires on the next tap, and after two stale answers offers "Shut the door first" when joins caused it, with an **Open the door** item afterwards |
| A ranking or a result is sent as the wrong player after a phone changes hands | every queued and stored player write carries its `holdId` and is dropped when the hold changes (section 6.4) |
| A held write lands late and surprises someone | per-kind windows; timer taps held after 20 seconds; a stored drop always asks; host actions never outlive the tab |
| A pause or extend shows late at big events (20 second polls) | the clock says when it last checked; the lag is stated to hosts |
| Venue wifi shares one address, so typed-code limits are shared by the room | the QR everywhere; QR joins are not counted; "Add a player" for stragglers; the console shows "Typed codes are paused" |
| Free plan request limits at an all-day event | hidden pages never poll; closed drafts poll once a minute; the snapshot cache; Workers Paid is approved for big months; the resting state keeps screens and the outbox alive |
| The snapshot cache serves a wrong public part | keyed by slug, version and status; a marker check on every hit; private parts never cached; byte-equal tests |
| An open tab keeps an old bundle after a deploy | no dynamic import but the demo; hosts get "Reload" on an engine version mismatch; engine calls are wrapped |
| `boot.js` is cached stale after a deploy | the must-revalidate rule, checked by `headers.test.ts`; the file only sets classes the CSS already knows |
| A host link left on a shared laptop | "Forget this host link"; from M2 the main host can turn links off; the big screen never holds a host link |
| Another script on the site reads a host token | the M1 exit review; the leftover risk the spec already accepts |
| Clock offset error on a slow network | the shortest round trip of the last 8 samples; the jump reset; the error is at most half a round trip |
| Engine tools slow on 120 players | `moveOptions` on tap only, cached; measured in M2 on a mid-range phone |
| Parallel lanes drift apart | step 0 stubs every export; render tests run on recorded snapshots; one owner per file |
| A 22 minute full build slows checks | page work on the dev proxy; pure scanner tests; the check runs alone on an `astro build`; one full build per milestone, plus the preview deploy |
| Scope creep in M1 | the M1 list is closed; everything else has a named milestone |

## 18. Where the detail lives

| File | Holds |
| --- | --- |
| `docs/drafts/SPEC.md` | the Stage 1 overview and the owner's answers |
| `docs/drafts/ENGINE.md` | the engine: seating, reasons and words, the check and fix tools, pods, rounds, standings |
| `docs/drafts/DATA-AND-API.md` | identity (3), the schema (4), versions and retries (5), routes (7), snapshots (8), safety (9) |
| `docs/drafts/SETUP.md` | owner steps; step 12 is the preview database, step 13 local work |
| `src/lib/drafts/shared.ts`, `types.ts` | every request, answer and engine type. They win over this file. |
| this file | the pages: screens, sync, storage, the policy, install, the QR, tests, milestones, the M1 file plan and its interfaces |
