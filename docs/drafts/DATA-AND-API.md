# Cube drafts data and API: build spec (version 1)

The owner asked on 2026-12-09 (stage 1 brief) for a drafts tool for the Cube Commonwealth. Since 2026-12-21 the app is named The Ludarium Lineup (short name Lineup). Since 2026-12-22 its pages live at `/cube-commonwealth/lineup/`, at the owner's word; server routes (`/api/drafts`), the owner page and code names keep "drafts". `docs/drafts/ENGINE.md` specifies the engine: pure code that seats tables, runs Swiss rounds and ranks players. This file specifies everything around it in Stage 1: the drafts database, how players and hosts are known without accounts, how writes stay safe under retries and races, the routes and their answers, what each viewer may see, and the owner's setup. Stage 1 ships no page. The contract in code is `migrations-drafts/0001_drafts.sql` (the schema in section 4) and `src/lib/drafts/shared.ts` (every request and answer type in sections 7 and 8); engine shapes come from `src/lib/drafts/types.ts`. If this file and they ever disagree, the code wins. `docs/drafts/SPEC.md` is the one-page overview and lists the owner's answers.

## 1. Purpose

What the server does:

- Keeps drafts in their own D1 database, `ludarium-drafts`, bound as `DRAFTS_DB`. It never writes the site database.
- Knows players by a handle and a browser cookie, and hosts by a private link. No accounts, no email.
- Loads state, calls the engine, stores what comes back, and answers with a snapshot of the draft.
- Makes every write safe to retry, and safe when a second phone acts at the same moment.
- Keeps rankings and avoid marks between each player and the hosts, and clears them when the draft closes.
- Refuses to run, rather than guess, when the database, its environment marker, or a needed secret is missing.

Stage 1 builds the database, the routes under `/api/drafts/`, two owner routes under the existing Access path (the list with its checks, and delete), and tests on real SQL. Not in Stage 1: pages, Discord posts, public vote totals, a second flight in one draft, any link to the site calendar (no field, column, route or import), a snapshot cache, the owner's new-host-link route, and accounts. The schema already holds several flights; decision 71 lists what the event stage still adds (mostly actions, plus a Cube offer per flight). Section 14 lists what Stage 1 keeps beyond the brief, each with its reason (decision 69).

Settled in the brief and not reopened here: players join with a door code (a QR code plus a short typed code) and a handle; a device token keeps them joined; they re-attach by picking their name. Hosts act through a private host link, and may hand out co-host links. Creating a draft needs the shared host key and a human check, and configuration can let anyone create. A host can do everything for any player. The first report of a result stands, a different second report raises a dispute, and a host settles it. Every write carries a client-made id. Clients poll one indexed row and fetch the snapshot only when its version changes. Host actions name the version they saw; stale or double-tapped actions change nothing and come back with a fresh snapshot, but for timer `extend`, `cohost` and `rescue`, which add on every tap (section 5, Modes; decision 57). The round timer is an end time stamped by the server. Drafts live in a separate D1 database and fail closed without it, and previews never write production data. A Cube is a Cube Library id plus a name snapshot. Only handles appear in public; rankings and avoid marks are never shown to other players. Read views need no sign-in. Weekly one-pod drafts come first.

## 2. Concepts and lifecycle

### Words

| Word | Table | What one is |
| --- | --- | --- |
| draft | `drafts` | One night or day of Cube drafting: the engine's event. Door, host links, Cubes, players, flights. |
| flight | `draft_flights` | One seating of everyone present, then a draft at every table. Stage 1 drafts have exactly one. |
| proposal | `draft_flights.proposal` | The staged seating: what the engine proposed, then what hosts edited. Hosts only. |
| pod | `draft_pods` | One table drafting one Cube, then playing its own Swiss rounds. Made when a flight fires. |
| seat | `draft_seats` | One player's place in a pod, with the private reason they sit there. The seat number lives in the pod state. |
| player | `draft_players` | A handle in one draft. No account. |
| entry, ballot | `draft_entries` | A player in a flight, with their ranking and avoid marks for it. |
| hold | `draft_holds` | One browser holding one player in one draft. |
| host link | `draft_hosts` | A private link for the host or a co-host. |
| door code | `drafts.door_code` | 5 symbols people type to join. |
| door key | `drafts.door_key` | 22 characters carried by the QR link. Cannot be guessed. |
| version | `drafts.version` | Goes up by 1 on every write. Clients poll it. |
| scope stamp | `changed_version` columns | The version of the last write that changed that row or its children (section 5). |
| action | `draft_actions` | One accepted write, kept in order. Its client-made id makes retries safe. |
| practice draft | `drafts.is_practice` | A rehearsal. Never counted in stats; deleted when it freezes. |

These are code and data names. Page labels in a later stage use our own plain words, and no page copies another tool's labels or help text.

### Draft

| From | To | How |
| --- | --- | --- |
| (none) | live | `POST /api/drafts` |
| live | closed | host action `close`; or `closes_at` passes: answers read it as closed at once, and the stored row closes at the next POST to the draft or the next clean-up |
| live | (deleted) | host action `delete` before any flight fires; owner delete at any time |
| closed | frozen | clean-up, 7 days after `closed_at`: holds and host links deleted; nothing changes again. Answers read it as frozen from that moment, before clean-up runs (section 8, Effective freeze) |
| closed | (deleted) | clean-up, 7 days after `closed_at`, for a draft that never fired and for every practice draft |

Lifetime:

- `closes_at` starts at `created_at` plus 24 hours.
- Every write to a live draft moves `closes_at` to now plus 12 hours when it is earlier than now plus 11 hours, never past `created_at` plus 72 hours. The hour of slack keeps the index from changing on every write.
- Host action `settings` may move `closes_at` later, up to the same cap. Never earlier: a host who wants to stop uses `close`.

Closing, in one batch:

- Ballots cleared: `draft_entries.ranking`, `avoid`, `entered_by` set to NULL.
- Ballot hashes cleared: `draft_actions.body_hash` of `ballot` and `set-ballot` rows set to `cleared-` and the kind (section 4, What is cleared; section 5, Action ids).
- Private seat data cleared: `draft_seats.rank`, `avoided`, `carry`, `reason` and `draft_flights.lineup_by` (which only those reasons read) set to NULL; `draft_players.priority` set to 0.
- Hosts-only staging cleared: `draft_flights.proposal`, `lineup`, `locks`, `featured`, `pod_count` set to NULL. The staging summary keeps its totals (counts, like the vote totals) and loses its notes, which name players and their avoid marks.
- Flights that never fired deleted, with their entries.
- Door code and door key set to NULL (free for reuse), the door shut, running timers set to idle with the time they had left (`remaining_ms = max(0, ends_at - now)`, `ends_at = NULL`).
- Pods stay exactly as they stand, unfinished ones included. They become read only, except for the fix window.
- `closes_at` stays as it was: the close's bump does not slide it.

Fix window: for 7 days after `closed_at`, hosts may still send `set-result`, `reopen-pod`, `finish-pod`, `set-pod-cube` and `rename-player`. Every other write is refused with `closed`.

### Flight

| From | To | How | Notes |
| --- | --- | --- | --- |
| (none) | open | create | Flight 1, with a seed drawn now and kept. |
| open | staged | `stage` | The proposal is stored on the flight row, and `staged_at` is set to now. |
| staged | staged | `stage` again, `edit-seating` | Staging again reuses the flight's seed and sets `staged_at` again; an edit leaves it. |
| staged | open | `unstage` | Proposal cleared, with its `engine` and `staged_at`. |
| open, staged | running | `fire` | From open, fire stages and fires in one write, so `staged_at` takes `fired_at`; from staged, `staged_at` stays. Pods and seats are made here. |
| running | finished | the last pod's `finish-pod` | In the same batch. `reopen-pod` brings it back to running. |
| open, staged | (deleted) | the draft closes | Entries go with it. |

While a flight is staged, anything that changes its staging input sets `proposal_stale`: a join or leave, a ballot, a removed or added player, a Cube added or removed, an override changed. Firing a stale proposal needs `force`.

### Pod

| From | To | How |
| --- | --- | --- |
| (none) | seated | `fire` |
| seated | playing | `start-round` for round 1 |
| playing | seated | `undo-round` for round 1 |
| seated, playing | finished | `finish-pod` |
| finished | seated, playing | `reopen-pod` |

`draft_pods.status` is derived from the stored state at every write: `finished` when `state.finished`, else `playing` when `state.rounds` is not empty, else `seated`.

### Round timer

One timer per pod, beside the state, because the engine has no clock. Round 0 is the drafting itself, before round 1.

| From | To | How | Stored |
| --- | --- | --- | --- |
| (fire) | idle, round 0 | `fire` | `length_ms = remaining_ms = round_minutes x 60,000` |
| any | idle or running, round r | `start-round r` (`startTimer` picks running) | new length from `round_minutes`; `ends_at = now + length` when running |
| idle | running | `timer start` | `ends_at = now + remaining_ms` |
| running | paused | `timer pause` | `remaining_ms = max(0, ends_at - now)`, `ends_at = NULL` |
| paused | running | `timer resume` | `ends_at = now + remaining_ms` |
| any | same | `timer extend` by -3,600 to 3,600 seconds | running: `ends_at` moves, never before now; else `remaining_ms` moves, never below 0 |
| any | idle | `timer reset` | length from `round_minutes`, `remaining_ms = length_ms`, `ends_at = NULL` |
| any | idle, round r - 1 | `undo-round r` | length from `round_minutes`, `remaining_ms = length_ms`, `ends_at = NULL` |
| any | idle, same round | `finish-pod` | `remaining_ms = 0`, `ends_at = NULL`, so no phone counts down after the pod ends. `reopen-pod` leaves it idle. |

"Time is up" is never stored. It is `running` with `ends_at` at or before now.

While running, `remaining_ms` is not the time left: it keeps the value it had when the clock last started (`timer start`, or `start-round` with `startTimer`, which sets it to the new length) or resumed, and `timer extend` moves only `ends_at`. Snapshots pass it through as stored (`TimerView.remainingMs`), so the public part stays the same at one version; pages count a running clock down from `endsAt` and now, and read `remainingMs` only while idle or paused. The one composed value is the effective close's (section 8), which shows a running timer idle with the time left at now.

### Match

The engine owns results (ENGINE.md sections 12 and 15): open, then reported by the first report or a host; the same report again changes nothing; a different report from someone else raises a dispute while the first result stands; a host settles or clears it. A bye holds its 2-0 win from the start, with `reportedBy` and `dispute` null, since nobody reported it; `report` and `set-result` on a bye are refused (`bye`), and a drop leaves it as it is. The server keeps every accepted report in the action log.

### Hold

| From | To | How |
| --- | --- | --- |
| (none) | live | `join`, `reattach`, or create when the host plays |
| (none) | live, contested | `reattach` while the player already has a live hold (section 3) |
| live, contested | live | host `confirm-hold`; or, for the oldest contested hold (the lowest id, section 3), no clean live hold of that player is left |
| live | released | `release`, `reattach` with `switch`, host `remove-hold` |
| any | (deleted) | the player leaves or is removed; the draft freezes or is deleted (the host's `delete`, the owner's delete) |

Released rows stay until the draft freezes, so a release erases no trace.

### Host link

| From | To | How |
| --- | --- | --- |
| (none) | live | create (role `host`), `cohost`, `rescue` |
| live | revoked | `revoke` (with every link it made, and theirs) |
| any | (deleted) | the draft freezes |

### A pickup night, end to end

1. The host's page sends `POST /api/drafts` with the host key (in open mode, only if the host has one), a human check, a host token it made, the Cubes on the table, and the host's own handle and device token if they play. One batch makes the draft, its door code and key, flight 1, the host link, and, for a host who plays, their player, hold and flight 1 entry (no ballot yet), so they are seated even if they never send one.
2. Players scan the QR code (door key) or type the door code, and pick a handle (`join`). With one Cube nobody needs a ballot.
3. The host taps fire on the open flight. The server stages and fires in the same write: one pod, seats drawn from the flight's seed.
4. `start-round 1` with the timer, players `report`, then rounds 2 and 3, then `finish-pod`.
5. The draft closes itself 12 hours after the last write, or the host closes it.

## 3. Identity and rights

### Door code and door key

- **Code alphabet:** `23456789BCDFGHJKMNPQRSTVWXYZ`, 28 symbols: no 0, O, 1, I or L, so a code read off a screen types back cleanly, and no vowels, so codes rarely spell words.
- **Code length:** 5 (`DOOR_LENGTH`), so 28^5 = 17,210,368 codes.
- **Key:** 16 random bytes in base64url, 22 characters (`DOOR_KEY_LENGTH`).
- **Slug:** 10 symbols of the code alphabet (`SLUG_LENGTH`), public, in links.
- **Made:** with `crypto.getRandomValues` through an injectable `random`. For the code and slug, bytes of 252 or more are drawn again, so every symbol is equally likely.
- **Typed input:** `cleanDoorCode` applies NFKC (so wide letters from phone keyboards work), upper-cases, and removes any whitespace, dots, hyphens, the dashes U+2010 to U+2015 and the minus sign U+2212. Anything else that is not 5 symbols of the alphabet is 400 `bad`, decided without a database read and never counted.
- **Where they travel:** only in JSON bodies and, in links, only in the fragment, which never reaches a server or analytics. Fragment keys (`FRAGMENT_KEYS` in shared.ts, shared with the page stage): `d` the slug, `k` the door key, `h` a host token. The QR code carries `#d=<slug>&k=<key>`. Never in a path or query.
- **Stored as they are,** not hashed: any host device, co-hosts included, must be able to show the QR code and the code. Anyone who can read the drafts database can already do everything else.
- **Lifetime:** until the draft closes. Host action `door` rotates both at once (the old ones stop at once; joined players keep their holds), shuts the door, or opens it. A shut door refuses joins and re-attaches with 409 `door-shut`; hosts can still add players.
- **Collisions:** `drafts_door_code` and `drafts_door_key` are unique over live values. A clash fails the batch, which is retried with fresh values up to 5 times, then 503 `unavailable`.
- **A known key skips every door-failure limit,** because it cannot be guessed. A key that matches nothing is 404 `door` and is not counted. Typed codes are limited (below).

### The device cookie

- **Made:** by the browser on its first join (32 random bytes, base64url, 43 characters), sent as `deviceToken` with the same action id on every retry, so a retry is the same write. If the request already carries a valid cookie, the server uses the cookie and ignores the body's token, which must still pass `isToken` when it is sent (section 7, shape rules). `join`, `reattach`, and create when the host plays need one or the other: with neither, 400 `bad`. The server never makes a device token, because it could not set the same cookie again on a retry.
- **Kept:** in `__Host-drafts-device=<token>; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Lax` (the name is `DEVICE_COOKIE` in shared.ts), set in the answer to `join`, `reattach`, and create when the host plays, and set again (same token, fresh Max-Age) on every successful player write. One cookie per browser serves every draft.
- **A repeated join, reattach or create** (the same action id, answered early by section 5 step 3) sets the cookie too, so a retry after a lost answer still joins the browser. The token is the request's valid cookie, else the body's `deviceToken`; either must hash to the `device_hash` of the hold that the first write made, or the answer carries no cookie.
- **Why a cookie:** Safari deletes script-written storage after 7 days without a visit, and a weekly draft lands on day 7; server-set cookies are not capped. A header kept in localStorage would not help across a Safari tab, an in-app browser and a Home Screen app either, since each keeps its own storage. Re-attaching by name is the bridge between them.
- **What HttpOnly gives:** scripts cannot read the token. It does not stop a script on any theludarium.com page from making requests that the browser sends with the cookie. That is why every same-origin script matters (section 9).
- **At rest:** `draft_holds.device_hash = sha256Hex('drafts-device:' + slug + ':' + token)`. The slug is known from the URL before any read, so one batch finds the hold, and the same browser gets a different hash in every draft. 256 random bits need no salt. The token is never logged and never in an answer body.
- **Reading it:** parse the `Cookie` header by exact name, stripping only spaces and tabs around each name and value (RFC 6265), never other Unicode spaces: a name led by a no-break space carries none of the `__Host-` rules, so another site such as a subdomain may set it, and it must never count. A name that appears twice counts as no cookie. The value must match `TOKEN_PATTERN` (`/^[A-Za-z0-9_-]{40,48}$/`). shared.ts holds it, so `isToken` in codes.ts and the server's `readCookie` read one copy; it equals the site's pattern in `src/server/where-we-play/tokens.ts`, which `src/lib/drafts/` code cannot import.
- **Local work:** `__Host-` needs Secure. Chrome accepts Secure cookies on http://localhost; Safari may not.

### Join, re-attach, release

- **`join { code or key, handle, deviceToken? }`:** a new player with that handle and a live hold for this browser. The handle must be free in this draft (409 `name-taken` with the holder's `playerId`, so the page can ask "Is this you?" and send `reattach`). If this browser already holds a player here with the same handle key, the answer is success and nothing is written; another player is 409 `other-player`. The player enters flight 1 while it is open or staged (a staged flight goes stale). After fire, a new player waits for a host's `add-late`.
- **`reattach { code or key, playerId, switch?, deviceToken? }`:** a new live hold on an existing player. The player must not be locked (409 `player-locked`) and must have fewer than 4 live holds (409 `too-many-devices`). A browser holds one player per draft: holding someone else is 409 `other-player`, unless `switch: true`, which releases that hold in the same batch. Holding this same player already is success with no write.
- **`release`:** releases this browser's hold ("Not you?"). The row stays, with `released_at` and `released_by = 'self'`.

### Contested holds and locked players

Anyone in the room knows the door code, so re-attaching proves presence, not identity. The guard against a stranger claiming someone:

- A `reattach` while the player already has another live hold makes the new hold **contested**. This is decided inside the insert, so two re-attaches at once cannot both come out clean.
- A contested hold sees `me` with no ranking, no avoid marks and no seat reasons, only that a ballot exists. It cannot send `ballot`, `rename`, `leave` or `drop` (409 `ask-host`). It can still `report`, and its reports are flagged for the hosts. It can `release`, and it can `reattach` with `switch`, which is a release and a re-attach in one write and gives no power the two steps do not: the new hold is contested when its player has another live hold, as for any re-attach, and clean otherwise.
- It turns clean when a host sends `confirm-hold`. When no clean live hold of that player is left (the other browser released, or a host removed it), the oldest contested hold turns clean in the same batch; any others stay contested. The oldest is the one with the lowest id: the first to land, as host views list holds. Not the earliest `created_at`, which is when a request started, so two racing re-attaches can hold it in the other order.
- A host who removes a contested hold also locks the player: `draft_players.locked = 1` stops every new hold by re-attach until a host sends `lock-player` with `locked: false`.
- Every action row records `hold_id`, and host views list every live hold and the 30 released most recently (ties by id), each with how and when it was made, as they list the newest 30 actions and 20 flags (section 8).
- A player report is flagged for hosts (`draft_actions.flag`) when it came through a contested hold (`contested`), when this browser has held the opponent in this draft (`same-browser`), or when the opponent has no clean live hold (`unheld`, for example a player a host added who has no phone). Hosts see the newest 20 flags.

### Host links

- **Made:** by the host's browser (32 random bytes, base64url), sent once as `hostToken` at create or `token` in `cohost` and `rescue`, stored as `sha256Hex('drafts-host:' + token)`. A token must match `TOKEN_PATTERN` and use at least 20 different symbols; anything else, a token already in use anywhere included, is 400 `bad`.
- **Carried:** in the link fragment (`#d=<slug>&h=<token>`); the page keeps it per draft in localStorage and sends it in the `X-Drafts-Host` header (`HOST_HEADER`) on GET and POST. A header, not a cookie, because the link must work on any device it is handed to, and a cross-site page cannot set a header.
- **Roles:** `host` (made at create) and `cohost`. Co-hosts do all table work and may make co-host links. Only the `host` role may `revoke`, `close` or `delete` (403 `host-role`).
- **Limits:** at most 6 live co-host links and 20 links ever per draft (409 `links`).
- **Revoking** a link revokes every link it made and theirs (`made_by`), found by a bounded walk over at most 20 links and written in one statement. A host cannot revoke the link it is using (409 `own-link`).
- **Every host write** checks inside its batch that the acting link is still live, so a write in flight when its link is revoked does not land.
- **Lifetime:** host links work while the draft is live and through the fix window. Their rows are deleted when the draft freezes.

### Rescue and the owner's link

- **`rescue`** (POST to the host route without `X-Drafts-Host`): `{ action: 'rescue', actionId, hostKey, code, token, label? }`. Needs `DRAFTS_HOST_KEY` of 24 or more characters (`DRAFT_LIMITS.hostKey.min`) in every creation mode (else 503 `not-set-up`), the right host key (counted as a key failure when wrong), and the draft's live typed door code (counted as a door failure when wrong), whether or not the door is shut. It adds a co-host link made from `token`. This saves a pickup night when the host's phone dies and no co-host link was made: a trusted host with the key, standing in the room, takes over.
- **The owner's link route** is not in Stage 1. When a later stage adds it (behind Access), it revokes every live link of a draft and makes one new `host` link, and it takes `{ actionId, token }` with the token made by the owner's page, so a retried POST is the same write and never revokes the link it just made. Until then, a host who lost every link uses `rescue`.

### Who may create a draft

`DRAFTS_CREATE` (plain variable) picks the rule; unset or empty means `key`. Any other value than `key`, `open` or `closed` answers every create 503 `not-set-up`, and the owner list's creation check names it.

| Mode | Rule |
| --- | --- |
| `key` | Body `hostKey` must equal the secret `DRAFTS_HOST_KEY` (`sameSecret`). While that secret is unset or shorter than 24 characters (`DRAFT_LIMITS.hostKey.min` in shared.ts, which create, rescue and the owner list all read), every create answers 503 `not-set-up`. A wrong key is 403 `host-key` and counts under `key-fail`. Turnstile is required in production: with `TURNSTILE_SECRET_KEY` unset there, every create answers 503 `not-set-up`. Only a preview host environment (section 9) skips the check when the secret is unset, for local work and tests. Drafts allow up to 120 players. |
| `open` | The key is optional. Turnstile is required on every create, with or without the key, and `TURNSTILE_SECRET_KEY` and `WWP_HASH_SALT` must both be set, else 503 `not-set-up`. **No key** (`hostKey` left out or `''`, and nothing else counts as none: nothing is trimmed): 3 creates per address per hour, the draft allows up to 40 players, and its row gets `created_how = 'open'`. The key count is never touched, so an address that spent its key tries can still start one. **A key that is sent** is checked exactly as key mode checks it: counted under `key-fail`, compared with `sameSecret`, given back when right. The right key gives that draft the key rules: `created_how = 'key'`, up to 120 players, 10 creates an hour. A wrong one is 403 `host-key`, stays counted, and makes no draft: it never falls back to an open create, or each guess at the key would be free. While `DRAFTS_HOST_KEY` is unset or shorter than 24 characters, no key is right (403 `host-key`, counted, a console line for the owner), and creates with no key still work. |
| `closed` | Every create is 403 `creation-closed`, with or without the key, and nothing is counted. Rescue still works with the key. |

The host key never appears in a URL, a log, or a body hash.

**What a draft is, not what the site is.** The player cap and the hour's create limit follow the draft's own `created_how`, which create sets from the key check above and not from `DRAFTS_CREATE` alone. The create count is one row per address whatever the mode; only its limit differs. So in open mode 3 creates with no key and 7 more with the key fit in one hour, and after 3 creates of either kind one with no key waits.

**A create sent again (decision 27) in open mode** must also be the same kind of draft: the body hash leaves the key out, so a create that landed with no key and comes again with the right one (or the other way round) is 400 `bad`, never `repeated`. A host is then never shown a 40 player draft as the 120 player one they asked for. A wrong key on a resend is 403 `host-key` and counted, as on a first try. Key mode is as it was: every create there carries the key.

**The public read.** `GET /api/drafts` answers `CreateRule`: `{ mode, players }` and nothing else. `mode` is `key`, `open` or `closed` as `DRAFTS_CREATE` names it (unset or empty is `key`; any other value is answered `closed`, a fixed word, never the setting itself, since no create would pass). `players` is the cap of a draft started with no key: 40 in open mode, 0 in the other two, where none can start. It reads the settings alone: no database, no cookie, no header, no count, no log, and it works without `DRAFTS_DB`. It never looks at `DRAFTS_HOST_KEY`, the Turnstile secret or the salt, so it cannot say whether any of them is set; a mode that is missing a part still answers the POST 503 `not-set-up`. It is `no-store` like every drafts answer, which costs nothing here, and carries no CORS header, so no other site can read it. The start page uses it as a hint (PAGES.md section 4.1); the POST decides every create.

### Who may do what

| Actions | Player, own clean hold | Contested hold | Co-host link | Host link | Owner (Access) |
| --- | --- | --- | --- | --- | --- |
| join, reattach, release | yes | `release`, and `reattach` with `switch` (Contested holds, above) | | | |
| rename, leave, ballot, drop | yes, for themself | no (`ask-host`) | | | |
| report | own match | own match, flagged | | | |
| player, ballot, staging, fire, round, result, timer actions | | | yes, for anyone | yes, for anyone | |
| settings, door, Cubes, co-host links | | | yes | yes | |
| revoke, close, delete | | | no | yes | |
| rescue | anyone holding the host key and the door code | | | | |
| list and checks, delete a draft | | | | | yes |

Reads need nothing: anyone with the slug sees the public snapshot.

### Cross-site writes

1. `isCrossSiteWrite(request)` (src/server/where-we-play/access.ts) on every POST: 403 `cross-site`. The owner DELETE meets the same check in the admin middleware, which answers its own 403 sentence ("That request came from another site.") before the route runs. It accepts only `Sec-Fetch-Site: same-origin` or `none`, so other subdomains (the shop and course platforms other companies run) are refused too, and compares `Origin` when that header is missing.
2. Writes must send a `Content-Type` whose media type is exactly `application/json`, in any case (parameters such as `charset` allowed). `text/plain` and anything else is 400 `bad`. No drafts route answers preflights or sets CORS headers.
3. The cookie is `SameSite=Lax`; host rights ride in a custom header.

### Rate limits

The drafts database has its own limiter table, `draft_limits`, keyed by the UTC hour and a salted hash: `sha256Hex(salt + ':drafts-' + scope + ':' + subject)`, with salt `WWP_HASH_SALT` (or `wwp` when unset or empty, key mode only). Reads are never limited.

The subject of an address: IPv4 by its full address (`v4:203.0.113.7`); IPv6 by its /64 (`v6:2001:db8:a:b`), reading `CF-Connecting-IPv6` first (it holds the real address when Pseudo IPv4 rewrites `CF-Connecting-IP`), then `CF-Connecting-IP`, never `X-Forwarded-For`. An IPv4 address written as IPv6 (`::ffff:203.0.113.7`) counts as IPv4. Requests with no readable address all share the subject `unknown`.

| Scope | Subject | Limit | Counted | Past the limit |
| --- | --- | --- | --- | --- |
| `door-fail` | address | 30 an hour | each typed code that matches nothing, on the door route, join, re-attach and rescue | 429 `slow` for typed codes from that address |
| `door-fail-all` | everyone | 150 an hour | the same failures, from every address together | 429 `door-paused` for every typed code ("scan the QR code or ask the host"); keys still work; hosts see `door.paused` |
| `key-fail` | address | 20 an hour | each wrong host key (create in key mode; create in open mode when a key was sent; rescue) | 429 `slow` for host keys from that address; in open mode a create with no key is not held by it |
| `join` | address | 150 an hour | joins by typed code and every re-attach (typed code or door key) that pass the door, inside the write batch | 429 `slow` |
| join flood | draft | 60 joins in 10 minutes | each join that lands, by typed code or door key: its `join` row in `draft_actions`, which stays when the player leaves or is removed; checked inside the join's guard | 429 `slow`; hosts see `door.recentJoins` |
| `create` | address | 10 an hour (a key draft), 3 (an open draft); one row for both | each create that passes every other check | 429 `slow` |
| `player` | hold | 240 an hour | every player write, inside its batch | 429 `slow` |
| `host` | draft, two rows | 300 an hour each | every host write, inside its batch: the main host's link on a row of its own (subject `<draft id>:host`), every co-host link and rescue together on the other (subject the draft id), so co-hosts can never spend the hour the main host needs to revoke them | 429 `slow` |

How a count is taken:

- **Reserve, then give back** (typed codes, host keys): before comparing, one batch reads the marker and, only while it matches the host environment, upserts the address row and, for a typed code while that row is within its limit, the global row, each with `RETURNING count`. A marker that does not match counts nothing and is answered 503 `not-set-up` or `preview` before anything is compared (section 9). Past a limit, refuse, and give back at once what the try counted, since it was never compared: an address past its own limit hears `slow` and never reaches the global row, so no single address can pause typed codes for anyone else. When the code or key matches, one statement takes the reservation back from both rows before the write goes on. So a burst of parallel guesses can never pass the limit, and only failures stay counted.
- **Inside the write batch** (player, host, join, create): the upsert is the batch's first statement and a guard line checks the new count. A refused write rolls the count back with everything else, so only writes that land are counted. A failed batch reads the count back right after the actor, before any stamp (section 5, classify step 4), so a write past its limit hears 429 `slow` at once and is not decided again. `join` and `reattach` have no hold yet, so they count under `join` (by address): a join by typed code, and every re-attach, by typed code or door key alike, since each one that lands makes a hold row (one browser with the QR link could otherwise make hold rows without end, switching back and forth). A join by door key counts under nothing but the flood limit, so a room behind one address can still join by QR.
- **The join flood is a true rate.** It counts the joins that landed in the last 10 minutes, from their own rows in the write log (`draft_actions`, kind `join`), not the players still in the draft, so joining and leaving again and again cannot get past it. Only `join` counts: the other way a player row is made by its own browser, the host's own player at create (kind `create`), comes once a draft and cannot be repeated. The trade-off, in plain words: after 60 joins in 10 minutes, the next person who scans the QR code is refused until the oldest of those joins is 10 minutes old. A burst keeps the door full for at most 10 minutes after it stops; someone who keeps flooding keeps it full, so hosts rotate or shut the door, and can still add players by hand, since `add-player` is not a join. What a flooder who keeps going still costs, and what stops it: section 9, Budgets.
- Every 429 carries `retryAfterMs`: the time to the next hour, or 60,000 for the join flood.

Order inside a write: free checks that need no database (shape, sizes, cleaning), then the load, then the human check (create only), then the batch. Requests with no valid cookie or host link are turned away before anything is counted. Turnstile tokens work once, so Turnstile runs only after every fixable check.

## 4. The complete schema

File `migrations-drafts/0001_drafts.sql`, the `migrations_dir` of the DRAFTS_DB entry in `wrangler.toml`. Schema only, no rows. Apply with `npx wrangler d1 migrations apply ludarium-drafts` (section 13), never `npm run db:migrate`, which targets the site database. Style follows the site's migrations: a comment above each table, aligned column comments, `INTEGER PRIMARY KEY AUTOINCREMENT`, booleans as `INTEGER NOT NULL DEFAULT 0`, enums as TEXT with their values in a comment, UTC ISO instants from the server's `now`, JSON as TEXT with its shape named, no CHECK constraints, index names `<table>_<purpose>`, and no BEGIN, COMMIT, ROLLBACK, SAVEPOINT, PRAGMA or ATTACH.

Every child table carries `draft_id`, and every parent that children point at has a unique index on `(draft_id, id)`, so a foreign key `(draft_id, x_id)` can only point inside its own draft. A prototype on node:sqlite with foreign keys on confirmed it: a hold, an entry, a pod and a seat naming another draft's row all failed with a FOREIGN KEY error, and deleting a whole draft with seated players succeeded.

```sql
-- Cube Commonwealth drafts, 2026-12-09: draft nights and days, flights, pods, and results.
-- This is the drafts database (ludarium-drafts, binding DRAFTS_DB), never the site's database.
-- Apply with: npx wrangler d1 migrations apply ludarium-drafts. Setup: docs/drafts/SETUP.md.
-- Spec: docs/drafts/DATA-AND-API.md. No accounts and no email. Host and device tokens
-- are kept only as hashes; the door code and door key are kept as they are, for hosts to show.
-- Rankings and avoid marks are private to the player and the hosts, and are cleared when
-- the draft closes. Vote totals per Cube are frozen when a flight fires, and kept.
-- Every child row carries draft_id, and its foreign keys name (draft_id, id), so no row
-- can point into another draft.
-- Versions: every write in a draft adds 1 to drafts.version and stamps each scope it
-- changed (drafts, draft_players, draft_flights, draft_entries, draft_pods) with the new
-- number in changed_version; flights also stamp proposal_version for the staged seating
-- and overrides_version for the host overrides. Clients poll drafts.version.

-- One row per draft: a night or a day of Cube drafting. People find it by its slug and
-- join it with the door code or the door key the host shows in the room.
CREATE TABLE drafts (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  slug               TEXT    NOT NULL,                  -- 10 characters, public, in links; hard to guess, not a secret
  title              TEXT    NOT NULL,
  status             TEXT    NOT NULL DEFAULT 'live',   -- live, closed, frozen
  door_code          TEXT,                              -- 5 characters people type; hosts only; NULL once closed
  door_key           TEXT,                              -- 22 characters carried by the QR link; hosts only; NULL once closed
  door_open          INTEGER NOT NULL DEFAULT 1,        -- 0 while a host has shut the door: no self-joins or re-attaches
  version            INTEGER NOT NULL DEFAULT 1,        -- goes up by 1 on every write; clients poll it
  changed_version    INTEGER NOT NULL DEFAULT 1,        -- last change to settings, the door, Cubes, or host links
  player_count       INTEGER NOT NULL DEFAULT 0,        -- players in the draft, recounted by every write that adds or removes one
  round_minutes      INTEGER NOT NULL DEFAULT 50,       -- 10 to 120; the length of each new round
  is_practice        INTEGER NOT NULL DEFAULT 0,        -- 1 for a rehearsal with made-up players; never counted in stats
  created_how        TEXT    NOT NULL DEFAULT 'key',    -- key, open: which creation rule let it in; owner only
  closes_at          TEXT    NOT NULL,                  -- UTC ISO; each write pushes it to at least 12 hours ahead, never past 72 hours after created_at
  closed_at          TEXT,                              -- UTC ISO; host fixes stay open 7 days after this, then the draft freezes
  created_at         TEXT    NOT NULL,
  updated_at         TEXT    NOT NULL
);
CREATE UNIQUE INDEX drafts_slug ON drafts (slug);
-- A door code or door key points at one live draft. Closing a draft gives both back.
CREATE UNIQUE INDEX drafts_door_code ON drafts (door_code) WHERE door_code IS NOT NULL;
CREATE UNIQUE INDEX drafts_door_key ON drafts (door_key) WHERE door_key IS NOT NULL;
-- Clean-up finds live drafts past their close, and closed drafts past the fix window.
CREATE INDEX drafts_status_closes ON drafts (status, closes_at);
CREATE INDEX drafts_status_closed ON drafts (status, closed_at);

-- Host links. The host's link is made with the draft; hosts make co-host links. Only
-- hashes are kept. A link stops working when revoked, and is deleted when the draft freezes.
CREATE TABLE draft_hosts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id    INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  role        TEXT    NOT NULL DEFAULT 'cohost',  -- host, cohost
  token_hash  TEXT    NOT NULL,                   -- sha256 of 'drafts-host:' plus the token
  label       TEXT    NOT NULL DEFAULT '',        -- hosts only, for example "Co-host 2"
  how         TEXT    NOT NULL DEFAULT 'cohost',  -- create, cohost, rescue: how the link was made
  made_by     INTEGER,                            -- draft_hosts.id of the link that made this one; history only, no foreign key
  created_at  TEXT    NOT NULL,
  revoked_at  TEXT
);
CREATE UNIQUE INDEX draft_hosts_token ON draft_hosts (token_hash);
CREATE INDEX draft_hosts_draft ON draft_hosts (draft_id);

-- People in a draft. No accounts: a handle the player picked, shown in public, and one
-- row in draft_holds for each browser that holds this player.
CREATE TABLE draft_players (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id         INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  handle           TEXT    NOT NULL,                  -- public, 2 to 24 characters, see cleanHandle
  handle_key       TEXT    NOT NULL,                  -- the handle folded by handleKey, for the one-handle rule
  added_by         TEXT    NOT NULL DEFAULT 'self',   -- self, host
  priority         INTEGER NOT NULL DEFAULT 0,        -- 0 to 3, carried from earlier flights; private to the player and the hosts
  locked           INTEGER NOT NULL DEFAULT 0,        -- 1: no new holds by re-attach until a host unlocks
  changed_version  INTEGER NOT NULL,
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL
);
-- One handle per draft. handle_key folds case, accents, spaces, and punctuation, so
-- look-alike handles collide. The server leans on this index to settle races.
CREATE UNIQUE INDEX draft_players_handle ON draft_players (draft_id, handle_key);
-- Child rows name (draft_id, id), so they cannot point at another draft's player.
CREATE UNIQUE INDEX draft_players_draft_id ON draft_players (draft_id, id);

-- Which browsers hold which player. The browser keeps a private token in a cookie. Only
-- a hash of it, mixed with the draft's slug, is kept, so one browser cannot be followed from
-- one draft to the next. A browser holds at most one player in a draft; a player may be
-- held by up to 4 browsers. Released and removed holds stay as history until the draft
-- freezes.
CREATE TABLE draft_holds (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id     INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  player_id    INTEGER NOT NULL,
  device_hash  TEXT    NOT NULL,                  -- sha256 of 'drafts-device:', the slug, ':', and the cookie token
  how          TEXT    NOT NULL DEFAULT 'join',   -- join, reattach, create
  contested    INTEGER NOT NULL DEFAULT 0,        -- 1: made by re-attach while the player had another live hold; limited until a host confirms
  platform     TEXT    NOT NULL DEFAULT '',       -- iPhone, iPad, Android, Mac, Windows, Linux, other; hosts only
  created_at   TEXT    NOT NULL,
  seen_at      TEXT    NOT NULL,                  -- last write through this hold
  released_at  TEXT,                              -- set by release, by switching players, or by a host; the hold then does nothing
  released_by  TEXT,                              -- self, host
  FOREIGN KEY (draft_id, player_id) REFERENCES draft_players (draft_id, id) ON DELETE CASCADE
);
-- A browser holds one player per draft at a time.
CREATE UNIQUE INDEX draft_holds_device ON draft_holds (draft_id, device_hash) WHERE released_at IS NULL;
-- A player's live holds (released_at NULL) are found without reading their released ones.
CREATE INDEX draft_holds_player ON draft_holds (draft_id, player_id, released_at);
-- Hosts see the 30 holds released most recently without reading every released hold.
CREATE INDEX draft_holds_released ON draft_holds (draft_id, released_at);
-- Whether a browser ever held a player, for the same-browser flag, in one row.
CREATE INDEX draft_holds_browser ON draft_holds (draft_id, device_hash, player_id);

-- Cubes brought to the draft. cube_id is the Cube Library id in the site's database: no
-- foreign key, because that table lives in another database. Name and owner are
-- snapshots taken when the Cube was added, so later Library edits do not rewrite history.
-- A Cube that is not in the Library has cube_id NULL and never counts in Library stats
-- (a later stage may let the owner link it to its Library id; spec section 10).
CREATE TABLE draft_cubes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id    INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  cube_id     INTEGER,                      -- Cube Library id; NULL for a Cube that is not in the Library
  cube_name   TEXT    NOT NULL,             -- snapshot of the Library name, or the name a host typed
  cube_owner  TEXT    NOT NULL DEFAULT '',  -- snapshot of the Library's public owner name; empty when unlisted
  created_at  TEXT    NOT NULL
);
-- A Library Cube is brought once per draft. NULLs never clash, so unlisted Cubes are checked in code.
CREATE UNIQUE INDEX draft_cubes_once ON draft_cubes (draft_id, cube_id);
CREATE UNIQUE INDEX draft_cubes_draft_id ON draft_cubes (draft_id, id);

-- One row per flight: one seating of everyone present, then a draft at every table.
-- A draft starts with flight 1, its only flight in Stage 1.
-- While staged, proposal holds the seating the engine proposed and the host's edits.
CREATE TABLE draft_flights (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id         INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  number           INTEGER NOT NULL,                  -- 1, 2, 3 in the order they were added
  status           TEXT    NOT NULL DEFAULT 'open',   -- open, staged, running, finished
  seed             INTEGER NOT NULL,                  -- 0 to 4294967295, drawn when the flight is made; every staging reuses it; hosts only
  pod_count        INTEGER,                           -- host override: this many tables; NULL lets the engine decide
  lineup           TEXT,                              -- host override: JSON array of draft_cubes ids that run, one per table, in table order
  locks            TEXT,                              -- host override: JSON array of { playerId, cubeId }, ids as text
  featured         TEXT,                              -- host override: JSON { playerId, cubeId }: table 1, seat 1, that Cube
  proposal         TEXT,                              -- JSON StoredProposal (spec section 6); hosts only; NULL after fire and at close
  proposal_stale   INTEGER NOT NULL DEFAULT 0,        -- 1 once a player, ballot, override, or Cube changed after staging
  engine           INTEGER,                           -- DRAFTS_ENGINE_VERSION that staged or fired it
  votes            TEXT,                              -- JSON Votes, frozen at fire: how each Cube was ranked and avoided; hosts only for now; kept
  summary          TEXT,                              -- JSON StagingSummary, frozen at fire: totals and notes; hosts only; notes emptied at close
  lineup_by        TEXT,                              -- vote, tie, host or no-ballots: how the Cubes that run were chosen (ENGINE.md section 10), for seat sentences; set at fire, host after set-pod-cube; hosts and seated players only; NULL before fire and at close
  changed_version  INTEGER NOT NULL,                  -- last change to the staging input: entries, ballots, overrides, Cubes, status
  proposal_version INTEGER NOT NULL,                  -- last change to proposal: stage, unstage, edit-seating, fire
  overrides_version INTEGER NOT NULL,                 -- last change to pod_count, lineup, locks, featured: set-flight
  staged_at        TEXT,                              -- set to now by every stage, NULL after unstage; a fire from open sets it to fired_at
  fired_at         TEXT,
  finished_at      TEXT,
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL
);
CREATE UNIQUE INDEX draft_flights_number ON draft_flights (draft_id, number);
CREATE UNIQUE INDEX draft_flights_draft_id ON draft_flights (draft_id, id);

-- Who is in each flight, with that player's ballot for it. ranking NULL means no ballot;
-- two empty lists mean the player is happy anywhere. The ballot is private to the player
-- and the hosts, and is cleared when the draft closes.
CREATE TABLE draft_entries (
  draft_id    INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  flight_id   INTEGER NOT NULL,
  player_id   INTEGER NOT NULL,
  ranking     TEXT,                     -- JSON array of draft_cubes ids as text, first choice first; private
  avoid       TEXT,                     -- JSON array of draft_cubes ids as text, at most 2; private
  entered_by  TEXT,                     -- player, host: who sent the ballot; NULL with no ballot
  changed_version  INTEGER NOT NULL,    -- the write that made the entry or last sent its ballot (ballot, set-ballot)
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL,
  PRIMARY KEY (flight_id, player_id),
  FOREIGN KEY (draft_id, flight_id) REFERENCES draft_flights (draft_id, id) ON DELETE CASCADE,
  FOREIGN KEY (draft_id, player_id) REFERENCES draft_players (draft_id, id) ON DELETE CASCADE
);
CREATE INDEX draft_entries_player ON draft_entries (draft_id, player_id);

-- One row per table once a flight fires. Each pod drafts one Cube, then plays its own
-- Swiss rounds. state is the engine's PodState, stored whole and replaced by every pod
-- action. The round timer sits beside it, because the engine has no clock.
CREATE TABLE draft_pods (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id         INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  flight_id        INTEGER NOT NULL,
  table_number     INTEGER NOT NULL,                    -- 1, 2, 3; a featured player sits at table 1
  draft_cube_id    INTEGER NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'seated',   -- seated, playing, finished: kept in step with state
  state            TEXT    NOT NULL,                    -- JSON PodState (src/lib/drafts/types.ts); player ids are draft_players ids as text
  engine           INTEGER NOT NULL,                    -- DRAFTS_ENGINE_VERSION that made the state
  timer_round      INTEGER NOT NULL DEFAULT 0,          -- the round the timer belongs to; 0 before round 1
  timer_state      TEXT    NOT NULL DEFAULT 'idle',     -- idle, running, paused
  length_ms        INTEGER NOT NULL,                    -- planned length of the timer's round
  remaining_ms     INTEGER NOT NULL,                    -- time left while idle or paused; while running, as it stood when the clock last started or resumed
  ends_at          TEXT,                                -- UTC ISO while running: every phone counts down to it
  changed_version  INTEGER NOT NULL,                    -- last change to state; timer changes do not stamp it
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL,
  finished_at      TEXT,
  FOREIGN KEY (draft_id, flight_id) REFERENCES draft_flights (draft_id, id) ON DELETE CASCADE,
  FOREIGN KEY (draft_id, draft_cube_id) REFERENCES draft_cubes (draft_id, id)
);
CREATE UNIQUE INDEX draft_pods_table ON draft_pods (flight_id, table_number);
-- One physical Cube sits at one table in a flight.
CREATE UNIQUE INDEX draft_pods_cube ON draft_pods (draft_id, flight_id, draft_cube_id);
CREATE UNIQUE INDEX draft_pods_draft_id ON draft_pods (draft_id, id);

-- Who sits in which pod: one row per player per fired flight, with why they sit there.
-- rank, avoided, carry, and reason come from the ballot and are private to the player
-- and the hosts; they are cleared when the draft closes. The seat number itself lives
-- in the pod's state.
CREATE TABLE draft_seats (
  draft_id    INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  flight_id   INTEGER NOT NULL,
  pod_id      INTEGER NOT NULL,
  player_id   INTEGER NOT NULL,
  rank        INTEGER,                            -- ballot rank of the pod's Cube, 0 when unranked; private
  avoided     INTEGER,                            -- 1 when the player marked the pod's Cube to avoid; private
  carry       INTEGER,                            -- priority this seat earns for the next flight, 0 to 3; private
  reason      TEXT,                               -- JSON SeatReason from the engine; private
  created_at  TEXT    NOT NULL,
  PRIMARY KEY (flight_id, player_id),
  FOREIGN KEY (draft_id, flight_id) REFERENCES draft_flights (draft_id, id) ON DELETE CASCADE,
  FOREIGN KEY (draft_id, pod_id) REFERENCES draft_pods (draft_id, id) ON DELETE CASCADE,
  FOREIGN KEY (draft_id, player_id) REFERENCES draft_players (draft_id, id)
);
CREATE INDEX draft_seats_pod ON draft_seats (draft_id, pod_id);
-- A player with a seat cannot be deleted: the foreign key above has no cascade on purpose.
CREATE INDEX draft_seats_player ON draft_seats (draft_id, player_id);

-- Every write to a draft, by a player, a host, or the server itself, in order.
-- action_key is the id the client made for the write, so a retry finds its own row and
-- changes nothing. Every write batch inserts this row as its guard. base_version comes
-- from a check of everything the write depends on; a failed check gives NULL, and the
-- NOT NULL rule then stops the whole batch. Rows are only added, never changed, but for
-- one step: close sets body_hash to 'cleared-' and the kind on ballot and set-ballot rows,
-- so no hash of a ballot outlives the ballot. detail holds ids and the engine's own
-- action, never a token, a door code, a ballot, or a handle.
CREATE TABLE draft_actions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id       INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  action_key     TEXT    NOT NULL,                -- client-made id, 16 to 64 characters
  kind           TEXT    NOT NULL,                -- the action name, for example report or start-round
  actor          TEXT    NOT NULL,                -- player, host, system
  player_id      INTEGER,                         -- acting player; history only, no foreign key
  hold_id        INTEGER,                         -- the hold the player acted through; history only
  host_id        INTEGER,                         -- the acting host link; history only
  flight_id      INTEGER,                         -- what it touched, for the hosts' log
  pod_id         INTEGER,
  base_version   INTEGER NOT NULL,                -- the version the write was checked against
  version_after  INTEGER NOT NULL,                -- drafts.version once the write landed
  body_hash      TEXT    NOT NULL,                -- sha256 of the canonical body, secrets replaced by their hashes
  detail         TEXT    NOT NULL DEFAULT '{}',   -- JSON ActionDetail (spec section 5)
  flag           TEXT,                            -- contested, unheld, same-browser: a player report hosts should check
  created_at     TEXT    NOT NULL
);
CREATE UNIQUE INDEX draft_actions_key ON draft_actions (draft_id, action_key);
-- The hosts' log reads the newest rows first without sorting the whole draft's log.
CREATE INDEX draft_actions_draft ON draft_actions (draft_id, id);
CREATE INDEX draft_actions_flag ON draft_actions (draft_id, id) WHERE flag IS NOT NULL;
-- Recent joins, for the join flood limit; a leave or a removal never deletes these rows.
CREATE INDEX draft_actions_joins ON draft_actions (draft_id, created_at) WHERE kind = 'join';

-- Server errors. Never a token, a door code, a host key, a request body, or a handle:
-- the route, a short code, and the error message with anything token-like masked.
-- Each insert trims the table to the newest 500 rows.
CREATE TABLE draft_errors (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  route       TEXT    NOT NULL,                -- for example "POST /api/drafts/:slug"
  code        TEXT    NOT NULL,                -- short, for example thrown
  detail      TEXT    NOT NULL DEFAULT '',     -- the error message, cut to 300 characters
  draft_id    INTEGER,                         -- no foreign key, so errors outlive a deleted draft
  created_at  TEXT    NOT NULL
);
CREATE INDEX draft_errors_draft ON draft_errors (draft_id, created_at) WHERE draft_id IS NOT NULL;

-- The drafts rate limiter: one row per key and hour, so drafts never touch the site's
-- database. The hour comes first in the key, so clearing old hours reads only old rows.
CREATE TABLE draft_limits (
  window_start  TEXT    NOT NULL,             -- UTC ISO hour
  key_hash      TEXT    NOT NULL,             -- salted sha256 of a scope plus an address, a hold, a draft, or all
  count         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (window_start, key_hash)
);

-- Facts about this one database, set by hand (docs/drafts/SETUP.md). The row named
-- environment says production or preview. Every drafts read and write checks it against
-- the address the request came in on, so a preview can never touch production drafts.
-- An unmarked database refuses every drafts route except the version poll.
CREATE TABLE draft_meta (
  name   TEXT NOT NULL PRIMARY KEY,   -- environment
  value  TEXT NOT NULL                -- production, preview
);
```

13 tables and 28 indexes. The prototype also ran `EXPLAIN QUERY PLAN` on every statement the server repeats (poll, door code and key, host link, hold by device, action by key, log, flags, join flood, live holds, seats, pods, entries, errors, clean-up, limiter tidy): each one searches an index; none scans a drafts table.

No read walks a hold history. Released holds stay until the draft freezes, and any browser with the QR link can add one with each re-attach (150 an hour from one address: about 10,800 in a 72-hour draft, as many of them on one player as it likes). So every statement that reads `draft_holds` reaches only live holds (`released_at` NULL, through `draft_holds_player` or `draft_holds_released`), a browser's live hold (`draft_holds_device`), one hold of one browser and player (`draft_holds_browser`, for the report flag, under LIMIT 1), a hold by its id, or the 30 holds released most recently (host views), read newest first from `draft_holds_released` so that LIMIT 30 ends the walk with no sort before it. Measured with `.scanstats` on a draft with 20,000 released holds, 10,000 of them on one player: the host view's holds read visits 53 hold rows (before these indexes, about 40,000, with every released hold sorted); a report's flag read 9 (20,000); a count of that player's live holds (in a snapshot, a re-attach, the hold room line, and the oldest contested hold turning clean) visits their live holds alone (10,000). The join flood reads at most 60 rows of `draft_actions_joins`. Only clean-up's freeze, which deletes a draft's holds; the delete of a player who leaves or is removed, whose holds go with them; and the delete of a whole draft (the host's `delete` before any flight fires, or the owner's delete at any time), whose holds go with it, visit a history, once.

### What is cleared or deleted, and when

| What | When | How |
| --- | --- | --- |
| Ballots (`draft_entries.ranking`, `avoid`, `entered_by`) | at close | set to NULL |
| Ballot hashes (`draft_actions.body_hash` of `ballot` and `set-ballot` rows) | at close | set to `cleared-` and the kind: a ballot has few possible values, so its hash could be matched against guesses once the ballot is gone; a retry still finds its row (section 5) |
| Private seat data (`draft_seats.rank`, `avoided`, `carry`, `reason`, and `draft_flights.lineup_by`, which only those reasons read), `draft_players.priority` | at close | NULL, and priority 0 |
| Staging (`draft_flights.proposal`, `lineup`, `locks`, `featured`, `pod_count`) | proposal at fire; all at close | set to NULL |
| Staging summary notes (`draft_flights.summary`) | at close | `json_set(summary, '$.notes', json('[]'))`; the totals stay |
| Door code and door key | at close | set to NULL |
| Flights that never fired, with their entries | at close | deleted |
| Holds and host links | at freeze, 7 days after close | deleted |
| Drafts that never fired, and practice drafts | at freeze | the whole draft deleted |
| Limiter rows | older than 2 hours | deleted at clean-up |
| Errors | beyond the newest 500 | trimmed by each insert |
| Handles, Cubes, pods, seats, actions, vote totals, staging totals | kept | the record of the night; the owner can delete a draft, and hosts can rename a player or fix a pod's Cube in the fix window |

## 5. Versioning and safe retries

D1 has no interactive transactions: a Function cannot begin, read, decide and commit. The only atomic unit is `db.batch`, which runs its statements in one transaction and rolls all of them back when one fails. A batch counts as one query toward the 50 queries a request may make on the free plan (Cloudflare's D1 limits page); the per-statement limits (100 bound values, 100 KB of SQL) still apply. So every check a write depends on runs inside its batch, as SQL, and the server learns what happened by reading back afterwards.

### Numbers

- `drafts.version` starts at 1 and goes up by exactly 1 in every write batch. Polls read it. Every snapshot carries it.
- Scope stamps hold the version of the last write that changed a scope. A new row is born with the new version.

| Stamp | Changed by |
| --- | --- |
| `drafts.changed_version` | `settings`, `door`, `cohost`, `revoke`, `add-cube`, `remove-cube`, rescue, close |
| `draft_players.changed_version` | the player's handle, lock, holds (join, reattach, release, `remove-hold`, `confirm-hold`, `lock-player`), and priority wherever a write sets it: every seated player at fire, the player an `add-late` or `move-to-pod` seats, and each player whose priority a `set-pod-cube` decided live changes (close clears priorities with no stamp: the Rule below) |
| `draft_flights.changed_version` | the staging input: entries joining or leaving, ballots, Cubes added or removed, overrides, status, and `proposal_stale` when a change to the input sets it (`edit-seating` sets the flag under `proposal_version` alone, section 7, decision 63) |
| `draft_flights.proposal_version` | the proposal: `stage`, `unstage`, `edit-seating`, `fire` |
| `draft_flights.overrides_version` | the host overrides: `set-flight` |
| `draft_entries.changed_version` | one player's entry: made (join, `add-player`, create, `add-late`), or its ballot sent (`ballot`, `set-ballot`) |
| `draft_pods.changed_version` | the pod state, its Cube and its seats; not the timer |

Rule: a write that changes a row stamps that row's scope, and a write that changes a child row (an entry, a seat, a hold) stamps the parent scope named above. An entry stamps itself and the flight's input. Joins and ballots stamp the flight's input but not its proposal or overrides, so a stream of joins never refuses a host's seating edits or override changes. `set-pod-cube` decided on a live draft stamps every pod of its flight and holds them all to `seen` (the flight pods line, below): the carry, priorities and reasons it rewrites depend on the Cubes and seats at every pod, and `add-late` and `move-to-pod` compare only their own pods. Entries need no such line: once a flight runs, ballots are refused (flight status) and only unseated players leave or are removed (unseated), so no seated player's ranking or marks can change. Close is the one exception (section 7): it clears seat private data and priorities but stamps no pod and no player, so a fix sent after an expiry close goes ahead (section 9, Clean-up). That is safe because a fix decided on the closed draft reads none of that data (`set-pod-cube` there changes only the Cube), and a fix decided while the draft was live keeps the live line, which the close turns false (The guard, below).

### Modes

Every action reads a set of scope rows (its read set, listed per action in section 7) and declares one mode:

| Mode | Before the batch | In the guard | When the guard fails on a stamp |
| --- | --- | --- | --- |
| `seen` (host decisions) | every read stamp must be at most `seen`, else 409 `stale` at once | each read stamp equals the value loaded | 409 `stale` with a fresh snapshot |
| `whole` (`close`, `delete`) | `drafts.version` must equal `seen` | `drafts.version` equals `seen` | 409 `stale` with a fresh snapshot |
| `fresh` (every player write; host `start-round`, `cohost`, `add-cube`, `add-player`, `remove-players`, `rescue`) | nothing | each read stamp equals the value loaded | load again and decide again once; then a player gets 503 `busy` and a host 409 `stale` |
| `timer` | nothing | the four timer columns equal the values loaded | 409 `timer` with a fresh snapshot |

Every other host action is `seen`. Some actions compare no stamp at all (their read set is empty in section 7) because SQL lines guard everything they depend on; a join, for example, does not care which other players joined first, so a crowd scanning the QR code at once never retries.

Why these: a host decision (a result override, a seating move) must not land on a state the host never saw. A player's write only needs to land on the state it was decided from, so two reports of one match landing together become "first stands, then a dispute", as the rules say. Timer actions compare the timer itself and stamp nothing, so pausing the clock and entering results never refuse each other.

- `set-ballot` is `seen` on the entry's own stamp, so a host never overwrites a ballot the player sent after the host's view; other players' ballots never refuse it.
- `set-flight` is `seen` on the overrides stamp, so a host never overwrites another host's override change they have not seen; joins and ballots never refuse it.
- `undo-round` is `seen` on the pod stamp, because an undo throws results away. The engine's round check alone would let a late undo from a second device remove a round another host had undone and started again, with its new results.
- The six host actions left in `fresh` are a named exception to the brief's rule that the server refuses a stale host action (decision 57). `start-round` names its round, so a second device is refused by the engine as `wrong-round`, and results arriving at the end of a round must not make starting the next one stale. `cohost`, `add-cube` and `add-player` only add, behind guard lines (link room, Cube room, the cap). `remove-players` removes only the named, unseated players (the unseated and players exist lines). `rescue` has no snapshot to have seen: the person rescuing has lost every host link.

A double tap is a second action id with the same `seen`: it is stale (or the engine refuses it) and changes nothing, but for three named exceptions that add something on every tap (decision 57). A second timer `extend` from the same view extends again, since the `timer` mode compares the timer as loaded, not as seen (two taps of 60 seconds give 120). A second `cohost` or `rescue` tap carries the new token the page draws, so it makes a second link (the same token again is 400 `bad`, as is any token in use). The server cannot tell a double tap from two taps, just as two taps of a minute on a kitchen timer are two minutes. An extra co-host link counts against link room and can be revoked. Pages disable those three buttons until the answer comes. A network retry is the same action id: it is answered as `repeated` and changes nothing.

### One write, one batch

```text
1. Free checks: JSON, size, shape, ids, cleaning. No database.
2. Load: one batch keyed by slug: the draft row, the marker, this action id's row, the actor
   (hold by device hash, or host link by token hash), and the action's read set.
3. Answer early: an action row with this id and the same body hash is answered 200 with
   repeated: true (a hash close cleared matches a body of its kind); a different body hash is
   409 id-reused. Then marker, draft status, actor, seen itself (above the loaded version is
   400 bad, for every host action but rescue; the body reader checks only that it is at
   least 1), and the seen check (seen and whole modes).
4. Decide: pure code and the engine give a refusal, or the statements to run plus guard lines,
   stamps, the detail, a flag, notices.
5. Batch: [limiter upsert, guard, bump, ...statements].
6. Success: answer the fresh snapshot (plus notices), with Set-Cookie for player writes.
7. Failure: classify (below).
```

A decision that changes nothing (the engine answers with an unchanged state, for example a `same-report` notice) writes nothing, keeps the version, and is answered 200 with the snapshot and the notices.

A host answer carries the acting link's host snapshot, composed after the pipeline is done. When that link is no longer live by then (revoked since, deleted when the draft froze, or on a closed draft past its fix window, which reads as frozen: section 8, Effective freeze), composing refuses it as the snapshot route does (section 7), and that refusal is the answer, 401 `host`, whatever the pipeline decided: a retry of a write that landed (`repeated`), a 409 such as `closed`, or a success. The refusal is the newer truth, as a landed `delete` answers 404 `gone`, and it is the one thing the page can act on; other hosts see a landed write in the log. So a revoked co-host's retry is 401 `host`, and so is every host POST to a frozen draft. A player answer has no such refusal: its snapshot leaves out `me` when the hold is gone.

### The guard

The guard is the first statement after the limiter upsert. Every check is a line joined with AND from a fixed list in code; table and column names never come from a request.

Create is the one exception to that place, and so to the "first in every batch" of decision 8: its action row names the draft the same batch makes (`draft_actions.draft_id` references it), so it cannot come before that draft's row. Create builds its own batch (section 11, create.ts): the limiter upsert first, then the rows it makes, each naming the new draft by its slug, then its guard last, whose only lines are the marker and the create count, with `base_version` 0 and `version_after` 1. Of the statements before it, only the limiter upsert, which comes before every guard, touches the marker or the limiter row, so it reads what a first guard would, and a false line still rolls the whole batch back, which is the point of decision 8. The draft is born at version 1, so there is no bump.

```sql
INSERT INTO draft_actions (draft_id, action_key, kind, actor, player_id, hold_id, host_id, flight_id, pod_id,
                           base_version, version_after, body_hash, detail, flag, created_at)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9,
  (SELECT ?10 WHERE (SELECT value FROM draft_meta WHERE name = 'environment') = ?11
                AND EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND status = 'live' AND closes_at > ?15)
                AND (SELECT changed_version FROM draft_pods WHERE id = ?16 AND draft_id = ?1) IS ?17
                AND ...),
  (SELECT version + 1 FROM drafts WHERE id = ?1),
  ?12, ?13, ?14, ?15);
```

`?10` is the version the write was checked against (`seen` in `seen` and `whole` modes, the loaded version in `fresh` and `timer`), `?11` the host environment, `?12` the body hash, `?13` the detail JSON, `?14` the flag or NULL, `?15` now. Then the bump:

```sql
UPDATE drafts
SET version = version + 1,
    updated_at = ?2,
    closes_at = CASE WHEN status = 'live' AND closes_at < ?3 THEN min(?4, ?5) ELSE closes_at END
WHERE id = ?1;
```

with `?3` now plus 11 hours, `?4` now plus 12 hours, `?5` `created_at` plus 72 hours. Statements after the bump stamp with `changed_version = (SELECT version FROM drafts WHERE id = ?1)` and always carry `draft_id = ?1` in their WHERE clause.

- A false line makes the subquery NULL; `base_version` is NOT NULL; the insert fails and D1 rolls the whole batch back, the limiter count included. A conditional UPDATE could not do this: one that matches no rows succeeds, and the rest of the batch still runs.
- A repeated action id fails the unique index `draft_actions_key`, with the same rollback.
- A missing row reads NULL, and `NULL IS n` is false, so a deleted dependency counts as changed. Stamp, entry stamp and flight status lines compare with `IS`, which is null-safe (with `=`, a row missing at load could never pass); decide refuses a write whose compared row was missing at load (404 `gone`, or the action's own code such as `not-entered`), so a guard never holds a row to NULL.
- A compared value whose id the body does not carry cannot be in the read set, which names its ids before the load: flight 1's status for `join`, `add-cube` and `add-player` (found by its number), `remove-cube`'s flight 1 stamps, and the hold's player for `remove-hold` and `confirm-hold`. Decide holds it to its loaded value with a held line instead (the stamp or flight status line with `IS`; `heldLine` in db.ts). In mode `seen` a held stamp above `seen` is 409 `stale` at once, as a compared stamp is. A held line read back false is a moved compared value at classify step 5, answered by mode: a `fresh` action decides again once (a `join` racing a fire joins with no entry; an `add-cube` racing a fire is 409 `fired`), then 503 `busy` or 409 `stale`.
- A fix-window action decided on a closed draft uses the fixable line in place of the live line (live, or closed less than 7 days ago). Decided on a live draft, it keeps the live line: what it writes can depend on the draft being live (`set-pod-cube` writes seat private data, priorities and `lineup_by` only then, and close clears them), so a close that lands between its load and its batch refuses it instead of letting it write that data back. Classify step 5 answers such a write by mode: the fix-window actions are all `seen`, so 409 `stale` with the closed snapshot, and the host sends the fix again, which is then decided on the closed draft. The bump's CASE leaves `closes_at` alone on a closed draft.
- Measured on node:sqlite in the prototype: a stale stamp, a wrong marker, a missing marker, and a 241st player write in the hour each failed with "NOT NULL constraint failed: draft_actions.base_version" and left the limiter count where it was; a repeated id failed with "UNIQUE constraint failed". A guard has well under 40 bound values.

### Guard lines

Each action adds the lines its table in section 7 names. `?1` is the draft id.

| Line | SQL |
| --- | --- |
| env | `(SELECT value FROM draft_meta WHERE name = 'environment') = ?` |
| live | `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND status = 'live' AND closes_at > ?now)` |
| fixable | `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND ((status = 'live' AND closes_at > ?now) OR (status = 'closed' AND closed_at > ?weekAgo)))` |
| whole | `(SELECT version FROM drafts WHERE id = ?1) = ?seen` |
| stamp | `(SELECT changed_version FROM <drafts, draft_players, draft_flights, draft_pods> WHERE id = ? AND draft_id = ?1) IS ?loaded` (and `proposal_version` or `overrides_version` on flights; null-safe, and decide refuses a row missing at load) |
| entry stamp | `(SELECT changed_version FROM draft_entries WHERE flight_id = ?f AND player_id = ?p AND draft_id = ?1) IS ?loaded` |
| entry exists | `EXISTS (SELECT 1 FROM draft_entries WHERE flight_id = ?f AND player_id = ?p AND draft_id = ?1)` |
| host | `EXISTS (SELECT 1 FROM draft_hosts WHERE id = ?h AND draft_id = ?1 AND revoked_at IS NULL)`, plus `AND role = 'host'` for host-role actions |
| hold | `EXISTS (SELECT 1 FROM draft_holds WHERE id = ?h AND draft_id = ?1 AND player_id = ?p AND released_at IS NULL)`, plus `AND contested = 0` where a clean hold is needed |
| door | `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND door_code = ?c)`, or `door_key = ?k` (404 `door`) |
| door open | `EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND door_open = 1)` (409 `door-shut`); a separate line, so the read-back tells a rotated door from a shut one |
| flight status | `(SELECT status FROM draft_flights WHERE id = ?f AND draft_id = ?1) IN (...)`, or `IS ?s` where section 7 says it equals the loaded status |
| cap | `(SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1) < ?cap` |
| flood | `(SELECT COUNT(*) FROM (SELECT 1 FROM draft_actions WHERE draft_id = ?1 AND kind = 'join' AND created_at > ?tenMinutesAgo LIMIT ?joins)) < ?joins`, with `?joins` 60: the joins that landed in the window, whoever has left since, read through `draft_actions_joins` and never more than 60 of them. `'join'` stays a literal, since SQLite uses a partial index only for the value its WHERE names. The join's own guard row is inserted after its lines are read, so the 61st join in the window is the first refused |
| unseated | `NOT EXISTS (SELECT 1 FROM draft_seats WHERE draft_id = ?1 AND player_id IN (SELECT CAST(value AS INTEGER) FROM json_each(?ids)))` |
| players exist | `(SELECT COUNT(*) FROM draft_players WHERE draft_id = ?1 AND id IN (SELECT CAST(value AS INTEGER) FROM json_each(?ids))) = ?n` |
| unlocked | `(SELECT locked FROM draft_players WHERE id = ?p AND draft_id = ?1) = 0` |
| hold room | `(SELECT COUNT(*) FROM draft_holds WHERE draft_id = ?1 AND player_id = ?p AND released_at IS NULL) < 4` |
| link room | `(SELECT COUNT(*) FROM draft_hosts WHERE draft_id = ?1 AND role = 'cohost' AND revoked_at IS NULL) < 6 AND (SELECT COUNT(*) FROM draft_hosts WHERE draft_id = ?1) < 20` |
| Cube room | `(SELECT COUNT(*) FROM draft_cubes WHERE draft_id = ?1) < 12` |
| Cubes exist | `(SELECT COUNT(*) FROM draft_cubes WHERE draft_id = ?1 AND id IN (SELECT CAST(value AS INTEGER) FROM json_each(?ids))) = ?n`, each id once in `?ids` and `?n` their number (409 `stale`: a Cube was removed after the load, which would otherwise fail a pod's foreign key or leave overrides naming no Cube; decide answers 404 `gone` for one missing at load) |
| Cube free | `NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND draft_cube_id = ?c)` |
| Cube free in flight | `NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND flight_id = ?f AND draft_cube_id = ?c)` |
| no pods | `NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1)` |
| flight unstarted | `NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND flight_id = ?f AND json_array_length(state, '$.rounds') > 0)`: no pod of the flight has a round paired (decision 49), so a pod finished before its round 1 does not count, as a status test would |
| flight pods | `NOT EXISTS (SELECT 1 FROM draft_pods WHERE draft_id = ?1 AND flight_id = ?f AND changed_version > ?seen)` (409 `stale`); a line, not compared stamps, since a read set holds at most 8 items (`MAX_COMPARED` in write.ts) and a flight up to 12 pods |
| timer | `(SELECT timer_round = ?r AND timer_state = ?s AND ends_at IS ?e AND remaining_ms = ?m FROM draft_pods WHERE id = ?p AND draft_id = ?1)` |
| limit | `(SELECT count FROM draft_limits WHERE window_start = ?w AND key_hash = ?k) <= ?n` |

Preconditions that a race could break are lines, not only TypeScript: a player who leaves or is removed has no seat; a join fits the cap and the flood limit; a moved player's flight has no round paired; a `set-pod-cube` decided live finds no pod of its flight changed since `seen`; every Cube the overrides of a `set-flight` hold still exists (a `remove-cube` stamps no overrides), and so does the Cube a `set-pod-cube` sets (a line that only defends, since after fire a `remove-cube` is 409 `fired`); the player an `add-late` seats, and the player an `edit-seating` `add-player` edit adds, is still in the draft (a `remove-players` or `leave` stamps no pod and no proposal); a deleted draft has no pods; the acting link is live and the acting hold is live. Everything else the decision read is covered by a stamp line on the scope that holds it.

### Classifying a failed batch

Error text differs between D1 and node:sqlite, so the server reads only two fixed phrases from it, "constraint failed" (step 8) and "no such table" (section 9), and otherwise reads back, in one batch: this action id's row, the marker, the draft row, the actor row, the write's limiter row, every stamp in the read set, and the rows behind the action's extra lines (counts, seats, holds, the handle key's owner, the device's live hold, timer columns). It is a whole load (the action's own load statements included), so a write decided again decides from it without loading again. Then, in order:

1. The action row exists: same body hash (or a hash close cleared, for a body of that kind), 200 with the fresh snapshot and `repeated: true`; different, 409 `id-reused`.
2. The marker is missing: 503 `not-set-up`. It differs from the host environment: 503 `preview`.
3. The draft is gone: 404 `gone`. It is not open for this action: 409 `closed`.
4. The actor: a revoked or missing link is 401 `host`; a released hold, or a device whose live hold now has another id, is 401 `not-joined`; a contested hold where a clean one is needed is 409 `ask-host`. Then the write's hourly count, when it has one (section 3: `player` per hold, `host` per draft, `join` per address for a join by typed code and for every re-attach), read back without this write: at its limit, 429 `slow` with `retryAfterMs`. It comes before the stamps because a write past its limit cannot land this hour: deciding it again (`fresh`), or answering `stale` or `busy`, which the page meets by sending it again, would only spend more requests.
5. A stamp moved (an entry stamp included), a flight status the action loaded, a held line read back false (section 5, The guard), or, for a fix-window action decided on a live draft, the draft's status (a close landed first; step 3 let it through, since the fix window is open): by mode (section 5, Modes). A timer column moved: 409 `timer`.
6. The action's extra lines, in its own order: `door` (404: the code or key was rotated after the load; not counted again), `door-shut`, `full`, `slow` (join flood), `seated`, `player-locked`, `too-many-devices`, `links`, `cubes`, `in-use`, `started`, `not-entered`, `stale` (Cubes exist, flight pods, and players exist for `remove-players`, `add-late` and an `edit-seating` `add-player` edit), and so on. A held line is not read here: step 5 read it.
7. Unique indexes it relies on, found by reading: the handle key taken is 409 `name-taken` with `playerId`; this browser already holding a live hold is 409 `other-player`; a seat already in the flight is 409 `seated`; a Library Cube already in the draft is 409 `cube-twice`; a token hash in use is 400 `bad`; a slug, door code or door key clash means retry with fresh values (create, rotate), up to 5 times.
8. Nothing explains it: when the error message contains "constraint failed" (both D1 and node:sqlite say this), 409 `conflict` with a fresh snapshot, and the error is logged; anything else is logged by the pipeline with the draft id and answered 503 `unavailable`, never rethrown (section 9, Error log). Create, which has no draft to snapshot, logs a failed batch that nothing explains and answers 503 `unavailable` either way.

Player writes get 2 attempts in all; then 503 `busy` with `retryAfterMs: 1000`, and the page sends the same write again with the same action id. Host `fresh` actions get 2 attempts, then 409 `stale` with a snapshot.

### Action ids, body hash, detail

- **`actionId`:** required on every write, 16 to 64 characters of `[A-Za-z0-9_-]`, never starting with `system-` (reserved for clean-up). `crypto.randomUUID()` fits. The page keeps it until the write is confirmed and reuses it on every retry.
- **`seen`:** required on every host action except `rescue`: an integer from 1 to the current version, else 400 `bad`.
- **`body_hash`:** sha256 of the canonical body. `hostKey` and `turnstileToken` are dropped. `hostToken`, `deviceToken` and `token` are replaced by `sha256Hex('drafts-body:' + value)`, so a co-host retry with a new token is a different write, not a repeat. The canonical text is built directly from sorted key and value pairs (objects by sorted keys, arrays in order, JSON number and string text), never by assigning keys into a new object, so a key such as `__proto__` is kept. Close sets it to `cleared-` and the kind on `ballot` and `set-ballot` rows (section 4); such a row then matches a body of its own kind, so a retry after close still answers `repeated`.
- **`detail`** (JSON, `ActionDetail` in shared.ts, section 8): only these fields of the body, when present: `flightId`, `podId`, `toPodId`, `swapWith`, `playerId`, `playerIds`, `holdId`, `hostId`, `cubeId`, `libraryId`, `round`, `rounds`, `op`, `seconds`, `locked`, `force`, `switch`, `won`, `startTimer`, `edit` (a `SeatingEdit`), and for pod actions `pod` (the engine `PodAction` as applied). The server adds ids it made or reached: a new player's `playerId`, a new Cube's `cubeId`, a new link's `hostId`, and the links a revoke reached (`hostIds`). Settings changes store `fields` (the names changed). Create stores `{ cubes: n }`. Never a token, a key, a door code, a handle, a title, or a ballot. The hosts' log (newest first, as are the flags) is built at read time from `kind`, `detail` and the current handles.
- **System actions** (clean-up) use the keys `system-close-<draft id>` and `system-freeze-<draft id>`, with `body_hash` `system` and detail `{}`. Their guard is the marker plus the draft still due (live past `closes_at`, or closed 7 days ago), so two clean-ups racing write once.

### Reads

A snapshot has a public part, the same for every viewer at one version, and private parts (`me`, `host`) that depend on who asks.

1. One batch keyed by slug: the draft row (version V), the marker, the public rows, and the private reads for this viewer: with a cookie, the hold, its live hold count, its entries and its seats; with a host header, the link and every host read (section 8). One batch, so every part is consistent at V.
2. `now`, `minPollMs` and the effective status are added at compose time.

Stage 1 had no snapshot cache: no page shipped, so nothing polled. The page stage added one before any page reads snapshots (decision 13, and `PAGES.md` section 13.1), and no answer changed when it did. It lives in `src/server/drafts/cache.ts`, and `readSnapshot` in `view.ts` uses it only when the snapshot GET passes `caching` (the Cache API's default cache and the request's origin):

- **What is cached:** the public part only, the seven parts of `PublicView` (`draft`, `cubes`, `players`, `flights`, `pods`, `standings`, `standingsFinal`). `storePublic` builds the entry field by field as `{ slug, version, view }`, so `me`, `host`, `version`, `now` and `minPollMs` are never stored. They are made fresh for every answer.
- **The key:** a GET request on the site's own origin at `/api/drafts/_cache/v1/<slug>/<version>/<effective status>` (`cacheKey`). The effective status is in the key because the effective close and freeze (section 8) change the public part with no new version. The `v1` is the shape of an entry: raise it when `PublicView` changes shape, so entries from an older deploy all miss. No secret is in the key.
- **For how long:** an entry is stored with `Cache-Control: public, max-age=3600`, one hour, and the marker header `X-Drafts-Cache: 1` (`CACHE_HEADER`). Nothing removes an entry early: a new version has a new key.
- **Never stored:** the public part of a draft whose effective status is closed or frozen while a stored pod timer still says running. The effective close stops that timer at the moment of the read, so the time left differs from one second to the next.
- **A read with caching:** when the request has no host header, a small head batch comes first (the draft row, the marker, and with a cookie the viewer's hold, entries and seats, all at one version), with the same marker and `gone` checks in the same order as the whole read. The public part is then looked up. On a hit the answer is the stored public part plus `version`, `now`, `minPollMs` and `me` from the head batch, the same bytes the whole batch would have given. On a miss the one-batch read of step 1 answers alone, and its public part is stored.
- **What `readPublic` returns:** the stored `PublicView`, only its seven parts in the order a whole read gives them, or null. It is null (a miss) with no cache, no entry, an answer that is not ok, no marker header, a body whose `slug` or `version` differs from the ones asked for, a `view.draft.slug` that differs, a missing list, a `standingsFinal` that is not a boolean, a `standings` that is neither null nor a list, or a cache that throws. Extra keys on an entry never reach an answer. `readSnapshot` also treats a hit as a miss when the stored `draft.status` is not the status in the key.
- **Skipped:** any request with an `X-Drafts-Host` header, even an empty or malformed one, the answers to writes, the version poll, and any runtime with no default cache (Node and the tests, unless a test passes a stand-in).

Private parts are never put in any cache, and every answer is `Cache-Control: no-store`.

## 6. How the server calls the engine

`src/server/drafts/engine-io.ts` is the only server file that builds engine inputs, calls the engine, or decides anything from what it returns; snapshots get standings and the host view's staging input (`host.flights[].input`) from it too. `view.ts` passes stored engine values (pod states less the seed, votes, the summary, the proposal, seat reasons) through to snapshots as parsed JSON and decides nothing from them. Words are never made on the server: snapshots carry codes and data, and pages call `words.ts` (`reasonText`, `summaryText`, `noteText`, `pairingNoteText`) with names built from the snapshot.

- **Ids:** every id the engine sees is `String(row.id)`, but for the placeholder players that pad a night after fire (Seats after fire, below), which never reach a row or an answer. On the wire every id is the same decimal text, so engine types cross unchanged. Ids from a body must match `/^[1-9][0-9]{0,14}$/` (15 digits at most, so `Number(id)` is exact) and are bound to SQL as integers, always with `AND draft_id = ?1`. An id the action loads (a flight, pod, hold, link, Cube or player row it reads) that names no row of this draft, another draft's included, is 404 `gone`. An id the action only checks against what it loaded for this draft (an edit's players and Cubes, the player a pod action hands to the engine, `repair`'s lists, `reseat`'s `order`) is refused as any id outside that seating or pod is: the engine's code with `from` (409 `unknown-player`, `unknown-cube`, `bad-pairs`) or 400 `order`. Either way nothing is written, so no write reaches another draft (decision 6). `edit-seating`'s `add-player` is checked by no engine rule, so its player is loaded (404 `gone`), as `add-late` loads its player before the engine sees it, and a ballot's Cube ids not in the draft are dropped (section 7). JSON arrays of ids read through `json_each` are compared as `CAST(value AS INTEGER)`.
- **Seeds:** a flight's seed is 4 random bytes read big-endian as an unsigned 32-bit number (`newSeed`), drawn once when the flight is made, through the injectable `random`, and reused by every staging (ENGINE.md section 20). Each pod's seed is `podSeed(flight.seed, table)`. Event standings use flight 1's seed.
- **Engine version:** `DRAFTS_ENGINE_VERSION` (an integer constant in shared.ts, starting at 1) is stored on every staged proposal and pod state. Raise it whenever an engine change alters what any engine function returns for the same input. Fire refuses a proposal staged by another version with 409 `restage`. A raise that changes the stored PodState shape must also ship code that reads the older shape, wherever a state is parsed (`engine-io.ts` for actions, `view.ts` for snapshots).

### Building the staging input

`stageInput(flight, cubes, entries, players)` makes a `StageInput`. It takes rows as the drafts database returns them, by column name, and ignores other columns, so every caller passes its own rows: `flight` with `seed`, `pod_count`, `lineup`, `locks` and `featured` (JSON text as stored); `cubes`, each with `id` and `cube_name`; `entries`, the flight's, each with `player_id`, `ranking` and `avoid` (JSON text); `players`, at least every entered player, each with `id`, `handle` and `priority`. The flight actions call it with the rows they load, and `view.ts` with its snapshot rows for `host.flights[].input`, so the host page checks the same input the server stages:

| Field | From |
| --- | --- |
| `seed` | `draft_flights.seed` |
| `cubes` | every `draft_cubes` row of the draft, by id (the offer order), as `{ id, name: cube_name }` |
| `players` | every entry of the flight, by player id, as `{ id, name: handle, ballot, priority }`; `ballot` is null when `ranking` is NULL, else `{ ranking, avoid: avoid or [] }` |
| `podCount`, `lineup`, `locks`, `featured` | the flight's overrides, parsed; NULL is left out (`locks` as `[]`); a lock or featured seat naming a player who is no longer in the flight is left out, so a player leaving never blocks staging |

The input changes only through writes that stamp the flight's `changed_version`, which is how staleness and the flight stamp stay true. A Cube in the Cube slate (the Cubes the host picked to run; the code and the wire still call it a `lineup`), a lock, the featured seat or the proposal cannot be removed (409 `in-use`), and `set-flight` holds every Cube its overrides keep to the Cubes exist line (a `remove-cube` landing between its load and its batch makes it 409 `stale`), so the input never names a missing Cube. Once flight 1 fires, no Cube can be removed at all (409 `fired`, as for `add-cube`): the offer is frozen at fire, since the fired votes count every Cube on offer and the summary and seat reasons may name any of them, so every Cube a fired row names stays among the snapshot's `cubes`.

### Calls

| Step | Engine calls | Stored |
| --- | --- | --- |
| `set-flight` | `readNight(input)` with the new overrides. Refused (409, `from: 'stage'`) only for codes that depend on the overrides alone: `unknown-player`, `unknown-cube`, `duplicate-cube`, `lock-conflict`, `empty-lineup`, `bad-pod-count`, `too-few-cubes`, `pods-lineup-mismatch`, `lock-outside-lineup`, `locks-need-pods`. `too-few-players`, `pods-too-small` and `locks-overfill` depend on who has arrived, so the overrides are stored and `stage` reports them later. `readNight` stops at the first refusal (ENGINE.md section 4), so with under 2 players the overrides are checked only for ids | the overrides |
| `stage` | `stageFlight(input, { alternatives: false })` | `proposal = { engine, staged: result, seating: result.seating, edits: 0 }`, status `staged`, `proposal_stale` 0 (1 when the input moved since the load) |
| `edit-seating` | `editSeating(proposal.seating, edit, cubeIds)` | the new seating, `edits + 1`. Edits never block; the host page shows the check live |
| `fire` | open: `stageFlight(input, { alternatives: false })`, rows and `lineupBy` from the result. Staged: `checkStaging(input, seatingInFlight(input, seating), staged)`, its rows and `lineupBy`, refused with 409 `blocked` and its `blocks` when any. Then per table `createPod({ seed: podSeed(seed, table), players })`, and `cubeVotes(readNight(input))` for the votes | pods, seats, priorities, votes, summary, `lineup_by`, status `running`, proposal NULL |
| pod actions | `applyPodAction(state, action)` | the whole new state, derived status, timer columns where the action sets them |
| seats made or moved after fire (`add-late`, `move-to-pod`, `set-pod-cube`) | `readNight` over the flight's entries, every priority 0 and no overrides, padded to 2 players when fewer (`nightAfterFire`, section 6, Seats after fire), then `carryFor` with the Cubes at the flight's pods | the seat's private fields and the player's priority; for `set-pod-cube`, also the carry of the flight's other seats, their reasons where section 6 says, those players' priorities, and the flight's `lineup_by` (`host`) |
| `reseat` | `createPod({ seed: state.seed, plannedRounds: state.plannedRounds, players: order.map((id, i) => ({ id, seat: i + 1 })) })`, never on a finished pod (409 `finished` with `from: 'pod'`, section 7), since the fresh state would quietly unfinish it | the new state |
| reads | `podStandings(state)` per pod; `eventStandings(pods, flight1.seed)` when there are 2 or more pods | nothing: standings are derived |

Engine refusals are answered 409 `{ error: <engine code>, from: 'stage' | 'edit' | 'pod', snapshot }`. The page finds the message in `STAGE_MESSAGES`, `EDIT_MESSAGES` or `POD_MESSAGES` by `from`.

### The stored proposal

```ts
/** draft_flights.proposal. Hosts only. */
export type StoredProposal = {
  /** DRAFTS_ENGINE_VERSION that staged it. */
  engine: number;
  /** stageFlight's answer at the last stage, alternatives off. checkStaging takes it back as `staged`. */
  staged: StageResult;
  /** The seating as staged, then as hosts edited it. */
  seating: Seating;
  /** Host edits since the last stage. */
  edits: number;
};
```

Writes that change the input while a flight is staged do not touch the stored seating: they set `proposal_stale = 1` with `UPDATE draft_flights SET proposal_stale = 1, changed_version = ... WHERE id = ? AND draft_id = ?1 AND status = 'staged'`. At fire, `checkStaging` runs on the current input. It keeps a staged `forced-avoid` only while that input has the stored staging's `inputKey` and the tables hold the staging's Cubes (ENGINE.md section 11), so after any change to the input that seat fires as `avoided-after-change`, whether or not `edit-seating` cleared `proposal_stale`. Before it runs, ids in the seating that are no longer in the input are taken out with `seatingInFlight(input, proposal.seating)` in `fix.ts`, one `remove-player` edit for each (the host page runs the same helper for its review, so it shows the seating the server will check); players who joined after staging stay unseated (the `unseated` warning) and wait for `add-late`. A stale proposal needs `force`.

### Fire, step by step

1. Check the flight is open or staged, and, when staged, `proposal.engine` equals `DRAFTS_ENGINE_VERSION` (409 `restage`, as for a stored proposal that does not read) and not stale without `force` (409 `stale-proposal`).
2. Rows, summary and `lineupBy`: from `stageFlight` (open) or `checkStaging` (staged; blocks refuse). An engine refusal is 409 with `from: 'stage'`. `lineupBy` is the staging's, or `host` when the host's edits left the tables holding other Cubes (ENGINE.md section 11). The summary is `{ totals, notes }`: the totals of the rows that fire (the staging's, or `checkStaging`'s for an edited seating), and the notes of the staging that fired (the new staging when firing from open, else `proposal.staged.notes`). From a stored proposal the `forced-avoid` note stays only when the rows that fire put exactly its players on avoided seats and none of those rows is `avoided-after-change`, `host-moved` or `host-seated`; otherwise it is left out. That note says no seating with these Cubes does better, and a change to the input or a hand edit can make it false (ENGINE.md section 11), so the summary keeps it only while it holds at fire.
3. Per table t: `createPod({ seed: podSeed(seed, t), players: [{ id, seat }] })` from the rows of table t. A `PodError` here is a server fault: logged and answered 503 `unavailable`.
4. Votes: `cubeVotes(night)` with `night = readNight(input)` (ENGINE.md section 10), the same function the staging tallies use: per Cube in offer order, `byRank` (one count per rank from 1 to the number of Cubes, zeros included) and `avoids` (set-aside marks do not count).
5. One batch: the guard and bump; `INSERT INTO draft_pods ... SELECT ... FROM json_each(?pods)` (table, Cube, state, `length_ms` and `remaining_ms` from `round_minutes`); `INSERT INTO draft_seats ... SELECT ... FROM json_each(?rows) JOIN draft_pods ON flight_id and table_number` (rank, avoided, carry, reason); `UPDATE draft_players SET priority = carry` for every seated player through `json_each`, with their stamps; the flight row (status `running`, `fired_at`, `staged_at` when it is NULL (`COALESCE(staged_at, fired_at)`: a fire from open stages in the same write; a fire from staged keeps the stage's time), `votes`, `summary`, `lineup_by`, `engine`, `proposal` NULL, `proposal_stale` 0, both stamps). The prototype ran these statements as written.

Players who are not seated keep their priority (ENGINE.md section 9).

```ts
/** draft_flights.votes, counted at fire. Hosts only in Stage 1. */
export type Votes = {
  /** Players in the flight at fire. */
  players: number;
  /** Players whose ballot was not null. */
  ballots: number;
  /** cubeVotes(night): offer order; byRank[r] counts cleaned rankings with this Cube at rank r + 1. */
  cubes: CubeVote[];
};

/** draft_flights.summary, frozen at fire. Hosts only. Notes are emptied at close; totals stay. */
export type StagingSummary = { totals: StagingTotals; notes: StageNote[] };
```

### Pod actions

The server parses `state`, builds the engine action with `actor: { role: 'host' }` or `{ role: 'player', id }`, calls `applyPodAction`, and, when the state changed, writes one `UPDATE draft_pods SET state, status, engine, changed_version, updated_at, finished_at` plus the action's own rows:

| Action | Engine action | Also writes |
| --- | --- | --- |
| `report` (player), `set-result` | `report`, `set-result` | the flag on the action row (report only) |
| `start-round` | `start-round` | timer columns for round r |
| `undo-round` | `undo-round` | timer idle at round r - 1 |
| `drop`, `reinstate`, `repair`, `set-rounds` | the same | nothing else |
| `add-late` | `add-late` | the player's flight entry when they have none (no ballot); `INSERT INTO draft_seats` with reason `host-seated` and the private fields below; the player's priority |
| `remove-from-pod` | `remove` | `DELETE FROM draft_seats` |
| `move-to-pod` | `remove` on one pod, `add-late` on the other | both pod rows; the seat row gets the new `pod_id`, reason `host-moved` and the private fields below for the new Cube; the player's priority |
| `set-pod-cube` | none: the pod state holds no Cube | the pod's `draft_cube_id`; decided on a live draft (its flight running or finished), each of its seats gets reason `host-moved` and the private fields below for the new Cube, every other seat of the flight gets its carry again for the new set of running Cubes (rank and avoided stay; its reason stays unless it no longer fits the new Cubes, below), the players' priorities follow, and the flight's `lineup_by` becomes `host`; in the fix window only the Cube changes (private fields and `lineup_by` are already NULL). With `swapWith` the two pods trade Cubes: decided live, the seats of both pods get `host-moved` at their pod's new Cube, and every other seat of the flight keeps its rank, avoided mark and reason, since the Cubes that run are the same set (`seatsAfterCubeSwap`); in the fix window only the two Cubes change |
| `finish-pod` | `finish` | `finished_at`; the timer idle with `remaining_ms` 0 and `ends_at` NULL; the flight to `finished` with `WHERE ... AND NOT EXISTS (SELECT 1 FROM draft_pods WHERE flight_id = ? AND status <> 'finished')` |
| `reopen-pod` | `reopen` | `finished_at` NULL; the flight back to `running` when it was `finished` |

`report` sends the acting player as both `actor.id` and `player`; `set-result` and every host pod action send the body's `playerId` as `player`, with `actor: { role: 'host' }`.

Two hosts finishing the last two pods at once both see the flight finish: the conditional UPDATE runs inside each batch after its own pod row changes, and D1 runs batches one at a time.

### Seats after fire

A seat made or moved after fire still gets a reason, so every seat a player sees has a sentence. `nightAfterFire` in `engine-io.ts` builds the flight's `StageInput` from its entries with every priority 0 and no overrides, and reads it with `readNight` (in Stage 1 every flight is an event's first, so its input priority was 0; the overrides are left out because they can refuse on who has left). A fired flight can fall below 2 entries (`remove-from-pod` before round 1, then `remove-players` or the player's own `leave`), and `readNight` refuses fewer than 2 players, so when the flight has fewer the input is padded with placeholder players with no ballot and priority 0 until it has 2, with ids no draft row can have (`'0'`, then `'-1'`). Code reads players from this night only through `nightPlayer`, one at a time; a player with no entry yet (a walk-up whose entry `add-late` makes in the same batch) reads as no ballot and priority 0. One player's cleaned ballot, draw number and carry do not depend on the other players, so the placeholders change nothing and never reach a row or an answer. From the player's `NightPlayer` and the pod's Cube: `rank` (place in the cleaned ranking, 0 when unranked), `avoided` (the Cube is in their counting marks), `carry = carryFor(player, cubeId, running)` with `running` the Cubes at the flight's pods at that time (after the change, for `set-pod-cube`), and the reason `{ code, rank, ranked, misses: [], line: null }` with code `host-seated` (`add-late`) or `host-moved` (`move-to-pod`, `set-pod-cube`). The player's `priority` becomes the carry, as at fire. Carry depends on which Cubes run (ENGINE.md section 9), so `set-pod-cube` also works out `carryFor` again for every other seat of the flight with the new `running`, in the same batch, and sets those players' priorities. Their rank and avoided stay, since their Cube did not change. Their reason stays too, unless it no longer fits the new Cubes, the same test `checkStaging` puts a staged reason to (ENGINE.md section 11). `refitReason(reason, player, oldCube, newCube, running)` in `engine-io.ts` applies it, with `player` the `NightPlayer` and `running` the Cubes after the change: misses become `[]` when any of them names the old or the new Cube (one that ran may now be gone, one that did not run now runs); and a seat at a Cube its player marked (`forced-avoid`, `avoids-all-running` or `avoided-after-change`) gets `avoids-all-running` when every Cube now running is in the player's counting marks, else `avoided-after-change`, since a `forced-avoid` claim was made for the old Cubes. A changed code drops its misses and `line`. Every other code stays. The flight's `lineup_by` becomes `host`, so a one-table sentence never says the vote picked a Cube the host put there. `add-late` and `move-to-pod` leave the running Cubes, and `lineup_by`, as they were. With the padding, no person can cause a `readNight` refusal here (a draft holds at most 120 players and 12 Cubes, and a Cube at a pod cannot be removed), so one is a server fault: logged and answered 503 `unavailable`.

### What runs in the host's browser instead

The host view carries the staging input (`host.flights[].input`), the proposal, and the seed, so the host page calls `checkStaging`, `checkMove`, `moveOptions`, `potentialSwaps`, `potentialAdds`, `diffSeatings` and, to price other slates, `stageFlight` with alternatives on, in the browser. The server runs only what changes stored state. This keeps request CPU low on the free plan (10 ms a request): ENGINE.md section 21 measured a 120-player, 12-Cube staging, the slowest shape seen with alternatives off, at about 1.5 ms on a Mac (the slowest with them on, 64 players at 8 tables, took 3.2 to 3.8 ms), and alternatives cost a pass over every slate, one more count and up to two more stagings. Staging is not the heaviest engine call the server makes, though; pairing is. A `start-round`, or a `repair` the engine pairs, in a pod over 20 seats runs the pairing search, which took up to about 6 ms on a Mac (ENGINE.md section 21), and the snapshot every write answers with comes on top (section 9, the CPU limit). The `fewer-avoids` alternative and its note exist only in the browser's staging; the server's stored staging never has them.

## 7. Routes

### Rules every route follows

- Route files are thin, as the calendar's are: one `new Date()`, the binding check, the cross-site and body checks on writes, one server call (which checks the marker itself, in its first database batch, section 9; the version poll checks none), then `'error' in result ? refuse(...) : answer(...)`, and a catch that logs and answers 503 `unavailable`.
- `env.DRAFTS_DB` is passed as `draftsDb` and `env.DB` as `siteDb`, never `env.DRAFTS_DB ?? env.DB`.
- Every drafts answer is JSON with `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`, `X-Drafts: 1` (`DRAFTS_HEADER`) and `X-Content-Type-Options: nosniff`, set by `answer()` and `refuse()` in src/server/drafts/http.ts. An answer without `X-Drafts` did not come from a drafts route (section 9). The owner routes' own answers carry them too; the admin middleware in front of them, reused as it is, answers its own refusals (cross-site 403, Access 401 or 403, the site `DB` 503) with the site's `fail()`, which sets no `X-Drafts` and no nosniff.
- POST bodies: `Content-Type` media type exactly `application/json`; the body read from its stream with a 65,536 byte cap whatever `Content-Length` says; it must parse to a plain object. Else 400 `bad`.
- Every 409 on a draft route carries `snapshot`, the viewer's fresh snapshot. Every 429 and every 503 `busy` carries `retryAfterMs`.
- Owner routes keep the admin convention: whole-sentence errors such as "No such draft.", after the admin middleware (cross-site, Access, the `DB` check, no-store). They also check `DRAFTS_DB`, the tables and the marker: the list still answers 200 and names what is missing in its checks (section 9, Missing setup); the delete answers 503 with a sentence that names it.

| Method | Path | File | Who | Request | Success | Errors |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/drafts` | functions/api/drafts/index.ts | anyone; reads no cookie or header, and no database | none | 200 `CreateRule` (section 3, Who may create a draft) | none of its own |
| POST | `/api/drafts` | functions/api/drafts/index.ts | the host key holder; anyone in open mode, with or without the key | `CreateBody` | 200 `WriteAnswer` with `host`; Set-Cookie when the host plays | 400 `bad`, `cubes`, `cube`, `cube-name`, `title`, `minutes`, `closes`, `name`; 403 `cross-site`, `host-key`, `verify`, `creation-closed`; 429 `slow`; 503 `not-set-up`, `preview`, `unavailable` |
| POST | `/api/drafts/door` | functions/api/drafts/door.ts | anyone | `DoorBody`: `{ code }` or `{ key }` | 200 `DoorAnswer` | 400 `bad`; 404 `door`; 409 `door-shut`; 429 `slow`, `door-paused`; 503 |
| GET | `/api/drafts/:slug` | functions/api/drafts/[slug].ts | anyone; the cookie adds `me`; `X-Drafts-Host` adds `host` | none | 200 `Snapshot` | 401 `host` (header sent, even empty or malformed, but not a live link of this draft; any header once a closed draft is past its fix window, section 8, Effective freeze); 404 `gone`; 503; checked in the order 503, 404, 401 |
| GET | `/api/drafts/:slug/version` | functions/api/drafts/[slug]/version.ts | anyone; reads no cookie or header | none | 200 `VersionAnswer` | 404 `gone`; 503 `not-set-up`, `unavailable` |
| POST | `/api/drafts/:slug` | functions/api/drafts/[slug].ts | the door (join, reattach); a live hold (the rest) | `PlayerAction` | 200 `WriteAnswer`, Set-Cookie | per action, below |
| POST | `/api/drafts/:slug/host` | functions/api/drafts/[slug]/host.ts | a live link in `X-Drafts-Host`; or `rescue` with no header | `HostAction` | 200 `WriteAnswer`; a `delete` that landed answers 404 `gone` (section 7) | 401 `host`, also when the acting link is no longer live as the answer is composed, whatever the pipeline decided (section 5, after the pipeline); 403 `host-role`; per action, below |
| GET | `/api/where-we-play/admin/drafts` | functions/api/where-we-play/admin/drafts/index.ts | the owner | none | 200 `OwnerList`; runs clean-up | Access 401, 403; 503 |
| DELETE | `/api/where-we-play/admin/drafts/:id` | functions/api/where-we-play/admin/drafts/[id].ts | the owner | none | 200 `OwnerDeleteAnswer`: `{ deleted: id }` | 404 "No such draft."; 503 |

Slugs use the door alphabet in capitals, so `door` can never be a slug. The marker is checked on every route except the version poll, which stays one indexed row and reveals only a version and a status.

The version poll reads `SELECT version, status, closes_at, closed_at, player_count FROM drafts WHERE slug = ?` and nothing else.

### The big screen, printing, install and the owner page (milestone 3)

Milestone 3 of the pages (`docs/drafts/PAGES.md` section 13.4) adds no route, no method, no field and no migration. What its pages use, as it already stands:

- **The big screen** (`/cube-commonwealth/lineup/screen/`) reads `GET /api/drafts/:slug` and the version poll as any stranger does. It sets no cookie, but the browser sends the ones it holds, so the answer may carry a `me` part: the page drops it before it reaches state, and keeps public data and the door only. When the same browser holds a host link for the draft, the page sends `X-Drafts-Host` and keeps only `host.door` from the answer.
- **Its door check** is `POST /api/drafts/door`, once a minute by key and once every 5 minutes by typed code (`SCREEN.doorCheckMs` and `SCREEN.codeDoorCheckMs`). By key (`{ key }`): never counted, two reads (the marker and one indexed row), no write, no cookie set. By the typed code it was opened with (`{ code }`): the count is reserved and given back on every match, so a day of checks leaves no count, but each check writes the limiter row twice. The check stops once the draft's `closesAt` has passed.
- **What the check answers.** 200 `{ slug, title }`: the door stands. 404 `door`: the host has a new code, or the draft closed (the lookup finds live drafts only; the record still reads by its slug). 409 `door-shut` with the public snapshot: shut, same code and key. 429 `slow` or `door-paused`: typed codes from that address, or from everyone, are stopped for the hour. That is not a new code, so a code-only screen keeps showing what it has and asks again later. A key is past both limits.
- **A code-only screen stops at the first 404.** An old typed code is a failure like any other and counts against the venue's address (30 an hour), so the page must not ask again with it.
- **The screen link** carries the slug, the door key and the door code in the fragment (`d`, `k`, and the page-only key `c`). None of them reaches a server in a URL; the key and the code travel only in the JSON body of the door check.
- **Printed sheets** are drawn in the host's browser from the snapshot already on screen. Nothing is sent.
- **The manifest and the icons** are static files made at build (`src/pages/cube-commonwealth/lineup/manifest.webmanifest.ts` and the four `*.png.ts` beside it). They are not Functions, read no binding, and so answer on a preview with no drafts database. Cloudflare Pages serves them as it serves any asset: GET and HEAD, no cookie, revalidated on each load. The build check holds their type and size.
- **The owner page** (`/cube-commonwealth/where-we-play/admin/drafts/`) calls the two owner routes below and nothing else. The page itself is a static file with no data in it; the routes are what Access guards (section 13, step 7).

### Request bodies

```ts
/** How the site lets drafts start. */
export type CreationMode = 'key' | 'open' | 'closed';

/** GET /api/drafts. Only these two fields. */
export type CreateRule = {
  mode: CreationMode;
  /** The most players a draft started with no key holds: DRAFT_LIMITS.players.open in open mode, else 0. */
  players: number;
};

/** Ids are decimal text, the engine's ids. */
export type CreateBody = {
  actionId: string;
  /** Made by the host's browser: 32 random bytes, base64url. */
  hostToken: string;
  /** Key mode needs it. Open mode: left out or empty for an open draft, the right key for a key draft; a wrong one is refused. */
  hostKey?: string;
  turnstileToken?: string;
  /** 1 to 12. A Library Cube by id, or a Cube that is not in the Library by name. */
  cubes: ({ libraryId: string } | { name: string })[];
  /** Up to 80 characters; default "Cube draft". */
  title?: string;
  /** 10 to 120; default 50. */
  roundMinutes?: number;
  /** Later than the default close, at most 72 hours from now. */
  closesAt?: string;
  practice?: boolean;
  /** The host plays: a player, a hold for this browser, and a flight 1 entry. Needs a valid cookie or deviceToken (400 bad). */
  host?: { handle: string; deviceToken?: string };
};

export type PlayerAction = { actionId: string } & (
  | { action: 'join'; code?: string; key?: string; handle: string; deviceToken?: string }
  | { action: 'reattach'; code?: string; key?: string; playerId: PlayerId; switch?: boolean; deviceToken?: string }
  | { action: 'release' }
  | { action: 'rename'; handle: string }
  | { action: 'leave' }
  | { action: 'ballot'; flightId: string; ranking: CubeId[] | null; avoid?: CubeId[] }
  | { action: 'report'; podId: string; round: number; result: ResultInput }
  | { action: 'drop'; podId: string; won?: 0 | 1 }
);

export type TimerOp = 'start' | 'pause' | 'resume' | 'extend' | 'reset';

export type HostAction = { actionId: string; seen: number } & (
  | { action: 'settings'; title?: string; roundMinutes?: number; closesAt?: string }
  | { action: 'door'; op: 'rotate' | 'shut' | 'open' }
  | { action: 'cohost'; token: string; label?: string }
  | { action: 'revoke'; hostId: string }
  | { action: 'close' }
  | { action: 'delete' }
  | { action: 'add-cube'; libraryId?: string; name?: string }
  | { action: 'remove-cube'; cubeId: CubeId }
  | { action: 'add-player'; handle: string }
  | { action: 'rename-player'; playerId: PlayerId; handle: string }
  | { action: 'remove-players'; playerIds: PlayerId[] }
  | { action: 'remove-hold'; holdId: string }
  | { action: 'confirm-hold'; holdId: string }
  | { action: 'lock-player'; playerId: PlayerId; locked: boolean }
  | { action: 'set-ballot'; playerId: PlayerId; flightId: string; ranking: CubeId[] | null; avoid?: CubeId[] }
  | { action: 'set-flight'; flightId: string; podCount?: number | null; lineup?: CubeId[] | null; locks?: Lock[]; featured?: Lock | null }
  | { action: 'stage'; flightId: string }
  | { action: 'unstage'; flightId: string }
  | { action: 'edit-seating'; flightId: string; edit: SeatingEdit }
  | { action: 'fire'; flightId: string; force?: boolean }
  | { action: 'start-round'; podId: string; round: number; startTimer?: boolean }
  | { action: 'timer'; podId: string; round: number; op: TimerOp; seconds?: number }
  | { action: 'set-result'; podId: string; round: number; playerId: PlayerId; result: ResultInput | null }
  | { action: 'drop'; podId: string; playerId: PlayerId; won?: 0 | 1 }
  | { action: 'reinstate'; podId: string; playerId: PlayerId }
  | { action: 'add-late'; podId: string; playerId: PlayerId; seat?: number }
  | { action: 'remove-from-pod'; podId: string; playerId: PlayerId }
  | { action: 'move-to-pod'; podId: string; toPodId: string; playerId: PlayerId }
  | { action: 'set-pod-cube'; podId: string; cubeId: CubeId; swapWith?: string }   // swapWith: the pod that holds cubeId now; it takes this pod's Cube in the same write
  | { action: 'undo-round'; podId: string; round: number }
  | { action: 'repair'; podId: string; round: number; reopen?: PlayerId[]; pullIn?: PlayerId[]; pairs?: [PlayerId, PlayerId | null][] }
  | { action: 'set-rounds'; podId: string; rounds: number }
  | { action: 'finish-pod'; podId: string }
  | { action: 'reopen-pod'; podId: string }
  | { action: 'reseat'; podId: string; order: PlayerId[] }
);

/** POST to the host route with no X-Drafts-Host header. */
export type RescueBody = { action: 'rescue'; actionId: string; hostKey: string; code: string; token: string; label?: string };
```

Shape rules, checked before any read (400 `bad`): every field has its type; unknown fields are ignored; `join` and `reattach` carry exactly one of `code` and `key`, and `add-cube` and each create Cube exactly one of `libraryId` and `name`; `join`, `reattach` and create with `host` come with a valid device cookie or a `deviceToken` (section 3); a `deviceToken` that is sent must pass `isToken`, with or without a valid cookie; arrays have at most 128 items (`remove-players` 1 to 20, no repeats); numbers are safe whole numbers, with `seen`, `round` (0 allowed for `timer`, the drafting), `rounds`, `seat`, table numbers and `podCount` from 1, game counts from 0 and `won` 0 or 1; `ResultInput` and `SeatingEdit` match the engine's unions exactly; `seconds` is -3,600 to 3,600 and not 0, and only with `extend`; `closesAt` is UTC with `Z` (`YYYY-MM-DDTHH:MM`, seconds and up to 3 fraction digits optional) and a real date; `locks` has no null (send `[]` to clear it). The readers check shape only and answer a fresh copy without unknown fields, door codes cleaned and `closesAt` as `toISOString()` text. Checks with their own code (`name`, `title`, `label`, `cube-name`, `cubes`, `minutes`, `closes`, `avoid-limit`, `order`), `seen` against the version, and the engine's ranges belong to the actions.

### Player actions

Every player action except `join` and `reattach` needs this browser's live hold in this draft (401 `not-joined`). Guard lines always include env, live, and, for writes by a hold, hold and limit; a join by typed code and every re-attach carry the `join` limit by address instead (section 3, Rate limits). All player actions are mode `fresh`. "Stamps compared" is the read set of section 5; "none" means SQL lines guard everything the action depends on.

| Action | Stamps compared | Rules | Extra guard lines | Writes and stamps | Errors |
| --- | --- | --- | --- | --- | --- |
| `join` | none | handle cleaned; one per draft; enters flight 1 when open or staged | door; door open; cap; flood; flight status equals the loaded status (held: section 5, The guard) | player (born at V), hold (`how` join), entry when open or staged (born at V; flight stamp; stale when staged), `player_count` recounted | 400 `name`; 404 `door`; 409 `door-shut`, `name-taken`, `full`, `other-player`, `closed`; 429 `slow`, `door-paused` |
| `reattach` | none | not locked; fewer than 4 live holds; `contested` set inside the insert; `switch` releases the other hold | door; door open; player exists; unlocked; hold room; limit (`join` by address, by typed code or door key) | hold (`how` reattach); player stamp (and the released player's) | 404 `door`, `gone`; 409 `door-shut`, `player-locked`, `too-many-devices`, `other-player`; 429 `slow` (by typed code or door key), and `door-paused` for a typed code |
| `release` | none | the oldest contested hold of that player (the lowest id, section 3) turns clean when no clean live hold is left | hold | `released_at`, `released_by` self; player stamp | 401 `not-joined` |
| `rename` | none | clean hold; the handle index settles races | hold (clean) | handle, `handle_key`; player stamp | 400 `name`; 409 `name-taken`, `ask-host` |
| `leave` | none | no seat in any flight; clean hold | hold (clean); unseated | deletes the player (holds and entries go with it); flight stamp, stale when staged; `player_count` | 409 `seated`, `ask-host` |
| `ballot` | none | flight open or staged; the player is entered in it (409 `not-entered`); ids not in the draft and repeats dropped, nothing else (a ranked Cube also marked stays in both lists, and `readNight` decides: ENGINE.md section 8); at most 2 marks, counted after that cleaning; `ranking: null` withdraws the ballot, marks and all | hold (clean); flight status in (open, staged); entry exists | entry update (`entered_by` player); entry stamp; flight stamp, stale when staged | 400 `avoid-limit`; 404 `gone`; 409 `fired`, `not-entered`, `ask-host` |
| `report` | the pod | engine `report` as this player; the flag is decided from the holds read at load | hold; pod stamp | pod state; pod stamp; action flag | engine codes; 404 `gone` |
| `drop` | the pod | engine `drop` as this player; clean hold | hold (clean); pod stamp | pod state; pod stamp | engine codes; 409 `ask-host` |

### Host actions

Every host action needs a live link of this draft in `X-Drafts-Host` (401 `host`). Guard lines always include env, live (fixable for a fix-window action decided on a closed draft: section 5, The guard), host, and limit (`host` scope, per draft).

Draft and players:

| Action | Mode | Stamps compared | Rules | Extra guard lines | Writes and stamps |
| --- | --- | --- | --- | --- | --- |
| `settings` | seen | draft | title, minutes, `closesAt` cleaned (section 9); `closesAt` later than now and the current close, at most `created_at` plus 72 hours | draft stamp | draft fields; draft stamp |
| `door` | seen | draft | `rotate` draws a new code and key (retry on clash); `shut`, `open` set `door_open` | draft stamp | draft stamp |
| `cohost` | fresh | none | token rules (section 3); label cleaned, up to 40 (400 `label`), default "Co-host N" | link room | new link (`made_by` the actor); draft stamp |
| `revoke` | seen | draft | host role; not the actor's own link (409 `own-link`) | draft stamp; host role | `revoked_at` on the link and its descendants (json_each); draft stamp |
| `close` | whole | the draft's version | host role; the close steps (section 2) | whole; host role | section 2; stamps the draft, every flight left (input, proposal and overrides) and each entry whose ballot it cleared; never a pod or a player (section 5, Numbers) |
| `delete` | whole | the draft's version | host role; no flight has fired (409 `fired`) | whole; host role; no pods | the draft row (everything cascades); answered 404 `gone`, since no snapshot is left to send, and the same when sent again; the page treats it as done |
| `add-cube` | fresh | none | `libraryId` read from the site database (approved), or `name` cleaned and not folding to another Cube's name; flight open or staged (409 `fired`) | Cube room; flight status equals the loaded status (held) | Cube row; draft stamp; flight stamp, stale when staged |
| `remove-cube` | seen | draft; flight input and proposal (both held) | not at a pod, not in the slate, locks, featured, or the proposal's seating (409 `in-use`); then flight 1 open or staged (409 `fired`, as for `add-cube`: the offer is frozen at fire, section 6); a fire landing after the load moves both held stamps (409 `stale`) | Cube free; draft stamp; both flight stamps | deletes the Cube; draft and flight stamps, stale when staged |
| `add-player` | fresh | none | a player with no phone (`added_by` host); entered in flight 1 when open or staged | cap; flight status equals the loaded status (held), when open or staged | player, entry when open or staged (born at V); flight stamp; `player_count` |
| `rename-player` | seen; fix window | player | handle rules | player stamp | handle; player stamp |
| `remove-players` | fresh | none | 1 to 20 ids; none seated (409 `seated`; use `drop` or `remove-from-pod`) | players exist; unseated | deletes them; flight stamp, stale when staged; `player_count` |
| `remove-hold` | seen | player (held) | any hold of this draft; a contested one also locks the player | player stamp | `released_at`, `released_by` host; maybe `locked`; the oldest contested hold (the lowest id, section 3) turns clean when no clean live hold is left; player stamp |
| `confirm-hold` | seen | player (held) | the hold is live and contested | player stamp | `contested = 0`; player stamp |
| `lock-player` | seen | player | | player stamp | `locked`; player stamp |
| `set-ballot` | seen | the player's entry | as `ballot`, for any entered player; `entered_by` host, and the player sees `enteredBy: 'host'`; a ballot the player sent after the host's view refuses it (409 `stale`) | entry stamp; flight status in (open, staged) | entry update; entry stamp; flight stamp, stale when staged |

"Held" marks a compared value whose id the body does not carry, found by the load and held by a held line (section 5, The guard): flight 1 for `add-cube`, `add-player` and `remove-cube`, the hold's player for `remove-hold` and `confirm-hold`. A held stamp above `seen` is 409 `stale` at once; a held line read back false is classify step 5, by mode.

Flight:

| Action | Mode | Stamps compared | Rules | Extra guard lines | Writes and stamps |
| --- | --- | --- | --- | --- | --- |
| `set-flight` | seen | flight overrides | open or staged (409 `fired`); lock and featured players must be entered in this flight and Cubes must be this draft's (404 `gone`); a sent lock that is stored as it is for a player who has since left is dropped, not refused, so a host page that sends the list back whole still lands; `readNight` check (section 6); a field left out keeps its value, null clears it; another host's override change after this host's view refuses it (409 `stale`), while joins and ballots never do | overrides stamp; flight status in (open, staged); Cubes exist, for every Cube the overrides hold after the write (none: no line) | overrides; `overrides_version` and the flight stamp, stale when staged |
| `stage` | seen | flight proposal | open or staged (409 `fired`); `stageFlight` refusals are 409 with `from: 'stage'`; the input is not compared: when it moved between the load and the batch, the new proposal is stored as stale (`SET proposal_stale = (changed_version <> ?loaded), changed_version = ...` in one UPDATE, which reads the old row), so joins never refuse staging and never hide from it | proposal stamp; flight status in (open, staged) | proposal, status `staged`, `engine`, `staged_at` now; both flight stamps |
| `unstage` | seen | flight proposal | staged (409 `not-staged`, for a running or finished flight too) | proposal stamp | proposal, `engine` and `staged_at` NULL, `proposal_stale` 0, status `open`; both flight stamps |
| `edit-seating` | seen | flight proposal | staged (409 `not-staged`, for a running or finished flight too), with a stored proposal that reads (409 `restage`: only a damaged row, or one stored in an older shape, fails this); an `add-player` edit's player is a player of this draft (404 `gone`, section 6, Ids); `editSeating` refusals are 409 with `from: 'edit'` | proposal stamp; flight status staged; for an `add-player` edit, players exist for its player (409 `stale`: a `remove-players` or `leave` landing after the load stamps no proposal, so the edit would store a removed player's id; sent again, 404 `gone`) | the seating; `proposal_version`; `proposal_stale = (changed_version > ?seen)` in the same UPDATE, so a host who edits after seeing every input change clears the stale flag, and one who has not keeps it |
| `fire` | seen | flight input and proposal | section 6, Fire | both flight stamps; flight status in (open, staged) | pods, seats, priorities, votes, summary; `staged_at` from `fired_at` when firing from open; both flight stamps; player stamps |

Pod (each names `podId`, loaded with `AND draft_id = ?1`):

| Action | Mode | Rules | Extra guard lines | Writes and stamps |
| --- | --- | --- | --- | --- |
| `start-round` | fresh | engine `start-round`; `startTimer` starts the clock | pod stamp | state; timer for the round; pod stamp |
| `timer` | timer | the pod is not finished (409 `finished` with `from: 'pod'`, checked first, as for `reseat`: a finished pod takes no change but `reopen-pod`); `round` must equal `timer_round` (409 `timer`); the op must fit the timer state (409 `timer`) | timer | timer columns only; no stamp |
| `set-result` | seen; fix window | engine `set-result`; null clears | pod stamp | state; pod stamp |
| `drop`, `reinstate` | seen | engine | pod stamp | state; pod stamp |
| `add-late` | seen | engine `add-late`; the player is in this draft and has no seat in this flight (409 `seated`); a walk-up after fire is `add-player` first; an entry is made when the player has none | pod stamp; players exist, its player (409 `stale`: a `remove-players` or `leave` landed after the load; decide answers 404 `gone` for a player missing at load) | state; entry when missing (flight stamp); seat row with its private fields (section 6, Seats after fire); priority; player stamp; pod stamp |
| `remove-from-pod` | seen | engine `remove` (before the pod's round 1) | pod stamp | state; seat row deleted; pod stamp |
| `move-to-pod` | seen | both pods in one flight; no pod of that flight has a round paired (409 `started`; a pod finished before its round 1 has none, and the engine refuses a move from or to it with `finished`); engine `remove` then `add-late` | both pod stamps; flight unstarted | both states; the seat's `pod_id` and private fields (`host-moved`); priority; player stamp; both pod stamps |
| `set-pod-cube` | seen; fix window | a Cube of this draft at no other pod of this flight (409 `in-use`); live or in the fix window; decided live, it never lands after a close (section 5, The guard), and a pod of its flight already above `seen` is 409 `stale` at once | pod stamp; Cubes exist (its Cube); Cube free in flight; decided live, flight pods | `draft_cube_id`; decided live, the pod's seats (`host-moved`), the flight's other seats (carry, and reasons that no longer fit: section 6, Seats after fire), priorities with player stamps, and the flight's `lineup_by` (`host`); pod stamp, and decided live every pod stamp of the flight. **With `swapWith`** (a Cube swap with no spare Cube, decision 73): `swapWith` is another pod of this pod's flight (404 `gone`; the pod itself is 400 `bad`) that holds `cubeId` now (409 `stale` when it does not, since the view that offered the swap is old); the `in-use` rule and the Cube free in flight line are skipped, and both pods' stamps are in the read set, so neither Cube can move between the load and the batch; the write is the two `draft_cube_id` values traded, then decided live the same seat, priority, `lineup_by` and pod stamp statements, and in the fix window the two pod stamps only |
| `undo-round` | seen | engine `undo-round`; the round number is still checked by the engine | pod stamp | state; timer; pod stamp |
| `repair`, `set-rounds` | seen | engine | pod stamp | state; pod stamp |
| `finish-pod` | seen; fix window | engine `finish` | pod stamp | state, `finished_at`; the timer idle with 0 remaining; the flight when it was the last; pod stamp |
| `reopen-pod` | seen; fix window | engine `reopen`; the timer stays idle | pod stamp | state; the flight back to running; pod stamp |
| `reseat` | seen | not finished (409 `finished` with `from: 'pod'`, checked first: the engine refuses every action on a finished pod but `reopen`, and a fresh state would unfinish it; `reopen-pod` first); no round paired and nobody dropped (409 `started`); `order` lists the pod's players once each (400 `order`) | pod stamp | new state from `createPod`; pod stamp |

`rescue` is described in section 3. Mode `fresh`, guard lines env, live, door (code), link room and limit (`host`, per draft, on the row the co-host links share; there is no link to load or guard), and not door open: a shut door refuses joins and re-attaches, not a rescue; it writes a co-host link (`how` rescue) and the draft stamp, and answers the host snapshot for the new link. Sent with an `X-Drafts-Host` header, a rescue is 400 `bad` (401 `host` when the header is empty or malformed). Its errors: 400 `bad`, `label`; 403 `host-key`; 404 `door`, `gone`; 409 `closed`, `links`; 429 `slow`, `door-paused`; 503 `not-set-up`, `preview`.

Fixes after fire, in plain terms:
- **Wrong Cube at a pod:** `set-pod-cube`, live or in the fix window, so the record that later feeds Library stats is right. Two pods that picked up each other's Cube are fixed in one write with `swapWith`, spare Cube or none.
- **Two players should trade pods before round 1:** two `move-to-pod` actions. The first leaves one pod a player short for a moment; nothing pairs until a host starts round 1.
- **More players than the pods can take:** Stage 1 adds no pod after fire. Add them late to the pods there are, or start a second draft for them.
- **A page that gets 409 `stale` on a pod fix** (`set-result`, `drop`, `reinstate`, `add-late`) while another player reported elsewhere in the pod: the page compares the target match or player in the fresh snapshot, and when it is unchanged, sends the fix again by itself with the new `seen` and a new action id, up to 3 times for one tap (`PAGES.md` section 6.5); after the third it says the draft is busy and the host taps again. When it changed, the host decides again. Host pages need this; the server rule stays one stamp per pod. `set-pod-cube` decided live is also stale after any change at another pod of its flight (the flight pods line), and is sent again the same way while its pod still holds the Cube the host saw.

### Owner routes

- **List** (`GET /api/where-we-play/admin/drafts`): runs clean-up first (section 9, in its own try), then answers:

```ts
export type OwnerList = {
  /** Plain sentences the owner can act on. */
  checks: { ok: boolean; says: string }[];
  /** Newest 50 by id. */
  drafts: { id: string; slug: string; title: string; status: DraftStatus; createdHow: 'key' | 'open'; practice: boolean; players: number; createdAt: string; closesAt: string; closedAt: string | null }[];
  /** Newest 20. */
  errors: { id: string; route: string; code: string; detail: string; draftId: string | null; at: string }[];
  cleanup: { closed: number; frozen: number; deleted: number } | { failed: string };
};
```

  Checks, each one sentence: DRAFTS_DB is bound; the 13 tables exist (`sqlite_master`); the newest applied migration (ok only when `d1_migrations` exists and its newest file is `NEWEST_MIGRATION` in admin.ts, which a test keeps equal to the newest file in `migrations-drafts/`; so a later migration, applied before its code deploys, reads not ok until then); the marker is set and matches this address; the creation mode and what it needs (`DRAFTS_HOST_KEY` of 24 or more characters for key mode; `TURNSTILE_SECRET_KEY` for key mode in production and for open mode; `WWP_HASH_SALT` for open mode); rescue (`DRAFTS_HOST_KEY` of 24 or more characters, in every creation mode); `WWP_HASH_SALT` set; errors in the last 24 hours. That is 8 checks, always in this order. (The site `DB` needs no check here: the admin middleware already refuses every owner route without it.)

- **Delete** (`DELETE .../drafts/:id`): `DELETE FROM drafts WHERE id = ?1 AND (SELECT value FROM draft_meta WHERE name = 'environment') = ?2`. Zero rows changed: the marker decides between 503 and "No such draft." It takes no body and no action id: a retried delete finds no row and answers "No such draft.", and the draft is gone either way, so a retry is safe without one.
- **New host link:** not in Stage 1 (section 3, Rescue and the owner's link).

### Error codes

`DRAFT_MESSAGES` in shared.ts, with `type DraftErrorCode = keyof typeof DRAFT_MESSAGES`; `DRAFT_ERROR_STATUS` there holds the Status column, so no server file keeps its own table. Engine codes come with `from`, are always 409 (section 6), and use the engine's own messages.

| Code | Status | Message |
| --- | --- | --- |
| `bad` | 400 | That request did not make sense. |
| `cross-site` | 403 | Requests from other sites are not allowed. |
| `slow` | 429 | Too many tries. Wait a little and try again. |
| `busy` | 503 | The draft is busy. Your change will be sent again. |
| `unavailable` | 503 | Drafts are not working right now. Try again soon. |
| `not-set-up` | 503 | Drafts are not set up on this site yet. |
| `preview` | 503 | This preview address cannot use drafts. |
| `gone` | 404 | That draft is not here. |
| `closed` | 409 | This draft is closed. |
| `stale` | 409 | Someone changed the draft first. Here is the latest. |
| `conflict` | 409 | That clashed with another change. Here is the latest. |
| `id-reused` | 409 | That action id was already used for something else. |
| `door` | 404 | That door code did not match a draft. |
| `door-paused` | 429 | Typed codes are paused for a while. Scan the QR code or ask the host. |
| `door-shut` | 409 | The host has shut the door for now. Ask the host to add you. |
| `not-joined` | 401 | This browser is not in this draft. Join first. |
| `host` | 401 | That host link does not work any more. |
| `host-role` | 403 | Only the main host can do that. |
| `own-link` | 409 | You cannot revoke the link you are using. |
| `links` | 409 | This draft has all the host links it can hold. |
| `name` | 400 | Pick a name of 2 to 24 characters. Use letters, numbers, spaces, and . _ ' - only, and start with a letter or number. |
| `name-taken` | 409 | Someone in this draft already has that name. |
| `full` | 409 | This draft is full. |
| `other-player` | 409 | This browser already holds another player here. |
| `too-many-devices` | 409 | That player is open on 4 devices already. Ask the host. |
| `player-locked` | 409 | The host has locked that player. Ask the host. |
| `ask-host` | 409 | Ask the host to confirm this device first. |
| `seated` | 409 | That player already has a seat. |
| `host-key` | 403 | That host key is not right. |
| `verify` | 403 | The human check did not pass. Try again. |
| `creation-closed` | 403 | New drafts are turned off for now. |
| `cubes` | 400 | Bring 1 to 12 Cubes. |
| `cube` | 400 | That Cube is not in the Cube Library. |
| `cube-name` | 400 | Give each Cube its own name of up to 60 characters. |
| `cube-twice` | 409 | That Cube is already in this draft. |
| `in-use` | 409 | That Cube is at a pod, in a host setting, or in the seat plan. |
| `title` | 400 | Keep the title to one line of up to 80 characters. |
| `label` | 400 | Keep the label to one line of up to 40 characters. |
| `minutes` | 400 | Rounds can be 10 to 120 minutes long. |
| `closes` | 400 | The draft can stay open later than now, up to 72 hours after it began. |
| `avoid-limit` | 400 | Mark at most 2 Cubes to avoid. |
| `fired` | 409 | Seats have already gone out. |
| `not-entered` | 409 | That player is not in the seating yet. |
| `not-staged` | 409 | Plan the seats first. |
| `stale-proposal` | 409 | Players or rankings changed since the seat plan was made. Plan the seats again, or start anyway. |
| `blocked` | 409 | The seat plan has problems. Fix them first. |
| `restage` | 409 | That seat plan came from an older version. Plan the seats again. |
| `started` | 409 | A round has already started. |
| `order` | 400 | List every player in the pod once. |
| `timer` | 409 | The clock changed first. Here is the latest. |

## 8. Snapshots

Built field by field in src/server/drafts/view.ts, so a column added later cannot slip out. Types live in shared.ts; engine types come from types.ts with `import type`.

```ts
export type DraftStatus = 'live' | 'closed' | 'frozen';
export type FlightStatus = 'open' | 'staged' | 'running' | 'finished';
export type PodStatus = 'seated' | 'playing' | 'finished';

/** The same for every viewer at one version and effective status (the page stage may cache it by both, section 5, Reads). */
export type PublicView = {
  draft: {
    slug: string;
    title: string;
    /** Effective: closed once closesAt has passed, even before the row says so. Set at compose time. */
    status: DraftStatus;
    closesAt: string;
    closedAt: string | null;
    roundMinutes: number;
    practice: boolean;
    doorOpen: boolean;
  };
  /** By id: the offer order. owner is the Library's public owner name, or empty. */
  cubes: { id: CubeId; libraryId: string | null; name: string; owner: string }[];
  /** By id. Handles only. */
  players: { id: PlayerId; handle: string }[];
  /** entered and ballots are counts, never whose. Flights that never fired are gone once closed. */
  flights: { id: string; number: number; status: FlightStatus; entered: number; ballots: number }[];
  /** Fired pods, by flight then table. */
  pods: PodView[];
  /** eventStandings over every pod, flight 1's seed; null with fewer than 2 pods. */
  standings: StandingRow[] | null;
  /** True once every fired pod is finished and no flight is open, staged or running. Until then standings mix finished and part records. */
  standingsFinal: boolean;
};

export type PodView = {
  id: string;
  flightId: string;
  table: number;
  cubeId: CubeId;
  status: PodStatus;
  /** The engine state without its seed: seats, drops, rounds, matches, results, disputes, pairing notes. */
  state: Omit<PodState, 'seed'>;
  timer: TimerView;
  standings: PodStandings;
};

/**
 * Round 0 is the drafting itself. Phones count down to endsAt, corrected by now. remainingMs is the time left while
 * idle or paused; while running it is the stored value from when the clock last started or resumed, not the time
 * left (section 2, Round timer), so the public part stays the same at one version.
 */
export type TimerView = { round: number; state: 'idle' | 'running' | 'paused'; lengthMs: number; remainingMs: number; endsAt: string | null };

/** The cookie's player in this draft. */
export type MeView = {
  playerId: PlayerId;
  holdId: string;
  /** Live holds on this player, this one included. More than 1: someone else holds this player too. */
  holds: number;
  /** This hold waits for a host: ballots and seat reasons are hidden here. */
  contested: boolean;
  /** ballot is null when contested, closed, or none was sent. Entries in flights that never fired are gone once closed. */
  entries: { flightId: string; hasBallot: boolean; ballot: Ballot | null; enteredBy: 'player' | 'host' | null }[];
  /**
   * Private fields are null when contested or closed. lineupBy is the flight's lineup_by, the fact
   * reasonText needs beyond the row (ENGINE.md section 10); only seated players and hosts see it.
   */
  seats: { flightId: string; podId: string; rank: number | null; avoided: boolean | null; carry: number | null; reason: SeatReason | null; lineupBy: LineupBy | null }[];
};

export type LogEntry = {
  id: string;
  kind: string;
  actor: 'player' | 'host' | 'system';
  playerId: PlayerId | null;
  holdId: string | null;
  hostId: string | null;
  flightId: string | null;
  podId: string | null;
  detail: ActionDetail;
  flag: 'contested' | 'unheld' | 'same-browser' | null;
  at: string;
};

export type HostFlightView = {
  id: string;
  status: FlightStatus;
  seed: number;
  podCount: number | null;
  lineup: CubeId[] | null;
  locks: Lock[];            // a stored lock of a player who is no longer entered is left out
  featured: Lock | null;    // null too when its player is no longer entered
  /** What the engine would stage now, ballots included. Null once fired, and once closed. */
  input: StageInput | null;
  /** Null unless staged. */
  proposal: StoredProposal | null;
  stale: boolean;
  /** Frozen at fire. */
  votes: Votes | null;
  /** Frozen at fire: totals of the seating that fired, notes of the staging that fired (less a `forced-avoid` that no longer holds, section 6). Notes are empty once closed. Notes keep their ids: pages name a player removed since as "a removed player" (Ids that outlive their rows, below). */
  summary: StagingSummary | null;
  /** How the Cubes that run were chosen, for seat sentences: set at fire, 'host' after set-pod-cube. Null before fire and once closed. */
  lineupBy: LineupBy | null;
  entries: { playerId: PlayerId; hasBallot: boolean; enteredBy: 'player' | 'host' | null; updatedAt: string }[];
};

/** Only for a live host link of this draft. */
export type HostView = {
  hostId: string;
  role: 'host' | 'cohost';
  door: {
    code: string | null;
    key: string | null;
    open: boolean;
    /** Typed codes are refused everywhere for the rest of the hour. */
    paused: boolean;
    /** Joins in the last 10 minutes as the join flood counts them, players who left since included; at most 60. */
    recentJoins: number;
  };
  links: { id: string; role: 'host' | 'cohost'; label: string; how: 'create' | 'cohost' | 'rescue'; madeBy: string | null; createdAt: string; revokedAt: string | null }[];
  players: {
    id: PlayerId;
    addedBy: 'self' | 'host';
    priority: number;
    locked: boolean;
    joinedAt: string;
    /**
     * This player's live holds, and those of the draft's 30 released most recently (ties by id) that are this
     * player's, by id: every re-attach that lands can leave a released row, so hosts see the newest, as with flags
     * and the log. Nothing else in the view is counted from them. Read in two parts, the live holds and then the
     * released ones newest first, stopped at 30, so the read never walks the released history (section 4).
     */
    holds: { id: string; how: 'join' | 'reattach' | 'create'; platform: string; contested: boolean; createdAt: string; seenAt: string; releasedAt: string | null; releasedBy: 'self' | 'host' | null }[];
  }[];
  flights: HostFlightView[];
  /** Every fired seat. Private fields are null once closed. */
  seats: { flightId: string; podId: string; playerId: PlayerId; rank: number | null; avoided: boolean | null; carry: number | null; reason: SeatReason | null }[];
  /** Newest 20 flagged reports. */
  flags: LogEntry[];
  /** Newest 30 actions. */
  log: LogEntry[];
  /** Server errors logged for this draft in the last hour. */
  trouble: number;
};

export type Snapshot = PublicView & {
  /** drafts.version the snapshot was read at. Hosts send it back as seen. */
  version: number;
  /** Server time, UTC ISO. */
  now: string;
  /** The server's floor for the next poll. */
  minPollMs: number;
  me: MeView | null;
  host: HostView | null;
};

export type WriteAnswer = Snapshot & { repeated?: true; notices?: PodNotice[] };
/** GET /api/drafts/:slug/version: one indexed row. `status` is effective, as in the snapshot. */
export type VersionAnswer = { version: number; status: DraftStatus; minPollMs: number; now: string };
export type DoorAnswer = { slug: string; title: string };
export type ErrorAnswer = {
  error: string;
  from?: 'stage' | 'edit' | 'pod';
  snapshot?: Snapshot;
  retryAfterMs?: number;
  playerId?: PlayerId;
  blocks?: SeatingProblem<SeatingBlockCode>[];
};

/** draft_actions.detail. Only ids and small values from the body, never a token, key, door code, handle, title or ballot. */
export type ActionDetail = {
  flightId?: string;
  podId?: string;
  toPodId?: string;
  swapWith?: string;
  playerId?: PlayerId;
  playerIds?: PlayerId[];
  holdId?: string;
  hostId?: string;
  /** A draft_cubes id; set by the server for add-cube. */
  cubeId?: CubeId;
  libraryId?: string;
  round?: number;
  rounds?: number;
  op?: TimerOp | 'rotate' | 'shut' | 'open';
  seconds?: number;
  locked?: boolean;
  force?: boolean;
  switch?: boolean;
  won?: 0 | 1;
  startTimer?: boolean;
  edit?: SeatingEdit;
  /** The engine PodAction as applied. */
  pod?: PodAction;
  /** Links a revoke reached. */
  hostIds?: string[];
  /** Settings: the names of the fields changed. */
  fields?: string[];
  /** Create: how many Cubes. */
  cubes?: number;
};

/** Limits in shared.ts, one place for the server and pages. */
export const DRAFT_LIMITS = {
  players: { key: 120, open: 40 },
  cubes: 12,
  handle: { min: 2, max: 24 },
  title: 80,
  label: 40,
  cubeName: 60,
  roundMinutes: { min: 10, max: 120, default: 50 },
  avoidMarks: 2,
  holdsPerPlayer: 4,
  cohostLinks: 6,
  linksEver: 20,
  removePlayers: 20,
  arrayItems: 128,
  bodyBytes: 65_536,
  timerExtendSeconds: 3_600,
  closeHours: { first: 24, slide: 12, slack: 1, cap: 72 },
  fixWindowDays: 7,
  joinFlood: { joins: 60, minutes: 10 },
  hostKey: { min: 24 },
} as const;

/** Rate limits per hour (section 3). */
export const PER_HOUR = {
  doorFail: 30,
  doorFailAll: 150,
  keyFail: 20,
  join: 150,
  create: { key: 10, open: 3 },
  player: 240,
  host: 300,
} as const;

/** The poll floor (section 8): DRAFTS_POLL_MS held to minMs..maxMs, times 1 up to 16 players, 2 up to 40, 4 above. */
export const POLL = {
  defaultMs: 5_000,
  minMs: 2_000,
  maxMs: 60_000,
  closedMs: 60_000,
  busyRetryMs: 1_000,
  times: [{ upTo: 16, times: 1 }, { upTo: 40, times: 2 }],
  timesAbove: 4,
} as const;
```

`DraftsEnv`, `Tools` and the D1 type live in src/server/drafts/env.ts:

```ts
import type { D1Statement, WwpEnv } from '../where-we-play/env.ts';

/** D1 as drafts use it: the site's D1Statement, and a batch that says what each statement returned (rows for SELECT and RETURNING). */
export interface DraftsD1 {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<{ results: Record<string, unknown>[]; success: boolean; meta: { changes?: number; last_row_id?: number } }[]>;
}

/** The site's env plus the drafts bindings. Every field may be missing; routes check. */
export interface DraftsEnv extends WwpEnv {
  DRAFTS_DB?: DraftsD1;
  /** Secret, 24 characters or more, for key mode and rescue. */
  DRAFTS_HOST_KEY?: string;
  /** key (default), open or closed. */
  DRAFTS_CREATE?: string;
  /** Text holding a whole number; held to 2,000 to 60,000. */
  DRAFTS_POLL_MS?: string;
}

/** What the server reads from the world, injected so tests control it. The snapshot cache lives in cache.ts. */
export type Tools = {
  /** The request's one clock reading. */
  now: Date;
  /** Fills the array with random bytes: crypto.getRandomValues in production, seeded in tests. */
  random: (bytes: Uint8Array) => Uint8Array;
  /** For Turnstile; mocked in tests. */
  fetch: typeof fetch;
};
```

Who sees what:

| Viewer | Gets |
| --- | --- |
| anyone | the public part: title, status, Cubes with Library owner names, handles, flight counts, fired pods with seats, rounds, matches, results, disputes, pairing notes, timers, standings |
| a player (clean hold) | plus `me`: their own ballots, their own seat reasons and ranks (with the flight's `lineupBy` their sentence may need), and how many browsers hold them |
| a player (contested hold) | plus `me` without ballots or seat reasons |
| a host or co-host | plus `host`: door code and key, links, every player's holds (live, and the newest 30 released), priority and lock, every ballot through `input`, proposals, votes, the staging summary, each flight's `lineupBy`, private seat data, flags, the log, trouble; and `me` when the same browser plays |

Never in any answer: token hashes, tokens (the cookie header aside), the host key, flight and pod seeds outside `host`, `created_how`, error rows (the owner list aside). Never to anyone but that player and the hosts: rankings, avoid marks, seat rank, avoided, carry, reason, priority, holds. Vote totals only to hosts in Stage 1: at a 6-player table a total can give away a ballot.

Players and seats after fire: a player who joined after fire has no seat until a host uses `add-late`. Their `me.seats` is empty, and host pages list the waiting players as the players with no seat in the running flight (every player and every seat are in `host`). A round marked stale is public (`rounds[].stale` in the pod state), so every viewer sees it; the `stale` notice itself goes only to the acting host. Text for players about carry or priority ("you go first next flight") waits for the event stage, which has a next flight.

Ids that outlive their rows: stored records keep the ids they were written with, and the server neither rewrites nor drops them: the fired summary's notes, the stored proposal's staging, seat reasons, and the hosts' log and flags. A player removed after fire (`remove-from-pod` before round 1, then `remove-players` or `leave`, section 6, Seats after fire) is no longer among the snapshot's players, and a Cube removed while its flight was staged is no longer among its `cubes`, yet a note, a staged row or a log row can still name them. Pages give every such id a name in the names they pass to `words.ts` and the log: "a removed player" or "a removed Cube", never the bare id (`words.ts` falls back to the id only when a name is missing). Once flight 1 fires no Cube can be removed (section 7, `remove-cube`), so every Cube a fired row names stays in `cubes`.

Pages escape every string. Handles, titles, labels and Cube names are cleaned to one line of plain text with no angle brackets; later Discord posts must send `allowed_mentions: { parse: [] }`.

**Effective close:** when `closesAt` is at or before now and the row still says live, composing shows the draft as the stored close (section 2, Closing) would leave it if it ran at now, so a viewer sees the same closed draft before and after clean-up: status `closed`; `draft.doorOpen` and `host.door.open` false, and the host door's `code` and `key` null; flights that never fired left out, with their entries (public `flights`, `me.entries`, `host.flights`), so `standingsFinal` reads only the flights that stay; on those, public `ballots` 0, every entry's `hasBallot` false and `enteredBy` null (`me` and `host`), `me` ballots null, and on `host.flights[]` `input`, `proposal`, `podCount`, `lineup`, `featured` and `lineupBy` null, `locks` empty and summary notes empty (totals kept); `me` and host seat private fields null (`lineupBy` with them); host players' `priority` 0; and a running timer `idle`, with `remainingMs` the time left at now (never below 0) and `endsAt` null. Only three things differ from the stored close: `closedAt` (null until the row closes), `version` (the close's bump) and the close's own row in the hosts' log.

**Effective freeze:** in the same way, a closed row whose `closedAt` is at or before now less `DRAFT_LIMITS.fixWindowDays` (the moment clean-up may freeze it, and the end of the fix window) reads as the freeze leaves it, though its holds and host links are still stored: status `frozen` in snapshots, the poll and the owner list; `me` null for every cookie; and any `X-Drafts-Host` header 401 `host`, on a GET and as the answer to a host POST, as for a frozen draft. A draft the freeze would delete (it never fired, or practice) still reads until clean-up runs; its public part was public all along.

**Poll floor:** `minPollMs` is 60,000 when the draft is closed or frozen (the effective status). While live it is `DRAFTS_POLL_MS` (default 5,000, also when the trimmed text is not all digits; held to 2,000 to 60,000) times 1 for up to 16 players, 2 for up to 40, and 4 above, counted by `drafts.player_count`. Pages poll only while visible and the draft is live, never faster than the floor, once on becoming visible, and fetch the snapshot only when `version` changed.

## 9. Safety

### Missing setup

| Missing | Answer | Logged |
| --- | --- | --- |
| `DRAFTS_DB` binding | 503 `not-set-up` on every drafts route, reads and the poll included; the owner list still answers 200 with its binding check false, and the owner delete answers 503 with a sentence | console.error only |
| drafts tables (bound before the migration) | 503 `not-set-up` when the error says "no such table"; else `unavailable`; the owner list names the missing tables, and the owner delete answers 503 with a sentence | console.error only |
| the marker row | 503 `not-set-up` on every route but the poll and the owner list, which names it, reads no draft or error, and runs a clean-up that writes nothing | console.error |
| `DRAFTS_HOST_KEY` of 24 or more characters (`DRAFT_LIMITS.hostKey.min`) | create in key mode, and rescue in every mode, 503 `not-set-up`; in open mode a create that sends a key is 403 `host-key` and counted, and one with no key works | console.error |
| a `DRAFTS_CREATE` other than `key`, `open` or `closed` (empty counts as unset, so `key`) | create 503 `not-set-up` | console.error |
| `TURNSTILE_SECRET_KEY` or `WWP_HASH_SALT`, in open mode | create 503 `not-set-up` | console.error |
| `TURNSTILE_SECRET_KEY`, in key mode on theludarium.com | create 503 `not-set-up` (a preview host skips the check instead) | console.error |
| site `DB` | create with Library Cubes, and `add-cube` by Library id, 503 `not-set-up`; every other drafts route works; the admin middleware refuses the owner routes ("The DB binding is missing.") | console.error |

The Logged column is for the answers that refuse: the drafts routes and the owner delete. The owner list logs none of these: its checks name each one in a sentence, so a non-developer can see which one it is, and the list logs only a database error that is not a missing table, such as a clean-up that fails. The site `DB` aside: without it the admin middleware refuses both owner routes with a sentence and logs nothing, so the list is never reached.

### Previews and the environment marker

- The host environment is `production` only for `theludarium.com` and `www.theludarium.com`. Every other host is `preview`: `*.pages.dev`, the production project's own `theludarium.pages.dev` address, and localhost.
- The marker row (`draft_meta`, name `environment`) must equal the host environment. Every write checks it inside its batch (the env guard line, or the same test inside the statement): player and host actions, create, the owner's delete, clean-up (the limiter tidy included), the limiter's reservations (section 3; a give-back only follows a reservation that passed the test), and the error log, which inserts and trims nothing on a mismatch. Every read checks it in its batch, except the version poll and the owner list's setup checks (`sqlite_master`, the marker itself, `d1_migrations`), which read no draft and must work when the marker is wrong; the list's drafts and errors still come only through `ownerRows`, which checks it in its batch.
- The migration has no marker row. The owner stamps `production` in the production database. A preview database, if the owner makes one, is stamped `preview`. Tests stamp `preview` and use a preview address.
- So binding the production database to Preview by mistake still cannot read private parts or write anything there: the marker says production and the address says preview.

### When the account runs out of requests

Workers requests (100,000 a day on the free plan) and D1 limits are per account, shared by every Function on the site. When requests run out, Pages fails open by default: Functions are skipped and requests fall through to the static site until 00:00 UTC (7 pm in Indianapolis in winter, 8 pm in summer). Every `/api/drafts/` call then gets the site's HTML 404.

- Every drafts answer carries `X-Drafts: 1`. A page that gets an answer without it keeps its state and its unsent writes, shows one plain line ("Drafts are resting; your changes are kept"), and polls every 60 seconds. It never reads such an answer as `gone`.

The cases a page meets, and what the host does:

| What happened | What the page gets | What happens |
| --- | --- | --- |
| The account ran out of requests for the day | the site's HTML 404, no `X-Drafts` | the page rests as above until 00:00 UTC; the owner can turn on Workers Paid at once |
| One request passed the Worker CPU limit (10 ms a request on the free plan; the heaviest calls are below) | Cloudflare's own error page (a 5xx), no `X-Drafts` | nothing was written: the batch never ran. The page rests, then sends the same write again with the same action id, so it lands once. If it keeps failing at one step, the owner turns on Workers Paid (section 13, step 9). Before fire, the host can also fire from a smaller seating, and a pod of 20 seats or fewer pairs exactly, in about 2 ms at 20 seats and less below; once a big pod plays, only Workers Paid helps its `start-round` or `repair` |
| D1 is down or slow | 503 `unavailable` with `X-Drafts` | the page keeps its writes and tries again |
| The account ran out of D1 rows for the day (on the free plan, 5 million read or 100,000 written) | 503 `unavailable` with `X-Drafts`, for reads too | D1 refuses every query until 00:00 UTC, so the page keeps its writes and tries again. The error log cannot record it; only the console line is left. The owner can turn on Workers Paid, which lifts the limits within minutes |
- The heaviest calls, timed on a Mac (the CPU of everything but the SQL, the snapshot each write answers with included): `start-round` in a pod over 20 seats, where the pairing search runs (ENGINE.md section 21), and a `repair` the engine pairs, which can cost as much. On one pod of 120, a whole `start-round` took about 4.4 to 5.7 ms from round 3 or 4 on, over five nights; on one pod of 40, about 2.5 to 4 ms from round 2 on (one night). Stage and fire of 120 players took about 2 to 2.5 ms each, and a `start-round` at one of 12 pods of 10 about 0.8 to 1.4 ms. A Worker may be slower, so section 12's manual checks time these in a real one.
- Owner steps (section 13) cover Workers Paid for big days, one free WAF rate rule, redirecting the pages.dev address, and notifications. Fail open is already the default, so there is nothing to toggle.

### Request trust

- The cookie is parsed by exact name, with only spaces and tabs stripped around it (section 3); a duplicated name counts as no cookie.
- `Content-Type` is compared by media type exactly (`application/json`, in any case), not by substring, so `text/plain;x=json` is refused.
- Bodies are read from the stream and cut off at 65,536 bytes even when chunked or `Content-Length` is missing. Bytes that are not UTF-8 are refused.
- `X-Content-Type-Options: nosniff` on every drafts answer.
- Ids from bodies are text matching `/^[1-9][0-9]{0,14}$/` and always loaded with the URL's draft id.
- Handles (`cleanHandle` in src/lib/drafts/validate.ts): NFKC; remove default-ignorable and control characters; turn curly apostrophes into `'`; collapse spaces; then only Latin letters (accents allowed), ASCII digits, space, `.`, `_`, `'` and `-`; starts with a letter or digit; 2 to 24 characters. `handleKey`: NFKD, marks removed, lower case, letters and digits (of any script, so it folds Cube names too) only, so "Ada L." and "ada-l" collide. Look-alike scripts are refused, not folded.
- Titles, labels and unlisted Cube names (`cleanText`): lone halves of character pairs removed first (a JSON body can carry one as an escape such as `\ud800`; it is not text, and stored through `json_extract` it would become bytes that are not UTF-8); NFKC; ignorable and control characters removed; one line; spaces collapsed; no `<` or `>`; an em or en dash with its spaces becomes ", ". Titles up to 80 (default "Cube draft"), labels up to 40, Cube names 1 to 60. `cleanText` may answer an empty string; the action then uses its default or refuses.
- Lengths count UTF-16 code units after cleaning, as an input's `maxlength` does.

### Same-origin scripts

HttpOnly keeps the device token from being read, not from being used: any script running on theludarium.com can send drafts requests with the cookie. The host token sits in localStorage and is readable by any same-origin script. The page stage must therefore: drop the fragment from the address bar with `history.replaceState` after reading it; offer a "forget this host link" control; serve drafts pages with a Content Security Policy that allows only the site's own scripts; and review the two vendored tool apps and every page script on the domain for injection, since they share the origin.

### Budgets

Per request, with a batch counted as one query (the free plan allows 50 a request):

| Request | D1 queries | Rows read | Rows written |
| --- | --- | --- | --- |
| Poll | 1 | 1 | 0 |
| Snapshot | 1 | about 30 (pickup) to 300 (24 players, end of a day) for the public part, plus about 5 for a player or 60 to 400 for a host | 0 |
| Player write (report) | 3 or 4 (load, batch, snapshot), 6 with a retry | about 30 plus the snapshot | about 8 with index entries |
| Join by typed code | 5 (reserve, load, batch, give back, snapshot) | about 20 plus the snapshot | about 25 with index entries (14 table rows and 11 index entries; a few more when the address has no limiter rows yet this hour) |
| Fire, 24 players | 3 or 4 | about 100 plus the snapshot | about 120 |

Hold history never adds to these, however many holds a browser releases: a host snapshot reads the live holds and at most 30 released ones, every count of a player's holds reads only live ones, a report's flag reads one hold per seated player at most besides the live ones, and the join flood reads at most 60 rows (section 4). A new hold writes four index entries (`draft_holds_device`, `_player`, `_released`, `_browser`) and a join's guard row one more (`draft_actions_joins`).

A 24-player, 8-hour day, with 2 host screens always visible, 24 phones visible about a third of the time (screens lock between looks), a 10-second floor and about 400 writes: about 33,000 requests (a third of the free daily 100,000), about 450,000 rows read (9 percent of 5 million) with the page stage's snapshot cache, and some more without it, since every snapshot then reads the public rows again (snapshots are fetched only when the version changes), and about 4,000 rows written (4 percent of 100,000). If every phone stayed visible all day, polls alone would be about 75,000. A weekly 10-player, 3-hour draft at the 5-second floor is about 10,000 requests. On such days requests are the limit that binds, and the site's other Functions share it, so a day over 40 players should run on Workers Paid.

A big screen (pages milestone 3) left on for those 8 hours adds one always-visible reader: about 2,900 polls at the 10-second floor, plus 480 door checks of two rows read each, so about 3,400 requests and 1,000 rows read a screen, and no row written, for a screen opened by its link (a key). A screen opened by a typed code checks every 5 minutes instead: 96 checks, each writing the limiter row twice, so about 190 rows written. Three screens are about a tenth of the free daily requests, so count them when judging a big day (section 13, step 9).

What one QR holder can still cost. The limits cap rates, not the free plan's daily budget, and under this abuse the 100,000 rows written a day run out before requests do. One browser that joins by the QR link and leaves again, as fast as the join flood allows, lands 360 joins and 360 leaves an hour: 720 version moves (a page polling every 5 seconds can fetch a new snapshot on every poll) and about 6,100 table rows written, about 14,000 with index entries (a join by door key writes 9 table rows and 11 index entries, a leave 8 and 11). Landed writes keep moving `closes_at` (section 2), so the draft stays live to its 72-hour cap. Left alone, that spends the day's 100,000 rows written in about 7 hours (about 16 by table rows alone), and every Function on the site shares them. A script with the QR link can instead join 120 times (the key-mode cap) with 120 device tokens, over two flood windows, and send each of those players' own 240 writes an hour: about 29,000 writes and 170,000 table rows an hour, so the day's rows are gone within the hour. Shutting or rotating the door stops new joins but not players already in; `remove-players` or closing the draft stops their writes. So hosts watch `door.recentJoins` and the log, close the draft when the night ends, and the owner can move to Workers Paid (question 7), whose D1 allowance is far larger.

What refused tries still cost. An address past its own typed-code limit is refused before anything is compared, but each try still writes 2 limiter rows (the reservation and its give-back, section 3), and nothing in the database bounds how many tries it sends: about 50,000 of them spend the day's 100,000 rows written. The zone rate rule (section 13, step 10) only slows one address to 300 requests per 10 seconds. An upsert that adds nothing to a row already at its limit would let such a try write nothing. It changes section 3's reserve-then-give-back contract, so it is left for a later stage; until then Workers Paid (question 7) is the answer here too.

Every engine loop is bounded (ENGINE.md section 21). Server loops are bounded too: the revoke walk visits at most 20 links; clean-up handles at most 10 drafts per run; code clashes retry at most 5 times; writes try at most twice.

### Error log

`logError(draftsDb, route, err, draftId, now, env, secrets)` in src/server/drafts/log.ts never throws. Here `env` is the host environment, `'production'` or `'preview'` (`HostEnvironment`, from `hostEnvironment` in http.ts), not `DraftsEnv`. It writes console.error, then one batch: insert `{ route, code: 'thrown', detail, draft_id }` only when the marker matches, and `DELETE FROM draft_errors WHERE id <= (SELECT max(id) FROM draft_errors) - 500 AND (SELECT value FROM draft_meta WHERE name = 'environment') = ?`, with `?` bound to `env`, so a mismatch writes nothing at all, the trim included. `detail` is the message with every secret of this request (cookie token, host token, door code, door key, host key) replaced by `[secret]` and any run of 40 or more base64url characters by `[token]`, then cut to 300 characters, so a cut never leaves part of a secret; the console line is masked the same way. The write pipeline (`runWrite`) logs what it catches itself, with the draft id once loaded, and answers 503 `unavailable` without rethrowing; each route's catch logs only errors thrown outside `runWrite` (a snapshot read, for example), so one error is logged once. Refusals (4xx) are expected and never logged, except the unexplained 409 `conflict`. A failing database or a missing binding leaves only the console line.

### Clean-up

`cleanUp(draftsDb, now, env)` in src/server/drafts/cleanup.ts, with `env` the host environment, as for `logError`, answers `{ closed, frozen, deleted }` (`CleanupCounts`; zeros on a marker mismatch) and throws a database error to its caller's catch. Each step is bounded and indexed, and none writes on a marker mismatch:

1. Close: `SELECT id FROM drafts WHERE status = 'live' AND closes_at <= ?now ORDER BY closes_at LIMIT 10`, then each draft's close batch as a `system` action (`system-close-<id>`).
2. Freeze: `SELECT id FROM drafts WHERE status = 'closed' AND closed_at <= ?weekAgo ORDER BY closed_at LIMIT 10`. A draft with no pods, or a practice draft, is deleted. Any other: holds and host links deleted, status `frozen`, version bumped (`system-freeze-<id>`).
3. Limiter: `DELETE FROM draft_limits WHERE window_start < ?twoHoursAgo AND (SELECT value FROM draft_meta WHERE name = 'environment') = ?env`, as `tidyLimits(db, now, env)` in limits.ts, which owns the `draft_limits` SQL.

It runs after the create batch has committed, in its own try and catch, so a slow or failing clean-up never fails a create; when the owner list loads; and for one draft when any POST finds that draft live past its `closes_at` (it is closed as `system-close-<id>` once the marker matches, before the actor is checked; that POST then answers 409 `closed`, unless it is a fix-window action, which loads again and goes ahead).

## 10. Cube Library links

- **Reading the Library:** only create and `add-cube` with a `libraryId` read the site database, read only: `SELECT id, name, owner FROM cubes WHERE status = 'approved' AND id IN (SELECT CAST(value AS INTEGER) FROM json_each(?1))`. An id not returned is 400 `cube`. A Library id sent twice in one create is 400 `cube-name`, decided before any read (it would bring two Cubes of one name, and `draft_cubes_once` would fail the batch with nothing to explain it); `add-cube` with a Library Cube already in the draft stays 409 `cube-twice`. `email`, `ip_hash` and `list_url` are never selected. Snapshots, polls and every other write never touch the site database.
- **Snapshots of Cubes:** `draft_cubes` keeps `cube_id`, `cube_name` and `cube_owner` as they were that night. Library renames and edits never change a draft. A Cube later rejected keeps its snapshot; later stats join by `cube_id` and count only Cubes still approved, never practice drafts.
- **Cubes not in the Library:** allowed, by name. `cube_id` is NULL, the name is cleaned (1 to 60 characters) and may not fold (`handleKey`) to another Cube's name in the draft (400 `cube-name`). They never count in Library stats. A pickup night can start at once even when a Cube is still waiting for review, and create needs the site database only when a Library id is sent. Stage 1 never links such a Cube to the Library later; a later stage adds an owner action that sets `cube_id` once the Cube is approved, so its nights start to count (owner question 10, answered yes on 2026-12-11).
- **Cube details for pages:** Stage 2 pages join `GET /api/cubes` (public, cached 60 seconds) by `libraryId` for images, list links and card counts. No `list_url` snapshot is stored.
- **Calendar link:** not in Stage 1. The page stage adds it whole: a `calendar_event_id` column and its index in its own migration, the field on create (key mode only), the check that the event is an approved, non-sample Cube Commonwealth event, the lookup route, and borrowing the event's title and Cubes.

## 11. Files

Each file has one track, and no two tracks edit one file. Server modules stay single-purpose and small, none past about 700 lines; `src/lib/drafts/` files import only siblings, with `.ts`, and no `node:` modules.

| File | Track | Owns | Key exports |
| --- | --- | --- | --- |
| `migrations-drafts/0001_drafts.sql` | A | The schema in section 4, exactly. | |
| `wrangler.toml` | A | A second `[[d1_databases]]` block: `binding = "DRAFTS_DB"`, `database_name = "ludarium-drafts"`, `database_id` (from owner step 1, filled in 2026-12-11), `migrations_dir = "migrations-drafts"`. | |
| `.dev.vars.example` | A | `DRAFTS_HOST_KEY=local-host-key-0000000000000000` (24 or more characters), `DRAFTS_CREATE=key`, `DRAFTS_POLL_MS=`, each with a one-line comment. | |
| `tests/drafts/d1.ts` | A | `draftsDb(options)`: its own D1 stand-in over `node:sqlite` on `migrations-drafts/`, foreign keys on, marker stamped `preview` (`{ marker: null }` leaves none, `{ marker: 'production' }` stamps that, `{ empty: true }` gives no tables, as before the migration). Its `batch()` runs in one transaction and returns `{ results, success, meta }` per statement, with rows for statements that return them (`prepare(sql).columns().length > 0`, then `.all()`; else `.run()` and `results: []`). It does not import or change tests/calendar/d1.ts, so the calendar suite is untouched. `metered(db)` counts queries (a batch is 1), statements, and rows returned in `db.meter`, with `maxValues`, each statement's SQL and `reset()`, and refuses a statement with more than 100 bound values when it would run, as D1 does. | `draftsDb`, `metered` |
| `src/lib/drafts/shared.ts` | B | Constants (`DOOR_ALPHABET`, `DOOR_LENGTH`, `DOOR_KEY_LENGTH`, `SLUG_LENGTH`, `TOKEN_PATTERN`, `DRAFT_LIMITS`, `PER_HOUR`, `POLL`, `DRAFTS_ENGINE_VERSION`, and the header, cookie and fragment names `HOST_HEADER`, `DRAFTS_HEADER`, `DEVICE_COOKIE`, `FRAGMENT_KEYS`), every type in sections 6 to 8 (`DoorBody` and `OwnerDeleteAnswer` included), `DRAFT_MESSAGES`, `DraftErrorCode` and `DRAFT_ERROR_STATUS`. No logic. | types, constants |
| `src/lib/drafts/codes.ts` | B | Pure, browser too: `newDoorCode(random)`, `newDoorKey(random)`, `newSlug(random)`, `newSeed(random)`, `newToken(random)` (a host or device token: 32 random bytes in base64url, 43 characters, drawn again until `isToken` passes), `newActionId(random)` (16 random bytes in base64url, 22 characters, drawn again until `isActionId` passes), `cleanDoorCode`, `isDoorKey`, `isSlug` (exactly 10 symbols of the door alphabet), `isActionId`, `isToken` (`TOKEN_PATTERN` from shared.ts and 20 distinct symbols), `isId`. | as named |
| `src/lib/drafts/validate.ts` | B | Pure, except that `bodyHash` is async through `crypto.subtle`: `cleanHandle`, `handleKey`, `cleanText`; the readers, each answering the typed body or `{ error: 'bad' }`: `readCreate(body, { cookie })` and `readPlayerAction(body, { cookie })`, where `cookie` is true when `readCookie` found a valid device cookie, then `readHostAction(body)` and `readRescue(body)`; `cleanBallot`; `canonicalJson`; `bodyHash(body)`, the section 5 body hash of the body as parsed (unknown fields included), or null, answered 400 `bad`, when the body has no canonical text or carries more than 8 different token values; `actionDetail(body, added)`, the section 5 detail fields of the body, each kept only with its right type, plus `added` (new ids, `pod`, `hostIds`, `fields`, `cubes`, which come only from there). | as named |
| `src/server/drafts/env.ts` | C | `DraftsEnv`, `DraftsD1` and `Tools` exactly as section 8 writes them, and `DraftsContext` (`{ request, env, params }`, like the calendar's `CalContext`). | types |
| `src/server/drafts/http.ts` | C | `answer`, `refuse` (status from `DRAFT_ERROR_STATUS`), `readBody`, `readCookie` (`DEVICE_COOKIE`, value checked with `TOKEN_PATTERN` from shared.ts), `deviceCookie`, `readHostToken` (`HOST_HEADER`), `hostEnvironment` (the `HostEnvironment`, `'production'` or `'preview'`, that the `env` of `logError` and `cleanUp` and the `environment` of `reserve` and `tidyLimits` mean), `markerProblem` (a marker read to `not-set-up`, `preview` or null), `markerRefusal` (`markerProblem` where a drafts route refuses, which also writes a missing marker to console.error, section 9, Missing setup; the owner routes and `cleanUp` call `markerProblem`), `subjectOf` (IPv4, IPv6 /64), `platformOf` (its `Platform`), `isConstraintError`, `isMissingTable`, `liveTools` (the `Tools` of a live request). | as named |
| `src/server/drafts/limits.ts` | C | Limiter keys and rows (`limitKey`, `limitOf`, `limitHour`, `EVERYONE`, and `hostSubject`, the main host's own `host` row or the draft's); `reserve(db, env, kind, subject, now, environment, mode?)` and `giveBack` for typed codes and host keys, with `env` the `DraftsEnv` (for the salt) and `environment` the host environment (they also take join and create, but those routes count inside their write batch, section 3); the in-batch upsert and its guard line (`limitUpsert`, `limitLine`); the read-back for classify and `door.paused` (`limitRead`, `limitReached`); `retryAfterMs` and `FLOOD_RETRY_MS`; clean-up step 3 (`tidyLimits(db, now, environment)`). Owns the `draft_limits` SQL. | as named |
| `src/server/drafts/log.ts` | C | `logError` (section 9; its `env` is the host environment). Owns the `draft_errors` SQL. | `logError` |
| `src/server/drafts/db.ts` | D | The write path's shared SQL: the load batch, the guard and its lines, the bump, stamps, read-back, and the close and freeze statements. Each action module writes the statements of its own actions with these helpers; `view.ts`, `limits.ts` and `log.ts` own their own reads and tables. SQL text is fixed in code: no table or column name comes from a request, and no query selects a token hash for an answer. | builders |
| `src/server/drafts/write.ts` | D | The pipeline of section 5: load, answer early, decide (a callback per action), batch, classify, retry. It returns the result or the refusal and never throws (it logs what it catches, section 9); the caller adds the snapshot. Action modules write against its types: `WriteContext`, `Actor`, `WriteAction` (a read set of at most 8 `Compared` items, each with ids the body names: stamps, a loaded `flight-status`, a pod's `timer`), `Decide` (it may run more than once, after a moved stamp or a code clash), and `Plan` (`statements`, `checks`, each with its refusal or `held` for a value found by the load (section 5, The guard; `heldLine` in db.ts), `uniques`, `stamps`, `detail`, `flag`, `newIds` for ids the batch made, `slide: false` for a close). | `runWrite(ctx, action, decide)` and those types |
| `src/server/drafts/cleanup.ts` | D | Close steps (`closePlan`: the plan a host's `close` decision returns, its slide off), freeze, `cleanUp`. | `closePlan`, `closeDraft`, `cleanUp`, `CleanupCounts` |
| `src/server/drafts/view.ts` | E | The snapshot and poll reads (its own SQL), snapshot composition (public, `me`, `host`), effective close and freeze, `minPollMs`, the version answer, the owner list rows. Standings and `host.flights[].input` come through `engine-io.ts` (`podStandings`, `eventStandings`, `stageInput` with its own rows); stored engine values pass through as parsed JSON (section 6). `readSnapshot(db, env, environment, slug, viewer, now, caching?)` answers a `Snapshot` or `SnapshotRefusal`; the optional `caching` is a `SnapshotCaching`, `{ cache, origin }`, which only the snapshot GET passes (section 5, Reads); `Viewer` is `{ deviceToken, hostToken }`: `readCookie`'s answer (or a write's body token that sets the cookie) and the `X-Drafts-Host` value as sent (or a new link's token after create or rescue), so a malformed header is still refused `host`. `versionAnswer(db, env, slug, now)`; `ownerRows(db, environment, now)` gives the owner list's `drafts` and `errors`, leaving checks and clean-up to admin.ts. | `readSnapshot`, `versionAnswer`, `ownerRows`, `effectiveStatus`, `minPollMs`, `Viewer`, `SnapshotCaching` |
| `src/server/drafts/cache.ts` | page stage, lane S | The snapshot cache (section 5, Reads): the public part of a snapshot in the Cache API, under slug, version and effective status, kept one hour. It changes no answer, and any cache trouble reads as a miss. | `SnapshotCache`, `CACHE_HEADER`, `cacheKey`, `readPublic`, `storePublic`, `defaultCache` |
| `src/server/drafts/engine-io.ts` | F | `stageInput` (rows by column name, section 6; the flight actions and `view.ts` both call it), proposal parse and checks, fire rows and the fired `lineupBy`, `votesFrom(night)` (through `cubeVotes`), `summaryFrom`, `nightAfterFire` and `nightPlayer` (the flight's night after fire, padded to 2 players when fewer), `seatAfterFire` and `refitReason` (section 6, Seats after fire: a seat's reason after `set-pod-cube` changes the Cubes), `seatsAfterCubeChange` and `seatsAfterCubeSwap` (every seat of the flight after a pod's Cube changes, or after two pods trade Cubes), pod status, pod action building, flags from holds, and the standings snapshots show (`podStandings`, `eventStandings`). | as named |
| `src/server/drafts/create.ts` | G | Create: mode, key, Library reads, retry check, Turnstile (skipped only on a preview host), codes with clash retries, the host's player, hold and flight 1 entry, then clean-up. `runWrite` loads by an existing slug, and db.ts's `guard` and `lines` bind an existing draft id as `?1` and its bump adds 1 to a stored version, so create builds its own batch (section 5, The guard): `limitUpsert` first, the rows it makes, each naming the new draft by its slug, and its own guard last (the marker and `limitLine`; `base_version` 0, `version_after` 1), with no bump, since the draft is born at version 1. It reads with `readMarker` from db.ts and `limitRead` from limits.ts, and counts host keys with `reserve` and `giveBack`. | `createDraft` |
| `src/server/drafts/players.ts` | G | Player actions and door lookups. | `playerAction`, `doorLookup` |
| `src/server/drafts/host.ts` | G | Host action switch, roles, rescue, draft and player actions. | `hostAction` |
| `src/server/drafts/staging.ts` | G | Flight actions through the engine. | per action |
| `src/server/drafts/pods.ts` | G | Pod actions, timer, moves, reseat. | per action |
| `src/server/drafts/admin.ts` | H | Owner list and checks, delete. | `ownerList`, `ownerDelete` |
| `functions/api/drafts/index.ts` | G | GET the creation mode (`createRule` in `create.ts`), POST create (with `create.ts`). | `onRequestGet`, `onRequestPost` |
| `functions/api/drafts/door.ts` | G | POST door lookup (with `players.ts`). | `onRequestPost` |
| `functions/api/drafts/[slug].ts` | G | GET snapshot (with `view.ts`), POST player action (with `players.ts`). | `onRequestGet`, `onRequestPost` |
| `functions/api/drafts/[slug]/version.ts` | G | GET poll (with `view.ts`). | `onRequestGet` |
| `functions/api/drafts/[slug]/host.ts` | G | POST host action and rescue (with `host.ts`). | `onRequestPost` |
| `functions/api/where-we-play/admin/drafts/index.ts` | H | GET owner list. | `onRequestGet` |
| `functions/api/where-we-play/admin/drafts/[id].ts` | H | DELETE a draft. | `onRequestDelete` |
| `tests/drafts/helpers.ts` | I | `world(t, options)`: a fresh drafts database (`w.db`, `draftsDb` metered) and site database (`w.site`: `testDb` from tests/calendar/d1.ts, used as it is, holding only `LIBRARY`, 8 invented Cubes at ids 1 to 8: six approved, one pending, one rejected), `t.mock.timers` on Date at `NOW` (2026-12-12T18:20Z), seeded bytes behind `crypto.getRandomValues` (set `w.random` to script them; never mock it again), console.error quiet in `w.log` (assert on `logLines(w.log)`, which leaves out Node's own one-time ExperimentalWarning lines, never on the mock's raw call count, so a test passes alone as in the full run), and `w.env` `{ DRAFTS_DB, DB, DRAFTS_HOST_KEY: HOST_KEY }` (key mode, no Turnstile secret) with `options.env` laid over it. Fetch is not mocked. Also `w.tools()`, `w.actionId()`, `token(label)`, `seededBytes`, `SITE` (`http://localhost:8788`), `IP`. `jsonRequest` (`CF-Connecting-IP`, `Sec-Fetch-Site: same-origin`, and on writes `Origin` and the JSON `Content-Type`; a null header value leaves one out), `cookieHeader`, `hostHeader`, `read`, `refused` (status and `error` only), `withRival(db, pattern, rival, times?)` (the rival runs after the first query that ran a statement matching `pattern`, so it lands between a load and the write batch). | as named |
| `docs/drafts/SPEC.md` | docs | The one-page overview in the house SPEC style: what the tool is, what Stage 1 covers, links to ENGINE.md and this file with which file wins, and the owner's answers in one list. | |
| `docs/drafts/SETUP.md` | docs | Section 13 of this file, as numbered owner steps. | |
| `DECISIONS.md` | docs | One Stage 1 entry for the engine and the data together, in the house format: the second database, previews, no accounts, handles, no new dependencies, what is not built on purpose, and the new-page pause. | |

Track letters: A schema and harness, B contract, C request trust, D write core, E views, F engine bridge, G actions with their routes, H owner routes, I shared test support and the cross-cutting tests. Tracks C, D and E need only A and B to start; F needs the engine; G needs C to F; H comes last. Each test file in section 12 belongs to one track.

## 12. Test plan

All on real SQL through the stand-in, a fresh `world(t)` per test, Date fixed by `t.mock.timers`, invented handles (Sam, Ada, Cam), documentation addresses (203.0.113.7, 198.51.100.9, 2001:db8::/32), seeded randomness, no wall-time asserts. Files sit beside the engine's in `tests/drafts/`; the server files together stay under about 3 seconds, and the whole drafts suite under about 10. Track A leaves `tests/calendar/` unchanged, and the calendar suite passes exactly as before.

| File | Covers |
| --- | --- |
| `schema.test.ts` | The migration loads with foreign keys on. Cross-draft holds, entries, pods and seats fail. A seated player cannot be deleted; a whole draft can. Two NULL Library ids in one draft are allowed. The partial indexes refuse a second live hold per browser and a second live door code. 13 tables and 28 indexes, with the hold and join indexes named and their columns checked. `EXPLAIN QUERY PLAN` of every repeated statement searches an index; the join flood line, as db.ts writes it with `'join'` as a literal, searches `draft_actions_joins` in every plan; a bound kind would reach it only when bound to `join`, so a plan made with placeholder values misses it. The migration has no BEGIN, COMMIT, ROLLBACK, SAVEPOINT, PRAGMA, ATTACH, CHECK, `CURRENT_TIMESTAMP` or `datetime('now')`, and ends every statement with a semicolon. |
| `codes.test.ts` | Codes and slugs use only the alphabet; rejection sampling (bytes of 252 and up drawn again); cleaning of typed codes; keys and tokens; `isToken` refuses a token with fewer than 20 distinct symbols; action ids refuse `system-`. |
| `validate.test.ts` | Handles: NFKC, invisible characters, controls, look-alike scripts refused, curly apostrophes, collisions by `handleKey`. Text cleaning: dashes to commas, angle brackets, one line, lone halves of character pairs removed (a whole pair stays). Body readers for every action shape. `canonicalJson` keeps `__proto__` and sorts keys; the body hash changes with `token` and not with `turnstileToken`. `actionDetail` keeps only allowed fields. |
| `request.test.ts` | Track C. `answer` and `refuse` set JSON, no-store, `X-Drafts: 1` and nosniff. `readBody`: the media type is exactly `application/json`; a body over 64 KB is refused, chunked included. `readCookie` by exact name, with only spaces and tabs stripped (a name led or ended by U+00A0 or a wider space is not the cookie, and the real one beside it still is); a name twice counts as none; the value must match `TOKEN_PATTERN`. `deviceCookie` has every attribute. `hostEnvironment`: theludarium.com and www are production; pages.dev and localhost are previews. `subjectOf`: IPv4 whole, IPv6 by /64. On real SQL: `reserve` then `giveBack` for door, key, join and create; parallel reservations never pass a limit; a burst from one address past its own limit never reaches the global row; a reservation or the limiter tidy on a marker that does not match writes nothing (`reserve` answers `not-set-up` or `preview`); the in-batch upsert rolls back with its batch; `retryAfterMs`. `logError` masks secrets, writes nothing on a marker mismatch (the trim included), and trims the table to 500. |
| `write.test.ts` | Track D, on real SQL with stub decide callbacks. Each false guard line (stamp, entry stamp, marker, live, limit) fails the insert and rolls back the whole batch, the limiter count included. A repeated action id with the same body is `repeated`; another body is `id-reused`. The bump adds exactly 1 and slides `closes_at` with the hour of slack, never past 72 hours. Classify follows section 5 steps 1 to 8 in order. A held line read back false is step 5, by mode: `fresh` decides again from the read-back (then `busy` or `stale`), `seen` is 409 `stale` even when a later extra line also failed. A write at its hourly limit whose compared stamp also moved is 429 `slow`, decided once: no `stale`, no second batch, no `busy`. A fix-window action decided on a live draft is 409 `stale` when a close (the host's, or clean-up's) lands between its load and its batch, and writes nothing, so the data the close cleared stays cleared; decided on the closed draft, it lands. `seen` refuses a newer stamp before the batch; `whole` compares the draft version; `fresh` loads and decides again once, then `busy` or `stale`. A decision that changes nothing writes nothing. Close clears exactly the section 4 list (summary notes emptied, totals kept); freeze and `cleanUp` (at most 10 drafts, the `system-` keys written once). |
| `view.test.ts` | Track E, on rows made with SQL. The public part has no `me` or `host` field and no private column. `me` for a clean hold and for a contested one. `host` carries ballots, votes, the summary, entries and holds: every live hold and the 30 released most recently (ties by id), listed by id, so a draft with 40 released holds and 2 live ones shows the 2 live and the newest 30 released; with 20 holds released at one time across the 30th place, the read in two parts lists exactly what one read of every hold listed, in the same order. `door.recentJoins` counts join rows of the last 10 minutes (a player who left still counts; an add, a re-attach and another draft's join do not), at most 60. A closed draft past its fix window reads as frozen before clean-up runs: no `me`, a host link 401 `host`, the poll `frozen` (section 8, Effective freeze). `lineupBy` on `me` seats and host flights: the stored value after fire, null before fire, on a contested hold (`me`) and once closed; never in the public part. An effectively closed draft reads, field for field, as `closeDraft` at the same now leaves it, but for `closedAt`, `version` and the close's own log row (section 8, Effective close): for an open, a staged and a running flight, with overrides set and a running timer, the ballots, entries' `hasBallot` and `enteredBy`, private seat fields, priorities, overrides, the door, flights that never fired, timers and `standingsFinal` all match. `minPollMs` follows section 8 (`DRAFTS_POLL_MS` bounds, players times 1, 2 or 4, 60 seconds when closed). The version answer. Standings and `standingsFinal`. A snapshot is 1 query (`metered`). The owner list rows. |
| `engine-io.test.ts` | `stageInput` from rows by column name, extra columns ignored (null ballot against empty lists, offer order, overrides); proposal round trip (the staging's `lineupBy` and `inputKey` kept); fire rows and `lineupBy` (the staging's when firing from open or an unedited staging, `host` after a `set-cube` edit, a one-table tie giving `tie`); votes from `cubeVotes` (set-aside marks not counted, one `byRank` entry per Cube); the summary from a fresh staging and from an edited one, and the staged `forced-avoid` note left out once another player's ballot change turns its rows into `avoided-after-change` (kept when nothing changed); seats after fire (`host-seated` and `host-moved` reasons, rank, avoided, carry with the Cubes at the flight's pods, and after `set-pod-cube` the carry of every other seat worked out again, misses naming the old or the new Cube cleared, a seat at a Cube its player marked given `avoids-all-running` when every running Cube is marked and `avoided-after-change` otherwise, other reasons kept; after a swap both pods `host-moved` and every other seat's rank, mark and reason kept; fire takes leavers out with `seatingInFlight`; a flight left with one entry or none still reads, padded with placeholders that are no draft ids, and gives each player the fields a full flight gives); pod status derivation; flags from holds. |
| `server-create.test.ts` | Key mode: right key; wrong key 403 and counted; 21st wrong key in the hour 429; key under 24 characters (`DRAFT_LIMITS.hostKey.min`) 503 `not-set-up`, and exactly 24 creates; an empty `DRAFTS_CREATE` is key mode, and a value that names no mode is 503 `not-set-up`. Key mode on theludarium.com without `TURNSTILE_SECRET_KEY`: 503 `not-set-up`; on a preview host the check is skipped. Open mode: Turnstile required (fetch mocked), fails closed without the secret or the salt, 40-player cap. Open mode and the key: none or an empty one makes an open draft and never touches the key count; the right key makes a key draft of 120 players with the key limit of 10 an hour on the shared row, and still passes Turnstile; a wrong key is 403 and counted, never a fallback, the 21st is 429, and a create with no key still lands from that address; with no host key set, or a short one, any key sent is wrong and counted; a create sent again must be the same kind of draft (400 `bad` across kinds, 403 for a wrong key); the marker is checked before a key is counted; no key in the log. `GET /api/drafts`: exactly `{ mode, players }` for every `DRAFTS_CREATE` value and every setup, the same answer whatever else is set, no query, no write, no log, no secret, no CORS header, and it agrees with what the POST then does. Closed mode. Library ids checked against the site database (pending and unknown refused); unlisted names, stored as UTF-8 with lone halves of character pairs removed; 13 Cubes refused. A create with no Library id works without `DB`. The retry check: same token, action id and body, for a draft under 15 minutes old (decision 27), returns the same draft once; after revoke, at 15 minutes or later, or with another body, the same token is 400 `bad`. A Library id sent twice in one create is 400 `cube-name` (section 10). Host plays: cookie set with every attribute; a flight 1 entry with no ballot exists; with neither a cookie nor a `deviceToken`, 400 `bad`; a repeated create whose answer was lost sets the cookie again. Slug and door clashes retried with injected random. A clean-up that throws does not fail the create. |
| `server-identity.test.ts` | Door route: cleaning, malformed 400 and not counted; 200 parallel wrong codes from one address let exactly 30 reach the lookup; an IPv6 /64 counts as one subject; the global cap, which only failures from at least 5 addresses can reach, pauses typed codes for everyone while a door key still joins; a right code gives its reservation back. Join, name taken with `playerId`, cap. The join flood: 60 joins by door key from one address, each joiner leaving at once, then the 61st is 429 `slow` with `FLOOD_RETRY_MS`; a join loaded while 59 were in the window, raced by the 60th landing before its batch (`withRival`), is 429 `slow` in the guard and writes no join row; the 60th sent again answers 200 `repeated`; a host's `add-player` lands; hosts see `recentJoins` 60; one place comes free when the first join is 10 minutes old, and joins land again once the burst has left the window. Hold history: on 20,000 released holds, 10,000 of them on one player, no statement on `draft_holds` that the snapshots, a re-attach, a report, a release, a switch, `confirm-hold`, `remove-hold`, a join and a leave make walks a history or sorts one (`EXPLAIN QUERY PLAN`), while the reads they replaced do. Reattach: switch, 4-hold cap, locked player, contested when another live hold exists, decided inside the insert under `withRival`. Every re-attach counts under `join` by address, by door key as by typed code (one count for both); the 151st in an hour is 429 `slow` with `retryAfterMs` and writes nothing, while a join by door key from the same address is not counted. A contested hold's `reattach` with `switch` lands in one write: its hold is released by self, and the new hold is contested when that player has another live hold, clean when not. A contested hold cannot ballot, rename, leave or drop; its report is flagged; `confirm-hold` clears it; releasing the clean hold clears only the oldest contested hold; removing a contested hold locks the player. Release keeps the row. Door shut and rotate. Cookie: renewed on writes; a duplicated cookie name counts as none; a well-formed body token is ignored when a cookie exists, and a malformed one is 400 `bad` even then; `join` or `reattach` with neither is 400 `bad`; a repeated `join` or `reattach` (same action id, first answer lost) sets the cookie from the body token when its hash matches the hold, and sets none when it does not. A fire landing between a join's load and its batch: decided again, the player joins with no entry; the status moving before both tries: 503 `busy`. Player actions through the route: rename, leave, a ballot (stored as sent, at most 2 marks, `not-entered` for a player not in the flight), report, drop; the snapshot and the version poll. |
| `server-hosts.test.ts` | Host links: unknown or revoked 401; co-host rights; revoke by a co-host 403; revoke cascades to descendants; co-host links that spent their hour leave the main host's own, so its revoke lands; a write in flight when its link is revoked does not land; a co-host's write that landed, sent again after its link was revoked, is 401 `host`, and a host POST to a frozen draft is 401 `host` (section 5, after the pipeline), with nothing written. Rescue: right key and code; wrong key counted; wrong code counted. Host role only for revoke, close and delete. Draft and player actions by a host: settings only extend, door, cohost limits, `add-cube` and `remove-cube` (after fire a Cube at a pod is 409 `in-use` and one at no pod 409 `fired`, and it stays), add-player, rename-player, remove-players, set-ballot (entry stamp), remove-hold (it turns the same oldest contested hold clean as a release does, the first to land even when a later one started first), confirm-hold, lock-player, close, delete (a landed delete, and the same sent again, is 404 `gone`). A fire landing between the load and the batch of an `add-player` (decided again: no entry) or an `add-cube` (decided again: 409 `fired`); of a `remove-cube`: 409 `stale`. |
| `server-versions.test.ts` | For every action kind, a rival write to each scope in its read set, between load and batch, makes the action refuse or retry as its mode says, and changes nothing else. Stale host action 409 with a fresh snapshot. A change in another scope does not make an action stale; joins do not make `edit-seating` or `stage` stale, and a join landing between a stage's load and its batch leaves the new proposal marked stale. 20 joins sent at once all land with no retry. Two hosts changing overrides: the one whose `seen` is older than the other's change gets 409 `stale`, and joins and ballots never refuse `set-flight`. `set-ballot` after the player's own newer ballot: 409 `stale`; another player's ballot does not refuse it. A late `undo-round` from a second device after another host undid the round and started it again: 409 `stale`, and the new round and its results stay. `edit-seating` by a host who has seen every input change clears `proposal_stale`; by one who has not, it stays set. Repeated action id: same answer with `repeated`, one action row. Same id, other body: 409 `id-reused`. Two hosts posting round 2 from one version: one round. Two players reporting one match at once: first stands, then a dispute. Two failed attempts give 503 `busy` with `retryAfterMs`. A held value (section 5, The guard) is part of the read set: a stage or fire landing between the load and the batch of a `join`, `add-cube` or `add-player` makes it decide again once, and a rival write to a held stamp makes `remove-cube`, `remove-hold` or `confirm-hold` 409 `stale`. Timer: two pauses at once give one pause and one 409 `timer`; results during a timer change land. Lifetime: writes slide `closes_at`, never past 72 hours; a POST after `closes_at` closes the draft and answers `closed`; `set-result` 2 days after close passes; `start-round` after close refused; everything refused after 7 days. A `set-pod-cube` decided on a live draft whose batch meets a close (the host's, or clean-up's) is 409 `stale`, and no seat private field, priority or `lineup_by` comes back; sent again on the closed draft, it changes only the Cube. A `set-pod-cube` decided live whose batch meets a rival `set-pod-cube`, `add-late` or `move-to-pod` on another pod of its flight (`withRival` between its load and its batch) is 409 `stale` (the flight pods line) and writes nothing. A `set-flight` whose overrides name a Cube, whose batch meets a rival `remove-cube` of that Cube, is 409 `stale` (the Cubes exist line, never the 409 `conflict` of a failed foreign key) and writes nothing; sent again, it answers 404 `gone`. So is a `set-pod-cube` whose Cube goes between its load and its batch; since after fire a `remove-cube` is 409 `fired` and the line there only defends, the test deletes that Cube straight in, with the draft and flight stamps a `remove-cube` writes. |
| `server-scope.test.ts` | Replays every player and host action that names an id with ids taken from a second draft, as section 6 (Ids) says: an id the action loads answers 404 `gone` (`edit-seating`'s `add-player` included, and the stored seating never names that player); an id only checked against what was loaded for this draft answers as an id outside the seating or pod (409 `unknown-player` or `unknown-cube` with `from: 'edit'` for an edit; 409 `unknown-player` or `bad-pairs` with `from: 'pod'` for a pod action's player and `repair`'s lists; 400 `order` for `reseat`); a ballot's Cube ids of another draft are dropped. Every time, both drafts' rows are unchanged. |
| `server-staging.test.ts` | Flight actions through the host route: stage, unstage (`staged_at` set by each stage and cleared by unstage; a fire from open sets it to `fired_at`), `set-flight` (refusals that depend on the overrides alone), `edit-seating` (the stale flag rule; an open flight is 409 `not-staged` and a stored proposal that does not read is 409 `restage`; an `add-player` edit whose player a rival `leave` takes out between its load and its batch is 409 `stale` by the players exist line, writing and logging nothing, and 404 `gone` sent again), fire from open and from staged (rows, priorities, votes through `cubeVotes`, the summary and `lineup_by` stored), fire refused with `blocked` and its blocks, `stale-proposal` without `force`, `restage` after an engine version change. A 24-player night's staging: ballots, a featured player, locks, priority carried, a stale proposal fired with `force`. |
| `server-pods.test.ts` | Pod actions: `start-round` with the timer; reports through the player route; `set-result`; timer start, pause, extend and reset with the clock moved, and every op refused 409 `finished` on a finished pod until it is reopened; drop and reinstate; `add-late` (an entry made, `host-seated` with rank, avoided and carry, the priority set) for a walk-up who takes losses, and for a walk-up after `remove-from-pod` and `remove-players` left the flight a single entry, then `set-pod-cube` on that flight (both land, neither is 503); an `add-late` whose player a rival `remove-players` takes out between its load and its batch is 409 `stale` (players exist), never a logged 409 `conflict`, and 404 `gone` sent again; `move-to-pod` before round 1 (`host-moved`) and refused after (409 `started` once any pod of the flight has paired a round; a move between two seated pods lands while a third pod was finished before its round 1); `set-pod-cube` live (the flight's other seats get their carry again, reasons that no longer fit the new Cubes change as section 6 says, their players' priorities follow, `lineup_by` becomes `host`, and every pod of the flight is stamped) and in the fix window; two `set-pod-cube` actions on different pods of one running flight sent from one `seen`: the first lands and the second is 409 `stale`; `set-pod-cube` with `swapWith` (live with no spare Cube: both Cubes, both pods' seats `host-moved`, the third pod's seats kept, every pod stamped, the detail; in the fix window only the two Cubes and the two stamps; a pod of another flight 404 `gone`, a Cube the other pod does not hold 409 `stale`, the pod itself 400 `bad`; two hosts swapping from one view, and a rival swap between the load and the batch: the second is 409 `stale` and nothing is logged; the same action id again is `repeated`); a `set-pod-cube` and an `add-late` on another pod of the flight from one `seen`, in either order: the later one is 409 `stale`; `undo-round`; repair; host pairs that give a late player a new bye refused with `late-bye`; `finish-pod` (timer idle at 0, the flight finished with the last pod); `reopen-pod`; reseat (a finished pod refused 409 `finished` from `pod`). |
| `server-owner.test.ts` | The owner list names each missing piece (binding, tables, migration, marker, what the creation mode needs, rescue, the salt, recent errors) and runs clean-up. A `DRAFTS_HOST_KEY` one character under `DRAFT_LIMITS.hostKey.min` fails the creation and rescue checks, and one of exactly that length passes both; an empty `DRAFTS_CREATE` reads as key. Delete: unknown id "No such draft.", a cross-site request 403, a marker mismatch 503 with nothing deleted. |
| `server-flow.test.ts` | Pickup night end to end (create with the host playing and sending no ballot, 8 joins, fire from open with the host seated, 3 rounds with the timer, reports, finish with the timer left idle at 0, close) with `deepEqual` on standings and `standingsFinal`. A 24-player night end to end: staging, edits, fire, three rounds with a drop and a late arrival, finish, close, with `deepEqual` on event standings. |
| `server-privacy.test.ts` | Collects every answer of the 24-player night as a stranger, a player, a contested hold and a host. No token, token hash, host key, seed, `created_how`, or another player's ballot, rank, reason, priority or holds in any answer that is not `host`; the door code and key only in `host`. Host answers do carry ballots. The public part never holds `me` or `host` fields. The staging summary appears only in `host`; after close its notes are empty and its totals stay. `lineupBy` appears only on `me` seats and in `host`. After close, ballots and private seat fields are gone from the database and from every answer; an effectively closed draft hides them before clean-up runs. Close leaves no hash of a ballot (`body_hash` `cleared-` and the kind), and a ballot sent again after close still answers `repeated`. |
| `server-screen.test.ts` | What the big screen leans on (section 7). A day of door checks by key (480) answers `{ slug, title }` alone, counts nothing and writes nothing, two reads each. A day of checks by a matching typed code leaves no count beside 29 wrong codes from the same address; past the address limit the right code hears 429 `slow`, never 404, and a key still answers. After a rotate the old key is 404 `door` and uncounted, and the old code is 404 `door` and counted once; a shut door is 409 `door-shut` with the public snapshot and neither the key nor the code in it; a closed draft is 404 `door` while its snapshot still reads. A snapshot with no cookie and no host link holds no door code, door key or host token; with the host header it carries `host.door`. No answer sets a cookie. The door route exports POST alone, the owner list GET alone, the owner delete DELETE alone. |
| `server-safety.test.ts` | No `DRAFTS_DB`: 503 `not-set-up` on every route and method, except the owner list, which answers 200 with its binding check false (the owner delete answers 503 with a sentence, the admin convention). No marker, a `production` marker on a preview address, or a preview marker on theludarium.com: every route but the poll and the owner list refuses; the owner list reads no draft or error and names the marker in its checks; and zero rows are written (owner delete, clean-up, typed codes and host keys at the limiter, and the error log included). No `DB`: Library creates 503, pickups with unlisted Cubes and every other drafts route work (the admin middleware refuses the owner routes). Every drafts answer, refusals included, has `X-Drafts: 1` and nosniff, the owner routes' own answers too; the admin middleware's own refusals in front of them (cross-site, Access, the site `DB`) are the site's and carry neither. Request trust: `text/plain;x=json` refused; a chunked body over 64 KB refused. Errors: a thrown D1 error gives 503 and one `draft_errors` row with secrets masked; the table trims to 500. Budgets with `metered`: the poll is 1 query and 1 row; a snapshot is 1 query; every write stays under 10 queries, except two bounded cases that stay far under 50: a door code or key clash tried again 5 times (a rotate: the load, 6 batches and 6 read-backs, 14 with the error log) and a create whose clean-up has drafts to close, freeze or delete (one query per draft, at most 10 of each, section 9); no statement binds over 100 values. Clean-up: at most 10 drafts per run; freeze deletes never-fired and practice drafts and keeps the rest frozen. |
| `house-rules.test.ts` | No em or en dash in any file under `src/lib/drafts/` (types.ts and the engine included), `src/server/drafts/`, `functions/api/drafts/`, `functions/api/where-we-play/admin/drafts/`, `tests/drafts/`, `migrations-drafts/` and `docs/drafts/`. No lowercase `cube` or `cubes` as a word in prose: Markdown outside code, and comments in .ts and .sql files, each outside backticks; and in every message string (`DRAFT_MESSAGES` and the engine's message objects). Code names such as `cubeId` and codes such as `cube-twice` are not prose. Every `DRAFT_MESSAGES` code is used by some server file. |

Manual checks before launch, outside CI, against a local wrangler D1 (`npx wrangler d1 execute ludarium-drafts --local`) and then the real one: a guard batch rolls back on its NOT NULL failure exactly as node:sqlite does; `RETURNING` rows come back in batch results; `INSERT ... SELECT ... FROM json_each` and `ON CONFLICT ... RETURNING` work; stage and fire of 120 made-up players, and a `start-round` in rounds 3 to 6 of one pod of 40 and of one pod of 120 (the pairing search plus the host's snapshot, the heaviest request, section 9), stay under 10 ms of CPU on the free plan (Workers logs show CPU time). If either pod's `start-round` takes 8 ms of CPU or more, near that limit, a day that would have a pod of more than 20 seats either runs on Workers Paid, as the owner approved (section 13, step 9; question 7), or is seated so that no pod has more than 20.

## 13. Owner steps (written out in SETUP.md)

Names only: every value is set in the Cloudflare dashboard or through wrangler, never in the repo.

1. **Create the database (owner, wrangler, production account; remote).** `npx wrangler d1 create ludarium-drafts`. Paste the printed id into the DRAFTS_DB block of `wrangler.toml`; wrangler commands read it, while the deployed site uses the dashboard binding of step 4. The id is not a secret. Without the database nothing below works.
2. **Create the tables (owner, or Claude with his OK; remote).** `npx wrangler d1 migrations list ludarium-drafts --remote` must list only `0001_drafts.sql`; then `npx wrangler d1 migrations apply ludarium-drafts --remote`. Never `npm run db:migrate` (that is the site database) and never `execute --file`. Without the tables every drafts route answers `not-set-up`.
3. **Mark the database as production (owner, remote).** `npx wrangler d1 execute ludarium-drafts --remote --command "INSERT INTO draft_meta (name, value) VALUES ('environment', 'production')"`. Without it every drafts route but the poll answers `not-set-up`.
4. **Bind it for Production only (owner, dashboard).** Workers and Pages > theludarium > Settings > Bindings > Production > Add > D1 database: variable `DRAFTS_DB`, database `ludarium-drafts`. Not under Preview.
5. **Variables and secrets (owner, dashboard, Production).** `DRAFTS_HOST_KEY` (secret, 32 random characters, for example from `openssl rand -base64 24`; without it key mode cannot create and rescue is off). `DRAFTS_CREATE` (plain, optional: `key`, `open` or `closed`; unset is `key`). `DRAFTS_POLL_MS` (plain, optional; unset is 5000). Check that `WWP_HASH_SALT` is set (needed for open mode, wise always). Reused as they are: `DB`, `TURNSTILE_SECRET_KEY` (every create on theludarium.com needs it), `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`.
6. **Redeploy (owner).** Push to main, or Retry deployment, so the binding and variables take effect.
7. **Check (owner).** Open `https://theludarium.com/api/where-we-play/admin/drafts` behind Access (the Where We Play Access app already covers the path): every check should say `"ok": true`. Then run the manual checks before launch at the end of section 12.
8. **Hand out the host key (owner).** Privately, for example in a Discord DM, to trusted hosts. To rotate it, change the secret and redeploy.
9. **Before a big day (owner).** Turn on Workers Paid ($5 a month) for any month that has a day over 40 players: the owner approved that spend on 2026-12-11 (question 7). If the manual check on Cloudflare in section 12 found that `start-round` in a pod of more than 20 players takes 8 ms of CPU or more, a day with such a pod turns it on too. Go back to the free plan when the month is over, unless the next month needs it as well. Also look at the account's daily requests (Workers and Pages > Overview) for a normal day: when normal traffic already uses half the free 100,000, a smaller day can run out as well, and the owner decides then whether that month needs Workers Paid too. Turn on the free notifications for deployment failures and Workers usage.
10. **One rate rule, before the first big event (owner, dashboard).** On 2026-12-11 the owner agreed to give drafts the zone's one free rule before the first big event, if nothing else on the site uses it by then (question 11). Security > Security rules > Create rule > Rate limiting rules: when the URI Path starts with `/api/drafts` (no trailing slash, so create at `POST /api/drafts` counts too; no other site path holds `/api/drafts` anywhere, so if the free plan has no **starts with** operator, **contains** matches the same paths), 300 requests per 10 seconds per IP, block for 10 seconds. The free plan allows one such rule, counted by IP over 10 seconds, with a 10-second block.
11. **Redirect the pages.dev address (owner, dashboard, any time).** The owner said yes on 2026-12-11 (question 12). A Bulk Redirect from `theludarium.pages.dev` to `https://theludarium.com`, keeping the path and query string, with Include subdomains off so branch previews keep working. Drafts refuse that address anyway (it counts as a preview).
12. **Optional: a preview database (owner, remote).** `npx wrangler d1 create ludarium-drafts-preview`. Give it its own `[[d1_databases]]` block in `wrangler.toml`: `binding = "DRAFTS_PREVIEW_DB"` (no code reads this binding), `database_name = "ludarium-drafts-preview"`, the printed `database_id`, and `migrations_dir = "migrations-drafts"`. Wrangler 4.151.3 refuses `d1 migrations list` and `apply` with `--remote` for a database that has no block, and a block without `migrations_dir` would apply the site's `migrations/`. Then run steps 2 and 3 with `ludarium-drafts-preview` and `('environment', 'preview')`. Bind it as `DRAFTS_DB` under Preview only, and set `DRAFTS_HOST_KEY` for Preview with its own value: key mode needs it on a preview too (section 3), so the binding alone cannot start a draft there.
13. **Local work (anyone).** `npx wrangler d1 migrations apply ludarium-drafts --local`, then the step 3 command with `--local` and `'preview'`. To clear the local rate limits: `npx wrangler d1 execute ludarium-drafts --local --command "DELETE FROM draft_limits"` (never with `--remote`).

Later migrations:

- Before applying any migration to real data, note a Time Travel bookmark (owner, remote): `npx wrangler d1 time-travel info ludarium-drafts`. To undo (owner, remote), `npx wrangler d1 time-travel restore ludarium-drafts --bookmark=<bookmark>` (7 days back on the free plan, 30 on Paid). A restore undoes every write after the bookmark, so never restore during a live draft. Wrangler's help text says apply captures a backup, but its code takes none; Time Travel is the only undo.
- Migrations only add (new tables, columns, indexes). Apply a migration before merging the code that needs it, because every push to main deploys at once; until that code deploys, the owner list's migration check reads not ok (section 7). Never edit or rename an applied file: wrangler records names, so a renamed file runs again.

Rollback and kill switches:

- Bad code: Workers and Pages > theludarium > Deployments > a good deployment > Rollback.
- Stop new drafts: set `DRAFTS_CREATE` to `closed` and retry the deployment. Running drafts keep working.
- Stop everything: remove the `DRAFTS_DB` binding and redeploy. Every drafts route answers `not-set-up`; the data stays.

When drafts stop working:

| What people see | Cause | Fix |
| --- | --- | --- |
| "Drafts are resting" (answers without `X-Drafts`) | the account's daily requests are spent | wait for 00:00 UTC (7 pm Indianapolis in winter); Workers Paid next time |
| One action keeps failing with a Cloudflare error page (no `X-Drafts`) while the rest works | that request passed the Worker CPU limit on the free plan, most likely starting a round (or a repair) in a pod of more than 20 players, else staging or firing a large night | nothing was written; the page sends the same write again. If it repeats, turn on Workers Paid (step 9): a big pod that is already playing has no other way past it |
| `not-set-up` | a binding, the tables, the marker, or a secret is missing, or `DRAFTS_CREATE` holds another word than `key`, `open` or `closed` | the owner list's checks name which |
| `preview` | a preview address, or a database marked for the other place | use theludarium.com, or fix the marker: `npx wrangler d1 execute ludarium-drafts --remote --command "UPDATE draft_meta SET value = 'production' WHERE name = 'environment'"` (for the preview database, its name and `'preview'`) |
| `unavailable` | a server error | the owner list shows the newest errors |
| `unavailable` on every call, reads too, and the owner list says "The drafts database failed" | the account's daily D1 rows are spent (on the free plan, 5 million read or 100,000 written a day, for every database on the account, so the site's Cube Library and calendar stop too). D1 then refuses every query, so the error log cannot record it; only the console line is left | wait for 00:00 UTC (7 pm Indianapolis in winter), or turn on Workers Paid (step 9), which lifts the limits within minutes |
| `slow` on a join, by QR too, while hosts see `door.recentJoins` at 60 | the join flood: 60 joins in one draft in 10 minutes, from any address; a big arrival can reach it with nobody doing anything wrong | a place frees as each of those joins turns 10 minutes old, whatever the hour (`retryAfterMs` is 60,000). Meanwhile a host adds the player by hand, and their phone can then re-attach to that player by QR. If the joins keep coming, rotate or shut the door |
| `slow` or `door-paused` | an hourly limit | wait for the hour; for a typed code, scan the QR code instead |

A spent quota stops every Function on the site, not only drafts, until 00:00 UTC. Static pages keep working, because fail open is the default; there is nothing to toggle.

## 14. Decisions made

1. **Separate database `ludarium-drafts`, migrations in `migrations-drafts/`.** The brief fixed it; drafts traffic and mistakes stay away from the site database.
2. **13 tables, not 19.** Devices folded into holds, flight Cubes into the draft's Cube list, reports into the action log, rounds and matches into the pod state, the usage table dropped. Every table in 0001 is permanent; these were not needed for Stage 1 (operability critique).
3. **Pod state stored whole as JSON, one UPDATE per pod action.** ENGINE.md section 12 says so, and a row difference was the most intricate code in the design (operability critique).
4. **The proposal is JSON on the flight row; pods and seats are made only at fire.** Restaging writes one row, which removes the heavy-write restage attack, and edits are cheap (security critique).
5. **Three flight stamps and an entry stamp: `changed_version` for the input, `proposal_version` for the seating, `overrides_version` for the host overrides, and each entry's own `changed_version`.** Joins and ballots never make a host's seating edit or override change stale, and a host's ballot never overwrites a newer one from the player (coverage critique).
6. **Composite foreign keys on `(draft_id, id)` and every body id loaded with the URL's draft.** Ids are global and public, so nothing else stops a write into another draft (security critique, blocker; the prototype confirmed the keys).
7. **Ids on the wire are decimal text, the engine's own ids.** Engine types cross unchanged and pages call the engine with snapshot data directly; numbers would need a mirror of every engine type. Body ids are at most 15 digits, so `Number()` turns them into SQL integers exactly.
8. **The guard insert with a NOT NULL `base_version` from a conditional subquery, first in every batch.** It is the only way to make D1 refuse a whole batch on a failed check; measured on node:sqlite.
9. **Every write compares every stamp its decision depends on, and race-critical preconditions are SQL lines.** Hand-written dependency lists missed cases; comparing the read set is mechanical, and a test per action forces it (both critiques).
10. **Modes: `seen` for host decisions (`set-flight`, `set-ballot` and `undo-round` included, each on the narrowest stamp that protects it), `whole` for close and delete, `fresh` for player writes and six host actions (decision 57), and a timer compare for the clock. Joins, ballots and other actions that SQL lines fully guard compare no stamp.** Host actions are not refused at the busiest moment of a round, a crowd joining at once never retries (operability critique), and no host overwrites a ballot, an override or a round they never saw (coverage and walkthrough critiques).
11. **Player writes get 2 attempts, then 503 `busy` with `retryAfterMs`.** Two reports landing together settle as the rules say; a third attempt buys little.
12. **A batch is one query.** Cloudflare's D1 limits page settles the design's open question, so reads are batched and statement budgets are dropped (operability critique).
13. **No snapshot cache in Stage 1; the page stage adds it before any page polls.** No page ships in Stage 1, so nothing reads snapshots in a loop (coverage critique). The page stage caches the public part per version in the Cache API, keyed by slug and version, counts a match only with an `X-Drafts-Cache` header and the same slug and version, and never caches private parts: anonymous reads could otherwise empty the account's D1 reads (security critique). Its key also carries the effective status, or it caches nothing once `closesAt` has passed: the effective close changes the public part at `closesAt` with no new version (2026-12-10). Built in the page stage with the status in the key; section 5, Reads, says what is stored, for how long, and what a read returns.
14. **An environment marker row, checked on every write and every read but the poll.** The address alone cannot tell a preview bound to production by mistake; covering owner routes, clean-up and the error log closes the gaps both critiques found.
15. **Production means theludarium.com and www only.** The production project's own pages.dev address is treated as a preview.
16. **Door code of 5 symbols plus a 22-character door key in the QR fragment.** 4 symbols could be swept; a key cannot be guessed, so QR joins skip every door-failure limit, and no one guessing codes can lock out a room (security critique). A QR holder can still fill the join flood (decision 18) and keep joins refused while they keep at it; section 3 states that trade-off and what hosts do: rotate or shut the door, and add players by hand (review, 2026-12-10).
17. **Door code and door key stored as they are, not hashed.** Differs from the critique's hash: every co-host device must show the QR code, and the values are cleared at close.
18. **Atomic reserve-then-give-back for typed codes and host keys, IPv6 by /64, a global cap of 150 typed failures an hour, and a per-draft join flood limit.** Check-then-count let bursts through, and full IPv6 addresses made every guess fresh (security critique).
19. **Writes are counted inside their own batch.** Atomic, and only landed writes count.
20. **Host writes limited per draft (300 an hour), not per link, with the main host's link on a row of its own.** Links multiply; a draft does not (security critique). Co-host links and rescue share the other row, so a rogue co-host cannot spend the hour the main host needs to revoke it (decision 25; review, 2026-12-10).
21. **Limiter keyed by hour then hash, old rows cleared only in clean-up.** The copied limiter read its whole table on every new key (security critique).
22. **Contested holds when the player already has any live hold.** The critique asked for "seen in the last 30 minutes", but `seen_at` moves only on writes, so a player reading for half an hour would look idle; the simpler rule is stronger and a host clears it with one tap. When the clean hold goes away, only the oldest contested hold turns clean, so two strangers cannot both inherit a player. Kept over trusting re-attach by name (2026-12-09): the door code proves presence, not identity. The cost: a player who moves from a browser tab to the Home Screen app is contested until the old hold is released or a host confirms.
23. **`hold_id` on every action, flags on risky reports, `lock-player` with an automatic lock.** Takeovers become visible and stoppable (security critique).
24. **No "undo every write by one hold" action.** Rejected as over-built: the log names the hold, and every write already has its own host fix.
25. **Host links record `made_by`; revoking cascades; at most 6 live co-host links and 20 ever; close, delete and revoke are host role only; every host write checks its link inside the batch.** A rogue or stolen co-host link could otherwise outlive its maker or close the night (security critique).
26. **Rescue with the host key and the live door code.** A dead host phone on a pickup night had no way back without a developer (operability critique).
27. **The create retry check runs before Turnstile and needs a live host link, the same action row and body, and a draft under 15 minutes old; any other token clash is 400 `bad`.** The retry was a back door after revocation, and a clash told callers a token existed (security critique).
28. **Tokens need at least 20 distinct symbols; the host key at least 24 characters.** Browser-made tokens and a weak key were the guessable parts (security critique).
29. **Open mode needs Turnstile and the salt and allows 40 players. Key mode needs Turnstile in production too; only a preview host skips it.** The brief asks for the host key plus a human check, and a production deploy missing the secret must not quietly skip it (coverage critique).
30. **Cubes not in the Library are allowed by name.** A pickup night cannot wait for an owner review (operability critique).
31. **1 to 12 Cubes per draft.** The engine offers at most 12, and Stage 1 has one flight.
32. **Lifetime: 24 hours, sliding to 12 hours after the last write, capped at 72; settings can only extend.** A busy day never dies mid-round (operability critique).
33. **No reopening of a closed draft.** Rejected from the operability critique: the sliding close covers live events, and closing deletes ballots for privacy, so a reopened draft could not stage again.
34. **Fix window of 7 days for `set-result`, `reopen-pod`, `finish-pod`, `set-pod-cube`, `rename-player`.** Mistakes found the next day get fixed; nothing else changes.
35. **Freeze deletes holds and host links, and deletes drafts that never fired and every practice draft.** Nothing worth keeping is lost; less private data is kept.
36. **Clean-up after the create batch in its own try, on the owner list, and on a POST to an expired draft; at most 10 drafts a run.** Clean-up can never fail a create (operability critique).
37. **The usage sampler and `DRAFTS_DAILY_BUDGET` are dropped; `minPollMs` comes from the draft's own state.** The poll stays one indexed read with no writes (operability critique).
38. **`X-Drafts: 1` and nosniff on every drafts answer; `retryAfterMs` on 429 and `busy`.** Pages can tell a resting server from a missing draft (operability critique).
39. **`not-set-up`, `preview` and `unavailable` are separate codes, and the owner list names each missing piece.** One 503 for six causes was invisible to a non-developer (operability critique).
40. **Handles are Latin letters, digits and a few marks, folded by `handleKey`; text fields lose angle brackets and dashes.** Look-alikes and markup in handles were open (security critique).
41. **Exact cookie, media type and stream-capped body checks.** The details were left open (security critique).
42. **Body hash from sorted pairs, with token fields hashed in.** A co-host retry with a new token was answered as a repeat, and `__proto__` could vanish (security critique).
43. **HttpOnly is described as stopping reading, not use, with page-stage duties listed.** The design overstated it (security critique).
44. **No `drafts.ip_hash`.** Nothing reads it, and a weak salt made it reversible (security critique).
45. **The server stages with alternatives off and runs only state-changing engine calls; the host page runs the check and fix tools.** Keeps request CPU low and the API small. The server runs `editSeating`, `seatingInFlight` and `checkStaging` only inside the writes that change state with them: `edit-seating`, and fire from a staged flight (section 6, Calls and Fire).
46. **Votes counted at fire through `cubeVotes(readNight(input))`, raw counts only, no score.** The engine's own cleaning decides what counts, and one engine function owns the rule for staging tallies and stored votes (coverage critique); any score can be computed later.
47. **Snapshots carry codes, never sentences.** `words.ts` can be reworded without touching stored data.
48. **One flight per draft in Stage 1; `add-flight`, `remove-flight`, `enter`, `unenter` wait for the event stage.** Weekly one-pod drafts come first (operability critique).
49. **`move-to-pod` is one action, refused once any pod of the flight has paired a round.** ENGINE.md section 16 makes moving a server action before round 1 of the flight. The moved seat gets reason `host-moved` and private fields for its new Cube, so every seat has a sentence (walkthrough critique).
50. **Deferred: pod labels, swapping seated players across pods in one action (two `move-to-pod` actions do it before round 1), adding a pod after fire, a client-made proposal, and the whole calendar link.** Not needed for the first nights; only the calendar link needs a schema change later (operability and coverage critiques).
51. **The device hash mixes in the slug, not the draft id.** The slug is known from the URL, so the load is one batch, and a browser still cannot be followed across drafts.
52. **A Cube's details come from `GET /api/cubes` by `libraryId`; no `list_url` snapshot.** That route is public and cached (operability critique).
53. **Owner steps use Time Travel for undo.** Wrangler 4.151.3's apply takes no backup despite its help text (operability critique).
54. **`stage` compares only the proposal; an input change during staging stores the new proposal as stale instead of refusing it.** Restaging must not wipe another host's edits unseen, and arrivals must not block it.
55. **`set-flight` refuses only engine codes that depend on the overrides alone; codes that depend on who has arrived wait for `stage`.** A host can set the table count before everyone is in. Between hosts, a change made on an old view of the overrides is refused (`overrides_version`), and `fire` is `seen`.
56. **Locks and the featured seat that name a player who left are dropped when the staging input is built.** A player leaving never blocks staging, and no extra write is needed.
57. **Six host actions stay `fresh`: `start-round`, `cohost`, `add-cube`, `add-player`, `remove-players` and `rescue`.** A named exception to the brief's rule that every host action names the version it saw. Each names its round (checked by the engine), only adds behind a guard line, removes only named unseated players, or has no view to name (rescue). Decided, no longer a question (2026-12-09): they re-check their own preconditions, such as the round number, at write time, and action ids still make retries safe (coverage critique). A double tap of `cohost` or `rescue`, like one of timer `extend` (decision 10's `timer` mode), adds again: a second link, or more time. Decided 2026-12-10 (sim-nights-1), as the named exceptions to the brief's rule that a double tap changes nothing (section 5, Modes): each tap adds something, the server cannot tell a double tap from two taps, and an extra co-host link counts against link room and can be revoked; pages disable those buttons until the answer comes. Not chosen: `extend` naming the `endsAt` or `remainingMs` it extends from (a body change), or `cohost` in `seen` on the draft stamp, which would refuse a new link after any draft change.
58. **Create makes the playing host's flight 1 entry, with no ballot.** A host who plays and never sends a ballot was left out at fire (walkthrough critique).
59. **The server stores a ranking as sent, dropping only unknown ids and repeats.** The engine's set-aside rule needs the ranking of a player who marks every Cube (coverage critique).
60. **The staging summary (totals and notes) is stored at fire, for hosts only; at close the notes go and the totals stay.** The brief's own example ("11 of 16 got their first choice") must outlive fire. Notes name players and their avoid marks; totals are counts, like the vote totals (coverage critique).
61. **`set-pod-cube` fixes a wrong Cube at a pod, live and in the fix window.** A host can fix anything, and the record feeds Library stats later (coverage critique). Decided live, it holds every pod of its flight to the version the host saw and stamps them all (the flight pods line, section 5), because the carry and reasons it rewrites depend on the Cubes and seats at every pod, so two such fixes, or one racing an `add-late` or `move-to-pod` on another pod, could otherwise both land on what the other changed (2026-12-10).
62. **Seats made or moved after fire store `host-seated` or `host-moved` with rank, avoided and carry, and set the player's priority.** Every seat a player sees has a sentence, and priority stays true. Since carry depends on which Cubes run (ENGINE.md section 9, amended 2026-12-09), `set-pod-cube` also works out the carry of the flight's other seats again, and changes their reasons that no longer fit the new Cubes (a miss naming the old or the new Cube; a seat at a Cube its player marked, whose code must match the new Cubes), by the test `checkStaging` uses (2026-12-09 check). Rejected: a NULL reason shown as the host-seated sentence, which leaves priority wrong (walkthrough critique).
63. **`edit-seating` clears the stale flag when the host has seen every input change.** A proposal the host already fixed against new ballots should fire without `force` (walkthrough critique).
64. **`finish-pod` sets the timer idle at 0.** No phone counts down after its pod ends (walkthrough critique).
65. **`PublicView.standingsFinal`.** Event standings mix finished and part records until every pod finishes, and pages should not each work that out (walkthrough critique).
66. **After 409 `stale` on a pod fix, the host page resends once when its target match or player is unchanged.** One stamp per pod stays simple, and a report elsewhere in the pod should not cost the host a second tap. Rejected: `set-result` in `fresh` mode with a per-match check, which adds a second kind of guard (walkthrough critique).
67. **`ballot` and `set-ballot` only update an existing entry (409 `not-entered`).** A ballot must never enter a player into a flight on its own; the event stage adds `enter` (walkthrough critique).
68. **A repeated join, reattach or create sets the cookie again from the body token, checked against the stored hash, and the server never makes a device token.** A retry after a lost answer must still join the browser (coverage critique). Rejected: action ids on the owner's delete. A repeated delete finds nothing and answers "No such draft.", and the draft is gone either way.
69. **Kept in Stage 1 beyond the brief, each for a reason.** Practice drafts: hosts rehearse before the first real night, and freeze deletes them. Rescue: a dead host phone with no co-host link otherwise needs a developer. Door rotate, shut and open: a leaked code can be stopped mid-night. Contested holds, `lock-player` and flags: the door code proves presence, not identity (decision 22). `platform` on holds: tells a host which of two phones to confirm. The round 0 timer: the draft itself has a time limit. Engine alternatives, `words.ts`, `diffSeatings` and `moveOptions`: pure code the page stage needs, tested now while the rules are fresh (coverage critique).
70. **Moved out of Stage 1: the calendar link, the snapshot cache, and the owner's new-host-link route.** None has a caller before pages ship, and each comes back whole later. The owner's link route must then take `{ actionId, token }` so a retry never revokes the link it just made (coverage critique).
71. **What the event stage (several flights in one draft) must add.** `add-flight` and `remove-flight`; `enter` and `unenter` (a ballot never enters a player, decision 67); a Cube offer per flight in its own migration, since `draft_cubes` belongs to the whole draft; a rule for a Cube chosen in flight 2 while its flight 1 pod still plays (its cards are in decks); each flight's input priority kept on its entries, because fire overwrites `draft_players.priority` with the carry and seats made after fire need the input value for `carryFor`; and player text about carry ("you go first next flight"). Stage 1 builds none of these; Stage 1 code reads priority 0 for flight 1 and says so (section 6, Seats after fire) (walkthrough critique).
72. **`draft_flights.lineup_by` stores how the Cubes that run were chosen, from the seating that fired, and only hosts and seated players see it.** `reasonText` needs it for the one-table sentence of a player at a Cube they marked (ENGINE.md section 10), and no page can work it out: the staging is gone after fire and the summary keeps no count. It rides on `me` seats and host flights, not the public flight entry, because `tie` and `no-ballots` say something about the vote, and vote totals stay with hosts (question 9). `set-pod-cube` sets it to `host`, so the sentence never credits the vote with a Cube the host put there. It is cleared at close with the seat reasons that read it (2026-12-09 check). Rejected: a public `lineupBy` on the flight entry.
73. **A Cube swap is one `set-pod-cube` with `swapWith`, and `cubeId` stays required.** The usual mistake is two pods picking up each other's Cube, and with every Cube at a pod there was no path: the server refuses a Cube that sits at another pod. `{ action: 'set-pod-cube', podId, cubeId, swapWith }` names the Cube this pod ends with and the pod that holds it now, and that pod takes this pod's Cube in the same write. One write is atomic, leaves no spare Cube on the public Cube list, works with 12 Cubes on offer and in the fix window, and no reader of `body.cubeId` changes; a body without `swapWith` reads and acts as before. The index `draft_pods_cube` allows a Cube at one pod of a flight and SQLite checks it row by row, so the batch holds four statements: `PRAGMA defer_foreign_keys = ON`, the first pod's `draft_cube_id` set to minus its own id, the other pod set to the first pod's old Cube, the first pod set to `cubeId`. The pragma lasts for that batch's transaction only. It is proven on the test stand-in (`tests/drafts/d1.ts`, node:sqlite inside one transaction), not yet on real D1, which documents the pragma for batches: the owner tries one swap on a practice draft before a real night (SETUP.md). If D1 refuses it, the fallback is `add-cube` let through after fire; no migration either way (2026-12-15, M2). Rejected: three writes through a spare Cube (no path with no spare, and a half-done swap if one is refused).
74. **The timer takes no op on a finished pod (409 `finished`, `from: 'pod'`).** `finish-pod` leaves the clock idle at 0 (decision 64), and a start after it would count down on every phone at a pod that is over. The page already has words for the code and hid the controls; the server now refuses too, as it does for `reseat` (2026-12-15, M2).
75. **The engine and shared sentences say pod, ranking, placed, seat plan and clock.** `words.ts`, `STAGE_MESSAGES`, `EDIT_MESSAGES`, `CHECK_MESSAGES` and the `DRAFT_MESSAGES` of `in-use`, `fired`, `not-entered`, `not-staged`, `stale-proposal`, `blocked`, `restage`, `started` and `timer` were reworded; no code, field or status changed, so stored rows and recorded snapshots are untouched and the engine version stays. The host's `forced-avoid` sentence gives the place in line as an ordinal with no count ("Juniper was 16th in line."), since a count went out of date after a removal and read "16 of 15"; `ordinal` now writes 21st, 22nd and 23rd. The pages keep their own sentences for the codes section 1.3 of PAGES.md lists, so a page built before this deploy reads the same (2026-12-15, M2).

76. **In open mode the host key is optional, and a draft's rules follow its own key check (2026-12-22).** The owner opened creation to everyone ("open it up"), and his own nights can pass 40 players. So a create with no key is an open draft (40 players, 3 an hour), and one with the right key is a key draft (120 players, 10 an hour) even though the site is open. A wrong key is refused and counted, never treated as no key: a fallback would make each guess at the key free, and the 41st join would tell right from wrong. A create with no key never touches the key count, so a venue network that spent its key tries can still start a small draft. Rejected: a second cap setting (one more thing to set wrong); storing the cap on the draft (it already follows `created_how`).
77. **`GET /api/drafts` tells the start page the mode and nothing else (2026-12-22).** The page must not ask everyone for a key that most hosts do not have, and the mode is a setting, so it cannot be built into a static page. The read holds no secret, reads no database and says nothing about the rest of the setup. It stays `no-store`: it costs no query, and the rule that every drafts answer is `no-store` keeps no exception. A page that gets no answer asks for the key, as before. Rejected: a field on the Library answer (a site route, not a drafts one, and cached); a mode word in the page's HTML (stale the moment the setting changes).

## 15. The owner's answers

The owner answered all 13 on 2026-12-11. It is one list, numbered the same here, in ENGINE.md section 25 and in SPEC.md section 5; a new question would join it as number 14. Every default the build follows stays, so no code changed. Two former questions are decisions with their reasons: host actions without a version check (decision 57) and contested holds (decision 22).

**Before the first real draft**

1. **Who may start a draft.** Changed 2026-12-22 ("open it up"): create mode `open`. Anyone can start a draft of up to 40 players after the human check, at most 3 an hour from one address; the shared host key is optional and lifts a draft to 120 players (section 3, decision 76). Before that the answer was `key`. `DRAFTS_CREATE` set to `closed` stops every new draft, and `key` goes back to hosts only.
2. **The slate rule.** Kept: the vote picks the Cubes at every table count; avoid marks steer seats and break exact ties; the host sees the slate with the fewest avoided seats, with its price, and can switch in one action (ENGINE.md section 25 gives both ways on one night). Fewest avoided seats first was turned down.
3. **Table sizes.** Kept: up to 11 players make one table and 12 make two tables of 6 when at least two Cubes are on offer; the host can set the table count.
4. **Avoid marks per ballot.** Kept: at most 2, checked when a ballot is cast.
5. **Retention.** Kept: a 7-day fix window after a draft closes (section 2); after it, handles and results stay public for good. Ballots and private seat data are cleared at close (section 4). The owner can delete any one draft (section 7). Before the pages launch, the privacy page says so in a line on drafts, beside its section on the events calendar.
6. **Players dropping themselves.** Kept: players may drop themselves, and hosts may drop anyone and `reinstate` a player dropped by mistake.

**Before big days or the event stage**

7. **Workers Paid.** Approved: Workers Paid ($5 a month) for any month that has a day over 40 players (section 13, step 9). If the check in a real Worker (section 12) finds that `start-round` in a pod of more than 20 players takes 8 ms of CPU or more, near the free plan's 10 ms, any day with such a pod turns it on too. While it is on, its far larger D1 allowance also covers the abuse costs in section 9.
8. **Seat caps per Cube.** Not for weekly drafts; the host watches card counts. A later stage adds a seat cap on each Cube from its card count, which the engine then honors, before the first all-day event runs on the tool. `draft_cubes` holds no card count, and drafts read only `id`, `name` and `owner` from the Library (section 10). The Library already keeps one (`cubes.card_count`, from Cube Cobra, refreshed daily, NULL when unknown), so that stage reads it, and the host enters a count for a Cube run by name or one with none.
9. **Vote totals in public.** One night's totals never go public, and hosts see them only until the draft freezes. They are stored at fire (section 6), and close leaves them as they are (section 4). Season numbers that point at no player, such as the most-drafted Cubes of a quarter, can go public with the Library stats stage.
10. **Cubes not in the Library.** Yes: a later stage adds an owner action that sets `cube_id` once such a Cube is approved, so its nights count (section 10). A draft can still run any Cube by name; until the owner links it, its nights do not count in Library stats.

**Cloudflare settings that touch the whole site** (owner, dashboard; Stage 1 needs none of them)

11. **The zone's free rate limiting rule.** Yes: drafts get it before the first big event, if nothing else on the site uses it by then (section 13, step 10). Drafts keep their own limits in their database either way.
12. **The pages.dev address.** Yes: the owner sets up a Bulk Redirect that sends `theludarium.pages.dev` to theludarium.com, keeping the path and query string (section 13, step 11). Drafts already refuse that address, since it counts as a preview, and branch previews keep working.
13. **Previews behind Access.** No: previews stay open, so they can be shared for review. Drafts on a preview never touch production data (section 9).
