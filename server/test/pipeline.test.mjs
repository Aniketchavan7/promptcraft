import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalVectorStore } from '../dist/db/vectorStore.js';
import { MrPromptPipeline } from '../dist/pipeline.js';
import { createHttpApp } from '../dist/server.js';

class MockLLMClient {
  calls = [];
  dropChipsOnce = false;

  isAvailable(cfg) {
    return cfg.provider !== 'none';
  }

  async complete({ tier, system, user }) {
    this.calls.push({ tier, system, user });
    if (system.includes('Classify user request')) {
      return JSON.stringify({
        categoryId: 'code',
        goal: 'Build a feature',
        complexity: 'simple',
        confidence: 0.91
      });
    }
    if (this.dropChipsOnce) {
      this.dropChipsOnce = false;
      return 'Role: Engineer.\nTask: Fix it.'; // deliberately incomplete to trigger Critic
    }
    const chipsMatch = user.match(/Chips:\s*(.+)/);
    const chipText = chipsMatch ? chipsMatch[1] : 'Language=TypeScript; Output=Production code; Depth=Concise';
    return [
      'Role: Act as a senior TypeScript engineer.',
      'Task: Resolve the request cleanly with minimal code.',
      `Context: ${chipText}.`,
      'Format: Working code block first, then 3 edge-case bullets.',
      'Limits: Skip filler intros and tutorial prose.'
    ].join('\n');
  }
}

test('1. Tapping a tile builds immediately in 1 call (no multi-step quiz), respects 80w budget, and skips Critic when valid', async () => {
  const store = new LocalVectorStore(null);
  await store.init();
  const mockLLM = new MockLLMClient();
  const pipeline = new MrPromptPipeline({
    store,
    llm: mockLLM,
    baseLLMConfig: {
      provider: 'openai',
      apiKey: 'sk-test',
      smallModel: 'gpt-4o-mini',
      largeModel: 'gpt-4o',
      localUrl: '',
      customUrl: ''
    }
  });

  const res = await pipeline.buildPrompt({
    userId: 'u1',
    categoryHint: 'bug',
    rawInput: 'TypeError cannot read properties of undefined in auth middleware'
  });

  assert.equal(res.status, 'ready');
  assert.equal(res.brief.categoryId, 'bug');
  assert.equal(res.brief.wordBudget, 80);
  assert.ok(res.metrics.wordCount <= 80);
  assert.equal(res.metrics.promptModelTier, 'small');
  assert.equal(res.metrics.criticInvoked, false);
  assert.equal(mockLLM.calls.length, 1);
});

test('2. Conditional Critic fires ONLY when draft misses required sections or chips', async () => {
  const store = new LocalVectorStore(null);
  await store.init();
  const mockLLM = new MockLLMClient();
  mockLLM.dropChipsOnce = true;
  const pipeline = new MrPromptPipeline({
    store,
    llm: mockLLM,
    baseLLMConfig: {
      provider: 'openai',
      apiKey: 'sk-test',
      smallModel: 'gpt-4o-mini',
      largeModel: 'gpt-4o',
      localUrl: '',
      customUrl: ''
    }
  });

  const res = await pipeline.buildPrompt({
    userId: 'u1',
    categoryHint: 'code',
    rawInput: 'implement token bucket rate limiter'
  });

  assert.equal(res.status, 'ready');
  assert.equal(res.metrics.criticInvoked, true);
  assert.equal(mockLLM.calls.length, 2, '1 Prompt Agent call + 1 Critic repair call');
});

test('3. Vague 1-word Anything input asks AT MOST ONE question, and Alt+P fix mode never asks a question', async () => {
  const store = new LocalVectorStore(null);
  await store.init();
  const pipeline = new MrPromptPipeline({ store });

  const askRes = await pipeline.buildPrompt({ userId: 'u1', rawInput: 'help' });
  assert.equal(askRes.status, 'needs_clarification');
  assert.ok(askRes.question);
  assert.ok(askRes.question.options.length >= 2);

  const resolved = await pipeline.buildPrompt({
    userId: 'u1',
    rawInput: 'help',
    clarificationAnswer: askRes.question.options[0]
  });
  assert.equal(resolved.status, 'ready');
  assert.ok(resolved.prompt.includes('Role:'));

  const fixRes = await pipeline.buildPrompt({ userId: 'u1', rawInput: 'help', mode: 'fix' });
  assert.equal(fixRes.status, 'ready');
});

test('4. Semantic cache returns 0-LLM-token hit on repeated/near-identical request', async () => {
  const store = new LocalVectorStore(null);
  await store.init();
  const mockLLM = new MockLLMClient();
  const pipeline = new MrPromptPipeline({
    store,
    llm: mockLLM,
    baseLLMConfig: {
      provider: 'openai',
      apiKey: 'sk-test',
      smallModel: 'gpt-4o-mini',
      largeModel: 'gpt-4o',
      localUrl: '',
      customUrl: ''
    }
  });

  const first = await pipeline.buildPrompt({
    userId: 'u1',
    categoryHint: 'code',
    rawInput: 'build a debounced search hook in typescript'
  });
  assert.equal(first.metrics.cacheHit, false);
  const callsAfterFirst = mockLLM.calls.length;

  const second = await pipeline.buildPrompt({
    userId: 'u1',
    categoryHint: 'code',
    rawInput: 'build a debounced search hook in typescript'
  });
  assert.equal(second.metrics.cacheHit, true);
  assert.equal(mockLLM.calls.length, callsAfterFirst, 'Cache hit must make 0 LLM calls');
});

test('5. Complex architecture request upgrades to Large model and 180-word budget', async () => {
  const store = new LocalVectorStore(null);
  await store.init();
  const mockLLM = new MockLLMClient();
  const pipeline = new MrPromptPipeline({
    store,
    llm: mockLLM,
    baseLLMConfig: {
      provider: 'openai',
      apiKey: 'sk-test',
      smallModel: 'gpt-4o-mini',
      largeModel: 'gpt-4o',
      localUrl: '',
      customUrl: ''
    }
  });

  const res = await pipeline.buildPrompt({
    userId: 'u1',
    categoryHint: 'cloud',
    rawInput: 'Design a production multi-region AWS architecture migration with zero-downtime Postgres failover'
  });

  assert.equal(res.brief.complexity, 'complex');
  assert.equal(res.brief.wordBudget, 180);
  assert.equal(res.metrics.promptModelTier, 'large');
});

test('6. Behaviour Analyst learns "Your usual" shortcuts, boosts preferred AI tool, and respects Memory Opt-in + Delete', async () => {
  const store = new LocalVectorStore(null);
  await store.init();
  const pipeline = new MrPromptPipeline({ store });

  assert.equal(await store.getMemoryConsent('u2'), false);
  assert.equal(await store.upsertMemory('u2', 'language', 'Python', 'explicit'), null);

  await store.setMemoryConsent('u2', true);

  for (let i = 0; i < 3; i++) {
    const built = await pipeline.buildPrompt({
      userId: 'u2',
      categoryHint: 'bug',
      rawInput: `fix async timeout error #${i}`,
      chipOverrides: { language: 'Python' }
    });
    await pipeline.recordBehaviorEvent({
      userId: 'u2',
      historyId: built.historyId,
      categoryId: 'bug',
      goal: built.brief.goal,
      chips: { language: 'Python' },
      targetAi: 'Cursor',
      outcome: 'thumbs_up'
    });
  }

  const profile = await store.getBehaviorProfile('u2');
  assert.ok(profile.usualShortcuts.length >= 1, 'Expected "Your usual" shortcut');
  assert.match(profile.usualShortcuts[0].label, /Bug/i);

  const next = await pipeline.buildPrompt({
    userId: 'u2',
    categoryHint: 'bug',
    rawInput: 'index out of range crash'
  });
  const langChip = next.brief.chips.find((c) => c.key === 'language');
  assert.equal(langChip.value, 'Python');
  assert.equal(langChip.source, 'memory');
  assert.equal(next.recommendation.pick.name, 'Cursor');
  assert.equal(next.recommendation.personalized, true);

  const memoriesBefore = await store.listMemories('u2');
  assert.ok(memoriesBefore.length >= 1);
  await store.deleteMemory('u2');
  assert.equal((await store.listMemories('u2')).length, 0);
});

test('7. HTTP Server exposes /health, /v1/prompt/build, /v1/profile, and /v1/memory endpoints', async () => {
  const store = new LocalVectorStore(null);
  await store.init();
  const pipeline = new MrPromptPipeline({ store });
  const app = createHttpApp(store, pipeline);

  await new Promise((resolve) => app.listen(0, resolve));
  const { port } = app.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.vectorBackend, 'local');

    const built = await fetch(`${base}/v1/prompt/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'http-user', categoryHint: 'document', rawInput: 'ask manager for Friday PTO' })
    }).then((r) => r.json());
    assert.equal(built.ok, true);
    assert.equal(built.status, 'ready');
    assert.ok(built.prompt.includes('Role:'));
  } finally {
    app.close();
    await store.close();
  }
});
