# Academy courses from The Game Atlas: the plan

The Game Atlas (`/world/`) maps 129 games across 30 countries, and every one now links to an introduction: an Academy course where one exists, otherwise a `how-to-play` article. This plan picks which Atlas games should become full Academy courses next, in what order, and how each course fits with the article that already exists. Course mechanics (YAML, lessons, teach sheet, checks) follow `docs/academy/COURSES.md`.

## How the games were ranked

1. **Reach on the Atlas.** How many of the 30 countries rank the game, and how strong the evidence is. A game played in 20 countries earns a course before one played in one.
2. **Depth.** A course needs eight lessons of real strategy. Some games are too simple (Snakes and Ladders, War, Old Maid) and stay as articles.
3. **Clean sources.** An official or federation rulebook we can cite. Games with thin rules (Business, Seka, Kadi, 2ool Ameme) stay as articles until better sources exist.
4. **Fit with the brand.** No D&D 5e content. Poker and teen patti stay articles: a strategy course would drift toward gambling. Collectible card games already have their own track.
5. **Audience.** English-speaking players first (US, UK, Canada, Australia, India, Philippines, Nigeria, Kenya, South Africa), because the courses are in English.

Already covered by a course: chess, Catan, Carcassonne, Codenames, Crokinole, Flip 7, Magic, One Piece, Pokémon TCG, Ticket to Ride, Yu-Gi-Oh!.

## The order

### Wave 1: the world's table (four courses)

| Course | Format | Atlas reach | Why first |
| --- | --- | --- | --- |
| **Mahjong** | full (8) | China, Japan, Philippines; a fast-growing American scene | Deep strategy, huge interest, and no good free course in our voice. Lesson 1 teaches the shared core; lessons 4 to 7 pick one style (Hong Kong or riichi) and name the others. |
| **Go** | full (8) | China, Japan, South Korea | The deepest traditional game on the Atlas, with strong federation rules (British Go Association, AGA). Pairs naturally with the chess course and Read the Table. |
| **Backgammon** | full (8) | Egypt, Iran, Russia, South Africa, Turkey | Five countries, a clear strategy literature, and the existing article already ranks. |
| **Scrabble** | full (8) | 15 countries, strongest in English-speaking ones | Huge reach in our audience, real strategy (rack balance, bingos, board control), and active national associations. |

### Wave 2: family classics with real strategy (four courses)

| Course | Format | Atlas reach | Notes |
| --- | --- | --- | --- |
| **Monopoly** | full (8) | 26 of 30 countries | The most played modern game on the Atlas. Strategy is real (which sets pay back, when to build, trading); every number must come from a cited analysis, never invented. Unofficial notice for Hasbro. |
| **Rummikub** | full (8) | South Korea only so far | One country on the Atlas, but deep tile logic and endgame math, and official rules are public. The weakest Wave 2 pick on reach; swap it for another if you prefer. |
| **Contract bridge** | masterclass (7) | Australia, France, Poland | Too big for eight lessons on its own; the masterclass teaches the first game and points to ACBL and national federations. |
| **Dominoes** | full (8) | Brazil, Colombia, Egypt, Indonesia, Mexico | The partnership game is a real strategy game; Pagat covers the main families. |

### Wave 3: quick wins (teach-tonight, two lessons each)

UNO (24 of 30 countries), Yahtzee, Jenga, Dobble, Exploding Kittens, Taboo. Each is one teach sheet plus "run a great first game". Cheap to make, and the teach sheets are good newsletter offers.

### Wave 4: an Atlas course of its own

**"Around the World in Ten Card Games"** (Skills group, like Read the Table). One lesson per family, each built on one Atlas game:

1. Trick-taking, the big family (Euchre)
2. Point-trick games (Belote, Skat, Briscola)
3. Bidding (Bridge, Hokm, Twenty-nine)
4. Fishing games (Scopa, Pasur, Basra, Seep)
5. Climbing games (Big Two, Tiến lên, Dou Dizhu, Daifugo)
6. Shedding games (Durak, Whot, Kadi)
7. Rummy and its children (Rummy, Okey, Tong-its, Burraco)
8. Bluffing and signals (Mus, Truco)
9. How to learn any card game in ten minutes
10. Hosting a card night from somewhere else

This course is unique to The Ludarium: nobody else has the Atlas behind it. It links every card game article and sells the idea of a lounge where every community's game has a table.

## How each course fits with its article

- The `how-to-play-<slug>` article stays where it is. It already ranks for "how to play X" and carries the Atlas country links.
- Course lesson 1 ("Learn to play") is written around the setup diagram and a first game, and links the article for the full rules, so the two do not duplicate each other.
- When a course launches, change that game's entry in `src/data/game-atlas-links.json` to the course's first lesson with the label "Start the <game> course", then run `node scripts/game-atlas-data.mjs`.
- Each course gets its Kit tag (`academy-<slug>`) and its On the Table slug, as every course does.

## Pace and checks

- One course a week is realistic with the usual writer, checker, and review steps. Wave 1 takes about a month.
- Every course gets the same independent fact-check the Atlas articles got: rules against the official or federation source, every number cited, nothing presented as standard when tables differ.
- Strategy claims (opening percentages, which Monopoly set pays back fastest, Scrabble bingo odds) must cite a published analysis. If none exists, teach the principle without a number.

## Decisions for Levi

1. Approve the order, or move a game up or down.
2. Monopoly: a course on a Hasbro game is fine as unofficial commentary, but confirm you want the brand that prominent in the Academy.
3. Wave 4's card games course: free like Read the Table, or the first paid course once the course platform is chosen?
