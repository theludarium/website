# The Game Atlas past Earth

Added 2026-12-09. On `/world/`, every stop on the trip out from Earth can be landed on: the Moon, Mars, Jupiter, Saturn, Uranus, Neptune, Venus, Mercury and the Sun. The world becomes the globe, split into real regions, and each region opens a card with the three games it "would play".

Mars came first, on 2026-12-08, and has its own notes and source tables in [MARS.md](MARS.md). This file covers how all the worlds work and the sources for the other eight.

## The rule

**The places are real. The games are real. The rankings are a joke told with a straight face.** Nobody lives on any of these worlds, so no list claims to be data, and the page says so on every world card, on every region card, and in the "And past Earth" section.

Two kinds of sentence, held to two standards:

- **Region summaries and game facts** are checked against the sources below, the same as any other page.
- **The "why" under each pick** is a joke that ties the place to the game. Any fact a joke leans on (a year, a size, a mission, what is in the game box) has to be true as well.

Also:

- No affiliate links, no prices, no per-region pages. Terraforming Mars links to its free Academy course; nothing else links out.
- **No BoardGameGeek data.** Two things we left out for that reason: the landing site names in High Frontier 4 All (the only list we found credits a BoardGameGeek file) and the territory names on the Buck Rogers board (they came from a fan's computer version). Both games are described in general terms only.
- A game may sit on more than one world's shelf. Its description changes to say what it has to do with that world.
- Games that only share a name with the world are allowed (Mercurius, Luna, Hearts and its "shooting the moon"), as long as the card says that is the link.

## How it works

| What | Where |
| --- | --- |
| One file per world: its text, regions, picks and games | `src/data/game-atlas-worlds/<id>.json` |
| Types, the list of worlds in journey order, helpers for the page | `src/lib/game-atlas-worlds.ts` |
| Which region owns a point (shared by the page and the tests) | `src/lib/game-atlas-world-geo.ts` |
| Drawing a landed world, its rings, its labels; turning a tap into a region | `src/scripts/game-atlas-world.ts` |
| The journey, landing, lifting off, the region card, the address | `src/scripts/game-atlas.ts`, `src/scripts/game-atlas-space.ts` |
| The picker, the "And past Earth" section, the styles | `src/pages/world/index.astro` |
| The dots of every world | `public/world/planets.bin`, built by `scripts/game-atlas-planets.mjs` |
| Tests | `tests/game-atlas-worlds.test.ts`, `tests/game-atlas-mars.test.ts` |

**Ways in:** the "Explore" button at each stop, tapping the world at its stop, the "Or leave Earth" picker by the country finder, the lists under the globe, and the address `/world/?w=<world>` (add `&r=<region-slug>` to open a region). Zoom out to lift off.

**Analytics:** one event, `atlas_world`, with `world`, `action` (`land`, `region` or `game`), and `from`, `region` or `game` where they apply. It replaced `atlas_mars`, which ran for one day.

### Five ways to draw a region

Every region has exactly one of these. Longitudes are east, from -180 to 180.

| Shape | In the data | Used for |
| --- | --- | --- |
| Seed points | `seeds: [[lon, lat, weight], ...]` | Rocky worlds. A point belongs to the nearest seed, after dividing the distance by the seed's weight, so a small weight keeps a region small |
| Latitude band | `band: [south, north]` | The belts and zones of the giant planets and the Sun |
| Storm | `spot: [lon, lat, halfWidth, halfHeight]` | An oval that sits on top of the bands: the Great Red Spot, Neptune's dark spots |
| Ring | `ring: [inner, outer]`, in planet radii | Saturn's and Uranus's rings, drawn around the globe and tappable |
| Glow | `halo: [inner, outer]`, in radii | The Sun's corona |

**The borders are ours and only rough.** They are not official outlines. Where a landing site belongs to a region by every account but sits outside its official outline (Apollo 15 and Mare Imbrium, Apollo 17 and Mare Serenitatis, Venera 13 and Phoebe Regio), a seed point pulls the border out to hold it. The tests keep those sites in the right region.

### To add or change something

1. Edit the world's file in `src/data/game-atlas-worlds/`. A region needs a slug, a name, a `focus` (where the globe turns to), a `zoom`, one shape, a summary of at most 330 characters, and three different picks with a reason of at most 190 characters each. Every picked game must be in the file's `games`, and every game there must be picked at least once.
2. If the card names a real landmark, add it to the `PLACES` table in `tests/game-atlas-worlds.test.ts` with its coordinates, so the border cannot drift away from it.
3. Run `npm test`. It checks that the regions cover the whole globe with no gaps, that none is too small to tap or too greedy, that rings do not overlap, and that nothing a reader sees has an em dash.
4. Add the source to the table below.

A new world also needs a stop in `src/scripts/game-atlas-space.ts`, dots in `planets.bin`, and an import in `src/lib/game-atlas-worlds.ts`.

## Drawing conventions

- **The Moon and Mercury** dots sit at true east longitude. The USGS prints Mercury's longitudes as positive west; every Mercury coordinate here is converted to east.
- **Venus** was drawn from a Magellan map whose left edge is 240 E, so its dots were a third of a turn off. `scripts/game-atlas-planets.mjs` now takes a `left` longitude per map, and `planets.bin` was rebuilt. Maxwell Montes sits at 3 E, where it belongs.
- **Jupiter's** band edges are the jet latitudes in the British Astronomical Association's table. The thin North Temperate Zone is folded into the region to its north. The Great Red Spot is drawn at its real latitude; its longitude drifts, so the one we use only matches our dot map. Oval BA drifts too and is mentioned on the South Temperate Belt card.
- **Saturn's** band edges come from BAA observer reports and the jet latitudes. The Great White Spot is a storm that comes and goes; its region is the latitude band where the 2010 storm broke out. The D and F rings are too faint and thin to tap, and the Cassini Division is mentioned on the B Ring card.
- **Uranus and Neptune** have few fixed features, so their bands are a drawing convention built from sourced numbers (the polar collar at about 45 to 50 south on Uranus, the latitudes of Neptune's Voyager storms). Neptune's storms are drawn where Voyager 2 saw them in 1989, larger than life so a finger can find them. The Great Dark Spot itself was gone by 1994. Neptune's rings are not drawn.
- **The Sun's** regions are the belts sunspots appear in, the polar crowns, the poles, the quiet equator, and the corona as a glow outside the globe. The edges are conventions.
- A region named for a small feature (Hokusai, Giordano Bruno, Anders' Earthrise) covers the ground around it. The card says what the feature is.

## Open points

- The Moon's south pole and far side cards mention missions and plans (Artemis, Chang'e) that will change. Read them again after any new landing.
- BepiColombo reached Mercury orbit in November 2026 and starts science in 2027. New names and facts will follow.
- DAVINCI's dates are in flux; the Alpha Regio card gives no date.
- If a non-BoardGameGeek source turns up for the High Frontier site list or the Buck Rogers board, those games could get sharper jokes.
- High Frontier 4 All prints no year. Wikipedia gives 2020 in one place and 2021 in another, and the publisher's page would not load. Add the year once the rulebook or the publisher confirms it.
- Solarquest's 1985 U1 space (Uranus) comes from Wikipedia's list of the board's spaces, which mixes printings. Puck was found on 30 December 1985, so the first printing cannot have it. The card says "at least one printing". A photo of the board would settle it.
- Sources disagree on the year of Uranus's northern summer solstice: 2028 (NASA's Hubble release) or 2030 (the Planetary Society). The cards say "the end of this decade" and "by 2030".
- Jupiter changes. The Great Red Spot is still a little wider than Earth but shrinking, and the belts fade and revive every few years. Read the Jupiter cards again once a year against the British Astronomical Association's notes.

## The second fact-check

After the first draft, five independent checkers went through every sentence against the sources and the open web: three for the places, two for the games. They raised 134 points (19 wrong, 13 unsupported, 102 risky wording). All were fixed in the data before launch, mostly by adding the hedge the source uses, dropping a superlative, or correcting a date. The one line left as it was is the DAVINCI plan on the Alpha Regio card, which is right today and only needs reading again later. Where a joke leaned on the wrong fact, the joke was rewritten.

## Sources by world

Checked 2026-12-09. Each row lists the pages behind that card or game. Coordinates are from the USGS Gazetteer of Planetary Nomenclature. No BoardGameGeek or Amazon page was used.

## The Moon

36 regions, 25 games. Data: `src/data/game-atlas-worlds/moon.json`.

| Region | Drawn as | Sources for the card |
| --- | --- | --- |
| Oceanus Procellarum | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Oceanus_Procellarum), [en.wikipedia.org](https://en.wikipedia.org/wiki/Luna_9), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1967-035A), [en.wikipedia.org](https://en.wikipedia.org/wiki/Chang%27e_5), [en.wikipedia.org](https://en.wikipedia.org/wiki/Reiner_Gamma) |
| Mare Imbrium | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Imbrium), [en.wikipedia.org](https://en.wikipedia.org/wiki/Luna_2), [en.wikipedia.org](https://en.wikipedia.org/wiki/Lunokhod_1), [en.wikipedia.org](https://en.wikipedia.org/wiki/Apollo_15), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/15415) |
| Mare Serenitatis | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Apollo_17), [en.wikipedia.org](https://en.wikipedia.org/wiki/Taurus%E2%80%93Littrow), [en.wikipedia.org](https://en.wikipedia.org/wiki/Lunokhod_2), [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Serenitatis), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3686) |
| Mare Tranquillitatis | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Tranquillitatis), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1965-010A), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1967-084A), [en.wikipedia.org](https://en.wikipedia.org/wiki/Sinus_Medii), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3691) |
| Sinus Medii | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Sinus_Medii), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5567) |
| Mare Crisium | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Crisium), [en.wikipedia.org](https://en.wikipedia.org/wiki/Luna_24), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=2025-010A), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/15996), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3671) |
| Mare Fecunditatis | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Luna_16), [en.wikipedia.org](https://en.wikipedia.org/wiki/Messier_(crater)), [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Fecunditatis), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3869), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5571) |
| Mare Nectaris | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Nectaris), [en.wikipedia.org](https://en.wikipedia.org/wiki/Smart_Lander_for_Investigating_Moon), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/15851), [nasa.gov](https://www.nasa.gov/missions/lro/nasas-lro-spots-japans-moon-lander/), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3683) |
| Descartes Highlands | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Apollo_16), [en.wikipedia.org](https://en.wikipedia.org/wiki/Descartes_Highlands), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/1498) |
| Fra Mauro | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Apollo_14), [en.wikipedia.org](https://en.wikipedia.org/wiki/Fra_Mauro_formation), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/2007) |
| Mare Cognitum | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Cognitum), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1964-041A), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1967-035A), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/4014), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3670) |
| Mare Nubium | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Rupes_Recta), [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Nubium), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5230), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3684) |
| Mare Humorum | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Humorum), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/2111), [en.wikipedia.org](https://en.wikipedia.org/wiki/Alphonsus_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3677) |
| Mare Frigoris | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3674), [en.wikipedia.org](https://en.wikipedia.org/wiki/Plato_(crater)), [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Frigoris), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/4757) |
| Copernicus | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Copernicus_(lunar_crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/1296) |
| Tycho | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Tycho_(lunar_crater)), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1968-001A), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/6163) |
| Clavius | seed points | [nasa.gov](https://www.nasa.gov/news-release/nasas-sofia-discovers-water-on-sunlit-surface-of-moon/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Clavius_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/1236) |
| The South Pole | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Shackleton_(crater)), [nasa.gov](https://www.nasa.gov/image-article/nasas-lro-observes-chandrayaan-3-landing-site/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Lunar_south_pole), [nasa.gov](https://www.nasa.gov/missions/lro/nasas-lro-images-intuitive-machines-odysseus-lander/), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=2009-031B) |
| The North Pole | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Peary_(crater)), [science.nasa.gov](https://science.nasa.gov/image-detail/hermite), [en.wikipedia.org](https://en.wikipedia.org/wiki/Lunar_south_pole), [en.wikipedia.org](https://en.wikipedia.org/wiki/Hermite_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/941) |
| Mare Orientale | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Orientale), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3221), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/4008), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3685) |
| South Pole-Aitken Basin | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/South_Pole%E2%80%93Aitken_basin), [en.wikipedia.org](https://en.wikipedia.org/wiki/Chang%27e_4), [en.wikipedia.org](https://en.wikipedia.org/wiki/Chang%27e_6), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/15781), [en.wikipedia.org](https://en.wikipedia.org/wiki/Von_K%C3%A1rm%C3%A1n_(lunar_crater)) |
| Apollo | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/326), [en.wikipedia.org](https://en.wikipedia.org/wiki/Apollo_(crater)), [en.wikipedia.org](https://en.wikipedia.org/wiki/Chang%27e_6), [nasa.gov](https://www.nasa.gov/centers-and-facilities/goddard/nasas-lro-spots-chinas-change-6-spacecraft-on-lunar-far-side/), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3777) |
| Mare Ingenii | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Ingenii), [en.wikipedia.org](https://en.wikipedia.org/wiki/Luna_3), [en.wikipedia.org](https://en.wikipedia.org/wiki/Van_de_Graaff_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3679) |
| Mare Moscoviense | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Moscoviense), [en.wikipedia.org](https://en.wikipedia.org/wiki/Luna_3), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/6036), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3682) |
| Tsiolkovskiy | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Tsiolkovskiy_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/6108) |
| Korolev | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Korolev_(lunar_crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3090) |
| Hertzsprung | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Hertzsprung_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/2482) |
| Mendeleev | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mendeleev_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3950), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3837) |
| Daedalus | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Daedalus_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/1381) |
| Schrödinger | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Schr%C3%B6dinger_(crater)), [sciencenews.org](https://www.sciencenews.org/article/moon-grand-canyons-lunar-rocks), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5381) |
| Mare Australe | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Australe), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3665) |
| Mare Smythii | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Smythii), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3689), [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Marginis), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3681) |
| Anders' Earthrise | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/11867), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/9340) |
| Mare Humboldtianum | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mare_Humboldtianum), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3676) |
| Giordano Bruno | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Giordano_Bruno_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/2172) |
| Birkhoff | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Birkhoff_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/753) |

| Game | Credit and year | Sources |
| --- | --- | --- |
| 1969 | Aureliano Buonfino, Andrea Crespi, Lorenzo Silva and Lorenzo Tucci Sorrentino, 2012. Board game | [opinionatedgamers.com](https://opinionatedgamers.com/2012/09/22/liga-review-of-1969-cranio-creations/) |
| 2001: A Space Odyssey: The Board Game | Phil Walker-Harding, 2025. Board game | [gamingtrend.com](https://gamingtrend.com/news/2001-a-space-odyssey-the-board-game-announced-by-maestro-media/), [dicehate.com](https://dicehate.com/newsandreviews/2001-a-space-odyssey-board-game-launch) |
| Apollo: A Game Inspired by NASA Moon Missions | Sarah Addison and Jonathan Gilmour, 2020. Cooperative dice game | [tabletopgaming.co.uk](https://www.tabletopgaming.co.uk/reviews/apollo-review/), [universityxp.com](https://www.universityxp.com/news/2020/7/28/we-now-have-an-official-nasa-board-game-based-on-actual-moon-missions) |
| Hanafuda | Traditional, from Japan. Card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Hanafuda) |
| Hearts | Traditional. Card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Hearts_(card_game)) |
| Jovian Chronicles | Marc A. Vezina, 1997. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Jovian_Chronicles) |
| Leaving Earth | Joseph Fatula, 2015. Board game | [quartertothree.com](https://www.quartertothree.com/fp/2015/12/03/13-ways-leaving-earth-is-unlike-any-other-space-game/), [gamesnightguru.com](https://gamesnightguru.com/game/leaving-earth/), [spacebiff.com](https://spacebiff.com/2017/10/09/stations/) |
| Liftoff! | Fritz Bronner, 1989. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Liftoff!) |
| Luna | Stefan Feld, 2010. Board game | [meeplemountain.com](https://www.meeplemountain.com/reviews/luna/) |
| LUNA Capital | José Ramón Palacios, 2021. Board game | [boardgamequest.com](https://www.boardgamequest.com/luna-capital-review/) |
| Lunar Rails | Mayfair Games, 2003. Board game | [nobleknight.com](https://www.nobleknight.com/P/441059694/Lunar-Rails), [tabletopgamecentral.blogspot.com](https://tabletopgamecentral.blogspot.com/2013/05/game-review-lunar-rails.html), [boardgamefreak.com](https://www.boardgamefreak.com/empirebuilder.htm), [en.wikipedia.org](https://en.wikipedia.org/wiki/Empire_Builder_(board_game)) |
| Moon | Haakon Hoel Gaarder, 2023. Card game | [sinisterfish.com](https://www.sinisterfish.com/moon/), [meeplemountain.com](https://www.meeplemountain.com/reviews/moon/) |
| Moon Adventure | Jun Sasaki, 2021. Cooperative board game | [oinkgames.com](https://oinkgames.com/en/games/analog/moon-adventure/) |
| Moon Base | Naotaka Shimamoto, 2019. Board game | [spacebiff.com](https://spacebiff.com/2019/08/22/moon-base/), [whatsericplaying.com](https://whatsericplaying.com/2019/07/29/moon-base/) |
| Moon Colony Bloodbath | Donald X. Vaccarino, 2025. Card game | [spacebiff.com](https://spacebiff.com/2025/03/06/moon-colony-bloodbath/), [spiel-des-jahres.de](https://www.spiel-des-jahres.de/en/games/moon-colony-bloodbath/) |
| Mutant Chronicles | Target Games, 1993. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mutant_Chronicles), [modiphius.net](https://modiphius.net/blogs/press-releases-archived/modiphius-kickstarts-mutant-chronicles-3rd-edition-rpg-in-3-hours) |
| Onward to Venus | Martin Wallace, 2014. Board game | [spacebiff.com](https://spacebiff.com/2015/03/04/onward-to-venus/), [islaythedragon.com](https://islaythedragon.com/featured/dr-grordbort-i-presume-a-review-of-onward-to-venus/), [elusivemeeple.com](https://elusivemeeple.com/2017/06/06/onward-to-venus-review/), [jlnelson73.wordpress.com](https://jlnelson73.wordpress.com/2015/01/13/onward-to-venus-review/) |
| Skymines | Alexander Pfister and Viktor Kobilke, 2022. Board game | [boardgamequest.com](https://www.boardgamequest.com/skymines-review/), [punchboard.co.uk](https://punchboard.co.uk/skymines-review/) |
| Solarquest | Valen Brost, 1985. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Solarquest) |
| Space: 1889 | Frank Chadwick, 1988. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Space:_1889) |
| SpaceCorp: 2025-2300 AD | John Butterfield, 2018. Board game | [gmtgames.com](https://www.gmtgames.com/p-904-spacecorp-2nd-printing.aspx), [cdn.1j1ju.com](https://cdn.1j1ju.com/medias/30/fe/00-spacecorp-rulebook.pdf), [theboardgameschronicle.com](https://theboardgameschronicle.com/2020/06/03/review-spacecorp/), [gmtgames.com](https://www.gmtgames.com/SpaceCorp/SCPlaneteersMap.pdf) |
| Tarocchini | Traditional, from Bologna. Card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Tarocchini) |
| Terraforming Mars: Colonies | Jacob Fryxelius and Jonathan Fryxelius, 2018. Board game expansion | [fryxgames.se](https://fryxgames.se/product/terraforming-mars-colonies/), [fryxgames.se](https://fryxgames.se/wp-content/uploads/2023/07/TM_COLONIES_ENG_RULESi.pdf), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list), [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)) |
| Tranquility Base | History in Action Games, 2018. Board game | [rockymountainnavy.com](https://rockymountainnavy.com/2019/08/04/its-a-space-race-ameritrash-boardgame-first-impressions-of-tranquility-base-worth2004-2018/) |
| Triplanetary | Marc W. Miller and John Harshman, 1973. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Triplanetary_(board_game)), [sjgames.com](http://www.sjgames.com/triplanetary/), [sjgames.com](http://www.sjgames.com/triplanetary/2018rules.pdf), [sjgames.com](https://www.sjgames.com/triplanetary/) |

## Mercury

17 regions, 12 games. Data: `src/data/game-atlas-worlds/mercury.json`.

| Region | Drawn as | Sources for the card |
| --- | --- | --- |
| Caloris Planitia | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/979), [science.nasa.gov](https://science.nasa.gov/mercury/facts/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Caloris_Planitia), [en.wikipedia.org](https://en.wikipedia.org/wiki/Pantheon_Fossae) |
| Borealis Planitia | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/SearchResults?Target=14_Mercury), [en.wikipedia.org](https://en.wikipedia.org/wiki/Borealis_Planitia), [jhuapl.edu](https://www.jhuapl.edu/news/news-releases/160506-messenger-first-global-topographic-model-mercury), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/823) |
| North Polar Craters | seed points | [jhuapl.edu](https://www.jhuapl.edu/PressRelease/121129), [science.nasa.gov](https://science.nasa.gov/photojournal/in-prokofievs-shadow/), [jhuapl.edu](https://www.jhuapl.edu/PressRelease/141015), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/15025), [en.wikipedia.org](https://en.wikipedia.org/wiki/Tolkien_(crater)) |
| Hokusai | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Hokusai_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/14644) |
| Rachmaninoff | seed points | [jhuapl.edu](https://www.jhuapl.edu/news/news-releases/160506-messenger-first-global-topographic-model-mercury), [en.wikipedia.org](https://en.wikipedia.org/wiki/Rachmaninoff_(crater)), [science.nasa.gov](https://science.nasa.gov/mission/messenger/), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/14653), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/15724) |
| Apārangi Planitia | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/15556) |
| Raditladi | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Raditladi_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/14387) |
| Suisei Planitia | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5750), [science.nasa.gov](https://science.nasa.gov/mission/messenger/), [en.wikipedia.org](https://en.wikipedia.org/wiki/MESSENGER), [en.wikipedia.org](https://en.wikipedia.org/wiki/Suisei_Planitia) |
| Tir Planitia | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Tir_Planitia), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/6025) |
| Tolstoj | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Tolstoj_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/6052) |
| Beethoven | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Beethoven_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/660) |
| Kuiper | seed points | [science.nasa.gov](https://science.nasa.gov/photojournal/kuiper-crater/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Kuiper_(Mercurian_crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3140), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/2584), [en.wikipedia.org](https://en.wikipedia.org/wiki/Hun_Kal_(crater)) |
| The Weird Terrain | seed points | [science.nasa.gov](https://science.nasa.gov/photojournal/weird-terrain-at-the-antipode-of-caloris/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Geology_of_Mercury), [planetary.org](https://www.planetary.org/articles/3004), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/979) |
| Debussy | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Debussy_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/14647) |
| Rembrandt | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Rembrandt_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/15133), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/14563) |
| Discovery Rupes | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Discovery_Rupes), [science.nasa.gov](https://science.nasa.gov/mercury/facts/), [science.nasa.gov](https://science.nasa.gov/photojournal/the-incredible-shrinking-mercury/), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Page/Categories), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/1548) |
| Chao Meng-Fu | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Chao_Meng-Fu_(crater)), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/1140) |

| Game | Credit and year | Sources |
| --- | --- | --- |
| Buck Rogers: Battle for the 25th Century | Jeff Grubb, 1988. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Buck_Rogers_%E2%80%93_Battle_for_the_25th_Century), [en.wikipedia.org](https://en.wikipedia.org/wiki/Buck_Rogers_XXVC), [sf-encyclopedia.com](https://sf-encyclopedia.com/entry/buck_rogers_xxvc), [raw.githubusercontent.com](https://raw.githubusercontent.com/markerikson/BuckRogers/master/Engine/GameMap.cs) |
| High Frontier 4 All | Phil Eklund. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/High_Frontier_(board_game)) |
| Jovian Chronicles | Marc A. Vezina, 1997. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Jovian_Chronicles) |
| Leaving Earth | Joseph Fatula, 2015. Board game | [quartertothree.com](https://www.quartertothree.com/fp/2015/12/03/13-ways-leaving-earth-is-unlike-any-other-space-game/), [gamesnightguru.com](https://gamesnightguru.com/game/leaving-earth/), [spacebiff.com](https://spacebiff.com/2017/10/09/stations/) |
| Mercurius | Łukasz Woźniak, 2012. Board game | [board-game-rules.com](https://board-game-rules.com/boardgames/mercurius/) |
| Mutant Chronicles | Target Games, 1993. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mutant_Chronicles), [modiphius.net](https://modiphius.net/blogs/press-releases-archived/modiphius-kickstarts-mutant-chronicles-3rd-edition-rpg-in-3-hours) |
| Onward to Venus | Martin Wallace, 2014. Board game | [spacebiff.com](https://spacebiff.com/2015/03/04/onward-to-venus/), [islaythedragon.com](https://islaythedragon.com/featured/dr-grordbort-i-presume-a-review-of-onward-to-venus/), [elusivemeeple.com](https://elusivemeeple.com/2017/06/06/onward-to-venus-review/), [jlnelson73.wordpress.com](https://jlnelson73.wordpress.com/2015/01/13/onward-to-venus-review/) |
| Rocket Age | Ken Spencer, 2013. Roleplaying game | [whynotgames.com](https://www.whynotgames.com/rocket-age.html), [geeknative.com](https://www.geeknative.com/44811/blasted-martian-skies-review-rocket-age-blood-red-mars/), [writeups.letsyouandhimfight.com](https://writeups.letsyouandhimfight.com/hostile-v/rocket-age/), [blog.homoeoteleuton.com](https://blog.homoeoteleuton.com/thursday-review-rocket-age/) |
| Solarquest | Valen Brost, 1985. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Solarquest) |
| Space: 1889 | Frank Chadwick, 1988. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Space:_1889) |
| Transhuman Space | David L. Pulver, 2002. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Transhuman_Space), [sjgames.com](http://www.sjgames.com/transhuman/deepbeyond/), [sjgames.com](https://www.sjgames.com/gurps/transhuman/inthewell/) |
| Triplanetary | Marc W. Miller and John Harshman, 1973. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Triplanetary_(board_game)), [sjgames.com](http://www.sjgames.com/triplanetary/), [sjgames.com](http://www.sjgames.com/triplanetary/2018rules.pdf), [sjgames.com](https://www.sjgames.com/triplanetary/) |

## Venus

21 regions, 16 games. Data: `src/data/game-atlas-worlds/venus.json`.

| Region | Drawn as | Sources for the card |
| --- | --- | --- |
| Maxwell Montes | seed points | [science.nasa.gov](https://science.nasa.gov/photojournal/venus-maxwell-montes-and-cleopatra-crater/), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Page/Categories), [en.wikipedia.org](https://en.wikipedia.org/wiki/Maxwell_Montes), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3766), [science.nasa.gov](https://science.nasa.gov/venus/venus-facts/) |
| Lakshmi Planum | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Lakshmi_Planum), [en.wikipedia.org](https://en.wikipedia.org/wiki/Maxwell_Montes), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5264), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/1267), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Page/Categories) |
| Fortuna Tessera | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Page/Categories), [science.nasa.gov](https://science.nasa.gov/photojournal/venus-maxwell-montes-and-cleopatra-crater/), [jpl.nasa.gov](https://www.jpl.nasa.gov/images/pia00316-looking-westward-across-the-fortuna-tessera-right-member-of-a-synthetic-stereo-pair/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Alpha_Regio), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/SearchResults?Target=15_Venus) |
| Snegurochka Planitia | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5608), [usgs.gov](https://www.usgs.gov/maps/geologic-map-snegurochka-planitia-quadrangle-v-1-venus), [science.nasa.gov](https://science.nasa.gov/venus/venus-facts/) |
| Sedna Planitia | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Sedna_Planitia), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5404), [en.wikipedia.org](https://en.wikipedia.org/wiki/Venus), [en.wikipedia.org](https://en.wikipedia.org/wiki/Sif_Mons), [science.nasa.gov](https://science.nasa.gov/photojournal/magellans-perspective-view-of-sedna-planitia-45-n-350-e/) |
| Guinevere Planitia | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/2273), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Page/Categories), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/SearchResults?Target=15_Venus), [en.wikipedia.org](https://en.wikipedia.org/wiki/Guinevere_Planitia), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5447) |
| Eistla Regio | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Eistla_Regio), [en.wikipedia.org](https://en.wikipedia.org/wiki/Gula_Mons), [en.wikipedia.org](https://en.wikipedia.org/wiki/Sif_Mons), [jpl.nasa.gov](https://www.jpl.nasa.gov/news/ongoing-venus-volcanic-activity-discovered-with-nasas-magellan-data), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/1747) |
| Kanykey Planitia | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/2921), [en.wikipedia.org](https://en.wikipedia.org/wiki/Venera_7) |
| Beta Regio | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Beta_Regio), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Page/Categories), [en.wikipedia.org](https://en.wikipedia.org/wiki/Venera_9), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/721) |
| Phoebe Regio | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Phoebe_Regio), [en.wikipedia.org](https://en.wikipedia.org/wiki/Venera_13), [en.wikipedia.org](https://en.wikipedia.org/wiki/Venera_14), [planetary.org](https://www.planetary.org/articles/every-picture-from-venus-surface-ever), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/4705) |
| Atla Regio | seed points | [jpl.nasa.gov](https://www.jpl.nasa.gov/news/nasas-magellan-data-reveals-volcanic-activity-on-venus), [en.wikipedia.org](https://en.wikipedia.org/wiki/Maat_Mons), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/456) |
| Rusalka Planitia | seed points | [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5233), [en.wikipedia.org](https://en.wikipedia.org/wiki/Vega_1), [en.wikipedia.org](https://en.wikipedia.org/wiki/Vega_2), [en.wikipedia.org](https://en.wikipedia.org/wiki/Vega_program) |
| Baltis Vallis | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Baltis_Vallis), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Page/Categories), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/584), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/447) |
| Niobe Planitia | seed points | [usgs.gov](https://www.usgs.gov/maps/geologic-map-niobe-planitia-quadrangle-v-23-venus), [jpl.nasa.gov](https://www.jpl.nasa.gov/news/ongoing-venus-volcanic-activity-discovered-with-nasas-magellan-data), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/SearchResults?Target=15_Venus), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/4303) |
| Aphrodite Terra | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Aphrodite_Terra), [science.nasa.gov](https://science.nasa.gov/venus/venus-facts/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Ovda_Regio), [science.nasa.gov](https://science.nasa.gov/photojournal/magellans-perspective-view-of-ovda-regio-0-n-129-e/), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/317) |
| Artemis Corona | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Artemis_Corona), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/SearchResults?Target=15_Venus), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Page/Categories), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/401) |
| Alpha Regio | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Alpha_Regio), [science.nasa.gov](https://science.nasa.gov/mission/davinci/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Venus), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/203) |
| Lavinia Planitia | seed points | [usgs.gov](https://www.usgs.gov/maps/geologic-map-lavinia-planitia-quadrangle-v-55-venus), [science.nasa.gov](https://science.nasa.gov/resource/the-crater-farm/), [jpl.nasa.gov](https://www.jpl.nasa.gov/images/pia00103-venus-3-d-perspective-view-of-lavinia-planitia/), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5334), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/1401) |
| Lada Terra | seed points | [en.wikipedia.org](https://en.wikipedia.org/wiki/Lada_Terra), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/3222) |
| Themis Regio | seed points | [usgs.gov](https://www.usgs.gov/maps/geologic-map-themis-regio-quadrangle-v-53-venus), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/4588), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/5961) |
| Imdr Regio | seed points | [jpl.nasa.gov](https://www.jpl.nasa.gov/news/nasa-funded-research-suggests-venus-is-geologically-alive), [esa.int](https://www.esa.int/Science_Exploration/Space_Science/Venus_Express/Venus_is_alive_geologically_speaking), [en.wikipedia.org](https://en.wikipedia.org/wiki/Idunn_Mons), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/2653), [planetarynames.wr.usgs.gov](https://planetarynames.wr.usgs.gov/Feature/2676) |

| Game | Credit and year | Sources |
| --- | --- | --- |
| Buck Rogers: Battle for the 25th Century | Jeff Grubb, 1988. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Buck_Rogers_%E2%80%93_Battle_for_the_25th_Century), [en.wikipedia.org](https://en.wikipedia.org/wiki/Buck_Rogers_XXVC), [sf-encyclopedia.com](https://sf-encyclopedia.com/entry/buck_rogers_xxvc), [raw.githubusercontent.com](https://raw.githubusercontent.com/markerikson/BuckRogers/master/Engine/GameMap.cs) |
| Eclipse Phase | Rob Boyle, 2009. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Eclipse_Phase), [eclipsephase.com](https://eclipsephase.com/2012/09/24/rimward-street-date-october-3rd-2012/), [nobleknight.com](https://www.nobleknight.com/P/2147479773/Rimward), [shutupinternet.wordpress.com](https://shutupinternet.wordpress.com/2011/11/01/eclipse-phase-sunward/) |
| High Frontier 4 All | Phil Eklund. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/High_Frontier_(board_game)) |
| Jovian Chronicles | Marc A. Vezina, 1997. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Jovian_Chronicles) |
| Leaving Earth | Joseph Fatula, 2015. Board game | [quartertothree.com](https://www.quartertothree.com/fp/2015/12/03/13-ways-leaving-earth-is-unlike-any-other-space-game/), [gamesnightguru.com](https://gamesnightguru.com/game/leaving-earth/), [spacebiff.com](https://spacebiff.com/2017/10/09/stations/) |
| Merchant of Venus | Richard Hamblen, 1988. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Merchant_of_Venus) |
| Mutant Chronicles | Target Games, 1993. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Mutant_Chronicles), [modiphius.net](https://modiphius.net/blogs/press-releases-archived/modiphius-kickstarts-mutant-chronicles-3rd-edition-rpg-in-3-hours) |
| Onward to Venus | Martin Wallace, 2014. Board game | [spacebiff.com](https://spacebiff.com/2015/03/04/onward-to-venus/), [islaythedragon.com](https://islaythedragon.com/featured/dr-grordbort-i-presume-a-review-of-onward-to-venus/), [elusivemeeple.com](https://elusivemeeple.com/2017/06/06/onward-to-venus-review/), [jlnelson73.wordpress.com](https://jlnelson73.wordpress.com/2015/01/13/onward-to-venus-review/) |
| Rocket Age | Ken Spencer, 2013. Roleplaying game | [whynotgames.com](https://www.whynotgames.com/rocket-age.html), [geeknative.com](https://www.geeknative.com/44811/blasted-martian-skies-review-rocket-age-blood-red-mars/), [writeups.letsyouandhimfight.com](https://writeups.letsyouandhimfight.com/hostile-v/rocket-age/), [blog.homoeoteleuton.com](https://blog.homoeoteleuton.com/thursday-review-rocket-age/) |
| Solarquest | Valen Brost, 1985. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Solarquest) |
| Space: 1889 | Frank Chadwick, 1988. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Space:_1889) |
| Terraforming Mars: Venus Next | Jacob Fryxelius, 2017. Board game expansion | [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)), [thekindgm.com](https://thekindgm.com/2025/09/19/boardgame-briefs-terraforming-mars-expansions/), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list), [fryxgames.se](https://fryxgames.se/wp-content/uploads/2023/07/TM_COLONIES_ENG_RULESi.pdf) |
| Transhuman Space | David L. Pulver, 2002. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Transhuman_Space), [sjgames.com](http://www.sjgames.com/transhuman/deepbeyond/), [sjgames.com](https://www.sjgames.com/gurps/transhuman/inthewell/) |
| Triplanetary | Marc W. Miller and John Harshman, 1973. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Triplanetary_(board_game)), [sjgames.com](http://www.sjgames.com/triplanetary/), [sjgames.com](http://www.sjgames.com/triplanetary/2018rules.pdf), [sjgames.com](https://www.sjgames.com/triplanetary/) |
| Venus Needs Men! | John Velonis, 2006. Board game | [nobleknight.com](https://www.nobleknight.com/P/2147459883/Venus-Needs-Men), [easttennesseegamers.wordpress.com](https://easttennesseegamers.wordpress.com/2011/08/12/venus-needs-men/) |
| Xtronaut: The Game of Solar System Exploration | Dante Lauretta, 2016. Board game | [meeplemountain.com](https://www.meeplemountain.com/reviews/xtronaut-game-solar-system-exploration/), [xtronaut.com](https://xtronaut.com/) |

## Jupiter

12 regions, 16 games. Data: `src/data/game-atlas-worlds/jupiter.json`.

| Region | Drawn as | Sources for the card |
| --- | --- | --- |
| North Polar Region | latitude band 48 to 90 | [science.nasa.gov](https://science.nasa.gov/photojournal/cyclones-encircle-jupiters-north-pole), [science.nasa.gov](https://science.nasa.gov/jupiter/jupiter-facts/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Atmosphere_of_Jupiter) |
| North North Temperate Region | latitude band 31.1 to 48 | [britastro.org](https://britastro.org/jupiter/reference/jup_jets/Jetstreams-list-for-website.pdf) |
| North Temperate Belt | latitude band 23.7 to 31.1 | [britastro.org](https://britastro.org/jupiter/reference/jup_jets/Jetstreams-list-for-website.pdf), [en.wikipedia.org](https://en.wikipedia.org/wiki/Atmosphere_of_Jupiter), [britastro.org](https://britastro.org/section_information_/jupiter-section-overview/baa-guide-to-jupiter), [ar5iv.labs.arxiv.org](https://ar5iv.labs.arxiv.org/html/1907.01822) |
| North Tropical Zone | latitude band 17.0 to 23.7 | [britastro.org](https://britastro.org/jupiter/reference/jup_jets/Jetstreams-list-for-website.pdf), [en.wikipedia.org](https://en.wikipedia.org/wiki/Atmosphere_of_Jupiter), [planetary.org](https://www.planetary.org/articles/0924-towards-a-jupiter-weather-forecast) |
| North Equatorial Belt | latitude band 7.2 to 17.0 | [planetary.org](https://www.planetary.org/articles/0924-towards-a-jupiter-weather-forecast), [en.wikipedia.org](https://en.wikipedia.org/wiki/Atmosphere_of_Jupiter), [britastro.org](https://britastro.org/jupiter/reference/jup_jets/Jetstreams-list-for-website.pdf), [science.nasa.gov](https://science.nasa.gov/mission/galileo-jupiter-atmospheric-probe/), [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-monitors-changing-weather-and-seasons-at-jupiter-and-uranus/) |
| Equatorial Zone | latitude band -7.2 to 7.2 | [planetary.org](https://www.planetary.org/articles/0924-towards-a-jupiter-weather-forecast), [en.wikipedia.org](https://en.wikipedia.org/wiki/Atmosphere_of_Jupiter), [science.nasa.gov](https://science.nasa.gov/jupiter/jupiter-facts/), [britastro.org](https://britastro.org/jupiter/reference/jup_jets/Jetstreams-list-for-website.pdf) |
| South Equatorial Belt | latitude band -19.5 to -7.2 | [en.wikipedia.org](https://en.wikipedia.org/wiki/Atmosphere_of_Jupiter), [planetary.org](https://www.planetary.org/articles/0924-towards-a-jupiter-weather-forecast), [britastro.org](https://britastro.org/jupiter/reference/jup_jets/Jetstreams-list-for-website.pdf) |
| Great Red Spot | storm on top of the bands | [en.wikipedia.org](https://en.wikipedia.org/wiki/Great_Red_Spot), [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-monitors-changing-weather-and-seasons-at-jupiter-and-uranus/) |
| South Tropical Zone | latitude band -26.5 to -19.5 | [en.wikipedia.org](https://en.wikipedia.org/wiki/Atmosphere_of_Jupiter), [britastro.org](https://britastro.org/jupiter/reference/jup_jets/Jetstreams-list-for-website.pdf) |
| South Temperate Belt | latitude band -32.3 to -26.5 | [en.wikipedia.org](https://en.wikipedia.org/wiki/Atmosphere_of_Jupiter), [britastro.org](https://britastro.org/jupiter/reference/jup_jets/Jetstreams-list-for-website.pdf), [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-snaps-baby-pictures-of-jupiters-red-spot-jr/) |
| Shoemaker-Levy 9 Impact Sites | latitude band -48 to -32.3 | [science.nasa.gov](https://science.nasa.gov/solar-system/comets/p-shoemaker-levy-9/), [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-image-of-large-comet-impact-on-jupiter), [en.wikipedia.org](https://en.wikipedia.org/wiki/Comet_Shoemaker%E2%80%93Levy_9) |
| South Polar Region | latitude band -90 to -48 | [science.nasa.gov](https://science.nasa.gov/jupiter/jupiter-facts/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Atmosphere_of_Jupiter) |

| Game | Credit and year | Sources |
| --- | --- | --- |
| 2001: A Space Odyssey: The Board Game | Phil Walker-Harding, 2025. Board game | [gamingtrend.com](https://gamingtrend.com/news/2001-a-space-odyssey-the-board-game-announced-by-maestro-media/), [dicehate.com](https://dicehate.com/newsandreviews/2001-a-space-odyssey-board-game-launch) |
| Callisto | Reiner Knizia, 2009. Abstract game | [sahmreviews.com](http://www.sahmreviews.com/2018/10/thrift-treasure-callisto.html) |
| Galileo Project | Adrien Hesling, 2022. Board game | [sorryweare.fr](https://sorryweare.fr/en/game/galileo-project-en/), [meeplemountain.com](https://www.meeplemountain.com/reviews/galileo-project/) |
| Ganymede | Hope S. Hwang, 2018. Board game | [en.1jour-1jeu.com](https://en.1jour-1jeu.com/table-game/2018-ganymede), [cdn.1j1ju.com](https://cdn.1j1ju.com/medias/7e/7a/9a-ganymede-rulebook.pdf), [en.gigamic.com](https://en.gigamic.com/gateway-games/1228-ganymede.html), [geekdad.com](https://geekdad.com/2019/02/ganymede-ready-for-launch/) |
| High Frontier 4 All | Phil Eklund. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/High_Frontier_(board_game)) |
| Jovian Chronicles | Marc A. Vezina, 1997. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Jovian_Chronicles) |
| Jupiter Rescue | Mark Major, 2014. Cooperative board game | [icv2.com](https://icv2.com/articles/games/view/27617/twilight-creations-sf-cthulhu-board-games), [coopboardgames.com](https://coopboardgames.com/cooperative-board-game-reviews/jupiter-rescue-review/) |
| Leaving Earth: Outer Planets | Joseph Fatula, 2016. Board game expansion | [tekeli.li](https://tekeli.li/leaving-earth/Leaving%20Earth%20Outer%20Planets%20-%20rules.pdf), [nobleknight.com](https://www.nobleknight.com/P/2147668133/Leaving-Earth---Outer-Planets) |
| Solarquest | Valen Brost, 1985. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Solarquest) |
| SpaceCorp: 2025-2300 AD | John Butterfield, 2018. Board game | [gmtgames.com](https://www.gmtgames.com/p-904-spacecorp-2nd-printing.aspx), [cdn.1j1ju.com](https://cdn.1j1ju.com/medias/30/fe/00-spacecorp-rulebook.pdf), [theboardgameschronicle.com](https://theboardgameschronicle.com/2020/06/03/review-spacecorp/), [gmtgames.com](https://www.gmtgames.com/SpaceCorp/SCPlaneteersMap.pdf) |
| Terraforming Mars | Jacob Fryxelius, 2016. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list) |
| Terraforming Mars: Colonies | Jacob Fryxelius and Jonathan Fryxelius, 2018. Board game expansion | [fryxgames.se](https://fryxgames.se/product/terraforming-mars-colonies/), [fryxgames.se](https://fryxgames.se/wp-content/uploads/2023/07/TM_COLONIES_ENG_RULESi.pdf), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list), [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)) |
| The Artemis Project | Daryl Chow and Daniel Rocchi, 2019. Board game | [tabletopbellhop.com](https://tabletopbellhop.com/game-reviews/artemis-project/), [zatu.com](https://zatu.com/the-artemis-project-review/), [en.1jour-1jeu.com](https://en.1jour-1jeu.com/table-game/2020-the-artemis-project) |
| The Crew: The Quest for Planet Nine | Thomas Sing, 2019. Cooperative card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/The_Crew_(card_game)), [64ouncegames.com](https://www.64ouncegames.com/pages/the-crew-log-book) |
| The Expanse Board Game | Geoff Engelstein, 2017. Board game | [wizkids.com](https://wizkids.com/posters/repository/wizkids/TheExpanse-RulesWEB.pdf), [en.wikipedia.org](https://en.wikipedia.org/wiki/The_Expanse_(novel_series)), [gamingtrend.com](https://gamingtrend.com/reviews/twilight-of-the-galaxy-the-expanse-board-game/), [rockymountainnavy.com](https://rockymountainnavy.com/2019/01/20/revisiting-the-expanse-board-game-wizkids-2017-remember-to-check-doors-and-corners/) |
| Triplanetary | Marc W. Miller and John Harshman, 1973. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Triplanetary_(board_game)), [sjgames.com](http://www.sjgames.com/triplanetary/), [sjgames.com](http://www.sjgames.com/triplanetary/2018rules.pdf), [sjgames.com](https://www.sjgames.com/triplanetary/) |

## Saturn

10 regions, 14 games. Data: `src/data/game-atlas-worlds/saturn.json`.

| Region | Drawn as | Sources for the card |
| --- | --- | --- |
| North Polar Hexagon | latitude band 61.3 to 90 | [en.wikipedia.org](https://en.wikipedia.org/wiki/Saturn%27s_hexagon), [science.nasa.gov](https://science.nasa.gov/saturn/facts/), [jpl.nasa.gov](https://www.jpl.nasa.gov/news/cassini-images-bizarre-hexagon-on-saturn/), [jpl.nasa.gov](https://www.jpl.nasa.gov/images/pia14944-the-rose/) |
| Great White Spot | latitude band 27.8 to 61.3 | [science.nasa.gov](https://science.nasa.gov/photojournal/spotting-saturns-northern-storm), [jpl.nasa.gov](https://www.jpl.nasa.gov/images/pia14905-chronicling-saturns-northern-storm/), [science.nasa.gov](https://science.nasa.gov/photojournal/first-chapter-of-the-northern-storm/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Great_White_Spot) |
| North Equatorial Belt | latitude band 13.9 to 27.8 | [britastro.org](https://britastro.org/wp-content/uploads/default/files/1995-96%2520JBAA%2520125-4%2520McKim%5B1%5D.pdf), [britastro.org](https://britastro.org/wp-content/uploads/default/files/JBAA_124-3_McKim.pdf), [en.wikipedia.org](https://en.wikipedia.org/wiki/Saturn) |
| Equatorial Zone | latitude band -11.4 to 13.9 | [science.nasa.gov](https://science.nasa.gov/saturn/facts/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Saturn), [jpl.nasa.gov](https://www.jpl.nasa.gov/news/cassini-spacecraft-makes-its-final-approach-to-saturn/), [britastro.org](https://britastro.org/wp-content/uploads/default/files/JBAA_124-3_McKim.pdf), [en.wikipedia.org](https://en.wikipedia.org/wiki/Great_White_Spot) |
| South Equatorial Belt | latitude band -25.5 to -11.4 | [britastro.org](https://britastro.org/wp-content/uploads/sites/JBAA%20128-2%20McKim%20Saturn%202004.pdf), [britastro.org](https://britastro.org/wp-content/uploads/default/files/1995-96%2520JBAA%2520125-4%2520McKim%5B1%5D.pdf) |
| Storm Alley | latitude band -61.3 to -25.5 | [science.nasa.gov](https://science.nasa.gov/photojournal/the-dragon-storm), [jpl.nasa.gov](https://www.jpl.nasa.gov/images/pia08410-hissing-storm/), [ar5iv.labs.arxiv.org](https://ar5iv.labs.arxiv.org/html/1907.01822) |
| South Polar Vortex | latitude band -90 to -61.3 | [jpl.nasa.gov](https://www.jpl.nasa.gov/news/nasa-sees-into-the-eye-of-a-monster-storm-on-saturn/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Saturn%27s_hexagon), [britastro.org](https://britastro.org/wp-content/uploads/sites/JBAA%20128-2%20McKim%20Saturn%202004.pdf) |
| C Ring | ring 1.239 to 1.526 radii | [en.wikipedia.org](https://en.wikipedia.org/wiki/Rings_of_Saturn), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html) |
| B Ring | ring 1.526 to 1.95 radii | [en.wikipedia.org](https://en.wikipedia.org/wiki/Rings_of_Saturn), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html), [science.nasa.gov](https://science.nasa.gov/saturn/facts/) |
| A Ring | ring 2.03 to 2.27 radii | [en.wikipedia.org](https://en.wikipedia.org/wiki/Rings_of_Saturn), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html) |

| Game | Credit and year | Sources |
| --- | --- | --- |
| Dark Moon | Evan Derrick, 2015. Board game | [tabletopia.com](https://tabletopia.com/games/dark-moon), [nobleknight.com](https://www.nobleknight.com/P/2147591538/Dark-Moon) |
| High Frontier 4 All | Phil Eklund. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/High_Frontier_(board_game)) |
| Leaving Earth: Outer Planets | Joseph Fatula, 2016. Board game expansion | [tekeli.li](https://tekeli.li/leaving-earth/Leaving%20Earth%20Outer%20Planets%20-%20rules.pdf), [nobleknight.com](https://www.nobleknight.com/P/2147668133/Leaving-Earth---Outer-Planets) |
| Saturn | Werner Falkhof, 1997. Dexterity game | [nobleknight.com](https://www.nobleknight.com/P/2147933470/Saturn) |
| Solarquest | Valen Brost, 1985. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Solarquest) |
| SpaceCorp: 2025-2300 AD | John Butterfield, 2018. Board game | [gmtgames.com](https://www.gmtgames.com/p-904-spacecorp-2nd-printing.aspx), [cdn.1j1ju.com](https://cdn.1j1ju.com/medias/30/fe/00-spacecorp-rulebook.pdf), [theboardgameschronicle.com](https://theboardgameschronicle.com/2020/06/03/review-spacecorp/), [gmtgames.com](https://www.gmtgames.com/SpaceCorp/SCPlaneteersMap.pdf) |
| Terraforming Mars | Jacob Fryxelius, 2016. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list) |
| Terraforming Mars: Colonies | Jacob Fryxelius and Jonathan Fryxelius, 2018. Board game expansion | [fryxgames.se](https://fryxgames.se/product/terraforming-mars-colonies/), [fryxgames.se](https://fryxgames.se/wp-content/uploads/2023/07/TM_COLONIES_ENG_RULESi.pdf), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list), [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)) |
| The Crew: The Quest for Planet Nine | Thomas Sing, 2019. Cooperative card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/The_Crew_(card_game)), [64ouncegames.com](https://www.64ouncegames.com/pages/the-crew-log-book) |
| The Expanse Board Game | Geoff Engelstein, 2017. Board game | [wizkids.com](https://wizkids.com/posters/repository/wizkids/TheExpanse-RulesWEB.pdf), [en.wikipedia.org](https://en.wikipedia.org/wiki/The_Expanse_(novel_series)), [gamingtrend.com](https://gamingtrend.com/reviews/twilight-of-the-galaxy-the-expanse-board-game/), [rockymountainnavy.com](https://rockymountainnavy.com/2019/01/20/revisiting-the-expanse-board-game-wizkids-2017-remember-to-check-doors-and-corners/) |
| The Expanse Roleplaying Game | Steve Kenson, 2019. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/The_Expanse_(novel_series)), [blackgate.com](https://www.blackgate.com/2021/10/17/roleplaying-in-the-world-of-the-expanse/), [greenronin.com](https://greenronin.com/blog/2019/02/04/the-expanse-starting-points/) |
| Titan (1980) | Jason B. McAllister and David A. Trampier, 1980. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Titan_(board_game)) |
| Titan (2021) | Matthieu Podevin, 2021. Board game | [en.1jour-1jeu.com](https://en.1jour-1jeu.com/table-game/2021-titan), [gamefound.com](https://gamefound.com/en/projects/holygrailgames/titan) |
| Transhuman Space | David L. Pulver, 2002. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Transhuman_Space), [sjgames.com](http://www.sjgames.com/transhuman/deepbeyond/), [sjgames.com](https://www.sjgames.com/gurps/transhuman/inthewell/) |

## Uranus

7 regions, 13 games. Data: `src/data/game-atlas-worlds/uranus.json`.

| Region | Drawn as | Sources for the card |
| --- | --- | --- |
| North Polar Cap | latitude band 45 to 90 | [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-monitors-changing-weather-and-seasons-at-jupiter-and-uranus/), [jpl.nasa.gov](https://www.jpl.nasa.gov/news/nasa-scientists-make-first-observation-of-a-polar-cyclone-on-uranus/), [arxiv.org](https://arxiv.org/abs/1501.01309), [en.wikipedia.org](https://en.wikipedia.org/wiki/Uranus), [en.wikipedia.org](https://en.wikipedia.org/wiki/Climate_of_Uranus) |
| Northern Mid-Latitudes | latitude band 20 to 45 | [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-monitors-changing-weather-and-seasons-at-jupiter-and-uranus/), [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-discovers-dark-cloud-in-the-atmosphere-of-uranus), [en.wikipedia.org](https://en.wikipedia.org/wiki/Climate_of_Uranus), [news.berkeley.edu](https://news.berkeley.edu/2014/11/12/amateur-professional-astronomers-alike-thrilled-by-extreme-storms-on-uranus/), [arxiv.org](https://arxiv.org/abs/1501.01309) |
| Equatorial Region | latitude band -20 to 20 | [science.nasa.gov](https://science.nasa.gov/uranus/facts/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Climate_of_Uranus) |
| Southern Mid-Latitudes | latitude band -45 to -20 | [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-discovers-dark-cloud-in-the-atmosphere-of-uranus), [en.wikipedia.org](https://en.wikipedia.org/wiki/Climate_of_Uranus), [news.berkeley.edu](https://news.berkeley.edu/2014/11/12/amateur-professional-astronomers-alike-thrilled-by-extreme-storms-on-uranus/), [arxiv.org](https://arxiv.org/abs/1501.01309) |
| South Polar Collar | latitude band -50 to -45 | [en.wikipedia.org](https://en.wikipedia.org/wiki/Climate_of_Uranus) |
| South Polar Cap | latitude band -90 to -50 | [en.wikipedia.org](https://en.wikipedia.org/wiki/Uranus), [en.wikipedia.org](https://en.wikipedia.org/wiki/Climate_of_Uranus), [jpl.nasa.gov](https://www.jpl.nasa.gov/news/nasa-scientists-make-first-observation-of-a-polar-cyclone-on-uranus/) |
| The Rings | ring 1.6 to 2.05 radii | [en.wikipedia.org](https://en.wikipedia.org/wiki/Rings_of_Uranus), [science.nasa.gov](https://science.nasa.gov/uranus/facts/), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/planetary/factsheet/uranringfact.html), [en.wikipedia.org](https://en.wikipedia.org/wiki/Uranus) |

| Game | Credit and year | Sources |
| --- | --- | --- |
| Council of Verona | Michael Eskue, 2013. Card game | [paulowengames.blogspot.com](http://paulowengames.blogspot.com/2013/11/latest-micro-game-addition-council-of.html), [geekdad.com](https://geekdad.com/2014/08/council-of-verona/), [fathergeek.com](https://fathergeek.com/council-of-verona/), [meeplemountain.com](https://www.meeplemountain.com/reviews/council-of-verona/) |
| High Frontier 4 All | Phil Eklund. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/High_Frontier_(board_game)) |
| Leaving Earth: Outer Planets | Joseph Fatula, 2016. Board game expansion | [tekeli.li](https://tekeli.li/leaving-earth/Leaving%20Earth%20Outer%20Planets%20-%20rules.pdf), [nobleknight.com](https://www.nobleknight.com/P/2147668133/Leaving-Earth---Outer-Planets) |
| SETI: Search for Extraterrestrial Intelligence | Tomáš Holek, 2024. Board game | [czechgames.com](https://czechgames.com/en/seti/), [meeplemountain.com](https://www.meeplemountain.com/reviews/seti-search-for-extraterrestrial-intelligence/), [rulespal.com](https://www.rulespal.com/seti/rulebook) |
| Shakespeare | Hervé Rigal, 2015. Board game | [opinionatedgamers.com](https://opinionatedgamers.com/2015/10/03/essen-2015-preview-shakespeare-by-herve-rigal-and-ystari-games/) |
| Solarquest | Valen Brost, 1985. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Solarquest) |
| SpaceCorp: 2025-2300 AD | John Butterfield, 2018. Board game | [gmtgames.com](https://www.gmtgames.com/p-904-spacecorp-2nd-printing.aspx), [cdn.1j1ju.com](https://cdn.1j1ju.com/medias/30/fe/00-spacecorp-rulebook.pdf), [theboardgameschronicle.com](https://theboardgameschronicle.com/2020/06/03/review-spacecorp/), [gmtgames.com](https://www.gmtgames.com/SpaceCorp/SCPlaneteersMap.pdf) |
| Terraforming Mars | Jacob Fryxelius, 2016. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list) |
| Terraforming Mars: Colonies | Jacob Fryxelius and Jonathan Fryxelius, 2018. Board game expansion | [fryxgames.se](https://fryxgames.se/product/terraforming-mars-colonies/), [fryxgames.se](https://fryxgames.se/wp-content/uploads/2023/07/TM_COLONIES_ENG_RULESi.pdf), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list), [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)) |
| The Crew: The Quest for Planet Nine | Thomas Sing, 2019. Cooperative card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/The_Crew_(card_game)), [64ouncegames.com](https://www.64ouncegames.com/pages/the-crew-log-book) |
| The Resistance: Avalon | Don Eskridge, 2012. Card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/The_Resistance_(game)) |
| Titania | Rüdiger Dorn, 2010. Board game | [hall9000.de](https://www.hall9000.de/html/spiel/titania) |
| Uranus! | Ellie Dix, 2021. Cooperative board game | [thedarkimp.com](https://www.thedarkimp.com/games/uranus/), [thedarkimp.com](https://www.thedarkimp.com/product/uranus/), [thedarkimp.com](https://www.thedarkimp.com/blog/2021/01/25/video-uranus-preview/) |

## Neptune

8 regions, 12 games. Data: `src/data/game-atlas-worlds/neptune.json`.

| Region | Drawn as | Sources for the card |
| --- | --- | --- |
| North Polar Region | latitude band 50 to 90 | [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-tracks-the-lifecycle-of-giant-storms-on-neptune/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Great_Dark_Spot), [en.wikipedia.org](https://en.wikipedia.org/wiki/Neptune) |
| Northern Mid-Latitudes | latitude band 15 to 50 | [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-tracks-the-lifecycle-of-giant-storms-on-neptune/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Great_Dark_Spot), [en.wikipedia.org](https://en.wikipedia.org/wiki/Neptune) |
| Equatorial Region | latitude band -15 to 15 | [en.wikipedia.org](https://en.wikipedia.org/wiki/Neptune), [science.nasa.gov](https://science.nasa.gov/neptune/neptune-facts/) |
| Great Dark Spot | storm on top of the bands | [en.wikipedia.org](https://en.wikipedia.org/wiki/Great_Dark_Spot), [science.nasa.gov](https://science.nasa.gov/photojournal/neptune-changes-in-great-dark-spot), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/imgcat/html/object_page/vg2_1131435.html), [en.wikipedia.org](https://en.wikipedia.org/wiki/Neptune) |
| Southern Mid-Latitudes | latitude band -50 to -15 | [science.nasa.gov](https://science.nasa.gov/missions/hubble/hubble-confirms-new-dark-spot-on-neptune/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Great_Dark_Spot) |
| The Scooter | storm on top of the bands | [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/imgcat/html/object_page/vg2_1132604.html), [nssdc.gsfc.nasa.gov](https://nssdc.gsfc.nasa.gov/imgcat/html/object_page/vg2_1130449.html), [en.wikipedia.org](https://en.wikipedia.org/wiki/Neptune), [science.nasa.gov](https://science.nasa.gov/photojournal/neptune-scooter) |
| Dark Spot 2 | storm on top of the bands | [en.wikipedia.org](https://en.wikipedia.org/wiki/Small_Dark_Spot), [science.nasa.gov](https://science.nasa.gov/photojournal/neptune-great-dark-spot-and-scooter), [en.wikipedia.org](https://en.wikipedia.org/wiki/Neptune) |
| South Polar Region | latitude band -90 to -50 | [en.wikipedia.org](https://en.wikipedia.org/wiki/Neptune) |

| Game | Credit and year | Sources |
| --- | --- | --- |
| Destination: Neptune | Ian Brody, 2014. Board game | [geekdad.com](https://geekdad.com/2014/06/destination-neptune/), [daysofknights.com](https://www.daysofknights.com/catalog/board__card_games-strategy_games/destination_neptune/1322183), [nobleknight.com](https://www.nobleknight.com/P/2147918183/Destination---Neptune-Kickstarter-Edition) |
| High Frontier 4 All | Phil Eklund. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/High_Frontier_(board_game)) |
| Leaving Earth: Outer Planets | Joseph Fatula, 2016. Board game expansion | [tekeli.li](https://tekeli.li/leaving-earth/Leaving%20Earth%20Outer%20Planets%20-%20rules.pdf), [nobleknight.com](https://www.nobleknight.com/P/2147668133/Leaving-Earth---Outer-Planets) |
| Neptun | Dirk Henn, 2014. Board game | [soloable.games](https://soloable.games/neptun-review/), [gesellschaftsspiele.spielen.de](https://gesellschaftsspiele.spielen.de/alle-brettspiele/neptun/) |
| Poseidon | Helmut Ohley and Lonny Orgler, 2010. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/18XX) |
| Poseidon's Kingdom | Fraser Lamont and Gordon Lamont, 2011. Board game | [boardgame.de](https://boardgame.de/reviews/posking.htm) |
| Proteus | Francis K. Lalumiere, 2001. Dice game | [sjgames.com](http://www.sjgames.com/proteus/) |
| SETI: Search for Extraterrestrial Intelligence | Tomáš Holek, 2024. Board game | [czechgames.com](https://czechgames.com/en/seti/), [meeplemountain.com](https://www.meeplemountain.com/reviews/seti-search-for-extraterrestrial-intelligence/), [rulespal.com](https://www.rulespal.com/seti/rulebook) |
| Solarquest | Valen Brost, 1985. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Solarquest) |
| SpaceCorp: 2025-2300 AD | John Butterfield, 2018. Board game | [gmtgames.com](https://www.gmtgames.com/p-904-spacecorp-2nd-printing.aspx), [cdn.1j1ju.com](https://cdn.1j1ju.com/medias/30/fe/00-spacecorp-rulebook.pdf), [theboardgameschronicle.com](https://theboardgameschronicle.com/2020/06/03/review-spacecorp/), [gmtgames.com](https://www.gmtgames.com/SpaceCorp/SCPlaneteersMap.pdf) |
| Terraforming Mars: Colonies | Jacob Fryxelius and Jonathan Fryxelius, 2018. Board game expansion | [fryxgames.se](https://fryxgames.se/product/terraforming-mars-colonies/), [fryxgames.se](https://fryxgames.se/wp-content/uploads/2023/07/TM_COLONIES_ENG_RULESi.pdf), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list), [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)) |
| The Crew: The Quest for Planet Nine | Thomas Sing, 2019. Cooperative card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/The_Crew_(card_game)), [64ouncegames.com](https://www.64ouncegames.com/pages/the-crew-log-book) |

## The Sun

8 regions, 12 games. Data: `src/data/game-atlas-worlds/sun.json`.

| Region | Drawn as | Sources for the card |
| --- | --- | --- |
| The Corona | glow outside the globe 1.0 to 1.45 radii | [science.nasa.gov](https://science.nasa.gov/sun/facts/), [nasa.gov](https://www.nasa.gov/solar-system/nasa-enters-the-solar-atmosphere-for-the-first-time-bringing-new-discoveries/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Parker_Solar_Probe) |
| North Polar Region | latitude band 70 to 90 | [spaceweather.gov](https://www.spaceweather.gov/phenomena/coronal-holes), [esa.int](https://www.esa.int/Science_Exploration/Space_Science/Ulysses_overview), [science.nasa.gov](https://science.nasa.gov/sun/facts/), [esa.int](https://www.esa.int/Science_Exploration/Space_Science/Solar_Orbiter/Solar_Orbiter_gets_world-first_views_of_the_Sun_s_poles), [ar5iv.labs.arxiv.org](https://ar5iv.labs.arxiv.org/html/1402.4989) |
| Northern Polar Crown | latitude band 45 to 70 | [ar5iv.labs.arxiv.org](https://ar5iv.labs.arxiv.org/html/1402.4989), [en.wikipedia.org](https://en.wikipedia.org/wiki/Solar_prominence) |
| Northern Sunspot Belt | latitude band 7 to 45 | [solarscience.msfc.nasa.gov](https://solarscience.msfc.nasa.gov/SunspotCycle.shtml), [en.wikipedia.org](https://en.wikipedia.org/wiki/Sp%C3%B6rer%27s_law), [en.wikipedia.org](https://en.wikipedia.org/wiki/Edward_Walter_Maunder), [en.wikipedia.org](https://en.wikipedia.org/wiki/Sunspot) |
| The Equator | latitude band -7 to 7 | [science.nasa.gov](https://science.nasa.gov/sun/facts/), [en.wikipedia.org](https://en.wikipedia.org/wiki/Sp%C3%B6rer%27s_law), [en.wikipedia.org](https://en.wikipedia.org/wiki/Solar_rotation) |
| Southern Sunspot Belt | latitude band -45 to -7 | [en.wikipedia.org](https://en.wikipedia.org/wiki/Solar_cycle), [en.wikipedia.org](https://en.wikipedia.org/wiki/Solar_cycle_25), [science.nasa.gov](https://science.nasa.gov/science-research/heliophysics/nasa-noaa-sun-reaches-maximum-phase-in-11-year-solar-cycle/), [britastro.org](https://britastro.org/journal_contents_ite/the-five-greatest-sunspot-groups), [en.wikipedia.org](https://en.wikipedia.org/wiki/Sp%C3%B6rer%27s_law) |
| Southern Polar Crown | latitude band -70 to -45 | [ar5iv.labs.arxiv.org](https://ar5iv.labs.arxiv.org/html/1402.4989), [en.wikipedia.org](https://en.wikipedia.org/wiki/Solar_prominence) |
| South Polar Region | latitude band -90 to -70 | [esa.int](https://www.esa.int/Science_Exploration/Space_Science/Solar_Orbiter/Solar_Orbiter_gets_world-first_views_of_the_Sun_s_poles), [esa.int](https://www.esa.int/Science_Exploration/Space_Science/Ulysses_overview), [en.wikipedia.org](https://en.wikipedia.org/wiki/Ulysses_(spacecraft)), [ar5iv.labs.arxiv.org](https://ar5iv.labs.arxiv.org/html/1402.4989) |

| Game | Credit and year | Sources |
| --- | --- | --- |
| Beyond the Sun | Dennis K. Chan, 2020. Board game | [boardgamequest.com](https://www.boardgamequest.com/beyond-the-sun-review/) |
| Eclipse Phase | Rob Boyle, 2009. Roleplaying game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Eclipse_Phase), [eclipsephase.com](https://eclipsephase.com/2012/09/24/rimward-street-date-october-3rd-2012/), [nobleknight.com](https://www.nobleknight.com/P/2147479773/Rimward), [shutupinternet.wordpress.com](https://shutupinternet.wordpress.com/2011/11/01/eclipse-phase-sunward/) |
| Hanafuda | Traditional, from Japan. Card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Hanafuda) |
| Helios | Matthias Prinz and Martin Kallenborn, 2014. Board game | [opinionatedgamers.com](https://opinionatedgamers.com/2014/06/30/dale-yu-review-of-helios/) |
| Moon Adventure | Jun Sasaki, 2021. Cooperative board game | [oinkgames.com](https://oinkgames.com/en/games/analog/moon-adventure/) |
| Photosynthesis | Hjalmar Hach, 2017. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Photosynthesis_(board_game)) |
| Ra | Reiner Knizia, 1999. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Ra_(board_game)) |
| Sol: Last Days of a Star | Ryan Spangler and Sean Spangler, 2017. Board game | [geekdad.com](https://geekdad.com/2017/08/sol-last-days-of-a-star/), [elephantlaboratories.com](http://elephantlaboratories.com/sol) |
| Solar Storm | Ayden Lowther, 2020. Cooperative card game | [zatu.com](https://zatu.com/en-us/blogs/reviews/solar-storm-review), [whodaresrolls.com](https://whodaresrolls.com/solar-storm-review/), [thegameshelf.blogspot.com](http://thegameshelf.blogspot.com/2019/09/solarstorm.html) |
| Tarocchini | Traditional, from Bologna. Card game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Tarocchini) |
| Terraforming Mars | Jacob Fryxelius, 2016. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Terraforming_Mars_(board_game)), [ssimeonoff.github.io](https://ssimeonoff.github.io/cards-list) |
| Triplanetary | Marc W. Miller and John Harshman, 1973. Board game | [en.wikipedia.org](https://en.wikipedia.org/wiki/Triplanetary_(board_game)), [sjgames.com](http://www.sjgames.com/triplanetary/), [sjgames.com](http://www.sjgames.com/triplanetary/2018rules.pdf), [sjgames.com](https://www.sjgames.com/triplanetary/) |
