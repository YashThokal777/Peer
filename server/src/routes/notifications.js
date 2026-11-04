import { Router } from 'express';
import { db } from '../db.js';
import { ah } from '../http.js';
import { requireAuth } from '../auth.js';

const r = Router();

r.get('/', requireAuth, ah(async (req, res) => {
  const [items, { n }] = await Promise.all([
    db.many(
      `SELECT n.*, u.name AS actor_name FROM notifications n LEFT JOIN users u ON u.id = n.actor_id
       WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT 30`,
      [req.user.id],
    ),
    db.one('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]),
  ]);
  res.json({ notifications: items, unread: n });
}));

r.post('/read', requireAuth, ah(async (req, res) => {
  await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  res.json({ unread: 0 });
}));

export default r;
