// Karma levels and the review roles reviewers can pick. Shared rules live
// here so routes agree on thresholds; the client mirrors LEVELS in levels.js.

export const LEVELS = [
  { id: 'newbie', label: 'Newbie', min: 0 },
  { id: 'helper', label: 'Helper', min: 15 },
  { id: 'expert', label: 'Expert', min: 50 },
  { id: 'mentor', label: 'Mentor', min: 150 },
];
export const levelOf = (rep = 0) => [...LEVELS].reverse().find((l) => rep >= l.min);

// Experts can host live review hours in any room (room creators can always host in theirs).
export const HOST_MIN_REP = 50;

// Karma for each reviewer of a document when its author reports an outcome.
export const OUTCOME_POINTS = { interview: 10, offer: 10 };

// Reviews given in the last 30 days that move your own posts up the review queue.
export const BOOST_REVIEWS = 2;

// Roles reviewers say they know. `match` is a Postgres regex run against a
// post's target role (word starts, case-insensitive); founders also see pitch decks.
export const REVIEW_ROLES = [
  { id: 'swe', label: 'Software engineering', match: 'engineer|developer|swe|sde|software|programmer|full.?stack' },
  { id: 'frontend', label: 'Frontend', match: 'front.?end|react|web|ui engineer' },
  { id: 'backend', label: 'Backend & infra', match: 'back.?end|platform|infra|devops|sre|cloud' },
  { id: 'data', label: 'Data & ML', match: 'data|machine learning|ml|ai|analytics|scientist' },
  { id: 'product', label: 'Product', match: 'product|pm|apm' },
  { id: 'design', label: 'Design', match: 'design|ux|ui' },
  { id: 'marketing', label: 'Marketing & growth', match: 'marketing|growth|seo|content|brand' },
  { id: 'sales', label: 'Sales & BD', match: 'sales|account exec|business development|bdr|sdr' },
  { id: 'founder', label: 'Founders & startups', match: 'founder|startup|ceo|cto', decks: true },
  { id: 'finance', label: 'Finance', match: 'financ|account|banking|invest|analyst' },
];
export const ROLE_IDS = REVIEW_ROLES.map((r) => r.id);
export const cleanRoles = (v) => [...new Set((Array.isArray(v) ? v : []).filter((x) => ROLE_IDS.includes(x)))].slice(0, 5);
// One regex for a set of roles: \m is "start of word" in Postgres.
export const rolesRegex = (ids) => {
  const parts = REVIEW_ROLES.filter((r) => ids.includes(r.id)).map((r) => r.match);
  return parts.length ? `\\m(${parts.join('|')})` : null;
};
export const rolesWantDecks = (ids) => REVIEW_ROLES.some((r) => r.decks && ids.includes(r.id));
