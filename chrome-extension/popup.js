const DEFAULT_MODELS = {
  xkiro: 'gpt-4o-mini',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.0-flash',
  anthropic: 'claude-3-5-haiku-latest',
  ollama: 'llama3.2:3b',
  lmstudio: 'local-model',
  custom: 'gpt-4o-mini'
};

const DEFAULT_URLS = {
  ollama: 'http://localhost:11434',
  lmstudio: 'http://localhost:1234',
  xkiro: 'https://api.xkiro.com/v1/chat/completions'
};

const providerEl = document.getElementById('provider');
const apiKeyEl = document.getElementById('apiKey');
const apiKeyGroupEl = document.getElementById('apiKeyGroup');
const customUrlEl = document.getElementById('customUrl');
const customUrlGroupEl = document.getElementById('customUrlGroup');
const localUrlEl = document.getElementById('localUrl');
const localUrlGroupEl = document.getElementById('localUrlGroup');
const modelEl = document.getElementById('model');
const promptModeEl = document.getElementById('promptMode');
const debounceEl = document.getElementById('debounceMs');
const maxRecentEl = document.getElementById('maxRecentMessages');
const enabledEl = document.getElementById('enabled');
const saveBtn = document.getElementById('saveBtn');
const testBtn = document.getElementById('testBtn');
const clearCacheBtn = document.getElementById('clearCacheBtn');
const statusEl = document.getElementById('status');

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
}

function updateVisibility(provider) {
  const isLocal = provider === 'ollama' || provider === 'lmstudio';
  const isCustom = provider === 'xkiro' || provider === 'custom';
  apiKeyGroupEl.style.display = isLocal ? 'none' : 'block';
  localUrlGroupEl.style.display = isLocal ? 'block' : 'none';
  customUrlGroupEl.style.display = isCustom ? 'block' : 'none';
}

function readFormSettings() {
  return {
    provider: providerEl.value,
    apiKey: apiKeyEl.value.trim(),
    model: modelEl.value.trim() || DEFAULT_MODELS[providerEl.value],
    promptMode: promptModeEl.value || 'balanced',
    localUrl: localUrlEl.value.trim() || DEFAULT_URLS[providerEl.value] || 'http://localhost:11434',
    customUrl: customUrlEl.value.trim() || DEFAULT_URLS.xkiro,
    debounceMs: Math.max(300, Number(debounceEl.value) || 900),
    maxRecentMessages: Math.max(2, Number(maxRecentEl.value) || 8),
    enabled: enabledEl.checked
  };
}

function refreshCacheCount() {
  chrome.runtime.sendMessage({ type: 'GET_CACHE_STATS' }, (res) => {
    if (res?.ok) {
      clearCacheBtn.textContent = `Clear Cached Summaries (${res.count})`;
    }
  });
}

providerEl.addEventListener('change', () => {
  const p = providerEl.value;
  updateVisibility(p);
  modelEl.value = DEFAULT_MODELS[p] || '';
  if (p === 'ollama' || p === 'lmstudio') {
    localUrlEl.value = DEFAULT_URLS[p];
  } else if (p === 'xkiro') {
    customUrlEl.value = DEFAULT_URLS.xkiro;
  }
});

chrome.storage.sync.get(
  {
    provider: 'openai',
    apiKey: '',
    model: 'gpt-4o-mini',
    promptMode: 'balanced',
    localUrl: 'http://localhost:11434',
    customUrl: 'https://api.xkiro.com/v1/chat/completions',
    debounceMs: 900,
    maxRecentMessages: 8,
    enabled: true
  },
  (items) => {
    providerEl.value = items.provider;
    apiKeyEl.value = items.apiKey;
    modelEl.value = items.model;
    promptModeEl.value = items.promptMode;
    localUrlEl.value = items.localUrl;
    customUrlEl.value = items.customUrl;
    debounceEl.value = items.debounceMs;
    maxRecentEl.value = items.maxRecentMessages;
    enabledEl.checked = items.enabled;
    updateVisibility(items.provider);
    refreshCacheCount();
  }
);

saveBtn.addEventListener('click', () => {
  chrome.storage.sync.set(readFormSettings(), () => {
    setStatus('Settings saved!');
    setTimeout(() => setStatus(''), 2000);
  });
});

testBtn.addEventListener('click', () => {
  const settings = readFormSettings();
  setStatus('Testing connection...');
  chrome.runtime.sendMessage({ type: 'TEST_CONNECTION', settings }, (res) => {
    if (chrome.runtime.lastError) {
      setStatus(chrome.runtime.lastError.message, true);
      return;
    }
    if (res?.ok) {
      setStatus(`Connected! (${res.latencyMs}ms)`);
    } else {
      setStatus(res?.error || 'Connection failed.', true);
    }
  });
});

clearCacheBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' }, (res) => {
    if (res?.ok) {
      setStatus(`Cleared ${res.cleared} cached summary(s).`);
      refreshCacheCount();
      setTimeout(() => setStatus(''), 2000);
    }
  });
});
