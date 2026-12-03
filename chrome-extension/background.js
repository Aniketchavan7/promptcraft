import { DEFAULT_SETTINGS, enhanceWithRollingSummary } from './lib/promptEngine.js';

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
});
