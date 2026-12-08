# Publishing a Keeper Story

A Keeper Story is the interview with one Keeper about one copy. It shows on that copy's page,
`/keepers/<set>/<card>/<number>/`, under "The interview". The video lives on The Ludarium's
YouTube channel; the page loads it from youtube-nocookie.com only when someone presses play.

## After the call

1. **Video (Levi):** upload the Fathom recording to The Ludarium YouTube channel. Title:
   `<Keeper name> on <Card name> <number>/<run> | The Keepers`. Paste the chapter times into the
   description so YouTube shows them too. Link the copy page in the description.
2. **Transcript:** download it from Fathom.
3. **Story file (Claude):** add `src/content/keeper-stories/<card-slug>-<number>.md`. Copy the shape of
   `sample-ashnods-altar-7.md` and drop `sample: true`:
   - `card`, `serial`: the copy, as in `src/data/keepers/copies.json`
   - `youtubeId`: the 11 characters after `watch?v=` (or `null` until the video is up)
   - `recordedOn`, `publishedOn`, `minutes`, `summary` (80 to 220 characters), `pullQuote`
   - `chapters`: one per question group, with the time it starts
   - `transcript`: the Fathom transcript, lightly cleaned
   - The body: the written version, in the interview's order: the card, then the Keeper as a collector, then as a player. `##` for each question group, `###` for each question, then the
     answer in the Keeper's own words, trimmed for reading, never rewritten.
4. **Copy:** set `story` on the copy in `copies.json` to the file name (no `.md`). Its seat gets the
   Lamplight ring.
5. **Keeper:** fill in `bio` (collector first, then player), `collects`, `table`, `formats`, and `photo` (only with their OK; put the file in
   `public/keepers/people/<handle>.jpg`, square, at least 320px).
6. **Approval:** the Keeper sees the page on a preview link and approves it before it merges.
7. **Announce:** a short article or Letter item linking to the copy page, plus social posts using the
   page's share image (`/og/keepers/<set>/<card>/<number>.png`).

## The sample

`src/data/keepers/sample.json` and `sample-ashnods-altar-7.md` build a made-up copy (Ashnod's Altar
007/500) on previews only, so the page can be reviewed with nothing real on record. The live site never
builds them. Leave them in place; they are the template.
