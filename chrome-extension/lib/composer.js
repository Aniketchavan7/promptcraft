// Prompt agent: writes the prompt from a brief (see intent.js).
// Simple briefs get a short word budget and no examples. Complex briefs get a bigger budget
// and up to two of this user's past prompts that worked, as style examples.
// No Chrome APIs here.

import { buildBasicPrompt, buildWriteRequest } from './promptBuilder.js';
import { categoryById, slotQuestions } from './intent.js';
import { struggles } from './behaviour.js';

export const BUDGET = { simple: 80, complex: 180 };
export const MAX_EXAMPLES = 2;
const EXAMPLE_WORDS = 60;
const COMPLEX_LINE_WORDS = 20;

const countWords = (text) => (text ?? '').trim().split(/\s+/).filter(Boolean).length;

export function isComplex(brief, prof = null) {
  const category = categoryById(brief.categoryId);
  return (
    countWords(brief.line) > COMPLEX_LINE_WORDS ||
    category?.family === 'build' ||
    struggles(prof, brief.categoryId)
  );
}

export function wordBudget(brief, prof = null) {
  return isComplex(brief, prof) ? BUDGET.complex : BUDGET.simple;
}

// Output cap for the AI call: about 1.3 tokens a word, plus room for section labels.
export function maxTokensFor(budget) {
  return Math.ceil(budget * 1.6) + 40;
}

export function trimWords(text, limit) {
  const words = (text ?? '').trim().split(/\s+/).filter(Boolean);
  return words.length <= limit ? words.join(' ') : `${words.slice(0, limit).join(' ')} …`;
}

function taskLine(brief) {
  if (!brief.line) return `${brief.goalLabel ?? 'Help me'}. [describe what you need]`;
  const sentence = /[.!?]$/.test(brief.line) ? brief.line : `${brief.line}.`;
  return brief.goalLabel ? `${sentence} Goal: ${brief.goalLabel}.` : sentence;
}

// Template fill: no AI, no tokens. Used without an AI key and as the Critic's last fallback.
export function composeTemplate(brief) {
  const category = categoryById(brief.categoryId);
  return buildBasicPrompt({
    category,
    goal: { label: brief.goalLabel ?? 'Help me' },
    questions: slotQuestions(category),
    answers: brief.slots,
    task: taskLine(brief)
  });
}

export function buildBriefWriteRequest(brief, { budget = BUDGET.simple, examples = [] } = {}) {
  const category = categoryById(brief.categoryId);
  const base = buildWriteRequest({
    category,
    goal: { label: brief.goalLabel ?? 'Custom' },
    questions: slotQuestions(category),
    answers: brief.slots,
    details: brief.line,
    site: brief.site
  });
  const system = [
    base.system,
    `Keep the prompt under ${budget} words.`,
    'Say exactly what output, format and length the user wants, so the first answer is right and needs no retry.'
  ].join('\n');

  const shown = examples.slice(0, MAX_EXAMPLES).map((text) => trimWords(text, EXAMPLE_WORDS));
  const user = shown.length
    ? `${base.user}\n\nPrompts this user liked before. Match their style; do not copy their facts:\n${shown
        .map((text) => `---\n${text}`)
        .join('\n')}`
    : base.user;
  return { system, user };
}
