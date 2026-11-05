import http from 'node:http';
import { config } from './config.js';
import { initDb, db } from './db.js';
import { initRealtime, closeRealtime } from './realtime.js';
import { seed } from './seed.js';
import { createApp } from './app.js';
import { storageKind } from './storage.js';
import { startEventReminders } from './routes/events.js';
import { startNewsSchedule } from './news/ingest.js';

await initDb();
await seed();

const server = http.createServer(createApp());
initRealtime(server);
server.listen(config.port, () => console.log(`[peer] API on http://localhost:${config.port} (uploads: ${storageKind()})`));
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
