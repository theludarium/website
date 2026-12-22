# Cube Commonwealth drafts: build spec (Stage 1)

The owner asked on 2026-12-09 for a free drafts tool for Cube Commonwealth, the Indianapolis Cube drafting community: weekly drafts of 8 to 16 players and a few all-day events of 24 or more. Players join a draft night, rank the Cubes on offer and may mark Cubes to avoid. The engine picks which Cubes run and seats every table. Each table (a pod) drafts its Cube, then plays Swiss rounds, with results reported from phones, live standings and a round timer. A host can fix anything. Stage 1 builds the engine, the database and the server routes, with tests, and ships no page. This file is the overview: what Stage 1 covers, where the detail lives, which file wins, and the owner's answers in one list.

## 1. What it is

- **Free, and only for Cube Commonwealth.** No ticketing, payments, ads or affiliate links. A pickup draft starts in about a minute; all-day events use the same tool.
- **The engine** (`src/lib/drafts/`, ENGINE.md). Pure TypeScript with no I/O, deterministic from a stored seed. It picks the table count, the Cubes that run (a single transferable vote count at every table count, with avoid marks settling only exact ties; it can also work out the Cube slate (the Cubes that run; the code still calls it a `lineup`) with the fewest avoided seats and its price, which the host page will run in the browser) and every seat. It returns a reason for every seat and a summary for the host, checks and fixes a hand-edited seating, pairs Swiss rounds with byes, drops, late arrivals and repair, and ranks players by the Magic Tournament Rules tiebreakers, per pod and for the whole event.
- **The server** (`src/server/drafts/`, `functions/api/drafts/`, DATA-AND-API.md). Drafts live in their own D1 database, `ludarium-drafts`, bound as `DRAFTS_DB`, and every route fails closed without it. Players are a handle plus a device cookie, joined with a door code (QR code or a 5-symbol typed code). Hosts act through a private host link. No accounts and no email. Every write carries a client-made action id, and every host decision names the version it saw. Clients poll one indexed row and fetch the snapshot only when the version changes.
- **Private by default.** Public output shows handles only. Rankings, avoid marks and seat reasons (with the one fact about the slate their sentences need) go only to that player and the hosts; vote totals and the staging summary go only to hosts. Ballots are cleared when the draft closes.

## 2. What Stage 1 covers

In:
1. The engine, every module in ENGINE.md section 3, with unit, worked example (section 22) and property (section 23) tests.
2. The drafts database: `migrations-drafts/0001_drafts.sql`, the `DRAFTS_DB` entry in `wrangler.toml`, and a test stand-in (`tests/drafts/d1.ts`).
3. Server code and routes: create, settings, the door (new code, shut, open), door lookup, join and re-attach, holds and locks, ballots, Cube and player changes, co-host links and rescue, staging, seating edits, fire, rounds, results, timer, drops, late adds, moves, Cube fixes, finish, close and delete, clean-up, the snapshot, the version poll, and two owner routes (the list with its setup checks, and delete).
4. Server tests on real SQL (DATA-AND-API.md section 12) and a house-rules test.
5. Docs: this file, `docs/drafts/SETUP.md` (from DATA-AND-API.md section 13) and one DECISIONS.md entry for the engine and the data.

Not in Stage 1: pages and any UI, a web app manifest, Discord posts, photos, email, push, team drafts, playoffs, Cube Cobra export, Cube Library stats pages, recap images, accounts, public vote totals, a second flight in one draft, any calendar link, a snapshot cache, and the owner's new-host-link route.

Kept in Stage 1 beyond the brief, each with its reason: DATA-AND-API.md decision 69 and ENGINE.md decision 57. What the event stage (several flights in one draft) must add: DATA-AND-API.md decision 71.

## 3. Where the detail lives, and which file wins

| File | Holds |
| --- | --- |
| `src/lib/drafts/types.ts` | Every engine type and one signature type per engine export. Done; it runs under Node as is. |
| `docs/drafts/ENGINE.md` | The engine: modules and exports (3), tables (4), Cubes (5), seating (6), avoid marks (7), ballots (8), priority (9), reasons and words (10), check and fix tools (11), pods and rounds (12 to 16), standings (17, 18), cost limits (21), worked examples (22), properties (23), decisions (24), the owner's answers (25). |
| `docs/drafts/DATA-AND-API.md` | Everything around the engine: lifecycle (2), identity and rights (3), the schema (4), versions and retries (5), engine calls (6), routes (7), snapshots (8), safety (9), the Library link (10), files and tracks (11), tests (12), owner steps (13), decisions (14), the owner's answers (15). |
| `migrations-drafts/0001_drafts.sql`, `src/lib/drafts/shared.ts` | The data and API contract in code: the schema, and every request and answer type, limit and message. `codes.ts` and `validate.ts` beside `shared.ts` hold the codes and the body checks. |
| `src/lib/drafts/`, `src/server/drafts/`, `functions/api/drafts/`, `functions/api/where-we-play/admin/drafts/`, `tests/drafts/` | The build: the engine, the server, the routes (the owner's two behind the Where We Play admin path) and the tests. ENGINE.md section 3 lists every engine module, DATA-AND-API.md section 11 every server file, and its section 12 every test file. |
| `docs/drafts/SETUP.md` | Owner steps: wrangler commands and Cloudflare dashboard settings, from DATA-AND-API.md section 13. |

When two of them disagree:
1. **Code wins.** `types.ts` for engine shapes and signatures, the migration for the schema, and `shared.ts` for requests, answers, limits and messages.
2. **Then the detailed specs, each in its own area.** ENGINE.md decides what an engine function does. DATA-AND-API.md decides what the server stores, checks and answers, and how it calls the engine.
3. **This file loses to all of them.** If it disagrees with one, fix this file.

## 4. How to build it

- **Order:** Stage 1 was built with the engine and the server's schema, contract and request helpers first, side by side; then the write core and views; the engine bridge once the engine was done; then create and the owner routes; then the player, host, staging and pod actions with their routes; the cross-cutting server tests last. ENGINE.md section 3 lists the engine tracks, DATA-AND-API.md section 11 every server file with its track. One owner per file.
- **Tests:** `node --test 'tests/**/*.test.{mjs,ts}'` (`npm test`), Node built-ins only, seeded, never timed against the wall clock. The whole drafts suite stays under about 10 seconds and the calendar suite passes unchanged.
- **Time:** a 120-player, 12-Cube staging measured about 1.5 ms on a Mac with alternatives off, as the server runs it (ENGINE.md section 21). The heaviest request is a round started in a pod of more than 20 players, where the pairing search runs: about 4.4 to 5.7 ms on a Mac for one pod of 120 in its later rounds, snapshot included (DATA-AND-API.md section 9), against the free plan's 10 ms. Check stage, fire and that `start-round` in a real Worker before launch (DATA-AND-API.md section 12).

## 5. The owner's answers

The owner answered all 13 questions on 2026-12-11. Every default the build follows stays, so no code changed, and Workers Paid is approved for big months. The answers leave later work: a privacy page line (5), seat caps (8), season numbers (9), linking Cubes to the Library (10) and two dashboard settings (11, 12). The list is numbered the same in ENGINE.md section 25 and DATA-AND-API.md section 15, which give the detail; a new question would join it as number 14. Earlier questions on carry, missed rounds, event standings, byes against rematches, late byes, host actions without a version check and contested holds are decisions with reasons (ENGINE.md section 24, DATA-AND-API.md section 14).

Before the first real draft:

1. **Who may start a draft.** Changed 2026-12-22 ("open it up"): anyone, after a human check, up to 40 players a draft and at most 3 new drafts an hour from one address. The shared host key is optional and lifts a draft to 120 players. Before that the answer was the host key for every draft. `closed` stops every new draft, and `key` goes back to hosts only.
2. **The slate rule.** Kept: the vote picks the Cubes at every table count; avoid marks steer seats and break exact ties; the host sees the lowest-avoid slate with its price and can switch in one action. Fewest avoided seats first was turned down. On ENGINE.md's S12 night the vote runs Lantern (7 of 8 first choices, 1 player at a Cube they marked), and a host who thinks that mark matters more can switch to Thicket (1 first choice, nobody at a marked Cube).
3. **Table sizes.** Kept: up to 11 players make one table, 12 make two tables of 6 when at least two Cubes are on offer, and the host can set the table count. Two tables let a second Cube run; one table of 12 would need a 540-card Cube.
4. **Avoid marks per ballot.** Kept: at most 2.
5. **Retention.** Kept: a 7-day fix window after close, then handles and results stay public for good; ballots and private seat data are cleared at close. The results feed Library stats and social posts, and the owner can still delete any one draft. Before the pages launch, the privacy page says so in a line on drafts.
6. **Players dropping themselves.** Kept: players may drop themselves, and hosts may drop anyone and reinstate a player dropped by mistake.

Before big days or the event stage:

7. **Workers Paid.** Approved: Workers Paid ($5 a month) for any month that has a day over 40 players. If the check in a real Worker before launch (DATA-AND-API.md section 12) finds that starting a round in a pod of more than 20 players takes 8 ms of CPU or more, near the free plan's 10 ms, a day with such a pod turns it on too.
8. **Seat caps per Cube.** Not for weekly drafts. A later stage adds a cap from each Cube's card count before the first all-day event runs on the tool. The Cube Library already keeps each Cube's card count, but drafts do not read it yet. Until then the host watches card counts.
9. **Vote totals in public.** One night's totals never go public; hosts see them until the draft freezes, 7 days after close. Season numbers that point at no player, such as the most-drafted Cubes of a quarter, can go public with the Library stats stage.
10. **Cubes not in the Library.** Yes: a later stage lets the owner link a Cube that ran by name to its Library id once it is approved, so its nights count. A draft can still run any Cube by name; until the owner links it, its nights do not count in Library stats.

Cloudflare settings that touch the whole site (owner, dashboard; Stage 1 needs none):

11. **The zone's free rate limiting rule.** Yes: drafts get it before the first big event, if nothing else on the site uses it by then (SETUP.md step 10).
12. **The pages.dev address.** Yes: the owner redirects `theludarium.pages.dev` to theludarium.com, keeping the path and query string (SETUP.md step 11). Branch previews keep working.
13. **Previews behind Access.** No: previews stay open, so they can be shared for review. Drafts on a preview never touch production data.

## 6. Conventions

- No em or en dashes anywhere: code, comments, docs, messages, tests. Plain words, short sentences. "Cube" takes a capital C in prose; code names stay lowercase.
- Our own words: draft, flight, pod, table, seat, round, match, ballot, door code, host. Code names that echo the brief (`potentialSwaps`, `potentialAdds`, staging, fire) stay code names; page labels and help text are written fresh, never copied from another tool.
- Erasable TypeScript for Node 22 type stripping: `import type` for types, `.ts` on every relative import, no enums, namespaces with code, parameter properties or decorators. The engine imports only its siblings and `types.ts`, with no `node:` modules. Every loop has a hard bound.
- No new dependency. Tests use Node built-ins only.
- The repo is public: invented player names and Cubes, documentation addresses, no secrets, no real names or email addresses.
