// Boots the real Peer app on a random port with an in-memory database.
// Each test file runs in its own process, so each gets a fresh server.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export async function startServer(env = {}) {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'peer-test-'));
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DOTENV_CONFIG_PATH: path.join(uploadDir, 'no-such.env'), // never read the developer's server/.env
    DATABASE_URL: '',
    PGLITE_DIR: 'memory://',
    UPLOAD_DIR: uploadDir,
    JWT_SECRET: 'test-only-secret',
    CLIENT_ORIGIN: 'http://peer.test',
    PUBLIC_URL: 'http://peer.test',
    ...env,
  });
  const { initDb, db } = await import('../src/db.js');
  const { seed } = await import('../src/seed.js');
  const { createApp } = await import('../src/app.js');
  await initDb();
  await seed();

  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  /** Small fetch wrapper: JSON in, { status, body, headers } out. */
  async function api(url, { method = 'GET', token, body, form, cookie, redirect = 'manual' } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (cookie) headers.cookie = cookie;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + url, { method, headers, body: payload, redirect });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { status: res.status, body: json, text, headers: res.headers };
  }

  let n = 0;
  /** Register a fresh user and return { token, user }. */
  async function signUp(name = 'Tester') {
    n += 1;
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: { name, email: `${name.toLowerCase()}-${n}-${Date.now()}@example.test`, password: 'correct horse battery' },
    });
    if (res.status !== 201) throw new Error(`sign up failed: ${res.status} ${res.text}`);
    return res.body;
  }

  async function close() {
    await new Promise((resolve) => server.close(resolve));
    await db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  }

  return { base, api, signUp, db, uploadDir, close };
}

// Smallest files that pass the server's magic-byte checks.
export const TINY_PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export function fileForm(fields, bytes, filename, type) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([bytes], { type }), filename);
  return form;
}
