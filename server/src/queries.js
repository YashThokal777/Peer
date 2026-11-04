import { db } from './db.js';
import { bad } from './http.js';

export const POST_SELECT = `
  p.*, p.created_at::text AS _ts,
  u.name AS author_name, u.avatar_url AS author_avatar, COALESCE(u.is_bot, false) AS author_is_bot,
  (SELECT count(*)::int FROM pins pi WHERE pi.post_id = p.id) AS pin_count,
  EXISTS (SELECT 1 FROM post_votes v WHERE v.post_id = p.id AND v.user_id = $1) AS voted,
  EXISTS (SELECT 1 FROM post_saves sv WHERE sv.post_id = p.id AND sv.user_id = $1) AS saved
  FROM posts p LEFT JOIN users u ON u.id = p.author_id`;

export const COMMENT_SELECT = `
  c.*, u.name AS author_name, u.avatar_url AS author_avatar,
  COALESCE(u.reputation, 0) AS author_reputation, COALESCE(u.is_bot, false) AS author_is_bot,
  (u.linkedin_sub IS NOT NULL) AS author_linkedin,
  EXISTS (SELECT 1 FROM comment_votes v WHERE v.comment_id = c.id AND v.user_id = $1) AS voted
  FROM comments c LEFT JOIN users u ON u.id = c.user_id`;

const strip = ({ _ts, ...rest }) => rest;

// Keyset pagination. The cursor carries Postgres' own timestamp text (full
// microsecond precision) + id, so pages never skip or repeat posts even when
// new posts arrive between page loads.
const encode = (row) => Buffer.from(`${row._ts}|${row.id}`).toString('base64url');
function decode(cursor) {
  try {
    const [ts, id] = Buffer.from(String(cursor), 'base64url').toString().split('|');
    if (!ts || !id) throw new Error();
    return { ts, id };
  } catch {
    throw bad('Invalid cursor');
  }
}

export async function listFeed({ roomId, userId, cursor, limit }) {
  const n = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const c = cursor ? decode(cursor) : null;
  const rows = await db.many(
    `SELECT ${POST_SELECT}
     WHERE p.room_id = $2
       AND ($3::timestamptz IS NULL OR (p.created_at, p.id) < ($3::timestamptz, $4::uuid))
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT $5`,
    [userId ?? null, roomId, c?.ts ?? null, c?.id ?? null, n + 1],
  );
  const hasMore = rows.length > n;
  const page = rows.slice(0, n);
  return { posts: page.map(strip), nextCursor: hasMore ? encode(page[page.length - 1]) : null };
}

export async function getPost(postId, userId, q = db) {
  const row = (await q.query(`SELECT ${POST_SELECT} WHERE p.id = $2`, [userId ?? null, postId])).rows[0];
  return row ? strip(row) : null;
}

export async function getComment(commentId, userId, q = db) {
  return (await q.query(`SELECT ${COMMENT_SELECT} WHERE c.id = $2`, [userId ?? null, commentId])).rows[0] ?? null;
}
