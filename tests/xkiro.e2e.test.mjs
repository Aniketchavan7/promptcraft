import test from 'node:test';
import assert from 'node:assert/strict';
import { enhanceWithRollingSummary } from '../chrome-extension/lib/promptEngine.js';

const XKIRO_API_KEY = process.env.XKIRO_API_KEY || '';
const XKIRO_MODEL = process.env.XKIRO_MODEL || 'gpt-4o-mini';
const XKIRO_URL = process.env.XKIRO_URL || 'https://api.xkiro.com/v1/chat/completions';

test('xKiro API E2E: enhance prompt with context', { skip: !XKIRO_API_KEY ? 'Set XKIRO_API_KEY to run live xKiro test' : false }, async () => {
  const res = await enhanceWithRollingSummary({
    draft: 'optimize this SQL query',
    messages: [
      { role: 'user', text: 'We have a PostgreSQL orders table with 10M rows and slow WHERE created_at >= NOW() - INTERVAL 7 days.' }
    ],
    chatKey: 'test-xkiro',
    settings: {
      provider: 'xkiro',
      apiKey: XKIRO_API_KEY,
      customUrl: XKIRO_URL,
      model: XKIRO_MODEL,
      maxRecentMessages: 8,
      maxCharsPerMessage: 800
    }
  });

  assert.ok(res.suggestion.length > 15, 'Expected non-empty enhanced prompt from xKiro');
  console.log('  [xKiro]:', res.suggestion);
});
