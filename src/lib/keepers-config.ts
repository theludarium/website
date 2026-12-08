// Settings for The Keepers that live outside the code's logic. Fill these in as
// the outside pieces get set up (docs/keepers/SETUP.md).

/** Levi's Calendly link for a 30-minute Keepers interview. null hides the booking button. */
export const KEEPERS_CALENDLY_URL: string | null = null;

/**
 * Kit tags. A keeper who asks for updates or says yes or maybe to an interview is
 * added to Kit with `keeper`. Yes or maybe also gets `keeper-interview`, which starts
 * the Kit automation that emails the interview questions and the booking link.
 * null skips that tag (the claim still goes through and Levi still gets the notice).
 */
export const KEEPERS_KIT: { keeperTagId: number | null; interviewTagId: number | null } = {
  keeperTagId: null,
  interviewTagId: null,
};
