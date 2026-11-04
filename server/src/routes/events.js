// Live review hours: a fixed time when people meet in a room and review
// documents together (live cursors and pins do the rest). Weekly events roll
// forward to their next occurrence; RSVPs are reminded when one starts.
import { Router } from 'express';
import { db } from '../db.js';
import { ah, bad, forbidden, notFound, str, uuidParam } from '../http.js';
import { requireAuth } from '../auth.js';
import { notify } from '../notify.js';
import { HOST_MIN_REP } from '../levels.js';

const r = Router();
const WEEK = 7 * 24 * 3600 * 1000;
const MAX_ACTIVE_PER_HOST = 3;

// The current or next occurrence of an event, or null once a one-off is over.
export function occurrence(ev, now = Date.now()) {
  const dur = ev.duration_min * 60 * 1000;
  let start = new Date(ev.starts_at).getTime();
  if (start + dur <= now) {
    if (!ev.weekly) return null;
    start += Math.ceil((now - (start + dur) + 1) / WEEK) * WEEK;
  }
  return { start, end: start + dur, live: start <= now && now < start + dur };
}

const EVENT_SELECT = `
  e.*, u.name AS host_name, ro.slug AS room_slug, ro.name AS room_name,
  (SELECT count(*)::int FROM event_rsvps v WHERE v.event_id = e.id) AS going_count,
  EXISTS (SELECT 1 FROM event_rsvps v WHERE v.event_id = e.id AND v.user_id = $1) AS going
  FROM events e LEFT JOIN users u ON u.id = e.host_id JOIN rooms ro ON ro.id = e.room_id`;

function shape(ev, now = Date.now()) {
  const occ = occurrence(ev, now);
  if (!occ) return null;
  const { reminded_for, ...rest } = ev;
  return { ...rest, next_start: new Date(occ.start).toISOString(), next_end: new Date(occ.end).toISOString(), live: occ.live };
}

export const canHost = (user, room) => !!user && (user.reputation >= HOST_MIN_REP || room?.created_by === user.id);

r.get('/', ah(async (req, res) => {
  const roomId = req.query.room_id ? uuidParam(String(req.query.room_id), 'room id') : null;
  const rows = await db.many(`SELECT ${EVENT_SELECT} WHERE ($2::uuid IS NULL OR e.room_id = $2)`, [req.user?.id ?? null, roomId]);
  const events = rows.map((e) => shape(e)).filter(Boolean).sort((a, b) => a.next_start.localeCompare(b.next_start)).slice(0, 20);
  let can_host = false;
  if (roomId && req.user) can_host = canHost(req.user, await db.one('SELECT created_by FROM rooms WHERE id = $1', [roomId]));
  res.json({ events, can_host, host_min_rep: HOST_MIN_REP });
}));

r.post('/', requireAuth, ah(async (req, res) => {
  const b = req.body || {};
  const room = await db.one('SELECT id, name, slug, created_by FROM rooms WHERE id = $1', [uuidParam(b.room_id, 'room id')]);
  if (!room) throw notFound('Room');
  if (!canHost(req.user, room)) throw forbidden(`Reach Expert (${HOST_MIN_REP} karma) to host a live review hour`);
  const title = str(b.title, 'Title', { min: 3, max: 80 });
  const description = str(b.description, 'Description', { max: 500 }) || '';
  const start = new Date(b.starts_at);
  if (Number.isNaN(start.getTime())) throw bad('Pick a start time');
  if (start.getTime() < Date.now() - 60_000) throw bad('Pick a time in the future');
  if (start.getTime() > Date.now() + 60 * 24 * 3600 * 1000) throw bad('Pick a time within the next 60 days');
  const duration = Number(b.duration_min ?? 60);
  if (!Number.isInteger(duration) || duration < 15 || duration > 240) throw bad('Length must be 15 to 240 minutes');
  const weekly = b.weekly !== false;

  const mine = await db.many('SELECT * FROM events WHERE host_id = $1', [req.user.id]);
  if (mine.filter((e) => occurrence(e)).length >= MAX_ACTIVE_PER_HOST) throw bad(`You can host up to ${MAX_ACTIVE_PER_HOST} upcoming events at once`);

  const ev = await db.tx(async (t) => {
    const row = (await t.query(
      `INSERT INTO events (room_id, host_id, title, description, starts_at, duration_min, weekly) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [room.id, req.user.id, title, description, start.toISOString(), duration, weekly],
    )).rows[0];
    await t.query('INSERT INTO event_rsvps (event_id, user_id) VALUES ($1, $2)', [row.id, req.user.id]);
    return (await t.query(`SELECT ${EVENT_SELECT} WHERE e.id = $2`, [req.user.id, row.id])).rows[0];
  });

  const members = await db.many(
    `SELECT m.user_id FROM room_members m JOIN users u ON u.id = m.user_id WHERE m.room_id = $1 AND NOT COALESCE(u.is_bot, false)`,
    [room.id],
  );
  notify(members.map((m) => m.user_id), {
    kind: 'event', actorId: req.user.id, link: `/r/${room.slug}`,
    body: `${req.user.name} scheduled a live review in ${room.name}: ${title}`,
  }).catch((e) => console.error('[notify]', e));
  res.status(201).json({ event: shape(ev) });
}));

r.put('/:id/rsvp', requireAuth, ah(async (req, res) => {
  const id = uuidParam(req.params.id);
  const ev = await db.one('SELECT id FROM events WHERE id = $1', [id]);
  if (!ev) throw notFound('Event');
  const want = req.body.going !== false;
  if (want) await db.query('INSERT INTO event_rsvps (event_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, req.user.id]);
  else await db.query('DELETE FROM event_rsvps WHERE event_id = $1 AND user_id = $2', [id, req.user.id]);
  const { n } = await db.one('SELECT count(*)::int AS n FROM event_rsvps WHERE event_id = $1', [id]);
  res.json({ going: want, going_count: n });
}));

r.delete('/:id', requireAuth, ah(async (req, res) => {
  const id = uuidParam(req.params.id);
  const ev = await db.one('SELECT host_id FROM events WHERE id = $1', [id]);
  if (!ev) throw notFound('Event');
  if (ev.host_id !== req.user.id) throw forbidden('Only the host can cancel this event');
  await db.query('DELETE FROM events WHERE id = $1', [id]);
  res.json({ ok: true });
}));

// Every minute: tell RSVPs when an occurrence has just started. `reminded_for`
// is claimed with a conditional UPDATE, so a reminder goes out once even if
// two ticks overlap.
export function startEventReminders() {
  const tick = async () => {
    try {
      const now = Date.now();
      const rows = await db.many(
        `SELECT e.*, ro.slug AS room_slug, ro.name AS room_name FROM events e JOIN rooms ro ON ro.id = e.room_id`,
      );
      for (const ev of rows) {
        const occ = occurrence(ev, now);
        if (!occ?.live) continue;
        const startIso = new Date(occ.start).toISOString();
        const claimed = await db.one(
          `UPDATE events SET reminded_for = $2 WHERE id = $1 AND (reminded_for IS NULL OR reminded_for < $2) RETURNING id`,
          [ev.id, startIso],
        );
        if (!claimed) continue;
        const rsvps = await db.many('SELECT user_id FROM event_rsvps WHERE event_id = $1', [ev.id]);
        await notify(rsvps.map((x) => x.user_id), {
          kind: 'event_live', link: `/r/${ev.room_slug}`,
          body: `Live now in ${ev.room_name}: ${ev.title}`,
        });
      }
    } catch (e) {
      console.error('[events]', e.message);
    }
  };
  const first = setTimeout(tick, 5000);
  const timer = setInterval(tick, 60_000);
  return () => { clearTimeout(first); clearInterval(timer); };
}

export default r;
