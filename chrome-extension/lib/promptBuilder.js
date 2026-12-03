// Pure prompt logic for Mr Prompt: basic templates, AI request builders,
// the automatic check (PA-4, the Critic's no-AI step) and the tool pick (LR-4). No Chrome APIs here, so tests can import it.

import { RANKINGS, SITES, SNAPSHOT } from '../data.js';
import { favouriteAi } from './behaviour.js';

export const TEXT_SECTIONS = ['Role', 'Task', 'Context', 'Format', 'Limits'];
export const VISUAL_SECTIONS = ['Prompt', 'Keep', 'Avoid'];

const CHANGE_NOTES = {
  Shorter: 'Make it shorter. Remove filler and keep every requirement.',
  'More detail': 'Add more specific detail and clear checks for a good result.',
  Friendlier: 'Use a warmer, friendlier tone.',
  'More formal': 'Use a more formal, professional tone.',
  'Too vague': 'It was too vague. Make the task and the expected result specific.',
  'Wrong format': 'The output format was wrong. Make the Format section exact.',
  'Missed a detail': 'It missed a detail. Include every detail from the original.',
  'Too long': 'It was too long. Cut it to what matters.'
};

export function sectionsFor(category) {
  return category.shape === 'visual' ? VISUAL_SECTIONS : TEXT_SECTIONS;
}

function answeredPairs(questions, answers = {}) {
  return questions
    .map((q) => ({ id: q.id, question: q.prompt, keep: Boolean(q.keep), value: answers[q.id] }))
    .filter((pair) => typeof pair.value === 'string' && pair.value.trim() !== '')
    .map((pair) => ({ ...pair, value: pair.value.trim() }));
}

function joinSections(pairs) {
  return pairs.map(([label, body]) => `${label}: ${body}`).join('\n\n');
}

export function siteName(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    const hit = SITES.find((site) => host === site.host || host.endsWith(`.${site.host}`));
    return hit ? hit.name : null;
  } catch {
    return null;
  }
}

// Offline template. Used when no AI is connected (FR-28) and labelled "Basic" in the UI.
// `task` replaces the goal + details line when the user's own words already say what they need.
export function buildBasicPrompt({ category, goal, questions = category.questions, answers, details, task: ownTask }) {
  const pairs = answeredPairs(questions, answers);
  const extra = (details ?? '').trim();
  const task = ownTask ?? `${goal?.label ?? 'Help me'}.${extra ? ` ${extra}` : ' [describe what you need]'}`;
  const context = pairs.length
    ? pairs.map((pair) => `- ${pair.question} ${pair.value}`).join('\n')
    : '- [add any background]';

  if (category.shape === 'visual') {
    const keep = pairs.filter((pair) => pair.keep).map((pair) => pair.value);
    return joinSections([
      ['Prompt', `${task}\n${context}`],
      ['Keep', keep.length ? keep.join(', ') : 'The main subject and the overall look.'],
      ['Avoid', category.avoid ?? 'Watermarks and extra text.']
    ]);
  }

  return joinSections([
    ['Role', `You are ${category.role}.`],
    ['Task', task],
    ['Context', context],
    ['Format', category.format],
    ['Limits', 'Stay on the task. If something important is missing, ask one short question first.']
  ]);
}

// Builds the request that asks the AI to write the full prompt.
export function buildWriteRequest({ category, goal, questions = category.questions, answers, details, site }) {
  const pairs = answeredPairs(questions, answers);
  const labels = sectionsFor(category).map((label) => `${label}:`).join(' ');
  const system = [
    'You are a senior prompt engineer. Write ONE ready-to-paste prompt for the user.',
    `The prompt will be pasted into: ${site ?? 'any AI tool'}.`,
    `Use these labelled sections, each on its own line, in this order: ${labels}`,
    'Use every answer the user gave. Do not invent facts about the user.',
    'Use short, plain words. No jargon.',
    'Put [square brackets] around details the user must fill in.',
    'Output only the prompt. No preamble and no notes.'
  ].join('\n');
  const user = [
    `Task type: ${category.label}`,
    `Goal: ${goal?.label ?? 'Custom'}`,
    ...pairs.map((pair) => `${pair.question} ${pair.value}`),
    `Extra details: ${details?.trim() || 'none'}`
  ].join('\n');
  return { system, user };
}

// Builds the request that rewrites an existing prompt ("Make it better", "Didn't work?").
export function buildRewriteRequest({ prompt, change, site }) {
  const note = Object.hasOwn(CHANGE_NOTES, change) ? CHANGE_NOTES[change] : change;
  const system = [
    'You are a senior prompt engineer. Rewrite the prompt below.',
    `The prompt will be pasted into: ${site ?? 'any AI tool'}.`,
    'Keep every section label and every user detail. Keep [square brackets].',
    'Output only the rewritten prompt.'
  ].join('\n');
  return { system, user: `Change: ${note}\n\nPrompt:\n${prompt}` };
}

// Removes a code fence or stray whitespace around the AI's reply.
export function cleanOutput(text) {
  return (text ?? '')
    .replace(/^\s*```[a-zA-Z]*\s*\n?/, '')
    .replace(/\n?```\s*$/, '')
    .trim();
}

function hasSection(body, label) {
  const pattern = new RegExp(`(^|\\n)\\s*[#*-]*\\s*\\**${label}\\**\\s*:\\s*\\S`, 'i');
  return pattern.test(body);
}

// Heuristic: the answer appears, or its first word stem does. Paraphrases can pass or fail.
function mentions(body, value) {
  const haystack = body.toLowerCase();
  const needle = value.toLowerCase();
  if (haystack.includes(needle)) return true;
  const stem = needle.split(/\s+/)[0].slice(0, 5);
  return stem.length >= 3 && haystack.includes(stem);
}

// Automatic check (PA-4): all sections present, every answer used, no leftover placeholder.
export function checkPrompt({ text, category, questions = category.questions, answers }) {
  const body = text ?? '';
  const problems = [];

  for (const label of sectionsFor(category)) {
    if (!hasSection(body, label)) problems.push(`Missing the ${label} section`);
  }
  for (const pair of answeredPairs(questions, answers)) {
    if (!mentions(body, pair.value)) problems.push(`Leaves out the answer "${pair.value}"`);
  }
  if (/undefined/.test(body)) problems.push('Contains the word "undefined"');

  return { ok: problems.length === 0, problems };
}

// Recommender: the top tool for the category's ranking, plus two alternatives (LR-4).
// Falls back to the writing ranking so a recommendation always shows (LR-7).
// With a behaviour profile, a tool this user keeps opening for this ranking moves to the top.
// No AI call.
export function recommend(category, prof = null) {
  const key = Object.hasOwn(RANKINGS, category?.rankingKey) ? category.rankingKey : 'writing';
  let list = RANKINGS[key];
  const favourite = favouriteAi(prof, key);
  const personal = Boolean(favourite) && list.some((tool) => tool.name === favourite) && list[0].name !== favourite;
  if (personal) {
    list = [list.find((tool) => tool.name === favourite), ...list.filter((tool) => tool.name !== favourite)];
  }
  const [pick, ...rest] = list;
  return {
    key,
    pick,
    alternatives: rest.slice(0, 2),
    snapshot: SNAPSHOT,
    reason: personal ? `You usually use ${favourite} for this.` : ''
  };
}
