// Karma levels. Mirrors server/src/levels.js: change both together.
export const LEVELS = [
  { id: 'newbie', label: 'Newbie', min: 0 },
  { id: 'helper', label: 'Helper', min: 15 },
  { id: 'expert', label: 'Expert', min: 50 },
  { id: 'mentor', label: 'Mentor', min: 150 },
];
export const levelOf = (rep = 0) => [...LEVELS].reverse().find((l) => rep >= l.min);
export const nextLevel = (rep = 0) => LEVELS.find((l) => l.min > rep) || null;
export const HOST_MIN_REP = 50;
export const KARMA_RULES = [
  ['Your comment is marked fixed', '+3'],
  ['Your comment gets an upvote', '+1'],
  ['Someone you reviewed gets an interview or offer', '+10'],
  ['Posting, or voting on your own things', '0'],
];
