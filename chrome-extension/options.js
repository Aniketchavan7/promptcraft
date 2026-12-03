// Mr Prompt settings page: AI connection, checks, on-device memory, and shortcut help.

import { CATEGORIES } from './data.js';
import { loadSettings, saveSettings } from './lib/store.js';
import { PROVIDER_MODELS } from './lib/llm.js';

const $ = (id) => document.getElementById(id);
const TEXT_FIELDS = ['apiKey', 'model', 'fastModel', 'localUrl', 'customUrl'];

function setStatus(text, kind = '') {
  const node = $('status');
  node.textContent = text;
  node.className = kind ? `hint ${kind}` : 'hint';
}

function showRelevantAddress(provider) {
  $('local-row').hidden = !['ollama', 'lmstudio'].includes(provider);
  $('custom-row').hidden = !['custom', 'xkiro'].includes(provider);
}

// A model left over from the previous provider (or none) becomes the new provider's default.
// A model the user typed themselves is kept.
function switchProvider(provider) {
  showRelevantAddress(provider);
  const model = $('model').value.trim();
  const isDefault = !model || Object.values(PROVIDER_MODELS).includes(model);
  if (isDefault) $('model').value = PROVIDER_MODELS[provider] ?? '';
  $('model').placeholder = PROVIDER_MODELS[provider] ?? '';
}

function readForm(base) {
  const settings = {
    ...base,
    provider: $('provider').value,
    checkEnabled: $('checkEnabled').checked,
    memoryEnabled: $('memoryEnabled').checked
  };
  for (const field of TEXT_FIELDS) {
    settings[field] = $(field).value.trim();
  }
  return settings;
}

async function save() {
  const settings = readForm(await loadSettings());
  await saveSettings(settings);
  setStatus('Saved.', 'ok');
}

async function test() {
  setStatus('Testing…');
  const settings = readForm(await loadSettings());
  const response = await chrome.runtime.sendMessage({ type: 'TEST_CONNECTION', settings });
  if (response?.ok) {
    setStatus(`Connection works (${response.latencyMs} ms).`, 'ok');
  } else {
    setStatus(`Connection failed: ${response?.error ?? 'no response'}`, 'error');
  }
}

async function renderMemory() {
  const response = await chrome.runtime.sendMessage({ type: 'MEMORY_LIST' });
  if (!response?.ok) {
    $('memory-summary').textContent = 'Could not read memory.';
    return;
  }
  const { prompts, cacheCount, eventCount } = response;
  $('memory-summary').textContent =
    `${prompts.length} remembered prompts · ${cacheCount} cached answers · ${eventCount} activity records.`;
  $('memory-list').replaceChildren(
    ...prompts.map((item) => {
      const li = document.createElement('li');
      const text = document.createElement('span');
      const label = CATEGORIES.find((c) => c.id === item.categoryId)?.label ?? item.categoryId;
      text.textContent = `${label}${item.good ? ' ✓' : ''} · ${item.line}`;
      text.title = item.text;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ghost';
      remove.textContent = 'Delete';
      remove.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'MEMORY_DELETE', id: item.id });
        await renderMemory();
      });
      li.append(text, remove);
      return li;
    })
  );
}

async function clearMemory() {
  if (!confirm('Delete all remembered prompts, habits and cached answers? This cannot be undone.')) return;
  await chrome.runtime.sendMessage({ type: 'MEMORY_CLEAR' });
  await renderMemory();
  setStatus('Memory cleared.', 'ok');
}

async function showShortcuts() {
  const commands = await chrome.commands.getAll();
  const labels = commands
    .filter((command) => command.shortcut)
    .map((command) => `${command.description}: ${command.shortcut}`);
  $('shortcuts').textContent = labels.length ? labels.join(' · ') : 'No shortcut is set yet.';
}

async function init() {
  const settings = await loadSettings();
  $('provider').value = settings.provider;
  $('apiKey').value = settings.apiKey;
  $('model').value = settings.model;
  $('localUrl').value = settings.localUrl;
  $('customUrl').value = settings.customUrl;
  $('fastModel').value = settings.fastModel;
  $('checkEnabled').checked = settings.checkEnabled;
  $('memoryEnabled').checked = settings.memoryEnabled;
  showRelevantAddress(settings.provider);
  $('model').placeholder = PROVIDER_MODELS[settings.provider] ?? '';

  $('provider').addEventListener('change', (event) => switchProvider(event.target.value));
  $('save').addEventListener('click', save);
  $('test').addEventListener('click', test);
  $('memoryEnabled').addEventListener('change', save);
  $('memory-clear').addEventListener('click', clearMemory);

  await showShortcuts();
  await renderMemory();
}

init();
