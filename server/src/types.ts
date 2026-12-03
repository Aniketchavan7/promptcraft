export type CategoryId =
  | 'image'
  | 'video'
  | 'slides'
  | 'website'
  | 'code'
  | 'bug'
  | 'cloud'
  | 'content'
  | 'document'
  | 'interview'
  | 'learn'
  | 'teach'
  | 'anything';

export type Complexity = 'simple' | 'complex';
export type PromptShape = 'text' | 'visual';
export type RankingKey = 'writing' | 'coding' | 'reasoning' | 'image' | 'video';

export interface ChipDimension {
  key: string;
  label: string;
  options: string[];
  defaultValue: string;
}

export interface CategoryMeta {
  id: CategoryId;
  label: string;
  shape: PromptShape;
  rankingKey: RankingKey;
  defaultGoal: string;
  goals: string[];
  role: string;
  formatGuide: string;
  avoidRules: string;
  chipDimensions: ChipDimension[];
  keywords: string[];
}

export interface ChipValue {
  key: string;
  label: string;
  value: string;
  source: 'input' | 'memory' | 'default' | 'override';
  options: string[];
}

export interface MissingQuestion {
  id: string;
  prompt: string;
  options: string[];
}

export interface IntentBrief {
  categoryId: CategoryId;
  goal: string;
  complexity: Complexity;
  wordBudget: number;
  chips: ChipValue[];
  missingQuestion: MissingQuestion | null;
  confidence: number;
}

export interface ExpertTemplate {
  id: string;
  categoryId: CategoryId;
  goal: string;
  title: string;
  shape: PromptShape;
  role: string;
  skeleton: string;
  formatGuide: string;
  avoidRules: string;
  simpleWordBudget: number;
  complexWordBudget: number;
}

export interface UserMemory {
  id: string;
  userId: string;
  key: string;
  value: string;
  source: 'explicit' | 'learned';
  updatedAt: string;
}

export interface ToolOption {
  name: string;
  url: string;
  price: string;
}

export interface ToolRecommendation {
  rankingKey: RankingKey;
  pick: ToolOption;
  alternatives: ToolOption[];
  reason: string;
  personalized: boolean;
}

export interface TokenMetrics {
  cacheHit: boolean;
  intentModelTier: 'none' | 'small';
  promptModelTier: 'template' | 'small' | 'large';
  criticInvoked: boolean;
  wordCount: number;
  wordBudget: number;
  estimatedRetrySavingsPct: number;
}

export interface BuildPromptRequest {
  userId?: string;
  rawInput?: string;
  categoryHint?: CategoryId;
  goalHint?: string;
  chipOverrides?: Record<string, string>;
  clarificationAnswer?: string | null;
  skipClarification?: boolean;
  site?: string | null;
  mode?: 'builder' | 'fix';
  llmOverride?: Partial<LLMConfig>;
}

export interface BuildPromptResponse {
  ok: true;
  status: 'needs_clarification' | 'ready';
  historyId?: string;
  brief: IntentBrief;
  question?: MissingQuestion;
  prompt?: string;
  qualityBadge?: 'checked' | 'basic';
  recommendation?: ToolRecommendation;
  metrics?: TokenMetrics;
}

export type FeedbackOutcome =
  | 'generated'
  | 'inserted'
  | 'copied'
  | 'thumbs_up'
  | 'thumbs_down'
  | 'rewrite'
  | 'ai_opened';

export interface BehaviorEventInput {
  userId: string;
  historyId?: string;
  categoryId: CategoryId;
  goal: string;
  chips?: Record<string, string>;
  targetAi?: string;
  outcome: FeedbackOutcome;
}

export interface UsualShortcut {
  id: string;
  label: string;
  categoryId: CategoryId;
  goal: string;
  chips: Record<string, string>;
  uses: number;
}

export interface UserBehaviorProfile {
  userId: string;
  usualShortcuts: UsualShortcut[];
  preferredTools: Partial<Record<CategoryId, Record<string, number>>>;
  totalPrompts: number;
  positiveRate: number;
  updatedAt: string;
}

export interface HistoryRecord {
  id: string;
  userId: string;
  categoryId: CategoryId;
  goal: string;
  chips: Record<string, string>;
  promptText: string;
  wordCount: number;
  targetAi: string | null;
  outcome: FeedbackOutcome;
  createdAt: string;
}

export interface LLMConfig {
  provider: 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'lmstudio' | 'custom' | 'none';
  apiKey: string;
  smallModel: string;
  largeModel: string;
  localUrl: string;
  customUrl: string;
}
