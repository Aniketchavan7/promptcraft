// Multi-provider LLM client for Mr Prompt. Used by the service worker and the Node tests.

export const DEFAULT_SETTINGS = {
  provider: 'openai', // openai | anthropic | gemini | xkiro | custom | ollama | lmstudio
  apiKey: '',
  model: 'gpt-4o-mini',
  localUrl: 'http://localhost:11434',
  customUrl: 'https://api.xkiro.com/v1/chat/completions',
  checkEnabled: true,
  memoryEnabled: false, // Opt-in: remember prompts and habits on this device.
  fastModel: '' // Optional small model for the Intent agent. Empty means use `model`.
};

// Default model per provider. The settings page switches to these when the provider changes,
// so an OpenAI model name is never sent to Anthropic or Gemini.
export const PROVIDER_MODELS = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest',
  gemini: 'gemini-2.0-flash',
  xkiro: 'gpt-4o-mini',
  custom: 'gpt-4o-mini',
  ollama: 'llama3.2:3b',
  lmstudio: 'local-model'
};

// The model to send: the user's choice, unless it is another provider's default (a name left
// over from switching provider), which that provider would reject as "model not found".
export function modelFor(provider, model) {
  const own = PROVIDER_MODELS[provider];
  if (!model) return own;
  const leftover = Object.entries(PROVIDER_MODELS).some(
    ([other, name]) => name === model && name !== own && other !== provider
  );
  return leftover ? own : model;
}

// Below Chrome's 30-second limit on a pending fetch in an MV3 service worker.
export const TIMEOUT_MS = 25000;

const MAX_TOKENS = 900; // Default output cap. Callers pass a smaller maxTokens to save tokens.
const KEY_PROVIDERS = ['openai', 'xkiro', 'gemini', 'anthropic'];

export function needsApiKey(provider) {
  return KEY_PROVIDERS.includes(provider);
}

// True when a request can be sent. Local providers have no key; they fail later if not running.
export function isAiReady(settings) {
  return !needsApiKey(settings.provider) || Boolean(settings.apiKey);
}

export function stripThinkingTags(text) {
  return (text ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

// fetch with a deadline. A slow or stuck AI becomes a clear error instead of a spinner forever.
export async function fetchWithTimeout(url, init = {}, timeoutMs = TIMEOUT_MS) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new Error(`The AI did not answer within ${Math.round(timeoutMs / 1000)} seconds. Try again, or pick a faster model.`);
    }
    throw err;
  }
}

async function httpError(res, label) {
  const body = await res.text();
  return new Error(`${label} error (${res.status}): ${body.slice(0, 300)}`);
}

async function callOpenAICompatible({ endpoint, apiKey, model, system, user, maxTokens = MAX_TOKENS }) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      temperature: 0.4,
      max_tokens: maxTokens
    })
  });
  if (!res.ok) throw await httpError(res, 'API');

  const data = await res.json();
  return stripThinkingTags(data.choices?.[0]?.message?.content ?? '');
}

async function callGemini({ apiKey, model, system, user, maxTokens = MAX_TOKENS }) {
  const name = model || PROVIDER_MODELS.gemini;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`;

  // The key goes in a header, not the URL, so it stays out of logs and history.
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: maxTokens }
    })
  });
  if (!res.ok) throw await httpError(res, 'Gemini');

  const data = await res.json();
  return stripThinkingTags(data.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
}

async function callAnthropic({ apiKey, model, system, user, maxTokens = MAX_TOKENS }) {
  const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      // Required for calls from a browser or extension origin; the key belongs to the user.
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: model || PROVIDER_MODELS.anthropic,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }]
    })
  });
  if (!res.ok) throw await httpError(res, 'Anthropic');

  const data = await res.json();
  return stripThinkingTags(data.content?.[0]?.text ?? '');
}

async function callOllama({ localUrl, model, system, user, maxTokens = MAX_TOKENS }) {
  const baseUrl = (localUrl || 'http://localhost:11434').replace(/\/+$/, '');
  const res = await fetchWithTimeout(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || PROVIDER_MODELS.ollama,
      stream: false,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      options: { temperature: 0.4, num_predict: maxTokens }
    })
  });
  if (res.status === 403) {
    throw new Error('Ollama blocked this extension (403). Set OLLAMA_ORIGINS to your extension ID and restart Ollama.');
  }
  if (!res.ok) throw await httpError(res, 'Ollama');

  const data = await res.json();
  return stripThinkingTags(data.message?.content ?? '');
}

// options: { model?, maxTokens? } override the settings for one call (e.g. the Intent agent's small model).
export async function callLLM(settings, system, user, options = {}) {
  if (needsApiKey(settings.provider) && !settings.apiKey) {
    throw new Error('Add your API key in Mr Prompt settings.');
  }
  const model = modelFor(settings.provider, options.model || settings.model);
  const common = { system, user, maxTokens: options.maxTokens ?? MAX_TOKENS };

  switch (settings.provider) {
    case 'openai':
      return callOpenAICompatible({
        endpoint: 'https://api.openai.com/v1/chat/completions',
        apiKey: settings.apiKey,
        model: model || PROVIDER_MODELS.openai,
        ...common
      });
    case 'xkiro': {
      const base = (settings.customUrl || 'https://api.xkiro.com').replace(/\/+$/, '');
      const endpoint = base.endsWith('/chat/completions') ? base : `${base}/v1/chat/completions`;
      return callOpenAICompatible({ endpoint, apiKey: settings.apiKey, model: model || PROVIDER_MODELS.openai, ...common });
    }
    case 'custom':
      if (!settings.customUrl) throw new Error('Set a custom AI address in Mr Prompt settings.');
      return callOpenAICompatible({ endpoint: settings.customUrl, apiKey: settings.apiKey, model: model || PROVIDER_MODELS.openai, ...common });
    case 'gemini':
      return callGemini({ apiKey: settings.apiKey, model, ...common });
    case 'anthropic':
      return callAnthropic({ apiKey: settings.apiKey, model, ...common });
    case 'ollama':
      return callOllama({ localUrl: settings.localUrl, model, ...common });
    case 'lmstudio': {
      const base = (settings.localUrl || 'http://localhost:1234').replace(/\/+$/, '');
      return callOpenAICompatible({ endpoint: `${base}/v1/chat/completions`, apiKey: '', model: model || PROVIDER_MODELS.lmstudio, ...common });
    }
    default:
      throw new Error(`Unsupported AI provider: ${settings.provider}`);
  }
}

// Embeddings for meaning-based memory search. Returns { space, vec }, or null when the provider
// has no embedding endpoint here; memory.js then uses its hash vectors.
export async function embed(settings, text) {
  if (!text?.trim() || (needsApiKey(settings.provider) && !settings.apiKey)) return null;

  if (settings.provider === 'openai') {
    const model = 'text-embedding-3-small';
    const res = await fetchWithTimeout('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey}` },
      body: JSON.stringify({ model, input: text })
    });
    if (!res.ok) throw await httpError(res, 'Embeddings');
    const data = await res.json();
    const vec = data.data?.[0]?.embedding;
    return Array.isArray(vec) ? { space: `openai:${model}`, vec } : null;
  }

  if (settings.provider === 'gemini') {
    const model = 'text-embedding-004';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.apiKey },
      body: JSON.stringify({ content: { parts: [{ text }] } })
    });
    if (!res.ok) throw await httpError(res, 'Embeddings');
    const data = await res.json();
    const vec = data.embedding?.values;
    return Array.isArray(vec) ? { space: `gemini:${model}`, vec } : null;
  }

  return null;
}

export async function testConnection(settings) {
  const start = Date.now();
  const reply = await callLLM(settings, 'Reply with ONLY the word "OK".', 'Connection check.');
  return { latencyMs: Date.now() - start, reply: reply || 'OK' };
}
