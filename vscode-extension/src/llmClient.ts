import * as vscode from 'vscode';

export type Provider = 'xkiro' | 'openai' | 'gemini' | 'anthropic' | 'ollama' | 'lmstudio' | 'custom';
export type PromptMode = 'balanced' | 'coding' | 'concise' | 'detailed';

export interface PromptCraftConfig {
  provider: Provider;
  apiKey: string;
  customUrl: string;
  model: string;
  promptMode: PromptMode;
  localUrl: string;
  debounceMs: number;
}

export interface SessionTurn {
  draft: string;
  enhanced: string;
}

export const PROMPT_MODES: Record<PromptMode, { label: string; instruction: string }> = {
  balanced: {
    label: 'Balanced',
    instruction:
      'Rewrite the draft to be clearer, more specific, well-structured, and context-aware while preserving the user’s natural tone.'
  },
  coding: {
    label: 'Coding',
    instruction:
      'Optimize for software engineering: reference relevant file paths, symbols, types, edge cases, error handling, and verification tests.'
  },
  concise: {
    label: 'Concise',
    instruction:
      'Make the prompt crisp, direct, and compact—remove filler words while keeping every essential requirement from the context.'
  },
  detailed: {
    label: 'Detailed',
    instruction:
      'Expand the prompt into a thorough, structured specification with clear requirements, constraints, edge cases, and expected output format.'
  }
};

export function buildSystemPrompt(mode: PromptMode = 'balanced'): string {
  const spec = PROMPT_MODES[mode] || PROMPT_MODES.balanced;
  return `You are PromptCraft, an expert AI coding prompt engineer.
Given:
1. The user's IDE workspace context (project name, git branch/changes, active file, language, diagnostics, open tabs, selected/surrounding code).
2. Recent PromptCraft session history (if any).
3. The user's current draft prompt.

Goal (${spec.label} mode): ${spec.instruction}

Rules:
- Output ONLY the improved prompt text. Do NOT include explanations, thinking tags, or surrounding quotes.
- Preserve the user's intent.`;
}

const SUMMARY_SYSTEM_PROMPT = `Summarize the key coding goals, files, and decisions from these earlier prompt turns in 3-5 concise bullet points. Output ONLY the summary.`;

export function stripThinkingTags(text: string): string {
  if (!text) return '';
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function getConfig(): PromptCraftConfig {
  const cfg = vscode.workspace.getConfiguration('promptcraft');
  return {
    provider: cfg.get<Provider>('provider', 'openai'),
    apiKey: cfg.get<string>('apiKey', '').trim(),
    customUrl: cfg.get<string>('customUrl', 'https://api.xkiro.com/v1/chat/completions').trim(),
    model: cfg.get<string>('model', 'gpt-4o-mini').trim(),
    promptMode: cfg.get<PromptMode>('promptMode', 'balanced'),
    localUrl: cfg.get<string>('localUrl', 'http://localhost:11434').trim(),
    debounceMs: Math.max(300, cfg.get<number>('debounceMs', 900))
  };
}

export async function testConnection(cfg: PromptCraftConfig = getConfig()): Promise<{ latencyMs: number; reply: string }> {
  const start = Date.now();
  const reply = await callLLMWithConfig(cfg, 'Reply with ONLY the word "OK".', 'Connection check.');
  return { latencyMs: Date.now() - start, reply: reply || 'OK' };
}

export async function summarizeSessionTurns(
  turns: SessionTurn[],
  cfg: PromptCraftConfig = getConfig(),
  signal?: AbortSignal
): Promise<string> {
  if (turns.length === 0) return '';
  const text = turns
    .slice(-16)
    .map((t, i) => `[Turn ${i + 1}] Draft: ${t.draft}\nEnhanced: ${t.enhanced}`)
    .join('\n\n');
  return callLLMWithConfig(cfg, SUMMARY_SYSTEM_PROMPT, text, signal);
}

export async function enhancePrompt(
  draft: string,
  contextSummary: string,
  sessionContext = '',
  cfg: PromptCraftConfig = getConfig(),
  signal?: AbortSignal,
  modeOverride?: PromptMode
): Promise<string> {
  const parts = [`IDE Context:\n${contextSummary}`];
  if (sessionContext.trim()) {
    parts.push(`Session History:\n${sessionContext.trim()}`);
  }
  parts.push(`User's Draft Prompt:\n${draft}`);

  const mode = modeOverride || cfg.promptMode || 'balanced';
  return callLLMWithConfig(cfg, buildSystemPrompt(mode), parts.join('\n\n'), signal);
}

export async function callLLMWithConfig(
  cfg: PromptCraftConfig,
  systemPrompt: string,
  userMessage: string,
  signal?: AbortSignal
): Promise<string> {
  const needsKey = ['xkiro', 'openai', 'gemini', 'anthropic'].includes(cfg.provider);
  if (needsKey && !cfg.apiKey) {
    throw new Error(`Please set "promptcraft.apiKey" in VS Code Settings for ${cfg.provider.toUpperCase()}.`);
  }

  switch (cfg.provider) {
    case 'openai':
      return callOpenAICompatible(
        'https://api.openai.com/v1/chat/completions',
        cfg.apiKey,
        cfg.model || 'gpt-4o-mini',
        systemPrompt,
        userMessage,
        signal
      );
    case 'xkiro': {
      const base = (cfg.customUrl || 'https://api.xkiro.com').replace(/\/+$/, '');
      const endpoint = base.endsWith('/chat/completions') ? base : `${base}/v1/chat/completions`;
      return callOpenAICompatible(endpoint, cfg.apiKey, cfg.model || 'gpt-4o-mini', systemPrompt, userMessage, signal);
    }
    case 'custom': {
      if (!cfg.customUrl) throw new Error('Please set "promptcraft.customUrl" in VS Code Settings.');
      return callOpenAICompatible(cfg.customUrl, cfg.apiKey, cfg.model || 'gpt-4o-mini', systemPrompt, userMessage, signal);
    }
    case 'gemini':
      return callGemini(cfg, systemPrompt, userMessage, signal);
    case 'anthropic':
      return callAnthropic(cfg, systemPrompt, userMessage, signal);
    case 'ollama':
      return callOllama(cfg, systemPrompt, userMessage, signal);
    case 'lmstudio': {
      const base = (cfg.localUrl || 'http://localhost:1234').replace(/\/+$/, '');
      return callOpenAICompatible(`${base}/v1/chat/completions`, '', cfg.model || 'local-model', systemPrompt, userMessage, signal);
    }
    default:
      throw new Error(`Unsupported provider: ${cfg.provider}`);
  }
}

async function callOpenAICompatible(
  endpoint: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userMessage: string,
  signal?: AbortSignal
): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage }
      ],
      temperature: 0.4,
      max_tokens: 650
    })
  });
  if (!res.ok) throw new Error(`API error (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return stripThinkingTags(data.choices?.[0]?.message?.content || '');
}

async function callGemini(cfg: PromptCraftConfig, systemPrompt: string, userMessage: string, signal?: AbortSignal): Promise<string> {
  const model = cfg.model || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userMessage }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 650 }
    })
  });
  if (!res.ok) throw new Error(`Gemini error (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return stripThinkingTags(data.candidates?.[0]?.content?.parts?.[0]?.text || '');
}

async function callAnthropic(cfg: PromptCraftConfig, systemPrompt: string, userMessage: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': '2023-06-01'
    },
    signal,
    body: JSON.stringify({
      model: cfg.model || 'claude-3-5-haiku-latest',
      max_tokens: 650,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }]
    })
  });
  if (!res.ok) throw new Error(`Anthropic error (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { content?: Array<{ text?: string }> };
  return stripThinkingTags(data.content?.[0]?.text || '');
}

async function callOllama(cfg: PromptCraftConfig, systemPrompt: string, userMessage: string, signal?: AbortSignal): Promise<string> {
  const baseUrl = (cfg.localUrl || 'http://localhost:11434').replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: cfg.model || 'llama3.2:3b',
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage }
      ],
      options: { temperature: 0.4 }
    })
  });
  if (!res.ok) throw new Error(`Ollama error (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { message?: { content?: string } };
  return stripThinkingTags(data.message?.content || '');
}
