// Everything The Ludarium sells as a service. The /services/ hub and the
// Services menu in the header both read this list, so a new service (coaching,
// for example) is one new entry here plus its own page.
export type Service = {
  href: string;
  name: string;
  /** Short line for the header menu. */
  menuLine: string;
  /** Who it is for, shown above the name on the hub. */
  audience: string;
  blurb: string;
  cta: string;
};

export const SERVICES: Service[] = [
  {
    href: '/corporate-events/',
    name: 'For Teams',
    menuLine: 'Leadership and team training through tabletop games.',
    audience: 'For HR and L&D leaders',
    blurb:
      'Hands-on workshops where your people practice communication, decisions, and leadership at the table, then connect it straight back to their work. Run at your office.',
    cta: 'Plan your team’s workshop',
  },
  {
    href: '/game-theory-workshops/',
    name: 'Game Theory Workshops',
    menuLine: 'Strategy, negotiation, and incentives, practiced at the table.',
    audience: 'For leaders and teams',
    blurb:
      'Your people play short, sharp games, then map the real decisions in front of them the same way: who the players are, what each wants, and the move that wins for everyone. Run at your office.',
    cta: 'Plan your strategy workshop',
  },
  {
    href: '/cube-design-studio/',
    name: 'Cube Design Studio',
    menuLine: 'One-on-one coaching to design or redesign your Cube.',
    audience: 'For Cube owners and curators',
    blurb:
      'Three video sessions with an experienced Cube Designer: your Cube’s identity, an archetype for every color pair, and a card-by-card review, with written deliverables after each one.',
    cta: 'See Cube Design Studio',
  },
  {
    href: '/cube-as-a-service/',
    name: 'Cube as a Service',
    menuLine: 'A weekly Cube night your game store owns.',
    audience: 'For game stores',
    blurb:
      'We help your store choose its Cube and format, train your own staff to host, invite the first players, and launch a weekly Magic: The Gathering Cube night. Start with the free course and the profit calculator.',
    cta: 'See Cube as a Service',
  },
];
