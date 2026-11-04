// News reader API: categories, a user's three favourite categories, and a
// feed that ranks favourites higher without hiding everything else.
import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, userOrApiKey } from '../auth.js';
import { HttpError, ah, bad } from '../http.js';
import { POST_SELECT } from '../queries.js';
import { CATEGORIES, CATEGORY_IDS, cleanPicks } from '../news/categories.js';
import { NEWS_ROOM_SLUG, ingestNews } from '../news/ingest.js';

const r = Router();
// A story in a favourite category ranks as if it were this much newer, so the
// top of the feed is mostly favourites while big stories elsewhere still show.
const BOOST = '36 hours';
// Each further story from the same site ranks this much older, so one busy
// feed can't fill the deck; readers see a mix of sources.
const SPREAD = '2 hours';

const roomId = async () => (await db.one('SELECT id FROM rooms WHERE slug = $1', [NEWS_ROOM_SLUG]))?.id;

r.get('/categories', ah(async (req, res) => {
  const id = await roomId();
  const counts = Object.fromEntries((await db.many(
    `SELECT category, count(*)::int AS n FROM posts WHERE room_id = $1 AND category IS NOT NULL GROUP BY category`, [id],
  )).map((x) => [x.category, x.n]));
  res.json({
    categories: CATEGORIES.map((c) => ({ ...c, count: counts[c.id] || 0 })),
    picks: req.user ? cleanPicks(req.user.news_categories) : null,
  });
}));

r.put('/picks', requireAuth, ah(async (req, res) => {
  if (!Array.isArray(req.body?.categories)) throw bad('categories must be a list');
  const picks = cleanPicks(req.body.categories);
  if (req.body.categories.length > 3) throw bad('Pick up to three categories');
  await db.query('UPDATE users SET news_categories = $2 WHERE id = $1', [req.user.id, picks]);
  res.json({ picks });
}));

const encode = (row) => Buffer.from(`${row._rank}|${row.id}`).toString('base64url');
function decodeCursor(c) {
  const [ts, id] = Buffer.from(String(c), 'base64url').toString().split('|');
  if (!ts || !id) throw bad('Invalid cursor');
  return { ts, id };
}

/**
 * GET /api/news/feed?category=ai        only that category, newest first
 * GET /api/news/feed?prefer=ai,dev      favourites ranked higher (signed-out readers)
 * Signed-in readers use their saved picks unless `prefer` is given.
 */
r.get('/feed', ah(async (req, res) => {
  const id = await roomId();
  const n = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
  const category = req.query.category ? String(req.query.category) : null;
  if (category && !CATEGORY_IDS.includes(category)) throw bad('Unknown category');
  const picks = category ? [] : req.query.prefer != null
    ? cleanPicks(String(req.query.prefer).split(','))
    : cleanPicks(req.user?.news_categories);
  const c = req.query.cursor ? decodeCursor(req.query.cursor) : null;

  const rows = await db.many(
    `SELECT * FROM (
       SELECT x.*, (COALESCE(x.published_at, x.created_at)
                    + CASE WHEN x.category = ANY($4::text[]) THEN interval '${BOOST}' ELSE interval '0' END
                    - (row_number() OVER (PARTITION BY COALESCE(x.source_name, x.id::text)
                                          ORDER BY COALESCE(x.published_at, x.created_at) DESC) - 1) * interval '${SPREAD}') AS rank_at
       FROM (SELECT ${POST_SELECT} WHERE p.room_id = $2 AND ($3::text IS NULL OR p.category = $3)) x
     ) y
     WHERE ($5::timestamptz IS NULL OR (y.rank_at, y.id) < ($5::timestamptz, $6::uuid))
     ORDER BY y.rank_at DESC, y.id DESC
     LIMIT $7`,
    [req.user?.id ?? null, id, category, picks, c?.ts ?? null, c?.id ?? null, n + 1],
  );
  const page = rows.slice(0, n).map(({ _ts, rank_at, ...p }) => ({ ...p, _rank: new Date(rank_at).toISOString() }));
  const last = page[page.length - 1];
  res.json({
    posts: page.map(({ _rank, ...p }) => p),
    nextCursor: rows.length > n ? encode(last) : null,
    picks,
  });
}));

// Run the ingest now (the npm script and n8n call this with the API key).
r.post('/ingest', userOrApiKey, ah(async (req, res) => {
  if (!req.viaApiKey) throw new HttpError(403, 'Only the ingest key can run this');
  res.json(await ingestNews());
}));

export default r;
