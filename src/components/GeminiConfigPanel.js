/**
 * Formulaire de configuration Gemini (clé API directe en local).
 * Composant DOM ESM pur aligné sur le thème Tailwind existant d'Hermès.
 */

import {
  DEFAULT_GEMINI_MODEL,
  readHermesGeminiConfig,
  saveHermesGeminiConfig,
} from '../services/geminiConfig.js';

function createEl(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

export function mountGeminiConfigPanel(container, options = {}) {
  let draft = readHermesGeminiConfig();
  let savedMessage = '';
  let errorMessage = '';
  let showApiKey = false;

  function render() {
    container.innerHTML = '';

    const form = createEl('form', 'rounded-xl border border-gh-border bg-gh-bg/70 p-3.5 space-y-3');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      savedMessage = '';
      errorMessage = '';

      const key = String(draft.geminiApiKey || draft.apiKey || '').trim();
      const model = String(draft.model || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
      const saved = saveHermesGeminiConfig({
        ...draft,
        mode: 'direct',
        geminiMode: 'direct',
        geminiApiKey: key,
        apiKey: key,
        model,
      });
      draft = { ...saved };
      savedMessage = 'Clé API Gemini enregistrée en local.';
      if (typeof options.onSave === 'function') {
        options.onSave(saved);
      }
      render();
    });

    // En-tête
    const head = createEl('div', 'flex flex-wrap items-center justify-between gap-2');
    head.appendChild(createEl('h3', 'text-xs font-semibold text-white', 'Configuration Gemini'));
    head.appendChild(
      createEl(
        'span',
        'text-[10px] font-mono text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-full',
        'Mode direct',
      ),
    );
    form.appendChild(head);

    // Champ unique : clé API Gemini
    const keyWrap = createEl('div', 'space-y-1');
    const keyLabel = createEl('label', 'block text-[11px] font-medium text-gh-muted', 'Clé API Gemini');
    keyLabel.htmlFor = 'geminiCfgApiKey';
    const keyRow = createEl('div', 'relative flex items-center');
    const keyInput = createEl(
      'input',
      'w-full bg-gh-canvas border border-gh-border rounded-lg px-3 py-2 pr-16 text-xs font-mono text-gh-text placeholder:text-gh-muted/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/60',
    );
    keyInput.id = 'geminiCfgApiKey';
    keyInput.type = showApiKey ? 'text' : 'password';
    keyInput.autocomplete = 'off';
    keyInput.spellcheck = false;
    keyInput.placeholder = 'AIza...';
    keyInput.value = draft.geminiApiKey || draft.apiKey || '';
    keyInput.addEventListener('input', () => {
      draft.geminiApiKey = keyInput.value;
      draft.apiKey = keyInput.value;
      savedMessage = '';
    });

    const toggleBtn = createEl(
      'button',
      'absolute right-2 text-[10px] font-medium text-gh-muted hover:text-white px-1.5 py-0.5 rounded',
      showApiKey ? 'Masquer' : 'Afficher',
    );
    toggleBtn.type = 'button';
    toggleBtn.addEventListener('click', () => {
      showApiKey = !showApiKey;
      render();
    });

    keyRow.append(keyInput, toggleBtn);
    keyWrap.append(keyLabel, keyRow);
    form.appendChild(keyWrap);

    // Champ modèle
    const modelWrap = createEl('div', 'space-y-1');
    const modelLabel = createEl('label', 'block text-[11px] font-medium text-gh-muted', 'Modèle Gemini');
    modelLabel.htmlFor = 'geminiCfgModel';
    const modelInput = createEl(
      'input',
      'w-full bg-gh-canvas border border-gh-border rounded-lg px-3 py-2 text-xs font-mono text-gh-text placeholder:text-gh-muted/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/60',
    );
    modelInput.id = 'geminiCfgModel';
    modelInput.type = 'text';
    modelInput.autocomplete = 'off';
    modelInput.placeholder = DEFAULT_GEMINI_MODEL;
    modelInput.value = draft.model || DEFAULT_GEMINI_MODEL;
    modelInput.addEventListener('input', () => {
      draft.model = modelInput.value;
      savedMessage = '';
    });
    modelWrap.appendChild(modelLabel);
    modelWrap.appendChild(modelInput);
    form.appendChild(modelWrap);

    form.appendChild(
      createEl(
        'p',
        'text-[11px] text-gh-muted',
        'Stockée uniquement en local dans le navigateur (sans relais ni proxy /api).',
      ),
    );

    if (errorMessage) {
      form.appendChild(
        createEl('p', 'text-xs text-red-300 bg-red-950/60 border border-gh-red/40 rounded-lg px-3 py-2', errorMessage),
      );
    }

    if (savedMessage) {
      form.appendChild(
        createEl('p', 'text-xs text-emerald-300 bg-emerald-950/50 border border-emerald-500/40 rounded-lg px-3 py-2', savedMessage),
      );
    }

    const submitBtn = createEl(
      'button',
      'w-full sm:w-auto inline-flex items-center justify-center bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold px-4 py-2 rounded-lg transition active:scale-95',
      'Enregistrer',
    );
    submitBtn.type = 'submit';
    form.appendChild(submitBtn);

    container.appendChild(form);
  }

  render();

  return {
    getConfig: () => readHermesGeminiConfig(),
    refresh() {
      draft = readHermesGeminiConfig();
      render();
    },
  };
}
