// Run the news ingest now instead of waiting for the server's schedule.
// It asks the running API to do it, because the embedded database only
// allows one process at a time.
//   PEER_URL=http://localhost:4000 INGEST_API_KEY=dev-ingest-key node scripts/ingest-hn.js
const PEER_URL = process.env.PEER_URL || 'http://localhost:4000';
const KEY = process.env.INGEST_API_KEY || 'dev-ingest-key';

const res = await fetch(`${PEER_URL}/api/news/ingest`, { method: 'POST', headers: { 'x-api-key': KEY } });
const body = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`ingest failed: ${res.status} ${body.error || ''}`);
  process.exit(1);
}
console.log(`ingest done: ${body.created} new stories from ${body.sources} sources (${body.seen} seen).`);
if (body.failed?.length) console.log(`skipped: ${body.failed.join(', ')}`);
