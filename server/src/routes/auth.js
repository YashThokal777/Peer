import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { db } from '../db.js';
import { ah, bad, str, HttpError } from '../http.js';
import { publicUser, requireAuth, signToken } from '../auth.js';

const r = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

r.post('/register', limiter, ah(async (req, res) => {
  const name = str(req.body.name, 'Name', { min: 1, max: 60 });
  const email = str(req.body.email, 'Email', { min: 3, max: 200 }).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!EMAIL_RE.test(email)) throw bad('Enter a valid email');
  if (password.length < 8) throw bad('Password must be at least 8 characters');

  const hash = await bcrypt.hash(password, 10);
  const user = await db.one(
    `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING *`,
    [name, email, hash],
  );
  if (!user) throw new HttpError(409, 'An account with that email already exists');
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
}));

r.post('/login', limiter, ah(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = await db.one('SELECT * FROM users WHERE email = $1 AND NOT is_bot', [email]);
  const ok = user?.password_hash && (await bcrypt.compare(password, user.password_hash));
  if (!ok) throw new HttpError(401, 'Wrong email or password');
  res.json({ token: signToken(user), user: publicUser(user) });
}));

r.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

export default r;
