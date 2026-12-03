// Intent agent: turns a rough line into a structured brief.
// Step 1 is a keyword classifier that costs no tokens. Step 2, a tiny JSON call to a small
// model, runs only when step 1 is unsure (see AI_THRESHOLD). No Chrome APIs here.
//
// Brief: {
//   line, site, categoryId, goalLabel,
//   slots:   { questionId: value },          answers to the category's three questions
//   sources: { questionId: 'line'|'memory'|'user' },
//   confidence: 0..1, source: 'heuristic'|'ai'|'user'
// }

import { CATEGORIES, GENERIC_QUESTIONS } from '../data.js';
import { cleanOutput } from './promptBuilder.js';

export const AI_THRESHOLD = 0.6;

export function categoryById(id) {
  return CATEGORIES.find((category) => category.id === id) ?? null;
}

// The three questions whose answers become the brief's slots and the result's chips.
export function slotQuestions(category) {
  return category?.questions?.length ? category.questions : GENERIC_QUESTIONS;
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Whole-word, case-insensitive. Works for phrases such as "landing page".
export function mentionsTerm(line, term) {
  if (!term) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(term.toLowerCase())}($|[^\\p{L}\\p{N}])`, 'u').test(
    line.toLowerCase()
  );
}

// Short words such as "Me" or "Go" match too much ordinary text, so only numbers may be short.
function matchableOption(option) {
  return option.length >= 3 || /^\d+$/.test(option);
}

function matchGoal(line, category) {
  for (const goal of category.goals ?? []) {
    // Labels only: ids such as "plan" or "edit" match too much ordinary text.
    if (goal.label.length >= 3 && mentionsTerm(line, goal.label)) return goal.label;
  }
  return null;
}

function scoreCategory(line, category) {
  let score = 0;
  for (const keyword of category.keywords ?? []) {
    if (mentionsTerm(line, keyword)) score += keyword.includes(' ') ? 2 : 1;
  }
  if (matchGoal(line, category)) score += 1;
  return score;
}

// Fills slots from the line first, then from what this user usually picks for the category.
export function extractSlots(line, category, prof) {
  const slots = {};
  const sources = {};
  const prefs = prof?.slotPrefs?.[category.id] ?? {};
  for (const question of slotQuestions(category)) {
    const hit = question.options.find((option) => matchableOption(option) && mentionsTerm(line ?? '', option));
    if (hit) {
      slots[question.id] = hit;
      sources[question.id] = 'line';
    } else if (prefs[question.id]) {
      slots[question.id] = prefs[question.id];
      sources[question.id] = 'memory';
    }
  }
  return { slots, sources };
}

// Step 1. With a forced categoryId (a tile tap or a chip change) confidence is full.
export function classifyHeuristic(line, { categoryId = null, site = null, profile: prof = null } = {}) {
  const text = (line ?? '').trim();
  let category = categoryById(categoryId);
  let confidence = 1;
  let source = 'user';

  if (!category) {
    const scored = CATEGORIES.filter((c) => c.id !== 'anything')
      .map((c) => ({ category: c, score: scoreCategory(text, c) }))
      .sort((a, b) => b.score - a.score);
    const [first, second] = scored;
    source = 'heuristic';
    if (!first || first.score === 0) {
      category = categoryById('anything');
      confidence = 0.3;
    } else {
      category = first.category;
      const margin = first.score > (second?.score ?? 0) ? 0.1 : -0.1;
      confidence = Math.min(0.95, 0.5 + 0.15 * first.score + margin);
    }
  }

  const { slots, sources } = extractSlots(text, category, prof);
  return {
    line: text,
    site,
    categoryId: category.id,
    goalLabel: matchGoal(text, category),
    slots,
    sources,
    confidence,
    source
  };
}

// Step 2: the smallest useful request. Only ids and labels go to the model.
export function buildIntentRequest(line, site) {
  const choices = CATEGORIES.map((c) => `${c.id} (${c.label})`).join(', ');
  const system = [
    'Classify the request. Output ONLY JSON: {"category":"<id>","goal":"<2-4 word goal>"}.',
    `Category ids: ${choices}.`,
    'Use "anything" when none fit.'
  ].join('\n');
  return { system, user: `${site ? `Site: ${site}\n` : ''}Request: ${line.trim()}` };
}

export function parseIntentJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(cleanOutput(text));
  } catch {
    const match = /\{[\s\S]*\}/.exec(text ?? '');
    if (!match) return null;
    try {
      parsed = JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
  const category = categoryById(parsed?.category);
  if (!category) return null;
  const goal = typeof parsed.goal === 'string' ? parsed.goal.trim().slice(0, 40) : '';
  return { categoryId: category.id, goalLabel: goal || null };
}

// Applies the model's answer to a heuristic brief, re-reading slots for the new category.
export function applyIntent(brief, intent, prof) {
  if (!intent) return brief;
  const category = categoryById(intent.categoryId);
  const { slots, sources } = extractSlots(brief.line, category, prof);
  return {
    ...brief,
    categoryId: category.id,
    goalLabel: matchGoal(brief.line, category) ?? intent.goalLabel,
    slots,
    sources,
    confidence: 0.8,
    source: 'ai'
  };
}

// overrides: { categoryId?, goalLabel?, slots?: { id: value | null } }
export function mergeBrief(brief, overrides = {}, prof = null) {
  let next = brief;
  if (overrides.categoryId && overrides.categoryId !== brief.categoryId) {
    next = classifyHeuristic(brief.line, { categoryId: overrides.categoryId, site: brief.site, profile: prof });
  }
  next = { ...next, slots: { ...next.slots }, sources: { ...next.sources } };
  if (Object.hasOwn(overrides, 'goalLabel')) next.goalLabel = overrides.goalLabel || null;
  for (const [id, value] of Object.entries(overrides.slots ?? {})) {
    if (value) {
      next.slots[id] = value;
      next.sources[id] = 'user';
    } else {
      delete next.slots[id];
      delete next.sources[id];
    }
  }
  return next;
}

// At most one question, and only for the category's essential detail.
export function essentialMissing(brief) {
  const category = categoryById(brief.categoryId);
  const id = category?.essential;
  if (!id || brief.slots[id]) return null;
  const question = slotQuestions(category).find((q) => q.id === id);
  return question ? { id: question.id, prompt: question.prompt, options: question.options } : null;
}

// What the result view shows: tap a chip to change one detail.
export function buildChips(brief) {
  const category = categoryById(brief.categoryId);
  const chips = [
    {
      id: 'categoryId',
      prompt: 'Task type',
      value: category.label,
      options: CATEGORIES.map((c) => ({ value: c.id, label: c.label }))
    }
  ];
  if (category.goals.length) {
    chips.push({
      id: 'goalLabel',
      prompt: 'Goal',
      value: brief.goalLabel,
      options: category.goals.map((goal) => ({ value: goal.label, label: goal.label }))
    });
  }
  for (const question of slotQuestions(category)) {
    chips.push({
      id: question.id,
      prompt: question.prompt,
      value: brief.slots[question.id] ?? null,
      source: brief.sources[question.id] ?? null,
      options: question.options.map((option) => ({ value: option, label: option }))
    });
  }
  return chips;
}
