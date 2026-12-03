import { RANKINGS, getCategory } from '../catalog.js';
import type { CategoryId, ToolOption, ToolRecommendation, UserBehaviorProfile } from '../types.js';

/**
 * Zero-LLM Recommender:
 * Blends leaderboard rank with the user's personal historical win-rate for this task category.
 */
export function recommendTool(
  categoryId: CategoryId,
  profile: UserBehaviorProfile | null
): ToolRecommendation {
  const category = getCategory(categoryId);
  const baseList = RANKINGS[category.rankingKey] ?? RANKINGS.writing;
  const userScores = profile?.preferredTools?.[categoryId] ?? {};

  const scored: Array<{ tool: ToolOption; score: number; affinity: number }> = baseList.map((tool, index) => {
    const rankScore = (baseList.length - index) * 1.0;
    const rawAffinity = userScores[tool.name] ?? 0;
    const clampedAffinity = Math.max(-2, Math.min(4, rawAffinity));
    return {
      tool,
      affinity: rawAffinity,
      score: rankScore + 0.45 * clampedAffinity
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const personalized = top.affinity > 0;

  const reason = personalized
    ? `Top match for ${category.label.toLowerCase()} — boosted because ${top.tool.name} works well in your history.`
    : `Top-ranked for ${category.rankingKey} tasks with low retry rate.`;

  return {
    rankingKey: category.rankingKey,
    pick: top.tool,
    alternatives: scored.slice(1, 3).map((s) => s.tool),
    reason,
    personalized
  };
}
