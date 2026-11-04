// Sign in with LinkedIn (OpenID Connect, scopes: openid profile email).
// Off unless LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET are set.
//
// Flow: the client asks POST /api/auth/linkedin/start for a URL. That sets a
// short-lived httpOnly cookie holding a random nonce, and the same nonce is
// signed into `state`. LinkedIn redirects back to /api/auth/linkedin/callback;
// the state must verify AND match the cookie, so another site can't log a
// victim into the attacker's account (login CSRF).
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';

const COOKIE = 'peer_li';
const AUTH_URL = process.env.LINKEDIN_AUTH_URL || 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = process.env.LINKEDIN_TOKEN_URL || 'https://www.linkedin.com/oauth/v2/accessToken';
const USERINFO_URL = process.env.LINKEDIN_USERINFO_URL || 'https://api.linkedin.com/v2/userinfo';

export const linkedinEnabled = () => !!(config.linkedin.clientId && config.linkedin.clientSecret);
const redirectUri = () => config.linkedin.redirectUri || `${config.publicUrl}/api/auth/linkedin/callback`;

// Only same-site paths, so `next` can't send people to another website.
export const safeNext = (v) => (typeof v === 'string' && /^\/(?!\/)[\w\-./?=&%#]*$/.test(v) ? v : '/');

export function startUrl(res, { next, linkUserId }) {
  const nonce = crypto.randomBytes(16).toString('base64url');
  const state = jwt.sign({ n: nonce, next: safeNext(next), link: linkUserId || null }, config.jwtSecret, { expiresIn: '10m' });
  res.cookie(COOKIE, nonce, { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 10 * 60 * 1000, path: '/api/auth/linkedin' });
  const q = new URLSearchParams({
    response_type: 'code', client_id: config.linkedin.clientId, redirect_uri: redirectUri(), state, scope: 'openid profile email',
  });
  return `${AUTH_URL}?${q}`;
}

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Verify state + cookie, swap the code for tokens, and return the LinkedIn profile. */
export async function finish(req, res) {
  const { code, state, error } = req.query;
  res.clearCookie(COOKIE, { path: '/api/auth/linkedin' });
  if (error) throw Object.assign(new Error('LinkedIn sign-in was cancelled'), { userFacing: true });
  let claims;
  try {
    claims = jwt.verify(String(state || ''), config.jwtSecret);
  } catch {
    throw Object.assign(new Error('That sign-in link expired. Try again.'), { userFacing: true });
  }
  const cookie = readCookie(req, COOKIE);
  const a = Buffer.from(String(cookie || ''));
  const b = Buffer.from(String(claims.n));
  if (!cookie || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw Object.assign(new Error('Start sign-in from Peer and finish it in the same browser.'), { userFacing: true });
  }

  const tokenRes = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code: String(code || ''), redirect_uri: redirectUri(),
      client_id: config.linkedin.clientId, client_secret: config.linkedin.clientSecret,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!tokenRes.ok) throw new Error(`LinkedIn token exchange failed (${tokenRes.status})`);
  const { access_token } = await tokenRes.json();

  const infoRes = await fetch(USERINFO_URL, { headers: { authorization: `Bearer ${access_token}` }, signal: AbortSignal.timeout(10_000) });
  if (!infoRes.ok) throw new Error(`LinkedIn profile request failed (${infoRes.status})`);
  const info = await infoRes.json();
  if (!info.sub) throw new Error('LinkedIn did not return an account id');
  return {
    next: safeNext(claims.next),
    linkUserId: claims.link,
    profile: {
      sub: String(info.sub),
      name: String(info.name || [info.given_name, info.family_name].filter(Boolean).join(' ') || 'LinkedIn member').slice(0, 60),
      email: info.email && info.email_verified !== false ? String(info.email).toLowerCase() : null,
      picture: typeof info.picture === 'string' && info.picture.startsWith('https://') ? info.picture : null,
    },
  };
}
