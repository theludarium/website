# Game Atlas intro articles: writer's guide

Every game on The Game Atlas links to an introduction. When the game has no Academy course or how-to article yet, we write one: `src/content/articles/how-to-play-<slug>.md`. Model it on `src/content/articles/how-to-play-backgammon.md` (read it first), shorter: 1,000 to 1,600 words.

## Accuracy comes first

- Check every rule against at least one solid source before writing it: Pagat (pagat.com) for card games, the publisher's own rules PDF for published games, a national federation's rules for chess-family and mancala games, or a well-sourced encyclopedia page. Prefer WebFetch on a known site over web search.
- Where the game has many house rules or regional versions (mahjong, rummy, UNO stacking, Monopoly Free Parking), teach the standard or most common version, say which one, and name the common variations plainly as variations.
- Never invent a history fact, a date, a statistic, or a quote. If you cannot confirm it, leave it out.
- No first-person play stories ("at our table", "I once"). We did not play these games for this article.
- Do not compare the game to another game's mechanics unless the comparison is exact and true.

## House style

- No em dashes anywhere. Plain words, short sentences. Warm, smart, a little playful. Never gatekeepy.
- Never say "non-gamers". No prices.
- Affiliate links: exactly one Amazon link (tag `cubecommonw0a-20`), on the first mention of the gear or game in "What you need": the deck, board, set or box the reader needs to play. Use an ASIN already on the site, or find one by web search restricted to amazon.com. Never open Amazon pages. Prefer the specific item (a Spanish deck for a Spanish-deck game, a mancala board for a mancala game); a standard deck covers games stripped from one. The morning Amazon check picks up new links from main on its own.
- Bold the key terms the first time they appear.
- Sentence-case headings phrased as the question a searcher asks: "How do you set up a carrom board?"

## Structure

1. Opening paragraph: what the game is and why people love it, in four or five sentences.
2. **The quick answer:** one bolded paragraph that teaches the whole game in miniature.
3. What you need to play.
4. Setup.
5. How a turn works.
6. Scoring and how to win.
7. Common variations (only real ones).
8. Tips for your first game (four to six short bullets, beginner level, true for the standard rules).
9. **Where the world plays it:** one short section linking the Atlas country pages that rank it, as `[Japan](/world/japan/)`, and The Game Atlas itself (`/world/`). Use only the countries you are given.
10. Sources: a short bulleted list of the rule sources you used, with links.

## Frontmatter

```yaml
---
title: "How to Play <Game>: Rules, Setup, and <one more hook>"
seoTitle: "How to Play <Game>: Rules and Setup"   # under 60 characters
description: "150 to 160 characters exactly, counted. Plain, specific, no em dashes."
pubDate: 2026-11-30
category: How to Play
tags: ["how to play <game>", "<game> rules", "..."]
games: ["<slug>"]
draft: false
---
```

Count the description length with a script before saving; it must be 150 to 160 characters or the build fails.
