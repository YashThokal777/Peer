// Pull stories from every source, classify them and insert them into the
// news room as the news bot. Safe to run often: the (room_id, source_url)
// unique index drops repeats, and article pages are only fetched for stories
// that are new and missing a summary or cover image.
import { db } from '../db.js';
import { classify } from './categories.js';
import { HN_QUERIES, RSS_SOURCES } from './sources.js';

export const NEWS_ROOM_SLUG = 'ai-tech-news';
const PER_SOURCE = Number(process.env.NEWS_PER_SOURCE || 12);
const MAX_AGE_DAYS = Number(process.env.NEWS_MAX_AGE_DAYS || 10);
const UA = 'PeerNewsBot/1.0 (+https://github.com/peer)';
const MAX_HTML = 600_000;

// ---------- text helpers ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
export function decode(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
// Run decode twice: many feeds escape their HTML, then escape the entities inside it.
export const clean = (s = '') => decode(decode(s).replace(/<[^>]+>/g, ' ')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Cards read like Inshorts: about 60 words, cut at a sentence when possible.
export function clip(text, max = 420) {
  if (!text) return '';
  if (text.length <= max) return /[.!?…"')\]]$/.test(text) ? text : `${text}…`;
  const cut = text.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return stop > max * 0.5 ? cut.slice(0, stop + 1) : `${cut.slice(0, cut.lastIndexOf(' ')).trimEnd()}…`;
}

/** Drop tracking parameters and fragments so the same story dedupes across feeds. */
export function normalizeUrl(u) {
  try {
    const url = new URL(u);
    if (!/^https?:$/.test(url.protocol)) return null;
    for (const k of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_|ref$|source$|guccounter)/i.test(k)) url.searchParams.delete(k);
    url.hash = '';
    return url.href;
  } catch { return null; }
}
const httpsOnly = (u) => (u && /^https:\/\//i.test(u) ? u : null);

// ---------- RSS / Atom ----------
const tag = (xml, names) => {
  for (const n of names) {
    const m = xml.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i'));
    if (m && m[1].trim()) return m[1];
  }
  return '';
};
const attr = (xml, re, name) => xml.match(re)?.[0].match(new RegExp(`${name}=["']([^"']+)["']`, 'i'))?.[1];

export function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map((b) => {
    let link = clean(tag(b, ['link']));
    if (!/^https?:/.test(link)) {
      link = attr(b, /<link[^>]*rel=["']alternate["'][^>]*>/i, 'href') || attr(b, /<link[^>]*href=[^>]*>/i, 'href') || clean(tag(b, ['guid', 'id']));
    }
    const html = decode(tag(b, ['content:encoded', 'content', 'description', 'summary']));
    const image = attr(b, /<media:content[^>]*url=[^>]*>/i, 'url')
      || attr(b, /<media:thumbnail[^>]*url=[^>]*>/i, 'url')
      || attr(b, /<enclosure[^>]*type=["']image[^>]*>/i, 'url')
      || html.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1];
    const date = clean(tag(b, ['pubDate', 'published', 'updated', 'dc:date']));
    const t = date ? Date.parse(date) : NaN;
    return {
      title: clean(tag(b, ['title'])),
      url: link ? decode(link).trim() : '',
      summary: clean(html),
      image: image ? decode(image) : null,
      publishedAt: Number.isFinite(t) ? new Date(t) : null,
    };
  }).filter((s) => s.title && s.url);
}

async function fetchText(url, ms = 12000) {
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(ms), headers: { 'user-agent': UA, accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function fromRss(src) {
  const items = parseFeed(await fetchText(src.url));
  return items.slice(0, PER_SOURCE).map((s) => ({ ...s, source: src.name, hint: src.hint }));
}

async function fromHn({ query, hint }) {
  const since = Math.floor(Date.now() / 1000) - 7 * 86400;
  const url = query
    ? `https://hn.algolia.com/api/v1/search?tags=story&query=${encodeURIComponent(query)}&numericFilters=points>40,created_at_i>${since}&hitsPerPage=${PER_SOURCE}`
    : `https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30`;
  const { hits } = JSON.parse(await fetchText(url));
  return hits.filter((h) => h.title).map((h) => ({
    title: clean(h.title),
    url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
    summary: clean(h.story_text || ''),
    image: null,
    publishedAt: h.created_at ? new Date(h.created_at) : null,
    source: 'Hacker News',
    hint,
    hnMeta: `${h.points} points and ${h.num_comments} comments on Hacker News.`,
  }));
}

// ---------- article pages (og:description, og:image) ----------
function meta(html, names) {
  for (const n of names) {
    const t = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*>`, 'i'))?.[0];
    const m = t?.match(/content=(?:"([^"]*)"|'([^']*)')/i);
    if (m?.[1] ?? m?.[2]) return clean(m[1] ?? m[2]);
  }
  return '';
}
async function readArticle(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(6000), headers: { 'user-agent': UA, accept: 'text/html' } });
    if (!res.ok || !/text\/html/i.test(res.headers.get('content-type') || '')) return {};
    let html = '';
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    while (html.length < MAX_HTML) {
      const { done, value } = await reader.read();
      if (done) break;
      html += dec.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) break;
    }
    reader.cancel().catch(() => {});
    let image = meta(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']);
    if (image) { try { image = new URL(image, res.url).href; } catch { image = ''; } }
    return { description: meta(html, ['og:description', 'twitter:description', 'description']), image };
  } catch {
    return {};
  }
}

/** Run `fn` over `items` with at most `n` in flight. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

// ---------- the run ----------
let running = null;

/** Fetch every source and insert new stories. Concurrent calls share one run. */
export function ingestNews({ log = console.log } = {}) {
  running ??= run(log).finally(() => { running = null; });
  return running;
}

async function run(log) {
  const started = Date.now();
  const room = await db.one('SELECT id FROM rooms WHERE slug = $1', [NEWS_ROOM_SLUG]);
  const bot = await db.one("SELECT id FROM users WHERE email = 'newsbot@peer.local'");
  if (!room || !bot) return { created: 0, sources: 0, failed: [] };

  const jobs = [
    ...RSS_SOURCES.map((s) => ({ label: s.name, go: () => fromRss(s) })),
    ...HN_QUERIES.map((q) => ({ label: `HN ${q.query || 'front page'}`, go: () => fromHn(q) })),
  ];
  const failed = [];
  const batches = await pool(jobs, 8, async (j) => {
    try { return await j.go(); } catch (e) { failed.push(`${j.label} (${e.message})`); return []; }
  });

  // Newest first, one entry per normalized URL, nothing older than the window.
  const cutoff = Date.now() - MAX_AGE_DAYS * 86400_000;
  const seen = new Set();
  const stories = [];
  for (const s of batches.flat().sort((a, b) => (b.publishedAt?.getTime() || 0) - (a.publishedAt?.getTime() || 0))) {
    const url = normalizeUrl(s.url);
    if (!url || seen.has(url)) continue;
    if (s.publishedAt && s.publishedAt.getTime() < cutoff) continue;
    if (s.publishedAt && s.publishedAt.getTime() > Date.now() + 3600_000) s.publishedAt = new Date();
    seen.add(url);
    stories.push({ ...s, url });
  }

  // Skip what's already in the room before fetching any article pages.
  const existing = new Set((await db.many(
    'SELECT source_url FROM posts WHERE room_id = $1 AND source_url = ANY($2::text[])', [room.id, stories.map((s) => s.url)],
  )).map((r) => r.source_url));
  const fresh = stories.filter((s) => !existing.has(s.url));

  await pool(fresh, 6, async (s) => {
    if ((s.summary && s.summary.length > 80) && httpsOnly(s.image)) return;
    if (!/^https?:/.test(s.url) || /news\.ycombinator\.com/.test(s.url)) return;
    const a = await readArticle(s.url);
    if (!s.summary || s.summary.length <= 80) s.summary = a.description || s.summary;
    if (!httpsOnly(s.image)) s.image = a.image || s.image;
  });

  let created = 0;
  for (const s of fresh) {
    const summary = clip(s.summary || s.hnMeta || '');
    const r = await db.query(
      `INSERT INTO posts (room_id, author_id, type, title, content, source_url, cover_url, category, published_at, source_name)
       VALUES ($1, $2, 'discussion', $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (room_id, source_url) WHERE source_url IS NOT NULL DO NOTHING RETURNING id`,
      [room.id, bot.id, s.title.slice(0, 200), summary, s.url.slice(0, 2000), httpsOnly(s.image)?.slice(0, 2000) ?? null,
       classify({ title: s.title, summary, hint: s.hint }), s.publishedAt ?? new Date(), s.source],
    );
    if (r.rows.length) created++;
  }

  // Stories from a source that's been removed from the list go, unless
  // someone has already commented on, voted for or saved them.
  await db.query(
    `DELETE FROM posts p WHERE p.room_id = $1 AND p.author_id = $2 AND p.source_name IS NOT NULL
       AND p.source_name <> ALL($3::text[])
       AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.post_id = p.id)
       AND NOT EXISTS (SELECT 1 FROM post_votes v WHERE v.post_id = p.id)
       AND NOT EXISTS (SELECT 1 FROM post_saves s WHERE s.post_id = p.id)`,
    [room.id, bot.id, [...RSS_SOURCES.map((s) => s.name), 'Hacker News']],
  );

  // The bot's posts from before sources were named all came from Hacker News.
  await db.query(
    `UPDATE posts SET source_name = 'Hacker News', published_at = COALESCE(published_at, created_at)
     WHERE room_id = $1 AND author_id = $2 AND source_name IS NULL AND source_url IS NOT NULL`, [room.id, bot.id],
  );

  // Older posts (from n8n or before categories existed) get a category too.
  const untagged = await db.many('SELECT id, title, content FROM posts WHERE room_id = $1 AND category IS NULL', [room.id]);
  for (const p of untagged) {
    await db.query('UPDATE posts SET category = $2 WHERE id = $1', [p.id, classify({ title: p.title, summary: p.content })]);
  }

  const result = { created, seen: stories.length, sources: jobs.length - failed.length, failed, ms: Date.now() - started };
  log(`[news] ${created} new stories from ${result.sources}/${jobs.length} sources in ${Math.round(result.ms / 1000)}s`
    + (failed.length ? `; skipped: ${failed.join(', ')}` : ''));
  return result;
}

/** Ingest on boot and then every NEWS_INTERVAL_MIN minutes (default 30). NEWS_INGEST=off disables it. */
export function startNewsSchedule() {
  if (process.env.NEWS_INGEST === 'off') return () => {};
  const every = Math.max(5, Number(process.env.NEWS_INTERVAL_MIN || 30)) * 60_000;
  const tick = () => ingestNews().catch((e) => console.error('[news] ingest failed:', e.message));
  const first = setTimeout(tick, 3000);
  const timer = setInterval(tick, every);
  first.unref?.(); timer.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
}
