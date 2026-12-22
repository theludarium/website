# The Ludarium Lineup: setup

Setup for The Ludarium Lineup, the Cube Commonwealth drafts app. Pieces outside the code. Each step says who does it.

Since 2026-12-22 the pages live at `/cube-commonwealth/lineup/`, at the owner's word. Server routes (`/api/drafts`), the owner page (`/cube-commonwealth/where-we-play/admin/drafts/`), the database and every code name keep "drafts".

Steps that touch Cloudflare are the owner's, and so is every command marked remote: it reads or changes the live account. Claude runs one only where its step says so, and only after the owner says yes. Secrets and settings are set in the Cloudflare dashboard or through wrangler, never in this repo; the repo keeps only database ids (steps 1 and 12), which are not secrets. Until steps 1 to 6 are done, drafts answer `not-set-up` and change nothing, which is safe while no page uses them. Steps 1 to 7 were done on 2026-12-11; each says so below. Steps 8 to 11 stay with the owner, and step 12 is optional.

Run commands from the repo root, with wrangler signed in to the production account (`npx wrangler whoami` says which; it reads the live account, so it is remote too: the owner runs it, or Claude as part of a step the owner said yes to). Dashboard paths list the menus in order; if a label has moved, search the dashboard for the last one. Spec: `docs/drafts/DATA-AND-API.md` section 13 (these steps) and section 9 (what each missing piece does).

1. **Create the database** (owner, wrangler, production account; remote):

   ```bash
   npx wrangler d1 create ludarium-drafts
   ```

   Put the printed `database_id` in the `DRAFTS_DB` block of `wrangler.toml`, in place of the placeholder, and commit it. Copy the id alone, not the printed snippet: the block's own `binding` and `migrations_dir` lines must stay. Wrangler commands read the id there; the live site uses the dashboard binding of step 4. Without the database nothing below works. Done 2026-12-11: `ludarium-drafts` was created in eastern North America (ENAM), and its id is in `wrangler.toml`.

2. **Create the tables** (owner, or Claude with the owner's yes; remote). First see what would run:

   ```bash
   npx wrangler d1 migrations list ludarium-drafts --remote
   ```

   It must list only `0001_drafts.sql`. If it lists a site file such as `0002_where_we_play.sql`, stop: the `DRAFTS_DB` block is missing `migrations_dir = "migrations-drafts"`. Then apply, and confirm when asked:

   ```bash
   npx wrangler d1 migrations apply ludarium-drafts --remote
   ```

   Never `npm run db:migrate` (that is the site database) and never `execute --file`. Without the tables every drafts route answers `not-set-up`. Done 2026-12-11: `0001_drafts.sql` applied, 13 tables and 28 indexes, no rows.

3. **Mark the database as production** (owner, remote). Drafts compare this row with the address of each request, so a preview can never reach production drafts:

   ```bash
   npx wrangler d1 execute ludarium-drafts --remote --command "INSERT INTO draft_meta (name, value) VALUES ('environment', 'production')"
   ```

   Without it every drafts route but the version poll answers `not-set-up`. Done 2026-12-11: the one row reads `environment = production`.

4. **Bind it for Production only** (owner, dashboard). Workers & Pages > theludarium > Settings > Bindings, with Production chosen: Add > D1 database. Variable name `DRAFTS_DB`, database `ludarium-drafts`, then Save. Never under Preview: previews get their own database (step 12) or none. Without the binding every drafts route answers `not-set-up`. Done 2026-12-11: `DRAFTS_DB` is bound to `ludarium-drafts` for Production only, and Preview has no drafts binding.

5. **Variables and secrets** (owner, dashboard, Production). Workers & Pages > theludarium > Settings > Variables and Secrets, with Production chosen:

   | Name | Type | Environment | Value |
   | --- | --- | --- | --- |
   | `DRAFTS_HOST_KEY` | secret | Production | 32 random characters, for example from `openssl rand -base64 24`; at least 24. Without it no draft can start in key mode, rescue (take-over) is off in every mode, and in open mode no draft can pass 40 players |
   | `DRAFTS_CREATE` | text | Production | Set to `open`, by the owner's decision of 2026-12-22 ("open it up"; before that the owner kept `key`, SPEC.md question 1). One of `key`, `open` or `closed`; unset means `key`. `closed` stops every new draft. See "Who may start a draft" below |
   | `DRAFTS_POLL_MS` | text | Production | optional: the shortest wait between a page's checks of a live draft, in milliseconds, 2000 to 60000 (drafts over 16 players wait longer); unset means 5000 |

   **Who may start a draft.** `DRAFTS_CREATE` picks it:

   | Value | Who can start a draft | Needs |
   | --- | --- | --- |
   | `open` (the owner's choice, 2026-12-22) | Anyone, with no key: up to 40 players, 3 new drafts an hour from one address, and the human check (Turnstile) every time. A host who types the host key gets up to 120 players for that draft and 10 new drafts an hour. A wrong key is refused and counted (20 an hour from one address), never treated as no key. | `TURNSTILE_SECRET_KEY` and `WWP_HASH_SALT`, else no draft can start. `DRAFTS_HOST_KEY` for nights over 40 players and for take-over |
   | `key` (also when unset) | Only a host with the host key: up to 120 players, 10 new drafts an hour. | `DRAFTS_HOST_KEY`, and `TURNSTILE_SECRET_KEY` on theludarium.com |
   | `closed` | No one. Drafts that are running keep working, and take-over still works with the key. | nothing |

   To switch: change the value here (Settings > Variables and Secrets, Production), Save, then make a new deployment (Deployments > the newest production deployment > Retry deployment, or push to `main`). **A change does nothing until a new deployment is live**: Pages reads variables when it deploys. So `closed` is an off switch that takes the minutes of a deployment, not an instant one. To go back to hosts only, set `key` the same way. The start page asks the server for the mode on each load (`GET /api/drafts`), so it follows the change by itself: with `open` it calls the key optional, with `key` it asks for it, with `closed` it says new drafts are closed. The owner list of step 7 names the mode in its creation check; in open mode it also says whether the host key is set for bigger nights. The first switch to `open` belongs after the code that makes the key optional is deployed: before that, the start page still shows the key field to everyone, though a create with no key already works.

   **Existing settings reused:** `DB` (Cube Library reads), `TURNSTILE_SECRET_KEY` (every new draft on theludarium.com needs it), `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` (the owner routes). Check that `WWP_HASH_SALT` is set: open mode needs it, and every mode is better with it.

   Done 2026-12-11: `DRAFTS_HOST_KEY` and `WWP_HASH_SALT` are set as secrets for Production. Their values live only in the dashboard.

6. **Redeploy** (owner). Push to `main`, or Retry deployment, so the binding and variables take effect. Done 2026-12-11.

7. **Check** (owner). Open `https://theludarium.com/api/where-we-play/admin/drafts` and sign in through Access; the Where We Play policy already covers that path. Every entry under `checks` should have `"ok": true`, and one that does not names the missing piece in `says`. Done 2026-12-11: all 8 checks passed. Still to do: before the first real draft, also run the manual checks at the end of section 12 of `docs/drafts/DATA-AND-API.md`, locally and then on Cloudflare (owner, or Claude with the owner's yes).

8. **Hand out the host key** (owner). Privately, for example in a Discord DM, and only to trusted hosts; never in a channel or in this repo. To rotate it, change the secret and redeploy.

9. **Before a big day** (owner). Turn on Workers Paid ($5 a month) for any month that has a day over 40 players: the owner approved that spend on 2026-12-11 (SPEC.md question 7). If the check on Cloudflare in step 7 found that `start-round` in a pod of more than 20 players takes 8 ms of CPU or more, a day with such a pod turns it on too. Go back to the free plan when the month is over, unless the next month needs it as well. Also look at the account's daily requests for a normal day (Workers & Pages > Overview): when normal traffic already uses half of the free 100,000, a smaller day can run out as well, and the owner decides then whether that month needs Workers Paid too. Turn on the free notifications for failed deployments and for Workers usage.

10. **One rate rule, before the first big event** (owner, dashboard). On 2026-12-11 the owner agreed to give drafts the zone's one free rule before the first big event, if nothing else on the site uses it by then (SPEC.md question 11). In theludarium.com, open Security > Security rules > Create rule > Rate limiting rules, and fill it in:
    - Rule name: `Drafts API`.
    - Field **URI Path**, operator **starts with**, value `/api/drafts` (no trailing slash, so new drafts at `/api/drafts` count too). If the free plan offers no **starts with**, choose **contains**: no other site path holds `/api/drafts`.
    - With the same characteristics: **IP**.
    - When rate exceeds: 300 requests per 10 seconds.
    - Then take action: **Block**, for 10 seconds.
    - Select **Deploy**. On the free plan, counting is by IP over 10 seconds and a block lasts 10 seconds, and the zone gets one rule in all.

11. **Redirect the pages.dev address** (owner, dashboard, any time). The owner said yes on 2026-12-11 (SPEC.md question 12). Drafts refuse that address anyway: it counts as a preview.
    1. In the account home, not inside theludarium.com, open **Bulk Redirects** and select **Create Bulk Redirect List**. Name it `pages_dev` and select **Next**.
    2. Under **Or, manually add URL redirects**, add one: Source URL `theludarium.pages.dev`, Target URL `https://theludarium.com`, Status `301`.
    3. Under **Edit parameters**, tick **Preserve query string**, **Subpath matching** and **Preserve path suffix**. Leave **Include subdomains** off. Cloudflare's own guide for this ticks it, but that would send every branch preview to the live site too.
    4. Create the rule. If the wizard does not lead there, select **Create Bulk Redirect Rule** on the **Bulk Redirects** page. Name it `pages.dev redirect`, choose the `pages_dev` list, and select **Save and Deploy**.
    5. Check: `https://theludarium.pages.dev/about/` lands on `https://theludarium.com/about/`, and a preview link from a pull request still opens the preview.

12. **Optional: a preview database** (owner, remote), for drafts on previews:

    ```bash
    npx wrangler d1 create ludarium-drafts-preview
    ```

    Give it its own block in `wrangler.toml`, below the `DRAFTS_DB` block, so wrangler finds it and its migrations. No code reads this binding:

    ```toml
    [[d1_databases]]
    binding = "DRAFTS_PREVIEW_DB"
    database_name = "ludarium-drafts-preview"
    database_id = "<the printed id>"
    migrations_dir = "migrations-drafts"
    ```

    Then run steps 2 and 3 with `ludarium-drafts-preview` for `ludarium-drafts` and `'preview'` for `'production'`. Bind it as `DRAFTS_DB` under Preview only (step 4, with Preview chosen), and give Preview its own `DRAFTS_HOST_KEY`, or no draft can start there. Preview deployments made after that use it.

13. **Local work** (anyone). On your own machine only:

    ```bash
    npx wrangler d1 migrations apply ludarium-drafts --local
    ```

    ```bash
    npx wrangler d1 execute ludarium-drafts --local --command "INSERT INTO draft_meta (name, value) VALUES ('environment', 'preview')"
    ```

    Then copy `.dev.vars.example` to `.dev.vars` (it holds a local host key) and run `npm run build && npm run dev:functions`: drafts answer at `http://localhost:8788`, which counts as a preview. The owner list of step 7 answers there too, without Access, when the request carries the header `X-Admin-Token` with the `WWP_ADMIN_PREVIEW_TOKEN` value from `.dev.vars`. When the id in `wrangler.toml` changes (step 1), wrangler starts a new, empty local database, so run both commands again.

    Local requests all count as one address, and key mode allows 10 new drafts an hour per address, so a busy hour of local work ends in 429 `slow`. To clear the local limits (local database only; never add `--remote`):

    ```bash
    npx wrangler d1 execute ludarium-drafts --local --command "DELETE FROM draft_limits"
    ```

    `scripts/drafts-local-night.mjs` prints the same command when a local limit stops it, and its `--reuse <host link>` carries on with a draft that already exists (`docs/drafts/PAGES.md` section 12.3).

14. **Try one Cube swap on a practice draft** (owner, production, once, before the first real night). Start a practice draft with two Cubes and enough practice players for two pods, seat everyone, then on a pod choose the button that changes its Cube, and swap Cubes with the other pod. The two pods should show each other's Cube at once. The swap is one write that leans on SQLite's deferred foreign key check (`PRAGMA defer_foreign_keys`), which the tests prove on a stand-in and on the local database only. If the swap is refused or shows an error, tell Claude before a real night; until it is fixed, a host can swap through a third Cube that is at no pod.

15. **Milestone 3 checks on real devices** (owner, once, before the pages are linked from anywhere). Milestone 3 needs no new binding, secret, table or dashboard setting: the big screen, the printed sheets and the owner page use the routes that are already live, and the manifest and icons are plain files. Use a practice draft.
    1. **Owner page.** Open `https://theludarium.com/cube-commonwealth/where-we-play/admin/drafts/` and sign in through Access. It shows the same checks as step 7, the clean-up line, the newest drafts and the newest errors. Delete the practice draft from it at the end and see it leave the list. On a preview or locally the page asks for the preview token (`WWP_ADMIN_PREVIEW_TOKEN`) instead.
    2. **Big screen.** From the host page's Door tab, copy the big screen link and open it on the venue's TV or projector. Choose Start. Scan the QR code with a phone from 2 m and from 4 m. Leave the screen on for 10 minutes: the "Updated" corner keeps counting and the screen does not sleep.
    3. **A new code.** On the host page, make a new door code. Within about a minute the screen says the host has a new code. Open the new screen link and see the new code on it. Shut the door and see the screen say so.
    4. **Same laptop.** On the laptop that holds the host link, open the Door tab, choose "Big screen link", then "Open the big screen in a new window", and drag that window to the projector. Make a new code again: this screen follows it by itself.
    5. **Time.** Start a round with a 1 minute timer. The screen chimes once at time, and not again on a reload.
    6. **Print.** From the host page, print the door sign, the seats and one round's pairings on the venue's printer. Each pod starts a new page, and no menu or button is on the paper.
    7. **Install** (`DRAFTS_APP.installable` is on since 2026-12-21). On an iPhone in Safari: Share, Add to Home Screen, open it from the icon, and the draft is still there. On an iPhone in Chrome: the help says to open the page in Safari. On an Android phone in Chrome: the Install button opens Chrome's own prompt. Then turn the phone to airplane mode and open the installed app, and write down what it shows: that answer decides whether drafts ever need a service worker (`docs/drafts/PAGES.md` section 8.2).
    8. **Screen readers.** With VoiceOver on the iPhone and TalkBack on the Android phone: join, rank the Cubes, find the seat, send a result. Every button says what it does and the clock is not read out each second.

    If any step fails, tell Claude which one and what the device showed.

## Later migrations

- Before applying any migration to real data, note a Time Travel bookmark (owner, remote):

  ```bash
  npx wrangler d1 time-travel info ludarium-drafts
  ```

  To undo (owner, remote), `npx wrangler d1 time-travel restore ludarium-drafts --bookmark=<bookmark>` (7 days back on the free plan, 30 on Paid). A restore undoes every write after the bookmark, so never restore during a live draft. Wrangler's help text says apply captures a backup, but its code takes none; Time Travel is the only undo.
- Migrations only add (new tables, columns, indexes). Apply one with the step 2 commands before merging the code that needs it, because every push to `main` deploys at once. Until that code deploys, the step 7 check of the newest applied migration says it is newer than the code expects; that is expected. Never edit or rename an applied file; add a new one.

## Rollback and kill switches

- **Bad code:** Workers & Pages > theludarium > Deployments, pick a good deployment, Rollback.
- **Stop new drafts:** set `DRAFTS_CREATE` to `closed` and retry the deployment. Running drafts keep working. It takes effect when the new deployment is live, not before (step 5). The start page then says "New drafts are closed right now".
- **Back to hosts only:** set `DRAFTS_CREATE` to `key` and retry the deployment. Only hosts with the host key can start drafts again.
- **Stop everything:** remove the `DRAFTS_DB` binding and redeploy. Every drafts route answers `not-set-up`; the data stays.

## When drafts stop working

| What people see | Cause | Fix |
| --- | --- | --- |
| "Drafts are resting" (answers without `X-Drafts`) | the account's daily requests are spent | wait for 00:00 UTC (7 pm in Indianapolis in winter, 8 pm in summer); Workers Paid next time (step 9) |
| One action keeps failing with a Cloudflare error page (no `X-Drafts`) while the rest works | that request passed the Worker CPU limit on the free plan, most likely starting a round (or a repair) in a pod of more than 20 players, else staging or firing a large night | nothing was written, and the page sends the same write again. If it repeats, turn on Workers Paid (step 9): a big pod that is already playing has no other way past it |
| `not-set-up` | a binding, the tables, the marker or a secret is missing, or `DRAFTS_CREATE` holds another word than `key`, `open` or `closed` | the checks of step 7 name which |
| `preview` | a preview address, or a database marked for the other place | use theludarium.com, or fix the marker (below) |
| `unavailable` | a server error | the owner list of step 7 shows the newest errors |
| `unavailable` on every call, reads too, and the owner list says "The drafts database failed" | the account's daily D1 rows are spent (on the free plan, 5 million read or 100,000 written a day, for every database on the account, so the site's Cube Library and calendar stop too). D1 then refuses every query, so the error log cannot record it; only the console line is left | wait for 00:00 UTC (7 pm in Indianapolis in winter, 8 pm in summer), or turn on Workers Paid (step 9), which lifts the limits within minutes |
| `slow` on a join, by QR too, while hosts see `door.recentJoins` at 60 | the join flood: 60 joins in one draft in 10 minutes, from any address; a big arrival can reach it with nobody doing anything wrong | a place frees as each of those joins turns 10 minutes old, whatever the hour (`retryAfterMs` is 60,000). Meanwhile a host adds the player by hand, and their phone can then re-attach to that player by QR. If the joins keep coming, rotate or shut the door |
| `slow` or `door-paused` | an hourly limit | wait for the hour; for a typed code, scan the QR code instead |

A spent quota stops every Function on the site, not only drafts, until 00:00 UTC. Static pages keep working, because Pages fails open by default; there is nothing to toggle.

A wrong marker is changed, not inserted again (owner, remote). `ludarium-drafts` must say `production`:

```bash
npx wrangler d1 execute ludarium-drafts --remote --command "UPDATE draft_meta SET value = 'production' WHERE name = 'environment'"
```

A preview database, if there is one, must say `preview`: the same command with `ludarium-drafts-preview` and `'preview'`.
