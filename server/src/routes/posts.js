import { Router } from 'express';
import { classify } from '../news/categories.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import multer from 'multer';
import { config } from '../config.js';
import { db } from '../db.js';
import { ah, bad, notFound, forbidden, HttpError, str, oneOf, num01, uuidParam, isUuid } from '../http.js';
import { requireAuth, userOrApiKey } from '../auth.js';
import rateLimit from 'express-rate-limit';
import { emitToPost, emitToRoom } from '../realtime.js';
import { notify, reviewersOf } from '../notify.js';
import { suggestRewrite } from '../ai.js';
import { suggestRewriteFromText, textAiEnabled } from '../ai-text.js';
import { COMMENT_SELECT, POST_SELECT, getComment, getPost } from '../queries.js';
import { OUTCOME_POINTS } from '../levels.js';
import { keepUpload, removeUpload } from '../storage.js';

const r = Router();

// ---------- uploads ----------
fs.mkdirSync(config.uploadDir, { recursive: true });
const MIME_EXT = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (_req, file, cb) => cb(null, crypto.randomUUID() + (MIME_EXT[file.mimetype] || '')),
  }),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (_req, file, cb) =>
    MIME_EXT[file.mimetype] ? cb(null, true) : cb(bad('Upload a PDF, PNG, JPG or WebP file')),
});

// The browser-declared mime type can lie; check the file's magic bytes too.
function sniff(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const b = Buffer.alloc(12);
  fs.readSync(fd, b, 0, 12, 0);
  fs.closeSync(fd);
  if (b.subarray(0, 4).toString() === '%PDF') return 'application/pdf';
  if (b[0] === 0x89 && b.subarray(1, 4).toString() === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

const maybeUpload = (req, res, next) => (req.is('multipart/form-data') ? upload.single('file')(req, res, next) : next());

async function requirePost(postId) {
  const post = await db.one('SELECT * FROM posts WHERE id = $1', [uuidParam(postId, 'post id')]);
  if (!post) throw notFound('Post');
  return post;
}

export const PIN_TAGS = ['typo', 'impact', 'formatting', 'too_long', 'strength'];
const ROAST_LEVELS = ['gentle', 'honest', 'brutal'];
const SCORE_KEYS = ['clarity', 'impact', 'format', 'relevance'];
const DOC_LABEL = { resume: 'resume', pitch_deck: 'pitch deck' };
const tagOf = (v) => (v === null || v === undefined || v === '' ? null : oneOf(v, 'tag', PIN_TAGS));
const rootOf = (post) => post.version_root || post.id;
const docLabel = (post) => DOC_LABEL[post.asset_type] || 'document';

// Feedback-request extras from a create or edit body (multipart values are strings).
function feedbackFields(b, partial = false) {
  const out = {};
  if (!partial || 'roast_level' in b) out.roast_level = oneOf(b.roast_level || 'honest', 'Roast level', ROAST_LEVELS);
  if (!partial || 'target_role' in b) out.target_role = str(b.target_role, 'Target role', { max: 120, optional: true });
  if (!partial || 'job_description' in b) out.job_description = str(b.job_description, 'Job description', { max: 8000, optional: true });
  return out;
}

async function scoreSummary(postId, userId) {
  const agg = await db.one(
    `SELECT count(*)::int AS n, avg(clarity)::float AS clarity, avg(impact)::float AS impact,
            avg(format)::float AS format, avg(relevance)::float AS relevance
     FROM post_scores WHERE post_id = $1`,
    [postId],
  );
  const mine = userId
    ? await db.one('SELECT clarity, impact, format, relevance FROM post_scores WHERE post_id = $1 AND user_id = $2', [postId, userId])
    : null;
  return {
    count: agg.n,
    avg: agg.n ? Object.fromEntries(SCORE_KEYS.map((k) => [k, Math.round(agg[k] * 10) / 10])) : null,
    mine: mine || null,
  };
}

const versionsOf = (post) => db.many(
  'SELECT id, version, created_at FROM posts WHERE id = $1 OR version_root = $1 ORDER BY version',
  [rootOf(post)],
);

async function saveUpload(file) {
  if (!file) throw bad('Attach the file you want feedback on');
  const mime = sniff(file.path);
  if (!mime) throw bad('That file does not look like a valid PDF or image');
  return { imageUrl: await keepUpload(file, mime), assetMime: mime };
}

// After a failed request: drop the temp file and anything already stored.
const discardUpload = (file) => {
  if (!file) return;
  fs.rm(file.path, { force: true }, () => {});
  removeUpload(file.filename);
};

// ---------- posts ----------
// Used by the web app (JWT) and by n8n (x-api-key header).
r.post('/', maybeUpload, userOrApiKey, ah(async (req, res) => {
  const file = req.file;
  try {
    const b = req.body;
    let roomId = b.room_id;
    // n8n convenience: allow room_slug instead of looking up the uuid first.
    if (!isUuid(roomId) && b.room_slug) roomId = (await db.one('SELECT id FROM rooms WHERE slug = $1', [b.room_slug]))?.id;
    if (!isUuid(roomId)) throw bad('room_id (or room_slug) is required');
    const room = await db.one('SELECT id FROM rooms WHERE id = $1', [roomId]);
    if (!room) throw notFound('Room');

    const type = oneOf(b.type || 'discussion', 'type', ['discussion', 'feedback_request']);
    const title = str(b.title, 'Title', { max: 200 }) || '';
    const content = str(b.content, 'Content', { max: 10000 }) || '';
    let sourceUrl = str(b.source_url, 'Source URL', { max: 2000, optional: true });
    if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) throw bad('Source URL must start with http(s)://');
    // Cover images are only accepted from the ingest pipeline (API key), never
    // from browsers, so users can't make other people's clients fetch URLs.
    let coverUrl = req.viaApiKey ? str(b.cover_url, 'Cover URL', { max: 2000, optional: true }) : null;
    if (coverUrl && !/^https:\/\//i.test(coverUrl)) coverUrl = null;

    let assetType = null;
    let imageUrl = null;
    let assetMime = null;
    let extra = { roast_level: null, target_role: null, job_description: null };
    if (type === 'feedback_request') {
      assetType = oneOf(b.asset_type, 'asset_type', ['resume', 'pitch_deck']);
      ({ imageUrl, assetMime } = await saveUpload(file));
      extra = feedbackFields(b);
      sourceUrl = null;
    } else if (!title && !content) {
      throw bad('Write something first');
    }

    const result = await db.tx(async (t) => {
      const ins = await t.query(
        `INSERT INTO posts (room_id, author_id, type, asset_type, title, content, image_url, asset_mime, source_url, cover_url,
                            roast_level, target_role, job_description, category)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                 CASE WHEN (SELECT slug FROM rooms WHERE id = $1) = 'ai-tech-news' THEN $14 ELSE NULL END)
         ON CONFLICT (room_id, source_url) WHERE source_url IS NOT NULL DO NOTHING
         RETURNING id`,
        [roomId, req.user.id, type, assetType, title, content, imageUrl, assetMime, sourceUrl, coverUrl,
         extra.roast_level, extra.target_role, extra.job_description, classify({ title, summary: content })],
      );
      if (!ins.rows.length) return { duplicate: true };
      await t.query('INSERT INTO room_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [roomId, req.user.id]);
      return { post: await getPost(ins.rows[0].id, req.user.id, t) };
    });

    if (result.duplicate) {
      // Idempotent for retries / repeated n8n runs: report the existing post.
      const existing = await db.one('SELECT id, author_id FROM posts WHERE room_id = $1 AND source_url = $2', [roomId, sourceUrl]);
      // Re-running the ingest enriches the bot's own posts (better summary,
      // a cover image that wasn't found last time). Human posts are never touched.
      if (req.viaApiKey && existing.author_id === req.user.id) {
        await db.query(
          `UPDATE posts SET cover_url = COALESCE(cover_url, $2), content = CASE WHEN $3 <> '' THEN $3 ELSE content END WHERE id = $1`,
          [existing.id, coverUrl, content],
        );
      }
      return res.status(200).json({ duplicate: true, post: await getPost(existing.id, req.user.id) });
    }
    emitToRoom(roomId, 'post:created', { post: { ...result.post, voted: false } });
    res.status(201).json({ post: result.post });
  } catch (err) {
    discardUpload(file);
    throw err;
  }
}));

// The signed-in user's saved posts, newest save first.
r.get('/saved', requireAuth, ah(async (req, res) => {
  const posts = await db.many(
    `SELECT ${POST_SELECT} JOIN post_saves s ON s.post_id = p.id AND s.user_id = $1
     ORDER BY s.created_at DESC LIMIT 100`,
    [req.user.id],
  );
  res.json({ posts: posts.map(({ _ts, ...p }) => p) });
}));

r.get('/:id', ah(async (req, res) => {
  const post = await getPost(uuidParam(req.params.id), req.user?.id);
  if (!post) throw notFound('Post');
  const [pins, comments, room] = await Promise.all([
    db.many(
      `SELECT pi.*, u.name AS author_name FROM pins pi LEFT JOIN users u ON u.id = pi.created_by
       WHERE pi.post_id = $1 ORDER BY pi.created_at ASC, pi.id ASC`,
      [post.id],
    ),
    db.many(`SELECT ${COMMENT_SELECT} WHERE c.post_id = $2 ORDER BY c.created_at ASC, c.id ASC`, [req.user?.id ?? null, post.id]),
    db.one('SELECT id, slug, name FROM rooms WHERE id = $1', [post.room_id]),
  ]);
  const [versions, scores, outcomes] = post.type === 'feedback_request'
    ? await Promise.all([versionsOf(post), scoreSummary(post.id, req.user?.id), outcomesOf(rootOf(post))])
    : [[], null, []];
  res.json({ post, pins, comments, room, versions, scores, outcomes });
}));

r.delete('/:id', requireAuth, ah(async (req, res) => {
  const post = await db.one('SELECT * FROM posts WHERE id = $1', [uuidParam(req.params.id)]);
  if (!post) throw notFound('Post');
  if (post.author_id !== req.user.id) throw forbidden('You can only delete your own posts');
  await db.query('DELETE FROM posts WHERE id = $1', [post.id]);
  if (post.image_url) removeUpload(post.image_url);
  emitToRoom(post.room_id, 'post:deleted', { postId: post.id });
  emitToPost(post.id, 'post:deleted', { postId: post.id });
  res.json({ ok: true });
}));

// Votes are "set desired state" (voted: true/false), not toggles, so retries and
// double-clicks are idempotent. The (post_id, user_id) primary key + conditional
// counter update inside one transaction makes concurrent votes race-free.
r.put('/:id/vote', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  const want = req.body.voted !== false;
  const upvotes = await db.tx(async (t) => {
    const changed = want
      ? await t.query('INSERT INTO post_votes (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1', [post.id, req.user.id])
      : await t.query('DELETE FROM post_votes WHERE post_id = $1 AND user_id = $2 RETURNING 1', [post.id, req.user.id]);
    if (changed.rows.length) {
      return (await t.query(`UPDATE posts SET upvotes = upvotes + $2 WHERE id = $1 RETURNING upvotes`, [post.id, want ? 1 : -1])).rows[0].upvotes;
    }
    return (await t.query('SELECT upvotes FROM posts WHERE id = $1', [post.id])).rows[0].upvotes;
  });
  const payload = { postId: post.id, upvotes };
  emitToRoom(post.room_id, 'post:voted', payload);
  emitToPost(post.id, 'post:voted', payload);
  res.json({ ...payload, voted: want });
}));

// Idempotent "set state" like votes: PUT { saved: true | false }.
r.put('/:id/save', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  const want = req.body.saved !== false;
  if (want) await db.query('INSERT INTO post_saves (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [post.id, req.user.id]);
  else await db.query('DELETE FROM post_saves WHERE post_id = $1 AND user_id = $2', [post.id, req.user.id]);
  res.json({ postId: post.id, saved: want });
}));

// ---------- roast-my-resume extras ----------
// Edit what the poster asked for (roast level, target role, job description).
r.patch('/:id', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  if (post.author_id !== req.user.id) throw forbidden('Only the author can edit this post');
  if (post.type !== 'feedback_request') throw bad('Only feedback requests have these settings');
  const f = feedbackFields(req.body, true);
  const keys = Object.keys(f);
  if (!keys.length) throw bad('Nothing to change');
  await db.query(
    `UPDATE posts SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
    [post.id, ...keys.map((k) => f[k])],
  );
  const updated = await getPost(post.id, req.user.id);
  emitToPost(post.id, 'post:updated', { post: updated });
  res.json({ post: updated });
}));

// Scorecard: each reviewer rates four things 1-5. PUT replaces your scores.
r.put('/:id/score', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  if (post.type !== 'feedback_request') throw bad('Only feedback requests can be scored');
  if (post.author_id === req.user.id) throw forbidden('You can’t score your own post');
  const v = Object.fromEntries(SCORE_KEYS.map((k) => {
    const n = Number(req.body[k]);
    if (!Number.isInteger(n) || n < 1 || n > 5) throw bad(`Give ${k} a score from 1 to 5`);
    return [k, n];
  }));
  await db.query(
    `INSERT INTO post_scores (post_id, user_id, clarity, impact, format, relevance) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (post_id, user_id) DO UPDATE SET clarity = $3, impact = $4, format = $5, relevance = $6, updated_at = now()`,
    [post.id, req.user.id, v.clarity, v.impact, v.format, v.relevance],
  );
  const summary = await scoreSummary(post.id, null);
  emitToPost(post.id, 'post:scored', { postId: post.id, count: summary.count, avg: summary.avg });
  res.json({ scores: { ...summary, mine: v } });
}));

// Upload v2, v3, ... of a document. Reviewers of earlier versions are told.
r.post('/:id/versions', requireAuth, upload.single('file'), ah(async (req, res) => {
  const file = req.file;
  try {
    const prev = await requirePost(req.params.id);
    if (prev.author_id !== req.user.id) throw forbidden('Only the author can upload a new version');
    if (prev.type !== 'feedback_request') throw bad('Only feedback requests have versions');
    const { imageUrl, assetMime } = await saveUpload(file);
    const root = rootOf(prev);
    const post = await db.tx(async (t) => {
      const { v } = (await t.query('SELECT max(version)::int AS v FROM posts WHERE id = $1 OR version_root = $1', [root])).rows[0];
      const { id } = (await t.query(
        `INSERT INTO posts (room_id, author_id, type, asset_type, title, content, image_url, asset_mime,
                            roast_level, target_role, job_description, version, version_root)
         VALUES ($1, $2, 'feedback_request', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [prev.room_id, req.user.id, prev.asset_type, prev.title, str(req.body.content, 'Notes', { max: 10000 }) || prev.content,
          imageUrl, assetMime, prev.roast_level, prev.target_role, prev.job_description, v + 1, root],
      )).rows[0];
      return getPost(id, req.user.id, t);
    });
    emitToRoom(post.room_id, 'post:created', { post: { ...post, voted: false } });
    notify(await reviewersOf(root), {
      kind: 'new_version', postId: post.id, actorId: req.user.id,
      body: `${req.user.name} uploaded version ${post.version} of the ${docLabel(post)} you reviewed`,
    }).catch((e) => console.error('[notify]', e));
    res.status(201).json({ post });
  } catch (err) {
    discardUpload(file);
    throw err;
  }
}));

// "Ready for another look": ping everyone who reviewed any version.
r.post('/:id/ping-reviewers', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  if (post.author_id !== req.user.id) throw forbidden('Only the author can ask for another look');
  const claimed = await db.one(
    `UPDATE posts SET pinged_at = now() WHERE id = $1 AND (pinged_at IS NULL OR pinged_at < now() - interval '10 minutes') RETURNING id`,
    [post.id],
  );
  if (!claimed) throw new HttpError(429, 'You asked a few minutes ago. Give reviewers a little time.');
  const reviewers = await reviewersOf(rootOf(post));
  await notify(reviewers, {
    kind: 'another_look', postId: post.id, actorId: req.user.id,
    body: `${req.user.name} made changes and asked for another look at their ${docLabel(post)}`,
  });
  res.json({ notified: reviewers.filter((id) => id !== req.user.id).length });
}));

// ---------- outcomes: "I got the interview" ----------
const OUTCOME_KINDS = Object.keys(OUTCOME_POINTS);
const OUTCOME_TEXT = { interview: 'an interview', offer: 'an offer' };
const outcomesOf = (rootId) => db.many(
  `SELECT o.id, o.kind, o.company, o.created_at, (SELECT count(*)::int FROM outcome_credits c WHERE c.outcome_id = o.id) AS credited
   FROM outcomes o WHERE o.root_id = $1 ORDER BY o.created_at`,
  [rootId],
);

// The author reports an interview or offer. Everyone who reviewed any version
// gets karma (once per kind per document) and a notification saying so.
r.post('/:id/outcomes', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  if (post.author_id !== req.user.id) throw forbidden('Only the author can report an outcome');
  if (post.type !== 'feedback_request') throw bad('Only feedback requests have outcomes');
  const kind = oneOf(req.body.kind, 'kind', OUTCOME_KINDS);
  const company = str(req.body.company, 'Company', { max: 80, optional: true });
  const root = rootOf(post);
  const reviewers = (await reviewersOf(root)).filter((id) => id !== post.author_id);
  const points = OUTCOME_POINTS[kind];

  const result = await db.tx(async (t) => {
    const o = (await t.query(
      `INSERT INTO outcomes (root_id, post_id, author_id, kind, company) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (root_id, kind) DO NOTHING RETURNING *`,
      [root, post.id, req.user.id, kind, company],
    )).rows[0];
    if (!o) {
      // Already reported: only the company name can change, and nobody is credited twice.
      await t.query('UPDATE outcomes SET company = $3 WHERE root_id = $1 AND kind = $2', [root, kind, company]);
      return { created: false };
    }
    for (const uid of reviewers) {
      await t.query('INSERT INTO outcome_credits (outcome_id, user_id, points) VALUES ($1, $2, $3)', [o.id, uid, points]);
      await t.query('UPDATE users SET reputation = reputation + $2 WHERE id = $1', [uid, points]);
    }
    return { created: true };
  });

  const outcomes = await outcomesOf(root);
  emitToPost(post.id, 'post:outcomes', { postId: post.id, outcomes });
  if (result.created) {
    const at = company ? ` at ${company}` : '';
    notify(reviewers, {
      kind: 'outcome', postId: post.id, actorId: req.user.id,
      body: `Your review helped ${req.user.name} get ${OUTCOME_TEXT[kind]}${at}. +${points} karma`,
    }).catch((e) => console.error('[notify]', e));
  }
  res.status(result.created ? 201 : 200).json({ outcomes, credited: result.created ? reviewers.length : 0 });
}));

// Undo a mistaken report: takes back exactly the karma it gave.
r.delete('/:id/outcomes/:kind', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  if (post.author_id !== req.user.id) throw forbidden('Only the author can change outcomes');
  const kind = oneOf(req.params.kind, 'kind', OUTCOME_KINDS);
  const root = rootOf(post);
  await db.tx(async (t) => {
    const o = (await t.query('SELECT id FROM outcomes WHERE root_id = $1 AND kind = $2 FOR UPDATE', [root, kind])).rows[0];
    if (!o) return;
    await t.query(
      `UPDATE users u SET reputation = GREATEST(u.reputation - c.points, 0) FROM outcome_credits c WHERE c.outcome_id = $1 AND c.user_id = u.id`,
      [o.id],
    );
    await t.query('DELETE FROM outcomes WHERE id = $1', [o.id]);
  });
  const outcomes = await outcomesOf(root);
  emitToPost(post.id, 'post:outcomes', { postId: post.id, outcomes });
  res.json({ outcomes });
}));

// AI rewrite for one pin. The client sends the text near the pin (for Groq)
// and/or a crop of the page around it (for Claude).
const aiLimiter = rateLimit({
  windowMs: 60 * 1000, limit: Number(process.env.AI_RATE_LIMIT) || 6, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  message: { error: 'That’s a lot of AI suggestions at once. Try again in a minute.' },
});
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

r.post('/:id/pins/:pinId/rewrite', requireAuth, aiLimiter, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  const pinId = uuidParam(req.params.pinId, 'pin id');
  const root = await db.one(
    'SELECT * FROM comments WHERE pin_id = $1 AND post_id = $2 AND parent_comment_id IS NULL ORDER BY created_at LIMIT 1',
    [pinId, post.id],
  );
  if (!root) throw notFound('Pin');
  const ask = { comment: root.text, targetRole: post.target_role, docLabel: docLabel(post) };

  let text;
  // Free path: the words near the pin (read in the browser), sent to Groq.
  if (textAiEnabled() && typeof req.body.pinned_text === 'string') {
    text = await suggestRewriteFromText({
      ...ask,
      pinnedText: str(req.body.pinned_text, 'Pinned text', { max: 2000 }),
      nearbyText: str(req.body.nearby_text, 'Nearby text', { max: 4000, optional: true }),
    });
  } else {
    // Claude path: an image of the page around the pin.
    const mediaType = oneOf(req.body.media_type, 'media_type', IMAGE_TYPES);
    const imageBase64 = String(req.body.image || '').replace(/^data:[^,]+,/, '');
    if (!imageBase64 || imageBase64.length > 4_000_000 || !/^[A-Za-z0-9+/=]+$/.test(imageBase64)) throw bad('Send the page crop as a base64 image under 3 MB');
    text = await suggestRewrite({ ...ask, imageBase64, mediaType });
  }
  const ai = await db.one("SELECT id FROM users WHERE email = 'ai@peer.local'");
  const comment = await db.tx(async (t) => {
    const { id } = (await t.query(
      `INSERT INTO comments (post_id, pin_id, user_id, text, parent_comment_id, is_ai) VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
      [post.id, pinId, ai.id, text, root.id],
    )).rows[0];
    await t.query('UPDATE posts SET comment_count = comment_count + 1 WHERE id = $1', [post.id]);
    return getComment(id, req.user.id, t);
  });
  emitToPost(post.id, 'comment:created', { comment: { ...comment, voted: false } });
  emitToRoom(post.room_id, 'post:commented', { postId: post.id });
  res.status(201).json({ comment });
}));

// ---------- comments & pins ----------
const nonceOf = (v) => (typeof v === 'string' && v.length <= 64 ? v : null);

r.post('/:id/comments', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  const text = str(req.body.text, 'Comment', { min: 1, max: 4000 });
  const parentId = req.body.parent_comment_id || null;
  const nonce = nonceOf(req.body.client_nonce);

  const comment = await db.tx(async (t) => {
    let pinId = null;
    if (parentId) {
      const parent = (await t.query('SELECT id, post_id, pin_id FROM comments WHERE id = $1', [uuidParam(parentId, 'parent id')])).rows[0];
      if (!parent || parent.post_id !== post.id) throw bad('Reply target not found on this post');
      pinId = parent.pin_id; // replies stay in the pin's thread
    }
    const { id } = (await t.query(
      `INSERT INTO comments (post_id, pin_id, user_id, text, parent_comment_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [post.id, pinId, req.user.id, text, parentId],
    )).rows[0];
    await t.query('UPDATE posts SET comment_count = comment_count + 1 WHERE id = $1', [post.id]);
    return getComment(id, req.user.id, t);
  });

  emitToPost(post.id, 'comment:created', { comment: { ...comment, voted: false }, nonce });
  emitToRoom(post.room_id, 'post:commented', { postId: post.id });
  res.status(201).json({ comment, nonce });
}));

r.post('/:id/pins', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  if (post.type !== 'feedback_request') throw bad('Pins are only allowed on feedback requests');
  const x = num01(req.body.x, 'x');
  const y = num01(req.body.y, 'y');
  const page = Number.isInteger(Number(req.body.page)) && Number(req.body.page) >= 0 ? Number(req.body.page) : 0;
  const text = str(req.body.text, 'Comment', { min: 1, max: 4000 });
  const tag = tagOf(req.body.tag);
  const nonce = nonceOf(req.body.client_nonce);

  // Pin + its first comment are created atomically: no orphan pins.
  const { pin, comment } = await db.tx(async (t) => {
    const pin = (await t.query(
      'INSERT INTO pins (post_id, page, x, y, created_by, tag) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
      [post.id, page, x, y, req.user.id, tag],
    )).rows[0];
    const { id } = (await t.query(
      'INSERT INTO comments (post_id, pin_id, user_id, text) VALUES ($1, $2, $3, $4) RETURNING id',
      [post.id, pin.id, req.user.id, text],
    )).rows[0];
    await t.query('UPDATE posts SET comment_count = comment_count + 1 WHERE id = $1', [post.id]);
    return { pin: { ...pin, author_name: req.user.name }, comment: await getComment(id, req.user.id, t) };
  });

  emitToPost(post.id, 'pin:created', { pin, comment: { ...comment, voted: false }, nonce });
  emitToRoom(post.room_id, 'post:commented', { postId: post.id });
  notify([post.author_id], {
    kind: 'new_pin', postId: post.id, actorId: req.user.id,
    body: `${req.user.name} left a comment on page ${page + 1} of your ${docLabel(post)}`,
  }).catch((e) => console.error('[notify]', e));
  res.status(201).json({ pin, comment, nonce });
}));

r.patch('/:id/pins/:pinId', requireAuth, ah(async (req, res) => {
  const post = await requirePost(req.params.id);
  const pinId = uuidParam(req.params.pinId, 'pin id');
  const { pin, credit } = await db.tx(async (t) => {
    const cur = (await t.query('SELECT * FROM pins WHERE id = $1 AND post_id = $2 FOR UPDATE', [pinId, post.id])).rows[0];
    if (!cur) throw notFound('Pin');
    const isOwner = req.user.id === post.author_id;
    const isCreator = req.user.id === cur.created_by;
    const hasResolved = typeof req.body.resolved === 'boolean';
    const hasTag = 'tag' in req.body;
    if (!hasResolved && !hasTag) throw bad('Nothing to change');
    if (hasResolved && !isOwner && !isCreator) throw forbidden('Only the post author or pin creator can resolve this');
    if (hasTag && !isCreator) throw forbidden('Only the person who left this comment can change its tag');
    const resolved = hasResolved ? req.body.resolved : cur.resolved;
    const tag = hasTag ? tagOf(req.body.tag) : cur.tag;
    // Reputation: +3 the first time the author marks someone else's comment fixed;
    // taken back if it's reopened.
    let credited = cur.credited;
    let credit = 0;
    const reviewerIsOther = cur.created_by && cur.created_by !== post.author_id;
    if (reviewerIsOther && resolved && !cur.resolved && isOwner && !credited) { credited = true; credit = 3; }
    if (reviewerIsOther && !resolved && cur.resolved && credited) { credited = false; credit = -3; }
    const pin = (await t.query(
      'UPDATE pins SET resolved = $2, tag = $3, credited = $4 WHERE id = $1 RETURNING *',
      [pinId, resolved, tag, credited],
    )).rows[0];
    if (credit) await t.query('UPDATE users SET reputation = GREATEST(reputation + $2, 0) WHERE id = $1', [cur.created_by, credit]);
    return { pin, credit };
  });
  emitToPost(post.id, 'pin:updated', { pin });
  if (credit > 0) {
    notify([pin.created_by], {
      kind: 'resolved', postId: post.id, actorId: req.user.id,
      body: `${req.user.name} marked your comment as fixed (+3 reputation)`,
    }).catch((e) => console.error('[notify]', e));
  }
  res.json({ pin });
}));

export default r;

// ---------- comment-level routes (mounted at /api/comments) ----------
export const commentsRouter = Router();

commentsRouter.put('/:id/vote', requireAuth, ah(async (req, res) => {
  const id = uuidParam(req.params.id);
  const want = req.body.voted !== false;
  const result = await db.tx(async (t) => {
    const c = (await t.query('SELECT id, post_id, user_id, is_ai FROM comments WHERE id = $1', [id])).rows[0];
    if (!c) throw notFound('Comment');
    const changed = want
      ? await t.query('INSERT INTO comment_votes (comment_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1', [id, req.user.id])
      : await t.query('DELETE FROM comment_votes WHERE comment_id = $1 AND user_id = $2 RETURNING 1', [id, req.user.id]);
    // Reputation: +1 per upvote from someone else (AI suggestions don't count).
    if (changed.rows.length && c.user_id && c.user_id !== req.user.id && !c.is_ai) {
      await t.query('UPDATE users SET reputation = GREATEST(reputation + $2, 0) WHERE id = $1', [c.user_id, want ? 1 : -1]);
    }
    const upvotes = changed.rows.length
      ? (await t.query('UPDATE comments SET upvotes = upvotes + $2 WHERE id = $1 RETURNING upvotes', [id, want ? 1 : -1])).rows[0].upvotes
      : (await t.query('SELECT upvotes FROM comments WHERE id = $1', [id])).rows[0].upvotes;
    return { postId: c.post_id, upvotes };
  });
  emitToPost(result.postId, 'comment:voted', { commentId: id, upvotes: result.upvotes });
  res.json({ commentId: id, upvotes: result.upvotes, voted: want });
}));

commentsRouter.delete('/:id', requireAuth, ah(async (req, res) => {
  const id = uuidParam(req.params.id);
  const c = await db.one('SELECT * FROM comments WHERE id = $1', [id]);
  if (!c) throw notFound('Comment');
  if (c.user_id !== req.user.id) throw forbidden('You can only delete your own comments');
  await db.tx(async (t) => {
    // Deleting a pin's root comment removes the whole pin thread.
    const removed = c.pin_id && !c.parent_comment_id
      ? (await t.query('WITH d AS (DELETE FROM comments WHERE pin_id = $1 RETURNING 1) SELECT count(*)::int AS n FROM d', [c.pin_id])).rows[0].n
      : (await t.query(
          `WITH RECURSIVE tree AS (SELECT id FROM comments WHERE id = $1
             UNION ALL SELECT ch.id FROM comments ch JOIN tree ON ch.parent_comment_id = tree.id)
           SELECT count(*)::int AS n FROM tree`, [id])).rows[0].n;
    if (c.pin_id && !c.parent_comment_id) await t.query('DELETE FROM pins WHERE id = $1', [c.pin_id]);
    else await t.query('DELETE FROM comments WHERE id = $1', [id]);
    await t.query('UPDATE posts SET comment_count = GREATEST(comment_count - $2, 0) WHERE id = $1', [c.post_id, removed]);
  });
  emitToPost(c.post_id, 'comment:deleted', { commentId: id, pinId: c.pin_id && !c.parent_comment_id ? c.pin_id : null });
  res.json({ ok: true });
}));
