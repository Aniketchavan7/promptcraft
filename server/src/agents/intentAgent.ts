import { CATEGORIES, COMPLEX_WORD_BUDGET, SIMPLE_WORD_BUDGET, getCategory } from '../catalog.js';
import type { LLMClient } from '../llm/router.js';
import type {
  CategoryId,
  CategoryMeta,
  ChipValue,
  Complexity,
  IntentBrief,
  LLMConfig,
  MissingQuestion,
  UserMemory
} from '../types.js';

function classifyCategoryHeuristic(rawInput: string, hint?: CategoryId): { category: CategoryMeta; matchedKeywords: number } {
  if (hint && hint !== 'anything') {
    return { category: getCategory(hint), matchedKeywords: 2 };
  }
  const lower = rawInput.toLowerCase();
  let best: CategoryMeta = getCategory('anything');
  let bestScore = 0;

  for (const cat of CATEGORIES) {
    if (cat.id === 'anything') continue;
    let score = 0;
    for (const kw of cat.keywords) {
      if (lower.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = cat;
    }
  }
  return { category: best, matchedKeywords: bestScore };
}

function detectComplexity(rawInput: string, chipOverrides?: Record<string, string>): Complexity {
  const words = rawInput.trim().split(/\s+/).filter(Boolean).length;
  const complexSignals = /\b(architecture|system design|distributed|microservices|migration|multi-step|production|security|end-to-end|refactor|schema)\b/i;
  const detailedOverride = Object.values(chipOverrides ?? {}).some((v) => /detailed|long-form|step-by-step/i.test(v));
  if (words > 28 || complexSignals.test(rawInput) || detailedOverride) {
    return 'complex';
  }
  return 'simple';
}

function buildChips(
  category: CategoryMeta,
  rawInput: string,
  memories: UserMemory[],
  overrides: Record<string, string> = {}
): ChipValue[] {
  const lower = rawInput.toLowerCase();
  const memMap = new Map<string, string>();
  for (const m of memories) {
    memMap.set(m.key.toLowerCase(), m.value);
  }

  return category.chipDimensions.map((dim) => {
    // 1. Explicit user tap override wins
    if (overrides[dim.key]) {
      return {
        key: dim.key,
        label: dim.label,
        value: overrides[dim.key],
        source: 'override',
        options: dim.options
      };
    }

    // 2. Mentioned directly in raw input
    const fromInput = dim.options.find((opt) => lower.includes(opt.toLowerCase().split(/\s|\//)[0]));
    if (fromInput) {
      return {
        key: dim.key,
        label: dim.label,
        value: fromInput,
        source: 'input',
        options: dim.options
      };
    }

    // 3. Retrieved from opt-in user memory
    const memVal = memMap.get(dim.key.toLowerCase()) ?? memMap.get(`${category.id}.${dim.key}`.toLowerCase());
    if (memVal) {
      const options = dim.options.includes(memVal) ? dim.options : [memVal, ...dim.options];
      return {
        key: dim.key,
        label: dim.label,
        value: memVal,
        source: 'memory',
        options
      };
    }

    // 4. Smart category default
    return {
      key: dim.key,
      label: dim.label,
      value: dim.defaultValue,
      source: 'default',
      options: dim.options
    };
  });
}

function maybeAskSingleQuestion(
  category: CategoryMeta,
  rawInput: string,
  hasHint: boolean,
  skipClarification?: boolean,
  clarificationAnswer?: string | null
): { question: MissingQuestion | null; confidence: number } {
  if (skipClarification || clarificationAnswer) {
    return { question: null, confidence: 0.88 };
  }

  const trimmed = rawInput.trim();
  const wordCount = trimmed ? trimmed.split(/\s+/).length : 0;

  // Tapping a specific category tile gives immediate result with editable chips (2-step flow!)
  if (hasHint && category.id !== 'anything') {
    return { question: null, confidence: trimmed ? 0.9 : 0.84 };
  }

  // Only ask AT MOST ONE question when input is genuinely too vague (< 3 meaningful words in Anything/unclassified)
  if (!trimmed || (category.id === 'anything' && wordCount < 3)) {
    return {
      confidence: 0.55,
      question: {
        id: 'essential_goal',
        prompt: 'What is this for?',
        options: ['Write or edit code', 'Fix an error', 'Write post or email', 'Create image or slides']
      }
    };
  }

  return { question: null, confidence: category.id === 'anything' ? 0.76 : 0.88 };
}

export async function runIntentAgent(params: {
  rawInput: string;
  categoryHint?: CategoryId;
  goalHint?: string;
  chipOverrides?: Record<string, string>;
  clarificationAnswer?: string | null;
  skipClarification?: boolean;
  site?: string | null;
  memories: UserMemory[];
  llm: LLMClient;
  llmConfig: LLMConfig;
}): Promise<{ brief: IntentBrief; usedLLM: boolean }> {
  const {
    rawInput = '',
    categoryHint,
    goalHint,
    chipOverrides,
    clarificationAnswer,
    skipClarification,
    memories,
    llm,
    llmConfig
  } = params;

  const combinedInput = clarificationAnswer ? `${rawInput} (${clarificationAnswer})`.trim() : rawInput.trim();
  let { category, matchedKeywords } = classifyCategoryHeuristic(combinedInput, categoryHint);
  let goal = goalHint || category.defaultGoal;
  let usedLLM = false;

  // Use small, fast model ONLY when no category tile was chosen AND heuristic match is weak
  if (!categoryHint && matchedKeywords === 0 && combinedInput.split(/\s+/).length >= 3 && llm.isAvailable(llmConfig)) {
    try {
      usedLLM = true;
      const validIds = CATEGORIES.map((c) => c.id).join('|');
      const reply = await llm.complete({
        cfg: llmConfig,
        tier: 'small',
        maxTokens: 90,
        system: `Classify user request into JSON: {"categoryId":"${validIds}","goal":"2-4 words","complexity":"simple|complex","confidence":0.0-1.0}. JSON only.`,
        user: combinedInput.slice(0, 300)
      });
      const parsed = JSON.parse(reply) as Partial<{
        categoryId: CategoryId;
        goal: string;
        complexity: Complexity;
        confidence: number;
      }>;
      if (parsed.categoryId) category = getCategory(parsed.categoryId);
      if (parsed.goal) goal = parsed.goal.slice(0, 40);
    } catch {
      // Fall back to heuristic cleanly
    }
  }

  const complexity = detectComplexity(combinedInput, chipOverrides);
  const wordBudget = complexity === 'complex' ? COMPLEX_WORD_BUDGET : SIMPLE_WORD_BUDGET;
  const chips = buildChips(category, combinedInput, memories, chipOverrides);
  const { question, confidence } = maybeAskSingleQuestion(
    category,
    combinedInput,
    Boolean(categoryHint),
    skipClarification,
    clarificationAnswer
  );

  return {
    usedLLM,
    brief: {
      categoryId: category.id,
      goal,
      complexity,
      wordBudget,
      chips,
      missingQuestion: question,
      confidence
    }
  };
}
