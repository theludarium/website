# Reviewing a keeper claim

Claude reviews and approves claim-photo and graded claims (decision 2026-12-08). Each claim arrives as an email to Levi with the photo attached, and sits in D1 as `status = 'new'` (or `disputed`).

List waiting claims:

```bash
npx wrangler d1 execute ludarium-site --remote --command "SELECT id, card_id, serial, proof, code, grader, cert, display_name, place_mode, place, interview, status, created_at FROM keeper_claims WHERE status IN ('new','disputed','needs-info') ORDER BY created_at"
```

## Checks

**Claim photo**
1. The code in the photo matches the claim's `code`, and the handwritten date is within a few days of `created_at`.
2. The serial stamp is readable and matches the claimed number and run.
3. It is the right card and treatment (compare with the card page image).
4. Reverse image search (Google Lens or TinEye) turns up no earlier copy of the photo.

**Graded**
1. Look up the cert on the grader's site (PSA, BGS, CGC, SGC). Card, set, and serial must match.
2. If the cert page shows no serial, ask for a claim photo too (`needs-info`).

**Disputed** (two claims on one number, or a number already listed): do not approve either. Email both and ask for a claim photo taken now. Levi decides if it stays unclear.

## Approving

1. Add the copy to `src/data/keepers/copies.json`: `card` (Scryfall id), `serial`, `status: "verified"`, `keeper` (handle), `proof`, `grade` if graded, `history` (one event: how, when, where, price only if `price_public`), `quote` if the story has a good line, `verifiedOn`.
2. Add the keeper to `src/data/keepers/keepers.json` if new: `handle` (lowercase, from their display name), `name` (display name), `region` (their place, or null; for a 1 of 1 or a very valuable copy use a region at most).
3. Never copy the email, the photo, or anything about where the card is kept into the repo.
4. Mark it in D1: `UPDATE keeper_claims SET status = 'approved', reviewed_at = datetime('now') WHERE id = ?`.
5. Commit on a branch, merge, and draft Levi a short note to the keeper saying their seat is up (Levi sends).

Rejected: set `status = 'rejected'` with a `review_note`, and draft a kind note asking for a better photo.
