// The Express app, without starting a server, so tests can mount it on any port.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { db } from './db.js';
import { optionalAuth } from './auth.js';
import { errorHandler } from './http.js';
import { serveUpload } from './storage.js';
import { textAiEnabled } from './ai-text.js';
import authRoutes from './routes/auth.js';
import roomRoutes from './routes/rooms.js';
import postRoutes, { commentsRouter } from './routes/posts.js';
import notificationRoutes from './routes/notifications.js';
import newsRoutes from './routes/news.js';
import reviewRoutes from './routes/reviews.js';
import userRoutes from './routes/users.js';
import eventRoutes from './routes/events.js';

export function createApp() {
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

  // Which AI rewrite the client should prepare: page text (Groq), a page image (Claude), or none.
  app.get('/api/ai', (_req, res) => {
    res.json({ rewrite: textAiEnabled() ? 'text' : process.env.ANTHROPIC_API_KEY ? 'image' : null });
  });

  app.get('/uploads/:name', serveUpload);
  app.use('/uploads', (_req, res) => res.status(404).end());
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
  return app;
}
