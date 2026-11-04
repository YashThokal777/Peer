import { Router } from 'express';
import { db } from '../db.js';
import { ah, bad, notFound, str, uuidParam, isUuid } from '../http.js';
import { requireAuth } from '../auth.js';
import { emitToRoom } from '../realtime.js';
import { listFeed } from '../queries.js';

const r = Router();

const ROOM_COLUMNS = `
  r.*,
  (SELECT count(*)::int FROM room_members m WHERE m.room_id = r.id) AS member_count,
  (SELECT count(*)::int FROM posts p WHERE p.room_id = r.id) AS post_count,
  (SELECT max(p.created_at) FROM posts p WHERE p.room_id = r.id) AS last_activity_at,
  EXISTS (SELECT 1 FROM room_members m WHERE m.room_id = r.id AND m.user_id = $1) AS is_member`;

const slugify = (s) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'room';

r.get('/', ah(async (req, res) => {
  const rooms = await db.many(
    `SELECT ${ROOM_COLUMNS} FROM rooms r
     ORDER BY is_member DESC, last_activity_at DESC NULLS LAST, r.created_at DESC`,
    [req.user?.id ?? null],
  );
  res.json({ rooms });
}));

r.post('/', requireAuth, ah(async (req, res) => {
  const name = str(req.body.name, 'Name', { min: 2, max: 60 });
  const topic = str(req.body.topic, 'Topic', { max: 40, optional: true }) || 'general';
  const description = str(req.body.description, 'Description', { max: 500 }) || '';

  const room = await db.tx(async (t) => {
    const base = slugify(name);
    // Retry with a suffix if the slug is taken; the UNIQUE index is the source of truth.
    for (let i = 0; i < 5; i++) {
      const slug = i === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 6)}`;
      const row = (await t.query(
        `INSERT INTO rooms (slug, name, topic, description, created_by)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (slug) DO NOTHING RETURNING *`,
        [slug, name, topic, description, req.user.id],
      )).rows[0];
      if (row) {
        await t.query('INSERT INTO room_members (room_id, user_id) VALUES ($1, $2)', [row.id, req.user.id]);
        return row;
      }
    }
    throw bad('Could not create a unique room name, try another');
  });
  res.status(201).json({ room: { ...room, member_count: 1, post_count: 0, is_member: true } });
}));

async function loadRoom(idOrSlug, userId) {
  const col = isUuid(idOrSlug) ? 'r.id' : 'r.slug';
  const room = await db.one(`SELECT ${ROOM_COLUMNS} FROM rooms r WHERE ${col} = $2`, [userId ?? null, idOrSlug]);
  if (!room) throw notFound('Room');
  return room;
}

r.get('/:idOrSlug', ah(async (req, res) => {
  res.json({ room: await loadRoom(req.params.idOrSlug, req.user?.id) });
}));

// Reviewers ranked by reputation, among people who have commented in this room.
r.get('/:id/top-reviewers', ah(async (req, res) => {
  const id = uuidParam(req.params.id);
  const reviewers = await db.many(
    `SELECT u.id, u.name, u.reputation FROM users u
     WHERE u.reputation > 0 AND NOT COALESCE(u.is_bot, false)
       AND EXISTS (SELECT 1 FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.user_id = u.id AND p.room_id = $1)
     ORDER BY u.reputation DESC, u.name LIMIT 5`,
    [id],
  );
  res.json({ reviewers });
}));

r.post('/:id/join', requireAuth, ah(async (req, res) => {
  const id = uuidParam(req.params.id);
  await loadRoom(id);
  const ins = await db.query(
    'INSERT INTO room_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING joined_at',
    [id, req.user.id],
  );
  if (ins.rows.length) emitToRoom(id, 'member:joined', { roomId: id, user: { id: req.user.id, name: req.user.name } });
  res.json({ room: await loadRoom(id, req.user.id) });
}));

r.delete('/:id/join', requireAuth, ah(async (req, res) => {
  const id = uuidParam(req.params.id);
  const del = await db.query('DELETE FROM room_members WHERE room_id = $1 AND user_id = $2 RETURNING 1', [id, req.user.id]);
  if (del.rows.length) emitToRoom(id, 'member:left', { roomId: id, userId: req.user.id });
  res.json({ room: await loadRoom(id, req.user.id) });
}));

r.get('/:id/members', ah(async (req, res) => {
  const id = uuidParam(req.params.id);
  const members = await db.many(
    `SELECT u.id, u.name, u.avatar_url, u.is_bot, m.joined_at
     FROM room_members m JOIN users u ON u.id = m.user_id
     WHERE m.room_id = $1 ORDER BY m.joined_at ASC LIMIT 200`,
    [id],
  );
  res.json({ members });
}));

r.get('/:id/posts', ah(async (req, res) => {
  const id = uuidParam(req.params.id);
  res.json(await listFeed({ roomId: id, userId: req.user?.id, cursor: req.query.cursor, limit: req.query.limit }));
}));

export default r;
