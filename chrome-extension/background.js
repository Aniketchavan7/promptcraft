import { DEFAULT_SETTINGS, enhanceWithRollingSummary, testConnection } from './lib/promptEngine.js';

let activeController = null;

async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function getSummaryCache(chatKey) {
  if (!chatKey) return null;
  const key = `pc_summary_${chatKey}`;
  const res = await chrome.storage.local.get(key);
  return res[key] || null;
}

async function setSummaryCache(chatKey, value) {
  if (!chatKey) return;
  const key = `pc_summary_${chatKey}`;
  await chrome.storage.local.set({ [key]: value });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'ENHANCE_PROMPT') {
    (async () => {
      const settings = await getSettings();
      if (!settings.enabled && !message.force) {
        sendResponse({ ok: true, skipped: true });
        return;
      }

      if (message.promptMode) {
        settings.promptMode = message.promptMode;
      }

      if (activeController) {
        activeController.abort();
      }
      activeController = new AbortController();

      const result = await enhanceWithRollingSummary({
        draft: message.draft,
        messages: message.context || [],
        chatKey: message.chatKey || '',
        settings,
        getCache: getSummaryCache,
        setCache: setSummaryCache,
        signal: activeController.signal
      });

      sendResponse({ ok: true, ...result });
    })().catch((err) => {
      if (err?.name === 'AbortError') {
        sendResponse({ ok: true, aborted: true });
      } else {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    });

    return true;
  }

  if (message?.type === 'TEST_CONNECTION') {
    (async () => {
      const settings = message.settings ? { ...DEFAULT_SETTINGS, ...message.settings } : await getSettings();
      const res = await testConnection(settings);
      sendResponse(res);
    })().catch((err) => {
      sendResponse({ ok: false, error: err?.message || String(err) });
    });
    return true;
  }

  if (message?.type === 'GET_CACHE_STATS') {
    chrome.storage.local.get(null, (all) => {
      const keys = Object.keys(all).filter((k) => k.startsWith('pc_summary_'));
      sendResponse({ ok: true, count: keys.length });
    });
    return true;
  }

  if (message?.type === 'CLEAR_CACHE') {
    chrome.storage.local.get(null, (all) => {
      const keys = Object.keys(all).filter((k) => k.startsWith('pc_summary_'));
      if (keys.length === 0) {
        sendResponse({ ok: true, cleared: 0 });
        return;
      }
      chrome.storage.local.remove(keys, () => {
        sendResponse({ ok: true, cleared: keys.length });
      });
    });
    return true;
  }
});
