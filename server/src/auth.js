import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { config } from './config.js';
import { db } from './db.js';
import { HttpError } from './http.js';

import { levelOf } from './levels.js';

// The signed-in user's own view of their account (includes email).
export const publicUser = (u) => u && {
  id: u.id, name: u.name, email: u.email, avatar_url: u.avatar_url, is_bot: u.is_bot,
  reputation: u.reputation ?? 0, level: levelOf(u.reputation ?? 0).id, news_categories: u.news_categories ?? [],
  headline: u.headline ?? null, linkedin_url: u.linkedin_url ?? null, review_roles: u.review_roles ?? [],
  linkedin_verified: !!u.linkedin_sub, has_password: !!u.password_hash,
  connected: { linkedin: !!u.linkedin_sub, google: !!u.google_sub, github: !!u.github_sub },
};

export const signToken = (user) =>
  jwt.sign({ sub: user.id, name: user.name }, config.jwtSecret, { expiresIn: config.jwtTtl });

export async function userFromToken(token) {
  if (!token) return null;
  try {
    const { sub } = jwt.verify(token, config.jwtSecret);
    return await db.one('SELECT * FROM users WHERE id = $1', [sub]);
  } catch {
    return null;
  }
}

const bearer = (req) => {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
};

/** Attach req.user if a valid token is present; never rejects. */
export async function optionalAuth(req, _res, next) {
  try {
    req.user = await userFromToken(bearer(req));
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in'));
  next();
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Accept a user JWT, or the ingest API key (acts as the news bot user). */
export async function userOrApiKey(req, _res, next) {
  try {
    const key = req.headers['x-api-key'];
    if (key) {
      if (!safeEqual(key, config.ingestApiKey)) throw new HttpError(401, 'Invalid API key');
      req.user = await db.one("SELECT * FROM users WHERE email = 'newsbot@peer.local'");
      req.viaApiKey = true;
    }
    if (!req.user) throw new HttpError(401, 'Please sign in');
    next();
  } catch (err) {
    next(err);
  }
}
