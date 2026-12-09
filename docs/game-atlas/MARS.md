# The Game Atlas on Mars

Added 2026-12-08. On `/world/`, the Mars stop on the trip out from Earth can be landed on. Mars becomes the globe, split into 22 regions, and each region opens a card with the three Mars games it "would play".

## The rule

**The places are real. The games are real. The rankings are a joke told with a straight face.** Nobody lives on Mars, so no list here claims to be data, and the page says so on the Mars card, on every region card, and in the "And on Mars" section.

That means two kinds of sentence, held to two standards:

- **Region summaries and game facts** are checked against the sources below, the same as any other page.
- **The "why" under each pick** is a joke that ties the place to the game. Any fact a joke leans on (a year, a height, a mission) has to be true as well.

No affiliate links, no prices, no per-region pages. Terraforming Mars links to its free Academy course; nothing else links out.

## How it works

- Data: `src/data/game-atlas-mars.json` (regions, picks, games). Types: `src/lib/game-atlas-mars.ts`.
- Borders: `src/lib/game-atlas-mars-geo.ts`. Mars has no countries, so each region lists seed points `[east longitude, latitude, weight]`, and every dot on the planet belongs to the nearest seed, with the distance divided by the weight. A small weight keeps a region small (Olympus Mons is 0.5). The borders are ours and only rough; they are not the official outlines.
- Drawing and picking: `src/scripts/game-atlas-mars.ts`, wired into the globe in `src/scripts/game-atlas.ts` (search for `body === 'mars'`). The dots are the same ones the space journey already draws, from `/world/planets.bin`. No new files are fetched.
- Ways in: the "Explore Mars" button on the Mars stop, tapping Mars at that stop, the "Or visit Mars" link by the country finder, the region list under the globe, and the address `/world/?w=mars` (add `&r=<region-slug>` to open a region).
- Ways out: zoom out, "Back to Earth", or pick a country.
- Analytics: the `atlas_mars` event, with `action` (`land`, `region`, `game`), plus `from`, `region` and `game`.
- Tests: `tests/game-atlas-mars.test.ts`. They check that every pick is a real entry, that each region's view point sits inside it, and that about 30 real places (landers, craters, volcanoes) land in the region whose card mentions them.

To add or change a region: edit its seeds in the JSON, add a landmark to the test, run `npm test`. To add a game: add it under `games` with a source here, then pick it somewhere (the tests fail on a game nobody plays).

## Regions and their sources

Coordinates are from the USGS Gazetteer of Planetary Nomenclature (https://planetarynames.wr.usgs.gov/SearchResults?Target=20_Mars), east longitude. Checked 2026-12-08.

| Region | What the card says | Source |
| --- | --- | --- |
| Olympus Mons | Tallest known volcano, more than 21 km high (21.287 km above datum, 21.9 km by another measure), about 2.5 times Everest, about 600 km wide | https://en.wikipedia.org/wiki/Olympus_Mons |
| Tharsis | Volcanic plateau about 5,000 km across; Arsia, Pavonis and Ascraeus Mons in a line | https://en.wikipedia.org/wiki/Tharsis |
| Valles Marineris | About 4,000 km long, up to 7 km deep, named for Mariner 9 | https://en.wikipedia.org/wiki/Valles_Marineris |
| Chryse Planitia | Viking 1 landed 1976; Pathfinder and Sojourner 1997 at Ares Vallis | https://science.nasa.gov/mission/viking-1 |
| Acidalia Planitia | Ares 3 site in The Martian; the Face in Cydonia, photographed by Viking 1 in 1976 | https://www.jpl.nasa.gov/images/pia19913-the-ares-3-landing-site-where-science-fact-meets-fiction/ |
| Arabia Terra | Densely cratered, presumed one of the oldest terrains on Mars | https://en.wikipedia.org/wiki/Arabia_Terra |
| Meridiani Planum | Opportunity landed January 2004, last signal June 2018, drove 45.16 km; the plain spans zero longitude | https://science.nasa.gov/mission/mer-opportunity/ |
| Syrtis Major | Dark, low shield volcano; drawn by Huygens in 1659, the first documented surface feature of another planet | https://en.wikipedia.org/wiki/Syrtis_Major_Planum |
| Isidis Planitia | Plain in an impact basin; Jezero on its western edge; Perseverance landed February 2021; Ingenuity made the first powered, controlled flight on another world in April 2021 | https://science.nasa.gov/mission/mars-2020-perseverance/ |
| Utopia Planitia | Largest recognized impact basin, about 3,300 km; Viking 2 in 1976, Zhurong in 2021; buried ice with about as much water as Lake Superior | https://www.jpl.nasa.gov/news/mars-ice-deposit-holds-as-much-water-as-lake-superior/ |
| Elysium | Second-largest volcanic region; InSight landed November 2018; Curiosity in Gale Crater since August 2012 | https://hirise.lpl.arizona.edu/PSP_003176_1745 |
| Amazonis Planitia | One of the smoothest plains on Mars; the Amazonian is named for it | https://en.wikipedia.org/wiki/Amazonis_Planitia |
| Arcadia Planitia | Water ice as little as 2.5 cm under the surface; a tempting target for crewed landings | https://www.jpl.nasa.gov/news/nasas-treasure-map-for-water-ice-on-mars/ |
| Vastitas Borealis | Lowland ringing the north pole; Phoenix landed May 2008 and confirmed water ice; the ocean idea is a hypothesis | https://science.nasa.gov/mission/phoenix/ |
| Planum Boreum | North polar cap, about 1,000 km across, mostly water ice, with spiral troughs | https://en.wikipedia.org/wiki/Martian_polar_ice_caps |
| Terra Sirenum | Named for the Sirens; gullies; chloride (salt) deposits; strong crustal magnetism | https://en.wikipedia.org/wiki/Terra_Sirenum |
| Argyre Planitia | About 1,800 km wide; name from the Greek for silver; Galle, the "happy face" crater, on its rim | https://www.esa.int/Science_Exploration/Space_Science/Mars_Express/Ice-coated_beauty_in_Mars_Silver_Island |
| Noachis Terra | Heavily cratered highlands; the Noachian is named for it | https://en.wikipedia.org/wiki/Noachis_Terra |
| Hellas Planitia | About 2,300 km across, floor 7,152 m below datum, the lowest point on Mars | https://en.wikipedia.org/wiki/Hellas_Planitia |
| Hesperia Planum | Broad lava plain in the southern highlands; the Hesperian is named for it | https://en.wikipedia.org/wiki/Hesperia_Planum |
| Terra Cimmeria | Strong remnant magnetism; Mars Express saw the first Martian aurora above it in August 2004 | https://www.esa.int/Science_Exploration/Space_Science/Mars_Express/Mars_Express_discovers_aurorae_on_Mars |
| Planum Australe | South polar cap, permanent dry ice over water ice; Mars Polar Lander lost December 1999 | https://en.wikipedia.org/wiki/Martian_polar_ice_caps |

The three ages of Mars (Noachian, Hesperian, Amazonian) and the places they are named for: https://en.wikipedia.org/wiki/Geological_history_of_Mars

Two facts used in jokes and not in summaries: the MOXIE instrument on Perseverance made oxygen from Martian air (NASA, Mars 2020 mission pages), and A Princess of Mars, the first Barsoom story, was first published in 1912.

## Games and their sources

No BoardGameGeek data was used. Checked 2026-12-08.

| Game | Credit and year | Source |
| --- | --- | --- |
| Terraforming Mars | Jacob Fryxelius, FryxGames, 2016. The base board is the Tharsis region, without Olympus Mons | https://fryxgames.se/product/terraforming-mars/ |
| Terraforming Mars: Hellas & Elysium | Jacob Fryxelius, 2017. Hellas shows the south pole, the Hellas sea and Argyre; Elysium includes Olympus Mons | https://fryxgames.se/product/terraforming-mars-hellas-elysium/ |
| Terraforming Mars: Utopia & Cimmeria | FryxGames, 2024. Utopia Planitia and Terra Cimmeria | https://fryxgames.se/product/terraforming-mars-utopia-cimmeria/ |
| Terraforming Mars: Amazonis & Vastitas | FryxGames, 2024. Amazonis is the larger map, for 4 to 5 players; Vastitas is centered on the north pole | https://fryxgames.se/product/terraforming-mars-amazonis-vastitas/ |
| Terraforming Mars: Ares Expedition | Sydney Engelstein, Jacob Fryxelius, Nick Little, 2021 | https://strongholdgames.com/our-games/terraforming-mars-ares-expedition/ |
| On Mars | Vital Lacerda, Eagle-Gryphon Games, 2020 | https://punchboard.co.uk/on-mars-review/ |
| First Martians: Adventures on the Red Planet | Ignacy Trzewiczek, Portal Games, 2017. Cooperative, needs its app | https://nerdist.com/article/colonize-mars-in-first-martians-adventures-on-the-red-planet/ |
| Mission: Red Planet | Bruno Cathala and Bruno Faidutti, Asmodee, 2005. Zones include Syrtis Major and Valles Marineris | https://www.ultraboardgames.com/mission-red-planet/game-rules.php |
| Pocket Mars | Michał Jagodziński, Board&Dice, 2017 | https://opinionatedgamers.com/2018/03/01/pocket-mars/ |
| Martian Dice | Scott Almes, Tasty Minstrel Games, 2011. Set on Earth: you play the Martians | https://en.boardgamearena.com/gamepanel?game=martiandice |
| Martian Chess | Andrew Looney, Looney Labs. Created 1995, first published 1996 | https://www.looneylabs.com/content/martian-chess |
| Martian Fluxx | Andrew Looney, Looney Labs, 2009 | https://www.looneylabs.com/labnotes-2009-09-30 |
| Martian Rails | M. Robert Stribula, Mayfair Games, 2009. A fictional Mars | https://en.wikipedia.org/wiki/Empire_Builder_(board_game) |
| Mars Open: Tabletop Golf | Dennis Hoyle, Bellwether Games, 2018 | https://www.geeksundergrace.com/tabletop/review-mars-open-tabletop-golf/ |
| Nemesis: Lockdown | Adam Kwapiński, Awaken Realms, 2022. Stand-alone, set on Mars | https://en.wikipedia.org/wiki/Nemesis_(board_game) |
| Super Motherload | Gavan Brown and Matt Tolman, Roxley Games, 2015 | https://theplayersaid.com/2016/10/04/review-super-motherload-by-roxley/ |
| Leaving Earth | Joseph Fatula, The Lumenaris Group, 2015. Mars is one destination among several | https://www.rulespal.com/leaving-earth/rulebook |
| Space: 1889 | Frank Chadwick, Game Designers' Workshop, 1988 | https://sf-encyclopedia.com/entry/space_1889 |
| John Carter of Mars: Adventures on the Dying World of Barsoom | Modiphius Entertainment, 2019 | https://modiphius.net/en-us/blogs/press-releases-archived/john-carter-of-mars-month |

## Open points

- **Space: 1889, year.** Wikipedia's text says 1989; its infobox and the SF Encyclopedia say 1988. The page uses 1988.
- **Space: 1889 and Syrtis Major.** We could not confirm from a source we read that the game's British colony sits at Syrtis Major, so the card does not say so.
- **Olympus Mons, height.** Figures run from 21.3 to 21.9 km depending on the baseline. The card says "more than 21 km". NASA's "25 miles" figure is an outlier and is not used.
- **Isidis, size.** USGS lists 1,225 km for the plain and Wikipedia about 1,900 km for the basin, so the card gives no number.
- **Left out:** Martians: A Story of Civilization (no source could be opened), Red Rising (Mars is only one spot on the board), Mars Attacks: The Dice Game and Terraforming Mars: The Dice Game (real and checked, held in reserve).
