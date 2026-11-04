// Socket.io layer. REST stays the source of truth for writes (validated,
// transactional); sockets broadcast the committed result + ephemeral
// collaboration signals (presence, live cursors, typing).
import { Server } from 'socket.io';
import { config } from './config.js';
import { db } from './db.js';
import { userFromToken } from './auth.js';
import { isUuid } from './http.js';

let io = null;

export const emitToRoom = (roomId, event, payload) => io?.to(`room:${roomId}`).emit(event, payload);
export const emitToPost = (postId, event, payload) => io?.to(`post:${postId}`).emit(event, payload);
export const emitToUser = (userId, event, payload) => io?.to(`user:${userId}`).emit(event, payload);

async function presence(postId) {
  const sockets = await io.in(`post:${postId}`).fetchSockets();
  const users = new Map();
  for (const s of sockets) if (s.data.user) users.set(s.data.user.id, s.data.user);
  io.to(`post:${postId}`).emit('presence', { postId, users: [...users.values()] });
}

const clamp01 = (n) => Math.min(1, Math.max(0, Number(n) || 0));

export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: config.clientOrigin, credentials: true },
    // Recover missed events after short network blips without a full refetch.
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60 * 1000 },
    pingInterval: 20000,
    pingTimeout: 20000,
  });

  io.use(async (socket, next) => {
    const u = await userFromToken(socket.handshake.auth?.token).catch(() => null);
    socket.data.user = u ? { id: u.id, name: u.name, avatar_url: u.avatar_url } : null;
    next(); // anonymous sockets may watch but not appear in presence
  });

  io.on('connection', (socket) => {
    // Private channel for notifications.
    if (socket.data.user) socket.join(`user:${socket.data.user.id}`);
    socket.on('room:watch', (roomId) => isUuid(roomId) && socket.join(`room:${roomId}`));
    socket.on('room:unwatch', (roomId) => isUuid(roomId) && socket.leave(`room:${roomId}`));

    socket.on('post:join', async (postId, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!isUuid(postId)) return reply({ ok: false, error: 'bad id' });
      const exists = await db.one('SELECT 1 AS ok FROM posts WHERE id = $1', [postId]).catch(() => null);
      if (!exists) return reply({ ok: false, error: 'not found' });
      await socket.join(`post:${postId}`);
      reply({ ok: true });
      presence(postId);
    });

    socket.on('post:leave', async (postId) => {
      if (!isUuid(postId)) return;
      await socket.leave(`post:${postId}`);
      if (socket.data.user) socket.to(`post:${postId}`).emit('cursor:gone', { userId: socket.data.user.id });
      presence(postId);
    });

    // Ephemeral + high frequency: volatile (dropped if the client is busy), never persisted.
    socket.on('cursor', (m) => {
      const user = socket.data.user;
      if (!user || !m || !socket.rooms.has(`post:${m.postId}`)) return;
      socket.volatile.to(`post:${m.postId}`).emit('cursor', {
        userId: user.id, name: user.name, page: Math.max(0, Number(m.page) | 0), x: clamp01(m.x), y: clamp01(m.y),
      });
    });

    socket.on('typing', (m) => {
      const user = socket.data.user;
      if (!user || !m || !socket.rooms.has(`post:${m.postId}`)) return;
      socket.to(`post:${m.postId}`).emit('typing', { userId: user.id, name: user.name, target: String(m.target || '').slice(0, 64) });
    });

    socket.on('disconnecting', () => {
      const posts = [...socket.rooms].filter((r) => r.startsWith('post:')).map((r) => r.slice(5));
      setImmediate(() => {
        for (const postId of posts) {
          if (socket.data.user) io.to(`post:${postId}`).emit('cursor:gone', { userId: socket.data.user.id });
          presence(postId);
        }
      });
    });
  });

  return io;
}

export const closeRealtime = () => new Promise((resolve) => (io ? io.close(() => resolve()) : resolve()));
