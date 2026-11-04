// API client, socket singleton, and small shared helpers.
import { io } from 'socket.io-client';

const TOKEN_KEY = 'peer.token';
export function getToken() {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
export function setToken(t) {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ }
}

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * fetch wrapper. GET and PUT (our PUTs are idempotent "set state" calls) are
 * retried with backoff on network errors / 5xx; POSTs are not, to avoid
 * double-creating content.
 */
export async function api(path, { method = 'GET', body, form, signal, retries } = {}) {
  const attempts = retries ?? (method === 'GET' || method === 'PUT' ? 3 : 1);
  for (let i = 0; ; i++) {
    const headers = {};
    const token = getToken();
    if (token) headers.authorization = `Bearer ${token}`;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    try {
      const res = await fetch(`/api${path}`, { method, headers, body: payload, signal });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      if (res.status === 401 && token) { setToken(null); window.dispatchEvent(new Event('peer:logout')); }
      const err = new ApiError(res.status, data.error || `Request failed (${res.status})`);
      if (res.status < 500 || i >= attempts - 1) throw err;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      if (err instanceof ApiError && (err.status < 500 || i >= attempts - 1)) throw err;
      if (!(err instanceof ApiError) && i >= attempts - 1) throw new ApiError(0, 'Network error. Check your connection and try again.');
    }
    await wait(300 * 2 ** i);
  }
}

// One socket for the whole app. `auth` is a function so every reconnect
// sends the *current* token (e.g. after signing in).
let socket = null;
export function getSocket() {
  if (!socket) {
    socket = io({ auth: (cb) => cb({ token: getToken() }), transports: ['websocket', 'polling'] });
  }
  return socket;
}
export function reconnectSocket() {
  if (socket) { socket.disconnect(); socket.connect(); }
}

export const nonce = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).slice(0, 36);

export function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// Annotation inks for people (avatars, pins, cursors). Each one is measured,
// not derived from a fixed HSL lightness: white text on every ink is ≥ 4.86:1.
// Order: red, blue, green, ochre, teal, magenta, indigo, olive.
export const INKS = ['#9b3627', '#275d9b', '#208150', '#9b5d27', '#227d87', '#9b276b', '#27369b', '#477e20'];
export function colorFor(id = '') {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return INKS[h % INKS.length];
}

export const domainOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

export function throttle(fn, ms) {
  let last = 0, timer = null, lastArgs;
  return (...args) => {
    lastArgs = args;
    const now = Date.now();
    if (now - last >= ms) { last = now; fn(...args); }
    else if (!timer) timer = setTimeout(() => { timer = null; last = Date.now(); fn(...lastArgs); }, ms - (now - last));
  };
}
