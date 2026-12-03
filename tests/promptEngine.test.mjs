import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripThinkingTags,
  sanitizeMessages,
  splitContextWindow,
  buildUserMessage
} from '../chrome-extension/lib/promptEngine.js';

test('stripThinkingTags removes <think> blocks cleanly', () => {
  const raw = '<think>internal reasoning</think>\nRefactor the auth middleware to use JWT.';
  assert.equal(stripThinkingTags(raw), 'Refactor the auth middleware to use JWT.');
});

test('sanitizeMessages filters empty entries and truncates long text', () => {
  const msgs = [
    { role: 'user', text: '   hello   ' },
    { role: 'assistant', text: '' },
    null,
    { role: 'user', text: 'a'.repeat(500) }
  ];
  const clean = sanitizeMessages(msgs, 100);
  assert.equal(clean.length, 2);
  assert.equal(clean[0].text, 'hello');
  assert.equal(clean[1].text.length, 100);
});

test('splitContextWindow separates older and recent messages', () => {
  const msgs = Array.from({ length: 12 }, (_, i) => ({ role: 'user', text: `msg ${i + 1}` }));
  const { older, recent } = splitContextWindow(msgs, 4);
  assert.equal(older.length, 8);
  assert.equal(recent.length, 4);
  assert.equal(older[0].text, 'msg 1');
  assert.equal(recent[0].text, 'msg 9');
  assert.equal(recent[3].text, 'msg 12');
});

test('buildUserMessage includes summary, recent messages, and draft', () => {
  const msg = buildUserMessage({
    draft: 'add dark mode',
    summary: '- Building a React dashboard',
    recentMessages: [{ role: 'user', text: 'Use Tailwind CSS' }]
  });
  assert.match(msg, /Earlier Conversation Summary:/);
  assert.match(msg, /Building a React dashboard/);
  assert.match(msg, /\[user #1\]: Use Tailwind CSS/);
  assert.match(msg, /User's Draft Prompt:\nadd dark mode/);
});
