import { getCategory } from '../catalog.js';
import type { VectorStore } from '../db/vectorStore.js';
import type { CategoryId, FeedbackOutcome, UsualShortcut, UserBehaviorProfile } from '../types.js';

const OUTCOME_WEIGHT: Record<FeedbackOutcome, number> = {
  generated: 0.2,
  copied: 1.0,
  inserted: 1.5,
  ai_opened: 1.0,
  thumbs_up: 2.5,
  thumbs_down: -2.0,
  rewrite: -1.0
};

/**
 * Offline / Async Behaviour Analyst (0 LLM calls):
 * 1. Builds "Your usual" 1-tap shortcuts from recurring positive prompts.
 * 2. Computes per-category AI tool affinity scores for the Recommender.
 * 3. Extracts recurring chip preferences into opt-in user_memories.
 */
export async function analyzeUserBehavior(store: VectorStore, userId: string): Promise<UserBehaviorProfile> {
  const history = await store.listUserHistory(userId, 150);

  const comboBuckets = new Map<
    string,
    { categoryId: CategoryId; goal: string; chips: Record<string, string>; uses: number; score: number }
  >();
  const preferredTools: Partial<Record<CategoryId, Record<string, number>>> = {};
  const chipFrequency = new Map<string, Map<string, number>>();

  let positiveCount = 0;

  for (const item of history) {
    const weight = OUTCOME_WEIGHT[item.outcome] ?? 0;
    if (weight >= 1) positiveCount += 1;

    // 1. Track recurring category + goal + primary chip combinations
    const firstChipEntry = Object.entries(item.chips)[0];
    const comboKey = `${item.categoryId}::${item.goal}::${firstChipEntry ? `${firstChipEntry[0]}=${firstChipEntry[1]}` : ''}`;
    const bucket = comboBuckets.get(comboKey) ?? {
      categoryId: item.categoryId,
      goal: item.goal,
      chips: item.chips,
      uses: 0,
      score: 0
    };
    bucket.uses += 1;
    bucket.score += weight;
    comboBuckets.set(comboKey, bucket);

    // 2. Track AI tool win-rate per category
    if (item.targetAi) {
      const catTools = preferredTools[item.categoryId] ?? {};
      catTools[item.targetAi] = Number(((catTools[item.targetAi] ?? 0) + weight).toFixed(2));
      preferredTools[item.categoryId] = catTools;
    }

    // 3. Track recurring positive chip values for opt-in memory learning
    if (weight > 0) {
      for (const [k, v] of Object.entries(item.chips)) {
        if (!v) continue;
        const valMap = chipFrequency.get(k) ?? new Map<string, number>();
        valMap.set(v, (valMap.get(v) ?? 0) + 1);
        chipFrequency.set(k, valMap);
      }
    }
  }

  const usualShortcuts: UsualShortcut[] = Array.from(comboBuckets.entries())
    .filter(([, b]) => b.uses >= 2 && b.score > 0)
    .sort((a, b) => b[1].score - a[1].score || b[1].uses - a[1].uses)
    .slice(0, 3)
    .map(([key, b]) => {
      const cat = getCategory(b.categoryId);
      const primaryChip = Object.values(b.chips)[0];
      return {
        id: key,
        label: primaryChip ? `${cat.label}: ${primaryChip}` : `${cat.label}: ${b.goal}`,
        categoryId: b.categoryId,
        goal: b.goal,
        chips: b.chips,
        uses: b.uses
      };
    });

  // Persist learned preferences into vector memory ONLY if user opted in
  if (await store.getMemoryConsent(userId)) {
    for (const [chipKey, counts] of chipFrequency.entries()) {
      const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
      if (sorted[0] && sorted[0][1] >= 2) {
        await store.upsertMemory(userId, chipKey, sorted[0][0], 'learned');
      }
    }
  }

  const profile: UserBehaviorProfile = {
    userId,
    usualShortcuts,
    preferredTools,
    totalPrompts: history.length,
    positiveRate: history.length ? Number((positiveCount / history.length).toFixed(2)) : 0,
    updatedAt: new Date().toISOString()
  };

  await store.saveBehaviorProfile(profile);
  return profile;
}
