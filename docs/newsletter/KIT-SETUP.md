# Newsletter setup: Kit and hello@theludarium.com

The site's signup forms are already built. They post straight to Kit and need only each Kit form's address. This guide is the part only Levi can do: accounts, DNS, and Kit settings. About 30 minutes. Menu names below match Kit and Cloudflare as of October 2026; if a label has moved, search the settings for the words in bold.

Decisions (2026-10-21): send from **hello@theludarium.com**, **double opt-in** (people confirm by email), a **PO box or virtual mailbox** for the legally required mailing address, and a welcome email drafted in `docs/newsletter/emails.md`.

## 1. Make hello@theludarium.com (Cloudflare Email Routing, free)

1. In the Cloudflare dashboard, open **theludarium.com**, then **Email > Email Routing**, and click **Get started**.
2. Custom address: `hello`. Action: **Send to an email**. Destination: your Gmail.
3. Cloudflare emails your Gmail a verification link. Click it.
4. When Cloudflare offers to add the DNS records (MX and a TXT record starting `v=spf1`), click **Add records and enable**.
5. Test: send a message to hello@theludarium.com from another account. It should land in your Gmail.

Replies: you will read hello@ mail in Gmail. Replying from Gmail shows your Gmail address, which is fine for now.

## 2. A mailing address for the email footer

US law (CAN-SPAM) requires a physical postal address in every marketing email. Use a USPS PO box or a virtual mailbox service, not your home. Kit asks for it during account setup; you can start with a placeholder only if Kit allows saving, but do not send any email until the real address is in.

## 3. Create the Kit account

1. Sign up at kit.com with **hello@theludarium.com** as the login email (you will receive Kit's mail through the forwarding from step 1). The free Newsletter plan covers what we need to start.
2. Creator or business name: **The Ludarium**.
3. Sender: name **The Ludarium**, address **hello@theludarium.com**.
4. Mailing address: the PO box or virtual address from step 2.

## 4. Verify the domain in Kit (DNS in Cloudflare)

This lets Kit send as hello@theludarium.com without landing in spam.

1. In Kit, find **Settings > Email > Sending domain** (or **Domain authentication**) and add `theludarium.com`.
2. Kit shows a few DNS records, usually CNAME records. In Cloudflare, **theludarium.com > DNS > Records > Add record** for each one, copying the type, name, and value exactly.
3. Important: set each new record's **Proxy status to DNS only** (grey cloud, not orange). Proxied records break email verification.
4. If Kit asks for a **TXT record starting `v=spf1`** on the root domain, do not add a second one. A domain can have only one SPF record, and Email Routing already made one. Send me both values and I will merge them into one line.
5. Back in Kit, click **Verify**. DNS can take a few minutes to an hour.

## 5. Form 1: The Ludarium newsletter

1. **Grow > Landing Pages & Forms > Create new > Form > Inline**. Pick any template; the site uses its own design, so the look in Kit does not matter.
2. Name it **The Ludarium newsletter**.
3. In the form's **Settings**:
   - **Incentive**: turn on **Send incentive email** (this is double opt-in). Use the confirmation email copy in `docs/newsletter/emails.md`.
   - **Redirect after confirmation**: `https://theludarium.com/newsletter/confirmed/`
   - **Success**: choose **Redirect to an external page**: `https://theludarium.com/newsletter/thanks/`
4. Save.
5. **Embed > HTML**. In the code, find `action="https://app.kit.com/forms/1234567/subscriptions"` and copy that whole address. Also check the email input's name; it should be `email_address`.

## 6. Form 2: Indianapolis lounge waitlist

1. Create a second inline form named **Lounge waitlist: Indianapolis**.
2. Same incentive setting (double opt-in) and confirmation email.
   - **Redirect after confirmation**: `https://theludarium.com/newsletter/confirmed/`
   - **Success** redirect: `https://theludarium.com/lounges/thanks/`
3. Custom fields: in **Grow > Subscribers**, open the field settings and add four custom fields with exactly these keys: `last_name`, `zip_code`, `plays`, `visit_frequency`. (First name and email are built in; Kit has no built-in last name.)
4. Tag: in **Automate > Rules**, add a rule: trigger **Subscribes to a form: Lounge waitlist: Indianapolis**, action **Add tag: `lounge-indianapolis`**. Future cities reuse the pattern (`lounge-<city>`).
5. Copy its `action` address from **Embed > HTML**, as above.

## 7. The welcome email

In **Automate > Sequences**, create a sequence **Welcome**, paste the welcome email from `docs/newsletter/emails.md` as email 1 (send immediately), then add a rule: trigger **Subscribes to a form** (both forms), action **Subscribe to sequence: Welcome**. Add more emails to the sequence later if you want a short series.

## 8. Send Claude the two form addresses

Paste the two `action` addresses into the chat. Claude puts them in `src/lib/config.ts`, builds a preview, and tests a real signup with you. Nothing goes live until you approve the merge.

## Ludarium Letters: five newsletters, five forms (2026-10-28; Design added 2026-12-07)

Ludarium Letters is five newsletters, each a weekly broadcast on its own day to its own Kit segment, so a reader only gets the letters they asked for. Course signups (the Academy forms) never join a letter.

| Letter | Kit form | Tag | Segment | Send day |
| --- | --- | --- | --- | --- |
| Ludarium Letters - General | 10079099 (the original newsletter form, renamed) | `LL: General` | LL - General | Friday |
| Ludarium Letters - Cube | 10111145 | `LL: Cube` | LL - Cube | Wednesday |
| Ludarium Letters - Industry | 10111152 | `LL: Industry` | LL - Industry | Thursday |
| Ludarium Letters - Tabletop | 10111160 | `LL: Tabletop` | LL - Tabletop | Tuesday |
| Ludarium Letters - Design (2026-12-07) | 10298358 | `LL: Design` (27003481) | LL - Design (615126) | Monday |

The Design form (10298358) is a copy of the Tabletop form; its rule 5751795 adds `LL: Design` and starts Welcome - Design (3003799). Game Design articles offer the Design letter at their end.

All four forms are inline (Clare template; the site uses its own design), with **Send confirmation email** on (double opt-in), success redirect `https://theludarium.com/newsletter/thanks/`, and after-confirmation redirect `https://theludarium.com/newsletter/confirmed/`. The tags and the segments (each one filter: has that tag) already exist in Kit.

On the site, `KIT_LETTERS_FORMS` in `src/lib/config.ts` holds the five form addresses. `NewsletterForm.astro` takes `letters="cube"` (or `tabletop`, `design`, `industry`); with nothing passed it joins General. `/newsletter/` has the General form in its hero and a card with a form for each letter below it (anchors `#general`, `#design`, `#cube`, `#tabletop`, `#industry`). Article pages pick the letter from the category (`letters` on each entry in `src/lib/site.ts`: Magic & Cube joins Cube; Game Design joins Design; What to Play, How to Play and Game Shelf join Tabletop; the rest join General), and an article can override that with `letters:` in its frontmatter.

Still to do in Kit, one per letter:

1. **Automate > Rules**: trigger **Subscribes to a form: Ludarium Letters - Cube**, actions **Add tag: `LL: Cube`** and **Subscribe to sequence: Welcome - Cube** (once that sequence exists). Same for General, Tabletop and Industry. A Visual Automation with the form as its entry point does the same job.
2. **Automate > Sequences**: a three-email welcome sequence per letter, written in `letters-welcome-emails.md` with the Kit settings for each. The General one is the existing "Welcome" sequence (2939465), renamed and extended. Publish each email and set the sequence to Active, or nothing sends.
3. Send each weekly broadcast to its segment only, never to All subscribers.

## One-click join (2026-12-02)

Course students are already confirmed subscribers, so a link in a course email can add them to a letter with one click and no second form. Five Kit link-trigger rules, one per letter, each matching an exact URL from `letterJoinUrl()` in `src/lib/letters.ts`:

| Rule | Link | Actions |
| --- | --- | --- |
| 5743249 Letters: join General | `/newsletter/joined/general/?utm_source=kit&utm_medium=email&utm_campaign=letters&utm_content=join-general` | Add tag `LL: General`, subscribe to Welcome - General |
| 5743250 Letters: join Tabletop | same pattern, `tabletop` | `LL: Tabletop`, Welcome - Tabletop |
| 5743251 Letters: join Cube | same pattern, `cube` | `LL: Cube`, Welcome - Cube |
| 5743252 Letters: join Industry | same pattern, `industry` | `LL: Industry`, Welcome - Industry |
| 5751796 Letters: join Design | same pattern, `design` | `LL: Design`, Welcome - Design (3003799) |

Kit matches the whole URL, so the links must keep these exact UTM tags. The link lands on `/newsletter/joined/<letter>/`, which only confirms; Kit has already tagged them by then. The page tells anyone who clicked by mistake to reply to the welcome email (Kit's own unsubscribe link would also end their lessons).

Where the links appear: every course sequence (the 35 "Course:" sequences, plus Catan L0) has a standalone email "Want more than <Game>?" right after lesson 3, and every last lesson (Catan: "Six levels. Forty lessons. You did it.") has a short letters block above the signature. Magic and Cube draft lead with the Cube letter; everything else leads with Tabletop. `scripts/course-emails.mjs` builds both for new courses. Use the same links anywhere else a confirmed subscriber reads, such as offer series or broadcasts.

## Job applications (2026-12-07)

The application form on each `/careers/[slug]/` page adds applicants to Kit through Kit's API (secret `KIT_API_KEY` on the Pages project). They are confirmed at once, tagged `job-applicant`, and put in the sequence **Careers: Job applications**, which sends two emails: "we received your application" right away, and the letters invitation a day later. Full map and wording: `careers-emails.md`.

## Free downloads (2026-12-07)

Twenty Kit forms, one per free download, plus the sequence "Free Downloads: Letters invite" (3003706). IDs, emails and how to add one: `docs/newsletter/free-downloads.md`.

## Later

- **Malaphors form: done 2026-10-22.** Form 10080181 "Malaphor submissions" (fields `last_name`, `malaphor`, `parents`, `context`; rule tags `malaphors`; success redirect `/malaphors/thanks/`, after confirmation `/malaphors/confirmed/`).
- **Academy waitlist** (`academy` plus a per-course tag such as `academy-game-design`): when the Academy page gets its form.
- **Sending from Gmail as hello@**: needs an SMTP service; skip until replies from your Gmail address become a problem.

## Last names (added 2026-10-22)

The waitlist, malaphor, and Academy forms ask for first and last name. Kit stores first name on its own, but last name is a custom field: create it once, in **Subscribers**, open any profile, **Custom Fields > Add new**, named exactly `last_name`. Every form then fills it. Until it exists, Kit quietly drops the last name and the signup still works.

## Tag every link to the site (added 2026-11-03)

Kit wraps links for click tracking, which strips the referrer, so without tags every newsletter click lands in Google Analytics as Direct. Every link to theludarium.com in a Kit email carries UTM tags:

- Weekly letters (broadcasts): `?utm_source=kit&utm_medium=email&utm_campaign=letters-<letter>&utm_content=<yyyy-mm-dd>`, where `<letter>` is general, design, cube, tabletop, or industry.
- Welcome sequences: `utm_campaign=welcome-<letter>` (or `welcome-indianapolis`) and `utm_content=email-<n>`; already in `letters-welcome-emails.md` and `emails.md`.
- Course and Guild emails: added by `scripts/course-emails.mjs` and `scripts/guild-emails.mjs`.

Links to other sites stay untagged.

## Series labels on every automated email (2026-12-04)

Levi gets every Ludarium email and could not tell them apart, so every sequence email now says which series it is from, in two places:

- **Subject prefix:** `<Series>: <subject>`, for example `Wingspan Course: The mistakes every new Wingspan table makes`.
- **Body label:** a small bold line above the greeting, Lamplight dark (`#7f5510`), 12px, for example `WINGSPAN COURSE · EMAIL 4 OF 19`. The count is the live (published) emails in that sequence, in order.

| Sequence | Subject prefix | Body label |
| --- | --- | --- |
| Course: <Game> | `<Game> Course` (short names: Magic, Dune Imperium, Brass Birmingham, Cube Draft) | `<GAME> COURSE · EMAIL X OF N` |
| Course: Guild of Game Guides | `Guild` | `GUILD OF GAME GUIDES · EMAIL X OF N` |
| Catan: Welcome / Catan L0 to L5 | `Catan Ladder` / `Catan L0` ... `Catan L5` | `CATAN LADDER WELCOME` / `CATAN LADDER · L0 SETTLER · EMAIL X OF N` |
| Game Shelf 1 to 6 | `Game Shelf N` | `GAME SHELF N · <SERIES NAME> · EMAIL X OF N` |
| Welcome - General, Cube, Tabletop, Industry | `General Letter`, `Cube Letter`, ... | `GENERAL LETTER WELCOME · EMAIL X OF N` |
| Welcome: Indianapolis waitlist | `Indy Lounge` | `INDIANAPOLIS LOUNGE WAITLIST · EMAIL 1 OF 1` |
| Offer: Game Night Planning Kit | `Game Night Kit` | `GAME NIGHT KIT · EMAIL X OF N` |
| Careers: Job applications | `Careers` | `THE LUDARIUM CAREERS · EMAIL X OF N` |
| Offer: Cube for Stores (drafted 2026-12-11, not in Kit yet; `cube-for-stores-emails.md`) | `Cube for Stores` | `CUBE FOR STORES · EMAIL X OF 5` |

Letter broadcasts get the prefix too (`Tabletop Letter: ...`); their header already names the letter (revenue-ops `letters/README.md`).

**Any new sequence or email follows the same pattern.** `scripts/course-emails.mjs` and `scripts/guild-emails.mjs` add both for courses. When an email is added to or removed from a sequence, renumber the `X OF N` labels in that sequence. The 2026-12-04 pass kept a copy of every email as it was in the browser's IndexedDB on app.kit.com (database `ludarium-label-backup`), and Kit's own version history holds the earlier versions.

## The main link is a button (2026-12-11)

Levi asked for the main call to action in every email ("Read lesson 9") to be a button that stands out. The rule lives in the two Kit email templates, **The Ludarium** (5748835) and **The Ludarium Academy** (5748921), not in the emails:

- **A bold link alone on its own line becomes the button**: a Lamplight pill with Walnut text, full width on a phone. In HTML that is `<p><a href="..."><strong>Read lesson 9 &rarr;</strong></a></p>`. In Kit's editor it is a line that holds one link, with the link text bold.
- **Never make a link inside a sentence bold.** It would draw a pill in the middle of the line. Links in running text stay plain.
- One button per email where possible. The "Want more than <Game>?" emails carry four on purpose, one per letter.
- A second link that should stay quiet goes on its own line without bold.
- End the button text with an arrow (`&rarr;`) to match the lessons.
- The weekly letters have their own button, made by the letters tool. Template sources and the full note: `letters/README.md` in the `revenue-ops` repo.

All 891 main links already written this way became buttons with no edit. The 36 last-lesson emails had four bold "Add me to the ... letter" links inside sentences; they are plain links now, and `scripts/course-emails.mjs` writes them plain.

## Saving an email through Kit's editor endpoints: keep `version` at 2

When a script saves an email body (`POST /editor/document_versions/<docId>`, then `/publish`), send `version: 2`, the number every email made in Kit's editor carries. Do not add one to it. An email saved with `version` 3 or higher still sends correctly, but Kit's editor opens it as an empty page ("Add content..."), and saving from that page would wipe the email. Found 2026-12-11 on 37 emails (the 36 last lessons and one Cube Design Studio email); all were saved again with `version: 2` and open normally. After any scripted save, open one of the emails in Kit's editor and check that the text shows.
