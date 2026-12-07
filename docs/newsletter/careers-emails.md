# Job applications: form and emails

Each open role at `/careers/[slug]/` has an application form: first name, last name, email, phone, and an optional resume (PDF or Word, up to 5 MB). Levi asked for the form, the tag, and the two automatic emails on 2026-12-07.

## What happens to an application

1. The form posts to the Pages Function `functions/api/apply.ts`, which checks the honeypot and Turnstile, then the fields and the file.
2. The Function emails the application to Levi through the `ludarium-notify` Worker, with the resume attached and reply-to set to the applicant. Subject: `Application: <Role>, <First Last>`.
3. The Function adds the applicant to Kit through Kit's API, sending only first name, last name, and email. The phone number and the resume never go to Kit, and the site stores nothing.
4. The same step adds the tag and starts the two emails. If Kit refuses, or the API key is missing, the application still counts and Levi gets a second short notice saying the automatic emails did not start.
5. The applicant lands on `/careers/thanks/`.

## Kit setup

| Piece | Kit | Notes |
| --- | --- | --- |
| Tag | `job-applicant` 26999456 | Tells applicants apart from every other subscriber. |
| API key | A Kit v4 key, stored as the secret `KIT_API_KEY` on the Cloudflare Pages project (Production and Preview) | Created in Kit under Settings > Developer. The Function makes three calls with it: create the subscriber (already confirmed, so no confirmation email), add the tag, start the sequence. |
| Sequence | **Careers: Job applications** 3003235 | Template The Ludarium (5748835), 8:00 AM Eastern. Email 1 at once, email 2 after 1 day. |
| Form and rule (not used) | Form **Careers: Job applications** 10297268 and rule 5751284 | The first version posted to this form's public address. Kit holds sign-ups that come from a server as suspected bots, so the site moved to the API on 2026-12-07. Both can stay in Kit or be deleted. |

Applicants join no letter unless they click a join link in email 2. The four one-click join links are `letterJoinUrl()` in `src/lib/letters.ts`. Kit's link-trigger rules match the exact URL, so copy them from there, never by hand.

A person who applies twice gets the two emails once. Kit does not restart a sequence someone has already been through. Levi still gets both applications.

## Email 1: we received it (sends at once)

**Subject:** Careers: We received your application (body opens with THE LUDARIUM CAREERS · EMAIL 1 OF 2)
**Preview:** We have it, and we will be looking at it.

> Hi {{ subscriber.first_name | default: "there" }},
>
> Thank you for applying to work with The Ludarium. We received your application, and we will be looking at it.
>
> We read every application ourselves. If you look like a fit, we will write to set up a short call.
>
> Want to add something, or fix a detail? Reply to this email and it comes straight to me.
>
> Levi
> The Ludarium

## Email 2: the letters (one day later)

**Subject:** Careers: Five short letters, if you want them (body opens with THE LUDARIUM CAREERS · EMAIL 2 OF 2)
**Preview:** Pick any of them, or none. It has no effect on your application.

> Hi {{ subscriber.first_name | default: "there" }},
>
> Applying didn't sign you up for anything else, and joining or not has no effect on your application. But if you'd like to see what we do week to week, The Ludarium writes five short weekly letters. Join any of them with one click, or none at all.
>
> **The General letter** (Fridays). The big picture: one idea about playing together, one game and who it's for, the best of what we published, and the highlights from the other letters. → Join the General letter
>
> **The Tabletop letter** (Tuesdays). The games themselves: one game worth trying, one hosting or teaching idea, the newest guides, and new free Academy lessons. → Join the Tabletop letter
>
> **The Design letter** (Mondays). Tabletop game design: one design idea worth stealing, one game taken apart to see why it works, and a prototyping or playtesting tip. → Join the Design letter
>
> **The Cube letter** (Wednesdays). Magic Cube, every week: what's new from us, one Cube or creator worth your attention, and Cube Commonwealth news. → Join the Cube letter
>
> **The Industry letter** (Thursdays). The business of tabletop: the week's news and what it means, one number worth knowing, and one company doing something smart. → Join the Industry letter
>
> Each link adds you to that letter right away. No form to fill in, and every letter has an unsubscribe link.
>
> Not for you? Nothing to do. This is the last automatic email about your application. Anything more comes from a person.
>
> Levi
> The Ludarium

The four letter paragraphs are the same ones the Game Night Planning Kit's second email uses (`game-night-kit-emails.md`). Change them in both places together.

## Changing things

- **Wording:** edit the email in Kit (Sequences, Careers: Job applications), publish the change, and update this file.
- **Kit key:** to replace it, make a new key in Kit (Settings > Developer), run `npx wrangler pages secret put KIT_API_KEY --project-name theludarium` (and again with `--env preview`), then redeploy the site so the Function picks it up. Never put the key in this repo.
- **Tag or sequence:** the IDs are `KIT_APPLICATIONS` in `src/lib/careers.ts`.
- **Fields or file rules:** `functions/api/apply.ts` (limits, file types) and `src/components/ApplicationForm.astro` (the form and its messages). Tests: `tests/apply.test.ts`.
- **Require a resume:** today it is optional. To require it, add `required` to the file input and return `missing` from `parseApplication` when `resume` is null.
- **Attachments:** the `ludarium-notify` Worker takes one optional file per notice (`workers/notify/src/mime.ts`). Redeploy the Worker after changing it: `npx wrangler deploy -c workers/notify/wrangler.toml`.
