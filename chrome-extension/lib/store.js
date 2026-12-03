// Local storage for settings, the saved-prompt list and panel state.
// Everything stays on this device (PRD: Privacy). Uses storage.local, not storage.sync,
// so API keys do not sync through the browser account.

import { DEFAULT_SETTINGS } from './llm.js';

export const SETTINGS_KEY = 'mp_settings';
export const SAVED_KEY = 'mp_saved';
export const PANEL_KEY = 'mp_panel';
export const MAX_SAVED = 50;

export async function loadSettings() {
  const stored = await chrome.storage.local.get({ [SETTINGS_KEY]: {} });
  return { ...DEFAULT_SETTINGS, ...stored[SETTINGS_KEY] };
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

export async function loadSaved() {
  const stored = await chrome.storage.local.get({ [SAVED_KEY]: [] });
  return stored[SAVED_KEY];
}

export async function addSaved(entry) {
  const list = await loadSaved();
  await chrome.storage.local.set({ [SAVED_KEY]: [entry, ...list].slice(0, MAX_SAVED) });
}

export async function removeSaved(id) {
  const list = await loadSaved();
  await chrome.storage.local.set({ [SAVED_KEY]: list.filter((item) => item.id !== id) });
}
