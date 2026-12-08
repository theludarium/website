-- The Keepers, 2026-12-08: claims on serialized Magic cards from /keepers/claim/.
-- A claim waits here until it is reviewed. Approved copies are copied into
-- src/data/keepers/copies.json and keepers.json, which build the public pages,
-- so nothing in these tables is ever shown on the site. Review: docs/keepers/REVIEW.md.

-- Claim codes: a keeper writes the code and the date on paper and photographs it
-- beside the card. Single use, good for 14 days.
CREATE TABLE IF NOT EXISTS keeper_codes (
  code        TEXT PRIMARY KEY,
  ip_hash     TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT
);
CREATE INDEX IF NOT EXISTS keeper_codes_ip_time ON keeper_codes (ip_hash, created_at);

CREATE TABLE IF NOT EXISTS keeper_claims (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id         TEXT    NOT NULL,              -- Scryfall id, from cards.json
  serial          INTEGER NOT NULL,
  proof           TEXT    NOT NULL,              -- graded, claim-photo
  code            TEXT,                          -- the claim code in the photo
  grader          TEXT,
  cert            TEXT,
  photo_key       TEXT,                          -- R2 key in KEEPER_PHOTOS, when that bucket is bound
  how             TEXT    NOT NULL,              -- pulled, bought, traded, gift, other
  acquired_when   TEXT,
  acquired_where  TEXT,
  price           REAL,
  price_currency  TEXT,
  price_public    INTEGER NOT NULL DEFAULT 0,
  story           TEXT,                          -- a few lines about how they got it
  display_name    TEXT    NOT NULL,              -- public
  place_mode      TEXT    NOT NULL,              -- city, region, none
  place           TEXT,                          -- public, as typed
  email           TEXT    NOT NULL,              -- private, never published
  interview       TEXT    NOT NULL,              -- yes, maybe, no
  updates         INTEGER NOT NULL DEFAULT 0,    -- asked for Keepers emails
  status          TEXT    NOT NULL DEFAULT 'new', -- new, approved, rejected, disputed, needs-info
  review_note     TEXT,
  ip_hash         TEXT    NOT NULL,
  created_at      TEXT    NOT NULL,
  reviewed_at     TEXT
);
CREATE INDEX IF NOT EXISTS keeper_claims_copy ON keeper_claims (card_id, serial);
CREATE INDEX IF NOT EXISTS keeper_claims_status ON keeper_claims (status, created_at);
CREATE INDEX IF NOT EXISTS keeper_claims_ip_time ON keeper_claims (ip_hash, created_at);
