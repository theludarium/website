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
