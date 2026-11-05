// Uploads kept in the database (the free default on Render + Neon).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TINY_PDF, TINY_PNG, fileForm, startServer } from './helpers.js';

let s;
let token;
let room;
before(async () => {
  s = await startServer({ UPLOAD_STORAGE: 'db' });
  ({ token } = await s.signUp('Stored'));
  room = (await s.api('/api/rooms/roast-my-resume')).body.room;
});
after(() => s.close());

const upload = (bytes, name, type) => s.api('/api/posts', {
  method: 'POST', token,
  form: fileForm({ room_id: room.id, type: 'feedback_request', asset_type: 'resume', title: 'DB resume' }, bytes, name, type),
});

test('uploads are stored in the database, served back, and deleted with the post', async () => {
  const res = await upload(TINY_PDF, 'r.pdf', 'application/pdf');
  assert.equal(res.status, 201, res.text);
  const name = res.body.post.image_url.split('/').pop();

  const row = await s.db.one('SELECT mime, size, data FROM uploads WHERE name = $1', [name]);
  assert.equal(row.mime, 'application/pdf');
  assert.equal(row.size, TINY_PDF.length);
  assert.deepEqual(Buffer.from(row.data), TINY_PDF);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.readdirSync(s.uploadDir).length, 0, 'no local copy is left behind');

  const served = await fetch(s.base + res.body.post.image_url);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'application/pdf');
  assert.match(served.headers.get('cache-control'), /immutable/);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), TINY_PDF);

  assert.equal((await fetch(`${s.base}/uploads/00000000-0000-4000-8000-000000000000.pdf`)).status, 404);

  await s.api(`/api/posts/${res.body.post.id}`, { method: 'DELETE', token });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(await s.db.one('SELECT name FROM uploads WHERE name = $1', [name]), null, 'row removed');
});

test('new versions are stored too', async () => {
  const post = (await upload(TINY_PDF, 'v1.pdf', 'application/pdf')).body.post;
  const v2 = await s.api(`/api/posts/${post.id}/versions`, {
    method: 'POST', token, form: fileForm({ content: 'v2' }, TINY_PNG, 'v2.png', 'image/png'),
  });
  assert.equal(v2.status, 201, v2.text);
  const { count } = await s.db.one('SELECT count(*)::int AS count FROM uploads');
  assert.ok(count >= 2);
});

test('when the storage cap is reached, uploads are refused with a clear message', async () => {
  process.env.UPLOAD_DB_MAX_MB = '0.0001'; // about 100 bytes, already used
  try {
    const before = (await s.db.one('SELECT count(*)::int AS n FROM posts')).n;
    const res = await upload(TINY_PDF, 'full.pdf', 'application/pdf');
    assert.equal(res.status, 507);
    assert.match(res.body.error, /storage is full/);
    assert.equal((await s.db.one('SELECT count(*)::int AS n FROM posts')).n, before, 'no post without a file');
  } finally {
    delete process.env.UPLOAD_DB_MAX_MB;
  }
});
