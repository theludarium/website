# The Keepers

A registry of Magic's serialized cards built around the people who keep them. Lives at `/keepers/`. Launched December 8, 2026 (Levi moved it up from January 12, 2027).

Full plan: the Claude Doc "Serialized Card Keepers: Project Plan" (https://claude.ai/artifact/JSNvVNLnQwyrpFgJzC7U3C). Interview questions: https://claude.ai/artifact/DrobNKF88YNwsnXc8ZH2WQ, mirrored in `src/lib/keepers-interview.ts`.

## How it fits together

- **Pages are static.** They build from three files in `src/data/keepers/`:
  - `cards.json`: every serialized printing. Refresh with `node scripts/keepers-cards.mjs` when a set adds serialized cards. It fails if a card has no print run.
  - `print-runs.json`: the run for each set or card, since Scryfall has none. `verify: true` marks runs still waiting on a primary source.
  - `copies.json` and `keepers.json`: approved copies and the people who agreed to be listed. Empty until the first claims are approved.
- **Claims are the only server part.** `functions/api/keepers/code.ts` makes claim codes, and `functions/api/keepers/claim.ts` takes the form. Both use the site's D1 (`migrations/0011_keepers.sql`). Nothing in D1 is ever shown on the site.
- **Code:** `src/lib/keepers.ts` (data and helpers), `src/server/keepers/claims.ts` (form parsing, tested in `tests/keepers.test.ts`), components in `src/components/keepers/`, pages in `src/pages/keepers/`.

## Pages

| Page | URL |
| --- | --- |
| Home | `/keepers/` |
| Set | `/keepers/[set]/` |
| Card (board of seats) | `/keepers/[set]/[card]/` |
| Copy | `/keepers/[set]/[card]/[number]/` (only for copies in `copies.json`) |
| Keeper | `/keepers/people/[handle]/` |
| Claim form | `/keepers/claim/` |
| Thanks | `/keepers/claim/thanks/` (noindex) |
| Interview questions | `/keepers/interview/` (noindex) |
| How it works | `/keepers/about/` |

Card pages carry no affiliate links at launch (decision 2026-12-08), and every page shows the Wizards Fan Content Policy notice and Scryfall credit.

See `SETUP.md` for what has to be switched on, and `REVIEW.md` for reviewing claims.
