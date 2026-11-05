// Uploads with S3_BUCKET set, against a tiny in-process S3 stand-in
// (path-style, like MinIO; Cloudflare R2 speaks the same API).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { TINY_PDF, fileForm, startServer } from './helpers.js';

const objects = new Map(); // "bucket/key" -> { body, type }
const bucket = http.createServer(async (req, res) => {
  const key = decodeURIComponent(new URL(req.url, 'http://s3').pathname.slice(1));
  if (req.method === 'PUT') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    objects.set(key, { body: Buffer.concat(chunks), type: req.headers['content-type'] });
    res.writeHead(200, { etag: '"x"' });
    return res.end();
  }
  const obj = objects.get(key);
  if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && obj) {
    res.writeHead(200, { 'content-type': obj.type, 'content-length': obj.body.length });
    return res.end(obj.body);
  }
  res.writeHead(404, { 'content-type': 'application/xml' });
  res.end('<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>missing</Message></Error>');
});

let s;
before(async () => {
  await new Promise((r) => bucket.listen(0, '127.0.0.1', r));
  s = await startServer({
    S3_BUCKET: 'peer-test',
    S3_ENDPOINT: `http://127.0.0.1:${bucket.address().port}`,
    S3_REGION: 'auto',
    S3_ACCESS_KEY_ID: 'test',
    S3_SECRET_ACCESS_KEY: 'test',
    S3_FORCE_PATH_STYLE: 'true',
  });
});
after(async () => { await s.close(); bucket.close(); });

test('uploads go to the bucket, are served through Peer, and are deleted with the post', async () => {
  const { token } = await s.signUp('Bucket');
  const room = (await s.api('/api/rooms/roast-my-resume')).body.room;
  const res = await s.api('/api/posts', {
    method: 'POST', token,
    form: fileForm({ room_id: room.id, type: 'feedback_request', asset_type: 'resume', title: 'R2 resume' }, TINY_PDF, 'r.pdf', 'application/pdf'),
  });
  assert.equal(res.status, 201, res.text);
  const name = res.body.post.image_url.split('/').pop();

  const stored = objects.get(`peer-test/uploads/${name}`);
  assert.ok(stored, 'object written to the bucket under uploads/');
  assert.deepEqual(stored.body, TINY_PDF);
  assert.equal(stored.type, 'application/pdf');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.readdirSync(s.uploadDir).length, 0, 'no local copy is left behind');

  const served = await fetch(s.base + res.body.post.image_url);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), TINY_PDF);

  assert.equal((await fetch(`${s.base}/uploads/00000000-0000-4000-8000-000000000000.pdf`)).status, 404);

  await s.api(`/api/posts/${res.body.post.id}`, { method: 'DELETE', token });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(objects.has(`peer-test/uploads/${name}`), false, 'object removed from the bucket');
});
