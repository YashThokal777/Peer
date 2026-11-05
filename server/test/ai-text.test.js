import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardNumbers, textPrompt } from '../src/ai-text.js';

test('made-up numbers become placeholders', () => {
  const { text, replaced } = guardNumbers(
    'Led a team of 6 engineers to rebuild the payout service in Go, cutting p99 latency by 40%.',
    'Led a team that rebuilt the payout service in Go, improving latency.',
    'How many people? By how much?',
  );
  assert.equal(text, 'Led a team of [X] engineers to rebuild the payout service in Go, cutting p99 latency by [X%].');
  assert.deepEqual(replaced, ['6', '40%']);
});

test('numbers from the original or the comment are kept', () => {
  const { text, replaced } = guardNumbers(
    'Grew Queuebird to 1,200 GitHub stars and 40% month-over-month installs since 2023.',
    'Queuebird - open-source job queue (1.2k stars), 1,200 stars, 2023',
    'Mention the 40% growth',
  );
  assert.equal(text, 'Grew Queuebird to 1,200 GitHub stars and 40% month-over-month installs since 2023.');
  assert.deepEqual(replaced, []);
});

test('placeholders the model wrote are left alone', () => {
  const { text, replaced } = guardNumbers('Cut costs by [X%] across [N] services, saving $2M.', 'Cut costs across services.');
  assert.equal(text, 'Cut costs by [X%] across [N] services, saving [$X].');
  assert.deepEqual(replaced, ['$2M']);
});

test('the prompt carries the pinned text, context and comment', () => {
  const p = textPrompt({ pinnedText: 'A', nearbyText: 'B', comment: 'C', targetRole: 'Backend engineer', docLabel: 'resume' });
  assert.match(p, /Pinned text: """A"""/);
  assert.match(p, /Nearby lines, for context only: """B"""/);
  assert.match(p, /applying for: Backend engineer/);
});
