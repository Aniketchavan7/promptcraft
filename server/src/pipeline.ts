import { analyzeUserBehavior } from './agents/behaviorAnalyst.js';
import { runConditionalCritic } from './agents/criticAgent.js';
import { runIntentAgent } from './agents/intentAgent.js';
import { countWords, runPromptAgent } from './agents/promptAgent.js';
import { recommendTool } from './agents/recommender.js';
import type { VectorStore } from './db/vectorStore.js';
import {
  HttpLLMClient,
  defaultLLMConfigFromEnv,
  defaultLargeModel,
  defaultSmallModel,
  type LLMClient
} from './llm/router.js';
import type {
  BehaviorEventInput,
  BuildPromptRequest,
  BuildPromptResponse,
  LLMConfig
} from './types.js';

export class MrPromptPipeline {
  private readonly store: VectorStore;
  private readonly llm: LLMClient;
  private readonly baseLLMConfig: LLMConfig;

  constructor(params: { store: VectorStore; llm?: LLMClient; baseLLMConfig?: LLMConfig }) {
    this.store = params.store;
    this.llm = params.llm ?? new HttpLLMClient();
    this.baseLLMConfig = params.baseLLMConfig ?? defaultLLMConfigFromEnv();
  }

  private resolveLLMConfig(override?: Partial<LLMConfig>): LLMConfig {
    if (!override || !override.provider) return this.baseLLMConfig;
    const provider = override.provider;
    return {
      provider,
      apiKey: override.apiKey ?? this.baseLLMConfig.apiKey,
      smallModel: override.smallModel || defaultSmallModel(provider),
      largeModel: override.largeModel || defaultLargeModel(provider),
      localUrl: override.localUrl || this.baseLLMConfig.localUrl,
      customUrl: override.customUrl || this.baseLLMConfig.customUrl
    };
  }

  async buildPrompt(req: BuildPromptRequest): Promise<BuildPromptResponse> {
    const userId = (req.userId || 'local-user').trim();
    const rawInput = (req.rawInput || '').trim();
    const llmConfig = this.resolveLLMConfig(req.llmOverride);
    const isFixShortcut = req.mode === 'fix';

    const chipSig = Object.entries(req.chipOverrides ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('&');
    const cacheScope = `${req.categoryHint || 'auto'}|${req.goalHint || ''}|${req.site || ''}|${chipSig}|${req.clarificationAnswer || ''}`;

    // 1. Semantic Cache First (0 LLM tokens on hit)
    if (rawInput.length >= 4) {
      const cached = await this.store.lookupSemanticCache(cacheScope, rawInput, 0.94);
      if (cached && cached.response.status === 'ready' && cached.response.prompt) {
        const profile = await this.store.getBehaviorProfile(userId);
        const recommendation = recommendTool(cached.response.brief.categoryId, profile);
        const history = await this.store.recordHistory({
          userId,
          categoryId: cached.response.brief.categoryId,
          goal: cached.response.brief.goal,
          chips: Object.fromEntries(cached.response.brief.chips.map((c) => [c.key, c.value])),
          promptText: cached.response.prompt,
          wordCount: countWords(cached.response.prompt),
          targetAi: req.site ?? recommendation.pick.name,
          outcome: 'generated'
        });

        return {
          ...cached.response,
          historyId: history.id,
          recommendation,
          metrics: {
            ...(cached.response.metrics ?? {
              wordCount: countWords(cached.response.prompt),
              wordBudget: cached.response.brief.wordBudget,
              estimatedRetrySavingsPct: 45
            }),
            cacheHit: true,
            intentModelTier: 'none',
            promptModelTier: 'template',
            criticInvoked: false
          }
        };
      }
    }

    // 2. Top-K User Memory Retrieval (opt-in only, k=3)
    const memories = await this.store.searchMemories(
      userId,
      `${req.categoryHint || ''} ${rawInput}`.trim() || 'preferences',
      3
    );

    // 3. Intent Agent (Small model or deterministic fast-path)
    const { brief, usedLLM: intentUsedLLM } = await runIntentAgent({
      rawInput,
      categoryHint: req.categoryHint,
      goalHint: req.goalHint,
      chipOverrides: req.chipOverrides,
      clarificationAnswer: req.clarificationAnswer,
      // Alt+P shortcut is strictly 1 step: never interrupt with a question
      skipClarification: Boolean(req.skipClarification || isFixShortcut),
      site: req.site,
      memories,
      llm: this.llm,
      llmConfig
    });

    if (brief.missingQuestion) {
      return {
        ok: true,
        status: 'needs_clarification',
        brief,
        question: brief.missingQuestion
      };
    }

    // 4. Vector-retrieve closest Expert Template + Run Prompt Agent (Small vs Large model routing)
    const template = await this.store.findBestTemplate(
      brief.categoryId,
      `${brief.goal} ${rawInput}`.trim()
    );

    const { prompt: draftPrompt, tierUsed } = await runPromptAgent({
      brief,
      template,
      rawInput,
      clarificationAnswer: req.clarificationAnswer,
      site: req.site,
      memories,
      llm: this.llm,
      llmConfig
    });

    // 5. Conditional Critic Agent (runs LLM ONLY when confidence < 0.78 or deterministic check fails)
    const { prompt: finalPrompt, criticInvoked, qualityBadge } = await runConditionalCritic({
      prompt: draftPrompt,
      brief,
      template,
      rawInput,
      clarificationAnswer: req.clarificationAnswer,
      llm: this.llm,
      llmConfig
    });

    // 6. Zero-LLM Personalized Recommender
    const profile = await this.store.getBehaviorProfile(userId);
    const recommendation = recommendTool(brief.categoryId, profile);

    const wordCount = countWords(finalPrompt);
    const chipMap = Object.fromEntries(brief.chips.map((c) => [c.key, c.value]));
    const memoryChipCount = brief.chips.filter((c) => c.source === 'memory' || c.source === 'override').length;
    const estimatedRetrySavingsPct = Math.min(60, 30 + memoryChipCount * 8 + (qualityBadge === 'checked' ? 10 : 5));

    const history = await this.store.recordHistory({
      userId,
      categoryId: brief.categoryId,
      goal: brief.goal,
      chips: chipMap,
      promptText: finalPrompt,
      wordCount,
      targetAi: req.site ?? recommendation.pick.name,
      outcome: 'generated'
    });

    const response: BuildPromptResponse = {
      ok: true,
      status: 'ready',
      historyId: history.id,
      brief,
      prompt: finalPrompt,
      qualityBadge: tierUsed === 'template' ? 'basic' : qualityBadge,
      recommendation,
      metrics: {
        cacheHit: false,
        intentModelTier: intentUsedLLM ? 'small' : 'none',
        promptModelTier: tierUsed,
        criticInvoked,
        wordCount,
        wordBudget: brief.wordBudget,
        estimatedRetrySavingsPct
      }
    };

    if (rawInput.length >= 4) {
      await this.store.storeSemanticCache(cacheScope, rawInput, response);
    }

    return response;
  }

  async recordBehaviorEvent(event: BehaviorEventInput) {
    const userId = (event.userId || 'local-user').trim();
    if (event.historyId) {
      await this.store.updateHistoryOutcome(event.historyId, event.outcome, event.targetAi);
    } else {
      await this.store.recordHistory({
        userId,
        categoryId: event.categoryId,
        goal: event.goal,
        chips: event.chips ?? {},
        promptText: '',
        wordCount: 0,
        targetAi: event.targetAi ?? null,
        outcome: event.outcome
      });
    }
    // Run offline/async-style Behaviour Analyst update immediately so profile stays fresh
    return analyzeUserBehavior(this.store, userId);
  }
}
