// Mr Prompt service worker: handles Alt+P, runs the agent pipeline (lib/pipeline.js) on the
// device, and manages opt-in vector memory and behaviour events. The only place that calls the AI.

import { callLLM, embed, testConnection } from './lib/llm.js';
import { siteName } from './lib/promptBuilder.js';
import { createIdbAdapter } from './lib/idbStore.js';
import { createMemory } from './lib/memory.js';
import { EVENT_TYPES, emptyProfile, profile } from './lib/behaviour.js';
import { categoryById } from './lib/intent.js';
import { improvePrompt, makePrompt, ownSlots } from './lib/pipeline.js';
import { addSaved, loadSettings } from './lib/store.js';

const FIX_LABEL = 'Fix';
const idbAdapter = createIdbAdapter();

function friendlyError(err) {
  const message = err?.message || String(err);
  if (/Failed to fetch|NetworkError/i.test(message)) {
    return 'Could not reach the AI. Check your connection and settings.';
  }
  return message.slice(0, 240);
}

function getMemory(settings) {
  return createMemory({
    adapter: idbAdapter,
    embedder: (text) => embed(settings, text)
  });
}

async function loadDeps() {
  const settings = await loadSettings();
  const memory = getMemory(settings);
  const prof = settings.memoryEnabled ? profile(await memory.events()) : emptyProfile();
  return { settings, llm: callLLM, memory, prof };
}

async function runMakePrompt(input) {
  return makePrompt(input, await loadDeps());
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab ?? null;
}

async function ensureContent(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
}

function sendToTab(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message);
}

function showCard(tabId, card) {
  return sendToTab(tabId, { type: 'MP_CARD', ...card }).catch(() => {});
}

// Alt+P: 1-key upgrade in place using the same fast agent + cache pipeline.
async function fixActiveTextBox() {
  const tab = await activeTab();
  if (!tab?.id) return;

  try {
    await ensureContent(tab.id);
  } catch {
    return;
  }

  const read = await sendToTab(tab.id, { type: 'MP_READ' });
  if (!read?.found) {
    return showCard(tab.id, {
      state: 'info',
      title: 'No text box found',
      detail: 'Click in a text box, type a rough line, then press Alt+P.'
    });
  }
  if (!read.text.trim()) {
    return showCard(tab.id, { state: 'info', title: 'Type a rough line first', detail: 'Then press Alt+P again.' });
  }

  await showCard(tab.id, { state: 'working', title: 'Upgrading your prompt', detail: 'This takes a few seconds.' });

  try {
    const site = siteName(tab.url) ?? read.host;
    const result = await runMakePrompt({ line: read.text, site });

    await addSaved({
      id: crypto.randomUUID(),
      text: result.text,
      categoryLabel: categoryById(result.brief?.categoryId)?.label ?? FIX_LABEL,
      mode: result.mode,
      createdAt: Date.now()
    });

    const title = result.cached ? 'Prompt upgraded (from memory)' : 'Prompt upgraded';
    const written = await sendToTab(tab.id, { type: 'MP_WRITE', text: result.text, title });
    if (!written?.ok) {
      await showCard(tab.id, {
        state: 'error',
        title: 'Could not place it here',
        detail: 'It is saved. Open Mr Prompt and press Copy.'
      });
    }
  } catch (err) {
    await showCard(tab.id, { state: 'error', title: 'Prompt not changed', detail: friendlyError(err) });
  }
}

const handlers = new Map([
  [
    'MAKE_PROMPT',
    async (message) => {
      const result = await runMakePrompt(message);
      return { ok: true, ...result };
    }
  ],
  [
    'IMPROVE_PROMPT',
    async (message) => {
      const deps = await loadDeps();
      if (message.didntWork && deps.settings.memoryEnabled && message.brief?.categoryId) {
        await deps.memory.recordEvent({ type: 'didnt-work', categoryId: message.brief.categoryId });
      }
      const result = await improvePrompt(message, deps);
      return { ok: true, ...result };
    }
  ],
  [
    'GET_PROFILE',
    async () => {
      const { settings, prof } = await loadDeps();
      const usual = (prof.usual ?? [])
        .map((item) => {
          const cat = categoryById(item.categoryId);
          return cat ? { categoryId: cat.id, label: cat.label, icon: cat.icon, count: item.count } : null;
        })
        .filter(Boolean);
      return { ok: true, memoryEnabled: settings.memoryEnabled, usual, total: prof.total };
    }
  ],
  [
    'RECORD_EVENT',
    // event: { type, brief?, ai?, rankingKey? }. Only known types are kept, and only details the
    // user gave count (ownSlots), so details filled from memory do not reinforce themselves.
    async ({ event, memoryId }) => {
      const { settings, memory } = await loadDeps();
      if (!settings.memoryEnabled || !EVENT_TYPES.includes(event?.type)) return { ok: true, recorded: false };
      await memory.recordEvent({
        type: event.type,
        categoryId: event.brief?.categoryId ?? event.categoryId ?? null,
        slots: event.brief ? ownSlots(event.brief) : event.slots,
        ai: event.ai,
        rankingKey: event.rankingKey
      });
      if (memoryId && (event.type === 'inserted' || event.type === 'copied')) {
        await memory.markGood(memoryId);
      }
      return { ok: true, recorded: true };
    }
  ],
  [
    'MEMORY_LIST',
    async () => {
      const settings = await loadSettings();
      const memory = getMemory(settings);
      const summary = await memory.list();
      return { ok: true, memoryEnabled: settings.memoryEnabled, ...summary };
    }
  ],
  [
    'MEMORY_DELETE',
    async (message) => {
      const settings = await loadSettings();
      const memory = getMemory(settings);
      await memory.remove(message.id);
      return { ok: true };
    }
  ],
  [
    'MEMORY_CLEAR',
    async () => {
      const settings = await loadSettings();
      const memory = getMemory(settings);
      await memory.clear();
      return { ok: true };
    }
  ],
  [
    'TEST_CONNECTION',
    async (message) => {
      const settings = message.settings ?? (await loadSettings());
      return { ok: true, ...(await testConnection(settings)) };
    }
  ],
  [
    'INSERT_TEXT',
    async (message) => {
      if (!message.text?.trim()) return { ok: false, error: 'There is no prompt to insert yet.' };
      const tab = await activeTab();
      if (!tab?.id) throw new Error('No open page to insert into.');
      await ensureContent(tab.id);
      const res = await sendToTab(tab.id, { type: 'MP_WRITE', text: message.text, title: 'Inserted', focused: true });
      return res?.ok
        ? { ok: true }
        : { ok: false, error: 'Could not put the text in this box. Press Copy instead.' };
    }
  ]
]);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handler = handlers.get(message?.type);
  if (!handler) return false;

  handler(message)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: friendlyError(err) }));
  return true;
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'fix-prompt') {
    fixActiveTextBox().catch((err) => console.error('Mr Prompt: fix failed', err));
  }
});
