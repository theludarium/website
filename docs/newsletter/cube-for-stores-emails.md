# Cube for Stores: emails

The emails for the two Cube as a Service signups. All of it is live in Kit since 2026-12-13: the forms, the rules, the sequence and these emails. When you change an email here, change it in Kit too.

Cube as a Service (`/cube-as-a-service/`) has two email signups, both for game stores:

1. **The Cube Night Profit Calculator** (`/cube-as-a-service/calculator/` and the course page). The calculator works on the page with no email. A store that wants the one-page copy and the free course by email gives first name, email, store name and city. Kit sends a confirmation email; once they confirm, the five emails below go out over ten days. Emails 1 to 3 walk through the six lessons of Cube Night for Game Stores, email 4 offers the DIY Kit (a waitlist for now), and email 5 offers a Strategy Session.
2. **The DIY Kit waitlist** (`/cube-as-a-service/#kit`). The page promises one email, when the Kit is ready. So this form gets the confirmation email and nothing else until launch. It does not start the five emails.

Neither signup joins a Ludarium letter (Levi's rule: an offer signup is not newsletter consent). Both go to their own segment, Cube for Stores.

## House rules for these emails

- No prices. Every price lives on the page, in `src/lib/cube-as-a-service.ts`, so a price change never leaves an old number in an inbox. The sample night's entry fees ($10 a seat, $160 a night) are examples, not prices of ours.
- No em dashes. Plain words, short sentences. Sent as Levi, replies to hello@theludarium.com.
- Subject prefix `Cube for Stores:` and the body label `CUBE FOR STORES · EMAIL X OF 5` above the greeting (small, bold, `#7f5510`, 12px), as every automated series has (`KIT-SETUP.md`, "Series labels").
- The main link is a bold link alone on its own line, which the Kit template turns into the button. One button per email. Other links stay plain and sit inside sentences or on their own line without bold.
- Every link to theludarium.com carries `?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-<n>`. A link to a spot on the page puts the tags before the `#`.
- No affiliate links and no Amazon links.
- All six lessons must be published before the sequence goes live. Emails 1 to 3 link to them.

## First: Google Analytics

Done 2026-12-13: three key events in GA4 from page views of the thank-you pages (Admin, Events, Create event, page_view where the URL contains the path), counted once per session with no value, like `corporate_inquiry`. Key events count only from the day they are made, and the booking form has worked since the pages went live.

- `cube_store_inquiry`: `/cube-as-a-service/thanks/`
- `cube_calculator_signup`: `/cube-as-a-service/calculator/thanks/` (the course signup uses this page too)
- `cube_kit_waitlist`: `/cube-as-a-service/kit-waitlist/thanks/`

The pages also send `cube_night_calc` and `cube_service_interact`. Both carry `widget` and `choice`, which are custom dimensions already.

## Kit setup

Done 2026-12-13, in this order. The pages went live before the forms existed, so until the last row was done the live pages showed an email link in place of each signup form. Test one real signup on each form. Use the live site, not a preview: the redirects and the links in the emails go to theludarium.com.

| Piece | Kit | Notes |
| --- | --- | --- |
| Custom fields | `store_name`, `store_city` | Create once: **Subscribers**, open any profile, **Custom Fields > Add new**. Until they exist Kit quietly drops what the forms send. |
| Tags | `cube-for-stores`, `cube-kit-waitlist` | The first marks every store signup. The second marks stores waiting for the Kit. |
| Segment | **Cube for Stores**: subscribers with the tag `cube-for-stores` | Its own segment. Never add it to a Ludarium Letters segment or send a letter to it. |
| Form | **Offer: Cube Night Profit Calculator** (new) | Duplicate an existing offer form so the design and double opt-in carry over. Replace the copied confirmation email with "Confirmation email: the calculator" below. Fields: first name, email, `store_name`, `store_city`. Redirect after subscribing: `https://theludarium.com/cube-as-a-service/calculator/thanks/`. After confirming: `https://theludarium.com/cube-as-a-service/calculator/confirmed/`. Kit badge off. |
| Form | **Waitlist: Cube Night in a Box** (new) | Made the same way, with the same fields. Replace the copied confirmation email with "Confirmation email: the Kit waitlist" below. Redirect after subscribing: `https://theludarium.com/cube-as-a-service/kit-waitlist/thanks/`. After confirming: `https://theludarium.com/cube-as-a-service/kit-waitlist/confirmed/`. Kit badge off. |
| Sequence | **Offer: Cube for Stores** (new) | Template The Ludarium (5748835), 8:00 AM Eastern. Email 1 at once, email 2 after 2 days, email 3 after 2 days, email 4 after 2 days, email 5 after 3 days. Publish every email and set the sequence to Active, or nothing sends. |
| Rule | Calculator form subscribes → tag `cube-for-stores` + sequence **Offer: Cube for Stores** | Kit runs form rules only after the reader confirms, so email 1 lands right after the confirm click. |
| Rule | Waitlist form subscribes → tags `cube-for-stores` and `cube-kit-waitlist` | No sequence. These stores get one email, at launch. |
| Site | `KIT_CUBE_STORES_FORMS` in `src/lib/config.ts` | Paste each form's `action` address from its HTML embed (`https://app.kit.com/forms/<id>/subscriptions`). Until then the live site shows an email link instead of the form, and previews show the form with a reminder. |

**Kit IDs (2026-12-13):** custom fields `store_name` 1468727 and `store_city` 1468728; tags `cube-for-stores` 27331763 and `cube-kit-waitlist` 27331764; segment Cube for Stores 617018; form Offer: Cube Night Profit Calculator 10328752; form Waitlist: Cube Night in a Box 10328753; sequence Offer: Cube for Stores 3012947 (emails 10732278, 10732279, 10732281, 10732282, 10732284); rules 5763290 (calculator form) and 5763291 (waitlist form). Both forms were copied from the free-download template form 10298135, so their confirmation emails open with "Hi," and sign off "The Ludarium", like the other offer forms.

A store on the waitlist that later asks for the calculator gets the five emails too, which is fine: they asked for both.

## Confirmation email: the calculator

**Subject:** Confirm, and your Cube night calculator is on its way

> Hi {{ subscriber.first_name | default: "there" }},
>
> One click and it is yours. Confirm your email below, and the one-page Cube Night Profit Calculator lands in your inbox right after, with the first two lessons of our free course for game stores.
>
> [Confirm and send my calculator]
>
> This does not sign you up for a newsletter. Didn't ask for this? Ignore this email and you won't hear from us.

## Confirmation email: the Kit waitlist

**Subject:** Confirm your store's spot on the Kit waitlist

> Hi {{ subscriber.first_name | default: "there" }},
>
> One click puts your store on the waitlist for Cube Night in a Box, our do-it-yourself Kit for starting a weekly Cube night.
>
> [Confirm my spot]
>
> We will email you once, when the Kit is ready. This does not sign you up for a newsletter. Didn't ask for this? Ignore this email and you won't hear from us.

## Email 1: the calculator and lessons 1 and 2 (sends at once)

**Subject:** Cube for Stores: Your one-page calculator, and the first two lessons (body opens with CUBE FOR STORES · EMAIL 1 OF 5)
**Preview:** Print it, fill in your own night, and see what the tables could bring in.

> Hi {{ subscriber.first_name | default: "there" }},
>
> Here is your one-page Cube Night Profit Calculator. It prints on a single sheet, with our sample night in one column and an empty column for your store.
>
> **[Open your one-page calculator →](https://theludarium.com/cube-as-a-service/calculator/sheet/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-1)**
>
> The sample night is two pods of eight players at a $10 entry fee. That is $160 a night in entry fees, before prizes. It is a sample, not a forecast. Your night, your fee and your prize payout go in the second column.
>
> The calculator is step one of a free course, Cube Night for Game Stores: six short lessons, about five minutes each. I will send them two at a time. Here are the first two.
>
> - [Lesson 1: What a Cube night is worth to your game store](https://theludarium.com/cube-as-a-service/course/what-a-cube-night-is-worth/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-1). What stores list for a Cube night (free is common), what comes out for prizes, and what the night costs you in staff time.
> - [Lesson 2: Choosing a Cube for your game store](https://theludarium.com/cube-as-a-service/course/choosing-a-cube-for-your-store/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-1). Who the Cube is for, how many cards it needs, what to settle about stand-in cards, which power level and theme fit, and how to price the cards before you buy.
>
> One thing to know up front: getting the calculator did not sign you up for a newsletter. You will get five emails from me about Cube night, and then they stop.
>
> Levi
> The Ludarium

## Email 2: lessons 3 and 4 (two days later)

**Subject:** Cube for Stores: Build the box, then run the night (body opens with CUBE FOR STORES · EMAIL 2 OF 5)
**Preview:** A store Cube is shared equipment. A Cube night is a show with a clock.

> Hi {{ subscriber.first_name | default: "there" }},
>
> Two lessons today. The first is about the box of cards. The second is about the night you run with it.
>
> A store Cube is shared equipment, like a demo copy of a board game. Many hands touch it every week, so it needs one kind of sleeve, one home behind the counter and one person who counts it out and back in.
>
> **[Read lesson 3: Building and caring for a store Cube →](https://theludarium.com/cube-as-a-service/course/building-and-caring-for-a-store-cube/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-2)**
>
> Then the night itself. A night that starts and ends when you said it would is one players can plan around. Lesson 4 covers the clock: a draft with a pick timer, timed rounds, and a host whose job is the people and the time, not the cards.
>
> [Lesson 4: How to run a Cube night at your game store](https://theludarium.com/cube-as-a-service/course/how-to-run-a-cube-night/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-2)
>
> If you read only one, read lesson 4 before you pick a date. Lesson 5, in the next email, covers who to invite before you post it.
>
> Levi
> The Ludarium

## Email 3: lessons 5 and 6 (two days later)

**Subject:** Cube for Stores: Fill the table, then count it (body opens with CUBE FOR STORES · EMAIL 3 OF 5)
**Preview:** Fill the table by invitation, not by announcement. Then six numbers tell you how the night is doing.

> Hi {{ subscriber.first_name | default: "there" }},
>
> The last two lessons are about people and numbers.
>
> A post tells people the night exists. An invitation, one person at a time, asks them to come. Lesson 5 covers invitations, name tags, and how a regular becomes your next host.
>
> **[Read lesson 5: Growing your Cube night →](https://theludarium.com/cube-as-a-service/course/growing-your-cube-night/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-3)**
>
> Lesson 6 is the scoreboard. Six numbers, counted the same way every night, tell you whether the night is healthy and when it is time for a second pod.
>
> [Lesson 6: Measuring and scaling your Cube night](https://theludarium.com/cube-as-a-service/course/measuring-and-scaling-cube-night/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-3)
>
> That is the whole course. The lessons cover the why and the what. Two more emails from me cover the how: one way to do it yourself, and one way to have us do it with you.
>
> Levi
> The Ludarium

## Email 4: the DIY Kit waitlist (two days later)

This email holds only while the Kit is coming soon. When the Kit goes on sale, change the preview line, the paragraph that says it is not for sale yet, and the button, here and in Kit.

**Subject:** Cube for Stores: Cube Night in a Box (body opens with CUBE FOR STORES · EMAIL 4 OF 5)
**Preview:** The do-it-yourself Kit is coming. Here is what is in it, and how to get on the list.

> Hi {{ subscriber.first_name | default: "there" }},
>
> The course tells you what a good Cube night needs. The Kit hands you the pieces.
>
> Cube Night in a Box is a four-week build your own team runs:
>
> - **Week 1:** pick a night, an entry fee and a Cube style, with starter Cube lists for three budgets.
> - **Week 2:** pull singles, fill the gaps, then sleeve and list the Cube.
> - **Week 3:** train a host and invite your first players, with the host script and the invitation templates.
> - **Week 4:** run launch night and review the numbers.
>
> It comes with a facilitator guide, worksheets, short videos and printables you can brand for your store.
>
> It is not for sale yet. We will write it from what our pilot stores teach us, so it reflects what happens in a real store. If you want to hear the day it is ready, put your store on the waitlist.
>
> **[Join the Kit waitlist →](https://theludarium.com/cube-as-a-service/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-4#kit)**
>
> One plain fact before you plan a budget: the Kit does not include cards. Your store builds the Cube from its own singles and buys any missing cards itself.
>
> Levi
> The Ludarium

## Email 5: the Strategy Session (three days later)

The pilot paragraph in this email holds only while the pilot is open. When the third pilot store signs (`CUBE_PILOT.open = false` in `src/lib/cube-as-a-service.ts`), delete that paragraph here and in Kit, because the form stops offering the pilot choice.

**Subject:** Cube for Stores: Want us to plan it with you? (body opens with CUBE FOR STORES · EMAIL 5 OF 5)
**Preview:** Ninety minutes, and you leave with a one-page Cube night plan for your store.

> Hi {{ subscriber.first_name | default: "there" }},
>
> Last email in this series. If you would rather plan your Cube night with someone than from a course, this one is for you.
>
> A Strategy Session is 90 minutes with a Ludarium strategist, in your store or on video, for up to four of your decision-makers. We look at your space, your staff and your players. You leave with a one-page Cube night plan: your night, your format, your entry fee, your Cube type and your first date.
>
> **[Book a Strategy Session →](https://theludarium.com/cube-as-a-service/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-5#book)**
>
> The form takes a minute or two, and you pay nothing to send it. The price is on the page, along with the longer formats, up to one where we build the Cube with you and host your first nights. Cards are not included in any of them.
>
> Is your store in the Indianapolis area? The first three stores to sign up as pilots get our longest program at a lower price. In return, we ask for a case study, photos and a call with future buyers. Pick "Indianapolis pilot offer" on the same form.
>
> Not ready? Nothing to do. The [free course](https://theludarium.com/cube-as-a-service/course/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-5) and the [calculator](https://theludarium.com/cube-as-a-service/calculator/?utm_source=kit&utm_medium=email&utm_campaign=cube-for-stores&utm_content=email-5) stay free on the site. And if you have a question about your own store, hit reply. I read every reply.
>
> Levi
> The Ludarium

## Later: the Kit launch email

Not written yet. When Cube Night in a Box goes on sale, one email goes to the tag `cube-kit-waitlist` with the launch price and the link (the one exception to the no-prices rule above). Write it then, with the real contents and price, and put "Cards are not included in any price." beside the price.

Change the site before that email sends, so its link lands on a page that sells the Kit. Set `comingSoon` to false on the Kit in `src/lib/cube-as-a-service.ts`. That takes off the "Coming soon" flags and the words "when it is ready". These are changed by hand: email 4 above, the Kit section's text, price line and form in `src/pages/cube-as-a-service/index.astro` (the form becomes a buy button), the Kit link in `ServiceLadder.astro`, the Kit button in `CUBE_LESSON_ACTIONS`, the question about the Kit in `course/index.astro`, and the words "(coming soon)" after "DIY Kit" near the end of all six lessons in `src/content/store-course/`. Also by hand: the words about the waitlist in `src/pages/privacy/index.astro` and in the `/cube-as-a-service/` row of `CLAUDE.md`. When the launch price ends, delete `launchPrice` from the Kit too: the ladder's "at launch" line and the price search engines read both come from it.

Every store that booked an in-person format before the Kit went on sale, the pilot stores included, was promised the Kit free "when it is ready". Send it to each of them the same day.
