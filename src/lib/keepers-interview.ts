// The Keepers interview questions, shown at /keepers/interview/ and linked from the
// claim thanks page and the Kit interview email. Source: the Claude Doc
// "Keeper Stories: Your Interview Questions" (2026-12-08). Keep the two in step.

/** Who runs the interviews. Change this when someone else takes them over. */
export const INTERVIEWER = 'Levi Wilson, founder of The Ludarium';

export const QUESTION_GROUPS: { title: string; questions: string[] }[] = [
  {
    title: 'Your card',
    questions: [
      'Walk me through the moment you got it. Where were you, and who was with you?',
      'What did you do in the first five minutes?',
      'If you bought or traded for it, what made you go after this card in particular?',
      'Does the serial number mean anything to you?',
      'Would you ever let it go? What would it take?',
    ],
  },
  {
    title: 'You as a collector',
    questions: [
      'How did you start collecting? What was the first card you kept just to keep it?',
      'What do you collect now, and what ties your collection together?',
      'Besides this card, what is the centerpiece of your collection?',
      'Where does this card live now: a binder, a case, a slab, or a deck?',
      'What do you think of serialized cards and the chase for them?',
      'What is the one card you are still hunting?',
    ],
  },
  {
    title: 'You as a player',
    questions: [
      'How did you start playing Magic? Who taught you?',
      'Do you play with this card, or does it stay out of your decks?',
      'What is your favorite format, and why that one?',
      'What deck or card says the most about you as a player?',
      'Who do you play with most? How did that group come together?',
      'What is your proudest moment, or your funniest loss?',
      'What does Magic give you that no other game does?',
    ],
  },
  {
    title: 'The tabletop world',
    questions: [
      'What other tabletop games are on your shelf right now?',
      'Tell me about your local game store or playgroup. What makes a good one?',
      'What would you change about the hobby if you could?',
    ],
  },
  {
    title: 'The table',
    questions: [
      'Outside of games, where do you live and what fills your days?',
      'What has collecting and playing given you that you did not expect?',
      'If you could sit down at one table with anyone, who would it be and what would you play?',
      'Is there anything we did not ask that you want people to know?',
    ],
  },
];
