// Workshop formats and prices for the corporate services. Levi chose the middle price
// level on 2026-11-28 (revenue-ops/drafts/corporate-option-sheet.md, level B): the same
// three prices for team workshops and game theory workshops. Shown as "from" prices.
// Both lists use the same format names as Cube as a Service (src/lib/cube-as-a-service.ts), from Levi's
// 2026-12-11 brief. Rename them in both files together.
export type WorkshopFormat = {
  name: string;
  length: string;
  group: string;
  price: string;
  what: string;
};

export const TEAM_WORKSHOP_FORMATS: WorkshopFormat[] = [
  {
    name: 'Strategy Session',
    length: '90 minutes',
    group: 'Up to 12 people',
    price: 'From $900',
    what: 'One game, one skill (such as clear instructions or shared decisions), and a short debrief.',
  },
  {
    name: 'Half-Day Strategy Lab',
    length: '3.5 hours',
    group: 'Up to 20 people',
    price: 'From $2,500',
    what: 'Two or three games, a debrief after each, and one page of takeaways for the manager.',
  },
  {
    name: 'Full-Day Program',
    length: '6 hours',
    group: 'Up to 30 people',
    price: 'From $4,800',
    what: 'A full arc of games and team debriefs, a written summary, and a 30-minute follow-up call.',
  },
];

export const GAME_THEORY_WORKSHOP_FORMATS: WorkshopFormat[] = [
  {
    name: 'Strategy Session',
    length: '90 minutes',
    group: 'Up to 16 people',
    price: 'From $900',
    what: 'One module, such as Map the game or Cooperate or defect, a debrief, and the cheat sheet for everyone.',
  },
  {
    name: 'Half-Day Strategy Lab',
    length: '3.5 hours',
    group: 'Up to 24 people',
    price: 'From $2,500',
    what: 'Three modules and debriefs, then your team maps a real decision it is facing.',
  },
  {
    name: 'Full-Day Program',
    length: '6 hours',
    group: 'Up to 30 people',
    price: 'From $4,800',
    what: 'Five or six modules, team worksheets on real decisions, a written summary, and a 30-minute follow-up call.',
  },
];

/** The line under every format table. */
export const WORKSHOP_TERMS =
  'Run at your office in the Indianapolis area, with every game and handout included. Outside central Indiana, we quote travel separately.';
