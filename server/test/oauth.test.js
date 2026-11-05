// Social sign-in against a fake Google and GitHub running in this process.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';

// ---------- fake provider ----------
const codes = new Map();
let nextPerson = null; // who the next authorize call signs in as
const fake = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://fake');
  const [, provider, ...rest] = u.pathname.split('/');
  const route = rest.join('/');
  const json = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  if (route === 'authorize') {
    const code = `code-${codes.size + 1}`;
    codes.set(code, { provider, person: nextPerson });
    const back = new URL(u.searchParams.get('redirect_uri'));
    back.searchParams.set('code', code);
    back.searchParams.set('state', u.searchParams.get('state'));
    res.writeHead(302, { location: String(back) });
    return res.end();
  }
  if (route === 'token') {
    let raw = '';
    for await (const c of req) raw += c;
    const c = codes.get(new URLSearchParams(raw).get('code'));
    if (!c) return json(400, { error: 'bad_verification_code' });
    return json(200, { access_token: JSON.stringify(c) });
  }
  const { person } = JSON.parse(String(req.headers.authorization).replace('Bearer ', ''));
  if (provider === 'google' && route === 'userinfo') return json(200, person);
  if (provider === 'github' && route === 'user') return json(200, { id: person.id, login: person.login, name: person.name, avatar_url: 'https://avatars.example/u.png' });
  if (provider === 'github' && route === 'user/emails') return json(200, [{ email: person.email, primary: true, verified: true }]);
  json(404, {});
});

let s;
before(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const f = `http://127.0.0.1:${fake.address().port}`;
  const env = {};
  for (const p of ['GOOGLE', 'GITHUB']) {
    Object.assign(env, { [`${p}_CLIENT_ID`]: 'test-id', [`${p}_CLIENT_SECRET`]: 'test-secret' });
  }
  Object.assign(env, {
    GOOGLE_AUTH_URL: `${f}/google/authorize`, GOOGLE_TOKEN_URL: `${f}/google/token`, GOOGLE_USERINFO_URL: `${f}/google/userinfo`,
    GITHUB_AUTH_URL: `${f}/github/authorize`, GITHUB_TOKEN_URL: `${f}/github/token`, GITHUB_API_URL: `${f}/github`,
    LINKEDIN_CLIENT_ID: '', LINKEDIN_CLIENT_SECRET: '',
    AUTH_RATE_LIMIT: '1000',
  });
  s = await startServer(env);
});
after(async () => { await s.close(); fake.close(); });

// ---------- helpers ----------
const cookieFrom = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const hashOf = (res) => Object.fromEntries(new URLSearchParams(new URL(res.headers.get('location')).hash.slice(1)));

/** Runs the whole flow as a browser would and returns the fragment Peer redirects back with. */
async function signInWith(provider, person, { next, token, link, cookieOverride, stateFrom } = {}) {
  nextPerson = person;
  const start = await s.api(`/api/auth/${provider}/start`, { method: 'POST', token, body: { next, link } });
  assert.equal(start.status, 200, start.text);
  const authorize = await fetch(start.body.url, { redirect: 'manual' });
  const back = new URL(authorize.headers.get('location'));
  const state = stateFrom ?? back.searchParams.get('state');
  const cookie = cookieOverride ?? cookieFrom(start);
  const callback = await s.api(`/api/auth/${provider}/callback?code=${back.searchParams.get('code')}&state=${encodeURIComponent(state)}`, { cookie });
  assert.equal(callback.status, 302);
  assert.ok(callback.headers.get('location').startsWith(`http://peer.test/auth/${provider}#`));
  return hashOf(callback);
}

const ada = { sub: 'g-ada', name: 'Ada Test', email: 'ada.oauth@example.test', email_verified: true };
const bob = { id: 4242, login: 'bobtest', name: null, email: 'bob.oauth@example.test' };

describe('sign in with Google and GitHub', () => {
  test('lists only the providers that have keys', async () => {
    const res = await s.api('/api/auth/providers');
    assert.deepEqual(res.body, { linkedin: false, google: true, github: true });
  });

  test('a first Google sign-in creates an account; the next one reuses it', async () => {
    const first = await signInWith('google', ada);
    assert.ok(first.token, JSON.stringify(first));
    const me = await s.api('/api/auth/me', { token: first.token });
    assert.equal(me.body.user.name, 'Ada Test');
    assert.equal(me.body.user.connected.google, true);

    const again = await signInWith('google', ada);
    const me2 = await s.api('/api/auth/me', { token: again.token });
    assert.equal(me2.body.user.id, me.body.user.id);
  });

  test('GitHub users without a display name fall back to their login', async () => {
    const res = await signInWith('github', bob);
    const me = await s.api('/api/auth/me', { token: res.token });
    assert.equal(me.body.user.name, 'bobtest');
  });

  test('never takes over an existing account just because the email matches', async () => {
    const victim = await s.api('/api/auth/register', {
      method: 'POST', body: { name: 'Victim', email: 'victim@example.test', password: 'victim password 1' },
    });
    assert.equal(victim.status, 201);
    const res = await signInWith('google', { sub: 'g-attacker', name: 'Attacker', email: 'victim@example.test', email_verified: true });
    assert.equal(res.token, undefined);
    assert.match(res.error, /already exists/);
  });

  test('a callback without the browser cookie is refused (login CSRF)', async () => {
    const res = await signInWith('google', { ...ada, sub: 'g-csrf' }, { cookieOverride: '' });
    assert.equal(res.token, undefined);
    assert.match(res.error, /same browser/);
  });

  test('a Google state cannot be replayed on the GitHub callback', async () => {
    nextPerson = ada;
    const gStart = await s.api('/api/auth/google/start', { method: 'POST', body: {} });
    const gState = new URL(gStart.body.url).searchParams.get('state');
    const res = await signInWith('github', { ...bob, id: 9999 }, { stateFrom: gState });
    assert.equal(res.token, undefined);
    assert.ok(res.error);
  });

  test('a forged state is refused', async () => {
    const res = await s.api('/api/auth/google/callback?code=x&state=forged');
    assert.match(hashOf(res).error, /expired/);
  });

  test('`next` can only point back into Peer', async () => {
    const evil = await signInWith('google', ada, { next: '//evil.example/steal' });
    assert.equal(evil.next, '/');
    const ok = await signInWith('google', ada, { next: '/rooms/startup-chat' });
    assert.equal(ok.next, '/rooms/startup-chat');
  });

  test('unknown providers are 404s', async () => {
    assert.equal((await s.api('/api/auth/myspace/start', { method: 'POST', body: {} })).status, 404);
    assert.equal((await s.api('/api/auth/myspace/callback')).status, 404);
  });
});

describe('connecting and disconnecting sign-in methods', () => {
  test('a signed-in user can connect GitHub, and nobody else can claim it', async () => {
    const { token } = await s.signUp('Linker');
    const linked = await signInWith('github', { id: 777, login: 'linker', name: 'Linker', email: 'linker@example.test' }, { token, link: true });
    assert.equal(linked.linked, '1');
    const me = await s.api('/api/auth/me', { token });
    assert.equal(me.body.user.connected.github, true);

    const other = await s.signUp('Other');
    const stolen = await signInWith('github', { id: 777, login: 'linker', name: 'Linker', email: 'x@example.test' }, { token: other.token, link: true });
    assert.match(stolen.error, /already connected/);
  });

  test('linking needs a signed-in user', async () => {
    const res = await s.api('/api/auth/github/start', { method: 'POST', body: { link: true } });
    assert.equal(res.status, 401);
  });

  test('you cannot disconnect your only way to sign in', async () => {
    const res = await signInWith('google', { sub: 'g-only', name: 'Only Google', email: 'only@example.test', email_verified: true });
    const blocked = await s.api('/api/auth/google', { method: 'DELETE', token: res.token });
    assert.equal(blocked.status, 400);

    // After connecting GitHub as well, Google can go.
    await signInWith('github', { id: 31337, login: 'onlyg', name: 'x', email: 'only2@example.test' }, { token: res.token, link: true });
    const ok = await s.api('/api/auth/google', { method: 'DELETE', token: res.token });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.connected.google, false);
  });
});
