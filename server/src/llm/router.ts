import type { LLMConfig } from '../types.js';

export type ModelTier = 'small' | 'large';

export interface LLMClient {
  isAvailable(cfg: LLMConfig): boolean;
  complete(params: {
    cfg: LLMConfig;
    tier: ModelTier;
    system: string;
    user: string;
    maxTokens?: number;
  }): Promise<string>;
}

export function defaultLLMConfigFromEnv(): LLMConfig {
  const provider = (process.env.MR_PROMPT_PROVIDER || 'none') as LLMConfig['provider'];
  return {
    provider,
    apiKey: process.env.MR_PROMPT_API_KEY || process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY || '',
    smallModel: process.env.MR_PROMPT_SMALL_MODEL || defaultSmallModel(provider),
    largeModel: process.env.MR_PROMPT_LARGE_MODEL || defaultLargeModel(provider),
    localUrl: process.env.MR_PROMPT_LOCAL_URL || 'http://localhost:11434',
    customUrl: process.env.MR_PROMPT_CUSTOM_URL || 'https://api.xkiro.com/v1/chat/completions'
  };
}

export function defaultSmallModel(provider: LLMConfig['provider']): string {
  switch (provider) {
    case 'anthropic':
      return 'claude-3-5-haiku-latest';
    case 'gemini':
      return 'gemini-2.0-flash';
    case 'ollama':
      return 'llama3.2:3b';
    case 'lmstudio':
      return 'local-model';
    default:
      return 'gpt-4o-mini';
  }
}

export function defaultLargeModel(provider: LLMConfig['provider']): string {
  switch (provider) {
    case 'anthropic':
      return 'claude-3-7-sonnet-latest';
    case 'gemini':
      return 'gemini-2.5-pro';
    case 'ollama':
      return 'llama3.2:3b';
    case 'lmstudio':
      return 'local-model';
    default:
      return 'gpt-4o';
  }
}

function stripThinking(text: string): string {
  return (text ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^\s*```[a-zA-Z]*\s*\n?/, '')
    .replace(/\n?```\s*$/, '')
    .trim();
}

export class HttpLLMClient implements LLMClient {
  isAvailable(cfg: LLMConfig): boolean {
    if (cfg.provider === 'none') return false;
    if (cfg.provider === 'ollama' || cfg.provider === 'lmstudio') return true;
    return Boolean(cfg.apiKey);
  }

  async complete({
    cfg,
    tier,
    system,
    user,
    maxTokens = 400
  }: {
    cfg: LLMConfig;
    tier: ModelTier;
    system: string;
    user: string;
    maxTokens?: number;
  }): Promise<string> {
    const model = tier === 'large' ? cfg.largeModel || cfg.smallModel : cfg.smallModel;

    if (cfg.provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system,
          messages: [{ role: 'user', content: user }]
        })
      });
      if (!res.ok) throw new Error(`Anthropic (${res.status}): ${(await res.text()).slice(0, 200)}`);
      const data = (await res.json()) as { content?: Array<{ text?: string }> };
      return stripThinking(data.content?.[0]?.text ?? '');
    }

    if (cfg.provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: maxTokens }
        })
      });
      if (!res.ok) throw new Error(`Gemini (${res.status}): ${(await res.text()).slice(0, 200)}`);
      const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      return stripThinking(data.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
    }

    if (cfg.provider === 'ollama') {
      const base = (cfg.localUrl || 'http://localhost:11434').replace(/\/+$/, '');
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user }
          ],
          options: { temperature: 0.3 }
        })
      });
      if (!res.ok) throw new Error(`Ollama (${res.status}): ${(await res.text()).slice(0, 200)}`);
      const data = (await res.json()) as { message?: { content?: string } };
      return stripThinking(data.message?.content ?? '');
    }

    const endpoint =
      cfg.provider === 'lmstudio'
        ? `${(cfg.localUrl || 'http://localhost:1234').replace(/\/+$/, '')}/v1/chat/completions`
        : cfg.provider === 'custom'
          ? cfg.customUrl
          : 'https://api.openai.com/v1/chat/completions';

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.3,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      })
    });
    if (!res.ok) throw new Error(`API (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return stripThinking(data.choices?.[0]?.message?.content ?? '');
  }
}
