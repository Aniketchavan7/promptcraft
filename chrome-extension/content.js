// Mr Prompt page script. Injected on demand by the service worker, never on every page.
// Finds the text box, reads it, replaces its text, and shows the status card with Undo.
// Classic script (no import/export): it runs inside the page's isolated world.

(() => {
  if (window.__mrPromptLoaded) return;
  window.__mrPromptLoaded = true;

  const EDITABLE =
    'textarea, input[type="text"], input:not([type]), [contenteditable]:not([contenteditable="false"])';
  const UNDO_MS = 10000;
  const INFO_MS = 6000;
  // Longer than the AI timeout (25 s in lib/llm.js): if no answer arrives at all (the service
  // worker was stopped), the working card turns into an error instead of spinning forever.
  const WORKING_MS = 40000;

  const CARD_CSS = `
    .card {
      position: fixed; right: 20px; bottom: 20px; z-index: 2147483647;
      display: flex; align-items: center; gap: 10px; max-width: 340px;
      padding: 12px 14px; border-radius: 16px;
      background: rgba(18, 19, 36, 0.94); color: #f4f5fb;
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
      font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
      animation: rise 260ms ease-out;
    }
    .orb {
      flex: none; width: 22px; height: 22px; border-radius: 50%;
      background: conic-gradient(#ff6ec7, #ffd166, #06d6a0, #4cc9f0, #8b5cf6, #ff6ec7);
      box-shadow: 0 0 14px rgba(139, 92, 246, 0.6);
    }
    .working .orb { animation: pulse 1.2s ease-in-out infinite; }
    .error .orb { background: #ef4444; box-shadow: none; }
    .body { flex: 1; min-width: 0; }
    .title { font-weight: 600; }
    .detail { color: #a8acc6; font-size: 12px; }
    .undo {
      background: transparent; color: #f4f5fb; cursor: pointer; font: inherit;
      border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 10px; padding: 4px 9px;
    }
    .close {
      background: transparent; border: 0; color: #a8acc6; cursor: pointer;
      font: inherit; font-size: 16px; padding: 0 4px;
    }
    .undo:focus-visible, .close:focus-visible { outline: 2px solid #9bb8ff; outline-offset: 2px; }
    @keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
    @keyframes pulse { 50% { transform: scale(0.85); opacity: 0.7; } }
    @media (prefers-reduced-motion: reduce) { .card, .working .orb { animation: none; } }
  `;

  let target = null;
  let previousText = null;
  let cardHost = null;
  let hideTimer = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function normalize(text) {
    return (text ?? '').replace(/\s+/g, ' ').trim();
  }

  function isInputLike(node) {
    return node.tagName === 'TEXTAREA' || node.tagName === 'INPUT';
  }

  function readText(node) {
    return isInputLike(node) ? node.value : node.innerText;
  }

  function area(node) {
    const rect = node.getBoundingClientRect();
    return rect.width * rect.height;
  }

  function isUsable(node) {
    if (!node || node.disabled || node.readOnly) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  // The focused box wins. Otherwise use the largest visible box on the page.
  function findTarget() {
    const active = document.activeElement;
    if (active && active.matches(EDITABLE) && isUsable(active)) return active;
    const candidates = [...document.querySelectorAll(EDITABLE)].filter(isUsable);
    candidates.sort((a, b) => area(b) - area(a));
    return candidates[0] ?? null;
  }

  // Returns true only when the box now holds the new text.
  function setText(node, text) {
    node.focus();
    if (isInputLike(node)) {
      const proto = node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, text);
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
      return normalize(readText(node)) === normalize(text);
    }

    // Rich editors (ProseMirror and similar) track edits better through execCommand.
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);

    let inserted = false;
    try {
      inserted = document.execCommand('insertText', false, text);
    } catch {
      inserted = false;
    }
    if (!inserted || normalize(readText(node)) !== normalize(text)) {
      node.textContent = text;
      node.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
    return normalize(readText(node)) === normalize(text);
  }

  function handleRead() {
    const node = findTarget();
    if (!node) return { found: false };
    target = node;
    return { found: true, text: readText(node), host: location.hostname };
  }

  // Alt+P writes back into the box it read (`target`). Insert from the panel writes into the box
  // that has focus now (`focused: true`), so an older Alt+P box is never overwritten by mistake.
  function handleWrite({ text, title, focused }) {
    if (!text?.trim()) return { ok: false };
    const node = !focused && target?.isConnected ? target : findTarget();
    if (!node) return { ok: false };

    const before = readText(node);
    target = node;
    if (!setText(node, text)) {
      // Put the original text back if the page did not accept the change.
      setText(node, before);
      return { ok: false };
    }
    previousText = before;
    showCard({ state: 'done', title: title ?? 'Prompt upgraded', detail: '', undo: true });
    return { ok: true };
  }

  function undo() {
    if (previousText === null || !target?.isConnected) return;
    setText(target, previousText);
    previousText = null;
    showCard({ state: 'info', title: 'Undone', detail: 'Your text is back.', undo: false });
  }

  function ensureCard() {
    if (cardHost) return cardHost.shadowRoot;
    cardHost = document.createElement('div');
    cardHost.id = 'mr-prompt-card-host';
    const root = cardHost.attachShadow({ mode: 'open' });
    root.append(el('style', null, CARD_CSS));
    document.documentElement.append(cardHost);
    return root;
  }

  function hideCard() {
    clearTimeout(hideTimer);
    if (cardHost) cardHost.remove();
    cardHost = null;
  }

  function showCard({ state, title, detail, undo: offerUndo }) {
    const root = ensureCard();
    root.querySelector('.card')?.remove();

    const card = el('div', `card ${state}`);
    const body = el('div', 'body');
    body.append(el('div', 'title', title ?? ''), el('div', 'detail', detail ?? ''));
    card.append(el('div', 'orb'), body);

    if (offerUndo) {
      const undoButton = el('button', 'undo', 'Undo');
      undoButton.type = 'button';
      undoButton.addEventListener('click', undo);
      card.append(undoButton);
    }

    const close = el('button', 'close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', hideCard);
    card.append(close);

    root.append(card);

    clearTimeout(hideTimer);
    if (state === 'working') {
      hideTimer = setTimeout(
        () => showCard({ state: 'error', title: 'No answer from Mr Prompt', detail: 'Your text was not changed. Try again.' }),
        WORKING_MS
      );
    } else {
      hideTimer = setTimeout(hideCard, offerUndo ? UNDO_MS : INFO_MS);
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message?.type) {
      case 'MP_READ':
        sendResponse(handleRead());
        return false;
      case 'MP_WRITE':
        sendResponse(handleWrite(message));
        return false;
      case 'MP_CARD':
        showCard(message);
        sendResponse({ ok: true });
        return false;
      default:
        return false;
    }
  });
})();
