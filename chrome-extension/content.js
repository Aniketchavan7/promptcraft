(() => {
  const MIN_DRAFT_LENGTH = 8;

  let debounceTimer = null;
  let currentInputEl = null;
  let lastRequestedDraft = '';
  let lastOriginalDraft = '';
  let currentSuggestion = '';
  let currentMode = 'balanced';
  let debounceMs = 900;
  let isEnabled = true;

  chrome.storage.sync.get({ debounceMs: 900, enabled: true, promptMode: 'balanced' }, (items) => {
    debounceMs = items.debounceMs || 900;
    isEnabled = items.enabled !== false;
    currentMode = items.promptMode || 'balanced';
    syncModePills();
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.debounceMs) debounceMs = changes.debounceMs.newValue || 900;
    if (changes.promptMode) {
      currentMode = changes.promptMode.newValue || 'balanced';
      syncModePills();
    }
    if (changes.enabled) {
      isEnabled = changes.enabled.newValue !== false;
      if (!isEnabled) hideOverlay();
    }
  });

  function getSite() {
    const host = location.hostname;
    if (host.includes('chatgpt.com') || host.includes('chat.openai.com')) return 'chatgpt';
    if (host.includes('gemini.google.com')) return 'gemini';
    if (host.includes('claude.ai')) return 'claude';
    return 'unknown';
  }

  function getChatKey() {
    return `${location.hostname}${location.pathname}`;
  }

  function findPromptInput() {
    const site = getSite();
    if (site === 'chatgpt') {
      return document.querySelector('#prompt-textarea') ||
             document.querySelector('div[contenteditable="true"][id="prompt-textarea"]') ||
             document.querySelector('textarea[data-id="root"]');
    }
    if (site === 'gemini') {
      return document.querySelector('div.ql-editor[contenteditable="true"]') ||
             document.querySelector('rich-textarea div[contenteditable="true"]') ||
             document.querySelector('div[contenteditable="true"][role="textbox"]');
    }
    if (site === 'claude') {
      return document.querySelector('div.ProseMirror[contenteditable="true"]') ||
             document.querySelector('fieldset div[contenteditable="true"]');
    }
    return null;
  }

  function extractFullContext() {
    const site = getSite();
    const messages = [];

    if (site === 'chatgpt') {
      const nodes = document.querySelectorAll('[data-message-author-role]');
      nodes.forEach((node) => {
        const role = node.getAttribute('data-message-author-role') || 'user';
        const text = (node.innerText || '').trim();
        if (text) messages.push({ role, text });
      });
    } else if (site === 'gemini') {
      const nodes = document.querySelectorAll('user-query, model-response, .query-text, .model-response-text');
      const seen = new Set();
      nodes.forEach((node) => {
        const tag = node.tagName.toLowerCase();
        const role = tag.includes('user') || node.classList.contains('query-text') ? 'user' : 'assistant';
        const text = (node.innerText || '').trim();
        if (text && !seen.has(text)) {
          seen.add(text);
          messages.push({ role, text });
        }
      });
    } else if (site === 'claude') {
      const nodes = document.querySelectorAll('[data-testid="user-message"], .font-claude-message, [data-is-streaming]');
      const seen = new Set();
      nodes.forEach((node) => {
        const isUser = node.getAttribute('data-testid') === 'user-message';
        const text = (node.innerText || '').trim();
        if (text && !seen.has(text)) {
          seen.add(text);
          messages.push({ role: isUser ? 'user' : 'assistant', text });
        }
      });
    }

    return messages;
  }

  function getInputText(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return el.value || '';
    }
    return el.innerText || '';
  }

  function setInputText(el, text) {
    if (!el) return;
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (nativeSetter) {
        nativeSetter.call(el, text);
      } else {
        el.value = text;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  let overlayEl = null;
  let fabEl = null;
  let undoBarEl = null;
  let undoTimer = null;

  function ensureFab() {
    if (fabEl) return fabEl;
    fabEl = document.createElement('button');
    fabEl.id = 'promptcraft-fab';
    fabEl.type = 'button';
    fabEl.title = 'Enhance current draft with PromptCraft (Ctrl+Shift+E)';
    fabEl.textContent = '✨ Enhance';
    fabEl.addEventListener('click', () => {
      if (!currentInputEl) return;
      const draft = getInputText(currentInputEl).trim();
      if (draft.length < 3) {
        showOverlay('Type at least a few words in the chat box first.', true);
        return;
      }
      requestEnhancement(draft, true);
    });
    document.body.appendChild(fabEl);
    return fabEl;
  }

  function showUndoBar() {
    if (!lastOriginalDraft || !currentInputEl) return;
    if (!undoBarEl) {
      undoBarEl = document.createElement('div');
      undoBarEl.id = 'promptcraft-undo';
      undoBarEl.innerHTML = `
        <span>Applied PromptCraft suggestion</span>
        <button type="button" class="pc-undo-btn">↩ Undo</button>
      `;
      document.body.appendChild(undoBarEl);
      undoBarEl.querySelector('.pc-undo-btn').addEventListener('click', () => {
        if (lastOriginalDraft && currentInputEl) {
          setInputText(currentInputEl, lastOriginalDraft);
        }
        undoBarEl.classList.remove('pc-visible');
      });
    }
    undoBarEl.classList.add('pc-visible');
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      undoBarEl?.classList.remove('pc-visible');
    }, 8000);
  }

  function syncModePills() {
    if (!overlayEl) return;
    overlayEl.querySelectorAll('.pc-mode-pill').forEach((btn) => {
      btn.classList.toggle('pc-active', btn.dataset.mode === currentMode);
    });
  }

  function ensureOverlay() {
    if (overlayEl) return overlayEl;
    overlayEl = document.createElement('div');
    overlayEl.id = 'promptcraft-overlay';
    overlayEl.innerHTML = `
      <div class="pc-header">
        <span class="pc-title">✨ PromptCraft <span class="pc-meta"></span></span>
        <div class="pc-actions">
          <button type="button" class="pc-btn pc-regen" title="Regenerate">↻</button>
          <button type="button" class="pc-btn pc-copy" title="Copy suggestion">Copy</button>
          <button type="button" class="pc-btn pc-apply" title="Apply (or press Tab)">Apply</button>
          <button type="button" class="pc-btn pc-dismiss" title="Dismiss (Esc)">✕</button>
        </div>
      </div>
      <div class="pc-modes">
        <button type="button" class="pc-mode-pill" data-mode="balanced">Balanced</button>
        <button type="button" class="pc-mode-pill" data-mode="coding">Coding</button>
        <button type="button" class="pc-mode-pill" data-mode="concise">Concise</button>
        <button type="button" class="pc-mode-pill" data-mode="detailed">Detailed</button>
      </div>
      <div class="pc-body"></div>
    `;
    document.body.appendChild(overlayEl);
    syncModePills();

    overlayEl.querySelectorAll('.pc-mode-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentMode = btn.dataset.mode || 'balanced';
        syncModePills();
        if (currentInputEl) {
          const draft = getInputText(currentInputEl).trim();
          if (draft.length >= 3) requestEnhancement(draft, true);
        }
      });
    });

    overlayEl.querySelector('.pc-regen').addEventListener('click', () => {
      if (currentInputEl) {
        const draft = getInputText(currentInputEl).trim();
        if (draft.length >= 3) requestEnhancement(draft, true);
      }
    });

    overlayEl.querySelector('.pc-copy').addEventListener('click', async () => {
      if (currentSuggestion) {
        await navigator.clipboard.writeText(currentSuggestion);
        const copyBtn = overlayEl.querySelector('.pc-copy');
        copyBtn.textContent = 'Copied!';
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
      }
    });

    overlayEl.querySelector('.pc-apply').addEventListener('click', () => {
      applyCurrentSuggestion();
    });

    overlayEl.querySelector('.pc-dismiss').addEventListener('click', () => {
      hideOverlay();
    });

    return overlayEl;
  }

  function applyCurrentSuggestion() {
    if (currentSuggestion && currentInputEl) {
      lastOriginalDraft = getInputText(currentInputEl);
      setInputText(currentInputEl, currentSuggestion);
      hideOverlay();
      showUndoBar();
    }
  }

  function showOverlay(text, isError = false, metaText = '') {
    const el = ensureOverlay();
    const body = el.querySelector('.pc-body');
    const meta = el.querySelector('.pc-meta');
    const applyBtn = el.querySelector('.pc-apply');
    const copyBtn = el.querySelector('.pc-copy');
    body.textContent = text;
    body.classList.toggle('pc-error', isError);
    meta.textContent = metaText ? `(${metaText})` : '';
    applyBtn.style.display = isError ? 'none' : 'inline-block';
    copyBtn.style.display = isError ? 'none' : 'inline-block';
    el.classList.add('pc-visible');
  }

  function showLoading(msgCount) {
    const el = ensureOverlay();
    const body = el.querySelector('.pc-body');
    const meta = el.querySelector('.pc-meta');
    const applyBtn = el.querySelector('.pc-apply');
    const copyBtn = el.querySelector('.pc-copy');
    body.textContent = 'Enhancing prompt with chat context...';
    body.classList.remove('pc-error');
    meta.textContent = msgCount > 0 ? `(${msgCount} msgs)` : '';
    applyBtn.style.display = 'none';
    copyBtn.style.display = 'none';
    el.classList.add('pc-visible');
  }

  function hideOverlay() {
    if (overlayEl) {
      overlayEl.classList.remove('pc-visible');
    }
    currentSuggestion = '';
  }

  function requestEnhancement(draft, force = false) {
    lastRequestedDraft = draft;
    const context = extractFullContext();
    showLoading(context.length);

    chrome.runtime.sendMessage(
      {
        type: 'ENHANCE_PROMPT',
        draft,
        context,
        chatKey: getChatKey(),
        promptMode: currentMode,
        force
      },
      (response) => {
        if (chrome.runtime.lastError) {
          showOverlay(`Extension error: ${chrome.runtime.lastError.message}`, true);
          return;
        }
        if (!response || response.skipped || response.aborted) {
          if (response?.skipped) hideOverlay();
          return;
        }
        if (!response.ok) {
          showOverlay(response.error || 'Failed to enhance prompt.', true);
          return;
        }
        if (response.suggestion) {
          currentSuggestion = response.suggestion;
          const meta = response.summaryUsed
            ? `summary + ${response.recentCount} recent`
            : `${response.recentCount} msgs`;
          showOverlay(currentSuggestion, false, meta);
        } else {
          hideOverlay();
        }
      }
    );
  }

  function handleInput() {
    if (!isEnabled || !currentInputEl) return;
    const draft = getInputText(currentInputEl).trim();

    if (draft.length < MIN_DRAFT_LENGTH) {
      clearTimeout(debounceTimer);
      hideOverlay();
      return;
    }

    if (draft === lastRequestedDraft) return;

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      requestEnhancement(draft, false);
    }, debounceMs);
  }

  function handleKeyDown(e) {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
      const draft = getInputText(currentInputEl).trim();
      if (draft.length >= 3) {
        e.preventDefault();
        clearTimeout(debounceTimer);
        requestEnhancement(draft, true);
      }
      return;
    }

    if (!overlayEl || !overlayEl.classList.contains('pc-visible')) return;
    if (e.key === 'Escape') {
      hideOverlay();
    } else if (e.key === 'Tab' && currentSuggestion && !e.shiftKey) {
      e.preventDefault();
      applyCurrentSuggestion();
    }
  }

  function attachToInput(el) {
    if (!el || el === currentInputEl) return;
    if (currentInputEl) {
      currentInputEl.removeEventListener('input', handleInput);
      currentInputEl.removeEventListener('keydown', handleKeyDown);
    }
    currentInputEl = el;
    currentInputEl.addEventListener('input', handleInput);
    currentInputEl.addEventListener('keydown', handleKeyDown);
    ensureFab().classList.add('pc-visible');
  }

  const observer = new MutationObserver(() => {
    const input = findPromptInput();
    if (input && input !== currentInputEl) {
      attachToInput(input);
    }
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });

  const initialInput = findPromptInput();
  if (initialInput) attachToInput(initialInput);
})();
