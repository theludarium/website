# Free downloads: Kit setup and emails

Since 2026-12-07 every PDF and zip The Ludarium used to sell on Lemon Squeezy is free for an
email address (Levi: "remove prices from downloadable assets and convert them to capture their
email address, which we will monetize via email revenue"). The Guild capstone review and the
Fourthwall tees stay paid.

The list of downloads, their files and their Kit form IDs is `src/lib/downloads.ts`.

## How one download works

1. **Landing page** `/downloads/<slug>/` (or the course teach-card offer) shows `DownloadForm`:
   first name and email, posted straight to that item's Kit form. An item with `askLastName`
   (the Passport) also asks for a last name, saved to Kit's `last_name` custom field. The Kit
   form needs no change for that: Kit saves any posted field the account already has.
2. **Kit form** (double opt-in) redirects to `/downloads/thanks/` and sends the confirmation email
   "Confirm to get <name>". Its button reads "Yes, open my download".
3. **After confirming,** Kit sends them to `/downloads/ready/?item=<slug>`, which shows the file
   buttons. Files live in `public/downloads/` (served noindex).
4. **Rule** (one per form, trigger: subscribes to the form) adds tag `free-download`, tag
   `download-<slug>`, and sequence **Free Downloads: Letters invite**.
5. **A day later** the sequence sends its one email: one-click joins for the weekly letters.
   A download never joins a letter by itself.

## Kit IDs

- Sequence: 3003706 "Free Downloads: Letters invite", template 5748835, 8 am Eastern. One email,
  10703655, send offset 1 day, any day of the week.
- Tag `free-download`: 27002807.
- Template form (not used on the site): 10298135. New downloads: duplicate a form below, then
  change its name (page name), confirmation email, and "after confirming" URL, and add a rule.

| Download | Form | Tag `download-<slug>` | Rule |
| --- | --- | --- | --- |
| bell-beneath-the-fen | 10298182 | 27002808 | 5751705 |
| long-sleep-of-the-lodestar | 10298193 | 27002809 | 5751706 |
| dead-barons-mint | 10298195 | 27002810 | 5751707 |
| cinderhouse-score | 10298196 | 27002811 | 5751708 |
| thunder-on-the-silver-meridian | 10298197 | 27002812 | 5751709 |
| silence-at-well-nine | 10298198 | 27002813 | 5751710 |
| mayday-at-the-glass-moon | 10298199 | 27002814 | 5751711 |
| salt-kings-stair | 10298200 | 27002815 | 5751712 |
| glass-comet | 10298201 | 27002816 | 5751713 |
| sleepless-mill | 10298202 | 27002817 | 5751714 |
| teach-cards-carcassonne | 10298203 | 27002818 | 5751715 |
| teach-cards-azul | 10298205 | 27002819 | 5751716 |
| teach-cards-wingspan | 10298206 | 27002820 | 5751717 |
| teach-cards-ticket-to-ride | 10298207 | 27002821 | 5751718 |
| teach-cards-all | 10298208 | 27002822 | 5751719 |
| game-night-one-pagers | 10298209 | 27002823 | 5751720 |
| make-your-own-one-page-rpg | 10298210 | 27002824 | 5751721 |
| deep-cut | 10298211 | 27002825 | 5751722 |
| stacking-set-maker-pack | 10298212 | 27002826 | 5751723 |
| 12000-years-of-play | 10298213 | 27002827 | 5751724 |
| cube-commonwealth-passport-2027 | 10307780 | 27081363 | 5755455 |

## The confirmation email (each form)

Subject: **Confirm to get <name>**

> Hi,
>
> Thanks for grabbing <name>. <blurb> Click the button below to confirm your email, and your
> download opens right away.
>
> [Yes, open my download]
>
> Didn't ask for this? Ignore this email and you won't hear from us.
>
> The Ludarium

## The letters invite (sequence email 1, one day later)

Subject: **Free Download: Want more like this?**
Preview: Four short weekly letters, one click each. Or none at all.

A copy of Game Night Kit email 2 with the label **FREE DOWNLOAD · EMAIL 1 OF 1**, opening
"Your free download didn't sign you up for anything else. But if you'd like more like it, The
Ludarium writes four short weekly letters." The four join links are the exact `letterJoinUrl()`
links. It closes "Not for you? Nothing to do. This is the only email about it."

## The soft gate

The files are public in `public/downloads/` and in the public website repo, so anyone with a
file's address can skip the form. That is the same trade as the Game Night Kit: the form is
the easy path, and the list grows from the people who use it.

## The Cube Commonwealth Passport (added 2026-12-09)

The first whole book given away this way (Levi: "add an option where the visitor can download
the PDF of the book for free, they just have to fill out a contact form: First name, Last name,
email address. And then send it to them via Kit"). The form sits on the book's own page,
`/books/cube-commonwealth-passport/#free-pdf`, and on `/downloads/cube-commonwealth-passport-2027/`.

- Kit form 10307780 was duplicated from the calendar's form (10298213). Subject: "Confirm to
  get the Cube Commonwealth Passport 2027".
- The file, `public/downloads/cube-commonwealth-passport-2027.pdf`, is the KDP print interior
  with each page cut to its 5.5 x 8.5 in trim size and the front and back cover added: 84 pages
  (cover, blank, the 80 pages, blank, back cover), so the left and right pages stay on the right
  sides when it is printed two-sided. Made with pypdf from the print files; rebuild it the same
  way if the book changes.
- Next year's edition: add a new download (`cube-commonwealth-passport-2028`) with its own form
  and tag, and point the book's `freePdf` at it.
