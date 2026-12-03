import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, RANKINGS } from '../chrome-extension/data.js';
import { cosine, hashEmbed, topK } from '../chrome-extension/lib/vector.js';
import {
  AI_THRESHOLD,
  applyIntent,
  buildChips,
  buildIntentRequest,
  classifyHeuristic,
  essentialMissing,
  mentionsTerm,
  mergeBrief,
  parseIntentJson
} from '../chrome-extension/lib/intent.js';
import {
  BUDGET,
  buildBriefWriteRequest,
  composeTemplate,
  isComplex,
  maxTokensFor,
  wordBudget
} from '../chrome-extension/lib/composer.js';
import { CAPS, cacheKey, createMemory, createMemoryAdapter } from '../chrome-extension/lib/memory.js';
import { favouriteAi, profile } from '../chrome-extension/lib/behaviour.js';
import { recommend } from '../chrome-extension/lib/promptBuilder.js';
import { cacheVariant, makePrompt, improvePrompt, ownSlots } from '../chrome-extension/lib/pipeline.js';
import { DEFAULT_SETTINGS, PROVIDER_MODELS, callLLM, fetchWithTimeout, modelFor } from '../chrome-extension/lib/llm.js';

const byId = (id) => CATEGORIES.find((category) => category.id === id);

// Fake LLM: records every call and answers from a function of (system, user, options).
function fakeLlm(answer) {
  const calls = [];
  const llm = async (_settings, system, user, options = {}) => {
    calls.push({ system, user, options });
    return answer(system, user, options);
  };
  return { llm, calls };
}

function newMemory(options = {}) {
  let time = 1000;
  return createMemory({ adapter: createMemoryAdapter(), now: () => (time += 1), ...options });
}

const KEYED = { ...DEFAULT_SETTINGS, apiKey: 'sk-test' };

// Vector ------------------------------------------------------------------

test('hashEmbed is deterministic, normalised, and close for near-identical lines', () => {
  const a = hashEmbed('write a cold email to a recruiter');
  assert.deepEqual(a, hashEmbed('write a cold email to a recruiter'));
  assert.ok(Math.abs(cosine(a, a) - 1) < 1e-9);
  const near = cosine(a, hashEmbed('Write a cold email to a recruiter!'));
  const far = cosine(a, hashEmbed('python script that reads a csv file'));
  assert.ok(near > 0.99, `near ${near}`);
  assert.ok(far < 0.3, `far ${far}`);
});

test('cosine handles empty and mismatched vectors, topK sorts and filters', () => {
  assert.equal(cosine([0, 0], [1, 0]), 0);
  assert.equal(cosine([1], [1, 0]), 0);
  const hits = topK([1, 0], [{ id: 'a', vec: [0, 1] }, { id: 'b', vec: [1, 0] }, { id: 'c', vec: [1, 1] }], 2, 0.1);
  assert.deepEqual(hits.map((hit) => hit.item.id), ['b', 'c']);
});

// Intent agent ------------------------------------------------------------

test('mentionsTerm matches whole words and phrases only', () => {
  assert.ok(mentionsTerm('Build a landing page for my app', 'landing page'));
  assert.ok(!mentionsTerm('logout bug', 'logo'));
  assert.ok(mentionsTerm('make 10 slides', '10'));
});

test('keyword classifier picks the category, the goal and slots from the line, with no AI', () => {
  const brief = classifyHeuristic('Write a short email to my boss asking for leave', { site: 'ChatGPT' });
  assert.equal(brief.categoryId, 'document');
  assert.equal(brief.goalLabel, 'Email');
  assert.equal(brief.slots.length, 'Short');
  assert.equal(brief.sources.length, 'line');
  assert.equal(brief.site, 'ChatGPT');
  assert.ok(brief.confidence >= AI_THRESHOLD);
});

test('slots skip short ordinary words such as "Me" and "Go"', () => {
  const brief = classifyHeuristic('help me go through this code', {});
  assert.equal(brief.categoryId, 'code');
  assert.equal(brief.slots.language, undefined);
});

test('an unclear line falls back to Anything with low confidence', () => {
  const brief = classifyHeuristic('plan a birthday trip', {});
  assert.equal(brief.categoryId, 'anything');
  assert.ok(brief.confidence < AI_THRESHOLD);
});

test('a forced category (tile tap) has full confidence and memory fills missing slots', () => {
  const prof = { slotPrefs: { slides: { audience: 'Investors' } } };
  const brief = classifyHeuristic('', { categoryId: 'slides', profile: prof });
  assert.equal(brief.confidence, 1);
  assert.equal(brief.slots.audience, 'Investors');
  assert.equal(brief.sources.audience, 'memory');
});

test('intent JSON is parsed, validated, and applied', () => {
  assert.deepEqual(parseIntentJson('```json\n{"category":"learn","goal":"Explain a topic"}\n```'), {
    categoryId: 'learn',
    goalLabel: 'Explain a topic'
  });
  assert.deepEqual(parseIntentJson('Sure! {"category":"code","goal":""}'), { categoryId: 'code', goalLabel: null });
  assert.equal(parseIntentJson('{"category":"nope"}'), null);
  assert.equal(parseIntentJson('not json'), null);

  const brief = applyIntent(classifyHeuristic('plan a birthday trip', {}), { categoryId: 'learn', goalLabel: 'Trip plan' });
  assert.equal(brief.categoryId, 'learn');
  assert.equal(brief.source, 'ai');
  assert.ok(buildIntentRequest('plan a trip', 'Claude').system.includes('anything'));
});

test('mergeBrief changes one detail, clears a detail, and re-reads slots on a new category', () => {
  const brief = classifyHeuristic('python script to rename files', {});
  assert.equal(brief.slots.language, 'Python');

  const tone = mergeBrief(brief, { slots: { level: 'Beginner' } });
  assert.equal(tone.slots.level, 'Beginner');
  assert.equal(tone.sources.level, 'user');
  assert.equal(brief.slots.level, undefined, 'the original brief is not changed');

  const cleared = mergeBrief(tone, { slots: { language: null } });
  assert.equal(cleared.slots.language, undefined);

  const moved = mergeBrief(brief, { categoryId: 'bug' });
  assert.equal(moved.categoryId, 'bug');
  assert.equal(moved.slots.language, 'Python');
});

test('at most one question, only for a missing essential detail', () => {
  assert.equal(essentialMissing(classifyHeuristic('write a function to sort users', {})).id, 'language');
  assert.equal(essentialMissing(classifyHeuristic('write a python function to sort users', {})), null);
  assert.equal(essentialMissing(classifyHeuristic('linkedin post about my new job', {})), null);
});

test('chips list task type, goal and the three details', () => {
  const chips = buildChips(classifyHeuristic('linkedin post about my new job', {}));
  assert.deepEqual(chips.map((chip) => chip.id), ['categoryId', 'goalLabel', 'platform', 'audience', 'tone']);
  assert.equal(chips.find((chip) => chip.id === 'platform').value, 'LinkedIn');
});

// Prompt agent ------------------------------------------------------------

test('word budget: simple requests get 80 words, build tasks and long lines get 180', () => {
  const simple = classifyHeuristic('linkedin post about my new job', {});
  assert.equal(isComplex(simple), false);
  assert.equal(wordBudget(simple), BUDGET.simple);
  assert.equal(wordBudget(classifyHeuristic('python script to rename files', {})), BUDGET.complex);
  assert.ok(maxTokensFor(BUDGET.simple) < maxTokensFor(BUDGET.complex));
  assert.ok(maxTokensFor(BUDGET.complex) < 900, 'smaller than the old fixed cap');
});

test('a user who often presses "Didn\'t work?" gets the bigger budget', () => {
  const brief = classifyHeuristic('linkedin post about my new job', {});
  assert.equal(wordBudget(brief, { struggles: { content: 2 } }), BUDGET.complex);
});

test('template uses the user\'s own words as the task, without a placeholder', () => {
  const text = composeTemplate(classifyHeuristic('linkedin post about my new job', {}));
  assert.ok(text.includes('Task: linkedin post about my new job.\n'));
  const withGoal = composeTemplate(classifyHeuristic('write a short email to my boss', {}));
  assert.ok(withGoal.includes('Task: write a short email to my boss. Goal: Email.'));
  assert.ok(text.includes('LinkedIn'));
  assert.ok(!text.includes('[describe what you need]'));
  assert.ok(composeTemplate(classifyHeuristic('', { categoryId: 'image' })).includes('Prompt:'));
});

test('write request states the word budget and adds at most two trimmed examples', () => {
  const brief = classifyHeuristic('python script to rename files', {});
  const long = Array.from({ length: 200 }, (_, i) => `w${i}`).join(' ');
  const request = buildBriefWriteRequest(brief, { budget: 180, examples: [long, 'second', 'third'] });
  assert.ok(request.system.includes('under 180 words'));
  assert.equal(request.user.split('---').length - 1, 2);
  assert.ok(!request.user.includes('w150'));
  assert.ok(!buildBriefWriteRequest(brief).user.includes('liked before'));
});

// Memory --------------------------------------------------------------------

test('cache returns the answer only for the same line (case and spaces aside) and the same details', async () => {
  const memory = newMemory();
  const brief = classifyHeuristic('write a short email to my boss asking for leave', { site: 'ChatGPT' });
  await memory.cachePut(brief, { text: 'P1', mode: 'checked' });

  assert.equal((await memory.cacheGet(brief)).text, 'P1');
  assert.equal((await memory.cacheGet({ ...brief, line: '  Write a SHORT email   to my boss asking for leave ' })).text, 'P1');
  assert.equal(await memory.cacheGet(mergeBrief(brief, { slots: { for: 'Clients' } })), null);
  assert.equal(await memory.cacheGet({ ...brief, line: 'email my landlord about the broken heater' }), null);
  assert.notEqual(cacheKey(brief), cacheKey({ ...brief, site: 'Claude' }));
});

test('cache never serves a prompt whose facts differ by one word (Friday vs Monday)', async () => {
  const memory = newMemory();
  const brief = classifyHeuristic('write an email to my landlord asking him to fix the broken heater before friday', {});
  await memory.cachePut(brief, { text: 'PROMPT SAYS FRIDAY', mode: 'checked' });
  const monday = { ...brief, line: 'write an email to my landlord asking him to fix the broken heater before monday' };
  assert.equal(await memory.cacheGet(monday), null);
});

test('cache never stores an empty answer', async () => {
  const memory = newMemory();
  const brief = classifyHeuristic('linkedin post about my new job', {});
  await memory.cachePut(brief, { text: 'P1', mode: 'checked' });
  await memory.cachePut(brief, { text: '   ', mode: 'unchecked' });
  assert.equal((await memory.cacheGet(brief)).text, 'P1');
});

test('cache variant: another provider, model or check setting is a miss', async () => {
  const memory = newMemory();
  const brief = classifyHeuristic('linkedin post about my new job', {});
  const base = { ...KEYED, checkEnabled: true };
  await memory.cachePut(brief, { text: 'P1', mode: 'checked' }, cacheVariant(base));
  assert.equal((await memory.cacheGet(brief, cacheVariant(base))).text, 'P1');
  assert.equal(await memory.cacheGet(brief, cacheVariant({ ...base, model: 'gpt-4o' })), null);
  assert.equal(await memory.cacheGet(brief, cacheVariant({ ...base, provider: 'anthropic' })), null);
  assert.equal(await memory.cacheGet(brief, cacheVariant({ ...base, checkEnabled: false })), null);
});

test('cache evicts the least recently used entry past its cap', async () => {
  const memory = newMemory();
  const brief = { site: null, categoryId: 'anything', goalLabel: null, slots: {} };
  for (let i = 0; i <= CAPS.cache; i += 1) {
    await memory.cachePut({ ...brief, line: `request number ${i} about topic ${i * 7}` }, { text: `T${i}` });
  }
  const { cacheCount } = await memory.list();
  assert.equal(cacheCount, CAPS.cache);
  assert.equal(await memory.cacheGet({ ...brief, line: 'request number 0 about topic 0' }), null);
});

test('similar returns only good prompts of the same category, and clear empties everything', async () => {
  const memory = newMemory();
  const a = await memory.remember({ categoryId: 'code', line: 'python script to rename files', text: 'A' });
  await memory.remember({ categoryId: 'code', line: 'python script to rename photos', text: 'B' });
  await memory.remember({ categoryId: 'content', line: 'python script to rename files', text: 'C' });
  await memory.markGood(a);

  const hits = await memory.similar({ categoryId: 'code', line: 'python script that renames files' });
  assert.deepEqual(hits.map((record) => record.text), ['A']);

  await memory.recordEvent({ type: 'made', categoryId: 'code' });
  await memory.clear();
  const list = await memory.list();
  assert.deepEqual([list.prompts.length, list.cacheCount, list.eventCount], [0, 0, 0]);
});

test('provider embeddings are used when spaces match, and the embedder runs once per line', async () => {
  let embeds = 0;
  const embedder = async (text) => {
    embeds += 1;
    return { space: 'test', vec: text.includes('rename') ? [1, 0] : [0, 1] };
  };
  const memory = newMemory({ embedder });
  const id = await memory.remember({ categoryId: 'code', line: 'rename files', text: 'A' });
  await memory.markGood(id);
  // No shared words, but the same meaning in the test space.
  const hits = await memory.similar({ categoryId: 'code', line: 'bulk rename' });
  assert.equal(hits.length, 1);
  await memory.similar({ categoryId: 'code', line: 'bulk rename' });
  assert.equal(embeds, 2);
});

// Behaviour and recommender ----------------------------------------------------

test('profile learns usual tasks, preferred details and favourite AI', () => {
  const events = [
    { type: 'made', categoryId: 'slides', slots: { audience: 'Investors' } },
    { type: 'inserted', categoryId: 'slides', slots: { audience: 'Investors' } },
    { type: 'made', categoryId: 'slides', slots: {} },
    { type: 'made', categoryId: 'code', slots: { language: 'Go' } },
    { type: 'open-ai', rankingKey: 'writing', ai: 'Claude' },
    { type: 'open-ai', rankingKey: 'writing', ai: 'Claude' },
    { type: 'didnt-work', categoryId: 'code' }
  ];
  const prof = profile(events);
  assert.deepEqual(prof.usual, [{ categoryId: 'slides', count: 2 }]);
  assert.equal(prof.slotPrefs.slides.audience, 'Investors');
  assert.equal(prof.slotPrefs.code, undefined, 'one use is not yet a habit');
  assert.equal(favouriteAi(prof, 'writing'), 'Claude');
  assert.equal(prof.struggles.code, 1);
});

test('recommend moves the user\'s favourite AI to the top and says why', () => {
  const plain = recommend(byId('slides'));
  assert.equal(plain.pick.name, RANKINGS.writing[0].name);
  assert.equal(plain.reason, '');

  const prof = profile([
    { type: 'open-ai', rankingKey: 'writing', ai: 'Gemini' },
    { type: 'open-ai', rankingKey: 'writing', ai: 'Gemini' }
  ]);
  const personal = recommend(byId('slides'), prof);
  assert.equal(personal.pick.name, 'Gemini');
  assert.equal(personal.alternatives.length, 2);
  assert.match(personal.reason, /Gemini/);
});

test('ownSlots drops details that came from memory', () => {
  assert.deepEqual(
    ownSlots({ slots: { a: '1', b: '2' }, sources: { a: 'line', b: 'memory' } }),
    { a: '1' }
  );
});

// Pipeline --------------------------------------------------------------------

const GOOD_PROMPT = 'Role: You are an expert.\nTask: Do it with LinkedIn in mind.\nContext: LinkedIn.\nFormat: A post.\nLimits: Short.';

test('without a key the pipeline makes a Basic template with no AI call', async () => {
  const { llm, calls } = fakeLlm(() => 'unused');
  const result = await makePrompt(
    { line: 'linkedin post about my new job' },
    { settings: DEFAULT_SETTINGS, llm, memory: newMemory(), prof: null }
  );
  assert.equal(result.mode, 'basic');
  assert.equal(calls.length, 0);
  assert.equal(result.calls, 0);
  assert.ok(result.chips.length > 0);
});

test('a clear line skips the Intent call, writes once, and the repeat comes from the cache', async () => {
  const { llm, calls } = fakeLlm(() => GOOD_PROMPT);
  const deps = { settings: KEYED, llm, memory: newMemory(), prof: null };
  const first = await makePrompt({ line: 'linkedin post about my new job', site: 'ChatGPT' }, deps);
  assert.equal(first.mode, 'checked');
  assert.equal(first.calls, 1);
  assert.equal(calls[0].options.maxTokens, maxTokensFor(BUDGET.simple));

  const again = await makePrompt({ line: 'LinkedIn post about my new job', site: 'ChatGPT' }, deps);
  assert.equal(again.cached, true);
  assert.equal(again.calls, 0);
  assert.equal(calls.length, 1);
});

test('an unclear line asks the fast model for the category with a tiny reply', async () => {
  const { llm, calls } = fakeLlm((system) =>
    system.startsWith('Classify') ? '{"category":"learn","goal":"Trip plan"}' : GOOD_PROMPT
  );
  const settings = { ...KEYED, fastModel: 'tiny-model', checkEnabled: false };
  const result = await makePrompt({ line: 'plan a birthday trip' }, { settings, llm, memory: newMemory(), prof: null });
  assert.equal(result.brief.categoryId, 'learn');
  assert.equal(calls[0].options.model, 'tiny-model');
  assert.equal(calls[0].options.maxTokens, 60);
  assert.equal(result.calls, 2);
});

test('a failed Intent call keeps the keyword result', async () => {
  const llm = async (_s, system) => {
    if (system.startsWith('Classify')) throw new Error('down');
    return GOOD_PROMPT;
  };
  const result = await makePrompt(
    { line: 'plan a birthday trip' },
    { settings: { ...KEYED, checkEnabled: false }, llm, memory: newMemory(), prof: null }
  );
  assert.equal(result.brief.categoryId, 'anything');
});

test('Critic: a simple prompt that fails the check becomes the template with no second call', async () => {
  const { llm, calls } = fakeLlm(() => 'just some text');
  const result = await makePrompt(
    { line: 'linkedin post about my new job' },
    { settings: KEYED, llm, memory: newMemory(), prof: null }
  );
  assert.equal(result.mode, 'basic');
  assert.equal(calls.length, 1);
});

test('Critic: a complex prompt that fails gets one rewrite', async () => {
  let n = 0;
  const llm = async () => {
    n += 1;
    return n === 1
      ? 'bad'
      : 'Role: Engineer.\nTask: Python script.\nContext: Python.\nFormat: Code.\nLimits: Short.';
  };
  const result = await makePrompt(
    { line: 'python script to rename files' },
    { settings: KEYED, llm, memory: newMemory(), prof: null }
  );
  assert.equal(n, 2);
  assert.equal(result.mode, 'checked');
  assert.equal(result.calls, 2);
});

test('with memory on, prompts are remembered, events recorded, and good ones become examples', async () => {
  const { llm, calls } = fakeLlm(
    () => 'Role: Engineer.\nTask: Python script.\nContext: Python.\nFormat: Code.\nLimits: Short.'
  );
  const memory = newMemory();
  const settings = { ...KEYED, memoryEnabled: true };
  const first = await makePrompt({ line: 'python script to rename files' }, { settings, llm, memory, prof: null });
  assert.ok(first.memoryId);
  await memory.markGood(first.memoryId);

  await makePrompt({ line: 'python script to rename my photos by date' }, { settings, llm, memory, prof: null });
  assert.ok(calls[1].user.includes('liked before'));

  const events = await memory.events();
  assert.equal(events.filter((event) => event.type === 'made').length, 2);
});

test('changing a chip re-uses the brief: no Intent call, and going back is cached', async () => {
  const { llm, calls } = fakeLlm(() => GOOD_PROMPT);
  const deps = { settings: { ...KEYED, checkEnabled: false }, llm, memory: newMemory(), prof: null };
  const first = await makePrompt({ line: 'linkedin post about my new job' }, deps);
  const changed = await makePrompt({ brief: first.brief, overrides: { slots: { tone: 'Funny' } } }, deps);
  assert.equal(changed.brief.slots.tone, 'Funny');
  assert.equal(calls.length, 2);
  const back = await makePrompt({ brief: changed.brief, overrides: { slots: { tone: null } } }, deps);
  assert.equal(back.cached, true);
  assert.equal(calls.length, 2);
});

test('improvePrompt replaces the cached answer', async () => {
  const { llm } = fakeLlm(() => GOOD_PROMPT);
  const memory = newMemory();
  const deps = { settings: { ...KEYED, checkEnabled: false }, llm, memory, prof: null };
  const first = await makePrompt({ line: 'linkedin post about my new job' }, deps);
  const better = await improvePrompt(
    { prompt: first.text, change: 'Shorter', brief: first.brief },
    { ...deps, llm: async () => 'Role: Shorter one.' }
  );
  assert.equal(better.text, 'Role: Shorter one.');
  assert.equal((await memory.cacheGet(first.brief, cacheVariant(deps.settings))).text, 'Role: Shorter one.');
});

test('improvePrompt does not cache a rewrite that fails the check, and rejects an empty reply', async () => {
  const { llm } = fakeLlm(() => GOOD_PROMPT);
  const memory = newMemory();
  const deps = { settings: KEYED, llm, memory, prof: null };
  const first = await makePrompt({ line: 'linkedin post about my new job' }, deps);
  assert.equal(first.mode, 'checked');

  const failed = await improvePrompt({ prompt: first.text, change: 'Shorter', brief: first.brief }, { ...deps, llm: async () => 'too short' });
  assert.equal(failed.mode, 'unchecked');
  assert.equal((await memory.cacheGet(first.brief, cacheVariant(KEYED))).text, GOOD_PROMPT);

  await assert.rejects(
    improvePrompt({ prompt: first.text, change: 'Shorter', brief: first.brief }, { ...deps, llm: async () => '' }),
    /empty prompt/
  );
  assert.equal((await memory.cacheGet(first.brief, cacheVariant(KEYED))).text, GOOD_PROMPT);
});

test('only a new request counts as "made"; chip changes and answers do not', async () => {
  const { llm } = fakeLlm(() => GOOD_PROMPT);
  const memory = newMemory();
  const deps = { settings: { ...KEYED, memoryEnabled: true, checkEnabled: false }, llm, memory, prof: null };
  const first = await makePrompt({ line: 'linkedin post about my new job' }, deps);
  await makePrompt({ brief: first.brief, overrides: { slots: { tone: 'Funny' } } }, deps);
  await makePrompt({ brief: first.brief, overrides: { slots: { tone: 'Bold' } } }, deps);
  const made = (await memory.events()).filter((event) => event.type === 'made');
  assert.equal(made.length, 1);
});

// AI client ----------------------------------------------------------------------

test('modelFor replaces a model left over from another provider, keeps a typed one', () => {
  assert.equal(modelFor('anthropic', 'gpt-4o-mini'), PROVIDER_MODELS.anthropic);
  assert.equal(modelFor('gemini', 'gpt-4o-mini'), PROVIDER_MODELS.gemini);
  assert.equal(modelFor('anthropic', ''), PROVIDER_MODELS.anthropic);
  assert.equal(modelFor('anthropic', 'claude-sonnet-4-5'), 'claude-sonnet-4-5');
  assert.equal(modelFor('openai', 'gpt-4o-mini'), 'gpt-4o-mini');
  assert.equal(modelFor('xkiro', 'gpt-4o-mini'), 'gpt-4o-mini', 'shared defaults are not leftovers');
});

// Replaces global fetch for one test and records each request.
async function withFetch(handler, run) {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return handler(url, init);
  };
  try {
    await run(requests);
  } finally {
    globalThis.fetch = original;
  }
}

const jsonResponse = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

test('Anthropic calls send the browser-access header and the right model', async () => {
  await withFetch(
    () => jsonResponse({ content: [{ text: 'OK' }] }),
    async (requests) => {
      const reply = await callLLM({ ...DEFAULT_SETTINGS, provider: 'anthropic', apiKey: 'k', model: 'gpt-4o-mini' }, 's', 'u');
      assert.equal(reply, 'OK');
      const { init } = requests[0];
      assert.equal(init.headers['anthropic-dangerous-direct-browser-access'], 'true');
      assert.equal(JSON.parse(init.body).model, PROVIDER_MODELS.anthropic);
    }
  );
});

test('Gemini calls put the key in a header, never in the URL', async () => {
  await withFetch(
    () => jsonResponse({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
    async (requests) => {
      await callLLM({ ...DEFAULT_SETTINGS, provider: 'gemini', apiKey: 'secret-key', model: '' }, 's', 'u');
      assert.ok(!requests[0].url.includes('secret-key'));
      assert.equal(requests[0].init.headers['x-goog-api-key'], 'secret-key');
    }
  );
});

test('a stuck AI call fails with a clear timeout error', async () => {
  const hang = (_url, init) =>
    new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  // Node does not keep the process alive for AbortSignal.timeout timers; Chrome has no such issue.
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await withFetch(hang, async () => {
      await assert.rejects(fetchWithTimeout('https://example.test', {}, 30), /did not answer within/);
    });
  } finally {
    clearTimeout(keepAlive);
  }
});

test('every AI call carries a timeout signal', async () => {
  await withFetch(
    () => jsonResponse({ choices: [{ message: { content: 'OK' } }] }),
    async (requests) => {
      await callLLM({ ...KEYED }, 's', 'u');
      assert.ok(requests[0].init.signal instanceof AbortSignal);
    }
  );
});
