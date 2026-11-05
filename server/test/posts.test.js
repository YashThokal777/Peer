import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TINY_PDF, TINY_PNG, fileForm, startServer } from './helpers.js';

let s;
let author;
let reviewer;
let chat;
let resumes;
before(async () => {
  s = await startServer();
  author = await s.signUp('Author');
  reviewer = await s.signUp('Reviewer');
  chat = (await s.api('/api/rooms/startup-chat')).body.room;
  resumes = (await s.api('/api/rooms/roast-my-resume')).body.room;
});
after(() => s.close());

const newPost = (token, body) => s.api('/api/posts', { method: 'POST', token, body: { room_id: chat.id, ...body } });

describe('discussion posts', () => {
  let post;

  test('signed-in users can post; anonymous users cannot', async () => {
    assert.equal((await newPost(null, { title: 'Hi' })).status, 401);
    const res = await newPost(author.token, { title: 'Hiring a first engineer', content: 'What worked for you?' });
    assert.equal(res.status, 201, res.text);
    post = res.body.post;
    assert.equal(post.title, 'Hiring a first engineer');
  });

  test('empty posts and unknown rooms are rejected', async () => {
    assert.equal((await newPost(author.token, {})).status, 400);
    const res = await s.api('/api/posts', { method: 'POST', token: author.token, body: { room_id: '00000000-0000-4000-8000-000000000000', title: 'x' } });
    assert.equal(res.status, 404);
  });

  test('the post shows up in the room feed and on its own page', async () => {
    const feed = await s.api(`/api/rooms/${chat.id}/posts`);
    assert.ok(feed.body.posts.some((p) => p.id === post.id));
    const page = await s.api(`/api/posts/${post.id}`);
    assert.equal(page.status, 200);
    assert.equal(page.body.room.slug, 'startup-chat');
  });

  test('votes are idempotent', async () => {
    const vote = () => s.api(`/api/posts/${post.id}/vote`, { method: 'PUT', token: reviewer.token, body: { voted: true } });
    assert.equal((await vote()).body.upvotes, 1);
    assert.equal((await vote()).body.upvotes, 1, 'voting twice does not double count');
    const undo = await s.api(`/api/posts/${post.id}/vote`, { method: 'PUT', token: reviewer.token, body: { voted: false } });
    assert.equal(undo.body.upvotes, 0);
  });

  test('comments, replies and comment votes', async () => {
    const c = await s.api(`/api/posts/${post.id}/comments`, { method: 'POST', token: reviewer.token, body: { text: 'Post in YC Work at a Startup.' } });
    assert.equal(c.status, 201, c.text);
    const reply = await s.api(`/api/posts/${post.id}/comments`, {
      method: 'POST', token: author.token, body: { text: 'Thanks!', parent_comment_id: c.body.comment.id },
    });
    assert.equal(reply.status, 201);

    const up = await s.api(`/api/comments/${c.body.comment.id}/vote`, { method: 'PUT', token: author.token, body: { voted: true } });
    assert.equal(up.body.upvotes, 1);
    const me = await s.api('/api/auth/me', { token: reviewer.token });
    assert.equal(me.body.user.reputation, 1, 'an upvote from someone else earns reputation');

    const page = await s.api(`/api/posts/${post.id}`);
    assert.equal(page.body.comments.length, 2);
    assert.equal(page.body.post.comment_count, 2);

    assert.equal((await s.api(`/api/comments/${c.body.comment.id}`, { method: 'DELETE', token: author.token })).status, 403);
  });

  test('only the author can delete a post', async () => {
    assert.equal((await s.api(`/api/posts/${post.id}`, { method: 'DELETE', token: reviewer.token })).status, 403);
    assert.equal((await s.api(`/api/posts/${post.id}`, { method: 'DELETE', token: author.token })).status, 200);
    assert.equal((await s.api(`/api/posts/${post.id}`)).status, 404);
  });

  test('malformed ids are 400s, not 500s', async () => {
    assert.equal((await s.api('/api/posts/not-a-uuid')).status, 400);
  });
});

describe('resume uploads', () => {
  const upload = (token, bytes, name, type, fields = {}) => s.api('/api/posts', {
    method: 'POST', token,
    form: fileForm({ room_id: resumes.id, type: 'feedback_request', asset_type: 'resume', title: 'My resume', ...fields }, bytes, name, type),
  });

  test('a PDF upload is stored and served back byte for byte', async () => {
    const res = await upload(author.token, TINY_PDF, 'resume.pdf', 'application/pdf');
    assert.equal(res.status, 201, res.text);
    const { post } = res.body;
    assert.match(post.image_url, /^\/uploads\/[0-9a-f-]{36}\.pdf$/);
    assert.equal(post.asset_mime, 'application/pdf');

    const file = await fetch(s.base + post.image_url);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'application/pdf');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), TINY_PDF);

    // Deleting the post deletes the file.
    await s.api(`/api/posts/${post.id}`, { method: 'DELETE', token: author.token });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(fs.existsSync(path.join(s.uploadDir, path.basename(post.image_url))), false);
    assert.equal((await fetch(s.base + post.image_url)).status, 404);
  });

  test('a file that only claims to be a PDF is rejected and not kept', async () => {
    const before = fs.readdirSync(s.uploadDir).length;
    const res = await upload(author.token, Buffer.from('<script>alert(1)</script>'), 'resume.pdf', 'application/pdf');
    assert.equal(res.status, 400);
    assert.match(res.body.error, /valid PDF or image/);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(fs.readdirSync(s.uploadDir).length, before);
  });

  test('disallowed types are refused before they are stored', async () => {
    const res = await upload(author.token, Buffer.from('hello'), 'notes.txt', 'text/plain');
    assert.equal(res.status, 400);
  });

  test('new versions keep the history and only the author can add them', async () => {
    const first = (await upload(author.token, TINY_PDF, 'v1.pdf', 'application/pdf')).body.post;
    const v2form = () => fileForm({ content: 'Tightened bullets' }, TINY_PNG, 'v2.png', 'image/png');
    const stranger = await s.api(`/api/posts/${first.id}/versions`, { method: 'POST', token: reviewer.token, form: v2form() });
    assert.equal(stranger.status, 403);

    const v2 = await s.api(`/api/posts/${first.id}/versions`, { method: 'POST', token: author.token, form: v2form() });
    assert.equal(v2.status, 201, v2.text);
    assert.equal(v2.body.post.version, 2);
    assert.equal(v2.body.post.asset_mime, 'image/png');
    const page = await s.api(`/api/posts/${v2.body.post.id}`);
    assert.deepEqual(page.body.versions.map((v) => v.version), [1, 2]);
  });

  test('upload URLs cannot be used to read other files', async () => {
    for (const p of ['/uploads/..%2Fpackage.json', '/uploads/..%2F..%2Fsrc%2Fconfig.js', '/uploads/nope.pdf', '/uploads/']) {
      const res = await fetch(s.base + p);
      assert.equal(res.status, 404, p);
    }
    // fetch() resolves the dots itself; whatever answers must not be server source.
    const dotted = await (await fetch(`${s.base}/uploads/../src/config.js`)).text();
    assert.doesNotMatch(dotted, /JWT_SECRET/);
  });
});
