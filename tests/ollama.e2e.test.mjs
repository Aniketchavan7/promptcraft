import test from 'node:test';
import assert from 'node:assert/strict';
import { enhanceWithRollingSummary } from '../chrome-extension/lib/promptEngine.js';

const OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

test('Ollama E2E (llama3.2:3b): short conversation prompt enhancement', async () => {
  const res = await enhanceWithRollingSummary({
    draft: 'make it faster and handle errors',
    messages: [
      { role: 'user', text: 'I have a Node.js Express endpoint /api/users that queries PostgreSQL.' },
      { role: 'assistant', text: 'You can use pg-pool and parameterized queries.' }
    ],
    chatKey: 'test-short-chat',
    settings: {
      provider: 'ollama',
      localUrl: OLLAMA_URL,
      model: 'llama3.2:3b',
      maxRecentMessages: 8,
      maxCharsPerMessage: 800
    }
  });

  assert.ok(res.suggestion.length > 15, 'Expected non-empty enhanced prompt');
  assert.equal(res.summaryUsed, false);
  assert.equal(res.recentCount, 2);
  console.log('  [llama3.2:3b short]:', res.suggestion);
});

test('Ollama E2E (llama3.2:3b): long conversation triggers rolling summary and caches it', async () => {
  const cache = new Map();
  const getCache = async (k) => cache.get(k) || null;
  const setCache = async (k, v) => { cache.set(k, v); };

  const longMessages = [
    { role: 'user', text: 'We are building a Chrome extension called PromptCraft in Manifest V3.' },
    { role: 'assistant', text: 'Great, use a background service worker and content scripts.' },
    { role: 'user', text: 'It needs to work on ChatGPT, Gemini, and Claude.' },
    { role: 'assistant', text: 'You can add host_permissions for all three domains.' },
    { role: 'user', text: 'We also need Ollama support on localhost:11434.' },
    { role: 'assistant', text: 'Make sure OLLAMA_ORIGINS is configured for CORS.' },
    { role: 'user', text: 'Now I am working on the popup settings UI.' },
    { role: 'assistant', text: 'Use chrome.storage.sync to persist provider and API key.' },
    { role: 'user', text: 'Let us add a debounce timer of 900ms.' },
    { role: 'assistant', text: 'That prevents excessive API calls while typing.' }
  ];

  const first = await enhanceWithRollingSummary({
    draft: 'add a save button and status message',
    messages: longMessages,
    chatKey: 'test-long-chat',
    settings: {
      provider: 'ollama',
      localUrl: OLLAMA_URL,
      model: 'llama3.2:3b',
      maxRecentMessages: 4,
      maxCharsPerMessage: 800
    },
    getCache,
    setCache
  });

  assert.ok(first.suggestion.length > 15, 'Expected non-empty enhanced prompt');
  assert.equal(first.summaryUsed, true);
  assert.equal(first.olderCount, 6);
  assert.equal(first.recentCount, 4);
  assert.ok(cache.has('test-long-chat'), 'Expected rolling summary to be cached');

  // Second call with same olderCount should reuse cache
  const second = await enhanceWithRollingSummary({
    draft: 'also validate that API key is not empty',
    messages: longMessages,
    chatKey: 'test-long-chat',
    settings: {
      provider: 'ollama',
      localUrl: OLLAMA_URL,
      model: 'llama3.2:3b',
      maxRecentMessages: 4,
      maxCharsPerMessage: 800
    },
    getCache,
    setCache
  });

  assert.ok(second.suggestion.length > 15);
  assert.equal(second.summaryUsed, true);
  console.log('  [llama3.2:3b long]:', second.suggestion);
});

test('Ollama E2E (qwen3:1.7b): lightweight 1.7B model enhancement', async () => {
  const res = await enhanceWithRollingSummary({
    draft: 'fix bug in login',
    messages: [
      { role: 'user', text: 'Active File: src/auth.ts (typescript). Line 42: Property token does not exist on type User.' }
    ],
    chatKey: 'test-qwen-1.7b',
    settings: {
      provider: 'ollama',
      localUrl: OLLAMA_URL,
      model: 'qwen3:1.7b',
      maxRecentMessages: 8,
      maxCharsPerMessage: 800
    }
  });

  assert.ok(res.suggestion.length > 10, 'Expected non-empty enhanced prompt from qwen3:1.7b');
  assert.ok(!res.suggestion.includes('<think>'), 'Thinking tags should be stripped');
  console.log('  [qwen3:1.7b]:', res.suggestion);
});
