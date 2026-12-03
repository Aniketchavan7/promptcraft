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
const debounceEl = document.getElementById('debounceMs');
const maxRecentEl = document.getElementById('maxRecentMessages');
const enabledEl = document.getElementById('enabled');
const saveBtn = document.getElementById('saveBtn');
const statusEl = document.getElementById('status');

function updateVisibility(provider) {
  const isLocal = provider === 'ollama' || provider === 'lmstudio';
  const isCustom = provider === 'xkiro' || provider === 'custom';
  apiKeyGroupEl.style.display = isLocal ? 'none' : 'block';
  localUrlGroupEl.style.display = isLocal ? 'block' : 'none';
  customUrlGroupEl.style.display = isCustom ? 'block' : 'none';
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
    localUrlEl.value = items.localUrl;
    customUrlEl.value = items.customUrl;
    debounceEl.value = items.debounceMs;
    maxRecentEl.value = items.maxRecentMessages;
    enabledEl.checked = items.enabled;
    updateVisibility(items.provider);
  }
);

saveBtn.addEventListener('click', () => {
  chrome.storage.sync.set(
    {
      provider: providerEl.value,
      apiKey: apiKeyEl.value.trim(),
      model: modelEl.value.trim() || DEFAULT_MODELS[providerEl.value],
      localUrl: localUrlEl.value.trim() || DEFAULT_URLS[providerEl.value] || 'http://localhost:11434',
      customUrl: customUrlEl.value.trim() || DEFAULT_URLS.xkiro,
      debounceMs: Math.max(300, Number(debounceEl.value) || 900),
      maxRecentMessages: Math.max(2, Number(maxRecentEl.value) || 8),
      enabled: enabledEl.checked
    },
    () => {
      statusEl.textContent = 'Settings saved!';
      setTimeout(() => {
        statusEl.textContent = '';
      }, 2000);
    }
  );
});
