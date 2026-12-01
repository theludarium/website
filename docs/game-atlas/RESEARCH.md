# The Game Atlas: research method

The Game Atlas (`/world/`) shows, for each country, the five most popular **traditional** tabletop games and the five most popular **modern** tabletop games, ranked. This file is the rulebook for the research behind those lists. Every list must be something we can defend with sources.

## The first 30 countries

The 30 largest countries by population, with four swaps: DR Congo, Tanzania, Myanmar, and Sudan have the thinnest sources on modern games, so they wait for the next wave, and four large tabletop markets take their places (Spain, Canada, Poland, Australia).

India, China, United States, Indonesia, Pakistan, Nigeria, Brazil, Bangladesh, Russia, Ethiopia, Mexico, Japan, Egypt, Philippines, Vietnam, Iran, Turkey, Germany, Thailand, United Kingdom, France, South Africa, Italy, Kenya, Colombia, South Korea, Spain, Canada, Poland, Australia.

## What counts as a tabletop game

Board games, card games, tile games, dice games, and table dexterity games (carrom, crokinole, Jenga). Tabletop roleplaying games count if the evidence is strong. Not counted: video games, sports, lottery, slot machines, and casino table games played against a house (roulette, baccarat). Card games that people often play for money among friends (teen patti, poker) count, but write about them as games, not gambling.

## Traditional or modern

- **Traditional:** no single owner or credited designer; passed down and played with common equipment or folk sets. Chess, xiangqi, Go, mahjong, backgammon, dominoes, mancala games, carrom, ludo and pachisi, snakes and ladders, and named games played with a standard or regional deck (rummy, truco, tongits, hanafuda games, durak, scopa).
- **Modern:** a published game with a credited designer or a publisher that owns it. Mass market (Monopoly, UNO, Scrabble, Jenga, Clue) counts, and so do hobby games (Catan, Codenames, Dixit) and collectible card games (Pokémon TCG, Magic, Yu-Gi-Oh!).
- Edge cases go where most players would put them. Ludo is traditional (a renamed pachisi). Rummikub is modern (credited designer, owned brand). Note the reason in `notes`.

## What "most popular" means

How many people in that country play it, or how widely it is known and played there. Not how highly critics rate it. Mass market games beat hobby favorites when the evidence says so: if Monopoly and UNO top a country, they top it.

## Evidence, strongest first

1. National surveys of what people play (YouGov, Statista Consumer Insights, Ipsos, national statistics or culture ministry surveys).
2. Market and sales data (Circana/NPD, GfK, national toy or game trade associations, publisher sales announcements for that country).
3. Size of organized play: national federation membership, registered players, leagues, tournaments, clubs.
4. Strong cultural evidence: national news coverage, government recognition, festivals, academic or encyclopedia sources describing a game as the country's most played.
5. Supporting only, never alone: Google Trends comparisons within the country, national game awards, retailer bestseller pages other than Amazon.

Do not use BoardGameGeek data or pages (license rule), and do not open Amazon pages at all. Do not use AI-generated listicles or SEO "top 10" blogs as evidence; if a list article is all you find, mark the game `low` confidence.

## Rules for the lists

- Five traditional and five modern per country, ranked 1 to 5. A game may appear in both lists only if it truly fits both (rare); overlap between countries is expected.
- Every game needs at least one source URL that supports its place on that country's list. Two or more for `high`.
- `confidence`: `high` (survey, sales, or federation data), `medium` (several solid cultural sources agree), `low` (thin; best judgment). Be honest. A low-confidence pick is fine; an invented one is not.
- Never invent a statistic. If a source gives a number, quote it exactly and cite it.
- Use the name players in that country use, plus the common English name: "Xiangqi (Chinese chess)".
- No em dashes anywhere.

## Output: one JSON file per country

`docs/game-atlas/research/<iso2-lowercase>.json`

```json
{
  "iso2": "JP",
  "country": "Japan",
  "researchedOn": "2026-11-30",
  "summary": "Two or three plain sentences on the country's game culture, no em dashes.",
  "traditional": [
    {
      "rank": 1,
      "name": "Shogi",
      "localName": "将棋",
      "slug": "shogi",
      "kind": "board",
      "why": "One sentence on why it ranks here, plain words, no statistic unless cited.",
      "evidence": [
        { "url": "https://...", "title": "Source title", "publisher": "Who published it", "supports": "What exactly this source says, quoted or closely paraphrased" }
      ],
      "confidence": "high",
      "notes": ""
    }
  ],
  "modern": [ ],
  "openQuestions": "Anything you could not settle."
}
```

`slug`: lowercase, hyphens, the common English name (`xiangqi`, `mahjong`, `uno`, `monopoly`, `pokemon-tcg`, `teen-patti`). Use the same slug for the same game in every country. Shared slugs to reuse: `chess`, `checkers` (draughts), `backgammon`, `dominoes`, `ludo`, `snakes-and-ladders`, `mahjong`, `go`, `xiangqi`, `carrom`, `rummy`, `poker`, `bridge`, `monopoly`, `uno`, `scrabble`, `jenga`, `clue`, `catan`, `rummikub`, `pokemon-tcg`, `magic`, `yugioh`, `codenames`, `dixit`, `ticket-to-ride`, `dungeons-and-dragons`, `exploding-kittens`, `the-game-of-life`, `trivial-pursuit`, `pictionary`, `connect-four`, `battleship`, `risk`, `cards-against-humanity`.
