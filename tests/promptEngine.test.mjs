import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROMPT_MODES,
  buildSystemPrompt,
  stripThinkingTags,
  sanitizeMessages,
  splitContextWindow,
  buildUserMessage,
  callLLM,
  enhanceWithRollingSummary
} from '../chrome-extension/lib/promptEngine.js';

test('stripThinkingTags removes <think> blocks cleanly', () => {
  const raw = '<think>internal reasoning</think>\nRefactor the auth middleware to use JWT.';
  assert.equal(stripThinkingTags(raw), 'Refactor the auth middleware to use JWT.');
});

test('buildSystemPrompt applies each mode preset and falls back safely', () => {
  for (const mode of Object.keys(PROMPT_MODES)) {
    const prompt = buildSystemPrompt(mode);
    assert.match(prompt, new RegExp(PROMPT_MODES[mode].label));
  }
  const fallback = buildSystemPrompt('unknown-mode');
  assert.match(fallback, /Balanced mode/);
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

test('callLLM rejects BYOK providers without an API key', async () => {
  for (const provider of ['openai', 'xkiro', 'gemini', 'anthropic']) {
    await assert.rejects(
      () => callLLM({ provider, apiKey: '' }, 'sys', 'user'),
      /API key/i
    );
  }
});

test('enhanceWithRollingSummary caches summary and updates incrementally on growth', async () => {
  const originalFetch = globalThis.fetch;
  const fetchCalls = [];
  globalThis.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    fetchCalls.push(body);
    const isSummary = body.messages[0].content.includes('summarizer');
    return {
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: isSummary ? '- Summary of earlier turns' : 'Enhanced prompt output'
            }
          }
        ]
      })
    };
  };

  try {
    const cache = new Map();
    const getCache = async (k) => cache.get(k) || null;
    const setCache = async (k, v) => { cache.set(k, v); };
    const baseSettings = {
      provider: 'xkiro',
      apiKey: 'test-key',
      customUrl: 'https://api.xkiro.com/v1/chat/completions',
      model: 'gpt-4o-mini',
      promptMode: 'coding',
      maxRecentMessages: 3,
      maxCharsPerMessage: 500
    };

    const msgs5 = Array.from({ length: 5 }, (_, i) => ({ role: 'user', text: `Turn ${i + 1}` }));
    const res1 = await enhanceWithRollingSummary({
      draft: 'add tests',
      messages: msgs5,
      chatKey: 'chat-1',
      settings: baseSettings,
      getCache,
      setCache
    });
    assert.equal(res1.summaryUsed, true);
    assert.equal(res1.mode, 'coding');
    assert.equal(fetchCalls.length, 2); // 1 summary + 1 enhance

    // Same olderCount => reuses cached summary (only 1 enhance call)
    await enhanceWithRollingSummary({
      draft: 'add more tests',
      messages: msgs5,
      chatKey: 'chat-1',
      settings: baseSettings,
      getCache,
      setCache
    });
    assert.equal(fetchCalls.length, 3);

    // Chat grows by 2 messages => incremental summary includes Previous Summary + delta
    const msgs7 = Array.from({ length: 7 }, (_, i) => ({ role: 'user', text: `Turn ${i + 1}` }));
    await enhanceWithRollingSummary({
      draft: 'final check',
      messages: msgs7,
      chatKey: 'chat-1',
      settings: baseSettings,
      getCache,
      setCache
    });
    assert.equal(fetchCalls.length, 5);
    const incrementalPrompt = fetchCalls[3].messages[1].content;
    assert.match(incrementalPrompt, /Previous Summary:/);
    assert.match(incrementalPrompt, /Additional Messages:/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
