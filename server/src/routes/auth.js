import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { db } from '../db.js';
import { ah, bad, str, HttpError } from '../http.js';
import { publicUser, requireAuth, signToken } from '../auth.js';
import { config } from '../config.js';
import { enabledProviders, finish, getProvider, providerEnabled, providerNames, startUrl } from '../oauth.js';

const r = Router();
// 30 sign-in attempts per 15 minutes per IP. AUTH_RATE_LIMIT overrides it (the tests raise it).
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: Number(process.env.AUTH_RATE_LIMIT) || 30, standardHeaders: true, legacyHeaders: false });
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

// ---------- Sign in with LinkedIn, Google or GitHub ----------
r.get('/providers', (_req, res) => res.json(enabledProviders()));

// Look up the provider named in the path, or stop with a 404.
function provider(req) {
  const name = req.params.provider;
  if (!getProvider(name)) throw new HttpError(404, 'Not found');
  if (!providerEnabled(name)) throw new HttpError(404, `${getProvider(name).label} sign-in isn’t set up on this server`);
  return { name, ...getProvider(name) };
}

// Returns the provider URL to open. With `link: true` (signed in), the account
// is connected to the current user instead of signing in.
r.post('/:provider/start', limiter, (req, res) => {
  const p = provider(req);
  if (req.body?.link && !req.user) throw new HttpError(401, 'Please sign in');
  res.json({ url: startUrl(p.name, res, { next: req.body?.next, linkUserId: req.body?.link ? req.user.id : null }) });
});

const backToApp = (res, name, params) => res.redirect(`${config.publicUrl}/auth/${name}#${new URLSearchParams(params)}`);

r.get('/:provider/callback', limiter, async (req, res) => {
  const name = req.params.provider;
  if (!getProvider(name)) return res.status(404).json({ error: 'Not found' });
  if (!providerEnabled(name)) return backToApp(res, name, { error: `${getProvider(name).label} sign-in isn’t set up on this server` });
  const { label, column } = getProvider(name);
  try {
    const { next, linkUserId, profile } = await finish(name, req, res);
    const owner = await db.one(`SELECT id FROM users WHERE ${column} = $1`, [profile.sub]);

    if (linkUserId) {
      if (owner && owner.id !== linkUserId) return backToApp(res, name, { error: `That ${label} account is already connected to another Peer account.`, next });
      await db.query(`UPDATE users SET ${column} = $2 WHERE id = $1`, [linkUserId, profile.sub]);
      return backToApp(res, name, { linked: '1', next });
    }

    let user = owner && await db.one('SELECT * FROM users WHERE id = $1', [owner.id]);
    if (!user) {
      // Never attach a provider to an existing account by email alone: anyone can
      // register an email here without proving they own it, and would keep their
      // password access to the account afterwards.
      if (profile.email && await db.one('SELECT 1 AS x FROM users WHERE email = $1', [profile.email])) {
        return backToApp(res, name, { error: `An account with this email already exists. Sign in with your password or the way you signed up, then connect ${label} from your profile.`, next });
      }
      user = await db.one(
        `INSERT INTO users (name, email, avatar_url, ${column}) VALUES ($1, $2, $3, $4) RETURNING *`,
        [profile.name, profile.email || `${name}-${profile.sub}@users.peer.local`, profile.picture, profile.sub],
      );
    }
    return backToApp(res, name, { token: signToken(user), next });
  } catch (err) {
    if (!err.userFacing) console.error(`[oauth:${name}]`, err.message);
    return backToApp(res, name, { error: err.userFacing ? err.message : `${label} sign-in failed. Try again.` });
  }
});

// Disconnect. Only allowed when the account keeps another way in, so nobody locks themselves out.
r.delete('/:provider', requireAuth, ah(async (req, res) => {
  const name = req.params.provider;
  const p = getProvider(name);
  if (!p) throw new HttpError(404, 'Not found');
  const others = providerNames.filter((n) => n !== name && req.user[getProvider(n).column]);
  if (!req.user.password_hash && others.length === 0) {
    throw bad(`Set a password or connect another sign-in before disconnecting ${p.label}, or you won’t be able to sign in`);
  }
  const user = await db.one(`UPDATE users SET ${p.column} = NULL WHERE id = $1 RETURNING *`, [req.user.id]);
  res.json({ user: publicUser(user) });
}));

export default r;
