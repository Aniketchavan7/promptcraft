import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, GENERIC_QUESTIONS, RANKINGS, SITES } from '../chrome-extension/data.js';
import {
  buildBasicPrompt,
  buildRewriteRequest,
  buildWriteRequest,
  checkPrompt,
  cleanOutput,
  recommend,
  siteName
} from '../chrome-extension/lib/promptBuilder.js';
import { DEFAULT_SETTINGS, callLLM, isAiReady, stripThinkingTags } from '../chrome-extension/lib/llm.js';

const countWords = (text) => text.trim().split(/\s+/).length;
const byId = (id) => CATEGORIES.find((category) => category.id === id);

test('there are 12 task categories plus Anything, with unique ids', () => {
  const ids = CATEGORIES.map((category) => category.id);
  assert.equal(CATEGORIES.length, 13);
  assert.equal(new Set(ids).size, ids.length);
});

test('each task has 1 to 5 goals with 1 to 3 word labels', () => {
  // Document lists five goals in the PRD table, so the limit is five, not the "four buttons" in the goal picker text.
  for (const category of CATEGORIES.filter((c) => c.id !== 'anything')) {
    assert.ok(category.goals.length >= 1 && category.goals.length <= 5, `${category.id} goal count`);
    for (const goal of category.goals) {
      assert.ok(countWords(goal.label) <= 3, `goal "${goal.label}" is longer than 3 words`);
    }
  }
});

test('each task has exactly three questions, each with options and a short prompt', () => {
  for (const category of CATEGORIES.filter((c) => c.id !== 'anything')) {
    assert.equal(category.questions.length, 3, `${category.id} question count`);
    for (const question of category.questions) {
      assert.ok(countWords(question.prompt) < 10, `question "${question.prompt}" is 10 or more words`);
      assert.ok(question.options.length >= 2, `${question.id} needs at least two options`);
    }
  }
});

test('every ranking key used by a category exists and has at least one tool with a link', () => {
  for (const category of CATEGORIES) {
    assert.ok(Object.hasOwn(RANKINGS, category.rankingKey), `${category.id} uses unknown ranking`);
    assert.ok(RANKINGS[category.rankingKey].length > 0);
    for (const tool of RANKINGS[category.rankingKey]) {
      assert.match(tool.url, /^https:\/\//);
    }
  }
});

test('basic text prompt has the five sections and uses the answers the user gave', () => {
  const text = buildBasicPrompt({
    category: byId('bug'),
    goal: { id: 'error', label: 'Fix an error' },
    answers: { language: 'Python', message: 'I have one', expected: null },
    details: 'It crashes on import.'
  });
  for (const label of ['Role:', 'Task:', 'Context:', 'Format:', 'Limits:']) {
    assert.ok(text.includes(label), `missing ${label}`);
  }
  assert.ok(text.includes('Python'));
  assert.ok(text.includes('It crashes on import.'));
  assert.ok(!text.includes('It should work'), 'skipped answer must not appear');
});

test('visual prompt uses Prompt, Keep and Avoid instead of the text sections', () => {
  const text = buildBasicPrompt({
    category: byId('image'),
    goal: { id: 'edit', label: 'Edit my photo' },
    answers: { change: 'Background', style: 'Minimal', keep: 'Faces' }
  });
  assert.ok(text.includes('Prompt:'));
  assert.ok(text.includes('Keep: Faces'));
  assert.ok(text.includes('Avoid:'));
  assert.ok(!text.includes('Role:'));
});

test('checkPrompt passes a complete prompt that uses every answer', () => {
  const category = byId('code');
  const answers = { language: 'Python', does: 'Read data', level: 'Beginner' };
  const text = [
    'Role: You are a senior software engineer.',
    'Task: Write a Python script that reads data from a CSV file.',
    'Context: Skill level: Beginner. Read data.',
    'Format: Code first, then a short explanation.',
    'Limits: Keep it short.'
  ].join('\n');
  const result = checkPrompt({ text, category, answers });
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
});

test('checkPrompt fails when a section or an answer is missing', () => {
  const category = byId('code');
  const answers = { language: 'Rust' };
  const result = checkPrompt({ text: 'Role: An expert.\nTask: Do it.', category, answers });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.includes('Format')));
  assert.ok(result.problems.some((p) => p.includes('Rust')));
});

test('generic questions are usable when the AI is not connected', () => {
  assert.equal(GENERIC_QUESTIONS.length, 3);
  for (const question of GENERIC_QUESTIONS) {
    assert.ok(question.options.length >= 2);
  }
});

test('rewrite request names the change, and unknown changes are passed through', () => {
  assert.ok(buildRewriteRequest({ prompt: 'p', change: 'Shorter' }).user.includes('shorter'));
  assert.ok(buildRewriteRequest({ prompt: 'p', change: 'Fix these problems: Missing the Role section' }).user.includes('Missing the Role section'));
  assert.ok(buildRewriteRequest({ prompt: 'p', change: 'constructor' }).user.includes('constructor'));
});

test('write request lists the section labels for the task shape', () => {
  const text = buildWriteRequest({ category: byId('image'), goal: { label: 'Edit my photo' }, answers: {} });
  assert.ok(text.system.includes('Prompt:') && text.system.includes('Avoid:'));
  const plain = buildWriteRequest({ category: byId('learn'), goal: { label: 'Quiz me' }, answers: {} });
  assert.ok(plain.system.includes('Role:') && plain.system.includes('Limits:'));
});

test('recommend returns one pick and two alternatives, and falls back when the ranking is unknown', () => {
  const pick = recommend(byId('bug'));
  assert.equal(pick.key, 'coding');
  assert.equal(pick.pick.name, RANKINGS.coding[0].name);
  assert.equal(pick.alternatives.length, 2);

  const fallback = recommend({ rankingKey: 'does-not-exist' });
  assert.equal(fallback.key, 'writing');
  assert.ok(fallback.pick);
});

test('siteName recognises known AI sites and returns null for others', () => {
  assert.equal(siteName('https://chatgpt.com/c/123'), 'ChatGPT');
  assert.equal(siteName('https://www.claude.ai/chat'), 'Claude');
  assert.equal(siteName('https://example.com'), null);
  assert.equal(siteName(undefined), null);
  assert.ok(SITES.length >= 10);
});

test('AI readiness: keyed providers need a key, local providers do not', () => {
  assert.equal(isAiReady({ ...DEFAULT_SETTINGS, provider: 'openai', apiKey: '' }), false);
  assert.equal(isAiReady({ ...DEFAULT_SETTINGS, provider: 'openai', apiKey: 'sk-test' }), true);
  assert.equal(isAiReady({ ...DEFAULT_SETTINGS, provider: 'ollama', apiKey: '' }), true);
});

test('callLLM refuses keyed providers without a key before any network call', async () => {
  await assert.rejects(
    callLLM({ ...DEFAULT_SETTINGS, provider: 'anthropic', apiKey: '' }, 'system', 'user'),
    /Add your API key in Mr Prompt settings/
  );
});

test('output cleaning removes code fences and thinking tags', () => {
  assert.equal(cleanOutput('```text\nRole: x\n```'), 'Role: x');
  assert.equal(stripThinkingTags('<think>plan</think>Role: x'), 'Role: x');
});
