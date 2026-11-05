import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
before(async () => { s = await startServer(); });
after(() => s.close());

describe('health', () => {
  test('reports the database is reachable', async () => {
    const res = await s.api('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true });
  });

  test('unknown API routes are JSON 404s', async () => {
    const res = await s.api('/api/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'Not found');
  });
});

describe('email sign-up and sign-in', () => {
  const email = 'grace@example.test';
  const password = 'a long enough password';

  test('registers a new account and returns a working token', async () => {
    const res = await s.api('/api/auth/register', { method: 'POST', body: { name: 'Grace', email: 'Grace@Example.test', password } });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.email, email, 'email is stored lowercased');
    assert.equal(res.body.user.password_hash, undefined, 'password hash never leaves the server');

    const me = await s.api('/api/auth/me', { token: res.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.name, 'Grace');
  });

  test('refuses a second account with the same email', async () => {
    const res = await s.api('/api/auth/register', { method: 'POST', body: { name: 'Imposter', email, password } });
    assert.equal(res.status, 409);
  });

  test('rejects short passwords and malformed emails', async () => {
    const short = await s.api('/api/auth/register', { method: 'POST', body: { name: 'A', email: 'a@example.test', password: 'short' } });
    assert.equal(short.status, 400);
    const badEmail = await s.api('/api/auth/register', { method: 'POST', body: { name: 'A', email: 'not-an-email', password } });
    assert.equal(badEmail.status, 400);
  });

  test('signs in with the right password only', async () => {
    const wrong = await s.api('/api/auth/login', { method: 'POST', body: { email, password: 'wrong password!' } });
    assert.equal(wrong.status, 401);
    const right = await s.api('/api/auth/login', { method: 'POST', body: { email: 'GRACE@example.test', password } });
    assert.equal(right.status, 200);
    assert.ok(right.body.token);
  });

  test('bot accounts cannot be signed into', async () => {
    const res = await s.api('/api/auth/login', { method: 'POST', body: { email: 'newsbot@peer.local', password: '' } });
    assert.equal(res.status, 401);
  });

  test('repeated sign-in attempts are rate limited', async () => {
    let last;
    for (let i = 0; i < 40 && last?.status !== 429; i += 1) {
      last = await s.api('/api/auth/login', { method: 'POST', body: { email, password: 'guessing' } });
    }
    assert.equal(last.status, 429);
  });

  test('protected routes need a valid token', async () => {
    assert.equal((await s.api('/api/auth/me')).status, 401);
    assert.equal((await s.api('/api/auth/me', { token: 'not.a.jwt' })).status, 401);
  });
});
