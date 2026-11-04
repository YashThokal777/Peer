// Public reviewer profiles and the signed-in user's own profile settings.
import { Router } from 'express';
import { db } from '../db.js';
import { ah, bad, notFound, str, uuidParam } from '../http.js';
import { publicUser, requireAuth } from '../auth.js';
import { LEVELS, cleanRoles, levelOf } from '../levels.js';
import { REVIEWS_GIVEN_SQL } from './reviews.js';

const r = Router();
const LINKEDIN_RE = /^https:\/\/([a-z]{2,3}\.)?(www\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]{2,100}\/?$/;

r.patch('/me', requireAuth, ah(async (req, res) => {
  const b = req.body || {};
  const sets = [];
  const vals = [];
  const set = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length + 1}`); };
  if ('name' in b) set('name', str(b.name, 'Name', { min: 1, max: 60 }));
  if ('headline' in b) set('headline', str(b.headline, 'Headline', { max: 120, optional: true }));
  if ('linkedin_url' in b) {
    const url = str(b.linkedin_url, 'LinkedIn URL', { max: 200, optional: true });
    if (url && !LINKEDIN_RE.test(url)) throw bad('Use your public LinkedIn link, like https://www.linkedin.com/in/your-name');
    set('linkedin_url', url);
  }
  if ('review_roles' in b) {
    if (!Array.isArray(b.review_roles)) throw bad('review_roles must be a list');
    if (b.review_roles.length > 5) throw bad('Pick up to five roles');
    set('review_roles', cleanRoles(b.review_roles));
  }
  if (!sets.length) throw bad('Nothing to change');
  const user = await db.one(`UPDATE users SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [req.user.id, ...vals]);
  res.json({ user: publicUser(user) });
}));

// Anyone can view a profile. Email is never included.
r.get('/:id', ah(async (req, res) => {
  const id = req.params.id === 'me' && req.user ? req.user.id : uuidParam(req.params.id, 'user id');
  const u = await db.one(
    `SELECT id, name, avatar_url, headline, linkedin_url, review_roles, reputation, created_at, is_bot,
            (linkedin_sub IS NOT NULL) AS linkedin_verified
     FROM users WHERE id = $1`,
    [id],
  );
  if (!u || u.is_bot) throw notFound('Profile');

  const [stats, helped] = await Promise.all([
    db.one(
      `SELECT
         (SELECT count(DISTINCT COALESCE(p.version_root, p.id))::int FROM posts p
            WHERE p.type = 'feedback_request' AND p.author_id IS DISTINCT FROM $1
              AND (EXISTS (SELECT 1 FROM pins pi WHERE pi.post_id = p.id AND pi.created_by = $1)
                OR EXISTS (SELECT 1 FROM comments c WHERE c.post_id = p.id AND c.user_id = $1))) AS reviews,
         ${REVIEWS_GIVEN_SQL('$1::uuid')} AS reviews_30d,
         (SELECT count(*)::int FROM pins WHERE created_by = $1 AND credited) AS fixes,
         (SELECT COALESCE(sum(upvotes), 0)::int FROM comments WHERE user_id = $1 AND NOT is_ai) AS upvotes,
         (SELECT count(*)::int FROM outcome_credits c JOIN outcomes o ON o.id = c.outcome_id WHERE c.user_id = $1 AND o.kind = 'interview') AS interviews,
         (SELECT count(*)::int FROM outcome_credits c JOIN outcomes o ON o.id = c.outcome_id WHERE c.user_id = $1 AND o.kind = 'offer') AS offers`,
      [u.id],
    ),
    // Outcomes this reviewer helped with. The author's name is left out on purpose:
    // the role and company are enough to show impact without exposing who applied.
    db.many(
      `SELECT o.kind, o.company, o.created_at, p.target_role, p.asset_type
       FROM outcome_credits c JOIN outcomes o ON o.id = c.outcome_id JOIN posts p ON p.id = o.root_id
       WHERE c.user_id = $1 ORDER BY o.created_at DESC LIMIT 12`,
      [u.id],
    ),
  ]);

  const level = levelOf(u.reputation);
  const next = LEVELS.find((l) => l.min > u.reputation) || null;
  const { is_bot, ...profile } = u;
  res.json({ profile: { ...profile, level: level.id, next_level: next && { id: next.id, label: next.label, at: next.min } }, stats, helped });
}));

export default r;
