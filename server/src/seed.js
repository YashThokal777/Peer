// First-boot seed. Runs only when there are no rooms yet.
import bcrypt from 'bcryptjs';
import { db } from './db.js';
import { config } from './config.js';

const ROOMS = [
  { slug: 'ai-tech-news', name: 'AI / Tech News', topic: 'news', description: 'Short, auto-curated summaries of what is happening in AI and tech. Fed by an n8n workflow.' },
  { slug: 'roast-my-resume', name: 'Roast my resume', topic: 'feedback', description: 'Upload your resume, get pinned, specific feedback. Be kind, be precise.' },
  { slug: 'roast-my-pitch-deck', name: 'Roast my pitch deck', topic: 'feedback', description: 'Share a deck as PDF; reviewers pin comments on individual slides.' },
  { slug: 'startup-chat', name: 'Startup chat', topic: 'startups', description: 'Building something? Talk shop: hiring, fundraising, launches.' },
];

// Local-dev demo accounts so you can test collaboration in two browsers.
// Never created in production.
export const DEMO_USERS = [
  { name: 'Ada', email: 'ada@peer.test', password: 'peer-demo-ada' },
  { name: 'Linus', email: 'linus@peer.test', password: 'peer-demo-linus' },
];

export async function seed() {
  await db.query(
    `INSERT INTO users (name, email, is_bot) VALUES ('Peer News Bot', 'newsbot@peer.local', true)
     ON CONFLICT (email) DO NOTHING`,
  );
  // Author of AI rewrite suggestions, so they look like (and are votable as) comments.
  await db.query(
    `INSERT INTO users (name, email, is_bot) VALUES ('Peer AI', 'ai@peer.local', true)
     ON CONFLICT (email) DO NOTHING`,
  );
  const { n } = await db.one('SELECT count(*)::int AS n FROM rooms');
  if (n > 0) return;

  const bot = await db.one("SELECT id FROM users WHERE email = 'newsbot@peer.local'");
  const demo = [];
  if (!config.isProd) {
    for (const u of DEMO_USERS) {
      const row = await db.one(
        `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        [u.name, u.email, await bcrypt.hash(u.password, 10)],
      );
      demo.push(row.id);
    }
  }

  for (const room of ROOMS) {
    const { id } = await db.one(
      'INSERT INTO rooms (slug, name, topic, description, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [room.slug, room.name, room.topic, room.description, bot.id],
    );
    for (const uid of [bot.id, ...demo]) {
      await db.query('INSERT INTO room_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, uid]);
    }
    if (room.slug === 'ai-tech-news') {
      await db.query(
        `INSERT INTO posts (room_id, author_id, type, title, content) VALUES ($1, $2, 'discussion', $3, $4)`,
        [id, bot.id, 'Welcome to AI / Tech News',
          'This room is filled automatically. Run `npm --prefix server run ingest:hn` or import n8n/peer-news-workflow.json into n8n to pull the latest Hacker News stories here every 2 hours.'],
      );
    }
  }
  console.log('[seed] created default rooms' + (demo.length ? ' and demo users' : ''));
}
