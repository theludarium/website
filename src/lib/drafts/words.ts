// Words for the Cube drafts engine: the sentences a player and a host read for a seat, the staging
// summary and notes, and the pairing notes. Display only: nothing here decides anything. Pure.
// Spec: docs/drafts/SPEC.md; ENGINE.md section 10.
//
// Player text speaks to the player and never names another player or shows anyone's ballot. Host text
// names the player in the third person and may say what avoid marks did. A tie lost on avoid marks
// reads to the player exactly like a tie lost on the draw, so a player never learns that marks settled
// it (decision 60). Names come from the Names maps and fall back to the id.
import type {
  CubeId,
  LineupBy,
  Miss,
  Names,
  PairingNote,
  PlayerId,
  ReasonFacts,
  ReasonText,
  SeatRow,
  StageNote,
  StagingTotals,
} from './types.ts';

// ---------- small pieces ----------

/** The claim of a forced-avoid seat, told the same way to the player and the host. */
const NO_SEATING_DOES_BETTER = 'No seat plan for the Cubes that run could keep everyone off Cubes they marked';
/** Why a seat at a marked Cube carries no claim: the input or a table's Cube changed after the staging. */
const CHANGED = 'The seat plan was made before the latest changes.';
/** How the lineup was chosen when no ballot ranked a Cube: a one-table seat and the no-ballots note. */
const NOBODY_RANKED = 'Nobody ranked a Cube, so the Cubes that run came from avoid marks and the draw.';

/** A Cube's name, or its id when the map has no name for it (an empty name counts as none). */
const cubeName = (names: Names, id: CubeId): string => names.cubes.get(id) || id;

/** A player's name, or their id when the map has no name for them (an empty name counts as none). */
const playerName = (names: Names, id: PlayerId): string => names.players.get(id) || id;

/** "1 Cube", "2 Cubes". */
const howMany = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "A", "A and B", "A, B and C". Empty for an empty list. */
function list(items: readonly string[]): string {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Sentences joined with one space, empty ones left out. */
const sentences = (...parts: string[]): string => parts.filter((part) => part !== '').join(' ');

/** "first", "second", "third", then "4th", "5th" and on: "21st", "22nd", "23rd", "111th". A place in line can reach 120. */
export function ordinal(n: number): string {
  if (n === 1) return 'first';
  if (n === 2) return 'second';
  if (n === 3) return 'third';
  const tens = Math.abs(n) % 100;
  const ones = Math.abs(n) % 10;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  if (ones === 1) return `${n}st`;
  if (ones === 2) return `${n}nd`;
  if (ones === 3) return `${n}rd`;
  return `${n}th`;
}

/** "an" before 8th and 11th, else "a" (ENGINE.md section 10; ranks stop at 12, the Cube limit). */
const article = (n: number): string => (n === 8 || n === 11 ? 'an' : 'a');

// ---------- seats ----------

/** One sentence for a ranked Cube the player did not get. Empty for a kind this version does not know. */
function missText(miss: Miss, names: Names, forHost: boolean): string {
  const cube = cubeName(names, miss.cubeId);
  switch (miss.why) {
    case 'not-running':
      if (miss.by === 'host') return `The host chose the Cubes, and ${cube} is not one of them.`;
      if (miss.by === 'draw' || miss.by === 'avoids') {
        // One player sentence for both ways a tie is settled; only the host reads which it was.
        if (!forHost) return `${cube} tied for a pod and lost the tiebreak.`;
        if (miss.by === 'draw') return `${cube} tied for a pod and lost the draw.`;
        return `${cube} tied for a pod and lost the tie on avoid marks.`;
      }
      return `${cube} did not get enough votes to run.`;
    case 'full': {
      // Locked and featured players held every seat there before the passes began.
      if (miss.lostTo === 'locks') return `${cube} filled with players the host placed there.`;
      if (miss.lostTo === 'earlier-pass') return `${cube} filled with players who ranked it higher.`;
      if (miss.lostTo === 'priority') return `${cube} filled with players who had priority.`;
      const open = howMany(miss.open ?? 0, 'open seat', 'open seats');
      const wanted = howMany(miss.wanted ?? 0, 'player', 'players');
      return `${cube} had ${open} for ${wanted}, and the draw went to others.`;
    }
    case 'held':
      return `The last seats at ${cube} were held for players who could not sit anywhere else.`;
  }
  return '';
}

/** With one table, how its Cube was chosen. Empty for a value this version does not know. */
function onlyTableWhy(cube: string, lineupBy: LineupBy): string {
  switch (lineupBy) {
    case 'vote':
      return `${cube} won the vote for the only pod.`;
    case 'tie':
      return `${cube} tied for the only pod and won the tiebreak.`;
    case 'host':
      return `The host chose ${cube} for the only pod.`;
    case 'no-ballots':
      return NOBODY_RANKED;
  }
  return '';
}

/**
 * The sentences for one seat: the player's, in the second person, and the host's, in the third.
 * facts: the tables running, the players seated, and how the Cubes that run were chosen. The sentences
 * say pod, ranking and seat plan, the words the pages use; `facts.players` is no longer read.
 */
export function reasonText(row: SeatRow, names: Names, facts: ReasonFacts): ReasonText {
  const cube = cubeName(names, row.cubeId);
  const name = playerName(names, row.playerId);
  const reason = row.reason;
  const misses = (forHost: boolean): string[] => reason.misses.map((miss) => missText(miss, names, forHost));
  const markedYou = `You are at ${cube}, a Cube you marked to avoid.`;
  const markedHost = `${name} is at ${cube}, a Cube ${name} marked to avoid.`;
  switch (reason.code) {
    case 'featured':
      return {
        player: `The host featured you at pod 1 with ${cube}.`,
        host: `${name} is featured at pod 1 with ${cube}.`,
      };
    case 'locked':
      return {
        player: `The host placed you at ${cube}.`,
        host: `${name} is placed at ${cube}.`,
      };
    case 'first-choice':
      return {
        player: `You got your first choice, ${cube}.`,
        host: `${name} got a first choice, ${cube}.`,
      };
    case 'later-choice': {
      const nth = ordinal(reason.rank);
      return {
        player: sentences(`You got your ${nth} choice, ${cube}.`, ...misses(false)),
        host: sentences(`${name} got ${article(reason.rank)} ${nth} choice, ${cube}.`, ...misses(true)),
      };
    }
    case 'unranked': {
      // Said only when the ballot ran out before the tables did.
      const short = reason.ranked > 0 && reason.ranked < facts.tables;
      const only = howMany(reason.ranked, 'Cube', 'Cubes');
      return {
        player: sentences(`You are at ${cube}, a Cube you did not rank.`, short ? `You ranked only ${only}.` : '', ...misses(false)),
        host: sentences(`${name} is at ${cube}, a Cube ${name} did not rank.`, short ? `${name} ranked only ${only}.` : '', ...misses(true)),
      };
    }
    case 'no-ranking':
      return {
        player: `You ranked no Cubes, so you took an open seat at ${cube}.`,
        host: `${name} ranked no Cubes and took an open seat at ${cube}.`,
      };
    case 'no-ballot':
      return {
        player: `You sent no ranking, so you took an open seat at ${cube}.`,
        host: `${name} sent no ranking and took an open seat at ${cube}.`,
      };
    case 'forced-avoid':
      return {
        player: `${markedYou} ${NO_SEATING_DOES_BETTER}, and other players were ahead of you in line.`,
        // The place in line alone, with no count beside it: a count goes out of date after a removal, a late seat
        // or an edit, and then read "16 of 15". A reason with no place in line says nothing about the line.
        host: reason.line === null ? `${markedHost} ${NO_SEATING_DOES_BETTER}.` : `${markedHost} ${NO_SEATING_DOES_BETTER}; ${name} was ${ordinal(reason.line)} in line.`,
      };
    case 'avoids-all-running': {
      if (facts.tables === 1) {
        // The Cube they marked is the only one running, so say how it came to run.
        const why = onlyTableWhy(cube, facts.lineupBy);
        return { player: sentences(markedYou, why), host: sentences(markedHost, why) };
      }
      return {
        player: `You are at ${cube}. You marked every Cube that runs to avoid.`,
        host: `${name} is at ${cube}. ${name} marked every Cube that runs to avoid.`,
      };
    }
    case 'host-moved':
      return {
        player: `The host moved you to ${cube}.`,
        host: `${name} was moved to ${cube} by hand.`,
      };
    case 'host-seated':
      return {
        player: `The host seated you at ${cube}.`,
        host: `${name} was seated at ${cube} by hand.`,
      };
    case 'avoided-after-change':
      return { player: `${markedYou} ${CHANGED}`, host: `${markedHost} ${CHANGED}` };
  }
  // A code this version does not know: a plain sentence that is still true.
  return { player: `You are at ${cube}.`, host: `${name} is at ${cube}.` };
}

// ---------- the staging ----------

/** The one-line summary of a seating: who got which choice, then the avoided seats when there are any. */
export function summaryText(totals: StagingTotals): string {
  const groups = [`${totals.first} of ${totals.players} players got their first choice`];
  if (totals.second > 0) groups.push(`${totals.second} their second`);
  if (totals.third > 0) groups.push(`${totals.third} a later choice`);
  if (totals.unranked > 0) groups.push(`${totals.unranked} a Cube they did not rank`);
  const nothing = totals.noRanking + totals.noBallot;
  if (nothing > 0) groups.push(`${nothing} ranked nothing`);
  if (totals.avoided <= 0) return `${list(groups)}.`;
  // fewestAvoided is the fewest for the Cubes at these tables, so this claims nothing about other lineups.
  const fewest = totals.avoided === totals.fewestAvoided ? ', the fewest these pods allow' : '';
  return `${list(groups)}. ${totals.avoided} ${totals.avoided === 1 ? 'sits' : 'sit'} at a Cube they marked to avoid${fewest}.`;
}

/** One staging note as a sentence for the host. Empty for a code this version does not know. */
export function noteText(note: StageNote, names: Names): string {
  const players = list(note.players.map((id) => playerName(names, id)));
  const cubes = list(note.cubes.map((id) => cubeName(names, id)));
  const one = note.players.length === 1;
  switch (note.code) {
    case 'small-pod':
      return `Only ${note.counts[0]} players, so one small pod.`;
    case 'pod-large':
      return `A pod has ${note.counts[0]} players, more than the usual 10.`;
    case 'too-few-cubes':
      return `The room wants ${note.counts[0]} pods, but each pod needs its own Cube, so the pods are larger.`;
    case 'count-edge': {
      // counts: tables now, with one player fewer, with one more. Each sentence only when that count differs.
      const [now, fewer, more] = note.counts;
      return sentences(
        fewer === now ? '' : `One player fewer would make ${howMany(fewer, 'pod', 'pods')}.`,
        more === now ? '' : `One more player would make ${howMany(more, 'pod', 'pods')}.`,
      );
    }
    case 'avoids-everything':
      return `${players} marked every Cube to avoid. Those marks are set aside.`;
    case 'avoids-all-but-one':
      return `${players} marked every Cube but one to avoid.`;
    case 'no-ballots':
      return NOBODY_RANKED;
    case 'lineup-by-draw':
      return `A draw settled a tie between ${cubes}. You can pick the Cube slate by hand.`;
    case 'presets-took-lineup':
      return `Featured and placed players fix the Cube at every pod (${cubes}), so the vote did not pick any Cube.`;
    case 'sizes-moved-for-avoids':
      return `Pod sizes moved from the plan so fewer players sit at Cubes they avoid (${cubes}).`;
    case 'sizes-moved-for-locks':
      return `Pod sizes moved from the plan to fit placed players (${cubes}).`;
    case 'forced-avoid':
      return `${players} ${one ? 'sits' : 'sit'} at a Cube they marked to avoid. No seat plan with these Cubes does better.`;
    case 'lock-on-avoided':
      return `${players} ${one ? 'is' : 'are'} placed at a Cube they marked to avoid.`;
    case 'fewer-avoids-lineup': {
      // `cubes`: the Cubes it would add, then the ones it would drop. `counts`: how many it adds, avoided
      // seats now and with it, first choices now and with it.
      const [added, avoidedNow, avoidedWith, firstNow, firstWith] = note.counts;
      const named = note.cubes.map((id) => cubeName(names, id));
      return (
        `With ${list(named.slice(0, added))} in place of ${list(named.slice(added))}, ` +
        `${howMany(avoidedWith, 'player', 'players')} would sit at a Cube they marked to avoid (${avoidedNow} now) ` +
        `and ${firstWith} would get their first choice (${firstNow} now). You can switch to that slate.`
      );
    }
  }
  return '';
}

// ---------- pairings ----------

/** One pairing note as a sentence the host can read out. Empty for a kind this version does not know. */
export function pairingNoteText(note: PairingNote, names: Names): string {
  switch (note.kind) {
    case 'bye': {
      const player = playerName(names, note.player);
      switch (note.why) {
        case 'first-round':
          return `${player} has the bye, chosen by the draw.`;
        case 'lowest':
          return `${player} has the bye as the lowest-ranked player without one.`;
        case 'moved-up':
          return `${player} has the bye. Giving it to a lower-ranked player would have meant a rematch.`;
        case 'second-bye':
          return `${player} has a second bye. Every other player already had one or cannot take one.`;
        case 'host':
          return `The host gave ${player} the bye.`;
      }
      return `${player} has the bye.`;
    }
    case 'rematch': {
      // times: how often the two met before this round, so 1 is their second meeting.
      const pair = `${playerName(names, note.a)} and ${playerName(names, note.b)}`;
      return note.times > 1 ? `${pair} meet for the ${ordinal(note.times + 1)} time.` : `${pair} meet again.`;
    }
    case 'search-cut':
      return 'This pod is large, so the pairing search stopped early. The pairing keeps the rules but may not be the best one.';
  }
  return '';
}
