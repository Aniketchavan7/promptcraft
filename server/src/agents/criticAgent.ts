import { getCategory } from '../catalog.js';
import type { LLMClient } from '../llm/router.js';
import type { ExpertTemplate, IntentBrief, LLMConfig } from '../types.js';
import { countWords, renderDeterministicPrompt, trimToWordBudget } from './promptAgent.js';

const TEXT_SECTIONS = ['Role', 'Task', 'Context', 'Format', 'Limits'];
const VISUAL_SECTIONS = ['Prompt', 'Keep', 'Avoid'];

function hasLabel(text: string, label: string): boolean {
  return new RegExp(`(^|\\n)\\s*\\**${label}\\**\\s*:\\s*\\S`, 'i').test(text);
}

export function validatePromptStructure(prompt: string, brief: IntentBrief): string[] {
  const category = getCategory(brief.categoryId);
  const expected = category.shape === 'visual' ? VISUAL_SECTIONS : TEXT_SECTIONS;
  const issues: string[] = [];

  for (const label of expected) {
    if (!hasLabel(prompt, label)) issues.push(`Missing ${label}: section`);
  }

  const lower = prompt.toLowerCase();
  for (const chip of brief.chips) {
    const token = chip.value.toLowerCase().split(/\s|\/|\(/)[0];
    if (token.length >= 3 && !lower.includes(token)) {
      issues.push(`Missing chip "${chip.value}"`);
    }
  }

  const words = countWords(prompt);
  // Allow 15% slack before trimming/rewriting
  if (words > Math.ceil(brief.wordBudget * 1.15)) {
    issues.push(`Exceeds word budget (${words} > ${brief.wordBudget})`);
  }

  if (/\bundefined\b/.test(prompt)) {
    issues.push('Contains literal "undefined"');
  }

  return issues;
}

/**
 * Conditional Critic Agent:
 * - High-confidence prompts that pass deterministic checks skip the LLM completely (0 extra tokens).
 * - LLM Critic runs ONLY when deterministic validation fails OR brief.confidence < 0.78.
 */
export async function runConditionalCritic(params: {
  prompt: string;
  brief: IntentBrief;
  template: ExpertTemplate;
  rawInput: string;
  clarificationAnswer?: string | null;
  llm: LLMClient;
  llmConfig: LLMConfig;
}): Promise<{ prompt: string; criticInvoked: boolean; qualityBadge: 'checked' | 'basic' }> {
  const { prompt, brief, template, rawInput, clarificationAnswer, llm, llmConfig } = params;
  const issues = validatePromptStructure(prompt, brief);
  const needsLLMReview = issues.length > 0 || brief.confidence < 0.78;

  if (!needsLLMReview) {
    return { prompt, criticInvoked: false, qualityBadge: 'checked' };
  }

  if (!llm.isAvailable(llmConfig)) {
    if (issues.length === 0) {
      return { prompt, criticInvoked: false, qualityBadge: 'basic' };
    }
    const clean = trimToWordBudget(
      renderDeterministicPrompt({ brief, template, rawInput, clarificationAnswer }),
      brief.wordBudget
    );
    return { prompt: clean, criticInvoked: false, qualityBadge: 'basic' };
  }

  try {
    const repaired = await llm.complete({
      cfg: llmConfig,
      tier: 'small',
      maxTokens: 240,
      system: `Fix this prompt so it keeps every section label, includes all chips (${brief.chips
        .map((c) => c.value)
        .join(', ')}), and stays under ${brief.wordBudget} words. Output ONLY the fixed prompt.`,
      user: `Issues: ${issues.join('; ') || 'Low confidence — tighten clarity'}\n\nPrompt:\n${prompt}`
    });

    const secondIssues = validatePromptStructure(repaired, brief);
    if (secondIssues.length === 0) {
      return { prompt: repaired, criticInvoked: true, qualityBadge: 'checked' };
    }
  } catch {
    // Fall through to deterministic safe template
  }

  const safeFallback = trimToWordBudget(
    renderDeterministicPrompt({ brief, template, rawInput, clarificationAnswer }),
    brief.wordBudget
  );
  return { prompt: safeFallback, criticInvoked: true, qualityBadge: 'basic' };
}
