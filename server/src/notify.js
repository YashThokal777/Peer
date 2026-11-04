// In-app notifications: stored (so nothing is missed while offline) and
// pushed live to the user's private socket channel.
import { db } from './db.js';
import { emitToUser } from './realtime.js';

export async function notify(userIds, { kind, postId, actorId, body, link }) {
  const ids = [...new Set(userIds)].filter((id) => id && id !== actorId);
  for (const userId of ids) {
    const n = await db.one(
      `INSERT INTO notifications (user_id, kind, post_id, actor_id, body, link) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [userId, kind, postId ?? null, actorId ?? null, body, link ?? null],
    );
    emitToUser(userId, 'notification', n);
  }
}

// Everyone who pinned or commented on any version of a document (no bots).
export async function reviewersOf(rootId) {
  const rows = await db.many(
    `SELECT DISTINCT x.user_id FROM (
       SELECT c.user_id FROM comments c JOIN posts p ON p.id = c.post_id WHERE (p.id = $1 OR p.version_root = $1)
       UNION SELECT pi.created_by FROM pins pi JOIN posts p ON p.id = pi.post_id WHERE (p.id = $1 OR p.version_root = $1)
     ) x JOIN users u ON u.id = x.user_id WHERE NOT COALESCE(u.is_bot, false)`,
    [rootId],
  );
  return rows.map((r) => r.user_id);
}
