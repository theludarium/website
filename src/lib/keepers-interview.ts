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
      'Where does it live now? Do you play with it, display it, or keep it safe?',
      'Does the serial number mean anything to you?',
      'Would you ever let it go? What would it take?',
    ],
  },
  {
    title: 'You',
    questions: [
      'Tell me a little about yourself outside of games. Where do you live, and what fills your days?',
      'Who do you play with most? How did that group come together?',
      'What does a great game night look like for you?',
    ],
  },
  {
    title: 'You as a gamer',
    questions: [
      'How did you start playing Magic? Who taught you?',
      'What is your favorite format, and why that one?',
      'What deck or card says the most about you as a player?',
      'What is the best game you have ever played? Tell me about it.',
      'What is your proudest moment, or your funniest loss?',
    ],
  },
  {
    title: 'Magic',
    questions: [
      'What does Magic give you that no other game does?',
      'What do you think of serialized cards and the chase for them?',
      'If you could design one card, what would it do?',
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
      'What has gaming given you that you did not expect?',
      'If you could sit down at one table with anyone, who would it be and what would you play?',
      'Is there anything we did not ask that you want people to know?',
    ],
  },
];
