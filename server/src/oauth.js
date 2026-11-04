// Sign in with LinkedIn, Google or GitHub. Each provider is off until its
// <NAME>_CLIENT_ID and <NAME>_CLIENT_SECRET are set.
//
// Flow: the client asks POST /api/auth/<provider>/start for a URL. That sets a
// short-lived httpOnly cookie holding a random nonce, and the same nonce is
// signed into `state`. The provider redirects back to
// /api/auth/<provider>/callback; the state must verify AND match the cookie, so
// another site can't log a victim into the attacker's account (login CSRF).
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';

const env = (k, fallback) => process.env[k] || fallback;
const TIMEOUT = 10_000;
const clip = (s, n) => String(s).slice(0, n);
const httpsOnly = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : null);

async function getJson(url, init, what) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${what} failed (${res.status})`);
  return res.json();
}

// What every provider hands back: a stable account id, a display name, and an
// email only when the provider says it is verified.
const PROVIDERS = {
  linkedin: {
    label: 'LinkedIn',
    column: 'linkedin_sub',
    scope: 'openid profile email',
    authUrl: env('LINKEDIN_AUTH_URL', 'https://www.linkedin.com/oauth/v2/authorization'),
    tokenUrl: env('LINKEDIN_TOKEN_URL', 'https://www.linkedin.com/oauth/v2/accessToken'),
    async profile(token) {
      const info = await getJson(env('LINKEDIN_USERINFO_URL', 'https://api.linkedin.com/v2/userinfo'),
        { headers: { authorization: `Bearer ${token}` } }, 'LinkedIn profile request');
      return {
        sub: info.sub,
        name: info.name || [info.given_name, info.family_name].filter(Boolean).join(' ') || 'LinkedIn member',
        email: info.email && info.email_verified !== false ? info.email : null,
        picture: info.picture,
      };
    },
  },
  google: {
    label: 'Google',
    column: 'google_sub',
    scope: 'openid email profile',
    authUrl: env('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
    tokenUrl: env('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
    extraAuthParams: { prompt: 'select_account' },
    async profile(token) {
      const info = await getJson(env('GOOGLE_USERINFO_URL', 'https://openidconnect.googleapis.com/v1/userinfo'),
        { headers: { authorization: `Bearer ${token}` } }, 'Google profile request');
      return {
        sub: info.sub,
        name: info.name || [info.given_name, info.family_name].filter(Boolean).join(' ') || 'Google user',
        email: info.email && info.email_verified === true ? info.email : null,
        picture: info.picture,
      };
    },
  },
  github: {
    label: 'GitHub',
    column: 'github_sub',
    scope: 'read:user user:email',
    authUrl: env('GITHUB_AUTH_URL', 'https://github.com/login/oauth/authorize'),
    tokenUrl: env('GITHUB_TOKEN_URL', 'https://github.com/login/oauth/access_token'),
    extraAuthParams: { allow_signup: 'true' },
    async profile(token) {
      const api = env('GITHUB_API_URL', 'https://api.github.com');
      const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'Peer' };
      const info = await getJson(`${api}/user`, { headers }, 'GitHub profile request');
      // The public profile email may be empty or unverified; ask for the verified primary one.
      let email = null;
      try {
        const emails = await getJson(`${api}/user/emails`, { headers }, 'GitHub email request');
        email = emails.find((e) => e.primary && e.verified)?.email || null;
      } catch { /* the person can still sign in; Peer just won't know their email */ }
      return { sub: info.id, name: info.name || info.login || 'GitHub user', email, picture: info.avatar_url };
    },
  },
};

export const providerNames = Object.keys(PROVIDERS);
export const getProvider = (name) => (Object.hasOwn(PROVIDERS, name) ? PROVIDERS[name] : null);

const creds = (name) => config.oauth[name] || {};
export const providerEnabled = (name) => !!(getProvider(name) && creds(name).clientId && creds(name).clientSecret);
export const enabledProviders = () => Object.fromEntries(providerNames.map((n) => [n, providerEnabled(n)]));

const cookieName = (name) => `peer_oa_${name}`;
const cookiePath = (name) => `/api/auth/${name}`;
const redirectUri = (name) => creds(name).redirectUri || `${config.publicUrl}/api/auth/${name}/callback`;

// Only same-site paths, so `next` can't send people to another website.
export const safeNext = (v) => (typeof v === 'string' && /^\/(?!\/)[\w\-./?=&%#]*$/.test(v) ? v : '/');

export function startUrl(name, res, { next, linkUserId }) {
  const p = getProvider(name);
  const nonce = crypto.randomBytes(16).toString('base64url');
  const state = jwt.sign({ p: name, n: nonce, next: safeNext(next), link: linkUserId || null }, config.jwtSecret, { expiresIn: '10m' });
  res.cookie(cookieName(name), nonce, { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 10 * 60 * 1000, path: cookiePath(name) });
  const q = new URLSearchParams({
    response_type: 'code', client_id: creds(name).clientId, redirect_uri: redirectUri(name), state, scope: p.scope,
    ...(p.extraAuthParams || {}),
  });
  return `${p.authUrl}?${q}`;
}

function readCookie(req, key) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === key) return decodeURIComponent(v.join('='));
  }
  return null;
}

const userFacing = (msg) => Object.assign(new Error(msg), { userFacing: true });

/** Verify state + cookie, swap the code for a token, and return the provider profile. */
export async function finish(name, req, res) {
  const p = getProvider(name);
  const { code, state, error } = req.query;
  res.clearCookie(cookieName(name), { path: cookiePath(name) });
  if (error) throw userFacing(`${p.label} sign-in was cancelled`);
  let claims;
  try {
    claims = jwt.verify(String(state || ''), config.jwtSecret);
  } catch {
    throw userFacing('That sign-in link expired. Try again.');
  }
  const cookie = readCookie(req, cookieName(name));
  const a = Buffer.from(String(cookie || ''));
  const b = Buffer.from(String(claims.n));
  if (claims.p !== name || !cookie || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw userFacing('Start sign-in from Peer and finish it in the same browser.');
  }
  if (!code) throw userFacing(`${p.label} didn’t send a sign-in code. Try again.`);

  const tokens = await getJson(p.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code: String(code), redirect_uri: redirectUri(name),
      client_id: creds(name).clientId, client_secret: creds(name).clientSecret,
    }),
  }, `${p.label} token exchange`);
  if (!tokens.access_token) throw new Error(`${p.label} token exchange returned no token${tokens.error ? ` (${tokens.error})` : ''}`);

  const raw = await p.profile(tokens.access_token);
  if (raw.sub === undefined || raw.sub === null || raw.sub === '') throw new Error(`${p.label} did not return an account id`);
  return {
    next: safeNext(claims.next),
    linkUserId: claims.link,
    profile: {
      sub: String(raw.sub),
      name: clip(raw.name, 60),
      email: raw.email ? String(raw.email).toLowerCase() : null,
      picture: httpsOnly(raw.picture),
    },
  };
}
