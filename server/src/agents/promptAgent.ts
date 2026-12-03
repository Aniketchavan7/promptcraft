import { getCategory } from '../catalog.js';
import type { LLMClient, ModelTier } from '../llm/router.js';
import type { ExpertTemplate, IntentBrief, LLMConfig, UserMemory } from '../types.js';

export function countWords(text: string): number {
  return (text ?? '').trim().split(/\s+/).filter(Boolean).length;
}

export function trimToWordBudget(text: string, maxWords: number): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let used = 0;

  for (const line of lines) {
    const lineWords = line.trim().split(/\s+/).filter(Boolean);
    if (lineWords.length === 0) {
      out.push('');
      continue;
    }
    if (used + lineWords.length <= maxWords) {
      out.push(line);
      used += lineWords.length;
    } else {
      const remaining = Math.max(0, maxWords - used);
      if (remaining >= 4 || out.length === 0) {
        out.push(lineWords.slice(0, Math.max(4, remaining)).join(' '));
      }
      break;
    }
  }
  return out.join('\n').trim();
}

export function renderDeterministicPrompt(params: {
  brief: IntentBrief;
  template: ExpertTemplate;
  rawInput: string;
  clarificationAnswer?: string | null;
}): string {
  const { brief, template, rawInput, clarificationAnswer } = params;
  const category = getCategory(brief.categoryId);
  const cleanRaw = rawInput.trim();
  const extra = clarificationAnswer ? ` (${clarificationAnswer})` : '';

  const taskLine = cleanRaw
    ? `${cleanRaw}${extra}`
    : `${brief.goal}: [describe exact subject or paste input here]`;

  const chipSummary = brief.chips.map((c) => `${c.label}: ${c.value}`).join(' · ');

  if (template.shape === 'visual') {
    const keepChip = brief.chips.find((c) => c.key === 'keep')?.value ?? 'Main subject and proportions';
    const otherChips = brief.chips
      .filter((c) => c.key !== 'keep')
      .map((c) => `${c.label}: ${c.value}`)
      .join(', ');
    return [
      `Prompt: ${taskLine}. ${otherChips}.`,
      `Keep: ${keepChip}.`,
      `Avoid: ${template.avoidRules}`
    ].join('\n');
  }

  return [
    `Role: Act as ${category.role}.`,
    `Task: ${taskLine}`,
    `Context: ${chipSummary}.`,
    `Format: ${template.formatGuide}`,
    `Limits: ${template.avoidRules} Be direct and skip filler.`
  ].join('\n');
}

export async function runPromptAgent(params: {
  brief: IntentBrief;
  template: ExpertTemplate;
  rawInput: string;
  clarificationAnswer?: string | null;
  site?: string | null;
  memories: UserMemory[];
  llm: LLMClient;
  llmConfig: LLMConfig;
}): Promise<{ prompt: string; tierUsed: 'template' | ModelTier }> {
  const { brief, template, rawInput, clarificationAnswer, site, memories, llm, llmConfig } = params;

  const fallback = renderDeterministicPrompt({ brief, template, rawInput, clarificationAnswer });
  if (!llm.isAvailable(llmConfig)) {
    return { prompt: trimToWordBudget(fallback, brief.wordBudget), tierUsed: 'template' };
  }

  // Model tiering: small model for simple tasks, large model ONLY for complex requests
  const tier: ModelTier = brief.complexity === 'complex' ? 'large' : 'small';
  const labels =
    template.shape === 'visual'
      ? 'Prompt:, Keep:, Avoid:'
      : 'Role:, Task:, Context:, Format:, Limits:';

  const memoryLine = memories.length
    ? `User preferences: ${memories.map((m) => `${m.key}=${m.value}`).join(', ')}`
    : '';

  const system = [
    'You are a principal prompt engineer optimizing for first-try accuracy and minimal downstream token waste.',
    `Target AI: ${site || 'general AI assistant'}.`,
    `Output ONLY the prompt using exact section labels (${labels}), one section per line.`,
    `Strict word budget: AT MOST ${brief.wordBudget} words total.`,
    'Include every provided chip value. Put [brackets] where user must paste missing input.',
    'Forbid fluff, apologies, and generic intros in Limits/Avoid.'
  ].join('\n');

  const user = [
    `Category: ${brief.categoryId} (${brief.goal})`,
    `Draft: ${rawInput.trim() || '[none — tile selected]'}`,
    clarificationAnswer ? `Clarification: ${clarificationAnswer}` : '',
    `Chips: ${brief.chips.map((c) => `${c.label}=${c.value}`).join('; ')}`,
    memoryLine,
    `Reference skeleton:\n${template.skeleton}`
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const generated = await llm.complete({
      cfg: llmConfig,
      tier,
      system,
      user,
      maxTokens: brief.complexity === 'complex' ? 320 : 180
    });
    return { prompt: generated || fallback, tierUsed: tier };
  } catch {
    return { prompt: trimToWordBudget(fallback, brief.wordBudget), tierUsed: 'template' };
  }
}
