(() => {
  const MIN_DRAFT_LENGTH = 8;

  let debounceTimer = null;
  let currentInputEl = null;
  let lastRequestedDraft = '';
  let currentSuggestion = '';
  let debounceMs = 900;
  let isEnabled = true;

  chrome.storage.sync.get({ debounceMs: 900, enabled: true }, (items) => {
    debounceMs = items.debounceMs || 900;
    isEnabled = items.enabled !== false;
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.debounceMs) debounceMs = changes.debounceMs.newValue || 900;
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

  // Extract ALL rendered messages from the DOM so background.js can summarize older ones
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
      nodes.forEach((node) => {
        const tag = node.tagName.toLowerCase();
        const role = tag.includes('user') || node.classList.contains('query-text') ? 'user' : 'assistant';
        const text = (node.innerText || '').trim();
        if (text) messages.push({ role, text });
      });
    } else if (site === 'claude') {
      const nodes = document.querySelectorAll('[data-testid="user-message"], .font-claude-message');
      nodes.forEach((node) => {
        const isUser = node.getAttribute('data-testid') === 'user-message';
        const text = (node.innerText || '').trim();
        if (text) messages.push({ role: isUser ? 'user' : 'assistant', text });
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

  function ensureOverlay() {
    if (overlayEl) return overlayEl;
    overlayEl = document.createElement('div');
    overlayEl.id = 'promptcraft-overlay';
    overlayEl.innerHTML = `
      <div class="pc-header">
        <span class="pc-title">✨ PromptCraft <span class="pc-meta"></span></span>
        <div class="pc-actions">
          <button type="button" class="pc-btn pc-apply" title="Apply (or press Tab)">Apply</button>
          <button type="button" class="pc-btn pc-dismiss" title="Dismiss (Esc)">✕</button>
        </div>
      </div>
      <div class="pc-body"></div>
    `;
    document.body.appendChild(overlayEl);

    overlayEl.querySelector('.pc-apply').addEventListener('click', () => {
      if (currentSuggestion && currentInputEl) {
        setInputText(currentInputEl, currentSuggestion);
        hideOverlay();
      }
    });

    overlayEl.querySelector('.pc-dismiss').addEventListener('click', () => {
      hideOverlay();
    });

    return overlayEl;
  }

  function showOverlay(text, isError = false, metaText = '') {
    const el = ensureOverlay();
    const body = el.querySelector('.pc-body');
    const meta = el.querySelector('.pc-meta');
    const applyBtn = el.querySelector('.pc-apply');
    body.textContent = text;
    body.classList.toggle('pc-error', isError);
    meta.textContent = metaText ? `(${metaText})` : '';
    applyBtn.style.display = isError ? 'none' : 'inline-block';
    el.classList.add('pc-visible');
  }

  function showLoading(msgCount) {
    const el = ensureOverlay();
    const body = el.querySelector('.pc-body');
    const meta = el.querySelector('.pc-meta');
    const applyBtn = el.querySelector('.pc-apply');
    body.textContent = 'Enhancing prompt with chat context...';
    body.classList.remove('pc-error');
    meta.textContent = msgCount > 0 ? `(${msgCount} msgs)` : '';
    applyBtn.style.display = 'none';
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
      { type: 'ENHANCE_PROMPT', draft, context, chatKey: getChatKey(), force },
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
    // Ctrl+Shift+E triggers enhancement immediately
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
      setInputText(currentInputEl, currentSuggestion);
      hideOverlay();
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
