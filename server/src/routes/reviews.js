// Review queue: documents that still need feedback, matched to the roles a
// reviewer knows. Authors who review others move up the queue themselves.
import { Router } from 'express';
import { db } from '../db.js';
import { ah, bad } from '../http.js';
import { POST_SELECT } from '../queries.js';
import {
  BOOST_REVIEWS, REVIEW_ROLES, cleanRoles, levelOf, rolesRegex, rolesWantDecks,
} from '../levels.js';

const r = Router();

// Distinct documents by other people that a user pinned or commented on in the last 30 days.
export const REVIEWS_GIVEN_SQL = (userCol) => `(
  SELECT count(DISTINCT COALESCE(gp.version_root, gp.id))::int FROM posts gp
  WHERE gp.type = 'feedback_request' AND gp.author_id IS DISTINCT FROM ${userCol}
    AND (EXISTS (SELECT 1 FROM pins gpi WHERE gpi.post_id = gp.id AND gpi.created_by = ${userCol} AND gpi.created_at > now() - interval '30 days')
      OR EXISTS (SELECT 1 FROM comments gc WHERE gc.post_id = gp.id AND gc.user_id = ${userCol} AND gc.created_at > now() - interval '30 days'))
)`;

r.get('/roles', (_req, res) => res.json({ roles: REVIEW_ROLES.map(({ id, label }) => ({ id, label })) }));

/**
 * GET /api/reviews/queue?roles=swe,data&type=resume&offset=0
 * Without `roles`, a signed-in reviewer's saved roles are used; `roles=all` shows everything.
 */
r.get('/queue', ah(async (req, res) => {
  const me = req.user?.id ?? null;
  const all = req.query.roles === 'all';
  const roles = all ? [] : req.query.roles != null ? cleanRoles(String(req.query.roles).split(',')) : cleanRoles(req.user?.review_roles);
  const type = req.query.type ? String(req.query.type) : null;
  if (type && !['resume', 'pitch_deck'].includes(type)) throw bad('Unknown document type');
  const offset = Math.min(Math.max(Number(req.query.offset) || 0, 0), 500);
  const limit = 20;
  const regex = rolesRegex(roles);

  const rows = await db.many(
    `SELECT x.*, ${REVIEWS_GIVEN_SQL('x.author_id')} AS author_gave, r.slug AS room_slug, r.name AS room_name
     FROM (
       SELECT ${POST_SELECT}
       WHERE p.type = 'feedback_request'
         AND p.created_at > now() - interval '60 days'
         AND p.author_id IS DISTINCT FROM $2
         -- only the newest version of each document
         AND NOT EXISTS (SELECT 1 FROM posts nv WHERE COALESCE(nv.version_root, nv.id) = COALESCE(p.version_root, p.id) AND nv.version > p.version)
         -- not one this reviewer has already commented on
         AND ($2::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM comments mc WHERE mc.post_id = p.id AND mc.user_id = $2))
         -- people who already got an offer are done
         AND NOT EXISTS (SELECT 1 FROM outcomes oo WHERE oo.root_id = COALESCE(p.version_root, p.id) AND oo.kind = 'offer')
         AND ($3::text IS NULL OR p.asset_type = $3)
         AND ($4::text IS NULL OR p.target_role ~* $4 OR ($5 AND p.asset_type = 'pitch_deck'))
     ) x JOIN rooms r ON r.id = x.room_id
     ORDER BY (${REVIEWS_GIVEN_SQL('x.author_id')} >= ${BOOST_REVIEWS}) DESC, x.pin_count ASC, x.created_at DESC
     LIMIT $6 OFFSET $7`,
    [me, me, type, regex, rolesWantDecks(roles), limit + 1, offset],
  );

  let mine = null;
  if (me) {
    const { gave } = await db.one(`SELECT ${REVIEWS_GIVEN_SQL('$1::uuid')} AS gave`, [me]);
    mine = { gave, needed: BOOST_REVIEWS, boosted: gave >= BOOST_REVIEWS };
  }
  res.json({
    posts: rows.slice(0, limit).map(({ _ts, author_gave, ...p }) => ({ ...p, boosted: author_gave >= BOOST_REVIEWS })),
    nextOffset: rows.length > limit ? offset + limit : null,
    roles,
    me: mine,
  });
}));

// Highest-karma reviewers across Peer, for the queue's sidebar.
r.get('/leaders', ah(async (_req, res) => {
  const rows = await db.many(
    `SELECT u.id, u.name, u.avatar_url, u.reputation, u.headline, (u.linkedin_sub IS NOT NULL) AS linkedin_verified,
       (SELECT count(*)::int FROM outcome_credits c JOIN outcomes o ON o.id = c.outcome_id WHERE c.user_id = u.id) AS helped
     FROM users u WHERE u.reputation > 0 AND NOT COALESCE(u.is_bot, false)
     ORDER BY u.reputation DESC, u.name LIMIT 8`,
  );
  res.json({ reviewers: rows.map((u) => ({ ...u, level: levelOf(u.reputation).id })) });
}));

export default r;
