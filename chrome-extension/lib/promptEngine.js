// Shared prompt engineering, rolling summary, and multi-provider LLM client
// Usable in both Chrome Extension (background.js) and Node.js test runner.

export const PROMPT_MODES = {
  balanced: {
    label: 'Balanced',
    instruction:
      'Rewrite the draft to be clearer, more specific, well-structured, and context-aware while preserving the user’s natural tone.'
  },
  coding: {
    label: 'Coding',
    instruction:
      'Optimize for software engineering: reference relevant files, APIs, types, edge cases, error handling, and expected tests or constraints.'
  },
  concise: {
    label: 'Concise',
    instruction:
      'Make the prompt crisp, direct, and compact—remove filler words while keeping every essential requirement from the context.'
  },
  detailed: {
    label: 'Detailed',
    instruction:
      'Expand the prompt into a thorough, structured specification with clear requirements, constraints, edge cases, and desired output format.'
  }
};

export function buildSystemPrompt(mode = 'balanced') {
  const modeSpec = PROMPT_MODES[mode] || PROMPT_MODES.balanced;
  return `You are PromptCraft, an expert prompt engineer.
Given:
1. The conversation context (a summary of earlier turns if any, plus recent messages) from the user's AI chat.
2. The user's current draft prompt.

Goal (${modeSpec.label} mode): ${modeSpec.instruction}

Rules:
- Output ONLY the improved prompt text. Do NOT include explanations, quotes, preamble, or markdown wrappers unless they belong inside the prompt itself.
- Keep the user's original intent.
- Do not include thinking tags.`;
}

export const SYSTEM_PROMPT = buildSystemPrompt('balanced');

export const SUMMARY_SYSTEM_PROMPT = `You are a concise conversation summarizer.
Summarize the key goals, decisions, constraints, and technical details from these earlier chat messages in 4-6 bullet points.
Output ONLY the concise summary.`;

export const DEFAULT_SETTINGS = {
  provider: 'openai', // 'openai' | 'xkiro' | 'gemini' | 'anthropic' | 'ollama' | 'lmstudio' | 'custom'
  apiKey: '',
  model: 'gpt-4o-mini',
  localUrl: 'http://localhost:11434',
  customUrl: 'https://api.xkiro.com/v1/chat/completions',
  promptMode: 'balanced',
  debounceMs: 900,
  maxRecentMessages: 8,
  maxCharsPerMessage: 800,
  enabled: true
};

export function stripThinkingTags(text) {
  if (!text) return '';
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function sanitizeMessages(messages, maxCharsPerMessage = 800) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
    .map((m) => ({
      role: m.role || 'user',
      text: m.text.trim().slice(0, maxCharsPerMessage)
    }));
}

export function splitContextWindow(messages, maxRecentMessages = 8) {
  if (messages.length <= maxRecentMessages) {
    return { older: [], recent: messages };
  }
  const splitIdx = messages.length - maxRecentMessages;
  return {
    older: messages.slice(0, splitIdx),
    recent: messages.slice(splitIdx)
  };
}

export function formatMessages(messages) {
  return messages
    .map((m, i) => `[${m.role} #${i + 1}]: ${m.text}`)
    .join('\n');
}

export function buildUserMessage({ draft, summary, recentMessages }) {
  const sections = [];
  if (summary && summary.trim()) {
    sections.push(`Earlier Conversation Summary:\n${summary.trim()}`);
  }
  if (recentMessages && recentMessages.length > 0) {
    sections.push(`Recent Messages:\n${formatMessages(recentMessages)}`);
  } else {
    sections.push('Recent Messages:\n(No prior conversation context)');
  }
  sections.push(`User's Draft Prompt:\n${draft}`);
  return sections.join('\n\n');
}

async function callOpenAICompatible({ endpoint, apiKey, model, systemPrompt, userMessage, signal }) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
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
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`API error (${res.status}): ${err}`);
  }
  const data = await res.json();
  return stripThinkingTags(data.choices?.[0]?.message?.content || '');
}

async function callGemini({ apiKey, model, systemPrompt, userMessage, signal }) {
  const m = model || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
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
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Gemini error (${res.status}): ${err}`);
  }
  const data = await res.json();
  return stripThinkingTags(data.candidates?.[0]?.content?.parts?.[0]?.text || '');
}

async function callAnthropic({ apiKey, model, systemPrompt, userMessage, signal }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    signal,
    body: JSON.stringify({
      model: model || 'claude-3-5-haiku-latest',
      max_tokens: 650,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }]
    })
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Anthropic error (${res.status}): ${err}`);
  }
  const data = await res.json();
  return stripThinkingTags(data.content?.[0]?.text || '');
}

async function callOllama({ localUrl, model, systemPrompt, userMessage, signal }) {
  const baseUrl = (localUrl || 'http://localhost:11434').replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: model || 'llama3.2:3b',
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage }
      ],
      options: { temperature: 0.4 }
    })
  });
  if (!res.ok) {
    const err = await res.text();
    if (res.status === 403) {
      throw new Error('Ollama CORS blocked (403). Run `setx OLLAMA_ORIGINS "*"` and restart Ollama.');
    }
    throw new Error(`Ollama error (${res.status}): ${err}`);
  }
  const data = await res.json();
  return stripThinkingTags(data.message?.content || '');
}

export async function callLLM(settings, systemPrompt, userMessage, signal) {
  const needsKey = ['openai', 'xkiro', 'gemini', 'anthropic'].includes(settings.provider);
  if (needsKey && !settings.apiKey) {
    throw new Error(`Please set your ${settings.provider.toUpperCase()} API key in PromptCraft settings.`);
  }

  switch (settings.provider) {
    case 'openai':
      return callOpenAICompatible({
        endpoint: 'https://api.openai.com/v1/chat/completions',
        apiKey: settings.apiKey,
        model: settings.model || 'gpt-4o-mini',
        systemPrompt,
        userMessage,
        signal
      });
    case 'xkiro': {
      const base = (settings.customUrl || 'https://api.xkiro.com').replace(/\/+$/, '');
      const endpoint = base.endsWith('/chat/completions') ? base : `${base}/v1/chat/completions`;
      return callOpenAICompatible({
        endpoint,
        apiKey: settings.apiKey,
        model: settings.model || 'gpt-4o-mini',
        systemPrompt,
        userMessage,
        signal
      });
    }
    case 'custom': {
      if (!settings.customUrl) throw new Error('Please set a Custom OpenAI-compatible URL.');
      return callOpenAICompatible({
        endpoint: settings.customUrl,
        apiKey: settings.apiKey,
        model: settings.model || 'gpt-4o-mini',
        systemPrompt,
        userMessage,
        signal
      });
    }
    case 'gemini':
      return callGemini({
        apiKey: settings.apiKey,
        model: settings.model || 'gemini-2.0-flash',
        systemPrompt,
        userMessage,
        signal
      });
    case 'anthropic':
      return callAnthropic({
        apiKey: settings.apiKey,
        model: settings.model || 'claude-3-5-haiku-latest',
        systemPrompt,
        userMessage,
        signal
      });
    case 'ollama':
      return callOllama({
        localUrl: settings.localUrl,
        model: settings.model || 'llama3.2:3b',
        systemPrompt,
        userMessage,
        signal
      });
    case 'lmstudio': {
      const base = (settings.localUrl || 'http://localhost:1234').replace(/\/+$/, '');
      return callOpenAICompatible({
        endpoint: `${base}/v1/chat/completions`,
        apiKey: '',
        model: settings.model || 'local-model',
        systemPrompt,
        userMessage,
        signal
      });
    }
    default:
      throw new Error(`Unsupported provider: ${settings.provider}`);
  }
}

export async function testConnection(settings) {
  const start = Date.now();
  const reply = await callLLM(
    settings,
    'Reply with ONLY the word "OK".',
    'Connection check.'
  );
  return { ok: true, latencyMs: Date.now() - start, reply: reply || 'OK' };
}

export async function enhanceWithRollingSummary({
  draft,
  messages,
  chatKey,
  settings,
  getCache,
  setCache,
  signal
}) {
  const maxRecent = Math.max(2, Number(settings.maxRecentMessages) || 8);
  const maxChars = Math.max(200, Number(settings.maxCharsPerMessage) || 800);
  const clean = sanitizeMessages(messages, maxChars);
  const { older, recent } = splitContextWindow(clean, maxRecent);

  let summary = '';
  if (older.length > 0) {
    const cached = getCache ? await getCache(chatKey) : null;
    if (cached && cached.olderCount === older.length && cached.summary) {
      summary = cached.summary;
    } else {
      // Incremental delta if chat grew since last cached summary
      const deltaMessages =
        cached && cached.olderCount > 0 && cached.olderCount < older.length
          ? older.slice(cached.olderCount)
          : older.slice(-24);

      const formattedDelta = deltaMessages
        .map((m, i) => `[${m.role} #${i + 1}]: ${m.text}`)
        .join('\n');
      const prevNote =
        cached?.summary && cached.olderCount < older.length
          ? `Previous Summary:\n${cached.summary}\n\nAdditional Messages:\n`
          : '';

      summary = await callLLM(settings, SUMMARY_SYSTEM_PROMPT, `${prevNote}${formattedDelta}`, signal);
      if (setCache && chatKey && summary) {
        await setCache(chatKey, { olderCount: older.length, summary, updatedAt: Date.now() });
      }
    }
  }

  const systemPrompt = buildSystemPrompt(settings.promptMode || 'balanced');
  const userMessage = buildUserMessage({ draft, summary, recentMessages: recent });
  const suggestion = await callLLM(settings, systemPrompt, userMessage, signal);
  return {
    suggestion,
    summaryUsed: Boolean(summary),
    olderCount: older.length,
    recentCount: recent.length,
    mode: settings.promptMode || 'balanced'
  };
}
