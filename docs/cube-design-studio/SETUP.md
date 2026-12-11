# Cube Design Studio: setup left for Levi

Every value goes in `src/lib/cube-design-studio.ts` unless noted. Until a value is filled
in, the live site falls back to an email link and preview builds show a dashed note.

## 0. Request form (live 2026-12-10)

Every package button on `/cube-design-studio/` opens the request form at `#book` (first name, last name, email, phone, package). `functions/api/cube-design-lead.ts` then:

- emails the lead to `lwilson@theludarium.com`. With the Pages secret `RESEND_API_KEY` set it goes through Resend straight to that address; without it, it goes through the ludarium-notify Worker to the owner's verified inbox (the same inbox lwilson@ forwards to).
- adds the person to Kit (`KIT_API_KEY`, already set for /careers/) with tag `cube-design-studio-lead` (27198909) and starts the sequence **Cube Design Studio: Lead follow-up** (3009143): email 1 at once, email 2 two days later, email 3 three days after that, 8am Eastern, The Ludarium template. If Kit fails, the lead email says so.
- lands them on `/cube-design-studio/thanks/`, which sends `cds_lead_submit` to GA4.

The Stripe links below are no longer used by the package buttons. Keep them for when you send a client their payment link.

## 1. Stripe (checkout)

Lemon Squeezy bans services of any kind, so checkout runs on Stripe Payment Links.

1. Create or sign in to a Stripe account for The Ludarium. In Settings, Public details,
   set the **Terms of service** URL to `https://theludarium.com/cube-design-studio/policies/`.
2. Make one product per package (tax code: Professional services, or the closest fit).
3. Make these Payment Links. For each: tick **Require customers to accept your terms of
   service**, and under **After payment** choose "Don't show confirmation page" and
   redirect to `https://theludarium.com/cube-design-studio/welcome/`.

| Payment Link | Price | Goes in |
| --- | --- | --- |
| Foundations, founding price | $247 | `CDS_FOUNDING.checkoutUrl` |
| Foundations | $297 | `foundations.checkoutUrl` |
| Full Build | $475 | `full-build.checkoutUrl` |
| Add-on session | $99 | `add-on.checkoutUrl` |
| Commonwealth Playtest Night | $125 | `playtest-night.checkoutUrl` |
| Gift: Foundations | $297 | `foundations.giftCheckoutUrl` |
| Gift: Full Build | $475 | `full-build.giftCheckoutUrl` |

4. On the two gift links, add three custom fields (text): "Recipient's name",
   "Recipient's email", "Gift message" (mark it optional). For gifts, set After payment
   to show Stripe's confirmation page instead of the welcome page, with a message such as
   "Thank you. We will email the recipient with your message and how to redeem it."
5. Founding price: after each founding sale, lower `CDS_FOUNDING.spotsLeft` (set it to a
   number to show "X of 10 spots left"). At 0, set `CDS_FOUNDING.enabled = false`, which
   switches the cards, hero line, and structured data to $297 and the regular link.

## 2. Cal.com (booking)

Make three event types (video location: Google Meet, Zoom, or Cal Video):

| Event type | Length | Goes in |
| --- | --- | --- |
| Cube Design Session | 75 minutes (sessions run 60 to 75) | `CDS_BOOKING.session` |
| Cube Design Add-on Session | 60 minutes | `CDS_BOOKING.addOn` |
| Playtest Night Debrief | 60 minutes | `CDS_BOOKING.playtestDebrief` |

Paste each event's public link (for example `https://cal.com/theludarium/cube-design-session`).
The welcome page embeds the session calendar. Set a minimum notice of at least 24 hours to
match the rescheduling policy, and add the designer as a host when you have one.

## 3. Intake form backend

Nothing to set up. `/api/cube-design-intake` uses the NOTIFY binding and
`TURNSTILE_SECRET_KEY` the corporate inquiry form already has. Each intake arrives at
hello@ with reply-to set to the client. Forward it to the designer. (To send designers a
copy automatically, their address must be a verified destination in Cloudflare Email
Routing and the notify Worker must allow it.)

## 4. Designer profile

Edit `src/data/cube-designers.json`: name, title, bio, credentials, CubeCobra links, and a
square photo in `public/cube-design-studio/` (set `photo` to `/cube-design-studio/<file>`).
Remove `"placeholder": true`. Placeholder profiles only show on previews.

## 5. GA4

New events: `cds_cta_click`, `cds_checkout_click` (with `link_position`),
`cds_booking_embed_load`, `cds_intake_submit`. Mark `cds_checkout_click` and
`cds_intake_submit` as key events in GA4 if you want them in conversion reports.

The service page also sends `cds_interact` the first time a visitor uses each interactive
piece, with `widget` (`fit`, `tab-session-1` to `tab-session-3`, `seats`, `cube-size`,
`archetype`, `pack`) and `choice` (what they picked, such as `flat` for "My drafts went
flat"). It shows how many visitors play with the page before they ask for a spot, and
which answer they pick. Both are registered in GA4 as event-scoped custom dimensions,
Widget and Choice (2026-12-11), so a report on `cds_interact` can be split by either one.
The pick is never sent as `value`: GA4 keeps that name for money amounts. "See how it
works" now reports the position `hero-how`, so it no longer mixes with the hero's booking
button.

## 6. Contractor agreement

The policies promise recordings are deleted after 180 days and clients own their
deliverables. Put the same rules in each designer's contractor agreement.
