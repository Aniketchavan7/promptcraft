// Mr Prompt 2-3 step builder panel:
// Step 1: Type a rough line (Enter) OR tap "Your usual" OR tap a task tile.
// Step 2: Prompt appears immediately with tappable memory/context chips (and at most 1 optional question).
// Step 3: Press Insert (or Copy).

import { CATEGORIES, FIX_REASONS, MAKE_BETTER_OPTIONS } from './data.js';
import { siteName } from './lib/promptBuilder.js';
import { PANEL_KEY, addSaved, loadSaved, removeSaved } from './lib/store.js';

const PANEL_TTL_MS = 30 * 60 * 1000;
const MODE_LABELS = { checked: 'Checked', unchecked: 'Not checked', basic: 'Basic' };
const VIEWS = ['home', 'working', 'result', 'saved'];

let state = freshState();
let openChipId = null;
let bannerTimer = null;
// Every request takes the next id; a response whose id is no longer the latest is dropped, so
// two quick chip taps (or a rewrite during an update) never show the older result.
let latestRequest = 0;

const ACTION_IDS = ['insert', 'copy', 'better-toggle', 'didnt-toggle'];

function setBusy(busy) {
  for (const id of ACTION_IDS) $(id).disabled = busy;
}

function record(type, extra = {}) {
  const result = state.result;
  return send({ type: 'RECORD_EVENT', memoryId: result?.memoryId ?? null, event: { type, brief: result?.brief, ...extra } });
}

function freshState() {
  return {
    view: 'home',
    line: '',
    result: null,
    savedAt: 0
  };
}

const $ = (id) => document.getElementById(id);

function categoryById(id) {
  return CATEGORIES.find((category) => category.id === id) ?? null;
}

function button(label, onClick, className = 'ghost') {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = label;
  node.addEventListener('click', onClick);
  return node;
}

function banner(text, kind = 'info') {
  const node = $('banner');
  node.textContent = text;
  node.className = `banner ${kind}`;
  node.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    node.hidden = true;
  }, 4000);
}

async function send(message) {
  try {
    const response = await chrome.runtime.sendMessage(message);
    return response ?? { ok: false, error: 'No response. Reload Mr Prompt and try again.' };
  } catch (err) {
    return { ok: false, error: err?.message ?? 'Could not reach Mr Prompt.' };
  }
}

async function currentSite() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return siteName(tab?.url ?? '');
}

function persist() {
  state.savedAt = Date.now();
  return chrome.storage.local.set({ [PANEL_KEY]: state });
}

async function go(requested) {
  const view = requested === 'result' && !state.result ? 'home' : requested;
  state.view = view;
  openChipId = null;

  for (const name of VIEWS) {
    const node = document.querySelector(`[data-view="${name}"]`);
    if (node) node.hidden = name !== view;
  }
  if (view === 'home') await renderUsual();
  if (view === 'result') renderResult();
  if (view === 'saved') await renderSaved();
  await persist();
}

// Home: 1-line compose + "Your usual" + 13 tiles -----------------------

function renderTiles() {
  const box = $('tiles');
  box.replaceChildren(
    ...CATEGORIES.map((category, index) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'tile';
      tile.dataset.family = category.family;
      tile.style.setProperty('--i', String(index));
      tile.setAttribute('aria-label', category.label);

      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.setAttribute('aria-hidden', 'true');
      chip.textContent = category.icon;

      const label = document.createElement('span');
      label.textContent = category.label;

      tile.append(chip, label);
      tile.addEventListener('click', () => startMake({ line: $('line').value.trim(), categoryId: category.id }));
      tile.addEventListener('pointermove', (event) => tilt(tile, event));
      tile.addEventListener('pointerleave', () => {
        tile.style.setProperty('--rx', '0deg');
        tile.style.setProperty('--ry', '0deg');
      });
      return tile;
    })
  );
}

function tilt(tile, event) {
  const rect = tile.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  tile.style.setProperty('--rx', `${(0.5 - y) * 14}deg`);
  tile.style.setProperty('--ry', `${(x - 0.5) * 14}deg`);
}

async function renderUsual() {
  const box = $('usual');
  const res = await send({ type: 'GET_PROFILE' });
  const usual = res?.ok ? res.usual ?? [] : [];
  if (!usual.length) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const label = document.createElement('span');
  label.className = 'hint';
  label.textContent = 'Your usual:';
  box.replaceChildren(
    label,
    ...usual.map((item) =>
      button(
        `${item.icon} ${item.label}`,
        () => startMake({ line: $('line').value.trim(), categoryId: item.categoryId }),
        'chip-pill'
      )
    )
  );
}

// Fast 1-hop build & chip updates --------------------------------------

async function startMake({ line = '', categoryId = null, brief = null, overrides = null }) {
  const requestId = (latestRequest += 1);
  if (!brief) state.line = line;
  await go('working');
  $('working-text').textContent = overrides ? 'Updating your prompt…' : 'Writing your prompt…';

  const payload = brief
    ? { type: 'MAKE_PROMPT', brief, overrides }
    : { type: 'MAKE_PROMPT', line, categoryId, site: await currentSite() };

  const response = await send(payload);
  if (requestId !== latestRequest) return;
  if (!response.ok) {
    banner(response.error, 'error');
    await go(state.result ? 'result' : 'home');
    return;
  }

  const category = categoryById(response.brief?.categoryId) ?? categoryById('anything');
  state.result = {
    brief: response.brief,
    chips: response.chips ?? [],
    question: response.question ?? null,
    recommendation: response.recommendation,
    text: response.text,
    mode: response.mode,
    confidence: response.confidence,
    hint: response.hint ?? '',
    cached: Boolean(response.cached),
    memoryId: response.memoryId ?? null,
    categoryLabel: category.label
  };

  if (!overrides && response.text) {
    await addSaved({
      id: crypto.randomUUID(),
      text: response.text,
      categoryLabel: category.label,
      mode: response.mode,
      createdAt: Date.now()
    });
  }
  await go('result');
}

function applyOverride(chipId, value) {
  if (!state.result?.brief) return;
  let overrides;
  if (chipId === 'categoryId') {
    overrides = { categoryId: value };
  } else if (chipId === 'goalLabel') {
    overrides = { goalLabel: value };
  } else {
    overrides = { slots: { [chipId]: value } };
    if (value) {
      send({ type: 'RECORD_EVENT', event: { type: 'chip', categoryId: state.result.brief.categoryId, slots: { [chipId]: value } } });
    }
  }
  startMake({ brief: state.result.brief, overrides });
}

// Result view ----------------------------------------------------------

function renderResult() {
  const result = state.result;
  const badge = $('badge');
  badge.textContent = MODE_LABELS[result.mode] ?? 'Basic';
  badge.className = `badge ${result.mode}`;
  $('confidence').textContent = result.confidence === 'high' ? 'High confidence' : 'Medium confidence';
  $('cached').hidden = !result.cached;
  $('result-hint').textContent = result.hint ?? '';
  $('result-text').textContent = result.text;
  setBusy(false);
  $('insert').disabled = !result.text;
  $('copy').disabled = !result.text;
  $('menu').hidden = true;
  $('chip-menu').hidden = true;

  renderEssentialQuestion(result.question);
  renderChips(result.chips);
  renderBestAi(result.recommendation, result.brief?.categoryId);
}

function renderEssentialQuestion(question) {
  const box = $('question');
  if (!question) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  $('question-title').textContent = question.prompt;
  const opts = $('question-options');
  opts.replaceChildren(
    ...question.options.map((opt) =>
      button(opt, () => applyOverride(question.id, opt), 'chip-pill')
    ),
    button(
      'Skip',
      () => {
        box.hidden = true;
      },
      'ghost'
    )
  );
}

function renderChips(chips = []) {
  const box = $('chips');
  box.replaceChildren(
    ...chips.map((chip) => {
      const text = chip.value ? `${chip.prompt.replace(/\?$/, '')}: ${chip.value}` : `+ ${chip.prompt.replace(/\?$/, '')}`;
      const classes = ['chip-pill'];
      if (!chip.value) classes.push('empty');
      if (chip.source === 'memory') classes.push('memory');
      if (openChipId === chip.id) classes.push('open');

      const pill = button(text, () => toggleChipMenu(chip), classes.join(' '));
      if (chip.source === 'memory') {
        pill.title = 'Filled from your memory. Tap to change.';
      }
      return pill;
    })
  );
}

function toggleChipMenu(chip) {
  const menu = $('chip-menu');
  if (openChipId === chip.id && !menu.hidden) {
    openChipId = null;
    menu.hidden = true;
    renderChips(state.result.chips);
    return;
  }
  openChipId = chip.id;
  renderChips(state.result.chips);

  const buttons = chip.options.map((opt) =>
    button(opt.label, () => {
      openChipId = null;
      menu.hidden = true;
      applyOverride(chip.id, opt.value);
    })
  );
  if (chip.value && chip.id !== 'categoryId') {
    buttons.push(
      button('Clear', () => {
        openChipId = null;
        menu.hidden = true;
        applyOverride(chip.id, null);
      })
    );
  }
  menu.replaceChildren(...buttons);
  menu.hidden = false;
}

function renderBestAi(recommendation, categoryId) {
  const box = $('best');
  box.replaceChildren();
  if (!recommendation?.pick) return;

  const { pick, alternatives = [], snapshot, reason, key } = recommendation;

  const title = document.createElement('div');
  title.append('Best AI for this: ');
  const name = document.createElement('strong');
  name.textContent = pick.name;
  const price = document.createElement('span');
  price.className = 'price';
  price.textContent = pick.price;
  title.append(name, price);

  const openTool = (tool) => {
    send({ type: 'RECORD_EVENT', event: { type: 'open-ai', ai: tool.name, rankingKey: key, categoryId } });
    chrome.tabs.create({ url: tool.url });
  };

  const openRow = document.createElement('div');
  openRow.className = 'row';
  openRow.append(button(`Open ${pick.name}`, () => openTool(pick), 'primary'));

  const alternativeRow = document.createElement('div');
  alternativeRow.className = 'row';
  for (const alt of alternatives) {
    alternativeRow.append(button(`Also: ${alt.name}`, () => openTool(alt)));
  }

  box.append(title);
  if (reason) {
    const why = document.createElement('div');
    why.className = 'hint';
    why.textContent = reason;
    box.append(why);
  }
  box.append(openRow);
  if (alternatives.length) box.append(alternativeRow);

  if (snapshot) {
    const source = document.createElement('div');
    source.className = 'hint';
    source.textContent = snapshot.placeholder
      ? 'Sample rankings + your usage history.'
      : `Updated ${snapshot.date}. Data by ${snapshot.source}.`;
    box.append(source);
  }
}

function showMenu(options, onPick) {
  const menu = $('menu');
  menu.replaceChildren(...options.map((option) => button(option, () => onPick(option))));
  menu.hidden = false;
}

async function rewrite(change, didntWork = false) {
  const requestId = (latestRequest += 1);
  $('menu').hidden = true;
  setBusy(true);
  banner('Rewriting…', 'info');
  const response = await send({
    type: 'IMPROVE_PROMPT',
    prompt: state.result.text,
    change,
    brief: state.result.brief,
    didntWork
  });
  if (requestId !== latestRequest) return;
  if (!response.ok) {
    setBusy(false);
    banner(response.error, 'error');
    return;
  }
  state.result = {
    ...state.result,
    text: response.text,
    mode: response.mode,
    confidence: response.confidence,
    hint: response.hint ?? '',
    cached: false
  };
  renderResult();
  await persist();
}

async function insertResult(text, fromCurrent = false) {
  if (!text?.trim()) {
    banner('There is no prompt to insert yet.', 'error');
    return;
  }
  const response = await send({ type: 'INSERT_TEXT', text });
  if (response.ok) {
    banner('Inserted into the page.', 'ok');
    if (fromCurrent && state.result?.brief) record('inserted');
  } else {
    banner(response.error ?? 'Could not insert. Press Copy instead.', 'error');
  }
}

async function copyText(text, fromCurrent = false) {
  if (!text?.trim()) {
    banner('There is no prompt to copy yet.', 'error');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    banner('Copied.', 'ok');
    if (fromCurrent && state.result?.brief) record('copied');
  } catch {
    banner('Could not copy. Select the text and copy it.', 'error');
  }
}

// Saved -----------------------------------------------------------------

async function renderSaved() {
  const list = await loadSaved();
  $('saved-empty').hidden = list.length > 0;
  $('saved-list').replaceChildren(...list.map(renderSavedItem));
}

function renderSavedItem(item) {
  const li = document.createElement('li');

  const preview = document.createElement('p');
  preview.className = 'preview';
  preview.textContent = item.text;

  const meta = document.createElement('div');
  meta.className = 'meta';
  const when = new Date(item.createdAt).toLocaleString();
  meta.textContent = `${item.categoryLabel} · ${MODE_LABELS[item.mode] ?? 'Basic'} · ${when}`;

  const actions = document.createElement('div');
  actions.className = 'row';
  actions.append(
    button('Insert', () => insertResult(item.text, false), 'primary'),
    button('Copy', () => copyText(item.text, false)),
    button('Delete', async () => {
      await removeSaved(item.id);
      await renderSaved();
    })
  );

  li.append(preview, meta, actions);
  return li;
}

// Setup -----------------------------------------------------------------

async function restoreState() {
  const stored = await chrome.storage.local.get(PANEL_KEY);
  const saved = stored[PANEL_KEY];
  if (!saved || Date.now() - saved.savedAt > PANEL_TTL_MS) return;

  // Panels saved by older builds have other views or no brief.
  if (!VIEWS.includes(saved.view) || (saved.result && !saved.result.brief)) return;
  state = { ...freshState(), ...saved };
  if (state.view === 'working') state.view = 'home';
  if (state.line) $('line').value = state.line;
}

function wireEvents() {
  $('go-home').addEventListener('click', () => go('home'));
  $('go-saved').addEventListener('click', () => go('saved'));
  $('go-settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

  for (const node of document.querySelectorAll('[data-back]')) {
    node.addEventListener('click', () => go('home'));
  }

  $('compose').addEventListener('submit', (event) => {
    event.preventDefault();
    const line = $('line').value.trim();
    if (!line) {
      banner('Type one short line or tap a task tile.', 'error');
      return;
    }
    startMake({ line });
  });

  $('line').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      $('compose').requestSubmit();
    }
  });

  $('insert').addEventListener('click', () => insertResult(state.result.text, true));
  $('copy').addEventListener('click', () => copyText(state.result.text, true));
  $('better-toggle').addEventListener('click', () => showMenu(MAKE_BETTER_OPTIONS, (c) => rewrite(c, false)));
  $('didnt-toggle').addEventListener('click', () => showMenu(FIX_REASONS, (c) => rewrite(c, true)));
}

async function showShortcut() {
  const commands = await chrome.commands.getAll();
  const fix = commands.find((command) => command.name === 'fix-prompt');
  if (fix?.shortcut) $('fix-key').textContent = fix.shortcut;
}

async function init() {
  renderTiles();
  wireEvents();
  showShortcut();
  await restoreState();
  await go(state.view);
}

init();
