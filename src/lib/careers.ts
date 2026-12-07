// Open positions at The Ludarium. /careers/ lists them and /careers/[slug]/ shows
// each one, with JobPosting structured data so job search engines can find it.
// To open a role, add an entry. To close one, set `open: false` (its page stays up
// and says the role is closed) or delete the entry.
//
// No pay figures on these pages (Levi, 2026-12-07). Each role says how pay works in
// words; the numbers live in the Corporate Workshops sales plan ("How each workshop's
// price splits") and are shared on the first call. tests/apply.test.ts guards this.
//
// Applications come through the form on each position's page, which posts to
// functions/api/apply.ts. That Function emails the application (and the resume)
// to Levi and adds the applicant to Kit. Nothing is stored on the site.
// This file has no imports on purpose: the Function reads it too.

export const CAREERS_EMAIL = 'hello@theludarium.com';

/**
 * Kit form "Careers: Job applications" (10297268). The Function posts the
 * applicant's first name, last name and email to it, and nothing else. In Kit the
 * form confirms people at once (no double opt-in email), and rule 5751284 tags
 * them `job-applicant` (26999456) and starts the sequence "Careers: Job
 * applications" (3003235): email 1 at once (we received your application), email 2
 * a day later (the four letters, one-click join). Applicants join no letter unless
 * they click. Setup and wording: docs/newsletter/careers-emails.md.
 */
export const KIT_APPLICATIONS = {
  action: 'https://app.kit.com/forms/10297268/subscriptions',
};

export type Position = {
  slug: string;
  title: string;
  /** One line for the card on /careers/ and the meta description's lead. */
  summary: string;
  /** Meta description, about 120 to 160 characters. */
  description: string;
  team: string;
  location: string;
  /** Shown as a chip, e.g. "Independent contractor". */
  type: string;
  /** Short pay line for the chips. How pay works, never a figure. */
  payLine: string;
  datePosted: string;
  open: boolean;
  intro: string[];
  duties: { lead: string; text: string }[];
  fit: string[];
  niceToHave?: string;
  /** How pay works, in words. No figures. */
  pay: { lead: string; text: string }[];
  howItWorks: { lead: string; text: string }[];
  /** What we ask on the first call. Shown under the form so people can think ahead. */
  questions: string[];
  /** What happens after the application. */
  nextSteps: string;
};

export const POSITIONS: Position[] = [
  {
    slug: 'workshop-leader',
    title: 'Workshop Leader',
    summary: 'Help build our team workshops, then lead them. We find and book the clients. You run the room.',
    description:
      'The Ludarium is hiring a founding Workshop Leader in Indianapolis: help build our team and game theory workshops, then lead them at client offices.',
    team: 'Workshops',
    location: 'Indianapolis, Indiana',
    type: 'Independent contractor',
    payLine: 'Flat fee per workshop',
    datePosted: '2026-12-07',
    open: true,
    intro: [
      'The Ludarium runs workshops where a team practices the hard parts of working together at a game table, then takes what it learned straight back to work. There are two programs. Team and Leadership Workshops cover giving clear direction, trust and feedback, planning together, and speaking up. Game Theory Workshops cover negotiation, incentives, and strategy.',
      'Each comes as a 90-minute session, a half day, or a full day, held at the client’s office in central Indiana. Every game ends in a debrief tied to the team’s real work.',
      'We are looking for a founding Workshop Leader to help build these workshops and then lead them. Levi Wilson, The Ludarium’s founder, finds and books the clients. You run the room.',
    ],
    duties: [
      {
        lead: 'Build the workshops with us.',
        text: 'Work with Levi to turn two drafted facilitator guides into sessions you would be proud to lead. Play every game, time every module, and rewrite the debriefs in your own words.',
      },
      {
        lead: 'Run the practice sessions and the first pilots.',
        text: 'Lead dry runs with volunteer groups, then two free pilot workshops with real workplace teams.',
      },
      {
        lead: 'Lead the paid workshops.',
        text: 'Set up the room, teach each game in a few minutes, run the debriefs, and send every team home with its takeaway page.',
      },
      {
        lead: 'Meet the buyer before they sign.',
        text: 'Join the last sales call so the client meets the person who will be in the room.',
      },
      {
        lead: 'Make each session better than the last.',
        text: 'Write a few lines of field notes after every workshop.',
      },
      {
        lead: 'Later, train others.',
        text: 'As bookings grow, help train Table Facilitators, who run one table each, and a second leader.',
      },
    ],
    fit: [
      'You have led rooms of adults: corporate training, facilitation, teaching, coaching, or managing a team.',
      'You love tabletop games and can teach a new one in under five minutes, to people who have never played.',
      'You can connect a game to real work in a debrief without it sounding like a lecture.',
      'You are as comfortable with a room of executives as with a room of new hires.',
      'You live in or near Indianapolis and can bring a car full of game boxes to an office.',
      'You have a few weekdays a month free to start, with room to grow.',
    ],
    niceToHave:
      'A background in learning and development, HR, or organizational psychology; a facilitation or training credential; some interest in negotiation or game theory.',
    pay: [
      {
        lead: 'A flat fee for each workshop you lead, prep included.',
        text: 'The fee depends on the length: a 90-minute session, a half day, or a full day.',
      },
      {
        lead: 'Design and pilot time is paid from the first sales.',
        text: 'This is a new program, so we are honest about the order of things. You log your design hours and the pilots you lead, and every paid workshop puts part of its price toward that balance until it is paid in full.',
      },
    ],
    howItWorks: [
      {
        lead: 'We handle the business.',
        text: 'The Ludarium finds the clients and handles scheduling, invoicing, games, and printed materials. You focus on the room.',
      },
      {
        lead: 'The program belongs to The Ludarium.',
        text: 'The workshops, guides, and materials stay with The Ludarium, and a short written agreement says so. You keep your own skills and reputation, and you are free to do other work.',
      },
      {
        lead: 'It starts small.',
        text: 'The first paid workshops are planned for early 2027. Volume grows with bookings, so this suits someone who wants steady side work that can become more.',
      },
      {
        lead: 'Everyone is safe at the table.',
        text: 'Nobody in a workshop is assessed, and we never report on individuals to the client. The games suit first-time players.',
      },
    ],
    questions: [
      'Where have you led groups of adults, and how big were they?',
      'What game do you love teaching, and how would you teach it in three minutes?',
      'Which weekdays are you usually free?',
    ],
    nextSteps: 'Shortlisted people get a 20-minute call, then a paid tryout: teach one short module to a small group.',
  },
  {
    slug: 'table-facilitator',
    title: 'Table Facilitator',
    summary: 'Teach one table a game and keep it running while the Workshop Leader runs the room. Paid per session.',
    description:
      'The Ludarium is hiring Table Facilitators in Indianapolis: teach a game to one table of six to eight people at our team workshops. Paid per session.',
    team: 'Workshops',
    location: 'Indianapolis, Indiana',
    type: 'Independent contractor',
    payLine: 'Paid per session',
    datePosted: '2026-12-07',
    open: true,
    intro: [
      'The Ludarium runs workshops where a team practices the hard parts of working together at a game table: communication, decisions, trust, and strategy. A Workshop Leader runs the room. Each table of six to eight people has its own Table Facilitator.',
      'That is you. You teach your table the game, keep it moving, and make sure everyone has a good time and a fair turn, including the person who has not played a board game in years.',
      'Workshops are held on weekdays at client offices in central Indiana. They run 90 minutes, a half day, or a full day.',
    ],
    duties: [
      {
        lead: 'Teach the game.',
        text: 'Get one table of six to eight people playing within a few minutes, using the teaching script we give you.',
      },
      {
        lead: 'Run your table.',
        text: 'Answer rules questions, keep time, and draw the quiet players in.',
      },
      {
        lead: 'Notice what happens.',
        text: 'Jot down a few moments worth talking about, such as a clever trade or a plan that fell apart, so the Workshop Leader can use them in the debrief.',
      },
      {
        lead: 'Help with the room.',
        text: 'Arrive early to set up tables and games, and stay to pack them up.',
      },
    ],
    fit: [
      'You are the one who teaches the game at your own table, and people enjoy learning from you.',
      'You are patient with first-time players and never make anyone feel slow.',
      'You are comfortable with adults in a workplace setting and can keep a table on schedule.',
      'You are reliable: when you take a session, you are there early.',
      'You live in or near Indianapolis and are free on some weekdays.',
    ],
    niceToHave:
      'Experience teaching, coaching, running a game night or a store event, or working events. Our free Guild of Game Guides course on teaching board games is good preparation, and finishing it is a plus.',
    pay: [
      {
        lead: 'One amount per session,',
        text: 'counting setup and cleanup. The amount depends on the length: a 90-minute session, a half day, or a full day.',
      },
      {
        lead: 'Paid training.',
        text: 'Before your first workshop you play each game and practice teaching it with the Workshop Leader.',
      },
    ],
    howItWorks: [
      {
        lead: 'Per session, when it suits you.',
        text: 'We offer you sessions as they are booked and you take the ones that fit your calendar. The first paid workshops are planned for early 2027, so it starts as occasional work.',
      },
      {
        lead: 'We bring everything.',
        text: 'Games, printed materials, and the teaching script are all provided.',
      },
      {
        lead: 'Room to grow.',
        text: 'Strong facilitators are first in line to train as Workshop Leaders.',
      },
      {
        lead: 'Everyone is safe at the table.',
        text: 'Nobody in a workshop is assessed, and we never report on individuals to the client.',
      },
    ],
    questions: [
      'What game do you most enjoy teaching, and who was the last group you taught it to?',
      'Tell us about a time you helped a first-time player enjoy a game.',
      'Which weekdays are you usually free?',
    ],
    nextSteps: 'Shortlisted people get a short call, then come to a practice session to teach one game to a small group.',
  },
];

export const openPositions = () => POSITIONS.filter((p) => p.open);

export const positionUrl = (p: Position) => `/careers/${p.slug}/`;
