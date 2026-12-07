# Game Night Planning Kit: emails

The kit is free (Levi's call, 2026-12-04). It lives at `/game-night-kit/`. The visitor gives first name, last name and email; Kit sends a confirmation email; once they confirm, the sequence sends the kit and then, two days later, one email about Ludarium Letters. The offer never joins a letter by itself (DECISIONS.md, 2026-10-29); email 2 asks, with one-click join links.

## Kit setup

| Piece | Kit | Notes |
| --- | --- | --- |
| Form | **Offer: Game Night Planning Kit** 10284941 | Duplicated from Under the Couch. Double opt-in. Redirect after subscribing: `/game-night-kit/thanks/`. After confirming: `/game-night-kit/confirmed/`. Kit badge off. |
| Sequence | **Offer: Game Night Planning Kit** 2999758 | Template The Ludarium (5748835), 8:00 AM Eastern. Email 1 at once, email 2 after 2 days. |
| Rule | Form 10284941 subscribes → tag `game-night-kit` + sequence 2999758 | |
| Files | `public/downloads/the-game-night-planning-kit.pdf` and `-ink-saver.pdf` | Served with `X-Robots-Tag: noindex` (see `public/_headers`). |

The four one-click join links are `letterJoinUrl()` in `src/lib/letters.ts`. Kit's link-trigger rules match the exact URL, so copy them from there, never by hand.

## Confirmation email

**Subject:** Confirm, and your Game Night Planning Kit is on its way

> Hi {{ subscriber.first_name | default: "there" }},
>
> One click and the kit is yours. Confirm your email below, and the Game Night Planning Kit lands in your inbox right after.
>
> [Confirm and send my kit]
>
> Didn't ask for this? Ignore this email and you won't hear from us.

## Email 1: the kit (sends at once)

**Subject:** Game Night Kit: Your Game Night Planning Kit (body opens with GAME NIGHT KIT · EMAIL 1 OF 2)
**Preview:** Two PDFs: full color, and an ink saver for the home printer.

> Hi {{ subscriber.first_name | default: "there" }},
>
> Here's your Game Night Planning Kit.
>
> **Download the kit (full color)**
> **Download the ink-saver version** (white background, prints well in black and white)
>
> It's 15 fill-in pages for planning the night, inviting people, picking games that fit your table, keeping score, and turning one good night into a monthly habit. Print as many copies as you need for your own table.
>
> Three pages to start with:
> - **The host's plan.** One page for the date, the guests, the games and the food.
> - **Messages to send.** Six fill-in texts, from the first invite to the thank you the next day.
> - **The game picker.** Match the games on your shelf to the people actually coming.
>
> Hit reply and tell me how your next game night goes. I read every reply.
>
> Levi
> The Ludarium

## Email 2: the letters (two days later)

**Subject:** Game Night Kit: Want more nights like this one? (body opens with GAME NIGHT KIT · EMAIL 2 OF 2)
**Preview:** Five short weekly letters. Pick any of them, or none.

> Hi {{ subscriber.first_name | default: "there" }},
>
> Getting the kit didn't sign you up for anything else. But if you'd like more ideas like the ones in it, The Ludarium writes five short weekly letters. Join any of them with one click, or none at all.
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
> Not for you? Nothing to do. This is the last email about the kit.
>
> Levi
> The Ludarium
