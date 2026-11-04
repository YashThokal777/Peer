import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { initDb, db } from './db.js';
import { optionalAuth } from './auth.js';
import { errorHandler } from './http.js';
import { initRealtime, closeRealtime } from './realtime.js';
import { seed } from './seed.js';
import authRoutes from './routes/auth.js';
import roomRoutes from './routes/rooms.js';
import postRoutes, { commentsRouter } from './routes/posts.js';
import notificationRoutes from './routes/notifications.js';
import newsRoutes from './routes/news.js';
import reviewRoutes from './routes/reviews.js';
import userRoutes from './routes/users.js';
import eventRoutes, { startEventReminders } from './routes/events.js';
import { startNewsSchedule } from './news/ingest.js';

await initDb();
await seed();

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: config.clientOrigin, credentials: true }));
// AI rewrite requests carry a page crop; everything else stays small.
app.use(/^\/api\/posts\/[^/]+\/pins\/[^/]+\/rewrite$/, express.json({ limit: '4mb' }));
app.use(express.json({ limit: '200kb' }));

app.get('/api/health', async (_req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

app.use('/uploads', express.static(config.uploadDir, { maxAge: '7d', immutable: true, fallthrough: false }));
app.use('/api', optionalAuth);
app.use('/api/auth', authRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/comments', commentsRouter);
app.use('/api/notifications', notificationRoutes);
app.use('/api/news', newsRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/users', userRoutes);
app.use('/api/events', eventRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// In production the server also serves the built React app.
if (fs.existsSync(config.clientDist)) {
  app.use(express.static(config.clientDist, { index: false, maxAge: '1h' }));
  app.get('*', (_req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
}

app.use(errorHandler);

const server = http.createServer(app);
initRealtime(server);
server.listen(config.port, () => console.log(`[peer] API on http://localhost:${config.port}`));
const stopNews = startNewsSchedule();
const stopEvents = startEventReminders();

async function shutdown(signal) {
  stopNews();
  stopEvents();
  console.log(`[peer] ${signal} received, shutting down`);
  server.close();
  await closeRealtime();
  await db.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
