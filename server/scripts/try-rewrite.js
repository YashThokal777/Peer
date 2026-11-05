// Tries the text-only AI rewrite on a set of sample resume and deck comments,
// using Groq's free API, and writes a Markdown report to read through.
//
//   GROQ_API_KEY=... node scripts/try-rewrite.js [model] [report.md]
//
// Reads GROQ_API_KEY from server/.env too. Default model: openai/gpt-oss-120b.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEXT_SYSTEM, guardNumbers, textPrompt } from '../src/ai-text.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const model = process.argv[2] || 'openai/gpt-oss-120b';
const reportPath = process.argv[3] || path.join(here, '..', 'data', `rewrite-report-${model.replace(/\W+/g, '-')}.md`);
const key = process.env.GROQ_API_KEY;
if (!key) { console.error('Set GROQ_API_KEY (in server/.env or the shell) first.'); process.exit(1); }

const cases = JSON.parse(fs.readFileSync(path.join(here, 'rewrite-cases.json'), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ask(c) {
  const body = {
    model,
    temperature: 0.4,
    max_completion_tokens: 1200,
    messages: [
      { role: 'system', content: TEXT_SYSTEM },
      { role: 'user', content: textPrompt({ ...c, docLabel: c.docLabel || 'resume' }) },
    ],
  };
  if (model.startsWith('openai/gpt-oss')) body.reasoning_effort = 'low';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const t0 = Date.now();
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 429) { await sleep(Number(res.headers.get('retry-after') || 8) * 1000); continue; }
    if (!res.ok) throw new Error(`${res.status} ${json.error?.message || ''}`);
    return { text: json.choices?.[0]?.message?.content?.trim() || '', ms: Date.now() - t0, usage: json.usage };
  }
  throw new Error('still rate limited after 4 tries');
}

const lines = [`# AI rewrite trial: ${model}`, '', `${cases.length} cases, ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC.`, ''];
let tokens = 0;
let guarded = 0;
let failed = 0;
const times = [];
for (const c of cases) {
  process.stdout.write(`${c.id} ... `);
  try {
    const r = await ask(c);
    const g = guardNumbers(r.text, c.pinnedText, c.nearbyText, c.comment);
    tokens += r.usage?.total_tokens || 0;
    times.push(r.ms);
    if (g.replaced.length) guarded += 1;
    console.log(`${r.ms} ms${g.replaced.length ? `, removed ${g.replaced.join(', ')}` : ''}`);
    lines.push(
      `## ${c.id} (${c.kind})`, '',
      `**Pinned text:** ${c.pinnedText}`, '',
      `**Comment:** ${c.comment}`, '',
      '**Suggestion shown to the user:**', '', ...g.text.split('\n').map((l) => `> ${l}`), '',
      g.replaced.length ? `*Guard replaced made-up numbers: ${g.replaced.join(', ')}*` : '*Guard: no made-up numbers.*', '',
      `${r.ms} ms, ${r.usage?.total_tokens ?? '?'} tokens`, '',
    );
  } catch (err) {
    failed += 1;
    console.log(`FAILED ${err.message}`);
    lines.push(`## ${c.id} (${c.kind})`, '', `**Failed:** ${err.message}`, '');
  }
  await sleep(2500); // stay under the free tier's tokens-per-minute limit
}
times.sort((a, b) => a - b);
lines.splice(3, 0,
  `- Median response: ${times[Math.floor(times.length / 2)] ?? '?'} ms (slowest ${times.at(-1) ?? '?'} ms)`,
  `- Tokens used: ${tokens} in total, about ${Math.round(tokens / Math.max(1, cases.length - failed))} per suggestion`,
  `- Suggestions where the guard removed a made-up number: ${guarded}`,
  `- Failed requests: ${failed}`, '');
fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, lines.join('\n'));
console.log(`\nReport: ${reportPath}`);
