# The Keepers: setup before launch

Pieces outside the code. Each step says who does it.

1. **D1 tables: done 2026-12-08.** Ran `npx wrangler d1 execute ludarium-site --remote --file migrations/0011_keepers.sql`, which added `keeper_codes` and `keeper_claims`. Do not use `wrangler d1 migrations apply` on this database: its tracking table does not list 0004 to 0009, so it would rerun them, including seed data.
2. **Calendly** (Levi): make a 30-minute event called "Keepers interview" with a Google Meet location. Put the link in `KEEPERS_CALENDLY_URL` in `src/lib/keepers-config.ts`. Until then the thanks page says we will email a link.
3. **Recording** (Levi): sign up for Fathom's free plan with the same Google account and turn on auto-join for Calendly's Meet events. Ask each Keeper before recording (the questions page already says so).
4. **Kit** (Levi, or Claude with the API key): create tags `keeper` and `keeper-interview`, put their ids in `KEEPERS_KIT` in `src/lib/keepers-config.ts`, and make a Kit automation: when `keeper-interview` is added, send one email with the booking link and `https://theludarium.com/keepers/interview/`. Without the ids the claim still works and the thanks page shows both links.
5. **Photo storage** (optional, Levi): create an R2 bucket `keeper-photos` and bind it to the Pages project as `KEEPER_PHOTOS`. Without it photos still reach Levi's inbox as attachments; they are just not kept anywhere else.
6. **Existing settings reused:** `DB`, `NOTIFY`, `TURNSTILE_SECRET_KEY`, `KIT_API_KEY`, `WWP_HASH_SALT`. Nothing new to add.
7. **Print runs to confirm** before launch (marked `verify` in `print-runs.json`): the Secret Lair serials (/295 and Viscera Seer /100), the three Sol Rings (Elven 300, Dwarven 700, Human 900: which collector number is which), and Reality Fracture.
8. **Seeding** (Claude drafts, Levi sends): reach out to known Keepers for 5 stories and 25 verified copies before January 12.
