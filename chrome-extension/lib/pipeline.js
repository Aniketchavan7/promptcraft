// The agent pipeline: cache → Intent agent → Prompt agent → Critic → Recommender → memory.
// Pure orchestration: the LLM call and the memory store are passed in, so tests run it in Node
// with a fake LLM and an in-memory store. The service worker wires in the real ones.

import { isAiReady, modelFor } from './llm.js';
import { checkPrompt, buildRewriteRequest, cleanOutput, recommend } from './promptBuilder.js';
import {
  AI_THRESHOLD,
  applyIntent,
  buildChips,
  buildIntentRequest,
  categoryById,
  classifyHeuristic,
  essentialMissing,
  mergeBrief,
  parseIntentJson,
  slotQuestions
} from './intent.js';
import { buildBriefWriteRequest, composeTemplate, isComplex, maxTokensFor, wordBudget } from './composer.js';

export const INTENT_MAX_TOKENS = 60;

// What produced a cached answer. A change of provider, model or checks must not serve old answers.
export function cacheVariant(settings) {
  return [settings.provider, modelFor(settings.provider, settings.model), settings.checkEnabled ? 'checked' : 'unchecked'].join(':');
}
const BASIC_HINT = 'Basic template. Add an AI key in settings for a written prompt.';
const FAILED_CHECK_HINT = 'The AI prompt did not pass the check, so this is a basic template.';

// Only details the user gave (in the line or by tapping) count as habits; details filled
// from memory would otherwise keep reinforcing themselves.
export function ownSlots(brief) {
  return Object.fromEntries(
    Object.entries(brief?.slots ?? {}).filter(([id]) => brief.sources?.[id] !== 'memory')
  );
}

async function understand({ line, categoryId, brief: baseBrief, overrides, site }, { settings, llm, prof }) {
  if (baseBrief) return { brief: mergeBrief(baseBrief, overrides, prof), intentCall: false };

  const brief = classifyHeuristic(line, { categoryId, site, profile: prof });
  const unsure = brief.source === 'heuristic' && brief.confidence < AI_THRESHOLD && brief.line;
  if (!unsure || !isAiReady(settings)) return { brief, intentCall: false };

  try {
    const request = buildIntentRequest(brief.line, site);
    const reply = await llm(settings, request.system, request.user, {
      model: settings.fastModel || undefined,
      maxTokens: INTENT_MAX_TOKENS
    });
    return { brief: applyIntent(brief, parseIntentJson(reply), prof), intentCall: true };
  } catch {
    return { brief, intentCall: true }; // The keyword result is still usable.
  }
}

async function write(brief, { settings, llm, memory, prof }) {
  const category = categoryById(brief.categoryId);
  const questions = slotQuestions(category);
  const complex = isComplex(brief, prof);
  const budget = wordBudget(brief, prof);
  const maxTokens = maxTokensFor(budget);

  const examples =
    settings.memoryEnabled && complex ? (await memory.similar(brief)).map((record) => record.text) : [];
  const request = buildBriefWriteRequest(brief, { budget, examples });
  let text = cleanOutput(await llm(settings, request.system, request.user, { maxTokens }));
  if (!text) throw new Error('The AI returned an empty prompt.');

  if (!settings.checkEnabled) {
    return { text, mode: 'unchecked', confidence: 'medium', hint: category.improveHint, calls: 1 };
  }

  // Critic: the check costs nothing. A rewrite costs one more call, so only complex prompts get one;
  // a simple prompt that fails falls back to the template.
  let check = checkPrompt({ text, category, questions, answers: brief.slots });
  if (check.ok) return { text, mode: 'checked', confidence: 'high', hint: '', calls: 1 };
  if (complex) {
    const retry = buildRewriteRequest({ prompt: text, change: `Fix these problems: ${check.problems.join('; ')}`, site: brief.site });
    text = cleanOutput(await llm(settings, retry.system, retry.user, { maxTokens }));
    check = checkPrompt({ text, category, questions, answers: brief.slots });
    if (check.ok) return { text, mode: 'checked', confidence: 'medium', hint: category.improveHint, calls: 2 };
  }
  return { text: composeTemplate(brief), mode: 'basic', confidence: 'medium', hint: FAILED_CHECK_HINT, calls: complex ? 2 : 1 };
}

// input: { line?, categoryId?, site? } for a new request, or { brief, overrides } to change one.
// deps:  { settings, llm, memory, prof }
export async function makePrompt(input, deps) {
  const { settings, memory, prof } = deps;
  const { brief, intentCall } = await understand(input, deps);
  const category = categoryById(brief.categoryId);

  const base = {
    brief,
    chips: buildChips(brief),
    question: essentialMissing(brief),
    recommendation: recommend(category, prof),
    cached: false,
    calls: intentCall ? 1 : 0
  };

  let result;
  if (!isAiReady(settings)) {
    result = { text: composeTemplate(brief), mode: 'basic', confidence: 'medium', hint: BASIC_HINT };
  } else {
    const variant = cacheVariant(settings);
    const cached = await memory.cacheGet(brief, variant);
    if (cached) {
      result = { ...cached, cached: true };
    } else {
      const { calls, ...written } = await write(brief, deps);
      base.calls += calls;
      result = written;
      if (settings.memoryEnabled && result.mode !== 'basic') {
        result.memoryId = await memory.remember({
          categoryId: brief.categoryId,
          line: brief.line || brief.goalLabel || category.label,
          text: result.text
        });
      }
      if (result.mode !== 'basic') await memory.cachePut(brief, result, variant);
    }
  }

  // A chip change or an answered question re-runs the same request: count it once, as a new one.
  if (settings.memoryEnabled && !input.brief) {
    await memory.recordEvent({ type: 'made', categoryId: brief.categoryId, slots: ownSlots(brief) });
  }
  return { ...base, ...result };
}

// "Make it better" and "Didn't work?": one rewrite. A rewrite that passes the check (or any
// rewrite when checks are off) replaces the cached answer, so asking again returns it.
// An empty reply is an error, never a blank prompt.
export async function improvePrompt({ prompt, change, brief }, { settings, llm, memory }) {
  if (!isAiReady(settings)) throw new Error('Connect an AI in settings to use this.');
  const category = categoryById(brief?.categoryId) ?? categoryById('anything');
  const request = buildRewriteRequest({ prompt, change, site: brief?.site ?? null });
  const text = cleanOutput(await llm(settings, request.system, request.user));
  if (!text) throw new Error('The AI returned an empty prompt. Try again.');

  let result = { text, mode: 'unchecked', confidence: 'medium', hint: category.improveHint };
  let cacheable = !settings.checkEnabled;
  if (settings.checkEnabled) {
    const check = checkPrompt({ text, category, questions: slotQuestions(category), answers: brief?.slots ?? {} });
    if (check.ok) {
      result = { text, mode: 'checked', confidence: 'high', hint: '' };
      cacheable = true;
    }
  }
  if (brief && cacheable) await memory.cachePut(brief, result, cacheVariant(settings));
  return result;
}
